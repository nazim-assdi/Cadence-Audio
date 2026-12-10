const { contextBridge, ipcRenderer, webUtils } = require('electron');

function getSelectedFilePath(file) {
  const filePath = webUtils.getPathForFile(file);
  if (!filePath) {
    throw new Error('The selected video must be a local file on your computer.');
  }
  return filePath;
}

contextBridge.exposeInMainWorld('cadenceDesktop', Object.freeze({
  platform: process.platform,
  electronVersion: process.versions.electron,
  minimizeWindow: () => ipcRenderer.invoke('cadence:window:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('cadence:window:toggle-maximize'),
  isMaximized: () => ipcRenderer.invoke('cadence:window:is-maximized'),
  closeWindow: () => ipcRenderer.invoke('cadence:window:close'),
  nativePluginRequest: (payload) => ipcRenderer.invoke('cadence:plugins:request', payload),
  probeVideoAudio: (file) => ipcRenderer.invoke(
    'cadence:media:probe-video-audio',
    getSelectedFilePath(file),
  ),
  extractVideoAudio: (file, streamIndexes) => ipcRenderer.invoke(
    'cadence:media:extract-video-audio',
    getSelectedFilePath(file),
    streamIndexes,
  ),
  readMediaAsset: (mediaUrl) => ipcRenderer.invoke('cadence:media:read', mediaUrl),
}));
