# MeowParse（喵解析）v1.0.0

> 本地优先的音视频解析、播放、剪辑与链接下载工具  
> 开发者：Czz · MIT License

MeowParse 是一款全程在本机运行的桌面影音工具：把在线链接解析成可下载、可剪辑的素材，把本地音视频整理成可搜索、可播放、可处理的媒体库。桌面端基于 Electron，后端是一个零 npm 运行时依赖的 Node.js 本地服务；同时提供命令行 Web 版。

---

## 一、功能特性

### 1. 链接解析工作台（桌面默认首页）

- **粘贴即解析**：输入框接受视频/音乐链接，也接受带链接的分享文案（自动提取其中第一个 `http/https` 链接）。
- **抖音内置签名引擎**：`src/lib/douyin.js` 直接完成游客 `ttwid`、`x-tt-trace-host`、UA/Referer 与 `x-secsdk-web-signature` 的计算并请求 `www.douyin.com/aweme/v1/web/aweme/detail/`；签名库 `src/lib/vendor/abogus.mjs`（MIT）。支持 `/video/<id>`、`/note/<id>`、`/share/note/<id>` 与 `v.douyin.com` 短链。不打开内置浏览器、不使用 Cookie 导出。
- **其他站点由 yt-dlp 解析**：官方支持 1800+ 站点（YouTube、哔哩哔哩、快手、小红书、微博、TikTok、X/Twitter、Instagram、Vimeo、Twitch、SoundCloud、优酷、爱奇艺、腾讯视频、网易云音乐、QQ 音乐等），实际可用性取决于站点策略与网络环境。
- **解析结果**：缓存封面、标题、作者/UP 主、时长、分辨率、清晰度档位、视频/音频编码、简介、直链；显示分步校验过程（链接规范化 → 签名/请求头 → 站点校验 → 响应校验）。失败时给出中文原因与「重试」。
- **解析历史**：结果持久化到数据目录的 `link-results.json`，重启后仍可下载、裁剪、归档或清空记录。
- **结果操作**：加入下载队列、下载并归档、自由裁剪、导出到本地、提取封面、提取文案、复制标题/链接/直链。

### 2. 下载与任务

- **视频或仅音频**：视频按清晰度选择（默认优先无水印的 H.264/AVC MP4 组合），仅音频可选音质；由 ffmpeg 合并/转换。
- **下载完成自动入库**：解析时长、编码、采样率等元数据并缓存封面，可直接播放与裁剪；同一文件不会覆盖（自动追加序号）。
- **任务进度**：缩略图、标题、站点、状态、百分比、速度与剩余时间；运行中可取消，已结束可移除记录、导出到本地或删除到回收站。
- **统一任务抽屉**：顶部「任务」同时显示「下载任务」和「处理任务」；支持批量清理——「一键清除任务记录」（不删除文件）与「一键清除记录与文件」（已结束任务的输出文件移入系统回收站，可恢复）。运行中的任务不会被中断。

### 3. 图文作品与实况动图

- **图集查看器**：逐张浏览，支持「保存当前图」。
- **保存作品对话框**：图片勾选网格，可全选/全不选，显示已选数量。
  - **原始图片**：按原始清晰度把所选图片保存到下载目录下的同名文件夹（JPG）。
  - **视频格式**：用所选图片合成 MP4 动态画册（竖屏 1080×1920 或横屏 1920×1080，可调每张停留秒数，使用作品背景音乐）；先等比缩放并补边，再应用小幅 Ken Burns 推拉/平移与淡化转场，完整保留图片内容。
  - **实况动图**：提取每张实况图片的动态片段，可选 GIF（12fps、最长 640px 宽）、MP4（原画质、保留音频）或两者；可同时保留原始 JPG 图片。
- 实况字段取自 `images[i].video.play_addr.url_list`；只处理所选的实况图片。

### 4. 媒体库

