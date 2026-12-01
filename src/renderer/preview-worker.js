/* Lucerna – Vorschau-Worker: rechnet Streifen der Bildschirmvorschau */
importScripts('../shared/pipeline.js');
const P = self.LucernaPipeline;
const images = {}; // key -> { w, h, isRaw, data, guides, full }

self.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.cmd === 'set') {
      images[m.key] = { w: m.w, h: m.h, isRaw: m.isRaw, data: m.data, guides: m.guides, full: m.full || null };
      self.postMessage({ cmd: 'set', key: m.key });
    } else if (m.cmd === 'drop') {
      delete images[m.key];
    } else if (m.cmd === 'render') {
      const im = images[m.key];
      if (!im) { self.postMessage({ cmd: 'render', job: m.job, error: 'kein Bild' }); return; }
      const r = P.render(im.data, im.w, im.h, im.isRaw, m.settings, im.guides,
        { y0: m.y0, y1: m.y1, out: 'rgba8', scale: m.scale, crop: m.crop, full: im.full || undefined });
      const hist = P.histogram(r.data);
      self.postMessage({ cmd: 'render', job: m.job, part: m.part, y0: m.y0, data: r.data, hist }, [r.data.buffer]);
    }
  } catch (err) {
    self.postMessage({ cmd: 'render', job: m.job, error: String(err && err.stack || err) });
  }
};
