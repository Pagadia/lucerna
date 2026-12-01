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

// PPM (P6, 16 Bit, Big Endian) → { w, h, data: Uint16Array (RGB, Little Endian) }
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
  if (magic !== 'P6' || !w || !h) throw new Error('Unerwartete Ausgabe von LibRaw (kein PPM-Bild)');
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

/**
 * RAW entwickeln.
 * mode 'half': halbe Auflösung (schnell, für Vorschau)
 * mode 'full': volle Auflösung (Export, 1:1)
 */
function decode(file, mode = 'full') {
  return limit(async () => {
    const exe = findDcraw();
    if (!exe) { const e = new Error('LibRaw (dcraw_emu) wurde nicht gefunden.'); e.code = 'NO_LIBRAW'; throw e; }
    const args = ['-4', '-o', '1', '-w', '-H', '0'];
    if (mode === 'half') args.push('-h'); else args.push('-q', '3');
    let lastErr = '';
    const tryStdout = async () => {
      const r = await runDcraw(exe, [...args, '-Z', '-'], file);
      lastErr = r.err || lastErr;
      if (r.out.length > 20 && r.out[0] === 0x50 && r.out[1] === 0x36) return parsePPM(r.out, true);
      return null;
    };
    const tryFile = async (outPath, extraArgs) => {
      try { fs.unlinkSync(outPath); } catch (_) {}
      const r = await runDcraw(exe, [...args, ...extraArgs], file);
      lastErr = r.err || lastErr;
      if (!fs.existsSync(outPath)) return null;
      try { return parsePPM(fs.readFileSync(outPath), true); } finally { fs.unlink(outPath, () => {}); }
    };
    const tmp = path.join(os.tmpdir(), `lucerna-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.ppm`);
    // Unter Windows zuerst in eine temporäre Datei (stdout kann dort Binärdaten verfälschen)
    const attempts = process.platform === 'win32'
      ? [() => tryFile(tmp, ['-Z', tmp]), tryStdout]
      : [tryStdout, () => tryFile(tmp, ['-Z', tmp])];
    // letzter Ausweg: Standardausgabe neben der Datei (wird sofort wieder gelöscht)
    attempts.push(() => tryFile(file + '.ppm', []));
    for (const a of attempts) {
      try { const r = await a(); if (r) return r; } catch (e) { lastErr = e.message; }
    }
    const msg = String(lastErr || '').trim().split(/\r?\n/).filter(Boolean).pop() || 'unbekannter Fehler';
    throw new Error('LibRaw konnte die Datei nicht öffnen: ' + msg);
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

module.exports = { RAW_EXT, configure, findDcraw, resetCache, decode, parsePPM, version };
