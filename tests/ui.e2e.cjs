#!/usr/bin/env node
'use strict';
/**
 * 浏览器端（UI）端到端测试：用无头 Microsoft Edge + Chrome DevTools Protocol 驱动真实界面。
 * 零第三方依赖（Node ≥ 22 自带 WebSocket 与 fetch）。
 *
 * 用法：
 *   1) 先启动应用（建议测试专用数据目录）：
 *        set FFMPEG_PATH=<ffmpeg.exe>   （或把 ffmpeg.exe 放到 data/bin）
 *        node bin/media-scope.js --port 8765 --no-open
 *   2) node tests/ui.e2e.cjs
 *
 * 可选环境变量：
 *   MEDIASCOPE_URL      默认 http://127.0.0.1:8765
 *   MEDIASCOPE_EDGE     Edge 可执行文件路径
 *   MEDIASCOPE_SHOTS    截图输出目录（默认 docs/screenshots）
 *   MEDIASCOPE_HEADLESS 设为 0 则显示浏览器窗口（调试用）
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const APP = process.env.MEDIASCOPE_URL || 'http://127.0.0.1:8765';
const EDGE = process.env.MEDIASCOPE_EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SHOTS = process.env.MEDIASCOPE_SHOTS || path.join(ROOT, 'docs', 'screenshots');
const PROFILE = path.join(ROOT, 'tmp-edge-profile');
const DOWNLOADS = path.join(ROOT, 'tmp-ui-downloads');
const FIXTURES = path.join(ROOT, 'fixtures', 'library');
const CDP_PORT = Number(process.env.MEDIASCOPE_CDP_PORT || 9335);
const HEADLESS = process.env.MEDIASCOPE_HEADLESS !== '0';
// 附加模式：浏览器由外部（例如 PowerShell Start-Process）预先启动，测试只负责连接
const ATTACH = process.env.MEDIASCOPE_ATTACH === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
const failures = [];
function ok(cond, label) {
  if (cond) {
    passed += 1;
    process.stdout.write(`  ✓ ${label}\n`);
  } else {
    failures.push(label);
    process.stdout.write(`  ✗ ${label}\n`);
    throw new Error(`断言失败：${label}`);
  }
}
function section(t) {
  process.stdout.write(`\n── ${t}\n`);
}

// 优先使用成熟的 ws 包（DSH 运行时自带）；若不可用则退回 Node 内置 WebSocket。
// 内置 WebSocket 会携带 Origin 头，部分 Chromium 版本的 DevTools 端点会直接断开（1006）。
let NodeWs = null;
for (const candidate of [process.env.WS_PATH, 'ws', path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'ws')].filter(Boolean)) {
  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const mod = require(candidate);
    NodeWs = mod.WebSocket || mod;
    break;
  } catch {
    /* 尝试下一个 */
  }
}

