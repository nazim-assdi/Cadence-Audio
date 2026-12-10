const { app, BrowserWindow, Menu, ipcMain, session, shell, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { randomUUID } = require('node:crypto');
const ffmpegStaticPath = require('ffmpeg-static');
const wavExportSessions = new Map();

app.setName('Cadence Audio');
// This is a desktop DAW; scheduled local-file media playback is allowed after transport awaits.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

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


function validateVideoInputPath(inputFilePath) {
  if (typeof inputFilePath !== 'string' || inputFilePath.length === 0 || inputFilePath.length > 32768) {
    throw new Error('Choose a valid video file from your computer.');
  }
  const resolvedInputPath = path.resolve(inputFilePath);
  if (!fs.existsSync(resolvedInputPath) || !fs.statSync(resolvedInputPath).isFile()) {
    throw new Error('The selected video file is no longer available.');
  }
  return resolvedInputPath;
}

function runMediaProcess(executable, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout = [];
    let stdoutBytes = 0;
    let stderr = '';
    const maxStdoutBytes = options.maxStdoutBytes ?? 16 * 1024 * 1024;

    child.stdout.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes <= maxStdoutBytes) stdout.push(chunk);
      else {
        child.kill();
        reject(new Error('The media probe output was unexpectedly large.'));
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-24000);
    });
    child.once('error', reject);
    child.once('close', (code) => resolve({
      code,
      stdout: Buffer.concat(stdout),
      stderr,
    }));
  });
}

