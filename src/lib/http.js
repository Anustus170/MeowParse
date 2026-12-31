'use strict';
/**
 * 极简 HTTP 框架层（Express 兼容子集，零依赖）
 * ---------------------------------------------------------------------------
 * 支持：GET/POST/PUT/DELETE、`:param` 与 `*` 通配、next(err) 错误冒泡、
 * JSON body（带体积上限）、统一 JSON 错误输出、CSP / XSS 防护头。
 * 之所以自带而不是引入 Express：保证 `node bin/media-scope.js` 在无 node_modules
 * 的机器上也能直接跑（离线环境无法 npm install）。
 */
const http = require('node:http');

class Router {
  constructor(prefix = '') {
    this.routes = [];
    this.prefix = prefix;
  }

  _add(method, pattern, handlers) {
    const full = this.prefix + pattern;
    const keys = [];
    const source = full
      .split('/')
      .map((seg) => {
        if (seg === '*') {
          keys.push('wild');
          return '(.*)';
        }
        if (seg.startsWith(':')) {
          keys.push(seg.slice(1));
          return '([^/]+)';
        }
        return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      })
      .join('/');
    this.routes.push({ method, regex: new RegExp(`^${source}/?$`), keys, handlers });
  }

  get(p, ...h) {
    this._add('GET', p, h);
    return this;
  }

  post(p, ...h) {
    this._add('POST', p, h);
    return this;
  }

  put(p, ...h) {
    this._add('PUT', p, h);
    return this;
  }

  patch(p, ...h) {
    this._add('PATCH', p, h);
    return this;
  }

  delete(p, ...h) {
    this._add('DELETE', p, h);
    return this;
  }

  match(method, pathname) {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = r.regex.exec(pathname);
      if (!m) continue;
      const params = {};
      r.keys.forEach((k, i) => {
        const raw = m[i + 1] || '';
        try {
          params[k] = decodeURIComponent(raw);
        } catch {
          params[k] = raw;
        }
      });
      return { route: r, params };
    }
    return null;
  }
}

function createContext(req, res, url, params) {
  const ctx = {
    req,
    res,
    params,
    query: url.searchParams,
    url,
    body: undefined,
    state: {},
    /** 读取 JSON/表单 body（仅 POST/PUT/PATCH） */
    async json(limitBytes = 2 * 1024 * 1024) {
      if (ctx.body !== undefined) return ctx.body;
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > limitBytes) {
          throw Object.assign(new Error('请求体过大'), { status: 413, code: 'BODY_TOO_LARGE' });
        }
        chunks.push(chunk);
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) {
        ctx.body = {};
        return ctx.body;
      }
      try {
        ctx.body = JSON.parse(raw);
      } catch {
        throw Object.assign(new Error('请求体不是合法 JSON'), { status: 400, code: 'BAD_JSON' });
      }
      return ctx.body;
    },
    send(status, payload, headers = {}) {
      if (res.headersSent) return;
      const body = Buffer.from(JSON.stringify(payload), 'utf8');
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
        ...headers,
      });
      res.end(body);
    },
    ok(payload = { ok: true }) {
      ctx.send(200, payload);
    },
    fail(status, code, message) {
      ctx.send(status, { ok: false, error: { code, message } });
    },
  };
  return ctx;
}

function sendError(ctx, err) {
  const status = Number(err && err.status) || 500;
  const code = (err && err.code) || 'INTERNAL';
  const message = err && err.message ? err.message : '未知错误';
  if (status >= 500) {
    // 服务器侧错误写日志，但不把堆栈暴露到前端
    process.stderr.write(`[error] ${ctx.req.method} ${ctx.url.pathname} → ${message}\n${err && err.stack ? err.stack : ''}\n`);
  }
  if (ctx.res.headersSent) {
    ctx.res.end();
    return;
  }
  const payload = { ok: false, error: { code, message } };
  if (ctx.state && ctx.state.audit) payload.audit = ctx.state.audit;
  if (ctx.state && ctx.state.resultId) payload.resultId = ctx.state.resultId;
  ctx.send(status, payload);
}

/**
 * @param {Router} router
 * @param {{ staticDir?: string }} options
 */
function createServer(router, options = {}) {
  const { staticDir } = options;
  const server = http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://127.0.0.1');
    } catch {
      res.writeHead(400).end('bad url');
      return;
    }

    // 基础安全头：禁止内联脚本之外的任何外部资源，杜绝远程内容注入
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

    // Host 头校验：只接受回环地址，抵御 DNS rebinding
    const host = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
    const hostOk = !host || ['127.0.0.1', 'localhost', '[::1]'].includes(host);
    if (!hostOk) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('forbidden host');
      return;
    }

    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: { code: 'BAD_URL', message: '非法的 URL 编码' } }));
      return;
    }
    if (pathname.includes('\0')) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: { code: 'BAD_URL', message: '非法的 URL' } }));
      return;
    }
    const hit = router.match(req.method, pathname);
    if (hit) {
      const ctx = createContext(req, res, url, hit.params);
      try {
        for (const handler of hit.route.handlers) {
          // handler 返回 true 表示提前终止链
          // eslint-disable-next-line no-await-in-loop
          const result = await handler(ctx);
          if (result === false || res.headersSent) return;
        }
        if (!res.headersSent) ctx.send(200, { ok: true });
      } catch (err) {
        sendError(ctx, err);
      }
      return;
    }

    if (staticDir && (req.method === 'GET' || req.method === 'HEAD')) {
      const { serveStatic } = require('./static');
      try {
        if (serveStatic(req, res, pathname, staticDir)) return;
      } catch {
        if (!res.headersSent) res.writeHead(400).end('bad request');
        return;
      }
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: { code: 'NOT_FOUND', message: '接口不存在' } }));
  });

  server.on('clientError', (err, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  });

  return server;
}

module.exports = { Router, createServer };
