'use strict';
/*
 * Lucerna – RAW-Entwicklung über LibRaw (dcraw_emu)
 * Liefert lineares 16-Bit-RGB (sRGB-Primärfarben, Kamera-Weißabgleich).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const RAW_EXT = new Set(['arw', 'srf', 'sr2', 'cr2', 'cr3', 'crw', 'nef', 'nrw', 'raf', 'orf', 'rw2', 'pef', 'dng', 'srw', 'x3f', 'rwl', 'iiq', '3fr', 'erf', 'mef', 'mos', 'kdc', 'dcr']);

let configuredPath = null;
let resourcesDir = null;
function configure(opts) {
  if (opts.dcrawPath !== undefined) configuredPath = opts.dcrawPath || null;
  if (opts.resourcesDir) resourcesDir = opts.resourcesDir;
}

function exeName() { return process.platform === 'win32' ? 'dcraw_emu.exe' : 'dcraw_emu'; }

function candidates() {
  const list = [];
  if (configuredPath) list.push(configuredPath);
  if (process.env.LUCERNA_DCRAW) list.push(process.env.LUCERNA_DCRAW);
  const plat = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux';
  for (const base of [resourcesDir, path.join(__dirname, '..', '..')].filter(Boolean)) {
    list.push(path.join(base, 'vendor', 'libraw', plat, exeName()));
    list.push(path.join(base, 'libraw', exeName()));
  }
  if (process.platform === 'darwin') list.push('/opt/homebrew/bin/dcraw_emu', '/usr/local/bin/dcraw_emu');
  if (process.platform === 'linux') list.push('/usr/bin/dcraw_emu', '/usr/local/bin/dcraw_emu');
  return list;
}

let cached;
function findDcraw() {
  if (cached !== undefined && cached && fs.existsSync(cached)) return cached;
  cached = null;
  for (const c of candidates()) if (c && fs.existsSync(c)) { cached = c; break; }
  if (!cached) {
    try {
      const cmd = process.platform === 'win32' ? 'where' : 'which';
      const out = execFileSync(cmd, [exeName()], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).split(/\r?\n/)[0].trim();
      if (out && fs.existsSync(out)) cached = out;
    } catch (_) {}
  }
  return cached;
}
function resetCache() { cached = undefined; }

// PPM (P6, Farbe) oder PGM (P5, Graustufen, z. B. Schwarzweiß-Scans als DNG),
// 8 oder 16 Bit (Big Endian) → { w, h, data: Uint16Array (RGB, Little Endian) }
function parsePPM(buf, strict) {
  let pos = 0;
  const tokens = [];
  while (tokens.length < 4 && pos < buf.length) {
    while (pos < buf.length && /\s/.test(String.fromCharCode(buf[pos]))) pos++;
    if (buf[pos] === 0x23) { while (pos < buf.length && buf[pos] !== 0x0a) pos++; continue; }
    let s = '';
    while (pos < buf.length && !/\s/.test(String.fromCharCode(buf[pos]))) s += String.fromCharCode(buf[pos++]);
    tokens.push(s);
  }
  pos++; // genau ein Trennzeichen
  const [magic, ws, hs, ms] = tokens;
  const w = +ws, h = +hs, max = +ms;
  if ((magic !== 'P6' && magic !== 'P5') || !w || !h) throw new Error('Unerwartete Ausgabe von LibRaw (kein PPM-Bild)');
  if (magic === 'P5') {
    // Graustufen auf drei gleiche Kanäle verteilen
    const n1 = w * h, wide = max > 255, need = n1 * (wide ? 2 : 1);
    if (buf.length - pos < need || (strict && buf.length - pos !== need)) throw new Error('LibRaw-Ausgabe unvollständig oder beschädigt');
    const out = new Uint16Array(n1 * 3);
    for (let i = 0; i < n1; i++) {
      const v = wide ? (buf[pos + 2 * i] << 8) | buf[pos + 2 * i + 1] : buf[pos + i] * 257;
      out[3 * i] = out[3 * i + 1] = out[3 * i + 2] = v;
    }
    return { w, h, data: out };
  }
  const n = w * h * 3;
  if (max > 255) {
    const need = n * 2;
    if (buf.length - pos < need || (strict && buf.length - pos !== need)) throw new Error('LibRaw-Ausgabe unvollständig oder beschädigt');
    const out = new Uint16Array(n);
    const view = buf.subarray(pos, pos + need);
    for (let i = 0, j = 0; i < n; i++, j += 2) out[i] = (view[j] << 8) | view[j + 1];
    return { w, h, data: out };
  }
  const out = new Uint16Array(n);
  for (let i = 0; i < n; i++) out[i] = buf[pos + i] * 257;
  return { w, h, data: out };
}

let running = 0;
const queue = [];
function limit(fn) {
  return new Promise((res, rej) => {
    const go = () => { running++; fn().then(res, rej).finally(() => { running--; const n = queue.shift(); if (n) n(); }); };
    if (running < 2) go(); else queue.push(go);
  });
}

// LibRaw (dcraw_emu) kann unter Windows keine Pfade mit Sonderzeichen öffnen (°, Umlaute, ß …).
// Dann arbeitet es auf einem Verweis (oder notfalls einer Kopie) mit einfachem Namen.
const hasSpecial = (p) => /[^\x20-\x7e]/.test(p);
const needsAlias = (p) => process.platform === 'win32' && hasSpecial(p);
let _asciiDir = null;
function asciiDir() {
  if (_asciiDir) return _asciiDir;
  const cands = [os.tmpdir(), path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Lucerna-temp'), path.join(path.parse(os.tmpdir()).root || 'C:\\', 'Lucerna-temp')];
  for (const d of cands) {
    if (process.platform === 'win32' && hasSpecial(d)) continue;
    try { fs.mkdirSync(d, { recursive: true }); fs.accessSync(d, fs.constants.W_OK); return (_asciiDir = d); } catch (_) {}
  }
  return (_asciiDir = os.tmpdir());
}
const tmpName = (ext) => path.join(asciiDir(), `lucerna-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
function makeAlias(file) {
  const dst = tmpName((path.extname(file) || '.raw').replace(/[^\w.]/g, ''));
  try { fs.linkSync(file, dst); } catch (_) { fs.copyFileSync(file, dst); }
  return dst;
}

function runDcraw(exe, args, file) {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, [...args, file], { windowsHide: true });
    const chunks = []; let err = '';
    p.stdout.on('data', (c) => chunks.push(c));
    p.stderr.on('data', (c) => { err += c.toString(); });
    p.on('error', reject);
    p.on('close', (code) => resolve({ code, out: Buffer.concat(chunks), err }));
  });
}

// Hat die DNG nur fertige RGB-/Graustufen-Daten (LinearRaw, z. B. Scanner) statt Sensordaten (CFA)?
function dngIsLinear(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size, b8 = Buffer.alloc(8);
    fs.readSync(fd, b8, 0, 8, 0);
    const le = b8.toString('latin1', 0, 2) === 'II';
    const u16 = (b, o) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o)), u32 = (b, o) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
    const todo = [u32(b8, 4)], seen = new Set();
    let linear = false, cfa = false;
    while (todo.length && seen.size < 50) {
      const off = todo.shift();
      if (!off || off + 2 > size || seen.has(off)) continue;
      seen.add(off);
      const nb = Buffer.alloc(2); fs.readSync(fd, nb, 0, 2, off);
      const n = Math.min(u16(nb, 0), 500), e = Buffer.alloc(n * 12 + 4);
      fs.readSync(fd, e, 0, e.length, off + 2);
      let sub = 1, pi = 0;
      for (let i = 0; i < n; i++) {
        const tag = u16(e, i * 12), type = u16(e, i * 12 + 2), cnt = u32(e, i * 12 + 4);
        const val = type === 3 ? u16(e, i * 12 + 8) : u32(e, i * 12 + 8);
        if (tag === 254) sub = val;
        else if (tag === 262) pi = val;
        else if (tag === 330) { // SubIFDs
          if (cnt === 1) todo.push(val);
          else { const a = Buffer.alloc(Math.min(cnt, 20) * 4); fs.readSync(fd, a, 0, a.length, val); for (let k = 0; k < a.length / 4; k++) todo.push(u32(a, k * 4)); }
        }
      }
      if (sub === 0) { if (pi === 32803) cfa = true; else if (pi === 34892 || pi === 1 || pi === 2) linear = true; }
      todo.push(u32(e, n * 12));
    }
    return linear && !cfa;
  } catch (_) { return false; } finally { if (fd != null) try { fs.closeSync(fd); } catch (_) {} }
}
// Bild auf halbe Größe bringen (2×2 mitteln) – für lineare DNGs, bei denen LibRaw „-h“ ignoriert
function halve(d) {
  const W = d.w, w = Math.max(1, W >> 1), h = Math.max(1, d.h >> 1), out = new Uint16Array(w * h * 3), s = d.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = ((2 * y) * W + 2 * x) * 3, b = a + W * 3, j = (y * w + x) * 3;
    for (let c = 0; c < 3; c++) out[j + c] = (s[a + c] + s[a + 3 + c] + s[b + c] + s[b + 3 + c] + 2) >> 2;
  }
  return { w, h, data: out };
}

// Lineares DNG/TIFF über sharp (libtiff) lesen → { w, h, data } wie LibRaw
async function decodeLinearTiff(file, mode) {
  const sharp = require('sharp');
  const meta = await sharp(file, { limitInputPixels: false }).metadata();
  const eight = meta.depth === 'uchar' || meta.depth === 'char';
  let r;
  try {
    // „LinearRaw“ kennt libvips nicht als Farbraum → Kanäle unverändert übernehmen
    r = await sharp(file, { limitInputPixels: false }).pipelineColourspace('multiband').toColourspace('multiband').raw({ depth: 'ushort' }).toBuffer({ resolveWithObject: true });
  } catch (_) {
    r = await sharp(file, { limitInputPixels: false }).toColourspace('rgb16').raw({ depth: 'ushort' }).toBuffer({ resolveWithObject: true });
  }
  const { width: W, height: H, channels: C } = r.info;
  const src = new Uint16Array(r.data.buffer, r.data.byteOffset, r.data.length / 2);
  const step = 1, w = Math.max(1, Math.floor(W / step)), h = Math.max(1, Math.floor(H / step));
  const out = new Uint16Array(w * h * 3), k = eight && r.info.depth === 'ushort' && !(src.some((v) => v > 255)) ? 257 : 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = ((y * step) * W + x * step) * C, j = (y * w + x) * 3;
    if (C >= 3) { out[j] = src[i] * k; out[j + 1] = src[i + 1] * k; out[j + 2] = src[i + 2] * k; }
    else out[j] = out[j + 1] = out[j + 2] = src[i] * k;
  }
  return { w, h, data: out };
}

/**
 * RAW entwickeln.
 * mode 'half': halbe Auflösung (schnell, für Vorschau)
 * mode 'full': volle Auflösung (Export, 1:1)
 */
