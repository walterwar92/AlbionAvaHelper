import { app, BrowserWindow, ipcMain, globalShortcut, Tray, Menu, screen, nativeImage } from 'electron';
import path from 'path';
import { createConnection } from 'net';
import { WebSocketSync } from './ws-sync';
import { SettingsManager, ScanZoneConfig } from './settings-manager';
import { OffscreenCapture } from './offscreen-capture';
import { ScreenScanner } from './screen-scanner';

let mainWindow: BrowserWindow | null = null;
let isClickThroughEnabled = true;
let settingsWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let wsSync: WebSocketSync | null = null;
let settingsManager: SettingsManager;
let offscreenCapture: OffscreenCapture | null = null;
let screenScanner: ScreenScanner | null = null;

const isDev = process.env.NODE_ENV === 'development';

/** Try a single TCP connection to host:port, resolves true if open */
function tcpCheck(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = createConnection({ host, port, timeout: 800 });
    sock.once('connect', () => { sock.destroy(); resolve(true); });
    sock.once('error',   () => { sock.destroy(); resolve(false); });
    sock.once('timeout', () => { sock.destroy(); resolve(false); });
  });
}

/**
 * Probe port 5173 across all loopback variants until one answers.
 * Works regardless of whether Vite is on IPv4 (127.0.0.1) or IPv6 (::1).
 * Falls back to the ELECTRON_RENDERER_URL env if electron-vite set it.
 */
