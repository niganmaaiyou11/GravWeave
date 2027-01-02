"use strict";
// Continuation rules for multi-line exports.
const GWSurveyFlow=(()=>{
  const active=(line,key)=>(line.pipeline||[]).filter(s=>s.key===key&&s.enabled);
  const fpBuf=new ArrayBuffer(8),fpF64=new Float64Array(fpBuf),fpU32=new Uint32Array(fpBuf);
  function mixByte(state,b){
    state.h1=Math.imul(state.h1^b,16777619)>>>0;
    state.h2=Math.imul(state.h2^b^state.n,2246822507)>>>0;
    state.n=(state.n+1)|0;
  }
  function mixStr(state,s){
    mixByte(state,s.length);
    for(let i=0;i<s.length;i++)mixByte(state,s.charCodeAt(i));
  }
  function hashMix(state,v,seen,depth){
    if(depth>16){mixByte(state,251);return;}
    if(v===null){mixByte(state,1);return;}
    const kind=typeof v;
    if(kind==="number"){
      mixByte(state,2);
      if(v!==v){mixByte(state,252);return;}
      fpF64[0]=v;
      mixByte(state,fpU32[0]);mixByte(state,fpU32[1]);
      return;
    }
    if(kind==="string"){mixByte(state,3);mixStr(state,v);return;}
    if(kind==="boolean"){mixByte(state,v?4:5);return;}
    if(kind==="undefined"){mixByte(state,6);return;}
    if(kind!=="object"){mixByte(state,7);mixStr(state,String(v));return;}
    if(seen.has(v)){mixByte(state,250);return;}
    seen.add(v);
    if(Array.isArray(v)){
      let h1=state.h1|0,h2=state.h2|0,n=state.n|0;
      const len=v.length;
      h1=Math.imul(h1^8,16777619);h2=Math.imul(h2^8^n,1597334677);n=(n+1)|0;
      h1=Math.imul(h1^len,16777619);h2=Math.imul(h2^len^n,1597334677);n=(n+1)|0;
      for(let i=0;i<len;i++){
        const item=v[i];
        if(Array.isArray(item)&&item.length===2&&typeof item[0]==="number"&&typeof item[1]==="number"){
          const a=item[0],b=item[1];
          if(a===a&&b===b){
            fpF64[0]=a;
            const x0=fpU32[0]|0,x1=fpU32[1]|0;
            fpF64[0]=b;
            const y0=fpU32[0]|0,y1=fpU32[1]|0;
            h1=Math.imul(h1^x0,16777619);h2=Math.imul(h2^x0^n,1597334677);
            h1=Math.imul(h1^x1,16777619);h2=Math.imul(h2^x1^(n+1),1597334677);
            h1=Math.imul(h1^y0,16777619);h2=Math.imul(h2^y0^(n+2),1597334677);
            h1=Math.imul(h1^y1,16777619);h2=Math.imul(h2^y1^(n+3),1597334677);
            n=(n+4)|0;
            continue;
          }
        }
        state.h1=h1>>>0;state.h2=h2>>>0;state.n=n>>>0;
        hashMix(state,item,seen,depth+1);
        h1=state.h1|0;h2=state.h2|0;n=state.n|0;
      }
      state.h1=h1>>>0;state.h2=h2>>>0;state.n=n>>>0;
    }else if(ArrayBuffer.isView(v)){
      mixByte(state,9);mixByte(state,v.byteLength);
      const u8=new Uint8Array(v.buffer,v.byteOffset,v.byteLength);
      for(let i=0;i<u8.length;i++)mixByte(state,u8[i]);
    }else{
      mixByte(state,10);
      const names=Object.keys(v).sort();
      for(let i=0;i<names.length;i++){
        const prop=names[i],val=v[prop];
        if(val===undefined)continue;
        mixStr(state,prop);
        hashMix(state,val,seen,depth+1);
      }
      mixByte(state,11);
    }
    seen.delete(v);
  }
  function hashPairArray(state,rows){
    let h1=state.h1|0,h2=state.h2|0,n=state.n|0;
    const len=rows.length;
    h1=Math.imul(h1^8,16777619);h2=Math.imul(h2^8^n,1597334677);n=(n+1)|0;
    h1=Math.imul(h1^len,16777619);h2=Math.imul(h2^len^n,1597334677);n=(n+1)|0;
    for(let i=0;i<len;i++){
      const item=rows[i];
      if(!Array.isArray(item)||item.length!==2||typeof item[0]!=="number"||typeof item[1]!=="number"||item[0]!==item[0]||item[1]!==item[1]){
        state.h1=h1>>>0;state.h2=h2>>>0;state.n=n>>>0;
        hashMix(state,item,new WeakSet(),2);
        h1=state.h1|0;h2=state.h2|0;n=state.n|0;
        continue;
      }
      fpF64[0]=item[0];const x0=fpU32[0]|0,x1=fpU32[1]|0;
      fpF64[0]=item[1];const y0=fpU32[0]|0,y1=fpU32[1]|0;
      h1=Math.imul(h1^x0,16777619);h2=Math.imul(h2^x0^n,1597334677);
      h1=Math.imul(h1^x1,16777619);h2=Math.imul(h2^x1^(n+1),1597334677);
      h1=Math.imul(h1^y0,16777619);h2=Math.imul(h2^y0^(n+2),1597334677);
      h1=Math.imul(h1^y1,16777619);h2=Math.imul(h2^y1^(n+3),1597334677);
      n=(n+4)|0;
    }
    state.h1=h1>>>0;state.h2=h2>>>0;state.n=n>>>0;
  }
  function fingerprint(line,key){
    const state={h1:2166136261>>>0,h2:3735928559>>>0,n:0},seen=new WeakSet();
    hashMix(state,[line.id,line.lineName,line.crs,line.terrainPlaceholder,line.height,line.field,active(line,key)],seen,0);
    const obs=line.obs?.[key];
    if(obs&&typeof obs==="object"){
      mixByte(state,10);
      const names=Object.keys(obs).sort();
      for(let i=0;i<names.length;i++){
        const prop=names[i],val=obs[prop];
        if(val===undefined)continue;
        mixStr(state,prop);
        if((prop==="rows"||prop==="elevations")&&Array.isArray(val))hashPairArray(state,val);
        else hashMix(state,val,seen,1);
      }
      mixByte(state,11);
    }else hashMix(state,obs,seen,1);
    if(Array.isArray(line.terrain))hashPairArray(state,line.terrain);
    else hashMix(state,line.terrain,seen,1);
    return "fp:"+state.h1.toString(16).padStart(8,"0")+state.h2.toString(16).padStart(8,"0")+":"+state.n;
  }
  function stamp(line,key) {
    return JSON.stringify([line.id,line.lineName,line.crs,line.obs?.[key],line.terrainPlaceholder,line.terrain,line.height,line.field,active(line,key)]);
  }
  function input(line,key,source) {
    const original=line.obs?.[key];
    check(original?.rows?.length,key==="grav"?"缺少重力观测":"缺少磁力观测");
    check(["raw","processed"].includes(source),"未知输入版本");
    const steps=source==="processed"?active(line,key):[];
    const layer=steps.length?processData({...line,pipeline:steps,obs:{[key]:original}})[key]:null;
    const rows=layer?layer.rows:original.rows;

    const heights=layer?layer.heights:rows.map(([x])=>observationZ(line,key,x));
    const hasZ=!!original.elevations?.length||(!line.terrainPlaceholder&&line.terrain?.length>=2);
    return {rows,heights,hasZ,unit:layer?.unit||units[key],knownSurface:hasZ&&(layer?.knownSurface??true),
      changedUnit:!!layer&&layer.unit!==units[key],draped:!!layer?.draped,
      continued:!!layer?.continued,steps:steps.length};
  }
  function checkPlane(s,surface) {
    check(["drape","fft"].includes(surface),"未知观测面");
    check(s.rows.length>=4&&s.rows.length<=Continuation.maxStations,"延拓需要 4–4096 个测点，可先等距重采样");
    check(!s.changedUnit,"处理步骤改变了场值单位，请选择原始观测或旁路该步骤");
    if(surface==="fft"&&s.draped)check(s.heights.every(z=>Math.abs(z-s.heights[0])<1e-6),"起伏延拓结果请继续使用沿地形方式");
    if(surface==="drape"){
      check(s.hasZ&&s.heights.every(Number.isFinite),"缺少观测高程或有效地形");
      check(s.knownSurface,"输入曲线缺少有效高程");
    }
  }
  function step(key,op,value,surface,alpha){
    check(["up","down"].includes(op)&&Number.isFinite(value)&&value>0,"距离必须为正数");
    check(Number.isFinite(alpha)&&alpha>=1e-8&&alpha<=1,"阻尼应在 1e-8 至 1 之间");
    return {key,op,value,surface,enabled:true,...(op==="down"?{alpha,selection:"manual"}:{})};
  }
  return {input,stamp,fingerprint,active,step,checkPlane};
})();
