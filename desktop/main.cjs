// PROJECT C.U.R.E. — Cross-Platform Standalone Electron Main Process (Windows .exe · macOS .dmg · Linux)
// I.R.A.I. Corp · Biomedical Intelligence & Computational Research Workstation
const { app, BrowserWindow, Menu, shell, dialog, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const http = require('node:http');
const { spawn } = require('node:child_process');

const APP_ID = 'com.iraicorp.projectcure';
if (process.platform === 'win32') {
  app.setAppUserModelId(APP_ID);
}

// Prevent duplicate desktop instances from colliding on SQLite or local port state
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

let mainWindow = null;
let serverProcess = null;
let activePort = 3000;
let autoUpdaterRef = null;

function resolveAppIconPath() {
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const candidates = [
    path.join(process.resourcesPath || '', 'icons', iconFile),
    path.join(__dirname, 'icons', iconFile),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

function sendUpdateEvent(payload) {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('cure:update-event', {
        ...payload,
        currentVersion: app.getVersion(),
        timestamp: new Date().toISOString(),
      });
    }
  } catch {
    // ignore if window already closed
  }
}

function initAutoUpdater() {
  if (!app.isPackaged) return null;
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('checking-for-update', () => {
      sendUpdateEvent({ status: 'checking' });
    });
    autoUpdater.on('update-available', (info) => {
      sendUpdateEvent({
        status: 'update_available',
        latestVersion: info?.version || '',
      });
    });
    autoUpdater.on('update-not-available', (info) => {
      sendUpdateEvent({
        status: 'up_to_date',
        latestVersion: info?.version || app.getVersion(),
      });
    });
    autoUpdater.on('update-downloaded', (info) => {
      const versionLabel = info?.version ? `v${info.version}` : 'a new version';
      sendUpdateEvent({
        status: 'update_downloaded',
        latestVersion: info?.version || '',
      });
      dialog
        .showMessageBox(mainWindow || undefined, {
          type: 'info',
          title: 'PROJECT C.U.R.E. Update Ready',
          message: `PROJECT C.U.R.E. ${versionLabel} has been downloaded.`,
          detail: 'Restart now to install the latest release, or continue working and update automatically on quit.',
          buttons: ['Restart & Install', 'Later'],
          defaultId: 0,
        })
        .then(({ response }) => {
          if (response === 0) {
            stopEmbeddedBackend();
            autoUpdater.quitAndInstall();
          }
        })
        .catch(() => {});
    });
    autoUpdater.on('error', (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`[CURE-Updater] ${msg}\n`);
      sendUpdateEvent({ status: 'error', error: msg });
    });
    autoUpdaterRef = autoUpdater;
    // Non-blocking startup update check
    autoUpdater.checkForUpdatesAndNotify().catch(() => {});
    return autoUpdater;
  } catch {
    return null;
  }
}

async function checkForAppUpdates(interactive = false) {
  if (!app.isPackaged) {
    if (interactive) {
      await dialog.showMessageBox(mainWindow || undefined, {
        type: 'info',
        title: 'PROJECT C.U.R.E. Updates',
        message: 'Auto-updates are active in packaged .exe / .dmg releases.',
        detail: `Current development build version: v${app.getVersion()}`,
      });
    }
    const devResult = { status: 'dev_mode', currentVersion: app.getVersion() };
    sendUpdateEvent(devResult);
    return devResult;
  }
  const updater = autoUpdaterRef || initAutoUpdater();
  if (!updater) {
    return { status: 'unavailable', currentVersion: app.getVersion() };
  }
  try {
    sendUpdateEvent({ status: 'checking' });
    const result = await updater.checkForUpdates();
    const nextVersion = result?.updateInfo?.version;
    const isNewer = Boolean(nextVersion && nextVersion !== app.getVersion());
    if (interactive && !isNewer) {
      await dialog.showMessageBox(mainWindow || undefined, {
        type: 'info',
        title: 'PROJECT C.U.R.E. is Up to Date',
        message: `You are running the latest version (v${app.getVersion()}).`,
      });
    }
    const payload = {
      status: isNewer ? 'update_available' : 'up_to_date',
      currentVersion: app.getVersion(),
      latestVersion: nextVersion || app.getVersion(),
    };
    sendUpdateEvent(payload);
    return payload;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (interactive) {
      await dialog.showMessageBox(mainWindow || undefined, {
        type: 'warning',
        title: 'Update Check Failed',
        message: 'Unable to reach GitHub Releases for PROJECT C.U.R.E. updates.',
        detail: message,
      });
    }
    const errPayload = { status: 'error', error: message, currentVersion: app.getVersion() };
    sendUpdateEvent(errPayload);
    return errPayload;
  }
}

