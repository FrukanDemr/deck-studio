'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  buildProfile,
  summarizeProfile,
  inspectPngDataUrl,
  normalizeAction,
  normalizeKey,
  ICON_PREFIX,
  MAX_ICON_BYTES,
} = require('../src/profile-schema');

const seedPath = path.join(__dirname, '..', 'profiles', 'example-profile.json');
const seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));

test('örnek profil 9 tuş ve geçerli simgeler içerir', () => {
  assert.equal(seed.name, 'Örnek Profil');
  assert.equal(seed.rows, 3);
  assert.equal(seed.keys.length, 9);
  for (const key of seed.keys) {
    assert.ok(key.icon.startsWith(ICON_PREFIX));
    const info = inspectPngDataUrl(key.icon);
    assert.equal(info.ok, true, `simge geçersiz: ${key.label}`);
    assert.ok(info.width <= 64 && info.height <= 64);
    assert.ok(info.bytes <= MAX_ICON_BYTES);
  }
  assert.equal(seed.keys[0].action.keys, 'ctrl+shift+o');
  assert.equal(seed.keys[6].action.type, 'macro');
});

test('buildProfile bilinmeyen alanları atar ve varsayılanları doldurur', () => {
  const profile = buildProfile({
    name: '  Test   Profili ',
    rows: 2,
    hidMode: true,
    brightness: 140,
    keys: [{ label: '  Bir   etiket  ', action: 'ctrl+shift+o' }],
    evil: '<script>',
  });
  assert.equal(profile.name, 'Test Profili');
  assert.equal(profile.rows, 2);
  assert.equal(profile.columns, 3);
  assert.equal(profile.keys.length, 6);
  assert.equal(profile.hidMode, true);
  assert.equal(profile.brightness, 100);
  assert.equal(profile.keys[0].label, 'Bir etiket');
  assert.deepEqual(profile.keys[0].action, { type: 'shortcut', keys: 'ctrl+shift+o' });
  assert.equal(profile.keys[1].action.type, 'none');
  assert.equal(profile.evil, undefined);
  assert.match(profile.id, /^[0-9a-f-]{36}$/);
  assert.ok(!Number.isNaN(Date.parse(profile.updatedAt)));
});

test('geçersiz satır ve parlaklık değerleri güvenli aralığa çekilir', () => {
  const profile = buildProfile({ name: 'X', rows: 7, brightness: -20, keys: new Array(20).fill({}) });
  assert.equal(profile.rows, 3);
  assert.equal(profile.brightness, 0);
  assert.equal(profile.keys.length, 9);
});

test('simge doğrulaması boyut, imza ve 64px sınırını uygular', () => {
  assert.equal(inspectPngDataUrl('data:image/jpeg;base64,AAAA').ok, false);
  assert.equal(inspectPngDataUrl('data:image/png;base64,AAAA').ok, false);
  const valid = seed.keys[0].icon;
  assert.equal(inspectPngDataUrl(valid).ok, true);
  assert.equal(normalizeKey({ icon: 'https://example.com/x.png' }).icon, '');
  assert.equal(normalizeKey({ icon: valid }).icon, valid);
  // 65px PNG başlığı: sihirli baytlar + IHDR + 65x65
  const png = Buffer.from(valid.slice(ICON_PREFIX.length), 'base64');
  const big = Buffer.from(png);
  big.writeUInt32BE(65, 16);
  big.writeUInt32BE(65, 20);
  const bigUrl = `${ICON_PREFIX}${big.toString('base64')}`;
  assert.equal(inspectPngDataUrl(bigUrl).ok, false);
});

test('eylem normalizasyonu makro adımlarını temizler', () => {
  assert.deepEqual(normalizeAction({ type: 'none' }), { type: 'none' });
  assert.deepEqual(normalizeAction('f5'), { type: 'shortcut', keys: 'f5' });
  assert.deepEqual(normalizeAction({ type: 'unknown', keys: 'x' }), { type: 'none' });
  assert.deepEqual(normalizeAction({ type: 'url', url: 'javascript:alert(1)' }), {
    type: 'url',
    url: 'javascript:alert(1)',
  });
  assert.deepEqual(normalizeAction({ type: 'launch', path: 'C:\\a.exe', args: '--x' }), {
    type: 'launch',
    path: 'C:\\a.exe',
    args: '--x',
  });
  const macro = normalizeAction({
    type: 'macro',
    steps: [
      { type: 'shortcut', keys: 'ctrl+c' },
      { type: 'delay', ms: 999999 },
      { type: 'delay', ms: -5 },
      { type: 'text', text: 'Merhaba' },
      { type: 'bogus', keys: 'x' },
    ],
  });
  assert.deepEqual(macro.steps, [
    { type: 'shortcut', keys: 'ctrl+c' },
    { type: 'delay', ms: 60000 },
    { type: 'delay', ms: 0 },
    { type: 'text', text: 'Merhaba' },
  ]);
  const many = normalizeAction({ type: 'macro', steps: new Array(80).fill({ type: 'delay', ms: 10 }) });
  assert.equal(many.steps.length, 50);
});

test('summarizeProfile listeleme için kısa özet döndürür', () => {
  const profile = buildProfile(seed, { id: 'sabit-id' });
  const summary = summarizeProfile(profile);
  assert.equal(summary.id, 'sabit-id');
  assert.equal(summary.keyCount, 9);
  assert.equal(summary.iconCount, 9);
  assert.equal(summary.rows, 3);
  assert.equal(summary.name, 'Örnek Profil');
});
