#!/usr/bin/env node
'use strict';
/**
 * 生成测试夹具（合成音视频，全部由本机 ffmpeg 生成，不含任何第三方素材）
 * 用法：FFMPEG_BIN=/path/to/ffmpeg node tools/make-fixtures.cjs
 * 输出：fixtures/library/…（含中英文文件名、空格、外挂字幕/歌词、损坏与空文件）
 * 注意：生成夹具需要 ffmpeg；应用运行时不需要本脚本。
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const ROOT = path.resolve(__dirname, '..');
const FFMPEG = process.env.FFMPEG_BIN || process.env.FFMPEG_PATH || 'ffmpeg';
const LIB = path.join(ROOT, 'fixtures', 'library');
const COVER = path.join(__dirname, 'assets', 'cover.png');
const A = path.join(LIB, '中文 测试');
const V = path.join(LIB, '视频 测试');

function fresh() {
  fs.rmSync(path.join(ROOT, 'fixtures', 'library'), { recursive: true, force: true });
  fs.mkdirSync(A, { recursive: true });
  fs.mkdirSync(V, { recursive: true });
  fs.mkdirSync(path.join(V, '.隐藏目录'), { recursive: true });
}

function run(args, label) {
  // stdout/stderr 重定向到文件，兼容禁止匿名管道的受限环境
  const outFile = path.join(os.tmpdir(), `mediascope-fixture-out-${process.pid}.txt`);
  const errFile = path.join(os.tmpdir(), `mediascope-fixture-err-${process.pid}.txt`);
  const ofd = fs.openSync(outFile, 'w');
  const efd = fs.openSync(errFile, 'w');
  const r = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', ofd, efd], timeout: 180000 });
  fs.closeSync(ofd);
  fs.closeSync(efd);
  const errText = fs.existsSync(errFile) ? fs.readFileSync(errFile, 'utf8') : '';
  try {
    fs.rmSync(outFile, { force: true });
    fs.rmSync(errFile, { force: true });
  } catch {
    /* ignore */
  }
  if (r.status !== 0) {
    process.stderr.write(`✗ ${label}\n${errText || (r.error && r.error.message)}\n`);
    throw new Error(`ffmpeg failed: ${label}`);
  }
  process.stdout.write(`✓ ${label}\n`);
}

const SRT = `1
00:00:00,400 --> 00:00:02,000
欢迎使用 MediaScope 本地播放器

2
00:00:02,300 --> 00:00:04,200
外挂 SRT 字幕会转换为 WebVTT 显示

3
00:00:04,500 --> 00:00:06,000
支持倍速、音轨切换与当前帧截图
`;

const ASS = `[Script Info]
Title: MediaScope ASS 测试
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Microsoft YaHei,54,&H00F4EAF5,&H000000FF,&H00101010,&H80000000,0,0,0,0,100,100,0,0,1,3,1,2,40,40,50,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.40,0:00:02.00,Default,,0,0,0,,{\\fad(200,200)}ASS 外挂字幕：统一转换为 WebVTT
Dialogue: 0,0:00:02.30,0:00:04.20,Default,,0,0,0,,多行字幕\\N第二行内容
Dialogue: 0,0:00:04.50,0:00:06.00,Default,,0,0,0,,支持 <b>样式标签</b> 清理
`;

const LRC = `[ti:测试歌曲]
[ar:测试歌手]
[al:测试专辑]
[by:MediaScope 测试夹具]
[00:00.30]第一行歌词 · 前奏结束
[00:01.10]第二行歌词 · 本地解析与播放
[00:02.00]第三行歌词 · 滚动高亮同步
[00:02.90]第四行歌词 · 支持点击跳转
[00:03.60]第五行歌词 · 尾声
`;

function writeText(file, text) {
  fs.writeFileSync(file, text, 'utf8');
}

fresh();
const META = [
  '-metadata', 'title=测试歌曲 (中文标题)',
  '-metadata', 'artist=测试歌手',
  '-metadata', 'album=测试专辑',
  '-metadata', 'album_artist=专辑艺术家',
  '-metadata', 'date=2024',
  '-metadata', 'genre=流行 Pop',
  '-metadata', 'track=3/10',
  '-metadata', 'comment=这是一段中文注释 comment',
  '-metadata', 'composer=测试作曲',
];

// ---------------- 音频 ----------------
// 1) MP3：ID3v2.4 标签 + 内嵌封面 + 内嵌歌词（USLT）+ 外挂 LRC
const LYRICS_TEXT = LRC.replace('[ti:测试歌曲]\n[ar:测试歌手]\n[al:测试专辑]\n[by:MediaScope 测试夹具]\n', '');
run([
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=4',
  '-i', COVER,
  '-map', '0:a', '-map', '1:v',
  '-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100', '-ac', '2',
  '-c:v', 'copy', '-id3v2_version', '4', '-write_id3v1', '1',
  '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)',
  ...META, '-metadata', `lyrics=${LYRICS_TEXT}`,
  path.join(A, '测试歌曲.mp3'),
], 'MP3 ID3v2.4 + 封面 + 内嵌歌词');
writeText(path.join(A, '测试歌曲.lrc'), LRC);

