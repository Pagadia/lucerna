'use strict';
/*
 * Lucerna – minimaler TIFF/EXIF-Leser
 * Liest Aufnahmedaten aus RAW-Dateien (ARW, NEF, CR2, DNG … sind TIFF-basiert)
 * und JPEGs und findet die größte eingebettete JPEG-Vorschau.
 */
const fs = require('fs');

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };
const RAW_PHOTOMETRIC = new Set([32803, 34892]); // CFA, LinearRaw

function readAt(fd, pos, len) {
  const b = Buffer.alloc(len);
  const n = fs.readSync(fd, b, 0, len, pos);
  return n === len ? b : b.subarray(0, n);
}

// TIFF-Struktur über Dateizugriff lesen (base = Start des TIFF-Headers in der Datei)
function parseTiff(reader, base) {
  const hdr = reader(base, 8);
  if (hdr.length < 8) return null;
  const order = hdr.toString('latin1', 0, 2);
  const le = order === 'II';
  if (!le && order !== 'MM') return null;
  const u16 = (b, o) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
  const u32 = (b, o) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
  const magic = u16(hdr, 2);
  if (magic !== 42 && magic !== 0x4f52 && magic !== 0x5352 && magic !== 0x55) return null; // TIFF, ORF, RW2

  const ifds = [];
  const seen = new Set();
  function readIfd(off, kind, depth) {
    if (!off || seen.has(off) || depth > 4 || ifds.length > 40) return;
    seen.add(off);
    const cnt = reader(base + off, 2);
    if (cnt.length < 2) return;
    const n = u16(cnt, 0);
    if (n === 0 || n > 1000) return;
    const body = reader(base + off + 2, n * 12 + 4);
    if (body.length < n * 12) return;
    const tags = {};
    for (let i = 0; i < n; i++) {
      const e = i * 12;
      const tag = u16(body, e), type = u16(body, e + 2), count = u32(body, e + 4);
      const size = (TYPE_SIZE[type] || 1) * count;
      let data;
      if (size <= 4) data = body.subarray(e + 8, e + 8 + size);
      else if (size < 1 << 20) data = reader(base + u32(body, e + 8), size);
      else data = null;
      tags[tag] = { type, count, data };
    }
    const next = body.length >= n * 12 + 4 ? u32(body, n * 12) : 0;
    ifds.push({ kind, tags });
    const subs = tags[0x14a];
    if (subs && subs.data) for (let i = 0; i < subs.count; i++) readIfd(val(subs, i), 'sub', depth + 1);
    if (tags[0x8769]) readIfd(val(tags[0x8769], 0), 'exif', depth + 1);
    if (kind !== 'exif' && next) readIfd(next, kind === 'ifd0' ? 'ifd1' : 'ifdN', depth + 1);
  }
  function val(t, i = 0) {
    if (!t || !t.data) return undefined;
    const d = t.data;
    switch (t.type) {
      case 3: return d.length >= i * 2 + 2 ? u16(d, i * 2) : undefined;
      case 4: case 13: return d.length >= i * 4 + 4 ? u32(d, i * 4) : undefined;
      case 5: case 10: {
        if (d.length < i * 8 + 8) return undefined;
        let a = u32(d, i * 8), b = u32(d, i * 8 + 4);
        if (t.type === 10) { a |= 0; b |= 0; }
        return b ? a / b : 0;
      }
      case 8: return d.length >= i * 2 + 2 ? (le ? d.readInt16LE(i * 2) : d.readInt16BE(i * 2)) : undefined;
      case 1: case 7: return d[i];
      default: return d[i];
    }
  }
  function str(t) {
    if (!t || !t.data) return undefined;
    return t.data.toString('latin1').replace(/\0[\s\S]*$/, '').trim() || undefined;
  }
  readIfd(u32(hdr, 4), 'ifd0', 0);
  return { ifds, val, str, le };
}

