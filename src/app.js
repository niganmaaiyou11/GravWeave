"use strict";
const $ = id => document.getElementById(id);
const icons = {
 nextAction:"M9 5l7 7-7 7",notice:"M12 22a10 10 0 1 0 0-20 10 10 0 1 0 0 20M12 11v6M12 7v.5",
 box:"M3 8V3h5m3 0h4m3 0h3v5M3 11v4m0 3v3h5m4-12a4 4 0 1 0 0 8 4 4 0 1 0 0-8M15 16l6 6",
 folder:"M3 19V5h7l2 3h9v11ZM3 11h18", save:"M4 3h13l4 4v14H3V3h1M7 3v6h9V3M7 21v-8h10v8",
 upload:"M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5", download:"M12 3v13m-5-5 5 5 5-5M4 15v5h16v-5",
 help:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2m0 3h.01",
 gravity:"M4 20h16M12 3v13m-5-5 5 5 5-5M4 6h2m12 0h2",
 magnet:"M4 4h5v10a3 3 0 0 0 6 0V4h5v10a8 8 0 0 1-16 0ZM4 9h5m6 0h5",
 stack:"m2 9 4 0 3-6 5 12 3-6h5M3 16h5l2-3m5 6 3-4h3",
 undo:"M9 5 3 11l6 6M3 11h11q7 0 7 8", redo:"m15 5 6 6-6 6m6-6H10q-7 0-7 8",
 compare:"M4 4v16h16M7 15l4-7 4 4 5-8M7 18l4-3 4 1 5-4",
 close:"M5 5l14 14M5 19 19 5",curveLine:"M2 17C6 17 6 5 10 5S14 16 17 16Q20 16 22 9",wave:"M2 12h3q4-16 7 0t7 0h3",
 map:"M2 6l6-3 8 3 6-3v15l-6 3-8-3-6 3ZM8 3v15m8 3V6",
 bars:"M3 12h18M7 12V4m5 8v8m5-8V7",
 plus:"M4 12h16M12 4v16",minus:"M4 12h16",edit:"M4 16 16 4l4 4L8 20l-5 1ZM13 7l4 4",
 move:"M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3",
 trash:"M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
 table:"M3 4h18v16H3zM3 10h18M3 15h18M10 4v16",pointer:"M5 3l15 9-7 1-3 7z",
 points:"M3 3h5v5H3zM16 16h5v5h-5zM8 5h9v11M5 8v11h11",
 hand:"M6 12V6a1.6 1.6 0 0 1 3.2 0v5-7a1.6 1.6 0 0 1 3.2 0v7-6a1.6 1.6 0 0 1 3.2 0v6-3a1.7 1.7 0 0 1 3.4 0v7a7 7 0 0 1-13 3l-3-5q0-3 3-1",
 fit:"M3 9V4h5M16 4h5v5M3 15v5h5m8 0h5v-5M8 12h8",expand:"M9 3H3v6m12-6h6v6M3 15v6h6m6 0h6v-6",
 layers:"m2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5",
 eye:"M2 12q10-15 20 0-10 15-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
 hidden:"M3 3l18 18M3 10l-1 2q5 8 13 6M8 6q8-3 14 6l-3 3",
 check:"m4 12 5 5L20 6", blank:"",file:"M5 3h9l5 5v13H5zM14 3v5h5",
 reset:"M4 4v6h6M4 10a8 8 0 1 1 1 6",
 settings:"M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
};
const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[name]+'"/></svg>';
document.querySelectorAll("[data-icon]").forEach(el => {
  el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon));
  if (el.title) el.setAttribute("aria-label",el.title);
});
const textEscape = value => String(value).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const clone = value => structuredClone(value);
const fmt = (x, digits=3) => Number(x.toFixed(digits)).toString();
const range = (n, a, b) => Array.from({length:n}, (_,i)=>i===n-1?b:a+(b-a)*i/(n-1));
const seriesNames = {grav:"重力异常",mag:"磁异常"};
const units = {grav:"mGal",mag:"nT"};
const symbols = {grav:"Δg",mag:"ΔT"};
const props = {rho:"密度差",M:"磁化强度差",chi:"磁化率差"};
const native = window.chrome?.webview;
const calls = new Map();
let serial=0, timer;
function send(action, options,files) {
  const id=++serial;
  return new Promise((resolve,reject)=>{
    if(!native) return reject(Error("请从桌面程序使用文件对话框"));
    const payload={action,id,...options};
    if(action==="save"&&JSON.stringify(payload).length>60_000_000)return reject(Error("导出数据超过当前传输上限，请分批输出测线或减少图件大小"));
    calls.set(id,{resolve,reject,progress:options?.onProgress});delete payload.onProgress;
    try{if(files)native.postMessageWithAdditionalObjects(payload,files);else native.postMessage(payload);}catch(error){calls.delete(id);reject(error);}
  });
}
native?.addEventListener("message",({data})=>{
  if(data.focusCommands){
    if($("dialog").open){
      const query=$("dialog").querySelector("#query");
      if(query)query.focus();
      else toast(document.documentElement.lang.startsWith("en")?"Finish the open dialog first":"请先完成当前对话框中的操作");
    }else if(p)commandPalette();
    else toast(document.documentElement.lang.startsWith("en")?"Open a workspace first":"请先打开工区");
    return;
  }
  if(data.dlRequest)return learningRequest(data.dlRequest);
  if(data.preferencesError){toast("settings.json 无法读取，原文件已保留，本次设置仅在会话内有效");return;}
  if(data.settingsSync){
    if(typeof gwLoadSettings==="function")native?.postMessage({action:"settingsChanged",settings:gwLoadSettings()});
    return;
  }
  if(data.settingsApply){
    if(typeof applyAppSettings==="function")applyAppSettings(data.settingsApply,true);
    return;
  }
  if(data.recentCleared){
    if(!p&&typeof startHub==="function")startHub().catch(reportFailure);
    return;
  }
  if(data.settingsAction){
    if(data.settingsAction==="openHelp")$("help").click();
    else if(data.settingsAction==="openOps"&&typeof opsCenterDialog==="function"){
      if(!p)blankWorkspace();
      opsCenterDialog();
    }
    return;
  }
  const call=calls.get(data.id);
  if(!call) return;
  if(data.progress){call.progress?.(data.progress);return;}
  calls.delete(data.id);
  if(data.error) call.reject(Object.assign(Error(data.error),{kernelStatus:data.kernelStatus})); else call.resolve(data.result);
});
function toast(message,failure=false) {
  clearTimeout(timer);
  const box=$("toast"),text=document.createElement("span");
  text.textContent=message;
  box.classList.toggle("failure",failure);
  box.innerHTML=icon("notice");
  box.append(text);
  const hide=()=>{clearTimeout(timer);box.hidden=true;};
  const dismiss=document.createElement("button");
  dismiss.innerHTML=icon("close");
  dismiss.setAttribute("aria-label",document.documentElement.lang==="en"?"Dismiss":"关闭提示");
  dismiss.onclick=hide;
  box.append(dismiss);
  box.hidden=false;
  const schedule=()=>{
    clearTimeout(timer);
    if(!failure&&!box.matches(":hover,:focus-within"))timer=setTimeout(hide,3700);
  };
  box.onmouseenter=box.onfocusin=()=>clearTimeout(timer);
  box.onmouseleave=box.onfocusout=schedule;
  schedule();
}
window.addEventListener("unhandledrejection",e=>toast(e.reason?.message||String(e.reason||"未处理异常")));
window.addEventListener("error",e=>toast(e.message));
function dialog(title, body, ok, callback, wide=false) {
  const dlg=$("dialog");
  dlg.setAttribute("aria-describedby","dialogError");
  $("dialogTitle").textContent=title;
  $("dialogBody").innerHTML=body;
  $("dialogBody").scrollTop=0;
  $("dialogError").textContent="";
  dlg.style.width=wide?"800px":"510px";
  dlg.style.maxWidth="";
  $("actions").innerHTML='<button id="cancel">'+(ok?"取消":"关闭")+'</button>'+
    (ok?'<button id="confirm" class="primary">'+ok+'</button>':"");
  $("dismiss").onclick=$("cancel").onclick=()=>dlg.close();
  if(ok) $("confirm").onclick=()=>{
    try { callback(); dlg.close(); } catch(e) {$("dialogError").textContent=e.message;}
  };
  if(!dlg.open)dlg.showModal();
}
function menu(anchor,items) {
  GWCommandUI.close();
  const panel=$("menu");
  panel.replaceChildren();
  for(const item of items) {
    if (!item) {panel.append(document.createElement("hr"));continue;}
    const [symbol,name,key,action]=item;
    const label=typeof gwTr==="function"?gwTr(name):name;
    const hint=typeof gwTr==="function"?gwTr(key):key;
    const el=document.createElement("button");
    el.innerHTML=icon(symbol)+textEscape(label)+'<kbd>'+textEscape(hint)+'</kbd>';
    el.onclick=()=>{panel.hidden=true;action();};
    panel.append(el);
  }
  panel.hidden=false;
  const box=anchor.getBoundingClientRect();
  panel.style.left=Math.max(4,Math.min(box.left,innerWidth-panel.offsetWidth-10))+"px";
  panel.style.top=Math.min(box.bottom+6,innerHeight-panel.offsetHeight-8)+"px";
}
document.addEventListener("pointerdown",e=>{ if(!e.target.closest("#menu")) $("menu").hidden=true; });

