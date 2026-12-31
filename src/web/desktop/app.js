/* ==========================================================================
   MeowParse 桌面版 · 界面逻辑（纯原生 JS，无框架、无外部依赖）
   所有数据来自本机 127.0.0.1 服务；媒体文件仅在本机播放与处理。
   ========================================================================== */
(() => {
  'use strict';

  // ---------------------------------------------------------------------
  // 基础工具
  // ---------------------------------------------------------------------
  const $ = (sel, root) => { const base = root || document; if (typeof base.querySelector !== 'function') return base.querySelector(sel); const doc = root && root.ownerDocument ? root.ownerDocument : document; const own = base === document ? base : root; return typeof own.querySelector === 'function' ? own.querySelector(sel) : doc.querySelector(sel); };
  const $$ = (sel, root) => { const base = root || document; if (typeof base.querySelectorAll === 'function') return Array.from(base.querySelectorAll(sel)); const doc = root && root.ownerDocument ? root.ownerDocument : document; return Array.from((typeof root.querySelectorAll === 'function' ? root : doc).querySelectorAll(sel)); };
  const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const ic = (name) => `<svg class="ic"><use href="#i-${name}"/></svg>`;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const desktop = () => (window.mediaScopeDesktop ? window.mediaScopeDesktop : null);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function fmtClock(sec) {
    if (!isFinite(sec) || sec < 0) return '0:00';
    const t = Math.floor(sec); const h = Math.floor(t / 3600); const m = Math.floor((t % 3600) / 60); const s = t % 60;
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  }
  function fmtDuration(sec) {
    if (!isFinite(sec) || sec <= 0) return '';
    const t = Math.floor(sec); const h = Math.floor(t / 3600); const m = Math.floor((t % 3600) / 60); const s = t % 60;
    if (h > 0) return `${h} 小时 ${m} 分 ${s} 秒`;
    if (m > 0) return `${m} 分 ${s} 秒`;
    return `${sec.toFixed(sec < 10 ? 2 : 1)} 秒`;
  }
  function fmtSize(bytes) {
    if (!isFinite(bytes) || bytes <= 0) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB', 'TB']; let v = bytes; let i = 0;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i += 1; }
    return `${i === 0 ? Math.round(v) : v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${u[i]}`;
  }
  function fmtBitrate(bps) { if (!isFinite(bps) || bps <= 0) return ''; return bps >= 1e6 ? `${(bps / 1e6).toFixed(2)} Mbps` : `${Math.round(bps / 1000)} kbps`; }
  function fmtHz(hz) { if (!isFinite(hz) || hz <= 0) return ''; return hz >= 1000 ? `${(hz / 1000).toFixed(hz % 1000 === 0 ? 0 : 1)} kHz` : `${hz} Hz`; }
  function fmtChannels(n) { if (!n) return ''; return `${n} 声道${n === 1 ? '（单声道）' : n === 2 ? '（立体声）' : n === 6 ? '（5.1）' : n === 8 ? '（7.1）' : ''}`; }
  function fmtFps(fps) { if (!isFinite(fps) || fps <= 0) return ''; return `${Number(Number(fps).toFixed(3))} fps`; }
  function fmtDate(ms) { if (!ms) return ''; const d = new Date(ms); if (isNaN(d.getTime())) return ''; const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; }
  function baseName(p) { return String(p || '').split(/[\\/]/).filter(Boolean).pop() || String(p || ''); }
  function parseTime(str) {
    const s = String(str == null ? '' : str).trim();
    if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
    let m = s.match(/^(\d+):([0-5]?\d)(?:\.(\d+))?$/);
    if (m) return Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number('0.' + m[3]) : 0);
    m = s.match(/^(\d+):([0-5]?\d):([0-5]?\d)(?:\.(\d+))?$/);
    if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + (m[4] ? Number('0.' + m[4]) : 0);
    return NaN;
  }

  // ---------------------------------------------------------------------
  // 状态
  // ---------------------------------------------------------------------
  const S = {
    health: null, summary: null,
    items: [], total: 0, roots: [],
    view: 'all', rootId: '', q: '', sort: 'name', layout: 'grid',
    page: 'parse',
    current: null, detailCache: {}, inspectId: null,
    playing: false, mode: 'list', speed: 1, volume: 1, muted: false,
    progress: { seeking: false, suppress: false, lastSave: 0, playedMarked: false },
    playlist: [],
    lyrics: { lines: [], active: -1, source: null, file: null, raw: null },
    subs: { current: null, url: null, label: null },
    localSubtitle: null,
    altAudio: { el: null, active: false, ordinal: 0, offset: 0, lastSync: 0, token: null },
    drawer: { open: false, tab: 'info' },
    jobs: [], jobsTimer: null, outputDir: '',
    scan: null, searchTimer: null,
    links: { status: null, tasks: [], timer: null, probing: false, probe: null, url: '', mode: 'video', format: '' },
    results: [], resultsCollapsed: false, activeResultId: null, _resultDetailId: null,
    theme: 'light', themeResolved: 'light', language: 'zh-CN',
    archive: { root: '', mode: 'move', ffmpeg: false },
    archiving: false, dragDepth: 0,
    _taskDrawerTimer: null,
    queue: [], archiveQueueRunning: false, lastDrop: null, archiveItems: [],
    editor: null,
    parseBusy: false, parseInput: '', _linkSettings: null,
    _originalsEpoch: 0,
    _modal: null,
  };

  // ---------------------------------------------------------------------
  // HTTP
  // ---------------------------------------------------------------------
  async function api(path, opts = {}) {
    const { method = 'GET', body, raw = false } = opts;
    const init = { method, headers: {} };
    if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    let res;
    try { res = await fetch(path, init); } catch (e) { throw new Error('无法连接本地服务，请确认应用仍在运行'); }
    const text = await res.text();
    if (raw) { if (!res.ok) throw new Error(parseErrText(text) || `请求失败（${res.status}）`); return text; }
    let data = null; try { data = text ? JSON.parse(text) : {}; } catch (e) { data = null; }
    if (!res.ok || (data && data.ok === false)) {
      const msg = data && data.error ? (data.error.message || data.error) : `请求失败（${res.status}）`;
      let audit = data && data.audit ? data.audit : null;
      if (!audit) {
        try {
          const h = res.headers && res.headers.get ? res.headers.get('X-MeowParse-Audit') : '';
          if (h) audit = JSON.parse(decodeURIComponent(h));
        } catch (e) { audit = null; }
      }
      const err = new Error(msg); err.status = res.status; err.code = data && data.error && data.error.code || ''; err.audit = audit; err.resultId = data && data.resultId || ''; throw err;
    }
    if (data === null) throw new Error('服务返回了无法解析的内容');
    return data;
  }
  function parseErrText(text) { try { const j = JSON.parse(text); return j && j.error ? (j.error.message || j.error) : null; } catch (e) { return null; } }
  function fetchText(url) { return api(url, { raw: true }); }

  // ---------------------------------------------------------------------
  // 轻提示 / 模态框
  // ---------------------------------------------------------------------
  function toast(msg, type = 'info', ms = 3200) {
    const box = $('#toasts'); if (!box) return;
    const icons = { success: 'check', error: 'alert', warn: 'alert', info: 'info' };
    const el = document.createElement('div'); el.className = `toast ${type}`;
    el.innerHTML = ic(icons[type] || 'info') + `<span>${esc(msg)}</span>`;
    box.appendChild(el);
    while (box.children.length > 3) box.removeChild(box.firstChild);
    const timer = setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 220); }, ms);
    el.addEventListener('click', () => { clearTimeout(timer); el.remove(); });
  }

  function openModal({ title, iconName = '', html = '', buttons = [], wide = false, onOpen = null }) {
    const root = $('#modalRoot');
    const backdrop = document.createElement('div'); backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true"><div class="modal-head"><div class="modal-title">${iconName ? ic(iconName) : ''}<span>${esc(title || '')}</span></div><button class="modal-close icon-btn" type="button" title="关闭">${ic('x')}</button></div><div class="modal-body">${html}</div><div class="modal-foot"></div></div>`;
    root.appendChild(backdrop);
    const modal = $('.modal', backdrop); const body = $('.modal-body', backdrop); const foot = $('.modal-foot', backdrop);
    const close = () => { backdrop.remove(); if (S._modal === handle) S._modal = null; };
    const handle = { close, body, foot, backdrop };
    S._modal = handle;
    $('.modal-close', backdrop).addEventListener('click', close);
    backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
    for (const b of buttons) {
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = `btn ${b.class || 'ghost'}`; if (b.id) btn.id = b.id; btn.textContent = b.label; foot.appendChild(btn);
      btn.addEventListener('click', async () => {
        if (btn.disabled) return;
        btn.disabled = true;
        try {
          const r = await (b.onClick ? b.onClick({ close, body, foot, btn, backdrop }) : true);
          if (r === true || r === undefined) close();
        } catch (e) { toast(e && e.message ? e.message : String(e), 'error', 5200); } finally { btn.disabled = false; }
      });
    }
    if (!buttons.length) foot.remove();
    if (onOpen) onOpen(handle);
    return handle;
  }

  function confirmDialog(title, text, okLabel = '确定', danger = true) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (done) return; done = true; resolve(v); };
      const m = openModal({
        title, iconName: 'alert', html: `<div class="confirm-text">${text}</div>`,
        buttons: [
          { label: '取消', class: 'ghost', onClick: () => { finish(false); return true; } },
          { label: okLabel, class: danger ? 'danger' : 'primary', onClick: () => { finish(true); return true; } },
        ],
      });
      m.backdrop.addEventListener('mousedown', (e) => { if (e.target === m.backdrop) finish(false); });
    });
  }

  // ---------------------------------------------------------------------
  // 主题设置（浅色 / 深色 / 跟随系统）：即时生效 + 持久化
  // ---------------------------------------------------------------------
  const THEME_LABEL = { light: '浅色', dark: '深色', system: '跟随系统' };
  const darkQuery = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function resolveTheme(pref) { return pref === 'system' ? (darkQuery && darkQuery.matches ? 'dark' : 'light') : (pref === 'dark' ? 'dark' : 'light'); }
  function applyTheme(theme, { persist = true, notifyMain = true } = {}) {
    const pref = ['light', 'dark', 'system'].includes(theme) ? theme : 'light';
    S.theme = pref; S.themeResolved = resolveTheme(pref);
    const root = document.documentElement;
    if (root && root.classList) { root.classList.toggle('dark', S.themeResolved === 'dark'); root.classList.toggle('theme-dark', S.themeResolved === 'dark'); root.classList.toggle('theme-light', S.themeResolved === 'light'); }
    if (root && root.setAttribute) { root.setAttribute('data-theme', S.themeResolved); root.setAttribute('data-theme-pref', pref); }
    const hint = $('#themeHint'); if (hint) hint.textContent = THEME_LABEL[pref];
    const tb = $('#btnTheme'); if (tb) { tb.title = `当前：${THEME_LABEL[pref]} · 点击切换浅色 / 深色`; tb.innerHTML = `${ic(S.themeResolved === 'dark' ? 'sun' : 'moon')}<span id="btnThemeLabel">${S.themeResolved === 'dark' ? '浅色主题' : '深色主题'}</span>`; }
    try { if (persist) localStorage.setItem('ms.theme', pref); } catch (e) { /* ignore */ }
    try { const d = desktop(); if (notifyMain && d && d.themeChanged) d.themeChanged(pref).catch(() => {}); } catch (e) { /* ignore */ }
  }
  async function saveTheme(theme) {
    const pref = ['light', 'dark', 'system'].includes(theme) ? theme : 'light';
    S._themeTouched = true;
    applyTheme(pref, { persist: true });
    try { await api('/api/settings', { method: 'PUT', body: { theme: pref } }); } catch (e) { toast('主题已应用，但保存到本地设置失败：' + e.message, 'warn', 3600); }
  }
  function toggleThemeQuick() { saveTheme(S.themeResolved === 'dark' ? 'light' : 'dark'); }
  const LANGUAGE_LABEL = { 'zh-CN': '简体中文', 'en-US': 'English' };
  function applyLanguage(lang, { persist = true } = {}) {
    const value = ['zh-CN', 'en-US'].includes(lang) ? lang : 'zh-CN';
    S.language = value;
    if (window.MeowI18n) window.MeowI18n.setLanguage(value, { persist, notify: true });
    try { if (persist) localStorage.setItem('ms.language', value); } catch (e) { /* ignore */ }
    $$('[data-language-choice]').forEach((b) => { const on = b.dataset.languageChoice === value; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    return value;
  }
  async function saveLanguage(lang) {
    const value = applyLanguage(lang, { persist: true });
    S._languageTouched = true;
    try { await api('/api/settings', { method: 'PUT', body: { language: value } }); }
    catch (e) { toast('语言已应用，但保存到本地设置失败：' + e.message, 'warn', 3600); }
    return value;
  }
  function bindThemeWatcher() {
    if (!darkQuery) return;
    const onChange = () => { if (S.theme === 'system') applyTheme('system', { persist: false, notifyMain: false }); };
    if (darkQuery.addEventListener) darkQuery.addEventListener('change', onChange);
    else if (darkQuery.addListener) darkQuery.addListener(onChange);
  }

  // ---------------------------------------------------------------------
  // 归档：拖拽 / 文件选择 / 归档目录（设置中修改后立即生效）
  // ---------------------------------------------------------------------
  function renderArchiveDir() {
    const root = S.archive.root || '';
    const txt = $('#archiveText'); if (txt) txt.textContent = root ? `归档 · ${root}` : '归档目录读取中…';
    const chip = $('#archiveChip'); if (chip) chip.title = root ? `当前归档目录：${root}（点击修改）` : '当前归档目录';
    const dd = $('#dropDir'); if (dd) dd.textContent = root || '—';
    const dtext = $('#dropText'); if (dtext) dtext.textContent = `为每个文件生成同名文件夹并${S.archive.mode === 'copy' ? '复制' : '移动'}到归档目录`;
    ['light', 'dark', 'system'].forEach((t) => { const b = $(`[data-theme-choice="${t}"]`); if (b) { b.classList.toggle('active', S.theme === t); b.setAttribute('aria-pressed', S.theme === t ? 'true' : 'false'); } });
    ['move', 'copy'].forEach((m) => { const b = $(`[data-archive-mode="${m}"]`); if (b) { b.classList.toggle('active', S.archive.mode === m); b.setAttribute('aria-pressed', S.archive.mode === m ? 'true' : 'false'); } });
  }
  async function loadArchiveState() {
    try {
      const r = await api('/api/archive/state');
      S.archive.root = r.archiveRoot || ''; S.archive.mode = r.archiveMode === 'copy' ? 'copy' : 'move'; S.archive.ffmpeg = Boolean(r.ffmpeg);
      if (['light', 'dark', 'system'].includes(r.theme) && !S._themeTouched) applyTheme(r.theme, { persist: true, notifyMain: false });
      if (['zh-CN', 'en-US'].includes(r.language) && !S._languageTouched) applyLanguage(r.language, { persist: true });
      renderArchiveDir();
    } catch (e) { renderArchiveDir(); }
  }
  async function saveArchiveConfig(patch, okMsg) {
    try {
      const r = await api('/api/archive/config', { method: 'POST', body: patch });
      S.archive.root = r.archiveRoot || S.archive.root; S.archive.mode = r.archiveMode === 'copy' ? 'copy' : 'move';
      if (r.theme && ['light', 'dark', 'system'].includes(r.theme)) S.theme = r.theme;
      if (r.language && ['zh-CN', 'en-US'].includes(r.language)) S.language = r.language;
      renderArchiveDir();
      if (okMsg) toast(okMsg, 'success', 2600);
      return r;
    } catch (e) { toast('保存失败：' + e.message, 'error', 4600); throw e; }
  }
  const ARCHIVE_ADV_VIDEO = new Set(['.mp4', '.mkv', '.mov', '.flv', '.avi', '.webm', '.wmv', '.ts', '.m4v']);
  const ARCHIVE_ADV_AUDIO = new Set(['.mp3', '.flac', '.m4a', '.wav', '.aac', '.ogg', '.opus', '.wma']);
  function archiveKind(name) { const ext = String(name || '').toLowerCase().match(/\.[a-z0-9]+$/) || ['']; return ARCHIVE_ADV_VIDEO.has(ext[0]) ? 'video' : ARCHIVE_ADV_AUDIO.has(ext[0]) ? 'audio' : null; }
  function archiveNameOfPath(p) { return String(p || '').split(/[\\/]/).filter(Boolean).pop() || String(p || ''); }
  /** 归档面板：拖入/选择的文件逐项显示归档、解析入库、删除与还原状态。 */
  function paintArchivePanel() {
    const list = S.archiveItems || [];
    const box = $('#archiveList'); if (!box) return;
    const active = list.some((x) => x.state === 'pending' || x.state === 'running');
    const done = list.filter((x) => !['pending', 'running'].includes(x.state)).length;
    const bad = list.some((x) => x.state === 'error' || (x.state === 'ok' && x.ingested === false));
    const title = $('#archiveTitle'); const pt = $('#archiveProgressText'); const spin = $('#archiveSpinner'); const dico = $('#archiveDoneIcon'); const fill = $('#archiveFill');
    if (title) title.textContent = active ? '归档并解析本地媒体' : (list.length && list.every((x) => x.state === 'removed') ? '归档记录已处理' : (bad ? '部分文件需要处理' : '归档与解析完成'));
    if (pt) pt.textContent = `${done} / ${list.length}`;
    if (spin) spin.classList.toggle('hidden', !active);
    if (dico) dico.classList.toggle('hidden', active > 0);
    if (fill) { fill.style.width = `${list.length ? Math.round(done / list.length * 100) : 100}%`; fill.style.background = !active && bad ? 'var(--danger)' : ''; }
    box.innerHTML = list.map((x) => {
      const st = x.state || 'pending';
      const frame = x.frame ? `<img src="${esc(x.frame)}" alt="">` : '';
      const statusText = { pending: '等待中', running: x.phase === 'ingest' ? '解析中…' : '处理中…', ok: x.ingested === false ? '未入库' : x.ingested ? '已解析入库' : '已归档', error: '失败', removed: x.removedAction === 'trash' ? '已移入回收站' : '已放回原位置' }[st] || st;
      let detail = '';
      if (st === 'pending') detail = x.name || '';
      else if (st === 'running') detail = x.phase === 'ingest' ? '已归档，正在解析媒体信息…' : (x.archiving ? '生成同名文件夹并归档…' : '等待归档…');
      else if (st === 'ok') detail = `${x.moved ? '已移动' : '已复制'}${x.folder ? ' → ' + x.folder : ''}${x.ingested === false ? ' · 入库失败：' + (x.ingestError || '未知原因') : x.ingested ? ' · 已解析入库' : ''}`;
      else if (st === 'error') detail = x.error || '未知错误';
      else if (st === 'removed') detail = x.removedAction === 'trash' ? '归档文件已移入系统回收站，媒体库索引随之移除' : `已原样放回：${x.restoredPath || x.source || ''}`;
      const actions = [];
      if (st === 'ok') {
        if (x.media) actions.push(`<button class="btn soft small" type="button" data-archive-play="${esc(x.id)}">${ic('play')}<span>播放</span></button>`);
        if (x.target) actions.push(`<button class="btn ghost small" type="button" data-archive-reveal="${esc(x.target)}">${ic('folder-open')}<span>打开位置</span></button>`);
        if (x.serverId) actions.push(`<button class="btn ghost small archive-delete" type="button" data-archive-remove="${esc(x.id)}" title="删除归档文件">${ic('trash')}<span>删除</span></button>`);
      }
      if (st === 'error' || (st === 'ok' && x.ingested === false)) actions.push(`<button class="btn ghost small" type="button" data-archive-retry="${esc(x.source || '')}">${ic('retry')}<span>重试</span></button>`);
      return `<div class="archive-item ${st}" data-aid="${esc(x.id)}"><span class="ap-thumb ${frame ? '' : 'ph'}">${frame || ic(x.kind === 'audio' ? 'music' : 'film')}</span><div class="ap-main"><div class="ap-name">${esc(x.name || '')}</div><div class="ap-detail" title="${esc(detail)}">${esc(detail)}</div></div><span class="ap-state ${st}">${esc(statusText)}</span><span class="ap-actions">${actions.join('')}</span></div>`;
    }).join('');
    const panel = $('#archivePanel'); if (panel) panel.classList.remove('hidden');
  }

  function findArchiveItem(id) { return (S.archiveItems || []).find((x) => x.id === id) || null; }

  async function removeArchivedItem(item, action) {
    if (!item || !item.serverId || item.state !== 'ok' || item.removing) return false;
    item.removing = true; paintArchivePanel();
    try {
      const r = await api('/api/archive/remove', { method: 'POST', body: { id: item.serverId, action } });
      const out = r.result || {};
      Object.assign(item, { state: 'removed', removing: false, removedAction: action, restoredPath: out.restoredPath || null, removedTarget: out.target || item.target });
      paintArchivePanel();
      if (action === 'trash') toast(`已移入系统回收站：${item.name}`, 'success', 3600);
      else toast(`已放回原本的位置：${out.restoredPath || item.source}`, 'success', 4600);
      try { await refreshLibrary(); } catch (e) { /* ignore */ }
      try { await loadRoots(); } catch (e) { /* ignore */ }
      return true;
    } catch (e) { item.removing = false; paintArchivePanel(); throw e; }
  }

  function openArchiveRemoveDialog(item) {
    if (!item || item.removing) return;
    const restoreDesc = item.copied ? '归档时是复制模式，原位置通常仍有原文件；如遇同名文件不会覆盖，会提示失败。' : '把归档文件移回拖入前所在的文件夹，并恢复原文件名。';
    const html = `<p>要如何处理归档文件「<b>${esc(item.name)}</b>」？</p>
      <div class="archive-remove-options">
        <div class="archive-remove-option"><b>${ic('back')} 放回原本的位置</b><span>${restoreDesc}</span></div>
        <div class="archive-remove-option danger"><b>${ic('trash')} 移到回收站</b><span>从归档文件夹删除，可在系统回收站中恢复。</span></div>
      </div>
      <div class="note" style="margin-top:10px">只处理这次归档生成的文件；不修改文件内容。归档产生的空文件夹会被清理。</div>`;
    openModal({ title: '删除归档文件', iconName: 'trash', html, buttons: [
      { label: '取消', class: 'ghost', onClick: () => true },
      { label: '放回原位置', class: 'ghost', id: 'btnArchiveRestore', onClick: async () => { await removeArchivedItem(item, 'restore'); return true; } },
      { label: '移到回收站', class: 'danger', id: 'btnArchiveTrash', onClick: async () => { await removeArchivedItem(item, 'trash'); return true; } },
    ] });
  }

  async function archiveFiles(paths) {
    const list0 = (paths || []).filter(Boolean);
    if (!list0.length) { toast('没有可归档的文件', 'warn', 2600); return; }
    if (!S.archiveQueueRunning) { S.archiveItems = []; }
    S.queue.push(...list0); S.lastDrop = list0.slice();
    if (S.archiveQueueRunning) { toast(`已加入队列，共 ${S.queue.length} 个待处理文件`, 'info', 2200); return; }
    S.archiveQueueRunning = true; S.archiving = true;
    try {
      while (S.queue.length) {
        const src = S.queue.shift();
        const x = { id: 'a' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6), serverId: null, name: archiveNameOfPath(src), source: src, kind: archiveKind(src), state: 'pending' };
        S.archiveItems.push(x); paintArchivePanel();
        x.state = 'running'; x.phase = 'archive'; paintArchivePanel();
        try {
          const r = await api('/api/archive/files', { method: 'POST', body: { files: [src], ingest: true } });
          const res = (r.results && r.results[0]) || { ok: false, error: '服务未返回结果' };
          x.serverId = res.id || null;
          for (const k of ['folder', 'target', 'moved', 'copied', 'ingested', 'ingestError', 'error', 'frame', 'media', 'size', 'kind']) if (res[k] !== undefined) x[k] = res[k];
          x.state = res.ok ? 'ok' : 'error';
        } catch (e) { x.state = 'error'; x.error = e.message || String(e); }
        paintArchivePanel();
        if (x.state === 'ok' && x.media) { try { S._originalsEpoch += 1; await refreshLibrary(); } catch (e) { /* keep status */ } }
      }
    } finally { S.archiveQueueRunning = false; S.archiving = false; }
    const results = S.archiveItems || [];
    const okN = results.filter((x) => x.state === 'ok' && x.ingested !== false).length;
    const failN = results.filter((x) => x.state === 'error' || (x.state === 'ok' && x.ingested === false)).length;
    if (okN) toast(`已归档并解析 ${okN} 个媒体${failN ? `，${failN} 个需要处理` : ''}`, failN ? 'warn' : 'success', 4400);
    if (failN) toast(`有 ${failN} 个文件未完成，可在面板中查看原因并重试`, 'error', 5000);
  }
  function filesFromDropEvent(e) {
    const dt = e.dataTransfer; if (!dt) return [];
    const out = [];
    try {
      const items = dt.items ? Array.from(dt.items) : [];
      for (const it of items) {
        if (it.kind !== 'file') continue;
        const f = it.getAsFile && it.getAsFile(); if (!f) continue;
        const d = desktop(); let p = '';
        try { p = d && d.getPathForFile ? d.getPathForFile(f) : (f.path || ''); } catch (err) { p = f.path || ''; }
        if (p) out.push(p);
      }
    } catch (err) { /* fall through */ }
    if (!out.length && dt.files) for (const f of Array.from(dt.files)) { const d = desktop(); let p = ''; try { p = d && d.getPathForFile ? d.getPathForFile(f) : (f.path || ''); } catch (err) { p = f.path || ''; } if (p) out.push(p); }
    return out;
  }
  function hasFileDrag(e) { const dt = e.dataTransfer; if (!dt) return false; try { return Array.from(dt.types || []).includes('Files'); } catch (err) { return false; } }
  function bindDragAndDrop() {
    const overlay = $('#dropOverlay');
    let dragDepth = 0;
    const show = () => { dragDepth += 1; if (overlay) { overlay.classList.remove('hidden'); overlay.setAttribute('aria-hidden', 'false'); } };
    const hide = () => { dragDepth = 0; if (overlay) { overlay.classList.add('hidden'); overlay.setAttribute('aria-hidden', 'true'); } };
    window.addEventListener('dragenter', (e) => { if (!hasFileDrag(e)) return; e.preventDefault(); show(); });
    window.addEventListener('dragover', (e) => { if (!hasFileDrag(e)) return; e.preventDefault(); try { e.dataTransfer.dropEffect = 'copy'; } catch (err) { /* ignore */ } });
    window.addEventListener('dragleave', (e) => { if (!hasFileDrag(e)) return; if (e.clientX === 0 && e.clientY === 0 || --dragDepth <= 0) hide(); });
    window.addEventListener('drop', (e) => {
      if (!hasFileDrag(e)) return;
      e.preventDefault(); hide();
      const files = filesFromDropEvent(e);
      if (!files.length) { toast('没有读取到文件路径：请直接把文件拖入窗口，或使用「选择文件」按钮', 'error', 4200); return; }
      archiveFiles(files);
    });
    window.addEventListener('dragend', hide);
    document.addEventListener('dragover', (e) => { if (hasFileDrag(e)) e.preventDefault(); });
  }
  /** 图片加载失败统一兜底：CSP 禁止内联 onerror，用捕获阶段的 error 事件处理 */
  function bindImageFallbacks() {
    document.addEventListener('error', (e) => {
      const t = e.target;
      if (!t || !t.tagName || t.tagName !== 'IMG') return;
      if (t.classList) t.classList.add('img-error');
      const cover = t.closest && t.closest('.result-cover');
      if (cover) { const fb = cover.querySelector && cover.querySelector('.rc-fallback'); if (fb && fb.classList) fb.classList.remove('hidden'); }
    }, true);
  }
  async function pickArchiveFiles() {
    const d = desktop();
    if (!d || !d.pickFile) { toast('请直接把文件拖入窗口，或使用桌面版的「选择文件」功能', 'info', 3200); return; }
    try { const files = await d.pickFile(); if (files && files.length) await archiveFiles(files); } catch (e) { toast('选择文件失败：' + e.message, 'error', 3800); }
  }

  // ---------------------------------------------------------------------
  // 健康状态 / 根目录
  // ---------------------------------------------------------------------
  async function loadHealth() {
    try { S.health = await api('/api/health'); if (!S.outputDir && S.health.defaultOutputDir) S.outputDir = S.health.defaultOutputDir; } catch (e) { S.health = null; }
    renderEngine();
  }
  function renderEngine() {
    const dot = $('#engineDot'); const txt = $('#engineText'); if (!dot || !txt) return;
    if (!S.health) { dot.className = 'dot'; txt.textContent = '本地服务未连接'; return; }
    // 引擎徽标显示解析能力；名称统一使用 MeowParse
    const st = S.health.ffmpeg || {};
    if (st.ffprobe) { dot.className = 'dot ok'; txt.textContent = 'ffprobe · 完整解析'; }
    else if (st.ffmpeg) { dot.className = 'dot warn'; txt.textContent = '内置解析 · ffmpeg 就绪'; }
    else { dot.className = 'dot warn'; txt.textContent = '内置解析 · 无 ffmpeg'; }
  }

  // ---------------------------------------------------------------------
  // 链接解析（yt-dlp）：状态徽标 / 探测 / 下载任务
  // ---------------------------------------------------------------------
  async function loadLinkStatus() {
    try {
      const r = await api('/api/links/status');
      // 后端状态接口把可用性字段直接展开在顶层，并附带当前任务列表；tasks 可能不存在（旧后端），保持数组
      r.tasks = Array.isArray(r.tasks) ? r.tasks : [];
      S.links.status = r;
      S.links.tasks = r.tasks;
      const b = $('#linkBadge'); if (b) b.classList.toggle('hidden', !r.available);
      const hint = $('#linkEngineHint'); if (hint) hint.textContent = r.available ? `yt-dlp ${r.version} 已就绪` : '未检测到 yt-dlp';
    } catch (e) { S.links.status = { available: false }; }
    return S.links.status;
  }

  // ---------------------------------------------------------------------
  // 解析结果列表：持久化在服务端；解析成功后自动展示封面 / 开头画面
  // ---------------------------------------------------------------------
  function normalizeResult(r) {
    if (!r || !r.id) return null;
    const info = r.info || null;
    return {
      id: r.id, url: r.url || (info && info.url) || '', createdAt: r.createdAt || Date.now(), status: r.status || (info ? 'ok' : 'error'),
      error: r.error || null, errorCode: r.errorCode || null, info, audit: r.audit || null,
      thumbnailUrl: r.thumbnailUrl || (info && info.thumbnail ? `/api/links/thumb?url=${encodeURIComponent(info.thumbnail)}` : null),
      localThumbUrl: r.localThumbUrl || null,
    };
  }
  async function refreshLinkResults() {
    try {
      const r = await api('/api/links/results');
      S.results = (r.results || []).map(normalizeResult).filter(Boolean);
    } catch (e) { /* 旧后端或读取失败：保留当前列表 */ }
    renderLinkResults();
    return S.results;
  }
  function fmtResultCount(n) { if (!n || !isFinite(n)) return ''; return n >= 10000 ? `${(n / 10000).toFixed(1)} 万` : String(n); }
  function resultCoverHtml(r, cls) {
    const info = r.info || {}; const isAudio = info.isAudioOnly;
    const thumb = r.localThumbUrl || r.thumbnailUrl || '';
    if (!thumb) return `<div class="${cls || 'result-cover'} rc-fallback">${ic(isAudio ? 'music' : 'film')}</div>`;
    return `<div class="${cls || 'result-cover'}"><img src="${esc(thumb)}" alt="" loading="lazy" data-fallback="${isAudio ? 'music' : 'film'}"><div class="rc-fallback hidden">${ic(isAudio ? 'music' : 'film')}</div></div>`;
  }
  function resultMetaList(info) {
    if (!info) return [];
    return [
      info.site ? { k: '站点', v: info.site } : null,
      info.uploader ? { k: '作者', v: info.uploader } : null,
      info.isImagePost ? { k: info.hasLive ? '实况图文' : '图文', v: `共 ${info.imageCount || (info.images || []).length} 张${info.hasLive ? ' · 实况 ' + (info.liveCount || (info.images || []).filter((x) => x.live).length) + ' 个' : ''}` } : null,
      info.duration ? { k: '时长', v: fmtClock(info.duration) } : null,
      info.resolution ? { k: '分辨率', v: info.resolution } : null,
      info.fps ? { k: '帧率', v: `${Math.round(info.fps)} fps` } : null,
      info.viewCount ? { k: '播放', v: `${fmtResultCount(info.viewCount)} 次` } : null,
    ].filter(Boolean);
  }
  const AUDIT_STATUS = { done: '已通过', running: '进行中', failed: '未通过', pending: '待执行', skipped: '已跳过' };
  function auditHtml(audit) {
    if (!audit || !audit.stages) return '';
    const stageHtml = audit.stages.map((s) => `<div class="audit-stage ${esc(s.status)}"><i class="audit-dot"></i><span>${esc(s.label)}</span><em>${esc(AUDIT_STATUS[s.status] || s.status)}</em></div>${s.detail ? `<div class="audit-detail">${esc(s.detail)}</div>` : ''}`).join('');
    const engine = audit.engine === 'site-extractor' ? '站点解析器' : (audit.engine || '站点解析器');
    return `<div class="audit-box"><div class="audit-head">${ic('check')}<span>校验过程 · ${esc(engine)}</span></div>${stageHtml}</div>`;
  }
  function resultCardHtml(r) {
    const failed = r.status !== 'ok' || !r.info;
    if (failed) {
      return `<article class="result-card failed${S.activeResultId === r.id ? ' active' : ''}" data-result-id="${esc(r.id)}" tabindex="0">
        <div class="result-card-head"><span class="result-site">解析失败</span><span class="result-state error">未通过</span></div>
        <div class="result-error">${esc(r.error || '解析失败')}</div>
        <div class="result-url mono">${esc(r.url)}</div>
        ${auditHtml(r.audit)}
        <div class="result-actions"><button class="btn ghost small" type="button" data-result-action="retry" data-result-id="${esc(r.id)}">${ic('retry')}<span>重试</span></button><button class="btn ghost small" type="button" data-result-action="remove" data-result-id="${esc(r.id)}">移除</button></div>
      </article>`;
    }
    const info = r.info; const isAudio = info.isAudioOnly;
    const metas = resultMetaList(info).map((m) => `<span class="rm"><i>${esc(m.k)}</i>${esc(m.v)}</span>`).join('');
    const desc = String(info.description || '').replace(/\s+/g, ' ').trim();
    return `<article class="result-card${S.activeResultId === r.id ? ' active' : ''}" data-result-id="${esc(r.id)}" tabindex="0">
      <div class="result-cover-wrap">${resultCoverHtml(r)}<span class="result-kind">${isAudio ? '音频' : '视频'}</span>${info.duration ? `<span class="result-duration">${fmtClock(info.duration)}</span>` : ''}<span class="result-thumb-tag">${ic('image')}<span>封面 / 开头画面</span></span></div>
      <div class="result-body">
        <div class="result-card-head"><span class="result-site">${esc(info.site || '解析成功')}</span><span class="result-state ok">${ic('check')}已验证</span></div>
        <div class="result-title" title="${esc(info.title || '')}">${esc(info.title || '未命名')}</div>
        <div class="result-metas">${metas || '<span class="rm-empty">站点未返回更多规格</span>'}</div>
        <div class="result-desc${desc ? '' : ' empty'}" title="${esc(desc)}">${desc ? esc(desc) : '站点未返回简介'}</div>
        <div class="result-url mono" title="${esc(r.url)}">${esc(r.url)}</div>
        ${S._resultDetailId === r.id ? resultDetailHtml(r, r.id) : ''}
        <div class="result-actions">
          <button class="btn primary small" type="button" data-result-action="download" data-result-id="${esc(r.id)}" title="按默认清晰度 / 音质下载">${ic('download')}<span>加入下载队列</span></button>
          <button class="btn ghost small" type="button" data-result-action="detail" data-result-id="${esc(r.id)}">${ic('info')}<span>${S._resultDetailId === r.id ? '收起详情' : '详情 / 直链'}</span></button>
          <button class="btn ghost small" type="button" data-result-action="copy-title" data-result-id="${esc(r.id)}" title="复制标题">${ic('copy')}<span>标题</span></button>
          <button class="btn ghost small" type="button" data-result-action="copy-url" data-result-id="${esc(r.id)}" title="复制原始链接">${ic('link')}<span>链接</span></button>
          <button class="btn ghost small" type="button" data-result-action="archive" data-result-id="${esc(r.id)}" title="用默认格式下载并归档">${ic('archive')}<span>归档</span></button>
          <button class="icon-btn result-remove" type="button" data-result-action="remove" data-result-id="${esc(r.id)}" title="移除解析结果">${ic('x')}</button>
        </div>
        ${S._resultDetailId === r.id ? '' : auditHtml(r.audit)}
      </div>
    </article>`;
  }
  function resultDetailHtml(r, uid) {
    const info = r.info || {};
    const rows = [
      ['标题', info.title], ['作者 / UP 主', info.uploader], ['站点', info.site], ['时长', info.duration ? `${fmtClock(info.duration)}（${fmtDuration(info.duration)}）` : ''],
      ['分辨率', info.resolution || (info.width && info.height ? `${info.width} × ${info.height}` : '')], ['帧率', info.fps ? `${Math.round(info.fps)} fps` : ''],
      ['视频编码', info.videoCodec], ['音频编码', info.audioCodec], ['播放量', info.viewCount ? Number(info.viewCount).toLocaleString() : ''], ['发布日期', info.uploadDate || ''], ['解析时间', fmtDate(r.createdAt)],
    ].filter((x) => x[1] !== undefined && x[1] !== null && x[1] !== '');
    const videoChoices = (info.videoChoices || []).map((c) => `<option value="${esc(c.formatId)}">${esc(c.label)}</option>`).join('');
    const audioChoices = (info.audioChoices || []).map((c) => `<option value="${esc(c.formatId)}">${esc(c.label)}</option>`).join('');
    const direct = info.directUrl || '';
    return `<div class="result-detail" data-result-detail="${esc(r.id)}">
      <div class="rd-grid">${rows.map(([k, v]) => `<div class="rd-item"><span>${esc(k)}</span><b>${esc(String(v))}</b></div>`).join('')}</div>
      <div class="rd-desc"><span>简介</span><p>${esc(info.description || '站点未返回简介')}</p></div>
      <div class="rd-direct"><span>直链</span><div class="rd-direct-val mono" title="${esc(direct)}">${direct ? esc(direct) : '站点未返回音视频合一的直链（可在下方格式或下载队列中获取）'}</div>${direct ? `<button class="btn ghost small" type="button" data-result-action="copy-direct" data-result-id="${esc(r.id)}">${ic('copy')}<span>复制直链</span></button>` : ''}</div>
      ${videoChoices || audioChoices ? `<div class="rd-formats"><label><span>视频清晰度</span><select id="resultVideoFormat-${esc(uid || r.id)}" class="select" data-result-video="${esc(r.id)}">${videoChoices || '<option value="">—</option>'}</select></label><label><span>音频音质</span><select id="resultAudioFormat-${esc(uid || r.id)}" class="select" data-result-audio="${esc(r.id)}">${audioChoices || '<option value="">—</option>'}</select></label></div>` : ''}
    </div>`;
  }
  /** 当前聚焦的解析结果 / 历史卡片；当前页始终是解析工作台，没有内置浏览器。 */
  function featuredResult() {
    const list = S.results || [];
    return list.find((x) => x.id === S.activeResultId) || list[0] || null;
  }
  function resultActionsHtml(r, compact) {
    if (r.status !== 'ok' || !r.info) return `<button class="btn ghost small" type="button" data-result-action="retry" data-result-id="${esc(r.id)}">${ic('retry')}<span>重试解析</span></button><button class="btn ghost small" type="button" data-result-action="remove" data-result-id="${esc(r.id)}">移除</button>`;
    if (r.info.isImagePost) {
      const n = r.info.imageCount || (r.info.images || []).length;
      return `<button class="btn primary small" type="button" data-result-action="save" data-result-id="${esc(r.id)}" title="选择保存为原始图片或视频格式">${ic('download')}<span>保存作品</span></button><button class="btn soft small" type="button" data-result-action="gallery" data-result-id="${esc(r.id)}">${ic('image')}<span>查看图集（${n}）</span></button><button class="btn ghost small" type="button" data-result-action="export-image" data-result-id="${esc(r.id)}" title="把已保存的图片或视频另存副本到本地文件夹">${ic('download')}<span>导出到本地</span></button><button class="btn ghost small" type="button" data-result-action="extract-cover" data-result-id="${esc(r.id)}" title="提取封面图片并保存到本地">${ic('image')}<span>提取封面</span></button><button class="btn ghost small" type="button" data-result-action="extract-caption" data-result-id="${esc(r.id)}" title="复制作品完整文案">${ic('copy')}<span>提取文案</span></button><button class="btn ghost small" type="button" data-result-action="copy-title" data-result-id="${esc(r.id)}">${ic('copy')}<span>标题</span></button><button class="btn ghost small" type="button" data-result-action="copy-url" data-result-id="${esc(r.id)}">${ic('link')}<span>链接</span></button>`;
    }
    return `<button class="btn primary small" type="button" data-result-action="download" data-result-id="${esc(r.id)}" title="按所选清晰度下载到本地媒体库">${ic('download')}<span>加入下载队列</span></button><button class="btn soft small" type="button" data-result-action="cut" data-result-id="${esc(r.id)}" title="下载源文件后自由裁剪画面与时长">${ic('scissors')}<span>自由裁剪</span></button><button class="btn ghost small" type="button" data-result-action="export-file" data-result-id="${esc(r.id)}" title="把已下载的视频/音频另存副本到本地文件夹">${ic('download')}<span>导出到本地</span></button><button class="btn ghost small" type="button" data-result-action="extract-cover" data-result-id="${esc(r.id)}" title="提取封面图片并保存到本地">${ic('image')}<span>提取封面</span></button><button class="btn ghost small" type="button" data-result-action="extract-caption" data-result-id="${esc(r.id)}" title="复制作品完整文案">${ic('copy')}<span>提取文案</span></button><button class="btn ghost small" type="button" data-result-action="copy-title" data-result-id="${esc(r.id)}">${ic('copy')}<span>标题</span></button><button class="btn ghost small" type="button" data-result-action="copy-url" data-result-id="${esc(r.id)}">${ic('link')}<span>链接</span></button>${compact ? '' : `<button class="btn ghost small" type="button" data-result-action="archive" data-result-id="${esc(r.id)}">${ic('archive')}<span>下载并归档</span></button>`}`;
  }
  function imageGalleryHtml(r) {
    const imgs = (r && r.info && r.info.images) || [];
    if (!imgs.length) return '';
    const shown = imgs.slice(0, 8);
    return `<div class="image-gallery" aria-label="图集">${shown.map((im, i) => `<button type="button" class="gallery-thumb" data-result-action="gallery" data-result-id="${esc(r.id)}" data-image-index="${i}" title="查看第 ${i + 1} 张"><img src="${esc(i === 0 && r.localThumbUrl ? r.localThumbUrl : '/api/links/thumb?url=' + encodeURIComponent(im.url))}" alt="第 ${i + 1} 张" loading="lazy"></button>`).join('')}${imgs.length > shown.length ? `<span class="gallery-more">+${imgs.length - shown.length}</span>` : ''}<span class="gallery-count">共 ${imgs.length} 张 · 可保存为图片或视频</span></div>`;
  }
  function featureMetaHtml(info) {
    return resultMetaList(info).map((m) => `<span class="rm"><i>${esc(m.k)}</i>${esc(m.v)}</span>`).join('');
  }
  /** Parse workspace: featured result (metadata + cover/first frame) and history grid. */
  function renderLinkResults() {
    const feature = $('#parseFeature'); const grid = $('#parseHistoryGrid'); const empty = $('#parseEmpty'); const count = $('#countParsed');
    const results = S.results || []; const focus = featuredResult();
    if (count) count.textContent = String(results.filter((r) => r.status === 'ok').length);
    if (feature) {
      if (!focus) { feature.className = 'feature hidden'; feature.innerHTML = ''; }
      else if (focus.status !== 'ok' || !focus.info) {
        feature.className = 'feature failed';
        feature.innerHTML = `<div class="feature-main"><div class="feature-kicker"><span class="result-site">本次解析未完成</span><span class="badge" style="background:var(--danger-soft);color:var(--danger)">失败</span></div><h2 style="color:var(--danger)">${esc(focus.error || '解析失败，请重试')}</h2><p class="feature-author">错误代码：${esc(focus.errorCode || 'PROBE_FAILED')}</p><div class="feature-url-row"><span title="${esc(focus.url)}">${esc(focus.url)}</span><button type="button" data-result-action="copy-url" data-result-id="${esc(focus.id)}">${ic('copy')}复制链接</button></div><div class="result-actions">${resultActionsHtml(focus)}</div>${auditHtml(focus.audit)}${focus.errorCode === 'DOUYIN_SESSION_FAILED' ? '<p class="feature-author"><button type="button" class="text-btn" data-result-action="retry" data-result-id="' + esc(focus.id) + '">重新获取游客会话</button> · 检查网络后重试；不需要导入 Cookie。</p>' : ''}</div>`;
      } else {
        const info = focus.info; const isAudio = Boolean(info.isAudioOnly); const isImagePost = Boolean(info.isImagePost); const imageCount = (info.images || []).length || info.imageCount || 0; const thumb = focus.localThumbUrl || focus.thumbnailUrl || '';
        const mediaIcon = isImagePost ? 'image' : isAudio ? 'music' : 'film';
        const firstFrame = info.directUrl && !isAudio && !isImagePost && !thumb ? `<div class="placeholder">${ic('film')}<span>站点未返回封面</span></div>` : `<div class="placeholder">${ic(mediaIcon)}<span>${isImagePost ? '图文作品' : isAudio ? '音频作品' : '封面 / 开头画面'}</span></div>`;
        const media = thumb ? `<img src="${esc(thumb)}" alt="${esc(isImagePost ? '图集封面' : isAudio ? '作品封面' : '开头画面')}" data-fallback="${mediaIcon}"><div class="placeholder hidden" style="position:absolute;inset:0">${ic(mediaIcon)}<span>封面未能加载</span></div>` : firstFrame;
        const canPreview = Boolean(info.previewUrl || info.directUrl) && focus.status === 'ok' && !isImagePost;
        const desc = String(info.description || '').replace(/\s+/g, ' ').trim();
        feature.className = 'feature';
        feature.innerHTML = `<div class="feature-media" id="featureMedia">${media}<span class="fm-badge">${ic('image')}${isImagePost ? '图文作品' : (focus.localThumbUrl || info.sourceEngine === 'douyin-web-detail' ? '封面已缓存' : '封面 / 开场画面')}</span>${info.duration ? `<span class="fm-duration">${fmtClock(info.duration)}</span>` : (isImagePost ? `<span class="fm-duration">${imageCount} 张</span>` : '')}${canPreview ? `<div class="feature-media-actions"><button type="button" class="btn soft small" data-result-action="preview" data-result-id="${esc(focus.id)}">${ic('play')}预览${focus._previewing ? '中…' : ''}</button></div>` : ''}</div>
          <div class="feature-main"><div class="feature-kicker"><span>${esc(info.site || '解析结果')}</span><span class="badge-ok">${ic('check')}${focus.audit && focus.audit.status === 'verified' ? '解析已验证' : '解析成功'}</span><span>${esc(fmtDate(focus.createdAt))}</span>${info.sourceEngine === 'douyin-web-detail' ? '<span>内置签名引擎</span>' : ''}${isImagePost ? '<span>图文作品</span>' : ''}</div><h2>${esc(info.title || '未命名')}</h2><p class="feature-author">${esc(info.uploader || '作者未返回')}</p><div class="feature-meta">${featureMetaHtml(info)}</div>${desc ? `<p class="feature-desc">${esc(desc)}</p>` : '<p class="feature-desc" style="color:var(--muted)">站点未返回简介</p>'}${isImagePost ? imageGalleryHtml(focus) : ''}<div class="feature-url-row"><span title="${esc(focus.url)}">${esc(focus.url)}</span><button type="button" data-result-action="copy-url" data-result-id="${esc(focus.id)}">${ic('copy')}复制链接</button></div><div class="result-actions">${resultActionsHtml(focus)}</div>${auditHtml(focus.audit)}</div>`;
      }
    }
    if (grid) grid.innerHTML = results.map((r) => {
      const failed = r.status !== 'ok' || !r.info; const info = r.info || {};
      return `<article class="history-card${failed ? ' failed' : ''}${focus && focus.id === r.id ? ' active' : ''}" data-result-id="${esc(r.id)}" tabindex="0" role="button" title="${esc(failed ? r.error : info.title || '')}">
        ${failed ? `<div class="history-cover"><span class="hc-fallback">${ic('alert')}</span></div>` : `<div class="history-cover">${r.localThumbUrl || r.thumbnailUrl ? `<img src="${esc(r.localThumbUrl || r.thumbnailUrl)}" alt="" loading="lazy">` : `<span class="hc-fallback">${ic(info.isImagePost ? 'image' : info.isAudioOnly ? 'music' : 'film')}</span>`}<span class="history-type">${info.isImagePost ? '图文' : info.isAudioOnly ? '音频' : '视频'}</span>${info.duration ? `<span class="history-time">${fmtClock(info.duration)}</span>` : (info.isImagePost ? `<span class="history-time">${info.imageCount || (info.images || []).length} 张</span>` : '')}</div>`}
        <div class="history-body"><div class="history-site">${failed ? '解析失败 · ' + esc(r.errorCode || '') : esc(info.site || '解析结果')}${info.sourceEngine === 'douyin-web-detail' ? ' · 签名解析' : ''}</div><div class="history-title">${esc(failed ? (r.error || '解析失败') : (info.title || '未命名'))}</div><div class="history-meta">${failed ? esc(fmtDate(r.createdAt)) : esc([info.uploader, info.resolution, fmtDate(r.createdAt)].filter(Boolean).join(' · '))}</div></div>
        <div class="history-actions">${failed ? `<button type="button" class="btn ghost" data-result-action="retry" data-result-id="${esc(r.id)}">${ic('retry')}重试</button>` : (info.isImagePost ? `<button type="button" class="btn soft" data-result-action="save" data-result-id="${esc(r.id)}">${ic('download')}保存</button><button type="button" class="btn ghost" data-result-action="gallery" data-result-id="${esc(r.id)}">${ic('image')}图集</button>` : `<button type="button" class="btn soft" data-result-action="download" data-result-id="${esc(r.id)}">${ic('download')}下载</button><button type="button" class="btn ghost" data-result-action="cut" data-result-id="${esc(r.id)}">${ic('scissors')}裁剪</button>`)}<button class="icon-btn" type="button" data-result-action="remove" data-result-id="${esc(r.id)}" title="移除记录">${ic('x')}</button></div>
      </article>`;
    }).join('');
    if (empty) empty.classList.toggle('hidden', results.length > 0);
    if (grid) grid.classList.toggle('hidden', !results.length);
    if (S.editor && focus && S.editor.resultId === focus.id && document.getElementById('cutEditor')) void 0;
  }  function renderResultDetail(r) {
    const cards = typeof document.querySelectorAll === 'function' ? Array.from(document.querySelectorAll('.result-card')) : [];
    const card = cards.find((c) => c.dataset && c.dataset.resultId === r.id) || null;
    if (!card) return;
    const holder = document.createElement ? document.createElement('div') : null;
    const existing = card.querySelector ? card.querySelector('.result-detail') : null;
    if (existing && existing.remove) existing.remove();
    if (!holder) return;
    holder.innerHTML = resultDetailHtml(r, 'inline-' + r.id);
    const first = holder.firstElementChild;
    if (!first) return;
    const actions = card.querySelector ? card.querySelector('.result-actions') : null;
    const audit = card.querySelector ? card.querySelector('.audit-box') : null;
    const body = card.querySelector ? card.querySelector('.result-body') : null;
    if (body) body.insertBefore(first, actions || null);
    if (audit && S._resultDetailId === r.id && audit.remove) audit.remove();
    const detailBtn = actions && actions.querySelector ? actions.querySelector('[data-result-action="detail"]') : null;
    if (detailBtn) detailBtn.innerHTML = `${ic('info')}<span>${S._resultDetailId === r.id ? '收起详情' : '详情 / 直链'}</span>`;
    fillResultFormats(r);
  }
  function fillResultFormats(r) {
    if (!r || !r.info) return;
    const sels = typeof document.querySelectorAll === 'function' ? Array.from(document.querySelectorAll('select[data-result-video]')) : [];
    for (const v of sels) if (v.dataset && v.dataset.resultVideo === r.id && r.info.videoChoices && r.info.videoChoices.length) v.value = r.info.defaultFormat || r.info.videoChoices[0].formatId;
    const asels = typeof document.querySelectorAll === 'function' ? Array.from(document.querySelectorAll('select[data-result-audio]')) : [];
    for (const a of asels) if (a.dataset && a.dataset.resultAudio === r.id && r.info.audioChoices && r.info.audioChoices.length) a.value = r.info.defaultAudioFormat || r.info.audioChoices[0].formatId;
  }
  function selectedResultFormat(r, mode) {
    const info = r && r.info; if (!info) return '';
    let sel = null;
    if (typeof document.querySelector === 'function') {
      // 结果卡片内联详情与右侧抽屉的格式选择器都生效
      sel = document.querySelector(`.result-detail[data-result-detail="${r.id}"] select[data-result-${mode === 'audio' ? 'audio' : 'video'}]`);
      if (!sel) sel = document.getElementById(mode === 'audio' ? 'drawerAudioFormat' : 'drawerVideoFormat');
    }
    const choices = mode === 'audio' ? (info.audioChoices || []) : (info.videoChoices || []);
    const value = sel && sel.value;
    return (value && choices.some((c) => c.formatId === value)) ? value : (mode === 'audio' ? info.defaultAudioFormat : info.defaultFormat);
  }
  async function copyResultText(text, label) {
    if (!text) { toast('没有可复制的内容', 'warn', 2400); return false; }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(String(text)); toast(`已复制${label}`, 'success', 2000); return true; }
    } catch (e) { /* fallback */ }
    try {
      const ta = document.createElement('textarea'); ta.value = String(text); ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove();
      toast(ok ? `已复制${label}` : '复制失败，请手动复制', ok ? 'success' : 'error', 2200); return ok;
    } catch (e) { toast('复制失败，请手动复制', 'error', 2400); return false; }
  }
  async function queueResultDownload(r, opts = {}) {
    if (!r || !r.info) return null;
    const info = r.info; const isImagePost = Boolean(info.isImagePost);
    const mode = opts.mode || (isImagePost ? 'images' : info.isAudioOnly ? 'audio' : 'video');
    const format = opts.format || (isImagePost ? (mode === 'images' ? 'images' : 'mp4') : selectedResultFormat(r, mode));
    try {
      const body = { resultId: r.id, url: r.url, mode, format };
      if (opts.image) body.image = opts.image;
      if (opts.live) body.live = opts.live;
      if (opts.selectedIndexes) body.selectedIndexes = opts.selectedIndexes;
      if (opts.force) body.force = true;
      if (isImagePost) body.isImagePost = true;
      const res = await api('/api/links/queue', { method: 'POST', body });
      const task = res.task || res;
      if (task && task.id) { S.links.tasks = [task, ...S.links.tasks.filter((x) => x.id !== task.id)]; updateLinkBadge(); ensureLinkPolling(); }
      refreshLinkTasks().catch(() => {});
      return task;
    } catch (e) { throw e; }
  }
  async function onResultAction(action, id, extra) {
    const r = (S.results || []).find((x) => x.id === id); if (!r) return;
    S.activeResultId = id;
    if (action === 'copy-title') { await copyResultText(r.info && r.info.title, '标题'); return; }
    if (action === 'copy-url') { await copyResultText(r.url, '链接'); return; }
    if (action === 'copy-direct') { await copyResultText(r.info && r.info.directUrl, '直链'); return; }
    if (action === 'preview') { toggleResultPreview(r); return; }
    if (action === 'gallery') { openImageGallery(r, Number(extra) || 0); return; }
    if (action === 'save') { openImageSaveDialog(r); return; }
    if (action === 'export-file') { await exportResultFile(r); return; }
    if (action === 'export-image') { await exportImagePostFile(r); return; }
    if (action === 'extract-cover') { await extractResultCover(r); return; }
    if (action === 'extract-caption') { await extractResultCaption(r); return; }
    if (action === 'detail') { openResultDetails(r); return; }
    if (action === 'cut') { await openCutWorkbench({ kind: 'result', resultId: r.id }); return; }
    if (action === 'remove') { try { const ok = await confirmDialog('删除解析记录', '删除这条解析记录？只移除记录，不删除已下载、归档或已入库的媒体文件。', '删除记录', true); if (!ok) return; await api('/api/links/results/' + encodeURIComponent(r.id), { method: 'DELETE' }); S.results = S.results.filter((x) => x.id !== r.id); if (S.editor && S.editor.resultId === r.id) closeCutWorkbench(); renderLinkResults(); toast('已移除解析记录', 'info', 1800); } catch (e) { toast('移除失败：' + e.message, 'error', 3600); } return; }
    if (action === 'retry') {
      setParseBusy(r.url, '正在重试解析…');
      try { await probeLinkAndStore(r.url, { replaceId: r.id }); toast('解析成功', 'success', 2000); } catch (e) { /* 失败卡已写入，错误详情仍在主工作台 */ } finally { S.parseBusy = false; setParseBusy('', ''); }
      return;
    }
    if (action === 'download') {
      if (r.info && r.info.isImagePost) { openImageSaveDialog(r); return; }
      try {
        const task = await queueResultDownload(r);
        if (task) toast(`已加入下载队列：${r.info.title || ''}`, 'success', 2600);
        openDrawer('links');
      } catch (e) { toast('加入下载队列失败：' + e.message, 'error', 5000); }
      return;
    }
    if (action === 'archive') {
      if (r.info && r.info.isImagePost) { openImageSaveDialog(r); return; }
      try {
        const task = await queueResultDownload(r);
        if (!task) return;
        toast(`已送入归档流程：下载完成后自动归档到当前归档目录`, 'success', 3200);
        openDrawer('links');
        await runArchiveAfterDownload(task, r);
      } catch (e) { toast('送入归档失败：' + e.message, 'error', 5000); }
      return;
    }
  }
  function openResultDetails(r) {
    S.inspectId = r.id; S._inspectFromLinks = true;
    openDrawer('info', { keepInspect: true });
  }

  /** 选择一个已存在或尚不存在的导出文件夹。桌面版用原生目录选择器；纯浏览器下让用户输入完整路径。 */
  async function chooseExportDir(initial) {
    const d = desktop();
    if (d && d.pickFolder) {
      try { const p = await d.pickFolder(); if (p) return p; } catch (e) { /* fall through to manual input */ }
    }
    const def = initial || S._lastExportDir || (S.archive && S.archive.root) || '';
    return new Promise((resolve) => {
      let settled = false; const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
      const m = openModal({ title: '选择导出文件夹', iconName: 'folder',
        html: '<p>把媒体导出（另存副本）到哪个文件夹？文件夹不存在时会自动创建；已有同名文件不会被覆盖，会自动追加序号。</p><div class="field"><span class="lbl">导出文件夹</span><input type="text" id="exportDirInput" value="' + esc(def) + '" placeholder="例如 D:\\\\Exports" spellcheck="false" autocomplete="off"></div>',
        buttons: [
          { label: '取消', class: 'ghost', onClick: () => { finish(null); return true; } },
          { label: '导出到这里', class: 'primary', onClick: ({ body }) => { const v = (($('#exportDirInput', body) || {}).value || '').trim(); if (!v) { toast('请填写导出文件夹路径', 'warn'); return false; } finish(v); return true; } },
        ],
        onOpen: ({ body }) => { const inp = $('#exportDirInput', body); if (inp) { inp.focus(); inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const v = inp.value.trim(); if (v) { finish(v); m.close(); } } }); } },
      });
      m.backdrop.addEventListener('mousedown', (e) => { if (e.target === m.backdrop) finish(null); });
    });
  }

  /** 打开导出对话框：先选目录（可修改），再调用后端复制文件并提示成功位置。 */
  async function promptExportLocal(opts) {
    const title = opts.title || '导出到本地';
    const defDir = S._lastExportDir || (S.archive && S.archive.root) || '';
    const html = `<p>${esc(opts.describe || '将文件另存一份副本到所选文件夹，原文件保持不变。')}</p><div class="field"><span class="lbl">导出到文件夹</span><div style="display:flex;gap:8px"><input type="text" id="exportLocalDir" value="${esc(defDir)}" spellcheck="false" autocomplete="off" placeholder="例如 D:\\\\Exports"><button class="btn ghost small" type="button" id="btnExportLocalPick" style="flex:none;height:40px">${ic('folder')}选择…</button></div><span class="hint">文件夹不存在会自动创建；已有同名文件不覆盖，自动追加序号。</span></div>`;
    const m = openModal({ title, iconName: 'download', html, buttons: [
      { label: '取消', class: 'ghost', onClick: () => true },
      { label: '导出副本', class: 'primary', id: 'btnExportLocalGo', onClick: async ({ body }) => {
        const dir = String((($('#exportLocalDir', body) || {}).value || '')).trim();
        if (!dir) { toast('请选择或填写导出文件夹', 'warn'); return false; }
        const btn = $('#btnExportLocalGo', body); if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span><span>正在导出…</span>'; }
        try { const r = await opts.run(dir); S._lastExportDir = dir; toast(`已导出到本地：${r.name || r.path || dir}`, 'success', 4800); m.close(); }
        catch (e) { toast('导出失败：' + (e.message || e), 'error', 5600); if (btn) { btn.disabled = false; btn.textContent = '导出副本'; } return false; }
        return true;
      } },
    ], onOpen: ({ body }) => { const pick = $('#btnExportLocalPick', body); if (pick) pick.addEventListener('click', async () => { const p = await chooseExportDir(($('#exportLocalDir', body) || {}).value); if (p) { const inp = $('#exportLocalDir', body); if (inp) inp.value = p; } }); } });
    return m;
  }

  /** 把「解析结果」或「下载任务」导出副本到所选文件夹（文件模式同时提供导出到本地按钮）。 */
  async function exportResultFile(r) {
    if (!r || r.status !== 'ok') { toast('该结果尚不可导出', 'warn'); return; }
    const info = r.info || {};
    if (info.isImagePost) { openImageSaveDialog(r); return; }
    const task = (S.links.tasks || []).find((t) => t.url === r.url && t.status === 'done' && t.filePath) || null;
    if (task) {
      await promptExportLocal({ title: '导出视频到本地', describe: `将已下载的「${task.title || r.info.title}」导出副本到所选文件夹。`, run: (dir) => api('/api/links/tasks/' + encodeURIComponent(task.id) + '/export', { method: 'POST', body: { dir } }) });
    } else {
      // 尚未下载：先加入下载队列，下载并入库后再另存。
      toast('该结果尚未下载到本地，正在加入下载队列；完成后可在任务中导出到本地', 'info', 3600);
      await queueResultDownload(r);
      openDrawer('links');
    }
  }

  /** 导出图片作品（原始图片文件夹或视频格式生成后的 MP4）的副本。 */
  async function exportImagePostFile(r) {
    const info = r && r.info; if (!info || !info.isImagePost) return;
    const done = (S.links.tasks || []).filter((t) => t.url === r.url && t.status === 'done' && (t.mode === 'live' || t.mode === 'images' || (t.mode === 'video' && t.isImagePost)));
    const t = done.find((x) => x.mode === 'live') || done.find((x) => x.mode === 'images') || done.find((x) => x.mode === 'video');
    if (t) { await promptExportLocal({ title: t.mode === 'live' ? '导出实况动图到本地' : t.mode === 'images' ? '导出图片作品到本地' : '导出动态视频到本地', describe: t.mode === 'live' ? `将 ${t.liveCount || ''} 个实况动图与图片文件夹导出副本到所选文件夹。` : t.mode === 'images' ? `将 ${t.imageCount || ''} 张图片文件夹导出副本到所选文件夹。` : '将已生成的动态图文视频导出副本到所选文件夹。', run: (dir) => api('/api/links/tasks/' + encodeURIComponent(t.id) + '/export', { method: 'POST', body: { dir } }) }); }
    else openImageSaveDialog(r);
  }

  async function exportTaskFile(t) {
    if (!t || t.status !== 'done') { toast(t && t.ingesting ? '正在解析入库，请稍候' : '任务尚未完成，无法导出', 'info', 2400); return; }
    const desc = t.mode === 'images' && t.isImagePost ? `将 ${t.imageCount || ''} 张原始图片文件夹导出副本到所选文件夹。` : t.mode === 'live' ? `将 ${t.liveCount || ''} 个实况动图与原始图片文件夹导出副本到所选文件夹。` : `将「${t.fileName || t.title}」导出副本到所选文件夹。`;
    await promptExportLocal({ title: '导出到本地', describe: desc, run: (dir) => api('/api/links/tasks/' + encodeURIComponent(t.id) + '/export', { method: 'POST', body: { dir } }) });
  }

  /** 提取并保存封面图片；默认选择导出文件夹，绝不覆盖已有文件。 */
  async function extractResultCover(r) {
    if (!r || !r.info) return;
    if (!r.info.thumbnail && !r.localThumbUrl) { toast('该解析结果没有可用的封面', 'info', 2600); return; }
    await promptExportLocal({
      title: '提取封面',
      describe: `将「${r.info.title || '作品'}」的封面图片另存到所选文件夹（自动避免同名覆盖）。`,
      run: (dir) => api('/api/links/results/' + encodeURIComponent(r.id) + '/cover', { method: 'POST', body: { dir } }),
    });
  }

  /** 提取完整文案（优先使用站点返回的完整简介/标题），一键复制到剪贴板。 */
  async function extractResultCaption(r) {
    const info = r && r.info; if (!info) return;
    const text = String(info.description || info.title || '').trim();
    if (!text) { toast('该解析结果没有可提取的文案', 'info', 2600); return; }
    await copyResultText(text, `文案（${text.length} 字）`);
  }

  async function trashTask(t) {
    if (!t || t.status === 'running' || t.status === 'queued') { toast('任务尚未结束，请先取消后再删除', 'info', 2600); return; }
    const label = t.fileName || t.title || '任务文件';
    const ok = await confirmDialog('删除任务文件', `将「${esc(label)}」移入系统回收站？<b>可在系统回收站中恢复</b>。如果该文件已进入媒体库，索引也会移除。`, '移入回收站', true);
    if (!ok) return;
    try {
      const r = await api('/api/links/tasks/' + encodeURIComponent(t.id) + '/trash', { method: 'POST', body: {} });
      S.links.tasks = (S.links.tasks || []).filter((x) => x.id !== t.id);
      toast(`已移入回收站：${label}`, 'success', 3400);
      await refreshLibrary().catch(() => {});
      renderLinkTasks(); updateLinkBadge();
    } catch (e) { toast('删除失败：' + (e.message || e), 'error', 5200); }
  }

  async function trashJobOutput(j) {
    if (!j || j.status === 'running' || j.status === 'queued') { toast('任务尚未结束，请先取消后再删除', 'info', 2600); return; }
    const label = (j.output && (j.output.name || j.output.path)) || '任务产物';
    const ok = await confirmDialog('删除任务产物', `将「${esc(baseName(label))}」移入系统回收站？<b>可在系统回收站中恢复</b>，媒体库索引会同步移除。`, '移入回收站', true);
    if (!ok) return;
    try {
      await api('/api/jobs/' + encodeURIComponent(j.id) + '/trash', { method: 'POST', body: {} });
      j.output = null; j._ingested = true;
      toast(`已移入回收站：${baseName(label)}`, 'success', 3200);
      await refreshLibrary().catch(() => {});
      renderLinkTasks(); updateJobBadges();
    } catch (e) { toast('删除失败：' + (e.message || e), 'error', 5200); }
  }

  /** 删除一个媒体库条目对应的磁盘文件到回收站。卡片按钮默认一键删除，其他入口可要求确认。 */
  async function trashMediaItem(item, skipConfirm = false) {
    if (!item) return false;
    const title = item.title || item.fileName || '该媒体';
    if (!skipConfirm) {
      const ok = await confirmDialog('删除本地媒体文件', `将「${esc(title)}」移入系统回收站？<b>可在回收站中恢复</b>。媒体库索引会同步移除，不会影响其他文件。`, '移入回收站', true);
      if (!ok) return false;
    }
    try {
      await api('/api/media/' + encodeURIComponent(item.id) + '/trash', { method: 'POST', body: {} });
      if (S.current && String(S.current.id) === String(item.id)) { try { stopPlaybackMedia(); } catch (e) { /* ignore */ } S.current = null; updateNowPlayingUI(); }
      toast(`已移入回收站：${title}`, 'success', 3200);
      await refreshLibrary(); await loadRoots().catch(() => {});
      return true;
    } catch (e) { toast('删除失败：' + (e.message || e), 'error', 5600); return false; }
  }
  /** 当前媒体列表（全部/视频/音频/收藏/最近播放）一键移入系统回收站。 */
  async function deleteCurrentViewItems() {
    const items = (S.items || []).slice();
    const ids = [...new Set(items.map((x) => Number(x && x.id)).filter((n) => Number.isInteger(n) && n > 0))];
    if (!ids.length) { toast('当前列表没有可删除的媒体', 'info', 2400); return; }
    const btn = $('#btnViewDelete'); if (btn) btn.disabled = true;
    try {
      const r = await api('/api/media/trash-batch', { method: 'POST', body: { ids } });
      if (S.current && ids.includes(Number(S.current.id))) { try { stopPlaybackMedia(); } catch (e) { /* ignore */ } S.current = null; updateNowPlayingUI(); }
      const removed = Number(r.removed) || 0; const failed = Array.isArray(r.failed) ? r.failed : [];
      toast(failed.length ? `已移入系统回收站 ${removed} 项；${failed.length} 项失败：${failed[0].error || ''}` : `已将 ${removed} 项媒体移入系统回收站（可恢复）`, failed.length ? 'warn' : 'success', failed.length ? 6000 : 3600);
      await refreshLibrary(); await loadRoots().catch(() => {});
    } catch (e) { toast('批量删除失败：' + (e.message || e), 'error', 5600); }
    finally { const b = $('#btnViewDelete'); if (b) b.disabled = !(S.items || []).length; }
  }
  function openImageGallery(r, index = 0) {
    const imgs = (r && r.info && r.info.images) || []; if (!imgs.length) { toast('没有可显示的图片', 'warn', 2200); return; }
    let cur = clamp(Number(index) || 0, 0, imgs.length - 1);
    const srcFor = (i) => (i === 0 && r.localThumbUrl) ? r.localThumbUrl : '/api/links/thumb?url=' + encodeURIComponent(imgs[i].url);
    const html = `<div class="gallery-modal"><div class="gallery-stage"><button type="button" class="btn ghost small gallery-nav" data-gallery-nav="prev" title="上一张">‹</button><img id="galleryBig" src="${esc(srcFor(cur))}" alt="图集第 ${cur + 1} 张"><button type="button" class="btn ghost small gallery-nav" data-gallery-nav="next" title="下一张">›</button></div><div class="gallery-caption"><b id="galleryCounter">第 ${cur + 1} / ${imgs.length} 张</b><button type="button" class="btn soft small" id="gallerySaveOne">${ic('download')}保存当前图</button><span>${esc(r.info.title || '')}</span></div><div class="gallery-thumbs">${imgs.map((im, i) => `<button type="button" class="gallery-thumb${i === cur ? ' active' : ''}" data-gallery-thumb="${i}" title="第 ${i + 1} 张"><img src="${esc(srcFor(i))}" alt="第 ${i + 1} 张" loading="lazy"></button>`).join('')}</div><div class="note" style="margin-top:10px">原始图片是抖音返回的图集地址；可点「保存当前图」只保存这一张，或关闭后点「保存作品」选择多张/视频格式。</div></div>`;
    const m = openModal({ title: '图集 · ' + (r.info.title || '图文作品'), iconName: 'image', wide: true, html, buttons: [{ label: '关闭', class: 'ghost', onClick: () => true }] });
    const sync = () => { const big = $('#galleryBig', m.body); const cap = $('#galleryCounter', m.body); const title = $('.gallery-caption span', m.body); if (big) big.src = srcFor(cur); if (cap) cap.textContent = `第 ${cur + 1} / ${imgs.length} 张`; if (title) title.textContent = r.info.title || ''; $$('[data-gallery-thumb]', m.body).forEach((b) => b.classList.toggle('active', Number(b.dataset.galleryThumb) === cur)); };
    m.body.addEventListener('click', async (e) => {
      const save = e.target.closest('#gallerySaveOne');
      if (save) {
        try { const task = await queueResultDownload(r, { mode: 'images', format: 'images', selectedIndexes: [cur] }); if (task) { toast(`已开始保存第 ${cur + 1} 张图片`, 'success', 2600); m.close(); openDrawer('links'); } } catch (err) { toast('保存当前图失败：' + (err.message || err), 'error', 4800); }
        return;
      }
      const nav = e.target.closest('[data-gallery-nav]'); if (nav) { cur = (cur + (nav.dataset.galleryNav === 'next' ? 1 : -1) + imgs.length) % imgs.length; sync(); return; }
      const th = e.target.closest('[data-gallery-thumb]'); if (th) { cur = Number(th.dataset.galleryThumb) || 0; sync(); }
    });
  }
  function openImageSaveDialog(r) {
    const info = r && r.info; if (!info) return;
    const count = (info.images || []).length || info.imageCount || 0;
    const hasMusic = Boolean(info.backgroundAudioUrl);
    const liveCount = Number(info.liveCount) || (info.images || []).filter((x) => x.live).length;
    const pickSrc = (i) => (i === 0 && r.localThumbUrl) ? r.localThumbUrl : '/api/links/thumb?url=' + encodeURIComponent((info.images || [])[i].url);
    const html = `<p>「<b>${esc(info.title || '图文作品')}</b>」共 ${count} 张图片${liveCount ? `，其中 <b>${liveCount} 张为实况动图</b>` : ''}。请选择保存格式：</p>
      <div class="field" style="margin-top:8px"><span class="lbl">保存格式</span><select id="imageSaveFormat"><option value="images">原始图片 · 所选 ${count} 张 JPG（写入独立文件夹）</option><option value="video">视频格式 · MP4 动态画册</option>${liveCount ? `<option value="live">实况动图 · ${liveCount} 个 GIF（可连同原图）</option>` : ''}</select></div>
      <div class="image-pick-wrap">
        <div class="image-pick-head"><span class="lbl">选择要保存的图片</span><span id="imagePickCount">已选 ${count} / ${count}</span><button type="button" class="text-btn" id="imagePickAll">全选</button><button type="button" class="text-btn" id="imagePickNone">全不选</button></div>
        <div class="image-pick-grid">${(info.images || []).map((im, i) => `<label class="image-pick-item" title="第 ${i + 1} 张${im.live ? ' · 实况' : ''}"><input type="checkbox" data-image-pick="${i}" checked><img src="${esc(pickSrc(i))}" alt="" loading="lazy"><span class="image-pick-no">${i + 1}${im.live ? ' · 实况' : ''}</span></label>`).join('')}</div>
      </div>
      <div id="imageVideoOptions" class="image-video-options">
        <div class="form-row"><div class="field"><span class="lbl">视频画面</span><select id="imageVideoOrientation"><option value="portrait">竖屏 1080 × 1920</option><option value="landscape">横屏 1920 × 1080</option></select></div><div class="field"><span class="lbl">每张停留</span><select id="imageVideoSeconds"><option value="2">2 秒</option><option value="3" selected>3 秒</option><option value="5">5 秒</option></select></div></div>
        <div class="field" style="margin-top:8px"><span class="lbl">画面动态</span><select id="imageVideoMotion"><option value="auto" selected>自动 · 推拉 / 横移 / 纵移轮换 + 淡化转场</option><option value="z">缓慢推近（Ken Burns）</option><option value="x">左右平移</option><option value="y">上下平移</option><option value="none">静态图集（不推荐）</option></select></div>
        <label class="check" style="margin-top:8px"><input type="checkbox" id="imageVideoMusic"${hasMusic ? ' checked' : ' disabled'}><span>${hasMusic ? '使用作品背景音乐' : '作品未返回背景音乐（视频静音）'}</span></label>
        <div class="set-hint">视频为 H.264 MP4：1080p、30fps，每张图片自动缓慢推拉/平移并带短淡化转场；图片等比缩放补边，完整保留整图内容。保存完成后自动解析入库，可播放并用于裁剪。仅图片模式不需要 ffmpeg。</div>
      </div>
      ${liveCount ? `<div id="imageLiveOptions" class="image-video-options hidden">
        <div class="field"><span class="lbl">动图格式</span><select id="imageLiveFormat"><option value="gif" selected>GIF 动图（可直接预览 / 分享）</option><option value="mp4">MP4 实况片段（原画质，保留音频）</option><option value="both">两者都保存</option></select></div>
        <label class="check" style="margin-top:8px"><input type="checkbox" id="imageLiveOriginals" checked><span>同时保存 ${count} 张原始高清图片</span></label>
        <div class="set-hint">每张实况图片的片段位于图片的 video 流中，GIF 为 12fps、最长 640px 宽的本地转码；动图与原图写入同一个同名文件夹，便于整套保存。仅实况模式也需要 ffmpeg。</div>
      </div>` : ''}
      <div class="note" style="margin-top:10px">图片模式保存每张原始清晰度图片到下载目录下的同名文件夹；视频模式用所选图片即时合成 MP4；实况模式抓取每张图片的动态片段与原始图片。三种方式都只写新文件，不修改原图。</div>`;
    openModal({
      title: '保存图文作品', iconName: 'download', wide: true, html,
      buttons: [
        { label: '取消', class: 'ghost', onClick: () => true },
        { label: '开始保存', class: 'primary', id: 'btnImageSaveGo', onClick: async ({ body }) => {
          const chosen = $('#imageSaveFormat', body).value;
          const format = chosen === 'video' ? 'video' : chosen === 'live' ? 'live' : 'images';
          const selectedIndexes = $$('[data-image-pick]', body).filter((x) => x.checked).map((x) => Number(x.dataset.imagePick)).filter((n) => Number.isInteger(n) && n >= 0 && n < count);
          if (!selectedIndexes.length) { toast('请至少选择一张图片', 'warn', 2600); return false; }
          const selectedLive = selectedIndexes.filter((i) => info.images[i] && info.images[i].live).length;
          if (format === 'live' && !selectedLive) { toast('所选图片中没有实况动图，请改选带“实况”标记的图片', 'warn', 3200); return false; }
          const task = await queueResultDownload(r, {
            mode: format === 'images' ? 'images' : format === 'live' ? 'live' : 'video', format: format === 'images' ? 'images' : format === 'live' ? 'live' : 'mp4',
            selectedIndexes,
            image: format === 'video' ? { orientation: $('#imageVideoOrientation', body).value, seconds: Number($('#imageVideoSeconds', body).value) || 3, music: hasMusic && $('#imageVideoMusic', body).checked, motion: $('#imageVideoMotion', body).value, selectedIndexes } : undefined,
            live: format === 'live' ? { format: $('#imageLiveFormat', body).value, includeOriginals: $('#imageLiveOriginals', body).checked, selectedIndexes } : undefined,
          });
          if (task) { toast(format === 'images' ? `已开始保存 ${selectedIndexes.length} 张图片` : format === 'live' ? `已开始提取 ${selectedLive} 个实况动图` : `已开始用所选 ${selectedIndexes.length} 张图片生成视频（MP4），完成后自动加入媒体库`, 'success', 2800); openDrawer('links'); }
          return true;
        } },
      ],
      onOpen: ({ body }) => {
        const sel = $('#imageSaveFormat', body); const wrap = $('#imageVideoOptions', body); const liveWrap = $('#imageLiveOptions', body);
        const boxes = $$('[data-image-pick]', body); const cnt = $('#imagePickCount', body);
        const update = () => { const n = boxes.filter((x) => x.checked).length; if (cnt) cnt.textContent = `已选 ${n} / ${count}`; const imgOpt = sel.querySelector('option[value="images"]'); if (imgOpt) imgOpt.textContent = `原始图片 · 所选 ${n} 张 JPG（写入独立文件夹）`; };
        const sync = () => { wrap.classList.toggle('hidden', sel.value !== 'video'); if (liveWrap) liveWrap.classList.toggle('hidden', sel.value !== 'live'); update(); };
        boxes.forEach((b) => b.addEventListener('change', update));
        const all = $('#imagePickAll', body); if (all) all.addEventListener('click', () => { boxes.forEach((b) => { b.checked = true; }); update(); });
        const none = $('#imagePickNone', body); if (none) none.addEventListener('click', () => { boxes.forEach((b) => { b.checked = false; }); update(); });
        sel.addEventListener('change', sync); sync();
      },
    });
  }
  function focusTop() { const p = $('#parseComposer'); if (p && p.scrollIntoView) p.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  /** 预览用服务端代发的媒体地址；不把临时直链暴露或以 innerHTML 拼接。 */
  function toggleResultPreview(r) {
    const host = $('#featureMedia'); if (!host || !r || !r.info) return;
    if (r.info.isImagePost) { openImageGallery(r, 0); return; }
    if (r._previewing) { r._previewing = false; renderLinkResults(); return; }
    const info = r.info; const src = '/api/links/preview/' + encodeURIComponent(r.id); if (!info.directUrl && !info.previewUrl) { toast('该结果没有可预览的媒体流', 'warn'); return; }
    r._previewing = true;
    const old = $('video, audio', host); if (old) old.remove();
    let el;
    if (info.isAudioOnly) { el = document.createElement('audio'); el.controls = true; }
    else { el = document.createElement('video'); el.controls = true; el.playsInline = true; }
    el.preload = 'metadata'; el.src = src; el.addEventListener('error', () => { toast('预览流暂不可用，可先下载到本地再播放或裁剪', 'info', 4200); r._previewing = false; renderLinkResults(); });
    const img = $('img', host); const badge = $('.fm-duration', host); if (img) img.classList.add('hidden'); host.appendChild(el);
    toast('正在通过 MeowParse 预览流播放…', 'info', 2000);
  }

  /** 输入链接 → 服务端规范化/校验 → 写入结果并更新焦点。所有失败都有可见的原因与重试。 */
  async function submitParseInput(input) {
    const raw = String(input == null ? '' : input).trim(); if (!raw) { toast('请先粘贴视频或音乐链接', 'warn', 2400); $('#parseUrlInput').focus(); return null; }
    if (S.parseBusy) return null;
    S.parseBusy = true; S.parseInput = raw; setParseBusy(raw, '正在解析并校验链接…');
    try {
      const out = await probeLinkAndStore(raw);
      return out;
    } catch (e) { /* 失败卡已显示，保留输入便于修正或重试 */ return null; } finally { S.parseBusy = false; setParseBusy('', ''); }
  }
  function setParseBusy(input, text) {
    const bar = $('#parseProgress'); const label = $('#parseProgressText'); const btn = $('#btnParseSubmit');
    if (bar) bar.classList.toggle('hidden', !S.parseBusy);
    if (label) label.textContent = text || '';
    if (btn) { btn.disabled = S.parseBusy; btn.innerHTML = S.parseBusy ? '<span class="spinner"></span><span>解析中…</span>' : `${ic('search')}<span>开始解析</span>`; }
    const box = $('#parseError'); if (!box) return;
    if (S.parseBusy) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    const focus = featuredResult();
    if (!focus || focus.status === 'ok') { box.classList.add('hidden'); box.innerHTML = ''; return; }
    box.classList.remove('hidden');
    box.innerHTML = `<b>${esc((focus.info && focus.info.site) || '链接解析失败')}</b><span id="parseErrorMsg">${esc(focus.error || '未知错误')}</span><div class="err-actions"><button class="btn primary small" type="button" data-result-action="retry" data-result-id="${esc(focus.id)}">${ic('retry')}<span>重试</span></button><button class="btn ghost small" type="button" id="btnErrEdit">${ic('link')}<span>修改链接</span></button></div><span class="err-meta">错误代码：${esc(focus.errorCode || 'PROBE_FAILED')}${focus.audit && focus.audit.stages ? ' · 校验：' + focus.audit.stages.map((s) => s.label + ' ' + (AUDIT_STATUS[s.status] || s.status)).join(' / ') : ''}</span>`;
    const edit = $('#btnErrEdit', box); if (edit) edit.addEventListener('click', () => { const el = $('#parseUrlInput'); if (el) { el.focus(); el.select(); } });
  }
  function openEngineSettings() {
    const s = S._linkSettings || { ytdlp: '', ffmpeg: '' };
    const html = `<div class="set-section"><div class="set-title">${ic('link')}<span>抖音直连签名</span></div><div class="provider-card"><b>内置 Web Detail 签名引擎</b><span class="badge-ok">${ic('check')}已内置</span></div><p class="set-hint">自动获取游客会话、计算 x-secsdk-web-signature，并用本站 Referer 与 UA 请求详情。无需导出 Cookie 或在软件内打开网页。</p></div><div class="set-section"><div class="set-title">${ic('film')}<span>通用站点解析器</span></div><div class="provider-card"><b>yt-dlp ${esc((S.links.status && S.links.status.version) || '未检测到')}</b><span>${S.links.status && S.links.status.available ? '已就绪' : '可选'}</span></div><p class="set-hint">YouTube、哔哩哔哩等其他站点仍使用 yt-dlp；抖音引擎不可用时也会自动尝试 yt-dlp 作为回退。可将 yt-dlp.exe 放入数据目录的 data\\bin，然后重新检测。</p><button class="btn ghost small" type="button" id="btnRescanLinks">${ic('retry')}<span>重新检测通用解析器</span></button></div><div class="set-section"><div class="set-title">${ic('scissors')}<span>剪辑输出能力</span></div><div class="provider-card"><b>ffmpeg ${esc((S.health && S.health.ffmpeg && S.health.ffmpeg.ffmpegVersion) || '')}</b><span>${S.health && S.health.ffmpeg && S.health.ffmpeg.ffmpeg ? '转码/裁剪可用' : '未找到'}</span></div><p class="set-hint">画面裁剪需要 ffmpeg；缺少时请重新检测或在设置中选择安装方式。</p></div>`;
    const m = openModal({ title: '解析引擎设置', iconName: 'settings', html, buttons: [{ label: '关闭', class: 'ghost', onClick: () => true }, { label: '检查 ffmpeg', class: 'soft', onClick: async () => { try { await api('/api/system/rescan-ffmpeg', { method: 'POST' }); await loadHealth(); await loadArchiveState(); toast('已重新检测 ffmpeg', 'success', 2200); } catch (e) { toast(e.message, 'error', 3600); } return false; } }] });
    const rb = $('#btnRescanLinks', m.body); if (rb) rb.addEventListener('click', async () => { rb.disabled = true; try { const r = await api('/api/links/rescan', { method: 'POST' }); S.links.status = r; const hint = $('#linkEngineHint'); if (hint) hint.textContent = r.available ? `yt-dlp ${r.version || ''} · 通用解析已就绪` : '抖音签名引擎始终可用 · yt-dlp 可选'; toast(r.available ? '已检测到 yt-dlp' : '未检测到 yt-dlp', r.available ? 'success' : 'info', 2400); } catch (e) { toast(e.message, 'error', 3600); } finally { rb.disabled = false; } });
  }
  function setResultBusy(card, busy, text) {
    if (card && card.classList) card.classList.toggle('is-busy', busy);
    if (busy && text) { const box = $('#parseProgress'); const label = $('#parseProgressText'); if (box) box.classList.remove('hidden'); if (label) label.textContent = text; }
  }
  /** 解析并写入结果列表；失败时保留错误卡片供重试 */
  async function probeLinkAndStore(url, opts = {}) {
    const raw = String(url || '').trim(); if (!raw) throw new Error('请输入视频或音乐链接');
    const card = opts.card || null; if (card) setResultBusy(card, true, '正在解析并校验…');
    try {
      const r = await api('/api/links/probe', { method: 'POST', body: { url: raw } });
      let entry = normalizeResult(r.result);
      if (!entry) entry = normalizeResult({ id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), url: (r.info && r.info.url) || raw, createdAt: Date.now(), status: 'ok', info: r.info, audit: r.audit || null });
      if (entry) {
      entry._previewing = false;
        // 重复解析同一链接时，保留之前的本地缩略图缓存，避免卡片闪回远程封面。
        const oldEntry = S.results.find((x) => x.url === entry.url);
        if (oldEntry && oldEntry.localThumbUrl && !entry.localThumbUrl) { entry.localThumbUrl = oldEntry.localThumbUrl; entry.thumbnailUrl = entry.thumbnailUrl || oldEntry.thumbnailUrl; }
        S.results = [entry, ...S.results.filter((x) => x.id !== entry.id && (opts.replaceId ? x.id !== opts.replaceId : true))];
        // Refresh an existing card's identity when a failed probe for the same URL is retried.
        if (opts.replaceId && entry.id !== opts.replaceId) { const i = S.results.findIndex((x) => x.id === opts.replaceId); if (i >= 0) S.results.splice(i, 1); }
      }
      S.activeResultId = entry && entry.id; S.inspectId = null;
      if (S.editor) closeCutWorkbench();
      renderLinkResults();
      return { info: r.info, result: entry, audit: r.audit || (entry && entry.audit) || null, raw: r };
    } catch (e) {
      const failure = { id: e.resultId || ('e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)), url: raw, createdAt: Date.now(), status: 'error', error: e.message || String(e), errorCode: e.code || 'PROBE_FAILED', info: null, audit: e.audit || null };
      S.results = [failure, ...S.results.filter((x) => (opts.replaceId ? x.id !== opts.replaceId : true) && x.id !== failure.id)];
      S.activeResultId = failure.id;
      if (S.editor) closeCutWorkbench();
      renderLinkResults();
      e.resultEntry = failure;
      throw e;
    }
  }  async function runArchiveAfterDownload(task, result) {
    if (!task || !task.id) return;
    showArchiveWait(task, result);
    for (let i = 0; i < 3600; i += 1) {
      let fresh = S.links.tasks.find((x) => x.id === task.id);
      if (!fresh) { try { const r = await api('/api/links/tasks/' + encodeURIComponent(task.id)); fresh = r.task || null; } catch (e) { fresh = null; } }
      if (fresh) {
        if (fresh.status === 'error') { toast(`下载失败，无法归档：${fresh.error || '下载出错'}`, 'error', 5200); renderArchiveWait(fresh, result, { error: `下载失败：${fresh.error || '下载出错'}` }); return; }
        if (fresh.status === 'canceled') { toast('下载已取消，归档流程结束', 'info', 3200); renderArchiveWait(fresh, result, { error: '下载已取消，归档流程结束' }); return; }
        if (fresh.status === 'done') {
          await refreshLibrary().catch(() => {});
          try {
            renderArchiveWait(fresh, result, { archiving: true });
            const res = await api('/api/archive/from-download', { method: 'POST', body: { taskId: task.id } });
            const rec = res.result || {};
            const name = rec.name || fresh.fileName || fresh.title || '';
            renderArchiveWait(fresh, result, { done: true, name, ok: rec.ok, target: rec.target, folder: rec.folder, frame: rec.frame, error: rec.ok ? null : (rec.error || '归档失败'), moved: rec.moved });
            if (rec.ok) {
              toast(`下载完成并已归档：${name}`, 'success', 3600);
              try { if (S.archive.root) { await api('/api/roots', { method: 'POST', body: { path: S.archive.root } }).catch(() => {}); await loadRoots(); if (!S.scan) { const root = S.roots.find((r) => r.path && r.path.toLowerCase() === S.archive.root.toLowerCase()); if (root) startScan(root.id); } await refreshLibrary(); } } catch (e) { /* ignore */ }
              renderLinkTasks();
            } else { toast(`下载完成，但归档失败：${rec.error || '未知错误'}`, 'error', 5200); }
          } catch (e) { toast('下载完成，但归档步骤失败：' + e.message, 'error', 5600); renderArchiveWait(fresh, result, { error: e.message || String(e) }); }
          return;
        }
      }
      await sleep(900);
    }
    toast('下载耗时较长，请稍后在下载任务中手动归档', 'info', 4200);
    renderArchiveWait(task, result, { error: '等待下载超时，请在任务完成后重试归档' });
  }
  function showArchiveWait(task, result) {
    const panel = $('#archivePanel'); if (!panel) return;
    renderArchiveWait(task, result, { waiting: true });
  }
  function renderArchiveWait(task, result, extra) {
    const panel = $('#archivePanel'); if (!panel) return;
    const name = (result && result.info && result.info.title) || (task && task.title) || '媒体文件';
    const title = $('#archiveTitle'); const pt = $('#archiveProgressText'); const spin = $('#archiveSpinner'); const doneIco = $('#archiveDoneIcon'); const fill = $('#archiveFill'); const box = $('#archiveList');
    if (extra && extra.done) {
      if (title) title.textContent = extra.ok ? '下载完成并已归档' : '下载完成，归档失败';
      if (pt) pt.textContent = extra.ok ? '1 / 1' : '0 / 1';
      if (spin) spin.classList.add('hidden'); if (doneIco) doneIco.classList.remove('hidden');
      if (fill) fill.style.width = extra.ok ? '100%' : '100%'; if (fill && !extra.ok) fill.style.background = 'var(--danger)';
      if (box) box.innerHTML = `<div class="archive-item ${extra.ok ? 'ok' : 'error'}">${extra.frame ? `<img class="ap-thumb" src="${esc(extra.frame)}" alt="">` : `<span class="ap-thumb ph">${ic('archive')}</span>`}<div class="ap-main"><div class="ap-name">${esc(extra.name || name)}</div><div class="ap-detail">${esc(extra.ok ? `已归档到：${extra.folder || ''}` : (extra.error || '归档失败'))}</div></div><span class="ap-state ${extra.ok ? 'ok' : 'error'}">${extra.ok ? '已归档' : '失败'}</span></div>`;
      return;
    }
    if (fill) fill.style.background = '';
    if (spin) spin.classList.remove('hidden'); if (doneIco) doneIco.classList.add('hidden');
    const st = extra && extra.error ? 'error' : (extra && extra.archiving ? 'archiving' : 'waiting');
    if (title) title.textContent = st === 'error' ? '归档流程未完成' : (st === 'archiving' ? '正在归档下载文件' : '等待下载完成');
    if (pt) pt.textContent = st === 'error' ? '失败' : (st === 'archiving' ? '归档中' : '下载中…');
    if (fill) fill.style.width = st === 'archiving' ? '82%' : '35%';
    if (spin) spin.classList.toggle('hidden', st === 'error');
    if (box) box.innerHTML = `<div class="archive-item ${st === 'error' ? 'error' : 'running'}"><span class="ap-thumb ph">${ic('archive')}</span><div class="ap-main"><div class="ap-name">${esc(name)}</div><div class="ap-detail">${esc(st === 'error' ? (extra.error || '') : st === 'archiving' ? '下载完成，正在移入同名文件夹…' : (task && task.status === 'queued' ? '等待下载队列空位…' : `下载中 ${Number(task && task.progress) || 0}%，完成后自动归档`))}</div></div><span class="ap-state ${st === 'error' ? 'error' : 'running'}">${st === 'error' ? '失败' : (st === 'archiving' ? '归档中' : '下载中')}</span></div>`;
    panel.classList.remove('hidden');
  }
  async function refreshLinkTasks() {
    let changed = false;
    try {
      const r = await api('/api/links/tasks');
      const prev = new Map((S.links.tasks || []).map((t) => [t.id, t]));
      S.links.tasks = Array.isArray(r.tasks) ? r.tasks : [];
      if (r.ytdlp) S.links.status = Object.assign({}, S.links.status || {}, r.ytdlp);
      // Only refresh the media view when a task changes state, never once per 700ms.
      for (const t of S.links.tasks) {
        const old = prev.get(t.id);
        if (t.status === 'done' && (!old || old.status !== 'done' || (old.mediaId == null && t.mediaId != null))) changed = true;
      }
      if (S.drawer.open && (S.drawer.tab === 'links' || S.drawer.tab === 'jobs')) renderLinkTasks();
      if (changed) {
        await refreshLibrary().catch(() => {});
        await loadRoots().catch(() => {});
        const doneTask = S.links.tasks.find((t) => t.status === 'done' && t.mediaId && !(t.isImagePost && t.mode === 'images') && (!prev.get(t.id) || prev.get(t.id).mediaId == null));
        if (doneTask) toast(`已解析入库：${doneTask.fileName || doneTask.title}`, 'success', 2800);
        if (S.editor && S.editor.pendingTask) { const cur = S.links.tasks.find((t) => t.id === S.editor.pendingTask.id); if (cur && cur.status === 'done') __editorNotifyTaskDone(cur); }
      }
    } catch (e) { /* 保留上次任务快照 */ }
    updateLinkBadge();
    if (typeof updateJobBadges === 'function') updateJobBadges();
    return S.links.tasks;
  }  function updateLinkBadge() {
    const active = S.links.tasks.filter((t) => t.status === 'running' || t.status === 'queued').length;
    const total = S.links.tasks.filter((t) => t.status === 'running' || t.status === 'queued' || t.status === 'done').length;
    for (const id of ['linkBadge', 'drawerLinksBadge']) { const el = $('#' + id); if (!el) continue; el.textContent = String(active || total); el.classList.toggle('hidden', !(active || total)); el.classList.toggle('active-dl', active > 0); }
    const btn = $('#btnLink'); if (btn) btn.title = active ? `链接解析：${active} 个下载进行中` : '链接解析（粘贴视频/音乐链接下载）';
  }
  function ensureLinkPolling() {
    if (S.links.timer) return;
    S.links.timer = setInterval(async () => {
      const activeBefore = S.links.tasks.some((t) => t.status === 'running' || t.status === 'queued' || t.ingesting);
      await refreshLinkTasks();
      const active = S.links.tasks.some((t) => t.status === 'running' || t.status === 'queued' || t.ingesting);
      if (!active && !activeBefore) { clearInterval(S.links.timer); S.links.timer = null; }
    }, 600);
  }  function openLinkModal() {
    const st = S.links.status || {};
    const html = `
      <div class="link-box">
        <div class="link-input-row"><input type="text" id="linkUrlInput" placeholder="粘贴视频 / 音乐链接，或直接粘贴带链接的分享文本…" spellcheck="false" autocomplete="off"><button class="btn primary" type="button" id="btnLinkProbe">解析</button></div>
        <div class="link-hint" id="linkEngineHint">${st.available ? `yt-dlp ${esc(st.version || '')} 已就绪${st.ffmpeg ? ' · ffmpeg 合并可用' : ' · 无 ffmpeg（仅单格式）'}` : '未检测到 yt-dlp，请查看下方安装提示'}</div>
        <div id="linkProbeResult"></div>
        <div class="link-sites">支持 YouTube、哔哩哔哩、抖音、快手、小红书、微博、TikTok、Vimeo、Twitch、SoundCloud、优酷、爱奇艺、腾讯视频、网易云音乐、QQ 音乐 等 1800+ 站点 · 请仅下载你有权保存的内容</div>
      </div>`;
    const m = openModal({ title: '链接解析', iconName: 'link', wide: true, html, buttons: [{ label: '关闭', class: 'ghost', onClick: () => true }] });
    const input = $('#linkUrlInput', m.body);
    const probeBtn = $('#btnLinkProbe', m.body);
    const showProbeError = (box, msg, e) => {
      box.innerHTML = `<div class="error-box"><b>解析失败</b>${esc(msg)}</div>${auditHtml(e && e.audit)}<button class="btn soft small retry-probe" type="button" id="btnLinkRetry">${ic('retry')}<span>重试</span></button>${st.available ? '' : '<div class="note warn" style="margin-top:8px">未检测到 yt-dlp：可运行 <code>winget install --id yt-dlp.yt-dlp -e</code>，或把 yt-dlp.exe 放入数据目录的 data\\bin，再点击设置里的「重新检测链接组件」。</div>'}`;
      const retry = $('#btnLinkRetry', box); if (retry) retry.addEventListener('click', doProbe);
    };
    const doProbe = async () => {
      const url = (input.value || '').trim(); if (!url) { toast('请输入视频或音乐链接', 'warn', 2400); return; }
      S.links.url = url; S.links.probe = null; S.links.probing = true;
      const box = $('#linkProbeResult', m.body); box.innerHTML = '<div class="link-loading"><span class="spinner"></span><span>正在解析链接，请稍候…</span></div>';
      if (probeBtn) probeBtn.disabled = true;
      try {
        const r = await api('/api/links/probe', { method: 'POST', body: { url } });
        S.links.probe = r.info; S.links.mode = r.info.isAudioOnly ? 'audio' : 'video'; S.links.format = S.links.mode === 'audio' ? r.info.defaultAudioFormat : r.info.defaultFormat;
        renderLinkProbe(box, r.info, m);
        try {
          let entry = normalizeResult(r.result);
          if (!entry) entry = normalizeResult({ id: 'r' + Date.now().toString(36), url: (r.info && r.info.url) || url, createdAt: Date.now(), status: 'ok', info: r.info, audit: r.audit || null });
          if (entry) { S.results = [entry, ...S.results.filter((x) => x.id !== entry.id && x.url !== entry.url)]; S.resultsCollapsed = false; S.activeResultId = entry.id; renderLinkResults(); }
        } catch (e) { /* ignore */ }
      } catch (e) {
        S.links.probing = false;
        showProbeError(box, e.message || String(e), e);
        try { const entry = normalizeResult(e.resultEntry || { id: e.resultId || ('e' + Date.now().toString(36)), url, createdAt: Date.now(), status: 'error', error: e.message || String(e), errorCode: e.code || 'PROBE_FAILED', info: null, audit: e.audit || null }); if (entry) { S.results = [entry, ...S.results.filter((x) => x.url !== entry.url || x.status === 'ok')]; S.resultsCollapsed = false; renderLinkResults(); } } catch (err) { /* ignore */ }
      } finally { if (probeBtn) probeBtn.disabled = false; }
    };
    probeBtn.addEventListener('click', doProbe);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doProbe(); } });
    setTimeout(() => { try { input.focus(); } catch (e) { /* ignore */ } }, 60);
    // 已探测结果回显（再次打开弹窗时）
    if (S.links.probe && S.links.url) { input.value = S.links.url; renderLinkProbe($('#linkProbeResult', m.body), S.links.probe, m); }
    const foot = m.foot; if (foot && document.createElement) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn ghost'; b.textContent = '查看全部结果'; b.addEventListener('click', () => { m.close(); S.resultsCollapsed = false; renderLinkResults(); closeDrawer(); setPage('library'); const sec = $('#linkResultsSection'); if (sec && sec.scrollIntoView) sec.scrollIntoView({ block: 'start' }); }); if (typeof foot.insertBefore === 'function') foot.insertBefore(b, foot.firstChild || null); else if (typeof foot.appendChild === 'function') foot.appendChild(b); }
  }
  function renderLinkProbe(box, info, modal) {
    S.links.probing = false;
    const mode = S.links.mode; const isAudioOnly = info.isAudioOnly;
    const choices = mode === 'audio' ? (info.audioChoices.length ? info.audioChoices : [{ formatId: info.defaultAudioFormat, label: '最佳音质（自动）' }]) : (info.videoChoices.length ? info.videoChoices : [{ formatId: info.defaultFormat, label: '最佳画质（自动）' }]);
    if (!choices.some((c) => c.formatId === S.links.format)) S.links.format = choices[0].formatId;
    const found = (S.results || []).find && S.results.find((x) => x.info && x.url && (x.url === info.url || x.url === S.links.url || (info.url && x.info.url === info.url)));
    const modalCover = (found && (found.localThumbUrl || found.thumbnailUrl)) || (info.thumbnail ? `/api/links/thumb?url=${encodeURIComponent(info.thumbnail)}` : '');
    const cover = `<div class="link-thumb-box"><div class="link-thumb link-thumb-ph">${ic(isAudioOnly ? 'music' : 'film')}</div>${modalCover ? `<img class="link-thumb" src="${esc(modalCover)}" alt="">` : ''}</div>`;
    const dur = info.duration ? fmtClock(info.duration) : '';
    const meta = [info.site, info.uploader, dur ? '时长 ' + dur : '', info.viewCount ? '播放 ' + Number(info.viewCount).toLocaleString() : ''].filter(Boolean).map(esc).join(' · ');
    box.innerHTML = `<div class="link-result">
      ${cover}
      <div class="link-result-main">
        <div class="link-title">${esc(info.title)}</div>
        <div class="link-meta">${meta}</div>
        <div class="link-modes">
          <button type="button" class="seg-btn ${mode === 'video' ? 'active' : ''}" data-link-mode="video" ${isAudioOnly ? 'disabled' : ''}>${ic('film')}视频</button>
          <button type="button" class="seg-btn ${mode === 'audio' ? 'active' : ''}" data-link-mode="audio">${ic('music')}仅音频</button>
        </div>
        <div class="link-format-row"><span class="link-format-label">${mode === 'audio' ? '音质' : '清晰度'}</span><select id="linkFormatSelect" class="select">${choices.map((c) => `<option value="${esc(c.formatId)}" ${c.formatId === S.links.format ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select></div>
        <div class="link-actions"><button type="button" class="btn primary" id="btnLinkDownload">${ic('download')}<span>${mode === 'audio' ? '下载音频' : '下载视频'}</span></button><button type="button" class="btn soft" id="btnLinkDownloadArchive">${ic('archive')}<span>下载并归档</span></button><span class="link-actions-hint">${mode === 'audio' ? '将转换为 MP3（需 ffmpeg）' : (info.hasProgressive ? '音视频合一格式，可直接播放' : '高画质将自动合并音视频（需 ffmpeg）')}</span></div>
      </div>
    </div>`;
    $$('[data-link-mode]', box).forEach((b) => b.addEventListener('click', () => { if (b.disabled) return; S.links.mode = b.dataset.linkMode; S.links.format = S.links.mode === 'audio' ? info.defaultAudioFormat : info.defaultFormat; renderLinkProbe(box, info, modal); }));
    const sel = $('#linkFormatSelect', box); if (sel) sel.addEventListener('change', () => { S.links.format = sel.value; });
    const dl = $('#btnLinkDownload', box); if (dl) dl.addEventListener('click', async () => {
      dl.disabled = true; const original = dl.innerHTML; dl.innerHTML = '<span class="spinner"></span><span>正在创建任务…</span>';
      try {
        const payload = { url: info.url || S.links.url, title: info.title, uploader: info.uploader, site: info.site, thumbnail: info.thumbnail, duration: info.duration, mode: S.links.mode, format: S.links.format, defaultFormat: info.defaultFormat, defaultAudioFormat: info.defaultAudioFormat, isAudioOnly: info.isAudioOnly, directUrl: info.directUrl || null, resolution: info.resolution || null, width: info.width || null, height: info.height || null, description: info.description || '' };
        const r = await api('/api/links/download', { method: 'POST', body: payload });
        S.links.tasks.unshift(r.task); updateLinkBadge(); ensureLinkPolling(); refreshLinkTasks();
        // 记录到当前库列表，便于任务完成后直接刷新；并立即刷新一次任务（可能已完成）
        refreshLibrary().catch(() => {});
        if (modal && modal.close) modal.close();
        openDrawer('links');
        toast(`已开始下载：${info.title}`, 'success', 2400);
      } catch (e) { dl.disabled = false; dl.innerHTML = original; toast('无法开始下载：' + (e.message || e), 'error', 5200); }
    });
    const dla = $('#btnLinkDownloadArchive', box); if (dla) dla.addEventListener('click', async () => {
      dla.disabled = true; const original = dla.innerHTML; dla.innerHTML = '<span class="spinner"></span><span>正在创建…</span>';
      try {
        const payload = { url: info.url || S.links.url, title: info.title, uploader: info.uploader, site: info.site, thumbnail: info.thumbnail, duration: info.duration, mode: S.links.mode, format: S.links.format, defaultFormat: info.defaultFormat, defaultAudioFormat: info.defaultAudioFormat, isAudioOnly: info.isAudioOnly };
        const r = await api('/api/links/download', { method: 'POST', body: payload });
        S.links.tasks.unshift(r.task); updateLinkBadge(); ensureLinkPolling(); refreshLinkTasks();
        if (modal && modal.close) modal.close(); openDrawer('links');
        toast('已开始下载并归档：' + info.title, 'success', 2600);
        await runArchiveAfterDownload(r.task, { url: info.url || S.links.url, info });
      } catch (e) { dla.disabled = false; dla.innerHTML = original; toast('无法开始下载：' + (e.message || e), 'error', 5200); }
    });
  }
  function linkTaskHtml(t) {
    const active = t.status === 'running' || t.status === 'queued'; const done = t.status === 'done'; const pct = done ? 100 : clamp(Number(t.progress) || 0, 0, 100);
    const isImage = Boolean(t.isImagePost); const isLiveTask = t.mode === 'live'; const isImageBatch = isImage && (t.mode === 'images' || isLiveTask);
    const statusText = { queued: '排队中', running: `${t.message || '下载中'}`, done: '已完成', error: '下载失败', canceled: '已取消' }[t.status] || t.status;
    const cover = t.thumbnail ? `<img class="lt-thumb" src="/api/links/thumb?url=${encodeURIComponent(t.thumbnail)}" alt="">` : `<div class="lt-thumb lt-thumb-ph">${ic(isImage ? 'image' : t.mode === 'audio' ? 'music' : 'film')}</div>`;
    const kindLabel = t.mode === 'audio' ? '音频' : isLiveTask ? `图文 · 实况动图${t.liveCount ? ' ' + t.liveCount + ' 个' : ''}` : t.mode === 'images' ? `图文 · 图片${t.imageCount ? ' ' + t.imageCount + ' 张' : ''}` : isImage ? `图文 · 视频格式${t.imageCount ? ' ' + t.imageCount + ' 张' : ''}` : '视频';
    let html = `<div class="link-task" data-link-task="${esc(t.id)}"><div class="lt-head">${cover}<div class="lt-main"><div class="lt-title">${esc(t.title)}</div><div class="lt-meta">${esc([t.site, t.uploader, kindLabel, t.sourceEngine === 'douyin-web-detail' ? '内置签名' : '', t.fileSize ? fmtSize(t.fileSize) : '', active && t.totalBytes ? t.message : ''].filter(Boolean).join(' · '))}</div><div class="lt-status-row"><span class="job-status ${esc(t.status)}">${esc(statusText)}</span>${t.status === 'running' && t.speed ? `<span class="lt-speed">${esc(t.speed)}${t.eta ? ' · 剩余 ' + esc(t.eta) : ''}</span>` : ''}</div></div></div>`;
    if (active) html += `<div class="job-bar"><i style="width:${pct}%"></i></div>`;
    if (t.status === 'error' && t.error) html += `<div class="job-error">${esc(t.error)}</div>`;
    if (done) html += `<div class="job-path">${esc(t.fileName || '')}${isLiveTask ? ` · 已保存 ${t.liveCount || 0} 个实况动图` : isImageBatch ? ` · 已保存 ${t.imageCount || ''} 张图片` : (t.ingesting ? ' · 正在解析入库…' : t.mediaId != null ? ' · 已入库' : (t.ingestError ? ' · 入库失败：' + t.ingestError : ''))}</div>`;
    const btns = [];
    if (done) {
      const ready = t.mediaId != null;
      if (!isImageBatch) {
        btns.push(`<button class="btn soft small" type="button" data-link-action="play" data-link-id="${esc(t.id)}"${ready ? '' : ' disabled'}>${ic('play')}<span>${ready ? '播放' : t.ingesting ? '解析入库中…' : '未入库'}</span></button>`);
        if (t.mediaId == null && !t.ingesting) btns.push(`<button class="btn ghost small" type="button" data-link-action="ingest" data-link-id="${esc(t.id)}">${ic('retry')}<span>重新入库</span></button>`);
        if (ready) btns.push(`<button class="btn ghost small" type="button" data-link-action="cut-task" data-link-id="${esc(t.id)}">${ic('scissors')}<span>自由裁剪</span></button>`);
        if (ready) btns.push(`<button class="btn ghost small" type="button" data-link-action="archive" data-link-id="${esc(t.id)}">${ic('archive')}<span>归档</span></button>`);
      }
      btns.push(`<button class="btn ghost small" type="button" data-link-action="export" data-link-id="${esc(t.id)}">${ic('download')}<span>导出到本地</span></button>`);
      btns.push(`<button class="btn ghost small job-delete" type="button" data-link-action="trash" data-link-id="${esc(t.id)}" title="从磁盘移入系统回收站">${ic('trash')}<span>删除到回收站</span></button>`);
      btns.push(`<button class="btn ghost small" type="button" data-link-action="reveal" data-link-id="${esc(t.id)}">${ic('folder')}<span>在文件夹中显示</span></button>`);
    }
    if (active) btns.push(`<button class="btn ghost small" type="button" data-link-action="cancel" data-link-id="${esc(t.id)}">取消</button>`);
    if (!active) btns.push(`<button class="btn ghost small" type="button" data-link-action="remove" data-link-id="${esc(t.id)}">移除记录</button>`);
    if (btns.length) html += `<div class="job-actions">${btns.join('')}</div>`;
    return `${html}</div>`;
  }
  function finishedTaskCount() {
    return (S.links.tasks || []).filter((t) => !['running', 'queued'].includes(t.status) && !t.ingesting).length + (S.jobs || []).filter((j) => !['running', 'queued'].includes(j.status)).length;
  }
  function taskBulkBarHtml() {
    const n = finishedTaskCount();
    return `<div class="task-bulk-bar"><div class="task-bulk-info"><b>批量清理</b><span>${n ? `已结束 ${n} 条，可一键清除` : '暂无已结束任务'}</span></div><div class="task-bulk-actions"><button class="btn ghost small" type="button" data-task-bulk="clear"${n ? '' : ' disabled'} title="只清除已结束任务记录，不会删除文件；运行中的任务保留。">${ic('trash')}<span>一键清除任务记录</span></button><button class="btn danger-ghost small" type="button" data-task-bulk="trash"${n ? '' : ' disabled'} title="把已结束任务的文件移入系统回收站（可恢复），并清除记录；运行中的任务保留。">${ic('trash')}<span>一键清除记录与文件</span></button></div><div class="task-bulk-hint">「一键清除记录与文件」会把已完成任务的输出文件移入系统回收站，可从回收站恢复；运行中的任务不会被中断。</div></div>`;
  }
  async function clearFinishedTaskRecords() {
    const n = finishedTaskCount();
    if (!n) { toast('没有可清除的任务记录', 'info', 2200); return; }
    const results = await Promise.allSettled([
      api('/api/links/tasks', { method: 'DELETE' }),
      api('/api/jobs', { method: 'DELETE' }),
    ]);
    const removed = results.reduce((sum, r) => sum + (r.status === 'fulfilled' ? Number(r.value && r.value.removed) || 0 : 0), 0);
    const failed = results.filter((r) => r.status === 'rejected');
    await Promise.allSettled([refreshLinkTasks(), refreshJobs()]);
    renderLinkTasks();
    if (failed.length) toast(`已清除 ${removed} 条记录；部分任务记录清理失败：${failed[0].reason && failed[0].reason.message || failed[0].reason}`, 'warn', 5200);
    else toast(`已清除 ${removed} 条已结束任务记录`, 'success', 2800);
  }
  async function clearFinishedTaskRecordsWithFiles() {
    const n = finishedTaskCount();
    if (!n) { toast('没有可清除的任务记录', 'info', 2200); return; }
    const results = await Promise.allSettled([
      api('/api/links/tasks/trash-finished', { method: 'POST', body: {} }),
      api('/api/jobs/trash-finished', { method: 'POST', body: {} }),
    ]);
    const removed = results.reduce((sum, r) => sum + (r.status === 'fulfilled' ? Number(r.value && r.value.removed) || 0 : 0), 0);
    const files = results.reduce((sum, r) => sum + (r.status === 'fulfilled' ? Number(r.value && r.value.files) || 0 : 0), 0);
    const errors = results.filter((r) => r.status === 'rejected').map((r) => r.reason && r.reason.message || String(r.reason));
    for (const r of results) if (r.status === 'fulfilled' && r.value && Array.isArray(r.value.failed)) for (const f of r.value.failed) errors.push(f.error || '文件回收失败');
    await Promise.allSettled([refreshLinkTasks(), refreshJobs()]);
    await refreshLibrary().catch(() => {});
    renderLinkTasks();
    if (errors.length) toast(`已清除 ${removed} 条记录并移入回收站 ${files} 个文件；部分文件失败：${errors[0]}`, 'warn', 6000);
    else toast(`已清除 ${removed} 条记录，${files} 个文件已移入系统回收站（可恢复）`, 'success', 3600);
  }
  function renderLinkTasks() {
    const body = $('#drawerBody'); if (!body) return;
    const st = S.links.status || {};
    
    let html = `<div class="link-drawer-head"><div class="d-sub" style="margin:0;white-space:normal">${st.available ? `yt-dlp ${esc(st.version || '')} · 通用站点` : 'yt-dlp 未检测到 · 通用站点暂不可用'} · 抖音内置签名始终可用</div><button class="btn primary small" type="button" data-link-action="new">${ic('plus')}<span>解析新链接</span></button></div>`;
    if (!S.links.tasks.length) html += '<div class="hint-box">还没有下载任务。<br>回到链接解析工作台粘贴链接，选择清晰度后即可下载。<br>下载完成后自动解析入库，可播放或直接自由裁剪；图文作品在任务中保留为“图片”或“视频格式”。</div>';
    else html += S.links.tasks.map(linkTaskHtml).join('');
    body.innerHTML = html;
    // 独立处理任务（裁剪/清理）在用户选中右侧「任务」页签时与下载任务一起可见，而不只是弹窗内。
    if (S.drawer.tab === 'jobs') {
      const local = S.jobs.length ? `<div class="jobs-local">${S.jobs.map(jobItemHtml).join('')}</div>` : '<div class="hint-box">暂无裁剪或清理任务。</div>';
      body.innerHTML = `<div class="drawer-section-head"><b>下载任务</b></div>${html}<div class="drawer-section-head"><b>处理任务</b></div>${local}${taskBulkBarHtml()}`;
    }
  }
  async function onLinkAction(action, id) {
    const t = S.links.tasks.find((x) => x.id === id) || (await api('/api/links/tasks/' + encodeURIComponent(id)).catch(() => ({}))).task;
    if (action === 'new') { closeDrawer(); setPage('parse'); focusTop(); setTimeout(() => { const el = $('#parseUrlInput'); if (el) el.focus(); }, 50); return; }
    if (!t) return;
    if (action === 'cancel' || action === 'remove') { try { await api('/api/links/tasks/' + encodeURIComponent(id), { method: 'DELETE' }); await refreshLinkTasks(); if (action === 'remove') toast('已移除下载记录', 'info', 1800); } catch (e) { toast('操作失败：' + e.message, 'error', 3600); } return; }
    if (action === 'reveal') { const p = t.filePath || t.result && t.result.path; if (p) { const d = desktop(); if (d && d.showItemInFolder) { try { await d.showItemInFolder(p); return; } catch (e) { /* ignore */ } } toast(p, 'info', 5000); } return; }
    if (action === 'ingest' && (t.mode === 'images' || t.mode === 'live' || t.isImagePost && t.mode === 'images')) { toast('图片/实况作品已保存为素材文件夹，无需作为单一媒体入库', 'info', 2600); return; }
    if (action === 'ingest') { try { const r = await api('/api/links/tasks/' + encodeURIComponent(id) + '/ingest', { method: 'POST', body: {} }); t.mediaId = r.mediaId; await refreshLibrary(); await refreshLinkTasks(); toast('文件已解析并加入媒体库', 'success', 2400); } catch (e) { toast('重新入库失败：' + e.message, 'error', 5000); } return; }
    if (action === 'archive') { await runArchiveAfterDownload(t, null); return; }
    if (action === 'export') { await exportTaskFile(t); return; }
    if (action === 'trash') { await trashTask(t); return; }
    if (action === 'cut-task') { closeDrawer(); await openCutWorkbench({ kind: 'task', taskId: id, title: t.title, url: t.url }); return; }
    if (action === 'play') {
      let mid = t.mediaId;
      if (!mid) { await refreshLinkTasks(); const fresh = S.links.tasks.find((x) => x.id === id); mid = fresh && fresh.mediaId; }
      if (!mid) { await refreshLibrary(); const hit = S.items.find((x) => x.fileName === t.fileName); if (hit) mid = hit.id; }
      if (!mid) { toast(t.ingestError ? '入库失败：' + t.ingestError : '文件仍在入库中，请稍候再试', 'info', 3600); return; }
      await refreshLibrary(); const item = S.items.find((x) => x.id === mid) || findItem(mid);
      if (item) { closeDrawer(); S.view = 'all'; $$('#sideNav .nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === 'all')); setPage('library'); openItem(item.id); } else toast('入库尚未完成，请稍候再试', 'info', 2600);
    }
  }
  function onDrawerLinkClick(e) {
    const b = e.target.closest('[data-link-action]'); if (!b || b.disabled) return true;
    onLinkAction(b.dataset.linkAction, b.dataset.linkId || ''); return true;
  }
  async function loadRoots() {
    const r = await api('/api/roots'); S.roots = r.roots || [];
    if (S.rootId && !S.roots.some((x) => x.id === S.rootId)) S.rootId = '';
    renderRoots();
  }
  function renderRoots() {
    const box = $('#rootsList'); if (!box) return;
    if (!S.roots.length) { box.innerHTML = '<div class="root-empty">还没有添加文件夹</div>'; return; }
    box.innerHTML = S.roots.map((r) => `<div class="root-item ${S.rootId === r.id ? 'active' : ''}" data-root="${esc(r.id)}" title="${esc(r.path)}">${ic('folder')}<span class="root-name">${esc(r.label || baseName(r.path))}</span><button class="root-remove" type="button" data-remove-root="${esc(r.id)}" title="移除文件夹（不会删除文件）">${ic('x')}</button></div>`).join('');
  }
  function findRoot(id) { return S.roots.find((r) => r.id === id) || null; }

  async function addFolderFlow() {
    let picked = null;
    const d = desktop();
    if (d && d.pickFolder) {
      try { picked = await d.pickFolder(); } catch (e) { picked = null; }
    } else {
      picked = await promptPathModal();
    }
    if (!picked) return;
    try {
      const res = await api('/api/roots', { method: 'POST', body: { path: picked } });
      await loadRoots();
      toast(`已添加文件夹：${res.root.label || baseName(res.root.path)}`, 'success', 2600);
      startScan(res.root.id);
    } catch (e) { toast('添加文件夹失败：' + e.message, 'error', 5200); }
  }
  function promptPathModal() {
    return new Promise((resolve) => {
      let done = false; const finish = (v) => { if (!done) { done = true; resolve(v); } };
      const m = openModal({
        title: '添加媒体文件夹', iconName: 'folder',
        html: '<p>输入包含音乐或视频的文件夹路径（仅授权该目录，不会修改其中的文件）。</p><div class="field"><span class="lbl">文件夹路径</span><input type="text" id="pathInput" placeholder="例如 D:\\Music 或 D:\\Videos" spellcheck="false" autocomplete="off"></div>',
        buttons: [
          { label: '取消', class: 'ghost', onClick: () => { finish(null); return true; } },
          { label: '添加并扫描', class: 'primary', onClick: ({ body }) => { const v = ($('#pathInput', body) || {}).value || ''; const s = v.trim(); if (!s) { toast('请输入文件夹路径', 'warn'); return false; } finish(s); return true; } },
        ],
        onOpen: ({ body }) => { const inp = $('#pathInput', body); if (inp) inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const s = inp.value.trim(); if (s) { finish(s); m.close(); } } }); },
      });
      m.backdrop.addEventListener('mousedown', (e) => { if (e.target === m.backdrop) finish(null); });
    });
  }

  async function removeRootFlow(id) {
    const root = findRoot(id); if (!root) return;
    const label = root.label || baseName(root.path);
    const ok = await confirmDialog('移除文件夹', `将从媒体库中移除「${esc(label)}」及其索引记录，<b>不会删除磁盘上的任何文件</b>。之后可以随时重新添加。`, '移除');
    if (!ok) return;
    try { await api('/api/roots/' + encodeURIComponent(id), { method: 'DELETE' }); if (S.rootId === id) S.rootId = ''; await loadRoots(); toast(`已移除文件夹：${label}`, 'success', 2400); await refreshLibrary(); } catch (e) { toast('移除失败：' + e.message, 'error', 4800); }
  }

  // ---------------------------------------------------------------------
  // 扫描
  // ---------------------------------------------------------------------
  function updateScanUI(p) {
    const label = (findRoot(S.scan && S.scan.rootId) || {}).label || '';
    const txt = $('#scanText'); const fill = $('#scanFill');
    if (p.phase === 'done') { if (txt) txt.textContent = '扫描完成'; if (fill) fill.style.width = '100%'; return; }
    const found = Number(p.found) || 0; const processed = Number(p.processed) || 0;
    if (txt) txt.textContent = found > 0 ? `正在扫描「${label}」 · 已发现 ${found} 个文件 · 已处理 ${processed} 个${p.failed ? ' · 失败 ' + p.failed : ''}` : `正在扫描「${label}」 · 正在查找媒体文件…`;
    if (fill) fill.style.width = `${found > 0 ? clamp(processed / found * 100, 2, 100) : 6}%`;
  }
  async function startScan(rootId) {
    if (S.scan) { toast('已有扫描正在进行，请稍候', 'info'); return; }
    try {
      const r = await api('/api/scan', { method: 'POST', body: { rootId } });
      S.scan = { id: r.scanId, rootId };
      $('#scanBar').classList.remove('hidden');
      updateScanUI(r.progress || {});
      pollScan(r.scanId);
    } catch (e) { toast('无法开始扫描：' + e.message, 'error', 5000); }
  }
  async function pollScan(scanId) {
    try {
      const r = await api('/api/scan/' + encodeURIComponent(scanId));
      if (!S.scan || S.scan.id !== scanId) return;
      updateScanUI(r.progress || {});
      if (r.done) {
        S.scan = null; $('#scanBar').classList.add('hidden');
        if (r.error) toast('扫描失败：' + r.error, 'error', 6200);
        else {
          const res = r.result || {}; const fail = Number(res.failed) || 0; const parsed = Number(res.parsed) || 0; const reused = Number(res.reused) || 0;
          toast(`扫描完成：解析 ${parsed} 个 · 复用 ${reused} 个${fail ? ` · ${fail} 个无法解析` : ''}`, fail ? 'warn' : 'success', 4200);
        }
        try { await loadRoots(); } catch (e) { /* ignore */ }
        await refreshLibrary();
      } else {
        setTimeout(() => pollScan(scanId), 320);
      }
    } catch (e) {
      if (S.scan && S.scan.id === scanId) { S.scan = null; $('#scanBar').classList.add('hidden'); toast('获取扫描进度失败：' + e.message, 'error', 5000); }
    }
  }

  // ---------------------------------------------------------------------
  // 媒体库列表
  // ---------------------------------------------------------------------
  const VIEW_TITLES = { all: '全部媒体', video: '视频', audio: '音频', favorites: '我的收藏', history: '最近播放' };

  async function refreshLibrary() {
    const view = S.view;
    try {
      if (view === 'history') {
        const r = await api('/api/history?limit=100');
        const seen = new Set(); const arr = [];
        for (const h of r.items || []) {
          if (!h.item) continue; const it = Object.assign({}, h.item, { _history: { playedAt: h.playedAt, position: h.position } });
          if (h.item.hasCover && h.item.ref) it.coverUrl = `/api/cover/${h.item.ref.token}`;
          if (!seen.has(it.id)) { seen.add(it.id); arr.push(it); }
        }
        S.items = arr; S.total = arr.length;
      } else {
        const p = new URLSearchParams();
        if (view === 'video') p.set('kind', 'video'); else if (view === 'audio') p.set('kind', 'audio'); else if (view === 'favorites') p.set('favorite', '1');
        if (S.rootId) p.set('rootId', S.rootId);
        if (S.q) p.set('q', S.q);
        const sortMap = { name: ['name', 'asc'], addedAt: ['addedAt', 'desc'], duration: ['duration', 'desc'], size: ['size', 'desc'], artist: ['artist', 'asc'] };
        const [sort, dir] = sortMap[S.sort] || sortMap.name; p.set('sort', sort); p.set('dir', dir); p.set('limit', '5000');
        const r = await api('/api/media?' + p.toString());
        S.items = r.items || []; S.total = r.total || S.items.length; S.summary = r.summary || null;
      }
    } catch (e) { S.items = []; S.total = 0; toast('读取媒体库失败：' + e.message, 'error', 5200); }
    if (S.current && !S.items.some((x) => x.id === S.current.id) && S.view !== 'history') { /* keep current object for player */ }
    updateViewHead();
    renderList();
    updateCounts();
    if (S.drawer.open) renderDrawer();
  }

  async function updateCounts() {
    try {
      const r = await api('/api/summary'); const s = r.summary || {};
      const set = (id, v) => { const el = $('#' + id); if (el) el.textContent = String(v); };
      set('countAll', s.count || 0); set('countVideo', s.videos || 0); set('countAudio', s.audios || 0); set('countFav', s.favorites || 0);
      if (S.view === 'history') set('countHist', S.items.length);
    } catch (e) { /* ignore */ }
  }

  function updateViewHead() {
    const title = VIEW_TITLES[S.view] || '全部媒体';
    const tv = $('#viewTitle'); if (tv) tv.textContent = title;
    let sub = '';
    const root = findRoot(S.rootId);
    if (S.view === 'history') sub = S.items.length ? `最近播放的 ${S.items.length} 条媒体` : '还没有播放记录';
    else if (S.q) sub = `搜索“${S.q}” · ${S.total} 个结果`;
    else if (root) sub = `${root.label || baseName(root.path)} · ${S.total} 项`;
    else if (S.summary) sub = `共 ${S.summary.count || 0} 项 · ${fmtSize(S.summary.bytes || 0)}${S.summary.errors ? ` · ${S.summary.errors} 个无法解析` : ''}`;
    else sub = '—';
    const sv = $('#viewSub'); if (sv) sv.textContent = sub;
    const del = $('#btnViewDelete');
    if (del) { const n = (S.items || []).length; del.disabled = n === 0; del.title = n ? `将当前列表的 ${n} 项媒体移入系统回收站（可恢复）` : '当前列表为空'; }
  }

  function findItem(id) {
    return S.items.find((x) => x.id === id) || (S.current && S.current.id === id ? S.current : null) || (S.detailCache[id] || null);
  }

  function renderList() {
    const grid = $('#mediaGrid'); const empty = $('#emptyState'); if (!grid || !empty) return;
    const items = S.items || [];
    grid.classList.toggle('list', S.layout === 'list');
    if (!items.length) {
      grid.innerHTML = ''; grid.classList.add('hidden'); empty.classList.remove('hidden');
      empty.innerHTML = emptyHtml();
      return;
    }
    empty.classList.add('hidden'); empty.innerHTML = ''; grid.classList.remove('hidden');
    const playingId = S.current ? S.current.id : null;
    grid.innerHTML = items.map((it) => cardHtml(it, playingId)).join('');
  }

  function emptyHtml() {
    if (S.view === 'all' && !S.rootId && !S.q) {
      if (!S.roots.length) {
        return `<div class="empty-icon">${ic('folder')}</div><h2>欢迎使用 MeowParse</h2><p>添加一个包含音乐或视频的文件夹，MeowParse 会在本机解析它们，全程不上传任何文件。</p><div class="empty-actions"><button class="btn primary" data-empty-action="add-folder">${ic('plus')}<span>添加文件夹</span></button></div>`;
      }
      return `<div class="empty-icon">${ic('film')}</div><h2>这里还没有媒体</h2><p>文件夹已添加，但还没有扫描到可播放的音视频文件。可以添加其他文件夹，或重新扫描已有文件夹。</p><div class="empty-actions"><button class="btn primary" data-empty-action="add-folder">${ic('plus')}<span>添加文件夹</span></button><button class="btn ghost" data-empty-action="rescan">${ic('refresh')}<span>重新扫描</span></button></div>`;
    }
    if (S.q) return `<div class="empty-icon">${ic('search')}</div><h2>没有找到相关媒体</h2><p>没有与“${esc(S.q)}”匹配的结果，试试其他关键词，或清除搜索条件。</p><div class="empty-actions"><button class="btn ghost" data-empty-action="clear-search">清除搜索</button></div>`;
    if (S.view === 'favorites') return `<div class="empty-icon">${ic('heart')}</div><h2>还没有收藏</h2><p>在播放栏或详情面板点击心形图标，喜欢的音乐会出现在这里。</p><div class="empty-actions"><button class="btn ghost" data-empty-action="show-all">浏览全部媒体</button></div>`;
    if (S.view === 'history') return `<div class="empty-icon">${ic('clock')}</div><h2>还没有播放记录</h2><p>开始播放音乐或视频后，最近听过的内容会显示在这里，方便继续。</p><div class="empty-actions"><button class="btn ghost" data-empty-action="show-all">浏览全部媒体</button></div>`;
    if (S.rootId) return `<div class="empty-icon">${ic('folder')}</div><h2>这个文件夹里没有内容</h2><p>当前只显示该文件夹下的媒体。可以显示全部文件夹，或切换其他分类。</p><div class="empty-actions"><button class="btn ghost" data-empty-action="clear-root">显示全部文件夹</button></div>`;
    return `<div class="empty-icon">${ic('film')}</div><h2>这里还没有内容</h2><p>当前分类下没有媒体，可以切换到其他分类或添加新的文件夹。</p><div class="empty-actions"><button class="btn ghost" data-empty-action="show-all">查看全部媒体</button></div>`;
  }

  function cardHtml(it, playingId) {
    const err = it.status === 'error'; const isVideo = it.kind === 'video';
    const title = err ? it.fileName : (it.title || it.fileName);
    const sub = it.artist || (isVideo ? '视频' : '音频');
    let coverUrl = '';
    if (!err) {
      if (it.coverUrl) coverUrl = it.coverUrl;
      else if (it.thumbnail) coverUrl = String(it.thumbnail);
      else if (isVideo && it.frameUrl) coverUrl = it.frameUrl;
    }
    const cover = coverUrl ? `<img src="${esc(coverUrl)}" alt="" loading="lazy" draggable="false">` : `<div class="cover-fallback">${ic(err ? 'alert' : isVideo ? 'film' : 'music')}</div>`;
    const dur = it.duration ? `<span class="dur-pill">${fmtClock(it.duration)}</span>` : '';
    const fav = it.favorite ? `<span class="fav-mark">${ic('heart-fill')}</span>` : '';
    const errPill = err ? '<span class="err-pill">无法解析</span>' : '';
    const playBtn = err ? '' : `<button class="card-play" type="button" data-action="play" data-id="${it.id}" title="播放">${ic('play')}</button>`;
    const itemActions = err ? '' : `<button class="card-act card-export" type="button" data-action="export-file" data-id="${it.id}" title="导出视频/音频到本地">${ic('download')}<span>导出</span></button><button class="card-act card-delete" type="button" data-action="delete-file" data-id="${it.id}" title="一键删除到回收站（可在系统回收站恢复）">${ic('trash')}<span>一键删除</span></button>`;
    const extra = S.layout === 'list' ? `<div class="card-extra">${err ? '解析失败' : `${isVideo ? '视频' : '音频'} · ${fmtSize(it.size)}`}</div>` : '';
    const meta = err ? '文件损坏或格式不受支持' : `${esc(sub)} · ${fmtClock(it.duration || 0)}`;
    return `<div class="card${err ? ' is-error' : ''}${playingId === it.id ? ' playing' : ''}" data-id="${it.id}" tabindex="0" role="button" title="${esc(title)}">` +
      `<div class="card-cover ${isVideo ? 'video' : 'audio'}${err ? ' is-error' : ''}">${cover}${dur}${errPill}${fav}${playBtn}<button class="card-info-btn" type="button" data-action="info" data-id="${it.id}" title="查看详情">${ic('info')}</button><div class="card-item-actions">${itemActions}</div></div>` +
      `<div class="card-info"><div class="card-title">${esc(title)}</div><div class="card-meta">${meta}</div>${extra}</div></div>`;
  }

  function switchView(view) {
    if (view === 'parse') {
      setPage('parse');
      renderLinkResults();
      if (S.editor) { const ed = document.getElementById('editorStandalone'); if (ed) ed.classList.remove('hidden'); window.__editorRender && window.__editorRender(); }
      $$('#sideNav .nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
      renderLinkResults();
      return;
    }
    if (S.page !== 'library') setPage('library');
    S.view = view; S.rootId = ''; S.q = ''; const inp = $('#searchInput'); if (inp) inp.value = ''; const clr = $('#btnClearSearch'); if (clr) clr.classList.add('hidden');
    $$('#sideNav .nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    renderRoots();
    refreshLibrary();
  }

  // ---------------------------------------------------------------------
  // 播放核心
  // ---------------------------------------------------------------------
  function playerEl() { return $('#videoEl'); }
  function durNow() { const el = playerEl(); if (!el) return 0; if (isFinite(el.duration) && el.duration > 0) return el.duration; return (S.current && S.current.duration) || 0; }

  /** 编辑器与剪辑解码共用可拖动播放器、进度、音量与倍速。 */
  function setMediaProps(el, { src, rate, volume, muted, currentTime } = {}) {
    if (!el) return;
    if (src != null) el.src = src;
    if (rate != null) { el.defaultPlaybackRate = rate; el.playbackRate = rate; }
    if (volume != null) el.volume = clamp(Number(volume), 0, 1);
    if (muted != null) el.muted = !!muted;
    if (currentTime != null) { try { el.currentTime = Math.max(0, Number(currentTime) || 0); } catch (e) { /* ignore */ } }
  }
  function activeEl() { return playerEl(); }

  function setRangeFill(input, pct) {
    if (!input) return;
    const v = `${clamp(pct, 0, 100).toFixed(1)}%`;
    if (input.style && typeof input.style.setProperty === 'function') input.style.setProperty('--fill', v);
    else if (input.style) input.style['--fill'] = v;
  }

  function applyVolume() {
    S.volume = clamp(Number(S.volume) || 0, 0, 1);
    const el = playerEl();
    if (el) { el.volume = S.volume; el.muted = S.altAudio.active ? true : !!S.muted; }
    if (S.altAudio.el) { S.altAudio.el.volume = S.volume; S.altAudio.el.muted = !!S.muted; S.altAudio.el.playbackRate = S.speed; }
    const v = $('#pbVolume'); if (v) { v.value = String(Math.round(S.volume * 100)); setRangeFill(v, S.volume * 100); }
    const mi = $('#pbMuteIcon'); if (mi) mi.innerHTML = `<use href="#i-${S.muted || S.volume === 0 ? 'mute' : 'volume'}"/>`;
    const mb = $('#pbMute'); if (mb) mb.title = S.muted ? '取消静音（M）' : '静音（M）';
  }
  function applySpeed() {
    S.speed = clamp(Number(S.speed) || 1, 0.25, 4);
    const el = playerEl(); if (el) { el.defaultPlaybackRate = S.speed; el.playbackRate = S.speed; }
    if (S.altAudio.el) S.altAudio.el.playbackRate = S.speed;
    const sel = $('#speedSelect'); if (sel) sel.value = String(S.speed);
  }
  function setSpeed(v) { S.speed = Number(v) || 1; applySpeed(); try { localStorage.setItem('ms.speed', String(S.speed)); } catch (e) { /* ignore */ } }

  function updateSeekUI(t, d) {
    const dur = d > 0 ? d : 0; const pct = dur > 0 ? clamp(t / dur * 100, 0, 100) : 0;
    const seek = $('#pbSeek');
    if (seek && !S.progress.seeking) { seek.value = String(Math.round(pct * 10)); setRangeFill(seek, pct); }
    const cur = $('#pbCur'); if (cur && !S.progress.seeking) cur.textContent = fmtClock(t);
    const dd = $('#pbDur'); if (dd) dd.textContent = fmtClock(dur);
  }

  function updateTransport() {
    const it = S.current; const playing = !!(it && S.playing);
    const pi = $('#pbPlayIcon'); if (pi) pi.innerHTML = `<use href="#i-${playing ? 'pause' : 'play'}"/>`;
    const ov = $('#videoOverlay'); if (ov) ov.classList.toggle('playing', playing && it && it.kind === 'video');
    const bp = $('#bigPlay'); if (bp) bp.innerHTML = `<svg class="ic"><use href="#i-${playing ? 'pause' : 'play'}"/></svg>`;
    document.body.classList.toggle('is-playing', playing);
    const modeIcon = { list: 'repeat', one: 'repeat-one', shuffle: 'shuffle', order: 'arrow-right' }[S.mode] || 'repeat';
    const modeTitle = { list: '列表循环', one: '单曲循环', shuffle: '随机播放', order: '顺序播放' }[S.mode] || '列表循环';
    const mb = $('#pbMode'); if (mb) { mb.innerHTML = `<svg class="ic"><use href="#i-${modeIcon}"/></svg>`; mb.title = `播放模式：${modeTitle}（点击切换）`; mb.classList.toggle('mode-active', S.mode !== 'list'); }
  }

  function updateNowPlayingUI() {
    const it = S.current; const has = !!it;
    ['pbPrev', 'pbNext', 'pbStop', 'pbPlay', 'pbInfo'].forEach((id) => { const b = $('#' + id); if (b) b.disabled = !has; });
    const isVideo = !!(has && it.kind === 'video');
    const shot = $('#pbShot'); if (shot) shot.disabled = !(has && isVideo);
    const full = $('#pbFull'); if (full) full.disabled = !(has && isVideo);
    const fav = $('#pbFav'); if (fav) { fav.disabled = !has; fav.classList.toggle('hidden', !has); }
    if (!has) {
      $('#pbTitle').textContent = '未在播放'; $('#pbArtist').textContent = '选择一首歌或一段视频开始';
      $('#pbCover').classList.add('hidden'); $('#pbCover').removeAttribute('src'); $('#pbArtFallback').classList.remove('hidden'); $('#pbArtFallback').innerHTML = '<use href="#i-music"/>';
      $('#pbCur').textContent = '0:00'; $('#pbDur').textContent = '0:00'; const sk = $('#pbSeek'); if (sk) { sk.value = '0'; setRangeFill(sk, 0); }
      updateTransport(); return;
    }
    const title = it.title || it.fileName; $('#pbTitle').textContent = title;
    $('#pbArtist').textContent = it.artist ? it.artist + (it.album ? ' · ' + it.album : '') : (isVideo ? '视频' : '音频') + (it.album ? ' · ' + it.album : '');
    if (it.coverUrl) { const img = $('#pbCover'); img.src = it.coverUrl; img.classList.remove('hidden'); $('#pbArtFallback').classList.add('hidden'); }
    else { $('#pbCover').classList.add('hidden'); $('#pbCover').removeAttribute('src'); $('#pbArtFallback').classList.remove('hidden'); $('#pbArtFallback').innerHTML = `<use href="#i-${isVideo ? 'film' : 'music'}"/>`; }
    if (fav) { fav.classList.toggle('on', !!it.favorite); fav.innerHTML = `<svg class="ic"><use href="#i-${it.favorite ? 'heart-fill' : 'heart'}"/></svg>`; fav.title = it.favorite ? '取消收藏' : '收藏'; }
    updateTransport();
  }

  function renderStage(item) {
    item = item || S.current; if (!item) return;
    const isVideo = item.kind === 'video';
    const wrap = $('#stageWrap'); wrap.classList.toggle('mode-video', isVideo); wrap.classList.toggle('mode-audio', !isVideo);
    $('#videoShell').classList.toggle('hidden', !isVideo); $('#audioHero').classList.toggle('hidden', isVideo); $('#stageLyrics').classList.toggle('hidden', isVideo);
    $('#stageTitle').textContent = item.title || item.fileName;
    if (!isVideo) {
      if (item.coverUrl) { const img = $('#heroCover'); img.src = item.coverUrl; img.classList.remove('hidden'); $('#heroFallback').classList.add('hidden'); }
      else { $('#heroCover').classList.add('hidden'); $('#heroCover').removeAttribute('src'); $('#heroFallback').classList.remove('hidden'); }
      $('#heroTitle').textContent = item.title || item.fileName; $('#heroArtist').textContent = item.artist || '未知艺术家'; $('#heroAlbum').textContent = item.album || '';
      $('#audioTrackSelect').classList.add('hidden'); $('#subtitleSelect').classList.add('hidden');
      renderStageLyrics();
    } else {
      const d = S.detailCache[item.id];
      if (d) { populateAudioTracks(d); populateSubtitleOptions(d); } else { $('#audioTrackSelect').classList.add('hidden'); $('#subtitleSelect').classList.add('hidden'); }
    }
    updateTransport();
  }

  function setPage(page) {
    S.page = page;
    if (page !== 'parse') { const ed = document.getElementById('editorStandalone'); if (ed) ed.classList.add('hidden'); }
    const parseView = $('#viewParse'); if (parseView) parseView.classList.toggle('hidden', page !== 'parse');
    $('#viewLibrary').classList.toggle('hidden', page !== 'library');
    $('#viewStage').classList.toggle('hidden', page !== 'stage');
    if (page === 'stage') renderStage(S.current);
    if (page === 'library') { const lib = $('#viewLibrary'); if (lib && typeof lib.scrollTo === 'function') lib.scrollTo({ top: 0 }); }
  }

  function stopPlaybackMedia() {
    const el = playerEl(); if (!el) return;
    try { el.pause(); } catch (e) { /* ignore */ }
    try { el.removeAttribute('src'); el.load(); } catch (e) { /* ignore */ }
    resetAltAudio(); detachSubtitle();
    S.playing = false; updateTransport();
  }

  async function persistProgress(force) {
    const it = S.current; if (!it || S.progress.suppress) return;
    const el = playerEl(); if (!el || !el.getAttribute || !el.getAttribute('src')) return;
    const d = durNow(); if (!d) return;
    const now = Date.now(); if (!force && now - S.progress.lastSave < 3000) return;
    if (el.ended) return;
    S.progress.lastSave = now;
    const pos = Number(el.currentTime) || 0;
    try {
      const r = await api(`/api/media/${it.id}/progress`, { method: 'POST', body: { position: pos, duration: d } });
      it.position = r.position != null ? r.position : pos;
      const cached = S.detailCache[it.id]; if (cached) cached.position = it.position;
    } catch (e) { /* 进度保存失败不打扰播放 */ }
  }

  function markPlayed(it, position) {
    if (!it) return;
    it.playCount = (it.playCount || 0) + 1; it.lastPlayed = Date.now();
    api(`/api/media/${it.id}/played`, { method: 'POST', body: { position: position || 0 } }).catch(() => {});
  }

  function playlistForCurrent() {
    const arr = []; const seen = new Set();
    (S.items || []).forEach((it) => { if (it && it.status === 'ok' && !seen.has(it.id)) { seen.add(it.id); arr.push(it); } });
    if (S.current && !arr.some((x) => x.id === S.current.id)) arr.unshift(S.current);
    return arr;
  }

  async function openItem(id, opts = {}) {
    const item = findItem(id); if (!item) return;
    if (item.status === 'error') { openInfo(id); return; }
    const el = playerEl(); if (!el) return;
    if (S.current && S.current.id === id) {
      if (opts.restart) { try { el.currentTime = 0; } catch (e) { /* ignore */ } S.progress.suppress = false; el.play().catch((err) => toast('无法播放：' + (err && err.message ? err.message : '未知错误'), 'error', 4800)); }
      else togglePlay();
      return;
    }
    await persistProgress(true);
    S.progress.suppress = true;
    stopPlaybackMedia();
    S.current = item; S.inspectId = id;
    S.lyrics = { lines: [], active: -1, source: null, file: null, raw: null };
    S.subs = { current: null, url: null, label: null }; S.localSubtitle = null;
    S.playing = false; S.progress.lastSave = 0; S.progress.seeking = false; S.progress.playedMarked = false;
    const isVideo = item.kind === 'video';
    if (isVideo) { if (S.page !== 'stage') setPage('stage'); } else { const bp = $('#bigPlay'); if (bp) { /* noop */ } }
    updateNowPlayingUI();
    renderList();
    loadLyrics(item);
    loadDetail(item);
    const resumeAt = Number(item.position) || 0;
    const onMeta = () => {
      const d = durNow();
      if (resumeAt > 3 && (!d || resumeAt < d - 3)) { try { el.currentTime = resumeAt; toast(`已从上次位置 ${fmtClock(resumeAt)} 继续播放`, 'info', 2400); } catch (e) { /* ignore */ } }
      updateSeekUI(el.currentTime || 0, d); S.progress.suppress = false; updateTransport();
    };
    el.addEventListener('loadedmetadata', onMeta, { once: true });
    try { el.src = item.url; el.load(); } catch (e) { /* ignore */ }
    applyVolume(); applySpeed();
    updateSeekUI(resumeAt, item.duration || 0);
    if (S.page === 'stage') renderStage(item);
    try { const p = el.play(); if (p && p.catch) await p.catch((err) => { if (err && err.name === 'AbortError') return; toast('无法播放：' + (err && err.message ? err.message : '格式不受支持'), 'error', 5200); }); } catch (e) { /* ignore */ }
  }

  function togglePlay() {
    const el = playerEl(); const it = S.current; if (!el || !it) return;
    if (el.paused || el.ended) { S.progress.suppress = false; const p = el.play(); if (p && p.catch) p.catch((err) => { if (err && err.name !== 'AbortError') toast('无法播放：' + (err && err.message ? err.message : '格式不受支持'), 'error', 5200); }); }
    else el.pause();
  }
  function stopPlayback() {
    const el = playerEl(); if (!el || !S.current) return;
    try { el.pause(); el.currentTime = 0; } catch (e) { /* ignore */ }
    persistProgress(true); updateTransport();
  }

  function advance(dir, auto) {
    if (!S.current) return;
    const list = playlistForCurrent(); if (!list.length) return;
    if (S.mode === 'shuffle' && list.length > 1) {
      let idx = list.findIndex((x) => x.id === S.current.id); let next = idx;
      for (let i = 0; i < 8 && next === idx; i += 1) next = Math.floor(Math.random() * list.length);
      openItem(list[next].id, { restart: true }); return;
    }
    let idx = list.findIndex((x) => x.id === S.current.id); if (idx < 0) idx = 0;
    let next = idx + dir;
    if (next >= list.length) { if (S.mode === 'order' && auto) return; next = 0; }
    if (next < 0) next = list.length - 1;
    if (list[next].id === S.current.id) { openItem(S.current.id, { restart: true }); return; }
    openItem(list[next].id, { restart: true });
  }

  async function onEnded(el) {
    if (el !== playerEl() || !S.current) return;
    const it = S.current; S.playing = false; updateTransport();
    it.position = 0; const d = durNow() || it.duration || 0;
    const cached = S.detailCache[it.id]; if (cached) cached.position = 0;
    S.progress.suppress = true;
    if (S.mode === 'one') { try { el.currentTime = 0; } catch (e) { /* ignore */ } S.progress.suppress = false; el.play().catch(() => {}); return; }
    if (S.mode === 'order' && isLastInPlaylist()) { return; }
    await sleep(280);
    advance(1, true);
  }
  function isLastInPlaylist() { const list = playlistForCurrent(); if (!list.length || !S.current) return true; return list[list.length - 1].id === S.current.id; }

  // -------------------------- 歌词 --------------------------
  function lyricLineHtml(lines) {
    return lines.map((l, i) => `<div class="lyric-line" data-i="${i}" data-t="${Number(l.time) || 0}">${l.text ? esc(l.text) : '♪'}</div>`).join('');
  }
  async function loadLyrics(item) {
    if (!item) return;
    if (S.current && S.current.id === item.id) { S.lyrics = { lines: [], active: -1, source: null, file: null, raw: null }; }
    let data = null;
    try { data = await api('/api/lyrics/' + item.id); } catch (e) { data = null; }
    if (!S.current || S.current.id !== item.id) return;
    S.lyrics = { lines: (data && data.lines) || [], active: -1, source: data && data.source || null, file: data && data.file || null, raw: data && data.raw || null };
    if (S.page === 'stage' && S.current.kind !== 'video') renderStageLyrics();
    if (S.drawer.open && S.drawer.tab === 'lyrics') renderDrawer();
  }
  function renderStageLyrics() {
    const inner = $('#stageLyricsInner'); if (!inner) return;
    if (!S.current || S.current.kind === 'video') { inner.innerHTML = ''; return; }
    if (S.lyrics.lines.length) inner.innerHTML = lyricLineHtml(S.lyrics.lines);
    else if (S.lyrics.raw) inner.innerHTML = `<div class="lyrics-empty lyrics-raw" style="white-space:pre-wrap;text-align:left">${esc(S.lyrics.raw)}</div>`;
    else inner.innerHTML = '<div class="lyrics-empty">暂无歌词<br>将同名 <code>.lrc</code> 文件放在音频同目录后重新扫描，或把歌词写入文件标签。</div>';
    S.lyrics.active = -1; updateLyric(activeEl() ? activeEl().currentTime || 0 : 0);
  }
  function updateLyric(t) {
    const lines = S.lyrics.lines || []; if (!lines.length) return;
    let lo = 0; let hi = lines.length - 1; let idx = -1; const tt = t + 0.06;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (lines[mid].time <= tt) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
    if (idx === S.lyrics.active) return;
    S.lyrics.active = idx;
    const containers = [];
    const stage = $('#stageLyrics'); if (stage && !$('#stageLyrics').classList.contains('hidden')) containers.push({ scroll: stage, list: $('#stageLyricsInner') });
    const dbox = $('#lyricsDrawerBox'); if (dbox) containers.push({ scroll: dbox, list: $('.lyrics-list', dbox) || dbox });
    for (const c of containers) {
      if (!c.list) continue;
      $$('.lyric-line.active', c.list).forEach((x) => x.classList.remove('active'));
      if (idx < 0) continue;
      const el = c.list.querySelector(`.lyric-line[data-i="${idx}"]`);
      if (!el) continue;
      el.classList.add('active');
      try { const target = el.offsetTop - c.scroll.clientHeight / 2 + el.clientHeight / 2; if (typeof c.scroll.scrollTo === 'function') c.scroll.scrollTo({ top: Math.max(0, target), behavior: 'smooth' }); } catch (e) { /* ignore */ }
    }
  }

  // -------------------------- 详情缓存 / 轨道 / 字幕 --------------------------
  async function loadDetail(item) {
    if (!item) return null;
    try {
      const r = await api('/api/media/' + item.id);
      if (r && r.item) S.detailCache[item.id] = r.item;
    } catch (e) { return null; }
    const d = S.detailCache[item.id]; if (!d) return null;
    if (S.drawer.open && S.drawer.tab === 'info' && S.inspectId === item.id) renderDrawer();
    if (S.current && S.current.id === item.id) {
      if (d.status !== 'error') { populateAudioTracks(d); populateSubtitleOptions(d); }
      if (S.page === 'stage') renderStage(S.current);
    }
    return d;
  }

  function populateAudioTracks(d) {
    const sel = $('#audioTrackSelect'); if (!sel) return;
    const tracks = (d.tracks || []).filter((t) => t.type === 'audio');
    const ff = !!(S.health && S.health.ffmpeg && S.health.ffmpeg.ffmpeg);
    if (!tracks.length) { sel.classList.add('hidden'); sel.innerHTML = ''; return; }
    const multiple = tracks.length > 1;
    sel.innerHTML = tracks.map((t, i) => { const lang = t.languageName || t.language || ''; const label = `音轨 ${i + 1} · ${String(t.codecLong || t.codec || 'audio')}${lang ? ' · ' + lang : ''}${i === 0 ? '（原始）' : ''}`; const disabled = i > 0 && !ff ? ' disabled' : ''; return `<option value="${i}"${disabled}>${esc(label)}${i > 0 && !ff ? ' · 需 ffmpeg' : ''}</option>`; }).join('');
    sel.value = '0';
    sel.title = multiple ? '选择音轨：第一条为原始音轨，其余通过 ffmpeg 实时转码播放' : '该文件只有一条音频轨';
    sel.classList.toggle('hidden', !(d.kind === 'video' && multiple));
  }

  function populateSubtitleOptions(d) {
    const sel = $('#subtitleSelect'); if (!sel) return;
    const side = d.sidecarSubtitles || [];
    const emb = (d.tracks || []).filter((t) => t.type === 'subtitle');
    const ff = !!(S.health && S.health.ffmpeg && S.health.ffmpeg.ffmpeg);
    if (d.kind !== 'video') { sel.classList.add('hidden'); sel.innerHTML = ''; return; }
    const opts = ['<option value="">关闭字幕</option>'];
    for (const s of side) opts.push(`<option value="sidecar:${esc(s.name)}">外挂 · ${esc(s.name)}</option>`);
    for (const t of emb) {
      const bitmap = /pgs|vobsub|dvd_sub|dvb_sub|hdmv/i.test(String(t.codec || ''));
      const label = `内嵌 #${(t.index != null ? t.index : 0) + 1} · ${String(t.codec || 'text').toUpperCase()}${t.languageName || t.language ? ' · ' + (t.languageName || t.language) : ''}`;
      const disabled = !ff || bitmap;
      opts.push(`<option value="embedded:${t.index != null ? t.index : 0}"${disabled ? ' disabled' : ''}>${esc(label)}${bitmap ? ' · 图形字幕不可转换' : !ff ? ' · 需 ffmpeg' : ''}</option>`);
    }
    opts.push('<option value="local">从本地文件加载字幕…</option>');
    sel.innerHTML = opts.join(''); sel.value = '';
    sel.title = '选择字幕'; sel.classList.remove('hidden');
  }

  function detachSubtitle() {
    const cur = S.subs.current;
    if (cur) { try { if (cur.track && cur.track.remove) cur.track.remove(); if (S.subs.url) URL.revokeObjectURL(S.subs.url); } catch (e) { /* ignore */ } }
    S.subs.current = null; S.subs.url = null; S.subs.label = null; S.subs.value = '';
    const el = playerEl(); if (el && el.textTracks) { try { for (let i = 0; i < el.textTracks.length; i += 1) el.textTracks[i].mode = 'disabled'; } catch (e) { /* ignore */ } }
  }
  function attachSubtitleText(vtt, label) {
    detachSubtitle(); const el = playerEl(); if (!el) return;
    const blob = new Blob([vtt], { type: 'text/vtt;charset=utf-8' }); const url = URL.createObjectURL(blob);
    const track = document.createElement('track'); track.kind = 'subtitles'; track.label = label || '字幕'; track.srclang = 'zh'; track.src = url; track.default = true;
    track.addEventListener('load', () => { try { if (track.track) track.track.mode = 'showing'; } catch (e) { /* ignore */ } });
    track.addEventListener('error', () => toast('字幕解析失败：文件格式可能不受支持', 'error', 4200));
    el.appendChild(track);
    S.subs = { current: { track, url, label }, url, label };
    setTimeout(() => { try { if (S.subs.current && S.subs.current.track === track && track.track) track.track.mode = 'showing'; } catch (e) { /* ignore */ } }, 120);
  }
  async function onSubtitleChange() {
    const sel = $('#subtitleSelect'); if (!sel) return; const value = sel.value; const it = S.current; if (!it || !it.ref) return;
    if (!value) { detachSubtitle(); return; }
    if (value === 'local') { sel.value = S.subs.value || ''; const inp = $('#localSubInput'); if (inp) { inp.value = ''; inp.click(); } return; }
    try {
      let vtt; let label = '';
      if (value.startsWith('sidecar:')) { const name = value.slice('sidecar:'.length); vtt = await fetchText(`/api/subtitle/${encodeURIComponent(it.ref.token)}?kind=sidecar&name=${encodeURIComponent(name)}`); label = name; }
      else if (value.startsWith('embedded:')) { const idx = value.slice('embedded:'.length); vtt = await fetchText(`/api/subtitle/${encodeURIComponent(it.ref.token)}?kind=embedded&stream=${encodeURIComponent(idx)}`); label = `内嵌字幕 #${Number(idx) + 1}`; }
      else return;
      if (!S.current || S.current.id !== it.id) return;
      attachSubtitleText(vtt, label); S.subs.value = value; toast(`字幕已加载：${label}`, 'success', 2000);
    } catch (e) { sel.value = S.subs.value || ''; detachSubtitle(); toast('字幕加载失败：' + e.message, 'error', 5200); }
  }
  function normalizeNewlines(text) { return String(text).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n'); }
  function srtToVtt(text) {
    const src = normalizeNewlines(text).trim();
    const body = src.split('\n').map((line) => (/^\s*\d+\s*$/.test(line) ? line.trim() : line.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{1,3})/g, '$1.$2'))).join('\n');
    return `WEBVTT\n\n${body}\n`;
  }
  function assTimeToVtt(t) { const m = String(t).trim().match(/^(\d+):(\d{2}):(\d{2})[.:](\d{1,3})$/); if (!m) return '00:00:00.000'; return `${m[1].padStart(2, '0')}:${m[2]}:${m[3]}.${m[4].padEnd(3, '0')}`; }
  function assToVtt(text) {
    const lines = normalizeNewlines(text).split('\n'); const out = ['WEBVTT', '']; let inEvents = false;
    for (const raw of lines) {
      const line = raw.trim();
      if (/^\[events\]/i.test(line)) { inEvents = true; continue; }
      if (/^\[[^\]]+\]/.test(line)) { inEvents = false; continue; }
      if (!inEvents || !/^dialogue\s*:/i.test(line)) continue;
      const payload = line.slice(line.indexOf(':') + 1); const parts = payload.split(','); if (parts.length < 10) continue;
      const start = assTimeToVtt(parts[1]); const end = assTimeToVtt(parts[2]);
      const clean = parts.slice(9).join(',').replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').replace(/\\h/gi, ' ').replace(/<[^>]+>/g, '').trim();
      if (!clean) continue; out.push(`${start} --> ${end}`, clean, '');
    }
    return `${out.join('\n')}\n`;
  }
  function vttNormalize(text) { const t = normalizeNewlines(text); return /^\s*WEBVTT/.test(t) ? t : `WEBVTT\n\n${t}`; }
  function parseLrc(text) {
    const lines = []; let meta = {};
    for (const raw of normalizeNewlines(text).split('\n')) {
      const line = raw.trim(); if (!line) continue;
      const mm = line.match(/^\[([a-zA-Z]+):([^\]]*)\]$/); if (mm) { meta[mm[1].toLowerCase()] = mm[2].trim(); continue; }
      const stamps = []; const re = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g; let m; let last = 0;
      while ((m = re.exec(line))) { stamps.push({ time: Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number('0.' + m[3]) : 0), end: re.lastIndex }); last = re.lastIndex; }
      if (!stamps.length) continue; const txt = line.slice(last).trim();
      for (const s of stamps) lines.push({ time: s.time, text: txt });
    }
    lines.sort((a, b) => a.time - b.time);
    return { lines, meta };
  }
  async function onLocalSubtitleFile(file) {
    if (!file || !S.current) return;
    if (file.size > 5 * 1024 * 1024) { toast('字幕文件过大（超过 5MB）', 'warn'); return; }
    let text = '';
    try { text = await file.text(); } catch (e) { toast('读取字幕文件失败', 'error'); return; }
    const lower = String(file.name || '').toLowerCase(); const it = S.current;
    if (lower.endsWith('.lrc')) {
      const parsed = parseLrc(text); if (!parsed.lines.length) { toast('歌词文件中没有可识别的时间轴', 'warn', 4200); return; }
      S.lyrics = { lines: parsed.lines, active: -1, source: 'local', file: file.name, raw: null };
      if (S.page === 'stage' && it.kind !== 'video') renderStageLyrics(); if (S.drawer.open && S.drawer.tab === 'lyrics') renderDrawer();
      toast(`已加载歌词：${file.name}`, 'success', 2400); return;
    }
    let vtt; let format = '';
    if (lower.endsWith('.vtt')) { vtt = vttNormalize(text); format = 'VTT'; }
    else if (lower.endsWith('.ass') || lower.endsWith('.ssa')) { vtt = assToVtt(text); format = 'ASS/SSA → VTT'; }
    else { vtt = srtToVtt(text); format = 'SRT → VTT'; }
    if (!/-->/.test(vtt)) { toast('字幕文件中没有可识别的时间轴', 'warn', 4200); return; }
    S.localSubtitle = { name: file.name, vtt };
    attachSubtitleText(vtt, file.name);
    const sel = $('#subtitleSelect');
    if (sel) {
      let opt = sel.querySelector('option[value="local"]'); if (!opt) { opt = document.createElement('option'); opt.value = 'local'; sel.appendChild(opt); }
      opt.textContent = `本地 · ${file.name}`; sel.value = 'local';
    }
    S.subs.value = 'local';
    toast(`已加载本地字幕：${file.name}（${format}）`, 'success', 2800);
  }

  // -------------------------- 备用音轨 --------------------------
  function resetAltAudio() {
    const a = S.altAudio; if (a && a.el) { try { a.el.pause(); a.el.removeAttribute('src'); a.el.load(); } catch (e) { /* ignore */ } }
    S.altAudio = { el: null, active: false, ordinal: 0, offset: 0, lastSync: 0, token: null };
    const sel = $('#audioTrackSelect'); if (sel) sel.value = '0';
    const el = playerEl(); if (el) el.muted = !!S.muted;
  }
  function altUrl(token, ordinal, t) { return `/api/audio-track/${encodeURIComponent(token)}?track=${ordinal}&t=${Math.max(0, t).toFixed(3)}`; }
  function startAltAudio(ordinal, t0) {
    resetAltAudio(); const it = S.current; if (!it || it.kind !== 'video' || !it.ref) return;
    if (!(S.health && S.health.ffmpeg && S.health.ffmpeg.ffmpeg)) { toast('未检测到 ffmpeg，无法切换到备用音轨', 'warn', 4200); const sel = $('#audioTrackSelect'); if (sel) sel.value = '0'; return; }
    const el = new Audio(); el.preload = 'auto'; el.src = altUrl(it.ref.token, ordinal, t0);
    S.altAudio = { el, active: true, ordinal, offset: t0, lastSync: Date.now(), token: it.ref.token };
    const v = playerEl(); if (v) v.muted = true;
    el.volume = clamp(S.volume, 0, 1); el.muted = !!S.muted; el.playbackRate = S.speed;
    el.addEventListener('error', () => { if (S.altAudio.el !== el) return; toast('备用音轨加载失败，已恢复原始音轨', 'error', 4500); const sel = $('#audioTrackSelect'); if (sel) sel.value = '0'; resetAltAudio(); applyVolume(); });
    el.addEventListener('ended', () => { if (S.altAudio.el === el && v && !v.ended && S.playing) resyncAlt(v.currentTime || 0); });
    el.play().catch(() => {});
    toast(`已切换至音轨 ${ordinal + 1}（ffmpeg 实时转码）`, 'success', 2400);
  }
  function resyncAlt(t) {
    const a = S.altAudio; if (!a.active || !a.el || !a.token) return;
    a.offset = t; a.lastSync = Date.now(); const el = a.el; el.src = altUrl(a.token, a.ordinal, t); el.load(); el.volume = clamp(S.volume, 0, 1); el.muted = !!S.muted; el.playbackRate = S.speed;
    if (S.playing) el.play().catch(() => {});
  }
  function syncAltDrift(t) {
    const a = S.altAudio; if (!a.active || !a.el) return; if (a.el.readyState < 2) return; if (Date.now() - a.lastSync < 1500) return;
    const expected = t - a.offset; if (expected < 0) return; if (Math.abs(a.el.currentTime - expected) > 0.55) resyncAlt(t);
  }
  function onAudioTrackChange() {
    const sel = $('#audioTrackSelect'); if (!sel) return; const it = S.current; if (!it || it.kind !== 'video') return;
    const ordinal = Number(sel.value) || 0;
    if (ordinal === 0) { resetAltAudio(); applyVolume(); toast('已切回原始音轨', 'success', 1800); return; }
    startAltAudio(ordinal, (playerEl() && playerEl().currentTime) || 0);
  }

  // -------------------------- 截图 / 全屏 --------------------------
  async function takeScreenshot() {
    const it = S.current; const el = playerEl(); if (!it || it.kind !== 'video' || !el) return;
    if (!el.videoWidth || !el.videoHeight) { toast('画面尚未就绪，请稍候再试', 'warn', 2600); return; }
    try {
      const canvas = document.createElement('canvas'); canvas.width = el.videoWidth; canvas.height = el.videoHeight;
      canvas.getContext('2d').drawImage(el, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('生成截图失败'))), 'image/png'));
      const name = `${(it.title || it.fileName).replace(/[\\/:*?"<>|]/g, '_')} - 截图 ${fmtClock(el.currentTime || 0).replace(/:/g, '-')}.png`;
      const d = desktop();
      if (d && d.saveFile) { const buf = await blob.arrayBuffer(); const r = await d.saveFile({ defaultName: name, buffer: new Uint8Array(buf) }); if (r && r.saved) toast('截图已保存：' + (r.path || name), 'success', 3200); return; }
      const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('截图已保存', 'success', 2400);
    } catch (e) { toast('截图失败：' + (e.message || e), 'error', 4600); }
  }
  async function toggleFullscreen() {
    const it = S.current; if (!it || it.kind !== 'video') return;
    const shell = $('#videoShell'); if (!shell) return;
    try {
      if (document.fullscreenElement) { await document.exitFullscreen(); }
      else if (shell.requestFullscreen) { await shell.requestFullscreen(); }
    } catch (e) { toast('无法进入全屏：' + (e.message || e), 'warn', 3000); }
  }

  // -------------------------- 收藏 / 导出 --------------------------
  async function toggleFavorite(item) {
    if (!item || item.status === 'error') return;
    try {
      const r = await api(`/api/media/${item.id}/favorite`, { method: 'POST', body: { favorite: !item.favorite } });
      const fav = !!r.favorite;
      item.favorite = fav;
      if (S.detailCache[item.id]) S.detailCache[item.id].favorite = fav;
      if (S.current && S.current.id === item.id) S.current.favorite = fav;
      const inList = S.items.find((x) => x.id === item.id); if (inList) inList.favorite = fav;
      if (S.view === 'favorites' && !fav) await refreshLibrary(); else renderList();
      updateNowPlayingUI(); if (S.drawer.open) renderDrawer(); updateCounts();
      toast(fav ? '已加入收藏' : '已取消收藏', 'success', 1600);
    } catch (e) { toast('收藏操作失败：' + e.message, 'error', 4600); }
  }

  function downloadBlob(blob, filename) { const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000); }

  async function saveExportFile(filename, content, contentType) {
    const d = desktop();
    if (d && d.saveFile) { const r = await d.saveFile({ defaultName: filename, content }); if (r && r.saved) toast('已导出：' + (r.path || filename), 'success', 3600); else if (r && r.canceled) toast('已取消导出', 'info', 1800); return; }
    downloadBlob(new Blob([content], { type: contentType || 'application/octet-stream' }), filename);
    toast('已导出：' + filename, 'success', 2800);
  }
  async function doExport(format, ids) {
    let body;
    if (ids && ids.length) body = { format, scope: 'current', ids };
    else if (S.view === 'history') { if (!S.items.length) { toast('没有可导出的记录', 'warn'); return; } body = { format, scope: 'all', ids: S.items.map((x) => x.id) }; }
    else {
      const f = {};
      if (S.view === 'video') f.kind = 'video'; else if (S.view === 'audio') f.kind = 'audio'; else if (S.view === 'favorites') f.favorite = true;
      if (S.rootId) f.rootId = S.rootId; if (S.q) f.q = S.q;
      body = { format, scope: 'all', filters: f };
    }
    const r = await api('/api/export', { method: 'POST', body });
    await saveExportFile(r.filename, r.content, r.contentType);
  }
  function openExportModal() {
    if (!S.items.length && S.view !== 'all') { toast('当前视图没有可导出的记录', 'warn'); return; }
    const scopeText = S.view === 'history' ? `最近播放（${S.items.length} 条）` : S.q ? `当前搜索结果（${S.total} 条）` : S.rootId ? `文件夹「${esc((findRoot(S.rootId) || {}).label || '')}」` : S.view === 'favorites' ? '我的收藏' : S.view === 'video' ? '全部视频' : S.view === 'audio' ? '全部音频' : '整个媒体库';
    openModal({
      title: '导出解析结果', iconName: 'download',
      html: `<p>将 <b>${scopeText}</b> 导出为文件，包含时长、编码、分辨率、采样率、标签等完整解析信息。</p><div class="field"><span class="lbl">导出格式</span><select id="exportFormat"><option value="json">JSON · 完整结构化数据</option><option value="csv">CSV · 表格（Excel 可直接打开）</option></select></div><div class="note" style="margin-top:12px">JSON 适合备份与二次处理；CSV 使用中文列名并带 UTF-8 BOM。</div>`,
      buttons: [{ label: '取消', class: 'ghost', onClick: () => true }, { label: '导出', class: 'primary', onClick: async ({ body }) => { const fmt = ($('#exportFormat', body) || {}).value || 'json'; await doExport(fmt); return true; } }],
    });
  }

  // -------------------------- 设置 --------------------------
  function settingsBodyHtml() {
    if (!S.health) return '<div class="error-box"><b>无法连接本地服务</b>请重新启动 MeowParse。</div>';
    const st = S.health.ffmpeg || {};
    const arch = S.archive || {};
    // ── 外观主题 ──
    let html = `<div class="set-section"><div class="set-title">${ic('globe')}<span>界面语言</span></div>
      <div class="theme-options language-options" role="group" aria-label="语言设置">
        <button type="button" class="theme-option${S.language === 'zh-CN' ? ' active' : ''}" data-language-choice="zh-CN" aria-pressed="${S.language === 'zh-CN'}">
          <span class="theme-preview language"><i>中</i><i>A</i><i>文</i></span><b>简体中文</b><small>中文界面</small><span class="theme-check">${ic('check')}</span>
        </button>
        <button type="button" class="theme-option${S.language === 'en-US' ? ' active' : ''}" data-language-choice="en-US" aria-pressed="${S.language === 'en-US'}">
          <span class="theme-preview language"><i>A</i><i>B</i><i>C</i></span><b>English</b><small>English interface</small><span class="theme-check">${ic('check')}</span>
        </button>
      </div><div class="set-hint">语言切换立即生效并保存；下次启动继续使用所选语言。</div></div>`;
    html += `<div class="set-section"><div class="set-title">${ic('sun')}<span>外观主题</span></div>
      <div class="theme-options" role="group" aria-label="主题设置">
        <button type="button" class="theme-option${S.theme === 'light' ? ' active' : ''}" data-theme-choice="light" aria-pressed="${S.theme === 'light'}">
          <span class="theme-preview light"><i></i><i></i><i></i></span><b>浅色主题</b><small>明亮、清爽的默认外观</small><span class="theme-check">${ic('check')}</span>
        </button>
        <button type="button" class="theme-option${S.theme === 'dark' ? ' active' : ''}" data-theme-choice="dark" aria-pressed="${S.theme === 'dark'}">
          <span class="theme-preview dark"><i></i><i></i><i></i></span><b>黑色主题</b><small>低亮度深色界面，适合夜间</small><span class="theme-check">${ic('check')}</span>
        </button>
        <button type="button" class="theme-option${S.theme === 'system' ? ' active' : ''}" data-theme-choice="system" aria-pressed="${S.theme === 'system'}">
          <span class="theme-preview system"><i></i><i></i><i></i></span><b>跟随系统</b><small>随系统外观自动切换</small><span class="theme-check">${ic('check')}</span>
        </button>
      </div><div class="set-hint">切换立即生效并保存；下次启动继续使用所选主题。</div></div>`;
    // ── 归档设置 ──
    html += `<div class="set-section"><div class="set-title">${ic('archive')}<span>文件自动归档</span></div>
      <div class="field" style="margin-top:0"><span class="lbl">归档根目录</span><div class="archive-root-row"><input type="text" id="setArchiveRoot" value="${esc(arch.root || '')}" spellcheck="false" autocomplete="off" placeholder="例如 C:\\Users\\你的用户名\\Downloads"><button class="btn ghost small" type="button" id="btnSetArchiveBrowse" style="height:40px;flex:none">${ic('folder')}<span>浏览…</span></button></div><span class="hint">默认使用系统下载目录。更换后立即生效，拖拽归档与「下载并归档」都会使用新目录。</span></div>
      <div class="archive-mode-row"><span class="lbl" style="font-size:12px;font-weight:600;color:var(--muted)">拖入后的处理方式</span><div class="archive-mode-options" role="group" aria-label="归档方式">
        <button type="button" class="mode-option${arch.mode !== 'copy' ? ' active' : ''}" data-archive-mode="move" aria-pressed="${arch.mode !== 'copy'}"><b>移动</b><small>把源文件移入同名文件夹（默认）</small></button>
        <button type="button" class="mode-option${arch.mode === 'copy' ? ' active' : ''}" data-archive-mode="copy" aria-pressed="${arch.mode === 'copy'}"><b>复制</b><small>保留源文件，另存一份到归档目录</small></button>
      </div></div>
      <div class="archive-current">${ic('folder-open')}<span>当前归档路径：</span><code id="setArchiveCurrent">${esc(arch.root || '—')}</code></div>
      <div class="archive-actions"><button class="btn primary small" type="button" data-settings-action="save-archive">${ic('check')}<span>保存归档设置</span></button><button class="btn ghost small" type="button" data-settings-action="pick-archive">${ic('upload')}<span>选择文件归档</span></button><button class="btn ghost small" type="button" data-settings-action="open-archive">${ic('folder-open')}<span>打开归档目录</span></button></div>
      <div class="set-hint">拖拽 mp4 / mkv / mov / flv / mp3 / flac / m4a / wav 等文件到主窗口即可自动归档；每个文件生成同名文件夹，同名文件不会覆盖。${arch.ffmpeg ? '视频归档后还会自动提取首帧缩略图。' : '（未检测到 ffmpeg，本地视频首帧缩略图暂不可用）'}</div></div>`;
    // ── 解析组件 ──
    const rows = [
      ['版本', `MeowParse ${esc(S.health.version || '')}`],
      ['解析引擎', st.ffprobe ? 'ffprobe · 完整解析' : '内置解析器 · 部分字段缺失'],
      ['ffprobe', st.ffprobe ? `可用 · ${esc(st.ffprobeVersion || '')}` : '未找到（不影响播放与基本解析）'],
      ['ffmpeg', st.ffmpeg ? `可用 · ${esc(st.ffmpegVersion || '')}` : '未找到（提取、裁剪、缩略图、波形不可用）'],
      ['数据库', esc(S.health.db && S.health.db.engine || '')],
      ['数据目录', `<span class="mono" style="font-size:11.5px">${esc(S.health.dataDir || '')}</span>`],
      ['默认输出目录', `<span class="mono" style="font-size:11.5px">${esc(S.health.defaultOutputDir || '')}</span>`],
    ];
    html += `<div class="set-section"><div class="set-title">${ic('info')}<span>解析组件</span></div><div class="d-card">${rows.map(([k, v]) => `<div class="kv"><span class="kv-k">${esc(k)}</span><span class="kv-v">${v}</span></div>`).join('')}</div>`;
    html += `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="btn ghost small" type="button" data-settings-action="open-data">${ic('folder')}<span>打开数据目录</span></button><button class="btn ghost small" type="button" data-settings-action="open-output">${ic('folder')}<span>打开输出目录</span></button></div>`;
    if (st.installGuide && st.installGuide.length) html += `<div class="note" style="margin-top:12px"><b>完善解析与处理能力：</b><br>${st.installGuide.map((l) => esc(l)).join('<br>')}</div>`;
    html += '</div>';
    return html;
  }
  function openExternalPath(p) { const d = desktop(); if (d && d.openPath) { d.openPath(p).catch(() => {}); } else { toast(p || '路径不可用', 'info', 5000); } }
  async function openSettings() {
    await loadHealth();
    const m = openModal({
      title: '设置', iconName: 'settings', wide: true, html: `<div id="settingsBody" class="settings-body">${settingsBodyHtml()}</div>`,
      buttons: [
        { label: '关闭', class: 'ghost', onClick: () => true },
        { label: '重新检测 ffmpeg', class: 'soft', onClick: async () => { try { await api('/api/system/rescan-ffmpeg', { method: 'POST' }); await loadHealth(); const sb = $('#settingsBody', m.body); if (sb) sb.innerHTML = settingsBodyHtml(); toast('已重新检测解析组件', 'success', 2200); } catch (e) { toast('重新检测失败：' + e.message, 'error', 4200); } return false; } },
      ],
    });
    m.body.addEventListener('click', async (e) => {
      const lg = e.target.closest('[data-language-choice]'); if (lg) { const val = lg.dataset.languageChoice; $$('[data-language-choice]', m.body).forEach((b) => { const on = b.dataset.languageChoice === val; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }); await saveLanguage(val); return; }
      const th = e.target.closest('[data-theme-choice]'); if (th) { const val = th.dataset.themeChoice; applyTheme(val, { persist: true }); S._themeTouched = true; $$('[data-theme-choice]', m.body).forEach((b) => { const on = b.dataset.themeChoice === val; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }); const hint = $('#themeHint'); if (hint) hint.textContent = THEME_LABEL[val]; saveTheme(val); return; }
      const am = e.target.closest('[data-archive-mode]'); if (am) { const val = am.dataset.archiveMode; $$('[data-archive-mode]', m.body).forEach((b) => { const on = b.dataset.archiveMode === val; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }); S.archive.mode = val; await saveArchiveConfig({ archiveMode: val }, `归档方式已切换为：${val === 'copy' ? '复制（保留源文件）' : '移动'}`).catch(() => {}); return; }
      const b = e.target.closest('[data-settings-action]'); if (!b) { const inp = e.target.closest('#setArchiveRoot'); return; }
      const act = b.dataset.settingsAction;
      if (act === 'open-data') openExternalPath(S.health && S.health.dataDir);
      else if (act === 'open-output') openExternalPath(S.health && S.health.defaultOutputDir);
      else if (act === 'open-archive') openExternalPath(S.archive.root);
      else if (act === 'pick-archive') { m.close(); await pickArchiveFiles(); }
      else if (act === 'save-archive') {
        const inp = $('#setArchiveRoot', m.body); const val = (inp && inp.value || '').trim();
        if (!val) { toast('请填写归档目录路径', 'warn', 2600); return; }
        b.disabled = true;
        try { await saveArchiveConfig({ archiveRoot: val }, `归档目录已更新并立即生效`); const cur = $('#setArchiveCurrent', m.body); if (cur) cur.textContent = S.archive.root; renderArchiveDir(); } catch (err) { /* toast 已显示 */ } finally { b.disabled = false; }
      }
    });
    m.body.addEventListener('change', async (e) => {
      if (e.target && e.target.id === 'setArchiveRoot') {
        const val = (e.target.value || '').trim(); if (!val) return;
        try { await saveArchiveConfig({ archiveRoot: val }); const cur = $('#setArchiveCurrent', m.body); if (cur) cur.textContent = S.archive.root; toast('归档目录已更新并立即生效', 'success', 2400); } catch (err) { /* toast 已显示 */ }
      }
    });
    const br = $('#btnSetArchiveBrowse', m.body); if (br) br.addEventListener('click', async () => {
      const d = desktop();
      if (!d || !d.pickFolder) { toast('请直接输入归档目录路径', 'info', 2600); return; }
      try { const p = await d.pickFolder(); if (p) { const inp = $('#setArchiveRoot', m.body); if (inp) inp.value = p; await saveArchiveConfig({ archiveRoot: p }, '归档目录已更新并立即生效'); const cur = $('#setArchiveCurrent', m.body); if (cur) cur.textContent = S.archive.root; renderArchiveDir(); } } catch (err) { /* toast 已显示 */ }
    });
  }

  // -------------------------- 抽屉 --------------------------
  function inspectItem() {
    if (S.inspectId != null) { const it = S.detailCache[S.inspectId] || findItem(S.inspectId); if (it) return it; }
    return S.current || null;
  }
  function openDrawer(tab, opts = {}) {
    if (!opts.keepInspect) { S.inspectId = S.current ? S.current.id : null; S._inspectFromLinks = false; }
    if (tab) S.drawer.tab = tab;
    S.drawer.open = true;
    const d = $('#drawer'); d.classList.add('open'); d.setAttribute('aria-hidden', 'false');
    if (tab === 'jobs') { refreshJobs(); refreshLinkTasks(); }
    if (tab !== 'links') $('#scrim').classList.remove('hidden');
    renderDrawer();
  }
  function closeDrawer() { S.drawer.open = false; const d = $('#drawer'); d.classList.remove('open'); d.setAttribute('aria-hidden', 'true'); $('#scrim').classList.add('hidden'); }
  function setDrawerTab(tab) { S.drawer.tab = tab; renderDrawer(); }
  function openInfo(id) { S.inspectId = id; S._inspectFromLinks = false; openDrawer('info', { keepInspect: true }); const it = findItem(id); if (it) loadDetail(it); }

  /** 打开「任务」抽屉并立即刷新（这是顶部「任务」按钮的唯一入口）。 */
  async function openJobsDrawer() {
    openDrawer('jobs', { keepInspect: true });
    await Promise.allSettled([refreshJobs(), refreshLinkTasks()]);
    if (S.jobs.some((j) => j.status === 'running' || j.status === 'queued')) ensureJobsPolling();
  }

  function renderDrawer() {
    $$('#drawerTabs .dtab').forEach((b) => b.classList.toggle('active', b.dataset.tab === S.drawer.tab));
    const body = $('#drawerBody'); if (!body) return;
    if (S.drawer.tab === 'info') renderInfoTab(body);
    else if (S.drawer.tab === 'lyrics') renderLyricsTab(body);
    else if (S.drawer.tab === 'tools') renderToolsTab(body);
    else if (S.drawer.tab === 'links') renderLinkTasks();
    else renderLinkTasks();
    updateJobBadges();
  }

  function dSection(title, iconName, content) { return `<div class="d-section"><div class="d-section-title">${ic(iconName)}<span>${esc(title)}</span></div>${content}</div>`; }
  /** 右侧抽屉：解析结果详情（点击结果卡片时使用，与媒体库条目互不影响） */
  function renderResultDrawer(body) {
    const r = (S.results || []).find((x) => x.id === S.inspectId);
    if (!r) { body.innerHTML = '<div class="hint-box">请选择一条解析结果。</div>'; return; }
    if (r.status !== 'ok' || !r.info) {
      body.innerHTML = `<div class="d-hero"><div class="d-hero-art">${ic('alert')}</div><div class="d-hero-info"><div class="d-title">解析失败</div><div class="d-sub">${esc(r.error || '未知错误')}</div></div></div><div class="d-actions"><button class="btn primary small" type="button" data-result-action="retry" data-result-id="${esc(r.id)}">${ic('retry')}<span>重试</span></button></div>${auditHtml(r.audit)}`;
      return;
    }
    const info = r.info;
    const meta = resultMetaList(info).map((m) => `<span class="rm"><i>${esc(m.k)}</i>${esc(m.v)}</span>`).join('');
    const rows = [
      ['标题', info.title], ['作者 / UP 主', info.uploader], ['站点', info.site], ['类型', info.isImagePost ? `${info.hasLive ? '实况图文' : '图文'} · ${info.imageCount || (info.images || []).length} 张${info.hasLive ? '（实况 ' + (info.liveCount || (info.images || []).filter((x) => x.live).length) + ' 个）' : ''}` : (info.isAudioOnly ? '音频' : '视频')], ['时长', info.duration ? `${fmtClock(info.duration)}（${fmtDuration(info.duration)}）` : ''],
      ['分辨率', info.resolution || (info.width && info.height ? `${info.width} × ${info.height}` : '')], ['帧率', info.fps ? `${Math.round(info.fps)} fps` : ''],
      ['视频编码', info.videoCodec], ['音频编码', info.audioCodec], ['播放量', info.viewCount ? Number(info.viewCount).toLocaleString() : ''], ['发布日期', info.uploadDate || ''], ['页面地址', r.url], ['直链', info.directUrl || ''],
    ];
    const choices = (info.videoChoices || []).map((c) => `<option value="${esc(c.formatId)}"${c.formatId === info.defaultFormat ? ' selected' : ''}>${esc(c.label)}</option>`).join('');
    const audioChoices = (info.audioChoices || []).map((c) => `<option value="${esc(c.formatId)}"${c.formatId === info.defaultAudioFormat ? ' selected' : ''}>${esc(c.label)}</option>`).join('');
    let html = `<div class="d-hero"><div class="d-hero-art result-d-hero"><span class="hero-fallback-ic">${ic(info.isImagePost ? 'image' : info.isAudioOnly ? 'music' : 'film')}</span>${(r.localThumbUrl || r.thumbnailUrl) ? `<img src="${esc(r.localThumbUrl || r.thumbnailUrl)}" alt="">` : ''}</div><div class="d-hero-info"><div class="d-title">${esc(info.title || '未命名')}</div><div class="d-sub">${esc([info.site, info.uploader].filter(Boolean).join(' · '))}</div></div></div>`;
    html += `<div class="d-actions">${info.isImagePost ? `<button class="btn primary small" type="button" data-result-action="save" data-result-id="${esc(r.id)}">${ic('download')}<span>保存作品（图片 / 视频）</span></button><button class="btn soft small" type="button" data-result-action="gallery" data-result-id="${esc(r.id)}">${ic('image')}<span>查看图集</span></button><button class="btn ghost small" type="button" data-result-action="export-image" data-result-id="${esc(r.id)}">${ic('download')}<span>导出到本地</span></button><button class="btn ghost small" type="button" data-result-action="copy-title" data-result-id="${esc(r.id)}">${ic('copy')}<span>复制标题</span></button><button class="btn ghost small" type="button" data-result-action="copy-url" data-result-id="${esc(r.id)}">${ic('link')}<span>复制链接</span></button>` : `<button class="btn primary small" type="button" data-result-action="download" data-result-id="${esc(r.id)}">${ic('download')}<span>加入下载队列</span></button><button class="btn soft small" type="button" data-result-action="archive" data-result-id="${esc(r.id)}">${ic('archive')}<span>下载并归档</span></button><button class="btn ghost small" type="button" data-result-action="export-file" data-result-id="${esc(r.id)}">${ic('download')}<span>导出到本地</span></button><button class="btn ghost small" type="button" data-result-action="copy-title" data-result-id="${esc(r.id)}">${ic('copy')}<span>复制标题</span></button><button class="btn ghost small" type="button" data-result-action="copy-url" data-result-id="${esc(r.id)}">${ic('link')}<span>复制链接</span></button>${info.directUrl ? `<button class="btn ghost small" type="button" data-result-action="copy-direct" data-result-id="${esc(r.id)}">${ic('copy')}<span>复制直链</span></button>` : ''}`}</div>`;
    html += `<div class="result-metas" style="margin:10px 0 4px">${meta}</div>`;
    html += dSection('解析详情', 'info', kvRows(rows));
    if (info.description) html += dSection('简介', 'lyrics', `<div class="desc-box">${esc(info.description)}</div>`);
    if (choices || audioChoices) html += dSection('下载格式', 'download', `<div class="d-card" style="padding:10px 12px"><div class="field" style="margin:0 0 8px"><span class="lbl">视频清晰度</span><select id="drawerVideoFormat" class="select" style="width:100%;max-width:100%">${choices || '<option value="">—</option>'}</select></div><div class="field" style="margin:0"><span class="lbl">音频音质</span><select id="drawerAudioFormat" class="select" style="width:100%;max-width:100%">${audioChoices || '<option value="">—</option>'}</select></div></div>`);
    html += dSection('校验过程', 'check', auditHtml(r.audit));
    html += dSection('缩略图来源', 'image', `<div class="note" style="margin:0">${r.localThumbUrl ? '已自动提取并缓存到本机的封面 / 开头画面' : '当前使用站点封面；若站点未提供封面，则尝试从视频开头画面提取'}</div>`);
    body.innerHTML = html;
  }
  function kvRows(rows) { return `<div class="d-card">${rows.map(([k, v, cls]) => `<div class="kv"><span class="kv-k">${esc(k)}</span>${v !== '' && v != null ? `<span class="kv-v ${cls || ''}">${esc(String(v))}</span>` : '<span class="kv-v empty">—</span>'}</div>`).join('')}</div>`; }
  function trackItemHtml(tr, i) {
    const typeName = tr.type === 'video' ? '视频' : tr.type === 'audio' ? '音频' : '字幕';
    const iconName = tr.type === 'video' ? 'film' : tr.type === 'audio' ? 'music' : 'lyrics';
    const parts = [];
    if (tr.codecLong || tr.codec) parts.push(tr.codecLong || tr.codec);
    if (tr.type === 'video') { if (tr.width && tr.height) parts.push(`${tr.width}×${tr.height}`); if (tr.fps) parts.push(fmtFps(tr.fps)); }
    if (tr.type === 'audio') { if (tr.channels) parts.push(fmtChannels(tr.channels)); if (tr.sampleRate) parts.push(fmtHz(tr.sampleRate)); if (tr.bitsPerSample) parts.push(`${tr.bitsPerSample} bit`); }
    if (tr.language || tr.languageName) parts.push(tr.languageName || tr.language);
    return `<div class="track-item"><div class="track-idx">${ic(iconName)}</div><div class="track-main"><div class="track-title">${typeName} #${(tr.index != null ? tr.index : i) + 1}${tr.title ? ' · ' + esc(tr.title) : ''}</div><div class="track-sub">${esc(parts.join(' · ') || '—')}</div></div>${tr.default ? '<span class="chip-mini">默认</span>' : ''}</div>`;
  }

  function renderInfoTab(body) {
    if (S._inspectFromLinks) { renderResultDrawer(body); return; }
    const it = inspectItem();
    if (!it) { body.innerHTML = '<div class="hint-box">选择媒体后可在这里查看详细参数。</div>'; return; }
    const d = S.detailCache[it.id] || it; const err = d.status === 'error';
    const title = err ? d.fileName : (d.title || d.fileName); const sub = err ? '无法解析该文件' : (d.artist || d.fileName);
    const heroImg = (d.coverUrl && !err) ? d.coverUrl : (!err && d.kind === 'video' ? `/api/media/${d.id}/frame` : '');
    let html = `<div class="d-hero"><div class="d-hero-art"><span class="hero-fallback-ic">${ic(err ? 'alert' : d.kind === 'video' ? 'film' : 'music')}</span>${heroImg ? `<img src="${esc(heroImg)}" alt="">` : ''}</div><div class="d-hero-info"><div class="d-title">${esc(title)}</div><div class="d-sub">${esc(sub)}${d.album ? ' · ' + esc(d.album) : ''}</div></div></div>`;
    html += `<div class="d-actions">${err ? '' : `<button class="btn soft small" type="button" data-daction="fav">${ic(it.favorite ? 'heart-fill' : 'heart')}<span>${it.favorite ? '已收藏' : '收藏'}</span></button><button class="btn soft small" type="button" data-daction="export-media">${ic('download')}<span>导出到本地</span></button><button class="btn ghost small danger-ghost" type="button" data-daction="delete-media">${ic('trash')}<span>删除到回收站</span></button>`}<button class="btn ghost small" type="button" data-daction="export-one">${ic('download')}<span>导出 JSON</span></button></div>`;
    if (err) html += `<div class="error-box"><b>解析失败</b>${esc(d.error || '未知错误')}</div>`;
    const engineLabel = d.probeEngine === 'ffprobe' ? 'ffprobe · 完整解析' : d.probeEngine ? '内置解析器 · 部分字段缺失' : '';
    html += dSection('概览', 'info', kvRows([
      ['类型', d.kind === 'video' ? '视频' : '音频'], ['时长', d.duration ? `${fmtClock(d.duration)}（${fmtDuration(d.duration)}）` : ''], ['文件大小', fmtSize(d.size || 0)],
      ['容器格式', d.container || ''], ['总码率', fmtBitrate(d.bitrate)], ['解析引擎', engineLabel], ['轨道数量', d.tracks && d.tracks.length ? `${d.tracks.length} 条` : ''], ['相对路径', d.rel || '', 'mono'], ['添加时间', fmtDate(d.addedAt)],
    ]));
    if (d.kind === 'video' || d.videoCodec || d.width) {
      html += dSection('视频参数', 'film', kvRows([
        ['视频编码', d.videoCodec || ''], ['分辨率', d.width && d.height ? `${d.width} × ${d.height}` : ''], ['帧率', fmtFps(d.fps)], ['视频码率', fmtBitrate(d.vBitrate)], ['像素格式', d.pixFmt || ''], ['色彩空间', d.colorSpace || ''], ['旋转角度', d.rotation ? `${d.rotation}°` : ''],
      ]));
    }
    if (d.kind === 'audio' || d.audioCodec || d.sampleRate) {
      html += dSection('音频参数', 'music', kvRows([
        ['音频编码', d.audioCodec || ''], ['采样率', d.sampleRate ? `${Number(d.sampleRate).toLocaleString()} Hz（${fmtHz(d.sampleRate)}）` : ''], ['声道', fmtChannels(d.channels)], ['位深', d.bitsPerSample ? `${d.bitsPerSample} bit` : ''], ['音频码率', fmtBitrate(d.aBitrate)],
      ]));
    }
    const tagRows = [['标题', d.title], ['歌手 / 演员', d.artist], ['专辑', d.album], ['专辑艺术家', d.albumArtist], ['年份', d.year], ['流派', d.genre], ['曲目号', d.track], ['注释', d.comment], ['作曲', d.composer]];
    if (tagRows.some((r) => r[1])) html += dSection('媒体标签', 'lyrics', kvRows(tagRows));
    const tracks = d.tracks || [];
    if (tracks.length) html += dSection('轨道', 'equalizer', `<div class="d-card">${tracks.map((tr, i) => trackItemHtml(tr, i)).join('')}</div>`);
    const subs = tracks.filter((x) => x.type === 'subtitle'); const side = d.sidecarSubtitles || [];
    if (subs.length || side.length) {
      let sb = '';
      subs.forEach((tr) => { sb += `<div class="track-item"><div class="track-idx">${ic('lyrics')}</div><div class="track-main"><div class="track-title">内嵌字幕 · ${esc(String(tr.codec || 'text').toUpperCase())}</div><div class="track-sub">${esc(tr.languageName || tr.language || '未知语言')}${tr.title ? ' · ' + esc(tr.title) : ''}</div></div>${tr.default ? '<span class="chip-mini">默认</span>' : ''}</div>`; });
      side.forEach((s) => { sb += `<div class="track-item"><div class="track-idx">${ic('lyrics')}</div><div class="track-main"><div class="track-title">外挂字幕 · ${esc(s.name)}</div><div class="track-sub">播放时可在字幕菜单选择</div></div><span class="chip-mini gray">${esc(String(s.ext || '').toUpperCase())}</span></div>`; });
      html += dSection('字幕', 'lyrics', `<div class="d-card">${sb}</div>`);
    }
    const warns = (d.warnings || []).filter(Boolean);
    if (warns.length) html += dSection('解析警告', 'alert', warns.map((w) => `<div class="warn-item">${ic('alert')}<span>${esc(w)}</span></div>`).join(''));
    body.innerHTML = html;
  }

  function renderLyricsTab(body) {
    const it = S.current;
    if (!it) { body.innerHTML = '<div class="hint-box">开始播放音频后，这里会显示同步歌词。<br>支持同名外挂 .lrc 与文件内嵌歌词。</div>'; return; }
    if (it.kind === 'video') { body.innerHTML = '<div class="hint-box">视频播放时字幕会显示在画面上。<br>可在播放舞台的字幕菜单中选择外挂或内嵌字幕。</div>'; return; }
    const sourceLabel = S.lyrics.source === 'lrc' ? `外挂 LRC${S.lyrics.file ? ' · ' + S.lyrics.file : ''}` : S.lyrics.source === 'embedded' ? '内嵌歌词' : S.lyrics.source === 'local' ? `本地文件${S.lyrics.file ? ' · ' + S.lyrics.file : ''}` : '';
    let html = `<div class="lyrics-head"><div class="d-title" style="font-size:15px">${esc(it.title || it.fileName)}</div><span class="lyrics-source">${esc(sourceLabel)}</span></div>`;
    if (S.lyrics.lines.length) html += `<div class="lyrics-box" id="lyricsDrawerBox"><div class="lyrics-list">${lyricLineHtml(S.lyrics.lines)}</div></div>`;
    else if (S.lyrics.raw) html += `<div class="lyrics-box" id="lyricsDrawerBox"><div class="lyrics-raw">${esc(S.lyrics.raw)}</div></div>`;
    else html += '<div class="hint-box">这首歌暂时没有歌词。<br>把同名 <code>.lrc</code> 文件放到音频同目录后重新扫描，或在播放舞台中加载本地歌词。</div>';
    body.innerHTML = html;
    if (S.lyrics.lines.length) { S.lyrics.active = -1; updateLyric(activeEl() ? activeEl().currentTime || 0 : 0); }
  }

  function renderToolsTab(body) {
    const it = inspectItem();
    if (!it) { body.innerHTML = '<div class="hint-box">先选择一段音乐或视频，再使用处理工具。</div>'; return; }
    const ff = !!(S.health && S.health.ffmpeg && S.health.ffmpeg.ffmpeg);
    let html = `<div class="d-sub" style="margin-bottom:10px;white-space:normal">对「${esc(it.title || it.fileName)}」进行处理，结果会保存到本机。</div>`;
    if (it.status === 'error') html += '<div class="error-box" style="margin-bottom:10px"><b>无法处理</b>该文件解析失败，可能已损坏或格式不受支持。</div>';
    if (!ff) html += `<div class="error-box" style="margin-bottom:10px"><b>ffmpeg 不可用</b>未检测到 ffmpeg，暂时无法提取、裁剪或生成图像。可在「设置」中重新检测。</div>`;
    const dis = !ff || it.status === 'error' ? ' disabled' : '';
    const tools = [['extract', 'music', '提取音轨', '从视频或音频中导出 MP3 / WAV / FLAC / M4A'], ['trim', 'scissors', '裁剪片段', '截取一段音视频，可无损复制或重新编码'], ['thumbnail', 'image', '生成缩略图', '在指定时间点截取一帧保存为 JPG'], ['waveform', 'waveform', '生成波形图', '把音频绘制成 PNG 波形图片']];
    html += `<div class="tool-grid">${tools.map(([id, icon, title, desc]) => `<button class="tool-btn" type="button" data-daction="open-tool" data-tool="${id}"${dis}><div class="tool-ico">${ic(icon)}</div><div class="tool-text"><b>${title}</b><span>${desc}</span></div></button>`).join('')}</div>`;
    html += '<div class="tools-note">所有处理都在本机由 ffmpeg 完成，不会覆盖已有文件。输出目录默认为数据目录下的 output 文件夹，可在弹窗中修改。</div>';
    body.innerHTML = html;
  }

  // -------------------------- 任务 --------------------------
  const JOB_META = { 'extract-audio': { label: '提取音轨', icon: 'music' }, trim: { label: '裁剪片段', icon: 'scissors' }, cut: { label: '自由裁剪', icon: 'scissors' }, 'smart-clean': { label: '智能去字幕 / 水印', icon: 'sparkle' }, thumbnail: { label: '生成缩略图', icon: 'image' }, waveform: { label: '生成波形图', icon: 'waveform' } };
  function jobStatusText(j) { return { queued: '排队中', running: `处理中 ${j.progress || 0}%`, done: '已完成', error: '失败', canceled: '已取消' }[j.status] || j.status; }
  function jobParamsText(j) {
    const p = j.params || {};
    if (j.kind === 'extract-audio') return `${String(p.format || '').toUpperCase()}${p.bitrate ? ' · ' + p.bitrate + ' kbps' : ''}`;
    if (j.kind === 'trim') return `${fmtClock(p.start || 0)} – ${fmtClock(p.end || 0)}${p.reencode ? ' · 重新编码' : ' · 复制流'}`;
    if (j.kind === 'thumbnail') return `时间点 ${fmtClock(p.at || 0)}`;
    if (j.kind === 'waveform') return `${p.width || ''} × ${p.height || ''}`;
    if (j.kind === 'smart-clean') return `${p.kind === 'watermark' ? '去水印' : '去字幕'} · ${p.mode === 'blur' ? '局部模糊' : p.mode === 'cover' ? '纯色遮盖' : '局部修复'}${p.stripSubtitles ? ' · 移除字幕轨' : ''}`;
    if (j.kind === 'cut') return `${fmtClock(p.start || 0)} – ${fmtClock(p.end || 0)} · 自由裁剪`;
    return '';
  }
  function jobItemHtml(j) {
    const meta = JOB_META[j.kind] || { label: j.kind, icon: 'clock' };
    const pct = j.status === 'done' ? 100 : clamp(Number(j.progress) || 0, 0, 100);
    let html = `<div class="job-item" data-job="${esc(j.id)}"><div class="job-top"><div class="job-kind">${ic(meta.icon)}<span>${esc(meta.label)}</span></div><span class="job-status ${esc(j.status)}">${esc(jobStatusText(j))}</span></div>`;
    html += `<div class="job-src">${esc((j.source && j.source.name) || '')}${jobParamsText(j) ? ' · ' + esc(jobParamsText(j)) : ''}</div>`;
    html += `<div class="job-bar"><i style="width:${pct}%"></i></div>`;
    if (j.status === 'error' && j.error) html += `<div class="job-error">${esc(j.error)}</div>`;
    if (j.output && j.output.path) html += `<div class="job-path">${esc(j.output.path)}</div>`;
    const btns = [];
    if (j.status === 'queued' || j.status === 'running') btns.push(`<button class="btn ghost small" type="button" data-daction="job-cancel" data-job="${esc(j.id)}">取消</button>`);
    if (j.status === 'done' && j.output) {
      if (j.kind === 'thumbnail' || j.kind === 'waveform') btns.push(`<button class="btn soft small" type="button" data-daction="job-preview" data-job="${esc(j.id)}">${ic('image')}<span>预览</span></button>`);
      btns.push(`<button class="btn ghost small" type="button" data-daction="job-export" data-job="${esc(j.id)}">${ic('download')}<span>导出到本地</span></button>`);
      btns.push(`<button class="btn ghost small job-delete" type="button" data-daction="job-trash" data-job="${esc(j.id)}" title="从磁盘移入系统回收站">${ic('trash')}<span>删除到回收站</span></button>`);
      btns.push(`<button class="btn ghost small" type="button" data-daction="job-reveal" data-job="${esc(j.id)}">${ic('folder')}<span>在文件夹中显示</span></button>`);
    }
    if (btns.length) html += `<div class="job-actions">${btns.join('')}</div>`;
    return `${html}</div>`;
  }
  function renderJobsTab(body) {
    if (!S.jobs.length) { body.innerHTML = '<div class="hint-box">暂无处理任务。<br>在「工具」页签中可以提取音轨、裁剪片段、生成缩略图或波形图；完成的输出可在这里导出到本地或删除到回收站。</div>'; return; }
    body.innerHTML = `<div class="d-sub" style="margin-bottom:10px">任务由 ffmpeg 在本机串行处理，关闭抽屉不影响执行。完成的任务产物在下方可「导出到本地」或「删除到回收站」。</div>${S.jobs.map(jobItemHtml).join('')}<div style="text-align:right;margin-top:4px"><button class="btn ghost small" type="button" data-daction="clear-jobs">清除已结束任务记录</button></div>`;
  }
  function updateJobBadges() {
    const n = S.jobs.length + (S.links.tasks || []).length; const active = S.jobs.filter((j) => j.status === 'running' || j.status === 'queued').length + (S.links.tasks || []).filter((t) => t.status === 'running' || t.status === 'queued').length;
    for (const id of ['jobsBadge', 'drawerJobsBadge']) { const el = $('#' + id); if (!el) continue; el.textContent = String(n); el.classList.toggle('hidden', n === 0); }
    const btn = $('#btnJobs'); if (btn) btn.title = active ? `任务：${active} 个进行中，共 ${n} 条` : `任务：共 ${n} 条`;
  }
  async function refreshJobs() {
    try {
      const r = await api('/api/jobs'); S.jobs = r.jobs || [];
      for (const j of S.jobs) if ((j.kind === 'cut' || j.kind === 'smart-clean') && j.status === 'done' && j.output) ingestFinishedCutJob(j);
    } catch (e) { /* ignore */ }
    updateJobBadges();
    if (S.drawer.open && S.drawer.tab === 'jobs') renderLinkTasks();
  }
  /** 裁剪完成后由任务轮询自动入库；去重后只解析刚生成的本地文件，不触发全库扫描。 */
  async function ingestFinishedCutJob(j) {
    if (!j || !['cut', 'smart-clean'].includes(j.kind) || j.status !== 'done' || !j.output) return;
    if (!S._ingestedJobIds) S._ingestedJobIds = new Set();
    if (S._ingestedJobIds.has(j.id)) return;
    S._ingestedJobIds.add(j.id);
    try {
      await api('/api/media/ingest', { method: 'POST', body: { path: j.output.path, source: 'trim' } });
      if (S.editor && S.editor.job && S.editor.job.id === j.id) S.editor.outMediaIdReady = true;
      await refreshLibrary();
    } catch (e) { S._ingestedJobIds.delete(j.id); j.ingestError = e.message || String(e); console.error('裁剪产物入库失败', j.ingestError); }
  }
  function ensureJobsPolling() {
    if (S.jobsTimer) return;
    S.jobsTimer = setInterval(async () => {
      const active = S.jobs.some((j) => j.status === 'running' || j.status === 'queued');
      if (!active) { clearInterval(S.jobsTimer); S.jobsTimer = null; await refreshJobs(); return; }
      await refreshJobs();
    }, 700);
  }
  function onJobCreated(job) {
    if (job && job.id) S.jobs.unshift(job);
    updateJobBadges(); ensureJobsPolling(); refreshJobs();
  }
  async function cancelJob(id) {
    try { await api('/api/jobs/' + encodeURIComponent(id), { method: 'DELETE' }); toast('已请求取消任务', 'info', 2000); await refreshJobs(); } catch (e) { toast('取消失败：' + e.message, 'error', 4200); }
  }
  function findJob(id) { return S.jobs.find((j) => String(j.id) === String(id)); }
  async function revealOutput(id) {
    const j = findJob(id); if (!j || !j.output) return; const d = desktop();
    if (d && d.showItemInFolder) { try { await d.showItemInFolder(j.output.path); return; } catch (e) { /* fallthrough */ } }
    toast(j.output.path, 'info', 5200);
  }
  function previewOutput(id) {
    const j = findJob(id); if (!j || !j.output) return;
    openModal({ title: `预览 · ${j.output.name}`, iconName: 'image', wide: true, html: `<img class="preview-img" src="/api/output?path=${encodeURIComponent(j.output.path)}" alt="预览">`, buttons: [{ label: '关闭', class: 'ghost', onClick: () => true }] });
  }

  // -------------------------- 工具弹窗 --------------------------
  function outputDirFieldHtml() {
    const val = S.outputDir || (S.health && S.health.defaultOutputDir) || '';
    return `<div class="field"><span class="lbl">输出目录</span><div style="display:flex;gap:8px"><input type="text" id="toolOutDir" value="${esc(val)}" spellcheck="false" autocomplete="off"><button class="btn ghost small" type="button" id="btnPickOutDir" style="flex:none;height:40px">浏览…</button></div><span class="hint">同名文件不会被覆盖，会自动追加序号；目录需已存在。</span></div>`;
  }
  function bindOutputDirPicker(body) {
    const btn = $('#btnPickOutDir', body); if (!btn) return;
    btn.addEventListener('click', async () => {
      const d = desktop(); if (!d || !d.pickFolder) { toast('请直接输入或粘贴文件夹路径', 'info', 2600); return; }
      try { const p = await d.pickFolder(); if (p) { const inp = $('#toolOutDir', body); if (inp) inp.value = p; } } catch (e) { /* ignore */ }
    });
  }
  function readOutDir(body) { const v = (($('#toolOutDir', body) || {}).value || '').trim(); if (!v) { toast('请填写输出目录', 'warn'); return null; } S.outputDir = v; return v; }
  function toolGuard(item) {
    if (!item) return false;
    if (item.status === 'error') { toast('该文件解析失败，无法处理', 'warn'); return false; }
    if (!(S.health && S.health.ffmpeg && S.health.ffmpeg.ffmpeg)) { toast('未检测到 ffmpeg，无法使用处理功能', 'warn', 4200); return false; }
    return true;
  }

  function openToolModal(tool, item) {
    if (!toolGuard(item)) return;
    if (tool === 'extract') openExtractModal(item);
    else if (tool === 'trim') openTrimModal(item);
    else if (tool === 'thumbnail') openThumbModal(item);
    else if (tool === 'waveform') openWaveModal(item);
  }

  function openExtractModal(item) {
    const tracks = (item.tracks || []).filter((t) => t.type === 'audio');
    const html = `<div class="form-row"><div class="field"><span class="lbl">音频格式</span><select id="extractFormat"><option value="mp3">MP3</option><option value="wav">WAV（无损 PCM）</option><option value="flac">FLAC（无损压缩）</option><option value="aac">M4A / AAC</option></select></div><div class="field"><span class="lbl">码率</span><select id="extractBitrate"><option value="128">128 kbps</option><option value="192" selected>192 kbps</option><option value="256">256 kbps</option><option value="320">320 kbps</option></select></div></div>${tracks.length > 1 ? `<div class="field"><span class="lbl">音频轨</span><select id="extractTrack">${tracks.map((t, i) => `<option value="${i}">音轨 ${i + 1} · ${esc(t.languageName || t.language || t.codec || '')}</option>`).join('')}</select></div>` : ''}${outputDirFieldHtml()}<div class="note" style="margin-top:12px">提取音轨会导出完整时长；MP3 / M4A 使用所选码率，WAV / FLAC 为无损格式。</div>`;
    openModal({
      title: '提取音轨', iconName: 'music', html,
      buttons: [{ label: '取消', class: 'ghost', onClick: () => true }, { label: '开始提取', class: 'primary', onClick: async ({ body }) => {
        const format = ($('#extractFormat', body) || {}).value || 'mp3'; const outputDir = readOutDir(body); if (!outputDir) return false;
        const payload = { id: item.id, outputDir, format };
        if (format === 'mp3' || format === 'aac') { const br = ($('#extractBitrate', body) || {}).value; if (br) payload.bitrate = Number(br); }
        if (tracks.length > 1) { const sel = $('#extractTrack', body); if (sel) payload.audioIndex = Number(sel.value) || 0; }
        const r = await api('/api/jobs/extract-audio', { method: 'POST', body: payload }); onJobCreated(r.job); toast('已开始提取音轨', 'success', 2000); openDrawer('jobs'); return true;
      } }],
      onOpen: ({ body }) => { bindOutputDirPicker(body); const f = $('#extractFormat', body); const br = $('#extractBitrate', body); const sync = () => { if (br) br.disabled = !(f && (f.value === 'mp3' || f.value === 'aac')); }; if (f) f.addEventListener('change', sync); sync(); },
    });
  }

  function openTrimModal(item) {
    const dur = Number(item.duration) || 0;
    const start = (S.current && S.current.id === item.id && playerEl()) ? (playerEl().currentTime || 0) : 0;
    const end = dur || 0;
    const html = `<div class="form-row"><div class="field"><span class="lbl">开始时间</span><input type="text" id="trimStart" value="${esc(fmtClock(start))}" spellcheck="false"><span class="hint">秒数或 mm:ss / hh:mm:ss</span></div><div class="field"><span class="lbl">结束时间</span><input type="text" id="trimEnd" value="${esc(end ? fmtClock(end) : '')}" spellcheck="false" placeholder="例如 1:30"><span class="hint">需大于开始时间${dur ? '，总长 ' + fmtClock(dur) : ''}</span></div></div><label class="check"><input type="checkbox" id="trimReencode"><span><b>重新编码</b>（精确到帧，较慢）：视频输出 H.264 + AAC 的 MP4，音频输出 M4A。不勾选则无损复制流，速度很快但起点会对齐到最近关键帧。</span></label>${outputDirFieldHtml()}`;
    openModal({
      title: '裁剪片段', iconName: 'scissors', wide: true, html,
      buttons: [{ label: '取消', class: 'ghost', onClick: () => true }, { label: '开始裁剪', class: 'primary', onClick: async ({ body }) => {
        const s = parseTime(($('#trimStart', body) || {}).value); const e = parseTime(($('#trimEnd', body) || {}).value);
        if (!isFinite(s) || !isFinite(e)) { toast('请输入有效的时间，例如 12.5、0:12 或 0:00:12', 'warn', 4200); return false; }
        if (e <= s) { toast('结束时间必须大于开始时间', 'warn', 3600); return false; }
        const outputDir = readOutDir(body); if (!outputDir) return false;
        const reencode = !!($('#trimReencode', body) || {}).checked;
        const r = await api('/api/jobs/trim', { method: 'POST', body: { id: item.id, outputDir, start: s, end: e, reencode } }); onJobCreated(r.job); toast('已开始裁剪片段', 'success', 2000); openDrawer('jobs'); return true;
      } }],
      onOpen: ({ body }) => { bindOutputDirPicker(body); },
    });
  }

  function openThumbModal(item) {
    const dur = Number(item.duration) || 0;
    const at = dur ? Math.min(dur * 0.1, 60) : 0;
    const html = `<div class="field"><span class="lbl">截取时间点</span><input type="text" id="thumbAt" value="${esc(fmtClock(at))}" spellcheck="false"><span class="hint">秒数或 mm:ss；默认取时长的 10% 处。输出为 JPG（最长边不超过 1280px）。</span></div>${outputDirFieldHtml()}`;
    openModal({
      title: '生成缩略图', iconName: 'image', html,
      buttons: [{ label: '取消', class: 'ghost', onClick: () => true }, { label: '生成缩略图', class: 'primary', onClick: async ({ body }) => {
        const atv = parseTime(($('#thumbAt', body) || {}).value); if (!isFinite(atv) || atv < 0) { toast('请输入有效的时间点', 'warn', 3600); return false; }
        const outputDir = readOutDir(body); if (!outputDir) return false;
        const r = await api('/api/jobs/thumbnail', { method: 'POST', body: { id: item.id, outputDir, at: atv } }); onJobCreated(r.job); toast('已开始生成缩略图', 'success', 2000); openDrawer('jobs'); return true;
      } }],
      onOpen: ({ body }) => { bindOutputDirPicker(body); },
    });
  }

  function openWaveModal(item) {
    const html = `<div class="form-row"><div class="field"><span class="lbl">图片宽度</span><select id="waveWidth"><option value="800">800 px</option><option value="1200" selected>1200 px</option><option value="1600">1600 px</option><option value="2000">2000 px</option></select></div><div class="field"><span class="lbl">图片高度</span><select id="waveHeight"><option value="120">120 px</option><option value="160">160 px</option><option value="200" selected>200 px</option><option value="260">260 px</option></select></div></div>${outputDirFieldHtml()}<div class="note" style="margin-top:12px">将音频的振幅绘制为青绿色波形，输出 PNG 图片；耗时与音频时长成正比。</div>`;
    openModal({
      title: '生成波形图', iconName: 'waveform', html,
      buttons: [{ label: '取消', class: 'ghost', onClick: () => true }, { label: '生成波形图', class: 'primary', onClick: async ({ body }) => {
        const width = Number(($('#waveWidth', body) || {}).value) || 1200; const height = Number(($('#waveHeight', body) || {}).value) || 200;
        const outputDir = readOutDir(body); if (!outputDir) return false;
        const r = await api('/api/jobs/waveform', { method: 'POST', body: { id: item.id, outputDir, width, height } }); onJobCreated(r.job); toast('已开始生成波形图', 'success', 2000); openDrawer('jobs'); return true;
      } }],
      onOpen: ({ body }) => { bindOutputDirPicker(body); },
    });
  }

  // ---------------------------------------------------------------------
  // 事件绑定
  // ---------------------------------------------------------------------
  function onPlayerEvent(type, fn) { const el = playerEl(); if (el) el.addEventListener(type, fn); }

  function bindEvents() {
    const el = playerEl();
    // 侧栏导航
    $('#sideNav').addEventListener('click', (e) => { const b = e.target.closest('.nav-item'); if (!b) return; switchView(b.dataset.view); });
    $('#rootsList').addEventListener('click', (e) => {
      const rm = e.target.closest('[data-remove-root]'); if (rm) { e.stopPropagation(); removeRootFlow(rm.dataset.removeRoot); return; }
      const r = e.target.closest('.root-item'); if (!r) return;
      if (S.view === 'history') { S.view = 'all'; $$('#sideNav .nav-item').forEach((x) => x.classList.toggle('active', x.dataset.view === 'all')); }
      S.rootId = S.rootId === r.dataset.root ? '' : r.dataset.root; renderRoots(); refreshLibrary();
    });
    $('#btnAddFolder').addEventListener('click', addFolderFlow);
    $('#btnAddFolderSide').addEventListener('click', addFolderFlow);
    $('#btnSettings').addEventListener('click', openSettings);
    $('#engineChip').addEventListener('click', openSettings);
    const jobsBtn = $('#btnJobs'); if (jobsBtn) jobsBtn.addEventListener('click', openJobsDrawer);
    // 解析工作台：提交、粘贴与引擎设置；没有内置浏览器入口。
    const parseInput = $('#parseUrlInput');
    if (parseInput) {
      parseInput.addEventListener('input', () => { const clr = $('#btnParseClear'); if (clr) clr.classList.toggle('hidden', !parseInput.value); });
      parseInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitParseInput(parseInput.value); } });
    }
    const submitBtn = $('#btnParseSubmit'); if (submitBtn) submitBtn.addEventListener('click', () => submitParseInput(parseInput ? parseInput.value : ''));
    const clearBtn = $('#btnParseClear'); if (clearBtn) clearBtn.addEventListener('click', () => { if (!parseInput) return; parseInput.value = ''; clearBtn.classList.add('hidden'); parseInput.focus(); });
    const pasteBtn = $('#btnParsePaste'); if (pasteBtn) pasteBtn.addEventListener('click', async () => {
      try { const t = await navigator.clipboard.readText(); if (!t) { toast('剪贴板为空', 'info', 2200); return; } if (parseInput) parseInput.value = t.trim(); await submitParseInput(t); }
      catch (err) { toast('无法读取剪贴板，请在输入框按 Ctrl+V 粘贴', 'info', 3200); if (parseInput) parseInput.focus(); }
    });
    const linkSet = $('#btnLinkSettings'); if (linkSet) linkSet.addEventListener('click', openEngineSettings);
    const engineInline = $('#linkEngineHint'); if (engineInline) engineInline.addEventListener('click', () => { const st = S.links.status || {}; toast(st.available ? '通用解析：yt-dlp ' + (st.version || '') + ' · 抖音：内置签名引擎' : '抖音：内置签名引擎 · 通用站点可选安装 yt-dlp', 'info', 3000); });
    const clearRes = $('#btnClearResults'); if (clearRes) clearRes.addEventListener('click', async () => {
      if (!(S.results || []).length) { toast('没有解析记录', 'info', 1800); return; }
      const ok = await confirmDialog('清空解析记录', '只移除本机解析历史，不会删除已下载、归档或入库的媒体文件。', '清空', true); if (!ok) return;
      if (S.editor) closeCutWorkbench();
      for (const r of S.results.slice()) { try { await api('/api/links/results/' + encodeURIComponent(r.id), { method: 'DELETE' }); } catch (e) { /* keep when failed */ } }
      await refreshLinkResults(); toast('已清空解析记录', 'success', 2200);
    });
    const feature = $('#parseFeature'); if (feature) feature.addEventListener('click', (e) => { const btn = e.target.closest('[data-result-action]'); if (!btn || btn.disabled) return; onResultAction(btn.dataset.resultAction, btn.dataset.resultId, btn.dataset.imageIndex); });
    const hist = $('#parseHistoryGrid'); if (hist) {
      hist.addEventListener('click', (e) => {
        const card = e.target.closest('.history-card'); if (!card) return; const btn = e.target.closest('[data-result-action]');
        if (btn) { if (!btn.disabled) onResultAction(btn.dataset.resultAction, btn.dataset.resultId, btn.dataset.imageIndex); return; }
        if (S.editor) closeCutWorkbench(); S.activeResultId = card.dataset.resultId; renderLinkResults(); focusTop();
      });
      hist.addEventListener('keydown', (e) => { if (e.key !== 'Enter' && e.key !== ' ') return; const card = e.target.closest('.history-card'); if (!card || e.target.closest('button')) return; e.preventDefault(); if (S.editor) closeCutWorkbench(); S.activeResultId = card.dataset.resultId; renderLinkResults(); focusTop(); });
    }
    const stgCut = $('#btnStageCut'); if (stgCut) stgCut.addEventListener('click', () => { const it = S.current || inspectItem(); if (it) openCutWorkbench({ kind: 'media', mediaId: it.id, item: it }); });
    const quick = $('.parse-quick'); if (quick) quick.addEventListener('click', (e) => { const q = e.target.closest('[data-quick-url]'); if (!q) return; if (parseInput) { parseInput.value = q.dataset.quickUrl; const clr = $('#btnParseClear'); if (clr) clr.classList.remove('hidden'); } submitParseInput(q.dataset.quickUrl); });
    const tbtn = $('#btnTheme'); if (tbtn) tbtn.addEventListener('click', toggleThemeQuick);
    const achip = $('#archiveChip'); if (achip) achip.addEventListener('click', openSettings);
   const apc = $('#btnArchivePanelClose'); if (apc) apc.addEventListener('click', () => { const p = $('#archivePanel'); if (p) p.classList.add('hidden'); });
    const apl = $('#archiveList'); if (apl) apl.addEventListener('click', async (e) => {
      const rev = e.target.closest('[data-archive-reveal]'); if (rev) { const p = rev.dataset.archiveReveal; const d = desktop(); if (p && d && d.showItemInFolder) { try { await d.showItemInFolder(p); } catch (err) { /* ignore */ } } else if (p) toast(p, 'info', 5000); return; }
      const rt = e.target.closest('[data-archive-retry]'); if (rt) { const src = rt.dataset.archiveRetry || rt.closest('[data-archive-source]')?.dataset.archiveSource; if (src) { rt.disabled = true; await archiveFiles([src]); } return; }
      const rm = e.target.closest('[data-archive-remove]'); if (rm) { const item = findArchiveItem(rm.dataset.archiveRemove); if (item) openArchiveRemoveDialog(item); return; }
      const pl = e.target.closest('[data-archive-play]'); if (pl) { const item = findArchiveItem(pl.dataset.archivePlay); if (item && item.media) { const hit = (S.items || []).find((x) => x.id === item.media.id) || item.media; closeDrawer(); if (S.editor) closeCutWorkbench(); setPage('library'); openItem(hit.id, { restart: true }); } return; }
    });

    // 搜索 / 排序 / 布局
    const search = $('#searchInput');
    search.addEventListener('input', () => {
      const v = search.value; $('#btnClearSearch').classList.toggle('hidden', !v);
      if (S.view === 'history' && v) { S.view = 'all'; $$('#sideNav .nav-item').forEach((x) => x.classList.toggle('active', x.dataset.view === 'all')); }
      clearTimeout(S.searchTimer); S.searchTimer = setTimeout(() => { S.q = v.trim(); refreshLibrary(); }, 200);
    });
    search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(S.searchTimer); S.q = search.value.trim(); refreshLibrary(); } if (e.key === 'Escape') { search.value = ''; S.q = ''; $('#btnClearSearch').classList.add('hidden'); refreshLibrary(); search.blur(); } });
    $('#btnClearSearch').addEventListener('click', () => { search.value = ''; S.q = ''; $('#btnClearSearch').classList.add('hidden'); refreshLibrary(); search.focus(); });
    const viewDel = $('#btnViewDelete'); if (viewDel) viewDel.addEventListener('click', deleteCurrentViewItems);
    $('#sortSelect').addEventListener('change', (e) => { S.sort = e.target.value; refreshLibrary(); });
    $('#layoutToggle').addEventListener('click', (e) => { const b = e.target.closest('[data-layout]'); if (!b) return; S.layout = b.dataset.layout; $$('#layoutToggle button').forEach((x) => x.classList.toggle('active', x === b)); renderList(); try { localStorage.setItem('ms.layout', S.layout); } catch (err) { /* ignore */ } });

    // 媒体网格
    $('#mediaGrid').addEventListener('click', (e) => {
      const act = e.target.closest('[data-action]');
      if (act) { e.stopPropagation(); const id = Number(act.dataset.id); const action = act.dataset.action;
        if (action === 'info') openInfo(id);
        else if (action === 'play') { if (S.current && S.current.id === id) togglePlay(); else openItem(id); }
        else if (action === 'export-file') { const item = findItem(id); if (item) promptExportLocal({ title: '导出到本地', describe: `将「${item.title || item.fileName}」导出副本到所选文件夹。`, run: (dir) => api('/api/media/' + encodeURIComponent(id) + '/export', { method: 'POST', body: { dir } }) }); }
        else if (action === 'delete-file') { const item = findItem(id); if (item) trashMediaItem(item, true); }
        return; }
      const card = e.target.closest('.card'); if (card) openItem(Number(card.dataset.id));
    });
    $('#mediaGrid').addEventListener('keydown', (e) => { if (e.key !== 'Enter' && e.key !== ' ') return; const card = e.target.closest('.card'); if (!card || e.target.closest('button')) return; e.preventDefault(); openItem(Number(card.dataset.id)); });
    $('#emptyState').addEventListener('click', (e) => {
      const b = e.target.closest('[data-empty-action]'); if (!b) return; const act = b.dataset.emptyAction;
      if (act === 'add-folder') addFolderFlow();
      else if (act === 'clear-search') { search.value = ''; S.q = ''; $('#btnClearSearch').classList.add('hidden'); refreshLibrary(); }
      else if (act === 'show-all') switchView('all');
      else if (act === 'clear-root') { S.rootId = ''; renderRoots(); refreshLibrary(); }
      else if (act === 'rescan') { const r = S.roots[0]; if (r) startScan(r.id); else addFolderFlow(); }
    });

    // 舞台
    $('#btnBackLib').addEventListener('click', () => setPage('library'));
    $('#btnStageInfo').addEventListener('click', () => { if (!S.current) return; S.inspectId = S.current.id; openDrawer(S.current.kind === 'audio' ? 'lyrics' : 'info'); if (S.current.kind === 'video') loadDetail(S.current); });
    $('#bigPlay').addEventListener('click', (e) => { e.stopPropagation(); togglePlay(); });
    $('#videoShell').addEventListener('dblclick', toggleFullscreen);
    $('#audioTrackSelect').addEventListener('change', onAudioTrackChange);
    $('#subtitleSelect').addEventListener('change', onSubtitleChange);
    $('#localSubInput').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; if (f) onLocalSubtitleFile(f); e.target.value = ''; });
    $('#stageLyricsInner').addEventListener('click', (e) => {
      const line = e.target.closest('.lyric-line'); if (!line || !S.current || S.current.kind === 'video') return;
      const t = Number(line.dataset.t); if (!isFinite(t)) return;
      try { el.currentTime = t; } catch (err) { /* ignore */ }
      if (el.paused) togglePlay();
    });

    // 播放条
    $('#pbPlay').addEventListener('click', togglePlay);
    $('#pbPrev').addEventListener('click', () => advance(-1, false));
    $('#pbNext').addEventListener('click', () => advance(1, false));
    $('#pbStop').addEventListener('click', stopPlayback);
    $('#pbMode').addEventListener('click', () => { const order = ['list', 'one', 'shuffle', 'order']; S.mode = order[(order.indexOf(S.mode) + 1) % order.length]; updateTransport(); try { localStorage.setItem('ms.mode', S.mode); } catch (e) { /* ignore */ } toast(`播放模式：${({ list: '列表循环', one: '单曲循环', shuffle: '随机播放', order: '顺序播放' })[S.mode]}`, 'info', 1600); });
    $('#pbFav').addEventListener('click', () => toggleFavorite(S.current));
    $('#pbArt').addEventListener('click', () => { if (!S.current) return; S.inspectId = S.current.id; if (S.page !== 'stage') setPage('stage'); else openDrawer(S.current.kind === 'audio' ? 'lyrics' : 'info'); });
    $('#pbInfo').addEventListener('click', () => { if (!S.current) return; S.inspectId = S.current.id; openDrawer('info'); if (!S.detailCache[S.current.id]) loadDetail(S.current); });
    $('#pbShot').addEventListener('click', takeScreenshot);
    $('#pbFull').addEventListener('click', toggleFullscreen);
    $('#pbMute').addEventListener('click', () => { S.muted = !S.muted; applyVolume(); try { localStorage.setItem('ms.muted', S.muted ? '1' : '0'); } catch (e) { /* ignore */ } });
    $('#pbVolume').addEventListener('input', (e) => { S.volume = clamp(Number(e.target.value) / 100, 0, 1); if (S.volume > 0 && S.muted) S.muted = false; applyVolume(); });
    $('#pbVolume').addEventListener('change', () => { try { localStorage.setItem('ms.volume', String(S.volume)); } catch (e) { /* ignore */ } });
    $('#speedSelect').addEventListener('change', (e) => setSpeed(e.target.value));
    const seek = $('#pbSeek');
    seek.addEventListener('input', () => { S.progress.seeking = true; const d = durNow(); const pct = Number(seek.value) / 10; setRangeFill(seek, pct); $('#pbCur').textContent = fmtClock(Number(seek.value) / 1000 * d); });
    seek.addEventListener('change', () => { const d = durNow(); S.progress.seeking = false; if (!d || !S.current) return; const t = clamp(Number(seek.value) / 1000 * d, 0, Math.max(0, d - 0.05)); try { el.currentTime = t; } catch (e) { /* ignore */ } if (S.altAudio.active) resyncAlt(t); persistProgress(true); });

    // 播放元素事件
    onPlayerEvent('play', () => {
      S.playing = true; updateTransport();
      // 每次开始播放记录一次「最近播放」历史（同一段连续播放只记一次，暂停后继续不重复）
      if (S.current && !S.progress.playedMarked) { S.progress.playedMarked = true; markPlayed(S.current, S.current.position || 0); }
      if (S.altAudio.active && S.altAudio.el) S.altAudio.el.play().catch(() => {});
    });
    onPlayerEvent('pause', () => { S.playing = false; updateTransport(); if (S.altAudio.active && S.altAudio.el) { try { S.altAudio.el.pause(); } catch (e) { /* ignore */ } } persistProgress(true); });
    onPlayerEvent('ended', () => onEnded(el));
    onPlayerEvent('timeupdate', () => { if (!S.current) return; const t = el.currentTime || 0; if (!S.progress.seeking) updateSeekUI(t, durNow()); updateLyric(t); if (S.playing && !el.paused) persistProgress(false); if (S.altAudio.active) syncAltDrift(t); });
    onPlayerEvent('durationchange', () => { if (S.current && !S.progress.seeking) updateSeekUI(el.currentTime || 0, durNow()); });
    onPlayerEvent('seeked', () => { if (!S.current) return; if (S.altAudio.active) resyncAlt(el.currentTime || 0); persistProgress(true); });
    onPlayerEvent('ratechange', () => { if (S.altAudio.active && S.altAudio.el) S.altAudio.el.playbackRate = el.playbackRate; });
    onPlayerEvent('error', () => { if (!S.current || !el.getAttribute || !el.getAttribute('src')) return; toast(`播放失败：无法解码「${S.current.title || S.current.fileName}」。当前内核可能不支持该格式，可在详情中查看编码参数。`, 'error', 5600); S.playing = false; updateTransport(); });
    el.addEventListener('click', togglePlay);

    // 抽屉
    $('#drawerTabs').addEventListener('click', (e) => { const b = e.target.closest('.dtab'); if (!b) return; setDrawerTab(b.dataset.tab); if (b.dataset.tab === 'jobs') { refreshJobs(); refreshLinkTasks(); ensureJobsPolling(); } if (b.dataset.tab === 'links') { refreshLinkTasks(); ensureLinkPolling(); } if (b.dataset.tab === 'lyrics') { S.lyrics.active = -1; updateLyric(el.currentTime || 0); } });
    $('#btnCloseDrawer').addEventListener('click', closeDrawer);
    $('#scrim').addEventListener('click', closeDrawer);
    $('#drawerBody').addEventListener('click', async (e) => {
      const line = e.target.closest('.lyric-line');
      if (line) { if (!S.current) return; const t = Number(line.dataset.t); if (isFinite(t)) { try { el.currentTime = t; } catch (err) { /* ignore */ } if (el.paused) togglePlay(); } return; }
      const bulk = e.target.closest('[data-task-bulk]'); if (bulk) { if (bulk.disabled) return; if (bulk.dataset.taskBulk === 'trash') await clearFinishedTaskRecordsWithFiles(); else await clearFinishedTaskRecords(); return; }
      if (e.target.closest('[data-link-action]')) { onDrawerLinkClick(e); return; }
      const rb = e.target.closest('[data-result-action]'); if (rb) { if (!rb.disabled) onResultAction(rb.dataset.resultAction, rb.dataset.resultId, rb.dataset.imageIndex); return; }
      const b = e.target.closest('[data-daction]'); if (!b || b.disabled) return;
      const act = b.dataset.daction; const it = inspectItem();
      if (act === 'fav') await toggleFavorite(it);
      else if (act === 'export-media') { if (it) promptExportLocal({ title: '导出到本地', describe: `将「${it.title || it.fileName}」导出副本到所选文件夹。`, run: (dir) => api('/api/media/' + encodeURIComponent(it.id) + '/export', { method: 'POST', body: { dir } }) }); }
      else if (act === 'delete-media') { if (it) await trashMediaItem(it); }
      else if (act === 'export-one') { if (!it) return; try { await doExport('json', [it.id]); } catch (err) { toast('导出失败：' + err.message, 'error', 4800); } }
      else if (act === 'open-tool') openToolModal(b.dataset.tool, it);
      else if (act === 'job-cancel') cancelJob(b.dataset.job);
      else if (act === 'job-reveal') revealOutput(b.dataset.job);
      else if (act === 'job-preview') previewOutput(b.dataset.job);
      else if (act === 'job-export') { const j = findJob(b.dataset.job); if (j) promptExportLocal({ title: '导出任务产物到本地', describe: `将「${baseName((j.output && (j.output.name || j.output.path)) || '任务产物')}」导出副本到所选文件夹。`, run: (dir) => api('/api/jobs/' + encodeURIComponent(j.id) + '/export', { method: 'POST', body: { dir } }) }); }
      else if (act === 'job-trash') { const j = findJob(b.dataset.job); if (j) await trashJobOutput(j); }
      else if (act === 'clear-jobs') { S.jobs = S.jobs.filter((j) => j.status === 'running' || j.status === 'queued'); renderLinkTasks(); updateJobBadges(); }
    });

    // 全局键盘
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (S._modal) { S._modal.close(); return; }
        if (document.fullscreenElement) { try { document.exitFullscreen(); } catch (err) { /* ignore */ } return; }
        if (S.drawer.open) { closeDrawer(); return; }
        if (S.editor) { closeCutWorkbench(); return; }
        if (S.page === 'stage') { setPage('library'); return; }
        return;
      }
      const tag = e.target && e.target.tagName ? String(e.target.tagName).toLowerCase() : '';
      if (S._modal || tag === 'input' || tag === 'select' || tag === 'textarea' || (e.target && e.target.isContentEditable)) return;
      if (!S.current) return;
      const key = e.key;
      if (key === ' ' || key === 'Spacebar') { e.preventDefault(); togglePlay(); }
      else if (key === 'ArrowRight') { e.preventDefault(); try { el.currentTime = clamp((el.currentTime || 0) + 5, 0, Math.max(0, durNow() - 0.1)); } catch (err) { /* ignore */ } }
      else if (key === 'ArrowLeft') { e.preventDefault(); try { el.currentTime = clamp((el.currentTime || 0) - 5, 0, Math.max(0, durNow() - 0.1)); } catch (err) { /* ignore */ } }
      else if (key === 'ArrowUp') { e.preventDefault(); S.volume = clamp(S.volume + 0.05, 0, 1); if (S.muted && S.volume > 0) S.muted = false; applyVolume(); }
      else if (key === 'ArrowDown') { e.preventDefault(); S.volume = clamp(S.volume - 0.05, 0, 1); applyVolume(); }
      else if (key === 'm' || key === 'M') { S.muted = !S.muted; applyVolume(); }
      else if (key === 'f' || key === 'F') { if (S.current.kind === 'video') toggleFullscreen(); }
      else if (key === 'p' || key === 'P') { advance(-1, false); }
      else if (key === 'n' || key === 'N') { advance(1, false); }
    });

    window.addEventListener('beforeunload', () => { try { persistProgress(true); } catch (e) { /* ignore */ } });
    window.addEventListener('resize', () => { const e = S.editor; if (!e || !document.getElementById('cutEditor')) return; const r = document.querySelector('.editor-media-frame'); if (r) r.style.maxHeight = '410px'; });
    window.addEventListener('pagehide', () => { try { persistProgress(true); } catch (e) { /* ignore */ } });
  }

  // ---------------------------------------------------------------------
  // 启动
  // ---------------------------------------------------------------------
  function restorePrefs() {
    try {
      const layout = localStorage.getItem('ms.layout'); if (layout === 'list' || layout === 'grid') S.layout = layout;
      const speed = Number(localStorage.getItem('ms.speed')); if (isFinite(speed) && speed >= 0.25 && speed <= 4) S.speed = speed;
      const vol = localStorage.getItem('ms.volume'); if (vol != null && isFinite(Number(vol))) S.volume = clamp(Number(vol), 0, 1);
      S.muted = localStorage.getItem('ms.muted') === '1';
      const mode = localStorage.getItem('ms.mode'); if (['list', 'one', 'shuffle', 'order'].includes(mode)) S.mode = mode;
    } catch (e) { /* ignore */ }
    $$('#layoutToggle button').forEach((x) => x.classList.toggle('active', x.dataset.layout === S.layout));
    const sp = $('#speedSelect'); if (sp) sp.value = String(S.speed);
  }

  async function init() {
    document.title = "MeowParse · 链接解析与自由剪辑";
    const st0 = document.querySelectorAll('#sideNav .nav-item'); st0.forEach((b) => b.classList.toggle('active', b.dataset.view === 'parse'));
    setPage('parse');
    bindEvents();
    bindDragAndDrop();
    bindImageFallbacks();
    bindThemeWatcher();
    restorePrefs();
    await loadHealth();
    try { const d = desktop(); if (d && d.getSettings) { const saved = await (d.getSettings ? d.getSettings() : null); if (saved && ['light', 'dark', 'system'].includes(saved.theme) && !S._themeTouched) applyTheme(saved.theme, { persist: true, notifyMain: false }); } } catch (e) { /* ignore */ }
    await loadArchiveState();
    try { await loadRoots(); } catch (e) { toast('读取文件夹列表失败：' + e.message, 'error', 4800); }
    applyVolume(); applySpeed();
    updateNowPlayingUI();
    await refreshLibrary();
    await loadLinkStatus();
    await refreshLinkResults();
    refreshLinkTasks().then(() => { if (S.links.tasks.some((t) => t.status === 'running' || t.status === 'queued')) ensureLinkPolling(); });
    refreshJobs();
    if (S.jobs.some((j) => j.status === 'running' || j.status === 'queued')) ensureJobsPolling();
  }

  document.addEventListener('DOMContentLoaded', init);

  // 供调试/自动化测试观察的最小只读句柄（不暴露任何敏感信息）
  try { const bc = new BroadcastChannel('meowparse-links'); bc.onmessage = (ev) => { const type = ev && ev.data && ev.data.type; if (type === 'queued') { refreshLinkTasks().catch(() => {}); if (S.links.tasks.some((t) => t.status === 'running' || t.status === 'queued')) ensureLinkPolling(); } else if (type === 'result') { refreshLinkResults().catch(() => {}); } }; window.addEventListener('beforeunload', () => { try { bc.close(); } catch (e) { /* ignore */ } }); } catch (e) { /* ignore */ }
  // 编辑器模块（editor.js）在 app.js 之后加载，只通过这个最小的同源接口工作。
  window.__mediaScope = {
    state: S, icon: ic, esc, toast, clamp, openModal, openDrawer, closeDrawer, openSettings, setPage, refreshLibrary, openItem,
    renderLinkResults, probeLinkAndStore, archiveFiles, loadLinkStatus, refreshLinkTasks, refreshJobs, updateJobBadges, onJobCreated,
    getJson: (u) => api(u), postJson: (u, body) => api(u, { method: 'POST', body }),
    togglePlay, openInfo, toggleFavorite, doExport, onSubtitleChange, onAudioTrackChange, openLinkModal, applyTheme, saveTheme, applyLanguage, saveLanguage, saveArchiveConfig, loadArchiveState,
    refreshResultForCut: async (id) => {
      const r = await api('/api/links/refresh', { method: 'POST', body: { id } });
      if (r.result) { const ent = normalizeResult(r.result); if (ent) { ent._previewing = false; S.results = [ent, ...S.results.filter((x) => x.id !== ent.id)]; renderLinkResults(); } }
      return r.info;
    },
    startLinkDownload: async (resultId, _, ignore) => {
      const r = (S.results || []).find((x) => x.id === resultId); if (!r) return null;
      return queueResultDownload(r);
    },
    ensureTaskIngested: async (taskId) => {
      const t = (S.links.tasks || []).find((x) => x.id === taskId) || (await api('/api/links/tasks/' + encodeURIComponent(taskId))).task;
      if (!t) throw new Error('下载任务已失效');
      if (t.mediaId != null) return t.mediaId;
      const out = await api('/api/links/tasks/' + encodeURIComponent(taskId) + '/ingest', { method: 'POST', body: {} });
      t.mediaId = out.mediaId; return out.mediaId;
    },
    fetchMediaDetail: async (id) => { const r = await api('/api/media/' + encodeURIComponent(id)); return r.item; },
    updateJobsUI: () => { updateJobBadges(); if (S.drawer.open && S.drawer.tab === 'jobs') renderLinkTasks(); },
  };
  // editor.js attaches after DOMContentLoaded from the end of this file.
  const __ed = (name) => (...args) => (window.__mediaScope && typeof window.__mediaScope[name] === 'function' ? window.__mediaScope[name](...args) : undefined);
  const openCutWorkbench = (opts) => { if (window.__mediaScope && window.__mediaScope.openCutWorkbench) return window.__mediaScope.openCutWorkbench(opts); };
  const closeCutWorkbench = () => { const fn = window.__mediaScope && window.__mediaScope.closeCutWorkbench; if (typeof fn === 'function') fn(); };
  const __editorNotifyTaskDone = __ed('onEditorTaskDone'); const __editorNotifyTaskProgress = __ed('onEditorTaskProgress');
  const __editorStartDownload = __ed('startLinkDownload'); const __editorRefreshResult = __ed('refreshResultForCut');
  const __editorEnsureIngested = __ed('ensureTaskIngested'); const __editorFetchMedia = __ed('fetchMediaDetail');
  /* __editorForwardersInstalled */
})();
