'use strict';
/**
 * 流式媒体输出
 * ---------------------------------------------------------------------------
 * /api/media/stream   —— 带 HTTP Range 的文件直出，支持 <video>/<audio> 拖动、seek。
 * /api/media/audio    —— 指定音轨，经 ffmpeg 管道转码为 fMP4（AAC）后流式输出，
 *                        用于切换内嵌音轨；若请求的是默认轨且前端能直接播放原文件，
 *                        前端会优先走 stream。
 * /api/media/subtitle —— 内嵌字幕提取并统一转换为 WebVTT；外挂字幕直接读文件转换。
 * /api/media/cover    —— 内嵌封面图片。
 * 所有接口都要求「根 ID + 相对路径」或已签发 token，路径必须落在授权目录内。
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { toWebVTT, safeReadText } = require('./subtitles');
const { spawnCapture } = require('./spawn');

const CONTENT_TYPES = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.m4a': 'audio/mp4', '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska', '.webm': 'video/webm', '.avi': 'video/x-msvideo',
  '.flv': 'video/x-flv', '.wmv': 'video/x-ms-wmv', '.ts': 'video/mp2t',
  '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.wav': 'audio/wav', '.aac': 'audio/aac',
  '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wma': 'audio/x-ms-wma',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.json': 'application/json; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
};

function contentTypeFor(file) {
  return CONTENT_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

/** 解析 Range 头，返回 {start, end} 或 null（非法/不支持） */
function parseRange(header, size) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!m) return { invalid: true };
  let start;
  let end;
  if (m[1] === '' && m[2] === '') return { invalid: true };
  if (m[1] === '') {
    // 后缀范围：最后 N 字节
    const suffix = Number(m[2]);
    if (!suffix) return { invalid: true };
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start > end || start >= size) return { unsatisfiable: true };
  return { start, end };
}

