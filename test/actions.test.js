'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const {
  ActionExecutor,
  expandEnvironment,
  parseArgs,
  resolveExecutable,
} = require('../src/actions');

function fakeChild() {
  const child = new EventEmitter();
  child.unref = () => {};
  setImmediate(() => child.emit('spawn'));
  return child;
}

function makeNut() {
  const calls = [];
  const names = {
    LeftControl: 'LC',
    LeftShift: 'LS',
    LeftAlt: 'LA',
    LeftWin: 'LW',
    O: 'O',
    C: 'C',
    V: 'V',
    F4: 'F4',
    LeftBracket: 'LB',
  };
  const Key = {};
  for (const [name, id] of Object.entries(names)) Key[name] = id;
  const nut = {
    Key,
    keyboard: {
      config: { autoDelayMs: 0 },
      async pressKey(...keys) {
        calls.push(['press', ...keys]);
      },
      async releaseKey(...keys) {
        calls.push(['release', ...keys]);
      },
      async type(text) {
        calls.push(['type', text]);
      },
    },
  };
  return { nut, calls };
}

function makeExecutor(overrides = {}) {
  const { nut, calls } = makeNut();
  const opened = [];
  const spawned = [];
  const sleeps = [];
  const external = [];
  const executor = new ActionExecutor({
    openPath: async (target) => {
      opened.push(target);
      return '';
    },
    openExternal: async (url) => {
      external.push(url);
    },
    spawnImpl: (file, args, options) => {
      spawned.push({ file, args, options });
      return fakeChild();
    },
    nutLoader: () => nut,
    sleepImpl: async (ms) => {
      sleeps.push(ms);
    },
    platform: 'win32',
    ...overrides,
  });
  return { executor, calls, opened, spawned, sleeps, external, nut };
}

test('ortam değişkenleri ve tırnaklı argümanlar', () => {
  assert.equal(expandEnvironment('%A%\\x', { A: 'C:\\y' }), 'C:\\y\\x');
  assert.equal(expandEnvironment('$B/x', { B: 'z' }), 'z/x');
  assert.deepEqual(parseArgs('--foo "bar baz" \'tek\''), ['--foo', 'bar baz', 'tek']);
  assert.deepEqual(parseArgs(''), []);
  assert.deepEqual(parseArgs('a  b\tc'), ['a', 'b', 'c']);
  assert.throws(() => parseArgs('"kapanmamis'), /kapanmamış/);
});

