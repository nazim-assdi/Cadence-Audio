const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('cadenceDesktop', Object.freeze({
  platform: process.platform,
  electronVersion: process.versions.electron,
  minimizeWindow: () => ipcRenderer.invoke('cadence:window:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('cadence:window:toggle-maximize'),
  isMaximized: () => ipcRenderer.invoke('cadence:window:is-maximized'),
  closeWindow: () => ipcRenderer.invoke('cadence:window:close'),
  nativePluginRequest: (payload) => ipcRenderer.invoke('cadence:plugins:request', payload),
  extractVideoAudio: (file) => {
    const filePath = webUtils.getPathForFile(file);
    if (!filePath) {
      throw new Error('The selected video must be a file on your computer, not a generated in-memory File.');
    }
    return ipcRenderer.invoke('cadence:media:extract-video-audio', filePath);
  },
}));