async function serveFileRange(req, res, file, { contentType, cacheControl = 'no-cache' } = {}) {
  let st;
  try {
    st = await fsp.stat(file);
  } catch {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: { code: 'NOT_FOUND', message: '文件不存在' } }));
    return;
  }
  if (!st.isFile()) {
    res.writeHead(403).end('forbidden');
    return;
  }
  const size = st.size;
  const range = parseRange(req.headers.range, size);
  const headers = {
    'Content-Type': contentType || contentTypeFor(file),
    'Accept-Ranges': 'bytes',
    'Cache-Control': cacheControl,
    'Last-Modified': new Date(st.mtimeMs).toUTCString(),
  };
  if (range && range.invalid) {
    res.writeHead(416, { 'Content-Range': `bytes */${size}` });
    res.end();
    return;
  }
  if (range && range.unsatisfiable) {
    res.writeHead(416, { 'Content-Range': `bytes */${size}` });
    res.end();
    return;
  }
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (range) {
    start = range.start;
    end = range.end;
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = end - start + 1;
  res.writeHead(status, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(file, { start, end, highWaterMark: 256 * 1024 });
  stream.on('error', () => {
    res.destroy();
  });
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

/**
 * 提取内嵌字幕为 WebVTT。
 * 支持：srt / ass / ssa / mov_text / webvtt / subrip 等文本字幕；
 * PGS / VobSub 等图形字幕无法转文本，返回明确错误提示。
 */
async function extractEmbeddedSubtitle(ffmpeg, file, streamIndex) {
  const args = [
    '-v', 'error',
    '-i', file,
    // 用「第 N 条字幕轨」的相对映射，兼容 ffprobe 与内置解析器两种轨道编号
    '-map', `0:s:${streamIndex}`,
    '-f', 'webvtt',
    '-',
  ];
  return new Promise((resolve, reject) => {
    const cap = spawnCapture(ffmpeg, args, {});
    const timer = setTimeout(() => cap.kill(), 120000);
    cap.promise.then((r) => {
      clearTimeout(timer);
      const { code, stdout: out, stderr: err } = r;
      if (code === 0 && out.trim()) {
        resolve(out.startsWith('WEBVTT') ? out : `WEBVTT\n\n${out}`);
      } else if (/codec .*not supported|Subtitle encoding/i.test(err)) {
        reject(Object.assign(new Error('该字幕是图形字幕（PGS/VobSub），无法转换为文本，请使用外挂字幕'), { status: 422, code: 'BITMAP_SUBTITLE' }));
      } else {
        reject(new Error(`字幕提取失败（退出码 ${code}）${err ? `：${err.trim().split('\n').slice(-1)[0]}` : ''}`));
      }
    }).catch((e) => {
      clearTimeout(timer);
      reject(new Error(`无法启动 ffmpeg：${e.message}`));
    });
  });
}

/** 读取外挂字幕并转 WebVTT（不依赖 ffmpeg） */
async function readSidecarSubtitle(file) {
  const ext = path.extname(file).toLowerCase();
  if (!['.srt', '.vtt', '.ass', '.ssa'].includes(ext)) {
    throw Object.assign(new Error('不支持的字幕格式'), { status: 400, code: 'BAD_SUBTITLE_EXT' });
  }
  return toWebVTT(file);
}

/**
 * 内嵌音轨切换：把指定音频轨转成 AAC 封装进 fMP4 管道。
 * 选择 fMP4 而不是 WebM，是因为 Safari / Chrome / Edge 对 fMP4 管道流支持更一致。
 *
 * 主路径为实时管道流；若运行环境禁止创建匿名管道（spawn EPERM），
 * 自动退回为「先转码到临时 fMP4 文件，再以 Range 服务输出」，功能不受影响。
 */
function streamAudioTrack(ffmpeg, file, audioOrdinal, req, res, startSeconds = 0) {
  const baseArgs = [
    '-v', 'error',
    ...(startSeconds > 0 ? ['-ss', String(startSeconds)] : []),
    '-i', file,
    // 第 N 条音频轨（按音频轨顺序编号，而不是全局 stream index）
    '-map', `0:a:${audioOrdinal}`,
    '-vn',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    '-f', 'mp4',
  ];
  const headers = {
    'Content-Type': 'audio/mp4',
    'Cache-Control': 'no-store',
    'Accept-Ranges': 'none',
  };
  let destroyed = false;
  let headersSent = false;
  let pendingFallback = false;
  let child = null;
  let err = '';
  let ended = false;

  const fallbackToFile = async () => {
    pendingFallback = true;
    let tmpDir = null;
    try {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediascope-audio-'));
      const tmpFile = path.join(tmpDir, 'track.mp4');
      const cap = spawnCapture(ffmpeg, [...baseArgs, tmpFile], {});
      res.on('close', () => cap.kill());
      const r = await cap.promise;
      if (destroyed || res.destroyed) return;
      if (r.code !== 0) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
        tmpDir = null;
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: { code: 'FFMPEG_FAILED', message: `音轨转码失败：${String(r.stderr || '').trim().split('\n').slice(-1)[0] || '未知错误'}` } }));
        return;
      }
      res.on('close', () => {
        try {
          if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      });
      await serveFileRange(req, res, tmpFile, { contentType: 'audio/mp4', cacheControl: 'no-store' });
    } catch (err) {
      if (tmpDir) {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: { code: 'FFMPEG_FAILED', message: `音轨转码失败：${err.message}` } }));
      } else if (!res.writableEnded) res.end();
    }
  };

  try {
    child = spawn(ffmpeg, [...baseArgs, 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  } catch (e) {
    if (e && (e.code === 'EPERM' || e.code === 'EACCES')) {
      // 受限环境：同步抛出 EPERM → 直接走临时文件转码
      ended = true;
      fallbackToFile();
      return;
    }
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: { code: 'FFMPEG_FAILED', message: `无法启动 ffmpeg：${e.message}` } }));
    return;
  }
  child.stderr.on('data', (d) => {
    if (err.length < 8192) err += d.toString('utf8');
  });
  child.stdout.on('data', (chunk) => {
    if (pendingFallback || ended) return;
    if (!headersSent) {
      headersSent = true;
      res.writeHead(200, headers);
    }
    if (!res.write(chunk)) child.stdout.pause();
  });
  res.on('drain', () => {
    if (child && child.stdout && !pendingFallback) child.stdout.resume();
  });
  child.on('error', (e) => {
    ended = true;
    if (!headersSent && (e.code === 'EPERM' || e.code === 'EACCES')) {
      // 匿名管道被禁止：退回临时文件方式
      fallbackToFile();
      return;
    }
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    if (!res.writableEnded) res.end(JSON.stringify({ ok: false, error: { code: 'FFMPEG_FAILED', message: `无法启动 ffmpeg：${e.message}` } }));
  });
  child.on('close', (code) => {
    ended = true;
    if (pendingFallback) return;
    if (!headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: { code: 'FFMPEG_FAILED', message: `音轨转码失败：${err.trim().split('\n').slice(-1)[0] || `退出码 ${code}`}` } }));
      return;
    }
    if (!res.writableEnded) res.end();
  });
  req.on('close', () => {
    destroyed = true;
    if (!ended && child) child.kill('SIGKILL');
  });
  res.on('close', () => {
    destroyed = true;
    if (!ended && child) child.kill('SIGKILL');
  });
}

module.exports = {
  contentTypeFor,
  parseRange,
  serveFileRange,
  extractEmbeddedSubtitle,
  readSidecarSubtitle,
  streamAudioTrack,
};
