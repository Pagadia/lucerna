/* Lucerna – Oberfläche: Grundgerüst, Bibliothek, Dialoge
 * © Daniel Grüssing */
'use strict';
const P = window.LucernaPipeline;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
}
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nf = (v, d = 0) => Number(v).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (v, d = 0) => (v > 0 ? '+' : '') + nf(v, d);

let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}
let busyCount = 0;
function busy(on, text) {
  busyCount = Math.max(0, busyCount + (on ? 1 : -1));
  const b = $('#busy'); b.textContent = text || 'Arbeite…';
  b.classList.toggle('hidden', busyCount === 0);
}

// ------------------------------------------------------------------ Zustand
const L = window.L = {
  settings: {}, presets: [], status: {},
  dir: null, folders: [], files: [], view: [],
  sel: new Set(), cur: null, anchor: null,
  module: 'library',
  clipboard: null,
  filters: { search: '', rating: 0, flag: 'all', type: 'all', edit: 'all', hidePair: true, sort: 'name', dir: 1,
    stack: false, stackGap: 2, lens: '', camera: '', fMin: '', fMax: '', isoMin: '', isoMax: '', dateFrom: '', dateTo: '' },
  expanded: new Set(), gridList: [], lastMove: null
};
const byPath = (p) => L.files.find((f) => f.path === p);

function fmtExposure(m) {
  if (!m) return '';
  const parts = [];
  if (m.iso) parts.push('ISO ' + m.iso);
  if (m.exposureTime) parts.push(m.exposureTime >= 1 ? nf(m.exposureTime, 1) + ' s' : '1/' + Math.round(1 / m.exposureTime) + ' s');
  if (m.fNumber) parts.push('f/' + nf(m.fNumber, 1));
  if (m.focalLength) parts.push(Math.round(m.focalLength) + ' mm');
  return parts.join(' · ');
}
function fmtDate(t) { return t ? new Date(t).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : ''; }
function fmtSize(b) { return b > 1e6 ? nf(b / 1e6, 1) + ' MB' : nf(b / 1e3, 0) + ' KB'; }
function starsText(n) { return n ? '★'.repeat(n) : ''; }

// ------------------------------------------------------------------ Ordner
async function openFolder(dir, keepSel) {
  if (!dir) return;
  busy(true, 'Lese Ordner…');
  try {
    const r = await api.listFolder(dir);
    L.dir = r.dir; L.parent = r.parent; L.folders = r.folders; L.files = r.files;
    L.files.forEach((f) => { f.thumbVer = String(f.mtime || 0); });
    if (!keepSel) { L.sel.clear(); L.cur = null; L.anchor = null; }
    const recent = [r.dir, ...(L.settings.recent || []).filter((d) => d !== r.dir)].slice(0, 8);
    L.settings.recent = recent; L.settings.lastFolder = r.dir;
    api.saveSettings({ recent, lastFolder: r.dir });
    renderFolders(); applyFilters();
    if (!L.cur && L.view.length) { L.cur = L.view[0].path; L.sel = new Set([L.cur]); L.anchor = L.cur; }
    renderGrid(); renderLibRight(); refreshMetaOptions();
    loadMetaInBackground(r.dir);
    if (L.module === 'develop') {
      if (L.cur) Dev.open(L.cur); else switchModule('library');
    }
  } catch (e) {
    toast('Ordner konnte nicht geöffnet werden: ' + e.message, 5000);
  } finally { busy(false); }
}

// Aufnahmedaten im Hintergrund nachladen (Ordner erscheint sofort)
let metaToken = 0;
async function loadMetaInBackground(dir) {
  const tok = ++metaToken;
  const todo = L.files.filter((f) => !f.meta);
  if (!todo.length) return;
  busy(true, 'Lese Aufnahmedaten…');
  try {
    for (let i = 0; i < todo.length; i += 48) {
      if (tok !== metaToken || L.dir !== dir) return;
      const chunk = todo.slice(i, i + 48);
      const res = await api.getMetaBatch(chunk.map((f) => f.path));
      for (const f of chunk) { const m = res[f.path]; if (m) { f.meta = m.meta; f.dateTaken = m.dateTaken; } }
      if (chunk.some((f) => f.path === L.cur)) renderLibRight();
    }
    refreshMetaOptions();
    if (L.filters.sort === 'date' || L.filters.stack || advActive()) { applyFilters(); renderGrid(); }
  } catch (e) { console.warn(e); } finally { busy(false); }
}
// Auswahllisten für Objektiv und Kamera aus den Aufnahmedaten füllen
function refreshMetaOptions() {
  const fill = (sel, values, cur) => {
    sel.innerHTML = ''; sel.append(el('option', { value: '' }, 'Alle'));
    for (const v of values) { const o = el('option', { value: v }, v); if (v === cur) o.selected = true; sel.append(o); }
  };
  const lenses = new Map(), cams = new Map();
  for (const f of L.files) if (f.meta) {
    if (f.meta.lens) lenses.set(f.meta.lens, (lenses.get(f.meta.lens) || 0) + 1);
    const c = [f.meta.make, f.meta.model].filter(Boolean).join(' '); if (c) cams.set(c, (cams.get(c) || 0) + 1);
  }
  fill($('#aLens'), Array.from(lenses.keys()).sort(), L.filters.lens);
  fill($('#aCamera'), Array.from(cams.keys()).sort(), L.filters.camera);
}

function renderFolders() {
  const crumbs = $('#crumbs'); crumbs.innerHTML = '';
  if (L.dir) {
    const sep = L.dir.includes('\\') ? '\\' : '/';
    const parts = L.dir.split(/[\\/]/).filter(Boolean);
    let acc = L.dir.startsWith('/') ? '/' : '';
    parts.forEach((p, i) => {
      acc = i === 0 && !L.dir.startsWith('/') ? p + sep : acc + (acc.endsWith(sep) ? '' : sep) + p;
      const target = acc;
      crumbs.append(el('span', { class: i === parts.length - 1 ? 'cur' : '', onclick: () => openFolder(target), title: target }, p));
      if (i < parts.length - 1) crumbs.append(document.createTextNode('›'));
    });
  }
  const sub = $('#subfolders'); sub.innerHTML = '';
  if (L.parent) sub.append(el('div', { class: 'item', onclick: () => openFolder(L.parent) }, '↰  Übergeordneter Ordner'));
  for (const f of L.folders) sub.append(el('div', { class: 'item', title: f.path, onclick: () => openFolder(f.path) }, '📁 ' + f.name));
  const fav = $('#favorites'); fav.innerHTML = '';
  const favs = L.settings.favorites || [];
  if (!favs.length) fav.append(el('div', { class: 'empty' }, 'noch keine'));
  for (const d of favs) {
    fav.append(el('div', { class: 'item' + (d === L.dir ? ' active' : ''), title: d, onclick: () => openFolder(d) },
      '★ ' + d.split(/[\\/]/).filter(Boolean).pop(),
      el('span', { class: 'x', title: 'Entfernen', onclick: (e) => { e.stopPropagation(); L.settings.favorites = favs.filter((x) => x !== d); api.saveSettings({ favorites: L.settings.favorites }); renderFolders(); } }, '✕')));
  }
  const rec = $('#recent'); rec.innerHTML = '';
  for (const d of (L.settings.recent || []).slice(0, 6)) {
    rec.append(el('div', { class: 'item' + (d === L.dir ? ' active' : ''), title: d, onclick: () => openFolder(d) }, d.split(/[\\/]/).filter(Boolean).pop() || d));
  }
}

// ------------------------------------------------------------------ Filter
function applyFilters() {
  const f = L.filters;
  const q = f.search.trim().toLowerCase();
  L.view = L.files.filter((x) => {
    if (q && !x.name.toLowerCase().includes(q)) return false;
    if (f.rating && (x.rating || 0) < f.rating) return false;
    if (f.flag === 'pick' && x.flag !== 1) return false;
    if (f.flag === 'norej' && x.flag === -1) return false;
    if (f.flag === 'rej' && x.flag !== -1) return false;
    if (f.type === 'raw' && x.kind !== 'raw') return false;
    if (f.type === 'jpeg' && !/^jpe?g?$/.test(x.ext) && x.ext !== 'jpe') return false;
    if (f.type === 'other' && (x.kind === 'raw' || /^(jpg|jpeg|jpe)$/.test(x.ext))) return false;
    if (f.edit === 'edited' && !x.edited) return false;
    if (f.edit === 'unedited' && x.edited) return false;
    if (f.hidePair && x.pairedWithRaw && f.type !== 'jpeg') return false;
    if (advActive()) {
      const m = x.meta; if (!m) return false;
      if (f.lens && m.lens !== f.lens) return false;
      if (f.camera && [m.make, m.model].filter(Boolean).join(' ') !== f.camera) return false;
      if (f.fMin !== '' && !(m.focalLength >= +f.fMin)) return false;
      if (f.fMax !== '' && !(m.focalLength <= +f.fMax)) return false;
      if (f.isoMin !== '' && !(m.iso >= +f.isoMin)) return false;
      if (f.isoMax !== '' && !(m.iso <= +f.isoMax)) return false;
      if (f.dateFrom && !(x.dateTaken >= new Date(f.dateFrom + 'T00:00:00').getTime())) return false;
      if (f.dateTo && !(x.dateTaken <= new Date(f.dateTo + 'T23:59:59').getTime())) return false;
    }
    return true;
  });
  const cmp = {
    name: (a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }),
    date: (a, b) => (a.dateTaken || 0) - (b.dateTaken || 0) || a.name.localeCompare(b.name, 'de', { numeric: true }),
    rating: (a, b) => (a.rating || 0) - (b.rating || 0) || a.name.localeCompare(b.name, 'de', { numeric: true }),
    type: (a, b) => a.ext.localeCompare(b.ext) || a.name.localeCompare(b.name, 'de', { numeric: true })
  }[f.sort];
  L.view.sort((a, b) => cmp(a, b) * f.dir);
  computeStacks();
  updateStatus();
}
function advActive() { const f = L.filters; return !!(f.lens || f.camera || f.fMin !== '' || f.fMax !== '' || f.isoMin !== '' || f.isoMax !== '' || f.dateFrom || f.dateTo); }
// Serienbilder: Fotos mit höchstens stackGap Sekunden Abstand zusammenfassen
function computeStacks() {
  for (const f of L.files) f._stack = null;
  if (!L.filters.stack) { L.gridList = L.view; return; }
  const byDate = L.view.slice().sort((a, b) => (a.dateTaken || 0) - (b.dateTaken || 0));
  const gap = (+L.filters.stackGap || 2) * 1000;
  let group = [];
  const flush = () => {
    if (group.length > 1) {
      const top = group.find((g) => g.flag === 1) || group.slice().sort((a, b) => (b.rating || 0) - (a.rating || 0))[0];
      const st = { id: group[0].path, size: group.length, top: top.path, members: group.map((g) => g.path) };
      group.forEach((g) => { g._stack = st; });
    }
    group = [];
  };
  for (const f of byDate) {
    const last = group[group.length - 1];
    if (last && f.meta && last.meta && (f.dateTaken - last.dateTaken) <= gap) group.push(f);
    else { flush(); group = [f]; }
  }
  flush();
  L.gridList = L.view.filter((f) => !f._stack || f._stack.top === f.path || L.expanded.has(f._stack.id));
}
function toggleStack(id) { if (L.expanded.has(id)) L.expanded.delete(id); else L.expanded.add(id); computeStacks(); renderGrid(); }
function updateStatus() {
  const t = $('#statusText');
  if (!L.dir) { t.textContent = 'Kein Ordner geöffnet'; return; }
  const n = L.files.length, v = L.view.length, s = L.sel.size;
  const stacks = new Set(L.view.filter((f) => f._stack).map((f) => f._stack.id)).size;
  t.textContent = `${n} Foto${n === 1 ? '' : 's'}` + (v !== n ? ` · ${v} angezeigt` : '') + (stacks ? ` · ${stacks} Serien` : '') + (s > 1 ? ` · ${s} ausgewählt` : '');
}
function bindFilters() {
  const map = { fSearch: 'search', fRating: 'rating', fFlag: 'flag', fType: 'type', fEdit: 'edit', fSort: 'sort' };
  for (const [id, k] of Object.entries(map)) {
    $('#' + id).addEventListener('input', (e) => {
      L.filters[k] = k === 'rating' ? +e.target.value : e.target.value;
      applyFilters(); renderGrid(); if (L.module === 'develop') Dev.renderFilmstrip();
    });
  }
  $('#fHidePair').addEventListener('change', (e) => { L.filters.hidePair = e.target.checked; applyFilters(); renderGrid(); });
  $('#fStack').addEventListener('change', (e) => { L.filters.stack = e.target.checked; L.expanded.clear(); applyFilters(); renderGrid(); api.saveSettings({ stack: e.target.checked }); });
  $('#fStackGap').addEventListener('change', (e) => { L.filters.stackGap = +e.target.value; applyFilters(); renderGrid(); api.saveSettings({ stackGap: +e.target.value }); });
  const adv = { aLens: 'lens', aCamera: 'camera', aFMin: 'fMin', aFMax: 'fMax', aIsoMin: 'isoMin', aIsoMax: 'isoMax', aFrom: 'dateFrom', aTo: 'dateTo' };
  for (const [id, k] of Object.entries(adv)) $('#' + id).addEventListener('input', (e) => { L.filters[k] = e.target.value; applyFilters(); renderGrid(); if (L.module === 'develop') Dev.renderFilmstrip(); });
  $('#btnAdvReset').addEventListener('click', () => {
    for (const [id, k] of Object.entries(adv)) { L.filters[k] = ''; $('#' + id).value = ''; }
    applyFilters(); renderGrid();
  });
  $('#fSortDir').addEventListener('click', (e) => { L.filters.dir *= -1; e.target.textContent = L.filters.dir > 0 ? '↑' : '↓'; applyFilters(); renderGrid(); });
  $('#btnFilterReset').addEventListener('click', () => {
    Object.assign(L.filters, { search: '', rating: 0, flag: 'all', type: 'all', edit: 'all', hidePair: true });
    $('#fSearch').value = ''; $('#fRating').value = '0'; $('#fFlag').value = 'all'; $('#fType').value = 'all'; $('#fEdit').value = 'all'; $('#fHidePair').checked = true;
    applyFilters(); renderGrid();
  });
}

