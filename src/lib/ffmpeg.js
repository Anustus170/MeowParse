'use strict';
/**
 * ffmpeg / ffprobe 定位与能力探测
 * ---------------------------------------------------------------------------
 * 查找顺序：
 *   1. 环境变量 FFMPEG_PATH / FFPROBE_PATH
 *   2. ffmpeg-static / ffprobe-static（若存在 node_modules）
 *   3. PATH 中的 ffprobe
 *   4. 常见安装目录（C:\ffmpeg\bin、/opt/homebrew/bin、/usr/local/bin ...）
 *   5. 应用数据目录下用户手动放置的 bin/ffprobe(.exe)
 * 全部找不到时：
 *   - 返回 available:false + 各操作系统的安装指引
 *   - 上层自动切换到纯脚本解析（probe-script）与「部分功能不可用」提示
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSyncCapture } = require('./spawn');

const EXE = process.platform === 'win32' ? '.exe' : '';

function tryResolveModule(name) {
  try {
    // eslint-disable-next-line import/no-dynamic-require, global-require
    const mod = require(name);
    return typeof mod === 'string' ? mod : mod && mod.path;
  } catch {
    return null;
  }
}

function probeVersion(bin) {
  try {
    const r = spawnSyncCapture(bin, ['-version'], { timeoutMs: 10000 });
    if (r.status !== 0) return null;
    const line = String(r.stdout || '').split(/\r?\n/).find((l) => l.trim()) || '';
    const m = line.match(/version\s+(\S+)/i);
    return { version: m ? m[1] : line.slice(0, 80), raw: line };
  } catch {
    return null;
  }
}

function collectCandidates(name, dataDir) {
  const envKey = name === 'ffmpeg' ? 'FFMPEG_PATH' : 'FFPROBE_PATH';
  const list = [];
  if (process.env[envKey]) list.push(process.env[envKey]);
  const modPath = tryResolveModule(`${name}-static`);
  if (modPath) list.push(modPath);
  list.push(name); // PATH
  const common = [
    `C:/ffmpeg/bin/${name}${EXE}`,
    `C:/Program Files/ffmpeg/bin/${name}${EXE}`,
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
    `/usr/bin/${name}`,
    `/snap/bin/${name}`,
  ];
  list.push(...common);
  // 桌面打包版：<应用目录>/resources/bin 下随包附带的可执行文件（可用才采用）
  if (process.resourcesPath) {
    list.push(path.join(process.resourcesPath, 'bin', `${name}${EXE}`));
  }
  if (dataDir) {
    list.push(path.join(dataDir, 'bin', `${name}${EXE}`));
    list.push(path.join(dataDir, 'bin', `${name}`));
  }
  return [...new Set(list.filter(Boolean))];
}

function locate(dataDir) {
  const result = { ffprobe: null, ffmpeg: null, probeInfo: null, ffmpegInfo: null };

  for (const cand of collectCandidates('ffprobe', dataDir)) {
    if (cand.includes(path.sep) || cand.includes('/') || path.isAbsolute(cand)) {
      if (!fs.existsSync(cand)) continue;
    }
    const info = probeVersion(cand);
    if (info) {
      result.ffprobe = cand;
      result.probeInfo = info;
      break;
    }
  }
  for (const cand of collectCandidates('ffmpeg', dataDir)) {
    if (cand.includes(path.sep) || cand.includes('/') || path.isAbsolute(cand)) {
      if (!fs.existsSync(cand)) continue;
    }
    const info = probeVersion(cand);
    if (info) {
      result.ffmpeg = cand;
      result.ffmpegInfo = info;
      break;
    }
  }
  return result;
}

function installGuide() {
  const lines = [];
  if (process.platform === 'win32') {
    lines.push('Windows：winget install --id Gyan.FFmpeg -e  或  scoop install ffmpeg');
    lines.push('  或下载 https://www.gyan.dev/ffmpeg/builds/ 解压后把 bin 目录加入 PATH');
    lines.push('  也可把 ffmpeg.exe / ffprobe.exe 直接放进本工具的 data/bin 目录');
  } else if (process.platform === 'darwin') {
    lines.push('macOS：brew install ffmpeg（若提示命令不存在，先安装 Homebrew）');
    lines.push('  也可把 ffmpeg / ffprobe 放进本工具的 data/bin 目录');
  } else {
    lines.push('Linux：sudo apt install ffmpeg  /  sudo dnf install ffmpeg  /  pacman -S ffmpeg');
    lines.push('  也可把 ffmpeg / ffprobe 放进本工具的 data/bin 目录');
  }
  lines.push('设置环境变量 FFMPEG_PATH / FFPROBE_PATH 也可以直接指定可执行文件路径。');
  return lines;
}

class FFmpeg {
  constructor({ dataDir, override } = {}) {
    this.dataDir = dataDir;
    this.override = override || {};
    this.refresh();
  }

  refresh() {
    const found = locate(this.dataDir);
    this.ffprobe = this.override.ffprobe || found.ffprobe;
    this.ffmpeg = this.override.ffmpeg || found.ffmpeg;
    this.probeInfo = this.ffprobe ? (found.ffprobe && this.ffprobe === found.ffprobe ? found.probeInfo : probeVersion(this.ffprobe)) : null;
    this.ffmpegInfo = this.ffmpeg ? (found.ffmpeg && this.ffmpeg === found.ffmpeg ? found.ffmpegInfo : probeVersion(this.ffmpeg)) : null;
    this.available = Boolean(this.ffprobe);
    this.ffmpegAvailable = Boolean(this.ffmpeg);
    return this.status();
  }

  status() {
    return {
      ffprobe: this.available,
      ffmpeg: this.ffmpegAvailable,
      ffprobePath: this.ffprobe ? path.basename(this.ffprobe) : null,
      ffmpegPath: this.ffmpeg ? path.basename(this.ffmpeg) : null,
      ffprobeVersion: this.probeInfo ? this.probeInfo.version : null,
      ffmpegVersion: this.ffmpegInfo ? this.ffmpegInfo.version : null,
      installGuide: this.available && this.ffmpegAvailable ? [] : installGuide(),
    };
  }
}

module.exports = { FFmpeg, installGuide, probeVersion };
