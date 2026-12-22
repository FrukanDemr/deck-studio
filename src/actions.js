'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { parseShortcut } = require('./shortcut');

/** %VAR% (Windows) ve ${VAR} / $VAR bicimlerini genisletir. */
function expandEnvironment(input, env = process.env) {
  if (typeof input !== 'string') return '';
  const pick = (name) => {
    if (Object.prototype.hasOwnProperty.call(env, name)) return env[name];
    const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
    return key ? env[key] : '';
  };
  return input
    .replace(/%([^%]+)%/g, (_, name) => pick(name))
    .replace(/\$\{([^}]+)\}/g, (_, name) => pick(name))
    .replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (_, name) => pick(name));
}

/** Tirnakli argumanlari destekleyen basit komut satiri ayirici. */
function parseArgs(input) {
  if (typeof input !== 'string') return [];
  const args = [];
  let current = '';
  let quote = null;
  let hasContent = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === '\\' && quote === '"' && (input[i + 1] === '"' || input[i + 1] === '\\')) {
        current += input[i + 1];
        i += 1;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      hasContent = true;
    } else if (/\s/.test(ch)) {
      if (current.length || hasContent) args.push(current);
      current = '';
      hasContent = false;
    } else {
      current += ch;
      hasContent = true;
    }
  }
  if (quote) throw new Error('Argümanlarda kapanmamış tırnak var.');
  if (current.length || hasContent) args.push(current);
  return args;
}

function stripOuterQuotes(value) {
  const text = String(value || '').trim();
  if (text.length >= 2 && ((text[0] === '"' && text.at(-1) === '"') || (text[0] === "'" && text.at(-1) === "'"))) {
    return text.slice(1, -1);
  }
  return text;
}

function findInPath(command, env, platform) {
  const pathVar = pickEnv(env, 'PATH') || '';
  const dirs = pathVar.split(platform === 'win32' ? ';' : ':').map((d) => stripOuterQuotes(d)).filter(Boolean);
  const exts = platform === 'win32'
    ? ['', ...String(pickEnv(env, 'PATHEXT') || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)]
    : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, command + ext);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // devam
      }
    }
  }
  return null;
}

function pickEnv(env, name) {
  if (Object.prototype.hasOwnProperty.call(env, name)) return env[name];
  const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? env[key] : '';
}

/**
 * Program yolunu cozer: ortam degiskenleri, ~, PATH ve PATHEXT destegi.
 * @returns {string} mutlak dosya yolu
 */
function resolveExecutable(rawTarget, { env = process.env, platform = process.platform, cwd = process.cwd() } = {}) {
  let target = stripOuterQuotes(expandEnvironment(rawTarget, env));
  if (!target) throw new Error('Program yolu boş.');
  if (target.includes('\u0000')) throw new Error('Program yolu geçersiz karakter içeriyor.');
  if (target === '~') target = env.USERPROFILE || env.HOME || target;
  else if (target.startsWith('~/') || target.startsWith('~\\')) {
    target = path.join(env.USERPROFILE || env.HOME || '', target.slice(2));
  }

  const hasSeparator = target.includes('/') || target.includes('\\') || /^[A-Za-z]:/.test(target);
  if (hasSeparator) {
    const resolved = path.resolve(cwd, target);
    let stat = null;
    try {
      stat = fs.statSync(resolved);
    } catch {
      stat = null;
    }
    if (!stat) throw new Error(`Program bulunamadı: ${target}`);
    if (!stat.isFile()) throw new Error(`Program yolu bir dosya değil: ${target}`);
    return resolved;
  }

  const found = findInPath(target, env, platform);
  if (!found) throw new Error(`Program PATH içinde bulunamadı: ${target}`);
  return path.resolve(found);
}

function waitForSpawn(child) {
  return new Promise((resolve, reject) => {
    let settled = false;
    child.once('error', (err) => {
      if (settled) return;
      settled = true;
      reject(new Error(`Program başlatılamadı: ${err.message}`));
    });
    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      resolve();
    });
  });
}

