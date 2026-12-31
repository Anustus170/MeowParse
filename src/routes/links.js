'use strict';
/**
 * 链接解析路由：/api/links/*
 *   GET  /api/links/status           yt-dlp 是否可用、版本、ffmpeg 合并能力、安装指引、支持站点提示
 *   POST /api/links/probe  {url}     解析链接 → 标题、上传者、时长、封面、清晰度/音质选项、字幕语言
 *   POST /api/links/download {url, title, uploader, site, thumbnail, duration, mode:'video'|'audio', format}  创建下载任务
 *   GET  /api/links/tasks            任务列表（含进度、速度、ETA）
 *   GET  /api/links/tasks/:id        单个任务
 *   DELETE /api/links/tasks/:id      取消 / 删除任务
 *   GET  /api/links/thumb?url=       代理封面图（仅用于界面展示；限 http/https 公网地址，返回 image/*，≤8MB）
 *   POST /api/links/open-folder      可选：无（由桌面端自行处理）
 *   GET  /api/links/sites            内置站点名称提示
 * 下载完成后自动触发入库：把文件加入媒体库（无需手动添加下载目录），并返回媒体库条目 id 以便直接播放。
 */
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { LinkParser, validateUrl, extractUrlFromText, siteName } = require('../lib/link-parser');
const { createAudit, auditSign, auditResponse, auditFail, publicAudit } = require('../lib/link-audit');
const { copyFileToExport, ensureExportDir, uniqueExportPath } = require('../lib/export-copy');

