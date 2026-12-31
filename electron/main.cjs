'use strict';
/**
 * MeowParse 桌面版（Electron 主进程）
 * ---------------------------------------------------------------------------
 *  - 只以独立应用窗口打开桌面界面（/desktop/index.html），不再提供系统浏览器启动模式；
 *  - 在 127.0.0.1 的随机端口拉起与命令行版完全相同的本机后端（扫描/解析/播放/处理/导出）；
 *  - 通过 preload 暴露最小桌面能力：选择文件夹、保存文件、打开目录、在文件夹中显示；
 *  - 打包版优先使用 resources/bin 下随包附带的 ffmpeg / ffprobe；
 *  - 退出时关闭 HTTP 服务与 SQLite 连接；单实例锁避免重复启动。
 */
const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, dialog, shell, Menu, ipcMain, nativeTheme, nativeImage } = require('electron');

app.setName('MeowParse');

const APP_ROOT = path.join(__dirname, '..');
// 便携打包布局：<MediaScope>\resources\app\...（resources 目录里有 app/package.json）
// 开发布局：直接用系统的 electron.exe 运行仓库中的 electron/main.cjs
// 便携打包布局：APP_ROOT 位于 resources/app（父目录名为 resources）；开发布局中 APP_ROOT 为项目根目录。
// 注意：不能用 process.resourcesPath 判断 —— 它指向 Electron 运行时的 resources 目录，而不是应用包目录。
const PACKAGED_LAYOUT = (() => { try { return path.basename(path.dirname(APP_ROOT)).toLowerCase() === 'resources' && fs.existsSync(path.join(APP_ROOT, 'package.json')); } catch { return false; } })();

const argv = process.argv.slice(1);
// 可选：通过环境变量传入额外的 Chromium 启动开关（仅用于特定环境的兼容性/调试，例如无 GPU 会话）
if (process.env.MEOWPARSE_EXTRA_CHROMIUM_FLAGS) { for (const f of process.env.MEOWPARSE_EXTRA_CHROMIUM_FLAGS.split(/\s+/).filter(Boolean)) { try { app.commandLine.appendSwitch(f.replace(/^--/, '').split('=')[0], f.includes('=') ? f.slice(f.indexOf('=') + 1) : undefined); } catch { /* ignore */ } } }
const HAS = (flag) => argv.includes(flag);
function argValue(name, fallback) {
  const eq = argv.find((a) => a.startsWith(name + '='));
  if (eq) return eq.slice(name.length + 1);
  const i = argv.indexOf(name);
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--')) return argv[i + 1];
  return fallback;
}
// Electron 的 asar 内不能直接执行原生二进制；ffmpeg 放在 resources/bin 或用户 data/bin
const DATA_DIR = argValue('--data-dir', process.env.MEDIASCOPE_DATA_DIR || path.join(app.getPath('userData'), 'data'));
// 从旧版本（MediaScope 1.0.x）升级：首次启动且未显式指定数据目录时，自动复制旧数据（索引/设置/下载）到 MeowParse 数据目录
const LEGACY_DATA_DIR = path.join(app.getPath('appData'), 'MediaScope', 'data');
try { if (!fs.existsSync(DATA_DIR) && fs.existsSync(LEGACY_DATA_DIR) && !process.env.MEDIASCOPE_DATA_DIR && !argValue('--data-dir', '')) { fs.mkdirSync(path.dirname(DATA_DIR), { recursive: true }); fs.cpSync(LEGACY_DATA_DIR, DATA_DIR, { recursive: true }); } } catch { /* ignore */ }
const HEADLESS_SMOKE = HAS('--smoke');
let mainWindow = null;
let server = null;
let appUrl = '';

function findBundledBin(name) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  // 打包布局下应用资源位于 resources/（APP_ROOT = resources/app）；Electron 的 process.resourcesPath 指向运行时自己的目录，不能依赖它
  const resDir = PACKAGED_LAYOUT ? path.dirname(APP_ROOT) : (process.resourcesPath || '');
  const candidates = [
    path.join(resDir, 'bin', exe),
    path.join(DATA_DIR, 'bin', exe),
    path.join(APP_ROOT, 'data', 'bin', exe),
    path.join(process.resourcesPath || '', 'bin', exe),
  ];
  for (const c of candidates) { try { if (c && fs.existsSync(c)) return c; } catch { /* next */ } }
  return null;
}