function decode(file, mode = 'full') {
  // Lineare DNGs (Scanner) haben keine Sensordaten – dort selbst verkleinern
  if (mode === 'half' && /\.dng$/i.test(file) && dngIsLinear(file)) return decode(file, 'full').then(halve);
  return limit(async () => {
    const exe = findDcraw();
    if (!exe) { const e = new Error('LibRaw (dcraw_emu) wurde nicht gefunden.'); e.code = 'NO_LIBRAW'; throw e; }
    const args = ['-4', '-o', '1', '-w', '-H', '0'];
    if (mode === 'half') args.push('-h'); else args.push('-q', '3');
    let lastErr = '';
    let alias = null;
    if (needsAlias(file)) try { alias = makeAlias(file); } catch (_) { /* dann normal versuchen */ }
    try {
    const src = alias || file;
    const tryStdout = async () => {
      const r = await runDcraw(exe, [...args, '-Z', '-'], src);
      lastErr = r.err || lastErr;
      if (r.out.length > 20 && r.out[0] === 0x50 && (r.out[1] === 0x36 || r.out[1] === 0x35)) return parsePPM(r.out, true);
      return null;
    };
    const tryFile = async (outPath, extraArgs) => {
      try { fs.unlinkSync(outPath); } catch (_) {}
      const r = await runDcraw(exe, [...args, ...extraArgs], src);
      lastErr = r.err || lastErr;
      if (!fs.existsSync(outPath)) return null;
      try { return parsePPM(fs.readFileSync(outPath), true); } finally { fs.unlink(outPath, () => {}); }
    };
    const tmp = tmpName('.ppm');
    // Unter Windows zuerst in eine temporäre Datei (stdout kann dort Binärdaten verfälschen)
    const attempts = process.platform === 'win32'
      ? [() => tryFile(tmp, ['-Z', tmp]), tryStdout]
      : [tryStdout, () => tryFile(tmp, ['-Z', tmp])];
    // letzter Ausweg: Standardausgabe neben der Datei (wird sofort wieder gelöscht)
    attempts.push(() => tryFile(src + '.ppm', []));
    attempts.push(() => tryFile(src + '.pgm', []));
    for (const a of attempts) {
      try { const r = await a(); if (r) return r; } catch (e) { lastErr = e.message; }
    }
    // DNG ohne Sensordaten (z. B. von Scannern wie Epson V600, VueScan, SilverFast):
    // falls LibRaw sie nicht lesen kann, als lineares TIFF einlesen
    if (/\.dng$/i.test(file)) {
      try { return await decodeLinearTiff(file, mode); } catch (e) { lastErr = lastErr || e.message; }
    }
    let msg = String(lastErr || '').trim().split(/\r?\n/).filter(Boolean).pop() || 'unbekannter Fehler';
    if (alias) msg = msg.split(alias).join(file);
    const e = new Error('LibRaw konnte die Datei nicht öffnen: ' + msg);
    e.code = /cannot open|input\/output|no such file|permission/i.test(msg) ? 'RAW_OPEN' : 'RAW_FORMAT';
    throw e;
    } finally { if (alias) fs.unlink(alias, () => {}); }
  });
}

function version() {
  const exe = findDcraw();
  if (!exe) return null;
  try {
    const out = execFileSync(exe, [], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 5000 });
    const m = out.match(/LibRaw[^\n]*?(\d+\.\d+[.\-\w]*)/); return m ? m[1] : 'unbekannt';
  } catch (e) {
    const txt = String((e.stdout || '') + (e.stderr || ''));
    const m = txt.match(/LibRaw[^\n]*?(\d+\.\d+[.\-\w]*)/);
    return m ? m[1] : 'unbekannt';
  }
}

module.exports = { RAW_EXT, configure, findDcraw, resetCache, decode, parsePPM, version, dngIsLinear };
