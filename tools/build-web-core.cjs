#!/usr/bin/env node
'use strict';
/**
 * 把 Node 版内置解析器（src/lib/probe-script.js）和字幕转换模块打包成
 * 浏览器可直接加载的经典脚本 src/web/js/media-core.js（挂载 window.MediaCore）。
 *
 * 产物同时供：经典 Web 界面与 Electron 桌面壳（不依赖 ffprobe 的解析路径）。
 * 只在源码变化后重新运行：node tools/build-web-core.cjs
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const parserSrc = fs.readFileSync(path.join(ROOT, 'src/lib/probe-script.js'), 'utf8');
const subtitlesSrc = fs.readFileSync(path.join(ROOT, 'src/lib/subtitles.js'), 'utf8');

// ---- 1. 解析器：去掉 Node 依赖，改为注入的字节读取器 ---------------------------------
let parser = parserSrc;
const before = parser;
parser = parser.replace("const fs = require('node:fs');\nconst fsp = require('node:fs/promises');\n", '');
if (parser === before) throw new Error('未找到 probe-script.js 的 fs/fsp require 行（源码已变化？）');
// 浏览器的数据源 read() 返回 Uint8Array；Reader 负责包成 ByteBuffer，保证解析器内部一律拿到带读取方法的字节对象
const readerBefore = parser;
parser = parser.replace(/async read\(offset, length\) \{\s*const len = Math\.max\(0, Math\.min\(length, this\.size - offset\)\);\s*if \(len <= 0\) return Buffer\.alloc\(0\);\s*const buf = Buffer\.alloc\(len\);\s*const \{ bytesRead \} = await this\.fh\.read\(buf, 0, len, offset\);\s*return buf\.subarray\(0, bytesRead\);\s*\}/, `async read(offset, length) {
    const len = Math.max(0, Math.min(length, this.size - offset));
    if (len <= 0) return ByteBuffer.alloc(0);
    const raw = await this.fh.read(offset, len);
    return ByteBuffer.from(raw);
  }`);
if (parser === readerBefore) throw new Error('Reader.read 模板不匹配（probe-script.js 已变化）');
// 用注入的 ByteBuffer（实现 Buffer 的读取子集）替换 Node Buffer
parser = parser.replace(/\bBuffer\.alloc\(/g, 'ByteBuffer.alloc(').replace(/\bBuffer\.from\(/g, 'ByteBuffer.from(');
if (/\bBuffer\b/.test(parser.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''))) {
  throw new Error('probe-script.js 中仍存在未转换的 Buffer 引用');
}
// 入口函数改为接收 { name, size, read(offset,length)->Promise<Uint8Array> }
const entryStart = parser.indexOf('async function parseByScript(file) {');
if (entryStart < 0) throw new Error('未找到 parseByScript 函数');
const entryHead = `async function parseByScript(source) {
  // source: { name: string, size: number, read(offset, length) -> Promise<Uint8Array> }
  // 该文件为 tools/build-web-core.cjs 由 Node 版解析器自动生成的浏览器版本，请勿手工修改。
  if (!source || typeof source.read !== 'function') throw new Error('无效的字节数据源');
  try {
    const r = new Reader(source, source.size);
    const head = await r.read(0, 512);
    const nameLower = String(source.name || '').toLowerCase();
    const ext = nameLower.includes('.') ? nameLower.slice(nameLower.lastIndexOf('.')) : '';
    const sniffed = sniffType(head, ext);

    let result;
    switch (sniffed) {
      case 'flac': result = await parseFlac(r); break;
      case 'ogg': result = await parseOgg(r); break;
      case 'id3': result = await parseMp3(r); break;
      case 'riff': {
        const fmt = head.toString('latin1', 8, 12);
        if (fmt === 'WAVE') result = await parseWav(r);
        else if (fmt === 'AVI ') result = await parseAvi(r);
        else result = { kind: KIND_AUDIO, container: \`RIFF/\${fmt.trim()}\`, containerShort: fmt.trim(), tags: {}, tracks: [], subtitles: [], warnings: [\`不支持的 RIFF 子类型 \${fmt.trim()}\`] };
        break;
      }
      case 'mkv': result = await parseMkv(r); break;
      case 'mp4': result = await parseMp4(r); break;
      case 'flv': result = await parseFlv(r); break;
      case 'ts': result = await parseTs(r); break;
      case 'aac': result = await parseAac(r); break;
      case 'midi': result = { kind: KIND_AUDIO, container: 'MIDI', containerShort: 'MIDI', tags: {}, tracks: [], subtitles: [], warnings: ['MIDI 不包含可解析的音频采样参数'] }; break;
      default: break;
    }
    if (!result) {
      const byExt = { mp3: parseMp3, flac: parseFlac, ogg: parseOgg, opus: parseOgg, m4a: parseMp4, m4v: parseMp4, mp4: parseMp4, mov: parseMp4, mkv: parseMkv, webm: parseMkv, avi: parseAvi, flv: parseFlv, ts: parseTs, wav: parseWav, aac: parseAac, wma: parseAsf, wmv: parseAsf }[ext.replace('.', '')];
      result = byExt ? await byExt(r) : null;
    }
    if (result && (ext === '.mp3' || sniffed === 'id3')) {
      try {
        const tailStart = Math.max(0, source.size - 1024 * 1024);
        const tail = await r.read(tailStart, source.size - tailStart);
        const ape = parseApeTag(tail);
        if (ape) {
          for (const [k, v] of Object.entries(ape.tags)) {
            const key = k.toUpperCase();
            if (key === 'TITLE' && !result.tags.title) result.tags.title = v;
            else if (key === 'ARTIST' && !result.tags.artist) result.tags.artist = v;
            else if (key === 'ALBUM' && !result.tags.album) result.tags.album = v;
            else if (key === 'YEAR' && !result.tags.year) result.tags.year = parseInt(v, 10) || result.tags.year;
            else if (key === 'GENRE' && !result.tags.genre) result.tags.genre = v;
            else if (key === 'TRACK' && !result.tags.track) result.tags.track = v;
            else if (key === 'LYRICS' && !result.lyrics) result.lyrics = v;
            else result.extraTags = { ...(result.extraTags || {}), [k]: typeof v === 'string' ? v : '<binary>' };
          }
        }
      } catch { /* 可选标签 */ }
    }
    if (!result) {
      result = { kind: KIND_AUDIO, container: '未知', containerShort: '未知', tags: {}, tracks: [], subtitles: [], warnings: ['无法识别的容器格式（签名嗅探失败）'], unrecognized: true };
    }
    const noTracks = !result.tracks || result.tracks.length === 0;
    const noDuration = !(Number.isFinite(result.duration) && result.duration > 0);
    if (noTracks && noDuration && result.containerShort !== 'MIDI') {
      const detail = result.warnings && result.warnings.length ? \`（\${result.warnings[0]}）\` : '';
      throw Object.assign(new Error(\`无法解析该文件：未找到有效的音视频轨道\${detail}\`), { code: 'CORRUPT_MEDIA' });
    }
    result.engine = 'builtin-web';
    return result;
  } catch (err) {
    throw err;
  }
}
`;
// 截掉 Node 版 parseByScript 的函数体（从入口到 module.exports 之前）
const exportsIdx = parser.indexOf('module.exports = {');
if (exportsIdx < 0) throw new Error('未找到 module.exports');
parser = parser.slice(0, entryStart) + entryHead + '\n' + parser.slice(exportsIdx);
parser = parser.replace(/module\.exports = \{[^}]*\};?/, '');