- **本地文件夹**：递归扫描你主动添加的目录（可添加多个，支持嵌套、中文、空格、UNC 长路径）。视频 `mp4 mkv mov avi webm flv wmv ts m4v`，音频 `mp3 flac wav aac ogg m4a opus wma`。忽略隐藏文件、系统文件、临时文件与符号链接；大于 20GB 或 0 字节的文件跳过并记录原因。
- **SQLite 增量索引**：新增、大小/修改时间变化的文件重新解析，未变化的复用缓存，消失的从索引移除；收藏、播放进度与历史在重扫后保留。
- **视图**：链接解析、全部媒体、视频、音频、我的收藏、最近播放。
- **搜索、排序与布局**：按文件名/标题/歌手/专辑/流派/注释模糊搜索；排序支持名称、最近添加、时长、文件大小、歌手；网格与列表两种布局。
- **卡片操作**：每张卡片常驻「导出 / 一键删除」；一键删除把文件移入系统回收站（可在回收站恢复），并同步移除索引。
- **列表一键删除**：顶部「一键删除」把当前列表（全部媒体、视频、音频、我的收藏、最近播放）的全部条目移入系统回收站，并刷新列表。
- **拖入归档**：把音视频文件拖入主窗口，每个文件自动生成同名文件夹并归档，随后解析入库。归档方式可选「移动」（默认）或「复制」；同名自动追加 ` (2)`、` (3)`，不覆盖已有文件；逐项显示进度与失败原因，可重试。
- **归档记录管理**：归档面板中每条记录可「移到回收站」或「放回原本的位置」（恢复原文件名；原位置已有同名文件时拒绝覆盖）；归档根目录默认取系统下载目录，可在设置中更换并立即生效。

### 5. 元数据解析

- **ffprobe 可用时**：时长、分辨率、帧率、视频编码/码率/像素格式/色彩空间/旋转、音频编码/采样率/声道/位深/码率、容器、轨道列表（类型、编码、语言、声道、采样率、默认轨）、内嵌字幕轨、内嵌封面、章节与全部标签。
- **内置纯 JS 解析器**（ffprobe 缺失时自动降级，`src/lib/probe-script.js`）：按格式逐字节解析，只读取必要区块，不整文件读入内存。覆盖 MP3（ID3v2/v1、APE）、FLAC（Vorbis Comment/PICTURE）、WAV（RIFF INFO）、Ogg（Vorbis/Opus）、MP4/MOV/M4V/M4A（iTunes `ilst`）、MKV/WebM（EBML/Tags/Chapters）、AVI、FLV、ASF/WMV/WMA、MPEG-TS。界面会标注「内置解析器 · 部分字段缺失」，不伪造数据。
- **统一标签**：标题、歌手/演员、专辑、专辑艺术家、年份、流派、曲目号、注释、作曲、内嵌歌词（ID3 USLT / TXXX:LYRICS / Vorbis LYRICS / MP4 ©lyr / MKV LYRICS）与外挂同名 `.lrc`。
- **外挂字幕**：查找与媒体同目录、同主名的 `.srt / .ass / .ssa / .vtt`（也接受 `主名.语言.字幕`）。
- **查找顺序**：`FFMPEG_PATH` / `FFPROBE_PATH` → `ffmpeg-static` / `ffprobe-static` → 系统 `PATH` → 常见安装目录 → `<数据目录>/bin/`。装好后无需重启，在「设置」中点击「重新检测 ffmpeg」即可。

### 6. 播放

- **视频**：播放/暂停（点击画面也可）、进度拖动、0.5×–2× 倍速、音量/静音、全屏（按钮或双击画面）、音轨切换、字幕开关、从本机加载 `.srt/.ass/.ssa/.vtt/.lrc`、当前帧 PNG 截图（原始分辨率）。
- **音轨切换**：选择原始音轨以外的轨道时，由 ffmpeg 把目标音轨实时转码为 AAC/fMP4，经独立 `<audio>` 与画面同步；暂停、拖动、倍速、音量联动，漂移自动校正。
- **字幕统一为 WebVTT**：外挂 SRT/ASS/SSA/VTT 服务端或浏览器内存中转换；内嵌文本字幕由 ffmpeg 提取后转换；PGS/VobSub 等图形字幕会明确提示无法转文本。
- **音频**：封面展示、上一首/下一首、列表循环/单曲循环/随机播放/顺序播放、**LRC 同步歌词**（外挂优先、其次内嵌；按时间高亮并滚动居中，点击歌词行跳转）。
- **播放进度记忆**：播放中每 3 秒、暂停/拖动/切歌/关闭时写入索引；重新打开自动续播；播放超过 98% 后进度清零。
- **快捷键**：`空格` 播放/暂停，`←/→` ±5 秒，`↑/↓` 音量 ±5%，`M` 静音，`F` 全屏（视频），`P/N` 上一首/下一首，`Esc` 关闭弹层。