let linesOnly=false;
let p=null,saved,ref=null,selected=0,mode="both",view="profile",tool="read";
let undo=[],redo=[],draft=[],drag=null,domain,extent,profile,grid,job=null;
const visible={model:true,observed:true,guide:true,geometry:true,single:false,contours:false,patterns:true,crosshair:true};
let processed={},overlaps=[],activeStage=2,gridMemory=null,lockRatio=false;
let zScale={},customLimits={},sheet="data",spacePan=false,displayLayer=false;
const eventsLog=[];
function limits(data){
  let lo=Infinity,hi=-Infinity;
  for(const val of data){lo=Math.min(lo,val);hi=Math.max(hi,val);}
  return [lo,hi];
}
function workspaceData(){
  const {lines=[],...line}=p;
  const records=[p,...lines].map(item=>{
    const profileView=GWWorkspaceView.profileFor(item);
    const record=item===p?line:item;
    return profileView?{...record,profileView}:record;
  });
  return {version:2, meta:{name:p.name,crs:p.crs||"本地直角坐标",createdAt:p.createdAt,conventions:{zUp:true,gDown:true,magUnit:"nT"}},
    surveys:{activeLineId:p.id,lines:records},scenarios:p.snapshots||[]};
}
function migrate(data){
  if(data.version===2){
    const lines=data.surveys.lines;
    const current=lines.find(l=>l.id===data.surveys.activeLineId);
    check(current,"未找到当前测线");
    check(new Set(lines.map(s=>s.id)).size===lines.length,"工区包含重复测线编号");
    for(const line of lines){
      validate(line);processData(line);checkOverlap(line);
      check(typeof line.id==="string"&&typeof line.lineName==="string"&&Array.isArray(line.snapshots)&&Array.isArray(line.pipeline),"测线记录不完整");
    }
    return {...current,lines:lines.filter(l=>l!==current)};
  }
  return data;
}
native?.addEventListener("sharedbufferreceived",e=>{
  const {id,count,name,imaging,archive,upload}=e.additionalData;
  const buf=e.getBuffer(),call=calls.get(id);
  if(e.additionalData.dlOutput){try{learningResult(e.additionalData.dlOutput,new Float64Array(buf));}finally{native.releaseBuffer(buf);}return;}
  if(!call){native.releaseBuffer(buf);return;}
  calls.delete(id);
  if(e.additionalData.dbPage){
    try{call.resolve(new Uint8Array(buf).slice());}finally{native.releaseBuffer(buf);}
    return;
  }
  if(e.additionalData.planeCount){
    try{
      const src=new Float64Array(buf,0,e.additionalData.planeCount),values=new Array(src.length);
      for(let i=0;i<src.length;i++)values[i]=src[i];
      call.resolve(values);
    }
    finally{native.releaseBuffer(buf);}
    return;
  }
  if(upload){call.resolve({buf,ticket:id});return;}
  if(archive){
    try{call.resolve({name,workspace:unpackParts(buf)});}
    catch(error){call.reject(error);}
    finally{native.releaseBuffer(buf);}
    return;
  }
  if(name){
    const bytes=new Uint8Array(buf);
    try {
      if(/\.(tiff?|shp)$/i.test(name))call.resolve({name,bytes:bytes.slice().buffer});
      else if(/\.(csv|txt|dat)$/i.test(name))call.resolve(surveyText(name,bytes));
      else call.resolve({name,text:new TextDecoder().decode(bytes)});
    }finally{native.releaseBuffer(buf);}
  }else if(imaging){
    call.resolve({grav:new Float64Array(buf,0,count),mag:new Float64Array(buf,count*8,count),
      release:()=>native.releaseBuffer(buf)});
  }else{
    gridMemory=buf;
    call.resolve({grav:new Float64Array(buf,0,count),mag:new Float64Array(buf,count*8,count)});
  }
});
const keys=()=>mode==="both"?["grav","mag"]:[mode==="g"?"grav":"mag"];
const propertyKeys=()=>mode==="both"?["rho",p.kind]:[mode==="g"?"rho":p.kind];
const terrainAt=(x)=>interpolate(p.terrain,x);
function interpolate(rows,x) {
  let lo=0, hi=rows.length-1;
  while(hi-lo>1) {
    const i=(lo+hi)>>1;
    if(rows[i][0]<=x) lo=i; else hi=i;
  }
  const a=rows[lo], b=rows[hi];
  return a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]);
}
function check(condition,reason) { if(!condition) throw Error(reason); }
function numeric(value) {
  const t=String(value).trim().replace("−","-");
  check(t!==""&&Number.isFinite(Number(t))&&Math.abs(Number(t))<1e9,"请输入有效的有限数字");
  return Number(t);
}
function orientation(a,b,c) {
  return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
}
function cross(a,b,c,d) {
  return orientation(a,b,c)*orientation(a,b,d)<-1e-12 && orientation(c,d,a)*orientation(c,d,b)<-1e-12;
}
function inside([x,z],points) {
  let hit=false;
  for(let i=0,j=points.length-1;i<points.length;j=i++) {
    const [ax,az]=points[i], [bx,bz]=points[j];
    if((az>z)!==(bz>z) && x<(bx-ax)*(z-az)/(bz-az)+ax) hit=!hit;
  }
  return hit;
}
function validXY(row) {
  return Array.isArray(row)&&row.length===2&&row.every(v=>Number.isFinite(v)&&Math.abs(v)<1e9);
}
function validate(data) {
  if(data.profileHistory!=null){
    for(const [key,list] of Object.entries(data.profileHistory)){
      check(["grav","mag"].includes(key)&&Array.isArray(list)&&list.length<=5,"曲线历史格式无效");
      for(const item of list)check(item&&Array.isArray(item.rows)&&item.rows.length>0&&item.rows.length<=20000&&
        item.rows.every((r,i)=>validXY(r)&&(!i||r[0]>item.rows[i-1][0]))&&typeof item.unit==="string"&&
        (item.elevations==null||Array.isArray(item.elevations)&&item.elevations.length===item.rows.length&&item.elevations.every(Number.isFinite))&&
        Array.isArray(item.steps)&&item.steps.length>0&&item.steps.every(s=>s&&s.key===key&&Object.hasOwn(operations,s.op)),
        "曲线历史记录损坏");
    }
  }
  if(data.stationNotes!=null)check(Array.isArray(data.stationNotes)&&data.stationNotes.length<=20000&&
    data.stationNotes.every(m=>m&&Number.isFinite(m.x)&&["grav","mag"].includes(m.key)&&
      ["bookmark","interpret","exclude"].includes(m.type)&&typeof m.text==="string"&&m.text.length<=240),"测点标记无效");
  for(const layer of [data.sectionPhoto,data.mapPhoto])if(layer){
    check(typeof layer.src==="string"&&layer.src.startsWith("data:image/jpeg;base64,")&&layer.src.length<16000000&&
      Array.isArray(layer.bounds)&&layer.bounds.length===4&&layer.bounds.every(Number.isFinite)&&layer.bounds[0]<layer.bounds[1]&&layer.bounds[2]<layer.bounds[3]&&
      Number.isFinite(layer.opacity)&&layer.opacity>=0&&layer.opacity<=1,"底图配准信息无效");
  }
  if(data.polyModel!=null)polyForward(data.polyModel,[],0,0);
  check([300,600].includes(data.dpi??300),"PNG 分辨率应为 300 或 600 dpi");
  if(data.stretch!=null)check(Object.hasOwn(stretchLabels,data.stretch),"未知色标模式");
  if(data.palette!=null)check(typeof scientificPalettes==="undefined"||Object.hasOwn(scientificPalettes,data.palette),"未知科研配色");
  if(data.cbMode!=null)check(["none","protanopia","deuteranopia","tritanopia","grayscale"].includes(data.cbMode),"未知色盲预览模式");
  if(data.cartography!=null){
    const c=data.cartography;
    check(c&&typeof c==="object"&&(typeof PAPER_SIZES==="undefined"||Object.hasOwn(PAPER_SIZES,c.paper))&&(typeof LABELS_I18N==="undefined"||Object.hasOwn(LABELS_I18N,c.lang))&&(!c.annotations||Array.isArray(c.annotations)&&c.annotations.length<=50),"制图规范无效");
  }
  if(data.survey3d!=null)check(Array.isArray(data.survey3d)&&data.survey3d.every(r=>r&&Number.isFinite(r.x)&&Number.isFinite(r.y)&&Number.isFinite(r.z)),"平面测点坐标无效");
  if(data.colorLimits)check(["grav","mag"].every(k=>Number.isFinite(data.colorLimits[k])&&data.colorLimits[k]>=0),"无效色标范围");
  if(data.snapshots)check(data.snapshots.every(s=>typeof s.name==="string"&&Array.isArray(s.bodies)),"方案记录损坏");
  if(data.library)check(data.library.every(r=>typeof r.name==="string"&&[r.rho,r.M,r.chi].every(Number.isFinite)),"物性库数值无效");
  if(data.imaging){
    const {cfg,values,history,coverage,diagnostics}=data.imaging;
    if(cfg.splitAt!=null){
      const {rows,predictions}=data.imaging;
      check(cfg.ny===1&&cfg.channels.join(",")==="grav,mag"&&Number.isInteger(cfg.splitAt)&&cfg.splitAt>=4&&
        Array.isArray(rows)&&rows.length<=20000&&rows.length-cfg.splitAt>=4&&
        rows.every((r,i)=>[r.x,r.z,r[i<cfg.splitAt?"grav":"mag"]].every(Number.isFinite))&&
        cfg.channels.every(k=>Array.isArray(predictions[k])&&predictions[k].length===(k==="grav"?cfg.splitAt:rows.length-cfg.splitAt)&&predictions[k].every(Number.isFinite)),
        "独立站位成像记录无效");
    }
    if(data.imaging.pairReview||cfg.pair){
      const r=data.imaging.pairReview,keys=["grav","mag"];
      const list=(a,n)=>Array.isArray(a)&&a.length<=n&&a.every(v=>v&&typeof v.where==="string"&&v.where.length<=40);
      const trial=v=>[v.ag,v.am,v.grav,v.mag,v.qg,v.qm,v.score,v.steps].every(Number.isFinite)&&v.ag>0&&v.am>0&&typeof v.ok==="boolean";
      check(cfg.ny===1&&cfg.solver==="bounded"&&cfg.channels.join()==="grav,mag"&&cfg.pair&&r&&
        keys.every(k=>Number.isFinite(r.noise?.[k]))&&list(r.trials,52)&&r.trials.every(trial)&&
        r.trials.some(v=>v.where==="full"&&v.selected&&v.ok&&v.ag===cfg.smooth&&v.am===cfg.magAlpha)&&
        list(r.folds,3)&&r.folds.every(v=>[v.n,v.start,v.end].every(Number.isFinite)&&(!v.ok||[v.ag,v.am,v.grav,v.mag].every(Number.isFinite)))&&
        list(r.checks,6)&&r.checks.every(trial)&&list(r.holdout,data.imaging.rows.length)&&
        r.holdout.every(v=>[v.x,v.z,v.grav,v.mag,v.gravPred,v.magPred].every(Number.isFinite))&&
        (!r.spread||keys.every(k=>Array.isArray(r.spread[k])&&r.spread[k].length===cfg.nx*cfg.nz&&r.spread[k].every(v=>Number.isFinite(v)&&v>=0))),
        "分场反演或留出验证记录无效");
    }
    if(data.imaging.jointScan||data.imaging.couplingReview){
      const scan=data.imaging.jointScan;
      const validFields=list=>list===undefined||(Array.isArray(list)&&list.length===2&&
        ["grav","mag"].every(key=>list.some(f=>f?.key===key&&Number.isFinite(f.rmse)&&f.rmse>=0&&
          Number.isSafeInteger(f.iterations)&&f.iterations>=0&&["converged","target","stalled","limit"].includes(f.status)&&
          (f.boundFraction===null||Number.isFinite(f.boundFraction)&&f.boundFraction>=0&&f.boundFraction<=1))));
      if(data.imaging.couplingReview){
        const rows=data.imaging.couplingReview.candidates;
        check(!scan&&cfg.coupling>0&&Array.isArray(rows)&&rows.length===4&&rows.every((r,i)=>
          r.alpha===cfg.smooth&&Number.isFinite(r.weight)&&r.weight===cfg.coupling*[0,.1,1,10][i]&&
          [r.grav,r.mag,r.chi].every(Number.isFinite)&&typeof r.ok==="boolean"&&r.fields&&validFields(r.fields)&&
          r.fields.every(f=>Number.isFinite(f.modelChange)&&f.modelChange>=0)),"交叉梯度对照记录损坏");
      }else check(Array.isArray(scan.candidates)&&(scan.refined===true?
        scan.candidates.length>=7&&scan.candidates.length<=(scan.balanced===true?13:9)&&scan.candidates.every((r,i)=>!!r.refined===(i>=7))&&
        (scan.coarseAlpha===null||Number.isFinite(scan.coarseAlpha)):scan.candidates.length===7)&&Number.isFinite(scan.manual)&&
        (!scan.retry||scan.fallback&&scan.retry.alpha===scan.manual)&&
        (scan.retry?[...scan.candidates,scan.retry]:scan.candidates).every(r=>Number.isFinite(r.alpha)&&typeof r.ok==="boolean"&&validFields(r.fields)&&
          (r.ok?[r.grav,r.mag,r.chi].every(Number.isFinite):[r.grav,r.mag,r.chi].every(v=>v===null||Number.isFinite(v)))),"联合选参记录损坏");
    }
    if(cfg.solver==="dl"){
      const s=data.imaging,cells=cfg.nx*cfg.ny*cfg.nz,columns=cfg.nx*cfg.ny;
      const numbers=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
      const std=(a,n)=>numbers(a,n)&&a.every(v=>v>=0);
      for(const group of [s.uncertainty,s.aleatoric])if(group!=null)
        check(cfg.channels.every(k=>std(group[k],cells)),"物性标准差数量或数值无效");
      for(const group of [s.vectorMcStd,s.vectorAleatoricStd])if(group!=null)
        check(cfg.mvi&&Array.isArray(group)&&group.length===3&&group.every(a=>std(a,cells)),"磁化矢量标准差无效");
      if(s.interfaceElevation!=null||s.interfaceStd!=null)
        check(numbers(s.interfaceElevation,columns)&&(s.interfaceStd==null||std(s.interfaceStd,columns)),"界面坐标或标准差无效");
      if(s.ftgPredictions!=null||s.ftgObserved!=null){
        const count=6*s.rows.length;
        check(count>0&&numbers(s.ftgPredictions,count)&&(s.ftgObserved==null||numbers(s.ftgObserved,count)),"六分量梯度与测站数不符或数值无效");
      }
    }
    if(cfg.solver==="ftg"||data.imaging.tensor){
      const t=data.imaging.tensor;
      check(cfg.solver==="ftg"&&cfg.channels.join(",")==="grav"&&t&&Array.isArray(t.table)&&t.table.length===data.imaging.rows.length&&
        t.table.every(row=>row.length===7&&row.every(validXY))&&t.rms.length===7&&t.rms.every(Number.isFinite)&&
        cfg.sigma.length===7&&cfg.sigma.every(v=>Number.isFinite(v)&&v>0)&&Number.isFinite(t.relative),"FTG 拟合表或单位权重损坏");
    }
    if(cfg.mvi){
      const v=data.imaging.components;
      if(cfg.jointVector)check(validXY(cfg.densityBounds)&&cfg.densityBounds[0]<cfg.densityBounds[1]&&values.grav.every((v,i)=>excluded(cfg,i)||v>=cfg.densityBounds[0]&&v<=cfg.densityBounds[1]),"联合密度超界");
      if(cfg.componentBounds){
        const [lo,hi]=cfg.componentBounds;
        check(validXY(cfg.componentBounds)&&lo<hi&&v.every(a=>a.every((x,i)=>excluded(cfg,i)||x>=lo&&x<=hi)),"磁化分量超出约束");
      }
      check(cfg.kind==="M"&&(cfg.jointVector?cfg.channels.join(",")==="grav,mag":cfg.channels.length===1&&cfg.channels[0]==="mag")&&Array.isArray(v)&&v.length===3&&v.every(a=>Array.isArray(a)&&a.length===cfg.nx*cfg.ny*cfg.nz&&a.every(Number.isFinite))&&
        values.mag.every((a,i)=>Math.abs(a-Math.hypot(v[0][i],v[1][i],v[2][i]))<=1e-10*Math.max(1,a)),"磁化分量或幅值损坏");
    }
    if(cfg.noise)check([cfg.noise.pct,cfg.noise.target].every(v=>Number.isFinite(v)&&v>=0)&&cfg.channels.every(k=>Number.isFinite(cfg.noise[k])&&cfg.noise[k]>0),"误差模型参数损坏");
    if(cfg.air)check(Array.isArray(cfg.air)&&cfg.air.length===cfg.nx*cfg.ny&&cfg.air.every(v=>Number.isInteger(v)&&v>=0&&v<=cfg.nz)&&
      cfg.air.some(v=>v<cfg.nz)&&(cfg.ny>1?typeof cfg.demName==="string":Array.isArray(cfg.surface)&&cfg.surface.length===cfg.nx+1&&cfg.surface.every(Number.isFinite)),"地形掩膜损坏");
    if(cfg.solver==="bounded")check(["grav","mag"].every(k=>validXY(cfg.bounds?.[k]))&&cfg.channels.every(k=>{
      const bounds=cfg.bounds?.[k];
      return validXY(bounds)&&bounds[0]<bounds[1]&&values[k].every((v,i)=>excluded(cfg,i)?v===0:v>=bounds[0]&&v<=bounds[1]);
    }),"物性值或上下界无效");
    if(cfg.doi||data.imaging.doi)check(["pcg","bounded"].includes(cfg.solver)&&Number.isFinite(cfg.doi?.threshold)&&cfg.doi.threshold>0&&cfg.channels.every(k=>{
      const d=diagnostics?.[k]?.shifted,v=data.imaging.doi?.[k];
      return Number.isFinite(cfg.doi[k])&&cfg.doi[k]>0&&d&&[d.iterations,d.relative,d.rmse].every(Number.isFinite)&&
        (!data.imaging.doi||Array.isArray(v)&&v.length===cfg.nx*cfg.ny*cfg.nz&&v.every(x=>Number.isFinite(x)&&x>=0));
    }),"DOI 数据或参考模型试验记录无效");
    if(cfg.solver==="pcg"||cfg.solver==="bounded"){
      const validRecord=r=>Array.isArray(r)&&r.length===4&&r.every(Number.isFinite);
      check(cfg.channels.every(k=>{
        const d=diagnostics?.[k],a=coverage?.[k];
        return d&&Number.isFinite(d.alpha)&&Array.isArray(d.trace)&&d.trace.length>0&&d.trace.length<=10001&&
          d.trace.every(validRecord)&&Array.isArray(d.samples)&&d.samples.length===(["gcv","auto","morozov"].includes(cfg.choose)?7:0)&&d.samples.every(validRecord)&&
          Array.isArray(a)&&a.length===cfg.nx*cfg.ny*cfg.nz&&a.every(v=>Number.isFinite(v)&&v>=0&&v<=1)&&
          (!data.imaging.prior||(data.imaging.prior[k]?.length===a.length&&data.imaging.prior[k].every(Number.isFinite)));
      }),"成像诊断或灵敏度数据损坏");
    }
    check(Array.isArray(history)&&history.length>0&&[cfg.nx,cfg.ny,cfg.nz].every(n=>Number.isInteger(n)&&n>0&&n<=256)&&
      cfg.channels.every(k=>["grav","mag"].includes(k)&&values[k].length===cfg.nx*cfg.ny*cfg.nz&&values[k].every(Number.isFinite)),"成像参数或体元数据损坏");
  }
  check((data.offset==null||validXY(data.offset))&&Number.isFinite(data.height??0)&&(data.height??0)>=0,"观测高度或背景偏移无效");
  if(data.annotations)check(data.annotations.every(a=>typeof a.name==="string"&&a.points.length>0&&a.points.every(validXY)),"标注坐标无效");
  if(data.holes)check(Array.isArray(data.holes)&&data.holes.length<=2000&&data.holes.every(r=>Array.isArray(r)&&[4,6].includes(r.length)&&r.every(Number.isFinite)&&r[3]>0),"直孔记录损坏");
  if(data.dem3d){
    const d=data.dem3d;
    check([d.nx,d.ny].every(v=>Number.isInteger(v)&&v>=2)&&d.nx*d.ny<=1e6&&[d.x0,d.y0,d.dx,d.dy].every(Number.isFinite)&&d.dx>0&&d.dy>0&&
      Array.isArray(d.values)&&d.values.length===d.nx*d.ny&&d.values.every(Number.isFinite)&&typeof d.name==="string","三维 DEM 不完整");
  }
  if(data.plane)validatePlane(data.plane);
  checkChannels(data.mapData);
  if(data.mapData)check(data.mapData.rows.length<=1000000&&data.mapData.rows.length&&data.mapData.rows.every(row=>row.length===3&&row.every(Number.isFinite)),"网格含无效值");
  if(data.pipeline)check(data.pipeline.every(step=>typeof step.enabled==="boolean"&&Object.hasOwn(operations,step.op)&&["grav","mag"].includes(step.key)),"存在无法识别的处理步骤");
  if(data.mesh)check(Number.isInteger(data.mesh.nx)&&Number.isInteger(data.mesh.nz)&&data.mesh.nx>=3&&data.mesh.nz>=3&&data.mesh.nx<=4096&&data.mesh.nz<=4096&&data.mesh.nx*data.mesh.nz<=4000000&&data.mesh.top>data.mesh.bottom,"无效网格范围");
  check(data.version===1&&typeof data.name==="string"&&data.name.trim()&&data.name.length<=80,"工程格式或名称无效");
  const t=data.terrain;
  check(Array.isArray(t)&&t.length>=2&&t.length<=20000&&t.every((r,i)=>validXY(r)&&(i===0||r[0]>t[i-1][0])),"地形需有 2 至 20000 个点，距离须严格递增");
  if(data.route)validateRoute(data.route,t);
  check(t.at(-1)[0]-t[0][0]>=.01,"测线长度过短");
  check(Array.isArray(data.bodies)&&data.bodies.length<=60,"最多支持 60 个单元");
  check(["M","chi"].includes(data.kind)&&Array.isArray(data.field)&&data.field.length===4&&data.field.every(Number.isFinite),"地磁参数格式无效");
  const [I,D,F,A]=data.field;
  check(Math.abs(I)<=90&&Math.abs(D)<=180&&F>0&&F<1e9&&A>=0&&A<=360,"倾角 ±90°，偏角 ±180°，总场为正，方位 0–360°");
  check(data.obs&&typeof data.obs==="object","参考数据格式错误");
  for (const key of ["grav","mag"]) {
    const obs=data.obs[key];
    if(!obs) continue;
    check(typeof obs.name==="string"&&Array.isArray(obs.rows)&&obs.rows.length>0&&obs.rows.length<=20000&&
      obs.rows.every((row,i)=>validXY(row)&&row[0]>=t[0][0]&&row[0]<=t.at(-1)[0]&&(!i||row[0]>obs.rows[i-1][0])),"参考数据须在测线内且距离递增");
    if(obs.interpolatedX!==undefined)check(Array.isArray(obs.interpolatedX)&&obs.interpolatedX.length<=obs.rows.length&&
      obs.interpolatedX.every(Number.isFinite),"插值里程记录无效");
    if(obs.elevations!==undefined)check(Array.isArray(obs.elevations)&&obs.elevations.length===obs.rows.length&&
      obs.elevations.every((r,i)=>validXY(r)&&r[0]===obs.rows[i][0]),"通道观测高程必须与参考测点逐行对应");
  }
  let vertices=0;
  for(const [index,body] of data.bodies.entries()){
    const pts=body.points, tag=(index+1)+" 号体";
    check(typeof body.name==="string"&&body.name.trim()&&body.name.length<=48&&typeof body.active==="boolean"&&
      [body.rho,body.M,body.chi].every(n=>Number.isFinite(n)&&Math.abs(n)<1e9),tag+"的物性或名称无效");
    check(Array.isArray(pts)&&pts.length>=3&&pts.length<=600&&pts.every(validXY),tag+"需有 3 至 600 个有效顶点");
    vertices+=pts.length;
    check(vertices<=3000,"全部单元最多 3000 个顶点");
    let area=0;
    if(body.demagTensor){
      check(!body.demag,"标量退磁和张量退磁不能同时启用");
      demagVector(body.demagTensor,body.chi,[0,0,0]);
    }
    if(body.half)check(body.half.length===2&&body.half.every(n=>Number.isFinite(n)&&n>0),"走向半长须大于 0");
    check([body.Mr??0,body.Ir??0,body.Dr??0,body.demag??0].every(Number.isFinite)&&Math.abs(body.Ir||0)<=90&&Math.abs(body.Dr||0)<=180&&
      (body.demag||0)>=0&&(body.demag||0)<=1&&1+(body.demag||0)*body.chi>1e-6,"请检查剩磁方向和退磁因子");
    for(let i=0;i<pts.length;i++){
      const a=pts[i], b=pts[(i+1)%pts.length];
      check(a[0]>=t[0][0]&&a[0]<=t.at(-1)[0]&&a[1]<interpolate(t,a[0]),tag+"须位于测线内、地表以下");
      check(Math.hypot(a[0]-b[0],a[1]-b[1])>1e-7,tag+"含相邻重复顶点，末尾无需重复首点");
      for(const [x,z] of t) {
        if(x>Math.min(a[0],b[0])&&x<Math.max(a[0],b[0])) check(a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0])<z,tag+"边界穿出地形线");
      }
      area+=a[0]*b[1]-a[1]*b[0];
      for(let j=i+2;j<pts.length;j++) {
        if(!i&&j===pts.length-1) continue;
        check(!cross(a,b,pts[j],pts[(j+1)%pts.length]),tag+"边界自交，请检查顶点顺序");
      }
    }
    check(new Set(pts.map(pt=>pt.join(","))).size===pts.length,tag+"中有重复顶点");
    check(Math.abs(area)>1e-6,tag+"面积过小");
    if(area<0) pts.reverse();
  }
}
const lineHistory=new Map();
// 平面数据、成像与体元是只读快照，编辑时整块替换，不重复串行化大数组。
const dataVersions=new WeakMap();
let nextVersion=0;
function blockVersion(block){
  if(!block)return null;
  if(!dataVersions.has(block))dataVersions.set(block,++nextVersion);
  return dataVersions.get(block);
}
function projectState(project=p){
  const {lines,...line}=project;
  const all=[line,...lines].sort((a,b)=>a.id.localeCompare(b.id));
  return JSON.stringify([project.name,all.map(({name,mapData,dem3d,survey3d,plane,imaging,...record})=>
    [record,...[mapData,dem3d,survey3d,plane,imaging].map(blockVersion)])]);
}
function updateDirty() {
  const dirty=projectState()!==saved;
  $("project").textContent=p.name+(dirty?" *":"");
  native?.postMessage({action:"dirty",value:dirty});
  scheduleBackup(dirty);
}
const resultLineEdits=new WeakMap();
function calculationSteps(line){return line.pipeline.map(({displayName,...step})=>step)}
// Keep results out of the active pipeline. History is immutable, local to each line.
function retainProfileHistory(next,label,calculated){
  if(next.id!==p.id)return;
  const history={...next.profileHistory};
  for(const key of ["grav","mag"]){
    if(!next.obs[key]){delete history[key];continue}
    const prior=processed[key];
    if(!prior?.curves.length)continue;
    const steps=line=>calculationSteps(line).filter(s=>s.key===key).map(({curveId,configuredAt,revision,...s})=>s);
    const before=steps(p),after=steps(next);
    const sameInput=JSON.stringify([p.obs[key],p.terrain,p.height,p.field,p.terrainPlaceholder])===
      JSON.stringify([next.obs[key],next.terrain,next.height,next.field,next.terrainPlaceholder]);
    if(sameInput&&JSON.stringify(before)===JSON.stringify(after.slice(0,before.length)))continue;
    // Compare by curve identity, never by the absolute position of a different channel.
    const fresh=calculated[key]?.curves||[],entries=[];
    for(let n=prior.curves.length-1;n>=0&&entries.length<5;n--){
      const old=prior.curves[n],id=old.step.curveId;
      const current=id?fresh.find(c=>c.step.curveId===id):fresh[n];
      if(sameInput&&current&&current.unit===old.unit&&current.step.op===old.step.op&&
        current.knownSurface===old.knownSurface&&JSON.stringify(current.rows)===JSON.stringify(old.rows)&&
        (!old.knownSurface||JSON.stringify(current.heights)===JSON.stringify(old.heights)))continue;
      const chain=[];
      for(let c=old;c?.step;c=c.parent)chain.push({...c.step});
      entries.push({at:new Date().toISOString(),reason:label,unit:old.unit,rows:old.rows,
        elevations:old.knownSurface?old.heights:null,steps:chain.reverse(),sourceHash:p.obs[key].source?.sha256||null,
        oldIndex:old.index,sourceChanged:!sameInput});
    }
    if(!entries.length)continue;
    entries.push(...(history[key]||[]));
    let bytes=0;
    history[key]=[];
    for(const item of entries.slice(0,5)){
      bytes+=JSON.stringify(item).length;
      if(bytes>4000000)break;
      history[key].push(item);
    }
  }
  if(Object.keys(history).length)next.profileHistory=history;
  else delete next.profileHistory;
}
function change(fn, label="已更新",addedResultId=null) {
  const {mapData,dem3d,survey3d,lines,imaging,plane,profileHistory,...editable}=p;
  let next={...clone(editable),mapData,dem3d,survey3d,lines:lines.slice(),imaging,plane,profileHistory};
  fn(next);
  next=syncPolyModels(next);
  if(next.id===p.id&&next.mapData?.rows!==mapData?.rows&&next.plane===plane)delete next.plane;
  validate(next);
  if(next.topology==="cut"&&next.id===p.id&&next.bodies.length>=p.bodies.length){
    const intruder=next.bodies.length>p.bodies.length?next.bodies.length-1:selected;
    const tool=next.bodies[intruder];
    const original=next.bodies.slice();
    for(const [a,b] of checkOverlap(next).reverse()){
      if(a===intruder||b===intruder){
        cutBody(next,next.bodies.indexOf(original[a===intruder?b:a]),next.bodies.indexOf(tool),"difference");
      }
    }
    validate(next);
  }
  const remaining=checkOverlap(next);
  if(next.topology==="cut"&&remaining.length)throw Error("另有单元重叠，请先逐对裁剪或切换为警告模式");
  const calculated=processData(next);
  retainProfileHistory(next,label,calculated);
  if(next.imaging&&next.imaging===p.imaging&&next.id===p.id&&
    (next.survey3d!==p.survey3d||next.imaging.cfg.demName&&next.dem3d!==p.dem3d||JSON.stringify([next.field,next.kind,next.obs,next.height,calculationSteps(next),next.offset,next.terrain])!==
     JSON.stringify([p.field,p.kind,p.obs,p.height,calculationSteps(p),p.offset,p.terrain])))next.imaging={...next.imaging,stale:true};
  if(next.id!==p.id){
    lineHistory.set(p.id,{undo,redo});
    ({undo,redo}=lineHistory.get(next.id)||{undo:[],redo:[]});
    p=next;
    recalc(label);
    return;
  }
  if(next.lines.length!==p.lines.length){
    if(addedResultId){
      const added=next.lines.find(l=>l.id===addedResultId);
      check(added&&!p.lines.some(l=>l.id===added.id),"结果测线编号无效");
      const snapshot={...p,lines:[]};
      resultLineEdits.set(snapshot,{op:"remove",line:added});undo.push(snapshot);
      if(undo.length>35)undo.shift();
      redo=[];
    }
    p=next;
    recalc(label);
    return;
  }
  undo.push({...p,lines:[]});
  if(undo.length>35) undo.shift();
  redo=[];
  if(next.id===p.id&&next.bodies.length>p.bodies.length&&next.topology==="cut")selected=next.bodies.length-1;
  p=next;
  recalc(label);
}
function historyStep(source,dest) {
  if(!source.length) return;
  const entry=source.at(-1),edit=resultLineEdits.get(entry),inverse={...p,lines:[]};
  let lines=p.lines;
  if(edit){
    const existing=lines.find(l=>l.id===edit.line.id);
    if(edit.op==="remove"){
      if(existing&&projectState({...existing,lines:[]})!==projectState({...edit.line,lines:[]}))return toast("结果测线已修改，请先保留修改或撤销对应编辑");
      lines=lines.filter(l=>l.id!==edit.line.id);
    }else{
      if(existing)return toast("同编号测线已存在，未执行重做");
      lines=[...lines,edit.line];
    }
    resultLineEdits.set(inverse,{op:edit.op==="remove"?"add":"remove",line:edit.line});
  }
  const previous=p.plane,restored=syncPolyModels({...entry,lines});
  dest.push(inverse);source.pop();p=restored;
  if(previous!==p.plane)restorePlaneView();
  if(p.terrain[0][0]!==extent[0]||p.terrain.at(-1)[0]!==extent[1]) {ref=null;domain=null;}
  recalc("已更新工程");
}
function load(data) {
  GWWorkspaceView.reset();GWSurveyBatch.reset();
  lineTask?.abort();Continuation.clear();
  data=migrate(data);
  if(data.version===1&&Array.isArray(data.bodies)){
    for(const b of data.bodies)if(Array.isArray(b.points))b.points=b.points.filter(([x,z],i,a)=>{
      const [u,v]=a[(i+a.length-1)%a.length];return Math.hypot(x-u,z-v)>1e-7;
    });
  }
  validate(data);
  data.id??="L01";data.lineName??=data.id;data.lines??=[];data.pipeline??=[];data.snapshots??=[];
  data.createdAt??=new Date().toISOString();
  data=syncPolyModels(data);
  checkOverlap(data);processData(data);
  appJobQueue.setWorkspaceEpoch(appJobQueue.workspaceEpoch+1);
  zScale={};customLimits={};inversion=null;
  GWWorkspaceView.restoreProfile(data);
  activeStage=displayLayer?1:2;
  document.querySelectorAll("#flow .stage").forEach((el,i)=>{
    el.classList.toggle("on",i===activeStage);
    el.setAttribute("aria-pressed",String(i===activeStage));
  });
  $("drawer").hidden=true;
  document.body.classList.remove("atHub");$("hub").replaceChildren();
  p=data;selected=0;ref=null;undo=[];redo=[];domain=null;view="profile";tool="read";draft=[];
  restorePlaneView();resetComparison();
  lazyDb=null;macroRecording=null;lineHistory.clear();saved=projectState();
  recalc("工程已加载");
}
function recalc(message) {
  if(planeTask)stopPlane();
  if(imageProcess)stopImage();
  if(typeof lineTask!=="undefined"&&lineTask){lineTask.abort();lineTask=null;}
  const started=performance.now();
  customLimits=p.colorLimits||{};
  if(job) {job.terminate();job=null;}
  if(inversion&&inversion.source!==p){inversion.done=true;inversion=null;}
  if(gridMemory){native.releaseBuffer(gridMemory);gridMemory=null;}
  lastReading="";
  processed=processData(p);
  overlaps=checkOverlap(p);
  grid=null;drag=null;
  selected=Math.max(0,Math.min(p.bodies.length-1,selected));
  extent=[p.terrain[0][0],p.terrain.at(-1)[0]];
  if(!domain) domain=extent.slice();
  computeProfile();
  updateDirty();
  eventsLog.unshift(new Date().toLocaleTimeString()+"  "+message);
  if(eventsLog.length>100)eventsLog.pop();
  const warning=overlaps.length?"重叠 "+overlaps.slice(0,4).map(pair=>pair.map(i=>i+1).join("/")).join(", ")+"　当前重复叠加":null;
  $("state").classList.toggle("warning",!!warning);
  $("state").textContent=warning||message+"　"+Math.round(performance.now()-started)+" ms";
  $("undo").disabled=!undo.length;$("redo").disabled=!redo.length;
  buildPanel();
  refresh();
}
function computeProfile(){
  const length=extent[1]-extent[0];
  const step=Math.max(1,Math.ceil(length/5000));
  const positions=new Set(p.terrain.map(r=>r[0]));
  for(let i=0;i*step<length;i++) positions.add(extent[0]+i*step);
  for(const key of ["grav","mag"]) for(const row of p.obs[key]?.rows||[]) positions.add(row[0]);
  for(const item of Object.values(processed))for(const row of item.rows)positions.add(row[0]);
  const x=Array.from(positions).sort((a,b)=>a-b), z=x.map(v=>terrainAt(v)+(p.height||0));
  profile={x,z,indices:new Map(x.map((v,i)=>[v,i])),...solveModel(p,x,z,false,true)};
  profile.delta={};
  for(const key of ["grav","mag"]){
    const obs=processed[key];
    if(obs?.compatible){
      const rows=obs.rows.map(([x,y])=>[x,y-profile[key][profile.indices.get(x)]]);
      profile.delta[key]={rows,rmse:Math.sqrt(rows.reduce((s,r)=>s+r[1]*r[1],0)/rows.length)};
    }
  }
  if(view==="res"&&!keys().some(key=>profile.delta[key])) view="profile";
}
function getGrid(){
  if(grid) return Promise.resolve(grid);
  if(job) return job.pending;
  const minZ=Math.min(-100,...p.bodies.flatMap(b=>b.points.map(v=>v[1]-10)),...p.terrain.map(v=>v[1]-10));
  const maxZ=Math.max(135,...p.terrain.map(v=>v[1]+10));
  const settings=p.mesh||{};
  const xs=range(settings.nx||361,...extent), zs=range(settings.nz||159,settings.bottom??minZ,settings.top??maxZ);
  if(native){
    const data=[xs.length,zs.length,xs[0],xs[1]-xs[0],zs[0],zs[1]-zs[0],...(p.offset||[0,0])];
    for(const b of p.bodies)if(b.active){
      const unit=edgesFor(b,p.field,p.kind);
      data.push(unit.edges.length,unit.magnet,...(b.half||[0,0]));
      for(const e of unit.edges)data.push(...Object.values(e));
    }
    const task={terminate(){
      native.postMessage({action:"cancelGrid"});
      calls.get(this.id)?.reject(Error("网格参数已变更，旧任务已取消"));
      calls.delete(this.id);
    }};
    job=task;
    $("loading").hidden=false;
    const pending=send("grid",{data});
    task.id=serial;
    task.pending=pending.then(values=>{
      if(job!==task)return;
      grid={xs,zs,...values,requestId:task.id};job=null;$("loading").hidden=true;return grid;
    }).catch(e=>{if(job===task){job=null;$("loading").hidden=true;}throw e;});
    return task.pending;
  }
  const worker=new Worker("solver.js");
  job=worker;
  $("loading").hidden=false;
  worker.pending=new Promise((resolve,reject)=>{
    function done(data){
      worker.terminate();
      if(worker!==job) return;
      job=null;$("loading").hidden=true;
      if(data.error){ reject(Error(data.error));return;}
      grid={xs,zs,...data};resolve(grid);
    }
    worker.onmessage=e=>done(e.data);
    worker.onerror=e=>done({error:e.message||"网格计算失败"});
    worker.postMessage({p,xs,zs});
  });
  return worker.pending;
}


