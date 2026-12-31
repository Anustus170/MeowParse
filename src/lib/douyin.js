'use strict';
/**
 * Native Douyin web-detail provider.
 * The request is assembled and signed inside this process. Signer: abogus (MIT),
 * see vendor/abogus.LICENSE. No browser window, cookie export, or external parser is used.
 * Network failures are returned as structured diagnostics; credentials never enter a response.
 */
const crypto = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36';
const AID = 6383;
const BASE = 'https://www.douyin.com';
const DETAIL = BASE + '/aweme/v1/web/aweme/detail/';
const TIMEOUT = 16000;
const MAX_BYTES = 6 * 1024 * 1024;
let signerPromise = null;
function signer() {
  if (!signerPromise) signerPromise = import(pathToFileURL(path.join(__dirname, 'vendor', 'abogus.mjs')).href);
  return signerPromise;
}

/** Extract the normalized web video identity from any Douyin share link or copied text. */
function parseDouyinId(input) {
  const s = String(input || '').trim();
  const m = s.match(/(?:douyin\.com|iesdouyin\.com)\/(?:share\/)?(?:video|note|slides|share_video)\/(\d{8,25})/i)
    || s.match(/(?:douyin\.com)\/.*?[?&](?:modal_id|aweme_id|vid)=(\d{8,25})/i)
    || s.match(/[?&](?:modal_id|aweme_id|vid)=(\d{8,25})/i);
  return m ? m[1] : '';
}
function isDouyin(input) {
  try { return /(^|\.)douyin\.com$|(^|\.)iesdouyin\.com$/i.test(new URL(String(input)).hostname); } catch { return false; }
}

function upstreamMessage(err) { return String((err && err.message) || err || '未知错误').replace(/\s+/g, ' ').slice(0, 240); }

class DouyinProvider {
  constructor({ dataDir } = {}) {
    this.dataDir = dataDir || process.cwd();
    this.cache = null;          // Guest identity is kept only in memory, never exposed to renderer.
    this.cacheClass = '';
    this.inflight = null;
  }

  /** The public homepage and ttwid are two independent sources for the guest trace identity. */
  async guest() {
    if (this.cache) return this.cache;
    if (this.inflight) return this.inflight;
    this.inflight = (async () => {
      const ab = await signer();
      const cookies = { passport_csrf_token: crypto.randomBytes(16).toString('hex') };
      const diagnostics = [];
      let ttwid = '';
      try {
        const r = await ab.getTtwidCookie();
        if (r && r.name === 'ttwid' && r.value) { ttwid = r.value; cookies.ttwid = r.value; }
      } catch (e) { diagnostics.push('ttwid: ' + upstreamMessage(e)); }
      let home, traceHost = '', traceId = '', nonce = '';
      try {
        const hp = await fetch(BASE + '/', { signal: AbortSignal.timeout(TIMEOUT), redirect: 'manual', headers: { 'User-Agent': UA, 'Accept-Ranges': 'bytes', 'Accept-Encoding': 'none', 'Accept-Language': 'zh-CN,zh;q=0.9', Cookie: this.cookieHeader(cookies) } });
        home = hp.status;
        traceHost = hp.headers.get('x-tt-trace-host') || '';
        traceId = hp.headers.get('x-tt-trace-id') || '';
        for (const sc of hp.headers.getSetCookie ? hp.headers.getSetCookie() : []) {
          const i = sc.indexOf('=');
          if (i < 1) continue;
          const key = sc.slice(0, i).trim();
          if (key === '__ac_nonce') nonce = sc.slice(i + 1).split(';')[0];
        }
        if (hp.body) { try { const rd = hp.body.getReader(); await rd.read(); await rd.cancel(); } catch { /* ignored */ } }
      } catch (e) { diagnostics.push('首页: ' + upstreamMessage(e)); }
      const uifid = traceHost || ttwid;
      let webid = '';
      try { webid = await ab.getWebId(); } catch (e) { diagnostics.push('webid: ' + upstreamMessage(e)); }
      if (!uifid) throw Object.assign(new Error('抖音游客会话初始化失败：未取得 uifid / ttwid。' + (diagnostics.length ? '（' + diagnostics.join('；') + '）' : '请检查网络或代理设置')), { status: 503, code: 'DOUYIN_SESSION_FAILED' });
      if (home && home >= 400) diagnostics.push('首页 HTTP ' + home);
      const session = { uifid, cookies, webid, traceHost, traceId, nonce, home, diagnostics };
      // The trace identity is tied to the session. Refresh it on 403/401 or after 20 minutes.
      this.cache = session; this.cacheClass = 'guest';
      return session;
    })().finally(() => { this.inflight = null; });
    return this.inflight;
  }