// ------------------------------------------------------------------ Raster
let thumbObserver;
function thumbSrc(f) { return api.thumbUrl(f.path, f.thumbVer); }
function renderGrid() {
  const g = $('#grid');
  g.innerHTML = '';
  if (thumbObserver) thumbObserver.disconnect();
  thumbObserver = new IntersectionObserver((ents) => {
    for (const e of ents) if (e.isIntersecting) {
      const img = e.target; if (img.dataset.src) { img.src = img.dataset.src; delete img.dataset.src; }
      thumbObserver.unobserve(img);
    }
  }, { root: g, rootMargin: '600px' });
  if (!L.dir) {
    g.append(el('div', { class: 'grid-empty' }, el('b', null, 'Willkommen bei Lucerna'), 'Öffne links einen Ordner mit deinen Fotos (RAW, JPEG, PNG, TIFF, WebP …).', el('br'), el('br'),
      el('button', { class: 'primary', onclick: pickAndOpen }, 'Ordner öffnen…')));
    return;
  }
  if (!L.gridList.length) {
    g.append(el('div', { class: 'grid-empty' }, el('b', null, L.files.length ? 'Keine Fotos für diesen Filter' : 'Keine Fotos in diesem Ordner'),
      L.files.length ? 'Passe die Filter links an.' : (L.folders.length ? 'Unterordner findest du links.' : '')));
    return;
  }
  const frag = document.createDocumentFragment();
  for (const f of L.gridList) frag.append(makeCell(f));
  g.append(frag);
  updateSelectionClasses();
}
function makeCell(f) {
  const img = el('img', { draggable: 'false', alt: '' });
  img.dataset.src = thumbSrc(f);
  img.onerror = () => { img.replaceWith(el('div', { class: 'ph', title: 'Vorschau nicht verfügbar' })); };
  const st = f._stack;
  const inStack = st && L.expanded.has(st.id);
  const c = el('div', { class: 'cell' + (f.flag === -1 ? ' rej' : '') + (inStack ? ' in-stack' : ''), dataset: { path: f.path } },
    st && (st.top === f.path || inStack) && st.top === f.path ? el('span', { class: 'badge stack', title: inStack ? 'Serie zuklappen (S)' : 'Serie mit ' + st.size + ' Fotos aufklappen (S)', onclick: (e) => { e.stopPropagation(); toggleStack(st.id); } }, (inStack ? '▾ ' : '▸ ') + st.size) : null,
    img,
    el('span', { class: 'badge type' + (f.kind === 'raw' ? ' raw' : '') }, f.ext.toUpperCase()),
    f.edited ? el('span', { class: 'badge ed', title: 'bearbeitet' }, '✎') : null,
    f.flag ? el('span', { class: 'badge flag ' + (f.flag === 1 ? 'pick' : 'rej') }, f.flag === 1 ? '⚑' : '✕') : null,
    el('div', { class: 'meta' }, el('span', { class: 'nm' }, f.name), el('span', { class: 'st' }, starsText(f.rating))));
  thumbObserver.observe(img);
  return c;
}
function refreshCell(f) {
  const old = $(`#grid .cell[data-path="${CSS.escape(f.path)}"]`);
  if (old) { const n = makeCell(f); old.replaceWith(n); updateSelectionClasses(); }
  Dev.refreshFilm(f);
}
function updateSelectionClasses() {
  for (const c of $$('#grid .cell')) {
    c.classList.toggle('sel', L.sel.has(c.dataset.path));
    c.classList.toggle('cur', c.dataset.path === L.cur);
  }
  updateStatus();
}
function setCurrent(p, mode) { // mode: 'single' | 'toggle' | 'range'
  if (!p) return;
  if (mode === 'toggle') { if (L.sel.has(p) && L.sel.size > 1) L.sel.delete(p); else L.sel.add(p); L.anchor = p; }
  else if (mode === 'range' && L.anchor) {
    const a = L.gridList.findIndex((f) => f.path === L.anchor), b = L.gridList.findIndex((f) => f.path === p);
    L.sel = new Set(L.gridList.slice(Math.min(a, b), Math.max(a, b) + 1).map((f) => f.path));
  } else { L.sel = new Set([p]); L.anchor = p; }
  L.cur = p;
  updateSelectionClasses(); renderLibRight();
  const c = $(`#grid .cell[data-path="${CSS.escape(p)}"]`);
  if (c && L.module === 'library') c.scrollIntoView({ block: 'nearest' });
}
function gridColumns() {
  const cells = $$('#grid .cell'); if (cells.length < 2) return 1;
  const top = cells[0].offsetTop; let n = 0;
  for (const c of cells) { if (c.offsetTop !== top) break; n++; }
  return n || 1;
}
function bindGrid() {
  const g = $('#grid');
  g.addEventListener('click', (e) => {
    const c = e.target.closest('.cell'); if (!c) return;
    setCurrent(c.dataset.path, e.ctrlKey || e.metaKey ? 'toggle' : e.shiftKey ? 'range' : 'single');
  });
  g.addEventListener('dblclick', (e) => { const c = e.target.closest('.cell'); if (c) { L.cur = c.dataset.path; switchModule('develop'); } });
  $('#thumbSize').addEventListener('input', (e) => { g.style.setProperty('--ts', e.target.value + 'px'); L.settings.thumbSize = +e.target.value; });
  $('#thumbSize').addEventListener('change', () => api.saveSettings({ thumbSize: L.settings.thumbSize }));
}

// ------------------------------------------------------------------ Bewertung / Markierung
async function setMeta(paths, patch) {
  for (const p of paths) {
    const f = byPath(p); if (!f) continue;
    Object.assign(f, patch);
    try { await api.writeSidecar(p, patch); } catch (e) { toast('Speichern fehlgeschlagen: ' + e.message, 4000); }
    refreshCell(f);
  }
  renderLibRight();
  if (L.module === 'develop') Dev.updateTitle();
  if (L.module === 'compare') Cmp.refresh();
  const need = L.filters.rating || L.filters.flag !== 'all';
  if (need) { applyFilters(); }
}
function targetPaths() {
  if (L.module === 'compare') return [Cmp.activePath()].filter(Boolean);
  return L.module === 'develop' ? (L.cur ? [L.cur] : []) : Array.from(L.sel);
}

// ------------------------------------------------------------------ Bibliothek rechts
function renderLibRight() {
  const f = byPath(L.cur);
  const stars = $('#rateStars'); stars.innerHTML = '';
  for (let i = 1; i <= 5; i++) {
    stars.append(el('span', { class: f && f.rating >= i ? 'on' : '', title: i + ' Stern' + (i > 1 ? 'e' : ''),
      onclick: () => setMeta(targetPaths(), { rating: f && f.rating === i && L.sel.size <= 1 ? 0 : i }) }, '★'));
  }
  $$('.flagbtn').forEach((b) => b.classList.toggle('on', !!f && f.flag === +b.dataset.flag && f.flag !== 0));
  const info = $('#info'); info.innerHTML = '';
  if (!f) { info.append(el('dd', { style: 'grid-column:1/-1;color:#777' }, 'Kein Foto ausgewählt')); return; }
  const m = f.meta || {};
  const rows0 = [
    ['Datei', f.name], ['Typ', f.kind === 'raw' ? 'RAW (' + f.ext.toUpperCase() + ')' : f.ext.toUpperCase()],
    ['Kamera', [m.make, m.model].filter(Boolean).join(' ')], ['Objektiv', m.lens], ['Aufnahme', fmtExposure(m)],
    ['Datum', m.dateTaken ? fmtDate(f.dateTaken) : ''], ['Größe', f.size ? fmtSize(f.size) : ''],
    ['Bearbeitet', f.edited ? 'ja' : 'nein'], ['Ordner', L.dir]
  ];
  for (const [k, v] of rows0) if (v) info.append(el('dt', null, k), el('dd', null, v));
  if (L.sel.size > 1) info.append(el('dt', null, 'Auswahl'), el('dd', null, L.sel.size + ' Fotos'));
}

async function applyToPaths(paths, fn, label) {
  if (!paths.length) return;
  busy(true, label || 'Übertrage…');
  try {
    for (const p of paths) {
      const f = byPath(p); if (!f) continue;
      const sc = await api.readSidecar(p);
      const isRaw = f.kind === 'raw';
      const next = fn(P.normalize(sc.settings, isRaw), isRaw);
      await api.writeSidecar(p, { settings: next });
      f.edited = !P.isDefault(next, isRaw);
      if (L.module === 'develop' && p === L.cur) Dev.replaceSettings(next, label);
      else ThumbQueue.add(f, next);
      refreshCell(f);
    }
  } finally { busy(false); }
  renderLibRight();
}

// Hintergrund-Erzeugung bearbeiteter Miniaturen
const ThumbQueue = {
  q: [], running: false,
  add(f, settings) { this.q = this.q.filter((x) => x.f !== f); this.q.push({ f, settings }); this.run(); },
  async run() {
    if (this.running) return; this.running = true;
    while (this.q.length) {
      const { f, settings } = this.q.shift();
      try {
        if (P.isDefault(settings, f.kind === 'raw')) { f.thumbVer = 'o' + Date.now(); refreshCell(f); continue; }
        const img = await api.loadPreview(f.path, P.normalize(settings, f.kind === 'raw').lens);
        const url = renderThumbDataUrl(img, settings);
        await api.saveEditedThumb(f.path, url);
        f.thumbVer = 'e' + Date.now(); refreshCell(f);
      } catch (e) { console.warn('Miniatur', e); }
      await sleep(10);
    }
    this.running = false;
  }
};
function downscale16(img, long) {
  const sc = Math.min(1, long / Math.max(img.w, img.h));
  if (sc >= 1) return img;
  const w = Math.max(1, Math.round(img.w * sc)), h = Math.max(1, Math.round(img.h * sc));
  const out = new Uint16Array(w * h * 3), f = 1 / sc, d = img.data;
  const n = Math.max(1, Math.floor(f));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, c = 0;
    const sy = Math.floor(y * f), sx = Math.floor(x * f);
    for (let yy = 0; yy < n; yy++) { const ry = Math.min(img.h - 1, sy + yy); for (let xx = 0; xx < n; xx++) { const i = (ry * img.w + Math.min(img.w - 1, sx + xx)) * 3; r += d[i]; g += d[i + 1]; b += d[i + 2]; c++; } }
    const j = (y * w + x) * 3; out[j] = r / c; out[j + 1] = g / c; out[j + 2] = b / c;
  }
  return Object.assign({}, img, { w, h, data: out });
}
function renderThumbDataUrl(img, settings) {
  const sm = downscale16(img, 700);
  const s = P.normalize(settings, img.isRaw);
  if (s.spots.length) { if (sm === img) sm.data = Uint16Array.from(img.data); P.applySpots(sm.data, sm.w, sm.h, 0, 0, sm.data, sm.w, sm.h, s.spots); }
  const guides = P.buildGuides(sm.data, sm.w, sm.h);
  const r = P.render(sm.data, sm.w, sm.h, img.isRaw, s, guides, { out: 'rgba8', scale: sm.w / 6000, crop: P.cropInSource(sm.w, sm.h, s.geom) });
  const src = document.createElement('canvas'); src.width = sm.w; src.height = sm.h;
  src.getContext('2d').putImageData(new ImageData(r.data, sm.w, sm.h), 0, 0);
  return framedDataUrl(src, sm.w, sm.h, s.geom, 420);
}
// Zeichnet ein bearbeitetes Bild mit Drehung/Zuschnitt in eine Miniatur
function framedDataUrl(srcCanvas, sw, sh, geom, long) {
  const { W, H } = P.frameSize(sw, sh, geom);
  const c = geom.crop, cw = c.w * W, ch = c.h * H;
  const sc = Math.min(long / Math.max(cw, ch), 1);
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(cw * sc)); out.height = Math.max(1, Math.round(ch * sc));
  const ctx = out.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.scale(sc, sc); ctx.translate(-c.x * W, -c.y * H);
  applyFrameTransform(ctx, sw, sh, geom);
  ctx.drawImage(srcCanvas, -sw / 2, -sh / 2);
  return out.toDataURL('image/jpeg', 0.86);
}
// Rahmen-Koordinaten → Canvas: Mitte, Ausrichten, Abdecken, 90°-Drehung, Spiegeln
function applyFrameTransform(ctx, sw, sh, geom) {
  const { W, H } = P.frameSize(sw, sh, geom);
  ctx.translate(W / 2, H / 2);
  ctx.rotate(geom.angle * Math.PI / 180);
  const s = P.coverScale(W, H, geom.angle); ctx.scale(s, s);
  ctx.rotate(geom.rot * Math.PI / 180);
  if (geom.flip) ctx.scale(-1, 1);
}