async function startServer() {
  const { Router, createServer } = require('../src/lib/http');
  const { MediaDB } = require('../src/lib/db');
  const { FFmpeg } = require('../src/lib/ffmpeg');
  const { PathGuard } = require('../src/lib/paths');
  const { Library } = require('../src/lib/library');
  const apiRoutes = require('../src/routes/api');
  const linkRoutes = require('../src/routes/links');
  // Electron 进程的 process.resourcesPath 指向 Electron 运行时自己的 resources 目录（如 C:\\...\\electron\\resources），
  // 而不是应用包目录；这里把打包后的 resources 目录显式告知链接解析模块，使其能定位 resources\\bin\\yt-dlp.exe
  if (PACKAGED_LAYOUT) { try { process.env.MEOWPARSE_RESOURCES_DIR = path.dirname(APP_ROOT); } catch { /* ignore */ } }
  const pkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8'));

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(path.join(DATA_DIR, 'downloads'), { recursive: true });
  fs.mkdirSync(path.join(DATA_DIR, 'output'), { recursive: true });
  const db = new MediaDB(DATA_DIR);
  await db.open();
  const bundledFfmpeg = findBundledBin('ffmpeg');
  const bundledFfprobe = findBundledBin('ffprobe');
  const ffmpeg = new FFmpeg({ dataDir: DATA_DIR, override: { ffmpeg: bundledFfmpeg || process.env.MEDIASCOPE_DESKTOP_FFMPEG || undefined, ffprobe: bundledFfprobe || process.env.MEDIASCOPE_DESKTOP_FFPROBE || undefined } });
  // 让链接解析子进程（yt-dlp）能找到随包附带的 ffmpeg。
  if (bundledFfmpeg) { const dir = path.dirname(bundledFfmpeg); process.env.PATH = dir + path.delimiter + (process.env.PATH || ''); }
  if (!ffmpeg.available && bundledFfprobe) { ffmpeg.ffprobe = bundledFfprobe; ffmpeg.available = true; }
  if (!ffmpeg.ffmpegAvailable && bundledFfmpeg) { ffmpeg.ffmpeg = bundledFfmpeg; ffmpeg.ffmpegAvailable = true; }
  // 打包内置优先：即使环境变量/PATH 没配好，也要用 resources/bin 下的 ffmpeg / ffprobe
  if (bundledFfmpeg) { ffmpeg.ffmpeg = bundledFfmpeg; ffmpeg.ffmpegAvailable = true; }
  if (bundledFfprobe) { ffmpeg.ffprobe = bundledFfprobe; ffmpeg.available = true; }

  const guard = new PathGuard();
  const library = new Library({ db, ffmpeg, guard, dataDir: DATA_DIR });
  await library.init();
  const { SettingsStore } = require('../src/lib/settings');
  const { ArchiveManager } = require('../src/lib/archive');
  // 归档根目录默认取系统「下载」目录（由 Electron 的已知文件夹 API 解析，兼容被重定向的下载目录）
  const settings = new SettingsStore({ dataDir: DATA_DIR, defaults: { archiveRoot: app.getPath('downloads') } });
  await settings.load();
  const archive = new ArchiveManager({ dataDir: DATA_DIR, ffmpeg, settings, library, guard });
  const appCtx = { version: pkg.version, productName: pkg.productName || 'MeowParse', library, db, ffmpeg, guard, dataDir: DATA_DIR, settings, archive };
  // 系统回收站由 Electron 的 shell.trashItem 完成（Windows 回收站 / macOS 废纸篓 / Linux trash）。
  appCtx.trashItem = async (filePath) => { await shell.trashItem(filePath); };
  const router = new Router();
  // 链接解析路由必须先于 apiRoutes（其末尾有 /api/* 兜底 404）
  linkRoutes(router, appCtx);
  const archiveRoutes = require('../src/routes/archive');
  archiveRoutes(router, appCtx);
  apiRoutes(router, appCtx);
  const staticDir = path.join(APP_ROOT, 'src', 'web');
  const httpServer = createServer(router, { staticDir });
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(0, '127.0.0.1', resolve);
  });
  const port = httpServer.address().port;
  return { httpServer, url: `http://127.0.0.1:${port}`, db, appCtx, settings };
}

