'use strict';
/*
 * Lucerna – lokale KI-Auswahl „Motiv“ mit U²-Net (Apache-2.0)
 * Das Modell wird einmalig heruntergeladen und läuft danach komplett auf dem PC.
 * Es werden keine Fotos ins Internet übertragen.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const P = require('../shared/pipeline');

const MODEL = {
  file: 'u2net.onnx',
  url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net.onnx',
  sizeMB: 168,
  input: 320,
  mean: [0.485, 0.456, 0.406],
  std: [0.229, 0.224, 0.225]
};

let dataDir = path.join(os.homedir(), '.lucerna');
function init(dir) { dataDir = dir; }
const modelPath = () => path.join(dataDir, 'models', MODEL.file);

let ort;
function loadOrt() {
  if (ort !== undefined) return ort;
  try { ort = require('onnxruntime-node'); } catch (e) { ort = null; console.warn('onnxruntime-node fehlt:', e.message); }
  return ort;
}

async function status() {
  let size = 0;
  try { size = (await fsp.stat(modelPath())).size; } catch (_) {}
  return { runtime: !!loadOrt(), model: size > 1e6, modelSizeMB: MODEL.sizeMB, modelPath: modelPath() };
}

let downloading = null;
async function downloadModel(onProgress) {
  if (downloading) return downloading;
  downloading = (async () => {
    await fsp.mkdir(path.dirname(modelPath()), { recursive: true });
    const part = modelPath() + '.part';
    const res = await fetch(MODEL.url, { redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error('Download fehlgeschlagen (HTTP ' + res.status + ')');
    const total = +res.headers.get('content-length') || MODEL.sizeMB * 1e6;
    const out = fs.createWriteStream(part);
    let done = 0, last = 0;
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        done += value.length;
        if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r));
        const now = Date.now();
        if (onProgress && now - last > 250) { last = now; onProgress({ done, total }); }
      }
    } finally {
      await new Promise((r) => out.end(r));
    }
    if (done < 1e6) throw new Error('Download unvollständig');
    await fsp.rename(part, modelPath());
    if (onProgress) onProgress({ done: total, total, finished: true });
    return status();
  })().finally(() => { downloading = null; });
  return downloading;
}

let session = null;
async function getSession() {
  const o = loadOrt();
  if (!o) { const e = new Error('Die KI-Laufzeit (onnxruntime) ist nicht installiert. Bitte das Programm mit dem Build-Skript neu bauen.'); e.code = 'NO_RUNTIME'; throw e; }
  if (!fs.existsSync(modelPath())) { const e = new Error('Das KI-Modell ist noch nicht heruntergeladen.'); e.code = 'NO_MODEL'; throw e; }
  if (!session) {
    session = await o.InferenceSession.create(modelPath(), {
      graphOptimizationLevel: 'all',
      intraOpNumThreads: Math.max(1, Math.min(8, os.cpus().length - 1))
    });
  }
  return session;
}

// Bild (linear) → Eingabetensor 1×3×320×320
function makeInput(img) {
  const S = MODEL.input;
  const D = P.displaySmall(img.data, img.w, img.h, 640, img.isRaw);
  const t = new Float32Array(3 * S * S);
  let mx = 1e-6;
  for (let i = 0; i < D.R.length; i++) mx = Math.max(mx, D.R[i], D.G[i], D.B[i]);
  const ch = [D.R, D.G, D.B];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const gx = x / (S - 1) * (D.w - 1), gy = y / (S - 1) * (D.h - 1);
    const x0 = gx | 0, y0 = gy | 0, x1 = Math.min(D.w - 1, x0 + 1), y1 = Math.min(D.h - 1, y0 + 1), fx = gx - x0, fy = gy - y0;
    for (let c = 0; c < 3; c++) {
      const a = ch[c];
      const top = a[y0 * D.w + x0] + (a[y0 * D.w + x1] - a[y0 * D.w + x0]) * fx;
      const bot = a[y1 * D.w + x0] + (a[y1 * D.w + x1] - a[y1 * D.w + x0]) * fx;
      t[c * S * S + y * S + x] = ((top + (bot - top) * fy) / mx - MODEL.mean[c]) / MODEL.std[c];
    }
  }
  return t;
}

function normalizeOutput(data) {
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < data.length; i++) { if (data[i] < mn) mn = data[i]; if (data[i] > mx) mx = data[i]; }
  const out = new Float32Array(data.length), k = mx - mn > 1e-6 ? 1 / (mx - mn) : 0;
  for (let i = 0; i < data.length; i++) out[i] = (data[i] - mn) * k;
  return out;
}

/** Motiv-Maske für ein (bereits geladenes, linear korrigiertes) Vorschaubild. */
async function detectSubject(img, sessionOverride) {
  const s = sessionOverride || await getSession();
  const S = MODEL.input;
  const o = loadOrt();
  const input = makeInput(img);
  const feeds = {};
  feeds[s.inputNames[0]] = o ? new o.Tensor('float32', input, [1, 3, S, S]) : { data: input, dims: [1, 3, S, S] };
  const res = await s.run(feeds);
  const prob = normalizeOutput(res[s.outputNames[0]].data.subarray(0, S * S));
  return P.refineMask(prob, S, S, img.data, img.w, img.h, img.isRaw);
}

module.exports = { init, status, downloadModel, detectSubject, _makeInput: makeInput, MODEL };
