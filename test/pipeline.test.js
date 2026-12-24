const P = require('../src/shared/pipeline.js');
const assert = require('assert');
// Identität JPEG
const w=640,h=427; const rgb8=new Uint8Array(w*h*3);
for(let i=0;i<rgb8.length;i++) rgb8[i]=(i*37)%256;
const lin=P.srgb8ToLinear16(rgb8,3);
const g=P.buildGuides(lin,w,h);
const o=P.render(lin,w,h,false,P.defaults(false),g,{out:'rgba8'});
let maxd=0; for(let p=0;p<w*h;p++) for(let k=0;k<3;k++) maxd=Math.max(maxd,Math.abs(o.data[p*4+k]-rgb8[p*3+k]));
console.log('identity max diff',maxd); assert(maxd<=1);
assert(P.isDefault({},false));
// Performance
const W=2560,H=1707; const big=new Uint16Array(W*H*3); for(let i=0;i<big.length;i++) big[i]=(Math.sin(i*0.001)*0.5+0.5)*30000;
let t=Date.now(); const G=P.buildGuides(big,W,H); console.log('guides ms',Date.now()-t);
const s=Object.assign(P.defaults(true),{shadows:40,highlights:-50,clarity:20,vibrance:20,vignette:-20});
t=Date.now(); P.render(big,W,H,true,s,G,{out:'rgba8',scale:W/9504}); console.log('preview raw full ms',Date.now()-t);
t=Date.now(); P.render(big,W,H,true,s,G,{out:'rgba8',scale:W/9504}); console.log('preview raw 2nd ms',Date.now()-t);
// strip consistency
const full=P.render(big,W,H,true,s,G,{out:'rgb16',scale:1});
const a=P.render(big,W,H,true,s,G,{out:'rgb16',scale:1,y0:0,y1:800});
const b=P.render(big,W,H,true,s,G,{out:'rgb16',scale:1,y0:800,y1:H});
let d2=0; for(let i=0;i<a.data.length;i++) d2=Math.max(d2,Math.abs(a.data[i]-full.data[i]));
const off=800*W*3; for(let i=0;i<b.data.length;i++) d2=Math.max(d2,Math.abs(b.data[i]-full.data[off+i]));
console.log('strip diff',d2); assert(d2<=2);
// Geometrie: 90° Drehung
const sw=4,sh=2; const im=new Uint16Array(sw*sh*3); for(let p=0;p<sw*sh;p++) im[p*3]=p*1000;
const r=P.applyGeometry(im,sw,sh,{rot:90,flip:false,angle:0,crop:{x:0,y:0,w:1,h:1}});
console.log('rot90',r.w,r.h,Array.from({length:r.w*r.h},(_,p)=>r.data[p*3]/1000).join(','));
console.log('OK');

// ---- Perspektive (1.9)
const test = (n, f) => { f(); console.log('ok –', n); };
test('Perspektive: Standard ist inaktiv, Bild bleibt unverändert', () => {
  const s = P.normalize({}, true);
  assert.equal(P.perspActive(s.lens.persp), false);
  assert.equal(P.perspMatrix(300, 200, s.lens.persp), null);
  assert.equal(P.isDefault(s, true), true);
  const src = new Uint16Array(30 * 20 * 3).map((_, i) => i * 7 % 65536);
  assert.deepEqual(Array.from(P.correctLens(src, 30, 20, null, s.lens)), Array.from(src));
});
test('Perspektive: Bildmitte bleibt, Ränder abgedeckt, isDefault erkennt Änderung', () => {
  const pp = { v: 40, h: -20, aspect: 0, scale: 100 };
  const H = P.perspMatrix(3000, 2000, pp), o = [0, 0];
  P.m3apply(H, 0, 0, o);
  assert.ok(Math.abs(o[0]) < 1e-6 && Math.abs(o[1]) < 1e-6);
  // jede Ausgabe-Ecke stammt aus dem Quellbild
  const Hi = P.m3inv(H);
  for (const [x, y] of [[-1500, -1000], [1500, -1000], [1500, 1000], [-1500, 1000]]) {
    P.m3apply(Hi, x, y, o);
    assert.ok(Math.abs(o[0]) <= 1500.5 && Math.abs(o[1]) <= 1000.5, 'Ecke außerhalb: ' + o);
  }
  assert.equal(P.isDefault({ lens: { persp: pp } }, true), false);
});
test('Perspektive geführt: bekannte Verzerrung wird wiedergefunden', () => {
  const w = 3000, h = 2000, q = { v: 30, h: -12, rot: 0 };
  const Hi = P.m3inv(P.perspRaw(w, h, q)), A = [0, 0], B = [0, 0];
  const g = (t, a, b) => { P.m3apply(Hi, a[0], a[1], A); P.m3apply(Hi, b[0], b[1], B); return { t, a: [A[0] / w + 0.5, A[1] / h + 0.5], b: [B[0] / w + 0.5, B[1] / h + 0.5] }; };
  const gs = [g('v', [-600, -500], [-600, 500]), g('v', [700, -400], [700, 600]), g('h', [-800, -300], [800, -300]), g('h', [-500, 600], [900, 600])];
  const r = P.solvePerspective(w, h, { rot: 0 }, gs);
  assert.ok(Math.abs(r.v - 30) < 0.3 && Math.abs(r.h + 12) < 0.3 && Math.abs(r.angle) < 0.2, JSON.stringify(r));
  // nur eine Linie → nur Winkel
  const r1 = P.solvePerspective(w, h, { rot: 0 }, [{ t: 'v', a: [0.5, 0.2], b: [0.52, 0.8] }]);
  assert.equal(r1.v, 0); assert.equal(r1.h, 0); assert.ok(Math.abs(r1.angle - Math.atan2(0.02 * w, 0.6 * h) * 180 / Math.PI) < 0.2, JSON.stringify(r1));
});

