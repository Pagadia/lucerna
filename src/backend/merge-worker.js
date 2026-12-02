'use strict';
// Lucerna – Worker für Fokus-Stacking und HDR (rechnet außerhalb des Hauptprozesses)
const { parentPort } = require('worker_threads');
const { Stack } = require('./merge');

let stack = null;
parentPort.on('message', (m) => {
  try {
    if (m.cmd === 'init') {
      stack = new Stack(m.mode, m.w, m.h);
      parentPort.postMessage({ ok: true });
    } else if (m.cmd === 'add') {
      const data = new Uint16Array(m.sab);
      if (m.isRef) stack.setRef(data);
      const r = stack.add(data, { isRef: m.isRef, align: m.align, floor: m.floor, kExif: m.kExif });
      parentPort.postMessage({ ok: true, align: r });
    } else if (m.cmd === 'finish') {
      const out = stack.finish(); stack = null;
      const sab = new SharedArrayBuffer(out.length * 2);
      new Uint16Array(sab).set(out);
      parentPort.postMessage({ ok: true, sab });
    }
  } catch (e) {
    parentPort.postMessage({ error: (e && e.message) || String(e) });
  }
});
