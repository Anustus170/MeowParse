/* eslint-disable */
/* MediaScope 浏览器离线核心 —— 自动生成文件，请修改 Node 源（src/lib/probe-script.js、src/lib/subtitles.js）后重新运行 node tools/build-web-core.cjs */
(function (global) {
'use strict';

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
        const bin = atob(value.replace(/\s+/g, ''));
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


/**
 * 降级解析器（无 ffprobe 时使用）
 * ---------------------------------------------------------------------------
 * 纯 JS 按容器格式逐字节解析头部，只读取必要区块（MP3 仅读开头与标签区、
 * FLAC 跳转 STREAMINFO、MP4 只遍历 moov、MKV 按 EBML 层级跳过 Cluster），
 * 因此上 GB 的文件也不会被读进内存。
 *
 * 支持：MP3 / FLAC / WAV / OGG(Vorbis,Opus) / MP4-M4V-MOV-M4A / MKV-WEBM /
 *       AVI / FLV / ASF-WMV / WMA / TS / M2TS / ADTS-AAC
 * 标签：ID3v2(含 TXXX/APIC)、ID3v1、Vorbis Comment、FLAC PICTURE、
 *       MP4 atoms(ilst)、APE v2、MKV Segment Info/Tags/Chapters
 */

const KIND_AUDIO = 'audio';
const KIND_VIDEO = 'video';

class Reader {
  constructor(fh, size) {
    this.fh = fh;
    this.size = size;
  }

  async read(offset, length) {
    const len = Math.max(0, Math.min(length, this.size - offset));
    if (len <= 0) return ByteBuffer.alloc(0);
    const raw = await this.fh.read(offset, len);
    return ByteBuffer.from(raw);
  }
}

function readSync(fd, offset, length) {
  const buf = ByteBuffer.alloc(length);
  const n = fs.readSync(fd, buf, 0, length, offset);
  return buf.subarray(0, n);
}

// ---------------------------------------------------------------------------
// 四字节标识工具
// ---------------------------------------------------------------------------
function asciiOf(buf) {
  let s = '';
  for (const b of buf) s += b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.';
  return s;
}

// ---------------------------------------------------------------------------
// 通用文本解码（UTF-8 优先，非法时回退 GBK / latin1）
// ---------------------------------------------------------------------------
function decodeText(buf, encoding = 'utf-8') {
  if (!buf || !buf.length) return '';
  let enc = encoding;
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    buf = buf.subarray(3);
    enc = 'utf-8';
  } else if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  } else if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return ByteBuffer.from(buf.subarray(2)).swap16().toString('utf16le');
  }
  let text;
  try {
    text = new TextDecoder(enc).decode(buf);
  } catch {
    text = buf.toString('utf8');
  }
  if ((text.match(/\uFFFD/g) || []).length > 2) {
    try {
      return new TextDecoder('gbk').decode(buf);
    } catch {
      return buf.toString('latin1');
    }
  }
  return text;
}

// ---------------------------------------------------------------------------
// ID3v2
// ---------------------------------------------------------------------------
const ID3_FRAME_MAP = {
  TIT2: 'title',
  TPE1: 'artist',
  TPE2: 'album_artist',
  TALB: 'album',
  TYER: 'year',
  TDRC: 'year',
  TCON: 'genre',
  TRCK: 'track',
  COMM: 'comment',
  TCOM: 'composer',
  TIT1: 'grouping',
  TPE3: 'conductor',
  TPUB: 'publisher',
  TSSE: 'encoder',
  TIT3: 'subtitle',
  TPE4: 'remixer',
  TCMP: 'compilation',
  MVNM: 'title', // iTunes 的「作品名/影视名」
  TXXX: 'custom',
  USLT: 'lyrics',
  APIC: 'cover',
  WXXX: 'url',
};

/**
 * 按 ID3 文本编码字节解码：0=ISO-8859-1（中文文件常实际为 GBK），1=UTF-16 带 BOM，
 * 2=UTF-16BE，3=UTF-8。对 enc=0 做 UTF-8 → GBK → Latin-1 的启发式探测。
 */
function decodeId3Text(bytes, enc) {
  if (!bytes || !bytes.length) return '';
  if (enc === 1) return decodeText(bytes, 'utf-16le');
  if (enc === 2) return decodeText(bytes, 'utf-16be');
  if (enc === 3) return decodeText(bytes, 'utf-8');
  if (bytes.every((b) => b < 0x80)) return bytes.toString('latin1');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    /* 不是合法 UTF-8 */
  }
  try {
    return new TextDecoder('gbk', { fatal: true }).decode(bytes);
  } catch {
    /* 不是合法 GBK */
  }
  return bytes.toString('latin1');
}

function trimNul(s) {
  return String(s == null ? '' : s).replace(/^\u0000+/, '').replace(/\u0000+$/, '').trim();
}

function parseId3v2(buf) {
  const result = { tags: {}, cover: null, lyrics: null, version: 0 };
  if (buf.length < 10 || buf.toString('latin1', 0, 3) !== 'ID3') return result;
  const major = buf[3];
  result.version = major;
  const flags = buf[5];
  const tagSize = (buf[6] << 21) | (buf[7] << 14) | (buf[8] << 7) | buf[9];
  const end = Math.min(10 + tagSize, buf.length);
  let pos = 10;
  if (flags & 0x40) {
    // 扩展头
    if (major === 4) {
      const extSize = (buf[pos] << 21) | (buf[pos + 1] << 14) | (buf[pos + 2] << 7) | buf[pos + 3];
      pos += extSize;
    } else {
      const extSize = buf.readUInt32BE(pos) + 4;
      pos += Math.max(extSize, 4);
    }
  }
  const idLen = major === 2 ? 3 : 4;
  const hdrLen = major === 2 ? 6 : 10;

  while (pos + hdrLen <= end) {
    const id = buf.toString('latin1', pos, pos + idLen);
    if (!/^[A-Z0-9]{3,4}$/.test(id)) break;
    let size;
    if (major === 2) {
      size = (buf[pos + 3] << 16) | (buf[pos + 4] << 8) | buf[pos + 5];
    } else if (major === 4) {
      size = (buf[pos + 4] << 21) | (buf[pos + 5] << 14) | (buf[pos + 6] << 7) | buf[pos + 7];
    } else {
      size = buf.readUInt32BE(pos + 4);
    }
    const dataStart = pos + hdrLen;
    const dataEnd = Math.min(dataStart + size, end);
    const data = buf.subarray(dataStart, dataEnd);
    const key = ID3_FRAME_MAP[id];
    if (key && data.length) {
      try {
        if (key === 'cover') {
          if (!result.cover && data.length > 4) {
            const enc = data[0];
            const mimeEnd = data.indexOf(0, 1);
            const mime = data.toString('latin1', 1, mimeEnd > 0 ? mimeEnd : 12);
            let p = mimeEnd + 1;
            // 跳过 picture type 与 description
            p += 1;
            if (enc === 1 || enc === 2) {
              while (p + 1 < data.length && !(data[p] === 0 && data[p + 1] === 0)) p += 2;
              p += 2;
            } else {
              while (p < data.length && data[p] !== 0) p += 1;
              p += 1;
            }
            result.cover = {
              mime: mime && mime.startsWith('image') ? mime : 'image/jpeg',
              data: data.subarray(p),
            };
          }
        } else if (key === 'lyrics') {
          const enc = data[0];
          // USLT：encoding(1) + language(3) + 内容描述（按编码以 NUL 结尾） + 歌词正文
          const rest = data.subarray(4);
          let p = 0;
          if (enc === 1 || enc === 2) {
            while (p + 1 < rest.length && !(rest[p] === 0 && rest[p + 1] === 0)) p += 2;
            p = Math.min(rest.length, p + 2);
          } else {
            const z = rest.indexOf(0);
            p = z >= 0 ? z + 1 : 0;
          }
          const txt = trimNul(decodeId3Text(rest.subarray(p), enc));
          if (!result.lyrics && txt) result.lyrics = txt;
        } else if (key === 'custom') {
          // TXXX：encoding + description\0 + value
          const enc = data[0];
          const rest = data.subarray(1);
          const sep = enc === 1 || enc === 2 ? findUtf16DoubleZero(rest) : rest.indexOf(0);
          if (sep >= 0) {
            const name = trimNul(decodeId3Text(rest.subarray(0, sep), enc));
            const value = trimNul(decodeId3Text(rest.subarray(sep + (enc === 1 || enc === 2 ? 2 : 1)), enc));
            const upper = name.toUpperCase();
            if (['USLT', 'LYRICS', 'UNSYNCEDLYRICS', 'UNSYNCED LYRICS', 'SYNCEDLYRICS'].includes(upper)) {
              // 部分封装器（如 ffmpeg）把歌词写入名为 USLT/LYRICS 的 TXXX 帧
              if (!result.lyrics && value) result.lyrics = value;
            } else if (name && value && !result.tags[name]) {
              result.tags[name] = value;
            }
          }
        } else if (key === 'comment') {
          const enc = data[0];
          const rest = data.subarray(4);
          const sep = enc === 1 || enc === 2 ? findUtf16DoubleZero(rest) : rest.indexOf(0);
          const value = trimNul(decodeId3Text(sep >= 0 ? rest.subarray(sep + (enc === 1 || enc === 2 ? 2 : 1)) : rest, enc));
          if (!result.tags.comment && value) result.tags.comment = value;
        } else if (key === 'year') {
          const v = decodeId3Text(data.subarray(1), data[0]);
          const y = parseInt(v, 10);
          if (!Number.isNaN(y)) result.tags.year = y;
        } else if (key === 'url') {
          /* WXXX 暂不展示 */
        } else if (!result.tags[key]) {
          const v = trimNul(decodeId3Text(data.subarray(1), data[0]));
          if (v) result.tags[key] = v;
        }
      } catch {
        /* 损坏帧忽略，继续后续帧 */
      }
    }
    pos = dataEnd;
  }
  return result;
}

function findUtf16DoubleZero(buf) {
  for (let i = 0; i + 1 < buf.length; i += 2) {
    if (buf[i] === 0 && buf[i + 1] === 0) return i;
  }
  return -1;
}

function parseId3v1(buf) {
  const tags = {};
  if (buf.length < 128 || buf.toString('latin1', 0, 3) !== 'TAG') return tags;
  const str = (from, len) => decodeText(buf.subarray(from, from + len), 'latin1').replace(/\0.*$/, '').trim();
  tags.title = str(3, 30);
  tags.artist = str(33, 30);
  tags.album = str(63, 30);
  tags.year = parseInt(str(93, 4), 10) || undefined;
  tags.comment = str(97, 28);
  const track = buf[125] === 0 ? buf[126] : 0;
  if (track) tags.track = String(track);
  tags.genre = ID3V1_GENRES[buf[127]] || undefined;
  for (const k of Object.keys(tags)) if (!tags[k]) delete tags[k];
  return tags;
}

const ID3V1_GENRES = [
  'Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop', 'Jazz', 'Metal',
  'New Age', 'Oldies', 'Other', 'Pop', 'R&B', 'Rap', 'Reggae', 'Rock', 'Techno', 'Industrial',
  'Alternative', 'Ska', 'Death Metal', 'Pranks', 'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop', 'Vocal',
  'Jazz+Funk', 'Fusion', 'Trance', 'Classical', 'Instrumental', 'Acid', 'House', 'Game', 'Sound Clip',
  'Gospel', 'Noise', 'Alternative Rock', 'Bass', 'Soul', 'Punk', 'Space', 'Meditative', 'Instrumental Pop',
  'Instrumental Rock', 'Ethnic', 'Gothic', 'Darkwave', 'Techno-Industrial', 'Electronic', 'Pop-Folk',
  'Eurodance', 'Dream', 'Southern Rock', 'Comedy', 'Cult', 'Gangsta', 'Top 40', 'Christian Rap', 'Pop/Funk',
  'Jungle', 'Native American', 'Cabaret', 'New Wave', 'Psychadelic', 'Rave', 'Showtunes', 'Trailer', 'Lo-Fi',
  'Tribal', 'Acid Punk', 'Acid Jazz', 'Polka', 'Retro', 'Musical', 'Rock & Roll', 'Hard Rock',
];

// ---------------------------------------------------------------------------
// MP3
// ---------------------------------------------------------------------------
const MP3_BITRATES = {
  1: {
    1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
    2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
    3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  },
  2: {
    1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
    2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
    3: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  },
};
const MP3_RATES = {
  1: [44100, 48000, 32000],
  2: [22050, 24000, 16000],
  2.5: [11025, 12000, 8000],
};

function parseMp3FrameHeader(buf, offset) {
  if (offset + 4 > buf.length) return null;
  if (buf[offset] !== 0xff || (buf[offset + 1] & 0xe0) !== 0xe0) return null;
  const verBits = (buf[offset + 1] >> 3) & 0x03;
  const layerBits = (buf[offset + 1] >> 1) & 0x03;
  const bitrateIdx = (buf[offset + 2] >> 4) & 0x0f;
  const rateIdx = (buf[offset + 2] >> 2) & 0x03;
  const padding = (buf[offset + 2] >> 1) & 0x01;
  const channelMode = (buf[offset + 3] >> 6) & 0x03;
  if (verBits === 1 || layerBits === 0 || bitrateIdx === 0 || bitrateIdx === 15 || rateIdx === 3) return null;
  const version = verBits === 3 ? 1 : verBits === 2 ? 2 : 2.5;
  const layer = 4 - layerBits;
  const tableVer = version === 1 ? 1 : 2;
  const bitrate = (MP3_BITRATES[tableVer][layer] || [])[bitrateIdx] || 0;
  const sampleRate = (MP3_RATES[version] || [])[rateIdx] || 0;
  if (!bitrate || !sampleRate) return null;
  let frameLen;
  if (layer === 1) frameLen = Math.floor((12 * bitrate * 1000) / sampleRate + padding) * 4;
  else if (layer === 3 && version !== 1) frameLen = Math.floor((72 * bitrate * 1000) / sampleRate) + padding;
  else frameLen = Math.floor((144 * bitrate * 1000) / sampleRate) + padding;
  if (frameLen < 24 || frameLen > 8000) return null;
  return {
    version,
    layer,
    bitrate,
    sampleRate,
    frameLen,
    channelMode, // 3 = 单声道
    channels: channelMode === 3 ? 1 : 2,
    samplesPerFrame: layer === 1 ? 384 : layer === 3 && version !== 1 ? 576 : 1152,
  };
}

