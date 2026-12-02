'use strict';
// Lucerna – Fotos zusammenführen: Fokus-Stacking und HDR
// Reine Rechenfunktionen (ohne Dateizugriff), werden im merge-worker benutzt.
//
// Ablauf:
//  1. Für jedes Foto ein kleines Helligkeitsbild (lange Seite 1024 px) erstellen.
//  2. Ausrichten auf das Referenzfoto: Verschiebung + Maßstab (Fokusatmung) über
//     Median-Schwellen-Bitmaps (unabhängig von der Belichtung, robust gegen Unschärfe).
//  3. Fokus: pro Pixel das schärfste Foto bevorzugen (weich überblendet).
//     HDR: Helligkeit auf die Referenz umrechnen und gut belichtete Pixel gewichtet mitteln.

const LUM = [0.2126, 0.7152, 0.0722];

// --------------------------------------------------------------- Vorschau-Helligkeit
function prep(data, w, h, long = 1024) {
  const sc = Math.min(1, long / Math.max(w, h));
  const pw = Math.max(8, Math.round(w * sc)), ph = Math.max(8, Math.round(h * sc));
  const acc = new Float64Array(pw * ph), cnt = new Uint32Array(pw * ph);
  const fx = pw / w, fy = ph / h, step = Math.max(1, Math.floor(1 / Math.max(fx, fy) / 2));
  for (let y = 0; y < h; y += step) {
    const gy = Math.min(ph - 1, (y * fy) | 0), row = y * w * 3;
    for (let x = 0; x < w; x += step) {
      const i = row + x * 3, g = gy * pw + Math.min(pw - 1, (x * fx) | 0);
      acc[g] += (LUM[0] * data[i] + LUM[1] * data[i + 1] + LUM[2] * data[i + 2]) / 65535; cnt[g]++;
    }
  }
  const lum = new Float32Array(pw * ph);
  for (let i = 0; i < lum.length; i++) lum[i] = cnt[i] ? acc[i] / cnt[i] : 0;
  return { w: pw, h: ph, lum, sc: pw / w };
}
function half(p) {
  const w = Math.max(4, p.w >> 1), h = Math.max(4, p.h >> 1), lum = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const ya = Math.min(p.h - 1, 2 * y) * p.w, yb = Math.min(p.h - 1, 2 * y + 1) * p.w;
    for (let x = 0; x < w; x++) {
      const xa = Math.min(p.w - 1, 2 * x), xb = Math.min(p.w - 1, 2 * x + 1);
      lum[y * w + x] = (p.lum[ya + xa] + p.lum[ya + xb] + p.lum[yb + xa] + p.lum[yb + xb]) / 4;
    }
  }
  return { w, h, lum, sc: p.sc * w / p.w };
}
function pyramid(p) { const a = p, b = half(a), c = half(b); return [c, b, a]; } // grob → fein
function median(arr) {
  const n = arr.length, step = Math.max(1, Math.floor(n / 20000)), s = [];
  for (let i = 0; i < n; i += step) s.push(arr[i]);
  s.sort((x, y) => x - y);
  return s[s.length >> 1] || 0;
}
// Median-Schwellen-Bitmap (Ward 2003) im Gamma-Raum, mit Ausschluss nahe der Schwelle
function mtb(p) {
  const n = p.lum.length, g = new Float32Array(n);
  for (let i = 0; i < n; i++) g[i] = Math.sqrt(p.lum[i]);
  const m = median(g), tol = 0.012, bits = new Uint8Array(n), use = new Uint8Array(n);
  for (let i = 0; i < n; i++) { bits[i] = g[i] > m ? 1 : 0; use[i] = Math.abs(g[i] - m) > tol && p.lum[i] < 0.97 ? 1 : 0; }
  return { w: p.w, h: p.h, bits, use };
}
function cost(R, M, s, tx, ty, step) {
  const cx = R.w / 2, cy = R.h / 2;
  let bad = 0, n = 0;
  for (let y = 0; y < R.h; y += step) {
    const ym = Math.round(cy + s * (y - cy) + ty);
    if (ym < 0 || ym >= M.h) continue;
    const ro = y * R.w, mo = ym * M.w;
    for (let x = 0; x < R.w; x += step) {
      const xm = Math.round(cx + s * (x - cx) + tx);
      if (xm < 0 || xm >= M.w) continue;
      const i = ro + x, j = mo + xm;
      if (!R.use[i] || !M.use[j]) continue;
      n++; if (R.bits[i] !== M.bits[j]) bad++;
    }
  }
  return n > 200 ? bad / n : 1;
}
// Liefert die Abbildung Referenz → Foto: x' = cx + s·(x − cx) + tx  (tx/ty in Pixeln der vollen Auflösung)
function estimate(refPrep, movPrep, opts = {}) {
  const RP = pyramid(refPrep), MP = pyramid(movPrep);
  const maxScale = opts.scale === false ? 0 : 0.04;
  let s = 1, tx = 0, ty = 0;
  for (let lv = 0; lv < RP.length; lv++) {
    const R = mtb(RP[lv]), M = mtb(MP[lv]);
    if (lv > 0) { tx *= 2; ty *= 2; }
    const span = lv === 0 ? Math.max(4, Math.round(R.w * 0.04)) : 2;
    const sSpan = lv === 0 ? maxScale : maxScale ? 0.006 : 0, sStep = lv === 0 ? 0.008 : 0.002;
    const step = lv === 2 ? 2 : 1;
    let best = { c: Infinity, s, tx, ty };
    for (let ds = -sSpan; ds <= sSpan + 1e-9; ds += sStep) {
      for (let dy = -span; dy <= span; dy++) for (let dx = -span; dx <= span; dx++) {
        const c = cost(R, M, s + ds, tx + dx, ty + dy, step);
        if (c < best.c) best = { c, s: s + ds, tx: tx + dx, ty: ty + dy };
      }
    }
    s = best.s; tx = best.tx; ty = best.ty;
    if (lv === RP.length - 1) {
      // Feinschliff auf halbe Pixel
      let b2 = best;
      for (const dy of [-0.5, 0, 0.5]) for (const dx of [-0.5, 0, 0.5]) {
        const c = cost(R, M, s, tx + dx, ty + dy, 1);
        if (c < b2.c) b2 = { c, s, tx: tx + dx, ty: ty + dy };
      }
      s = b2.s; tx = b2.tx; ty = b2.ty; best = b2;
      const fine = RP[lv];
      return { s, tx: tx / fine.sc, ty: ty / fine.sc, err: best.c };
    }
  }
  return { s: 1, tx: 0, ty: 0, err: 1 };
}
// Feinausrichtung (Gauß-Newton / Lucas-Kanade) auf einem größeren Bild (lange Seite bis 4096 px).
// Vergleicht log-Helligkeit, ein konstanter Versatz gleicht Belichtungsunterschiede aus (HDR).
function logImg(p) {
  const n = p.lum.length, o = new Float32Array(n), t = new Float32Array(n);
  for (let i = 0; i < n; i++) o[i] = Math.log(p.lum[i] + 0.004);
  boxBlur(o, t, p.w, p.h, 1);
  return o;
}
function refine(refFine, movFine, a, iters = 8) {
  const k = refFine.sc, w = refFine.w, h = refFine.h, cx = w / 2, cy = h / 2;
  const R = logImg(refFine), Mv = logImg(movFine), RL = refFine.lum, ML = movFine.lum;
  let s = a.s, tx = a.tx * k, ty = a.ty * k, c = 0, err = a.err;
  const step = Math.max(1, Math.round(Math.sqrt(w * h / 2.5e6)));
  for (let it = 0; it < iters; it++) {
    const A = new Float64Array(16), b = new Float64Array(4); let n = 0, e2 = 0;
    for (let y = 2; y < h - 2; y += step) {
      const fy = cy + s * (y - cy) + ty; if (fy < 1 || fy > h - 2) continue;
      for (let x = 2; x < w - 2; x += step) {
        const fx = cx + s * (x - cx) + tx; if (fx < 1 || fx > w - 2) continue;
        const rl = RL[y * w + x]; if (rl < 0.008 || rl > 0.9) continue;
        const x0 = fx | 0, y0 = fy | 0, ax = fx - x0, ay = fy - y0, i = y0 * w + x0;
        if (ML[i] > 0.9 || ML[i] < 0.008) continue;
        const m = (Mv[i] * (1 - ax) + Mv[i + 1] * ax) * (1 - ay) + (Mv[i + w] * (1 - ax) + Mv[i + w + 1] * ax) * ay;
        const gx = ((Mv[i + 1] - Mv[i - 1]) * (1 - ay) + (Mv[i + w + 1] - Mv[i + w - 1]) * ay) / 2;
        const gy = ((Mv[i + w] - Mv[i - w]) * (1 - ax) + (Mv[i + w + 1] - Mv[i - w + 1]) * ax) / 2;
        const r = m - R[y * w + x] - c;
        const J0 = gx, J1 = gy, J2 = gx * (x - cx) + gy * (y - cy), J3 = -1;
        const J = [J0, J1, J2, J3];
        for (let p = 0; p < 4; p++) { b[p] -= J[p] * r; for (let q = 0; q < 4; q++) A[p * 4 + q] += J[p] * J[q]; }
        n++; e2 += r * r;
      }
    }
    if (n < 500) break;
    const d = solve4(A, b); if (!d) break;
    tx += d[0]; ty += d[1]; s += d[2]; c += d[3]; err = Math.sqrt(e2 / n);
    if (Math.abs(d[0]) < 0.01 && Math.abs(d[1]) < 0.01 && Math.abs(d[2]) < 1e-5) break;
  }
  if (!(Math.abs(tx - a.tx * k) < 6 && Math.abs(ty - a.ty * k) < 6 && Math.abs(s - a.s) < 0.01)) return a; // Ausreißer: grobe Lösung behalten
  return { s, tx: tx / k, ty: ty / k, err };
}
function solve4(A, b) {
  const M = [0, 1, 2, 3].map((r) => [A[r * 4], A[r * 4 + 1], A[r * 4 + 2], A[r * 4 + 3], b[r]]);
  for (let c = 0; c < 4; c++) {
    let p = c; for (let r = c + 1; r < 4; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 4; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k < 5; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[4] / M[i][i]);
}
// Belichtungsverhältnis Foto/Referenz aus gut belichteten Pixeln (nach dem Ausrichten)
function exposureRatio(refPrep, movPrep, a) {
  const R = refPrep, M = movPrep, cx = R.w / 2, cy = R.h / 2, rs = [];
  const tx = a.tx * M.sc, ty = a.ty * M.sc;
  for (let y = 0; y < R.h; y += 2) {
    const ym = Math.round(cy + a.s * (y - cy) + ty); if (ym < 0 || ym >= M.h) continue;
    for (let x = 0; x < R.w; x += 2) {
      const xm = Math.round(cx + a.s * (x - cx) + tx); if (xm < 0 || xm >= M.w) continue;
      const r = R.lum[y * R.w + x], m = M.lum[ym * M.w + xm];
      if (r > 0.03 && r < 0.8 && m > 0.03 && m < 0.8) rs.push(m / r);
    }
  }
  if (rs.length < 50) return null;
  rs.sort((p, q) => p - q);
  return rs[rs.length >> 1];
}

// --------------------------------------------------------------- Schärfekarte (Fokus)
function boxBlur(src, tmp, w, h, r) {
  const k = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) { // horizontal → tmp
    const o = y * w; let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[o + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[o + x] = acc * k;
      acc += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) { // vertikal → src
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      src[y * w + x] = acc * k;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
}
function sharpness(data, w, h, out, tmp) {
  // Helligkeit im Gamma-Raum
  for (let i = 0, j = 0; i < out.length; i++, j += 3) {
    out[i] = Math.sqrt((LUM[0] * data[j] + LUM[1] * data[j + 1] + LUM[2] * data[j + 2]) / 65535);
  }
  // Laplace-Betrag → tmp
  for (let y = 0; y < h; y++) {
    const yu = y > 0 ? y - 1 : y, yd = y < h - 1 ? y + 1 : y;
    for (let x = 0; x < w; x++) {
      const xl = x > 0 ? x - 1 : x, xr = x < w - 1 ? x + 1 : x, c = out[y * w + x];
      const l = 4 * c - out[y * w + xl] - out[y * w + xr] - out[yu * w + x] - out[yd * w + x];
      tmp[y * w + x] = l * l;
    }
  }
  out.set(tmp);
  const r = Math.max(2, Math.round(Math.max(w, h) * 0.0016));
  boxBlur(out, tmp, w, h, r); boxBlur(out, tmp, w, h, r); boxBlur(out, tmp, w, h, r);
}

// --------------------------------------------------------------- Zusammenführen
// Bilinear abtasten; Rückgabe false, wenn außerhalb
function sampler(w, h) {
  return function (data, fx, fy, out) {
    if (fx < 0 || fy < 0 || fx > w - 1 || fy > h - 1) return false;
    const x0 = fx | 0, y0 = fy | 0, x1 = x0 + 1 < w ? x0 + 1 : x0, y1 = y0 + 1 < h ? y0 + 1 : y0, ax = fx - x0, ay = fy - y0;
    const i00 = (y0 * w + x0) * 3, i10 = (y0 * w + x1) * 3, i01 = (y1 * w + x0) * 3, i11 = (y1 * w + x1) * 3;
    for (let k = 0; k < 3; k++) {
      const t = data[i00 + k] + (data[i10 + k] - data[i00 + k]) * ax;
      const b = data[i01 + k] + (data[i11 + k] - data[i01 + k]) * ax;
      out[k] = t + (b - t) * ay;
    }
    return true;
  };
}
function sample1(map, w, h, fx, fy) {
  const x0 = Math.min(w - 1, Math.max(0, fx | 0)), y0 = Math.min(h - 1, Math.max(0, fy | 0));
  return map[y0 * w + x0];
}

class Stack {
  constructor(mode, w, h) {
    this.mode = mode; this.w = w; this.h = h; this.n = 0; this.ks = [];
    if (mode === 'focus') {
      this.res = new Uint16Array(w * h * 3);
      this.best = new Float32Array(w * h);
      this.sm = new Float32Array(w * h); this.tmp = new Float32Array(w * h);
    } else {
      this.sum = new Float32Array(w * h * 3);
      this.wsum = new Float32Array(w * h);
    }
  }
  setRef(data) { this.refPrep = prep(data, this.w, this.h); this.refFine = prep(data, this.w, this.h, 4096); }
  // data: Uint16 linear RGB; gibt die gefundene Ausrichtung zurück
  add(data, opt = {}) {
    const { w, h } = this, cx = w / 2, cy = h / 2;
    let a = { s: 1, tx: 0, ty: 0, err: 0 }, k = 1;
    if (this.n > 0 || !opt.isRef) {
      const mp = prep(data, w, h);
      if (opt.align !== false) {
        a = estimate(this.refPrep, mp, { scale: this.mode === 'focus' });
        a = refine(this.refFine, prep(data, this.w, this.h, 4096), a);
      }
      if (this.mode === 'hdr') k = exposureRatio(this.refPrep, mp, a) || opt.kExif || 1;
    }
    const smp = sampler(w, h), px = [0, 0, 0];
    if (this.mode === 'focus') {
      sharpness(data, w, h, this.sm, this.tmp);
      const res = this.res, best = this.best, sm = this.sm, first = this.n === 0;
      for (let y = 0; y < h; y++) {
        const fy = cy + a.s * (y + 0.5 - cy) + a.ty - 0.5;
        for (let x = 0; x < w; x++) {
          const fx = cx + a.s * (x + 0.5 - cx) + a.tx - 0.5;
          const i = y * w + x;
          if (!smp(data, fx, fy, px)) continue;
          const sn = sample1(sm, w, h, fx + 0.5, fy + 0.5);
          if (first) { res[i * 3] = px[0]; res[i * 3 + 1] = px[1]; res[i * 3 + 2] = px[2]; best[i] = sn; continue; }
          const sb = best[i], a4 = sn * sn * sn * sn, b4 = sb * sb * sb * sb;
          const t = a4 + b4 > 0 ? a4 / (a4 + b4) : 0;
          if (t > 0.001) {
            res[i * 3] += (px[0] - res[i * 3]) * t; res[i * 3 + 1] += (px[1] - res[i * 3 + 1]) * t; res[i * 3 + 2] += (px[2] - res[i * 3 + 2]) * t;
          }
          if (sn > sb) best[i] = sn;
        }
      }
    } else {
      const sum = this.sum, ws = this.wsum, inv = 1 / (65535 * k), floor = opt.floor || 0;
      for (let y = 0; y < h; y++) {
        const fy = cy + a.s * (y + 0.5 - cy) + a.ty - 0.5;
        for (let x = 0; x < w; x++) {
          const fx = cx + a.s * (x + 0.5 - cx) + a.tx - 0.5;
          if (!smp(data, fx, fy, px)) continue;
          const v = Math.max(px[0], px[1], px[2]) / 65535;
          // Gewicht: dunkle Pixel (Rauschen) und fast ausgefressene Pixel wenig
          let wt = Math.min(1, v / 0.06) * Math.min(1, Math.max(0, (0.92 - v) / 0.25));
          wt = wt * wt * (3 - 2 * wt) + floor;
          if (wt <= 0) continue;
          const i = y * w + x;
          sum[i * 3] += px[0] * inv * wt; sum[i * 3 + 1] += px[1] * inv * wt; sum[i * 3 + 2] += px[2] * inv * wt; ws[i] += wt;
        }
      }
    }
    this.n++; this.ks.push(k);
    return { s: a.s, tx: a.tx, ty: a.ty, err: a.err, k };
  }
  // Ergebnis als lineares 16-Bit-RGB
  finish() {
    if (this.mode === 'focus') { const r = this.res; this.res = this.best = this.sm = this.tmp = null; return r; }
    const { w, h, sum, wsum } = this, n = w * h, out = new Uint16Array(n * 3);
    // Helligkeit wie das mittel belichtete Foto (unabhängig davon, welches Referenz war)
    const ksort = this.ks.slice().sort((a, b) => a - b), kMid = ksort[(ksort.length - 1) >> 1] || 1;
    if (kMid !== 1) { for (let i = 0; i < n * 3; i++) sum[i] *= kMid; }
    // Weißpunkt: sehr helle Stellen (99,95 %) sollen gerade nicht ausfressen
    const L = new Float32Array(Math.ceil(n / 7)); let m = 0;
    for (let i = 0; i < n; i += 7) { const q = wsum[i] || 1e-9; L[m++] = (LUM[0] * sum[i * 3] + LUM[1] * sum[i * 3 + 1] + LUM[2] * sum[i * 3 + 2]) / q; }
    const Ls = Array.from(L.subarray(0, m)).sort((a, b) => a - b);
    const W = Math.max(1, Ls[Math.min(m - 1, Math.floor(m * 0.9995))] || 1);
    // Lichter sanft zusammendrücken: f(L) = L·(1 + c·m)/(1 + c·L) mit f(m) = m (Mittelgrau bleibt) und f(W) = 1
    const MID = 0.18, ca = W > 1 ? (W - 1) / (W * (1 - MID)) : 0, cm = 1 + ca * MID;
    for (let i = 0; i < n; i++) {
      const q = wsum[i]; if (!(q > 0)) continue;
      const r = sum[i * 3] / q, g = sum[i * 3 + 1] / q, b = sum[i * 3 + 2] / q;
      const l = LUM[0] * r + LUM[1] * g + LUM[2] * b;
      const f = l > 0 ? cm / (1 + ca * l) : 1;
      out[i * 3] = Math.min(65535, r * f * 65535 + 0.5);
      out[i * 3 + 1] = Math.min(65535, g * f * 65535 + 0.5);
      out[i * 3 + 2] = Math.min(65535, b * f * 65535 + 0.5);
    }
    this.sum = this.wsum = null;
    return out;
  }
}

// Belichtungswert aus EXIF (größer = heller): log2(Zeit · ISO / Blende²)
function exifBrightness(meta) {
  if (!meta || !meta.exposureTime) return null;
  const t = +meta.exposureTime, n = +meta.fNumber || 1, iso = +meta.iso || 100;
  return t > 0 ? Math.log2(t * iso / (n * n)) : null;
}

module.exports = { Stack, prep, estimate, refine, exposureRatio, sharpness, exifBrightness };
