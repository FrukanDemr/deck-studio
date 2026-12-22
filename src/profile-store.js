'use strict';

const fs = require('fs');
const path = require('path');
const {
  buildProfile,
  summarizeProfile,
  newId,
  cleanString,
  COLUMNS,
} = require('./profile-schema');

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

/**
 * Profilleri <dataDir>/profiles/<id>.json altinda saklar.
 * Secili profil kimligi <dataDir>/settings.json icinde tutulur.
 * Tum islemler senkron ve ardarda yapilir; dosyalar atomik yazilir.
 */
class ProfileStore {
  constructor({ dataDir, seedPath = null, logger = () => {} }) {
    this.dataDir = dataDir;
    this.profilesDir = path.join(dataDir, 'profiles');
    this.settingsPath = path.join(dataDir, 'settings.json');
    this.seedPath = seedPath;
    this.logger = logger;
    this.profiles = new Map();
    this.activeId = null;
  }

  init() {
    fs.mkdirSync(this.profilesDir, { recursive: true });
    this._loadSettings();
    this._loadProfiles();
    if (this.profiles.size === 0) {
      this._seedFirstProfile();
    }
    if (!this.activeId || !this.profiles.has(this.activeId)) {
      this.activeId = this._sorted()[0]?.id || null;
      this._saveSettings();
    }
    return this;
  }

