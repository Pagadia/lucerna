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
