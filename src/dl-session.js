"use strict";
const sessionRuns=[],runResults=new Map();
let comparePair=[],runContext=null;
function rememberScheme(record){
  try{
    const recent=[record,...readSchemes().filter(r=>r.slot!==record.slot)].slice(0,6);
    localStorage.setItem("gw.recentSchemes",JSON.stringify(recent));
    listSchemes();
  }catch{status("没有足够空间保留最近方案");}
}
function readSchemes(){
  try{const arr=JSON.parse(localStorage.getItem("gw.recentSchemes")||"[]");return Array.isArray(arr)?arr.filter(r=>r?.plan?.name&&typeof r.slot==="string"):[];}
  catch{return []}
}
function listSchemes(){
  const area=$("recentSchemes");area.replaceChildren();
  const recent=readSchemes();
  if(recent.length)el(area,"small","最近方案（上次保存或打开的副本）");
  for(const r of recent)button(area,r.plan.name,()=>{
    try{
      if(tabs.length>=12&&!tabs.some(t=>t.slot===r.slot))throw Error("请先关闭一个方案");
      addTab(structuredClone(r.plan),r.slot);$("start").close();
    }catch(e){$("hint").textContent=e.message}
  });
}
function reviewRuns(){
  const root=$("compare"),bar=el(root,"div");bar.className="comparison";
  const records=sessionRuns.filter(r=>runResults.has(r.id));
  if(!records.length)return tabs.filter(t=>t.result);
  const selects=[0,1].map(i=>{
    const input=el(bar,"select");
    input.add(new Option(i?"添加对照…":"当前结果",""));
    for(const r of records)input.add(new Option(r.plan.name+" / "+r.task+" / "+r.started.slice(11,19)+" UTC",r.id));
    input.value=runResults.has(comparePair[i])?comparePair[i]:"";
    input.onchange=()=>{comparePair=selects.map(s=>s.value);monitor()};
    return input;
  });
  const a=runResults.get(selects[0].value)||(current.result?current:runResults.get(records[0].id));
  const b=runResults.get(selects[1].value);
  if(!b||a.result===b.result)return [a];
  const valid=gridMatches(a,b)&&a.grid.m===b.grid.m&&JSON.stringify(a.result.meta.outputChannels)===JSON.stringify(b.result.meta.outputChannels);
  const control=button(bar,"逐点差值",()=>{
    const text=(a.result.meta.outputChannels||a.grid.channels).map((ch,j)=>{
      let peak=0,sum=0;
      for(let i=j*a.grid.m;i<(j+1)*a.grid.m;i++){
        const delta=a.result.values[i]-b.result.values[i];
        peak=Math.max(peak,Math.abs(delta));sum+=delta*delta;
      }
      const unit=a.result.meta.outputMode==="mvi"?"A/m":a.grid.units[j]?.split("→").at(-1)||"";
      return ch+"　最大绝对差 "+peak.toPrecision(4)+"　RMS "+Math.sqrt(sum/a.grid.m).toPrecision(4)+" "+unit;
    });
    note.textContent=text.join("　");
  });
  control.disabled=!valid;
  const note=el(bar,"small",valid?"输入、网格、通道与输出模式一致":"来源或几何不一致，仅支持并排浏览");
  return [a,b];
}
function isModified(t){return JSON.stringify(t.plan)!==t.saved||!!t.trial}
async function managePlan(action){
  if(busy||!current)return;
  if(action==="rename"){
    const name=prompt("方案名称",plan.name)?.trim();
    if(name&&name.length<=64){edit(()=>plan.name=name);activate(current);}
    return;
  }
  if(action==="layerExample"||action==="lossExample")return post("pluginExample",{role:action});
  if(action==="manifest"||action==="layer"||action==="loss")return post("pluginReview",{role:action});
  if(action==="resetPlugins")return post("pluginReset");
  if(action==="importModule")return post("loadModule");
  if(action==="runs")return openRunList();
  if(action==="rebind"&&current.expected&&await workNotice("解除输入绑定","下一次运行将使用主窗口当前资料并保留父记录编号。","解除绑定")){
    current.expected=null;status("已绑定当前资料，请重新核对参数");
  }
  if(!["close","others"].includes(action))return;
  const closing=tabs.filter(t=>action==="others"?t!==current:t===current);
  const dirty=closing.filter(isModified);
  if(dirty.length&&!await workNotice("关闭方案","下列方案的未保存修改将丢失，磁盘检查点会保留。\n"+dirty.map(t=>t.plan.name).join("\n"),"放弃修改",true))return;
  const index=tabs.indexOf(current);
  tabs.splice(0,tabs.length,...tabs.filter(t=>!closing.includes(t)));
  if(tabs.length)activate(tabs[Math.min(index,tabs.length-1)]);
  else create(4);
}
function beginLearningRun(task){
  const trial=task==="trial"&&!inSearch;
  const slot=trial||task==="fault"?crypto.randomUUID():current.slot;
  current.pending={id:crypto.randomUUID(),parent:current.parent||null,slot,task,trial,warnings:[],started:new Date().toISOString(),
    before:{parent:current.parent,ptGrid:current.ptGrid,grid:current.grid,history:current.history,result:current.result,ptResult:current.ptResult,signature:current.signature}};
  current.task=task;
  return slot;
}
function compareTraining(reference,meta){
  const runtime=meta.modelMeta?.trainingRuntime;
  const changed=runtime&&reference.trainingRuntime
    ?Object.keys(runtime).filter(k=>runtime[k]!==reference.trainingRuntime[k]):null;
  const errors=meta.errors.map((value,i)=>Number.isFinite(reference.errors?.[i])?value-reference.errors[i]:null);
  return {sourceId:reference.id,sourceResultSha256:reference.resultSha256,
    identical:meta.resultSha256===reference.resultSha256,changedRuntime:changed,
    sourceLoadedEpoch:reference.loadedEpoch??null,deltaRmse:errors};
}
function finishLearningRun(state,reason=""){
  const pending=current?.pending;
  if(!pending)return;
  const {before,reference,...record}=pending;
  delete current.pending;
  const ok=state==="success",fault=record.task==="fault",meta=ok?(fault?current.fault:current.result?.meta):null;
  sessionRuns.unshift({...record,state,reason,version:"0.3.1-beta",finished:new Date().toISOString(),
    plan:structuredClone(plan),grid:pending.input,epoch:meta?.epoch,bestEpoch:meta?.bestEpoch,lastEpoch:meta?.lastEpoch,loadedEpoch:meta?.loadedEpoch,errors:meta?.errors,
    defaults:{dataLoss:plan.dataLoss||"mse",optimizer:plan.optimizer||"adamw",scheduler:plan.scheduler||"none",lossScale:plan.lossScale??1},
    lineMetrics:meta?.modelMeta?.lineMetrics,groupMetrics:meta?.modelMeta?.groupMetrics,
    trainingRuntime:meta?.modelMeta?.trainingRuntime,trainingSeed:meta?.trainingSeed,startCheckpoint:meta?.modelMeta?.startCheckpoint,
    replay:reference&&ok?compareTraining(reference,meta):undefined,
    solver:meta?.modelMeta?.trainingRuntime?.torch??envInfo?.packages?.torch?.version,device:meta?.device,weights:meta?.modelMeta?.weightsSha256,
    resultSha256:meta?.resultSha256,iou:meta?.iou,output:ok?"Learning/"+record.slot+(fault?"/fault.npz":"/result.bin"):null});
  post("recordRun",{record:sessionRuns[0]});
  if(sessionRuns.length>60)runResults.delete(sessionRuns.pop().id);
  if(ok&&!fault&&current.result){
    runResults.set(record.id,{result:current.result,grid:current.grid});
    let total=0;
    for(const [id,t] of [...runResults].reverse()){
      total+=t.result.values.byteLength;
      if(total>96*1024*1024&&id!==record.id)runResults.delete(id);
    }
    comparePair=[];
  }
  if(!ok)Object.assign(current,before);
  else{
    current.parent=record.id;
    if(record.trial)current.trial={slot:record.slot,before};
  }
}
function decideTrial(accept){
  if(busy||!current?.trial)return;
  if(accept){
    current.slot=current.trial.slot;
    current.saved=null;
  }else Object.assign(current,current.trial.before);
  delete current.trial;render();monitor();
  status(accept?"已采用试跑权重，请另存更新后的方案":"已恢复试跑前的结果");
}
function receiveHistory(data){
  try{
    const r=data.record;
    if(!r||typeof r.id!=="string"||!/^[a-f0-9-]{36}$/i.test(r.id)||typeof r.plan?.name!=="string")throw Error("记录或方案无效");
    validateNodeList(r.plan.nodes);
    if(!sessionRuns.some(v=>v.id===r.id))sessionRuns.unshift(r);
    if(sessionRuns.length>60)sessionRuns.pop();
    if(data.external&&$("runsDialog").open)openRunList(false);
  }catch(e){$("runWarnings").textContent="记录导入失败　"+e.message}
}
function missingInputs(r){
  const c=runContext,p=r.plan,g=r.grid,reasons=[];
  if(r.task==="fault")return r.fault?.demo?[]:["需重新选择原始标注 NPZ"];
  if(!c)return ["请打开来源工区并选择测线"];
  if(g?.workspace&&g.workspace!==c.workspace)reasons.push("来源工区 "+g.workspace);
  if(g&&(g.lineId!==c.lineId||g.lineName!==c.lineName))reasons.push("来源测线 "+g.lineName);
  if(g?.crs&&g.crs!==c.crs)reasons.push("坐标基准 "+g.crs);
  if(p.ftgInput)reasons.push("需重新选择 FTG 文件");
  else if(p.volume&&!c.stations)reasons.push("缺平面测站");
  else if(!p.volume){
    if(p.target!=="mag"&&!c.grav)reasons.push("缺重力观测");
    if(p.target!=="grav"&&!c.mag)reasons.push("缺磁力观测");
  }
  if(p.lineSplit?.some(row=>!c.lines?.some(line=>line.id===row.id)))reasons.push("跨线划分中的测线缺失");
  if(p.useBoreholes&&!c.holes)reasons.push("缺钻孔约束");
  const visit=list=>list.forEach(n=>{if(n.kind==="group")visit(n.sub.nodes);if(n.kind==="custom"&&!verifiedPlugins.has(n.plugin))reasons.push("需授权自定义层")});
  visit(p.nodes);
  if(p.customLoss&&!verifiedPlugins.has(p.customLoss))reasons.push("需授权带权损失");
  return reasons;
}
async function replayTraining(r){
  if(busy||tabs.length>=12){$("runWarnings").textContent=busy?"请等待当前任务结束":"请先关闭一个方案";return;}
  const steps=r.task==="trial"?5:r.plan.epochs;
  const start=r.startCheckpoint;
  const origin=start?"从第 "+start.epoch+" 步的"+(start.kind==="interrupted"?"中断":"已保存")+"检查点继续运行 ":"从头运行 ";
  if(!await workNotice("复训并核对","将新建独立方案，使用当前工区核对观测和任务摘要，"+origin+steps+
    " 步（可能早停）。原权重保留。请确认来源可信，设备和计算库差异可能影响输出。","开始复训"))return;
  if(busy||tabs.length>=12)return;
  try{
    addTab(structuredClone(r.plan));
    current.parent=r.id;current.expected=r.grid.fingerprint;
    $("runsDialog").close();
    run(r.task,r);
  }catch(e){$("runWarnings").textContent=e.message;}
}
function showTrainingCheck(row,r){
  const c=r.replay;
  const verdict=el(row,"small",c.identical?"复训输出逐字节一致":"复训输出存在差异");
  if(!c.identical)verdict.className="warn";
  const diffs=c.deltaRmse.map((v,i)=>(r.grid.channels[i]==="grav"?"重力 ":"磁力 ")+
    (Number.isFinite(v)?v.toExponential(3):"—")+(r.grid.channels[i]==="grav"?" mGal":" nT"));
  el(row,"small","回代 RMSE 变化（本次减原记录）　"+diffs.join("　")+
    "　采用权重步 "+(c.sourceLoadedEpoch??"—")+" → "+(r.loadedEpoch??"—"));
  el(row,"small",!c.changedRuntime?"运行环境记录不全":c.changedRuntime.length?
    "环境差异　"+c.changedRuntime.join("、"):"已记录的运行环境一致");
}
function openRunList(refresh=true){
  if(refresh)post("runContext");
  const list=$("runList");list.replaceChildren();
  if(!sessionRuns.length)el(list,"p","还没有训练或推理记录。");
  for(const r of sessionRuns){
    const row=el(list,"section");
    el(row,"b",r.plan.name+"　"+r.task+"　"+r.state);
    el(row,"small",[r.started,r.grid?.lineName,r.device,r.epoch?"第 "+r.epoch+" 轮":"",r.reason].filter(Boolean).join("　"));
    const missing=missingInputs(r);
    if(missing.length)el(row,"small",missing.join("　")).className="warn";
    if(Array.isArray(r.replay?.deltaRmse)&&Array.isArray(r.grid?.channels)&&
      (!r.replay.changedRuntime||Array.isArray(r.replay.changedRuntime)))showTrainingCheck(row,r);
    const details=el(row,"details");el(details,"summary","检查输入与参数");
    el(details,"pre",JSON.stringify(r,null,2));
    button(details,"导出此记录",async()=>{
      if(await workNotice("导出运行记录","记录包含测线名、坐标、参数、运行标识和摘要。请核对后再共享。","导出记录"))post("saveRun",{record:r});
    });
    button(row,"恢复参数为新方案",()=>{
      if(busy)return status("请等待当前任务结束");
      if(tabs.length>=12){status("请先关闭一个方案");return;}
      try{
        addTab(structuredClone(r.plan));current.parent=r.id;current.expected=r.grid?.fingerprint||null;
        $("runsDialog").close();
        if(r.task==="fault"){current.expected=null;showFaultDialog(r.fault);}
        status(missing.length?missing.join("　"):"已恢复参数，下次运行时核对输入指纹");
      }catch(e){$("runWarnings").textContent=e.message}
    });
    if(r.state==="success"&&["train","trial","resume","tune"].includes(r.task)){
      const valid=v=>typeof v==="string"&&/^[0-9a-f]{64}$/i.test(v);
      const needsStart=["resume","tune"].includes(r.task);
      if(needsStart&&valid(r.startCheckpoint?.sha256))
        el(row,"small","起始检查点　"+(r.startCheckpoint.kind==="interrupted"?"中断":"已保存")+"　第 "+r.startCheckpoint.epoch+" 步　"+r.startCheckpoint.sha256.slice(0,12));
      if([r.grid?.fingerprint,r.grid?.jobSha256,r.resultSha256].every(valid)&&(!needsStart||valid(r.startCheckpoint?.sha256)))
        button(row,"复训并核对",()=>replayTraining(r));
      else el(row,"small","缺少完整摘要，可恢复参数后重新训练。");
    }
  }
  if(!$("runsDialog").open)$("runsDialog").showModal();
}
function bindSessions(){
  listSchemes();
  $("planMenu").onchange=e=>{const a=e.target.value;e.target.value="";managePlan(a)};
  $("acceptTrial").onclick=()=>decideTrial(true);
  $("discardTrial").onclick=()=>decideTrial(false);
  $("startLoad").onclick=()=>post("load");
  $("startEnv").onclick=()=>{$("envBtn").click()};
  $("readRun").onclick=()=>post("importRun");
  $("runsClose").onclick=()=>$("runsDialog").close();
}
function gridMatches(a,b){
  return !!a?.grid?.fingerprint&&a.grid.fingerprint===b?.grid?.fingerprint&&
    a.grid.lineId===b.grid.lineId&&a.grid.crs===b.grid.crs&&a.result?.meta.outputMode===b.result?.meta.outputMode&&
    JSON.stringify(a.grid.units)===JSON.stringify(b.grid.units);
}

