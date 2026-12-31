/* MediaScope 前端主程序（原生 ES Module，无任何外部依赖） */
import {
  $, $$, esc, icon, api, fetchText, fmtClock, fmtDuration, fmtSize, fmtBitrate, fmtHz, fmtChannels,
  fmtDate, fmtFps, toast, openModal, downloadBlob, copyText, debounce,
} from './util.js';
import { convertSubtitleToVtt } from './subtitles.js';

// ===========================================================================
// 状态
// ===========================================================================
const S = {
  health: null,
  roots: [],
  view: 'library', // library | favorites | history
  filters: { q: '', kind: 'all', sort: 'name', dir: 'asc' },
  items: [],
  total: 0,
  summary: {},
  selectedId: null,
  detail: null,
  scan: { activeId: null, done: true, progress: null, result: null, error: null, hidden: false },
  history: [],
  jobs: [],
  jobsTimer: null,
  jobsModalOpen: false,
  jobStatusSeen: new Map(),
  playlist: [],
  playMode: 'list',
  speed: 1,
  volume: 1,
  muted: false,
  playing: false,
  playingItem: null,
  playedMarked: new Set(),
  lastProgressAt: 0,
  seeking: false,
  pendingResume: null,
  resumeTimer: null,
  suppressPersist: false,
  lyric: { lines: [], active: -1, source: null },
  altAudio: { el: null, active: false, ordinal: 0, offset: 0, lastSync: 0 },
  subtitle: { current: null },
  localSubtitle: null,
  bannerDismissed: false,
};

const media = $('#media');
const stage = $('#playerStage');
const bigPlay = $('#bigPlay');
const playIcon = $('#playIcon');
const seek = $('#seek');
const seekFill = $('#seekFill');
const timeCur = $('#timeCur');
const timeDur = $('#timeDur');
const toastBox = $('#toasts');
const AUDIO_EXTS = ['.mp3', '.flac', '.wav', '.aac', '.ogg', '.m4a', '.opus', '.wma'];

// ===========================================================================
// 工具
// ===========================================================================
function rootById(id) {
  return S.roots.find((r) => r.id === id) || null;
}

function itemTitle(item) {
  return (item && (item.title || item.fileName || item.rel)) || '未命名';
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function dirLabel(rel) {
  const s = String(rel || '');
  const i = s.lastIndexOf('/');
  return i > 0 ? s.slice(0, i) : '';
}

function durNow() {
  if (Number.isFinite(media.duration) && media.duration > 0) return media.duration;
  return (S.playingItem && S.playingItem.duration) || 0;
}

function badge(text, cls = '') {
  return `<span class="badge ${cls}">${esc(text)}</span>`;
}

// ===========================================================================
// 初始化
// ===========================================================================
async function init() {
  bindEvents();
  try {
    await loadHealth();
  } catch (err) {
    toast(err.message, 'error', 8000);
  }
  try {
    await loadRoots();
  } catch (err) {
    toast('读取目录失败：' + err.message, 'error');
  }
  await refreshLibrary();
  updateEmptyState();
  renderListMeta();
}

async function loadHealth() {
  const h = await api('/api/health');
  S.health = h;
  renderStatus();
  renderBanner();
}

function renderStatus() {
  const h = S.health;
  if (!h) return;
  const db = h.db || {};
  const ff = h.ffmpeg || {};
  const dbOk = db.engine && db.engine.startsWith('sqlite');
  const pills = [];
  pills.push(`<span class="status-pill ${dbOk ? 'ok' : 'warn'}" title="${esc(db.fallbackReason || '本地 SQLite 索引文件，用于增量更新与播放进度持久化')}">
      <span class="dot"></span>${dbOk ? 'SQLite 索引' : 'JSON 索引（降级）'}</span>`);
  if (ff.ffprobe) {
    pills.push(`<span class="status-pill ok" title="ffprobe 可用：完整技术参数"><span class="dot"></span>ffprobe ${esc(ff.ffprobeVersion || '')}</span>`);
  } else {
    pills.push(`<button class="status-pill warn clickable" data-help="ffprobe" title="点击查看安装指引"><span class="dot"></span>内置解析器 · 部分字段缺失</button>`);
  }
  if (ff.ffmpeg) {
    pills.push(`<span class="status-pill ok" title="ffmpeg 可用：提取、裁剪、缩略图、波形图、音轨切换"><span class="dot"></span>ffmpeg ${esc(ff.ffmpegVersion || '')}</span>`);
  } else {
    pills.push(`<button class="status-pill bad clickable" data-help="ffmpeg" title="点击查看安装指引"><span class="dot"></span>ffmpeg 未安装 · 处理功能不可用</button>`);
  }
  $('#topStatus').innerHTML = pills.join('');
}

function renderBanner() {
  const banner = $('#banner');
  const h = S.health;
  if (!h || S.bannerDismissed) {
    banner.classList.add('hidden');
    return;
  }
  const ff = h.ffmpeg || {};
  if (ff.ffprobe && ff.ffmpeg) {
    banner.classList.add('hidden');
    return;
  }
  const parts = [];
  if (!ff.ffprobe) {
    parts.push(`<b>未检测到 ffprobe</b>：已自动降级为内置脚本解析器，<b>部分字段缺失</b>（如精确码率、复杂容器的部分语言标签等），解析详情中会标注「降级」与警告。`);
  }
  if (!ff.ffmpeg) {
    parts.push(`<b>未检测到 ffmpeg</b>：解析、播放、外挂字幕与歌词不受影响；<b>提取音轨、裁剪片段、缩略图、波形图、内嵌字幕与音轨切换</b>暂不可用。`);
  }
  const guide = (ff.installGuide || []).map((l) => `<li>${esc(l)}</li>`).join('');
  banner.innerHTML = `${icon('alert')}
    <div class="banner-body">${parts.join('<br>')}
      <ul>${guide}</ul>
      <div style="margin-top:4px">装好后点击顶栏对应状态徽标查看指引并「重新检测」，或直接重启本工具。</div>
    </div>
    <button class="banner-close" id="bannerClose" title="关闭提示">${icon('close')}</button>`;
  banner.classList.remove('hidden');
  $('#bannerClose').addEventListener('click', () => {
    S.bannerDismissed = true;
    banner.classList.add('hidden');
  });
}

// ===========================================================================
// 目录授权 & 扫描
// ===========================================================================
async function loadRoots() {
  const r = await api('/api/roots');
  S.roots = r.roots || [];
  renderRoots();
}

function renderRoots() {
  const box = $('#rootsList');
  $('#rootsCount').textContent = S.roots.length ? `${S.roots.length} 个` : '';
  if (!S.roots.length) {
    box.innerHTML = '<div class="root-empty">尚未添加目录。点击右上角「添加目录」选择本机文件夹。</div>';
    return;
  }
  box.innerHTML = S.roots.map((r) => {
    const scanning = S.scan.activeId && !S.scan.done && S.scan.progress && S.scan.progress.rootId === r.id;
    return `<div class="root-item ${scanning ? 'scanning' : ''}" data-root="${esc(r.id)}">
      ${icon('folder')}
      <div class="root-info">
        <div class="root-name" title="${esc(r.label)}">${esc(r.label)}</div>
        <div class="root-path" title="${esc(r.path)}">${esc(r.path)}</div>
      </div>
      <button class="mini-btn rescan" data-action="rescan" data-root="${esc(r.id)}" title="重新扫描（增量更新）">${icon('refresh')}</button>
      <button class="mini-btn del" data-action="remove-root" data-root="${esc(r.id)}" title="移除目录（不删除磁盘文件）">${icon('close')}</button>
    </div>`;
  }).join('');
}

async function pickFolderAndScan(startPath) {
  openFolderPicker({
    title: '选择要扫描的本机文件夹',
    confirmLabel: '选择此目录并扫描',
    startPath,
    onPick: async (dir) => {
      const res = await api('/api/roots', { method: 'POST', body: { path: dir } });
      await loadRoots();
      const rootId = res.root.id;
      const scan = await api('/api/scan', { method: 'POST', body: { rootId } });
      S.scan = { activeId: scan.scanId, done: false, progress: scan.progress || { phase: 'start', processed: 0, found: 0, failures: [] }, result: null, error: null, hidden: false };
      renderScanBox();
      renderRoots();
      updateEmptyState();
      toast(`开始扫描：${res.root.label}`, 'info', 2200);
      pollScan(scan.scanId);
    },
  });
}

async function rescanRoot(rootId) {
  const root = rootById(rootId);
  if (!root) return;
  try {
    const scan = await api('/api/scan', { method: 'POST', body: { rootId } });
    S.scan = { activeId: scan.scanId, done: false, progress: scan.progress || { phase: 'start', processed: 0, found: 0, failures: [] }, result: null, error: null, hidden: false };
    renderScanBox();
    renderRoots();
    updateEmptyState();
    toast(`开始增量扫描：${root.label}`, 'info', 2000);
    pollScan(scan.scanId);
  } catch (err) {
    toast('扫描失败：' + err.message, 'error');
  }
}

async function pollScan(scanId) {
  if (S.scan.activeId !== scanId) return;
  let r;
  try {
    r = await api(`/api/scan/${scanId}`);
  } catch (err) {
    if (S.scan.activeId !== scanId) return;
    S.scan.done = true;
    S.scan.error = err.message;
    renderScanBox();
    renderRoots();
    updateEmptyState();
    toast('扫描状态获取失败：' + err.message, 'error', 6000);
    return;
  }
  if (S.scan.activeId !== scanId) return;
  S.scan.done = r.done;
  S.scan.error = r.error;
  S.scan.progress = r.progress || S.scan.progress;
  S.scan.result = r.result || null;
  renderScanBox();
  renderRoots();
  updateEmptyState();
  if (!r.done) {
    setTimeout(() => pollScan(scanId), 320);
    return;
  }
  if (r.error) {
    toast('扫描失败：' + r.error, 'error', 7000);
  } else if (r.result) {
    const s = r.result;
    const type = s.failed ? 'warn' : 'success';
    toast(`扫描完成：发现 ${s.files} 个媒体（新解析 ${s.parsed}，复用缓存 ${s.reused}，失败 ${s.failed}，移除 ${s.removed}）`, type, 5500);
  }
  await refreshLibrary();
}

function renderScanBox() {
  const box = $('#scanBox');
  const sc = S.scan;
  if (sc.hidden || !sc.activeId) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  const root = rootById(sc.progress && sc.progress.rootId);
  const label = (root && root.label) || (sc.progress && sc.progress.rootLabel) || '媒体目录';
  if (!sc.done) {
    const p = sc.progress || {};
    const found = p.found || 0;
    const processed = p.processed || 0;
    const pct = found > 0 ? Math.min(100, Math.round((processed / found) * 100)) : 0;
    box.classList.remove('error');
    box.innerHTML = `
      <div class="scan-top">
        <div class="scan-title"><span class="spinner sm"></span><span>正在扫描：${esc(label)}</span></div>
        <span class="muted">${pct}%</span>
      </div>
      <div class="progress"><div class="progress-bar" style="width:${pct}%"></div></div>
      <div class="scan-stats">
        <span>已扫描 <b>${processed}</b> / 发现 <b>${found}</b></span>
        <span>新解析 <b>${p.parsed || 0}</b></span>
        <span>失败 <b>${p.failed || 0}</b></span>
      </div>
      <div class="scan-current" title="${esc(p.current || '')}">${p.current ? '当前：' + esc(p.current) : '正在枚举文件…'}</div>`;
    return;
  }
  if (sc.error) {
    box.classList.add('error');
    box.innerHTML = `
      <div class="scan-top">
        <div class="scan-title">${icon('alert', 'ic sm')}<span>扫描失败：${esc(label)}</span></div>
        <button class="mini-btn" data-scan-dismiss title="关闭">${icon('close')}</button>
      </div>
      <div class="scan-current" style="white-space:normal;color:#ffc2c9">${esc(sc.error)}</div>`;
    return;
  }
  const r = sc.result || {};
  const failures = r.failures || [];
  box.classList.remove('error');
  box.innerHTML = `
    <div class="scan-top">
      <div class="scan-title">${icon('check', 'ic sm')}<span>扫描完成：${esc(label)}</span></div>
      <button class="mini-btn" data-scan-dismiss title="关闭">${icon('close')}</button>
    </div>
    <div class="scan-stats">
      <span>发现 <b>${r.files || 0}</b></span>
      <span>新解析 <b>${r.parsed || 0}</b></span>
      <span>缓存复用 <b>${r.reused || 0}</b></span>
      <span>已移除 <b>${r.removed || 0}</b></span>
      <span>失败 <b>${r.failed || 0}</b></span>
      <span>用时 <b>${((r.elapsedMs || 0) / 1000).toFixed(1)}s</b></span>
    </div>
    ${failures.length ? `<details class="failures" ${failures.length <= 3 ? 'open' : ''}>
        <summary>${r.failureCount || failures.length} 个文件未解析/被跳过 —— 点击查看列表</summary>
        <ul>${failures.slice(0, 200).map((f) => `<li><b>${esc(String(f.path).replace(/^.*[\\/]/, ''))}</b> — <em>${esc(f.reason)}</em></li>`).join('')}</ul>
      </details>` : ''}`;
}

function updateEmptyState() {
  const scanning = S.scan.activeId && !S.scan.done;
  const hero = $('#scanHero');
  const empty = $('#playerEmpty');
  if (scanning && !S.detail) {
    hero.classList.remove('hidden');
    empty.classList.add('hidden');
    stage.classList.add('hidden');
    const p = S.scan.progress || {};
    const found = p.found || 0;
    const processed = p.processed || 0;
    $('#scanHeroText').textContent = found > 0 ? `已发现 ${found} 个媒体文件，正在解析第 ${Math.min(processed + 1, found)} 个…` : '正在枚举目录中的视频与音频文件…';
    const bar = $('#scanHeroBar');
    if (found > 0) {
      bar.classList.remove('indeterminate');
      bar.style.width = `${Math.round((processed / found) * 100)}%`;
    } else {
      bar.classList.add('indeterminate');
      bar.style.width = '';
    }
    return;
  }
  hero.classList.add('hidden');
  if (S.detail) {
    stage.classList.remove('hidden');
    empty.classList.add('hidden');
    return;
  }
  stage.classList.add('hidden');
  empty.classList.remove('hidden');
  const t = $('#emptyTitle');
  const tx = $('#emptyText');
  const acts = $('#emptyActions');
  if (!S.roots.length) {
    t.textContent = '从添加一个本地文件夹开始';
    tx.textContent = 'MeowParse 会递归找出其中的视频和音频，解析全部技术参数与标签。所有处理都在本机完成，不联网、不上传。';
    acts.innerHTML = `<button class="btn primary" id="btnEmptyAdd">${icon('folder')}选择文件夹并扫描</button>`;
  } else if (!S.items.length && S.view === 'library' && !hasActiveFilters()) {
    t.textContent = '这个目录里还没有可显示的媒体';
    tx.textContent = '支持的视频：mp4 / mkv / mov / avi / webm / flv / wmv / ts / m4v；音频：mp3 / flac / wav / aac / ogg / m4a / opus / wma。隐藏文件与超过 20GB 的单文件会被跳过。';
    acts.innerHTML = `<button class="btn primary" id="btnEmptyAdd">${icon('folder')}添加其他目录</button><button class="btn ghost" id="btnEmptyRescan">${icon('refresh')}重新扫描全部目录</button>`;
  } else if (!S.items.length) {
    t.textContent = '没有符合条件的媒体';
    tx.textContent = '试试放宽搜索关键词或筛选条件；也可以切换到「媒体库」查看全部内容。';
    acts.innerHTML = `<button class="btn ghost" id="btnEmptyReset">重置筛选</button>`;
  } else {
    t.textContent = '选一个媒体开始播放';
    tx.textContent = '点击左侧列表中的任意音频或视频：视频支持倍速、音轨切换、字幕与截图；音频支持列表播放与同步歌词。';
    acts.innerHTML = '';
  }
  const addBtn = $('#btnEmptyAdd');
  if (addBtn) addBtn.addEventListener('click', () => pickFolderAndScan());
  const rescanBtn = $('#btnEmptyRescan');
  if (rescanBtn) {
    rescanBtn.addEventListener('click', () => {
      S.roots.forEach((r, i) => setTimeout(() => rescanRoot(r.id), i * 80));
    });
  }
  const resetBtn = $('#btnEmptyReset');
  if (resetBtn) resetBtn.addEventListener('click', resetFilters);
}

// ===========================================================================
// 目录浏览器
// ===========================================================================
function openFolderPicker({ title = '选择文件夹', confirmLabel = '选择此目录', startPath = '', onPick }) {
  const m = openModal({
    title,
    iconName: 'folder',
    wide: true,
    html: `
      <div class="note-box">只会访问你在此主动选择的目录；扫描与解析均为只读，不会修改目录内的任何文件。</div>
      <div class="field"><span><b>当前目录</b></span><div class="browse-current" id="browseCurrent">加载中…</div></div>
      <div class="field"><span><b>直接输入路径</b>（支持中文、空格与 Windows / macOS 路径）</span>
        <div class="path-input-row">
          <input type="text" id="browseInput" placeholder="例如 D:\\Movies 或 /Users/me/Music" spellcheck="false" autocomplete="off">
          <button class="btn tiny" id="browseGo">前往</button>
        </div>
      </div>
      <div class="browse-list" id="browseList"><div class="browse-empty">正在读取…</div></div>`,
    footer: [
      { label: '取消', class: 'ghost', onClick: ({ close }) => close() },
      { label: confirmLabel, class: 'primary', id: 'browseConfirm', onClick: async ({ close }) => {
        if (!current) return;
        close();
        try {
          await onPick(current);
        } catch (err) {
          toast(err.message || String(err), 'error', 6000);
        }
      } },
    ],
  });
  let current = '';
  const curEl = $('#browseCurrent', m.body);
  const listEl = $('#browseList', m.body);
  const inputEl = $('#browseInput', m.body);

  async function load(path) {
    listEl.innerHTML = '<div class="browse-empty">正在读取…</div>';
    try {
      const q = path ? `?path=${encodeURIComponent(path)}` : '';
      const r = await api('/api/roots/browse' + q);
      current = r.current;
      curEl.textContent = r.current;
      inputEl.value = r.current;
      const rows = [];
      if (r.parent) rows.push(`<button class="browse-entry up" data-path="${esc(r.parent)}">${icon('folder')}<span>..（上一级）</span></button>`);
      for (const d of r.dirs) rows.push(`<button class="browse-entry" data-path="${esc(d.path)}">${icon('folder')}<span>${esc(d.name)}</span><span class="arrow">进入 ›</span></button>`);
      listEl.innerHTML = rows.length ? rows.join('') : '<div class="browse-empty">此目录下没有子文件夹，可直接选择当前目录。</div>';
    } catch (err) {
      curEl.textContent = '读取失败';
      listEl.innerHTML = `<div class="browse-empty">${esc(err.message)}</div>`;
      toast('无法读取目录：' + err.message, 'error');
    }
  }
  // 事件用 m.body 上的委托：由于内容被 innerHTML 替换，按钮需实时绑定
  listEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.browse-entry');
    if (btn && btn.dataset.path) load(btn.dataset.path);
  });
  $('#browseGo', m.body).addEventListener('click', () => load(inputEl.value.trim()));
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      load(inputEl.value.trim());
    }
  });
  load(startPath);
}

