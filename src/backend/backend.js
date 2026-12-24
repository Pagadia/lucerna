'use strict';
/*
 * Lucerna – Programmlogik ohne Oberfläche (wird von Electron und vom Testserver genutzt)
 * © Daniel Grüssing
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { Worker } = require('worker_threads');
const sharp = require('sharp');
const exif = require('./exif');
const raw = require('./raw');
const P = require('../shared/pipeline');
const ai = require('./ai');
const merge = require('./merge');
const lensfun = require('./lensfun');
const thumbs = require('./thumbs');

sharp.cache({ memory: 200, files: 0, items: 50 });

const IMG_EXT = new Set(['jpg', 'jpeg', 'jpe', 'png', 'tif', 'tiff', 'webp', 'avif', 'gif']);
const SIDE_EXT = '.lucerna.json';
const OLD_SIDE_EXT = '.lumen.json'; // Bearbeitungen aus Lumen (vor 1.7.1) werden weiter gelesen und beim Speichern übernommen
const hasSide = (f) => fs.existsSync(f + SIDE_EXT) || fs.existsSync(f + OLD_SIDE_EXT);
const PREVIEW_LONG = 2048;
const THUMB_LONG = 420;

let dataDir = path.join(os.homedir(), '.lucerna');
let cacheDir = path.join(dataDir, 'cache');

function init(opts = {}) {
  if (opts.dataDir) { dataDir = opts.dataDir; cacheDir = path.join(dataDir, 'cache'); }
  fs.mkdirSync(cacheDir, { recursive: true });
  ai.init(dataDir);
  lensfun.setDir(dataDir);
  raw.configure({ resourcesDir: opts.resourcesDir });
  const st = readSettingsSync();
  if (st.dcrawPath) raw.configure({ dcrawPath: st.dcrawPath });
  // Miniaturen: im Programm über einen eigenen Hilfsprozess (main.js), sonst direkt hier
  if (opts.thumbRenderer) thumbRenderer = opts.thumbRenderer;
}
let thumbRenderer = (file, out, big) => thumbs.renderThumb(file, out, big);

const extOf = (f) => path.extname(f).slice(1).toLowerCase();
const kindOf = (f) => { const e = extOf(f); return raw.RAW_EXT.has(e) ? 'raw' : IMG_EXT.has(e) ? 'image' : null; };

// ------------------------------------------------------------ Einstellungen
function settingsFile() { return path.join(dataDir, 'settings.json'); }
function readSettingsSync() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch (_) { return {}; }
}
async function getSettings() {
  const s = readSettingsSync();
  return Object.assign({ favorites: [], recent: [], export: {}, artist: '', copyright: '' }, s);
}
async function saveSettings(patch) {
  const s = Object.assign(readSettingsSync(), patch);
  await fsp.mkdir(dataDir, { recursive: true });
  await fsp.writeFile(settingsFile(), JSON.stringify(s, null, 2));
  if ('dcrawPath' in patch) { raw.configure({ dcrawPath: patch.dcrawPath }); raw.resetCache(); }
  return s;
}

async function status() {
  const exe = raw.findDcraw();
  let version = '';
  try { version = require('../../package.json').version; } catch (_) {}
  return { libraw: exe, librawVersion: exe ? raw.version() : null, platform: process.platform, dataDir, version };
}

// ------------------------------------------------------------ Presets
const BUILTIN_PRESETS = [
  { name: 'Natürlich', builtin: true, settings: { contrast: 10, vibrance: 15, clarity: 5 } },
  { name: 'Kräftig', builtin: true, settings: { contrast: 25, vibrance: 35, saturation: 5, clarity: 15, shadows: 15, highlights: -20 } },
  { name: 'Landschaft', builtin: true, settings: { highlights: -45, shadows: 30, clarity: 25, vibrance: 30, whites: 10, blacks: -10 } },
  { name: 'Porträt weich', builtin: true, settings: { contrast: -5, clarity: -15, vibrance: 10, saturation: -5, temp: 5, shadows: 10 } },
  { name: 'Schwarzweiß', builtin: true, settings: { bw: true, contrast: 25, clarity: 15, blacks: -10 } },
  { name: 'Schwarzweiß hart', builtin: true, settings: { bw: true, contrast: 55, clarity: 35, blacks: -25, whites: 15, vignette: -25 } },
  { name: 'Hohe ISO', builtin: true, settings: { nrLuma: 55, nrDetail: 45, nrColor: 65, sharpen: 25 } },
  { name: 'Landschaft klar', builtin: true, settings: { dehaze: 30, highlights: -35, shadows: 20, clarity: 15, vibrance: 25 } }
];
function presetsFile() { return path.join(dataDir, 'presets.json'); }
async function getPresets() {
  let user = [];
  try { user = JSON.parse(await fsp.readFile(presetsFile(), 'utf8')); } catch (_) {}
  return [...BUILTIN_PRESETS, ...user];
}
async function savePresets(list) {
  const user = (list || []).filter((p) => !p.builtin);
  await fsp.writeFile(presetsFile(), JSON.stringify(user, null, 2));
  return getPresets();
}

// ------------------------------------------------------------ Ordner
// Begrenzte Parallelität (wichtig für Netzwerkfreigaben)
async function mapLimit(list, n, fn) {
  const out = new Array(list.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (i < list.length) { const k = i++; out[k] = await fn(list[k], k); }
  }));
  return out;
}

async function listFolder(dir) {
  const ents = await fsp.readdir(dir, { withFileTypes: true });
  const folders = [], files = [];
  const sidecars = new Set(ents.filter((e) => e.isFile() && (e.name.toLowerCase().endsWith(SIDE_EXT) || e.name.toLowerCase().endsWith(OLD_SIDE_EXT))).map((e) => e.name.toLowerCase().replace(/\.lumen\.json$/, SIDE_EXT)));
  for (const e of ents) {
    if (e.name.startsWith('.') || e.name.startsWith('$')) continue;
    if (e.isDirectory()) { folders.push({ name: e.name, path: path.join(dir, e.name) }); continue; }
    if (!e.isFile() && !e.isSymbolicLink()) continue;
    const kind = kindOf(e.name);
    if (!kind) continue;
    files.push({ name: e.name, path: path.join(dir, e.name), ext: extOf(e.name), kind, hasSidecar: sidecars.has((e.name + SIDE_EXT).toLowerCase()), rating: 0, flag: 0, label: '', edited: false });
  }
  const index = await metaIndex();
  await mapLimit(files, 24, async (f) => {
    try { const st = await fsp.stat(f.path); f.size = st.size; f.mtime = st.mtimeMs; } catch (_) {}
    const cached = index.get(f.path);
    if (cached && cached.size === f.size && cached.mtime === f.mtime) { f.meta = cached.meta; f.dateTaken = parseExifDate(cached.meta.dateTaken, cached.meta.subSec) || f.mtime; }
    else { f.meta = null; f.dateTaken = f.mtime; }
    if (f.hasSidecar) {
      const sc = await readSidecar(f.path);
      f.rating = sc.rating || 0; f.flag = sc.flag || 0; f.label = sc.label || '';
      f.edited = !!(sc.settings && !P.isDefault(sc.settings, f.kind === 'raw'));
    }
  });
  folders.sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }));
  files.sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }));
  const byBase = new Map();
  for (const f of files) { const b = f.name.replace(/\.[^.]+$/, '').toLowerCase(); if (!byBase.has(b)) byBase.set(b, []); byBase.get(b).push(f); }
  for (const list of byBase.values()) if (list.length > 1 && list.some((f) => f.kind === 'raw')) for (const f of list) if (f.kind !== 'raw') f.pairedWithRaw = true;
  return { dir, parent: path.dirname(dir) !== dir ? path.dirname(dir) : null, folders, files };
}

// Aufnahmedaten im Hintergrund nachladen, dauerhaft zwischengespeichert
let _metaIndex = null, _metaDirty = false, _metaTimer = null;
async function metaIndex() {
  if (_metaIndex) return _metaIndex;
  _metaIndex = new Map();
  try {
    const j = JSON.parse(await fsp.readFile(path.join(dataDir, 'meta-index.json'), 'utf8'));
    for (const [k, v] of Object.entries(j)) _metaIndex.set(k, v);
  } catch (_) {}
  return _metaIndex;
}
function saveMetaIndexSoon() {
  _metaDirty = true; clearTimeout(_metaTimer);
  _metaTimer = setTimeout(async () => {
    if (!_metaDirty) return; _metaDirty = false;
    const obj = {}; let n = 0;
    // höchstens 50.000 Einträge behalten
    for (const [k, v] of Array.from(_metaIndex.entries()).slice(-50000)) { obj[k] = v; n++; }
    await fsp.writeFile(path.join(dataDir, 'meta-index.json'), JSON.stringify(obj)).catch(() => {});
  }, 1500);
}
async function getMetaBatch(paths) {
  const index = await metaIndex();
  const res = {};
  await mapLimit(paths, 12, async (p) => {
    const info = await exif.readFileInfoAsync(p);
    const meta = Object.assign({}, info.meta); delete meta.lensCorr;
    if (info.size != null) { index.delete(p); index.set(p, { size: info.size, mtime: info.mtime, meta }); }
    res[p] = { meta, dateTaken: parseExifDate(meta.dateTaken, meta.subSec) || info.mtime };
  });
  saveMetaIndexSoon();
  return res;
}

function parseExifDate(s, sub) {
  if (!s) return null;
  const m = String(s).match(/^(\d{4}):(\d\d):(\d\d)[ T](\d\d):(\d\d):(\d\d)/);
  if (!m) return null;
  const ms = sub ? Math.round(parseFloat('0.' + sub) * 1000) : 0;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() + ms;
}

async function listDrives() {
  if (process.platform === 'darwin') {
    const ents = await fsp.readdir('/Volumes', { withFileTypes: true }).catch(() => []);
    return ents.filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => ({ name: e.name, path: path.join('/Volumes', e.name) }));
  }
  if (process.platform === 'linux') {
    const os = require('os'), user = os.userInfo().username, out = [{ name: 'Persönlicher Ordner', path: os.homedir() }];
    // USB-Sticks, Speicherkarten, NAS-Freigaben (je nach Distribution unter /media/<user>, /run/media/<user> oder /mnt)
    for (const base of [path.join('/media', user), path.join('/run/media', user), '/media', '/mnt']) {
      const ents = await fsp.readdir(base, { withFileTypes: true }).catch(() => []);
      for (const e of ents) {
        const p = path.join(base, e.name);
        if ((e.isDirectory() || e.isSymbolicLink()) && e.name !== user && !out.some((o) => o.path === p)) out.push({ name: e.name, path: p });
      }
    }
    out.push({ name: '/', path: '/' });
    return out;
  }
  if (process.platform !== 'win32') return [{ name: '/', path: '/' }];
  const out = [];
  for (const l of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    const p = l + ':\\';
    try { await fsp.access(p); out.push({ name: l + ':', path: p }); } catch (_) {}
  }
  return out;
}

// ------------------------------------------------------------ Sidecar (Bearbeitungen, Bewertung)
async function readSidecar(file) {
  try { return JSON.parse(await fsp.readFile(file + SIDE_EXT, 'utf8')); } catch (_) {}
  try { return JSON.parse(await fsp.readFile(file + OLD_SIDE_EXT, 'utf8')); } catch (_) { return {}; }
}
async function writeSidecar(file, data) {
  const cur = await readSidecar(file);
  const next = Object.assign({ v: 1 }, cur, data, { app: 'Lucerna', updated: new Date().toISOString() });
  const empty = !next.rating && !next.flag && !next.label && (!next.settings || P.isDefault(next.settings, kindOf(file) === 'raw'));
  if (empty) { await fsp.unlink(file + SIDE_EXT).catch(() => {}); await fsp.unlink(file + OLD_SIDE_EXT).catch(() => {}); return next; }
  await fsp.writeFile(file + SIDE_EXT, JSON.stringify(next, null, 2));
  await fsp.unlink(file + OLD_SIDE_EXT).catch(() => {});
  return next;
}

// ------------------------------------------------------------ Vorschaubilder (Miniaturen)
function cacheKey(file, st) { return crypto.createHash('sha1').update(file + '|' + st.size + '|' + st.mtimeMs).digest('hex'); }
const ORIENT = {
  1: (s) => s, 2: (s) => s.flop(), 3: (s) => s.rotate(180), 4: (s) => s.flip(),
  5: (s) => s.rotate(90).flop(), 6: (s) => s.rotate(90), 7: (s) => s.rotate(270).flop(), 8: (s) => s.rotate(270)
};

const thumbJobs = new Map();
let thumbRunning = 0; const thumbQueue = [];
const THUMB_PARALLEL = process.platform === 'linux' ? 2 : 4;
function thumbLimit(fn) {
  return new Promise((res, rej) => {
    const go = () => { thumbRunning++; fn().then(res, rej).finally(() => { thumbRunning--; const n = thumbQueue.pop(); if (n) n(); }); };
    if (thumbRunning < THUMB_PARALLEL) go(); else thumbQueue.push(go); // neueste Anfrage zuerst (sichtbare Bilder)
  });
}
async function getThumbFile(file, opts = {}) {
  const st = await fsp.stat(file);
  const key = cacheKey(file, st);
  const big = opts.big;
  if (!big && !opts.original) {
    const edited = path.join(cacheDir, key + '-e.jpg');
    if (fs.existsSync(edited) && hasSide(file)) {
      const sc = await readSidecar(file);
      if (sc.settings && !P.isDefault(sc.settings, kindOf(file) === 'raw')) return edited;
    }
  }
  const out = path.join(cacheDir, key + (big ? '-b.jpg' : '.jpg'));
  if (fs.existsSync(out)) return out;
  if (thumbJobs.has(out)) return thumbJobs.get(out);
  const job = thumbLimit(async () => {
    await thumbRenderer(file, out, !!big, { dcrawPath: readSettingsSync().dcrawPath || '' });
    return out;
  }).finally(() => thumbJobs.delete(out));
  thumbJobs.set(out, job);
  return job;
}

async function saveEditedThumb(file, jpegBase64) {
  const st = await fsp.stat(file);
  const out = path.join(cacheDir, cacheKey(file, st) + '-e.jpg');
  const data = Buffer.from(String(jpegBase64).replace(/^data:image\/\w+;base64,/, ''), 'base64');
  await fsp.writeFile(out, data);
  return out;
}

async function clearCache() {
  const files = await fsp.readdir(cacheDir).catch(() => []);
  await Promise.all(files.map((f) => fsp.unlink(path.join(cacheDir, f)).catch(() => {})));
  return files.length;
}

// ------------------------------------------------------------ Bilder laden (linear 16 Bit)
async function loadLinear(file, opts = {}) {
  const kind = kindOf(file);
  const long = opts.long || 0; // 0 = volle Auflösung
  const info = await exif.readFileInfoAsync(file);
  if (kind === 'raw') {
    let d;
    try {
      d = await raw.decode(file, long && long <= 4800 ? 'half' : 'full');
    } catch (e) {
      // Ohne LibRaw wenigstens die eingebettete Vorschau bearbeiten
      if (e.code === 'NO_LIBRAW' && info.previews.length && opts.allowFallback !== false) {
        const r = await loadImageLinear(await exif.readPreviewJpegAsync(file, info.previews[0]), long, info.meta.orientation);
        return Object.assign(r, { isRaw: false, meta: info.meta, warning: 'LibRaw fehlt – es wird nur die eingebettete JPEG-Vorschau der RAW-Datei angezeigt. Siehe Einstellungen.' });
      }
      throw e;
    }
    let { w, h, data } = d;
    const half = long && long <= 4800;
    const fullW = half ? w * 2 : w, fullH = half ? h * 2 : h;
    if (long && Math.max(w, h) > long) {
      const r = await sharp(data, { raw: { width: w, height: h, channels: 3 } })
        .resize(long, long, { fit: 'inside', kernel: 'lanczos3' }).toColourspace('rgb16').raw({ depth: 'ushort' }).toBuffer({ resolveWithObject: true });
      data = new Uint16Array(r.data.buffer, r.data.byteOffset, r.data.length / 2); w = r.info.width; h = r.info.height;
    }
    return { w, h, data, isRaw: true, meta: info.meta, fullW, fullH, lensCorr: info.meta.lensCorr || null };
  }
  const r = await loadImageLinear(file, long, null);
  return Object.assign(r, { isRaw: false, meta: info.meta });
}

async function loadImageLinear(input, long, orientation) {
  let img = sharp(input, { animated: false, limitInputPixels: false });
  img = orientation ? (ORIENT[orientation] || ORIENT[1])(img) : img.rotate();
  if (long) img = img.resize(long, long, { fit: 'inside', withoutEnlargement: true });
  const meta = await sharp(input, { animated: false, limitInputPixels: false }).metadata();
  const deep = meta.depth === 'ushort' || meta.depth === 'float';
  img = img.flatten({ background: '#ffffff' });
  if (deep) {
    const r = await img.toColourspace('rgb16').raw({ depth: 'ushort' }).toBuffer({ resolveWithObject: true });
    const d16 = new Uint16Array(r.data.buffer, r.data.byteOffset, r.data.length / 2);
    return Object.assign({ w: r.info.width, h: r.info.height, data: P.srgb16ToLinear16(d16, r.info.channels) }, fullDims(meta, orientation));
  }
  const r = await img.toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  return Object.assign({ w: r.info.width, h: r.info.height, data: P.srgb8ToLinear16(r.data, r.info.channels) }, fullDims(meta, orientation));
}

function fullDims(meta, orientation) {
  const o = orientation || meta.orientation || 1;
  const swap = o >= 5 && o <= 8;
  return { fullW: swap ? meta.height : meta.width, fullH: swap ? meta.width : meta.height };
}

// Vorschau-Zwischenspeicher (zuletzt geöffnete Bilder, unkorrigiert)
const previewCache = new Map();
async function loadPreviewBase(file) {
  const st = await fsp.stat(file);
  const key = cacheKey(file, st);
  if (previewCache.has(key)) { const v = previewCache.get(key); previewCache.delete(key); previewCache.set(key, v); return v; }
  const p = loadLinear(file, { long: PREVIEW_LONG });
  previewCache.set(key, p);
  while (previewCache.size > 8) previewCache.delete(previewCache.keys().next().value);
  try { return await p; } catch (e) { previewCache.delete(key); throw e; }
}
const lensOnlyKey = (f) => (f ? (f.dist ? 'd' : '') + (f.vig ? 'v' : '') + (f.ca ? 'c' : '') + ((f.dist || f.vig || f.ca) ? ':' + (f.profile || 'auto') : '') : '');
const perspKey = (f) => { const p = f && f.persp; return P.perspActive(p) ? '|p' + [p.v, p.h, p.aspect, p.scale, p.rot, p.flip ? 1 : 0].join(',') : ''; };
const negKey = (f) => P.negKey(f && f.neg);
const lensFlagsKey = (f) => lensOnlyKey(f) + perspKey(f) + negKey(f);
// Muss das Bild umgerechnet werden (Objektivkorrektur, Perspektive und/oder Negativ)?
const needsCorr = (img, f) => !!((lensOnlyKey(f) && lensFor(img, f)) || perspKey(f) || negKey(f));
const withoutNeg = (f) => Object.assign({}, f || {}, { neg: null });
// Welche Korrekturdaten gelten? Kameradaten (Sony-RAW), Objektivprofil (Lensfun) oder keine.
//  profile 'auto': RAW → Kameradaten, sonst automatisch erkanntes Profil; JPEG & Co. → keine
//                  (Kamera-JPEGs sind meist schon in der Kamera korrigiert)
//  profile 'none': keine Korrektur;  profile '<Hersteller>|<Modell>': dieses Profil
const lensResolved = new Map();
const lastMeta = new Map(); // zuletzt geladene Aufnahmedaten je Datei (für die Profil-Suche)
const exifCacheGet = (f) => lastMeta.get(f) || null;
function lensFor(img, flags) {
  const prof = (flags && flags.profile) || 'auto';
  if (prof === 'none') return null;
  const key = (img.meta && (img.meta.make + img.meta.model + img.meta.lens + img.meta.focalLength + img.meta.fNumber)) + '|' + prof + '|' + (img.w / img.h).toFixed(3);
  if (lensResolved.has(key)) return lensResolved.get(key);
  let lc = null;
  try {
    if (prof.includes('|')) lc = lensfun.tables(lensfun.byId(prof), img.meta, img.w, img.h);
    else if (img.lensCorr) lc = img.lensCorr;
    else if (img.isRaw) lc = lensfun.tables(lensfun.findLens(img.meta), img.meta, img.w, img.h);
  } catch (e) { console.warn('Objektivprofil:', e.message); lc = null; }
  lensResolved.set(key, lc);
  if (lensResolved.size > 50) lensResolved.delete(lensResolved.keys().next().value);
  return lc;
}
function lensInfo(img, flags) {
  const lc = lensFor(img, flags);
  let suggestion = null;
  try { const l = lensfun.findLens(img.meta); if (l) suggestion = { id: l.id, name: lensfun.tables(l, img.meta, img.w, img.h).name }; } catch (_) {}
  const info = { profile: (flags && flags.profile) || 'auto', camera: !!img.lensCorr, lensName: (img.meta && img.meta.lens) || '', suggestion, isRaw: !!img.isRaw };
  if (!lc) return Object.assign(info, { available: false, source: 'none' });
  if (lc.lf) return Object.assign(info, { available: true, source: 'lensfun', name: lc.name, dist: !!lc.lf.dist, vig: !!lc.lf.vig, ca: !!lc.lf.caR });
  return Object.assign(info, { available: true, source: 'camera', dist: !!lc.dist, vig: !!lc.vig, ca: !!lc.caR });
}
function lensSearch(query, file) {
  const info = file ? exifCacheGet(file) : null;
  return lensfun.search(query, info || {});
}
const correctedCache = new Map();
async function loadPreview(file, lensFlags) {
  const base = await loadPreviewBase(file);
  const fk = lensFlagsKey(lensFlags);
  const out = Object.assign({}, base, { lens: lensInfo(base, lensFlags) });
  delete out.lensCorr;
  lastMeta.set(file, base.meta);
  const lc = lensFor(base, lensFlags);
  if (!needsCorr(base, lensFlags)) return out;
  const key = file + '|' + fk + '|' + base.w;
  if (!correctedCache.has(key)) {
    correctedCache.set(key, P.correctLens(base.data, base.w, base.h, lc, lensFlags));
    while (correctedCache.size > 6) correctedCache.delete(correctedCache.keys().next().value);
  }
  out.data = correctedCache.get(key);
  return out;
}

// ------------------------------------------------------------ Negative
// Werte werden an der (objektivkorrigierten, noch nicht umgewandelten) Vorschau gemessen,
// damit Vorschau und Export dieselben Zahlen verwenden.
async function negAnalyze(file, lensFlags, rect, type) {
  const img = await loadPreview(file, withoutNeg(lensFlags));
  const r = P.negAnalyze(img.data, img.w, img.h, rect, type);
  if (!r) throw new Error('Bild enthält keine auswertbaren Pixel.');
  return Object.assign(r, { from: 'auto' });
}
async function negPickBase(file, lensFlags, u, v, rect, type) {
  const img = await loadPreview(file, withoutNeg(lensFlags));
  const base = P.negSampleBase(img.data, img.w, img.h, u, v);
  if (!base) throw new Error('Stelle liegt außerhalb des Bildes.');
  const r = P.negAnalyze(img.data, img.w, img.h, rect, type, base);
  return Object.assign(r, { from: 'pipette' });
}

// Volle Auflösung (für 1:1-Ansicht und Export) – ein Bild wird gehalten
let fullCache = { key: null, p: null };
async function loadFullBase(file) {
  const st = await fsp.stat(file);
  const key = cacheKey(file, st);
  if (fullCache.key === key) return fullCache.p;
  fullCache = { key, p: loadLinear(file, { long: 0 }) };
  fullCache.p.catch(() => { fullCache = { key: null, p: null }; });
  return fullCache.p;
}
let fullCorr = { key: null, p: null };
async function loadFull(file, lensFlags) {
  const base = await loadFullBase(file);
  const fk = lensFlagsKey(lensFlags);
  if (!needsCorr(base, lensFlags)) return base;
  const key = fullCache.key + '|' + fk;
  if (fullCorr.key !== key) fullCorr = { key, p: correctLensParallel(base, lensFlags) };
  return fullCorr.p;
}
async function correctLensParallel(img, flags) {
  const { w, h } = img;
  const srcSab = new SharedArrayBuffer(w * h * 6); new Uint16Array(srcSab).set(img.data);
  const outSab = new SharedArrayBuffer(w * h * 6);
  const workers = getPool(), rows = Math.ceil(h / workers.length);
  await Promise.all(workers.map((wk, i) => {
    const y0 = i * rows, y1 = Math.min(h, y0 + rows);
    return y0 < y1 ? runWorker(wk, { cmd: 'lens', srcSab, outSab, w, h, lc: lensFor(img, flags), flags, y0, y1 }) : null;
  }));
  return Object.assign({}, img, { data: new Uint16Array(outSab) });
}
async function loadRegion(file, rect, lensFlags, maxLong, spots) {
  const f = await loadFull(file, lensFlags);
  const x0 = Math.max(0, Math.min(f.w - 1, Math.round(rect.x * f.w)));
  const y0 = Math.max(0, Math.min(f.h - 1, Math.round(rect.y * f.h)));
  const rw = Math.max(1, Math.min(f.w - x0, Math.round(rect.w * f.w)));
  const rh = Math.max(1, Math.min(f.h - y0, Math.round(rect.h * f.h)));
  const out = new Uint16Array(rw * rh * 3);
  for (let y = 0; y < rh; y++) out.set(f.data.subarray(((y0 + y) * f.w + x0) * 3, ((y0 + y) * f.w + x0 + rw) * 3), y * rw * 3);
  if (spots && spots.length) P.applySpots(out, rw, rh, x0, y0, f.data, f.w, f.h, spots);
  if (maxLong && Math.max(rw, rh) > maxLong) {
    const r = await sharp(out, { raw: { width: rw, height: rh, channels: 3 } })
      .resize(maxLong, maxLong, { fit: 'inside', kernel: 'lanczos3' }).toColourspace('rgb16').raw({ depth: 'ushort' }).toBuffer({ resolveWithObject: true });
    return { w: r.info.width, h: r.info.height, data: new Uint16Array(r.data.buffer, r.data.byteOffset, r.data.length / 2),
      cropW: rw, cropH: rh, fullW: f.w, fullH: f.h, ox: x0, oy: y0, isRaw: f.isRaw };
  }
  return { w: rw, h: rh, data: out, cropW: rw, cropH: rh, fullW: f.w, fullH: f.h, ox: x0, oy: y0, isRaw: f.isRaw };
}

// ------------------------------------------------------------ Export
let pool = null;
function getPool() {
  if (pool) return pool;
  const n = Math.max(1, Math.min(8, (os.cpus().length || 2) - 1));
  pool = Array.from({ length: n }, () => new Worker(path.join(__dirname, 'export-worker.js')));
  pool.forEach((w) => w.unref());
  return pool;
}
function runWorker(w, msg) {
  return new Promise((resolve, reject) => {
    const onMsg = (m) => { cleanup(); m.error ? reject(new Error(m.error)) : resolve(m); };
    const onErr = (e) => { cleanup(); reject(e); };
    const cleanup = () => { w.off('message', onMsg); w.off('error', onErr); };
    w.on('message', onMsg); w.on('error', onErr);
    w.postMessage(msg);
  });
}

// Verarbeitet ein lineares Bild in voller Auflösung mit allen Einstellungen
async function processFull(img, settings) {
  const { w, h, isRaw } = img;
  const s = P.normalize(settings, isRaw);
  const srcSab = new SharedArrayBuffer(w * h * 6);
  new Uint16Array(srcSab).set(img.data);
  const guides = P.buildGuides(new Uint16Array(srcSab), w, h);
  const procSab = new SharedArrayBuffer(w * h * 6);
  const workers = getPool();
  const crop = P.cropInSource(w, h, s.geom);
  const rows = Math.ceil(h / workers.length);
  await Promise.all(workers.map((wk, i) => {
    const y0 = i * rows, y1 = Math.min(h, y0 + rows);
    if (y0 >= y1) return null;
    return runWorker(wk, { cmd: 'render', srcSab, procSab, w, h, isRaw, settings: s, guides, y0, y1, crop });
  }));
  // Geometrie
  const g = s.geom;
  const { W, H } = P.frameSize(w, h, g);
  const ox = Math.round(g.crop.x * W), oy = Math.round(g.crop.y * H);
  const ow = Math.max(1, Math.round(g.crop.w * W)), oh = Math.max(1, Math.round(g.crop.h * H));
  const identity = !g.angle && !g.rot && !g.flip && ox === 0 && oy === 0 && ow === w && oh === h;
  if (identity) return { w, h, data: new Uint16Array(procSab) };
  const outSab = new SharedArrayBuffer(ow * oh * 6);
  const rr = Math.ceil(oh / workers.length);
  await Promise.all(workers.map((wk, i) => {
    const y0 = i * rr, y1 = Math.min(oh, y0 + rr);
    if (y0 >= y1) return null;
    return runWorker(wk, { cmd: 'geom', procSab, outSab, w, h, geom: g, ox, oy, ow, oh, y0, y1 });
  }));
  return { w: ow, h: oh, data: new Uint16Array(outSab) };
}

// ------------------------------------------------------------ Text- und Bildebenen (ab 2.0)
const FONT_DIR = path.join(__dirname, '..', 'renderer', 'fonts');
const escMarkup = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Ebene als RGBA8-Bild für ein Ausgabebild outW×outH → { data, w, h, left, top }
async function renderLayer(l, outW, outH) {
  let r;
  if (l.type === 'text') {
    const f = P.fontById(l.font), px = P.textPx(l, outH);
    const file = path.join(FONT_DIR, (l.bold && f.bold) || f.file);
    const col = /^#[0-9a-f]{6}$/i.test(l.color || '') ? l.color : '#ffffff';
    r = await sharp({ text: { text: '<span foreground="' + col + '">' + escMarkup(l.text) + '</span>', font: f.pango + ' ' + px, fontfile: file, rgba: true, dpi: 72 } })
      .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  } else {
    if (!l.path || !fs.existsSync(l.path)) throw new Error('Bild der Ebene „' + (l.name || '') + '“ nicht gefunden: ' + l.path);
    r = await sharp(l.path, { limitInputPixels: false }).rotate().toColourspace('srgb').ensureAlpha()
      .resize({ width: P.imagePx(l, outW), kernel: 'lanczos3' }).raw().toBuffer({ resolveWithObject: true });
  }
  const w = r.info.width, h = r.info.height;
  return { data: r.data, w, h, left: Math.round(l.x * outW - w / 2), top: Math.round(l.y * outH - h / 2) };
}
// Alle sichtbaren Text- und Bildebenen auf das fertige Bild legen (RGB16, sRGB)
async function applyLayers(out, layers, warn) {
  for (const l of layers || []) {
    if (!P.layerVisible(l)) continue;
    try {
      const o = await renderLayer(l, out.w, out.h);
      P.compositeOverlay(out.data, out.w, out.h, o.data, o.w, o.h, o.left, o.top, Math.max(0, Math.min(100, +l.opacity)) / 100, l.blend || 'normal');
    } catch (e) { if (warn) warn(e.message); }
  }
  return out;
}
// Bild einer Bildebene für die Vorschau (verkleinert, als data-URL)
async function layerImage(file, maxLong) {
  if (!file || !fs.existsSync(file)) return null;
  const m = maxLong || 1600;
  const r = await sharp(file, { limitInputPixels: false }).rotate().resize(m, m, { fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb').png().toBuffer({ resolveWithObject: true });
  return { url: 'data:image/png;base64,' + r.data.toString('base64'), w: r.info.width, h: r.info.height };
}

function uniquePath(p) {
  if (!fs.existsSync(p)) return p;
  const dir = path.dirname(p), ext = path.extname(p), base = path.basename(p, ext);
  for (let i = 2; i < 10000; i++) { const c = path.join(dir, `${base} (${i})${ext}`); if (!fs.existsSync(c)) return c; }
  return p;
}

const FORMAT_EXT = { jpeg: '.jpg', tiff: '.tif', png: '.png', webp: '.webp', avif: '.avif' };
function outName(file, opt, index) {
  const base = path.basename(file).replace(/\.[^.]+$/, '');
  const ext = FORMAT_EXT[opt.format] || '.jpg';
  let name;
  if (opt.naming === 'suffix') name = base + (opt.suffix || '_bearbeitet');
  else if (opt.naming === 'custom') name = (opt.customName || 'Bild') + '_' + String(index + 1).padStart(3, '0');
  else name = base;
  return name.replace(/[\\/:*?"<>|]/g, '_') + ext;
}

/**
 * items: [{ path, settings }], opt: { format, quality, resize: {mode:'none'|'long'|'short'|'mp', value},
 *   target: 'subfolder'|'same'|'folder', subfolder, folder, naming, suffix, customName, metadata: 'all'|'none',
 *   overwrite }
 */
