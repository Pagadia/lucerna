'use strict';
/*
 * Lucerna – Hilfsprozess für Miniaturen
 * Läuft als Electron-„utilityProcess“ (im Test auch als normaler Node-Kindprozess).
 * © Daniel Grüssing
 */
const port = process.parentPort || {
  on: (ev, cb) => process.on('message', (data) => cb({ data })),
  postMessage: (m) => process.send(m)
};
const thumbs = require('./thumbs');

port.on('message', async (e) => {
  const m = e.data || {};
  if (m.type === 'config') { thumbs.configure(m); return; }
  if (m.type !== 'thumb') return;
  try {
    if (process.env.LUCERNA_TEST_CRASH && String(m.file).includes(process.env.LUCERNA_TEST_CRASH)) process.abort(); // nur für Tests
    if ('dcrawPath' in m) thumbs.configure({ dcrawPath: m.dcrawPath });
    await thumbs.renderThumb(m.file, m.out, m.big);
    port.postMessage({ id: m.id, ok: true });
  } catch (err) {
    port.postMessage({ id: m.id, ok: false, error: String((err && err.message) || err), code: err && err.code });
  }
});
port.postMessage({ type: 'ready', pid: process.pid });
