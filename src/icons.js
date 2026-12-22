'use strict';

const fs = require('fs');
const {
  ICON_PREFIX,
  MAX_ICON_BYTES,
  MAX_ICON_DIM,
} = require('./profile-schema');

const MAX_ICON_FILE_BYTES = 8 * 1024 * 1024;

/**
 * Electron nativeImage ile simge isleme yardimcilari.
 * Ayri bir fabrikada tutulur; boylece Electron altinda birim testi yapilabilir.
 */
function createIconTools(nativeImage) {
  if (!nativeImage) throw new Error('createIconTools: nativeImage gerekli');

  /**
   * Görseli en fazla 64 piksel olacak sekilde (oranini koruyarak) küçültür.
   */
  function clampIconBitmap(image) {
    const size = image.getSize();
    const maxDim = Math.max(size.width, size.height);
    if (maxDim <= 0) throw new Error('Simge görseli okunamadı.');
    const scale = Math.min(1, MAX_ICON_DIM / maxDim);
    let current = image;
    if (scale < 0.999) {
      const width = Math.max(1, Math.round(size.width * scale));
      const height = Math.max(1, Math.round(size.height * scale));
      // Electron tek boyut verilince orani korur; yine de sonucu dogrula.
      current = image.resize({ width, quality: 'best' });
      const after = current.getSize();
      if (after.height > MAX_ICON_DIM || after.width > MAX_ICON_DIM) {
        current = current.resize({ width, height, quality: 'best' });
      }
    }
    return current;
  }

  /**
   * nativeImage'i firmware sinirlarina (64 px, 16 KB PNG, base64 data URL)
   * uyacak sekilde kucultur ve PNG olarak kodlar.
   */
  function imageToIconDataUrl(image) {
    if (!image || image.isEmpty()) throw new Error('Simge görseli geçersiz veya boş.');
    let candidate = clampIconBitmap(image);
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const png = candidate.toPNG();
      if (!png || png.length === 0) throw new Error('Simge PNG olarak kodlanamadı.');
      if (png.length <= MAX_ICON_BYTES) {
        return `${ICON_PREFIX}${png.toString('base64')}`;
      }
      const size = candidate.getSize();
      const maxDim = Math.max(size.width, size.height);
      if (maxDim <= 16) break;
      const next = Math.max(16, Math.floor(maxDim * 0.8));
      candidate = candidate.resize({
        width: Math.max(1, Math.round((size.width * next) / maxDim)),
        height: Math.max(1, Math.round((size.height * next) / maxDim)),
        quality: 'best',
      });
    }
    throw new Error('Simge 16 KB sinirina sigdirilamadi. Daha sade bir görsel deneyin.');
  }

  function loadIconFromFile(filePath) {
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      throw new Error('Simge dosyası bulunamadı.');
    }
    if (!stat.isFile()) throw new Error('Seçilen öğe bir dosya değil.');
    if (stat.size > MAX_ICON_FILE_BYTES) throw new Error('Simge dosyası 8 MB sinirini asiyor.');
    const image = nativeImage.createFromPath(filePath);
    if (image.isEmpty()) throw new Error('PNG veya JPG görseli açılamadı.');
    return imageToIconDataUrl(image);
  }

  /**
   * İçe aktarılan profildeki gömülü simgeleri 64 px / 16 KB sinirlarina getirir.
   * Desteklenmeyen veya bozuk simgeleri sessizce kaldirir.
   */
  function normalizeImportedProfile(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('Seçilen dosya bir profil JSON nesnesi değil.');
    }
    const copy = JSON.parse(JSON.stringify(raw));
    if (Array.isArray(copy.keys)) {
      for (const key of copy.keys) {
        if (!key || typeof key !== 'object') continue;
        if (typeof key.icon === 'string' && key.icon.startsWith(ICON_PREFIX)) {
          try {
            const buf = Buffer.from(key.icon.slice(ICON_PREFIX.length), 'base64');
            const image = nativeImage.createFromBuffer(buf);
            if (!image.isEmpty()) key.icon = imageToIconDataUrl(image);
            else delete key.icon;
          } catch {
            delete key.icon;
          }
        } else if (typeof key.icon === 'string' && key.icon.length > 0) {
          delete key.icon;
        }
      }
    }
    return copy;
  }

  return {
    clampIconBitmap,
    imageToIconDataUrl,
    loadIconFromFile,
    normalizeImportedProfile,
  };
}

module.exports = { createIconTools, MAX_ICON_FILE_BYTES };