async function exportImages(items, opt, onProgress) {
  const results = [];
  const st = await getSettings();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const report = (phase, extra) => onProgress && onProgress(Object.assign({ index: i, total: items.length, file: it.path, phase }, extra || {}));
    try {
      report('laden');
      const warnings = [];
      let settings = it.settings;
      if (!settings) settings = (await readSidecar(it.path)).settings || {};
      const lensFlags = P.normalize(settings, kindOf(it.path) === 'raw').lens;
      let img;
      const inCache = fullCache.key && fullCache.p && (await fsp.stat(it.path).then((s) => cacheKey(it.path, s))) === fullCache.key;
      if (inCache) img = await loadFull(it.path, lensFlags);
      else {
        img = await loadLinear(it.path, { long: 0, allowFallback: false });
        if (needsCorr(img, lensFlags)) img = await correctLensParallel(img, lensFlags);
      }
      const spots = P.normalize(settings, img.isRaw).spots;
      if (spots.length) {
        if (inCache) img = Object.assign({}, img, { data: Uint16Array.from(img.data) });
        P.applySpots(img.data, img.w, img.h, 0, 0, img.data, img.w, img.h, spots);
      }
      report('bearbeiten');
      let out = await processFull(img, settings);
      const lay = P.normalize(settings, img.isRaw).layers;
      if (lay.some(P.layerVisible)) {
        report('ebenen');
        if (out.data.buffer instanceof SharedArrayBuffer) out = Object.assign({}, out, { data: Uint16Array.from(out.data) });
        await applyLayers(out, lay, (msg) => { warnings.push(msg); console.warn('Ebene: ' + msg); });
      }
      report('speichern');
      let s = sharp(out.data, { raw: { width: out.w, height: out.h, channels: 3 }, limitInputPixels: false });
      const rz = opt.resize || { mode: 'none' };
      if (rz.mode === 'long' && rz.value) s = s.resize(+rz.value, +rz.value, { fit: 'inside', withoutEnlargement: true, kernel: 'lanczos3' });
      else if (rz.mode === 'short' && rz.value) { const v = +rz.value; s = out.w < out.h ? s.resize({ width: v, withoutEnlargement: true }) : s.resize({ height: v, withoutEnlargement: true }); }
      else if (rz.mode === 'mp' && rz.value) {
        const f = Math.sqrt((+rz.value * 1e6) / (out.w * out.h));
        if (f < 1) s = s.resize(Math.round(out.w * f), Math.round(out.h * f), { kernel: 'lanczos3' });
      }
      if (rz.mode !== 'none' && opt.outputSharpen) s = s.sharpen({ sigma: 0.6 });
      let dir;
      if (opt.target === 'same') dir = path.dirname(it.path);
      else if (opt.target === 'folder' && opt.folder) dir = opt.folder;
      else dir = path.join(path.dirname(it.path), opt.subfolder || 'Export');
      await fsp.mkdir(dir, { recursive: true });
      let dest = path.join(dir, outName(it.path, opt, i));
      if (path.resolve(dest).toLowerCase() === path.resolve(it.path).toLowerCase()) dest = uniquePath(dest); // Original nie überschreiben
      else if (!opt.overwrite) dest = uniquePath(dest);
      const meta = Object.assign({}, img.meta || {}, opt.metadata === 'none' ? {} : {}, { artist: st.artist || undefined, copyright: st.copyright || undefined });
      const fmt = opt.format || 'jpeg';
      if (fmt === 'jpeg') {
        let buf = await s.toColourspace('srgb').withIccProfile('srgb').jpeg({ quality: +opt.quality || 90, mozjpeg: true, chromaSubsampling: (+opt.quality || 90) >= 90 ? '4:4:4' : '4:2:0' }).toBuffer();
        if (opt.metadata !== 'none') buf = exif.insertApp1(buf, exif.buildExifApp1(meta, 'Lucerna'));
        else if (st.copyright || st.artist) buf = exif.insertApp1(buf, exif.buildExifApp1({ artist: st.artist, copyright: st.copyright }, 'Lucerna'));
        await fsp.writeFile(dest, buf);
      } else if (fmt === 'tiff') {
        await s.toColourspace('rgb16').withIccProfile('srgb').tiff({ compression: 'lzw', predictor: 'horizontal' }).toFile(dest);
      } else if (fmt === 'png') {
        await s.toColourspace(opt.png16 ? 'rgb16' : 'srgb').withIccProfile('srgb').png({ compressionLevel: 6 }).toFile(dest);
      } else if (fmt === 'webp') {
        await s.toColourspace('srgb').withIccProfile('srgb').webp({ quality: +opt.quality || 90 }).toFile(dest);
      } else if (fmt === 'avif') {
        await s.toColourspace('srgb').withIccProfile('srgb').avif({ quality: +opt.quality || 70, effort: 2 }).toFile(dest);
      }
      results.push({ path: it.path, ok: true, dest, warnings: warnings.length ? warnings : undefined });
      report('fertig', { dest, warnings: warnings.length ? warnings : undefined });
    } catch (e) {
      results.push({ path: it.path, ok: false, error: e.message });
      report('fehler', { error: e.message });
    }
  }
  return results;
}


