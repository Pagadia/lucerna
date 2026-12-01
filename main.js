'use strict';
/*
 * Lucerna – schlanke Fotoentwicklung für RAW und JPEG
 * Electron-Hauptprozess
 * © Daniel Grüssing
 */
const { app, BrowserWindow, ipcMain, dialog, shell, protocol, Menu } = require('electron');
const path = require('path');
const fs = require('fs');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: 'lucerna-thumb', privileges: { standard: true, secure: true, supportFetchAPI: true } }
]);

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

let backend;
let win;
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

function createWindow() {
  win = new BrowserWindow({
    width: 1500, height: 950, minWidth: 1100, minHeight: 680,
    backgroundColor: '#161616', title: 'Lucerna', show: false,
    icon: path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false
    }
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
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
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(() => {
  if (process.platform === 'darwin') {
    // Auf dem Mac braucht es ein Menü, sonst fehlen Kopieren/Einfügen und Beenden (⌘Q)
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'Lucerna', submenu: [{ role: 'about', label: 'Über Lucerna' }, { type: 'separator' }, { role: 'hide', label: 'Lucerna ausblenden' }, { role: 'hideOthers', label: 'Andere ausblenden' }, { type: 'separator' }, { role: 'quit', label: 'Lucerna beenden' }] },
      { label: 'Bearbeiten', submenu: [{ role: 'cut', label: 'Ausschneiden' }, { role: 'copy', label: 'Kopieren' }, { role: 'paste', label: 'Einsetzen' }, { role: 'selectAll', label: 'Alles auswählen' }] },
      { label: 'Fenster', submenu: [{ role: 'minimize', label: 'Im Dock ablegen' }, { role: 'zoom', label: 'Zoomen' }, { role: 'togglefullscreen', label: 'Vollbild' }] }
    ]));
  } else Menu.setApplicationMenu(null);
  backend = require('./src/backend/backend');
  migrateFromLumen();
  backend.init({ dataDir: app.getPath('userData'), resourcesDir: app.isPackaged ? process.resourcesPath : __dirname });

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

  const ALLOWED = ['status', 'getSettings', 'saveSettings', 'getPresets', 'savePresets', 'listFolder', 'listDrives',
    'readSidecar', 'writeSidecar', 'saveEditedThumb', 'clearCache', 'loadPreview', 'loadRegion', 'getMetaBatch',
    'aiStatus', 'aiSubject', 'aiSky', 'moveFiles', 'restoreFiles', 'findCards', 'scanImport'];
  ipcMain.handle('lucerna', async (e, name, ...args) => {
    if (ALLOWED.includes(name)) {
      try { return await backend[name](...args); } catch (err) { throw wrapErr(err); }
    }
    switch (name) {
      case 'exportImages':
        return backend.exportImages(args[0], args[1], (p) => { if (!e.sender.isDestroyed()) e.sender.send('lucerna-event', 'export-progress', p); });
      case 'aiDownloadModel':
        try {
          return await backend.aiDownloadModel((p) => { if (!e.sender.isDestroyed()) e.sender.send('lucerna-event', 'model-progress', p); });
        } catch (err) { throw wrapErr(err); }
      case 'convertImages':
        return backend.convertImages(args[0], args[1], (p) => { if (!e.sender.isDestroyed()) e.sender.send('lucerna-event', 'export-progress', p); });
      case 'runImport':
        try {
          return await backend.runImport(args[0], (p) => { if (!e.sender.isDestroyed()) e.sender.send('lucerna-event', 'import-progress', p); });
        } catch (err) { throw wrapErr(err); }
      case 'pickFolder': {
        const r = await dialog.showOpenDialog(win, { title: args[0] || 'Ordner wählen', properties: ['openDirectory'] });
        return r.canceled ? null : r.filePaths[0];
      }
      case 'pickFile': {
        const r = await dialog.showOpenDialog(win, { title: args[0] || 'Datei wählen', properties: ['openFile'],
          filters: process.platform === 'win32' ? [{ name: 'Programm', extensions: ['exe'] }] : [] });
        return r.canceled ? null : r.filePaths[0];
      }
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
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0 && backend) createWindow(); });
