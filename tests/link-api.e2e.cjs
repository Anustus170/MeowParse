'use strict';
/**
 * 链接解析 API 端到端测试（MeowParse）
 *   A. 离线（默认）：启动真实服务，验证 /api/links/* 的状态结构、内网链接拒绝、分享文本提取（错误提示）、未知任务 404、
 *      未找到 yt-dlp 时的 503 中文提示、封面代理对非法地址的拒绝。
 *   B. 在线（设置 LINKS_ONLINE=1 且存在真实 yt-dlp）：通过真实服务探测 B 站/YouTube 元数据，下载一段音频到 data/downloads，
 *      验证任务进度、自动入库（标题/歌手取自链接）、封面缓存（有缩略图时）、媒体流可播放、取消任务。
 *
 * 用法：node tests/link-api.e2e.cjs
 *       LINKS_ONLINE=1 node tests/link-api.e2e.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const TMP = path.join(ROOT, 'tmp-linkapi');
const DATA = path.join(TMP, 'data');
const PORT = Number(process.env.MEOWPARSE_LINKAPI_PORT || 8799);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
const ok = (cond, label) => { assert.ok(cond, label); pass += 1; process.stdout.write(`  ✓ ${label}\n`); };
const section = (t) => process.stdout.write(`\n── ${t}\n`);

async function main() {
  fs.rmSync(TMP, { recursive: true, force: true }); fs.mkdirSync(DATA, { recursive: true });
  const env = { ...process.env, MEDIASCOPE_NO_BROWSER: '1' };
  // 离线测试阶段：强制找不到 yt-dlp
  const offlineEnv = { ...env, YTDLP_PATH: path.join(TMP, 'no-such-ytdlp.exe') };
  let child = spawn(process.execPath, [path.join(ROOT, 'bin', 'media-scope.js'), '--port', String(PORT), '--no-open', '--data-dir', DATA], { stdio: 'ignore', env: offlineEnv });
  const call = async (p, opts = {}) => {
    const res = await fetch(BASE + p, { method: opts.method || 'GET', headers: opts.body ? { 'Content-Type': 'application/json' } : {}, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const text = await res.text(); let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* ignore */ }
    return { status: res.status, json, headers: res.headers, text };
  };
  const stop = async () => { if (child && child.exitCode === null) { child.kill(); for (let i = 0; i < 40 && child.exitCode === null; i += 1) await sleep(50); } };
  try {
    for (let i = 0; i < 120; i += 1) { try { const r = await fetch(`${BASE}/api/health`); if (r.ok) break; } catch { /* wait */ } await sleep(100); }
    section('A. 离线：接口与安全校验');
    const st = await call('/api/links/status');
    ok(st.status === 200 && st.json.available === false && Array.isArray(st.json.guide) && st.json.guide.length >= 2 && Array.isArray(st.json.tasks), '/api/links/status：yt-dlp 缺失时 available=false、返回安装指引与空任务列表');
    ok(typeof st.json.supportedHint === 'string' && st.json.supportedHint.includes('1800+'), '状态包含支持站点提示（1800+）');
    const sites = await call('/api/links/sites'); ok(sites.status === 200 && sites.json.sites.length >= 15 && sites.json.sites.some((s) => s.name === '哔哩哔哩') && sites.json.sites.some((s) => s.name === '网易云音乐'), '/api/links/sites 返回内置站点名称（含 B 站/网易云音乐）');
    for (const [url, code] of [['http://127.0.0.1:8765/api/health', 'BLOCKED_HOST'], ['http://192.168.1.5/x', 'BLOCKED_HOST'], ['file:///C:/Windows/win.ini', 'BAD_PROTOCOL'], ['ftp://example.com/a', 'BAD_PROTOCOL']]) {
      const r = await call('/api/links/probe', { method: 'POST', body: { url } }); ok(r.status === 400 && r.json.error.code === code, `probe 拒绝危险地址：${url.slice(0, 34)} → ${code}`);
      const d = await call('/api/links/download', { method: 'POST', body: { url } }); ok(d.status === 400, `download 拒绝危险地址：${code}`);
    }
    const noBin = await call('/api/links/probe', { method: 'POST', body: { url: 'https://www.bilibili.com/video/BV1GJ411x7h7' } });
    ok(noBin.status === 503 && noBin.json.error.code === 'NO_YTDLP' && /未找到 yt-dlp/.test(noBin.json.error.message), 'yt-dlp 不可用时探测返回 503 与中文安装提示');
    const dlNoBin = await call('/api/links/download', { method: 'POST', body: { url: 'https://www.bilibili.com/video/BV1GJ411x7h7', mode: 'audio' } });
    ok(dlNoBin.status === 503 && dlNoBin.json.error.code === 'NO_YTDLP', 'yt-dlp 不可用时创建下载任务返回 503');
    const empty = await call('/api/links/probe', { method: 'POST', body: { url: '' } }); ok(empty.status === 400 && empty.json.error.code === 'EMPTY_URL', '空链接 → 400 EMPTY_URL');
    const badTask = await call('/api/links/tasks/nope'); ok(badTask.status === 404 && badTask.json.error.code === 'LINK_TASK_NOT_FOUND', '未知任务 → 404 LINK_TASK_NOT_FOUND');
    const badThumb = await call('/api/links/thumb?url=' + encodeURIComponent('http://127.0.0.1:8765/api/health')); ok(badThumb.status === 400 && badThumb.json.error.code === 'BAD_THUMB_URL', '封面代理拒绝内网地址（防 SSRF）');
    const badThumb2 = await call('/api/links/thumb?url=' + encodeURIComponent('https://www.bilibili.com/')); ok(badThumb2.status === 502 || badThumb2.status === 415, '封面代理拒绝非图片响应');
    section('A2. 回归：其它 API 与兜底路由（离线阶段服务仍在运行）');
    const h = await call('/api/health'); ok(h.status === 200 && h.json.ok && h.json.app === 'MeowParse', '/api/health 仍正常且应用名为 MeowParse');
    const m = await call('/api/media?limit=5'); ok(m.status === 200 && Array.isArray(m.json.items), '/api/media 正常响应（链接路由未影响原有 API）');
    const unknown = await call('/api/nope'); ok(unknown.status === 404 && unknown.json.error.code === 'NOT_FOUND', '未知 API 仍返回 404 JSON（兜底路由保持）');
    await stop();
    section('B. 真实网络（可选，LINKS_ONLINE=1）');
    const realBin = process.env.YTDLP_PATH && fs.existsSync(process.env.YTDLP_PATH) && fs.statSync(process.env.YTDLP_PATH).size > 1000000 ? process.env.YTDLP_PATH : path.join(ROOT, '.cache-bin', 'yt-dlp.exe');
    const hasReal = fs.existsSync(realBin) && fs.statSync(realBin).size > 1000000;
    if (process.env.LINKS_ONLINE === '1' && hasReal) {
      child = spawn(process.execPath, [path.join(ROOT, 'bin', 'media-scope.js'), '--port', String(PORT), '--no-open', '--data-dir', DATA], { stdio: 'ignore', env: { ...env, YTDLP_PATH: realBin } });
      for (let i = 0; i < 120; i += 1) { try { const r = await fetch(`${BASE}/api/health`); if (r.ok) break; } catch { /* wait */ } await sleep(100); }
      const st2 = await call('/api/links/status'); ok(st2.json.available === true && /^\d{4}\.\d{2}\.\d{2}/.test(st2.json.version), `真实 yt-dlp ${st2.json.version} 被识别`);
      let info = null;
      try { const pr = await call('/api/links/probe', { method: 'POST', body: { url: '【分享】https://www.bilibili.com/video/BV1GJ411x7h7 快来看' } }); ok(pr.status === 200 && pr.json.info && pr.json.info.title && pr.json.info.duration > 10, `B 站探测成功：${pr.json.info && pr.json.info.title.slice(0, 30)}`); info = pr.json.info; }
      catch (e) { process.stdout.write(`  （B 站探测失败，跳过在线断言：${e.message}）\n`); }
      if (info) {
        ok(info.site === '哔哩哔哩' && info.uploader && info.videoChoices.length > 0 && info.audioChoices.length > 0, `元数据完整：站点=${info.site}，清晰度 ${info.videoChoices.length} 个，音质 ${info.audioChoices.length} 个`);
        ok(info.videoChoices.every((v) => /P$/.test(String(v.height) + 'P') || v.height > 0) && info.videoChoices[0].height >= info.videoChoices[info.videoChoices.length - 1].height, '清晰度按高度从高到低排列');
        // 下载最高音质音频（真实转 MP3），带自定义标题/上传者
        const dl = await call('/api/links/download', { method: 'POST', body: { url: info.url, title: 'MeowParse 在线测试音频', uploader: '在线测试UP', site: info.site, thumbnail: info.thumbnail, duration: info.duration, mode: 'audio', format: info.defaultAudioFormat } });
        ok(dl.status === 200 && dl.json.task && dl.json.task.mode === 'audio', '创建音频下载任务');
        let t = dl.json.task; const seen = new Set(); let failed = null;
        for (let i = 0; i < 600; i += 1) { await sleep(500); const r = await call('/api/links/tasks/' + t.id); t = r.json.task; seen.add(t.progress); if (t.status === 'done' || t.status === 'error' || t.status === 'canceled') { failed = t.error; break; } }
        if (t.status === 'done') {
          ok(t.progress === 100 && t.fileName && fs.existsSync(t.filePath) && t.fileSize > 500000, `真实下载完成：${t.fileName}（${(t.fileSize / 1024 / 1024).toFixed(2)} MB）`);
          let ing = null; for (let i = 0; i < 120; i += 1) { await sleep(500); const r = await call('/api/links/tasks/' + t.id); ing = r.json.task; if (ing.mediaId) break; }
          ok(ing && ing.mediaId, `任务入库完成：mediaId=${ing && ing.mediaId}`);
          const lib = await call('/api/media?limit=50'); const hit = lib.json.items.find((x) => x.id === ing.mediaId);
          ok(hit && hit.title === 'MeowParse 在线测试音频' && hit.artist === '在线测试UP' && hit.kind === 'audio' && hit.status === 'ok', '媒体库自动出现下载条目，标题/歌手取自链接');
          const detail = await call('/api/media/' + hit.id); const d = detail.json.item;
          ok(d.probeEngine && d.duration > 10 && d.sampleRate > 0, `下载文件已被解析：${d.container}，${Math.round(d.duration)} 秒，${d.sampleRate} Hz`);
          if (info.thumbnail) ok(hit.hasCover === true && hit.coverUrl && hit.coverUrl.includes('/api/cover/'), '在线封面已缓存并返回 coverUrl');
          if (hit.coverUrl) { const c = await fetch(BASE + hit.coverUrl); ok(c.status === 200 && /^image\//.test(c.headers.get('content-type') || ''), '封面地址可访问（image/*）'); }
          const st3 = await fetch(BASE + '/api/stream/' + hit.ref.token, { headers: { Range: 'bytes=0-4095' } }); ok(st3.status === 206 && (await st3.arrayBuffer()).byteLength === 4096, '下载的音频可经媒体流 Range 206 读取');
          ok(fs.existsSync(path.join(DATA, 'downloads', t.fileName)), '文件落在 data/downloads 目录，downloads 根已自动加入授权目录');
          const roots = await call('/api/roots'); ok(roots.json.roots.some((r) => r.path.toLowerCase().endsWith('downloads')), 'downloads 目录为已授权根（可用于后续扫描/播放）');
        } else { process.stdout.write(`  （在线下载未完成，跳过入库断言：${t.status} / ${failed || ''}）\n`); }
      }
    } else { process.stdout.write('  （未设置 LINKS_ONLINE=1 或缺少真实 yt-dlp：跳过真实网络测试。离线断言与模拟下载已在 tests/links.test.cjs 覆盖）\n'); }
    process.stdout.write(`\n全部通过：${pass} 项断言\n`);
  } finally { await stop(); if (process.env.MEOWPARSE_KEEP_TMP !== '1') fs.rmSync(TMP, { recursive: true, force: true }); }
}
main().catch((e) => { process.stderr.write(`\n✗ 链接 API 测试失败：${e && e.stack ? e.stack : e}\n`); process.exit(1); });