// ------------------------------------------------------------ Aussortieren (verschieben statt löschen)
async function moveFiles(paths, subfolder) {
  const moved = [];
  for (const p of paths) {
    const dir = path.join(path.dirname(p), subfolder || 'Aussortiert');
    await fsp.mkdir(dir, { recursive: true });
    let dest = uniquePath(path.join(dir, path.basename(p)));
    try {
      await fsp.rename(p, dest);
    } catch (e) {
      if (e.code !== 'EXDEV') { moved.push({ from: p, error: e.message }); continue; }
      await fsp.copyFile(p, dest); await fsp.unlink(p);
    }
    // Bearbeitungsdatei mitnehmen
    if (fs.existsSync(p + SIDE_EXT)) await fsp.rename(p + SIDE_EXT, dest + SIDE_EXT).catch(() => {});
    if (fs.existsSync(p + OLD_SIDE_EXT)) await fsp.rename(p + OLD_SIDE_EXT, dest + OLD_SIDE_EXT).catch(() => {});
    moved.push({ from: p, to: dest });
  }
  return moved;
}
async function restoreFiles(list) {
  const out = [];
  for (const m of list || []) {
    if (!m.to || !m.from) continue;
    try {
      const dest = fs.existsSync(m.from) ? uniquePath(m.from) : m.from;
      await fsp.rename(m.to, dest);
      if (fs.existsSync(m.to + SIDE_EXT)) await fsp.rename(m.to + SIDE_EXT, dest + SIDE_EXT).catch(() => {});
      if (fs.existsSync(m.to + OLD_SIDE_EXT)) await fsp.rename(m.to + OLD_SIDE_EXT, dest + OLD_SIDE_EXT).catch(() => {});
      out.push({ from: m.to, to: dest });
    } catch (e) { out.push({ from: m.to, error: e.message }); }
  }
  return out;
}

