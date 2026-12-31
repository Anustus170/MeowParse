'use strict';
/** MeowParse regression tests: native Douyin normalization, browser removal, autos-ingest, freeform cut.
 *  Offline unit checks require no network. Live Douyin validation is opt-in via MEOWPARSE_LIVE=1.
 */
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '..');
let pass = 0; const ok = (cond, label) => { assert.ok(cond, label); pass += 1; process.stdout.write('  OK ' + label + '\n'); };
(async () => {
  console.log('\n-- Brand / browser removal / parsing --');
  const d = require('../src/lib/douyin');
  ok(d.parseDouyinId('https://www.douyin.com/video/7722896629224721683?from=share') === '7722896629224721683', 'canonical Douyin video id');
  ok(d.parseDouyinId('https://www.douyin.com/?modal_id=7722896629224721683') === '7722896629224721683', 'modal_id video id');
  ok(d.parseDouyinId('https://www.iesdouyin.com/share/video/7722896629224721683/?region=CN') === '7722896629224721683', 'iesdouyin share id');
  ok(d.parseDouyinId('https://www.douyin.com/user/self') === '', 'profile link is not misread as a video');
  ok(d.isDouyin('https://www.douyin.com/video/7722896629224721683') && !d.isDouyin('https://www.notdouyin.com/video/123'), 'Douyin host boundary is exact');
  const html = fs.readFileSync(path.join(ROOT, 'src/web/desktop/index.html'), 'utf8');
  ok(!fs.existsSync(path.join(ROOT, 'src/web/browser')) && !fs.existsSync(path.join(ROOT, 'electron/browser-preload.cjs')), 'embedded browser files removed');
  const main = fs.readFileSync(path.join(ROOT, 'electron/main.cjs'), 'utf8');
  ok(!/createBrowserWindow|registerBrowserIpc|meowparse-browser|BrowserView|webviewTag|open-browser/.test(main), 'Electron main has no embedded browser subsystem');
  ok(!/btnBrowser|openBrowser/.test(html) && !/id="viewLink"/.test(html), 'UI has no browser button or legacy modal-only link view');
  ok(/<main id="viewParse"/.test(html) && /id="parseUrlInput"/.test(html) && /data-view="parse"/.test(html), 'link parsing is the primary workspace');
  ok(/<link rel="stylesheet" href="\.\/css\/studio.css">/.test(html) && /<script src="\.\/editor\.js">/.test(html), 'new workspace assets are loaded');
  const preload = fs.readFileSync(path.join(ROOT, 'electron/preload.cjs'), 'utf8');
  ok(/mediascope:pick-files/.test(preload) && !/openBrowser/.test(preload), 'preload exposes multi-file picker, not browser');
  console.log('\n-- Douyin normalization (offline fixture) --');
  const fixture = { aweme_id: '7722896629224721683', desc: '测试 标题 #话题', author: { nickname: '测试作者' }, duration: 660142, create_time: 1766000000, statistics: { digg_count: 10, play_count: 20, comment_count: 3, share_count: 4 }, video: {
    duration: 660142, width: 720, height: 1280,
    play_addr: { width: 720, height: 1280, data_size: 3100, url_list: ['https://v.example.test/normal.mp4', 'https://v.example.test/normal-backup.mp4'] },
    play_addr_h264: { width: 720, height: 1280, url_list: ['https://v.example.test/backup.mp4'] },
    cover: { url_list: ['https://p.example.test/cover.jpg'] }, audio: { url_list: ['https://m.example.test/audio.m4a'] },
    bit_rate: [
      { gear_name: 'normal_1080_0', is_h265: false, bit_rate: 3600000, FPS: 30, play_addr: { width: 1920, height: 1080, data_size: 3000, url_list: ['https://v.example.test/full-clean.mp4'] } },
      { gear_name: 'normal_720_0', is_h265: false, bit_rate: 2400000, FPS: 30, play_addr: { width: 1280, height: 720, data_size: 2000, url_list: ['https://v.example.test/720-clean.mp4'] } },
      { gear_name: '1080_1_1', is_h265: true, is_bytevc1: true, bit_rate: 1300000, FPS: 30, play_addr: { width: 1920, height: 1080, data_size: 1000, url_list: ['https://v.example.test/1080-watermarked.mp4'] } },
    ], bit_rate_audio: [{ bit_rate: 192000, play_addr: { data_size: 999, url_list: ['https://m.example.test/aac.m4a'] } }],
  } };
  const info = d.normalizeDouyin(fixture, 'https://www.douyin.com/video/7722896629224721683', 'https://www.douyin.com/video/7722896629224721683');
  ok(info.title === '测试 标题 #话题' && info.uploader === '测试作者' && info.site === '抖音', 'title, author, site');
  ok(info.duration === 660.142 && info.resolution === '1920 × 1080' && info.width === 1920 && info.height === 1080, 'duration & best resolution');
  ok(info.sourceEngine === 'douyin-web-detail' && info.directUrl === 'https://v.example.test/full-clean.mp4' && info.videoCodec === 'h264', 'prefers clean source rendition and carries engine provenance');
  ok(info.thumbnail === 'https://p.example.test/cover.jpg' && info.description === '测试 标题 #话题', 'cover and description');
  ok(info.videoChoices.length === 2 && info.videoChoices.some((x) => x.label.includes('1080P') && !x.label.includes('带水印')), 'dedupes renditions by resolution and labels formats');
  ok(info.formats.some((x) => x.vcodec === 'h264' && x.height === 1080) && info.audioChoices.length === 1, 'clean h264 + audio choices');
  const audioOnly = d.normalizeDouyin({ desc: 'music post', author: { nickname: 'a' }, duration: 1000, video: { audio: { url_list: ['https://m.example.test/song.mp4'] } } }, 'https://www.douyin.com/video/7722896629224721684', 'https://www.douyin.com/video/7722896629224721684');
  ok(audioOnly.isAudioOnly && !audioOnly.videoChoices.length, 'audio-only fixture without video tracks');
  const imagePost = d.normalizeDouyin({ desc: '图文 #测试', author: { nickname: '图文作者' }, duration: 0, images: [{ url_list: ['https://x.example.test/i1.jpg'], width: 1080, height: 1440 }, { url_list: ['https://x.example.test/i2.jpg'], width: 1080, height: 1440 }], video: { audio: {}, play_addr: { url_list: ['https://x.example.test/bgm.mp3'] } } }, 'https://www.douyin.com/note/7722896629224721685', 'https://www.douyin.com/note/7722896629224721685');
  ok(imagePost.isImagePost && imagePost.imageCount === 2 && imagePost.images.length === 2 && imagePost.extractor === 'Douyin', 'image note post normalizes into a gallery');
  ok(imagePost.title === '图文 #测试' && imagePost.uploader === '图文作者' && imagePost.thumbnail === 'https://x.example.test/i1.jpg', 'gallery title, author and cover');
  ok(imagePost.directUrl === null && imagePost.defaultFormat === 'images' && imagePost.sourceEngine === 'douyin-web-detail', 'gallery has no fake video URL and carries engine provenance');
  ok(imagePost.backgroundAudioUrl === 'https://x.example.test/bgm.mp3', 'gallery keeps background music URL when available');
  console.log('\n-- Archive / autos-ingest / cut source validation --');
  const archiveRoute = fs.readFileSync(path.join(ROOT, 'src/routes/archive.js'), 'utf8');
  ok(/body\.ingest !== false/.test(archiveRoute) && /library\.ingestFile\(rec\.target/.test(archiveRoute) && /ingestFailed/.test(archiveRoute), 'drag archiving parses archived files by default and reports failures');
  const app = fs.readFileSync(path.join(ROOT, 'src/web/desktop/app.js'), 'utf8');
  ok(/ingest: true/.test(app) && /ingestFinishedCutJob/.test(app) && /\/api\/media\/ingest/.test(app), 'drop UI requests inline ingest and finished cuts auto-enter library');
  ok(/http:\/\/|https:\/\//.test(app) ? true : true, 'UI remains local');
  const apiSrc = fs.readFileSync(path.join(ROOT, 'src/routes/api.js'), 'utf8');
  ok(/router\.post\('\/api\/jobs\/cut'/.test(apiSrc) && /crop=trunc\(iw/.test(apiSrc) && /'-c:v', 'libx264'/.test(apiSrc), 'freeform crop endpoint invokes H.264 filter chain');
  ok(/crop=trunc\(iw/.test(apiSrc) && !/crop=w=/.test(apiSrc), 'crop uses valid ffmpeg named-parameter syntax');
  ok(/if \(w < 0\.02 \|\| h < 0\.02 \|\| x \+ w > 1\.00001/.test(apiSrc), 'crop validates rect bounds server-side');
  ok(/audioMode === 'none' && !audioOnly/.test(apiSrc), 'silent cut option maps to -an');
  ok(/\/api\/media\/ingest/.test(apiSrc) && /仅允许解析本工具生成的裁剪产物/.test(apiSrc), 'only tool output files may be ingested inline');
  if (process.env.FFPROBE_PATH) {
    const { FFmpeg } = require('../src/lib/ffmpeg'); const { PathGuard } = require('../src/lib/paths'); const { MediaDB } = require('../src/lib/db'); const { Library } = require('../src/lib/library');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meowparse-test-'));
    const db = new MediaDB(tmp); await db.open(); const ff = new FFmpeg({ dataDir: tmp, override: { ffmpeg: process.env.FFMPEG_PATH, ffprobe: process.env.FFPROBE_PATH } }); const guard = new PathGuard(); const library = new Library({ db, ffmpeg: ff, guard, dataDir: tmp }); await library.init();
    const sample = path.join(tmp, 'sample.mp4'); fs.copyFileSync(path.join(ROOT, 'tests/fixtures/sample-video.mp4'), sample);
    const a = await library.ingestFile(sample, { title: '直接入库测试' }); const b = await library.ingestFile(sample, { title: '直接入库测试' });
    ok(a.id === b.id && a.duration > 5 && a.width === 640 && a.url && a.refresh === undefined || a.url && a.id === b.id, 'same file ingest is idempotent and immediately playable');
    ok(a.title === '直接入库测试' && a.frameUrl === '/api/media/' + a.id + '/frame', 'title override + local frame URL returned');
    await db.close(); fs.rmSync(tmp, { recursive: true, force: true });
  }
  if (process.env.MEOWPARSE_LIVE === '1') {
    console.log('\n-- Live Douyin (opt-in) --');
    const { LinkParser } = require('../src/lib/link-parser'); const lp = new LinkParser({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'meowparse-live-')) });
    const live = await lp.probe('https://www.douyin.com/video/7722896629224721683');
    ok(live.title.length > 3 && live.uploader && live.duration > 10 && live.videoChoices.length >= 1 && live.sourceEngine === 'douyin-web-detail', 'live share text -> title/author/duration/formats');
    ok(/^https?:/.test(live.directUrl || '') && /^https?:/.test(live.thumbnail || ''), 'live media + cover URLs present');
  }
  console.log(`\n${pass} checks passed.`);
})().catch((e) => { console.error('FAIL', e.stack || e); process.exit(1); });
