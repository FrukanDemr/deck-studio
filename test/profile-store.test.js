'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ProfileStore } = require('../src/profile-store');

const seedPath = path.join(__dirname, '..', 'profiles', 'example-profile.json');
const seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));

function makeStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-store-'));
  const store = new ProfileStore({ dataDir: dir, seedPath }).init();
  return {
    dir,
    store,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test('ilk açılışta örnek profil tohumlanır ve etkin olur', () => {
  const ctx = makeStore();
  try {
    const list = ctx.store.listProfiles();
    assert.equal(list.length, 1);
    assert.equal(list[0].name, 'Örnek Profil');
    assert.equal(list[0].active, true);
    assert.equal(list[0].keyCount, 9);
    const active = ctx.store.getActiveProfile();
    assert.equal(active.id, ctx.store.getActiveId());
    assert.equal(active.keys[0].action.keys, 'ctrl+shift+o');
    assert.ok(fs.existsSync(ctx.store.settingsPath));
    assert.ok(fs.existsSync(path.join(ctx.store.profilesDir, `${active.id}.json`)));
  } finally {
    ctx.cleanup();
  }
});

test('profil oluşturma, isim çakışması, kaydetme ve yeniden yükleme', () => {
  const ctx = makeStore();
  try {
    const p1 = ctx.store.createProfile({ name: 'Yeni Profil', rows: 3 });
    assert.equal(p1.rows, 3);
    assert.equal(p1.keys.length, 9);
    assert.equal(ctx.store.getActiveId(), p1.id);
    const p2 = ctx.store.createProfile({ name: 'Yeni Profil', rows: 2 });
    assert.equal(p2.rows, 2);
    assert.equal(p2.keys.length, 6);
    assert.equal(p2.name, 'Yeni Profil (2)');

    p2.name = 'Düzenlendi';
    p2.keys[0].label = 'Merhaba';
    p2.keys[0].icon = seed.keys[0].icon;
    p2.keys[0].action = { type: 'shortcut', keys: 'ctrl+k' };
    p2.hidMode = true;
    p2.brightness = 33;
    const saved = ctx.store.saveProfile(p2);
    assert.equal(saved.name, 'Düzenlendi');
    assert.equal(saved.hidMode, true);
    assert.equal(saved.brightness, 33);
    assert.equal(saved.createdAt, p2.createdAt);
    assert.equal(ctx.store.getProfile(p2.id).keys[0].label, 'Merhaba');

    const reloaded = new ProfileStore({ dataDir: ctx.dir, seedPath }).init();
    const fromDisk = reloaded.getProfile(p2.id);
    assert.equal(fromDisk.name, 'Düzenlendi');
    assert.equal(fromDisk.keys[0].action.keys, 'ctrl+k');
    assert.equal(fromDisk.keys[0].label, 'Merhaba');
    assert.equal(fromDisk.keys[0].icon, seed.keys[0].icon);
    assert.equal(reloaded.getActiveId(), p2.id);
  } finally {
    ctx.cleanup();
  }
});

test('kopyalama yeni kimlik üretir, silme son profili korur', () => {
  const ctx = makeStore();
  try {
    const original = ctx.store.getActiveProfile();
    const copy = ctx.store.duplicateProfile(original.id);
    assert.notEqual(copy.id, original.id);
    assert.match(copy.name, /Kopya/);
    assert.equal(copy.keys[0].action.keys, 'ctrl+shift+o');
    assert.equal(ctx.store.listProfiles().length, 2);

    const activeAfterDelete = ctx.store.deleteProfile(copy.id);
    assert.equal(ctx.store.listProfiles().length, 1);
    assert.equal(activeAfterDelete.id, original.id);

    assert.throws(() => ctx.store.deleteProfile(original.id), /Son profil silinemez/);
  } finally {
    ctx.cleanup();
  }
});

test('içe aktarma yeni kimlik ve güvenli alanlar üretir', () => {
  const ctx = makeStore();
  try {
    const imported = ctx.store.importProfile({
      name: 'Örnek Profil',
      rows: 2,
      keys: [
        {
          label: '  İçe   Aktarılan  ',
          icon: seed.keys[1].icon,
          action: { type: 'url', url: 'https://example.com', evil: 'x' },
          extra: 'at',
        },
      ],
      evil: 'at',
      id: 'saldirgan-id',
    });
    assert.notEqual(imported.id, 'saldirgan-id');
    assert.match(imported.name, /Örnek Profil/);
    assert.equal(imported.rows, 2);
    assert.equal(imported.keys.length, 6);
    assert.equal(imported.keys[0].label, 'İçe Aktarılan');
    assert.deepEqual(imported.keys[0].action, { type: 'url', url: 'https://example.com' });
    assert.equal(imported.evil, undefined);
    assert.equal(imported.keys[0].extra, undefined);
    assert.equal(ctx.store.getActiveId(), imported.id);
    assert.throws(() => ctx.store.importProfile([]), /profil JSON nesnesi değil/);
  } finally {
    ctx.cleanup();
  }
});

test('bozuk profil dosyaları atlanır, geçerli olanlar yüklenir', () => {
  const ctx = makeStore();
  try {
    fs.writeFileSync(path.join(ctx.store.profilesDir, 'bozuk.json'), '{ bu json degil', 'utf8');
    fs.writeFileSync(
      path.join(ctx.store.profilesDir, 'gecerli.json'),
      JSON.stringify({ name: 'Dosyadan', rows: 2, keys: [{ label: 'A', action: { type: 'shortcut', keys: 'f2' } }] }),
      'utf8',
    );
    const reloaded = new ProfileStore({ dataDir: ctx.dir, seedPath }).init();
    const names = reloaded.listProfiles().map((p) => p.name).sort();
    assert.deepEqual(names, ['Dosyadan', 'Örnek Profil'].sort());
    assert.equal(reloaded.getProfile('gecerli').keys.length, 6);
    assert.equal(reloaded.getProfile('gecerli').keys[0].action.keys, 'f2');
  } finally {
    ctx.cleanup();
  }
});

test('bilinmeyen profili etkin yapmak ve kaydetmek hata verir', () => {
  const ctx = makeStore();
  try {
    assert.throws(() => ctx.store.setActive('yok'), /bulunamadı/);
    assert.throws(() => ctx.store.saveProfile({ id: 'yok', name: 'X' }), /bulunamadı/);
  } finally {
    ctx.cleanup();
  }
});
