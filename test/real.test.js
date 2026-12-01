process.env.LUCERNA_DCRAW='/home/claude/fake/libraw_emu.py';
const B=require('../src/backend/backend.js'),sharp=require('sharp');
(async()=>{
 B.init({dataDir:'/tmp/lucerna-real'});
 let t=Date.now(); const L=await B.listFolder('/home/claude/testfotos'); console.log('list ms',Date.now()-t,L.files.length, L.files.map(f=>f.meta?'m':'-').join(''));
 t=Date.now(); const M=await B.getMetaBatch(L.files.map(f=>f.path)); console.log('meta ms',Date.now()-t, M['/home/claude/testfotos/DSC00186.ARW'].meta.lens);
 t=Date.now(); const L2=await B.listFolder('/home/claude/testfotos'); console.log('list2 ms',Date.now()-t, L2.files.map(f=>f.meta?'m':'-').join(''));
 t=Date.now(); const th=await B.getThumbFile('/home/claude/testfotos/DSC00186.ARW'); console.log('thumb ms',Date.now()-t,(await sharp(th).metadata()).width);
 t=Date.now(); const big=await B.getThumbFile('/home/claude/testfotos/DSC00186.ARW',{big:true}); console.log('big ms',Date.now()-t,(await sharp(big).metadata()).width);
 t=Date.now(); const p=await B.loadPreview('/home/claude/testfotos/DSC00186.ARW',{dist:true,vig:true,ca:true}); console.log('preview ms',Date.now()-t,p.w,p.h,p.fullW,p.fullH,JSON.stringify(p.lens));
 t=Date.now(); const r=await B.exportImages([{path:'/home/claude/testfotos/DSC00186.ARW',settings:{exposure:0.3,shadows:20}}],{format:'jpeg',quality:90,target:'folder',folder:'/tmp/realexp',resize:{mode:'none'}},(x)=>process.stdout.write(x.phase+' '));
 console.log('\nexport ms',Date.now()-t,JSON.stringify(r));
 const m=await sharp(r[0].dest).metadata(); console.log(m.width,m.height);
 process.exit(0);
})().catch(e=>{console.error(e);process.exit(1)});