// ------------------------------------------------------------------ Module
function openCompare() {
  const order = L.gridList.length ? L.gridList : L.view;
  let paths = order.filter((f) => L.sel.has(f.path)).map((f) => f.path);
  // eine eingeklappte Serie gewählt → ihre Fotos vergleichen
  if (paths.length === 1) { const f = byPath(paths[0]); if (f && f._stack) paths = f._stack.members; }
  if (paths.length < 2) { toast('Für den Vergleich 2–4 Fotos markieren (Strg- oder Umschalt-Klick) oder eine Serie wählen.', 3500); return; }
  if (paths.length > 4) toast('Es werden die ersten 4 markierten Fotos verglichen.');
  L.comparePaths = paths.slice(0, 4);
  switchModule('compare');
}
function switchModule(m) {
  if (m === 'develop' && !L.cur) { toast('Bitte zuerst ein Foto auswählen.'); return; }
  if (m === 'compare' && !(L.comparePaths && L.comparePaths.length > 1)) { openCompare(); return; }
  if (L.module === 'develop' && m !== 'develop') Dev.close();
  if (L.module === 'compare' && m !== 'compare') Cmp.close();
  L.module = m;
  $$('.modules button').forEach((b) => b.classList.toggle('active', b.dataset.mod === m));
  $('#grid').classList.toggle('hidden', m !== 'library');
  $('#develop').classList.toggle('hidden', m !== 'develop');
  $('#compare').classList.toggle('hidden', m !== 'compare');
  $('#libLeft').classList.toggle('hidden', m === 'develop');
  $('#devLeft').classList.toggle('hidden', m !== 'develop');
  $('#libRight').classList.toggle('hidden', m === 'develop');
  $('#devRight').classList.toggle('hidden', m !== 'develop');
  $('#sizeCtl').classList.toggle('hidden', m !== 'library');
  if (m === 'develop') Dev.open(L.cur);
  else if (m === 'compare') { Cmp.open(L.comparePaths); L.comparePaths = null; }
  else { updateSelectionClasses(); renderLibRight(); const c = $(`#grid .cell[data-path="${CSS.escape(L.cur || '')}"]`); if (c) c.scrollIntoView({ block: 'nearest' }); $('#grid').focus(); }
}

// ------------------------------------------------------------------ Dialoge
function modal(title, body, buttons, opts = {}) {
  const wrap = $('#modalWrap'), m = $('#modal');
  m.innerHTML = '';
  m.style.width = opts.width || '';
  const close = () => { wrap.classList.add('hidden'); document.removeEventListener('keydown', onKey, true); };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); if (!opts.locked) close(); }
    if (e.key === 'Enter' && opts.enter && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); e.stopPropagation(); opts.enter(close); }
  };
  document.addEventListener('keydown', onKey, true);
  const foot = el('div', { class: 'mf' });
  for (const b of buttons || []) foot.append(el('button', { class: b.primary ? 'primary' : '', onclick: () => b.onclick ? b.onclick(close) : close() }, b.label));
  m.append(el('h2', null, title), el('div', { class: 'mb' }, body), foot);
  wrap.classList.remove('hidden');
  wrap.onclick = (e) => { if (e.target === wrap && !opts.locked) close(); };
  const first = m.querySelector('input:not([type=hidden]):not([type=radio]):not([type=checkbox]), select');
  if (first && opts.focus !== false) setTimeout(() => first.focus(), 30);
  return { close, root: m, foot };
}

const GROUP_LABELS = { weissabgleich: 'Weißabgleich', ton: 'Belichtung & Ton', praesenz: 'Präsenz (Klarheit, Farbe, S/W)', kurve: 'Gradationskurve', farbe: 'Farbmischer (HSL)', details: 'Schärfen', rauschen: 'Rauschreduzierung', effekte: 'Vignettierung', objektiv: 'Objektivkorrektur', negativ: 'Negativ umwandeln (Filmmaske)', reparatur: 'Retusche', geometrie: 'Zuschnitt, Drehung & Perspektive', masken: 'Einstellungsebenen (Masken)', ebenen: 'Text- und Bildebenen' };
function chooseGroups(title, defaults, cb) {
  const boxes = {};
  const body = el('div', null, el('p', { class: 'note' }, 'Welche Einstellungen sollen übernommen werden?'),
    el('div', { class: 'cols' }, Object.entries(GROUP_LABELS).map(([k, lab]) => {
      const cb = el('input', { type: 'checkbox' }); cb.checked = defaults.includes(k); boxes[k] = cb;
      return el('label', { class: 'check' }, cb, lab);
    })));
  modal(title, body, [
    { label: 'Abbrechen' },
    { label: 'Übernehmen', primary: true, onclick: (close) => { close(); cb(Object.keys(boxes).filter((k) => boxes[k].checked)); } }
  ], { enter: (close) => { close(); cb(Object.keys(boxes).filter((k) => boxes[k].checked)); } });
}
function copySettings(settings, isRaw) {
  const norm = P.normalize(settings, isRaw);
  const defs = ['weissabgleich', 'ton', 'praesenz', 'kurve', 'farbe', 'details', 'rauschen', 'effekte', 'objektiv'];
  if (P.negActive(norm.lens.neg)) defs.push('negativ');
  chooseGroups('Einstellungen kopieren', defs, (groups) => {
    L.clipboard = { settings: JSON.parse(JSON.stringify(norm)), groups };
    toast('Einstellungen kopiert (' + groups.length + ' Bereiche)');
  });
}
function mergeGroups(target, src, groups) {
  const out = JSON.parse(JSON.stringify(target));
  const keepPersp = out.lens && out.lens.persp, keepNeg = out.lens && out.lens.neg;
  for (const g of groups) for (const k of P.GROUPS[g]) out[k] = JSON.parse(JSON.stringify(src[k]));
  // Perspektive gehört zur Geometrie, nicht zur Objektivkorrektur
  if (out.lens && groups.includes('objektiv') && !groups.includes('geometrie')) out.lens.persp = keepPersp ? JSON.parse(JSON.stringify(keepPersp)) : undefined;
  if (groups.includes('geometrie') && !groups.includes('objektiv') && src.lens) out.lens = Object.assign({}, out.lens || {}, { persp: JSON.parse(JSON.stringify(src.lens.persp || null)) });
  // Negativ-Umwandlung steckt in lens.neg, ist aber ein eigener Bereich
  if (out.lens && groups.includes('objektiv') && !groups.includes('negativ')) out.lens.neg = keepNeg ? JSON.parse(JSON.stringify(keepNeg)) : undefined;
  if (groups.includes('negativ') && src.lens) out.lens = Object.assign({}, out.lens || {}, { neg: JSON.parse(JSON.stringify(src.lens.neg || null)) });
  return out;
}
function pasteTo(paths) {
  if (!L.clipboard) { toast('Noch nichts kopiert.'); return; }
  const { settings, groups } = L.clipboard;
  applyToPaths(paths, (cur) => mergeGroups(cur, settings, groups), 'Einstellungen einfügen');
}
function applyPresetTo(paths, preset) {
  applyToPaths(paths, (cur, isRaw) => {
    const base = P.normalize(cur, isRaw);
    // Vorgaben setzen ihre Werte; nicht genannte Ton-/Farbwerte werden auf Standard gesetzt (Zuschnitt bleibt)
    const d = P.defaults(isRaw);
    const out = Object.assign({}, d, { geom: base.geom, lens: base.lens, masks: base.masks, spots: base.spots, curve: base.curve, hsl: base.hsl }, preset.settings);
    if (!('sharpen' in preset.settings)) { out.sharpen = base.sharpen; out.sharpenRadius = base.sharpenRadius; }
    if (!('nrColor' in preset.settings)) { out.nrColor = base.nrColor; out.nrLuma = base.nrLuma; }
    return out;
  }, 'Vorgabe „' + preset.name + '“');
}

