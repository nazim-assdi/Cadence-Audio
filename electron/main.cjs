const { app, BrowserWindow, Menu, ipcMain, session, shell } = require('electron');
const path = require('node:path');

app.setName('Cadence Audio');

let mainWindow;

function getAppIconPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.join(__dirname, '..', 'build', 'icon.png');
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    frame: false,
    backgroundColor: '#282C25',
    title: 'Cadence Audio',
    icon: getAppIconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  // Remove the native File / Edit / View menu row; keep only the app's own studio toolbar.
  mainWindow.setMenu(null);
  mainWindow.setMenuBarVisibility(false);

  // Keep the native title bar on the exact product name; never append a page descriptor.
  mainWindow.webContents.on('page-title-updated', (event) => {
    event.preventDefault();
    mainWindow.setTitle('Cadence Audio');
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('mailto:')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) event.preventDefault();
  });

  void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function getTrustedWindow(event) {
  const senderUrl = event.senderFrame?.url ?? '';
  if (!senderUrl.startsWith('file://')) return null;
  const win = BrowserWindow.fromWebContents(event.sender);
  return win && !win.isDestroyed() ? win : null;
}

ipcMain.handle('cadence:window:minimize', (event) => {
  const win = getTrustedWindow(event);
  if (!win) return false;
  win.minimize();
  return true;
});

ipcMain.handle('cadence:window:toggle-maximize', (event) => {
  const win = getTrustedWindow(event);
  if (!win) return false;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
  return win.isMaximized();
});

ipcMain.handle('cadence:window:is-maximized', (event) => {
  const win = getTrustedWindow(event);
  return win ? win.isMaximized() : false;
});

ipcMain.handle('cadence:window:close', (event) => {
  const win = getTrustedWindow(event);
  if (!win) return false;
  win.close();
  return true;
});

app.whenReady().then(() => {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.ntech.cadencestudio');
  }

  // Audio input is required for microphone recording and live input monitoring.
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media');
  });
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return permission === 'media';
  });

  // Remove the native application menu on every supported desktop platform.
  Menu.setApplicationMenu(null);

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