// ---- 2. 浏览器版 ByteBuffer（实现解析器用到的 Buffer 子集） ---------------------------
const byteBuffer = `
/* ---------------------------------------------------------------------------
 * ByteBuffer：在浏览器中模拟 Node Buffer 的只读子集（解析器专用）
 * 基于 Uint8Array，支持 subarray、toString(base64/utf8/latin1/utf16le/hex) 与 readUInt/readBigUInt64 系列。
 */
class ByteBuffer extends Uint8Array {
  // 注意：子类构造器返回普通 Uint8Array 时 JS 会把它当作基类实例（丢失原型方法），
  // 因此所有创建路径都必须落在 ByteBuffer 自身，再通过 .set 填充。
  static alloc(size) {
    const out = new ByteBuffer(size);
    out.fill(0);
    return out;
  }
  static fromBytes(u8) {
    const src = u8 instanceof Uint8Array ? u8 : new Uint8Array(u8);
    const out = new ByteBuffer(src.length);
    out.set(src);
    return out;
  }
  static from(value, encoding) {
    if (typeof value === 'string') {
      if (encoding === 'base64') {
        const bin = atob(value.replace(/\\s+/g, ''));
        const out = new ByteBuffer(bin.length);
        for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
        return out;
      }
      if (encoding === 'hex') {
        const out = new ByteBuffer(value.length >> 1);
        for (let i = 0; i < out.length; i += 1) out[i] = parseInt(value.substr(i * 2, 2), 16);
        return out;
      }
      // 其他编码（latin1/utf8）在解析器中仅用于查找 ASCII 常量
      const s = String(value);
      const out = new ByteBuffer(s.length);
      for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i) & 0xff;
      return out;
    }
    if (value instanceof Uint8Array) return ByteBuffer.fromBytes(value);
    if (value instanceof ArrayBuffer) return ByteBuffer.fromBytes(new Uint8Array(value));
    if (Array.isArray(value)) return ByteBuffer.fromBytes(new Uint8Array(value));
    if (value && value.buffer instanceof ArrayBuffer) return ByteBuffer.fromBytes(new Uint8Array(value.buffer, value.byteOffset || 0, value.byteLength));
    return ByteBuffer.fromBytes(new Uint8Array(value));
  }
  subarray(start, end) {
    const s = start === undefined ? 0 : (start < 0 ? Math.max(this.length + start, 0) : Math.min(start, this.length));
    const e = end === undefined ? this.length : (end < 0 ? Math.max(this.length + end, 0) : Math.min(end, this.length));
    return new ByteBuffer(this.buffer, this.byteOffset + s, Math.max(0, e - s));
  }
  swap16() {
    for (let i = 0; i + 1 < this.length; i += 2) { const t = this[i]; this[i] = this[i + 1]; this[i + 1] = t; }
    return this;
  }
  toBase64() {
    let s = '';
    const chunk = 0x8000;
    for (let i = 0; i < this.length; i += chunk) s += String.fromCharCode.apply(null, this.subarray(i, i + chunk));
    return btoa(s);
  }
  toString(encoding, start, end) {
    const s = start === undefined ? 0 : Math.max(0, Math.min(start | 0, this.length));
    const e = end === undefined ? this.length : Math.max(s, Math.min(end | 0, this.length));
    const enc = String(encoding || 'utf8').toLowerCase();
    if (enc === 'latin1' || enc === 'binary' || enc === 'ascii') {
      let out = '';
      for (let i = s; i < e; i += 1) out += String.fromCharCode(this[i]);
      return out;
    }
    if (enc === 'hex') {
      let out = '';
      for (let i = s; i < e; i += 1) out += this[i].toString(16).padStart(2, '0');
      return out;
    }
    if (enc === 'utf16le' || enc === 'ucs2' || enc === 'ucs-2') return new TextDecoder('utf-16le').decode(this.subarray(s, e));
    if (enc === 'base64') return this.subarray(s, e).toBase64();
    return new TextDecoder('utf-8').decode(this.subarray(s, e));
  }
}
function __bbCheck(n, off, size, le) {
  if (typeof n !== 'number' || !Number.isInteger(n)) throw new RangeError('offset must be integer');
  if (off < 0 || off + size > n) throw new RangeError('Index out of range');
}
ByteBuffer.prototype.readUInt8 = function readUInt8(o) { __bbCheck(this.length, o, 1); return this[o]; };
ByteBuffer.prototype.readInt8 = function readInt8(o) { __bbCheck(this.length, o, 1); return (this[o] << 24) >> 24; };
ByteBuffer.prototype.readUInt16BE = function readUInt16BE(o) { __bbCheck(this.length, o, 2); return (this[o] << 8) | this[o + 1]; };
ByteBuffer.prototype.readUInt16LE = function readUInt16LE(o) { __bbCheck(this.length, o, 2); return this[o] | (this[o + 1] << 8); };
ByteBuffer.prototype.readInt16BE = function readInt16BE(o) { __bbCheck(this.length, o, 2); const v = (this[o] << 8) | this[o + 1]; return v & 0x8000 ? v - 0x10000 : v; };
ByteBuffer.prototype.readUInt32BE = function readUInt32BE(o) { __bbCheck(this.length, o, 4); return ((this[o] << 24) >>> 0) + (this[o + 1] << 16) + (this[o + 2] << 8) + this[o + 3]; };
ByteBuffer.prototype.readUInt32LE = function readUInt32LE(o) { __bbCheck(this.length, o, 4); return (this[o] | (this[o + 1] << 8) | (this[o + 2] << 16)) + ((this[o + 3] << 24) >>> 0); };
ByteBuffer.prototype.readInt32BE = function readInt32BE(o) { __bbCheck(this.length, o, 4); return (this[o] << 24) | (this[o + 1] << 16) | (this[o + 2] << 8) | this[o + 3]; };
ByteBuffer.prototype.readFloatBE = function readFloatBE(o) { __bbCheck(this.length, o, 4); return new DataView(this.buffer, this.byteOffset + o, 4).getFloat32(0, false); };
ByteBuffer.prototype.readDoubleBE = function readDoubleBE(o) { __bbCheck(this.length, o, 8); return new DataView(this.buffer, this.byteOffset + o, 8).getFloat64(0, false); };
ByteBuffer.prototype.readBigUInt64BE = function readBigUInt64BE(o) { __bbCheck(this.length, o, 8); return new DataView(this.buffer, this.byteOffset + o, 8).getBigUint64(0, false); };
ByteBuffer.prototype.readBigUInt64LE = function readBigUInt64LE(o) { __bbCheck(this.length, o, 8); return new DataView(this.buffer, this.byteOffset + o, 8).getBigUint64(0, true); };
// 与 Node Buffer 一致：indexOf/lastIndexOf 支持字符串（按 latin1 字节）与字节序列两种查找
ByteBuffer.prototype.indexOf = function indexOf(search, from) {
  let needle;
  if (typeof search === 'number') return Uint8Array.prototype.indexOf.call(this, search & 0xff, Math.max(0, from | 0));
  if (typeof search === 'string') needle = ByteBuffer.from(search, 'latin1');
  else if (search instanceof Uint8Array) needle = search;
  else needle = ByteBuffer.from(search);
  if (needle.length === 0) return Math.min(Math.max(from | 0, 0), this.length);
  const start = Math.max(0, from | 0);
  outer: for (let i = start; i <= this.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) if (this[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
};
ByteBuffer.prototype.lastIndexOf = function lastIndexOf(search, from) {
  let needle;
  if (typeof search === 'string') needle = ByteBuffer.from(search, 'latin1');
  else if (search instanceof Uint8Array) needle = search;
  else needle = ByteBuffer.from(search);
  let start = from === undefined ? this.length - needle.length : Math.min(from | 0, this.length - needle.length);
  outer: for (let i = start; i >= 0; i -= 1) {
    for (let j = 0; j < needle.length; j += 1) if (this[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
};
ByteBuffer.prototype.equals = function equals(other) {
  if (!other || other.length !== this.length) return false;
  for (let i = 0; i < this.length; i += 1) if (this[i] !== other[i]) return false;
  return true;
};
ByteBuffer.prototype.includes = function includes(search, from) {
  return this.indexOf(search, from) !== -1;
};
ByteBuffer.prototype.readUIntBE = function readUIntBE(o, len) {
  __bbCheck(this.length, o, len);
  if (len < 1 || len > 6) throw new RangeError('byteLength out of range');
  let v = 0;
  for (let i = 0; i < len; i += 1) v = v * 256 + this[o + i];
  return v;
};
`;

