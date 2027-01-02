"use strict";
const GWTraceIO=(()=>{
 const source=typeof require==="function"?require("./segy"):GWSegy;
 const fields={id:0,shot:8,channel:12,cdp:20,offset:36,scalar:70,x:72,y:76,delay:108,inline:188,crossline:192};
 function encode(d,row,key,value,le,rev){
   if(!Object.hasOwn(fields,key)||!Number.isFinite(value))throw Error("道头字段或数值无效");
   const small=key==="delay"||key==="scalar",limit=small?32768:2147483648;
   const scale=key==="x"||key==="y"?row.scalar:key==="delay"&&rev>=256?d.getInt16(214,le):0;
   const raw=scale<0?value*(-scale):value/(scale||1);
   if(Math.abs(raw-Math.round(raw))>1e-6||Math.round(raw)<-limit||Math.round(raw)>=limit)throw Error(key+" 无法按当前比例因子精确写回");
   if(small)d.setInt16(fields[key],Math.round(raw),le);
   else d.setInt32(fields[key],Math.round(raw),le);
 }
 function edited(index,k,changes){
   const r={...index.traces[k]};
   for(const c of changes)if(c.first<=k+1&&c.last>=k+1){
     const value=c.from?r[c.from]:c.value+(k+1-c.first)*c.step;
     if(!Object.hasOwn(fields,c.key)||!Number.isFinite(value))throw Error("道头修改无效");
     r[c.key]=value;
   }
   return r;
 }
 async function write(index,opts){
   const {file,le,traces,start,rev}=index;
   const {first,last,changes=[],lo=-Infinity,hi=Infinity,transform,signal,progress}=opts;
   source.subset(index,first,last);
   if(!(lo<=hi))throw Error("时窗范围无效");
   const base=new DataView(await file.slice(0,3600).arrayBuffer()),chunks=[];
   let max=0,min=Infinity,interval=0,bytes=start;
   for(let k=first-1;k<last;k++){
     signal?.throwIfAborted();
     const r=edited(index,k,changes),i=Math.max(0,Math.ceil((lo-r.delay)*1000/r.interval-1e-8));
     const end=Math.min(r.n,1+Math.floor((hi-r.delay)*1000/r.interval+1e-8)),n=end-i;
     if(!(n>0))throw Error("第 "+(k+1)+" 道与时窗无交集");
     bytes+=240+n*4;
     if(bytes>256*1024*1024)throw Error("重编码单次上限 256 MiB，请分段导出");
     const d=new DataView(await file.slice(r.pos,r.pos+240).arrayBuffer());
     for(const key of Object.keys(fields))if(r[key]!==traces[k][key]||((key==="x"||key==="y")&&r.scalar!==traces[k].scalar))
       encode(d,r,key,r[key],le,rev);
     if(i)encode(d,r,"delay",r.delay+i*r.interval/1000,le,rev);
     if(!Number.isInteger(r.interval)||r.interval<1||r.interval>65535||n>65535)
       throw Error("Rev 1 无法无损表示该采样间隔或样点数，请保留原始 SEG-Y");
     d.setUint16(114,n,le);d.setUint16(116,r.interval,le);
     const raw=await source.samples(index,k),v=transform?transform(raw,r):raw;
     const samples=new DataView(new ArrayBuffer(n*4));
     for(let j=0;j<n;j++){
       const a=Math.fround(v[j+i]);
       if(!Number.isFinite(a))throw Error("振幅超出 IEEE 单精度范围");
       samples.setFloat32(j*4,a,le);
     }
     max=Math.max(max,n);min=Math.min(min,n);
     if(!interval)interval=r.interval;
     else if(interval!==r.interval)throw Error("采样间隔不一致，请分组导出");
     chunks.push(d.buffer,samples.buffer);progress?.((k+2-first)/(last-first+1));
   }
   signal?.throwIfAborted();
   base.setUint16(3216,interval,le);base.setUint16(3220,max,le);base.setUint16(3224,5,le);
   if(rev>=512){
     if(index.extraText>32767)throw Error("Rev 1 无法表示该扩展文本头数量");
     base.setInt16(3504,index.extraText,le);
     new Uint8Array(base.buffer).fill(0,3260,3300).fill(0,3506,3532);
   }
   base.setUint16(3500,256);base.setUint16(3502,+(max===min),le);
   return new Blob([base.buffer,file.slice(3600,start),...chunks]);
 }
 return {fields,edited,write};
})();
if(typeof module!=="undefined")module.exports=GWTraceIO;