function collect(t) {
  if (!t) return { meta: {}, previews: [] };
  const meta = {};
  const previews = [];
  let ifd0 = t.ifds.find((i) => i.kind === 'ifd0');
  const exif = t.ifds.find((i) => i.kind === 'exif');
  const pick = (tag) => {
    for (const i of [exif, ifd0]) if (i && i.tags[tag]) return i.tags[tag];
    return undefined;
  };
  if (ifd0) {
    meta.make = t.str(ifd0.tags[0x10f]);
    meta.model = t.str(ifd0.tags[0x110]);
    meta.orientation = t.val(ifd0.tags[0x112]) || 1;
    meta.software = t.str(ifd0.tags[0x131]);
  }
  meta.exposureTime = t.val(pick(0x829a));
  meta.fNumber = t.val(pick(0x829d));
  meta.iso = t.val(pick(0x8827));
  meta.focalLength = t.val(pick(0x920a));
  meta.lens = t.str(pick(0xa434));
  meta.focal35 = t.val(pick(0xa405));
  meta.lensMake = t.str(pick(0xa433));
  meta.dateTaken = t.str(pick(0x9003)) || t.str(pick(0x132));
  const sub = t.str(pick(0x9291));
  if (sub && /^\d+$/.test(sub)) meta.subSec = sub;
  meta.width = t.val(pick(0xa002));
  meta.height = t.val(pick(0xa003));
  for (const i of t.ifds) {
    const tg = i.tags;
    if (RAW_PHOTOMETRIC.has(t.val(tg[0x106]))) {
      // Sony-Objektivkorrektur steht in der Raw-SubIFD
      const arr = (tag) => { const x = tg[tag]; if (!x || !x.data) return null; const out = []; for (let k = 0; k < x.count; k++) out.push(t.val(x, k)); return out; };
      const vig = arr(0x7032), ca = arr(0x7035), dist = arr(0x7037);
      if (vig || ca || dist) {
        const lc = {};
        if (dist && dist[0] > 1 && dist.length >= dist[0] + 1) lc.dist = dist.slice(1, dist[0] + 1);
        if (vig && vig[0] > 1 && vig.length >= vig[0] + 1) lc.vig = vig.slice(1, vig[0] + 1);
        if (ca && ca[0] > 3 && ca.length >= ca[0] + 1) { const n = ca[0] / 2; lc.caR = ca.slice(1, n + 1); lc.caB = ca.slice(n + 1, 2 * n + 1); }
        if (Object.keys(lc).length) { lc.type = 'sony'; meta.lensCorr = lc; }
      }
      continue; // Rohdaten sind keine Vorschau
    }
    if (tg[0x201] && tg[0x202]) previews.push({ off: t.val(tg[0x201]), len: t.val(tg[0x202]), w: t.val(tg[0x100]), kind: i.kind });
    const comp = t.val(tg[0x103]);
    if ((comp === 6 || comp === 7) && tg[0x111] && tg[0x117] && tg[0x111].count === 1) {
      previews.push({ off: t.val(tg[0x111]), len: t.val(tg[0x117]), w: t.val(tg[0x100]), kind: i.kind });
    }
  }
  for (const k of Object.keys(meta)) if (meta[k] === undefined) delete meta[k];
  return { meta, previews };
}

// JPEG: APP1-Exif suchen
function findJpegExif(fd) {
  const head = readAt(fd, 0, 2);
  if (head[0] !== 0xff || head[1] !== 0xd8) return -1;
  let pos = 2;
  for (let n = 0; n < 30; n++) {
    const m = readAt(fd, pos, 4);
    if (m.length < 4 || m[0] !== 0xff) return -1;
    const marker = m[1], len = m.readUInt16BE(2);
    if (marker === 0xe1) {
      const id = readAt(fd, pos + 4, 6).toString('latin1');
      if (id.startsWith('Exif')) return pos + 10;
    }
    if (marker === 0xda || marker === 0xd9) return -1;
    pos += 2 + len;
  }
  return -1;
}