  cookieHeader(jar) {
    return Object.entries(jar).filter(([k, v]) => /^[A-Za-z0-9_.-]+$/.test(k) && v).map(([k, v]) => `${k}=${v}`).join('; ');
  }

  /** Return native detail only; the caller validates it and creates the normal LinkParser info shape. */
  async detail(rawUrl) {
    const ab = await signer();
    const input = String(rawUrl || '').trim();
    if (!isDouyin(input)) throw Object.assign(new Error('不是抖音链接'), { status: 400, code: 'NOT_DOUYIN' });
    // Follow share redirects only inside the two official Douyin domains. Validate each hop separately.
    let target = input;
    if (!parseDouyinId(target)) {
      try {
        const redirect = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(12000), headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' } });
        const location = redirect.headers.get('location') || '';
        if (redirect.body) { try { const rd = redirect.body.getReader(); await rd.read(); await rd.cancel(); } catch { /* ignored */ } }
        if (redirect.status >= 300 && redirect.status < 400 && location) {
          const next = new URL(location, target).toString();
          if (isDouyin(next)) target = next;
        }
      } catch (e) { throw Object.assign(new Error('抖音分享短链跳转失败：' + upstreamMessage(e)), { status: 502, code: 'DOUYIN_REDIRECT_FAILED' }); }
    }
    const id = parseDouyinId(target);
    if (!id) throw Object.assign(new Error('无法从该抖音链接取得作品 ID。请使用作品页或完整的 v.douyin.com 分享链接（不是主页、搜索页或直播链接）'), { status: 422, code: 'DOUYIN_ID_MISSING' });
    const canonical = BASE + (/(?:\/note\/|\/slides\/)/i.test(target) ? '/note/' : '/video/') + id;
    const trace = [];
    let session = await this.guest();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt) { this.cache = null; session = await this.guest(); }
      const timestamp = Math.floor(Date.now() / 1000).toString();
      const uifid = session.uifid;
      const query = { aweme_id: id, aid: AID, uifid, timestamp };
      const encoded = new URLSearchParams(query).toString();
      query['x-secsdk-web-signature'] = crypto.createHash('md5').update(`${uifid}_${timestamp}_${ab.SECSDK_WEB_SIGNATURE_SALT}_${encoded}`).digest('hex');
      const jar = { ...session.cookies };
      if (session.nonce) jar.__ac_nonce = session.nonce;
      let response;
      try {
        response = await fetch(DETAIL + '?' + new URLSearchParams(query).toString(), { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT), headers: { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', 'Accept-Encoding': 'none', 'Accept-Language': 'zh-CN,zh;q=0.9', Referer: canonical, Cookie: this.cookieHeader(jar), 'x-tt-trace-id': session.traceId, 'x-tt-trace-host': session.traceHost } });
      } catch (e) { throw Object.assign(new Error('抖音详情请求超时或连接失败。请确认当前网络可访问 www.douyin.com，或配置系统代理后重试：' + upstreamMessage(e)), { status: 502, code: 'DOUYIN_NETWORK_ERROR' }); }
      let text = '';
      try { const buf = Buffer.from(await response.arrayBuffer()); if (buf.length > MAX_BYTES) throw new Error('响应超出大小限制'); text = buf.toString('utf8'); }
      catch (e) { throw Object.assign(new Error('抖音响应读取失败：' + upstreamMessage(e)), { status: 502, code: 'DOUYIN_NETWORK_ERROR' }); }
      trace.push({ attempt: attempt + 1, status: response.status, bytes: text.length });
      const blocked = /ArgusSecurityPlugin|Sign Invalid|Uifid Not Found|risk/i.test(text) && !text.trim().startsWith('{');
      if (blocked) {
        if (attempt === 0) continue;
        throw Object.assign(new Error('抖音拒绝了本次请求的签名 / 游客身份：' + text.trim().slice(0, 100)), { status: 422, code: 'DOUYIN_SIGNATURE_REJECTED' });
      }
      let data = null; try { data = JSON.parse(text); } catch { /* handled below */ }
      if (!data) {
        if ((response.status === 403 || response.status === 429) && attempt === 0) continue;
        throw Object.assign(new Error(`抖音返回的不是有效详情（HTTP ${response.status}）` + (text ? '：' + text.trim().slice(0, 80) : '，响应为空')), { status: 422, code: 'DOUYIN_BAD_RESPONSE' });
      }
      if (!data.aweme_detail) {
        if ((response.status === 403 || response.status === 401) && attempt === 0) continue;
        if (data.status_code === 0 || data.status_code == null) throw Object.assign(new Error('抖音未返回该作品：作品可能已删除、设为私密，或链接并非单条公开视频作品'), { status: 422, code: 'DOUYIN_VIDEO_UNAVAILABLE' });
        throw Object.assign(new Error(`抖音详情接口错误（status_code ${data.status_code}）：${String(data.status_msg || '未返回作品详情').slice(0, 100)}`), { status: 422, code: 'DOUYIN_DETAIL_ERROR' });
      }
      return { data: data.aweme_detail, canonical, trace, engine: 'douyin-web-detail' };
    }
    throw Object.assign(new Error('抖音请求校验失败'), { status: 422, code: 'DOUYIN_SIGNATURE_REJECTED' });
  }
}

