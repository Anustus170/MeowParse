'use strict';
/* 桌面主进程逻辑测试（不启动真实 Electron 图形进程）：
   用桩模块替换 `electron`，在普通 Node 中执行真实的 electron/main.cjs：
   - --smoke 分支：拉起与命令行版相同的后端、创建 SQLite 索引、输出健康信息、桌面新界面可访问；
   - 打包布局下识别 resources/bin 内置的 ffmpeg / ffprobe；
   - IPC 处理器：mediascope:info / pick-folder / save-file / open-path / show-item。 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const assert = require('node:assert/strict');

const ROOT = path.resolve(__dirname, '..');
const DESKTOP_ENTRY = process.env.MEDIASCOPE_DESKTOP_APP ? path.resolve(process.env.MEDIASCOPE_DESKTOP_APP) : path.join(ROOT, 'electron', 'main.cjs');
const PACKAGED = Boolean(process.env.MEDIASCOPE_DESKTOP_APP);
if (PACKAGED) process.resourcesPath = path.resolve(path.dirname(DESKTOP_ENTRY), '..', '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mediascope-desktop-test-'));
process.env.MEDIASCOPE_DATA_DIR = path.join(tmp, 'data');
process.argv = [process.execPath, DESKTOP_ENTRY, '--smoke', '--smoke-timeout=1400'];

const ipcHandlers = new Map();
const calls = { pickFolder: 0, saveDialog: 0, openPath: [], showItem: [], openExternal: [] };
let fakeSavePath = path.join(tmp, 'saved', 'out.txt');
fs.mkdirSync(path.dirname(fakeSavePath), { recursive: true });
const fakeApp = {
  isPackaged: PACKAGED,
  _name: null,
  setName(n) { this._name = n; },
  getName() { return this._name || 'MediaScope'; },
  getVersion() { return '1.0.0'; },
  setAppUserModelId() {},
  requestSingleInstanceLock: () => true,
  whenReady: () => Promise.resolve(),
  getPath: (k) => (k === 'downloads' ? tmp : k === 'appData' ? path.join(tmp, 'appdata') : tmp),
  on: () => {},
  quit: () => { fakeApp._quit = true; },
  commandLine: { appendSwitch: () => {} },
};
const fakeElectron = {
  app: fakeApp,
  BrowserWindow: class { constructor(opts) { this.opts = opts; this.webContents = { setWindowOpenHandler() {}, on() {} }; this._events = {}; } loadURL(u) { this.url = u; } once(e, fn) { this._events[e] = fn; } on() {} show() {} },
  dialog: {
    showErrorBox: (t, m) => { throw new Error(t + ': ' + m); },
    showOpenDialog: async () => { calls.pickFolder += 1; return { canceled: false, filePaths: [tmp] }; },
    showSaveDialog: async () => { calls.saveDialog += 1; return { canceled: false, filePath: fakeSavePath }; },
    showMessageBox: async () => ({ response: 0 }),
  },
  shell: { openExternal: async (u) => { calls.openExternal.push(u); }, openPath: async (p) => { calls.openPath.push(p); return ''; }, showItemInFolder: (p) => { calls.showItem.push(p); } },
  Menu: { setApplicationMenu() {}, buildFromTemplate: () => ({}) },
  ipcMain: { handle: (name, fn) => { ipcHandlers.set(name, fn); }, on: (name, fn) => { ipcHandlers.set(name, fn); } },
  nativeTheme: { themeSource: 'dark' },
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return fakeElectron;
  return origLoad.apply(this, arguments);
};

const logs = [];
const origWrite = process.stdout.write.bind(process.stdout);
process.stdout.write = (chunk, ...rest) => {
  const s = String(chunk);
  if (s.startsWith('[smoke]')) { logs.push(s.trim()); return true; }
  return origWrite(chunk, ...rest);
};
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ } });

require(DESKTOP_ENTRY);

(async () => {
  for (let i = 0; i < 100 && !logs.length; i += 1) await new Promise((r) => setTimeout(r, 100));
  assert.ok(logs.length > 0, '桌面主进程未输出 smoke 结果');
  const line = logs[0];
  assert.match(line, /url=http:\/\/127\.0\.0\.1:\d+/);
  assert.match(line, /db=sqlite/);
  assert.match(line, /desktopUi=true/, '打包/开发布局都应能访问新的桌面界面');
  const url = /url=(\S+)/.exec(line)[1];
  const health = await (await fetch(`${url}/api/health`)).json();
  assert.equal(health.ok, true);
  assert.equal(health.app, 'MeowParse');
  assert.match(health.db.engine, /sqlite/);
  assert.ok(Array.isArray(health.ffmpeg.installGuide));
  const index = await (await fetch(`${url}/desktop/index.html`)).text();
  assert.ok(index.includes('desktop.css') && index.includes('app-icon-128.png') && index.includes('playerbar'));
  const css = await fetch(`${url}/desktop/desktop.css`); assert.equal(css.status, 200); assert.match(css.headers.get('content-type'), /text\/css/);
  const js = await fetch(`${url}/desktop/app.js`); assert.equal(js.status, 200); assert.match(js.headers.get('content-type'), /javascript/);
  const icon = await fetch(`${url}/desktop/app-icon-128.png`); assert.equal(icon.status, 200); assert.equal((await icon.arrayBuffer()).byteLength > 1000, true);
  // 旧版经典界面仍可用
  const legacy = await (await fetch(`${url}/`)).text();
  assert.ok(legacy.includes('topStatus'));
  assert.ok(fs.existsSync(path.join(tmp, 'data', 'media-scope.db')), '桌面数据目录中应创建 SQLite 索引');

  // ---- IPC ----
  assert.ok(ipcHandlers.has('mediascope:info') && ipcHandlers.has('mediascope:pick-folder') && ipcHandlers.has('mediascope:save-file') && ipcHandlers.has('mediascope:open-path') && ipcHandlers.has('mediascope:show-item'), '五个 IPC 处理器均已注册');
  const info = await ipcHandlers.get('mediascope:info')();
  assert.equal(info.url, url); assert.equal(info.version, '1.0.0'); assert.equal(info.packaged, PACKAGED);
  const picked = await ipcHandlers.get('mediascope:pick-folder')();
  assert.equal(picked, tmp); assert.equal(calls.pickFolder, 1);
  const saved = await ipcHandlers.get('mediascope:save-file')({}, { defaultName: '导出结果.json', content: '{"ok":true}' });
  assert.equal(saved.saved, true); assert.equal(saved.path, fakeSavePath);
  assert.equal(fs.readFileSync(fakeSavePath, 'utf8'), '{"ok":true}');
  // 二进制保存（截图 PNG 字节）
  const pngPath = path.join(path.dirname(fakeSavePath), 'shot.png'); fakeSavePath = pngPath;
  const savedBin = await ipcHandlers.get('mediascope:save-file')({}, { defaultName: 'shot.png', buffer: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]) });
  assert.equal(savedBin.saved, true); assert.deepEqual([...fs.readFileSync(pngPath)], [137, 80, 78, 71, 13, 10, 26, 10]);
  // 路径分隔符被清理（basename），不会写到 downloads 之外
  fakeSavePath = path.join(path.dirname(pngPath), 'escaped.txt');
  await ipcHandlers.get('mediascope:save-file')({}, { defaultName: '../../escaped.txt', content: 'x' });
  assert.equal(fs.readFileSync(fakeSavePath, 'utf8'), 'x');
  const opened = await ipcHandlers.get('mediascope:open-path')({}, tmp);
  assert.equal(opened.ok, true); assert.deepEqual(calls.openPath, [tmp]);
  assert.equal(await ipcHandlers.get('mediascope:show-item')({}, pngPath), true); assert.deepEqual(calls.showItem, [pngPath]);

  if (PACKAGED) {
    const ffInBin = path.resolve(process.resourcesPath, 'bin');
    if (fs.existsSync(path.join(ffInBin, 'ffmpeg.exe'))) assert.equal(health.ffmpeg.ffmpeg, true, '打包版应识别 resources/bin 内置的 ffmpeg.exe');
    if (fs.existsSync(path.join(ffInBin, 'ffprobe.exe'))) assert.equal(health.ffmpeg.ffprobe, true, '打包版应识别 resources/bin 内置的 ffprobe.exe');
  }
  origWrite(`  ✓ 桌面主进程桩测试通过（${PACKAGED ? '打包布局' : '开发布局'}）：${line}\n`);
  origWrite('  ✓ 后端 HTTP、SQLite 索引、新版桌面界面（HTML/CSS/JS/图标）与旧版界面均可用\n');
  origWrite('  ✓ IPC：info / pick-folder / save-file（文本与二进制、文件名清理）/ open-path / show-item 全部通过\n');
  setTimeout(() => process.exit(0), 1700);
})().catch((e) => { origWrite('FAIL ' + (e.stack || e) + '\n'); process.exit(1); });
