'use strict';

const crypto = require('crypto');

const PROFILE_VERSION = 1;
const COLUMNS = 3;
const ALLOWED_ROWS = [2, 3];
const MAX_KEYS = COLUMNS * 3;
const MAX_LABEL = 32;
const MAX_NAME = 60;
const MAX_SHORTCUT = 128;
const MAX_PATH = 1024;
const MAX_ARGS = 1024;
const MAX_URL = 2048;
const MAX_MACRO_STEPS = 50;
const MAX_TEXT = 2000;
const MAX_DELAY_MS = 60000;
const MAX_ICON_BYTES = 16384;
const MAX_ICON_DIM = 64;
const ICON_PREFIX = 'data:image/png;base64,';
const ACTION_TYPES = ['shortcut', 'launch', 'url', 'macro', 'none'];

function newId() {
  return crypto.randomUUID();
}

function cleanString(value, max, { trim = true } = {}) {
  if (typeof value !== 'string') return '';
  let text = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  // Satir sonlarini bosluga cevir; etiketler tek satir kalir.
  text = text.replace(/[\r\n\t]+/g, ' ');
  if (trim) text = text.replace(/\s+/g, ' ').trim();
  return text.slice(0, max);
}

function inspectPngDataUrl(icon) {
  const invalid = { ok: false, reason: 'Simge PNG data URL formatinda değil.' };
  if (typeof icon !== 'string' || !icon.startsWith(ICON_PREFIX)) return invalid;
  const b64 = icon.slice(ICON_PREFIX.length);
  if (!b64 || b64.length > Math.ceil(MAX_ICON_BYTES / 3) * 4 + 4) {
    return { ok: false, reason: 'Simge boyutu 16 KB sinirini asiyor.' };
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) {
    return { ok: false, reason: 'Simge base64 verisi bozuk.' };
  }
  let bytes;
  try {
    bytes = Buffer.from(b64, 'base64');
  } catch {
    return invalid;
  }
  if (bytes.length < 24 || bytes.length > MAX_ICON_BYTES) {
    return { ok: false, reason: 'Simge boyutu 16 KB sinirini asiyor veya dosya cok kucuk.' };
  }
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!bytes.subarray(0, 8).equals(sig)) return { ok: false, reason: 'Simge gecerli bir PNG değil.' };
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width < 1 || height < 1 || width > MAX_ICON_DIM || height > MAX_ICON_DIM) {
    return { ok: false, reason: `Simge en fazla ${MAX_ICON_DIM}x${MAX_ICON_DIM} olmali.` };
  }
  return { ok: true, width, height, bytes: bytes.length };
}

function normalizeIcon(value) {
  return inspectPngDataUrl(value).ok ? value : '';
}

function normalizeAction(raw) {
  let type = 'none';
  let obj = raw;
  if (typeof raw === 'string') {
    // Eski/kisa format: {"action":"ctrl+shift+o"}
    const text = cleanString(raw, MAX_SHORTCUT);
    obj = text ? { type: 'shortcut', keys: text } : { type: 'none' };
  }
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    if (typeof obj.type === 'string' && ACTION_TYPES.includes(obj.type)) type = obj.type;
  } else {
    obj = {};
  }

  switch (type) {
    case 'shortcut':
      return { type, keys: cleanString(obj.keys, MAX_SHORTCUT) };
    case 'launch':
      return {
        type,
        path: cleanString(obj.path, MAX_PATH),
        args: cleanString(obj.args, MAX_ARGS),
      };
    case 'url':
      return { type, url: cleanString(obj.url, MAX_URL) };
    case 'macro': {
      const steps = [];
      if (Array.isArray(obj.steps)) {
        for (const step of obj.steps.slice(0, MAX_MACRO_STEPS)) {
          if (!step || typeof step !== 'object') continue;
          if (step.type === 'shortcut') {
            const keys = cleanString(step.keys, MAX_SHORTCUT);
            if (keys) steps.push({ type: 'shortcut', keys });
          } else if (step.type === 'text') {
            const text = typeof step.text === 'string' ? step.text.slice(0, MAX_TEXT) : '';
            if (text) steps.push({ type: 'text', text });
          } else if (step.type === 'delay') {
            const ms = Number(step.ms);
            steps.push({
              type: 'delay',
              ms: Number.isFinite(ms) ? Math.min(MAX_DELAY_MS, Math.max(0, Math.round(ms))) : 100,
            });
          }
        }
      }
      return { type, steps };
    }
    default:
      return { type: 'none' };
  }
}

function normalizeKey(raw) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  return {
    label: cleanString(obj.label, MAX_LABEL),
    icon: normalizeIcon(obj.icon),
    action: normalizeAction(obj.action),
  };
}

/**
 * Ham profilden guvenli, bilinen alanlardan olusan yeni bir profil uretir.
 * @param {object} raw
 * @param {{id?: string, now?: Date, name?: string}} options
 */
function buildProfile(raw, { id = newId(), now = new Date(), name } = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rows = ALLOWED_ROWS.includes(Number(src.rows)) ? Number(src.rows) : 3;
  const keyCount = COLUMNS * rows;
  const keys = [];
  const rawKeys = Array.isArray(src.keys) ? src.keys : [];
  for (let i = 0; i < keyCount; i += 1) keys.push(normalizeKey(rawKeys[i]));

  const brightnessRaw = Number(src.brightness);
  const brightness = Number.isFinite(brightnessRaw)
    ? Math.min(100, Math.max(0, Math.round(brightnessRaw)))
    : 80;

  const iso = now.toISOString();
  return {
    version: PROFILE_VERSION,
    id: id || newId(),
    name: cleanString(name !== undefined ? name : src.name, MAX_NAME) || 'Profil',
    columns: COLUMNS,
    rows,
    hidMode: src.hidMode === true,
    brightness,
    keys,
    createdAt: iso,
    updatedAt: iso,
  };
}

function summarizeProfile(profile) {
  return {
    id: profile.id,
    name: profile.name,
    columns: profile.columns,
    rows: profile.rows,
    keyCount: profile.keys.length,
    iconCount: profile.keys.filter((k) => k.icon).length,
    hidMode: profile.hidMode,
    updatedAt: profile.updatedAt,
  };
}

module.exports = {
  PROFILE_VERSION,
  COLUMNS,
  ALLOWED_ROWS,
  MAX_KEYS,
  MAX_ICON_BYTES,
  MAX_ICON_DIM,
  ICON_PREFIX,
  ACTION_TYPES,
  newId,
  cleanString,
  inspectPngDataUrl,
  normalizeIcon,
  normalizeAction,
  normalizeKey,
  buildProfile,
  summarizeProfile,
};
