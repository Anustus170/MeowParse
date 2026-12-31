'use strict';
/**
 * 媒体库：扫描 / 增量索引 / 查询 / 收藏 / 播放进度 / 历史
 * ---------------------------------------------------------------------------
 * 增量策略（以 abspath 为唯一键）：
 *   - 新增：路径不在索引中且大小 ≤ 上限 → 新解析
 *   - 修改：size 或 mtime 变化 → 重新解析
 *   - 删除：索引中存在但扫描未见到 → 从库中移除
 *   - 跳过：> MAX_FILE_SIZE、隐藏文件、系统文件、无权限 → 记录到失败列表
 *
 * 单文件解析失败不会中断扫描：异常被捕获，写入 status='error' + error 字段。
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const { parseByScript } = require('./probe-script');
const { listSiblingFiles, readLrcFile } = require('./subtitles');
const { FILE_COLUMNS } = require('./db');
const { isInside, pathKey } = require('./paths');
const { probeFile } = require('./probe');

const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.mov', '.avi', '.webm', '.flv', '.wmv', '.ts', '.m4v']);
const AUDIO_EXTS = new Set(['.mp3', '.flac', '.wav', '.aac', '.ogg', '.m4a', '.opus', '.wma']);
const MAX_FILE_SIZE = 20 * 1024 * 1024 * 1024; // 20GB

const SYSTEM_FILES = new Set([
  'thumbs.db', 'desktop.ini', 'ehthumbs.db', '.ds_store', 'icon\r', 'hiberfil.sys', 'pagefile.sys', 'swapfile.sys',
]);

function kindOfExt(ext) {
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  return null;
}

function isHiddenOrSystem(name, entry) {
  if (!name) return true;
  if (name.startsWith('.') || name.startsWith('$') || name.startsWith('~$')) return true;
  if (SYSTEM_FILES.has(name.toLowerCase())) return true;
  try {
    if (typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink()) return true;
  } catch {
    /* ignore */
  }
  return false;
}

function rowToItem(row) {
  if (!row) return null;
  const parseJson = (v, fallback) => {
    if (v == null || v === '') return fallback;
    try {
      return JSON.parse(v);
    } catch {
      return fallback;
    }
  };
  return {
    id: row.id,
    rootId: row.root_id,
    rel: row.rel,
    abspath: row.abspath,
    // LEFT JOIN history rows can have a missing files row (id/rel/abspath all null);
    // never pass null to path.basename or the whole history request fails.
    fileName: path.basename(row.rel || row.abspath || ''),
    ext: row.ext,
    kind: row.kind,
    size: row.size,
    mtime: row.mtime,
    status: row.status,
    error: row.error,
    media: Boolean(row.media),
    parsedAt: row.parsed_at,
    title: row.title,
    artist: row.artist,
    album: row.album,
    albumArtist: row.album_artist,
    year: row.year,
    genre: row.genre,
    track: row.track,
    comment: row.comment,
    composer: row.composer,
    duration: row.duration,
    bitrate: row.bitrate,
    container: row.container,
    videoCodec: row.video_codec,
    width: row.width,
    height: row.height,
    fps: row.fps,
    audioCodec: row.audio_codec,
    sampleRate: row.sample_rate,
    channels: row.channels,
    bitsPerSample: row.bits_per_sample,
    vBitrate: row.v_bitrate,
    aBitrate: row.a_bitrate,
    pixFmt: row.pix_fmt,
    colorSpace: row.color_space,
    rotation: row.rotation,
    hasCover: Boolean(row.has_cover),
    coverExt: row.cover_ext,
    coverMime: row.cover_mime,
    nrTracks: row.nr_tracks,
    nrSubtitles: row.nr_subtitles,
    subtitleLanguages: parseJson(row.subtitle_languages, []),
    audioLanguages: parseJson(row.audio_languages, []),
    subtitleFiles: parseJson(row.subtitle_files, []),
    hasEmbeddedLyrics: Boolean(row.has_embedded_lyrics),
    hasLrc: Boolean(row.has_lrc),
    tags: parseJson(row.tags_json, {}),
    tracks: parseJson(row.tracks_json, []),
    subtitles: parseJson(row.subtitles_json, []),
    containerTags: parseJson(row.container_tags_json, {}),
    warnings: parseJson(row.warnings_json, []),
    probeEngine: row.probe_engine,
    thumb: row.thumb,
    favorite: Boolean(row.favorite),
    playCount: row.play_count,
    lastPlayed: row.last_played,
    position: row.position,
    addedAt: row.created_at,
  };
}