function parseXingOrVbri(buf, offset, first) {
  // offset 指向 frame 数据起始（header 之后 4 字节后的 side info 后）
  const sideInfoLen = first.version === 1 ? (first.channels === 1 ? 17 : 32) : first.channels === 1 ? 9 : 17;
  const p = offset + 4 + sideInfoLen;
  if (p + 12 > buf.length) return null;
  const id = buf.toString('latin1', p, p + 4);
  if (id === 'Xing' || id === 'Info') {
    const flags = buf.readUInt32BE(p + 4);
    let frames = 0;
    let bytes = 0;
    let q = p + 8;
    if (flags & 1) {
      frames = buf.readUInt32BE(q);
      q += 4;
    }
    if (flags & 2) {
      bytes = buf.readUInt32BE(q);
      q += 4;
    }
    return { frames, bytes, encoder: id };
  }
  if (id === 'VBRI') {
    const bytes = buf.readUInt32BE(p + 10);
    const frames = buf.readUInt32BE(p + 14);
    return { frames, bytes, encoder: 'VBRI' };
  }
  return null;
}

async function parseMp3(r) {
  const head = await r.read(0, 10);
  let pos = 0;
  let id3 = { tags: {}, cover: null, lyrics: null };
  if (head.length >= 10 && head.toString('latin1', 0, 3) === 'ID3') {
    const tagSize = (head[6] << 21) | (head[7] << 14) | (head[8] << 7) | head[9];
    const tagBuf = await r.read(0, Math.min(tagSize + 10, 8 * 1024 * 1024));
    id3 = parseId3v2(tagBuf);
    pos = tagSize + 10;
    if (head[5] & 0x10) pos += 10; // footer
  }

  const result = {
    kind: KIND_AUDIO,
    container: 'MPEG Audio',
    containerShort: 'MP3',
    duration: null,
    bitrate: null,
    video: null,
    audio: null,
    tags: { ...id3.tags },
    tracks: [],
    subtitles: [],
    cover: id3.cover,
    lyrics: id3.lyrics,
    warnings: [],
  };

  // 在同名标签区之后寻找第一帧（跳过一些非零填充）
  let scan = await r.read(pos, Math.min(256 * 1024, Math.max(4096, r.size - pos)));
  let first = null;
  let firstOffset = -1;
  for (let i = 0; i + 4 < scan.length; i += 1) {
    const h = parseMp3FrameHeader(scan, i);
    if (!h) continue;
    // 用“下一帧也合法”确认同步，避免误判
    const next = parseMp3FrameHeader(scan, i + h.frameLen);
    if (!next && i + h.frameLen < scan.length - 4) continue;
    first = h;
    firstOffset = i;
    break;
  }
  if (!first) {
    result.warnings.push('未找到合法的 MP3 帧数据（文件可能损坏或不是 MP3）');
    return finalize(result);
  }

  const audioStart = pos + firstOffset;
  const vbr = parseXingOrVbri(scan, firstOffset, first);
  const audioBytes = r.size - audioStart;
  if (vbr && vbr.frames) {
    result.duration = (vbr.frames * first.samplesPerFrame) / first.sampleRate;
    result.bitrate = Math.round(((vbr.bytes || audioBytes) * 8) / result.duration);
  } else {
    result.bitrate = first.bitrate * 1000;
    result.duration = (audioBytes * 8) / result.bitrate;
  }

  const id3v1 = r.size >= 128 ? parseId3v1(await r.read(r.size - 128, 128)) : {};
  for (const [k, v] of Object.entries(id3v1)) if (!result.tags[k]) result.tags[k] = v;

  result.audio = {
    codec: `MPEG-${first.layer === 3 ? '1' : '2'} Layer ${first.layer === 3 ? 'III' : first.layer === 2 ? 'II' : 'I'}`,
    profile: first.version === 1 ? 'MPEG-1' : first.version === 2 ? 'MPEG-2' : 'MPEG-2.5',
    sampleRate: first.sampleRate,
    channels: first.channels,
    channelMode: ['立体声', '联合立体声', '双声道', '单声道'][first.channelMode],
    bitrate: result.bitrate,
    vbr: Boolean(vbr && vbr.frames),
  };
  result.tracks.push({
    index: 0,
    type: 'audio',
    codec: result.audio.codec,
    channels: first.channels,
    sampleRate: first.sampleRate,
    bitrate: result.bitrate,
    language: null,
    default: true,
  });
  return finalize(result);
}

// ---------------------------------------------------------------------------
// ADTS AAC
// ---------------------------------------------------------------------------
async function parseAac(r) {
  const head = await r.read(0, Math.min(64 * 1024, r.size));
  let pos = 0;
  if (head.toString('latin1', 0, 3) === 'ID3') {
    pos = ((head[6] << 21) | (head[7] << 14) | (head[8] << 7) | head[9]) + 10;
  }
  let first = null;
  for (let i = pos; i + 7 < head.length; i += 1) {
    if (head[i] !== 0xff || (head[i + 1] & 0xf6) !== 0xf0) continue;
    const freqIdx = (head[i + 2] >> 2) & 0x0f;
    const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
    if (freqIdx >= rates.length) continue;
    const channels = ((head[i + 2] & 0x01) << 2) | (head[i + 3] >> 6);
    const frameLen = ((head[i + 3] & 0x03) << 11) | (head[i + 4] << 3) | (head[i + 5] >> 5);
    if (frameLen < 7) continue;
    first = { sampleRate: rates[freqIdx], channels: channels || 2, frameLen, offset: i };
    break;
  }
  const result = {
    kind: KIND_AUDIO,
    container: 'ADTS AAC',
    containerShort: 'AAC',
    duration: null,
    bitrate: null,
    audio: null,
    video: null,
    tags: {},
    tracks: [],
    subtitles: [],
    cover: null,
    lyrics: null,
    warnings: [],
  };
  if (!first) {
    result.warnings.push('未找到 ADTS 帧头');
    return finalize(result);
  }
  const audioBytes = r.size - first.offset;
  const frames = Math.round(audioBytes / (first.frameLen || 1)) || 1;
  result.duration = (frames * 1024) / first.sampleRate;
  result.bitrate = Math.round((audioBytes * 8) / Math.max(result.duration, 0.001));
  result.audio = {
    codec: 'AAC (LC 推定)',
    sampleRate: first.sampleRate,
    channels: first.channels,
    bitrate: result.bitrate,
  };
  result.tracks.push({
    index: 0, type: 'audio', codec: 'AAC', channels: first.channels, sampleRate: first.sampleRate, bitrate: result.bitrate, default: true,
  });
  return finalize(result);
}

// ---------------------------------------------------------------------------
// WAV (RIFF)
// ---------------------------------------------------------------------------
async function parseWav(r) {
  const result = {
    kind: KIND_AUDIO,
    container: 'RIFF/WAVE',
    containerShort: 'WAV',
    duration: null,
    bitrate: null,
    audio: null,
    video: null,
    tags: {},
    tracks: [],
    subtitles: [],
    cover: null,
    lyrics: null,
    warnings: [],
  };
  const head = await r.read(0, 12);
  if (head.toString('latin1', 0, 4) !== 'RIFF' || head.toString('latin1', 8, 12) !== 'WAVE') {
    result.warnings.push('不是合法的 WAV 文件');
    return finalize(result);
  }
  let pos = 12;
  let fmt = null;
  let dataSize = null;
  let bext = null;
  const listeners = await r.read(4096, Math.min(65536, Math.max(0, r.size - 4096)));
  let idx = 4096;
  while (pos + 8 <= r.size && pos < 4096) {
    const chunkHead = await r.read(pos, 8);
    if (chunkHead.length < 8) break;
    const id = chunkHead.toString('latin1', 0, 4);
    const size = chunkHead.readUInt32LE(4);
    if (id === 'fmt ') {
      const body = await r.read(pos + 8, Math.min(size, 64));
      fmt = {
        format: body.readUInt16LE(0),
        channels: body.readUInt16LE(2),
        sampleRate: body.readUInt32LE(4),
        byteRate: body.readUInt32LE(8),
        bits: body.readUInt16LE(14),
      };
      if (fmt.format === 0xfffe && body.length >= 40) {
        fmt.format = body.readUInt16LE(24);
        if (fmt.format === 1) fmt.bits = body.readUInt16LE(38) || fmt.bits;
      }
    } else if (id === 'data') {
      dataSize = size;
      break; // data 之后不再读取头（避免把大文件读入内存）
    } else if (id === 'LIST') {
      const body = await r.read(pos + 8, Math.min(size, 65536));
      parseRiffList(body, result.tags);
    } else if (id === 'bext') {
      const body = await r.read(pos + 8, Math.min(size, 1024));
      bext = decodeText(body.subarray(0, 256), 'latin1').replace(/\0+/g, ' ').trim();
    }
    pos += 8 + size + (size % 2);
  }
  // ID3 chunk 可能出现在文件尾部
  if (r.size > 128) {
    const tail = await r.read(Math.max(0, r.size - 1024 * 1024), 1024 * 1024);
    const id3At = tail.indexOf('ID3');
    if (id3At >= 0) {
      const parsed = parseId3v2(tail.subarray(id3At));
      for (const [k, v] of Object.entries(parsed.tags)) if (!result.tags[k]) result.tags[k] = v;
      if (!result.cover) result.cover = parsed.cover;
    }
    if (idx < listeners.length) idx = 0;
  }
  if (!fmt) {
    result.warnings.push('WAV 缺少 fmt 块，无法解析音频参数');
    return finalize(result);
  }
  if (dataSize == null) dataSize = Math.max(0, r.size - pos - 8);
  const pcmBytes = dataSize;
  const blockAlign = Math.max(1, (fmt.channels * fmt.bits) / 8 || 1);
  result.duration = pcmBytes / (fmt.sampleRate * blockAlign || 1);
  result.bitrate = Math.round(fmt.byteRate * 8);
  const codecMap = { 1: 'PCM', 3: 'IEEE Float', 6: 'A-law', 7: 'μ-law', 0x55: 'MP3', 0xff: 'AAC' };
  result.audio = {
    codec: codecMap[fmt.format] || `WAVE 格式 ${fmt.format}`,
    sampleRate: fmt.sampleRate,
    channels: fmt.channels,
    bitsPerSample: fmt.bits,
    bitrate: result.bitrate,
  };
  if (bext) result.tags.bext = bext;
  result.tracks.push({
    index: 0, type: 'audio', codec: result.audio.codec, channels: fmt.channels, sampleRate: fmt.sampleRate, bitrate: result.bitrate, default: true,
  });
  return finalize(result);
}

function parseRiffList(buf, tags) {
  let p = 0;
  if (buf.toString('latin1', 0, 4) !== 'INFO') return;
  p = 4;
  while (p + 8 <= buf.length) {
    const id = buf.toString('latin1', p, p + 4);
    const size = buf.readUInt32LE(p + 4);
    // RIFF INFO 规范为 ASCII，但中文文件普遍直接写 UTF-8（或 GBK），统一用启发式解码
    const v = trimNul(decodeId3Text(buf.subarray(p + 8, p + 8 + size), 0));
    const map = { INAM: 'title', IART: 'artist', IPRD: 'album', ICMT: 'comment', ICRD: 'year', IGNR: 'genre', ITRK: 'track', IENG: 'engineer' };
    if (map[id] && v) tags[map[id]] = map[id] === 'year' ? parseInt(v, 10) || v : v;
    p += 8 + size + (size % 2);
  }
}