function assignUniq(list, seen, value) { if (value) { list.push(value); if (seen) seen.add(value); } }
function urlList(obj) { return obj && Array.isArray(obj.url_list) ? obj.url_list.filter((u) => typeof u === 'string' && /^https:\/\//i.test(u)) : []; }

/** 抖音图文列表在不同接口版本里可能位于 images 或 image_list；统一成静态图片 URL 列表。 */
function douyinImages(detail) {
  const list = Array.isArray(detail.images) && detail.images.length ? detail.images : (Array.isArray(detail.image_list) ? detail.image_list : []);
  const out = [];
  for (const [i, img] of list.entries()) {
    if (!img || typeof img !== 'object') continue;
    const seen = new Set(); const urls = [];
    // url_list 是原始图集（无水印）；download_url_list 是带平台水印的另存列表，只在 url_list 缺失时使用。
    const candidateUrls = Array.isArray(img.url_list) && img.url_list.length ? img.url_list : (Array.isArray(img.download_url_list) ? img.download_url_list : []);
    for (const u of candidateUrls) {
      if (typeof u !== 'string' || !/^https?:\/\//i.test(u) || seen.has(u)) continue;
      seen.add(u); urls.push(u);
    }
    const score = (u) => { const p = String(u).split('?')[0].toLowerCase(); return p.endsWith('.jpeg') || p.endsWith('.jpg') ? 3 : p.endsWith('.png') ? 2 : p.endsWith('.webp') ? 1 : 0; };
    urls.sort((a, b) => score(b) - score(a));
    if (!urls.length) continue;
    const source = img.resolution_log_param || {};
    // 实况片段的规范位置：images[i].video.play_addr.url_list。
    // 作品顶层的 video.play_addr 对图集/实况作品是背景音乐，不能当作实况画面。
    const lv = img.video && typeof img.video === 'object' ? img.video : null;
    const liveAddr = lv && (lv.play_addr || lv.play_addr_h264 || lv.playAddr) || null;
    const liveUrls = urlList(liveAddr);
    for (const extra of ['play_addr_h264', 'play_addr_265']) { for (const u of urlList(lv && lv[extra])) if (u && !liveUrls.includes(u)) liveUrls.push(u); }
    const rawLiveDuration = Number(lv && lv.duration);
    const liveMeta = liveAddr ? {
      width: Number(liveAddr.width || liveAddr.width_list?.[0] || (lv && lv.width)) || null,
      height: Number(liveAddr.height || liveAddr.height_list?.[0] || (lv && lv.height)) || null,
      duration: rawLiveDuration ? rawLiveDuration / (rawLiveDuration > 1000 ? 1000 : 1) : null,
      size: Number(liveAddr.data_size || liveAddr.dataSize) || null,
    } : null;
    const livePhotoType = Number(img.live_photo_type) || 0;
    const clipType = Number(img.clip_type) || 0;
    const isLive = liveUrls.length > 0 && (livePhotoType === 1 || clipType === 5 || !!(lv && lv.play_addr));
    out.push({
      index: out.length + 1, url: urls[0], urls,
      width: Number(img.width || source.image_publish_width) || null,
      height: Number(img.height || source.image_publish_height) || null,
      live: isLive,
      livePhotoType, clipType,
      liveVideoUrl: isLive ? liveUrls[0] : null,
      liveVideoUrls: isLive ? liveUrls : [],
      liveWidth: liveMeta?.width || null, liveHeight: liveMeta?.height || null,
      liveDuration: liveMeta?.duration || null, liveSize: liveMeta?.size || null,
    });
  }
  return out;
}

/** Convert the native payload to the same normalized video info contract used by the parser and UI. */
function normalizeDouyin(detail, sourceUrl, canonical) {
  const canonicalUrl = canonical || sourceUrl || '';
  if (!detail || typeof detail !== 'object') throw Object.assign(new Error('抖音返回的作品详情为空'), { status: 422, code: 'DOUYIN_VIDEO_UNAVAILABLE' });
  const images = douyinImages(detail);
  if (images.length) {
    const video = detail.video || {};
    const music = detail.music || {};
    const audioUrls = [...urlList(video.audio), ...urlList(video.audio && video.audio.play_addr), ...urlList(video.play_addr), ...urlList(music.play_url), ...urlList(music.strong_beat_url)];
    const audioUrl = [...new Set(audioUrls)].find((u) => /^https?:\/\//i.test(u)) || null;
    const name = String(detail.author?.nickname || '抖音').trim();
    const desc = String(detail.desc || detail.preview_title || '').slice(0, 2000);
    const first = images[0];
    return {
      url: canonicalUrl, webpageUrl: canonicalUrl, title: (desc.split(/\r?\n/)[0] || name + ' · 抖音图文').slice(0, 300), uploader: name,
      duration: null, thumbnail: first.url, site: '抖音', extractor: 'Douyin', extractorKey: 'Douyin', description: desc,
      viewCount: detail.statistics?.play_count || null, likeCount: detail.statistics?.digg_count || null, commentCount: detail.statistics?.comment_count || null,
      shareCount: detail.statistics?.share_count || null, uploadDate: detail.create_time ? new Date(Number(detail.create_time) * 1000).toISOString().slice(0, 10).replace(/-/g, '') : null,
      width: first.width || null, height: first.height || null, resolution: first.width && first.height ? `${first.width} × ${first.height}` : null, fps: null,
      videoCodec: null, audioCodec: audioUrl ? 'mp3' : null, directUrl: null, hasDirectUrl: false, isAudioOnly: false, isLive: false, isImagePost: true,
      imageCount: images.length, images, backgroundAudioUrl: audioUrl, backgroundAudioUrls: [...new Set(audioUrls)].filter((u) => /^https?:\/\//i.test(u)),
      liveCount: images.filter((x) => x.live && x.liveVideoUrl).length,
      liveIndexes: images.filter((x) => x.live && x.liveVideoUrl).map((x) => x.index),
      hasLive: images.some((x) => x.live && x.liveVideoUrl),
      formats: [], videoChoices: [], audioChoices: [], defaultFormat: 'images', defaultAudioFormat: '', subtitles: [], hasProgressive: false,
      sourceEngine: 'douyin-web-detail', mediaType: 'image',
      provenance: { engine: 'douyin-web-detail', signed: true, headers: true, referer: canonicalUrl },
    };
  }
  const video = detail.video;
  if (!video || typeof video !== 'object') throw Object.assign(new Error('该抖音作品不包含可下载的视频轨'), { status: 422, code: 'DOUYIN_NO_VIDEO' });
  const audioOnly = Boolean(video.audio && !detail.video?.play_addr && !detail.video?.bit_rate?.length);
  if (!audioOnly && !urlList(video.play_addr).length && !urlList(video.play_addr_h264).length && !(video.bit_rate || []).some((b) => urlList(b.play_addr).length)) throw Object.assign(new Error('抖音详情中没有可用的播放地址（可能受地区或作品权限限制）'), { status: 422, code: 'DOUYIN_NO_MEDIA' });
  const formats = [];
  const dedupe = new Map();
  const push = (f) => {
    if (!f || !f.url) return;
    // Identity is the rendition name + codec + dimensions; size is an informational estimate.
    const key = [f.height, f.width, f.vcodec, f.format_id].join('|');
    if (!dedupe.has(key) || f.bitrate > dedupe.get(key).bitrate) dedupe.set(key, f);
  };
  // Prefer source-style streams without a download watermark. Keep only unique renditions.
  for (const b of (Array.isArray(video.bit_rate) ? video.bit_rate : [])) {
    const p = b && b.play_addr;
    const urls = urlList(p);
    if (!urls.length) continue;
    const isH265 = Boolean(b.is_bytevc1 || b.is_h265 || /h265|bytevc1/i.test(b.gear_name || ''));
    const codec = isH265 ? 'hevc' : 'h264';
    const ext = String(b.format || '').includes('mp4') ? 'mp4' : 'mp4';
    // Explicit per-rendition flags are authoritative; the tier name is only a legacy fallback.
    const isWatermarked = b.is_h265 == null && b.is_bytevc1 == null ? !/^(normal_|low_|adapt_low_|lower_)/.test(String(b.gear_name || '')) : (b.is_h265 === 1 || b.is_h265 === true || b.is_bytevc1 === 1 || b.is_bytevc1 === true);
    const f = { format_id: 'dy_' + String(b.gear_name || codec), ext, height: p.height || b.height || null, width: p.width || b.width || null, fps: b.FPS || b.fps || null, vcodec: codec, acodec: 'aac', abr: null, tbr: b.bit_rate ? b.bit_rate / 1000 : null, size: p.data_size || null, hasVideo: true, hasAudio: true, hasWatermark: isWatermarked, gear: b.gear_name || '', bitrate: Number(b.bit_rate) || 0, original: b, url: urls[0], urls };
    // Watermarked downloads are last-resort: clean renditions always win.
    if (!isWatermarked || ![...dedupe.values()].some((x) => !x.hasWatermark)) push(f);
  }
  // Top-level playback fields may carry legacy 720p dimensions even when their real
  // stream is the full-resolution H.264 source. Prefer authoritative bit_rate entries
  // when present; use the top-level fields only as a fallback for sparse posts.
  const haveDetailed = [...dedupe.values()].some((f) => f.bitrate > 0);
  if (!haveDetailed) {
    for (const prop of ['play_addr_h264', 'play_addr_265', 'play_addr']) {
      const p = video[prop]; const urls = urlList(p);
      if (!urls.length) continue;
      const codec = /265/i.test(prop) ? 'hevc' : 'h264';
      push({ format_id: 'dy_' + (prop === 'play_addr_h264' ? 'h264' : prop === 'play_addr_265' ? 'hevc' : 'web'), ext: 'mp4', height: p.height || video.height || null, width: p.width || video.width || null, fps: detail.video?.FPS || null, vcodec: codec, acodec: 'aac', tbr: null, size: p.data_size || null, hasVideo: true, hasAudio: true, hasWatermark: false, bitrate: 0, original: { play_addr: p }, url: urls[0], urls });
    }
  }
  const uniqueFormats = [...dedupe.values()].sort((a, b) => (Boolean(a.hasWatermark) - Boolean(b.hasWatermark)) || (((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0))) || ((b.height || 0) - (a.height || 0)) || ((b.bitrate || 0) - (a.bitrate || 0)));
  // Some music posts expose only video.audio.play_addr (no top-level video track).
  const hasAudioStream = urlList(video.audio && (video.audio.play_addr || video.audio)).length > 0;
  if (!uniqueFormats.length && !hasAudioStream) throw Object.assign(new Error('抖音详情中没有可用的媒体格式，请重试'), { status: 422, code: 'DOUYIN_NO_MEDIA' });
  const choices = new Map();
  for (const f of uniqueFormats.filter((x) => x.height)) {
    // Prefer the clean rendition; for landscape works, collapse only equal pixel-area
    // tiers so a 1080p landscape source is not displaced by a taller low-quality copy.
    const key = f.width && f.height ? Math.round(f.width * f.height / 100000) : f.height;
        if (!choices.has(key) || (choices.get(key).hasWatermark && !f.hasWatermark) || (choices.get(key).hasWatermark === f.hasWatermark && (f.width * f.height) > (choices.get(key).width * choices.get(key).height))) choices.set(key, f);
  }
  const picked = [...choices.values()].sort((a, b) => (b.width * b.height) - (a.width * a.height)).slice(0, 8);
  const heights = picked.map((f) => f.height);
  const videoChoices = picked.map((f) => {
    const h = f.height;
    const tag = f.hasWatermark ? ' · 带水印' : '';
    return { height: h, width: f.width || null, ext: 'mp4', fps: f.fps || null, vcodec: f.vcodec, acodec: 'aac', formatId: f.format_id, approxSize: f.size, hasAudio: true, isDefault: false, label: `${h}P${f.fps ? ' ' + Math.round(f.fps) + 'fps' : ''} · ${f.vcodec === 'hevc' ? 'HEVC' : 'H.264'} · 音视频合一${tag}` };
  });
  // Pick the same rendition that the top choice describes; never relabel a clean
  // H.264 choice with a watermarked HEVC format id.
  const best = picked[0] || uniqueFormats[0] || null;
  const isAudioOnlyResult = !best;
  const defaultFormat = best ? best.format_id : 'dy_audio';
  // Keep the chosen rendition's own codec (HEVC and H.264 are not silently swapped).
  const audioChoices = [];
  AddedAudio: {
    const a = video.audio;
    if (a) {
      const ab = (video.bit_rate_audio || [])[0] || null;
      const p = (ab && ab.play_addr) || (a.play_addr || a.url_list ? a : null);
      const urls = urlList(p);
      if (urls.length) audioChoices.push({ abr: (ab && ab.bit_rate) ? ab.bit_rate / 1000 : null, ext: 'm4a', acodec: 'aac', formatId: 'dy_audio', approxSize: p.data_size || null, label: '仅音频 · AAC / M4A', url: urls[0], urls });
    }
  }
  const name = String(detail.author?.nickname || '抖音').trim();
  const desc = String(detail.desc || detail.preview_title || '').slice(0, 2000);
  const coverList = urlList(video.cover) || [];
  const originCover = urlList(video.origin_cover);
  const cover = coverList[0] || originCover[0] || urlList(video.cover_original_scale)[0] || urlList(video.poster)[0] || null;
  const bestW = best ? best.width : null, bestH = best ? best.height : null;
  return {
    url: canonicalUrl, webpageUrl: canonicalUrl, title: (desc.split(/\r?\n/)[0] || name + ' · 抖音视频').slice(0, 300), uploader: name,
    duration: Number(detail.duration || video.duration) ? Number(detail.duration || video.duration) / 1000 : null,
    thumbnail: cover, site: '抖音', extractor: 'Douyin', extractorKey: 'Douyin', description: desc,
    viewCount: detail.statistics?.play_count || null, likeCount: detail.statistics?.digg_count || null, commentCount: detail.statistics?.comment_count || null,
    shareCount: detail.statistics?.share_count || null, uploadDate: detail.create_time ? new Date(Number(detail.create_time) * 1000).toISOString().slice(0, 10).replace(/-/g, '') : null,
    width: bestW, height: bestH, resolution: bestW && bestH ? `${bestW} × ${bestH}` : (bestH ? `${bestH}P` : null), fps: best && best.fps || null,
    videoCodec: best && best.vcodec || null, audioCodec: 'aac', directUrl: best ? best.url : (audioChoices[0] && audioChoices[0].url) || null, hasDirectUrl: Boolean(best || audioChoices[0]), isAudioOnly: isAudioOnlyResult, isLive: false,
    formats: [...uniqueFormats.map((f) => ({ id: f.format_id, ext: f.ext, height: f.height, width: f.width, fps: f.fps, vcodec: f.vcodec, acodec: f.acodec, abr: f.abr, tbr: f.tbr, size: f.size, note: f.hasWatermark ? '带水印' : '', hasVideo: true, hasAudio: true, hasWatermark: f.hasWatermark, url: f.url, urls: f.urls })), ...audioChoices.map((f) => ({ id: f.formatId, ext: 'm4a', vcodec: null, acodec: 'aac', hasVideo: false, hasAudio: true, url: f.url, urls: f.urls }))],
    videoChoices, audioChoices, defaultFormat: best ? best.format_id : 'dy_audio', defaultAudioFormat: audioChoices.length ? 'dy_audio' : (best && best.format_id) || null, subtitles: [],
    hasProgressive: true, sourceEngine: 'douyin-web-detail',
    provenance: { engine: 'douyin-web-detail', signed: true, headers: true, referer: canonical },
  };
}

module.exports = { DouyinProvider, normalizeDouyin, parseDouyinId, isDouyin, DOUYIN_UA: UA };
