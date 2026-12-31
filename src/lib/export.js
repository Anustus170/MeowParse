'use strict';
/**
 * 导出：JSON / CSV
 * ---------------------------------------------------------------------------
 * CSV 采用 RFC4180 规则（字段内逗号、引号、换行都会转义），并在开头写入 UTF-8 BOM，
 * 以保证 Excel 在中文 Windows 上不会乱码。导出内容与详情面板展示字段一一对应。
 */
const fs = require('node:fs');

const CSV_COLUMNS = [
  ['id', 'ID'],
  ['fileName', '文件名'],
  ['rel', '相对路径'],
  ['abspath', '绝对路径'],
  ['kind', '类型'],
  ['status', '状态'],
  ['error', '错误'],
  ['title', '标题'],
  ['artist', '歌手/演员'],
  ['album', '专辑'],
  ['albumArtist', '专辑艺术家'],
  ['year', '年份'],
  ['genre', '流派'],
  ['track', '曲目号'],
  ['comment', '注释'],
  ['composer', '作曲'],
  ['duration', '时长(秒)'],
  ['durationHuman', '时长'],
  ['bitrate', '总码率(bps)'],
  ['container', '容器'],
  ['videoCodec', '视频编码'],
  ['width', '宽'],
  ['height', '高'],
  ['resolution', '分辨率'],
  ['fps', '帧率'],
  ['vBitrate', '视频码率(bps)'],
  ['pixFmt', '像素格式'],
  ['colorSpace', '色彩空间'],
  ['rotation', '旋转'],
  ['audioCodec', '音频编码'],
  ['sampleRate', '采样率(Hz)'],
  ['channels', '声道数'],
  ['bitsPerSample', '位深'],
  ['aBitrate', '音频码率(bps)'],
  ['nrTracks', '轨道总数'],
  ['nrSubtitles', '字幕数'],
  ['subtitleLanguages', '内嵌字幕语言'],
  ['subtitleFiles', '外挂字幕'],
  ['hasCover', '有封面'],
  ['hasEmbeddedLyrics', '内嵌歌词'],
  ['hasLrc', '外挂LRC'],
  ['probeEngine', '解析引擎'],
  ['favorite', '收藏'],
  ['playCount', '播放次数'],
  ['addedAt', '添加时间'],
  ['size', '大小(字节)'],
];

function humanDuration(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '';
  const s = Math.floor(sec % 60);
  const m = Math.floor((sec / 60) % 60);
  const h = Math.floor(sec / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/** 单条媒体记录 → 扁平对象（界面与导出共用同一套字段命名） */
function flattenItem(item) {
  const out = {};
  for (const [key, label] of CSV_COLUMNS) {
    let v;
    switch (key) {
      case 'resolution':
        v = item.width && item.height ? `${item.width}×${item.height}` : '';
        break;
      case 'durationHuman':
        v = humanDuration(item.duration);
        break;
      case 'subtitleLanguages':
        v = (item.subtitleLanguages || []).join(' / ');
        break;
      case 'subtitleFiles':
        v = (item.subtitleFiles || []).map((s) => s.name).join(' / ');
        break;
      case 'hasCover':
      case 'hasEmbeddedLyrics':
      case 'hasLrc':
      case 'favorite':
        v = item[key] ? '是' : '否';
        break;
      case 'addedAt':
        v = item.addedAt ? new Date(item.addedAt).toISOString() : '';
        break;
      default:
        v = item[key] != null ? item[key] : '';
    }
    out[key] = v;
  }
  out.__labels = Object.fromEntries(CSV_COLUMNS.map(([k, l]) => [k, l]));
  return out;
}

function csvEscape(value) {
  if (value == null) return '';
  const s = String(value);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function toCsv(items) {
  const rows = [];
  rows.push(CSV_COLUMNS.map(([, label]) => csvEscape(label)).join(','));
  for (const item of items) {
    const flat = flattenItem(item);
    rows.push(CSV_COLUMNS.map(([key]) => csvEscape(flat[key])).join(','));
  }
  // BOM：让 Excel 识别 UTF-8
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}

/** 完整 JSON：包含技术参数、标签、轨道、字幕、警告、封面信息 */
function toJson(payload) {
  return `${JSON.stringify(payload, null, 2)}\n`;
}

module.exports = { CSV_COLUMNS, flattenItem, toCsv, toJson, humanDuration };
