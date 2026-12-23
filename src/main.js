'use strict';
/*
 * Lucerna – schlanke Fotoentwicklung für RAW und JPEG
 * Electron-Hauptprozess
 * © Daniel Grüssing
 */
const { app, BrowserWindow, ipcMain, dialog, shell, protocol, Menu, utilityProcess, crashReporter } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const log = require('./src/backend/log');

// ------------------------------------------------------------ Zurücksetzen (ab 1.9.3)
// Ist „Beim Beenden zurücksetzen“ an, wird zur Sicherheit auch beim Start aufgeräumt –
// z. B. falls Lucerna zuletzt abgestürzt ist oder hart beendet wurde.
const reset = require('./src/backend/reset');
try { const r = reset.config(app.getPath('userData')); if (r) reset.run(app.getPath('userData'), r); } catch (_) {}

// ------------------------------------------------------------ Absturzschutz & Protokoll (ab 1.9.1)
// Muss vor „ready“ laufen: Protokoll, lokale Absturzberichte (werden nirgendwo hochgeladen)
// und auf Wunsch Start ohne Grafikbeschleunigung.
log.init(app.getPath('userData'));
try { crashReporter.start({ uploadToServer: false, compress: true }); } catch (_) {}
function readSettingsEarly() {
  try { return JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8')); } catch (_) { return {}; }
}
function writeSettingsEarly(patch) {
  const f = path.join(app.getPath('userData'), 'settings.json');
  const s = Object.assign(readSettingsEarly(), patch);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(s, null, 2));
}
const GPU_OFF = !!readSettingsEarly().gpuOff || app.commandLine.hasSwitch('disable-gpu');
if (readSettingsEarly().gpuOff) app.disableHardwareAcceleration();
log.info(`Start Lucerna ${app.getVersion()} · Electron ${process.versions.electron} · ${process.platform} ${os.release()} · ${os.cpus().length} Kerne · ${Math.round(os.totalmem() / 1073741824)} GB RAM` +
  (process.platform === 'linux' ? ` · ${process.env.XDG_SESSION_TYPE || '?'} · ${process.env.XDG_CURRENT_DESKTOP || '?'}` : '') +
  (GPU_OFF ? ' · Grafikbeschleunigung AUS' : ''));
process.on('uncaughtException', (err) => { log.error('Unerwarteter Fehler im Hauptprozess: ' + ((err && err.stack) || err)); });
process.on('unhandledRejection', (err) => { log.warn('Nicht abgefangener Fehler: ' + ((err && err.stack) || err)); });

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: 'lucerna-thumb', privileges: { standard: true, secure: true, supportFetchAPI: true } }
]);

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

let backend;
let win;
let thumbHost = null;
const SRC = path.join(__dirname, 'src');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json' };

// Einstellungen, Vorgaben und KI-Modell aus dem früheren Programmnamen „Lumen“ übernehmen (einmalig)
function migrateFromLumen() {
  try {
    const fs = require('fs');
    const nu = app.getPath('userData');
    const old = path.join(path.dirname(nu), 'Lumen');
    if (!fs.existsSync(old) || fs.existsSync(path.join(nu, 'settings.json'))) return;
    fs.mkdirSync(nu, { recursive: true });
    for (const f of ['settings.json', 'presets.json', 'meta-index.json']) {
      if (fs.existsSync(path.join(old, f))) fs.copyFileSync(path.join(old, f), path.join(nu, f));
    }
    if (fs.existsSync(path.join(old, 'models'))) fs.cpSync(path.join(old, 'models'), path.join(nu, 'models'), { recursive: true });
  } catch (_) {}
}

