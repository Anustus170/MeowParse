#!/usr/bin/env node
'use strict';
/**
 * MeowParse — 本地音视频解析、播放与链接下载工具（命令行 Web 版入口）
 * 启动：node bin/media-scope.js [--port 8765] [--data-dir <dir>] [--open] [--no-open]
 * 默认只监听 127.0.0.1；不发起任何外部网络请求。
 */
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function parseArgs(argv) {
  const opts = { port: 8765, host: '127.0.0.1', dataDir: path.join(ROOT, 'data'), open: true };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => {
      i += 1;
      return argv[i];
    };
    if (a === '--port' || a === '-p') opts.port = Number(next());
    else if (a === '--data-dir') opts.dataDir = path.resolve(next());
    else if (a === '--open') opts.open = true;
    else if (a === '--no-open') opts.open = false;
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--version' || a === '-v') opts.version = true;
  }
  if (!Number.isFinite(opts.port) || opts.port < 0 || opts.port > 65535) opts.port = 8765;
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
if (opts.help) {
  process.stdout.write([
    `MeowParse ${pkg.version} — 本地音视频解析与播放工具`,
    '',
    '用法：node bin/media-scope.js [选项]',
    '',
    '  -p, --port <端口>       监听端口（默认 8765；只绑定 127.0.0.1）',
    '      --data-dir <目录>   索引/封面/导出目录（默认 ./data）',
    '      --open              启动后自动打开浏览器（默认行为）',
    '      --no-open           不自动打开浏览器',
    '  -h, --help              显示帮助',
    '  -v, --version           显示版本',
    '',
    '环境变量：FFMPEG_PATH / FFPROBE_PATH 可指定可执行文件；MEDIADB_PYTHON 可指定 Python。',
    '',
  ].join('\n'));
  process.exit(0);
}
if (opts.version) {
  process.stdout.write(`${pkg.version}\n`);
  process.exit(0);
}

const { Router, createServer } = require(path.join(ROOT, 'src/lib/http'));
const { MediaDB } = require(path.join(ROOT, 'src/lib/db'));
const { FFmpeg } = require(path.join(ROOT, 'src/lib/ffmpeg'));
const { PathGuard } = require(path.join(ROOT, 'src/lib/paths'));
const { Library } = require(path.join(ROOT, 'src/lib/library'));
const apiRoutes = require(path.join(ROOT, 'src/routes/api'));
const linkRoutes = require(path.join(ROOT, 'src/routes/links'));
const archiveRoutes = require(path.join(ROOT, 'src/routes/archive'));
const { SettingsStore } = require(path.join(ROOT, 'src/lib/settings'));
const { ArchiveManager } = require(path.join(ROOT, 'src/lib/archive'));

async function main() {
  fs.mkdirSync(opts.dataDir, { recursive: true });
  fs.mkdirSync(path.join(opts.dataDir, 'output'), { recursive: true });
  fs.mkdirSync(path.join(opts.dataDir, 'exports'), { recursive: true });

  const db = new MediaDB(opts.dataDir);
  await db.open();
  const ffmpeg = new FFmpeg({ dataDir: opts.dataDir });
  const guard = new PathGuard();
  const library = new Library({ db, ffmpeg, guard, dataDir: opts.dataDir });
  await library.init();
  const settings = new SettingsStore({ dataDir: opts.dataDir });
  await settings.load();
  const archive = new ArchiveManager({ dataDir: opts.dataDir, ffmpeg, settings, library, guard });

  const app = {
    version: pkg.version,
    productName: pkg.productName || 'MeowParse',
    library,
    db,
    ffmpeg,
    guard,
    dataDir: opts.dataDir,
    settings,
    archive,
  };

  const router = new Router();
  // 链接解析路由必须在 apiRoutes 之前注册：apiRoutes 末尾有 /api/* 兜底 404
  linkRoutes(router, app);
  // 归档路由同理必须先于 apiRoutes 的 /api/* 兜底
  archiveRoutes(router, app);
  apiRoutes(router, app);

  const server = createServer(router, { staticDir: path.join(ROOT, 'src/web') });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      process.stderr.write(`端口 ${opts.port} 已被占用。请换一个端口：node bin/media-scope.js --port ${opts.port + 1}\n`);
    } else {
      process.stderr.write(`服务启动失败：${err.message}\n`);
    }
    process.exit(1);
  });

  server.listen(opts.port, opts.host, () => {
    const addr = server.address();
    const url = `http://127.0.0.1:${addr.port}`;
    const st = ffmpeg.status();
    const lines = [
      '',
      `  ${pkg.productName || 'MeowParse'} ${pkg.version} 已启动（本地影音解析 · 播放 · 链接下载）`,
      `  ➜ 打开浏览器访问：${url}`,
      `  数据目录：${opts.dataDir}`,
      `  归档目录：${settings.get('archiveRoot')}（${settings.get('archiveMode') === 'copy' ? '复制' : '移动'}）`,
      `  界面主题：${settings.get('theme')}`,
      `  索引引擎：${db.engine}${db.fallbackReason && db.engine === 'json' ? `（降级原因：${db.fallbackReason}）` : ''}`,
      `  ffprobe ：${st.ffprobe ? `${st.ffprobeVersion}（${st.ffprobePath}）` : '未找到 → 使用内置解析器（部分字段缺失）'}`,
      `  ffmpeg  ：${st.ffmpeg ? `${st.ffmpegVersion}（${st.ffmpegPath}）` : '未找到 → 播放/解析可用，提取与裁剪不可用'}`,
      `  链接解析：${app.linkParser && app.linkParser.status().available ? 'yt-dlp ' + app.linkParser.status().version + ' 就绪（支持 1800+ 站点）' : '未找到 yt-dlp → 链接解析不可用（安装 yt-dlp 或放入 data\\\\bin）'}`,
      st.installGuide.length ? `  安装指引：\n${st.installGuide.map((l) => `    ${l}`).join('\n')}` : '',
      '  按 Ctrl+C 退出',
      '',
    ];
    process.stdout.write(lines.filter((l) => l !== '').join('\n') + '\n');

    if (opts.open) openBrowser(url);
  });

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    server.close();
    try {
      await db.close();
    } catch {
      /* ignore */
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

function openBrowser(url) {
  try {
    if (process.env.MEDIASCOPE_NO_BROWSER === '1') return;
    let cmd;
    let args;
    if (process.platform === 'win32') {
      cmd = 'cmd';
      args = ['/c', 'start', '', url];
    } else if (process.platform === 'darwin') {
      cmd = 'open';
      args = [url];
    } else {
      cmd = 'xdg-open';
      args = [url];
    }
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    /* 打不开浏览器不影响服务 */
  }
}

main().catch((err) => {
  process.stderr.write(`启动失败：${err && err.stack ? err.stack : err}\n`);
  process.exit(1);
});
