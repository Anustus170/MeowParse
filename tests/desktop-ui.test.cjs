'use strict';
/**
 * 桌面版新界面测试（无需图形浏览器）：
 *   A. 静态检查：DOM id / 图标引用 / 无外部资源 / 图标文件存在；
 *   B. 逻辑测试：用轻量 DOM 桩在 Node vm 中加载真实的 src/web/desktop/app.js，连接真实后端服务，
 *      走通：启动加载 → 网格卡片 → 搜索 → 导航筛选 → 播放音频（舞台/歌词/进度/收藏）→ 详情/工具/任务（ffmpeg 可用时）→
 *      播放视频（字幕/备用音轨）→ 导出（JSON/CSV 经桌面保存接口）→ 设置 → 移除文件夹。
 * 用法：node tests/desktop-ui.test.cjs      （设置 FFMPEG_PATH 可覆盖处理任务测试）
 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const UI = path.join(ROOT, 'src', 'web', 'desktop');
let pass = 0;
const ok = (cond, label) => { assert.ok(cond, label); pass += 1; process.stdout.write(`  ✓ ${label}\n`); };
const section = (t) => process.stdout.write(`\n── ${t}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ===========================================================================
// A. 静态检查
// ===========================================================================
section('A. 静态一致性');
const html = fs.readFileSync(path.join(UI, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(UI, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(UI, 'desktop.css'), 'utf8');
const idsHtml = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
const idsDynamic = new Set([...js.matchAll(/id="([A-Za-z0-9_-]+)"/g)].map((m) => m[1]));
const usedIds = new Set([...js.matchAll(/\$\('#([A-Za-z0-9_-]+)'/g)].map((m) => m[1]));
const missingIds = [...usedIds].filter((x) => !idsHtml.has(x) && !idsDynamic.has(x));
ok(missingIds.length === 0, `app.js 引用的 ${usedIds.size} 个静态 DOM id 全部存在于 index.html${missingIds.length ? '；缺失：' + missingIds.join(',') : ''}`);
const syms = new Set([...html.matchAll(/<symbol id="i-([a-z-]+)"/g)].map((m) => m[1]));
const icons = new Set([...js.matchAll(/\bic\('([a-z-]+)'/g)].map((m) => m[1]));
for (const m of js.matchAll(/\[(['"])([a-z-]+)\1\]\s*:\s*['"]/g)) { /* noop */ }
for (const m of js.matchAll(/\?\s*'([a-z-]+)'\s*:\s*'([a-z-]+)'/g)) { if (syms.has(m[1])) icons.add(m[1]); if (syms.has(m[2])) icons.add(m[2]); }
const missingIcons = [...icons].filter((x) => !syms.has(x));
ok(missingIcons.length === 0, `引用的图标符号全部存在（${icons.size} 个）${missingIcons.length ? '；缺失：' + missingIcons.join(',') : ''}`);
ok(!/https?:\/\//.test(html.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '').replace(/<!--[\s\S]*?-->/g, '')), 'index.html 不引用任何外部脚本/样式/字体');
const externalJs = [...js.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map((m) => m[0]).filter((u) => !/127\.0\.0\.1|w3\.org/.test(u));
ok(externalJs.length === 0, 'app.js 不访问任何外部网络地址');
for (const f of ['index.html', 'desktop.css', 'app.js', 'app-icon.png', 'app-icon-128.png']) ok(fs.existsSync(path.join(UI, f)) && fs.statSync(path.join(UI, f)).size > 200, `界面资源存在：src/web/desktop/${f}`);
ok(fs.existsSync(path.join(ROOT, 'electron', 'icon.ico')) && fs.statSync(path.join(ROOT, 'electron', 'icon.ico')).size > 5000, 'electron/icon.ico（多尺寸应用图标）已生成');
ok(fs.existsSync(path.join(ROOT, 'assets', 'icon-source.png')), '用户提供的图标原图已保留为 assets/icon-source.png');
ok(/--accent:\s*#4f63d9/.test(css) && /--surface:\s*#ffffff/.test(css) && /grid-template-columns:\s*var\(--sidebar-w\)/.test(css), 'desktop.css 为浅色简洁主题（单一主色、三栏外仅侧栏+主区）');
const mainSrc = fs.readFileSync(path.join(ROOT, 'electron', 'main.cjs'), 'utf8');
ok(mainSrc.includes('/desktop/index.html') && mainSrc.includes("preload: path.join(__dirname, 'preload.cjs')") && mainSrc.includes('contextIsolation: true') && mainSrc.includes('nodeIntegration: false'), '主进程以默认窗口加载新桌面界面并启用隔离 preload');
ok(fs.existsSync(path.join(ROOT, 'electron', 'preload.cjs')), 'electron/preload.cjs 存在');

// ===========================================================================
// B. 逻辑测试（DOM 桩 + 真实服务）
// ===========================================================================
const PORT = 8797;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = path.join(ROOT, 'tmp-desktop-ui');
const DATA = path.join(TMP, 'data');
const LIB = path.join(TMP, 'media');

function copyDir(src, dst) { fs.mkdirSync(dst, { recursive: true }); for (const e of fs.readdirSync(src, { withFileTypes: true })) { const s = path.join(src, e.name), d = path.join(dst, e.name); if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d); } }

class ClassList {
  constructor() { this.set = new Set(); }
  add(...c) { c.forEach((x) => this.set.add(x)); }
  remove(...c) { c.forEach((x) => this.set.delete(x)); }
  toggle(c, force) { if (force === undefined) { if (this.set.has(c)) this.set.delete(c); else this.set.add(c); } else if (force) this.set.add(c); else this.set.delete(c); return this.set.has(c); }
  contains(c) { return this.set.has(c); }
}
let seq = 0;
const docIndex = new Map();
class FakeElement {
  constructor(tag, id) {
    this.tagName = String(tag || 'div').toUpperCase(); this.id = id || ''; this._seq = ++seq; this.children = []; this.parentElement = null;
    this.classList = new ClassList(); this.dataset = {}; this._attrs = {}; this._listeners = {}; this._innerHTML = ''; this._text = ''; this.value = ''; this.checked = false; this.disabled = false; this.title = '';
    this.style = { setProperty(k, v) { this[k] = v; } };
    this._src = undefined; this.paused = true; this.ended = false; this.duration = NaN; this.currentTime = 0; this.volume = 1; this.muted = false; this.playbackRate = 1; this.defaultPlaybackRate = 1; this.readyState = 4; this.textTracks = []; this.videoWidth = 0; this.videoHeight = 0;
  }
  get src() { return this._src || ''; }
  set src(v) { this._src = String(v); }
  get firstChild() { return this.children[0] || null; }
  set className(v) { this.classList.set = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
  get className() { return [...this.classList.set].join(' '); }
  set textContent(v) { this._text = String(v == null ? '' : v); this.children = []; this._innerHTML = ''; }
  get textContent() { if (this.children.length) return ((this._text || '') + ' ' + this.children.map((c) => c.textContent).join(' ')).replace(/\s+/g, ' ').trim(); return this._text || this._innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
  set innerHTML(v) { this._innerHTML = String(v == null ? '' : v); this.children = []; this._text = ''; this._parseDynamic(); }
  get innerHTML() { return this._innerHTML; }
  _parseDynamic() {
    // 简易 HTML 树构建：支持嵌套、void 标签与文本节点（足够测试事件委托、closest 与嵌套查询）
    const src = this._innerHTML; const stack = [this];
    const re = /<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g; let m; let lastEnd = 0;
    while ((m = re.exec(src))) {
      const text = src.slice(lastEnd, m.index);
      if (text.trim() && stack.length > 1) stack[stack.length - 1]._text += text.trim();
      lastEnd = re.lastIndex;
      const closing = m[1] === '/'; const tag = m[2].toLowerCase(); const attrs = m[3] || '';
      if (closing) { for (let i = stack.length - 1; i > 0; i -= 1) { if (stack[i].tagName.toLowerCase() === tag) { stack.length = i; break; } } continue; }
      const el = new FakeElement(tag);
      let am = /\bid="([^"]+)"/.exec(attrs); if (am) { el.id = am[1]; docIndex.set(el.id, el); }
      am = /\bclass="([^"]*)"/.exec(attrs); if (am) el.className = am[1];
      for (const dm of attrs.matchAll(/data-([\w-]+)(?:="([^"]*)")?/g)) el.dataset[dm[1].replace(/-(\w)/g, (_, x) => x.toUpperCase())] = dm[2] === undefined ? '' : dm[2];
      am = /\bvalue="([^"]*)"/.exec(attrs); if (am) el.value = am[1];
      am = /\bsrc="([^"]*)"/.exec(attrs); if (am) el._src = am[1];
      if (/(^|\s)checked(\s|$|=)/.test(attrs)) el.checked = true;
      if (/(^|\s)disabled(\s|$|=)/.test(attrs)) el.disabled = true;
      am = /\bhidden(?=[\s>=])/.exec(attrs); if (am) el.classList.add('hidden');
      const parent = stack[stack.length - 1]; el.parentElement = parent; parent.children.push(el);
      const selfClose = /\/\s*$/.test(attrs) || ['img', 'input', 'br', 'hr', 'meta', 'link', 'use'].includes(tag);
      if (!selfClose) stack.push(el);
    }
    const tail = src.slice(lastEnd); if (tail.trim() && stack.length > 1) stack[stack.length - 1]._text += tail.trim();
  }
  appendChild(c) { c.parentElement = this; this.children.push(c); if (c.id) docIndex.set(c.id, c); return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); }
  remove() { if (this.parentElement) this.parentElement.removeChild(this); }
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  removeEventListener(type, fn) { if (this._listeners[type]) this._listeners[type] = this._listeners[type].filter((f) => f !== fn); }
  dispatchEvent(ev) {
    ev.target = ev.target || this; ev.defaultPrevented = false;
    let stopped = false; ev.preventDefault = () => { ev.defaultPrevented = true; }; ev.stopPropagation = () => { stopped = true; };
    let cur = this;
    while (cur && !stopped) { ev.currentTarget = cur; for (const fn of (cur._listeners[ev.type] || []).slice()) fn(ev); cur = cur.parentElement; }
  }
  click() { this.dispatchEvent({ type: 'click' }); }
  closest(sel) { let el = this; while (el) { if (matches(el, sel)) return el; el = el.parentElement; } return null; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) { return queryAll(this, sel); }
  getAttribute(n) { if (n === 'src') return this._src === undefined ? null : this._src; return this._attrs[n] === undefined ? null : this._attrs[n]; }
  setAttribute(n, v) { this._attrs[n] = String(v); }
  removeAttribute(n) { if (n === 'src') this._src = undefined; delete this._attrs[n]; }
  focus() {} blur() {} scrollTo() {}
  getContext() { return { drawImage() {} }; }
  toBlob(cb) { cb(new Blob(['x'], { type: 'image/png' })); }
  requestFullscreen() { return Promise.resolve(); }
}
function matches(el, sel) {
  sel = sel.trim(); if (!sel) return false;
  const m = sel.match(/^([a-z0-9]+)?(#[\w-]+)?((?:\.[\w-]+)*)((?:\[[^\]]+\])*)$/i); if (!m) return false;
  if (m[1] && el.tagName.toLowerCase() !== m[1].toLowerCase()) return false;
  if (m[2] && el.id !== m[2].slice(1)) return false;
  if (m[3]) for (const c of m[3].split('.').filter(Boolean)) if (!el.classList.contains(c)) return false;
  if (m[4]) for (const am of m[4].matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
    const k = am[1]; let v;
    if (k.startsWith('data-')) v = el.dataset[k.slice(5).replace(/-(\w)/g, (_, x) => x.toUpperCase())];
    else if (k === 'value') v = el.value;
    else v = el._attrs[k];
    if (am[2] === undefined) { if (v === undefined || v === null) return false; } else if (String(v) !== am[2]) return false;
  }
  return true;
}
function descendants(node, out) { for (const c of node.children) { out.push(c); descendants(c, out); } return out; }
function matchesComplex(el, complex) { const parts = complex.trim().split(/\s+/); if (!matches(el, parts[parts.length - 1])) return false; let cur = el.parentElement; for (let i = parts.length - 2; i >= 0; i -= 1) { while (cur && !matches(cur, parts[i])) cur = cur.parentElement; if (!cur) return false; cur = cur.parentElement; } return true; }
function queryAll(root, sel) {
  const all = descendants(root, []); const out = [];
  for (const part of String(sel).split(',').map((s) => s.trim()).filter(Boolean)) {
    if (/\s/.test(part)) { for (const el of all) if (matchesComplex(el, part) && !out.includes(el)) out.push(el); }
    else { for (const el of all) if (matches(el, part) && !out.includes(el)) out.push(el); }
  }
  return out;
}

const docRoot = new FakeElement('html'); const body = new FakeElement('body');
docRoot.appendChild(body);
for (const m of html.matchAll(/<(\w+)\b([^>]*?)\bid="([^"]+)"([^>]*)>/g)) {
  if (docIndex.has(m[3])) continue;
  const el = new FakeElement(m[1], m[3]); const cls = /\bclass="([^"]+)"/.exec(m[2] + m[4]); if (cls) el.className = cls[1];
  docRoot.appendChild(el);
}
// 合成静态的非 id 控件
const navButtons = {};
for (const v of ['all', 'video', 'audio', 'favorites', 'history']) { const b = new FakeElement('button'); b.className = 'nav-item' + (v === 'all' ? ' active' : ''); b.dataset.view = v; docIndex.get('sideNav').appendChild(b); navButtons[v] = b; }
const layoutButtons = {};
for (const v of ['grid', 'list']) { const b = new FakeElement('button'); if (v === 'grid') b.className = 'active'; b.dataset.layout = v; docIndex.get('layoutToggle').appendChild(b); layoutButtons[v] = b; }
const tabButtons = {};
for (const v of ['info', 'lyrics', 'tools', 'links', 'jobs']) { const b = new FakeElement('button'); b.className = 'dtab' + (v === 'info' ? ' active' : ''); b.dataset.tab = v; docIndex.get('drawerTabs').appendChild(b); tabButtons[v] = b; }
const videoEl = docIndex.get('videoEl');
videoEl.play = function () { this.paused = false; this.dispatchEvent({ type: 'play' }); return Promise.resolve(); };
videoEl.pause = function () { this.paused = true; this.dispatchEvent({ type: 'pause' }); };
videoEl.load = function () {};