### 7. 自由裁剪工作台

- **入口**：解析结果、下载任务或本地媒体卡片的「自由裁剪」。独立工作台页面，不依赖浏览器或网页容器。
- **页签**：画面裁剪 / AI 去水印。
- **三种模式**：画面 + 片段、仅切片段、整段导出。
- **画面选区**：在预览上拖动框选，8 个手柄微调，可锁定原始宽高比、按像素输入输出宽高、重置为整幅画面。
- **时间选区**：时间轴双柄调整保留片段，支持精确到 0.01 秒的起止时间输入、「设为起点 / 设为终点」、「播放选区」与播放头。
- **导出规格**：按裁剪尺寸（自定义）、4K · 120帧（3840×2160）、4K · 60帧、1080P · 60帧；帧率可选保持源帧率 / 24 / 25 / 30 / 60 / 120 fps；画质 CRF 18 / 20 / 23；音频可选 AAC 192k、保留原音轨、MP3 192k、静音。输出 H.264 MP4（音频文件输出 M4A/MP3），按所选规格缩放并补边，不拉伸变形。
- **安全**：只写新文件，不覆盖原片；输出目录可选；成品自动解析入库，可预览或播放。
- **预览**：优先使用可播放的 H.264/AVC 格式；元数据加载后不重建编辑器 DOM，播放中不会销毁 `<video>`；任务进行中只更新任务条。

### 8. AI 去水印 / 智能清理（本地离线）

- **类型**：去字幕 / 去水印；在预览上拖动橙色框选区域。
- **处理方式**：AI 智能修复（推荐，自动选择）、边缘插值修复（delogo）、局部模糊遮盖、纯色遮盖。
- **参数**：扩边修复（0–24）、降噪（关闭 / 轻度 / 较强）、修复后细节增强（锐化）。
- **字幕轨剥离**：可移除可剥离的内嵌文本字幕轨或外挂字幕。
- 全部由本机 ffmpeg 完成像素处理，不调用云端模型、不上传素材；被完全遮挡的真实纹理不保证还原。

### 9. 媒体工具（右侧抽屉 → 工具）

- **提取音轨**：MP3（128/192/256/320 kbps，写 ID3v2.3）、WAV（PCM 16-bit）、FLAC（无损）、M4A/AAC（128/192/256 kbps）；多音轨文件可选任意一条音频轨。
- **裁剪片段**：起止时间支持秒数或 `mm:ss` / `hh:mm:ss`。复制流模式（`-c copy`）快速无损、起点对齐最近关键帧；重新编码模式（H.264 CRF 20 + AAC 192k）精确到帧。
- **缩略图**：指定时间点截帧，最长边 1280px，保存 JPG。
- **波形图**：生成指定尺寸的 PNG 波形图。
- 任务队列串行执行，实时进度；可取消排队或运行中的任务；完成的产物可预览、导出到本地或删除到回收站。

### 10. 导出与数据目录

- **导出格式**：JSON（完整结构化数据）或 CSV（RFC 4180 转义、UTF-8 BOM、中文列名，Excel 可直接打开）。
- **导出范围**：当前视图（整库 / 视频 / 音频 / 收藏 / 搜索结果 / 文件夹筛选 / 最近播放）或单个文件；桌面版使用系统「另存为」对话框保存。
- **数据目录**（默认 `%APPDATA%\MeowParse\data`，或 `--data-dir` 指定）：`media-scope.db`（索引）、`covers/`、`thumbs/`、`frames/`、`output/`、`exports/`、`downloads/`、`link-thumbs/`、`link-results.json`、`settings.json`。

### 11. 界面、主题与语言