function listenNumber(el, callback) {
  el.onchange=()=>{
    try {callback(numeric(el.value));}
    catch(e){toast(e.message);el.value=el.defaultValue;el.focus();}
  };
  el.onkeydown=e=>{if(e.key==="Enter")el.blur();};
}
function buildPanel(){
  const propsShown=propertyKeys().slice(0,1);
  $("total").textContent=p.bodies.filter(b=>b.active).length+" / "+p.bodies.length;
  $("geo").hidden=$("kinds").hidden=mode==="g";
  const names={rho:"Δρ  kg/m³",M:"ΔM  A/m",chi:"Δχ  SI"};
  const rowClass="unit single";
  const table=$("units");
  table.innerHTML='<div class="'+rowClass+' heading"><span></span><span>单元名称</span>'+
    propsShown.map(key=>'<span>'+names[key]+'</span>').join("")+'</div>';
  p.bodies.forEach((b,i)=>{
    const row=document.createElement("div");
    row.className=rowClass+(i===selected?" selected":"")+(b.active?"":" inactive");
    const prop=b[propsShown[0]];
    row.innerHTML='<button title="'+(b.active?"暂停计算此单元":"启用此单元")+'">'+icon(b.active?"eye":"hidden")+'</button>'+
      '<div class="name"><b class="'+(prop>0?"hot":prop===0?"neutral":"")+'">'+(i+1)+'</b><span>'+textEscape(b.name)+'</span></div>'+
      propsShown.map(key=>'<input aria-label="'+(i+1)+' 号体'+props[key]+'" type="number" step="any" value="'+b[key]+'" '+(b.active?"":"disabled")+'>').join("");
    row.querySelector(".name").title=b.name+"　双击编辑";
    row.querySelector(".name").onclick=()=>selectBody(i);
    row.querySelector(".name").ondblclick=editUnit;
    row.querySelector("button").onclick=()=>change(q=>q.bodies[i].active=!b.active,"已更新单元参与状态");
    row.querySelectorAll("input").forEach((el,j)=>{
      el.onfocus=()=>selectBody(i);
      listenNumber(el,value=>change(q=>q.bodies[i][propsShown[j]]=value,"物性已更新"));
    });
    const lock=document.createElement("button");
    lock.title=b.lockProp?"放开物性反演":"锁定物性反演";
    lock.innerHTML=icon(b.lockProp?"lock":"unlock");
    lock.onclick=()=>change(q=>q.bodies[i].lockProp=!b.lockProp,"更新反演约束");
    row.append(lock);
    table.append(row);
  });
  for (const id of ["edit","copy","remove"]) $(id).disabled=!p.bodies.length;
  $("fields").replaceChildren();
  ["磁倾角 I (°)","磁偏角 D (°)","总场 F (nT)","测线方位 (°)"].forEach((name,i)=>{
    const label=document.createElement("label");
    label.innerHTML=name+'<input type="number" step="any" value="'+p.field[i]+'">';
    const entry=label.lastChild;
    if(i===2&&p.kind==="M"){entry.disabled=true;label.title="采用磁化率差时可编辑总场";}
    listenNumber(entry,value=>change(q=>q.field[i]=value,"地磁场已更新"));
    $("fields").append(label);
  });
  $("sources").innerHTML='<div class="row">'+icon("map")+'地形测点<span class="grow"></span>'+p.terrain.length+' 点</div>';
  for(const key of keys()){
    const row=document.createElement("div"), obs=p.obs[key];
    row.className="row";
    row.innerHTML=icon(key==="grav"?"gravity":"magnet")+'<span>'+textEscape(obs?obs.name:seriesNames[key]+"参考值")+'</span><div class="grow"></div>'+
      (obs?obs.rows.length+" 点":"")+'<button>'+(obs?"移除":"导入")+'</button>';
    row.querySelector("button").onclick=()=>{
      if(!obs)return openData(key);
      const count=p.pipeline.filter(step=>step.key===key).length;
      if(confirm("移除"+seriesNames[key]+"及关联的 "+count+" 个处理步骤？源文件不受影响。"))
        change(q=>{delete q.obs[key];q.pipeline=q.pipeline.filter(step=>step.key!==key);},"已移除参考值");
    };
    $("sources").append(row);
  }
}
function selectBody(i) {
  selected=i;
  inspector();
  if(auxViews.volume)renderAux("volume",auxViews.volume);
  document.querySelectorAll("#units .unit:not(.heading)").forEach((el,j)=>el.classList.toggle("selected",j===i));
  draw();
}
function editUnit(){
  const b=p.bodies[selected];
  if(!b)return;
  if(b.lockGeom)return toast("请先解除几何锁定");
  dialog("编辑单元 "+(selected+1),'<label>名称<input id="unitName" maxlength="48" value="'+textEscape(b.name)+'"></label>'+
    '<p>每行一组距离 x 与高程 z（m），高程向上为正。按边界顺序输入，程序自动封闭。</p>'+
    '<textarea id="coords" spellcheck="false">'+b.points.map(row=>row.join("\t")).join("\n")+'</textarea>',
    "应用并计算",()=>change(q=>{
      const unit=q.bodies[selected];
      unit.name=$("unitName").value.trim();
      unit.points=$("coords").value.trim().split(/\r?\n/).map(l=>l.trim().split(/[\s,，]+/).map(numeric));
    },"单元边界已更新"));
}
function transform(){
  if(!p.bodies[selected]||p.bodies[selected].lockGeom)return toast("请先选择未锁定的单元");
  const fields=[["沿测线平移 (m)",0],["向上平移 (m)",0],["宽度比例 (%)",100],["高度比例 (%)",100]];
  dialog("变换　"+p.bodies[selected].name,'<div class="formgrid">'+fields.map(([label,val],i)=>'<label>'+label+'<input id="tr'+i+'" type="number" value="'+val+'"></label>').join("")+'</div><p>以外接矩形中心缩放。负位移分别表示向左、向下。</p>',"应用并计算",()=>{
    const [dx,dz,sx,sz]=fields.map((_,i)=>numeric($("tr"+i).value));
    check(sx>0&&sz>0,"缩放比例须大于零");
    change(q=>{
      const pts=q.bodies[selected].points;
      const [cx,cz]=[0,1].map(k=>(Math.min(...pts.map(v=>v[k]))+Math.max(...pts.map(v=>v[k])))/2);
      q.bodies[selected].points=pts.map(([x,z])=>[cx+(x-cx)*sx/100+dx,cz+(z-cz)*sz/100+dz]);
    },"几何变换完成");
  });
}
function setTool(next){
  const cancelled=!!drag?.points;
  drag=null;draft=[];tool=next;
  if(cancelled)recalc("取消几何编辑");
  if(next==="new"||next==="edit"||next==="select"){visible.model=true;switchView("profile");}
  refresh();
}
function finishBody(){
  try {
    const i=p.bodies.length;
    check(draft.length>=3,"请至少标记三个顶点");
    const points=clone(draft);
    change(q=>q.bodies.push({name:"新建单元 "+(i+1),rho:300,M:.02,chi:.02,active:true,points}),"已添加模型单元");
    setTool("edit");selectBody(p.bodies.length-1);$("units").lastChild.scrollIntoView({block:"nearest"});
  } catch(e){toast(e.message);}
}
function refresh(){
  if(!job)$("loading").hidden=true;
  platformUpdate();
  for(const [key,value] of Object.entries({mode,view:view==="profile"&&linesOnly?"lines":view,tool,kind:p.kind})){
    document.querySelectorAll("[data-"+key+"]").forEach(el=>{
      el.classList.toggle("on",el.dataset[key]===value);
      el.setAttribute("aria-pressed",el.dataset[key]===value);
    });
  }
  $("dropRef").hidden=!ref;
  $("reference").classList.toggle("on",!!ref);
  $("reference").innerHTML=icon("compare")+(ref?"更新基准":"设为基准");
  $("metadata").textContent=(p.crs||"本地坐标")+"　"+fmt(extent[1]-extent[0])+" m　"+p.terrain.length+" 测点　高程↑  Δg↓　A "+p.field[3]+"°　"+Math.round(devicePixelRatio*100)+"% DPI";
  $("editor").hidden=tool!=="new";
  if(tool==="new"){
    $("editor").innerHTML='在模型区依次单击顶点　'+draft.length+' 点 <button id="stepBack">退一点</button><button id="finish">完成</button><button id="stop">取消</button>';
    $("stepBack").onclick=()=>{draft.pop();refresh();};
    $("finish").onclick=finishBody;
    $("stop").onclick=()=>setTool("read");
  }
  $("overlay").style.cursor=tool==="pan"?"grab":"crosshair";
  draw();
  if(typeof translateAppChrome==="function"&&typeof gwLoadSettings==="function"&&gwLoadSettings().lang==="en-US")translateAppChrome("en-US");
  if(view==="grid"&&!grid)getGrid().then(()=>draw()).catch(err=>{if(!err.message.includes("旧任务"))toast(err.message);});
}
function installTabs(id,attr,fn){
  $(id).onclick=e=>{
    const b=e.target.closest("button");
    if(b)fn(b.dataset[attr]);
  };
}
installTabs("modes","mode",value=>{
  mode=value;
  if(view==="res"&&!keys().some(k=>profile.delta[k]))view="profile";
  buildPanel();refresh();
});
installTabs("kinds","kind",value=>{if(value!==p.kind)change(q=>q.kind=value,"磁性参数已切换");});
installTabs("views","view",value=>{
  if(value==="res")return runCommand("inversion.results.view");
  if(value==="profile"||value==="lines"){linesOnly=value==="lines";value="profile";}
  view=value;refresh();
});
installTabs("tools","tool",setTool);
$("add").onclick=()=>setTool("new");
$("edit").onclick=()=>runCommand("edit.bodies.vertices");
$("copy").onclick=()=>runCommand("model.geometry.transform");
$("remove").onclick=()=>runCommand("edit.bodies.remove");
const removeSelectedBody=()=>dialog("删除单元","确认删除 "+textEscape(p.bodies[selected].name)+"？","删除",()=>change(q=>q.bodies.splice(selected,1),"已删除单元，可撤销"));
$("resetField").onclick=()=>change(q=>q.field=regionalField.slice(),"已恢复区域地磁场");
$("undo").onclick=()=>historyStep(undo,redo);
$("redo").onclick=()=>historyStep(redo,undo);
$("project").onclick=()=>dialog("工程名称",'<input id="newName" maxlength="80" value="'+textEscape(p.name)+'">',"确定",()=>change(q=>q.name=$("newName").value.trim(),"已修改名称"));
$("reference").onclick=()=>{
  ref={x:profile.x,mag:profile.mag,grav:profile.grav};
  view="profile";refresh();toast("已记录当前曲线。修改模型后，虚线显示基准方案。");
};
$("dropRef").onclick=()=>{ref=null;refresh();};
$("layers").onclick=()=>menu($("layers"),[
  ["single","选中体贡献"],["contours","等值线"],["patterns","地质花纹"],["model","构造模型"],["guide","示例层理与断层标记"],["observed","参考点"],["geometry","全剖面叠加单元边界"]
].map(([k,n])=>[visible[k]?"check":"blank",n,"",()=>{
  visible[k]=!visible[k];if(!visible.model)setTool("read");else refresh();
}]));
$("expand").onclick=()=>{document.querySelector("aside").toggleAttribute("hidden");};
function zoom(factor,at=(domain[0]+domain[1])/2){
  const total=extent[1]-extent[0],current=domain[1]-domain[0];
  const width=Math.min(total,Math.max(total/50,current*factor));
  const left=Math.max(extent[0],Math.min(extent[1]-width,at-(at-domain[0])*width/current));
  domain=[left,left+width];draw();
}
$("fit").onclick=()=>{zScale={};domain=extent.slice();draw();};
$("plus").onclick=()=>zoom(.75);
$("minus").onclick=()=>zoom(1.33);


