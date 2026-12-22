'use strict';

const fs = require('fs');
const path = require('path');
const {
  app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, dialog, shell, Notification, session,
} = require('electron');

const { ProfileStore } = require('./src/profile-store');
const { SerialManager } = require('./src/serial');
const { ActionExecutor } = require('./src/actions');
const { createIconTools } = require('./src/icons');
const { normalizeAction } = require('./src/profile-schema');

app.setName('Deck Studio');

const APP_ROOT = __dirname;
const IS_DEV = process.argv.includes('--dev') || !app.isPackaged;
const START_MINIMIZED = process.argv.includes('--minimized');
const { loadIconFromFile, normalizeImportedProfile } = createIconTools(nativeImage);

let mainWindow = null;
let tray = null;
let isQuitting = false;
let trayHintShown = false;

let profileStore = null;
let serialManager = null;
let actionExecutor = null;
let syncChain = Promise.resolve();

const appLogs = [];

function dataDir() {
  if (process.env.DECK_STUDIO_DATA_DIR) return path.resolve(process.env.DECK_STUDIO_DATA_DIR);
  return path.join(app.getPath('userData'), 'data');
}

function seedProfilePath() {
  return path.join(APP_ROOT, 'profiles', 'example-profile.json');
}

function appLogger(level, message) {
  const line = `[${level}] ${message}`;
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function pushLog(entry) {
  const log = {
    at: entry.at || new Date().toISOString(),
    level: entry.level || 'info',
    source: entry.source || 'app',
    direction: entry.direction || '',
    text: String(entry.text || ''),
  };
  appLogs.push(log);
  if (appLogs.length > 400) appLogs.shift();
  sendToRenderer('app:log', log);
}

function formatSerialLog(entry) {
  const arrow = entry.direction === 'out' ? '→' : entry.direction === 'in' ? '←' : '•';
  return `${arrow} ${entry.text}`;
}

function queueSync(profile) {
  const run = syncChain.then(async () => {
    const status = await serialManager.syncProfile(profile);
    return {
      ok: true,
      device: serialManager.deviceInfo,
      status,
    };
  });
  syncChain = run.catch(() => {});
  return run;
}

async function handleKeyPress(msg) {
  const index = Number(msg.index);
  const profile = profileStore ? profileStore.getActiveProfile() : null;
  const key = profile && Number.isInteger(index) ? profile.keys[index] : null;
  if (!key) {
    pushLog({ source: 'device', level: 'warn', text: `Bilinmeyen tuş olayı: ${JSON.stringify(msg)}` });
    return;
  }
  const hid = msg.hid === true;
  const action = key.action || { type: 'none' };
  sendToRenderer('serial:keyPress', {
    index,
    label: key.label || `Tuş ${index + 1}`,
    actionType: action.type,
    hid,
  });
  pushLog({
    source: 'device',
    level: 'info',
    text: `Tuş ${index + 1} (${key.label || 'Etiketsiz'}) basıldı${hid ? ' · HID tarafından gönderildi' : ''}`,
  });

  // HID modunda basit kisayolu ESP32 USB klavye olarak zaten gönderdi.
  // Ayni eylemi PC'de ikinci kez calistirmamak icin atla.
  if (hid && action.type === 'shortcut') {
    sendToRenderer('action:result', {
      ok: true,
      skipped: true,
      via: 'hid',
      index,
      type: action.type,
      message: 'Kısayol ESP32 tarafından HID olarak gönderildi.',
    });
    return;
  }

  try {
    const result = await actionExecutor.execute(action);
    sendToRenderer('action:result', {
      ok: true,
      via: 'pc',
      index,
      type: action.type,
      result,
    });
  } catch (err) {
    pushLog({ source: 'action', level: 'error', text: err.message });
    sendToRenderer('action:result', {
      ok: false,
      via: 'pc',
      index,
      type: action.type,
      message: err.message,
    });
  }
}

function buildTrayMenu() {
  const connected = serialManager && serialManager.connected;
  const pathLabel = connected ? `Bağlı: ${serialManager.portPath}` : 'Bağlı değil';
  const device = serialManager && serialManager.deviceInfo;
  const driver = device && device.driver ? ` · ${device.driver}` : '';
  return Menu.buildFromTemplate([
    { label: 'Deck Studio', enabled: false },
    { label: `Cihaz: ${pathLabel}${driver}`, enabled: false },
    { type: 'separator' },
    { label: 'Pencereyi Göster', click: () => showWindow() },
    {
      label: 'Profili Cihaza Gönder',
      enabled: Boolean(connected && profileStore && profileStore.getActiveProfile()),
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('app:command', { name: 'sync' });
        }
      },
    },
    {
      label: 'Bağlantıyı Kes',
      enabled: Boolean(connected),
      click: () => {
        if (serialManager) serialManager.disconnect().catch(() => {});
      },
    },
    { type: 'separator' },
    { label: 'Çıkış', click: () => quitApp() },
  ]);
}

