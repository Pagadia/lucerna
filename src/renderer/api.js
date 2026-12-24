/* Lucerna – Verbindung zur Programmlogik (Electron über preload, sonst Testserver per HTTP) */
(function () {
  const native = window.lucernaNative;

  async function call(name, ...args) {
    if (native) return native.invoke(name, ...args);
    const r = await fetch('/api/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    const j = await r.json();
    if (j.error) { const e = new Error(j.error); e.code = j.code; throw e; }
    return j.result;
  }
  async function binary(name, ...args) {
    if (native) {
      const r = await native.invoke(name, ...args);
      // IPC liefert Uint16Array direkt; zur Sicherheit auch Uint8Array/ArrayBuffer annehmen
      if (!(r.data instanceof Uint16Array)) {
        const u8 = r.data instanceof ArrayBuffer ? new Uint8Array(r.data) : new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength);
        const copy = u8.byteOffset % 2 === 0 ? u8 : u8.slice();
        r.data = new Uint16Array(copy.buffer, copy.byteOffset, copy.byteLength / 2);
      }
      return r;
    }
    const resp = await fetch('/bin/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    if (!resp.ok) { const j = await resp.json().catch(() => ({})); const e = new Error(j.error || 'Fehler'); e.code = j.code; throw e; }
    const info = JSON.parse(decodeURIComponent(resp.headers.get('X-Info')));
    info.data = new Uint16Array(await resp.arrayBuffer());
    return info;
  }

  const listeners = {};
  if (native) native.on((ch, data) => (listeners[ch] || []).forEach((f) => f(data)));
  else {
    try {
      const es = new EventSource('/events');
      es.onmessage = (e) => { const m = JSON.parse(e.data); (listeners[m.ch] || []).forEach((f) => f(m.data)); };
    } catch (_) {}
  }

  window.api = {
    isNative: !!native,
    on(ch, f) { (listeners[ch] = listeners[ch] || []).push(f); },
    status: () => call('status'),
    getSettings: () => call('getSettings'),
    saveSettings: (p) => call('saveSettings', p),
    getPresets: () => call('getPresets'),
    savePresets: (l) => call('savePresets', l),
    listFolder: (d) => call('listFolder', d),
    listDrives: () => call('listDrives'),
    readSidecar: (f) => call('readSidecar', f),
    writeSidecar: (f, d) => call('writeSidecar', f, d),
    saveEditedThumb: (f, b64) => call('saveEditedThumb', f, b64),
    clearCache: () => call('clearCache'),
    loadPreview: (f, lens) => binary('loadPreview', f, lens),
    loadRegion: (f, r, lens, maxLong, spots) => binary('loadRegion', f, r, lens, maxLong || 0, spots || []),
    getMetaBatch: (paths) => call('getMetaBatch', paths),
    aiStatus: () => call('aiStatus'),
    aiDownloadModel: () => call('aiDownloadModel'),
    layerImage: (f, m) => call('layerImage', f, m || 1600),
    pickImage: (title) => native ? native.invoke('pickImage', title) : Promise.resolve(window.prompt(title || 'Bildpfad eingeben:')),
    lensDbInfo: () => call('lensDbInfo'),
    lensDbUpdate: () => call('lensDbUpdate'),
    lensDbReset: () => call('lensDbReset'),
    aiSubject: (f, lens, box) => call('aiSubject', f, lens, box || null),
    aiSky: (f, lens, box) => call('aiSky', f, lens, box || null),
    lensSearch: (q, f) => call('lensSearch', q, f || null),
    negAnalyze: (f, lens, rect, type) => call('negAnalyze', f, lens, rect, type),
    negPickBase: (f, lens, u, v, rect, type) => call('negPickBase', f, lens, u, v, rect, type),
    moveFiles: (paths, sub) => call('moveFiles', paths, sub),
    restoreFiles: (list) => call('restoreFiles', list),
    findCards: () => call('findCards'),
    scanImport: (opt) => call('scanImport', opt),
    runImport: (items) => call('runImport', items),
    exportImages: (items, opt) => call('exportImages', items, opt),
    convertImages: (paths, opt) => call('convertImages', paths, opt),
    mergeImages: (paths, opt) => call('mergeImages', paths, opt),
    openHelp: (section) => call('openHelp', section),
    pickFolder: (title) => native ? native.invoke('pickFolder', title) : Promise.resolve(window.prompt(title || 'Ordnerpfad eingeben:')),
    pickFile: (title) => native ? native.invoke('pickFile', title) : Promise.resolve(window.prompt(title || 'Dateipfad eingeben:')),
    reveal: (p) => native ? native.invoke('reveal', p) : Promise.resolve(),
    openPath: (p) => native ? native.invoke('openPath', p) : Promise.resolve(),
    openLogs: () => native ? native.invoke('openLogs') : Promise.resolve(),
    restartApp: () => native ? native.invoke('restartApp') : Promise.resolve(),
    resetItems: () => native ? native.invoke('resetItems') : Promise.resolve({ verlauf: 'Zuletzt geöffnete Ordner', cache: 'Vorschau-Speicher und Zwischenspeicher', favoriten: 'Favoriten', vorgaben: 'Eigene Vorgaben (Entwicklung und Export)', einstellungen: 'Einstellungen (Export, Import, Ansicht, Fensterposition, Fotograf/Copyright)', ki: 'Heruntergeladenes KI-Modell', objektive: 'Aktualisierte Objektivprofile', protokoll: 'Protokoll und Absturzberichte' }),
    gpuState: () => native ? native.invoke('gpuState') : Promise.resolve({ off: false, setting: false }),
    logLine: (level, text) => native ? native.invoke('logLine', level, text).catch(() => {}) : Promise.resolve(),
    thumbUrl(path, ver, big) {
      const q = 'p=' + encodeURIComponent(path) + '&v=' + encodeURIComponent(ver || '') + (big ? '&big=1' : '');
      return native ? 'lucerna-thumb://t/?' + q : '/thumb?' + q;
    }
  };
})();
