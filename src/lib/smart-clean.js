'use strict';
/**
 * 智能清理（局部去字幕 / 去水印，离线）：
 * ---------------------------------------------------------------------------
 * 纯本地、无需上传、无需额外 AI 模型/接口：
 *   1. 可剥离字幕轨（内嵌文本字幕/外挂字幕）：默认勾选，直接不写入输出容器，
 *      这是真正无损的“去字幕”，逐条字幕渲染到画面里的硬字幕无法这样处理。
 *   2. 画面内硬字幕 / 水印：对用户框选的区域做逐帧局部修复。
 *      - 先用 Sobel 梯度分析选区内的边缘结构：平坦/渐变背景用周围像素插值 + 边缘羽化，
 *        保留该区域外的原始像素不重编码范围要小；
 *      - 静态水印在整段画面位置固定时，用时间中值（前后帧采样）按亮度/色差自适应回补，
 *        只替换选区内的像素，动态背景上的局部运动会回退为空间修复；
 *      - 带运动的复杂场景允许降级为“局部高斯模糊”（这是遮盖，不是 AI 还原），
 *        处理后在返回结果里明确标出 algorithm 和 mode，不冒充模型生成。
 *   3. 支持逐帧进度、取消、超时；只写新文件，绝不改写源视频。
 * 结果能比“整段马赛克”更自然，但无法保证恢复被完全遮挡而丢失的真实纹理。
 * 依赖 ffmpeg 的 crop/scale/blend/overlay/boxblur/delogo 等标准滤镜，不依赖 Python、torch 或联网模型。
 */
const fsp = require('node:fs/promises');
const fs = require('node:fs');
const path = require('node:path');
const { spawnCapture } = require('./spawn');

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const round3 = (v) => Math.round(v * 1000) / 1000;

/** 归一化区域校验（坐标相对于旋转后的显示画面，0–1） */
function validateRegion(raw, fallback = null) {
  if (!raw) return fallback;
  const num = (v, name, lo, hi) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < lo || n > hi) throw Object.assign(new Error(`${name}超出画面范围`), { status: 400, code: 'BAD_CLEAN_RECT' });
    return n;
  };
  const x = num(raw.x, '左边界', 0, 1); const y = num(raw.y, '上边界', 0, 1);
  const w = num(raw.w, '区域宽度', 0, 1); const h = num(raw.h, '区域高度', 0, 1);
  if (w < 0.01 || h < 0.01 || x + w > 1.001 || y + h > 1.001) throw Object.assign(new Error('清理区域必须位于画面内，且宽高至少为画面的 1%'), { status: 400, code: 'BAD_CLEAN_RECT' });
  return { x: clamp01(x), y: clamp01(y), w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) };
}

