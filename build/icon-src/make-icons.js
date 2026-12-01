// Erzeugt build/icon.png (Mac, 1024 px) und build/icon.ico (Windows) aus den SVG-Vorlagen.
// Aufruf: node build/icon-src/make-icons.js
const sharp = require('sharp'), fs = require('fs'), path = require('path');
const dir = __dirname, out = path.join(dir, '..');
const big = fs.readFileSync(path.join(dir, 'icon.svg'), 'utf8');
const small = fs.readFileSync(path.join(dir, 'icon-small.svg'), 'utf8');
// Für Windows ohne Rand: nur die grüne Fläche (100..924)
const crop = (svg) => svg.replace('viewBox="0 0 1024 1024"', 'viewBox="100 100 824 824"');
const png = (svg, s) => sharp(Buffer.from(svg), { density: 72 * s / 824 * 1.25 }).resize(s, s).png().toBuffer();
(async () => {
  await sharp(Buffer.from(big)).resize(1024, 1024).png().toFile(path.join(out, 'icon.png'));
  await sharp(Buffer.from(crop(small))).resize(64, 64).png().toFile(path.join(out, '..', 'src', 'renderer', 'logo.png'));
  const sizes = [256, 128, 64, 48, 32, 24, 16];
  const imgs = [];
  for (const s of sizes) imgs.push(await png(crop(s >= 128 ? big : small), s));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let off = head.length;
  sizes.forEach((s, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(s >= 256 ? 0 : s, e); head.writeUInt8(s >= 256 ? 0 : s, e + 1);
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(imgs[i].length, e + 8); head.writeUInt32LE(off, e + 12);
    off += imgs[i].length;
  });
  fs.writeFileSync(path.join(out, 'icon.ico'), Buffer.concat([head, ...imgs]));
  console.log('icon.png, icon.ico, logo.png erstellt');
})();
