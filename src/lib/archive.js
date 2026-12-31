'use strict';
/**
 * 拖拽归档（本地视频 / 音乐）
 * ---------------------------------------------------------------------------
 * - 支持多文件批量归档；每个文件生成同名文件夹，文件放入其中
 * - move：移动（同一分区 rename，跨分区复制后删除源文件）；copy：复制
 * - 永不覆盖已有文件；同名文件夹或同名目标已存在时追加 " (2)" 等序号
 * - 失败时保留源文件，返回明确原因
 * - 可选：为归档后的本地视频提取首帧缩略图（依赖 ffmpeg）
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnCapture } = require('./spawn');
const { friendlyFsError } = require('./settings');
const { systemTrashItem } = require('./trash');

const ARCHIVE_VIDEO_EXTS = new Set(['.mp4', '.mkv', '.mov', '.flv', '.avi', '.webm', '.wmv', '.ts', '.m4v']);
const ARCHIVE_AUDIO_EXTS = new Set(['.mp3', '.flac', '.m4a', '.wav', '.aac', '.ogg', '.opus', '.wma']);
const MAX_ARCHIVE_BYTES = 20 * 1024 * 1024 * 1024;
const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function archiveKindOf(file) {
  const ext = path.extname(String(file || '')).toLowerCase();
  if (ARCHIVE_VIDEO_EXTS.has(ext)) return 'video';
  if (ARCHIVE_AUDIO_EXTS.has(ext)) return 'audio';
  return null;
}

/** 清理生成文件夹用的名称（保留中文/空格，替换文件系统非法字符） */
function safeFolderName(name) {
  let s = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim();
  if (!s) s = '未命名';
  if (WIN_RESERVED.test(s)) s = `_${s}`;
  if (s.length > 120) s = s.slice(0, 120).replace(/[. ]+$/g, '');
  return s || '未命名';
}

async function exists(p) {
  try { await fsp.access(p); return true; } catch { return false; }
}

/** 生成不覆盖任何已有文件的目录/文件路径 */
async function uniqueDirPath(root, baseName) {
  let candidate = path.join(root, safeFolderName(baseName));
  let i = 1;
  for (;;) {
    if (!(await exists(candidate))) return candidate;
    i += 1;
    if (i > 2000) return path.join(root, `${safeFolderName(baseName)}-${Date.now()}`);
    candidate = path.join(root, `${safeFolderName(baseName)} (${i})`);
  }
}

async function uniqueFilePath(dir, fileName) {
  const ext = path.extname(fileName);
  const base = fileName.slice(0, fileName.length - ext.length);
  let candidate = path.join(dir, fileName);
  let i = 1;
  for (;;) {
    if (!(await exists(candidate))) return candidate;
    i += 1;
    candidate = path.join(dir, `${base} (${i})${ext}`);
    if (i > 2000) return path.join(dir, `${base}-${Date.now()}${ext}`);
  }
}

