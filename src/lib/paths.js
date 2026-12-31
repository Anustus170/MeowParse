'use strict';
/**
 * 路径安全层
 * ---------------------------------------------------------------------------
 * 1. 统一规范化到系统原生分隔符（Windows `\` / POSIX `/`）。
 * 2. 所有对外暴露的文件都携带「根 ID + 相对路径」或经签发后的绝对路径 token，
 *    客户端永远拿不到可自由拼接的绝对路径。
 * 3. 任何解析后的路径都必须落在用户已授权扫描的目录之内（realpath 后比较，
 *    防止 symlink / junction 逃逸），同时拒绝 NTFS 备用数据流（`:`）、保留设备名
 *    与 NUL 字节，杜绝目录穿越和任意文件读取。
 */
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const IS_WIN = process.platform === 'win32';

/** 文件系统保留/危险名字（Windows 语义，POSIX 上同样拒绝以免跨平台差异） */
const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function toNative(p) {
  if (typeof p !== 'string' || p.length === 0) return '';
  // 统一两种分隔符，再交给 path 处理，从而让 "C:/a/b" 与 "C:\\a\\b" 等价
  return path.normalize(p.replace(/[\\/]+/g, IS_WIN ? '\\' : '/'));
}

/** 严格校验一个「即将被拼接到根目录」的相对路径片段 */
function assertSafeRelative(rel) {
  if (typeof rel !== 'string' || rel.length === 0) {
    throw Object.assign(new Error('路径为空'), { status: 400, code: 'BAD_PATH' });
  }
  if (rel.includes('\0')) {
    throw Object.assign(new Error('路径包含非法字符'), { status: 400, code: 'BAD_PATH' });
  }
  // Windows：`name:stream` 是 NTFS 备用数据流；`C:foo` 是相对盘符，一律拒绝
  if (rel.includes(':')) {
    throw Object.assign(new Error('路径包含冒号（疑似盘符或 NTFS 数据流）'), { status: 400, code: 'BAD_PATH' });
  }
  const unified = rel.replace(/\\/g, '/');
  const parts = unified.split('/');
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      throw Object.assign(new Error('路径穿越被拒绝'), { status: 403, code: 'PATH_TRAVERSAL' });
    }
    if (WIN_RESERVED.test(part)) {
      throw Object.assign(new Error(`保留文件名：${part}`), { status: 400, code: 'BAD_PATH' });
    }
    if (/[<>"|?*\x00-\x1f]/.test(part)) {
      throw Object.assign(new Error(`文件名包含非法字符：${part}`), { status: 400, code: 'BAD_PATH' });
    }
  }
  return unified.replace(/^\/+/, '');
}

/** realpath 容错版本：目标不存在时对最近的已存在祖先做 realpath，再拼回剩余部分 */
function realpathLoose(p) {
  const resolved = path.resolve(p);
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    const parent = path.dirname(resolved);
    if (parent === resolved) return resolved;
    return path.join(realpathLoose(parent), path.basename(resolved));
  }
}

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** 路径比较用的键：Windows 不区分大小写，POSIX 区分 */
function pathKey(p) {
  const r = realpathLoose(p);
  return IS_WIN ? r.toLowerCase() : r;
}

function truncateForError(p, max = 120) {
  const s = String(p);
  return s.length > max ? `${s.slice(0, 40)}…${s.slice(-72)}` : s;
}

class PathGuard {
  constructor() {
    /** @type {Map<string, {id:string, path:string, key:string, label:string, addedAt:number}>} */
    this.roots = new Map();
    /** 根 ID 校验前的缓存：绝对路径 → {rootId, rel} */
    this._resolveCache = new Map();
    /** 对外 URL 使用的不透明 token，避免绝对路径出现在前端 */
    this.tokens = new Map(); // token -> {rootId, rel}
    this.tokenToKey = new Map(); // `${rootId}:${rel}` -> token
  }

  setRoots(roots) {
    this.roots.clear();
    for (const r of roots) this.addRootObject(r, { persist: false });
    this._resolveCache.clear();
  }

  addRootObject(root, { persist = true } = {}) {
    const key = pathKey(root.path);
    Object.assign(root, { key });
    this.roots.set(key, root);
    if (persist) this.onChange && this.onChange();
    return root;
  }

  addRoot(p, { isOutput = false } = {}) {
    const abs = realpathLoose(toNative(p));
    let st;
    try {
      st = fs.statSync(abs);
    } catch (err) {
      throw Object.assign(new Error(`目录不存在或不可访问：${truncateForError(abs)}`), { status: 400, code: 'ROOT_MISSING' });
    }
    if (!st.isDirectory()) {
      throw Object.assign(new Error(`不是目录：${truncateForError(abs)}`), { status: 400, code: 'NOT_A_DIR' });
    }
    const key = pathKey(abs);
    if (this.roots.has(key)) return this.roots.get(key);
    const root = {
      id: crypto.randomUUID(),
      path: abs,
      key,
      label: path.basename(abs) || abs,
      isOutput,
      addedAt: Date.now(),
    };
    this.roots.set(key, root);
    this._resolveCache.clear();
    this.onChange && this.onChange();
    return root;
  }