- **布局**：左侧导航与本地归档｜解析工作台 / 媒体库 / 播放舞台｜底部常驻播放条｜右侧滑出抽屉（详情、歌词、工具、下载、任务）｜独立裁剪工作台。
- **主题**：浅色主题 / 黑色主题 / 跟随系统，切换立即生效并持久化。
- **语言**：简体中文 / English，切换立即生效并保存到 `settings.json`。
- **状态反馈**：空状态引导、扫描进度、解析进度、错误原因、Toast 提示；解析失败不阻塞其余内容。

### 12. 隐私与安全设计

1. **默认仅回环监听**：`127.0.0.1`，不对外绑定；无遥测、无 CDN、无外部字体、无更新检查。
2. **目录授权 + 不透明令牌**：媒体列表只下发随机 token，不提供按任意路径读取的接口；逐段拒绝 `..`、盘符、NTFS 数据流、保留设备名与非法字符，`realpath` 后确认仍位于已授权根内。
3. **Host 校验**：拒绝非回环 Host，防御 DNS rebinding；响应带 `X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`Cross-Origin-Resource-Policy: same-origin`。
4. **不覆盖**：输出文件名由服务端生成并做重名探测；输出目录要求已存在、是目录、可写。
5. **子进程安全**：ffmpeg/ffprobe/yt-dlp 一律以参数数组 `spawn`，不经 shell 拼接；时长、格式、码率、起止时间做白名单与范围校验。
6. **链接安全**：`probe`、`download` 与封面代理校验 URL，只允许公网 http/https，拒绝回环、内网、链路本地与云元数据地址；仅下载用户显式输入的链接。
7. **Electron 安全**：`contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`；preload 只暴露最小 IPC；导航仅允许同源，新窗口交给系统浏览器。

---

## 二、快速开始

### Windows 便携版（推荐）

1. 解压 `MeowParse-1.0.0-Portable-win-x64.zip` 到任意目录（路径可含中文/空格），不要在压缩包预览窗口中直接运行。
2. 双击 `MeowParse-win-x64\MeowParse.exe`，以独立应用窗口打开桌面界面。
3. 随包已内置 `resources\bin\ffmpeg.exe`、`ffprobe.exe`、`yt-dlp.exe`，解析、处理与链接下载开箱即用。
4. 数据目录：`%APPDATA%\MeowParse\data`（首次启动自动创建）；可用 `--data-dir <目录>` 指定。
5. 交付包为全新默认状态：不包含用户设置、任务记录、媒体文件、下载文件或缓存。

| 参数 | 说明 |
| --- | --- |
| `MeowParse.exe` | 打开桌面窗口（默认） |
| `MeowParse.exe --data-dir <目录>` | 指定数据目录 |
| `MeowParse.exe --smoke` | 无界面自检：拉起后端并检查界面资源后退出 |
| `MeowParse.exe --disable-gpu` | 显卡驱动异常时禁用 GPU 加速 |

### 源码运行（命令行 Web 版）

环境要求：**Node.js ≥ 22.5**（使用内置 `node:sqlite`）。无需 `npm install`。

```bash
node bin/media-scope.js
# 或
npm start
```

启动后终端打印访问地址（默认 `http://127.0.0.1:8765`）并自动打开系统浏览器。桌面界面位于 `/desktop/index.html`，命令行版默认打开经典三栏界面 `/`。

| 命令 | 说明 |
| --- | --- |
| `node bin/media-scope.js` | 默认在 `127.0.0.1:8765` 启动并自动打开浏览器 |
| `node bin/media-scope.js --port 9000` | 指定端口（只绑定 127.0.0.1） |
| `node bin/media-scope.js --no-open` | 不自动打开浏览器 |
| `node bin/media-scope.js --data-dir D:\MeowParseData` | 指定索引、封面、导出与默认输出目录 |
| `node bin/media-scope.js --help` / `--version` | 查看帮助 / 版本号 |
| `npm run desktop` | 使用本机 Electron 运行桌面版（`electron . --window`） |

### ffmpeg / ffprobe

应用对两者的依赖是分级的，缺失任何一项都不会崩溃：

