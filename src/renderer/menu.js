/* Lucerna – Kontextmenüs (Rechtsklick)
 * Einträge: { label, key (Kürzel-Anzeige), onclick, disabled, checked, danger, submenu: [...] } oder { sep: true }
 * © Daniel Grüssing */
'use strict';
const Menu = (() => {
  let root = null;
  function close() {
    if (!root) return;
    root.forEach((m) => m.remove()); root = null;
    document.removeEventListener('mousedown', onDown, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('blur', close);
  }
  function onDown(e) { if (!e.target.closest('.ctx-menu')) close(); }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    const menu = root && root[root.length - 1]; if (!menu) return;
    const items = Array.from(menu.querySelectorAll('.ctx-item:not(.disabled)'));
    const cur = items.indexOf(menu.querySelector('.ctx-item.hover'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation();
      const n = items[(cur + (e.key === 'ArrowDown' ? 1 : items.length - 1) + (cur < 0 && e.key === 'ArrowUp' ? 1 : 0)) % items.length];
      items.forEach((i) => i.classList.remove('hover')); if (n) n.classList.add('hover');
    } else if (e.key === 'Enter' && cur >= 0) { e.preventDefault(); e.stopPropagation(); items[cur].dispatchEvent(new MouseEvent('click', { bubbles: true })); }
    else if (e.key === 'ArrowRight' && cur >= 0) { e.preventDefault(); items[cur].dispatchEvent(new MouseEvent('mouseenter')); }
    else if (e.key === 'ArrowLeft' && root.length > 1) { e.preventDefault(); root.pop().remove(); }
  }
  function build(items, x, y, level) {
    const m = el('div', { class: 'ctx-menu' });
    for (const it of items.filter(Boolean)) {
      if (it.sep) { if (m.lastChild && !m.lastChild.classList.contains('ctx-sep')) m.append(el('div', { class: 'ctx-sep' })); continue; }
      if (it.title) { m.append(el('div', { class: 'ctx-title' }, it.title)); continue; }
      const row = el('div', { class: 'ctx-item' + (it.disabled ? ' disabled' : '') + (it.danger ? ' danger' : '') },
        el('span', { class: 'ctx-check' }, it.checked ? '✓' : ''),
        el('span', { class: 'ctx-label' }, it.label),
        el('span', { class: 'ctx-key' }, it.submenu ? '›' : (it.key || '')));
      if (!it.disabled) {
        row.addEventListener('mouseenter', () => {
          m.querySelectorAll('.ctx-item').forEach((i) => i.classList.remove('hover')); row.classList.add('hover');
          while (root.length > level + 1) root.pop().remove();
          if (it.submenu) {
            const r = row.getBoundingClientRect();
            const sub = build(it.submenu, r.right - 2, r.top - 4, level + 1);
            const sr = sub.getBoundingClientRect();
            if (sr.right > window.innerWidth - 4) sub.style.left = Math.max(4, r.left - sr.width + 2) + 'px';
          }
        });
        row.addEventListener('click', (e) => {
          e.stopPropagation();
          if (it.submenu) return;
          close();
          try { it.onclick && it.onclick(); } catch (err) { console.error(err); }
        });
      }
      m.append(row);
    }
    if (m.lastChild && m.lastChild.classList.contains('ctx-sep')) m.lastChild.remove();
    document.body.append(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.max(4, Math.min(x, window.innerWidth - r.width - 4)) + 'px';
    m.style.top = Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) + 'px';
    root.push(m);
    return m;
  }
  function show(e, items) {
    if (e && e.preventDefault) e.preventDefault();
    close();
    root = [];
    build(items, e.clientX, e.clientY, 0);
    setTimeout(() => {
      document.addEventListener('mousedown', onDown, true);
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('blur', close);
    }, 0);
  }
  // Gemeinsame Bausteine
  function ratingSub(paths, cur) {
    return [0, 1, 2, 3, 4, 5].map((n) => ({ label: n ? '★'.repeat(n) + '☆'.repeat(5 - n) : 'Keine Sterne', key: String(n), checked: cur === n, onclick: () => setMeta(paths, { rating: n }) }));
  }
  function flagSub(paths, cur) {
    return [
      { label: 'Auswählen', key: 'P', checked: cur === 1, onclick: () => setMeta(paths, { flag: 1 }) },
      { label: 'Ablehnen', key: 'X', checked: cur === -1, onclick: () => setMeta(paths, { flag: -1 }) },
      { label: 'Markierung aufheben', key: 'U', checked: !cur, onclick: () => setMeta(paths, { flag: 0 }) }
    ];
  }
  function revealLabel() { return navigator.platform.startsWith('Mac') ? 'Im Finder zeigen' : 'Im Explorer zeigen'; }
  return { show, close, ratingSub, flagSub, revealLabel };
})();

// Textfelder: Ausschneiden/Kopieren/Einfügen (Electron hat dafür kein eigenes Menü)
document.addEventListener('contextmenu', (e) => {
  const t = e.target;
  if (t.closest('.ctx-menu')) { e.preventDefault(); return; }
  if (e.defaultPrevented) return;
  const editable = (t.tagName === 'INPUT' && /^(text|search|number|date|)$/.test(t.type)) || t.tagName === 'TEXTAREA';
  if (editable) {
    t.focus();
    const hasSel = t.selectionStart !== t.selectionEnd;
    Menu.show(e, [
      { label: 'Ausschneiden', key: 'Strg+X', disabled: !hasSel, onclick: () => document.execCommand('cut') },
      { label: 'Kopieren', key: 'Strg+C', disabled: !hasSel, onclick: () => document.execCommand('copy') },
      { label: 'Einfügen', key: 'Strg+V', onclick: async () => {
        if (!document.execCommand('paste')) { try { const txt = await navigator.clipboard.readText(); t.setRangeText(txt, t.selectionStart, t.selectionEnd, 'end'); t.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) {} }
      } },
      { sep: true },
      { label: 'Alles auswählen', key: 'Strg+A', onclick: () => t.select() }
    ]);
    return;
  }
  // überall sonst kein Browser-Menü
  e.preventDefault();
});
