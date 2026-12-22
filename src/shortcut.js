(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DeckShortcut = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

/**
 * Kisayol dizgesini ("ctrl+shift+o") nut.js Key adlarina cevirir.
 * Bu modul hem ana surecte, hem renderer'da, hem testlerde kullanilir.
 */

const MODIFIERS = {
  ctrl: 'LeftControl',
  control: 'LeftControl',
  shift: 'LeftShift',
  alt: 'LeftAlt',
  option: 'LeftAlt',
  win: 'LeftWin',
  windows: 'LeftWin',
  super: 'LeftWin',
  meta: 'LeftWin',
  cmd: 'LeftWin',
  command: 'LeftWin',
  gui: 'LeftWin',
};

// Tek karakterlik tokenlar
const CHAR_KEYS = {
  '-': 'Minus',
  '=': 'Equal',
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
  '\\': 'Backslash',
  ';': 'Semicolon',
  "'": 'Quote',
  '`': 'Grave',
  '[': 'LeftBracket',
  ']': 'RightBracket',
};

// Adlandirilmis ozel tuslar
const NAMED_KEYS = {
  minus: 'Minus',
  dash: 'Minus',
  equal: 'Equal',
  equals: 'Equal',
  comma: 'Comma',
  period: 'Period',
  dot: 'Period',
  slash: 'Slash',
  backslash: 'Backslash',
  semicolon: 'Semicolon',
  quote: 'Quote',
  apostrophe: 'Quote',
  grave: 'Grave',
  backtick: 'Grave',
  leftbracket: 'LeftBracket',
  bracketleft: 'LeftBracket',
  rightbracket: 'RightBracket',
  bracketright: 'RightBracket',
  space: 'Space',
  spacebar: 'Space',
  enter: 'Return',
  return: 'Return',
  tab: 'Tab',
  esc: 'Escape',
  escape: 'Escape',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  ins: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pgup: 'PageUp',
  pagedown: 'PageDown',
  pgdn: 'PageDown',
  up: 'Up',
  uparrow: 'Up',
  down: 'Down',
  downarrow: 'Down',
  left: 'Left',
  leftarrow: 'Left',
  right: 'Right',
  rightarrow: 'Right',
  capslock: 'CapsLock',
  numlock: 'NumLock',
  printscreen: 'Print',
  print: 'Print',
  prtsc: 'Print',
  scrolllock: 'ScrollLock',
  pause: 'Pause',
  menu: 'Menu',
  apps: 'Menu',
  multiply: 'Multiply',
  add: 'Add',
  subtract: 'Subtract',
  decimal: 'Decimal',
  divide: 'Divide',
  numpad0: 'NumPad0',
  numpad1: 'NumPad1',
  numpad2: 'NumPad2',
  numpad3: 'NumPad3',
  numpad4: 'NumPad4',
  numpad5: 'NumPad5',
  numpad6: 'NumPad6',
  numpad7: 'NumPad7',
  numpad8: 'NumPad8',
  numpad9: 'NumPad9',
  numpadadd: 'Add',
  numpadsubtract: 'Subtract',
  numpadmultiply: 'Multiply',
  numpaddivide: 'Divide',
  numpaddecimal: 'Decimal',
  numpadenter: 'Enter',
};

const KEY_LABELS = {
  LeftControl: 'Ctrl',
  LeftShift: 'Shift',
  LeftAlt: 'Alt',
  LeftWin: 'Win',
  Return: 'Enter',
  Escape: 'Esc',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Space: 'Space',
  CapsLock: 'CapsLock',
};

function fail(token) {
  const err = new Error(`Geçersiz kısayol parçası: "${token}"`);
  err.code = 'INVALID_SHORTCUT';
  throw err;
}

/**
 * @param {string} input  örn. "ctrl+shift+o" veya "win+shift+s"
 * @returns {{modifiers: string[], keys: string[], normalized: string}}
 */
function parseShortcut(input) {
  if (typeof input !== 'string' || !input.trim()) {
    const err = new Error('Kısayol boş olamaz.');
    err.code = 'INVALID_SHORTCUT';
    throw err;
  }

  const rawParts = input.trim().split('+');
  if (rawParts.length > 8) fail(input);
  const parts = rawParts.map((p) => p.trim().toLowerCase());
  if (parts.some((p) => !p)) fail(input);

  const modifiers = [];
  const keys = [];
  const addModifier = (name) => {
    if (!modifiers.includes(name)) modifiers.push(name);
  };

  for (const token of parts) {
    if (Object.prototype.hasOwnProperty.call(MODIFIERS, token)) {
      addModifier(MODIFIERS[token]);
      continue;
    }

    // "plus" = Shift + "=" (klavyede + üretmek için)
    if (token === 'plus') {
      addModifier('LeftShift');
      if (!keys.includes('Equal')) keys.push('Equal');
      continue;
    }

    if (token.length === 1) {
      if (/[a-z]/.test(token)) {
        keys.push(token.toUpperCase());
        continue;
      }
      if (/[0-9]/.test(token)) {
        keys.push(`Num${token}`);
        continue;
      }
      if (CHAR_KEYS[token]) {
        keys.push(CHAR_KEYS[token]);
        continue;
      }
      fail(token);
    }

    const fn = /^f([1-9]|1[0-9]|2[0-4])$/.exec(token);
    if (fn) {
      keys.push(`F${fn[1]}`);
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(NAMED_KEYS, token)) {
      const key = NAMED_KEYS[token];
      if (!keys.includes(key)) keys.push(key);
      continue;
    }

    fail(token);
  }

  if (!keys.length) {
    const err = new Error('Kısayolda en az bir normal tuş olmalı (ör. ctrl+shift+o).');
    err.code = 'INVALID_SHORTCUT';
    throw err;
  }
  if (modifiers.length > 4) fail(input);
  if (keys.length > 4) fail(input);

  // Klavye düzeni/okunabilirlik için kanonik sira: ctrl, shift, alt, win, tuslar
  const order = ['LeftControl', 'LeftShift', 'LeftAlt', 'LeftWin'];
  const sortedMods = order.filter((m) => modifiers.includes(m));
  const normalized = [...sortedMods, ...keys].join('+');
  return { modifiers: sortedMods, keys, normalized };
}

/** Kullanıcı arayüzünde gösterilecek kısa etiket. */
function describeShortcut(input) {
  try {
    const { modifiers, keys } = parseShortcut(input);
    const all = [...modifiers, ...keys].map((k) => KEY_LABELS[k] || k);
    return all.join(' + ');
  } catch {
    return input || 'Kısayol yok';
  }
}

return { parseShortcut, describeShortcut };
});