// ---- Export
async function openExport(paths) {
  paths = (paths || []).filter(Boolean);
  if (!paths.length) { toast('Keine Fotos ausgewählt.'); return; }
  if (L.module === 'develop') await Dev.flush();
  const d = Object.assign({ format: 'jpeg', quality: 90, resizeMode: 'none', resizeValue: 2048, target: 'subfolder', subfolder: 'Export', folder: '', naming: 'original', suffix: '_bearbeitet', customName: 'Bild', metadata: 'all', outputSharpen: true, png16: false }, L.settings.export || {});
  const radio = (name, value, label, extra) => {
    const r = el('input', { type: 'radio', name, value }); r.checked = d[name] === value;
    return el('label', { class: 'radio' }, r, label, extra || null);
  };
  const q = el('input', { type: 'range', min: 40, max: 100, value: d.quality });
  const qv = el('span', { style: 'width:34px;text-align:right' }, d.quality);
  q.oninput = () => (qv.textContent = q.value);
  const fmt = el('select', null, ['jpeg:JPEG (empfohlen)', 'tiff:TIFF 16 Bit (verlustfrei)', 'png:PNG', 'webp:WebP'].map((s) => { const [v, t] = s.split(':'); const o = el('option', { value: v }, t); if (v === d.format) o.selected = true; return o; }));
  const rv = el('input', { type: 'number', min: 100, max: 20000, value: d.resizeValue, style: 'width:90px' });
  const rmode = el('select', null, [['none', 'Originalgröße'], ['long', 'Lange Kante (px)'], ['short', 'Kurze Kante (px)'], ['mp', 'Megapixel']].map(([v, t]) => { const o = el('option', { value: v }, t); if (v === d.resizeMode) o.selected = true; return o; }));
  const sub = el('input', { type: 'text', value: d.subfolder });
  const folderLbl = el('span', { class: 'path', style: 'flex:1;margin:0' }, d.folder || 'kein Ordner gewählt');
  const suffix = el('input', { type: 'text', value: d.suffix });
  const custom = el('input', { type: 'text', value: d.customName });
  const osharp = el('input', { type: 'checkbox' }); osharp.checked = d.outputSharpen;
  const meta = el('input', { type: 'checkbox' }); meta.checked = d.metadata !== 'none';
  const png16 = el('input', { type: 'checkbox' }); png16.checked = d.png16;
  let folder = d.folder;
  const qRow = el('div', { class: 'row gap', style: 'margin:8px 0' }, 'Qualität', q, qv);
  const png16Row = el('label', { class: 'check' }, png16, 'PNG mit 16 Bit pro Kanal');
  const rvRow = el('span', null, rv);
  const sync = () => {
    qRow.classList.toggle('hidden', !['jpeg', 'webp'].includes(fmt.value));
    png16Row.classList.toggle('hidden', fmt.value !== 'png');
    rvRow.classList.toggle('hidden', rmode.value === 'none');
    rv.step = rmode.value === 'mp' ? '1' : '10';
  };
  fmt.onchange = sync; rmode.onchange = () => { if (rmode.value === 'mp' && rv.value > 200) rv.value = 12; if (rmode.value !== 'mp' && rv.value < 100) rv.value = 2048; sync(); };
  const quick = el('div', { class: 'quick' },
    el('button', { onclick: () => { fmt.value = 'jpeg'; q.value = 85; qv.textContent = 85; rmode.value = 'long'; rv.value = 2048; sync(); } }, 'Web (2048 px)'),
    el('button', { onclick: () => { fmt.value = 'jpeg'; q.value = 85; qv.textContent = 85; rmode.value = 'long'; rv.value = 1080; sync(); } }, 'Social Media (1080 px)'),
    el('button', { onclick: () => { fmt.value = 'jpeg'; q.value = 95; qv.textContent = 95; rmode.value = 'none'; sync(); } }, 'Volle Größe JPEG'),
    el('button', { onclick: () => { fmt.value = 'tiff'; rmode.value = 'none'; sync(); } }, 'Druck / Archiv (TIFF)'));
  const presetSel = el('select', { style: 'flex:1' }, el('option', { value: '' }, '– Vorlage wählen –'), exportPresets().map((p, i) => el('option', { value: i }, p.name + (p.builtin ? '' : ' (eigene)'))));
  const applyOpts = (o) => {
    if (o.format) fmt.value = o.format; if (o.quality) { q.value = o.quality; qv.textContent = o.quality; }
    if (o.resizeMode) rmode.value = o.resizeMode; if (o.resizeValue) rv.value = o.resizeValue;
    if (o.outputSharpen != null) osharp.checked = o.outputSharpen; if (o.metadata) meta.checked = o.metadata !== 'none';
    if (o.target) { const r = $(`input[name=target][value=${o.target}]`); if (r) r.checked = true; }
    if (o.subfolder) sub.value = o.subfolder; if (o.folder) { folder = o.folder; folderLbl.textContent = o.folder; }
    if (o.naming) { const r = $(`input[name=naming][value=${o.naming}]`); if (r) r.checked = true; }
    if (o.suffix != null) suffix.value = o.suffix; if (o.customName) custom.value = o.customName; if (o.png16 != null) png16.checked = o.png16;
    sync();
  };
  presetSel.onchange = () => { const p = exportPresets()[+presetSel.value]; if (p) applyOpts(p.opts); };
  const presetRow = el('div', { class: 'row gap', style: 'margin-bottom:10px' }, presetSel,
    el('button', { title: 'Aktuelle Einstellungen als Vorlage speichern', onclick: () => {
      const nm = el('input', { type: 'text', placeholder: 'z. B. Druck A3, Familie per Mail' });
      const sv = (close2) => { const n = nm.value.trim(); if (!n) return; const list = (L.settings.exportPresets || []).filter((x) => x.name !== n); list.push({ name: n, opts: collect() }); L.settings.exportPresets = list; api.saveSettings({ exportPresets: list }); close2(); openExport(paths); toast('Vorlage „' + n + '“ gespeichert'); renderQuickExport(); };
      modal('Export-Vorlage speichern', el('label', { class: 'field' }, 'Name', nm), [{ label: 'Abbrechen', onclick: (c2) => { c2(); openExport(paths); } }, { label: 'Speichern', primary: true, onclick: sv }], { enter: sv });
    } }, 'Als Vorlage…'),
    el('button', { title: 'Gewählte eigene Vorlage löschen', onclick: () => {
      const p = exportPresets()[+presetSel.value]; if (!p || p.builtin) { toast('Nur eigene Vorlagen können gelöscht werden.'); return; }
      L.settings.exportPresets = (L.settings.exportPresets || []).filter((x) => x.name !== p.name); api.saveSettings({ exportPresets: L.settings.exportPresets });
      presetSel.querySelector(`option[value="${presetSel.value}"]`).remove(); presetSel.value = ''; renderQuickExport();
    } }, '✕'));
  const body = el('div', null,
    presetRow,
    el('p', { class: 'note', style: 'margin-top:0' }, paths.length === 1 ? `Exportiere „${byPath(paths[0]) ? byPath(paths[0]).name : paths[0]}“` : `Exportiere ${paths.length} Fotos`),
    el('fieldset', null, el('legend', null, 'Speicherort'),
      radio('target', 'subfolder', 'Unterordner im Fotoordner:', sub),
      radio('target', 'same', 'Im selben Ordner wie das Original'),
      radio('target', 'folder', 'Anderer Ordner:'),
      el('div', { class: 'row gap', style: 'margin:0 0 8px 22px' }, folderLbl, el('button', { onclick: async () => { const f = await api.pickFolder('Zielordner wählen'); if (f) { folder = f; folderLbl.textContent = f; $('input[name=target][value=folder]').checked = true; } } }, 'Wählen…'))),
    el('fieldset', null, el('legend', null, 'Dateiname'),
      radio('naming', 'original', 'Wie das Original (z. B. DSC01234.jpg)'),
      radio('naming', 'suffix', 'Original mit Zusatz:', suffix),
      radio('naming', 'custom', 'Eigener Name + Nummer:', custom)),
    el('fieldset', null, el('legend', null, 'Format & Größe'),
      el('label', { class: 'field' }, 'Dateiformat', fmt), qRow, png16Row,
      el('div', { class: 'row gap', style: 'margin:4px 0 8px' }, rmode, rvRow),
      el('label', { class: 'check' }, osharp, 'Beim Verkleinern leicht nachschärfen'),
      el('label', { class: 'check' }, meta, 'Aufnahmedaten (EXIF) übernehmen')));
  sync();
  const collect = () => ({
    format: fmt.value, quality: +q.value, resizeMode: rmode.value, resizeValue: +rv.value,
    target: ($('input[name=target]:checked') || {}).value || 'subfolder', subfolder: sub.value.trim() || 'Export', folder,
    naming: ($('input[name=naming]:checked') || {}).value || 'original', suffix: suffix.value, customName: custom.value.trim() || 'Bild',
    metadata: meta.checked ? 'all' : 'none', outputSharpen: osharp.checked, png16: png16.checked
  });
  modal('Exportieren', body, [
    { label: 'Abbrechen' },
    { label: 'Exportieren', primary: true, onclick: (close) => {
      const o = collect();
      if (o.target === 'folder' && !o.folder) { toast('Bitte einen Zielordner wählen.'); return; }
      L.settings.export = o; api.saveSettings({ export: o });
      close(); runExport(paths, o);
    } }
  ], { width: '560px' });
}

async function runExport(paths, o) {
  const items = paths.map((p) => ({ path: p, settings: L.module === 'develop' && p === L.cur ? Dev.currentSettings() : undefined }));
  const bar = el('div', { class: 'progress' }, el('div'));
  const line = el('div', { class: 'note' }, 'Starte…');
  const log = el('div', { class: 'note', style: 'max-height:160px;overflow:auto;margin-top:8px' });
  const dlg = modal('Export läuft', el('div', null, line, bar, log), [], { locked: true, width: '520px' });
  const phases = { laden: 'Lade', bearbeiten: 'Bearbeite', ebenen: 'Setze Ebenen ein', speichern: 'Speichere', fertig: 'Fertig', fehler: 'Fehler' };
  const onProg = (p) => {
    const name = (byPath(p.file) || {}).name || p.file;
    line.textContent = `${phases[p.phase] || p.phase}: ${name} (${p.index + 1} von ${p.total})`;
    const frac = (p.index + ({ laden: 0.1, bearbeiten: 0.4, ebenen: 0.7, speichern: 0.8, fertig: 1, fehler: 1 }[p.phase] || 0)) / p.total;
    bar.firstChild.style.width = (frac * 100).toFixed(1) + '%';
    if (p.phase === 'fertig') log.append(el('div', { class: 'okline' }, '✓ ' + name));
    if (p.phase === 'fertig' && p.warnings) for (const w of p.warnings) log.append(el('div', { class: 'errline' }, '⚠ ' + name + ': ' + w));
    if (p.phase === 'fehler') log.append(el('div', { class: 'errline' }, '✕ ' + name + ': ' + p.error));
  };
  exportListener = onProg;
  try {
    const exportOpt = Object.assign({}, o, { resize: { mode: o.resizeMode, value: o.resizeValue } });
    const res = await api.exportImages(items, exportOpt);
    const ok = res.filter((r) => r.ok), bad = res.filter((r) => !r.ok);
    bar.firstChild.style.width = '100%';
    line.textContent = `${ok.length} von ${res.length} Foto${res.length === 1 ? '' : 's'} exportiert` + (bad.length ? `, ${bad.length} mit Fehler` : '.');
    if (!log.childNodes.length) { ok.forEach((r) => log.append(el('div', { class: 'okline' }, '✓ ' + r.dest))); bad.forEach((r) => log.append(el('div', { class: 'errline' }, '✕ ' + r.path + ': ' + r.error))); }
    dlg.foot.innerHTML = '';
    if (ok.length) dlg.foot.append(el('button', { onclick: () => api.reveal(ok[0].dest) }, 'Im Ordner zeigen'));
    dlg.foot.append(el('button', { class: 'primary', onclick: () => { dlg.close(); if (ok.some((r) => L.dir && r.dest.startsWith(L.dir))) openFolder(L.dir, true); } }, 'Schließen'));
  } catch (e) {
    line.textContent = 'Export fehlgeschlagen: ' + e.message;
    dlg.foot.append(el('button', { class: 'primary', onclick: dlg.close }, 'Schließen'));
  } finally { exportListener = null; }
}
let exportListener = null;
api.on('export-progress', (p) => exportListener && exportListener(p));
let lensDbListener = null;
api.on('lensdb-progress', (t) => lensDbListener && lensDbListener(t));