// ---------------------------------------------------------------------------
// FLAC
// ---------------------------------------------------------------------------
async function parseFlac(r) {
  const result = {
    kind: KIND_AUDIO,
    container: 'FLAC',
    containerShort: 'FLAC',
    duration: null,
    bitrate: null,
    audio: null,
    video: null,
    tags: {},
    tracks: [],
    subtitles: [],
    cover: null,
    lyrics: null,
    warnings: [],
  };
  const magic = await r.read(0, 4);
  if (magic.toString('latin1') !== 'fLaC') {
    if (magic.toString('latin1', 0, 3) === 'ID3') {
      result.warnings.push('FLAC 前置了 ID3 标签，元数据块位置不确定');
    } else {
      result.warnings.push('不是合法的 FLAC 文件');
      return finalize(result);
    }
  }
  let pos = 4;
  let vorbis = {};
  let streamInfo = null;
  const vendorComments = [];
  for (let guard = 0; guard < 128 && pos + 4 <= r.size; guard += 1) {
    const header = await r.read(pos, 4);
    if (header.length < 4) break;
    const last = (header[0] & 0x80) !== 0;
    const type = header[0] & 0x7f;
    const len = (header[1] << 16) | (header[2] << 8) | header[3];
    const body = await r.read(pos + 4, Math.min(len, 16 * 1024 * 1024));
    if (type === 0 && body.length >= 34) {
      const minBlock = body.readUInt16BE(0);
      const maxBlock = body.readUInt16BE(2);
      // STREAMINFO 第 10..17 字节：20bit 采样率 | 3bit 声道-1 | 5bit 位深-1 | 36bit 总采样数
      const packed = body.readBigUInt64BE(10);
      const sampleRate = Number(packed >> 44n);
      const channels = Number((packed >> 41n) & 0x7n) + 1;
      const bits = Number((packed >> 36n) & 0x1fn) + 1;
      const totalSamples = Number(packed & 0xfffffffffn);
      streamInfo = { sampleRate, channels, bits, totalSamples, minBlock, maxBlock };
    } else if (type === 4 && body.length >= 8) {
      vorbis = parseVorbisComment(body, false);
    } else if (type === 6 && body.length >= 32) {
      // PICTURE 块
      let p = 4;
      const mimeLen = body.readUInt32BE(p);
      p += 4;
      const mime = body.toString('latin1', p, p + mimeLen);
      p += mimeLen;
      const descLen = body.readUInt32BE(p);
      p += 4 + descLen;
      p += 16; // width/height/depth/colors
      const dataLen = body.readUInt32BE(p);
      p += 4;
      result.cover = { mime: mime || 'image/jpeg', data: body.subarray(p, p + dataLen) };
    } else if (type === 3) {
      result.warnings.push('含 FLAC 定位点表（seektable），已忽略');
    }
    pos += 4 + len;
    if (last) break;
  }

  if (streamInfo && streamInfo.sampleRate) {
    result.duration = streamInfo.totalSamples / streamInfo.sampleRate;
    result.bitrate = Math.round((r.size * 8) / Math.max(result.duration, 0.001));
    result.audio = {
      codec: 'FLAC',
      sampleRate: streamInfo.sampleRate,
      channels: streamInfo.channels,
      bitsPerSample: streamInfo.bits,
      bitrate: result.bitrate,
      totalSamples: streamInfo.totalSamples,
    };
    result.tracks.push({
      index: 0,
      type: 'audio',
      codec: 'FLAC',
      channels: streamInfo.channels,
      sampleRate: streamInfo.sampleRate,
      bitsPerSample: streamInfo.bits,
      bitrate: result.bitrate,
      default: true,
    });
  } else {
    result.warnings.push('FLAC 缺少 STREAMINFO 块');
  }
  applyVorbis(vorbis, result, vendorComments);
  return finalize(result);
}

function parseVorbisComment(buf, hasFramingBit) {
  const tags = {};
  const vendor = [];
  let p = 0;
  try {
    const vendorLen = buf.readUInt32LE(p);
    p += 4;
    vendor.push(decodeText(buf.subarray(p, p + vendorLen), 'utf-8'));
    p += vendorLen;
    const count = buf.readUInt32LE(p);
    p += 4;
    for (let i = 0; i < count && p + 4 <= buf.length; i += 1) {
      const len = buf.readUInt32LE(p);
      p += 4;
      const entry = decodeText(buf.subarray(p, p + len), 'utf-8');
      p += len;
      const eq = entry.indexOf('=');
      if (eq > 0) {
        const key = entry.slice(0, eq).toUpperCase();
        const value = entry.slice(eq + 1);
        if (key === 'METADATA_BLOCK_PICTURE') {
          try {
            tags.__picture_base64 = value;
          } catch {
            /* ignore */
          }
        } else if (tags[key]) {
          tags[key] = Array.isArray(tags[key]) ? [...tags[key], value] : [tags[key], value];
        } else {
          tags[key] = value;
        }
      }
    }
    if (hasFramingBit && buf[p] === 0x01) p += 1;
  } catch {
    /* 损坏的注释块 */
  }
  tags.__vendor = vendor[0] || '';
  return tags;
}

function applyVorbis(vorbis, result) {
  const map = {
    TITLE: 'title',
    ARTIST: 'artist',
    ALBUM: 'album',
    ALBUMARTIST: 'album_artist',
    DATE: 'year',
    YEAR: 'year',
    GENRE: 'genre',
    TRACKNUMBER: 'track',
    TRACKTOTAL: 'track_total',
    COMMENT: 'comment',
    DESCRIPTION: 'comment',
    COMPOSER: 'composer',
    LYRICS: 'lyrics',
    UNSYNCEDLYRICS: 'lyrics',
    ENCODER: 'encoder',
  };
  for (const [k, field] of Object.entries(map)) {
    const v = vorbis[k];
    if (!v) continue;
    if (field === 'lyrics') {
      result.lyrics = result.lyrics || String(v);
    } else if (field === 'year') {
      const n = parseInt(String(v).slice(0, 4), 10);
      if (!Number.isNaN(n) && !result.tags.year) result.tags.year = n;
    } else if (!result.tags[field]) {
      result.tags[field] = Array.isArray(v) ? v.join(' / ') : v;
    }
  }
  // 其余非标准字段放进 extra，界面会显示「其他标签」
  result.extraTags = result.extraTags || {};
  for (const [k, v] of Object.entries(vorbis)) {
    if (k.startsWith('__')) continue;
    if (Object.values(map).includes(k)) continue;
    if (['METADATA_BLOCK_PICTURE'].includes(k) || k.startsWith('REPLAYGAIN_')) {
      result.extraTags[k] = String(v);
    }
  }
  if (vorbis.METADATA_BLOCK_PICTURE && !result.cover) {
    try {
      const pic = ByteBuffer.from(vorbis.METADATA_BLOCK_PICTURE, 'base64');
      let p = 4;
      const mimeLen = pic.readUInt32BE(p);
      p += 4;
      const mime = pic.toString('latin1', p, p + mimeLen);
      p += mimeLen;
      const dLen = pic.readUInt32BE(p);
      p += 4 + dLen + 16;
      const dataLen = pic.readUInt32BE(p);
      p += 4;
      result.cover = { mime, data: pic.subarray(p, p + dataLen) };
    } catch {
      /* ignore */
    }
  }
  if (vorbis.__vendor) result.extraTags = { ...(result.extraTags || {}), VENDOR: vorbis.__vendor };
}

// ---------------------------------------------------------------------------
// OGG (Vorbis / Opus)
// ---------------------------------------------------------------------------
async function parseOgg(r) {
  const result = {
    kind: KIND_AUDIO,
    container: 'Ogg',
    containerShort: 'OGG',
    duration: null,
    bitrate: null,
    audio: null,
    video: null,
    tags: {},
    tracks: [],
    subtitles: [],
    cover: null,
    lyrics: null,
    warnings: [],
  };
  const head = await r.read(0, Math.min(64 * 1024, r.size));
  if (head.toString('latin1', 0, 4) !== 'OggS') {
    result.warnings.push('不是合法的 Ogg 文件');
    return finalize(result);
  }
  let sampleRate = 0;
  let channels = 0;
  let codec = 'Vorbis';
  let vorbis = null;
  let serial = null;
  // 遍历前几个 page 找到第一个 BOS 的 identification header
  let p = 0;
  void serial;
  for (let guard = 0; guard < 8 && p + 27 <= head.length; guard += 1) {
    if (head.toString('latin1', p, p + 4) !== 'OggS') break;
    const segCount = head[p + 26];
    const segTable = head.subarray(p + 27, p + 27 + segCount);
    let dataLen = 0;
    for (const s of segTable) dataLen += s;
    const bodyStart = p + 27 + segCount;
    const body = head.subarray(bodyStart, bodyStart + dataLen);
    if (body.toString('latin1', 0, 7) === '\x01vorbis') {
      codec = 'Vorbis';
      channels = body[11];
      sampleRate = body.readUInt32LE(12);
      serial = head.readUInt32LE(p + 14);
    } else if (body.toString('latin1', 0, 8) === 'OpusHead') {
      codec = 'Opus';
      channels = body[9];
      sampleRate = body.readUInt32LE(12) || 48000;
      serial = head.readUInt32LE(p + 14);
    } else if (body.toString('latin1', 0, 7) === '\x03vorbis') {
      vorbis = parseVorbisComment(body.subarray(7), true);
    } else if (body.toString('latin1', 0, 8) === 'OpusTags') {
      vorbis = parseVorbisComment(body.subarray(8), false);
    } else if (body.toString('latin1', 0, 7) === '\x01theora') {
      result.kind = KIND_VIDEO;
      result.video = {
        codec: 'Theora',
        width: body.readUIntBE(10, 2) << 4,
        height: body.readUIntBE(12, 2) << 4,
      };
    }
    p = bodyStart + dataLen;
    if (vorbis && sampleRate) break;
  }
  // 用尾部 granule position 计算时长
  const tailLen = Math.min(r.size, 128 * 1024);
  const tail = await r.read(r.size - tailLen, tailLen);
  let duration = null;
  for (let i = tail.length - 27; i >= 0; i -= 1) {
    if (tail[i] === 0x4f && tail[i + 1] === 0x67 && tail[i + 2] === 0x67 && tail[i + 3] === 0x53) {
      const granule = tail.readBigUInt64LE(i + 6);
      if (granule !== 0xffffffffffffffffn && sampleRate) {
        duration = Number(granule) / sampleRate;
      }
      break;
    }
  }
  if (codec === 'Vorbis' && duration == null && sampleRate) {
    // 估算：Vorbis 平均码率约 4.5 kbps*kHz
    duration = (r.size * 8) / (sampleRate * 4.5 / 1000) / 1000;
  }
  result.duration = duration;
  result.bitrate = duration ? Math.round((r.size * 8) / duration) : null;
  result.container = codec === 'Opus' ? 'Ogg/Opus' : 'Ogg/Vorbis';
  result.containerShort = codec === 'Opus' ? 'Opus' : 'Vorbis';
  result.audio = {
    codec,
    sampleRate,
    channels,
    bitrate: result.bitrate,
  };
  result.tracks.push({
    index: 0, type: 'audio', codec, channels, sampleRate, bitrate: result.bitrate, default: true,
  });
  applyVorbis(vorbis || {}, result);
  return finalize(result);
}

// ---------------------------------------------------------------------------
// MP4 / MOV / M4A / M4V
// ---------------------------------------------------------------------------
const MP4_CONTAINERS = new Set([
  'moov', 'trak', 'mdia', 'minf', 'stbl', 'udta', 'edts', 'dinf', 'mvex', 'moof', 'traf', 'meta',
]);
const MP4_LANG = {};

/**
 * 在 esds 描述符里定位 DecoderSpecificInfo（AudioSpecificConfig），
 * 返回采样率与声道数。ASC 前两个字节：
 *   [5 bits audioObjectType][4 bits samplingFrequencyIndex][4 bits channelConfig] ...
 */
function findAudioSpecificConfig(entry, esdsOffset) {
  try {
    const ASC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
    // esds tag 之后的 4 字节为 version+flags，再往后是 ES_Descriptor
    let p = esdsOffset + 8;
    const readLen = () => {
      let len = 0;
      for (let i = 0; i < 4; i += 1) {
        const b = entry[p];
        p += 1;
        len = (len << 7) | (b & 0x7f);
        if (!(b & 0x80)) break;
      }
      return len;
    };
    for (let guard = 0; guard < 8 && p < entry.length; guard += 1) {
      const tag = entry[p];
      p += 1;
      const len = readLen();
      if (tag === 0x05) {
        // DecoderSpecificInfo
        const b0 = entry[p];
        const b1 = entry[p + 1];
        // [5 bits audioObjectType][4 bits samplingFrequencyIndex][4 bits channelConfiguration]
        // freqIndex 跨字节：b0 的低 3 位 + b1 的最高 1 位
        const freqIndex = ((b0 & 0x07) << 1) | ((b1 >> 7) & 0x01);
        const freq = ASC_RATES[freqIndex];
        const channels = (b1 >> 3) & 0x0f;
        return { sampleRate: freq || null, channels: channels || null };
      }
      if (tag === 0x03) {
        p += 3; // ES_ID + flags
        continue;
      }
      if (tag === 0x04) {
        p += 13; // objectType + streamType + bufferSize + maxBitrate + avgBitrate
        continue;
      }
      p += len;
    }
  } catch {
    /* 描述符损坏时退回 stsd 中的字段 */
  }
  return null;
}

