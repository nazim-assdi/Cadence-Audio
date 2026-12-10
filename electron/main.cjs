const { app, BrowserWindow, Menu, ipcMain, session, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const ffmpegStaticPath = require('ffmpeg-static');

app.setName('Cadence Audio');

let mainWindow;

let nativeHostChild = null;
let nativeHostNextId = 1;
const nativeHostPending = new Map();
function nativeHostPath() {
  const filename = process.platform === 'win32' ? 'cadence-vst3-host.exe' : 'cadence-vst3-host';
  return app.isPackaged
    ? path.join(process.resourcesPath, 'native', filename)
    : path.join(__dirname, '..', 'native', 'bin', filename);
}
function rejectNativePending(error) {
  for (const item of nativeHostPending.values()) {
    clearTimeout(item.timer);
    item.reject(error);
  }
  nativeHostPending.clear();
}
function startNativeHost() {
  if (nativeHostChild && nativeHostChild.exitCode === null) return;
  const executable = nativeHostPath();
  if (!fs.existsSync(executable)) {
    throw new Error('Native plugin host is not built for this platform. Build native/plugin-host first.');
  }
  nativeHostChild = spawn(executable, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const child = nativeHostChild;
  const lines = readline.createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const item = nativeHostPending.get(String(message.id));
    if (!item) return;
    nativeHostPending.delete(String(message.id));
    clearTimeout(item.timer);
    if (message.ok) item.resolve(message.result);
    else item.reject(new Error(message.error || 'Native plugin host failed.'));
  });
  child.on('error', rejectNativePending);
  child.on('exit', (code, signal) => {
    if (nativeHostChild === child) nativeHostChild = null;
    rejectNativePending(new Error('Native plugin host exited (' + (code ?? signal ?? 'unknown') + ').'));
  });
}
function nativeHostRequest(payload) {
  startNativeHost();
  const id = nativeHostNextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      nativeHostPending.delete(String(id));
      reject(new Error('Native plugin host request timed out.'));
    }, 120000);
    nativeHostPending.set(String(id), { resolve, reject, timer });
    try {
      nativeHostChild.stdin.write(JSON.stringify({ ...payload, id }) + String.fromCharCode(10));
    } catch (error) {
      clearTimeout(timer);
      nativeHostPending.delete(String(id));
      reject(error);
    }
  });
}
async function stopNativeHost() {
  if (!nativeHostChild) return;
  const child = nativeHostChild;
  try { await nativeHostRequest({ command: 'close-vst3' }); } catch {}
  try { await nativeHostRequest({ command: 'close-au' }); } catch {}
  if (child.exitCode === null) child.kill();
  nativeHostChild = null;
}



function resolveFfmpegExecutable() {
  if (typeof ffmpegStaticPath !== 'string' || !ffmpegStaticPath) {
    throw new Error('The bundled FFmpeg executable is not installed for this platform.');
  }
  const executablePath = app.isPackaged
    ? ffmpegStaticPath.replace(path.join('app.asar', 'node_modules'), path.join('app.asar.unpacked', 'node_modules'))
    : ffmpegStaticPath;
  if (!fs.existsSync(executablePath)) {
    throw new Error('The bundled FFmpeg executable is missing. Reinstall Cadence Audio or rebuild the desktop package.');
  }
  return executablePath;
}

async function extractVideoAudioToFlac(inputFilePath) {
  if (typeof inputFilePath !== 'string' || inputFilePath.length === 0 || inputFilePath.length > 32768) {
    throw new Error('Choose a valid video file from your computer.');
  }

  const resolvedInputPath = path.resolve(inputFilePath);
  const inputStats = await fs.promises.stat(resolvedInputPath).catch(() => null);
  if (!inputStats || !inputStats.isFile()) {
    throw new Error('The selected video file is no longer available.');
  }

  const ffmpegExecutable = resolveFfmpegExecutable();
  const tempDirectory = await fs.promises.mkdtemp(path.join(app.getPath('temp'), 'cadence-video-audio-'));
  const flacOutputPath = path.join(tempDirectory, 'extracted-audio.flac');

  try {
    await new Promise((resolve, reject) => {
      const args = [
        '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
        '-i', resolvedInputPath,
        '-map', '0:a:0',
        '-vn', '-sn', '-dn',
        '-ac', '2',
        '-ar', '48000',
        '-compression_level', '0',
        '-c:a', 'flac',
        '-f', 'flac',
        flacOutputPath,
      ];
      const child = spawn(ffmpegExecutable, args, {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let stderr = '';

      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => {
        stderr = (stderr + chunk).slice(-12000);
      });
      child.once('error', (error) => reject(error));
      child.once('close', (code) => {
        if (code === 0) {
          resolve();
          return;
        }
        const noAudioStream = /matches no streams|does not contain any stream|no audio stream/i.test(stderr);
        const detail = stderr.trim().split(String.fromCharCode(10)).slice(-3).join(' ');
        reject(new Error(noAudioStream
          ? 'No readable audio stream was found in this video.'
          : 'FFmpeg could not extract audio from this video.' + (detail ? ' ' + detail : '')));
      });
    });

    const outputStats = await fs.promises.stat(flacOutputPath).catch(() => null);
    if (!outputStats || outputStats.size <= 4) {
      throw new Error('FFmpeg did not produce a valid audio stream for this video.');
    }
    const outputBytes = await fs.promises.readFile(flacOutputPath);
    return { audioData: new Uint8Array(outputBytes), mimeType: 'audio/flac' };
  } finally {
    await fs.promises.rm(tempDirectory, { recursive: true, force: true }).catch(() => {});
  }
}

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


ipcMain.handle('cadence:media:extract-video-audio', async (event, inputFilePath) => {
  const win = getTrustedWindow(event);
  if (!win) throw new Error('Untrusted video audio extraction request.');
  return extractVideoAudioToFlac(inputFilePath);
});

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


ipcMain.handle('cadence:plugins:request', async (event, payload) => {
  const win = getTrustedWindow(event);
  if (!win || !payload || typeof payload !== 'object' || typeof payload.command !== 'string') {
    throw new Error('Untrusted native plugin request.');
  }
  const allowed = new Set([
    'scan-vst3', 'open-vst3', 'close-vst3', 'describe-vst3',
    'get-state-vst3', 'set-state-vst3',
    'set-vst3-parameter', 'process-vst3', 'render-midi-vst3',
    'scan-au', 'open-au', 'close-au', 'get-au-state', 'set-au-state',
    'set-au-parameter', 'process-au',
  ]);
  if (!allowed.has(payload.command)) throw new Error('Unsupported native plugin operation.');
  return nativeHostRequest(payload);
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

app.on('before-quit', () => { void stopNativeHost(); });

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