// ---- Einstellungen
async function openSettings() {
  const st = await api.status();
  L.status = st;
  const gpu = await api.gpuState();
  const gpuOff = el('input', { type: 'checkbox' }); gpuOff.checked = !!gpu.setting;
  gpuOff.onchange = async () => {
    L.settings = await api.saveSettings({ gpuOff: gpuOff.checked });
    modal('Neu starten?', el('p', null, 'Die Änderung wirkt nach einem Neustart von Lucerna.'), [
      { label: 'Später' },
      { label: 'Jetzt neu starten', primary: true, onclick: () => api.restartApp() }
    ]);
  };
  // Objektivprofile (Lensfun) – nur auf Knopfdruck aktualisieren
  const lfInfo = el('p', { class: 'note' });
  const lfStatus = el('p', { class: 'note lf-status' });
  const lfBtn = el('button', { title: 'Lädt die aktuellen Objektivprofile von Lensfun (GitHub). Es werden keine Fotos oder sonstigen Daten gesendet.' }, 'Objektivprofile jetzt aktualisieren');
  const lfReset = el('button', { title: 'Wieder die mit Lucerna gelieferten Profile verwenden' }, 'Eingebaute Profile verwenden');
  const fmtDate = (d) => { try { return d ? new Date(d).toLocaleDateString('de-DE') : ''; } catch (_) { return ''; } };
  const showLf = (i) => {
    if (!i) return;
    const n = i.lenses.toLocaleString('de-DE') + ' Objektive, ' + i.cameras.toLocaleString('de-DE') + ' Kameras';
    lfInfo.textContent = i.origin === 'aktualisiert'
      ? 'Aktualisiert am ' + fmtDate(i.at) + (i.date ? ' (Lensfun-Stand ' + fmtDate(i.date) + ')' : '') + ': ' + n + '.'
      : 'Mit Lucerna geliefert' + (i.date ? ' (Lensfun-Stand ' + fmtDate(i.date) + ')' : '') + ': ' + n + '.';
    lfReset.style.display = i.origin === 'aktualisiert' ? '' : 'none';
  };
  api.lensDbInfo().then(showLf).catch(() => { lfInfo.textContent = 'Objektivprofile: Stand unbekannt.'; });
  lfBtn.onclick = async () => {
    lfBtn.disabled = true; lfReset.disabled = true; lfStatus.textContent = 'Verbinde …';
    lensDbListener = (t) => { lfStatus.textContent = t; };
    try {
      const r = await api.lensDbUpdate();
      showLf(r);
      lfStatus.textContent = 'Fertig – ' + r.lenses.toLocaleString('de-DE') + ' Objektive. Gilt ab dem nächsten geöffneten Foto.';
    } catch (e) {
      lfStatus.textContent = 'Aktualisierung fehlgeschlagen: ' + ((e && e.message) || e) + ' Die bisherigen Profile bleiben erhalten.';
    } finally { lfBtn.disabled = false; lfReset.disabled = false; lensDbListener = null; }
  };
  lfReset.onclick = async () => { showLf(await api.lensDbReset()); lfStatus.textContent = 'Es werden wieder die eingebauten Profile verwendet.'; };

  // Beim Beenden zurücksetzen
  const rItems = await api.resetItems();
  const rCfg = Object.assign({ on: false, items: { verlauf: true, cache: true } }, L.settings.resetOnQuit || {});
  const rOn = el('input', { type: 'checkbox' }); rOn.checked = !!rCfg.on;
  const rBoxes = {};
  const rList = el('div', { class: 'reset-items' }, ...Object.keys(rItems).map((k) => {
    const cb = el('input', { type: 'checkbox' }); cb.checked = !!(rCfg.items || {})[k]; rBoxes[k] = cb;
    cb.onchange = saveReset;
    return el('label', { class: 'check' }, cb, rItems[k]);
  }));
  const rSync = () => { rList.classList.toggle('off', !rOn.checked); for (const k in rBoxes) rBoxes[k].disabled = !rOn.checked; };
  async function saveReset() {
    const items = {}; for (const k in rBoxes) if (rBoxes[k].checked) items[k] = true;
    if (rOn.checked && !Object.keys(items).length) { rBoxes.verlauf.checked = true; items.verlauf = true; }
    L.settings = await api.saveSettings({ resetOnQuit: { on: rOn.checked, items } });
    rSync();
  }
  rOn.onchange = saveReset; rSync();
  const artist = el('input', { type: 'text', value: L.settings.artist || '', placeholder: 'z. B. Daniel Grüssing' });
  const copyright = el('input', { type: 'text', value: L.settings.copyright || '', placeholder: '© 2026 Daniel Grüssing' });
  const libState = st.libraw
    ? el('div', null, el('div', { class: 'okline' }, '✓ LibRaw gefunden' + (st.librawVersion ? ' (Version ' + st.librawVersion + ')' : '')), el('div', { class: 'path' }, st.libraw))
    : el('div', null, el('div', { class: 'errline' }, '✕ LibRaw (dcraw_emu.exe) wurde nicht gefunden.'),
        el('p', { class: 'note' }, 'Ohne LibRaw zeigt Lucerna von RAW-Dateien nur die eingebettete JPEG-Vorschau. Normalerweise legt das Build-Skript LibRaw automatisch mit ins Programm. Du kannst dcraw_emu.exe aus dem LibRaw-Paket (libraw.org → Download → Windows-Binaries) auch hier auswählen.'));
  const body = el('div', null,
    el('fieldset', null, el('legend', null, 'RAW-Entwicklung (LibRaw)'), libState,
      el('div', { class: 'row gap', style: 'margin:8px 0' },
        el('button', { onclick: async () => { const f = await api.pickFile('dcraw_emu.exe auswählen'); if (f) { L.settings = await api.saveSettings({ dcrawPath: f }); dlg.close(); openSettings(); } } }, 'dcraw_emu.exe auswählen…'),
        L.settings.dcrawPath ? el('button', { onclick: async () => { L.settings = await api.saveSettings({ dcrawPath: '' }); dlg.close(); openSettings(); } }, 'Automatisch suchen') : null)),
    el('fieldset', null, el('legend', null, 'Beim Export eintragen'),
      el('label', { class: 'field' }, 'Fotograf', artist), el('label', { class: 'field' }, 'Copyright', copyright)),
    el('fieldset', null, el('legend', null, 'Fehlersuche'),
      el('label', { class: 'check' }, gpuOff, 'Grafikbeschleunigung ausschalten'),
      el('p', { class: 'note' }, 'Hilft bei Abstürzen oder Darstellungsfehlern, z. B. unter Linux mit DisplayLink-Dockingstation oder älteren Grafiktreibern.' +
        (gpu.switch ? ' (Derzeit per Startoption --disable-gpu ausgeschaltet.)' : '')),
      el('div', { class: 'row gap', style: 'margin:8px 0' }, el('button', { onclick: () => api.openLogs() }, 'Protokoll-Ordner öffnen')),
      el('p', { class: 'note' }, 'Bei Problemen die Datei „lucerna.log“ aus diesem Ordner mitschicken. Sie enthält keine Fotos, nur technische Angaben und Dateinamen.')),
    el('fieldset', null, el('legend', null, 'Objektivprofile'),
      lfInfo,
      el('div', { class: 'row-btns' }, lfBtn, lfReset),
      lfStatus,
      el('p', { class: 'note' }, 'Die Profile stammen aus der freien Lensfun-Datenbank (lensfun.github.io, CC BY-SA 3.0). Lucerna geht dafür nur auf Knopfdruck ins Internet und lädt ausschließlich die Profil-Dateien – es werden keine Fotos oder sonstigen Daten gesendet. Fehlt ein Objektiv auch nach dem Aktualisieren, ist es bei Lensfun noch nicht eingemessen.')),
    el('fieldset', null, el('legend', null, 'Beim Beenden zurücksetzen'),
      el('label', { class: 'check' }, rOn, 'Beim Beenden zurücksetzen'),
      el('p', { class: 'note' }, 'Gelöscht wird beim Schließen von Lucerna:'),
      rList,
      el('p', { class: 'note' }, 'Bearbeitungen und Bewertungen neben den Fotos bleiben immer erhalten, ebenso diese Auswahl, der LibRaw-Pfad und „Grafikbeschleunigung ausschalten“.')),
    el('fieldset', null, el('legend', null, 'Speicher'),
      el('p', { class: 'note' }, 'Bearbeitungen und Bewertungen liegen als kleine Datei „Name.ARW.lucerna.json“ neben jedem Foto. Die Originale werden nie verändert.'),
      el('div', { class: 'row gap', style: 'margin-bottom:8px' }, el('button', { onclick: async () => { const n = await api.clearCache(); toast(n + ' Vorschaubilder gelöscht'); L.files.forEach((f) => (f.thumbVer = 'c' + Date.now())); renderGrid(); } }, 'Vorschau-Speicher leeren'))),
    el('p', { class: 'note' }, 'Lucerna ' + ((L.status || {}).version || '') + ' · © Daniel Grüssing · RAW mit LibRaw, Bildformate mit libvips/sharp, KI lokal mit ONNX Runtime'));
  const dlg = modal('Einstellungen', body, [
    { label: 'Schließen', onclick: async (close) => { L.settings = await api.saveSettings({ artist: artist.value.trim(), copyright: copyright.value.trim() }); close(); } }
  ], { width: '560px', focus: false });
}

async function pickAndOpen() {
  const d = await api.pickFolder('Fotoordner öffnen');
  if (d) openFolder(d);
}


// ------------------------------------------------------------------ Pfad eingeben (z. B. NAS-Freigabe)
function pathDialog() {
  const inp = el('input', { type: 'text', value: L.dir || '', placeholder: process_hint() });
  const go = (close) => { const v = inp.value.trim(); if (!v) return; close(); openFolder(v); };
  modal('Ordner über Pfad öffnen', el('div', null,
    el('label', { class: 'field' }, 'Pfad', inp),
    el('p', { class: 'note' }, 'Funktioniert auch mit Netzwerkfreigaben, z. B. \\\\NAS\\Fotos\\2026 oder \\\\192.168.4.10\\Fotos. Tipp: Häufig genutzte Ordner links als Favorit merken.')),
    [{ label: 'Abbrechen' }, { label: 'Öffnen', primary: true, onclick: go }], { enter: go, width: '520px' });
}
function process_hint() { return navigator.platform.startsWith('Mac') ? '/Volumes/Fotos/2026' : '\\\\NAS\\Fotos\\2026'; }

// ------------------------------------------------------------------ Aufräumen (verschieben statt löschen)
function cleanupDialog(paths, title) {
  paths = (paths || []).filter(Boolean);
  if (!paths.length) { toast(title === 'Abgelehnte aussortieren' ? 'Keine abgelehnten Fotos (X) in diesem Ordner.' : 'Keine Fotos ausgewählt.'); return; }
  const pairs = L.files.filter((f) => f.pairedWithRaw && paths.some((p) => p.replace(/\.[^.]+$/, '').toLowerCase() === f.path.replace(/\.[^.]+$/, '').toLowerCase()));
  const withPairs = el('input', { type: 'checkbox' }); withPairs.checked = true;
  const body = el('div', null,
    el('p', { class: 'note', style: 'margin-top:0' }, `${paths.length} Foto${paths.length === 1 ? '' : 's'} werden in den Unterordner „Aussortiert“ verschoben – nicht gelöscht. Du kannst sie dort jederzeit zurückholen oder endgültig löschen.`),
    pairs.length ? el('label', { class: 'check' }, withPairs, `zugehörige JPEGs mitnehmen (${pairs.length})`) : null);
  modal(title, body, [{ label: 'Abbrechen' }, { label: 'Aussortieren', primary: true, onclick: async (close) => {
    close();
    const list = paths.concat(withPairs.checked ? pairs.map((f) => f.path) : []);
    busy(true, 'Verschiebe…');
    try {
      const res = await api.moveFiles(Array.from(new Set(list)), 'Aussortiert');
      const ok = res.filter((r) => r.to), bad = res.filter((r) => r.error);
      L.lastMove = ok;
      await openFolder(L.dir, false);
      const d = modal('Aussortiert', el('div', null,
        el('p', { class: 'note' }, `${ok.length} Datei${ok.length === 1 ? '' : 'en'} nach „Aussortiert“ verschoben.` + (bad.length ? ` ${bad.length} konnten nicht verschoben werden.` : '')),
        bad.length ? el('div', { class: 'note errline' }, bad.slice(0, 5).map((b) => el('div', null, b.from.split(/[\\/]/).pop() + ': ' + b.error))) : null),
        [{ label: 'Rückgängig machen', onclick: async (close) => { close(); await api.restoreFiles(L.lastMove); L.lastMove = null; openFolder(L.dir, true); toast('Zurückgeholt'); } },
         { label: 'OK', primary: true }]);
    } catch (e) { toast('Fehler: ' + e.message, 5000); } finally { busy(false); }
  } }]);
}

// ------------------------------------------------------------------ Export-Vorlagen
const BUILTIN_EXPORT = [
  { name: 'Web (2048 px)', builtin: true, opts: { format: 'jpeg', quality: 85, resizeMode: 'long', resizeValue: 2048, outputSharpen: true } },
  { name: 'Social Media (1080 px)', builtin: true, opts: { format: 'jpeg', quality: 85, resizeMode: 'long', resizeValue: 1080, outputSharpen: true } },
  { name: 'Volle Größe JPEG', builtin: true, opts: { format: 'jpeg', quality: 95, resizeMode: 'none' } },
  { name: 'Druck / Archiv (TIFF 16 Bit)', builtin: true, opts: { format: 'tiff', resizeMode: 'none' } }
];
function exportPresets() { return [...BUILTIN_EXPORT, ...(L.settings.exportPresets || [])]; }
function renderQuickExport() {
  const sel = $('#libExpPreset'); if (!sel) return;
  const cur = sel.value; sel.innerHTML = '';
  exportPresets().forEach((p, i) => sel.append(el('option', { value: i }, p.name)));
  if (cur) sel.value = cur;
}
function quickExport() {
  const p = exportPresets()[+$('#libExpPreset').value];
  if (p) quickExportWith(p, targetPaths());
}
function quickExportWith(p, paths) {
  const base = Object.assign({ format: 'jpeg', quality: 90, resizeMode: 'none', resizeValue: 2048, target: 'subfolder', subfolder: 'Export', folder: '', naming: 'original', suffix: '_bearbeitet', customName: 'Bild', metadata: 'all', outputSharpen: true, png16: false }, L.settings.export || {}, p.opts);
  if (!paths || !paths.length) { toast('Keine Fotos ausgewählt.'); return; }
  runExport(paths, base);
}

