'use strict';

const { EventEmitter } = require('events');
const { SerialPort, ReadlineParser } = require('serialport');
const { ICON_PREFIX } = require('./profile-schema');

const DEFAULT_BAUD = 115200;

function timeoutError(message) {
  const err = new Error(message);
  err.code = 'TIMEOUT';
  return err;
}

function disconnectedError(message = 'Seri bağlantı kapalı.') {
  const err = new Error(message);
  err.code = 'DISCONNECTED';
  return err;
}

/**
 * ESP32 ile satir tabanli JSON protokolu uzerinden konusur.
 * Gelen olaylar EventEmitter ile yayinlanir: status, device, keyPress, touchCal,
 * displayId, log, syncProgress.
 */
class SerialManager extends EventEmitter {
  constructor({
    baudRate = DEFAULT_BAUD,
    SerialPortImpl = SerialPort,
    ParserImpl = ReadlineParser,
    listPortsImpl = null,
    logger = () => {},
  } = {}) {
    super();
    this.baudRate = baudRate;
    this.SerialPortImpl = SerialPortImpl;
    this.ParserImpl = ParserImpl;
    this.listPortsImpl = listPortsImpl || (() => SerialPort.list());
    this.logger = logger;
    this.port = null;
    this.parser = null;
    this.connected = false;
    this.connecting = false;
    this.portPath = null;
    this.manualClose = false;
    this.deviceInfo = null;
    this.pending = new Map();
    this.nextId = 1;
    this.writeChain = Promise.resolve();
  }

  _log(direction, text, level = 'info') {
    const clipped = String(text).length > 320 ? `${String(text).slice(0, 320)}…` : String(text);
    this.emit('log', { direction, level, text: clipped, at: new Date().toISOString() });
  }

  status(extra = {}) {
    return {
      connected: this.connected,
      connecting: this.connecting,
      path: this.portPath,
      baudRate: this.baudRate,
      device: this.deviceInfo,
      ...extra,
    };
  }

  _emitStatus(extra = {}) {
    this.emit('status', this.status(extra));
  }

  async listPorts() {
    try {
      const ports = await this.listPortsImpl();
      return (ports || [])
        .map((p) => ({
          path: p.path,
          manufacturer: p.manufacturer || '',
          serialNumber: p.serialNumber || '',
          pnpId: p.pnpId || '',
          friendlyName: p.friendlyName || '',
          vendorId: p.vendorId || '',
          productId: p.productId || '',
        }))
        .filter((p) => typeof p.path === 'string' && p.path.length > 0);
    } catch (err) {
      this.logger('warn', `Seri port listesi alinamadi: ${err.message}`);
      throw new Error(`Seri portlar listelenemedi: ${err.message}`);
    }
  }

  async connect(path) {
    if (typeof path !== 'string' || !path.trim()) throw new Error('Seri port seçilmedi.');
    if (this.connected && this.portPath === path) return this.status();
    if (this.port || this.connecting) await this.disconnect();
    if (this.connected) throw new Error('Zaten bağlı.');

    this.portPath = path;
    this.connecting = true;
    this.manualClose = false;
    this.deviceInfo = null;
    this._emitStatus({ error: null });

    let port;
    let parser;
    try {
      port = new this.SerialPortImpl({
        path,
        baudRate: this.baudRate,
        autoOpen: false,
      });
      parser = port.pipe(new this.ParserImpl({ delimiter: '\n' }));
      this.port = port;
      this.parser = parser;
      parser.on('data', (line) => this._handleLine(line));
      parser.on('error', (err) => {
        this._log('in', `Parser hatası: ${err.message}`, 'warn');
      });

      await new Promise((resolve, reject) => {
        let settled = false;
        const finish = (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          port.removeListener('error', onOpenError);
          if (err) reject(err);
          else resolve();
        };
        const onOpenError = (err) => finish(new Error(`Port açılamadı: ${err.message}`));
        const timer = setTimeout(() => finish(new Error('Port açma zaman aşımına uğradı.')), 6000);
        port.once('error', onOpenError);
        try {
          port.open((err) => finish(err ? new Error(`Port açılamadı: ${err.message}`) : null));
        } catch (err) {
          finish(new Error(`Port açılamadı: ${err.message}`));
        }
      });
    } catch (err) {
      this.connecting = false;
      this._cleanupPort(port, parser);
      this.port = null;
      this.parser = null;
      this.portPath = null;
      this._emitStatus({ error: err.message });
      throw err;
    }

    port.on('error', (err) => {
      this._log('in', `Port hatası: ${err.message}`, 'error');
      this.emit('portError', err);
    });
    port.on('close', () => this._handleClose(port));

    this.connecting = false;
    this.connected = true;
    this._log('info', `${path} açıldı (${this.baudRate} baud).`);
    this._emitStatus({ error: null });
    return this.status();
  }