module.exports = function linkRoutes(router, app) {
  const { dataDir, ffmpeg, library, db, archive } = app;
  const parser = new LinkParser({ dataDir, ffmpeg, appRoot: path.join(__dirname, '..', '..') });
  app.linkParser = parser;
  const DOWNLOAD_DIR = path.join(dataDir, 'downloads');
  fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
  /** 解析结果持久化（最多保留 100 条） */
  const RESULTS_FILE = path.join(dataDir, 'link-results.json');
  let results = [];
  try {
    const saved = JSON.parse(fs.readFileSync(RESULTS_FILE, 'utf8'));
    if (Array.isArray(saved)) results = saved.filter((x) => x && x.id && x.info);
  } catch { results = []; }
  function persistResults() {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const tmp = `${RESULTS_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(results.slice(0, 100), null, 2), 'utf8');
      fs.renameSync(tmp, RESULTS_FILE);
    } catch { /* 持久化失败不影响本次解析 */ }
  }
  function publicResult(r) {
    if (!r) return null;
    return {
      id: r.id, url: r.url, createdAt: r.createdAt, status: r.status || 'ok', error: r.error || null, errorCode: r.errorCode || null,
      info: r.info || null, audit: r.audit || null,
      thumbnailUrl: r.info && r.info.thumbnail ? `/api/links/thumb?url=${encodeURIComponent(r.info.thumbnail)}` : null,
      localThumbUrl: r.localThumbUrl || null,
    };
  }
  function saveResult(entry) {
    results = [entry, ...results.filter((x) => x.url !== entry.url)].slice(0, 100);
    persistResults();
    return entry;
  }

  /** 结果缩略图：解析成功后自动提取开头画面/封面图并缓存到本地 */
  async function extractResultThumbnail(url, info) {
    // 1) 在线封面（站点返回的缩略图）
    if (info && info.thumbnail) {
      try {
        const u = validateUrl(info.thumbnail);
        const res = await fetch(u, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', Referer: /douyinpic\.com|douyinstatic\.com|douyin\.com/i.test(new URL(u).hostname) ? 'https://www.douyin.com/' : new URL(u).origin + '/' },
          redirect: 'follow', signal: AbortSignal.timeout(15000),
        });
        if (res.ok) {
          const type = String(res.headers.get('content-type') || '').toLowerCase();
          if (/^image\/(jpeg|jpg|png|webp|gif|bmp|avif)/.test(type)) {
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length > 0 && buf.length <= 8 * 1024 * 1024) {
              const crypto = require('node:crypto');
              const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : type.includes('gif') ? 'gif' : 'jpg';
              const hash = crypto.createHash('sha1').update(String(url)).digest('hex').slice(0, 20);
              const dir = path.join(dataDir, 'link-thumbs');
              await fsp.mkdir(dir, { recursive: true });
              const file = path.join(dir, `${hash}.${ext}`);
              await fsp.writeFile(file, buf);
              return `/api/links/result-thumb/${hash}.${ext}`;
            }
          }
        }
      } catch { /* 尝试 ffmpeg 首帧 */ }
    }
    // 2) 没有封面时，尝试用 ffmpeg 从直链/渐进式地址提取开头画面
    const direct = info && (info.directUrl || (info.formats || []).find((f) => f && f.url && f.hasVideo)?.url);
    if (direct && ffmpeg && ffmpeg.ffmpeg) {
      try {
        const crypto = require('node:crypto');
        const hash = crypto.createHash('sha1').update(String(url)).digest('hex').slice(0, 20);
        const dir = path.join(dataDir, 'link-thumbs');
        await fsp.mkdir(dir, { recursive: true });
        const outFile = path.join(dir, `${hash}.jpg`);
        const tmp = `${outFile}.${process.pid}.tmp.jpg`;
        const { spawnCapture } = require('../lib/spawn');
        const r = await spawnCapture(ffmpeg.ffmpeg, [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-headers', `Referer: ${new URL(url).origin}/\r\nUser-Agent: Mozilla/5.0\r\n`,
          '-i', direct, '-frames:v', '1', '-vf', "scale='min(640,iw)':-2", '-q:v', '4', '-an', '-update', '1', tmp,
        ], { timeoutMs: 25000 }).promise;
        if (r.code === 0) {
          const st = await fsp.stat(tmp).catch(() => null);
          if (st && st.size > 200) { await fsp.rename(tmp, outFile).catch(() => {}); return `/api/links/result-thumb/${hash}.jpg`; }
          await fsp.rm(tmp, { force: true }).catch(() => {});
        }
      } catch { /* ignore */ }
    }
    return null;
  }

  /** 确保下载目录已加入授权根，下载完成后可直接入库与播放 */
  async function ensureDownloadRoot() {
    try {
      const roots = library.guard.listRoots();
      let root = roots.find((r) => path.resolve(r.path).toLowerCase() === path.resolve(DOWNLOAD_DIR).toLowerCase());
      if (!root) root = library.guard.addRoot(DOWNLOAD_DIR);
      return root;
    } catch (e) { return null; }
  }

  /** 下载完成后：扫描/解析刚下载的文件并入库；返回媒体条目 id */
  async function ingestDownloaded(task) {
    try {
      await ensureDownloadRoot();
      const abs = task.filePath || (task.result && task.result.path);
      if (!abs) throw Object.assign(new Error('下载任务没有输出文件路径'), { code: 'OUTPUT_MISSING' });
      const item = await library.ingestFile(abs, { title: task.title, artist: task.uploader, source: 'download' });
      // 在线封面可能比下载更晚返回：入库时如尚未取到则再尝试一次（整体在后台执行，不阻塞任务轮询）
      if (!task._cover && task.thumbnail) { try { task._cover = await fetchCover(task.thumbnail); } catch { /* ignore */ } }
      // 可选：把在线封面作为自定义封面缓存到 data/covers（与内嵌封面同一套机制，不需要改动下载的媒体文件）
      let coverInfo = null;
      if (task._cover && task._cover.data && task._cover.data.length) {
        try {
          const st = await fsp.stat(abs);
          coverInfo = await library.saveCover({ full: abs, mtime: st.mtimeMs / 1000 }, { cover: task._cover });
          if (coverInfo) await db.run('UPDATE files SET has_cover = 1, cover_ext = ?, cover_mime = ?, thumb = NULL WHERE id = ?', [coverInfo.ext || 'jpg', task._cover.mime || 'image/jpeg', item.id]);
        } catch { /* embedded/preview cover remains usable */ }
      }
      return item.id;
    } catch (e) {
      task._ingestError = (e && e.message) || String(e);
      return null;
    }
  }

  // 轮询任务时检查刚完成的下载并入库（幂等：任务上记录 mediaId）
  async function pollIngest() {
    for (const t of parser.tasks.values()) {
      if (t.status === 'done' && t.result && t.mediaId === undefined && !t._skipIngest && t.mode !== 'images' && t.mode !== 'live') {
        // 不阻塞轮询：先标记为入库中，后台解析完成后写回 mediaId / ingesting 标志
        t.mediaId = null;
        t._ingesting = true;
        ingestDownloaded(t).then((id) => { t.mediaId = id; t._ingesting = false; if (id) t._ingestError = null; }).catch((e) => { t.mediaId = null; t._ingesting = false; t._ingestError = (e && e.message) || String(e); });
      }
    }
  }

  /** 下载前预取在线封面（供入库时写入封面缓存）；失败不影响下载 */
  async function fetchCover(thumbnail) {
    if (!thumbnail) return null;
    try {
      const u = validateUrl(thumbnail);
      const res = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36', Referer: /douyinpic\.com|douyinstatic\.com|douyin\.com/i.test(new URL(u).hostname) ? 'https://www.douyin.com/' : new URL(u).origin + '/' }, redirect: 'follow', signal: AbortSignal.timeout(12000) });
      if (!res.ok) return null;
      const type = String(res.headers.get('content-type') || '').toLowerCase();
      if (!/^image\//.test(type)) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length || buf.length > 6 * 1024 * 1024) return null;
      const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
      return { ext, mime: type.split(';')[0], data: buf };
    } catch { return null; }
  }

  router.get('/api/links/status', async (ctx) => {
    const st = parser.status();
    ctx.ok({ ...st, downloadsDir: DOWNLOAD_DIR, tasks: parser.listTasks() });
  });

  router.post('/api/links/rescan', async (ctx) => {
    const st = parser.refresh();
    ctx.ok({ ...st, downloadsDir: DOWNLOAD_DIR, tasks: parser.listTasks() });
  });

  router.post('/api/links/probe', async (ctx) => {
    const body = await ctx.json().catch(() => ({}));
    let input = String(body.url || '').trim();
    if (!input) throw Object.assign(new Error('请输入视频或音乐链接'), { status: 400, code: 'EMPTY_URL' });
    // 允许直接粘贴分享文本（抖音/快手/小红书等的「复制链接」带说明文字）
    if (!/^https?:\/\//i.test(input)) { const u = extractUrlFromText(input); if (u) input = u; }
    const audit = createAudit(input);
    let info;
    try {
      try { validateUrl(input); } catch (bad) { bad.stage = 'prepare'; auditFail(audit, bad); throw bad; }
      info = await parser.probe(input);
      auditSign(audit, { engine: info.sourceEngine === 'douyin-web-detail' ? 'douyin-web-detail' : (info.extractor || info.extractorKey || 'site-extractor'), note: info.sourceEngine === 'douyin-web-detail' ? `游客会话初始化、签名参数与本站 Referer / UA 已构造（${info.webpageUrl}）` : undefined });
      const ok = auditResponse(audit, info);
      if (!ok) {
        const err = Object.assign(new Error(audit.error || '解析成功但未找到可用的媒体格式'), { status: 422, code: audit.errorCode || 'NO_MEDIA_FORMATS' });
        const entry = saveResult({ id: audit.id, url: input, createdAt: Date.now(), status: 'error', error: err.message, errorCode: err.code, info: null, audit: publicAudit(audit) });
        ctx.send(422, { ok: false, error: { code: err.code, message: err.message }, audit: entry.audit });
        return;
      }
      const localThumbUrl = await extractResultThumbnail(input, info);
      const entry = saveResult({ id: audit.id, url: input, createdAt: Date.now(), status: 'ok', info, audit: publicAudit(audit), localThumbUrl });
      ctx.ok({ info, result: publicResult(entry), audit: entry.audit });
    } catch (err) {
      if (!audit.errorCode) auditFail(audit, err);
      const entry = saveResult({ id: audit.id, url: input, createdAt: Date.now(), status: 'error', error: err.message || String(err), errorCode: err.code || 'PROBE_FAILED', info: null, audit: publicAudit(audit) });
      err.audit = entry.audit;
      err.resultId = entry.id;
      ctx.state.audit = entry.audit;
      ctx.state.resultId = entry.id;
      try { ctx.res.setHeader('X-MeowParse-Audit', encodeURIComponent(JSON.stringify(entry.audit))); } catch { /* header 过长时忽略，响应体仍可读取审计 */ }
      throw err;
    }
  });

  router.get('/api/links/results', async (ctx) => {
    ctx.ok({ results: results.map(publicResult) });
  });

  router.delete('/api/links/results/:id', async (ctx) => {
    const before = results.length;
    results = results.filter((x) => x.id !== ctx.params.id);
    persistResults();
    ctx.ok({ removed: before !== results.length });
  });

  /** 剪辑工作台的数据来源：已保存的解析结果，格式与 /api/links/probe 保持同构。 */
  router.post('/api/links/refresh', async (ctx) => {
    const body = await ctx.json().catch(() => ({}));
    const existing = results.find((r) => r.id === String(body.id || ''));
    if (!existing) throw Object.assign(new Error('解析结果不存在或已失效'), { status: 404, code: 'RESULT_MISSING' });
    const url = validateUrl(existing.url);
    const audit = createAudit(url);
    try {
      const info = await parser.probe(url);
      auditSign(audit, { engine: info.sourceEngine === 'douyin-web-detail' ? 'douyin-web-detail' : (info.extractor || 'site-extractor'), note: info.sourceEngine === 'douyin-web-detail' ? `已重新签名并校验在线格式（${info.webpageUrl}）` : undefined });
      const ok = auditResponse(audit, info);
      if (!ok) throw Object.assign(new Error(audit.error || '解析结果无效'), { status: 422, code: audit.errorCode || 'NO_MEDIA_FORMATS' });
      const entry = saveResult({ id: existing.id, url: existing.url, createdAt: existing.createdAt || Date.now(), status: 'ok', info, audit: publicAudit(audit), localThumbUrl: existing.localThumbUrl || (await extractResultThumbnail(url, info)) });
      ctx.ok({ ok: true, info, result: publicResult(entry), audit: entry.audit });
    } catch (err) {
      auditFail(audit, err);
      err.audit = publicAudit(audit);
      throw err;
    }
  });

  router.get('/api/links/result-thumb/:name', async (ctx) => {
    const name = String(ctx.params.name || '');
    if (!/^[a-f0-9]{16,40}\.(jpg|png|webp|gif)$/i.test(name)) throw Object.assign(new Error('无效的缩略图'), { status: 400, code: 'BAD_THUMB_NAME' });
    const dir = path.join(dataDir, 'link-thumbs');
    const file = path.join(dir, name);
    const st = await fsp.stat(file).catch(() => null);
    if (!st || !st.isFile()) throw Object.assign(new Error('缩略图不存在'), { status: 404, code: 'THUMB_NOT_FOUND' });
    const type = name.endsWith('.png') ? 'image/png' : name.endsWith('.webp') ? 'image/webp' : name.endsWith('.gif') ? 'image/gif' : 'image/jpeg';
    const buf = await fsp.readFile(file);
    ctx.res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=86400' });
    ctx.res.end(buf);
    return false;
  });

  /** 提取封面：优先复制已缓存的封面文件，否则重新下载原封面并写入用户选择的文件夹。 */
  router.post('/api/links/results/:id/cover', async (ctx) => {
    const body = await ctx.json().catch(() => ({}));
    const r = results.find((x) => x.id === String(ctx.params.id || ''));
    if (!r || r.status !== 'ok' || !r.info) throw Object.assign(new Error('解析结果不存在或已失效，请重新解析'), { status: 404, code: 'RESULT_MISSING' });
    const dir = await ensureExportDir(body.dir);
    const safeTitle = String(r.info.title || 'cover').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '').trim().slice(0, 80) || 'cover';
    const local = /^\/api\/links\/result-thumb\/([a-f0-9]{16,40}\.(?:jpg|jpeg|png|webp|gif))$/i.exec(String(r.localThumbUrl || ''));
    if (local) {
      const file = path.join(dataDir, 'link-thumbs', local[1]);
      if (fs.existsSync(file)) {
        const ext = path.extname(local[1]).toLowerCase() || '.jpg';
        const out = await copyFileToExport(file, dir, { name: `${safeTitle}-封面${ext}` });
        ctx.ok(out); return;
      }
    }
    if (!r.info.thumbnail) throw Object.assign(new Error('该解析结果没有可用的封面地址'), { status: 404, code: 'COVER_MISSING' });
    const u = validateUrl(r.info.thumbnail);
    let res;
    try { res = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36', Referer: /douyinpic\.com|douyinstatic\.com|douyin\.com/i.test(new URL(u).hostname) ? 'https://www.douyin.com/' : new URL(u).origin + '/' }, redirect: 'follow', signal: AbortSignal.timeout(15000) }); }
    catch (e) { throw Object.assign(new Error('封面下载失败：' + ((e && e.message) || e)), { status: 502, code: 'COVER_DOWNLOAD_FAILED' }); }
    if (!res.ok) throw Object.assign(new Error(`封面下载失败：HTTP ${res.status}`), { status: 502, code: 'COVER_DOWNLOAD_FAILED' });
    const type = String(res.headers.get('content-type') || '').toLowerCase();
    if (!/^image\//.test(type)) throw Object.assign(new Error('封面地址返回的不是图片'), { status: 422, code: 'COVER_NOT_IMAGE' });
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > 8 * 1024 * 1024) throw Object.assign(new Error('封面图片为空或超过 8MB 上限'), { status: 422, code: 'COVER_TOO_LARGE' });
    const ext = type.includes('png') ? '.png' : type.includes('webp') ? '.webp' : type.includes('gif') ? '.gif' : '.jpg';
    const target = await uniqueExportPath(dir, `${safeTitle}-封面${ext}`);
    await fsp.writeFile(target.path, buf);
    ctx.ok({ ok: true, type: 'file', name: target.name, path: target.path, dir, size: buf.length });
  });

  router.post('/api/links/download', async (ctx) => {
    const body = await ctx.json().catch(() => ({}));
    let input = String(body.url || '').trim();
    if (!/^https?:\/\//i.test(input)) { const u = extractUrlFromText(input); if (u) input = u; }
    const url = validateUrl(input);
    // 若客户端没有带探测结果，先探测一次（保证标题/时长等元数据与默认格式正确）
    let info;
    let audit = null;
    if (body.title && (body.mode === 'audio' || body.mode === 'video') && !body.isImagePost && !body.image) {
      info = { url, title: body.title, uploader: body.uploader || '', site: body.site || '', thumbnail: body.thumbnail || null, duration: body.duration || null, defaultFormat: body.defaultFormat, defaultAudioFormat: body.defaultAudioFormat, isAudioOnly: Boolean(body.isAudioOnly), directUrl: body.directUrl || null, resolution: body.resolution || null, width: body.width || null, height: body.height || null, description: body.description || '' };
    } else {
      audit = createAudit(url);
      try {
        info = await parser.probe(url);
        auditSign(audit, { engine: info.sourceEngine === 'douyin-web-detail' ? 'douyin-web-detail' : (info.extractor || 'site-extractor') });
        auditResponse(audit, info);
      } catch (err) { auditFail(audit, err); throw err; }
    }
    const task = parser.startDownload(info, { mode: body.mode, format: body.format, image: body.image, live: body.live, selectedIndexes: body.selectedIndexes });
    if (body.archiveAfter && archive) { parser.tasks.get(task.id).archiveAfter = true; }
    // 在线封面：在后台预取并附到任务对象（供入库时写入封面缓存）；不等待、不阻塞下载
    if (body.cover !== false && info.thumbnail) {
      fetchCover(info.thumbnail).then((cover) => { if (cover) { const t = parser.tasks.get(task.id); if (t) t._cover = cover; } }).catch(() => {});
    }
    ctx.ok({ task });
  });

  /** 下载完成后归档：由服务端直接取任务输出文件，生成同名文件夹并移入（调用方无需知道绝对路径） */
  router.post('/api/archive/from-download', async (ctx) => {
    if (!archive) throw Object.assign(new Error('归档模块不可用'), { status: 503, code: 'NO_ARCHIVE' });
    const body = await ctx.json().catch(() => ({}));
    const task = parser.tasks.get(String(body.taskId || ''));
    if (!task) throw Object.assign(new Error('下载任务不存在或已过期'), { status: 404, code: 'LINK_TASK_NOT_FOUND' });
    if (task._skipIngest || task.mode === 'images' || task.mode === 'live') throw Object.assign(new Error('图片/实况作品已保存为素材文件夹，不能按单一媒体归档；请使用“导出到本地”导出整个文件夹'), { status: 409, code: 'IMAGE_BATCH_NOT_ARCHIVABLE' });
    if (task.status === 'error') throw Object.assign(new Error(`下载失败，无法归档：${task.error || '下载出错'}`), { status: 409, code: 'DOWNLOAD_FAILED' });
    if (task.status === 'canceled') throw Object.assign(new Error('下载已取消，归档流程结束'), { status: 409, code: 'DOWNLOAD_CANCELED' });
    if (task.status !== 'done') throw Object.assign(new Error('下载尚未完成，请稍候再试'), { status: 409, code: 'DOWNLOAD_PENDING' });
    const file = task.filePath || (task.result && task.result.path);
    if (!file) throw Object.assign(new Error('找不到下载完成的文件'), { status: 404, code: 'FILE_MISSING' });
    const rec = await archive.archiveOne(file, { mode: body.mode });
    if (rec.ok && rec.target && rec.moved) {
      // 下载入库时记录的旧路径在移动后已失效：移除旧条目；若归档目录本身是媒体库目录，让它在后台重新索引新路径
      try { await db.run('DELETE FROM files WHERE abspath = ?', [file]); } catch { /* ignore */ }
      try {
        const hit = library && library.guard && typeof library.guard.findRoot === 'function' ? library.guard.findRoot(rec.target) : null;
        if (hit && hit.rootId && library && typeof library.scan === 'function') {
          library.scan({ rootId: hit.rootId }).catch(() => {});
        }
      } catch { /* 归档目录未加入媒体库时不自动索引 */ }
    }
    ctx.ok({ result: { id: rec.id, name: rec.name, ok: rec.ok, error: rec.error || null, kind: rec.kind || null, folder: rec.folder || null, target: rec.target || null, moved: Boolean(rec.moved), copied: Boolean(rec.copied), frame: rec.frame || null, size: rec.size || 0 } });
  });

  /** 下载前重新校验（站内地址可能带时效签名；用于解析卡片的一键加入下载队列） */
  router.post('/api/links/queue', async (ctx) => {
    const body = await ctx.json().catch(() => ({}));
    const resultId = String(body.resultId || '');
    const existing = results.find((r) => r.id === resultId) || (body.url ? results.find((r) => r.url === String(body.url)) : null);
    const url = String(body.url || (existing && existing.url) || '').trim();
    if (!url) throw Object.assign(new Error('缺少解析结果或链接'), { status: 400, code: 'EMPTY_URL' });
    let info = existing && existing.info;
    let audit = null;
    // 重新探测一次以确保格式与直链是最新的；站点校验失败则明确返回错误
    audit = createAudit(url);
    try {
      info = await parser.probe(url);
      auditSign(audit, { engine: info.sourceEngine === 'douyin-web-detail' ? 'douyin-web-detail' : (info.extractor || 'site-extractor') });
      if (!auditResponse(audit, info)) throw Object.assign(new Error(audit.error || '解析结果无效'), { status: 422, code: audit.errorCode || 'NO_MEDIA_FORMATS' });
    } catch (err) {
      auditFail(audit, err);
      if (existing && existing.info) info = existing.info; else throw err;
    }
    const task = parser.startDownload(info, { mode: body.mode, format: body.format, image: body.image, live: body.live, selectedIndexes: body.selectedIndexes });
    if (body.cover !== false && info.thumbnail) {
      fetchCover(info.thumbnail).then((cover) => { if (cover) { const t = parser.tasks.get(task.id); if (t) t._cover = cover; } }).catch(() => {});
    }
    ctx.ok({ task, info, audit: audit ? publicAudit(audit) : null });
  });

  router.get('/api/links/tasks', async (ctx) => {
    await pollIngest();
    ctx.ok({ tasks: parser.listTasks(), ytdlp: parser.status() });
  });

  /** 已解析结果的按需流式预览：服务端补全 Referer/UA，并可刷新短效签名；
   *  仅开放本机、对 resultId 索引的真实解析结果，浏览器无需接触上游临时直链。 */
  router.get('/api/links/preview/:id', async (ctx) => {
    const r = results.find((x) => x.id === String(ctx.params.id || ''));
    if (!r || r.status !== 'ok' || !r.info) throw Object.assign(new Error('解析结果不存在，请重新解析'), { status: 404, code: 'RESULT_MISSING' });
    const info = r.info; const kind = info.isAudioOnly ? 'audio' : 'video';
    if (info.isImagePost) throw Object.assign(new Error('图文作品没有可直接播放的视频流，请先选择“保存作品 → 视频格式”生成 MP4'), { status: 422, code: 'IMAGE_POST_NOT_VIDEO' });
    const wantedFormat = String(ctx.query.get('format') || '');
    const formats = (info.formats || []).filter((x) => x && x.url);
    const isAvc = (x) => /^(h264|avc)/i.test(String(x.vcodec || ''));
    const area = (x) => (Number(x.width) || 0) * (Number(x.height) || 0);
    const explicit = wantedFormat && formats.find((x) => x.id === wantedFormat);
    let f = explicit;
    if (!f && kind === 'video') {
      // 默认预览一律优先 H.264 / AVC：Windows 上的 Chromium 对 HEVC 的支持取决于系统解码器，
      // 会让“能解析但裁剪台黑屏/不能播放”。HEVC 仍保留为下载可选格式。
      const compatible = formats.filter((x) => x.hasVideo && x.vcodec && x.acodec && x.acodec !== 'none' && isAvc(x))
        .sort((a, b) => ((a.hasWatermark ? 0 : 1) - (b.hasWatermark ? 0 : 1)) * -1 || area(b) - area(a));
      const anyProgressive = formats.filter((x) => x.hasVideo && x.acodec && x.acodec !== 'none' && !x.hasWatermark)
        .sort((a, b) => area(b) - area(a));
      f = compatible[0] || anyProgressive[0] || formats.find((x) => x.id === info.defaultFormat) || formats.find((x) => x.hasVideo && x.hasAudio);
    }
    if (!f) f = explicit || formats.find((x) => x.id === (kind === 'audio' ? info.defaultAudioFormat : info.defaultFormat)) || formats.find((x) => Boolean(x.hasVideo) !== (kind === 'audio'));
    if (kind === 'audio' && !f) f = (info.formats || []).find((x) => x.acodec && x.acodec !== 'none');
    let mediaUrl = f && f.url;
    let referer = info.webpageUrl || r.url;
    if (info.sourceEngine === 'douyin-web-detail' && mediaUrl) {
      try {
        const fresh = await parser.probe(r.url);
        const nf = (fresh.formats || []).find((x) => x.id === (f && f.id)) || (fresh.formats || []).find((x) => x.id === fresh.defaultFormat);
        if (nf && nf.url) mediaUrl = nf.url;
        if (fresh.webpageUrl) referer = fresh.webpageUrl;
      } catch { /* old expiring link may still be valid */ }
    }
    if (!mediaUrl) throw Object.assign(new Error('该解析结果没有可直接预览的媒体流；请先下载到本地'), { status: 422, code: 'NO_PREVIEW_STREAM' });
    const headers = { 'User-Agent': info.sourceEngine === 'douyin-web-detail' ? require('../lib/douyin').DOUYIN_UA : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', Accept: '*/*', 'Accept-Encoding': 'identity' };
    if (info.sourceEngine === 'douyin-web-detail' || /douyin|byte|zjcdn/i.test(new URL(mediaUrl).hostname)) headers.Referer = referer;
    if (ctx.req.headers.range) headers.Range = String(ctx.req.headers.range);
    let upstream;
    try { upstream = await fetch(mediaUrl, { headers, redirect: 'follow' }); } catch (e) { throw Object.assign(new Error('媒体预览连接失败：' + (e.message || e)), { status: 502, code: 'PREVIEW_UPSTREAM_FAILED' }); }
    if (!upstream.ok || !upstream.body) throw Object.assign(new Error(`媒体预览失败（上游 HTTP ${upstream.status}），请重试解析或先下载`), { status: 502, code: 'PREVIEW_UPSTREAM_FAILED' });
    const upstreamType = String(upstream.headers.get('content-type') || '').toLowerCase();
    const outType = /^(video|audio)\//.test(upstreamType) ? upstreamType : (kind === 'audio' ? 'audio/mp4' : 'video/mp4');
    const outHeaders = { 'Content-Type': outType, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Content-Disposition': 'inline' };
    const len = upstream.headers.get('content-length'); const range = upstream.headers.get('content-range'); if (len) outHeaders['Content-Length'] = len; if (range) outHeaders['Content-Range'] = range;
    ctx.res.writeHead(upstream.status === 206 ? 206 : 200, outHeaders);
    const reader = upstream.body.getReader();
    ctx.req.on('close', () => { try { reader.cancel().catch(() => {}); } catch { /* ignore */ } });
    try { for (;;) { const { done, value } = await reader.read(); if (done || ctx.res.writableEnded) break; if (!ctx.res.write(Buffer.from(value))) await new Promise((resolve) => ctx.res.once('drain', resolve)); } if (!ctx.res.writableEnded) ctx.res.end(); } catch { try { ctx.res.end(); } catch { /* ignore */ } }
    return false;
  });

  router.get('/api/links/tasks/:id', async (ctx) => {
    await pollIngest();
    const task = parser.getTask(ctx.params.id);
    if (!task) throw Object.assign(new Error('下载任务不存在或已过期'), { status: 404, code: 'LINK_TASK_NOT_FOUND' });
    ctx.ok({ task });
  });

  router.delete('/api/links/tasks/:id', async (ctx) => {
    const id = ctx.params.id;
    const canceled = parser.cancelTask(id);
    const removed = parser.removeTask(id);
    ctx.ok({ canceled, removed });
  });

  /** 清除所有已结束的下载任务记录（不删除任何文件）。运行中的任务保留。 */
  router.delete('/api/links/tasks', async (ctx) => {
    const res = parser.clearFinishedTasks();
    ctx.ok({ ok: true, removed: res.removed, skipped: res.skipped });
  });

  // 封面代理（解决防盗链/跨域，避免把用户 IP 暴露给第三方页面渲染；仅图片、限制大小与类型）
  router.get('/api/links/thumb', async (ctx) => {
    const raw = String(ctx.query.get('url') || '');
    let u; try { u = validateUrl(raw); } catch { throw Object.assign(new Error('封面地址不合法'), { status: 400, code: 'BAD_THUMB_URL' }); }
    let res;
    try { res = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', 'Referer': /douyinpic\.com|douyinstatic\.com|douyin\.com/i.test(new URL(u).hostname) ? 'https://www.douyin.com/' : new URL(u).origin + '/' }, redirect: 'follow', signal: AbortSignal.timeout(15000) }); }
    catch { throw Object.assign(new Error('封面加载失败'), { status: 502, code: 'THUMB_FETCH_FAILED' }); }
    if (!res.ok) throw Object.assign(new Error('封面加载失败'), { status: 502, code: 'THUMB_FETCH_FAILED' });
    const type = String(res.headers.get('content-type') || '').toLowerCase();
    if (!/^image\/(jpeg|jpg|png|webp|gif|bmp|avif)/.test(type)) throw Object.assign(new Error('不支持的封面格式'), { status: 415, code: 'BAD_THUMB_TYPE' });
    const len = Number(res.headers.get('content-length') || 0);
    if (len > 8 * 1024 * 1024) throw Object.assign(new Error('封面过大'), { status: 413, code: 'THUMB_TOO_LARGE' });
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 8 * 1024 * 1024) throw Object.assign(new Error('封面过大'), { status: 413, code: 'THUMB_TOO_LARGE' });
    ctx.res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=3600' });
    ctx.res.end(buf);
    return false;
  });

  /** 将已下载完成的文件重新解析并入库；用于任务面板中入库失败后的「重新入库」。 */
  router.post('/api/links/tasks/:id/ingest', async (ctx) => {
    const t = parser.tasks.get(String(ctx.params.id || ''));
    if (!t) throw Object.assign(new Error('下载任务不存在或已过期'), { status: 404, code: 'LINK_TASK_NOT_FOUND' });
    if (t._skipIngest || t.mode === 'images' || t.mode === 'live') throw Object.assign(new Error('图片/实况作品已保存为素材文件夹，无需作为单一媒体入库'), { status: 409, code: 'IMAGE_BATCH_NO_INGEST' });
    if (t.status !== 'done') throw Object.assign(new Error('文件尚未下载完成'), { status: 409, code: 'DOWNLOAD_PENDING' });
    t._ingestError = null; t._ingesting = true; t.mediaId = undefined;
    const id = await ingestDownloaded(t); t._ingesting = false;
    if (!id) { t.mediaId = null; throw Object.assign(new Error(t._ingestError || '入库解析失败'), { status: 422, code: 'INGEST_FAILED' }); }
    t.mediaId = id;
    ctx.ok({ ok: true, mediaId: id });
  });

  router.get('/api/links/sites', async (ctx) => {
    ctx.ok({ sites: [
      { key: 'youtube', name: 'YouTube' }, { key: 'bilibili', name: '哔哩哔哩' }, { key: 'douyin', name: '抖音' }, { key: 'kuaishou', name: '快手' }, { key: 'xiaohongshu', name: '小红书' },
      { key: 'weibo', name: '微博' }, { key: 'tiktok', name: 'TikTok' }, { key: 'twitter', name: 'X / Twitter' }, { key: 'instagram', name: 'Instagram' }, { key: 'vimeo', name: 'Vimeo' },
      { key: 'twitch', name: 'Twitch' }, { key: 'soundcloud', name: 'SoundCloud' }, { key: 'bandcamp', name: 'Bandcamp' }, { key: 'iqiyi', name: '爱奇艺' }, { key: 'youku', name: '优酷' }, { key: 'qq', name: '腾讯视频' }, { key: 'mgtv', name: '芒果TV' }, { key: 'netease', name: '网易云音乐' }, { key: 'qqmusic', name: 'QQ音乐' }, { key: 'kugou', name: '酷狗音乐' },
    ] });
  });

  app.linkResults = { find: (id) => results.find((r) => r.id === String(id || '')), saveResult, persistResults, publicResult };
  return { parser, ensureDownloadRoot };
};