function findAvailablePort(preferredPort = 3000) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.on('error', reject);
      fallback.listen(0, '127.0.0.1', () => {
        const addr = fallback.address();
        const port = typeof addr === 'object' && addr ? addr.port : 34123;
        fallback.close(() => resolve(port));
      });
    });
    server.listen(preferredPort, '127.0.0.1', () => {
      server.close(() => resolve(preferredPort));
    });
  });
}

function waitForBackend(port, timeoutMs = 30000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (serverProcess && serverProcess.exitCode !== null) {
        reject(new Error(`Embedded server exited early with code ${serverProcess.exitCode}.`));
        return;
      }
      const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else if (Date.now() - started > timeoutMs) {
          reject(new Error(`Backend health check returned HTTP ${res.statusCode}`));
        } else {
          setTimeout(attempt, 250);
        }
      });
      req.on('error', () => {
        if (Date.now() - started > timeoutMs) {
          reject(new Error('Timed out waiting for embedded PROJECT C.U.R.E. server to start.'));
        } else {
          setTimeout(attempt, 250);
        }
      });
      req.end();
    };
    attempt();
  });
}

function parseSimpleEnvFile(filePath) {
  const parsed = {};
  if (!fs.existsSync(filePath)) return parsed;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) parsed[key] = value;
  }
  return parsed;
}

function ensureUserEnvFile(userDataDir) {
  const envFile = path.join(userDataDir, 'cure.env');
  if (!fs.existsSync(envFile)) {
    const template = [
      '# PROJECT C.U.R.E. — Standalone Desktop Configuration',
      '# Restart PROJECT C.U.R.E. after editing this file.',
      '#',
      '# Optional: Set your Gemini API key to enable AI Research & CellGemma plain-English narration:',
      '# GEMINI_API_KEY=your_gemini_api_key_here',
      '#',
      '# Optional: Custom JWT / encryption secrets (auto-generated if omitted):',
      '# CURE_SESSION_SECRET=',
      '# CURE_MASTER_KEY=',
      '',
    ].join('\n');
    try {
      fs.writeFileSync(envFile, template, 'utf8');
    } catch {
      // ignore non-fatal write errors
    }
  }
  return envFile;
}

function resolveRuntimePaths() {
  const isPackaged = app.isPackaged;
  const resourcesRoot = isPackaged ? process.resourcesPath : path.resolve(__dirname, '..');
  const distDir = path.join(resourcesRoot, 'dist');

  // Co-located inside app.asar.unpacked so Node ESM resolves native better-sqlite3 on Windows, macOS & Linux
  const unpackedServerEntry = path.join(resourcesRoot, 'app.asar.unpacked', 'dist-server', 'server.mjs');
  const directServerEntry = path.join(resourcesRoot, 'dist-server', 'server.mjs');
  const serverEntry =
    isPackaged && fs.existsSync(unpackedServerEntry) ? unpackedServerEntry : directServerEntry;

  const userDataDir = app.getPath('userData');
  const dataDir = path.join(userDataDir, 'data');
  const uploadsDir = path.join(dataDir, 'uploads');
  const userEnvFile = ensureUserEnvFile(userDataDir);

  fs.mkdirSync(uploadsDir, { recursive: true });
  return { resourcesRoot, distDir, serverEntry, userDataDir, dataDir, uploadsDir, userEnvFile };
}