/** Liest Metadaten und Vorschau-Positionen einer Datei. */
function readFileInfo(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const reader = (pos, len) => readAt(fd, pos, len);
    const head = readAt(fd, 0, 4);
    let t = null;
    if (head[0] === 0xff && head[1] === 0xd8) {
      const base = findJpegExif(fd);
      if (base >= 0) t = parseTiff(reader, base);
    } else if (head.toString('latin1', 4, 8) === 'ftyp' || readAt(fd, 4, 4).toString('latin1') === 'ftyp') {
      t = null; // CR3/HEIF – keine TIFF-Struktur
    } else {
      t = parseTiff(reader, 0);
    }
    const { meta, previews } = collect(t);
    // nur echte JPEG-Vorschauen behalten
    const size = fs.fstatSync(fd).size;
    const valid = previews.filter((p) => {
      if (!p.off || !p.len || p.off + p.len > size || p.len < 1000) return false;
      const b = readAt(fd, p.off, 2);
      return b[0] === 0xff && b[1] === 0xd8;
    }).sort((a, b) => b.len - a.len);
    return { meta, previews: valid };
  } catch (e) {
    return { meta: {}, previews: [], error: e.message };
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {}
  }
}

// Asynchron mit einem einzigen Blocklesevorgang (schnell im Netzwerk)
async function readFileInfoAsync(file) {
  let fh;
  try {
    fh = await fs.promises.open(file, 'r');
    const st = await fh.stat();
    const BLOCK = Math.min(st.size, 1 << 20);
    const block = Buffer.alloc(BLOCK);
    await fh.read(block, 0, BLOCK, 0);
    const extra = [];
    const reader = (pos, len) => {
      if (pos + len <= BLOCK) return block.subarray(pos, pos + len);
      const b = Buffer.alloc(len); const n = fs.readSync(fh.fd, b, 0, len, pos); extra.push(len); return b.subarray(0, n);
    };
    let t = null;
    if (block[0] === 0xff && block[1] === 0xd8) {
      let pos = 2;
      for (let n = 0; n < 30 && pos + 10 < BLOCK; n++) {
        if (block[pos] !== 0xff) break;
        const marker = block[pos + 1], len = block.readUInt16BE(pos + 2);
        if (marker === 0xe1 && block.toString('latin1', pos + 4, pos + 8) === 'Exif') { t = parseTiff(reader, pos + 10); break; }
        if (marker === 0xda || marker === 0xd9) break;
        pos += 2 + len;
      }
    } else if (block.toString('latin1', 4, 8) !== 'ftyp') {
      t = parseTiff(reader, 0);
    }
    const { meta, previews } = collect(t);
    const valid = [];
    for (const p of previews) {
      if (!p.off || !p.len || p.off + p.len > st.size || p.len < 1000) continue;
      const b = reader(p.off, 2);
      if (b[0] === 0xff && b[1] === 0xd8) valid.push(p);
    }
    valid.sort((a, b) => b.len - a.len);
    return { meta, previews: valid, size: st.size, mtime: st.mtimeMs };
  } catch (e) {
    return { meta: {}, previews: [], error: e.message };
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

// Kleinste Vorschau, die für eine Miniatur reicht (spart Netzwerkverkehr)
function thumbPreview(previews) {
  const ok = previews.filter((p) => p.len >= 60000).sort((a, b) => a.len - b.len);
  return ok[0] || previews[0] || null;
}

async function readPreviewJpegAsync(file, preview) {
  const fh = await fs.promises.open(file, 'r');
  try { const b = Buffer.alloc(preview.len); await fh.read(b, 0, preview.len, preview.off); return b; } finally { await fh.close(); }
}

function readPreviewJpeg(file, preview) {
  const fd = fs.openSync(file, 'r');
  try { return readAt(fd, preview.off, preview.len); } finally { fs.closeSync(fd); }
}

// ------------------------------------------------------------ EXIF schreiben
// Minimales EXIF (APP1) für exportierte JPEGs.
function buildExifApp1(meta, software) {
  const ifd0 = [], exif = [];
  const asc = (s) => Buffer.from(String(s) + '\0', 'latin1');
  const rat = (v, den = 10000) => { const b = Buffer.alloc(8); b.writeUInt32BE(Math.round(v * den)); b.writeUInt32BE(den, 4); return b; };
  if (meta.make) ifd0.push([0x10f, 2, asc(meta.make)]);
  if (meta.model) ifd0.push([0x110, 2, asc(meta.model)]);
  ifd0.push([0x112, 3, 1]);
  ifd0.push([0x131, 2, asc(software || 'Lucerna')]);
  if (meta.dateTaken) ifd0.push([0x132, 2, asc(meta.dateTaken)]);
  if (meta.artist) ifd0.push([0x13b, 2, asc(meta.artist)]);
  if (meta.copyright) ifd0.push([0x8298, 2, asc(meta.copyright)]);
  if (meta.exposureTime) {
    const et = meta.exposureTime;
    if (et < 1) { const b = Buffer.alloc(8); b.writeUInt32BE(1); b.writeUInt32BE(Math.round(1 / et), 4); exif.push([0x829a, 5, b]); }
    else exif.push([0x829a, 5, rat(et, 10)]);
  }
  if (meta.fNumber) exif.push([0x829d, 5, rat(meta.fNumber, 10)]);
  if (meta.iso) exif.push([0x8827, 3, Math.min(65535, meta.iso)]);
  if (meta.dateTaken) exif.push([0x9003, 2, asc(meta.dateTaken)]);
  if (meta.focalLength) exif.push([0x920a, 5, rat(meta.focalLength, 10)]);
  if (meta.lens) exif.push([0xa434, 2, asc(meta.lens)]);

  const typeSize = { 2: 1, 3: 2, 4: 4, 5: 8 };
  function ifdSize(entries) {
    let extra = 0;
    for (const [, type, v] of entries) { const sz = Buffer.isBuffer(v) ? v.length : typeSize[type]; if (sz > 4) extra += sz + (sz & 1); }
    return 2 + entries.length * 12 + 4 + extra;
  }
  if (exif.length) ifd0.push([0x8769, 4, 0]);
  ifd0.sort((a, b) => a[0] - b[0]); exif.sort((a, b) => a[0] - b[0]);
  const off0 = 8, size0 = ifdSize(ifd0), offE = off0 + size0;
  const total = offE + (exif.length ? ifdSize(exif) : 0);
  const buf = Buffer.alloc(total);
  buf.write('MM', 0, 'latin1'); buf.writeUInt16BE(42, 2); buf.writeUInt32BE(off0, 4);
  function writeIfd(entries, off) {
    buf.writeUInt16BE(entries.length, off);
    let dataPos = off + 2 + entries.length * 12 + 4;
    entries.forEach(([tag, type, v], i) => {
      const e = off + 2 + i * 12;
      if (tag === 0x8769) v = offE;
      buf.writeUInt16BE(tag, e); buf.writeUInt16BE(type, e + 2);
      if (Buffer.isBuffer(v)) {
        const cnt = type === 5 ? v.length / 8 : v.length;
        buf.writeUInt32BE(cnt, e + 4);
        if (v.length <= 4) v.copy(buf, e + 8);
        else { buf.writeUInt32BE(dataPos, e + 8); v.copy(buf, dataPos); dataPos += v.length + (v.length & 1); }
      } else {
        buf.writeUInt32BE(1, e + 4);
        if (type === 3) buf.writeUInt16BE(v, e + 8); else buf.writeUInt32BE(v, e + 8);
      }
    });
    buf.writeUInt32BE(0, off + 2 + entries.length * 12);
  }
  writeIfd(ifd0, off0);
  if (exif.length) writeIfd(exif, offE);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(buf.length + 8, 2);
  return Buffer.concat([head, Buffer.from('Exif\0\0', 'latin1'), buf]);
}

function insertApp1(jpeg, app1) {
  // nach SOI und ggf. JFIF-APP0 einfügen, vorhandenes EXIF ersetzen
  let pos = 2;
  const parts = [jpeg.subarray(0, 2)];
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) { const l = jpeg.readUInt16BE(4); parts.push(jpeg.subarray(2, 4 + l)); pos = 4 + l; }
  parts.push(app1);
  if (jpeg[pos] === 0xff && jpeg[pos + 1] === 0xe1 && jpeg.toString('latin1', pos + 4, pos + 8) === 'Exif') pos += 2 + jpeg.readUInt16BE(pos + 2);
  parts.push(jpeg.subarray(pos));
  return Buffer.concat(parts);
}

module.exports = { readFileInfo, readFileInfoAsync, readPreviewJpeg, readPreviewJpegAsync, thumbPreview, buildExifApp1, insertApp1 };