// ===========================================================================
// 媒体库列表
// ===========================================================================
function hasActiveFilters() {
  const f = S.filters;
  return Boolean(f.q || f.kind !== 'all' || ['title', 'artist', 'album', 'genre', 'widthMin', 'widthMax', 'heightMin', 'heightMax', 'durationMin', 'durationMax'].some((k) => f[k] !== undefined && f[k] !== ''));
}

function collectFilters() {
  const f = S.filters;
  f.q = $('#searchInput').value.trim();
  for (const [key, id] of Object.entries({
    title: '#fTitle', artist: '#fArtist', album: '#fAlbum', genre: '#fGenre', widthMin: '#fWidthMin', widthMax: '#fWidthMax',
    heightMin: '#fHeightMin', heightMax: '#fHeightMax', durationMin: '#fDurMin', durationMax: '#fDurMax',
  })) {
    f[key] = $(id).value.trim();
  }
  f.sort = $('#sortSelect').value;
  f.dir = S.filters.dir;
  return f;
}

function buildQueryParams(filters, { forExport = false } = {}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v === undefined || v === null || v === '') continue;
    if (k === 'kind' && v === 'all') continue;
    if (k === 'dir' && forExport) continue;
    p.set(k, String(v));
  }
  if (S.view === 'favorites') p.set('favorite', '1');
  if (forExport) p.delete('limit');
  return p.toString();
}

async function refreshLibrary(showError = true) {
  try {
    if (S.view === 'history') {
      const r = await api('/api/history?limit=200');
      S.history = r.items || [];
      renderList();
      renderListMeta();
      updateEmptyState();
      return;
    }
    const filters = collectFilters();
    const qs = buildQueryParams(filters);
    const r = await api('/api/media?' + qs);
    S.items = r.items || [];
    S.total = r.total || 0;
    S.summary = r.summary || {};
    renderList();
    renderListMeta();
    updateEmptyState();
    if (S.selectedId && !S.items.some((i) => i.id === S.selectedId) && S.view !== 'library') {
      // 切换视图后当前选中不在列表内，保留详情与播放
    }
  } catch (err) {
    if (showError) toast('加载媒体库失败：' + err.message, 'error', 6000);
  }
}

const refreshLibraryDebounced = debounce(() => refreshLibrary(), 240);

function renderList() {
  const box = $('#mediaList');
  if (S.view === 'history') {
    renderHistory(box);
    return;
  }
  if (!S.items.length) {
    let html;
    if (!S.roots.length) {
      html = `<div class="list-placeholder"><div class="big">${icon('folder', 'ic')}</div>还没有授权目录<br><b>点击右上角「添加目录」开始</b></div>`;
    } else if (S.view === 'favorites') {
      html = `<div class="list-placeholder"><div class="big">${icon('star', 'ic')}</div>还没有收藏<br><span class="small">在详情面板点击 ☆ 即可收藏</span></div>`;
    } else if (hasActiveFilters()) {
      html = `<div class="list-placeholder"><div class="big">${icon('info', 'ic')}</div>没有符合筛选条件的媒体<br><span class="small">试试更宽的条件或清空搜索</span></div>`;
    } else {
      html = `<div class="list-placeholder"><div class="big">${icon('music', 'ic')}</div>目录中还没有媒体文件<br><span class="small">支持常见音视频格式，超过 20GB 的文件会被跳过</span></div>`;
    }
    box.innerHTML = html;
    return;
  }
  box.innerHTML = S.items.map((item) => {
    const isErr = item.status === 'error';
    const title = isErr ? item.fileName : itemTitle(item);
    const active = item.id === S.selectedId ? 'active' : '';
    const kindIcon = item.kind === 'video' ? 'film' : 'music';
    let thumbInner = icon(isErr ? 'alert' : kindIcon);
    let coverCls = '';
    if (item.coverUrl && !isErr) {
      coverCls = 'has-cover';
      thumbInner = `<img src="${esc(item.coverUrl)}" alt="" loading="lazy">`;
    }
    const durTag = item.duration ? fmtClock(item.duration) : '';
    const sub = itemSubtitle(item);
    const badges = [];
    if (item.favorite) badges.push(icon('star-fill', 'mi-star'));
    if (item.status === 'ok' && item.probeEngine === 'builtin') badges.push('<span class="mini-tag warn" title="未使用 ffprobe，由内置解析器解析，部分字段可能缺失">降级</span>');
    if (item.hasLrc) badges.push('<span class="mini-tag">LRC</span>');
    if (item.status === 'error') badges.push('<span class="mini-tag err">失败</span>');
    const prog = item.position > 3 && item.duration ? clamp((item.position / item.duration) * 100, 0, 100) : 0;
    return `<div class="media-item ${active} ${isErr ? 'error' : ''} ${coverCls} ${prog > 0 ? 'has-progress' : ''}" data-id="${item.id}" role="button" tabindex="0" title="${esc(item.fileName)}">
      <div class="mi-thumb-wrap"><div class="mi-thumb ${item.kind} ${isErr ? 'error' : ''}">${thumbInner}</div><span class="dur-tag">${durTag}</span></div>
      <div class="mi-body">
        <div class="mi-title">${esc(title)}</div>
        <div class="mi-sub">${sub}</div>
      </div>
      <div class="mi-right">
        <span class="mi-size">${isErr ? '' : fmtSize(item.size)}</span>
        <div class="mi-badges">${badges.join('')}</div>
      </div>
      <div class="mi-progress"><i style="width:${prog}%"></i></div>
    </div>`;
  }).join('');
}

function itemSubtitle(item) {
  if (item.status === 'error') return `<span style="color:var(--danger)">解析失败：${esc(item.error || '未知错误')}</span>`;
  const parts = [];
  if (item.artist) parts.push(esc(item.artist));
  else if (item.kind === 'audio' && item.album) parts.push(esc(item.album));
  const tech = [];
  if (item.duration) tech.push(fmtClock(item.duration));
  if (item.kind === 'video') {
    if (item.width && item.height) tech.push(`<span class="mi-res">${item.width}×${item.height}</span>`);
  } else {
    if (item.sampleRate) tech.push(fmtHz(item.sampleRate));
    if (item.audioCodec) tech.push(esc(String(item.audioCodec).toUpperCase()));
  }
  return [...parts, ...tech].join('<span class="sep">·</span>');
}

function renderHistory(box) {
  if (!S.history.length) {
    box.innerHTML = `<div class="list-placeholder"><div class="big">${icon('clock', 'ic')}</div>还没有播放历史<br><span class="small">播放过的媒体会记录在这里</span></div>`;
    return;
  }
  box.innerHTML = S.history.map((h) => {
    const it = h.item;
    if (!it) {
      return `<div class="history-item missing"><div class="hi-thumb">${icon('alert')}</div><div class="hi-body"><div class="hi-title">${esc(h.missingPath || '已移除的文件')}</div><div class="hi-sub">已不在索引中</div></div></div>`;
    }
    const iconName = it.kind === 'video' ? 'film' : 'music';
    return `<div class="history-item" data-id="${it.id}" role="button" tabindex="0" title="再次播放">
      <div class="hi-thumb">${icon(iconName)}</div>
      <div class="hi-body">
        <div class="hi-title">${esc(itemTitle(it))}</div>
        <div class="hi-sub">${fmtDate(h.playedAt)} · 上次播放到 ${fmtClock(h.position || 0)} · 共 ${fmtClock(it.duration || 0)}</div>
      </div>
    </div>`;
  }).join('');
}