async function parseMp4(r) {
  const result = {
    kind: KIND_VIDEO,
    container: 'MPEG-4',
    containerShort: 'MP4',
    duration: null,
    bitrate: null,
    video: null,
    audio: null,
    tags: {},
    tracks: [],
    subtitles: [],
    cover: null,
    lyrics: null,
    warnings: [],
    extraTags: {},
  };
  const ftyp = await r.read(0, 32);
  if (ftyp.length < 12) {
    result.warnings.push('文件过短');
    return finalize(result);
  }
  const brand = ftyp.toString('latin1', 8, 12);
  const brandMap = { isom: 'MPEG-4', mp42: 'MPEG-4', mp41: 'MPEG-4', M4V: 'M4V', M4A: 'M4A', qt: 'QuickTime', '3gp4': '3GPP' };
  result.container = brandMap[brand] || `MPEG-4 (${brand.trim()})`;
  result.containerShort = brand.startsWith('qt') ? 'MOV' : brand === 'M4A ' ? 'M4A' : 'MP4';

  const tracks = [];
  let movieDuration = null;
  let timescale = null;
  let moovTags = {};
  let cover = null;
  let chapters = [];

  const parseBoxes = async (start, end, depth, path) => {
    let pos = start;
    let guard = 0;
    while (pos + 8 <= end && guard < 4000) {
      guard += 1;
      const header = await r.read(pos, 16);
      if (header.length < 8) return;
      let size = header.readUInt32BE(0);
      const type = header.toString('latin1', 4, 8);
      let headerLen = 8;
      if (size === 1) {
        if (header.length < 16) return;
        size = Number(header.readBigUInt64BE(8));
        headerLen = 16;
      } else if (size === 0) {
        size = end - pos;
      }
      if (size < headerLen || pos + size > end + 1) return;
      const bodyStart = pos + headerLen;
      const bodyEnd = pos + size;
      const fullPath = `${path}/${type}`;

      if (MP4_CONTAINERS.has(type)) {
        let innerStart = bodyStart;
        if (type === 'meta') innerStart = bodyStart + 4; // version+flags
        await parseBoxes(innerStart, bodyEnd, depth + 1, fullPath);
      } else if (type === 'mvhd') {
        const body = await r.read(bodyStart, Math.min(bodyEnd - bodyStart, 120));
        const ver = body[0];
        if (ver === 1) {
          timescale = body.readUInt32BE(20);
          movieDuration = Number(body.readBigUInt64BE(24));
        } else {
          timescale = body.readUInt32BE(12);
          movieDuration = body.readUInt32BE(16);
        }
      } else if (type === 'tkhd') {
        const body = await r.read(bodyStart, Math.min(bodyEnd - bodyStart, 120));
        const ver = body[0];
        const trackId = ver === 1 ? body.readUInt32BE(20) : body.readUInt32BE(12);
        let w = 0;
        let h = 0;
        if (body.length >= 84) {
          w = body.readUInt32BE(76) / 65536;
          h = body.readUInt32BE(80) / 65536;
        }
        tracks.push({ trackId, width: Math.round(w), height: Math.round(h) });
      } else if (type === 'mdhd') {
        const body = await r.read(bodyStart, Math.min(bodyEnd - bodyStart, 40));
        const ver = body[0];
        let ts = 0;
        let dur = 0;
        let lang = '';
        if (ver === 1) {
          ts = body.readUInt32BE(20);
          dur = Number(body.readBigUInt64BE(24));
          lang = (body.readUInt16BE(32) || 0).toString(16);
        } else {
          ts = body.readUInt32BE(12);
          dur = body.readUInt32BE(16);
          const packed = body.readUInt16BE(20);
          lang = String.fromCharCode(((packed >> 10) & 0x1f) + 0x60, ((packed >> 5) & 0x1f) + 0x60, (packed & 0x1f) + 0x60);
        }
        if (tracks.length) {
          const t = tracks[tracks.length - 1];
          t.timescale = ts;
          t.duration = ts ? dur / ts : null;
          const code3 = lang && /^[a-z]{3}$/i.test(lang) ? lang.toLowerCase() : '';
          t.language = code3 === 'und' ? '' : code3;
        }
      } else if (type === 'hdlr') {
        const body = await r.read(bodyStart, Math.min(bodyEnd - bodyStart, 32));
        const handler = body.toString('latin1', 8, 12);
        if (tracks.length) tracks[tracks.length - 1].handler = handler;
      } else if (type === 'stts') {
        // Time-to-Sample：entry_count(4) + [sample_count(4), sample_delta(4)] * N
        // 用样本数与总时长计算平均帧率：fps = sampleCount * timescale / totalDelta
        const body = await r.read(bodyStart, Math.min(bodyEnd - bodyStart, 256 * 1024));
        if (body.length >= 8 && tracks.length) {
          const count = Math.min(body.readUInt32BE(4), 10000);
          let samples = 0;
          let ticks = 0;
          for (let i = 0; i < count && 8 + i * 8 + 8 <= body.length; i += 1) {
            const sc = body.readUInt32BE(8 + i * 8);
            const sd = body.readUInt32BE(12 + i * 8);
            samples += sc;
            ticks += sc * sd; // 该条目的总时长 = 样本数 × 每样本时长
          }
          const t = tracks[tracks.length - 1];
          t.sttsSamples = samples;
          t.sttsTicks = ticks;
        }
      } else if (type === 'stsd') {
        const body = await r.read(bodyStart, Math.min(bodyEnd - bodyStart, 8192));
        const entryCount = body.readUInt32BE(4);
        if (entryCount > 0 && body.length > 16) {
          const entrySize = body.readUInt32BE(8);
          const codec = body.toString('latin1', 12, 16).trim();
          const entry = body.subarray(8, 8 + entrySize);
          const info = { codec };
          if (['avc1', 'avc3', 'hvc1', 'hev1', 'mp4v', 'av01', 'vp09', 'apcn', 'jpeg'].includes(codec)) {
            if (entry.length >= 78) {
              info.width = entry.readUInt16BE(32);
              info.height = entry.readUInt16BE(34);
              const codecBox = entry.indexOf('avcC');
              const hvcBox = entry.indexOf('hvcC');
              if (codecBox > 0) info.profile = 'H.264';
              if (hvcBox > 0) info.profile = 'HEVC';
            }
          } else if (['mp4a', 'ac-3', 'ec-3', 'alac', 'Opus', 'fLaC', 'sowt', 'twos', 'lpcm'].includes(codec)) {
            if (entry.length >= 36) {
              info.channels = entry.readUInt16BE(24);
              info.bitsPerSample = entry.readUInt16BE(26);
              const rate = entry.readUInt32BE(32);
              // 0 表示由 AudioSpecificConfig（esds/mp4a）决定
              if (rate >>> 16) info.sampleRate = rate >>> 16;
            }
            const esds = entry.indexOf('esds');
            if (esds > 0) {
              info.objectType = 'AAC';
              const asc = findAudioSpecificConfig(entry, esds);
              if (asc) {
                if (asc.sampleRate) info.sampleRate = asc.sampleRate;
                if (asc.channels) info.channels = asc.channels;
              }
            }
          } else if (['tx3g', 'text', 'wvtt', 'stpp', 'subt', 'sbtl'].includes(codec)) {
            info.subtitle = true;
          }
          if (tracks.length) tracks[tracks.length - 1].codecInfo = info;
        }
      } else if (type === 'btrt') {
        const body = await r.read(bodyStart, Math.min(bodyEnd - bodyStart, 16));
        if (tracks.length && body.length >= 12) {
          tracks[tracks.length - 1].bitrate = body.readUInt32BE(8);
        }
      } else if (type === 'ilst') {
        const parsed = await parseIlst(bodyStart, bodyEnd);
        moovTags = { ...moovTags, ...parsed.tags };
        if (parsed.cover && !cover) cover = parsed.cover;
        if (parsed.lyrics && !result.lyrics) result.lyrics = parsed.lyrics;
      } else if (type === 'chpl') {
        chapters = await parseChpl(bodyStart, bodyEnd);
      } else if (type === 'data' && depth > 0) {
        // ilst 内层由 parseIlst 处理，这里忽略
      }
      pos = bodyEnd;
    }
  };

  const parseIlst = async (start, end) => {
    const tags = {};
    let cover = null;
    let lyrics = null;
    let pos = start;
    let guard = 0;
    while (pos + 8 <= end && guard < 200) {
      guard += 1;
      const header = await r.read(pos, 8);
      if (header.length < 8) break;
      const size = header.readUInt32BE(0);
      const type = header.toString('latin1', 4, 8);
      if (size < 8 || pos + size > end + 1) break;
      // 每个 ilst 条目的载荷是一个或多个子 box：[mean][name][data]（自定义）或 [data]（标准）
      // data box：size(4) 'data'(4) typeIndicator(4) locale(4) payload(size-16)
      const itemEnd = pos + size;
      let child = pos + 8;
      let mean = '';
      let name = '';
      let cguard = 0;
      while (child + 8 <= itemEnd && cguard < 16) {
        cguard += 1;
        const ch = await r.read(child, 8);
        if (ch.length < 8) break;
        const csize = ch.readUInt32BE(0);
        const ctype = ch.toString('latin1', 4, 8);
        if (csize < 8 || child + csize > itemEnd + 1) break;
        if (ctype === 'mean' || ctype === 'name') {
          const rawText = await r.read(child + 12, Math.min(csize - 12, 1024));
          const txt = decodeText(rawText, 'utf-8').replace(/^\u0000+/, '').trim();
          if (ctype === 'mean') mean = txt;
          else name = txt;
        } else if (ctype === 'data' && csize >= 16) {
          const meta = await r.read(child + 8, 8);
          const flags = meta.readUInt32BE(0) & 0x00ffffff;
          const dataLen = Math.min(csize - 16, 1024 * 1024);
          const raw = await r.read(child + 16, Math.max(0, dataLen));
          if (type === '----') {
            if (name) result.extraTags[`----:${name}`] = decodeText(raw, 'utf-8').replace(/\u0000+$/, '').trim();
          } else {
            const key = MP4_ATOM_MAP[type];
            if (key === 'cover') {
              if (!cover && raw.length) {
                const mime = flags === 13 ? 'image/jpeg' : flags === 14 ? 'image/png' : flags === 27 ? 'image/bmp' : 'image/jpeg';
                cover = { mime, data: raw };
              }
            } else if (key === 'lyrics') {
              lyrics = lyrics || decodeText(raw, 'utf-8').replace(/\u0000+$/, '').trim();
            } else if (key) {
              if (type === 'trkn' && raw.length >= 6) {
                tags.track = String(raw.readUInt16BE(2));
                const total = raw.readUInt16BE(4);
                if (total) tags.track_total = String(total);
              } else if (type === 'disk' && raw.length >= 6) {
                tags.disc = String(raw.readUInt16BE(2));
                const total = raw.readUInt16BE(4);
                if (total) tags.disc_total = String(total);
              } else if (type === 'gnre' && raw.length >= 2) {
                // 预定义流派编号（ID3v1 表 + 1）
                const idx = raw.readUInt16BE(0) - 1;
                if (ID3V1_GENRES[idx]) tags.genre = ID3V1_GENRES[idx];
              } else if (type === 'cpil' && raw.length >= 1) {
                tags.compilation = String(raw[0]);
              } else if (type === 'tmpo' && raw.length >= 2) {
                tags.bpm = String(raw.readUInt16BE(0));
              } else if ([21, 22, 23, 65, 66, 75].includes(flags) && raw.length >= 4) {
                tags[key] = raw.readUInt32BE(0);
              } else if (raw.length >= 1) {
                const v = decodeText(raw, 'utf-8').replace(/\u0000+$/g, '').trim();
                if (v) tags[key] = v;
              }
            }
          }
        }
        child += csize;
      }
      pos += size;
    }
    return { tags, cover, lyrics };
  };

  const parseChpl = async (start, end) => {
    const body = await r.read(start, Math.min(end - start, 64 * 1024));
    const out = [];
    try {
      let p = 5; // version + flags + 1 byte reserved
      const count = body[p];
      p += 1;
      for (let i = 0; i < count; i += 1) {
        const startMs = body.readBigUInt64BE(p);
        p += 8;
        const titleLen = body[p];
        p += 1;
        const title = decodeText(body.subarray(p, p + titleLen), 'utf-8');
        p += titleLen;
        out.push({ title, start: Number(startMs) / 1e7 });
      }
    } catch {
      /* ignore */
    }
    return out;
  };

  // 只遍历顶层 box；moov 太大时（>64MB）也只在顶部扫描
  await parseBoxes(0, r.size, 0, '');

  result.duration = movieDuration && timescale ? movieDuration / timescale : null;
  if (!result.duration) {
    const longest = tracks.reduce((acc, t) => Math.max(acc, t.duration || 0), 0);
    if (longest) result.duration = longest;
  }
  result.bitrate = result.duration ? Math.round((r.size * 8) / result.duration) : null;

  const langName = (code) => {
    if (!code) return null;
    const map = { eng: '英语', chi: '中文', zho: '中文', jpn: '日语', kor: '韩语', fra: '法语', deu: '德语', spa: '西班牙语', rus: '俄语', und: '未标注' };
    return map[code] || code;
  };

  let audioIdx = 0;
  let videoIdx = 0;
  let subIdx = 0;
  // 有些封装器把 mdia/hdlr 写成 'alis' 等非标准值，因此优先用 stsd 的 sample entry 四字符码判断轨道类型
  const VIDEO_FOURCC = new Set(['avc1', 'avc2', 'avc3', 'avc4', 'hvc1', 'hev1', 'dvh1', 'dvhe', 'mp4v', 'av01', 'vp08', 'vp09', 'apcn', 'apch', 'apcs', 'apco', 'ap4h', 'jpeg', 'png ', 'raw ', 'yuv2', 's263', 'h263', 'mjpa', 'mjpb']);
  const AUDIO_FOURCC = new Set(['mp4a', 'ac-3', 'ec-3', 'ac-4', 'alac', 'Opus', 'fLaC', 'sowt', 'twos', 'lpcm', 'in24', 'in32', 'fl32', 'fl64', '.mp3', 'samr', 'sawb', 'ulaw', 'alaw', 'mlpa', 'mha1', 'mhm1']);
  const SUB_FOURCC = new Set(['tx3g', 'text', 'wvtt', 'stpp', 'subt', 'c608', 'c708', 'rtp ', 'sbtl']);
  for (const t of tracks) {
    const info = t.codecInfo || {};
    const common = {
      language: t.language || '',
      languageName: langName(t.language),
      duration: t.duration,
      bitrate: t.bitrate || null,
      default: t.trackId === 1,
      trackId: t.trackId,
    };
    const codec4 = info.codec || '';
    const isVideo = VIDEO_FOURCC.has(codec4) || t.handler === 'vide' || (!t.handler && info.width);
    const isAudio = !isVideo && (AUDIO_FOURCC.has(codec4) || t.handler === 'soun' || info.channels);
    const isSub = !isVideo && !isAudio && (SUB_FOURCC.has(codec4) || t.handler === 'subp' || t.handler === 'sbtl' || t.handler === 'text' || info.subtitle);
    if (isVideo) {
      const fpsAvg = t.sttsTicks && t.timescale && t.sttsSamples ? (t.sttsSamples * t.timescale) / t.sttsTicks : null;
      const entry = {
        index: videoIdx,
        type: 'video',
        codec: info.codec || 'video',
        codecLong: info.profile || info.codec,
        width: info.width || t.width,
        height: info.height || t.height,
        fps: fpsAvg ? +fpsAvg.toFixed(3) : null,
        default: videoIdx === 0,
        ...common,
      };
      entry.default = videoIdx === 0;
      result.tracks.push(entry);
      if (!result.video) result.video = entry;
      videoIdx += 1;
    } else if (isAudio) {
      const entry = {
        index: audioIdx,
        type: 'audio',
        codec: info.codec || 'audio',
        channels: info.channels,
        sampleRate: info.sampleRate,
        bitrate: t.bitrate || null,
        default: audioIdx === 0,
        ...common,
      };
      entry.default = audioIdx === 0;
      result.tracks.push(entry);
      if (!result.audio) result.audio = entry;
      audioIdx += 1;
    } else if (isSub) {
      result.tracks.push({
        index: subIdx,
        type: 'subtitle',
        codec: info.codec || 'text',
        ...common,
      });
      subIdx += 1;
    }
  }

  if (!result.video) result.kind = KIND_AUDIO;
  for (const t of result.tracks) {
    if (t.type === 'audio') result.nrAudioTracks = (result.nrAudioTracks || 0) + 1;
  }
  result.subtitles = result.tracks
    .filter((t) => t.type === 'subtitle')
    .map((t) => ({ type: 'embedded', index: t.index, codec: t.codec, language: t.language, languageName: t.languageName, title: null }));
  result.tags = moovTags;
  result.cover = cover;
  result.chapters = chapters;
  return finalize(result);
}

