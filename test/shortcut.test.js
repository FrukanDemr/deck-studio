'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseShortcut, describeShortcut } = require('../src/shortcut');

test('temel kısayolları nut.js tuş adlarına çevirir', () => {
  assert.deepEqual(parseShortcut('ctrl+shift+o'), {
    modifiers: ['LeftControl', 'LeftShift'],
    keys: ['O'],
    normalized: 'LeftControl+LeftShift+O',
  });
  assert.deepEqual(parseShortcut('Win+L').modifiers, ['LeftWin']);
  assert.deepEqual(parseShortcut('win+l').keys, ['L']);
  assert.deepEqual(parseShortcut('alt+f4'), {
    modifiers: ['LeftAlt'],
    keys: ['F4'],
    normalized: 'LeftAlt+F4',
  });
  assert.deepEqual(parseShortcut('ctrl+plus').keys, ['Equal']);
  assert.deepEqual(parseShortcut('ctrl+plus').modifiers, ['LeftControl', 'LeftShift']);
});

test('rakam, noktalama ve özel tuş takma adları', () => {
  assert.deepEqual(parseShortcut('ctrl+1').keys, ['Num1']);
  assert.deepEqual(parseShortcut('ctrl+comma').keys, ['Comma']);
  assert.deepEqual(parseShortcut('ctrl+.').keys, ['Period']);
  assert.deepEqual(parseShortcut('ctrl+pageup').keys, ['PageUp']);
  assert.deepEqual(parseShortcut('ctrl+pgdn').keys, ['PageDown']);
  assert.deepEqual(parseShortcut('shift+uparrow').keys, ['Up']);
  // Degistiriciler kanonik siraya dizilir: ctrl, shift, alt, win
  assert.deepEqual(parseShortcut('win+shift+s').modifiers, ['LeftShift', 'LeftWin']);
});

test('aynı değiştirici iki kez eklenmez', () => {
  const chord = parseShortcut('ctrl+control+shift+shift+o');
  assert.deepEqual(chord.modifiers, ['LeftControl', 'LeftShift']);
  assert.deepEqual(chord.keys, ['O']);
});

test('geçersiz kısayollar anlaşılır hata verir', () => {
  assert.throws(() => parseShortcut(''), /boş olamaz/);
  assert.throws(() => parseShortcut('ctrl+shift'), /normal tuş/);
  assert.throws(() => parseShortcut('ctrl+bogus+x'), /Geçersiz kısayol/);
  assert.throws(() => parseShortcut('ctrl+shift+'), /Geçersiz kısayol/);
  assert.throws(() => parseShortcut('a+b+c+d+e'), /özel|Geçersiz/);
});

test('describeShortcut okunabilir etiket üretir', () => {
  assert.equal(describeShortcut('ctrl+shift+o'), 'Ctrl + Shift + O');
  assert.equal(describeShortcut('win+l'), 'Win + L');
  assert.equal(describeShortcut(''), 'Kısayol yok');
});