| 组件 | 可用时 | 缺失时 |
| --- | --- | --- |
| `ffprobe` | 完整、权威的技术参数与轨道信息 | 自动降级为内置纯 JS 解析器，界面标注「部分字段缺失」并写入警告；播放、外挂字幕、歌词不受影响 |
| `ffmpeg` | 提取音轨、裁剪、缩略图、波形图、内嵌字幕提取、备用音轨转码、去水印/去字幕、图文合成视频与实况动图 | 上述处理功能给出清晰提示并保持其他功能可用 |

Windows 便携版已内置两者。源码运行时安装方式：`winget install --id Gyan.FFmpeg -e`，或把 `ffmpeg.exe` / `ffprobe.exe` 放入 `<数据目录>/bin/`，然后在「设置」中点击「重新检测 ffmpeg」。

---

## 三、目录结构

```text
MeowParse-1.0.0/
├─ package.json                  # 版本 1.0.0；零运行时依赖；scripts 见「测试」
├─ README.md / LICENSE / GITHUB_PUBLISHING.md
├─ bin/
│  └─ media-scope.js             # 单命令入口：参数解析、装配服务、打开浏览器、优雅退出
├─ electron/
│  ├─ main.cjs                   # Electron 主进程：窗口、菜单、IPC、内嵌本地服务
│  ├─ preload.cjs                # contextBridge 最小暴露（pickFolder/saveFile/openPath/showItemInFolder/getInfo）
│  ├─ MediaScopeLauncher.cs      # Windows 启动器源码（.NET，自检运行时、写日志、透传参数）
│  ├─ MeowParse.exe              # 已编译启动器（文件版本 1.0.0.0，内嵌应用图标）
│  └─ icon.ico / icon.png
├─ src/
│  ├─ lib/
│  │  ├─ http.js                 # 零依赖路由/中间件 + Host 校验/安全头/CORS
│  │  ├─ static.js               # 静态资源（防穿越、MIME）
│  │  ├─ paths.js                # PathGuard：授权根、realpath 越界校验、不透明 token、输出目录校验
│  │  ├─ db.js                   # SQLite：node:sqlite → Python sqlite3 桥 → JSON 兜底
│  │  ├─ ffmpeg.js               # ffmpeg/ffprobe 定位、版本探测、安装指引
│  │  ├─ spawn.js                # 子进程封装：管道优先，受限环境退回文件重定向
│  │  ├─ probe.js                # ffprobe 适配：JSON → 统一内部结构
│  │  ├─ probe-script.js         # 内置降级解析器（MP3/FLAC/WAV/OGG/MP4/MKV/AVI/FLV/ASF/TS/…）
│  │  ├─ subtitles.js            # 外挂字幕/歌词查找；SRT/ASS/SSA→WebVTT；LRC 解析
│  │  ├─ library.js              # 扫描/增量索引/解析编排/封面落盘/查询/收藏/进度/历史
│  │  ├─ media.js                # Range 流、封面、内嵌字幕提取、备用音轨转码流
│  │  ├─ jobs.js                 # 处理任务队列、进度解析、防覆盖命名
│  │  ├─ smart-clean.js          # 去水印/去字幕滤镜链（修复/模糊/遮盖/降噪/锐化/去字幕轨）
│  │  ├─ archive.js              # 拖入归档、移动/复制、回收站/还原、首帧提取
│  │  ├─ export.js / export-copy.js  # JSON/CSV 导出与副本导出
│  │  ├─ settings.js             # 主题、语言、归档目录/方式持久化与白名单校验
│  │  ├─ trash.js                # 系统回收站封装（Electron shell.trashItem / 平台回退）
│  │  ├─ douyin.js               # 抖音内置签名解析、图文/实况归一化
│  │  ├─ link-parser.js          # yt-dlp 定位、探测、下载队列、图文/实况合成、归档入库
│  │  ├─ link-audit.js           # 解析校验步骤记录（不含敏感值）
│  │  └─ vendor/abogus.mjs       # 抖音签名库（MIT，许可证同目录）
│  ├─ routes/
│  │  ├─ api.js                  # 媒体库、播放、处理、任务、导出、回收站
│  │  ├─ links.js                # 链接解析、下载任务、结果持久化、封面代理
│  │  └─ archive.js              # 归档配置、拖入归档、归档记录移除/还原
│  └─ web/
│     ├─ index.html / styles.css / js/{app.js, util.js, subtitles.js, media-core.js}   # 经典三栏界面 + 浏览器版解析核心
│     └─ desktop/
│        ├─ index.html / desktop.css / app.js / editor.js / i18n.js / cut-geometry.js
│        ├─ css/{studio.css, cleanup.css, polish.css}
│        └─ app-icon.png / app-icon-128.png
├─ assets/                       # 图标源图
├─ tests/                        # 自动化测试与合成夹具（tests/fixtures）
└─ tools/
   ├─ package-apps.cjs           # 打包：Windows 便携版
   ├─ build-web-core.cjs         # 由 Node 解析器生成浏览器版 media-core.js
   ├─ make-fixtures.cjs          # 合成测试夹具（需要 ffmpeg）
   ├─ make-app-icon.py           # 应用图标生成
   ├─ smoke-local.cjs            # 本地冒烟：归档 → 入库 → 裁剪 → 入库
   └─ test-editor-geometry.cjs   # 裁剪选区/时间轴几何
```