// ---- 3. 字幕模块（与 Node 版同一套转换逻辑） ------------------------------------------
let subs = subtitlesSrc;
subs = subs.replace("const fs = require('node:fs');\nconst path = require('node:path');\n", '');
const subsStart = subs.indexOf('function safeReadText(file) {');
const subsEnd = subs.indexOf('function listSiblingFiles(file) {');
if (subsStart < 0 || subsEnd < 0) throw new Error('字幕模块结构已变化，无法生成浏览器版本');
// 浏览器版只保留 parseLrc / srtToVtt / assToVtt / vttNormalize / toWebVTT(text, ext)
let lrcAndConvert = subs.slice(subsStart, subsEnd);
// 去掉依赖 fs 的 safeReadText
lrcAndConvert = lrcAndConvert.slice(lrcAndConvert.indexOf('function srtToVtt(text) {'));
const subsTailStart = subs.indexOf('function srtToVtt(text) {');
const subsTailEnd = subs.indexOf('function parseLrc(text) {');
let tail = subs.slice(subsTailStart, subsTailEnd);
const parseLrcStart = subs.indexOf('function parseLrc(text) {');
const parseLrcEnd = subs.indexOf('function readLrcFile(file) {');
const lrcFn = subs.slice(parseLrcStart, parseLrcEnd);
const subsOut = `
/* 由 src/lib/subtitles.js 生成的浏览器版本（去除了 fs 相关函数） */
${tail}
${lrcFn}
function toWebVTTText(text, ext) {
  const e = String(ext || '').toLowerCase();
  if (e === '.vtt' || e === 'vtt') return vttNormalize(text);
  if (e === '.ass' || e === '.ssa' || e === 'ass' || e === 'ssa') return assToVtt(text);
  return srtToVtt(text);
}
`;