// ------------------------------------------------------------ Fensterposition merken (ab 1.9.4)
// Position, Größe, Monitor und „maximiert“ werden in window-state.json gespeichert.
// Ist der Monitor nicht mehr da, öffnet sich Lucerna auf dem Hauptbildschirm.
const winStateFile = () => path.join(app.getPath('userData'), 'window-state.json');
function loadWinState() {
  let st;
  try { st = JSON.parse(fs.readFileSync(winStateFile(), 'utf8')); } catch (_) { return null; }
  if (!st || !(st.width > 200) || !(st.height > 200)) return null;
  const { screen } = require('electron');
  // Liegt das Fenster noch zu einem guten Teil auf einem vorhandenen Monitor?
  const visible = screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    const w = Math.min(st.x + st.width, a.x + a.width) - Math.max(st.x, a.x);
    const h = Math.min(st.y + st.height, a.y + a.height) - Math.max(st.y, a.y);
    return w >= Math.min(300, st.width / 2) && h >= Math.min(200, st.height / 2) && st.y >= a.y - 10;
  });
  if (!visible || !Number.isFinite(st.x) || !Number.isFinite(st.y)) {
    // Monitor fehlt: Größe behalten (höchstens Hauptbildschirm), mittig auf dem Hauptbildschirm
    const a = screen.getPrimaryDisplay().workArea;
    const width = Math.min(st.width, a.width), height = Math.min(st.height, a.height);
    return { x: Math.round(a.x + (a.width - width) / 2), y: Math.round(a.y + (a.height - height) / 2), width, height, maximized: !!st.maximized };
  }
  return st;
}
let skipWinSave = false; // beim Zurücksetzen nichts mehr speichern
function trackWinState(w) {
  let t = null;
  const save = () => {
    clearTimeout(t); t = null;
    if (skipWinSave || w.isDestroyed() || w.isMinimized()) return;
    const b = w.getNormalBounds();
    const st = { x: b.x, y: b.y, width: b.width, height: b.height, maximized: w.isMaximized() || w.isFullScreen() };
    try { fs.writeFileSync(winStateFile(), JSON.stringify(st)); } catch (_) {}
  };
  const later = () => { clearTimeout(t); t = setTimeout(save, 600); };
  for (const ev of ['move', 'resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) w.on(ev, later);
  w.on('close', save);
}

function createWindow() {
  const ws = loadWinState();
  win = new BrowserWindow({
    width: ws ? ws.width : 1500, height: ws ? ws.height : 950, minWidth: 1100, minHeight: 680,
    ...(ws ? { x: ws.x, y: ws.y } : {}),
    backgroundColor: '#161616', title: 'Lucerna', show: false,
    icon: path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false
    }
  });
  // Erster Start: maximiert. Danach so, wie Lucerna zuletzt geschlossen wurde.
  win.once('ready-to-show', () => {
    if (!ws) win.maximize();
    else { if (Number.isFinite(ws.x)) win.setBounds({ x: ws.x, y: ws.y, width: ws.width, height: ws.height }); if (ws.maximized) win.maximize(); }
    win.show();
    trackWinState(win);
  });
  win.loadURL('app://lucerna/renderer/index.html');
  // F12 = Entwicklerwerkzeuge, Strg+R = neu laden
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12') { win.webContents.toggleDevTools(); e.preventDefault(); }
    if ((input.control || input.meta) && input.key.toLowerCase() === 'r' && !input.shift) { win.webContents.reload(); e.preventDefault(); }
  });
  // Links nie im Programmfenster öffnen
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://lucerna/')) e.preventDefault(); });
  // Stürzt die Oberfläche ab, wird sie neu geladen statt schwarz/weiß stehen zu bleiben
  win.webContents.on('render-process-gone', (e, details) => onRendererGone(win, details));
  win.webContents.on('unresponsive', () => log.warn('Oberfläche reagiert nicht'));
  win.webContents.on('responsive', () => log.info('Oberfläche reagiert wieder'));
}

