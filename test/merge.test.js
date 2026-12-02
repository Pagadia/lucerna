// Test: Ausrichtung, Fokus-Stacking, HDR-Verhältnis (synthetische Bilder) – Aufruf: node test/merge.test.js
// Synthetische Tests: Ausrichtung, Fokus, HDR
const M=require(require('path').join(__dirname, '../src/backend/merge.js'));
const W=1200,H=800;
function scene(x,y){ // Struktur: Kreise + Streifen + Rauschen-frei
  const a=Math.sin(x*0.05)*Math.cos(y*0.037)*0.5+0.5; const b=((Math.floor(x/40)+Math.floor(y/40))%2)*0.3;
  const c=Math.hypot(x-600,y-400)<150?0.4:0; return 0.03+0.5*(0.5*a+b+c)/1.2; }
function render(s,tx,ty,gain,blurL,blurR){const d=new Uint16Array(W*H*3);const cx=W/2,cy=H/2;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){ // Bildpunkt (x,y) des Fotos zeigt Szene an Referenzpunkt
    const rx=(x+0.5-cx-tx)/s+cx-0.5, ry=(y+0.5-cy-ty)/s+cy-0.5;
    let v=scene(rx,ry); const blur=(rx<W/2)?blurL:blurR; if(blur){v=(v+scene(rx+blur,ry)+scene(rx-blur,ry)+scene(rx,ry+blur)+scene(rx,ry-blur))/5;}
    v=Math.min(1,v*gain); const i=(y*W+x)*3; d[i]=d[i+1]=d[i+2]=Math.round(v*65535);}
  return d;}
const ref=render(1,0,0,1,0,0);
const rp=M.prep(ref,W,H);
for(const [s,tx,ty] of [[1,7,-4],[1.012,-3,5],[0.99,12,9]]){
  const mv=render(s,tx,ty,1,0,0);const t0=Date.now();const a=M.estimate(rp,M.prep(mv,W,H));
  console.log('soll',s,tx,ty,'ist',a.s.toFixed(4),a.tx.toFixed(2),a.ty.toFixed(2),'err',a.err.toFixed(3),(Date.now()-t0)+'ms');}
// HDR-Belichtungsverhältnis
const dk=render(1,4,0,0.25,0,0);const a=M.estimate(rp,M.prep(dk,W,H));console.log('HDR align',a.tx.toFixed(2),a.ty.toFixed(2),'k',M.exposureRatio(rp,M.prep(dk,W,H),a).toFixed(3));
// Fokus: links scharf in A, rechts scharf in B
const A=render(1,0,0,1,0,6),B=render(1.01,3,2,1,6,0);
const st=new M.Stack('focus',W,H);st.setRef(A);st.add(A,{isRef:true});const ab=st.add(B,{});const R=st.finish();
const sharpRef=render(1,0,0,1,0,0);let eL=0,eR=0,eA=0;for(let y=100;y<700;y++)for(let x=100;x<1100;x++){const i=(y*W+x)*3;const e=Math.abs(R[i]-sharpRef[i])/65535;const ea=Math.abs(A[i]-sharpRef[i])/65535;if(x<600)eL+=e;else eR+=e;eA+=ea;}
console.log('Fokus align',ab.s.toFixed(4),ab.tx.toFixed(2),ab.ty.toFixed(2),'Fehler Ergebnis',((eL+eR)/600000).toFixed(4),'nur A',(eA/600000).toFixed(4));
const rf=M.prep(ref,W,H,4096);
for(const [s,tx,ty] of [[1,7,-4],[1.012,-3,5],[0.99,12,9]]){const mv=render(s,tx,ty,1,0,0);const a0=M.estimate(rp,M.prep(mv,W,H));const a=M.refine(rf,M.prep(mv,W,H,4096),a0);console.log('fein soll',s,tx,ty,'ist',a.s.toFixed(4),a.tx.toFixed(2),a.ty.toFixed(2));}