// ------------------------------------------------------------------ Import (Speicherkarte → NAS)
async function importDialog() {
  const st = L.settings.import || {};
  const srcLbl = el('div', { class: 'path', style: 'flex:1;margin:0' }, st.lastSource || 'Keine Quelle gewählt');
  const tgt = el('input', { type: 'text', value: st.target || '', placeholder: process_hint().replace('\\2026', '').replace('/2026', '') });
  const pattern = el('select', null, [['Y/Y-M-D', '2026 / 2026-11-29 Bezeichnung'], ['Y-M-D', '2026-11-29 Bezeichnung'], ['Y/M', '2026 / 11'], ['flat', 'Alles in einen Ordner (Bezeichnung)']].map(([v, t]) => { const o = el('option', { value: v }, t); if (v === (st.pattern || 'Y/Y-M-D')) o.selected = true; return o; }));
  const label = el('input', { type: 'text', placeholder: 'z. B. Garten, Urlaub Borkum (optional)' });
  const rawOnly = el('input', { type: 'checkbox' }); rawOnly.checked = !!st.rawOnly;
  const openAfter = el('input', { type: 'checkbox' }); openAfter.checked = st.openAfter !== false;
  const cards = el('div', { class: 'quick' });
  let source = st.lastSource || '';
  const setSource = (p) => { source = p; srcLbl.textContent = p; };
  const sum = el('div', { class: 'imp-sum hidden' });
  api.findCards().then((list) => {
    if (!list.length) { cards.append(el('span', { class: 'note' }, 'Keine Speicherkarte mit DCIM-Ordner gefunden.')); return; }
    for (const c of list) cards.append(el('button', { onclick: () => setSource(c.path) }, '💾 ' + c.name + ' (DCIM)'));
    if (!source || !list.some((c) => c.path === source)) setSource(list[0].path);
  }).catch(() => {});
  let plan = null;
  const body = el('div', null,
    el('fieldset', null, el('legend', null, 'Quelle'), cards,
      el('div', { class: 'row gap' }, srcLbl, el('button', { onclick: async () => { const f = await api.pickFolder('Quelle wählen (Speicherkarte oder Ordner)'); if (f) setSource(f); } }, 'Wählen…'))),
    el('fieldset', null, el('legend', null, 'Ziel (z. B. Fotoordner auf der NAS)'),
      el('div', { class: 'row gap', style: 'margin:6px 0' }, tgt, el('button', { onclick: async () => { const f = await api.pickFolder('Zielordner wählen'); if (f) tgt.value = f; } }, 'Wählen…')),
      el('label', { class: 'field' }, 'Ordner anlegen nach', pattern),
      el('label', { class: 'field' }, 'Bezeichnung', label),
      el('label', { class: 'check' }, rawOnly, 'Bei RAW+JPEG nur die RAW-Datei importieren'),
      el('label', { class: 'check' }, openAfter, 'Nach dem Import den Ordner öffnen')),
    el('p', { class: 'note' }, 'Bereits vorhandene Dateien (gleicher Name und gleiche Größe) werden übersprungen. Die Speicherkarte wird nicht verändert.'),
    sum);
  const opts = () => ({ source, target: tgt.value.trim(), pattern: pattern.value, label: label.value.trim(), rawOnly: rawOnly.checked });
  const dlg = modal('Fotos importieren', body, [
    { label: 'Abbrechen' },
    { label: 'Prüfen', onclick: async () => {
      const o = opts();
      if (!o.source || !o.target) { toast('Bitte Quelle und Ziel angeben.'); return; }
      sum.classList.remove('hidden'); sum.textContent = 'Lese Speicherkarte…';
      try {
        plan = await api.scanImport(o);
        const days = Object.entries(plan.days).sort().map(([d, n]) => `${d.split('-').reverse().join('.')}: ${n}`).join(' · ');
        sum.innerHTML = `<b>${plan.newCount}</b> neue Fotos (${nf(plan.bytes / 1e9, 2)} GB), ${plan.total - plan.newCount} bereits vorhanden.<br>Aufnahmetage: ${esc(days || '–')}<br>Beispiel: <span class="path" style="display:inline">${esc((plan.items.find((i) => !i.exists) || plan.items[0] || {}).dest || '')}</span>`;
      } catch (e) { sum.textContent = 'Fehler: ' + e.message; plan = null; }
    } },
    { label: 'Importieren', primary: true, onclick: async (close) => {
      const o = opts();
      if (!o.source || !o.target) { toast('Bitte Quelle und Ziel angeben.'); return; }
      L.settings.import = { target: o.target, pattern: o.pattern, rawOnly: o.rawOnly, lastSource: o.source, openAfter: openAfter.checked };
      api.saveSettings({ import: L.settings.import });
      if (!plan) { try { plan = await api.scanImport(o); } catch (e) { toast('Fehler: ' + e.message, 5000); return; } }
      close(); runImportUi(plan, openAfter.checked);
    } }
  ], { width: '600px' });
}
let importListener = null;
api.on('import-progress', (p) => importListener && importListener(p));
async function runImportUi(plan, openAfter) {
  const bar = el('div', { class: 'progress' }, el('div')), line = el('div', { class: 'note' }, 'Starte…');
  const dlg = modal('Import läuft', el('div', null, line, bar), [], { locked: true, width: '520px' });
  importListener = (p) => { bar.firstChild.style.width = (p.done / p.total * 100).toFixed(1) + '%'; line.textContent = `${p.done} von ${p.total} · ${p.copied} kopiert, ${p.skipped} übersprungen · ${p.file}`; };
  try {
    const r = await api.runImport(plan.items);
    bar.firstChild.style.width = '100%';
    line.innerHTML = `Fertig: <b>${r.copied}</b> Fotos kopiert (${nf(r.bytes / 1e9, 2)} GB), ${r.skipped} übersprungen` + (r.errors.length ? `, <span class="errline">${r.errors.length} Fehler</span>` : '') + '.';
    dlg.foot.innerHTML = '';
    if (r.dirs.length) dlg.foot.append(el('button', { onclick: () => { dlg.close(); openFolder(r.dirs[0]); } }, 'Ordner öffnen'));
    dlg.foot.append(el('button', { class: 'primary', onclick: dlg.close }, 'Schließen'));
    if (openAfter && r.dirs.length) { dlg.close(); openFolder(r.dirs[0]); toast(`${r.copied} Fotos importiert` + (r.dirs.length > 1 ? ` in ${r.dirs.length} Ordner` : '')); }
  } catch (e) {
    line.textContent = 'Import fehlgeschlagen: ' + e.message;
    dlg.foot.append(el('button', { class: 'primary', onclick: dlg.close }, 'Schließen'));
  } finally { importListener = null; }
}



// ------------------------------------------------------------------ Speichern als (Formatumwandlung)
const SAVE_FORMATS = [['png', 'PNG'], ['jpeg', 'JPEG'], ['webp', 'WebP'], ['tiff', 'TIFF'], ['avif', 'AVIF']];
const FORMAT_NOTE = {
  png: 'Verlustfrei, gut für Grafiken und zum Weiterbearbeiten. 16 Bit bleibt erhalten.',
  jpeg: 'Überall lesbar, kleine Dateien.',
  webp: 'Modernes Web-Format, deutlich kleiner als JPEG.',
  tiff: 'Verlustfrei (LZW), für Druck und Archiv. 16 Bit bleibt erhalten.',
  avif: 'Sehr kleine Dateien bei guter Qualität. Das Speichern dauert länger.'
};
function saveAsDialog(paths, format) {
  paths = (paths || []).filter(Boolean);
  if (!paths.length) { toast('Keine Fotos ausgewählt.'); return; }
  if (L.module === 'develop') Dev.flush();
  const d = Object.assign({ format: 'png', quality: 90, applyEdits: true, target: 'same', folder: '' }, L.settings.saveAs || {});
  if (format) d.format = format;
  let fmt = d.format, folder = d.folder;
  const seg = el('div', { class: 'seg' });
  const btns = SAVE_FORMATS.map(([v, t]) => { const b = el('button', { onclick: () => { fmt = v; sync(); } }, t); b.dataset.f = v; seg.append(b); return b; });
  const q = el('input', { type: 'range', min: 30, max: 100, value: d.quality }), qv = el('span', { style: 'width:34px;text-align:right' }, d.quality);
  q.oninput = () => (qv.textContent = q.value);
  const qRow = el('div', { class: 'row gap', style: 'margin:8px 0' }, 'Qualität', q, qv);
  const note = el('p', { class: 'note', style: 'margin:4px 0 0' });
  const anyEdited = paths.some((p) => (byPath(p) || {}).edited), anyRaw = paths.some((p) => (byPath(p) || {}).kind === 'raw');
  const edits = el('input', { type: 'checkbox' }); edits.checked = d.applyEdits;
  const radio = (value, label, extra) => { const r = el('input', { type: 'radio', name: 'saveTarget', value }); r.checked = d.target === value; return el('label', { class: 'radio' }, r, label, extra || null); };
  const folderLbl = el('span', { class: 'path', style: 'flex:1;margin:0' }, folder || 'kein Ordner gewählt');
  const sync = () => {
    btns.forEach((b) => b.classList.toggle('on', b.dataset.f === fmt));
    qRow.classList.toggle('hidden', !['jpeg', 'webp', 'avif'].includes(fmt));
    note.textContent = FORMAT_NOTE[fmt];
  };
  const one = paths.length === 1 ? (byPath(paths[0]) || { name: paths[0].split(/[\\/]/).pop() }).name : null;
  const body = el('div', null,
    el('p', { class: 'note', style: 'margin-top:0' }, one ? `„${one}“ in ein anderes Format speichern.` : `${paths.length} Fotos in ein anderes Format speichern.`),
    el('fieldset', null, el('legend', null, 'Format'), seg, qRow, note),
    el('fieldset', null, el('legend', null, 'Inhalt'),
      el('label', { class: 'check' }, edits, 'Bearbeitungen übernehmen' + (anyEdited ? '' : ' (keine vorhanden)')),
      el('p', { class: 'note', style: 'margin:0 0 6px' }, anyRaw ? 'RAW-Dateien werden immer entwickelt (ohne Bearbeitung mit den Standardwerten).' : 'Ohne Häkchen wird das Original unverändert umgewandelt (Aufnahmedaten bleiben erhalten).')),
    el('fieldset', null, el('legend', null, 'Speicherort'),
      radio('same', 'Neben dem Original'),
      radio('folder', 'Anderer Ordner:'),
      el('div', { class: 'row gap', style: 'margin:0 0 8px 22px' }, folderLbl, el('button', { onclick: async () => { const f = await api.pickFolder('Zielordner wählen'); if (f) { folder = f; folderLbl.textContent = f; const r = $('input[name=saveTarget][value=folder]'); if (r) r.checked = true; } } }, 'Wählen…')),
      el('p', { class: 'note', style: 'margin:0 0 6px' }, 'Der Dateiname bleibt gleich, nur die Endung ändert sich. Originale werden nie überschrieben.')));
  sync();
  const go = (close) => {
    const target = ($('input[name=saveTarget]:checked') || {}).value || 'same';
    if (target === 'folder' && !folder) { toast('Bitte einen Zielordner wählen.'); return; }
    const o = { format: fmt, quality: +q.value, applyEdits: edits.checked, target, folder };
    L.settings.saveAs = o; api.saveSettings({ saveAs: o });
    close(); runConvert(paths, o);
  };
  modal('Speichern als', body, [{ label: 'Abbrechen' }, { label: 'Speichern', primary: true, onclick: go }], { enter: go, width: '520px', focus: false });
}
async function runConvert(paths, o) {
  const bar = el('div', { class: 'progress' }, el('div')), line = el('div', { class: 'note' }, 'Starte…');
  const log = el('div', { class: 'note', style: 'max-height:160px;overflow:auto;margin-top:8px' });
  const dlg = modal('Speichern als ' + (SAVE_FORMATS.find((f) => f[0] === o.format) || [0, ''])[1], el('div', null, line, bar, log), [], { locked: true, width: '520px' });
  exportListener = (p) => {
    const name = (byPath(p.file) || {}).name || String(p.file).split(/[\\/]/).pop();
    line.textContent = `${{ laden: 'Lade', bearbeiten: 'Bearbeite', speichern: 'Speichere', fertig: 'Fertig', fehler: 'Fehler' }[p.phase] || p.phase}: ${name} (${p.index + 1} von ${p.total})`;
    bar.firstChild.style.width = ((p.index + (p.phase === 'fertig' || p.phase === 'fehler' ? 1 : 0.5)) / p.total * 100).toFixed(1) + '%';
    if (p.phase === 'fertig') log.append(el('div', { class: 'okline' }, '✓ ' + String(p.dest).split(/[\\/]/).pop()));
    if (p.phase === 'fehler') log.append(el('div', { class: 'errline' }, '✕ ' + name + ': ' + p.error));
  };
  try {
    const res = await api.convertImages(paths, o);
    const ok = res.filter((r) => r.ok);
    bar.firstChild.style.width = '100%';
    line.textContent = `${ok.length} von ${res.length} gespeichert.`;
    dlg.foot.innerHTML = '';
    if (ok.length) dlg.foot.append(el('button', { onclick: () => api.reveal(ok[0].dest) }, Menu.revealLabel()));
    dlg.foot.append(el('button', { class: 'primary', onclick: () => { dlg.close(); if (L.dir && ok.some((r) => r.dest.startsWith(L.dir))) openFolder(L.dir, true); } }, 'Schließen'));
  } catch (e) {
    line.textContent = 'Fehler: ' + e.message;
    dlg.foot.append(el('button', { class: 'primary', onclick: dlg.close }, 'Schließen'));
  } finally { exportListener = null; }
}
function saveAsSubmenu(paths) {
  return [...SAVE_FORMATS.map(([v, t]) => ({ label: t + '…', onclick: () => saveAsDialog(paths, v) })), { sep: true }, { label: 'Optionen…', onclick: () => saveAsDialog(paths) }];
}