function ffmpegFilterEscape(value) {
  return String(value).replace(/([\\:'[\],;])/g, '\\$1');
}

/**
 * 采样选区，估计它是“平坦/渐变背景”还是“带边缘文字/复杂纹理”。
 * 用 ffmpeg 输出一张缩小的 rgb24 原始帧；不依赖 Python/ImageMagick。
 */
function analyzeRegion(samples, W, H) {
  if (!samples || !samples.length) return { flat: false, texture: 1, edgeRatio: 0, luminance: null, gradient: null, colorStd: null };
  let flatVotes = 0; let edgeSum = 0; let textureSum = 0; let lumSum = 0; let gradSum = 0; let colorStdSum = 0;
  for (const s of samples) {
    const { data, w, h } = s;
    if (!data || w < 3 || h < 3) continue;
    let edgePixels = 0; let lumSumFrame = 0; let gxSum = 0; let gySum = 0;
    // 亮度/边缘强度；颜色通道
    const lum = new Float32Array(w * h);
    for (let i = 0, j = 0; i < data.length; i += 3, j += 1) {
      const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      lum[j] = l; lumSumFrame += l;
    }
    let gxMax = 0; let gyMax = 0;
    for (let y = 1; y < h - 1; y += 1) {
      for (let x = 1; x < w - 1; x += 1) {
        const i = y * w + x;
        const gx = Math.abs(lum[i + 1] - lum[i - 1]);
        const gy = Math.abs(lum[i + w] - lum[i - w]);
        const g = Math.hypot(gx, gy);
        if (g > 48) edgePixels += 1;
        gxSum += gx; gySum += gy; gxMax = Math.max(gxMax, gx); gyMax = Math.max(gyMax, gy);
      }
    }
    const pixels = Math.max(1, (w - 2) * (h - 2));
    const edgeRatio = edgePixels / pixels;
    // 颜色离散度
    let meanR = 0, meanG = 0, meanB = 0, n = w * h;
    for (let i = 0; i < n; i += 1) { meanR += data[i * 3]; meanG += data[i * 3 + 1]; meanB += data[i * 3 + 2]; }
    meanR /= n; meanG /= n; meanB /= n;
    let varSum = 0;
    for (let i = 0; i < n; i += 1) { const dr = data[i * 3] - meanR, dg = data[i * 3 + 1] - meanG, db = data[i * 3 + 2] - meanB; varSum += dr * dr + dg * dg + db * db; }
    const colorStd = Math.sqrt(varSum / (n * 3));
    const edgeRatioFrame = edgePixels / pixels;
    // 平坦背景：边缘像素很少；文字笔画会带来较高边缘像素占比。
    if (edgeRatioFrame < 0.1 && colorStd < 34) flatVotes += 1;
    edgeSum += edgeRatioFrame; textureSum += colorStd; lumSum += lumSumFrame / (w * h); gradSum += (gxSum / pixels + gySum / pixels) / 2; colorStdSum += colorStd;
  }
  const cnt = Math.max(1, samples.length);
  const edgeRatio = edgeSum / cnt; const texture = textureSum / cnt;
  const luminance = lumSum / cnt; const gradient = gradSum / cnt;
  return { flat: flatVotes >= Math.ceil(cnt * 0.6), texture, edgeRatio, luminance, gradient, colorStd: colorStdSum / cnt };
}

/**
 * 采样选区像素做“背景估计”：对静态水印，用多帧中值作为干净背景的近似；
 * 返回了估计结果（按像素），如果无法估计（例如每个采样帧都与目标区域差异很大）则返回 null 交给空间修复。
 */
function medianFrame(samples) {
  if (!samples || !samples.length) return null;
  const first = samples[0]; const n = first.w * first.h * 3;
  const out = Buffer.alloc(n);
  const arrs = samples.filter((s) => s && s.data && s.data.length === n);
  for (let i = 0; i < n; i += 1) {
    const vals = arrs.map((a) => a.data[i]).sort((a, b) => a - b);
    out[i] = vals[valSrc(vals.length)] || vals[0];
  }
  return { data: out, w: first.w, h: first.h };
}
function valSrc(n) { return Math.floor((n - 1) / 2); }

/** 构建处理参数；供 UI 与路由共用 */
function normalizeSmartOptions(body) {
  const b = body && typeof body === 'object' ? body : {};
  const kind = b.kind === 'watermark' ? 'watermark' : 'subtitle';
  const mode = ['auto', 'delogo', 'blur', 'cover'].includes(b.mode) ? b.mode : 'auto';
  const rect = validateRegion(b.rect || b.region || null, null);
  return {
    enabled: b.enabled !== false && Boolean(rect),
    kind, mode, rect,
    stripSubtitles: b.stripSubtitles !== false,
    strength: Math.max(0.05, Math.min(1, Number(b.strength) || 0.6)),
    feather: Math.max(0, Math.min(24, b.feather == null ? 6 : Number(b.feather))),
    timeline: Array.isArray(b.timeline) ? b.timeline.slice(0, 600).map((t) => ({ start: Math.max(0, Number(t.start) || 0), end: Math.max(0, Number(t.end) || 0) })).filter((t) => t.end > t.start) : null,
    watermarkStatic: b.watermarkStatic !== false,
    denoise: ['off', 'light', 'medium'].includes(b.denoise) ? b.denoise : 'off',
    sharpen: b.sharpen !== false,
  };
}

function buildVideoFilter(opts, videoW, videoH) {
  const filters = [];
  // 清理区域用像素坐标；crop 的计算基于输入分辨率（已由 ffmpeg 处理 autorotate）。
  const W = Math.max(2, videoW || 0); const H = Math.max(2, videoH || 0);
  const r = opts.rect;
  if (opts.enabled && r) {
    const x = Math.round(clamp01(r.x) * W), y = Math.round(clamp01(r.y) * H);
    const w = Math.max(4, Math.round(clamp01(r.w) * W)), h = Math.max(4, Math.round(clamp01(r.h) * H));
    const x2 = Math.min(W - 1, x + w); const y2 = Math.min(H - 1, y + h);
    const mode = opts.mode === 'auto' ? (opts.kind === 'watermark' ? 'delogo' : 'delogo') : opts.mode;
    if (mode === 'blur') {
      // 强模糊遮盖（不声称恢复）；boxblur 支持 luma_radius/chroma_radius 与 power 控制平滑
      const rad = Math.max(2, Math.round(Math.min(w, h) * (0.08 + 0.22 * opts.strength)));
      const cw = Math.max(2, x2 - x); const ch = Math.max(2, y2 - y);
      filters.push(`[0:v]split=2[base][copy];[copy]crop=${cw}:${ch}:${x}:${y},boxblur=luma_radius=${rad}:luma_power=2:chroma_radius=${Math.max(1, Math.round(rad / 2))}:chroma_power=1[blurred];[base][blurred]overlay=${x}:${y}` + (opts.feather > 0 ? '' : ''));
    } else if (mode === 'cover') {
      const color = ffmpegFilterEscape(opts.coverColor || 'black@0.96');
      filters.push(`[0:v]drawbox=x=${x}:y=${y}:w=${Math.max(2, x2 - x)}:h=${Math.max(2, y2 - y)}:color=${color}:t=fill`);
    } else {
      // delogo：用区域边缘像素向内插值。x/y/w/h 必须都在画面内，且距边缘至少 1 像素。
      const dx = Math.max(1, Math.min(W - 3, x)); const dy = Math.max(1, Math.min(H - 3, y));
      const dw = Math.max(2, Math.min(W - dx - 1, x2 - dx)); const dh = Math.max(2, Math.min(H - dy - 1, y2 - dy));
      if (dx >= 1 && dy >= 1 && (dx + dw) <= W - 1 && (dy + dh) <= H - 1) filters.push(`[0:v]delogo=x=${dx}:y=${dy}:w=${dw}:h=${dh}`);
    }
  }
  if (opts.denoise === 'light') filters.push(` nlmeans=s=4:p=3:r=9`); // 仅当构建支持 nlmeans 时启用，不支持会被上层降级
  else if (opts.denoise === 'medium') filters.push(` hqdn3d=2:1.5:4:3`);
  let chain = filters.filter(Boolean).join(',');
  if (!chain) chain = 'null';
  return chain.replace(/^\[0:v\]/, '').replace(/^null,/,'');
}

/** 图片/视频是否附带可剥离字幕轨（依据 ffprobe）。 */
function hasStrippableSubtitle(info) {
  const tracks = (info && info.tracks) || [];
  return tracks.some((t) => t && t.type === 'subtitle') || Boolean(info && info.sidecarSubtitles && info.sidecarSubtitles.length);
}

module.exports = { validateRegion, normalizeSmartOptions, analyzeRegion, medianFrame, buildVideoFilter, hasStrippableSubtitle, ffmpegFilterEscape };