const MP4_ATOM_MAP = {
  '\u00a9nam': 'title',
  '\u00a9ART': 'artist',
  aART: 'album_artist',
  '\u00a9alb': 'album',
  '\u00a9day': 'year',
  '\u00a9gen': 'genre',
  gnre: 'genre',
  trkn: 'track',
  '\u00a9cmt': 'comment',
  '\u00a9wrt': 'composer',
  '\u00a9lyr': 'lyrics',
  covr: 'cover',
  '\u00a9too': 'encoder',
  '\u00a9grp': 'grouping',
  '\u00a9des': 'description',
  cpil: 'compilation',
  tmpo: 'bpm',
  '\u00a9nam@': 'title',
  '\u00a9st3': 'subtitle',
  '\u00a9dir': 'director',
  '\u00a9prd': 'producer',
  '\u00a9con': 'content_type',
  '\u00a9src': 'source',
  '\u00a9url': 'url',
};

// ---------------------------------------------------------------------------
// Matroska / WebM
// ---------------------------------------------------------------------------
const EBML_ID = {
  0x1a45dfa3: 'EBML',
  0x18538067: 'Segment',
  0x1549a966: 'Info',
  0x2ad7b1: 'TimestampScale',
  0x4489: 'Duration',
  0x7ba9: 'Title',
  0x4d80: 'MuxingApp',
  0x5741: 'WritingApp',
  0x1654ae6b: 'Tracks',
  0xae: 'TrackEntry',
  0xd7: 'TrackNumber',
  0x73c5: 'TrackUID',
  0x83: 'TrackType',
  0x86: 'CodecID',
  0x258688: 'CodecName',
  0x22b59c: 'Language',
  0x536e: 'Name',
  0xe1: 'Audio',
  0xb5: 'SamplingFrequency',
  0x9f: 'Channels',
  0x6264: 'BitDepth',
  0xe0: 'Video',
  0xb0: 'PixelWidth',
  0xba: 'PixelHeight',
  0x2383e3: 'FrameRate',
  0x54b0: 'DisplayWidth',
  0x54ba: 'DisplayHeight',
  0x55b0: 'Colour',
  0x1c53bb6b: 'Cues',
  0x114d9b74: 'SeekHead',
  0x1254c367: 'Tags',
  0x7373: 'Tag',
  0x63c0: 'Targets',
  0x68ca: 'TargetTypeValue',
  0x63ca: 'TargetType',
  0x67c8: 'SimpleTag',
  0x45a3: 'TagName',
  0x4487: 'TagString',
  0x4485: 'TagBinary',
  0x1043a770: 'Chapters',
  0x45b9: 'ChapterAtom',
  0x80: 'ChapterDisplay',
  0x85: 'ChapString',
  0x91: 'ChapTime',
  0x1f43b675: 'Cluster',
  0xa7: 'Position',
  0xf1: 'PrevSize',
  0xe7: 'Timecode',
  0xa3: 'SimpleBlock',
  0xa1: 'BlockGroup',
  0x6240: 'ContentEncodings',
  0xe2: 'DefaultDuration',
  0x56aa: 'CodecDelay',
};

/** 大端变长整数（VINT）解析 */
function readVint(buf, pos, isId = false) {
  if (pos >= buf.length) return null;
  const first = buf[pos];
  let length = 1;
  let mask = 0x80;
  while (length <= 8 && !(first & mask)) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || pos + length > buf.length) return null;
  let value = isId ? first : first & (mask - 1);
  let unknown = isId ? false : (first & (mask - 1)) === mask - 1;
  for (let i = 1; i < length; i += 1) {
    if (!isId && unknown && buf[pos + i] !== 0xff) unknown = false;
    value = value * 256 + buf[pos + i];
  }
  return { value, length, unknown };
}

function readUnsigned(buf, start, len) {
  let v = 0;
  for (let i = 0; i < len; i += 1) v = v * 256 + buf[start + i];
  return v;
}

function readFloat(buf, start, len) {
  if (len === 4) return buf.readFloatBE(start);
  if (len === 8) return buf.readDoubleBE(start);
  return 0;
}

function readString(buf, start, len) {
  return decodeText(buf.subarray(start, start + len), 'utf-8').replace(/\0+$/, '');
}

async function parseMkv(r) {
  const result = {
    kind: KIND_VIDEO,
    container: 'Matroska',
    containerShort: 'MKV',
    duration: null,
    bitrate: null,
    video: null,
    audio: null,
    tags: {},
    tracks: [],
    subtitles: [],
    cover: null,
    lyrics: null,
    warnings: [],
    extraTags: {},
  };
  // 只读取文件头部窗口（EBML/Info/Tracks/Tags/Chapters 都在头部；Cluster 会被跳过）
  const win = await r.read(0, Math.min(16 * 1024 * 1024, r.size));
  if (win.length < 4 || win[0] !== 0x1a || win[1] !== 0x45 || win[2] !== 0xdf || win[3] !== 0xa3) {
    result.warnings.push('不是合法的 Matroska 文件');
    return finalize(result);
  }

  /** 遍历 [start, end) 内的 EBML 子元素 */
  const children = function* childrenOf(start, end) {
    let pos = start;
    let guard = 0;
    while (pos < end && guard < 100000) {
      guard += 1;
      const idr = readVint(win, pos, true);
      if (!idr) return;
      const szr = readVint(win, pos + idr.length, false);
      if (!szr) return;
      const dataStart = pos + idr.length + szr.length;
      let dataEnd = szr.unknown ? end : dataStart + szr.value;
      if (dataEnd > end) dataEnd = end;
      if (dataEnd < dataStart) return;
      yield { id: idr.value, dataStart, dataEnd };
      pos = dataEnd;
    }
  };
  const uint = (el) => readUnsigned(win, el.dataStart, el.dataEnd - el.dataStart);
  const flt = (el) => readFloat(win, el.dataStart, el.dataEnd - el.dataStart);
  const str = (el) => readString(win, el.dataStart, el.dataEnd - el.dataStart);

  const info = { scale: 1000000, duration: null, title: null };
  const trackEntries = [];
  const tagEntries = [];
  const chapterList = [];

  // ---- EBML 头：DocType ----
  for (const el of children(0, win.length)) {
    if (el.id === 0x1a45dfa3) {
      for (const c of children(el.dataStart, el.dataEnd)) {
        if (c.id === 0x4282) {
          const v = str(c).replace(/\0+$/, '');
          result.container = v === 'webm' ? 'WebM' : 'Matroska';
          result.containerShort = v === 'webm' ? 'WebM' : 'MKV';
        }
      }
    }
  }

  // ---- Segment ----
  const seg = [...children(0, win.length)].find((e) => e.id === 0x18538067);
  if (!seg) {
    result.warnings.push('未找到 Segment 元素');
    return finalize(result);
  }
  for (const el of children(seg.dataStart, seg.dataEnd)) {
    if (el.id === 0x1549a966) {
      // Info
      for (const c of children(el.dataStart, el.dataEnd)) {
        if (c.id === 0x2ad7b1) info.scale = uint(c) || 1000000;
        else if (c.id === 0x4489) info.duration = flt(c);
        else if (c.id === 0x7ba9) info.title = str(c);
        else if (c.id === 0x4d80) result.extraTags.muxing_app = str(c);
        else if (c.id === 0x5741) result.extraTags.writing_app = str(c);
      }
    } else if (el.id === 0x1654ae6b) {
      // Tracks
      for (const te of children(el.dataStart, el.dataEnd)) {
        if (te.id !== 0xae) continue;
        const t = { type: null, number: null, codec: '', language: '', name: '', defaultFlag: true, defaultDuration: null, audio: {}, video: {} };
        for (const c of children(te.dataStart, te.dataEnd)) {
          switch (c.id) {
            case 0xd7: t.number = uint(c); break;
            case 0x83: t.type = uint(c); break;
            case 0x86: t.codec = str(c); break;
            case 0x22b59c: t.language = str(c); break;
            case 0x22b59d: if (!t.language) t.language = str(c); break;
            case 0x536e: t.name = str(c); break;
            case 0x88: t.defaultFlag = uint(c) !== 0; break;
            case 0x23e383: t.defaultDuration = uint(c); break;
            case 0xe0:
              for (const v of children(c.dataStart, c.dataEnd)) {
                if (v.id === 0xb0) t.video.width = uint(v);
                else if (v.id === 0xba) t.video.height = uint(v);
                else if (v.id === 0x2383e3) t.video.fps = flt(v);
              }
              break;
            case 0xe1:
              for (const a of children(c.dataStart, c.dataEnd)) {
                if (a.id === 0xb5) t.audio.sampleRate = Math.round(flt(a));
                else if (a.id === 0x9f) t.audio.channels = uint(a);
                else if (a.id === 0x6264) t.audio.bits = uint(a);
              }
              break;
            default: break;
          }
        }
        trackEntries.push(t);
      }
    } else if (el.id === 0x1254c367) {
      // Tags → Tag → SimpleTag
      const readSimple = (start, end, bag) => {
        let name = null;
        let value = null;
        for (const c of children(start, end)) {
          if (c.id === 0x45a3) name = str(c);
          else if (c.id === 0x4487) value = str(c);
        }
        if (name && value != null) bag[name.toUpperCase()] = value;
      };
      for (const tag of children(el.dataStart, el.dataEnd)) {
        if (tag.id !== 0x7373) continue;
        const entry = { values: {}, targets: {} };
        for (const c of children(tag.dataStart, tag.dataEnd)) {
          if (c.id === 0x67c8) readSimple(c.dataStart, c.dataEnd, entry.values);
          else if (c.id === 0x63c0) {
            for (const tg of children(c.dataStart, c.dataEnd)) {
              if (tg.id === 0x63ca) entry.targets.type = str(tg);
              else if (tg.id === 0x68ca) entry.targets.level = uint(tg);
            }
          }
        }
        tagEntries.push(entry);
      }
    } else if (el.id === 0x1043a770) {
      // Chapters
      for (const ed of children(el.dataStart, el.dataEnd)) {
        if (ed.id !== 0x45b9) continue;
        for (const atom of children(ed.dataStart, ed.dataEnd)) {
          if (atom.id !== 0xb6) continue; // ChapterAtom
          const ch = { title: '', start: 0 };
          for (const c of children(atom.dataStart, atom.dataEnd)) {
            if (c.id === 0x91) ch.start = uint(c) / 1e9;
            else if (c.id === 0x80) {
              for (const d of children(c.dataStart, c.dataEnd)) {
                if (d.id === 0x85 && !ch.title) ch.title = str(d);
              }
            }
          }
          chapterList.push(ch);
        }
      }
    }
  }

  if (info.duration != null && info.scale) result.duration = (info.duration * info.scale) / 1e9;
  result.bitrate = result.duration ? Math.round((r.size * 8) / result.duration) : null;

  const langMap = { eng: '英语', chi: '中文', zho: '中文', jpn: '日语', kor: '韩语', fre: '法语', fra: '法语', ger: '德语', deu: '德语', spa: '西班牙语', rus: '俄语', may: '马来语', tha: '泰语', vie: '越南语', por: '葡萄牙语', ita: '意大利语' };
  const langName = (code) => {
    if (!code || code === 'und') return null;
    return langMap[String(code).toLowerCase()] || code;
  };
  const codecNames = {
    V_VP8: 'VP8', V_VP9: 'VP9', V_AV1: 'AV1', V_MPEG4_ISO_AVC: 'AVC (H.264)', 'V_MPEG4/ISO/AVC': 'AVC (H.264)',
    'V_MPEGH/ISO/HEVC': 'HEVC (H.265)', V_MPEG2: 'MPEG-2', V_MPEG4_ISO_ASP: 'MPEG-4 ASP', V_THEORA: 'Theora',
    A_OPUS: 'Opus', A_VORBIS: 'Vorbis', A_AAC: 'AAC', 'A_AAC/MPEG4/LC': 'AAC LC', A_MPEG_L3: 'MP3', A_AC3: 'AC-3',
    A_EAC3: 'E-AC-3', A_DTS: 'DTS', A_FLAC: 'FLAC', A_PCM_INT_LIT: 'PCM', A_TRUEHD: 'TrueHD',
    S_TEXT_UTF8: 'SRT', S_TEXT_ASS: 'ASS', S_TEXT_SSA: 'SSA', S_TEXT_WEBVTT: 'WebVTT', S_HDMV_PGS_SUBTITLE: 'PGS', S_VOBSUB: 'VobSub',
  };

  const counters = { video: 0, audio: 0, subtitle: 0 };
  for (const t of trackEntries) {
    const lang = t.language || '';
    const codec = codecNames[t.codec] || t.codec || 'unknown';
    // 以「附加图片」形式封装的封面轨道不是真正的视频流
    if (t.type === 1 && /^V_MS\/VFW\/FOURCC$/.test(t.codec || '') && /cover|封面|poster|album\s*art/i.test(t.name || '')) continue;
    const kindKey = t.type === 1 ? 'video' : t.type === 2 ? 'audio' : 'subtitle';
    const base = {
      index: counters[kindKey]++,
      codec,
      codecId: t.codec,
      language: lang === 'und' ? '' : lang,
      languageName: langName(lang),
      default: Boolean(t.defaultFlag) && (t.number || 1) === 1,
      name: t.name || null,
      trackNumber: t.number,
    };
    if (t.type === 1) {
      const fps = t.video.fps || (t.defaultDuration ? 1e9 / t.defaultDuration : null);
      const entry = { ...base, type: 'video', width: t.video.width || null, height: t.video.height || null, fps: fps ? +Number(fps).toFixed(3) : null };
      result.tracks.push(entry);
      if (!result.video) result.video = entry;
    } else if (t.type === 2) {
      const entry = { ...base, type: 'audio', channels: t.audio.channels || null, sampleRate: t.audio.sampleRate || null, bitsPerSample: t.audio.bits || null };
      result.tracks.push(entry);
      if (!result.audio) result.audio = entry;
    } else if (t.type === 17) {
      result.tracks.push({ ...base, type: 'subtitle' });
      result.subtitles.push({ type: 'embedded', index: base.index, codec, language: base.language, languageName: base.languageName, title: t.name || null });
    }
  }
  if (!result.video) result.kind = KIND_AUDIO;

  if (info.title && !result.tags.title) result.tags.title = info.title;
  for (const tag of tagEntries) {
    for (const [k, v] of Object.entries(tag.values)) {
      if (['TITLE', 'ARTIST', 'ALBUM', 'DATE', 'GENRE', 'COMMENT', 'COMPOSER', 'LYRICS', 'ALBUM_ARTIST', 'BPM', 'ENCODER', 'TRACKNUMBER'].includes(k)) {
        const f = k === 'DATE' ? 'year' : k === 'ALBUM_ARTIST' ? 'album_artist' : k === 'TRACKNUMBER' ? 'track' : k.toLowerCase();
        if (f === 'lyrics') result.lyrics = result.lyrics || v;
        else if (f === 'year') result.tags.year = parseInt(String(v).slice(0, 4), 10) || result.tags.year;
        else if (!result.tags[f]) result.tags[f] = v;
      } else {
        result.extraTags[k] = v;
      }
    }
  }
  if (chapterList.length) result.chapters = chapterList;
  return finalize(result);
}