// ------------------------------------------------------------------ Zusammenführen (Fokus-Stacking / HDR)
// Ein einzelnes Foto einer zugeklappten Serie steht für die ganze Serie
function mergePaths(paths) {
  if (paths.length === 1) { const f = byPath(paths[0]); if (f && f._stack) return f._stack.members.slice(); }
  return paths.slice();
}
const MERGE_INFO = {
  focus: { title: 'Fokus-Stacking', text: 'Fotos derselben Szene mit unterschiedlicher Schärfeebene (z. B. Makro, Landschaft vorn bis hinten) werden zu einem durchgehend scharfen Bild verrechnet. Kleine Verschiebungen und die Größenänderung durch das Fokussieren gleicht Lucerna automatisch aus.', suffix: '-Fokus.tif' },
  hdr: { title: 'HDR', text: 'Unterschiedlich belichtete Fotos derselben Szene (Belichtungsreihe) werden zu einem Bild mit Zeichnung in Lichtern und Tiefen verrechnet. Am besten vom Stativ; leichte Verschiebungen werden ausgeglichen, bewegte Motive (Wolken, Blätter, Personen) können Doppelkonturen zeigen.', suffix: '-HDR.tif' }
};
function mergeDialog(paths, mode) {
  paths = (paths || []).filter(Boolean);
  if (paths.length < 2) { toast('Bitte mindestens zwei Fotos auswählen.'); return; }
  if (L.module === 'develop') Dev.flush();
  const d = Object.assign({ half: false, align: true }, (L.settings.merge || {}));
  let m = mode || 'focus';
  const seg = el('div', { class: 'seg' });
  const btn = (v) => { const b = el('button', { onclick: () => { m = v; sync(); } }, MERGE_INFO[v].title); b.dataset.m = v; seg.append(b); return b; };
  const btns = [btn('focus'), btn('hdr')];
  const info = el('p', { class: 'note', style: 'margin:6px 0 0;line-height:1.5' });
  const half = el('input', { type: 'checkbox' }); half.checked = d.half;
  const align = el('input', { type: 'checkbox' }); align.checked = d.align;
  const names = paths.map((p) => (byPath(p) || { name: p.split(/[\\/]/).pop() }).name);
  const out = el('p', { class: 'note', style: 'margin:4px 0 0' });
  const sync = () => {
    btns.forEach((b) => b.classList.toggle('on', b.dataset.m === m));
    info.textContent = MERGE_INFO[m].text;
    out.textContent = 'Ergebnis: neue 16-Bit-TIFF neben dem ' + (m === 'hdr' ? 'mittel belichteten' : 'mittleren') + ' Foto („…' + MERGE_INFO[m].suffix + '“). Die Originale bleiben unverändert.';
  };
  const body = el('div', null,
    el('p', { class: 'note', style: 'margin-top:0' }, `${paths.length} Fotos: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ' …' : ''}`),
    el('fieldset', null, el('legend', null, 'Art'), seg, info),
    el('fieldset', null, el('legend', null, 'Optionen'),
      el('label', { class: 'check' }, align, 'Fotos automatisch ausrichten'),
      el('label', { class: 'check' }, half, 'Halbe Auflösung (deutlich schneller, braucht weniger Speicher)'),
      el('p', { class: 'note', style: 'margin:0 0 6px' }, 'Volle Auflösung braucht bei 61 Megapixeln etwa 3–5 GB Arbeitsspeicher und rund 10–20 Sekunden pro Foto.')),
    out);
  sync();
  const go = (close) => {
    const o = { mode: m, half: half.checked, align: align.checked };
    L.settings.merge = { half: o.half, align: o.align }; api.saveSettings({ merge: L.settings.merge });
    close(); runMerge(paths, o);
  };
  modal('Zusammenführen', body, [{ label: 'Abbrechen' }, { label: 'Zusammenführen', primary: true, onclick: go }], { enter: go, width: '540px', focus: false });
}
let mergeListener = null;
api.on('merge-progress', (p) => mergeListener && mergeListener(p));
async function runMerge(paths, o) {
  const bar = el('div', { class: 'progress' }, el('div')), line = el('div', { class: 'note' }, 'Starte…');
  const extra = el('div', null, el('p', { class: 'note', style: 'margin-top:8px' }, 'Das kann je nach Anzahl und Größe der Fotos einige Minuten dauern.'));
  const dlg = modal(MERGE_INFO[o.mode].title, el('div', null, line, bar, extra), [], { locked: true, width: '520px' });
  const t0 = Date.now();
  mergeListener = (p) => {
    const name = p.file ? ((byPath(p.file) || {}).name || String(p.file).split(/[\\/]/).pop()) : '';
    const txt = { laden: 'Lade', ausrichten: 'Richte aus und verrechne', verrechnen: 'Richte aus und verrechne', fertigstellen: 'Stelle fertig', speichern: 'Speichere', fertig: 'Fertig' }[p.phase] || p.phase;
    line.textContent = txt + (name ? ': ' + name + ` (${p.index + 1} von ${p.count})` : '…');
    bar.firstChild.style.width = Math.min(100, (p.step + (p.phase === 'ausrichten' || p.phase === 'verrechnen' ? 0.5 : 0)) / p.total * 100).toFixed(1) + '%';
  };
  try {
    const r = await api.mergeImages(paths, o);
    bar.firstChild.style.width = '100%';
    const secs = Math.round((Date.now() - t0) / 1000);
    line.textContent = `Fertig in ${secs >= 60 ? Math.floor(secs / 60) + ' min ' : ''}${secs % 60} s: ${String(r.dest).split(/[\\/]/).pop()}`;
    const bad = (r.aligns || []).filter((a) => Math.abs(a.tx) > 300 || Math.abs(a.ty) > 300);
    if (bad.length) extra.append(el('p', { class: 'note warn' }, 'Hinweis: ' + bad.map((a) => a.file).join(', ') + ' ließ sich nur stark verschoben ausrichten – bitte das Ergebnis prüfen.'));
    dlg.foot.innerHTML = '';
    dlg.foot.append(el('button', { onclick: () => api.reveal(r.dest) }, Menu.revealLabel()));
    dlg.foot.append(el('button', { onclick: () => { dlg.close(); openResult(r.dest); } }, 'Im Entwickeln öffnen'));
    dlg.foot.append(el('button', { class: 'primary', onclick: () => { dlg.close(); if (L.dir) openFolder(L.dir, true); } }, 'Schließen'));
  } catch (e) {
    line.textContent = 'Fehler: ' + e.message;
    dlg.foot.append(el('button', { class: 'primary', onclick: dlg.close }, 'Schließen'));
  } finally { mergeListener = null; }
}
async function openResult(dest) {
  if (L.dir) await openFolder(L.dir, true);
  if (byPath(dest)) { L.cur = dest; L.sel = new Set([dest]); switchModule('develop'); }
}

// ------------------------------------------------------------------ Rechtsklick-Menüs der Bibliothek
function photoMenuItems(f, paths) {
  const n = paths.length, st = f._stack;
  return [
    { label: 'Im Entwickeln öffnen', key: 'D', onclick: () => { L.cur = f.path; switchModule('develop'); } },
    { label: n > 1 ? `Vergleichen (${Math.min(4, n)})` : (st ? `Serie vergleichen (${Math.min(4, st.size)})` : 'Vergleichen'), key: 'C', disabled: n < 2 && !st, onclick: openCompare },
    st ? { label: L.expanded.has(st.id) ? 'Serie zuklappen' : `Serie aufklappen (${st.size})`, key: 'S', onclick: () => toggleStack(st.id) } : null,
    { sep: true },
    { label: 'Bewertung', submenu: Menu.ratingSub(paths, n === 1 ? f.rating || 0 : -1) },
    { label: 'Markierung', submenu: Menu.flagSub(paths, n === 1 ? f.flag || 0 : 2) },
    { sep: true },
    { label: 'Einstellungen kopieren…', key: 'Strg+⇧+C', onclick: async () => { const sc = await api.readSidecar(f.path); copySettings(sc.settings, f.kind === 'raw'); } },
    { label: 'Einstellungen einfügen' + (n > 1 ? ` (${n})` : ''), key: 'Strg+⇧+V', disabled: !L.clipboard, onclick: () => pasteTo(paths) },
    { label: 'Vorgabe anwenden', submenu: L.presets.map((p) => ({ label: p.name, onclick: () => applyPresetTo(paths, p) })) },
    { label: 'Bearbeitung zurücksetzen', disabled: !paths.some((p) => (byPath(p) || {}).edited), onclick: () => applyToPaths(paths, (c, isRaw) => P.defaults(isRaw), 'Zurücksetzen') },
    { sep: true },
    { label: 'Exportieren…', key: 'Strg+E', onclick: () => openExport(paths) },
    { label: 'Schnellexport', submenu: exportPresets().map((p) => ({ label: p.name, onclick: () => quickExportWith(p, paths) })) },
    { label: 'Speichern als' + (n > 1 ? ` (${n})` : ''), key: 'Strg+⇧+S', submenu: saveAsSubmenu(paths) },
    { label: 'Zusammenführen' + (mergePaths(paths).length > 1 ? ` (${mergePaths(paths).length})` : ''), disabled: mergePaths(paths).length < 2, submenu: [
      { label: 'Fokus-Stacking…', onclick: () => mergeDialog(mergePaths(paths), 'focus') },
      { label: 'HDR…', onclick: () => mergeDialog(mergePaths(paths), 'hdr') }] },
    { sep: true },
    { label: Menu.revealLabel(), disabled: !api.isNative, onclick: () => api.reveal(f.path) },
    { label: 'Aussortieren…', key: 'Entf', danger: true, onclick: () => cleanupDialog(paths, 'Ausgewählte Fotos aussortieren') }
  ];
}
function bindLibraryMenus() {
  $('#grid').addEventListener('contextmenu', (e) => {
    const c = e.target.closest('.cell');
    if (c) {
      const p = c.dataset.path;
      if (!L.sel.has(p)) setCurrent(p, 'single'); else { L.cur = p; updateSelectionClasses(); renderLibRight(); }
      const f = byPath(p); if (!f) return;
      Menu.show(e, photoMenuItems(f, Array.from(L.sel)));
      return;
    }
    Menu.show(e, [
      { label: 'Ordner öffnen…', key: 'Strg+O', onclick: pickAndOpen },
      { label: 'Pfad eingeben…', onclick: pathDialog },
      { label: 'Fotos importieren…', key: 'Strg+I', onclick: importDialog },
      { sep: true },
      { label: 'Alle markieren', key: 'Strg+A', disabled: !L.gridList.length, onclick: () => { L.sel = new Set(L.gridList.map((f) => f.path)); updateSelectionClasses(); renderLibRight(); } },
      { label: 'Serien stapeln', checked: L.filters.stack, onclick: () => { $('#fStack').checked = !L.filters.stack; $('#fStack').dispatchEvent(new Event('change')); } },
      { label: 'Sortieren', submenu: [['name', 'Dateiname'], ['date', 'Aufnahmedatum'], ['rating', 'Bewertung'], ['type', 'Dateityp']].map(([v, t]) => ({ label: t, checked: L.filters.sort === v, onclick: () => { $('#fSort').value = v; $('#fSort').dispatchEvent(new Event('input')); } })) },
      { sep: true },
      { label: 'Ordner neu einlesen', disabled: !L.dir, onclick: () => openFolder(L.dir, true) },
      { label: 'Ordner als Favorit merken', disabled: !L.dir || (L.settings.favorites || []).includes(L.dir), onclick: () => $('#btnFav').click() },
      { label: Menu.revealLabel(), disabled: !L.dir || !api.isNative, onclick: () => api.openPath(L.dir) },
      { label: 'Abgelehnte aussortieren…', disabled: !L.files.some((f) => f.flag === -1), onclick: () => $('#libCleanup').click() }
    ]);
  });
  // Ordnerlisten links (Unterordner, Favoriten, Zuletzt geöffnet)
  $('#libLeft').addEventListener('contextmenu', (e) => {
    const it = e.target.closest('.list .item');
    if (!it || !it.title) return;
    const dir = it.title, favs = L.settings.favorites || [];
    Menu.show(e, [
      { label: 'Öffnen', onclick: () => openFolder(dir) },
      favs.includes(dir)
        ? { label: 'Aus Favoriten entfernen', onclick: () => { L.settings.favorites = favs.filter((x) => x !== dir); api.saveSettings({ favorites: L.settings.favorites }); renderFolders(); } }
        : { label: 'Als Favorit merken', onclick: () => { L.settings.favorites = [...favs, dir]; api.saveSettings({ favorites: L.settings.favorites }); renderFolders(); } },
      { label: 'Als Import-Ziel festlegen', onclick: () => { L.settings.import = Object.assign({}, L.settings.import, { target: dir }); api.saveSettings({ import: L.settings.import }); toast('Import-Ziel: ' + dir); } },
      { sep: true },
      { label: Menu.revealLabel(), disabled: !api.isNative, onclick: () => api.openPath(dir) }
    ]);
  });
}

