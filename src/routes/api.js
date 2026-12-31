'use strict';
/**
 * HTTP API
 * ---------------------------------------------------------------------------
 * 安全要点：
 *  - 所有文件访问必须携带 rootId + rel（或已签发 token），PathGuard 逐层校验，
 *    防止 `../`、绝对路径、NTFS 数据流、盘符注入与 symlink 逃逸。
 *  - 处理任务的输出目录必须显式勾选「允许写入」的目录，且校验在授权目录之外
 *    也能工作（用户实测选择），但绝不覆盖任何已有文件。
 *  - 导出文件默认写入 data/exports，同时支持用户指定目录。
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');

const {
  serveFileRange,
  extractEmbeddedSubtitle,
  readSidecarSubtitle,
  streamAudioTrack,
  contentTypeFor,
} = require('../lib/media');
const { readLrcFile, listSiblingFiles, toWebVTT } = require('../lib/subtitles');
const { JobQueue, uniquePath, sanitizeBase, tsToFfmpeg, AUDIO_CODECS, hasEncoder } = require('../lib/jobs');
const { toCsv, toJson, flattenItem, CSV_COLUMNS, humanDuration } = require('../lib/export');
const { assertSafeRelative, truncateForError } = require('../lib/paths');
const { copyFileToExport, copyDirToExport, ensureExportDir } = require('../lib/export-copy');
const { normalizeSmartOptions, hasStrippableSubtitle } = require('../lib/smart-clean');

const SCAN_STATE_TTL = 60 * 60 * 1000;

module.exports = function routes(router, app) {
  const { library, db, ffmpeg, guard, dataDir, archive } = app;
  const { spawnCapture } = require('../lib/spawn');
  const jobs = new JobQueue({ ffmpeg: ffmpeg.ffmpeg, ffmpegStatus: ffmpeg.status(), guard });
  const exportsDir = path.join(dataDir, 'exports');
  fs.mkdirSync(exportsDir, { recursive: true });
  // 默认成品目录必须预先存在：剪辑/清理页直接使用 health.defaultOutputDir，不会先弹目录选择器。
  try { fs.mkdirSync(path.join(dataDir, 'output'), { recursive: true }); } catch { /* 目录创建失败时由 resolveOutputDir 给出明确错误 */ }
  app.jobs = jobs;

  /** 正在进行的扫描会话（用于前端轮询进度） */
  const scans = new Map();
  let scanSeq = 0;

  function startScan(rootId) {
    const id = `${Date.now().toString(36)}-${(scanSeq += 1)}`;
    const state = {
      id,
      rootId,
      done: false,
      error: null,
      progress: { phase: 'start', processed: 0, found: 0, failures: [] },
      result: null,
      startedAt: Date.now(),
      finishedAt: null,
    };
    scans.set(id, state);
    for (const [k, v] of scans) {
      if (v.finishedAt && Date.now() - v.finishedAt > SCAN_STATE_TTL) scans.delete(k);
    }
    state.promise = library
      .scan({
        rootId,
        onProgress: (p) => {
          state.progress = p;
        },
      })
      .then((result) => {
        state.result = result;
        state.done = true;
        state.finishedAt = Date.now();
      })
      .catch((err) => {
        state.error = err.message;
        state.done = true;
        state.finishedAt = Date.now();
      });
    return state;
  }

  const guardRef = (rootId, rel) => {
    const { abs } = guard.resolve(rootId, rel);
    return { abs };
  };

  function requireItem(id) {
    return library.get(id).then((item) => {
      if (!item) throw Object.assign(new Error('媒体不存在'), { status: 404, code: 'ITEM_NOT_FOUND' });
      return item;
    });
  }

  // -------------------------------------------------------------------------
  // 健康检查 / 能力
  // -------------------------------------------------------------------------
  router.get('/api/health', async (ctx) => {
    const status = ffmpeg.status();
    ctx.ok({
      ok: true,
      app: app.productName || 'MeowParse',
      version: app.version,
      platform: process.platform,
      node: process.version,
      ffmpeg: status,
      db: { engine: db.engine, fallbackReason: db.fallbackReason },
      dataDir,
      exportsDir,
      defaultOutputDir: path.join(dataDir, 'output'),
      readOnlyMode: !status.ffmpeg,
      capabilities: {
        probe: status.ffprobe ? 'ffprobe' : 'builtin',
        transcode: status.ffmpeg,
        subtitleConvert: true,
        lrc: true,
        sqlite: db.engine === 'sqlite',
      },
    });
  });

  /** 统一设置接口：界面主题 / 归档方式 / 归档目录 */
  router.get('/api/settings', async (ctx) => {
    const s = app.settings;
    if (!s) throw Object.assign(new Error('设置模块不可用'), { status: 503, code: 'NO_SETTINGS' });
    ctx.ok({ settings: s.all(), ...s.all() });
  });

  router.put('/api/settings', async (ctx) => {
    const s = app.settings;
    if (!s) throw Object.assign(new Error('设置模块不可用'), { status: 503, code: 'NO_SETTINGS' });
    const body = await ctx.json().catch(() => ({}));
    const patch = {};
    for (const k of ['theme', 'language', 'archiveRoot', 'archiveMode']) if (body[k] !== undefined) patch[k] = body[k];
    const next = await s.update(patch);
    ctx.ok({ settings: next, ...next });
  });

  router.post('/api/system/rescan-ffmpeg', async (ctx) => {
    attachSystemLinks();
    const status = ffmpeg.refresh();
    ctx.ok({ ffmpeg: status });
  });

  /**
   * 尝试把用户后放入的 ffmpeg 挂到进程 PATH 上（仅限 data/bin），
   * 让「装好 ffmpeg 后无需重启」尽可能成立；失败也不影响主流程。
   */
  function attachSystemLinks() {
    const binDir = path.join(dataDir, 'bin');
    try {
      if (!fs.existsSync(binDir)) return;
      const entries = fs.readdirSync(binDir);
      const found = entries.some((n) => /^ffprobe(\.exe)?$/i.test(n));
      if (found) {
        const current = process.env.PATH || '';
        if (!current.split(path.delimiter).includes(binDir)) {
          process.env.PATH = `${binDir}${path.delimiter}${current}`;
        }
      }
    } catch {
      /* ignore */
    }
  }

  // -------------------------------------------------------------------------
  // 目录授权
  // -------------------------------------------------------------------------
  router.get('/api/roots', async (ctx) => {
    ctx.ok({ roots: guard.listRoots().map((r) => ({ id: r.id, path: r.path, label: r.label, addedAt: r.addedAt, isOutput: Boolean(r.isOutput) })) });
  });

  router.post('/api/roots', async (ctx) => {
    const body = await ctx.json();
    const input = String(body.path || '').trim();
    if (!input) throw Object.assign(new Error('请填写目录路径'), { status: 400, code: 'EMPTY_PATH' });
    let root;
    if (body.rootId) {
      root = guard.getRoot(String(body.rootId));
      if (!root) throw Object.assign(new Error('目录不存在'), { status: 404, code: 'ROOT_NOT_FOUND' });
    } else {
      root = guard.addRoot(input);
    }
    ctx.ok({ root: { id: root.id, path: root.path, label: root.label, addedAt: root.addedAt } });
  });

  router.delete('/api/roots/:id', async (ctx) => {
    const { id } = ctx.params;
    const root = guard.getRoot(id);
    if (!root) throw Object.assign(new Error('目录不存在'), { status: 404, code: 'ROOT_NOT_FOUND' });
    const rows = await db.all('SELECT COUNT(*) AS n FROM files WHERE root_id = ?', [id]);
    await db.run('DELETE FROM files WHERE root_id = ?', [id]);
    guard.revokeTokensForRoot(id);
    guard.removeRoot(id);
    ctx.ok({ removed: true, filesRemoved: Number(rows[0] && rows[0].n) || 0 });
  });

  /** 让用户选择目录时给一点提示：列出常见磁盘根/用户目录，不递归 */
  router.get('/api/roots/browse', async (ctx) => {
    const target = ctx.query.get('path');
    let dir = target ? String(target) : '';
    if (!dir) {
      const home = require('node:os').homedir();
      dir = home;
    }
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (err) {
      throw Object.assign(new Error(`无法读取目录：${err.code || err.message}`), { status: 400, code: 'BROWSE_FAILED' });
    }
    const dirs = entries
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$'))
      .map((e) => ({ name: e.name, path: path.join(dir, e.name) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
      .slice(0, 300);
    const parent = path.dirname(dir) !== dir ? path.dirname(dir) : null;
    ctx.ok({ current: dir, parent, dirs });
  });

  // -------------------------------------------------------------------------
  // 扫描
  // -------------------------------------------------------------------------
  router.post('/api/scan', async (ctx) => {
    const body = await ctx.json();
    const rootId = String(body.rootId || '');
    const root = guard.getRoot(rootId);
    if (!root) throw Object.assign(new Error('请先添加并授权该目录'), { status: 403, code: 'ROOT_NOT_AUTHORIZED' });
    const state = startScan(rootId);
    ctx.ok({ scanId: state.id, rootId, progress: state.progress });
  });

  router.get('/api/scan/:id', async (ctx) => {
    const state = scans.get(ctx.params.id);
    if (!state) throw Object.assign(new Error('扫描任务不存在或已过期'), { status: 404, code: 'SCAN_NOT_FOUND' });
    ctx.ok({
      scanId: state.id,
      rootId: state.rootId,
      done: state.done,
      error: state.error,
      progress: state.progress,
      result: state.result,
    });
  });

  // -------------------------------------------------------------------------
  // 媒体列表 / 详情 / 查询
  // -------------------------------------------------------------------------
  router.get('/api/media', async (ctx) => {
    const q = ctx.query;
    const filters = {
      q: q.get('q') || '',
      title: q.get('title') || '',
      artist: q.get('artist') || '',
      album: q.get('album') || '',
      genre: q.get('genre') || '',
      fileName: q.get('fileName') || '',
      kind: q.get('kind') || 'all',
      status: q.get('status') || 'all',
      rootId: q.get('rootId') || '',
      favorite: q.get('favorite') === '1',
      widthMin: q.get('widthMin'),
      widthMax: q.get('widthMax'),
      heightMin: q.get('heightMin'),
      heightMax: q.get('heightMax'),
      durationMin: q.get('durationMin'),
      durationMax: q.get('durationMax'),
      sort: q.get('sort') || 'name',
      dir: q.get('dir') || 'asc',
      limit: q.get('limit') || 5000,
      offset: q.get('offset') || 0,
    };
    const result = await library.list(filters);
    // 附带安全访问引用（token + 根内相对路径），前端不接触绝对路径
    const items = result.items.map((item) => {
      const ref = guard.ref(item.abspath);
      return {
        ...item,
        abspath: undefined,
        ref: ref ? { token: ref.token, rel: ref.rel, rootId: ref.rootId } : null,
        url: ref ? `/api/stream/${ref.token}` : null,
        coverUrl: item.hasCover && ref ? `/api/cover/${ref.token}` : null,
        frameUrl: !item.hasCover && item.kind === 'video' ? `/api/media/${item.id}/frame` : null,
      };
    });
    ctx.ok({ items, total: result.total, summary: result.summary, library: { count: result.total } });
  });

  router.get('/api/media/:id', async (ctx) => {
    const item = await requireItem(ctx.params.id);
    const ref = guard.ref(item.abspath);
    const siblings = listSiblingFiles(item.abspath);
    const lrc = siblings.lrcs.length ? readLrcFile(siblings.lrcs[0]) : null;
    const detail = {
      ...item,
      ref: ref ? { token: ref.token, rel: ref.rel, rootId: ref.rootId } : null,
      url: ref ? `/api/stream/${ref.token}` : null,
      coverUrl: item.hasCover && ref ? `/api/cover/${ref.token}` : null,
      frameUrl: !item.hasCover && item.kind === 'video' ? `/api/media/${item.id}/frame` : null,
      lyrics: lrc && lrc.lines.length ? { source: 'lrc', file: path.basename(lrc.file), meta: lrc.meta, lines: lrc.lines } : null,
      sidecarSubtitles: siblings.subs.map((s) => ({ name: path.basename(s.file), ext: s.ext.replace('.', ''), langTag: s.langTag })),
      ref,
      fileInfo: await statSafe(item.abspath),
      flat: flattenItem(item),
    };
    ctx.ok({ item: detail });
  });

  async function statSafe(abs) {
    try {
      const st = await fsp.stat(abs);
      return { size: st.size, mtime: st.mtime.toISOString(), birthtime: st.birthtime.toISOString() };
    } catch {
      return null;
    }
  }

  router.get('/api/facets', async (ctx) => {
    ctx.ok(await library.facets());
  });

  router.get('/api/summary', async (ctx) => {
    const res = await library.list({ limit: 1 });
    const roots = guard.listRoots().map((r) => ({ id: r.id, path: r.path, label: r.label }));
    ctx.ok({ summary: res.summary, roots });
  });

  // -------------------------------------------------------------------------
  // 收藏 / 进度 / 历史
  // -------------------------------------------------------------------------
  router.post('/api/media/:id/favorite', async (ctx) => {
    const body = await ctx.json().catch(() => ({}));
    const item = await requireItem(ctx.params.id);
    const next = body.favorite == null ? !item.favorite : Boolean(body.favorite);
    const updated = await library.setFavorite(item.id, next);
    ctx.ok({ favorite: updated.favorite });
  });

  router.post('/api/media/:id/progress', async (ctx) => {
    const body = await ctx.json();
    await requireItem(ctx.params.id);
    const res = await library.saveProgress(ctx.params.id, body.position, body.duration);
    ctx.ok(res);
  });

  router.post('/api/media/:id/played', async (ctx) => {
    const body = await ctx.json().catch(() => ({}));
    await requireItem(ctx.params.id);
    ctx.ok(await library.markPlayed(ctx.params.id, body.position));
  });

  router.get('/api/history', async (ctx) => {
    const rows = await library.history(Number(ctx.query.get('limit')) || 100);
    const items = rows.map((h) => {
      const ref = h.item && h.item.abspath ? guard.ref(h.item.abspath) : null;
      return {
        ...h,
        item: h.item
          ? {
              ...h.item,
              abspath: undefined,
              ref: ref ? { token: ref.token, rel: ref.rel, rootId: ref.rootId } : null,
              url: ref ? `/api/stream/${ref.token}` : null,
              coverUrl: h.item.hasCover && ref ? `/api/cover/${ref.token}` : null,
              frameUrl: !h.item.hasCover && h.item.kind === 'video' ? `/api/media/${h.item.id}/frame` : null,
            }
          : null,
        abspath: undefined,
        missingPath: h.abspath ? path.basename(h.abspath) : null,
      };
    });
    ctx.ok({ items });
  });

  router.delete('/api/history', async (ctx) => {
    await library.clearHistory();
    ctx.ok({ cleared: true });
  });

  // -------------------------------------------------------------------------
  // 流式播放
  // -------------------------------------------------------------------------
  async function fileForRef(ctx) {
    const token = ctx.params.token;
    const { abs, root } = guard.resolveToken(token);
    const st = await fsp.stat(abs).catch(() => null);
    if (!st || !st.isFile()) throw Object.assign(new Error('文件不存在'), { status: 404, code: 'NOT_FOUND' });
    return { abs, root, st };
  }

  router.get('/api/stream/:token', async (ctx) => {
    const token = ctx.params.token;
    let target;
    try {
      target = guard.resolveToken(token);
    } catch (err) {
      throw err;
    }
    await serveFileRange(ctx.req, ctx.res, target.abs, { contentType: contentTypeFor(target.abs) });
    return false;
  });

  router.get('/api/cover/:token', async (ctx) => {
    const { abs } = guard.resolveToken(ctx.params.token);
    // 用文件的 hash 找到已保存的封面
    const row = await db.all('SELECT cover_ext, cover_mime FROM files WHERE abspath = ?', [abs]);
    if (!row.length || !row[0].cover_ext) throw Object.assign(new Error('该文件没有内嵌封面'), { status: 404, code: 'NO_COVER' });
    const crypto = require('node:crypto');
    const st = await fsp.stat(abs);
    const hash = crypto.createHash('sha1').update(`${abs}:${st.mtimeMs / 1000}`).digest('hex').slice(0, 16);
    const coverFile = path.join(library.coversDir, `${hash}.${row[0].cover_ext}`);
    if (!fs.existsSync(coverFile)) throw Object.assign(new Error('封面缓存已失效'), { status: 404, code: 'NO_COVER' });
    await serveFileRange(ctx.req, ctx.res, coverFile, { contentType: row[0].cover_mime || 'image/jpeg', cacheControl: 'public, max-age=3600' });
    return false;
  });

  /** 播放封面（带缓存控制），以及内嵌音轨流 */
  router.get('/api/audio-track/:token', async (ctx) => {
    const token = ctx.params.token;
    const target = guard.resolveToken(token);
    const audioOrdinal = Math.max(0, Number(ctx.query.get('track')) || 0);
    const start = Math.max(0, Number(ctx.query.get('t')) || 0);
    if (!ffmpeg.ffmpeg) {
      throw Object.assign(new Error('缺少 ffmpeg，无法切换音轨'), { status: 503, code: 'NO_FFMPEG' });
    }
    streamAudioTrack(ffmpeg.ffmpeg, target.abs, audioOrdinal, ctx.req, ctx.res, start);
    return false;
  });

  /** 字幕：内嵌（需要 ffmpeg）/ 外挂（纯文本转换） */
  router.get('/api/subtitle/:token', async (ctx) => {
    const token = ctx.params.token;
    const target = guard.resolveToken(token);
    const kind = ctx.query.get('kind') || 'sidecar';
    let vtt;
    if (kind === 'embedded') {
      const streamIndex = Number(ctx.query.get('stream'));
      if (!Number.isFinite(streamIndex)) throw Object.assign(new Error('缺少字幕轨索引'), { status: 400, code: 'BAD_STREAM' });
      if (!ffmpeg.ffmpeg) throw Object.assign(new Error('缺少 ffmpeg，无法提取内嵌字幕，请使用外挂字幕'), { status: 503, code: 'NO_FFMPEG' });
      vtt = await extractEmbeddedSubtitle(ffmpeg.ffmpeg, target.abs, streamIndex);
    } else {
      const name = String(ctx.query.get('name') || '');
      const dir = path.dirname(target.abs);
      // 外挂字幕必须与媒体同目录（同名规则），阻止借参数读取任意文件
      if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) {
        throw Object.assign(new Error('非法的字幕文件名'), { status: 400, code: 'BAD_SUBTITLE_NAME' });
      }
      const subFile = path.join(dir, name);
      if (!fs.existsSync(subFile)) throw Object.assign(new Error('字幕文件不存在'), { status: 404, code: 'SUBTITLE_NOT_FOUND' });
      const realDir = await fsp.realpath(dir);
      const realSub = await fsp.realpath(subFile);
      if (!realSub.startsWith(realDir)) throw Object.assign(new Error('路径越界'), { status: 403, code: 'PATH_TRAVERSAL' });
      vtt = await readSidecarSubtitle(realSub);
    }
    const body = Buffer.from(vtt, 'utf8');
    ctx.res.writeHead(200, {
      'Content-Type': 'text/vtt; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
    });
    ctx.res.end(body);
    return false;
  });

  /**
   * 歌词：外挂 LRC 优先，其次内嵌（从 DB 的 container_tags 或直接解析）。
   * 返回 { source, lines:[{time,text}], meta } 供前端滚动展示。
   */
  router.get('/api/lyrics/:id', async (ctx) => {
    const item = await requireItem(ctx.params.id);
    const siblings = listSiblingFiles(item.abspath);
    if (siblings.lrcs.length) {
      const lrc = readLrcFile(siblings.lrcs[0]);
      if (lrc && lrc.lines.length) {
        ctx.ok({ source: 'lrc', file: path.basename(siblings.lrcs[0]), lines: lrc.lines, meta: lrc.meta });
        return;
      }
    }
    const tags = item.containerTags || {};
    let text = null;
    if (tags.__lyrics) text = String(tags.__lyrics);
    else if (tags.lyrics) text = String(tags.lyrics);
    if (!text) {
      try {
        const parsed = await require('../lib/probe-script').parseByScript(item.abspath);
        text = parsed.lyrics || null;
      } catch {
        text = null;
      }
    }
    if (text) {
      const { parseLrc } = require('../lib/subtitles');
      const parsed = parseLrc(text);
      ctx.ok({ source: 'embedded', lines: parsed.lines, meta: parsed.meta, raw: parsed.lines.length ? undefined : text });
      return;
    }
    ctx.ok({ source: null, lines: [] });
  });

  // -------------------------------------------------------------------------
  // 处理任务（提取音频 / 裁剪 / 缩略图 / 波形）
  // -------------------------------------------------------------------------
  function resolveOutputDir(input) {
    const dir = String(input || '').trim();
    if (!dir) throw Object.assign(new Error('请指定输出目录'), { status: 400, code: 'NO_OUTPUT_DIR' });
    return guard.assertOutputDir(dir);
  }

  async function baseNameFor(item) {
    const stem = path.basename(item.abspath, path.extname(item.abspath));
    return sanitizeBase(stem);
  }

  router.post('/api/jobs/extract-audio', async (ctx) => {
    const body = await ctx.json();
    const item = await requireItem(body.id);
    const outputDir = resolveOutputDir(body.outputDir);
    const format = String(body.format || 'mp3').toLowerCase();
    if (!AUDIO_CODECS[format]) throw Object.assign(new Error('不支持的音频格式'), { status: 400, code: 'BAD_FORMAT' });
    if (!ffmpeg.ffmpeg) throw Object.assign(new Error('未找到 ffmpeg，无法提取音频'), { status: 503, code: 'NO_FFMPEG' });
    const preset = AUDIO_CODECS[format];
    const bitrate = Number(body.bitrate) || null;
    const audioIndex = body.audioIndex != null && body.audioIndex !== '' ? Math.max(0, Number(body.audioIndex) || 0) : null;
    const title = await baseNameFor(item);

    const job = jobs.create({
      kind: 'extract-audio',
      srcAbs: item.abspath,
      srcRef: { id: item.id, name: item.fileName },
      params: { format, bitrate, audioIndex },
      duration: item.duration || 0,
      outputPath: () => uniquePathSync(outputDir, `${title} - 音轨`, preset.ext),
      buildArgs: (c) => {
        const args = ['-hide_banner', '-y', '-i', item.abspath, '-vn'];
        if (audioIndex != null) args.push('-map', `0:a:${audioIndex}`);
        args.push(...preset.args);
        if (bitrate && preset.bitrates.length) args.push('-b:a', `${bitrate}k`);
        if (format === 'mp3') args.push('-id3v2_version', '3', '-write_id3v1', '1');
        args.push('-progress', 'pipe:1', '-nostats', c.outputPath);
        return args;
      },
    });
    ctx.ok({ job });
  });

  /** 画面自由裁剪：对任意选区重新编码，默认 H.264 + AAC MP4。
   *  坐标是相对于源视频旋转后显示画面的归一化值；不改变原文件。 */
  // -------------------------------------------------------------------------
  // 智能清理：局部去水印/去字幕（离线，不调用外部模型）
  // -------------------------------------------------------------------------
  router.post('/api/jobs/smart-clean', async (ctx) => {
    const body = await ctx.json().catch(() => ({}));
    if (!ffmpeg.ffmpeg) throw Object.assign(new Error('未找到 ffmpeg，无法执行智能清理'), { status: 503, code: 'NO_FFMPEG' });
    const outputDir = resolveOutputDir(body.outputDir);
    let srcAbs = ''; let srcRef = { id: null, name: '' }; let title = '';
    let mediaInfo = null; let inputDuration = 0; let inputW = 0; let inputH = 0;
    if (body.id != null) {
      const item = await requireItem(body.id);
      srcAbs = item.abspath; srcRef = { id: item.id, name: item.fileName }; title = await baseNameFor(item);
      mediaInfo = await require('../lib/probe').probeFile(ffmpeg.ffprobe, srcAbs).catch(() => null);
      inputDuration = Number(item.duration) || 0; inputW = Number(item.width) || 0; inputH = Number(item.height) || 0;
    } else if (body.source && typeof body.source === 'object' && app.linkParser) {
      const s = body.source; const mode = s.mode === 'audio' ? 'audio' : 'video';
      let info = null;
      if (s.resultId && app.linkResults) { const saved = app.linkResults.find(String(s.resultId)); if (saved && saved.info) info = saved.info; }
      if (!info && s.taskId) { const prior = app.linkParser.getTask(String(s.taskId)); if (prior && prior.status === 'done' && prior.filePath && fs.existsSync(prior.filePath)) { srcAbs = prior.filePath; srcRef = { id: null, name: prior.fileName, taskId: s.taskId, resultId: s.resultId || null }; info = prior; } }
      if (!srcAbs) {
        if (!info) info = await app.linkParser.probe(String(s.url || '').slice(0, 4096));
        const dl = app.linkParser.startDownload(info, { mode, format: s.format || undefined });
        const deadline = Date.now() + 30 * 60 * 1000; let task;
        while (Date.now() < deadline) { task = app.linkParser.getTask(dl.id); if (!task || ['error', 'canceled', 'done'].includes(task.status)) break; await new Promise((r) => setTimeout(r, 600)); }
        if (!task || task.status !== 'done' || !task.filePath) throw Object.assign(new Error('链接媒体下载失败，无法清理：' + ((task && task.error) || '超时')), { status: 422, code: 'LINK_CLEAN_DOWNLOAD_FAILED' });
        srcAbs = task.filePath; srcRef = { id: null, name: task.fileName || info.title, taskId: dl.id, resultId: s.resultId || null };
      }
      title = sanitizeBase(String((info && info.title) || 'clip')).slice(0, 72); inputDuration = Number(info && info.duration) || 0; inputW = Number(info && info.width) || 0; inputH = Number(info && info.height) || 0;
    } else throw Object.assign(new Error('请提供要清理的视频（本地媒体或解析结果）'), { status: 400, code: 'CLEAN_SOURCE_REQUIRED' });
    if (!srcAbs || !fs.existsSync(srcAbs)) throw Object.assign(new Error('源视频文件不存在'), { status: 404, code: 'FILE_MISSING' });
    if (!mediaInfo) mediaInfo = await require('../lib/probe').probeFile(ffmpeg.ffprobe, srcAbs).catch(() => null);
    if (mediaInfo) {
      const v = (mediaInfo.tracks || []).find((t) => t.type === 'video');
      if (v) { inputW = inputW || v.width || 0; inputH = inputH || v.height || 0; }
      inputDuration = inputDuration || mediaInfo.duration || 0;
    }
    if (mediaInfo && !(mediaInfo.tracks || []).some((t) => t.type === 'video')) throw Object.assign(new Error('智能清理目前仅支持视频；音频可直接用提取/裁剪功能'), { status: 422, code: 'NOT_VIDEO' });
    if (!inputW || !inputH) throw Object.assign(new Error('无法读取视频分辨率，不能计算清理区域'), { status: 422, code: 'CLEAN_NO_DIMENSIONS' });
    const opts = normalizeSmartOptions(body);
    if (opts.enabled && !opts.rect) throw Object.assign(new Error('请先在画面上框选要去除的字幕或水印区域'), { status: 400, code: 'CLEAN_RECT_REQUIRED' });
    if (opts.enabled && opts.rect && !(opts.rect.w * inputW >= 2 && opts.rect.h * inputH >= 2)) throw Object.assign(new Error('清理区域太小，请至少框选 2×2 像素'), { status: 400, code: 'CLEAN_RECT_TOO_SMALL' });
    if (!opts.enabled && !opts.stripSubtitles) throw Object.assign(new Error('请选择至少一种处理：框选画面区域或移除字幕轨'), { status: 400, code: 'CLEAN_NOTHING_SELECTED' });
    const hasSub = hasStrippableSubtitle(mediaInfo);
    // 字幕轨可直接不映射进输出（无损）。未选择任何画面清理时也不应默认全片重编码：
    // 仍以 H.264/AAC 输出 MP4，保证视频流是浏览器兼容的 H.264 且音频保留。
    const ext = '.mp4';
    const cleanParams = { kind: opts.kind, mode: opts.mode, rect: opts.rect, stripSubtitles: opts.stripSubtitles, strength: opts.strength, feather: opts.feather, watermarkStatic: opts.watermarkStatic, denoise: opts.denoise, sharpen: opts.sharpen, hasSubtitleTrack: hasSub };
    const job = jobs.create({
      kind: 'smart-clean', srcAbs, srcRef, duration: Math.max(0.1, inputDuration || 0), params: cleanParams,
      outputPath: () => uniquePathSync(outputDir, `${title} - 智能清理${opts.kind === 'watermark' ? '去水印' : '去字幕'}`, ext),
      buildArgs: (c) => {
        const args = ['-hide_banner', '-y', '-i', srcAbs];
        let usedFilterComplex = false;
        let filterMap = '[vout]';
        let vfChain = '';
        if (opts.enabled && opts.rect) {
          const x = Math.max(0, Math.min(1, opts.rect.x)); const y = Math.max(0, Math.min(1, opts.rect.y));
          const w = Math.min(opts.rect.w, 1 - x); const h = Math.min(opts.rect.h, 1 - y);
          let px = Math.round(x * inputW), py = Math.round(y * inputH);
          let pw = Math.max(2, Math.round(w * inputW)), ph = Math.max(2, Math.round(h * inputH));
          const expand = Math.max(0, Math.min(24, Math.round(Number(opts.feather) || 0)));
          px = Math.max(0, px - expand); py = Math.max(0, py - expand);
          pw = Math.min(inputW - px, pw + expand * 2); ph = Math.min(inputH - py, ph + expand * 2);
          const mode = opts.mode === 'blur' ? 'blur' : opts.mode === 'cover' ? 'cover' : 'delogo';
          if (mode === 'blur') {
            // 强模糊局部遮盖（不是 AI 还原）；用 crop + boxblur + overlay 只影响选区。
            const cx = Math.max(0, Math.min(inputW - 2, px)); const cy = Math.max(0, Math.min(inputH - 2, py));
            const cw = Math.max(2, Math.min(inputW - cx, pw)); const ch = Math.max(2, Math.min(inputH - cy, ph));
            const rad = Math.max(2, Math.round(Math.min(cw, ch) * (0.08 + 0.2 * opts.strength)));
            let fc = `[0:v]split=2[base][copy];[copy]crop=${cw}:${ch}:${cx}:${cy},boxblur=luma_radius=${rad}:luma_power=2:chroma_radius=${Math.max(1, Math.round(rad / 2))}:chroma_power=1[blurred];[base][blurred]overlay=${cx}:${cy}[vout]`;
            let post = '';
            if (opts.denoise === 'light') post += (post ? ',' : '') + 'hqdn3d=1.2:1:2.4:2';
            else if (opts.denoise === 'medium') post += (post ? ',' : '') + 'hqdn3d=2:1.5:4:3';
            if (opts.sharpen !== false) post += (post ? ',' : '') + 'unsharp=5:5:0.8:3:3:0';
            if (post) { fc += `;[vout]${post}[vout2]`; filterMap = '[vout2]'; }
            args.push('-filter_complex', fc);
            usedFilterComplex = true;
          } else if (mode === 'cover') {
            const dx = Math.max(0, Math.min(inputW - 2, px)); const dy = Math.max(0, Math.min(inputH - 2, py));
            const dw = Math.max(2, Math.min(inputW - dx, pw)); const dh = Math.max(2, Math.min(inputH - dy, ph));
            vfChain = `drawbox=x=${dx}:y=${dy}:w=${dw}:h=${dh}:color=black@0.96:t=fill`;
          } else {
            // delogo 要求框完整位于画面内并留出 1px 边缘供插值采样。
            const dx = Math.max(1, Math.min(inputW - 4, px)); const dy = Math.max(1, Math.min(inputH - 4, py));
            const dw = Math.max(2, Math.min(inputW - dx - 1, px + pw - dx)); const dh = Math.max(2, Math.min(inputH - dy - 1, py + ph - dy));
            vfChain = `delogo=x=${dx}:y=${dy}:w=${dw}:h=${dh}`;
          }
        }
        if (!usedFilterComplex) {
          if (opts.denoise === 'light') vfChain += (vfChain ? ',' : '') + 'hqdn3d=1.2:1:2.4:2';
          else if (opts.denoise === 'medium') vfChain += (vfChain ? ',' : '') + 'hqdn3d=2:1.5:4:3';
          if (opts.enabled && opts.rect && opts.sharpen !== false) vfChain += (vfChain ? ',' : '') + 'unsharp=5:5:0.8:3:3:0';
          if (vfChain) args.push('-vf', vfChain);
        }
        if (usedFilterComplex) args.push('-map', filterMap, '-map', '0:a?');
        else args.push('-map', '0:v:0', '-map', '0:a?');
        args.push('-map_metadata', '-1', '-sn', '-dn'); // 不写入任何字幕轨/数据轨，这是无损去字幕
        args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p');
        args.push('-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', c.outputPath);
        return args;
      },
    });
    ctx.ok({ job, cleanup: { kind: opts.kind, rect: opts.rect, stripSubtitles: opts.stripSubtitles, removedSubtitleTracks: opts.stripSubtitles && hasSub, note: opts.enabled ? '已按选区做局部修复/遮盖；被完全遮挡的真实纹理无法保证还原' : '仅移除字幕轨，不修改画面' } });
  });

  router.post('/api/jobs/cut', async (ctx) => {
    const body = await ctx.json();
    if (!ffmpeg.ffmpeg) throw Object.assign(new Error('未找到 ffmpeg，无法裁剪'), { status: 503, code: 'NO_FFMPEG' });
    const outputDir = resolveOutputDir(body.outputDir);
    let srcAbs = ''; let srcRef = { id: null, name: '' }; let kind = 'video'; let duration = 0; let title = '';
    let sourceTask = null;
    if (body.source && typeof body.source === 'object') {
      // 链接解析结果：由服务端重新签名/下载后再剪辑，页面无需拿临时直链。
      const s = body.source; const mode = s.mode === 'audio' ? 'audio' : 'video';
      let info;
      if (s.resultId && app.linkParser) {
        const saved = app.linkResults && app.linkResults.find(String(s.resultId));
        if (saved && saved.info && s.url && (saved.url === String(s.url) || !s.url)) info = saved.info;
      }
      if (!info && s.taskId && app.linkParser) {
        const prior = app.linkParser.getTask(String(s.taskId));
        if (prior && prior.status === 'done' && prior.filePath && fs.existsSync(prior.filePath)) {
          const st = await fsp.stat(prior.filePath);
          const ext = path.extname(prior.filePath).toLowerCase();
          info = { url: prior.url, title: prior.title, duration: prior.duration || null, isAudioOnly: prior.mode === 'audio', defaultFormat: prior.format, defaultAudioFormat: prior.format, formats: [{ id: prior.format, ext, hasVideo: prior.mode !== 'audio', hasAudio: true, url: null }], videoChoices: [], audioChoices: [] };
          sourceTask = prior; info._localFile = prior.filePath; info._duration = prior.duration; info._fileSize = st.size;
        }
      }
      if (!info && app.linkParser) info = await app.linkParser.probe(String(s.url || '').slice(0, 4096));
      if (!info) throw Object.assign(new Error('链接解析结果已过期，请重新解析后再裁剪'), { status: 404, code: 'LINK_RESULT_MISSING' });
      if (info._localFile) {
        srcAbs = info._localFile; srcRef = { id: null, name: path.basename(srcAbs), taskId: s.taskId, resultId: s.resultId || null }; kind = mode === 'audio' || info.isAudioOnly ? 'audio' : 'video'; duration = Number(info._duration) || 0;
        title = sanitizeBase(String(info.title || 'clip')).slice(0, 72);
      } else {
      const dl = app.linkParser.startDownload(info, { mode, format: s.format || undefined, sourceTask });
      const deadline = Date.now() + 30 * 60 * 1000;
      let task;
      while (Date.now() < deadline) {
        task = app.linkParser.getTask(dl.id);
        if (!task || task.status === 'error' || task.status === 'canceled' || task.status === 'done') break;
        await new Promise((r) => setTimeout(r, 600));
      }
      if (!task || task.status !== 'done' || !task.filePath) throw Object.assign(new Error('链接媒体下载失败，无法裁剪：' + ((task && task.error) || '超时')), { status: 422, code: 'LINK_CUT_DOWNLOAD_FAILED' });
      srcAbs = task.filePath; srcRef = { id: null, name: task.fileName || info.title, taskId: dl.id, resultId: s.resultId || null }; kind = mode === 'audio' || info.isAudioOnly ? 'audio' : 'video'; duration = Number(info.duration) || 0;
      title = sanitizeBase(String(info.title || 'clip')).slice(0, 72);
      }
    } else {
      const item = await requireItem(body.id);
      srcAbs = item.abspath; srcRef = { id: item.id, name: item.fileName }; kind = item.kind; duration = Number(item.duration) || 0; title = await baseNameFor(item);
    }
  const num = (v) => Number(v);
    const ratio = (v, label) => { const x = num(v); if (!Number.isFinite(x) || x < 0 || x > 1) throw Object.assign(new Error(`${label}超出画面范围`), { status: 400, code: 'BAD_RECT' }); return Math.max(0, Math.min(1, x)); };
    const x = ratio(body.x == null ? 0 : body.x, '左边距'); const y = ratio(body.y == null ? 0 : body.y, '上边距');
    const w = ratio(body.w == null ? 1 : body.w, '裁剪宽度'); const h = ratio(body.h == null ? 1 : body.h, '裁剪高度');
    if (w < 0.02 || h < 0.02 || x + w > 1.00001 || y + h > 1.00001) throw Object.assign(new Error('裁剪区域无效：宽高至少为画面的 2%，且不能超出画面'), { status: 400, code: 'BAD_RECT' });
    const start = body.start == null || body.start === '' ? 0 : num(body.start);
    const rawEnd = body.end == null || body.end === '' ? duration : num(body.end);
    if (!Number.isFinite(start) || start < 0 || !Number.isFinite(rawEnd) || rawEnd <= start || start >= 24 * 60 * 60) throw Object.assign(new Error('裁剪区间无效，结束时间必须大于开始时间'), { status: 400, code: 'BAD_RANGE' });
    if (duration && rawEnd > duration + 0.05) throw Object.assign(new Error('裁剪区间超出媒体时长'), { status: 400, code: 'BAD_RANGE' });
    const end = duration ? Math.min(rawEnd, duration) : rawEnd;
    const fps = body.fps ? Math.max(1, Math.min(120, Number(body.fps) || 30)) : null;
    const audioOnly = kind === 'audio';
    // 可选输出规格（例如 4K · 3840×2160 / 120fps）。不指定时保持裁剪选区原始像素。
    let outputWidth = null; let outputHeight = null;
    const toEven = (v) => Math.round(v / 2) * 2;
    if (!audioOnly && (body.outputWidth != null || body.outputHeight != null)) {
      const ow = Number(body.outputWidth); const oh = Number(body.outputHeight);
      if (!Number.isFinite(ow) || !Number.isFinite(oh) || ow < 16 || oh < 16 || ow > 7680 || oh > 4320) {
        throw Object.assign(new Error('导出分辨率无效：宽高需在 16–7680 / 16–4320 之间'), { status: 400, code: 'BAD_OUTPUT_SIZE' });
      }
      outputWidth = toEven(ow); outputHeight = toEven(oh);
      if (outputWidth > 7680 || outputHeight > 4320) throw Object.assign(new Error('导出分辨率超出支持范围（最大 7680×4320）'), { status: 400, code: 'BAD_OUTPUT_SIZE' });
    }
    const fullFrame = x < 0.0001 && y < 0.0001 && w > 0.9999 && h > 0.9999;
    const audioMode = ['copy', 'aac', 'mp3'].includes(body.audio) ? body.audio : 'aac';
    const ext = audioOnly ? (audioMode === 'copy' ? '.' + String(path.extname(srcAbs)).slice(1) : audioMode === 'mp3' ? '.mp3' : '.m4a') : '.mp4';
    const clipId = body.clipId ? String(body.clipId).slice(0, 64) : null;
    const job = jobs.create({
      kind: 'cut', clipId, srcAbs, srcRef, duration: end - start, params: { start, end, x, y, w, h, fps, outputWidth, outputHeight, audio: audioMode, audioOnly, reencode: true, source: srcRef.resultId || srcRef.taskId || null },
      outputPath: () => uniquePathSync(outputDir, `${title} - 裁剪 ${formatClock(start)}-${formatClock(end)}`, ext),
      buildArgs: (c) => {
        const args = ['-hide_banner', '-y', '-ss', String(start), '-i', srcAbs, '-t', String(end - start), '-map', '0:v:0?', '-map', '0:a:0?'];
        if (!audioOnly) {
          // crop 宽高按偶数取整，避免 yuv420p 编码因奇数尺寸失败；先按显示方向裁剪，再缩放/帧率。
              // ffmpeg crop 接受 W/H，不接受 w=/h= 前缀；尺寸必须按编码像素格式取偶。
          // 表达式保持简单，避免 shell/滤镜层对命名参数解析出分歧。
          // 图片/视频尺寸在滤镜里用 iw/ih 直接计算；按源画面比例在运行时取偶。
          const crop = `crop=trunc(iw*${w}/2)*2:trunc(ih*${h}/2)*2:trunc(iw*${x}/2)*2:trunc(ih*${y}/2)*2`;
          const vf = (fullFrame ? [] : [crop]);
          if (outputWidth && outputHeight) {
            // 保持裁剪画面的宽高比，缩放到目标框内居中垫黑，保证编码尺寸为精确的导出规格。
            vf.push(`scale=${outputWidth}:${outputHeight}:force_original_aspect_ratio=decrease:force_divisible_by=2`);
            vf.push(`pad=${outputWidth}:${outputHeight}:(ow-iw)/2:(oh-ih)/2:color=black`); vf.push('setsar=1');
          }
          if (fps) vf.push(`fps=${fps}`);
          if (vf.length) args.push('-vf', vf.join(','));
          args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(Math.max(14, Math.min(28, Number(body.crf) || 20))), '-pix_fmt', 'yuv420p');
        } else { args.push('-vn'); }
        if (audioMode === 'none' && !audioOnly) args.push('-an');
        else if (audioMode === 'copy' && !audioOnly) args.push('-c:a', 'copy');
        else if (audioMode === 'mp3') args.push('-c:a', 'libmp3lame', '-b:a', String(Math.max(128, Math.min(320, Number(body.audioBitrate) || 192))) + 'k');
        else args.push('-c:a', 'aac', '-b:a', String(Math.max(96, Math.min(320, Number(body.audioBitrate) || 192))) + 'k');
        args.push('-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', c.outputPath);
        return args;
      },
    });
    ctx.ok({ job });
  });

  router.post('/api/jobs/trim', async (ctx) => {
    const body = await ctx.json();
    const item = await requireItem(body.id);
    const outputDir = resolveOutputDir(body.outputDir);
    const start = Math.max(0, Number(body.start) || 0);
    const end = Number(body.end) || 0;
    const duration = item.duration || 0;
    if (!(end > start)) throw Object.assign(new Error('结束时间必须大于开始时间'), { status: 400, code: 'BAD_RANGE' });
    if (duration && start >= duration) throw Object.assign(new Error('开始时间超出媒体时长'), { status: 400, code: 'BAD_RANGE' });
    if (!ffmpeg.ffmpeg) throw Object.assign(new Error('未找到 ffmpeg，无法裁剪'), { status: 503, code: 'NO_FFMPEG' });
    const title = await baseNameFor(item);
    const copyMode = body.reencode !== true;
    // 输出容器策略：
    //  · 复制流模式（快速、无损）：保持能容纳原编码的容器 —— 音频沿用源扩展名；
    //    视频源为 MP4/MOV 时输出 MP4，其余（MKV/WebM/TS/AVI/FLV/WMV）输出 MKV（几乎兼容所有编码）
    //  · 重新编码模式（精确到帧）：视频 → MP4 (H.264 + AAC)，音频 → M4A (AAC)
    let ext;
    if (item.kind === 'audio') {
      ext = copyMode ? item.ext : '.m4a';
    } else if (copyMode) {
      ext = ['.mp4', '.m4v', '.mov'].includes(item.ext) ? '.mp4' : '.mkv';
    } else {
      ext = '.mp4';
    }

    const job = jobs.create({
      kind: 'trim',
      srcAbs: item.abspath,
      srcRef: { id: item.id, name: item.fileName },
      params: { start, end, reencode: !copyMode },
      duration: end - start,
      outputPath: () => uniquePathSync(outputDir, `${title} - 片段 ${formatClock(start)}-${formatClock(end)}`, ext),
      buildArgs: (c) => {
        const args = ['-hide_banner', '-y', '-ss', String(start), '-i', item.abspath, '-t', String((end || duration) - start)];
        if (copyMode) {
          // 无损快速切割：保留主要音视频流，不把字幕/附件带入新容器以免封装失败
          if (item.kind === 'audio') args.push('-map', '0:a:0', '-c', 'copy');
          else {
            args.push('-map', '0:v:0', '-map', '0:a?', '-c', 'copy');
            if (ext === '.mp4') args.push('-avoid_negative_ts', 'make_zero', '-movflags', '+faststart');
          }
        } else if (item.kind === 'audio') {
          args.push('-vn', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart');
        } else {
          args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart');
        }
        args.push('-progress', 'pipe:1', '-nostats', c.outputPath);
        return args;
      },
    });
    ctx.ok({ job });
  });

  router.post('/api/jobs/thumbnail', async (ctx) => {
    const body = await ctx.json();
    const item = await requireItem(body.id);
    const at = Math.max(0, Number(body.at) || (item.duration ? item.duration * 0.1 : 0));
    if (!ffmpeg.ffmpeg) throw Object.assign(new Error('未找到 ffmpeg，无法生成缩略图'), { status: 503, code: 'NO_FFMPEG' });
    const title = await baseNameFor(item);
    const job = jobs.create({
      kind: 'thumbnail',
      srcAbs: item.abspath,
      srcRef: { id: item.id, name: item.fileName },
      params: { at },
      duration: 1,
      outputPath: () => uniquePathSync(library.thumbsDir, `${title} @ ${formatClock(at)}`, '.jpg'),
      buildArgs: (c) => [
        '-hide_banner', '-y', '-ss', String(at), '-i', item.abspath,
        '-frames:v', '1', '-vf', "scale='min(1280,iw)':-2", '-q:v', '3',
        '-progress', 'pipe:1', '-nostats', c.outputPath,
      ],
    });
    ctx.ok({ job, outputPreviewUrl: `/api/output?path=${encodeURIComponent(job.output ? job.output.path : '')}` });
  });

  router.post('/api/jobs/waveform', async (ctx) => {
    const body = await ctx.json();
    const item = await requireItem(body.id);
    if (!ffmpeg.ffmpeg) throw Object.assign(new Error('未找到 ffmpeg，无法生成波形图'), { status: 503, code: 'NO_FFMPEG' });
    const width = Math.max(400, Math.min(Number(body.width) || 1200, 4000));
    const height = Math.max(80, Math.min(Number(body.height) || 200, 800));
    const title = await baseNameFor(item);
    const job = jobs.create({
      kind: 'waveform',
      srcAbs: item.abspath,
      srcRef: { id: item.id, name: item.fileName },
      params: { width, height },
      duration: item.duration || 0,
      outputPath: () => uniquePathSync(library.thumbsDir, `${title} - 波形`, '.png'),
      buildArgs: (c) => [
        '-hide_banner', '-y', '-i', item.abspath, '-vn',
        '-filter_complex', `showwavespic=s=${width}x${height}:colors=#4fd1c5`,
        '-frames:v', '1', '-progress', 'pipe:1', '-nostats', c.outputPath,
      ],
    });
    ctx.ok({ job });
  });

  router.get('/api/jobs', async (ctx) => {
    ctx.ok({ jobs: jobs.list() });
  });

  // -------------------------------------------------------------------------
  // 媒体库单条导出 / 删除到回收站
  // -------------------------------------------------------------------------
  router.post('/api/media/:id/export', async (ctx) => {
    const body = await ctx.json().catch(() => ({}));
    const item = await requireItem(ctx.params.id);
    const st = await fsp.stat(item.abspath).catch(() => null);
    if (!st || !st.isFile()) throw Object.assign(new Error('源文件已不存在，无法导出'), { status: 404, code: 'FILE_MISSING' });
    const out = await copyFileToExport(item.abspath, body.dir, { name: path.basename(item.abspath) });
    ctx.ok(out);
  });

  router.post('/api/media/:id/trash', async (ctx) => {
    const item = await requireItem(ctx.params.id);
    if (!archive || typeof archive.trashPath !== 'function') throw Object.assign(new Error('归档模块不可用'), { status: 503, code: 'NO_ARCHIVE' });
    const res = await archive.trashPath(item.abspath, { trashItem: app.trashItem });
    try { await db.run('DELETE FROM files WHERE id = ?', [item.id]); } catch { /* ignore */ }
    ctx.ok({ ok: true, mediaId: item.id, name: res.name });
  });

  /** 批量把当前媒体列表中的条目移入系统回收站（可恢复）。 */
  router.post('/api/media/trash-batch', async (ctx) => {
    const body = await ctx.json().catch(() => ({}));
    const ids = Array.isArray(body.ids) ? body.ids.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0).slice(0, 5000) : [];
    if (!ids.length) throw Object.assign(new Error('当前列表没有可删除的媒体'), { status: 400, code: 'EMPTY_MEDIA_IDS' });
    if (!archive || typeof archive.trashPath !== 'function') throw Object.assign(new Error('归档模块不可用'), { status: 503, code: 'NO_ARCHIVE' });
    let removed = 0; const failed = [];
    for (const id of ids) {
      const item = await library.get(id);
      if (!item || !item.abspath) { failed.push({ id, error: '媒体不存在或已被移除' }); continue; }
      try {
        await archive.trashPath(item.abspath, { trashItem: app.trashItem });
        try { await db.run('DELETE FROM files WHERE id = ?', [id]); } catch { /* ignore */ }
        removed += 1;
      } catch (err) { failed.push({ id, error: (err && err.message) || String(err) }); }
    }
    ctx.ok({ ok: failed.length === 0, removed, failed });
  });

  router.post('/api/jobs/:id/trash', async (ctx) => {
    const j = [...jobs.jobs.values()].find((x) => String(x.id) === String(ctx.params.id));
    if (!j) throw Object.assign(new Error('任务不存在或已过期'), { status: 404, code: 'JOB_NOT_FOUND' });
    if (j.status === 'running' || j.status === 'queued') throw Object.assign(new Error('任务尚未结束，请先取消'), { status: 409, code: 'JOB_ACTIVE' });
    const raw = j.output && j.output.path;
    if (!raw) throw Object.assign(new Error('任务没有可删除的输出文件'), { status: 404, code: 'JOB_OUTPUT_MISSING' });
    if (!archive || typeof archive.trashPath !== 'function') throw Object.assign(new Error('归档模块不可用'), { status: 503, code: 'NO_ARCHIVE' });
    const res = await archive.trashPath(raw, { trashItem: app.trashItem });
    try { await db.run('DELETE FROM files WHERE abspath = ?', [path.resolve(raw)]); } catch { /* ignore */ }
    j.output = null; j.deletedAt = Date.now();
    ctx.ok({ ok: true, jobId: j.id, name: res.name });
  });

  /** 批量清除已结束的处理任务，并把对应输出文件移入系统回收站。运行中的任务跳过。 */
  router.post('/api/jobs/trash-finished', async (ctx) => {
    if (!archive || typeof archive.trashPath !== 'function') throw Object.assign(new Error('归档模块不可用'), { status: 503, code: 'NO_ARCHIVE' });
    let removed = 0; let files = 0; const skipped = []; const failed = [];
    for (const [id, j] of [...jobs.jobs]) {
      if (j.status === 'running' || j.status === 'queued') { skipped.push(id); continue; }
      const raw = j.output && j.output.path;
      if (raw && fs.existsSync(raw)) {
        try {
          await archive.trashPath(raw, { trashItem: app.trashItem });
          files += 1;
          try { await db.run('DELETE FROM files WHERE abspath = ?', [path.resolve(raw)]); } catch { /* ignore */ }
        } catch (err) {
          failed.push({ id, error: (err && err.message) || String(err) });
          continue;
        }
      }
      j.output = null; j.deletedAt = Date.now();
      jobs.jobs.delete(id); removed += 1;
    }
    ctx.ok({ ok: failed.length === 0, removed, files, skipped, failed });
  });

  /** 任务产物另存到用户选择的目录（图片/音频/视频；不移动原产物）。 */
  router.post('/api/jobs/:id/export', async (ctx) => {
    const body = await ctx.json().catch(() => ({}));
    const j = [...jobs.jobs.values()].find((x) => String(x.id) === String(ctx.params.id));
    if (!j) throw Object.assign(new Error('任务不存在或已过期'), { status: 404, code: 'JOB_NOT_FOUND' });
    if (!j.output || !j.output.path) throw Object.assign(new Error('任务没有可导出的输出文件'), { status: 404, code: 'JOB_OUTPUT_MISSING' });
    const out = await copyFileToExport(j.output.path, body.dir);
    ctx.ok(out);
  });

  /** 下载任务产物另存到用户选择的目录。 */
  router.post('/api/links/tasks/:id/export', async (ctx) => {
    const body = await ctx.json().catch(() => ({}));
    const t = app.linkParser && app.linkParser.tasks && app.linkParser.tasks.get(String(ctx.params.id || ''));
    if (!t) throw Object.assign(new Error('下载任务不存在或已过期'), { status: 404, code: 'LINK_TASK_NOT_FOUND' });
    if (t.status !== 'done') throw Object.assign(new Error('任务尚未完成，完成后再导出'), { status: 409, code: 'DOWNLOAD_PENDING' });
    const files = Array.isArray(t.result && t.result.files) && t.result.files.length ? t.result.files : (t.result && t.result.list ? t.result.list.map((f) => f.file) : []);
    let out;
    if (files.length && (t.mode === 'images' || t.mode === 'live')) {
      // 原始图片：作为一个文件夹整体导出。
      out = await copyDirToExport(t.result.dir || path.dirname(files[0]), body.dir);
    } else {
      const p = t.filePath || (t.result && t.result.path);
      if (!p) throw Object.assign(new Error('找不到可导出的任务文件'), { status: 404, code: 'FILE_MISSING' });
      out = await copyFileToExport(p, body.dir);
    }
    ctx.ok(out);
  });

  /** 删除下载任务产物到回收站，并从任务列表移除（运行中需先取消）。 */
  router.post('/api/links/tasks/:id/trash', async (ctx) => {
    const t = app.linkParser && app.linkParser.tasks && app.linkParser.tasks.get(String(ctx.params.id || ''));
    if (!t) throw Object.assign(new Error('下载任务不存在或已过期'), { status: 404, code: 'LINK_TASK_NOT_FOUND' });
    if (t.status === 'running' || t.status === 'queued') throw Object.assign(new Error('任务尚未结束，请先取消'), { status: 409, code: 'TASK_ACTIVE' });
    const files = Array.isArray(t.result && t.result.files) && t.result.files.length ? t.result.files : [];
    const targets = files.length && (t.mode === 'images' || t.mode === 'live') ? files : [t.filePath || (t.result && t.result.path)].filter(Boolean);
    if (!targets.length) throw Object.assign(new Error('找不到可删除的任务文件'), { status: 404, code: 'FILE_MISSING' });
    let done = [];
    if (!archive || typeof archive.trashPath !== 'function') throw Object.assign(new Error('归档模块不可用'), { status: 503, code: 'NO_ARCHIVE' });
    for (const target of targets) {
      if (!fs.existsSync(target)) continue;
      await archive.trashPath(target, { trashItem: app.trashItem }); done.push(target);
      try { await db.run('DELETE FROM files WHERE abspath = ?', [path.resolve(target)]); } catch { /* ignore */ }
    }
    // 原始图片文件夹若已清空则删除空文件夹（不递归删其他文件）。
    if (files.length && t.result && t.result.dir) { try { const rest = await fsp.readdir(t.result.dir); if (!rest.length) await fsp.rmdir(t.result.dir); } catch { /* ignore */ } }
    app.linkParser.tasks.delete(String(t.id));
    ctx.ok({ ok: true, taskId: t.id, removed: done.length });
  });

  /** 批量清除已结束的下载任务记录，并把对应输出文件/文件夹移入系统回收站。运行中的任务跳过。 */
  router.post('/api/links/tasks/trash-finished', async (ctx) => {
    const parser = app.linkParser;
    if (!parser || !parser.tasks) throw Object.assign(new Error('下载任务模块不可用'), { status: 503, code: 'NO_TASK_PARSER' });
    if (!archive || typeof archive.trashPath !== 'function') throw Object.assign(new Error('归档模块不可用'), { status: 503, code: 'NO_ARCHIVE' });
    let removed = 0; let files = 0; const skipped = []; const failed = [];
    for (const [id, t] of [...parser.tasks]) {
      if (t.status === 'running' || t.status === 'queued' || t._ingesting) { skipped.push(id); continue; }
      const list = Array.isArray(t.result && t.result.files) && t.result.files.length ? t.result.files : [];
      const targets = list.length && (t.mode === 'images' || t.mode === 'live') ? list : [t.filePath || (t.result && t.result.path)].filter(Boolean);
      let ok = true;
      for (const target of targets) {
        if (!fs.existsSync(target)) continue;
        try {
          await archive.trashPath(target, { trashItem: app.trashItem });
          files += 1;
          try { await db.run('DELETE FROM files WHERE abspath = ?', [path.resolve(target)]); } catch { /* ignore */ }
        } catch (err) { failed.push({ id, error: (err && err.message) || String(err) }); ok = false; break; }
      }
      if (!ok) continue;
      if (list.length && t.result && t.result.dir) { try { const rest = await fsp.readdir(t.result.dir); if (!rest.length) await fsp.rmdir(t.result.dir); } catch { /* ignore */ } }
      parser.tasks.delete(String(t.id)); removed += 1;
    }
    ctx.ok({ ok: failed.length === 0, removed, files, skipped, failed });
  });

  /** 任务产物入库：文件必须位于输出目录树下或明确为本工具的裁剪产物。 */
  router.post('/api/media/ingest', async (ctx) => {
    const body = await ctx.json().catch(() => ({}));
    const raw = String(body.path || '').trim();
    if (!raw || !path.isAbsolute(raw)) throw Object.assign(new Error('请提供产物路径'), { status: 400, code: 'BAD_PATH' });
    const abs = path.resolve(raw);
    const inOutputs = [library.thumbsDir, exportsDir, path.join(dataDir, 'output')].some((dir) => { const rel = path.relative(path.resolve(dir), abs); return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel); });
    const job = [...jobs.jobs.values()].find((j) => j.output && path.resolve(j.output.path) === abs && (j.kind === 'cut' || j.kind === 'smart-clean') && j.status === 'done');
    if (!inOutputs && !job) throw Object.assign(new Error('仅允许解析本工具生成的裁剪产物或清理产物'), { status: 403, code: 'INGEST_FORBIDDEN' });
    try {
      const item = await library.ingestFile(abs, { source: 'trim' });
      ctx.ok({ ok: true, item });
    } catch (err) { throw Object.assign(new Error('成品已生成，但自动入库失败：' + err.message), { status: 422, code: 'INGEST_FAILED' }); }
  });

  router.get('/api/jobs/:id', async (ctx) => {
    const job = jobs.get(ctx.params.id);
    if (!job) throw Object.assign(new Error('任务不存在或已过期'), { status: 404, code: 'JOB_NOT_FOUND' });
    ctx.ok({ job });
  });

  router.delete('/api/jobs/:id', async (ctx) => {
    ctx.ok({ canceled: jobs.cancel(ctx.params.id) });
  });

  /** 清除所有已结束的处理任务记录（不删除输出文件）。运行中的任务保留。 */
  router.delete('/api/jobs', async (ctx) => {
    let removed = 0; const skipped = [];
    for (const [id, j] of jobs.jobs) {
      if (j.status === 'running' || j.status === 'queued') { skipped.push(id); continue; }
      jobs.jobs.delete(id); removed += 1;
    }
    ctx.ok({ ok: true, removed, skipped });
  });

  /** 处理产物预览：只允许访问 tasks 目录内由本进程生成的路径 */
  router.get('/api/output', async (ctx) => {
    const p = String(ctx.query.get('path') || '');
    const allowedRoots = [library.thumbsDir, library.coversDir, exportsDir];
    const norm = path.resolve(p);
    if (!allowedRoots.some((r) => norm.startsWith(path.resolve(r) + path.sep))) {
      throw Object.assign(new Error('只能预览本工具生成的输出文件'), { status: 403, code: 'OUTPUT_FORBIDDEN' });
    }
    await serveFileRange(ctx.req, ctx.res, norm, { contentType: contentTypeFor(norm), cacheControl: 'no-store' });
    return false;
  });

  function uniquePathSync(dir, baseName, ext) {
    // 同步版本：任务创建时立即确定输出路径，避免并发任务撞名（最终的 -y 也不覆盖用户文件）
    const safeExt = ext.startsWith('.') ? ext : `.${ext}`;
    let candidate = path.join(dir, `${sanitizeBase(baseName)}${safeExt}`);
    let i = 1;
    while (fs.existsSync(candidate)) {
      i += 1;
      candidate = path.join(dir, `${sanitizeBase(baseName)} (${i})${safeExt}`);
      if (i > 500) {
        candidate = path.join(dir, `${sanitizeBase(baseName)}-${Date.now()}${safeExt}`);
        break;
      }
    }
    return candidate;
  }

  function formatClock(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60);
    const ss = Math.floor(s % 60);
    return `${String(m).padStart(2, '0')}${String(ss).padStart(2, '0')}`;
  }

  // -------------------------------------------------------------------------
  // 导出
  // -------------------------------------------------------------------------
  async function buildExportItems(body) {
    if (Array.isArray(body.ids) && body.ids.length) {
      const items = [];
      for (const id of body.ids) {
        // eslint-disable-next-line no-await-in-loop
        const item = await library.get(id);
        if (item) items.push(item);
      }
      return items;
    }
    const filters = body.filters || {};
    const res = await library.list({ ...filters, limit: 20000 });
    return res.items;
  }

  function exportPayload(items, meta = {}) {
    return {
      generator: 'MeowParse（喵解析）本地音视频解析与播放工具',
      exportedAt: new Date().toISOString(),
      platform: process.platform,
      engine: ffmpeg.available ? 'ffprobe' : 'builtin',
      count: items.length,
      totals: {
        bytes: items.reduce((a, b) => a + (b.size || 0), 0),
        seconds: items.reduce((a, b) => a + (b.duration || 0), 0),
      },
      ...meta,
      items: items.map((i) => {
        const ref = guard.ref(i.abspath);
        return { ...i, abspath: i.abspath, ref: ref ? { rootId: ref.rootId, rel: ref.rel } : null };
      }),
    };
  }

  router.post('/api/export', async (ctx) => {
    const body = await ctx.json();
    const format = String(body.format || 'json').toLowerCase();
    if (!['json', 'csv'].includes(format)) throw Object.assign(new Error('只支持 json / csv'), { status: 400, code: 'BAD_FORMAT' });
    const items = await buildExportItems(body);
    if (!items.length) throw Object.assign(new Error('没有可导出的记录'), { status: 400, code: 'EMPTY_EXPORT' });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `${sanitizeBase(body.filename || (body.scope === 'all' ? '媒体库解析结果' : '解析结果'))}-${stamp}.${format}`;
    const content = format === 'json' ? toJson(exportPayload(items, { scope: body.scope || 'all' })) : toCsv(items);

    let targetPath;
    const parts = [];
    if (body.writeTo) {
      // 写入用户指定目录（显式授权路径）
      const dir = resolveOutputDir(body.writeTo);
      targetPath = uniquePathSync(dir, path.basename(filename, `.${format}`), `.${format}`);
      await fsp.writeFile(targetPath, content, 'utf8');
      parts.push({ label: '文件', path: targetPath });
    }
    // 同时把内容回传给浏览器下载（前端用 Blob 触发“另存为”，无需额外接口）
    ctx.ok({
      format,
      filename,
      contentType: format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
      content,
      writtenTo: targetPath || null,
      count: items.length,
      outputs: parts,
    });
  });

  router.get('/api/export/columns', async (ctx) => {
    ctx.ok({ columns: CSV_COLUMNS.map(([key, label]) => ({ key, label })), humanDuration });
  });

  // -------------------------------------------------------------------------
  // 错误兜底
  // -------------------------------------------------------------------------
  router.get('/api/*', async (ctx) => {
    throw Object.assign(new Error(`未知接口：${ctx.url.pathname}`), { status: 404, code: 'NOT_FOUND' });
  });

  return { jobs, scans };
};
