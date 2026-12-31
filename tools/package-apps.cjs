#!/usr/bin/env node
'use strict';
/**
 * 打包脚本：生成 Windows 桌面目录版与便携压缩包。
 * 不依赖网络：使用本机找到的 Electron 运行时（或 --electron 指定），以及 Node 内置功能。
 *
 * 用法：node tools/package-apps.cjs [--electron <electron.exe>] [--ffmpeg <dir>] [--ytdlp <yt-dlp.exe>] [--skip-electron]
 * 产物：release/
 *   windows/MeowParse-win-x64/             目录版：MeowParse.exe + resources/{app,electron,bin}
 *   MeowParse-Portable-win-x64.zip         目录版压缩包
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawnSync, spawn } = require('node:child_process');
const os = require('node:os');
const { spawnSyncCapture } = require('../src/lib/spawn');

const ROOT = path.resolve(__dirname, '..');
const RELEASE = path.join(ROOT, 'release');
const args = process.argv.slice(2);
function arg(name, def) { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; }
const SKIP_ELECTRON = args.includes('--skip-electron');

function findElectronDir() {
  const given = arg('--electron', process.env.MEDIASCOPE_ELECTRON || '');
  const candidates = [given, path.join(os.homedir(), '.dsh', 'electron'), path.join(ROOT, 'node_modules', 'electron', 'dist'), path.join(ROOT, '.runtime', 'electron')].filter(Boolean);
  for (const c of candidates) { const exe = path.join(c, process.platform === 'win32' ? 'electron.exe' : 'electron'); if (fs.existsSync(exe)) return c; if (fs.existsSync(c) && fs.statSync(c).isFile()) return path.dirname(c); }
  return null;
}

function findYtdlp(given) {
  const os = require('node:os');
  const cands = [given, path.join(ROOT, '.cache-bin', 'yt-dlp.exe'), path.join(ROOT, 'data', 'bin', 'yt-dlp.exe'), path.join(os.homedir(), '.dsh', 'bin', 'yt-dlp.exe'), 'yt-dlp.exe'].filter(Boolean);
  for (const c of cands) { try { if (fs.existsSync(c) && fs.statSync(c).isFile() && fs.statSync(c).size > 1000000) return c; } catch { /* next */ } }
  return null;
}