function updateTray() {
  if (!tray) return;
  const connected = serialManager && serialManager.connected;
  const info = serialManager && serialManager.deviceInfo;
  tray.setToolTip(
    connected
      ? `Deck Studio — ${serialManager.portPath}${info && info.driver ? ` (${info.driver})` : ''}`
      : 'Deck Studio — Bağlı değil',
  );
  tray.setContextMenu(buildTrayMenu());
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  const trayPath = path.join(APP_ROOT, 'assets', 'tray.png');
  let image = nativeImage.createFromPath(trayPath);
  if (image.isEmpty()) image = nativeImage.createEmpty();
  tray = new Tray(image);
  tray.on('double-click', () => showWindow());
  tray.on('click', () => showWindow());
  updateTray();
}

function createWindow() {
  const iconPath = path.join(APP_ROOT, 'assets', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    frame: true,
    autoHideMenuBar: true,
    backgroundColor: '#070c15',
    title: 'Deck Studio',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(APP_ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      webSecurity: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow.webContents.getURL();
    if (url !== current) event.preventDefault();
  });
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (!IS_DEV) return;
    if (input.type === 'keyDown' && input.key === 'F12') {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    appLogger('error', `Renderer cekirdegi kapandi: ${details.reason}`);
  });

  mainWindow.once('ready-to-show', () => {
    if (!START_MINIMIZED) mainWindow.show();
  });
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
      if (!trayHintShown && Notification.isSupported()) {
        trayHintShown = true;
        try {
          new Notification({
            title: 'Deck Studio arka planda çalışıyor',
            body: 'Uygulama sistem tepsisinde açık. Tuş atamalarını dinlemeye devam ediyor.',
          }).show();
        } catch {
          // bildirim gosterilemediyse sorun degil
        }
      }
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadFile(path.join(APP_ROOT, 'renderer', 'index.html'));
}

function quitApp() {
  isQuitting = true;
  if (serialManager) serialManager.disconnect().catch(() => {});
  app.quit();
}