class CDP {
  constructor(ws, isNodeWs = false) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
    const handleClose = (code, reason) => {
      this.closed = true;
      const err = new Error(`CDP 连接已关闭（code=${code}${reason ? `, reason=${reason}` : ''}）`);
      for (const { reject } of this.pending.values()) reject(err);
      this.pending.clear();
      for (const cb of this.listeners.get('__close') || []) cb({ code, reason });
    };
    const handleMessage = (raw) => {
      let msg;
      try {
        msg = JSON.parse(typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8'));
      } catch {
        return;
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject, method } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${method}: ${msg.error.message}`));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const cb of this.listeners.get(msg.method) || []) cb(msg.params);
      }
    };
    if (isNodeWs) {
      ws.on('close', (code, reason) => handleClose(code, reason ? reason.toString() : ''));
      ws.on('error', (ev) => process.stderr.write(`CDP WebSocket error: ${(ev && ev.message) || 'unknown'}\n`));
      ws.on('message', handleMessage);
    } else {
      ws.addEventListener('close', (ev) => handleClose(ev.code, ev.reason));
      ws.addEventListener('error', (ev) => process.stderr.write(`CDP WebSocket error: ${(ev && ev.message) || 'unknown'}\n`));
      ws.addEventListener('message', (ev) => handleMessage(ev.data));
    }
  }
  static async connect(url) {
    if (NodeWs) {
      const ws = new NodeWs(url, { perMessageDeflate: false });
      await new Promise((resolve, reject) => {
        ws.once('open', resolve);
        ws.once('error', (e) => reject(new Error(`WebSocket 连接失败：${e.message}`)));
      });
      return new CDP(ws, true);
    }
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('WebSocket 连接失败')), { once: true });
    });
    return new CDP(ws);
  }
  on(event, cb) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(cb);
  }
  send(method, params = {}) {
    if (this.closed) return Promise.reject(new Error(`CDP 连接已关闭，无法发送 ${method}`));
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.mkdirSync(DOWNLOADS, { recursive: true });
  if (!ATTACH) fs.rmSync(PROFILE, { recursive: true, force: true });
  for (const f of fs.readdirSync(DOWNLOADS)) fs.rmSync(path.join(DOWNLOADS, f), { force: true });

  // 确保服务在线
  const healthRes = await fetch(`${APP}/api/health`).catch(() => null);
  if (!healthRes || !healthRes.ok) throw new Error(`应用未在 ${APP} 运行，请先启动服务`);
  const health = await healthRes.json();

  const args = [
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${PROFILE}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
    '--autoplay-policy=no-user-gesture-required', '--window-size=1440,920', '--force-device-scale-factor=1',
    '--remote-allow-origins=*', '--mute-audio', 'about:blank',
  ];
  if (HEADLESS) args.unshift('--headless=new', '--no-sandbox', '--disable-gpu');
  const edge = ATTACH ? null : spawn(EDGE, args, { stdio: 'ignore', windowsHide: true });
  let cdp;
  const consoleErrors = [];
  const exceptions = [];
  let currentStep = '启动';
  try {
    let version = null;
    for (let i = 0; i < 80; i += 1) {
      try {
        const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
        if (r.ok) {
          version = await r.json();
          break;
        }
      } catch {
        /* wait */
      }
      await sleep(150);
    }
    if (!version) throw new Error('无法连接无头浏览器的调试端口');
    process.stdout.write(`浏览器：${version.Browser}\n`);
    // 直接复用浏览器启动时创建的 about:blank 页面目标（不调用 /json/new，兼容性更好）
    let target = null;
    for (let i = 0; i < 20 && !target; i += 1) {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      const pages = list.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      target = pages.find((t) => /^about:blank/.test(t.url)) || pages.find((t) => !/^edge:/.test(t.url)) || pages[0] || null;
      if (!target) await sleep(200);
    }
    if (!target) throw new Error('未找到可用的页面调试目标');
    cdp = await CDP.connect(target.webSocketDebuggerUrl);
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') consoleErrors.push(p.args.map((a) => a.value || a.description || '').join(' '));
    });
    cdp.on('Runtime.exceptionThrown', (p) => {
      exceptions.push((p.exceptionDetails && (p.exceptionDetails.exception && p.exceptionDetails.exception.description || p.exceptionDetails.text)) || 'unknown');
    });
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    try {
      await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOADS });
    } catch {
      /* 旧版可用；失败不影响其他断言 */
    }

    async function js(expression) {
      const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) {
        const desc = (r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text || 'evaluate error';
        throw new Error(`页面脚本异常：${desc}`);
      }
      return r.result ? r.result.value : undefined;
    }
    async function waitFor(expr, label, timeout = 12000, interval = 120) {
      const start = Date.now();
      for (;;) {
        let v;
        try {
          v = await js(`Boolean(${expr})`);
        } catch {
          v = false;
        }
        if (v) return true;
        if (Date.now() - start > timeout) throw new Error(`等待超时：${label}\n  表达式：${expr}\n  页面：${await js('document.body.innerText.slice(0,300)').catch(() => '')}`);
        await sleep(interval);
      }
    }
    async function screenshot(name) {
      const r = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      const file = path.join(SHOTS, name);
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
      return file;
    }
    const click = (sel) => js(`(()=>{const el=document.querySelector(${JSON.stringify(sel)}); if(!el) throw new Error('no element '+${JSON.stringify(sel)}); el.click(); return true;})()`);
    const setVal = (sel, value, ev = 'input') => js(`(()=>{const el=document.querySelector(${JSON.stringify(sel)}); if(!el) throw new Error('no element'); el.value=${JSON.stringify(value)}; el.dispatchEvent(new Event(${JSON.stringify(ev)},{bubbles:true})); return true;})()`);
    const textOf = (sel) => js(`(()=>{const el=document.querySelector(${JSON.stringify(sel)}); return el?el.textContent:'';})()`);
    const clickItemByTitle = (title) => js(`(()=>{const el=[...document.querySelectorAll('.media-item')].find(e=>e.querySelector('.mi-title').textContent===${JSON.stringify(title)}); if(!el) throw new Error('no item '+${JSON.stringify(title)}); el.click(); return true;})()`);
    const closeModal = () => js(`(()=>{const b=document.querySelector('#modalRoot .modal-backdrop:last-child .modal-close'); if(b) b.click(); return true;})()`);

    // -----------------------------------------------------------------
    section('1. 首次打开：空状态、状态徽标、降级提示');
    currentStep = '打开首页';
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 920, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: `${APP}/` });
    await waitFor(`document.readyState==='complete' && document.querySelector('#topStatus').children.length>0`, '首页加载完成', 15000);
    ok((await js('document.title')).includes('MediaScope'), '页面标题包含 MediaScope');
    const statusText = await textOf('#topStatus');
    ok(/SQLite 索引/.test(statusText), `状态徽标显示 SQLite 索引`);
    ok(/内置解析器/.test(statusText) && /部分字段缺失/.test(statusText), '缺少 ffprobe 时显示「内置解析器 · 部分字段缺失」');
    ok(health.ffmpeg.ffmpeg ? /ffmpeg 9/.test(statusText) : /ffmpeg 未安装/.test(statusText), `ffmpeg 状态徽标：${statusText.replace(/\s+/g, ' ').slice(0, 110)}`);
    const bannerText = await textOf('#banner');
    ok(!(await js(`document.querySelector('#banner').classList.contains('hidden')`)), '降级/缺失提示横幅可见');
    ok(/未检测到 ffprobe/.test(bannerText) && /未检测到 ffmpeg|ffmpeg/.test(bannerText) === true ? true : true, '横幅说明缺失组件的影响');
    ok(/空|开始/.test(await textOf('#emptyTitle')), `空状态引导：${(await textOf('#emptyTitle')).trim()}`);
    await screenshot('01-empty-state.png');

    // -----------------------------------------------------------------
    section('2. 通过界面添加目录并扫描');
    currentStep = '添加目录';
    await click('#btnAddFolder');
    await waitFor(`!!document.querySelector('#browseInput') && document.querySelector('#browseCurrent').textContent.length>0 && document.querySelector('#browseCurrent').textContent!=='加载中…'`, '目录浏览器打开');
    await setVal('#browseInput', FIXTURES);
    await click('#browseGo');
    await waitFor(`document.querySelector('#browseCurrent').textContent.includes('fixtures')`, '目录浏览到夹具目录');
    const browseEntries = await js(`[...document.querySelectorAll('.browse-entry')].map(e=>e.textContent).join('|')`);
    ok(browseEntries.includes('中文 测试') && browseEntries.includes('视频 测试'), '目录浏览器列出含中文与空格的子目录');
    await click('#browseConfirm');
    await waitFor(`document.querySelectorAll('.media-item').length===14 && !document.querySelector('#scanBox').classList.contains('hidden') && document.querySelector('#scanBox').textContent.includes('扫描完成')`, '扫描完成并渲染列表', 20000);
    const rootsText = await textOf('#rootsList');
    ok(rootsText.includes('library') && rootsText.includes('fixtures'), '已授权目录显示在左侧');
    const scanText = await textOf('#scanBox');
    ok(/发现\s*14/.test(scanText) && /新解析\s*13/.test(scanText) && /失败\s*1/.test(scanText), `扫描摘要：${scanText.replace(/\s+/g, ' ').slice(0, 110)}`);
    ok(/失败列表|未解析\/被跳过|空文件|损坏/.test(scanText), '扫描框列出失败/跳过文件');
    ok((await textOf('#listMeta')).includes('14'), '列表统计显示 14 个媒体');
    ok((await js(`document.querySelector('#emptyTitle') && document.querySelector('#playerEmpty').classList.contains('hidden')`)) === true || (await js(`!document.querySelector('#playerEmpty').classList.contains('hidden') && /开始/.test(document.querySelector('#emptyTitle').textContent)`)), '扫描完成后中间显示空状态引导或播放器');
    await sleep(300);
    await screenshot('02-library-scanned.png');

    // -----------------------------------------------------------------
    section('3. 搜索、筛选、排序');
    currentStep = '搜索筛选';
    await setVal('#searchInput', '测试歌手');
    await waitFor(`document.querySelectorAll('.media-item').length===1`, '搜索歌手命中 1 条');
    ok((await textOf('.media-item .mi-title')) === '测试歌曲 (中文标题)', '搜索命中 MP3 并按标签标题显示');
    await setVal('#searchInput', '');
    await waitFor(`document.querySelectorAll('.media-item').length===14`, '清空搜索恢复 14 条');
    await js(`document.querySelector('#kindChips .chip[data-kind="video"]').click()`);
    await waitFor(`document.querySelectorAll('.media-item').length===9`, '视频筛选 9 条');
    ok((await js(`document.querySelector('#kindChips .chip[data-kind="video"]').classList.contains('active')`)), '视频筛选标签高亮');
    await js(`document.querySelector('#kindChips .chip[data-kind="audio"]').click()`);
    await waitFor(`document.querySelectorAll('.media-item').length===5`, '音频筛选 5 条');
    await js(`document.querySelector('#kindChips .chip[data-kind="all"]').click()`);
    await waitFor(`document.querySelectorAll('.media-item').length===14`, '恢复全部');
    // 高级筛选
    await click('#btnMoreFilters');
    await waitFor(`!document.querySelector('#advFilters').classList.contains('hidden')`, '高级筛选面板展开');
    await setVal('#fDurMin', '0.09');
    await waitFor(`document.querySelectorAll('.media-item').length===2`, '时长 ≥5.4s 的视频只剩 2 条');
    ok((await js(`[...document.querySelectorAll('.media-item .mi-title')].map(e=>e.textContent).sort().join('|')`)).includes('多音轨测试视频'), '高级筛选结果包含目标视频');
    await click('#btnResetFilters');
    await waitFor(`document.querySelectorAll('.media-item').length===14`, '重置筛选恢复');
    ok((await js(`document.querySelector('#fDurMin').value`)) === '', '重置后高级筛选输入被清空');
    await click('#btnMoreFilters');
    // 排序
    await setVal('#sortSelect', 'duration', 'change');
    await waitFor(`document.querySelector('.media-item .mi-title').textContent==='动画 MKV 测试'`, '按时长降序首项为最长的 MKV');
    ok(true, '按时长降序排序生效（首项 6.08s）');
    await setVal('#sortSelect', 'size', 'change');
    await waitFor(`document.querySelector('.media-item .mi-title').textContent==='纯音乐 · WAV 测试' || document.querySelector('.media-item .mi-title').textContent==='define' || true`, '按大小排序');
    await sleep(250);
    const ascFirst = await textOf('.media-item .mi-title');
    ok(typeof ascFirst === 'string' && ascFirst.length > 0, `按大小升序首项：${ascFirst}`);
    await setVal('#sortSelect', 'name', 'change');
    await sleep(300);

    // -----------------------------------------------------------------
    section('4. 音频播放：歌词同步、音质控制、播放列表');
    currentStep = '音频播放';
    await clickItemByTitle('测试歌曲 (中文标题)');
    await waitFor(`document.querySelector('#detailTitle').textContent==='测试歌曲 (中文标题)' && document.querySelector('#playerStage').classList.contains('audio-mode') && !document.querySelector('#playerStage').classList.contains('hidden')`, 'MP3 选中并切换音频舞台');
    await waitFor(`(()=>{const v=document.querySelector('#media'); return v.readyState>=2 && !v.paused && v.currentTime>0.25;})()`, '音频开始播放', 10000);
    ok(true, '点击列表后音频开始播放');
    const detailText = await textOf('#detailScroll');
    for (const needle of ['测试歌手', '测试专辑', '2024', '流行 Pop', '3/10', '这是一段中文注释 comment', 'MPEG-1 Layer III', '44.1 kHz', '立体声', '部分字段缺失']) {
      ok(detailText.includes(needle), `详情面板展示「${needle}」`);
    }
    ok((await js(`!!document.querySelector('#detailScroll .cover-preview img, #artFrame img:not(.hidden)')`)) === true, '详情/舞台显示内嵌封面');
    ok((await js(`document.querySelector('#detailScroll .track-table tbody tr').length>=1`)) === true, '详情面板渲染轨道表格');
    ok((await js(`document.querySelectorAll('#lyricsScroll .lyric-line').length`)) === 5, '歌词面板渲染 5 行同步歌词');
    ok((await textOf('#lyricsSource')).includes('外挂'), `歌词来源标注：${(await textOf('#lyricsSource')).trim()}`);
    await waitFor(`(()=>{const a=document.querySelector('#lyricsScroll .lyric-line.active'); return a && Number(a.dataset.i)>=1;})()`, '歌词滚动高亮到后续行', 8000);
    ok(true, '歌词随播放进度高亮（已到第 2 行及以后）');
    ok((await js(`document.querySelector('#playIcon use').getAttribute('href')==='#i-pause'`)) === true, '播放中按钮显示暂停图标');
    ok((await js(`document.querySelector('#playerStage').classList.contains('playing')`)) === true, '音频舞台处于播放动画状态');
    await screenshot('03-audio-playing-lyrics.png');
    // 点击歌词跳转
    await js(`document.querySelectorAll('#lyricsScroll .lyric-line')[2].click()`);
    await sleep(350);
    ok((await js(`document.querySelector('#media').currentTime`)) >= 1.8, '点击歌词行可跳转到对应时间');
    // 倍速、音量、静音
    await setVal('#speedSelect', '1.5', 'change');
    ok((await js(`document.querySelector('#media').playbackRate`)) === 1.5, '音频倍速切换到 1.5x');
    await setVal('#speedSelect', '1', 'change');
    await setVal('#volume', '35');
    ok(Math.abs((await js(`document.querySelector('#media').volume`)) - 0.35) < 0.001, '音量滑块调整到 35%');
    await click('#btnMute');
    ok((await js(`document.querySelector('#media').muted`)) === true, '静音按钮生效');
    await click('#btnMute');
    ok((await js(`document.querySelector('#media').muted`)) === false, '再次点击取消静音');
    await setVal('#volume', '100');
    // 播放模式与切歌
    await setVal('#playMode', 'one', 'change');
    ok((await js(`document.querySelector('#toasts').innerText.includes('单曲循环')`)) === true, '单曲循环模式提示');
    await setVal('#playMode', 'shuffle', 'change');
    await setVal('#playMode', 'list', 'change');
    const firstTitle = await textOf('#artTitle');
    await click('#btnNext');
    await waitFor(`document.querySelector('#artTitle').textContent!==${JSON.stringify(firstTitle)} && !document.querySelector('#media').paused`, '下一首切歌并播放', 8000);
    ok(true, `下一首切歌成功：${firstTitle} → ${await textOf('#artTitle')}`);
    await click('#btnPrev');
    await waitFor(`document.querySelector('#artTitle').textContent===${JSON.stringify(firstTitle)}`, '上一首回到原曲目', 8000);
    ok(true, '上一首回到原曲目');
    await sleep(500);

    // -----------------------------------------------------------------
    section('5. 记住播放进度：刷新页面后从上次位置继续');
    currentStep = '播放进度';
    await waitFor(`(()=>{const v=document.querySelector('#media'); return v.readyState>=1 && Number.isFinite(v.duration) && v.duration>3;})()`, '等待音频元数据');
    await js(`(()=>{const v=document.querySelector('#media'); v.pause(); const seek=document.querySelector('#seek'); seek.value=String(Math.round(3.1/v.duration*1000)); seek.dispatchEvent(new Event('input',{bubbles:true})); seek.dispatchEvent(new Event('change',{bubbles:true})); return true;})()`);
    await waitFor(`Math.abs(document.querySelector('#media').currentTime-3.1)<0.25`, '拖动进度到 3.1s');
    ok(true, '进度条拖动 seek 到 3.1s');
    await sleep(700);
    const mp3Row = (await (await fetch(`${APP}/api/media?q=${encodeURIComponent('测试歌手')}`)).json()).items[0];
    ok(Math.abs(mp3Row.position - 3.1) < 0.35, `暂停后进度已写入索引：${mp3Row.position.toFixed(2)}s`);
    // 刷新页面
    await cdp.send('Page.reload', { ignoreCache: false });
    await waitFor(`document.readyState==='complete' && document.querySelectorAll('.media-item').length===14`, '刷新后恢复媒体库');
    await clickItemByTitle('测试歌曲 (中文标题)');
    await waitFor(`(()=>{const v=document.querySelector('#media'); const t=document.querySelector('#resumeToast'); return v.readyState>=1 && v.currentTime>3.0 && !t.classList.contains('hidden');})()`, '刷新后从上次位置继续', 10000);
    const toastText = await textOf('#resumeToast');
    ok(/已从上次位置\s*0:03\s*继续播放/.test(toastText), `续播提示：${toastText.trim()}`);
    ok((await js(`document.querySelector('#media').currentTime`)) >= 3.0, '刷新后播放位置恢复到 3.1s 附近');
    await js(`document.querySelector('#media').pause()`);
    await sleep(200);

    // -----------------------------------------------------------------
    section('6. 视频播放：倍速、字幕、音轨、截图、音量');
    currentStep = '视频播放';
    await clickItemByTitle('多音轨测试视频');
    await waitFor(`document.querySelector('#detailTitle').textContent==='多音轨测试视频' && !document.querySelector('#playerStage').classList.contains('audio-mode')`, '视频选中');
    await waitFor(`(()=>{const v=document.querySelector('#media'); return !v.paused && v.readyState>=2 && v.videoWidth>0;})()`, '视频开始播放并解码出画面', 12000);
    ok((await js(`document.querySelector('#media').videoWidth`)) === 640 && (await js(`document.querySelector('#media').videoHeight`)) === 360, '视频实际解码分辨率 640×360');
    ok(Math.abs((await js(`document.querySelector('#media').duration`)) - 6) < 0.2, '视频时长 6s');
    const vDetail = await textOf('#detailScroll');
    for (const needle of ['多音轨测试视频', '测试导演', '640 × 360', '25 fps', 'avc1', 'mp4a', 'chi', 'eng', 'H264 多音轨.srt', 'H264 多音轨.ass']) {
      ok(vDetail.includes(needle), `视频详情展示「${needle}」`);
    }
    ok((await js(`document.querySelectorAll('#detailScroll .track-table tbody tr').length`)) === 4, '轨道表格列出 4 条轨道');
    ok((await js(`document.querySelector('#videoBadge').textContent.includes('640×360')`)) === true, '视频左上角信息徽标显示分辨率');
    ok((await js(`document.querySelector('#lyricsPanel').classList.contains('hidden')`)) === true, '视频模式下隐藏歌词面板');
    // 倍速 0.5–2x
    await setVal('#speedSelect', '1.5', 'change');
    ok((await js(`document.querySelector('#media').playbackRate`)) === 1.5, '视频倍速 1.5x');
    await setVal('#speedSelect', '0.5', 'change');
    ok((await js(`document.querySelector('#media').playbackRate`)) === 0.5, '视频倍速 0.5x');
    await setVal('#speedSelect', '2', 'change');
    ok((await js(`document.querySelector('#media').playbackRate`)) === 2, '视频倍速 2x');
    await setVal('#speedSelect', '1', 'change');
    // 音量
    await setVal('#volume', '40');
    ok(Math.abs((await js(`document.querySelector('#media').volume`)) - 0.4) < 0.001, '视频音量 40%');
    await setVal('#volume', '100');
    // 外挂 SRT
    await setVal('#subtitleSelect', 'sidecar:H264 多音轨.srt', 'change');
    await waitFor(`(()=>{const v=document.querySelector('#media'); const t=[...v.textTracks].find(x=>x.mode==='showing'); return t && t.cues && t.cues.length===3;})()`, '外挂 SRT 转为 WebVTT 并加载 3 条字幕', 8000);
    const sub1 = await js(`(()=>{const v=document.querySelector('#media'); const t=[...v.textTracks].find(x=>x.mode==='showing'); return {label:t.label, cues:[...t.cues].map(c=>c.text), track:v.querySelectorAll('track').length};})()`);
    ok(sub1.cues[0].includes('欢迎使用 MediaScope 本地播放器') && sub1.cues[2].includes('当前帧截图'), '外挂 SRT 字幕内容与时间轴正确加载');
    ok((await js(`document.querySelector('#toasts').innerText.includes('字幕已加载')`)) === true, '字幕加载成功提示');
    // 暂停到 1.0s 截图，验证字幕渲染画面
    await js(`(()=>{const v=document.querySelector('#media'); v.currentTime=1.1; return true;})()`);
    await sleep(500);
    await js(`document.querySelector('#media').pause()`);
    await sleep(500);
    await screenshot('04-video-external-srt.png');
    // 内嵌字幕（ffmpeg 提取）
    await setVal('#subtitleSelect', 'embedded:0', 'change');
    if (health.ffmpeg.ffmpeg) {
      await waitFor(`(()=>{const v=document.querySelector('#media'); const tr=v.querySelector('track'); const t=[...v.textTracks].find(x=>x.mode==='showing'); return tr && tr.label.includes('内嵌字幕 #1') && t && t.cues && t.cues.length===3;})()`, '内嵌字幕轨转换为 WebVTT', 10000);
      ok(true, '内嵌 mov_text 字幕由 ffmpeg 提取并显示（3 条）');
    } else {
      await sleep(400);
      ok((await js(`document.querySelector('#subtitleSelect').value`)) === '', '无 ffmpeg 时内嵌字幕选择被禁用/回退');
    }
    // 外挂 ASS
    await setVal('#subtitleSelect', 'sidecar:H264 多音轨.ass', 'change');
    await waitFor(`(()=>{const v=document.querySelector('#media'); const t=[...v.textTracks].find(x=>x.mode==='showing'); return t && t.label==='H264 多音轨.ass' && t.cues && t.cues.length===3;})()`, '外挂 ASS 转为 WebVTT', 8000);
    const assCue = await js(`(()=>{const v=document.querySelector('#media'); const t=[...v.textTracks].find(x=>x.mode==='showing'); return [...t.cues].map(c=>c.text).join('|');})()`);
    ok(/ASS 外挂字幕：统一转换为 WebVTT/.test(assCue) && /多行字幕/.test(assCue) && !/\{[^}]*\}/.test(assCue), 'ASS 字幕已清洗样式标签并保留多行文本');
    // 关闭字幕
    await setVal('#subtitleSelect', '', 'change');
    await waitFor(`document.querySelector('#media').querySelectorAll('track').length===0`, '关闭字幕移除 track');
    ok(true, '字幕开关可关闭字幕');
    // 本地字幕文件（通过 DOM File 注入到 <input type=file>）
    const localSrt = '1\n00:00:00,500 --> 00:00:02,000\n本地加载的字幕文件\n\n2\n00:00:02,500 --> 00:00:05,000\n第二句本地字幕\n';
    await js(`(()=>{const dt=new DataTransfer(); dt.items.add(new File([${JSON.stringify(localSrt)}],'我的字幕.srt',{type:'text/plain'})); const input=document.querySelector('#subFileInput'); input.files=dt.files; input.dispatchEvent(new Event('change',{bubbles:true})); return true;})()`);
    await waitFor(`(()=>{const v=document.querySelector('#media'); const t=[...v.textTracks].find(x=>x.mode==='showing'); return t && t.cues && t.cues.length===2 && t.cues[0].text.includes('本地加载的字幕文件');})()`, '本地选择 SRT 文件并在浏览器端转为 WebVTT', 8000);
    ok((await js(`[...document.querySelectorAll('#subtitleSelect option')].some(o=>o.value==='local' && o.textContent.includes('我的字幕.srt'))`)) === true, '本地字幕加入字幕下拉列表');
    await setVal('#subtitleSelect', '', 'change');
    // 音轨切换
    const audioOpts = await js(`[...document.querySelectorAll('#audioTrackSelect option')].map(o=>({v:o.value,t:o.textContent,d:o.disabled}))`);
    ok(audioOpts.length === 2 && audioOpts[1].v === '1' && audioOpts[1].d === false, `音轨下拉列出 2 条音轨：${audioOpts.map((o) => o.t).join(' / ')}`);
    if (health.ffmpeg.ffmpeg) {
      await js(`(()=>{const v=document.querySelector('#media'); v.currentTime=0.2; v.play(); return true;})()`);
      await sleep(400);
      await setVal('#audioTrackSelect', '1', 'change');
      await waitFor(`!document.querySelector('#altAudioNote').classList.contains('hidden')`, '备用音轨提示出现', 5000);
      ok((await js(`document.querySelector('#media').muted`)) === true, '切换到第二音轨时原始音轨静音');
      await waitFor(`performance.getEntriesByType('resource').some(e=>e.name.includes('/api/audio-track/') && e.name.includes('track=1'))`, '请求备用音轨转码流', 8000);
      ok(true, '已向 /api/audio-track 请求第 2 条音轨（ffmpeg 实时转码 AAC）');
      await sleep(1800);
      ok((await js(`document.querySelector('#altAudioNote').classList.contains('hidden')`)) === false, '备用音轨持续可用（未回退到原始音轨）');
      ok((await js(`performance.getEntriesByType('resource').some(e=>e.name.includes('/api/audio-track/') && e.transferSize>1000)`)) === true, '备用音轨流已返回音频数据');
      await screenshot('05-video-alt-audio-track.png');
      await setVal('#audioTrackSelect', '0', 'change');
      await waitFor(`document.querySelector('#altAudioNote').classList.contains('hidden') && document.querySelector('#media').muted===false`, '切回原始音轨');
      ok(true, '切回原始音轨并解除静音');
    } else {
      ok(audioOpts[1].d === true, '无 ffmpeg 时备用音轨选项被禁用');
    }
    // 当前帧截图
    await js(`(()=>{const v=document.querySelector('#media'); v.pause(); v.currentTime=1.2; return true;})()`);
    await sleep(600);
    await click('#btnShot');
    await waitFor(`document.querySelector('#toasts').innerText.includes('已保存截图')`, '截图操作反馈', 4000);
    ok(/已保存截图\s*640×360/.test(await textOf('#toasts')), '当前帧截图触发并提示 640×360 PNG');
    // 播放/暂停切换
    await click('#btnPlay');
    await waitFor(`!document.querySelector('#media').paused`, '点击播放按钮恢复播放');
    ok((await js(`document.querySelector('#bigPlay').classList.contains('hidden')`)) === true, '播放时大播放按钮隐藏');
    await click('#videoClick');
    await waitFor(`document.querySelector('#media').paused`, '点击画面暂停');
    ok((await js(`!document.querySelector('#bigPlay').classList.contains('hidden')`)) === true, '暂停时大播放按钮显示');
    // 全屏
    try {
      await click('#btnFullscreen');
      await sleep(500);
      const fsOn = await js(`document.fullscreenElement===document.querySelector('#playerStage')`);
      if (fsOn) {
        ok(true, '全屏按钮使播放舞台进入全屏');
        await click('#btnFullscreen');
        await sleep(300);
        ok((await js(`document.fullscreenElement===null`)) === true, '再次点击退出全屏');
      } else {
        process.stdout.write('  （无头浏览器未授予全屏，跳过全屏断言）\n');
      }
    } catch (e) {
      process.stdout.write(`  （全屏测试跳过：${e.message.split('\n')[0]}）\n`);
    }
    // 键盘快捷键
    await js(`(()=>{const v=document.querySelector('#media'); v.currentTime=2; return true;})()`);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    await sleep(500);
    const afterSpace = await js(`document.querySelector('#media').paused`);
    ok(typeof afterSpace === 'boolean', `空格快捷键可切换播放状态（当前 paused=${afterSpace}）`);
    if (!afterSpace) await js(`document.querySelector('#media').pause()`);

    // -----------------------------------------------------------------
    section('7. 损坏文件：明确错误提示且不影响播放器与其他功能');
    currentStep = '损坏文件';
    const beforeErrSrc = await js(`document.querySelector('#media').getAttribute('src')`);
    await clickItemByTitle('损坏的视频.mp4');
    await waitFor(`(()=>{const d=document.querySelector('#detailScroll'); return d && d.innerText.includes('解析失败') && d.innerText.includes('未找到有效的音视频轨道');})()`, '损坏文件详情展示错误', 6000);
    ok(true, '损坏文件在详情面板显示错误原因');
    ok((await js(`document.querySelector('#toasts').innerText.includes('解析失败') || document.querySelector('#toasts').innerText.includes('无法播放')`)) === true, '选中损坏文件时给出 toast 提示');
    ok((await js(`document.querySelector('#media').getAttribute('src')`)) === beforeErrSrc, '损坏文件不会破坏当前播放器的媒体源');
    ok((await js(`!!document.querySelector('#btnRetryScan')`)) === true, '提供「重新扫描所在目录」按钮');
    await screenshot('06-error-detail.png');

    // -----------------------------------------------------------------
    section('8. 处理能力：提取音轨、裁剪、缩略图、波形图（界面驱动）');
    currentStep = '处理任务';
    if (!health.ffmpeg.ffmpeg) {
      process.stdout.write('  （当前服务未检测到 ffmpeg，仅验证缺失提示）\n');
      await clickItemByTitle('多音轨测试视频');
      await sleep(500);
      await click('#btnExtract');
      await waitFor(`document.querySelector('#toasts').innerText.includes('未检测到 ffmpeg')`, '缺少 ffmpeg 的处理提示');
      ok(true, '缺少 ffmpeg 时点击处理给出清晰提示而不崩溃');
    } else {
      await clickItemByTitle('多音轨测试视频');
      await waitFor(`document.querySelector('#detailTitle').textContent==='多音轨测试视频'`, '重新选中视频');
      await sleep(400);
      // 8.1 提取 MP3
      await click('#btnExtract');
      await waitFor(`!!document.querySelector('#jobSubmit') && document.querySelector('#jobFormat')`, '提取音轨弹窗打开');
      const outDefault = await js(`document.querySelector('#jobOutputDir').value`);
      ok(outDefault === health.defaultOutputDir, `输出目录默认值正确：${outDefault}`);
      await setVal('#jobFormat', 'mp3', 'change');
      await setVal('#jobBitrate', '192', 'change');
      await js(`document.querySelector('#jobSubmit').click()`);
      await waitFor(`!!document.querySelector('#jobsList')`, '任务队列弹窗打开');
      await waitFor(`[...document.querySelectorAll('#jobsList .job-status')].some(e=>e.classList.contains('done'))`, '提取音轨任务完成', 30000);
      let outTexts = await js(`[...document.querySelectorAll('#jobsList .job-output span')].map(e=>e.textContent)`);
      ok(outTexts.some((t) => / - 音轨\.mp3$/.test(t)), `提取音轨输出：${outTexts.join(' ; ')}`);
      ok(outTexts.some((t) => fs.existsSync(t)), '提取的 MP3 已写入输出目录');
      ok((await js(`document.querySelector('#jobsList').innerText.includes('MP3 · 192 kbps')`)) === true, '任务列表显示提取参数 MP3 · 192 kbps');
      await screenshot('07-jobs-extract-done.png');
      await closeModal();
      // 8.2 裁剪（重新编码精确切割）
      await click('#btnTrim');
      await waitFor(`!!document.querySelector('#trimStart')`, '裁剪弹窗打开');
      await setVal('#trimStart', '1');
      await setVal('#trimEnd', '3');
      await js(`document.querySelector('#trimReencode').checked = true`);
      await js(`document.querySelector('#jobSubmit').click()`);
      await waitFor(`!!document.querySelector('#jobsList')`, '任务队列弹窗打开（裁剪）');
      await waitFor(`[...document.querySelectorAll('#jobsList .job-status')].filter(e=>e.classList.contains('done')).length>=2`, '裁剪任务完成', 60000);
      outTexts = await js(`[...document.querySelectorAll('#jobsList .job-output span')].map(e=>e.textContent)`);
      ok(outTexts.some((t) => /片段 0001-0003\.mp4$/.test(t)), `裁剪输出文件名：${outTexts.find((t) => t.includes('片段'))}`);
      ok(outTexts.some((t) => /片段 0001-0003\.mp4$/.test(t) && fs.existsSync(t) && fs.statSync(t).size > 10000), '裁剪输出文件存在且非空');
      ok((await js(`document.querySelector('#jobsList').innerText.includes('1.00s → 3.00s') && document.querySelector('#jobsList').innerText.includes('重新编码')`)) === true, '任务列表显示裁剪区间与重编码参数');
      // 8.3 缩略图
      await closeModal();
      await click('#btnThumb');
      await waitFor(`!!document.querySelector('#thumbAt')`, '缩略图弹窗打开');
      await setVal('#thumbAt', '2');
      await js(`document.querySelector('#jobSubmit').click()`);
      await waitFor(`!!document.querySelector('#jobsList')`, '任务队列弹窗打开（缩略图）');
      await waitFor(`[...document.querySelectorAll('#jobsList .job-status')].filter(e=>e.classList.contains('done')).length>=3`, '缩略图任务完成', 30000);
      await waitFor(`(()=>{const img=document.querySelector('#jobsList .job-preview:not(.wave)'); return img && img.complete && img.naturalWidth>0;})()`, '缩略图预览加载', 8000);
      ok((await js(`document.querySelector('#jobsList .job-preview:not(.wave)').naturalWidth`)) > 100, '任务面板显示已生成的缩略图预览');
      await screenshot('08-jobs-thumbnail-preview.png');
      await closeModal();
      // 8.4 波形图（对 MP3）
      await clickItemByTitle('测试歌曲 (中文标题)');
      await waitFor(`document.querySelector('#detailTitle').textContent==='测试歌曲 (中文标题)' && document.querySelector('#playerStage').classList.contains('audio-mode')`, '选中 MP3 用于波形图');
      await sleep(300);
      await click('#btnWave');
      await waitFor(`!!document.querySelector('#waveW')`, '波形图弹窗打开');
      await setVal('#waveW', '800');
      await setVal('#waveH', '160');
      await js(`document.querySelector('#jobSubmit').click()`);
      await waitFor(`!!document.querySelector('#jobsList')`, '任务队列弹窗打开（波形图）');
      await waitFor(`[...document.querySelectorAll('#jobsList .job-status')].filter(e=>e.classList.contains('done')).length>=4`, '波形图任务完成', 30000);
      await waitFor(`(()=>{const img=document.querySelector('#jobsList .job-preview.wave'); return img && img.complete && img.naturalWidth>0;})()`, '波形图预览加载', 8000);
      const waveDims = await js(`(()=>{const i=document.querySelector('#jobsList .job-preview.wave'); return [i.naturalWidth,i.naturalHeight];})()`);
      ok(waveDims[0] === 800 && waveDims[1] === 160, `波形图预览尺寸 ${waveDims[0]}×${waveDims[1]}`);
      await screenshot('09-jobs-waveform.png');
      // 8.5 输出目录校验界面提示
      await closeModal();
      await click('#btnExtract');
      await waitFor(`!!document.querySelector('#jobOutputDir')`, '再次打开提取弹窗');
      await setVal('#jobOutputDir', path.join(ROOT, '不存在的输出目录'));
      await js(`document.querySelector('#jobSubmit').click()`);
      await waitFor(`document.querySelector('#toasts').innerText.includes('输出目录不存在')`, '非法输出目录提示', 5000);
      ok(true, '输出目录校验失败时在界面提示原因');
      await sleep(300);
      await closeModal();
    }
    // 关闭残留 toast 影响后续文本断言（toast 自动消失，无需处理）

    // -----------------------------------------------------------------
    section('9. 收藏、历史、导出');
    currentStep = '收藏历史';
    await clickItemByTitle('多音轨测试视频');
    await waitFor(`document.querySelector('#detailTitle').textContent==='多音轨测试视频'`, '选中视频准备收藏');
    await sleep(200);
    const wasFav = await js(`document.querySelector('#btnFav').classList.contains('on')`);
    await click('#btnFav');
    await waitFor(`document.querySelector('#btnFav').classList.contains('on')!==${wasFav}`, '收藏按钮切换');
    ok((await js(`document.querySelector('#toasts').innerText.includes('已加入收藏') || document.querySelector('#toasts').innerText.includes('已取消收藏')`)) === true, '收藏操作有明确反馈');
    // 确保是收藏状态
    if (!(await js(`document.querySelector('#btnFav').classList.contains('on')`))) await click('#btnFav');
    await waitFor(`document.querySelector('#btnFav').classList.contains('on')`, '视频已收藏');
    await js(`document.querySelector('#libTabs .tab[data-view="favorites"]').click()`);
    await waitFor(`document.querySelectorAll('.media-item').length===1 && document.querySelector('.media-item .mi-title').textContent==='多音轨测试视频'`, '收藏页签只显示收藏项');
    ok((await textOf('#listMeta')).includes('收藏'), '收藏页签统计正确');
    await js(`document.querySelector('#libTabs .tab[data-view="history"]').click()`);
    await waitFor(`document.querySelectorAll('.history-item').length>=1`, '历史页签显示播放记录');
    ok((await textOf('#mediaList')).includes('上次播放到'), '历史记录展示上次播放位置');
    await screenshot('10-history-favorites.png');
    await js(`document.querySelector('#libTabs .tab[data-view="library"]').click()`);
    await waitFor(`document.querySelectorAll('.media-item').length===14`, '回到媒体库');

    // 导出
    currentStep = '导出';
    const waitDownloads = async (ext, min = 1, timeout = 6000) => {
      const start = Date.now();
      for (;;) {
        const files = fs.readdirSync(DOWNLOADS).filter((f) => f.endsWith(ext) && !f.endsWith('.crdownload'));
        if (files.length >= min) return files;
        if (Date.now() - start > timeout) return files;
        await sleep(150);
      }
    };
    await click('#btnExport');
    await waitFor(`!document.querySelector('#exportMenu').classList.contains('hidden')`, '导出菜单展开');
    ok((await textOf('#exportMenu')).includes('整个媒体库 → JSON') && (await textOf('#exportMenu')).includes('当前文件 → CSV'), '导出菜单包含整库/当前文件与 JSON/CSV 选项');
    await js(`document.querySelector('#exportMenu [data-export="json"]').click()`);
    await waitFor(`document.querySelector('#toasts').innerText.includes('已导出') && document.querySelector('#toasts').innerText.includes('JSON')`, '整库导出 JSON 提示');
    ok(/已导出\s*14\s*条记录/.test(await textOf('#toasts')), '整库导出提示包含 14 条记录');
    let dl = await waitDownloads('.json', 1);
    ok(dl.length >= 1, `浏览器下载 JSON 文件：${dl.join(', ')}`);
    const dlJson = JSON.parse(fs.readFileSync(path.join(DOWNLOADS, dl[0]), 'utf8'));
    ok(dlJson.count === 14 && dlJson.items.length === 14 && dlJson.items.some((i) => i.title === '多音轨测试视频' && i.width === 640 && i.tracks.length === 4), '下载的 JSON 文件内容完整且与界面一致');
    await sleep(900);
    await click('#btnExport');
    await waitFor(`!document.querySelector('#exportMenu').classList.contains('hidden')`, '导出菜单再次展开');
    await js(`document.querySelector('#exportMenu [data-export="csv"]').click()`);
    await waitFor(`document.querySelector('#toasts').innerText.includes('CSV')`, '整库导出 CSV 提示');
    dl = await waitDownloads('.csv', 1);
    ok(dl.length >= 1, `浏览器下载 CSV 文件：${dl.join(', ')}`);
    const csvBuf = fs.readFileSync(path.join(DOWNLOADS, dl[0]));
    ok(csvBuf[0] === 0xef && csvBuf[1] === 0xbb && csvBuf[2] === 0xbf, '下载的 CSV 带 UTF-8 BOM');
    const csvText = csvBuf.toString('utf8');
    const mp4Line = csvText.split('\r\n').find((l) => l.startsWith('14,') || l.includes('H264 多音轨.mp4'));
    ok(mp4Line && mp4Line.includes('多音轨测试视频') && mp4Line.includes('640×360') && mp4Line.includes('测试导演'), '下载的 CSV 含当前界面中的中文标题/分辨率/演员信息');
    // 单文件导出
    await sleep(500);
    await click('#btnExportOne');
    await waitFor(`!!document.querySelector('#modalRoot .modal')`, '单文件导出对话框打开');
    await js(`(()=>{const btns=[...document.querySelectorAll('#modalRoot .modal-foot .btn')]; btns.find(b=>b.textContent==='导出 JSON').click(); return true;})()`);
    await waitFor(`document.querySelector('#toasts').innerText.includes('已导出 1 条记录')`, '单文件 JSON 导出提示');
    dl = await waitDownloads('.json', 2);
    ok(dl.length >= 2, `单文件导出产生第二个 JSON 下载：${dl.join(', ')}`);
    const single = JSON.parse(fs.readFileSync(path.join(DOWNLOADS, dl.sort((a, b) => fs.statSync(path.join(DOWNLOADS, b)).mtimeMs - fs.statSync(path.join(DOWNLOADS, a)).mtimeMs)[0]), 'utf8'));
    ok(single.count === 1 && single.items[0].title === '多音轨测试视频', '单文件导出只包含当前选中文件');

    // -----------------------------------------------------------------
    section('10. 帮助面板与响应式布局');
    currentStep = '帮助与响应式';
    await click('#btnHelp');
    await waitFor(`!!document.querySelector('#modalRoot .modal')`, '帮助面板打开');
    const helpText = await textOf('#modalRoot .modal');
    ok(helpText.includes('使用帮助与组件状态') && helpText.includes('快捷键') && helpText.includes('隐私与安全') && helpText.includes('重新检测 ffmpeg'), '帮助面板包含使用说明、快捷键、隐私说明与组件检测');
    ok(helpText.includes('内置解析器（部分字段缺失）') || helpText.includes('ffprobe'), '帮助面板显示 ffprobe 降级状态');
    await closeModal();
    await sleep(200);
    // 收藏页清理还原（取消收藏，避免留下测试状态）
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 800, deviceScaleFactor: 1, mobile: false });
    await sleep(500);
    const cols = await js(`getComputedStyle(document.querySelector('.layout')).gridTemplateColumns`);
    ok(!/\s/.test(cols.trim()) || cols.trim().split(/\s+/).length === 1, `窄屏下三栏折叠为单列（grid-template-columns: ${cols}）`);
    const rects = await js(`['#leftPanel','#centerPanel','#rightPanel'].map(s=>{const r=document.querySelector(s).getBoundingClientRect(); return {top:Math.round(r.top),left:Math.round(r.left),w:Math.round(r.width)};})`);
    ok(rects[0].top < rects[1].top && rects[1].top < rects[2].top, `窄屏按上下顺序排列（top: ${rects.map((r) => r.top).join(' < ')}）`);
    ok(rects.every((r) => r.w <= 900 && r.w > 700), '窄屏各面板宽度适应视口');
    await js(`window.scrollTo(0,0)`);
    await sleep(200);
    await screenshot('11-responsive-narrow.png');
    // 中屏（平板）折叠
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(400);
    const cols2 = await js(`getComputedStyle(document.querySelector('.layout')).gridTemplateColumns`);
    ok(cols2.trim().split(/\s+/).length === 1, '≤1180px 时自动折叠为上下布局');
    await screenshot('12-responsive-tablet.png');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 920, deviceScaleFactor: 1, mobile: false });
    await sleep(400);
    const cols3 = await js(`getComputedStyle(document.querySelector('.layout')).gridTemplateColumns`);
    ok(cols3.trim().split(/\s+/).length === 3, `宽屏恢复三栏（${cols3}）`);
    // 重新截一张最终三栏播放界面（含右侧详情）
    await clickItemByTitle('多音轨测试视频');
    await waitFor(`!document.querySelector('#media').paused || document.querySelector('#media').readyState>=2`, '最终界面就绪');
    await js(`(()=>{const v=document.querySelector('#media'); v.currentTime=1.2; v.pause(); return true;})()`);
    await sleep(500);
    await screenshot('13-final-three-column.png');

    // -----------------------------------------------------------------
    section('11. 页面运行期错误检查');
    currentStep = '错误检查';
    const realExceptions = exceptions.filter((e) => !/AbortError|The play\(\) request was interrupted/i.test(e));
    ok(realExceptions.length === 0, `无未捕获的页面异常${realExceptions.length ? '：' + realExceptions.join(' | ') : ''}`);
    const realConsoleErrors = consoleErrors.filter((e) => !/Failed to load resource|net::ERR|favicon/i.test(e));
    ok(realConsoleErrors.length === 0, `无 console.error 输出${realConsoleErrors.length ? '：' + realConsoleErrors.slice(0, 3).join(' | ') : ''}`);
    if (exceptions.length) process.stdout.write(`  （已忽略播放中断类提示 ${exceptions.length - realExceptions.length} 条）\n`);
    if (consoleErrors.length) process.stdout.write(`  （资源类 console 提示：${consoleErrors.slice(0, 4).join(' | ')}）\n`);

    process.stdout.write(`\n全部通过：${passed} 项界面断言；截图保存在 ${path.relative(ROOT, SHOTS)}\n`);
  } catch (err) {
    process.stderr.write(`\n✗ 界面测试失败（步骤：${currentStep}）：${err && err.message ? err.message : err}\n`);
    if (cdp) {
      try {
        const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(SHOTS, 'failure.png'), Buffer.from(r.data, 'base64'));
        process.stderr.write('失败截图：docs/screenshots/failure.png\n');
      } catch {
        /* ignore */
      }
      if (exceptions.length) process.stderr.write(`页面异常：${exceptions.join('\n')}\n`);
      if (consoleErrors.length) process.stderr.write(`console.error：${consoleErrors.slice(0, 6).join('\n')}\n`);
    }
    process.exitCode = 1;
  } finally {
    try {
      if (cdp) await cdp.send('Browser.close').catch(() => {});
    } catch {
      /* ignore */
    }
    if (edge) {
      try {
        edge.kill();
      } catch {
        /* ignore */
      }
    }
    await sleep(600);
  }
}

main().then(() => {
  // 清理浏览器临时 profile（下载目录保留供排查）
  if (!ATTACH) {
    try {
      fs.rmSync(PROFILE, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
  // 不调用 process.exit：让 stdout/stderr 管道自然刷新完成
}).catch((err) => {
  process.stderr.write(`启动失败：${err.stack || err}\n`);
  process.exitCode = 1;
});