// ---------------------------------------------------------------------------
// AVI
// ---------------------------------------------------------------------------
async function parseAvi(r) {
  const result = {
    kind: KIND_VIDEO,
    container: 'AVI',
    containerShort: 'AVI',
    duration: null,
    bitrate: null,
    video: null,
    audio: null,
    tags: {},
    tracks: [],
    subtitles: [],
    cover: null,
    lyrics: null,
    warnings: [],
    extraTags: {},
  };
  const headSize = Math.min(4 * 1024 * 1024, r.size);
  const buf = await r.read(0, headSize);
  if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'AVI ') {
    result.warnings.push('不是合法的 AVI 文件');
    return finalize(result);
  }
  let pos = 12;
  let avih = null;
  const streams = [];
  let currentStream = null;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('latin1', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const bodyStart = pos + 8;
    if (['LIST', 'RIFF'].includes(id)) {
      const listType = buf.toString('latin1', bodyStart, bodyStart + 4);
      if (listType === 'INFO') {
        parseRiffList(buf.subarray(bodyStart, bodyStart + size), result.tags);
        pos = bodyStart + size + (size % 2);
        continue;
      }
      if (listType === 'movi') break; // 不读取媒体数据
      if (listType === 'strl') {
        currentStream = { type: null, codec: null, width: 0, height: 0, channels: 0, sampleRate: 0, frames: 0, scale: 0, rate: 0, formatTag: 0, handler: '', compression: '' };
        streams.push(currentStream);
      }
      // 进入 LIST 内部（跳过 4 字节 listType），线性遍历所有嵌套块
      pos = bodyStart + 4;
      continue;
    }
    if (id === 'strh' && currentStream) {
      const type = buf.toString('latin1', bodyStart, bodyStart + 4);
      const handler = buf.toString('latin1', bodyStart + 4, bodyStart + 8).replace(/\0/g, '');
      const scale = buf.readUInt32LE(bodyStart + 20);
      const rate = buf.readUInt32LE(bodyStart + 24);
      currentStream.type = type === 'vids' ? 'video' : type === 'auds' ? 'audio' : type === 'txts' ? 'subtitle' : type;
      currentStream.handler = handler;
      currentStream.scale = scale;
      currentStream.rate = rate;
    } else if (id === 'strf' && currentStream) {
      if (currentStream.type === 'video') {
        currentStream.width = buf.readUInt32LE(bodyStart + 4);
        currentStream.height = buf.readUInt32LE(bodyStart + 8);
        currentStream.bits = buf.readUInt16LE(bodyStart + 14);
        currentStream.compression = buf.toString('latin1', bodyStart + 16, bodyStart + 20).replace(/\0/g, '');
      } else if (currentStream.type === 'audio') {
        currentStream.formatTag = buf.readUInt16LE(bodyStart);
        currentStream.channels = buf.readUInt16LE(bodyStart + 2);
        currentStream.sampleRate = buf.readUInt32LE(bodyStart + 4);
        currentStream.avgBytes = buf.readUInt32LE(bodyStart + 8);
        currentStream.bits = buf.readUInt16LE(bodyStart + 14);
      }
    } else if (id === 'avih') {
      avih = {
        microSecPerFrame: buf.readUInt32LE(bodyStart),
        totalFrames: buf.readUInt32LE(bodyStart + 16),
        width: buf.readUInt32LE(bodyStart + 32),
        height: buf.readUInt32LE(bodyStart + 36),
        streams: buf.readUInt32LE(bodyStart + 24),
      };
    } else if (id === 'idx1') {
      break;
    }
    pos = bodyStart + size + (size % 2);
    if (pos > buf.length) break;
  }

  // 把 AVI 的四字符码 / wFormatTag 映射为可读编码名
  const vMap = { FMP4: 'MPEG-4', XVID: 'MPEG-4', DIVX: 'MPEG-4', DX50: 'MPEG-4', H264: 'H.264', X264: 'H.264', avc1: 'H.264', MJPG: 'MJPEG', VP80: 'VP8', VP90: 'VP9', HFYU: 'HuffYUV', FFV1: 'FFV1', MP42: 'MPEG-4', MP43: 'MS MPEG-4 v3', MPG4: 'MPEG-4', WMV3: 'WMV9', 'HEVC': 'HEVC' };
  const aMap = { 0x0001: 'PCM', 0x0003: 'IEEE Float', 0x0050: 'MPEG Audio', 0x0055: 'MP3', 0x00ff: 'AAC', 0x0160: 'WMA v1', 0x0161: 'WMA v2', 0x2000: 'AC-3', 0xf1ac: 'FLAC' };
  for (const s of streams) {
    if (s.type === 'video') {
      const code4 = s.compression || s.handler;
      s.codec = vMap[code4] || vMap[String(code4).toUpperCase()] || code4 || 'unknown';
    } else if (s.type === 'audio') {
      s.codec = aMap[s.formatTag] || s.handler || `格式 0x${Number(s.formatTag).toString(16)}`;
    }
  }

  if (avih) {
    const fps = avih.microSecPerFrame ? 1e6 / avih.microSecPerFrame : null;
    const total = avih.totalFrames;
    result.duration = fps && total ? total / fps : null;
    if (result.duration) result.bitrate = Math.round((r.size * 8) / result.duration);
    result.video = {
      codec: streams.find((s) => s.type === 'video')?.codec || 'unknown',
      width: avih.width,
      height: avih.height,
      fps: fps ? +fps.toFixed(3) : null,
      frames: total,
    };
    const a = streams.find((s) => s.type === 'audio');
    if (a) {
      result.audio = {
        codec: a.codec || 'PCM',
        channels: a.channels,
        sampleRate: a.sampleRate,
        bitsPerSample: a.bits,
        bitrate: a.avgBytes ? a.avgBytes * 8 : null,
      };
    }
  }
  let vi = 0;
  let ai = 0;
  for (const s of streams) {
    if (s.type === 'video') {
      const e = { index: vi++, type: 'video', codec: s.codec, width: s.width, height: s.height, default: true };
      result.tracks.push(e);
      if (!result.video) result.video = e;
    } else if (s.type === 'audio') {
      const e = { index: ai++, type: 'audio', codec: s.codec, channels: s.channels, sampleRate: s.sampleRate, default: true };
      result.tracks.push(e);
      if (!result.audio) result.audio = e;
    } else if (s.type === 'subtitle') {
      result.tracks.push({ index: 0, type: 'subtitle', codec: s.codec, default: false });
      result.subtitles.push({ type: 'embedded', index: 0, codec: s.codec, language: '', title: null });
    }
  }
  if (!result.video) result.kind = KIND_AUDIO;
  return finalize(result);
}

// ---------------------------------------------------------------------------
// FLV
// ---------------------------------------------------------------------------
async function parseFlv(r) {
  const result = {
    kind: KIND_VIDEO,
    container: 'Flash Video',
    containerShort: 'FLV',
    duration: null,
    bitrate: null,
    video: null,
    audio: null,
    tags: {},
    tracks: [],
    subtitles: [],
    cover: null,
    lyrics: null,
    warnings: [],
  };
  const buf = await r.read(0, Math.min(8 * 1024 * 1024, r.size));
  if (buf.toString('latin1', 0, 3) !== 'FLV') {
    result.warnings.push('不是合法的 FLV 文件');
    return finalize(result);
  }
  // FLV 头固定 9 字节，随后是 4 字节 PreviousTagSize0，第一个 tag 位于 dataOffset + 4
  let pos = buf.readUInt32BE(5) + 4;
  let guard = 0;
  let durationMs = null;
  let meta = {};
  while (pos + 11 <= buf.length && guard < 2000) {
    guard += 1;
    const type = buf[pos] & 0x1f;
    const dataSize = buf.readUIntBE(pos + 1, 3);
    const ts = buf.readUIntBE(pos + 4, 3);
    const bodyStart = pos + 11;
    const body = buf.subarray(bodyStart, bodyStart + dataSize);
    if (type === 18 && meta.__parsed !== true) {
      // 脚本数据：AMF0 解析 onMetaData
      try {
        meta = parseAmfMeta(body);
      } catch {
        /* ignore */
      }
    }
    if (type === 9 && !result.video && body.length > 2) {
      const info = parseFlvVideoTag(body);
      if (info) result.video = info;
    }
    if (type === 8 && !result.audio && body.length > 1) {
      const info = parseFlvAudioTag(body);
      if (info) result.audio = info;
    }
    if (meta.__parsed !== true) durationMs = durationMs || null;
    if (meta.duration && !durationMs) durationMs = Number(meta.duration) * 1000;
    pos = bodyStart + dataSize + 4;
    if (pos <= 0) break;
  }
  if (meta.duration) result.duration = Number(meta.duration);
  if (meta.bitrate) result.bitrate = Math.round(Number(meta.bitrate) * 1000);
  if (meta.width && meta.height && result.video) {
    result.video.width = Number(meta.width);
    result.video.height = Number(meta.height);
  }
  if (meta.framerate && result.video) result.video.fps = Number(meta.framerate);
  if (meta.audiosamplerate && result.audio) result.audio.sampleRate = Number(meta.audiosamplerate);
  if (meta.audiocodecid !== undefined && result.audio && !result.audio.codec) {
    result.audio.codec = { 2: 'MP3', 10: 'AAC', 0: 'PCM', 1: 'ADPCM' }[meta.audiocodecid] || `FLV 音频 ${meta.audiocodecid}`;
  }
  if (!result.duration && result.bitrate) result.duration = (r.size * 8) / result.bitrate;
  if (!result.bitrate && result.duration) result.bitrate = Math.round((r.size * 8) / result.duration);
  let vi = 0;
  let ai = 0;
  if (result.video) {
    Object.assign(result.video, { index: vi, type: 'video', default: true });
    result.tracks.push(result.video);
    vi += 1;
  }
  if (result.audio) {
    Object.assign(result.audio, { index: ai, type: 'audio', default: true });
    result.tracks.push(result.audio);
  }
  if (!result.video) result.kind = KIND_AUDIO;
  if (!result.video && !result.audio) result.warnings.push('未能从 FLV 标签解析出音视频参数');
  return finalize(result);
}

/**
 * AMF0 解析 onMetaData 脚本数据（FLV 的 duration / width / height / framerate / 编码 ID 等）。
 * 结构：[0x02 "onMetaData"][0x08 ECMA 数组：count(4) + (keyLen(2)+key+value)* + 0x000009]
 */
