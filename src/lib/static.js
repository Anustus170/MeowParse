'use strict';
/**
 * 静态资源服务：仅暴露 src/web 目录，禁止穿越、拒绝隐藏文件、强制 MIME。
 */
const fs = require('node:fs');
const path = require('node:path');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

function sendIndex(res, filePath) {
  let html = fs.readFileSync(filePath, 'utf8');
  html = html.replace('__CSP_NONCE__', res.locals && res.locals.nonce ? res.locals.nonce : '');
  const body = Buffer.from(html, 'utf8');
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
  });
  res.end(body);
  return true;
}

function serveStatic(req, res, pathname, staticDir) {
  let rel = pathname;
  if (rel === '/' || rel === '') rel = '/index.html';
  const safeRel = path.posix.normalize(rel).replace(/^\/+/, '');
  if (safeRel.includes('..') || safeRel.split('/').some((p) => p.startsWith('.'))) {
    res.writeHead(403).end('forbidden');
    return true;
  }
  const abs = path.join(staticDir, safeRel);
  if (!abs.startsWith(staticDir)) {
    res.writeHead(403).end('forbidden');
    return true;
  }
  let st;
  try {
    st = fs.statSync(abs);
  } catch {
    return false;
  }
  if (!st.isFile()) return false;

  if (abs.endsWith('.html')) return sendIndex(res, abs);

  const ext = path.extname(abs).toLowerCase();
  const body = fs.readFileSync(abs);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=60',
  });
  res.end(body);
  return true;
}

module.exports = { serveStatic };
