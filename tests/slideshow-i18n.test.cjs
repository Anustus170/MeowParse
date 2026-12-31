'use strict';
/** MeowParse regression tests: complete image-post slideshow framing, Chinese/English language setting. */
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
  console.log('\n-- Image-post slideshow framing --');
  const lpSrc = fs.readFileSync(path.join(ROOT, 'src/lib/link-parser.js'), 'utf8');
  ok(/force_original_aspect_ratio=decrease,pad=\$\{W \* 2\}:\$\{H \* 2\}/.test(lpSrc), 'slideshow scales images to fit and pads instead of crop-to-fill');
  ok(/1\+0\.06\*/.test(lpSrc) && /'1\.04'/.test(lpSrc), 'Ken Burns motion is limited to a small zoom/pan so image edges are retained');
  const ffmpegPath = process.env.FFMPEG_PATH;
  if (ffmpegPath && fs.existsSync(ffmpegPath)) {
    const dir = tmpDir('frame'); const img = path.join(dir, 'landscape.jpg');
    let r = spawnSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xdc2020:size=640x360', '-frames:v', '1', img], { encoding: 'utf8' });
    ok(fs.existsSync(img) && fs.statSync(img).size > 500, 'landscape image fixture generated');
    const server = http.createServer((req, res) => { if (req.url !== '/img.jpg') { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': fs.statSync(img).size }); fs.createReadStream(img).pipe(res); });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const { LinkParser } = require('../src/lib/link-parser');
    const lp = new LinkParser({ dataDir: dir, appRoot: ROOT, ffmpeg: { ffmpeg: ffmpegPath } });
    const info = { url: 'https://www.douyin.com/note/1', title: 'frame-test', site: '抖音', webpageUrl: 'https://www.douyin.com/note/1', sourceEngine: 'douyin-web-detail', isImagePost: true, images: [{ index: 1, url: `${base}/img.jpg`, urls: [`${base}/img.jpg`] }, { index: 2, url: `${base}/img.jpg`, urls: [`${base}/img.jpg`] }], backgroundAudioUrl: null };
    lp.probe = async () => info;
    const out = path.join(dir, 'downloads'); fs.mkdirSync(out, { recursive: true });
    const task = { id: 'frame-test', url: info.url, mode: 'video', status: 'queued', progress: 0, message: '', _canceled: false, _imagePost: true, _imageOptions: { seconds: 1, orientation: 'portrait', music: false, motion: 'auto' }, _probeInfo: info };
    await lp._runImagePostDownload(task, 'frame-test', out);
    ok(task.status === 'done' && task.filePath && fs.existsSync(task.filePath), 'image-post video generated: ' + (task.error || ''));
    if (task.status === 'done') {
      const raw = spawnSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-ss', '0.1', '-i', task.filePath, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { encoding: null, maxBuffer: 40 * 1024 * 1024 });
      const b = raw.stdout || Buffer.alloc(0);
      const W = 1080; const H = 1920;
      ok(b.length >= W * H * 3, 'first frame extracted for pixel verification');
      if (b.length >= W * H * 3) {
        const at = (x, y) => { const i = (y * W + x) * 3; return [b[i], b[i + 1], b[i + 2]]; };
        const topLeft = at(2, 2); const center = at(W / 2, H / 2);
        const isPad = (c) => Math.abs(c[0] - 16) < 18 && Math.abs(c[1] - 19) < 18 && Math.abs(c[2] - 26) < 18;
        ok(isPad(topLeft), 'landscape image in portrait video keeps top padding (image is not cropped to fill): ' + JSON.stringify(topLeft));
        ok(center[0] > 150 && center[0] > center[1] + 60 && center[0] > center[2] + 60, 'image content is visible in the center: ' + JSON.stringify(center));
      }
    }
    server.close(); rm(dir);
  } else { process.stdout.write('  SKIP slideshow pixel test (set FFMPEG_PATH)\n'); }

  console.log('\n-- Language setting (backend + UI) --');
  const { SettingsStore } = require('../src/lib/settings');
  const d = tmpDir('lang');
  const s1 = new SettingsStore({ dataDir: d }); await s1.load();
  ok(s1.get('language') === 'zh-CN', 'language defaults to zh-CN');
  await s1.update({ language: 'en-US' });
  const s2 = new SettingsStore({ dataDir: d }); await s2.load();
  ok(s2.get('language') === 'en-US' && JSON.parse(fs.readFileSync(path.join(d, 'settings.json'), 'utf8')).language === 'en-US', 'language persists to settings.json and reloads');
  await assert.rejects(() => s2.update({ language: 'fr-FR' }), (e) => e.code === 'BAD_LANGUAGE');
  ok(true, 'unsupported language is rejected');
  rm(d);
  const apiSrc = fs.readFileSync(path.join(ROOT, 'src/routes/api.js'), 'utf8');
  const archiveSrc = fs.readFileSync(path.join(ROOT, 'src/routes/archive.js'), 'utf8');
  ok(/\['theme', 'language', 'archiveRoot', 'archiveMode'\]/.test(apiSrc), 'settings API accepts language');
  ok(/language: settings \? settings\.get\('language'\)/.test(archiveSrc) && /patch\.language/.test(archiveSrc), 'archive state/config carries language');
  const app = fs.readFileSync(path.join(ROOT, 'src/web/desktop/app.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'src/web/desktop/index.html'), 'utf8');
  const i18n = fs.readFileSync(path.join(ROOT, 'src/web/desktop/i18n.js'), 'utf8');
  ok(/data-language-choice="zh-CN"/.test(app) && /data-language-choice="en-US"/.test(app) && /saveLanguage/.test(app), 'settings panel exposes Chinese and English options');
  ok(/src="\.\/i18n\.js"/.test(html) && /setLanguage/.test(i18n) && /Link Parser/.test(i18n) && /Language changes immediately/.test(i18n), 'i18n layer is loaded and includes English UI translations');
  ok(/loadArchiveState[\s\S]{0,500}language/.test(app) && /applyLanguage\(r\.language/.test(app), 'saved language is applied on startup');
  console.log(`\n${pass} checks passed.`);
})().catch((e) => { console.error('FAIL', e.stack || e); process.exit(1); });
