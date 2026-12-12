'use strict';
/*
 * Lucerna – Objektivprofile von Hand aktualisieren (ab 1.9.5)
 * Lädt NUR auf Knopfdruck die aktuellen Lensfun-XML-Dateien von GitHub, wandelt sie in das
 * kompakte Lucerna-Format um und legt sie im Benutzerordner ab. Es werden keine Fotos oder
 * sonstigen Daten gesendet – nur die öffentlichen Profil-Dateien abgerufen.
 * Lensfun: https://lensfun.github.io, Daten unter CC BY-SA 3.0.
 * © Daniel Grüssing
 */
const fs = require('fs');
const path = require('path');

const REPO = 'lensfun/lensfun';
const SOURCE = 'Lensfun-Datenbank (https://lensfun.github.io), Lizenz CC BY-SA 3.0';
const MIN_LENSES = 1000; // Schutz gegen halbe oder kaputte Downloads
// Ersatzliste der Profil-Dateien (Stand Dezember 2026), falls die GitHub-Schnittstelle
// gerade nichts liefert (z. B. Abfragegrenze erreicht oder Firmennetz)
const FALLBACK_FILES = [
  '6x6.xml', 'actioncams.xml', 'compact-canon.xml', 'compact-casio.xml', 'compact-fujifilm.xml',
  'compact-kodak.xml', 'compact-konica-minolta.xml', 'compact-leica.xml', 'compact-nikon.xml', 'compact-olympus.xml',
  'compact-panasonic.xml', 'compact-pentax.xml', 'compact-ricoh.xml', 'compact-samsung.xml', 'compact-sigma.xml',
  'compact-sony.xml', 'contax.xml', 'generic.xml', 'mil-canon.xml', 'mil-fujifilm.xml',
  'mil-hasselblad.xml', 'mil-leica.xml', 'mil-nikon.xml', 'mil-olympus.xml', 'mil-panasonic.xml',
  'mil-pentax.xml', 'mil-samsung.xml', 'mil-samyang.xml', 'mil-sigma.xml', 'mil-sony.xml',
  'mil-tamron.xml', 'mil-tokina.xml', 'mil-zeiss.xml', 'misc.xml', 'om-system.xml',
  'rf-leica.xml', 'slr-canon.xml', 'slr-hasselblad.xml', 'slr-konica-minolta.xml', 'slr-leica.xml',
  'slr-nikon.xml', 'slr-olympus.xml', 'slr-panasonic.xml', 'slr-pentax.xml', 'slr-ricoh.xml',
  'slr-samsung.xml', 'slr-samyang.xml', 'slr-schneider.xml', 'slr-sigma.xml', 'slr-soligor.xml',
  'slr-sony.xml', 'slr-tamron.xml', 'slr-tokina.xml', 'slr-ussr.xml', 'slr-vivitar.xml',
  'slr-zeiss.xml',
];