class Library {
  /**
   * @param {{ db: import('./db').MediaDB, ffmpeg: import('./ffmpeg').FFmpeg, guard: import('./paths').PathGuard, dataDir: string }} deps
   */
  constructor({ db, ffmpeg, guard, dataDir }) {
    this.db = db;
    this.ffmpeg = ffmpeg;
    this.guard = guard;
    this.dataDir = dataDir;
    this.coversDir = path.join(dataDir, 'covers');
    this.thumbsDir = path.join(dataDir, 'thumbs');
    this.historyLimit = 500;
  }

  async init() {
    await fsp.mkdir(this.coversDir, { recursive: true });
    await fsp.mkdir(this.thumbsDir, { recursive: true });
    // 恢复已授权的扫描目录
    try {
      const rows = await this.db.all('SELECT id, path, label, is_output, added_at FROM roots ORDER BY added_at');
      for (const row of rows) {
        try {
          this.guard.addRootObject({ id: row.id, path: row.path, label: row.label, isOutput: Boolean(row.is_output), addedAt: row.added_at }, { persist: false });
        } catch {
          /* 目录已不存在：跳过，下次扫描时用户可重新添加 */
        }
      }
    } catch {
      /* 空库 */
    }
    this.guard.onChange = () => this.persistRoots().catch(() => {});
    await this.persistRoots().catch(() => {});
  }

  async persistRoots() {
    const roots = this.guard.listRoots();
    // 简单可靠：先清空再写回（目录数量极少）
    try {
      await this.db.run('DELETE FROM roots');
      for (const r of roots) {
        await this.db.run('INSERT OR REPLACE INTO roots (id, path, label, is_output, added_at) VALUES (?, ?, ?, ?, ?)', [
          r.id, r.path, r.label, r.isOutput ? 1 : 0, r.addedAt,
        ]);
      }
    } catch {
      /* JSON 兜底模式下根列表不持久化，不影响主流程 */
    }
  }

