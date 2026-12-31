'use strict';
/* 在 Node 中加载浏览器版 media-core.js（经典脚本，挂载 globalThis.MediaCore）并用 fs 提供字节数据源，
   对全部夹具逐一与 Node 版 parseByScript 对比。验证浏览器离线解析逻辑与 Node 完全一致。 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const coreSrc = fs.readFileSync(path.join(ROOT, 'src/web/js/media-core.js'), 'utf8');
const sandbox = { console, TextDecoder, TextEncoder, atob, btoa, Uint8Array, ArrayBuffer, DataView, BigInt, RangeError, Error, parseInt, Number, String, Math, Object, Array, JSON, Map, Set, WeakMap, Symbol, Promise, setTimeout, clearTimeout, Buffer };
sandbox.globalThis = sandbox;
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(coreSrc, sandbox, { filename: 'media-core.js' });
const MediaCore = sandbox.MediaCore || sandbox.globalThis.MediaCore;
if (!MediaCore) throw new Error('MediaCore 未挂载');

function fileSource(abs) {
  const st = fs.statSync(abs);
  return {
    name: path.basename(abs),
    size: st.size,
    async read(offset, length) {
      const len = Math.max(0, Math.min(length, st.size - offset));
      const buf = Buffer.alloc(len);
      if (len <= 0) return new Uint8Array(0);
      const fd = fs.openSync(abs, 'r');
      try {
        const n = fs.readSync(fd, buf, 0, len, offset);
        return new Uint8Array(buf.buffer, buf.byteOffset, n);
      } finally {
        fs.closeSync(fd);
      }
    },
  };
}

const { parseByScript: nodeParse } = require('../src/lib/probe-script.js');
const LIB = path.join(ROOT, 'fixtures/library');

function normalize(r) {
  const clone = JSON.parse(JSON.stringify(r));
  if (clone.cover && clone.cover.data) clone.cover = { mime: clone.cover.mime, bytes: clone.cover.data.length };
  clone.engine = 'same';
  return clone;
}

(async () => {
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(mp3|wav|flac|ogg|m4a|mp4|mkv|webm|avi|flv|wmv|ts|mov)$/i.test(e.name) && e.name !== '空文件.mp3') files.push(p);
    }
  })(LIB);
  let pass = 0;
  let fail = 0;
  for (const file of files.sort()) {
    const name = path.relative(LIB, file);
    let a;
    let b;
    let aErr = null;
    let bErr = null;
    try {
      a = await nodeParse(file);
    } catch (e) {
      aErr = e.message;
    }
    try {
      b = await MediaCore.parseByScript(fileSource(file));
    } catch (e) {
      bErr = e.message;
    }
    if (aErr || bErr) {
      if (aErr && bErr) {
        pass += 1;
        process.stdout.write(`  ✓ ${name} 两端均按预期报错：${bErr.slice(0, 40)}\n`);
      } else {
        fail += 1;
        process.stdout.write(`  ✗ ${name} 错误不一致 node=${aErr} web=${bErr}\n`);
      }
      continue;
    }
    try {
      assert.deepStrictEqual(normalize(b), normalize(a));
      pass += 1;
      process.stdout.write(`  ✓ ${name} 浏览器核心与 Node 解析结果逐字段一致（${a.kind}/${a.containerShort}/${a.tracks.length}轨）\n`);
    } catch (e) {
      fail += 1;
      process.stdout.write(`  ✗ ${name} 结果不一致：${String(e.message).slice(0, 500)}\n`);
    }
  }
  // 字幕转换对照
  const srt = fs.readFileSync(path.join(LIB, '视频 测试', 'H264 多音轨.srt'), 'utf8');
  const ass = fs.readFileSync(path.join(LIB, '视频 测试', 'H264 多音轨.ass'), 'utf8');
  const vtt1 = MediaCore.toWebVTTText(srt, '.srt');
  const vtt2 = MediaCore.toWebVTTText(ass, '.ass');
  assert.ok(vtt1.startsWith('WEBVTT') && vtt1.includes('00:00:00.400 --> 00:00:02.000'));
  assert.ok(vtt2.startsWith('WEBVTT') && vtt2.includes('多行字幕') && !/\{[^}]*\}/.test(vtt2));
  process.stdout.write('  ✓ 浏览器核心 SRT/ASS→WebVTT 转换正常\n');
  const lrc = MediaCore.parseLrc('你提供的 LRC 文本\n[00:01.50]第一句\n[00:03.00]第二句');
  assert.equal(lrc.lines.length, 2);
  assert.equal(lrc.lines[0].time, 1.5);
  process.stdout.write('  ✓ 浏览器核心 LRC 解析正常\n');
  process.stdout.write(`\n结果：${pass} 通过，${fail} 失败\n`);
  if (fail) process.exit(1);
})();
