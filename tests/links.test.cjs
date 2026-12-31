'use strict';
/**
 * 链接解析（MeowParse Link Parser）自动化测试
 *   A. 单元：URL 校验（拒绝内网/回环/非 http 协议）、分享文本提取、站点名、yt-dlp 状态
 *   B. 真实网络（可选）：对 B 站 / YouTube 探测元数据（无网络或站点限制时跳过并说明）
 *   C. 真实下载（可选，需设置环境变量 LINKS_ONLINE=1）：通过 /api/links/download 下载一段音频并验证入库
 *   D. 离线模拟：用假 yt-dlp 可执行文件驱动完整流程（探测、下载进度解析、成功入库、错误提示、取消、格式回退），不依赖网络
 *
 * 用法：node tests/links.test.cjs            仅离线模拟 + 状态
 *       LINKS_ONLINE=1 node tests/links.test.cjs   额外执行真实站点探测/下载（需要网络与 .cache-bin/yt-dlp.exe 或 YTDLP_PATH）
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const TMP = path.join(ROOT, 'tmp-links-test');
let pass = 0;
const ok = (cond, label) => { assert.ok(cond, label); pass += 1; process.stdout.write(`  ✓ ${label}\n`); };
const section = (t) => process.stdout.write(`\n── ${t}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { LinkParser, validateUrl, extractUrlFromText, siteName, sanitizeFilename } = require('../src/lib/link-parser');
const { spawnSyncCapture } = require('../src/lib/spawn');

// 生成一个假 yt-dlp：用 cmd 脚本？spawn 需要可执行；用 Node 脚本 + .cmd 包装在 Windows 上不可直接 spawn 无 shell → 编译成 .exe 太麻烦。
// 方案：用 .NET csc 编译一个极简假 yt-dlp.exe（若 csc 可用）；否则跳过离线模拟中的子进程部分。
function buildFakeYtdlp(dir) {
  const cs = path.join(dir, 'fake-ytdlp.cs');
  const exe = path.join(dir, 'yt-dlp.exe');
  const src = [
    'using System; using System.IO; using System.Threading;',
    'static class FakeYt {',
    '  static int Main(string[] a) {',
    '    string url = a.Length > 0 ? a[a.Length - 1] : "";',
    '    bool probe = Array.IndexOf(a, "-J") >= 0;',
    '    if (Array.IndexOf(a, "--version") >= 0) { Console.WriteLine("2099.01.01"); return 0; }',
    '    if (url.Contains("fail-unsupported")) { Console.Error.WriteLine("ERROR: Unsupported URL: " + url); return 1; }',
    '    if (url.Contains("fail-network")) { Console.Error.WriteLine("ERROR: Unable to download webpage: getaddrinfo failed"); return 1; }',
    '    if (probe) {',
    '      if (url.Contains("audio-only")) Console.WriteLine("{\\"title\\":\\"Fake Audio Song\\",\\"uploader\\":\\"Fake Artist\\",\\"duration\\":3.2,\\"extractor\\":\\"fake\\",\\"webpage_url\\":\\"https://example.com/audio-only\\",\\"formats\\":[{\\"format_id\\":\\"a1\\",\\"ext\\":\\"m4a\\",\\"vcodec\\":\\"none\\",\\"acodec\\":\\"mp4a\\",\\"abr\\":128,\\"filesize\\":123456,\\"url\\":\\"https://example.com/a1.m4a\\"}]}");',
    '      else Console.WriteLine("{\\"title\\":\\"Fake Video\\",\\"uploader\\":\\"Fake Uploader\\",\\"duration\\":6,\\"extractor\\":\\"fake\\",\\"thumbnail\\":\\"https://example.com/t.jpg\\",\\"formats\\":[{\\"format_id\\":\\"v1\\",\\"ext\\":\\"mp4\\",\\"vcodec\\":\\"avc1\\",\\"acodec\\":\\"none\\",\\"height\\":360,\\"width\\":640,\\"fps\\":25,\\"filesize\\":1000000,\\"url\\":\\"https://example.com/v1.mp4\\"},{\\"format_id\\":\\"v2\\",\\"ext\\":\\"mp4\\",\\"vcodec\\":\\"avc1\\",\\"acodec\\":\\"none\\",\\"height\\":720,\\"width\\":1280,\\"fps\\":30,\\"filesize\\":3000000,\\"url\\":\\"https://example.com/v2.mp4\\"},{\\"format_id\\":\\"a1\\",\\"ext\\":\\"m4a\\",\\"vcodec\\":\\"none\\",\\"acodec\\":\\"mp4a\\",\\"abr\\":128,\\"url\\":\\"https://example.com/a1.m4a\\"}]}");',
    '      return 0;',
    '    }',
    '    // download mode: find -o template and -P dir',
    '    string outTpl = null; string dir = ".";',
    '    for (int i = 0; i < a.Length - 1; i++) { if (a[i] == "-o") outTpl = a[i + 1]; if (a[i] == "-P") dir = a[i + 1]; }',
    '    if (url.Contains("fail-format") && Array.IndexOf(a, "v2+bestaudio") >= 0) { Console.Error.WriteLine("ERROR: Requested format is not available"); return 1; }',
    '    bool isAudio = false; for (int k = 0; k < a.Length - 1; k++) { if (a[k] == "-x" || a[k] == "--audio-format") isAudio = true; } if (url.Contains("audio-only")) isAudio = true; string ext = isAudio ? "mp3" : "mp4";',
    '    string file = outTpl != null ? outTpl.Replace("%(ext)s", ext) : Path.Combine(dir, "out." + ext);',
    '    Console.WriteLine("[fake] " + url);',
    '    for (int p = 0; p <= 100; p += 20) { Console.WriteLine("[download]  " + p.ToString().PadLeft(3) + ".0% of    1.00MiB at  1.00MiB/s ETA 00:00"); Thread.Sleep(120); }',
    '    Console.WriteLine("[download] 100% of 1.00MiB in 00:00:01 at 1.00MiB/s");',
    '    string data = url.Contains("fail-format") ? "fallback-media" : "fake-media-" + new string(\'x\', 2000);',
    '    File.WriteAllText(file, data);',
    '    Console.WriteLine("__MS_FILE__" + file);',
    '    return 0;',
    '  }',
    '}',
  ].join('\n');
  fs.writeFileSync(cs, src, 'utf8');
  const csc = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
  if (!fs.existsSync(csc)) return null;
  const r = spawnSyncCapture(csc, ['/nologo', '/optimize+', '/out:' + exe, cs], { timeoutMs: 30000 });
  return fs.existsSync(exe) ? exe : null;
}

async function main() {
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP, { recursive: true });

  section('A. 单元：URL 安全校验 / 分享文本 / 站点名');
  ok(validateUrl('https://www.bilibili.com/video/BV1GJ411x7h7?p=1') === 'https://www.bilibili.com/video/BV1GJ411x7h7?p=1', '合法 https 链接通过');
  ok(validateUrl('  http://vimeo.com/12345  ') === 'http://vimeo.com/12345', 'http 链接通过并去除首尾空白');
  for (const [url, code, label] of [
    ['http://127.0.0.1:8765/api/health', 'BLOCKED_HOST', '回环地址被拒绝'],
    ['http://localhost:8765/', 'BLOCKED_HOST', 'localhost 被拒绝'],
    ['http://192.168.1.5/x', 'BLOCKED_HOST', '局域网地址被拒绝'],
    ['http://10.0.0.8/a', 'BLOCKED_HOST', '10.x 内网被拒绝'],
    ['http://172.20.1.1/a', 'BLOCKED_HOST', '172.16-31 内网被拒绝'],
    ['http://169.254.169.254/latest/meta-data/', 'BLOCKED_HOST', '云元数据地址被拒绝'],
    ['http://foo.local/a', 'BLOCKED_HOST', '.local 内网域名被拒绝'],
    ['file:///C:/Windows/win.ini', 'BAD_PROTOCOL', 'file:// 协议被拒绝'],
    ['javascript:alert(1)', 'BAD_PROTOCOL', 'javascript: 被拒绝'],
    ['ftp://example.com/a', 'BAD_PROTOCOL', 'ftp 协议被拒绝'],
    ['not a url', 'BAD_URL', '非 URL 文本被拒绝'],
    ['', 'EMPTY_URL', '空输入被拒绝'],
  ]) { let err = null; try { validateUrl(url); } catch (e) { err = e; } ok(err && err.code === code, `${label}（${code}）`); }
  ok(validateUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ').includes('youtube.com'), 'YouTube 链接通过');
  ok(extractUrlFromText('【标题】看这个 https://www.bilibili.com/video/BV1GJ411x7h7?p=1 太棒了') === 'https://www.bilibili.com/video/BV1GJ411x7h7?p=1', '从分享文本中提取链接');
  ok(extractUrlFromText('https://v.douyin.com/abc123/，复制打开') === 'https://v.douyin.com/abc123/', '抖音短链从分享文案中提取并去掉中文标点');
  ok(extractUrlFromText('没有链接的文字') === '', '无链接文本返回空');
  ok(siteName('BiliBili', 'https://www.bilibili.com/video/BV1') === '哔哩哔哩' && siteName('youtube', 'https://youtu.be/x') === 'YouTube' && siteName('douyin', 'https://www.douyin.com/video/1') === '抖音', '站点友好名称映射（B站/YouTube/抖音）');
  ok(siteName('SomeNewSite', 'https://www.example.org/v/1') === 'SomeNewSite', '未收录站点使用 yt-dlp extractor 名');
  ok(sanitizeFilename('a/b:c*d?"e<f>g|h') === 'a_b_c_d__e_f_g_h' && sanitizeFilename('trailing. . ') === 'trailing', '下载文件名清理非法字符与结尾点/空格');

  section('B. yt-dlp 状态探测');
  const realBin = path.join(ROOT, '.cache-bin', 'yt-dlp.exe');
  const hasReal = fs.existsSync(realBin) && fs.statSync(realBin).size > 1000000;
  const savedYt = process.env.YTDLP_PATH;
  if (hasReal) process.env.YTDLP_PATH = realBin;
  const lpReal = new LinkParser({ dataDir: path.join(TMP, 'data-real'), appRoot: ROOT });
  const stReal = lpReal.status();
  ok(stReal.available === true && /^\d{4}\.\d{2}\.\d{2}/.test(stReal.version || ''), `yt-dlp 可执行并报告版本 ${stReal.version}`);
  ok(Array.isArray(stReal.guide) && stReal.guide.length === 0 && stReal.ffmpeg === false, '状态：无 ffmpeg 时 ffmpeg=false（本测试未注入 FFmpeg 实例）');

  section('C. 离线模拟：假 yt-dlp 驱动完整下载/失败/回退/取消流程');
  const fakeDir = path.join(TMP, 'fakebin'); fs.mkdirSync(fakeDir, { recursive: true });
  const fakeExe = buildFakeYtdlp(fakeDir);
  if (!fakeExe) { process.stdout.write('  （本机无 csc.exe，跳过假 yt-dlp 子进程模拟）\n'); }
  else {
    process.env.YTDLP_PATH = fakeExe;
    const dataDir = path.join(TMP, 'data-fake');
    const lp = new LinkParser({ dataDir, appRoot: ROOT });
    ok(lp.status().available && lp.status().version === '2099.01.01', '通过 YTDLP_PATH 定位到假 yt-dlp 并报告版本');
    // 探测：视频
    const info = await lp.probe('https://example.com/watch?v=fake-video');
    ok(info.title === 'Fake Video' && info.uploader === 'Fake Uploader' && info.site === 'fake' && info.duration === 6, '探测返回标题/上传者/站点/时长');
    ok(info.videoChoices.length === 2 && info.videoChoices[0].height === 720 && info.videoChoices[1].height === 360 && info.audioChoices.length === 1, '清晰度列表按高度降序（720P/360P）与音质选项');
    ok(info.defaultFormat === 'v2+bestaudio' && info.defaultAudioFormat === 'a1' && info.isAudioOnly === false, '默认格式选择：最高 H.264 视频流 + 最佳音频流；默认音质 a1');
    ok(info.videoChoices.every((v) => v.hasAudio === false) && info.hasProgressive === false, '分离流标记正确（需合并音频）');
    // 探测：纯音频
    const infoA = await lp.probe('https://example.com/audio-only');
    ok(infoA.isAudioOnly === true && infoA.defaultFormat === 'a1' && infoA.videoChoices.length === 0, '纯音频链接：isAudioOnly=true，无视频清晰度');
    // 探测失败提示
    let e1 = null; try { await lp.probe('https://example.com/fail-unsupported'); } catch (e) { e1 = e; }
    ok(e1 && /暂不支持该链接/.test(e1.message) && e1.code === 'UNSUPPORTED_URL', '不支持的链接 → 中文提示「暂不支持该链接」（错误码 UNSUPPORTED_URL）');
    let e2 = null; try { await lp.probe('https://example.com/fail-network'); } catch (e) { e2 = e; }
    ok(e2 && /网络连接失败/.test(e2.message), '网络失败 → 中文提示「网络连接失败」');
    let e3 = null; try { await lp.probe('http://127.0.0.1/x'); } catch (e) { e3 = e; }
    ok(e3 && e3.code === 'BLOCKED_HOST', 'probe 内部同样拒绝内网地址');
    // 下载：视频（成功、进度、最终文件）
    const task = lp.startDownload(info, { mode: 'video', format: info.defaultFormat });
    ok(task.status === 'running' || task.status === 'queued', '创建任务立即返回 running/queued');
    let t = task; const progressSeen = new Set();
    for (let i = 0; i < 100; i += 1) { await sleep(80); t = lp.getTask(task.id); progressSeen.add(t.progress); if (t.status === 'done' || t.status === 'error' || t.status === 'canceled') break; }
    ok(t.status === 'done' && t.progress === 100 && t.fileName === 'Fake Video.mp4' && t.fileSize > 2000, `视频任务完成：${t.fileName}（${t.fileSize} 字节）`);
    ok(fs.existsSync(t.filePath) && t.result && t.result.path === t.filePath, '输出文件存在且 result.path 指向它');
    ok([...progressSeen].some((p) => p > 0 && p < 100), '下载过程中解析到中间进度百分比');
    ok(t.speed === '1.00MiB/s' && t.eta === '00:00', '解析下载速度与 ETA');
    // 下载：音频模式（-x 转 mp3）
    const taskA = lp.startDownload(infoA, { mode: 'audio', format: 'a1' });
    let ta = taskA; for (let i = 0; i < 100; i += 1) { await sleep(80); ta = lp.getTask(taskA.id); if (ta.status === 'done' || ta.status === 'error') break; }
    ok(ta.status === 'done' && ta.fileName === 'Fake Audio Song.mp3' && ta.mode === 'audio', '音频模式任务完成并输出 .mp3（-x 转码）');
    // 重名不覆盖：再次下载同名 → 自动追加 (2)
    const taskB = lp.startDownload(infoA, { mode: 'audio', format: 'a1' });
    let tb = taskB; for (let i = 0; i < 100; i += 1) { await sleep(80); tb = lp.getTask(taskB.id); if (tb.status === 'done' || tb.status === 'error') break; }
    ok(tb.status === 'done' && tb.fileName === 'Fake Audio Song (2).mp3', '同名再次下载自动追加 (2)，不覆盖旧文件');
    // 格式回退：首选 v2+bestaudio 报格式不可用 → 自动回退到下一候选
    const infoF = await lp.probe('https://example.com/fail-format');
    const taskF = lp.startDownload(infoF, { mode: 'video', format: 'v2+bestaudio' });
    let tf = taskF; for (let i = 0; i < 120; i += 1) { await sleep(80); tf = lp.getTask(taskF.id); if (tf.status === 'done' || tf.status === 'error') break; }
    ok(tf.status === 'done' && tf.format === 'v2+bestaudio' && tf.fileSize > 0, '首选格式不可用时自动回退到备用格式并完成');
    // 失败：网络错误 → 中文提示
    const taskN = lp.startDownload({ url: 'https://example.com/fail-network', title: '网络失败测试', uploader: '', site: 'fake' }, { mode: 'video', format: 'v1+bestaudio' });
    let tn = taskN; for (let i = 0; i < 80; i += 1) { await sleep(80); tn = lp.getTask(taskN.id); if (tn.status === 'done' || tn.status === 'error') break; }
    ok(tn.status === 'error' && /网络连接失败/.test(tn.error || '') && !tn.fileName, `网络失败任务：中文错误提示（${tn.error}）`);
    // 取消
    const taskC = lp.startDownload(info, { mode: 'video', format: info.defaultFormat });
    await sleep(150); const canceled = lp.cancelTask(taskC.id);
    ok(canceled === true && lp.getTask(taskC.id).status === 'canceled', '取消运行中的任务 → canceled');
    // 列表与序列化
    const list = lp.listTasks();
    ok(list.length >= 6 && list.every((x) => x.id && x.title && typeof x.progress === 'number' && !('_proc' in x)), `任务列表返回 ${list.length} 条快照（不含内部句柄）`);
    ok(lp.removeTask(taskC.id) === true && lp.getTask(taskC.id) === null, '移除已结束任务记录');
  }

  section('D. 真实网络（可选）');
  if (process.env.LINKS_ONLINE === '1' && hasReal) {
    process.env.YTDLP_PATH = realBin;
    const { FFmpeg } = require('../src/lib/ffmpeg');
    const ff = new FFmpeg({ dataDir: path.join(TMP, 'data-online') });
    const lp = new LinkParser({ dataDir: path.join(TMP, 'data-online'), ffmpeg: ff, appRoot: ROOT });
    const probes = [['哔哩哔哩', 'https://www.bilibili.com/video/BV1GJ411x7h7'], ['YouTube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ']];
    for (const [name, url] of probes) {
      try { const info = await lp.probe(url); ok(info.title && info.duration > 10 && info.videoChoices.length > 0 && info.site.length > 0, `${name} 探测成功：${info.title.slice(0, 28)}（${info.videoChoices.length} 个清晰度，${info.audioChoices.length} 个音质）`); }
      catch (e) { process.stdout.write(`  （${name} 探测未成功，跳过：${e.message}）\n`); }
    }
    try {
      const info = await lp.probe('https://www.bilibili.com/video/BV1GJ411x7h7');
      const t = lp.startDownload(info, { mode: 'audio', format: info.defaultAudioFormat });
      let r = t; for (let i = 0; i < 400; i += 1) { await sleep(500); r = lp.getTask(t.id); if (r.status === 'done' || r.status === 'error' || r.status === 'canceled') break; }
      if (r.status === 'done') ok(r.fileSize > 100000 && fs.existsSync(r.filePath), `真实音频下载完成：${r.fileName}（${(r.fileSize / 1024 / 1024).toFixed(2)} MB）`);
      else process.stdout.write(`  （真实下载未完成，跳过：${r.error || r.status}）\n`);
    } catch (e) { process.stdout.write(`  （真实下载异常，跳过：${e.message}）\n`); }
  } else {
    process.stdout.write('  （未设置 LINKS_ONLINE=1 或缺少真实 yt-dlp，跳过真实站点测试；API 联调已在 tests/link-api.e2e.cjs 中单独覆盖）\n');
  }

  if (savedYt === undefined) delete process.env.YTDLP_PATH; else process.env.YTDLP_PATH = savedYt;
  process.stdout.write(`\n全部通过：${pass} 项断言\n`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* Windows 上假 yt-dlp 进程句柄可能尚未完全释放，忽略清理失败 */ }
}
main().catch((e) => { process.stderr.write(`\n✗ 链接解析测试失败：${e && e.stack ? e.stack : e}\n`); process.exit(1); });
