/* MeowParse 自由裁剪工作台 (editor.js)
   由 app.js 末尾暴露的 window.__mediaScope 驱动；与主界面共用同一状态，无外部依赖。 */
(() => {
  'use strict';
  const api = window.__mediaScope; if (!api) return;
  const S = api.state; const C = window.MeowCut;
  const ic = api.icon, esc = api.esc, clamp = api.clamp, toast = api.toast;
  const byId = (id) => document.getElementById(id);
  const q = (sel, root) => (root || document).querySelector(sel);
  const qa = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const desktop = () => window.mediaScopeDesktop || null;
  const spanOf = (e) => Math.max(0, (Number(e.end) || 0) - (Number(e.start) || 0));
  const outSize = (e) => (e.width && e.height ? C.outputSize(e.width, e.height, e) : null);
  const PRESETS = { '4k120': { width: 3840, height: 2160, fps: 120, label: '4K · 120 fps' }, '4k60': { width: 3840, height: 2160, fps: 60, label: '4K · 60 fps' }, '1080p60': { width: 1920, height: 1080, fps: 60, label: '1080P · 60 fps' } };
  const DEFAULT_CLEAN = { enabled: false, kind: 'watermark', mode: 'auto', x: 0.2, y: 0.7, w: 0.6, h: 0.16, stripSubtitles: true, strength: 0.6, feather: 6, denoise: 'off', sharpen: true, active: false };
  const finalSize = (e) => (e.outputWidth && e.outputHeight ? { w: e.outputWidth, h: e.outputHeight, scaled: true } : outSize(e));
  const precise = (sec) => { const s = Math.max(0, Number(sec) || 0); const m = Math.floor(s / 60); return `${m}:${(s % 60).toFixed(2).padStart(5, '0')}`; };
  const fmtSize = (b) => { if (!isFinite(b) || b <= 0) return '0 B'; const u = ['B', 'KB', 'MB', 'GB']; let v = b, i = 0; while (v >= 1024 && i < u.length - 1) { v /= 1024; i += 1; } return `${i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`; };

  // ---------- host ----------
  function ensureHost() {
    const shell = byId('editorStandalone'); let host = byId('cutEditor');
    if (shell) shell.classList.toggle('hidden', !S.editor);
    if (S.editor && !host) {
      host = document.createElement('div'); host.id = 'cutEditor'; host.className = 'editor';
      (shell ? shell.querySelector('.feature-main') : document.body).appendChild(host);
    }
    return host;
  }
  function disposeSource(e) { try { if (e && e.video) { e.video.pause(); e.video.removeAttribute('src'); e.video.load(); } } catch (_) { /* ignore */ } }
  const closeCutWorkbench = function closeCutWorkbench() {
    const e = S.editor; if (!e) { const h = byId('cutEditor'); if (h) h.innerHTML = ''; const sh = byId('editorStandalone'); if (sh) sh.classList.add('hidden'); return; }
    disposeSource(e);
    if (e.pendingTask && (e.pendingTask.status === 'running' || e.pendingTask.status === 'queued')) {
      fetch('/api/links/tasks/' + encodeURIComponent(e.pendingTask.id), { method: 'DELETE' }).catch(() => {});
    }
    const back = S.editorReturnPage === 'library' || S.editorReturnPage === 'stage' ? S.editorReturnPage : 'parse';
    S.editor = null; renderHost(); api.renderLinkResults(); api.setPage(back);
  };
  function focusToEditor() { const h = byId('editorStandalone'); if (h && h.scrollIntoView) { try { h.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (_) { /* ignore */ } } if (h) h.classList.remove('hidden'); }

  // ---------- source opening ----------
  function baseEditor(fields) {
    return Object.assign({ id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind: '', resultId: null, taskId: null, mediaId: null, title: '', url: '', duration: 0, width: 0, height: 0, /* 裁剪框默认不激活：整幅画面是默认输出，只有用户在视频上拖动才出现选区。 */ cropActive: false, x: 0, y: 0, w: 1, h: 1, aspect: 16 / 9, keep: false, start: 0, end: 0, mode: 'clip', editorTab: 'cut', audioOnly: false, resultFormat: '', audioMode: 'aac', audioBitrate: 192, crf: 20, fps: null, preset: 'custom', outputWidth: null, outputHeight: null, outDir: S.outputDir || (S.health && S.health.defaultOutputDir) || '', job: null, pendingTask: null, state: 'ready', message: '', mediaUrl: '', frameSrc: '', video: null, playhead: 0, _metaApplied: false, mediaError: '', submitting: false, clean: { ...DEFAULT_CLEAN }, _lastRenderKey: '' }, fields);
  }
  /** 选用裁剪预览兼容性最高的 H.264（AVC）格式；HEVC 仍可下载，但不依赖系统 HEVC 解码器来预览。 */
  function pickPreviewFormat(info) {
    const all = (info && info.formats) || [];
    const progressive = all.filter((f) => f && f.url && f.hasVideo && f.acodec && f.acodec !== 'none');
    const score = (f) => ((f.hasWatermark ? 0 : 1) << 28) + ((f.width || 0) * (f.height || 0));
    const h264 = progressive.filter((f) => /^(h264|avc)/i.test(String(f.vcodec || ''))).sort((a, b) => score(b) - score(a));
    if (h264.length) return h264[0];
    const other = progressive.filter((f) => !f.hasWatermark).sort((a, b) => score(b) - score(a));
    return other[0] || progressive[0] || null;
  }
  function openFromResult(resultId) {
    const r = (S.results || []).find((x) => x.id === resultId); if (!r || !r.info) return;
    const info = r.info;
    if (info.isImagePost) { toast('这是图文作品，请用「保存作品」选择图片或视频格式保存', 'info', 3200); return; }
    const e = baseEditor({ kind: 'result', resultId, title: info.title || '', url: r.url, duration: Number(info.duration) || 0, width: Number(info.width) || 0, height: Number(info.height) || 0, end: Number(info.duration) || 0, audioOnly: Boolean(info.isAudioOnly), resultFormat: info.defaultFormat || '', state: 'preparing', message: '正在校验解析结果并准备源文件…' });
    e.aspect = e.width && e.height ? e.width / e.height : 16 / 9;
    S.editor = e; api.setPage('parse'); if (!r.info.isAudioOnly) e.frameSrc = r.localThumbUrl || r.thumbnailUrl || '';
    api.renderLinkResults(); renderHost(); focusToEditor();
    if (!(S.health && S.health.ffmpeg && S.health.ffmpeg.ffmpeg)) { e.state = 'blocked'; e.message = '剪辑需要 ffmpeg。请到设置安装或重新检测 ffmpeg，然后重试。'; renderHost(); return; }
    (async () => {
      try {
        const fresh = await api.refreshResultForCut(r.id); if (S.editor !== e) return;
        e.width = Number(fresh.width) || e.width; e.height = Number(fresh.height) || e.height; e.duration = Number(fresh.duration) || e.duration; e.end = e.duration; e.audioOnly = Boolean(fresh.isAudioOnly);
        const previewFmt = pickPreviewFormat(fresh);
        e.resultFormat = (previewFmt && previewFmt.id) || fresh.defaultFormat || e.resultFormat;
        e.aspect = e.width && e.height ? e.width / e.height : 16 / 9;
        if (!e.audioOnly) { e.frameSrc = (S.results.find((x) => x.id === r.id) || {}).localThumbUrl || (S.results.find((x) => x.id === r.id) || {}).thumbnailUrl || e.frameSrc; }
        if ((fresh.directUrl || fresh.previewUrl) && e.resultFormat) {
          e.mediaUrl = '/api/links/preview/' + encodeURIComponent(r.id) + '?format=' + encodeURIComponent(e.resultFormat); e.state = 'ready'; e.message = ''; renderHost(); focusToEditor();
        } else {
          // 分离流或其他站点：先由后端下载并解析入库，再用本地安全令牌预览/裁剪。
          const task = await api.startLinkDownload(r.id, {}, true); if (S.editor !== e || !task) return;
          e.pendingTask = task; e.state = 'downloading'; e.message = '首次编辑该结果，正在下载并准备可播放的本地源文件…'; renderHost();
        }
      } catch (err) { if (S.editor !== e) return; e.state = 'error'; e.message = err.message || String(err); renderHost(); }
    })();
  }
  function openFromMedia(item) {
    if (!item || !item.url) { toast('该媒体暂不可播放，无法进入裁剪', 'warn', 2800); return; }
    const e = baseEditor({ kind: 'media', mediaId: item.id, title: item.title || item.fileName || '', url: item.url, mediaUrl: item.url, duration: Number(item.duration) || 0, width: Number(item.width) || 0, height: Number(item.height) || 0, end: Number(item.duration) || 0, audioOnly: item.kind === 'audio' });
    e.aspect = e.width && e.height ? e.width / e.height : 16 / 9;
    S.editor = e; api.setPage('parse'); api.renderLinkResults(); renderHost(); focusToEditor();
  }
  function openFromTask(task) {
    if (!task) return;
    const e = baseEditor({ kind: 'task', taskId: task.id, title: task.title || '', url: task.url || '', audioOnly: task.mode === 'audio', pendingTask: task, state: task.status === 'done' ? 'preparing' : 'downloading', message: task.status === 'done' ? '正在解析本地源文件…' : '正在下载并准备本地源文件…' });
    S.editor = e; api.setPage('parse'); api.renderLinkResults(); renderHost(); focusToEditor();
    if (task.status === 'done') attachTaskMedia(e, task);
  }
  async function attachTaskMedia(e, task) {
    try {
      const mediaId = await api.ensureTaskIngested(task.id); if (S.editor !== e) return;
      await api.refreshLibrary(); const item = (S.items || []).find((x) => x.id === mediaId) || await api.fetchMediaDetail(mediaId);
      if (!item || !item.url) throw new Error('下载已完成，但还没有可播放的媒体路径');
      Object.assign(e, { kind: 'media', mediaId: item.id, taskId: task.id, mediaUrl: item.url, url: item.url, title: item.title || item.fileName || e.title, duration: Number(item.duration) || 0, width: Number(item.width) || 0, height: Number(item.height) || 0, end: Number(item.duration) || 0, audioOnly: item.kind === 'audio', pendingTask: null, state: 'ready', message: '' });
      e.aspect = e.width && e.height ? e.width / e.height : 16 / 9; renderHost(); focusToEditor();
    } catch (err) { if (S.editor === e) { e.state = 'error'; e.message = '无法打开源文件：' + (err.message || err); renderHost(); } }
  }
  const __onEditorTaskDone = (task) => { const e = S.editor; if (e && e.pendingTask && e.pendingTask.id === task.id && e.state === 'downloading') { e.state = 'preparing'; e.message = '下载完成，正在解析并载入本地源文件…'; e.pendingTask = task; renderHost(); attachTaskMedia(e, task); } };
  const __onEditorTaskProgress = (task) => { const e = S.editor; if (e && e.pendingTask && e.pendingTask.id === task.id) { e.pendingTask = Object.assign({}, task); e.message = task.status === 'running' ? `正在下载源文件 ${task.progress || 0}%（完成后自动载入）…` : (task.message || e.message); const box = q('.editor-job span:not(.spinner)', byId('cutEditor')); if (box) box.textContent = e.message; } };

  // ---------- markup ----------
  /** 覆盖在视频实际显示区域上的裁剪框（0–100 归一化坐标，preserveAspectRatio=none）。
   *  默认整幅视频不显示任何选区；只有 cropActive=true 才显示遮罩与 8 个拖拽柄。 */
  function overlayMarkup(e) {
    const x = e.x * 100, y = e.y * 100, w = e.w * 100, h = e.h * 100;
    const pts = [[e.x, e.y], [e.x + e.w / 2, e.y], [e.x + e.w, e.y], [e.x, e.y + e.h / 2], [e.x + e.w, e.y + e.h / 2], [e.x, e.y + e.h], [e.x + e.w / 2, e.y + e.h], [e.x + e.w, e.y + e.h]];
    const handles = pts.map(([fx, fy]) => `<rect x="${(fx * 100 - 0.9).toFixed(2)}" y="${(fy * 100 - 0.9).toFixed(2)}" width="1.8" height="1.8" fill="#ffffff" stroke="#4b62c8" stroke-width=".45" vector-effect="non-scaling-stroke"/>`).join('');
    return `<svg id="edOverlay" class="editor-overlay${e.cropActive ? ' active' : ''}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="画面裁剪选区"><defs><mask id="ovMask"><rect width="100" height="100" fill="#ffffff"/><rect id="ovHole" x="${x}" y="${y}" width="${w}" height="${h}" fill="#000000"/></mask></defs><rect id="ovDim" width="100" height="100" fill="rgba(6,10,20,.58)" mask="url(#ovMask)"/><g id="ovBox" pointer-events="none"><rect id="ovRect" x="${x}" y="${y}" width="${w}" height="${h}" fill="rgba(124,144,255,.14)" stroke="#9fb0ff" stroke-width="1.5" vector-effect="non-scaling-stroke"/><g id="ovGrid" stroke="rgba(255,255,255,.6)" stroke-width=".55" vector-effect="non-scaling-stroke"><line x1="${(e.x + e.w / 3) * 100}" x2="${(e.x + e.w / 3) * 100}" y1="${y}" y2="${y + h}"/><line x1="${(e.x + e.w * 2 / 3) * 100}" x2="${(e.x + e.w * 2 / 3) * 100}" y1="${y}" y2="${y + h}"/><line y1="${(e.y + e.h / 3) * 100}" y2="${(e.y + e.h / 3) * 100}" x1="${x}" x2="${x + w}"/><line y1="${(e.y + e.h * 2 / 3) * 100}" y2="${(e.y + e.h * 2 / 3) * 100}" x1="${x}" x2="${x + w}"/></g><g id="ovHandles">${handles}</g></g></svg>${e.clean && e.clean.enabled ? (() => { const c = e.clean; const cx = c.x * 100, cy = c.y * 100, cw = c.w * 100, ch = c.h * 100; return `<svg id="edCleanOverlay" class="editor-overlay clean-overlay${c.active ? ' active' : ''}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="去字幕或水印选区"><rect id="cleanRect" x="${cx}" y="${cy}" width="${cw}" height="${ch}" fill="rgba(255,180,60,.18)" stroke="#ffb347" stroke-width="1.8" stroke-dasharray="4 2" vector-effect="non-scaling-stroke"/></svg>`; })() : ''}`;
  }
  /** 把覆盖层精确对齐到 object-fit: contain 后的视频可见像素框。 */
  function positionOverlay(e) {
    if (!e || S.editor !== e) return;
    const frame = byId('edMediaFrame'); const ov = byId('edOverlay'); if (!frame || !ov) return;
    const r = frame.getBoundingClientRect(); const W = r.width, H = r.height; if (W < 4 || H < 4) return;
    const a = e.width && e.height ? e.width / e.height : (e.aspect || 16 / 9);
    let bw = W, bh = W / a; if (bh > H) { bh = H; bw = H * a; }
    ov.style.left = ((W - bw) / 2).toFixed(1) + 'px'; ov.style.top = ((H - bh) / 2).toFixed(1) + 'px'; ov.style.width = bw.toFixed(1) + 'px'; ov.style.height = bh.toFixed(1) + 'px';
    e._box = { left: r.left + (W - bw) / 2, top: r.top + (H - bh) / 2, width: bw, height: bh };
  }
  /** 屏幕坐标 → 视频可见画面内的归一化坐标（0..1）；裁剪框、播放头、试听全部使用它。 */
  function mediaPoint(ev, e) {
    positionOverlay(e);
    const box = e._box; if (!box) return { x: 0, y: 0 };
    return { x: clamp((ev.clientX - box.left) / Math.max(1, box.width), 0, 1), y: clamp((ev.clientY - box.top) / Math.max(1, box.height), 0, 1) };
  }
  function jobMarkup(e) {
    if (e.state === 'downloading' || e.state === 'preparing') return `<div class="editor-job"><span class="spinner"></span><span>${esc(e.message || '正在准备源文件…')}</span></div>`;
    if (e.state === 'error' || e.state === 'blocked') return `<div class="editor-job error">${ic('alert')}<span>${esc(e.message || '无法开始剪辑')}</span>${e.state === 'blocked' ? `<button class="btn ghost small" type="button" data-ed="open-settings">${ic('settings')}组件设置</button>` : `<button class="btn ghost small" type="button" data-ed="retry-load">${ic('retry')}重试</button>`}</div>`;
    const j = e.job; if (!j) return '';
    const pct = j.status === 'done' ? 100 : clamp(Number(j.progress) || 0, 0, 100);
    if (j.status === 'done') return `<div class="editor-job done">${ic('check')}<span>处理完成 · 已解析入库：${esc((j.output && j.output.name) || '')}</span><button class="btn ghost small" type="button" data-ed="preview-out">${ic('play')}预览成品</button><button class="btn soft small" type="button" data-ed="play-out">${ic('film')}播放成品</button></div>`;
    if (j.status === 'error' || j.status === 'canceled') return `<div class="editor-job error">${ic('alert')}<span>${esc(j.error || (j.status === 'canceled' ? '任务已取消' : '处理失败'))}</span><button class="btn ghost small" type="button" data-ed="retry-submit">${ic('retry')}重新提交</button></div>`;
    return `<div class="editor-job"><span class="spinner"></span><span>${esc(j.message || '正在裁剪…')} ${pct}%</span><div class="ej-bar"><i style="width:${pct}%"></i></div></div>`;
  }
  function cleanPanelHtml(e, ready) {
    if (e.audioOnly) return '';
    const c = e.clean || DEFAULT_CLEAN;
    const dis = ready ? '' : ' disabled';
    let h = '<div class="smart-clean-panel"><div class="smart-clean-title"><span class="smart-clean-name">' + ic('sparkle') + '<b>AI 智能去水印 / 去字幕</b></span><label class="smart-clean-toggle"><input type="checkbox" id="cleanEnabled"' + (c.enabled ? ' checked' : '') + dis + '><span>启用</span></label></div>';
    if (!c.enabled) return h + '</div>';
    h += '<div class="smart-clean-body"><div class="smart-clean-row"><label><span>类型</span><select id="cleanKind"' + dis + '><option value="subtitle"' + (c.kind === 'subtitle' ? ' selected' : '') + '>去字幕</option><option value="watermark"' + (c.kind === 'watermark' ? ' selected' : '') + '>去水印</option></select></label><label><span>处理方式</span><select id="cleanMode"' + dis + '><option value="auto"' + (c.mode === 'auto' ? ' selected' : '') + '>AI 智能修复（推荐）</option><option value="delogo"' + (c.mode === 'delogo' ? ' selected' : '') + '>边缘插值修复</option><option value="blur"' + (c.mode === 'blur' ? ' selected' : '') + '>局部模糊遮盖</option><option value="cover"' + (c.mode === 'cover' ? ' selected' : '') + '>纯色遮盖</option></select></label></div>';
    h += '<div class="smart-clean-row smart-clean-tune"><label><span>扩边修复</span><input type="range" id="cleanFeather" min="0" max="24" step="1" value="' + (Number(c.feather) || 0) + '"' + dis + '></label><label><span>降噪</span><select id="cleanDenoise"' + dis + '><option value="off"' + (c.denoise === 'off' ? ' selected' : '') + '>关闭</option><option value="light"' + (c.denoise === 'light' ? ' selected' : '') + '>轻度</option><option value="medium"' + (c.denoise === 'medium' ? ' selected' : '') + '>较强</option></select></label></div>';
    h += '<label class="check smart-clean-strip"><input type="checkbox" id="cleanSharpen"' + (c.sharpen !== false ? ' checked' : '') + dis + '><span>修复后细节增强（锐化）</span></label>';
    h += '<label class="check smart-clean-strip"><input type="checkbox" id="cleanStripSubs"' + (c.stripSubtitles ? ' checked' : '') + dis + '><span>移除可剥离字幕轨（内嵌文本 / 外挂字幕）</span></label>';
    h += '<div class="smart-clean-help">' + (c.kind === 'watermark' ? '在预览上拖动橙色框，框住水印区域。' : '在预览上拖动橙色框，框住硬字幕所在区域；整片字幕轨可直接剥离。') + '<br>离线局部像素修复（非云端大模型）；被完全遮挡的真实纹理不保证还原。</div>';
    h += '<div class="smart-clean-actions"><button type="button" class="btn ghost small" data-ed="clean-reset"' + dis + '>' + ic('crop') + '框选清理区域</button><button type="button" class="btn soft small" data-ed="clean-submit"' + dis + '>' + ic('sparkle') + '智能清理并保存</button></div></div></div>';
    return h;
  }
  function buildEditorHtml(e) {
    const dur = e.duration || 0, span = spanOf(e), dim = outSize(e), fdim = finalSize(e), ready = e.state === 'ready';
    const dis = (ready && !e.job && !e.submitting && !e.mediaError) ? '' : ' disabled';
    const disRect = (ready && !e.job && !e.submitting && !e.audioOnly) ? '' : ' disabled';
    const disTime = (ready && !e.job && !e.submitting && dur > 0) ? '' : ' disabled';
    const preview = ready ? `<div class="editor-media-frame" id="edMediaFrame"><img class="editor-frame-bg" id="edFrameBg" src="${esc(e.frameSrc || (e.audioOnly ? '' : ''))}" alt="" draggable="false">${e.audioOnly ? '' : overlayMarkup(e)}</div>` : `<div class="editor-placeholder">${ic(e.state === 'downloading' ? 'download' : 'scissors')}<span>${esc(e.state === 'error' || e.state === 'blocked' ? '无法准备预览' : '准备预览中…')}</span></div>`;
    return `<div class="editor-top"><div class="editor-name">${ic('scissors')}<span>自由裁剪工作台 · ${esc(e.title || '媒体')}</span></div><div class="editor-tabs" role="tablist"><button type="button" class="editor-tab${e.editorTab === 'clean' ? '' : ' active'}" data-ed="editor-tab" data-tab="cut">${ic('scissors')}画面裁剪</button><button type="button" class="editor-tab${e.editorTab === 'clean' ? ' active' : ''}" data-ed="editor-tab" data-tab="clean">${ic('sparkle')}AI 去水印</button></div><div class="editor-mode-row"><div class="editor-tool-group" role="group" aria-label="选区模式"><button type="button" class="tool-chip${e.mode === 'clip' ? ' active' : ''}" data-ed="mode-clip"${e.audioOnly ? ' disabled' : ''}>${ic('scissors')}画面 + 片段</button><button type="button" class="tool-chip${e.mode === 'segment' ? ' active' : ''}" data-ed="mode-segment"${dur > 0 && !e.audioOnly ? '' : ' disabled'}>${ic('clock')}仅切片段</button><button type="button" class="tool-chip${e.mode === 'full' ? ' active' : ''}" data-ed="mode-full">${ic('full')}整段导出</button></div><button type="button" class="btn ghost small" data-ed="back">${ic('back')}<span>返回上一级</span></button></div></div>${jobMarkup(e)}<div class="editor-workbench"><div class="editor-preview${e.audioOnly ? ' audio' : ''}" id="edPreview">${preview}</div><div class="editor-side"><div class="editor-box"><div class="editor-box-title"><span>${e.audioOnly ? '音频导出' : '画面裁剪'}</span><small>${e.audioOnly ? '仅音频' : (e.cropActive ? '拖动选区或手柄微调' : '在预览上拖动框选')}</small></div>${e.audioOnly ? '<div class="hint" style="font-size:10.5px;color:var(--muted);line-height:1.7">音频没有画面选区；可以在下方自由选择片段，导出为 AAC（M4A）或 MP3。</div>' : `<div class="editor-dim-row"><span>裁剪宽</span><input type="number" id="edOutW" min="2" step="2" value="${dim ? dim.w : ''}"${disRect}><span>高</span><input type="number" id="edOutH" min="2" step="2" value="${dim ? dim.h : ''}"${disRect}><span>px</span></div><div class="rect-info" id="edRectInfo"></div><label class="check" style="margin-top:2px;font-size:10.5px;display:flex;align-items:center;gap:5px"><input type="checkbox" id="edKeepRatio"${e.keep ? ' checked' : ''}${disRect}> 锁定原始宽高比</label><button type="button" class="btn ghost" data-ed="reset-rect"${disRect}>${ic('full')}重置选区（整幅画面）</button>`}</div><div class="editor-box"><div class="editor-box-title"><span>导出参数</span><small>${dur ? '源时长 ' + C.timeText(dur) : '—'}</small></div><div class="editor-options"><label><span>导出规格</span><select id="edPreset"${dis || e.audioOnly ? ' disabled' : ''}><option value="custom"${e.preset === 'custom' ? ' selected' : ''}>按裁剪尺寸（自定义）</option><option value="4k120"${e.preset === '4k120' ? ' selected' : ''}>4K · 120帧（3840×2160）</option><option value="4k60"${e.preset === '4k60' ? ' selected' : ''}>4K · 60帧（3840×2160）</option><option value="1080p60"${e.preset === '1080p60' ? ' selected' : ''}>1080P · 60帧（1920×1080）</option></select></label><label><span>画质</span><select id="edCrf"${dis || e.audioOnly ? ' disabled' : ''}><option value="18"${e.crf === 18 ? ' selected' : ''}>高画质 · CRF 18</option><option value="20"${e.crf === 20 ? ' selected' : ''}>均衡 · CRF 20</option><option value="23"${e.crf === 23 ? ' selected' : ''}>较小文件 · CRF 23</option></select></label><label><span>音频</span><select id="edAudioMode"${dis ? ' disabled' : ''}><option value="aac"${e.audioMode === 'aac' ? ' selected' : ''}>AAC 192k</option><option value="copy"${e.audioMode === 'copy' ? ' selected' : ''}>保留原音轨</option><option value="mp3"${e.audioMode === 'mp3' ? ' selected' : ''}>MP3 192k</option><option value="none"${e.audioMode === 'none' ? ' selected' : ''}>静音（去掉声音）</option></select></label><label><span>帧率</span><select id="edFps"${dis || e.audioOnly ? ' disabled' : ''}><option value="">保持源帧率</option><option value="24"${e.fps === 24 ? ' selected' : ''}>24 fps</option><option value="25"${e.fps === 25 ? ' selected' : ''}>25 fps</option><option value="30"${e.fps === 30 ? ' selected' : ''}>30 fps</option><option value="60"${e.fps === 60 ? ' selected' : ''}>60 fps</option><option value="120"${e.fps === 120 ? ' selected' : ''}>120 fps（高帧率）</option></select></label></div></div></div></div><div class="editor-transport"><button type="button" class="editor-playbtn" id="edPlay" data-ed="toggle-play"${ready && !e.mediaError ? '' : ' disabled'} title="播放 / 暂停" aria-label="播放 / 暂停">${ic('play')}</button><span class="time" id="edNow">${C.timeText(e.playhead || 0)}</span><input type="range" id="edSeek" min="0" max="1000" value="${dur ? Math.round((e.playhead || 0) / dur * 1000) : 0}"${ready && dur > 0 && !e.mediaError ? '' : ' disabled'} aria-label="播放进度"><span class="time" id="edDur">${C.timeText(dur)}</span><button type="button" class="btn ghost small" data-ed="mark-start"${disTime}>设为起点</button><button type="button" class="btn ghost small" data-ed="mark-end"${disTime}>设为终点</button><button type="button" class="btn soft small" data-ed="play-range"${disTime}>${ic('play')}播放选区</button><span class="editor-transport-note">${e.mediaError ? '预览受限，仍可由后端裁剪' : '时间选区与画面选区可组合'}</span></div><div class="editor-ranges"><div class="timeline-field"><span>保留片段 · <b id="edSpanLabel">${C.timeText(span)}</b></span><div class="editor-timeline" id="edTimeline" aria-label="时间选区"><div class="timeline-bars">${Array.from({ length: 72 }, (_, i) => `<i style="height:${20 + ((i * 17) % 46) + ((i * 7) % 13)}%"></i>`).join('')}</div><div class="timeline-ticks">${C.tickLabels(dur || 1).map((x) => `<span>${esc(x)}</span>`).join('')}</div><div class="timeline-window" id="edWindow" style="left:${dur ? (e.start / dur * 100).toFixed(3) : 0}%;width:${dur ? (span / dur * 100).toFixed(3) : 0}%"></div><div class="timeline-handle start" id="edStartHandle" role="slider" aria-label="开始时间" tabindex="0" data-handle="start"></div><div class="timeline-handle end" id="edEndHandle" role="slider" aria-label="结束时间" tabindex="0" data-handle="end"></div><div class="timeline-playhead" id="edPlayhead" style="left:${dur ? (e.playhead || 0) / dur * 100 : 0}%"></div></div></div><div class="editor-box" style="min-width:148px"><div class="editor-box-title"><span>精确时间</span><small>秒</small></div><div class="editor-dim-row"><span>开始</span><input type="number" step="0.1" min="0" id="edStartInput" value="${(e.start || 0).toFixed(2)}"${disTime}></div><div class="editor-dim-row"><span>结束</span><input type="number" step="0.1" min="0" id="edEndInput" value="${(e.end || 0).toFixed(2)}"${disTime}></div><div class="editor-readout" style="margin-top:4px" id="edFinalReadout">最终导出 <b>${e.audioOnly ? '音频文件' : (fdim && e.width && e.height ? fdim.w + ' × ' + fdim.h : '—') + (e.fps ? ' · ' + e.fps + ' fps' : '')}</b></div></div></div><div class="editor-path"><input type="text" id="edOutDir" value="${esc(e.outDir || '')}" placeholder="选择成品保存文件夹" spellcheck="false" autocomplete="off"${ready ? '' : ' disabled'}><button type="button" class="btn ghost small" data-ed="pick-dir"${ready ? '' : ' disabled'}>${ic('folder')}选择目录</button></div>${cleanPanelHtml(e, ready)}<div class="editor-footer"><div class="editor-footer-info"></div><div class="editor-footer-actions"><button type="button" class="btn primary" id="edSubmit" data-ed="submit"${ready && !e.job && !e.submitting ? '' : ' disabled'}>${e.submitting || (e.job && e.job.status === 'running' && !e.job.id) ? '<span class="spinner"></span>' : ic('scissors')}<span>${e.submitting || (e.job && e.job.status === 'running' && e.job.id === 'pending') ? '正在提交…' : '开始裁剪并保存'}</span></button></div></div>`;
  }

  // ---------- rendering ----------
  function renderHost() {
    const host = ensureHost(); const e = S.editor;
    if (!host) return;
    if (!e) { host.innerHTML = ''; host.__ref = null; return; }
    host.innerHTML = buildEditorHtml(e); host.__ref = e;
    // In the AI cleanup tab the cleanup panel lives in the right-hand workbench column
    // next to the preview, so the tool is visible without scrolling to the bottom.
    { const side = host.querySelector('.editor-side'); const cp = host.querySelector('.smart-clean-panel'); if (side && cp) side.appendChild(cp); }
    host.classList.toggle('tab-clean', e.editorTab === 'clean');
    host.classList.toggle('tab-cut', e.editorTab !== 'clean');
    bindInputs(host);
    mountMedia(e); captureFrame(e); lightSync(e, true);
  }
  // syncEditorHost is exported by editor.js at the end; app.js owns the bridge object.
  function mountMedia(e) {
    if (S.editor !== e || e.state !== 'ready' || !e.mediaUrl) return;
    const box = byId('edMediaFrame'); if (!box) return;
    try { if (e.video) { e.video.pause(); e.video.removeAttribute('src'); e.video.load(); } } catch (_) { /* ignore */ }
    const el = document.createElement(e.audioOnly ? 'audio' : 'video'); el.id = 'edMedia'; el.preload = 'metadata'; if (!e.audioOnly) { el.playsInline = true; el.setAttribute('playsinline', ''); } el.src = e.mediaUrl; e.video = el;
    el.addEventListener('loadedmetadata', () => {
      if (S.editor !== e) return; const d = Number(el.duration); if (isFinite(d) && d > 0) { const old = e.duration; e.duration = d; if (!e._metaApplied || Math.abs(old - d) > 0.25) { e.end = d; if (!e._metaApplied) e.start = 0; } } if (!e.audioOnly && el.videoWidth && el.videoHeight) { e.width = el.videoWidth; e.height = el.videoHeight; e.aspect = e.width / e.height; }
      e.mediaError = '';
      // 不要在这里重建整个编辑器：旧代码会在元数据就绪时销毁 <video>，
      // 导致已开始的播放被重置或截图停在首帧。只更新读数与控件状态。
      e._metaApplied = true;
      lightSync(e, true);
    });
    el.addEventListener('loadeddata', () => { if (S.editor === e) captureFrame(e, true); });
    el.addEventListener('timeupdate', () => { if (S.editor !== e) return; e.playhead = Number(el.currentTime) || 0; syncPlayback(e); if (e._stopAt && e.playhead >= e._stopAt - 0.04) { e._stopAt = 0; try { el.pause(); } catch (_) { /* ignore */ } } });
    el.addEventListener('play', () => { if (S.editor === e) { const b = byId('edPlay'); if (b) b.innerHTML = ic('pause'); } });
    el.addEventListener('pause', () => { if (S.editor === e) { const b = byId('edPlay'); if (b) b.innerHTML = ic('play'); } });
    el.addEventListener('error', () => {
      if (S.editor !== e) return;
      if (e.mediaError) return;
      e.mediaError = '内置预览无法播放此媒体（签名过期或当前引擎不支持该编码）。不影响裁剪：点击“开始裁剪并保存”由后端 ffmpeg 处理。';
      const boxEl = byId('edPreview');
      if (boxEl) { const note = document.createElement('div'); note.className = 'editor-preview-note'; note.textContent = e.mediaError; boxEl.appendChild(note); }
      const pb = byId('edPlay'); if (pb) pb.disabled = true;
      const seek = byId('edSeek'); if (seek) seek.disabled = true;
      const note2 = q('.editor-transport-note'); if (note2) note2.textContent = '预览受限，仍可由后端裁剪';
    });
    box.appendChild(el);
  }
  function captureFrame(e, retry) {
    if (!e || e.audioOnly) return;
    const applyThumb = (src) => { if (!src || S.editor !== e) return; e.frameSrc = src; const bg = byId('edFrameBg'); if (bg) bg.src = src; };
    if (e.kind === 'result') { const r = (S.results || []).find((x) => x.id === e.resultId); applyThumb(r && (r.localThumbUrl || r.thumbnailUrl)); return; }
    if (e.frameSrc) { const bg = byId('edFrameBg'); if (bg) bg.src = e.frameSrc; return; }
    try { const v = e.video; if (!v || !v.videoWidth) return; const c = document.createElement('canvas'); const W = Math.min(760, v.videoWidth); c.width = W; c.height = Math.round(W * v.videoHeight / v.videoWidth); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); const data = c.toDataURL('image/jpeg', 0.84); e.frameSrc = data; const bg = byId('edFrameBg'); if (bg) bg.src = data; } catch (_) { /* canvas taint */ void retry; }
  }
  function lightSync(e, full) {
    if (S.editor !== e) return; const host = byId('cutEditor'); if (!host) return;
    const dur = e.duration || 0, span = spanOf(e), dim = outSize(e), fdim = finalSize(e);
    const x = e.x * 100, y = e.y * 100, w = e.w * 100, h = e.h * 100;
    for (const id of ['ovRect', 'ovHole']) { const n = byId(id); if (n) { n.setAttribute('x', x.toFixed(2)); n.setAttribute('y', y.toFixed(2)); n.setAttribute('width', w.toFixed(2)); n.setAttribute('height', h.toFixed(2)); } }
    const cleanOn = Boolean(e.clean && e.clean.enabled);
    const ov = byId('edOverlay'); if (ov) ov.classList.toggle('active', e.cropActive && !cleanOn);
    const cov = byId('edCleanOverlay');
    if (cov && e.clean) {
      const fr = byId('edMediaFrame'); const rr = fr && fr.getBoundingClientRect();
      const a = e.width && e.height ? e.width / e.height : (e.aspect || 16 / 9);
      if (rr && rr.width > 4 && rr.height > 4) { let bw = rr.width, bh = rr.width / a; if (bh > rr.height) { bh = rr.height; bw = rr.height * a; } cov.style.left = ((rr.width - bw) / 2).toFixed(1) + 'px'; cov.style.top = ((rr.height - bh) / 2).toFixed(1) + 'px'; cov.style.width = bw.toFixed(1) + 'px'; cov.style.height = bh.toFixed(1) + 'px'; }
      cov.classList.toggle('active', cleanOn);
      const cr = byId('cleanRect'); if (cr) { cr.setAttribute('x', (e.clean.x * 100).toFixed(2)); cr.setAttribute('y', (e.clean.y * 100).toFixed(2)); cr.setAttribute('width', (e.clean.w * 100).toFixed(2)); cr.setAttribute('height', (e.clean.h * 100).toFixed(2)); }
    }
    const gl = qa('#ovGrid line'); if (gl.length === 4) { const xs = [(e.x + e.w / 3) * 100, (e.x + e.w * 2 / 3) * 100], ys = [(e.y + e.h / 3) * 100, (e.y + e.h * 2 / 3) * 100]; gl[0].setAttribute('x1', xs[0]); gl[0].setAttribute('x2', xs[0]); gl[0].setAttribute('y1', y); gl[0].setAttribute('y2', y + h); gl[1].setAttribute('x1', xs[1]); gl[1].setAttribute('x2', xs[1]); gl[1].setAttribute('y1', y); gl[1].setAttribute('y2', y + h); gl[2].setAttribute('y1', ys[0]); gl[2].setAttribute('y2', ys[0]); gl[2].setAttribute('x1', x); gl[2].setAttribute('x2', x + w); gl[3].setAttribute('y1', ys[1]); gl[3].setAttribute('y2', ys[1]); gl[3].setAttribute('x1', x); gl[3].setAttribute('x2', x + w); }
    const hs = qa('#ovHandles rect'); if (hs.length === 8) { const p = [[e.x, e.y], [e.x + e.w / 2, e.y], [e.x + e.w, e.y], [e.x, e.y + e.h / 2], [e.x + e.w, e.y + e.h / 2], [e.x, e.y + e.h], [e.x + e.w / 2, e.y + e.h], [e.x + e.w, e.y + e.h]]; hs.forEach((n, i) => { n.setAttribute('x', (p[i][0] * 100 - 0.9).toFixed(2)); n.setAttribute('y', (p[i][1] * 100 - 0.9).toFixed(2)); }); }
    positionOverlay(e);
    const win = byId('edWindow'); if (win && dur) { win.style.left = (e.start / dur * 100) + '%'; win.style.width = (span / dur * 100) + '%'; }
    const ph = byId('edPlayhead'); if (ph && dur) ph.style.left = (clamp(e.playhead || 0, 0, dur) / dur * 100) + '%';
    const setTxt = (id, t) => { const n = byId(id); if (n) n.textContent = t; };
    setTxt('edNow', C.timeText(e.playhead || 0)); setTxt('edSpanLabel', C.timeText(span)); setTxt('edDur', C.timeText(dur)); setTxt('edRectInfo', e.audioOnly ? '' : (!e.cropActive ? '整幅画面（未裁剪）' : (e.x <= 0.001 && e.y <= 0.001 && e.w >= 0.999 && e.h >= 0.999 ? '整幅画面' : `X ${Math.round(e.x * 100)}% · Y ${Math.round(e.y * 100)}% · ${Math.round(e.w * 100)}% × ${Math.round(e.h * 100)}%`)));
    const finalEl = byId('edFinalReadout'); if (finalEl) finalEl.innerHTML = `最终导出 <b>${e.audioOnly ? '音频文件' : (fdim && e.width && e.height ? fdim.w + ' × ' + fdim.h : '—') + (e.fps ? ' · ' + e.fps + ' fps' : '')}</b>`;
    const ow = byId('edOutW'), oh = byId('edOutH'); if (ow && document.activeElement !== ow) ow.value = dim ? dim.w : ''; if (oh && document.activeElement !== oh) oh.value = dim ? dim.h : '';
    const si = byId('edStartInput'), ei = byId('edEndInput'); if (si && document.activeElement !== si) si.value = (e.start || 0).toFixed(2); if (ei && document.activeElement !== ei) ei.value = (e.end || 0).toFixed(2);
    const foot = q('.editor-footer-info', host); if (foot) foot.innerHTML = `${dur ? `选区 <b>${precise(e.start)} – ${precise(e.end)}</b> · 时长 <b>${precise(span)}</b>` : '等待读取媒体时长…'}${!e.audioOnly && e.state === 'ready' ? ` · 成品 <b>${e.width && e.height ? 'H.264 · ' + fdim.w + ' × ' + fdim.h : 'H.264'}${e.fps ? ' · ' + e.fps + ' fps' : ''}</b>` : e.audioOnly ? ' · 成品为音频文件' : ''}<br><span>裁剪只写出新文件，不改原片；完成后自动解析入库，可在媒体库中播放或再次裁剪。4K/120fps 画质取决于源素材，导出时按所选规格编码。</span>`;
    const submit = byId('edSubmit'); if (submit) { submit.disabled = !(e.state === 'ready' && !e.job && !e.submitting); const lbl = submit.querySelector('span'); if (lbl) lbl.textContent = e.submitting ? '正在提交…' : (e.job && e.job.status === 'running' && e.job.id === 'pending' ? '正在提交…' : '开始裁剪并保存'); }
    const play = byId('edPlay'); if (play) { play.innerHTML = ic(e.video && !e.video.paused ? 'pause' : 'play'); play.disabled = !(e.state === 'ready' && !e.job && !e.submitting && !e.mediaError); }
    const canTime = e.state === 'ready' && !e.job && !e.submitting && dur > 0;
    for (const id of ['edStartInput', 'edEndInput']) { const n = byId(id); if (n) n.disabled = !canTime; }
    const seekEl = byId('edSeek'); if (seekEl) seekEl.disabled = !(canTime && !e.mediaError);
    for (const ed of ['mark-start', 'mark-end', 'play-range']) { const b = q('[data-ed="' + ed + '"]', host); if (b) b.disabled = !canTime; }
    const jb = q('.editor-job', host); const jHtml = jobMarkup(e); if (jb) { if (jHtml) { const h = document.createElement('div'); h.innerHTML = jHtml; jb.replaceWith(h.firstElementChild); } else jb.remove(); } else if (jHtml) { const h = document.createElement('div'); h.innerHTML = jHtml; if (h.firstElementChild) host.insertBefore(h.firstElementChild, q('.editor-workbench', host)); }
    if (full) { /* full re-render already covers static controls */ }
  }
  function syncPlayback(e) { const ph = byId('edPlayhead'); if (ph && e.duration) ph.style.left = (clamp(e.playhead || 0, 0, e.duration) / e.duration * 100) + '%'; const now = byId('edNow'); if (now) now.textContent = C.timeText(e.playhead || 0); const seek = byId('edSeek'); if (seek && document.activeElement !== seek && e.duration) seek.value = String(Math.round(clamp(e.playhead || 0, 0, e.duration) / e.duration * 1000)); }

  function bindInputs(host) {
    host.oninput = (ev) => {
      const e = S.editor; if (!e) return; const id = ev.target.id, val = ev.target.value;
      if (id === 'edStartInput' || id === 'edEndInput') { const n = Number(val); if (val === '' || !isFinite(n)) return; if (id === 'edStartInput') e.start = clamp(n, 0, Math.max(0, e.end - 0.1)); else e.end = clamp(n, e.start + 0.1, e.duration || n); lightSync(e); }
      else if (id === 'edOutW' || id === 'edOutH') { const n = Number(val); if (val === '' || !isFinite(n) || n < 2 || !e.width || !e.height) return; let W = id === 'edOutW' ? n : e.w * e.width, H = id === 'edOutH' ? n : e.h * e.height; if (e.keep) { if (id === 'edOutW') H = W / e.aspect; else W = H * e.aspect; } e.w = clamp(W / e.width, 0.02, 1); e.h = clamp(H / e.height, 0.02, 1); e.x = clamp(e.x, 0, 1 - e.w); e.y = clamp(e.y, 0, 1 - e.h); lightSync(e); }
      else if (id === 'edSeek') { const t = clamp(Number(val) / 1000, 0, 1) * (e.duration || 0); setPlayhead(e, t); syncPlayback(e); }
    };
    host.onchange = (ev) => {
      const e = S.editor; if (!e) return; const id = ev.target.id;
      if (id === 'edKeepRatio') e.keep = ev.target.checked;
      else if (id === 'edCrf') e.crf = Number(ev.target.value) || 20;
      else if (id === 'edAudioMode') e.audioMode = ev.target.value || 'aac';
      else if (id === 'edFps') { e.fps = ev.target.value ? Number(ev.target.value) : null; e.preset = 'custom'; e.outputWidth = null; e.outputHeight = null; renderHost(); }
      else if (id === 'edPreset') {
        const p = PRESETS[ev.target.value];
        if (p) { e.preset = ev.target.value; e.outputWidth = p.width; e.outputHeight = p.height; e.fps = p.fps; }
        else { e.preset = 'custom'; e.outputWidth = null; e.outputHeight = null; }
        renderHost();
      }
      else if (id === 'edOutDir') { e.outDir = String(ev.target.value || '').trim(); S.outputDir = e.outDir; }
      else if (id === 'cleanEnabled') { e.clean.enabled = ev.target.checked; e.clean.active = e.clean.enabled; renderHost(); }
      else if (id === 'cleanKind') { e.clean.kind = ev.target.value === 'watermark' ? 'watermark' : 'subtitle'; renderHost(); }
      else if (id === 'cleanMode') { e.clean.mode = ['auto', 'delogo', 'blur', 'cover'].includes(ev.target.value) ? ev.target.value : 'auto'; }
      else if (id === 'cleanStripSubs') { e.clean.stripSubtitles = ev.target.checked; }
      else if (id === 'cleanFeather') { e.clean.feather = clamp(Number(ev.target.value) || 0, 0, 24); }
      else if (id === 'cleanDenoise') { e.clean.denoise = ['off', 'light', 'medium'].includes(ev.target.value) ? ev.target.value : 'off'; }
      else if (id === 'cleanSharpen') { e.clean.sharpen = ev.target.checked; }
      else if (id === 'edOutW' || id === 'edOutH') { lightSync(e); if (id === 'edOutW') { const o = byId('edOutH'); if (o) o.value = Math.round(e.h * e.height); } else { const o = byId('edOutW'); if (o) o.value = Math.round(e.w * e.width); } }
    };
  }

  // ---------- actions ----------
  function setPlayhead(e, t) { e.playhead = clamp(Number(t) || 0, 0, e.duration || 0); if (e.video) { try { e.video.currentTime = e.playhead; } catch (_) { /* ignore */ } } }
  function togglePlay(e, rangeOnly) {
    const v = e.video; if (!v || v.error) { toast('请等待预览就绪；仍可直接点击“开始裁剪并保存”', 'info', 2800); return; }
    if (!v.paused) { v.pause(); return; }
    if (rangeOnly || v.currentTime < e.start - 0.08 || v.currentTime >= e.end - 0.04) { try { v.currentTime = e.start; } catch (_) { /* ignore */ } }
    e._stopAt = rangeOnly ? e.end : 0; v.play().catch(() => toast('当前引擎无法播放该编码；可直接尝试裁剪', 'info', 2800));
  }
  async function pickDir(e) { const d = desktop(); if (d && d.pickFolder) { try { const p = await d.pickFolder(); if (p) { e.outDir = p; const inp = byId('edOutDir'); if (inp) inp.value = p; } } catch (err) { toast(err.message, 'error', 3200); } } else { const inp = byId('edOutDir'); if (inp) inp.focus(); toast('请输入输出文件夹的完整路径', 'info', 2400); } }
  async function retryLoad(e) {
    if (e.kind === 'result' && e.resultId) { const id = e.resultId; const back = S.editorReturnPage; S.editor = null; api.openCutWorkbench({ kind: 'result', resultId: id }); S.editorReturnPage = back; return; }
    if (e.kind === 'media') { const item = (S.items || []).find((x) => x.id === e.mediaId); if (item) { e.mediaUrl = item.url; e.state = 'ready'; e.mediaError = ''; e._metaApplied = false; renderHost(); } return; }
    if (e.pendingTask && e.pendingTask.status === 'done') { e.state = 'preparing'; e.message = '正在解析本地源文件…'; renderHost(); attachTaskMedia(e, e.pendingTask); }
  }
  async function submit(e) {
    if (e.submitting) return;
    if (!(S.health && S.health.ffmpeg && S.health.ffmpeg.ffmpeg)) { toast('未检测到 ffmpeg，无法裁剪。请到设置安装或重新检测。', 'error', 4200); return; }
    if (e.state !== 'ready') { toast(e.message || '源文件尚未就绪', 'info', 2800); return; }
    const dur = e.duration || 0; const start = Math.round(clamp(e.start, 0, dur || e.start) * 1000) / 1000; const end = Math.round(clamp(e.end, start + 0.002, dur || e.end) * 1000) / 1000;
    if (!(end > start)) { toast('结束时间必须大于开始时间', 'warn', 3200); return; }
    const dir = String((byId('edOutDir') || {}).value || e.outDir || '').trim(); if (!dir) { toast('请选择保存成品的文件夹', 'warn', 3200); return; } e.outDir = dir;
    if (!e.audioOnly) { const bad = C.validateRect(e); if (bad) { toast(bad, 'warn', 3200); return; } }
    const payload = { outputDir: dir, start, end, x: e.audioOnly ? 0 : e.x, y: e.audioOnly ? 0 : e.y, w: e.audioOnly ? 1 : e.w, h: e.audioOnly ? 1 : e.h, fps: (e.audioOnly || !e.fps) ? null : e.fps, outputWidth: e.audioOnly ? null : (e.outputWidth || null), outputHeight: e.audioOnly ? null : (e.outputHeight || null), crf: e.crf, audio: e.audioMode, audioBitrate: e.audioBitrate, clipId: e.id };
    if (e.kind === 'media') payload.id = e.mediaId;
    else if (e.kind === 'result') payload.source = { resultId: e.resultId, url: e.url, mode: e.audioOnly ? 'audio' : 'video', format: e.resultFormat || undefined };
    else payload.source = { taskId: e.taskId, url: e.url, mode: e.audioOnly ? 'audio' : 'video' };
    e.submitting = true; S.outputDir = dir; e.job = { id: 'pending', kind: 'cut', status: 'running', progress: 0, message: '正在提交裁剪任务…' }; renderHost();
    try {
      const res = await api.postJson('/api/jobs/cut', payload); if (S.editor !== e) return; e.submitting = false; e.job = res.job; api.onJobCreated(res.job); S.editor = e; renderHost(); toast('已开始裁剪，完成后会自动解析入库', 'success', 2600); pollJob(e, res.job.id);
    } catch (err) { if (S.editor === e) { e.submitting = false; e.job = { id: 'pending', kind: 'cut', status: 'error', error: err.message || String(err), progress: 0 }; renderHost(); } toast('无法开始裁剪：' + (err.message || err), 'error', 5200); }
  }
  async function submitClean(e) {
    if (e.submitting) return;
    if (!(S.health && S.health.ffmpeg && S.health.ffmpeg.ffmpeg)) { toast('未检测到 ffmpeg，无法智能清理。请到设置安装或重新检测。', 'error', 4200); return; }
    if (e.state !== 'ready') { toast(e.message || '源文件尚未就绪', 'info', 2800); return; }
    const c = e.clean || {};
    if (!c.enabled) { toast('请先勾选“启用”智能清理', 'info', 2600); return; }
    if (c.rectError) { toast(c.rectError, 'warn', 3200); return; }
    const dir = String((byId('edOutDir') || {}).value || e.outDir || '').trim(); if (!dir) { toast('请选择保存成品的文件夹', 'warn', 3200); return; } e.outDir = dir;
    const payload = { outputDir: dir, kind: c.kind || 'watermark', mode: c.mode || 'auto', rect: { x: c.x, y: c.y, w: c.w, h: c.h }, stripSubtitles: c.stripSubtitles !== false, strength: c.strength || 0.6, feather: Number(c.feather) || 0, denoise: c.denoise || 'off', sharpen: c.sharpen !== false };
    if (e.kind === 'media') payload.id = e.mediaId;
    else if (e.kind === 'result') payload.source = { resultId: e.resultId, url: e.url, mode: e.audioOnly ? 'audio' : 'video', format: e.resultFormat || undefined };
    else payload.source = { taskId: e.taskId, url: e.url, mode: e.audioOnly ? 'audio' : 'video' };
    e.submitting = true; S.outputDir = dir; e.job = { id: 'pending', kind: 'smart-clean', status: 'running', progress: 0, message: '正在提交智能清理任务…' }; renderHost();
    try {
      const res = await api.postJson('/api/jobs/smart-clean', payload); if (S.editor !== e) return; e.submitting = false; e.job = res.job; api.onJobCreated(res.job); S.editor = e; renderHost(); toast('已开始智能清理，完成后会自动解析入库', 'success', 2600); pollJob(e, res.job.id);
    } catch (err) { if (S.editor === e) { e.submitting = false; e.job = { id: 'pending', kind: 'smart-clean', status: 'error', error: err.message || String(err), progress: 0 }; renderHost(); } toast('无法开始智能清理：' + (err.message || err), 'error', 5200); }
  }
  function pollJob(e, jobId) {
    const tick = async () => {
      if (S.editor !== e) return; let j = null; try { const r = await api.getJson('/api/jobs/' + encodeURIComponent(jobId)); j = r.job; } catch (_) { /* retry */ }
      if (!j) { setTimeout(tick, 700); return; }
      e.job = j; const i = (S.jobs || []).findIndex((x) => x.id === j.id); if (i >= 0) S.jobs[i] = j; else S.jobs = [j, ...(S.jobs || [])]; api.updateJobsUI();
      if (S.editor !== e) return;
      if (j.status === 'done') { try { await api.refreshLibrary(); const hit = (S.items || []).find((x) => j.output && x.fileName === j.output.name); e.outMediaId = hit ? hit.id : null; } catch (_) { /* ignore */ } if (S.editor === e) renderHost(); toast('裁剪完成并已加入媒体库', 'success', 3000); return; }
      // Update only the job strip while running; rebuilding the whole editor (and recreating
      // the <video> element) every 550ms caused flicker and unnecessary memory/CPU churn.
      { const host = byId('cutEditor'); const strip = host && host.querySelector('.editor-job'); if (strip && host.__ref === e) { const tpl = document.createElement('div'); tpl.innerHTML = jobMarkup(e); const next = tpl.firstElementChild; if (next) strip.replaceWith(next); } else renderHost(); }
      if (j.status === 'queued' || j.status === 'running') { setTimeout(tick, 550); return; }
      if (j.status === 'error') toast('裁剪失败：' + (j.error || '未知错误'), 'error', 5200);
    };
    setTimeout(tick, 320);
  }
  async function previewOutput(e) {
    const j = e.job; if (!j || !j.output) return; await api.refreshLibrary(); const out = (S.items || []).find((x) => x.fileName === j.output.name); if (!out || !out.url) { toast('成品尚未入库，请稍后再试', 'info', 2600); return; }
    api.openModal({ title: '裁剪成品 · 预览', iconName: 'scissors', wide: true, html: `<video id="cutOutPreview" src="${esc(out.url)}" controls playsinline style="width:100%;max-height:64vh;border-radius:12px;background:#070b13"></video><p style="margin:10px 0 0;font-size:12px;color:var(--muted)">${esc(out.fileName)} · ${fmtSize(out.size || 0)} · ${C.timeText(out.duration || 0)}</p>`, buttons: [{ label: '关闭', class: 'ghost', onClick: () => true }] });
  }
  async function playOutput(e) {
    const j = e.job; if (!j || !j.output) return; await api.refreshLibrary(); const out = (S.items || []).find((x) => x.fileName === j.output.name); if (!out) { toast('成品尚未入库，请稍后再试', 'info', 2400); return; }
    api.closeCutWorkbench(); S.view = 'all'; qa('#sideNav .nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === 'all')); api.setPage('library'); api.openItem(out.id);
  }

  // ---------- global pointer / keyboard (once) ----------
  let drag = null;
  const frac = (ev, el) => { const r = el.getBoundingClientRect(); return { x: clamp((ev.clientX - r.left) / Math.max(1, r.width), 0, 1), y: clamp((ev.clientY - r.top) / Math.max(1, r.height), 0, 1) }; };
  window.addEventListener('click', (ev) => {
    const e = S.editor; if (!e) return; const b = ev.target && ev.target.closest ? ev.target.closest('[data-ed]') : null; if (!b || b.disabled) return; if (!ev.target.closest('#cutEditor')) return; ev.preventDefault(); const act = b.dataset.ed;
    if (act === 'back' || act === 'close') { api.closeCutWorkbench(); return; }
    if (act === 'editor-tab') { e.editorTab = b.dataset.tab === 'clean' ? 'clean' : 'cut'; renderHost(); return; }
    if (act === 'toggle-play') { togglePlay(e, false); return; }
    if (act === 'mode-clip' || act === 'mode-segment' || act === 'mode-full') { e.mode = act === 'mode-full' ? 'full' : act === 'mode-segment' ? 'segment' : 'clip'; if (e.mode === 'full') { e.x = 0; e.y = 0; e.w = 1; e.h = 1; e.start = 0; e.end = e.duration; } else if (e.mode === 'segment') { e.x = 0; e.y = 0; e.w = 1; e.h = 1; } renderHost(); return; }
    if (act === 'reset-rect') { e.x = 0; e.y = 0; e.w = 1; e.h = 1; e.cropActive = false; lightSync(e); return; }
    if (act === 'mark-start') { e.start = clamp(e.playhead || 0, 0, Math.max(0, e.end - 0.1)); lightSync(e); return; }
    if (act === 'mark-end') { e.end = clamp(e.playhead || 0, e.start + 0.1, e.duration || e.end); lightSync(e); return; }
    if (act === 'play-range') { togglePlay(e, true); return; }
    if (act === 'pick-dir') { pickDir(e); return; }
    if (act === 'submit') { submit(e); return; }
    if (act === 'retry-load') { retryLoad(e); return; }
    if (act === 'retry-submit') { e.job = null; submit(e); return; }
    if (act === 'preview-out') { previewOutput(e); return; }
    if (act === 'play-out') { playOutput(e); return; }
    if (act === 'open-settings') { api.openSettings(); return; }
    if (act === 'clean-reset') { e.clean.x = 0.2; e.clean.y = 0.7; e.clean.w = 0.6; e.clean.h = 0.16; e.clean.active = true; renderHost(); return; }
    if (act === 'clean-submit') { submitClean(e); return; }
  });
  window.addEventListener('pointerdown', (ev) => {
    const e = S.editor; if (!e || e.state !== 'ready' || e.job) return; const t = ev.target; if (!t || !t.closest || !t.closest('#cutEditor')) return;
    // 手势分离：
    //   · 视频处于“未框选”状态时，短按（不拖动）= 播放/暂停；按住并拖动 = 在视频实际画面上新建矩形选区。
    //   · 已有选区后：在选框内/边缘拖动 = 移动或缩放选区；在选区外点击 = 退出选区回到整幅画面。
    // 这样不会因为点击或普通鼠标操作就把整段视频自动选进裁剪框。
    const inFrame = t.closest && t.closest('#edMediaFrame');
    if (inFrame && e.clean && e.clean.enabled) {
      positionOverlay(e); const cp = mediaPoint(ev, e);
      drag = { type: 'clean-new', sx: cp.x, sy: cp.y, moved: false };
      try { byId('edMediaFrame').setPointerCapture(ev.pointerId); } catch (_) { /* ignore */ }
      ev.preventDefault(); ev.stopPropagation(); return;
    }
    if (inFrame && !e.audioOnly) {
      positionOverlay(e); const p = mediaPoint(ev, e);
      const inside = e.cropActive && p.x >= e.x && p.x <= e.x + e.w && p.y >= e.y && p.y <= e.y + e.h;
      if (inside) {
        const xs = (e.w || 1) * 0.08, ys = (e.h || 1) * 0.10;
        const nearL = Math.abs(p.x - e.x) <= xs, nearR = Math.abs(p.x - (e.x + e.w)) <= xs, nearT = Math.abs(p.y - e.y) <= ys, nearB = Math.abs(p.y - (e.y + e.h)) <= ys;
        let mode = (nearT ? 'n' : nearB ? 's' : '') + (nearL ? 'w' : nearR ? 'e' : ''); if (!mode) mode = 'move';
        drag = { type: 'rect-edit', mode, sx: p.x, sy: p.y, o: { x: e.x, y: e.y, w: e.w, h: e.h, aspect: e.aspect, canvasAspect: 16 / 9 }, moved: false };
        try { byId('edMediaFrame').setPointerCapture(ev.pointerId); } catch (_) { /* ignore */ }
        ev.preventDefault(); ev.stopPropagation(); return;
      }
      if (e.cropActive) {
        // 点击选区外：退出画面裁剪（恢复整幅画面），不把这次点击解释为拖动选区。
        e.cropActive = false; e.x = 0; e.y = 0; e.w = 1; e.h = 1; lightSync(e); ev.preventDefault(); return;
      }
      drag = { type: 'rect-new', sx: p.x, sy: p.y, moved: false };
      try { byId('edMediaFrame').setPointerCapture(ev.pointerId); } catch (_) { /* ignore */ }
      ev.preventDefault(); ev.stopPropagation(); return;
    }
    const tl = t.closest('#edTimeline'); if (!tl || !e.duration) return;
    const p = frac(ev, tl).x; const s = e.start / e.duration, en = e.end / e.duration; const near = 0.025;
    let which; if (Math.abs(p - s) < near || t.id === 'edStartHandle' || t.dataset.handle === 'start') which = 'start'; else if (Math.abs(p - en) < near || t.id === 'edEndHandle' || t.dataset.handle === 'end') which = 'end'; else if (p > s && p < en) which = 'inside'; else which = 'seek';
    if (which === 'seek') { setPlayhead(e, p * e.duration); syncPlayback(e); ev.preventDefault(); return; }
    drag = { type: 'time', el: tl, which, sx: p, o: { start: e.start, end: e.end }, total: e.duration }; if (which === 'inside') setPlayhead(e, p * e.duration); try { tl.setPointerCapture(ev.pointerId); } catch (_) { /* ignore */ } ev.preventDefault(); ev.stopPropagation(); lightSync(e);
  });
  window.addEventListener('pointermove', (ev) => {
    if (!drag) return; const e = S.editor; if (!e) { drag = null; return; }
    if (drag.type === 'clean-new') {
      const p = mediaPoint(ev, e); const dx = Math.abs(p.x - drag.sx), dy = Math.abs(p.y - drag.sy);
      if (!drag.moved && Math.max(dx, dy) < 0.008) return;
      drag.moved = true;
      let x = Math.min(drag.sx, p.x), y = Math.min(drag.sy, p.y), w = Math.max(dx, 0.02), h = Math.max(dy, 0.02);
      e.clean.x = clamp(x, 0, 1 - w); e.clean.y = clamp(y, 0, 1 - h); e.clean.w = clamp(w, 0.01, 1 - e.clean.x); e.clean.h = clamp(h, 0.01, 1 - e.clean.y);
      const cr = byId('cleanRect'); if (cr) { cr.setAttribute('x', (e.clean.x * 100).toFixed(2)); cr.setAttribute('y', (e.clean.y * 100).toFixed(2)); cr.setAttribute('width', (e.clean.w * 100).toFixed(2)); cr.setAttribute('height', (e.clean.h * 100).toFixed(2)); }
    } else if (drag.type === 'rect-new') {
      const p = mediaPoint(ev, e); const dx = Math.abs(p.x - drag.sx), dy = Math.abs(p.y - drag.sy);
      if (!drag.moved && Math.max(dx, dy) < 0.012) return; // 小幅抖动仍视为点击（播放/暂停）
      drag.moved = true; e.cropActive = true;
      let x = Math.min(drag.sx, p.x), y = Math.min(drag.sy, p.y), w = Math.max(dx, 0.02), h = Math.max(dy, 0.02);
      if (e.keep) { const A = e.aspect || 16 / 9; if (w / h > A) h = Math.min(1 - y, w / A); else w = Math.min(1 - x, h * A); }
      e.x = clamp(x, 0, 1 - w); e.y = clamp(y, 0, 1 - h); e.w = clamp(w, 0.02, 1 - e.x); e.h = clamp(h, 0.02, 1 - e.y); lightSync(e);
    } else if (drag.type === 'rect-edit') { const p = mediaPoint(ev, e); let r;
      if (drag.mode === 'move') { r = { x: clamp(drag.o.x + (p.x - drag.sx), 0, 1 - drag.o.w), y: clamp(drag.o.y + (p.y - drag.sy), 0, 1 - drag.o.h), w: drag.o.w, h: drag.o.h }; }
      else r = C.resizeRect({ x: drag.o.x, y: drag.o.y, w: drag.o.w, h: drag.o.h, aspect: drag.o.aspect, canvasAspect: drag.o.canvasAspect }, drag.mode, p.x, p.y, e.keep);
      e.x = r.x; e.y = r.y; e.w = Math.max(0.02, Math.min(1 - e.x, r.w)); e.h = Math.max(0.02, Math.min(1 - e.y, r.h)); lightSync(e);
    } else if (drag.type === 'time') { const p = frac(ev, drag.el).x; const r = drag.which === 'inside' ? C.slideRange(p - drag.sx, drag.total, drag.o.start, drag.o.end) : C.moveRange(drag.which, p, drag.total, drag.o.start, drag.o.end); e.start = clamp(r.start, 0, Math.max(0, drag.total - 0.1)); e.end = clamp(r.end, e.start + 0.1, drag.total); if (drag.which !== 'inside') setPlayhead(e, drag.which === 'start' ? e.start : e.end); lightSync(e); }
  });
  const endDrag = () => {
    const d = drag; drag = null; if (!d) return; const e = S.editor; if (!e) return;
    if (d.type === 'rect-new') { if (d.moved) { e.cropActive = true; } else { togglePlay(e, false); } }
    if (d.type === 'clean-new' && d.moved) { e.clean.active = true; }
  };
  window.addEventListener('pointerup', endDrag); window.addEventListener('pointercancel', endDrag);
  window.addEventListener('keydown', (ev) => {
    const e = S.editor; if (!e) return; const t = ev.target;
    if (t && (t.id === 'edStartHandle' || t.id === 'edEndHandle') && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) { const dir = ev.key === 'ArrowRight' ? 1 : -1; const step = (ev.shiftKey ? 1 : 0.2) * dir; if (!e.duration) return; if (t.id === 'edStartHandle') e.start = clamp(e.start + step, 0, e.end - 0.1); else e.end = clamp(e.end + step, e.start + 0.1, e.duration); setPlayhead(e, t.id === 'edStartHandle' ? e.start : e.end); ev.preventDefault(); lightSync(e); return; }
    if (ev.code === 'Space' && S.page === 'parse' && S.editor === e && !/input|select|textarea|button/i.test((t && t.tagName) || '')) { ev.preventDefault(); togglePlay(e, false); }
  });

  const openCutWorkbench = function openCutWorkbench(opts = {}) {
    const cur = S.editor;
    if (!cur) S.editorReturnPage = S.page === 'library' || S.page === 'stage' ? S.page : 'parse';
    if (cur) { disposeSource(cur); if (cur.pendingTask && (cur.pendingTask.status === 'running' || cur.pendingTask.status === 'queued')) { fetch('/api/links/tasks/' + encodeURIComponent(cur.pendingTask.id), { method: 'DELETE' }).catch(() => {}); } S.editor = null; }
    if (opts.kind === 'result') return openFromResult(opts.resultId);
    if (opts.kind === 'media') { const it = (S.items || []).find((x) => x.id === opts.mediaId) || opts.item; if (it) return openFromMedia(it); return; }
    if (opts.kind === 'task') { const t = opts.task || (S.links.tasks || []).find((x) => x.id === opts.taskId); return openFromTask(t); }
  };
  window.__editorRender = () => { if (S.editor) renderHost(); };
  Object.assign(api, { openCutWorkbench, closeCutWorkbench, syncEditorHost: renderHost, onEditorTaskDone: __onEditorTaskDone, onEditorTaskProgress: __onEditorTaskProgress });
  // __editorExportsInstalled
})();