function quoteWindowsArg(value) {
  const text = String(value);
  if (!/[\s"]/.test(text)) return text;
  return `"${text.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

function loadDefaultNut() {
  // Native modul yalnizca klavye eylemi gerektiginde yuklenir; boylece uygulama
  // baslangici nut.js kurulum hatalarindan etkilenmez.
  // eslint-disable-next-line global-require
  const nut = require('@nut-tree-fork/nut-js');
  if (nut.keyboard && nut.keyboard.config) nut.keyboard.config.autoDelayMs = 10;
  return nut;
}

class ActionExecutor {
  constructor({
    openPath,
    openExternal,
    spawnImpl = spawn,
    nutLoader = loadDefaultNut,
    logger = () => {},
    platform = process.platform,
    env = process.env,
    sleepImpl = null,
  } = {}) {
    if (typeof openPath !== 'function') throw new Error('ActionExecutor: openPath gerekli');
    if (typeof openExternal !== 'function') throw new Error('ActionExecutor: openExternal gerekli');
    this.openPath = openPath;
    this.openExternal = openExternal;
    this.spawnImpl = spawnImpl;
    this.nutLoader = nutLoader;
    this.logger = logger;
    this.platform = platform;
    this.env = env;
    this.sleepImpl = sleepImpl;
    this.nut = null;
    this.chain = Promise.resolve();
  }

  _getNut() {
    if (!this.nut) {
      try {
        this.nut = this.nutLoader();
      } catch (err) {
        throw new Error(`Klavye otomasyonu (nut.js) yüklenemedi: ${err.message}`);
      }
    }
    return this.nut;
  }

  _sleep(ms) {
    if (this.sleepImpl) return this.sleepImpl(ms);
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Eylemleri siraya sokar; ard arda gelen tus basimlari birbirine karismaz. */
  execute(action) {
    let normalized = action;
    if (typeof action === 'string') normalized = { type: 'shortcut', keys: action };
    const run = this.chain.then(() => this._execute(normalized || { type: 'none' }));
    this.chain = run.catch(() => {});
    return run;
  }

  async _execute(action) {
    const type = action && action.type;
    switch (type) {
      case 'shortcut':
        return this._shortcut(action.keys);
      case 'launch':
        return this._launch(action);
      case 'url':
        return this._openUrl(action.url);
      case 'macro':
        return this._macro(action.steps);
      case 'none':
      case undefined:
        return { ok: true, skipped: true, type: 'none' };
      default:
        throw new Error(`Bilinmeyen eylem türü: ${String(type)}`);
    }
  }

  async _shortcut(shortcut) {
    let chord;
    try {
      chord = parseShortcut(shortcut);
    } catch (err) {
      throw new Error(err.message);
    }
    const { keyboard, Key } = this._getNut();
    const names = [...chord.modifiers, ...chord.keys];
    const keyObjects = names.map((name) => {
      if (!Object.prototype.hasOwnProperty.call(Key, name)) {
        throw new Error(`Bu kısayol için tuş tanımı bulunamadı: ${name}`);
      }
      return Key[name];
    });
    await keyboard.pressKey(...keyObjects);
    try {
      await this._sleep(35);
    } finally {
      await keyboard.releaseKey(...keyObjects.slice().reverse());
    }
    return { ok: true, type: 'shortcut', chord: names.join('+') };
  }

  async _typeText(text) {
    if (typeof text !== 'string' || !text) return;
    const { keyboard } = this._getNut();
    await keyboard.type(text);
  }

  async _macro(steps) {
    if (!Array.isArray(steps) || steps.length === 0) {
      throw new Error('Makroda adım yok.');
    }
    for (const step of steps) {
      if (!step || typeof step !== 'object') continue;
      if (step.type === 'shortcut') {
        await this._shortcut(step.keys);
      } else if (step.type === 'delay') {
        const ms = Math.min(60000, Math.max(0, Number(step.ms) || 0));
        await this._sleep(ms);
      } else if (step.type === 'text') {
        await this._typeText(step.text);
      }
    }
    return { ok: true, type: 'macro', steps: steps.length };
  }

  async _openUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) throw new Error('Web adresi boş.');
    let url;
    try {
      url = new URL(rawUrl.trim());
    } catch {
      throw new Error(`Geçersiz web adresi: ${rawUrl}`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('Yalnızca http:// ve https:// adresleri açılabilir.');
    }
    try {
      await this.openExternal(url.toString());
    } catch (err) {
      throw new Error(`Web adresi açılamadı: ${err.message}`);
    }
    return { ok: true, type: 'url', url: url.toString() };
  }

  async _launch(action) {
    const target = resolveExecutable(action.path, {
      env: this.env,
      platform: this.platform,
    });
    const args = parseArgs(action.args || '');
    const ext = path.extname(target).toLowerCase();

    if (ext === '.lnk' || ext === '.url') {
      if (args.length) {
        throw new Error('.lnk/.url kısayollarına argüman verilemez. Doğrudan exe yolunu kullanın.');
      }
      const errorText = await this.openPath(target);
      if (errorText) throw new Error(`Kısayol açılamadı: ${errorText}`);
      return { ok: true, type: 'launch', path: target };
    }

    let child;
    if (this.platform === 'win32' && (ext === '.cmd' || ext === '.bat')) {
      const line = [quoteWindowsArg(target), ...args.map(quoteWindowsArg)].join(' ');
      const comspec = pickEnv(this.env, 'ComSpec') || 'cmd.exe';
      child = this.spawnImpl(comspec, ['/d', '/s', '/c', `"${line}"`], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
    } else {
      child = this.spawnImpl(target, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
    }
    await waitForSpawn(child);
    if (typeof child.unref === 'function') child.unref();
    return { ok: true, type: 'launch', path: target };
  }
}

module.exports = {
  ActionExecutor,
  expandEnvironment,
  parseArgs,
  resolveExecutable,
  waitForSpawn,
  quoteWindowsArg,
};