let rendererCrashes = [];
function onRendererGone(w, details) {
  log.error(`Oberfläche abgestürzt: ${details.reason} (Code ${details.exitCode})`);
  if (details.reason === 'clean-exit' || !w || w.isDestroyed()) return;
  const now = Date.now();
  rendererCrashes = rendererCrashes.filter((t) => now - t < 120000).concat(now);
  if (rendererCrashes.length <= 2) { setTimeout(() => { if (!w.isDestroyed()) w.webContents.reload(); }, 400); return; }
  const r = dialog.showMessageBoxSync(w, {
    type: 'error', title: 'Lucerna', message: 'Die Anzeige von Lucerna ist mehrfach abgestürzt.',
    detail: (GPU_OFF ? '' : 'Häufige Ursache unter Linux sind Grafiktreiber oder DisplayLink-Dockingstationen. Ohne Grafikbeschleunigung läuft Lucerna meist stabil.\n\n') +
      'Das Protokoll liegt unter: ' + log.dir(),
    buttons: GPU_OFF ? ['Neu laden', 'Beenden'] : ['Ohne Grafikbeschleunigung neu starten', 'Neu laden', 'Beenden'], defaultId: 0, cancelId: GPU_OFF ? 1 : 2
  });
  const choice = GPU_OFF ? ['reload', 'quit'][r] : ['gpuoff', 'reload', 'quit'][r];
  if (choice === 'gpuoff') { writeSettingsEarly({ gpuOff: true }); log.info('Grafikbeschleunigung ausgeschaltet (nach Abstürzen)'); app.relaunch(); app.exit(0); }
  else if (choice === 'reload') { rendererCrashes = []; w.webContents.reload(); }
  else app.exit(0);
}

let gpuCrashes = 0, gpuAsked = false;
app.on('child-process-gone', (e, d) => {
  if (d.reason === 'clean-exit') return;
  log.error(`Teilprozess beendet: ${d.type}${d.name ? ' (' + d.name + ')' : ''} – ${d.reason}, Code ${d.exitCode}`);
  if (d.type !== 'GPU' || GPU_OFF || gpuAsked) return;
  gpuCrashes++;
  if (gpuCrashes < 2 || !win || win.isDestroyed()) return;
  gpuAsked = true;
  const r = dialog.showMessageBoxSync(win, {
    type: 'warning', title: 'Lucerna', message: 'Die Grafikbeschleunigung ist mehrfach abgestürzt.',
    detail: 'Das liegt meist am Grafiktreiber oder an einer DisplayLink-Dockingstation. Soll Lucerna ohne Grafikbeschleunigung neu starten? Das lässt sich unter Datei → Einstellungen jederzeit wieder ändern.',
    buttons: ['Ohne Grafikbeschleunigung neu starten', 'Weiter wie bisher'], defaultId: 0, cancelId: 1
  });
  if (r === 0) { writeSettingsEarly({ gpuOff: true }); log.info('Grafikbeschleunigung ausgeschaltet (nach GPU-Abstürzen)'); app.relaunch(); app.exit(0); }
});

