"use strict";
// Continuation rules for multi-line exports.
const GWSurveyFlow=(()=>{
  const active=(line,key)=>(line.pipeline||[]).filter(s=>s.key===key&&s.enabled);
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
  return {input,stamp,active,step,checkPlane};
})();
