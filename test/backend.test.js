process.env.LUCERNA_DCRAW='/home/claude/fake/dcraw_emu';
const B=require('../src/backend/backend.js'); const fs=require('fs'); const sharp=require('sharp');
(async()=>{
 B.init({dataDir:'/tmp/lucerna-data'});
 console.log(await B.status());
 const L=await B.listFolder('/home/claude/testfotos');
 for(const f of L.files) console.log(f.name,f.kind,f.meta.model||'',f.meta.iso||'',f.meta.lens||'',f.meta.exposureTime||'',new Date(f.dateTaken).toISOString());
 for(const f of L.files){ const t=Date.now(); const th=await B.getThumbFile(f.path); const m=await sharp(th).metadata(); console.log('thumb',f.name,m.width,m.height,Date.now()-t,'ms'); }
 for(const f of L.files){ const p=await B.loadPreview(f.path); console.log('preview',f.name,p.w,p.h,p.isRaw,p.data.length===p.w*p.h*3,p.warning||''); }
 await B.writeSidecar(L.files[0].path,{rating:4,flag:1,settings:{exposure:0.5}});
 console.log('sidecar',await B.readSidecar(L.files[0].path));
 const items=L.files.filter(f=>/JPG|ARW|png/.test(f.name)).map(f=>({path:f.path,settings:{exposure:0.3,contrast:20,geom:{rot:90,angle:3,crop:{x:0.1,y:0.1,w:0.8,h:0.8}}}}));
 const t=Date.now();
 const r=await B.exportImages(items,{format:'jpeg',quality:88,target:'folder',folder:'/tmp/lucerna-export',resize:{mode:'long',value:1200}},p=>{});
 console.log(r, Date.now()-t,'ms');
 for(const x of r) if(x.ok){const m=await sharp(x.dest).metadata(); console.log(x.dest,m.width,m.height,m.exif?m.exif.length:0, m.icc?'icc':'');}
 const r2=await B.exportImages([items[0]],{format:'tiff',target:'folder',folder:'/tmp/lucerna-export',resize:{mode:'none'}});
 const m2=await sharp(r2[0].dest).metadata(); console.log('tiff',m2.width,m2.height,m2.depth);
 process.exit(0);
})().catch(e=>{console.error(e);process.exit(1)});
