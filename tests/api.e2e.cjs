/* MediaScope API 端到端测试（零依赖，Node ≥ 18）
 * 用法：node tests/api.e2e.cjs
 * 前置：先启动服务 `node bin/media-scope.js --port 8765 --no-open`（或指定 MEDIASCOPE_URL）。
 * 测试会在 media-scope/tmp-e2e 目录中生成临时索引，并在完成后清理。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const os = require('node:os');
const { parseByScript } = require('../src/lib/probe-script.js');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.MEDIASCOPE_TEST_PORT || 8791);
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = path.join(ROOT, 'tmp-e2e');
const LIB_SRC = path.join(ROOT, 'fixtures', 'library');
const OUT_DIR = path.join(TMP, 'out');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
function ok(cond, label) {
  assert.ok(cond, label);
  passed += 1;
  process.stdout.write(`  ✓ ${label}\n`);
}
function section(t) {
  process.stdout.write(`\n── ${t}\n`);
}

async function api(pathname, { method = 'GET', body, headers = {}, raw = false } = {}) {
  const res = await fetch(BASE + pathname, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (raw) return { status: res.status, headers: res.headers, buffer: Buffer.from(await res.arrayBuffer()) };
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { rawText: text };
  }
  return { status: res.status, json };
}

async function waitScan(scanId) {
  for (let i = 0; i < 400; i += 1) {
    const r = await api(`/api/scan/${scanId}`);
    if (r.json.done) return r.json;
    await sleep(100);
  }
  throw new Error('scan timeout');
}

async function waitJob(id, timeoutMs = 180000) {
  const start = Date.now();
  for (;;) {
    const r = await api(`/api/jobs/${id}`);
    const job = r.json.job;
    if (['done', 'error', 'canceled'].includes(job.status)) return job;
    if (Date.now() - start > timeoutMs) throw new Error(`job timeout: ${JSON.stringify(job)}`);
    await sleep(250);
  }
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function startServer() {
  // 使用测试专用数据目录，避免污染真实索引
  const dataDir = path.join(TMP, 'data');
  const args = [path.join(ROOT, 'bin', 'media-scope.js'), '--port', String(PORT), '--no-open', '--data-dir', dataDir];
  // 与 tools/make-fixtures.cjs 相同：文件重定向，兼容受限环境
  const outFile = path.join(TMP, 'server.out.txt');
  const errFile = path.join(TMP, 'server.err.txt');
  const ofd = fs.openSync(outFile, 'w');
  const efd = fs.openSync(errFile, 'w');
  const child = spawn(process.execPath, args, { stdio: ['ignore', ofd, efd], windowsHide: true });
  return { child, outFile, errFile };
}

async function main() {
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  copyDir(LIB_SRC, path.join(TMP, 'media'));

  const { child, outFile, errFile } = startServer();
  let exited = false;
  child.on('exit', () => {
    exited = true;
  });
  try {
    // 等待服务就绪
    for (let i = 0; i < 100; i += 1) {
      try {
        const h = await fetch(`${BASE}/api/health`);
        if (h.ok) break;
      } catch {
        /* not yet */
      }
      await sleep(100);
    }
    const health = await api('/api/health');
    console.log('health:', health.status, JSON.stringify(health.json && { db: health.json.db, ffmpeg: health.json.ffmpeg && { ffmpeg: health.json.ffmpeg.ffmpeg, ffprobe: health.json.ffmpeg.ffprobe, v: health.json.ffmpeg.ffmpegVersion } }));

    section('1. 健康检查与首页');
    ok(health.status === 200 && health.json.ok === true, 'GET /api/health 返回 200');
    ok(health.json.ffmpeg && health.json.ffmpeg.installGuide.length > 0 || health.json.ffmpeg.ffprobe, '返回组件状态与安装指引字段');
    const index = await fetch(`${BASE}/`);
    const html = await index.text();
    ok(index.status === 200 && /MeowParse/.test(html), 'GET / 返回中文界面 HTML（品牌已统一为 MeowParse）');
    const js = await fetch(`${BASE}/js/app.js`);
    ok(js.status === 200 && /text\/javascript/.test(js.headers.get('content-type') || ''), '静态 JS 以 text/javascript 提供');
    const trav = await fetch(`${BASE}/..%2Fpackage.json`);
    ok(trav.status === 404 || trav.status === 403, '静态目录穿越被拒绝');

    section('2. 目录授权与递归扫描');
    const badRoot = await api('/api/roots', { method: 'POST', body: { path: path.join(ROOT, 'package.json') } });
    ok(badRoot.status === 400, '非目录路径不能作为授权根');
    const rootRes = await api('/api/roots', { method: 'POST', body: { path: path.join(TMP, 'media') } });
    ok(rootRes.status === 200 && rootRes.json.root && rootRes.json.root.id, '添加授权目录成功');
    const rootId = rootRes.json.root.id;
    const scanStart = await api('/api/scan', { method: 'POST', body: { rootId } });
    ok(scanStart.status === 200 && scanStart.json.scanId, '启动扫描返回 scanId');
    const scan = await waitScan(scanStart.json.scanId);
    const res = scan.result;
    console.log('  scan result:', JSON.stringify({ files: res.files, parsed: res.parsed, failed: res.failed, skipped: res.skipped, removed: res.removed, dirs: res.dirs }));
    ok(res.files === 14, '递归发现 14 个媒体文件（含中文/英文/空格路径）');
    ok(res.parsed === 13, '成功解析 13 个文件');
    ok(res.skipped === 1 && res.failed === 1, '0 字节文件被跳过、损坏文件计为失败');
    ok(!res.failures.some((f) => /隐藏|Thumbs|DS_Store/.test(f.path) && !/空文件/.test(f.path)), '隐藏文件与系统文件未进入失败列表');
    const list = await api('/api/media?limit=5000');
    const items = list.json.items;
    ok(items.length === 14, '媒体列表返回 14 条（含 1 条失败记录）');
    ok(!items.some((i) => /\.隐藏|Thumbs|DS_Store/.test(i.fileName)), '隐藏文件与系统文件未进入索引');
    ok(items.every((i) => !('abspath' in i)), '列表接口不泄漏绝对路径');
    const byName = Object.fromEntries(items.map((i) => [i.fileName, i]));
    globalThis.byName = byName;

    section('3. 元数据解析（核心）');
    const mp3 = byName['测试歌曲.mp3'];
    ok(mp3.kind === 'audio' && Math.abs(mp3.duration - 4.05) < 0.3, 'MP3 时长 ≈ 4.05s');
    ok(mp3.audioCodec === 'MPEG-1 Layer III' && mp3.sampleRate === 44100 && mp3.channels === 2, 'MP3 编码/采样率/声道正确');
    ok(mp3.title === '测试歌曲 (中文标题)' && mp3.artist === '测试歌手' && mp3.album === '测试专辑', 'ID3v2.4 中文标题/歌手/专辑正确');
    ok(mp3.year === 2024 && mp3.genre === '流行 Pop' && mp3.track === '3/10' && mp3.comment === '这是一段中文注释 comment', '年份/流派/曲目号/注释正确');
    ok(mp3.hasCover === true && mp3.coverUrl, 'MP3 内嵌封面已提取');
    ok(mp3.hasEmbeddedLyrics === true && mp3.hasLrc === true, 'MP3 内嵌歌词(LYRICS)与外挂 LRC 均被识别');
    const mp3Detail = await api(`/api/media/${mp3.id}`);
    ok(mp3Detail.json.item.abspath.endsWith('测试歌曲.mp3'), '详情含完整路径供展示');
    ok((mp3Detail.json.item.lyrics || {}).lines.length === 5, '外挂 LRC 解析出 5 行带时间轴歌词');
    const lyr = await api(`/api/lyrics/${mp3.id}`);
    ok(lyr.json.source === 'lrc' && lyr.json.lines[0].time === 0.3, '歌词接口返回外挂 LRC 同步数据');

    const wav = byName['纯音乐.wav'];
    ok(wav.kind === 'audio' && Math.abs(wav.duration - 3) < 0.05 && wav.audioCodec === 'PCM' && wav.bitrate === 1411200, 'WAV PCM 时长/码率正确');
    ok(wav.title === '纯音乐 · WAV 测试' && wav.artist === '测试演奏者' && wav.sampleRate === 44100 && wav.channels === 2 && wav.bitsPerSample === 16, 'WAV RIFF INFO 中文标签与参数正确');

    const flac = byName['无损.flac'];
    ok(flac.kind === 'audio' && Math.abs(flac.duration - 3) < 0.05 && flac.audioCodec === 'FLAC' && flac.sampleRate === 48000 && flac.channels === 1 && flac.bitsPerSample === 16, 'FLAC STREAMINFO 正确');
    ok(flac.title === '无损 FLAC 测试' && flac.artist === '测试乐团' && flac.year === 2022 && flac.track === '7' && flac.hasCover === true, 'FLAC Vorbis Comment + PICTURE 正确');

    const ogg = byName['氛围 Opus.ogg'];
    ok(ogg.kind === 'audio' && ogg.audioCodec === 'Opus' && ogg.sampleRate === 48000 && ogg.channels === 2 && Math.abs(ogg.duration - 3) < 0.1, 'OGG/Opus 参数正确');
    ok(ogg.title === '氛围 Opus 测试' && ogg.artist === '测试电子' && ogg.year === 2025, 'OpusTags (Vorbis Comment) 正确');

    const m4a = byName['循环.m4a'];
    ok(m4a.kind === 'audio' && m4a.audioCodec === 'mp4a' && m4a.sampleRate === 44100 && m4a.channels === 2 && Math.abs(m4a.duration - 3) < 0.05, 'M4A/AAC 参数正确');
    ok(m4a.title === '循环 M4A 测试' && m4a.artist === '测试流行' && m4a.album === 'Apple 合集' && m4a.year === 2021 && m4a.track === '2' && m4a.hasCover === true, 'MP4 atoms(ilst) 标签与封面正确');

    const mp4 = byName['H264 多音轨.mp4'];
    ok(mp4.kind === 'video' && mp4.videoCodec === 'avc1' && mp4.width === 640 && mp4.height === 360 && Math.abs(mp4.fps - 25) < 0.01, 'MP4 H.264 视频参数 640x360@25fps');
    ok(mp4.audioCodec === 'mp4a' && mp4.sampleRate === 44100 && mp4.channels === 2 && Math.abs(mp4.duration - 6) < 0.05, 'MP4 首条 AAC 音轨参数正确');
    ok(mp4.title === '多音轨测试视频' && mp4.artist === '测试导演' && mp4.year === 2024 && mp4.comment === 'MP4 atoms 与多音轨测试', 'MP4 容器标签正确');
    ok(mp4.nrTracks === 4 && mp4.nrSubtitles === 3, 'MP4 共 4 条轨道，字幕 3 条（1 内嵌 + 2 外挂）');
    const mp4Detail = await api(`/api/media/${mp4.id}`);
    const tracks = mp4Detail.json.item.tracks;
    ok(tracks.filter((t) => t.type === 'audio').length === 2, '两条音频轨');
    ok(tracks[1].language === 'chi' && tracks[2].language === 'eng' && tracks[2].channels === 1 && tracks[2].sampleRate === 48000, '音轨语言(chi/eng)/声道/采样率正确');
    ok(tracks[1].default === true && tracks[2].default === false, '默认音轨标记正确');
    ok(tracks[3].type === 'subtitle' && tracks[3].language === 'chi', '内嵌文本字幕轨(chi)被识别');
    ok(mp4Detail.json.item.sidecarSubtitles.map((s) => s.ext).sort().join(',') === 'ass,srt', '同名外挂 srt 与 ass 被识别');

    const mkv = byName['动画 MKV.mkv'];
    const mkvDetail = await api(`/api/media/${mkv.id}`);
    const mkTracks = mkvDetail.json.item.tracks;
    ok(mkv.kind === 'video' && mkv.videoCodec === 'AVC (H.264)' && mkv.width === 480 && mkv.height === 270, 'MKV H.264 参数正确');
    ok(mkTracks.filter((t) => t.type === 'audio').length === 2 && mkTracks.find((t) => t.language === 'jpn' && t.codec === 'AAC'), 'MKV 多音轨（Opus chi / AAC jpn）');
    ok(mkv.subtitles[0] && mkv.subtitles[0].codec === 'S_TEXT/UTF8' && mkv.subtitles[0].language === 'chi', 'MKV 内嵌 SRT 字幕轨(chi)');
    ok(mkv.title === '动画 MKV 测试' && mkv.artist === '测试动画工坊' && mkv.year === 2024, 'MKV Tags 标签正确');

    const webm = byName['VP9 WebM.webm'];
    ok(webm.kind === 'video' && webm.videoCodec === 'VP9' && webm.width === 480 && webm.height === 270 && webm.audioCodec === 'Opus' && webm.title === 'VP9 WebM 测试', 'WebM VP9 + Opus 与标签');
    const avi = byName['AVI 视频.avi'];
    ok(avi.kind === 'video' && avi.videoCodec === 'MPEG-4' && avi.width === 320 && avi.height === 240 && avi.audioCodec === 'MP3' && avi.title === 'AVI 测试视频', 'AVI 参数与标签');
    const flv = byName['FLV 视频.flv'];
    ok(flv.kind === 'video' && flv.videoCodec === 'Sorenson H.263' && flv.audioCodec === 'MP3' && flv.width === 320 && Math.abs(flv.duration - 3.02) < 0.1, 'FLV 参数');
    const wmv = byName['WMV 视频.wmv'];
    ok(wmv.kind === 'video' && wmv.videoCodec === 'WMV8' && wmv.audioCodec === 'WMA v2' && wmv.width === 320 && wmv.height === 240 && Math.abs(wmv.duration - 3.05) < 0.1 && wmv.title === 'WMV 测试视频', 'WMV/WMA (ASF) 参数与标签');
    const ts = byName['MPEGTS.ts'];
    ok(ts.kind === 'video' && ts.videoCodec === 'AVC (H.264)' && ts.audioCodec === 'AAC (ADTS)' && ts.sampleRate === 44100 && Math.abs(ts.duration - 2.96) < 0.1, 'MPEG-TS H.264/AAC 与时长');
    const mov = byName['MOV 视频.mov'];
    ok(mov.kind === 'video' && mov.videoCodec === 'avc1' && mov.width === 320 && Math.abs(mov.duration - 3) < 0.05, 'MOV 参数');
    const bad = byName['损坏的视频.mp4'];
    ok(bad.status === 'error' && /未找到有效的音视频轨道/.test(bad.error || ''), '损坏文件记录为 error 并带错误原因');
    ok(items.filter((i) => i.status === 'ok').every((i) => i.probeEngine === 'builtin'), '缺少 ffprobe 时使用内置解析器并标记降级');
    const firmware = items.find((i) => i.status === 'ok' && i.fileName === '测试歌曲.mp3');
    ok(firmware.warnings.some((w) => /部分字段缺失/.test(w)), '降级解析结果带“部分字段缺失”警告');

    section('4. 筛选 / 排序 / 收藏 / 进度 / 历史');
    const q1 = await api('/api/media?q=' + encodeURIComponent('测试歌手'));
    ok(q1.json.items.length === 1 && q1.json.items[0].fileName === '测试歌曲.mp3', '关键词搜索命中歌手');
    const q2 = await api('/api/media?kind=video&widthMin=600&widthMax=700&durationMin=0.08&durationMax=0.12');
    ok(q2.json.items.length === 1 && q2.json.items[0].fileName === 'H264 多音轨.mp4', '视频 + 分辨率区间 + 时长区间(分钟) 筛选');
    const q3 = await api('/api/media?genre=' + encodeURIComponent('古典') + '');
    ok(q3.json.items.length === 0, '不存在的流派返回空');
    const q4 = await api('/api/media?genre=classical');
    ok(q4.json.items.length === 1 && q4.json.items[0].fileName === '无损.flac', '流派筛选不区分大小写');
    const sorted = await api('/api/media?sort=duration&dir=desc&limit=500');
    const durs = sorted.json.items.filter((i) => i.duration != null).map((i) => i.duration);
    ok(durs.every((d, i) => i === 0 || durs[i - 1] >= d), '按时长降序排序');
    const sorted2 = await api('/api/media?sort=size&dir=asc&limit=500');
    const sizes = sorted2.json.items.map((i) => i.size);
    ok(sizes.every((s, i) => i === 0 || sizes[i - 1] <= s), '按大小升序排序');
    const addedSort = await api('/api/media?sort=addedAt&dir=desc&limit=500');
    ok(addedSort.json.items.length === 14, '按添加时间排序可用');

    const fav = await api(`/api/media/${mp3.id}/favorite`, { method: 'POST', body: { favorite: true } });
    ok(fav.json.favorite === true, '收藏成功');
    const favList = await api('/api/media?favorite=1');
    ok(favList.json.items.length === 1 && favList.json.items[0].id === mp3.id, '收藏筛选仅返回收藏项');

    const p1 = await api(`/api/media/${mp3.id}/progress`, { method: 'POST', body: { position: 1.5, duration: 4.05 } });
    ok(p1.json.position === 1.5 && p1.json.finished === false, '短音频中途暂停位置被保存');
    const pEnd = await api(`/api/media/${mp3.id}/progress`, { method: 'POST', body: { position: 4.0, duration: 4.05 } });
    ok(pEnd.json.finished === true && pEnd.json.position === 0, '播放到末尾 (>98%) 后进度清零');
    await api(`/api/media/${mp3.id}/progress`, { method: 'POST', body: { position: 1.5, duration: 4.05 } });
    await api(`/api/media/${mp3.id}/played`, { method: 'POST', body: { position: 1.5 } });
    const hist = await api('/api/history');
    ok(hist.json.items.length === 1 && hist.json.items[0].item.id === mp3.id && hist.json.items[0].item.title === '测试歌曲 (中文标题)', '播放历史记录可查询');
    ok(!('abspath' in hist.json.items[0]) && !('abspath' in hist.json.items[0].item), '历史接口不泄漏绝对路径');

    section('5. 流式播放与字幕');
    const detail = await api(`/api/media/${mp3.id}`);
    const url = detail.json.item.url;
    ok(/^\/api\/stream\/[\w-]+$/.test(url), '播放地址使用不透明 token，不暴露路径');
    const r1 = await api(url, { raw: true, headers: { Range: 'bytes=0-99' } });
    ok(r1.status === 206 && r1.headers.get('content-range') === 'bytes 0-99/150935' && r1.buffer.length === 100, 'Range 请求返回 206 与精确字节范围');
    const r2 = await api(url, { raw: true });
    ok(r2.status === 200 && Number(r2.headers.get('content-length')) === 150935 && r2.headers.get('accept-ranges') === 'bytes', '完整请求 200 且声明 Accept-Ranges');
    const r3 = await api(url, { raw: true, headers: { Range: 'bytes=999999999-' } });
    ok(r3.status === 416, '越界 Range 返回 416');
    const cover = await api(detail.json.item.coverUrl, { raw: true });
    ok(cover.status === 200 && cover.headers.get('content-type') === 'image/png' && cover.buffer.length === 85043, '内嵌封面图片接口正常');
    // 嵌入式歌词（去掉 lrc 外挂：直接调用内嵌解析分支）
    const wavNo = byName['柔软'] || null;
    const token = mp4Detail.json.item.ref.token;
    const srt = await api(`/api/subtitle/${token}?kind=sidecar&name=${encodeURIComponent('H264 多音轨.srt')}`, { raw: true });
    const srtText = srt.buffer.toString('utf8');
    ok(srt.status === 200 && /^text\/vtt/.test(srt.headers.get('content-type') || '') && srtText.startsWith('WEBVTT') && srtText.includes('00:00:00.400 --> 00:00:02.000') && srtText.includes('欢迎使用 MediaScope 本地播放器'), '外挂 SRT 转为标准 WebVTT（逗号→点、含中文）');
    const ass = await api(`/api/subtitle/${token}?kind=sidecar&name=${encodeURIComponent('H264 多音轨.ass')}`, { raw: true });
    const assText = ass.buffer.toString('utf8');
    ok(ass.status === 200 && assText.startsWith('WEBVTT') && assText.includes('ASS 外挂字幕：统一转换为 WebVTT') && !assText.includes('{\\fad'), '外挂 ASS 转为 WebVTT 并去除样式标签');
    const vtt = await api(`/api/subtitle/${token}?kind=sidecar&name=${encodeURIComponent('H264 多音轨.vtt')}`, { raw: true });
    ok(vtt.status === 404 || vtt.status === 400, '不存在的字幕文件返回错误');
    const emb = await api(`/api/subtitle/${token}?kind=embedded&stream=0`, { raw: true });
    const embText = emb.buffer.toString('utf8');
    if (health.json.ffmpeg.ffmpeg) {
      ok(emb.status === 200 && embText.startsWith('WEBVTT') && embText.includes('欢迎使用 MediaScope'), 'ffmpeg 提取 MP4 内嵌字幕并转 WebVTT');
      const mkEmb = await api(`/api/subtitle/${mkvDetail.json.item.ref.token}?kind=embedded&stream=0`, { raw: true });
      ok(mkEmb.status === 200 && mkEmb.buffer.toString('utf8').includes('WEBVTT'), 'ffmpeg 提取 MKV 内嵌字幕');
      const alt = await api(`/api/audio-track/${token}?track=1`, { raw: true });
      const altText = alt.buffer.subarray(0, 64).toString('latin1');
      ok(alt.status === 200 && alt.headers.get('content-type') === 'audio/mp4' && alt.buffer.length > 5000 && alt.buffer.subarray(4, 8).toString('latin1') === 'ftyp', `第二音轨转码为 AAC/fMP4 流（${alt.buffer.length} 字节）`);
      ok(altText.includes('moof') || alt.buffer.includes(Buffer.from('moof')), '备用音轨输出为 fragmented MP4（含 moof 分片）');
    } else {
      let embErr = {};
      try {
        embErr = JSON.parse(emb.buffer.toString('utf8'));
      } catch {
        embErr = {};
      }
      ok(emb.status === 503 && embErr.error && /ffmpeg/.test(embErr.error.message), '缺少 ffmpeg 时内嵌字幕返回清晰提示');
      const alt = await api(`/api/audio-track/${token}?track=1`);
      ok(alt.status === 503 && alt.json.error.code === 'NO_FFMPEG', '缺少 ffmpeg 时音轨切换返回清晰提示');
    }

    section('6. 路径安全');
    const t1 = await api(`/api/subtitle/${token}?kind=sidecar&name=${encodeURIComponent('../../../package.json')}`);
    ok(t1.status === 400 || t1.status === 403, '字幕参数目录穿越被拒绝');
    const t2 = await api('/api/stream/' + encodeURIComponent('../../../package.json'));
    ok(t2.status === 403 || t2.status === 404, '非法 stream token 被拒绝');
    const t3 = await api('/api/output?path=' + encodeURIComponent(path.join(ROOT, 'package.json')));
    ok(t3.status === 403, '产物预览接口拒绝任意路径');
    const t4 = await api('/api/stream/..%2F..%2Fpackage.json');
    ok(t4.status === 403 || t4.status === 404, '编码后的穿越路径被拒绝');
    // fetch 会忽略 Host 头，这里用底层 http.request 模拟恶意 Host
    const t5status = await new Promise((resolve, reject) => {
      const req = require('node:http').request({ host: '127.0.0.1', port: PORT, path: '/api/health', method: 'GET', headers: { Host: 'evil.example.com' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.end();
    });
    ok(t5status === 403, '非回环 Host 头被拒绝（防 DNS rebinding）');
    const admin = await api('/api/roots', { method: 'DELETE', headers: {}, body: undefined });
    ok(admin.status === 404 || admin.status === 400 || admin.status === 405, 'DELETE /api/roots 无 id 不执行任何操作');

    section('7. 处理任务（提取音轨 / 裁剪 / 缩略图 / 波形图）');
    if (health.json.ffmpeg.ffmpeg) {
      const srcAudio = path.join(TMP, 'media', '中文 测试', '测试歌曲.mp3');
      const srcSize = fs.statSync(srcAudio).size;
      const outDir = OUT_DIR;
      // 7.1 提取 MP3
      const ex1 = await api('/api/jobs/extract-audio', { method: 'POST', body: { id: mp3.id, format: 'mp3', bitrate: 192, outputDir: outDir } });
      ok(ex1.status === 200 && ex1.json.job.id, '提交提取 MP3 任务');
      const j1 = await waitJob(ex1.json.job.id);
      ok(j1.status === 'done' && j1.progress === 100 && j1.output && fs.existsSync(j1.output.path), `提取 MP3 完成：${j1.output && j1.output.name}`);
      ok(/ - 音轨( \(\d+\))?\.mp3$/.test(j1.output.name), '输出文件名带「 - 音轨」后缀');
      ok(fs.statSync(srcAudio).size === srcSize && fs.existsSync(srcAudio), '源文件未被修改');
      // 用内置解析器重新解析输出文件，确认它是带有效帧的 MP3（能被播放器解码）
      const parsedMp3Out = await parseByScript(j1.output.path);
      ok(parsedMp3Out.kind === 'audio' && /MPEG-1 Layer III/.test(parsedMp3Out.audio.codec) && parsedMp3Out.audio.sampleRate === 44100 && Math.abs(parsedMp3Out.duration - 4.05) < 0.35, `输出 MP3 可重新解析：${parsedMp3Out.audio.codec} @${parsedMp3Out.audio.sampleRate}Hz 时长≈${parsedMp3Out.duration.toFixed(2)}s`);
      ok(parsedMp3Out.bitrate > 180000 && parsedMp3Out.bitrate < 205000, `输出 MP3 码率约为 192kbps（实测 ${Math.round(parsedMp3Out.bitrate / 1000)}kbps）`);
      // 7.2 提取 WAV / FLAC / M4A
      for (const [format, ext] of [['wav', '.wav'], ['flac', '.flac'], ['aac', '.m4a']]) {
        const r = await api('/api/jobs/extract-audio', { method: 'POST', body: { id: mp3.id, format, bitrate: format === 'aac' ? 128 : null, outputDir: outDir } });
        const j = await waitJob(r.json.job.id);
        ok(j.status === 'done' && j.output.path.endsWith(ext) && fs.statSync(j.output.path).size > 1000, `提取 ${format.toUpperCase()} 完成（${j.output && j.output.size} 字节）`);
        const p = await parseByScript(j.output.path);
        ok(p.tracks.length >= 1 && p.duration > 3.5 && p.audio && p.audio.sampleRate === 44100, `提取的 ${format.toUpperCase()} 可重新解析（音频编码 ${p.audio && p.audio.codec}，时长≈${p.duration && p.duration.toFixed(2)}s）`);
      }
      // 7.3 多音轨提取第二条
      const ex2 = await api('/api/jobs/extract-audio', { method: 'POST', body: { id: mp4.id, format: 'wav', audioIndex: 1, outputDir: outDir } });
      const j2 = await waitJob(ex2.json.job.id);
      ok(j2.status === 'done' && j2.output.path.endsWith('.wav'), '按 audioIndex=1 提取 MP4 第二音轨为 WAV');
      const outWav = fs.readFileSync(j2.output.path);
      if (outWav.length > 44) ok(outWav.readUInt32LE(24) === 48000 && outWav.readUInt16LE(22) === 1, '第二音轨 WAV 头为 48000Hz 单声道（与解析结果一致）');
      // 7.4 缓存复用：再次扫描应 all reused
      const again = await api('/api/scan', { method: 'POST', body: { rootId } });
      const scan2 = await waitScan(again.json.scanId);
      ok(scan2.result.parsed === 0 && scan2.result.reused === 13, '未变化文件再次扫描全部复用缓存（增量更新）');
      // 7.5 裁剪（复制流 + 重新编码）
      const trim1 = await api('/api/jobs/trim', { method: 'POST', body: { id: mp4.id, start: 1, end: 4, reencode: false, outputDir: outDir } });
      const jt1 = await waitJob(trim1.json.job.id);
      ok(jt1.status === 'done' && jt1.output.path.endsWith('.mp4') && fs.existsSync(jt1.output.path), `复制流裁剪 MP4 完成：${jt1.output && jt1.output.name}`);
      ok(fs.statSync(jt1.output.path).size > 10000, '裁剪输出非空');
      const parsedTrim1 = await parseByScript(jt1.output.path);
      ok(parsedTrim1.kind === 'video' && parsedTrim1.video && parsedTrim1.audio && parsedTrim1.video.width === 640 && parsedTrim1.video.height === 360 && parsedTrim1.duration > 2 && parsedTrim1.duration < 4.8, `复制流裁剪输出可解析：${parsedTrim1.video && parsedTrim1.video.codec}/${parsedTrim1.audio && parsedTrim1.audio.codec} ${parsedTrim1.video && parsedTrim1.video.width}x${parsedTrim1.video && parsedTrim1.video.height} 时长≈${parsedTrim1.duration && parsedTrim1.duration.toFixed(2)}s`);
      const trim2 = await api('/api/jobs/trim', { method: 'POST', body: { id: mp4.id, start: 1.5, end: 3.5, reencode: true, outputDir: outDir } });
      const jt2 = await waitJob(trim2.json.job.id);
      ok(jt2.status === 'done' && jt2.output.path.endsWith('.mp4'), `重新编码裁剪完成：${jt2.output && jt2.output.name}`);
      const parsedTrim2 = await parseByScript(jt2.output.path);
      ok(parsedTrim2.kind === 'video' && parsedTrim2.audio && Math.abs(parsedTrim2.duration - 2) < 0.35, `重新编码裁剪输出时长≈2.0s（实测 ${parsedTrim2.duration && parsedTrim2.duration.toFixed(3)}s），含视频与音频轨`);
      const trim3 = await api('/api/jobs/trim', { method: 'POST', body: { id: wav.id, start: 0.5, end: 2, reencode: false, outputDir: outDir } });
      const jt3 = await waitJob(trim3.json.job.id);
      ok(jt3.status === 'done' && jt3.output.path.endsWith('.wav'), `音频复制流裁剪保持 WAV 容器：${jt3.output && jt3.output.name}`);
      const parsedTrim3 = await parseByScript(jt3.output.path);
      ok(parsedTrim3.kind === 'audio' && parsedTrim3.audio && parsedTrim3.audio.codec === 'PCM' && Math.abs(parsedTrim3.duration - 1.5) < 0.1, `音频复制流裁剪输出可解析：${parsedTrim3.audio && parsedTrim3.audio.codec} 时长≈${parsedTrim3.duration && parsedTrim3.duration.toFixed(2)}s`);
      const trim4 = await api('/api/jobs/trim', { method: 'POST', body: { id: wav.id, start: 0.5, end: 1.5, reencode: true, outputDir: outDir } });
      const jt4 = await waitJob(trim4.json.job.id);
      ok(jt4.status === 'done' && jt4.output.path.endsWith('.m4a'), `音频重新编码裁剪输出 M4A：${jt4.output && jt4.output.name}`);
      const parsedTrim4 = await parseByScript(jt4.output.path);
      ok(parsedTrim4.kind === 'audio' && parsedTrim4.audio && parsedTrim4.audio.codec === 'mp4a' && Math.abs(parsedTrim4.duration - 1.0) < 0.2, `音频重新编码输出可解析：${parsedTrim4.audio && parsedTrim4.audio.codec} 时长≈${parsedTrim4.duration && parsedTrim4.duration.toFixed(2)}s`);
      const trim5 = await api('/api/jobs/trim', { method: 'POST', body: { id: mkv.id, start: 1, end: 3, reencode: false, outputDir: outDir } });
      const jt5 = await waitJob(trim5.json.job.id);
      ok(jt5.status === 'done' && jt5.output.path.endsWith('.mkv'), `MKV 源复制流裁剪输出 MKV：${jt5.output && jt5.output.name}`);
      const parsedTrim5 = await parseByScript(jt5.output.path);
      ok(parsedTrim5.kind === 'video' && parsedTrim5.video && parsedTrim5.audio, 'MKV 复制流裁剪输出含视频与音频轨');
      // 7.6 源文件未被覆盖
      ok(fs.existsSync(path.join(TMP, 'media', '视频 测试', 'H264 多音轨.mp4')), '裁剪后源视频依然存在');
      // 7.7 缩略图 & 波形图
      const th = await api('/api/jobs/thumbnail', { method: 'POST', body: { id: mp4.id, at: 2 } });
      const jth = await waitJob(th.json.job.id);
      ok(jth.status === 'done' && jth.output.path.endsWith('.jpg') && jth.output.size > 500, `生成缩略图完成（${jth.output && jth.output.size} 字节）`);
      const jpg = fs.readFileSync(jth.output.path);
      ok(jpg[0] === 0xff && jpg[1] === 0xd8 && jpg[jpg.length - 2] === 0xff && jpg[jpg.length - 1] === 0xd9, '缩略图是合法的 JPEG（SOI/EOI 标记）');
      const wf = await api('/api/jobs/waveform', { method: 'POST', body: { id: mp3.id, width: 800, height: 160 } });
      const jwf = await waitJob(wf.json.job.id);
      ok(jwf.status === 'done' && jwf.output.path.endsWith('.png') && jwf.output.size > 500, `生成波形图完成（${jwf.output && jwf.output.size} 字节）`);
      const png = fs.readFileSync(jwf.output.path);
      ok(png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && png.readUInt32BE(16) === 800 && png.readUInt32BE(20) === 160, '波形图是合法 PNG 且尺寸为 800×160');
      const prev = await api('/api/output?path=' + encodeURIComponent(jth.output.path), { raw: true });
      ok(prev.status === 200 && /image\/jpeg/.test(prev.headers.get('content-type') || ''), '缩略图预览接口返回 image/jpeg');
      // 7.8 校验与错误处理
      const badFormat = await api('/api/jobs/extract-audio', { method: 'POST', body: { id: mp3.id, format: 'exe', outputDir: outDir } });
      ok(badFormat.status === 400, '不支持的音频格式被拒绝');
      const noDir = await api('/api/jobs/extract-audio', { method: 'POST', body: { id: mp3.id, format: 'mp3', outputDir: path.join(TMP, 'not-exist-dir') } });
      ok(noDir.status === 400 && noDir.json.error.code === 'OUTPUT_MISSING', '不存在的输出目录被拒绝');
      const fileAsDir = await api('/api/jobs/extract-audio', { method: 'POST', body: { id: mp3.id, format: 'mp3', outputDir: path.join(ROOT, 'package.json') } });
      ok(fileAsDir.status === 400 && fileAsDir.json.error.code === 'OUTPUT_NOT_DIR', '输出路径为文件时被拒绝');
      const badRange = await api('/api/jobs/trim', { method: 'POST', body: { id: mp4.id, start: 4, end: 2, outputDir: outDir } });
      ok(badRange.status === 400 && badRange.json.error.code === 'BAD_RANGE', '起止时间非法被拒绝');
      const outRange = await api('/api/jobs/trim', { method: 'POST', body: { id: mp4.id, start: 99, end: 100, outputDir: outDir } });
      ok(outRange.status === 400, '开始时间超出时长被拒绝');
      const badId = await api('/api/jobs/thumbnail', { method: 'POST', body: { id: 999999, at: 1 } });
      ok(badId.status === 404, '不存在的媒体返回 404');
      // 7.9 输出目录等于源目录时也不覆盖源文件
      const srcDir = path.join(TMP, 'media', '视频 测试');
      const before = new Set(fs.readdirSync(srcDir));
      const same = await api('/api/jobs/trim', { method: 'POST', body: { id: mp4.id, start: 0, end: 2, reencode: false, outputDir: srcDir } });
      const jsame = await waitJob(same.json.job.id);
      ok(jsame.status === 'done' && !before.has(path.basename(jsame.output.path)) && fs.existsSync(path.join(srcDir, 'H264 多音轨.mp4')), '输出到源目录时生成新文件名，不覆盖源文件');
      const same2 = await api('/api/jobs/trim', { method: 'POST', body: { id: mp4.id, start: 0, end: 2, reencode: false, outputDir: srcDir } });
      const jsame2 = await waitJob(same2.json.job.id);
      ok(jsame2.status === 'done' && jsame2.output.path !== jsame.output.path && / \(\d+\)\.mp4$/.test(jsame2.output.path), '重名输出自动追加序号');
      // 清理写入源目录的测试产物，避免影响后续扫描计数
      for (const f of fs.readdirSync(srcDir)) if (!before.has(f)) fs.rmSync(path.join(srcDir, f), { force: true });
      const jobs = await api('/api/jobs');
      ok(jobs.json.jobs.length >= 10, `任务列表返回 ${jobs.json.jobs.length} 条记录`);
    } else {
      process.stdout.write('  未找到 ffmpeg：仅验证缺失时的清晰提示\n');
      const r = await api('/api/jobs/extract-audio', { method: 'POST', body: { id: mp3.id, format: 'mp3', outputDir: OUT_DIR } });
      ok(r.status === 503 && r.json.error.code === 'NO_FFMPEG' && /ffmpeg/.test(r.json.error.message), '缺少 ffmpeg 时返回 503 NO_FFMPEG 与清晰提示');
      const r2 = await api('/api/jobs/trim', { method: 'POST', body: { id: mp4.id, start: 0, end: 1, outputDir: OUT_DIR } });
      ok(r2.status === 503 && r2.json.error.code === 'NO_FFMPEG', '缺少 ffmpeg 时裁剪返回 503');
    }

    section('8. 增量索引：修改 / 删除 / 新增');
    const wavPath = path.join(TMP, 'media', '中文 测试', '纯音乐.wav');
    const now = new Date();
    fs.utimesSync(wavPath, now, new Date(now.getTime() + 5000));
    const scan3r = await api('/api/scan', { method: 'POST', body: { rootId } });
    const scan3 = await waitScan(scan3r.json.scanId);
    ok(scan3.result.parsed === 1 && scan3.result.reused === 12, `修改文件被识别并仅重新解析 1 个（parsed=${scan3.result.parsed}, reused=${scan3.result.reused}）`);
    fs.copyFileSync(path.join(TMP, 'media', '中文 测试', '氛围 Opus.ogg'), path.join(TMP, 'media', '新增 音频.ogg'));
    fs.rmSync(path.join(TMP, 'media', '中文 测试', '氛围 Opus.ogg'));
    const scan4r = await api('/api/scan', { method: 'POST', body: { rootId } });
    const scan4 = await waitScan(scan4r.json.scanId);
    ok(scan4.result.parsed === 1 && scan4.result.removed === 1, `新增与删除同时被识别（parsed=${scan4.result.parsed}, removed=${scan4.result.removed}）`);
    const listAfter = await api('/api/media?limit=500');
    ok(listAfter.json.items.some((i) => i.fileName === '新增 音频.ogg') && !listAfter.json.items.some((i) => i.fileName === '氛围 Opus.ogg'), '索引内容与磁盘一致');
    const mp3After = listAfter.json.items.find((i) => i.id === mp3.id);
    ok(mp3After.favorite === true && Math.abs(mp3After.position - 1.5) < 0.01, '重扫后收藏与播放进度被保留');
    let showed = false;
    for (let i = 0; i < 50; i += 1) {
      const jobsNow = (await api('/api/jobs')).json.jobs;
      if (jobsNow.length) await api(`/api/jobs/${jobsNow[0].id}`);
      const h = await api('/api/health');
      if (h.status === 200) {
        showed = true;
        break;
      }
      await sleep(100);
    }
    ok(showed, '处理错误后服务继续运行');

    section('9. 导出 JSON / CSV 与界面字段一致');
    const expJ = await api('/api/export', { method: 'POST', body: { format: 'json', scope: 'all', filters: {} } });
    ok(expJ.status === 200 && expJ.json.count === listAfter.json.total, `整库导出 JSON：${expJ.json.count} 条`);
    const parsedJson = JSON.parse(expJ.json.content);
    ok(parsedJson.items.length === expJ.json.count && parsedJson.items.some((i) => i.title === '多音轨测试视频' && i.width === 640 && i.height === 360 && i.duration === 6), 'JSON 内容包含与详情一致的解析字段');
    const oneJ = await api('/api/export', { method: 'POST', body: { format: 'json', scope: 'current', ids: [mp4.id] } });
    const oneJson = JSON.parse(oneJ.json.content);
    ok(oneJson.count === 1 && oneJson.items[0].id === mp4.id && oneJson.items[0].tracks.length === 4 && oneJson.items[0].tracks[2].language === 'eng', '单文件 JSON 导出含完整轨道信息');
    const mp4ListItem = listAfter.json.items.find((i) => i.id === mp4.id);
    for (const key of ['title', 'artist', 'album', 'year', 'genre', 'duration', 'width', 'height', 'fps', 'videoCodec', 'audioCodec', 'sampleRate', 'channels', 'container', 'nrTracks']) {
      assert.deepStrictEqual(oneJson.items[0][key], mp4ListItem[key], `JSON.${key} 与列表/详情一致`);
    }
    ok(true, 'JSON 字段 title/artist/album/duration/分辨率/编码/采样率 与界面数据逐一一致');
    const expC = await api('/api/export', { method: 'POST', body: { format: 'csv', scope: 'all', filters: {} } });
    const csv = expC.json.content;
    ok(expC.status === 200 && csv.charCodeAt(0) === 0xfeff, 'CSV 以 UTF-8 BOM 开头');
    const lines = csv.split('\r\n').filter(Boolean);
    ok(lines[0].includes('标题') && lines[0].includes('分辨率') && lines[0].includes('采样率'), 'CSV 表头为中文列名');
    // 解析 CSV（简单 RFC4180 解析器）
    function parseCsv(text) {
      const rows = [];
      let row = [];
      let field = '';
      let inQ = false;
      for (let i = 1; i < text.length; i += 1) {
        const ch = text[i];
        if (inQ) {
          if (ch === '"') {
            if (text[i + 1] === '"') {
              field += '"';
              i += 1;
            } else inQ = false;
          } else field += ch;
        } else if (ch === '"') inQ = true;
        else if (ch === ',') {
          row.push(field);
          field = '';
        } else if (ch === '\r' && text[i + 1] === '\n') {
          row.push(field);
          rows.push(row);
          row = [];
          field = '';
          i += 1;
        } else field += ch;
      }
      return rows;
    }
    const csvRows = parseCsv(csv);
    ok(csvRows.length - 1 === expC.json.count, `CSV 数据行数 ${csvRows.length - 1} 与导出条数一致`);
    const head = csvRows[0];
    const mp4Row = csvRows.find((r) => r[head.indexOf('文件名')] === 'H264 多音轨.mp4');
    ok(Boolean(mp4Row), 'CSV 包含 MP4 记录');
    const col = (name) => mp4Row[head.indexOf(name)];
    ok(col('标题') === '多音轨测试视频' && col('分辨率') === '640×360' && col('视频编码') === 'avc1' && col('采样率(Hz)') === '44100' && col('声道数') === '2' && col('时长(秒)') === '6', 'CSV 字段值与界面/JSON 一致');
    const mp3Row = csvRows.find((r) => r[head.indexOf('文件名')] === '测试歌曲.mp3');
    ok(mp3Row[head.indexOf('标题')] === '测试歌曲 (中文标题)' && mp3Row[head.indexOf('收藏')] === '是' && mp3Row[head.indexOf('外挂LRC')] === '是' && mp3Row[head.indexOf('歌手/演员')] === '测试歌手', 'CSV 中文与布尔列正确');
    const emptyExp = await api('/api/export', { method: 'POST', body: { format: 'json', scope: 'all', filters: { q: '不存在的关键词xyz' } } });
    ok(emptyExp.status === 400 && emptyExp.json.error.code === 'EMPTY_EXPORT', '空结果导出给出明确提示');
    const badExp = await api('/api/export', { method: 'POST', body: { format: 'xml', scope: 'all' } });
    ok(badExp.status === 400, '不支持的导出格式被拒绝');
    // 导出写入用户指定目录
    const expFile = await api('/api/export', { method: 'POST', body: { format: 'json', scope: 'current', ids: [mp4.id], writeTo: OUT_DIR, filename: '测试导出' } });
    ok(expFile.status === 200 && expFile.json.writtenTo && fs.existsSync(expFile.json.writtenTo), `导出同时写入指定目录：${expFile.json.writtenTo && path.basename(expFile.json.writtenTo)}`);
    ok(JSON.parse(fs.readFileSync(expFile.json.writtenTo, 'utf8')).count === 1, '写入磁盘的导出文件内容正确');

    section('10. 移除目录');
    const del = await api(`/api/roots/${rootId}`, { method: 'DELETE' });
    ok(del.status === 200 && del.json.filesRemoved >= 13, '移除授权目录同时清理索引记录');
    const afterDel = await api('/api/media');
    ok(afterDel.json.total === 0, '移除后媒体库为空');
    ok(fs.existsSync(path.join(TMP, 'media', '视频 测试', 'H264 多音轨.mp4')), '移除目录不会删除磁盘文件');

    process.stdout.write(`\n全部通过：${passed} 项断言\n`);
  } finally {
    if (!exited) {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
    }
    await sleep(300);
  }
}

main().then(() => {
  if (process.env.MEDIASCOPE_KEEP_TMP !== '1') {
    try {
      fs.rmSync(TMP, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
  process.exit(0);
}).catch((err) => {
  process.stderr.write(`\n✗ 测试失败：${err && err.stack ? err.stack : err}\n`);
  try {
    const errFile = path.join(TMP, 'server.err.txt');
    if (fs.existsSync(errFile)) process.stderr.write(`\n--- server stderr ---\n${fs.readFileSync(errFile, 'utf8').slice(-3000)}\n`);
  } catch {
    /* ignore */
  }
  process.exit(1);
});
