"use strict";
const regionalField=[50.551887,-2.834159,52038.842,0];
function blankWorkspace(){
  if(!mayDiscard())return;
  const s=typeof gwLoadSettings==="function"?gwLoadSettings():null;
  const ws={version:1,name:"未命名工区",terrainPlaceholder:true,terrain:[[0,0],[1000,0]],field:regionalField.slice(),kind:"M",bodies:[],obs:{},guide:false};
  if(s){
    ws.palette=s.defaultPalette;
    ws.cbMode=s.defaultCbMode;
    ws.dpi=s.defaultDpi;
    const rLang=s.reportLang==="auto"?(s.lang==="en-US"?"en":"zh"):s.reportLang;
    ws.cartography={paper:s.defaultPaper,lang:rLang,annotations:[]};
  }
  load(ws);
  switchView("profile");setStage(0);
}
function openExample(observed=false){
  if(!mayDiscard())return;
  const height=x=>65+30*Math.sin(x/145)+8*Math.cos(x/62);
  const terrain=Array.from({length:161},(_,i)=>[5*i,height(5*i)]);
  const bodies=Array.from({length:6},(_,i)=>{
    const x=100+i*120,z=height(x)-62-6*(i%3),sign=i%2?1:-1;
    const points=Array.from({length:16},(_,j)=>{
      const a=j*Math.PI/8,r=1+.12*Math.sin(3*a+i);
      return [x+45*r*Math.cos(a),z+(16+i)*r*Math.sin(a)+10*sign*Math.cos(a)];
    });
    return {name:"Body "+(i+1),active:true,rho:sign*(250+i*50),M:sign*.05,chi:sign*.001,points};
  });
  const data={version:1,name:"Synthetic Ridge",terrain,bodies,field:regionalField.slice(),kind:"M",obs:{},guide:false};
  if(observed){
    const values=solveModel(data,terrain.map(r=>r[0]),terrain.map(r=>r[1]));
    for(const k of ["grav","mag"])data.obs[k]={name:"synthetic-"+k+".dat",rows:terrain.map(([x],i)=>[x,values[k][i]])};
  }
  mode="both";load(data);switchView("profile");
}
async function closeWorkspace(){
  if(!mayDiscard())return;
  if(transferPending){toast("文件正在传输，请完成后再关闭");return;}
  GWWorkspaceView.reset();GWSurveyBatch.reset();
  appJobQueue.setWorkspaceEpoch(appJobQueue.workspaceEpoch+1);
  lineTask?.abort();Continuation.clear();activePlaneStore=null;
  stopImage();stopPlane();if(job){job.terminate();job=null;}
  if(gridMemory){native.releaseBuffer(gridMemory);gridMemory=null;}
  native?.postMessage({action:"cancelGrid"});native?.postMessage({action:"dirty",value:false});
  scheduleBackup(false);
  if(inversion)inversion.done=true;
  renderVolume?.dispose();renderVolume=null;
  lazyDb=null;macroRecording=null;selected=0;saved="";showDoi=showCoverage=showBounds=false;
  drag=cursorX=null;panels=[];draft=[];
  inversion=profile=grid=p=ref=mappedResult=null;undo=[];redo=[];processed={};lineHistory.clear();resetComparison();
  if(typeof uiMeasurements!=="undefined")uiMeasurements.length=0;
  $("drawer").hidden=$("menu").hidden=$("loading").hidden=true;
  await startHub();
}
function hubAction(fn){
  return ()=>Promise.resolve().then(fn).catch(err=>{
    if(!p&&$("hubNotice"))$("hubNotice").textContent=err.message;else reportFailure(err);
  });
}
async function startHub(){
  if(p)return;
  const hub=$("hub");document.body.classList.add("atHub");
  hub.innerHTML='<div class="hubBar"><img src="app.png" alt=""><strong>GravWeave beta v0.3.0</strong><span class="grow"></span></div>'+
    '<div class="hubBody"><div class="hubTitle"><h1>工区</h1><p>打开本地工区，或从测线与测网开始。</p></div>'+
    '<div id="hubNotice" role="status"></div><div id="hubRecovery"></div><div class="hubColumns"><div><h2>开始</h2><div id="hubActions"></div></div>'+
    '<div><h2>最近工区</h2><div id="hubRecent"></div></div></div></div>';
  const add=(parent,label,fn,ico)=>{const b=mkButton(label,hubAction(fn),ico);parent.append(b);return b;};
  const bar=hub.firstChild;
  add(bar,"文件",()=>$("hubOpen").click());add(bar,"设置",()=>send("settingsOpen",{}),"settings");add(bar,"帮助",()=>$("help").click());
  const actions=$("hubActions");
  add(actions,"新建空白工区",blankWorkspace,"plus");
  add(actions,"打开工区　Ctrl+O",()=>openData("gmp"),"folder").id="hubOpen";
  add(actions,"工区库分页浏览",browseDbPages,"table");
  add(actions,"打开工区库　.gmproj",()=>readDatabase(),"table");
  add(actions,"导入剖面地形与异常",async()=>{const f=await send("open",{ext:"terrain"});if(f&&!p)await openData("terrain",f);},"wave");
  add(actions,"导入平面测网",async()=>{const f=await send("open",{ext:"xyz"});if(f&&!p)await importSpatial(f);},"map");
  add(actions,document.documentElement.lang==="en"?"Verify profile ZIP":"核对测线复现 ZIP",()=>GWDelivery.openProfileZip(),"folder");
  const list=$("hubRecent"),banner=$("hubRecovery");
  if(!native)return;
  const [recent,recovery]=await Promise.all([send("recentList",{}),send("recoveries",{})]);
  if(!list.isConnected)return;
  if(!recent.length)list.textContent="尚无最近记录。可拖入 GMPZ、GMP2、DAT、CSV 或 XYZ。";
  for(const item of recent){
    const row=document.createElement("div");row.className="recentRow";
    const open=add(row,item.name,async()=>{
      const data=await send("recentOpen",{path:item.path});
      if(data)await openData("gmp",data);
    });
    open.title=item.path;
    const sub=document.createElement("small");sub.textContent=(item.exists?new Date(item.date).toLocaleString():"文件不存在")+"　"+item.path;
    open.append(sub);if(!item.exists)open.classList.add("missing");
    const remove=add(row,"移除",async()=>{await send("recentRemove",{path:item.path});row.remove();});
    open.oncontextmenu=e=>{e.preventDefault();remove.focus();};
    list.append(row);
  }
  if(recovery.length){
    banner.append("检测到 "+recovery.length+" 份恢复副本　");
    add(banner,"恢复最近副本",async()=>{
      const file=await restoreRecovery(recovery[0].id);
      if(mayDiscard()){load(file.workspace);saved="";updateDirty();switchView("profile");}
    });
    add(banner,"查看全部",()=>recoveryCenter());
    add(banner,"忽略",()=>banner.replaceChildren());
  }
  if(typeof translateAppChrome==="function"&&typeof gwLoadSettings==="function")translateAppChrome(gwLoadSettings().lang);
}
document.addEventListener("keydown",e=>{
  if(p||$("dialog").open)return;
  if(e.key==="F1"){e.preventDefault();$("help").click();return;}
  if(e.ctrlKey){
    const key=e.key.toLowerCase();if(!["o","k",","].includes(key))return;e.preventDefault();
    if(key===",")send("settingsOpen",{});
    if(key==="o")$("hubOpen")?.click();
    if(key==="k"&&$("hubActions")){
      const buttons=Array.from(document.querySelectorAll("#hubActions button"));
      fieldsDialog("快速打开",[["操作","0",buttons.map((b,i)=>[String(i),b.textContent])]],([i])=>queueMicrotask(()=>buttons[+i].click()));
    }
  }
},true);
async function startDesktop(){
  try{
    const file=native?await send("startup",{}):null;
    if(file?.database){
      native.postMessage({action:"uiReady"});
      await readDatabase(file.database);
    }else if(file)await openData("gmp",file);
    if(!p)await startHub();
  }catch(error){
    if(!p)await startHub().catch(reportFailure);
    if($("hubNotice"))$("hubNotice").textContent=error.message;else reportFailure(error);
  }finally{requestAnimationFrame(()=>native?.postMessage({action:"uiReady"}));}
}
