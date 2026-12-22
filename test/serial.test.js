'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const { SerialManager } = require('../src/serial');
const { ICON_PREFIX } = require('../src/profile-schema');

const seed = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'profiles', 'example-profile.json'), 'utf8'),
);

class FakeParser extends EventEmitter {
  constructor() {
    super();
    this.destroyed = false;
  }

  destroy() {
    this.destroyed = true;
  }
}

class FakeSerialPort extends EventEmitter {
  static instances = [];

  constructor(options) {
    super();
    this.options = options;
    this.isOpen = false;
    this.writes = [];
    this.parser = null;
    this.onWrite = null;
    FakeSerialPort.instances.push(this);
  }

  pipe(parser) {
    this.parser = parser;
    return parser;
  }

  open(callback) {
    setImmediate(() => {
      this.isOpen = true;
      callback(null);
    });
  }

  write(data, _encoding, callback) {
    this.writes.push(String(data));
    if (callback) setImmediate(() => callback(null));
    if (this.onWrite) {
      const line = String(data).endsWith('\n') ? String(data).slice(0, -1) : String(data);
      try {
        const message = JSON.parse(line);
        setImmediate(() => this.onWrite(message));
      } catch {
        // JSON olmayan yazmalar testte beklenmiyor
      }
    }
    return true;
  }

  drain(callback) {
    if (callback) setImmediate(() => callback(null));
  }

  close(callback) {
    if (!this.isOpen) {
      if (callback) callback(new Error('Port açık değil'));
      return;
    }
    this.isOpen = false;
    setImmediate(() => {
      this.emit('close');
      if (callback) callback(null);
    });
  }

  emitMessage(message) {
    this.parser.emit('data', `${JSON.stringify(message)}\r\n`);
  }

  emitRaw(text) {
    this.parser.emit('data', text);
  }

  get messages() {
    return this.writes.map((w) => JSON.parse(w));
  }
}

const fakeFirmware = {
  get_status(msg, port) {
    port.emitMessage({
      event: 'status',
      id: msg.id,
      firmware: '1.0.0',
      driver: 'ILI9341',
      width: 240,
      height: 320,
      cols: 3,
      rows: 2,
      keys: 6,
      brightness: 70,
      hid_mode: true,
      display_id: { configured: 'ILI9341', detected: 'ILI9341', matched: true },
    });
  },
  set_layout(msg, port) {
    port.emitMessage({ event: 'ack', id: msg.id, cmd: msg.cmd, ok: true });
  },
  set_brightness(msg, port) {
    port.emitMessage({ event: 'ack', id: msg.id, cmd: msg.cmd, ok: true });
  },
  set_key(msg, port) {
    port.emitMessage({ event: 'ack', id: msg.id, cmd: msg.cmd, ok: true });
  },
  set_hid_mode(msg, port) {
    port.emitMessage({ event: 'ack', id: msg.id, cmd: msg.cmd, ok: true });
  },
  read_id(msg, port) {
    port.emitMessage({ event: 'display_id', id: msg.id, configured: 'ILI9341', detected: 'ILI9341' });
  },
};

class FirmwareSerialPort extends FakeSerialPort {
  constructor(options) {
    super(options);
    this.onWrite = (message) => {
      this.respond(message);
    };
  }

  respond(message) {
    const handler = fakeFirmware[message.cmd];
    if (!handler) {
      this.emitMessage({ event: 'error', id: message.id, cmd: message.cmd, message: 'Bilinmeyen komut.' });
      return;
    }
    handler(message, this);
  }
}

function makeManager(PortClass = FirmwareSerialPort, extra = {}) {
  const manager = new SerialManager({
    SerialPortImpl: PortClass,
    ParserImpl: FakeParser,
    listPortsImpl: async () => [
      { path: 'COM7', manufacturer: 'Espressif', vendorId: '303a', productId: '1001', friendlyName: 'USB Seri Aygıt (COM7)' },
      { path: 'COM1', manufacturer: 'Standard', pnpId: 'ACPI' },
    ],
    ...extra,
  });
  const statuses = [];
  manager.on('status', (status) => statuses.push(status));
  return { manager, statuses };
}