function registerIpc() {
  ipcMain.handle('app:bootstrap', () => ({
    profiles: profileStore.listProfiles(),
    activeId: profileStore.getActiveId(),
    activeProfile: profileStore.getActiveProfile(),
    serial: serialManager.status(),
    logs: appLogs.slice(-150),
    appVersion: app.getVersion(),
    platform: process.platform,
    dataDir: dataDir(),
  }));

  ipcMain.handle('profiles:list', () => profileStore.listProfiles());

  ipcMain.handle('profiles:get', (_event, id) => {
    const profile = profileStore.getProfile(String(id));
    if (!profile) throw new Error('Profil bulunamadı.');
    return profile;
  });

  ipcMain.handle('profiles:save', (_event, profile) => profileStore.saveProfile(profile));

  ipcMain.handle('profiles:setActive', (_event, id) => {
    const profile = profileStore.setActive(String(id));
    return {
      profile,
      profiles: profileStore.listProfiles(),
    };
  });

  ipcMain.handle('profiles:create', (_event, options = {}) => {
    const profile = profileStore.createProfile({
      name: typeof options.name === 'string' ? options.name : 'Yeni Profil',
      rows: Number(options.rows) === 2 ? 2 : 3,
    });
    return { profile, profiles: profileStore.listProfiles() };
  });

  ipcMain.handle('profiles:duplicate', (_event, id) => {
    const profile = profileStore.duplicateProfile(String(id));
    return { profile, profiles: profileStore.listProfiles() };
  });

  ipcMain.handle('profiles:delete', (_event, id) => {
    const profile = profileStore.deleteProfile(String(id));
    return { profile, profiles: profileStore.listProfiles() };
  });

  ipcMain.handle('profiles:export', async (_event, id) => {
    const profile = profileStore.getProfile(String(id));
    if (!profile) throw new Error('Dışa aktarılacak profil bulunamadı.');
    const safeName = profile.name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'profil';
    const result = await dialog.showSaveDialog(mainWindow || undefined, {
      title: 'Profili Dışa Aktar',
      defaultPath: path.join(app.getPath('documents'), `${safeName}.json`),
      filters: [{ name: 'Deck Studio Profili', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    fs.writeFileSync(result.filePath, `${JSON.stringify(profile, null, 2)}\n`, 'utf8');
    pushLog({ source: 'app', text: `Profil dışa aktarıldı: ${result.filePath}` });
    return { canceled: false, filePath: result.filePath };
  });

  ipcMain.handle('profiles:import', async () => {
    const result = await dialog.showOpenDialog(mainWindow || undefined, {
      title: 'Profil İçe Aktar',
      properties: ['openFile'],
      filters: [{ name: 'Deck Studio Profili', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    const filePath = result.filePaths[0];
    let raw;
    try {
      const stat = fs.statSync(filePath);
      if (stat.size > 12 * 1024 * 1024) throw new Error('Profil dosyası 12 MB sinirini asiyor.');
      raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (err) {
      throw new Error(`Profil dosyası okunamadı: ${err.message}`);
    }
    const cleaned = normalizeImportedProfile(raw);
    const profile = profileStore.importProfile(cleaned);
    pushLog({ source: 'app', text: `Profil içe aktarıldı: ${profile.name}` });
    return { canceled: false, profile, profiles: profileStore.listProfiles() };
  });

  ipcMain.handle('icons:pick', async () => {
    const result = await dialog.showOpenDialog(mainWindow || undefined, {
      title: 'Simge Seç (PNG / JPG)',
      properties: ['openFile'],
      filters: [
        { name: 'Görseller (PNG, JPG)', extensions: ['png', 'jpg', 'jpeg'] },
        { name: 'Tüm Dosyalar', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    const dataUrl = loadIconFromFile(result.filePaths[0]);
    return { canceled: false, dataUrl, fileName: path.basename(result.filePaths[0]) };
  });

  ipcMain.handle('dialog:pickExecutable', async () => {
    const result = await dialog.showOpenDialog(mainWindow || undefined, {
      title: 'Program Seç',
      properties: ['openFile'],
      filters: [
        { name: 'Programlar', extensions: ['exe', 'lnk', 'bat', 'cmd', 'com'] },
        { name: 'Tüm Dosyalar', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('serial:listPorts', () => serialManager.listPorts());

  ipcMain.handle('serial:connect', async (_event, portPath) => {
    const status = await serialManager.connect(String(portPath));
    return status;
  });

  ipcMain.handle('serial:disconnect', async () => {
    await serialManager.disconnect();
    return serialManager.status();
  });

  ipcMain.handle('serial:sync', async (_event, profile) => {
    if (!profile || typeof profile !== 'object') throw new Error('Senkronize edilecek profil geçersiz.');
    // Renderer'daki son degisiklikler de diske yazilsin. Profil degistirme yarisi
    // sirasinda eski snapshot gelirse bile bu, cihaza gonderilecek profildir;
    // hemen ardindan yeni etkin profil icin ikinci bir senkronizasyon kuyruklanir.
    const saved = profileStore.saveProfile(profile);
    pushLog({ source: 'sync', text: `Senkronizasyon başladı: ${saved.name}` });
    try {
      const result = await queueSync(saved);
      pushLog({ source: 'sync', text: `Senkronizasyon tamamlandı: ${saved.name}` });
      return result;
    } catch (err) {
      pushLog({ source: 'sync', level: 'error', text: `Senkronizasyon hatası: ${err.message}` });
      throw err;
    }
  });

  ipcMain.handle('serial:setBrightness', async (_event, value) => {
    await serialManager.setBrightnessLive(Number(value));
    return { ok: true };
  });

  ipcMain.handle('serial:calibrateTouch', async () => {
    if (!serialManager.connected) throw new Error('Dokunmatik kalibrasyonu için cihaz bağlı olmalı.');
    await serialManager.sendCalibrateTouch();
    return { ok: true };
  });

  ipcMain.handle('serial:readId', async () => {
    if (!serialManager.connected) throw new Error('Sürücü kimliği okumak için cihaz bağlı olmalı.');
    return serialManager.readDisplayId();
  });

  ipcMain.handle('actions:test', async (_event, rawAction) => {
    const action = normalizeAction(rawAction);
    if (action.type === 'none') throw new Error('Test edilecek bir eylem yok.');
    return actionExecutor.execute(action);
  });
}

function initServices() {
  const dir = dataDir();
  profileStore = new ProfileStore({
    dataDir: dir,
    seedPath: seedProfilePath(),
    logger: appLogger,
  }).init();
  actionExecutor = new ActionExecutor({
    openPath: (target) => shell.openPath(target),
    openExternal: (url) => shell.openExternal(url),
    logger: appLogger,
  });
  serialManager = new SerialManager({ logger: appLogger });
  if (process.env.DECK_STUDIO_PORT) {
    // Otomatik test / gelistirme icin: uygulama acilinca bu porta baglanmayi dene.
    serialManager.connect(process.env.DECK_STUDIO_PORT).catch((err) => {
      appLogger('warn', `Otomatik port baglantisi basarisiz: ${err.message}`);
    });
  }

  serialManager.on('status', (status) => {
    sendToRenderer('serial:status', status);
    updateTray();
  });
  serialManager.on('device', (info) => {
    sendToRenderer('serial:device', info);
  });
  serialManager.on('keyPress', (msg) => {
    handleKeyPress(msg).catch((err) => {
      appLogger('error', `Tuş işlenemedi: ${err.message}`);
    });
  });
  serialManager.on('displayId', (info) => {
    sendToRenderer('serial:displayId', info);
  });
  serialManager.on('touchCal', (info) => {
    sendToRenderer('serial:touchCal', info);
  });
  serialManager.on('calibrationStarted', (info) => {
    sendToRenderer('serial:calibrationStarted', info);
  });
  serialManager.on('syncProgress', (info) => {
    sendToRenderer('serial:syncProgress', info);
  });
  serialManager.on('log', (entry) => {
    pushLog({
      at: entry.at,
      level: entry.level,
      source: 'serial',
      direction: entry.direction,
      text: formatSerialLog(entry),
    });
  });
  serialManager.on('portError', (err) => {
    pushLog({ source: 'serial', level: 'error', text: err.message });
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());

  app.whenReady().then(() => {
    if (process.platform === 'win32') app.setAppUserModelId('com.deckstudio.app');
    try {
      session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    } catch {
      // yoksay
    }

    initServices();
    registerIpc();
    createWindow();
    createTray();

    if (process.env.DECK_STUDIO_DEBUG === '1') {
      mainWindow.webContents.once('did-finish-load', () => mainWindow.webContents.openDevTools({ mode: 'detach' }));
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showWindow();
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    if (serialManager) serialManager.disconnect().catch(() => {});
  });

  app.on('window-all-closed', () => {
    // Tray uygulamasi: pencere kapatilsa da arka planda calismaya devam et.
    if (process.platform !== 'darwin' && isQuitting) app.quit();
  });
}