// ------------------------------------------------------------ Import (Speicherkarte → NAS)
async function findCards() {
  const drives = await listDrives();
  const out = [];
  for (const d of drives) {
    for (const sub of ['DCIM', 'PRIVATE/M4ROOT']) {
      const p = path.join(d.path, sub);
      try { if ((await fsp.stat(p)).isDirectory()) { out.push({ name: d.name, path: path.join(d.path, 'DCIM') }); break; } } catch (_) {}
    }
  }
  return out.filter((x) => fs.existsSync(x.path));
}
async function walk(dir, out, depth = 0) {
  if (depth > 6) return out;
  const ents = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of ents) {
    if (e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out, depth + 1);
    else if (e.isFile() && kindOf(e.name)) out.push(p);
  }
  return out;
}
const pad2 = (n) => String(n).padStart(2, '0');
function folderFor(date, pattern, label) {
  const d = new Date(date), Y = d.getFullYear(), M = pad2(d.getMonth() + 1), D = pad2(d.getDate());
  const day = `${Y}-${M}-${D}` + (label ? ' ' + label.replace(/[\\/:*?"<>|]/g, '_') : '');
  if (pattern === 'Y/Y-M-D') return path.join(String(Y), day);
  if (pattern === 'Y/M') return path.join(String(Y), M);
  if (pattern === 'flat') return label ? label.replace(/[\\/:*?"<>|]/g, '_') : '';
  return day; // 'Y-M-D'
}
/** Prüft, was importiert würde (inkl. bereits vorhandener Dateien). */
async function scanImport(opt) {
  const files = await walk(opt.source, []);
  const items = await mapLimit(files, 8, async (p) => {
    const st = await fsp.stat(p);
    const info = await exif.readFileInfoAsync(p);
    const date = parseExifDate(info.meta.dateTaken) || st.mtimeMs;
    return { path: p, name: path.basename(p), size: st.size, date, kind: kindOf(p), ext: extOf(p) };
  });
  // RAW+JPEG: optional nur RAW
  let list = items;
  if (opt.rawOnly) {
    const raws = new Set(items.filter((i) => i.kind === 'raw').map((i) => path.join(path.dirname(i.path), i.name.replace(/\.[^.]+$/, '')).toLowerCase()));
    list = items.filter((i) => i.kind === 'raw' || !raws.has(path.join(path.dirname(i.path), i.name.replace(/\.[^.]+$/, '')).toLowerCase()));
  }
  for (const it of list) {
    it.destDir = path.join(opt.target, folderFor(it.date, opt.pattern, opt.label));
    const dest = path.join(it.destDir, it.name);
    it.dest = dest;
    try { const st = await fsp.stat(dest); it.exists = st.size === it.size; it.conflict = !it.exists; } catch (_) { it.exists = false; }
  }
  const days = {};
  for (const it of list) { const k = folderFor(it.date, 'Y-M-D', ''); days[k] = (days[k] || 0) + 1; }
  return { items: list, total: list.length, newCount: list.filter((i) => !i.exists).length, bytes: list.filter((i) => !i.exists).reduce((a, b) => a + b.size, 0), days };
}
async function runImport(items, onProgress) {
  let done = 0, copied = 0, skipped = 0, bytes = 0; const errors = [], dirs = new Set();
  const total = items.length;
  for (const it of items) {
    try {
      if (it.exists) { skipped++; }
      else {
        await fsp.mkdir(it.destDir, { recursive: true });
        let dest = it.dest;
        if (fs.existsSync(dest)) {
          const st = await fsp.stat(dest);
          if (st.size === it.size) { skipped++; done++; continue; }
          dest = uniquePath(dest);
        }
        const part = dest + '.lucerna-part';
        await fsp.copyFile(it.path, part);
        const a = await fsp.stat(part);
        if (a.size !== it.size) { await fsp.unlink(part).catch(() => {}); throw new Error('Kopie unvollständig'); }
        await fsp.rename(part, dest);
        // Aufnahmezeit als Dateidatum übernehmen
        const t = new Date(it.date); await fsp.utimes(dest, t, t).catch(() => {});
        copied++; bytes += it.size; dirs.add(it.destDir);
      }
    } catch (e) { errors.push({ file: it.path, error: e.message }); }
    done++;
    if (onProgress) onProgress({ done, total, copied, skipped, file: it.name });
  }
  return { copied, skipped, errors, bytes, dirs: Array.from(dirs).sort() };
}


// ------------------------------------------------------------ Speichern als (Formatumwandlung)
/**
 * paths: Dateien, opt: { format: 'png'|'jpeg'|'webp'|'tiff'|'avif', quality, applyEdits, target: 'same'|'folder', folder }
 * Fotos ohne Bearbeitung (oder mit applyEdits=false) werden direkt umgewandelt,
 * EXIF und Farbprofil bleiben erhalten, 16 Bit bleibt bei PNG/TIFF erhalten.
 * RAW-Dateien und bearbeitete Fotos (mit applyEdits) laufen über die Entwicklung.
 */
async function convertImages(paths, opt, onProgress) {
  const results = [];
  const fmt = opt.format || 'png', q = +opt.quality || (fmt === 'avif' ? 70 : 90);
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i];
    const report = (phase, extra) => onProgress && onProgress(Object.assign({ index: i, total: paths.length, file: p, phase }, extra || {}));
    try {
      report('laden');
      const kind = kindOf(p);
      const sc = hasSide(p) ? await readSidecar(p) : {};
      const edited = !!(sc.settings && !P.isDefault(sc.settings, kind === 'raw'));
      if (kind === 'raw' || (opt.applyEdits && edited)) {
        const r = await exportImages([{ path: p, settings: opt.applyEdits ? undefined : {} }], {
          format: fmt, quality: q, target: opt.target === 'folder' ? 'folder' : 'same', folder: opt.folder,
          naming: 'original', resize: { mode: 'none' }, metadata: 'all', png16: true, outputSharpen: false
        });
        if (!r[0].ok) throw new Error(r[0].error);
        results.push(r[0]); report('fertig', { dest: r[0].dest });
        continue;
      }
      report('speichern');
      const dir = opt.target === 'folder' && opt.folder ? opt.folder : path.dirname(p);
      await fsp.mkdir(dir, { recursive: true });
      const dest = uniquePath(path.join(dir, path.basename(p).replace(/\.[^.]+$/, '') + FORMAT_EXT[fmt]));
      const meta = await sharp(p, { animated: false, limitInputPixels: false }).metadata();
      const deep = meta.depth === 'ushort';
      const grey = meta.space === 'b-w' || meta.space === 'grey16';
      let s = sharp(p, { animated: false, limitInputPixels: false }).rotate().keepMetadata();
      if (fmt === 'jpeg') s = s.flatten({ background: '#ffffff' }).toColourspace('srgb').jpeg({ quality: q, mozjpeg: true, chromaSubsampling: q >= 90 ? '4:4:4' : '4:2:0' });
      else if (fmt === 'png') { if (deep) s = s.toColourspace(grey ? 'grey16' : 'rgb16'); s = s.png({ compressionLevel: 6 }); }
      else if (fmt === 'tiff') { if (deep) s = s.toColourspace(grey ? 'grey16' : 'rgb16'); s = s.tiff({ compression: 'lzw', predictor: 'horizontal' }); }
      else if (fmt === 'webp') s = s.webp({ quality: q, lossless: !!opt.lossless });
      else if (fmt === 'avif') s = s.avif({ quality: q, effort: 2 });
      await s.toFile(dest);
      const st = await fsp.stat(p).catch(() => null);
      if (st) await fsp.utimes(dest, st.atime, st.mtime).catch(() => {});
      results.push({ path: p, ok: true, dest }); report('fertig', { dest });
    } catch (e) {
      results.push({ path: p, ok: false, error: e.message }); report('fehler', { error: e.message });
    }
  }
  return results;
}

// ------------------------------------------------------------ Zusammenführen: Fokus-Stacking / HDR
// Ergebnis: neue 16-Bit-TIFF neben dem Referenzfoto („…-Fokus.tif“ bzw. „…-HDR.tif“)
let mergeBusy = false;
async function mergeImages(paths, opt, onProgress) {
  if (mergeBusy) throw Object.assign(new Error('Es läuft bereits eine Zusammenführung.'), { code: 'BUSY' });
  const mode = opt.mode === 'hdr' ? 'hdr' : 'focus';
  if (!paths || paths.length < 2) throw new Error('Bitte mindestens zwei Fotos auswählen.');
  if (paths.length > 40) throw new Error('Höchstens 40 Fotos auf einmal.');
  mergeBusy = true;
  const total = paths.length + 2;
  const report = (step, phase, extra) => onProgress && onProgress(Object.assign({ step, total, phase }, extra || {}));
  const worker = new Worker(path.join(__dirname, 'merge-worker.js'));
  try {
    // Aufnahmedaten lesen, Referenz bestimmen (Fokus: mittleres Foto, HDR: mittlere Belichtung)
    const infos = await Promise.all(paths.map(async (p) => ({ path: p, meta: (await exif.readFileInfoAsync(p).catch(() => ({ meta: {} }))).meta || {} })));
    infos.forEach((f) => { f.ev = merge.exifBrightness(f.meta); });
    let order = infos.slice();
    if (mode === 'hdr' && infos.every((f) => f.ev != null)) order.sort((a, b) => a.ev - b.ev);
    const ref = order[(order.length - 1) >> 1];
    const darkest = mode === 'hdr' && infos.every((f) => f.ev != null) ? order[0] : null;
    order = [ref, ...order.filter((f) => f !== ref)];
    let W = 0, H = 0, refRaw = false, sab = null;
    const aligns = [];
    for (let i = 0; i < order.length; i++) {
      const f = order[i];
      report(i, 'laden', { file: f.path, index: i, count: order.length });
      const sc = hasSide(f.path) ? await readSidecar(f.path) : {};
      const isRaw = kindOf(f.path) === 'raw';
      const lens = Object.assign(P.normalize(sc.settings || {}, isRaw).lens, { persp: null }); // Perspektive nicht beim Zusammenfügen
      let img = await loadLinear(f.path, { long: opt.half ? 4800 : 0, allowFallback: false });
      if (needsCorr(img, lens)) img = await correctLensParallel(img, lens);
      if (i === 0) {
        W = img.w; H = img.h; refRaw = img.isRaw;
        await runWorker(worker, { cmd: 'init', mode, w: W, h: H });
      } else if (img.w !== W || img.h !== H) {
        throw new Error(`„${path.basename(f.path)}“ hat eine andere Größe (${img.w} × ${img.h}) als das Referenzfoto (${W} × ${H}).`);
      }
      if (!sab) sab = new SharedArrayBuffer(W * H * 6); // ein Puffer für alle Fotos
      new Uint16Array(sab).set(img.data); img = null;
      report(i, mode === 'hdr' ? 'verrechnen' : 'ausrichten', { file: f.path, index: i, count: order.length });
      const kExif = f.ev != null && ref.ev != null ? Math.pow(2, f.ev - ref.ev) : null;
      const r = await runWorker(worker, { cmd: 'add', sab, isRef: i === 0, align: opt.align !== false, floor: darkest === f ? 1e-4 : 0, kExif });
      aligns.push(Object.assign({ file: path.basename(f.path) }, r.align));
    }
    report(order.length, 'fertigstellen');
    const fin = await runWorker(worker, { cmd: 'finish' });
    sab = null;
    await worker.terminate().catch(() => {}); // Speicher des Workers sofort freigeben
    const merged = { w: W, h: H, isRaw: mode === 'focus' && refRaw, data: new Uint16Array(fin.sab) };
    // Grundentwicklung (wie beim Öffnen ohne Bearbeitung), damit die TIFF wie gewohnt aussieht
    const look = P.defaults(merged.isRaw);
    look.sharpen = 0;
    const out = await processFull(merged, look);
    report(order.length + 1, 'speichern');
    const dest = uniquePath(path.join(path.dirname(ref.path), path.basename(ref.path).replace(/\.[^.]+$/, '') + (mode === 'hdr' ? '-HDR' : '-Fokus') + '.tif'));
    await sharp(out.data, { raw: { width: out.w, height: out.h, channels: 3 }, limitInputPixels: false })
      .toColourspace('rgb16').withIccProfile('srgb').tiff({ compression: 'lzw', predictor: 'horizontal' }).toFile(dest);
    const st = await fsp.stat(ref.path).catch(() => null);
    if (st) await fsp.utimes(dest, st.atime, st.mtime).catch(() => {});
    report(total, 'fertig', { dest });
    return { ok: true, dest, ref: ref.path, aligns };
  } finally {
    mergeBusy = false;
    worker.terminate().catch(() => {});
  }
}

// ------------------------------------------------------------ KI-Auswahl (lokal)
async function aiStatus() { return ai.status(); }
async function aiDownloadModel(onProgress) { return ai.downloadModel(onProgress); }
const validBox = (b) => b && b.w > 0.003 && b.h > 0.003;
// box (optional): Rahmen, in dem das Motiv gesucht wird (normiert 0…1)
async function aiSubject(file, lensFlags, box, sessionOverride) {
  const img = await loadPreview(file, lensFlags);
  if (!validBox(box)) return ai.detectSubject(img, sessionOverride);
  const crop = P.cropLinear(img, P.expandBox(box, 0.1));
  const m = await ai.detectSubject(crop, sessionOverride);
  return P.placeMaskInBox(P.decodeMaskGrid(m), crop.rect, box, img.w / img.h);
}
async function aiSky(file, lensFlags, box) {
  const img = await loadPreview(file, lensFlags);
  const m = P.detectSky(img.data, img.w, img.h, img.isRaw);
  if (!m) { const e = new Error(validBox(box) ? 'In diesem Bereich wurde kein Himmel erkannt.' : 'Auf diesem Foto wurde kein Himmel erkannt.'); e.code = 'NO_SKY'; throw e; }
  if (!validBox(box)) return m;
  return P.placeMaskInBox(P.decodeMaskGrid(m), { x: 0, y: 0, w: 1, h: 1 }, box, img.w / img.h);
}

// ------------------------------------------------------------ Objektivprofile aktualisieren (ab 1.9.5)
// Nur auf Knopfdruck in den Einstellungen – sonst geht Lucerna nicht ins Internet.
function lensDbChanged() {
  lensfun.reload();
  lensResolved.clear(); correctedCache.clear(); previewCache.clear(); fullCache = { key: null, p: null };
}
function lensDbInfo() { return lensfun.info(); }
async function lensDbUpdate(progress) {
  const r = await require('./lensfun-update').update(dataDir, progress);
  lensDbChanged();
  return Object.assign(r, lensfun.info());
}
function lensDbReset() { lensfun.resetToBuiltin(); lensDbChanged(); return lensfun.info(); }

module.exports = {
  layerImage, renderLayer, applyLayers,
  lensDbInfo, lensDbUpdate, lensDbReset,
  convertImages, mergeImages, lensSearch,
  moveFiles, restoreFiles, findCards, scanImport, runImport,
  aiStatus, aiDownloadModel, aiSubject, aiSky,
  init, status, getSettings, saveSettings, getPresets, savePresets,
  listFolder, listDrives, readSidecar, writeSidecar,
  getThumbFile, saveEditedThumb, clearCache,
  loadPreview, loadRegion, exportImages, kindOf, getMetaBatch, negAnalyze, negPickBase,
  _loadLinear: loadLinear, _processFull: processFull
};
