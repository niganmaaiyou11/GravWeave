"use strict";
// SEG-Y rev 0/1/2.0/2.1. Offsets are zero-based. Keep native amplitudes separate from backdrop pixels.
const GWSegy=(()=>{
 const widths={1:4,2:4,3:2,5:4,6:8,7:3,8:1,9:8,10:4,11:2,12:8,15:3,16:1};
 const cp037="\u0000\u0001\u0002\u0003\u009c\t\u0086\u007f\u0097\u008d\u008e\u000b\f\r\u000e\u000f\u0010\u0011\u0012\u0013\u009d\u0085\b\u0087\u0018\u0019\u0092\u008f\u001c\u001d\u001e\u001f\u0080\u0081\u0082\u0083\u0084\n\u0017\u001b\u0088\u0089\u008a\u008b\u008c\u0005\u0006\u0007\u0090\u0091\u0016\u0093\u0094\u0095\u0096\u0004\u0098\u0099\u009a\u009b\u0014\u0015\u009e\u001a \u00a0\u00e2\u00e4\u00e0\u00e1\u00e3\u00e5\u00e7\u00f1\u00a2.<(+|&\u00e9\u00ea\u00eb\u00e8\u00ed\u00ee\u00ef\u00ec\u00df!$*);\u00ac-/\u00c2\u00c4\u00c0\u00c1\u00c3\u00c5\u00c7\u00d1\u00a6,%_>?\u00f8\u00c9\u00ca\u00cb\u00c8\u00cd\u00ce\u00cf\u00cc`:#@'=\"\u00d8abcdefghi\u00ab\u00bb\u00f0\u00fd\u00fe\u00b1\u00b0jklmnopqr\u00aa\u00ba\u00e6\u00b8\u00c6\u00a4\u00b5~stuvwxyz\u00a1\u00bf\u00d0\u00dd\u00de\u00ae^\u00a3\u00a5\u00b7\u00a9\u00a7\u00b6\u00bc\u00bd\u00be[]\u00af\u00a8\u00b4\u00d7{ABCDEFGHI\u00ad\u00f4\u00f6\u00f2\u00f3\u00f5}JKLMNOPQR\u00b9\u00fb\u00fc\u00f9\u00fa\u00ff\\\u00f7STUVWXYZ\u00b2\u00d4\u00d6\u00d2\u00d3\u00d50123456789\u00b3\u00db\u00dc\u00d9\u00da\u009f";
 const formatNames={1:"IBM Float32",2:"Int32",3:"Int16",5:"IEEE Float32",6:"IEEE Float64",7:"Int24",8:"Int8",9:"Int64",10:"Uint32",11:"Uint16",12:"Uint64",15:"Uint24",16:"Uint8"};
 function decodeText(bytes){
   const ascii=new TextDecoder("latin1").decode(bytes),ebcdic=Array.from(bytes,b=>cp037[b]).join("");
   const printable=s=>s.replace(/[^ -~]/g,"").length;
   const isEBCDIC=printable(ebcdic)>printable(ascii);
   return {isEBCDIC,raw:isEBCDIC?ebcdic:ascii};
 }
 function readInt24(d,o,le,signed){
   const b0=d.getUint8(o),b1=d.getUint8(o+1),b2=d.getUint8(o+2);
   const v=le?(b0|(b1<<8)|(b2<<16)):((b0<<16)|(b1<<8)|b2);
   return signed&&v>=0x800000?v-0x1000000:v;
 }
 async function read(file,start,length){
   const bytes=await file.slice(start,start+length).arrayBuffer();
   if(bytes.byteLength!==length)throw Error("文件截断或已更改 @ "+start);
   return new DataView(bytes);
 }
 async function scan(file,endian="auto",signal,progress=()=>{},checkpoint={}){
   const h=await read(file,0,3600);
   const le=endian==="little"||(endian==="auto"&&!widths[h.getUint16(3224)]);
   const format=h.getUint16(3224,le),size=widths[format],nsRaw=h.getUint16(3220,le),dtRaw=h.getUint16(3216,le);
   const rev=le&&!h.getUint8(3500)?h.getUint16(3500,true):h.getUint16(3500),extra=h.getInt16(3504,le),fixed=h.getUint16(3502,le);
   const rev2=rev>=512;
   if(rev2&&h.getUint32(3296)===0x02010403)throw Error("暂不支持成对交换字节序的 SEG-Y");
   if(rev2&&((rev===512?h.getUint32(3506,le):h.getUint16(3506,le))||h.getInt32(3528,le)))
     throw Error("暂不支持附加道头或数据尾记录，请先转换为常规道布局");
   // SEG-Y rev 2.1, bytes 3269–3280. Bytes 3281–3288 describe the original acquisition.
   const ns=rev2?h.getUint32(3268,le)||nsRaw:nsRaw;
   const dtExt=rev2?h.getFloat64(3272,le):0;
   if(!Number.isFinite(dtExt)||dtExt<0)throw Error("扩展采样间隔无效 @ 3272");
   const dt=dtExt||dtRaw;
   const offset=rev2?Number(h.getBigUint64(3520,le)):0;
   if(!size)throw Error("不支持的编码或字节序 @ 3224");
   if(rev>513||extra<-1||fixed>1)throw Error("仅支持常规 Rev 0/1/2.0/2.1 和已知扩展文本头数 @ 3500");
   const textBytes=new Uint8Array(h.buffer,0,3200);
   const {isEBCDIC,raw:firstText}=decodeText(textBytes);
   let start=3600,extraCount=0;
   if(offset){
     if(offset<3600||offset>file.size||(offset-3600)%3200)throw Error("首道偏移无效 @ 3520");
     start=offset;extraCount=(start-3600)/3200;
   }else if(extra>=0){
     extraCount=extra;
     start=3600+3200*extraCount;
     if(start>file.size)throw Error("扩展文本头截断 @ 3600");
   }else{
     // Variable extended textual headers (SEG-Y Rev 1/2): scan until ((SEG: EndText)).
     const maxExtra=64;
     let found=false;
     for(let idx=0;idx<maxExtra;idx++){
       if(start+3200>file.size)throw Error("变长扩展文本头缺少 EndText 终止标记 @ "+start);
       const eb=await read(file,start,3200);
       const {raw}=decodeText(new Uint8Array(eb.buffer,eb.byteOffset,3200));
       start+=3200;extraCount++;
       if(/\(\(\s*SEG\s*:\s*EndText\s*\)\)/i.test(raw)){found=true;break;}
     }
     if(!found)throw Error("扩展文本头超过 64 段上限或缺少 EndText 标记");
   }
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
     const n=(fixed&&rev2&&ns)||u(114)||ns,interval=(fixed&&rev2&&dt)||u(116)||dt,scalar=s(70),scale=scalar<0?-1/scalar:scalar||1;
     const elevScalar=s(68),eScale=elevScalar<0?-1/elevScalar:elevScalar||1;
     const timeScale=rev>=256?s(214):0;
     if(n>8388608)throw Error("单道超过 8388608 样点，请先分段 @ "+pos);
     if(!n||!interval)throw Error("缺少样点数或采样间隔 @ "+pos);
     if(pos+240+n*size>file.size)throw Error("振幅截断 @ "+pos);
     if((dt&&u(116)&&dt!==u(116))||(fixed&&u(114)&&ns!==u(114)))conflicts++;
     traces.push({pos,n,interval,id:i(0),shot:i(8),channel:i(12),cdp:i(20),offset:i(36),scalar,
       x:i(72)*scale,y:i(76)*scale,units:u(88),delay:s(108)*(timeScale<0?-1/timeScale:timeScale||1),
       cdpX:i(180)*scale,cdpY:i(184)*scale,inline:i(188),crossline:i(192),
       elevScalar,recElev:i(40)*eScale,srcElev:i(44)*eScale,recDatum:i(52)*eScale,srcDatum:i(56)*eScale});
     min=Math.min(min,n);max=Math.max(max,n);
     pos+=240+n*size;
     if(signal?.aborted)Object.assign(checkpoint,{pos,min,max,conflicts,traces});
   }
   signal?.throwIfAborted();
   if(!traces.length)throw Error("没有地震道 @ "+start);
   const text=firstText.match(/[\s\S]{80}/g).join("\n");
   return {indexVersion:2,file,le,format,size,ns,dt,rev,fixed,extraText:extraCount,measurement:h.getUint16(3254,le),start,traces,min,max,conflicts,text,isEBCDIC};
 }
 async function samples(index,k){
   const {file,le,size,format,traces}=index,{pos,n}=traces[k];
   const d=await read(file,pos+240,n*size),values=new Float64Array(n);
   for(let j=0;j<n;j++){
     const o=j*size;
     if(format===1){
       const bits=d.getUint32(o,le),mant=bits&0xffffff;
       values[j]=mant===0?0:(bits>>>31?-1:1)*mant*16**(((bits>>>24)&127)-64)/16777216;
     }else if(format===2)values[j]=d.getInt32(o,le);
     else if(format===3)values[j]=d.getInt16(o,le);
     else if(format===5)values[j]=d.getFloat32(o,le);
     else if(format===6)values[j]=d.getFloat64(o,le);
     else if(format===7)values[j]=readInt24(d,o,le,true);
     else if(format===8)values[j]=d.getInt8(o);
     else if(format===9){
       const big=d.getBigInt64(o,le);
       if(big>9007199254740991n||big<-9007199254740991n)throw Error("Int64 振幅超出 JS 安全整数精度 @ "+(pos+240+o));
       values[j]=Number(big);
     }else if(format===10)values[j]=d.getUint32(o,le);
     else if(format===11)values[j]=d.getUint16(o,le);
     else if(format===12){
       const big=d.getBigUint64(o,le);
       if(big>9007199254740991n)throw Error("Uint64 振幅超出 JS 安全整数精度 @ "+(pos+240+o));
       values[j]=Number(big);
     }else if(format===15)values[j]=readInt24(d,o,le,false);
     else if(format===16)values[j]=d.getUint8(o);
     else throw Error("不支持的编码 @ "+format);
     if(!Number.isFinite(values[j]))throw Error("振幅无效 @ "+(pos+240+o));
   }
   return values;
 }
 function subset(index,first,last){
   const {file,start,traces}=index;
   if(!Number.isInteger(first)||!Number.isInteger(last)||first<1||last>traces.length||last<first)throw Error("道范围无效");
   const body=file.slice(traces[first-1].pos,traces[last]?.pos??file.size);
   if(index.rev>=512&&(first!==1||last!==traces.length)){
     const count=new DataView(new ArrayBuffer(8));
     count.setBigUint64(0,BigInt(last-first+1),index.le);
     return new Blob([file.slice(0,3512),count.buffer,file.slice(3520,start),body]);
   }
   return new Blob([file.slice(0,start),body]);
 }
 return {scan,samples,subset,widths,formatNames};
})();
if(typeof module!=="undefined")module.exports=GWSegy;