---

## 四、HTTP API 概览

所有响应为 JSON（流/字幕/图片/产物除外），错误格式统一为 `{ "ok": false, "error": { "code": "...", "message": "中文说明" } }`。

### 媒体库与播放（`src/routes/api.js`）

| 方法与路径 | 作用 |
| --- | --- |
| `GET /api/health` | 应用版本、数据库、ffmpeg/ffprobe 状态、数据目录、默认输出目录 |
| `GET /api/settings` · `PUT /api/settings` | 读取 / 更新主题、语言、归档目录与方式 |
| `POST /api/system/rescan-ffmpeg` | 重新检测 ffmpeg/ffprobe |
| `GET /api/roots` · `POST /api/roots` · `DELETE /api/roots/:id` | 列出 / 添加 / 移除媒体目录（移除只清索引，不删文件） |
| `GET /api/roots/browse?path=` | 目录浏览器 |
| `POST /api/scan` · `GET /api/scan/:id` | 启动增量扫描 / 查询进度与结果 |
| `GET /api/media` · `GET /api/media/:id` | 列表（搜索/筛选/排序）与单文件详情 |
| `GET /api/facets` · `GET /api/summary` | 筛选维度与统计 |
| `POST /api/media/:id/favorite` · `/progress` · `/played` | 收藏 / 保存进度 / 记录播放 |
| `GET /api/history` · `DELETE /api/history` | 播放历史 / 清空 |
| `GET /api/stream/:token` | 原始媒体 Range 流 |
| `GET /api/cover/:token` · `GET /api/media/:id/frame` | 内嵌封面 / 首帧缩略图 |
| `GET /api/audio-track/:token?track=N&t=秒` | 备用音轨转码为 AAC/fMP4 |
| `GET /api/subtitle/:token?kind=sidecar\|embedded` | 外挂字幕转 WebVTT / 内嵌字幕提取 |
| `GET /api/lyrics/:id` | LRC（外挂优先）或内嵌歌词 |
| `POST /api/jobs/extract-audio` · `/trim` · `/thumbnail` · `/waveform` · `/smart-clean` · `/cut` | 创建处理任务（提取音轨、裁剪、缩略图、波形图、去水印/去字幕、裁剪台导出） |
| `GET /api/jobs` · `GET /api/jobs/:id` · `DELETE /api/jobs/:id` · `DELETE /api/jobs` | 处理任务列表 / 状态 / 取消 / 清空记录 |
| `POST /api/jobs/:id/export` · `/trash` · `POST /api/jobs/trash-finished` | 任务产物导出副本 / 移入回收站 / 批量清理已结束任务 |
| `POST /api/media/ingest` | 把指定文件解析入库 |
| `POST /api/media/:id/export` · `/trash` · `POST /api/media/trash-batch` | 媒体导出副本 / 移入回收站 / 当前列表批量移入回收站 |
| `GET /api/output?path=` | 预览本工具生成的产物 |
| `POST /api/export` · `GET /api/export/columns` | 导出 JSON/CSV 与列定义 |

