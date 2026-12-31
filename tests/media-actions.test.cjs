'use strict';
/** MeowParse regression tests: card delete, single/partial image save, AI cleanup UI, memory/streaming guards. */
const fs = require('node:fs');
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
  console.log('\n-- Media card one-click delete --');
  const app = fs.readFileSync(path.join(ROOT, 'src/web/desktop/app.js'), 'utf8');
  const editor = fs.readFileSync(path.join(ROOT, 'src/web/desktop/editor.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'src/web/desktop/css/polish.css'), 'utf8');
  const api = fs.readFileSync(path.join(ROOT, 'src/routes/api.js'), 'utf8');
  ok(/data-action="delete-file"/.test(app) && /trashMediaItem\(item, true\)/.test(app), 'media card delete action calls recycle-bin handler without confirmation');
  ok(/data-action="export-file"/.test(app) && /card-item-actions/.test(app), 'media card has always-visible export/delete actions');
  ok(/\.card \.card-item-actions \{ opacity: 1 !important;/.test(css) && /grid\.list \.card-item-actions/.test(css), 'card actions stay visible in grid and list layouts');
  ok(/router\.post\('\/api\/media\/:id\/trash'/.test(api) && /archive\.trashPath\(item\.abspath, \{ trashItem: app\.trashItem \}\)/.test(api), 'media delete uses system recycle bin');
  ok(/下载并归档|导出到本地/.test(app), 'media actions remain human-readable');

  console.log('\n-- Image-post selected-image saving --');
  ok(/image-pick-grid/.test(app) && /data-image-pick/.test(app) && /imagePickAll/.test(app) && /imagePickNone/.test(app), 'save dialog offers per-image checkboxes and select-all controls');
  ok(/selectedIndexes/.test(app) && /body\.selectedIndexes = opts\.selectedIndexes/.test(app), 'desktop client forwards selected indexes');
  ok(/body\.selectedIndexes/.test(fs.readFileSync(path.join(ROOT, 'src/routes/links.js'), 'utf8')) || /selectedIndexes: body\.selectedIndexes/.test(fs.readFileSync(path.join(ROOT, 'src/routes/links.js'), 'utf8')), 'API forwards selected indexes to parser');
  ok(/_selectedIndexes/.test(fs.readFileSync(path.join(ROOT, 'src/lib/link-parser.js'), 'utf8')) && /task\._imageCount = files\.length/.test(fs.readFileSync(path.join(ROOT, 'src/lib/link-parser.js'), 'utf8')), 'parser uses selected indexes and reports selected count');
  ok(/保存当前图/.test(app) && /selectedIndexes: \[cur\]/.test(app), 'gallery can save the current image only');
  const ffmpegPath = process.env.FFMPEG_PATH;
  if (ffmpegPath && fs.existsSync(ffmpegPath)) {
    const dir = tmpDir('select'); const imgs = [];
    for (const [i, c] of [[0, '0xdc2020'], [1, '0x20b040'], [2, '0x2040dc']]) {
      const f = path.join(dir, `i${i}.jpg`); spawnSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${c}:size=320x320`, '-frames:v', '1', f], { encoding: 'utf8' }); imgs.push(f);
    }
    const server = http.createServer((req, res) => { const m = req.url.match(/i(\d)/); const f = m ? imgs[Number(m[1])] : null; if (!f || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': fs.statSync(f).size }); fs.createReadStream(f).pipe(res); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const { LinkParser } = require('../src/lib/link-parser');
    const lp = new LinkParser({ dataDir: dir, appRoot: ROOT, ffmpeg: { ffmpeg: ffmpegPath } });
    const info = { url: 'https://www.douyin.com/note/1', title: 'select-test', site: '抖音', webpageUrl: 'https://www.douyin.com/note/1', sourceEngine: 'douyin-web-detail', isImagePost: true, images: imgs.map((_, i) => ({ index: i + 1, url: `${base}/i${i}.jpg`, urls: [`${base}/i${i}.jpg`] })) };
    lp.probe = async () => info; const out = path.join(dir, 'out'); fs.mkdirSync(out, { recursive: true });
    const t = { id: 'one-video', url: info.url, mode: 'video', status: 'queued', progress: 0, message: '', _canceled: false, _imagePost: true, _selectedIndexes: [1], _imageOptions: { seconds: 1, orientation: 'portrait', music: false, motion: 'none' }, _probeInfo: info };
    await lp._runImagePostDownload(t, 'one-video', out);
    ok(t.status === 'done' && t.result.count === 1 && t._imageCount === 1, 'video format with one selected image succeeds and reports count 1');
    if (t.status === 'done') {
      const raw = spawnSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-ss', '0.1', '-i', t.filePath, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { encoding: null, maxBuffer: 40 * 1024 * 1024 }).stdout;
      const i = (960 * 1080 + 540) * 3; const c = [raw[i], raw[i + 1], raw[i + 2]];
      ok(c[1] > c[0] + 60 && c[1] > c[2] + 60, 'single-image video contains the selected (green) image: ' + JSON.stringify(c));
      const dur = spawnSync(process.env.FFPROBE_PATH || 'ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', t.filePath], { encoding: 'utf8' }).stdout.trim();
      ok(Math.abs(Number(dur) - 1) < 0.2, 'single-image video duration follows per-image setting: ' + dur);
    }
    const t2 = { id: 'images-two', url: info.url, mode: 'images', status: 'queued', progress: 0, message: '', _canceled: false, _imagePost: true, _selectedIndexes: [0, 2], _probeInfo: info };
    await lp._runImagePostDownload(t2, 'images-two', out);
    ok(t2.status === 'done' && t2.result.files.length === 2 && t2._imageCount === 2, 'original-images mode saves only the selected two images');
    server.close(); rm(dir);
  } else { process.stdout.write('  SKIP selected image media test (set FFMPEG_PATH)\n'); }

  console.log('\n-- Crop page / AI cleanup upgrades --');
  ok(/data-ed="editor-tab" data-tab="cut"/.test(editor) && /data-ed="editor-tab" data-tab="clean"/.test(editor), 'crop page has Frame crop and AI watermark tabs');
  ok(/cleanFeather/.test(editor) && /cleanDenoise/.test(editor) && /cleanSharpen/.test(editor) && /cleanMode/.test(editor), 'AI cleanup exposes expand, denoise, sharpen and mode controls');
  ok(/side\.appendChild\(cp\)/.test(editor) && /\.editor\.tab-clean \.editor-side/.test(css), 'AI panel is placed in the right workbench column in the AI tab');
  ok(/\.editor\.tab-clean \.editor-footer \{ display: none !important; \}/.test(css), 'duplicate crop submit/footer is hidden in the AI tab');
  ok(/strip\.replaceWith\(next\)/.test(editor) && !/renderHost\(\);\s*if \(j\.status === 'queued'/.test(editor), 'job progress updates only the job strip instead of rebuilding the video DOM');
  ok(/getReader\(\)/.test(fs.readFileSync(path.join(ROOT, 'src/lib/link-parser.js'), 'utf8')) && /observer\.disconnect\(\); observer = null/.test(fs.readFileSync(path.join(ROOT, 'src/web/desktop/i18n.js'), 'utf8')), 'streaming downloads and observer shutdown reduce memory usage');
  ok(/opts\.feather/.test(api) && /opts\.denoise/.test(api) && /opts\.sharpen/.test(api) && /vout2/.test(api), 'AI cleanup backend accepts expansion/denoise/sharpen and applies post-processing to blur mode');
  ok(/等比缩放补边/.test(app), 'video format hint accurately explains full-image fitting');

  console.log(`\n${pass} checks passed.`);
})().catch((e) => { console.error('FAIL', e.stack || e); process.exit(1); });
