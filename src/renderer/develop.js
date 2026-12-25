/* Lucerna – Entwickeln-Modul
 * © Daniel Grüssing */
'use strict';
const Dev = (() => {
  const S = {
    path: null, img: null, guides: null, s: null, hist: [], hIdx: -1,
    key: 0, procCanvas: document.createElement('canvas'), draftCanvas: document.createElement('canvas'),
    beforeCanvas: document.createElement('canvas'), beforeValid: false, before: false,
    showDraft: false, dragging: false, rendering: false, pending: false,
    cropMode: false, zoom: null, saveTimer: null, dirtySave: false, token: 0, vt: null, lastHist: null, edited0: false,
    maskMode: false, selMask: null, showOverlay: true, overlay: null, brush: { size: 0.06, feather: 0.5, flow: 1, erase: false, round: 1, angle: 0 }, quick: null, lens: null,
    view: { z: 1, px: 0, py: 0 }, detail: null, detailStale: true,
    showClip: false, clip: null, clipSrc: null, wbPick: false, curveCh: 'rgb', hslTab: 'sat',
    imgBase: null, spotKey: null, spotMode: false, selSpot: -1, spotSize: 0.016
  };
  const ASPECTS = [['frei', 'Frei'], ['original', 'Original'], ['1:1', '1:1'], ['3:2', '3:2'], ['4:3', '4:3'], ['16:9', '16:9'], ['16:10', '16:10'], ['19.5:9', '19,5:9'], ['5:4', '5:4']];

  // ---------------------------------------------------------- Worker-Pool
  const N = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
  const pool = [];
  let jobId = 0;
  const jobs = new Map();
  function initPool() {
    for (let i = 0; i < N; i++) {
      const w = new Worker('preview-worker.js');
      w.onmessage = (e) => {
        const m = e.data;
        if (m.cmd !== 'render') return;
        const j = jobs.get(m.job); if (!j) return;
        if (m.error) { console.error(m.error); j.reject(new Error(m.error)); jobs.delete(m.job); return; }
        j.parts[m.part] = m; j.left--;
        if (j.left === 0) { jobs.delete(m.job); j.resolve(j.parts); }
      };
      pool.push(w);
    }
  }
  function setImage(key, im, full) {
    for (const w of pool) w.postMessage({ cmd: 'set', key, w: im.w, h: im.h, isRaw: im.isRaw, data: im.data, guides: S.guides, full });
  }
  function dropImage(key) { for (const w of pool) w.postMessage({ cmd: 'drop', key }); }
  function renderParallel(key, w, h, settings, scale, crop) {
    const job = ++jobId;
    const n = Math.min(pool.length, Math.max(1, Math.floor(h / 64)));
    const rows = Math.ceil(h / n);
    return new Promise((resolve, reject) => {
      jobs.set(job, { parts: [], left: n, resolve, reject });
      for (let i = 0; i < n; i++) {
        const y0 = i * rows, y1 = Math.min(h, y0 + rows);
        pool[i].postMessage({ cmd: 'render', key, job, part: i, settings, y0, y1, scale, crop });
      }
    }).then((parts) => {
      const data = new Uint8ClampedArray(w * h * 4);
      const hist = { r: new Uint32Array(256), g: new Uint32Array(256), b: new Uint32Array(256), l: new Uint32Array(256) };
      for (const p of parts) {
        data.set(p.data, p.y0 * w * 4);
        for (const c of ['r', 'g', 'b', 'l']) for (let i = 0; i < 256; i++) hist[c][i] += p.hist[c][i];
      }
      return { data, hist };
    });
  }

  // ---------------------------------------------------------- Laden
  async function open(path) {
    if (!path) return;
    if (S.path === path && S.img) { renderFilmstrip(); updateTitle(); drawView(); return; }
    await flush();
    const tok = ++S.token;
    if (S.zoom) exitZoom(true);
    S.path = path; S.img = null; S.beforeValid = false; S.before = false;
    resetView(); if (S.wbPick) setWbPick(false); if (S.negPick) setNegPick(false); if (S.boxPick) endBoxPick();
    renderFilmstrip(); updateTitle();
    clearCanvas();
    showQuick(path, tok);
    let img, sc;
    try {
      sc = await api.readSidecar(path);
      const f0 = byPath(path);
      const lens0 = P.normalize(sc.settings, f0 ? f0.kind === 'raw' : false).lens;
      img = await api.loadPreview(path, lens0);
      img._persp = clone(lens0.persp);
    } catch (e) {
      if (tok !== S.token) return;
      S.quick = null;
      showMsg(e.code === 'NO_LIBRAW' || /nicht gefunden/.test(e.message)
        ? 'RAW-Datei kann nicht entwickelt werden: ' + esc(e.message) + '<br><br>Bitte LibRaw in den Einstellungen einrichten.'
        : /LibRaw/.test(e.message) && /cannot open|input\/output|no such file|permission/i.test(e.message)
        ? 'RAW-Datei kann nicht geöffnet werden: ' + esc(e.message) + '<br><br>Die Datei ist nicht lesbar – z.&nbsp;B. weil sie gerade noch kopiert wird, das Laufwerk getrennt wurde oder die Berechtigung fehlt.'
        : /LibRaw/.test(e.message)
        ? 'RAW-Datei kann nicht entwickelt werden: ' + esc(e.message) + '<br><br>Dieses RAW-Format wird von LibRaw leider nicht unterstützt.'
        : 'Bild konnte nicht geladen werden:<br>' + esc(e.message));
      return;
    }
    if (tok !== S.token) return;
    S.quick = null;
    S.img = img;
    if (!img.fullW) { img.fullW = img.w; img.fullH = img.h; }
    S.s = P.normalize(sc.settings, img.isRaw);
    S.lens = img.lens || { available: false };
    S.imgPersp = img._persp || null; S.perspBase = null; S.perspLive = null;
    S.selMask = null; S.selLayer = null; S.overlay = null;
    S.edited0 = !P.isDefault(S.s, img.isRaw);
    S.hist = [{ label: S.edited0 ? 'Gespeicherter Stand' : 'Original', s: clone(S.s) }]; S.hIdx = 0;
    installImage(img, 'i' + tok);
    S.selSpot = -1;
    syncPanels(); renderHistory(); renderMaskPanel(); syncLensPanel(); syncNegPanel(); renderSpotPanel();
    hideMsg();
    if (img.warning) showMsg(esc(img.warning), 'warn');
    await renderNow();
    prefetch();
  }
  // Bilddaten in die Worker laden (auch nach Umschalten der Objektivkorrektur)
  function installImage(img, key) {
    S.imgBase = img; S.spotKey = null;
    S.img = healedImage(img);
    S.guides = P.buildGuides(img.data, img.w, img.h);
    S.procCanvas.width = img.w; S.procCanvas.height = img.h;
    if (S.key) { dropImage(S.key); dropImage(S.key + 'd'); }
    S.key = key;
    setImage(S.key, S.img);
    const d = downscale16(S.img, 1000);
    S.draft = d; S.draftCanvas.width = d.w; S.draftCanvas.height = d.h;
    setImage(S.key + 'd', d);
    S.beforeValid = false;
    S.detail = null; S.detailStale = true;
  }
  // Eingebettete Vorschau sofort zeigen, während die RAW-Datei entwickelt wird
  function showQuick(path, tok) {
    const f = byPath(path);
    const im = new Image();
    im.onload = () => { if (tok !== S.token || S.img) return; S.quick = im; drawQuick(); };
    im.src = api.thumbUrl(path, f ? f.thumbVer + 'b' : '', true);
    showMsg(f && f.kind === 'raw' ? 'Entwickle RAW-Datei…' : 'Lade Bild…', 'warn');
  }
  function drawQuick() {
    const im = S.quick; if (!im) return;
    fitCanvas();
    const c = canvas(), ctx = c.getContext('2d'), dpr = window.devicePixelRatio || 1, pad = 14 * dpr;
    const sc = Math.min((c.width - 2 * pad) / im.naturalWidth, (c.height - 2 * pad) / im.naturalHeight);
    const w = im.naturalWidth * sc, h = im.naturalHeight * sc;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(im, (c.width - w) / 2, (c.height - h) / 2, w, h);
  }
  async function reloadForLens(msg) {
    if (!S.img || !S.path) return;
    const path = S.path, tok = S.token;
    showMsg(typeof msg === 'string' ? msg : 'Wende Objektivkorrektur an…', 'warn');
    try {
      const persp = clone(S.s.lens.persp || null);
      const img = await api.loadPreview(path, S.s.lens);
      if (tok !== S.token) return;
      img.fullW = img.fullW || img.w; img.fullH = img.fullH || img.h;
      S.lens = img.lens || { available: false };
      S.imgPersp = persp; S.perspBase = null; S.perspLive = null;
      installImage(img, 'i' + tok + '-' + Date.now());
      if (S.zoom) exitZoom(true);
      syncLensPanel(); syncNegPanel();
      hideMsg(); if (img.warning) showMsg(esc(img.warning), 'warn');
      updateOverlay(); renderNow();
    } catch (e) { showMsg('Fehler: ' + esc(e.message)); }
  }
  function prefetch() {
    const i = L.view.findIndex((f) => f.path === S.path);
    for (const j of [i + 1, i - 1]) if (L.view[j]) api.readSidecar(L.view[j].path).then((sc) => api.loadPreview(L.view[j].path, P.normalize(sc.settings, L.view[j].kind === 'raw').lens)).catch(() => {});
  }
  function close() {
    flush();
    if (S.zoom) exitZoom(true);
    setMaskMode(false); setSpotMode(false); setPerspMode(false);
    S.cropMode = false; $('#btnCrop').classList.remove('on');
    const pc = $('#pn-crop'); if (pc) pc.classList.remove('open');
  }
  const clone = (o) => JSON.parse(JSON.stringify(o));

  // ---------------------------------------------------------- Rendern
  let rafPending = false;
  function scheduleRender() {
    if (rafPending) return; rafPending = true;
    requestAnimationFrame(() => { rafPending = false; renderNow(); });
  }
  async function renderNow() {
    if (!S.img) return;
    if (S.rendering) { S.pending = true; return; }
    S.rendering = true;
    try {
      S.beforeValid = false;
      S.detailStale = true;
      if (S.zoom && S.zoom.region) { await renderZoom(); }
      else {
        const draft = S.dragging;
        const im = draft ? S.draft : S.img;
        const s = S.s;
        const crop = P.cropInSource(im.w, im.h, s.geom);
        const r = await renderParallel(draft ? S.key + 'd' : S.key, im.w, im.h, s, im.w / S.img.fullW, crop);
        const cv = draft ? S.draftCanvas : S.procCanvas;
        cv.getContext('2d').putImageData(new ImageData(r.data, im.w, im.h), 0, 0);
        clipCache.delete(cv);
        S.showDraft = draft;
        S.lastHist = r.hist;
        drawView(); drawHisto(); if (!draft) drawCurve();
        if (!draft && S.detail && S.vt && S.vt.scale > 1.05) await renderDetail();
      }
    } catch (e) { console.error(e); }
    S.rendering = false;
    if (S.pending) { S.pending = false; renderNow(); }
  }
  async function renderBefore() {
    const im = S.img;
    const d = P.defaults(im.isRaw); d.geom = S.s.geom;
    const r = await renderParallel(S.key, im.w, im.h, d, im.w / im.fullW, P.cropInSource(im.w, im.h, d.geom));
    S.beforeCanvas.width = im.w; S.beforeCanvas.height = im.h;
    S.beforeCanvas.getContext('2d').putImageData(new ImageData(r.data, im.w, im.h), 0, 0);
    S.beforeValid = true;
  }
  async function setBefore(on) {
    if (!S.img) return;
    S.before = on;
    $('#btnBefore').classList.toggle('on', on);
    $('#beforeTag').classList.toggle('hidden', !on);
    if (S.zoom && S.zoom.region) { await renderZoom(); return; }
    if (on && !S.beforeValid) await renderBefore();
    drawView();
  }

  // ---------------------------------------------------------- Anzeige
  const canvas = () => $('#canvas');
  function fitCanvas() {
    const c = canvas(), st = $('#stage'), dpr = window.devicePixelRatio || 1;
    const w = Math.round(st.clientWidth * dpr), h = Math.round(st.clientHeight * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return dpr;
  }
  function clearCanvas() { fitCanvas(); const c = canvas(); c.getContext('2d').clearRect(0, 0, c.width, c.height); }
  function drawView() {
    if (!S.img) return;
    const dpr = fitCanvas();
    if (S.zoom) { drawZoom(); return; }
    const c = canvas(), ctx = c.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    const im = S.img, sw = im.w, sh = im.h, g = S.s.geom;
    const src = S.before ? S.beforeCanvas : S.perspLive ? S.perspLive : S.showDraft ? S.draftCanvas : S.procCanvas;
    const { W, H } = P.frameSize(sw, sh, g);
    const cr = g.crop;
    const vr = S.cropMode ? { x: 0, y: 0, w: W, h: H } : { x: cr.x * W, y: cr.y * H, w: cr.w * W, h: cr.h * H };
    const pad = (S.cropMode ? 36 : 14) * dpr;
    const fit = Math.min((c.width - 2 * pad) / vr.w, (c.height - 2 * pad) / vr.h);
    const V = S.view;
    V.z = Math.max(1, Math.min(zoomMax(fit), V.z));
    const scale = fit * V.z;
    clampPan(vr, scale, c, pad);
    const offX = (c.width - vr.w * scale) / 2 + V.px, offY = (c.height - vr.h * scale) / 2 + V.py;
    S.vt = { scale, offX, offY, vx: vr.x, vy: vr.y, W, H, dpr, fit, vr, pad };
    updateZoomLabel();
    ctx.save();
    ctx.translate(offX, offY); ctx.scale(scale, scale); ctx.translate(-vr.x, -vr.y);
    ctx.beginPath();
    if (S.cropMode) ctx.rect(0, 0, W, H); else ctx.rect(vr.x, vr.y, vr.w, vr.h);
    ctx.clip();
    ctx.save();
    applyFrameTransform(ctx, sw, sh, g);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, -sw / 2, -sh / 2, sw, sh);
    const D = S.detail;
    if (D && D.canvas && !S.detailStale && !S.before && !S.showDraft && scale > 1.05) {
      ctx.imageSmoothingQuality = 'medium';
      ctx.drawImage(D.canvas, -sw / 2 + D.rect.x * sw, -sh / 2 + D.rect.y * sh, D.rect.w * sw, D.rect.h * sh);
    }
    if (S.showClip && !S.before) {
      const cc = clipCanvasFor(src);
      if (cc) { ctx.imageSmoothingEnabled = false; ctx.drawImage(cc, -sw / 2, -sh / 2, sw, sh); }
      if (D && D.canvas && !S.detailStale && !S.showDraft && scale > 1.05) {
        const dc = clipCanvasFor(D.canvas);
        if (dc) ctx.drawImage(dc, -sw / 2 + D.rect.x * sw, -sh / 2 + D.rect.y * sh, D.rect.w * sw, D.rect.h * sh);
      }
      ctx.imageSmoothingEnabled = true;
    }
    if (S.maskMode && S.overlay && S.showOverlay && !S.before) ctx.drawImage(S.overlay, -sw / 2, -sh / 2, sw, sh);
    ctx.restore();
    if (!S.before) drawLayers(ctx, W, H, cr);
    ctx.restore();
    if (!S.before && S.selLayer && !S.cropMode) drawLayerGizmo(ctx);
    if (S.cropMode) drawCropOverlay(ctx);
    if ((S.perspMode || S.perspLive) && !S.before) drawPerspOverlay(ctx);
    if (S.maskMode && !S.before) drawMaskGizmos(ctx);
    if (S.spotMode && !S.before) drawSpotGizmos(ctx);
    scheduleDetail();
  }
  // ---------------------------------------------------------- Zoom & Verschieben
  // Bildschirmpixel pro Pixel der Originaldatei
  function devPerFull(scale) { return scale * S.img.w / S.img.fullW; }
  function zoomMax(fit) { return Math.max(1, 4 / (fit * S.img.w / S.img.fullW)); }
  function clampPan(vr, scale, c, pad) {
    const V = S.view;
    const ex = Math.max(0, (vr.w * scale - (c.width - 2 * pad)) / 2), ey = Math.max(0, (vr.h * scale - (c.height - 2 * pad)) / 2);
    V.px = Math.max(-ex, Math.min(ex, V.px)); V.py = Math.max(-ey, Math.min(ey, V.py));
  }
  function updateZoomLabel() {
    const l = $('#zoomLabel'); if (!l || !S.vt) return;
    const pct = Math.round(devPerFull(S.vt.scale) * 100);
    l.textContent = S.view.z <= 1.0001 ? 'Einpassen' : pct + ' %';
  }
  // Zoomt so, dass der Bildpunkt unter (sx, sy) an derselben Stelle bleibt
  function zoomAt(sx, sy, newZ) {
    if (!S.img || !S.vt) return;
    const v = S.vt, c = canvas();
    const [fx, fy] = s2f(sx, sy);
    const z = Math.max(1, Math.min(zoomMax(v.fit), newZ));
    const scale = v.fit * z;
    S.view.z = z;
    S.view.px = sx - (fx - v.vx) * scale - (c.width - v.vr.w * scale) / 2;
    S.view.py = sy - (fy - v.vy) * scale - (c.height - v.vr.h * scale) / 2;
    if (z <= 1.0001) { S.view.px = 0; S.view.py = 0; }
    drawView();
  }
  function resetView() { S.view = { z: 1, px: 0, py: 0 }; S.detail = null; }
  function toggleZoom100(sx, sy) {
    if (!S.img || !S.vt) return;
    const c = canvas();
    if (sx == null) { sx = c.width / 2; sy = c.height / 2; }
    if (S.view.z > 1.0001) { resetView(); drawView(); }
    else zoomAt(sx, sy, 1 / (S.vt.fit * S.img.w / S.img.fullW));
  }
  // Ausschnitt in voller Auflösung nachladen, sobald die Vorschau nicht mehr scharf genug ist
  let detailTimer = null, detailBusy = false;
  function scheduleDetail() {
    clearTimeout(detailTimer);
    if (!S.img || !S.vt || S.vt.scale <= 1.05) return;
    detailTimer = setTimeout(updateDetail, 220);
  }
  function neededRect() {
    const c = canvas(), map = P.frameToSourceFn(S.img.w, S.img.h, S.s.geom), p = [0, 0];
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    for (const [sx, sy] of [[0, 0], [c.width, 0], [0, c.height], [c.width, c.height], [c.width / 2, 0], [c.width / 2, c.height], [0, c.height / 2], [c.width, c.height / 2]]) {
      const [fx, fy] = s2f(sx, sy); map(fx, fy, p);
      x0 = Math.min(x0, p[0] / S.img.w); x1 = Math.max(x1, p[0] / S.img.w); y0 = Math.min(y0, p[1] / S.img.h); y1 = Math.max(y1, p[1] / S.img.h);
    }
    const mx = (x1 - x0) * 0.12, my = (y1 - y0) * 0.12;
    x0 = Math.max(0, x0 - mx); y0 = Math.max(0, y0 - my); x1 = Math.min(1, x1 + mx); y1 = Math.min(1, y1 + my);
    return { x: x0, y: y0, w: Math.max(0.001, x1 - x0), h: Math.max(0.001, y1 - y0) };
  }
  async function updateDetail() {
    if (!S.img || !S.vt || S.vt.scale <= 1.05 || detailBusy) return;
    const need = neededRect();
    const dpf = Math.min(1, devPerFull(S.vt.scale) * 1.1);
    const D = S.detail;
    if (D && !S.detailStale) {
      const covers = need.x >= D.rect.x - 1e-4 && need.y >= D.rect.y - 1e-4 && need.x + need.w <= D.rect.x + D.rect.w + 1e-4 && need.y + need.h <= D.rect.y + D.rect.h + 1e-4;
      if (covers && D.k >= dpf * 0.85) return;
    }
    detailBusy = true;
    const tok = S.token, path = S.path;
    const slow = setTimeout(() => showMsg('Lade Details in voller Auflösung…', 'warn'), 400);
    try {
      const fullPx = Math.max(need.w * S.img.fullW, need.h * S.img.fullH);
      const maxLong = dpf >= 0.95 ? 0 : Math.ceil(fullPx * dpf);
      const reg = await api.loadRegion(path, need, S.s.lens, maxLong, S.s.spots);
      if (tok !== S.token) return;
      const k = reg.w / reg.cropW;
      setImage(S.key + 'dt', { w: reg.w, h: reg.h, isRaw: S.img.isRaw, data: reg.data }, { w: reg.fullW * k, h: reg.fullH * k, ox: reg.ox * k, oy: reg.oy * k });
      const cv = document.createElement('canvas'); cv.width = reg.w; cv.height = reg.h;
      S.detail = { reg, k, canvas: cv, rect: { x: reg.ox / reg.fullW, y: reg.oy / reg.fullH, w: reg.cropW / reg.fullW, h: reg.cropH / reg.fullH } };
      await renderDetail();
    } catch (e) { console.warn('Details:', e.message); }
    finally { clearTimeout(slow); detailBusy = false; if (!(S.img && S.img.warning)) hideMsg(); }
    // hat sich die Ansicht inzwischen geändert?
    scheduleDetail();
  }
  async function renderDetail() {
    const D = S.detail; if (!D || !S.img) return;
    const reg = D.reg;
    const crop = P.cropInSource(reg.fullW * D.k, reg.fullH * D.k, S.s.geom);
    const r = await renderParallel(S.key + 'dt', reg.w, reg.h, S.s, D.k, crop);
    if (S.detail !== D) return;
    D.canvas.getContext('2d').putImageData(new ImageData(r.data, reg.w, reg.h), 0, 0);
    clipCache.delete(D.canvas);
    S.detailStale = false;
    drawView();
  }
  function f2s(fx, fy) { const v = S.vt; return [v.offX + (fx - v.vx) * v.scale, v.offY + (fy - v.vy) * v.scale]; }
  function s2f(sx, sy) { const v = S.vt; return [(sx - v.offX) / v.scale + v.vx, (sy - v.offY) / v.scale + v.vy]; }
  function drawCropOverlay(ctx) {
    const v = S.vt, c = S.s.geom.crop;
    const [x0, y0] = f2s(c.x * v.W, c.y * v.H), [x1, y1] = f2s((c.x + c.w) * v.W, (c.y + c.h) * v.H);
    const [fx0, fy0] = f2s(0, 0), [fx1, fy1] = f2s(v.W, v.H);
    ctx.save();
    ctx.fillStyle = 'rgba(10,10,10,.62)';
    ctx.beginPath(); ctx.rect(fx0, fy0, fx1 - fx0, fy1 - fy0); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.fill('evenodd');
    const d = v.dpr;
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1 * d;
    ctx.beginPath();
    for (let i = 1; i < 3; i++) {
      const x = x0 + (x1 - x0) * i / 3, y = y0 + (y1 - y0) * i / 3;
      ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.moveTo(x0, y); ctx.lineTo(x1, y);
    }
    ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * d; ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    ctx.fillStyle = '#fff';
    const hs = 7 * d;
    for (const [hx, hy] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1], [(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1], [x0, (y0 + y1) / 2], [x1, (y0 + y1) / 2]]) ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
    // Größe in Pixeln der Originaldatei
    const fw = Math.round(c.w * (S.s.geom.rot % 180 ? S.img.fullH : S.img.fullW)), fh = Math.round(c.h * (S.s.geom.rot % 180 ? S.img.fullW : S.img.fullH));
    ctx.font = `${12 * d}px Segoe UI, sans-serif`; ctx.fillStyle = 'rgba(0,0,0,.6)';
    const txt = `${fw} × ${fh} px`; const tw = ctx.measureText(txt).width;
    ctx.fillRect(x0 + 6 * d, y1 - 24 * d, tw + 12 * d, 18 * d); ctx.fillStyle = '#eee'; ctx.fillText(txt, x0 + 12 * d, y1 - 11 * d);
    ctx.restore();
  }

  function drawHisto() {
    const c = $('#histo'), dpr = window.devicePixelRatio || 1;
    const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const ctx = c.getContext('2d'); ctx.clearRect(0, 0, w, h);
    const H = S.lastHist; if (!H) return;
    let max = 1;
    for (const k of ['r', 'g', 'b']) for (let i = 2; i < 254; i++) max = Math.max(max, H[k][i]);
    ctx.globalCompositeOperation = 'screen';
    const cols = { r: 'rgba(220,70,70,.85)', g: 'rgba(80,190,90,.85)', b: 'rgba(80,120,230,.85)' };
    for (const k of ['r', 'g', 'b']) {
      ctx.fillStyle = cols[k]; ctx.beginPath(); ctx.moveTo(0, h);
      for (let i = 0; i < 256; i++) { const v = Math.min(1, Math.sqrt(H[k][i] / max)); ctx.lineTo(i / 255 * w, h - v * (h - 4)); }
      ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    // Clipping-Hinweise
    const tot = H.l.reduce((a, b) => a + b, 0) || 1;
    const lo = (H.r[0] + H.g[0] + H.b[0]) / 3 / tot, hi = (H.r[255] + H.g[255] + H.b[255]) / 3 / tot;
    ctx.fillStyle = lo > 0.002 ? '#6aa8ff' : '#333'; ctx.fillRect(4 * dpr, 4 * dpr, 9 * dpr, 9 * dpr);
    ctx.fillStyle = hi > 0.002 ? '#ff6a6a' : '#333'; ctx.fillRect(w - 13 * dpr, 4 * dpr, 9 * dpr, 9 * dpr);
    if (S.showClip) {
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * dpr;
      ctx.strokeRect(3 * dpr, 3 * dpr, 11 * dpr, 11 * dpr); ctx.strokeRect(w - 14 * dpr, 3 * dpr, 11 * dpr, 11 * dpr);
    }
    const m = S.img && S.img.meta;
    $('#histoInfo').innerHTML = `<span>${esc(fmtExposure(m))}</span><span>${S.img ? S.img.fullW + ' × ' + S.img.fullH : ''}</span>`;
  }

  function runNoiseAuto() {
    if (!S.img) return;
    const m = S.img.meta || {};
    if (!m.iso) { toast('Keine ISO-Angabe in der Datei – bitte von Hand einstellen'); return; }
    Object.assign(S.s, P.noiseForIso(m.iso, S.img.isRaw));
    syncPanels(); commit('Rauschen automatisch (ISO ' + m.iso + ')'); scheduleRender();
  }
  function showMsg(html, kind) { const m = $('#stageMsg'); m.innerHTML = html; m.className = 'stage-msg' + (kind ? ' ' + kind : ''); }
  function hideMsg() { $('#stageMsg').classList.add('hidden'); }

  // ---------------------------------------------------------- Regler
  const PANELS = [
    { id: 'basic', title: 'Grundeinstellungen', open: true, items: [
      { type: 'auto' },
      { type: 'wbgrp' },
      { k: 'temp', label: 'Temperatur', min: -100, max: 100, cls: 'temp' },
      { k: 'tint', label: 'Tönung', min: -100, max: 100, cls: 'tint' },
      { grp: 'Ton' },
      { k: 'exposure', label: 'Belichtung', min: -5, max: 5, step: 0.05, dec: 2 },
      { k: 'contrast', label: 'Kontrast', min: -100, max: 100 },
      { k: 'highlights', label: 'Lichter', min: -100, max: 100 },
      { k: 'shadows', label: 'Tiefen', min: -100, max: 100 },
      { k: 'whites', label: 'Weiß', min: -100, max: 100 },
      { k: 'blacks', label: 'Schwarz', min: -100, max: 100 },
      { grp: 'Präsenz' },
      { k: 'clarity', label: 'Klarheit', min: -100, max: 100 },
      { k: 'dehaze', label: 'Dunst', min: -100, max: 100 },
      { k: 'vibrance', label: 'Dynamik', min: -100, max: 100, cls: 'vib' },
      { k: 'saturation', label: 'Sättigung', min: -100, max: 100, cls: 'sat' },
      { k: 'bw', label: 'Schwarzweiß', type: 'check' }
    ] },
    { id: 'noise', title: 'Rauschen', items: [
      { type: 'nrauto' },
      { k: 'nrLuma', label: 'Luminanz', min: 0, max: 100 },
      { k: 'nrDetail', label: 'Details erhalten', min: 0, max: 100 },
      { k: 'nrColor', label: 'Farbe', min: 0, max: 100 }
    ] },
    { id: 'curve', title: 'Gradationskurve', custom: true },
    { id: 'hsl', title: 'Farbmischer (HSL)', custom: true },
    { id: 'masks', title: 'Ebenen', custom: true },
    { id: 'spots', title: 'Retusche', custom: true },
    { id: 'crop', title: 'Zuschneiden & Ausrichten', custom: true },
    { id: 'persp', title: 'Perspektive', custom: true },
    { id: 'lens', title: 'Objektivkorrektur', custom: true },
    { id: 'neg', title: 'Negativ umwandeln', custom: true },
    { id: 'detail', title: 'Details', items: [
      { grp: 'Schärfen' },
      { k: 'sharpen', label: 'Betrag', min: 0, max: 150 },
      { k: 'sharpenRadius', label: 'Radius', min: 0.5, max: 3, step: 0.1, dec: 1 },
    ] },
    { id: 'fx', title: 'Effekte', items: [
      { k: 'vignette', label: 'Vignettierung', min: -100, max: 100 }
    ] }
  ];
  const sliders = {};
  function fmtVal(it, v) { return it.dec ? signedIf(it, v, it.dec) : signedIf(it, Math.round(v), 0); }
  function signedIf(it, v, d) { return it.min < 0 ? signed(v, d) : nf(v, d); }

  function buildPanels() {
    const root = $('#panels'); root.innerHTML = '';
    for (const pnl of PANELS) {
      const body = el('div', { class: 'pn-b' });
      const head = el('div', { class: 'pn-h' }, pnl.title,
        pnl.custom ? null : el('span', { class: 'rs', title: 'Bereich zurücksetzen', onclick: (e) => { e.stopPropagation(); resetPanel(pnl); } }, 'zurücksetzen'));
      const box = el('div', { class: 'pn' + (pnl.open ? ' open' : ''), id: 'pn-' + pnl.id }, head, body);
      head.addEventListener('click', () => {
        box.classList.toggle('open');
        if (pnl.id === 'crop') setCropMode(box.classList.contains('open'));
        if (pnl.id === 'masks') { if (box.classList.contains('open')) { if (!S.selLayer) setMaskMode(true); } else { setMaskMode(false); if (S.selLayer) { S.selLayer = null; renderMaskPanel(); drawView(); } } }
        if (pnl.id === 'spots') setSpotMode(box.classList.contains('open'));
      });
      if (pnl.id === 'crop') buildCropPanel(body);
      else if (pnl.id === 'masks') buildMaskPanel(body);
      else if (pnl.id === 'lens') buildLensPanel(body);
      else if (pnl.id === 'neg') buildNegPanel(body);
      else if (pnl.id === 'persp') buildPerspPanel(body);
      else if (pnl.id === 'curve') buildCurvePanel(body);
      else if (pnl.id === 'hsl') buildHslPanel(body);
      else if (pnl.id === 'spots') buildSpotPanel(body);
      else for (const it of pnl.items) body.append(buildItem(it));
      root.append(box);
    }
  }
  function buildItem(it) {
    if (it.grp) return el('div', { class: 'grp' }, it.grp);
    if (it.type === 'wbgrp') {
      return el('div', { class: 'grp row', style: 'justify-content:space-between' }, 'Weißabgleich',
        el('button', { id: 'btnWbPick', class: 'mini-tool', title: 'Weißabgleich-Pipette (W): auf etwas Graues oder Weißes im Bild klicken', onclick: () => setWbPick(!S.wbPick) }, '⌖ Pipette'));
    }
    if (it.type === 'auto') {
      return el('div', { class: 'auto-row' },
        el('button', { class: 'auto-btn', title: 'Belichtung, Ton und Weißabgleich automatisch einstellen (Strg+U)', onclick: runAuto }, '✦ Auto'),
        el('span', { class: 'note' }, 'schlägt Werte vor – danach frei anpassen'));
    }
    if (it.type === 'nrauto') {
      return el('div', { class: 'auto-row' },
        el('button', { class: 'auto-btn', title: 'Rauschreduzierung passend zur ISO-Zahl des Fotos einstellen', onclick: runNoiseAuto }, '✦ Automatisch'),
        el('span', { class: 'note', id: 'nrIsoNote' }, 'nach ISO-Wert'));
    }
    if (it.type === 'check') {
      const cb = el('input', { type: 'checkbox' });
      cb.onchange = () => { S.s[it.k] = cb.checked; commit(it.label + (cb.checked ? ' an' : ' aus')); scheduleRender(); };
      sliders[it.k] = { it, set: (v) => { cb.checked = !!v; }, get: () => S.s[it.k] };
      return el('label', { class: 'check', style: 'margin-top:10px' }, cb, it.label);
    }
    const range = el('input', { type: 'range', min: it.min, max: it.max, step: it.step || 1 });
    if (it.track) range.style.setProperty('--track', it.track);
    const num = el('input', { class: 'num', type: 'text' });
    const lab = el('label', { title: 'Doppelklick: zurücksetzen' }, it.dot ? el('span', { class: 'cdot', style: 'background:' + it.dot }) : null, it.label);
    const row = el('div', { class: 'sl' + (it.cls ? ' ' + it.cls : '') }, lab, num, range);
    const def = it.def || (() => (it.geom ? 0 : P.defaults(S.img ? S.img.isRaw : false)[it.k]));
    const get = it.get || (() => (it.geom ? S.s.geom[it.k] : S.s[it.k]));
    const put = it.put || ((v) => { if (it.geom) S.s.geom[it.k] = v; else S.s[it.k] = v; });
    const show = (v) => { range.value = v; num.value = fmtVal(it, v); row.classList.toggle('changed', Math.abs(v - def()) > 1e-9); };
    range.addEventListener('input', () => {
      if (it.local) { put(+range.value); show(+range.value); drawView(); return; }
      if (!S.img || (it.enabled && !it.enabled())) { show(get()); return; } put(+range.value); show(+range.value); S.dragging = true; if (it.geom) drawView(); else scheduleRender(); });
    range.addEventListener('change', () => { if (it.local) return; if (!S.img || (it.enabled && !it.enabled())) return; S.dragging = false; commit(it.label + ' ' + fmtVal(it, get())); if (it.geom) { drawView(); if (S.s.vignette) scheduleRender(); } else scheduleRender(); });
    range.addEventListener('dblclick', () => resetKey());
    const resetKey = () => { if (it.local) { put(def()); show(def()); return; } if (!S.img || (it.enabled && !it.enabled())) return; put(def()); show(def()); commit(it.label + ' zurückgesetzt'); it.geom ? drawView() : scheduleRender(); };
    lab.addEventListener('dblclick', resetKey);
    num.addEventListener('change', () => {
      if (it.local) { let v0 = parseFloat(String(num.value).replace(',', '.')); if (!isNaN(v0)) { v0 = Math.max(it.min, Math.min(it.max, v0)); put(v0); } show(get()); return; }
      if (!S.img || (it.enabled && !it.enabled())) { show(get()); return; }
      let v = parseFloat(String(num.value).replace(',', '.'));
      if (isNaN(v)) v = get();
      v = Math.max(it.min, Math.min(it.max, v));
      put(v); show(v); commit(it.label + ' ' + fmtVal(it, v)); it.geom ? drawView() : scheduleRender();
    });
    num.addEventListener('keydown', (e) => { if (e.key === 'Enter') num.blur(); });
    sliders[it.key || ((it.geom ? 'g.' : '') + it.k)] = { it, set: show, get };
    if (it.after) it.after(range, row);
    return row;
  }
  function syncPanels() {
    if (!S.s) return;
    for (const sl of Object.values(sliders)) { const v = sl.get(); sl.set(v == null ? 0 : v); }
    syncCropPanel(); syncPerspPanel(); syncNegPanel(); drawCurve();
  }
  function resetPanel(pnl) {
    if (!S.img) return;
    const d = P.defaults(S.img.isRaw);
    for (const it of pnl.items) if (it.k && !it.get) S.s[it.k] = d[it.k];
    syncPanels(); commit(pnl.title + ' zurückgesetzt'); scheduleRender();
  }

  // ---------------------------------------------------------- Zuschneiden
  let aspectBtns = {};
  function buildCropPanel(body) {
    const seg = el('div', { class: 'seg' });
    for (const [v, t] of ASPECTS) {
      const b = el('button', { onclick: () => setAspect(v) }, t); aspectBtns[v] = b; seg.append(b);
    }
    body.append(el('div', { class: 'grp' }, 'Seitenverhältnis'), seg,
      el('div', { class: 'crop-tools' },
        el('button', { title: 'Hoch-/Querformat tauschen', onclick: swapOrientation }, '⇄ Hoch/Quer'),
        el('button', { title: 'Zuschnitt zurücksetzen', onclick: resetCrop }, 'Zurücksetzen')),
      buildItem({ k: 'angle', geom: true, label: 'Ausrichten (Winkel °)', min: -45, max: 45, step: 0.1, dec: 1 }),
      el('div', { class: 'grp' }, 'Drehen & Spiegeln'),
      el('div', { class: 'crop-tools' },
        el('button', { title: '90° nach links', onclick: () => rotate(-90) }, '⟲ 90°'),
        el('button', { title: '90° nach rechts', onclick: () => rotate(90) }, '⟳ 90°'),
        el('button', { title: 'Horizontal spiegeln', onclick: flipH }, '⇋ Spiegeln')),
      el('p', { class: 'note', style: 'font-size:11.5px;color:#777;margin:8px 0 0;line-height:1.45' }, 'Rahmen im Bild ziehen. Außerhalb des Rahmens ziehen = ausrichten. Enter oder Esc beendet das Werkzeug.'));
  }
  function syncCropPanel() {
    if (!S.s) return;
    for (const [v, b] of Object.entries(aspectBtns)) b.classList.toggle('on', S.s.geom.aspect === v);
  }
  function setCropMode(on) {
    if (!S.img) on = false;
    if (on && S.zoom) exitZoom();
    if (on && S.maskMode) setMaskMode(false);
    if (on && S.spotMode) setSpotMode(false);
    if (on && S.perspMode) setPerspMode(false);
    if (on !== S.cropMode) resetView();
    S.cropMode = on;
    $('#btnCrop').classList.toggle('on', on);
    const pc = $('#pn-crop'); if (pc) pc.classList.toggle('open', on);
    $('#stage').classList.toggle('zoomable', !on && !S.maskMode);
    drawView();
    if (!on && S.s && S.s.vignette) scheduleRender();
  }
  function aspectRatio(a) { // Pixel-Seitenverhältnis (Breite/Höhe) im Querformat
    if (a === 'frei') return null;
    if (a === 'original') { const W = S.img.fullW, H = S.img.fullH; return Math.max(W, H) / Math.min(W, H); }
    const [x, y] = a.split(':').map(Number); return x / y;
  }
  function currentPortrait() { const v = S.vt || frameDims(); const c = S.s.geom.crop; return c.w * v.W < c.h * v.H; }
  function frameDims() { return P.frameSize(S.img.w, S.img.h, S.s.geom); }
  function fitAspect(r, portrait, cx, cy) {
    const { W, H } = frameDims();
    const pr = portrait ? 1 / r : r; // gewünschtes Verhältnis Breite/Höhe in Pixeln
    let hN = 1, wN = pr * H / W;
    if (wN > 1) { wN = 1; hN = W / (pr * H); }
    const c = S.s.geom.crop;
    // so groß wie möglich, aber nicht größer als der aktuelle Zuschnitt verlangt
    cx = cx == null ? c.x + c.w / 2 : cx; cy = cy == null ? c.y + c.h / 2 : cy;
    let x = Math.min(Math.max(0, cx - wN / 2), 1 - wN), y = Math.min(Math.max(0, cy - hN / 2), 1 - hN);
    S.s.geom.crop = { x, y, w: wN, h: hN };
  }
  function setAspect(a) {
    if (!S.img) return;
    S.s.geom.aspect = a;
    const r = aspectRatio(a);
    if (r) fitAspect(r, currentPortrait());
    syncCropPanel(); commit('Seitenverhältnis ' + a); drawView();
  }
  function swapOrientation() {
    if (!S.img) return;
    const r = aspectRatio(S.s.geom.aspect);
    if (r) fitAspect(r, !currentPortrait());
    else { // freies Verhältnis: Rahmen um 90° gedreht, zentriert
      const { W, H } = frameDims(); const c = S.s.geom.crop;
      const pw = c.h * H, ph = c.w * W;
      let wN = pw / W, hN = ph / H; const f = Math.min(1, 1 / wN, 1 / hN); wN *= f; hN *= f;
      const cx = c.x + c.w / 2, cy = c.y + c.h / 2;
      S.s.geom.crop = { x: Math.min(Math.max(0, cx - wN / 2), 1 - wN), y: Math.min(Math.max(0, cy - hN / 2), 1 - hN), w: wN, h: hN };
    }
    commit('Hoch/Quer'); drawView();
  }
  function resetCrop() {
    if (!S.img) return;
    S.s.geom = { rot: S.s.geom.rot, flip: S.s.geom.flip, angle: 0, crop: { x: 0, y: 0, w: 1, h: 1 }, aspect: 'frei' };
    syncPanels(); commit('Zuschnitt zurückgesetzt'); drawView(); if (S.s.vignette) scheduleRender();
  }
  function rotate(deg) {
    if (!S.img) return;
    const g = S.s.geom, c = g.crop;
    g.rot = (((g.rot + deg) % 360) + 360) % 360;
    g.crop = deg > 0 ? { x: 1 - (c.y + c.h), y: c.x, w: c.h, h: c.w } : { x: c.y, y: 1 - (c.x + c.w), w: c.h, h: c.w };
    commit('Gedreht ' + (deg > 0 ? 'rechts' : 'links')); drawView(); scheduleRender();
  }
  function flipH() {
    if (!S.img) return;
    const g = S.s.geom;
    g.flip = !g.flip;
    if (g.rot % 180) g.rot = (g.rot + 180) % 360;
    g.crop = Object.assign({}, g.crop, { x: 1 - g.crop.x - g.crop.w });
    g.angle = -g.angle || 0;
    syncPanels(); commit('Gespiegelt'); drawView(); scheduleRender();
  }

  let drag = null;
  function hitCrop(sx, sy) {
    const v = S.vt, c = S.s.geom.crop, d = v.dpr * 10;
    const [x0, y0] = f2s(c.x * v.W, c.y * v.H), [x1, y1] = f2s((c.x + c.w) * v.W, (c.y + c.h) * v.H);
    const nx0 = Math.abs(sx - x0) < d, nx1 = Math.abs(sx - x1) < d, ny0 = Math.abs(sy - y0) < d, ny1 = Math.abs(sy - y1) < d;
    const inX = sx > x0 - d && sx < x1 + d, inY = sy > y0 - d && sy < y1 + d;
    if (inX && inY) {
      let h = '';
      if (ny0) h += 'n'; else if (ny1) h += 's';
      if (nx0) h += 'w'; else if (nx1) h += 'e';
      if (h) return h;
      if (sx > x0 && sx < x1 && sy > y0 && sy < y1) return 'move';
    }
    return 'rotate';
  }
  const CURSORS = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize', move: 'move', rotate: 'alias' };
  function cropMouse(e, type) {
    const c = canvas(), r = c.getBoundingClientRect(), dpr = S.vt.dpr;
    const sx = (e.clientX - r.left) * dpr, sy = (e.clientY - r.top) * dpr;
    if (type === 'down') {
      const h = hitCrop(sx, sy);
      drag = { h, sx, sy, crop: Object.assign({}, S.s.geom.crop), angle: S.s.geom.angle, f: s2f(sx, sy) };
      return;
    }
    if (type === 'hover' && !drag) { c.style.cursor = CURSORS[hitCrop(sx, sy)] || 'default'; return; }
    if (!drag) return;
    const v = S.vt;
    const [fx, fy] = s2f(sx, sy);
    const dx = (fx - drag.f[0]) / v.W, dy = (fy - drag.f[1]) / v.H;
    const o = drag.crop, g = S.s.geom;
    if (drag.h === 'rotate') {
      const cx = v.W / 2, cy = v.H / 2;
      const a0 = Math.atan2(drag.f[1] - cy, drag.f[0] - cx), a1 = Math.atan2(fy - cy, fx - cx);
      let a = drag.angle + (a1 - a0) * 180 / Math.PI;
      a = Math.max(-45, Math.min(45, Math.round(a * 10) / 10));
      g.angle = a; if (sliders['g.angle']) sliders['g.angle'].set(a);
      drawView(); return;
    }
    let { x, y, w, h } = o;
    const MIN = 0.03;
    if (drag.h === 'move') {
      x = Math.min(Math.max(0, o.x + dx), 1 - o.w); y = Math.min(Math.max(0, o.y + dy), 1 - o.h);
    } else {
      if (drag.h.includes('w')) { x = Math.min(o.x + o.w - MIN, Math.max(0, o.x + dx)); w = o.x + o.w - x; }
      if (drag.h.includes('e')) { w = Math.min(1 - o.x, Math.max(MIN, o.w + dx)); }
      if (drag.h.includes('n')) { y = Math.min(o.y + o.h - MIN, Math.max(0, o.y + dy)); h = o.y + o.h - y; }
      if (drag.h.includes('s')) { h = Math.min(1 - o.y, Math.max(MIN, o.h + dy)); }
      const r = aspectRatio(g.aspect);
      if (r) {
        const portrait = o.w * v.W < o.h * v.H;
        const pr = portrait ? 1 / r : r; // Breite/Höhe in Pixeln
        const k = v.H / v.W; // wN = pr * hN * k
        const horiz = drag.h === 'e' || drag.h === 'w', vert = drag.h === 'n' || drag.h === 's';
        if (vert) w = pr * h * k; else h = w / (pr * k);
        // Ankerpunkte
        const ax = drag.h.includes('w') ? o.x + o.w : horiz || drag.h.includes('e') ? o.x : o.x + o.w / 2;
        const ay = drag.h.includes('n') ? o.y + o.h : vert || drag.h.includes('s') ? o.y : o.y + o.h / 2;
        // in den Rahmen einpassen
        const maxW = drag.h.includes('w') ? ax : drag.h.includes('e') || horiz ? 1 - ax : 2 * Math.min(ax, 1 - ax);
        const maxH = drag.h.includes('n') ? ay : drag.h.includes('s') || vert ? 1 - ay : 2 * Math.min(ay, 1 - ay);
        const f = Math.min(1, maxW / w, maxH / h); w *= f; h *= f;
        x = drag.h.includes('w') ? ax - w : drag.h.includes('e') || horiz ? ax : ax - w / 2;
        y = drag.h.includes('n') ? ay - h : drag.h.includes('s') || vert ? ay : ay - h / 2;
        if (vert && !horiz) x = Math.min(Math.max(0, o.x + o.w / 2 - w / 2), 1 - w);
        if (horiz && !vert) y = Math.min(Math.max(0, o.y + o.h / 2 - h / 2), 1 - h);
      }
    }
    g.crop = { x, y, w, h };
    drawView();
  }

  // ---------------------------------------------------------- 1:1-Ansicht
  function screenToSourceNorm(sx, sy) {
    const [fx, fy] = s2f(sx, sy);
    const map = P.frameToSourceFn(S.img.w, S.img.h, S.s.geom), p = [0, 0];
    map(fx, fy, p);
    return [Math.min(1, Math.max(0, p[0] / S.img.w)), Math.min(1, Math.max(0, p[1] / S.img.h))];
  }
  function invRotFlip(dx, dy) { // Bildschirm-Delta → Quell-Delta (nur 90°-Drehung/Spiegeln)
    const r = ((S.s.geom.rot / 90) % 4 + 4) % 4;
    let qx, qy;
    if (r === 0) { qx = dx; qy = dy; } else if (r === 1) { qx = dy; qy = -dx; } else if (r === 2) { qx = -dx; qy = -dy; } else { qx = -dy; qy = dx; }
    if (S.s.geom.flip) qx = -qx;
    return [qx, qy];
  }
  async function enterZoom(cx, cy) {
    if (!S.img) return;
    if (S.cropMode) setCropMode(false);
    if (S.maskMode) setMaskMode(false);
    S.zoom = { cx, cy, region: null, canvas: document.createElement('canvas'), loading: false };
    $('#btnZoom').classList.add('on');
    $('#stage').classList.remove('zoomable'); $('#stage').classList.add('zoomed');
    await loadZoomRegion();
  }
  function exitZoom(silent) {
    if (!S.zoom) return;
    S.zoom = null;
    dropImage(S.key + 'z');
    $('#btnZoom').classList.remove('on');
    $('#stage').classList.remove('zoomed'); $('#stage').classList.add('zoomable');
    hideMsg();
    if (!silent) { renderNow(); }
  }
  async function loadZoomRegion() {
    const z = S.zoom; if (!z || z.loading) return;
    z.loading = true;
    const c = canvas(), im = S.img;
    const odd = S.s.geom.rot % 180 !== 0;
    const vw = (odd ? c.height : c.width) * 1.6, vh = (odd ? c.width : c.height) * 1.6;
    const rw = Math.min(1, vw / im.fullW), rh = Math.min(1, vh / im.fullH);
    const rect = { x: Math.min(Math.max(0, z.cx - rw / 2), 1 - rw), y: Math.min(Math.max(0, z.cy - rh / 2), 1 - rh), w: rw, h: rh };
    const slow = setTimeout(() => showMsg('Lade volle Auflösung…'), 250);
    try {
      const reg = await api.loadRegion(S.path, rect, S.s.lens);
      if (S.zoom !== z) return;
      z.region = reg;
      setImage(S.key + 'z', { w: reg.w, h: reg.h, isRaw: im.isRaw, data: reg.data }, { w: reg.fullW, h: reg.fullH, ox: reg.ox, oy: reg.oy });
      z.canvas.width = reg.w; z.canvas.height = reg.h;
      await renderZoom();
    } catch (e) {
      showMsg('Volle Auflösung nicht verfügbar: ' + esc(e.message));
      setTimeout(() => exitZoom(), 2500);
    } finally { clearTimeout(slow); if (S.zoom === z) { z.loading = false; if (!S.img.warning) hideMsg(); } }
  }
  async function renderZoom() {
    const z = S.zoom; if (!z || !z.region) return;
    const reg = z.region;
    const s = S.before ? Object.assign(P.defaults(S.img.isRaw), { geom: S.s.geom }) : S.s;
    const crop = P.cropInSource(reg.fullW, reg.fullH, s.geom);
    const r = await renderParallel(S.key + 'z', reg.w, reg.h, s, 1, crop);
    if (S.zoom !== z) return;
    z.canvas.getContext('2d').putImageData(new ImageData(r.data, reg.w, reg.h), 0, 0);
    drawZoom();
  }
  function drawZoom() {
    const z = S.zoom, c = canvas(), ctx = c.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
    if (!z || !z.region) return;
    const reg = z.region;
    ctx.save();
    ctx.translate(Math.round(c.width / 2), Math.round(c.height / 2));
    ctx.rotate(S.s.geom.rot * Math.PI / 180);
    if (S.s.geom.flip) ctx.scale(-1, 1);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(z.canvas, Math.round(reg.ox - z.cx * reg.fullW), Math.round(reg.oy - z.cy * reg.fullH));
    ctx.restore();
  }

  // ---------------------------------------------------------- Maus auf der Bühne
  let spaceDown = false;
  function bindStage() {
    const c = canvas();
    let down = null;
    let pan = null;
    c.addEventListener('mousedown', (e) => {
      if (!S.img) return;
      if (e.button === 1 || (e.button === 0 && spaceDown)) {
        e.preventDefault();
        pan = { x: e.clientX, y: e.clientY, px: S.view.px, py: S.view.py };
        $('#stage').classList.add('panning'); return;
      }
      if (e.button !== 0) return;
      if (S.boxPick) { boxPickMouse(e, 'down'); S.boxDown = true; return; }
      if (S.wbPick) { pickWB(e); return; }
      if (S.negPick) { pickNegBase(e); return; }
      if (S.spotMode) { spotMouse(e, 'down'); S.spotDown = true; return; }
      if (S.cropMode) { cropMouse(e, 'down'); return; }
      if (S.perspMode) { perspMouse(e, 'down'); return; }
      if (S.selLayer && layerMouse(e, 'down')) return;
      if (S.maskMode) { if (maskMouse(e, 'down')) S.maskDown = true; return; }
      down = { x: e.clientX, y: e.clientY, moved: false, px: S.view.px, py: S.view.py };
    });
    window.addEventListener('mousemove', (e) => {
      if (!S.img || L.module !== 'develop') return;
      if (pan) {
        const dpr = window.devicePixelRatio || 1;
        S.view.px = pan.px + (e.clientX - pan.x) * dpr; S.view.py = pan.py + (e.clientY - pan.y) * dpr;
        drawView(); return;
      }
      if (S.cropMode) { cropMouse(e, drag ? 'move' : (e.target === c ? 'hover' : 'none')); return; }
      if (S.perspMode) { perspMouse(e, e.target === c || pdrag ? 'move' : 'none'); return; }
      if (layerDrag) { layerMouse(e, 'move'); return; }
      if (S.selLayer && e.target === c) layerMouse(e, 'hover');
      if (S.spotMode) { if (S.spotDown) spotMouse(e, 'move'); else if (e.target === c) spotMouse(e, 'hover'); else if (spotHover) { spotHover = null; drawView(); } return; }
      if (S.boxPick) { if (S.boxDown) boxPickMouse(e, 'move'); return; }
      if (S.maskMode) {
        if (S.maskDown) maskMouse(e, 'move');
        else if (e.target === c) maskMouse(e, 'hover');
        else if (brushPos) { brushPos = null; drawView(); }
        return;
      }
      if (!down) return;
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) down.moved = true;
      if (down.moved && S.view.z > 1.0001) {
        const dpr = window.devicePixelRatio || 1;
        S.view.px = down.px + dx * dpr; S.view.py = down.py + dy * dpr;
        $('#stage').classList.add('panning');
        drawView();
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (pan) { pan = null; $('#stage').classList.remove('panning'); return; }
      if (layerDrag) { layerMouse(e, 'up'); return; }
      if (S.spotMode) { if (S.spotDown) { S.spotDown = false; spotMouse(e, 'up'); } return; }
      if (S.boxPick) { if (S.boxDown) { S.boxDown = false; boxPickMouse(e, 'up'); } return; }
      if (S.maskMode) { if (S.maskDown) { S.maskDown = false; maskMouse(e, 'up'); } return; }
      if (S.perspMode) { perspMouse(e, 'up'); return; }
      if (S.cropMode) {
        if (drag) {
          const changed = JSON.stringify(drag.crop) !== JSON.stringify(S.s.geom.crop) || drag.angle !== S.s.geom.angle;
          const lbl = drag.h === 'rotate' ? 'Ausrichten ' + nf(S.s.geom.angle, 1) + '°' : 'Zuschnitt';
          drag = null;
          if (changed) { commit(lbl); if (S.s.vignette) scheduleRender(); }
        }
        return;
      }
      if (!down) return;
      const d = down; down = null;
      $('#stage').classList.remove('panning');
      if (e.target !== c || d.moved) return;
      // Klick: Einpassen ↔ 100 % an der Klickstelle
      const r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      toggleZoom100((e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr);
    });
    // Mausrad: zoomen am Cursor
    c.addEventListener('wheel', (e) => {
      if (!S.img || !S.vt) return;
      e.preventDefault();
      const r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      const steps = e.deltaMode === 1 ? e.deltaY / 3 : e.deltaY / 100;
      const f = Math.pow(1.18, -Math.max(-4, Math.min(4, steps)));
      zoomAt((e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr, S.view.z * f);
    }, { passive: false });
    window.addEventListener('keydown', (e) => { if (e.code === 'Space' && L.module === 'develop' && e.target.tagName !== 'INPUT') { if (!spaceDown) { spaceDown = true; $('#stage').classList.add('grabbable'); } e.preventDefault(); } });
    window.addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceDown = false; $('#stage').classList.remove('grabbable'); } });
    new ResizeObserver(() => { if (L.module === 'develop') { if (S.quick && !S.img) drawQuick(); else if (S.zoom) drawZoom(); else drawView(); } }).observe($('#stage'));
    new ResizeObserver(() => drawHisto()).observe($('#histo'));
    $('#histo').addEventListener('click', (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      if (e.clientY - r.top < 24 && (e.clientX - r.left < 24 || r.right - e.clientX < 24)) toggleClip();
    });
    c.addEventListener('mouseleave', () => { if (brushPos) { brushPos = null; drawView(); } });
    // Doppelklick im Rahmen-Modus: ganzes Bild verwenden
    c.addEventListener('dblclick', (e) => { if (S.boxPick) { e.preventDefault(); finishBoxPick(null); } });
  }




  // ---------------------------------------------------------- Retusche
  function healedImage(base) {
    const sp = (S.s && S.s.spots) || [];
    S.spotKey = JSON.stringify(sp);
    if (!sp.length) return base;
    const data = Uint16Array.from(base.data);
    P.applySpots(data, base.w, base.h, 0, 0, base.data, base.w, base.h, sp);
    return Object.assign({}, base, { data });
  }
  // nach Änderungen an den Flecken die Vorschau aktualisieren
  function refreshSpots() {
    if (!S.imgBase || !S.s) return;
    if (JSON.stringify(S.s.spots || []) === S.spotKey) return;
    S.img = healedImage(S.imgBase);
    setImage(S.key, S.img);
    const d = downscale16(S.img, 1000);
    S.draft = d; setImage(S.key + 'd', d);
    S.beforeValid = false; S.detail = null; S.detailStale = true;
    scheduleRender();
  }
  const spotUI = {};
  function buildSpotPanel(body) {
    spotUI.info = el('div', { class: 'note', style: 'font-size:12px;margin:2px 0 6px' });
    body.append(
      el('p', { class: 'note', style: 'font-size:11.5px;color:#888;margin:2px 0 8px;line-height:1.45' }, 'Auf einen Fleck klicken – Lucerna sucht automatisch eine passende Stelle als Quelle. Die Quelle (gestrichelt) lässt sich verschieben. Entf löscht den gewählten Fleck.'),
      buildItem({ key: 'sp.size', label: 'Größe', min: 0.2, max: 8, step: 0.1, dec: 1, local: true,
        get: () => { const sp = curSpot(); return (sp ? sp.r : S.spotSize) * 100; },
        put: (v) => { S.spotSize = v / 100; const sp = curSpot(); if (sp) { sp.r = v / 100; spotChanged(); } }, def: () => 1.6 }),
      buildItem({ key: 'sp.feather', label: 'Weiche Kante', min: 0, max: 100, local: true,
        get: () => { const sp = curSpot(); return Math.round(((sp && sp.feather != null) ? sp.feather : 0.35) * 100); },
        put: (v) => { const sp = curSpot(); if (sp) { sp.feather = v / 100; spotChanged(); } }, def: () => 35 }),
      spotUI.info,
      el('div', { class: 'row gap' },
        el('button', { class: 'mini-tool', onclick: () => { const sp = curSpot(); if (!sp) return; const q = P.findSpotSource(S.imgBase.data, S.imgBase.w, S.imgBase.h, sp.x, sp.y, sp.r); sp.sx = q.sx; sp.sy = q.sy; commit('Neue Quelle gesucht'); refreshSpots(); drawView(); } }, 'Neue Quelle suchen'),
        el('button', { class: 'mini-tool', onclick: () => { if (!S.s || !S.s.spots.length) return; S.s.spots = []; S.selSpot = -1; commit('Alle Flecken entfernt'); refreshSpots(); renderSpotPanel(); drawView(); } }, 'Alle entfernen')));
  }
  const curSpot = () => (S.s && S.selSpot >= 0 ? S.s.spots[S.selSpot] : null);
  let spotTimer = null;
  function spotChanged() { clearTimeout(spotTimer); drawView(); spotTimer = setTimeout(() => { commit('Fleck geändert'); refreshSpots(); }, 350); }
  function renderSpotPanel() {
    if (!spotUI.info) return;
    const n = (S.s && S.s.spots.length) || 0;
    spotUI.info.textContent = n ? n + (n === 1 ? ' Fleck' : ' Flecken') + ' entfernt' + (S.selSpot >= 0 ? ' · Nr. ' + (S.selSpot + 1) + ' gewählt' : '') : 'Noch keine Flecken entfernt.';
    syncPanels();
  }
  function setSpotMode(on) {
    if (!S.img) on = false;
    if (on) { if (S.cropMode) setCropMode(false); if (S.maskMode) setMaskMode(false); if (S.wbPick) setWbPick(false); if (S.perspMode) setPerspMode(false); }
    S.spotMode = on;
    const pn = $('#pn-spots'); if (pn) pn.classList.toggle('open', on);
    $('#btnSpot').classList.toggle('on', on);
    $('#stage').classList.toggle('spotting', on);
    if (!on) S.selSpot = -1;
    renderSpotPanel(); drawView();
  }
  function spotScreenR(r) { return r * S.img.w * P.coverScale(S.vt.W, S.vt.H, S.s.geom.angle) * S.vt.scale; }
  let spotHover = null;
  function drawSpotGizmos(ctx) {
    if (!S.vt || !S.s) return;
    const d = S.vt.dpr;
    ctx.save();
    S.s.spots.forEach((sp, i) => {
      const [tx, ty] = src2screen(sp.x, sp.y), [qx, qy] = src2screen(sp.sx, sp.sy), R = spotScreenR(sp.r);
      const sel = i === S.selSpot;
      ctx.lineWidth = (sel ? 2 : 1.2) * d;
      ctx.strokeStyle = sel ? '#fff' : 'rgba(255,255,255,.7)';
      ctx.setLineDash([]); ctx.beginPath(); ctx.arc(tx, ty, R, 0, Math.PI * 2); ctx.stroke();
      if (sel) {
        ctx.setLineDash([5 * d, 4 * d]); ctx.beginPath(); ctx.arc(qx, qy, R, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]); ctx.strokeStyle = 'rgba(255,255,255,.5)';
        const L = Math.hypot(qx - tx, qy - ty) || 1, ux = (qx - tx) / L, uy = (qy - ty) / L;
        ctx.beginPath(); ctx.moveTo(tx + ux * R, ty + uy * R); ctx.lineTo(qx - ux * R, qy - uy * R); ctx.stroke();
      }
    });
    if (spotHover && S.selSpot < 0 || (spotHover && spotHover.free)) {
      ctx.setLineDash([3 * d, 3 * d]); ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 1 * d;
      ctx.beginPath(); ctx.arc(spotHover.x, spotHover.y, spotScreenR(S.spotSize), 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }
  let sdrag = null;
  function spotMouse(e, type) {
    if (!S.vt || !S.s) return;
    const c = canvas(), r = c.getBoundingClientRect(), dpr = S.vt.dpr;
    const sx = (e.clientX - r.left) * dpr, sy = (e.clientY - r.top) * dpr;
    const [u, v] = screen2src(sx, sy);
    const hit = () => {
      const sel = curSpot();
      if (sel) { const [qx, qy] = src2screen(sel.sx, sel.sy); if (Math.hypot(qx - sx, qy - sy) < spotScreenR(sel.r)) return { i: S.selSpot, part: 'src' }; }
      for (let i = S.s.spots.length - 1; i >= 0; i--) { const sp = S.s.spots[i], [tx, ty] = src2screen(sp.x, sp.y); if (Math.hypot(tx - sx, ty - sy) < spotScreenR(sp.r)) return { i, part: 'dst' }; }
      return null;
    };
    if (type === 'hover') {
      const h = hit();
      spotHover = { x: sx, y: sy, free: !h };
      c.style.cursor = h ? 'move' : 'crosshair';
      drawView(); return;
    }
    if (type === 'down') {
      const h = hit();
      if (h) { S.selSpot = h.i; const sp = S.s.spots[h.i]; sdrag = { part: h.part, u0: u, v0: v, o: Object.assign({}, sp), moved: false }; renderSpotPanel(); drawView(); return; }
      // neuer Fleck
      const est = P.estimateSpot(S.imgBase.data, S.imgBase.w, S.imgBase.h, u, v, S.spotSize);
      const q = P.findSpotSource(S.imgBase.data, S.imgBase.w, S.imgBase.h, est.x, est.y, est.r);
      S.s.spots = [...S.s.spots, { x: est.x, y: est.y, r: est.r, sx: q.sx, sy: q.sy, feather: 0.35 }];
      S.selSpot = S.s.spots.length - 1;
      commit('Fleck entfernt'); refreshSpots(); renderSpotPanel(); drawView();
      return;
    }
    if (type === 'move' && sdrag) {
      const sp = curSpot(); if (!sp) return;
      const du = u - sdrag.u0, dv = v - sdrag.v0; sdrag.moved = true;
      if (sdrag.part === 'src') { sp.sx = sdrag.o.sx + du; sp.sy = sdrag.o.sy + dv; }
      else { sp.x = sdrag.o.x + du; sp.y = sdrag.o.y + dv; sp.sx = sdrag.o.sx + du; sp.sy = sdrag.o.sy + dv; }
      drawView(); return;
    }
    if (type === 'up' && sdrag) {
      const moved = sdrag.moved; sdrag = null;
      if (moved) { commit('Fleck verschoben'); refreshSpots(); }
      drawView();
    }
  }

  // ---------------------------------------------------------- Clipping-Anzeige
  // Rot = ausgefressene Lichter, Blau = abgesoffene Tiefen
  const clipCache = new WeakMap();
  function clipCanvasFor(src) {
    if (!src || !src.width) return null;
    if (clipCache.has(src)) return clipCache.get(src);
    const w = src.width, h = src.height;
    const d = src.getContext('2d').getImageData(0, 0, w, h).data;
    const out = new ImageData(w, h), o = out.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      if (r >= 254 || g >= 254 || b >= 254) { o[i] = 255; o[i + 1] = 40; o[i + 2] = 40; o[i + 3] = 255; }
      else if (r <= 1 && g <= 1 && b <= 1) { o[i] = 40; o[i + 1] = 110; o[i + 2] = 255; o[i + 3] = 255; }
    }
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').putImageData(out, 0, 0);
    clipCache.set(src, c);
    return c;
  }
  function toggleClip() { S.showClip = !S.showClip; drawView(); drawHisto(); toast(S.showClip ? 'Clipping-Anzeige an (rot = Lichter, blau = Tiefen)' : 'Clipping-Anzeige aus', 1600); }

  // ---------------------------------------------------------- Weißabgleich-Pipette
  function setWbPick(on) {
    if (on && !S.img) return;
    if (on) { if (S.cropMode) setCropMode(false); if (S.maskMode) setMaskMode(false); }
    S.wbPick = on;
    const b = $('#btnWbPick'); if (b) b.classList.toggle('on', on);
    $('#stage').classList.toggle('picking', on);
    if (on) toast('Klicke auf eine Stelle, die neutral grau oder weiß sein soll (Esc = abbrechen)', 3000);
  }
  function pickWB(e) {
    const c = canvas(), r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const [u, v] = screen2src((e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr);
    const im = S.img, cx = Math.round(u * (im.w - 1)), cy = Math.round(v * (im.h - 1));
    let rs = 0, gs = 0, bs = 0, n = 0, clipped = false;
    for (let y = cy - 3; y <= cy + 3; y++) for (let x = cx - 3; x <= cx + 3; x++) {
      if (x < 0 || y < 0 || x >= im.w || y >= im.h) continue;
      const i = (y * im.w + x) * 3;
      if (im.data[i] > 63000 || im.data[i + 1] > 63000 || im.data[i + 2] > 63000) clipped = true;
      rs += im.data[i]; gs += im.data[i + 1]; bs += im.data[i + 2]; n++;
    }
    if (!n || clipped || gs / n < 40) { toast(clipped ? 'Diese Stelle ist überbelichtet – bitte eine etwas dunklere Stelle wählen.' : 'Diese Stelle ist zu dunkel – bitte eine hellere Stelle wählen.', 3500); return; }
    const lr = Math.log2(rs / gs), lb = Math.log2(bs / gs);
    // Modell der Pipeline: R·2^(0,32·t), G·2^(−0,22·n), B·2^(−0,5·t)
    const kt = (lb - lr) / 0.82;
    const kn = (-lr - 0.32 * kt) / 0.22;
    S.s.temp = Math.round(Math.max(-100, Math.min(100, kt * 100)));
    S.s.tint = Math.round(Math.max(-100, Math.min(100, kn * 100)));
    syncPanels(); commit('Weißabgleich (Pipette)'); scheduleRender();
    setWbPick(false);
  }

  // ---------------------------------------------------------- Gradationskurve
  const CURVE_COL = { rgb: '#e8e8e8', r: '#ff6b6b', g: '#6bd17a', b: '#6b9bff' };
  const curveUI = {};
  function buildCurvePanel(body) {
    const chs = el('div', { class: 'seg curve-ch' });
    for (const [k, t] of [['rgb', 'RGB'], ['r', 'Rot'], ['g', 'Grün'], ['b', 'Blau']]) {
      const b = el('button', { onclick: () => { S.curveCh = k; syncCurveTabs(); drawCurve(); } }, t); b.dataset.ch = k; chs.append(b);
    }
    curveUI.chs = chs;
    curveUI.cv = el('canvas', { class: 'curve-cv' });
    curveUI.read = el('div', { class: 'curve-read' }, ' ');
    const preset = (name, pts) => el('button', { onclick: () => { if (!S.img) return; S.s.curve = Object.assign({}, S.s.curve, { rgb: pts.map((p) => p.slice()) }); S.curveCh = 'rgb'; syncCurveTabs(); commit('Kurve: ' + name); drawCurve(); scheduleRender(); } }, name);
    body.append(chs, curveUI.cv, curveUI.read,
      el('div', { class: 'seg' },
        preset('Linear', [[0, 0], [1, 1]]),
        preset('Mittlerer Kontrast', [[0, 0], [0.25, 0.21], [0.75, 0.8], [1, 1]]),
        preset('Starker Kontrast', [[0, 0], [0.25, 0.17], [0.75, 0.85], [1, 1]]),
        el('button', { title: 'Alle Kanäle zurücksetzen', onclick: () => { if (!S.img) return; S.s.curve = P.defaults(S.img.isRaw).curve; commit('Kurve zurückgesetzt'); drawCurve(); scheduleRender(); } }, 'Alle zurücksetzen')),
      el('p', { class: 'note', style: 'font-size:11.5px;color:#777;margin:6px 0 0;line-height:1.45' }, 'Klicken fügt einen Punkt hinzu, ziehen verschiebt ihn. Doppelklick oder aus der Fläche ziehen entfernt ihn.'));
    syncCurveTabs();
    bindCurve();
    new ResizeObserver(() => drawCurve()).observe(curveUI.cv);
  }
  function syncCurveTabs() { if (curveUI.chs) for (const b of curveUI.chs.children) b.classList.toggle('on', b.dataset.ch === S.curveCh); }
  function curveGeom() {
    const c = curveUI.cv, dpr = window.devicePixelRatio || 1;
    const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const pad = 8 * dpr;
    return { c, w, h, pad, dpr, X: (x) => pad + x * (w - 2 * pad), Y: (y) => h - pad - y * (h - 2 * pad), iX: (px) => (px - pad) / (w - 2 * pad), iY: (py) => (h - pad - py) / (h - 2 * pad) };
  }
  function drawCurve() {
    if (!curveUI.cv || !curveUI.cv.clientWidth) return;
    const G = curveGeom(), ctx = G.c.getContext('2d'), { w, h, dpr } = G;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#181818'; ctx.fillRect(0, 0, w, h);
    // Histogramm im Hintergrund
    const H = S.lastHist;
    if (H) {
      const arr = S.curveCh === 'rgb' ? H.l : H[S.curveCh];
      let mx = 1; for (let i = 2; i < 254; i++) mx = Math.max(mx, arr[i]);
      ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.beginPath(); ctx.moveTo(G.X(0), G.Y(0));
      for (let i = 0; i < 256; i++) ctx.lineTo(G.X(i / 255), G.Y(Math.min(1, Math.sqrt(arr[i] / mx)) * 0.9));
      ctx.lineTo(G.X(1), G.Y(0)); ctx.fill();
    }
    ctx.strokeStyle = '#2c2c2c'; ctx.lineWidth = 1 * dpr; ctx.beginPath();
    for (let i = 1; i < 4; i++) { ctx.moveTo(G.X(i / 4), G.Y(0)); ctx.lineTo(G.X(i / 4), G.Y(1)); ctx.moveTo(G.X(0), G.Y(i / 4)); ctx.lineTo(G.X(1), G.Y(i / 4)); }
    ctx.stroke();
    ctx.strokeStyle = '#3a3a3a'; ctx.beginPath(); ctx.moveTo(G.X(0), G.Y(0)); ctx.lineTo(G.X(1), G.Y(1)); ctx.stroke();
    if (!S.s) return;
    const plot = (ch, alpha, width) => {
      const f = P.curveFn(S.s.curve[ch]);
      ctx.strokeStyle = CURVE_COL[ch]; ctx.globalAlpha = alpha; ctx.lineWidth = width * dpr; ctx.beginPath();
      for (let i = 0; i <= 128; i++) { const x = i / 128, y = Math.max(0, Math.min(1, f(x))); i ? ctx.lineTo(G.X(x), G.Y(y)) : ctx.moveTo(G.X(x), G.Y(y)); }
      ctx.stroke(); ctx.globalAlpha = 1;
    };
    for (const ch of ['r', 'g', 'b', 'rgb']) if (ch !== S.curveCh && S.s.curve[ch] && S.s.curve[ch].length > 2) plot(ch, 0.35, 1);
    plot(S.curveCh, 1, 1.8);
    for (const p of S.s.curve[S.curveCh]) {
      ctx.beginPath(); ctx.arc(G.X(p[0]), G.Y(p[1]), 4.5 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = '#1b1b1b'; ctx.fill(); ctx.strokeStyle = CURVE_COL[S.curveCh]; ctx.lineWidth = 1.6 * dpr; ctx.stroke();
    }
  }
  function bindCurve() {
    const cv = curveUI.cv;
    let drag = null;
    const pos = (e) => { const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1; return [(e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr]; };
    const findPt = (px, py) => {
      const G = curveGeom(), pts = S.s.curve[S.curveCh];
      for (let i = 0; i < pts.length; i++) if (Math.hypot(G.X(pts[i][0]) - px, G.Y(pts[i][1]) - py) < 9 * G.dpr) return i;
      return -1;
    };
    const showRead = (x, y) => { curveUI.read.textContent = `Eingang ${Math.round(x * 255)} → Ausgabe ${Math.round(y * 255)}`; };
    cv.addEventListener('mousedown', (e) => {
      if (!S.img || e.button !== 0) return;
      e.preventDefault();
      const [px, py] = pos(e), G = curveGeom();
      const pts = S.s.curve[S.curveCh].map((p) => p.slice());
      let i = findPt(px, py);
      if (i < 0) {
        const x = Math.max(0.01, Math.min(0.99, G.iX(px)));
        if (pts.some((p) => Math.abs(p[0] - x) < 0.02)) return;
        const y = Math.max(0, Math.min(1, P.curveFn(pts)(x)));
        pts.push([x, y]); pts.sort((a, b) => a[0] - b[0]);
        i = pts.findIndex((p) => p[0] === x);
      }
      S.s.curve = Object.assign({}, S.s.curve, { [S.curveCh]: pts });
      drag = { i, removed: false };
      drawCurve(); scheduleRender();
    });
    window.addEventListener('mousemove', (e) => {
      if (!S.img || !S.s) return;
      const [px, py] = pos(e), G = curveGeom();
      if (!drag) {
        if (e.target === cv) { const x = Math.max(0, Math.min(1, G.iX(px))); showRead(x, Math.max(0, Math.min(1, P.curveFn(S.s.curve[S.curveCh])(x)))); }
        return;
      }
      const pts = S.s.curve[S.curveCh];
      const p = pts[drag.i];
      const last = drag.i === pts.length - 1, first = drag.i === 0;
      let x = G.iX(px), y = G.iY(py);
      // weit aus der Fläche gezogen = Punkt entfernen (nicht die Endpunkte)
      const out = y < -0.12 || y > 1.12 || x < -0.12 || x > 1.12;
      if (!first && !last && out) { if (!drag.removed) { drag.removed = true; drag.saved = p.slice(); pts.splice(drag.i, 1); } drawCurve(); scheduleRender(); return; }
      if (drag.removed) { pts.splice(drag.i, 0, drag.saved); drag.removed = false; }
      const q = pts[drag.i];
      if (!first && !last) { const lo = pts[drag.i - 1][0] + 0.01, hi = pts[drag.i + 1][0] - 0.01; q[0] = Math.max(lo, Math.min(hi, x)); }
      else if (first) q[0] = Math.max(0, Math.min(pts[1][0] - 0.01, x));
      else q[0] = Math.min(1, Math.max(pts[drag.i - 1][0] + 0.01, x));
      q[1] = Math.max(0, Math.min(1, y));
      showRead(q[0], q[1]);
      S.dragging = true; drawCurve(); scheduleRender();
    });
    window.addEventListener('mouseup', () => {
      if (!drag) return;
      drag = null; S.dragging = false;
      commit('Gradationskurve' + (S.curveCh !== 'rgb' ? ' (' + { r: 'Rot', g: 'Grün', b: 'Blau' }[S.curveCh] + ')' : ''));
      drawCurve(); scheduleRender();
    });
    cv.addEventListener('dblclick', (e) => {
      if (!S.img) return;
      const [px, py] = pos(e), i = findPt(px, py), pts = S.s.curve[S.curveCh];
      if (i > 0 && i < pts.length - 1) { pts.splice(i, 1); commit('Kurvenpunkt entfernt'); drawCurve(); scheduleRender(); }
    });
    cv.addEventListener('mouseleave', () => { curveUI.read.textContent = ' '; });
  }

  // ---------------------------------------------------------- Farbmischer (HSL)
  const HSL_NAMES = ['Rot', 'Orange', 'Gelb', 'Grün', 'Aquamarin', 'Blau', 'Lila', 'Magenta'];
  const hslUI = {};
  function buildHslPanel(body) {
    const tabs = el('div', { class: 'seg' });
    hslUI.tabs = tabs; hslUI.groups = {};
    for (const [k, t] of [['hue', 'Farbton'], ['sat', 'Sättigung'], ['lum', 'Luminanz']]) {
      const b = el('button', { onclick: () => { S.hslTab = k; syncHslTabs(); } }, t); b.dataset.tab = k; tabs.append(b);
    }
    body.append(tabs);
    const col = (h, s = 85, l = 55) => `hsl(${h},${s}%,${l}%)`;
    for (const tab of ['hue', 'sat', 'lum']) {
      const g = el('div', { class: 'hsl-grp' });
      P.HSL_CENTERS.forEach((h, i) => {
        const prev = P.HSL_CENTERS[(i + 7) % 8], next = P.HSL_CENTERS[(i + 1) % 8];
        const track = tab === 'hue' ? `linear-gradient(90deg, ${col((h + prev) / 2 + (i === 0 ? 180 : 0))}, ${col(h)}, ${col(next === 0 ? (h + 360) / 2 : (h + next) / 2)})`
          : tab === 'sat' ? `linear-gradient(90deg, #777, ${col(h)})` : `linear-gradient(90deg, ${col(h, 70, 18)}, ${col(h)}, ${col(h, 90, 85)})`;
        g.append(buildItem({
          key: 'hsl.' + tab + i, label: HSL_NAMES[i], min: -100, max: 100, track, dot: col(h),
          get: () => (S.s ? S.s.hsl[tab][i] : 0), put: (v) => { S.s.hsl = Object.assign({}, S.s.hsl, { [tab]: S.s.hsl[tab].map((x, j) => (j === i ? v : x)) }); }, def: () => 0
        }));
      });
      hslUI.groups[tab] = g; body.append(g);
    }
    body.append(el('div', { class: 'row', style: 'justify-content:flex-end;margin-top:6px' },
      el('button', { class: 'mini-tool', onclick: () => { if (!S.img) return; S.s.hsl = P.defaults(S.img.isRaw).hsl; syncPanels(); commit('Farbmischer zurückgesetzt'); scheduleRender(); } }, 'Farbmischer zurücksetzen')));
    syncHslTabs();
  }
  function syncHslTabs() {
    if (!hslUI.tabs) return;
    for (const b of hslUI.tabs.children) b.classList.toggle('on', b.dataset.tab === S.hslTab);
    for (const [k, g] of Object.entries(hslUI.groups)) g.classList.toggle('hidden', k !== S.hslTab);
  }


  // ---------------------------------------------------------- Rechtsklick-Menüs
  function maskMenu(m) {
    return [
      { title: 'Maske „' + m.name + '“' },
      { label: 'Umkehren', checked: !!m.invert, onclick: () => { m.invert = !m.invert; commit('Maske umgekehrt'); renderMaskPanel(); updateOverlay(); drawView(); scheduleRender(); } },
      { label: m.hidden ? 'Einblenden' : 'Ausblenden', onclick: () => { m.hidden = !m.hidden; commit(m.hidden ? 'Maske aus' : 'Maske an'); renderMaskPanel(); scheduleRender(); } },
      { label: 'Rot einblenden', key: 'O', checked: S.showOverlay, onclick: () => { S.showOverlay = !S.showOverlay; if (maskUI.ov) maskUI.ov.checked = S.showOverlay; drawView(); } },
      { label: 'Umbenennen…', onclick: () => {
        const inp = el('input', { type: 'text', value: m.name });
        const ok = (close) => { const v = inp.value.trim(); if (!v) return; m.name = v; close(); commit('Maske umbenannt'); renderMaskPanel(); };
        modal('Maske umbenennen', el('label', { class: 'field' }, 'Name', inp), [{ label: 'Abbrechen' }, { label: 'OK', primary: true, onclick: ok }], { enter: ok });
      } },
      m.type === 'bitmap' ? { label: 'Rahmen neu ziehen und erkennen', onclick: () => { selectMask(m.id); ensureAi(m.kind).then((ok) => ok && startBoxPick(m.kind, m.id)); } } : null,
      m.type === 'bitmap' && m.box ? { label: 'Neu erkennen', onclick: () => redetect(m) } : null,
      m.type === 'bitmap' && m.box ? { label: 'Rahmen entfernen (ganzes Bild)', onclick: () => { m.box = null; redetect(m); } } : null,
      { label: 'Duplizieren', onclick: () => { const c = JSON.parse(JSON.stringify(m)); c.id = newId(); c.name = m.name + ' (Kopie)'; S.s.masks = [...S.s.masks, c]; S.selLayer = null; S.selMask = c.id; commit('Maske dupliziert'); renderMaskPanel(); updateOverlay(); drawView(); scheduleRender(); } },
      { label: 'Löschen', key: 'Entf', danger: true, onclick: () => deleteMask(m.id) }
    ];
  }
  function canvasMenu(e) {
    if (!S.img) return;
    const c = canvas(), r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const sx = (e.clientX - r.left) * dpr, sy = (e.clientY - r.top) * dpr;
    const f = byPath(S.path) || {};
    const items = [];
    // Fleck unter dem Mauszeiger?
    if (S.spotMode && S.vt) {
      const hit = S.s.spots.findIndex((sp) => { const [tx, ty] = src2screen(sp.x, sp.y); return Math.hypot(tx - sx, ty - sy) < spotScreenR(sp.r); });
      if (hit >= 0) {
        S.selSpot = hit; renderSpotPanel(); drawView();
        items.push({ title: 'Fleck ' + (hit + 1) },
          { label: 'Neue Quelle suchen', onclick: () => { const sp = S.s.spots[hit]; const q = P.findSpotSource(S.imgBase.data, S.imgBase.w, S.imgBase.h, sp.x, sp.y, sp.r); sp.sx = q.sx; sp.sy = q.sy; commit('Neue Quelle gesucht'); refreshSpots(); drawView(); } },
          { label: 'Fleck löschen', key: 'Entf', danger: true, onclick: () => { S.s.spots = S.s.spots.filter((_, i) => i !== hit); S.selSpot = -1; commit('Fleck gelöscht'); refreshSpots(); renderSpotPanel(); drawView(); } },
          { sep: true });
      }
    }
    const sm = selMask();
    if (S.maskMode && sm) items.push(...maskMenu(sm), { sep: true });
    items.push(
      { label: S.view.z > 1.0001 ? 'Einpassen' : '100 % an dieser Stelle', key: 'Z', onclick: () => toggleZoom100(sx, sy) },
      { label: 'Vorher anzeigen', key: '\\', checked: S.before, onclick: () => setBefore(!S.before) },
      { label: 'Clipping anzeigen', key: 'J', checked: S.showClip, onclick: toggleClip },
      { sep: true },
      { label: 'Auto', key: 'Strg+U', onclick: runAuto },
      { label: 'Weißabgleich hier aufnehmen', onclick: () => pickWB(e) },
      { label: 'Werkzeug', submenu: [
        { label: 'Ebenen', key: 'M', checked: S.maskMode, onclick: () => setMaskMode(!S.maskMode) },
        { label: 'Retusche', key: 'Q', checked: S.spotMode, onclick: () => setSpotMode(!S.spotMode) },
        { label: 'Zuschneiden & Ausrichten', key: 'R', checked: S.cropMode, onclick: () => setCropMode(!S.cropMode) },
        { label: 'Perspektive – Hilfslinien', key: 'T', checked: S.perspMode, onclick: () => setPerspMode(!S.perspMode) },
        { label: 'Weißabgleich-Pipette', key: 'W', checked: S.wbPick, onclick: () => setWbPick(!S.wbPick) }
      ] },
      { label: 'Neue Maske', submenu: [
        { label: 'Pinsel', key: 'B', onclick: () => addMask('brush') }, { label: 'Verlauf', onclick: () => addMask('linear') }, { label: 'Radial', onclick: () => addMask('radial') },
        { sep: true }, { label: 'Motiv (KI)', onclick: () => addMask('subject') }, { label: 'Himmel', onclick: () => addMask('sky') }
      ] },
      { sep: true },
      { label: 'Rückgängig', key: 'Strg+Z', disabled: S.hIdx <= 0, onclick: () => gotoHistory(S.hIdx - 1) },
      { label: 'Wiederholen', key: 'Strg+Y', disabled: S.hIdx >= S.hist.length - 1, onclick: () => gotoHistory(S.hIdx + 1) },
      { label: 'Einstellungen kopieren…', key: 'Strg+⇧+C', onclick: () => copySettings(S.s, S.img.isRaw) },
      { label: 'Einstellungen einfügen', key: 'Strg+⇧+V', disabled: !L.clipboard, onclick: pasteCurrent },
      { label: 'Vorgabe anwenden', submenu: L.presets.map((p) => ({ label: p.name, onclick: () => applyPreset(p) })) },
      { label: 'Als Vorgabe speichern…', onclick: savePresetDialog },
      { label: 'Alles zurücksetzen', danger: true, onclick: () => $('#btnReset').click() },
      { sep: true },
      { label: 'Bewertung', submenu: Menu.ratingSub([S.path], f.rating || 0) },
      { label: 'Markierung', submenu: Menu.flagSub([S.path], f.flag || 0) },
      { sep: true },
      { label: 'Exportieren…', key: 'Strg+E', onclick: () => openExport([S.path]) },
      { label: 'Speichern als', key: 'Strg+⇧+S', submenu: saveAsSubmenu([S.path]) },
      { label: Menu.revealLabel(), disabled: !api.isNative, onclick: () => api.reveal(S.path) }
    );
    Menu.show(e, items);
  }
  function bindMenus() {
    canvas().addEventListener('contextmenu', canvasMenu);
    $('#filmstrip').addEventListener('contextmenu', (e) => {
      const it = e.target.closest('.fs'); if (!it) { e.preventDefault(); return; }
      const p = it.dataset.path, f = byPath(p) || {};
      Menu.show(e, [
        { label: 'Öffnen', onclick: () => goTo(p) },
        { label: 'Bewertung', submenu: Menu.ratingSub([p], f.rating || 0) },
        { label: 'Markierung', submenu: Menu.flagSub([p], f.flag || 0) },
        { sep: true },
        { label: 'Aktuelle Einstellungen hierher kopieren', disabled: p === S.path || !S.s, onclick: () => { L.clipboard = { settings: clone(S.s), groups: ['weissabgleich', 'ton', 'praesenz', 'kurve', 'farbe', 'details', 'effekte', 'objektiv'].concat(P.negActive(S.s.lens.neg) ? ['negativ'] : []) }; pasteTo([p]); } },
        { label: 'Einstellungen einfügen', disabled: !L.clipboard, onclick: () => pasteTo([p]) },
        { sep: true },
        { label: 'Exportieren…', onclick: () => openExport([p]) },
        { label: 'Speichern als', submenu: saveAsSubmenu([p]) },
        { label: Menu.revealLabel(), disabled: !api.isNative, onclick: () => api.reveal(p) }
      ]);
    });
    $('#panels').addEventListener('contextmenu', (e) => {
      const it = e.target.closest('[data-mask]'); if (!it) return;
      const m = S.s && S.s.masks.find((x) => x.id === it.dataset.mask); if (!m) return;
      selectMask(m.id); Menu.show(e, maskMenu(m));
    });
    $('#devLeft').addEventListener('contextmenu', (e) => {
      const pi = e.target.closest('[data-preset]');
      if (pi) {
        const p = L.presets[+pi.dataset.preset]; if (!p) return;
        Menu.show(e, [
          { label: 'Anwenden', onclick: () => applyPreset(p) },
          { label: 'Auf alle markierten Fotos anwenden' + (L.sel.size > 1 ? ` (${L.sel.size})` : ''), disabled: L.sel.size < 2, onclick: () => applyPresetTo(Array.from(L.sel), p) },
          { sep: true },
          { label: 'Löschen', danger: true, disabled: !!p.builtin, onclick: () => deletePreset(p) }
        ]);
        return;
      }
      const hi = e.target.closest('[data-hist]');
      if (hi) Menu.show(e, [{ label: 'Zu diesem Schritt springen', onclick: () => gotoHistory(+hi.dataset.hist) }, { label: 'Ab hier als Vorgabe speichern…', onclick: () => { gotoHistory(+hi.dataset.hist); savePresetDialog(); } }]);
    });
  }

  // ---------------------------------------------------------- Auto
  function runAuto() {
    if (!S.img) return;
    const t0 = performance.now();
    S.s = P.normalize(P.autoSettings(S.img.data, S.img.w, S.img.h, S.img.isRaw, S.s), S.img.isRaw);
    syncPanels(); commit('Auto'); scheduleRender();
    console.log('Auto in', Math.round(performance.now() - t0), 'ms');
  }

  // ---------------------------------------------------------- Objektivkorrektur
  const lensUI = {};
  function buildLensPanel(body) {
    lensUI.info = el('p', { class: 'note lens-info' });
    lensUI.sel = el('select', { class: 'lens-sel', title: 'Woher die Korrekturdaten kommen' });
    lensUI.sel.onchange = () => {
      const v = lensUI.sel.value;
      if (v === '__pick') { syncLensPanel(); lensPicker(); return; }
      setLensProfile(v);
    };
    const mk = (k, label) => {
      const cb = el('input', { type: 'checkbox' });
      cb.onchange = () => { if (!S.img) return; S.s.lens = Object.assign({}, S.s.lens, { [k]: cb.checked }); commit(label + (cb.checked ? ' an' : ' aus')); reloadForLens(); };
      lensUI[k] = cb;
      return el('label', { class: 'check' }, cb, label);
    };
    body.append(lensUI.info, el('div', { class: 'lens-row' }, el('span', null, 'Profil'), lensUI.sel),
      mk('dist', 'Verzeichnung korrigieren'), mk('vig', 'Vignettierung (Randabschattung) korrigieren'), mk('ca', 'Farbsäume (chromatische Aberration) entfernen'));
  }
  function setLensProfile(v, name) {
    if (!S.img) return;
    S.s.lens = Object.assign({ dist: true, vig: true, ca: true }, S.s.lens, { profile: v });
    if (v.includes('|')) S.s.lens.profileName = name || S.s.lens.profileName || v.replace('|', ' ');
    else delete S.s.lens.profileName;
    commit(v === 'auto' ? 'Objektivprofil automatisch' : v === 'none' ? 'Objektivkorrektur aus' : 'Objektivprofil: ' + (name || v.split('|')[1]));
    reloadForLens();
  }
  function lensPicker() {
    if (!S.img) return;
    const L0 = S.lens || {}, m = (S.img && S.img.meta) || {};
    const q = el('input', { type: 'search', placeholder: 'Suchen, z. B. 24-70 oder Sigma 35', style: 'width:100%' });
    const list = el('div', { class: 'list lens-list' });
    const hint = el('p', { class: 'note', style: 'margin:6px 0 0' },
      (m.lens ? 'Objektiv laut Aufnahmedaten: ' + m.lens + '. ' : 'Keine Objektivangabe in der Datei (z. B. manuelles oder adaptiertes Objektiv). ') +
      'Passende Profile für dein Kamerasystem stehen oben. Profile: Lensfun-Datenbank (CC BY-SA).');
    let t = null, dlg = null;
    const load = async () => {
      const res = await api.lensSearch(q.value.trim(), S.path).catch(() => []);
      list.innerHTML = '';
      if (!res.length) { list.append(el('div', { class: 'note', style: 'padding:8px' }, 'Kein Profil gefunden.')); return; }
      for (const r of res) {
        const cur = S.s.lens && S.s.lens.profile === r.id;
        list.append(el('div', { class: 'item' + (cur ? ' sel' : ''), title: r.what, onclick: () => { dlg.close(); setLensProfile(r.id, r.name); } },
          el('span', null, r.name), el('span', { class: 'note' }, r.mount)));
      }
    };
    q.oninput = () => { clearTimeout(t); t = setTimeout(load, 150); };
    dlg = modal('Objektivprofil wählen', el('div', null, q, list, hint), [
      { label: 'Automatisch', onclick: (close) => { close(); setLensProfile('auto'); } },
      { label: 'Abbrechen', primary: true }], { width: '560px' });
    if (L0.suggestion) q.value = '';
    load(); setTimeout(() => q.focus(), 50);
  }
  function syncLensPanel() {
    if (!lensUI.info) return;
    const L0 = S.lens || {}, f = byPath(S.path) || {}, m = (S.img && S.img.meta) || f.meta || {};
    const prof = (S.s && S.s.lens && S.s.lens.profile) || 'auto';
    let txt;
    if (prof === 'none') txt = 'Objektivkorrektur ausgeschaltet.';
    else if (L0.source === 'camera') txt = 'Korrekturdaten aus der Kamera' + (m.lens ? ' für ' + m.lens : '') + '.';
    else if (L0.source === 'lensfun') txt = 'Objektivprofil: ' + L0.name + (prof === 'auto' ? ' (automatisch erkannt)' : '') + '.';
    else if (S.img && !S.img.isRaw) txt = 'JPEGs aus der Kamera sind meist schon korrigiert. Bei Bedarf ein Profil wählen.';
    else txt = (m.lens ? 'Kein passendes Profil für „' + m.lens + '“ gefunden.' : 'Keine Objektivangabe in der Datei.') + ' Profil von Hand wählen?';
    lensUI.info.textContent = txt;
    // Auswahlliste
    const sel = lensUI.sel; sel.innerHTML = '';
    const auto = 'Automatisch' + (L0.camera ? ' (Kameradaten)' : L0.suggestion ? ' (' + L0.suggestion.name + ')' : '');
    sel.append(el('option', { value: 'auto' }, auto), el('option', { value: 'none' }, 'Keine Korrektur'));
    if (prof.includes('|')) sel.append(el('option', { value: prof }, (S.s.lens.profileName || prof.replace('|', ' '))));
    sel.append(el('option', { value: '__pick' }, 'Profil wählen…'));
    sel.value = prof;
    sel.disabled = !S.img;
    for (const k of ['dist', 'vig', 'ca']) {
      lensUI[k].checked = !!(S.s && S.s.lens && S.s.lens[k]);
      lensUI[k].disabled = !L0[k];
      lensUI[k].parentNode.style.opacity = L0[k] ? 1 : 0.45;
    }
  }

  // ---------------------------------------------------------- Negativ umwandeln
  const negUI = {};
  const negOf = () => Object.assign({}, P.NEG0, (S.s && S.s.lens && S.s.lens.neg) || {});
  const negRect = () => P.cropInSource(S.img.w, S.img.h, S.s.geom);
  function setNeg(o, label) {
    S.s.lens = Object.assign({}, S.s.lens, { neg: Object.assign(negOf(), o) });
    commit(label);
    reloadForLens('Wandle Negativ um…');
  }
  async function negMeasure(type, label) {
    if (!S.img) return;
    try {
      const r = await api.negAnalyze(S.path, S.s.lens, negRect(), type);
      setNeg(Object.assign(r, { on: true }), label);
    } catch (e) { toast('Negativ: ' + e.message, 4000); syncNegPanel(); }
  }
  function buildNegPanel(body) {
    negUI.on = el('input', { type: 'checkbox' });
    negUI.on.onchange = () => {
      if (!S.img) { negUI.on.checked = false; return; }
      const n = negOf();
      if (!negUI.on.checked) { setNeg({ on: false }, 'Negativ umwandeln aus'); return; }
      if (n.base && n.white) setNeg({ on: true }, 'Negativ umwandeln an');
      else negMeasure(n.type, 'Negativ umwandeln an');
    };
    negUI.seg = el('div', { class: 'seg' });
    negUI.type = {};
    for (const [v, t] of [['farbe', 'Farbnegativ'], ['sw', 'Schwarzweiß']]) {
      const b = el('button', { onclick: () => {
        if (!S.img) return;
        const n = negOf(); if (n.type === v && n.on) return;
        negMeasure(v, v === 'sw' ? 'Negativ: Schwarzweiß' : 'Negativ: Farbe');
      } }, t);
      negUI.type[v] = b; negUI.seg.append(b);
    }
    negUI.pick = el('button', { class: 'mini-tool', title: 'Auf einen unbelichteten Filmrand klicken (Streifen zwischen den Bildern oder am Rand) – das ist die genaueste Methode', onclick: () => setNegPick(!S.negPick) }, '⌖ Filmrand wählen');
    negUI.auto = el('button', { class: 'mini-tool', title: 'Filmmaske und Helligkeit neu aus dem Bild ermitteln (berücksichtigt den aktuellen Zuschnitt)', onclick: () => negMeasure(negOf().type, 'Negativ neu berechnet') }, '✦ Neu berechnen');
    negUI.info = el('p', { class: 'note', style: 'margin:8px 0 0' });
    const hook = (range, row) => {
      const done = () => { if (!S.img || !negOf().on) return; commit('Filmkontrast ' + fmtVal({ min: -100 }, negOf().contrast || 0)); reloadForLens('Wandle Negativ um…'); };
      range.addEventListener('change', done);
      row.querySelector('input.num').addEventListener('change', done);
      range.addEventListener('dblclick', done);
      row.querySelector('label').addEventListener('dblclick', done);
    };
    const contrast = buildItem({ key: 'neg.contrast', k: 'contrast', label: 'Filmkontrast', min: -100, max: 100, local: true, after: hook,
      def: () => 0, get: () => negOf().contrast || 0,
      put: (v) => { if (!S.img) return; S.s.lens = Object.assign({}, S.s.lens, { neg: Object.assign(negOf(), { contrast: v }) }); } });
    negUI.box = el('div', null,
      el('div', { class: 'grp' }, 'Filmart'), negUI.seg,
      el('div', { class: 'grp' }, 'Filmmaske'),
      el('div', { class: 'row-btns' }, negUI.pick, negUI.auto),
      contrast, negUI.info);
    body.append(
      el('label', { class: 'check' }, negUI.on, 'Negativ in Positiv umwandeln'),
      el('p', { class: 'note', style: 'margin:4px 0 6px' }, 'Für eingescannte Film-Negative. Danach mit Weißabgleich, Belichtung und Kontrast wie gewohnt feinjustieren.'),
      negUI.box);
  }
  function syncNegPanel() {
    if (!negUI.on) return;
    const n = negOf(), on = !!(S.img && n.on);
    negUI.on.checked = on; negUI.on.disabled = !S.img;
    negUI.box.style.opacity = on ? 1 : 0.45;
    negUI.box.style.pointerEvents = on ? '' : 'none';
    for (const [v, b] of Object.entries(negUI.type)) b.classList.toggle('on', n.type === v);
    negUI.info.textContent = !on ? '' : n.from === 'pipette'
      ? 'Filmmaske vom gewählten Filmrand gemessen.'
      : 'Filmmaske automatisch geschätzt. Genauer: „Filmrand wählen“ und auf einen unbelichteten Rand klicken. Nach dem Zuschneiden „Neu berechnen“.';
  }
  function setNegPick(on) {
    if (on && (!S.img || !negOf().on)) return;
    if (on) { if (S.cropMode) setCropMode(false); if (S.maskMode) setMaskMode(false); if (S.wbPick) setWbPick(false); }
    S.negPick = on;
    if (negUI.pick) negUI.pick.classList.toggle('on', on);
    $('#stage').classList.toggle('picking', on || !!S.wbPick);
    if (on) toast('Klicke auf einen unbelichteten Filmrand (zwischen den Bildern). Esc = abbrechen', 3500);
  }
  async function pickNegBase(e) {
    const c = canvas(), r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const [u, v] = screen2src((e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr);
    setNegPick(false);
    if (u < 0 || v < 0 || u > 1 || v > 1) { toast('Bitte innerhalb des Bildes klicken.'); return; }
    try {
      const res = await api.negPickBase(S.path, S.s.lens, u, v, negRect(), negOf().type);
      setNeg(Object.assign(res, { on: true }), 'Filmrand gewählt');
    } catch (err) { toast('Negativ: ' + err.message, 4000); }
  }

  // ---------------------------------------------------------- Perspektive
  const perspUI = {};
  const pp = () => (S.s && S.s.lens && S.s.lens.persp) || { v: 0, h: 0, aspect: 0, scale: 100, guides: [] };
  let pdrag = null, phover = null;
  function buildPerspPanel(body) {
    const hook = (range, row) => {
      const done = () => finishPersp();
      range.addEventListener('change', done);
      row.querySelector('input.num').addEventListener('change', done);
      range.addEventListener('dblclick', done);
      row.querySelector('label').addEventListener('dblclick', done);
    };
    const item = (k, label, min, max, def) => buildItem({ key: 'p.' + k, k, label, min, max, local: true, after: hook,
      def: () => def, get: () => (pp()[k] == null ? def : pp()[k]),
      put: (v) => { if (!S.img) return; setPP({ [k]: v }); livePersp(); } });
    perspUI.btn = el('button', { class: 'mini-tool', title: 'Hilfslinien entlang von Kanten ziehen, die senkrecht oder waagerecht sein sollen', onclick: () => setPerspMode(!S.perspMode) }, '📐 Hilfslinien zeichnen');
    perspUI.info = el('p', { class: 'note persp-info' });
    body.append(
      el('div', { class: 'grp' }, 'Manuell'),
      item('v', 'Vertikal', -100, 100, 0), item('h', 'Horizontal', -100, 100, 0),
      item('aspect', 'Seitenverhältnis', -100, 100, 0), item('scale', 'Skalieren', 50, 150, 100),
      el('div', { class: 'grp' }, 'Geführt'),
      el('div', { class: 'crop-tools' }, perspUI.btn,
        el('button', { title: 'Zuletzt gezeichnete Hilfslinie entfernen (Entf)', onclick: () => removeGuide() }, 'Linie entfernen')),
      perspUI.info,
      el('div', { class: 'crop-tools' }, el('button', { title: 'Perspektive und Hilfslinien zurücksetzen', onclick: resetPersp }, 'Perspektive zurücksetzen')));
    syncPerspPanel();
  }
  function syncPerspPanel() {
    if (!perspUI.info) return;
    const n = pp().guides.length;
    perspUI.btn.classList.toggle('on', !!S.perspMode);
    perspUI.info.textContent = S.perspMode
      ? 'Ziehe bis zu 4 Linien an Kanten, die gerade stehen sollen (z. B. Hauswand, Türrahmen, Horizont). Fast senkrechte Linien werden senkrecht, fast waagerechte waagerecht. Endpunkte lassen sich verschieben. Enter = fertig.'
      : n ? n + (n === 1 ? ' Hilfslinie' : ' Hilfslinien') + ' gesetzt.' : 'Zwei senkrechte Linien richten stürzende Linien auf, zwei waagerechte die Seitenansicht.';
  }
  function setPP(o) {
    S.s.lens = Object.assign({}, S.s.lens, { persp: Object.assign({}, pp(), o, { rot: S.s.geom.rot, flip: !!S.s.geom.flip }) });
  }
  function finishPersp(label) {
    if (!S.img) return;
    const q = pp();
    commit(label || ('Perspektive ' + [q.v ? 'V ' + nf(q.v, 0) : '', q.h ? 'H ' + nf(q.h, 0) : '', q.aspect ? 'Verh. ' + nf(q.aspect, 0) : '', q.scale !== 100 ? nf(q.scale, 0) + ' %' : ''].filter(Boolean).join(', ')).trim());
    reloadForLens();
  }
  function resetPersp() {
    if (!S.img) return;
    S.s.lens = Object.assign({}, S.s.lens, { persp: { v: 0, h: 0, aspect: 0, scale: 100, rot: 0, flip: false, guides: [] } });
    syncPanels(); syncPerspPanel(); finishPersp('Perspektive zurückgesetzt');
  }
  // Live-Vorschau beim Ziehen: das angezeigte Bild in kleiner Auflösung neu verzerren
  function curH() { return S.img ? P.perspMatrix(S.img.w, S.img.h, S.imgPersp) : null; }
  function livePersp() {
    if (!S.img || !S.procCanvas) return;
    const w = S.img.w, h = S.img.h;
    if (!S.perspBase) {
      const k = Math.min(1, 1000 / Math.max(w, h)), lw = Math.max(1, Math.round(w * k)), lh = Math.max(1, Math.round(h * k));
      const c = document.createElement('canvas'); c.width = lw; c.height = lh;
      const x = c.getContext('2d'); x.drawImage(S.showDraft ? S.draftCanvas : S.procCanvas, 0, 0, lw, lh);
      const out = document.createElement('canvas'); out.width = lw; out.height = lh;
      S.perspBase = { src: x.getImageData(0, 0, lw, lh), lw, lh, k, out, img: out.getContext('2d').createImageData(lw, lh) };
    }
    const B = S.perspBase, Hn = P.perspMatrix(w, h, pp()), Ho = curH();
    const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    // neuer Ausgabepunkt → unkorrigiert → alter Ausgabepunkt (= angezeigtes Bild)
    const T = mul3(Ho || I, Hn ? P.m3inv(Hn) : I);
    const sd = B.src.data, od = B.img.data, lw = B.lw, lh = B.lh, k = B.k, cx = w / 2, cy = h / 2, q = [0, 0];
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
      P.m3apply(T, (x + 0.5) / k - cx, (y + 0.5) / k - cy, q);
      const sx = Math.floor((q[0] + cx) * k), sy = Math.floor((q[1] + cy) * k), j = (y * lw + x) * 4;
      if (sx < 0 || sy < 0 || sx >= lw || sy >= lh) { od[j] = od[j + 1] = od[j + 2] = 0; od[j + 3] = 255; continue; }
      const i = (sy * lw + sx) * 4; od[j] = sd[i]; od[j + 1] = sd[i + 1]; od[j + 2] = sd[i + 2]; od[j + 3] = 255;
    }
    B.out.getContext('2d').putImageData(B.img, 0, 0);
    S.perspLive = B.out;
    drawView();
  }
  function mul3(a, b) {
    const o = new Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    return o;
  }
  function setPerspMode(on) {
    if (!S.img) on = false;
    if (on) { if (S.cropMode) setCropMode(false); if (S.maskMode) setMaskMode(false); if (S.spotMode) setSpotMode(false); if (S.wbPick) setWbPick(false); if (S.zoom) exitZoom(); }
    S.perspMode = on; pdrag = null; phover = null;
    if (on) { const pn = $('#pn-persp'); if (pn) pn.classList.add('open'); }
    $('#stage').classList.toggle('picking', on);
    $('#stage').classList.toggle('zoomable', !on && !S.cropMode && !S.maskMode);
    syncPerspPanel(); drawView();
  }
  // Hilfslinien liegen normiert im unkorrigierten Bild; Umrechnung über die Perspektive des angezeigten Bildes
  function guideToScreen(p) {
    const w = S.img.w, h = S.img.h, H = curH(), q = [(p[0] - 0.5) * w, (p[1] - 0.5) * h];
    if (H) P.m3apply(H, q[0], q[1], q);
    return src2screen(q[0] / w + 0.5, q[1] / h + 0.5);
  }
  function screenToGuide(sx, sy) {
    const w = S.img.w, h = S.img.h, H = curH();
    const [u, v] = screen2src(sx, sy), q = [(u - 0.5) * w, (v - 0.5) * h];
    if (H) P.m3apply(P.m3inv(H), q[0], q[1], q);
    return [q[0] / w + 0.5, q[1] / h + 0.5];
  }
  function drawPerspOverlay(ctx) {
    const v = S.vt; if (!v) return;
    const d = v.dpr, c = S.cropMode ? { x: 0, y: 0, w: 1, h: 1 } : S.s.geom.crop;
    const [x0, y0] = f2s(c.x * v.W, c.y * v.H), [x1, y1] = f2s((c.x + c.w) * v.W, (c.y + c.h) * v.H);
    ctx.save();
    // Raster
    ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 1;
    const n = 8;
    ctx.beginPath();
    for (let i = 1; i < n; i++) { const x = x0 + (x1 - x0) * i / n, y = y0 + (y1 - y0) * i / n; ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
    ctx.stroke();
    if (S.perspMode) {
      const gs = pp().guides.slice();
      if (pdrag && pdrag.isNew) gs.push(pdrag.g);
      gs.forEach((g, i) => {
        const a = guideToScreen(g.a), b = guideToScreen(g.b);
        const vert = Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]);
        const col = vert ? '#e9a640' : '#58b4ff';
        ctx.lineWidth = 2 * d; ctx.strokeStyle = col;
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        for (const [p, end] of [[a, 'a'], [b, 'b']]) {
          const hov = phover && phover.i === i && phover.end === end;
          ctx.beginPath(); ctx.arc(p[0], p[1], (hov ? 7 : 5) * d, 0, Math.PI * 2);
          ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = 2 * d; ctx.stroke();
        }
      });
    }
    ctx.restore();
  }
  function hitGuide(sx, sy) {
    const gs = pp().guides, r = 9 * (S.vt ? S.vt.dpr : 1);
    for (let i = gs.length - 1; i >= 0; i--) for (const end of ['a', 'b']) {
      const p = guideToScreen(gs[i][end]);
      if (Math.hypot(p[0] - sx, p[1] - sy) <= r) return { i, end };
    }
    return null;
  }
  function perspMouse(e, type) {
    if (!S.vt) return;
    const c = canvas(), r = c.getBoundingClientRect(), dpr = S.vt.dpr;
    const sx = (e.clientX - r.left) * dpr, sy = (e.clientY - r.top) * dpr;
    if (type === 'down') {
      const hit = hitGuide(sx, sy);
      if (hit) { const g = clone(pp().guides[hit.i]); pdrag = { i: hit.i, end: hit.end, g, isNew: false, sx, sy }; return; }
      if (pp().guides.length >= 4) { toast('Höchstens 4 Hilfslinien. Mit Entf die letzte entfernen.', 2500); return; }
      const p = screenToGuide(sx, sy);
      pdrag = { isNew: true, end: 'b', g: { t: 'v', a: p, b: p.slice() }, sx, sy };
      drawView(); return;
    }
    if (type === 'move') {
      if (!pdrag) { const h = hitGuide(sx, sy); if (JSON.stringify(h) !== JSON.stringify(phover)) { phover = h; c.style.cursor = h ? 'move' : ''; drawView(); } return; }
      pdrag.g[pdrag.end] = screenToGuide(sx, sy);
      if (!pdrag.isNew) { const gs = pp().guides.slice(); gs[pdrag.i] = pdrag.g; S.s.lens.persp = Object.assign({}, pp(), { guides: gs }); }
      drawView(); return;
    }
    if (type === 'up') {
      if (!pdrag) return;
      const D = pdrag; pdrag = null;
      const a = guideToScreen(D.g.a), b = guideToScreen(D.g.b);
      const tiny = Math.hypot(b[0] - a[0], b[1] - a[1]) < 20 * dpr;
      if (D.isNew && tiny) { drawView(); return; }
      if (!D.isNew && Math.hypot(sx - D.sx, sy - D.sy) < 2) { drawView(); return; } // nur angeklickt
      const gs = pp().guides.slice();
      if (D.isNew) gs.push(D.g); else if (tiny) gs.splice(D.i, 1); else gs[D.i] = D.g;
      applyGuides(gs);
    }
  }
  function removeGuide() {
    if (!S.img) return;
    const gs = pp().guides.slice(); if (!gs.length) return;
    gs.pop(); applyGuides(gs, 'Hilfslinie entfernt');
  }
  // Richtung jeder Linie (im Rahmen, wie gezeichnet) bestimmen und Kippung + Winkel berechnen
  function applyGuides(gs, label) {
    const w = S.img.w, h = S.img.h;
    for (const g of gs) {
      const a = guideToScreen(g.a), b = guideToScreen(g.b);
      g.t = Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]) ? 'v' : 'h';
    }
    const base = Object.assign({}, pp(), { rot: S.s.geom.rot, flip: !!S.s.geom.flip, guides: gs });
    let res = { v: base.v, h: base.h, angle: S.s.geom.angle };
    if (gs.length) res = P.solvePerspective(w, h, base, gs);
    S.s.lens = Object.assign({}, S.s.lens, { persp: Object.assign(base, { v: res.v, h: res.h }) });
    if (gs.length) S.s.geom.angle = res.angle;
    syncPanels(); syncPerspPanel();
    livePersp();
    if (gs.length && res.ok === false) toast('Die Linien passen nicht ganz zusammen – Ergebnis ist ein Kompromiss.', 3000);
    finishPersp(label || 'Perspektive geführt (' + gs.length + (gs.length === 1 ? ' Linie)' : ' Linien)'));
  }

  // ---------------------------------------------------------- Masken
  const MASK_LABELS = { brush: 'Pinsel', linear: 'Verlauf', radial: 'Radial', bitmap: 'KI' };
  const maskUI = {};
  const selMask = () => (S.s && S.selMask ? S.s.masks.find((m) => m.id === S.selMask) : null);
  function buildMaskPanel(body) {
    const add = (type, label, title) => el('button', { title, onclick: () => addMask(type) }, label);
    maskUI.list = el('div', { class: 'list masks layers' });
    maskUI.edit = el('div', { class: 'mask-edit hidden' });
    layerUI.edit = el('div', { class: 'layer-edit hidden' });
    body.append(
      el('div', { class: 'grp' }, 'Neue Einstellungsebene'),
      el('div', { class: 'seg mask-new' },
        add('brush', '🖌 Pinsel', 'Bereich mit dem Pinsel malen (B)'),
        add('linear', '▤ Verlauf', 'Linearer Verlauf, z. B. für den Himmel'),
        add('radial', '◯ Radial', 'Kreis/Oval, z. B. um ein Gesicht'),
        add('subject', '✦ Motiv', 'Hauptmotiv per KI auswählen (lokal)'),
        add('sky', '✦ Himmel', 'Himmel automatisch auswählen (lokal)')),
      el('div', { class: 'grp' }, 'Neue Text- oder Bildebene'),
      el('div', { class: 'seg mask-new' },
        el('button', { title: 'Text oder Wasserzeichen über das Foto legen', onclick: () => addLayer('text') }, 'T Text'),
        el('button', { title: 'Ein Bild oder PNG (z. B. Logo) über das Foto legen', onclick: () => addLayer('image') }, '▣ Bild …')),
      maskUI.list, maskUI.edit, layerUI.edit);
    buildLayerEdit();
    // Bearbeitungsbereich
    const inv = el('input', { type: 'checkbox' });
    inv.onchange = () => { const m = selMask(); if (!m) return; m.invert = inv.checked; commit('Maske umgekehrt'); updateOverlay(); scheduleRender(); };
    const ov = el('input', { type: 'checkbox' });
    ov.onchange = () => { S.showOverlay = ov.checked; drawView(); };
    maskUI.inv = inv; maskUI.ov = ov;
    maskUI.brushBox = el('div', null,
      el('div', { class: 'grp' }, 'Pinsel'),
      el('div', { class: 'seg' },
        maskUI.paint = el('button', { class: 'on', onclick: () => setErase(false) }, 'Malen'),
        maskUI.erase = el('button', { onclick: () => setErase(true) }, 'Radieren (Alt)')),
      buildItem({ key: 'b.size', label: 'Größe', min: 0.5, max: 30, step: 0.5, dec: 1, get: () => S.brush.size * 100, put: (v) => { S.brush.size = v / 100; }, def: () => 6, local: true }),
      buildItem({ key: 'b.feather', label: 'Weiche', min: 0, max: 100, get: () => S.brush.feather * 100, put: (v) => { S.brush.feather = v / 100; }, def: () => 50, local: true }),
      buildItem({ key: 'b.flow', label: 'Deckkraft', min: 5, max: 100, get: () => S.brush.flow * 100, put: (v) => { S.brush.flow = v / 100; }, def: () => 100, local: true }),
      buildItem({ key: 'b.round', label: 'Rundheit', min: 10, max: 100, get: () => S.brush.round * 100, put: (v) => { S.brush.round = v / 100; }, def: () => 100, local: true }),
      buildItem({ key: 'b.angle', label: 'Winkel', min: -90, max: 90, get: () => S.brush.angle, put: (v) => { S.brush.angle = v; }, def: () => 0, local: true }));
    maskUI.radialBox = el('div', null,
      buildItem({ key: 'm.feather', label: 'Weiche Kante', min: 0, max: 100, get: () => { const m = selMask(); return m ? Math.round((m.feather == null ? 0.5 : m.feather) * 100) : 50; }, put: (v) => { const m = selMask(); if (m) { m.feather = v / 100; updateOverlay(); } }, def: () => 50 }));
    const adjItems = [
      ['exposure', 'Belichtung', -4, 4, 0.05, 2], ['contrast', 'Kontrast', -100, 100], ['highlights', 'Lichter', -100, 100], ['shadows', 'Tiefen', -100, 100],
      ['temp', 'Temperatur', -100, 100, 1, 0, 'temp'], ['tint', 'Tönung', -100, 100, 1, 0, 'tint'], ['clarity', 'Klarheit', -100, 100], ['saturation', 'Sättigung', -100, 100, 1, 0, 'sat']
    ].map(([k, label, min, max, step, dec, cls]) => buildItem({
      key: 'm.' + k, k, label, min, max, step, dec, cls,
      get: () => { const m = selMask(); return m ? (m.adj[k] || 0) : 0; },
      put: (v) => { const m = selMask(); if (m) m.adj[k] = v; },
      def: () => 0, enabled: () => !!selMask()
    }));
    const opItem = buildItem({ key: 'm.opacity', label: 'Deckkraft der Ebene', min: 0, max: 100,
      get: () => { const m = selMask(); return m ? (m.opacity == null ? 100 : m.opacity) : 100; },
      put: (v) => { const m = selMask(); if (m) m.opacity = v; }, def: () => 100, enabled: () => !!selMask() });
    maskUI.edit.append(
      el('div', { class: 'row gap', style: 'margin:6px 0 2px' }, el('label', { class: 'check', style: 'margin:0' }, inv, 'Umkehren'), el('span', { class: 'spacer' }), el('label', { class: 'check', style: 'margin:0' }, ov, 'Maske zeigen (O)')),
      maskUI.brushBox, maskUI.radialBox,
      el('div', { class: 'grp' }, 'Anpassungen in dieser Ebene'), ...adjItems, opItem,
      layerOrderRow(() => moveMask(-1), () => moveMask(1), (ev) => { const m = selMask(); if (m) Menu.show(ev, maskMenu(m)); }),
      el('p', { class: 'note', id: 'maskHint', style: 'font-size:11.5px;color:#777;margin:8px 0 0;line-height:1.45' }));
  }
  // Reihenfolge-Knöpfe (nach oben = weiter vorne in der Liste)
  function layerOrderRow(up, down, more) {
    return el('div', { class: 'row-btns layer-order' },
      el('button', { title: 'Ebene eine Stufe nach oben', onclick: up }, '▲ Nach oben'),
      el('button', { title: 'Ebene eine Stufe nach unten', onclick: down }, '▼ Nach unten'),
      more ? el('button', { title: 'Weitere Befehle', onclick: (ev) => more(ev) }, '⋯') : null);
  }
  function moveMask(dir) {
    const i = S.s.masks.findIndex((m) => m.id === S.selMask);
    if (i < 0) return;
    const j = i - dir; // Liste zeigt die oberste (letzte) Ebene zuerst
    if (j < 0 || j >= S.s.masks.length) return;
    const a = S.s.masks.slice(); [a[i], a[j]] = [a[j], a[i]]; S.s.masks = a;
    commit('Ebene verschoben'); renderMaskPanel(); scheduleRender();
  }
  const TYPE_ICON = { brush: '🖌', linear: '▤', radial: '◯', bitmap: '✦', text: 'T', image: '▣' };
  function renderMaskPanel() {
    if (!maskUI.list) return;
    const list = maskUI.list; list.innerHTML = '';
    const masks = (S.s && S.s.masks) || [], layers = (S.s && S.s.layers) || [];
    const row = (o, kind, sub) => {
      const active = kind === 'layer' ? o.id === S.selLayer : o.id === S.selMask;
      const toggle = (e) => {
        e.stopPropagation(); o.hidden = !o.hidden;
        commit(o.hidden ? 'Ebene ausgeblendet' : 'Ebene eingeblendet'); renderMaskPanel();
        if (kind === 'layer') drawView(); else scheduleRender();
      };
      return el('div', { class: 'item lyr' + (active ? ' active' : '') + (o.hidden ? ' off' : ''), dataset: kind === 'layer' ? { layer: o.id } : { mask: o.id },
        onclick: () => (kind === 'layer' ? selectLayer(o.id) : selectMask(o.id)),
        ondblclick: () => renameItem(o, kind) },
        el('span', { class: 'eye', title: o.hidden ? 'Einblenden' : 'Ausblenden', onclick: toggle }, o.hidden ? '◌' : '●'),
        el('span', { class: 'lthumb t-' + (o.type || '') }, TYPE_ICON[o.type] || '•'),
        el('span', { class: 'lname' }, el('span', { class: 'mname' }, o.name || ''), el('span', { class: 'lsub' }, sub)),
        el('span', { class: 'x', title: 'Ebene löschen', onclick: (e) => { e.stopPropagation(); kind === 'layer' ? deleteLayer(o.id) : deleteMask(o.id); } }, '✕'));
    };
    const blendName = (b) => (P.BLEND_MODES.find((x) => x[0] === b) || P.BLEND_MODES[0])[1];
    // oberste Ebene zuerst
    for (const l of layers.slice().reverse()) {
      const sub = (l.type === 'text' ? 'Text' : 'Bild') + ' · ' + blendName(l.blend) + ' · ' + Math.round(l.opacity == null ? 100 : l.opacity) + ' %';
      list.append(row(l, 'layer', sub));
    }
    for (const m of masks.slice().reverse()) {
      const op = m.opacity == null ? 100 : m.opacity;
      list.append(row(m, 'mask', 'Einstellung · ' + (MASK_LABELS[m.type] || 'Maske') + (m.invert ? ' (umgekehrt)' : '') + (op !== 100 ? ' · ' + Math.round(op) + ' %' : '')));
    }
    list.append(el('div', { class: 'item lyr base' + (!S.selMask && !S.selLayer ? ' active' : ''), onclick: () => { S.selMask = null; S.selLayer = null; setMaskMode(false); renderMaskPanel(); drawView(); } },
      el('span', { class: 'eye', style: 'visibility:hidden' }, '●'),
      el('span', { class: 'lthumb t-base' }, '▦'),
      el('span', { class: 'lname' }, el('span', { class: 'mname' }, 'Hintergrund'), el('span', { class: 'lsub' }, 'Grundentwicklung (Regler unten)'))));
    const m = selMask();
    maskUI.edit.classList.toggle('hidden', !m);
    if (m) {
      maskUI.inv.checked = !!m.invert; maskUI.ov.checked = S.showOverlay;
      maskUI.brushBox.classList.toggle('hidden', m.type !== 'brush');
      maskUI.radialBox.classList.toggle('hidden', m.type !== 'radial');
      const hints = {
        brush: 'Im Bild malen. Alt gedrückt = radieren, [ und ] ändern die Größe.',
        linear: 'Im Bild ziehen: Start = volle Wirkung, Ende = keine Wirkung. Punkte und Mittellinie lassen sich verschieben.',
        radial: 'Im Bild ziehen, um das Oval aufzuziehen. Mitte verschieben, Griffe ändern die Größe.',
        bitmap: 'Von der KI erstellt. Rahmen im Bild an Ecken/Kanten anpassen oder verschieben – danach wird neu erkannt. Mit „Umkehren“ wirkt die Ebene auf alles andere; mit einer Pinsel-Ebene lässt sich nachbessern.'
      };
      $('#maskHint').textContent = hints[m.type] || '';
    }
    syncLayerEdit();
    syncPanels();
  }
  function renameItem(o, kind) {
    const inp = el('input', { type: 'text', value: o.name || '' });
    const ok = (close) => { const v = inp.value.trim(); if (!v) return; o.name = v; close(); commit('Ebene umbenannt'); renderMaskPanel(); };
    modal('Ebene umbenennen', el('label', { class: 'field' }, 'Name', inp), [{ label: 'Abbrechen' }, { label: 'OK', primary: true, onclick: ok }], { enter: ok });
    setTimeout(() => inp.select(), 30);
  }

  // ---------------------------------------------------------- Text- und Bildebenen (ab 2.0)
  const layerUI = {};
  let layerDrag = null, layerHover = null;
  const selLayer = () => (S.s && S.selLayer ? S.s.layers.find((l) => l.id === S.selLayer) : null);
  // Schriften einmal laden (liegen im Programm, kein Internet nötig)
  const fontsReady = (() => {
    const list = [];
    for (const f of P.FONTS) {
      list.push(new FontFace(f.family, 'url(fonts/' + f.file + ')', { weight: '400' }));
      if (f.bold) list.push(new FontFace(f.family, 'url(fonts/' + f.bold + ')', { weight: '700' }));
    }
    return Promise.all(list.map((ff) => ff.load().then((x) => { document.fonts.add(x); }).catch(() => {}))).then(() => { if (S.img) drawView(); });
  })();
  const layerImgs = new Map(); // Pfad → { img, w, h, missing }
  function layerImg(path) {
    if (!path) return null;
    let e = layerImgs.get(path);
    if (!e) {
      e = { img: null, loading: true };
      layerImgs.set(path, e);
      api.layerImage(path, 1600).then((r) => {
        if (!r) { e.missing = true; e.loading = false; drawView(); renderMaskPanel(); return; }
        const im = new Image();
        im.onload = () => { e.img = im; e.w = r.w; e.h = r.h; e.loading = false; drawView(); };
        im.src = r.url;
      }).catch(() => { e.missing = true; e.loading = false; });
    }
    return e;
  }
  const fontCss = (l, px) => (l.bold && P.fontById(l.font).bold ? '700 ' : '400 ') + px + 'px "' + P.fontById(l.font).family + '"';
  // Rahmen einer Ebene im Ausgabebild (Pixel des Rahmens): { x, y, w, h } (Mitte x/y)
  function layerBox(ctx, l, OW, OH) {
    if (l.type === 'text') {
      const px = P.textPx(l, OH);
      ctx.font = fontCss(l, px);
      const m = ctx.measureText(String(l.text || ''));
      const w = (m.actualBoundingBoxLeft || 0) + (m.actualBoundingBoxRight || m.width);
      const h = (m.actualBoundingBoxAscent || px * 0.7) + (m.actualBoundingBoxDescent || 0);
      return { w: Math.max(1, w), h: Math.max(1, h), m, px };
    }
    const e = layerImg(l.path), w = P.imagePx(l, OW);
    const h = e && e.img ? w * e.h / e.w : w * 0.6;
    return { w, h };
  }
  // Zeichnet alle Text-/Bildebenen im Rahmen-Koordinatensystem (wie der Export)
  function drawLayers(ctx, W, H, cr) {
    const layers = (S.s && S.s.layers) || [];
    if (!layers.length) return;
    const ox = cr.x * W, oy = cr.y * H, OW = cr.w * W, OH = cr.h * H;
    for (const l of layers) {
      if (!P.layerVisible(l)) continue;
      const mode = (P.BLEND_MODES.find((b) => b[0] === l.blend) || P.BLEND_MODES[0])[2];
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(100, l.opacity)) / 100;
      ctx.globalCompositeOperation = mode;
      const cx = ox + l.x * OW, cy = oy + l.y * OH;
      if (l.type === 'text') {
        const b = layerBox(ctx, l, OW, OH);
        ctx.fillStyle = /^#[0-9a-f]{6}$/i.test(l.color || '') ? l.color : '#ffffff';
        ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
        const asc = b.m.actualBoundingBoxAscent || b.px * 0.7, desc = b.m.actualBoundingBoxDescent || 0;
        ctx.fillText(String(l.text), cx - b.w / 2 + (b.m.actualBoundingBoxLeft || 0), cy + (asc - desc) / 2);
      } else {
        const e = layerImg(l.path);
        if (e && e.img) { const w = P.imagePx(l, OW), h = w * e.h / e.w; ctx.drawImage(e.img, cx - w / 2, cy - h / 2, w, h); }
      }
      ctx.restore();
    }
  }
  // Auswahlrahmen der gewählten Ebene (Bildschirm-Koordinaten)
  function layerScreenRect(l) {
    const v = S.vt; if (!v || !l) return null;
    const g = S.s.geom, cr = g.crop, W = v.W, H = v.H;
    const OW = cr.w * W, OH = cr.h * H;
    const ctx = canvas().getContext('2d');
    ctx.save(); const b = layerBox(ctx, l, OW, OH); ctx.restore();
    const [x0, y0] = f2s(cr.x * W + l.x * OW - b.w / 2, cr.y * H + l.y * OH - b.h / 2);
    const [x1, y1] = f2s(cr.x * W + l.x * OW + b.w / 2, cr.y * H + l.y * OH + b.h / 2);
    return { x0, y0, x1, y1 };
  }
  function drawLayerGizmo(ctx) {
    const l = selLayer(); if (!l || l.hidden) return;
    const r = layerScreenRect(l); if (!r) return;
    const d = S.vt.dpr, pad = 4 * d;
    ctx.save();
    ctx.setLineDash([5 * d, 4 * d]); ctx.lineWidth = 1.2 * d; ctx.strokeStyle = '#e9a640';
    ctx.strokeRect(r.x0 - pad, r.y0 - pad, r.x1 - r.x0 + 2 * pad, r.y1 - r.y0 + 2 * pad);
    ctx.setLineDash([]);
    const hs = 7 * d;
    for (const [hx, hy] of [[r.x0 - pad, r.y0 - pad], [r.x1 + pad, r.y0 - pad], [r.x0 - pad, r.y1 + pad], [r.x1 + pad, r.y1 + pad]]) {
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#e9a640'; ctx.lineWidth = 1.5 * d;
      ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs); ctx.strokeRect(hx - hs / 2, hy - hs / 2, hs, hs);
    }
    ctx.restore();
  }
  // Ziehen = verschieben, Ecken = Größe ändern
  function layerMouse(e, type) {
    const l = selLayer(); if (!l || !S.vt) return false;
    const c = canvas(), rc = c.getBoundingClientRect(), d = S.vt.dpr;
    const sx = (e.clientX - rc.left) * d, sy = (e.clientY - rc.top) * d;
    const r = layerScreenRect(l); if (!r) return false;
    const pad = 4 * d, tol = 9 * d;
    const corner = [[r.x0 - pad, r.y0 - pad], [r.x1 + pad, r.y0 - pad], [r.x0 - pad, r.y1 + pad], [r.x1 + pad, r.y1 + pad]]
      .findIndex(([hx, hy]) => Math.abs(sx - hx) <= tol && Math.abs(sy - hy) <= tol);
    const inside = sx >= r.x0 - pad && sx <= r.x1 + pad && sy >= r.y0 - pad && sy <= r.y1 + pad;
    if (type === 'hover') {
      const cur = corner >= 0 ? (corner === 0 || corner === 3 ? 'nwse-resize' : 'nesw-resize') : inside ? 'move' : '';
      if (layerHover !== cur) { layerHover = cur; c.style.cursor = cur; }
      return false;
    }
    if (type === 'down') {
      if (l.hidden || (corner < 0 && !inside)) return false;
      const cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2;
      layerDrag = { sx, sy, x: l.x, y: l.y, size: l.size, scale: l.scale, corner, cx, cy, d0: Math.hypot(sx - cx, sy - cy) || 1, moved: false };
      return true;
    }
    if (!layerDrag) return false;
    const D = layerDrag;
    if (type === 'move') {
      const v = S.vt, cr = S.s.geom.crop;
      if (D.corner >= 0) {
        const f = Math.max(0.05, Math.hypot(sx - D.cx, sy - D.cy) / D.d0);
        if (l.type === 'text') l.size = Math.max(0.5, Math.min(40, Math.round(D.size * f * 10) / 10));
        else l.scale = Math.max(1, Math.min(150, Math.round(D.scale * f * 10) / 10));
      } else {
        l.x = Math.round((D.x + (sx - D.sx) / v.scale / (cr.w * v.W)) * 10000) / 10000;
        l.y = Math.round((D.y + (sy - D.sy) / v.scale / (cr.h * v.H)) * 10000) / 10000;
      }
      D.moved = true; drawView(); syncLayerEdit(true);
      return true;
    }
    if (type === 'up') {
      layerDrag = null;
      if (D.moved) { commit(D.corner >= 0 ? 'Ebene skaliert' : 'Ebene verschoben'); renderMaskPanel(); }
      return true;
    }
    return false;
  }
  function selectLayer(id) {
    S.selLayer = id; S.selMask = null;
    if (S.maskMode) setMaskMode(false);
    const pm = $('#pn-masks'); if (pm) pm.classList.add('open');
    renderMaskPanel(); drawView();
  }
  async function addLayer(type) {
    if (!S.img) return;
    const l = Object.assign(P.layerDefaults(type), { id: newId() });
    if (type === 'text') {
      l.name = 'Text ' + (S.s.layers.filter((x) => x.type === 'text').length + 1);
      const st = L.settings || {};
      l.text = st.copyright ? (/^©/.test(st.copyright) ? st.copyright : '© ' + st.copyright) : st.artist ? '© ' + st.artist : '© Name';
    } else {
      const f = await api.pickImage('Bild für die Ebene wählen');
      if (!f) return;
      l.path = f; l.name = String(f).split(/[\\/]/).pop();
    }
    S.s.layers = [...S.s.layers, l];
    S.selLayer = l.id; S.selMask = null;
    if (S.maskMode) setMaskMode(false);
    // unten rechts mit etwas Abstand platzieren, sobald die Größe bekannt ist
    const place = () => { anchorLayer(l, 8); drawView(); renderMaskPanel(); };
    if (type === 'text') fontsReady.then(() => { place(); commit('Textebene hinzugefügt'); });
    else { const e = layerImg(l.path); const t0 = Date.now(); const wait = () => (e.img || e.missing || Date.now() - t0 > 4000 ? (place(), commit('Bildebene hinzugefügt')) : setTimeout(wait, 80)); wait(); }
    const pm = $('#pn-masks'); if (pm) pm.classList.add('open');
    renderMaskPanel(); drawView();
  }
  // An einer der 9 Positionen ausrichten (pos 0…8, Abstand 3 % des Bildes)
  function anchorLayer(l, pos) {
    const v = S.vt; if (!v) return;
    const cr = S.s.geom.crop, OW = cr.w * v.W, OH = cr.h * v.H;
    const ctx = canvas().getContext('2d');
    ctx.save(); const b = layerBox(ctx, l, OW, OH); ctx.restore();
    const m = 0.03 * Math.min(OW, OH), col = pos % 3, row = (pos / 3) | 0;
    const px = col === 0 ? m + b.w / 2 : col === 1 ? OW / 2 : OW - m - b.w / 2;
    const py = row === 0 ? m + b.h / 2 : row === 1 ? OH / 2 : OH - m - b.h / 2;
    l.x = Math.round(px / OW * 10000) / 10000; l.y = Math.round(py / OH * 10000) / 10000;
  }
  function deleteLayer(id) {
    S.s.layers = S.s.layers.filter((l) => l.id !== id);
    if (S.selLayer === id) S.selLayer = null;
    commit('Ebene gelöscht'); renderMaskPanel(); drawView();
  }
  function moveLayer(dir) {
    const i = S.s.layers.findIndex((l) => l.id === S.selLayer);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= S.s.layers.length) return;
    const a = S.s.layers.slice(); [a[i], a[j]] = [a[j], a[i]]; S.s.layers = a;
    commit('Ebene verschoben'); renderMaskPanel(); drawView();
  }
  function buildLayerEdit() {
    const E = layerUI.edit;
    const upd = (label) => { commit(label); renderMaskPanel(); drawView(); };
    // Text
    layerUI.text = el('textarea', { rows: 2, class: 'layer-text', placeholder: 'Text eingeben' });
    layerUI.text.oninput = () => { const l = selLayer(); if (l) { l.text = layerUI.text.value; drawView(); } };
    layerUI.text.onchange = () => { if (selLayer()) upd('Text geändert'); };
    layerUI.font = el('select', null, ...P.FONTS.map((f) => el('option', { value: f.id }, f.label)));
    layerUI.font.onchange = () => { const l = selLayer(); if (l) { l.font = layerUI.font.value; upd('Schrift: ' + P.fontById(l.font).label); } };
    layerUI.bold = el('input', { type: 'checkbox' });
    layerUI.bold.onchange = () => { const l = selLayer(); if (l) { l.bold = layerUI.bold.checked; upd(l.bold ? 'Fett an' : 'Fett aus'); } };
    layerUI.color = el('input', { type: 'color', value: '#ffffff', class: 'layer-color' });
    layerUI.color.oninput = () => { const l = selLayer(); if (l) { l.color = layerUI.color.value; drawView(); } };
    layerUI.color.onchange = () => { if (selLayer()) upd('Textfarbe'); };
    const sizeItem = buildItem({ key: 'l.size', label: 'Größe', min: 0.5, max: 40, step: 0.1, dec: 1, geom: true,
      get: () => { const l = selLayer(); return l && l.type === 'text' ? l.size : 4; }, put: (v) => { const l = selLayer(); if (l && l.type === 'text') l.size = v; }, def: () => 4, enabled: () => !!selLayer() });
    layerUI.textBox = el('div', null,
      el('div', { class: 'grp' }, 'Text'), layerUI.text,
      el('div', { class: 'row gap', style: 'margin:6px 0' }, layerUI.font, el('label', { class: 'check', style: 'margin:0' }, layerUI.bold, 'Fett'), layerUI.color),
      sizeItem);
    // Bild
    layerUI.file = el('div', { class: 'note layer-file' });
    const scaleItem = buildItem({ key: 'l.scale', label: 'Breite', min: 1, max: 150, step: 0.5, dec: 1, geom: true,
      get: () => { const l = selLayer(); return l && l.type === 'image' ? l.scale : 20; }, put: (v) => { const l = selLayer(); if (l && l.type === 'image') l.scale = v; }, def: () => 20, enabled: () => !!selLayer() });
    layerUI.imageBox = el('div', null,
      el('div', { class: 'grp' }, 'Bild'), layerUI.file,
      el('div', { class: 'row-btns' }, el('button', { onclick: async () => {
        const l = selLayer(); if (!l) return;
        const f = await api.pickImage('Anderes Bild wählen'); if (!f) return;
        l.path = f; l.name = String(f).split(/[\\/]/).pop(); layerImg(f); upd('Bild ersetzt');
      } }, 'Anderes Bild …')),
      scaleItem);
    // Position
    const anchors = el('div', { class: 'anchor-grid', role: 'group', 'aria-label': 'Position' });
    for (let i = 0; i < 9; i++) anchors.append(el('button', { title: ['oben links', 'oben Mitte', 'oben rechts', 'Mitte links', 'Mitte', 'Mitte rechts', 'unten links', 'unten Mitte', 'unten rechts'][i], onclick: () => { const l = selLayer(); if (!l) return; anchorLayer(l, i); upd('Ebene ausgerichtet'); } }));
    // gemeinsam
    const opItem = buildItem({ key: 'l.opacity', label: 'Deckkraft', min: 0, max: 100, geom: true,
      get: () => { const l = selLayer(); return l ? l.opacity : 100; }, put: (v) => { const l = selLayer(); if (l) l.opacity = v; }, def: () => 100, enabled: () => !!selLayer() });
    layerUI.blend = el('select', null, ...P.BLEND_MODES.map((b) => el('option', { value: b[0] }, b[1])));
    layerUI.blend.onchange = () => { const l = selLayer(); if (l) { l.blend = layerUI.blend.value; upd('Füllmethode: ' + layerUI.blend.selectedOptions[0].textContent); } };
    E.append(layerUI.textBox, layerUI.imageBox,
      el('div', { class: 'row gap', style: 'margin:8px 0 4px;justify-content:space-between' }, el('span', null, 'Position'), anchors),
      opItem,
      el('label', { class: 'row gap', style: 'margin:6px 0' }, el('span', { style: 'flex:1' }, 'Füllmethode'), layerUI.blend),
      layerOrderRow(() => moveLayer(1), () => moveLayer(-1), (ev) => { const l = selLayer(); if (l) Menu.show(ev, layerMenu(l)); }),
      el('p', { class: 'note', style: 'font-size:11.5px;color:#777;margin:8px 0 0;line-height:1.45' },
        'Im Bild ziehen zum Verschieben, an den Ecken ziehen für die Größe. Text- und Bildebenen liegen immer über den Einstellungsebenen und kommen beim Export mit.'));
  }
  function syncLayerEdit(onlyValues) {
    if (!layerUI.edit) return;
    const l = selLayer();
    layerUI.edit.classList.toggle('hidden', !l);
    if (!l) return;
    layerUI.textBox.classList.toggle('hidden', l.type !== 'text');
    layerUI.imageBox.classList.toggle('hidden', l.type !== 'image');
    if (!onlyValues) {
      if (l.type === 'text') {
        if (document.activeElement !== layerUI.text) layerUI.text.value = l.text || '';
        layerUI.font.value = P.fontById(l.font).id; layerUI.bold.checked = !!l.bold;
        layerUI.bold.disabled = !P.fontById(l.font).bold;
        layerUI.color.value = /^#[0-9a-f]{6}$/i.test(l.color || '') ? l.color : '#ffffff';
      } else {
        const e = layerImg(l.path);
        layerUI.file.textContent = (e && e.missing ? '⚠ Nicht gefunden: ' : '') + (l.path || '');
      }
      layerUI.blend.value = l.blend || 'normal';
    }
    for (const k of ['l.size', 'l.scale', 'l.opacity']) if (sliders[k]) sliders[k].set(sliders[k].get());
  }
  function layerMenu(l) {
    return [
      { title: (l.type === 'text' ? 'Textebene' : 'Bildebene') + ' „' + (l.name || '') + '“' },
      { label: l.hidden ? 'Einblenden' : 'Ausblenden', onclick: () => { l.hidden = !l.hidden; commit(l.hidden ? 'Ebene ausgeblendet' : 'Ebene eingeblendet'); renderMaskPanel(); drawView(); } },
      { label: 'Umbenennen…', onclick: () => renameItem(l, 'layer') },
      { label: 'Duplizieren', onclick: () => { const c = JSON.parse(JSON.stringify(l)); c.id = newId(); c.name = (l.name || '') + ' (Kopie)'; c.y = Math.min(0.97, c.y + 0.04); S.s.layers = [...S.s.layers, c]; S.selLayer = c.id; commit('Ebene dupliziert'); renderMaskPanel(); drawView(); } },
      { label: 'Löschen', danger: true, onclick: () => deleteLayer(l.id) }
    ];
  }
  function setErase(on) { S.brush.erase = on; maskUI.paint.classList.toggle('on', !on); maskUI.erase.classList.toggle('on', on); }
  function selectMask(id) { S.selLayer = null; S.selMask = id; renderMaskPanel(); updateOverlay(); drawView(); }
  function newId() { return 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
  function nextName(base) {
    const n = (S.s.masks || []).filter((m) => m.name.startsWith(base)).length + 1;
    return base + ' ' + n;
  }
  async function addMask(type) {
    if (!S.img) return;
    if (!S.maskMode) setMaskMode(true);
    let m;
    if (type === 'subject' || type === 'sky') {
      if (!(await ensureAi(type))) return;
      startBoxPick(type, null);
      return;
    } else if (type === 'brush') m = { id: newId(), type, name: nextName('Pinsel'), strokes: [], adj: P.maskAdjDefaults() };
    else if (type === 'linear') m = { id: newId(), type, name: nextName('Verlauf'), x0: 0.5, y0: 0.05, x1: 0.5, y1: 0.55, adj: P.maskAdjDefaults(), fresh: true };
    else m = { id: newId(), type: 'radial', name: nextName('Radial'), cx: 0.5, cy: 0.5, rx: 0.18, ry: 0.18 * S.img.w / S.img.h, feather: 0.5, invert: false, adj: P.maskAdjDefaults(), fresh: true };
    S.s.masks = [...S.s.masks, m];
    S.selLayer = null; S.selMask = m.id; S.showOverlay = true;
    commit('Neue Maske: ' + m.name);
    renderMaskPanel(); updateOverlay(); drawView();
  }
  function deleteMask(id) {
    S.s.masks = S.s.masks.filter((m) => m.id !== id);
    if (S.selMask === id) S.selMask = null;
    commit('Maske gelöscht'); renderMaskPanel(); updateOverlay(); drawView(); scheduleRender();
  }
  function setMaskMode(on) {
    if (!S.img) on = false;
    if (on && S.cropMode) setCropMode(false);
    if (on && S.spotMode) setSpotMode(false);
    if (on && S.perspMode) setPerspMode(false);
    if (on && S.zoom) exitZoom();
    if (!on && S.boxPick) endBoxPick();
    S.maskMode = on;
    const pm = $('#pn-masks'); if (pm && on) pm.classList.add('open');
    $('#btnMask').classList.toggle('on', on);
    $('#stage').classList.toggle('zoomable', !on && !S.cropMode);
    $('#stage').classList.toggle('masking', on);
    if (on && !S.selMask && !S.selLayer && S.s && S.s.masks.length) S.selMask = S.s.masks[S.s.masks.length - 1].id;
    renderMaskPanel(); updateOverlay(); drawView();
  }
  // Rote Einblendung der gewählten Maske
  let ovTimer = null;
  function updateOverlay(immediate) {
    const m = selMask();
    if (!S.maskMode || !m || !S.img) { S.overlay = null; return; }
    const make = () => {
      const k = Math.min(1, 900 / Math.max(S.img.w, S.img.h));
      const w = Math.max(2, Math.round(S.img.w * k)), h = Math.max(2, Math.round(S.img.h * k));
      const wts = P.maskWeights(m, w, h, S.img.fullW, S.img.fullH);
      const c = S.overlay && S.overlay.width === w && S.overlay.height === h ? S.overlay : document.createElement('canvas');
      c.width = w; c.height = h;
      const id = new ImageData(w, h);
      for (let i = 0; i < w * h; i++) { id.data[i * 4] = 235; id.data[i * 4 + 1] = 40; id.data[i * 4 + 2] = 40; id.data[i * 4 + 3] = wts[i] * 120; }
      c.getContext('2d').putImageData(id, 0, 0);
      S.overlay = c;
    };
    make();
  }
  // KI-Masken (Motiv, Himmel) – laufen lokal
  // Prüft, ob KI-Laufzeit und Modell da sind (nur für „Motiv“ nötig)
  async function ensureAi(kind) {
    if (kind !== 'subject') return true;
    const st = await api.aiStatus();
    if (!st.runtime) { modal('KI-Auswahl nicht verfügbar', el('p', { class: 'note' }, 'Die KI-Laufzeit (onnxruntime) fehlt in dieser Installation. Bitte Lucerna mit dem Build-Skript neu bauen, dann ist sie enthalten.'), [{ label: 'OK', primary: true }]); return false; }
    if (!st.model) return askModelDownload(st);
    return true;
  }
  async function runAiMask(kind, box) {
    showMsg(kind === 'sky' ? 'Suche Himmel…' : 'KI erkennt das Motiv…', 'warn');
    try {
      return kind === 'sky' ? await api.aiSky(S.path, S.s.lens, box || null) : await api.aiSubject(S.path, S.s.lens, box || null);
    } catch (e) {
      toast(e.message, 4500); return null;
    } finally { hideMsg(); }
  }

  // ---------------------------------------------------------- Rahmen-Auswahl für KI-Masken
  // S.boxPick = { kind: 'subject'|'sky', maskId (bei „neu erkennen“), draft }
  function startBoxPick(kind, maskId) {
    if (!S.maskMode) setMaskMode(true);
    S.boxPick = { kind, maskId, draft: null };
    $('#stage').classList.add('boxing');
    showMsg((kind === 'sky' ? 'Rahmen um den gewünschten Himmel ziehen' : 'Rahmen um das Motiv ziehen') + ' · Enter oder Doppelklick: ganzes Bild · Esc: abbrechen', 'hint');
    drawView();
  }
  function endBoxPick() {
    S.boxPick = null; S.boxDown = false;
    $('#stage').classList.remove('boxing');
    hideMsg(); drawView();
  }
  async function finishBoxPick(box) {
    const bp = S.boxPick; if (!bp) return;
    endBoxPick();
    const bm = await runAiMask(bp.kind, box);
    if (!bm) return;
    const old = bp.maskId && S.s.masks.find((m) => m.id === bp.maskId);
    if (old) {
      old.bitmap = bm; old.box = box || null;
      S.selLayer = null; S.selMask = old.id; commit(old.name + ' neu erkannt');
    } else {
      const m = { id: newId(), type: 'bitmap', kind: bp.kind, name: nextName(bp.kind === 'sky' ? 'Himmel' : 'Motiv'), bitmap: bm, box: box || null, invert: false, adj: P.maskAdjDefaults() };
      S.s.masks = [...S.s.masks, m];
      S.selLayer = null; S.selMask = m.id; S.showOverlay = true;
      commit('Neue Maske: ' + m.name);
    }
    renderMaskPanel(); updateOverlay(); drawView(); scheduleRender();
  }
  async function redetect(m) {
    if (!m || m.type !== 'bitmap') return;
    if (!(await ensureAi(m.kind))) return;
    const bm = await runAiMask(m.kind, m.box);
    if (!bm) return;
    m.bitmap = bm; commit(m.name + ' neu erkannt');
    updateOverlay(); drawView(); scheduleRender();
  }
  const clampBox = (b) => {
    const x = Math.max(0, Math.min(1, b.x)), y = Math.max(0, Math.min(1, b.y));
    return { x, y, w: Math.max(0, Math.min(1 - x, b.w)), h: Math.max(0, Math.min(1 - y, b.h)) };
  };
  function boxFromPts(x0, y0, x1, y1) { return clampBox({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) }); }
  function evPos(e) {
    const c = canvas(), r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const sx = (e.clientX - r.left) * dpr, sy = (e.clientY - r.top) * dpr;
    const [u, v] = screen2src(sx, sy);
    return { sx, sy, u: Math.max(0, Math.min(1, u)), v: Math.max(0, Math.min(1, v)) };
  }
  function boxPickMouse(e, type) {
    const bp = S.boxPick; if (!bp || !S.vt) return;
    const p = evPos(e);
    if (type === 'down') { bp.draft = { u0: p.u, v0: p.v, u1: p.u, v1: p.v }; drawView(); return; }
    if (type === 'move' && bp.draft) { bp.draft.u1 = p.u; bp.draft.v1 = p.v; drawView(); return; }
    if (type === 'up' && bp.draft) {
      const d = bp.draft, box = boxFromPts(d.u0, d.v0, d.u1, d.v1);
      bp.draft = null;
      // zu kleiner Rahmen = nur ein Klick → weiter warten
      if (box.w * S.img.w < 12 || box.h * S.img.h < 12) { drawView(); return; }
      finishBoxPick(box);
    }
  }
  // Rahmen einer vorhandenen KI-Maske anpassen → danach neu erkennen
  let bdrag = null;
  function boxHit(b, sx, sy) {
    const corners = [[b.x, b.y, 'nw'], [b.x + b.w, b.y, 'ne'], [b.x, b.y + b.h, 'sw'], [b.x + b.w, b.y + b.h, 'se'],
      [b.x + b.w / 2, b.y, 'n'], [b.x + b.w / 2, b.y + b.h, 's'], [b.x, b.y + b.h / 2, 'w'], [b.x + b.w, b.y + b.h / 2, 'e']];
    const R = 9 * (S.vt ? S.vt.dpr : 1);
    for (const [u, v, h] of corners) { const [x, y] = src2screen(u, v); if (Math.hypot(x - sx, y - sy) < R) return h; }
    const [u, v] = screen2src(sx, sy);
    if (u > b.x && u < b.x + b.w && v > b.y && v < b.y + b.h) return 'move';
    return null;
  }
  function boxEditMouse(m, e, type) {
    if (!m.box || !S.vt) return false;
    const p = evPos(e), c = canvas();
    if (type === 'hover') { const h = boxHit(m.box, p.sx, p.sy); c.style.cursor = h === 'move' ? 'move' : h ? 'crosshair' : 'default'; return true; }
    if (type === 'down') {
      const h = boxHit(m.box, p.sx, p.sy); if (!h) return false;
      bdrag = { h, u0: p.u, v0: p.v, o: Object.assign({}, m.box) }; return true;
    }
    if (type === 'move' && bdrag) {
      const o = bdrag.o, du = p.u - bdrag.u0, dv = p.v - bdrag.v0;
      let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
      if (bdrag.h === 'move') { x0 += du; x1 += du; y0 += dv; y1 += dv; const sx = Math.min(0, 1 - x1) + Math.max(0, -x0), sy = Math.min(0, 1 - y1) + Math.max(0, -y0); x0 += sx; x1 += sx; y0 += sy; y1 += sy; }
      else {
        if (bdrag.h.includes('w')) x0 = p.u; if (bdrag.h.includes('e')) x1 = p.u;
        if (bdrag.h.includes('n')) y0 = p.v; if (bdrag.h.includes('s')) y1 = p.v;
      }
      m.box = boxFromPts(x0, y0, x1, y1); drawView(); return true;
    }
    if (type === 'up' && bdrag) {
      const o = bdrag.o; bdrag = null;
      if (m.box.w < 0.005 || m.box.h < 0.005) { m.box = o; drawView(); return true; }
      if (JSON.stringify(o) !== JSON.stringify(m.box)) redetect(m);
      return true;
    }
    return false;
  }
  function drawBox(ctx, b, opts) {
    const d = S.vt.dpr;
    const pts = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]].map(([u, v]) => src2screen(u, v));
    ctx.save();
    ctx.lineWidth = 1.6 * d; ctx.strokeStyle = 'rgba(0,0,0,.6)';
    ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke();
    ctx.setLineDash([6 * d, 4 * d]); ctx.strokeStyle = opts.color || '#fff'; ctx.stroke(); ctx.setLineDash([]);
    if (opts.handles) {
      const mids = [[b.x + b.w / 2, b.y], [b.x + b.w / 2, b.y + b.h], [b.x, b.y + b.h / 2], [b.x + b.w, b.y + b.h / 2]].map(([u, v]) => src2screen(u, v));
      for (const [x, y] of [...pts, ...mids]) { ctx.fillStyle = '#fff'; ctx.strokeStyle = '#222'; ctx.lineWidth = 1 * d; ctx.fillRect(x - 4 * d, y - 4 * d, 8 * d, 8 * d); ctx.strokeRect(x - 4 * d, y - 4 * d, 8 * d, 8 * d); }
    }
    if (opts.label) {
      const [x, y] = pts[0]; ctx.font = `${11.5 * d}px Segoe UI, sans-serif`;
      const tw = ctx.measureText(opts.label).width; ctx.fillStyle = 'rgba(0,0,0,.65)'; ctx.fillRect(x, y - 20 * d, tw + 12 * d, 18 * d);
      ctx.fillStyle = '#fff'; ctx.fillText(opts.label, x + 6 * d, y - 7 * d);
    }
    ctx.restore();
  }
  function askModelDownload(st) {
    return new Promise((resolve) => {
      const bar = el('div', { class: 'progress hidden' }, el('div'));
      const line = el('div', { class: 'note' });
      const body = el('div', null,
        el('p', { class: 'note' }, `Für „Motiv auswählen“ braucht Lucerna einmalig ein KI-Modell (U²-Net, ca. ${st.modelSizeMB} MB). Es wird von GitHub geladen und danach auf deinem PC gespeichert.`),
        el('p', { class: 'note' }, 'Deine Fotos bleiben dabei auf dem PC – die Erkennung läuft vollständig lokal.'), bar, line);
      let started = false;
      const dlg = modal('KI-Modell herunterladen', body, [
        { label: 'Abbrechen', onclick: (close) => { if (!started) { close(); resolve(false); } } },
        { label: 'Herunterladen', primary: true, onclick: async () => {
          if (started) return; started = true; bar.classList.remove('hidden'); line.textContent = 'Lade…';
          const off = (p) => { bar.firstChild.style.width = (p.done / p.total * 100).toFixed(1) + '%'; line.textContent = nf(p.done / 1e6, 0) + ' von ' + nf(p.total / 1e6, 0) + ' MB'; };
          modelListener = off;
          try { await api.aiDownloadModel(); dlg.close(); resolve(true); }
          catch (e) { line.textContent = 'Fehler: ' + e.message; started = false; }
          finally { modelListener = null; }
        } }
      ], { locked: true });
    });
  }
  let modelListener = null;
  api.on('model-progress', (p) => modelListener && modelListener(p));

  // Griffe für Verlauf/Radial und Pinsel-Cursor
  function src2screen(u, v) {
    const map = P.sourceToFrameFn(S.img.w, S.img.h, S.s.geom), o = [0, 0];
    map(u * S.img.w, v * S.img.h, o);
    return f2s(o[0], o[1]);
  }
  function screen2src(sx, sy) {
    const [fx, fy] = s2f(sx, sy);
    const map = P.frameToSourceFn(S.img.w, S.img.h, S.s.geom), p = [0, 0];
    map(fx, fy, p);
    return [p[0] / S.img.w, p[1] / S.img.h];
  }
  let brushPos = null;
  function drawMaskGizmos(ctx) {
    if (S.boxPick && S.vt) {
      const d = S.boxPick.draft;
      if (d) drawBox(ctx, boxFromPts(d.u0, d.v0, d.u1, d.v1), { color: '#e9a640', label: S.boxPick.kind === 'sky' ? 'Himmel' : 'Motiv' });
      return;
    }
    const m = selMask(); if (!m || !S.vt) return;
    if (m.type === 'bitmap' && m.box) drawBox(ctx, m.box, { handles: true, label: (m.kind === 'sky' ? 'Himmel' : 'Motiv') + ' – Rahmen anpassen = neu erkennen' });
    const d = S.vt.dpr;
    ctx.save();
    ctx.lineWidth = 1.5 * d;
    const handle = (x, y, r = 5) => { ctx.beginPath(); ctx.arc(x, y, r * d, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = '#222'; ctx.stroke(); };
    if (m.type === 'linear' && !m.fresh) {
      const [ax, ay] = src2screen(m.x0, m.y0), [bx, by] = src2screen(m.x1, m.y1);
      const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L, ext = Math.max(canvas().width, canvas().height);
      ctx.strokeStyle = 'rgba(255,255,255,.9)';
      for (const [px, py, dash] of [[ax, ay, []], [(ax + bx) / 2, (ay + by) / 2, [6 * d, 5 * d]], [bx, by, []]]) {
        ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(px - nx * ext, py - ny * ext); ctx.lineTo(px + nx * ext, py + ny * ext); ctx.stroke();
      }
      ctx.setLineDash([]); handle(ax, ay); handle(bx, by); handle((ax + bx) / 2, (ay + by) / 2, 4);
    } else if (m.type === 'radial' && !m.fresh) {
      const pts = [], inner = 1 - (m.feather == null ? 0.5 : m.feather), ptsI = [];
      for (let i = 0; i <= 64; i++) {
        const a = i / 64 * Math.PI * 2;
        pts.push(src2screen(m.cx + Math.cos(a) * m.rx, m.cy + Math.sin(a) * m.ry));
        ptsI.push(src2screen(m.cx + Math.cos(a) * m.rx * inner, m.cy + Math.sin(a) * m.ry * inner));
      }
      ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
      ctx.setLineDash([5 * d, 5 * d]); ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.beginPath(); ptsI.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); ctx.setLineDash([]);
      const c = src2screen(m.cx, m.cy); handle(c[0], c[1], 4);
      for (const [u, v] of [[m.cx + m.rx, m.cy], [m.cx - m.rx, m.cy], [m.cx, m.cy + m.ry], [m.cx, m.cy - m.ry]]) { const [x, y] = src2screen(u, v); handle(x, y); }
    } else if (m.type === 'brush' && brushPos) {
      const r = S.brush.size / 2 * Math.max(S.img.w, S.img.h) * P.coverScale(S.vt.W, S.vt.H, S.s.geom.angle) * S.vt.scale;
      ctx.strokeStyle = S.brush.erase ? 'rgba(255,120,120,.95)' : 'rgba(255,255,255,.95)';
      // Winkel der Pinselspitze vom Bild auf den Bildschirm übertragen (Drehung/Spiegelung)
      const c0 = screen2src(brushPos[0], brushPos[1]), a = S.brush.angle * Math.PI / 180, e = 0.01;
      const p0 = src2screen(c0[0], c0[1]), p1 = src2screen(c0[0] + Math.cos(a) * e / S.img.w * S.img.h, c0[1] + Math.sin(a) * e);
      const sa = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]), rr = Math.max(0.1, S.brush.round);
      ctx.beginPath(); ctx.ellipse(brushPos[0], brushPos[1], r, r * rr, sa, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([3 * d, 3 * d]); ctx.beginPath(); ctx.ellipse(brushPos[0], brushPos[1], r * (1 - S.brush.feather), r * rr * (1 - S.brush.feather), sa, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.restore();
  }
  let mdrag = null;
  function maskMouse(e, type) {
    const m = selMask(); if (!m || !S.vt) return false;
    if (m.type === 'bitmap') return boxEditMouse(m, e, type);
    const c = canvas(), r = c.getBoundingClientRect(), dpr = S.vt.dpr;
    const sx = (e.clientX - r.left) * dpr, sy = (e.clientY - r.top) * dpr;
    const [u, v] = screen2src(sx, sy);
    if (m.type === 'brush') {
      if (type === 'hover' || type === 'move') { brushPos = [sx, sy]; }
      if (type === 'down') {
        const erase = S.brush.erase || e.altKey;
        const st0 = { pts: [u, v], size: S.brush.size, feather: S.brush.feather, flow: S.brush.flow, erase };
        if (S.brush.round < 1) { st0.round = S.brush.round; st0.angle = S.brush.angle; }
        mdrag = { kind: 'stroke', stroke: st0 };
        m.strokes = [...(m.strokes || []), mdrag.stroke];
        updateOverlay(); drawView(); return true;
      }
      if (type === 'move' && mdrag && mdrag.kind === 'stroke') {
        const pts = mdrag.stroke.pts, lu = pts[pts.length - 2], lv = pts[pts.length - 1];
        if (Math.hypot((u - lu) * S.img.w, (v - lv) * S.img.h) > S.brush.size * Math.max(S.img.w, S.img.h) * 0.08) { pts.push(u, v); scheduleOverlay(); }
      }
      if (type === 'up' && mdrag) { mdrag = null; commit(m.name + ': Pinselstrich'); updateOverlay(); scheduleRender(); }
      drawView(); return true;
    }
    const hitR = 9 * dpr;
    const near = (pu, pv) => { const [x, y] = src2screen(pu, pv); return Math.hypot(x - sx, y - sy) < hitR; };
    if (type === 'hover') {
      let cur = 'crosshair';
      if (m.type === 'linear' && !m.fresh && (near(m.x0, m.y0) || near(m.x1, m.y1) || near((m.x0 + m.x1) / 2, (m.y0 + m.y1) / 2))) cur = 'move';
      if (m.type === 'radial' && !m.fresh && (near(m.cx, m.cy) || near(m.cx + m.rx, m.cy) || near(m.cx - m.rx, m.cy) || near(m.cx, m.cy + m.ry) || near(m.cx, m.cy - m.ry))) cur = 'move';
      c.style.cursor = cur; return true;
    }
    if (type === 'down') {
      let kind = 'create';
      if (m.type === 'linear' && !m.fresh) { if (near(m.x0, m.y0)) kind = 'p0'; else if (near(m.x1, m.y1)) kind = 'p1'; else if (near((m.x0 + m.x1) / 2, (m.y0 + m.y1) / 2)) kind = 'mid'; }
      if (m.type === 'radial' && !m.fresh) {
        if (near(m.cx, m.cy)) kind = 'center';
        else if (near(m.cx + m.rx, m.cy) || near(m.cx - m.rx, m.cy)) kind = 'rx';
        else if (near(m.cx, m.cy + m.ry) || near(m.cx, m.cy - m.ry)) kind = 'ry';
        else { // innerhalb des Ovals ziehen = verschieben
          const a = (u - m.cx) / m.rx, b = (v - m.cy) / m.ry;
          if (a * a + b * b < 1) kind = 'center';
        }
      }
      mdrag = { kind, u0: u, v0: v, orig: JSON.parse(JSON.stringify(m)) };
      if (kind === 'create') {
        if (m.type === 'linear') Object.assign(m, { x0: u, y0: v, x1: u, y1: v + 0.001, fresh: false });
        else Object.assign(m, { cx: u, cy: v, rx: 0.001, ry: 0.001, fresh: false });
      }
      return true;
    }
    if (type === 'move' && mdrag) {
      const o = mdrag.orig, du = u - mdrag.u0, dv = v - mdrag.v0;
      if (m.type === 'linear') {
        if (mdrag.kind === 'create' || mdrag.kind === 'p1') { m.x1 = u; m.y1 = v; }
        else if (mdrag.kind === 'p0') { m.x0 = u; m.y0 = v; }
        else if (mdrag.kind === 'mid') { m.x0 = o.x0 + du; m.y0 = o.y0 + dv; m.x1 = o.x1 + du; m.y1 = o.y1 + dv; }
      } else if (m.type === 'radial') {
        if (mdrag.kind === 'create') {
          const rpx = Math.hypot((u - mdrag.u0) * S.img.w, (v - mdrag.v0) * S.img.h);
          m.rx = Math.max(0.005, rpx / S.img.w); m.ry = Math.max(0.005, rpx / S.img.h);
          if (e.shiftKey) { m.rx = Math.max(0.005, Math.abs(u - mdrag.u0)); m.ry = Math.max(0.005, Math.abs(v - mdrag.v0)); }
        } else if (mdrag.kind === 'center') { m.cx = o.cx + du; m.cy = o.cy + dv; }
        else if (mdrag.kind === 'rx') { m.rx = Math.max(0.005, Math.abs(u - m.cx)); if (e.shiftKey) m.ry = m.rx * S.img.w / S.img.h; }
        else if (mdrag.kind === 'ry') { m.ry = Math.max(0.005, Math.abs(v - m.cy)); if (e.shiftKey) m.rx = m.ry * S.img.h / S.img.w; }
      }
      scheduleOverlay(); drawView(); return true;
    }
    if (type === 'up' && mdrag) {
      const k = mdrag.kind; mdrag = null;
      if (m.type === 'linear' && Math.hypot((m.x1 - m.x0) * S.img.w, (m.y1 - m.y0) * S.img.h) < 4) { m.y1 = m.y0 + 0.3; }
      if (m.type === 'radial' && m.rx < 0.01) { m.rx = 0.15; m.ry = 0.15 * S.img.w / S.img.h; }
      commit(m.name + (k === 'create' ? ' gesetzt' : ' geändert'));
      updateOverlay(); drawView(); scheduleRender(); return true;
    }
    return false;
  }
  let ovRaf = false;
  function scheduleOverlay() { if (ovRaf) return; ovRaf = true; requestAnimationFrame(() => { ovRaf = false; updateOverlay(); drawView(); }); }

  // ---------------------------------------------------------- Verlauf & Speichern
  function commit(label) {
    if (!S.s) return;
    S.hist = S.hist.slice(0, S.hIdx + 1);
    S.hist.push({ label, s: clone(S.s) });
    if (S.hist.length > 150) S.hist.shift();
    S.hIdx = S.hist.length - 1;
    renderHistory(); scheduleSave();
  }
  function gotoHistory(i) {
    if (i < 0 || i >= S.hist.length) return;
    const lensBefore = JSON.stringify(S.s.lens);
    S.hIdx = i; S.s = clone(S.hist[i].s);
    if (S.selMask && !S.s.masks.some((m) => m.id === S.selMask)) S.selMask = null;
    if (S.selLayer && !S.s.layers.some((l) => l.id === S.selLayer)) S.selLayer = null;
    if (S.selSpot >= S.s.spots.length) S.selSpot = -1;
    S.selSpot = -1;
    syncPanels(); renderHistory(); renderMaskPanel(); syncLensPanel(); renderSpotPanel(); updateOverlay(); renderSpotPanel(); refreshSpots();
    if (JSON.stringify(S.s.lens) !== lensBefore) reloadForLens(); else { drawView(); scheduleRender(); }
    scheduleSave();
  }
  function renderHistory() {
    const box = $('#history'); box.innerHTML = '';
    for (let i = S.hist.length - 1; i >= 0; i--) {
      box.append(el('div', { class: 'item' + (i === S.hIdx ? ' active' : '') + (i > S.hIdx ? ' future' : ''), dataset: { hist: i }, onclick: () => gotoHistory(i) }, S.hist[i].label));
    }
    $('#btnUndo').disabled = S.hIdx <= 0; $('#btnRedo').disabled = S.hIdx >= S.hist.length - 1;
  }
  function scheduleSave() {
    S.dirtySave = true;
    clearTimeout(S.saveTimer);
    S.saveTimer = setTimeout(save, 500);
  }
  async function save() {
    clearTimeout(S.saveTimer);
    if (!S.dirtySave || !S.path || !S.img) return;
    S.dirtySave = false;
    const path = S.path, s = clone(S.s), isRaw = S.img.isRaw;
    try { await api.writeSidecar(path, { settings: s }); } catch (e) { toast('Speichern fehlgeschlagen: ' + e.message, 4000); return; }
    const f = byPath(path);
    if (f) { const ed = !P.isDefault(s, isRaw); if (f.edited !== ed) { f.edited = ed; } S.thumbDirty = true; }
    updateTitle();
  }
  async function flush() {
    if (!S.path || !S.img) return;
    await save();
    if (S.thumbDirty) {
      S.thumbDirty = false;
      const f = byPath(S.path);
      if (!f) return;
      try {
        if (!P.isDefault(S.s, S.img.isRaw) && !S.showDraft) {
          await api.saveEditedThumb(S.path, framedDataUrl(S.procCanvas, S.img.w, S.img.h, S.s.geom, 420));
          f.thumbVer = 'e' + Date.now();
        } else f.thumbVer = 'o' + Date.now();
        refreshCell(f);
      } catch (e) { console.warn(e); }
    }
  }
  function replaceSettings(s, label) {
    const lensBefore = S.s ? JSON.stringify(S.s.lens) : '';
    S.s = P.normalize(s, S.img ? S.img.isRaw : false);
    S.selSpot = -1;
    syncPanels(); renderMaskPanel(); syncLensPanel(); renderSpotPanel(); refreshSpots(); commit(label || 'Geändert'); drawView();
    if (JSON.stringify(S.s.lens) !== lensBefore) reloadForLens(); else scheduleRender();
  }

  // ---------------------------------------------------------- Vorgaben
  function renderPresets() {
    const box = $('#presetList'); if (!box) return; box.innerHTML = '';
    L.presets.forEach((p, idx) => {
      box.append(el('div', { class: 'item', title: 'Anwenden', dataset: { preset: idx }, onclick: () => applyPreset(p) }, p.name,
        p.builtin ? el('span', { class: 'tagb' }, 'Standard') : el('span', { class: 'x', title: 'Vorgabe löschen', onclick: (e) => { e.stopPropagation(); deletePreset(p); } }, '✕')));
    });
  }
  function applyPreset(p) {
    if (!S.img) return;
    const d = P.defaults(S.img.isRaw);
    const out = Object.assign({}, d, { geom: S.s.geom, lens: S.s.lens, masks: S.s.masks, spots: S.s.spots, curve: S.s.curve, hsl: S.s.hsl }, clone(p.settings));
    if (!('sharpen' in p.settings)) { out.sharpen = S.s.sharpen; out.sharpenRadius = S.s.sharpenRadius; }
    if (!('nrColor' in p.settings)) { out.nrColor = S.s.nrColor; out.nrLuma = S.s.nrLuma; }
    S.s = P.normalize(out, S.img.isRaw);
    syncPanels(); commit('Vorgabe: ' + p.name); scheduleRender();
  }
  async function deletePreset(p) {
    if (!confirm('Vorgabe „' + p.name + '“ löschen?')) return;
    await api.savePresets(L.presets.filter((x) => x !== p));
    await loadPresets();
  }
  function savePresetDialog() {
    if (!S.img) { toast('Bitte zuerst ein Foto öffnen.'); return; }
    const name = el('input', { type: 'text', placeholder: 'z. B. Meine Landschaft' });
    const boxes = {};
    const body = el('div', null, el('label', { class: 'field' }, 'Name der Vorgabe', name),
      el('p', { class: 'note' }, 'Diese Bereiche speichern:'),
      el('div', { class: 'cols' }, Object.entries(GROUP_LABELS).filter(([k]) => k !== 'geometrie' && k !== 'negativ').map(([k, lab]) => {
        const cb = el('input', { type: 'checkbox' }); cb.checked = k !== 'details'; boxes[k] = cb;
        return el('label', { class: 'check' }, cb, lab);
      })));
    const doSave = async (close) => {
      const n = name.value.trim(); if (!n) { name.focus(); return; }
      const settings = {};
      for (const [g, cb] of Object.entries(boxes)) if (cb.checked) for (const k of P.GROUPS[g]) settings[k] = clone(S.s[k]);
      const user = L.presets.filter((p) => !p.builtin && p.name !== n);
      await api.savePresets([...user, { name: n, settings }]);
      await loadPresets(); close(); toast('Vorgabe „' + n + '“ gespeichert');
    };
    modal('Vorgabe speichern', body, [{ label: 'Abbrechen' }, { label: 'Speichern', primary: true, onclick: doSave }], { enter: doSave });
  }

  // ---------------------------------------------------------- Filmstreifen & Titel
  let filmObs;
  function renderFilmstrip() {
    const fs = $('#filmstrip'); fs.innerHTML = '';
    if (filmObs) filmObs.disconnect();
    filmObs = new IntersectionObserver((ents) => { for (const e of ents) if (e.isIntersecting) { const i = e.target; if (i.dataset.src) { i.src = i.dataset.src; delete i.dataset.src; } filmObs.unobserve(i); } }, { root: fs, rootMargin: '400px' });
    for (const f of L.view) fs.append(makeFilm(f));
    const cur = fs.querySelector('.fs.cur'); if (cur) cur.scrollIntoView({ inline: 'center', block: 'nearest' });
  }
  function makeFilm(f) {
    const img = el('img', { alt: '', draggable: 'false' }); img.dataset.src = thumbSrc(f);
    const d = el('div', { class: 'fs' + (f.path === S.path ? ' cur' : ''), dataset: { path: f.path }, title: f.name, onclick: () => goTo(f.path) }, img, el('span', { class: 'st' }, starsText(f.rating)));
    if (filmObs) filmObs.observe(img);
    return d;
  }
  function refreshFilm(f) {
    const old = $(`#filmstrip .fs[data-path="${CSS.escape(f.path)}"]`);
    if (old) old.replaceWith(makeFilm(f));
  }
  function goTo(path) {
    L.cur = path; L.sel = new Set([path]); L.anchor = path;
    open(path);
  }
  function step(d) {
    const i = L.view.findIndex((f) => f.path === S.path);
    const j = i + d; if (j >= 0 && j < L.view.length) goTo(L.view[j].path);
  }
  function updateTitle() {
    const f = byPath(S.path);
    if (!f) { $('#devTitle').innerHTML = ''; return; }
    const flag = f.flag === 1 ? ' · <span style="color:var(--pick)">⚑ ausgewählt</span>' : f.flag === -1 ? ' · <span style="color:var(--rej)">✕ abgelehnt</span>' : '';
    const fm = f.meta || (S.img && S.path === f.path ? S.img.meta : null) || {};
    $('#devTitle').innerHTML = `<b>${esc(f.name)}</b>${esc([[fm.make, fm.model].filter(Boolean).join(' '), fm.lens].filter(Boolean).join(' · '))}` +
      (f.rating ? ` · <span style="color:var(--accent)">${starsText(f.rating)}</span>` : '') + flag;
  }

  // ---------------------------------------------------------- Tastatur
  function onKey(e) {
    const ctrl = e.ctrlKey || e.metaKey, k = e.key;
    const onRange = e.target.tagName === 'INPUT' && e.target.type === 'range';
    if (ctrl && !e.shiftKey && k.toLowerCase() === 'z') { e.preventDefault(); gotoHistory(S.hIdx - 1); return; }
    if (ctrl && (k.toLowerCase() === 'y' || (e.shiftKey && k.toLowerCase() === 'z'))) { e.preventDefault(); gotoHistory(S.hIdx + 1); return; }
    if (ctrl && e.shiftKey && k.toLowerCase() === 'c') { e.preventDefault(); if (S.img) copySettings(S.s, S.img.isRaw); return; }
    if (ctrl && e.shiftKey && k.toLowerCase() === 'v') { e.preventDefault(); pasteCurrent(); return; }
    if (ctrl && k.toLowerCase() === 'u') { e.preventDefault(); runAuto(); return; }
    if (ctrl) return;
    if (S.boxPick && k === 'Escape') { endBoxPick(); toast('Auswahl abgebrochen', 1500); return; }
    if (S.boxPick && k === 'Enter') { finishBoxPick(null); return; }
    if (k === 'Escape' && S.wbPick) { setWbPick(false); return; }
    if (k === 'Escape' && S.negPick) { setNegPick(false); return; }
    if (k === 'Escape' && S.spotMode) { setSpotMode(false); return; }
    if ((k === 'Escape' || k === 'Enter') && S.perspMode) { setPerspMode(false); return; }
    if ((k === 'Delete' || k === 'Backspace') && S.perspMode) { removeGuide(); return; }
    if (k === 'Escape' || (k === 'Enter' && S.cropMode)) { if (S.cropMode) setCropMode(false); else if (S.maskMode) setMaskMode(false); else if (S.view.z > 1.0001) { resetView(); drawView(); } return; }
    if (k === '+' || k === '-') { const c = canvas(); zoomAt(c.width / 2, c.height / 2, S.view.z * (k === '+' ? 1.4 : 1 / 1.4)); return; }
    if (k.toLowerCase() === 'r') { setCropMode(!S.cropMode); return; }
    if (k.toLowerCase() === 't') { setPerspMode(!S.perspMode); return; }
    if (k.toLowerCase() === 'm') { setMaskMode(!S.maskMode); return; }
    if (k.toLowerCase() === 'j') { toggleClip(); return; }
    if (k.toLowerCase() === 'q') { setSpotMode(!S.spotMode); return; }
    if ((k === 'Delete' || k === 'Backspace') && S.spotMode && S.selSpot >= 0) { S.s.spots = S.s.spots.filter((_, i) => i !== S.selSpot); S.selSpot = -1; commit('Fleck gelöscht'); refreshSpots(); renderSpotPanel(); drawView(); return; }
    if ((k === '[' || k === ']') && S.spotMode) { S.spotSize = Math.max(0.002, Math.min(0.08, S.spotSize * (k === ']' ? 1.2 : 1 / 1.2))); const sp = curSpot(); if (sp) { sp.r = S.spotSize; spotChanged(); } syncPanels(); drawView(); return; }
    if (k.toLowerCase() === 'w') { setWbPick(!S.wbPick); return; }
    if (k.toLowerCase() === 'o' && S.maskMode) { S.showOverlay = !S.showOverlay; if (maskUI.ov) maskUI.ov.checked = S.showOverlay; drawView(); return; }
    if (k.toLowerCase() === 'b' && S.img) { addMask('brush'); return; }
    if ((k === '[' || k === ']') && S.maskMode) { S.brush.size = Math.max(0.005, Math.min(0.3, S.brush.size * (k === ']' ? 1.2 : 1 / 1.2))); syncPanels(); drawView(); return; }
    if ((k === 'Delete' || k === 'Backspace') && S.maskMode && S.selMask) { deleteMask(S.selMask); return; }
    if ((k === 'Delete' || k === 'Backspace') && S.selLayer) { deleteLayer(S.selLayer); return; }
    if (k.toLowerCase() === 'z') { toggleZoom(); return; }
    if (!onRange && (k === 'ArrowRight' || k === 'ArrowLeft')) { e.preventDefault(); step(k === 'ArrowRight' ? 1 : -1); }
  }
  function toggleZoom() { toggleZoom100(); }
  function pasteCurrent() {
    if (!L.clipboard || !S.img) { toast('Noch nichts kopiert.'); return; }
    replaceSettings(mergeGroups(S.s, L.clipboard.settings, L.clipboard.groups), 'Einstellungen eingefügt');
  }

  function init() {
    initPool();
    buildPanels();
    bindStage();
    $('#stage').classList.add('zoomable');
    $('#btnCrop').onclick = () => setCropMode(!S.cropMode);
    $('#btnMask').onclick = () => setMaskMode(!S.maskMode);
    $('#btnSpot').onclick = () => setSpotMode(!S.spotMode);
    $('#btnZoom').onclick = toggleZoom;
    $('#btnBefore').onclick = () => setBefore(!S.before);
    $('#btnSaveAs').onclick = () => S.path && saveAsDialog([S.path]);
    $('#btnUndo').onclick = () => gotoHistory(S.hIdx - 1);
    $('#btnRedo').onclick = () => gotoHistory(S.hIdx + 1);
    $('#btnCopy').onclick = () => S.img && copySettings(S.s, S.img.isRaw);
    $('#btnPaste').onclick = pasteCurrent;
    $('#btnReset').onclick = () => { if (!S.img) return; replaceSettings(P.defaults(S.img.isRaw), 'Alles zurückgesetzt'); S.selMask = null; S.selLayer = null; renderMaskPanel(); updateOverlay(); };
    $('#btnSavePreset').onclick = savePresetDialog;
    bindMenus();
    window.addEventListener('beforeunload', () => { save(); });
  }

  // Befehle aus dem Menüband
  function command(cmd) {
    if (!S.img && !['undo', 'redo'].includes(cmd)) { toast('Bitte zuerst ein Foto im Entwickeln-Modul öffnen.'); return; }
    const c = canvas();
    switch (cmd) {
      case 'undo': gotoHistory(S.hIdx - 1); break;
      case 'redo': gotoHistory(S.hIdx + 1); break;
      case 'auto': runAuto(); break;
      case 'noiseAuto': runNoiseAuto(); break;
      case 'crop': setCropMode(!S.cropMode); break;
      case 'persp': setPerspMode(!S.perspMode); break;
      case 'masks': setMaskMode(!S.maskMode); break;
      case 'spots': setSpotMode(!S.spotMode); break;
      case 'wb': setWbPick(!S.wbPick); break;
      case 'rotL': rotate(-90); break;
      case 'rotR': rotate(90); break;
      case 'flip': flipH(); break;
      case 'before': setBefore(!S.before); break;
      case 'zoom100': toggleZoom(); break;
      case 'zoomIn': zoomAt(c.width / 2, c.height / 2, S.view.z * 1.4); break;
      case 'zoomOut': zoomAt(c.width / 2, c.height / 2, S.view.z / 1.4); break;
      case 'clip': toggleClip(); break;
      case 'copy': copySettings(S.s, S.img.isRaw); break;
      case 'paste': pasteCurrent(); break;
    }
  }
  return {
    init, open, close, flush, renderFilmstrip, refreshFilm, updateTitle, renderPresets, setBefore, onKey, replaceSettings, command,
    currentSettings: () => (S.s ? clone(S.s) : undefined), _S: S, _screen2src: (x, y) => screen2src(x, y)
  };
})();
