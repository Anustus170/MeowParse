'use strict';
/**
 * MeowParse 桌面版 preload（沙箱内运行）：
 * 只暴露需要的桌面能力，不暴露 Node / ipcRenderer 原始对象。
 */
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('mediaScopeDesktop', {
  isDesktop: true,
  platform: process.platform || '',
  pickFolder: () => ipcRenderer.invoke('mediascope:pick-folder'),
  saveFile: (opts) => ipcRenderer.invoke('mediascope:save-file', opts),
  openPath: (p) => ipcRenderer.invoke('mediascope:open-path', p),
  showItemInFolder: (p) => ipcRenderer.invoke('mediascope:show-item', p),
  getInfo: () => ipcRenderer.invoke('mediascope:info'),
  pickFile: () => ipcRenderer.invoke('mediascope:pick-files'),
  getSettings: () => ipcRenderer.invoke('mediascope:get-settings'),
  themeChanged: (theme) => ipcRenderer.invoke('mediascope:theme-changed', theme),
  getPathForFile: (file) => {
    try {
      if (file && typeof webUtils.getPathForFile === 'function') return webUtils.getPathForFile(file) || '';
    } catch { /* ignore */ }
    try {
      return file && typeof file.path === 'string' ? file.path : '';
    } catch { return ''; }
  },
});
