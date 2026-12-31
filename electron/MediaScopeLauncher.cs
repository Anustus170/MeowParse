// MeowParse Windows launcher (ASCII only; compile with .NET Framework csc.exe)
// Build: csc /nologo /target:winexe /optimize+ /win32icon:electron\icon.ico /r:System.Windows.Forms.dll /r:System.IO.Compression.FileSystem.dll /out:electron\MeowParse.exe electron\MediaScopeLauncher.cs
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("MeowParse")]
[assembly: AssemblyDescription("MeowParse - local media parser, player and link downloader")]
[assembly: AssemblyInformationalVersion("1.0.0")]
[assembly: AssemblyProduct("MeowParse")]
[assembly: AssemblyCompany("MeowParse")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

static class MediaScopeLauncher
{
    static string FindUp(string startDir, string relCandidates)
    {
        string[] rels = relCandidates.Split(';');
        DirectoryInfo d = new DirectoryInfo(startDir);
        for (int depth = 0; depth < 6 && d != null; depth++)
        {
            foreach (string rel in rels)
            {
                try
                {
                    string p = Path.GetFullPath(Path.Combine(d.FullName, rel));
                    if (File.Exists(p)) return p;
                }
                catch { }
            }
            d = d.Parent;
        }
        return null;
    }

    static bool HasArg(string[] args, string flag)
    {
        foreach (string a in args) if (string.Equals(a, flag, StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }

    [STAThread]
    static int Main(string[] args)
    {
        string exeDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        string diagDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "MeowParse");
        bool diagOk = false;
        try
        {
            Directory.CreateDirectory(diagDir);
            string probe = Path.Combine(diagDir, "__diag_probe_" + Process.GetCurrentProcess().Id + ".tmp");
            File.WriteAllText(probe, "ok");
            File.Delete(probe);
            diagOk = true;
        }
        catch { }
        if (!diagOk)
        {
            diagDir = Path.Combine(Path.GetTempPath(), "MeowParse-logs");
            try { Directory.CreateDirectory(diagDir); } catch { }
        }
        string diagFile = Path.Combine(diagDir, "launcher.log");
        bool smoke = HasArg(args, "--smoke");

        string electron = Environment.GetEnvironmentVariable("MEDIASCOPE_ELECTRON");
        if (string.IsNullOrEmpty(electron) || !File.Exists(electron))
            electron = FindUp(exeDir, @"resources\electron\electron.exe;electron\electron.exe;runtime\electron.exe;electron\electron.exe");
        if (!File.Exists(electron))
        {
            Fail(diagFile, "找不到 Electron 运行时（electron.exe）。\r\n请确认压缩包已完整解压，resources\\electron\\electron.exe 存在。\r\n\r\n" + electron);
            return 2;
        }
        string appDir = Path.Combine(exeDir, "resources", "app");
        string mainJs = Path.Combine(appDir, "electron", "main.cjs");
        bool packagedLayout = File.Exists(Path.Combine(appDir, "package.json")) && File.Exists(mainJs);
        if (!packagedLayout)
        {
            mainJs = "";
            string devMain = Path.Combine(exeDir, "electron", "main.cjs");
            if (File.Exists(devMain)) mainJs = devMain;
            else mainJs = FindUp(exeDir, @"electron\main.cjs;media-scope\electron\main.cjs");
        }
        if (string.IsNullOrEmpty(mainJs) || !File.Exists(mainJs))
        {
            Fail(diagFile, "找不到应用入口 electron\\main.cjs。\r\n请确认 MeowParse.exe 位于解压后的 MeowParse-win-x64 目录中，且 resources\\app 完整。");
            return 3;
        }

        // ---- 自检：关键运行时文件；压缩包解压不完整时给出明确提示并尝试自动修复 ----
        string runtimeDir = Path.GetDirectoryName(electron);
        string defaultAsar = Path.Combine(runtimeDir, "resources", "default_app.asar");
        if (packagedLayout && !File.Exists(defaultAsar))
        {
            bool repaired = TryExtractDefaultAsar(exeDir, runtimeDir, diagFile);
            if (!repaired)
            {
                Fail(diagFile, "运行时文件不完整：缺少 resources\\electron\\resources\\default_app.asar。\r\n\r\n请把整个压缩包重新解压到普通文件夹（例如 D:\\MeowParse），不要在压缩软件预览窗口里直接运行 MeowParse.exe。");
                return 5;
            }
        }
        if (!File.Exists(Path.Combine(runtimeDir, "resources.pak")) || !File.Exists(Path.Combine(runtimeDir, "icudtl.dat")))
        {
            Fail(diagFile, "运行时文件不完整（缺少 resources.pak 或 icudtl.dat）。\r\n请重新完整解压压缩包后再运行。");
            return 5;
        }

        // ---- 静默/受限环境提示（不改变正常桌面行为） ----
        bool userDataWritable = CheckUserDataWritable();

        StringBuilder sb = new StringBuilder();
        string target = packagedLayout ? appDir : mainJs;
        sb.Append('"').Append(target).Append('"');
        bool hasUserDataArg = false;
        foreach (string a in args)
        {
            if (a.StartsWith("--user-data-dir", StringComparison.OrdinalIgnoreCase)) hasUserDataArg = true;
            sb.Append(' ');
            if (a.IndexOf(' ') >= 0) sb.Append('"').Append(a).Append('"'); else sb.Append(a);
        }
        if (!userDataWritable && !hasUserDataArg)
        {
            // 受限账户/沙箱导致 %APPDATA%\MeowParse 不可写时，Chromium 无法创建锁文件，会在启动初期静默退出。
            // 自动把浏览器配置放到 %LOCALAPPDATA%\Temp\MeowParse-ud 并重试；正常用户账户不会走这个分支。
            string fallbackUd = Path.Combine(Path.GetTempPath(), "MeowParse-ud");
            try { Directory.CreateDirectory(fallbackUd); sb.Append(" --user-data-dir=\"").Append(fallbackUd).Append('"'); } catch { }
        }
        string logFile = Path.Combine(diagDir, "launcher-chromium.log");
        if (smoke)
        {
            // 自检模式：把 Electron 输出直接继承到控制台，便于排查
            sb.Append(" --enable-logging");
        }

        ProcessStartInfo psi = new ProcessStartInfo(electron, sb.ToString());
        psi.UseShellExecute = false;
        psi.WorkingDirectory = packagedLayout ? appDir : Path.GetDirectoryName(Path.GetFullPath(mainJs));
        psi.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
        psi.EnvironmentVariables["MEDIASCOPE_LAUNCHED_BY"] = "MeowParse.exe";
        AppendLog(diagFile, "start: " + electron + " " + sb.ToString() + " | userDataWritable=" + userDataWritable);
        try
        {
            Process child = Process.Start(psi);
            if (smoke) return 0;

            // 监视启动：若 8 秒内进程已退出且退出码异常，提示用户并给出日志位置（正常情况下进程会持续运行，不弹任何窗口）
            Thread watcher = new Thread(() =>
            {
                try
                {
                    if (child.WaitForExit(8000))
                    {
                        int code = child.ExitCode;
                        AppendLog(diagFile, "early exit code=" + code);
                        if (code != 0)
                        {
                            Fail(diagFile, "MeowParse 启动后异常退出（退出码 " + code + "）。\r\n\r\n可能原因：\r\n  · 压缩包未完整解压（请在普通文件夹中右键「全部解压缩」后重试）\r\n  · 安全软件拦截了 electron.exe\r\n  · 显卡驱动冲突：可尝试在命令行运行 MeowParse.exe --disable-gpu\r\n\r\n诊断日志：" + diagFile + "\r\n" + Path.Combine(diagDir, "launcher-chromium.log"));
                        }
                    }
                }
                catch { }
            });
            watcher.IsBackground = true;
            watcher.Start();
            return 0;
        }
        catch (Exception e)
        {
            Fail(diagFile, "启动 Electron 失败：" + e.Message);
            return 4;
        }
    }

    static bool CheckUserDataWritable()
    {
        try
        {
            string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "MeowParse");
            Directory.CreateDirectory(dir);
            string probe = Path.Combine(dir, "__write_probe_" + Process.GetCurrentProcess().Id + ".tmp");
            using (FileStream fs = new FileStream(probe, FileMode.CreateNew, FileAccess.Write)) { fs.WriteByte(0); }
            File.Delete(probe);
            return true;
        }
        catch { return false; }
    }

    /// <summary>当运行时缺少 resources\default_app.asar 时，尝试从发布包自带的修复压缩包中取出该文件。</summary>
    static bool TryExtractDefaultAsar(string exeDir, string runtimeDir, string diagFile)
    {
        try
        {
            string fix = Path.Combine(exeDir, "resources", "electron-resources.zip");
            if (!File.Exists(fix)) { AppendLog(diagFile, "repair zip missing: " + fix); return false; }
            string resDir = Path.Combine(runtimeDir, "resources");
            Directory.CreateDirectory(resDir);
            string dest = Path.Combine(resDir, "default_app.asar");
            using (ZipArchive zip = ZipFile.OpenRead(fix))
            {
                foreach (ZipArchiveEntry entry in zip.Entries)
                {
                    if (entry.FullName.Replace('/', '\\').Equals(@"resources\default_app.asar", StringComparison.OrdinalIgnoreCase) || entry.Name.Equals("default_app.asar", StringComparison.OrdinalIgnoreCase))
                    {
                        entry.ExtractToFile(dest, true);
                        AppendLog(diagFile, "repaired default_app.asar from " + fix + " (" + new FileInfo(dest).Length + " bytes)");
                        return File.Exists(dest);
                    }
                }
            }
            AppendLog(diagFile, "default_app.asar not found inside repair zip");
        }
        catch (Exception e) { AppendLog(diagFile, "repair failed: " + e.Message); }
        return false;
    }

    static void AppendLog(string file, string line)
    {
        try { File.AppendAllText(file, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + line + "\r\n", Encoding.UTF8); } catch { }
    }

    static void Fail(string diagFile, string msg)
    {
        AppendLog(diagFile, "ERROR: " + msg.Replace("\r\n", " | "));
        try
        {
            MessageBox.Show(msg + "\r\n\r\n（此提示来自 MeowParse 启动器；详细日志：" + diagFile + "）", "MeowParse", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        catch
        {
            try { Console.Error.WriteLine(msg); } catch { }
        }
    }
}
