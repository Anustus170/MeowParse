'use strict';
/**
 * 链接解析（Link Parser）核心模块
 * ---------------------------------------------------------------------------
 * 借助 yt-dlp（https://github.com/yt-dlp/yt-dlp，Unlicense）解析并下载网络视频/音频：
 *   - 支持 1800+ 站点：YouTube、Bilibili、抖音、快手、小红书、微博、Vimeo、Dailymotion、Twitter/X、
 *     Instagram、TikTok、SoundCloud、Bandcamp、Twitch、优酷、腾讯视频、爱奇艺、芒果TV、网易云音乐、QQ音乐 等
 *     （实际可用性取决于站点反爬策略、是否需要登录 Cookie、地区限制；请仅解析你有权下载的内容）。
 *   - 探测（probe）：`yt-dlp -J --skip-download` 返回标题、上传者、时长、封面、清晰度列表、字幕语言等。
 *   - 下载：`yt-dlp --newline -f <format> -P <dir> -o <name>.%(ext)s`，把 `[download]  x%` 解析为任务进度。
 *
 * 程序定位顺序：dataDir/bin/yt-dlp(.exe) → 环境变量 YTDLP_PATH → resources/bin → PATH → 项目 .cache-bin。
 * 与 ffmpeg 的关系：高画质通常是「视频流 + 音频流」分离，yt-dlp 会调用 ffmpeg 合并；未安装 ffmpeg 时自动降级为
 * 单个渐进式格式（画质较低但音画俱全）。下载完成后由 library 重新解析入库，可直接在 MediaScope 中播放。
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnCapture } = require('./spawn');
const { DouyinProvider, normalizeDouyin, isDouyin, parseDouyinId, DOUYIN_UA } = require('./douyin');

const EXE = process.platform === 'win32' ? '.exe' : '';
const MAX_URL_LENGTH = 2048;

/** 校验用户输入的链接：仅允许 http/https，拒绝内网/回环/元数据地址（防止 SSRF 读取本机服务） */
function validateUrl(input) {
  const raw = String(input == null ? '' : input).trim();
  if (!raw) throw Object.assign(new Error('请输入视频或音乐链接'), { status: 400, code: 'EMPTY_URL' });
  if (raw.length > MAX_URL_LENGTH) throw Object.assign(new Error('链接过长'), { status: 400, code: 'URL_TOO_LONG' });
  let u;
  try { u = new URL(raw); } catch { throw Object.assign(new Error('链接格式不正确，请粘贴完整的 http(s) 网址'), { status: 400, code: 'BAD_URL' }); }
  if (!/^https?:$/.test(u.protocol)) throw Object.assign(new Error('只支持 http / https 链接'), { status: 400, code: 'BAD_PROTOCOL' });
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const blocked = host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')
    || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) || /^0\./.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host === '::1' || /^fe80:/i.test(host) || /^fc|^fd/i.test(host) || /^::ffff:127\./i.test(host);
  if (blocked || !host.includes('.')) throw Object.assign(new Error('出于安全考虑，不支持解析本机、局域网或内网地址'), { status: 400, code: 'BLOCKED_HOST' });
  return u.toString();
}

/** 从常见站点链接/分享文本中提取第一个 http(s) 链接 */
function extractUrlFromText(text) {
  const m = String(text || '').match(/https?:\/\/[^\s"'<>，。！？、）)】]+/i);
  return m ? m[0].replace(/[.,;!?]+$/, '') : '';
}

/**
 * 把响应体流式写入磁盘，避免图片/实况/音频整块 arrayBuffer 常驻内存。
 * 返回 { size, type }；超过上限或写入失败时删除半成品。
 */
async function downloadToFile(url, headers, dest, { maxBytes = 80 * 1024 * 1024, minBytes = 1, timeoutMs = 30000, validateResponse = null } = {}) {
  const r = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const type = String(r.headers.get('content-type') || '');
  if (validateResponse) validateResponse(r, type);
  const len = Number(r.headers.get('content-length') || 0);
  if (len > maxBytes) throw new Error(`内容超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`);
  let handle = null;
  try {
    handle = await fsp.open(dest, 'w');
    let size = 0;
    if (r.body && typeof r.body.getReader === 'function') {
      const reader = r.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || !value.byteLength) continue;
          size += value.byteLength;
          if (size > maxBytes) { try { await reader.cancel(); } catch { /* ignore */ } throw new Error(`内容超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`); }
          await handle.write(Buffer.from(value));
        }
      } finally { try { reader.releaseLock(); } catch { /* ignore */ } }
    } else {
      const buf = Buffer.from(await r.arrayBuffer());
      size = buf.length;
      if (size > maxBytes) throw new Error(`内容超过 ${Math.round(maxBytes / 1024 / 1024)}MB 上限`);
      await handle.write(buf);
    }
    await handle.close(); handle = null;
    if (size < minBytes) throw new Error('返回的内容为空或无效');
    return { size, type };
  } catch (err) {
    try { if (handle) await handle.close(); } catch { /* ignore */ }
    await fsp.rm(dest, { force: true }).catch(() => {});
    throw err;
  }
}

/** 站点友好名称（用于界面展示，未收录的用 yt-dlp extractor 名） */
const SITE_NAMES = {
  youtube: 'YouTube', bilibili: '哔哩哔哩', douyin: '抖音', tiktok: 'TikTok', kuaishou: '快手', xiaohongshu: '小红书', weibo: '微博',
  twitter: 'X / Twitter', instagram: 'Instagram', facebook: 'Facebook', vimeo: 'Vimeo', dailymotion: 'Dailymotion', twitch: 'Twitch',
  soundcloud: 'SoundCloud', bandcamp: 'Bandcamp', youku: '优酷', tudou: '土豆', iqiyi: '爱奇艺', qq: '腾讯视频', mgtv: '芒果TV',
  netease: '网易云音乐', qqmusic: 'QQ 音乐', kugou: '酷狗音乐', kuwo: '酷我音乐', migu: '咪咕音乐', ximalaya: '喜马拉雅',
  acfun: 'AcFun', baidu: '百度', zhihu: '知乎', reddit: 'Reddit', ted: 'TED', archiveorg: 'Internet Archive', cctv: '央视网', ixigua: '西瓜视频', huya: '虎牙', douyu: '斗鱼', bilibili_space: '哔哩哔哩',
};
function siteName(extractor, url) {
  const key = String(extractor || '').toLowerCase().replace(/\s+/g, '');
  if (SITE_NAMES[key]) return SITE_NAMES[key];
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    const base = host.split('.').slice(-2, -1)[0];
    if (SITE_NAMES[base]) return SITE_NAMES[base];
    return extractor || host;
  } catch { return extractor || ''; }
}

/** 查找 yt-dlp 可执行文件 */
function locate({ dataDir, appRoot } = {}) {
  const os = require('node:os');
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
  try { const td = dataDir ? path.join(dataDir, 'tmp') : path.join(os.tmpdir(), 'mediascope-ytdlp'); fs.mkdirSync(td, { recursive: true }); env.TEMP = td; env.TMP = td; env.TMPDIR = td; } catch { /* ignore */ }
  const candidates = [];
  if (process.env.YTDLP_PATH) candidates.push(process.env.YTDLP_PATH);
  if (dataDir) { candidates.push(path.join(dataDir, 'bin', `yt-dlp${EXE}`)); candidates.push(path.join(dataDir, 'bin', 'yt-dlp.exe')); }
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'bin', `yt-dlp${EXE}`));
  // Electron 主进程在打包布局下会把应用包的 resources 目录写入该环境变量（process.resourcesPath 在 Electron 中指向运行时自己的目录）
  if (process.env.MEOWPARSE_RESOURCES_DIR) candidates.push(path.join(process.env.MEOWPARSE_RESOURCES_DIR, 'bin', `yt-dlp${EXE}`));
  if (appRoot) { candidates.push(path.join(appRoot, 'data', 'bin', `yt-dlp${EXE}`)); candidates.push(path.join(appRoot, 'resources', 'bin', `yt-dlp${EXE}`)); candidates.push(path.join(appRoot, '.cache-bin', `yt-dlp${EXE}`)); }
  candidates.push(`yt-dlp${EXE}`);
  // 显式指定 YTDLP_PATH 时严格只使用该路径（便于部署/测试强制禁用或切换版本），不回退到其它位置
  if (process.env.YTDLP_PATH) candidates.length = 0, candidates.push(process.env.YTDLP_PATH);
  for (const c of candidates) {
    try {
      if (!c.includes(path.sep) && !c.includes('/') && !path.isAbsolute(c)) {
        // PATH 中的裸命令名：仅当显式要求时采用（避免误用未知来源）；这里通过 --version 探测确认
        const r = require('./spawn').spawnSyncCapture(c, ['--version'], { timeoutMs: 8000, env });
        if (r && r.status === 0 && /^\d{4}\.\d{2}\.\d{2}/.test(String(r.stdout || '').trim())) return { path: c, version: String(r.stdout).trim() };
        continue;
      }
      if (!fs.existsSync(c)) continue;
      const r = require('./spawn').spawnSyncCapture(c, ['--version'], { timeoutMs: 8000, env });
      if (r && r.status === 0 && /^\d{4}\.\d{2}\.\d{2}/.test(String(r.stdout || '').trim())) return { path: c, version: String(r.stdout).trim() };
    } catch { /* 尝试下一个 */ }
  }
  return null;
}