async function copyFileAtomic(src, dst) {
  const tmp = `${dst}.meowparse-${process.pid}-${crypto.randomBytes(4).toString('hex')}.part`;
  try {
    await fsp.copyFile(src, tmp, fs.constants.COPYFILE_EXCL);
    const [a, b] = await Promise.all([fsp.stat(src), fsp.stat(tmp)]);
    if (a.size !== b.size) throw new Error('复制后的文件大小与原文件不一致');
    await fsp.rename(tmp, dst);
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

/** 为本地视频提取首帧（写入 data/frames/<hash>.jpg） */
async function extractFirstFrame(ffmpegPath, srcAbs, outDir, { timeoutMs = 30000 } = {}) {
  if (!ffmpegPath || !srcAbs) return null;
  try {
    await fsp.mkdir(outDir, { recursive: true });
    const st = await fsp.stat(srcAbs);
    const hash = crypto.createHash('sha1').update(`${path.resolve(srcAbs)}:${st.size}:${st.mtimeMs}`).digest('hex').slice(0, 20);
    const outFile = path.join(outDir, `${hash}.jpg`);
    if (await exists(outFile)) return { file: outFile, hash };
    const tmp = path.join(outDir, `${hash}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.jpg`);
    const r = await spawnCapture(ffmpegPath, [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', srcAbs,
      '-frames:v', '1', '-vf', "scale='min(640,iw)':-2", '-q:v', '4', '-an', '-update', '1', tmp,
    ], { timeoutMs }).promise;
    if (r.code !== 0) { await fsp.rm(tmp, { force: true }).catch(() => {}); return null; }
    const s = await fsp.stat(tmp).catch(() => null);
    if (!s || s.size < 200) { await fsp.rm(tmp, { force: true }).catch(() => {}); return null; }
    try { await fsp.rename(tmp, outFile); } catch { await fsp.rm(tmp, { force: true }).catch(() => {}); }
    return { file: outFile, hash };
  } catch { return null; }
}

class ArchiveManager {
  constructor({ dataDir, ffmpeg, settings, library, guard, onChange = () => {} } = {}) {
    this.dataDir = dataDir;
    this.ffmpeg = ffmpeg || null;
    this.settings = settings;
    this.library = library || null;
    this.guard = guard || null;
    this.framesDir = path.join(dataDir, 'frames');
    this.history = [];
    this.onChange = onChange;
  }

  listHistory() {
    return this.history.slice(0, 100);
  }

  async getRoot() {
    if (this.settings) return this.settings.get('archiveRoot');
    return path.join(this.dataDir, 'archive');
  }

  async getMode() {
    return this.settings ? this.settings.get('archiveMode') || 'move' : 'move';
  }

  /**
   * 归档一个文件。返回 {ok, source, folder, target, moved, copied, error, kind, frame}
   */
  async archiveOne(srcAbs, opts = {}) {
    const startedAt = Date.now();
    const src = path.resolve(String(srcAbs || ''));
    const record = { id: crypto.randomBytes(8).toString('hex'), source: src, name: path.basename(src), ok: false, startedAt };
    try {
      const kind = archiveKindOf(src);
      if (!kind) throw Object.assign(new Error('不支持的文件类型（仅支持常见视频与音乐文件）'), { code: 'UNSUPPORTED_TYPE' });
      const st = await fsp.stat(src).catch(() => null);
      if (!st || !st.isFile()) throw Object.assign(new Error('源文件不存在或不是文件'), { code: 'SOURCE_MISSING' });
      if (st.size <= 0) throw Object.assign(new Error('空文件（0 字节）'), { code: 'EMPTY_FILE' });
      if (st.size > MAX_ARCHIVE_BYTES) throw Object.assign(new Error('文件大于 20GB，已跳过'), { code: 'TOO_LARGE' });
      const root = opts.root ? await opts.root : await this.getRoot();
      record.root = root;
      const mode = opts.mode || (await this.getMode());
      if (path.resolve(root).toLowerCase() === path.resolve(src).toLowerCase()) throw Object.assign(new Error('归档目录不能与源文件相同'), { code: 'BAD_TARGET' });
      const folder = await uniqueDirPath(root, opts.folderName || path.basename(src, path.extname(src)));
      await fsp.mkdir(folder, { recursive: false }).catch(async (err) => {
        // 并发归档可能撞到同一个目录名：重新生成
        if (err && err.code === 'EEXIST') return;
        throw err;
      });
      const target = await uniqueFilePath(folder, path.basename(src));
      if (mode === 'copy') {
        await copyFileAtomic(src, target);
        record.copied = true;
        record.moved = false;
      } else {
        try {
          await fsp.rename(src, target);
          record.moved = true;
          record.copied = false;
        } catch (err) {
          if (err && err.code === 'EXDEV') {
            await copyFileAtomic(src, target);
            await fsp.unlink(src);
            record.moved = true;
            record.copied = false;
          } else {
            throw err;
          }
        }
      }
      record.ok = true;
      record.kind = kind;
      record.folder = folder;
      record.target = target;
      record.mode = mode;
      record.size = st.size;
      record.finishedAt = Date.now();

      // 可选增强：本地视频提取首帧缩略图
      if (kind === 'video' && this.ffmpeg && this.ffmpeg.ffmpeg) {
        try {
          const frame = await extractFirstFrame(this.ffmpeg.ffmpeg, target, this.framesDir);
          if (frame) {
            record.frame = `/api/archive/frame/${frame.hash}.jpg`;
            record.frameFile = frame.file;
          }
        } catch { /* 缩略图失败不影响归档 */ }
      }
    } catch (err) {
      record.ok = false;
      record.error = friendlyFsError(err);
      record.errorCode = err && err.code || 'ARCHIVE_FAILED';
      record.finishedAt = Date.now();
    }
    this.history.unshift(record);
    if (this.history.length > 200) this.history.length = 200;
    try { this.onChange(record); } catch { /* ignore */ }
    return record;
  }

  /** 批量归档（顺序执行，避免同目录竞争） */
  async archiveMany(files, opts = {}) {
    const results = [];
    let root;
    try { root = opts.root ? await opts.root : await this.getRoot(); } catch (err) { root = await this.getRoot(); }
    for (const f of files) {
      // eslint-disable-next-line no-await-in-loop
      results.push(await this.archiveOne(f, { ...opts, root }));
    }
    return results;
  }

  /** 查找本次运行中创建的归档记录（界面上的删除/还原只接受记录 ID，不接受任意路径）。 */
  getRecord(id) {
    return this.history.find((h) => h.id === String(id || '')) || null;
  }

  /**
   * 处理已归档的文件：
   * - trash:   移入系统回收站（由桌面主进程注入 shell.trashItem）
   * - restore: 放回拖入前的原始位置；绝不覆盖原位置已存在的同名文件
   * 成功后移除本次创建的归档文件和空文件夹，并标记记录，避免重复操作。
   */
  async removeArchived(id, action, { trashItem } = {}) {
    if (!['trash', 'restore'].includes(action)) throw Object.assign(new Error('不支持的移除方式'), { status: 400, code: 'BAD_REMOVE_ACTION' });
    const record = this.getRecord(id);
    if (!record) throw Object.assign(new Error('找不到该归档记录，它可能已过期或已被处理'), { status: 404, code: 'ARCHIVE_RECORD_NOT_FOUND' });
    if (!record.ok || !record.target) throw Object.assign(new Error('该记录没有可处理的归档文件'), { status: 409, code: 'ARCHIVE_FILE_MISSING' });
    if (record.removed) throw Object.assign(new Error(record.removedAction === 'trash' ? '该文件已移入回收站' : '该文件已放回原位置'), { status: 409, code: 'ARCHIVE_ALREADY_REMOVED' });
    const target = path.resolve(record.target);
    const root = path.resolve(record.root || (await this.getRoot()));
    const rel = path.relative(root, target);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw Object.assign(new Error('归档文件不在所属归档目录中，已拒绝操作'), { status: 400, code: 'ARCHIVE_OUTSIDE_ROOT' });
    const st = await fsp.stat(target).catch(() => null);
    if (!st || !st.isFile()) throw Object.assign(new Error('归档文件已不在原位置，可能被移动或删除'), { status: 404, code: 'ARCHIVE_FILE_MISSING' });
    await fsp.access(target).catch(() => { throw Object.assign(new Error('没有访问该归档文件的权限'), { status: 403, code: 'ARCHIVE_ACCESS_DENIED' }); });

    if (action === 'trash') {
      const doTrash = typeof trashItem === 'function' ? trashItem : systemTrashItem;
      try {
        await doTrash(target, { id: record.id, source: record.source });
      } catch (err) {
        throw Object.assign(new Error('移入回收站失败：' + friendlyFsError(err)), { status: 502, code: 'TRASH_FAILED' });
      }
      if (await exists(target)) throw Object.assign(new Error('文件未能移入回收站（可能被其他程序占用），原文件未改动'), { status: 409, code: 'TRASH_FAILED' });
    } else {
      const original = path.resolve(record.source || '');
      if (!record.source || original === target) throw Object.assign(new Error('归档记录缺少可还原的原始位置'), { status: 409, code: 'SOURCE_MISSING' });
      const parent = path.dirname(original);
      const parentStat = await fsp.stat(parent).catch(() => null);
      if (!parentStat || !parentStat.isDirectory()) throw Object.assign(new Error('原文件夹已不存在，无法放回原位置：' + parent), { status: 409, code: 'SOURCE_FOLDER_MISSING' });
      if (await exists(original)) throw Object.assign(new Error('原位置已有同名文件，为避免覆盖未执行还原；请改用「移入回收站」'), { status: 409, code: 'ORIGINAL_EXISTS' });
      try {
        await fsp.rename(target, original);
      } catch (err) {
        if (err && err.code === 'EXDEV') {
          await copyFileAtomic(target, original);
          await fsp.unlink(target);
        } else {
          throw Object.assign(new Error('放回原位置失败：' + friendlyFsError(err)), { status: 502, code: 'RESTORE_FAILED' });
        }
      }
      record.restoredPath = original;
    }

    // 只清理本次归档创建的那个空文件夹（不越过 root，不递归删除）。
    let folderRemoved = false;
    const folder = record.folder ? path.resolve(record.folder) : '';
    if (folder && folder !== root && path.dirname(folder) === root) {
      try {
        const rest = await fsp.readdir(folder);
        if (!rest.length) { await fsp.rmdir(folder); folderRemoved = true; }
      } catch { /* 非空或已删除，无需处理 */ }
    }
    record.removed = true;
    record.removedAt = Date.now();
    record.removedAction = action;
    try { this.onChange(record); } catch { /* ignore */ }
    return { id: record.id, action, target, restoredPath: action === 'restore' ? record.restoredPath : null, folderRemoved, source: record.source };
  }

  /** 在用户添加的根目录 / 下载根中寻找归档目标对应的媒体库条目（用于即时刷新） */
  async findLibraryItem(targetAbs) {
    if (!this.library) return null;
    try {
      const item = await this.library.getByPath(targetAbs);
      return item && item.id ? item : null;
    } catch { return null; }
  }

  /** 删除单个已生成文件到系统回收站（任务结果 / 裁剪成品 / 图片文件夹共用）。
   *  只做极小的范围保护：不能让调用者误把磁盘根目录送入回收站。 */
  async trashPath(abs, { trashItem } = {}) {
    const doTrash = typeof trashItem === 'function' ? trashItem : systemTrashItem;
    const p = path.resolve(String(abs || ''));
    if (!abs || p === path.parse(p).root) throw Object.assign(new Error('无效的删除路径'), { status: 400, code: 'BAD_TRASH_PATH' });
    if (!(await exists(p))) throw Object.assign(new Error('文件已不存在，可能已被移动、删除或放入回收站'), { status: 404, code: 'TRASH_SOURCE_MISSING' });
    try { await doTrash(p); } catch (err) { throw Object.assign(new Error('移入回收站失败：' + friendlyFsError(err)), { status: 502, code: 'TRASH_FAILED' }); }
    if (await exists(p)) throw Object.assign(new Error('文件未能移入回收站（可能被其他程序占用），原文件未改动'), { status: 409, code: 'TRASH_FAILED' });
    return { ok: true, path: p, name: path.basename(p) };
  }
}

module.exports = { ArchiveManager, archiveKindOf, safeFolderName, extractFirstFrame, ARCHIVE_VIDEO_EXTS, ARCHIVE_AUDIO_EXTS };
