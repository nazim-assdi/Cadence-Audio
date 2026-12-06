const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cadenceDesktop', Object.freeze({
  platform: process.platform,
  electronVersion: process.versions.electron,
  minimizeWindow: () => ipcRenderer.invoke('cadence:window:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('cadence:window:toggle-maximize'),
  isMaximized: () => ipcRenderer.invoke('cadence:window:is-maximized'),
  closeWindow: () => ipcRenderer.invoke('cadence:window:close'),
  nativePluginRequest: (payload) => ipcRenderer.invoke('cadence:plugins:request', payload),
}));