### 链接解析与下载（`src/routes/links.js`）

| 方法与路径 | 作用 |
| --- | --- |
| `GET /api/links/status` · `POST /api/links/rescan` | yt-dlp 状态 / 重新检测 |
| `POST /api/links/probe` | 解析链接或分享文本 → 标题、作者、站点、时长、封面、清晰度/音质选项、校验步骤 |
| `GET /api/links/results` · `DELETE /api/links/results/:id` | 持久化的解析结果 / 移除 |
| `POST /api/links/refresh` · `GET /api/links/result-thumb/:name` | 刷新过期结果 / 结果封面缓存 |
| `POST /api/links/results/:id/cover` | 提取并保存封面图片 |
| `POST /api/links/download` · `POST /api/links/queue` | 创建下载任务（视频/音频/图文图片/实况/动态视频） |
| `GET /api/links/tasks` · `GET /api/links/tasks/:id` · `DELETE /api/links/tasks/:id` · `DELETE /api/links/tasks` | 下载任务列表 / 状态 / 取消或移除 / 清空记录 |
| `POST /api/links/tasks/:id/export` · `/trash` · `/ingest` · `POST /api/links/tasks/trash-finished` | 任务产物导出副本 / 移入回收站 / 入库 / 批量清理 |
| `GET /api/links/preview/:id` | 预览已下载的源文件 |
| `GET /api/links/thumb?url=` · `GET /api/links/sites` | 封面代理 / 常见站点中文名 |

### 归档（`src/routes/archive.js`）

| 方法与路径 | 作用 |
| --- | --- |
| `GET /api/archive/state` · `POST /api/archive/config` | 归档状态 / 更新归档目录、方式、主题、语言 |
| `POST /api/archive/files` · `POST /api/archive/local` | 批量归档本地文件（移动/复制） |
| `POST /api/archive/remove` | 归档记录移除：`trash` 移入回收站 / `restore` 放回原位置 |
| `POST /api/archive/from-download` | 下载完成后归档 |
| `GET /api/archive/frame/:name` | 归档首帧缩略图 |

---

## 五、测试

```bash
npm run fixtures         # 先生成合成夹具 fixtures/library（需要 ffmpeg；部分测试依赖它）
npm test                 # 核心 API 与处理管线端到端（api.e2e.cjs）
npm run test:core        # 浏览器版解析核心与 Node 版逐字段一致（web-core.test.cjs）
npm run test:links       # yt-dlp 定位、URL 校验、探测/下载/取消（离线模拟）
npm run test:links:api   # 链接解析 API 离线断言（LINKS_ONLINE=1 增加在线断言）
npm run test:features    # 主题/归档/首帧/解析审计/下载队列/品牌统一
npm run test:desktop     # 主进程（electron 桩）：后端、IPC、打包布局
npm run test:desktop:ui  # 桌面界面逻辑（DOM 桩 + 真实后端）
npm run test:editor      # 裁剪选区/时间轴几何
npm run test:douyin      # 抖音归一化、自动入库、自由裁剪（MEOWPARSE_LIVE=1 实测在线作品）
npm run test:archive     # 归档移除/还原、裁剪台返回与预设、图文作品
npm run test:live        # 实况动图、统一任务、导出/回收站、智能清理
npm run test:slideshow   # 图文作品视频合成取图完整性、中英文语言设置
npm run test:tasks       # 任务批量清理（仅记录 / 记录 + 回收站）
npm run test:media       # 卡片删除、单张/部分图片保存、AI 清理界面、内存/流式守卫
npm run test:recycle     # 当前列表批量删除到回收站、历史孤儿记录安全
```

- `tests/fixtures/` 为脚本合成的测试素材（`node tools/make-fixtures.cjs` 可重新生成，需要 ffmpeg）。
- 部分测试需要 `FFMPEG_PATH`（例如 `test:archive`、`test:live` 的处理路径）或网络（`test:douyin` 的在线探测、`test:links:api` 的在线断言），按脚本头部说明设置。
- `tests/ui.e2e.cjs` 是基于无头 Edge/Chromium + CDP 的可选浏览器界面脚本，不属于应用运行依赖。

---

## 六、已知限制