function renderListMeta() {
  const meta = $('#listMeta');
  const foot = $('#listFoot');
  if (S.view === 'history') {
    meta.innerHTML = `<span>播放历史 <b>${S.history.length}</b> 条</span>`;
    foot.innerHTML = `<span>历史最多保留 500 条</span><button class="btn tiny ghost" id="btnClearHistory" style="height:24px">清空历史</button>`;
    const btn = $('#btnClearHistory');
    if (btn) {
      btn.addEventListener('click', async () => {
        try {
          await api('/api/history', { method: 'DELETE' });
          toast('已清空播放历史', 'success');
          await refreshLibrary();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }
    return;
  }
  const s = S.summary || {};
  const fav = S.view === 'favorites';
  meta.innerHTML = `<span>${fav ? '收藏' : '媒体'} <b>${S.total}</b> 个 <span class="muted">· ${fmtDuration(s.seconds || 0)} · ${fmtSize(s.bytes || 0)}</span></span><span class="muted">视频 ${s.videos || 0} / 音频 ${s.audios || 0}</span>`;
  foot.innerHTML = `<span>所有解析结果已缓存到本机索引</span><span>${S.selectedId ? '已选 1 项' : ''}</span>`;
}

function markActive() {
  $$('.media-item').forEach((el) => el.classList.toggle('active', Number(el.dataset.id) === S.selectedId));
}

function resetFilters() {
  for (const id of ['#searchInput', '#fTitle', '#fArtist', '#fAlbum', '#fGenre', '#fWidthMin', '#fWidthMax', '#fHeightMin', '#fHeightMax', '#fDurMin', '#fDurMax']) $(id).value = '';
  S.filters = { q: '', kind: 'all', sort: S.filters.sort, dir: S.filters.dir };
  $$('#kindChips .chip').forEach((c) => c.classList.toggle('active', c.dataset.kind === 'all'));
  refreshLibrary();
}

// ===========================================================================
// 详情面板
// ===========================================================================
function kv(k, valueHtml, valueClass = '') {
  const empty = valueHtml === null || valueHtml === undefined || valueHtml === '';
  return `<div class="kv"><span class="k">${esc(k)}</span>${empty ? '<span class="v empty">—</span>' : `<span class="v ${valueClass}">${valueHtml}</span>`}</div>`;
}

function section(id, title, iconName, bodyHtml, { count = '', collapsed = false } = {}) {
  return `<div class="d-section ${collapsed ? 'collapsed' : ''}" data-section="${id}">
    <div class="d-section-head"><span class="left">${icon(iconName)}${esc(title)}${count !== '' ? `<span class="count">${esc(String(count))}</span>` : ''}</span>${icon('chevron', 'arrow')}</div>
    <div class="d-section-body">${bodyHtml}</div>
  </div>`;
}

function renderDetail() {
  const item = S.detail;
  $('#detailEmpty').classList.add('hidden');
  $('#detailWrap').classList.remove('hidden');
  if (!item) {
    $('#detailWrap').classList.add('hidden');
    $('#detailEmpty').classList.remove('hidden');
    return;
  }
  const isVideo = item.kind === 'video';
  const title = item.title || item.fileName;
  $('#detailTitle').textContent = title;
  $('#detailTitle').title = item.fileName;
  const subParts = [isVideo ? '视频' : '音频', item.ext || '', item.duration ? fmtDuration(item.duration) : ''].filter(Boolean);
  $('#detailSub').textContent = subParts.join(' · ');
  const kb = $('#detailKindBadge');
  kb.classList.toggle('audio', !isVideo);
  kb.innerHTML = icon(isVideo ? 'film' : 'music', 'ic sm');
  $('#btnFav').classList.toggle('on', Boolean(item.favorite));

  const html = [];
  const t = item.tags || {};
  const tracks = item.tracks || [];
  const warnings = item.warnings || [];

  // ---- 错误 ----
  if (item.status === 'error') {
    html.push(`<div class="d-section"><div class="d-section-body"><div class="error-box"><b>解析失败</b>${esc(item.error || '未知错误')}</div>
      <div class="hint-line" style="margin-top:8px">该文件可能已损坏、被截断，或不是真正的 ${esc(item.ext || '媒体')} 文件。其余文件不受影响；修复文件后可重新扫描。</div>
      <div style="margin-top:8px"><button class="btn tiny" id="btnRetryScan">${icon('refresh', 'ic sm')}重新扫描所在目录</button></div></div></div>`);
  }

  // ---- 概览 ----
  const engineHtml = item.probeEngine === 'ffprobe'
    ? badge('ffprobe · 完整解析', '')
    : badge('内置解析器 · 部分字段缺失', 'warn');
  const statusHtml = item.status === 'ok' ? badge('已解析', '') : badge('解析失败', 'err');
  let overview = '';
  overview += kv('文件名', esc(item.fileName));
  if (title !== item.fileName) overview += kv('标题', esc(title));
  overview += kv('类型', item.kind === 'video' ? '视频' : '音频');
  overview += kv('状态', statusHtml);
  overview += kv('解析引擎', engineHtml);
  overview += kv('时长', item.duration ? `${fmtClock(item.duration)} <span class="muted">（${esc(fmtDuration(item.duration))}）</span>` : '');
  overview += kv('文件大小', item.size ? `${fmtSize(item.size)} <span class="muted">（${Number(item.size).toLocaleString()} 字节）</span>` : '');
  overview += kv('总码率', item.bitrate ? `${fmtBitrate(item.bitrate)}` : '');
  overview += kv('容器格式', item.container ? esc(item.container) : '');
  overview += kv('轨道数量', item.nrTracks ? `${item.nrTracks} 条` : '');
  overview += kv('内嵌封面', item.hasCover ? '有' : '无');
  overview += kv('添加时间', fmtDate(item.addedAt));
  overview += kv('播放进度', item.position > 0 && item.duration ? `<span class="v">${fmtClock(item.position)} / ${fmtClock(item.duration)}</span>` : '');
  html.push(section('overview', '概览', 'info', overview));

  // ---- 视频 ----
  if (isVideo || item.videoCodec) {
    const vt = tracks.find((x) => x.type === 'video') || {};
    let b = '';
    b += kv('视频编码', esc([item.videoCodec && String(item.videoCodec).toUpperCase(), vt.codecLong && vt.codecLong !== item.videoCodec ? vt.codecLong : '', vt.profile || ''].filter(Boolean).join(' · ')));
    b += kv('分辨率', item.width && item.height ? `<b>${item.width} × ${item.height}</b>` : '');
    b += kv('帧率', item.fps ? fmtFps(item.fps) : '');
    b += kv('视频码率', item.vBitrate ? fmtBitrate(item.vBitrate) : (vt.bitrate ? fmtBitrate(vt.bitrate) : ''));
    b += kv('像素格式', item.pixFmt ? esc(item.pixFmt) : '');
    b += kv('色彩空间', item.colorSpace ? esc(item.colorSpace) : '');
    b += kv('旋转角度', item.rotation ? `${item.rotation}°` : (item.rotation === 0 ? '0°' : ''));
    html.push(section('video', '视频参数', 'film', b));
  }

  // ---- 音频 ----
  if (item.audioCodec || !isVideo) {
    const at = tracks.find((x) => x.type === 'audio') || {};
    let b = '';
    b += kv('音频编码', esc([item.audioCodec && String(item.audioCodec).toUpperCase(), at.profile || '', at.codecLong && at.codecLong !== item.audioCodec ? at.codecLong : ''].filter(Boolean).join(' · ')));
    b += kv('采样率', item.sampleRate ? `${Number(item.sampleRate).toLocaleString()} Hz <span class="muted">（${esc(fmtHz(item.sampleRate))}）</span>` : '');
    b += kv('声道数', item.channels ? esc(fmtChannels(item.channels)) : '');
    b += kv('声道布局', at.channelLayout ? esc(at.channelLayout) : '');
    b += kv('位深', item.bitsPerSample ? `${item.bitsPerSample} bit` : '');
    b += kv('音频码率', item.aBitrate ? fmtBitrate(item.aBitrate) : (at.bitrate ? fmtBitrate(at.bitrate) : ''));
    html.push(section('audio', '音频参数', 'music', b));
  }

  // ---- 轨道列表 ----
  let trackBody;
  if (tracks.length) {
    const rows = tracks.map((tr) => {
      const typeLabel = tr.type === 'video' ? '视频' : tr.type === 'audio' ? '音频' : '字幕';
      const typeIcon = tr.type === 'video' ? 'film' : tr.type === 'audio' ? 'music' : 'info';
      let params = '';
      if (tr.type === 'video') params = [tr.width && tr.height ? `${tr.width}×${tr.height}` : '', tr.fps ? `${fmtFps(tr.fps)}` : ''].filter(Boolean).join(' · ');
      else if (tr.type === 'audio') params = [tr.channels ? fmtChannels(tr.channels) : '', tr.sampleRate ? fmtHz(tr.sampleRate) : '', tr.bitsPerSample ? `${tr.bitsPerSample}bit` : ''].filter(Boolean).join(' · ');
      else params = [tr.codecId || '', tr.title || '', tr.index != null ? `#${tr.index + 1}` : ''].filter(Boolean).join(' · ');
      const lang = tr.languageName || tr.language || '';
      return `<tr>
        <td><span class="track-type ${tr.type}">${icon(typeIcon, 'ic sm')}${typeLabel}${tr.default ? '<span class="def-tag">默认</span>' : ''}</span></td>
        <td>${esc(tr.codec || '—')}${tr.codecLong && tr.codecLong !== tr.codec ? `<br><span class="muted">${esc(tr.codecLong)}</span>` : ''}</td>
        <td>${esc(lang || '—')}</td>
        <td>${esc(params || '—')}</td>
        <td>${tr.bitrate ? fmtBitrate(tr.bitrate) : '—'}</td>
      </tr>`;
    }).join('');
    trackBody = `<table class="track-table"><thead><tr><th>类型</th><th>编码</th><th>语言</th><th>参数</th><th>码率</th></tr></thead><tbody>${rows}</tbody></table>`;
  } else {
    trackBody = '<div class="hint-line">未解析到轨道信息。</div>';
  }
  html.push(section('tracks', '轨道列表', 'info', trackBody, { count: `${tracks.length} 条` }));

  // ---- 字幕 ----
  {
    const embedded = item.subtitles || [];
    const side = item.sidecarSubtitles || item.subtitleFiles || [];
    let b = '';
    if (!embedded.length && !side.length) b = '<div class="hint-line">没有内嵌字幕轨，也未发现同名外挂字幕（.srt / .ass / .vtt）。</div>';
    embedded.forEach((s, i) => {
      b += kv(`内嵌字幕 #${i + 1}`, `${esc(String(s.codec || '').toUpperCase())}${s.languageName || s.language ? ` · ${esc(s.languageName || s.language)}` : ''}${s.title ? ` · ${esc(s.title)}` : ''}`);
    });
    (side.length ? side : item.subtitleFiles || []).forEach((s, i) => {
      b += kv(`外挂字幕 #${i + 1}`, `${esc(s.name)}${s.ext ? ` <span class="badge gray">${esc(String(s.ext).toUpperCase())}</span>` : ''}${s.langTag ? ` · ${esc(s.langTag)}` : ''}`);
    });
    html.push(section('subtitles', '字幕', 'film', b, { count: `${embedded.length + side.length} 条` }));
  }

  // ---- 媒体标签 ----
  {
    let b = '';
    b += kv('标题', t.title ? esc(t.title) : (item.title ? esc(item.title) : ''));
    b += kv('歌手 / 演员', t.artist ? esc(t.artist) : (item.artist ? esc(item.artist) : ''));
    b += kv('专辑', t.album ? esc(t.album) : (item.album ? esc(item.album) : ''));
    b += kv('专辑艺术家', t.album_artist ? esc(t.album_artist) : '');
    b += kv('年份', item.year ? `${item.year}` : '');
    b += kv('流派', t.genre ? esc(t.genre) : (item.genre ? esc(item.genre) : ''));
    b += kv('曲目号', item.track ? esc(item.track) : '');
    b += kv('注释', item.comment ? esc(item.comment) : '');
    b += kv('作曲', item.composer ? esc(item.composer) : '');
    const others = Object.entries(item.containerTags || {}).filter(([k, v]) => !k.startsWith('__') && k !== 'lyrics' && k !== 'filename' && v !== '' && v != null);
    b += kv('内嵌歌词', item.hasEmbeddedLyrics ? '有' : '无');
    b += kv('外挂 LRC', item.hasLrc ? '有' : '无');
    if (others.length) {
      b += `<details class="tags-extra"><summary>其他容器 / 扩展标签（${others.length}）</summary>${others.map(([k, v]) => kv(k, esc(String(v).slice(0, 500)))).join('')}</details>`;
    }
    html.push(section('tags', '媒体标签', 'star', b, { count: `${Object.keys(t).length} 个标准字段` }));
  }

  // ---- 封面 ----
  if (item.hasCover && item.coverUrl) {
    const b = `<div class="cover-preview"><img src="${esc(item.coverUrl)}" alt="内嵌封面"><div class="cover-meta">内嵌封面已提取并缓存到本机。<br>类型：${esc(item.coverMime || '图片')}<br>格式：${esc(String(item.coverExt || '').toUpperCase())}</div></div>`;
    html.push(section('cover', '内嵌封面', 'image', b));
  }

  // ---- 警告 ----
  if (warnings.length) {
    const b = `<ul class="warn-list">${warnings.map((w) => `<li>${icon('alert')}<span>${esc(w)}</span></li>`).join('')}</ul>`;
    html.push(section('warnings', '解析警告', 'alert', b, { count: `${warnings.length} 条` }));
  }

  // ---- 文件信息 ----
  {
    let b = '';
    b += kv('相对路径', esc(item.rel || item.fileName), 'mono');
    b += kv('所在目录', esc(dirLabel(item.rel) || '（根目录）'), '');
    if (item.abspath) b += kv('完整路径', esc(item.abspath), 'mono');
    if (item.fileInfo) {
      b += kv('修改时间', fmtDate(new Date(item.fileInfo.mtime).getTime()));
      b += kv('创建时间', fmtDate(new Date(item.fileInfo.birthtime).getTime()));
    }
    b += kv('媒体 ID', `#${item.id}`);
    html.push(section('file', '文件信息', 'folder', b, { collapsed: true }));
  }

  const scroll = $('#detailScroll');
  const prevScroll = scroll.scrollTop;
  scroll.innerHTML = html.join('');
  scroll.scrollTop = prevScroll > 0 ? prevScroll : 0;
  const retry = $('#btnRetryScan');
  if (retry) retry.addEventListener('click', () => rescanRoot(item.rootId));
}

async function toggleFavorite() {
  if (!S.detail) return;
  try {
    const r = await api(`/api/media/${S.detail.id}/favorite`, { method: 'POST', body: { favorite: !S.detail.favorite } });
    S.detail.favorite = r.favorite;
    const item = S.items.find((i) => i.id === S.detail.id);
    if (item) item.favorite = r.favorite;
    $('#btnFav').classList.toggle('on', Boolean(r.favorite));
    toast(r.favorite ? '已加入收藏' : '已取消收藏', 'success', 1800);
    if (S.view === 'favorites') await refreshLibrary();
    else { renderList(); renderListMeta(); }
  } catch (err) {
    toast('收藏失败：' + err.message, 'error');
  }
}

// ===========================================================================
// 播放器
// ===========================================================================
function updatePlayUI(playing) {
  S.playing = playing;
  stage.classList.toggle('playing', playing);
  playIcon.innerHTML = `<use href="#i-${playing ? 'pause' : 'play'}"/>`;
  bigPlay.classList.toggle('hidden', playing || !S.playingItem || S.playingItem.kind !== 'video');
}

function updateSeekUI(t) {
  const d = durNow();
  const pct = d > 0 ? clamp((t / d) * 100, 0, 100) : 0;
  if (!S.seeking) {
    seek.value = String(Math.round(pct * 10));
    seekFill.style.width = `${pct}%`;
    timeCur.textContent = fmtClock(t);
  }
}

function updateDurationLabel() {
  timeDur.textContent = fmtClock(durNow());
}

function tryPlay() {
  if (!S.playingItem) return;
  const p = media.play();
  if (p && p.then) {
    p.then(() => {
      if (S.altAudio.active && S.altAudio.el) S.altAudio.el.play().catch(() => {});
    }).catch((err) => {
      if (err && err.name === 'AbortError') return;
      updatePlayUI(false);
      if (err && err.name === 'NotAllowedError') toast('浏览器阻止了自动播放，请点击画面上的播放按钮', 'info', 2600);
      else toast('无法播放：' + (err && err.message ? err.message : '格式不受支持'), 'error');
    });
  }
}

function togglePlay() {
  if (!S.playingItem) return;
  if (media.paused || media.ended) tryPlay();
  else media.pause();
}

function showResumeToast(text) {
  const el = $('#resumeToast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(S.resumeTimer);
  S.resumeTimer = setTimeout(() => el.classList.add('hidden'), 3600);
}

function durationOf(item) {
  return Number.isFinite(item.duration) && item.duration > 0 ? item.duration : 0;
}

function buildPlaylistFor(item) {
  const audios = S.items.filter((i) => i.kind === 'audio' && i.status === 'ok' && i.id !== item.id);
  if (item.kind !== 'audio') return [];
  return [item, ...audios];
}

function selectAndPlay(id) {
  const item = S.items.find((i) => i.id === id) || S.history.find((h) => h.item && h.item.id === id)?.item || null;
  if (!item) return;
  openItem(item, { autoplay: true });
}

async function openItem(item, { autoplay = true } = {}) {
  let detail;
  try {
    const r = await api(`/api/media/${item.id}`);
    detail = r.item;
  } catch (err) {
    toast('读取详情失败：' + err.message, 'error');
    return;
  }
  S.selectedId = item.id;
  S.detail = detail;
  markActive();
  renderDetail();
  renderListMeta();
  if (detail.status === 'error' || !detail.url) {
    toast('该文件解析失败，无法播放。可查看右侧错误详情后重新扫描。', 'warn', 4200);
    return;
  }
  setupPlayer(detail, autoplay);
  document.title = `${itemTitle(detail)} · MeowParse`;
}

function setupPlayer(item, autoplay) {
  stopAltAudio();
  detachSubtitle();
  S.localSubtitle = null;
  S.lyric = { lines: [], active: -1, source: null };
  S.pendingResume = null;
  clearResumeToast();
  S.suppressPersist = true;
  media.pause();
  media.removeAttribute('src');
  media.load();

  S.playingItem = item;
  S.lastProgressAt = 0;
  S.seeking = false;
  S.playlist = buildPlaylistFor(item);
  updatePlayUI(false);

  const isVideo = item.kind === 'video';
  $('#playerEmpty').classList.add('hidden');
  $('#scanHero').classList.add('hidden');
  stage.classList.remove('hidden');
  stage.classList.toggle('audio-mode', !isVideo);
  $$('.video-only').forEach((e) => e.classList.toggle('hidden', !isVideo));
  $$('.audio-only').forEach((e) => e.classList.toggle('hidden', isVideo));
  $('#audioArt').classList.toggle('hidden', isVideo);

  if (isVideo) {
    const vb = $('#videoBadge');
    const bits = [itemTitle(item), item.width && item.height ? `${item.width}×${item.height}` : '', item.videoCodec ? String(item.videoCodec).toUpperCase() : '', item.duration ? fmtClock(item.duration) : ''].filter(Boolean);
    vb.innerHTML = `<span class="t">${esc(bits.join(' · '))}</span>`;
    vb.classList.remove('hidden');
  } else {
    $('#videoBadge').classList.add('hidden');
    $('#artTitle').textContent = itemTitle(item);
    $('#artArtist').textContent = item.artist || '未知艺术家';
    $('#artAlbum').textContent = [item.album, item.year].filter(Boolean).join(' · ');
    $('#artKind').textContent = `${item.ext ? String(item.ext).replace('.', '').toUpperCase() : 'AUDIO'} · 正在播放`;
    const img = $('#coverImg');
    if (item.coverUrl) {
      img.src = item.coverUrl;
      img.classList.remove('hidden');
      $('#artFallback').classList.add('hidden');
      img.onerror = () => { img.classList.add('hidden'); $('#artFallback').classList.remove('hidden'); };
    } else {
      img.classList.add('hidden');
      img.removeAttribute('src');
      $('#artFallback').classList.remove('hidden');
    }
  }

  populateAudioTracks(item);
  populateSubtitleOptions(item);
  populateLyricPanel(item);

  // 重置进度显示
  seek.value = '0';
  seekFill.style.width = '0%';
  timeCur.textContent = '0:00';
  timeDur.textContent = fmtClock(durationOf(item));

  media.src = item.url;
  applyVolume();
  media.load();
  setSpeed(S.speed);

  const resumeAt = Number(item.position) || 0;
  media.addEventListener('loadedmetadata', () => {
    if (S.playingItem !== item) return;
    updateDurationLabel();
    const d = durNow();
    if (resumeAt > 3 && (!d || resumeAt < d - 3)) {
      try {
        media.currentTime = resumeAt;
        showResumeToast(`已从上次位置 ${fmtClock(resumeAt)} 继续播放`);
      } catch {
        /* 某些容器不支持立即 seek，忽略 */
      }
    }
    if (autoplay) tryPlay();
  }, { once: true });
}

function clearResumeToast() {
  clearTimeout(S.resumeTimer);
  $('#resumeToast').classList.add('hidden');
}

function onTimeUpdate() {
  const t = media.currentTime || 0;
  if (!S.seeking) updateSeekUI(t);
  updateLyric(t);
  if (S.playing && !media.paused) persistProgress(false);
  if (S.altAudio.active) syncAltDrift(t);
}

function onLoadedMetadata() {
  S.suppressPersist = false;
  media.playbackRate = S.speed;
  updateDurationLabel();
}

async function persistProgress(force = false) {
  const item = S.playingItem;
  if (!item) return;
  if (S.suppressPersist) return;
  if (media.ended) return;
  const d = durNow();
  if (!d || !Number.isFinite(d)) return;
  const now = Date.now();
  if (!force && now - S.lastProgressAt < 3000) return;
  S.lastProgressAt = now;
  const pos = media.currentTime || 0;
  try {
    const r = await api(`/api/media/${item.id}/progress`, { method: 'POST', body: { position: pos, duration: d } });
    if (r && r.position != null) {
      item.position = r.position;
      if (S.detail && S.detail.id === item.id) S.detail.position = r.position;
      const li = S.items.find((x) => x.id === item.id);
      if (li) li.position = r.position;
    }
  } catch {
    /* 进度保存失败不打断播放 */
  }
}

function markPlayedOnce() {
  const item = S.playingItem;
  if (!item || S.playedMarked.has(item.id)) return;
  S.playedMarked.add(item.id);
  api(`/api/media/${item.id}/played`, { method: 'POST', body: { position: media.currentTime || 0 } }).catch(() => {});
}

async function onMediaEnded() {
  const item = S.playingItem;
  updatePlayUI(false);
  if (!item) return;
  const d = durNow() || item.duration || 0;
  try {
    const r = await api(`/api/media/${item.id}/progress`, { method: 'POST', body: { position: d, duration: d } });
    item.position = r.position || 0;
    if (S.detail && S.detail.id === item.id) S.detail.position = 0;
    const li = S.items.find((x) => x.id === item.id);
    if (li) li.position = 0;
  } catch {
    /* ignore */
  }
  if (S.altAudio.active && S.altAudio.el) S.altAudio.el.pause();
  if (item.kind === 'audio') {
    if (S.playMode === 'one') {
      try {
        media.currentTime = 0;
      } catch {
        /* ignore */
      }
      tryPlay();
      return;
    }
    advanceAudio(true);
  }
}

function onMediaError() {
  if (!S.playingItem) return;
  const src = media.getAttribute('src');
  if (!src) return;
  const code = media.error ? media.error.code : 0;
  const msg = code === 4 ? '格式或编码不受当前浏览器支持' : code === 3 ? '解码失败（文件可能损坏）' : code === 2 ? '读取中断' : '未知错误';
  toast(`播放失败：${msg}。可尝试用 ffmpeg 转码为 MP4 (H.264 + AAC)。`, 'error', 6500);
  updatePlayUI(false);
}

function onSeeked() {
  if (S.altAudio.active) resyncAlt(media.currentTime || 0);
  persistProgress(true);
}

// ---------------------------------------------------------------------------
// 播放列表 / 上一首 / 下一首
// ---------------------------------------------------------------------------
function currentPlaylist() {
  const item = S.playingItem;
  if (!item || item.kind !== 'audio') return [];
  const live = S.items.filter((i) => i.kind === 'audio' && i.status === 'ok');
  if (live.some((i) => i.id === item.id)) {
    S.playlist = live;
  } else if (!S.playlist.some((i) => i.id === item.id)) {
    S.playlist = [item, ...live.filter((i) => i.id !== item.id)];
  }
  return S.playlist;
}

function advanceAudio(auto = false, direction = 1) {
  const item = S.playingItem;
  if (!item) return;
  const list = currentPlaylist();
  if (!list.length) return;
  let idx = list.findIndex((i) => i.id === item.id);
  if (idx < 0) idx = 0;
  const mode = S.playMode;
  let nextIdx;
  if (mode === 'shuffle') {
    if (list.length === 1) nextIdx = 0;
    else {
      do {
        nextIdx = Math.floor(Math.random() * list.length);
      } while (nextIdx === idx);
    }
  } else if (direction > 0) {
    if (idx + 1 >= list.length) {
      if (mode === 'order') {
        toast('已播放到列表末尾', 'info', 2000);
        return;
      }
      nextIdx = 0;
    } else nextIdx = idx + 1;
  } else {
    nextIdx = idx - 1 < 0 ? list.length - 1 : idx - 1;
  }
  void auto;
  openItem(list[nextIdx], { autoplay: true });
}

function playModeLabel(mode) {
  return { list: '列表循环', one: '单曲循环', shuffle: '随机播放', order: '顺序播放' }[mode] || mode;
}

// ---------------------------------------------------------------------------
// 音量 / 静音 / 倍速
// ---------------------------------------------------------------------------
function applyVolume() {
  media.volume = clamp(S.volume, 0, 1);
  const alt = S.altAudio;
  if (alt.active && alt.el) {
    media.muted = true;
    alt.el.volume = clamp(S.volume, 0, 1);
    alt.el.muted = S.muted;
  } else {
    media.muted = S.muted;
  }
  $('#volume').value = String(Math.round(S.volume * 100));
  $('#muteIcon').innerHTML = `<use href="#i-${S.muted || S.volume === 0 ? 'mute' : 'volume'}"/>`;
  $('#btnMute').classList.toggle('on', S.muted);
}

function setSpeed(speed) {
  S.speed = clamp(Number(speed) || 1, 0.25, 4);
  media.defaultPlaybackRate = S.speed;
  media.playbackRate = S.speed;
  if (S.altAudio.active && S.altAudio.el) S.altAudio.el.playbackRate = S.speed;
  $('#speedSelect').value = String(S.speed);
}

// ---------------------------------------------------------------------------
// 音轨切换（备用音轨通过 ffmpeg 实时转码为 AAC/fMP4，由 <audio> 同步播放）
// ---------------------------------------------------------------------------
function stopAltAudio() {
  const a = S.altAudio;
  if (a.el) {
    try {
      a.el.pause();
      a.el.removeAttribute('src');
      a.el.load();
    } catch {
      /* ignore */
    }
  }
  S.altAudio = { el: null, active: false, ordinal: 0, offset: 0, lastSync: 0 };
  $('#altAudioNote').classList.add('hidden');
  media.muted = S.muted;
}

function altStreamUrl(token, ordinal, t) {
  return `/api/audio-track/${encodeURIComponent(token)}?track=${ordinal}&t=${Math.max(0, t).toFixed(3)}`;
}

function startAltAudio(ordinal, t0) {
  stopAltAudio();
  const item = S.detail;
  if (!item || item.kind !== 'video' || !item.ref) return;
  if (!S.health || !S.health.ffmpeg || !S.health.ffmpeg.ffmpeg) {
    toast('未检测到 ffmpeg，无法切换到备用音轨', 'warn');
    $('#audioTrackSelect').value = '0';
    return;
  }
  const el = new Audio();
  el.preload = 'auto';
  el.src = altStreamUrl(item.ref.token, ordinal, t0);
  S.altAudio = { el, active: true, ordinal, offset: t0, lastSync: Date.now(), token: item.ref.token };
  media.muted = true;
  el.volume = clamp(S.volume, 0, 1);
  el.muted = S.muted;
  el.playbackRate = S.speed;
  el.addEventListener('error', () => {
    if (S.altAudio.el !== el) return;
    toast('备用音轨加载失败，已恢复原始音轨', 'error', 4500);
    $('#audioTrackSelect').value = '0';
    stopAltAudio();
  });
  el.addEventListener('ended', () => {
    if (S.altAudio.el === el && !media.ended && S.playing) resyncAlt(media.currentTime || 0);
  });
  $('#altAudioNoteText').textContent = `正在播放备用音轨 #${ordinal + 1}（ffmpeg 实时转码 AAC）· 原始音轨已静音`;
  $('#altAudioNote').classList.remove('hidden');
  el.play().catch(() => {});
}

function resyncAlt(t) {
  const a = S.altAudio;
  if (!a.active || !a.el || !a.token) return;
  a.offset = t;
  a.lastSync = Date.now();
  const el = a.el;
  el.src = altStreamUrl(a.token, a.ordinal, t);
  el.load();
  el.volume = clamp(S.volume, 0, 1);
  el.muted = S.muted;
  el.playbackRate = S.speed;
  if (S.playing) el.play().catch(() => {});
}

function syncAltDrift(t) {
  const a = S.altAudio;
  if (!a.active || !a.el) return;
  // 备用音轨仍在加载/转码时不做漂移校正，避免反复重载
  if (a.el.readyState < 2) return;
  const now = Date.now();
  if (now - a.lastSync < 1500) return;
  const expected = t - a.offset;
  if (expected < 0) return;
  const drift = a.el.currentTime - expected;
  if (Math.abs(drift) > 0.55) {
    resyncAlt(t);
  }
}

function populateAudioTracks(item) {
  const sel = $('#audioTrackSelect');
  const tracks = (item.tracks || []).filter((t) => t.type === 'audio');
  const ffmpegOk = Boolean(S.health && S.health.ffmpeg && S.health.ffmpeg.ffmpeg);
  if (!tracks.length) {
    sel.innerHTML = '<option value="0">无音频轨</option>';
    sel.disabled = true;
    return;
  }
  sel.disabled = false;
  sel.innerHTML = tracks.map((t, i) => {
    const label = `音轨 ${i + 1} · ${String(t.codec || 'audio').toUpperCase()}${t.languageName || t.language ? ` · ${t.languageName || t.language}` : ''}${i === 0 ? '（原始）' : ''}`;
    const disabled = i > 0 && !ffmpegOk ? ' disabled' : '';
    return `<option value="${i}"${disabled}>${esc(label)}${i > 0 && !ffmpegOk ? ' · 需 ffmpeg' : ''}</option>`;
  }).join('');
  sel.value = '0';
  sel.title = tracks.length > 1 ? '选择音轨：第一条为原始音轨，其余通过 ffmpeg 实时转码播放' : '该文件只有一条音频轨';
}

function onAudioTrackChange() {
  const item = S.detail;
  if (!item || item.kind !== 'video') return;
  const ordinal = Number($('#audioTrackSelect').value) || 0;
  if (ordinal === 0) {
    stopAltAudio();
    applyVolume();
    toast('已切回原始音轨', 'success', 1800);
    return;
  }
  startAltAudio(ordinal, media.currentTime || 0);
}

// ---------------------------------------------------------------------------
// 字幕
// ---------------------------------------------------------------------------
function detachSubtitle() {
  const cur = S.subtitle.current;
  if (cur) {
    try {
      if (cur.track) cur.track.remove();
      if (cur.url) URL.revokeObjectURL(cur.url);
    } catch {
      /* ignore */
    }
  }
  S.subtitle.current = null;
  try {
    for (let i = 0; i < media.textTracks.length; i += 1) media.textTracks[i].mode = 'disabled';
  } catch {
    /* ignore */
  }
}

function populateSubtitleOptions(item) {
  const sel = $('#subtitleSelect');
  const opts = ['<option value="">关闭</option>'];
  for (const s of item.sidecarSubtitles || []) {
    opts.push(`<option value="sidecar:${esc(s.name)}">外挂 · ${esc(s.name)}</option>`);
  }
  const emb = (item.tracks || []).filter((t) => t.type === 'subtitle');
  const ffmpegOk = Boolean(S.health && S.health.ffmpeg && S.health.ffmpeg.ffmpeg);
  for (const t of emb) {
    const isBitmap = /pgs|vobsub|dvd_sub|dvb_sub|hdmv/i.test(String(t.codec || ''));
    const label = `内嵌 #${(t.index || 0) + 1} · ${String(t.codec || 'text').toUpperCase()}${t.languageName || t.language ? ` · ${t.languageName || t.language}` : ''}`;
    const disabled = !ffmpegOk || isBitmap;
    opts.push(`<option value="embedded:${t.index}"${disabled ? ' disabled' : ''}>${esc(label)}${isBitmap ? ' · 图形字幕不可转换' : !ffmpegOk ? ' · 需 ffmpeg' : ''}</option>`);
  }
  sel.innerHTML = opts.join('');
  sel.value = '';
}

async function onSubtitleChange() {
  const sel = $('#subtitleSelect');
  const value = sel.value;
  if (!value) {
    detachSubtitle();
    return;
  }
  const item = S.detail;
  if (!item || !item.ref) return;
  const token = item.ref.token;
  try {
    let vtt;
    let label = '';
    if (value === 'local') {
      if (!S.localSubtitle) return;
      vtt = S.localSubtitle.vtt;
      label = S.localSubtitle.name;
    } else if (value.startsWith('sidecar:')) {
      const name = value.slice('sidecar:'.length);
      vtt = await fetchText(`/api/subtitle/${encodeURIComponent(token)}?kind=sidecar&name=${encodeURIComponent(name)}`);
      label = name;
    } else if (value.startsWith('embedded:')) {
      const idx = value.slice('embedded:'.length);
      vtt = await fetchText(`/api/subtitle/${encodeURIComponent(token)}?kind=embedded&stream=${encodeURIComponent(idx)}`);
      const tr = (item.tracks || []).find((t) => t.type === 'subtitle' && String(t.index) === String(idx));
      label = `内嵌字幕 #${Number(idx) + 1}${tr && tr.languageName ? ' · ' + tr.languageName : ''}`;
    } else return;
    if (!S.detail || S.detail.id !== item.id) return;
    attachSubtitleText(vtt, label);
    toast(`字幕已加载：${label}`, 'success', 2000);
  } catch (err) {
    sel.value = '';
    detachSubtitle();
    toast('字幕加载失败：' + err.message, 'error', 5500);
  }
}

function attachSubtitleText(vtt, label) {
  detachSubtitle();
  const blob = new Blob([vtt], { type: 'text/vtt;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const track = document.createElement('track');
  track.kind = 'subtitles';
  track.label = label || '字幕';
  track.srclang = 'zh';
  track.src = url;
  track.default = true;
  S.subtitle.current = { track, url, label };
  track.addEventListener('load', () => {
    try {
      track.track.mode = 'showing';
    } catch {
      /* ignore */
    }
  });
  track.addEventListener('error', () => {
    toast('字幕解析失败：文件格式可能不受支持', 'error');
  });
  media.appendChild(track);
  // 某些浏览器在 load 事件前不会创建 track 对象，稍后再强制一次
  setTimeout(() => {
    try {
      if (S.subtitle.current && S.subtitle.current.track === track && track.track) track.track.mode = 'showing';
    } catch {
      /* ignore */
    }
  }, 120);
}

function onLocalSubtitleFile(file) {
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    toast('字幕文件过大（超过 5MB）', 'warn');
    return;
  }
  const reader = new FileReader();
  reader.onerror = () => toast('读取字幕文件失败', 'error');
  reader.onload = () => {
    try {
      const text = String(reader.result || '');
      const { vtt, format } = convertSubtitleToVtt(text, file.name);
      if (!/-->/.test(vtt)) {
        toast('字幕文件中没有可识别的时间轴', 'warn', 5000);
        return;
      }
      S.localSubtitle = { name: file.name, vtt };
      const sel = $('#subtitleSelect');
      const existing = sel.querySelector('option[value="local"]');
      if (existing) existing.remove();
      const opt = document.createElement('option');
      opt.value = 'local';
      opt.textContent = `本地 · ${file.name}`;
      sel.appendChild(opt);
      sel.value = 'local';
      attachSubtitleText(vtt, file.name);
      toast(`已加载本地字幕：${file.name}（${format}）`, 'success', 3200);
    } catch (err) {
      toast('字幕转换失败：' + err.message, 'error');
    }
  };
  reader.readAsText(file, 'utf-8');
  $('#subFileInput').value = '';
}

// ---------------------------------------------------------------------------
// 截图
// ---------------------------------------------------------------------------
function takeScreenshot() {
  const item = S.playingItem;
  if (!item || item.kind !== 'video') return;
  if (media.readyState < 2 || !media.videoWidth) {
    toast('视频尚未加载出画面，请稍候再试', 'warn');
    return;
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = media.videoWidth;
    canvas.height = media.videoHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(media, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) {
        toast('截图失败：无法生成 PNG', 'error');
        return;
      }
      const base = itemTitle(item).replace(/[\\/:*?"<>|]/g, '_');
      const t = fmtClock(media.currentTime || 0).replace(/:/g, '-');
      downloadBlob(blob, `${base} @ ${t}.png`);
      toast(`已保存截图 ${canvas.width}×${canvas.height}`, 'success', 2400);
    }, 'image/png');
  } catch (err) {
    toast('截图失败：' + err.message, 'error');
  }
}

function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  } else {
    stage.requestFullscreen().catch((err) => toast('无法进入全屏：' + (err.message || '浏览器拒绝'), 'warn'));
  }
}

// ---------------------------------------------------------------------------
// 歌词
// ---------------------------------------------------------------------------
function populateLyricPanel(item) {
  const panel = $('#lyricsPanel');
  const scroll = $('#lyricsScroll');
  const src = $('#lyricsSource');
  if (item.kind !== 'audio') {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');
  src.textContent = '';
  scroll.innerHTML = '<div class="lyrics-empty">正在读取歌词…</div>';
  loadLyrics(item);
}

async function loadLyrics(item) {
  const scroll = $('#lyricsScroll');
  try {
    const r = await api(`/api/lyrics/${item.id}`);
    if (!S.playingItem || S.playingItem.id !== item.id) return;
    if (r.lines && r.lines.length) {
      S.lyric = { lines: r.lines, active: -1, source: r.source };
      $('#lyricsSource').textContent = r.source === 'lrc' ? `外挂 ${r.file || '.lrc'} · ${r.lines.length} 行` : `内嵌歌词 · ${r.lines.length} 行`;
      scroll.innerHTML = r.lines.map((l, i) => `<div class="lyric-line" data-i="${i}" data-time="${l.time}">${l.text ? esc(l.text) : '♪'}</div>`).join('');
    } else if (r.raw) {
      S.lyric = { lines: [], active: -1 };
      $('#lyricsSource').textContent = '内嵌歌词（纯文本，无时间轴）';
      scroll.innerHTML = `<div class="lyrics-empty" style="white-space:pre-wrap;text-align:left">${esc(r.raw)}</div>`;
    } else {
      S.lyric = { lines: [], active: -1 };
      $('#lyricsSource').textContent = '无歌词';
      scroll.innerHTML = '<div class="lyrics-empty">暂无歌词<br>将同名 <code>.lrc</code> 文件放在音频旁，或写入内嵌歌词标签，即可滚动同步显示。</div>';
    }
  } catch (err) {
    if (!S.playingItem || S.playingItem.id !== item.id) return;
    scroll.innerHTML = `<div class="lyrics-empty">歌词加载失败：${esc(err.message)}</div>`;
  }
}

function updateLyric(t) {
  const lines = S.lyric.lines;
  if (!lines || !lines.length) return;
  let lo = 0;
  let hi = lines.length - 1;
  let idx = -1;
  const tt = t + 0.08;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= tt) {
      idx = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (idx === S.lyric.active) return;
  const scroll = $('#lyricsScroll');
  const prev = scroll.querySelector('.lyric-line.active');
  if (prev) prev.classList.remove('active');
  S.lyric.active = idx;
  if (idx < 0) return;
  const el = scroll.querySelector(`.lyric-line[data-i="${idx}"]`);
  if (!el) return;
  el.classList.add('active');
  const target = el.offsetTop - scroll.clientHeight / 2 + el.clientHeight / 2;
  scroll.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
}

// ===========================================================================
// 处理任务
// ===========================================================================
const JOB_META = {
  'extract-audio': { title: '提取音轨', icon: 'music' },
  trim: { title: '裁剪片段', icon: 'scissors' },
  thumbnail: { title: '生成缩略图', icon: 'image' },
  waveform: { title: '生成波形图', icon: 'waves' },
};

function requireFfmpeg(actionLabel) {
  if (S.health && S.health.ffmpeg && S.health.ffmpeg.ffmpeg) return true;
  toast(`未检测到 ffmpeg，无法${actionLabel}。点击顶栏红色徽标查看安装指引。`, 'warn', 6000);
  return false;
}

function outputDirFieldHtml(defaultDir) {
  return `<div class="field"><span><b>输出目录</b>（必须已存在且可写；不会覆盖其中的任何现有文件）</span>
    <div class="path-input-row">
      <input type="text" id="jobOutputDir" value="${esc(defaultDir)}" spellcheck="false" autocomplete="off">
      <button class="btn tiny" id="jobBrowseDir">浏览…</button>
    </div>
  </div>`;
}

function bindOutputDirBrowse() {
  const btn = $('#jobBrowseDir');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const input = $('#jobOutputDir');
    openFolderPicker({
      title: '选择输出目录',
      confirmLabel: '使用此目录',
      startPath: input.value.trim() || (S.health && S.health.defaultOutputDir) || '',
      onPick: (dir) => {
        input.value = dir;
        toast('已选择输出目录', 'success', 1600);
      },
    });
  });
}

function openExtractModal() {
  if (!S.detail || !requireFfmpeg('提取音轨')) return;
  const item = S.detail;
  const audioTracks = (item.tracks || []).filter((t) => t.type === 'audio');
  const trackField = audioTracks.length > 1
    ? `<div class="field"><span><b>音频轨</b></span><select id="jobAudioTrack">${audioTracks.map((t, i) => `<option value="${i}">音轨 ${i + 1} · ${esc(String(t.codec || 'audio').toUpperCase())}${t.languageName ? ' · ' + esc(t.languageName) : ''}${i === 0 ? '（默认）' : ''}</option>`).join('')}</select></div>`
    : '';
  const m = openModal({
    title: `提取音轨 · ${itemTitle(item)}`,
    iconName: 'music',
    html: `
      <div class="note-box">从「${esc(item.fileName)}」中提取音频并另存为新文件。源文件不会被修改或覆盖。</div>
      <div class="field-row">
        <div class="field"><span><b>输出格式</b></span>
          <select id="jobFormat">
            <option value="mp3">MP3（libmp3lame，可选码率）</option>
            <option value="wav">WAV（PCM 16-bit，无损）</option>
            <option value="flac">FLAC（无损压缩）</option>
            <option value="aac">M4A / AAC（可选码率）</option>
          </select>
        </div>
        <div class="field" id="jobBitrateField"><span><b>码率</b></span>
          <select id="jobBitrate"><option value="128">128 kbps</option><option value="192" selected>192 kbps</option><option value="256">256 kbps</option><option value="320">320 kbps</option></select>
        </div>
      </div>
      ${trackField}
      ${outputDirFieldHtml((S.health && S.health.defaultOutputDir) || '')}
      <div class="help-text" id="jobFormatNote">MP3 使用 LAME 编码并写入 ID3v2.3 标签，兼容性最好；WAV / FLAC 为无损格式，码率选项不生效。</div>`,
    footer: [
      { label: '取消', class: 'ghost', onClick: ({ close }) => close() },
      { label: '开始提取', class: 'primary', id: 'jobSubmit', onClick: async ({ close, btn }) => {
        const format = $('#jobFormat').value;
        const bitrate = Number($('#jobBitrate').value) || null;
        const outputDir = $('#jobOutputDir').value.trim();
        if (!outputDir) throw new Error('请指定输出目录');
        btn.disabled = true;
        btn.textContent = '提交中…';
        try {
          const body = { id: item.id, outputDir, format, bitrate };
          const trackSel = $('#jobAudioTrack');
          if (trackSel) body.audioIndex = Number(trackSel.value) || 0;
          const r = await api('/api/jobs/extract-audio', { method: 'POST', body });
          close();
          toast('提取任务已提交', 'success', 2200);
          ensureJobsPolling();
          openJobsModal();
          void r;
        } catch (err) {
          btn.disabled = false;
          btn.textContent = '开始提取';
          throw err;
        }
      } },
    ],
  });
  const fmtSel = $('#jobFormat', m.body);
  const brField = $('#jobBitrateField', m.body);
  const sync = () => {
    const v = fmtSel.value;
    const lossy = v === 'mp3' || v === 'aac';
    brField.style.opacity = lossy ? '1' : '0.4';
    $('#jobBitrate', m.body).disabled = !lossy;
    $('#jobFormatNote', m.body).textContent = v === 'mp3'
      ? 'MP3 使用 LAME 编码并写入 ID3v2.3 标签，兼容性最好。'
      : v === 'aac' ? 'M4A 封装 AAC-LC 音频，适合 Apple 设备；码率越高体积越大。'
        : v === 'wav' ? 'WAV 为未压缩 PCM 16-bit，文件较大，码率选项不生效。'
          : 'FLAC 为无损压缩，体积约为 WAV 的 50%–70%，码率选项不生效。';
  };
  fmtSel.addEventListener('change', sync);
  sync();
  bindOutputDirBrowse();
}

function parseTimeInput(str) {
  const s = String(str || '').trim();
  if (!s) return NaN;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const parts = s.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return NaN;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return NaN;
}

function openTrimModal() {
  if (!S.detail || !requireFfmpeg('裁剪片段')) return;
  const item = S.detail;
  const d = durationOf(item);
  const endDefault = d > 0 ? d.toFixed(2) : '30';
  const m = openModal({
    title: `裁剪片段 · ${itemTitle(item)}`,
    iconName: 'scissors',
    html: `
      <div class="note-box">按起止时间从「${esc(item.fileName)}」裁剪并另存为新文件，源文件保持不变。时长：${d ? fmtDuration(d) : '未知'}。</div>
      <div class="field-row">
        <div class="field"><span><b>开始时间</b>（秒，或 mm:ss / hh:mm:ss）</span>
          <div class="path-input-row"><input type="text" id="trimStart" value="0" spellcheck="false"><button class="btn tiny" id="trimStartNow" title="使用当前播放位置">当前</button></div>
        </div>
        <div class="field"><span><b>结束时间</b></span>
          <div class="path-input-row"><input type="text" id="trimEnd" value="${esc(endDefault)}" spellcheck="false"><button class="btn tiny" id="trimEndNow" title="使用当前播放位置">当前</button></div>
        </div>
      </div>
      <label class="field" style="flex-direction:row;align-items:center;gap:8px;cursor:pointer">
        <input type="checkbox" id="trimReencode" style="width:auto;height:auto">
        <span>重新编码（H.264 + AAC，精确切割到帧，较慢）；不勾选则直接复制流，速度快但起点会对齐到最近的关键帧</span>
      </label>
      ${outputDirFieldHtml((S.health && S.health.defaultOutputDir) || '')}
      <div class="help-text">输出容器：复制流模式保持源编码与兼容容器（音频沿用原格式；视频为 MP4 或 MKV）；重新编码模式为 MP4（H.264 + AAC）或 M4A。若输出目录与源目录相同，文件名会自动追加「 - 片段 …」，不会覆盖源文件；重名时自动追加序号。</div>`,
    footer: [
      { label: '取消', class: 'ghost', onClick: ({ close }) => close() },
      { label: '开始裁剪', class: 'primary', id: 'jobSubmit', onClick: async ({ close, btn }) => {
        const start = parseTimeInput($('#trimStart').value);
        const end = parseTimeInput($('#trimEnd').value);
        const outputDir = $('#jobOutputDir').value.trim();
        if (!Number.isFinite(start) || start < 0) throw new Error('开始时间格式无效');
        if (!Number.isFinite(end) || end <= start) throw new Error('结束时间必须大于开始时间');
        if (d > 0 && start >= d) throw new Error(`开始时间超出媒体时长（${fmtClock(d)}）`);
        if (!outputDir) throw new Error('请指定输出目录');
        btn.disabled = true;
        btn.textContent = '提交中…';
        try {
          await api('/api/jobs/trim', { method: 'POST', body: { id: item.id, outputDir, start, end: d > 0 ? Math.min(end, d) : end, reencode: $('#trimReencode').checked } });
          close();
          toast('裁剪任务已提交', 'success', 2200);
          ensureJobsPolling();
          openJobsModal();
        } catch (err) {
          btn.disabled = false;
          btn.textContent = '开始裁剪';
          throw err;
        }
      } },
    ],
  });
  $('#trimStartNow', m.body).addEventListener('click', () => {
    if (!S.playingItem || S.playingItem.id !== item.id) return toast('该文件当前未在播放器中', 'info', 2200);
    $('#trimStart', m.body).value = (media.currentTime || 0).toFixed(2);
  });
  $('#trimEndNow', m.body).addEventListener('click', () => {
    if (!S.playingItem || S.playingItem.id !== item.id) return toast('该文件当前未在播放器中', 'info', 2200);
    $('#trimEnd', m.body).value = (media.currentTime || 0).toFixed(2);
  });
  bindOutputDirBrowse();
}

function openThumbModal() {
  if (!S.detail || !requireFfmpeg('生成缩略图')) return;
  const item = S.detail;
  const d = durationOf(item);
  const atDefault = d > 0 ? Math.min(d * 0.1, Math.max(0, d - 0.1)) : 0;
  const m = openModal({
    title: `生成缩略图 · ${itemTitle(item)}`,
    iconName: 'image',
    html: `
      <div class="note-box">从「${esc(item.fileName)}」截取指定时间点的一帧，保存为 JPG（最长边 1280px），存放在本机数据目录的 <code>thumbs</code> 下。</div>
      <div class="field"><span><b>截取时间</b>（秒）</span>
        <div class="path-input-row"><input type="text" id="thumbAt" value="${atDefault.toFixed(2)}" spellcheck="false"><button class="btn tiny" id="thumbNow">当前播放位置</button></div>
      </div>`,
    footer: [
      { label: '取消', class: 'ghost', onClick: ({ close }) => close() },
      { label: '生成缩略图', class: 'primary', onClick: async ({ close, btn }) => {
        const at = parseTimeInput($('#thumbAt').value);
        if (!Number.isFinite(at) || at < 0) throw new Error('时间格式无效');
        if (d > 0 && at >= d) throw new Error('截取时间超出媒体时长');
        btn.disabled = true;
        try {
          await api('/api/jobs/thumbnail', { method: 'POST', body: { id: item.id, at: Math.min(at, 86400) } });
          close();
          toast('缩略图任务已提交', 'success', 2000);
          ensureJobsPolling();
          openJobsModal();
        } catch (err) {
          btn.disabled = false;
          throw err;
        }
      } },
    ],
  });
  $('#thumbNow', m.body).addEventListener('click', () => {
    if (!S.playingItem || S.playingItem.id !== item.id) return toast('该文件当前未在播放器中', 'info', 2200);
    $('#thumbAt', m.body).value = (media.currentTime || 0).toFixed(2);
  });
}

function openWaveModal() {
  if (!S.detail || !requireFfmpeg('生成波形图')) return;
  const item = S.detail;
  openModal({
    title: `生成音频波形图 · ${itemTitle(item)}`,
    iconName: 'waves',
    html: `
      <div class="note-box">对「${esc(item.fileName)}」中第一条音频轨生成完整波形 PNG，存放在本机数据目录的 <code>thumbs</code> 下。</div>
      <div class="field-row">
        <div class="field"><span><b>宽度 (px)</b></span><input type="number" id="waveW" value="1200" min="400" max="4000"></div>
        <div class="field"><span><b>高度 (px)</b></span><input type="number" id="waveH" value="200" min="80" max="800"></div>
      </div>`,
    footer: [
      { label: '取消', class: 'ghost', onClick: ({ close }) => close() },
      { label: '生成波形图', class: 'primary', onClick: async ({ close, btn }) => {
        const width = Number($('#waveW').value) || 1200;
        const height = Number($('#waveH').value) || 200;
        btn.disabled = true;
        try {
          await api('/api/jobs/waveform', { method: 'POST', body: { id: item.id, width, height } });
          close();
          toast('波形图任务已提交', 'success', 2000);
          ensureJobsPolling();
          openJobsModal();
        } catch (err) {
          btn.disabled = false;
          throw err;
        }
      } },
    ],
  });
}

// ---------------------------------------------------------------------------
// 任务队列
// ---------------------------------------------------------------------------
function ensureJobsPolling() {
  if (S.jobsTimer) return;
  const tick = async () => {
    S.jobsTimer = null;
    try {
      const r = await api('/api/jobs');
      const prev = new Map(S.jobs.map((j) => [j.id, j.status]));
      S.jobs = r.jobs || [];
      for (const j of S.jobs) {
        const was = prev.get(j.id);
        if (was && was !== j.status) {
          if (j.status === 'done') toast(`任务完成：${jobTitle(j)}${j.output ? ` → ${j.output.name}` : ''}`, 'success', 5000);
          else if (j.status === 'error') toast(`任务失败：${jobTitle(j)} — ${j.error || '未知错误'}`, 'error', 7000);
          else if (j.status === 'canceled') toast(`任务已取消：${jobTitle(j)}`, 'info', 2600);
        }
      }
      updateJobsBadge();
      if (S.jobsModalOpen) renderJobs();
    } catch {
      /* 忽略轮询错误 */
    }
    const active = S.jobs.some((j) => j.status === 'running' || j.status === 'queued');
    if (active || S.jobsModalOpen) S.jobsTimer = setTimeout(tick, active ? 550 : 1500);
  };
  S.jobsTimer = setTimeout(tick, 250);
}

function jobTitle(j) {
  const meta = JOB_META[j.kind] || { title: j.kind };
  return `${meta.title} · ${j.source ? j.source.name : ''}`;
}

function updateJobsBadge() {
  const active = S.jobs.filter((j) => j.status === 'running' || j.status === 'queued').length;
  const b = $('#jobsBadge');
  b.classList.toggle('hidden', active === 0);
  b.textContent = String(active);
}

function statusLabel(j) {
  if (j.status === 'done' && j.output) return `完成 · ${fmtSize(j.output.size)}`;
  return { queued: '排队中', running: '处理中', done: '已完成', error: '失败', canceled: '已取消' }[j.status] || j.status;
}

function jobParamsText(j) {
  const p = j.params || {};
  const parts = [];
  if (j.kind === 'extract-audio') {
    parts.push(String(p.format || '').toUpperCase());
    if (p.bitrate && (p.format === 'mp3' || p.format === 'aac')) parts.push(`${p.bitrate} kbps`);
    if (p.audioIndex) parts.push(`音轨 ${Number(p.audioIndex) + 1}`);
  } else if (j.kind === 'trim') {
    parts.push(`${Number(p.start).toFixed(2)}s → ${Number(p.end).toFixed(2)}s`);
    parts.push(p.reencode ? '重新编码' : '复制流');
  } else if (j.kind === 'thumbnail') parts.push(`@ ${Number(p.at).toFixed(2)}s`);
  else if (j.kind === 'waveform') parts.push(`${p.width}×${p.height}`);
  return parts.join(' · ');
}

function renderJobs() {
  const box = $('#jobsList');
  if (!box) return;
  if (!S.jobs.length) {
    box.innerHTML = '<div class="jobs-empty">还没有处理任务。<br>在右侧详情面板点击「提取音轨」「裁剪片段」「缩略图」「波形图」创建任务。</div>';
    return;
  }
  box.innerHTML = S.jobs.map((j) => {
    const meta = JOB_META[j.kind] || { icon: 'waves' };
    const active = j.status === 'running' || j.status === 'queued';
    let preview = '';
    if (j.status === 'done' && j.output && (j.kind === 'thumbnail' || j.kind === 'waveform')) {
      const url = `/api/output?path=${encodeURIComponent(j.output.path)}&_=${encodeURIComponent(j.id)}`;
      preview = `<img class="job-preview ${j.kind === 'waveform' ? 'wave' : ''}" src="${url}" alt="处理结果预览" loading="lazy">`;
    }
    return `<div class="job-item" data-job="${esc(j.id)}">
      <div class="job-top">
        <div class="job-name">${icon(meta.icon)}<span>${esc(jobTitle(j))}</span></div>
        <span class="job-status ${j.status}">${esc(statusLabel(j))}</span>
      </div>
      <div class="job-src">${esc(jobParamsText(j))}${j.status === 'running' || j.status === 'queued' ? '' : ''}</div>
      ${j.status === 'running' || j.status === 'queued' ? `<div class="progress"><div class="progress-bar" style="width:${j.status === 'queued' ? 0 : j.progress || 0}%"></div></div>` : ''}
      ${j.status === 'error' && j.error ? `<div class="job-error">${esc(j.error)}</div>` : ''}
      ${j.output ? `<div class="job-output"><span>${esc(j.output.path)}</span><button data-copy="${esc(j.output.path)}">复制路径</button></div>` : ''}
      ${preview}
      ${active ? `<div style="display:flex;justify-content:flex-end"><button class="btn tiny ghost" data-cancel-job="${esc(j.id)}">取消任务</button></div>` : ''}
    </div>`;
  }).join('');
}

function openJobsModal() {
  S.jobsModalOpen = true;
  const m = openModal({
    title: '处理任务队列',
    iconName: 'waves',
    wide: true,
    html: `<div class="help-text">所有处理都在本机由 ffmpeg 完成，输出写入你指定的目录，不会覆盖任何已有文件。任务按提交顺序串行执行。</div><div id="jobsList" style="display:flex;flex-direction:column;gap:9px"></div>`,
    footer: [{ label: '关闭', class: 'primary', onClick: ({ close }) => close() }],
  });
  renderJobs();
  ensureJobsPolling();
  const el = m.backdrop;
  const observer = new MutationObserver(() => {
    if (!el.isConnected) {
      S.jobsModalOpen = false;
      observer.disconnect();
    }
  });
  observer.observe($('#modalRoot'), { childList: true });
  m.body.addEventListener('click', async (e) => {
    const cancel = e.target.closest('[data-cancel-job]');
    if (cancel) {
      try {
        await api(`/api/jobs/${encodeURIComponent(cancel.dataset.cancelJob)}`, { method: 'DELETE' });
        toast('已请求取消任务', 'info', 2000);
        ensureJobsPolling();
      } catch (err) {
        toast(err.message, 'error');
      }
      return;
    }
    const copy = e.target.closest('[data-copy]');
    if (copy) {
      const ok = await copyText(copy.dataset.copy);
      toast(ok ? '路径已复制到剪贴板' : '复制失败，请手动选择文本', ok ? 'success' : 'warn', 1800);
    }
  });
}

// ===========================================================================
// 导出
// ===========================================================================
async function doExport(format, scope) {
  let body;
  if (scope === 'current') {
    if (!S.detail) {
      toast('请先选中一个媒体文件', 'warn');
      return;
    }
    body = { format, scope: 'current', ids: [S.detail.id], filename: `${itemTitle(S.detail)} - 解析结果` };
  } else {
    if (S.view === 'history') {
      toast('历史视图不支持导出，请切回媒体库', 'info');
      return;
    }
    const filters = collectFilters();
    const params = new URLSearchParams(buildQueryParams(filters, { forExport: true }));
    const f = {};
    for (const [k, v] of params.entries()) f[k] = v;
    for (const k of Object.keys(f)) if (f[k] === '') delete f[k];
    body = { format, scope: 'all', filters: f, filename: S.view === 'favorites' ? '收藏媒体解析结果' : '媒体库解析结果' };
  }
  try {
    const r = await api('/api/export', { method: 'POST', body });
    const blob = new Blob([r.content], { type: r.contentType });
    downloadBlob(blob, r.filename);
    toast(`已导出 ${r.count} 条记录（${format.toUpperCase()}）：${r.filename}`, 'success', 4800);
  } catch (err) {
    toast('导出失败：' + err.message, 'error', 5500);
  }
}

function openExportMenu() {
  const menu = $('#exportMenu');
  menu.classList.toggle('hidden');
}

// ===========================================================================
// 帮助
// ===========================================================================
async function openHelpModal(focus) {
  const ff = (S.health && S.health.ffmpeg) || {};
  const guide = (ff.installGuide || []).map((l) => `<li>${esc(l)}</li>`).join('');
  const h = S.health || {};
  const m = openModal({
    title: '使用帮助与组件状态',
    iconName: 'help',
    wide: true,
    html: `
      <div class="help-section">
        <h4>组件状态</h4>
        <div class="kv"><span class="k">索引引擎</span><span class="v">${esc(h.db ? h.db.engine : '—')}${h.db && h.db.fallbackReason ? ` <span class="muted">（${esc(h.db.fallbackReason)}）</span>` : ''}</span></div>
        <div class="kv"><span class="k">ffprobe</span><span class="v">${ff.ffprobe ? `可用 · ${esc(ff.ffprobeVersion || '')}` : '未找到 → 内置解析器（部分字段缺失）'}</span></div>
        <div class="kv"><span class="k">ffmpeg</span><span class="v">${ff.ffmpeg ? `可用 · ${esc(ff.ffmpegVersion || '')}` : '未找到 → 处理功能不可用'}</span></div>
        <div class="kv"><span class="k">数据目录</span><span class="v mono">${esc(h.dataDir || '')}</span></div>
        <div class="kv"><span class="k">默认输出目录</span><span class="v mono">${esc(h.defaultOutputDir || '')}</span></div>
        ${!ff.ffprobe || !ff.ffmpeg ? `<div class="note-box warn" style="margin-top:8px"><b>如何安装 ffmpeg / ffprobe：</b><ul style="margin:6px 0 0;padding-left:18px">${guide}</ul></div>` : ''}
        <div style="margin-top:10px"><button class="btn tiny" id="btnRescanFfmpeg">${icon('refresh', 'ic sm')}重新检测 ffmpeg / ffprobe</button></div>
      </div>
      <div class="help-section">
        <h4>1. 添加目录与扫描</h4>
        <p>点击右上角「添加目录」，在目录浏览器中定位并选择要扫描的文件夹（可多次添加多个目录）。工具会递归识别视频（mp4 / mkv / mov / avi / webm / flv / wmv / ts / m4v）与音频（mp3 / flac / wav / aac / ogg / m4a / opus / wma），忽略隐藏文件与系统文件，超过 20GB 的文件会被跳过并列入失败清单。</p>
        <p>解析结果缓存在本机 SQLite 索引中。再次扫描为<b>增量更新</b>：新增、修改（大小或修改时间变化）的文件会重新解析，已删除的文件会从索引移除，未变化的文件直接复用缓存。</p>
      </div>
      <div class="help-section">
        <h4>2. 播放</h4>
        <p>点击列表中的媒体即可播放。视频支持自定义控制条：播放/暂停、进度拖动、0.5x–2x 倍速、音量、全屏、音轨切换、字幕开关与外挂字幕加载（.srt / .ass / .vtt 会统一转换为 WebVTT）、当前帧截图。</p>
        <p>音频支持播放列表、上一首/下一首、列表循环、单曲循环、随机播放与顺序播放；同名 <code>.lrc</code> 或内嵌歌词会滚动同步显示，点击歌词行可跳转。</p>
        <p>每个文件的播放进度会自动保存，重启后再次打开会提示「已从上次位置继续播放」。播放到结尾后进度清零。</p>
      </div>
      <div class="help-section">
        <h4>3. 提取与裁剪</h4>
        <p>在右侧详情面板点击「提取音轨」可输出 MP3 / WAV / FLAC / M4A；点击「裁剪片段」按起止时间另存为新文件；「缩略图」与「波形图」生成到数据目录的 thumbs 下。所有输出都会先校验目标目录<b>必须已存在且可写</b>，文件名冲突时自动追加序号，<b>绝不覆盖源文件或任何已有文件</b>。</p>
      </div>
      <div class="help-section">
        <h4>4. 导出</h4>
        <p>右上角「导出」可将整个媒体库（或当前筛选结果）导出为 JSON / CSV；详情面板的「导出」只导出当前文件。CSV 带 UTF-8 BOM，可直接用 Excel 打开。导出字段与详情面板展示的解析结果一致。</p>
      </div>
      <div class="help-section">
        <h4>5. 隐私与安全</h4>
        <p>服务只监听 <code>127.0.0.1</code>，不发起任何外部网络请求，不上传任何文件或元数据。所有接口只能访问你主动授权扫描的目录；路径经过规范化与越界校验，拒绝目录穿越与任意路径读取。</p>
      </div>
      <div class="help-section">
        <h4>快捷键</h4>
        <ul>
          <li><b>空格</b> 播放 / 暂停　·　<b>← / →</b> 后退 / 前进 5 秒</li>
          <li><b>↑ / ↓</b> 音量 ±5%　·　<b>M</b> 静音　·　<b>F</b> 全屏（视频）</li>
          <li><b>P / N</b> 上一首 / 下一首（音频）</li>
        </ul>
      </div>`,
    footer: [{ label: '知道了', class: 'primary', onClick: ({ close }) => close() }],
  });
  const btn = $('#btnRescanFfmpeg', m.body);
  if (btn) {
    btn.addEventListener('click', async () => {
      try {
        const r = await api('/api/system/rescan-ffmpeg', { method: 'POST', body: {} });
        S.health.ffmpeg = r.ffmpeg;
        renderStatus();
        S.bannerDismissed = false;
        renderBanner();
        toast(r.ffmpeg.ffmpeg || r.ffmpeg.ffprobe ? '已重新检测到可执行文件' : '仍未检测到 ffmpeg / ffprobe', r.ffmpeg.ffmpeg ? 'success' : 'warn', 3200);
        if (S.detail) renderDetail();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }
  void focus;
}

// ===========================================================================
// 事件绑定
// ===========================================================================
function bindEvents() {
  // ---- 顶栏 ----
  $('#btnAddFolder').addEventListener('click', () => pickFolderAndScan());
  $('#btnExport').addEventListener('click', (e) => {
    e.stopPropagation();
    openExportMenu();
  });
  document.addEventListener('click', (e) => {
    const menu = $('#exportMenu');
    if (!menu.classList.contains('hidden') && !e.target.closest('.menu-wrap')) menu.classList.add('hidden');
  });
  $('#exportMenu').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-export]');
    if (!btn) return;
    const v = btn.dataset.export;
    $('#exportMenu').classList.add('hidden');
    if (v === 'json') doExport('json', 'all');
    else if (v === 'csv') doExport('csv', 'all');
    else if (v === 'current-json') doExport('json', 'current');
    else if (v === 'current-csv') doExport('csv', 'current');
  });
  $('#btnJobs').addEventListener('click', () => openJobsModal());
  $('#btnHelp').addEventListener('click', () => openHelpModal());
  $('#topStatus').addEventListener('click', (e) => {
    const b = e.target.closest('[data-help]');
    if (b) openHelpModal(b.dataset.help);
  });

  // ---- 目录 ----
  $('#rootsList').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const rootId = btn.dataset.root;
    if (btn.dataset.action === 'rescan') {
      await rescanRoot(rootId);
    } else if (btn.dataset.action === 'remove-root') {
      const root = rootById(rootId);
      if (!root) return;
      try {
        const r = await api(`/api/roots/${encodeURIComponent(rootId)}`, { method: 'DELETE' });
        toast(`已移除目录「${root.label}」，索引中删除了 ${r.filesRemoved} 条记录（磁盘文件未改动）`, 'success', 3600);
        await loadRoots();
        if (S.detail && S.detail.rootId === rootId) {
          S.detail = null;
          S.selectedId = null;
          renderDetail();
        }
        await refreshLibrary();
      } catch (err) {
        toast('移除失败：' + err.message, 'error');
      }
    }
  });

  // ---- 扫描框 ----
  $('#scanBox').addEventListener('click', (e) => {
    if (e.target.closest('[data-scan-dismiss]')) {
      S.scan.hidden = true;
      renderScanBox();
    }
  });

  // ---- 标签页 ----
  $('#libTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.tab');
    if (!tab) return;
    S.view = tab.dataset.view;
    $$('#libTabs .tab').forEach((t) => t.classList.toggle('active', t === tab));
    $('#filters').classList.toggle('hidden', S.view === 'history');
    refreshLibrary();
  });

  // ---- 搜索与筛选 ----
  $('#searchInput').addEventListener('input', () => {
    S.filters.q = $('#searchInput').value.trim();
    refreshLibraryDebounced();
  });
  $('#kindChips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    S.filters.kind = chip.dataset.kind;
    $$('#kindChips .chip').forEach((c) => c.classList.toggle('active', c === chip));
    refreshLibrary();
  });
  $('#sortSelect').addEventListener('change', () => {
    S.filters.sort = $('#sortSelect').value;
    refreshLibrary();
  });
  $('#sortDir').addEventListener('click', () => {
    S.filters.dir = S.filters.dir === 'asc' ? 'desc' : 'asc';
    $('#sortDir').textContent = S.filters.dir === 'asc' ? '↑ 升序' : '↓ 降序';
    refreshLibrary();
  });
  $('#btnMoreFilters').addEventListener('click', () => {
    const box = $('#advFilters');
    const open = box.classList.toggle('hidden') === false;
    $('#btnMoreFilters').classList.toggle('open', open);
  });
  let advTimer = null;
  $('#advFilters').addEventListener('input', (e) => {
    if (e.target.tagName !== 'INPUT') return;
    clearTimeout(advTimer);
    advTimer = setTimeout(() => refreshLibrary(), 280);
  });
  $('#advFilters').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      clearTimeout(advTimer);
      refreshLibrary();
    }
  });
  $('#advFilters').addEventListener('click', (e) => {
    const preset = e.target.closest('[data-res]');
    if (!preset) return;
    const [wmin, wmax, hmin, hmax] = preset.dataset.res.split(',');
    const set = (id, v) => { const el = $(id); el.value = v === '0' ? '' : v; };
    set('#fWidthMin', wmin);
    set('#fWidthMax', wmax);
    set('#fHeightMin', hmin);
    set('#fHeightMax', hmax);
    refreshLibrary();
  });
  $('#btnResetFilters').addEventListener('click', resetFilters);

  // ---- 列表点击 ----
  $('#mediaList').addEventListener('click', (e) => {
    const row = e.target.closest('.media-item, .history-item');
    if (!row || row.classList.contains('missing')) return;
    const id = Number(row.dataset.id);
    if (id) selectAndPlay(id);
  });
  $('#mediaList').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest('.media-item, .history-item');
    if (!row) return;
    e.preventDefault();
    const id = Number(row.dataset.id);
    if (id) selectAndPlay(id);
  });

  // ---- 详情 ----
  $('#btnFav').addEventListener('click', toggleFavorite);
  $('#btnExtract').addEventListener('click', openExtractModal);
  $('#btnTrim').addEventListener('click', openTrimModal);
  $('#btnThumb').addEventListener('click', openThumbModal);
  $('#btnWave').addEventListener('click', openWaveModal);
  $('#btnExportOne').addEventListener('click', () => {
    if (!S.detail) return;
    openModal({
      title: '导出当前文件的解析结果',
      iconName: 'download',
      html: `<div class="note-box">将「${esc(itemTitle(S.detail))}」的全部解析结果导出为文件，浏览器会弹出「另存为」。</div>`,
      footer: [
        { label: '取消', class: 'ghost', onClick: ({ close }) => close() },
        { label: '导出 CSV', class: '', onClick: ({ close }) => { close(); doExport('csv', 'current'); } },
        { label: '导出 JSON', class: 'primary', onClick: ({ close }) => { close(); doExport('json', 'current'); } },
      ],
    });
  });
  $('#detailScroll').addEventListener('click', (e) => {
    const head = e.target.closest('.d-section-head');
    if (head) {
      head.parentElement.classList.toggle('collapsed');
    }
  });

  // ---- 播放器 ----
  $('#btnPlay').addEventListener('click', togglePlay);
  $('#videoClick').addEventListener('click', togglePlay);
  $('#audioArt').addEventListener('click', togglePlay);
  media.addEventListener('dblclick', (e) => {
    e.preventDefault();
    if (S.playingItem && S.playingItem.kind === 'video') toggleFullscreen();
  });
  seek.addEventListener('input', () => {
    S.seeking = true;
    const d = durNow();
    const t = (Number(seek.value) / 1000) * d;
    timeCur.textContent = fmtClock(t);
    seekFill.style.width = `${Number(seek.value) / 10}%`;
  });
  const doSeek = () => {
    const d = durNow();
    S.seeking = false;
    if (!d) return;
    const t = clamp((Number(seek.value) / 1000) * d, 0, Math.max(0, d - 0.05));
    try {
      media.currentTime = t;
    } catch {
      /* ignore */
    }
    seekFill.style.width = `${(t / d) * 100}%`;
  };
  seek.addEventListener('change', doSeek);
  $('#speedSelect').addEventListener('change', (e) => setSpeed(e.target.value));
  $('#volume').addEventListener('input', (e) => {
    S.volume = clamp(Number(e.target.value) / 100, 0, 1);
    if (S.volume > 0 && S.muted) S.muted = false;
    applyVolume();
  });
  $('#btnMute').addEventListener('click', () => {
    S.muted = !S.muted;
    applyVolume();
  });
  $('#btnFullscreen').addEventListener('click', toggleFullscreen);
  $('#btnShot').addEventListener('click', takeScreenshot);
  $('#btnNext').addEventListener('click', () => advanceAudio(false, 1));
  $('#btnPrev').addEventListener('click', () => {
    if ((media.currentTime || 0) > 3) {
      media.currentTime = 0;
      return;
    }
    advanceAudio(false, -1);
  });
  $('#playMode').addEventListener('change', (e) => {
    S.playMode = e.target.value;
    toast(`播放模式：${playModeLabel(S.playMode)}`, 'info', 1800);
  });
  $('#audioTrackSelect').addEventListener('change', onAudioTrackChange);
  $('#subtitleSelect').addEventListener('change', onSubtitleChange);
  $('#btnLoadSub').addEventListener('click', () => $('#subFileInput').click());
  $('#subFileInput').addEventListener('change', (e) => onLocalSubtitleFile(e.target.files && e.target.files[0]));
  $('#lyricsScroll').addEventListener('click', (e) => {
    const line = e.target.closest('.lyric-line');
    if (!line || line.classList.contains('empty')) return;
    const t = Number(line.dataset.time);
    if (!Number.isFinite(t)) return;
    try {
      media.currentTime = t;
    } catch {
      /* ignore */
    }
    if (media.paused) tryPlay();
  });

  media.addEventListener('play', () => {
    S.suppressPersist = false;
    updatePlayUI(true);
    markPlayedOnce();
    if (S.altAudio.active && S.altAudio.el) S.altAudio.el.play().catch(() => {});
  });
  media.addEventListener('pause', () => {
    updatePlayUI(false);
    if (S.altAudio.active && S.altAudio.el) S.altAudio.el.pause();
    persistProgress(true);
  });
  media.addEventListener('playing', () => updatePlayUI(true));
  media.addEventListener('ended', onMediaEnded);
  media.addEventListener('timeupdate', onTimeUpdate);
  media.addEventListener('durationchange', updateDurationLabel);
  media.addEventListener('loadedmetadata', onLoadedMetadata);
  media.addEventListener('seeked', onSeeked);
  media.addEventListener('error', onMediaError);
  media.addEventListener('ratechange', () => {
    if (S.altAudio.active && S.altAudio.el) S.altAudio.el.playbackRate = media.playbackRate;
  });
  document.addEventListener('fullscreenchange', () => {
    /* 全屏切换后布局自动适应，无需额外处理 */
  });

  // ---- 键盘快捷键 ----
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target && e.target.tagName) || '';
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag) || (e.target && e.target.isContentEditable)) return;
    if ($('#modalRoot').children.length > 0) return;
    if (!S.playingItem) return;
    switch (e.key) {
      case ' ':
        if (tag === 'BUTTON') return;
        e.preventDefault();
        togglePlay();
        break;
      case 'ArrowLeft':
        e.preventDefault();
        try { media.currentTime = Math.max(0, (media.currentTime || 0) - 5); } catch { /* ignore */ }
        break;
      case 'ArrowRight':
        e.preventDefault();
        try { media.currentTime = Math.min(durNow(), (media.currentTime || 0) + 5); } catch { /* ignore */ }
        break;
      case 'ArrowUp':
        e.preventDefault();
        S.volume = clamp(S.volume + 0.05, 0, 1);
        applyVolume();
        break;
      case 'ArrowDown':
        e.preventDefault();
        S.volume = clamp(S.volume - 0.05, 0, 1);
        applyVolume();
        break;
      case 'm': case 'M':
        S.muted = !S.muted;
        applyVolume();
        break;
      case 'f': case 'F':
        if (S.playingItem.kind === 'video') toggleFullscreen();
        break;
      case 'p': case 'P':
        if (S.playingItem.kind === 'audio') $('#btnPrev').click();
        break;
      case 'n': case 'N':
        if (S.playingItem.kind === 'audio') advanceAudio(false, 1);
        break;
      default:
        break;
    }
  });

  window.addEventListener('pagehide', () => {
    if (S.playingItem && media.currentTime > 0 && !media.ended) {
      const d = durNow();
      if (d) {
        try {
          navigator.sendBeacon(`/api/media/${S.playingItem.id}/progress`, new Blob([JSON.stringify({ position: media.currentTime, duration: d })], { type: 'application/json' }));
        } catch {
          /* ignore */
        }
      }
    }
  });
}

// ===========================================================================
init();
