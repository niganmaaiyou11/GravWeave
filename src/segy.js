"use strict";
// SEG-Y rev 0/1. Offsets are zero-based. Keep native amplitudes separate from backdrop pixels.
const GWSegy=(()=>{
 const widths={1:4,2:4,3:2,5:4,8:1};
 async function read(file,start,length){
   const bytes=await file.slice(start,start+length).arrayBuffer();
   if(bytes.byteLength!==length)throw Error("文件截断或已更改 @ "+start);
   return new DataView(bytes);
 }
 async function scan(file,endian="auto",signal,progress=()=>{},checkpoint={}){
   const h=await read(file,0,3600);
   const le=endian==="little"||(endian==="auto"&&!widths[h.getUint16(3224)]);
   const format=h.getUint16(3224,le),size=widths[format],ns=h.getUint16(3220,le),dt=h.getUint16(3216,le);
   const rev=h.getUint16(3500,le),extra=h.getInt16(3504,le),fixed=h.getUint16(3502,le);
   if(!size)throw Error("不支持的编码或字节序 @ 3224");
   if(rev>=512||extra<0||fixed>1)throw Error("仅支持常规 Rev 0/1 和已知扩展文本头数 @ 3500");
   const start=3600+3200*extra;
   // The caller only retains a partial scan for the same source SHA-256 and byte order.
   const traces=checkpoint.traces||[];
   let {pos=start,min=Infinity,max=0,conflicts=0}=checkpoint;
   let block,base=0;
   while(pos<file.size){
     signal?.throwIfAborted();
     if(traces.length>=1000000)throw Error("当前索引上限为 100 万道");
     if(pos+240>file.size)throw Error("道头截断 @ "+pos);
     if(!block||pos+240>base+block.byteLength){
       base=pos;
       Object.assign(checkpoint,{pos,min,max,conflicts,traces});
       progress(pos/file.size);
       signal?.throwIfAborted();
       block=await read(file,pos,Math.min(1024*1024,file.size-pos));
     }
     const off=pos-base,u=k=>block.getUint16(off+k,le),s=k=>block.getInt16(off+k,le),i=k=>block.getInt32(off+k,le);
     const n=u(114)||ns,interval=u(116)||dt,scalar=s(70),scale=scalar<0?-1/scalar:scalar||1;
     const timeScale=rev>=256?s(214):0;
     if(!n||!interval)throw Error("缺少样点数或采样间隔 @ "+pos);
     if(pos+240+n*size>file.size)throw Error("振幅截断 @ "+pos);
     if((dt&&dt!==interval)||(fixed&&ns!==n))conflicts++;
     traces.push({pos,n,interval,id:i(0),shot:i(8),channel:i(12),cdp:i(20),offset:i(36),scalar,
       x:i(72)*scale,y:i(76)*scale,units:u(88),delay:s(108)*(timeScale<0?-1/timeScale:timeScale||1),
       cdpX:i(180)*scale,cdpY:i(184)*scale,inline:i(188),crossline:i(192)});
     min=Math.min(min,n);max=Math.max(max,n);
     pos+=240+n*size;
     if(signal?.aborted)Object.assign(checkpoint,{pos,min,max,conflicts,traces});
   }
   signal?.throwIfAborted();
   if(!traces.length)throw Error("没有地震道 @ "+start);
   const textBytes=new Uint8Array(h.buffer,0,3200);
   const cp037="\u0000\u0001\u0002\u0003\u009c\t\u0086\u007f\u0097\u008d\u008e\u000b\f\r\u000e\u000f\u0010\u0011\u0012\u0013\u009d\u0085\b\u0087\u0018\u0019\u0092\u008f\u001c\u001d\u001e\u001f\u0080\u0081\u0082\u0083\u0084\n\u0017\u001b\u0088\u0089\u008a\u008b\u008c\u0005\u0006\u0007\u0090\u0091\u0016\u0093\u0094\u0095\u0096\u0004\u0098\u0099\u009a\u009b\u0014\u0015\u009e\u001a \u00a0\u00e2\u00e4\u00e0\u00e1\u00e3\u00e5\u00e7\u00f1\u00a2.<(+|&\u00e9\u00ea\u00eb\u00e8\u00ed\u00ee\u00ef\u00ec\u00df!$*);\u00ac-/\u00c2\u00c4\u00c0\u00c1\u00c3\u00c5\u00c7\u00d1\u00a6,%_>?\u00f8\u00c9\u00ca\u00cb\u00c8\u00cd\u00ce\u00cf\u00cc`:#@'=\"\u00d8abcdefghi\u00ab\u00bb\u00f0\u00fd\u00fe\u00b1\u00b0jklmnopqr\u00aa\u00ba\u00e6\u00b8\u00c6\u00a4\u00b5~stuvwxyz\u00a1\u00bf\u00d0\u00dd\u00de\u00ae^\u00a3\u00a5\u00b7\u00a9\u00a7\u00b6\u00bc\u00bd\u00be[]\u00af\u00a8\u00b4\u00d7{ABCDEFGHI\u00ad\u00f4\u00f6\u00f2\u00f3\u00f5}JKLMNOPQR\u00b9\u00fb\u00fc\u00f9\u00fa\u00ff\\\u00f7STUVWXYZ\u00b2\u00d4\u00d6\u00d2\u00d3\u00d50123456789\u00b3\u00db\u00dc\u00d9\u00da\u009f";
   const ascii=new TextDecoder("latin1").decode(textBytes),ebcdic=Array.from(textBytes,b=>cp037[b]).join("");
   const printable=s=>s.replace(/[^ -~]/g,"").length;
   const isEBCDIC=printable(ebcdic)>printable(ascii);
   const text=(isEBCDIC?ebcdic:ascii).match(/[\s\S]{80}/g).join("\n");
   return {file,le,format,size,ns,dt,rev,fixed,measurement:h.getUint16(3254,le),start,traces,min,max,conflicts,text,isEBCDIC};
 }
 async function samples(index,k){
   const {file,le,size,format,traces}=index,{pos,n}=traces[k];
   const d=await read(file,pos+240,n*size),values=new Float64Array(n);
   for(let j=0;j<n;j++){
     const o=j*size;
     if(format===1){
       const bits=d.getUint32(o,le);
       values[j]=(bits>>>31?-1:1)*(bits&0xffffff)*16**(((bits>>>24)&127)-64)/16777216;
     }else values[j]=format===2?d.getInt32(o,le):format===3?d.getInt16(o,le):format===5?d.getFloat32(o,le):d.getInt8(o);
     if(!Number.isFinite(values[j]))throw Error("振幅无效 @ "+(pos+240+o));
   }
   return values;
 }
 function subset({file,start,traces},first,last){
   if(!Number.isInteger(first)||!Number.isInteger(last)||first<1||last>traces.length||last<first)throw Error("道范围无效");
   return new Blob([file.slice(0,start),file.slice(traces[first-1].pos,traces[last]?.pos??file.size)]);
 }
 return {scan,samples,subset};
})();
if(typeof module!=="undefined")module.exports=GWSegy;
