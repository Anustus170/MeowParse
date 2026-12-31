'use strict';
/**
 * ffprobe 适配层
 * ---------------------------------------------------------------------------
 * 以子进程方式调用 `ffprobe -print_format json -show_format -show_streams -show_chapters`，
 * 输出流式收集（stderr 丢弃、stdout 限长），绝不把媒体文件读进内存。
 * 结果被规范成与 probe-script 完全一致的结构，UI 与导出逻辑无需区分来源。
 */
const path = require('node:path');
const { listSiblingFiles } = require('./subtitles');
const { spawnCapture } = require('./spawn');

const FORMAT_TAG_MAP = {
  title: 'title',
  artist: 'artist',
  album: 'album',
  album_artist: 'album_artist',
  albumartist: 'album_artist',
  date: 'year',
  year: 'year',
  genre: 'genre',
  track: 'track',
  tracknumber: 'track',
  comment: 'comment',
  description: 'comment',
  composer: 'composer',
  lyrics: 'lyrics',
  unsyncedlyrics: 'lyrics',
  encoder: 'encoder',
  publisher: 'publisher',
  copyright: 'copyright',
  bpm: 'bpm',
};

const LANG_NAMES = {
  eng: '英语', en: '英语', chi: '中文', zho: '中文', zh: '中文', cmn: '中文', jpn: '日语', ja: '日语',
  kor: '韩语', ko: '韩语', fra: '法语', fre: '法语', fr: '法语', deu: '德语', ger: '德语', de: '德语',
  spa: '西班牙语', es: '西班牙语', rus: '俄语', ru: '俄语', ita: '意大利语', it: '意大利语',
  por: '葡萄牙语', pt: '葡萄牙语', ara: '阿拉伯语', tha: '泰语', vie: '越南语', may: '马来语',
  ind: '印尼语', tur: '土耳其语', pol: '波兰语', nld: '荷兰语', swe: '瑞典语', und: '未标注',
};

function langName(code) {
  if (!code || code === 'und') return null;
  return LANG_NAMES[String(code).toLowerCase()] || String(code);
}

