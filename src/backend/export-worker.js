'use strict';
// Lucerna – Export-Worker: rechnet einen Streifen des Bildes in voller Auflösung
const { parentPort } = require('worker_threads');
const P = require('../shared/pipeline');

parentPort.on('message', (m) => {
  try {
    if (m.cmd === 'render') {
      const src = new Uint16Array(m.srcSab);
      const r = P.render(src, m.w, m.h, m.isRaw, m.settings, m.guides, { y0: m.y0, y1: m.y1, out: 'rgb16', scale: 1, crop: m.crop });
      new Uint16Array(m.procSab).set(r.data, m.y0 * m.w * 3);
      parentPort.postMessage({ ok: true });
    } else if (m.cmd === 'lens') {
      const r = P.correctLens(new Uint16Array(m.srcSab), m.w, m.h, m.lc, m.flags, m.y0, m.y1);
      new Uint16Array(m.outSab).set(r, m.y0 * m.w * 3);
      parentPort.postMessage({ ok: true });
    } else if (m.cmd === 'geom') {
      const src = new Uint16Array(m.procSab), out = new Uint16Array(m.outSab);
      const map = P.frameToSourceFn(m.w, m.h, m.geom), p = [0, 0];
      const sw = m.w, sh = m.h;
      for (let y = m.y0; y < m.y1; y++) {
        for (let x = 0; x < m.ow; x++) {
          map(m.ox + x + 0.5, m.oy + y + 0.5, p);
          let fx = p[0] - 0.5, fy = p[1] - 0.5;
          if (fx < 0) fx = 0; if (fy < 0) fy = 0;
          if (fx > sw - 1) fx = sw - 1; if (fy > sh - 1) fy = sh - 1;
          const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
          const ax = fx - x0, ay = fy - y0;
          const i00 = (y0 * sw + x0) * 3, i10 = (y0 * sw + x1) * 3, i01 = (y1 * sw + x0) * 3, i11 = (y1 * sw + x1) * 3;
          const j = (y * m.ow + x) * 3;
          for (let k = 0; k < 3; k++) {
            const t = src[i00 + k] + (src[i10 + k] - src[i00 + k]) * ax;
            const b = src[i01 + k] + (src[i11 + k] - src[i01 + k]) * ax;
            out[j + k] = t + (b - t) * ay + 0.5;
          }
        }
      }
      parentPort.postMessage({ ok: true });
    }
  } catch (e) {
    parentPort.postMessage({ error: e.message });
  }
});
