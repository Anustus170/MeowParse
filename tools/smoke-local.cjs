'use strict';
/** Real local-backend smoke: drag archive + auto ingest + freeform cut. Runs only local ffmpeg. */
const fs = require('node:fs'); const fsp = require('node:fs/promises'); const path = require('node:path');
const { spawn } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const T = (() => { const fs=require('node:fs'), path=require('node:path'); const top = path.join(ROOT, 'tmp-smoke'); fs.rmSync(top, { recursive: true, force: true }); fs.mkdirSync(top, { recursive: true }); return top; })();
const PORT = 8814; const BASE = 'http://127.0.0.1:' + PORT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(method, pathname, body) {
  const r = await fetch(BASE + pathname, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(45000) });
  const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch { /* ignore */ }
  return { status: r.status, body: j, txt };
}
(async () => {
  await fsp.mkdir(path.join(T, 'arch'), { recursive: true }); await fsp.mkdir(path.join(T, 'out'), { recursive: true });
  for (const name of ['sample-video.mp4', 'sample-audio.m4a', 'sample-song.mp3']) await fsp.copyFile(path.join(ROOT, 'tests', 'fixtures', name), path.join(T, name));
  const env = { ...process.env, MEDIASCOPE_NO_BROWSER: '1', MEDIASCOPE_DOUYIN_MODE: 'ytdlp', YTDLP_PATH: 'C:\\nonexistent\\yt-dlp.exe', ...(process.env.FFMPEG_PATH ? { FFMPEG_PATH: process.env.FFMPEG_PATH } : {}), ...(process.env.FFPROBE_PATH ? { FFPROBE_PATH: process.env.FFPROBE_PATH } : {}) };
  const out = fs.openSync(path.join(T, 'err3.log'), 'w'); const so = fs.openSync(path.join(T, 'out3.log'), 'w');
  const srv = spawn(process.execPath, [path.join(ROOT, 'bin', 'media-scope.js'), '--port', String(PORT), '--no-open', '--data-dir', path.join(T, 'data')], { env, stdio: ['ignore', so, out] });
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* wait */ } await sleep(120); }
    const h = await call('GET', '/api/health'); console.log('HEALTH', h.status, 'ffmpeg', h.body.ffmpeg.ffmpeg, 'ffprobe', h.body.ffmpeg.ffprobe);
    const cfg = await call('PUT', '/api/settings', { archiveRoot: path.join(T, 'arch') }); console.log('SETTINGS', cfg.status, cfg.body.archiveRoot);
    for (const name of ['sample-audio.m4a', 'sample-song.mp3']) { const a = await call('POST', '/api/archive/files', { files: [path.join(T, name)], ingest: true, mode: 'copy' }); console.log('ARCHIVE', name, a.status, a.body.results.map((r) => ({ ok: r.ok, ingested: r.ingested, err: r.ingestError, item: r.media && { id: r.media.id, dur: r.media.duration, title: r.media.title } }))); }
    const a = await call('POST', '/api/archive/files', { files: [path.join(T, 'sample-video.mp4')], ingest: true, mode: 'copy' }); const rec = a.body.results[0]; console.log('ARCHIVE video', a.status, { ok: rec.ok, ingested: rec.ingested, ingestError: rec.ingestError, item: rec.media && { id: rec.media.id, w: rec.media.width, h: rec.media.height, dur: rec.media.duration, frame: rec.media.frameUrl, probe: rec.media.probeEngine }, folder: rec.folder });
    const m = await call('GET', '/api/media'); console.log('MEDIA', m.body.items.map((x) => ({ id: x.id, name: x.fileName, dur: x.duration, w: x.width, h: x.height, cover: !!x.coverUrl, frame: !!x.frameUrl })));
    const id = rec.media.id;
    for (const spec of [{ name: 'clip+aac', start: 0.8, end: 3.2, x: 0.15, y: 0.1, w: 0.6, h: 0.7, fps: 24, audio: 'aac' }, { name: 'full copy', start: 0, end: 6, x: 0, y: 0, w: 1, h: 1, audio: 'copy' }, { name: 'bad rect', start: 0, end: 2, x: 0.8, y: 0.8, w: 0.4, h: 0.4 }]) {
      const p = await call('POST', '/api/jobs/cut', { ...spec, id, outputDir: path.join(T, 'out'), crf: 20, clipId: spec.name }); console.log('CUT', spec.name, p.status, p.body.job ? p.body.job.id : p.body.error);
      if (p.status !== 200) continue; let j;
      for (let i = 0; i < 100; i++) { await sleep(300); const r = await call('GET', '/api/jobs/' + p.body.job.id); j = r.body.job; if (!['queued', 'running'].includes(j.status)) break; }
      console.log(' JOB', j.status, 'progress', j.progress, 'error', j.error || '', 'out', j.output && j.output.name);
      if (j.status === 'done') { const ing = await call('POST', '/api/media/ingest', { path: j.output.path, source: 'trim' }); console.log(' INGEST', ing.status, ing.body.item ? { id: ing.body.item.id, w: ing.body.item.width, h: ing.body.item.height, dur: ing.body.item.duration, kind: ing.body.item.kind } : ing.body.error); }
    }
    const bad = await call('POST', '/api/media/ingest', { path: 'C:\\Windows\\win.ini' }); console.log('INGEST foreign', bad.status, bad.body.error && bad.body.error.code);
  } finally { srv.kill(); await sleep(400); fs.closeSync(out); fs.closeSync(so); }
  fs.rmSync(T, { recursive: true, force: true });
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
