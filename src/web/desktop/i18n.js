/* MeowParse — lightweight UI localization layer.
 * Chinese is the source language; English is applied to known UI strings and
 * common dynamic patterns. User content (titles/descriptions) is never replaced.
 */
(() => {
  'use strict';
  const VALID = ['zh-CN', 'en-US'];
  const EN = {
    'MeowParse · 链接解析与剪辑': 'MeowParse · Link Studio',
    '解析 · 下载 · 自由剪辑': 'Parse · Download · Edit',
    '链接解析': 'Link Parser',
    '全部媒体': 'All Media',
    '视频': 'Videos',
    '音频': 'Audio',
    '我的收藏': 'Favorites',
    '最近播放': 'Recently Played',
    '本地归档': 'Local Archive',
    '拖入视频或音乐': 'Drop video or audio',
    '自动归档到同名文件夹，并解析入库': 'Archive into a matching folder and add to library',
    '正在检测…': 'Checking…',
    '归档目录读取中…': 'Loading archive folder…',
    '设置': 'Settings',
    '浅色': 'Light',
    '深色主题': 'Dark theme',
    '浅色主题': 'Light theme',
    '黑色主题': 'Black theme',
    '跟随系统': 'Follow system',
    '任务': 'Tasks',
    '添加文件夹': 'Add folder',
    '正在扫描…': 'Scanning…',
    '粘贴链接，': 'Paste a link,',
    '解析 · 裁剪 · 收藏': 'Parse · Edit · Save',
    '支持抖音、哔哩哔哩、YouTube 等站点。抖音由内置签名引擎直接验证；复制分享文案也可识别。': 'Supports Douyin, Bilibili, YouTube and more. Douyin is verified by the built-in signing engine; copied share text also works.',
    '开始解析': 'Parse',
    '试试：': 'Try:',
    '抖音作品': 'Douyin post',
    '哔哩哔哩': 'Bilibili',
    '正在检测解析引擎…': 'Checking parser engine…',
    '引擎设置': 'Engine settings',
    '正在解析…': 'Parsing…',
    '最近解析': 'Recent results',
    '结果已保存在本机，可直接下载、裁剪或归档；过期链接点「重试」即可刷新。': 'Results are saved locally. Download, edit or archive them; use Retry if a link expires.',
    '清空记录': 'Clear history',
    '第一条解析结果会出现在这里': 'Your first result will appear here',
    '解析成功后可预览封面、读取标题 / 作者 / 时长 / 清晰度，复制直链并直接开始裁剪。': 'Preview the cover, read title / author / duration / resolution, copy the direct link and start editing.',
    '名称 A→Z': 'Name A→Z',
    '最近添加': 'Recently added',
    '时长最长': 'Longest first',
    '文件最大': 'Largest first',
    '按歌手': 'By artist',
    '返回媒体库': 'Back to library',
    '自由裁剪': 'Free crop',
    '未在播放': 'Not playing',
    '选择一首歌或一段视频开始': 'Choose a song or video to start',
    '详情': 'Details',
    '歌词': 'Lyrics',
    '工具': 'Tools',
    '下载': 'Downloads',
    '松开，归档并解析': 'Drop to archive and parse',
    '每个文件自动生成同名文件夹并归档，随后在软件内解析': 'Each file gets a matching folder and is parsed in the app',
    '正在归档': 'Archiving',
    '外观主题': 'Appearance',
    '界面语言': 'Language',
    '语言': 'Language',
    '简体中文': '简体中文',
    '中文界面': 'Chinese interface',
    'English interface': 'English interface',
    '语言切换立即生效并保存；下次启动继续使用所选语言。': 'Language changes immediately and is saved for next launch.',
    '明亮、清爽的默认外观': 'Bright, clean default appearance',
    '低亮度深色界面，适合夜间': 'Low-light dark interface for night use',
    '随系统外观自动切换': 'Follow the system appearance',
    '切换立即生效并保存；下次启动继续使用所选主题。': 'Changes apply immediately and are saved for next launch.',
    '文件自动归档': 'Automatic archiving',
    '归档根目录': 'Archive folder',
    '浏览…': 'Browse…',
    '默认使用系统下载目录。更换后立即生效，拖拽归档与「下载并归档」都会使用新目录。': 'Uses the system Downloads folder by default. Changes apply immediately to dropped files and Download & archive.',
    '拖入后的处理方式': 'Action after dropping',
    '移动': 'Move',
    '复制': 'Copy',
    '把源文件移入同名文件夹（默认）': 'Move the source into a matching folder (default)',
    '保留源文件，另存一份到归档目录': 'Keep the source and save a copy to the archive folder',
    '当前归档路径：': 'Current archive path:',
    '保存归档设置': 'Save archive settings',
    '选择文件归档': 'Choose files to archive',
    '打开归档目录': 'Open archive folder',
    '解析组件': 'Parser components',
    '版本': 'Version',
    '解析引擎': 'Parser engine',
    '数据库': 'Database',
    '数据目录': 'Data folder',
    '默认输出目录': 'Default output folder',
    '打开数据目录': 'Open data folder',
    '打开输出目录': 'Open output folder',
    '重新检测 ffmpeg': 'Recheck ffmpeg',
    '关闭': 'Close',
    '取消': 'Cancel',
    '保存': 'Save',
    '保存作品': 'Save post',
    '保存作品（图片 / 视频）': 'Save post (images / video)',
    '查看图集': 'View gallery',
    '查看图集（': 'View gallery (',
    '加入下载队列': 'Add to downloads',
    '下载并归档': 'Download & archive',
    '下载并归档': 'Download & archive',
    '导出到本地': 'Export to local',
    '导出视频到本地': 'Export video to local',
    '导出图片作品到本地': 'Export image post to local',
    '导出动态视频到本地': 'Export dynamic video to local',
    '导出实况动图到本地': 'Export live photos to local',
    '复制标题': 'Copy title',
    '复制链接': 'Copy link',
    '复制直链': 'Copy direct link',
    '标题': 'Title',
    '链接': 'Link',
    '来源': 'Source',
    '归档': 'Archive',
    '重试': 'Retry',
    '重试解析': 'Retry parse',
    '移除': 'Remove',
    '移除记录': 'Remove record',
    '删除记录': 'Delete record',
    '一键删除': 'Delete',
    '提取封面': 'Extract cover',
    '提取文案': 'Extract caption',
    '保存当前图': 'Save this image',
    '选择要保存的图片': 'Choose images to save',
    '全选': 'Select all',
    '全不选': 'Select none',
    '删除': 'Delete',
    '导出': 'Export',
    '批量清理': 'Bulk cleanup',
    '暂无已结束任务': 'No finished tasks',
    '清除任务记录': 'Clear task history',
    '清除记录与文件': 'Clear records & files',
    '一键清除任务记录': 'Clear task history',
    '一键清除记录与文件': 'Clear records & files',
    '只清除已结束任务记录，不会删除文件；运行中的任务保留。': 'Only removes finished task records; files are kept and running tasks continue.',
    '把已结束任务的文件移入系统回收站（可恢复），并清除记录；运行中的任务保留。': 'Moves finished task files to the Recycle Bin (recoverable), removes their records and leaves running tasks alone.',
    '「清除记录与文件」会把已完成任务的输出文件移入系统回收站，可从回收站恢复；运行中的任务不会被中断。': '“Clear records & files” moves finished task outputs to the Recycle Bin (recoverable); running tasks are not interrupted.',
    '「一键清除记录与文件」会把已完成任务的输出文件移入系统回收站，可从回收站恢复；运行中的任务不会被中断。': '“Clear records & files” moves finished task outputs to the Recycle Bin (recoverable); running tasks are not interrupted.',
    '没有可清除的任务记录': 'No finished task history to clear',
    '删除到回收站': 'Move to Recycle Bin',
    '移入回收站': 'Move to Recycle Bin',
    '导出任务产物到本地': 'Export task output to local',
    '在文件夹中显示': 'Show in folder',
    '打开位置': 'Open location',
    '播放': 'Play',
    '取消': 'Cancel',
    '重新入库': 'Re-ingest',
    '下载任务': 'Download tasks',
    '处理任务': 'Processing tasks',
    '暂无裁剪或清理任务。': 'No crop or cleanup tasks.',
    '还没有下载任务。': 'No download tasks yet.',
    '回到链接解析工作台粘贴链接，选择清晰度后即可下载。': 'Go back to Link Parser, paste a link, choose a quality and download.',
    '下载完成后自动解析入库，可播放或直接自由裁剪；图文作品在任务中保留为“图片”或“视频格式”。': 'Completed downloads are added to the library and can be played or edited. Image posts remain as “images” or “video format”.',
    '解析新链接': 'Parse a new link',
    '导出到本地': 'Export to local',
    '在文件夹中显示': 'Show in folder',
    '已完成': 'Done',
    '排队中': 'Queued',
    '下载失败': 'Download failed',
    '已取消': 'Canceled',
    '已完成': 'Done',
    '保存图文作品': 'Save image post',
    '保存格式': 'Save format',
    '保存为视频格式': 'Save as video',
    '原始图片': 'Original images',
    '视频格式': 'Video format',
    '实况动图': 'Live photos',
    '画面动态': 'Motion',
    '视频画面': 'Video frame',
    '每张停留': 'Time per image',
    '使用作品背景音乐': 'Use post background music',
    '作品未返回背景音乐（视频静音）': 'No background music returned (video muted)',
    '自动 · 推拉 / 横移 / 纵移轮换 + 淡化转场': 'Auto · zoom / pan rotation + fade transitions',
    '缓慢推近（Ken Burns）': 'Slow zoom (Ken Burns)',
    '左右平移': 'Horizontal pan',
    '上下平移': 'Vertical pan',
    '静态图集（不推荐）': 'Static gallery (not recommended)',
    '开始保存': 'Start saving',
    '取消': 'Cancel',
    '自由裁剪工作台': 'Free Crop Studio',
    '临时预览': 'Preview',
    '返回上一级': 'Back',
    '画面 + 片段': 'Frame + clip',
    '仅切片段': 'Clip only',
    '整段导出': 'Export full',
    '画面裁剪': 'Frame crop',
    '音频导出': 'Audio export',
    '在预览上拖动框选': 'Drag on the preview to select',
    '拖动选区或手柄微调': 'Drag selection or handles to adjust',
    '整幅画面（未裁剪）': 'Full frame (not cropped)',
    '整幅画面（裁剪）': 'Full frame (cropped)',
    '重置选区（整幅画面）': 'Reset selection (full frame)',
    '导出参数': 'Export settings',
    '源时长': 'Source duration',
    '导出规格': 'Output preset',
    '按裁剪尺寸（自定义）': 'Crop size (custom)',
    '画质': 'Quality',
    '高画质 · CRF 18': 'High quality · CRF 18',
    '均衡 · CRF 20': 'Balanced · CRF 20',
    '较小文件 · CRF 23': 'Smaller file · CRF 23',
    '音频': 'Audio',
    '保留原音轨': 'Copy original audio',
    '静音（去掉声音）': 'Mute (remove audio)',
    '帧率': 'Frame rate',
    '保持源帧率': 'Keep source FPS',
    '开始裁剪并保存': 'Crop and save',
    '正在提交…': 'Submitting…',
    '处理完成': 'Processing complete',
    '裁剪完成': 'Crop complete',
    '智能清理 · 去字幕 / 水印': 'Smart Cleanup · Subtitles / Watermark',
    'AI 智能去水印 / 去字幕': 'AI Smart Watermark / Subtitle Removal',
    '画面裁剪': 'Frame crop',
    'AI 去水印': 'AI Watermark Removal',
    'AI 智能修复（推荐）': 'AI smart repair (recommended)',
    '扩边修复': 'Edge expansion',
    '降噪': 'Denoise',
    '轻度': 'Light',
    '较强': 'Strong',
    '修复后细节增强（锐化）': 'Detail enhancement after repair (sharpen)',
    '启用': 'Enable',
    '类型': 'Type',
    '去字幕': 'Remove subtitles',
    '去水印': 'Remove watermark',
    '处理方式': 'Method',
    '自动局部修复': 'Automatic local repair',
    '边缘插值修复': 'Edge interpolation',
    '局部模糊遮盖': 'Local blur',
    '纯色遮盖': 'Solid cover',
    '移除可剥离字幕轨（内嵌文本 / 外挂字幕）': 'Remove strippable subtitle tracks (embedded / sidecar)',
    '框选清理区域': 'Select cleanup area',
    '智能清理并保存': 'Clean and save',
    '在预览上拖动橙色框，框住水印区域。': 'Drag the orange box on the preview around the watermark.',
    '在预览上拖动橙色框，框住硬字幕所在区域；整片字幕轨可直接剥离。': 'Drag the orange box around burned-in subtitles; subtitle tracks can be removed directly.',
    '离线局部像素修复（非云端大模型）；被完全遮挡的真实纹理不保证还原。': 'Offline local pixel repair (not a cloud model); completely hidden texture cannot be guaranteed.',
    '类型': 'Type',
    '来源': 'Source',
    '被选中': 'Selected',
    '开始裁剪并保存': 'Crop and save',
    '裁剪宽': 'Crop width',
    '高': 'Height',
    '锁定原始宽高比': 'Lock original aspect ratio',
    '源时长': 'Source duration',
    '设为起点': 'Set start',
    '设为终点': 'Set end',
    '播放选区': 'Play selection',
    '时间选区与画面选区可组合': 'Time and frame selections can be combined',
    '保留片段 ·': 'Keep clip ·',
    '精确时间': 'Exact time',
    '秒': 'sec',
    '开始': 'Start',
    '结束': 'End',
    '最终导出': 'Final output',
    '选择目录': 'Choose folder',
    '4K · 120帧（3840×2160）': '4K · 120 fps (3840×2160)',
    '4K · 60帧（3840×2160）': '4K · 60 fps (3840×2160)',
    '1080P · 60帧（1920×1080）': '1080P · 60 fps (1920×1080)',
    '120 fps（高帧率）': '120 fps (high frame rate)',
    '裁剪只写出新文件，不改原片；完成后自动解析入库，可在媒体库中播放或再次裁剪。4K/120fps 画质取决于源素材，导出时按所选规格编码。': 'Crop writes a new file and leaves the source untouched. The output is added to the library for playback or further editing. 4K/120fps quality depends on the source; encoding follows the selected output settings.',
    '在预览上拖动框选': 'Drag on the preview to select',
    '智能清理': 'Smart cleanup',
    '清理区域': 'Cleanup area',
    '重置选区': 'Reset selection',
    '全屏': 'Fullscreen',
    '返回': 'Back',
    '关闭': 'Close',
    '已完成': 'Completed',
    '已取消': 'Canceled',
    '已入库': 'In library',
    '入库失败': 'Library import failed',
    '正在解析入库…': 'Adding to library…',
    '未入库': 'Not in library',
    '开始裁剪': 'Start crop',
    '开始裁剪并保存': 'Crop and save',
    '裁剪失败': 'Crop failed',
    '裁剪完成并已加入媒体库': 'Crop complete and added to library',
    '已开始裁剪，完成后会自动解析入库': 'Crop started. The output will be added to the library when finished.',
    '已开始智能清理，完成后会自动解析入库': 'Cleanup started. The output will be added to the library when finished.',
    '预览成品': 'Preview output',
    '播放成品': 'Play output',
    '重新提交': 'Submit again',
    '组件设置': 'Component settings',
    '重试': 'Retry',
    '正在裁剪…': 'Cropping…',
    '正在提交…': 'Submitting…',
    '处理中': 'Processing',
    '失败': 'Failed',
    '等待读取媒体时长…': 'Reading media duration…',
    '解析结果': 'Parsed result',
    '解析详情': 'Parse details',
    '简介': 'Description',
    '直链': 'Direct URL',
    '校验过程': 'Verification',
    '下载格式': 'Download formats',
    '页面地址': 'Page URL',
    '发布日期': 'Published',
    '播放量': 'Views',
    '作者 / UP 主': 'Author / uploader',
    '分辨率': 'Resolution',
    '视频编码': 'Video codec',
    '音频编码': 'Audio codec',
    '缩略图来源': 'Thumbnail source',
    '封面已缓存': 'Cover cached',
    '封面 / 开头画面': 'Cover / opening frame',
    '封面 / 开场画面': 'Cover / opening frame',
    '图文作品': 'Image post',
    '实况图文': 'Live image post',
    '实况': 'Live',
    '视频': 'Video',
    '音频': 'Audio',
    '仅音频': 'Audio only',
    '未命名': 'Untitled',
    '未知错误': 'Unknown error',
    '网络错误': 'Network error',
    '解析失败': 'Parse failed',
    '解析成功': 'Parsed',
    '解析已验证': 'Verified',
    '重试解析': 'Retry parse',
    '修改链接': 'Edit link',
    '清空记录': 'Clear history',
    '删除记录': 'Delete record',
    '确认': 'Confirm',
    '确定': 'OK'
  };
  const REGEX = [
    [/^共\s*(\d+)\s*张(?:\s*·\s*实况\s*(\d+)\s*个)?$/, (m) => `${m[1]} images${m[2] ? ` · ${m[2]} live` : ''}`],
    [/^共\s*(\d+)\s*张图片$/, (m) => `${m[1]} images`],
    [/^(\d+)\s*张$/, (m) => `${m[1]} images`],
    [/^(\d+)\s*个实况动图$/, (m) => `${m[1]} live photos`],
    [/^第\s*(\d+)\s*\/\s*(\d+)\s*张$/, (m) => `Image ${m[1]} / ${m[2]}`],
    [/^已选\s*(\d+)\s*\/\s*(\d+)$/, (m) => `Selected ${m[1]} / ${m[2]}`],
    [/^已保存\s*(\d+)\s*张图片$/, (m) => `Saved ${m[1]} images`],
    [/^已保存\s*(\d+)\s*个实况动图$/, (m) => `Saved ${m[1]} live photos`],
    [/^(\d+)\s*个正在处理中$/, (m) => `${m[1]} processing`],
    [/^已归档并解析\s*(\d+)\s*个媒体(.*)$/, (m) => `Archived and parsed ${m[1]} items${m[2] || ''}`],
    [/^已移入回收站：(.*)$/, (m) => `Moved to Recycle Bin: ${m[1]}`],
    [/^已导出到本地：(.*)$/, (m) => `Exported locally: ${m[1]}`],
    [/^已开始裁剪(.*)$/, (m) => `Crop started${m[1] || ''}`],
    [/^已结束\s*(\d+)\s*条，可一键清除$/, (m) => `${m[1]} finished · ready to clear`],
    [/^选区\s*(.+?)\s*·\s*时长\s*(.+?)\s*·\s*成品\s*(.+)$/, (m) => `Selection ${m[1]} · Duration ${m[2]} · Output ${m[3]}`],
    [/^自由裁剪工作台\s*·\s*(.*)$/, (m) => `Free Crop Studio · ${m[1]}`],
    [/^源时长\s*(.*)$/, (m) => `Source duration ${m[1]}`],
    [/^选区\s*(.*)$/, (m) => `Selection ${m[1]}`],
    [/^时长\s*(.*)$/, (m) => `Duration ${m[1]}`],
    [/^最终导出\s*(.*)$/, (m) => `Final output ${m[1]}`],
    [/^保留片段\s*·\s*(.*)$/, (m) => `Keep clip · ${m[1]}`],
    [/^已解析入库：\s*(.*)$/, (m) => `Added to library: ${m[1]}`],
    [/^裁剪完成\s*·\s*已解析入库：\s*(.*)$/, (m) => `Crop complete · Added to library: ${m[1]}`],
    [/^处理完成\s*·\s*已解析入库：\s*(.*)$/, (m) => `Complete · Added to library: ${m[1]}`],
    [/^成品\s*(.*)$/, (m) => `Output ${m[1]}`],
    [/^(.+)\s*·\s*时长\s*(.+)$/, (m) => `${m[1]} · Duration ${m[2]}`]
  ];
  const textOriginals = new WeakMap();
  const attrOriginals = new WeakMap();
  let current = 'zh-CN';
  let observer = null;
  let applying = false;
  let timer = null;
  const ATTRS = ['placeholder', 'title', 'aria-label'];

  function normalize(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  function translateOne(s) {
    if (current !== 'en-US') return s;
    const key = normalize(s);
    if (!key) return s;
    const raw = String(s || '');
    const lead = (raw.match(/^\s*/) || [''])[0];
    const trail = (raw.match(/\s*$/) || [''])[0];
    let out = null;
    if (EN[key] !== undefined) out = EN[key];
    else { for (const [re, fn] of REGEX) { const m = key.match(re); if (m) { out = fn(m); break; } } }
    if (out !== null && out !== undefined) return lead + out + trail;
    return s;
  }
  function applyAttrs(el) {
    if (!el || el.nodeType !== 1) return;
    let store = attrOriginals.get(el);
    if (!store) { store = {}; attrOriginals.set(el, store); }
    for (const attr of ATTRS) {
      if (!el.hasAttribute || !el.hasAttribute(attr)) continue;
      const value = el.getAttribute(attr);
      if (current === 'en-US') {
        if (store[attr] === undefined || value !== translateOne(store[attr])) store[attr] = value;
        const translated = translateOne(store[attr]);
        if (translated !== value) el.setAttribute(attr, translated);
      } else if (store[attr] !== undefined && value !== store[attr]) {
        el.setAttribute(attr, store[attr]);
      }
    }
  }
  function apply(root = document) {
    if (!root || applying) return;
    applying = true;
    try {
      if (current === 'zh-CN') {
        // Restore original Chinese text for nodes we translated.
        if (root.nodeType === 1 || root.nodeType === 9) {
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
          const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
          for (const node of nodes) { const orig = textOriginals.get(node); if (orig !== undefined && node.nodeValue !== orig) node.nodeValue = orig; }
          const elWalker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, null);
          while (elWalker.nextNode()) applyAttrs(elWalker.currentNode);
        }
        document.title = 'MeowParse · 链接解析与自由剪辑';
        return;
      }
      if (root.nodeType === 1 || root.nodeType === 9) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
        const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
        for (const node of nodes) {
          const parent = node.parentElement;
          if (parent && /^(SCRIPT|STYLE|TEXTAREA|CODE|PRE)$/.test(parent.tagName)) continue;
          let orig = textOriginals.get(node);
          const value = node.nodeValue;
          if (orig === undefined || (value !== translateOne(orig) && value !== orig)) orig = value;
          if (orig === value) {
            textOriginals.set(node, value);
            const translated = translateOne(value);
            if (translated !== value) node.nodeValue = translated;
          }
        }
        const elWalker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, null);
        while (elWalker.nextNode()) applyAttrs(elWalker.currentNode);
      }
      document.title = 'MeowParse · Link Studio';
    } finally { applying = false; }
  }
  function setLanguage(lang, { persist = true, notify = false } = {}) {
    current = VALID.includes(lang) ? lang : 'zh-CN';
    try { document.documentElement.lang = current; document.documentElement.setAttribute('data-language', current); } catch { /* ignore */ }
    if (persist) { try { localStorage.setItem('ms.language', current); } catch { /* ignore */ } }
    apply(document);
    if (current === 'en-US') observe();
    else if (observer) { observer.disconnect(); observer = null; }
    if (notify) { try { window.dispatchEvent(new CustomEvent('meowparse:language', { detail: current })); } catch { /* ignore */ } }
    return current;
  }
  function observe() {
    if (observer) observer.disconnect();
    observer = new MutationObserver(() => {
      if (applying || current !== 'en-US') return;
      clearTimeout(timer);
      timer = setTimeout(() => { if (current === 'en-US') apply(document); }, 25);
    });
    observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  function init() {
    let saved = 'zh-CN';
    try { saved = localStorage.getItem('ms.language') || 'zh-CN'; } catch { /* ignore */ }
    setLanguage(saved, { persist: false });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.MeowI18n = { setLanguage, apply: () => apply(document), getLanguage: () => current, translate: translateOne, observe, EN, VALID };
})();