// ---- 4. 组装浏览器核心 ----------------------------------------------------------------
const parserBody = parser.replace("'use strict';", '');
const out = `/* eslint-disable */
/* MediaScope 浏览器离线核心 —— 自动生成文件，请修改 Node 源（src/lib/probe-script.js、src/lib/subtitles.js）后重新运行 node tools/build-web-core.cjs */
(function (global) {
'use strict';
${byteBuffer}
${parserBody}
${subsOut}
global.MediaCore = {
  VERSION: ${JSON.stringify(require(path.join(ROOT, 'package.json')).version)},
  ByteBuffer,
  parseByScript,
  parseLrc,
  srtToVtt,
  assToVtt,
  vttNormalize,
  toWebVTTText,
  parseId3v2,
  parseMp3,
  parseFlac,
  parseMp4,
  parseMkv,
  parseWav,
  parseOgg,
  parseAvi,
  parseFlv,
  parseAsf,
  parseTs,
  READER_CLASS: typeof Reader !== 'undefined' ? Reader : null,
};
})(typeof window !== 'undefined' ? window : globalThis);
`;
const outFile = path.join(ROOT, 'src/web/js/media-core.js');
fs.writeFileSync(outFile, out, 'utf8');
process.stdout.write(`已生成 ${path.relative(ROOT, outFile)}（${(out.length / 1024).toFixed(1)} KB）\n`);
void lrcAndConvert;
