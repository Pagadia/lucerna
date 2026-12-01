/* Lucerna – Vergleichsansicht: 2–4 Fotos nebeneinander mit synchronem Zoom
 * © Daniel Grüssing */
'use strict';
const Cmp = (() => {
  const C = { paths: [], panes: [], active: 0, view: { z: 1, u: 0.5, v: 0.5 }, open: false, token: 0 };

  // ---------------------------------------------------------- eigene Worker
  const workers = [];
  let jobId = 0;
  const jobs = new Map();
  function pool() {
    if (workers.length) return workers;
    const n = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 2));
    for (let i = 0; i < n; i++) {
      const w = new Worker('preview-worker.js');
      w.onmessage = (e) => {
        const m = e.data; if (m.cmd !== 'render') return;
        const j = jobs.get(m.job); if (!j) return;
        if (m.error) { jobs.delete(m.job); j.reject(new Error(m.error)); return; }
        j.parts[m.part] = m; if (--j.left === 0) { jobs.delete(m.job); j.resolve(j.parts); }
      };
      workers.push(w);
    }
    return workers;
  }
  function setImg(key, im, full, guides) { for (const w of pool()) w.postMessage({ cmd: 'set', key, w: im.w, h: im.h, isRaw: im.isRaw, data: im.data, guides, full }); }
  function drop(key) { for (const w of workers) w.postMessage({ cmd: 'drop', key }); }
  function render(key, w, h, settings, scale, crop) {
    const ws = pool(), job = ++jobId, n = Math.min(ws.length, Math.max(1, Math.floor(h / 64))), rows = Math.ceil(h / n);
    return new Promise((resolve, reject) => {
      jobs.set(job, { parts: [], left: n, resolve, reject });
      for (let i = 0; i < n; i++) ws[i].postMessage({ cmd: 'render', key, job, part: i, settings, y0: i * rows, y1: Math.min(h, (i + 1) * rows), scale, crop });
    }).then((parts) => {
      const data = new Uint8ClampedArray(w * h * 4);
      for (const p of parts) data.set(p.data, p.y0 * w * 4);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
      return c;
    });
  }

  // ---------------------------------------------------------- Öffnen
  async function open(paths) {
    C.open = true; C.paths = paths.slice(0, 4); C.active = 0; C.view = { z: 1, u: 0.5, v: 0.5 };
    const tok = ++C.token;
    for (const p of C.panes) { drop(p.key); if (p.detail) drop(p.key + 'd'); }
    const box = $('#compare'); box.innerHTML = '';
    box.className = 'view cmp-' + C.paths.length;
    C.panes = C.paths.map((path, i) => {
      const cv = el('canvas');
      const label = el('div', { class: 'cmp-label' });
      const div = el('div', { class: 'cmp-pane' + (i === 0 ? ' active' : '') }, cv, label, el('div', { class: 'cmp-msg' }, 'Lade…'));
      box.append(div);
      const pane = { i, path, div, cv, label, key: 'c' + tok + '-' + i, img: null, canvas: null, s: null, vt: null, detail: null };
      div.addEventListener('mousedown', () => setActive(i));
      div.addEventListener('contextmenu', (e) => {
        setActive(i);
        const f = byPath(path) || {};
        const others = C.paths.filter((p) => p !== path);
        Menu.show(e, [
          { label: 'Im Entwickeln öffnen', key: 'Enter', onclick: () => { L.cur = path; switchModule('develop'); } },
          { label: C.view.z > 1.0001 ? 'Alle einpassen' : 'Alle auf 100 %', key: 'Klick', onclick: () => { if (C.view.z > 1.0001) { C.view = { z: 1, u: 0.5, v: 0.5 }; drawAll(); } else { const p0 = C.panes[i]; if (p0.vt) zoomAt(p0, p0.cv.width / 2, p0.cv.height / 2, 1 / (p0.vt.fit * p0.img.w / p0.img.fullW)); } } },
          { sep: true },
          { label: 'Bewertung', submenu: Menu.ratingSub([path], f.rating || 0) },
          { label: 'Markierung', submenu: Menu.flagSub([path], f.flag || 0) },
          { label: 'Dieses auswählen, andere ablehnen', onclick: async () => { await setMeta([path], { flag: 1 }); await setMeta(others, { flag: -1 }); } },
          { sep: true },
          { label: 'Aus dem Vergleich entfernen', disabled: C.paths.length <= 2, onclick: () => open(others) },
          { label: 'Exportieren…', onclick: () => openExport([path]) },
          { label: 'Speichern als', submenu: saveAsSubmenu([path]) },
          { label: Menu.revealLabel(), disabled: !api.isNative, onclick: () => api.reveal(path) }
        ]);
      });
      bindPane(pane);
      updateLabel(pane);
      return pane;
    });
    // nacheinander laden (schont NAS und Speicher)
    for (const pane of C.panes) {
      if (tok !== C.token) return;
      try { await loadPane(pane, tok); } catch (e) { pane.div.querySelector('.cmp-msg').textContent = 'Fehler: ' + e.message; }
    }
  }
  async function loadPane(pane, tok) {
    const f = byPath(pane.path);
    const sc = await api.readSidecar(pane.path);
    pane.s = P.normalize(sc.settings, f ? f.kind === 'raw' : false);
    const base = await api.loadPreview(pane.path, pane.s.lens);
    if (tok !== C.token) return;
    base.fullW = base.fullW || base.w; base.fullH = base.fullH || base.h;
    pane.s = P.normalize(sc.settings, base.isRaw);
    let img = base;
    if (pane.s.spots.length) { img = Object.assign({}, base, { data: Uint16Array.from(base.data) }); P.applySpots(img.data, img.w, img.h, 0, 0, base.data, base.w, base.h, pane.s.spots); }
    pane.img = img;
    pane.guides = P.buildGuides(base.data, base.w, base.h);
    setImg(pane.key, img, null, pane.guides);
    pane.canvas = await render(pane.key, img.w, img.h, pane.s, img.w / img.fullW, P.cropInSource(img.w, img.h, pane.s.geom));
    if (tok !== C.token) return;
    pane.div.querySelector('.cmp-msg').classList.add('hidden');
    draw(pane); scheduleDetail();
  }
  function close() {
    C.open = false; C.token++;
    for (const p of C.panes) { drop(p.key); drop(p.key + 'd'); }
    C.panes = [];
    $('#compare').innerHTML = '';
  }

  // ---------------------------------------------------------- Anzeige
  // Gemeinsamer Zustand: Zoom relativ zum Einpassen, Mitte normiert im Zuschnitt
  function geomOf(pane) {
    const im = pane.img, g = pane.s.geom, { W, H } = P.frameSize(im.w, im.h, g), c = g.crop;
    return { W, H, vr: { x: c.x * W, y: c.y * H, w: c.w * W, h: c.h * H } };
  }
  function draw(pane) {
    const cv = pane.cv, dpr = window.devicePixelRatio || 1;
    const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const ctx = cv.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h);
    if (!pane.img || !pane.canvas) return;
    const im = pane.img, { W, H, vr } = geomOf(pane), pad = 8 * dpr;
    const fit = Math.min((w - 2 * pad) / vr.w, (h - 2 * pad) / vr.h);
    const scale = fit * C.view.z;
    // Mitte (normiert im Zuschnitt) auf die Bildmitte legen
    let offX = w / 2 - (vr.x + C.view.u * vr.w - vr.x) * scale, offY = h / 2 - (C.view.v * vr.h) * scale;
    if (C.view.z <= 1.0001) { offX = (w - vr.w * scale) / 2; offY = (h - vr.h * scale) / 2; }
    pane.vt = { scale, offX, offY, vr, W, H, fit, dpr };
    ctx.save();
    ctx.translate(offX, offY); ctx.scale(scale, scale); ctx.translate(-vr.x, -vr.y);
    ctx.beginPath(); ctx.rect(vr.x, vr.y, vr.w, vr.h); ctx.clip();
    applyFrameTransform(ctx, im.w, im.h, pane.s.geom);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(pane.canvas, -im.w / 2, -im.h / 2, im.w, im.h);
    const D = pane.detail;
    if (D && D.canvas && scale > 1.05) ctx.drawImage(D.canvas, -im.w / 2 + D.rect.x * im.w, -im.h / 2 + D.rect.y * im.h, D.rect.w * im.w, D.rect.h * im.h);
    ctx.restore();
    const pct = Math.round(scale * im.w / im.fullW * 100);
    pane.zoomText = C.view.z <= 1.0001 ? '' : pct + ' %';
    updateLabel(pane);
  }
  function drawAll() { for (const p of C.panes) draw(p); }
  function updateLabel(pane) {
    const f = byPath(pane.path) || { name: pane.path.split(/[\\/]/).pop(), rating: 0, flag: 0 };
    const m = f.meta || (pane.img && pane.img.meta) || {};
    pane.label.innerHTML = `<b>${esc(f.name)}</b> <span class="st">${starsText(f.rating)}</span>` +
      (f.flag === 1 ? ' <span class="pk">⚑</span>' : f.flag === -1 ? ' <span class="rj">✕</span>' : '') +
      `<span class="ex">${esc(fmtExposure(m))}${pane.zoomText ? ' · ' + pane.zoomText : ''}</span>`;
  }
  function setActive(i) {
    C.active = i;
    C.panes.forEach((p, k) => p.div.classList.toggle('active', k === i));
    L.cur = C.paths[i]; L.sel = new Set(C.paths); renderLibRight();
  }

  // ---------------------------------------------------------- Zoom synchron
  function frameNormAt(pane, sx, sy) { // Bildschirm → normiert im Zuschnitt
    const v = pane.vt; if (!v) return [0.5, 0.5];
    const fx = (sx - v.offX) / v.scale + v.vr.x, fy = (sy - v.offY) / v.scale + v.vr.y;
    return [(fx - v.vr.x) / v.vr.w, (fy - v.vr.y) / v.vr.h];
  }
  function zoomAt(pane, sx, sy, nz) {
    const v = pane.vt; if (!v) return;
    const [u, w] = frameNormAt(pane, sx, sy);
    const max = Math.max(1, 4 / (v.fit * pane.img.w / pane.img.fullW));
    const z = Math.max(1, Math.min(max, nz));
    const cw = pane.cv.width, ch = pane.cv.height, scale = v.fit * z;
    // Punkt (u,w) soll unter (sx,sy) bleiben → neue Mitte
    C.view.z = z;
    C.view.u = u - (sx - cw / 2) / (scale * v.vr.w);
    C.view.v = w - (sy - ch / 2) / (scale * v.vr.h);
    if (z <= 1.0001) { C.view.u = 0.5; C.view.v = 0.5; }
    clampView(pane);
    drawAll(); scheduleDetail();
  }
  function clampView(pane) {
    const v = pane.vt; if (!v) return;
    const scale = v.fit * C.view.z, cw = pane.cv.width, ch = pane.cv.height;
    const hu = Math.min(0.5, cw / 2 / (scale * v.vr.w)), hv = Math.min(0.5, ch / 2 / (scale * v.vr.h));
    C.view.u = Math.max(hu, Math.min(1 - hu, C.view.u)); C.view.v = Math.max(hv, Math.min(1 - hv, C.view.v));
  }
  function bindPane(pane) {
    const cv = pane.cv;
    cv.addEventListener('wheel', (e) => {
      if (!pane.vt) return; e.preventDefault();
      const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      const steps = e.deltaMode === 1 ? e.deltaY / 3 : e.deltaY / 100;
      zoomAt(pane, (e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr, C.view.z * Math.pow(1.18, -Math.max(-4, Math.min(4, steps))));
    }, { passive: false });
    let drag = null;
    cv.addEventListener('mousedown', (e) => { if (e.button === 0 || e.button === 1) { e.preventDefault(); drag = { x: e.clientX, y: e.clientY, u: C.view.u, v: C.view.v, moved: false }; } });
    window.addEventListener('mousemove', (e) => {
      if (!drag || !pane.vt) return;
      const dpr = window.devicePixelRatio || 1, scale = pane.vt.fit * C.view.z;
      const dx = (e.clientX - drag.x) * dpr, dy = (e.clientY - drag.y) * dpr;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      if (!drag.moved || C.view.z <= 1.0001) return;
      C.view.u = drag.u - dx / (scale * pane.vt.vr.w); C.view.v = drag.v - dy / (scale * pane.vt.vr.h);
      clampView(pane); drawAll();
    });
    window.addEventListener('mouseup', (e) => {
      if (!drag) return;
      const d = drag; drag = null;
      if (d.moved) { scheduleDetail(); return; }
      if (e.target !== cv || !pane.vt) return;
      // Klick: Einpassen ↔ 100 %
      const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      if (C.view.z > 1.0001) { C.view = { z: 1, u: 0.5, v: 0.5 }; drawAll(); }
      else zoomAt(pane, (e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr, 1 / (pane.vt.fit * pane.img.w / pane.img.fullW));
    });
  }

  // ---------------------------------------------------------- volle Auflösung im Zoom
  let detTimer = null;
  function scheduleDetail() { clearTimeout(detTimer); detTimer = setTimeout(loadDetails, 260); }
  async function loadDetails() {
    const tok = C.token;
    for (const pane of C.panes) {
      if (tok !== C.token) return;
      const v = pane.vt; if (!v || v.scale <= 1.05 || !pane.img) { pane.detail = null; continue; }
      const im = pane.img, cw = pane.cv.width, ch = pane.cv.height;
      const map = P.frameToSourceFn(im.w, im.h, pane.s.geom), p = [0, 0];
      let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
      for (const [sx, sy] of [[0, 0], [cw, 0], [0, ch], [cw, ch]]) {
        const fx = (sx - v.offX) / v.scale + v.vr.x, fy = (sy - v.offY) / v.scale + v.vr.y;
        map(fx, fy, p); x0 = Math.min(x0, p[0] / im.w); x1 = Math.max(x1, p[0] / im.w); y0 = Math.min(y0, p[1] / im.h); y1 = Math.max(y1, p[1] / im.h);
      }
      const mx = (x1 - x0) * 0.1, my = (y1 - y0) * 0.1;
      const need = { x: Math.max(0, x0 - mx), y: Math.max(0, y0 - my) }; need.w = Math.min(1, x1 + mx) - need.x; need.h = Math.min(1, y1 + my) - need.y;
      const D = pane.detail;
      if (D && need.x >= D.rect.x && need.y >= D.rect.y && need.x + need.w <= D.rect.x + D.rect.w && need.y + need.h <= D.rect.y + D.rect.h && D.zoom >= C.view.z * 0.9) continue;
      const dpf = Math.min(1, v.scale * im.w / im.fullW * 1.1);
      const fullPx = Math.max(need.w * im.fullW, need.h * im.fullH);
      try {
        pane.div.querySelector('.cmp-msg').textContent = 'Lade Details…'; pane.div.querySelector('.cmp-msg').classList.remove('hidden');
        const reg = await api.loadRegion(pane.path, need, pane.s.lens, dpf >= 0.95 ? 0 : Math.ceil(fullPx * dpf), pane.s.spots);
        if (tok !== C.token) return;
        const k = reg.w / reg.cropW;
        setImg(pane.key + 'd', { w: reg.w, h: reg.h, isRaw: im.isRaw, data: reg.data }, { w: reg.fullW * k, h: reg.fullH * k, ox: reg.ox * k, oy: reg.oy * k }, pane.guides);
        const canvas = await render(pane.key + 'd', reg.w, reg.h, pane.s, k, P.cropInSource(reg.fullW * k, reg.fullH * k, pane.s.geom));
        if (tok !== C.token) return;
        pane.detail = { canvas, zoom: C.view.z, rect: { x: reg.ox / reg.fullW, y: reg.oy / reg.fullH, w: reg.cropW / reg.fullW, h: reg.cropH / reg.fullH } };
        draw(pane);
      } catch (e) { console.warn(e); }
      finally { pane.div.querySelector('.cmp-msg').classList.add('hidden'); }
    }
  }

  function onKey(e) {
    const k = e.key;
    if (k === 'Escape') { switchModule('library'); return true; }
    if (k === 'ArrowRight' || k === 'ArrowLeft') { e.preventDefault(); setActive((C.active + (k === 'ArrowRight' ? 1 : C.panes.length - 1)) % C.panes.length); return true; }
    if (k === 'Enter') { L.cur = C.paths[C.active]; switchModule('develop'); return true; }
    return false;
  }
  function refresh() { for (const p of C.panes) updateLabel(p); }
  function activePath() { return C.paths[C.active]; }
  window.addEventListener('resize', () => { if (C.open) drawAll(); });
  return { open, close, onKey, refresh, activePath, drawAll, _C: C };
})();
