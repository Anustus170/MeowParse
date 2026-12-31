'use strict';
/**
 * 外挂字幕 / 歌词 文件的查找与解析
 * ---------------------------------------------------------------------------
 * 外挂字幕：与媒体同目录、同主名的 .srt / .ass / .ssa / .vtt。
 * 同名歌词：与媒体同目录、同主名的 .lrc（含 .LRC 大小写、以及 `name.chi.lrc` 这种多语言写法）。
 *
 * `.srt → WebVTT` 与 `.ass → WebVTT` 都是纯文本转换，不需要 ffmpeg，
 * 因此即使在「无 ffmpeg 降级模式」下外挂字幕也可以正常使用。
 */
const fs = require('node:fs');
const path = require('node:path');

const SUB_EXTS = ['.srt', '.vtt', '.ass', '.ssa'];
const LRC_EXT = '.lrc';

function safeReadText(file) {
  const buf = fs.readFileSync(file);
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return Buffer.from(buf.subarray(2)).swap16().toString('utf16le');
  }
  const utf8 = buf.toString('utf8');
  // 若出现大量替换字符，回退到 GBK/latin1 保证中文不变成“�”
  if ((utf8.match(/\uFFFD/g) || []).length > 3) {
    try {
      return new TextDecoder('gbk').decode(buf);
    } catch {
      return buf.toString('latin1');
    }
  }
  return utf8;
}

function listSiblingFiles(file) {
  const dir = path.dirname(file);
  const base = path.basename(file, path.extname(file));
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return { subs: [], lrcs: [] };
  }
  const prefix = base.toLowerCase();
  const subs = [];
  const lrcs = [];
  for (const e of entries) {
    if (!e.isFile()) continue;
    const nameLower = e.name.toLowerCase();
    const ext = path.extname(nameLower);
    if (ext === LRC_EXT) {
      // 接受 `base.lrc` 与 `base.xxx.lrc`
      const stem = nameLower.slice(0, -ext.length);
      if (stem === prefix || stem.startsWith(`${prefix}.`)) {
        lrcs.push(path.join(dir, e.name));
      }
      continue;
    }
    if (SUB_EXTS.includes(ext)) {
      const stem = nameLower.slice(0, -ext.length);
      if (stem === prefix || stem.startsWith(`${prefix}.`)) {
        subs.push({ file: path.join(dir, e.name), ext, langTag: stem === prefix ? '' : stem.slice(prefix.length + 1) });
      }
    }
  }
  subs.sort((a, b) => a.file.localeCompare(b.file));
  lrcs.sort((a, b) => a.localeCompare(b));
  return { subs, lrcs };
}

function srtToVtt(text) {
  const src = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const body = src
    .split('\n')
    .map((line) => {
      if (/^\d+$/.test(line.trim())) return line; // cue 序号保留
      return line.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{1,3})/g, '$1.$2');
    })
    .join('\n');
  return `WEBVTT\n\n${body}\n`;
}

function assTimeToVtt(t) {
  // 0:00:01.20 → 00:00:01.200
  const m = t.trim().match(/^(\d+):(\d{2}):(\d{2})[.:](\d{1,3})$/);
  if (!m) return '00:00:00.000';
  const h = m[1].padStart(2, '0');
  const ms = m[4].padEnd(3, '0');
  return `${h}:${m[2]}:${m[3]}.${ms}`;
}

function assToVtt(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out = ['WEBVTT', ''];
  let sawEvents = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^\[events\]/i.test(line)) {
      sawEvents = true;
      continue;
    }
    if (!sawEvents || !/^dialogue\s*:/i.test(line)) continue;
    const payload = line.slice(line.indexOf(':') + 1);
    const parts = payload.split(',');
    if (parts.length < 10) continue;
    const start = assTimeToVtt(parts[1]);
    const end = assTimeToVtt(parts[2]);
    const textPart = parts.slice(9).join(',');
    const clean = textPart
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\N/gi, '\n')
      .replace(/\\h/gi, ' ')
      .replace(/<[^>]+>/g, '')
      .trim();
    if (!clean) continue;
    out.push(`${start} --> ${end}`, clean, '');
  }
  return `${out.join('\n')}\n`;
}

function vttNormalize(text) {
  const t = text.replace(/\r\n/g, '\n');
  if (/^\uFEFF?WEBVTT/.test(t.trimStart())) return t.startsWith('WEBVTT') ? t : t.replace(/^\uFEFF/, '');
  return `WEBVTT\n\n${srtToVtt(t).slice('WEBVTT\n\n'.length)}`;
}

function toWebVTT(file) {
  const text = safeReadText(file);
  const ext = path.extname(file).toLowerCase();
  if (ext === '.vtt') return vttNormalize(text);
  if (ext === '.ass' || ext === '.ssa') return assToVtt(text);
  return srtToVtt(text);
}

function parseLrc(text) {
  const out = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const timeRe = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;
  const meta = {};
  for (const line of lines) {
    const tag = line.match(/^\[(ti|ar|al|by|offset|length|re|ve):(.*)\]$/i);
    if (tag) {
      meta[tag[1].toLowerCase()] = tag[2].trim();
      continue;
    }
    timeRe.lastIndex = 0;
    const stamps = [];
    let m;
    while ((m = timeRe.exec(line))) {
      const min = parseInt(m[1], 10);
      const sec = parseFloat(m[2].replace(':', '.'));
      stamps.push(+(min * 60 + sec).toFixed(3));
    }
    if (!stamps.length) continue;
    const content = line.replace(timeRe, '').replace(/<[^>]+>/g, '').trim();
    const offset = Number(meta.offset || 0) / 1000;
    for (const t of stamps) {
      out.push({ time: Math.max(0, +(t - offset).toFixed(3)), text: content });
    }
  }
  out.sort((a, b) => a.time - b.time);
  return { lines: out, meta };
}

function readLrcFile(file) {
  try {
    const text = safeReadText(file);
    const parsed = parseLrc(text);
    return { file, ...parsed };
  } catch {
    return null;
  }
}

module.exports = {
  SUB_EXTS,
  LRC_EXT,
  listSiblingFiles,
  parseLrc,
  readLrcFile,
  safeReadText,
  srtToVtt,
  assToVtt,
  toWebVTT,
};