function parseMediaDuration(stderr) {
  const match = stderr.match(/Duration:\s*(\\d+):(\\d+):(\\d+(?:\\.\\d+)?)/i);
  if (!match) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function parseAudioStreams(stderr) {
  const streams = [];
  for (const line of stderr.split(/\\r?\\n/)) {
    const streamMatch = line.match(/Stream #0:(\\d+).*?: Audio:\\s*([^,]+),\\s*(.*)$/i);
    if (!streamMatch) continue;
    const prefix = line.slice(0, line.indexOf(': Audio:'));
    const language = prefix.match(/\\(([a-z]{2,3}(?:-[A-Za-z0-9]+)?)\\)/i)?.[1] ?? 'und';
    const details = streamMatch[3] ?? '';
    const channels = details.match(/(mono|stereo|[1-9](?:\\.[0-9]+)? channels|[1-9]\\.[01])/i)?.[1] ?? 'unknown channels';
    const sampleRate = details.match(/(\\d{4,6}) Hz/i)?.[1] ?? '';
    streams.push({
      index: Number(streamMatch[1]),
      language,
      codec: streamMatch[2].trim(),
      channels,
      sampleRate: sampleRate ? Number(sampleRate) : 0,
      isDefault: /\\(default\\)/i.test(line),
      label: '',
    });
  }
  return streams.map((stream, index) => ({
    ...stream,
    label: 'Audio ' + (index + 1) + ' · ' +
      (stream.language === 'und' ? 'Unknown language' : stream.language.toUpperCase()) +
      ' · ' + stream.codec + ' · ' + stream.channels,
  }));
}

async function inspectVideoAudio(inputFilePath) {
  const input = validateVideoInputPath(inputFilePath);
  const ffmpeg = resolveFfmpegExecutable();
  // FFmpeg prints container and stream metadata before reporting that no output was specified.
  const result = await runMediaProcess(ffmpeg, ['-hide_banner', '-i', input], { maxStdoutBytes: 1024 });
  const streams = parseAudioStreams(result.stderr);
  if (streams.length === 0) {
    if (/encrypted|decrypt|drm|widevine|playready|fairplay|sample-aes/i.test(result.stderr)) {
      throw new Error('This file appears to be DRM/encryption protected. Cadence Audio cannot bypass media protection; use an authorized unprotected export.');
    }
    throw new Error('No readable audio stream was found in this video. It may contain no audio or use an unsupported/blocked format.');
  }
  return { streams, durationSec: parseMediaDuration(result.stderr) };
}

function classifyMediaDecodeError(stderr) {
  if (/drm|encrypted|decryption|decrypt|widevine|playready|fairplay|sample-aes|encrypted.*sample/i.test(stderr)) {
    return 'This audio stream appears to be DRM/encryption protected. Cadence Audio does not bypass media protection; use an authorized unprotected export.';
  }
  if (/decoder .* not found|unknown decoder|unsupported codec|codec .* not currently supported|failed to open codec/i.test(stderr)) {
    return 'The bundled FFmpeg build cannot decode this audio codec. Convert this stream to WAV or FLAC in a licensed media application, then import that file.';
  }
  if (/matches no streams|does not contain any stream|no audio stream/i.test(stderr)) {
    return 'The selected audio stream is no longer present in this file.';
  }
  const detail = stderr.trim().split(/\\r?\\n/).slice(-3).join(' ');
  return 'FFmpeg could not decode this audio stream.' + (detail ? ' ' + detail : '');
}

async function extractVideoAudio(inputFilePath, requestedStreamIndexes) {
  const input = validateVideoInputPath(inputFilePath);
  if (!Array.isArray(requestedStreamIndexes) || requestedStreamIndexes.length < 1 || requestedStreamIndexes.length > 16) {
    throw new Error('Select between 1 and 16 audio streams.');
  }

  const inspected = await inspectVideoAudio(input);
  const streamMap = new Map(inspected.streams.map((stream) => [stream.index, stream]));
  const indexes = [...new Set(requestedStreamIndexes.map(Number))];
  for (const index of indexes) {
    if (!Number.isInteger(index) || !streamMap.has(index)) {
      throw new Error('One of the selected audio streams is not available in this video.');
    }
  }

  const ffmpeg = resolveFfmpegExecutable();
  const mediaRoot = path.join(app.getPath('userData'), 'media', 'video-audio');
  await fs.promises.mkdir(mediaRoot, { recursive: true });
  const importDirectory = path.join(mediaRoot, randomUUID());
  await fs.promises.mkdir(importDirectory, { recursive: true });

  try {
    const extracted = [];
    for (const index of indexes) {
      const metadata = streamMap.get(index);
      const outputPath = path.join(importDirectory, 'audio-stream-' + index + '.flac');
      const baseArgs = [
        '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
        '-i', input,
        '-map', '0:' + index,
        '-vn', '-sn', '-dn',
        '-ac', '2', '-ar', '48000',
        '-compression_level', '0', '-c:a', 'flac', '-f', 'flac', outputPath,
        '-map', '0:' + index,
        '-vn', '-sn', '-dn',
        '-ac', '1', '-ar', '20',
        '-f', 'f32le', 'pipe:1',
      ];
      let result = await runMediaProcess(ffmpeg, baseArgs, { maxStdoutBytes: 16 * 1024 * 1024 });
      if (result.code !== 0) {
        await fs.promises.rm(outputPath, { force: true }).catch(() => {});
        const recoveryArgs = [
          '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
          '-fflags', '+discardcorrupt', '-err_detect', 'ignore_err',
          '-i', input,
          '-map', '0:' + index,
          '-vn', '-sn', '-dn',
          '-ac', '2', '-ar', '48000',
          '-compression_level', '0', '-c:a', 'flac', '-f', 'flac', outputPath,
          '-map', '0:' + index,
          '-vn', '-sn', '-dn',
          '-ac', '1', '-ar', '20',
          '-f', 'f32le', 'pipe:1',
        ];
        result = await runMediaProcess(ffmpeg, recoveryArgs, { maxStdoutBytes: 16 * 1024 * 1024 });
      }
      if (result.code !== 0) throw new Error(classifyMediaDecodeError(result.stderr));

      const outputStats = await fs.promises.stat(outputPath).catch(() => null);
      if (!outputStats || outputStats.size <= 4) {
        throw new Error('FFmpeg did not produce audio for stream ' + index + '.');
      }

      const durationProbe = await runMediaProcess(ffmpeg, ['-hide_banner', '-i', outputPath], { maxStdoutBytes: 1024 });
      const audioDurationSec = parseMediaDuration(durationProbe.stderr) || inspected.durationSec;
      if (!Number.isFinite(audioDurationSec) || audioDurationSec <= 0) {
        throw new Error('Could not determine the duration of the extracted audio stream.');
      }

      const waveBytes = result.stdout;
      const waveSamples = Math.floor(waveBytes.byteLength / 4);
      const waveformPeaks = new Array(waveSamples);
      for (let sample = 0; sample < waveSamples; sample += 1) {
        const value = waveBytes.readFloatLE(sample * 4);
        waveformPeaks[sample] = Number.isFinite(value) ? Math.min(1, Math.abs(value)) : 0;
      }

      extracted.push({
        ...metadata,
        mediaUrl: pathToFileURL(outputPath).href,
        durationSec: audioDurationSec,
        waveformPeaks,
        waveformBinsPerSec: 20,
      });
    }
    return {
      streams: extracted,
      durationSec: extracted.reduce((max, stream) => Math.max(max, stream.durationSec), inspected.durationSec),
    };
  } catch (error) {
    await fs.promises.rm(importDirectory, { recursive: true, force: true }).catch(() => {});
    throw error instanceof Error ? error : new Error('Could not extract the selected video audio streams.');
  }
}

function resolveManagedMediaPath(mediaUrl) {
  if (typeof mediaUrl !== 'string' || !mediaUrl.startsWith('file://')) {
    throw new Error('Only Cadence-managed local media files are accepted here.');
  }
  const filePath = path.resolve(fileURLToPath(mediaUrl));
  const mediaRoot = path.resolve(app.getPath('userData'), 'media');
  const relative = path.relative(mediaRoot, filePath);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('The requested media file is outside Cadence Audio media storage.');
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new Error('The imported audio media file is missing.');
  }
  return filePath;
}

async function readImportedMediaAsset(mediaUrl) {
  const filePath = resolveManagedMediaPath(mediaUrl);
  return new Uint8Array(await fs.promises.readFile(filePath));
}

async function decodeImportedMediaRange(mediaRef, sourceOffsetSec, sourceDurationSec, sampleRate) {
  if (
    !Number.isFinite(sourceOffsetSec) || sourceOffsetSec < 0 ||
    !Number.isFinite(sourceDurationSec) || sourceDurationSec <= 0 || sourceDurationSec > 180 ||
    !Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000
  ) {
    throw new Error('The requested audio render range is invalid.');
  }

  let inputPath;
  let tempDirectory = null;
  if (typeof mediaRef === 'string' && mediaRef.startsWith('file://')) {
    inputPath = resolveManagedMediaPath(mediaRef);
  } else if (mediaRef instanceof Uint8Array || mediaRef instanceof ArrayBuffer) {
    const data = mediaRef instanceof Uint8Array ? Buffer.from(mediaRef) : Buffer.from(mediaRef);
    if (data.byteLength < 4 || data.byteLength > 1024 * 1024 * 1024) {
      throw new Error('The embedded compressed audio asset is invalid or too large.');
    }
    tempDirectory = await fs.promises.mkdtemp(path.join(app.getPath('temp'), 'cadence-render-media-'));
    inputPath = path.join(tempDirectory, 'streamed-media.flac');
    await fs.promises.writeFile(inputPath, data);
  } else {
    throw new Error('The streamed audio reference is not a Cadence-managed media asset.');
  }

  try {
    const ffmpeg = resolveFfmpegExecutable();
    const maxBytes = Math.ceil(sourceDurationSec * sampleRate * 2 * 4) + sampleRate * 8 * 4;
    const result = await runMediaProcess(ffmpeg, [
      '-hide_banner', '-nostdin', '-loglevel', 'error',
      '-ss', String(sourceOffsetSec),
      '-i', inputPath,
      '-t', String(sourceDurationSec),
      '-map', '0:a:0',
      '-vn', '-sn', '-dn',
      '-ac', '2',
      '-ar', String(sampleRate),
      '-acodec', 'pcm_f32le',
      '-f', 'f32le',
      'pipe:1',
    ], { maxStdoutBytes: maxBytes });
    if (result.code !== 0 || result.stdout.byteLength < 8) {
      throw new Error(classifyMediaDecodeError(result.stderr));
    }
    // A stereo float32 stream must contain a whole number of sample frames.
    const validLength = result.stdout.byteLength - (result.stdout.byteLength % 8);
    return new Uint8Array(result.stdout.subarray(0, validLength));
  } finally {
    if (tempDirectory) {
      await fs.promises.rm(tempDirectory, { recursive: true, force: true }).catch(() => {});
    }
  }
}

function createWavHeader(dataSize, sampleRate, bitDepth) {
  const header = Buffer.alloc(44);
  const bytesPerSample = bitDepth / 8;
  const channels = 2;
  const blockAlign = channels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const formatTag = bitDepth === 32 ? 3 : 1;
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(formatTag, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitDepth, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataSize, 40);
  return header;
}

async function beginWavExport(win, options) {
  const sampleRate = Number(options?.sampleRate);
  const bitDepth = Number(options?.bitDepth);
  const defaultName = typeof options?.defaultName === 'string'
    ? path.basename(options.defaultName).replace(/[\\/:*?"<>|]/g, '_')
    : 'Cadence-Audio-Export.wav';
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000 ||
      ![16, 24, 32].includes(bitDepth)) {
    throw new Error('The WAV export format is invalid.');
  }

  const chosen = await dialog.showSaveDialog(win, {
    title: 'Export Cadence Audio',
    defaultPath: defaultName.toLowerCase().endsWith('.wav') ? defaultName : defaultName + '.wav',
    filters: [{ name: 'WAV Audio', extensions: ['wav'] }],
  });
  if (chosen.canceled || !chosen.filePath) return { canceled: true };

  const sessionId = randomUUID();
  const tempPath = path.join(
    path.dirname(chosen.filePath),
    '.' + path.basename(chosen.filePath) + '.' + sessionId + '.tmp',
  );
  const handle = await fs.promises.open(tempPath, 'wx');
  try {
    await handle.write(Buffer.alloc(44), 0, 44, 0);
  } catch (error) {
    await handle.close().catch(() => {});
    await fs.promises.unlink(tempPath).catch(() => {});
    throw error;
  }

  wavExportSessions.set(sessionId, {
    ownerWebContentsId: win.webContents.id,
    filePath: chosen.filePath,
    tempPath,
    handle,
    sampleRate,
    bitDepth,
    dataBytes: 0,
    position: 44,
  });
  return { canceled: false, sessionId, filePath: chosen.filePath };
}

async function writeWavExportChunk(win, sessionId, chunk) {
  const session = wavExportSessions.get(sessionId);
  if (!session || session.ownerWebContentsId !== win.webContents.id) {
    throw new Error('The WAV export session is no longer available.');
  }
  if (!(chunk instanceof Uint8Array) || chunk.byteLength === 0 || chunk.byteLength > 32 * 1024 * 1024) {
    throw new Error('The WAV render chunk has an invalid size.');
  }
  const nextBytes = session.dataBytes + chunk.byteLength;
  if (nextBytes > 0xffffffff - 36) {
    throw new Error('This export exceeds the 4 GB RIFF/WAV limit. Use shorter stems or a lower sample rate/bit depth.');
  }

  const buffer = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  let offset = 0;
  while (offset < buffer.length) {
    const result = await session.handle.write(buffer, offset, buffer.length - offset, session.position + offset);
    if (result.bytesWritten <= 0) throw new Error('Could not write the WAV render chunk to disk.');
    offset += result.bytesWritten;
  }
  session.position += buffer.length;
  session.dataBytes = nextBytes;
  return { bytesWritten: buffer.length, totalBytes: session.dataBytes };
}

async function finishWavExport(win, sessionId) {
  const session = wavExportSessions.get(sessionId);
  if (!session || session.ownerWebContentsId !== win.webContents.id) {
    throw new Error('The WAV export session is no longer available.');
  }
  try {
    await session.handle.write(createWavHeader(session.dataBytes, session.sampleRate, session.bitDepth), 0, 44, 0);
    await session.handle.sync();
    await session.handle.close();
    await fs.promises.rename(session.tempPath, session.filePath);
    wavExportSessions.delete(sessionId);
    return { filePath: session.filePath, byteLength: session.dataBytes + 44 };
  } catch (error) {
    wavExportSessions.delete(sessionId);
    await session.handle.close().catch(() => {});
    await fs.promises.unlink(session.tempPath).catch(() => {});
    throw error;
  }
}

async function cancelWavExport(win, sessionId) {
  const session = wavExportSessions.get(sessionId);
  if (!session || session.ownerWebContentsId !== win.webContents.id) return false;
  wavExportSessions.delete(sessionId);
  await session.handle.close().catch(() => {});
  await fs.promises.unlink(session.tempPath).catch(() => {});
  return true;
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


ipcMain.handle('cadence:media:probe-video-audio', async (event, inputFilePath) => {
  const win = getTrustedWindow(event);
  if (!win) throw new Error('Untrusted video audio probe request.');
  return inspectVideoAudio(inputFilePath);
});

ipcMain.handle('cadence:media:extract-video-audio', async (event, inputFilePath, streamIndexes) => {
  const win = getTrustedWindow(event);
  if (!win) throw new Error('Untrusted video audio extraction request.');
  return extractVideoAudio(inputFilePath, streamIndexes);
});

ipcMain.handle('cadence:media:read', async (event, mediaUrl) => {
  const win = getTrustedWindow(event);
  if (!win) throw new Error('Untrusted media read request.');
  return readImportedMediaAsset(mediaUrl);
});

ipcMain.handle('cadence:media:decode-range', async (event, mediaRef, sourceOffsetSec, sourceDurationSec, sampleRate) => {
  const win = getTrustedWindow(event);
  if (!win) throw new Error('Untrusted media range decode request.');
  return decodeImportedMediaRange(mediaRef, sourceOffsetSec, sourceDurationSec, sampleRate);
});

ipcMain.handle('cadence:export:wav:begin', async (event, options) => {
  const win = getTrustedWindow(event);
  if (!win) throw new Error('Untrusted WAV export request.');
  return beginWavExport(win, options);
});

ipcMain.handle('cadence:export:wav:write', async (event, sessionId, chunk) => {
  const win = getTrustedWindow(event);
  if (!win) throw new Error('Untrusted WAV export write request.');
  return writeWavExportChunk(win, sessionId, chunk);
});

ipcMain.handle('cadence:export:wav:finish', async (event, sessionId) => {
  const win = getTrustedWindow(event);
  if (!win) throw new Error('Untrusted WAV export finish request.');
  return finishWavExport(win, sessionId);
});

ipcMain.handle('cadence:export:wav:cancel', async (event, sessionId) => {
  const win = getTrustedWindow(event);
  if (!win) return false;
  return cancelWavExport(win, sessionId);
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
