# 公开仓库说明

本目录用于公开 MeowParse PC 端源码。

- 不包含用户数据库、设置、解析历史、下载/输出文件、缓存、日志或测试运行产物。
- 不包含本机用户目录路径或 GitHub 凭据。
- `tests/fixtures/` 仅包含合成的音视频测试素材，用于自动化回归测试。
- Windows 便携版成品由 GitHub Releases 附件提供，不放入 Git 仓库（体积约 240MB）。

## 本地运行

```powershell
node bin/media-scope.js --no-open --port 8765
```

## 打包

```powershell
node tools/package-apps.cjs --electron <electron运行时目录> --ffmpeg <包含ffmpeg/ffprobe的目录>
```