async function findDevServerUrl(timeoutMs = 20000): Promise<string> {
  // If electron-vite already told us the URL, trust it (but keep polling until port is up)
  const envUrl = process.env['ELECTRON_RENDERER_URL'];
  const port = 5173;
  // Candidates: IPv4 first (most common on Windows), then IPv6, then env hint
  const candidates: Array<{ host: string; url: string }> = [
    { host: '127.0.0.1', url: `http://127.0.0.1:${port}` },
    { host: '::1',       url: `http://[::1]:${port}` },
    { host: 'localhost', url: `http://localhost:${port}` },
  ];
  if (envUrl) {
    console.log('[Main] ELECTRON_RENDERER_URL =', envUrl);
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const { host, url } of candidates) {
      if (await tcpCheck(host, port)) {
        console.log('[Main] Dev server found at', url);
        return url;
      }
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Dev server not found on port ${port} after ${timeoutMs}ms`);
}

// Resolved once in app.whenReady; reused for every window
let devServerUrl: string | null = null;

function createOverlayWindow(): BrowserWindow {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;

  const win = new BrowserWindow({
    width,
    height,
    x: 0,
    y: 0,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    focusable: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Click-through: overlay doesn't capture mouse events
  win.setIgnoreMouseEvents(true, { forward: true });

  // Keep overlay on top of fullscreen apps
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true);

  if (isDev && devServerUrl) {
    win.loadURL(devServerUrl).catch((err) => console.error('[Main] loadURL failed:', err.message));
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  return win;
}

function createSettingsWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 800,
    height: 600,
    frame: true,
    resizable: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (isDev && devServerUrl) {
    win.loadURL(devServerUrl + '#/settings').catch((err) => console.error('[Main] loadURL failed:', err.message));
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'), {
      hash: '/settings',
    });
  }

  win.on('closed', () => {
    settingsWindow = null;
  });

  return win;
}

function createTray(): Tray {
  // Try app-relative path first (dev), then resources (packaged)
  const candidates = [
    path.join(__dirname, '../../assets/icons/tray-icon.png'),
    path.join(process.resourcesPath ?? '', 'assets/icons/tray-icon.png'),
    path.join(app.getAppPath(), 'assets/icons/tray-icon.png'),
  ];

  const foundPath = candidates.find((p) => {
    try {
      return require('fs').existsSync(p);
    } catch {
      return false;
    }
  });

  // Use nativeImage for reliable loading; fall back to empty 16x16 if no file found
  let icon: Electron.NativeImage;
  if (foundPath) {
    icon = nativeImage.createFromPath(foundPath);
    if (icon.isEmpty()) {
      console.warn('[Main] nativeImage loaded but is empty for path:', foundPath);
      icon = nativeImage.createEmpty();
    }
  } else {
    console.warn('[Main] No tray icon file found, using empty icon');
    icon = nativeImage.createEmpty();
  }

  const newTray = new Tray(icon);

  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Show/Hide Overlay',
      click: () => {
        if (mainWindow?.isVisible()) {
          mainWindow.hide();
        } else {
          mainWindow?.show();
        }
      },
    },
    {
      label: 'Settings',
      click: () => {
        if (!settingsWindow) {
          settingsWindow = createSettingsWindow();
        } else {
          settingsWindow.focus();
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        app.quit();
      },
    },
  ]);

  newTray.setToolTip('Albion Dungeon HUD');
  newTray.setContextMenu(contextMenu);

  return newTray;
}

function registerGlobalShortcuts(): void {
  // Toggle overlay visibility
  globalShortcut.register('Alt+H', () => {
    if (mainWindow?.isVisible()) {
      mainWindow.hide();
    } else {
      mainWindow?.show();
    }
  });

  // Toggle click-through (for repositioning elements)
  globalShortcut.register('Alt+L', () => {
    isClickThroughEnabled = !isClickThroughEnabled;
    mainWindow?.setIgnoreMouseEvents(isClickThroughEnabled, { forward: true });
    mainWindow?.webContents.send('overlay:click-through-changed', isClickThroughEnabled);
  });

  // Open settings
  globalShortcut.register('Alt+S', () => {
    if (!settingsWindow) {
      settingsWindow = createSettingsWindow();
    } else {
      settingsWindow.focus();
    }
  });

  // Toggle zone setup mode (screen scanner)
  globalShortcut.register('Alt+Z', () => {
    mainWindow?.webContents.send('scanner:toggle-setup');
    // Disable click-through so user can interact with zone rectangles
    if (mainWindow) {
      isClickThroughEnabled = false;
      mainWindow.setIgnoreMouseEvents(false);
      mainWindow.webContents.send('overlay:click-through-changed', false);
    }
  });
}

function setupIPC(): void {
  // Settings
  ipcMain.handle('settings:get', () => settingsManager.getAll());
  ipcMain.handle('settings:set', (_event, key: string, value: unknown) => {
    settingsManager.set(key as keyof import('./settings-manager').OverlaySettings, value as any);

    // Propagate relevant settings changes to WS sync
    if (key === 'playerName' && wsSync) {
      wsSync.setPlayerName(value as string);
    }
    if (key === 'serverUrl' && wsSync) {
      wsSync.setServerUrl(value as string);
    }
  });

  // Overlay control
  ipcMain.on('overlay:set-click-through', (_event, enabled: boolean) => {
    mainWindow?.setIgnoreMouseEvents(enabled, { forward: true });
  });

  ipcMain.on('overlay:set-opacity', (_event, opacity: number) => {
    mainWindow?.setOpacity(opacity);
  });

  // Room / sync
  ipcMain.handle('sync:create-room', async () => {
    return wsSync?.createRoom();
  });

  ipcMain.handle('sync:join-room', async (_event, roomCode: string) => {
    return wsSync?.joinRoom(roomCode);
  });

  ipcMain.handle('sync:leave-room', async () => {
    return wsSync?.leaveRoom();
  });

  // Ping system
  ipcMain.on('ping:send', (_event, pingType: string, message?: string) => {
    wsSync?.sendPing(pingType, message);
  });

  // Screen scanner
  ipcMain.handle('scanner:get-zones', () => {
    return settingsManager.get('scanZones');
  });

  ipcMain.handle('scanner:save-zones', (_event, zones: ScanZoneConfig[]) => {
    settingsManager.set('scanZones', zones);
    screenScanner?.updateZones(zones);
  });

  ipcMain.handle('scanner:capture-screenshot', async () => {
    return offscreenCapture?.captureFullScreen() ?? '';
  });

  ipcMain.handle('scanner:set-enabled', (_event, enabled: boolean) => {
    settingsManager.set('scannerEnabled', enabled);
    screenScanner?.setEnabled(enabled);
  });

  ipcMain.handle('scanner:get-learned-cooldowns', () => {
    return settingsManager.get('learnedCooldowns');
  });

  ipcMain.handle('scanner:reset-learned-cooldowns', () => {
    screenScanner?.resetLearnedDurations();
  });
}

// ─── App Lifecycle ───────────────────────────────────────────────────────

app.whenReady().then(async () => {
  settingsManager = new SettingsManager();

  // In dev mode: probe loopback addresses to find which one Vite is on.
  // This handles Windows IPv4/IPv6 ambiguity (Vite may bind ::1 or 127.0.0.1).
  if (isDev) {
    console.log('[Main] Waiting for Vite dev server...');
    devServerUrl = await findDevServerUrl(3000).catch((err) => {
      console.warn('[Main] Dev server not found, will try file fallback:', err.message);
      return null;
    });
  }

  mainWindow = createOverlayWindow();

  try {
    tray = createTray();
  } catch (err: any) {
    console.warn('[Main] Tray icon failed to load (app will continue without tray):', err.message);
  }

  registerGlobalShortcuts();
  setupIPC();

  // Connect to sync server (non-fatal — server may be temporarily unavailable)
  const serverUrl = settingsManager.get('serverUrl') || 'ws://185.103.102.157:3001/ws';
  const playerName = settingsManager.get('playerName') || 'Player';
  wsSync = new WebSocketSync(serverUrl, mainWindow, playerName);
  wsSync.connect().catch((err) => {
    console.warn('[Main] Sync server unavailable:', err.message);
  });

  // Initialize screen scanner (non-fatal — user may not have zones configured yet)
  try {
    offscreenCapture = new OffscreenCapture();
    await offscreenCapture.initialize();

    screenScanner = new ScreenScanner(mainWindow!, settingsManager, offscreenCapture);
    await screenScanner.start();

    // Forward scanner cooldown events to renderer + WS sync
    screenScanner.on('cooldown-detected', (event) => {
      mainWindow?.webContents.send('cooldown:local-update', event);
      wsSync?.sendCooldownEvent(event.abilityId, event.cooldownMs);
    });

    console.log('[Main] Screen scanner initialized');
  } catch (err: any) {
    console.warn('[Main] Screen scanner failed to init:', err.message);
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  wsSync?.destroy();
  screenScanner?.stop();
  offscreenCapture?.destroy();
});

app.on('window-all-closed', () => {
  // Don't quit — keep running in tray
});