// ---- Ebenen (2.0)
test('Ebenen: Füllmethoden wie im Browser-Canvas', () => {
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  assert.ok(near(P.blendCh('multiply', 0.5, 0.4), 0.2));
  assert.ok(near(P.blendCh('screen', 0.5, 0.4), 0.7));
  assert.ok(near(P.blendCh('overlay', 0.25, 0.6), 2 * 0.6 * 0.25));
  assert.ok(near(P.blendCh('hard-light', 0.25, 0.6), 1 - 2 * 0.4 * 0.75));
  assert.ok(near(P.blendCh('darken', 0.3, 0.6), 0.3) && near(P.blendCh('lighten', 0.3, 0.6), 0.6));
  assert.ok(near(P.blendCh('difference', 0.3, 0.6), 0.3));
  assert.ok(near(P.blendCh('soft-light', 0.5, 0.5), 0.5));
});
test('Ebenen: Überlagern mit Deckkraft und Rand', () => {
  const W = 4, H = 3, base = new Uint16Array(W * H * 3).fill(32768);
  const ov = new Uint8Array(2 * 2 * 4); for (let i = 0; i < 4; i++) { ov[i * 4] = 255; ov[i * 4 + 3] = 255; }
  P.compositeOverlay(base, W, H, ov, 2, 2, 3, 2, 0.5, 'normal'); // ragt rechts/unten hinaus
  const px = (x, y) => Array.from(base.slice((y * W + x) * 3, (y * W + x) * 3 + 3));
  assert.deepEqual(px(0, 0), [32768, 32768, 32768]);
  const p = px(3, 2); assert.ok(Math.abs(p[0] - (0.5 * 32768 + 0.5 * 65535)) < 2 && Math.abs(p[1] - 16384) < 2, JSON.stringify(p));
});
test('Ebenen: Deckkraft einer Einstellungsebene', () => {
  const m = { id: 'a', type: 'radial', cx: 0.5, cy: 0.5, rx: 0.5, ry: 0.5, feather: 0.01, adj: { exposure: 1 } };
  const pm = P.prepareMasks([Object.assign({}, m, { opacity: 40 })], 10, 10)[0];
  assert.equal(pm.op, 0.4);
  assert.equal(P.prepareMasks([Object.assign({}, m, { opacity: 0 })], 10, 10).length, 0);
  assert.equal(P.prepareMasks([m], 10, 10)[0].op, 1);
});
test('Ebenen: Text-/Bildebenen in normalize und isDefault', () => {
  const t = Object.assign(P.layerDefaults('text'), { id: 'x' });
  const n = P.normalize({ layers: [t, { type: 'unsinn' }] }, true);
  assert.equal(n.layers.length, 1);
  assert.equal(P.isDefault({ layers: [t] }, true), false);
  assert.equal(P.isDefault({ layers: [Object.assign({}, t, { hidden: true })] }, true), true);
  assert.equal(P.textPx({ size: 5 }, 2000), 100);
  assert.equal(P.imagePx({ scale: 25 }, 4000), 1000);
});
test('Negativ: Farbmaske wird herausgerechnet, Grau bleibt neutral', () => {
  const w = 200, h = 60, d = new Uint16Array(w * h * 3), gam = [0.62, 0.58, 0.55], base = [0.85, 0.45, 0.25];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const E = 0.005 * Math.pow(180, x / (w - 1)), i = (y * w + x) * 3;
    for (let c = 0; c < 3; c++) d[i + c] = Math.round(base[c] * Math.pow(10, -Math.max(0, gam[c] * (Math.log10(E) + 2.5))) * 65535);
  }
  const a = P.negAnalyze(d, w, h, null, 'farbe');
  const out = P.applyNegative(new Uint16Array(d), Object.assign({ on: true }, a));
  let prev = -1;
  for (let x = 0; x < w; x += 20) {
    const i = (30 * w + x) * 3, m = (out[i] + out[i + 1] + out[i + 2]) / 3;
    assert.ok(Math.abs(out[i] - m) < 0.02 * m + 30 && Math.abs(out[i + 2] - m) < 0.02 * m + 30, 'Farbstich bei x=' + x);
    assert.ok(out[i + 1] >= prev, 'nicht monoton'); prev = out[i + 1];
  }
  assert.equal(P.negKey({ on: false }), '');
  assert.ok(P.negKey(Object.assign({ on: true }, a)).startsWith('|n'));
});
test('Negativ: normalize, isDefault und Objektivweg', () => {
  const n = P.normalize({}, false);
  assert.equal(n.lens.neg.on, false);
  assert.equal(P.isDefault({}, false), true);
  const neg = { on: true, type: 'sw', base: [40000, 40000, 40000], white: [0.05, 0.05, 0.05], range: 2 };
  assert.equal(P.isDefault({ lens: { neg } }, false), false);
  const src = new Uint16Array([40000, 40000, 40000, 2000, 2000, 2000]);
  const out = P.correctLens(src, 2, 1, null, { neg });
  assert.equal(out[0], 0); assert.ok(out[3] > 60000); assert.equal(src[0], 40000);
});
