'use strict';
/**
 * MeowParse 本机设置（data/settings.json）
 * ---------------------------------------------------------------------------
 * 只保存少量与界面/归档相关的设置，全部经过白名单校验：
 *   theme        light | dark | system
 *   language     zh-CN | en-US
 *   archiveRoot  归档根目录（默认取系统下载目录）
 *   archiveMode  move | copy
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const THEMES = ['light', 'dark', 'system'];
const LANGUAGES = ['zh-CN', 'en-US'];
const ARCHIVE_MODES = ['move', 'copy'];

function defaultDownloadsDir() {
  try {
    const home = os.homedir();
    if (process.platform === 'win32') {
      // Windows 的「下载」目录可能被重定向到其它盘，优先使用已知文件夹。
      const candidate = path.join(home, 'Downloads');
      if (fs.existsSync(candidate)) return candidate;
      const profile = process.env.USERPROFILE || home;
      const fallback = path.join(profile, 'Downloads');
      if (fs.existsSync(fallback)) return fallback;
    } else if (process.platform === 'darwin') {
      return path.join(home, 'Downloads');
    } else {
      return path.join(home, 'Downloads');
    }
    return path.join(home, 'Downloads');
  } catch {
    return path.join(process.cwd(), 'downloads');
  }
}

function isFilesystemRoot(abs) {
  const parsed = path.parse(abs);
  return path.resolve(abs).toLowerCase() === path.resolve(parsed.root).toLowerCase();
}

function friendlyFsError(err) {
  const code = err && err.code;
  if (code === 'ENOENT') return '目录不存在';
  if (code === 'EACCES' || code === 'EPERM') return '没有访问该目录的权限';
  if (code === 'ENOTDIR') return '路径中包含的不是文件夹';
  if (code === 'ENOSPC') return '磁盘空间不足';
  if (code === 'EROFS') return '目标磁盘是只读的';
  return err && err.message ? err.message : String(err);
}

/** 校验归档目录：必须是绝对路径、真实目录、可写，且不能直接使用磁盘根目录 */
async function validateArchiveRoot(input, { create = true } = {}) {
  const raw = String(input == null ? '' : input).trim();
  if (!raw) throw Object.assign(new Error('请填写归档目录'), { status: 400, code: 'EMPTY_ARCHIVE_ROOT' });
  if (raw.includes('\0')) throw Object.assign(new Error('归档路径包含非法字符'), { status: 400, code: 'BAD_ARCHIVE_ROOT' });
  if (!path.isAbsolute(raw)) throw Object.assign(new Error('归档目录必须填写完整路径'), { status: 400, code: 'BAD_ARCHIVE_ROOT' });
  let abs;
  try { abs = path.resolve(raw); } catch { throw Object.assign(new Error('归档路径无效'), { status: 400, code: 'BAD_ARCHIVE_ROOT' }); }
  if (isFilesystemRoot(abs)) throw Object.assign(new Error('不能直接使用磁盘根目录作为归档目录，请选择一个文件夹'), { status: 400, code: 'BAD_ARCHIVE_ROOT' });
  let st = null;
  try {
    st = await fsp.stat(abs);
  } catch (err) {
    if (err && err.code === 'ENOENT' && create) {
      try {
        await fsp.mkdir(abs, { recursive: true });
        st = await fsp.stat(abs);
      } catch (mkErr) {
        throw Object.assign(new Error(`无法创建归档目录：${friendlyFsError(mkErr)}`), { status: 400, code: 'BAD_ARCHIVE_ROOT' });
      }
    } else {
      throw Object.assign(new Error(`归档目录不可用：${friendlyFsError(err)}`), { status: 400, code: 'BAD_ARCHIVE_ROOT' });
    }
  }
  if (!st || !st.isDirectory()) throw Object.assign(new Error('归档路径不是文件夹'), { status: 400, code: 'BAD_ARCHIVE_ROOT' });
  try {
    await fsp.access(abs, fs.constants.W_OK);
  } catch (err) {
    throw Object.assign(new Error(`归档目录不可写：${friendlyFsError(err)}`), { status: 400, code: 'BAD_ARCHIVE_ROOT' });
  }
  return abs;
}