const plot=$("plot"), overlay=$("overlay");
let panels=[],cursorX=null;
function surface(canvas,w,h,dpr){
  // Use the final CSS box, including fractional sizes after panel layout.
  const box=canvas.isConnected?canvas.getBoundingClientRect():null;
  // Supersample labels on standard displays. Keep export DPI and native HiDPI intact.
  if(box&&w*h<4000000)dpr=Math.max(dpr,Math.min(2,Math.sqrt(8000000/(w*h))));
  canvas.width=Math.max(1,Math.round((box?.width||w)*dpr));
  canvas.height=Math.max(1,Math.round((box?.height||h)*dpr));
  const ctx=canvas.getContext("2d");
  ctx.scale(canvas.width/w,canvas.height/h);
  if(box){ctx.screenRatio=dpr;ctx.pixelX=canvas.width/w;ctx.pixelY=canvas.height/h;}
  ctx.dark=canvas.isConnected&&document.body.classList.contains("night");
  return ctx;
}
function line(ctx,x,y,x2,y2,color,width=1,dash=[]){
  if(ctx.screenRatio&&(x===x2||y===y2)){
    const d=x===x2?ctx.pixelX:ctx.pixelY,px=Math.max(1,Math.round(width*d));
    const snap=v=>(Math.round(v*d-(px%2)/2)+(px%2)/2)/d;
    if(x===x2)x=x2=snap(x);
    if(y===y2)y=y2=snap(y);
    width=px/d;
  }
  if(ctx.dark)color=({"#eeede7":"#1e2125","#ebeff4":"#1e2125","#e3e8f0":"#272b30","#623320":"#e2b58b","#9d452e":"#df8a6f","#52647a":"#989b96","#52514c":"#7b8086","#c9c4b8":"#363a40","#9baabd":"#3a3e44"})[color]||color;
  ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.beginPath();
  ctx.moveTo(x,y);ctx.lineTo(x2,y2);ctx.stroke();ctx.setLineDash([]);
}
function caption(ctx,value,x,y,color="#52647a",size=12,align="left",bold=false){
  if(ctx.screenRatio){
    size=Math.round(Math.max(13,size)*ctx.pixelY)/ctx.pixelY;
    x=Math.round(x*ctx.pixelX)/ctx.pixelX;y=Math.round(y*ctx.pixelY)/ctx.pixelY;
  }else size=Math.max(11,size);
  if(ctx.screenRatio)ctx.textRendering="optimizeLegibility";
  ctx.font=(bold?"600 ":"")+size+'px "Segoe UI","Microsoft YaHei UI",sans-serif';
  if(ctx.dark&&color!=="#233c51")color=bold?"#e6e4de":"#989b96";
  ctx.fillStyle=color;ctx.textAlign=align;ctx.textBaseline="middle";ctx.fillText(value,x,y);
}
function path(ctx,points,X,Y){
  ctx.beginPath();
  points.forEach(([x,z],i)=>i?ctx.lineTo(X(x),Y(z)):ctx.moveTo(X(x),Y(z)));
}
function ticks(min,max,n){
  const step=(max-min)/n;
  const order=10**Math.floor(Math.log10(step));
  const delta=[1,2,2.5,5,10].find(f=>f*order>=step)*order;
  const out=[];
  if(!Number.isSafeInteger(Math.ceil(min/delta)))return [min];
  for(let i=Math.ceil(min/delta);i<=Math.floor(max/delta)&&out.length<=n+2;i++)out.push(i*delta);
  return out;
}
function nearest(xs,x){
  let low=0,high=xs.length-1;
  while(high-low>1){const i=(low+high)>>1;if(xs[i]<x)low=i;else high=i;}
  return Math.abs(x-xs[low])<=Math.abs(x-xs[high])?low:high;
}
const palette=["#173e78","#286ba8","#71b2d5","#cce6ef","#ffffff","#f9d6bc","#f49b70","#d24c37","#921d32"];
const nightPalette=["#80d2ff","#4599e1","#326ca4","#274563","#20242b","#603832","#ab503f","#ea7353","#ffbd84"];
function scaleGradient(ctx,top,bottom){
  const grad=ctx.createLinearGradient(0,bottom,0,top);
  const stops=typeof getPaletteStops==="function"?getPaletteStops(p?.palette||"diverging-rdbu",!!ctx.dark,p?.cbMode||"none"):(ctx.dark?nightPalette:palette);
  stops.forEach((c,i)=>grad.addColorStop(i/(stops.length-1),c));
  return grad;
}
function makeRaster(key,limit,dark){
  const canvas=document.createElement("canvas");
  canvas.width=grid.xs.length;canvas.height=grid.zs.length;
  const ctx=canvas.getContext("2d");
  ctx.dark=dark;ctx.fillStyle=scaleGradient(ctx,0,canvas.height);ctx.fillRect(0,0,1,canvas.height);
  const rgba=ctx.getImageData(0,0,1,canvas.height).data;
  const image=ctx.createImageData(canvas.width,canvas.height);
  for(let i=0;i<grid[key].length;i++){
    const k=4*Math.round(Math.max(0,Math.min(1,(1-grid[key][i]/limit)*.5))*(canvas.height-1));
    const offset=((canvas.height-1-Math.floor(i/canvas.width))*canvas.width+i%canvas.width)*4;
    image.data.set(rgba.subarray(k,k+4),offset);
  }
  ctx.putImageData(image,0,0);return canvas;
}
function arrow(ctx,x,y,x2,y2){
  line(ctx,x,y,x2,y2,"#9d452e",2);
  ctx.save();ctx.translate(x2,y2);ctx.rotate(Math.atan2(y2-y,x2-x));
  ctx.fillStyle="#9d452e";ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(-8,-4);ctx.lineTo(-8,4);ctx.fill();ctx.restore();
}
function geology(ctx,panel,exporting){
  const {X,Y,left,right,top,bottom}=panel;
  const guides=p.guide&&visible.guide;
  ctx.save();
  path(ctx,p.terrain,X,Y);
  ctx.lineTo(X(extent[1]),bottom);ctx.lineTo(X(extent[0]),bottom);ctx.closePath();
  ctx.fillStyle=ctx.dark?"#1c1f22":"#f1ede2";ctx.fill();
  path(ctx,p.terrain,X,Y);
  ctx.lineTo(X(extent[1]),bottom);ctx.lineTo(X(extent[0]),bottom);ctx.closePath();ctx.clip();
  drawRegistered(ctx,p.sectionPhoto,X,Y);
  if(guides) {
    for(const shift of [0,22])for(let layer=-100;layer<=120;layer+=20){
      ctx.beginPath();let open=false;
      for(const [a,b] of p.beds||[]) {
        const x=a-shift,z=b+shift+layer;
        if(shift?x+z>315:x+z<315) {
          if(open)ctx.lineTo(X(x),Y(z));else ctx.moveTo(X(x),Y(z));
          open=true;
        }else open=false;
      }
      ctx.strokeStyle=ctx.dark?"#796f61":"#b5a68f";ctx.lineWidth=.8;ctx.stroke();
    }
  }
  const prop=panel.property??propertyKeys()[0];
  p.bodies.forEach((body,i)=>{
    const pts=drag?.points&&i===selected?drag.points:body.points;
    path(ctx,pts,X,Y);ctx.closePath();
    ctx.fillStyle=body.active?(body[prop]>0?(ctx.dark?"#c85e4d":"#b43b2a"):body[prop]<0?(ctx.dark?"#4c87b5":"#285f87"):"#9a9c97"):"#d8d6cf";
    ctx.fill();
    if(visible.patterns&&body.pattern){
      rockPattern(ctx,body.pattern,left,right,top,bottom);
      path(ctx,pts,X,Y);ctx.closePath();
    }
    ctx.strokeStyle=(!exporting&&i===selected)?(ctx.dark?"#d9a14a":"#9c6a1a"):(ctx.dark?"#e6e4de":"#1d1f21");
    ctx.lineWidth=(!exporting&&i===selected)?2.1:1;
    ctx.stroke();
  });
  ctx.restore();
  path(ctx,p.terrain,X,Y);ctx.strokeStyle=ctx.dark?"#e6e4de":"#1d1f21";ctx.lineWidth=1.5;ctx.stroke();
  line(ctx,left,Y(0),right,Y(0),ctx.dark?"#5b6066":"#6b6b66",.8,[4,4]);
  if(guides){
    line(ctx,X(288),Y(27),X(391),Y(-76),"#623320",2);
    arrow(ctx,X(367),Y(-31),X(336),Y(0));arrow(ctx,X(308),Y(-13),X(339),Y(-44));
    for(const [from,to] of [[14,94],[587,507]]){
      arrow(ctx,X(from),Y(112),X(to),Y(112));
      caption(ctx,"挤压",X((from+to)/2),Y(112)-10,"#994127",11,"center");
    }
    for(const [name,x,z,y] of [["背斜",119,19,73],["向斜",204,-24,-57],["F1 逆断层",305,10,94],["背斜",400,39,85],["向斜",492,5,-44]]){
      line(ctx,X(x),Y(z),X(x),Y(y)+(z<y?8:-8),"#52647a",.9);
      caption(ctx,name,X(x),Y(y),"#24364e",11,"center");
    }
  }
  p.bodies.forEach((body,i)=>{
    const pts=drag?.points&&i===selected?drag.points:body.points;
    const x=(Math.min(...pts.map(a=>a[0]))+Math.max(...pts.map(a=>a[0])))/2;
    const cuts=[];
    pts.forEach(([a,b],j)=>{
      const [c,d]=pts[(j+1)%pts.length];
      if((a>x)!==(c>x))cuts.push(b+(x-a)*(d-b)/(c-a));
    });
    cuts.sort((a,b)=>a-b);
    if(cuts.length>=2){
      const z=(cuts[0]+cuts[1])/2;
      ctx.beginPath();ctx.arc(X(x),Y(z),8,0,2*Math.PI);ctx.fillStyle="white";ctx.fill();
      caption(ctx,i+1,X(x),Y(z),"#233c51",11,"center",true);
    }
  });
  if(visible.guide)for(const [,x,z] of p.euler||[]){
    ctx.fillStyle="#7e3296";ctx.fillRect(X(x)-2,Y(z)-2,4,4);
  }
  if(visible.guide)for(const mark of p.annotations||[]){
    path(ctx,mark.points,X,Y);ctx.strokeStyle="#854526";ctx.lineWidth=1.4;ctx.stroke();
    caption(ctx,mark.name,X(mark.points[0][0]),Y(mark.points[0][1])-9,"#623320",12,"center",true);
  }
  if(!exporting&&tool==="select"&&p.bodies[selected])drawHandles(ctx,panel);
  if(!exporting&&tool==="edit"&&p.bodies[selected]){
    const pts=drag?.points||p.bodies[selected].points;
    for(const [x,z] of pts){
      ctx.beginPath();ctx.arc(X(x),Y(z),3.4,0,2*Math.PI);ctx.fillStyle="white";ctx.fill();ctx.lineWidth=1.6;ctx.strokeStyle=ctx.dark?"#6da9b8":"#1b4d5c";ctx.stroke();
    }
  }
  if(!exporting&&draft.length){
    path(ctx,draft,X,Y);ctx.strokeStyle=ctx.dark?"#6da9b8":"#1b4d5c";ctx.lineWidth=2;ctx.stroke();
    for(const [x,z] of draft){ctx.fillStyle=ctx.dark?"#6da9b8":"#1b4d5c";ctx.fillRect(X(x)-3,Y(z)-3,6,6);}
  }
}
const stretchLabels={auto:"对称极值",surface:"地表极值",p99:"99% 分位",manual:"手动锁定"};
function gridStretch(){
  return Object.hasOwn(stretchLabels,p.stretch)?p.stretch:
    (customLimits.grav||customLimits.mag?"manual":"surface");
}
function gridLimit(key,full){
  const stretch=gridStretch();
  if(stretch==="manual")return customLimits[key]||full;
  if(stretch==="surface")return Math.max(...limits(profile[key]).map(Math.abs))||full;
  if(stretch==="p99"){
    grid.quantiles??={};
    if(!grid.quantiles[key]){
      const sorted=Float64Array.from(grid[key],Math.abs).sort();
      grid.quantiles[key]=sorted[Math.ceil(.99*sorted.length)-1]||full;
    }
    return grid.quantiles[key];
  }
  return full;
}
function profileLegend(ctx,entries,start,w,titleEnd){
  const size=ctx.screenRatio?13:14, sample=36, gap=16;
  ctx.save();
  ctx.font=size+'px "Segoe UI","Microsoft YaHei UI",sans-serif';
  const rows=[];
  for(const entry of entries){
    const width=sample+7+Math.ceil(ctx.measureText(entry.label).width);
    let row=rows.at(-1);
    if(!row||row.width+gap+width>w-40){
      row={width:0,items:[]};rows.push(row);
    }
    row.items.push({...entry,x:row.width+(row.width?gap:0)});
    row.width+=width+(row.width?gap:0);
  }
  const width=Math.max(...rows.map(r=>r.width))+20;
  const beside=rows.length===1&&w-width-30>titleEnd;
  const left=beside?w-width-16:(w-width)/2,top=start+(beside?1:28);
  const height=rows.length*20+6;
  ctx.fillStyle=ctx.dark?"#1e2023":"#fff";
  ctx.fillRect(left,top,width,height);
  ctx.strokeStyle=ctx.dark?"#45494f":"#d2d2cd";ctx.lineWidth=.8;
  ctx.strokeRect(left,top,width,height);
  ctx.textAlign="left";ctx.textBaseline="middle";
  rows.forEach((row,i)=>{
    const y=top+13+20*i;
    for(const item of row.items){
      const x=left+(width-row.width)/2+item.x;
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+sample,y);
      strokeProfile(ctx,item);
      ctx.fillStyle=ctx.dark?"#e6e4de":"#1d1f21";
      ctx.fillText(item.label,x+sample+7,y);
    }
  });
  ctx.restore();
  return top+height+6;
}
function strokeProfile(ctx,style){
  ctx.strokeStyle=style.color;ctx.lineWidth=style.width;
  ctx.setLineDash(style.dash);ctx.stroke();ctx.setLineDash([]);
}
function continuationLabel(curve,en){
  if(typeof curve.step?.displayName==="string"&&curve.step.displayName)return curve.step.displayName.slice(0,32);
  if(!curve.step)return en?"Original field":"原始场";
  const names=en?{up:"Upward",down:"Downward",levelLine:"Level"}:{up:"上延",down:"下延",levelLine:"归算至"};
  const parts=[];
  for(let c=curve;c.step;c=c.parent){
    const s=c.step;
    if(!Object.hasOwn(names,s.op)){
      if(!parts.length)parts.push(en?"Processed input":operations[s.op][0]);
      break;
    }
    parts.unshift(names[s.op]+" "+s.value+" m");
    if(parts.length===2)break;
  }
  return parts.join(" → ");
}
function profileCurves(key,data,automatic=false){
  if(!data)return {main:null,others:[]};
  const saved=automatic?null:GWWorkspaceView.curves(key,data);
  return saved||{main:data,others:profileOverlays(data)};
}
function profileOverlays(layer){
    const unit=layer.unit;
    const overlays=[];
    if(["up","down"].includes(layer.step?.op)){
      overlays.push(layer.original);
      // Keep the latest independent up/down pair visible beside a chained result.
      for(const op of ["up","down"]){
        const direct=layer.curves.findLast(c=>c.step.op===op&&!c.parent.step&&c.unit===unit);
        if(direct&&direct.index!==layer.index)overlays.push(direct);
      }
      if(layer.parent.step&&!overlays.includes(layer.parent))overlays.push(layer.parent);
      const other=layer.curves.findLast(c=>c.step.op===(layer.step.op==="up"?"down":"up")&&c.unit===unit);
      if(other&&!overlays.some(c=>c.step?.op===other.step.op))overlays.push(other);
    }else if(layer.previous)overlays.push(layer.parent);
    return overlays.filter(c=>c.unit===unit);
}
function plotChannels(requested,options){
  if(options?.modelOnly)return [];
  if(requested==="res")return (options?.channel?[options.channel]:keys()).filter(k=>profile.delta[k]);
  return options?.channel?[options.channel]:keys();
}
function draw(canvas=$("chart"),requested=view,options={}){
  if(canvas!==$("chart")&&requested==="grid")requireGrid();
  if(!profile||canvas===$("chart")&&(!plot.clientWidth||!plot.clientHeight))return;
  const exporting=canvas!==$("chart");
  const contribution=!options.isolated&&visible.single&&p.bodies[selected]?.active?
    solveModel({...p,bodies:[p.bodies[selected]],offset:[0,0]},profile.x,profile.z):null;
  const gridView=requested==="grid",residual=requested==="res";
  const linePlot=requested==="profile"&&(options.lines??linesOnly);
  const kinds=plotChannels(requested,options);
  if(options.model??visible.model)kinds.push("model");
  const w=exporting?(options.width||1320):plot.clientWidth;
  const h=exporting?kinds.length*(options.rowHeight||315)+(options.trim?10:65):plot.clientHeight;
  const dpr=exporting?(p.dpi||300)/120:window.devicePixelRatio;
  const ctx=canvas.vector||surface(canvas,w,h,dpr);
  ctx.fillStyle=ctx.dark?"#121416":"#ffffff";ctx.fillRect(0,0,w,h);
  const [xmin,xmax]=exporting?(options.distanceRange||extent):domain;
  const narrow=w<770,compact=h/kinds.length<210;
  const left=narrow?56:69,right=w-(linePlot?36:narrow?70:87);
  const X=x=>left+(right-left)*(x-xmin)/(xmax-xmin);
  const xTicks=ticks(xmin,xmax,Math.max(4,Math.floor((right-left)/85)));
  const list=[];
  let start=5;
  const available=h-(exporting?(options.trim?40:85):35);

  const rowWeights=kinds.map(k=>panelWeights[k]*(k==="model"?1.28:1));
  const weightSum=rowWeights.reduce((a,b)=>a+b,0);
  for(const [idx,key] of kinds.entries()){
    const model=key==="model";
    const rowHeight=available*rowWeights[idx]/weightSum;
    let top=start+(compact?27:35);
    const bottom=start+rowHeight-10;
    const source=!model&&requested==="profile"&&(options.processed??displayLayer)&&processed[key];
    const {main:layer,others:overlays}=options.curveSet??(source&&options.original?{main:source.original,others:[]}:profileCurves(key,source,options.finalResult));
    const unit=layer?layer.unit:units[key];
    const continuing=layer&&["up","down"].includes(layer.step?.op);
    const showLegend=continuing||overlays.length>0||layer?.step;
    const curveInk=op=>op==="up"?(ctx.dark?"#75b9ef":"#205b86"):op==="down"?(ctx.dark?"#ff8975":"#b43b2a"):(ctx.dark?"#ccccca":"#44443f");
    const data=model?null:layer?layer.rows.map(r=>r[1]):gridView?grid?.[key]:residual?profile.delta[key].rows.map(r=>r[1]):profile[key];
    let min=0,max=1;
    if(data)[min,max]=limits(data);
    let limit=Math.max(Math.abs(min),Math.abs(max));
    if(!model&&!gridView&&!residual) {
      if(!options.isolated&&ref&&!layer)limit=Math.max(limit,...limits(ref[key]).map(Math.abs));
      if(contribution&&!layer)limit=Math.max(limit,...limits(contribution[key]).map(Math.abs));
      for(const c of overlays)limit=Math.max(limit,...limits(c.rows.map(r=>r[1])).map(Math.abs));
      if(!options.isolated&&!layer&&visible.observed&&processed[key]?.compatible)for(const row of processed[key].rows)limit=Math.max(limit,Math.abs(row[1]));
    }
    if(!limit)limit=1;
    if(options.sharedLimit>0&&!gridView&&!model)limit=options.sharedLimit;
    const autoLimit=limit;
    if(!model&&gridView&&grid)limit=gridLimit(key,limit);
    else if(!model&&!layer&&customLimits[key]>0)limit=customLimits[key];
    let zlo=-autoLimit*1.08,zhi=autoLimit*1.08;
    if(model){
      const zs=p.terrain.map(a=>a[1]).concat(p.bodies.flatMap(b=>b.points.map(a=>a[1])));
      const a=Math.min(...zs), b=Math.max(...zs), pad=Math.max((b-a)*.12,5);
      zlo=p.guide?Math.min(-76,a-pad):a-pad;
      zhi=p.guide?Math.max(145,b+pad):b+pad;
    } else if(gridView){
      zlo=grid?.zs[0]??-100;zhi=grid?.zs.at(-1)??135;
    }
    if(lockRatio&&(model||gridView)){
      const middle=(zlo+zhi)/2,span=(xmax-xmin)*(bottom-top)/(right-left);
      zlo=middle-span/2;zhi=middle+span/2;
    }
    if(!exporting&&zScale[key]){
      if(!lockRatio||(!model&&!gridView))[zlo,zhi]=zScale[key];
      else{const shift=(zScale[key][0]+zScale[key][1]-zlo-zhi)/2;zlo+=shift;zhi+=shift;}
    }
    const titleRaw=model?"构造剖面":layer?seriesNames[key]+(layer.step?"处理结果":"原始场"):(key==="grav"?"垂向重力":"总场磁力")+(residual?"残差":"异常");
    const detailRaw=model||gridView?"高程 / m":symbols[key]+" / "+unit;
    const trDraw=s=>!exporting&&typeof gwTr==="function"?gwTr(s):s;
    const title=trDraw(titleRaw),detail=trDraw(detailRaw);
    caption(ctx,title,15,start+14,"#1d1f21",compact?13:14,"left",true);
    const titleW=ctx.measureText?ctx.measureText(title).width:title.length*14;
    caption(ctx,detail,15+titleW+12,start+14,"#7a7c78",12);
    const pen=(curve,base)=>{
      if(model||requested!=="profile")return base;
      const id=key+"_"+(curve?.step?curve.index:curve?"raw":"forward");
      const name=curve?(curve.step?.displayName|| (continuing?continuationLabel(curve,enPlot):curve.step?operations[curve.step.op][0]:"原始场")):"正演曲线";
      const style={...base,...options.pens?.[id]};
      options.collect?.(id,seriesNames[key]+" / "+name,style);
      return style;
    };
    const enPlot=!exporting&&document.documentElement.lang==="en";
    const activeStyle=pen(layer,{color:continuing?curveInk(layer.step.op):key==="grav"?(ctx.dark?"#df6b58":"#b43b2a"):(ctx.dark?"#6ba7d6":"#205b86"),width:1.75,dash:[]});
    const overlayStyles=overlays.map((c,i)=>pen(c,{color:curveInk(c.step?.op),width:1.5,dash:[[4,3],[9,3],[3,3],[9,3,2,3]][i]||[6,2]}));
    if(showLegend&&options.legend!==false){
      const en=!exporting&&document.documentElement.lang==="en";
      const curves=[...overlays,layer];
      const labels=curves.map(c=>continuationLabel(c,en));
      const entries=curves.map((c,i)=>({
        ...(overlayStyles[i]||activeStyle),label:labels.indexOf(labels[i])===labels.lastIndexOf(labels[i])?labels[i]:labels[i]+" #"+(c.index+1)
      }));
      top=Math.max(top,profileLegend(ctx,entries,start,w,27+titleW+ctx.measureText(detail).width));
    }
    const Y=z=>bottom-(z-zlo)/(zhi-zlo)*(bottom-top);
    const panel={key,left,right,top,bottom,X,Y,zlo,zhi,xmin,xmax,property:options.modelProperty};
    list.push(panel);
    options.onPanel?.(panel);
    let stats=model?(p.guide&&visible.guide?"F1 倾角 45°　":"")+trDraw("按"+props[panel.property??propertyKeys()[0]]+"着色"):
      (data?fmt(min,4)+"  ~  "+fmt(max,4)+" "+unit:"");
    if(!model&&gridView&&grid)stats=stretchLabels[gridStretch()]+"   "+stats;
    if(!model&&profile.delta[key]&&!gridView)stats="RMSE  "+profile.delta[key].rmse.toPrecision(4)+" "+unit+"    "+stats;
    if(!model&&!gridView&&!residual&&ref)stats="┄ 基准    "+stats;
    if(!options.isolated&&!model&&!gridView&&!residual&&p.obs[key]&&visible.observed)stats=(document.documentElement.lang==="en"&&!exporting?"○ Observed    ":"○ 参考    ")+stats;
    if(layer)stats=layer.previous?"处理结果":"原始观测层";
    if(!model&&!gridView&&!residual&&contribution&&!layer)stats="选中体 "+(selected+1)+"　"+stats;
    if(!model&&narrow&&!layer)stats=profile.delta[key]&&!gridView?"RMSE "+profile.delta[key].rmse.toPrecision(4):fmt(min,3)+" ~ "+fmt(max,3)+" "+unit;
    if(!showLegend&&w>435)caption(ctx,stats,w-16,start+14,"#50677c",narrow?11:12,"right");
    const yTicks=ticks(zlo,zhi,compact?4:5);
    ctx.save();ctx.beginPath();ctx.rect(left,top,right-left,bottom-top);ctx.clip();
    if(model)geology(ctx,panel,exporting);
    else if(gridView&&grid){
      grid.rasters??={};
      const dx=grid.xs[1]-grid.xs[0],dz=grid.zs[1]-grid.zs[0];
      const region=[(xmin-grid.xs[0])/dx,(zlo-grid.zs[0])/dz,(xmax-grid.xs[0])/dx,(zhi-grid.zs[0])/dz];
      const width=Math.round((right-left)*dpr),height=Math.round((bottom-top)*dpr);
      // 共享 WebGL 画布会在绘制下一个场时覆盖，必须在这里立即合成。
      const image=gpuRaster(key,limit,ctx.dark,region,width,height,visible.contours&&!canvas.vector);
      if(image)ctx.drawImage(image,left,top,right-left,bottom-top);
      else{
        const signature=[limit,!!ctx.dark,p?.palette||"diverging-rdbu",p?.cbMode||"none"].join("/");
        if(grid.rasters[key]?.signature!==signature)grid.rasters[key]={signature,fallback:makeRaster(key,limit,ctx.dark)};
        const {fallback}=grid.rasters[key];
        ctx.drawImage(fallback,X(extent[0]-dx/2),Y(grid.zs.at(-1)+dz/2),
          X(extent[1]+dx/2)-X(extent[0]-dx/2),Y(grid.zs[0]-dz/2)-Y(grid.zs.at(-1)+dz/2));
      }
      if(visible.contours&&(canvas.vector||!image))contours(ctx,grid,key,limit,X,Y,!!canvas.vector);
      path(ctx,p.terrain,X,Y);ctx.strokeStyle=ctx.dark?"#fff":"#142e46";ctx.lineWidth=1.5;ctx.stroke();
      line(ctx,left,Y(0),right,Y(0),"#4b6377",.8,[4,3]);
      if(visible.geometry)for(const b of p.bodies)if(b.active){path(ctx,b.points,X,Y);ctx.closePath();ctx.lineWidth=1;ctx.setLineDash([5,3]);ctx.strokeStyle=ctx.dark?"#e1ecff":"#263957";ctx.stroke();ctx.setLineDash([]);}
    } else if(!gridView){
      for(const x of xTicks)line(ctx,X(x),top,X(x),bottom,"#eeede7");
      line(ctx,left,Y(0),right,Y(0),"#c9c4b8",1);
      const rows=layer?layer.rows:residual?profile.delta[key].rows:profile.x.map((x,i)=>[x,data[i]]);
      if(!linePlot){
        path(ctx,rows,X,Y);
        ctx.lineTo(X(rows.at(-1)[0]),Y(0));ctx.lineTo(X(rows[0][0]),Y(0));ctx.closePath();
        ctx.fillStyle=scaleGradient(ctx,Y(limit),Y(-limit));ctx.fill();
      }
      path(ctx,rows,X,Y);strokeProfile(ctx,activeStyle);
      overlays.forEach((c,i)=>{
        path(ctx,c.rows,X,Y);strokeProfile(ctx,overlayStyles[i]);
      });
      if(!residual&&contribution&&!layer){
        path(ctx,profile.x.map((x,i)=>[x,contribution[key][i]]),X,Y);
        ctx.setLineDash([4,3]);ctx.strokeStyle=ctx.dark?"#64a882":"#2e6a4c";ctx.stroke();ctx.setLineDash([]);
      }
      if(!options.isolated&&!residual&&ref&&!layer){
        path(ctx,ref.x.map((x,i)=>[x,ref[key][i]]),X,Y);
        ctx.setLineDash([6,4]);ctx.strokeStyle=ctx.dark?"#989b96":"#5e605c";ctx.lineWidth=1.35;ctx.stroke();ctx.setLineDash([]);
      }

    }
    ctx.restore();
    if(!model&&!linePlot){
      ctx.fillStyle=scaleGradient(ctx,top,bottom);ctx.fillRect(right+12,top,7,bottom-top);
      for(const v of [-1,0,1])caption(ctx,Number((v*limit).toPrecision(3)),right+24,(bottom+top-v*(bottom-top))/2,"#7a7c78",10);
    }
    const edgeColor=ctx.dark?"#45494f":"#c9c4b8";
    line(ctx,left,top,right,top,edgeColor);line(ctx,left,bottom,right,bottom,edgeColor);
    line(ctx,left,top,left,bottom,edgeColor);line(ctx,right,top,right,bottom,edgeColor);
    if(!options.isolated&&!model&&!gridView&&(residual||(!layer&&visible.observed&&processed[key]?.compatible))){
      const samples=residual?profile.delta[key].rows:processed[key].rows;
      ctx.fillStyle=ctx.dark?"#121416":"white";ctx.strokeStyle=key==="grav"?(ctx.dark?"#df6b58":"#b43b2a"):(ctx.dark?"#6ba7d6":"#205b86");ctx.lineWidth=1.2;
      for(const [x,y] of samples){
        if(x<xmin||x>xmax||y<zlo||y>zhi)continue;
        ctx.beginPath();ctx.arc(X(x),Y(y),samples.length>400?1.2:2.5,0,Math.PI*2);ctx.fill();ctx.stroke();
      }
    }
    for(const y of yTicks)caption(ctx,Number(y.toPrecision(5)),left-9,Y(y),"#4f6378",11,"right");
    if(idx===kinds.length-1){
      for(const x of xTicks)caption(ctx,fmt(x,4),X(x),bottom+14,"#465a6d",11,"center");
      caption(ctx,trDraw("测线距离 / m"),(left+right)/2,bottom+32,"#344a60",12,"center");
    }
    start+=rowHeight;
  }
  if(exporting){
    if(options.trim)return;
    const [I,D,F,A]=p.field;
    caption(ctx,p.name,16,h-36,"#1b354b",16,"left",true);
    if(mode!=="g")caption(ctx,"I = "+fmt(I)+"°    D = "+fmt(D)+"°    F = "+fmt(F)+" nT    测线方位 "+A+"°",w-20,h-36,"#374d64",16,"right");
    caption(ctx,(typeof OPS_VERSION!=="undefined"?"GravWeave beta v0.3.1 ("+OPS_VERSION+")":"GravWeave beta v0.3.1")+"　高程向上为正　Δg 向下为正",16,h-14,"#53667d",16);
  } else {
    panels=list;
    placeSashes();
    surface(overlay,w,h,dpr);
    $("zoom").textContent=Math.round((extent[1]-extent[0])/(xmax-xmin)*100)+"%";
    track(cursorX);
  }
}
// Use the same primary curve as the plot. Never extrapolate beyond its stations.
function profileReading(key,at){
  const layer=view==="profile"&&displayLayer?profileCurves(key,processed[key]).main:null;
  const rows=layer?.rows??(view==="res"?profile.delta[key]?.rows:null);
  const unit=layer?.unit??units[key];
  const label=symbols[key]+(layer?.step?" #"+(layer.index+1):"");
  if(at==null){
    const values=rows?rows.map(r=>r[1]):profile[key];
    return {label,unit,range:limits(values)};
  }
  if(!rows)return {label,unit,value:profile[key][profile.indices.get(at)]};
  if(!rows.length||at<rows[0][0]||at>rows.at(-1)[0])return {label,unit};
  let lo=0,hi=rows.length-1;
  while(lo<hi){
    const mid=(lo+hi)>>1;
    if(rows[mid][0]<at)lo=mid+1;else hi=mid;
  }
  const exact=rows[lo][0]===at;
  const mix=exact?1:(at-rows[lo-1][0])/(rows[lo][0]-rows[lo-1][0]);
  const sample=(a,b)=>exact?b:a+(b-a)*mix;
  const h=layer?.knownSurface?layer.heights:null;
  return {label,unit,value:sample(rows[lo-1]?.[1],rows[lo][1]),interpolated:!exact,
    z:h?sample(h[lo-1],h[lo]):undefined};
}
let lastReading="";
async function copyReading(){
  if(!lastReading)return toast("请先在剖面上读数");
  try{await navigator.clipboard.writeText(lastReading);toast("已复制测点读数")}
  catch{toast("剪贴板不可用，请检查访问权限")}
}
function track(x){
  if(!p||!profile)return;
  cursorX=x;
  syncViews(x);
  const ctx=overlay.getContext("2d");
  ctx.clearRect(0,0,overlay.width,overlay.height);
  const i=x==null?null:nearest(profile.x,x);
  const sig=typeof gwLoadSettings==="function"?gwLoadSettings().sigDigits:5;
  const en=document.documentElement.lang==="en",parts=[];
  const at=i===null?null:profile.x[i];
  const readings=new Map(plotChannels(view).map(k=>[k,profileReading(k,at)]));
  if(i!==null){
    if(visible.crosshair!==false)for(const panel of panels){
      const px=panel.X(at);
      if(px<panel.left||px>panel.right)continue;
      const isDark=document.body.classList.contains("night");
      line(ctx,px,panel.top,px,panel.bottom,isDark?"#7b8086":"#5e605c",1,[3,3]);
      const r=readings.get(panel.key);
      if(view==="grid"||!Number.isFinite(r?.value))continue;
      const py=panel.Y(r.value);
      if(py<panel.top||py>panel.bottom)continue;
      ctx.beginPath();ctx.arc(px,py,3.7,0,Math.PI*2);
      ctx.fillStyle=panel.key==="grav"?(isDark?"#df6b58":"#b43b2a"):(isDark?"#6ba7d6":"#205b86");
      ctx.fill();ctx.strokeStyle=isDark?"#121416":"white";ctx.lineWidth=1.5;ctx.stroke();
    }
    parts.push("x  <b>"+fmt(at)+" m</b>");
    if(!displayLayer||view!=="profile")parts.push((en?"Profile z":"测线高程")+"  <b>"+fmt(profile.z[i])+" m</b>");
    for(const r of readings.values()){
      const value=Number.isFinite(r.value)?fmt(r.value,sig)+" "+r.unit:(en?"No data":"无数据");
      const height=Number.isFinite(r.z)?"　z "+fmt(r.z,2)+" m":"";
      parts.push(r.label+"  <b>"+value+"</b>"+height+(r.interpolated?(en?" (interpolated)":"（插值）"):""));
    }
  }else{
    parts.push(tool==="edit"?"拖动顶点　双击边插点　右键删点":tool==="new"?"单击添加顶点　Enter 完成":tool==="pan"?"拖动平移　滚轮缩放":gwTr("移动鼠标联动读数"));
    if(tool==="read")for(const r of readings.values()){
      const digits=Math.max(3,sig-1);
      parts.push(r.label+"  <b>"+fmt(r.range[0],digits)+" ~ "+fmt(r.range[1],digits)+" "+r.unit+"</b>");
    }
  }
  $("readout").innerHTML=parts.map(v=>"<span>"+v+"</span>").join("");
  if(at!=null)lastReading=Array.from($("readout").children,n=>n.textContent.trim()).join("\t");
  else if(!p)lastReading="";
}


