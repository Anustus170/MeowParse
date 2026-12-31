'use strict';
/**
 * 子进程启动辅助
 * ---------------------------------------------------------------------------
 * 正常情况下用管道（stdio: pipe）实时读取 ffmpeg/ffprobe 的 stdout/stderr。
 * 某些受限沙箱会禁止 Node 创建匿名管道（spawn 报 EPERM）。此时自动退回到
 * 「文件描述符作为 stdio」的方式：stdout/stderr 重定向到临时文件并轮询读取，
 * 进程结束后清理临时文件。对调用方而言接口一致，不改变任何业务逻辑。
 */
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX_CAPTURE = 32 * 1024 * 1024;

/**
 * @param {string} cmd
 * @param {string[]} args
 * @param {{ windowsHide?: boolean, onStdout?: (chunk:string)=>void, onStderr?: (chunk:string)=>void, pollMs?: number }} [opts]
 * @returns {{ promise: Promise<{code:number|null, signal:string|null, stdout:string, stderr:string, viaFiles:boolean}>, kill: (signal?:string)=>void, pid: ()=>number|undefined }}
 */
function spawnCapture(cmd, args, opts = {}) {
  const { windowsHide = true, onStdout, onStderr, pollMs = 100, env = undefined } = opts;
  let state = { child: null, settled: false };
  let resolvePromise;
  let rejectPromise;
  const promise = new Promise((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  let finished = false;
  const finish = (fn, value) => {
    if (finished) return;
    finished = true;
    fn(value);
  };

  const startWithFiles = (firstErr) => {
    let dir;
    let outFile;
    let errFile;
    let timer = null;
    let child;
    try {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediascope-spawn-'));
      outFile = path.join(dir, 'stdout.bin');
      errFile = path.join(dir, 'stderr.bin');
      const outFd = fs.openSync(outFile, 'w');
      const errFd = fs.openSync(errFile, 'w');
      child = spawn(cmd, args, { stdio: ['ignore', outFd, errFd], windowsHide, env: env || process.env });
      fs.closeSync(outFd);
      fs.closeSync(errFd);
    } catch (err) {
      finish(rejectPromise, firstErr || err);
      return;
    }
    state.child = child;
    let outPos = 0;
    let errPos = 0;
    let stdout = '';
    let stderr = '';
    let failed = false;
    const pump = () => {
      for (const which of ['out', 'err']) {
        const file = which === 'out' ? outFile : errFile;
        let pos = which === 'out' ? outPos : errPos;
        let fd;
        try {
          fd = fs.openSync(file, 'r');
          const size = fs.fstatSync(fd).size;
          if (size > pos) {
            const buf = Buffer.alloc(Math.min(size - pos, 1024 * 1024));
            const n = fs.readSync(fd, buf, 0, buf.length, pos);
            fs.closeSync(fd);
            fd = undefined;
            if (n > 0) {
              pos += n;
              const text = buf.subarray(0, n).toString('utf8');
              if (which === 'out') {
                outPos = pos;
                if (stdout.length < MAX_CAPTURE) stdout += text;
                if (onStdout) onStdout(text);
              } else {
                errPos = pos;
                if (stderr.length < MAX_CAPTURE) stderr += text;
                if (onStderr) onStderr(text);
              }
            }
          }
        } catch {
          /* 文件可能尚未刷新，下一轮再读 */
        } finally {
          if (fd !== undefined) {
            try {
              fs.closeSync(fd);
            } catch {
              /* ignore */
            }
          }
        }
      }
    };
    timer = setInterval(pump, pollMs);
    child.once('error', (err) => {
      failed = true;
      clearInterval(timer);
      pump();
      cleanup();
      finish(rejectPromise, err);
    });
    child.once('close', (code, signal) => {
      if (failed) return;
      clearInterval(timer);
      pump();
      cleanup();
      finish(resolvePromise, { code, signal, stdout, stderr, viaFiles: true });
    });
    function cleanup() {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  };

  try {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide, env: env || process.env });
    state.child = child;
    let stdout = '';
    let stderr = '';
    let failed = false;
    let spawned = false;
    child.once('spawn', () => {
      spawned = true;
    });
    child.stdout.on('data', (d) => {
      const text = d.toString('utf8');
      if (stdout.length < MAX_CAPTURE) stdout += text;
      if (onStdout) onStdout(text);
    });
    child.stderr.on('data', (d) => {
      const text = d.toString('utf8');
      if (stderr.length < MAX_CAPTURE) stderr += text;
      if (onStderr) onStderr(text);
    });
    child.once('error', (err) => {
      if (!spawned && (err.code === 'EPERM' || err.code === 'EACCES')) {
        // 管道被环境禁止：退回文件重定向方式
        failed = true;
        startWithFiles(err);
        return;
      }
      failed = true;
      finish(rejectPromise, err);
    });
    child.once('close', (code, signal) => {
      if (failed) return;
      finish(resolvePromise, { code, signal, stdout, stderr, viaFiles: false });
    });
  } catch (err) {
    startWithFiles(err);
  }

  return {
    promise,
    kill(signal = 'SIGKILL') {
      try {
        if (state.child) state.child.kill(signal);
      } catch {
        /* ignore */
      }
    },
    pid() {
      return state.child ? state.child.pid : undefined;
    },
  };
}

/** 同步版本（仅用于 `-version` 探测这种极短命令） */
function spawnSyncCapture(cmd, args, { timeoutMs = 10000, windowsHide = true, env = undefined } = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: timeoutMs, windowsHide, stdio: ['ignore', 'pipe', 'pipe'], env: env || process.env });
  if (!r.error) return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
  if (r.error.code !== 'EPERM' && r.error.code !== 'EACCES') throw r.error;
  // 管道被禁止 → 文件重定向
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediascope-probe-'));
  const outFile = path.join(dir, 'out.bin');
  const errFile = path.join(dir, 'err.bin');
  let outFd;
  let errFd;
  try {
    outFd = fs.openSync(outFile, 'w');
    errFd = fs.openSync(errFile, 'w');
    const r2 = spawnSync(cmd, args, { encoding: 'utf8', timeout: timeoutMs, windowsHide, stdio: ['ignore', outFd, errFd], env: env || process.env });
    fs.closeSync(outFd);
    fs.closeSync(errFd);
    outFd = undefined;
    errFd = undefined;
    if (r2.error) throw r2.error;
    return {
      status: r2.status,
      stdout: fs.readFileSync(outFile, 'utf8'),
      stderr: fs.readFileSync(errFile, 'utf8'),
    };
  } finally {
    if (outFd !== undefined) {
      try {
        fs.closeSync(outFd);
      } catch {
        /* ignore */
      }
    }
    if (errFd !== undefined) {
      try {
        fs.closeSync(errFd);
      } catch {
        /* ignore */
      }
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

module.exports = { spawnCapture, spawnSyncCapture };


