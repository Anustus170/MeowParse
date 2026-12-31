'use strict';
/**
 * 本地持久化（索引缓存）
 * ---------------------------------------------------------------------------
 * 驱动优先级：
 *   1. Node 内置 `node:sqlite`（Node ≥ 22.5，DatabaseSync）—— 零依赖、无子进程
 *   2. 子进程 Python `sqlite3`（适配旧版 Node 的兜底，仍使用同一个 .db 文件）
 *   3. JSON 文件（library.json）—— 前两者都不可用时降级，接口保持一致
 *
 * 所有 SQL 都是常量语句 + 参数绑定（`?`），不做字符串拼接用户输入。
 */
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const SCHEMA = `
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS roots (
  id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, label TEXT, is_output INTEGER DEFAULT 0, added_at INTEGER
);
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  root_id TEXT NOT NULL,
  rel TEXT NOT NULL,
  abspath TEXT NOT NULL,
  ext TEXT, kind TEXT, size INTEGER, mtime REAL, ctime REAL,
  status TEXT, error TEXT, media INTEGER DEFAULT 0, parsed_at INTEGER,
  title TEXT, artist TEXT, album TEXT, album_artist TEXT, year INTEGER,
  genre TEXT, track TEXT, comment TEXT, composer TEXT,
  duration REAL, bitrate INTEGER, container TEXT,
  video_codec TEXT, width INTEGER, height INTEGER, fps REAL,
  audio_codec TEXT, sample_rate INTEGER, channels INTEGER, bits_per_sample INTEGER,
  v_bitrate INTEGER, a_bitrate INTEGER, pix_fmt TEXT, color_space TEXT, rotation INTEGER,
  has_cover INTEGER DEFAULT 0, cover_ext TEXT, cover_mime TEXT,
  nr_tracks INTEGER DEFAULT 0, nr_subtitles INTEGER DEFAULT 0,
  subtitle_languages TEXT, audio_languages TEXT, subtitle_files TEXT,
  has_embedded_lyrics INTEGER DEFAULT 0, has_lrc INTEGER DEFAULT 0,
  tags_json TEXT, tracks_json TEXT, subtitles_json TEXT, container_tags_json TEXT, warnings_json TEXT,
  probe_engine TEXT DEFAULT 'none', thumb TEXT,
  favorite INTEGER DEFAULT 0, play_count INTEGER DEFAULT 0,
  last_played INTEGER, position REAL DEFAULT 0, history_pos INTEGER,
  created_at INTEGER DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_files_path ON files(abspath);
CREATE INDEX IF NOT EXISTS ix_files_root ON files(root_id);
CREATE INDEX IF NOT EXISTS ix_files_kind ON files(kind);
CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  abspath TEXT NOT NULL, played_at INTEGER NOT NULL, position REAL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_history_time ON history(played_at DESC);
`;

/** files 表的业务列（INSERT 用；顺序与 SCHEMA 一致） */
const FILE_COLUMNS = [
  'root_id', 'rel', 'abspath', 'ext', 'kind', 'size', 'mtime', 'ctime',
  'status', 'error', 'media', 'parsed_at',
  'title', 'artist', 'album', 'album_artist', 'year', 'genre', 'track', 'comment', 'composer',
  'duration', 'bitrate', 'container',
  'video_codec', 'width', 'height', 'fps', 'audio_codec', 'sample_rate', 'channels',
  'bits_per_sample', 'v_bitrate', 'a_bitrate', 'pix_fmt', 'color_space', 'rotation',
  'has_cover', 'cover_ext', 'cover_mime', 'nr_tracks', 'nr_subtitles',
  'subtitle_languages', 'audio_languages', 'subtitle_files',
  'has_embedded_lyrics', 'has_lrc',
  'tags_json', 'tracks_json', 'subtitles_json', 'container_tags_json', 'warnings_json',
  'probe_engine', 'thumb', 'created_at',
];

// ---------------------------------------------------------------------------
// 1. node:sqlite 驱动
// ---------------------------------------------------------------------------
class NodeSqliteStore {
  constructor(dbFile, schema = SCHEMA) {
    // eslint-disable-next-line global-require
    const { DatabaseSync } = require('node:sqlite');
    this.db = new DatabaseSync(dbFile);
    this.db.exec(schema);
    this.engine = 'node:sqlite';
  }

