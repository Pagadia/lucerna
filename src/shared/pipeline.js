/*
 * Lucerna – Bildverarbeitungs-Pipeline
 * Läuft identisch im Vorschau-Worker (Browser) und im Export-Worker (Node).
 * Eingang: lineares RGB (sRGB-Primärfarben) als Uint16Array, 3 Kanäle.
 * © Daniel Grüssing
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LucernaPipeline = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VERSION = 1;

  function defaults(isRaw) {
    return {
      v: VERSION,
      temp: 0, tint: 0,
      exposure: 0, contrast: 0,
      highlights: 0, shadows: 0, whites: 0, blacks: 0,
      clarity: 0, vibrance: 0, saturation: 0, bw: false,
      sharpen: isRaw ? 40 : 0, sharpenRadius: 1.0,
      nrLuma: 0, nrDetail: 50, nrColor: isRaw ? 25 : 0,
      dehaze: 0,
      vignette: 0,
      lens: { dist: true, vig: true, ca: true, profile: 'auto' },
      masks: [],
      layers: [],
      spots: [],
      curve: { rgb: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] },
      hsl: { hue: [0, 0, 0, 0, 0, 0, 0, 0], sat: [0, 0, 0, 0, 0, 0, 0, 0], lum: [0, 0, 0, 0, 0, 0, 0, 0] },
      geom: { rot: 0, flip: false, angle: 0, crop: { x: 0, y: 0, w: 1, h: 1 }, aspect: 'frei' }
    };
  }

  // Schlüssel, die beim Kopieren/Einfügen übertragen werden können
  const GROUPS = {
    weissabgleich: ['temp', 'tint'],
    ton: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'],
    praesenz: ['clarity', 'dehaze', 'vibrance', 'saturation', 'bw'],
    kurve: ['curve'],
    farbe: ['hsl'],
    details: ['sharpen', 'sharpenRadius'],
    rauschen: ['nrLuma', 'nrDetail', 'nrColor'],
    effekte: ['vignette'],
    objektiv: ['lens'],
    geometrie: ['geom'],
    masken: ['masks'],
    ebenen: ['layers'],
    reparatur: ['spots'],
    negativ: [] // steckt in lens.neg, wird beim Kopieren gesondert behandelt
  };

  function normalize(s, isRaw) {
    const d = defaults(isRaw);
    const o = Object.assign({}, d, s || {});
    o.geom = Object.assign({}, d.geom, (s && s.geom) || {});
    o.geom.crop = Object.assign({}, d.geom.crop, (s && s.geom && s.geom.crop) || {});
    o.lens = Object.assign({}, d.lens, (s && s.lens) || {});
    o.lens.persp = Object.assign({}, PERSP0, (s && s.lens && s.lens.persp) || {});
    o.lens.persp.guides = (o.lens.persp.guides || []).slice(0, 8);
    o.lens.neg = Object.assign({}, NEG0, (s && s.lens && s.lens.neg) || {});
    o.masks = Array.isArray(s && s.masks) ? s.masks : [];
    o.layers = Array.isArray(s && s.layers) ? s.layers.filter((l) => l && (l.type === 'text' || l.type === 'image')) : [];
    o.spots = Array.isArray(s && s.spots) ? s.spots : [];
    o.curve = Object.assign({}, d.curve, (s && s.curve) || {});
    const hs = (s && s.hsl) || {};
    o.hsl = { hue: fill8(hs.hue), sat: fill8(hs.sat), lum: fill8(hs.lum) };
    return o;
  }

  function fill8(a) { const o = [0, 0, 0, 0, 0, 0, 0, 0]; if (Array.isArray(a)) for (let i = 0; i < 8; i++) o[i] = +a[i] || 0; return o; }
  function curveIsIdentity(pts) { return !pts || (pts.length === 2 && pts[0][0] === 0 && pts[0][1] === 0 && pts[1][0] === 1 && pts[1][1] === 1); }
  function isDefault(s, isRaw) {
    const d = defaults(isRaw), n = normalize(s, isRaw);
    for (const k of Object.keys(d)) {
      if (k === 'geom' || k === 'v' || k === 'lens' || k === 'masks' || k === 'layers' || k === 'curve' || k === 'hsl' || k === 'spots') continue;
      if (n[k] !== d[k]) return false;
    }
    const g = n.geom, c = g.crop;
    if (n.masks.some(maskActive)) return false;
    if (n.layers.some(layerVisible)) return false;
    if (n.spots.length) return false;
    if (!['rgb', 'r', 'g', 'b'].every((c) => curveIsIdentity(n.curve[c]))) return false;
    if ([...n.hsl.hue, ...n.hsl.sat, ...n.hsl.lum].some((v) => v)) return false;
    if (perspActive(n.lens.persp)) return false;
    if (negActive(n.lens.neg)) return false;
    return g.rot === 0 && !g.flip && g.angle === 0 && c.x === 0 && c.y === 0 && c.w === 1 && c.h === 1;
  }

  // ---------------------------------------------------------------- Hilfen
  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  function oetf(x) { // linear -> sRGB
    return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
  }
  function eotf(y) { // sRGB -> linear
    return y <= 0.04045 ? y / 12.92 : Math.pow((y + 0.055) / 1.055, 2.4);
  }

  // Box-Blur (separierbar, laufende Summe), Ränder geklemmt
  function boxBlur(src, w, h, r, tmp, dst) {
    if (r < 1) { if (dst !== src) dst.set(src); return dst; }
    const inv = 1 / (2 * r + 1);
    for (let y = 0; y < h; y++) {
      const o = y * w;
      let acc = src[o] * (r + 1);
      for (let i = 1; i <= r; i++) acc += src[o + Math.min(i, w - 1)];
      for (let x = 0; x < w; x++) {
        tmp[o + x] = acc * inv;
        const add = Math.min(x + r + 1, w - 1), sub = Math.max(x - r, 0);
        acc += src[o + add] - src[o + sub];
      }
    }
    const acc = new Float64Array(w);
    for (let x = 0; x < w; x++) acc[x] = tmp[x] * (r + 1);
    for (let i = 1; i <= r; i++) { const o = Math.min(i, h - 1) * w; for (let x = 0; x < w; x++) acc[x] += tmp[o + x]; }
    for (let y = 0; y < h; y++) {
      const o = y * w, oa = Math.min(y + r + 1, h - 1) * w, os = Math.max(y - r, 0) * w;
      for (let x = 0; x < w; x++) {
        dst[o + x] = acc[x] * inv;
        acc[x] += tmp[oa + x] - tmp[os + x];
      }
    }
    return dst;
  }
  // annähernd gaußsch: 3 Box-Durchläufe
  function gaussLike(src, w, h, r) {
    const tmp = new Float32Array(w * h), a = new Float32Array(w * h);
    const b = Math.max(1, Math.round(r / 1.7));
    boxBlur(src, w, h, b, tmp, a);
    boxBlur(a, w, h, b, tmp, a);
    boxBlur(a, w, h, b, tmp, a);
    return a;
  }

  // ---------------------------------------------------------------- Leitbilder
  // Unscharfe Helligkeitskarten (log2) für Lichter/Tiefen und Klarheit.
  // Größe relativ zum Bild → Vorschau und Export verhalten sich gleich.
  function downLum(src, sw, sh, long) {
    const sc = Math.min(1, long / Math.max(sw, sh));
    const w = Math.max(2, Math.round(sw * sc)), h = Math.max(2, Math.round(sh * sc));
    const acc = new Float64Array(w * h), cnt = new Float64Array(w * h);
    const fx = w / sw, fy = h / sh;
    const step = Math.max(1, Math.floor(1 / Math.max(fx, fy) / 2)); // Unterabtastung bei großen Bildern
    for (let y = 0; y < sh; y += step) {
      const gy = Math.min(h - 1, (y * fy) | 0), row = y * sw * 3;
      for (let x = 0; x < sw; x += step) {
        const i = row + x * 3;
        const l = 0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2];
        const g = gy * w + Math.min(w - 1, (x * fx) | 0);
        acc[g] += l; cnt[g]++;
      }
    }
    const out = new Float32Array(w * h);
    for (let i = 0; i < out.length; i++) {
      const l = cnt[i] ? acc[i] / cnt[i] / 65535 : 0;
      out[i] = Math.log2(l + 1e-5);
    }
    return { w, h, data: out };
  }

  // Dunst-Karte nach dem Dark-Channel-Verfahren (He et al.)
  function buildHaze(src, sw, sh) {
    const sc = Math.min(1, 320 / Math.max(sw, sh));
    const w = Math.max(4, Math.round(sw * sc)), h = Math.max(4, Math.round(sh * sc)), n = w * h;
    const R = new Float32Array(n), G = new Float32Array(n), B = new Float32Array(n);
    const fx = sw / w, fy = sh / h;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, c = 0;
      const y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy)), x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx));
      const sy = Math.max(1, (y1 - y0) >> 2), sx = Math.max(1, (x1 - x0) >> 2);
      for (let yy = y0; yy < y1; yy += sy) for (let xx = x0; xx < x1; xx += sx) { const i = (Math.min(sh - 1, yy) * sw + Math.min(sw - 1, xx)) * 3; r += src[i]; g += src[i + 1]; b += src[i + 2]; c++; }
      const j = y * w + x; R[j] = r / c / 65535; G[j] = g / c / 65535; B[j] = b / c / 65535;
    }
    const minFilter = (a, rad) => {
      const t = new Float32Array(n), o = new Float32Array(n);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = 1e9; for (let k = Math.max(0, x - rad); k <= Math.min(w - 1, x + rad); k++) m = Math.min(m, a[y * w + k]); t[y * w + x] = m; }
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = 1e9; for (let k = Math.max(0, y - rad); k <= Math.min(h - 1, y + rad); k++) m = Math.min(m, t[k * w + x]); o[y * w + x] = m; }
      return o;
    };
    const rad = Math.max(2, Math.round(Math.max(w, h) * 0.02));
    const dc0 = new Float32Array(n);
    for (let i = 0; i < n; i++) dc0[i] = Math.min(R[i], G[i], B[i]);
    const dark = minFilter(dc0, rad);
    // Himmelslicht A: Mittel der hellsten 0,2 % im Dark Channel
    const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => dark[b] - dark[a]).slice(0, Math.max(1, Math.round(n * 0.002)));
    let Ar = 0, Ag = 0, Ab = 0; for (const i of idx) { Ar += R[i]; Ag += G[i]; Ab += B[i]; }
    Ar = Math.max(0.05, Ar / idx.length); Ag = Math.max(0.05, Ag / idx.length); Ab = Math.max(0.05, Ab / idx.length);
    // Farbe des Himmelslichts dämpfen, damit kein Farbstich entsteht
    const Am = (Ar + Ag + Ab) / 3; Ar = Am + (Ar - Am) * 0.4; Ag = Am + (Ag - Am) * 0.4; Ab = Am + (Ab - Am) * 0.4;
    const dn = new Float32Array(n);
    for (let i = 0; i < n; i++) dn[i] = Math.min(R[i] / Ar, G[i] / Ag, B[i] / Ab);
    const dark2 = minFilter(dn, rad);
    const t = new Float32Array(n), Y = new Float32Array(n);
    for (let i = 0; i < n; i++) { t[i] = Math.max(0.05, 1 - 0.95 * dark2[i]); Y[i] = Math.sqrt(0.2126 * R[i] + 0.7152 * G[i] + 0.0722 * B[i]); }
    const tr = guidedFilter(Y, t, w, h, rad * 2, 0.002);
    for (let i = 0; i < n; i++) tr[i] = Math.max(0.05, Math.min(1, tr[i]));
    return { w, h, data: tr, A: [Ar, Ag, Ab] };
  }

  function buildGuides(src, sw, sh) {
    const a = downLum(src, sw, sh, 200);
    a.data = gaussLike(a.data, a.w, a.h, 7);
    const b = downLum(src, sw, sh, 900);
    b.data = gaussLike(b.data, b.w, b.h, 5);
    // mittlere Helligkeit (log2) – Drehpunkt für den Kontrast, damit er beim Belichten stabil bleibt
    let ms = 0; for (let i = 0; i < a.data.length; i++) ms += a.data[i];
    const midLog = a.data.length ? ms / a.data.length : Math.log2(0.18);
    return { a, b, haze: buildHaze(src, sw, sh), midLog };
  }

  function sampleGuide(g, u, v) { // u,v in 0..1
    const x = u * (g.w - 1), y = v * (g.h - 1);
    const x0 = x | 0, y0 = y | 0;
    const x1 = Math.min(g.w - 1, x0 + 1), y1 = Math.min(g.h - 1, y0 + 1);
    const fx = x - x0, fy = y - y0, d = g.data;
    const a = d[y0 * g.w + x0] + (d[y0 * g.w + x1] - d[y0 * g.w + x0]) * fx;
    const b = d[y1 * g.w + x0] + (d[y1 * g.w + x1] - d[y1 * g.w + x0]) * fx;
    return a + (b - a) * fy;
  }


  // Leitbild-Zeile auf Bildbreite interpolieren (schneller als pro Pixel bilinear)
  function guideRow(g, v, sw, out, map, full) {
    const gy = Math.min(1, Math.max(0, v)) * (g.h - 1), y0 = gy | 0, y1 = Math.min(g.h - 1, y0 + 1), fy = gy - y0;
    const d = g.data, o0 = y0 * g.w, o1 = y1 * g.w;
    const sx = (g.w - 1) / Math.max(1, full.w - 1);
    for (let x = 0; x < sw; x++) {
      const gx = Math.min(g.w - 1, (x + full.ox) * sx), x0 = gx | 0, x1 = x0 + 1 < g.w ? x0 + 1 : x0, fx = gx - x0;
      const a = d[o0 + x0] + (d[o0 + x1] - d[o0 + x0]) * fx;
      const b = d[o1 + x0] + (d[o1 + x1] - d[o1 + x0]) * fx;
      out[x] = a + (b - a) * fy;
    }
    if (map) for (let x = 0; x < sw; x++) out[x] = map(out[x]);
    return out;
  }
  const _f32 = new Float32Array(1), _i32 = new Int32Array(_f32.buffer);
  function fastLog2(x) { // ~1e-3 genau, reicht für Tonwertgewichte
    _f32[0] = x; const b = _i32[0];
    const e = ((b >> 23) & 255) - 128;
    _i32[0] = (b & 0x007fffff) | 0x3f800000;
    const m = _f32[0];
    return e + (-0.34484843 * m + 2.02466578) * m - 0.67487759;
  }


  // ---------------------------------------------------------------- Masken
  const MASK_ADJ = ['exposure', 'contrast', 'highlights', 'shadows', 'temp', 'tint', 'clarity', 'saturation'];
  function maskAdjDefaults() { return { exposure: 0, contrast: 0, highlights: 0, shadows: 0, temp: 0, tint: 0, clarity: 0, saturation: 0 }; }
  const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

  function b64ToBytes(b64) {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
    const bin = atob(b64), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesToB64(bytes) {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
    let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  // Lauflängen-Kodierung für KI-Masken (Wert, Anzahl)
  function encodeMaskGrid(u8, w, h) {
    const out = [];
    for (let i = 0; i < u8.length;) {
      const v = u8[i]; let n = 1;
      while (i + n < u8.length && u8[i + n] === v && n < 255) n++;
      out.push(v, n); i += n;
    }
    return { w, h, rle: bytesToB64(new Uint8Array(out)) };
  }
  function decodeMaskGrid(bm) {
    const b = b64ToBytes(bm.rle), data = new Float32Array(bm.w * bm.h);
    let k = 0;
    for (let i = 0; i + 1 < b.length && k < data.length; i += 2) { const v = b[i] / 255; for (let n = 0; n < b[i + 1] && k < data.length; n++) data[k++] = v; }
    return { w: bm.w, h: bm.h, data };
  }
  // Pinselstriche auf ein Raster zeichnen (relativ zur Bildgröße)
  function rasterBrush(strokes, fullW, fullH) {
    const L = 1024, sc = L / Math.max(fullW, fullH);
    const w = Math.max(2, Math.round(fullW * sc)), h = Math.max(2, Math.round(fullH * sc));
    const g = new Float32Array(w * h);
    for (const st of strokes || []) {
      const R = Math.max(0.6, (st.size || 0.05) * L / 2), hard = 1 - Math.min(0.99, st.feather == null ? 0.5 : st.feather);
      const flow = st.flow == null ? 1 : st.flow, pts = st.pts || [];
      // ovale Pinselspitze: Rundheit (1 = Kreis) und Winkel in Grad (im Bild)
      const rnd = Math.max(0.1, Math.min(1, st.round == null ? 1 : st.round));
      const an = (st.angle || 0) * Math.PI / 180, ca = Math.cos(an), sa = Math.sin(an);
      const stamp = (cx, cy) => {
        const x0 = Math.max(0, Math.floor(cx - R)), x1 = Math.min(w - 1, Math.ceil(cx + R));
        const y0 = Math.max(0, Math.floor(cy - R)), y1 = Math.min(h - 1, Math.ceil(cy + R));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const dx = x - cx, dy = y - cy;
          const d = rnd === 1 ? Math.hypot(dx, dy) / R : Math.hypot(dx * ca + dy * sa, (-dx * sa + dy * ca) / rnd) / R;
          if (d >= 1) continue;
          const v = d <= hard ? 1 : smooth(1 - (d - hard) / (1 - hard));
          const i = y * w + x;
          if (st.erase) g[i] *= 1 - v; else { const nv = v * flow; if (nv > g[i]) g[i] = nv; }
        }
      };
      for (let i = 0; i < pts.length; i += 2) {
        const x = pts[i] * (w - 1), y = pts[i + 1] * (h - 1);
        if (i === 0) { stamp(x, y); continue; }
        const px = pts[i - 2] * (w - 1), py = pts[i - 1] * (h - 1);
        const dist = Math.hypot(x - px, y - py), step = Math.max(0.5, R * rnd / 4), n = Math.ceil(dist / step);
        for (let k = 1; k <= n; k++) stamp(px + (x - px) * k / n, py + (y - py) * k / n);
      }
    }
    return { w, h, data: g };
  }
  function maskActive(m) { if (!m || m.hidden || m.opacity === 0) return false; const a = m.adj || {}; return MASK_ADJ.some((k) => a[k]); }
  const maskOpacity = (m) => (m.opacity == null ? 1 : Math.max(0, Math.min(100, +m.opacity || 0)) / 100);
  // Bereitet Masken für das Rendern vor: Raster oder Formel
  function prepareMasks(masks, fullW, fullH) {
    const out = [];
    for (const m of masks || []) {
      if (!maskActive(m)) continue;
      const pm = { m, adj: Object.assign(maskAdjDefaults(), m.adj), invert: !!m.invert, type: m.type, op: maskOpacity(m) };
      if (m.type === 'brush') pm.grid = rasterBrush(m.strokes, fullW, fullH);
      else if (m.type === 'bitmap') { if (!m.bitmap) continue; pm.grid = decodeMaskGrid(m.bitmap); }
      else if (m.type === 'linear') {
        const dx = (m.x1 - m.x0) * fullW, dy = (m.y1 - m.y0) * fullH, L2 = dx * dx + dy * dy || 1;
        pm.fn = (u, v) => 1 - smooth((((u - m.x0) * fullW) * dx + ((v - m.y0) * fullH) * dy) / L2);
      } else if (m.type === 'radial') {
        const inner = 1 - Math.max(0.01, Math.min(1, m.feather == null ? 0.5 : m.feather));
        const rx = Math.max(1e-4, m.rx), ry = Math.max(1e-4, m.ry);
        pm.fn = (u, v) => { const a = (u - m.cx) / rx, b = (v - m.cy) / ry, d = Math.sqrt(a * a + b * b); return d <= inner ? 1 : d >= 1 ? 0 : smooth(1 - (d - inner) / (1 - inner)); };
      } else continue;
      out.push(pm);
    }
    return out;
  }
  // Maskengewichte als Bild (für die rote Einblendung)
  function maskWeights(mask, w, h, fullW, fullH) {
    const m = Object.assign({}, mask, { hidden: false, opacity: 100, adj: { exposure: 1 } });
    const pm = prepareMasks([m], fullW || w, fullH || h)[0];
    const out = new Float32Array(w * h);
    if (!pm) return out;
    const full = { w, h, ox: 0, oy: 0 }, row = new Float32Array(w);
    for (let y = 0; y < h; y++) {
      const v = y / Math.max(1, h - 1);
      if (pm.grid) guideRow(pm.grid, v, w, row, null, full);
      for (let x = 0; x < w; x++) {
        let wv = pm.grid ? row[x] : pm.fn(x / Math.max(1, w - 1), v);
        if (pm.invert) wv = 1 - wv;
        out[y * w + x] = wv;
      }
    }
    return out;
  }


  // ---------------------------------------------------------------- KI-Auswahl (lokal)
  // Kantenverfeinerung einer groben Maske am Bildinhalt (Guided Filter nach He et al.)
  function guidedFilter(I, pm, w, h, r, eps) {
    const n = w * h, tmp = new Float32Array(n);
    const box = (a) => { const o = new Float32Array(n); boxBlur(a, w, h, r, tmp, o); return o; };
    const Ip = new Float32Array(n), II = new Float32Array(n);
    for (let i = 0; i < n; i++) { Ip[i] = I[i] * pm[i]; II[i] = I[i] * I[i]; }
    const mI = box(I), mP = box(pm), mIp = box(Ip), mII = box(II);
    const a = new Float32Array(n), b = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const cov = mIp[i] - mI[i] * mP[i], vr = mII[i] - mI[i] * mI[i];
      a[i] = cov / (vr + eps); b[i] = mP[i] - a[i] * mI[i];
    }
    const ma = box(a), mb = box(b), out = new Float32Array(n);
    for (let i = 0; i < n; i++) { const v = ma[i] * I[i] + mb[i]; out[i] = v < 0 ? 0 : v > 1 ? 1 : v; }
    return out;
  }
  // Lineares Bild verkleinern und in Anzeige-Werte (sRGB) umrechnen
  function displaySmall(src, sw, sh, long, isRaw) {
    const sc = Math.min(1, long / Math.max(sw, sh));
    const w = Math.max(8, Math.round(sw * sc)), h = Math.max(8, Math.round(sh * sc));
    const R = new Float32Array(w * h), G = new Float32Array(w * h), B = new Float32Array(w * h);
    const k = (isRaw ? Math.pow(2, 0.45) : 1) / 65535;
    const fx = sw / w, fy = sh / h;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, c = 0;
      const y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy)), x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx));
      for (let yy = y0; yy < y1; yy += Math.max(1, (y1 - y0) >> 1)) for (let xx = x0; xx < x1; xx += Math.max(1, (x1 - x0) >> 1)) {
        const i = (Math.min(sh - 1, yy) * sw + Math.min(sw - 1, xx)) * 3; r += src[i]; g += src[i + 1]; b += src[i + 2]; c++;
      }
      const j = y * w + x;
      R[j] = oetf(Math.min(1, r / c * k)); G[j] = oetf(Math.min(1, g / c * k)); B[j] = oetf(Math.min(1, b / c * k));
    }
    return { w, h, R, G, B };
  }
  /*
   * Himmel erkennen: Farbe (blau oder hell-neutral), wenig Struktur, Lage oben,
   * zusammenhängend vom oberen Rand aus. Liefert { w, h, rle } oder null.
   */
  function detectSky(src, sw, sh, isRaw) {
    const D = displaySmall(src, sw, sh, 640, isRaw), w = D.w, h = D.h, n = w * h;
    const Y = new Float32Array(n);
    for (let i = 0; i < n; i++) Y[i] = 0.2126 * D.R[i] + 0.7152 * D.G[i] + 0.0722 * D.B[i];
    // Struktur: Gradientenbetrag, geglättet
    const grad = new Float32Array(n);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      grad[i] = Math.abs(Y[i + 1] - Y[i - 1]) + Math.abs(Y[i + w] - Y[i - w]);
    }
    const tex = new Float32Array(n); boxBlur(grad, w, h, 2, new Float32Array(n), tex);
    const score = new Float32Array(n), cscore = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const r = D.R[i], g = D.G[i], b = D.B[i], mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx > 0 ? (mx - mn) / mx : 0;
      const blue = b >= r && b >= g * 0.92 && b > 0.25 ? Math.min(1, (b - r) * 3 + 0.35) * Math.min(1, b * 1.6) : 0;
      const over = Y[i] > 0.55 && sat < 0.18 ? Math.min(1, (Y[i] - 0.5) * 3) : 0;
      const flat = Math.max(0, 1 - tex[i] / 0.06);
      const pos = 1 - 0.5 * (Math.floor(i / w) / h);
      cscore[i] = Math.max(blue, over);
      score[i] = cscore[i] * flat * pos;
    }
    // Wachsen ab dem oberen Rand
    const mask = new Uint8Array(n), queue = new Int32Array(n);
    let qh = 0, qt = 0, rs = 0, gs = 0, bs = 0, cnt = 0;
    const top = Math.max(2, Math.round(h * 0.12));
    for (let y = 0; y < top; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (score[i] > 0.45) { mask[i] = 1; queue[qt++] = i; } }
    if (qt < w * 0.15) return null;
    while (qh < qt) {
      const i = queue[qh++]; rs += D.R[i]; gs += D.G[i]; bs += D.B[i]; cnt++;
      const x = i % w, y = (i / w) | 0;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of nb) {
        if (j < 0 || mask[j]) continue;
        const dc = Math.abs(D.R[j] - D.R[i]) + Math.abs(D.G[j] - D.G[i]) + Math.abs(D.B[j] - D.B[i]);
        if (score[j] > 0.25 && dc < 0.09 && tex[j] < 0.07) { mask[j] = 1; queue[qt++] = j; }
      }
    }
    if (cnt < n * 0.03) return null;
    // Himmel zwischen Ästen: ähnliche Farbe in der oberen Bildhälfte ergänzen
    const mr = rs / cnt, mg = gs / cnt, mb = bs / cnt;
    for (let i = 0; i < n; i++) {
      if (mask[i] || (i / w) > h * 0.7) continue;
      const dc = Math.abs(D.R[i] - mr) + Math.abs(D.G[i] - mg) + Math.abs(D.B[i] - mb);
      if (dc < 0.14 && cscore[i] > 0.3) mask[i] = 1;
    }
    // Eingeschlossene, glatte Flächen (Wolken) auffüllen
    const lab = new Int32Array(n).fill(-1);
    for (let s0 = 0; s0 < n; s0++) {
      if (mask[s0] || lab[s0] >= 0) continue;
      let qh2 = 0, qt2 = 0, border = false, texSum = 0, bright = 0;
      queue[qt2++] = s0; lab[s0] = s0;
      while (qh2 < qt2) {
        const i = queue[qh2++], x = i % w, y = (i / w) | 0;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border = true;
        texSum += tex[i]; bright += Y[i];
        const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
        for (const j of nb) if (j >= 0 && !mask[j] && lab[j] < 0) { lab[j] = s0; queue[qt2++] = j; }
      }
      if (!border && qt2 < n * 0.2 && texSum / qt2 < 0.05 && bright / qt2 > 0.45) for (let k = 0; k < qt2; k++) mask[queue[k]] = 1;
    }
    const pm = new Float32Array(n); for (let i = 0; i < n; i++) pm[i] = mask[i];
    const ref = guidedFilter(Y, pm, w, h, 4, 0.0015);
    const u8 = new Uint8Array(n); for (let i = 0; i < n; i++) u8[i] = Math.round(smooth((ref[i] - 0.15) / 0.7) * 255);
    return encodeMaskGrid(u8, w, h);
  }
  // Rohe KI-Maske (z. B. vom Motiv-Modell) an Bildkanten verfeinern
  function refineMask(prob, pw, ph, src, sw, sh, isRaw) {
    const D = displaySmall(src, sw, sh, 768, isRaw), w = D.w, h = D.h, n = w * h;
    const Y = new Float32Array(n), pm = new Float32Array(n);
    for (let i = 0; i < n; i++) Y[i] = 0.2126 * D.R[i] + 0.7152 * D.G[i] + 0.0722 * D.B[i];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const gx = x / (w - 1) * (pw - 1), gy = y / (h - 1) * (ph - 1), x0 = gx | 0, y0 = gy | 0, x1 = Math.min(pw - 1, x0 + 1), y1 = Math.min(ph - 1, y0 + 1), fx = gx - x0, fy = gy - y0;
      const a = prob[y0 * pw + x0] + (prob[y0 * pw + x1] - prob[y0 * pw + x0]) * fx, b = prob[y1 * pw + x0] + (prob[y1 * pw + x1] - prob[y1 * pw + x0]) * fx;
      pm[y * w + x] = a + (b - a) * fy;
    }
    const ref = guidedFilter(Y, pm, w, h, 3, 0.002);
    const u8 = new Uint8Array(n); for (let i = 0; i < n; i++) u8[i] = Math.round(smooth((ref[i] - 0.2) / 0.6) * 255);
    return encodeMaskGrid(u8, w, h);
  }


  // ---------------------------------------------------------------- Retusche
  // Fleck { x, y, r, sx, sy, feather }: Ziel- und Quellmitte normiert, r relativ zur Bildbreite.
  function ringMean(src, sw, sh, cx, cy, R) {
    const acc = [0, 0, 0]; let n = 0;
    const r0 = R * 1.08, r1 = R * 1.45, step = Math.max(1, Math.floor(R / 10));
    const x0 = Math.max(0, Math.floor(cx - r1)), x1 = Math.min(sw - 1, Math.ceil(cx + r1));
    const y0 = Math.max(0, Math.floor(cy - r1)), y1 = Math.min(sh - 1, Math.ceil(cy + r1));
    for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) {
      const d = Math.hypot(x - cx, y - cy);
      if (d < r0 || d > r1) continue;
      const i = (y * sw + x) * 3; acc[0] += src[i]; acc[1] += src[i + 1]; acc[2] += src[i + 2]; n++;
    }
    return n ? acc.map((v) => v / n) : null;
  }
  function sampleBil(src, sw, sh, x, y, c) {
    if (x < 0) x = 0; else if (x > sw - 1) x = sw - 1;
    if (y < 0) y = 0; else if (y > sh - 1) y = sh - 1;
    const xi = x | 0, yi = y | 0, x1 = xi + 1 < sw ? xi + 1 : xi, y1 = yi + 1 < sh ? yi + 1 : yi, fx = x - xi, fy = y - yi;
    const a = src[(yi * sw + xi) * 3 + c], b = src[(yi * sw + x1) * 3 + c], d = src[(y1 * sw + xi) * 3 + c], e = src[(y1 * sw + x1) * 3 + c];
    const t = a + (b - a) * fx, u = d + (e - d) * fx; return t + (u - t) * fy;
  }
  /*
   * Wendet Flecken an. Liest aus src (ganzes Bild sw×sh), schreibt in dst
   * (Ausschnitt dw×dh ab dox/doy desselben Bildes; dst darf src sein).
   */
  function applySpots(dst, dw, dh, dox, doy, src, sw, sh, spots) {
    for (const sp of spots || []) {
      const cx = sp.x * sw, cy = sp.y * sh, R = Math.max(1, sp.r * sw), qx = sp.sx * sw, qy = sp.sy * sh;
      const mt = ringMean(src, sw, sh, cx, cy, R), ms = ringMean(src, sw, sh, qx, qy, R);
      const k = [1, 1, 1];
      if (mt && ms) for (let c = 0; c < 3; c++) k[c] = Math.max(0.33, Math.min(3, (mt[c] + 64) / (ms[c] + 64)));
      const fe = Math.max(0.02, Math.min(1, sp.feather == null ? 0.35 : sp.feather)), inner = 1 - fe;
      const bx0 = Math.max(dox, Math.floor(cx - R)), bx1 = Math.min(dox + dw - 1, Math.ceil(cx + R));
      const by0 = Math.max(doy, Math.floor(cy - R)), by1 = Math.min(doy + dh - 1, Math.ceil(cy + R));
      if (bx0 > bx1 || by0 > by1) continue;
      const pw = bx1 - bx0 + 1, patch = new Float32Array(pw * (by1 - by0 + 1) * 4);
      for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / R;
        const j = ((y - by0) * pw + (x - bx0)) * 4;
        if (d >= 1) { patch[j + 3] = 0; continue; }
        const wgt = d <= inner ? 1 : smooth((1 - d) / fe);
        const px = x - cx + qx, py = y - cy + qy;
        for (let c = 0; c < 3; c++) patch[j + c] = sampleBil(src, sw, sh, px, py, c) * k[c];
        patch[j + 3] = wgt;
      }
      for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
        const j = ((y - by0) * pw + (x - bx0)) * 4, wgt = patch[j + 3];
        if (!wgt) continue;
        const i = ((y - doy) * dw + (x - dox)) * 3;
        for (let c = 0; c < 3; c++) { const v = dst[i + c] + (patch[j + c] - dst[i + c]) * wgt; dst[i + c] = v < 0 ? 0 : v > 65535 ? 65535 : v; }
      }
    }
    return dst;
  }
  // Schätzt Mitte und Größe eines Flecks rund um den Klickpunkt
  function estimateSpot(src, sw, sh, x, y, r0) {
    const lumAt = (px, py) => { const xi = Math.min(sw - 1, Math.max(0, Math.round(px))), yi = Math.min(sh - 1, Math.max(0, Math.round(py))), i = (yi * sw + xi) * 3; return Math.log2(0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2] + 64); };
    let cx = x * sw, cy = y * sh;
    const R0 = Math.max(2, r0 * sw);
    // Mitte: Schwerpunkt der Abweichung vom Umfeld
    const bg = (() => { let a = 0, n = 0; for (let k = 0; k < 32; k++) { const t = k / 32 * Math.PI * 2; a += lumAt(cx + Math.cos(t) * R0 * 2.2, cy + Math.sin(t) * R0 * 2.2); n++; } return a / n; })();
    let wx = 0, wy = 0, ws = 0;
    const step = Math.max(1, R0 / 8);
    for (let dy = -R0 * 1.6; dy <= R0 * 1.6; dy += step) for (let dx = -R0 * 1.6; dx <= R0 * 1.6; dx += step) {
      if (dx * dx + dy * dy > R0 * R0 * 2.56) continue;
      const d = Math.abs(lumAt(cx + dx, cy + dy) - bg);
      if (d > 0.05) { wx += dx * d; wy += dy * d; ws += d; }
    }
    if (ws > 0) { cx += wx / ws; cy += wy / ws; }
    // Radius: wo das Ringprofil wieder dem Umfeld entspricht
    const prof = (rr) => { let a = 0; for (let k = 0; k < 24; k++) { const t = k / 24 * Math.PI * 2; a += lumAt(cx + Math.cos(t) * rr, cy + Math.sin(t) * rr); } return a / 24; };
    const outer = prof(R0 * 3);
    let edge = 0;
    for (let f = 0.2; f <= 2.4; f += 0.1) { if (Math.abs(prof(R0 * f) - outer) > 0.04) edge = f; }
    const rr = edge ? Math.max(r0, (edge + 0.15) * R0 * 1.3 / sw) : r0;
    return { x: cx / sw, y: cy / sh, r: Math.min(rr, r0 * 3) };
  }
  // Sucht in der Umgebung eine passende Quelle (ähnliche Struktur am Rand, ruhiges Inneres)
  function findSpotSource(src, sw, sh, x, y, r) {
    const cx = x * sw, cy = y * sh, R = Math.max(2, r * sw);
    const lum = (i) => Math.log2(0.2126 * src[i] + 0.7152 * src[i + 1] + 0.0722 * src[i + 2] + 64);
    const N = 24, ringPts = [];
    for (let a = 0; a < N; a++) for (const f of [1.15, 1.4]) ringPts.push([Math.cos(a / N * Math.PI * 2) * R * f, Math.sin(a / N * Math.PI * 2) * R * f]);
    const innerPts = [];
    for (let a = 0; a < 12; a++) for (const f of [0.3, 0.7]) innerPts.push([Math.cos(a / 12 * Math.PI * 2) * R * f, Math.sin(a / 12 * Math.PI * 2) * R * f]);
    const at = (px, py) => lum((Math.min(sh - 1, Math.max(0, Math.round(py))) * sw + Math.min(sw - 1, Math.max(0, Math.round(px)))) * 3);
    const ref = ringPts.map(([dx, dy]) => at(cx + dx, cy + dy));
    const refMean = ref.reduce((a, b) => a + b, 0) / ref.length;
    let best = null;
    for (const dist of [2.4, 3.2, 4.2, 5.5]) for (let a = 0; a < 16; a++) {
      const qx = cx + Math.cos(a / 16 * Math.PI * 2) * R * dist, qy = cy + Math.sin(a / 16 * Math.PI * 2) * R * dist;
      if (qx - R * 1.5 < 0 || qy - R * 1.5 < 0 || qx + R * 1.5 > sw - 1 || qy + R * 1.5 > sh - 1) continue;
      const vals = ringPts.map(([dx, dy]) => at(qx + dx, qy + dy));
      const mean = vals.reduce((p, q) => p + q, 0) / vals.length;
      let cost = 0;
      for (let i = 0; i < vals.length; i++) { const d = (vals[i] - mean) - (ref[i] - refMean); cost += d * d; }
      cost /= vals.length;
      cost += Math.abs(mean - refMean) * 0.15;
      // Inneres soll ruhig sein (keinen anderen Fleck kopieren)
      const inn = innerPts.map(([dx, dy]) => at(qx + dx, qy + dy)), im = inn.reduce((p, q) => p + q, 0) / inn.length;
      let iv = 0; for (const v of inn) iv += (v - im) * (v - im); iv /= inn.length;
      cost += iv * 0.6 + dist * 0.002;
      if (!best || cost < best.cost) best = { cost, sx: qx / sw, sy: qy / sh };
    }
    if (!best) { const qx = Math.min(sw - R * 2, Math.max(R * 2, cx + R * 3)); best = { sx: qx / sw, sy: y }; }
    return { sx: best.sx, sy: best.sy };
  }


  // ---------------------------------------------------------------- KI-Auswahl im Rahmen
  // Ausschnitt eines linearen Bildes (rect normiert) als eigenes Bild
  function cropLinear(img, rect) {
    const x0 = Math.max(0, Math.floor(rect.x * img.w)), y0 = Math.max(0, Math.floor(rect.y * img.h));
    const x1 = Math.min(img.w, Math.ceil((rect.x + rect.w) * img.w)), y1 = Math.min(img.h, Math.ceil((rect.y + rect.h) * img.h));
    const w = Math.max(2, x1 - x0), h = Math.max(2, y1 - y0), out = new Uint16Array(w * h * 3);
    for (let y = 0; y < h; y++) out.set(img.data.subarray(((y0 + y) * img.w + x0) * 3, ((y0 + y) * img.w + x0 + w) * 3), y * w * 3);
    return Object.assign({}, img, { w, h, data: out, rect: { x: x0 / img.w, y: y0 / img.h, w: w / img.w, h: h / img.h } });
  }
  // Rahmen um ca. 10 % (mind. 2 % des Bildes) erweitern
  function expandBox(box, frac) {
    const mx = Math.max(box.w * (frac == null ? 0.1 : frac), 0.02), my = Math.max(box.h * (frac == null ? 0.1 : frac), 0.02);
    const x = Math.max(0, box.x - mx), y = Math.max(0, box.y - my);
    return { x, y, w: Math.min(1, box.x + box.w + mx) - x, h: Math.min(1, box.y + box.h + my) - y };
  }
  /*
   * Setzt eine Maske, die für den Bereich „outer“ berechnet wurde, in ein Raster
   * des ganzen Bildes. Außerhalb des Rahmens „box“ wird sie weich auf 0 geblendet.
   */
  function placeMaskInBox(grid, outer, box, aspect) {
    const L = 1024, W = aspect >= 1 ? L : Math.round(L * aspect), H = aspect >= 1 ? Math.round(L / aspect) : L;
    const u8 = new Uint8Array(W * H);
    const mx = Math.max(1e-4, Math.min(box.x - outer.x, outer.x + outer.w - box.x - box.w, 0.5) || 0.01);
    const my = Math.max(1e-4, Math.min(box.y - outer.y, outer.y + outer.h - box.y - box.h, 0.5) || 0.01);
    const fx = Math.max(mx, 0.004), fy = Math.max(my, 0.004);
    for (let y = 0; y < H; y++) {
      const v = (y + 0.5) / H;
      if (v < outer.y || v > outer.y + outer.h) continue;
      const dy = v < box.y ? (box.y - v) / fy : v > box.y + box.h ? (v - box.y - box.h) / fy : 0;
      for (let x = 0; x < W; x++) {
        const u = (x + 0.5) / W;
        if (u < outer.x || u > outer.x + outer.w) continue;
        const dx = u < box.x ? (box.x - u) / fx : u > box.x + box.w ? (u - box.x - box.w) / fx : 0;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d >= 1) continue;
        const fall = smooth(1 - d);
        const gx = Math.min(grid.w - 1, Math.max(0, (u - outer.x) / outer.w * (grid.w - 1)));
        const gy = Math.min(grid.h - 1, Math.max(0, (v - outer.y) / outer.h * (grid.h - 1)));
        const x0 = gx | 0, y0 = gy | 0, x1 = Math.min(grid.w - 1, x0 + 1), y1 = Math.min(grid.h - 1, y0 + 1), ax = gx - x0, ay = gy - y0, g = grid.data;
        const t = g[y0 * grid.w + x0] + (g[y0 * grid.w + x1] - g[y0 * grid.w + x0]) * ax;
        const b = g[y1 * grid.w + x0] + (g[y1 * grid.w + x1] - g[y1 * grid.w + x0]) * ax;
        u8[y * W + x] = Math.round((t + (b - t) * ay) * fall * 255);
      }
    }
    return encodeMaskGrid(u8, W, H);
  }

  // Rauschreduzierung: oberhalb von 50 kräftiger zupacken (hohe ISO)
  function nrBoost(v, base) { const t = Math.max(0, (v - 50) / 50); return base * (1 + 0.6 * t * t); }
  // Vorschlag für die Rauschreduzierung anhand der ISO-Zahl (RAW stärker, JPEG ist in der Kamera schon entrauscht)
  function noiseForIso(iso, isRaw) {
    iso = +iso || 100;
    const st = Math.log2(Math.max(50, iso) / 400); // Blendenstufen über ISO 400
    const f = isRaw ? 1 : 0.5;
    const r = (v, lo, hi) => Math.round(Math.max(lo, Math.min(hi, v)));
    return {
      nrLuma: r(f * (st <= 0 ? 0 : 6 + 14 * st), 0, 90),
      nrColor: r(f * (25 + 9 * Math.max(0, st)), isRaw ? 20 : 0, 85),
      nrDetail: r(55 - 4 * Math.max(0, st), 30, 60)
    };
  }

  // ---------------------------------------------------------------- Tonkurve (LUT)
  // LUT über linearen Wert 0..XMAX, quadratisch verteilt (feiner in den Tiefen)
  const XMAX = 32, LUTN = 8192;
  const S0 = 0.8; // Beginn der weichen Schulter (RAW)
  function shoulder(x) { return x > S0 ? S0 + (1 - S0) * (1 - Math.exp(-(x - S0) / (1 - S0))) : x; }
  // Kontrast-Drehpunkt: dort, wo die Mitteltöne des Bildes nach der Belichtung liegen.
  // So bleibt der Kontrast gleich, wenn nur die Belichtung geändert wird.
  function contrastPivot(midLog, s, isRaw) {
    if (midLog == null || !isFinite(midLog)) return 0.46;
    const lin = Math.pow(2, midLog + s.exposure + (isRaw ? 0.45 : 0));
    const y = oetf(Math.min(isRaw ? shoulder(lin) : lin, 1));
    return Math.max(0.12, Math.min(0.7, y));
  }
  function buildToneLUT(s, isRaw, pivot) {
    const lut = new Float32Array(LUTN + 2);
    const c = (s.contrast + (isRaw ? 22 : 0)) / 100;
    const k = Math.pow(2, c * 1.25), p = pivot || 0.46;
    const wv = s.whites / 100, bv = s.blacks / 100;
    for (let i = 0; i <= LUTN + 1; i++) {
      const t = i / LUTN, x = t * t * XMAX;
      let xc = x;
      if (isRaw) xc = shoulder(x); // weiche Schulter statt hartem Abschneiden
      let y = oetf(Math.min(xc, 1));
      // Kontrast (S-Kurve um Mittelgrau)
      if (k !== 1) y = y < p ? p * Math.pow(y / p, k) : 1 - (1 - p) * Math.pow((1 - y) / (1 - p), k);
      // Weiß / Schwarz
      if (wv) y = wv > 0 ? y + wv * 0.35 * Math.pow(y, 3) * (1 - y * 0.4) : y * (1 + wv * 0.25 * Math.pow(y, 2));
      if (bv) y = bv > 0 ? y + bv * 0.18 * Math.pow(1 - y, 4) : y - (-bv) * 0.12 * Math.pow(1 - y, 5) * (y < 0.5 ? 1 : 1);
      lut[i] = clamp01(y);
    }
    return lut;
  }
  function lutLookup(lut, x) {
    if (x <= 0) return lut[0];
    let t = Math.sqrt(x / XMAX) * LUTN;
    if (t >= LUTN) return lut[LUTN];
    const i = t | 0, f = t - i;
    return lut[i] + (lut[i + 1] - lut[i]) * f;
  }


  // ---------------------------------------------------------------- Gradationskurve
  // Monotone kubische Interpolation (Fritsch–Carlson) durch die Kurvenpunkte
  function curveFn(ptsIn) {
    const pts = (ptsIn || [[0, 0], [1, 1]]).slice().sort((a, b) => a[0] - b[0]);
    const n = pts.length;
    if (n < 2) return (x) => x;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const d = [], m = new Array(n);
    for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / Math.max(1e-6, xs[i + 1] - xs[i]));
    m[0] = d[0]; m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
      if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
      const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
      if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
    }
    return (x) => {
      if (x <= xs[0]) return ys[0];
      if (x >= xs[n - 1]) return ys[n - 1];
      let i = 0; while (i < n - 2 && x > xs[i + 1]) i++;
      const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
    };
  }
  const CN = 1024;
  function buildCurveLUTs(curve) {
    if (!curve || ['rgb', 'r', 'g', 'b'].every((c) => curveIsIdentity(curve[c]))) return null;
    const fm = curveFn(curve.rgb), fc = [curveFn(curve.r), curveFn(curve.g), curveFn(curve.b)];
    const L = [new Float32Array(CN + 1), new Float32Array(CN + 1), new Float32Array(CN + 1)];
    for (let i = 0; i <= CN; i++) {
      const y = clamp01(fm(i / CN));
      for (let c = 0; c < 3; c++) L[c][i] = clamp01(fc[c](y));
    }
    return L;
  }
  function curveLook(t, x) { if (x <= 0) return t[0]; if (x >= 1) return t[CN]; const f = x * CN, i = f | 0; return t[i] + (t[i + 1] - t[i]) * (f - i); }

  // ---------------------------------------------------------------- Farbmischer (HSL)
  // Rot, Orange, Gelb, Grün, Aquamarin, Blau, Lila, Magenta
  const HSL_CENTERS = [0, 30, 60, 120, 180, 240, 270, 300];
  function buildHslLUT(hsl) {
    if (!hsl || ![...hsl.hue, ...hsl.sat, ...hsl.lum].some((v) => v)) return null;
    const H = new Float32Array(360), S = new Float32Array(360), Lm = new Float32Array(360);
    for (let h = 0; h < 360; h++) {
      let k = 7;
      for (let i = 0; i < 8; i++) if (h >= HSL_CENTERS[i]) k = i;
      const a = HSL_CENTERS[k], bI = (k + 1) % 8, b = HSL_CENTERS[bI] + (bI === 0 ? 360 : 0);
      let t = (h - a) / (b - a); t = t * t * (3 - 2 * t);
      const mix = (arr) => arr[k] + (arr[bI] - arr[k]) * t;
      const span = Math.min(b - a, a - HSL_CENTERS[(k + 7) % 8] + (k === 0 ? 360 : 0));
      H[h] = mix(hsl.hue) / 100 * Math.min(30, span * 0.75);
      S[h] = mix(hsl.sat) / 100;
      Lm[h] = mix(hsl.lum) / 100;
    }
    return { H, S, L: Lm };
  }
  function applyHsl(T, rgb) {
    let r = rgb[0], g = rgb[1], b = rgb[2];
    const mx = r > g ? (r > b ? r : b) : (g > b ? g : b), mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
    const c = mx - mn;
    if (c < 1e-4 || mx <= 0) return;
    let h;
    if (mx === r) h = ((g - b) / c) % 6; else if (mx === g) h = (b - r) / c + 2; else h = (r - g) / c + 4;
    h *= 60; if (h < 0) h += 360;
    const hi = Math.min(359, h | 0);
    const sat = c / mx;
    let v = mx, s2 = sat * (1 + T.S[hi]);
    const nh = (h + T.H[hi] + 360) % 360;
    // Helligkeit nur in farbigen Bereichen ändern
    if (T.L[hi]) v *= Math.pow(2, T.L[hi] * 1.1 * Math.min(1, sat * 1.4));
    s2 = s2 < 0 ? 0 : s2 > 1 ? 1 : s2;
    const C = v * s2, X = C * (1 - Math.abs(((nh / 60) % 2) - 1)), m = v - C;
    let rr, gg, bb;
    if (nh < 60) { rr = C; gg = X; bb = 0; } else if (nh < 120) { rr = X; gg = C; bb = 0; } else if (nh < 180) { rr = 0; gg = C; bb = X; }
    else if (nh < 240) { rr = 0; gg = X; bb = C; } else if (nh < 300) { rr = X; gg = 0; bb = C; } else { rr = C; gg = 0; bb = X; }
    rgb[0] = rr + m; rgb[1] = gg + m; rgb[2] = bb + m;
  }


  // ---------------------------------------------------------------- Rauschreduzierung (Wavelet)
  // À-trous-Zerlegung mit B3-Spline; Koeffizienten je Ebene mit nicht-negativer
  // Garotte gedämpft. Ebenen beziehen sich auf die volle Auflösung, damit
  // Vorschau und Export gleich wirken.
  const NR_LUMA = [0.040, 0.022, 0.012, 0.0065, 0.0035];
  const NR_CHROMA = [0.050, 0.045, 0.038, 0.030, 0.022];
  function nrLevels(scale, base, amount) {
    const shift = Math.log2(Math.max(1e-3, scale)); // < 0 bei verkleinerter Vorschau
    const out = [];
    for (let j = 0; j < base.length; j++) {
      const k = Math.round(j + shift);
      if (k < 0) continue;
      if (out.some((l) => l.k === k)) continue;
      out.push({ k, hole: 1 << k, thr: base[j] * amount });
    }
    return out;
  }
  // Einzelne Ausreißerpixel (Impulsrauschen) durch den Median der Nachbarn ersetzen
  function despeckle(Y, w, h, thr) {
    const out = Float32Array.from(Y), nb = new Float32Array(8);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, v = Y[i];
      nb[0] = Y[i - w - 1]; nb[1] = Y[i - w]; nb[2] = Y[i - w + 1]; nb[3] = Y[i - 1]; nb[4] = Y[i + 1]; nb[5] = Y[i + w - 1]; nb[6] = Y[i + w]; nb[7] = Y[i + w + 1];
      let mn = nb[0], mx = nb[0], sum = 0;
      for (let k = 0; k < 8; k++) { const a = nb[k]; if (a < mn) mn = a; if (a > mx) mx = a; sum += a; }
      if ((v < mn - thr) || (v > mx + thr)) { nb.sort(); out[i] = (nb[3] + nb[4]) / 2; }
      else if (Math.abs(v - sum / 8) > thr * 2.5) { nb.sort(); const md = (nb[3] + nb[4]) / 2; out[i] = v + (md - v) * 0.7; }
    }
    Y.set(out);
  }
  function nrMargin(levels) { let m = 0; for (const l of levels) m += 2 * l.hole; return m + 2; }
  function b3Smooth(src, dst, tmp, w, h, hole) {
    for (let y = 0; y < h; y++) {
      const o = y * w;
      for (let x = 0; x < w; x++) {
        const a = x - 2 * hole < 0 ? 0 : x - 2 * hole, b = x - hole < 0 ? 0 : x - hole;
        const c = x + hole > w - 1 ? w - 1 : x + hole, d = x + 2 * hole > w - 1 ? w - 1 : x + 2 * hole;
        tmp[o + x] = (src[o + a] + 4 * src[o + b] + 6 * src[o + x] + 4 * src[o + c] + src[o + d]) * 0.0625;
      }
    }
    for (let y = 0; y < h; y++) {
      const a = (y - 2 * hole < 0 ? 0 : y - 2 * hole) * w, b = (y - hole < 0 ? 0 : y - hole) * w;
      const c = (y + hole > h - 1 ? h - 1 : y + hole) * w, d = (y + 2 * hole > h - 1 ? h - 1 : y + 2 * hole) * w, o = y * w;
      for (let x = 0; x < w; x++) dst[o + x] = (tmp[a + x] + 4 * tmp[b + x] + 6 * tmp[o + x] + 4 * tmp[c + x] + tmp[d + x]) * 0.0625;
    }
  }
  function waveletDenoise(plane, w, h, levels, keep) {
    if (!levels.length) return;
    const n = w * h, maxK = Math.max(...levels.map((l) => l.k));
    const tmp = new Float32Array(n), acc = new Float32Array(n);
    let cur = Float32Array.from(plane), next = new Float32Array(n);
    for (let k = 0; k <= maxK; k++) {
      b3Smooth(cur, next, tmp, w, h, 1 << k);
      const L = levels.find((l) => l.k === k);
      const t2 = L ? L.thr * L.thr : 0;
      for (let i = 0; i < n; i++) {
        const c = cur[i] - next[i];
        if (t2) {
          const c2 = c * c;
          const g = c2 > t2 ? c * (1 - t2 / c2) : 0;
          acc[i] += g + (c - g) * keep;
        } else acc[i] += c;
      }
      const t = cur; cur = next; next = t;
    }
    for (let i = 0; i < n; i++) plane[i] = cur[i] + acc[i];
  }

  // ---------------------------------------------------------------- Render
  /*
   * opts: { y0, y1 (Ausgabezeilen), out: 'rgba8' | 'rgb16', scale (Pixelmaßstab
   *         relativ zur Originalauflösung, für Radien), crop (normiert, für Vignette) }
   */
  function render(src, sw, sh, isRaw, settings, guides, opts) {
    opts = opts || {};
    const s = normalize(settings, isRaw);
    const y0 = opts.y0 || 0, y1 = opts.y1 == null ? sh : opts.y1;
    const scale = opts.scale || 1;

    // Radien in Pixeln dieser Auflösung
    const rSharp = Math.max(0.5, s.sharpenRadius * scale);
    const lvL = s.nrLuma > 0 ? nrLevels(scale, NR_LUMA, Math.pow(s.nrLuma / 100, 1.2) * nrBoost(s.nrLuma, 1.6)) : [];
    const lvC = s.nrColor > 0 ? nrLevels(scale, NR_CHROMA, Math.pow(s.nrColor / 100, 1.1) * nrBoost(s.nrColor, 1.8)) : [];
    const rNRc = lvC.length, rNRl = lvL.length;
    const needNb = s.sharpen > 0 || rNRc || rNRl;
    const margin = needNb ? Math.ceil(Math.max(rSharp * 3, nrMargin(lvL), nrMargin(lvC))) + 2 : 0;
    const ya = Math.max(0, y0 - margin), yb = Math.min(sh, y1 + margin);
    const n = (yb - ya) * sw;

    // Weißabgleich + Belichtung als Kanalfaktoren
    const kt = s.temp / 100, kn = s.tint / 100;
    let mr = Math.pow(2, 0.32 * kt), mg = Math.pow(2, -0.22 * kn), mb = Math.pow(2, -0.5 * kt);
    const norm = 1 / (0.2126 * mr + 0.7152 * mg + 0.0722 * mb);
    const ev = Math.pow(2, s.exposure + (isRaw ? 0.45 : 0)) / 65535 * norm;
    mr *= ev; mg *= ev; mb *= ev;
    const logEv = Math.log2(Math.pow(2, s.exposure + (isRaw ? 0.45 : 0)));

    const lut = buildToneLUT(s, isRaw, contrastPivot(guides && guides.midLog, s, isRaw));
    const sh_ = s.shadows / 100, hl_ = s.highlights / 100, cl_ = s.clarity / 100;
    const full0 = opts.full || { w: sw, h: sh, ox: 0, oy: 0 };
    const PM = prepareMasks(s.masks, full0.w, full0.h);
    const mNeedLocal = PM.some((p) => p.adj.shadows || p.adj.highlights);
    const mNeedClar = PM.some((p) => p.adj.clarity);
    const useLocal = sh_ !== 0 || hl_ !== 0 || mNeedLocal;
    const useClar = (cl_ !== 0 || mNeedClar) && guides;
    const satF = 1 + s.saturation / 100, vib = s.vibrance / 100;
    const CL = buildCurveLUTs(s.curve), HT = buildHslLUT(s.hsl), tmp3 = [0, 0, 0];
    const vig = s.vignette / 100;
    const cr = opts.crop || s.geom.crop;
    const vcx = cr.x + cr.w / 2, vcy = cr.y + cr.h / 2;
    const vrx = Math.max(1e-3, cr.w / 2), vry = Math.max(1e-3, cr.h / 2);

    const R = new Float32Array(n), G = new Float32Array(n), B = new Float32Array(n);
    // Ausschnitt-Rendering (1:1-Ansicht): Koordinaten auf das Gesamtbild beziehen
    const full = opts.full || { w: sw, h: sh, ox: 0, oy: 0 };
    const invW = 1 / Math.max(1, full.w - 1), invH = 1 / Math.max(1, full.h - 1);
    // Verstärkung für Lichter/Tiefen als LUT über log2-Helligkeit (-12..+4)
    const GL = 2048, GLmin = -12, GLspan = 16;
    let gainLut = null;
    if ((sh_ !== 0 || hl_ !== 0) && guides) {
      gainLut = new Float32Array(GL + 1);
      for (let i = 0; i <= GL; i++) {
        const lm = GLmin + i / GL * GLspan;
        let t = (lm + 9) / 9; t = t < 0 ? 0 : t > 1 ? 1 : t;
        let gain = 0;
        if (sh_) { const w = 1 - t; gain += sh_ * 1.7 * w * w * (sh_ > 0 ? 1 : 0.6); }
        if (hl_) gain += hl_ * 1.6 * t * t * t;
        gainLut[i] = Math.pow(2, gain);
      }
    }
    const rowA = (gainLut || mNeedLocal) && guides ? new Float32Array(sw) : null;
    const dhz = s.dehaze / 100, HZ = dhz && guides && guides.haze ? guides.haze : null;
    const rowHz = HZ ? new Float32Array(sw) : null;
    const hA = HZ ? HZ.A : null;
    const mRows = PM.map(() => new Float32Array(sw));
    const nM = PM.length;
    const p46 = 0.46;
    const rowB = useClar ? new Float32Array(sw) : null;
    const clarMap = useClar ? (lb) => lutLookup(lut, Math.pow(2, lb + logEv)) : null;

    for (let y = ya; y < yb; y++) {
      const v = (y + full.oy) * invH;
      const rowS = y * sw * 3, rowD = (y - ya) * sw;
      if (rowA) guideRow(guides.a, v, sw, rowA, null, full);
      if (rowB) guideRow(guides.b, v, sw, rowB, clarMap, full);
      if (rowHz) guideRow(HZ, v, sw, rowHz, null, full);
      for (let mi = 0; mi < nM; mi++) {
        const pm = PM[mi], row = mRows[mi];
        if (pm.grid) guideRow(pm.grid, v, sw, row, null, full);
        else for (let x = 0; x < sw; x++) row[x] = pm.fn((x + full.ox) * invW, v);
        if (pm.invert) for (let x = 0; x < sw; x++) row[x] = 1 - row[x];
        if (pm.op !== 1) for (let x = 0; x < sw; x++) row[x] *= pm.op;
      }
      for (let x = 0; x < sw; x++) {
        // lokale Anpassungen aus Masken aufsummieren
        let aEV = 0, aT = 0, aN = 0, aSh = 0, aHl = 0, aC = 0, aCl = 0, aSat = 0, anyM = false;
        for (let mi = 0; mi < nM; mi++) {
          const wv = mRows[mi][x];
          if (wv > 0.002) {
            const a = PM[mi].adj; anyM = true;
            aEV += wv * a.exposure; aT += wv * a.temp; aN += wv * a.tint; aSh += wv * a.shadows;
            aHl += wv * a.highlights; aC += wv * a.contrast; aCl += wv * a.clarity; aSat += wv * a.saturation;
          }
        }
        const i = rowS + x * 3;
        let r, g, b;
        if (rowHz) {
          let vr = src[i] / 65535, vg = src[i + 1] / 65535, vb = src[i + 2] / 65535;
          const t = rowHz[x];
          if (dhz > 0) {
            const te = Math.max(0.12, 1 - dhz * (1 - t));
            vr = (vr - hA[0]) / te + hA[0]; vg = (vg - hA[1]) / te + hA[1]; vb = (vb - hA[2]) / te + hA[2];
          } else {
            const te = 1 + dhz * 0.6 * (0.4 + 0.6 * (1 - t));
            vr = vr * te + hA[0] * (1 - te); vg = vg * te + hA[1] * (1 - te); vb = vb * te + hA[2] * (1 - te);
          }
          r = Math.max(0, vr) * 65535 * mr; g = Math.max(0, vg) * 65535 * mg; b = Math.max(0, vb) * 65535 * mb;
        } else { r = src[i] * mr; g = src[i + 1] * mg; b = src[i + 2] * mb; }
        const u = (x + full.ox) * invW;
        if (anyM && (aEV || aT || aN)) {
          r *= Math.pow(2, aEV + 0.0032 * aT); g *= Math.pow(2, aEV - 0.0022 * aN); b *= Math.pow(2, aEV - 0.005 * aT);
        }
        if (rowA) {
          const lp = fastLog2(0.2126 * r + 0.7152 * g + 0.0722 * b + 1e-5);
          const lm = 0.45 * lp + 0.55 * (rowA[x] + logEv + (anyM ? aEV : 0));
          let gi = (lm - GLmin) / GLspan * GL;
          gi = gi < 0 ? 0 : gi > GL ? GL : gi;
          let m = gainLut ? gainLut[gi | 0] : 1;
          if (anyM && (aSh || aHl)) {
            let t = (lm + 9) / 9; t = t < 0 ? 0 : t > 1 ? 1 : t;
            const w1 = 1 - t;
            m *= Math.pow(2, aSh / 100 * 1.7 * w1 * w1 * (aSh > 0 ? 1 : 0.6) + aHl / 100 * 1.6 * t * t * t);
          }
          r *= m; g *= m; b *= m;
        }
        r = lutLookup(lut, r); g = lutLookup(lut, g); b = lutLookup(lut, b);
        if (anyM && aC) {
          const k = Math.pow(2, aC / 100 * 1.25);
          r = r < p46 ? p46 * Math.pow(r / p46, k) : 1 - (1 - p46) * Math.pow(Math.max(0, 1 - r) / (1 - p46), k);
          g = g < p46 ? p46 * Math.pow(g / p46, k) : 1 - (1 - p46) * Math.pow(Math.max(0, 1 - g) / (1 - p46), k);
          b = b < p46 ? p46 * Math.pow(b / p46, k) : 1 - (1 - p46) * Math.pow(Math.max(0, 1 - b) / (1 - p46), k);
        }
        const clEff = cl_ + (anyM ? aCl / 100 : 0);
        if (rowB && clEff) {
          const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          const d = (Y - rowB[x]) * clEff * 1.1 * (4 * Y * (1 - Y));
          r += d; g += d; b += d;
        }
        if (CL) { r = curveLook(CL[0], r); g = curveLook(CL[1], g); b = curveLook(CL[2], b); }
        if (HT) { tmp3[0] = r; tmp3[1] = g; tmp3[2] = b; applyHsl(HT, tmp3); r = tmp3[0]; g = tmp3[1]; b = tmp3[2]; }
        // Dynamik / Sättigung / Schwarzweiß
        let Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const satE = anyM && aSat ? satF * Math.max(0, 1 + aSat / 100) : satF;
        if (s.bw) { r = g = b = Y; }
        else if (satE !== 1 || vib) {
          const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
          const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
          const chroma = mx - mn;
          const f = satE * (1 + vib * (vib > 0 ? (1 - chroma) * (1 - chroma) : 1));
          r = Y + (r - Y) * f; g = Y + (g - Y) * f; b = Y + (b - Y) * f;
        }
        if (vig) {
          const dx = (u - vcx) / vrx, dy = (v - vcy) / vry;
          const rr = Math.min(1.5, (dx * dx + dy * dy) / 2);
          const w = rr * Math.sqrt(rr) * 0.9;
          if (vig < 0) { const m = 1 + vig * w; r *= m; g *= m; b *= m; }
          else { r += (1 - r) * vig * w; g += (1 - g) * vig * w; b += (1 - b) * vig * w; }
        }
        R[rowD + x] = r; G[rowD + x] = g; B[rowD + x] = b;
      }
    }

    const hS = yb - ya;
    // ---- Nachbarschaftsoperationen in YCbCr
    if (needNb) {
      const Yc = new Float32Array(n), Cb = new Float32Array(n), Cr = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const yv = 0.2126 * R[i] + 0.7152 * G[i] + 0.0722 * B[i];
        Yc[i] = yv; Cb[i] = B[i] - yv; Cr[i] = R[i] - yv;
      }
      const tmp = new Float32Array(n);
      if (rNRc) { waveletDenoise(Cb, sw, hS, lvC, 0.05); waveletDenoise(Cr, sw, hS, lvC, 0.05); }
      if (rNRl && scale > 0.45 && s.nrLuma >= 25) despeckle(Yc, sw, hS, NR_LUMA[0] * Math.pow(s.nrLuma / 100, 1.2) * 1.2);
      if (rNRl) waveletDenoise(Yc, sw, hS, lvL, (s.nrDetail == null ? 50 : s.nrDetail) / 100 * 0.45);
      if (s.sharpen > 0) {
        const amt = s.sharpen / 100 * 1.4;
        const bl = new Float32Array(n);
        const rb = Math.max(1, Math.round(rSharp));
        boxBlur(Yc, sw, hS, rb, tmp, bl);
        if (rSharp >= 1.5) boxBlur(bl, sw, hS, rb, tmp, bl);
        const thr = 0.004;
        for (let i = 0; i < n; i++) {
          let d = Yc[i] - bl[i];
          const ad = d < 0 ? -d : d;
          if (ad < thr) d *= ad / thr; // Rauschen nicht mitschärfen
          Yc[i] += d * amt;
        }
      }
      for (let i = 0; i < n; i++) {
        const yv = Yc[i], b = Cb[i] + yv, r = Cr[i] + yv;
        const g = (yv - 0.2126 * r - 0.0722 * b) / 0.7152;
        R[i] = r; G[i] = g; B[i] = b;
      }
    }

    // ---- Ausgabe
    const oy = y0 - ya, oh = y1 - y0;
    if (opts.out === 'rgb16') {
      const out = new Uint16Array(oh * sw * 3);
      for (let y = 0; y < oh; y++) {
        const s0 = (y + oy) * sw, d0 = y * sw * 3;
        for (let x = 0; x < sw; x++) {
          const i = s0 + x, j = d0 + x * 3;
          out[j] = clamp01(R[i]) * 65535 + 0.5;
          out[j + 1] = clamp01(G[i]) * 65535 + 0.5;
          out[j + 2] = clamp01(B[i]) * 65535 + 0.5;
        }
      }
      return { data: out, w: sw, h: oh };
    }
    const out = new Uint8ClampedArray(oh * sw * 4);
    for (let y = 0; y < oh; y++) {
      const s0 = (y + oy) * sw, d0 = y * sw * 4;
      for (let x = 0; x < sw; x++) {
        const i = s0 + x, j = d0 + x * 4;
        out[j] = R[i] * 255 + 0.5; out[j + 1] = G[i] * 255 + 0.5; out[j + 2] = B[i] * 255 + 0.5; out[j + 3] = 255;
      }
    }
    return { data: out, w: sw, h: oh };
  }

  function histogram(rgba) {
    const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256), l = new Uint32Array(256);
    const step = rgba.length > 4e6 ? 8 : 4;
    for (let i = 0; i < rgba.length; i += step) {
      r[rgba[i]]++; g[rgba[i + 1]]++; b[rgba[i + 2]]++;
      l[(0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]) | 0]++;
    }
    return { r, g, b, l };
  }



  // ---------------------------------------------------------------- Auto
  // Schlägt Ton- und Farbwerte vor (lokal, ohne KI-Dienst). Arbeitet auf einer
  // verkleinerten Kopie und misst das Ergebnis mit der echten Pipeline nach.
  function autoSettings(src, sw, sh, isRaw, current) {
    const base = normalize(current, isRaw);
    // auf ca. 400 px verkleinern
    const sc = Math.min(1, 400 / Math.max(sw, sh));
    const w = Math.max(8, Math.round(sw * sc)), h = Math.max(8, Math.round(sh * sc));
    const sm = new Uint16Array(w * h * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (Math.min(sh - 1, Math.floor((y + 0.5) / sc)) * sw + Math.min(sw - 1, Math.floor((x + 0.5) / sc))) * 3, j = (y * w + x) * 3;
      sm[j] = src[i]; sm[j + 1] = src[i + 1]; sm[j + 2] = src[i + 2];
    }
    const guides = buildGuides(sm, w, h);
    const s = Object.assign({}, base, { temp: 0, tint: 0, exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, clarity: 0, vibrance: 0, saturation: 0, masks: [] });
    const lumOf = (o) => { const n = w * h, L = new Float32Array(n); for (let i = 0; i < n; i++) L[i] = (0.2126 * o[i * 4] + 0.7152 * o[i * 4 + 1] + 0.0722 * o[i * 4 + 2]) / 255; return L; };
    const pct = (L, q) => { const a = Float32Array.from(L).sort(); return a[Math.min(a.length - 1, Math.floor(q * a.length))]; };
    const measure = (st) => lumOf(render(sm, w, h, isRaw, st, guides, { out: 'rgba8', scale: 0.05 }).data);

    // 1. Weißabgleich: nur auf nahezu neutralen Flächen, vorsichtig
    let rs = 0, gs = 0, bs = 0, cnt = 0;
    for (let i = 0; i < w * h; i++) {
      const r = sm[i * 3], g = sm[i * 3 + 1], b = sm[i * 3 + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (mx < 1500 || mx > 60000) continue;
      if ((mx - mn) / mx > 0.35) continue;
      rs += r; gs += g; bs += b; cnt++;
    }
    if (cnt > w * h * 0.06 && gs > 0) {
      const lr = Math.log2(rs / gs), lb = Math.log2(bs / gs);
      // temp: r *= 2^(0.32 kt), b *= 2^(-0.5 kt);  tint: g *= 2^(-0.22 kn)
      const kt = (lb - lr) / 0.82;
      const kn = ((lr + lb) / 2 + 0.09 * kt) / 0.22;
      const strength = isRaw ? 0.35 : 0.5;
      s.temp = Math.round(Math.max(-30, Math.min(30, kt * 100 * strength)));
      s.tint = Math.round(Math.max(-25, Math.min(25, kn * 100 * strength)));
    }
    // 2. Belichtung: mittlere Helligkeit (Zentrum stärker gewichtet) auf Zielwert
    let lo = -3, hi = 3;
    const target = 0.44;
    const weighted = (L) => {
      let a = 0, wsum = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const dx = (x / w - 0.5) * 2, dy = (y / h - 0.5) * 2, wt = 1.6 - Math.min(1, (dx * dx + dy * dy) / 2);
        a += Math.log(L[y * w + x] + 0.02) * wt; wsum += wt;
      }
      return Math.exp(a / wsum) - 0.02;
    };
    for (let it = 0; it < 9; it++) {
      const mid = (lo + hi) / 2; s.exposure = mid;
      if (weighted(measure(s)) < target) lo = mid; else hi = mid;
    }
    let ev = (lo + hi) / 2;
    // dunkle Szenen nicht zu hell ziehen (z. B. Nacht, Gegenlicht vor dunklem Grund)
    if (ev > 1.2) ev = 1.2 + (ev - 1.2) * 0.4;
    // helle Details schützen: das hellste Prozent soll nicht ausfressen
    s.exposure = ev;
    for (let it = 0; it < 6 && s.exposure > ev * 0.4; it++) {
      if (pct(measure(s), 0.99) <= 0.93) break;
      s.exposure -= 0.25;
    }
    s.exposure = Math.round(s.exposure * 20) / 20;
    // 3. Lichter/Tiefen nach Anteil sehr heller bzw. sehr dunkler Bereiche
    let L = measure(s);
    let bright = 0, dark = 0;
    for (let i = 0; i < L.length; i++) { if (L[i] > 0.9) bright++; if (L[i] < 0.08) dark++; }
    bright /= L.length; dark /= L.length;
    s.highlights = -Math.round(Math.min(70, bright * 400 + 10));
    s.shadows = Math.round(Math.min(60, dark * 140 + 8));
    // 4. Weiß- und Schwarzpunkt
    L = measure(s);
    const pHi = pct(L, 0.997), pLo = pct(L, 0.003);
    s.whites = Math.round(Math.max(-40, Math.min(40, (0.96 - pHi) * 220)));
    s.blacks = Math.round(Math.max(-40, Math.min(25, (0.025 - pLo) * 400)));
    // 5. etwas Präsenz
    s.contrast = 8; s.vibrance = 15; s.clarity = 5;
    const out = Object.assign({}, base);
    for (const k of ['temp', 'tint', 'exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'clarity', 'vibrance', 'saturation']) out[k] = s[k];
    return out;
  }

  // ---------------------------------------------------------------- Objektivkorrektur
  // Sony speichert Stützstellen über den Radius (0 = Mitte, 1 = Bildecke).
  function lensTables(lc, flags) {
    if (!lc) return null;
    const f = flags || {};
    if (lc.lf) { // Objektivprofil (Lensfun) – Tabellen sind schon fertig umgerechnet
      const L = lc.lf, n = L.n, one = () => new Float64Array(n).fill(1);
      const useD = !!(f.dist && L.dist), useC = !!(f.ca && L.caR), useV = !!(f.vig && L.vig);
      if (!useD && !useC && !useV) return null;
      return { n, dist: useD ? Float64Array.from(L.dist) : one(), caR: useC ? Float64Array.from(L.caR) : one(), caB: useC ? Float64Array.from(L.caB) : one(),
        vig: useV ? Float64Array.from(L.vig) : one(), useGeo: useD || useC, useVig: useV };
    }
    const n = (lc.dist || lc.vig || lc.caR || []).length;
    if (n < 2) return null;
    const dist = new Float64Array(n).fill(1), caR = new Float64Array(n).fill(1), caB = new Float64Array(n).fill(1), vig = new Float64Array(n).fill(1);
    for (let i = 0; i < n; i++) {
      if (f.dist && lc.dist) dist[i] = lc.dist[i] * Math.pow(2, -14) + 1;
      if (f.ca && lc.caR && lc.caB) { caR[i] = lc.caR[i] * Math.pow(2, -21) + 1; caB[i] = lc.caB[i] * Math.pow(2, -21) + 1; }
      if (f.vig && lc.vig) vig[i] = 1 / Math.pow(2, 0.5 - Math.pow(2, lc.vig[i] * Math.pow(2, -13) - 1));
    }
    const any = (f.dist && lc.dist) || (f.ca && lc.caR) || (f.vig && lc.vig);
    if (!any) return null;
    return { n, dist, caR, caB, vig, useGeo: !!((f.dist && lc.dist) || (f.ca && lc.caR)), useVig: !!(f.vig && lc.vig) };
  }
  function interp(tab, n, r) {
    let t = r * (n - 1);
    if (t <= 0) return tab[0];
    if (t >= n - 1) { // linear weiterführen
      return tab[n - 1] + (tab[n - 1] - tab[n - 2]) * (t - (n - 1));
    }
    const i = t | 0, fr = t - i;
    return tab[i] + (tab[i + 1] - tab[i]) * fr;
  }
  // Vergrößerung, damit nach der Entzerrung keine leeren Ränder bleiben
  function lensScale(T, w, h) {
    if (!T || !T.useGeo) return 1;
    const cx = w / 2, cy = h / 2, hd = Math.hypot(cx, cy);
    let mx = 0;
    const N = 64;
    const check = (x, y) => {
      const r = Math.hypot(x - cx, y - cy) / hd;
      const d = interp(T.dist, T.n, r);
      mx = Math.max(mx, d * Math.max(interp(T.caR, T.n, r), interp(T.caB, T.n, r), 1));
    };
    for (let i = 0; i <= N; i++) { const x = w * i / N, y = h * i / N; check(x, 0); check(x, h); check(0, y); check(w, y); }
    return mx > 0 ? 1 / mx : 1;
  }
  /*
   * Korrigiert Zeilen y0..y1 eines linearen RGB16-Bildes.
   * Liefert ein neues Uint16Array (Zeilen y0..y1).
   */
  // ---------------------------------------------------------------- Perspektive
  // Vorgabewerte: v/h = Kippung (−100…100), aspect = Seitenverhältnis (−100…100),
  // scale = Zoom in %, rot/flip = Ausrichtung des Rahmens beim Bearbeiten,
  // guides = Hilfslinien (normiert im unkorrigierten Bild)
  const PERSP0 = { v: 0, h: 0, aspect: 0, scale: 100, rot: 0, flip: false, guides: [] };
  function perspActive(pp) { return !!(pp && (pp.v || pp.h || pp.aspect || (pp.scale != null && pp.scale !== 100))); }
  function m3mul(a, b) {
    const o = new Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    return o;
  }
  function m3inv(m) {
    const [a, b, c, d, e, f, g, h, i] = m;
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
  }
  const m3apply = (m, x, y, o) => { const z = m[6] * x + m[7] * y + m[8]; o[0] = (m[0] * x + m[1] * y + m[2]) / z; o[1] = (m[3] * x + m[4] * y + m[5]) / z; return o; };
  // Quelle→Rahmen (nur 90°-Drehung/Spiegeln, mittig) als 3×3-Matrix
  function orientMatrix(rot, flip) {
    const r = ((((rot / 90) | 0) % 4) + 4) % 4, fx = flip ? -1 : 1;
    const R = [[1, 0, 0, 1], [0, -1, 1, 0], [-1, 0, 0, -1], [0, 1, -1, 0]][r];
    return [R[0] * fx, R[1], 0, R[2] * fx, R[3], 0, 0, 0, 1];
  }
  // Homographie (mittige Pixelkoordinaten) ohne Abdeckungs-Zoom, unkorrigiert → korrigiert
  function perspRaw(w, h, pp) {
    const f = 0.82 * Math.hypot(w, h), K = Math.PI / 180 * 30;
    const tv = (pp.v || 0) / 100 * K, th = (pp.h || 0) / 100 * K;
    const cv = Math.cos(tv), sv = Math.sin(tv), ch = Math.cos(th), sh = Math.sin(th);
    const Rx = [1, 0, 0, 0, cv, -sv, 0, sv, cv], Ry = [ch, 0, sh, 0, 1, 0, -sh, 0, ch];
    const Km = [f, 0, 0, 0, f, 0, 0, 0, 1], Ki = [1 / f, 0, 0, 0, 1 / f, 0, 0, 0, 1];
    const kx = Math.pow(2, (pp.aspect || 0) / 300), A = [kx, 0, 0, 0, 1 / kx, 0, 0, 0, 1];
    let Hf = m3mul(A, m3mul(Km, m3mul(m3mul(Rx, Ry), Ki)));
    // Bildmitte bleibt in der Mitte
    const c0 = m3apply(Hf, 0, 0, [0, 0]);
    Hf = m3mul([1, 0, -c0[0], 0, 1, -c0[1], 0, 0, 1], Hf);
    const M = orientMatrix(pp.rot || 0, !!pp.flip);
    return m3mul(m3inv(M), m3mul(Hf, M));
  }
  // Faktor, mit dem das Ergebnis vergrößert werden muss, damit keine leeren Ränder bleiben
  function perspCover(Hm, w, h) {
    const o = [0, 0], Q = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) => m3apply(Hm, x, y, [0, 0]));
    let need = 0;
    for (const [dx, dy] of [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]) {
      let tMin = Infinity;
      for (let i = 0; i < 4; i++) {
        const p = Q[i], q = Q[(i + 1) % 4], ex = q[0] - p[0], ey = q[1] - p[1];
        const den = dx * ey - dy * ex; if (Math.abs(den) < 1e-12) continue;
        const t = (p[0] * ey - p[1] * ex) / den, u = (p[0] * dy - p[1] * dx) / den;
        if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9) tMin = Math.min(tMin, t);
      }
      if (isFinite(tMin)) need = Math.max(need, 1 / tMin);
    }
    void o; return need || 1;
  }
  // Vollständige Homographie unkorrigiert → korrigiert (mit Abdeckung und Zoom)
  function perspMatrix(w, h, pp) {
    if (!perspActive(pp)) return null;
    const Hm = perspRaw(w, h, pp);
    const s = perspCover(Hm, w, h) * ((pp.scale == null ? 100 : pp.scale) / 100);
    return m3mul([s, 0, 0, 0, s, 0, 0, 0, 1], Hm);
  }
  // Richtung einer Linie nach Korrektur im Rahmen (Grad gegen die Waagerechte)
  function perspLineAngle(w, h, pp, line, angleDeg) {
    const Hm = perspRaw(w, h, pp), M = orientMatrix(pp.rot || 0, !!pp.flip);
    const T = m3mul(M, Hm), a = [0, 0], b = [0, 0];
    m3apply(T, (line.a[0] - 0.5) * w, (line.a[1] - 0.5) * h, a);
    m3apply(T, (line.b[0] - 0.5) * w, (line.b[1] - 0.5) * h, b);
    return Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI + (angleDeg || 0);
  }
  // Geführt: Kippung und Winkel so bestimmen, dass die Hilfslinien senkrecht/waagerecht werden
  function solvePerspective(w, h, pp, guides) {
    const gs = (guides || []).filter((g) => g && g.a && g.b);
    const nv = gs.filter((g) => g.t === 'v').length, nh = gs.length - nv;
    const useV = nv >= 2, useH = nh >= 2;
    const err = (x) => {
      const q = Object.assign({}, pp, { v: useV ? x[0] : 0, h: useH ? x[1] : 0 });
      let e = 0;
      for (const g of gs) {
        let a = perspLineAngle(w, h, q, g, x[2]) * Math.PI / 180;
        const s = g.t === 'v' ? Math.cos(a) : Math.sin(a);
        e += s * s;
      }
      return e + 1e-11 * (x[0] * x[0] + x[1] * x[1]) + 1e-10 * x[2] * x[2];
    };
    // Nelder-Mead in (v, h, Winkel)
    const lim = (p) => [Math.max(-100, Math.min(100, p[0])), Math.max(-100, Math.min(100, p[1])), Math.max(-45, Math.min(45, p[2]))];
    let P0 = null, best = [0, 0, 0];
    for (let round = 0; round < 3; round++) {
    const st = round === 0 ? 20 : 4 / round;
    P0 = [best, [best[0] + st, best[1], best[2]], [best[0], best[1] + st, best[2]], [best[0], best[1], best[2] + st / 4]].map((p) => ({ p: lim(p), e: err(lim(p)) }));
    for (let it = 0; it < 600; it++) {
      P0.sort((a, b) => a.e - b.e);
      if (P0[3].e - P0[0].e < 1e-16 && it > 40) break;
      const c = [0, 1, 2].map((k) => (P0[0].p[k] + P0[1].p[k] + P0[2].p[k]) / 3);
      const pt = (t) => lim(c.map((ck, k) => ck + t * (P0[3].p[k] - ck)));
      const r = pt(-1), er = err(r);
      if (er < P0[0].e) { const x = pt(-2), ex = err(x); P0[3] = ex < er ? { p: x, e: ex } : { p: r, e: er }; }
      else if (er < P0[2].e) P0[3] = { p: r, e: er };
      else {
        const k = pt(er < P0[3].e ? -0.5 : 0.5), ek = err(k);
        if (ek < Math.min(er, P0[3].e)) P0[3] = { p: k, e: ek };
        else for (let i = 1; i < 4; i++) { const p = lim(P0[i].p.map((v, j) => (v + P0[0].p[j]) / 2)); P0[i] = { p, e: err(p) }; }
      }
    }
    P0.sort((a, b) => a.e - b.e); best = P0[0].p;
    }
    const x = P0[0].p, rnd = (v) => Math.round(v * 10) / 10;
    return { v: useV ? rnd(x[0]) : 0, h: useH ? rnd(x[1]) : 0, angle: rnd(x[2]), ok: P0[0].e < 1e-3 * Math.max(1, gs.length) };
  }

  function correctLens(src, w, h, lc, flags, y0, y1) {
    const out = correctLensGeo(src, w, h, lc, flags, y0, y1);
    return flags && negActive(flags.neg) ? applyNegative(out, flags.neg) : out;
  }
  function correctLensGeo(src, w, h, lc, flags, y0, y1) {
    y0 = y0 || 0; y1 = y1 == null ? h : y1;
    const T = lensTables(lc, flags);
    const Hp = flags && perspMatrix(w, h, flags.persp), Hi = Hp ? m3inv(Hp) : null;
    const out = new Uint16Array((y1 - y0) * w * 3);
    if (!T && !Hi) { out.set(src.subarray(y0 * w * 3, y1 * w * 3)); return out; }
    if (!T) return warpOnly(src, w, h, Hi, y0, y1, out);
    const cx = w / 2, cy = h / 2, hd = Math.hypot(cx, cy), inv = 1 / hd;
    const sc = lensScale(T, w, h);
    const LN = 1024, rMax = 1.6;
    const tD = new Float32Array(LN + 1), tR = new Float32Array(LN + 1), tB = new Float32Array(LN + 1), tV = new Float32Array(LN + 1);
    for (let i = 0; i <= LN; i++) {
      const r = i / LN * rMax;
      tD[i] = interp(T.dist, T.n, r) * sc; tR[i] = interp(T.caR, T.n, r); tB[i] = interp(T.caB, T.n, r); tV[i] = interp(T.vig, T.n, r);
    }
    const look = (tab, r) => { let t = r / rMax * LN; if (t >= LN) return tab[LN]; const i = t | 0; return tab[i] + (tab[i + 1] - tab[i]) * (t - i); };
    const sample = (x, y, k) => {
      if (x < 0) x = 0; else if (x > w - 1) x = w - 1;
      if (y < 0) y = 0; else if (y > h - 1) y = h - 1;
      const xi = x | 0, yi = y | 0, x1 = xi + 1 < w ? xi + 1 : xi, yb = yi + 1 < h ? yi + 1 : yi, fx = x - xi, fy = y - yi;
      const a = src[(yi * w + xi) * 3 + k], b = src[(yi * w + x1) * 3 + k], c = src[(yb * w + xi) * 3 + k], d = src[(yb * w + x1) * 3 + k];
      const top = a + (b - a) * fx, bot = c + (d - c) * fx;
      return top + (bot - top) * fy;
    };
    const hp = [0, 0];
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < w; x++) {
        let dx = x + 0.5 - cx, dy = y + 0.5 - cy;
        const j = ((y - y0) * w + x) * 3;
        if (Hi) {
          m3apply(Hi, dx, dy, hp); dx = hp[0]; dy = hp[1];
          if (dx < -cx - 1 || dx > cx + 1 || dy < -cy - 1 || dy > cy + 1) { out[j] = out[j + 1] = out[j + 2] = 0; continue; }
        }
        const r = Math.sqrt(dx * dx + dy * dy) * inv;
        let R, G, B, rs = r;
        if (T.useGeo || Hi) {
          if (!T.useGeo) { R = sample(cx + dx - 0.5, cy + dy - 0.5, 0); G = sample(cx + dx - 0.5, cy + dy - 0.5, 1); B = sample(cx + dx - 0.5, cy + dy - 0.5, 2); }
          else {
          const d = look(tD, r), dr = d * look(tR, r), db = d * look(tB, r);
          G = sample(cx + dx * d - 0.5, cy + dy * d - 0.5, 1);
          R = sample(cx + dx * dr - 0.5, cy + dy * dr - 0.5, 0);
          B = sample(cx + dx * db - 0.5, cy + dy * db - 0.5, 2);
          rs = r * d;
          }
        } else {
          const i = (y * w + x) * 3; R = src[i]; G = src[i + 1]; B = src[i + 2];
        }
        if (T.useVig) { const g = look(tV, rs); R *= g; G *= g; B *= g; }
        out[j] = R > 65535 ? 65535 : R + 0.5; out[j + 1] = G > 65535 ? 65535 : G + 0.5; out[j + 2] = B > 65535 ? 65535 : B + 0.5;
      }
    }
    return out;
  }

  // Nur Perspektive (ohne Objektivdaten), bilinear
  function warpOnly(src, w, h, Hi, y0, y1, out) {
    const cx = w / 2, cy = h / 2, hp = [0, 0];
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < w; x++) {
        m3apply(Hi, x + 0.5 - cx, y + 0.5 - cy, hp);
        let fx = hp[0] + cx - 0.5, fy = hp[1] + cy - 0.5;
        const j = ((y - y0) * w + x) * 3;
        if (fx < -1.5 || fy < -1.5 || fx > w + 0.5 || fy > h + 0.5) { out[j] = out[j + 1] = out[j + 2] = 0; continue; }
        if (fx < 0) fx = 0; else if (fx > w - 1) fx = w - 1;
        if (fy < 0) fy = 0; else if (fy > h - 1) fy = h - 1;
        const xi = fx | 0, yi = fy | 0, x1 = xi + 1 < w ? xi + 1 : xi, yb = yi + 1 < h ? yi + 1 : yi, ax = fx - xi, ay = fy - yi;
        const i00 = (yi * w + xi) * 3, i10 = (yi * w + x1) * 3, i01 = (yb * w + xi) * 3, i11 = (yb * w + x1) * 3;
        for (let k = 0; k < 3; k++) {
          const t = src[i00 + k] + (src[i10 + k] - src[i00 + k]) * ax, b = src[i01 + k] + (src[i11 + k] - src[i01 + k]) * ax;
          out[j + k] = t + (b - t) * ay + 0.5;
        }
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- Ebenen (Text, Bild) – ab 2.0
  // Text- und Bildebenen liegen über dem fertig entwickelten, zugeschnittenen Bild.
  // Position x/y = Mitte der Ebene, relativ zum Ausgabebild (0…1).
  // Text: size = Schrifthöhe in % der Bildhöhe. Bild: scale = Breite in % der Bildbreite.
  const BLEND_MODES = [
    ['normal', 'Normal', 'source-over'], ['multiply', 'Multiplizieren', 'multiply'], ['screen', 'Negativ multiplizieren', 'screen'],
    ['overlay', 'Ineinanderkopieren', 'overlay'], ['soft-light', 'Weiches Licht', 'soft-light'], ['hard-light', 'Hartes Licht', 'hard-light'],
    ['darken', 'Abdunkeln', 'darken'], ['lighten', 'Aufhellen', 'lighten'], ['difference', 'Differenz', 'difference']
  ];
  const FONTS = [
    { id: 'klar', label: 'Klar (Poppins)', family: 'Lucerna Poppins', file: 'Poppins-Regular.ttf', bold: 'Poppins-Bold.ttf', pango: 'Poppins' },
    { id: 'klassisch', label: 'Klassisch (Crimson Text)', family: 'Lucerna Crimson', file: 'CrimsonText-Regular.ttf', bold: 'CrimsonText-Bold.ttf', pango: 'Crimson Text' },
    { id: 'kraeftig', label: 'Kräftig (Anton)', family: 'Lucerna Anton', file: 'Anton-Regular.ttf', bold: null, pango: 'Anton' }
  ];
  const fontById = (id) => FONTS.find((f) => f.id === id) || FONTS[0];
  function layerDefaults(type) {
    const base = { opacity: 100, blend: 'normal', hidden: false, x: 0.5, y: 0.5 };
    if (type === 'text') return Object.assign(base, { type, text: '© Name', font: 'klar', bold: false, color: '#ffffff', size: 4, x: 0.88, y: 0.93, opacity: 85 });
    return Object.assign(base, { type: 'image', path: '', scale: 20, x: 0.85, y: 0.85 });
  }
  function layerVisible(l) {
    if (!l || l.hidden || !(l.opacity > 0)) return false;
    return l.type === 'text' ? !!String(l.text || '').trim() : !!l.path;
  }
  // Schriftgröße in Pixeln für ein Ausgabebild der Höhe outH
  const textPx = (l, outH) => Math.max(4, Math.round((Math.max(0.3, +l.size || 4) / 100) * outH));
  // Breite einer Bildebene in Pixeln
  const imagePx = (l, outW) => Math.max(1, Math.round((Math.max(0.5, +l.scale || 20) / 100) * outW));
  // Füllmethoden nach W3C „Compositing and Blending“ (gleich wie im Browser-Canvas)
  function blendCh(mode, b, s) {
    switch (mode) {
      case 'multiply': return b * s;
      case 'screen': return b + s - b * s;
      case 'overlay': return b <= 0.5 ? 2 * s * b : 1 - 2 * (1 - s) * (1 - b);
      case 'hard-light': return s <= 0.5 ? 2 * s * b : 1 - 2 * (1 - s) * (1 - b);
      case 'soft-light': {
        if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
        const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
        return b + (2 * s - 1) * (d - b);
      }
      case 'darken': return b < s ? b : s;
      case 'lighten': return b > s ? b : s;
      case 'difference': return b > s ? b - s : s - b;
      default: return s;
    }
  }
  /**
   * Legt ein RGBA8-Bild (rgba, ow×oh) an Position left/top auf ein RGB16-Bild (base, W×H).
   * opacity 0…1, mode aus BLEND_MODES. Beide Bilder in sRGB-Werten.
   */
  function compositeOverlay(base, W, H, rgba, ow, oh, left, top, opacity, mode) {
    const x0 = Math.max(0, left), y0 = Math.max(0, top), x1 = Math.min(W, left + ow), y1 = Math.min(H, top + oh);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const j = ((y - top) * ow + (x - left)) * 4;
        const a = rgba[j + 3] / 255 * opacity;
        if (a <= 0) continue;
        const i = (y * W + x) * 3;
        for (let k = 0; k < 3; k++) {
          const cb = base[i + k] / 65535, cs = rgba[j + k] / 255;
          const v = (1 - a) * cb + a * blendCh(mode, cb, cs);
          base[i + k] = (v < 0 ? 0 : v > 1 ? 1 : v) * 65535 + 0.5;
        }
      }
    }
    return base;
  }

  // ---------------------------------------------------------------- Geometrie
  // Rahmen = Bild nach 90°-Drehung; Ausrichten dreht den Inhalt im Rahmen und
  // vergrößert ihn so, dass keine leeren Ecken entstehen.
  function frameSize(sw, sh, geom) {
    const odd = ((geom.rot / 90) | 0) % 2 !== 0;
    return odd ? { W: sh, H: sw } : { W: sw, H: sh };
  }
  function coverScale(W, H, angleDeg) {
    const a = Math.abs(angleDeg) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    return Math.max((W * c + H * s) / W, (W * s + H * c) / H);
  }
  // Abbildung Rahmen → Quelle (für Export)
  function frameToSourceFn(sw, sh, geom) {
    const { W, H } = frameSize(sw, sh, geom);
    const a = geom.angle * Math.PI / 180, sc = coverScale(W, H, geom.angle);
    const ca = Math.cos(-a) / sc, sa = Math.sin(-a) / sc;
    const r = ((((geom.rot / 90) | 0) % 4) + 4) % 4;
    const cxF = W / 2, cyF = H / 2, cxS = sw / 2, cyS = sh / 2;
    return function (X, Y, out) {
      let dx = X - cxF, dy = Y - cyF;
      let px = dx * ca - dy * sa, py = dx * sa + dy * ca; // inverse Ausrichten+Skalieren
      let qx, qy; // inverse 90°-Drehung (im Uhrzeigersinn r mal)
      if (r === 0) { qx = px; qy = py; }
      else if (r === 1) { qx = py; qy = -px; }
      else if (r === 2) { qx = -px; qy = -py; }
      else { qx = -py; qy = px; }
      if (geom.flip) qx = -qx;
      out[0] = qx + cxS; out[1] = qy + cyS;
    };
  }

  // Abbildung Quelle → Rahmen (zum Zeichnen von Masken-Griffen)
  function sourceToFrameFn(sw, sh, geom) {
    const { W, H } = frameSize(sw, sh, geom);
    const a = geom.angle * Math.PI / 180, sc = coverScale(W, H, geom.angle);
    const ca = Math.cos(a) * sc, sa = Math.sin(a) * sc;
    const r = ((((geom.rot / 90) | 0) % 4) + 4) % 4;
    const cxF = W / 2, cyF = H / 2, cxS = sw / 2, cyS = sh / 2;
    return function (x, y, out) {
      let qx = x - cxS, qy = y - cyS;
      if (geom.flip) qx = -qx;
      let px, py;
      if (r === 0) { px = qx; py = qy; } else if (r === 1) { px = -qy; py = qx; } else if (r === 2) { px = -qx; py = -qy; } else { px = qy; py = -qx; }
      out[0] = px * ca - py * sa + cxF; out[1] = px * sa + py * ca + cyF;
    };
  }

  // Wendet Drehung/Ausrichten/Zuschnitt auf ein RGB16-Bild an (bilinear)
  function applyGeometry(rgb, sw, sh, geom) {
    const { W, H } = frameSize(sw, sh, geom);
    const c = geom.crop;
    const ox = Math.round(c.x * W), oy = Math.round(c.y * H);
    const ow = Math.max(1, Math.round(c.w * W)), oh = Math.max(1, Math.round(c.h * H));
    const identity = !geom.angle && !geom.rot && !geom.flip;
    if (identity && ox === 0 && oy === 0 && ow === sw && oh === sh) return { data: rgb, w: sw, h: sh };
    const out = new Uint16Array(ow * oh * 3);
    const map = frameToSourceFn(sw, sh, geom), p = [0, 0];
    for (let y = 0; y < oh; y++) {
      for (let x = 0; x < ow; x++) {
        map(ox + x + 0.5, oy + y + 0.5, p);
        let fx = p[0] - 0.5, fy = p[1] - 0.5;
        if (fx < 0) fx = 0; if (fy < 0) fy = 0;
        if (fx > sw - 1) fx = sw - 1; if (fy > sh - 1) fy = sh - 1;
        const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
        const ax = fx - x0, ay = fy - y0;
        const i00 = (y0 * sw + x0) * 3, i10 = (y0 * sw + x1) * 3, i01 = (y1 * sw + x0) * 3, i11 = (y1 * sw + x1) * 3;
        const j = (y * ow + x) * 3;
        for (let k = 0; k < 3; k++) {
          const t = rgb[i00 + k] + (rgb[i10 + k] - rgb[i00 + k]) * ax;
          const b = rgb[i01 + k] + (rgb[i11 + k] - rgb[i01 + k]) * ax;
          out[j + k] = t + (b - t) * ay + 0.5;
        }
      }
    }
    return { data: out, w: ow, h: oh };
  }

  // Zuschnitt im Quellbild (normiert), für die Vignettenmitte – ohne Winkel
  function cropInSource(sw, sh, geom) {
    const { W, H } = frameSize(sw, sh, geom);
    const map = frameToSourceFn(sw, sh, Object.assign({}, geom, { angle: 0 }));
    const c = geom.crop, p = [0, 0], q = [0, 0];
    map(c.x * W, c.y * H, p); map((c.x + c.w) * W, (c.y + c.h) * H, q);
    const x0 = Math.min(p[0], q[0]) / sw, x1 = Math.max(p[0], q[0]) / sw;
    const y0 = Math.min(p[1], q[1]) / sh, y1 = Math.max(p[1], q[1]) / sh;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  // ---------------------------------------------------------------- Negative (Film) → Positiv
  // Läuft vor allem anderen auf den linearen Quelldaten (wie die Objektivkorrektur):
  //   Transmission t = Wert / Filmmaske, Dichte d = -log10(t), je Kanal auf die
  //   dichteste Stelle normiert (n = d / D) und als Positiv 10^((n-1)·Umfang) ausgegeben.
  //   Die Filmmaske (orange bei Farbnegativen) wird so herausgerechnet.
  const NEG0 = { on: false, type: 'farbe', base: null, white: null, range: 2.5, contrast: 0, from: 'auto' };
  function negActive(n) { return !!(n && n.on && Array.isArray(n.base) && Array.isArray(n.white)); }
  function negKey(n) {
    if (!negActive(n)) return '';
    return '|n' + [n.type, n.base.join(':'), n.white.join(':'), n.range, n.contrast || 0].join(',');
  }
  let _negLut = { key: null, luts: null };
  function negLUTs(n) {
    const key = negKey(n);
    if (_negLut.key === key) return _negLut.luts;
    const R = Math.max(0.5, Math.min(6, (+n.range || 2.5) * Math.pow(2, (+n.contrast || 0) / 100)));
    const lo = Math.pow(10, -R), sc = 1 / (1 - lo);
    const chans = n.type === 'sw' ? 1 : 3, luts = [];
    for (let c = 0; c < chans; c++) {
      const B = Math.max(1, +n.base[c] || 1);
      const D = Math.max(0.05, -Math.log10(Math.max(1e-4, Math.min(0.95, +n.white[c] || 0.1))));
      const L = new Uint16Array(65536);
      for (let v = 0; v < 65536; v++) {
        let t = Math.max(0.5, v) / B; if (t > 1) t = 1;
        const nn = -Math.log10(t) / D;
        let o = (Math.pow(10, (nn - 1) * R) - lo) * sc;
        o = o < 0 ? 0 : o > 1 ? 1 : o;
        L[v] = Math.round(o * 65535);
      }
      luts.push(L);
    }
    _negLut = { key, luts };
    return luts;
  }
  // wandelt ein lineares 16-Bit-RGB-Bild (oder einen Streifen davon) an Ort und Stelle um
  function applyNegative(buf, n) {
    if (!negActive(n)) return buf;
    const L = negLUTs(n), len = buf.length;
    if (L.length === 1) {
      const T = L[0];
      for (let i = 0; i < len; i += 3) {
        const y = T[Math.round(0.2126 * buf[i] + 0.7152 * buf[i + 1] + 0.0722 * buf[i + 2])];
        buf[i] = buf[i + 1] = buf[i + 2] = y;
      }
    } else {
      const [Tr, Tg, Tb] = L;
      for (let i = 0; i < len; i += 3) { buf[i] = Tr[buf[i]]; buf[i + 1] = Tg[buf[i + 1]]; buf[i + 2] = Tb[buf[i + 2]]; }
    }
    return buf;
  }
  // Mittelwert eines kleinen Bereichs (für die Filmrand-Pipette), u/v in 0..1
  function negSampleBase(d, w, h, u, v) {
    const cx = Math.round(u * (w - 1)), cy = Math.round(v * (h - 1)), r = Math.max(2, Math.round(Math.max(w, h) / 400));
    let s0 = 0, s1 = 0, s2 = 0, k = 0;
    for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const i = (y * w + x) * 3; s0 += d[i]; s1 += d[i + 1]; s2 += d[i + 2]; k++;
    }
    return k ? [Math.round(s0 / k), Math.round(s1 / k), Math.round(s2 / k)] : null;
  }
  // Ermittelt Filmmaske, dichteste Stelle und Umfang aus dem Bild (innerhalb von rect, 0..1)
  function negAnalyze(d, w, h, rect, type, baseFix) {
    const bw = type === 'sw';
    rect = rect || { x: 0, y: 0, w: 1, h: 1 };
    const mx = rect.w * 0.03, my = rect.h * 0.03;
    const x0 = Math.max(0, Math.floor((rect.x + mx) * w)), x1 = Math.min(w, Math.ceil((rect.x + rect.w - mx) * w));
    const y0 = Math.max(0, Math.floor((rect.y + my) * h)), y1 = Math.min(h, Math.ceil((rect.y + rect.h - my) * h));
    const step = Math.max(1, Math.floor(Math.sqrt(Math.max(1, (x1 - x0) * (y1 - y0)) / 250000)));
    const nch = bw ? 1 : 3, H = [];
    for (let c = 0; c < nch; c++) H.push(new Uint32Array(65536));
    let N = 0;
    const val = (i, c) => (bw ? Math.round(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) : d[i + c]);
    for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) {
      const i = (y * w + x) * 3;
      for (let c = 0; c < nch; c++) H[c][val(i, c)]++;
      N++;
    }
    if (!N) return null;
    const pct = (hist, q, from) => {
      let tot = 0; for (let v = from; v < 65536; v++) tot += hist[v];
      const t = q * tot; let acc = 0;
      for (let v = from; v < 65536; v++) { acc += hist[v]; if (acc >= t) return v; }
      return 65535;
    };
    let base;
    if (baseFix) base = bw ? [Math.round(0.2126 * baseFix[0] + 0.7152 * baseFix[1] + 0.0722 * baseFix[2])] : baseFix.slice(0, 3);
    else base = H.map((hist) => pct(hist, 0.998, 0));
    base = base.map((b) => Math.max(64, Math.round(b)));
    // dichteste Stelle (wird Weiß); Schwarzes außerhalb des Films (Halter) ignorieren
    const white = H.map((hist, c) => {
      const wv = pct(hist, 0.002, Math.floor(base[c] * 0.004));
      let t = wv / base[c];
      if (!(t > 0.0005) || t > 0.85) t = 0.1;
      return Math.round(t * 1e5) / 1e5;
    });
    // Umfang so wählen, dass der Median etwa mittelgrau (18 %) wird
    const ref = bw ? 0 : 1, Dref = -Math.log10(white[ref]), HN = new Uint32Array(1201);
    for (let v = 0; v < 65536; v++) {
      const k = H[ref][v]; if (!k) continue;
      const t = Math.min(1, Math.max(0.5, v) / base[ref]);
      const nn = Math.min(1.2, -Math.log10(t) / Dref);
      HN[Math.round(nn * 1000)] += k;
    }
    let acc = 0, med = 0.5;
    for (let i = 0; i <= 1200; i++) { acc += HN[i]; if (acc >= N / 2) { med = i / 1000; break; } }
    const range = Math.round(Math.max(1.2, Math.min(4, 0.745 / Math.max(0.05, 1 - med))) * 1000) / 1000;
    const exp3 = (a) => (bw ? [a[0], a[0], a[0]] : a);
    return { type: bw ? 'sw' : 'farbe', base: exp3(base), white: exp3(white), range };
  }

  // 8-Bit sRGB → 16-Bit linear
  let _lin8 = null;
  function srgb8ToLinear16(rgb8, channels) {
    if (!_lin8) { _lin8 = new Uint16Array(256); for (let i = 0; i < 256; i++) _lin8[i] = Math.round(eotf(i / 255) * 65535); }
    const n = rgb8.length / channels, out = new Uint16Array(n * 3);
    for (let i = 0, j = 0; i < rgb8.length; i += channels, j += 3) {
      out[j] = _lin8[rgb8[i]]; out[j + 1] = _lin8[rgb8[i + 1]]; out[j + 2] = _lin8[rgb8[i + 2]];
    }
    return out;
  }
  let _lin16 = null;
  function srgb16ToLinear16(rgb16, channels) {
    if (!_lin16) { _lin16 = new Uint16Array(65536); for (let i = 0; i < 65536; i++) _lin16[i] = Math.round(eotf(i / 65535) * 65535); }
    const n = rgb16.length / channels, out = new Uint16Array(n * 3);
    for (let i = 0, j = 0; i < rgb16.length; i += channels, j += 3) {
      out[j] = _lin16[rgb16[i]]; out[j + 1] = _lin16[rgb16[i + 1]]; out[j + 2] = _lin16[rgb16[i + 2]];
    }
    return out;
  }

  return {
    VERSION, defaults, normalize, isDefault, GROUPS,
    buildGuides, render, histogram,
    frameSize, coverScale, frameToSourceFn, applyGeometry, cropInSource,
    srgb8ToLinear16, srgb16ToLinear16, oetf, eotf,
    BLEND_MODES, FONTS, fontById, layerDefaults, layerVisible, textPx, imagePx, blendCh, compositeOverlay,
    lensTables, correctLens, perspActive, perspMatrix, perspRaw, solvePerspective, perspLineAngle, m3apply, m3inv, autoSettings, noiseForIso,
    MASK_ADJ, maskAdjDefaults, prepareMasks, maskWeights, encodeMaskGrid, decodeMaskGrid, sourceToFrameFn,
    detectSky, refineMask, displaySmall,
    curveFn, HSL_CENTERS, applySpots, findSpotSource, estimateSpot,
    cropLinear, expandBox, placeMaskInBox,
    NEG0, negActive, negKey, negLUTs, applyNegative, negAnalyze, negSampleBase
  };
});
