'use strict';
/**
 * 处理任务：提取音频 / 裁剪片段 / 缩略图 / 波形图
 * ---------------------------------------------------------------------------
 * - 全部通过 ffmpeg 子进程 + `-progress pipe:1` 汇报进度，媒体数据不进入 Node 内存
 * - 输出目录必须由用户显式指定并通过校验；生成文件名基于源文件名并附加后缀，
 *   冲突时自动追加 (1)(2)…，绝不覆盖任何现有文件（含源文件）
 * - 任务在独立队列中串行执行，前端可轮询 /api/jobs 获取进度
 */
const fsp = require('node:fs/promises');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { spawnCapture } = require('./spawn');

const JOB_TTL = 10 * 60 * 1000;

function sanitizeBase(name) {
  return String(name || 'output')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/, '')
    .slice(0, 120) || 'output';
}

class JobQueue {
  constructor({ ffmpeg, ffmpegStatus, guard }) {
    this.ffmpeg = ffmpeg;
    this.ffmpegStatus = ffmpegStatus;
    this.guard = guard;
    /** @type {Map<string, object>} */
    this.jobs = new Map();
    this.queue = [];
    this.running = false;
  }

  serialize(job) {
    return {
      id: job.id,
      kind: job.kind,
      clipId: job.spec.clipId || null,
      status: job.status,
      progress: job.progress,
      message: job.message,
      output: job.output || null,
      error: job.error || null,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      source: job.source,
      params: job.params,
    };
  }

  list() {
    return [...this.jobs.values()].sort((a, b) => b.createdAt - a.createdAt).map((j) => this.serialize(j));
  }

  get(id) {
    const job = this.jobs.get(id);
    return job ? this.serialize(job) : null;
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job) return false;
    if (job.status === 'running' && job.child) {
      job.canceled = true;
      job.child.kill('SIGKILL');
      return true;
    }
    if (job.status === 'queued') {
      job.status = 'canceled';
      job.finishedAt = Date.now();
      return true;
    }
    return false;
  }

  /** 清理过期任务记录 */
  sweep() {
    const now = Date.now();
    for (const [id, job] of this.jobs) {
      if (job.finishedAt && now - job.finishedAt > JOB_TTL) this.jobs.delete(id);
    }
  }

  /**
   * 创建任务
   * @param {{kind:string, srcAbs:string, srcRef:object, outputDir:string, buildArgs:(ctx)=>string[], outputPath:(ctx)=>string, params?:object, duration?:number}} spec
   */
  create(spec) {
    const id = crypto.randomUUID();
    const job = {
      id,
      kind: spec.kind,
      status: 'queued',
      progress: 0,
      message: '等待执行',
      source: spec.srcRef,
      params: spec.params || {},
      spec,
      createdAt: Date.now(),
    };
    this.jobs.set(id, job);
    this.queue.push(job);
    this.sweep();
    this.pump();
    return this.serialize(job);
  }

  async pump() {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        const job = this.queue.shift();
        if (!job) break;
        if (job.status === 'canceled') continue;
        // eslint-disable-next-line no-await-in-loop
        await this.run(job);
      }
    } finally {
      this.running = false;
    }
  }

  async run(job) {
    job.status = 'running';
    job.startedAt = Date.now();
    job.message = '开始处理';
    try {
      if (!this.ffmpegStatus.ffmpeg) {
        throw Object.assign(new Error('未找到 ffmpeg，无法执行处理任务'), { code: 'NO_FFMPEG' });
      }
      const ctx = {
        outputPath: job.spec.outputPath(),
        duration: job.spec.duration || 0,
      };
      const args = job.spec.buildArgs(ctx);
      await this.exec(job, args, ctx.outputPath);
      if (job.canceled) {
        job.status = 'canceled';
        job.message = '已取消';
        await fsp.rm(ctx.outputPath, { force: true }).catch(() => {});
      } else {
        const st = await fsp.stat(ctx.outputPath);
        job.status = 'done';
        job.progress = 100;
        job.message = '完成';
        job.output = { path: ctx.outputPath, name: path.basename(ctx.outputPath), size: st.size };
      }
    } catch (err) {
      job.status = job.canceled ? 'canceled' : 'error';
      job.error = err.message;
      job.message = err.message;
    } finally {
      job.finishedAt = Date.now();
      job.child = null;
    }
  }

  exec(job, args, outputPath) {
    return new Promise((resolve, reject) => {
      let progressBuf = '';
      const cap = spawnCapture(this.ffmpeg, args, {
        onStdout: (text) => {
          progressBuf += text;
          const lines = progressBuf.split(/\r?\n/);
          progressBuf = lines.pop() || '';
          for (const line of lines) {
            const eq = line.indexOf('=');
            if (eq < 0) continue;
            const key = line.slice(0, eq).trim();
            const value = line.slice(eq + 1).trim();
            if ((key === 'out_time_us' || key === 'out_time_ms') && job.spec.duration) {
              // 两个字段的单位都是微秒（out_time_ms 是历史命名遗留）
              const sec = Number(value) / 1e6;
              if (Number.isFinite(sec)) {
                job.progress = Math.max(0, Math.min(99, Math.round((sec / job.spec.duration) * 100)));
                job.message = `处理中 ${job.progress}%`;
              }
            } else if (key === 'progress' && value === 'end') {
              job.progress = 99;
            }
          }
        },
      });
      job.child = cap;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        cap.kill();
      }, 30 * 60 * 1000);

      cap.promise.then((r) => {
        clearTimeout(timer);
        if (timedOut) {
          fsp.rm(outputPath, { force: true }).catch(() => {});
          reject(new Error('处理超时（超过 30 分钟）'));
          return;
        }
        if (job.canceled) {
          resolve();
          return;
        }
        if (r.code === 0) {
          resolve();
        } else {
          const tail = String(r.stderr || '').trim().split('\n').filter(Boolean).slice(-3).join(' ');
          fsp.rm(outputPath, { force: true }).catch(() => {});
          reject(new Error(`ffmpeg 失败（退出码 ${r.code}）：${tail || '未知错误'}`));
        }
      }).catch((err) => {
        clearTimeout(timer);
        reject(new Error(`无法启动 ffmpeg：${err.message}`));
      });
    });
  }
}