  // -------------------------------------------------------------------------
  // 扫描
  // -------------------------------------------------------------------------
  /**
   * 扫描一个已授权根目录。
   * @param {object} opts
   * @param {string} opts.rootId
   * @param {boolean} [opts.incremental=true]
   * @param {(p:object)=>void} [opts.onProgress]
   */
  async scan({ rootId, incremental = true, onProgress = () => {}, concurrency = 4 }) {
    // 根目录必须先被显式授权：要么已存在，要么由本次调用同时提交路径（见 addRootAndScan）
    const root = this.guard.getRoot(rootId);
    if (!root) {
      throw Object.assign(new Error('目录未授权，请先添加目录'), { status: 403, code: 'ROOT_NOT_AUTHORIZED' });
    }
    const startedAt = Date.now();
    const existing = await this.db.all('SELECT id, abspath, size, mtime, status FROM files WHERE root_id = ?', [root.id]);
    const existingByPath = new Map(existing.map((r) => [pathKey(r.abspath), r]));
    const seen = new Set();

    const failures = [];
    const stats = { files: 0, parsed: 0, reused: 0, skipped: 0, failed: 0, removed: 0, totalBytes: 0 };
    const queue = [];
    let dirCount = 0;

    const report = (extra = {}) => {
      onProgress({
        phase: 'scan',
        rootId: root.id,
        rootLabel: root.label,
        found: queue.length,
        processed: stats.files,
        parsed: stats.parsed,
        reused: stats.reused,
        failed: stats.failed,
        skipped: stats.skipped,
        current: extra.current || '',
        failures,
        elapsedMs: Date.now() - startedAt,
      });
    };

    // ---- 1. 递归枚举（迭代式，避免深层目录爆栈；跳过 junction/symlink） ----
    const walk = async (dir) => {
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch (err) {
        failures.push({ path: dir, reason: `无法读取目录：${err.code || err.message}` });
        stats.failed += 1;
        return;
      }
      dirCount += 1;
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (isHiddenOrSystem(entry.name, entry)) continue;
        let st;
        try {
          st = entry.isDirectory() ? null : await fsp.lstat(full);
        } catch (err) {
          failures.push({ path: full, reason: `无法访问：${err.code || err.message}` });
          stats.failed += 1;
          continue;
        }
        if (entry.isDirectory()) {
          // 目录也做 realpath 越界检查，阻止 junction 逃逸
          try {
            const real = await fsp.realpath(full);
            if (!isInside(pathKey(real), root.key)) continue;
          } catch {
            continue;
          }
          await walk(full);
          continue;
        }
        if (entry.isSymbolicLink()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        const kind = kindOfExt(ext);
        if (!kind) continue;
        if (st.isDirectory()) continue;
        if (st.size > MAX_FILE_SIZE) {
          stats.skipped += 1;
          failures.push({
            path: full,
            reason: `文件大于 20GB（${(st.size / 1024 ** 3).toFixed(2)} GB），已跳过`,
            skipped: true,
          });
          continue;
        }
        if (st.size === 0) {
          stats.skipped += 1;
          failures.push({ path: full, reason: '空文件（0 字节），已跳过', skipped: true });
          continue;
        }
        queue.push({ full, name: entry.name, ext, kind, size: st.size, mtime: st.mtimeMs / 1000, ctime: st.birthtimeMs / 1000 });
        report({ current: entry.name });
      }
    };

    await walk(root.path);

    // ---- 2. 建立索引（并发受控） ----
    let cursor = 0;
    const worker = async () => {
      for (;;) {
        const idx = cursor;
        cursor += 1;
        if (idx >= queue.length) return;
        const item = queue[idx];
        const key = pathKey(item.full);
        seen.add(key);
        const prev = existingByPath.get(key);
        const changed = !prev || Math.abs((prev.size || 0) - item.size) > 0 || Math.abs((prev.mtime || 0) - item.mtime) > 0.5;
        if (incremental && prev && !changed && prev.status !== 'error') {
          stats.reused += 1;
          stats.files += 1;
          report({ current: item.name });
          continue;
        }
        try {
          const parsed = await this.parseItem(root, item);
          await this.upsert(parsed);
          stats.parsed += 1;
          stats.totalBytes += item.size;
        } catch (err) {
          stats.failed += 1;
          failures.push({ path: item.full, reason: err.message });
          await this.upsertError(root, item, err);
        }
        stats.files += 1;
        report({ current: item.name });
      }
    };

    await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, 8)) }, worker));

    // ---- 3. 清理已被删除的文件 ----
    for (const [key, row] of existingByPath) {
      if (!seen.has(key)) {
        await this.db.run('DELETE FROM files WHERE id = ?', [row.id]);
        stats.removed += 1;
      }
    }

    const summary = {
      ok: true,
      rootId: root.id,
      dirs: dirCount,
      ...stats,
      removed: stats.removed,
      failures: failures.slice(0, 200),
      failureCount: failures.length,
      elapsedMs: Date.now() - startedAt,
    };
    onProgress({ phase: 'done', ...summary });
    return summary;
  }

  /** 解析单个媒体文件（ffprobe 优先，失败降级到内置解析器，两者都失败再抛错） */
  async parseItem(root, item) {
    const siblings = listSiblingFiles(item.full);
    const lrc = siblings.lrcs.length ? readLrcFile(siblings.lrcs[0]) : null;

    let parsed = null;
    let engine = 'builtin';
    const warnings = [];
    if (this.ffmpeg.available) {
      try {
        parsed = await probeFile(this.ffmpeg.ffprobe, item.full);
        engine = 'ffprobe';
      } catch (err) {
        warnings.push(`ffprobe 解析失败：${err.message}，已尝试内置解析器`);
        parsed = null;
      }
    }
    if (!parsed) {
      parsed = await parseByScript(item.full);
      engine = 'builtin';
    }
    if (engine === 'ffprobe' && (!parsed.cover || !parsed.lyrics)) {
      // ffprobe 只输出结构化 JSON，不直接给出封面二进制与所有封装器的内嵌歌词；
      // 这里用内置解析器补全这两项（仅读取文件头部，失败不影响 ffprobe 主结果）。
      try {
        const extra = await parseByScript(item.full);
        if (!parsed.cover && extra.cover) parsed.cover = extra.cover;
        if (!parsed.lyrics && extra.lyrics) parsed.lyrics = extra.lyrics;
      } catch {
        /* 封面/歌词为可选项，缺失不视为解析失败 */
      }
    }
    if (parsed && parsed.warnings) warnings.push(...parsed.warnings);
    if (engine === 'builtin') {
      warnings.push('部分字段缺失（未使用 ffprobe，由内置解析器推断）');
    }

    const cover = await this.saveCover(item, parsed);
    const tracks = parsed.tracks || [];
    const audioTracks = tracks.filter((t) => t.type === 'audio');
    const subTracks = tracks.filter((t) => t.type === 'subtitle');
    const subtitleFiles = siblings.subs.map((s) => ({
      name: path.basename(s.file),
      ext: s.ext.replace('.', ''),
      langTag: s.langTag,
    }));

    const tags = parsed.tags || {};
    const video = parsed.video || null;
    const audio = parsed.audio || audioTracks[0] || null;
    // 内嵌歌词文本随容器标签一起落库，/api/lyrics 无需再次解析文件
    const containerTags = { ...(parsed.extraTags || {}) };
    if (parsed.lyrics) containerTags.__lyrics = String(parsed.lyrics).slice(0, 200000);

    return {
      root_id: root.id,
      rel: path.relative(root.path, item.full).split(path.sep).join('/'),
      abspath: item.full,
      ext: item.ext,
      kind: video ? 'video' : 'audio',
      size: item.size,
      mtime: item.mtime,
      ctime: item.ctime || Date.now() / 1000,
      status: 'ok',
      error: null,
      media: 1,
      parsed_at: Date.now(),
      title: tags.title || null,
      artist: tags.artist || null,
      album: tags.album || null,
      album_artist: tags.album_artist || null,
      year: Number.isFinite(Number(tags.year)) && Number(tags.year) > 0 ? Number(tags.year) : null,
      genre: tags.genre || null,
      track: tags.track != null ? String(tags.track) : null,
      comment: tags.comment || null,
      composer: tags.composer || null,
      duration: Number.isFinite(parsed.duration) ? parsed.duration : null,
      bitrate: Number.isFinite(parsed.bitrate) ? parsed.bitrate : null,
      container: parsed.container || null,
      video_codec: video ? video.codec || null : null,
      width: video && video.width ? Math.round(video.width) : null,
      height: video && video.height ? Math.round(video.height) : null,
      fps: video && Number.isFinite(video.fps) ? Number(video.fps.toFixed(3)) : null,
      audio_codec: audio ? audio.codec || null : null,
      sample_rate: audio && audio.sampleRate ? Math.round(audio.sampleRate) : null,
      channels: audio && audio.channels ? audio.channels : null,
      bits_per_sample: audio && audio.bitsPerSample ? audio.bitsPerSample : null,
      v_bitrate: video && video.bitrate ? Math.round(video.bitrate) : null,
      a_bitrate: audio && audio.bitrate ? Math.round(audio.bitrate) : null,
      pix_fmt: video && video.pixFmt ? video.pixFmt : null,
      color_space: video && video.colorSpace ? video.colorSpace : null,
      rotation: video && video.rotation ? video.rotation : null,
      has_cover: cover ? 1 : 0,
      cover_ext: cover ? cover.ext : null,
      cover_mime: cover ? cover.mime : null,
      nr_tracks: tracks.length,
      nr_subtitles: subTracks.length + subtitleFiles.length,
      subtitle_languages: JSON.stringify([...new Set(subTracks.map((t) => t.languageName || t.language || `轨 ${t.index + 1}`))]),
      audio_languages: JSON.stringify([...new Set(audioTracks.map((t) => t.languageName || t.language || `轨 ${t.index + 1}`))]),
      subtitle_files: JSON.stringify(subtitleFiles),
      has_embedded_lyrics: parsed.lyrics ? 1 : 0,
      has_lrc: lrc && lrc.lines.length ? 1 : 0,
      tags_json: JSON.stringify(serializeTags(tags)),
      tracks_json: JSON.stringify(tracks),
      subtitles_json: JSON.stringify(parsed.subtitles || []),
      container_tags_json: JSON.stringify({ ...containerTags, lyricsSource: parsed.lyrics ? 'embedded' : lrc ? 'lrc' : null }),
      warnings_json: JSON.stringify([...new Set(warnings)]),
      probe_engine: engine,
      thumb: null,
      created_at: Date.now(),
    };
  }

  async saveCover(item, parsed) {
    const cover = parsed.cover;
    if (!cover || !cover.data || !cover.data.length) return null;
    try {
      const mime = cover.mime || 'image/jpeg';
      const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : mime.includes('bmp') ? 'bmp' : 'jpg';
      const hash = crypto.createHash('sha1').update(`${item.full}:${item.mtime}`).digest('hex').slice(0, 16);
      const file = path.join(this.coversDir, `${hash}.${ext}`);
      await fsp.writeFile(file, cover.data);
      return { ext, mime, file };
    } catch {
      return null;
    }
  }

  async upsert(record) {
    const cols = FILE_COLUMNS;
    const placeholders = cols.map(() => '?').join(', ');
    const values = cols.map((c) => record[c] ?? null);
    // 重扫时保留用户的收藏、播放进度、播放次数、历史位置与已生成的缩略图
    const preserved = new Set(['favorite', 'play_count', 'last_played', 'position', 'history_pos', 'thumb']);
    const updates = cols
      .filter((c) => !['abspath', ...preserved].includes(c))
      .map((c) => `${c} = excluded.${c}`)
      .join(', ');
    const sql = `INSERT INTO files (${cols.join(', ')}) VALUES (${placeholders})
      ON CONFLICT(abspath) DO UPDATE SET ${updates}
      WHERE files.abspath = excluded.abspath`;
    await this.db.run(sql, values);
  }

  async upsertError(root, item, err) {
    try {
      const record = {
        root_id: root.id,
        rel: path.relative(root.path, item.full).split(path.sep).join('/'),
        abspath: item.full,
        ext: item.ext,
        kind: item.kind,
        size: item.size,
        mtime: item.mtime,
        ctime: item.ctime,
        status: 'error',
        error: String(err && err.message ? err.message : err).slice(0, 500),
        media: 0,
        parsed_at: Date.now(),
        probe_engine: 'none',
        warnings_json: JSON.stringify([String(err && err.message ? err.message : err).slice(0, 500)]),
        created_at: Date.now(),
      };
      await this.upsert(record);
    } catch {
      /* 错误记录写入失败也不应中断扫描 */
    }
  }

  // -------------------------------------------------------------------------
  // 查询
  // -------------------------------------------------------------------------
  buildWhere(filters) {
    const where = [];
    const params = [];
    if (filters.rootId) {
      where.push('root_id = ?');
      params.push(filters.rootId);
    }
    if (filters.kind && filters.kind !== 'all') {
      where.push('kind = ?');
      params.push(filters.kind);
    }
    if (filters.status && filters.status !== 'all') {
      where.push('status = ?');
      params.push(filters.status);
    }
    if (filters.favorite) where.push('favorite = 1');
    if (filters.q) {
      const like = `%${String(filters.q).toLowerCase()}%`;
      where.push(`(lower(coalesce(title,'')) LIKE ? OR lower(coalesce(artist,'')) LIKE ? OR lower(coalesce(album,'')) LIKE ?
        OR lower(rel) LIKE ? OR lower(coalesce(genre,'')) LIKE ? OR lower(coalesce(comment,'')) LIKE ?)`);
      params.push(like, like, like, like, like, like);
    }
    if (filters.title) {
      where.push("lower(coalesce(title,'')) LIKE ?");
      params.push(`%${String(filters.title).toLowerCase()}%`);
    }
    if (filters.artist) {
      where.push("lower(coalesce(artist,'')) LIKE ?");
      params.push(`%${String(filters.artist).toLowerCase()}%`);
    }
    if (filters.album) {
      where.push("lower(coalesce(album,'')) LIKE ?");
      params.push(`%${String(filters.album).toLowerCase()}%`);
    }
    if (filters.genre) {
      where.push("lower(coalesce(genre,'')) LIKE ?");
      params.push(`%${String(filters.genre).toLowerCase()}%`);
    }
    if (filters.fileName) {
      where.push('lower(rel) LIKE ?');
      params.push(`%${String(filters.fileName).toLowerCase()}%`);
    }
    if (filters.widthMin != null && filters.widthMin !== '') {
      where.push('coalesce(width,0) >= ?');
      params.push(Number(filters.widthMin));
    }
    if (filters.widthMax != null && filters.widthMax !== '') {
      where.push('coalesce(width,0) <= ?');
      params.push(Number(filters.widthMax));
    }
    if (filters.heightMin != null && filters.heightMin !== '') {
      where.push('coalesce(height,0) >= ?');
      params.push(Number(filters.heightMin));
    }
    if (filters.heightMax != null && filters.heightMax !== '') {
      where.push('coalesce(height,0) <= ?');
      params.push(Number(filters.heightMax));
    }
    if (filters.durationMin != null && filters.durationMin !== '') {
      where.push('coalesce(duration,0) >= ?');
      params.push(Number(filters.durationMin) * 60);
    }
    if (filters.durationMax != null && filters.durationMax !== '') {
      where.push('coalesce(duration,0) <= ?');
      params.push(Number(filters.durationMax) * 60);
    }
    return { clause: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
  }

  sortClause(sort = 'name', dir = 'asc') {
    const map = {
      name: "lower(coalesce(title, rel))",
      fileName: 'lower(rel)',
      duration: 'coalesce(duration,0)',
      size: 'coalesce(size,0)',
      addedAt: 'created_at',
      artist: "lower(coalesce(artist,''))",
      album: "lower(coalesce(album,''))",
      mtime: 'mtime',
    };
    const col = map[sort] || map.name;
    const direction = String(dir).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
    return `ORDER BY ${col} ${direction}, id ASC`;
  }

  /** 列出一页媒体（默认分页很大，便于前端一次渲染） */
  async list(filters = {}) {
    const { clause, params } = this.buildWhere(filters);
    const limit = Math.min(Number(filters.limit) || 5000, 20000);
    const offset = Math.max(Number(filters.offset) || 0, 0);
    const order = this.sortClause(filters.sort, filters.dir);
    const rows = await this.db.all(`SELECT * FROM files ${clause} ${order} LIMIT ? OFFSET ?`, [...params, limit, offset]);
    const countRow = await this.db.all(`SELECT COUNT(*) AS n FROM files ${clause}`, params);
    const total = Number(countRow[0] && countRow[0].n) || 0;
    const summaryRows = await this.db.all(
      `SELECT COUNT(*) AS n, coalesce(SUM(size),0) AS bytes, coalesce(SUM(coalesce(duration,0)),0) AS seconds,
              SUM(CASE WHEN kind='video' THEN 1 ELSE 0 END) AS videos, SUM(CASE WHEN kind='audio' THEN 1 ELSE 0 END) AS audios,
              SUM(CASE WHEN status='error' THEN 1 ELSE 0 END) AS errors, SUM(favorite) AS favorites
       FROM files ${clause}`,
      params
    );
    return {
      items: rows.map(rowToItem),
      total,
      summary: {
        count: Number(summaryRows[0] && summaryRows[0].n) || 0,
        bytes: Number(summaryRows[0] && summaryRows[0].bytes) || 0,
        seconds: Number(summaryRows[0] && summaryRows[0].seconds) || 0,
        videos: Number(summaryRows[0] && summaryRows[0].videos) || 0,
        audios: Number(summaryRows[0] && summaryRows[0].audios) || 0,
        errors: Number(summaryRows[0] && summaryRows[0].errors) || 0,
        favorites: Number(summaryRows[0] && summaryRows[0].favorites) || 0,
      },
    };
  }

  async get(id) {
    const rows = await this.db.all('SELECT * FROM files WHERE id = ?', [Number(id)]);
    return rowToItem(rows[0]);
  }

  async getByPath(absPath) {
    const rows = await this.db.all('SELECT * FROM files WHERE abspath = ?', [absPath]);
    return rowToItem(rows[0]);
  }

  /** 立即解析一个已落盘的媒体文件（拖拽入库、下载入库、裁剪产物），返回带安全引用的条目。
   * 不再依赖“先加入媒体文件夹再全量扫描”的慢路径；同一文件重复调用为幂等更新。 */
  async ingestFile(absPath, { title, artist, source } = {}) {
    const abs = path.resolve(String(absPath || ''));
    const st = await fsp.stat(abs).catch(() => null);
    if (!st || !st.isFile()) throw Object.assign(new Error('媒体文件不存在或不是文件'), { status: 404, code: 'FILE_MISSING' });
    if (st.size === 0) throw Object.assign(new Error('空文件（0 字节）'), { status: 400, code: 'EMPTY_FILE' });
    const ext = path.extname(abs).toLowerCase();
    const kind = kindOfExt(ext);
    if (!kind) throw Object.assign(new Error('不支持的文件类型（仅支持常见视频与音频）'), { status: 400, code: 'UNSUPPORTED_TYPE' });
    if (st.size > MAX_FILE_SIZE) throw Object.assign(new Error('文件大于 20GB，无法解析'), { status: 400, code: 'TOO_LARGE' });
    let root = this.guard.findRoot(abs);
    if (!root || !root.rootId) {
      // 这个文件来自本机的显式操作（拖拽/下载/裁剪），登记其目录为一个媒体根后再解析。
      // 与手动「添加文件夹」隔离：不会因此递归扫描整个下载目录。
      const added = this.guard.addRoot(path.dirname(abs), { isOutput: true });
      root = { rootId: added.id, rel: path.basename(abs) };
    } else if (typeof root === 'string') {
      root = { rootId: root, rel: path.relative(this.guard.getRoot(root).path, abs).split(path.sep).join('/') };
    }
    const rec = await this.parseItem({ id: root.rootId, path: path.dirname(abs) }, { full: abs, rel: root.rel || path.basename(abs), ext, kind, size: st.size, mtime: st.mtimeMs / 1000, ctime: st.birthtimeMs / 1000 });
    if (title) rec.title = String(title).slice(0, 300);
    if (artist) rec.artist = String(artist).slice(0, 200);
    await this.upsert(rec);
    const row = (await this.db.all('SELECT id FROM files WHERE abspath = ?', [abs]))[0];
    if (!row) throw new Error('媒体记录写入失败');
    const item = await this.get(row.id);
    const ref = this.guard.ref(abs);
    return { ...item, ref: ref ? { token: ref.token, rel: ref.rel, rootId: ref.rootId } : null, url: ref ? `/api/stream/${ref.token}` : null, coverUrl: item.hasCover && ref ? `/api/cover/${ref.token}` : null, frameUrl: !item.hasCover && item.kind === 'video' ? `/api/media/${item.id}/frame` : null, source: source || null };
  }

  async facets() {
    const rows = await this.db.all(
      `SELECT coalesce(artist,'') AS artist, coalesce(album,'') AS album, coalesce(genre,'') AS genre, coalesce(container,'') AS container
       FROM files WHERE status='ok'`
    );
    const uniq = (key) => [...new Set(rows.map((r) => r[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
    return { artists: uniq('artist'), albums: uniq('album'), genres: uniq('genre'), containers: uniq('container') };
  }

  // -------------------------------------------------------------------------
  // 收藏 / 进度 / 历史
  // -------------------------------------------------------------------------
  async setFavorite(id, favorite) {
    await this.db.run('UPDATE files SET favorite = ? WHERE id = ?', [favorite ? 1 : 0, Number(id)]);
    return this.get(id);
  }

  async saveProgress(id, position, duration) {
    const pos = Number(position) || 0;
    const dur = Number(duration) || 0;
    // 只有真正播放到末尾（> 98%）才清零，下次从头播放；短音频不会被误判为“已看完”
    const finished = dur > 0 && pos / dur > 0.98;
    await this.db.run('UPDATE files SET position = ? WHERE id = ?', [finished ? 0 : pos, Number(id)]);
    return { position: finished ? 0 : pos, finished };
  }

  async markPlayed(id, position = 0) {
    const now = Date.now();
    await this.db.run('UPDATE files SET play_count = play_count + 1, last_played = ? WHERE id = ?', [now, Number(id)]);
    const rows = await this.db.all('SELECT abspath FROM files WHERE id = ?', [Number(id)]);
    if (rows[0]) {
      await this.db.run('INSERT INTO history (abspath, played_at, position) VALUES (?, ?, ?)', [rows[0].abspath, now, Number(position) || 0]);
      const count = await this.db.all('SELECT COUNT(*) AS n FROM history');
      if (Number(count[0] && count[0].n) > this.historyLimit) {
        await this.db.run('DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY played_at DESC LIMIT ?)', [this.historyLimit]);
      }
    }
    return { ok: true };
  }

  async history(limit = 100) {
    const rows = await this.db.all(
      `SELECT h.id AS history_id, h.played_at, h.position AS history_position, f.*
       FROM history h LEFT JOIN files f ON f.abspath = h.abspath
       ORDER BY h.played_at DESC LIMIT ?`,
      [Math.min(Number(limit) || 100, 500)]
    );
    return rows.map((r) => {
      const item = r.id ? rowToItem(r) : null;
      return {
        historyId: r.history_id,
        playedAt: r.played_at,
        position: r.history_position,
        item: item && item.id ? item : null,
        abspath: r.abspath,
      };
    });
  }

  async clearHistory() {
    await this.db.run('DELETE FROM history');
    await this.db.run('UPDATE files SET play_count = 0, last_played = NULL');
    return { ok: true };
  }
}

function serializeTags(tags) {
  const out = {};
  for (const [k, v] of Object.entries(tags || {})) {
    if (v == null || v === '') continue;
    out[k] = typeof v === 'number' ? v : String(v).slice(0, 4000);
  }
  return out;
}

module.exports = { Library, VIDEO_EXTS, AUDIO_EXTS, MAX_FILE_SIZE, rowToItem, kindOfExt, isHiddenOrSystem };