// ------------------------------------------------------------------ Menüband (Befehle aus dem Hauptprozess)
function inTextField() {
  const t = document.activeElement, tag = t && t.tagName;
  return (tag === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes(t.type)) || tag === 'TEXTAREA';
}
const DEV_CMDS = ['auto', 'noiseAuto', 'crop', 'masks', 'spots', 'wb', 'rotL', 'rotR', 'flip', 'before', 'zoom100', 'zoomIn', 'zoomOut', 'clip'];
function menuCommand(cmd) {
  const textCmd = ['undo', 'redo', 'selectAll'].includes(cmd) && inTextField();
  if (!$('#modalWrap').classList.contains('hidden') && !textCmd && !['help', 'about', 'shortcuts'].includes(cmd)) return; // Dialog offen
  const paths = targetPaths();
  const [name, arg] = String(cmd).split(':');
  if (DEV_CMDS.includes(name)) {
    if (L.module !== 'develop') { if (!L.cur) { toast('Bitte zuerst ein Foto auswählen.'); return; } switchModule('develop'); setTimeout(() => Dev.command(name), 400); return; }
    Dev.command(name); return;
  }
  switch (name) {
    case 'open': pickAndOpen(); break;
    case 'path': pathDialog(); break;
    case 'import': importDialog(); break;
    case 'export': openExport(paths); break;
    case 'saveAs': saveAsDialog(paths); break;
    case 'merge': mergeDialog(mergePaths(paths), arg); break;
    case 'settings': openSettings(); break;
    case 'undo': if (inTextField()) document.execCommand('undo'); else if (L.module === 'develop') Dev.command('undo'); break;
    case 'redo': if (inTextField()) document.execCommand('redo'); else if (L.module === 'develop') Dev.command('redo'); break;
    case 'selectAll':
      if (inTextField()) document.execCommand('selectAll');
      else if (L.module === 'library') { L.sel = new Set(L.gridList.map((f) => f.path)); updateSelectionClasses(); renderLibRight(); }
      break;
    case 'copySettings':
      if (L.module === 'develop') Dev.command('copy');
      else { const f = byPath(L.cur); if (f) api.readSidecar(f.path).then((sc) => copySettings(sc.settings, f.kind === 'raw')); }
      break;
    case 'pasteSettings': if (L.module === 'develop') Dev.command('paste'); else pasteTo(paths); break;
    case 'resetEdits': if (paths.length) applyToPaths(paths, (c, isRaw) => P.defaults(isRaw), 'Zurücksetzen'); break;
    case 'rating': setMeta(paths, { rating: +arg }); break;
    case 'flag': setMeta(paths, { flag: +arg }); break;
    case 'cleanup': cleanupDialog(Array.from(L.sel), 'Ausgewählte Fotos aussortieren'); break;
    case 'module': switchModule(arg); break;
    case 'compare': openCompare(); break;
    case 'stack': $('#fStack').checked = !L.filters.stack; $('#fStack').dispatchEvent(new Event('change')); break;
    case 'help': openHelp(arg); break;
    case 'shortcuts': openHelp('tasten'); break;
    case 'about': aboutDialog(); break;
  }
}
api.on('menu', menuCommand);
function openHelp(section) {
  if (api.isNative) api.openHelp(section || '');
  else window.open('../help/index.html' + (section ? '#' + section : ''), 'lucerna-hilfe', 'width=1100,height=850');
}
async function aboutDialog() {
  const st = L.status || (await api.status().catch(() => ({})));
  const body = el('div', { class: 'about' },
    el('img', { src: 'logo.png', alt: '', class: 'about-logo' }),
    el('h3', null, 'Lucerna'),
    el('p', { class: 'note' }, 'Version ' + (st.version || '') + ' · schlanke Fotoentwicklung für RAW und JPEG'),
    el('p', null, '© 2026 Daniel Grüssing'),
    el('p', { class: 'note' }, 'Freie Software unter der GNU General Public License v3.0 (GPL-3.0). Quellcode: github.com/Pagadia/lucerna'),
    el('p', { class: 'note' }, 'Fotos werden ausschließlich auf diesem Rechner bearbeitet – nichts wird ins Internet übertragen. Nur das optionale KI-Modell für die Motivauswahl wird einmalig heruntergeladen.'),
    el('details', null, el('summary', null, 'Verwendete Bausteine'),
      el('p', { class: 'note' }, 'Electron (MIT) · sharp/libvips (Apache 2.0 / LGPL) · LibRaw (LGPL 2.1 / CDDL) · ONNX Runtime (MIT) · U²-Net (Apache 2.0) · Objektivprofile: Lensfun-Datenbank (CC BY-SA 3.0)')),
    el('p', { class: 'note' }, 'RAW-Decoder: ' + (st.libraw ? 'LibRaw ' + (st.librawVersion || '') : 'nicht gefunden')));
  modal('Über Lucerna', body, [{ label: 'Schließen', primary: true }], { width: '440px' });
}

// ------------------------------------------------------------------ Tastatur
function bindKeys() {
  let beforeDown = false;
  document.addEventListener('keydown', (e) => {
    if (!$('#modalWrap').classList.contains('hidden')) return;
    const tag = e.target.tagName;
    const typing = (tag === 'INPUT' && !['range', 'checkbox', 'radio'].includes(e.target.type)) || tag === 'SELECT' || tag === 'TEXTAREA';
    if (typing) { if (e.key === 'Escape') e.target.blur(); return; }
    const ctrl = e.ctrlKey || e.metaKey, k = e.key;
    if (ctrl && k.toLowerCase() === 'e') { e.preventDefault(); openExport(targetPaths()); return; }
    if (ctrl && k.toLowerCase() === 'o') { e.preventDefault(); pickAndOpen(); return; }
    if (ctrl && k.toLowerCase() === 'i') { e.preventDefault(); importDialog(); return; }
    if (ctrl && e.shiftKey && k.toLowerCase() === 's') { e.preventDefault(); saveAsDialog(targetPaths()); return; }
    if (!ctrl && /^[0-5]$/.test(k)) { setMeta(targetPaths(), { rating: +k }); return; }
    if (!ctrl && k.toLowerCase() === 'p') { setMeta(targetPaths(), { flag: 1 }); return; }
    if (!ctrl && k.toLowerCase() === 'x') { setMeta(targetPaths(), { flag: -1 }); return; }
    if (!ctrl && k.toLowerCase() === 'u') { setMeta(targetPaths(), { flag: 0 }); return; }
    if (!ctrl && k.toLowerCase() === 'g') { switchModule('library'); return; }
    if (L.module === 'compare') { Cmp.onKey(e); return; }
    if (L.module === 'library') {
      if (!ctrl && (k.toLowerCase() === 'd' || k === 'Enter')) { switchModule('develop'); return; }
      if (ctrl && k.toLowerCase() === 'a') { e.preventDefault(); L.sel = new Set(L.gridList.map((f) => f.path)); updateSelectionClasses(); renderLibRight(); return; }
      if (!ctrl && k.toLowerCase() === 'c') { openCompare(); return; }
      if (!ctrl && k.toLowerCase() === 's') { const f = byPath(L.cur); if (f && f._stack) toggleStack(f._stack.id); return; }
      if (k === 'Delete' || (k === 'Backspace' && e.metaKey)) { cleanupDialog(Array.from(L.sel), 'Ausgewählte Fotos aussortieren'); return; }
      if (ctrl && e.shiftKey && k.toLowerCase() === 'c') { e.preventDefault(); const f = byPath(L.cur); if (f) api.readSidecar(f.path).then((sc) => copySettings(sc.settings, f.kind === 'raw')); return; }
      if (ctrl && e.shiftKey && k.toLowerCase() === 'v') { e.preventDefault(); pasteTo(targetPaths()); return; }
      const dirs = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -gridColumns(), ArrowDown: gridColumns() };
      if (k in dirs && L.gridList.length) {
        e.preventDefault();
        const i = Math.max(0, L.gridList.findIndex((f) => f.path === L.cur));
        const j = Math.max(0, Math.min(L.gridList.length - 1, i + dirs[k]));
        setCurrent(L.gridList[j].path, e.shiftKey ? 'range' : 'single');
      }
      return;
    }
    // Entwickeln
    if (k === '\\' && !beforeDown) { beforeDown = true; Dev.setBefore(true); return; }
    Dev.onKey(e);
  });
  document.addEventListener('keyup', (e) => { if (e.key === '\\' && beforeDown) { beforeDown = false; Dev.setBefore(false); } });
}

// ------------------------------------------------------------------ Start
// Fehler der Oberfläche ins Protokoll schreiben (Fehlersuche)
window.addEventListener('error', (e) => { api.logLine('error', (e.message || 'Fehler') + (e.filename ? ' @ ' + e.filename.split('/').pop() + ':' + e.lineno : '')); });
window.addEventListener('unhandledrejection', (e) => { const r = e.reason; api.logLine('warn', 'Promise: ' + ((r && r.message) || r)); });

async function init() {
  $$('.modules button').forEach((b) => b.addEventListener('click', () => switchModule(b.dataset.mod)));
  $('#btnOpen').onclick = pickAndOpen;
  $('#btnFav').onclick = () => {
    if (!L.dir) return;
    const favs = L.settings.favorites || [];
    if (!favs.includes(L.dir)) { L.settings.favorites = [...favs, L.dir]; api.saveSettings({ favorites: L.settings.favorites }); renderFolders(); toast('Als Favorit gemerkt'); }
  };
  $('#btnExport').onclick = () => openExport(targetPaths());
  $('#btnImport').onclick = importDialog;
  $('#btnPath').onclick = pathDialog;
  $('#libCompare').onclick = openCompare;
  $('#libCleanup').onclick = () => cleanupDialog(L.files.filter((f) => f.flag === -1).map((f) => f.path), 'Abgelehnte aussortieren');
  $('#libExpGo').onclick = quickExport;
  $('#libSaveAs').onclick = () => saveAsDialog(targetPaths());
  $('#btnSettings').onclick = openSettings;
  $$('.flagbtn').forEach((b) => b.addEventListener('click', () => setMeta(targetPaths(), { flag: +b.dataset.flag })));
  $('#libCopy').onclick = async () => { const f = byPath(L.cur); if (!f) return; const sc = await api.readSidecar(f.path); copySettings(sc.settings, f.kind === 'raw'); };
  $('#libPaste').onclick = () => pasteTo(targetPaths());
  $('#libReset').onclick = () => applyToPaths(targetPaths(), (cur, isRaw) => P.defaults(isRaw), 'Zurücksetzen');
  $('#libPreset').onchange = (e) => {
    const p = L.presets[+e.target.value]; e.target.value = '';
    if (p) applyPresetTo(targetPaths(), p);
  };
  bindFilters(); bindGrid(); bindKeys(); bindLibraryMenus();
  Dev.init();

  L.settings = await api.getSettings();
  if (L.settings.stack) { L.filters.stack = true; $('#fStack').checked = true; }
  if (L.settings.stackGap) { L.filters.stackGap = L.settings.stackGap; $('#fStackGap').value = String(L.settings.stackGap); }
  renderQuickExport();
  if (L.settings.thumbSize) { $('#thumbSize').value = L.settings.thumbSize; $('#grid').style.setProperty('--ts', L.settings.thumbSize + 'px'); }
  await loadPresets();
  renderFolders(); renderGrid(); renderLibRight();
  if (L.settings.lastFolder) openFolder(L.settings.lastFolder);
  api.status().then((st) => {
    L.status = st;
    if (!st.libraw) toast('Hinweis: LibRaw fehlt – RAW-Dateien werden nur als Vorschau angezeigt (siehe Einstellungen).', 6000);
  });
}
async function loadPresets() {
  L.presets = await api.getPresets();
  const sel = $('#libPreset'); sel.innerHTML = '';
  sel.append(el('option', { value: '' }, '– wählen –'));
  L.presets.forEach((p, i) => sel.append(el('option', { value: i }, p.name)));
  Dev.renderPresets();
}

window.addEventListener('DOMContentLoaded', init);