class LinkParser {
  constructor({ dataDir, ffmpeg, appRoot } = {}) {
    this.dataDir = dataDir || process.cwd();
    this.appRoot = appRoot || path.resolve(__dirname, '..', '..');
    this.ffmpeg = ffmpeg || null;
    this.bin = null;
    this.version = null;
    this.refresh();
    this.douyin = new DouyinProvider({ dataDir });
    /** @type {Map<string, {id,url,status,progress,message,result,error,filePath,fileSize,format,createdAt,finishedAt,kind,title,site,thumbnail,pid,proc}>} */
    this.tasks = new Map();
    /** 下载队列：同一时间最多 2 个任务，其余排队 */
    this.queue = [];
    this.activeCount = 0;
    this.maxConcurrent = 2;
  }

  refresh() {
    const found = locate({ dataDir: this.dataDir, appRoot: this.appRoot });
    this.bin = found ? found.path : null;
    this.version = found ? found.version : null;
    return this.status();
  }

  status() {
    const ffOk = Boolean(this.ffmpeg && this.ffmpeg.ffmpeg);
    return {
      available: Boolean(this.bin), version: this.version, path: this.bin ? path.basename(this.bin) : null,
      ffmpeg: ffOk,
      guide: this.bin ? [] : [
        '未找到 yt-dlp。可运行：winget install --id yt-dlp.yt-dlp -e',
        '或下载 yt-dlp.exe（https://github.com/yt-dlp/yt-dlp/releases）放入数据目录的 data\\bin 后点击「重新检测」',
        '也可设置环境变量 YTDLP_PATH 指向可执行文件',
      ],
      supportedHint: '支持 YouTube、B站、抖音、快手、小红书、微博、Vimeo、Twitch、SoundCloud 等 1800+ 站点（取决于站点策略与网络）',
    };
  }

  /** 子进程运行环境：确保 yt-dlp 能找到 ffmpeg，并把 Python 临时目录指向可写位置 */
  childEnv() {
    const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
    const tmpDir = path.join(this.dataDir, 'tmp');
    try { fs.mkdirSync(tmpDir, { recursive: true }); env.TEMP = tmpDir; env.TMP = tmpDir; env.TMPDIR = tmpDir; } catch { /* ignore */ }
    const ff = this.ffmpeg && this.ffmpeg.ffmpeg;
    if (ff) {
      const dir = path.dirname(ff);
      const cur = env.PATH || env.Path || '';
      const key = process.platform === 'win32' && !('PATH' in env) && 'Path' in env ? 'Path' : 'PATH';
      if (!String(cur).split(path.delimiter).includes(dir)) env[key] = `${dir}${path.delimiter}${cur}`;
    }
    return env;
  }

