'use strict';
/**
 * 系统回收站回退：Electron 桌面窗口优先使用 shell.trashItem；
 * 在命令行/浏览器模式下没有 Electron 注入时，仍把文件移入系统回收站，而不是直接永久删除。
 * Windows 使用 Microsoft.VisualBasic.FileIO.FileSystem::DeleteFile(..., SendToRecycleBin)。
 */
const { execFile } = require('node:child_process');
const fsp = require('node:fs/promises');
const path = require('node:path');

function run(exe, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(exe, args, { windowsHide: true, timeout: opts.timeout || 30000, env: opts.env || process.env, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) { const e = new Error(String(stderr || '').trim() || err.message || '系统回收站命令执行失败'); e.code = err.code; reject(e); return; }
      resolve(String(stdout || '')); 
    });
  });
}

async function systemTrashItem(abs) {
  const target = path.resolve(String(abs || ''));
  if (!target || target === path.parse(target).root) throw new Error('无效的回收站路径');
  await fsp.access(target);
  if (process.platform === 'win32') {
    const script = [
      '$ErrorActionPreference = "Stop"',
      'Add-Type -AssemblyName Microsoft.VisualBasic',
      '[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($env:MEOWPARSE_TRASH_TARGET, [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)',
    ].join('; ');
    const env = { ...process.env, MEOWPARSE_TRASH_TARGET: target };
    try { await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', script], { env, timeout: 30000 }); }
    catch (e) {
      // 某些受限系统没有 PowerShell：尝试 cmd 调用 Windows Shell 的回收站动词。
      try { await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($env:MEOWPARSE_TRASH_TARGET, "OnlyErrorDialogs", "SendToRecycleBin")'], { env, timeout: 30000 }); }
      catch (e2) { throw new Error('无法调用系统回收站：' + (e.message || e2.message || e)); }
    }
  } else if (process.platform === 'darwin') {
    const escaped = target.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    await run('osascript', ['-e', `tell application "Finder" to delete POSIX file "${escaped}"`]);
  } else {
    try { await run('gio', ['trash', '--', target]); }
    catch (e) {
      try { await run('trash-put', ['--', target]); }
      catch (e2) { throw new Error('未找到可用的回收站命令（gio / trash-put）：' + (e.message || e2.message)); }
    }
  }
  // 给资源管理器/回收站索引一点时间，确认原路径已经不存在。
  let stillThere = true;
  for (let i = 0; i < 6; i += 1) {
    try { await fsp.access(target); } catch { stillThere = false; break; }
    stillThere = false;
    try { await fsp.stat(target); stillThere = true; } catch { /* removed */ }
    if (!stillThere) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  if (stillThere) throw new Error('文件仍位于原路径，未能移入回收站（可能被其它程序占用）');
}

module.exports = { systemTrashItem };
