'use strict';
/** MeowParse regression tests: view-wide recycle-bin delete and history orphan safety. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
let pass = 0;
const ok = (cond, label) => { assert.ok(cond, label); pass += 1; process.stdout.write('  OK ' + label + '\n'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
 const TMP = path.join(ROOT, 'tmp-recycle-bin-test');
const PORT = 8790;
const BASE = `http://127.0.0.1:${PORT}`;
async function api(pathname, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {} };
  if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  const r = await fetch(BASE + pathname, init);
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* ignore */ }
  return { status: r.status, json, text };
}
(async () => {
  console.log('\n-- View header bulk delete wiring --');
  const html = fs.readFileSync(path.join(ROOT, 'src/web/desktop/index.html'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'src/web/desktop/app.js'), 'utf8');
  const apiSrc = fs.readFileSync(path.join(ROOT, 'src/routes/api.js'), 'utf8');
  const lib = fs.readFileSync(path.join(ROOT, 'src/lib/library.js'), 'utf8');
  ok(/id="btnViewDelete"/.test(html) && /view-tools/.test(html) && /一键删除/.test(html), 'shared library header has a one-click delete button');
  ok(/deleteCurrentViewItems/.test(app) && /\/api\/media\/trash-batch/.test(app) && /btnViewDelete/.test(app), 'desktop client wires the current-view bulk delete action');
  ok(/data-action="delete-file"/.test(app) && /trashMediaItem\(item, true\)/.test(app), 'media cards have one-click delete (default recycle bin)');
  ok(/router\.post\('\/api\/media\/trash-batch'/.test(apiSrc) && /archive\.trashPath\(item\.abspath/.test(apiSrc), 'backend batch delete uses recycle-bin trash');
  ok(/path\.basename\(row\.rel \|\| row\.abspath \|\| ''\)/.test(lib) && /const item = r\.id \? rowToItem\(r\) : null/.test(lib), 'history query tolerates orphaned file rows instead of passing null to path.basename');

  if (!process.env.FFMPEG_PATH) { process.stdout.write('  SKIP HTTP history/bulk-delete test (set FFMPEG_PATH)\n'); console.log(`\n${pass} checks passed.`); return; }
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(path.join(TMP, 'media'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'tests/fixtures/sample-video.mp4'), path.join(TMP, 'media/a.mp4'));
  fs.copyFileSync(path.join(ROOT, 'tests/fixtures/sample-video.mp4'), path.join(TMP, 'media/b.mp4'));
  const child = spawn(process.execPath, [path.join(ROOT, 'bin/media-scope.js'), '--port', String(PORT), '--no-open', '--data-dir', path.join(TMP, 'data')], { stdio: 'ignore', env: { ...process.env, MEDIASCOPE_NO_BROWSER: '1' } });
  try {
    for (let i = 0; i < 100; i += 1) { try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* wait */ } await sleep(100); }
    const root = await api('/api/roots', { method: 'POST', body: { path: path.join(TMP, 'media') } });
    await api('/api/scan', { method: 'POST', body: { rootId: root.json.root.id } }); await sleep(2200);
    const items = (await api('/api/media')).json.items; ok(items.length === 2, 'two test media items indexed');
    const a = items[0], b = items[1];
    const played = await api('/api/media/' + a.id + '/played', { method: 'POST', body: { position: 1 } }); ok(played.status === 200, 'playback history recorded');
    const h1 = await api('/api/history?limit=100'); ok(h1.status === 200 && h1.json.items.some((h) => h.item && h.item.id === a.id), 'valid recent-play entry is returned with media item');
    const tr = await api('/api/media/' + a.id + '/trash', { method: 'POST', body: {} }); ok(tr.status === 200, 'single media moved to recycle bin');
    const h2 = await api('/api/history?limit=100'); ok(h2.status === 200 && Array.isArray(h2.json.items) && h2.json.items.every((h) => h.item === null || h.item.id), 'orphaned history row no longer causes a 500 or null path error');
    const batch = await api('/api/media/trash-batch', { method: 'POST', body: { ids: [b.id] } }); ok(batch.status === 200 && batch.json.removed === 1 && !fs.existsSync(path.join(TMP, 'media/b.mp4')), 'current-view batch delete moves files to recycle bin');
    const empty = await api('/api/media/trash-batch', { method: 'POST', body: { ids: [] } }); ok(empty.status === 400, 'empty bulk-delete request is rejected clearly');
  } finally { try { child.kill(); } catch { /* ignore */ } await sleep(300); fs.rmSync(TMP, { recursive: true, force: true }); }
  console.log(`\n${pass} checks passed.`);
})().catch((e) => { console.error('FAIL', e.stack || e); process.exit(1); });