  run(args, { timeoutMs = 120000, onStdout, onStderr } = {}) {
    if (!this.bin) throw Object.assign(new Error('未找到 yt-dlp：请先安装 yt-dlp 或将其放入 data\\bin 后重试'), { status: 503, code: 'NO_YTDLP' });
    const cap = spawnCapture(this.bin, args, { onStdout, onStderr, env: this.childEnv() });
    let timer = null;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => { try { cap.kill('SIGKILL'); } catch { /* ignore */ } resolve({ code: -1, stdout: '', stderr: 'TIMEOUT', timeout: true }); }, timeoutMs); });
    return Promise.race([cap.promise, timeout]).finally(() => { clearTimeout(timer); });
  }

  /** 把 yt-dlp 的 stderr 错误转成中文友好提示 */
  friendlyError(stderr, code) {
    const raw = String(stderr || '');
    if (/TIMEOUT/.test(raw) && code === -1) return '解析超时：站点响应过慢或网络不可用，请稍后重试';
    if (/Unsupported URL/i.test(raw)) return '暂不支持该链接：yt-dlp 没有匹配的站点解析器，请确认链接完整有效';
    if (/Video unavailable|This video is unavailable|has been removed|404|Not Found/i.test(raw) && /youtube|unavailable/i.test(raw)) return '视频不可用或已被删除（可能受地区限制）';
    if (/Sign in to confirm|not a bot|Login required|login required|Please log in|cookies/i.test(raw)) return '站点要求登录或人机验证：可在电脑浏览器登录后使用「Cookie 文件」功能，或稍后重试';
    if (/geo.?restrict|not available in your country|地区/i.test(raw)) return '该内容有地区限制，当前网络无法访问';
    if (/Unable to download webpage|Failed to resolve|getaddrinfo|Name or service not known|Temporary failure in name resolution|Connection refused|Network is unreachable|timed out/i.test(raw)) return '网络连接失败：无法访问该站点，请检查网络或代理设置';
    if (/DRM|drm protected|widevine/i.test(raw)) return '该内容受 DRM 版权保护，无法下载';
    if (/Requested format is not available/i.test(raw)) return '所选清晰度/格式不可用，请重新探测后选择其他清晰度';
    if (/ffmpeg|ffprobe/i.test(raw) && /not installed|not found/i.test(raw)) return '缺少 ffmpeg，无法合并或转换该格式';
    if (/SSL|UNEXPECTED_EOF|Connection reset|Remote end closed|IncompleteRead|Read timed out|Temporary failure|Unable to download/i.test(raw)) return '网络连接中断：下载源响应不稳定，请稍后重试（可能是站点限速、CDN 波动或需要代理）';
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const errLine = lines.filter((l) => /^ERROR:/i.test(l)).pop() || lines[lines.length - 1] || '';
    return errLine ? errLine.replace(/^ERROR:\s*/i, '').slice(0, 300) : '解析失败，请确认链接有效且网络可用';
  }

  /**
   * 探测链接：返回结构化媒体信息
   * @returns {Promise<{url,title,uploader,duration,thumbnail,site,extractor,webpageUrl,description,viewCount,uploadDate,isPlaylist,formats,audioFormats,defaultFormat,defaultAudioFormat,subtitles}>}
   */
  async probe(rawUrl) {
    const url = validateUrl(rawUrl);
    // 抖音网页详情接口要求当前的 secsdk URL 签名；优先走内置签名链路，
    // 不依赖可能滞后的 yt-dlp 抖音 extractor。
    if (isDouyin(url) && process.env.MEOWPARSE_DOUYIN_MODE !== 'ytdlp') {
      try {
        const d = await this.douyin.detail(url);
        return normalizeDouyin(d.data, url, d.canonical);
      } catch (nativeErr) {
        if (!this.bin) throw nativeErr;
        try { return await this._probeYtdlp(url); } catch (ytErr) {
          const e = Object.assign(new Error(`抖音解析失败：${nativeErr.message}${parseDouyinId(url) ? '' : '；通用解析器：' + ytErr.message}`), { status: nativeErr.status || 422, code: nativeErr.code || 'DOUYIN_PROBE_FAILED', cause: nativeErr });
          e.iteration = { native: nativeErr.code || nativeErr.message, ytdlp: ytErr.code || ytErr.message };
          throw e;
        }
      }
    }
    return this._probeYtdlp(url);
  }

  async _probeYtdlp(url) {
    if (!this.bin) throw Object.assign(new Error('未找到 yt-dlp：请先安装 yt-dlp 或将其放入 data\\bin 后重试'), { status: 503, code: 'NO_YTDLP' });
    const args = ['--no-warnings', '--no-playlist', '--socket-timeout', '20', '-J', '--skip-download', url];
    const r = await this.run(args, { timeoutMs: 90000 });
    if (r.code !== 0) {
      const msg = this.friendlyError(r.stderr || r.stdout, r.code);
      const raw = String(r.stderr || r.stdout || '');
      const code = /Unsupported URL/i.test(raw) ? 'UNSUPPORTED_URL'
        : /Requested format is not available/i.test(raw) ? 'FORMAT_UNAVAILABLE'
          : /TIMEOUT/.test(raw) && r.code === -1 ? 'PROBE_TIMEOUT'
            : /Sign in to confirm|not a bot|Login required|Please log in|cookies/i.test(raw) ? 'LOGIN_OR_CAPTCHA_REQUIRED'
              : /Unable to download webpage|Failed to resolve|getaddrinfo|Network is unreachable|timed out/i.test(raw) ? 'NETWORK_ERROR'
                : /Video unavailable|This video is unavailable|has been removed/i.test(raw) ? 'VIDEO_UNAVAILABLE'
                  : 'PROBE_FAILED';
      throw Object.assign(new Error(msg), { status: 422, code });
    }
    let info;
    try { info = JSON.parse(r.stdout); } catch { throw Object.assign(new Error('解析结果无法识别：yt-dlp 返回了意外的内容'), { status: 502, code: 'BAD_PROBE_OUTPUT' }); }
    if (info._type === 'playlist' && Array.isArray(info.entries) && info.entries.length) info = info.entries.find(Boolean) || info;
    const result = this.normalizeInfo(info, url);
    // 校验响应：必须有可用的媒体格式 / 直链，否则明确报错，避免返回空壳结果
    if (!result.directUrl && !(result.formats && result.formats.length)) {
      throw Object.assign(new Error('解析成功但未找到可用的媒体格式，请换一个链接或稍后重试'), { status: 422, code: 'NO_MEDIA_FORMATS' });
    }
    return result;
  }

  normalizeInfo(info, url) {
    const formats = Array.isArray(info.formats) ? info.formats : [];
    const hasVideo = (f) => f.vcodec && f.vcodec !== 'none';
    const hasAudio = (f) => f.acodec && f.acodec !== 'none';
    // 渐进式（音视频合一）格式
    const progressive = formats.filter((f) => hasVideo(f) && hasAudio(f) && f.protocol !== 'm3u8_native' && !/manifest|dash|m3u8/i.test(String(f.protocol || '')) && f.url);
    const videoOnly = formats.filter((f) => hasVideo(f) && !hasAudio(f) && f.url);
    const audioOnly = formats.filter((f) => hasAudio(f) && !hasVideo(f) && f.url);
    // 可选清晰度（去重：按高度取最优编码，优先 mp4/avc1 以保证浏览器可播）
    const heights = [...new Set(formats.filter(hasVideo).map((f) => f.height).filter((h) => Number(h) > 0))].sort((a, b) => b - a);
    const videoChoices = heights.slice(0, 8).map((h) => {
      const cands = formats.filter((f) => hasVideo(f) && f.height === h);
      const best = cands.find((f) => f.ext === 'mp4' && /^avc|h264/i.test(String(f.vcodec || ''))) || cands.find((f) => f.ext === 'mp4') || cands[0];
      const size = best.filesize || best.filesize_approx || null;
      return {
        height: h, width: best.width || null, ext: best.ext || 'mp4', fps: best.fps || null, vcodec: best.vcodec || null, acodec: best.acodec || null,
        formatId: best.format_id, approxSize: size, hasAudio: hasAudio(best), isDefault: false, label: `${h}P${best.fps && best.fps >= 50 ? ' ' + Math.round(best.fps) + 'fps' : ''}${best.ext ? ' · ' + String(best.ext).toUpperCase() : ''}${size ? ' · 约 ' + fmtSize(size) : ''}${hasAudio(best) ? '' : ' · 需合并音频'}`,
      };
    });
    // 音质选项
    const audioChoices = audioOnly.slice().sort((a, b) => (Number(b.abr) || 0) - (Number(a.abr) || 0)).slice(0, 5).map((a) => ({ abr: a.abr || null, ext: a.ext || 'm4a', acodec: a.acodec || null, formatId: a.format_id, approxSize: a.filesize || a.filesize_approx || null, label: `${a.ext ? String(a.ext).toUpperCase() : 'AUDIO'}${a.abr ? ' · ' + Math.round(a.abr) + ' kbps' : ''}${a.filesize || a.filesize_approx ? ' · 约 ' + fmtSize(a.filesize || a.filesize_approx) : ''}` }));
    // 默认格式选择
    let defaultFormat;
    if (progressive.length) {
      // 优先 720p 左右的渐进式 mp4（浏览器可直接播放）
      const sorted = progressive.filter((f) => f.ext === 'mp4').sort((a, b) => (b.height || 0) - (a.height || 0));
      const pick = sorted.find((f) => (f.height || 0) <= 720) || sorted[sorted.length - 1] || progressive[0];
      defaultFormat = pick.format_id;
    } else if (videoOnly.length) {
      // 分离流：交给 yt-dlp 选择「最优视频 + 最优音频」并合并
      const target = videoOnly.filter((f) => f.ext === 'mp4' && /^avc/i.test(String(f.vcodec || ''))).sort((a, b) => (b.height || 0) - (a.height || 0));
      defaultFormat = target.length ? `${target[0].format_id}+bestaudio` : 'bv*+ba/b';
    } else if (audioOnly.length) {
      // 纯音频媒体（SoundCloud、网易云单曲、B 站纯音乐等）
      defaultFormat = audioOnly.slice().sort((a, b) => (Number(b.abr) || 0) - (Number(a.abr) || 0))[0].format_id;
    } else {
      defaultFormat = 'bv*+ba/b';
    }
    const defaultAudio = audioOnly.length ? audioOnly.slice().sort((a, b) => (Number(b.abr) || 0) - (Number(a.abr) || 0))[0].format_id : 'ba/b';
    const isAudioOnly = !formats.some(hasVideo) && audioOnly.length > 0;
    const subtitles = Object.keys(info.subtitles || {}).slice(0, 12).map((lang) => ({ lang, name: (info.subtitles[lang] && info.subtitles[lang][0] && (info.subtitles[lang][0].name || lang)) || lang }));
    // 最佳视频规格（用于结果卡片展示分辨率 / 编码 / 帧率）
    const bestVideo = formats.filter(hasVideo).slice().sort((a, b) => (Number(b.height) || 0) - (Number(a.height) || 0) || (Number(b.tbr) || 0) - (Number(a.tbr) || 0))[0] || null;
    // 直链：优先返回渐进式（音视频合一）媒体地址，其次 yt-dlp 顶层 url，最后取任一可用格式地址
    const directUrl = (progressive[0] && progressive[0].url) || info.url || (formats.find((f) => f.url) && formats.find((f) => f.url).url) || null;
    const width = (bestVideo && bestVideo.width) || info.width || null;
    const height = (bestVideo && bestVideo.height) || info.height || null;
    const resolution = width && height ? `${width} × ${height}` : (height ? `${height}P` : (info.resolution || null));
    return {
      url, webpageUrl: info.webpage_url || url, title: info.title || info.fulltitle || '未命名', uploader: info.uploader || info.channel || info.creator || info.artist || '',
      duration: Number(info.duration) || null, thumbnail: info.thumbnail || (Array.isArray(info.thumbnails) && info.thumbnails.length ? info.thumbnails[info.thumbnails.length - 1].url : null) || null,
      site: siteName(info.extractor, url), extractor: info.extractor || '', extractorKey: info.extractor_key || '',
      description: String(info.description || '').slice(0, 2000), viewCount: info.view_count || null, likeCount: info.like_count || null, uploadDate: info.upload_date || null,
      width, height, resolution, fps: (bestVideo && bestVideo.fps) || info.fps || null,
      videoCodec: (bestVideo && bestVideo.vcodec) || info.vcodec || null,
      audioCodec: (audioOnly[0] && audioOnly[0].acodec) || info.acodec || null,
      directUrl, hasDirectUrl: Boolean(directUrl),
      isAudioOnly, isLive: Boolean(info.is_live),
      formats: formats.map((f) => ({ id: f.format_id, ext: f.ext, height: f.height || null, width: f.width || null, fps: f.fps || null, vcodec: f.vcodec || null, acodec: f.acodec || null, abr: f.abr || null, tbr: f.tbr || null, size: f.filesize || f.filesize_approx || null, note: f.format_note || '', hasVideo: hasVideo(f), hasAudio: hasAudio(f), url: f.url || null })),
      videoChoices, audioChoices, defaultFormat, defaultAudioFormat: defaultAudio, subtitles,
      hasProgressive: progressive.length > 0,
    };
  }

  /** 创建下载任务并立即开始（异步）；返回任务快照 */
  startDownload(probeInfo, opts = {}) {
    const isImagePost = Boolean(probeInfo && probeInfo.isImagePost && Array.isArray(probeInfo.images) && probeInfo.images.length);
    const native = probeInfo && probeInfo.sourceEngine === 'douyin-web-detail';
    if (!native && !this.bin) throw Object.assign(new Error('未找到 yt-dlp：请先安装 yt-dlp 后重试'), { status: 503, code: 'NO_YTDLP' });
    if (!probeInfo || !probeInfo.url) throw Object.assign(new Error('缺少探测结果，请先解析链接'), { status: 400, code: 'NO_PROBE' });
    const url = validateUrl(probeInfo.url);
    const wantsLive = isImagePost && (opts.mode === 'live' || opts.format === 'live');
    const mode = isImagePost ? (wantsLive ? 'live' : (opts.mode === 'images' || opts.format === 'images' ? 'images' : 'video')) : (opts.mode === 'audio' ? 'audio' : 'video');
    const format = isImagePost ? (mode === 'live' ? 'live' : mode === 'images' ? 'images' : 'mp4') : (String(opts.format || '').trim() || (mode === 'audio' ? probeInfo.defaultAudioFormat : probeInfo.defaultFormat) || 'bv*+ba/b');
    const selectedIndexes = isImagePost
      ? (Array.isArray(opts.selectedIndexes) ? opts.selectedIndexes : (opts.image && Array.isArray(opts.image.selectedIndexes) ? opts.image.selectedIndexes : null))
      : null;
  const imageOptions = isImagePost ? {
    seconds: Math.max(1, Math.min(10, Number(opts.image && opts.image.seconds) || 3)),
    orientation: opts.image && opts.image.orientation === 'landscape' ? 'landscape' : 'portrait',
    music: !(opts.image && opts.image.music === false),
    // 默认使用动态 Ken Burns 推拉/平移与淡化转场；仅当调用方明确传 motion:'none' 才输出静态图。
    motion: opts.image && ['z', 'x', 'y', 'auto', 'none'].includes(opts.image.motion) ? opts.image.motion : 'auto',
    selectedIndexes,
  } : null;
  const liveOptions = wantsLive ? {
    format: opts.live && ['gif', 'mp4', 'both'].includes(opts.live.format) ? opts.live.format : 'gif',
    includeOriginals: !(opts.live && opts.live.includeOriginals === false),
  } : null;
    const id = crypto.randomBytes(8).toString('hex');
    const safeTitle = sanitizeFilename(probeInfo.title || 'media').slice(0, 80) || 'media';
    // 备用格式：首选格式在站点侧不可用（如限流/需会员）时自动尝试的下一个候选
    let fallbackFormat = null;
    if (!isImagePost) {
      if (mode === 'audio') { const alt = (probeInfo.audioChoices || []).map((a) => a.formatId).find((f) => f && f !== format); if (alt) fallbackFormat = alt; else if (format !== 'ba/b') fallbackFormat = 'ba/b'; }
      else { const alt = (probeInfo.videoChoices || []).map((v) => (v.hasAudio ? v.formatId : (v.formatId + '+bestaudio'))).find((f) => f && f !== format); if (alt) fallbackFormat = alt; else if (format !== 'bv*+ba/b') fallbackFormat = 'bv*+ba/b'; }
    }
    const task = {
      id, url, title: probeInfo.title || '未命名', uploader: probeInfo.uploader || '', site: probeInfo.site || '', thumbnail: probeInfo.thumbnail || null, _fallbackFormat: fallbackFormat,
      mode, format, status: 'queued', progress: 0, message: '排队中…', result: null, error: null, filePath: null, fileSize: 0, fileName: null,
      createdAt: Date.now(), finishedAt: null, duration: probeInfo.duration || null, speed: null, eta: null, downloadedBytes: null, totalBytes: null,
      directUrl: probeInfo.directUrl || null, resolution: probeInfo.resolution || null, width: probeInfo.width || null, height: probeInfo.height || null,
      description: String(probeInfo.description || '').slice(0, 1000),
      _native: native, _probeInfo: native ? probeInfo : null, sourceEngine: probeInfo.sourceEngine || null,
      _imagePost: isImagePost, _imageOptions: imageOptions, _imageCount: isImagePost ? probeInfo.images.length : null,
      _selectedIndexes: selectedIndexes,
      _skipIngest: isImagePost && (mode === 'images' || mode === 'live'),
      _liveMode: mode === 'live', _liveOptions: liveOptions, _liveCount: isImagePost ? (probeInfo.liveCount || (probeInfo.images || []).filter((x) => x.live).length) : 0,
    };
    this.tasks.set(id, task);
    this.queue.push(task);
    this._pumpQueue();
    return this.serialize(task);
  }

  /** 启动队列中下一个任务（并发上限 maxConcurrent） */
  _pumpQueue() {
    while (this.activeCount < this.maxConcurrent && this.queue.length) {
      const task = this.queue.shift();
      if (!task || task._canceled || task.status === 'canceled') continue;
      this.activeCount += 1;
      const safeTitle = sanitizeFilename(task.title || 'media').slice(0, 80) || 'media';
      task.message = '准备下载…';
      this._runDownload(task, safeTitle).catch((e) => {
        task.status = 'error'; task.error = e && e.message ? e.message : String(e); task.message = task.error; task.finishedAt = Date.now();
      }).finally(() => {
        this.activeCount = Math.max(0, this.activeCount - 1);
        this._pumpQueue();
      });
    }
  }

  serialize(t) {
    return { id: t.id, url: t.url, title: t.title, uploader: t.uploader, site: t.site, thumbnail: t.thumbnail, mode: t.mode, format: t.format, status: t.status, progress: t.progress, message: t.message, result: t.result, error: t.error, filePath: t.filePath, fileName: t.fileName, fileSize: t.fileSize, speed: t.speed, eta: t.eta, createdAt: t.createdAt, finishedAt: t.finishedAt, duration: t.duration, mediaId: t.mediaId === undefined ? null : t.mediaId, ingesting: Boolean(t._ingesting), ingestError: t._ingestError || null, directUrl: t.directUrl || null, resolution: t.resolution || null, width: t.width || null, height: t.height || null, description: t.description || '', isImagePost: Boolean(t._imagePost), imageCount: t._imageCount || null, imageOptions: t._imageOptions || null, selectedIndexes: t._selectedIndexes || null, liveCount: t._liveCount || null, liveMode: Boolean(t._liveMode), liveOptions: t._liveOptions || null };
  }

  /** 每次尝试下载：返回 {ok, error}；失败时清理该前缀的临时文件 */
  async _attemptDownload(task, safeTitle, format, dir, base) {
    const outTpl = path.join(dir, base + '.%(ext)s');
    const args = ['--no-warnings', '--no-playlist', '--newline', '--progress', '--socket-timeout', '30', '--retries', '10', '--retry-sleep', '1:3', '--fragment-retries', '10', '--concurrent-fragments', '1', '--no-part', '-P', dir, '-o', outTpl, '--print', 'after_move:__MS_FILE__%(filepath)s'];
    const ffOk = Boolean(this.ffmpeg && this.ffmpeg.ffmpeg);
    if (task.mode === 'audio') {
      if (ffOk) args.push('-f', format || 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0');
      else args.push('-f', format || 'ba/b');
    } else {
      if (ffOk) args.push('-f', format || 'bv*+ba/b', '--merge-output-format', 'mp4');
      else args.push('-f', format || 'b');
    }
    args.push(task.url);
    task._printedPath = null; task._lastError = null;
    const cap = spawnCapture(this.bin, args, { env: this.childEnv(), onStdout: (chunk) => { this._onLine(task, chunk); }, onStderr: (chunk) => { this._onLine(task, chunk); } });
    task._proc = cap;
    const timeoutMs = 30 * 60 * 1000; let timer = null;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => { try { cap.kill('SIGKILL'); } catch { /* ignore */ } reject(new Error('下载超时（超过 30 分钟）')); }, timeoutMs); });
    let r; try { r = await Promise.race([cap.promise, timeout]); } finally { clearTimeout(timer); task._proc = null; }
    if (task._canceled) return { ok: false, canceled: true, error: '已取消' };
    if (r.code !== 0) {
      const msg = this.friendlyError(r.stderr || r.stdout || task._lastError || '', r.code);
      try { for (const f of fs.readdirSync(dir)) if ((f.startsWith(base + '.') || f.startsWith(base + ' [')) && /\.(part|ytdl|temp|tmp)$/i.test(f)) fs.rmSync(path.join(dir, f), { force: true }); } catch { /* ignore */ }
      try { for (const f of fs.readdirSync(dir)) if (f.startsWith(base + '.f') && /\.(m4a|mp4|webm|m4s|mp3|aac)$/i.test(f)) fs.rmSync(path.join(dir, f), { force: true }); } catch { /* ignore */ }
      return { ok: false, error: msg };
    }
    let finalPath = task._printedPath && fs.existsSync(task._printedPath) ? task._printedPath : null;
    if (!finalPath) {
      const cands = fs.readdirSync(dir).filter((f) => (f.startsWith(base + '.') || f.startsWith(base + ' [')) && /\.(mp4|mkv|webm|mov|m4a|mp3|opus|ogg|flac|wav|aac|3gp)$/i.test(f) && fs.existsSync(path.join(dir, f)));
      cands.sort((a, b) => fs.statSync(path.join(dir, b)).mtimeMs - fs.statSync(path.join(dir, a)).mtimeMs);
      if (cands.length) finalPath = path.join(dir, cands[0]);
    }
    if (!finalPath || !fs.existsSync(finalPath)) return { ok: false, error: '下载结束但未找到输出文件' };
    const st = fs.statSync(finalPath);
    task.filePath = finalPath; task.fileName = path.basename(finalPath); task.fileSize = st.size;
    return { ok: true };
  }

  async _runDownload(task, safeTitle) {
    const dir = path.join(this.dataDir, 'downloads');
    fs.mkdirSync(dir, { recursive: true });
    // 避免覆盖：唯一输出前缀
    let base = safeTitle; let n = 1;
    while (fs.readdirSync(dir).some((f) => f.startsWith(base + '.') || f.startsWith(base + ' ['))) { n += 1; base = `${safeTitle} (${n})`; }
    if (task._imagePost) return this._runImagePostDownload(task, base, dir);
    if (task._native) return this._runNativeDownload(task, base, dir);
    task.status = 'running'; task.message = '正在获取媒体信息…'; task.progress = 0;
    const attempts = [task.format, task._fallbackFormat].filter((x, i, arr) => x && arr.indexOf(x) === i);
    if (!attempts.length) attempts.push(task.mode === 'audio' ? 'ba/b' : 'bv*+ba/b');
    let lastErr = '';
    for (let i = 0; i < attempts.length; i += 1) {
      if (task._canceled) break;
      if (i > 0) { task.message = '首选格式不可用，尝试备用格式…'; task.progress = 0; }
      const res = await this._attemptDownload(task, safeTitle, attempts[i], dir, base);
      if (res.ok) {
        task.status = 'done'; task.progress = 100; task.message = '下载完成'; task.finishedAt = Date.now();
        task.result = { path: task.filePath, name: task.fileName, size: task.fileSize };
        return;
      }
      if (res.canceled) { task.status = 'canceled'; task.message = '已取消'; task.finishedAt = Date.now(); return; }
      lastErr = res.error || '下载失败';
      // 格式不可用类错误才尝试下一个格式；网络类错误直接结束（已内置多次重试）
      if (!/格式|format/i.test(lastErr)) break;
    }
    task.status = task._canceled ? 'canceled' : 'error'; task.error = task._canceled ? null : (lastErr || '下载失败'); task.message = task.status === 'canceled' ? '已取消' : task.error; task.finishedAt = Date.now();
  }

  /** 图文作品：按用户选择的格式保存。
   *  images → 下载原始图片到新文件夹；video → 下载图片与可选背景音乐，由 ffmpeg 合成为 MP4。
   *  始终重新探测一次以获得未过期的图片签名 URL；图片直接由后端下载，不经过渲染页面。 */
  async _runImagePostDownload(task, base, dir) {
    let workDir = '';
    try {
      task.status = 'running'; task.progress = 0; task.message = '正在准备图文作品…';
      let info = task._probeInfo;
      try {
        const fresh = await this.probe(task.url);
        if (fresh && fresh.isImagePost && Array.isArray(fresh.images) && fresh.images.length) { info = fresh; task._probeInfo = fresh; task._imageCount = fresh.images.length; }
      } catch (e) { if (!info || !Array.isArray(info.images) || !info.images.length) throw e; }
      if (!info || !info.images || !info.images.length) throw new Error('图文作品没有可保存的图片');
      const count = info.images.length;
      const rawSelected = task._selectedIndexes || (task._imageOptions && task._imageOptions.selectedIndexes);
      const selectedSet = Array.isArray(rawSelected) && rawSelected.length
        ? new Set(rawSelected.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < count))
        : null;
      const indexes = selectedSet ? [...selectedSet].sort((a, b) => a - b) : Array.from({ length: count }, (_, i) => i);
      if (!indexes.length) throw new Error('请至少选择一张图片');
      const imageHeaders = { 'User-Agent': DOUYIN_UA, Referer: info.webpageUrl || info.url || 'https://www.douyin.com/', Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8', 'Accept-Encoding': 'identity' };
      workDir = path.join(dir, `.${task.id}.images`);
      await fsp.rm(workDir, { recursive: true, force: true }); await fsp.mkdir(workDir, { recursive: true });
      const files = [];
      const extOf = (u, type) => { const m = String(u || '').split('?')[0].match(/\.(jpe?g|png|webp|gif|avif)$/i); if (m) return m[1].toLowerCase().replace('jpeg', 'jpg'); return /png/i.test(type) ? 'png' : /webp/i.test(type) ? 'webp' : 'jpg'; };
      for (let k = 0; k < indexes.length; k += 1) {
        const i = indexes[k];
        if (task._canceled) throw Object.assign(new Error('已取消'), { canceled: true });
        const img = info.images[i]; const urls = [...new Set([...(img.urls || []), img.url].filter(Boolean))];
        let ok = false; let lastErr = null;
        for (const u of urls.slice(0, 5)) {
          try {
            const tmp = path.join(workDir, `.img-${i + 1}-${crypto.randomBytes(3).toString('hex')}.part`);
            const got = await downloadToFile(u, imageHeaders, tmp, { maxBytes: 60 * 1024 * 1024, minBytes: 128, timeoutMs: 30000, validateResponse: (r, type) => { if (!/^image\//i.test(type) && !/\.(jpe?g|png|webp|gif|avif)(\?|$)/i.test(u)) throw new Error('返回的内容不是图片'); } });
            const ext = extOf(u, got.type); const file = path.join(workDir, `${String(i + 1).padStart(2, '0')}.${ext}`);
            await fsp.rename(tmp, file); files.push({ file, ext, size: got.size, index: i + 1 });
            ok = true; break;
          } catch (err) { lastErr = err; if (task._canceled) throw err; }
        }
        if (!ok) throw new Error(`第 ${i + 1} 张图片下载失败：${(lastErr && lastErr.message) || '未知错误'}`);
        task.progress = Math.round((k + 1) / indexes.length * 12);
        task.message = `正在保存图片 ${k + 1}/${indexes.length}…`;
      }
      if (task._canceled) throw Object.assign(new Error('已取消'), { canceled: true });
      if (task.mode === 'live') {
        const ff = this.ffmpeg && this.ffmpeg.ffmpeg;
        const liveItems = (info.images || []).filter((x, idx) => (!selectedSet || selectedSet.has(idx)) && x.live && x.liveVideoUrls && x.liveVideoUrls.length);
        if (!liveItems.length) throw new Error('该作品不含实况动态片段，请选择“原始图片”或“视频格式”保存静态图文');
        if (!ff) throw new Error('保存实况动图需要 ffmpeg（GIF 编码与实况合成），请先安装/重新检测 ffmpeg');
        const liveDir = path.join(workDir, 'live'); await fsp.mkdir(liveDir, { recursive: true });
        const generated = []; let lastErr = null;
        for (const item of liveItems) {
          if (task._canceled) throw Object.assign(new Error('已取消'), { canceled: true });
          const baseName = `实况_${String(item.index).padStart(2, '0')}`;
          let got = null;
          for (const u of item.liveVideoUrls.slice(0, 3)) {
            try {
              const tmp = path.join(liveDir, `.${baseName}-${crypto.randomBytes(3).toString('hex')}.part`);
              const dl = await downloadToFile(u, { ...imageHeaders, Accept: '*/*' }, tmp, { maxBytes: 120 * 1024 * 1024, minBytes: 512, timeoutMs: 30000 });
              const raw = path.join(liveDir, `${baseName}.mp4`); await fsp.rename(tmp, raw); got = raw; break;
            } catch (err) { lastErr = err; if (task._canceled) throw err; }
          }
          if (!got) throw new Error(`第 ${item.index} 张的实况视频下载失败：${(lastErr && lastErr.message) || '未知错误'}`);
          task.message = `正在生成实况动图 ${item.index}…`; task.progress = Math.max(15, Math.min(60, Math.round(15 + 45 * generated.length / liveItems.length)));
          // 生成可以独立播放/分享的 GIF（palettegen → paletteuse，12–15fps，限宽 640，等比缩放）。
          const gif = path.join(liveDir, `${baseName}.gif`);
          await new Promise((resolve, reject) => {
            const cap = spawnCapture(ff, ['-hide_banner', '-loglevel', 'error', '-y', '-i', got, '-an', '-t', '8', '-vf', "fps=12,scale='min(640,iw)':-2:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=192:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3", '-loop', '0', gif], {});
            task._proc = cap;
            cap.promise.then((r) => { task._proc = null; if (r.code !== 0) reject(new Error(String(r.stderr || '').trim().split(/\r?\n/).pop() || 'GIF 编码失败')); else resolve(); }, reject);
          });
          const gst = await fsp.stat(gif).catch(() => null);
          if (!gst || gst.size < 1024) throw new Error(`第 ${item.index} 张的 GIF 输出为空`);
          generated.push({ index: item.index, gif, gifName: `${baseName}.gif`, raw: got, rawName: `${baseName}.mp4`, gifSize: gst.size, rawSize: (await fsp.stat(got)).size });
        }
        if (task._canceled) throw Object.assign(new Error('已取消'), { canceled: true });
        let folder = path.join(dir, base); let n = 1;
        while (fs.existsSync(folder)) { n += 1; folder = path.join(dir, `${base} (${n})`); }
        await fsp.mkdir(folder, { recursive: false });
        const liveOpt = task._liveOptions || { format: 'gif', includeOriginals: true };
        const moved = []; const copyInto = async (src, name) => { const dest = path.join(folder, name); await fsp.rename(src, dest); moved.push({ file: dest, size: (await fsp.stat(dest)).size }); return dest; };
        if (liveOpt.includeOriginals) for (const f of files) await copyInto(f.file, path.basename(f.file));
        const formats = new Set(liveOpt.format === 'both' ? ['gif', 'mp4'] : [liveOpt.format]);
        for (const g of generated) {
          if (formats.has('gif')) await copyInto(g.gif, g.gifName);
          if (formats.has('mp4')) await copyInto(g.raw, g.rawName);
        }
        task.filePath = path.join(folder, (generated.find((g) => formats.has('gif'))?.gifName) || (formats.has('mp4') ? generated[0].rawName : path.basename(files[0].file)));
        task.fileName = path.basename(folder); task.fileSize = moved.reduce((a, f) => a + f.size, 0);
        task.result = { path: task.filePath, dir: folder, files: moved.map((f) => f.file), list: moved, count: files.length, format: 'live', liveFormat: liveOpt.format, liveCount: generated.length, images: files.map((f) => ({ index: f.index })), size: task.fileSize };
        task._skipIngest = true; task.mediaId = null; task.progress = 100; task.status = 'done'; task.message = `已保存 ${generated.length} 个实况动图（GIF${formats.has('mp4') ? ' + MP4' : ''}）`; task.finishedAt = Date.now();
        return;
      }
      if (task.mode === 'images') {
        let folder = path.join(dir, base); let n = 1;
        while (fs.existsSync(folder)) { n += 1; folder = path.join(dir, `${base} (${n})`); }
        await fsp.mkdir(folder, { recursive: false });
        const moved = [];
        for (const f of files) { const dest = path.join(folder, path.basename(f.file)); await fsp.rename(f.file, dest); moved.push({ ...f, file: dest }); }
        task.filePath = moved[0].file; task.fileName = path.basename(folder); task.fileSize = moved.reduce((a, f) => a + f.size, 0);
           task.result = { path: task.filePath, dir: folder, files: moved.map((f) => f.file), list: moved, count: files.length, format: 'images', size: task.fileSize };
        task.result.liveCount = (info.images || []).filter((x, idx) => (!selectedSet || selectedSet.has(idx)) && x.live).length;
        task._skipIngest = true; task.mediaId = null; task.progress = 100; task.status = 'done'; task.message = `已保存 ${files.length} 张图片`; task.finishedAt = Date.now();
        task._imageCount = files.length;
        return;
      }
      const ff = this.ffmpeg && this.ffmpeg.ffmpeg;
      if (!ff) throw new Error('保存为视频需要 ffmpeg，请在设置中安装/重新检测后再试');
      const opt = task._imageOptions || { seconds: 3, orientation: 'portrait', music: true, motion: 'auto' };
      const secs = Math.max(1, Math.min(10, Number(opt.seconds) || 3));
      const W = opt.orientation === 'landscape' ? 1920 : 1080; const H = opt.orientation === 'landscape' ? 1080 : 1920;
      let audioFile = '';
      if (opt.music && info.backgroundAudioUrl) {
        try {
          const tmp = path.join(workDir, `.audio-${crypto.randomBytes(3).toString('hex')}.part`);
          const dl = await downloadToFile(info.backgroundAudioUrl, { ...imageHeaders, Accept: '*/*' }, tmp, { maxBytes: 80 * 1024 * 1024, minBytes: 100, timeoutMs: 30000 });
          const audioExt = /mpeg|mp3/i.test(dl.type) ? 'mp3' : /mp4|m4a|aac/i.test(dl.type) ? 'm4a' : 'mp3';
          audioFile = path.join(workDir, `audio.${audioExt}`); await fsp.rename(tmp, audioFile);
        } catch (err) { throw new Error('背景音乐下载失败：' + ((err && err.message) || err)); }
      }
      // 动态画册：给每张静图增加缓慢推拉/平移（Ken Burns），图片之间用短淡化转场，
      // 不再只是把每张图冻结在屏幕上。motion 可为 z（推拉）、x（横移）、y（纵移）、auto（轮换）；
      // motion=none 保留旧版静态行为供显式选择。
      const FPS = 30; const motionMode = ['z', 'x', 'y', 'auto', 'none'].includes(opt.motion) ? opt.motion : 'auto';
      const framesPer = Math.round(secs * FPS);
      const fadeFrames = Math.min(Math.round(0.35 * FPS), Math.max(2, Math.floor(framesPer / 5)));
      const stepFrames = Math.max(1, framesPer - fadeFrames);
      const totalVideoFrames = framesPer + (files.length - 1) * stepFrames;
      const total = +(totalVideoFrames / FPS).toFixed(3);
      task.progress = 20; task.message = '正在合成动态视频（推拉 / 转场）…';
      const args = ['-hide_banner', '-y'];
      // 每张图多取 2 帧（zoompan 对输入尺寸取整和首帧边界更稳定），-t 用 60 张高帧率输入确保足够帧数。
      for (const f of files) args.push('-framerate', String(FPS), '-loop', '1', '-t', String(secs + 0.5), '-i', f.file);
      if (audioFile) args.push('-stream_loop', '-1', '-i', audioFile);
      const filters = [];
      const zoomEase = `min(1,on/${Math.max(1, framesPer - 1)})`;
      for (let i = 0; i < files.length; i += 1) {
        const m = motionMode === 'auto' ? ['z', 'x', 'y'][i % 3] : motionMode;
        // 只做轻微推拉/平移，避免把图文作品中的原图边缘裁掉。先等比缩小并补边，
        // 保证整张图片都进入画布，再做小幅运动；此前使用 increase+crop 会裁掉图片两侧。
        const zRate = m === 'z' ? `1+0.06*${zoomEase}` : '1.04';
        let xExpr = 'iw/2-(iw/zoom/2)'; let yExpr = 'ih/2-(ih/zoom/2)';
        if (m === 'x') { xExpr = `min(iw-iw/zoom, (iw-iw/zoom)*${zoomEase})`; yExpr = 'ih/2-(ih/zoom/2)'; }
        else if (m === 'y') { xExpr = 'iw/2-(iw/zoom/2)'; yExpr = `min(ih-ih/zoom, (ih-ih/zoom)*${zoomEase})`; }
        // zoompan 按输出 W×H 渲染；先缩放并补边到同一横竖比，再放大 2 倍画布供 zoompan 采样，
        // 降低整数坐标抖动。s=WxH 输出严格为所选规格。
        const srcScale = `scale=${W * 2}:${H * 2}:force_original_aspect_ratio=decrease,pad=${W * 2}:${H * 2}:(ow-iw)/2:(oh-ih)/2:color=0x10131a`;
        filters.push(`[${i}:v]${srcScale},setsar=1,fps=${FPS},zoompan=z='${zRate}':x='${xExpr}':y='${yExpr}':d=1:s=${W}x${H}:fps=${FPS},format=yuv420p,trim=end_frame=${framesPer},setpts=PTS-STARTPTS[v${i}]`);
      }
      if (files.length === 1 || motionMode === 'none' && files.length === 1) {
        filters.push(`[v0]copy[vout]`);
      } else if (motionMode === 'none') {
        // 静态图集：仍按旧版硬切；仅在用户指定 none 时使用。
        filters.push(files.map((_, i) => `[v${i}]`).join('') + `concat=n=${files.length}:v=1:a=0[vout]`);
      } else {
        const fadeSec = fadeFrames / FPS;
        let prev = 'v0';
        for (let i = 1; i < files.length; i += 1) {
          const out = i === files.length - 1 ? 'vout' : `vx${i}`;
          filters.push(`[${prev}][v${i}]xfade=transition=fade:duration=${fadeSec.toFixed(3)}:offset=${((i * stepFrames) / FPS).toFixed(3)}[${out}]`);
          prev = out;
        }
      }
      args.push('-filter_complex', filters.join(';'), '-map', '[vout]');
      if (audioFile) args.push('-map', `${files.length}:a:0`, '-c:a', 'aac', '-b:a', '192k'); else args.push('-an');
      args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-t', String(total), '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats');
      let finalName = `${base}.mp4`; let finalPath = path.join(dir, finalName); let n = 1;
      while (fs.existsSync(finalPath)) { n += 1; finalName = `${base} (${n}).mp4`; finalPath = path.join(dir, finalName); }
      args.push(finalPath);
      const cap = spawnCapture(ff, args, { env: this.childEnv(), onStdout: (chunk) => {
        task._imgBuf = (task._imgBuf || '') + chunk; const lines = task._imgBuf.split(/\r?\n/); task._imgBuf = lines.pop() || '';
        for (const line of lines) { const m = line.match(/^out_time_(?:us|ms)=(\d+)/); if (m) { const sec = Number(m[1]) / 1e6; if (Number.isFinite(sec)) { task.progress = Math.max(20, Math.min(99, 20 + Math.round(sec / total * 79))); task.message = `正在合成视频 ${task.progress}%`; } } }
      } });
      task._proc = cap;
      const timer = setTimeout(() => { try { cap.kill('SIGKILL'); } catch (_) { /* ignore */ } }, 30 * 60 * 1000);
      let r; try { r = await cap.promise; } finally { clearTimeout(timer); task._proc = null; }
      if (task._canceled) throw Object.assign(new Error('已取消'), { canceled: true });
      if (r.code !== 0) { await fsp.rm(finalPath, { force: true }).catch(() => {}); const tail = String(r.stderr || '').trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' '); throw new Error('ffmpeg 合成图文视频失败：' + (tail || '未知错误')); }
      const st = await fsp.stat(finalPath).catch(() => null);
      if (!st || st.size < 1024) { await fsp.rm(finalPath, { force: true }).catch(() => {}); throw new Error('图文视频已生成但文件为空或不可用'); }
      task.filePath = finalPath; task.fileName = finalName; task.fileSize = st.size;
      task.result = { path: finalPath, name: finalName, size: st.size, count: files.length, format: 'video', width: W, height: H, seconds: total, audio: Boolean(audioFile), motion: motionMode, motionEnabled: motionMode !== 'none', liveCount: (info.images || []).filter((x, idx) => (!selectedSet || selectedSet.has(idx)) && x.live).length };
      task._imageCount = files.length;
      task._skipIngest = false; task.progress = 100; task.status = 'done'; task.message = '已保存为视频（MP4）'; task.finishedAt = Date.now();
    } catch (err) {
      if (err && err.canceled) { task.status = 'canceled'; task.message = '已取消'; task.finishedAt = Date.now(); return; }
      task.status = 'error'; task.error = (err && err.message) || String(err); task.message = task.error; task.finishedAt = Date.now();
    } finally {
      if (workDir) await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** 抖音原生下载：本站请求头与 Referer 由服务端固定，分块写盘；
   *  签名直链过期时重新探测并重试同档位一次，半成品绝不标记为完成。 */
  async _runNativeDownload(task, base, dir) {
    const runOne = async (info, formatId) => {
      let f = (info.formats || []).find((x) => x.id === formatId);
      if (task.mode === 'audio') {
        const a = (info.audioChoices || []).find((x) => x.formatId === formatId) || (info.audioChoices || [])[0];
        if (a) f = { id: a.formatId, ext: a.ext || 'm4a', urls: a.urls || [a.url], url: a.url, hasVideo: false };
        if (!f) throw new Error('该抖音作品没有可用的独立音频流');
      }
      if (!f) f = (info.formats || []).find((x) => x.id === info.defaultFormat) || (info.formats || [])[0];
      if (!f) throw new Error('没有可用的抖音媒体格式');
      const ext = f.ext === 'mp4' || f.ext === 'm4a' ? f.ext : (f.ext || 'mp4');
      const tmp = path.join(dir, `.${task.id}.${crypto.randomBytes(3).toString('hex')}.part`);
      let lastError = null;
      for (const mediaUrl of (f.urls && f.urls.length ? f.urls : [f.url]).slice(0, 3)) {
        if (task._canceled) break;
        let totalTimer = null;
        try {
          const header = { 'User-Agent': DOUYIN_UA, Referer: info.webpageUrl || info.url || 'https://www.douyin.com/', Accept: '*/*', 'Accept-Encoding': 'none' };
          const res = await fetch(mediaUrl, { headers: header, redirect: 'follow', signal: AbortSignal.timeout(30000) });
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} ${res.statusText || ''}`.trim());
          const total = Number(res.headers.get('content-length')) || Number(f.size) || 0;
          const reader = res.body.getReader();
          const out = fs.createWriteStream(tmp, { flags: 'w' });
          let got = 0; let lastPaint = 0;
          totalTimer = setTimeout(() => { try { reader.cancel(); } catch { /* ignore */ } }, 30 * 60 * 1000);
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              if (task._canceled) throw Object.assign(new Error('已取消'), { canceled: true });
              if (!value) continue;
              got += value.length;
              if (!out.write(Buffer.from(value))) { await new Promise((resolve, reject) => { const onDrain = () => { cleanup(); resolve(); }; const onErr = (err) => { cleanup(); reject(err); }; const cleanup = () => { out.off('drain', onDrain); out.off('error', onErr); }; out.once('drain', onDrain); out.once('error', onErr); }); }
              task.downloadedBytes = got;
              if (total) task.progress = Math.min(99, Math.round(got / total * 100));
              const now = Date.now();
              if (now - lastPaint > 250) { lastPaint = now; task.message = total ? `正在下载 ${task.progress}%` : `正在下载 ${(got / 1024 / 1024).toFixed(1)} MB`; }
            }
          } finally { clearTimeout(totalTimer); totalTimer = null; await new Promise((resolve) => out.end(resolve)); }
          // Reserve the final path only after bytes are here. A different rendition for the
          // same title (another queue slot) gets an incrementing suffix, never a rename race.
          let finalName = ''; let finalPath = '';
          for (let k = 0; k < 1000; k += 1) {
            finalName = k === 0 ? `${base}.${ext}` : `${base} (${k + 1}).${ext}`;
            finalPath = path.join(dir, finalName);
            if (!fs.existsSync(finalPath)) break;
          }
          const stat = await fsp.stat(tmp).catch(() => null);
          if (task._canceled || !stat || stat.size < 1024 || (total && stat.size !== total)) {
            await fsp.rm(tmp, { force: true }).catch(() => {});
            if (task._canceled) return { ok: false, canceled: true, error: '已取消' };
            lastError = new Error('下载数据长度不完整'); continue;
          }
          if (fs.existsSync(finalPath)) return { ok: false, error: '输出文件已存在（不覆盖）' };
          await fsp.rename(tmp, finalPath);
          task.filePath = finalPath; task.fileName = finalName; task.fileSize = stat.size;
          return { ok: true };
        } catch (err) {
          if (totalTimer) clearTimeout(totalTimer);
          await fsp.rm(tmp, { force: true }).catch(() => {});
          if (task._canceled || err.canceled) return { ok: false, canceled: true, error: '已取消' };
          lastError = err;
        }
      }
      return { ok: false, error: '抖音媒体下载失败：' + (lastError && lastError.message || '全部线路不可用') };
    };
    task.status = 'running'; task.progress = 0; task.message = '正在下载抖音媒体…';
    const info = task._probeInfo;
    let result = await runOne(info, task.format);
    if (!result.ok && !result.canceled) {
      task.message = '媒体地址已过期，正在刷新签名…';
      try {
        const fresh = await this.probe(task.url);
        let id = task.format;
        if (task.mode === 'video') {
          const h = (info.formats || []).find((x) => x.id === task.format)?.height;
          const a = h && (fresh.videoChoices || []).find((c) => c.height === h);
          if (a) id = a.formatId;
        }
        result = await runOne(fresh, id);
      } catch (e) { result = { ok: false, error: (result.error || '下载失败') + '；重新签名失败：' + (e.message || e) }; }
    }
    if (result.ok) { task.status = 'done'; task.progress = 100; task.message = '下载完成'; task.finishedAt = Date.now(); task.result = { path: task.filePath, name: task.fileName, size: task.fileSize }; }
    else if (result.canceled) { task.status = 'canceled'; task.message = '已取消'; task.finishedAt = Date.now(); }
    else { task.status = 'error'; task.error = result.error || '下载失败'; task.message = task.error; task.finishedAt = Date.now(); }
  }

  _onLine(task, chunk, dir) {
    if (!chunk) return;
    task._buf = (task._buf || '') + chunk;
    const lines = task._buf.split(/\r?\n|\r/);
    task._buf = lines.pop() || '';
    for (const raw of lines) {
      const line = raw.trim(); if (!line) continue;
      let m = line.match(/^__MS_FILE__(.+)$/); if (m) { task._printedPath = m[1].trim(); continue; }
      m = line.match(/^\[download\]\s+(\d+(?:\.\d+)?)%/);
      if (m) {
        const pct = Math.max(0, Math.min(100, Number(m[1])));
        task.progress = Math.round(pct);
        task.message = `正在下载 ${task.progress}%`;
        const sp = line.match(/\bat\s+([\d.]+\s*[KMG]i?B\/s)/i); if (sp) task.speed = sp[1];
        const eta = line.match(/\bETA\s+([\d:]+)/i); if (eta) task.eta = eta[1];
        const of = line.match(/\bof\s+([\d.]+\s*[KMG]i?B)/i); if (of) task.totalBytes = of[1];
        continue;
      }
      m = line.match(/^\[download\]\s+Destination:\s+(.+)$/); if (m) { task.message = '正在下载…'; continue; }
      if (/^\[Merger\]/i.test(line) || /^\[ExtractAudio\]/i.test(line) || /^\[VideoConvertor\]/i.test(line)) { task.message = line.replace(/^\[[^\]]+\]\s*/, '').slice(0, 80); task.progress = Math.max(task.progress, 96); continue; }
      if (/^\[info\]/i.test(line) || /^\[(BiliBili|youtube|generic|Douyin|TikTok|Kuaishou|Weibo|Xiaohongshu|info)\]/i.test(line)) { if (task.status === 'running' && task.progress === 0) task.message = '正在获取媒体信息…'; }
      m = line.match(/^ERROR:\s*(.+)$/i); if (m) task._lastError = m[1];
    }
  }

  getTask(id) { const t = this.tasks.get(String(id)); return t ? this.serialize(t) : null; }
  listTasks() { return [...this.tasks.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, 50).map((t) => this.serialize(t)); }
  /** 清除已完成/已取消/失败的下载任务记录（不动文件）。运行中的任务默认跳过。 */
  clearFinishedTasks() {
    let removed = 0; const skipped = [];
    for (const [id, t] of this.tasks) {
      if (t.status === 'running' || t.status === 'queued' || t._ingesting) { skipped.push(id); continue; }
      this.tasks.delete(id); removed += 1;
    }
    return { removed, skipped };
  }
  cancelTask(id) {
    const t = this.tasks.get(String(id)); if (!t) return false;
    if (t.status === 'queued' || t.status === 'running') { t._canceled = true; try { if (t._proc) t._proc.kill('SIGKILL'); } catch { /* ignore */ } t.status = 'canceled'; t.message = '已取消'; t.finishedAt = Date.now(); this.queue = this.queue.filter((x) => x !== t); return true; }
    return false;
  }
  removeTask(id) { const t = this.tasks.get(String(id)); if (!t) return false; if (t.status === 'running') return false; this.tasks.delete(String(id)); return true; }
}

function sanitizeFilename(name) {
  return String(name || 'media').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '').trim();
}
function fmtSize(bytes) { if (!isFinite(bytes) || bytes <= 0) return '0 B'; const u = ['B', 'KB', 'MB', 'GB']; let v = bytes, i = 0; while (v >= 1024 && i < u.length - 1) { v /= 1024; i += 1; } return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`; }

module.exports = { LinkParser, validateUrl, extractUrlFromText, siteName, sanitizeFilename, locate };
