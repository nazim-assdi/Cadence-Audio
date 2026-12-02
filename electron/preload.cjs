const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('cadenceDesktop', Object.freeze({
  platform: process.platform,
  electronVersion: process.versions.electron,
}));
