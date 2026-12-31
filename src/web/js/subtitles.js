/* 浏览器端字幕转换：把用户从本机选择的 .srt / .ass / .ssa / .vtt 统一转换为 WebVTT。
   全部在内存中完成，不上传任何内容。 */

function normalizeNewlines(text) {
  return String(text).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function srtToVtt(text) {
  const src = normalizeNewlines(text).trim();
  const body = src
    .split('\n')
    .map((line) => (/^\s*\d+\s*$/.test(line) ? line.trim() : line.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{1,3})/g, '$1.$2')))
    .join('\n');
  return `WEBVTT\n\n${body}\n`;
}

function assTimeToVtt(t) {
  const m = String(t).trim().match(/^(\d+):(\d{2}):(\d{2})[.:](\d{1,3})$/);
  if (!m) return '00:00:00.000';
  return `${m[1].padStart(2, '0')}:${m[2]}:${m[3]}.${m[4].padEnd(3, '0')}`;
}

export function assToVtt(text) {
  const lines = normalizeNewlines(text).split('\n');
  const out = ['WEBVTT', ''];
  let inEvents = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^\[events\]/i.test(line)) {
      inEvents = true;
      continue;
    }
    if (/^\[[^\]]+\]/.test(line)) {
      inEvents = false;
      continue;
    }
    if (!inEvents || !/^dialogue\s*:/i.test(line)) continue;
    const payload = line.slice(line.indexOf(':') + 1);
    const parts = payload.split(',');
    if (parts.length < 10) continue;
    const start = assTimeToVtt(parts[1]);
    const end = assTimeToVtt(parts[2]);
    const clean = parts
      .slice(9)
      .join(',')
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

export function vttNormalize(text) {
  const t = normalizeNewlines(text).replace(/^\uFEFF/, '');
  return /^\s*WEBVTT/.test(t) ? t : `WEBVTT\n\n${t}`;
}

/**
 * @param {string} text 文件文本
 * @param {string} filename 原始文件名（取扩展名）
 * @returns {{vtt:string, format:string}}
 */
export function convertSubtitleToVtt(text, filename) {
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.vtt')) return { vtt: vttNormalize(text), format: 'VTT' };
  if (lower.endsWith('.ass') || lower.endsWith('.ssa')) return { vtt: assToVtt(text), format: 'ASS/SSA → VTT' };
  if (lower.endsWith('.srt')) return { vtt: srtToVtt(text), format: 'SRT → VTT' };
  // 未知扩展名：按内容猜测
  if (/^\s*(\uFEFF?WEBVTT|WEBVTT)/.test(text)) return { vtt: vttNormalize(text), format: 'VTT' };
  if (/^\[script info\]/im.test(text) || /^dialogue\s*:/im.test(text)) return { vtt: assToVtt(text), format: 'ASS/SSA → VTT' };
  return { vtt: srtToVtt(text), format: 'SRT → VTT' };
}