// ------------------------------------------------------------------ kleiner XML-Leser
// Die Lensfun-Dateien sind einfach aufgebaut; ein vollständiger XML-Parser ist nicht nötig.
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const dec = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e] != null ? ENT[e] : m));
function attrs(s) {
  const o = {}; const re = /([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g; let m;
  while ((m = re.exec(s))) o[m[1]] = dec(m[3] != null ? m[3] : m[4]);
  return o;
}
// Direkte Kind-Elemente eines Blocks (ohne Verschachtelung gleichnamiger Elemente – kommt in Lensfun nicht vor)
function children(body, tag) {
  const out = [];
  const re = new RegExp('<' + tag + '(\\s[^>]*?)?(/>|>([\\s\\S]*?)</' + tag + '\\s*>)', 'g');
  let m;
  while ((m = re.exec(body))) out.push({ a: attrs(m[1] || ''), t: m[3] != null ? m[3] : '' });
  return out;
}
// wie ElementTree: erster Eintrag ohne lang-Attribut, sonst der erste überhaupt
function txt(body, tag) {
  let best = null;
  for (const e of children(body, tag)) {
    if (e.a.lang == null) return dec(e.t).trim();
    if (best == null) best = dec(e.t).trim();
  }
  return best || '';
}
const first = (body, tag) => { const c = children(body, tag); return c.length ? dec(c[0].t).trim() : null; };
const num = (v, d) => { const x = parseFloat(v); return Number.isFinite(x) ? x : d; };
const r = (x, n) => Math.round(x * 10 ** n) / 10 ** n;
function ar(v) {
  if (!v) return 1.5; v = v.trim();
  if (v.includes(':')) { const [a, b] = v.split(':'); return parseFloat(a) / parseFloat(b); }
  return parseFloat(v);
}

/** Eine Lensfun-XML-Datei → { lenses, cameras } im Lucerna-Format */
function convertXml(xml) {
  xml = String(xml).replace(/<!--[\s\S]*?-->/g, '');
  const lenses = [], cameras = [];
  for (const c of children(xml, 'camera')) {
    const cf = first(c.t, 'cropfactor');
    if (!cf) continue;
    cameras.push([txt(c.t, 'maker'), txt(c.t, 'model'), first(c.t, 'mount') || '', r(parseFloat(cf), 3)]);
  }
  for (const l of children(xml, 'lens')) {
    const calB = children(l.t, 'calibration')[0];
    if (!calB) continue;
    const D = [], T = [], V = [];
    for (const { a } of children(calB.t, 'distortion')) {
      const fo = parseFloat(a.focal);
      if (a.model === 'ptlens') D.push([fo, 'pt', num(a.a, 0), num(a.b, 0), num(a.c, 0)]);
      else if (a.model === 'poly3') D.push([fo, 'p3', num(a.k1, 0)]);
      else if (a.model === 'poly5') D.push([fo, 'p5', num(a.k1, 0), num(a.k2, 0)]);
    }
    for (const { a } of children(calB.t, 'tca')) {
      const fo = parseFloat(a.focal);
      if (a.model === 'linear') T.push([fo, 'lin', num(a.kr, 1), num(a.kb, 1)]);
      else if (a.model === 'poly3') T.push([fo, 'p3', num(a.vr, 1), num(a.cr, 0), num(a.br, 0), num(a.vb, 1), num(a.cb, 0), num(a.bb, 0)]);
    }
    for (const { a } of children(calB.t, 'vignetting')) {
      if (a.model !== 'pa') continue;
      V.push([parseFloat(a.focal), parseFloat(a.aperture), num(a.distance, 1000), num(a.k1, 0), num(a.k2, 0), num(a.k3, 0)]);
    }
    if (!D.length && !T.length && !V.length) continue;
    // Kalibrierung aus dem Block entfernen, damit „mount“ usw. nur direkt am Objektiv gesucht werden
    const own = l.t.replace(/<calibration[\s\S]*?<\/calibration\s*>/g, '');
    const cf = first(own, 'cropfactor');
    const o = { m: txt(own, 'maker'), n: txt(own, 'model'), mt: children(own, 'mount').map((x) => dec(x.t).trim()).filter(Boolean),
      cf: cf ? r(parseFloat(cf), 3) : 1.0, ar: r(ar(first(own, 'aspect-ratio')), 4) };
    if (D.length) o.d = D; if (T.length) o.t = T; if (V.length) o.v = V;
    lenses.push(o);
  }
  return { lenses, cameras };
}

/** Mehrere XML-Texte (sortiert nach Dateiname) → komplette Datenbank */
function buildDb(files, meta) {
  const lenses = [], cameras = [];
  for (const name of Object.keys(files).sort()) {
    const r1 = convertXml(files[name]);
    lenses.push(...r1.lenses); cameras.push(...r1.cameras);
  }
  return Object.assign({ source: SOURCE, lenses, cameras }, meta ? { updated: meta } : {});
}

// ------------------------------------------------------------------ Herunterladen
async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Lucerna', Accept: 'application/vnd.github+json' } });
  if (res.status === 403 || res.status === 429) throw new Error('GitHub lässt gerade keine weiteren Abfragen zu – bitte in einer Stunde erneut versuchen.');
  if (!res.ok) throw new Error('Server antwortet mit Fehler ' + res.status);
  return res.json();
}
async function getText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Lucerna' } });
  if (!res.ok) throw new Error('Datei nicht abrufbar (' + res.status + '): ' + url.split('/').pop());
  return res.text();
}

/**
 * Aktuelle Profile laden und als <dir>/lensfun.json speichern.
 * progress(text) meldet den Fortschritt. Gibt { lenses, cameras, date, commit } zurück.
 */
async function update(dir, progress = () => {}) {
  progress('Verbinde mit Lensfun …');
  let sha = 'master', date = '', xmls;
  try {
    const commit = await getJson('https://api.github.com/repos/' + REPO + '/commits/master');
    sha = commit.sha; date = (commit.commit && commit.commit.committer && commit.commit.committer.date) || '';
    const list = await getJson('https://api.github.com/repos/' + REPO + '/contents/data/db?ref=' + sha);
    xmls = list.filter((f) => f.type === 'file' && /\.xml$/i.test(f.name));
    if (xmls.length < 20) throw new Error('zu wenige Dateien');
  } catch (_) {
    // Schnittstelle nicht erreichbar → bekannte Dateiliste direkt laden
    sha = 'master'; date = '';
    xmls = FALLBACK_FILES.map((name) => ({ name }));
  }
  const files = {};
  let done = 0;
  // in kleinen Gruppen parallel laden
  for (let i = 0; i < xmls.length; i += 6) {
    await Promise.all(xmls.slice(i, i + 6).map(async (f) => {
      files[f.name] = await getText('https://raw.githubusercontent.com/' + REPO + '/' + sha + '/data/db/' + encodeURIComponent(f.name));
      progress('Lade Profile … ' + (++done) + ' / ' + xmls.length);
    }));
  }
  progress('Wandle Profile um …');
  const meta = { date, commit: sha === 'master' ? '' : sha.slice(0, 7), at: new Date().toISOString() };
  const db = buildDb(files, meta);
  if (db.lenses.length < MIN_LENSES) throw new Error('Nur ' + db.lenses.length + ' Objektive erhalten – Aktualisierung abgebrochen.');
  const tmp = path.join(dir, 'lensfun.json.tmp');
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, path.join(dir, 'lensfun.json'));
  return { lenses: db.lenses.length, cameras: db.cameras.length, date, commit: meta.commit };
}

module.exports = { convertXml, buildDb, update, SOURCE, MIN_LENSES };