  _cleanupPort(port, parser) {
    try {
      if (parser) parser.removeAllListeners('data');
      if (parser && typeof parser.destroy === 'function') parser.destroy();
    } catch {
      // yoksay
    }
    try {
      if (port) {
        port.removeAllListeners();
        if (port.isOpen) port.close(() => {});
      }
    } catch {
      // yoksay
    }
  }

  _handleClose(port) {
    if (this.port !== port) return;
    const wasManual = this.manualClose;
    const hadDevice = this.connected;
    this.manualClose = false;
    this.connected = false;
    this.connecting = false;
    this.port = null;
    this.parser = null;
    this.portPath = null;
    this.deviceInfo = null;
    this._rejectPending(disconnectedError('Seri bağlantı kapandı.'));
    if (wasManual) {
      this._log('info', 'Bağlantı kullanıcı tarafından kesildi.');
      this._emitStatus({ error: null });
    } else {
      const message = hadDevice ? 'Cihaz bağlantısı beklenmedik şekilde koptu.' : 'Seri port kapandı.';
      this._log('in', message, 'warn');
      this._emitStatus({ error: message });
    }
  }

  async disconnect() {
    const port = this.port;
    if (!port) {
      this.connected = false;
      this.connecting = false;
      this._emitStatus({ error: null });
      return this.status();
    }
    this.manualClose = true;
    this._rejectPending(disconnectedError('Bağlantı kesiliyor.'));
    await new Promise((resolve) => {
      if (!port.isOpen) {
        resolve();
        return;
      }
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, 1500);
      try {
        port.close(() => finish());
      } catch {
        finish();
      }
    });
    // close olayı gelmediyse durumu kendimiz tamamla.
    if (this.port === port) this._handleClose(port);
    return this.status();
  }

  _rejectPending(err) {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
  }

  _handleLine(rawLine) {
    const line = String(rawLine).replace(/\r/g, '').trim();
    if (!line) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      this._log('in', `JSON değil: ${line}`, 'warn');
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    const event = msg.event;
    this._log('in', line);
    if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
      const entry = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (event === 'error' || (event === 'ack' && msg.ok === false)) {
        const err = new Error(msg.message || 'Cihaz komutu reddetti.');
        err.code = 'DEVICE_ERROR';
        err.deviceEvent = msg;
        entry.reject(err);
      } else {
        entry.resolve(msg);
      }
    }

    if (event === 'ready' || event === 'status') {
      const info = { ...msg };
      delete info.event;
      delete info.id;
      if (typeof info.cmd === 'string') delete info.cmd;
      this.deviceInfo = info;
      this.emit('device', info);
    }

    this.emit('message', msg);
    if (event === 'key_press') this.emit('keyPress', msg);
    if (event === 'display_id') this.emit('displayId', msg);
    if (event === 'touch_cal') this.emit('touchCal', msg);
    if (event === 'calibration_started') this.emit('calibrationStarted', msg);
    if (event === 'error') this.emit('deviceError', msg);
  }

  async _writeLine(line) {
    if (!this.connected || !this.port) throw disconnectedError();
    const port = this.port;
    this._log('out', line);
    await new Promise((resolve, reject) => {
      try {
        port.write(line, 'utf8', (err) => {
          if (err) {
            reject(new Error(`Seri yazma hatası: ${err.message}`));
            return;
          }
          port.drain((drainErr) => {
            if (drainErr) reject(new Error(`Seri drain hatası: ${drainErr.message}`));
            else resolve();
          });
        });
      } catch (err) {
        reject(new Error(`Seri yazma hatası: ${err.message}`));
      }
    });
  }

  /** JSON nesnesini satir olarak gonderir. Yazmalar siraya sokulur. */
  send(payload) {
    if (!this.connected) return Promise.reject(disconnectedError());
    const line = `${JSON.stringify(payload)}\n`;
    const write = () => this._writeLine(line);
    const run = this.writeChain.then(write, write);
    this.writeChain = run.catch(() => {});
    return run;
  }

  /**
   * Cevap bekleyen komut gonderir. Cihaz ack/error/status/pong/display_id
   * olaylarindan birini ayni id ile dondurunce promise cozulur.
   */
  request(payload, { timeout = 3000 } = {}) {
    if (!this.connected) return Promise.reject(disconnectedError());
    const id = this.nextId;
    this.nextId = (this.nextId % 0x7fffffff) + 1;
    const command = { ...payload, id };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(timeoutError(`Cihaz yanıt vermedi (${payload.cmd || 'komut'}).`));
      }, Math.max(100, timeout));
      this.pending.set(id, { resolve, reject, timer, cmd: payload.cmd });
      this.send(command).catch((err) => {
        const entry = this.pending.get(id);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.pending.delete(id);
        reject(err);
      });
    });
  }

  async waitForDevice({ attempts = 8, delayMs = 450, requestTimeout = 1300 } = {}) {
    let lastError = null;
    for (let i = 0; i < attempts; i += 1) {
      if (!this.connected) throw disconnectedError();
      try {
        const status = await this.request({ cmd: 'get_status' }, { timeout: requestTimeout });
        return status;
      } catch (err) {
        lastError = err;
        if (err.code === 'DISCONNECTED') throw err;
        if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs));
      }
    }
    throw new Error(
      `ESP32 yanıt vermiyor. USB CDC ayarlarını ve firmware'i kontrol edin. (${lastError ? lastError.message : 'zaman aşımı'})`,
    );
  }

  async setBrightnessLive(value) {
    const brightness = Math.min(100, Math.max(0, Math.round(Number(value) || 0)));
    return this.request({ cmd: 'set_brightness', value: brightness }, { timeout: 2500 });
  }

  async sendCalibrateTouch() {
    return this.send({ cmd: 'calibrate_touch' });
  }

  async readDisplayId() {
    return this.request({ cmd: 'read_id' }, { timeout: 3000 });
  }

  /**
   * Aktif profili cihaza aktarir. Parcalar sirayla gider; her biri ACK bekler.
   * simgeler base64 PNG olarak gonderilir. Eylemler cihazda saklanmaz; HID
   * modu icin yalnizca basit kisayol dizgesi gecici olarak RAM'e verilir.
   */
  async syncProfile(profile, onProgress = () => {}) {
    if (!this.connected) throw disconnectedError('Senkronizasyon için önce bağlanın.');
    const keys = Array.isArray(profile.keys) ? profile.keys : [];
    const progress = (data) => {
      const info = { ...data };
      this.emit('syncProgress', info);
      try {
        onProgress(info);
      } catch {
        // ilerleme geri cagrisi hata verirse senkronizasyonu bozma
      }
    };

    progress({ phase: 'handshake', done: 0, total: keys.length, message: 'Cihaz bekleniyor' });
    await this.waitForDevice();

    progress({ phase: 'layout', done: 0, total: keys.length, message: 'Tuş düzeni ayarlanıyor' });
    await this.request(
      { cmd: 'set_layout', cols: profile.columns, rows: profile.rows },
      { timeout: 5000 },
    );

    progress({ phase: 'brightness', done: 0, total: keys.length, message: 'Parlaklık uygulanıyor' });
    await this.request(
      { cmd: 'set_brightness', value: profile.brightness },
      { timeout: 2500 },
    );

    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i] || {};
      const action = key.action && typeof key.action === 'object' ? key.action : { type: 'none' };
      // PC modunda firmware'e hicbir eylem/kisayol verilmez. Kisayol ancak HID
      // modu aciksa gecici olarak gonderilir; bu da cihazda kalici saklanmaz.
      const shortcut = profile.hidMode === true && action.type === 'shortcut'
        ? String(action.keys || '')
        : '';
      const iconB64 = typeof key.icon === 'string' && key.icon.startsWith(ICON_PREFIX)
        ? key.icon.slice(ICON_PREFIX.length)
        : '';
      progress({
        phase: 'keys',
        done: i,
        total: keys.length,
        label: key.label || `Tuş ${i + 1}`,
        message: `${key.label || `Tuş ${i + 1}`} gönderiliyor`,
      });
      await this.request(
        {
          cmd: 'set_key',
          index: i,
          label: String(key.label || ''),
          icon: iconB64,
          action: shortcut,
        },
        { timeout: iconB64 ? 9000 : 5000 },
      );
      progress({ phase: 'keys', done: i + 1, total: keys.length, label: key.label || '', message: '' });
    }

    progress({ phase: 'hid', done: keys.length, total: keys.length, message: 'HID modu ayarlanıyor' });
    await this.request({ cmd: 'set_hid_mode', enabled: profile.hidMode === true }, { timeout: 2500 });

    progress({ phase: 'finish', done: keys.length, total: keys.length, message: 'Cihaz bilgisi alınıyor' });
    try {
      const status = await this.request({ cmd: 'get_status' }, { timeout: 2500 });
      progress({ phase: 'done', done: keys.length, total: keys.length, message: 'Senkronizasyon tamam' });
      return status;
    } catch {
      progress({ phase: 'done', done: keys.length, total: keys.length, message: 'Senkronizasyon tamam' });
      return this.status();
    }
  }
}

module.exports = { SerialManager, DEFAULT_BAUD };
