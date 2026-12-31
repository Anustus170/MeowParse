'use strict';
/** MeowParse regression tests: live photos, unified tasks, export/trash, smart cleanup, editor wiring. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
let pass = 0;
const ok = (cond, label) => { assert.ok(cond, label); pass += 1; process.stdout.write('  OK ' + label + '\n'); };
const tmpDir = (name) => fs.mkdtempSync(path.join(ROOT, 'tests', `.tmp-${name}-`));
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });

(async () => {
  console.log('\n-- Douyin live photo normalization --');
  const { normalizeDouyin } = require('../src/lib/douyin');
  const liveFixture = {
    desc: '实况测试 #live', author: { nickname: '实况作者' },
    images: [
      { url_list: ['https://p.example.test/1.jpg'], width: 1080, height: 1440, live_photo_type: 1, clip_type: 5, video: { duration: 5000, play_addr: { width: 720, height: 1280, data_size: 1234, url_list: ['https://v.example.test/live-1.mp4', 'https://v.example.test/live-1-b.mp4'] } } },
      { url_list: ['https://p.example.test/2.jpg'], width: 1080, height: 1440 },
      { url_list: ['https://p.example.test/3.jpg'], width: 1080, height: 1440, video: { play_addr: { width: 720, height: 1280, url_list: ['https://v.example.test/live-3.mp4'] } } },
    ],
    video: { play_addr: { url_list: ['https://music.example.test/bgm.mp3'] } },
  };
  const liveInfo = normalizeDouyin(liveFixture, 'https://www.douyin.com/note/1234567890123456789', 'https://www.douyin.com/note/1234567890123456789');
  ok(liveInfo.isImagePost && liveInfo.hasLive && liveInfo.liveCount === 2, 'live post reports image/live counts');
  ok(liveInfo.images[0].live && liveInfo.images[0].liveVideoUrl === 'https://v.example.test/live-1.mp4' && liveInfo.images[0].liveWidth === 720 && liveInfo.images[0].liveDuration === 5, 'live clip comes from images[i].video.play_addr, not top-level video');
  ok(!liveInfo.images[1].live && liveInfo.images[1].liveVideoUrl === null, 'static image has no live clip');
  ok(liveInfo.images[2].live && liveInfo.images[2].clipType === 0 && liveInfo.images[2].liveVideoUrl === 'https://v.example.test/live-3.mp4', 'live clip with play_addr is detected even without clip_type');
  ok(liveInfo.directUrl === null && liveInfo.backgroundAudioUrl === 'https://music.example.test/bgm.mp3', 'gallery still has no fake video URL and keeps background audio');
  const staticInfo = normalizeDouyin({ desc: '普通图文', author: { nickname: 'a' }, images: [{ url_list: ['https://p.example.test/s.jpg'], width: 1080, height: 1080 }], video: { play_addr: { url_list: ['https://music.example.test/bgm.mp3'] } } }, 'https://www.douyin.com/note/1', 'https://www.douyin.com/note/1');
  ok(staticInfo.isImagePost && !staticInfo.hasLive && staticInfo.liveCount === 0 && !staticInfo.images[0].live, 'static gallery has no false live flags');

  console.log('\n-- Live download + GIF/MP4 material folder (local HTTP fixture) --');
  const ffmpegPath = process.env.FFMPEG_PATH;
  if (ffmpegPath && fs.existsSync(ffmpegPath)) {
    const dir = tmpDir('live');
    const img = path.join(dir, 'image.jpg'); const live = path.join(dir, 'live.mp4');
    let r = spawnSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x4466cc:size=160x120', '-frames:v', '1', img], { encoding: 'utf8' });
    r = spawnSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=12:duration=1.2', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', live], { encoding: 'utf8' });
    ok(fs.existsSync(img) && fs.existsSync(live), 'fixture image and live clip generated');
    const server = http.createServer((req, res) => {
      const file = req.url === '/image.jpg' ? img : req.url === '/live.mp4' ? live : null;
      if (!file) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': req.url === '/image.jpg' ? 'image/jpeg' : 'video/mp4', 'Content-Length': fs.statSync(file).size });
      fs.createReadStream(file).pipe(res);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port; const base = `http://127.0.0.1:${port}`;
    const { LinkParser } = require('../src/lib/link-parser');
    const lp = new LinkParser({ dataDir: dir, appRoot: ROOT, ffmpeg: { ffmpeg: ffmpegPath } });
    const info = {
      url: 'https://www.douyin.com/note/1234567890123456789', title: 'live-test', uploader: 't', site: '抖音', webpageUrl: 'https://www.douyin.com/note/1234567890123456789', sourceEngine: 'douyin-web-detail', isImagePost: true, hasLive: true, liveCount: 1,
      images: [
        { index: 1, url: `${base}/image.jpg`, urls: [`${base}/image.jpg`], live: true, liveVideoUrl: `${base}/live.mp4`, liveVideoUrls: [`${base}/live.mp4`] },
        { index: 2, url: `${base}/image.jpg`, urls: [`${base}/image.jpg`], live: false },
      ],
      backgroundAudioUrl: null,
    };
    lp.probe = async () => info;
    const task = { id: 'live-test-task', url: info.url, mode: 'live', status: 'queued', progress: 0, message: '', _canceled: false, _imagePost: true, _liveMode: true, _liveCount: 1, _liveOptions: { format: 'both', includeOriginals: true }, _imageOptions: null, _probeInfo: info };
    const out = path.join(dir, 'downloads'); fs.mkdirSync(out, { recursive: true });
    await lp._runImagePostDownload(task, 'live-test', out);
    ok(task.status === 'done', 'live task completed: ' + (task.error || ''));
    const names = (task.result && task.result.files || []).map((f) => path.basename(f));
    ok(names.some((n) => n.endsWith('.gif')) && names.some((n) => n.endsWith('.mp4')) && names.filter((n) => n.endsWith('.jpg')).length === 2, 'live folder contains GIF + MP4 + original images');
    const gif = (task.result && task.result.files || []).find((f) => f.endsWith('.gif'));
    ok(gif && /^GIF8[79]a/.test(fs.readFileSync(gif).subarray(0, 6).toString('ascii')), 'generated live GIF has valid GIF header');
    ok(task.result && task.result.liveCount === 1 && task._skipIngest === true, 'live task records live count and is excluded from single-media ingest');
    server.close(); rm(dir);
  } else { process.stdout.write('  SKIP live download fixture (set FFMPEG_PATH)\n'); }

  console.log('\n-- Export copy / trash helper --');
  const { copyFileToExport, copyDirToExport } = require('../src/lib/export-copy');
  const ex = tmpDir('export'); const srcFile = path.join(ex, 'src.mp4'); fs.writeFileSync(srcFile, Buffer.alloc(2048, 7));
  const outDir = path.join(ex, 'out');
  const e1 = await copyFileToExport(srcFile, outDir); const e2 = await copyFileToExport(srcFile, outDir);
  ok(e1.ok && e1.name === 'src.mp4' && fs.existsSync(e1.path) && fs.existsSync(srcFile), 'export copies without moving or modifying source');
  ok(e2.name === 'src (2).mp4' && e1.path !== e2.path && fs.statSync(e1.path).size === 2048, 'duplicate export gets a unique name and never overwrites');
  const srcDir = path.join(ex, 'album'); fs.mkdirSync(srcDir); fs.writeFileSync(path.join(srcDir, 'a.jpg'), 'jpg'); fs.writeFileSync(path.join(srcDir, 'b.gif'), 'gif');
  const d1 = await copyDirToExport(srcDir, outDir); const d2 = await copyDirToExport(srcDir, outDir);
  ok(d1.ok && d1.type === 'folder' && fs.existsSync(path.join(d1.folder, 'a.jpg')) && d2.folder !== d1.folder, 'folder export copies a live/image album with unique folder name');
  ok(await copyFileToExport(path.join(ex, 'missing.mp4'), outDir).then(() => false, (e) => e.code === 'EXPORT_SOURCE_MISSING'), 'missing source gives a clear export error');
  const { ArchiveManager } = require('../src/lib/archive');
  const am = new ArchiveManager({ dataDir: ex });
  const trashFile = path.join(ex, 'to-trash.txt'); fs.writeFileSync(trashFile, 'x'); let called = 0;
  const tr = await am.trashPath(trashFile, { trashItem: async (p) => { called += 1; fs.unlinkSync(p); } });
  ok(tr.ok && called === 1 && !fs.existsSync(trashFile), 'archive trash helper delegates to injected trash and verifies removal');
  ok(await am.trashPath(path.join(ex, 'nope.txt'), { trashItem: async () => {} }).then(() => false, (e) => e.code === 'TRASH_SOURCE_MISSING'), 'missing trash target gives a clear error');
  rm(ex);

  console.log('\n-- Smart cleanup options + analysis --');
  const sc = require('../src/lib/smart-clean');
  const o = sc.normalizeSmartOptions({ kind: 'watermark', mode: 'blur', rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }, stripSubtitles: false, strength: 2 });
  ok(o.enabled && o.kind === 'watermark' && o.mode === 'blur' && o.rect.x === 0.1 && o.rect.w === 0.3 && o.stripSubtitles === false && o.strength === 1, 'cleanup options normalize and clamp');
  assert.throws(() => sc.normalizeSmartOptions({ rect: { x: 0.9, y: 0.1, w: 0.2, h: 0.1 } }), /清理区域|区域必须|超出/);
  const flat = sc.analyzeRegion([{ w: 6, h: 6, data: Buffer.alloc(6 * 6 * 3, 128) }]);
  ok(flat.flat === true && flat.edgeRatio < 0.1, 'flat region analysis recognizes smooth background');
  const edge = Buffer.alloc(8 * 8 * 3); for (let i = 0; i < edge.length; i += 3) { const v = ((i / 3) % 2) ? 255 : 0; edge[i] = edge[i + 1] = edge[i + 2] = v; }
  ok(sc.analyzeRegion([{ w: 8, h: 8, data: edge }]).flat === false, 'textured/edge region is not treated as flat');
  const apiSrc = fs.readFileSync(path.join(ROOT, 'src/routes/api.js'), 'utf8');
  ok(/router\.post\('\/api\/jobs\/smart-clean'/.test(apiSrc) && /delogo=x=/.test(apiSrc) && /boxblur=luma_radius/.test(apiSrc) && /map_metadata', '-1', '-sn', '-dn'/.test(apiSrc), 'cleanup route wires delogo/blur and strips subtitle tracks');
  ok(/usedFilterComplex/.test(apiSrc) && /args\.push\('-map', filterMap, '-map', '0:a\?'\)/.test(apiSrc) && /let filterMap = '\[vout\]'/.test(apiSrc), 'blur filter maps only the filtered video output (no duplicate video streams)');

  console.log('\n-- Desktop UI wiring --');
  const app = fs.readFileSync(path.join(ROOT, 'src/web/desktop/app.js'), 'utf8');
  const ed = fs.readFileSync(path.join(ROOT, 'src/web/desktop/editor.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'src/web/desktop/index.html'), 'utf8');
  ok(/openJobsDrawer/.test(app) && /refreshLinkTasks\(\)/.test(app) && /处理任务/.test(app) && /jobs-local/.test(app), 'top task button opens a unified download + processing task drawer');
  ok(/data-link-action="export"/.test(app) && /data-link-action="trash"/.test(app) && /data-daction="job-export"/.test(app) && /data-daction="job-trash"/.test(app), 'download and processing tasks expose export/delete actions');
  ok(/data-action="export-file"/.test(app) && /data-action="delete-file"/.test(app) && /data-daction="delete-media"/.test(app), 'library cards and detail drawer expose export/delete actions');
  ok(/imageVideoMotion/.test(app) && /motion: \$\('#imageVideoMotion'/.test(app) && /live: format === 'live'/.test(app) && /imageLiveFormat/.test(app), 'image save dialog offers dynamic motion and live GIF/MP4 formats');
  ok(!/\brectMarkup\b/.test(ed) && /cleanPanelHtml/.test(ed) && /data-ed="clean-submit"/.test(ed) && /submitClean/.test(ed) && /clean-new/.test(ed), 'editor uses the video overlay, has no stale rectMarkup call, and wires cleanup panel');
  ok(/css\/cleanup\.css/.test(html) && /i-sparkle/.test(html), 'cleanup panel styles and icon are loaded');
  ok(/motionMode === 'auto' \? \['z', 'x', 'y'\]\[i % 3\] : motionMode/.test(fs.readFileSync(path.join(ROOT, 'src/lib/link-parser.js'), 'utf8')) && /zoompan=z=/.test(fs.readFileSync(path.join(ROOT, 'src/lib/link-parser.js'), 'utf8')), 'slideshow defaults to Ken Burns motion rather than a static frame');
  ok(/live_photo_type/.test(fs.readFileSync(path.join(ROOT, 'src/lib/douyin.js'), 'utf8')) && /liveVideoUrls/.test(fs.readFileSync(path.join(ROOT, 'src/lib/douyin.js'), 'utf8')), 'Douyin normalizer carries live-photo metadata');

  console.log(`\n${pass} checks passed.`);
})().catch((e) => { console.error('FAIL', e.stack || e); process.exit(1); });