async function launchEmbeddedBackend() {
  const paths = resolveRuntimePaths();
  if (!fs.existsSync(paths.serverEntry)) {
    throw new Error(
      `Standalone server bundle missing at ${paths.serverEntry}. Run "npm run build:standalone" before launching Electron.`
    );
  }

  activePort = await findAvailablePort(3000);
  const userEnv = parseSimpleEnvFile(paths.userEnvFile);
  const env = {
    ...process.env,
    ...userEnv,
    NODE_ENV: 'production',
    CURE_HOST: '127.0.0.1',
    PORT: String(activePort),
    CURE_DB_PATH: path.join(paths.dataDir, 'cure.db'),
    CURE_UPLOAD_DIR: paths.uploadsDir,
    CURE_DIST_DIR: paths.distDir,
    ELECTRON_RUN_AS_NODE: '1',
  };

  serverProcess = spawn(process.execPath, [paths.serverEntry], {
    cwd: path.dirname(paths.serverEntry),
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let recentStderr = '';
  serverProcess.stdout.on('data', (chunk) => {
    process.stdout.write(`[CURE-Backend] ${chunk}`);
  });
  serverProcess.stderr.on('data', (chunk) => {
    const text = String(chunk);
    recentStderr = (recentStderr + text).slice(-2000);
    process.stderr.write(`[CURE-Backend] ${text}`);
  });

  try {
    await waitForBackend(activePort);
  } catch (err) {
    const baseMsg = err instanceof Error ? err.message : String(err);
    throw new Error(recentStderr ? `${baseMsg}\n\nBackend log:\n${recentStderr}` : baseMsg);
  }
}

function buildApplicationMenu(userDataDir, userEnvFile) {
  const template = [
    ...(process.platform === 'darwin'
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Open Configuration File (cure.env)',
          click: () => {
            shell.openPath(userEnvFile);
          },
        },
        {
          label: 'Open Local Research Data Folder',
          click: () => {
            shell.openPath(userDataDir);
          },
        },
        { type: 'separator' },
        process.platform === 'darwin' ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Check for Updates...',
          click: () => {
            void checkForAppUpdates(true);
          },
        },
        { type: 'separator' },
        {
          label: `PROJECT C.U.R.E. v${app.getVersion()} (I.R.A.I. Corp)`,
          enabled: false,
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createMainWindow() {
  const iconPath = resolveAppIconPath();
  mainWindow = new BrowserWindow({
    width: 1460,
    height: 940,
    minWidth: 1080,
    minHeight: 720,
    title: 'PROJECT C.U.R.E. — I.R.A.I. Corp',
    icon: iconPath,
    backgroundColor: '#070B12',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Restrict external links to user's default system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(`http://127.0.0.1:${activePort}`)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  await mainWindow.loadURL(`http://127.0.0.1:${activePort}`);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function stopEmbeddedBackend() {
  if (!serverProcess) return;
  const proc = serverProcess;
  serverProcess = null;
  try {
    if (!proc.killed) {
      if (process.platform === 'win32') {
        proc.kill();
      } else {
        proc.kill('SIGTERM');
      }
    }
  } catch {
    // ignore already-exited child
  }
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return;
  const paths = resolveRuntimePaths();
  ipcMain.handle('cure:check-updates', () => checkForAppUpdates(false));
  ipcMain.handle('cure:get-desktop-info', () => {
    const env = parseSimpleEnvFile(paths.userEnvFile);
    const geminiConfigured = Boolean(
      (env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim()) ||
        (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim())
    );
    return {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      isPackaged: app.isPackaged,
      userEnvPath: paths.userEnvFile,
      dataDir: paths.dataDir,
      geminiConfigured,
    };
  });
  ipcMain.handle('cure:open-config-file', async () => {
    await shell.openPath(paths.userEnvFile);
    return { ok: true, path: paths.userEnvFile };
  });
  ipcMain.handle('cure:open-data-folder', async () => {
    await shell.openPath(paths.userDataDir);
    return { ok: true, path: paths.userDataDir };
  });
  ipcMain.handle('cure:restart-app', () => {
    stopEmbeddedBackend();
    app.relaunch();
    app.exit(0);
    return { ok: true };
  });
  ipcMain.handle('cure:install-update', () => {
    if (autoUpdaterRef) {
      stopEmbeddedBackend();
      autoUpdaterRef.quitAndInstall();
      return { ok: true };
    }
    return { ok: false };
  });
  try {
    buildApplicationMenu(paths.userDataDir, paths.userEnvFile);
    await launchEmbeddedBackend();
    await createMainWindow();
    initAutoUpdater();
  } catch (err) {
    dialog.showErrorBox(
      'PROJECT C.U.R.E. Startup Error',
      err instanceof Error ? err.message : String(err)
    );
    stopEmbeddedBackend();
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createMainWindow();
  }
});

app.on('before-quit', () => {
  stopEmbeddedBackend();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    stopEmbeddedBackend();
    app.quit();
  }
});
