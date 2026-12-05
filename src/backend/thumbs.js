'use strict';
/*
 * Lucerna – Miniaturen erzeugen
 * Wird seit 1.9.1 in einem eigenen Hilfsprozess ausgeführt (thumb-proc.js): Stürzt die native
 * Bildbibliothek dort ab, läuft das Programm weiter – nur dieses eine Vorschaubild fehlt.
 * © Daniel Grüssing
 */
const fsp = require('fs').promises;
const path = require('path');
const os = require('os');
const sharp = require('sharp');
const exif = require('./exif');
const raw = require('./raw');

const IMG_EXT = new Set(['jpg', 'jpeg', 'jpe', 'png', 'tif', 'tiff', 'webp', 'avif', 'gif']);
const PREVIEW_LONG = 2048;
const THUMB_LONG = 420;
const ORIENT = {
  1: (s) => s, 2: (s) => s.flop(), 3: (s) => s.rotate(180), 4: (s) => s.flip(),
  5: (s) => s.rotate(90).flop(), 6: (s) => s.rotate(90), 7: (s) => s.rotate(270).flop(), 8: (s) => s.rotate(270)
};
const extOf = (f) => path.extname(f).slice(1).toLowerCase();
const kindOf = (f) => { const e = extOf(f); return raw.RAW_EXT.has(e) ? 'raw' : IMG_EXT.has(e) ? 'image' : null; };

// Unter Linux weniger Threads je Bild: schont Speicher und vermeidet Lastspitzen beim Einlesen großer Ordner
if (process.platform === 'linux') sharp.concurrency(Math.max(1, Math.min(4, os.cpus().length - 1)));
sharp.cache({ memory: 100, files: 0, items: 20 });

function configure(opts = {}) {
  if (opts.resourcesDir) raw.configure({ resourcesDir: opts.resourcesDir });
  if ('dcrawPath' in opts) raw.configure({ dcrawPath: opts.dcrawPath || '' });
}

/** Erzeugt die Miniatur von „file“ als JPEG unter „out“. */
async function renderThumb(file, out, big) {
  const long = big ? PREVIEW_LONG : THUMB_LONG;
  let img;
  if (kindOf(file) === 'raw') {
    const info = await exif.readFileInfoAsync(file);
    const pv = big ? info.previews[0] : exif.thumbPreview(info.previews);
    if (pv) {
      img = sharp(await exif.readPreviewJpegAsync(file, pv));
      img = (ORIENT[info.meta.orientation] || ORIENT[1])(img);
    } else {
      const d = await raw.decode(file, 'half');
      img = sharp(d.data, { raw: { width: d.w, height: d.h, channels: 3 } }).toColourspace('rgb16').gamma(1, 2.2);
    }
  } else {
    img = sharp(file, { animated: false, limitInputPixels: false }).rotate();
  }
  const tmp = out + '.' + process.pid + '.tmp';
  await img.resize(long, long, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' }).toColourspace('srgb').jpeg({ quality: big ? 88 : 82 }).toFile(tmp);
  await fsp.rename(tmp, out);
  return out;
}

module.exports = { renderThumb, configure, PREVIEW_LONG, THUMB_LONG };