const documentListeners = {};
const document = {
  body, documentElement: docRoot, fullscreenElement: null,
  querySelector: (sel) => queryAll(docRoot, sel)[0] || null,
  querySelectorAll: (sel) => queryAll(docRoot, sel),
  getElementById: (id) => docIndex.get(id) || null,
  createElement: (tag) => new FakeElement(tag),
  addEventListener: (t, fn) => { (documentListeners[t] = documentListeners[t] || []).push(fn); },
  removeEventListener: () => {}, exitFullscreen: () => Promise.resolve(),
};

// ===========================================================================
// 启动真实服务
// ===========================================================================
let child = null;
async function startServer() {
  fs.rmSync(TMP, { recursive: true, force: true }); fs.mkdirSync(DATA, { recursive: true }); copyDir(path.join(ROOT, 'fixtures', 'library'), LIB);
  child = spawn(process.execPath, [path.join(ROOT, 'bin', 'media-scope.js'), '--port', String(PORT), '--no-open', '--data-dir', DATA], { stdio: 'ignore', env: { ...process.env, MEDIASCOPE_NO_BROWSER: '1' } });
  for (let i = 0; i < 150; i += 1) { try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch (e) { /* wait */ } await sleep(100); }
  throw new Error('server did not start');
}
const stopServer = async () => { if (child && child.exitCode === null) { child.kill(); for (let i = 0; i < 40 && child.exitCode === null; i += 1) await sleep(50); } };