function runProbe(bin, args, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const cap = spawnCapture(bin, args, {});
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        cap.kill();
        reject(new Error('ffprobe 超时'));
      }
    }, timeoutMs);
    cap.promise.then((r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const { code, stdout, stderr } = r;
      if (code !== 0) {
        reject(new Error(`ffprobe 退出码 ${code}${stderr ? `：${stderr.trim().split('\n').slice(-2).join(' ')}` : ''}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error('ffprobe 输出不是合法 JSON'));
      }
    }).catch((err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`无法启动 ffprobe：${err.message}`));
    });
  });
}

function parseFraction(str) {
  if (!str || typeof str !== 'string') return null;
  const [a, b] = str.split('/').map(Number);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return null;
  return a / b;
}

function rotateOf(stream) {
  if (stream.tags && stream.tags.rotate != null) {
    const n = Number(stream.tags.rotate);
    if (Number.isFinite(n)) return n;
  }
  const side = (stream.side_data_list || []).find((s) => s.rotation != null);
  return side ? Number(side.rotation) : 0;
}

/**
 * ffprobe JSON → 内部统一结构
 * @param {object} json
 * @param {string} file 绝对路径（用于查找外挂字幕）
 */
function normalizeProbe(json, file) {
  const streams = json.streams || [];
  const format = json.format || {};
  const tracks = [];
  let audioIdx = 0;
  let videoIdx = 0;
  let subIdx = 0;
  let coverStream = null;

  for (const s of streams) {
    const disposition = s.disposition || {};
    if (s.codec_type === 'video' && (disposition.attached_pic === 1 || (s.tags && s.tags.filename && /cover|poster/i.test(s.tags.filename)))) {
      if (!coverStream) coverStream = s;
      continue;
    }
    const lang = s.tags && (s.tags.language || s.tags.LANGUAGE);
    const common = {
      language: lang && lang !== 'und' ? lang : '',
      languageName: langName(lang),
      default: Boolean(disposition.default),
      title: s.tags && (s.tags.title || s.tags.handler_name) ? s.tags.title || s.tags.handler_name : null,
      bitrate: s.bit_rate ? Number(s.bit_rate) : null,
      duration: s.duration ? Number(s.duration) : null,
      codecTag: s.codec_tag_string || null,
    };
    if (s.codec_type === 'video') {
      tracks.push({
        index: videoIdx,
        type: 'video',
        streamIndex: s.index,
        codec: s.codec_name || 'unknown',
        codecLong: s.codec_long_name || s.codec_name,
        profile: s.profile || null,
        width: s.width || null,
        height: s.height || null,
        fps: parseFraction(s.avg_frame_rate) || parseFraction(s.r_frame_rate) || null,
        pixFmt: s.pix_fmt || null,
        colorSpace: s.color_space || null,
        colorRange: s.color_range || null,
        rotation: rotateOf(s),
        level: s.level != null ? s.level : null,
        ...common,
      });
      videoIdx += 1;
    } else if (s.codec_type === 'audio') {
      tracks.push({
        index: audioIdx,
        type: 'audio',
        streamIndex: s.index,
        codec: s.codec_name || 'unknown',
        codecLong: s.codec_long_name || s.codec_name,
        profile: s.profile || null,
        channels: s.channels || null,
        channelLayout: s.channel_layout || null,
        sampleRate: s.sample_rate ? Number(s.sample_rate) : null,
        bitsPerSample: s.bits_per_sample || s.bits_per_raw_sample ? Number(s.bits_per_sample || s.bits_per_raw_sample) : null,
        ...common,
      });
      audioIdx += 1;
    } else if (s.codec_type === 'subtitle' || s.codec_type === 'data') {
      tracks.push({
        index: subIdx,
        type: 'subtitle',
        streamIndex: s.index,
        codec: s.codec_name || 'unknown',
        codecLong: s.codec_long_name || s.codec_name,
        ...common,
      });
      subIdx += 1;
    }
  }

  const video = tracks.find((t) => t.type === 'video') || null;
  const audio = tracks.find((t) => t.type === 'audio') || null;
  const subtitleTracks = tracks.filter((t) => t.type === 'subtitle');

  const tags = {};
  const extra = {};
  for (const [k, v] of Object.entries(format.tags || {})) {
    const key = k.toLowerCase();
    const mapped = FORMAT_TAG_MAP[key];
    if (mapped) {
      if (mapped === 'year') {
        const n = parseInt(String(v).slice(0, 4), 10);
        if (!Number.isNaN(n)) tags.year = n;
      } else if (!tags[mapped]) {
        tags[mapped] = String(v);
      }
    } else {
      extra[k] = String(v);
    }
  }

  const siblings = listSiblingFiles(file);
  const containerTags = { ...extra, filename: format.filename ? path.basename(format.filename) : null };

  const result = {
    engine: 'ffprobe',
    kind: video ? 'video' : 'audio',
    container: format.format_long_name || format.format_name || null,
    containerShort: (format.format_name || '').split(',')[0],
    duration: format.duration ? Number(format.duration) : audio && audio.duration ? audio.duration : video && video.duration ? video.duration : null,
    bitrate: format.bit_rate ? Number(format.bit_rate) : null,
    video,
    audio,
    tags,
    tracks,
    subtitles: subtitleTracks.map((t) => ({
      type: 'embedded',
      index: t.index,
      streamIndex: t.streamIndex,
      codec: t.codec,
      language: t.language,
      languageName: t.languageName,
      title: t.title,
    })),
    chapters: (json.chapters || []).map((c) => ({
      title: (c.tags && c.tags.title) || '',
      start: Number(c.start_time) || 0,
      end: Number(c.end_time) || 0,
    })),
    cover: null,
    coverStreamIndex: coverStream ? coverStream.index : null,
    lyrics: tags.lyrics || null,
    extraTags: containerTags,
    warnings: [],
    siblingSubtitles: siblings.subs.map((s) => ({ file: s.file, ext: s.ext, langTag: s.langTag })),
  };
  delete result.tags.lyrics;
  return result;
}

async function probeFile(bin, file) {
  const args = [
    '-v', 'error',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    '-show_chapters',
    file,
  ];
  const json = await runProbe(bin, args);
  if (!json || (!json.format && !json.streams)) {
    throw new Error('ffprobe 未返回任何信息');
  }
  return normalizeProbe(json, file);
}

module.exports = { probeFile, normalizeProbe, runProbe, langName, parseFraction };
