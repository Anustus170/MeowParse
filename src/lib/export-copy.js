'use strict';
/**
 * 导出副本工具：把已生成的媒体、任务产物或图片/实况文件夹另存到用户选择的目录。
 * - 只读源文件，不移动、不改写原件；
 * - 目标目录不存在时自动创建；同名时追加 (2)(3)…，绝不覆盖已有文件；
 * - 返回的 path 是实际写入位置，前端据此提示。
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

function fail(message, code, status = 400) {
  return Object.assign(new Error(message), { code, status });
}

function cleanFileName(name) {
  let s = String(name || 'export').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '').trim();
  if (!s) s = 'export';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(s)) s = '_' + s;
  return s.slice(0, 180);
}

/** 校验并创建导出目录。返回解析后的绝对路径。 */
async function ensureExportDir(raw) {
  const input = String(raw == null ? '' : raw).trim();
  if (!input) throw fail('请选择或填写导出文件夹', 'EMPTY_EXPORT_DIR');
  if (input.includes('\0')) throw fail('导出目录包含非法字符', 'BAD_EXPORT_DIR');
  if (!path.isAbsolute(input)) throw fail('导出目录必须是完整路径，例如 D:\\Exports', 'BAD_EXPORT_DIR');
  const dir = path.resolve(input);
  if (dir === path.parse(dir).root) throw fail('不能直接把磁盘根目录作为导出目录，请选择一个文件夹', 'BAD_EXPORT_DIR');
  let st = null;
  try { st = await fsp.stat(dir); } catch { /* 不存在则创建 */ }
  if (st && !st.isDirectory()) throw fail('导出目标不是文件夹', 'BAD_EXPORT_DIR');
  if (!st) {
    try { await fsp.mkdir(dir, { recursive: true }); } catch (e) { throw fail('无法创建导出目录：' + (e.message || e), 'BAD_EXPORT_DIR'); }
  }
  try { await fsp.access(dir, fs.constants.R_OK | fs.constants.W_OK); } catch (e) { throw fail('导出目录不可写：' + (e.message || e), 'BAD_EXPORT_DIR'); }
  return dir;
}

function splitExt(name) {
  const ext = path.extname(name);
  return { base: ext ? name.slice(0, -ext.length) : name, ext };
}

/** 按 Windows 资源管理器习惯生成不冲突的名字：name (2).ext / folder (2)。 */
async function uniqueExportPath(dir, originalName) {
  const safe = cleanFileName(path.basename(String(originalName || 'export')));
  const { base, ext } = splitExt(safe);
  for (let i = 1; i <= 9999; i += 1) {
    const name = i === 1 ? safe : `${base} (${i})${ext}`;
    const full = path.join(dir, name);
    if (!fs.existsSync(full)) return { path: full, name };
  }
  const stamp = Date.now().toString(36);
  const name = `${base}-${stamp}${ext}`;
  return { path: path.join(dir, name), name };
}

async function copyFileToExport(src, dirRaw, opts = {}) {
  const source = path.resolve(String(src || ''));
  const st = await fsp.stat(source).catch(() => null);
  if (!st || !st.isFile()) throw fail('源文件不存在或已被移动：' + path.basename(source), 'EXPORT_SOURCE_MISSING', 404);
  if (st.size === 0) throw fail('源文件为空，无法导出：' + path.basename(source), 'EXPORT_SOURCE_EMPTY', 422);
  const dir = await ensureExportDir(dirRaw);
  const wanted = cleanFileName(path.basename(String(opts.name || path.basename(source))));
  const { base, ext } = splitExt(wanted);
  for (let i = 1; i <= 9999; i += 1) {
    const name = i === 1 ? wanted : `${base} (${i})${ext}`;
    const dest = path.join(dir, name);
    try {
      // COPYFILE_EXCL：目标存在时原子失败，避免与其它并发导出互相覆盖。
      await fsp.copyFile(source, dest, fs.constants.COPYFILE_EXCL);
      const outSt = await fsp.stat(dest).catch(() => null);
      return {
        ok: true, name, path: dest, dir, source, size: outSt ? outSt.size : st.size,
        sourceSize: st.size, type: 'file', bytes: outSt ? outSt.size : st.size,
      };
    } catch (e) {
      if (e && (e.code === 'EEXIST' || e.code === 'EPERM' && fs.existsSync(dest))) continue;
      throw fail('导出失败：' + (e.message || e), 'EXPORT_FAILED', 500);
    }
  }
  throw fail('导出失败：同名文件过多，无法生成新文件名', 'EXPORT_NAME_EXHAUSTED', 409);
}

async function dirStats(dir) {
  let bytes = 0; let files = 0;
  const walk = async (d) => {
    for (const e of await fsp.readdir(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) { files += 1; bytes += (await fsp.stat(p)).size; }
    }
  };
  await walk(dir);
  return { files, bytes };
}

/** 复制整个文件夹（原始图片集，或图片 + 实况视频的实况原片）。 */
async function copyDirToExport(srcDir, dirRaw) {
  const source = path.resolve(String(srcDir || ''));
  const st = await fsp.stat(source).catch(() => null);
  if (!st || !st.isDirectory()) throw fail('源文件夹不存在或已被移动', 'EXPORT_SOURCE_MISSING', 404);
  const dir = await ensureExportDir(dirRaw);
  if (path.resolve(source).toLowerCase() === path.resolve(dir).toLowerCase()) {
    // 导出到同一个父目录时在新名字下复制一份，绝不向源文件夹内递归复制自身。
  }
  let dest = ''; let name = '';
  for (let i = 1; i <= 9999; i += 1) {
    const n = cleanFileName(path.basename(source));
    name = i === 1 ? n : `${n} (${i})`;
    dest = path.join(dir, name);
    if (!fs.existsSync(dest)) break;
    dest = '';
  }
  if (!dest) throw fail('导出失败：目标目录存在过多同名文件夹', 'EXPORT_NAME_EXHAUSTED', 409);
  try { await fsp.cp(source, dest, { recursive: true, errorOnExist: true, force: false, dereference: true }); }
  catch (e) { await fsp.rm(dest, { recursive: true, force: true }).catch(() => {}); throw fail('导出文件夹失败：' + (e.message || e), 'EXPORT_FAILED', 500); }
  const stats = await dirStats(dest);
  return { ok: true, type: 'folder', name, path: dest, folder: dest, dir, source, files: stats.files, size: stats.bytes, bytes: stats.bytes };
}

module.exports = { copyFileToExport, copyDirToExport, ensureExportDir, uniqueExportPath, cleanFileName };