function parseAmfMeta(body) {
  let p = 0;
  const readUtf8 = (len) => {
    const s = body.toString('utf8', p, Math.min(body.length, p + len));
    p += len;
    return s;
  };
  const readVal = () => {
    if (p >= body.length) return null;
    const type = body[p];
    p += 1;
    switch (type) {
      case 0: {
        const v = body.readDoubleBE(p);
        p += 8;
        return v;
      }
      case 1:
        return Boolean(body[p++]);
      case 2: {
        const len = body.readUInt16BE(p);
        p += 2;
        return readUtf8(len);
      }
      case 3:
      case 8: {
        // 8 = ECMA Array（associative array）：先有 4 字节 count，随后与 Object 相同
        if (type === 8) p += 4;
        const obj = {};
        for (let i = 0; i < 512; i += 1) {
          if (p + 2 > body.length) break;
          const klen = body.readUInt16BE(p);
          p += 2;
          if (klen === 0) {
            p += 1; // object-end marker (0x09)
            break;
          }
          const key = readUtf8(klen);
          obj[key] = readVal();
        }
        return obj;
      }
      case 5:
      case 6:
        return null;
      case 10: {
        const count = body.readUInt32BE(p);
        p += 4;
        const arr = [];
        for (let i = 0; i < Math.min(count, 512); i += 1) arr.push(readVal());
        return arr;
      }
      case 11: {
        p += 10; // Date：double + int16 timezone
        return null;
      }
      case 12: {
        const len = body.readUInt32BE(p);
        p += 4;
        return readUtf8(len);
      }
      default:
        p = body.length;
        return null;
    }
  };
  try {
    // [0x02][len(2)]["onMetaData"] → 值从 1 + 2 + len 开始
    const nameLen = body.readUInt16BE(1);
    p = 1 + 2 + nameLen;
    const val = readVal();
    if (val && typeof val === 'object' && !Array.isArray(val)) return { ...val, __parsed: true };
  } catch {
    /* 损坏的脚本数据：忽略，由后续 tag 兜底 */
  }
  return {};
}

function parseFlvVideoTag(body) {
  const b = body[0];
  const codecId = b & 0x0f;
  const codecs = { 2: 'Sorenson H.263', 3: 'Screen Video', 4: 'VP6', 5: 'VP6 Alpha', 6: 'Screen Video 2', 7: 'AVC (H.264)', 12: 'HEVC' };
  let width = null;
  let height = null;
  if (codecId === 7 && body.length > 10) {
    // AVCDecoderConfigurationRecord → SPS 解析分辨率
    const spsInfo = parseAvcSps(body);
    if (spsInfo) {
      width = spsInfo.width;
      height = spsInfo.height;
    }
  }
  return { codec: codecs[codecId] || `FLV 视频 ${codecId}`, width, height, fps: null };
}

function parseFlvAudioTag(body) {
  const b = body[0];
  const soundFormat = (b >> 4) & 0x0f;
  const soundRate = (b >> 2) & 0x03;
  const rates = [5512, 11025, 22050, 44100];
  const channels = b & 0x01 ? 2 : 1;
  const formats = { 0: 'PCM', 1: 'ADPCM', 2: 'MP3', 3: 'PCM', 4: 'Nellymoser', 5: 'Nellymoser', 6: 'Nellymoser', 7: 'G.711 A-law', 8: 'G.711 μ-law', 10: 'AAC', 11: 'Speex' };
  let sampleRate = rates[soundRate];
  if (soundFormat === 10 && body.length > 10) {
    // AAC AudioSpecificConfig
    const rateIdx = (body[4 + 2] >> 2) & 0x0f;
    const aacRates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
    if (aacRates[rateIdx]) sampleRate = aacRates[rateIdx];
  }
  return { codec: formats[soundFormat] || `FLV 音频 ${soundFormat}`, sampleRate, channels };
}

/** 极简 H.264 SPS 解析：只取宽高 */
function parseAvcSps(buf) {
  try {
    let p = 5; // 跳过 version/profile/compat/level/lengthSize
    const numSps = buf[p] & 0x1f;
    p += 1;
    if (!numSps) return null;
    const spsLen = buf.readUInt16BE(p);
    p += 2;
    const sps = buf.subarray(p, p + spsLen);
    return parseSps(sps);
  } catch {
    return null;
  }
}

function parseSps(sps) {
  // 去掉 emulation prevention bytes
  const rbsp = [];
  let zeros = 0;
  for (const byte of sps) {
    if (zeros >= 2 && byte === 0x03) {
      zeros = 0;
      continue;
    }
    rbsp.push(byte);
    if (byte === 0) zeros += 1;
    else zeros = 0;
  }
  const bits = [];
  for (const byte of rbsp) for (let i = 7; i >= 0; i -= 1) bits.push((byte >> i) & 1);
  let idx = 0;
  const ue = () => {
    let lz = 0;
    while (idx < bits.length && bits[idx] === 0) {
      lz += 1;
      idx += 1;
    }
    idx += 1;
    let v = 0;
    for (let i = 0; i < lz; i += 1) v = (v << 1) | bits[idx++];
    return (1 << lz) - 1 + v;
  };
  const se = () => {
    const v = ue();
    return v % 2 === 0 ? -(v / 2) : (v + 1) / 2;
  };
  try {
    idx = 0;
    idx += 8; // profile_idc
    idx += 8; // constraint flags
    idx += 8; // level_idc
    ue();
    const chroma = ue();
    if (chroma === 3) idx += 1;
    ue();
    ue();
    idx += 1;
    const widthMb = ue() + 1;
    const heightMap = ue() + 1;
    const frameMbsOnly = bits[idx];
    idx += 1;
    if (frameMbsOnly === 0) idx += 1;
    idx += 1;
    const cropL = ue();
    const cropR = ue();
    const cropT = ue();
    const cropB = ue();
    const cropUnitX = chroma === 1 || chroma === 2 ? 2 : 1;
    const cropUnitY = (frameMbsOnly === 1 ? 1 : 2) * (chroma === 1 ? 2 : 1);
    const width = widthMb * 16 - (cropL + cropR) * cropUnitX;
    const height = (frameMbsOnly === 1 ? 1 : 2) * heightMap * 16 - (cropT + cropB) * cropUnitY;
    return width > 0 && height > 0 ? { width, height } : null;
  } catch {
    return null;
  }
  void se;
}

// ---------------------------------------------------------------------------
// ASF / WMV / WMA
// ---------------------------------------------------------------------------
const ASF_GUID = {
  header: '75b22630-668e-11cf-a6d9-00aa0062ce6c',
  // 注意：GUID 按 ASF 的混合端序解析（前三个字段小端），此值由原始字节计算得到
  fileProps: '8cabdca1-a947-11cf-8ee4-00c00c205365',
  streamProps: 'b7dc0791-a9b7-11cf-8ee6-00c00c205365',
  audioProps: 'f8699e40-5b4d-11cf-a8fd-00805f5c442b',
  videoProps: 'bc19efc0-5b4d-11cf-a8fd-00805f5c442b',
  contentDesc: '75b22633-668e-11cf-a6d9-00aa0062ce6c',
  extendedContent: 'd2d0a440-e307-11d2-97f0-00a0c95ea850',
  headerExtension: '5fbf03b5-a92e-11cf-8ee3-00c00c205365',
  metadata: 'c5f8cbea-5baf-4877-8467-aa8c44fa4cca',
};

function guidToString(buf, offset) {
  const b = buf.subarray(offset, offset + 16);
  if (b.length < 16) return '';
  const hex = (n) => n.toString(16).padStart(2, '0');
  const data1 = b.readUInt32LE(0).toString(16).padStart(8, '0');
  const data2 = b.readUInt16LE(4).toString(16).padStart(4, '0');
  const data3 = b.readUInt16LE(6).toString(16).padStart(4, '0');
  const rest = [...b.subarray(8)].map(hex).join('');
  return `${data1}-${data2}-${data3}-${rest.slice(0, 4)}-${rest.slice(4)}`;
}

