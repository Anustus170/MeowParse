/* 通用工具：DOM、格式化、API、Toast、Modal */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(value) {
  if (value == null) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function icon(name, cls = 'ic') {
  return `<svg class="${cls}"><use href="#i-${name}"/></svg>`;
}

/** 统一的 JSON 请求封装；非 2xx 时抛出带服务端消息的 Error */
export async function api(path, { method = 'GET', body, signal } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new Error('无法连接到本地服务，请确认 MeowParse 仍在运行');
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`服务返回了无法解析的内容（HTTP ${res.status}）`);
  }
  if (!res.ok || data.ok === false) {
    const msg = data && data.error ? data.error.message : `请求失败（HTTP ${res.status}）`;
    const err = new Error(msg);
    err.code = data && data.error ? data.error.code : 'HTTP_ERROR';
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function fetchText(path) {
  let res;
  try {
    res = await fetch(path);
  } catch {
    throw new Error('无法连接到本地服务');
  }
  if (!res.ok) {
    let msg = `请求失败（HTTP ${res.status}）`;
    try {
      const j = await res.json();
      if (j && j.error && j.error.message) msg = j.error.message;
    } catch {
      /* 非 JSON 错误体 */
    }
    throw new Error(msg);
  }
  return res.text();
}

// ---------------------------------------------------------------------------
// 格式化
// ---------------------------------------------------------------------------
export function fmtClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export function fmtDuration(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '—';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} 小时 ${m} 分 ${s} 秒`;
  if (m > 0) return `${m} 分 ${s} 秒`;
  return `${sec.toFixed(sec < 10 ? 2 : 1)} 秒`;
}

export function fmtSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(v >= 10 ? 1 : 2)} ${units[i]}`;
}

export function fmtBitrate(bps) {
  if (!Number.isFinite(bps) || bps <= 0) return '';
  if (bps >= 1e6) return `${(bps / 1e6).toFixed(2)} Mbps`;
  return `${Math.round(bps / 1000)} kbps`;
}

export function fmtHz(hz) {
  if (!Number.isFinite(hz) || hz <= 0) return '';
  if (hz >= 1000) return `${(hz / 1000).toFixed(hz % 1000 === 0 ? 0 : 1)} kHz`;
  return `${hz} Hz`;
}

export function fmtChannels(n) {
  if (!n) return '';
  const map = { 1: '单声道', 2: '立体声', 3: '2.1', 4: '3.1 / 4.0', 5: '5.0', 6: '5.1', 7: '6.1', 8: '7.1' };
  return `${n} 声道${map[n] ? `（${map[n]}）` : ''}`;
}

export function fmtDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fmtFps(fps) {
  if (!Number.isFinite(fps) || fps <= 0) return '';
  return `${Number(fps.toFixed(3))} fps`;
}

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------
export function toast(message, type = 'info', ms = 4200) {
  const box = $('#toasts');
  if (!box) return;
  const icons = { success: 'check', error: 'alert', warn: 'alert', info: 'info' };
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.innerHTML = `${icon(icons[type] || 'info')}<div>${esc(message)}</div>`;
  box.appendChild(node);
  while (box.children.length > 5) box.removeChild(box.firstChild);
  const remove = () => {
    if (!node.isConnected) return;
    node.classList.add('out');
    setTimeout(() => node.remove(), 230);
  };
  const timer = setTimeout(remove, ms);
  node.addEventListener('click', () => {
    clearTimeout(timer);
    remove();
  });
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------
let modalZ = 80;

/**
 * @param {{title:string, iconName?:string, html?:string, wide?:boolean, footer?:Array<{label:string,class?:string,id?:string,onClick?:Function}>}} opts
 */
export function openModal(opts) {
  const root = $('#modalRoot');
  modalZ += 1;
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.style.zIndex = String(modalZ);
  backdrop.innerHTML = `
    <div class="modal ${opts.wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <div class="modal-head">
        <h3>${opts.iconName ? icon(opts.iconName) : ''}<span>${esc(opts.title || '')}</span></h3>
        <button class="modal-close" data-modal-close title="关闭">${icon('close')}</button>
      </div>
      <div class="modal-body">${opts.html || ''}</div>
      <div class="modal-foot"></div>
    </div>`;
  root.appendChild(backdrop);

  const modal = $('.modal', backdrop);
  const body = $('.modal-body', backdrop);
  const foot = $('.modal-foot', backdrop);

  const close = () => {
    backdrop.remove();
    document.removeEventListener('keydown', onKey, true);
  };
  const onKey = (e) => {
    if (e.key === 'Escape' && backdrop === root.lastElementChild) {
      e.stopPropagation();
      close();
    }
  };
  document.addEventListener('keydown', onKey, true);
  backdrop.addEventListener('mousedown', (e) => {
    if (e.target === backdrop) close();
  });
  $('.modal-close', backdrop).addEventListener('click', close);

  for (const b of opts.footer || []) {
    const btn = document.createElement('button');
    btn.className = `btn ${b.class || ''}`;
    btn.textContent = b.label;
    if (b.id) btn.id = b.id;
    btn.addEventListener('click', async () => {
      if (!b.onClick) {
        close();
        return;
      }
      try {
        const ret = await b.onClick({ close, body, foot, btn, backdrop });
        if (ret === true) close();
      } catch (err) {
        toast(err.message || String(err), 'error');
      }
    });
    foot.appendChild(btn);
  }
  if (!opts.footer || !opts.footer.length) foot.remove();

  return { close, body, foot, backdrop, modal };
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function debounce(fn, ms) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}