let scanSource=null;
function startScan(combos){
  if(busy||scanSource||!combos.length)return;
  scanSource=current;searchResults=[];inSearch=true;
  queue=combos;nextScan();
}
function nextScan(){
  const p=queue.shift();
  activate({slot:crypto.randomUUID(),plan:p,saved:JSON.stringify(p),scope:[],history:[],undo:[],redo:[]});
  run("trial");
}
function finishScan(){
  if(!scanSource)return;
  const source=scanSource;scanSource=null;queue=[];inSearch=false;
  activate(source);
  if(searchResults.length)openTool("results");
}
function openScanned(r){
  if(busy||!r.scheme)return;
  const found=tabs.find(t=>t.slot===r.scheme.slot);
  if(!found&&tabs.length===12)return status("打开扫描结果前请关闭一个方案");
  if(!found)tabs.push(r.scheme);
  activate(found||r.scheme);
}

function showFaultDialog(initial={}){
  if(!current||busy)return;
  if(current.trial)return status("请先采用或放弃试跑");
  $("faultSource").value=initial.demo===false?"npz":"demo";
  $("faultEpochs").value=initial.epochs??60;
  $("faultWeight").value=initial.positive??4;
  $("faultMix").value=initial.mix??.5;
  $("faultError").textContent="";
  $("faultClose").onclick=()=>$("faultDialog").close();
  $("faultRun").onclick=()=>{
    try{
      const {list}=graph();
      if(plan.volume||plan.pinn||plan.customLoss||plan.heteroscedastic||list.some(n=>n.branch||n.kind==="custom"))
        throw Error("请选择单分支二维剖面模板并使用内置节点");
      const fault={demo:$("faultSource").value==="demo",epochs:$("faultEpochs").valueAsNumber,
        positive:$("faultWeight").valueAsNumber,mix:$("faultMix").valueAsNumber};
      if(!Number.isInteger(fault.epochs)||fault.epochs<1||fault.epochs>200||!(fault.positive>0&&fault.positive<=1000)||!(fault.mix>=0&&fault.mix<=1))
        throw Error("轮次应为 1–200，正类权重为 (0,1000]，Dice 比例为 [0,1]");
      $("faultDialog").close();
      const slot=beginLearningRun("fault");
      current.pending.fault=fault;busy=true;render();status("正在准备断层标注资料…");
      post("fault",{slot,plan:structuredClone(plan),fault});
    }catch(e){$("faultError").textContent=e.message}
  };
  $("faultDialog").showModal();
}
function drawFault(r){
  const area=el($("compare"),"div");
  el(area,"b",r.input.lineName+"　验证集 IoU "+(r.iou==null?"无正类":r.iou.toFixed(4)));
  area.classList.add("faultPanel");
  const panes=el(area,"div");panes.className="faultTriptych";
  function imagePane(title,values,paint){
    const box=el(panes,"div");el(box,"small",title);
    const canvas=el(box,"canvas");canvas.className="faultImage";canvas.width=r.width;canvas.height=r.height;
    const context=canvas.getContext("2d");
    if(values)values.forEach((v,i)=>{
      if(v<0)return;
      context.fillStyle=paint(v);context.fillRect(i%r.width,Math.floor(i/r.width),1,1);
    });
    return canvas;
  }
  imagePane("振幅",r.amplitude,v=>"rgb("+[v,v,v].join(",")+")");
  imagePane("标注",r.labels,v=>v?"#fff389":"#102749");
  const canvas=imagePane("预测",null);
  const ctx=canvas.getContext("2d"),stops=[[16,39,73],[55,159,160],[255,243,137]];
  r.preview.forEach((v,i)=>{
    if(v<0)return;
    const t=v/255*2,j=Math.min(1,Math.floor(t));
    ctx.fillStyle="rgb("+stops[j].map((a,k)=>Math.round(a+(stops[j+1][k]-a)*(t-j))).join(",")+")";
    ctx.fillRect(i%r.width,Math.floor(i/r.width),1,1);
  });
  const bar=el(panes.lastChild,"div");bar.className="faultLegend";
  for(const label of ["0","断层概率","1"])el(bar,"small",label);
  el(area,"small","第 1 幅验证剖面 / 共 "+r.count+" 幅　空白为无效单元");
  button(area,"导出验证集概率 NPZ",()=>post("save",{slot:r.slot,name:"fault.npz"}));
}