// 2) WAV：PCM 16-bit 立体声 + RIFF INFO 标签
run([
  '-f', 'lavfi', '-i', 'sine=frequency=523.25:sample_rate=44100:duration=3',
  '-ac', '2', '-c:a', 'pcm_s16le',
  '-metadata', 'title=纯音乐 · WAV 测试',
  '-metadata', 'artist=测试演奏者',
  '-metadata', 'album=无损合集',
  '-metadata', 'date=2023',
  '-metadata', 'genre=Ambient',
  '-metadata', 'comment=WAV RIFF INFO 标签',
  path.join(A, '纯音乐.wav'),
], 'WAV PCM + RIFF INFO');

// 3) FLAC：Vorbis Comment + 内嵌封面
run([
  '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=3',
  '-i', COVER,
  '-map', '0:a', '-map', '1:v',
  '-c:a', 'flac', '-c:v', 'copy', '-disposition:v:0', 'attached_pic',
  '-metadata', 'title=无损 FLAC 测试',
  '-metadata', 'artist=测试乐团',
  '-metadata', 'album=Hi-Res 合集',
  '-metadata', 'date=2022',
  '-metadata', 'genre=Classical',
  '-metadata', 'track=7',
  '-metadata', 'comment=FLAC Vorbis Comment 与 PICTURE 块',
  path.join(A, '无损.flac'),
], 'FLAC + Vorbis Comment + 封面');

// 4) OGG / Opus：Vorbis Comment（OpusTags）
run([
  '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000:duration=3',
  '-ac', '2', '-c:a', 'libopus', '-b:a', '96k',
  '-metadata', 'title=氛围 Opus 测试',
  '-metadata', 'artist=测试电子',
  '-metadata', 'album=Ogg 合集',
  '-metadata', 'date=2025',
  '-metadata', 'genre=Electronic',
  path.join(A, '氛围 Opus.ogg'),
], 'OGG/Opus + OpusTags');

// 5) M4A / AAC：MP4 atoms（ilst）+ 封面
run([
  '-f', 'lavfi', '-i', 'sine=frequency=392:sample_rate=44100:duration=3',
  '-i', COVER,
  '-map', '0:a', '-map', '1:v',
  '-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-ar', '44100',
  '-c:v', 'copy', '-disposition:v:0', 'attached_pic',
  '-movflags', '+faststart',
  '-metadata', 'title=循环 M4A 测试',
  '-metadata', 'artist=测试流行',
  '-metadata', 'album=Apple 合集',
  '-metadata', 'date=2021',
  '-metadata', 'genre=Pop',
  '-metadata', 'track=2/8',
  '-metadata', 'comment=M4A atoms 标签与封面',
  path.join(A, '循环.m4a'),
], 'M4A/AAC + atoms + 封面');

// 6) 损坏文件 / 空文件 / 隐藏文件 / 系统文件
writeText(path.join(A, '损坏的视频.mp4'), '这不是一个真正的 MP4 文件，只是一段用于测试错误处理的随机文本。\n'.repeat(20));
fs.writeFileSync(path.join(A, '空文件.mp3'), Buffer.alloc(0));
fs.copyFileSync(path.join(A, '纯音乐.wav'), path.join(A, '.隐藏的音频.wav'));
writeText(path.join(A, 'Thumbs.db'), 'system');
writeText(path.join(A, '.DS_Store'), 'system');

// ---------------- 视频 ----------------
// 7) MP4 H.264 + 两条 AAC 音轨 + 内嵌 mov_text 字幕 + 外挂 SRT/ASS
writeText(path.join(A, '..', '视频 测试', 'H264 多音轨.srt'), SRT);
writeText(path.join(A, '..', '视频 测试', 'H264 多音轨.ass'), ASS);
run([
  '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=6',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=6',
  '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=6',
  '-i', path.join(V, 'H264 多音轨.srt'),
  '-map', '0:v:0', '-map', '1:a:0', '-map', '2:a:0', '-map', '3:s:0',
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', '-profile:v', 'high',
  '-c:a:0', 'aac', '-b:a:0', '128k', '-ac:a:0', '2', '-ar:a:0', '44100',
  '-c:a:1', 'aac', '-b:a:1', '96k', '-ac:a:1', '1', '-ar:a:1', '48000',
  '-c:s', 'mov_text',
  '-metadata:s:a:0', 'language=chi', '-metadata:s:a:0', 'title=中文主音轨',
  '-metadata:s:a:1', 'language=eng', '-metadata:s:a:1', 'title=English Commentary',
  '-metadata:s:s:0', 'language=chi', '-metadata:s:s:0', 'title=中文内嵌字幕',
  '-disposition:a:0', 'default', '-disposition:a:1', '0', '-disposition:s:0', '0',
  '-metadata', 'title=多音轨测试视频',
  '-metadata', 'artist=测试导演',
  '-metadata', 'album=测试影片合集',
  '-metadata', 'date=2024',
  '-metadata', 'genre=短片',
  '-metadata', 'comment=MP4 atoms 与多音轨测试',
  '-movflags', '+faststart',
  path.join(V, 'H264 多音轨.mp4'),
], 'MP4 H.264 + 双 AAC 音轨 + mov_text 字幕');