function makeProfile() {
  return {
    id: 'test-profile',
    name: 'Test',
    columns: 3,
    rows: 2,
    brightness: 70,
    hidMode: true,
    keys: [
      { label: 'OBS', icon: seed.keys[0].icon, action: { type: 'shortcut', keys: 'ctrl+shift+o' } },
      { label: 'Web', icon: '', action: { type: 'url', url: 'https://example.com' } },
      { label: 'Makro', icon: seed.keys[1].icon, action: { type: 'macro', steps: [{ type: 'shortcut', keys: 'ctrl+c' }] } },
      { label: 'Program', icon: '', action: { type: 'launch', path: 'C:\\x.exe' } },
      { label: '', icon: '', action: { type: 'none' } },
      { label: 'Kilit', icon: '', action: { type: 'shortcut', keys: 'win+l' } },
    ],
  };
}

test('port listesi normalize edilir', async () => {
  const { manager } = makeManager();
  const ports = await manager.listPorts();
  assert.equal(ports.length, 2);
  assert.equal(ports[0].path, 'COM7');
  assert.equal(ports[0].friendlyName, 'USB Seri Aygıt (COM7)');
  assert.equal(ports[1].manufacturer, 'Standard');
  assert.equal(ports[1].vendorId, '');
});

test('bağlanma durum olayları ve cihaz durumu', async () => {
  const { manager, statuses } = makeManager();
  const status = await manager.connect('COM7');
  assert.equal(status.connected, true);
  assert.equal(status.path, 'COM7');
  assert.equal(status.baudRate, 115200);
  assert.equal(statuses[0].connecting, true);
  assert.equal(statuses.at(-1).connected, true);

  const deviceEvents = [];
  manager.on('device', (info) => deviceEvents.push(info));
  const reply = await manager.request({ cmd: 'get_status' }, { timeout: 500 });
  assert.equal(reply.event, 'status');
  assert.equal(reply.driver, 'ILI9341');
  assert.equal(manager.deviceInfo.rows, 2);
  assert.equal(deviceEvents.length, 1);
  assert.equal(deviceEvents[0].driver, 'ILI9341');

  const idReply = await manager.readDisplayId();
  assert.equal(idReply.event, 'display_id');

  const finalStatus = await manager.disconnect();
  assert.equal(finalStatus.connected, false);
  assert.equal(manager.deviceInfo, null);
  assert.equal(statuses.at(-1).connected, false);
});

test('syncProfile komutları sırayla gönderir, simgeleri base64 ve eylemleri RAM için taşır', async () => {
  const { manager } = makeManager();
  await manager.connect('COM7');
  const port = FakeSerialPort.instances.at(-1);
  const progress = [];
  manager.on('syncProgress', (p) => progress.push(p));
  const profile = makeProfile();
  const result = await manager.syncProfile(profile);

  assert.equal(result.event, 'status');
  assert.equal(manager.deviceInfo.keys, 6);

  const messages = port.messages;
  assert.equal(messages[0].cmd, 'get_status');
  assert.equal(messages[1].cmd, 'set_layout');
  assert.equal(messages[1].cols, 3);
  assert.equal(messages[1].rows, 2);
  assert.equal(messages[2].cmd, 'set_brightness');
  assert.equal(messages[2].value, 70);
  const setKeys = messages.filter((m) => m.cmd === 'set_key');
  assert.equal(setKeys.length, 6);
  assert.deepEqual(setKeys.map((m) => m.index), [0, 1, 2, 3, 4, 5]);
  assert.equal(setKeys[0].label, 'OBS');
  assert.equal(setKeys[0].action, 'ctrl+shift+o');
  assert.equal(setKeys[0].icon, seed.keys[0].icon.slice(ICON_PREFIX.length));
  assert.equal(setKeys[1].action, '');
  assert.equal(setKeys[1].icon, '');
  assert.equal(setKeys[2].action, '');
  assert.ok(setKeys[2].icon.length > 0);
  assert.equal(setKeys[5].action, 'win+l');

  const hid = messages.find((m) => m.cmd === 'set_hid_mode');
  assert.ok(hid);
  assert.equal(hid.enabled, true);
  assert.equal(messages.at(-1).cmd, 'get_status');
  assert.equal(messages.filter((m) => m.cmd === 'get_status').length, 2);

  const phases = progress.map((p) => p.phase);
  assert.equal(phases[0], 'handshake');
  assert.ok(phases.includes('layout'));
  assert.ok(phases.includes('brightness'));
  assert.ok(phases.includes('keys'));
  assert.ok(phases.includes('hid'));
  assert.ok(phases.includes('finish'));
  assert.equal(phases.at(-1), 'done');
  assert.ok(progress.some((p) => p.phase === 'keys' && p.done === 6 && p.total === 6));
});

