'use strict';
/** MeowParse regression tests: task bulk clear (records only / records + recycle bin). */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
let pass = 0;
const ok = (cond, label) => { assert.ok(cond, label); pass += 1; process.stdout.write('  OK ' + label + '\n'); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
 const TMP = path.join(ROOT, 'tmp-task-bulk-test');
const PORT = 8788;
const BASE = `http://127.0.0.1:${PORT}`;

async function api(pathname, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {} };
  if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  const r = await fetch(BASE + pathname, init);
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { /* keep null */ }
  return { status: r.status, json: j, text: t };
}

(async () => {
  console.log('\n-- Task bulk clear UI wiring --');
  const app = fs.readFileSync(path.join(ROOT, 'src/web/desktop/app.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'src/web/desktop/css/polish.css'), 'utf8');
  ok(/data-task-bulk="clear"/.test(app) && /data-task-bulk="trash"/.test(app) && /taskBulkBarHtml/.test(app), 'task drawer exposes both bulk clear buttons');
  ok(/clearFinishedTaskRecords/.test(app) && /clearFinishedTaskRecordsWithFiles/.test(app), 'bulk clear handlers exist in desktop client');
  ok(/一键清除任务记录/.test(app) && /一键清除记录与文件/.test(app), 'bulk buttons are labelled for one-click record clear and record+file clear');
  ok(/finishedTaskCount/.test(app) && /\.ingesting/.test(app), 'active/ingesting tasks are excluded from bulk clearing');
  ok(/task-bulk-bar/.test(css) && /task-bulk-actions/.test(css), 'bulk cleanup toolbar has dedicated styles');
  const apiSrc = fs.readFileSync(path.join(ROOT, 'src/routes/api.js'), 'utf8');
  const linkSrc = fs.readFileSync(path.join(ROOT, 'src/routes/links.js'), 'utf8');
  ok(/router\.delete\('\/api\/jobs'/.test(apiSrc) && /router\.post\('\/api\/jobs\/trash-finished'/.test(apiSrc), 'processing-task bulk endpoints are registered');
  ok(/router\.delete\('\/api\/links\/tasks'/.test(linkSrc) && /router\.post\('\/api\/links\/tasks\/trash-finished'/.test(apiSrc), 'download-task bulk endpoints are registered');
  ok(/trashPath\(raw, \{ trashItem: app\.trashItem \}\)/.test(apiSrc) && /parser\.clearFinishedTasks/.test(linkSrc), 'bulk operations delegate to recycle-bin trash and parser history clearing');

  console.log('\n-- LinkParser history clear unit --');
  const { LinkParser } = require('../src/lib/link-parser');
  const lp = new LinkParser({ dataDir: TMP, appRoot: ROOT, ffmpeg: null });
  lp.tasks.set('a', { id: 'a', status: 'done', createdAt: 1 }); lp.tasks.set('b', { id: 'b', status: 'running', createdAt: 2 }); lp.tasks.set('c', { id: 'c', status: 'queued', createdAt: 3 }); lp.tasks.set('d', { id: 'd', status: 'done', createdAt: 4, _ingesting: true });
  const cleared = lp.clearFinishedTasks();
  ok(cleared.removed === 1 && lp.tasks.has('b') && lp.tasks.has('c') && lp.tasks.has('d') && !lp.tasks.has('a'), 'clearFinishedTasks removes only finished non-ingesting records');

  if (!process.env.FFMPEG_PATH) { process.stdout.write('  SKIP HTTP bulk endpoints (set FFMPEG_PATH)\n'); console.log(`\n${pass} checks passed.`); return; }
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(path.join(TMP, 'data', 'media'), { recursive: true }); fs.mkdirSync(path.join(TMP, 'data', 'output'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'tests', 'fixtures', 'sample-video.mp4'), path.join(TMP, 'data', 'media', 'sample-video.mp4'));
  const env = { ...process.env, MEDIASCOPE_NO_BROWSER: '1' };
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'media-scope.js'), '--port', String(PORT), '--no-open', '--data-dir', path.join(TMP, 'data')], { stdio: 'ignore', env });
  try {
    for (let i = 0; i < 100; i += 1) { try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* wait */ } await sleep(100); }
    const root = await api('/api/roots', { method: 'POST', body: { path: path.join(TMP, 'data', 'media') } });
    ok(root.status === 200 && root.json.root && root.json.root.id, 'temporary media root added');
    await api('/api/scan', { method: 'POST', body: { rootId: root.json.root.id } });
    await sleep(1800);
    const media = await api('/api/media'); const item = media.json.items[0];
    ok(!!item, 'media item scanned');
    const mk = async (start, end) => { const r = await api('/api/jobs/trim', { method: 'POST', body: { id: item.id, outputDir: path.join(TMP, 'data', 'output'), start, end, reencode: false } }); const id = r.json.job.id; for (let i = 0; i < 80; i += 1) { await sleep(250); const j = await api('/api/jobs/' + id); if (['done', 'error'].includes(j.json.job.status)) return j.json.job; } throw new Error('trim timeout'); };
    const j1 = await mk(0, 1); const j2 = await mk(1, 2);
    ok(j1.status === 'done' && j2.status === 'done' && fs.existsSync(j1.output.path) && fs.existsSync(j2.output.path), 'two processing outputs created');
    const del1 = await api('/api/jobs', { method: 'DELETE' });
    ok(del1.status === 200 && del1.json.removed === 2 && fs.existsSync(j1.output.path) && fs.existsSync(j2.output.path), 'Delete /api/jobs clears records only and keeps output files');
    ok((await api('/api/jobs')).json.jobs.length === 0, 'processing task list is empty after record clear');
    const j3 = await mk(0, 2);
    ok(j3.status === 'done' && fs.existsSync(j3.output.path), 'fresh processing output created for recycle-bin test');
    const tr = await api('/api/jobs/trash-finished', { method: 'POST', body: {} });
    ok(tr.status === 200 && tr.json.removed === 1 && tr.json.files === 1 && !fs.existsSync(j3.output.path), 'POST /api/jobs/trash-finished moves output to recovery bin and removes record');
    ok((await api('/api/jobs')).json.jobs.length === 0, 'processing task list empty after record+file clear');
    const lt = await api('/api/links/tasks', { method: 'DELETE' });
    ok(lt.status === 200 && lt.json.removed === 0 && Array.isArray(lt.json.skipped), 'DELETE /api/links/tasks clears finished download records');
    const ltt = await api('/api/links/tasks/trash-finished', { method: 'POST', body: {} });
    ok(ltt.status === 200 && ltt.json.removed === 0 && ltt.json.files === 0, 'POST /api/links/tasks/trash-finished handles empty task list');
  } finally {
    try { child.kill(); } catch { /* ignore */ }
    await sleep(300); fs.rmSync(TMP, { recursive: true, force: true });
  }
  console.log(`\n${pass} checks passed.`);
})().catch((e) => { console.error('FAIL', e.stack || e); process.exit(1); });