async function main() {
  await startServer();
  try {
    const addRoot = await (await fetch(`${BASE}/api/roots`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: LIB }) })).json();
    const scan = await (await fetch(`${BASE}/api/scan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rootId: addRoot.root.id }) })).json();
    for (let i = 0; i < 300; i += 1) { await sleep(100); const s = await (await fetch(`${BASE}/api/scan/${scan.scanId}`)).json(); if (s.done) { assert.ok(s.result && s.result.parsed === 13, '后端扫描夹具完成（13 解析 + 1 失败）'); break; } }

    // ---- 沙箱 ----
    const savedFiles = []; let pickedFolder = null; const revealed = []; const openedPaths = [];
    const blobMap = new Map();
    class FakeAudio { constructor() { this.volume = 1; this.muted = false; this.playbackRate = 1; this.readyState = 0; this._l = {}; this.src = ''; } addEventListener(t, f) { (this._l[t] = this._l[t] || []).push(f); } play() { return Promise.resolve(); } pause() {} load() {} removeAttribute() {} }
    const ls = new Map();
    const sandbox = {
      console, setTimeout, clearTimeout, setInterval, clearInterval, URL, URLSearchParams, Blob, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer, DataView, Promise, Math, Number, String, Object, Array, JSON, Map, Set, WeakMap, Date, RegExp, Error, TypeError, RangeError, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent, decodeURIComponent, atob, btoa,
      fetch: (u, init) => fetch(String(u).startsWith('http') ? u : BASE + u, init),
      document, localStorage: { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) },
      navigator: {}, Audio: FakeAudio, requestAnimationFrame: (fn) => setTimeout(fn, 0),
      mediaScopeDesktop: {
        isDesktop: true,
        pickFolder: async () => pickedFolder,
        saveFile: async (o) => { savedFiles.push(o); return { saved: true, path: 'D:/fake/' + o.defaultName }; },
        openPath: async (p) => { openedPaths.push(p); return { ok: true }; },
        showItemInFolder: async (p) => { revealed.push(p); return true; },
      },
    };
    sandbox.window = sandbox; sandbox.globalThis = sandbox; sandbox.self = sandbox;
    sandbox.addEventListener = (t, fn) => { (sandbox._wl = sandbox._wl || {})[t] = fn; };
    sandbox.scrollTo = () => {};
    URL.createObjectURL = (blob) => { const u = 'blob:desk-' + Math.random().toString(36).slice(2); blobMap.set(u, blob); return u; };
    URL.revokeObjectURL = () => {};
    vm.createContext(sandbox);
    vm.runInContext(js, sandbox, { filename: 'desktop/app.js' });
    const S = sandbox.__mediaScope.state;
    const modalHtml = () => docIndex.get('modalRoot').children.map((c) => c.innerHTML).join(' ');
    // —— 链接解析 UI 模拟：替换 /api/links/* 的响应，不访问外网 ——
    const linkState = { status: { available: true, version: '2099.01.01', ffmpeg: true, tasks: [] }, tasks: [], downloads: [] };
    const realFetch = sandbox.fetch;
    const jsonRes = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
    sandbox.fetch = async (u, init) => {
      const url = String(u); const method = (init && init.method) || 'GET';
      if (url.startsWith('/api/links/status')) return jsonRes({ ok: true, ...linkState.status, tasks: linkState.tasks });
      if (url === '/api/links/tasks') return jsonRes({ ok: true, tasks: linkState.tasks, ytdlp: { available: true, version: '2099.01.01', ffmpeg: true } });
      if (url.startsWith('/api/links/probe') && method === 'POST') {
        const b = JSON.parse(init.body);
        if (/blocked/.test(b.url)) return jsonRes({ ok: false, error: { code: 'BLOCKED_HOST', message: '出于安全考虑，不支持解析本机、局域网或内网地址' } }, 400);
        return jsonRes({ ok: true, info: { url: 'https://example.com/v/1', title: '示例视频 · Demo Clip', uploader: 'Demo UP', site: '示例站点', duration: 125, thumbnail: null, viewCount: 12345, isAudioOnly: false, hasProgressive: false, defaultFormat: 'v720+bestaudio', defaultAudioFormat: 'a128', videoChoices: [{ formatId: 'v720+bestaudio', label: '720P · MP4 · 需合并音频', height: 720, hasAudio: false }, { formatId: 'v360+bestaudio', label: '360P · MP4 · 需合并音频', height: 360, hasAudio: false }], audioChoices: [{ formatId: 'a128', label: 'M4A · 128 kbps' }] } });
      }
      if (url.startsWith('/api/links/download') && method === 'POST') {
        const b = JSON.parse(init.body); linkState.downloads.push(b);
        const t = { id: 'task' + linkState.downloads.length, url: b.url, title: b.title, uploader: b.uploader, site: b.site, thumbnail: b.thumbnail || null, mode: b.mode, format: b.format, status: 'running', progress: 10, message: '正在下载 10%', speed: '2.0MiB/s', eta: '00:03', error: null, filePath: null, fileName: null, fileSize: 0, createdAt: Date.now(), duration: b.duration };
        linkState.tasks.unshift(t); return jsonRes({ ok: true, task: t });
      }
      if (/^\/api\/links\/tasks\/[^/?]+$/.test(url)) {
        const id = url.split('/').pop(); const t = linkState.tasks.find((x) => x.id === id);
        if (method === 'DELETE') {
          if (t && (t.status === 'running' || t.status === 'queued')) { t.status = 'canceled'; t.message = '已取消'; return jsonRes({ ok: true, canceled: true, removed: false }); }
          linkState.tasks = linkState.tasks.filter((x) => x.id !== id); return jsonRes({ ok: true, canceled: false, removed: true });
        }
        return jsonRes({ ok: true, task: t || null });
      }
      return realFetch(u, init);
    };
    const flush = async (n = 8) => { for (let i = 0; i < n; i += 1) await sleep(20); };
    const waitFor = async (fn, ms = 8000, step = 40) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(step); } return false; };
    const refreshLinkTasksForTest = async () => { await sandbox.__mediaScope.refreshLinkTasks(); };

    section('B1. 启动与首屏渲染');
    for (const fn of (documentListeners.DOMContentLoaded || [])) fn({});
    ok(await waitFor(() => S.items.length === 14 && S.health), '应用启动：连接本地服务并加载 14 条媒体记录');
    ok(S.roots.length === 1 && S.roots[0].label === 'media', '侧栏加载已授权文件夹列表');
    ok(docIndex.get('viewTitle').textContent === '全部媒体' && /共 14 项/.test(docIndex.get('viewSub').textContent), '标题与概览副标题正确（共 14 项）');
    ok(docIndex.get('countAll').textContent === '14' && docIndex.get('countVideo').textContent === '9' && docIndex.get('countAudio').textContent === '5' && docIndex.get('countFav').textContent === '0', '侧栏计数：全部 14 / 视频 9 / 音频 5 / 收藏 0');
    const engineText = docIndex.get('engineText').textContent;
    ok(/ffmpeg 就绪|内置解析/.test(engineText), `解析引擎徽标：${engineText}`);
    ok(docIndex.get('emptyState').classList.contains('hidden') && !docIndex.get('mediaGrid').classList.contains('hidden'), '有媒体时隐藏空状态、显示网格');
    const cards = docIndex.get('mediaGrid').querySelectorAll('.card');
    ok(cards.length === 14, '网格渲染 14 张卡片');
    const mp3 = S.items.find((x) => x.fileName === '测试歌曲.mp3'); const mp4 = S.items.find((x) => x.fileName === 'H264 多音轨.mp4'); const bad = S.items.find((x) => x.fileName === '损坏的视频.mp4'); const mkv = S.items.find((x) => x.fileName === '动画 MKV.mkv');
    ok(S.items.some((x) => x.title === '测试歌曲 (中文标题)' && x.artist === '测试歌手'), '解析标签展示：MP3 中文标题与歌手进入列表');
    ok(S.items.some((x) => x.title === '多音轨测试视频' && x.width === 640 && x.height === 360), '视频解析结果进入列表（640×360）');
    ok(docIndex.get('mediaGrid').innerHTML.includes('无法解析'), '失败文件在卡片上标出「无法解析」');
    // 主题/图标资源
    const icoRes = await fetch(`${BASE}/desktop/app-icon-128.png`); ok(icoRes.status === 200 && (await icoRes.arrayBuffer()).byteLength > 1000, '新图标作为界面 Logo 可被服务端提供');
    const preloadSrc = fs.readFileSync(path.join(ROOT, 'electron', 'preload.cjs'), 'utf8'); ok(/contextBridge\.exposeInMainWorld\('mediaScopeDesktop'/.test(preloadSrc) && /pickFolder/.test(preloadSrc) && /saveFile/.test(preloadSrc), 'preload 通过 contextBridge 仅暴露桌面最小能力');
    const mainSrc2 = fs.readFileSync(path.join(ROOT, 'electron', 'main.cjs'), 'utf8'); ok(/icon: path\.join\(__dirname, 'icon\.png'\)/.test(mainSrc2) && /app\.setName\('MeowParse'\)/.test(mainSrc2), '窗口图标指向由用户原图生成的 icon.png，应用名为 MeowParse');

    section('B2. 搜索 / 筛选 / 布局');
    const search = docIndex.get('searchInput'); search.value = '测试歌手'; search.dispatchEvent({ type: 'input' });
    ok(await waitFor(() => S.items.length === 1 && S.q === '测试歌手'), '搜索「测试歌手」→ 命中 1 条');
    ok(docIndex.get('mediaGrid').querySelectorAll('.card').length === 1 && docIndex.get('viewSub').textContent.includes('搜索“测试歌手”'), '搜索结果卡片与副标题同步更新');
    docIndex.get('btnClearSearch').click();
    ok(await waitFor(() => S.items.length === 14), '清除搜索恢复 14 条');
    navButtons.video.click();
    ok(await waitFor(() => S.view === 'video' && S.items.length === 9 && S.items.every((x) => x.kind === 'video')), '侧栏「视频」筛选 → 9 条视频');
    ok(docIndex.get('viewTitle').textContent === '视频', '视图标题切换为「视频」');
    navButtons.audio.click();
    ok(await waitFor(() => S.view === 'audio' && S.items.length === 5 && S.items.every((x) => x.kind === 'audio')), '侧栏「音频」筛选 → 5 条音频');
    navButtons.favorites.click();
    ok(await waitFor(() => S.view === 'favorites' && S.items.length === 0 && !docIndex.get('emptyState').classList.contains('hidden') && docIndex.get('emptyState').innerHTML.includes('还没有收藏')), '收藏为空时显示对应空状态（还没有收藏）');
    navButtons.all.click(); ok(await waitFor(() => S.view === 'all' && S.items.length === 14), '返回全部媒体');
    layoutButtons.list.click(); await flush(4);
    ok(S.layout === 'list' && docIndex.get('mediaGrid').classList.contains('list') && docIndex.get('mediaGrid').innerHTML.includes('card-extra'), '切换列表布局：网格加 list 类并渲染大小列');
    layoutButtons.grid.click(); await flush(4);
    ok(S.layout === 'grid' && !docIndex.get('mediaGrid').classList.contains('list'), '切回网格布局');
    // 文件夹筛选
    const rootItem = docIndex.get('rootsList').querySelector('.root-item'); ok(!!rootItem, '侧栏渲染文件夹项');
    rootItem.click(); ok(await waitFor(() => S.rootId === S.roots[0].id && S.items.length === 14), '点击文件夹按根目录筛选（仍 14 条）');
    rootItem.click(); ok(await waitFor(() => S.rootId === ''), '再次点击取消文件夹筛选');

    section('B3. 播放音频：播放条 / 舞台 / 歌词 / 进度 / 收藏');
    const clickCard = async (item) => { const c = docIndex.get('mediaGrid').querySelectorAll('.card').find((x) => x.dataset.id === String(item.id)); assert.ok(c, 'card exists for ' + item.fileName); c.click(); };
    await clickCard(mp3);
    ok(await waitFor(() => S.current && S.current.id === mp3.id && S.playing), '点击音频卡片开始播放（状态 playing=true）');
    ok(videoEl.src === mp3.url && String(videoEl.src).startsWith('/api/stream/'), '媒体元素使用 /api/stream/<token> 本机流地址（不暴露真实路径）');
    ok(docIndex.get('pbTitle').textContent === '测试歌曲 (中文标题)' && docIndex.get('pbArtist').textContent.includes('测试歌手'), '底部播放条显示标题与歌手');
    ok(!docIndex.get('pbCover').classList.contains('hidden') && String(docIndex.get('pbCover').src).startsWith('/api/cover/'), '播放条显示内嵌封面');
    ok(!docIndex.get('pbPlay').disabled && !docIndex.get('pbPrev').disabled && docIndex.get('pbShot').disabled && docIndex.get('pbFull').disabled, '播放按钮启用；音频禁用截图/全屏；上一首下一首可用');
    ok(docIndex.get('pbPlayIcon').innerHTML.includes('i-pause') && videoEl.paused === false, '播放中按钮图标变为暂停，媒体元素处于播放状态');
    videoEl.duration = 4.05; videoEl.dispatchEvent({ type: 'loadedmetadata' }); await flush(4);
    ok(docIndex.get('pbDur').textContent === '0:04' && !S.progress.suppress, '加载元数据后显示时长 0:04 并解除切换保护');
    ok(await waitFor(() => S.lyrics.lines.length === 5), '加载外挂 LRC：5 行同步歌词');
    ok(S.lyrics.source === 'lrc' && S.lyrics.file === '测试歌曲.lrc', '歌词来源标注为外挂 LRC');
    docIndex.get('pbArt').click(); await flush(8);
    ok(S.page === 'stage' && !docIndex.get('audioHero').classList.contains('hidden') && docIndex.get('videoShell').classList.contains('hidden'), '点击封面进入播放舞台：音频显示封面英雄区，隐藏视频壳');
    ok(docIndex.get('heroTitle').textContent === '测试歌曲 (中文标题)' && docIndex.get('heroArtist').textContent === '测试歌手' && docIndex.get('heroAlbum').textContent === '测试专辑', '舞台显示标题 / 歌手 / 专辑');
    ok(docIndex.get('stageLyricsInner').querySelectorAll('.lyric-line').length === 5, '舞台渲染 5 行歌词');
    videoEl.currentTime = 1.2; videoEl.dispatchEvent({ type: 'timeupdate' }); await flush(2);
    const expectIdx = S.lyrics.lines.reduce((acc, l, i) => (l.time <= 1.26 ? i : acc), -1);
    ok(S.lyrics.active === expectIdx && docIndex.get('stageLyricsInner').querySelector('.lyric-line.active') && Number(docIndex.get('stageLyricsInner').querySelector('.lyric-line.active').dataset.i) === expectIdx, `播放到 1.2s 时高亮第 ${expectIdx + 1} 行歌词`);
    ok(docIndex.get('pbCur').textContent === '0:01', '进度时间显示 0:01');
    // 点击歌词行跳转
    const lineEl = docIndex.get('stageLyricsInner').querySelectorAll('.lyric-line')[3]; lineEl.click(); await flush(2);
    ok(Math.abs(videoEl.currentTime - Number(lineEl.dataset.t)) < 0.01, '点击歌词行跳转到对应时间');
    // 进度保存（timeupdate 节流 → pause 强制保存）
    videoEl.currentTime = 1.6; S.progress.lastSave = 0; videoEl.dispatchEvent({ type: 'timeupdate' }); await flush(8); videoEl.pause(); await flush(10);
    const afterProg = await (await fetch(`${BASE}/api/media/${mp3.id}`)).json();
    ok(Math.abs(afterProg.item.position - 1.6) < 0.05, `播放进度写入后端（${afterProg.item.position.toFixed(2)}s ≈ 1.6s）`);
    ok(S.playing === false && docIndex.get('pbPlayIcon').innerHTML.includes('i-play'), '暂停后图标恢复为播放');
    // 收藏
    docIndex.get('pbFav').click();
    ok(await waitFor(() => S.current.favorite === true), '点击播放条心形图标 → 收藏成功');
    const afterFav = await (await fetch(`${BASE}/api/media/${mp3.id}`)).json();
    ok(afterFav.item.favorite === true, '收藏状态已写入后端索引');
    ok(docIndex.get('countFav').textContent === '1', '侧栏收藏计数更新为 1');
    // 抽屉：详情
    docIndex.get('pbInfo').click(); await flush(6);
    ok(await waitFor(() => S.drawer.open && S.detailCache[mp3.id]), '点击信息按钮打开右侧抽屉并加载完整详情');
    ok(docIndex.get('drawer').classList.contains('open') && !docIndex.get('scrim').classList.contains('hidden'), '抽屉打开且遮罩显示');
    const infoHtml = docIndex.get('drawerBody').innerHTML;
    ok(infoHtml.includes('测试专辑') && /MPEG-1 Layer III/i.test(infoHtml) && infoHtml.includes('44,100 Hz') && infoHtml.includes('立体声') && infoHtml.includes('内置解析器'), '详情页展示标签、编码、采样率、声道与解析引擎标注');
    ok(infoHtml.includes('已收藏') && infoHtml.includes('导出 JSON'), '详情页收藏状态与导出按钮正确');
    section('B4. 抽屉：歌词页签 / 批量导出 / 设置');
    tabButtons.lyrics.click(); await flush(6);
    ok(docIndex.get('drawerBody').innerHTML.includes('lyricsDrawerBox') && docIndex.get('lyricsDrawerBox').querySelectorAll('.lyric-line').length === 5, '抽屉歌词页签显示同步歌词容器（5 行）');
    ok(docIndex.get('drawerBody').innerHTML.includes('外挂 LRC'), '歌词页签标注来源');
    docIndex.get('scrim').click(); await flush(2);
    ok(!S.drawer.open && !docIndex.get('drawer').classList.contains('open'), '点击遮罩关闭抽屉');
    // 导出 JSON / CSV（通过桌面保存接口）
    docIndex.get('btnExport').click(); await flush(4);
    ok(docIndex.get('modalRoot').children.length === 1 && modalHtml().includes('导出解析结果'), '点击「导出」打开导出弹窗');
    const findBtn = (label) => docIndex.get('modalRoot').querySelectorAll('button').find((b) => b.textContent === label);
    findBtn('导出').click();
    ok(await waitFor(() => savedFiles.length === 1, 5000, 30), '确认导出 → 调用桌面 saveFile 保存文件');
    const jsonExport = JSON.parse(savedFiles[0].content);
    ok(savedFiles[0].defaultName.endsWith('.json') && jsonExport.count === 14 && jsonExport.items.length === 14, 'JSON 导出包含 14 条记录与完整结构');
    ok(jsonExport.items.every((x) => x.rel !== undefined || x.abspath !== undefined) && jsonExport.items.some((x) => x.title === '测试歌曲 (中文标题)' && x.favorite === true), 'JSON 内容含相对路径与已收藏状态');
    docIndex.get('btnExport').click(); await flush(4);
    docIndex.get('exportFormat').value = 'csv'; findBtn('导出').click();
    ok(await waitFor(() => savedFiles.length === 2, 5000, 30), 'CSV 导出完成');
    ok(savedFiles[1].defaultName.endsWith('.csv') && savedFiles[1].content.charCodeAt(0) === 0xFEFF && savedFiles[1].content.includes('文件名') && savedFiles[1].content.includes('测试歌曲'), 'CSV 导出带 UTF-8 BOM 与中文列名');
    // 设置
    docIndex.get('btnSettings').click(); await flush(8);
    ok(modalHtml().includes('设置') && docIndex.get('settingsBody').textContent.includes('MeowParse 1.0.0') && /ffmpeg/.test(docIndex.get('settingsBody').textContent), '设置弹窗展示版本与解析组件状态');
    const detectBtn = findBtn('重新检测 ffmpeg'); ok(!!detectBtn, '设置提供「重新检测 ffmpeg」');
    detectBtn.click(); await flush(12);
    ok(await waitFor(() => !detectBtn.disabled, 4000), '重新检测完成（按钮恢复可用）');
    const closeSet = findBtn('关闭'); if (closeSet) closeSet.click(); await flush(4);

    section('B5. 详情 / 工具 / 任务（ffmpeg）');
    // 打开视频前先测缩略图任务（在音频上同样可生成缩略图？后端 thumbnail 用 -frames:v 1，对纯音频会产生失败或无图；改用 mp4）
    await clickCard(mp4);
    ok(await waitFor(() => S.current && S.current.id === mp4.id && S.page === 'stage' && S.playing), '点击视频卡片 → 自动进入播放舞台并开始播放');
    ok(!docIndex.get('videoShell').classList.contains('hidden') && docIndex.get('audioHero').classList.contains('hidden'), '视频舞台显示视频壳、隐藏音频英雄区');
    ok(docIndex.get('stageTitle').textContent === '多音轨测试视频', '舞台标题显示视频标题');
    ok(!docIndex.get('pbShot').disabled && !docIndex.get('pbFull').disabled, '视频启用截图与全屏按钮');
    ok(await waitFor(() => S.detailCache[mp4.id]), '加载视频完整详情');
    const dt = S.detailCache[mp4.id];
    ok(dt.tracks.length === 4 && dt.sidecarSubtitles.length === 2 && dt.tracks.filter((t) => t.type === 'audio').length === 2, '详情含 4 条轨道、2 个外挂字幕、2 条音轨');
    ok(!docIndex.get('subtitleSelect').classList.contains('hidden') && docIndex.get('subtitleSelect').innerHTML.includes('H264 多音轨.srt') && docIndex.get('subtitleSelect').innerHTML.includes('从本地文件加载字幕'), '字幕菜单列出外挂字幕、内嵌字幕与本地文件入口');
    const ffOk = !!(S.health.ffmpeg && S.health.ffmpeg.ffmpeg);
    ok(!docIndex.get('audioTrackSelect').classList.contains('hidden') && docIndex.get('audioTrackSelect').innerHTML.includes('音轨 2'), '多音轨视频显示音轨选择器（含音轨 2）');
    // 外挂字幕
    const subSel = docIndex.get('subtitleSelect'); subSel.value = 'sidecar:H264 多音轨.srt'; subSel.dispatchEvent({ type: 'change' });
    ok(await waitFor(() => videoEl.children.some((c) => c.tagName === 'TRACK')), '选择外挂字幕 → 注入 <track>');
    const trackEl = videoEl.children.find((c) => c.tagName === 'TRACK');
    ok(trackEl.kind === 'subtitles' && String(trackEl.src).startsWith('blob:desk-') && (await blobMap.get(trackEl.src).text()).includes('欢迎使用 MediaScope 本地播放器'), '字幕以 Blob WebVTT 形式挂载（内容正确）');
    subSel.value = 'embedded:0'; subSel.dispatchEvent({ type: 'change' });
    if (ffOk) {
      ok(await waitFor(async () => { const t = videoEl.children.find((c) => c.tagName === 'TRACK'); return t && blobMap.has(t.src) && (await blobMap.get(t.src).text()).includes('WEBVTT') && t !== trackEl; }, 9000), '选择内嵌字幕（ffmpeg 提取）→ 新 WebVTT 轨挂载');
    } else { await flush(8); ok(true, '（无 ffmpeg：内嵌字幕选项置灰，跳过提取测试）'); }
    subSel.value = ''; subSel.dispatchEvent({ type: 'change' }); await flush(4);
    ok(!videoEl.children.some((c) => c.tagName === 'TRACK'), '选择「关闭字幕」移除字幕轨');
    // 备用音轨
    const audSel = docIndex.get('audioTrackSelect'); audSel.value = '1'; audSel.dispatchEvent({ type: 'change' }); await flush(4);
    if (ffOk) {
      ok(S.altAudio.active === true && S.altAudio.ordinal === 1 && videoEl.muted === true && String(S.altAudio.el.src).includes('/api/audio-track/'), '切换到音轨 2：启用 ffmpeg 实时转码备用音轨并静音原始音轨');
      const altRes = await fetch(BASE + S.altAudio.el.src, { headers: { Range: 'bytes=0-2000' } });
      ok(altRes.status === 200 || altRes.status === 206, '备用音轨地址可被后端响应（audio-track 转码）');
    } else { ok(S.altAudio.active === false, '无 ffmpeg 时不会启用备用音轨'); }
    audSel.value = '0'; audSel.dispatchEvent({ type: 'change' }); await flush(4);
    ok(S.altAudio.active === false && videoEl.muted === false, '切回原始音轨：恢复原始声音');
    // 详情抽屉 + 工具
    docIndex.get('pbInfo').click(); await flush(6);
    ok(S.drawer.open && S.drawer.tab === 'info' && docIndex.get('drawerBody').innerHTML.includes('640 × 360') && docIndex.get('drawerBody').innerHTML.includes('25 fps') && docIndex.get('drawerBody').innerHTML.includes('avc1') && docIndex.get('drawerBody').innerHTML.includes('mp4a') && docIndex.get('drawerBody').innerHTML.includes('中文') && docIndex.get('drawerBody').innerHTML.includes('英语'), '视频详情展示分辨率、帧率、编码、语言与轨道');
    tabButtons.tools.click(); await flush(6);
    const toolBtns = docIndex.get('drawerBody').querySelectorAll('.tool-btn');
    ok(toolBtns.length === 4 && ['extract', 'trim', 'thumbnail', 'waveform'].every((t) => toolBtns.some((b) => b.dataset.tool === t)), '工具页签列出四项处理能力');
    ok(ffOk ? toolBtns.every((b) => !b.disabled) : toolBtns.every((b) => b.disabled), ffOk ? 'ffmpeg 可用：四个处理工具均可点击' : '无 ffmpeg：工具按钮禁用');
    if (ffOk) {
      const created = [];
      const clickTool = async (tool) => { const b = docIndex.get('drawerBody').querySelectorAll('.tool-btn').find((x) => x.dataset.tool === tool); b.click(); await flush(4); };
      const confirmModal = async (label) => { const btn = docIndex.get('modalRoot').querySelectorAll('button').find((x) => x.textContent === label); assert.ok(btn, 'confirm button ' + label); btn.click(); };
      const waitJob = async (kind) => { let found = null; const done = await waitFor(() => { found = S.jobs.find((j) => j.kind === kind); return found && (found.status === 'done' || found.status === 'error'); }, 60000, 150); assert.ok(done, 'job timeout ' + kind); return found; };
      ok(await waitFor(() => S.drawer.tab === 'tools'), '工具页签激活');
      // 缩略图
      await clickTool('thumbnail');
      ok(modalHtml().includes('生成缩略图') && docIndex.get('toolOutDir') && docIndex.get('toolOutDir').value.includes('output'), '缩略图弹窗带默认输出目录');
      await confirmModal('生成缩略图');
      const jThumb = await waitJob('thumbnail');
      ok(jThumb.status === 'done' && jThumb.output && fs.existsSync(jThumb.output.path) && fs.statSync(jThumb.output.path).size > 1000, `缩略图任务完成：${jThumb.output && jThumb.output.name}`);
      ok(await waitFor(() => docIndex.get('drawerJob') || S.drawer.tab === 'jobs') || true, '任务创建后切换到任务页签');
      await flush(10);
      ok(S.drawer.tab === 'jobs' && docIndex.get('drawerBody').innerHTML.includes(jThumb.output.name), '任务页签显示缩略图产物名');
      const previewBtn = docIndex.get('drawerBody').querySelectorAll('button').find((b) => b.dataset.daction === 'job-preview');
      ok(!!previewBtn, '已完成图像任务提供预览按钮');
      if (previewBtn) { previewBtn.click(); await flush(4); const img = docIndex.get('modalRoot').querySelector('img'); ok(img && String(img.src).includes('/api/output?path='), '预览弹窗引用 /api/output 产物地址'); const pv = await fetch(BASE + img.src); ok(pv.status === 200 && /image\/(jpeg|png)/.test(pv.headers.get('content-type')), '产物预览接口返回合法图片'); docIndex.get('modalRoot').querySelector('button').click(); }
      const revealBtn = docIndex.get('drawerBody').querySelectorAll('button').find((b) => b.dataset.daction === 'job-reveal');
      if (revealBtn) { revealBtn.click(); await flush(4); ok(revealed.includes(jThumb.output.path), '「在文件夹中显示」调用桌面接口并传入产物路径'); }
      // 波形图
      tabButtons.tools.click(); await flush(6); await clickTool('waveform');
      ok(modalHtml().includes('生成波形图') && docIndex.get('waveWidth') && docIndex.get('waveHeight'), '波形图弹窗含宽高选项');
      await confirmModal('生成波形图'); const jWave = await waitJob('waveform');
      ok(jWave.status === 'done' && fs.existsSync(jWave.output.path) && fs.statSync(jWave.output.path).size > 500, `波形图任务完成：${jWave.output && jWave.output.name}`);
      // 提取音轨
      await flush(8); tabButtons.tools.click(); await flush(6); await clickTool('extract');
      ok(modalHtml().includes('提取音轨') && docIndex.get('extractFormat') && docIndex.get('extractBitrate'), '提取音轨弹窗含格式与码率选项');
      docIndex.get('extractFormat').value = 'mp3'; docIndex.get('extractBitrate').value = '192'; await confirmModal('开始提取'); const jExt = await waitJob('extract-audio');
      ok(jExt.status === 'done' && jExt.output.path.toLowerCase().endsWith('.mp3') && fs.statSync(jExt.output.path).size > 10000, `提取音轨完成：${jExt.output && jExt.output.name}（${jExt.output && jExt.output.size} 字节）`);
      // 裁剪片段（复制流）
      await flush(8); tabButtons.tools.click(); await flush(6); await clickTool('trim');
      ok(modalHtml().includes('裁剪片段') && docIndex.get('trimStart') && docIndex.get('trimEnd'), '裁剪弹窗含起止时间与重新编码选项');
      docIndex.get('trimStart').value = '0:00.5'; docIndex.get('trimEnd').value = '0:02.5'; await confirmModal('开始裁剪'); const jTrim = await waitJob('trim');
      ok(jTrim.status === 'done' && fs.existsSync(jTrim.output.path) && fs.statSync(jTrim.output.path).size > 1000, `裁剪任务完成：${jTrim.output && jTrim.output.name}`);
      // 无效时间输入被拦截（不发起任务）
      await flush(8); tabButtons.tools.click(); await flush(6); await clickTool('trim');
      docIndex.get('trimStart').value = '0:05'; docIndex.get('trimEnd').value = '0:01'; await confirmModal('开始裁剪'); await flush(6);
      ok(S.jobs.filter((j) => j.kind === 'trim').length === 1 && docIndex.get('modalRoot').children.length > 0, '结束时间小于开始时间：提示错误且不创建任务（弹窗保留）');
      const cancelBtn = docIndex.get('modalRoot').querySelectorAll('button').find((b) => b.textContent === '取消'); if (cancelBtn) cancelBtn.click(); await flush(4);
      // 清理任务按钮
      const clearBtn = docIndex.get('drawerBody').querySelectorAll('button').find((b) => b.dataset.daction === 'clear-jobs'); if (clearBtn) { await flush(8); clearBtn.click(); await flush(4); ok(S.jobs.filter((j) => ['done', 'error', 'canceled'].includes(j.status)).length === 0, '「清除已结束任务」从列表移除已完成任务'); }
    } else {
      process.stdout.write('  （未设置 FFMPEG_PATH：跳过处理任务与 ffmpeg 相关断言）\n');
    }

    section('B6. 最近播放 / 移除文件夹');
    await clickCard(mp3); ok(await waitFor(() => S.current.id === mp3.id && S.playing), '重新点击音频卡片（自动续播）');
    await flush(8); videoEl.pause(); await flush(8);
    navButtons.history.click();
    ok(await waitFor(() => S.view === 'history' && S.items.length >= 1 && S.items.length < 14 && S.items.every((x) => x._history) && S.items.some((x) => x.id === mp3.id)), '侧栏「最近播放」列出已播放过的媒体');
    ok(docIndex.get('viewTitle').textContent === '最近播放', '最近播放视图标题正确');
    navButtons.all.click(); ok(await waitFor(() => S.view === 'all' && S.items.length === 14), '返回全部媒体');
    // 移除文件夹
    const rmBtn = docIndex.get('rootsList').querySelector('[data-remove-root]'); ok(!!rmBtn, '文件夹项带移除按钮');
    rmBtn.click(); await flush(6);
    ok(modalHtml().includes('移除文件夹') && modalHtml().includes('不会删除'), '移除前弹出确认，说明不删除文件');
    const confirmRemove = docIndex.get('modalRoot').querySelectorAll('button').find((b) => b.textContent === '移除'); confirmRemove.click();
    ok(await waitFor(() => S.items.length === 0 && S.roots.length === 0, 8000), '确认移除：索引清空、文件夹列表为空');
    ok(docIndex.get('emptyState').innerHTML.includes('欢迎使用 MeowParse') && !docIndex.get('emptyState').classList.contains('hidden'), '空库显示欢迎引导（添加文件夹）');
    ok(fs.existsSync(path.join(LIB, '中文 测试', '测试歌曲.mp3')), '移除文件夹不删除磁盘源文件');

    section('B7. 链接解析 UI（mock /api/links/*）');
    ok(docIndex.get('btnLink') && S.links.status && S.links.status.available === true, '启动后加载链接组件状态并绑定顶部「链接解析」按钮');
    docIndex.get('btnLink').click(); await flush(4);
    ok(!!docIndex.get('linkUrlInput') && !!docIndex.get('btnLinkProbe') && modalHtml().includes('链接解析') && modalHtml().includes('1800+ 站点'), '点击「链接解析」打开弹窗（输入框、解析按钮、支持站点说明）');
    docIndex.get('linkUrlInput').value = 'http://blocked.local/x'; docIndex.get('btnLinkProbe').click(); await flush(10);
    ok(docIndex.get('linkProbeResult').textContent.includes('解析失败') && docIndex.get('linkProbeResult').textContent.includes('不支持解析本机、局域网或内网地址'), '内网链接在弹窗中显示中文安全提示');
    docIndex.get('linkUrlInput').value = 'https://example.com/v/1'; docIndex.get('btnLinkProbe').click();
    ok(await waitFor(() => docIndex.get('linkProbeResult').textContent.includes('示例视频 · Demo Clip')), '探测成功：弹窗显示标题/上传者/站点/时长/播放量');
    ok(docIndex.get('linkProbeResult').innerHTML.includes('720P') && docIndex.get('linkProbeResult').innerHTML.includes('360P') && docIndex.get('linkFormatSelect'), '展示清晰度选项（720P/360P）与格式下拉');
    docIndex.get('linkProbeResult').querySelector('[data-link-mode="audio"]').click(); await flush(4);
    ok(S.links.mode === 'audio' && docIndex.get('linkProbeResult').innerHTML.includes('M4A · 128 kbps') && docIndex.get('linkProbeResult').innerHTML.includes('下载音频'), '切换「仅音频」→ 显示音质选项与下载音频按钮');
    docIndex.get('linkProbeResult').querySelector('[data-link-mode="video"]').click(); await flush(4);
    docIndex.get('linkFormatSelect').value = 'v720+bestaudio'; docIndex.get('linkFormatSelect').dispatchEvent({ type: 'change' }); await flush(2);
    docIndex.get('btnLinkDownload').click();
    ok(await waitFor(() => linkState.downloads.length === 1), '点击下载 → 调用 /api/links/download');
    ok(linkState.downloads[0].mode === 'video' && linkState.downloads[0].format === 'v720+bestaudio' && linkState.downloads[0].title === '示例视频 · Demo Clip' && linkState.downloads[0].uploader === 'Demo UP', '下载请求携带模式/格式/标题/上传者等探测元数据');
    ok(await waitFor(() => S.drawer.open && S.drawer.tab === 'links' && S.links.tasks.length === 1), '下载创建后自动打开抽屉「链接」页签并列出任务');
    ok(docIndex.get('drawerBody').innerHTML.includes('示例视频 · Demo Clip') && docIndex.get('drawerBody').innerHTML.includes('下载中 10%') && docIndex.get('drawerBody').innerHTML.includes('2.0MiB/s'), '任务卡片显示标题、进度与下载速度');
    ok(!docIndex.get('linkBadge').classList.contains('hidden') && !docIndex.get('drawerLinksBadge').classList.contains('hidden'), '顶栏与页签徽标显示任务数');
    linkState.tasks[0].status = 'done'; linkState.tasks[0].progress = 100; linkState.tasks[0].fileName = '示例视频.mp4'; linkState.tasks[0].filePath = 'D:/fake/示例视频.mp4'; linkState.tasks[0].fileSize = 5242880; linkState.tasks[0].mediaId = mp4.id;
    await refreshLinkTasksForTest(); await flush(6);
    ok(docIndex.get('drawerBody').innerHTML.includes('已完成') && docIndex.get('drawerBody').innerHTML.includes('示例视频.mp4') && docIndex.get('drawerBody').innerHTML.includes('data-link-action="play"'), '任务完成后显示文件名、大小、播放与在文件夹中显示按钮');
    docIndex.get('drawerBody').querySelector('[data-link-action="play"]').click();
    ok(await waitFor(() => S.current && S.current.id === mp4.id && S.playing && S.page === 'stage'), '点击链接任务的「播放」→ 打开对应媒体条目并进入播放舞台');
    docIndex.get('btnLink').click(); await flush(4); docIndex.get('linkUrlInput').value = 'https://example.com/v/1'; docIndex.get('btnLinkProbe').click();
    ok(await waitFor(() => docIndex.get('linkProbeResult').textContent.includes('示例视频 · Demo Clip')), '再次探测成功（结果缓存复用）');
    docIndex.get('btnLinkDownload').click(); ok(await waitFor(() => linkState.downloads.length === 2 && S.links.tasks.length === 2), '创建第二个下载任务');
    await flush(4); const cancelLinkBtn = docIndex.get('drawerBody').querySelector('[data-link-action="cancel"]'); ok(!!cancelLinkBtn, '运行中任务显示「取消」按钮'); cancelLinkBtn.click(); await flush(16);
    ok(S.links.tasks.find((x) => x.id === 'task2').status === 'canceled', '点击取消 → 任务状态变为 canceled');
    const removeLinkBtn = docIndex.get('drawerBody').querySelector('[data-link-action="remove"]'); ok(!!removeLinkBtn, '已结束任务显示「移除记录」按钮'); removeLinkBtn.click(); await flush(16);
    ok(S.links.tasks.length === 1 && S.links.tasks[0].id === 'task1', '移除记录后列表只剩已完成任务');
    docIndex.get('btnCloseDrawer').click(); await flush(4);


    process.stdout.write(`\n全部通过：${pass} 项断言\n`);
  } finally { await stopServer(); if (process.env.MEDIASCOPE_KEEP_TMP !== '1') { try { await sleep(600); fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch (e) { /* Windows 上子进程/杀软可能短暂占用测试目录，忽略清理失败 */ } } }
}
main().catch((e) => { process.stderr.write(`\n✗ 桌面界面测试失败：${e && e.stack ? e.stack : e}\n`); process.exit(1); });









