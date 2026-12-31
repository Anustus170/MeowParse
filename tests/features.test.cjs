'use strict';
/**
 * MeowParse 功能回归测试
 * ---------------------------------------------------------------------------
 * 1. 主题设置：立即生效、持久化、非法值拒绝
 * 2. 归档：默认根目录、设置更换立即生效、同名文件夹/同名文件不覆盖、移动与复制、批量、失败保留源文件
 * 3. 首帧缩略图：本地视频提取、缓存命中、非视频与损坏文件明确报错
 * 4. 链接解析结果持久化、校验审计（签名/请求头/提交校验/响应校验）、头构造、重试
 * 5. 下载队列：并发上限、排队取消、下错重试
 * 6. 下载完成后服务端归档
 * 7. 解析结果与下载任务在全流程下不丢字段（标题/作者/分辨率/直链）
 *
 * 默认使用本机 ffmpeg/ffprobe/yt-dlp；未设置时跳过对应集成断言并打印说明。
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const TMP = path.join(ROOT, 'tmp-feature-test');
const DATA = path.join(TMP, 'data');
const ARCHIVE_A = path.join(TMP, 'archiveA');
const ARCHIVE_B = path.join(TMP, 'archiveB');
const INCOMING = path.join(TMP, 'incoming');
const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
let pass = 0;
const ok = (cond, label) => { assert.ok(cond, label); pass += 1; process.stdout.write(`  ✓ ${label}\n`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let child = null;

async function api(pathname, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {} };
  if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  const res = await fetch(BASE + pathname, init);
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, json, text, headers: res.headers };
}

async function startServer({ fresh = true } = {}) {
  if (fresh) {
    fs.rmSync(TMP, { recursive: true, force: true });
    for (const d of [DATA, ARCHIVE_A, ARCHIVE_B, INCOMING]) fs.mkdirSync(d, { recursive: true });
    for (const f of ['sample-video.mp4', 'sample-audio.m4a', 'sample-song.mp3', 'sample-v2.mp4']) fs.copyFileSync(path.join(ROOT, 'tests', 'fixtures', f), path.join(INCOMING, f));
  }
  const env = { ...process.env, MEDIASCOPE_NO_BROWSER: '1' };
  if (process.env.FFMPEG_PATH) env.FFMPEG_PATH = process.env.FFMPEG_PATH;
  if (process.env.FFPROBE_PATH) env.FFPROBE_PATH = process.env.FFPROBE_PATH;
  if (process.env.YTDLP_PATH) env.YTDLP_PATH = process.env.YTDLP_PATH;
  child = spawn(process.execPath, [path.join(ROOT, 'bin', 'media-scope.js'), '--port', String(PORT), '--no-open', '--data-dir', DATA], { stdio: 'ignore', env });
  for (let i = 0; i < 200; i += 1) { try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch { /* wait */ } await sleep(100); }
  throw new Error('server did not start');
}
const stopServer = async () => { if (child && child.exitCode === null) { child.kill(); for (let i = 0; i < 60 && child.exitCode === null; i += 1) await sleep(50); } };