1. **播放取决于浏览器/系统解码能力**：MP4(H.264/AAC)、WebM(VP8/VP9+Opus/Vorbis)、MP3、WAV、Ogg、FLAC、M4A 通常可直接播放；AVI、WMV、FLV、MPEG-TS、部分 MKV 编码组合、HEVC 等可能无法直接播放，但不影响解析、导出与 ffmpeg 处理。
2. **内置降级解析器是尽力而为**：缺少 ffprobe 时少数字段可能缺失或为估算值，界面会明确标注。放入 ffprobe 后重新扫描即可获得完整数据。
3. **图形字幕**（PGS/VobSub/DVB）不能转为文本 WebVTT，请改用外挂字幕；内嵌 ASS 仅保留文本与换行。
4. **外挂字幕/歌词**仅查找与媒体同目录同主名的文件；浏览器本地加载的字幕限于 `.srt/.ass/.ssa/.vtt/.lrc`。
5. **裁剪复制流模式**起点会对齐到最近关键帧，输出可能比请求区间略长；需要帧级精确请使用重新编码。4K120 等规格需要源素材与机器性能允许。
6. **AI 去水印/去字幕是本地离线像素修复**（扩边修复、插值、模糊、遮盖、降噪、锐化），不调用云端大模型；被完全遮挡的真实纹理不保证还原。
7. **站点可用性**：任何站点改版、反爬升级、需要登录 Cookie、会员或地区限制的内容都可能解析/下载失败；界面不提供 Cookie 导入。DRM 保护内容不会被绕过。请只下载你有权保存的内容。
8. **任务状态在内存中**：下载任务列表重启后清空，已下载的文件仍在 `downloads` 并已索引；正在下载的任务会被中止。
9. **索引引擎**：首选 Node 内置 `node:sqlite`（Node ≥ 22.5）；更低版本会尝试 Python 3 的 sqlite3，再退到 JSON 文件兜底。

---

## 七、第三方说明

| 组件 | 说明 |
| --- | --- |
| 本项目 | MIT License，Copyright (c) 2026 Czz |
| `src/lib/vendor/abogus.mjs` | 抖音签名库，MIT，许可证见同目录 `abogus.LICENSE` |
| yt-dlp | Unlicense（公共领域），随 Windows 便携版内置，负责通用站点解析与下载 |
| FFmpeg / ffprobe | LGPL/GPL，随 Windows 便携版内置；源码运行时由用户自行安装或放入数据目录 `bin/` |
| Electron | MIT，桌面版运行时 |

前端无外部字体、图标或 CDN，所有图标为内联 SVG；项目没有任何 npm 运行时依赖。下载相关的网络访问完全由 yt-dlp 或内置抖音签名引擎发起，本地服务默认只监听 `127.0.0.1`。

---

## 八、打包与分发

```powershell
# 生成 Windows 便携版（产物输出到 release/）
node tools/package-apps.cjs --electron <electron.exe 所在目录> --ffmpeg <含 ffmpeg.exe / ffprobe.exe 的目录> --ytdlp <yt-dlp.exe 路径>

# 只生成不含 Electron 运行时的应用目录（不复制运行时）
node tools/package-apps.cjs --skip-electron
```

产物：

| 文件 | 说明 |
| --- | --- |
| `release/MeowParse-Portable-win-x64.zip` | Windows 10/11 x64 便携目录版：`MeowParse.exe` + `resources/{app, electron, bin}` |

- 修改 `src/lib/probe-script.js` 或 `src/lib/subtitles.js` 后先运行 `node tools/build-web-core.cjs` 重新生成浏览器版解析核心。
- 修改启动器后重新编译：`csc /nologo /target:winexe /optimize+ /codepage:65001 /win32icon:electron\icon.ico /r:System.Windows.Forms.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /out:electron\MeowParse.exe electron\MediaScopeLauncher.cs`。
- 修改图标后运行 `python tools/make-app-icon.py`。
- 打包脚本不依赖网络，仅使用本机 Electron 运行时与 Node 内置能力；`--ffmpeg` 会把该目录下的 `ffmpeg.exe` / `ffprobe.exe` 复制到 `resources/bin`。