  _loadSettings() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'));
      this.activeId = typeof raw.activeProfileId === 'string' ? raw.activeProfileId : null;
    } catch {
      this.activeId = null;
    }
  }

  _saveSettings() {
    this._writeJson(this.settingsPath, { activeProfileId: this.activeId });
  }

  _writeJson(filePath, value) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, filePath);
  }

  _loadProfiles() {
    let entries = [];
    try {
      entries = fs.readdirSync(this.profilesDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) continue;
      const filePath = path.join(this.profilesDir, entry.name);
      try {
        const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (!raw || typeof raw !== 'object') throw new Error('Nesne değil');
        const fileId = path.basename(entry.name, '.json');
        if (!ID_RE.test(fileId)) throw new Error('Geçersiz dosya adı');
        const profile = buildProfile(raw, {
          id: fileId,
          now: new Date(raw.updatedAt || Date.now()),
        });
        profile.createdAt = this._isoOr(raw.createdAt, profile.createdAt);
        profile.updatedAt = this._isoOr(raw.updatedAt, profile.updatedAt);
        this.profiles.set(profile.id, profile);
      } catch (err) {
        this.logger('warn', `Profil okunamadi (${entry.name}): ${err.message}`);
      }
    }
  }

  _isoOr(value, fallback) {
    if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) {
      return new Date(value).toISOString();
    }
    return fallback;
  }

  _seedFirstProfile() {
    let raw = null;
    if (this.seedPath) {
      try {
        raw = JSON.parse(fs.readFileSync(this.seedPath, 'utf8'));
      } catch (err) {
        this.logger('warn', `Ornek profil okunamadi: ${err.message}`);
      }
    }
    if (!raw) {
      raw = {
        name: 'Yeni Profil',
        columns: COLUMNS,
        rows: 3,
        keys: [],
      };
    }
    const profile = buildProfile(raw, {
      id: newId(),
      now: new Date(),
      name: raw.name || 'Yeni Profil',
    });
    this._persist(profile);
    this.profiles.set(profile.id, profile);
    this.activeId = profile.id;
    this._saveSettings();
  }

  _persist(profile) {
    this._writeJson(path.join(this.profilesDir, `${profile.id}.json`), profile);
  }

  _sorted() {
    return [...this.profiles.values()].sort((a, b) => {
      const ta = Date.parse(a.createdAt) || 0;
      const tb = Date.parse(b.createdAt) || 0;
      if (ta !== tb) return tb - ta;
      return a.name.localeCompare(b.name, 'tr');
    });
  }

  listProfiles() {
    return this._sorted().map((p) => ({
      ...summarizeProfile(p),
      active: p.id === this.activeId,
    }));
  }

  getActiveId() {
    return this.activeId;
  }

  getProfile(id) {
    const profile = this.profiles.get(id);
    return profile ? JSON.parse(JSON.stringify(profile)) : null;
  }

  getActiveProfile() {
    return this.activeId ? this.getProfile(this.activeId) : null;
  }

  setActive(id) {
    if (!this.profiles.has(id)) throw new Error('Profil bulunamadı.');
    this.activeId = id;
    this._saveSettings();
    return this.getProfile(id);
  }

  _nameExists(name, exceptId = null) {
    const needle = name.toLocaleLowerCase('tr-TR');
    for (const p of this.profiles.values()) {
      if (p.id !== exceptId && p.name.toLocaleLowerCase('tr-TR') === needle) return true;
    }
    return false;
  }

  _uniqueName(baseName, exceptId = null) {
    const base = cleanString(baseName, 60) || 'Profil';
    if (!this._nameExists(base, exceptId)) return base;
    for (let i = 2; i < 1000; i += 1) {
      const suffix = ` (${i})`;
      const candidate = `${base.slice(0, 60 - suffix.length)}${suffix}`;
      if (!this._nameExists(candidate, exceptId)) return candidate;
    }
    return `${base.slice(0, 48)} ${newId().slice(0, 8)}`;
  }

  createProfile({ name = 'Yeni Profil', rows = 3, keys = null } = {}) {
    const raw = {
      name: this._uniqueName(name),
      rows,
      keys: Array.isArray(keys) ? keys : [],
      brightness: 80,
    };
    const profile = buildProfile(raw, { id: newId(), now: new Date(), name: raw.name });
    this._persist(profile);
    this.profiles.set(profile.id, profile);
    this.activeId = profile.id;
    this._saveSettings();
    return this.getProfile(profile.id);
  }

  duplicateProfile(id) {
    const src = this.profiles.get(id);
    if (!src) throw new Error('Kopyalanacak profil bulunamadı.');
    const raw = JSON.parse(JSON.stringify(src));
    raw.name = this._uniqueName(`${src.name} (Kopya)`);
    const copy = buildProfile(raw, { id: newId(), now: new Date(), name: raw.name });
    this._persist(copy);
    this.profiles.set(copy.id, copy);
    this.activeId = copy.id;
    this._saveSettings();
    return this.getProfile(copy.id);
  }

  saveProfile(raw) {
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') {
      throw new Error('Kaydedilecek profil geçersiz.');
    }
    const existing = this.profiles.get(raw.id);
    if (!existing) throw new Error('Profil bulunamadı. Önce listeyi yenileyin.');
    const profile = buildProfile(raw, {
      id: existing.id,
      now: new Date(),
      name: raw.name !== undefined ? raw.name : existing.name,
    });
    profile.createdAt = existing.createdAt;
    this._persist(profile);
    this.profiles.set(profile.id, profile);
    return this.getProfile(profile.id);
  }

  deleteProfile(id) {
    if (!this.profiles.has(id)) throw new Error('Profil bulunamadı.');
    if (this.profiles.size <= 1) throw new Error('Son profil silinemez.');
    this.profiles.delete(id);
    try {
      fs.unlinkSync(path.join(this.profilesDir, `${id}.json`));
    } catch (err) {
      this.logger('warn', `Profil dosyasi silinemedi: ${err.message}`);
    }
    if (this.activeId === id) {
      this.activeId = this._sorted()[0]?.id || null;
      this._saveSettings();
    }
    return this.getActiveProfile();
  }

  importProfile(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('İçe aktarılacak dosya bir profil JSON nesnesi değil.');
    }
    const name = this._uniqueName(cleanString(raw.name, 60) || 'İçe Aktarılan Profil');
    const profile = buildProfile(raw, { id: newId(), now: new Date(), name });
    this._persist(profile);
    this.profiles.set(profile.id, profile);
    this.activeId = profile.id;
    this._saveSettings();
    return this.getProfile(profile.id);
  }
}

module.exports = { ProfileStore, ID_RE };