class SettingsStore {
  constructor({ dataDir, defaults = {} } = {}) {
    this.dataDir = dataDir || process.cwd();
    this.file = path.join(this.dataDir, 'settings.json');
    this.defaultArchiveRoot = defaults.archiveRoot || defaultDownloadsDir();
    this.defaults = {
      theme: THEMES.includes(defaults.theme) ? defaults.theme : 'light',
      language: LANGUAGES.includes(defaults.language) ? defaults.language : 'zh-CN',
      archiveRoot: this.defaultArchiveRoot,
      archiveMode: ARCHIVE_MODES.includes(defaults.archiveMode) ? defaults.archiveMode : 'move',
    };
    this.values = { ...this.defaults };
    this.loaded = false;
    this.warning = null;
  }

  async load() {
    let raw = null;
    try { raw = JSON.parse(await fsp.readFile(this.file, 'utf8')); } catch { raw = null; }
    if (raw && typeof raw === 'object') {
      if (THEMES.includes(raw.theme)) this.values.theme = raw.theme;
      if (LANGUAGES.includes(raw.language)) this.values.language = raw.language;
      if (ARCHIVE_MODES.includes(raw.archiveMode)) this.values.archiveMode = raw.archiveMode;
      if (typeof raw.archiveRoot === 'string' && raw.archiveRoot.trim()) {
        try {
          this.values.archiveRoot = await validateArchiveRoot(raw.archiveRoot, { create: true });
        } catch (err) {
          this.warning = `原归档目录不可用，已恢复默认目录：${friendlyFsError(err)}`;
        }
      }
    }
    // 确保当前归档目录存在且可写；默认下载目录不可用时退回 data/archive。
    try {
      this.values.archiveRoot = await validateArchiveRoot(this.values.archiveRoot, { create: true });
    } catch (err) {
      this.warning = `默认归档目录不可用：${friendlyFsError(err)}`;
      const fallback = path.join(this.dataDir, 'archive');
      try {
        this.values.archiveRoot = await validateArchiveRoot(fallback, { create: true });
      } catch {
        this.values.archiveRoot = path.resolve(this.dataDir);
      }
    }
    this.loaded = true;
    await this.save().catch(() => {});
    return this.all();
  }

  async save() {
    await fsp.mkdir(this.dataDir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(this.values, null, 2), 'utf8');
    try {
      await fsp.rename(tmp, this.file);
    } catch {
      await fsp.rm(this.file, { force: true }).catch(() => {});
      await fsp.rename(tmp, this.file);
    }
  }

  get(key) {
    return this.values[key];
  }

  all() {
    return { ...this.values };
  }

  async update(patch = {}) {
    const next = { ...this.values };
    if (patch.theme !== undefined) {
      if (!THEMES.includes(patch.theme)) throw Object.assign(new Error('主题只能是 light、dark 或 system'), { status: 400, code: 'BAD_THEME' });
      next.theme = patch.theme;
    }
    if (patch.language !== undefined) {
      if (!LANGUAGES.includes(patch.language)) throw Object.assign(new Error('界面语言只能是 zh-CN 或 en-US'), { status: 400, code: 'BAD_LANGUAGE' });
      next.language = patch.language;
    }
    if (patch.archiveMode !== undefined) {
      if (!ARCHIVE_MODES.includes(patch.archiveMode)) throw Object.assign(new Error('归档方式只能是 move 或 copy'), { status: 400, code: 'BAD_ARCHIVE_MODE' });
      next.archiveMode = patch.archiveMode;
    }
    if (patch.archiveRoot !== undefined) {
      next.archiveRoot = await validateArchiveRoot(patch.archiveRoot, { create: true });
    }
    this.values = next;
    await this.save();
    return this.all();
  }
}

module.exports = { SettingsStore, validateArchiveRoot, defaultDownloadsDir, friendlyFsError, THEMES, LANGUAGES, ARCHIVE_MODES };