  async all(sql, params = []) {
    return this.db.prepare(sql).all(...params);
  }

  async run(sql, params = []) {
    return this.db.prepare(sql).run(...params);
  }

  async batch(statements) {
    for (const st of statements) this.db.prepare(st.sql).run(...(st.params || []));
    return { ok: true };
  }

  async close() {
    try {
      this.db.close();
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------------------
// 2. Python sqlite3 桥
// ---------------------------------------------------------------------------
const BRIDGE_PY = [
  'import sys, json, sqlite3',
  'def norm(v):',
  '    if v is None or isinstance(v,(str,int,float)): return v',
  '    if isinstance(v,bool): return 1 if v else 0',
  '    if isinstance(v,bytes): return v.decode("utf-8","replace")',
  '    return v',
  'req = json.loads(sys.stdin.buffer.read().decode("utf-8"))',
  'conn = sqlite3.connect(req["db"], timeout=30)',
  'conn.row_factory = sqlite3.Row',
  'conn.executescript(req.get("schema",""))',
  'cur = conn.cursor()',
  'out = {"ok": True, "rows": []}',
  'try:',
  '    for st in req.get("statements", []):',
  '        cur.execute(st["sql"], [norm(p) for p in st.get("params", [])])',
  '        if cur.description:',
  '            cols = [d[0] for d in cur.description]',
  '            out["rows"] = [dict(zip(cols, [norm(x) for x in row])) for row in cur.fetchall()]',
  '    conn.commit()',
  'except Exception as e:',
  '    out = {"ok": False, "error": type(e).__name__ + ": " + str(e)}',
  'finally:',
  '    conn.close()',
  'sys.stdout.buffer.write(json.dumps(out, ensure_ascii=False).encode("utf-8"))',
].join('\n');

function candidatePythons() {
  const list = [];
  if (process.env.MEDIADB_PYTHON) list.push({ cmd: process.env.MEDIADB_PYTHON, args: [] });
  if (process.platform === 'win32') {
    list.push({ cmd: 'py', args: ['-3'] });
    list.push({ cmd: 'python', args: [] });
    list.push({ cmd: 'python3', args: [] });
  } else {
    list.push({ cmd: 'python3', args: [] });
    list.push({ cmd: 'python', args: [] });
  }
  list.push({
    cmd: path.join(os.homedir(), '.dsh', 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe'),
    args: [],
  });
  return list;
}

function findPython() {
  for (const c of candidatePythons()) {
    if (path.isAbsolute(c.cmd) && !fs.existsSync(c.cmd)) continue;
    try {
      const r = spawnSync(c.cmd, [...c.args, '-c', 'import sqlite3,sys;sys.stdout.write("ok")'], {
        encoding: 'utf8',
        timeout: 8000,
        windowsHide: true,
      });
      if (r.status === 0 && String(r.stdout).includes('ok')) return c;
    } catch {
      /* 下一个 */
    }
  }
  return null;
}

class PythonSqliteStore {
  constructor(dbFile, schema = SCHEMA, python) {
    this.file = dbFile;
    this.schema = schema;
    this.python = python;
    this.queue = Promise.resolve();
    this.engine = 'python-sqlite';
  }

  _exec(statements) {
    const run = async () => {
      const payload = JSON.stringify({ db: this.file, schema: this.schema, statements });
      const child = spawn(this.python.cmd, [...this.python.args, '-c', BRIDGE_PY], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => {
        if (err.length < 8000) err += d;
      });
      child.stdin.on('error', () => {});
      const timer = setTimeout(() => child.kill(), 30000);
      child.stdin.end(payload);
      const code = await new Promise((resolve) => child.on('close', resolve));
      clearTimeout(timer);
      if (!out) throw new Error(`sqlite bridge exited ${code}: ${err.slice(0, 500)}`);
      let result;
      try {
        result = JSON.parse(out);
      } catch {
        throw new Error(`sqlite bridge returned invalid JSON: ${err.slice(0, 300)}`);
      }
      if (result.ok === false) throw new Error(result.error || 'sqlite error');
      return result;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  async all(sql, params = []) {
    const r = await this._exec([{ sql, params }]);
    return r.rows || [];
  }

  async run(sql, params = []) {
    return this._exec([{ sql, params }]);
  }

  async batch(statements) {
    return this._exec(statements);
  }

  async close() {
    await this.queue.catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// 3. JSON 兜底
// ---------------------------------------------------------------------------
class JsonStore {
  constructor(file) {
    this.file = file;
    this.engine = 'json';
    this.data = { roots: [], files: [], history: [], nextId: 1 };
  }

  async init() {
    try {
      const raw = await fsp.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.data = { roots: [], files: [], history: [], nextId: 1, ...parsed };
    } catch {
      /* 新文件 */
    }
  }

  async flush() {
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(this.data), 'utf8');
    await fsp.rename(tmp, this.file);
  }

  async close() {
    await this.flush().catch(() => {});
  }
}

/** JSON 模式下，用最小的 SQL 解释器支撑 library 的查询（按当前业务需要的语句精确匹配） */
function jsonQuery(store, sql, params = []) {
  const s = sql.replace(/\s+/g, ' ').trim();
  const data = store.data;
  const lower = s.toLowerCase();
  if (lower.startsWith('select id, path, label, is_output, added_at from roots')) {
    return data.roots.map((r) => ({ ...r })).sort((a, b) => a.added_at - b.added_at);
  }
  if (lower === 'delete from roots') {
    data.roots = [];
    return [];
  }
  if (lower.startsWith('insert or replace into roots')) {
    const [id, p, label, is_output, added_at] = params;
    data.roots = data.roots.filter((r) => r.id !== id);
    data.roots.push({ id, path: p, label, is_output, added_at });
    return [];
  }
  if (lower.startsWith('select id, abspath, size, mtime, status from files where root_id')) {
    return data.files.filter((f) => f.root_id === params[0]).map((f) => ({ ...f }));
  }
  if (lower.startsWith('delete from files where root_id')) {
    data.files = data.files.filter((f) => f.root_id !== params[0]);
    return [];
  }
  if (lower.startsWith('delete from files where id')) {
    data.files = data.files.filter((f) => f.id !== params[0]);
    return [];
  }
  if (lower.startsWith('insert into files')) {
    return [];
  }
  if (lower.startsWith('select * from files where abspath')) {
    return data.files.filter((f) => f.abspath === params[0]).map((f) => ({ ...f }));
  }
  if (lower.startsWith('select * from files where id')) {
    return data.files.filter((f) => f.id === params[0]).map((f) => ({ ...f }));
  }
  throw new Error(`JSON 存储不支持该查询：${s.slice(0, 80)}`);
}

class MediaDB {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.dbFile = path.join(dataDir, 'media-scope.db');
    this.jsonFile = path.join(dataDir, 'library.json');
    this.store = null;
    this.engine = 'unknown';
    this.fallbackReason = null;
  }

  async open() {
    await fsp.mkdir(this.dataDir, { recursive: true });
    // 1) node:sqlite
    try {
      const s = new NodeSqliteStore(this.dbFile);
      await s.all('SELECT 1 AS ok');
      this.store = s;
      this.engine = 'sqlite (node:sqlite)';
      return this;
    } catch (err1) {
      this.fallbackReason = `node:sqlite: ${err1.message}`;
    }
    // 2) python sqlite3
    const py = findPython();
    if (py) {
      try {
        const s = new PythonSqliteStore(this.dbFile, SCHEMA, py);
        await s.all('SELECT 1 AS ok');
        this.store = s;
        this.engine = 'sqlite (python)';
        return this;
      } catch (err2) {
        this.fallbackReason += `；python sqlite3: ${err2.message}`;
      }
    }
    // 3) JSON
    const j = new JsonStore(this.jsonFile);
    await j.init();
    this.store = j;
    this.engine = 'json';
    return this;
  }

  /** JSON 模式不支持的查询显式抛错，由上层决定 */
  async all(sql, params = []) {
    if (this.engine === 'json') return jsonQuery(this.store, sql, params);
    return this.store.all(sql, params);
  }

  async run(sql, params = []) {
    if (this.engine === 'json') {
      try {
        jsonQuery(this.store, sql, params);
      } catch {
        /* 写入类语句在 JSON 模式下由 library 的 JSON 分支处理 */
      }
      return { ok: true };
    }
    return this.store.run(sql, params);
  }

  async batch(statements) {
    if (this.engine === 'json') return { ok: true };
    return this.store.batch(statements);
  }

  async close() {
    if (this.store && this.store.close) await this.store.close();
  }
}

module.exports = { MediaDB, FILE_COLUMNS, SCHEMA, findPython };