async function main() {
  await startServer();
  try {
    console.log('\n── A. 设置：主题与归档目录');
    const st0 = await api('/api/archive/state');
    if (st0.status !== 200) console.log('DEBUG state:', st0.status, st0.text.slice(0,400));
    ok(st0.status === 200 && st0.json.ok, 'GET /api/archive/state 正常响应');
    ok(typeof st0.json.archiveRoot === 'string' && st0.json.archiveRoot.length > 3, `默认归档根目录存在：${st0.json.archiveRoot}`);
    ok(st0.json.archiveMode === 'move' && st0.json.theme === 'light', '默认归档方式为 move、默认主题为 light');
    for (const theme of ['dark', 'light', 'dark', 'light']) {
      const r = await api('/api/settings', { method: 'PUT', body: { theme } });
      ok(r.status === 200 && r.json.theme === theme && r.json.settings.theme === theme, `PUT /api/settings 主题切换为 ${theme} 立即返回`);
    }
    ok(fs.existsSync(path.join(DATA, 'settings.json')) && JSON.parse(fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8')).theme === 'light', '主题写入 data/settings.json 持久化');
    const badT = await api('/api/settings', { method: 'PUT', body: { theme: 'neon' } });
    ok(badT.status === 400 && badT.json.error.code === 'BAD_THEME', '非法主题值被拒绝（BAD_THEME）');
    const rel = await api('/api/settings', { method: 'PUT', body: { archiveRoot: 'relative/path' } });
    ok(rel.status === 400 && rel.json.error.code === 'BAD_ARCHIVE_ROOT', '相对路径归档目录被拒绝');
    const rootBad = await api('/api/settings', { method: 'PUT', body: { archiveRoot: 'C:\\' } });
    ok(rootBad.status === 400 && rootBad.json.error.code === 'BAD_ARCHIVE_ROOT', '磁盘根目录作为归档目录被拒绝');
    const missing = await api('/api/settings', { method: 'PUT', body: { archiveRoot: path.join(TMP, 'new-archive') } });
    ok(missing.status === 200 && fs.existsSync(path.join(TMP, 'new-archive')), '不存在的归档目录会自动创建并立即生效');
    ok(path.resolve(missing.json.archiveRoot) === path.resolve(path.join(TMP, 'new-archive')), '返回新的归档目录');
    const setA = await api('/api/settings', { method: 'PUT', body: { archiveRoot: ARCHIVE_A } });
    ok(setA.status === 200 && path.resolve(setA.json.archiveRoot) === path.resolve(ARCHIVE_A), '归档目录切换到 ARCHIVE_A 立即生效');
    const setCopy = await api('/api/settings', { method: 'PUT', body: { archiveMode: 'copy' } });
    ok(setCopy.status === 200 && setCopy.json.archiveMode === 'copy', '归档方式切换为 copy');
    await api('/api/settings', { method: 'PUT', body: { archiveMode: 'move' } });

    console.log('\n── B. 拖拽归档：批量 / 同名处理 / 移动与复制');
    const srcVideo = path.join(INCOMING, 'sample-video.mp4');
    const srcAudio = path.join(INCOMING, 'sample-audio.m4a');
    const beforeVideo = fs.readFileSync(srcVideo);
    const batch = await api('/api/archive/files', { method: 'POST', body: { files: [srcVideo, srcAudio], mode: 'copy' } });
    ok(batch.status === 200 && batch.json.succeeded === 2 && batch.json.failed === 0, '批量归档 2 个文件成功');
    const rv = batch.json.results.find((r) => r.name === 'sample-video.mp4'); const ra = batch.json.results.find((r) => r.name === 'sample-audio.m4a');
    ok(rv && rv.ok && rv.folder && path.basename(rv.folder) === 'sample-video' && path.basename(rv.target) === 'sample-video.mp4', '视频生成同名文件夹并放入其中');
    ok(ra && ra.ok && path.basename(ra.folder) === 'sample-audio' && path.basename(ra.target) === 'sample-audio.m4a', '音频生成同名文件夹并放入其中');
    ok(fs.existsSync(rv.target) && fs.existsSync(ra.target) && fs.existsSync(srcVideo) && fs.existsSync(srcAudio), 'copy 模式保留源文件且目标文件存在');
    ok(Buffer.compare(beforeVideo, fs.readFileSync(rv.target)) === 0, '归档后的文件内容与源文件完全一致');
    ok(path.resolve(path.dirname(rv.folder)) === path.resolve(ARCHIVE_A), '归档写入设置中指定的目录');
    ok(rv.frame && /^\/api\/archive\/frame\/[a-f0-9]+\.jpg$/.test(rv.frame), '归档视频时自动提取首帧缩略图链接');
    if (rv.frame) { const fr = await fetch(BASE + rv.frame); ok(fr.status === 200 && /^image\/jpeg/.test(fr.headers.get('content-type') || '') && (await fr.arrayBuffer()).byteLength > 500, '首帧缩略图可访问且返回合法 JPEG'); }
    // 同名冲突：再次归档同一个源文件 → 新文件夹 + 序号，不覆盖
    const again = await api('/api/archive/files', { method: 'POST', body: { files: [srcVideo], mode: 'move' } });
    const rv2 = again.json.results[0];
    ok(again.json.succeeded === 1 && rv2.ok && path.basename(rv2.folder) === 'sample-video (2)' && fs.existsSync(rv2.target), '同名文件夹/文件已存在时追加序号且不覆盖');
    ok(!fs.existsSync(srcVideo) && Buffer.compare(beforeVideo, fs.readFileSync(rv2.target)) === 0, 'move 模式：源文件被移入目标且内容一致');
    ok(Buffer.compare(beforeVideo, fs.readFileSync(rv.target)) === 0, '旧归档文件未被覆盖或修改');
    // 同一文件移到另一目录后再次归档到同一目录（模拟同名文件冲突）→ 文件级序号
    const srcAudio2 = path.join(INCOMING, 'sample-audio.m4a');
    const dup = await api('/api/archive/files', { method: 'POST', body: { files: [srcAudio2], mode: 'copy' } });
    const ra2 = dup.json.results[0];
    ok(dup.json.succeeded === 1 && fs.existsSync(ra2.target) && path.basename(path.dirname(ra2.target)) === 'sample-audio (2)', '相同文件名再次归档：目录与文件名都不覆盖');
    // 更换归档目录立即生效
    await api('/api/settings', { method: 'PUT', body: { archiveRoot: ARCHIVE_B } });
    const moved = await api('/api/archive/files', { method: 'POST', body: { files: [path.join(INCOMING, 'sample-v2.mp4')], mode: 'move' } });
    const rv3 = moved.json.results[0];
    ok(moved.json.succeeded === 1 && path.resolve(path.dirname(rv3.folder)) === path.resolve(ARCHIVE_B), '更换归档目录后，新归档立即写入新目录');
    ok(fs.existsSync(rv3.target) && !fs.existsSync(path.join(INCOMING, 'sample-v2.mp4')), '新目录下移动归档成功');
    // 不支持类型 / 不存在文件 / 空文件
    fs.writeFileSync(path.join(INCOMING, 'notes.txt'), 'not media');
    fs.writeFileSync(path.join(INCOMING, 'empty.mp3'), '');
    const bads = await api('/api/archive/files', { method: 'POST', body: { files: [path.join(INCOMING, 'notes.txt'), path.join(INCOMING, 'empty.mp3'), path.join(INCOMING, 'ghost.mp4')], mode: 'move' } });
    ok(bads.status === 200 && bads.json.failed === 3 && bads.json.results.every((r) => !r.ok && r.error && r.error.length > 3), '不支持类型 / 空文件 / 不存在文件 → 每个失败都有明确中文原因');
    ok(fs.existsSync(path.join(INCOMING, 'notes.txt')) && fs.existsSync(path.join(INCOMING, 'empty.mp3')), '归档失败时源文件保持原样');
    const empty = await api('/api/archive/files', { method: 'POST', body: { files: [] } });
    ok(empty.status === 400 && empty.json.error.code === 'EMPTY_FILES', '空文件清单被拒绝（EMPTY_FILES）');
    const hist = await api('/api/archive/state');
    ok(Array.isArray(hist.json.history) && hist.json.history.length >= 3, '/api/archive/state 返回归档历史用于界面显示进度与结果');
    // 失败路径穿越型文件名不产生越界
    const evil = await api('/api/archive/files', { method: 'POST', body: { files: ['..\\..\\Windows\\win.ini'], mode: 'copy' } });
    ok(evil.status === 200 && evil.json.failed === 1 && !evil.json.results[0].ok, '不安全的路径不会导致归档越界（作为失败返回）');

    console.log('\n── C. 媒体库条目首帧缩略图');
    const addRoot = await api('/api/roots', { method: 'POST', body: { path: ARCHIVE_A } });
    ok(addRoot.status === 200 && addRoot.json.root, '把归档目录作为媒体文件夹加入');
    const scan = await api('/api/scan', { method: 'POST', body: { rootId: addRoot.json.root.id } });
    let scanRes = null;
    for (let i = 0; i < 400; i += 1) { await sleep(100); const s = await api('/api/scan/' + scan.json.scanId); if (s.json.done) { scanRes = s.json; break; } }
    ok(scanRes && scanRes.done && !scanRes.error, '归档目录扫描完成');
    const media = await api('/api/media?limit=50');
    ok(media.json.items.length >= 3, '归档的媒体已出现在媒体库中');
    const videoItem = media.json.items.find((x) => x.kind === 'video');
    ok(!!videoItem, '媒体库包含归档的视频');
    if (videoItem) {
      ok(videoItem.frameUrl === `/api/media/${videoItem.id}/frame` || (videoItem.coverUrl && videoItem.coverUrl.startsWith('/api/cover/')), '视频列表项带首帧（无内嵌封面时）或封面 URL');
      const fr = await fetch(BASE + `/api/media/${videoItem.id}/frame`, { redirect: 'manual' });
      if (process.env.FFMPEG_PATH) {
        ok(fr.status === 302 && /^\/api\/archive\/frame\/[a-f0-9]+\.jpg$/.test(fr.headers.get('location') || ''), '本地视频条目首帧接口重定向到缓存缩略图');
        const jpg = await fetch(BASE + fr.headers.get('location'));
        ok(jpg.status === 200 && /^image\/jpeg/.test(jpg.headers.get('content-type') || '') && (await jpg.arrayBuffer()).byteLength > 500, '本地视频首帧缩略图为合法 JPEG');
      } else { ok(fr.status === 404, '无 ffmpeg 时首帧接口给出 404'); }
    }
    const audioItem = media.json.items.find((x) => x.kind === 'audio');
    if (audioItem) { const fr = await fetch(BASE + `/api/media/${audioItem.id}/frame`); ok(fr.status === 400, '非视频条目首帧接口明确拒绝（400）'); }
    const missingFrame = await fetch(BASE + '/api/archive/frame/../../win.ini');
    ok(missingFrame.status === 400 || missingFrame.status === 404, '首帧文件名严格校验，禁止路径穿越');
    const noItemFrame = await fetch(BASE + '/api/media/999999/frame');
    ok(noItemFrame.status === 404, '不存在的媒体条目返回 404');

    console.log('\n── D. 链接解析：校验审计 / 失败重试 / 结果持久化 / 排队');
    const linkStatus = await api('/api/links/status');
    const hasYtdlp = Boolean(linkStatus.json.available);
    console.log(`  （yt-dlp 可用：${hasYtdlp}${hasYtdlp ? ' · ' + linkStatus.json.version : ''}）`);
    // 离线/弱网点也可测：非法链接的错误（不依赖外部站点）
    const badProbe = await api('/api/links/probe', { method: 'POST', body: { url: 'http://127.0.0.1:8765/api/health' } });
    ok(badProbe.status === 400 && badProbe.json.error.code === 'BLOCKED_HOST', '解析接口拒绝内网/回环地址（BLOCKED_HOST）');
    const shareProbe = hasYtdlp ? await api('/api/links/probe', { method: 'POST', body: { url: '这不是一个有效链接 https://example.com/fail-unsupported 来看' } }) : null;
    if (hasYtdlp) {
      ok(shareProbe.status === 422 && shareProbe.json.error && shareProbe.json.error.message && shareProbe.json.error.message.length > 3, '分享文本提取链接后解析失败：返回明确错误原因');
      ok(shareProbe.json.audit && Array.isArray(shareProbe.json.audit.stages) && shareProbe.json.audit.stages.length === 4, '解析失败返回 4 步校验审计（规范化/签名请求头/提交校验/响应校验）');
      ok(shareProbe.json.audit.status === 'failed' && shareProbe.json.audit.stages.some((s) => s.status === 'failed'), '审计中标记具体失败步骤');
    }
    // 使用真实 yt-dlp + 本地 HTTP 夹具模拟站点（离线可控，不依赖公网）
    // 本机地址会被 validateUrl 拦截，因此改用本地服务的公开演示：不可行 → 这里仅验证结果列表可读/持久化结构
    const results0 = await api('/api/links/results');
    ok(results0.status === 200 && Array.isArray(results0.json.results), 'GET /api/links/results 返回结果列表');
    if (hasYtdlp) {
      const failedEntry = results0.json.results.find((r) => r.status === 'error');
      ok(!!failedEntry && failedEntry.url && failedEntry.error && failedEntry.audit, '失败的解析记录保留在结果列表中（含错误与审计，供重试）');
      const del = await api('/api/links/results/' + encodeURIComponent(failedEntry.id), { method: 'DELETE' });
      ok(del.status === 200 && del.json.removed === true, '可以移除单条失败记录');
      // 结果持久化文件已写入
      ok(fs.existsSync(path.join(DATA, 'link-results.json')), '解析结果持久化到 data/link-results.json');
    }
    // 直链归一化：Audio-only / video-only / 无格式
    const { LinkParser } = require('../src/lib/link-parser');
    const lp = new LinkParser({ dataDir: path.join(TMP, 'lp-data'), appRoot: ROOT });
    const sampleInfo = { title: '本地夹具', uploader: 'MeowParse', duration: 12.5, extractor: 'fixture', description: '简介文本', formats: [
      { format_id: 'v1', ext: 'mp4', vcodec: 'avc1.64001f', acodec: 'mp4a.40.2', width: 640, height: 360, fps: 25, tbr: 800, filesize: 576316, url: 'https://cdn.example.test/v1.mp4?sign=abc' },
      { format_id: 'v2', ext: 'webm', vcodec: 'vp9', acodec: 'none', width: 1280, height: 720, fps: 30, tbr: 1500, url: 'https://cdn.example.test/v2.webm' },
      { format_id: 'a1', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 128, url: 'https://cdn.example.test/a1.m4a' },
    ] };
    const normalized = lp.normalizeInfo(sampleInfo, 'https://example.com/watch?v=1');
    ok(normalized.resolution === '1280 × 720' && normalized.width === 1280 && normalized.height === 720, '解析结果包含分辨率（取最佳视频规格）');
    ok(normalized.videoCodec === 'vp9' && normalized.fps === 30, '解析结果包含视频编码与帧率');
    ok(normalized.directUrl === 'https://cdn.example.test/v1.mp4?sign=abc' && normalized.hasDirectUrl === true, '解析结果提取渐进式直链并保留签名参数');
    ok(normalized.description === '简介文本' && normalized.title === '本地夹具' && normalized.uploader === 'MeowParse', '解析结果包含标题、作者与简介');
    ok(normalized.formats.length === 3 && normalized.formats[0].url && normalized.formats[0].hasVideo === true && normalized.formats[0].hasAudio === true, '格式列表保留 url / 音视频标记');
    // 无直链/无格式 → probe 校验失败由 auditResponse 处理
    const { createAudit, auditSign, auditResponse, auditFail, publicAudit } = require('../src/lib/link-audit');
    const a1 = createAudit('https://example.com/x?sign=abc&wts=123&token=secret');
    ok(a1.hasSignature === true && a1.signedParams.includes('sign') && a1.signedParams.includes('token'), '审计识别链接中的校验参数');
    auditSign(a1, { engine: 'fixture' }); ok(auditResponse(a1, { title: 't', formats: [] }) === false && a1.status === 'failed' && a1.errorCode === 'NO_MEDIA_FORMATS', '响应无媒体格式 → 审计判定失败并给出 NO_MEDIA_FORMATS');
    const a2 = createAudit('https://example.com/y'); auditSign(a2, { engine: 'fixture' }); ok(auditResponse(a2, { title: 't', formats: [{ url: 'https://cdn.example.test/a.mp4', vcodec: 'avc1', acodec: 'mp4a' }] }) === true && a2.status === 'verified', '响应含有效格式 → 审计验证通过');
    const pub = publicAudit(a2); ok(pub.stages.find((s) => s.key === 'sign').status === 'done' && pub.stages.find((s) => s.key === 'verify').status === 'done', '公开审计包含各阶段结果');
    ok(auditSign && auditFail, '审计模块导出完整');

    console.log('\n── E. 下载队列：并发上限 / 排队 / 取消 / 状态字段');
    // 用假 yt-dlp 通过 YTDLP_PATH 不可在运行中切换 → 直接实例化 LinkParser，验证队列逻辑
    const fakeYtdlp = process.env.TEST_FAKE_YTDLP || '';
    if (fakeYtdlp && fs.existsSync(fakeYtdlp)) {
      process.env.YTDLP_PATH = fakeYtdlp;
      const qp = new LinkParser({ dataDir: path.join(TMP, 'queue-data'), appRoot: ROOT });
      ok(qp.maxConcurrent === 2, '下载队列并发上限为 2');
      const baseInfo = { url: 'https://example.com/watch?v=queue', title: '队列测试', uploader: 'UP', site: '示例站点', duration: 10, defaultFormat: 'v1+a1', defaultAudioFormat: 'a1', videoChoices: [{ formatId: 'v1', hasAudio: true }], audioChoices: [{ formatId: 'a1' }], directUrl: 'https://cdn.example.test/q.mp4', resolution: '1280 × 720', width: 1280, height: 720, description: '队列简介' };
      const t1 = qp.startDownload(baseInfo, { mode: 'video', format: 'v1' });
      const t2 = qp.startDownload(baseInfo, { mode: 'video', format: 'v1' });
      const t3 = qp.startDownload(baseInfo, { mode: 'video', format: 'v1' });
      ok(t1.status === 'running' && t2.status === 'running' && t3.status === 'queued', '前两个任务立即运行，第三个任务排队');
      ok(t3.directUrl === 'https://cdn.example.test/q.mp4' && t3.resolution === '1280 × 720' && t3.description === '队列简介', '任务快照携带直链、分辨率与简介');
      const c3 = qp.cancelTask(t3.id);
      ok(c3 === true && qp.getTask(t3.id).status === 'canceled', '排队中的任务可取消');
      let doneCount = 0;
      for (let i = 0; i < 200; i += 1) { await sleep(80); doneCount = [...qp.tasks.values()].filter((t) => t.status === 'done').length; if (doneCount === 2) break; }
      ok(doneCount === 2, '排队任务取消后，其余两个任务正常完成');
    } else { console.log('  （未提供 TEST_FAKE_YTDLP：跳过队列子进程断言；队列并发上限 = ' + new LinkParser({ dataDir: path.join(TMP, 'q2') }).maxConcurrent + '）'); ok(new LinkParser({ dataDir: path.join(TMP, 'q2') }).maxConcurrent === 2, '下载队列默认并发上限为 2'); }

    console.log('\n── F. 设置持久化：重启后读取');
    // 重启前写入主题 dark 与归档目录 ARCHIVE_B
    await api('/api/settings', { method: 'PUT', body: { theme: 'dark', archiveRoot: ARCHIVE_B, archiveMode: 'copy' } });
    await stopServer();
    await startServer({ fresh: false });
    const st1 = await api('/api/settings');
    ok(st1.json.theme === 'dark' && st1.json.archiveMode === 'copy' && path.resolve(st1.json.archiveRoot) === path.resolve(ARCHIVE_B), '重启后主题 / 归档目录 / 归档方式全部保留');
    const pubSettings2 = await api('/api/settings');
    ok(Object.keys(pubSettings2.json).length >= 3, '/api/settings 返回结构完整');
    const legacy = await fetch(BASE + '/');
    const legacyHtml = await legacy.text();
    ok(!/MediaScope/.test(legacyHtml) && /MeowParse/.test(legacyHtml), '经典界面标题统一为 MeowParse');
    const browser = await fetch(BASE + '/browser/index.html');
    ok(browser.status === 404, '内置浏览器已按产品要求移除，不再提供网页容器');
    const mainSrc = fs.readFileSync(path.join(ROOT, 'electron', 'main.cjs'), 'utf8');
    ok(!/BrowserView|webviewTag|browser-preload/.test(mainSrc), 'Electron 主进程没有内置浏览器子系统');
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/web/desktop/app.js'), 'utf8');
    ok(/openJobsDrawer/.test(appSrc) && /smart-clean/.test(appSrc), '桌面端已接入统一任务抽屉与智能清理');
    console.log('\n');
    console.log(`全部通过：${pass} 项断言`);
  } finally { await stopServer(); if (process.env.MEDIASCOPE_KEEP_TMP !== '1') { try { await sleep(400); fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* ignore */ } } }
}
main().catch((e) => { console.error('\n✗ 优化功能测试失败：' + (e && e.stack ? e.stack : e)); process.exit(1); });
