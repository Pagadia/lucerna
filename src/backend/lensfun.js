'use strict';
// Lucerna – Objektivprofile aus der Lensfun-Datenbank
// (https://lensfun.github.io, Daten unter CC BY-SA 3.0)
//
// Wandelt die Lensfun-Modelle (Verzeichnung ptlens/poly3/poly5, Farbsäume linear/poly3,
// Vignettierung pa) in die gleichen radialen Korrekturtabellen um, die Lucerna auch für die
// Sony-Kameradaten verwendet (Radius 0…1 = Bildmitte…Bildecke).

const path = require('path');
const fs = require('fs');

const HALF_DIAG_FF = Math.hypot(36, 24) / 2; // halbe Diagonale Kleinbild in mm
let DB = null;
let userDir = null; // Benutzerordner: dort liegt ggf. eine von Hand aktualisierte Datenbank
const BUILTIN = path.join(__dirname, 'data', 'lensfun.json');
const userFile = () => (userDir ? path.join(userDir, 'lensfun.json') : null);

function load() {
  // Aktualisierte Fassung bevorzugen – aber nur, wenn sie vollständig ist und nicht älter als die
  // eingebaute (z. B. nach einem Lucerna-Update mit neuerer Datenbank)
  const b = JSON.parse(fs.readFileSync(BUILTIN, 'utf8'));
  b.origin = 'eingebaut';
  const uf = userFile();
  if (uf && fs.existsSync(uf)) {
    try {
      const u = JSON.parse(fs.readFileSync(uf, 'utf8'));
      const uDate = (u.updated && (u.updated.date || u.updated.at)) || '';
      const bDate = (b.stand && b.stand.date) || '';
      if (u && Array.isArray(u.lenses) && u.lenses.length >= 1000 && Array.isArray(u.cameras) && (!bDate || uDate.slice(0, 10) >= bDate)) {
        u.origin = 'aktualisiert'; return u;
      }
    } catch (_) {}
  }
  return b;
}
function setDir(dir) { userDir = dir; DB = null; }
function reload() { DB = null; }
function info() {
  const D = db();
  const st = D.origin === 'aktualisiert' ? D.updated || {} : D.stand || {};
  return { origin: D.origin, lenses: D.lenses.length, cameras: D.cameras.length, date: st.date || '', commit: st.commit || '', at: st.at || '' };
}
function resetToBuiltin() { const uf = userFile(); if (uf) try { fs.rmSync(uf, { force: true }); } catch (_) {} DB = null; }

function db() {
  if (!DB) {
    const raw = load();
    raw.lenses.forEach((l) => { l.id = l.m + '|' + l.n; l.tok = tokens(l.m + ' ' + l.n); });
    raw.camIndex = new Map();
    for (const c of raw.cameras) raw.camIndex.set(norm(c[0]) + '|' + norm(c[1]), { maker: c[0], model: c[1], mount: c[2], cf: c[3] });
    DB = raw;
  }
  return DB;
}