function locate(e,which){
  const bounds=overlay.getBoundingClientRect();
  const u=e.clientX-bounds.left,v=e.clientY-bounds.top;
  const panel=which||panels.find(a=>v>=a.top&&v<=a.bottom&&u>=a.left&&u<=a.right);
  if(!panel)return null;
  const {left,right,top,bottom,zlo,zhi,xmin,xmax}=panel;
  return {panel,u,v,x:xmin+(u-left)*(xmax-xmin)/(right-left),z:zhi-(v-top)*(zhi-zlo)/(bottom-top)};
}
function closestVertex(loc){
  const {panel,u,v}=loc;
  let best=10,index=-1;
  p.bodies[selected]?.points.forEach(([x,z],i)=>{
    const distance=Math.hypot(panel.X(x)-u,panel.Y(z)-v);
    if(distance<best){index=i;best=distance;}
  });
  return index;
}
overlay.onpointerdown=e=>{
  if(e.button!==0)return;
  const loc=locate(e);
  if(!loc)return;
  const {panel,x,z}=loc;
  if(tool==="pan")drag={panel,origin:domain.slice(),start:x};
  else if(panel.key==="model"){
    if(tool==="new"){
      draft.push([x,z]);refresh();return;
    }
    const vertex=tool==="edit"?closestVertex(loc):-1;
    if(vertex>=0)drag={panel,vertex,points:clone(p.bodies[selected].points)};
    else {
      const index=p.bodies.findIndex(b=>inside([x,z],b.points));
      if(index>=0){selectBody(index);$("units").children[index+1].scrollIntoView({block:"nearest"});}
    }
  }
  if(drag)overlay.setPointerCapture(e.pointerId);
};
overlay.onpointermove=e=>{
  const loc=locate(e,drag?.panel);
  if(!loc){track(null);return;}
  if(drag){
    if(drag.points)drag.points[drag.vertex]=[loc.x,loc.z];
    else {
      const width=drag.origin[1]-drag.origin[0];
      const left=Math.max(extent[0],Math.min(extent[1]-width,drag.origin[0]+drag.start-loc.x));
      domain=[left,left+width];
    }
    draw();
  }
  track(loc.x);
};
overlay.oncontextmenu=e=>{
  e.preventDefault();
  const loc=locate(e);
  if(tool!=="edit"||loc?.panel.key!=="model"||p.bodies[selected]?.lockGeom)return;
  const i=closestVertex(loc);
  if(i>=0)try{change(q=>q.bodies[selected].points.splice(i,1),"已移除顶点");}catch(e){toast(e.message);}
};
overlay.ondblclick=e=>{
  const loc=locate(e);
  if(tool!=="edit"||loc?.panel.key!=="model"||!p.bodies.length||p.bodies[selected].lockGeom)return;
  const pts=p.bodies[selected].points;
  let best=10,index=-1;
  const {X,Y}=loc.panel;
  pts.forEach(([x,z],i)=>{
    const [bx,bz]=pts[(i+1)%pts.length];
    const dx=X(bx)-X(x),dy=Y(bz)-Y(z);
    const t=Math.max(0,Math.min(1,((loc.u-X(x))*dx+(loc.v-Y(z))*dy)/(dx*dx+dy*dy)));
    const distance=Math.hypot(X(x)+t*dx-loc.u,Y(z)+t*dy-loc.v);
    if(distance<best){index=i;best=distance;}
  });
  if(index>=0)try{change(q=>q.bodies[selected].points.splice(index+1,0,[loc.x,loc.z]),"已插入顶点");}catch(err){toast(err.message);}
};
overlay.onwheel=e=>{
  e.preventDefault();
  if(!drag)zoom(e.deltaY>0?1.18:1/1.18,locate(e)?.x);
};
new ResizeObserver(()=>draw()).observe(plot);
// A WebView can move between monitors without changing its CSS width.
let lastRatio=0,resolutionQuery;
function watchResolution(){
  const ratio=devicePixelRatio;
  if(lastRatio===ratio)return;
  lastRatio=ratio;
  resolutionQuery?.removeEventListener("change",watchResolution);
  // Fractional Windows scale ratios are not necessarily representable exactly.
  resolutionQuery=matchMedia("(min-resolution: "+(ratio-.001)+"dppx) and (max-resolution: "+(ratio+.001)+"dppx)");
  resolutionQuery.addEventListener("change",watchResolution);
  requestAnimationFrame(()=>{
    if(!p)return;
    $("metadata").textContent=$("metadata").textContent.replace(/\d+% DPI$/,Math.round(devicePixelRatio*100)+"% DPI");
    draw();redrawAux();
    document.querySelectorAll(".diagnosticPlot canvas").forEach(c=>c.repaint?.());
  });
}
window.addEventListener("resize",watchResolution);
document.addEventListener("visibilitychange",watchResolution);
// Some WebView hosts do not emit resize or resolution events on a DPI-only change.
setInterval(()=>{if(!document.hidden&&lastRatio!==devicePixelRatio)watchResolution();},250);
new ResizeObserver(watchResolution).observe(document.documentElement,{box:"device-pixel-content-box"});
watchResolution();