function createWindow(url) {
  try {
    const savedTheme = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'settings.json'), 'utf8')).theme;
    if (['light', 'dark', 'system'].includes(savedTheme)) nativeTheme.themeSource = savedTheme;
  } catch { /* 设置尚未创建时保持默认浅色 */ }
  mainWindow = new BrowserWindow({
    width: 1380, height: 880, minWidth: 1040, minHeight: 680, center: true, show: false,
    backgroundColor: '#f5f6fa', title: 'MeowParse',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, backgroundThrottling: false,
    },
  });
  mainWindow.once('ready-to-show', () => { if (mainWindow) mainWindow.show(); });
  mainWindow.loadURL(`${url}/desktop/index.html`);
  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/i.test(target)) shell.openExternal(target);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, target) => {
    try { const u = new URL(target); const base = new URL(url); if (u.origin !== base.origin) event.preventDefault(); } catch { event.preventDefault(); }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

function buildMenu() {
  return Menu.buildFromTemplate([
    { label: '文件', submenu: [
      { label: '打开数据目录', click: () => { shell.openPath(DATA_DIR).catch(() => {}); } },
      { type: 'separator' },
      { label: '退出', role: 'quit' },
    ] },
    { label: '视图', submenu: [
      { role: 'reload', label: '刷新' },
      { role: 'togglefullscreen', label: '切换全屏' },
      { type: 'separator' },
      { role: 'toggleDevTools', label: '开发者工具' },
    ] },
    { label: '帮助', submenu: [
      { label: '关于 MeowParse', click: () => {
        let icon;
        try { icon = nativeImage && nativeImage.createFromPath ? nativeImage.createFromPath(path.join(__dirname, 'icon.png')) : undefined; } catch { icon = undefined; }
        dialog.showMessageBox(mainWindow, { type: 'info', title: '关于 MeowParse', icon, message: `MeowParse ${app.getVersion()}`, detail: '开发者：Czz\n本地音视频解析、播放与链接下载工具\n本地文件仅在本机处理，不上传任何数据。' }).catch(() => {});
      } },
    ] },
  ]);
}

function registerIpc() {
  ipcMain.handle('mediascope:info', () => ({ url: appUrl, dataDir: DATA_DIR, packaged: app.isPackaged, version: app.getVersion() }));

  // 供渲染进程读取当前归档/主题设置，确保重启后窗口颜色与设置同步
  ipcMain.handle('mediascope:get-settings', async () => {
    try { return JSON.parse(await fs.promises.readFile(path.join(DATA_DIR, 'settings.json'), 'utf8')); } catch { return null; }
  });

  ipcMain.handle('mediascope:theme-changed', (event, theme) => {
    if (['light', 'dark', 'system'].includes(theme)) { try { nativeTheme.themeSource = theme; } catch { /* ignore */ } }
    return { ok: true };
  });

  ipcMain.handle('mediascope:pick-folder', async () => {
    try {
      const r = await dialog.showOpenDialog(mainWindow, { title: '选择媒体文件夹', buttonLabel: '选择此文件夹', properties: ['openDirectory'] });
      if (r.canceled || !r.filePaths || !r.filePaths.length) return null;
      return r.filePaths[0];
    } catch { return null; }
  });

  ipcMain.handle('mediascope:save-file', async (event, opts) => {
    try {
      const o = opts && typeof opts === 'object' ? opts : {};
      const rawName = path.basename(String(o.defaultName || 'mediascope-export'));
      const defaultDir = app.getPath('downloads') || app.getPath('documents') || DATA_DIR;
      const r = await dialog.showSaveDialog(mainWindow, { title: '保存文件', defaultPath: path.join(defaultDir, rawName) });
      if (r.canceled || !r.filePath) return { canceled: true, saved: false };
      if (o.buffer) await fs.promises.writeFile(r.filePath, Buffer.from(o.buffer));
      else await fs.promises.writeFile(r.filePath, String(o.content == null ? '' : o.content), 'utf8');
      return { saved: true, path: r.filePath };
    } catch (err) { return { saved: false, error: err && err.message ? err.message : String(err) }; }
  });

  ipcMain.handle('mediascope:open-path', async (event, p) => {
    if (typeof p !== 'string' || !p) return { ok: false };
    const err = await shell.openPath(p).catch((e) => String(e));
    return err ? { ok: false, error: err } : { ok: true };
  });

  ipcMain.handle('mediascope:show-item', async (event, p) => {
    if (typeof p !== 'string' || !p) return false;
    try { shell.showItemInFolder(p); return true; } catch { return false; }
  });

  ipcMain.handle('mediascope:pick-file', async () => {
    try {
      const r = await dialog.showOpenDialog(mainWindow, { title: '选择视频或音乐文件', buttonLabel: '选择文件', properties: ['openFile', 'multiSelections'], filters: [
        { name: '音视频文件', extensions: ['mp4', 'mkv', 'mov', 'flv', 'avi', 'webm', 'wmv', 'ts', 'm4v', 'mp3', 'flac', 'm4a', 'wav', 'aac', 'ogg', 'opus', 'wma'] },
        { name: '所有文件', extensions: ['*'] },
      ] });
      if (r.canceled || !r.filePaths || !r.filePaths.length) return null;
      return r.filePaths;
    } catch { return null; }
  });

  // 文件管理器：选择一个或多个本地视频/音乐（不打开文件内容，交给本机归档解析流程）。
  ipcMain.handle('mediascope:pick-files', async () => {
    try {
      const r = await dialog.showOpenDialog(mainWindow, { title: '选择要归档的视频或音乐', buttonLabel: '选择文件', properties: ['openFile', 'multiSelections'], filters: [
        { name: '视频与音乐', extensions: ['mp4', 'mkv', 'mov', 'flv', 'avi', 'webm', 'wmv', 'ts', 'm4v', 'mp3', 'flac', 'm4a', 'wav', 'aac', 'ogg', 'opus', 'wma'] },
        { name: '所有文件', extensions: ['*'] },
      ] });
      return r.canceled ? [] : (r.filePaths || []);
    } catch { return []; }
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); } });
  app.whenReady().then(async () => {
    try {
      if (process.platform === 'win32') { try { app.setAppUserModelId('MeowParse.Desktop'); } catch { /* ignore */ } }
      registerIpc();
      const started = await startServer();
      server = started;
      appUrl = started.url;
      process.env.MEDIASCOPE_APP_URL = appUrl;
      if (HEADLESS_SMOKE) {
        const health = await (await fetch(`${appUrl}/api/health`)).json();
        const page = await (await fetch(`${appUrl}/desktop/index.html`)).text();
        process.stdout.write(`[smoke] url=${appUrl} db=${health.db && health.db.engine} ffmpeg=${health.ffmpeg && health.ffmpeg.ffmpeg} ffprobe=${health.ffmpeg && health.ffmpeg.ffprobe} desktopUi=${page.includes('desktop.css')} dataDir=${DATA_DIR}\n`);
        const ms = Number((argv.find((a) => a.startsWith('--smoke-timeout=')) || '').split('=')[1]) || 4000;
        setTimeout(() => { try { server.httpServer.close(); } catch { /* ignore */ } app.quit(); }, ms);
        return;
      }
      Menu.setApplicationMenu(buildMenu());
      createWindow(appUrl);
    } catch (err) {
      dialog.showErrorBox('MeowParse 启动失败', String(err && err.stack ? err.stack : err));
      app.quit();
    }
  });
  app.on('activate', () => { if (!mainWindow && appUrl) createWindow(appUrl); });
  app.on('window-all-closed', () => {
    app.quit();
  });
  app.on('before-quit', async () => {
    try { if (server && server.httpServer) server.httpServer.close(); } catch { /* ignore */ }
    try { if (server && server.db) await server.db.close(); } catch { /* ignore */ }
  });
}
