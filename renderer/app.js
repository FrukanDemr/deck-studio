(function () {
  'use strict';

  const api = window.deck;
  const SC = window.DeckShortcut;
  const ICON_PREFIX = 'data:image/png;base64,';
  const MAX_MACRO_STEPS = 50;

  const ACTION_META = {
    shortcut: { name: 'Kısayol', icon: 'i-keyboard', make: () => ({ type: 'shortcut', keys: '' }) },
    launch: { name: 'Program', icon: 'i-app', make: () => ({ type: 'launch', path: '', args: '' }) },
    url: { name: 'Web', icon: 'i-globe', make: () => ({ type: 'url', url: '' }) },
    macro: { name: 'Makro', icon: 'i-macro', make: () => ({ type: 'macro', steps: [] }) },
    none: { name: 'Yok', icon: 'i-none', make: () => ({ type: 'none' }) },
  };

  const SOURCE_BADGES = {
    app: 'UYG',
    device: 'CİHAZ',
    sync: 'SYNC',
    action: 'EYLEM',
    serial: 'SERİ',
  };

  const CODE_TOKENS = {
    Escape: 'esc',
    Enter: 'enter',
    NumpadEnter: 'numpadenter',
    Space: 'space',
    Tab: 'tab',
    Backspace: 'backspace',
    Delete: 'delete',
    Insert: 'insert',
    Home: 'home',
    End: 'end',
    PageUp: 'pageup',
    PageDown: 'pagedown',
    ArrowUp: 'up',
    ArrowDown: 'down',
    ArrowLeft: 'left',
    ArrowRight: 'right',
    Minus: 'minus',
    Equal: 'equal',
    BracketLeft: 'leftbracket',
    BracketRight: 'rightbracket',
    Backslash: 'backslash',
    Semicolon: 'semicolon',
    Quote: 'quote',
    Backquote: 'grave',
    Comma: 'comma',
    Period: 'period',
    Slash: 'slash',
    CapsLock: 'capslock',
    PrintScreen: 'printscreen',
    ScrollLock: 'scrolllock',
    Pause: 'pause',
    ContextMenu: 'menu',
    NumpadAdd: 'numpadadd',
    NumpadSubtract: 'numpadsubtract',
    NumpadMultiply: 'numpadmultiply',
    NumpadDivide: 'numpaddivide',
    NumpadDecimal: 'numpaddecimal',
  };

  const state = {
    ready: false,
    profiles: [],
    profile: null,
    selectedIndex: 0,
    revision: 0,
    serial: { connected: false, connecting: false, path: null, baudRate: 115200, device: null },
    ports: [],
    selectedPort: '',
    syncing: false,
    needsSync: false,
    pendingSync: false,
    syncProgress: null,
    logs: [],
    displayId: null,
    capture: null,
    calibrating: false,
    appVersion: '',
    platform: '',
    modal: null,
    logOpen: false,
    lastPressIndex: null,
  };

  let saveTimer = null;
  let saveChain = Promise.resolve();
  let pressTimer = null;
  let pressTextTimer = null;
  let brightnessTimer = null;
  let calibrateWatchdog = null;

  // ------------------------------------------------------------------ utils

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  function icon(name) {
    return `<svg class="icon" aria-hidden="true"><use href="#${name}"></use></svg>`;
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));
  }

  function deepClone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function cleanError(err) {
    let message = err && err.message ? err.message : String(err || 'Bilinmeyen hata');
    message = message.replace(/^Error invoking remote method '[^']+':\s*/, '');
    for (let i = 0; i < 3; i += 1) {
      const next = message.replace(/^Error:\s*/, '');
      if (next === message) break;
      message = next;
    }
    return message || 'Bilinmeyen hata';
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function formatClock(iso, seconds = false) {
    const date = iso ? new Date(iso) : new Date();
    if (Number.isNaN(date.getTime())) return '';
    try {
      return date.toLocaleTimeString('tr-TR', {
        hour: '2-digit',
        minute: '2-digit',
        ...(seconds ? { second: '2-digit' } : {}),
      });
    } catch {
      return date.toISOString().slice(11, seconds ? 19 : 16);
    }
  }

  function blankKey() {
    return { label: '', icon: '', action: { type: 'none' } };
  }

  function summarize(profile) {
    return {
      id: profile.id,
      name: profile.name,
      columns: profile.columns,
      rows: profile.rows,
      keyCount: profile.keys.length,
      iconCount: profile.keys.filter((k) => k.icon).length,
      hidMode: profile.hidMode === true,
      updatedAt: profile.updatedAt,
    };
  }

  function currentKey() {
    return state.profile ? state.profile.keys[state.selectedIndex] || null : null;
  }

  function actionSummary(action) {
    if (!action || typeof action !== 'object') return 'Eylem yok';
    switch (action.type) {
      case 'shortcut':
        return action.keys ? action.keys : 'Kısayol girilmedi';
      case 'launch': {
        const base = String(action.path || '').split(/[\\/]/).filter(Boolean).pop();
        return base || 'Program yolu girilmedi';
      }
      case 'url':
        return action.url || 'Web adresi girilmedi';
      case 'macro':
        return `${Array.isArray(action.steps) ? action.steps.length : 0} adım`;
      default:
        return 'Eylem yok';
    }
  }

  // ------------------------------------------------------------------ feedback

  function setStatus(message, kind = '') {
    const text = $('#statusText');
    const dot = $('#statusDot');
    if (text) {
      text.textContent = message;
      text.title = message;
    }
    if (dot) dot.className = `status-dot${kind ? ` is-${kind}` : ''}`;
  }

  function showToast(message, type = 'info', timeout = 4300) {
    const container = $('#toasts');
    if (!container) return;
    const iconName = type === 'success' ? 'i-check' : type === 'error' ? 'i-x' : 'i-info';
    const node = document.createElement('div');
    node.className = `toast is-${type === 'info' ? 'info' : type}`;
    node.innerHTML = `${icon(iconName)}<span></span>`;
    node.querySelector('span').textContent = message;
    container.appendChild(node);
    while (container.children.length > 4) container.firstElementChild.remove();
    let removed = false;
    const remove = () => {
      if (removed) return;
      removed = true;
      node.classList.add('is-leaving');
      setTimeout(() => node.remove(), 220);
    };
    const timer = setTimeout(remove, timeout);
    node.addEventListener('click', () => {
      clearTimeout(timer);
      remove();
    });
  }

  function openModal(options) {
    return new Promise((resolve) => {
      const modal = $('#modal');
      const title = $('#modalTitle');
      const message = $('#modalMessage');
      const input = $('#modalInput');
      const confirm = $('#modalConfirm');
      const cancel = $('#modalCancel');
      title.textContent = options.title || '';
      message.textContent = options.message || '';
      message.classList.toggle('hidden', !options.message);
      input.classList.toggle('hidden', !options.input);
      input.value = options.value || '';
      input.placeholder = options.placeholder || '';
      input.maxLength = options.maxLength || 60;
      confirm.textContent = options.confirmLabel || 'Onayla';
      cancel.textContent = options.cancelLabel || 'Vazgeç';
      confirm.classList.toggle('btn-primary', !options.danger);
      confirm.classList.toggle('btn-danger-ghost', Boolean(options.danger));
      state.modal = { resolve, input: Boolean(options.input) };
      modal.classList.remove('hidden');
      setTimeout(() => {
        if (options.input) {
          input.focus();
          input.select();
        } else {
          confirm.focus();
        }
      }, 20);
    });
  }

  function closeModal(result) {
    if (!state.modal) return;
    const modal = state.modal;
    state.modal = null;
    $('#modal').classList.add('hidden');
    modal.resolve(result);
  }

  function confirmDialog({ title, message, confirmLabel = 'Onayla', cancelLabel = 'Vazgeç', danger = false }) {
    return openModal({ title, message, input: false, confirmLabel, cancelLabel, danger }).then((value) => value === true);
  }

  function promptDialog({ title, message, value = '', placeholder = '', confirmLabel = 'Oluştur', cancelLabel = 'Vazgeç' }) {
    return openModal({ title, message, input: true, value, placeholder, confirmLabel, cancelLabel }).then((result) => (
      typeof result === 'string' && result.trim() ? result.trim() : null
    ));
  }

  function submitModal() {
    if (!state.modal) return;
    if (state.modal.input) {
      const input = $('#modalInput');
      const value = input.value.trim();
      if (!value) {
        input.focus();
        return;
      }
      closeModal(value);
    } else {
      closeModal(true);
    }
  }

  // ------------------------------------------------------------------ persistence

  function updateStoredProfile(saved) {
    const summary = { ...summarize(saved), active: state.profile && state.profile.id === saved.id };
    const index = state.profiles.findIndex((p) => p.id === saved.id);
    if (index >= 0) state.profiles[index] = summary;
    else state.profiles.unshift(summary);
    if (state.profile && state.profile.id === saved.id) state.profile.updatedAt = saved.updatedAt;
    renderProfileList();
    updateWindowTitle();
  }

  function queueSaveNow() {
    if (!state.profile) return Promise.resolve();
    const snapshot = deepClone(state.profile);
    const run = saveChain.then(async () => {
      try {
        const saved = await api.profiles.save(snapshot);
        updateStoredProfile(saved);
      } catch (err) {
        showToast(`Profil kaydedilemedi: ${cleanError(err)}`, 'error');
      }
    });
    saveChain = run.catch(() => {});
    return run;
  }

  function scheduleSave() {
    if (!state.profile) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      queueSaveNow();
    }, 350);
  }

  async function flushSave() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    await saveChain;
    if (state.profile) {
      await queueSaveNow();
      await saveChain;
    }
  }

  function markEdited() {
    state.revision += 1;
    state.needsSync = true;
    updateSyncUi();
    scheduleSave();
  }

  function updateWindowTitle() {
    document.title = state.profile ? `${state.profile.name} — Deck Studio` : 'Deck Studio';
  }

  // ------------------------------------------------------------------ serial & ports

  function persistSelectedPort() {
    try {
      if (state.selectedPort) localStorage.setItem('deckStudio.port', state.selectedPort);
      else localStorage.removeItem('deckStudio.port');
    } catch {
      // localStorage kullanilamazsa sorun degil
    }
  }

  function portLabel(port) {
    let desc = port.friendlyName || port.manufacturer || 'Seri aygıt';
    desc = desc.replace(/\s*\(COM\d+\)\s*$/i, '');
    if (port.vendorId && port.productId) {
      desc += ` (${String(port.vendorId).toUpperCase()}:${String(port.productId).toUpperCase()})`;
    }
    if (desc.length > 34) desc = `${desc.slice(0, 33)}…`;
    return `${port.path} · ${desc}`;
  }

  function renderPortSelect() {
    const select = $('#portSelect');
    if (!select) return;
    const current = state.serial.connected && state.serial.path ? state.serial.path : state.selectedPort;
    let html = '';
    let found = false;
    if (!state.ports.length) {
      html += '<option value="">Cihaz bulunamadı</option>';
    }
    for (const port of state.ports) {
      const selected = port.path === current;
      if (selected) found = true;
      html += `<option value="${esc(port.path)}" ${selected ? 'selected' : ''}>${esc(portLabel(port))}</option>`;
    }
    if (current && !found) {
      html += `<option value="${esc(current)}" selected>${esc(current)}${state.serial.connected ? ' · bağlı' : ' (bulunamadı)'}</option>`;
    }
    if (!html) html = '<option value="">Cihaz bulunamadı</option>';
    select.innerHTML = html;
  }

  async function refreshPorts({ announce = false } = {}) {
    let ports = [];
    try {
      ports = await api.serial.listPorts();
    } catch (err) {
      if (announce) showToast(cleanError(err), 'error');
      ports = [];
    }
    state.ports = ports;
    if (state.serial.connected && state.serial.path) {
      state.selectedPort = state.serial.path;
    } else {
      const stillThere = ports.some((p) => p.path === state.selectedPort);
      if (!stillThere) {
        const esp = ports.find((p) => String(p.vendorId || '').toLowerCase() === '303a');
        state.selectedPort = (esp || ports[0] || {}).path || '';
        persistSelectedPort();
      }
    }
    renderPortSelect();
    updateConnectionUi();
    if (announce) {
      if (ports.length) setStatus(`${ports.length} seri port bulundu.`, 'ok');
      else setStatus('Seri port bulunamadı. USB kablosunu ve kart bağlantısını kontrol edin.', 'warn');
    }
  }

  function applyDeviceInfo(info) {
    if (!info || typeof info !== 'object') return;
    state.serial.device = { ...(state.serial.device || {}), ...info };
    renderDeviceSettings();
    updateStatusDevice();
  }

  function updateStatusDevice() {
    const device = state.serial.device;
    const node = $('#statusDevice');
    if (!node) return;
    if (!state.serial.connected) {
      node.textContent = '';
      return;
    }
    if (!device) {
      node.textContent = state.serial.path || 'Bağlandı';
      return;
    }
    const bits = [];
    if (device.driver) bits.push(device.driver);
    if (device.width && device.height) bits.push(`${device.width}×${device.height}`);
    if (device.firmware) bits.push(`FW ${device.firmware}`);
    if (state.serial.path) bits.push(state.serial.path);
    node.textContent = bits.join(' · ');
  }

  function updateConnectionUi() {
    const serial = state.serial;
    const pill = $('#connPill');
    const pillText = $('#connText');
    if (!pill || !pillText) return;
    pill.classList.remove('is-off', 'is-on', 'is-connecting', 'is-error');
    if (serial.connected) {
      pill.classList.add('is-on');
      pillText.textContent = `Bağlı · ${serial.path || 'seri port'}`;
      pill.title = `${serial.path || ''} · ${serial.baudRate || 115200} baud`;
    } else if (serial.connecting) {
      pill.classList.add('is-connecting');
      pillText.textContent = `Bağlanıyor · ${serial.path || ''}`.trim();
      pill.title = 'Seri port açılıyor';
    } else if (serial.error) {
      pill.classList.add('is-error');
      pillText.textContent = 'Bağlantı hatası';
      pill.title = serial.error;
    } else {
      pill.classList.add('is-off');
      pillText.textContent = 'Bağlı değil';
      pill.title = 'Cihaz bağlı değil';
    }

    const connectBtn = $('#btnConnect');
    const portSelect = $('#portSelect');
    const refreshBtn = $('#btnRefreshPorts');
    if (connectBtn) {
      connectBtn.disabled = serial.connecting || (!serial.connected && !state.selectedPort);
      connectBtn.textContent = serial.connecting ? 'Bağlanıyor…' : serial.connected ? 'Kes' : 'Bağlan';
      connectBtn.classList.toggle('btn-ghost', !serial.connected);
      connectBtn.classList.toggle('btn-danger-ghost', Boolean(serial.connected));
      connectBtn.title = serial.connected ? 'Seri bağlantıyı kes' : 'Seçili seri porta bağlan';
    }
    if (portSelect) portSelect.disabled = serial.connected || serial.connecting;
    if (refreshBtn) refreshBtn.disabled = serial.connected || serial.connecting;
    updateStatusDevice();
    updateCalibrationUi();
    updateSyncUi();
  }

  function applySerialStatus(status) {
    if (!status) return;
    const previous = state.serial;
    const wasConnected = Boolean(previous.connected);
    const next = { ...previous, ...status };
    if (status.device === undefined) next.device = previous.device;
    state.serial = next;

    if (!state.ready) return;

    if (state.serial.connected && state.serial.path) {
      state.selectedPort = state.serial.path;
      persistSelectedPort();
    }

    if (wasConnected && !state.serial.connected) {
      state.pendingSync = false;
      state.syncProgress = null;
      state.calibrating = false;
      state.displayId = null;
      if (calibrateWatchdog) {
        clearTimeout(calibrateWatchdog);
        calibrateWatchdog = null;
      }
    }

    renderPortSelect();
    updateConnectionUi();
    renderDeviceSettings();
    renderSyncProgress();

    if (!wasConnected && state.serial.connected) {
      state.needsSync = true;
      state.syncing = false;
      setStatus('Cihaz bağlandı, profil hazırlanıyor…', 'ok');
      updateSyncUi();
      ensureAutoSync();
    } else if (wasConnected && !state.serial.connected) {
      if (state.serial.error) {
        showToast(state.serial.error, 'error');
        setStatus(state.serial.error, 'error');
      } else {
        setStatus('Bağlantı kesildi.');
      }
    } else if (state.serial.connecting) {
      setStatus('Cihaza bağlanılıyor…', 'busy');
      updateSyncUi();
    } else if (state.serial.error) {
      setStatus(state.serial.error, 'error');
    }
  }

  async function refreshPortsAndReport() {
    if (state.serial.connected || state.serial.connecting) return;
    await refreshPorts({ announce: true });
  }

  async function handleConnectClick() {
    if (state.serial.connecting) return;
    if (state.serial.connected) {
      try {
        const status = await api.serial.disconnect();
        applySerialStatus(status);
      } catch (err) {
        showToast(cleanError(err), 'error');
      }
      return;
    }
    const portPath = $('#portSelect')?.value || state.selectedPort;
    if (!portPath) {
      showToast('Önce bir seri port seçin.', 'warn');
      return;
    }
    state.selectedPort = portPath;
    persistSelectedPort();
    try {
      const status = await api.serial.connect(portPath);
      applySerialStatus(status);
    } catch (err) {
      showToast(`Bağlanamadı: ${cleanError(err)}`, 'error');
      setStatus(`Bağlanamadı: ${cleanError(err)}`, 'error');
    }
  }

  // ------------------------------------------------------------------ sync

  function ensureAutoSync() {
    if (!state.ready || !state.profile) return;
    if (!state.serial.connected) return;
    syncToDevice({ auto: true });
  }

  function updateSyncUi() {
    const connected = Boolean(state.serial.connected);
    const btn = $('#btnSync');
    const label = $('#btnSyncLabel');
    const chip = $('#syncChip');
    const deviceChip = $('#deviceChip');
    if (!btn || !chip) return;
    btn.disabled = !connected || state.syncing || state.calibrating;
    btn.classList.toggle('is-busy', state.syncing);
    if (label) label.textContent = state.syncing ? 'Gönderiliyor' : 'Cihaza Gönder';
    chip.classList.remove('is-neutral', 'is-ok', 'is-warn', 'is-busy');
    if (state.syncing) {
      chip.classList.add('is-busy');
      chip.textContent = 'Gönderiliyor…';
    } else if (!connected) {
      chip.classList.add('is-neutral');
      chip.textContent = 'Bağlı değil';
    } else if (state.needsSync) {
      chip.classList.add('is-warn');
      chip.textContent = 'Değişiklikler bekliyor';
    } else {
      chip.classList.add('is-ok');
      chip.textContent = 'Cihazla eşit';
    }
    if (deviceChip) {
      deviceChip.classList.toggle('is-on', connected);
      deviceChip.textContent = connected ? `Cihaz: ${state.serial.path || 'bağlı'}` : 'Önizleme modu';
    }
    updateCalibrationUi();
  }

  function renderSyncProgress() {
    const wrap = $('#syncProgress');
    const bar = $('#syncBar');
    const text = $('#syncText');
    if (!wrap || !bar || !text) return;
    if (!state.syncing || !state.syncProgress) {
      wrap.classList.add('hidden');
      bar.style.width = '0%';
      return;
    }
    const progress = state.syncProgress;
    const total = Math.max(1, Number(progress.total) || 1);
    const done = clamp(Number(progress.done) || 0, 0, total);
    let percent = 4;
    switch (progress.phase) {
      case 'start':
        percent = 3;
        break;
      case 'handshake':
        percent = 6;
        break;
      case 'layout':
        percent = 12;
        break;
      case 'brightness':
        percent = 18;
        break;
      case 'keys':
        percent = 20 + (done / total) * 68;
        break;
      case 'hid':
        percent = 92;
        break;
      case 'finish':
        percent = 96;
        break;
      case 'done':
        percent = 100;
        break;
      default:
        percent = 5;
    }
    wrap.classList.remove('hidden');
    bar.style.width = `${Math.round(percent)}%`;
    text.textContent = progress.message || 'Cihaza gönderiliyor…';
  }

  async function syncToDevice({ auto = false } = {}) {
    if (!state.profile) return;
    if (state.syncing) {
      state.pendingSync = true;
      return;
    }
    if (state.calibrating) {
      if (!auto) showToast('Dokunmatik kalibrasyonu sürüyor. Bitmesini bekleyin.', 'warn');
      return;
    }
    if (!state.serial.connected) {
      if (!auto) showToast('Önce cihaza bağlanın.', 'warn');
      updateSyncUi();
      return;
    }

    stopCapture();
    state.syncing = true;
    state.pendingSync = false;
    state.syncProgress = { phase: 'start', done: 0, total: state.profile.keys.length, message: 'Hazırlanıyor…' };
    updateSyncUi();
    renderSyncProgress();
    renderDeviceSettings();
    setStatus('Profil cihaza gönderiliyor…', 'busy');

    let snapshot = null;
    let revision = state.revision;
    try {
      await flushSave();
      snapshot = deepClone(state.profile);
      revision = state.revision;
      const result = await api.serial.sync(snapshot);
      if (state.profile && state.profile.id === snapshot.id) {
        if (result && result.device) {
          state.serial.device = { ...(state.serial.device || {}), ...result.device };
        }
        if (state.revision === revision) state.needsSync = false;
        setStatus(`Senkronizasyon tamamlandı: ${snapshot.keys.length} tuş cihaza gönderildi.`, 'ok');
        showToast('Profil cihaza gönderildi.', 'success');
        if (result.device && result.device.hid_available === false && snapshot.hidMode) {
          showToast(
            'Cihaz "Hardware CDC and JTAG" modunda: USB HID devre dışı. Eylemler PC modunda çalışacak.',
            'warn',
            7000,
          );
        }
      }
      // Senkronizasyon sirasinda parlaklik degistiyse son degeri canli uygula.
      if (state.profile && state.profile.id === snapshot.id && state.profile.brightness !== snapshot.brightness) {
        queueLiveBrightness();
      }
      // Sürücü kimliğini arka planda oku; yapılandırma/okunan uyuşmazlığını bildir.
      if (state.profile && state.profile.id === snapshot.id) refreshDisplayId(snapshot.id);
    } catch (err) {
      const message = cleanError(err);
      if (state.profile && snapshot && state.profile.id === snapshot.id) {
        state.needsSync = true;
        setStatus(`Senkronizasyon hatası: ${message}`, 'error');
        showToast(`Cihaza gönderilemedi: ${message}`, 'error');
      }
    } finally {
      state.syncing = false;
      state.syncProgress = null;
      renderSyncProgress();
      updateSyncUi();
      renderDeviceSettings();
      updateStatusDevice();
      if (state.pendingSync && state.serial.connected) {
        state.pendingSync = false;
        setTimeout(() => ensureAutoSync(), 60);
      }
    }
  }

  async function refreshDisplayId(profileId) {
    if (!state.serial.connected) return;
    try {
      const info = await api.serial.readId();
      if (!info || !state.serial.connected) return;
      if (state.profile && state.profile.id === profileId) {
        state.displayId = info;
        renderDeviceSettings();
        if (info.matched === false && info.detected && info.detected !== 'bilinmiyor') {
          showToast(
            `Sürücü kimliği uyuşmuyor: yapılandırılan ${info.configured || '—'}, okunan ${info.detected}. User_Setup.h sürücü seçimini kontrol edin.`,
            'warn',
            7000,
          );
        }
      }
    } catch {
      // Tanı komutu başarısız olsa da senkronizasyon tamamlanmış sayılır.
    }
  }

  function queueLiveBrightness() {
    if (brightnessTimer) clearTimeout(brightnessTimer);
    brightnessTimer = setTimeout(async () => {
      brightnessTimer = null;
      if (!state.profile || !state.serial.connected) return;
      if (state.syncing || state.calibrating) {
        queueLiveBrightness();
        return;
      }
      if (state.calibrating) return;
      try {
        await api.serial.setBrightness(state.profile.brightness);
      } catch (err) {
        if (state.serial.connected) {
          setStatus(`Parlaklık uygulanamadı: ${cleanError(err)}`, 'warn');
          state.needsSync = true;
          updateSyncUi();
        }
      }
    }, 160);
  }

  function updateCalibrationUi() {
    const btn = $('#btnCalibrate');
    const label = $('#btnCalibrateLabel');
    if (!btn || !label) return;
    btn.disabled = !state.serial.connected || state.calibrating || state.syncing;
    label.textContent = state.calibrating ? 'Kalibrasyon sürüyor…' : 'Kalibre Et';
    btn.title = state.calibrating
      ? 'Cihaz ekranındaki hedeflere dokunun'
      : 'Cihaz ekranında 4 köşe hedefine dokunarak XPT2046 kalibrasyonu yapın';
  }

  // ------------------------------------------------------------------ rendering

  function renderProfileList() {
    const list = $('#profileList');
    if (!list) return;
    if (!state.profiles.length) {
      list.innerHTML = '<div class="profile-empty">Henüz profil yok. Sağ üstteki + ile ilk profilinizi oluşturun.</div>';
    } else {
      list.innerHTML = state.profiles.map((profile) => {
        const active = state.profile && profile.id === state.profile.id;
        const count = Math.max(1, profile.keyCount || 9);
        const dots = [];
        for (let i = 0; i < Math.min(9, count); i += 1) {
          const hot = i < Math.min(profile.iconCount, 3) ? ' class="is-hot"' : '';
          dots.push(`<i${hot}></i>`);
        }
        return `
          <button type="button" class="profile-item${active ? ' is-active' : ''}" data-profile-id="${esc(profile.id)}" role="listitem" title="${esc(profile.name)}">
            <span class="profile-thumb" aria-hidden="true">${dots.join('')}</span>
            <span class="profile-copy">
              <span class="profile-item-name">${esc(profile.name)}</span>
              <span class="profile-item-meta">3 × ${profile.rows === 2 ? 2 : 3} · ${count} tuş</span>
            </span>
            <span class="profile-item-dot" aria-hidden="true"></span>
          </button>
        `;
      }).join('');
    }
    const deleteBtn = $('#btnDeleteProfile');
    const duplicateBtn = $('#btnDuplicateProfile');
    const exportBtn = $('#btnExport');
    const saveBtn = $('#btnSaveProfile');
    const canDelete = state.profiles.length > 1;
    if (deleteBtn) deleteBtn.disabled = !canDelete;
    if (duplicateBtn) duplicateBtn.disabled = !state.profile;
    if (exportBtn) exportBtn.disabled = !state.profile;
    if (saveBtn) saveBtn.disabled = !state.profile;
  }

  function renderProfileHeader() {
    if (!state.profile) return;
    const input = $('#profileName');
    if (input && document.activeElement !== input) input.value = state.profile.name;
    if (input) input.title = 'Profil adını düzenlemek için tıklayın';
    const meta = $('#profileMeta');
    if (meta) {
      const rows = state.profile.rows === 2 ? 2 : 3;
      const iconCount = state.profile.keys.filter((k) => k.icon).length;
      meta.innerHTML = `
        <span>${icon('i-keyboard')} 3 × ${rows} düzen</span>
        <span>${icon('i-app')} ${state.profile.keys.length} tuş</span>
        <span>${icon('i-image')} ${iconCount} simge</span>
      `;
    }
    $$('.layout-switch button').forEach((button) => {
      button.classList.toggle('is-active', Number(button.dataset.rows) === state.profile.rows);
    });
  }

  function tileTitle(key, index) {
    const meta = ACTION_META[key.action && key.action.type] || ACTION_META.none;
    const label = key.label || `Tuş ${index + 1}`;
    return `${label} — ${meta.name}: ${actionSummary(key.action)}`;
  }

  function tileHtml(key, index) {
    const selected = index === state.selectedIndex;
    const type = key.action && ACTION_META[key.action.type] ? key.action.type : 'none';
    const meta = ACTION_META[type];
    const label = key.label || `Tuş ${index + 1}`;
    const art = key.icon
      ? `<span class="key-art"><img src="${esc(key.icon)}" alt="" draggable="false"></span>`
      : `<span class="key-art is-empty">${icon('i-image')}</span>`;
    return `
      <button type="button" class="deck-key${selected ? ' is-selected' : ''}" data-key-index="${index}" role="listitem" aria-pressed="${selected}" title="${esc(tileTitle(key, index))}">
        ${art}
        <span class="key-label">${esc(label)}</span>
        <span class="key-type${type === 'none' ? ' is-none' : ''}" aria-hidden="true">${icon(meta.icon)}</span>
      </button>
    `;
  }

  function renderDeck() {
    const grid = $('#deckGrid');
    if (!grid || !state.profile) return;
    grid.dataset.rows = String(state.profile.rows);
    grid.innerHTML = state.profile.keys.map((key, index) => tileHtml(key, index)).join('');
  }

  function updateTile(index) {
    const tile = $(`.deck-key[data-key-index="${index}"]`);
    const key = state.profile ? state.profile.keys[index] : null;
    if (!tile || !key) return;
    const label = tile.querySelector('.key-label');
    if (label) label.textContent = key.label || `Tuş ${index + 1}`;
    tile.title = tileTitle(key, index);
  }

  function renderInspector(options = {}) {
    const preserveScroll = Boolean(options.preserveScroll);
    stopCapture();
    const inspector = $('#inspector');
    if (!inspector) return;
    const scrollTop = inspector.scrollTop;
    const key = currentKey();
    if (!key) {
      inspector.innerHTML = `
        <div class="inspector-empty">
          <span class="empty-icon">${icon('i-keyboard')}</span>
          <h2>Bir tuş seçin</h2>
          <p>Önizlemedeki tuşlardan birine tıklayarak etiketini, simgesini ve eylemini düzenleyin.</p>
        </div>
      `;
      inspector.scrollTop = 0;
      return;
    }
    const action = key.action && ACTION_META[key.action.type] ? key.action : { type: 'none' };
    const type = action.type;
    const label = key.label || '';
    const tabs = Object.entries(ACTION_META).map(([value, meta]) => `
      <button type="button" class="type-tab${type === value ? ' is-active' : ''}" data-action-type="${value}" role="tab" aria-selected="${type === value}" title="${meta.name}">
        ${icon(meta.icon)}
        <span>${meta.name}</span>
      </button>
    `).join('');
    const hidNotice = state.profile.hidMode && type === 'shortcut' ? `
      <div class="notice">
        ${icon('i-info')}
        <span>HID modu açık. Bu kısayol basit bir kombinasyonsa ESP32 tarafından USB klavye olarak gönderilir; PC aynı eylemi ikinci kez çalıştırmaz.</span>
      </div>
    ` : '';
    const preview = key.icon
      ? `<img src="${esc(key.icon)}" alt="Tuş simgesi önizlemesi" draggable="false">`
      : icon('i-image');

    inspector.innerHTML = `
      <div class="inspector-head">
        <div>
          <span class="eyebrow">SEÇİLİ TUŞ</span>
          <h2>Tuş ${state.selectedIndex + 1}</h2>
        </div>
        <span class="key-index-pill">#${state.selectedIndex}</span>
      </div>

      <div class="field-group">
        <label class="field-label" for="keyLabelInput"><span>Etiket</span><small id="labelCount">${label.length}/32</small></label>
        <input id="keyLabelInput" class="text-input" type="text" maxlength="32" autocomplete="off" spellcheck="false" placeholder="Tuş ${state.selectedIndex + 1}" value="${esc(label)}">
        <div class="field-hint">Türkçe karakterler cihaz ekranında ASCII karşılığıyla gösterilir (ı→i, ş→s, ğ→g, ü→u, ö→o, ç→c).</div>
      </div>

      <div class="field-group">
        <div class="field-label"><span>Simge</span><small>PNG / JPG · en fazla 64×64</small></div>
        <div class="icon-editor">
          <div class="icon-preview" id="iconPreview">${preview}</div>
          <div class="icon-actions">
            <div class="icon-actions-row">
              <button type="button" class="btn btn-ghost btn-sm" data-inspector-action="pick-icon">${icon('i-image')} Simge Yükle</button>
              <button type="button" class="btn btn-ghost btn-sm" data-inspector-action="remove-icon" ${key.icon ? '' : 'disabled'}>Kaldır</button>
            </div>
            <div class="icon-meta">Görsel 64 piksele küçültülür, PNG'ye çevrilir ve ESP32'ye base64 olarak gönderilir.</div>
          </div>
        </div>
      </div>

      <div class="inspector-divider"></div>

      <div class="field-label"><span>Eylem Türü</span></div>
      <div class="type-tabs" role="tablist" aria-label="Eylem türü">${tabs}</div>
      ${hidNotice}
      <div class="action-fields">${renderActionFields(action, type)}</div>

      <div class="inspector-actions">
        <button type="button" class="btn btn-ghost" data-inspector-action="test-action" ${type === 'none' ? 'disabled' : ''} title="Eylemi şimdi çalıştırır; klavye ve makro eylemleri ön plandaki pencereye gider.">${icon('i-play')} Test Et</button>
        <button type="button" class="btn btn-danger-ghost" data-inspector-action="clear-key">${icon('i-trash')} Tuşu Temizle</button>
      </div>
    `;
    inspector.scrollTop = preserveScroll ? scrollTop : 0;
    updateShortcutHint();
  }

  function renderActionFields(action, type) {
    if (type === 'shortcut') {
      return `
        <div class="field-group">
          <label class="field-label" for="shortcutInput"><span>Klavye Kısayolu</span><small>ör. ctrl+shift+o</small></label>
          <div class="input-row">
            <input id="shortcutInput" class="text-input mono" type="text" maxlength="128" autocomplete="off" spellcheck="false" placeholder="ctrl+shift+o" value="${esc(action.keys || '')}">
            <button type="button" class="btn btn-ghost btn-sm" id="btnCapture" data-inspector-action="capture">Dinle</button>
          </div>
          <div class="field-hint" id="shortcutHint">Henüz kısayol girilmedi.</div>
        </div>
      `;
    }
    if (type === 'launch') {
      return `
        <div class="field-group">
          <label class="field-label" for="launchPath"><span>Program Yolu</span><small>exe, lnk, cmd</small></label>
          <div class="input-row">
            <input id="launchPath" class="text-input" type="text" maxlength="1024" autocomplete="off" spellcheck="false" placeholder="C:\\Program Files\\Uygulama\\app.exe" value="${esc(action.path || '')}">
            <button type="button" class="btn btn-ghost btn-sm" data-inspector-action="browse-executable">Gözat</button>
          </div>
        </div>
        <div class="field-group">
          <label class="field-label" for="launchArgs"><span>Argümanlar</span><small>isteğe bağlı</small></label>
          <input id="launchArgs" class="text-input mono" type="text" maxlength="1024" autocomplete="off" spellcheck="false" placeholder="--fullscreen &quot;dosya adı.txt&quot;" value="${esc(action.args || '')}">
          <div class="field-hint">Ortam değişkenleri (%SystemRoot%) ve PATH üzerindeki komutlar desteklenir. Argümanlarda boşluk için çift tırnak kullanın.</div>
        </div>
      `;
    }
    if (type === 'url') {
      return `
        <div class="field-group">
          <label class="field-label" for="urlInput"><span>Web Adresi</span><small>http / https</small></label>
          <input id="urlInput" class="text-input" type="url" maxlength="2048" autocomplete="off" spellcheck="false" placeholder="https://www.example.com" value="${esc(action.url || '')}">
          <div class="field-hint" id="urlHint">Varsayılan tarayıcıda açılır.</div>
        </div>
      `;
    }
    if (type === 'macro') {
      const steps = Array.isArray(action.steps) ? action.steps : [];
      const rows = steps.map((step, index) => renderMacroStep(step, index, steps.length)).join('');
      const full = steps.length >= MAX_MACRO_STEPS;
      return `
        <div class="macro-head">
          <span class="field-label"><span>Makro Adımları</span></span>
          <span class="macro-count">${steps.length} / ${MAX_MACRO_STEPS}</span>
        </div>
        <div class="macro-steps" id="macroSteps">
          ${rows || '<div class="empty-action">Henüz adım yok. Kısayol, gecikme ve metin adımlarını sırayla ekleyin.</div>'}
        </div>
        <div class="macro-add-row">
          <button type="button" class="btn btn-ghost btn-sm" data-add-step="shortcut" ${full ? 'disabled' : ''} title="Klavye kısayolu adımı ekle">${icon('i-plus')} Kısayol</button>
          <button type="button" class="btn btn-ghost btn-sm" data-add-step="delay" ${full ? 'disabled' : ''} title="Bekleme adımı ekle">${icon('i-plus')} Gecikme</button>
          <button type="button" class="btn btn-ghost btn-sm" data-add-step="text" ${full ? 'disabled' : ''} title="Metin yazma adımı ekle">${icon('i-plus')} Metin</button>
        </div>
        <div class="field-hint">Adımlar yukarıdan aşağıya sırayla çalışır. Kısayollarda örnek biçim: ctrl+c, ctrl+v, alt+tab.</div>
      `;
    }
    return `
      <div class="empty-action">
        Bu tuşa henüz bir eylem atanmadı. Yukarıdan Kısayol, Program, Web veya Makro seçin. Boş tuşa cihazda basıldığında yalnızca olay PC'ye iletilir.
      </div>
    `;
  }

  function renderMacroStep(step, index, count) {
    const type = step.type === 'delay' || step.type === 'text' ? step.type : 'shortcut';
    let field = '';
    if (type === 'shortcut') {
      field = `<input class="macro-input mono" type="text" maxlength="128" autocomplete="off" spellcheck="false" data-macro-field="keys" data-step="${index}" placeholder="ctrl+c" aria-label="${index + 1}. adım kısayolu" value="${esc(step.keys || '')}">`;
    } else if (type === 'delay') {
      const ms = Number.isFinite(Number(step.ms)) ? clamp(Math.round(Number(step.ms)), 0, 60000) : 200;
      field = `<div class="input-suffix"><input class="macro-input" type="number" min="0" max="60000" step="10" data-macro-field="ms" data-step="${index}" placeholder="200" aria-label="${index + 1}. adım gecikmesi" value="${ms}"><span>ms</span></div>`;
    } else {
      field = `<input class="macro-input" type="text" maxlength="2000" autocomplete="off" spellcheck="false" data-macro-field="text" data-step="${index}" placeholder="Yazılacak metin" aria-label="${index + 1}. adım metni" value="${esc(step.text || '')}">`;
    }
    return `
      <div class="macro-step" data-step-container="${index}">
        <div class="macro-step-top">
          <span class="step-num">${index + 1}</span>
          <select class="macro-type" data-macro-type="${index}" aria-label="${index + 1}. adım türü">
            <option value="shortcut" ${type === 'shortcut' ? 'selected' : ''}>Kısayol</option>
            <option value="delay" ${type === 'delay' ? 'selected' : ''}>Gecikme</option>
            <option value="text" ${type === 'text' ? 'selected' : ''}>Metin</option>
          </select>
          <div class="step-tools">
            <button type="button" class="step-tool" data-step-op="up" data-step="${index}" title="Yukarı taşı" ${index === 0 ? 'disabled' : ''}>${icon('i-up')}</button>
            <button type="button" class="step-tool" data-step-op="down" data-step="${index}" title="Aşağı taşı" ${index === count - 1 ? 'disabled' : ''}>${icon('i-down')}</button>
            <button type="button" class="step-tool is-danger" data-step-op="remove" data-step="${index}" title="Adımı sil">${icon('i-x')}</button>
          </div>
        </div>
        ${field}
      </div>
    `;
  }

  function updateShortcutHint() {
    const input = $('#shortcutInput');
    const hint = $('#shortcutHint');
    if (!input || !hint) return;
    hint.classList.remove('is-ok', 'is-error', 'is-warn');
    if (state.capture === 'shortcut') {
      hint.classList.add('is-warn');
      hint.textContent = 'Klavyeden kısayolu basın. Durdurmak için tekrar "Durdur"a tıklayın.';
      return;
    }
    const value = input.value.trim();
    if (!value) {
      hint.textContent = 'Henüz kısayol girilmedi. Örnek: ctrl+shift+o, win+l, alt+f4.';
      return;
    }
    try {
      SC.parseShortcut(value);
      hint.classList.add('is-ok');
      hint.textContent = `Geçerli: ${SC.describeShortcut(value)}${state.profile && state.profile.hidMode ? ' · HID modunda ESP32 gönderir' : ''}`;
    } catch (err) {
      hint.classList.add('is-error');
      hint.textContent = err.message || 'Kısayol çözümlenemedi.';
    }
  }

  function updateUrlHint() {
    const input = $('#urlInput');
    const hint = $('#urlHint');
    if (!input || !hint) return;
    const value = input.value.trim();
    hint.classList.remove('is-ok', 'is-error', 'is-warn');
    if (!value) {
      hint.textContent = 'Varsayılan tarayıcıda açılır.';
      return;
    }
    try {
      const url = new URL(value);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        hint.classList.add('is-error');
        hint.textContent = 'Yalnızca http:// ve https:// adresleri kullanılabilir.';
      } else {
        hint.classList.add('is-ok');
        hint.textContent = `Geçerli adres: ${url.hostname}`;
      }
    } catch {
      hint.classList.add('is-error');
      hint.textContent = 'Geçerli bir adres girin (ör. https://www.google.com).';
    }
  }

  function renderDeviceSettings() {
    if (!state.ready) return;
    const profile = state.profile;
    if (profile) {
      const brightness = Number(profile.brightness) || 0;
      const slider = $('#brightnessSlider');
      if (slider && document.activeElement !== slider) slider.value = String(brightness);
      if (slider) slider.style.setProperty('--fill', `${brightness}%`);
      const valueEl = $('#brightnessValue');
      if (valueEl) valueEl.textContent = `${brightness}%`;
      const toggle = $('#hidModeToggle');
      if (toggle) toggle.checked = profile.hidMode === true;
      const hidLabel = $('#hidModeLabel');
      if (hidLabel) hidLabel.textContent = profile.hidMode ? 'HID ile gönder' : 'PC modu';
    }
    const hint = $('#hidHint');
    if (hint && profile) {
      hint.textContent = profile.hidMode
        ? 'HID modu: basit klavye kısayolları ESP32 tarafından USB HID klavye olarak gönderilir. Makro, program ve web eylemleri PC\'de çalışır. Bu mod için profili yeniden cihaza gönderin.'
        : 'PC modu: tüm eylemler bu bilgisayarda çalışır. HID modunu açarsanız basit kısayollar doğrudan ESP32 tarafından klavyeye gönderilir.';
    }
    const device = state.serial.device;
    const info = $('#deviceInfo');
    if (info) {
      info.classList.remove('is-warn');
      if (!state.serial.connected) {
        info.textContent = 'Bağlantı bekleniyor';
        info.title = '';
      } else if (device) {
        const parts = [];
        if (device.driver) parts.push(String(device.driver));
        if (device.width && device.height) parts.push(`${device.width}×${device.height}`);
        if (device.cols && device.rows) parts.push(`${device.cols}×${device.rows}`);
        if (device.firmware) parts.push(`FW ${device.firmware}`);
        info.textContent = parts.join(' · ') || 'Cihaz bilgisi alındı';
        const idInfo = state.displayId || device.display_id || null;
        let detail = info.textContent;
        if (idInfo && idInfo.detected && idInfo.detected !== 'bilinmiyor') {
          const matched = idInfo.matched === true;
          detail += ` · Sürücü ID: ${idInfo.detected} (${matched ? 'eşleşiyor' : 'uyuşmuyor'})`;
          if (!matched) info.classList.add('is-warn');
        }
        if (device.hid_available === false) {
          detail += ' · USB HID devre dışı (Hardware CDC)';
        }
        info.title = detail;
      } else {
        info.textContent = 'Cihaz bilgisi alınıyor…';
        info.title = '';
      }
    }
    updateCalibrationUi();
    updateStatusDevice();
  }

  function renderAll() {
    if (!state.profile) return;
    renderProfileList();
    renderProfileHeader();
    renderDeck();
    renderInspector();
    renderDeviceSettings();
    renderSyncProgress();
    updateWindowTitle();
  }

  // ------------------------------------------------------------------ logs

  function addLog(entry) {
    if (!entry) return;
    state.logs.push(entry);
    if (state.logs.length > 400) state.logs.shift();
    if (state.logOpen) renderLogs(true);
  }

  function renderLogs(scrollToBottom = false) {
    const list = $('#logList');
    if (!list) return;
    if (!state.logs.length) {
      list.innerHTML = '<div class="log-empty">Henüz olay yok. Seri trafik, tuş basımları ve eylem sonuçları burada görünür.</div>';
      return;
    }
    list.innerHTML = state.logs.map((log) => {
      const directionClass = log.direction === 'out' ? 'is-out' : log.direction === 'in' ? 'is-in' : '';
      const levelClass = log.level === 'error' ? 'is-error' : log.level === 'warn' ? 'is-warn' : '';
      const badge = log.direction === 'out' ? 'TX' : log.direction === 'in' ? 'RX' : (SOURCE_BADGES[log.source] || 'LOG');
      return `
        <div class="log-entry ${directionClass} ${levelClass}">
          <span class="log-time">${esc(formatClock(log.at, true))}</span>
          <span class="log-badge">${esc(badge)}</span>
          <span class="log-text">${esc(log.text)}</span>
        </div>
      `;
    }).join('');
    if (scrollToBottom) list.scrollTop = list.scrollHeight;
  }

  function setLogOpen(open) {
    state.logOpen = open;
    const drawer = $('#logDrawer');
    const button = $('#btnLogs');
    if (drawer) drawer.classList.toggle('hidden', !open);
    if (button) button.classList.toggle('is-active', open);
    if (open) {
      renderLogs(true);
      setTimeout(() => {
        const list = $('#logList');
        if (list) list.scrollTop = list.scrollHeight;
      }, 20);
    }
  }

  // ------------------------------------------------------------------ shortcut capture

  function tokenFromCode(code) {
    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code.toLowerCase();
    if (/^Numpad[0-9]$/.test(code)) return code.toLowerCase();
    return CODE_TOKENS[code] || null;
  }

  function onCaptureKeyDown(event) {
    if (state.capture !== 'shortcut') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;

    const modifierKeys = ['Control', 'Shift', 'Alt', 'Meta'];
    if (modifierKeys.includes(event.key)) {
      const hint = $('#shortcutHint');
      if (hint) {
        hint.classList.remove('is-ok', 'is-error');
        hint.classList.add('is-warn');
        hint.textContent = 'Bir tuş daha basın… (yalnızca değiştirici tuşlar yakalanmaz)';
      }
      return;
    }

    if (event.code === 'Escape' && !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey) {
      stopCapture();
      setStatus('Kısayol yakalama iptal edildi.');
      return;
    }

    const token = tokenFromCode(event.code);
    const hint = $('#shortcutHint');
    if (!token) {
      if (hint) {
        hint.classList.remove('is-ok');
        hint.classList.add('is-error');
        hint.textContent = 'Bu tuş yakalanamadı. Kısayolu elle yazabilir veya farklı bir tuş deneyebilirsiniz.';
      }
      return;
    }
    const modifiers = [];
    if (event.ctrlKey) modifiers.push('ctrl');
    if (event.shiftKey) modifiers.push('shift');
    if (event.altKey) modifiers.push('alt');
    if (event.metaKey) modifiers.push('win');
    const combo = [...modifiers, token].join('+');
    try {
      SC.parseShortcut(combo);
    } catch (err) {
      if (hint) {
        hint.classList.remove('is-ok');
        hint.classList.add('is-error');
        hint.textContent = err.message;
      }
      return;
    }
    const key = currentKey();
    const input = $('#shortcutInput');
    if (!key || !input || !key.action || key.action.type !== 'shortcut') {
      stopCapture();
      return;
    }
    key.action.keys = combo;
    input.value = combo;
    markEdited();
    stopCapture();
    updateShortcutHint();
    updateTile(state.selectedIndex);
    setStatus(`Kısayol yakalandı: ${SC.describeShortcut(combo)}`, 'ok');
  }

  function startCapture() {
    const key = currentKey();
    if (!key || !key.action || key.action.type !== 'shortcut') return;
    if (state.capture === 'shortcut') return;
    state.capture = 'shortcut';
    document.addEventListener('keydown', onCaptureKeyDown, true);
    const button = $('#btnCapture');
    if (button) {
      button.textContent = 'Durdur';
      button.classList.remove('btn-ghost');
      button.classList.add('btn-primary');
    }
    updateShortcutHint();
  }

  function stopCapture() {
    if (!state.capture) return;
    state.capture = null;
    document.removeEventListener('keydown', onCaptureKeyDown, true);
    const button = $('#btnCapture');
    if (button) {
      button.textContent = 'Dinle';
      button.classList.add('btn-ghost');
      button.classList.remove('btn-primary');
    }
    updateShortcutHint();
  }

  // ------------------------------------------------------------------ profile operations

  async function selectProfile(id) {
    if (!state.profile || state.profile.id === id) return;
    stopCapture();
    await flushSave();
    try {
      const result = await api.profiles.setActive(id);
      state.profile = result.profile;
      state.profiles = result.profiles;
      state.selectedIndex = 0;
      state.revision += 1;
      state.needsSync = true;
      state.lastPressIndex = null;
      resetLastPressText();
      renderAll();
      updateSyncUi();
      if (state.serial.connected) {
        state.pendingSync = true;
        ensureAutoSync();
      }
      setStatus(`Profil yüklendi: ${state.profile.name}`);
    } catch (err) {
      showToast(`Profil yüklenemedi: ${cleanError(err)}`, 'error');
    }
  }

  async function createProfile() {
    const name = await promptDialog({
      title: 'Yeni Profil',
      message: 'Yeni profil için bir ad girin. Tuş düzenini 3 × 2 veya 3 × 3 olarak sonradan değiştirebilirsiniz.',
      placeholder: 'Yeni Profil',
      confirmLabel: 'Oluştur',
    });
    if (!name) return;
    stopCapture();
    await flushSave();
    try {
      const result = await api.profiles.create({ name, rows: 3 });
      state.profile = result.profile;
      state.profiles = result.profiles;
      state.selectedIndex = 0;
      state.revision += 1;
      state.needsSync = true;
      state.lastPressIndex = null;
      resetLastPressText();
      renderAll();
      updateSyncUi();
      showToast(`"${state.profile.name}" profili oluşturuldu.`, 'success');
      setStatus(`Yeni profil: ${state.profile.name}`);
      if (state.serial.connected) {
        state.pendingSync = true;
        ensureAutoSync();
      }
    } catch (err) {
      showToast(`Profil oluşturulamadı: ${cleanError(err)}`, 'error');
    }
  }

  async function duplicateProfile() {
    if (!state.profile) return;
    stopCapture();
    await flushSave();
    try {
      const result = await api.profiles.duplicate(state.profile.id);
      state.profile = result.profile;
      state.profiles = result.profiles;
      state.selectedIndex = 0;
      state.revision += 1;
      state.needsSync = true;
      renderAll();
      updateSyncUi();
      showToast(`Kopya oluşturuldu: ${state.profile.name}`, 'success');
      if (state.serial.connected) {
        state.pendingSync = true;
        ensureAutoSync();
      }
    } catch (err) {
      showToast(`Profil kopyalanamadı: ${cleanError(err)}`, 'error');
    }
  }

  async function deleteProfile() {
    if (!state.profile) return;
    if (state.profiles.length <= 1) {
      showToast('Son profil silinemez. Önce yeni bir profil oluşturun.', 'warn');
      return;
    }
    const name = state.profile.name;
    const ok = await confirmDialog({
      title: 'Profil silinsin mi?',
      message: `"${name}" profili ve içindeki tüm simgeler kalıcı olarak silinecek. Bu işlem geri alınamaz.`,
      confirmLabel: 'Profili Sil',
      danger: true,
    });
    if (!ok) return;
    stopCapture();
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    try {
      const result = await api.profiles.delete(state.profile.id);
      state.profile = result.profile;
      state.profiles = result.profiles;
      state.selectedIndex = 0;
      state.revision += 1;
      state.needsSync = true;
      state.lastPressIndex = null;
      resetLastPressText();
      renderAll();
      updateSyncUi();
      showToast(`"${name}" profili silindi.`, 'info');
      if (state.serial.connected) {
        state.pendingSync = true;
        ensureAutoSync();
      }
    } catch (err) {
      showToast(`Profil silinemedi: ${cleanError(err)}`, 'error');
    }
  }

  async function importProfile() {
    stopCapture();
    await flushSave();
    try {
      const result = await api.profiles.import();
      if (!result || result.canceled) return;
      state.profile = result.profile;
      state.profiles = result.profiles;
      state.selectedIndex = 0;
      state.revision += 1;
      state.needsSync = true;
      state.lastPressIndex = null;
      resetLastPressText();
      renderAll();
      updateSyncUi();
      showToast(`Profil içe aktarıldı: ${state.profile.name}`, 'success');
      if (state.serial.connected) {
        state.pendingSync = true;
        ensureAutoSync();
      }
    } catch (err) {
      showToast(`İçe aktarılamadı: ${cleanError(err)}`, 'error');
    }
  }

  async function saveProfileExplicit() {
    if (!state.profile) return;
    stopCapture();
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    await saveChain;
    try {
      const saved = await api.profiles.save(deepClone(state.profile));
      updateStoredProfile(saved);
      showToast('Profil kaydedildi.', 'success');
      setStatus(`Profil kaydedildi: ${saved.name}`, 'ok');
    } catch (err) {
      showToast(`Profil kaydedilemedi: ${cleanError(err)}`, 'error');
      setStatus(`Profil kaydedilemedi: ${cleanError(err)}`, 'error');
    }
  }

  async function exportProfile() {
    if (!state.profile) return;
    await flushSave();
    try {
      const result = await api.profiles.export(state.profile.id);
      if (result && !result.canceled) {
        showToast('Profil JSON dosyasına aktarıldı.', 'success');
        setStatus(`Dışa aktarıldı: ${result.filePath}`);
      }
    } catch (err) {
      showToast(`Dışa aktarılamadı: ${cleanError(err)}`, 'error');
    }
  }

  function resetLastPressText() {
    const node = $('#lastPressText');
    if (!node) return;
    node.textContent = 'Cihazdan tuş beklentisi yok';
    node.classList.remove('is-fresh');
    if (pressTextTimer) {
      clearTimeout(pressTextTimer);
      pressTextTimer = null;
    }
  }

  async function handleLayoutChange(rows) {
    if (!state.profile) return;
    const targetRows = rows === 2 ? 2 : 3;
    if (state.profile.rows === targetRows) return;
    if (targetRows < state.profile.rows) {
      const ok = await confirmDialog({
        title: 'Düzen küçültülsün mü?',
        message: '3 × 2 düzenine geçince 7, 8 ve 9. tuşlardaki etiket, simge ve eylemler silinecek. Devam edilsin mi?',
        confirmLabel: '3 × 2 Yap',
        danger: true,
      });
      if (!ok) return;
    }
    stopCapture();
    const count = targetRows * 3;
    const nextKeys = [];
    for (let i = 0; i < count; i += 1) nextKeys.push(state.profile.keys[i] ? state.profile.keys[i] : blankKey());
    state.profile.keys = nextKeys;
    state.profile.rows = targetRows;
    state.selectedIndex = clamp(state.selectedIndex, 0, count - 1);
    state.lastPressIndex = null;
    resetLastPressText();
    markEdited();
    renderAll();
    setStatus(`Tuş düzeni 3 × ${targetRows} olarak ayarlandı. Cihaza göndermeyi unutmayın.`, 'warn');
  }

  // ------------------------------------------------------------------ inspector actions

  function selectKey(index) {
    if (!state.profile || index < 0 || index >= state.profile.keys.length) return;
    if (state.selectedIndex === index) return;
    stopCapture();
    state.selectedIndex = index;
    renderDeck();
    renderInspector();
  }

  async function pickIcon() {
    const key = currentKey();
    if (!key) return;
    try {
      const result = await api.icons.pick();
      if (!result || result.canceled) return;
      key.icon = result.dataUrl;
      markEdited();
      renderProfileHeader();
      renderDeck();
      renderInspector({ preserveScroll: true });
      setStatus(`Simge yüklendi: ${result.fileName || 'görsel'}`);
    } catch (err) {
      showToast(`Simge yüklenemedi: ${cleanError(err)}`, 'error');
    }
  }

  function removeIcon() {
    const key = currentKey();
    if (!key || !key.icon) return;
    key.icon = '';
    markEdited();
    renderProfileHeader();
    renderDeck();
    renderInspector({ preserveScroll: true });
    setStatus('Simge kaldırıldı.');
  }

  function setActionType(type) {
    const key = currentKey();
    if (!key || !ACTION_META[type]) return;
    if (key.action && key.action.type === type) return;
    stopCapture();
    key.action = ACTION_META[type].make();
    markEdited();
    renderDeck();
    renderInspector({ preserveScroll: true });
    if (type === 'shortcut') setTimeout(() => $('#shortcutInput')?.focus(), 30);
    if (type === 'url') setTimeout(() => $('#urlInput')?.focus(), 30);
    if (type === 'launch') setTimeout(() => $('#launchPath')?.focus(), 30);
  }

  async function testCurrentAction() {
    const key = currentKey();
    if (!key || !key.action || key.action.type === 'none') return;
    const type = key.action.type;
    try {
      await api.actions.test(deepClone(key.action));
      const label = key.label || `Tuş ${state.selectedIndex + 1}`;
      showToast(`Test başarılı: ${label} (${ACTION_META[type].name})`, 'success');
      setStatus(`Eylem çalıştırıldı: ${label}`);
    } catch (err) {
      showToast(`Test başarısız: ${cleanError(err)}`, 'error');
      setStatus(`Eylem hatası: ${cleanError(err)}`, 'error');
    }
  }

  function clearCurrentKey() {
    const key = currentKey();
    if (!key) return;
    stopCapture();
    key.label = '';
    key.icon = '';
    key.action = { type: 'none' };
    markEdited();
    renderProfileHeader();
    renderDeck();
    renderInspector();
    setStatus(`Tuş ${state.selectedIndex + 1} temizlendi.`);
  }

  async function startCalibration() {
    if (!state.serial.connected) {
      showToast('Dokunmatik kalibrasyonu için önce cihaza bağlanın.', 'warn');
      return;
    }
    if (state.syncing) {
      showToast('Senkronizasyon sürerken kalibrasyon başlatılamaz.', 'warn');
      return;
    }
    if (state.calibrating) return;
    try {
      await api.serial.calibrateTouch();
      state.calibrating = true;
      stopCapture();
      updateCalibrationUi();
      updateSyncUi();
      setStatus('Kalibrasyon: cihaz ekranındaki 4 hedefe sırayla dokunun.', 'busy');
      if (calibrateWatchdog) clearTimeout(calibrateWatchdog);
      calibrateWatchdog = setTimeout(() => {
        calibrateWatchdog = null;
        if (state.calibrating) {
          state.calibrating = false;
          updateCalibrationUi();
          updateSyncUi();
          setStatus('Kalibrasyon yanıtı gelmedi. Cihaz ekranını kontrol edin.', 'error');
        }
      }, 120000);
    } catch (err) {
      showToast(`Kalibrasyon başlatılamadı: ${cleanError(err)}`, 'error');
    }
  }

  function handleTouchCal(info) {
    state.calibrating = false;
    if (calibrateWatchdog) {
      clearTimeout(calibrateWatchdog);
      calibrateWatchdog = null;
    }
    updateCalibrationUi();
    updateSyncUi();
    showToast('Dokunmatik kalibrasyonu kaydedildi.', 'success');
    setStatus('Dokunmatik kalibrasyonu tamamlandı ve LittleFS\'e kaydedildi.', 'ok');
    // Kalibrasyon sirasinda parlaklik degistiyse son degeri simdi uygula.
    queueLiveBrightness();
  }

  // ------------------------------------------------------------------ key events

  function flashKeyTile(index) {
    const grid = $('#deckGrid');
    if (!grid) return;
    const tile = grid.querySelector(`.deck-key[data-key-index="${index}"]`);
    if (!tile) return;
    $$('.deck-key.is-pressed', grid).forEach((node) => node.classList.remove('is-pressed'));
    tile.classList.add('is-pressed');
    if (pressTimer) clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      pressTimer = null;
      grid.querySelector(`.deck-key[data-key-index="${index}"]`)?.classList.remove('is-pressed');
    }, 280);
  }

  function handleKeyPress(event) {
    const index = Number(event.index);
    if (!Number.isInteger(index) || !state.profile) return;
    const key = state.profile.keys[index];
    if (!key) return;
    state.lastPressIndex = index;
    flashKeyTile(index);
    const label = key.label || `Tuş ${index + 1}`;
    const type = key.action && ACTION_META[key.action.type] ? key.action.type : 'none';
    const last = $('#lastPressText');
    if (last) {
      last.textContent = `Tuş ${index + 1} · ${label} · ${ACTION_META[type].name}${event.hid ? ' · HID' : ''}`;
      last.classList.add('is-fresh');
    }
    if (pressTextTimer) clearTimeout(pressTextTimer);
    pressTextTimer = setTimeout(() => {
      pressTextTimer = null;
      state.lastPressIndex = null;
      const grid = $('#deckGrid');
      if (grid) $$('.deck-key.is-pressed', grid).forEach((node) => node.classList.remove('is-pressed'));
    }, 320);
  }

  function handleActionResult(result) {
    if (!result) return;
    const labelNode = state.profile && state.profile.keys[result.index]
      ? (state.profile.keys[result.index].label || `Tuş ${Number(result.index) + 1}`)
      : `Tuş ${Number(result.index) + 1}`;
    if (result.ok) {
      if (result.skipped && result.via === 'hid') {
        setStatus(`HID: ${labelNode} kısayolu ESP32 tarafından gönderildi.`, 'ok');
      } else {
        setStatus(`Eylem çalıştırıldı: ${labelNode} (${(ACTION_META[result.type] || ACTION_META.none).name})`, 'ok');
      }
    } else {
      const message = result.message || 'Eylem çalıştırılamadı.';
      setStatus(`Eylem hatası (${labelNode}): ${message}`, 'error');
      showToast(`Eylem hatası: ${message}`, 'error');
    }
  }

  // ------------------------------------------------------------------ static events

  function bindStaticEvents() {
    $('#btnNewProfile').addEventListener('click', createProfile);
    $('#btnSaveProfile').addEventListener('click', saveProfileExplicit);
    $('#btnDuplicateProfile').addEventListener('click', duplicateProfile);
    $('#btnDeleteProfile').addEventListener('click', deleteProfile);
    $('#btnImport').addEventListener('click', importProfile);
    $('#btnExport').addEventListener('click', exportProfile);
    $('#btnRefreshPorts').addEventListener('click', refreshPortsAndReport);
    $('#btnConnect').addEventListener('click', handleConnectClick);
    $('#btnSync').addEventListener('click', () => syncToDevice({ auto: false }));
    $('#btnLogs').addEventListener('click', () => setLogOpen(!state.logOpen));
    $('#btnCloseLogs').addEventListener('click', () => setLogOpen(false));
    $('#btnClearLogs').addEventListener('click', () => {
      state.logs = [];
      renderLogs();
    });
    $('#btnCalibrate').addEventListener('click', startCalibration);

    $('#portSelect').addEventListener('change', (event) => {
      state.selectedPort = event.target.value;
      persistSelectedPort();
      updateConnectionUi();
    });

    $('#profileList').addEventListener('click', (event) => {
      const item = event.target.closest('[data-profile-id]');
      if (!item) return;
      selectProfile(item.dataset.profileId);
    });

    $('#profileName').addEventListener('input', (event) => {
      if (!state.profile) return;
      state.profile.name = event.target.value;
      scheduleSave();
      updateWindowTitle();
    });
    $('#profileName').addEventListener('change', (event) => {
      if (!state.profile) return;
      const next = event.target.value.trim() || 'Profil';
      event.target.value = next;
      state.profile.name = next;
      scheduleSave();
      renderProfileList();
      updateWindowTitle();
    });
    $('#profileName').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') event.target.blur();
    });

    $$('.layout-switch button').forEach((button) => {
      button.addEventListener('click', () => handleLayoutChange(Number(button.dataset.rows)));
    });

    $('#deckGrid').addEventListener('click', (event) => {
      const tile = event.target.closest('[data-key-index]');
      if (!tile) return;
      selectKey(Number(tile.dataset.keyIndex));
    });

    $('#brightnessSlider').addEventListener('input', (event) => {
      if (!state.profile) return;
      const value = clamp(Number(event.target.value) || 0, 0, 100);
      state.profile.brightness = value;
      event.target.style.setProperty('--fill', `${value}%`);
      const label = $('#brightnessValue');
      if (label) label.textContent = `${value}%`;
      scheduleSave();
    });
    $('#brightnessSlider').addEventListener('change', () => {
      queueLiveBrightness();
    });

    $('#hidModeToggle').addEventListener('change', (event) => {
      if (!state.profile) return;
      state.profile.hidMode = event.target.checked;
      const hidLabel = $('#hidModeLabel');
      if (hidLabel) hidLabel.textContent = state.profile.hidMode ? 'HID ile gönder' : 'PC modu';
      markEdited();
      renderDeviceSettings();
      renderInspector({ preserveScroll: true });
      setStatus(
        state.profile.hidMode
          ? 'HID modu açıldı. Etkinleştirmek için profili cihaza gönderin.'
          : 'HID modu kapatıldı. Etkinleştirmek için profili cihaza gönderin.',
        'warn',
      );
    });

    $('#inspector').addEventListener('click', handleInspectorClick);
    $('#inspector').addEventListener('input', handleInspectorInput);
    $('#inspector').addEventListener('change', handleInspectorChange);

    $('#modalCancel').addEventListener('click', () => closeModal(false));
    $('#modalConfirm').addEventListener('click', submitModal);
    $('#modal').addEventListener('mousedown', (event) => {
      if (event.target === $('#modal')) closeModal(false);
    });
    document.addEventListener('keydown', (event) => {
      if (!state.modal) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeModal(false);
      } else if (event.key === 'Enter' && event.target !== $('#modalCancel')) {
        if (event.target === $('#modalInput') || event.target === $('#modalConfirm') || event.target === document.body) {
          event.preventDefault();
          submitModal();
        }
      }
    });
  }

  function handleInspectorClick(event) {
    const tab = event.target.closest('[data-action-type]');
    if (tab) {
      setActionType(tab.dataset.actionType);
      return;
    }
    const addStep = event.target.closest('[data-add-step]');
    if (addStep) {
      addMacroStep(addStep.dataset.addStep);
      return;
    }
    const stepOp = event.target.closest('[data-step-op]');
    if (stepOp) {
      handleMacroStepOperation(stepOp.dataset.stepOp, Number(stepOp.dataset.step));
      return;
    }
    const actionButton = event.target.closest('[data-inspector-action]');
    if (actionButton) {
      handleInspectorAction(actionButton.dataset.inspectorAction);
    }
  }

  function handleInspectorAction(name) {
    if (name === 'pick-icon') pickIcon();
    else if (name === 'remove-icon') removeIcon();
    else if (name === 'capture') {
      if (state.capture === 'shortcut') stopCapture();
      else startCapture();
    } else if (name === 'browse-executable') browseExecutable();
    else if (name === 'test-action') testCurrentAction();
    else if (name === 'clear-key') clearCurrentKey();
  }

  function handleInspectorInput(event) {
    const target = event.target;
    const key = currentKey();
    if (!key) return;
    if (target.id === 'keyLabelInput') {
      key.label = target.value.slice(0, 32);
      const count = $('#labelCount');
      if (count) count.textContent = `${key.label.length}/32`;
      updateTile(state.selectedIndex);
      markEdited();
      return;
    }
    if (target.id === 'shortcutInput') {
      if (!key.action || key.action.type !== 'shortcut') return;
      key.action.keys = target.value.slice(0, 128);
      updateShortcutHint();
      markEdited();
      return;
    }
    if (target.id === 'launchPath') {
      if (key.action && key.action.type === 'launch') {
        key.action.path = target.value.slice(0, 1024);
        markEdited();
      }
      return;
    }
    if (target.id === 'launchArgs') {
      if (key.action && key.action.type === 'launch') {
        key.action.args = target.value.slice(0, 1024);
        markEdited();
      }
      return;
    }
    if (target.id === 'urlInput') {
      if (key.action && key.action.type === 'url') {
        key.action.url = target.value.slice(0, 2048);
        updateUrlHint();
        markEdited();
      }
      return;
    }
    if (target.dataset && target.dataset.macroField) {
      if (!key.action || key.action.type !== 'macro') return;
      const index = Number(target.dataset.step);
      const step = key.action.steps[index];
      if (!step) return;
      const field = target.dataset.macroField;
      if (field === 'ms') {
        const number = Number(target.value);
        step.ms = Number.isFinite(number) ? clamp(Math.round(number), 0, 60000) : 0;
      } else if (field === 'keys') {
        step.keys = target.value.slice(0, 128);
      } else if (field === 'text') {
        step.text = target.value.slice(0, 2000);
      }
      markEdited();
    }
  }

  function handleInspectorChange(event) {
    const target = event.target;
    if (target.id === 'urlInput') {
      updateUrlHint();
      return;
    }
    if (target.dataset && target.dataset.macroType !== undefined) {
      const key = currentKey();
      if (!key || !key.action || key.action.type !== 'macro') return;
      const index = Number(target.dataset.macroType);
      const type = target.value;
      if (!['shortcut', 'delay', 'text'].includes(type)) return;
      key.action.steps[index] = type === 'shortcut'
        ? { type: 'shortcut', keys: '' }
        : type === 'delay'
          ? { type: 'delay', ms: 200 }
          : { type: 'text', text: '' };
      markEdited();
      renderInspector({ preserveScroll: true });
      renderDeck();
      return;
    }
    if (target.dataset && target.dataset.macroField === 'ms') {
      const key = currentKey();
      if (!key || !key.action || key.action.type !== 'macro') return;
      const step = key.action.steps[Number(target.dataset.step)];
      if (step) {
        const number = Number(target.value);
        step.ms = Number.isFinite(number) ? clamp(Math.round(number), 0, 60000) : 200;
        target.value = String(step.ms);
        markEdited();
      }
    }
  }

  function addMacroStep(type) {
    const key = currentKey();
    if (!key || !key.action || key.action.type !== 'macro') return;
    if (!Array.isArray(key.action.steps)) key.action.steps = [];
    if (key.action.steps.length >= MAX_MACRO_STEPS) {
      showToast(`Makro en fazla ${MAX_MACRO_STEPS} adım içerebilir.`, 'warn');
      return;
    }
    if (type === 'delay') key.action.steps.push({ type: 'delay', ms: 200 });
    else if (type === 'text') key.action.steps.push({ type: 'text', text: '' });
    else key.action.steps.push({ type: 'shortcut', keys: '' });
    markEdited();
    renderInspector({ preserveScroll: true });
    renderDeck();
    $$('.macro-step').at(-1)?.scrollIntoView({ block: 'nearest' });
  }

  function handleMacroStepOperation(op, index) {
    const key = currentKey();
    if (!key || !key.action || key.action.type !== 'macro') return;
    const steps = key.action.steps;
    if (!Array.isArray(steps) || index < 0 || index >= steps.length) return;
    if (op === 'remove') {
      steps.splice(index, 1);
    } else if (op === 'up' && index > 0) {
      [steps[index - 1], steps[index]] = [steps[index], steps[index - 1]];
    } else if (op === 'down' && index < steps.length - 1) {
      [steps[index + 1], steps[index]] = [steps[index], steps[index + 1]];
    } else {
      return;
    }
    markEdited();
    renderInspector({ preserveScroll: true });
    renderDeck();
  }

  async function browseExecutable() {
    const key = currentKey();
    if (!key || !key.action || key.action.type !== 'launch') return;
    try {
      const filePath = await api.pickExecutable();
      if (!filePath) return;
      key.action.path = filePath;
      const input = $('#launchPath');
      if (input) input.value = filePath;
      markEdited();
    } catch (err) {
      showToast(`Dosya seçilemedi: ${cleanError(err)}`, 'error');
    }
  }

  // ------------------------------------------------------------------ main-process events

  function registerSubscriptions() {
    api.onSerialStatus((status) => applySerialStatus(status));
    api.onSerialDevice((info) => applyDeviceInfo(info));
    api.onKeyPress((event) => handleKeyPress(event));
    api.onSyncProgress((progress) => {
      if (!progress) return;
      state.syncProgress = progress;
      renderSyncProgress();
    });
    api.onActionResult((result) => handleActionResult(result));
    api.onAppLog((entry) => addLog(entry));
    api.onTouchCal((info) => handleTouchCal(info));
    api.onCalibrationStarted(() => {
      if (!state.serial.connected) return;
      state.calibrating = true;
      updateCalibrationUi();
      updateSyncUi();
      setStatus('Kalibrasyon: cihaz ekranındaki 4 hedefe sırayla dokunun.', 'busy');
    });
    api.onDisplayId((info) => {
      if (!info) return;
      state.displayId = info;
      renderDeviceSettings();
    });
    api.onCommand((command) => {
      if (command && command.name === 'sync') {
        flushSave().then(() => syncToDevice({ auto: true }));
      }
    });
  }

  // ------------------------------------------------------------------ init

  async function init() {
    if (!api) throw new Error('Electron köprüsü bulunamadı.');
    if (!SC) throw new Error('Kısayol modülü yüklenemedi.');
    bindStaticEvents();

    const boot = await api.bootstrap();
    state.profiles = boot.profiles || [];
    state.profile = boot.activeProfile || null;
    state.serial = {
      connected: false,
      connecting: false,
      path: null,
      baudRate: 115200,
      device: null,
      ...(boot.serial || {}),
    };
    state.selectedPort = localStorage.getItem('deckStudio.port') || state.serial.path || '';
    state.logs = Array.isArray(boot.logs) ? boot.logs.slice(-400) : [];
    state.appVersion = boot.appVersion || '';
    state.platform = boot.platform || '';
    state.selectedIndex = 0;
    state.ready = true;

    const versionEl = $('#statusVersion');
    if (versionEl) versionEl.textContent = `Deck Studio${state.appVersion ? ` v${state.appVersion}` : ''}`;

    await refreshPorts();
    renderAll();
    updateConnectionUi();
    updateSyncUi();
    renderDeviceSettings();
    setStatus(state.serial.connected ? 'Cihaz bağlı.' : 'Hazır. Bir cihaz seçip bağlanın.', state.serial.connected ? 'ok' : '');
    registerSubscriptions();

    if (state.serial.connected) {
      state.needsSync = true;
      updateSyncUi();
      ensureAutoSync();
    }
    if (state.logs.length) setLogOpen(false);
  }

  init().catch((err) => {
    const message = cleanError(err);
    setStatus(`Başlatma hatası: ${message}`, 'error');
    showToast(`Uygulama başlatılamadı: ${message}`, 'error', 8000);
    console.error(err);
  });
})();