// 8) WebM VP9 + Opus
run([
  '-f', 'lavfi', '-i', 'testsrc=size=480x270:rate=24:duration=4',
  '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=4',
  '-c:v', 'libvpx-vp9', '-b:v', '300k', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1',
  '-c:a', 'libopus', '-b:a', '64k',
  '-metadata', 'title=VP9 WebM 测试',
  '-metadata', 'artist=测试编码',
  '-metadata', 'date=2025',
  path.join(V, 'VP9 WebM.webm'),
], 'WebM VP9 + Opus');

// 9) FLV（Sorenson H.263 + MP3）
run([
  '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15:duration=3',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=3',
  '-c:v', 'flv', '-b:v', '250k', '-c:a', 'libmp3lame', '-b:a', '64k', '-ar', '44100',
  '-metadata', 'title=FLV 老格式测试',
  path.join(V, 'FLV 视频.flv'),
], 'FLV + MP3');

// 10) AVI（MPEG-4 Part 2 + MP3）
run([
  '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15:duration=3',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=3',
  '-c:v', 'mpeg4', '-q:v', '8', '-c:a', 'libmp3lame', '-b:a', '64k', '-ar', '44100',
  '-metadata', 'title=AVI 测试视频',
  path.join(V, 'AVI 视频.avi'),
], 'AVI + MP3');

// 11) WMV / ASF（WMV2 + WMAv2）
run([
  '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15:duration=3',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=3',
  '-c:v', 'wmv2', '-b:v', '300k', '-c:a', 'wmav2', '-b:a', '64k', '-ar', '44100', '-ac', '2',
  '-metadata', 'title=WMV 测试视频',
  '-metadata', 'artist=测试作者',
  path.join(V, 'WMV 视频.wmv'),
], 'WMV/WMA (ASF)');

// 12) MPEG-TS（H.264 + AAC）
run([
  '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=25:duration=3',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=3',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p', '-g', '25',
  '-c:a', 'aac', '-b:a', '96k', '-ar', '44100', '-ac', '2', '-f', 'mpegts',
  path.join(V, 'MPEGTS.ts'),
], 'MPEG-TS H.264 + AAC');

// 13) MOV（QuickTime）
run([
  '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15:duration=3',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=3',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '96k', '-ar', '44100', '-ac', '2',
  '-metadata', 'title=MOV QuickTime 测试',
  path.join(V, 'MOV 视频.mov'),
], 'MOV QuickTime');

// 14) MKV（H.264 + 2 音轨 + srt 字幕 + 标签 + 封面附件）
run([
  '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=24:duration=5',
  '-f', 'lavfi', '-i', 'sine=frequency=294:sample_rate=48000:duration=5',
  '-f', 'lavfi', '-i', 'sine=frequency=588:sample_rate=44100:duration=5',
  '-i', path.join(V, 'H264 多音轨.srt'),
  '-i', COVER,
  '-map', '0:v:0', '-map', '1:a:0', '-map', '2:a:0', '-map', '3:s:0', '-map', '4:v:0',
  '-c:v:0', 'libx264', '-preset', 'veryfast', '-crf', '27', '-pix_fmt', 'yuv420p',
  '-c:a:0', 'libopus', '-b:a:0', '64k', '-ac:a:0', '2', '-ar:a:0', '48000',
  '-c:a:1', 'aac', '-b:a:1', '96k', '-ac:a:1', '1', '-ar:a:1', '44100',
  '-c:s', 'srt', '-c:v:1', 'copy', '-disposition:v:1', 'attached_pic',
  '-metadata:s:a:0', 'language=chi', '-metadata:s:a:0', 'title=中文 Opus 音轨',
  '-metadata:s:a:1', 'language=jpn', '-metadata:s:a:1', 'title=日本語 AAC 音轨',
  '-metadata:s:s:0', 'language=chi', '-metadata:s:s:0', 'title=简体中文 SRT',
  '-metadata:s:v:1', 'title=封面', '-metadata:s:v:1', 'filename=cover.png',
  '-metadata', 'title=动画 MKV 测试',
  '-metadata', 'artist=测试动画工坊',
  '-metadata', 'album=MKV 合集',
  '-metadata', 'date=2024',
  '-metadata', 'genre=Animation',
  '-metadata', 'comment=Matroska 多音轨与字幕',
  path.join(V, '动画 MKV.mkv'),
], 'MKV H.264 + Opus/AAC + SRT + 封面');

// 隐藏目录中的文件（应被扫描忽略）
fs.copyFileSync(path.join(V, 'MOV 视频.mov'), path.join(V, '.隐藏目录', 'secret.mov'));

const total = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else total.push([path.relative(LIB, p), fs.statSync(p).size]);
  }
})(LIB);
process.stdout.write(`\n夹具就绪：${total.length} 个文件，共 ${(total.reduce((a, b) => a + b[1], 0) / 1024 / 1024).toFixed(2)} MB\n`);
for (const [n, s] of total.sort()) process.stdout.write(`  ${String(s).padStart(9)}  ${n}\n`);