/** 生成不覆盖任何文件的输出路径 */
async function uniquePath(dir, baseName, ext) {
  const safeExt = ext.startsWith('.') ? ext : `.${ext}`;
  let candidate = path.join(dir, `${sanitizeBase(baseName)}${safeExt}`);
  let i = 1;
  for (;;) {
    try {
      await fsp.access(candidate);
      i += 1;
      candidate = path.join(dir, `${sanitizeBase(baseName)} (${i})${safeExt}`);
      if (i > 999) {
        candidate = path.join(dir, `${sanitizeBase(baseName)}-${Date.now()}${safeExt}`);
        break;
      }
    } catch {
      break;
    }
  }
  return candidate;
}

function tsToFfmpeg(t) {
  const sec = Math.max(0, Number(t) || 0);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = (sec % 60).toFixed(3);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s.padStart(6, '0')}`;
}

const AUDIO_CODECS = {
  mp3: { args: ['-c:a', 'libmp3lame'], ext: '.mp3', bitrates: [128, 192, 256, 320] },
  wav: { args: ['-c:a', 'pcm_s16le'], ext: '.wav', bitrates: [] },
  flac: { args: ['-c:a', 'flac'], ext: '.flac', bitrates: [] },
  aac: { args: ['-c:a', 'aac'], ext: '.m4a', bitrates: [128, 192, 256] },
};

/** 判断 ffmpeg 构建里是否包含某个编码器（懒探测，结果缓存） */
const encoderCache = new Map();
function hasEncoder(ffmpeg, name) {
  if (encoderCache.has(name)) return Promise.resolve(encoderCache.get(name));
  return new Promise((resolve) => {
    const child = spawn(ffmpeg, ['-hide_banner', '-encoders'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => (out += d.toString('utf8')));
    child.on('error', () => resolve(false));
    child.on('close', () => {
      const ok = out.includes(name);
      encoderCache.set(name, ok);
      resolve(ok);
    });
  });
}

module.exports = {
  JobQueue,
  uniquePath,
  sanitizeBase,
  tsToFfmpeg,
  AUDIO_CODECS,
  hasEncoder,
  JOB_TTL,
  _internal: { fs },
};