async function parseAsf(r) {
  const result = {
    kind: KIND_AUDIO,
    container: 'ASF',
    containerShort: 'ASF',
    duration: null,
    bitrate: null,
    video: null,
    audio: null,
    tags: {},
    tracks: [],
    subtitles: [],
    cover: null,
    lyrics: null,
    warnings: [],
    extraTags: {},
  };
  const buf = await r.read(0, Math.min(4 * 1024 * 1024, r.size));
  if (buf.length < 30 || guidToString(buf, 0) !== ASF_GUID.header) {
    result.warnings.push('不是合法的 ASF/WMV 文件');
    return finalize(result);
  }
  const headerSize = Number(buf.readBigUInt64LE(16));
  const wmvCodecs = {
    WMV1: 'WMV7', WMV2: 'WMV8', WMV3: 'WMV9', WMVA: 'WMV9 Advanced', WVC1: 'VC-1',
    'MP4S': 'MPEG-4', M4S2: 'MPEG-4', 'H264': 'H.264',
  };
  const wmaCodecs = {
    0x0161: 'WMA v2', 0x0162: 'WMA Pro', 0x0163: 'WMA Lossless', 0x000a: 'WMA Voice', 0x0055: 'MP3',
    0x0001: 'PCM', 0x0160: 'WMA v1', 0x0164: 'WMA Voice',
  };
  let pos = 30;
  let videoInfo = null;
  let audioInfo = null;
  let title = null;
  while (pos + 24 <= Math.min(headerSize, buf.length)) {
    const guid = guidToString(buf, pos);
    const size = Number(buf.readBigUInt64LE(pos + 16));
    if (size < 24) break;
    const bodyStart = pos + 24;
    if (guid === ASF_GUID.fileProps && buf.length >= bodyStart + 80) {
      const playDuration = Number(buf.readBigUInt64LE(bodyStart + 40));
      result.duration = playDuration / 1e7;
      const preroll = Number(buf.readBigUInt64LE(bodyStart + 56)) / 1000;
      if (preroll) result.duration = Math.max(0, result.duration - preroll);
    } else if (guid === ASF_GUID.streamProps) {
      const streamType = guidToString(buf, bodyStart);
      // Stream Properties 数据区：StreamType(16) + ErrorCorrectionType(16) + TimeOffset(8)
      //                          + TypeSpecificLen(4) + ErrorCorrectionLen(4) + Flags(2) + Reserved(4) = 54 字节
      const typeLen = buf.readUInt32LE(bodyStart + 16 + 16 + 8);
      const typeStart = bodyStart + 54;
      if (typeStart + 4 > buf.length) {
        pos = bodyStart + (size - 24);
        continue;
      }
      if (streamType.startsWith('f8699e40')) {
        // WAVEFORMATEX：wFormatTag(2) nChannels(2) nSamplesPerSec(4) nAvgBytesPerSec(4) nBlockAlign(2) wBitsPerSample(2)
        const code = typeLen >= 2 ? buf.readUInt16LE(typeStart) : 0;
        const channels = typeLen >= 4 ? buf.readUInt16LE(typeStart + 2) : 0;
        const rate = typeLen >= 8 ? buf.readUInt32LE(typeStart + 4) : 0;
        const bytesRate = typeLen >= 12 ? buf.readUInt32LE(typeStart + 8) : 0;
        const bits = typeLen >= 16 ? buf.readUInt16LE(typeStart + 14) : 0;
        audioInfo = { codec: wmaCodecs[code] || `WMA (0x${code.toString(16)})`, channels, sampleRate: rate, bitsPerSample: bits, bitrate: bytesRate * 8 };
      } else if (streamType.startsWith('bc19efc0')) {
        // Video Type-Specific Data：EncodedImageWidth(4) @0, Height(4) @4, ReservedFlags(1) @8, FormatDataSize(2) @9,
        // 之后是 BITMAPINFOHEADER：biWidth(4) @15, biHeight(4) @19, biCompression FourCC(4) @27
        const w = typeLen >= 19 && typeStart + 19 <= buf.length ? buf.readUInt32LE(typeStart + 15) : 0;
        const h = typeLen >= 23 && typeStart + 23 <= buf.length ? buf.readUInt32LE(typeStart + 19) : 0;
        const codecStr = typeLen >= 31 ? buf.toString('latin1', typeStart + 27, typeStart + 31).replace(/[^\x20-\x7e]/g, '').trim() : '';
        const bytesRate = typeLen >= 4 ? buf.readUInt32LE(typeStart) : 0;
        videoInfo = { codec: wmvCodecs[codecStr] || codecStr || 'WMV', width: w, height: h, bitrate: bytesRate * 8 };
        result.kind = KIND_VIDEO;
      }
    } else if (guid === ASF_GUID.contentDesc && buf.length >= bodyStart + 10) {
      // 5 个 uint16 长度（Title, Author, Copyright, Description, Rating）后依次是 UTF-16LE 字符串
      const lens = [];
      for (let i = 0; i < 5; i += 1) lens.push(buf.readUInt16LE(bodyStart + i * 2));
      let p = bodyStart + 10;
      const strs = lens.map((len) => {
        const s = buf.toString('utf16le', p, Math.min(buf.length, p + len)).replace(/\0+$/, '');
        p += len;
        return s;
      });
      if (strs[0]) title = strs[0];
      if (strs[1]) result.tags.artist = strs[1];
      if (strs[2]) result.extraTags.copyright = strs[2];
      if (strs[3]) result.tags.comment = strs[3];
    } else if (guid === ASF_GUID.extendedContent) {
      // 扩展内容：WM/ 开头的描述记录
      try {
        const count = buf.readUInt16LE(bodyStart);
        let p = bodyStart + 2;
        for (let i = 0; i < count && p + 4 <= buf.length; i += 1) {
          const nameLen = buf.readUInt16LE(p);
          p += 2;
          const name = buf.toString('utf16le', p, p + nameLen).replace(/\0+$/, '');
          p += nameLen;
          const valType = buf.readUInt16LE(p);
          p += 2;
          const valLen = buf.readUInt16LE(p);
          p += 2;
          const rawVal = buf.subarray(p, p + valLen);
          p += valLen;
          let val = rawVal.toString('utf16le').replace(/\0+$/, '');
          if (valType !== 0) val = rawVal.readUInt32LE(0);
          if (name && val !== '') {
            const key = name.replace(/^WM\//, '').toUpperCase();
            if (key === 'ALBUMTITLE') result.tags.album = result.tags.album || val;
            else if (key === 'YEAR') result.tags.year = parseInt(val, 10) || result.tags.year;
            else if (key === 'GENRE') result.tags.genre = result.tags.genre || val;
            else if (key === 'TRACKNUMBER') result.tags.track = result.tags.track || String(val);
            else result.extraTags[name] = val;
          }
        }
      } catch {
        /* ignore */
      }
    }
    pos = bodyStart + (size - 24);
  }
  if (title) result.tags.title = title;
  if (result.duration) result.bitrate = Math.round((r.size * 8) / result.duration);
  if (videoInfo) {
    videoInfo.index = 0;
    videoInfo.type = 'video';
    videoInfo.default = true;
    result.video = videoInfo;
    result.tracks.push(videoInfo);
  }
  if (audioInfo) {
    audioInfo.index = 0;
    audioInfo.type = 'audio';
    audioInfo.default = true;
    result.audio = audioInfo;
    result.tracks.push(audioInfo);
  }
  result.container = result.kind === KIND_VIDEO ? 'ASF (Windows Media Video)' : 'ASF (Windows Media Audio)';
  result.containerShort = result.kind === KIND_VIDEO ? 'WMV' : 'WMA';
  return finalize(result);
}

// ---------------------------------------------------------------------------
// MPEG-TS
// ---------------------------------------------------------------------------
async function parseTs(r) {
  const result = {
    kind: KIND_VIDEO,
    container: 'MPEG-TS',
    containerShort: 'TS',
    duration: null,
    bitrate: null,
    video: null,
    audio: null,
    tags: {},
    tracks: [],
    subtitles: [],
    cover: null,
    lyrics: null,
    warnings: [],
    extraTags: {},
  };
  // 同步字节定位
  const head = await r.read(0, 4096);
  let sync = -1;
  for (let i = 0; i < 2000 && i + 188 < head.length; i += 1) {
    if (head[i] === 0x47 && head[i + 188] === 0x47 && head[i + 376] === 0x47) {
      sync = i;
      break;
    }
  }
  if (sync < 0) {
    result.warnings.push('未找到 TS 同步字节（可能不是 MPEG-TS 文件）');
    return finalize(result);
  }
  const pmtPid = { value: null };
  const streams = new Map();
  const windowSize = Math.min(8 * 1024 * 1024, r.size);
  const buf = await r.read(sync, windowSize);
  let pcrFirst = null;
  let pcrLast = null;
  for (let p = 0; p + 188 <= buf.length; p += 188) {
    if (buf[p] !== 0x47) continue;
    const pid = ((buf[p + 1] & 0x1f) << 8) | buf[p + 2];
    const payloadStart = (buf[p + 1] & 0x40) !== 0;
    const adaptation = (buf[p + 3] >> 4) & 0x03;
    let offset = p + 4;
    if (adaptation === 2) continue;
    if (adaptation === 3) {
      const afl = buf[p + 4];
      if (afl > 0 && (buf[p + 5] & 0x10)) {
        // PCR：33bit base（9kHz 单位）+ 6bit 保留 + 9bit extension（27MHz 单位）
        const base = buf.readUInt32BE(p + 6) * 2 + (buf[p + 10] >> 7);
        const ext = ((buf[p + 10] & 0x01) << 8) | buf[p + 11];
        const pcr = base * 300 + ext; // 27 MHz
        if (pcrFirst == null) pcrFirst = pcr;
        pcrLast = pcr;
      }
      offset = p + 5 + afl;
    }
    if (!payloadStart || offset + 3 > p + 188) continue;
    // PSI section 以 pointer_field 开头，真正的表从 offset + 1 + pointer 开始
    const pointer = buf[offset];
    const t0 = offset + 1 + pointer;
    if (t0 + 3 > p + 188) continue;
    const tableId = buf[t0];
    if (pid === 0) {
      if (tableId !== 0x00) continue;
      const sectionLength = ((buf[t0 + 1] & 0x0f) << 8) | buf[t0 + 2];
      const sectionEnd = Math.min(t0 + 3 + sectionLength, p + 188);
      let q = t0 + 8;
      while (q + 4 <= sectionEnd) {
        const programNumber = buf.readUInt16BE(q);
        const candidate = buf.readUInt16BE(q + 2) & 0x1fff;
        if (programNumber !== 0) {
          pmtPid.value = candidate;
          break;
        }
        q += 4;
      }
    } else if (pmtPid.value === pid && tableId === 0x02) {
      const sectionLen = ((buf[t0 + 1] & 0x0f) << 8) | buf[t0 + 2];
      const sectionEnd = Math.min(t0 + 3 + sectionLen, p + 188);
      const progInfoLen = buf.readUInt16BE(t0 + 10) & 0x0fff;
      let q = t0 + 12 + progInfoLen;
      while (q + 5 <= sectionEnd) {
        const streamType = buf[q];
        const esPid = buf.readUInt16BE(q + 1) & 0x1fff;
        const esInfoLen = buf.readUInt16BE(q + 3) & 0x0fff;
        if (!streams.has(esPid)) {
          streams.set(esPid, { streamType, esInfoLen, entries: [], samples: [] });
        }
        q += 5 + esInfoLen;
      }
    } else if (streams.has(pid)) {
      const s = streams.get(pid);
      // 语言描述符在 PMT 的 esInfo 里，这里后续统一解析
      if (payloadStart && s.samples.length < 4) s.samples.push(offset);
      if (s.entries.length < 1) s.entries.push(p);
    }
  }
  if (pcrFirst != null && pcrLast != null) {
    result.duration = Math.max(0, (pcrLast - pcrFirst) / 27000000);
    if (result.duration > 0) result.bitrate = Math.round((r.size * 8) / result.duration);
  }
  const streamTypes = {
    0x01: 'MPEG-1 Video', 0x02: 'MPEG-2 Video', 0x03: 'MPEG-1 Audio', 0x04: 'MPEG-2 Audio',
    0x0f: 'AAC (ADTS)', 0x10: 'MPEG-4 Video', 0x11: 'AAC (LATM)', 0x1b: 'AVC (H.264)', 0x24: 'HEVC (H.265)',
    0x81: 'AC-3', 0x87: 'E-AC-3', 0x86: 'DTS', 0x82: 'DTS', 0x90: 'PGS 字幕', 0x06: '私有数据(PGS/AC3)',
  };
  let vi = 0;
  let ai = 0;
  let si = 0;
  for (const [pid, s] of streams) {
    const codec = streamTypes[s.streamType] || `StreamType 0x${s.streamType.toString(16)}`;
    const isSub = s.streamType === 0x90 || /PGS|字幕/.test(codec);
    if (isSub) {
      result.tracks.push({ index: si++, type: 'subtitle', codec, pid });
      result.subtitles.push({ type: 'embedded', index: si - 1, codec, language: '', title: `PID ${pid}` });
    } else if ([0x03, 0x04, 0x0f, 0x11, 0x81, 0x87, 0x86, 0x82].includes(s.streamType)) {
      const entry = { index: ai++, type: 'audio', codec, pid, default: ai === 1, sampleRate: null, channels: null };
      if (s.streamType === 0x0f || s.streamType === 0x11) {
        // AAC ADTS：在 PES 载荷前 32 字节内寻找 ADTS 同步字，解析采样率与声道
        const off = s.samples[0];
        if (off != null) {
          const limit = Math.min(off + 32, buf.length - 9);
          for (let i = off; i < limit; i += 1) {
            if (buf[i] === 0xff && (buf[i + 1] & 0xf6) === 0xf0) {
              const freqIdx = (buf[i + 2] >> 2) & 0x0f;
              const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
              if (rates[freqIdx]) {
                entry.sampleRate = rates[freqIdx];
                entry.channels = ((buf[i + 2] & 0x01) << 2) | (buf[i + 3] >> 6);
                break;
              }
            }
          }
        }
      } else if (s.streamType === 0x03 || s.streamType === 0x04) {
        // MPEG-1/2 audio 帧头分析
        if (s.samples.length) {
          const off = s.samples[0];
          const h = parseMp3FrameHeader(buf, off);
          if (h) {
            entry.sampleRate = h.sampleRate;
            entry.channels = h.channels;
          }
        }
      }
      result.tracks.push(entry);
      if (!result.audio) result.audio = entry;
    } else {
      const entry = { index: vi++, type: 'video', codec, pid, default: vi === 1, width: null, height: null, fps: null };
      result.tracks.push(entry);
      if (!result.video) result.video = entry;
    }
  }
  if (!result.video) result.kind = KIND_AUDIO;
  if (!streams.size) result.warnings.push('未解析到 PMT 节目表，轨道信息缺失');
  if (result.duration == null) result.warnings.push('未检测到 PCR，无法计算时长');
  return finalize(result);
}

// ---------------------------------------------------------------------------
// APE v2 标签（MP3/其他文件尾部）
// ---------------------------------------------------------------------------
function parseApeTag(buf) {
  const footerIdx = buf.lastIndexOf(ByteBuffer.from('APETAGEX', 'latin1'));
  if (footerIdx < 0) return null;
  const version = buf.readUInt32LE(footerIdx + 8);
  const tagSize = buf.readUInt32LE(footerIdx + 12);
  const count = buf.readUInt32LE(footerIdx + 16);
  const flags = buf.readUInt32LE(footerIdx + 20);
  const hasHeader = Boolean(flags & 0x80000000);
  const start = footerIdx - tagSize + (hasHeader ? 0 : 32) - (hasHeader ? 32 : 0);
  let p = Math.max(0, footerIdx - tagSize + 0);
  // 项目区起点：footer 前的 tagSize 字节（不含 footer）
  p = footerIdx - tagSize;
  const tags = {};
  for (let i = 0; i < count && p + 8 < footerIdx; i += 1) {
    const valueLen = buf.readUInt32LE(p);
    const itemFlags = buf.readUInt32LE(p + 4);
    let q = p + 8;
    const zero = buf.indexOf(0, q);
    if (zero < 0 || zero > footerIdx) break;
    const key = buf.toString('latin1', q, zero);
    q = zero + 1;
    let value;
    if (itemFlags & 0x02) {
      value = buf.subarray(q, q + valueLen);
    } else {
      value = decodeText(buf.subarray(q, q + valueLen), 'utf-8').replace(/\0+$/, '');
    }
    tags[key] = value;
    p = q + valueLen;
  }
  return { version, tags, start };
}

// ---------------------------------------------------------------------------
// 统一收尾
// ---------------------------------------------------------------------------
function finalize(result) {
  const tags = result.tags || {};
  delete tags[''] ;
  for (const k of Object.keys(tags)) {
    if (tags[k] === '' || tags[k] == null) delete tags[k];
  }
  if (typeof tags.year === 'string') {
    const n = parseInt(tags.year.slice(0, 4), 10);
    tags.year = Number.isNaN(n) ? tags.year : n;
  }
  if (!result.tracks) result.tracks = [];
  if (!result.subtitles) result.subtitles = [];
  if (!result.warnings) result.warnings = [];
  result.video = result.video || null;
  result.audio = result.audio || null;
  if (result.video && !result.kind) result.kind = KIND_VIDEO;
  result.title = tags.title || null;
  result.artist = tags.artist || null;
  result.album = tags.album || null;
  return result;
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------
const SIGNATURE_TESTS = [
  { test: (b) => b.toString('latin1', 0, 4) === 'fLaC', type: 'flac' },
  { test: (b) => b.toString('latin1', 0, 4) === 'OggS', type: 'ogg' },
  { test: (b) => b.toString('latin1', 0, 3) === 'ID3', type: 'id3' },
  { test: (b) => b.toString('latin1', 0, 3) === 'FLV', type: 'flv' },
  { test: (b) => b.toString('latin1', 0, 4) === 'RIFF', type: 'riff' },
  { test: (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3, type: 'mkv' },
  { test: (b) => b.toString('latin1', 4, 8) === 'ftyp' || b.toString('latin1', 4, 8) === 'moov' || b.toString('latin1', 4, 8) === 'mdat', type: 'mp4' },
  { test: (b) => b.toString('latin1', 0, 4) === 'FORM', type: 'mp4' },
  { test: (b) => b.toString('latin1', 0, 4) === 'II*\u0000' || b.toString('latin1', 0, 4) === 'MM\u0000*', type: 'tiff' },
  { test: (b) => b[0] === 0x47 && b[188] === 0x47, type: 'ts' },
  { test: (b) => b.toString('latin1', 0, 4) === 'MThd', type: 'midi' },
  { test: (b) => b[0] === 0xff && (b[1] & 0xf6) === 0xf0, type: 'aac' },
];

function sniffType(buf, ext) {
  const hit = SIGNATURE_TESTS.find((t) => t.test(buf));
  if (hit) return hit.type;
  return null;
}

/**
 * 解析一个本地媒体文件。
 * @param {string} file 绝对路径
 * @returns {Promise<object>} 统一结构的解析结果
 */
async function parseByScript(source) {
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
        else result = { kind: KIND_AUDIO, container: `RIFF/${fmt.trim()}`, containerShort: fmt.trim(), tags: {}, tracks: [], subtitles: [], warnings: [`不支持的 RIFF 子类型 ${fmt.trim()}`] };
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
      const detail = result.warnings && result.warnings.length ? `（${result.warnings[0]}）` : '';
      throw Object.assign(new Error(`无法解析该文件：未找到有效的音视频轨道${detail}`), { code: 'CORRUPT_MEDIA' });
    }
    result.engine = 'builtin-web';
    return result;
  } catch (err) {
    throw err;
  }
}




/* 由 src/lib/subtitles.js 生成的浏览器版本（去除了 fs 相关函数） */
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


function toWebVTTText(text, ext) {
  const e = String(ext || '').toLowerCase();
  if (e === '.vtt' || e === 'vtt') return vttNormalize(text);
  if (e === '.ass' || e === '.ssa' || e === 'ass' || e === 'ssa') return assToVtt(text);
  return srtToVtt(text);
}

global.MediaCore = {
  VERSION: "1.0.0",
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
