'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') return;
  ipcRenderer.on(channel, (_event, payload) => {
    try {
      callback(payload);
    } catch (err) {
      console.error(`Renderer listener hatası (${channel}):`, err);
    }
  });
}

contextBridge.exposeInMainWorld('deck', {
  bootstrap: () => ipcRenderer.invoke('app:bootstrap'),

  profiles: {
    list: () => ipcRenderer.invoke('profiles:list'),
    get: (id) => ipcRenderer.invoke('profiles:get', id),
    save: (profile) => ipcRenderer.invoke('profiles:save', profile),
    setActive: (id) => ipcRenderer.invoke('profiles:setActive', id),
    create: (options) => ipcRenderer.invoke('profiles:create', options),
    duplicate: (id) => ipcRenderer.invoke('profiles:duplicate', id),
    delete: (id) => ipcRenderer.invoke('profiles:delete', id),
    export: (id) => ipcRenderer.invoke('profiles:export', id),
    import: () => ipcRenderer.invoke('profiles:import'),
  },

  icons: {
    pick: () => ipcRenderer.invoke('icons:pick'),
  },

  pickExecutable: () => ipcRenderer.invoke('dialog:pickExecutable'),

  serial: {
    listPorts: () => ipcRenderer.invoke('serial:listPorts'),
    connect: (portPath) => ipcRenderer.invoke('serial:connect', portPath),
    disconnect: () => ipcRenderer.invoke('serial:disconnect'),
    sync: (profile) => ipcRenderer.invoke('serial:sync', profile),
    setBrightness: (value) => ipcRenderer.invoke('serial:setBrightness', value),
    calibrateTouch: () => ipcRenderer.invoke('serial:calibrateTouch'),
    readId: () => ipcRenderer.invoke('serial:readId'),
  },

  actions: {
    test: (action) => ipcRenderer.invoke('actions:test', action),
  },

  onSerialStatus: (cb) => subscribe('serial:status', cb),
  onSerialDevice: (cb) => subscribe('serial:device', cb),
  onKeyPress: (cb) => subscribe('serial:keyPress', cb),
  onSyncProgress: (cb) => subscribe('serial:syncProgress', cb),
  onDisplayId: (cb) => subscribe('serial:displayId', cb),
  onTouchCal: (cb) => subscribe('serial:touchCal', cb),
  onCalibrationStarted: (cb) => subscribe('serial:calibrationStarted', cb),
  onActionResult: (cb) => subscribe('action:result', cb),
  onAppLog: (cb) => subscribe('app:log', cb),
  onCommand: (cb) => subscribe('app:command', cb),
});
