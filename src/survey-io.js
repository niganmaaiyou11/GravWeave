"use strict";
// Read big-endian fixed-length SEG-Y traces. Registration uses the actual image bounds supplied by the user.
function seismicSection(buffer){
 const d=new DataView(buffer);
 if(d.byteLength<3600)throw Error("SEG-Y 文件头不完整");
 const ns=d.getUint16(3220),type=d.getUint16(3224),extra=d.getInt16(3504);
 const size=({1:4,2:4,3:2,5:4,8:1})[type];
 if(!ns||!size||extra<0)throw Error("仅支持定长、大端 SEG-Y，样本格式 1/2/3/5/8");
 const start=3600+3200*extra,stride=240+ns*size,n=(d.byteLength-start)/stride;
 if(n<=0||!Number.isInteger(n))throw Error("道长度不一致或数据截断");
 const width=Math.min(2048,n),height=Math.min(2048,ns),pixels=new Float32Array(width*height);
 for(let i=0;i<n;i++){
   const len=d.getUint16(start+i*stride+114);
   if(len&&len!==ns)throw Error("当前不支持变长道");
 }
 let power=0;
 for(let i=0;i<width;i++)for(let j=0;j<height;j++){
   const k=start+Math.floor(i*n/width)*stride+240+Math.floor(j*ns/height)*size;
   let v;
   if(type===1){
     const bits=d.getUint32(k);
     v=(bits>>>31?-1:1)*(bits&0xffffff)*16**(((bits>>>24)&127)-64)/16777216;
   }else v=type===2?d.getInt32(k):type===3?d.getInt16(k):type===5?d.getFloat32(k):d.getInt8(k);
   if(!Number.isFinite(v)||Math.abs(v)>3e38)throw Error("地震振幅异常，请核对编码");
   pixels[j*width+i]=v;power+=v*v;
 }
 const rms=Math.sqrt(power/pixels.length)||1;
 return {width,height,n,ns,pixels:Uint8ClampedArray.from(pixels,v=>128+42*v/rms)};
}
function parseLas(text){
 let section="",nil=-999.25,wrap=false;
 const channels=[],rows=[];
 for(const raw of text.split(/\r?\n/)){
   const line=raw.trim();
   if(!line||line.startsWith("#"))continue;
   if(line.startsWith("~")){section=line[1]?.toUpperCase();continue;}
   if(section==="C"){
     const m=line.match(/^([^\s.]+)\s*\.([^\s:]*)/);
     if(!m)throw Error("LAS 曲线定义无效");
     channels.push({name:m[1],unit:m[2]});
   }
   if(section==="V"&&/^WRAP\s*\.\s*YES/i.test(line))wrap=true;
   if(section==="W"&&/^NULL\s*\./i.test(line))nil=Number(line.split(":")[0].replace(/^NULL\s*\./i,"").trim());
   if(section==="A"){
     const values=line.split(/\s+/).map(Number);
     if(values.length!==channels.length||!values.every(Number.isFinite)||wrap)throw Error("仅支持 LAS 2.0 单行、空白分列井曲线");
     rows.push(values.map(x=>x===nil?null:x));
   }
 }
 if(!rows.length||channels.length<3||!/^m$/i.test(channels[0].unit))throw Error("需深度单位 m 及密度、磁性曲线");
 return {channels,rows};
}
function parseAseg(def,text){
 const fields=[];
 for(const line of def.split(/\r?\n/)){
   if(!/^\s*DEFN/i.test(line)||/RT\s*=\s*COMM/i.test(line))continue;
   for(const item of line.split(";").slice(1)){
     const match=item.trim().match(/^([^:]+):\s*(\d*)([AIFED])(\d+)(?:\.\d+)?/i);
     if(!match)continue;
     const repeat=Number(match[2]||1),width=+match[4];
     if(!width||!repeat||repeat+fields.length>512)throw Error("无效列宽或字段数超限");
     const nil=item.match(/NULL\s*=\s*([^,;\s]+)/i)?.[1];
     for(let i=0;i<repeat;i++)fields.push({name:match[1].trim()+(repeat>1?i+1:""),width,nil});
   }
 }
 if(fields.length<3)throw Error("DFN 未识别出至少三个定宽字段");
 const rows=[];
 for(const line of text.split(/\r?\n/)){
   if(!line.trim()||line.startsWith("COMM"))continue;
   let start=0;
   const row=fields.map(({width,nil})=>{
     const s=line.slice(start,start+=width).trim().replace(/[dD]([+-]?\d+)$/,"E$1");
     return !s||s===nil||Number(s)===Number(nil)?NaN:Number(s);
   });
   if(line.length<start)throw Error("数据记录短于 DFN 规定宽度");
   rows.push(row);
 }
 if(!rows.length||rows.length>1e6)throw Error("需 1 至 100 万条记录");
 return {fields,rows};
}
if(typeof module!=="undefined")module.exports={seismicSection,parseLas,parseAseg};
async function importSurveyFile(type){
 const owner=p;
 const accept={las:".las",aseg:".dfn,.dat,.xyz",section:".png,.jpg,.jpeg,.sgy,.segy",photo:".tif,.tiff"};
 const input=document.createElement("input");input.type="file";input.accept=accept[type];input.multiple=type==="aseg";
 const files=await new Promise(resolve=>{input.onchange=()=>resolve([...input.files]);input.oncancel=()=>resolve([]);input.click();});
 if(!files.length)return;
 check(files.every(f=>f.size<=128*1024*1024),"单文件最大 128 MiB");
 const f=files[0],guard=()=>check(owner===p,"测线已改变，请重新导入");
 guard();
 if(type==="las"){
   const {channels,rows}=parseLas(await f.text());
   const opts=channels.map(({name,unit},i)=>[String(i),name+" ("+unit+")"]).slice(1);
   guard();
   fieldsDialog("LAS 直孔物性　"+rows.length+" 行",[
    ["孔口东坐标 / m",p.east||0],["孔口北坐标 / m",p.north||0],["孔口高程 / m",0],["密度列",opts[0][0],opts],["磁性列",opts[1][0],opts],
    ["密度倍率 → kg/m³",1],["扣除背景密度 kg/m³",0],["磁性倍率 → "+(p.kind==="M"?"A/m":"SI"),1],["采样步长（行）",Math.ceil(rows.length/2000)]
   ],([e,n,h,g,m,sg,ref,sm,stride])=>{
    guard();check(g!==m&&Number.isInteger(stride)&&stride>0&&sg>0&&sm!==0,"请检查曲线、倍率和采样间隔");
    const holes=rows.filter((r,i)=>i%stride===0&&r[0]>0&&r[g]!=null&&r[m]!=null).map(r=>[e,n,h,r[0],r[g]*sg-ref,r[m]*sm]);
    check(holes.length&&holes.length+(p.holes?.length||0)<=2000,"无有效样本或合计超过 2000 行");
    change(q=>q.holes=[...(q.holes||[]),...holes],"新增 "+holes.length+" 个直孔样本");
   });return;
 }
 if(type==="aseg"){
   const def=files.find(f=>/\.dfn$/i.test(f.name)),dat=files.find(f=>f!==def);
   check(def&&dat&&files.length===2,"请同时选择 DFN 和对应数据文件");
   const {fields,rows}=parseAseg(await def.text(),await dat.text());
   const opts=fields.map(({name},i)=>[String(i),name]);
   const col=(re,i)=>opts.find(x=>re.test(x[1]))?.[0]||String(i);
   guard();
   fieldsDialog("ASEG-GDF2　定宽记录",[["东坐标 / m",col(/^EAST/i,0),opts],["北坐标 / m",col(/^NORTH/i,1),opts],["测量值",col(/MAG|GRAV/i,2),opts]],indices=>{
     guard();check(new Set(indices).size===3,"请选择不同字段");
     const valid=rows.map(r=>indices.map(i=>r[i])).filter(r=>r.every(Number.isFinite));
     check(valid.length,"未找到有效数值行");
     change(q=>q.mapData={name:dat.name,rows:valid},"已导入 "+valid.length+" 点，忽略缺失 "+(rows.length-valid.length)+" 行");switchView("map");
   });return;
 }
 const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
 let box,summary="";
 if(type==="photo"){
   const tif=await libs.tiff.fromArrayBuffer(await f.arrayBuffer()),im=await tif.getImage();
   box=im.getBoundingBox();
   const keys=im.getGeoKeys()||{},epsg=keys.ProjectedCSTypeGeoKey;
   check(!keys.GeographicTypeGeoKey||epsg,"请先将影像投影至工区的米制坐标系");
   check(!epsg||!/^EPSG:/i.test(owner.crs)||owner.crs.toUpperCase()==="EPSG:"+epsg,"影像与工区 CRS 不同，请先重投影");
   check(im.getSamplesPerPixel()>=3,"需要 RGB 或多波段 GeoTIFF");
   const factor=Math.max(1,im.getWidth()/2048,im.getHeight()/2048);
   canvas.width=Math.ceil(im.getWidth()/factor);canvas.height=Math.ceil(im.getHeight()/factor);
   const bands=await im.readRasters({width:canvas.width,height:canvas.height,samples:[0,1,2]});
   const pixels=ctx.createImageData(canvas.width,canvas.height);
   for(let k=0;k<3;k++){
     const [a,b]=limits(bands[k]);
     for(let j=0;j<bands[k].length;j++)pixels.data[j*4+k]=255*(bands[k][j]-a)/(b-a||1);
   }
   for(let i=3;i<pixels.data.length;i+=4)pixels.data[i]=255;
   ctx.putImageData(pixels,0,0);
   summary="前三波段按 RGB 拉伸，请核对投影和范围。";
 }else if(/\.(sgy|segy)$/i.test(f.name)){
   const a=seismicSection(await f.arrayBuffer());canvas.width=a.width;canvas.height=a.height;
   const pixels=ctx.createImageData(a.width,a.height);
   a.pixels.forEach((v,i)=>pixels.data.set([v,v,v,255],4*i));ctx.putImageData(pixels,0,0);
   summary=a.n+" 道 × "+a.ns+" 样点。请按已知深度配准，未进行时深转换。";
 }else{
   const bitmap=await createImageBitmap(f);
   const factor=Math.max(1,bitmap.width/2048,bitmap.height/2048);
   canvas.width=Math.ceil(bitmap.width/factor);canvas.height=Math.ceil(bitmap.height/factor);
   ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
 }
 guard();
 const photo=type==="photo",key=photo?"mapPhoto":"sectionPhoto";
 const [x0,z0,x1,z1]=box||[extent[0],-100,extent[1],Math.max(...p.terrain.map(r=>r[1]))];
 fieldsDialog(photo?"平面影像配准":"剖面底图配准",[[photo?"西界 E":"起始里程",x0],[photo?"东界 E":"终止里程",x1],[photo?"南界 N":"底部高程",z0],[photo?"北界 N":"顶部高程",z1],["不透明度 0–1",.45]],([a,b,c,d,opacity])=>{
   guard();check(a<b&&c<d&&opacity>=0&&opacity<=1,"请检查图幅范围和不透明度");
   const src=canvas.toDataURL("image/jpeg",.95);
   change(q=>q[key]={src,name:f.name,bounds:[a,b,c,d],opacity,crs:p.crs},"已配准 "+f.name);
   switchView(photo?"map":"profile");
 });
 const note=document.createElement("p");note.textContent=summary;$("dialogBody").append(note);
}
const photoCache=new Map();
function drawRegistered(ctx,layer,X,Y){
 if(!layer)return;
 const {src,bounds:[a,b,c,d],opacity}=layer;
 if(!photoCache.has(src)){
   const img=new Image();
   img.onload=()=>{if(p){draw();redrawAux();}};
   img.src=src;
   if(photoCache.size>=8)photoCache.delete(photoCache.keys().next().value);
   photoCache.set(src,img);
 }
 const img=photoCache.get(src);
 if(!img.complete||!img.naturalWidth)return;
 ctx.save();ctx.globalAlpha=opacity;ctx.drawImage(img,X(a),Y(d),X(b)-X(a),Y(c)-Y(d));ctx.restore();
}
