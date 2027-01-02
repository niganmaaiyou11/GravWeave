"use strict";
// Read big- or little-endian SEG-Y traces (fixed or variable length, sample formats 1/2/3/5/8).
function seismicSection(buffer, opts = {}){
 const d=new DataView(buffer);
 if(d.byteLength<3600)throw Error("SEG-Y 文件头不完整");
 const validFmt=f=>({1:4,2:4,3:2,5:4,8:1})[f];
 const pickEndian=(le)=>{
   const ns=d.getUint16(3220,le),tp=d.getUint16(3224,le),ex=d.getInt16(3504,le);
   return Boolean(ns>0&&validFmt(tp)&&ex>=0&&3600+3200*ex<=d.byteLength);
 };
 const le=opts.endian==="little"?true:opts.endian==="big"?false:pickEndian(false)?false:pickEndian(true)?true:false;
 const ns0=d.getUint16(3220,le),type=d.getUint16(3224,le),extra=d.getInt16(3504,le);
 const size=validFmt(type);
 if(!ns0||!size||extra<0)throw Error("仅支持 SEG-Y 样本格式 1/2/3/5/8");
 const start=3600+3200*extra;
 const decodeSample=(off)=>{
   if(type===1){
     const bits=d.getUint32(off,le);
     return (bits>>>31?-1:1)*(bits&0xffffff)*16**(((bits>>>24)&127)-64)/16777216;
   }
   return type===2?d.getInt32(off,le):type===3?d.getInt16(off,le):type===5?d.getFloat32(off,le):d.getInt8(off);
 };
 const traceOffsets=[],traceLens=[];
 if(opts.variableLength){
   let pos=start;
   while(pos<d.byteLength){
     if(pos+240>d.byteLength)throw Error("变长道头截断");
     const len=d.getUint16(pos+114,le)||ns0;
     if(!len||pos+240+len*size>d.byteLength)throw Error("变长道数据截断");
     traceOffsets.push(pos+240);traceLens.push(len);pos+=240+len*size;
   }
   if(!traceOffsets.length)throw Error("未检测到地震道");
 }else{
   const stride=240+ns0*size,n=(d.byteLength-start)/stride;
   if(n<=0||!Number.isInteger(n))throw Error("道长度不一致或数据截断");
   for(let i=0;i<n;i++){
     const len=d.getUint16(start+i*stride+114,le);
     if(len&&len!==ns0)throw Error("当前未启用变长道读取（请传入 variableLength: true）");
     traceOffsets.push(start+i*stride+240);traceLens.push(ns0);
   }
 }
 const n=traceOffsets.length,ns=Math.max(...traceLens);
 const width=Math.min(2048,n),height=Math.min(2048,ns),pixels=new Float32Array(width*height);
 let power=0;
 for(let i=0;i<width;i++){
   const ti=Math.floor(i*n/width),tOff=traceOffsets[ti],tLen=traceLens[ti];
   for(let j=0;j<height;j++){
     const si=Math.min(tLen-1,Math.floor(j*tLen/height));
     const v=decodeSample(tOff+si*size);
     if(!Number.isFinite(v)||Math.abs(v)>3e38)throw Error("地震振幅异常，请核对编码");
     pixels[j*width+i]=v;power+=v*v;
   }
 }
 const rms=Math.sqrt(power/pixels.length)||1;
 return {width,height,n,ns,endian:le?"little":"big",variableLength:Boolean(opts.variableLength),traceLens,raw:pixels,pixels:Uint8ClampedArray.from(pixels,v=>128+42*v/rms)};
}
function writeSegy(traces,opts={}){
 const le=opts.endian==="little",dtUs=Math.round(opts.dtUs||2000);
 if(!Array.isArray(traces)||!traces.length)throw Error("道数组为空");
 const ns0=traces[0].length;
 let total=3600;for(const tr of traces)total+=240+tr.length*4;
 const buf=new ArrayBuffer(total),d=new DataView(buf);
 d.setUint16(3216,dtUs,le);d.setUint16(3220,ns0,le);d.setUint16(3224,5,le);d.setInt16(3504,0,le);
 let pos=3600;
 for(const tr of traces){
   d.setUint16(pos+114,tr.length,le);pos+=240;
   for(let i=0;i<tr.length;i++){d.setFloat32(pos,tr[i],le);pos+=4;}
 }
 return buf;
}
function parseLas(text){
 let section="",nil=-999.25,wrap=false,pending=[];
 const channels=[],rows=[];
 for(const raw of text.split(/\r?\n/)){
   const line=raw.trim();
   if(!line||line.startsWith("#"))continue;
   if(line.startsWith("~")){section=line[1]?.toUpperCase();pending=[];continue;}
   if(section==="C"){
     const m=line.match(/^([^\s.]+)\s*\.([^\s:]*)/);
     if(!m)throw Error("LAS 曲线定义无效");
     channels.push({name:m[1],unit:m[2]});
   }
   if(section==="V"&&/^WRAP\s*\.\s*YES/i.test(line))wrap=true;
   if(section==="W"&&/^NULL\s*\./i.test(line)){
     const parsedNil=Number(line.split(":")[0].replace(/^NULL\s*\./i,"").trim());
     if(Number.isFinite(parsedNil))nil=parsedNil;
   }
   if(section==="A"){
     const tokens=line.split(/[\s,]+/).filter(Boolean).map(Number);
     if(!tokens.every(Number.isFinite))throw Error("LAS 数据区存在非数值项");
     if(wrap){
       pending.push(...tokens);
       while(pending.length>=channels.length&&channels.length>0){
         const rec=pending.splice(0,channels.length);
         rows.push(rec.map(x=>x===nil?null:x));
       }
     }else{
       if(tokens.length!==channels.length)throw Error("LAS 单行曲线列数不匹配");
       rows.push(tokens.map(x=>x===nil?null:x));
     }
   }
 }
 if(pending.length)throw Error("LAS 换行记录不完整");
 if(!rows.length||channels.length<3||!/^m$/i.test(channels[0].unit))throw Error("需深度单位 m 及密度、磁性曲线");
 return {channels,rows,wrap,nullValue:nil};
}
function writeLas({channels,rows},opts={}){
 const wrap=Boolean(opts.wrap),nil=opts.nullValue??-999.25;
 const out=["~VERSION INFORMATION"," VERS. 2.0 : CWLS LOG ASCII STANDARD",` WRAP. ${wrap?"YES":"NO"} :`,"~WELL INFORMATION",` NULL. ${nil} : NULL VALUE`,"~CURVE INFORMATION"];
 for(const c of channels)out.push(` ${c.name}.${c.unit} :`);
 out.push("~ASCII LOG DATA");
 for(const r of rows){
   const vals=r.map(v=>v==null?String(nil):String(v));
   if(wrap&&vals.length>2){out.push(vals[0]);for(let i=1;i<vals.length;i+=2)out.push(vals.slice(i,i+2).join(" "));}
   else out.push(vals.join(" "));
 }
 return out.join("\r\n");
}
function parseAseg(def,text){
 const fields=[];
 for(const rawLine of def.split(/\r?\n/)){
   const line=rawLine.trim();
   if(!/^DEFN/i.test(line)||/RT\s*=\s*COMM/i.test(line))continue;
   for(const item of line.split(";").slice(1)){
     const match=item.trim().match(/^([^:]+):\s*(\d*)([AIFEDG])(\d+)(?:\.(\d+))?/i);
     if(!match)continue;
     const repeat=Number(match[2]||1),width=+match[4],decimals=match[5]!==undefined?+match[5]:undefined;
     if(!width||!repeat||repeat+fields.length>512)throw Error("无效列宽或字段数超限");
     const nil=item.match(/(?:NULL|MISSING)\s*=\s*([^,;:\s]+)/i)?.[1];
     for(let i=0;i<repeat;i++)fields.push({name:match[1].trim()+(repeat>1?i+1:""),width,type:match[3].toUpperCase(),decimals,nil});
   }
 }
 if(fields.length<3)throw Error("DFN 未识别出至少三个定宽字段");
 const rows=[];
 for(const line of text.split(/\r?\n/)){
   if(!line.trim()||line.startsWith("COMM"))continue;
   let start=0;
   const row=fields.map(({width,type,nil})=>{
     const raw=line.slice(start,start+=width).trim();
     if(type==="A")return !raw||raw===nil?null:raw;
     const s=raw.replace(/[dD]([+-]?\d+)$/,"E$1");
     return !s||s===nil||(nil!=null&&Number(s)===Number(nil))?NaN:Number(s);
   });
   if(line.length<start)throw Error("数据记录短于 DFN 规定宽度");
   rows.push(row);
 }
 if(!rows.length||rows.length>1e6)throw Error("需 1 至 100 万条记录");
 return {fields,rows};
}
function writeAseg(fields,rows,opts={}){
 const defaultNil=opts.nullValue??-9999;
 const def="DEFN 1 ST=RECD,RT=DATA;"+fields.map(f=>{
   const t=String(f.type||"F").toUpperCase();
   const dec=f.decimals??(t==="I"||t==="A"?0:3);
   if(t==="A")return `${f.name}:A${f.width}`+(f.nil!=null?`:NULL=${f.nil}`:"");
   const fnil=f.nil??defaultNil;
   return t==="I"?`${f.name}:I${f.width}:NULL=${fnil}`:`${f.name}:${t}${f.width}.${dec}:NULL=${fnil}`;
 }).join(";");
 const lines=rows.map(r=>fields.map((f,i)=>{
   const t=String(f.type||"F").toUpperCase();
   const dec=f.decimals??(t==="I"||t==="A"?0:3);
   const v=r[i];
   let s;
   if(t==="A"){
     s=v==null?String(f.nil??""):String(v);
     if(s.length>f.width)throw Error("字段 "+f.name+" 宽度不足");
     return s.padEnd(f.width," ");
   }
   const fnil=f.nil??defaultNil;
   if(!Number.isFinite(v))s=String(fnil);
   else if(t==="I")s=String(Math.round(v));
   else if(t==="E"||t==="D")s=v.toExponential(dec).replace("e",t==="D"?"D":"E");
   else s=v.toFixed(dec);
   if(s.length>f.width)throw Error("字段 "+f.name+" 宽度不足");
   return s.padStart(f.width," ");
 }).join(""));
 return {def,text:lines.join("\r\n")};
}
function extractGeoTiffBands(bands,width,height,opts={}){
 if(!Array.isArray(bands)||!bands.length)throw Error("GeoTIFF 波段为空");
 const noData=opts.noData;
 const out=new Uint8ClampedArray(width*height*4);
 const isNoData=v=>!Number.isFinite(v)||(noData!=null&&(v===noData||(Number.isFinite(noData)&&Math.abs(v-noData)<=1e-6*Math.max(1,Math.abs(noData)))));
 for(let c=0;c<3;c++){
   const src=bands[Math.min(c,bands.length-1)];
   let lo=Infinity,hi=-Infinity;
   for(let j=0;j<src.length;j++){const v=src[j];if(!isNoData(v)){if(v<lo)lo=v;if(v>hi)hi=v;}}
   if(!Number.isFinite(lo))lo=hi=0;
   const span=hi-lo||1;
   for(let j=0;j<width*height;j++){
     const v=src[j];
     out[j*4+c]=isNoData(v)?0:Math.max(0,Math.min(255,255*(v-lo)/span));
   }
 }
 for(let j=0;j<width*height;j++){
   const miss=bands.some(b=>isNoData(b[j]));
   out[j*4+3]=miss?0:255;
 }
 return out;
}
function twtToDepth(twt,velocityModel,unit="ms"){
  if(!Number.isFinite(twt)||twt<0)throw Error("双程时间须为非负有限数");
  if(unit!=="ms"&&unit!=="s")throw Error("时间单位须为 ms 或 s");
  const t=unit==="ms"?twt*0.001:twt;
  const vm=velocityModel||{type:"constant",v0:2500};
  if(vm.type==="constant"){
    if(!Number.isFinite(vm.v0)||vm.v0<=0)throw Error("速度 v0 须为正数 (m/s)");
    return 0.5*vm.v0*t;
  }
  if(vm.type==="gradient"){
    const v0=+vm.v0,k=+(vm.k??0);
    if(!Number.isFinite(v0)||v0<=0||!Number.isFinite(k))throw Error("线性速度参数无效");
    if(Math.abs(k)<1e-12)return 0.5*v0*t;
    return (v0/k)*(Math.exp(0.5*k*t)-1);
  }
  if(vm.type==="layered"){
    // Interval velocity (v_int) integration across TWT layers; does not apply Dix RMS-to-interval conversion.
    const layers=vm.layers;
    if(!Array.isArray(layers)||!layers.length)throw Error("分层速度至少需 1 层");
    let checkT=0;
    for(const [i,ly] of layers.entries()){
      const tEnd=unit==="ms"?ly.tEnd*0.001:ly.tEnd,v=+ly.v;
      if(!Number.isFinite(tEnd)||tEnd<=checkT||!Number.isFinite(v)||v<=0)throw Error("第 "+(i+1)+" 层速度或截止时间无效");
      checkT=tEnd;
    }
    let prevT=0,depth=0;
    for(const ly of layers){
      const tEnd=unit==="ms"?ly.tEnd*0.001:ly.tEnd,v=+ly.v;
      const dt=Math.min(t,tEnd)-prevT;
      if(dt>0)depth+=0.5*v*dt;
      prevT=tEnd;
      if(t<=tEnd)return depth;
    }
    const lastV=+layers.at(-1).v;
    return depth+0.5*lastV*(t-prevT);
  }
  throw Error("不支持的速度模型类型："+vm.type);
}
function solve3x3(A,b){
  const m=A.map((r,i)=>[...r,b[i]]);
  for(let col=0;col<3;col++){
    let piv=col;
    for(let r=col+1;r<3;r++)if(Math.abs(m[r][col])>Math.abs(m[piv][col]))piv=r;
    if(Math.abs(m[piv][col])<1e-12)throw Error("控制点共线或退化，无法拟合仿射配准");
    [m[col],m[piv]]=[m[piv],m[col]];
    const d=m[col][col];
    for(let j=col;j<4;j++)m[col][j]/=d;
    for(let r=0;r<3;r++)if(r!==col){const f=m[r][col];for(let j=col;j<4;j++)m[r][j]-=f*m[col][j];}
  }
  return [m[0][3],m[1][3],m[2][3]];
}
function fitControlPoints(points,width,height){
  if(!Array.isArray(points)||points.length<3)throw Error("多控制点配准至少需要 3 个控制点");
  if(!points.every(pt=>pt.length===4&&pt.every(Number.isFinite)))throw Error("每个控制点需包含 [u, v, x, z] 四个有限数");
  const ata=[[0,0,0],[0,0,0],[0,0,0]],atx=[0,0,0],atz=[0,0,0];
  for(const [u,v,x,z] of points){
    const row=[1,u,v];
    for(let i=0;i<3;i++){
      atx[i]+=row[i]*x;atz[i]+=row[i]*z;
      for(let j=0;j<3;j++)ata[i][j]+=row[i]*row[j];
    }
  }
  const cx=solve3x3(ata,atx),cz=solve3x3(ata,atz);
  const mapPt=(u,v)=>[cx[0]+cx[1]*u+cx[2]*v,cz[0]+cz[1]*u+cz[2]*v];
  const residuals=points.map(([u,v,x,z])=>{
    const [px,pz]=mapPt(u,v),dx=px-x,dz=pz-z;
    return {u,v,x,z,dx,dz,err:Math.hypot(dx,dz)};
  });
  const rmseX=Math.sqrt(residuals.reduce((s,r)=>s+r.dx*r.dx,0)/points.length);
  const rmseZ=Math.sqrt(residuals.reduce((s,r)=>s+r.dz*r.dz,0)/points.length);
  const rmseTotal=Math.hypot(rmseX,rmseZ),maxErr=Math.max(...residuals.map(r=>r.err));
  const corners=[[0,0],[width,0],[0,height],[width,height]].map(([u,v])=>mapPt(u,v));
  const xs=corners.map(c=>c[0]),zs=corners.map(c=>c[1]);
  const bounds=[Math.min(...xs),Math.max(...xs),Math.min(...zs),Math.max(...zs)];
  if(!(bounds[0]<bounds[1]&&bounds[2]<bounds[3]))throw Error("拟合后图幅范围无效");
  return {cx,cz,bounds,residuals,rmseX,rmseZ,rmseTotal,maxErr};
}
if(typeof module!=="undefined")module.exports={seismicSection,writeSegy,parseLas,writeLas,parseAseg,writeAseg,extractGeoTiffBands,twtToDepth,fitControlPoints};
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
   const nBands=im.getSamplesPerPixel();
   check(nBands>=1,"需要单波段或多波段 GeoTIFF");
   const factor=Math.max(1,im.getWidth()/2048,im.getHeight()/2048);
   canvas.width=Math.ceil(im.getWidth()/factor);canvas.height=Math.ceil(im.getHeight()/factor);
   const pick=nBands>=3?[0,1,2]:[0];
   const bands=await im.readRasters({width:canvas.width,height:canvas.height,samples:pick});
   const ndRaw=im.getGDALNoData?.();
   const rgba=extractGeoTiffBands(Array.from(pick,(_,i)=>bands[i]),canvas.width,canvas.height,{noData:Number.isFinite(ndRaw)?ndRaw:null});
   const pixels=ctx.createImageData(canvas.width,canvas.height);
   pixels.data.set(rgba);ctx.putImageData(pixels,0,0);
   summary=nBands+" 波段"+(Number.isFinite(ndRaw)?"，NoData="+ndRaw+" 已置透明":"")+"，请核对投影和范围。";
 }else if(/\.(sgy|segy)$/i.test(f.name)){
   const index=await GWSegy.scan(f),n=index.traces.length,first=index.traces[0];
   check(index.traces.every(r=>r.n===first.n&&r.interval===first.interval&&r.delay===first.delay),
     "底图需要共同的时间轴。变长道或不同采样间隔请使用「导入 SEG-Y」。");
   const width=canvas.width=Math.min(2048,n),height=canvas.height=Math.min(2048,first.n);
   const image=ctx.createImageData(width,height),values=new Float64Array(width*height);
   let norm=0;
   for(let i=0;i<width;i++){
     guard();
     const samples=await GWSegy.samples(index,Math.round(i*(n-1)/Math.max(1,width-1)));
     for(let j=0;j<height;j++){
       const v=samples[Math.round(j*(first.n-1)/Math.max(1,height-1))];
       values[j*width+i]=v;norm=Math.hypot(norm,v);
     }
   }
   const rms=norm/Math.sqrt(values.length)||1;
   values.forEach((v,i)=>{const gray=128+42*(v/rms);image.data.set([gray,gray,gray,255],4*i);});
   ctx.putImageData(image,0,0);
   summary=n+" 道 × "+first.n+" 样点。请按已知深度配准，未进行时深转换。";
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
 if(!photo){
   const gcpBtn=mkButton("多控制点配准 / 时深转换",()=>{
     const prev=p.sectionPhoto?clone(p.sectionPhoto):null;
     if(prev)delete prev.prevSectionPhoto;
     const src=canvas.toDataURL("image/jpeg",.95);
     const w=canvas.width,h=canvas.height;
     dialog("地震剖面多控制点配准与时深转换（D02）",
       '<p>每行四列：像素u, 像素v, 沿线里程 x (m), 双程时间(或高程)。保留原图与上一配准快照以供回退。</p>'+
       '<label>纵轴模式<select id="seisAxis"><option value="twt-ms">双程时间 (ms) → 深度</option><option value="twt-s">双程时间 (s) → 深度</option><option value="depth">已知高程 (m)</option></select></label>'+
       '<label>速度模型<select id="seisVelType"><option value="constant">常速 v0</option><option value="gradient">线性梯度 v0+k·z</option><option value="layered">分层速度 (JSON)</option></select></label>'+
       '<label>基准高程 / 速度参数 (v0[,k])<input id="seisVel" value="2500,0"></label>'+
       '<label>基准面高程 z0 (m)<input id="seisDatum" value="'+z1+'"></label>'+
       '<textarea id="seisGcp" rows="5" style="width:100%">0,0,'+x0+',0\n'+w+',0,'+x1+',0\n0,'+h+','+x0+',80</textarea>'+
       '<p id="seisInfo"></p>',null,null,true);
     const calcGcp=()=>{
       const axis=$("seisAxis").value,vt=$("seisVelType").value,datum=+$("seisDatum").value;
       const vParts=$("seisVel").value.trim();
       const vm=vt==="layered"?{type:"layered",layers:JSON.parse(vParts)}:vt==="gradient"?{type:"gradient",v0:+vParts.split(",")[0],k:+(vParts.split(",")[1]||0)}:{type:"constant",v0:+vParts.split(",")[0]};
       const pts=$("seisGcp").value.trim().split(/\r?\n/).map(line=>{
         const [u,v,x,val]=line.trim().split(/[,;\s]+/).map(Number);
         const z=axis==="depth"?val:datum-twtToDepth(val,vm,axis==="twt-s"?"s":"ms");
         return [u,v,x,z];
       });
       const fit=fitControlPoints(pts,w,h);
       return {fit,axis,vm,datum,pts};
     };
     const applyBtn=mkButton("应用配准（保留原图）",()=>{
       try{
         guard();const {fit,axis,vm,datum}=calcGcp();
         change(q=>q.sectionPhoto={src,originalSrc:src,prevSectionPhoto:prev,name:f.name,bounds:fit.bounds,opacity:.55,crs:p.crs,
           registration:{axis,velocityModel:vm,datum,controlPoints:fit.residuals,rmseX:fit.rmseX,rmseZ:fit.rmseZ,rmseTotal:fit.rmseTotal,maxErr:fit.maxErr}},"已多控制点配准 "+f.name+"（RMSE "+fit.rmseTotal.toFixed(2)+" m）");
         $("seisInfo").textContent="已应用：RMSE X="+fit.rmseX.toFixed(2)+" m, Z="+fit.rmseZ.toFixed(2)+" m, 总="+fit.rmseTotal.toFixed(2)+" m, 最大="+fit.maxErr.toFixed(2)+" m";
         switchView("profile");
       }catch(e){$("seisInfo").textContent="配准失败："+e.message;}
     });
     const previewBtn=mkButton("核验误差",()=>{
       try{const {fit}=calcGcp();$("seisInfo").textContent="控制点 "+fit.residuals.length+" 个 · RMSE X="+fit.rmseX.toFixed(3)+" m · Z="+fit.rmseZ.toFixed(3)+" m · 总="+fit.rmseTotal.toFixed(3)+" m · 最大="+fit.maxErr.toFixed(3)+" m";}
       catch(e){$("seisInfo").textContent="错误："+e.message;}
     });
     const rollbackBtn=mkButton("回退上一配准",()=>{
       check(prev,"无上一版本可回退");
       change(q=>q.sectionPhoto=clone(prev),"已回退剖面底图配准");
       $("seisInfo").textContent="已回退到上一配准快照";
     });
     $("actions").prepend(previewBtn,applyBtn,rollbackBtn);
   });
   $("actions").prepend(gcpBtn);
 }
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