// ------------------------------------------------------------ Menüband
// Die Tastenkürzel verarbeitet die Oberfläche selbst; im Menü werden sie nur angezeigt
// (registerAccelerator: false), damit sich nichts doppelt auslöst.
function send(cmd) { const w = win && !win.isDestroyed() ? win : BrowserWindow.getFocusedWindow(); if (w) w.webContents.send('lucerna-event', 'menu', cmd); }
const MAC = process.platform === 'darwin';
function item(label, cmd, key, extra) {
  const o = { label, click: () => send(cmd) };
  if (key) {
    const plain = !/(Cmd|Ctrl|CmdOrCtrl|Alt|Shift)\+/.test(key);
    if (MAC && plain) o.label = label + '   ' + (key === 'Plus' ? '+' : key === 'Delete' ? '⌫' : key); // macOS: einfache Tasten nur anzeigen
    else if (MAC) o.accelerator = key; // macOS: Befehlstaste über das Menü
    else { o.accelerator = key; o.registerAccelerator = false; } // Windows: Oberfläche verarbeitet die Taste selbst
  }
  return Object.assign(o, extra || {});
}
const SEP = { type: 'separator' };
function buildMenu() {
  const mac = process.platform === 'darwin';
  const datei = [
    item('Ordner öffnen…', 'open', 'CmdOrCtrl+O'),
    item('Pfad eingeben…', 'path'),
    item('Fotos importieren…', 'import', 'CmdOrCtrl+I'),
    SEP,
    item('Exportieren…', 'export', 'CmdOrCtrl+E'),
    item('Speichern als…', 'saveAs', 'CmdOrCtrl+Shift+S'),
    { label: 'Zusammenführen', submenu: [item('Fokus-Stacking…', 'merge:focus'), item('HDR…', 'merge:hdr')] },
    ...(mac ? [] : [SEP, item('Einstellungen…', 'settings'), SEP, { role: 'quit', label: 'Beenden', accelerator: 'Alt+F4' }])
  ];
  const bearbeiten = [
    item('Rückgängig', 'undo', 'CmdOrCtrl+Z'),
    item('Wiederholen', 'redo', mac ? 'Cmd+Shift+Z' : 'Ctrl+Y'),
    SEP,
    { role: 'cut', label: 'Ausschneiden' }, { role: 'copy', label: 'Kopieren' }, { role: 'paste', label: 'Einsetzen' },
    item('Alles auswählen', 'selectAll', 'CmdOrCtrl+A'),
    SEP,
    item('Einstellungen kopieren', 'copySettings', 'CmdOrCtrl+Shift+C'),
    item('Einstellungen einfügen', 'pasteSettings', 'CmdOrCtrl+Shift+V'),
    item('Bearbeitung zurücksetzen', 'resetEdits')
  ];
  const foto = [
    { label: 'Bewertung', submenu: [0, 1, 2, 3, 4, 5].map((n) => item(n ? '★'.repeat(n) : 'Keine Sterne', 'rating:' + n, String(n))) },
    { label: 'Markierung', submenu: [item('Ausgewählt', 'flag:1', 'P'), item('Abgelehnt', 'flag:-1', 'X'), item('Ohne Markierung', 'flag:0', 'U')] },
    SEP,
    item('Automatisch einstellen', 'auto', 'CmdOrCtrl+U'),
    item('Rauschen automatisch (nach ISO)', 'noiseAuto'),
    SEP,
    item('Zuschneiden & Ausrichten', 'crop', 'R'),
    item('Perspektive – Hilfslinien', 'persp', 'T'),
    item('Ebenen', 'masks', 'M'),
    item('Retusche', 'spots', 'Q'),
    item('Weißabgleich-Pipette', 'wb', 'W'),
    SEP,
    item('90° nach links drehen', 'rotL'),
    item('90° nach rechts drehen', 'rotR'),
    item('Horizontal spiegeln', 'flip'),
    SEP,
    item('Aussortieren…', 'cleanup', 'Delete')
  ];
  const ansicht = [
    item('Bibliothek', 'module:library', 'G'),
    item('Entwickeln', 'module:develop', 'D'),
    item('Vergleich', 'compare', 'C'),
    SEP,
    item('Vorher / Nachher', 'before', '\\'),
    item('Einpassen / 100 %', 'zoom100', 'Z'),
    item('Vergrößern', 'zoomIn', 'Plus'),
    item('Verkleinern', 'zoomOut', '-'),
    item('Clipping anzeigen', 'clip', 'J'),
    SEP,
    item('Serien stapeln', 'stack'),
    SEP,
    { role: 'togglefullscreen', label: 'Vollbild' }
  ];
  const hilfe = [
    { label: 'Anleitung', accelerator: 'F1', click: () => openHelp('') },
    { label: 'Tastenkürzel', click: () => openHelp('tasten') },
    ...(mac ? [] : [SEP, item('Über Lucerna', 'about')])
  ];
  const tpl = [];
  if (mac) tpl.push({ label: 'Lucerna', submenu: [item('Über Lucerna', 'about'), SEP, item('Einstellungen…', 'settings', 'Cmd+,'), SEP, { role: 'hide', label: 'Lucerna ausblenden' }, { role: 'hideOthers', label: 'Andere ausblenden' }, SEP, { role: 'quit', label: 'Lucerna beenden' }] });
  tpl.push({ label: 'Datei', submenu: datei }, { label: 'Bearbeiten', submenu: bearbeiten }, { label: 'Foto', submenu: foto }, { label: 'Ansicht', submenu: ansicht });
  if (mac) tpl.push({ label: 'Fenster', submenu: [{ role: 'minimize', label: 'Im Dock ablegen' }, { role: 'zoom', label: 'Zoomen' }] });
  tpl.push(Object.assign({ label: 'Hilfe', submenu: hilfe }, mac ? { role: 'help' } : {}));
  return Menu.buildFromTemplate(tpl);
}