// ------------------------------------------------------------------ Zuordnung
function norm(s) { return String(s || '').toLowerCase().replace(/corporation|company|co\.,? ?ltd\.?|optical|imaging|digital solutions/g, '').replace(/[^a-z0-9]+/g, ''); }
function tokens(s) {
  let t = String(s || '').toLowerCase()
    .replace(/f\s*\/\s*/g, 'f').replace(/1:(\d)/g, 'f$1').replace(/(\d),(\d)/g, '$1.$2')
    .replace(/[()[\]{},;:"'|+]/g, ' ')
    .replace(/(\d)\s*mm/g, '$1 ')                         // "mm" weglassen: "18-55mmF2.8" → "18-55 F2.8"
    .replace(/([a-z]{2,}|[a-eg-z]|[a-z]\.)(\d)/g, '$1 $2') // "RF24", "XF18", "M.12" → getrennt (aber "f2.8" bleibt)
    .replace(/(\d)([a-z]{1,3})\b/g, '$1 $2');              // "f4L" → "f4 l"
  return t.split(/[\s/]+/).map((x) => x.replace(/\.$/, '')).filter((x) => x && x !== '-');
}
const isNum = (t) => /\d/.test(t);

function camera(meta) {
  const D = db();
  if (!meta || !meta.make) return null;
  return D.camIndex.get(norm(meta.make) + '|' + norm(meta.model)) || null;
}
function cropFactor(meta) {
  const c = camera(meta);
  if (c) return c.cf;
  if (meta && meta.focal35 && meta.focalLength) return meta.focal35 / meta.focalLength;
  return null;
}

// Punktzahl: alle Zahlen-Merkmale des EXIF-Namens (Brennweite, Blende) müssen passen
function score(exifTok, lens, cam) {
  const lt = new Set(lens.tok);
  let hit = 0, miss = 0;
  for (const t of exifTok) {
    if (lt.has(t)) hit += isNum(t) ? 3 : 1;
    else if (isNum(t)) miss++;
    else hit -= 1; // Namensteile (z. B. „RXD“, „III“), die im Profil fehlen
  }
  if (miss > 0 || hit === 0) return 0;
  // Zahlen im Profil, die im EXIF-Namen fehlen (z. B. falsche Brennweite) bestrafen
  const et = new Set(exifTok);
  let extra = 0;
  for (const t of lens.tok) if (isNum(t) && !et.has(t)) extra++;
  let s = hit - extra * 2 - (lens.tok.length - hit) * 0.05;
  if (cam && cam.mount && lens.mt.includes(cam.mount)) s += 2;
  return s;
}
function findLens(meta) {
  if (!meta || !meta.lens || !meta.focalLength) return null;
  const D = db(), cam = camera(meta);
  let name = String(meta.lens).trim();
  if (meta.lensMake && !name.toLowerCase().includes(String(meta.lensMake).toLowerCase())) name = meta.lensMake + ' ' + name;
  const et = tokens(name);
  let best = null, bs = 0;
  for (const l of D.lenses) {
    const s = score(et, l, cam);
    if (s > bs) { bs = s; best = l; }
  }
  return bs >= 6 ? best : null;
}
function byId(id) { return db().lenses.find((l) => l.id === id) || null; }

// Liste für die Auswahl: passende zuerst, dann Text-Suche
function search(query, meta, limit = 80) {
  const D = db(), cam = camera(meta);
  const q = tokens(query || '');
  const out = [];
  for (const l of D.lenses) {
    let s = 0;
    if (q.length) {
      const hay = (l.m + ' ' + l.n).toLowerCase();
      if (!q.every((t) => hay.replace(/f\/\s*/g, 'f').includes(t))) continue;
      s = 1;
    }
    if (cam && cam.mount && l.mt.includes(cam.mount)) s += 2;
    if (meta && meta.lens) s += Math.max(0, score(tokens(meta.lens), l, cam)) / 10;
    out.push({ s, l });
  }
  out.sort((a, b) => b.s - a.s || a.l.id.localeCompare(b.l.id));
  return out.slice(0, limit).map(({ l }) => ({ id: l.id, name: lensName(l), mount: l.mt.join(', '), what: what(l) }));
}
function lensName(l) { return l.n.toLowerCase().startsWith(l.m.toLowerCase()) ? l.n : l.m + ' ' + l.n; }
function what(l) { return [l.d ? 'Verzeichnung' : '', l.v ? 'Vignettierung' : '', l.t ? 'Farbsäume' : ''].filter(Boolean).join(', '); }

// ------------------------------------------------------------------ Interpolation
function interpFocal(list, f, len) {
  if (!list || !list.length) return null;
  const s = list.slice().sort((a, b) => a[0] - b[0]);
  if (f <= s[0][0]) return s[0];
  if (f >= s[s.length - 1][0]) return s[s.length - 1];
  for (let i = 0; i < s.length - 1; i++) {
    const a = s[i], b = s[i + 1];
    if (f >= a[0] && f <= b[0]) {
      if (a[1] !== b[1]) return f - a[0] < b[0] - f ? a : b; // verschiedene Modelle: nächstes nehmen
      const t = (f - a[0]) / (b[0] - a[0]), o = [f, a[1]];
      for (let k = 2; k < len; k++) o.push(a[k] + (b[k] - a[k]) * t);
      return o;
    }
  }
  return s[0];
}
function interpVig(list, f, ap) {
  if (!list || !list.length) return null;
  // je Brennweite und Blende den Eintrag mit der größten Entfernung (≈ unendlich)
  const best = new Map();
  for (const v of list) { const k = v[0] + '|' + v[1]; const o = best.get(k); if (!o || v[2] > o[2]) best.set(k, v); }
  const byF = new Map();
  for (const v of best.values()) { if (!byF.has(v[0])) byF.set(v[0], []); byF.get(v[0]).push(v); }
  const atF = (arr) => { // über die Blende interpolieren (in Blendenstufen)
    arr.sort((a, b) => a[1] - b[1]);
    const L = Math.log2(ap || arr[0][1]);
    if (L <= Math.log2(arr[0][1])) return arr[0].slice(3);
    const last = arr[arr.length - 1];
    if (L >= Math.log2(last[1])) return last.slice(3);
    for (let i = 0; i < arr.length - 1; i++) {
      const a = arr[i], b = arr[i + 1], la = Math.log2(a[1]), lb = Math.log2(b[1]);
      if (L >= la && L <= lb) { const t = (L - la) / (lb - la); return [0, 1, 2].map((k) => a[3 + k] + (b[3 + k] - a[3 + k]) * t); }
    }
    return arr[0].slice(3);
  };
  const fs_ = Array.from(byF.keys()).sort((a, b) => a - b);
  if (f <= fs_[0]) return atF(byF.get(fs_[0]));
  if (f >= fs_[fs_.length - 1]) return atF(byF.get(fs_[fs_.length - 1]));
  for (let i = 0; i < fs_.length - 1; i++) {
    if (f >= fs_[i] && f <= fs_[i + 1]) {
      const t = (f - fs_[i]) / (fs_[i + 1] - fs_[i]), a = atF(byF.get(fs_[i])), b = atF(byF.get(fs_[i + 1]));
      return a.map((x, k) => x + (b[k] - x) * t);
    }
  }
  return atF(byF.get(fs_[0]));
}

// ------------------------------------------------------------------ Tabellen
// Liefert { lf: { n, dist, caR, caB, vig }, name, source } für Lucernas correctLens
function tables(lens, meta, w, h) {
  if (!lens) return null;
  const f = (meta && meta.focalLength) || (lens.d && lens.d[0][0]) || 50;
  const ap = (meta && meta.fNumber) || 8;
  const cfImg = cropFactor(meta) || lens.cf || 1;
  const cfCal = lens.cf || 1, arCal = lens.ar || 1.5;
  const halfDiagImg = HALF_DIAG_FF / cfImg;                                  // mm
  const halfShortCal = (HALF_DIAG_FF * 2 / cfCal) / Math.sqrt(1 + arCal * arCal) / 2; // Hugin: r = 1
  const halfDiagCal = HALF_DIAG_FF / cfCal;                                  // pa: r = 1
  const D = interpFocal(lens.d, f, 5), T = interpFocal(lens.t, f, 8), V = interpVig(lens.v, f, ap);
  const n = 65, dist = new Array(n), caR = new Array(n), caB = new Array(n), vig = new Array(n);
  for (let i = 0; i < n; i++) {
    const mm = (i / (n - 1)) * halfDiagImg;
    const rh = mm / halfShortCal, rv = mm / halfDiagCal;
    let d = 1;
    if (D) {
      if (D[1] === 'pt') { const [, , a, b, c] = D; d = a * rh * rh * rh + b * rh * rh + c * rh + 1 - a - b - c; }
      else if (D[1] === 'p3') { const k1 = D[2]; d = 1 - k1 + k1 * rh * rh; }
      else if (D[1] === 'p5') { const k1 = D[2], k2 = D[3]; d = 1 + k1 * rh * rh + k2 * rh * rh * rh * rh; }
    }
    let cr = 1, cb = 1;
    if (T) {
      if (T[1] === 'lin') { cr = T[2]; cb = T[3]; }
      else if (T[1] === 'p3') { const [, , vr, crr, br, vb, cbb, bb] = T; cr = br * rh * rh + crr * rh + vr; cb = bb * rh * rh + cbb * rh + vb; }
    }
    let g = 1;
    if (V) { const [k1, k2, k3] = V, r2 = rv * rv; const fac = 1 + k1 * r2 + k2 * r2 * r2 + k3 * r2 * r2 * r2; g = fac > 0.05 ? 1 / fac : 20; }
    dist[i] = d; caR[i] = cr; caB[i] = cb; vig[i] = g;
  }
  return {
    lf: { n, dist: D ? dist : null, caR: T ? caR : null, caB: T ? caB : null, vig: V ? vig : null },
    name: lensName(lens), source: 'lensfun', what: what(lens), crop: cfImg
  };
}

module.exports = { findLens, byId, search, tables, cropFactor, setDir, reload, info, resetToBuiltin, _db: db };
