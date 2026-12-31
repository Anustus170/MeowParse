/* Pure geometry helpers for the MeowParse cut workbench (testable without DOM). */
(() => {
  'use strict';
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const round = (n, digits = 3) => Math.round(n * (10 ** digits)) / (10 ** digits);
  const MIN_SPAN = 0.1;
  function resizeRect(r, mode, nx, ny, keep = false) {
    nx = clamp01(nx); ny = clamp01(ny);
    let x = r.x, y = r.y, w = r.w, h = r.h;
    if (mode === 'move') {
      x = Math.max(0, Math.min(1 - w, r.x + nx)); y = Math.max(0, Math.min(1 - h, r.y + ny));
    } else {
      let l = r.x, t = r.y, rr = r.x + r.w, bb = r.y + r.h;
      if (mode.includes('w')) l = Math.min(nx, rr - MIN_SPAN);
      if (mode.includes('e')) rr = Math.max(nx, l + MIN_SPAN);
      if (mode.includes('n')) t = Math.min(ny, bb - MIN_SPAN);
      if (mode.includes('s')) bb = Math.max(ny, t + MIN_SPAN);
      w = rr - l; h = bb - t;
      if (keep) {
        const aspect = r.aspect || 1; const M = r.canvasAspect || 1;
        const fitX = (nh) => (nh * aspect) / M; const fitY = (nw) => (nw * M) / aspect;
        if (mode.includes('e') || mode.includes('w')) {
          h = Math.max(MIN_SPAN, Math.min(1, fitY(w)));
          if (mode.includes('w')) l = rr - w;
          if (mode.includes('n')) t = bb - h;
          if (t < 0) { t = 0; h = Math.min(h, bb); w = Math.min(rr, fitX(h)); l = rr - w; }
          if (t + h > 1) { h = 1 - t; w = Math.min(rr, fitX(h)); l = rr - w; }
          if (l < 0) { l = 0; w = Math.max(MIN_SPAN, Math.min(rr, w)); h = fitY(w); if (t + h > 1) t = 1 - h; }
        } else {
          w = Math.max(MIN_SPAN, Math.min(1, fitX(h))); const center = l + w / 2; l = Math.max(0, Math.min(1 - w, center - w / 2));
          if (mode.includes('n')) t = bb - h;
          if (t < 0) { t = Math.max(0, bb - h); h = Math.min(bb, h); /* fit height to width */ w = Math.max(MIN_SPAN, Math.min(1, fitX(h))); l = Math.max(0, Math.min(1 - w, center - w / 2)); }
        }
      }
      if (l < 0) { l = 0; w = rr; }
      if (t < 0) { t = 0; h = bb; }
      x = l; y = t;
    }
    w = Math.max(0.02, Math.min(1 - clamp01(x), w)); h = Math.max(0.02, Math.min(1 - clamp01(y), h));
    return { x: round(clamp01(x)), y: round(clamp01(y)), w: round(w), h: round(h) };
  }
  function moveRange(which, nx, total, curStart, curEnd) {
    if (!(total > 0)) return { start: curStart, end: curEnd };
    const t = clamp01(nx) * total;
    if (which === 'start') return { start: Math.max(0, Math.min(curEnd - MIN_SPAN, t)), end: curEnd };
    if (which === 'end') return { start: curStart, end: Math.min(total, Math.max(curStart + MIN_SPAN, t)) };
    return { start: curStart, end: curEnd };
  }
  function slideRange(delta, total, curStart, curEnd) {
    const span = curEnd - curStart; if (!(total > 0) || span >= total) return { start: 0, end: total };
    let s = curStart + delta * total; s = Math.max(0, Math.min(total - span, s));
    return { start: round(s), end: round(s + span) };
  }
  function validateRect(r) {
    if (!r) return '请先加载媒体';
    if (!(r.w >= 0.02 && r.h >= 0.02) || r.x < 0 || r.y < 0 || r.x + r.w > 1.001 || r.y + r.h > 1.001) return '裁剪区域必须在画面范围内（宽高至少 2%）';
    return '';
  }
  function tickLabels(duration) {
    const out = []; for (let i = 0; i < 5; i += 1) out.push(timeText((duration || 0) * i / 4));
    return out;
  }
  function outputSize(mediaW, mediaH, rect) {
    const even = (v) => Math.max(2, Math.floor(v / 2) * 2);
    return { w: even((mediaW || 0) * rect.w), h: even((mediaH || 0) * rect.h) };
  }
  function timeText(sec) { const s = Math.max(0, Number(sec) || 0); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const x = Math.floor(s % 60); return `${h ? h + ':' : ''}${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`; }
  window.MeowCut = { resizeRect, moveRange, slideRange, validateRect, tickLabels, outputSize, timeText, MIN_SPAN };
})();