async function surveyText(name,bytes){
  const size=bytes.length,text=new TextDecoder().decode(bytes);
  // Copy before the WebView shared buffer is released.
  const hash=await crypto.subtle.digest("SHA-256",bytes.slice());
  return {name,text,sha256:Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join(""),size};
}
// Split logical records before inferring a header. Quoted newlines and comments
// inside a field belong to that field, not to the next survey station.
function surveyRecords(text){
  const lines=text.replace(/^\uFEFF/,"").split(/\r\n?|\n/);
  const first=lines.find(s=>s.trim()&&!s.trimStart().startsWith("#"));
  check(first,"文件为空");
  let quoted=false,sep=null;
  for(const ch of first){
    if(ch==='"')quoted=!quoted;
    if(!quoted&&",，\t".includes(ch)){sep=ch;break}
  }
  if(quoted&&!sep){
    for(let i=lines.indexOf(first)+1;i<lines.length&&quoted;i++){
      for(const ch of lines[i]){
        if(ch==='"')quoted=!quoted;
        if(!quoted&&",，\t".includes(ch)){sep=ch;break}
      }
    }
  }
  if(!sep&&!first.trimStart().startsWith('"')){
    return lines.filter(s=>s.trim()&&!s.trimStart().startsWith("#")).map(s=>s.trim().split(/\s+/));
  }
  const records=[];
  let row=[],field="",closed=false;
  quoted=false;
  function finish(){
    check(row.length<32,"每行最多 32 列");
    row.push(field.trim());field="";closed=false;
  }
  for(const [i,line] of lines.entries()){
    if(!quoted&&(!line.trim()||line.trimStart().startsWith("#")))continue;
    for(let j=0;j<line.length;j++){
      const ch=line[j];
      if(quoted){
        if(ch!=='"')field+=ch;
        else if(line[j+1]==='"'){field+='"';j++}
        else{quoted=false;closed=true}
      }else if(sep==="\t"?ch==="\t":ch===","||ch==="，"){
        finish();
      }else if(ch==='"'){
        check(!closed&&!field.trim(),"第 "+(i+1)+" 行引号位置错误");
        field="";quoted=true;
      }else{
        check(!closed||!ch.trim(),"第 "+(i+1)+" 行引号后应为分隔符");
        field+=ch;
      }
    }
    if(quoted){field+="\n";continue}
    finish();records.push(row);row=[];
    check(records.length<=20001,"最多导入 20000 行数据");
  }
  check(!quoted,"文件中存在未闭合的引号");
  return records;
}
function surveyLengthUnit(title){
  if(/(?:^|[_\s(（\[])km(?:$|[\s)）\]])|千米|公里/i.test(title))return "km";
  if(/(?:^|[_\s(（\[])ft(?:$|[\s)）\]])|英尺/i.test(title))return "ft";
  if(/(?:^|[_\s(（\[])m(?:$|[\s)）\]])|米/i.test(title))return "m";
  return "";
}
function parseTable(file,kind){
  const lines=surveyRecords(file.text);
  const header=lines[0],empty=v=>/^(?:na|nan|null|\*)?$/i.test(v);
  const hasHeader=header.every(x=>empty(x)||!Number.isFinite(Number(x.replace("−","-"))))&&header.some(x=>!empty(x));
  if(hasHeader)lines.shift();
  check(header.length>=2&&header.length<=32&&lines.length&&lines.length<=20000,"需要 2 至 32 列、1 至 20000 行");
  const rows=lines.map((line,i)=>{
    const parts=line;
    check(parts.length===header.length,"数据行 "+(i+1)+" 列数与首行不一致");
    return parts.map(v=>empty(v)?null:v);
  });
  const adding=kind==="line",terrain=adding||kind==="terrain";
  const find=(re,fallback)=>{const i=hasHeader?header.findIndex(h=>re.test(h)):-1;return i<0?fallback:i};
  const xi=find(/^(x|里程|距离|测线距离|distance)(?:$|[_ (])/i,0);
  const zi=find(/高程|elevation|深度|^[dz](?:$|[_ (])/i,terrain||(!hasHeader&&header.length>=3)?1:-1);
  const value=terrain?zi:find(kind==="grav"?/重力|mgal|ugal|μgal|gravity|^dg/i:/磁力|磁异常|^dt|magnetic|nt\b/i,header.length===4&&kind==="grav"?2:header.length-1);
  const choices=header.map((h,i)=>'<option value="'+i+'">第 '+(i+1)+' 列 '+(hasHeader?textEscape(h.slice(0,60)):"")+'</option>').join("");
  const column=(id,title,optional=false)=>'<label>'+title+'<select id="'+id+'">'+(optional?'<option value="">不导入</option>':'')+choices+'</select></label>';
  const unit=k=>'<label>输入单位 · '+seriesNames[k]+'<select id="unit_'+k+'">'+(k==="grav"?'<option>mGal</option><option>μGal</option><option>m/s²</option>':'<option>nT</option><option>μT</option><option>T</option>')+'</select></label>';
  const channels=terrain?["grav","mag"]:[kind];
  const duplicate=file.sha256&&p&&[p,...p.lines].some(l=>[l.terrainSource,...Object.values(l.obs||{}).map(o=>o?.source)].some(a=>a?.sha256===file.sha256));
  const replace=!terrain&&p.obs[kind];
  const warn=duplicate||replace;
  const field=terrain?"地形高程":seriesNames[kind];
  const preview=rows.slice(0,5).map(r=>r.map(v=>v?.slice(0,30)??"缺失").join("    ")).join("\n");
  dialog(adding?"新增测线":"导入"+field,'<p>'+textEscape(file.name)+'　'+rows.length+' 行　'+header.length+' 列</p><pre class="sourcePreview">'+textEscape(preview)+'</pre><div class="sourceMapping">'+
    column("mapX","测线距离")+column("col",field)+
    (terrain?channels.map(k=>column("map_"+k,seriesNames[k],true)).join(""):'<label>观测高程<select id="obsZ"><option value="">沿用工程地形与测高</option>'+choices+'</select></label>')+
    '<label>距离单位<select id="mapLength"><option>m</option><option>km</option><option>ft</option></select></label>'+
    '<label>高程单位<select id="mapElevation"><option value="">同距离单位</option><option>m</option><option>km</option><option>ft</option></select></label>'+
    '<label>自定义缺失标记（可填多个）<input id="mapSentinel" maxlength="160" placeholder="例如 -9999, -999.25, ND"></label>'+
    '<label>垂向约定<select id="coord"><option value="down">向下为正 d</option><option value="up">向上为正 z</option></select></label>'+
    channels.map(unit).join("")+
    '<label>缺失值处理<select id="missing"><option value="refuse">停止导入</option><option value="interpolate">内部线性插值（不补观测高程）</option><option value="skip">跳过缺失行</option></select></label>'+
    '<label>水平坐标系<input id="mapCRS" maxlength="100" placeholder="未声明"></label><label>垂向基准<input id="mapDatum" maxlength="100" placeholder="未声明"></label><label>已做改正<input id="mapCorrections" maxlength="160" placeholder="未知，不自动改正"></label></div>'+
    '<p id="mapQc" role="status"></p>'+
    (terrain?'<p>同步导入时，地形高程作为观测面，测高取 0 m。</p>':'')+
    (warn?'<label><input id="mapApprove" type="checkbox">'+(duplicate?'当前工区已导入相同文件。':'')+(replace?'确认替换本通道并移除关联处理步骤。':'确认继续导入。')+'</label>':''),
    adding?"添加测线":terrain?"新建地形工程":"导入并对比",()=>{
      check(!warn||$("mapApprove").checked,"请先确认重复导入或替换操作");
      const m=mapping(),{points,missingCount,duplicates,gaps}=inspect(m);
      check(!duplicates,"存在重复里程，请先核对原始数据");
      check(!missingCount||m.missing!=="refuse","所选列有缺值，请选择跳过缺失行或插值");
      const used=m.missing==="skip"?points.filter(r=>!r.missing):points;
      check(used.length>=(terrain?2:1),"有效测点不足，请核对所选列与缺失标记");
      function series(i,scale){
        const good=used.filter(r=>r.values[i]!=null).map(r=>[r.x,r.values[i]*scale]);
        if(good.length===used.length)return good;
        check(i!==m.z||terrain&&!channels.some(k=>m.columns[k]!=null),"观测高程缺失，请补齐高程或选择跳过缺失行");
        check(used[0].values[i]!=null&&used.at(-1).values[i]!=null,"第 "+(i+1)+" 列端点缺值不能插值");
        return used.map(r=>[r.x,r.values[i]==null?interpolate(good,r.x):r.values[i]*scale]);
      }
      const elevations=m.z==null?null:series(m.z,m.elevationScale*m.sign);
      const observed=k=>series(m.columns[k],factor(m.units[k]));
      const raw=k=>points.map(r=>[r.x,r.values[m.columns[k]]==null?null:r.values[m.columns[k]]*factor(m.units[k])]);
      const data=terrain?elevations:observed(kind);
      check(data.every(validXY),"换算后的坐标或观测值超出允许范围");
      const source={version:2,sha256:file.sha256||null,bytes:file.size??null,mapping:m,rows:rows.length,missingCount,gaps,imported:new Date().toISOString()};
      if(terrain){
        const next={version:1,name:file.name.slice(0,70),terrain:data,terrainSource:source,field:(p?.field||regionalField).slice(),kind:p?.kind||"M",bodies:[],obs:{},guide:false,height:0,crs:m.crs,verticalDatum:m.datum};
        for(const k of channels)if(m.columns[k]!=null){
          const values=observed(k);
          next.obs[k]={name:file.name,rows:values,elevations:clone(data),source};
          if(gaps[m.columns[k]])Object.assign(next.obs[k],{raw:raw(k),missing:m.missing});
        }
        if(adding)Object.assign(next,{name:p.name,id:"L"+crypto.randomUUID(),lineName:file.name,pipeline:[],snapshots:[]});
        validate(next);
        if(adding){change(q=>q.lines.push(next),"已添加测线");activateLine(next.id);return;}
        if(!mayDiscard())return;
        load(next);saved="";updateDirty();setTool("new");
        if(next.obs.grav||next.obs.mag){mode=next.obs.grav&&next.obs.mag?"both":next.obs.grav?"g":"m";buildPanel();showProcessingResults();}
      }else{
        check(!m.crs||!p.crs||m.crs===p.crs,"水平坐标系与工区不一致，请先转换");
        check(!m.datum||!p.verticalDatum||m.datum===p.verticalDatum,"垂向基准与工区不一致，请先转换");
        change(q=>{
          const obs={name:file.name,rows:data,source};
          if(elevations)obs.elevations=elevations;
          if(missingCount)Object.assign(obs,{raw:raw(kind),missing:m.missing});
          q.obs[kind]=obs;q.pipeline=q.pipeline.filter(s=>s.key!==kind);
        },"参考数据已载入");
      }
    },true);
  function factor(u){return {mGal:1,"μGal":.001,"m/s²":1e5,nT:1,"μT":1000,T:1e9}[u]}
  function mapping(){
    const get=id=>$(id).value===""?null:Number($(id).value);
    const x=get("mapX"),z=get(terrain?"col":"obsZ"),columns={},units={};
    for(const k of channels){columns[k]=get(terrain?"map_"+k:"col");units[k]=$("unit_"+k).value}
    const chosen=[x,z,...Object.values(columns)].filter(i=>i!=null);
    check(x!=null&&(terrain?z!=null:columns[kind]!=null),"请选择距离与目标列");
    check(new Set(chosen).size===chosen.length,"距离、高程和各通道须使用不同列");
    const length=$("mapLength").value,elevation=$("mapElevation").value||length,scale={m:1,km:1000,ft:.3048};
    const rawSentinel=$("mapSentinel").value.trim();
    const sentinels=[...new Set(rawSentinel.split(/[,;，；\r\n]+/).map(s=>s.trim()).filter(Boolean))];
    return {x,z,columns,units,length,lengthScale:scale[length],elevation,elevationScale:scale[elevation],
      sentinel:rawSentinel,sentinels,sign:$("coord").value==="down"?-1:1,missing:$("missing").value,
      crs:$("mapCRS").value.trim(),datum:$("mapDatum").value.trim(),corrections:$("mapCorrections").value.trim()||"未知"};
  }
  function inspect(m){
    const rawList=Array.isArray(m.sentinels)?m.sentinels:(m.sentinel?[m.sentinel]:[]);
    const tokens=rawList.map(s=>{
      const norm=String(s).replace("−","-").trim(),num=norm===""?NaN:Number(norm);
      return {raw:String(s).trim(),num:Number.isFinite(num)?num:null};
    }).filter(t=>t.raw!=="");
    const absent=v=>{
      if(v==null)return true;
      const sv=String(v).trim();
      if(sv==="")return true;
      if(!tokens.length)return false;
      const nv=Number(sv.replace("−","-")),hasNum=Number.isFinite(nv);
      for(const tok of tokens)if(sv===tok.raw||(tok.num!==null&&hasNum&&nv===tok.num))return true;
      return false;
    };
    const selected=[m.z,...Object.values(m.columns)].filter(i=>i!=null);
    const gaps=Object.fromEntries(selected.map(i=>[i,0]));
    const points=rows.map((row,index)=>{
      check(!absent(row[m.x]),"数据行 "+(index+1)+" 缺少里程，请先补齐原始坐标");
      const values={};
      for(const i of selected){
        if(absent(row[i])){values[i]=null;gaps[i]++}
        else values[i]=numeric(row[i]);
      }
      return {x:numeric(row[m.x])*m.lengthScale,values,missing:selected.some(i=>values[i]==null)};
    }).sort((a,b)=>a.x-b.x);
    return {points,gaps,missingCount:points.filter(r=>r.missing).length,duplicates:points.filter((r,i)=>i&&r.x===points[i-1].x).length};
  }
  $("mapX").value=String(xi);$("col").value=String(value);
  $("mapCRS").value=adding||!terrain?p?.crs||"":"";
  $("mapDatum").value=adding||!terrain?p?.verticalDatum||"":"";
  $("coord").value=hasHeader&&/高程|elevation|^z(?:$|[_ (])/i.test(header[zi])?"up":"down";
  if(!terrain)$("obsZ").value=zi<0?"":String(zi);
  if(hasHeader){
    $("mapLength").value=surveyLengthUnit(header[xi])||"m";
    $("mapElevation").value=surveyLengthUnit(header[zi]||"");
  }
  for(const k of channels){
    if(terrain){
      const defaultColumn=hasHeader?-1:header.length===4?(k==="grav"?2:3):header.length===3&&(adding&&k==="grav"||file.name.toLowerCase()===k+".dat")?2:-1;
      const j=find(k==="grav"?/重力|mgal|ugal|μgal|gravity|^dg/i:/磁力|磁异常|^dt|magnetic|nt\b/i,defaultColumn);
      $("map_"+k).value=j<0?"":String(j);
    }
    const title=hasHeader?header[$(terrain?"map_"+k:"col").value]||"":"";
    if(k==="grav"&&/m\/s[²2]/i.test(title))$("unit_"+k).value="m/s²";
    if(k==="grav"&&/[uμµ]gal/i.test(title))$("unit_"+k).value="μGal";
    if(k==="mag"&&/[uμµ]t\b/i.test(title))$("unit_"+k).value="μT";
    else if(k==="mag"&&/(?:^|[ _(])T(?:$|\))/.test(title))$("unit_"+k).value="T";
  }
  function previewMapping(){
    try{
      const m=mapping(),{points,missingCount,duplicates,gaps}=inspect(m);
      $("mapElevation").parentElement.hidden=m.z==null;
      const summary=Object.entries(gaps).filter(([,n])=>n).map(([i,n])=>"第 "+(+i+1)+" 列 "+n+" 个").join("，");
      $("coord").parentElement.hidden=m.z==null;
      const sNote=m.sentinels?.length?"　缺失标记 "+m.sentinels.length+" 项":"";
      $("mapQc").textContent="里程 "+fmt(points[0].x,3)+" 至 "+fmt(points.at(-1).x,3)+" m　含缺失值 "+missingCount+" 行"+(summary?"（"+summary+"）":"")+"　重复里程 "+duplicates+sNote+(m.z==null&&p?.terrainPlaceholder?"　高程未知，不能沿地形延拓":"");
    }catch(err){$("mapQc").textContent=err.message}
  }
  $("dialogBody").querySelector(".sourceMapping").onchange=e=>{
    const id=e.target.id;
    if(hasHeader&&id==="mapX")$("mapLength").value=surveyLengthUnit(header[e.target.value]||"")||"m";
    if(hasHeader&&id===(terrain?"col":"obsZ")){
      const title=header[e.target.value]||"";
      $("mapElevation").value=surveyLengthUnit(title);
      $("coord").value=/高程|elevation|^z(?:$|[_ (])/i.test(title)?"up":"down";
    }
    previewMapping();
  };
  previewMapping();
}
function mayDiscard(){
  return !p||saved===projectState()||confirm("当前工程有未保存的更改，继续将放弃这些更改。是否继续？");
}
window.addEventListener("dragover",e=>{e.preventDefault();e.dataTransfer.dropEffect="copy";});
function reportFailure(error){
  const message=error?.message||String(error);
  if($("dialog").open){$("dialogError").textContent=message;return;}
  toast(message,true);
}
window.addEventListener("drop",e=>{
  e.preventDefault();
  handleDrop(e.dataTransfer.files).catch(reportFailure);
});
async function handleDrop(files){

  check(files.length===1,"请一次拖入一个工区或数据文件");
  check(!$("dialog").open,"请先关闭当前对话框");
  const f=files[0],name=f.name;
  if(/\.(gmp2?|gmpz|gmproj)$/i.test(name)&&native?.postMessageWithAdditionalObjects){
    if(!mayDiscard())return;
    const approved=p?projectState():null;
    const path=await send("dropProject",{},[f]);
    return openData("gmp",await send("recentOpen",{path}),approved);
  }
  check(f.size>0&&f.size<=256*1024*1024,"文件大小须在 1 字节至 256 MB 之间");
  if(/\.gmpz$/i.test(name)){
    const data=new Uint8Array(await f.arrayBuffer());
    const file=await transferArchive("unpack",{size:data.length,write:buf=>new Uint8Array(buf).set(data)},name);
    return openData("gmp",file);
  }
  if(/\.(gmp2?|dat|txt|csv)$/i.test(name)){
    const file=await surveyText(name,new Uint8Array(await f.arrayBuffer()));
    if(/\.gmp2?$/i.test(name))return openData("gmp",file);
    if(!p)blankWorkspace();
    fieldsDialog("选择拖入数据的用途",[["数据类型","line",[["terrain","新建地形与异常工区"],["line","新增测线（x,d）"],["grav","重力参考"],["mag","磁力参考"]]]],
      ([kind])=>queueMicrotask(()=>openData(kind,file).catch(reportFailure)));
    return;
  }
  check(/\.(xyz|asc|grd|tiff?|dxf|shp)$/i.test(name),"不支持此文件类型");
  if(!p)blankWorkspace();
  return importSpatial(/\.(tiff?|shp)$/i.test(name)?{name,bytes:await f.arrayBuffer()}:{name,text:await f.text()});
}
async function openData(kind,dropped,approved){
  const file=dropped||await send("open",{ext:kind});
  if(!file)return;
  if(file.database)return readDatabase(file.database,approved);

  if(kind==="gmp"){
    const imported=file.workspace||JSON.parse(file.text);
    if((approved!==undefined&&approved===(p?projectState():null))||mayDiscard())load(imported);
  }else parseTable(file,kind);
}
function curveFile(dat=false){
  const columns=keys();
  const rows=dat?p.terrain.map(([x])=>[x,profile.z[profile.indices.get(x)]]):profile.x.map((x,i)=>[x,profile.z[i]]);
  const head=dat?"":"\uFEFF测线距离_m,计算高程_m,"+columns.map(k=>seriesNames[k]+"_"+units[k]).join(",")+"\r\n";
  return head+rows.map(([x,z])=>{
    const i=profile.indices.get(x);
    return [x,dat?-z:z,...columns.map(k=>profile[k][i])].join(dat?"\t":",");
  }).join("\r\n")+"\r\n";
}
function gridFile(){
  const rows=[],columns=keys();
  for(let i=grid.zs.length-1;i>=0;i--)for(let j=0;j<grid.xs.length;j++)
    rows.push([grid.xs[j],-grid.zs[i],...columns.map(k=>grid[k][i*grid.xs.length+j])].join("\t"));
  return rows.join("\r\n")+"\r\n";
}
function residualFile(){
  const rows=["\uFEFF物理量,单位,距离_m,高程_m,参考值,计算值,残差"];
  for(const k of keys())if(profile.delta[k])for(const [x,y] of processed[k].rows){
    const i=profile.indices.get(x);
    rows.push([symbols[k],units[k],x,profile.z[i],y,profile[k][i],y-profile[k][i]].join(","));
  }
  return rows.join("\r\n")+"\r\n";
}
function requireGrid(){
  check(grid&&keys().every(k=>grid[k]?.length===grid.xs.length*grid.zs.length),"全剖面网格尚未就绪，请等待计算完成后重新导出");
}
function imageData(which){
  if(which==="grid")requireGrid();
  const c=document.createElement("canvas");
  draw(c,which);
  return pngWithResolution(c,p.dpi||300);
}
// 用 pHYs 记录每米像素数，便于印刷软件还原真实图幅。
function pngWithResolution(canvas,dpi){
  const png=atob(canvas.toDataURL("image/png").split(",")[1]);
  const block=new Uint8Array(21),view=new DataView(block.buffer);
  view.setUint32(0,9);
  block.set([112,72,89,115],4);
  const pixels=Math.round(dpi/0.0254);
  view.setUint32(8,pixels);view.setUint32(12,pixels);block[16]=1;
  let crc=0xffffffff;
  for(let i=4;i<17;i++){
    crc^=block[i];
    for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  view.setUint32(17,(crc^0xffffffff)>>>0);
  let pos=33;
  for(let i=33;i+12<png.length;){
    const size=png.charCodeAt(i)*16777216+png.charCodeAt(i+1)*65536+png.charCodeAt(i+2)*256+png.charCodeAt(i+3);
    if(png.slice(i+4,i+8)==="pHYs")return btoa(png.slice(0,i)+String.fromCharCode(...block)+png.slice(i+12+size));
    if(png.slice(i+4,i+8)==="IDAT"){pos=i;break;}
    i+=size+12;
  }
  return btoa(png.slice(0,pos)+String.fromCharCode(...block)+png.slice(pos));
}
async function save(ext,residual=false){
  const serialised=projectState(),source=p;
  const before=mode+view;
  if(ext==="zip"||(view==="grid"&&["png","dat"].includes(ext)))await getGrid();
  if(before!==mode+view||source!==p||serialised!==projectState())return toast("内容已变化，请重新导出");
  const base=p.name.replace(/[\\/:*?"<>|]/g,"_")+"_"+({g:"重力",m:"磁力",both:"重磁联合"})[mode];
  const label=({profile:"曲线",res:"残差",grid:"全剖面"})[view];
  let name=base+label, data;
  const streamGrid=!!(native&&(ext==="zip"||ext==="dat"&&view==="grid"));
  if(ext==="gmp"){ext="gmp2";name=p.name.replace(/[\\/:*?"<>|]/g,"_");data=JSON.stringify(workspaceData());}
  if(ext==="png")data=imageData(view);
  if(ext==="dat"){name=base+(view==="grid"?"全剖面":"测点");data=streamGrid?"":view==="grid"?gridFile():curveFile(true);}
  if(ext==="csv"){name=base+(residual?"残差":"曲线");data=residual?residualFile():curveFile();}
  if(ext==="zip"){
    name=base+"_成果";
    data={"workspace.gmp2":JSON.stringify(workspaceData()),"profile.png":imageData("profile"),"section.png":imageData("grid"),
          "stations.dat":curveFile(true),"profile.csv":curveFile()};
    if(!streamGrid)data["section.dat"]=gridFile();
    if(keys().some(k=>profile.delta[k])){data["residuals.csv"]=residualFile();data["residuals.png"]=imageData("res");}
  }
  const request={ext,name:name+"."+ext,data,mode};
  if(streamGrid)request.gridId=grid.requestId;
  const result=await send("save",request);
  if(result){
    if(ext==="gmp2"){saved=serialised;updateDirty();}
    toast("已保存 "+result);
  }
}
$("save").onclick=()=>saveArchive();
$("save").title="保存分片工区 .gmpz  Ctrl+S";
$("export").onclick=()=>GWSurveyBatch.open("auto");
$("help").onclick=async()=>{
  const [manual,license,third]=await Promise.all(["README.md","WebView2-LICENSE.txt","THIRD-PARTY.txt"].map(f=>fetch(f).then(r=>r.text())));
  const help=manual.split(/^## /m).map((block,i)=>{
    const [title,...lines]=block.trim().split("\n");
    const content=lines.filter(s=>!s.startsWith("![")).map(s=>textEscape(s).replace(/\*\*(.*?)\*\*/g,"<strong>$1</strong>")).join("\n");
    return i?'<details '+(i===1?"open":"")+'><summary>'+textEscape(title)+'</summary><pre>'+content+'</pre></details>':'<pre>'+content+'</pre>';
  }).join("");
  dialog("使用说明",help+'<details><summary>第三方组件许可与声明</summary><pre>'+textEscape(license+"\n"+third)+'</pre></details>',null,null,true);
};
document.addEventListener("keydown",e=>{
  if(!p||$("dialog").open)return;
  if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.target.closest("#menu"))return;
  if(e.key==="Escape"){$("menu").hidden=true;setTool("read");return;}
  if(e.key==="F1"){e.preventDefault();$("help").click();return;}
  if(e.key==="F11"){e.preventDefault();$("expand").click();return;}
  if(e.target.matches("input,select,textarea")&&e.key==="Enter"){e.target.blur();return;}
  if(e.key==="Enter"&&tool==="new"){finishBody();return;}
  if(!e.ctrlKey)return;
  const key=e.key.toLowerCase();
  if(e.target.matches("input,textarea,select,[contenteditable=true]"))return;
  const action={s:()=>saveArchive(),o:()=>openData("gmp"),e:()=>$("export").click(),
                z:()=>$("undo").click(),y:()=>$("redo").click()}[key];
  if(action){e.preventDefault();e.target.blur();action();}
});
window.addEventListener("DOMContentLoaded",()=>startDesktop());
