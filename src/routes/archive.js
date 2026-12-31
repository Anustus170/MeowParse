'use strict';
/**
 * 归档与首帧提取路由
 * ---------------------------------------------------------------------------
 *   GET  /api/archive/state            归档根目录、归档方式、最近记录
 *   POST /api/archive/config           更新归档目录 / 归档方式（立即生效）
 *   POST /api/archive/files            批量归档本地文件（拖拽/选择后上传路径清单）
 *   GET  /api/archive/frame/:hash      访问 data/frames 中的本地首帧缩略图
 *   POST /api/archive/frame            为一个媒体库条目生成首帧缩略图
 *   GET  /api/media/:id/frame          媒体条目的首帧缩略图（按需生成并缓存）
 *
 * 拖拽文件由 Electron preload 提供的 getPathForFile(file) 解析真实路径，无需把
 * 大文件通过 HTTP 上传到本机服务。
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { extractFirstFrame, archiveKindOf } = require('../lib/archive');

module.exports = function archiveRoutes(router, app) {
  const { dataDir, ffmpeg, library, settings, archive, db } = app;
  const framesDir = path.join(dataDir, 'frames');
  const frameJobs = new Map();

  async function ensureFrameForFile(abs) {
    if (!ffmpeg || !ffmpeg.ffmpeg) return null;
    if (archiveKindOf(abs) !== 'video') return null;
    const st = await fsp.stat(abs).catch(() => null);
    if (!st || !st.isFile()) return null;
    const hash = crypto.createHash('sha1').update(`${path.resolve(abs)}:${st.size}:${st.mtimeMs}`).digest('hex').slice(0, 20);
    const file = path.join(framesDir, `${hash}.jpg`);
    if (await fsp.stat(file).catch(() => null)) return { hash, file };
    if (!frameJobs.has(hash)) {
      frameJobs.set(hash, extractFirstFrame(ffmpeg.ffmpeg, abs, framesDir).finally(() => frameJobs.delete(hash)));
    }
    const r = await frameJobs.get(hash);
    return r && r.file ? { hash, file: r.file } : null;
  }

  router.get('/api/archive/state', async (ctx) => {
    ctx.ok({ ok: true,
      archiveRoot: settings ? settings.get('archiveRoot') : path.join(dataDir, 'archive'),
      archiveMode: settings ? settings.get('archiveMode') : 'move',
      theme: settings ? settings.get('theme') : 'light',
      language: settings ? settings.get('language') : 'zh-CN',
      history: archive ? archive.listHistory().slice(0, 30).map((h) => ({
        id: h.id, name: h.name, ok: h.ok, error: h.error || null, target: h.target || null, folder: h.folder || null,
        moved: Boolean(h.moved), copied: Boolean(h.copied), kind: h.kind || null, size: h.size || 0, frame: h.frame || null, finishedAt: h.finishedAt || null,
      })) : [],
      ffmpeg: Boolean(ffmpeg && ffmpeg.ffmpeg),
    });
  });

  /** 删除已归档文件：移入系统回收站，或放回拖入前的原始位置（不覆盖已有文件）。 */
  router.post('/api/archive/remove', async (ctx) => {
    if (!archive) throw Object.assign(new Error('归档模块不可用'), { status: 503, code: 'NO_ARCHIVE' });
    const body = await ctx.json().catch(() => ({}));
    const id = String(body.id || '').trim();
    const action = body.action === 'trash' ? 'trash' : (body.action === 'restore' ? 'restore' : null);
    if (!id || !action) throw Object.assign(new Error('请指定归档记录和操作方式'), { status: 400, code: 'BAD_REMOVE_REQUEST' });
    let rec;
    try {
      rec = await archive.removeArchived(id, action, { trashItem: app.trashItem });
    } catch (err) {
      if (err && err.status) throw err;
      throw Object.assign(new Error('处理归档文件失败：' + ((err && err.message) || err)), { status: 500, code: 'ARCHIVE_REMOVE_FAILED' });
    }
    // 归档索引中的条目已经失效：移除它；若为还原，再把文件按原始位置重新解析入库
    // （解析失败不回滚已成功的文件移动，只给出 warning）。
    try { if (db) await db.run('DELETE FROM files WHERE abspath = ?', [rec.target]); } catch { /* ignore */ }
    let media = null; let ingestError = null;
    if (action === 'restore' && rec.restoredPath) {
      try { media = await library.ingestFile(rec.restoredPath, { source: 'restore' }); }
      catch (err) { ingestError = (err && err.message) || String(err); }
    }
    ctx.ok({ ok: true, result: { ...rec, media, ingestError } });
  });

  router.post('/api/archive/config', async (ctx) => {
    if (!settings) throw Object.assign(new Error('设置模块不可用'), { status: 503, code: 'NO_SETTINGS' });
    const body = await ctx.json().catch(() => ({}));
    const patch = {};
    if (body.archiveRoot !== undefined) patch.archiveRoot = body.archiveRoot;
    if (body.archiveMode !== undefined) patch.archiveMode = body.archiveMode;
    if (body.theme !== undefined) patch.theme = body.theme;
    if (body.language !== undefined) patch.language = body.language;
    const next = await settings.update(patch);
    ctx.ok({ ok: true, archiveRoot: next.archiveRoot, archiveMode: next.archiveMode, theme: next.theme, language: next.language });
  });

  router.post('/api/archive/files', async (ctx) => {
    if (!archive) throw Object.assign(new Error('归档模块不可用'), { status: 503, code: 'NO_ARCHIVE' });
    const body = await ctx.json().catch(() => ({}));
    const files = Array.isArray(body.files) ? body.files.filter((x) => typeof x === 'string' && x.trim()).slice(0, 200) : [];
    if (!files.length) throw Object.assign(new Error('没有可归档的文件'), { status: 400, code: 'EMPTY_FILES' });
    const mode = body.mode === 'copy' ? 'copy' : (body.mode === 'move' ? 'move' : undefined);
    // Default: archive and immediately parse into the media UI. The legacy file-only
    // behaviour remains available to explicit API callers via ingest:false.
    const shouldIngest = body.ingest !== false;
    const folderName = typeof body.folderName === 'string' && body.folderName.trim() ? body.folderName.trim() : undefined;
    const results = [];
    for (const f of files) {
      // eslint-disable-next-line no-await-in-loop
      const rec = await archive.archiveOne(f, { mode, folderName });
      const row = {
        id: rec.id, name: rec.name, source: rec.source, ok: rec.ok, error: rec.error || null, kind: rec.kind || null,
        folder: rec.folder || null, target: rec.target || null, moved: Boolean(rec.moved), copied: Boolean(rec.copied),
        size: rec.size || 0, frame: rec.frame || null, frameFile: rec.frameFile || null,
      };
      if (rec.ok && rec.target && shouldIngest && rec.kind) {
        try {
          const item = await library.ingestFile(rec.target, { title: rec.title || undefined, artist: rec.artist || undefined, source: 'archive' });
          row.media = item;
          row.ingested = true;
          // 优先保留已生成的归档首帧（/api/archive/frame/<hash>.jpg），其次才是媒体条目的封面/首帧。
          row.frame = row.frame || item.coverUrl || item.frameUrl;
        } catch (e) {
          row.ingested = false;
          row.ingestError = (e && e.message) || String(e);
        }
      }
      results.push(row);
    }
    const succeeded = results.filter((r) => r.ok).length;
    ctx.ok({ ok: true, results, succeeded, failed: results.length - succeeded, archived: results.filter((r) => r.ok && !r.ingestError).length, ingestFailed: results.filter((r) => r.ok && r.ingested === false).length, archiveRoot: await archive.getRoot() });
  });

  /** 本机文件/文件夹选择后直接归档入库（不在界面暴露绝对路径）。来源路径仅在本进程内使用。 */
  router.post('/api/archive/local', async (ctx) => {
    if (!archive) throw Object.assign(new Error('归档模块不可用'), { status: 503, code: 'NO_ARCHIVE' });
    const body = await ctx.json().catch(() => ({}));
    const input = Array.isArray(body.files) ? body.files : (body.files ? [body.files] : []);
    const consumed = []; const results = [];
    for (const raw of input.slice(0, 200)) {
      const src = path.resolve(String(raw || ''));
      const st = await fsp.stat(src).catch(() => null);
      if (!st) { results.push({ ok: false, source: src, name: path.basename(src), error: '文件不存在或无法访问' }); continue; }
      let entries;
      if (st.isDirectory()) {
        const names = (await fsp.readdir(src, { withFileTypes: true }).catch(() => [])).filter((d) => d.isFile() && archiveKindOf(d.name)).map((d) => d.name);
        entries = names.slice(0, 100).map((name) => ({ path: path.join(src, name), folder: path.basename(src) }));
        if (!entries.length) { results.push({ ok: false, source: src, name: path.basename(src), error: '文件夹中没有支持的视频或音频文件' }); continue; }
      } else entries = [{ path: src, folder: undefined }];
      for (const entry of entries) {
        const before = results.length;
        const rec = await archive.archiveOne(entry.path, { mode: body.mode === 'copy' ? 'copy' : (body.mode === 'move' ? 'move' : undefined), folderName: entry.folder });
        const row = { id: rec.id, name: rec.name, source: rec.source, ok: rec.ok, error: rec.error || null, kind: rec.kind || null, folder: rec.folder || null, target: rec.target || null, moved: Boolean(rec.moved), copied: Boolean(rec.copied), size: rec.size || 0, frame: rec.frame || null };
        if (rec.ok && rec.target) {
          consumed.push(entry.path);
          try { const item = await library.ingestFile(rec.target, { source: 'archive' }); row.media = item; row.ingested = true; row.frame = item.coverUrl || item.frameUrl || row.frame; }
          catch (e) { row.ingested = false; row.ingestError = (e && e.message) || String(e); }
        }
        if (results.length >= before) results.push(row);
      }
    }
    ctx.ok({ ok: true, results, succeeded: results.filter((r) => r.ok).length, ingestFailed: results.filter((r) => r.ok && r.ingested === false).length, consumed: [...new Set(consumed)] });
  });

  router.get('/api/archive/frame/:name', async (ctx) => {
    const name = String(ctx.params.name || '');
    if (!/^[a-f0-9]{16,40}\.jpg$/i.test(name)) throw Object.assign(new Error('无效的缩略图'), { status: 400, code: 'BAD_FRAME_NAME' });
    const file = path.join(framesDir, name);
    const st = await fsp.stat(file).catch(() => null);
    if (!st || !st.isFile()) throw Object.assign(new Error('缩略图不存在'), { status: 404, code: 'FRAME_NOT_FOUND' });
    const buf = await fsp.readFile(file);
    ctx.res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=86400' });
    ctx.res.end(buf);
    return false;
  });

  /** 媒体库条目首帧：先查缓存，没有则用 ffmpeg 提取 */
  router.get('/api/media/:id/frame', async (ctx) => {
    const item = await library.get(ctx.params.id);
    if (!item) throw Object.assign(new Error('媒体不存在'), { status: 404, code: 'ITEM_NOT_FOUND' });
    if (item.kind !== 'video') throw Object.assign(new Error('仅视频支持首帧缩略图'), { status: 400, code: 'NOT_VIDEO' });
    const frame = await ensureFrameForFile(item.abspath);
    if (!frame) throw Object.assign(new Error(ffmpeg && ffmpeg.ffmpeg ? '首帧提取失败：文件可能已损坏或编码不受支持' : '未找到 ffmpeg，无法提取首帧'), { status: 404, code: 'NO_FRAME' });
    ctx.res.writeHead(302, { Location: `/api/archive/frame/${frame.hash}.jpg`, 'Cache-Control': 'no-store' });
    ctx.res.end();
    return false;
  });

  return { ensureFrameForFile };
};