test('PC modunda firmware e hiçbir kısayol/eylem gönderilmez', async () => {
  const { manager } = makeManager();
  await manager.connect('COM7');
  const port = FakeSerialPort.instances.at(-1);
  const profile = makeProfile();
  profile.hidMode = false;
  await manager.syncProfile(profile);
  const setKeys = port.messages.filter((m) => m.cmd === 'set_key');
  assert.equal(setKeys.length, 6);
  assert.ok(setKeys.every((m) => m.action === ''), 'PC modunda action alanı boş olmalı');
  const hid = port.messages.find((m) => m.cmd === 'set_hid_mode');
  assert.equal(hid.enabled, false);
  // Simgeler ve etiketler yine de gider.
  assert.equal(setKeys[0].label, 'OBS');
  assert.ok(setKeys[0].icon.length > 0);
});

test('cihaz hata cevabı isteği reddeder, ardından yeni istek çalışır', async () => {
  const { manager } = makeManager();
  await manager.connect('COM7');
  const port = FakeSerialPort.instances.at(-1);
  let reject = true;
  const originalRespond = port.onWrite;
  port.onWrite = (msg) => {
    if (reject) port.emitMessage({ event: 'error', id: msg.id, cmd: msg.cmd, message: 'Simge çok büyük.' });
    else originalRespond(msg);
  };
  await assert.rejects(manager.request({ cmd: 'set_key', index: 0 }, { timeout: 500 }), /Simge çok büyük/);
  reject = false;
  const ok = await manager.request({ cmd: 'get_status' }, { timeout: 500 });
  assert.equal(ok.event, 'status');
});

test('yanıt gelmeyince zaman aşımı, bağlantı kopunca bekleten istekler reddedilir', async () => {
  const { manager, statuses } = makeManager();
  await manager.connect('COM7');
  const port = FakeSerialPort.instances.at(-1);
  port.onWrite = null;
  const started = Date.now();
  await assert.rejects(
    manager.request({ cmd: 'get_status' }, { timeout: 110 }),
    (err) => err.code === 'TIMEOUT',
  );
  assert.ok(Date.now() - started >= 90);

  const pending = manager.request({ cmd: 'get_status' }, { timeout: 5000 });
  const rejected = assert.rejects(pending, (err) => err.code === 'DISCONNECTED');
  await manager.disconnect();
  await rejected;
  assert.equal(statuses.at(-1).connected, false);
});

test('bozuk JSON satırı ve cihaz hatası olayı süreci bozmaz', async () => {
  const { manager } = makeManager();
  await manager.connect('COM7');
  const port = FakeSerialPort.instances.at(-1);
  const logs = [];
  const deviceErrors = [];
  manager.on('log', (l) => logs.push(l));
  manager.on('deviceError', (e) => deviceErrors.push(e));
  assert.doesNotThrow(() => port.emitRaw('bu json degil\r\n'));
  port.emitMessage({ event: 'error', message: 'test hatası' });
  assert.ok(logs.some((l) => l.level === 'warn' && l.text.includes('JSON değil')));
  assert.equal(deviceErrors.length, 1);

  const reply = await manager.request({ cmd: 'get_status' }, { timeout: 500 });
  assert.equal(reply.event, 'status');
  const msg = JSON.parse(port.writes[0]);
  assert.equal(msg.cmd, 'get_status');
  assert.equal(msg.id, 1);
});

test('bağlı değilken istek ve senkronizasyon hemen reddedilir', async () => {
  const { manager } = makeManager();
  await assert.rejects(manager.request({ cmd: 'ping' }), (err) => err.code === 'DISCONNECTED');
  await assert.rejects(manager.syncProfile(makeProfile()), (err) => err.code === 'DISCONNECTED');
  assert.equal(manager.connected, false);
});