// ------------------------------------------------------------ Hilfe-Fenster
let helpWin = null;
function openHelp(section) {
  const url = 'app://lucerna/help/index.html' + (section ? '#' + section : '');
  if (helpWin && !helpWin.isDestroyed()) { helpWin.loadURL(url); helpWin.show(); helpWin.focus(); return; }
  helpWin = new BrowserWindow({
    width: 1080, height: 860, minWidth: 700, minHeight: 500, title: 'Lucerna – Anleitung', backgroundColor: '#161616',
    icon: path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  helpWin.setMenuBarVisibility(false);
  helpWin.loadURL(url);
  helpWin.webContents.setWindowOpenHandler(({ url: u }) => { if (/^https?:/.test(u)) shell.openExternal(u); return { action: 'deny' }; });
  helpWin.webContents.on('will-navigate', (e, u) => { if (!u.startsWith('app://lucerna/help/')) e.preventDefault(); });
  helpWin.on('closed', () => { helpWin = null; });
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(() => {
  Menu.setApplicationMenu(buildMenu());
  backend = require('./src/backend/backend');
  migrateFromLumen();
  const resourcesDir = app.isPackaged ? process.resourcesPath : __dirname;
  // Miniaturen in einem eigenen Hilfsprozess: stürzt die Bildbibliothek dort ab, läuft Lucerna weiter
  const { ThumbHost } = require('./src/backend/thumb-host');
  thumbHost = new ThumbHost({
    fork: (script) => {
      const c = utilityProcess.fork(script, [], { serviceName: 'Lucerna Miniaturen', stdio: 'pipe' });
      // Ausgaben abholen (sonst kann der Puffer volllaufen); Warnungen landen im Protokoll
      if (c.stdout) c.stdout.on('data', () => {});
      if (c.stderr) c.stderr.on('data', (d) => log.warn('Miniaturen: ' + String(d).trim().slice(0, 500)));
      return c;
    },
    config: { resourcesDir },
    log: (level, text) => log.write(level, text)
  });
  backend.init({ dataDir: app.getPath('userData'), resourcesDir, thumbRenderer: (file, out, big, opts) => thumbHost.render(file, out, big, opts) });

  // Programmdateien
  protocol.handle('app', (req) => {
    const u = new URL(req.url);
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    const file = path.normalize(path.join(SRC, rel));
    if (!file.startsWith(SRC) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return new Response('Nicht gefunden', { status: 404 });
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    return new Response(fs.readFileSync(file), { headers: { 'Content-Type': type } });
  });
  // Miniaturen (werden bei Bedarf erzeugt und zwischengespeichert)
  protocol.handle('lucerna-thumb', async (req) => {
    try {
      const u = new URL(req.url);
      const f = await backend.getThumbFile(u.searchParams.get('p'), { big: u.searchParams.get('big') === '1' });
      const data = await fs.promises.readFile(f);
      return new Response(data, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=31536000' } });
    } catch (e) {
      return new Response('', { status: 404 });
    }
  });

  const ALLOWED = ['layerImage', 'lensDbInfo', 'lensDbReset', 'status', 'lensSearch', 'getSettings', 'saveSettings', 'getPresets', 'savePresets', 'listFolder', 'listDrives',
    'readSidecar', 'writeSidecar', 'saveEditedThumb', 'clearCache', 'loadPreview', 'loadRegion', 'getMetaBatch', 'negAnalyze', 'negPickBase',
    'aiStatus', 'aiSubject', 'aiSky', 'moveFiles', 'restoreFiles', 'findCards', 'scanImport'];
  ipcMain.handle('lucerna', async (e, name, ...args) => {
    if (ALLOWED.includes(name)) {
      try { return await backend[name](...args); } catch (err) { log.warn(`${name}: ${err && err.message}`); throw wrapErr(err); }
    }
    switch (name) {
      case 'exportImages':
        return backend.exportImages(args[0], args[1], (p) => { if (!e.sender.isDestroyed()) e.sender.send('lucerna-event', 'export-progress', p); });
      case 'lensDbUpdate':
        try {
          return await backend.lensDbUpdate((t) => { if (!e.sender.isDestroyed()) e.sender.send('lucerna-event', 'lensdb-progress', t); });
        } catch (err) { log.warn('lensDbUpdate: ' + (err && err.message)); throw wrapErr(err); }
      case 'aiDownloadModel':
        try {
          return await backend.aiDownloadModel((p) => { if (!e.sender.isDestroyed()) e.sender.send('lucerna-event', 'model-progress', p); });
        } catch (err) { throw wrapErr(err); }
      case 'convertImages':
        return backend.convertImages(args[0], args[1], (p) => { if (!e.sender.isDestroyed()) e.sender.send('lucerna-event', 'export-progress', p); });
      case 'mergeImages':
        return backend.mergeImages(args[0], args[1], (p) => { if (!e.sender.isDestroyed()) e.sender.send('lucerna-event', 'merge-progress', p); });
      case 'runImport':
        try {
          return await backend.runImport(args[0], (p) => { if (!e.sender.isDestroyed()) e.sender.send('lucerna-event', 'import-progress', p); });
        } catch (err) { throw wrapErr(err); }
      case 'pickFolder': {
        const r = await dialog.showOpenDialog(win, { title: args[0] || 'Ordner wählen', properties: ['openDirectory'] });
        return r.canceled ? null : r.filePaths[0];
      }
      case 'pickImage': {
        const r = await dialog.showOpenDialog(win, { title: args[0] || 'Bild für die Ebene wählen', properties: ['openFile'],
          filters: [{ name: 'Bilder', extensions: ['png', 'jpg', 'jpeg', 'webp', 'tif', 'tiff', 'gif', 'svg'] }] });
        return r.canceled ? null : r.filePaths[0];
      }
      case 'pickFile': {
        const r = await dialog.showOpenDialog(win, { title: args[0] || 'Datei wählen', properties: ['openFile'],
          filters: process.platform === 'win32' ? [{ name: 'Programm', extensions: ['exe'] }] : [] });
        return r.canceled ? null : r.filePaths[0];
      }
      case 'openHelp': openHelp(args[0]); return true;
      case 'openLogs': return shell.openPath(log.dir() || app.getPath('userData'));
      case 'restartApp': app.relaunch(); app.exit(0); return true;
      case 'resetItems': return reset.ITEMS;
      case 'gpuState': return { off: GPU_OFF, setting: !!readSettingsEarly().gpuOff, switch: app.commandLine.hasSwitch('disable-gpu') };
      case 'logLine': log.write(args[0] === 'error' ? 'error' : 'warn', 'Oberfläche: ' + String(args[1] || '').slice(0, 2000)); return true;
      case 'reveal': shell.showItemInFolder(args[0]); return true;
      case 'openPath': return shell.openPath(args[0]);
      default: throw new Error('Unbekannte Funktion: ' + name);
    }
  });

  createWindow();
});

// Fehlercodes (z. B. NO_LIBRAW) über IPC weiterreichen
function wrapErr(err) {
  const e = new Error((err.code ? '[' + err.code + '] ' : '') + err.message);
  return e;
}

app.on('window-all-closed', () => app.quit());
// Beim Beenden zurücksetzen: erst Chromium-Zwischenspeicher über die Sitzung leeren, dann Dateien löschen
let resetDone = false;
app.on('before-quit', (e) => {
  if (resetDone) return;
  const items = reset.config(app.getPath('userData'));
  if (!items) return;
  e.preventDefault(); resetDone = true;
  if (items.einstellungen) skipWinSave = true;
  (async () => {
    try {
      if (thumbHost) thumbHost.stop();
      if (items.cache) {
        const { session } = require('electron');
        await Promise.race([Promise.all([session.defaultSession.clearCache(), session.defaultSession.clearStorageData(),
          session.defaultSession.clearCodeCaches ? session.defaultSession.clearCodeCaches({}) : null]), new Promise((r) => setTimeout(r, 3000))]);
      }
      const done = reset.run(app.getPath('userData'), items, { chromium: false });
      if (!items.protokoll) log.info('Beim Beenden zurückgesetzt: ' + done.join(', '));
    } catch (_) {}
    app.quit();
  })();
});
app.on('will-quit', () => { if (thumbHost) thumbHost.stop(); log.info('Beendet'); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0 && backend) createWindow(); });