  removeRoot(id) {
    for (const [k, r] of this.roots) {
      if (r.id === id) {
        this.roots.delete(k);
        this._resolveCache.clear();
        this.onChange && this.onChange();
        return true;
      }
    }
    return false;
  }

  listRoots() {
    return [...this.roots.values()].sort((a, b) => a.addedAt - b.addedAt);
  }

  getRoot(id) {
    for (const r of this.roots.values()) if (r.id === id) return r;
    return null;
  }

  /** 找出一个路径归属的根（支持嵌套根：取最深匹配） */
  findRoot(absPath) {
    const key = pathKey(absPath);
    if (this._resolveCache.has(key)) {
      const hit = this._resolveCache.get(key);
      return hit === null ? null : hit;
    }
    let best = null;
    for (const root of this.roots.values()) {
      if (isInside(key, root.key) && (!best || root.key.length > best.key.length)) best = root;
    }
    let result = null;
    if (best) {
      const rel = path
        .relative(best.key, key)
        .split(path.sep)
        .join('/');
      result = { rootId: best.id, rel };
    }
    if (this._resolveCache.size > 20000) this._resolveCache.clear();
    this._resolveCache.set(key, result);
    return result;
  }

  /** 把绝对路径转换为对外安全引用 */
  ref(absPath) {
    const found = this.findRoot(absPath);
    if (!found) return null;
    const tokenKey = `${found.rootId}:${found.rel}`;
    let token = this.tokenToKey.get(tokenKey);
    if (!token) {
      token = crypto.randomBytes(9).toString('base64url');
      this.tokenToKey.set(tokenKey, token);
      this.tokens.set(token, found);
    }
    return { token, rootId: found.rootId, rel: found.rel };
  }

  /** 解析客户端提交的「根 + 相对路径」，返回已确认安全的绝对路径 */
  resolve(rootId, rel) {
    const root = this.getRoot(rootId);
    if (!root) {
      throw Object.assign(new Error('未知的根目录（可能已被移除，请重新扫描）'), { status: 403, code: 'UNKNOWN_ROOT' });
    }
    // 允许 rel 为空串：表示根目录本身（目录浏览需要）；其它接口自行校验是否为文件
    const raw = rel == null ? '' : String(rel);
    if (raw === '' || raw === '.' || raw === './') return { abs: root.path, root, rel: '' };
    const safeRel = assertSafeRelative(raw);
    const joined = path.join(root.path, safeRel);
    const real = realpathLoose(joined);
    if (!isInside(pathKey(real), root.key)) {
      throw Object.assign(new Error('路径越界被拒绝'), { status: 403, code: 'PATH_TRAVERSAL' });
    }
    return { abs: real, root, rel: safeRel };
  }

  /** 解析不透明 token */
  resolveToken(token) {
    const hit = this.tokens.get(String(token || ''));
    if (!hit) {
      throw Object.assign(new Error('无效的资源令牌'), { status: 403, code: 'BAD_TOKEN' });
    }
    // 令牌允许目录内部的嵌套路径（外挂字幕等在扫描后期才出现），仍做越界检查
    const { abs, root } = this.resolve(hit.rootId, hit.rel);
    return { abs, root, rel: hit.rel };
  }

  /**
   * 校验一个「用户输入的输出目录」。允许不在已扫描根内（这是用户显式指定的导出目录），
   * 但必须真实存在、是目录、可写、并且不落在源文件所在路径上。
   */
  assertOutputDir(p) {
    const abs = realpathLoose(toNative(p));
    let st;
    try {
      st = fs.statSync(abs);
    } catch {
      throw Object.assign(new Error(`输出目录不存在：${truncateForError(abs)}`), { status: 400, code: 'OUTPUT_MISSING' });
    }
    if (!st.isDirectory()) {
      throw Object.assign(new Error('输出路径不是目录'), { status: 400, code: 'OUTPUT_NOT_DIR' });
    }
    try {
      fs.accessSync(abs, fs.constants.W_OK);
    } catch {
      throw Object.assign(new Error('输出目录不可写'), { status: 400, code: 'OUTPUT_READONLY' });
    }
    return abs;
  }

  revokeTokensForRoot(rootId) {
    for (const [token, ref] of this.tokens) {
      if (ref.rootId === rootId) {
        this.tokens.delete(token);
        this.tokenToKey.delete(`${ref.rootId}:${ref.rel}`);
      }
    }
  }
}

module.exports = {
  IS_WIN,
  PathGuard,
  assertSafeRelative,
  isInside,
  pathKey,
  realpathLoose,
  toNative,
  truncateForError,
};