test('resolveExecutable tam yol, ortam değişkeni ve PATH çözer', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-actions-'));
  try {
    const exe = path.join(dir, 'tool.exe');
    fs.writeFileSync(exe, '');
    const env = { PATH: dir, PATHEXT: '.EXE;.CMD', DECKTEST: dir };
    assert.equal(resolveExecutable(exe, { env, platform: 'win32' }).toLowerCase(), exe.toLowerCase());
    assert.equal(
      resolveExecutable('%DECKTEST%\\tool.exe', { env, platform: 'win32' }).toLowerCase(),
      exe.toLowerCase(),
    );
    assert.equal(resolveExecutable('tool', { env, platform: 'win32' }).toLowerCase(), exe.toLowerCase());
    assert.throws(() => resolveExecutable('yok.exe', { env, platform: 'win32' }), /Program PATH/);
    assert.throws(() => resolveExecutable(path.join(dir, 'olmayan.exe'), { env, platform: 'win32' }), /bulunamadı/);
    assert.throws(() => resolveExecutable('', { env, platform: 'win32' }), /boş/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('kısayol eylemi basar, bekler, ters sırada bırakır', async () => {
  const { executor, calls, sleeps } = makeExecutor();
  const result = await executor.execute({ type: 'shortcut', keys: 'ctrl+shift+o' });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [
    ['press', 'LC', 'LS', 'O'],
    ['release', 'O', 'LS', 'LC'],
  ]);
  assert.deepEqual(sleeps, [35]);
});

test('geçersiz kısayol hiçbir tuşa basmadan hata verir', async () => {
  const { executor, calls } = makeExecutor();
  await assert.rejects(executor.execute({ type: 'shortcut', keys: 'ctrl+shift' }), /normal tuş/);
  assert.equal(calls.length, 0);
});

test('makro adımları sırayla çalışır', async () => {
  const { executor, calls, sleeps } = makeExecutor();
  const result = await executor.execute({
    type: 'macro',
    steps: [
      { type: 'shortcut', keys: 'ctrl+c' },
      { type: 'delay', ms: 120 },
      { type: 'text', text: 'Merhaba' },
      { type: 'shortcut', keys: 'ctrl+v' },
    ],
  });
  assert.equal(result.type, 'macro');
  assert.deepEqual(calls, [
    ['press', 'LC', 'C'],
    ['release', 'C', 'LC'],
    ['type', 'Merhaba'],
    ['press', 'LC', 'V'],
    ['release', 'V', 'LC'],
  ]);
  assert.deepEqual(sleeps, [35, 120, 35]);
  await assert.rejects(executor.execute({ type: 'macro', steps: [] }), /adım yok/);
});

test('web adresi yalnızca http/https açılır', async () => {
  const { executor, external } = makeExecutor();
  const ok = await executor.execute({ type: 'url', url: ' https://example.com/a?b=1 ' });
  assert.equal(ok.ok, true);
  assert.deepEqual(external, ['https://example.com/a?b=1']);
  await assert.rejects(executor.execute({ type: 'url', url: 'javascript:alert(1)' }), /http/);
  await assert.rejects(executor.execute({ type: 'url', url: 'ftp://example.com' }), /http/);
  await assert.rejects(executor.execute({ type: 'url', url: 'bozuk adres' }), /Geçersiz/);
  assert.equal(external.length, 1);
});

test('program başlatma argümanları iletir ve spawn seçeneklerini kullanır', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-actions-'));
  try {
    const exe = path.join(dir, 'uygulama.exe');
    fs.writeFileSync(exe, '');
    const { executor, spawned, opened } = makeExecutor();
    const result = await executor.execute({ type: 'launch', path: exe, args: '--tam "iki kelime"' });
    assert.equal(result.ok, true);
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].file, exe);
    assert.deepEqual(spawned[0].args, ['--tam', 'iki kelime']);
    assert.equal(spawned[0].options.detached, true);
    assert.equal(spawned[0].options.stdio, 'ignore');
    assert.equal(opened.length, 0);

    const lnk = path.join(dir, 'kisayol.lnk');
    fs.writeFileSync(lnk, '');
    await executor.execute({ type: 'launch', path: lnk, args: '' });
    assert.deepEqual(opened, [lnk]);
    await assert.rejects(executor.execute({ type: 'launch', path: lnk, args: 'x' }), /argüman verilemez/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('olmayan program ve boş eylem hata vermez / atlanır', async () => {
  const { executor } = makeExecutor();
  await assert.rejects(executor.execute({ type: 'launch', path: 'C:\\kesinlikle\\olmayan\\app.exe' }), /bulunamadı/);
  assert.deepEqual(await executor.execute({ type: 'none' }), { ok: true, skipped: true, type: 'none' });
  await assert.rejects(executor.execute({ type: 'bilinmeyen' }), /Bilinmeyen/);
});

test('ard arda eylemler kuyruğa girer', async () => {
  const { executor, calls } = makeExecutor();
  const events = [];
  const p1 = executor.execute({ type: 'shortcut', keys: 'ctrl+c' }).then(() => events.push('first'));
  const p2 = executor.execute({ type: 'shortcut', keys: 'ctrl+v' }).then(() => events.push('second'));
  await Promise.all([p1, p2]);
  assert.deepEqual(events, ['first', 'second']);
  assert.deepEqual(calls.map((c) => c.slice(1).join('+')), ['LC+C', 'C+LC', 'LC+V', 'V+LC']);
});