function rmrf(p) { try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* ignore */ } }
function copyDir(src, dst, filter) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (filter && !filter(s, e)) continue;
    if (e.isDirectory()) copyDir(s, d, filter); else fs.copyFileSync(s, d);
  }
}
function zipDir(srcDir, zipFile) {
  rmrf(zipFile);
  // 使用 Windows 自带 tar.exe 的 zip 支持；经过 spawnSyncCapture，受限环境下自动退回文件重定向
  try {
    const r = spawnSyncCapture('tar.exe', ['-a', '-c', '-f', zipFile, '-C', path.dirname(srcDir), path.basename(srcDir)], { timeoutMs: 600000 });
    if (r.status === 0 && fs.existsSync(zipFile) && fs.statSync(zipFile).size > 1000) return true;
    process.stdout.write(`  tar 压缩返回 ${r.status}：${(r.stderr || '').slice(0, 200)}\n`);
  } catch (e) {
    process.stdout.write(`  tar 不可用：${e.message}\n`);
  }
  try {
    const ps = spawnSyncCapture('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -Path '${srcDir}' -DestinationPath '${zipFile}' -Force`], { timeoutMs: 600000 });
    return ps.status === 0 && fs.existsSync(zipFile);
  } catch {
    return false;
  }
}

// ============================================================================
// 1. Windows 桌面目录版
// ============================================================================
function buildWindows(electronDir) {
  process.stdout.write('\n▶ Windows 桌面版\n');
  const out = path.join(RELEASE, 'windows', 'MeowParse-win-x64');
  rmrf(out);
  fs.mkdirSync(out, { recursive: true });
  // ---- resources/app：应用代码（保持 src/ 与 electron/ 相对布局，main.cjs 的 require('../src/...') 才能命中） ----
  const appDir = path.join(out, 'resources', 'app');
  fs.mkdirSync(appDir, { recursive: true });
  copyDir(path.join(ROOT, 'bin'), path.join(appDir, 'bin'));
  copyDir(path.join(ROOT, 'src'), path.join(appDir, 'src'), (s, e) => !e.name.endsWith('.map'));
  fs.mkdirSync(path.join(appDir, 'electron'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'electron', 'main.cjs'), path.join(appDir, 'electron', 'main.cjs'));
  fs.copyFileSync(path.join(ROOT, 'electron', 'preload.cjs'), path.join(appDir, 'electron', 'preload.cjs'));
  if (fs.existsSync(path.join(ROOT, 'electron', 'browser-preload.cjs'))) fs.copyFileSync(path.join(ROOT, 'electron', 'browser-preload.cjs'), path.join(appDir, 'electron', 'browser-preload.cjs'));
  if (fs.existsSync(path.join(ROOT, 'electron', 'icon.png'))) fs.copyFileSync(path.join(ROOT, 'electron', 'icon.png'), path.join(appDir, 'electron', 'icon.png'));
  if (fs.existsSync(path.join(ROOT, 'electron', 'icon.ico'))) fs.copyFileSync(path.join(ROOT, 'electron', 'icon.ico'), path.join(appDir, 'electron', 'icon.ico'));
  fs.copyFileSync(path.join(ROOT, 'README.md'), path.join(appDir, 'README.md'));
  // settings.json：告诉主进程这是打包布局（resources/app 存在）
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  pkg.main = 'electron/main.cjs';
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify(pkg, null, 2), 'utf8');
  // 注意：上面先写入 package.json；Electron 主进程会读取 productName/version/main。保持 UTF-8 无 BOM。
  // ---- Electron 运行时：完整复制（包括 resources/default_app.asar 等） ----
  // 注意：Electron 的官方发行包结构是 <dist>/electron.exe + <dist>/resources/default_app.asar + ...
  //       即使我们通过命令行把 app 目录传给 electron.exe，运行时也必须能找到 resources 目录里的
  //       default_app.asar / 初始化资源，否则浏览器进程会在创建任何窗口前静默退出（表现为“双击没反应”）。
  //       因此这里不能再跳过源运行时下的 resources 目录。
  if (electronDir && !SKIP_ELECTRON) {
    const runtimeDir = path.join(out, 'resources', 'electron');
    fs.mkdirSync(runtimeDir, { recursive: true });
    let copied = 0, bytes = 0, copiedResources = 0;
    for (const e of fs.readdirSync(electronDir, { withFileTypes: true })) {
      const s = path.join(electronDir, e.name), d = path.join(runtimeDir, e.name);
      if (e.isDirectory()) {
        copyDir(s, d);
        if (e.name === 'resources') copiedResources = fs.readdirSync(d).length;
      } else { fs.copyFileSync(s, d); }
    }
    for (const e of fs.readdirSync(runtimeDir, { withFileTypes: true })) { if (e.isFile()) bytes += fs.statSync(path.join(runtimeDir, e.name)).size; copied += 1; }
    process.stdout.write(`  运行时已复制：${path.relative(ROOT, runtimeDir)}（${copied} 个顶层条目）\n`);
    // 运行时完整性检查：缺少 resources/default_app.asar 的 Electron 发行目录无法启动为 GUI 应用
    const required = ['electron.exe', 'resources/default_app.asar', 'resources.pak', 'icudtl.dat', 'locales/zh-CN.pak'];
    const missing = required.filter((rel) => !fs.existsSync(path.join(runtimeDir, rel)));
    if (missing.length) throw new Error(`Electron 运行时副本不完整，缺少：${missing.join(', ')}。请确认 --electron 指向的是完整的 Electron 发行目录（含 resources/default_app.asar）。`);
    process.stdout.write(`  运行时完整性检查通过（resources 下 ${copiedResources} 个条目，含 default_app.asar）\n`);
    // 额外生成「运行时修复包」：个别解压工具会漏掉深层小文件；启动器发现缺少 default_app.asar 时可自动从该包取出。
    try {
      const fixZip = path.join(runtimeDir, '..', 'electron-resources.zip');
      if (fs.existsSync(fixZip)) fs.rmSync(fixZip, { force: true });
      const fixSrc = fs.mkdtempSync(path.join(os.tmpdir(), 'meowparse-fix-'));
      fs.mkdirSync(path.join(fixSrc, 'resources'), { recursive: true });
      fs.copyFileSync(path.join(runtimeDir, 'resources', 'default_app.asar'), path.join(fixSrc, 'resources', 'default_app.asar'));
      const fixProc = spawnSyncCapture('tar.exe', ['-a', '-c', '-f', fixZip, '-C', fixSrc, 'resources'], { timeoutMs: 60000 });
      fs.rmSync(fixSrc, { recursive: true, force: true });
      if (fixProc.status === 0 && fs.existsSync(fixZip)) process.stdout.write(`  已生成运行时修复包：resources/electron-resources.zip（${fs.statSync(fixZip).size} 字节）\n`);
    } catch (e) { process.stdout.write('  （生成运行时修复包失败，可忽略：' + e.message + '）\n'); }
  } else {
    fs.mkdirSync(path.join(out, 'resources', 'electron'), { recursive: true });
    fs.writeFileSync(path.join(out, 'resources', 'electron', 'PUT-ELECTRON-RUNTIME-HERE.txt'), '将 Electron 运行时（electron.exe 及全部 dll / pak / locales 等）放入此目录，然后运行上级的 MeowParse.exe。\r\n', 'utf8');
  }
  // ffprobe ships with the package; consult --ffprobe or tools/ffprobe.exe below.
  // ffprobe in resources/bin completes local metadata and frame extraction without system installs.
  const ffProbeFile = [arg('--ffprobe', ''), path.join(ROOT, 'tools', 'ffprobe.exe'), path.join(arg('--ffmpeg', ''), 'ffprobe.exe')].find((q) => q && fs.existsSync(q));
  if (ffProbeFile) { const pb = path.join(out, 'resources', 'bin'); fs.mkdirSync(pb, { recursive: true }); fs.copyFileSync(ffProbeFile, path.join(pb, 'ffprobe.exe')); process.stdout.write('  已内置 ffprobe.exe\\n'); }
  // ---- 启动器 exe ----
  const launcherExe = path.join(ROOT, 'electron', 'MeowParse.exe');
  if (!fs.existsSync(launcherExe)) throw new Error('未找到 electron/MeowParse.exe，请先编译启动器');
  fs.copyFileSync(launcherExe, path.join(out, 'MeowParse.exe'));
  // ---- 可选 ffmpeg/ffprobe：--ffmpeg <包含 ffmpeg(.exe) 与 ffprobe(.exe) 的目录> ----
  const ffDir = arg('--ffmpeg', '');
  if (ffDir && fs.existsSync(ffDir)) {
    const binOut = path.join(out, 'resources', 'bin'); fs.mkdirSync(binOut, { recursive: true });
    for (const n of ['ffmpeg.exe', 'ffprobe.exe', 'ffmpeg', 'ffprobe']) { const p = path.join(ffDir, n); if (fs.existsSync(p) && fs.statSync(p).isFile()) { fs.copyFileSync(p, path.join(binOut, n)); process.stdout.write(`  已内置 ${n}\n`); } }
  }
  // ---- yt-dlp（链接解析）：--ytdlp <路径> 或自动在 .cache-bin / data/bin / PATH 中查找 ----
  const ytSrc = findYtdlp(arg('--ytdlp', ''));
  if (ytSrc) { const binOut = path.join(out, 'resources', 'bin'); fs.mkdirSync(binOut, { recursive: true }); fs.copyFileSync(ytSrc, path.join(binOut, 'yt-dlp.exe')); process.stdout.write(`  已内置 yt-dlp.exe（链接解析，来自 ${path.basename(path.dirname(ytSrc))}）\n`); } else { process.stdout.write('  （未找到 yt-dlp.exe：链接解析将在用户放入 resources\\bin 或 data\\bin 后可用）\n'); }
  // ---- 使用说明 ----
  fs.writeFileSync(path.join(out, '使用说明.txt'), [
    'MeowParse（喵解析）桌面版（Windows x64 便携目录版）',
    '',
    '1. 双击 MeowParse.exe 启动：以独立应用窗口打开简洁的新界面（浅色主题、左侧导航 + 媒体网格 + 底部播放条）。',
    '2. 媒体索引、封面、任务输出保存在用户数据目录（首次启动时自动创建）：',
    '   %APPDATA%\\MeowParse\\data   也可用 --data-dir 指定。',
    '3. ffprobe / ffmpeg：',
    '   · 若发行包 resources\\bin 内已附带则可直接使用；',
    '   · 否则请安装 ffmpeg（winget install Gyan.FFmpeg），或把 ffmpeg.exe / ffprobe.exe 放到',
    '     用户数据目录下的 data\\bin；',
    '   · 没有 ffprobe 时应用自动使用内置解析器并标注「部分字段缺失」；',
    '     没有 ffmpeg 时播放/解析仍可用，提取/裁剪/缩略图/波形会给出提示。',
    '4. 命令参数：--data-dir <目录>、--smoke（自检后退出）。本版本只使用独立应用窗口，已移除系统浏览器打开模式。',
    '5. 单机离线运行：HTTP 服务只监听 127.0.0.1 随机端口；所有文件仅在本机处理。',
    '6. 常用操作：点击卡片播放；左侧切换视频/音频/收藏/最近播放；顶部搜索与排序；播放条可调倍速、音量、循环模式、全屏；',
    '   右侧抽屉查看详情/同步歌词，并在「工具」中提取音轨、裁剪片段、生成缩略图与波形图；「导出」支持 JSON / CSV。',
    '   快捷键：空格 播放/暂停，←/→ 快退/快进 5 秒，↑/↓ 音量，M 静音，F 全屏（视频），P/N 上一首/下一首，Esc 关闭弹层。',
    '7. 链接解析（yt-dlp，已随包内置在 resources\\bin）：点击顶部「链接解析」或按 Ctrl+L，粘贴视频/音乐链接或分享文本，',
    '   点击「解析」，选择视频清晰度或仅音频，再点下载。支持 YouTube、哔哩哔哩、抖音、快手、小红书、微博、TikTok、Vimeo、',
    '   Twitch、SoundCloud、优酷、爱奇艺、腾讯视频、网易云音乐、QQ 音乐 等 1800+ 站点（取决于站点策略与网络）。',
    '   下载文件保存在数据目录 downloads\\ 并自动加入媒体库，可直接播放；需要登录/会员/地区限制的内容可能无法下载。',
    '   请仅下载你有权保存的内容。',
    '',
    '若启动提示找不到 Electron 运行时：请确认 resources\\electron\\electron.exe 存在且完整。',
  ].join('\r\n'), 'utf8');
  process.stdout.write(`  已生成目录版：${path.relative(ROOT, out)}\n`);
  return out;
}

// ============================================================================
// 主流程
// ============================================================================
(async () => {
  fs.mkdirSync(RELEASE, { recursive: true });
  const electronDir = findElectronDir();
  if (!electronDir && !SKIP_ELECTRON) throw new Error('未找到 Electron 运行时；请用 --electron 指定，或加 --skip-electron 只生成不含运行时的应用目录');
  if (electronDir) process.stdout.write(`Electron 运行时：${electronDir}\n`);
  const winDir = buildWindows(electronDir);
  // 压缩包
  process.stdout.write('\n▶ 生成压缩包\n');
  const zips = [
    [winDir, path.join(RELEASE, 'MeowParse-Portable-win-x64.zip')],
  ];
  for (const [dir, zip] of zips) { const ok = zipDir(dir, zip); process.stdout.write(`  ${ok ? '✓' : '✗'} ${path.relative(ROOT, zip)}${ok ? '（' + (fs.statSync(zip).size / 1024 / 1024).toFixed(1) + ' MB）' : ''}\n`); if (!ok) throw new Error('压缩失败：' + zip); }
  process.stdout.write('\n打包完成。\n');
})().catch((err) => { process.stderr.write('\n✗ 打包失败：' + (err && err.stack ? err.stack : err) + '\n'); process.exit(1); });
