'use strict';
/*
 * Lucerna – „Beim Beenden zurücksetzen“ (ab 1.9.3)
 * Löscht beim Beenden (und zur Sicherheit beim nächsten Start) die gewählten Spuren,
 * damit Lucerna wie beim ersten Start wirkt.
 * Die Bearbeitungen neben den Fotos (*.lucerna.json) werden NIE angefasst.
 * © Daniel Grüssing
 */
const fs = require('fs');
const path = require('path');

// Was es zum Auswählen gibt (Schlüssel → Beschriftung)
const ITEMS = {
  verlauf: 'Zuletzt geöffnete Ordner',
  cache: 'Vorschau-Speicher und Zwischenspeicher',
  favoriten: 'Favoriten',
  vorgaben: 'Eigene Vorgaben (Entwicklung und Export)',
  einstellungen: 'Einstellungen (Export, Import, Ansicht, Fensterposition, Fotograf/Copyright)',
  ki: 'Heruntergeladenes KI-Modell',
  objektive: 'Aktualisierte Objektivprofile',
  protokoll: 'Protokoll und Absturzberichte'
};
const DEFAULT_ITEMS = { verlauf: true, cache: true };
// Diese Einstellungen bleiben immer – sonst wäre z. B. LibRaw oder die Grafik-Abschaltung weg
const KEEP_ALWAYS = ['resetOnQuit', 'gpuOff', 'dcrawPath'];
// Zwischenspeicher von Chromium im Benutzerordner
const CHROMIUM_DIRS = ['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache',
  'Local Storage', 'Session Storage', 'blob_storage', 'Shared Dictionary', 'IndexedDB', 'WebStorage', 'Service Worker'];
const CHROMIUM_FILES = ['Network Persistent State', 'TransportSecurity', 'Trust Tokens', 'Trust Tokens-journal',
  'SharedStorage', 'SharedStorage-wal', 'Cookies', 'Cookies-journal', 'Preferences'];

function readSettings(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')); } catch (_) { return {}; }
}
function config(dir) {
  const r = readSettings(dir).resetOnQuit;
  if (!r || !r.on) return null;
  return Object.assign({}, r.items || DEFAULT_ITEMS);
}
const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 2 }); return true; } catch (_) { return false; } };

/**
 * Führt den Reset im Benutzerordner „dir“ aus.
 * opts.chromium=false: Chromium-Ordner auslassen (solange das Programm läuft, sind sie gesperrt;
 * die leert dann session.clearCache/clearStorageData).
 * Gibt die Liste der erledigten Punkte zurück.
 */
function run(dir, items, opts = {}) {
  if (!items) return [];
  const done = [];
  const sFile = path.join(dir, 'settings.json');
  let s = readSettings(dir);
  const touchSettings = items.verlauf || items.favoriten || items.vorgaben || items.einstellungen;
  if (touchSettings) {
    if (items.einstellungen) {
      const keep = {};
      for (const k of KEEP_ALWAYS) if (k in s) keep[k] = s[k];
      // Favoriten, Vorgaben und Verlauf nur löschen, wenn auch gewählt
      if (!items.favoriten && s.favorites) keep.favorites = s.favorites;
      if (!items.vorgaben && s.exportPresets) keep.exportPresets = s.exportPresets;
      if (!items.verlauf) { if (s.recent) keep.recent = s.recent; if (s.lastFolder) keep.lastFolder = s.lastFolder; }
      s = keep;
    } else {
      if (items.verlauf) { delete s.recent; delete s.lastFolder; }
      if (items.favoriten) delete s.favorites;
      if (items.vorgaben) delete s.exportPresets;
    }
    try { fs.writeFileSync(sFile, JSON.stringify(s, null, 2)); done.push('einstellungen'); } catch (_) {}
  }
  if (items.einstellungen) rm(path.join(dir, 'window-state.json')); // Fensterposition
  if (items.vorgaben) { rm(path.join(dir, 'presets.json')); done.push('vorgaben'); }
  if (items.cache) {
    rm(path.join(dir, 'cache')); rm(path.join(dir, 'meta-index.json'));
    if (opts.chromium !== false) {
      for (const d of CHROMIUM_DIRS) rm(path.join(dir, d));
      for (const f of CHROMIUM_FILES) rm(path.join(dir, f));
    }
    done.push('cache');
  }
  if (items.ki) { rm(path.join(dir, 'models')); done.push('ki'); }
  if (items.objektive) { rm(path.join(dir, 'lensfun.json')); done.push('objektive'); }
  if (items.protokoll) { rm(path.join(dir, 'logs')); rm(path.join(dir, 'Crashpad')); done.push('protokoll'); }
  return done;
}

module.exports = { ITEMS, DEFAULT_ITEMS, config, run };
