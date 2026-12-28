"use strict";
// Shared continuation rules for the independent window and multi-line exports.
const GWSurveyFlow=(()=>{
  let current=null;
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
      changedUnit:!!layer&&layer.unit!==units[key],draped:steps.some(s=>s.surface==="drape"&&["up","down"].includes(s.op)),
      continued:steps.some(s=>["levelLine","up","down"].includes(s.op)),steps:steps.length};
  }
  function checkPlane(s,surface) {
    check(["drape","fft"].includes(surface),"未知观测面");
    check(s.rows.length>=4&&s.rows.length<=Continuation.maxStations,"延拓需要 4–4096 个测点，可先等距重采样");
    check(!s.changedUnit,"处理步骤改变了场值单位，请选择原始观测或旁路该步骤");
    check(!s.draped,"已沿地形延拓，不能叠加延拓。请选择原始观测");
    if(surface==="drape"){
      check(s.hasZ&&s.heights.every(Number.isFinite),"缺少观测高程或有效地形");
      check(!s.continued,"已经归算或延拓，请选水平 FFT 或从原始观测开始");
    }
  }
  function step(key,op,value,surface,alpha){
    check(["up","down"].includes(op)&&Number.isFinite(value)&&value>0,"距离必须为正数");
    check(Number.isFinite(alpha)&&alpha>=1e-8&&alpha<=1,"阻尼应在 1e-8 至 1 之间");
    return {key,op,value,surface,enabled:true,...(op==="down"?{alpha,selection:"manual"}:{})};
  }
  function preview(){
    check(p&&layerKeys().length,"请先导入重力或磁力观测");
    const series={},token=crypto.randomUUID(),versions={};
    for(const key of layerKeys()){
      const raw=input(p,key,"raw"),count=active(p,key).length;
      const processedInput=count?input(p,key,"processed"):null;
      for(const candidate of [raw,processedInput]){
        if(candidate&&(candidate.rows.length<4||candidate.rows.length>Continuation.maxStations)){
          candidate.invalid="延拓需要 4–4096 个测点，可先等距重采样";
          candidate.rows=[];candidate.heights=[];
        }
      }
      series[key]={...raw,label:seriesNames[key],symbol:symbols[key],count,processed:processedInput};
      versions[key]=stamp(p,key);
    }
    current={token,versions};
    return {token,epoch:appJobQueue.workspaceEpoch,lineId:p.id,lineName:p.lineName,defaultChannel:keys().find(k=>series[k])||layerKeys()[0],
      defaultDist:50,defaultAlpha:gwLoadSettings().defaultDownAlpha,dpi:p.dpi||300,series};
  }
  function notify(token,message,error=false) {
    if(native)send("contStatus",{token,message,error}).catch(reportFailure);
  }
  function invalidate(force=false){
    if(!current)return;
    if(force||!p||Object.entries(current.versions).some(([key,s])=>s!==stamp(p,key))){
      const token=current.token;current=null;
      notify(token,"测线、观测或处理步骤已变更，旧预览已过期。请同步测线。",true);
    }
  }
  function apply(msg){
    const {lineId,token,key,op,value,surface,alpha,source}=msg;
    try{
      const valid=()=>current?.token===token&&token&&p?.id===lineId&&
        ["grav","mag"].includes(key)&&stamp(p,key)===current.versions[key];
      check(valid(),"预览已过期，请重新同步测线");
      const origin=input(p,key,source);
      checkPlane(origin,surface);
      const task=step(key,op,value,surface,alpha);
      const separate=source==="raw"&&active(p,key).length>0;
      check(!separate||msg.destination==="new","原场预览不能直接追加。请另建结果测线或改用当前处理链重算。");
      const plan={...p,obs:{[key]:p.obs[key]},pipeline:[...(separate?[]:active(p,key)),task]};
      const label=(surface==="drape"?"沿地形":"水平 FFT")+(op==="up"?"上延":"下延")+" "+value+" m";
      prepareLine(()=>processData(plan),()=>{
        check(valid(),"测线已改变，请重新同步");
        current=null;
        if(separate){
          const name=p.lineName.slice(0,42)+" "+label+" "+(p.lines.length+1);
          const line={version:1,id:"L"+crypto.randomUUID().replaceAll("-",""),name:p.name,lineName:name,crs:p.crs,field:clone(p.field),
            east:p.east,north:p.north,height:p.height||0,kind:p.kind,terrain:clone(p.terrain),terrainPlaceholder:p.terrainPlaceholder,
            obs:clone(plan.obs),bodies:clone(p.bodies),pipeline:[task],snapshots:[],guide:false};
          validate(line);
          change(q=>q.lines.push(line),"新建结果测线 "+name,line.id);
          notify(token,"已新建 "+name+"。原测线保持不变。");
        }else{
          change(q=>q.pipeline.push(task),"已应用"+label);
          mode=key==="grav"?"g":"m";displayLayer=true;buildPanel();showProcessingResults();
          notify(token,"已应用"+label+"。再次计算前请同步测线。");
        }
      },e=>notify(token,e.message,true));
    }catch(e){notify(token,e.message,true);reportFailure(e)}
  }
  return {input,stamp,active,step,checkPlane,preview,apply,invalidate};
})();
