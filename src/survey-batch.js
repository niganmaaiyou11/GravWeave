"use strict";
// Batch output is deliberately independent of the active line and the undo stack.
// A saved item is never scheduled by a retry, including after a partial export.
const GWSurveyBatch=(()=>{
  const flow=GWSurveyFlow, t=(a,b)=>document.documentElement.lang==="en"?b:a;
  const messages={
    queued:["排队","Queued"],running:["处理中","Running"],stopping:["停止中","Stopping"],
    cancelled:["已停止","Stopped"],saved:["已保存","Saved"],failed:["失败","Failed"],
    stale:["已过期","Stale"],blocked:["阻断","Blocked"],skipped:["已跳过","Skipped"],ready:["待导出","Ready"]
  };
  const allLines=()=>[p,...p.lines],epoch=()=>appJobQueue.workspaceEpoch;
  const maxPayloadChars=16000000;
  const fatalIoRe=/0x80070070|0x80070027|磁盘空间不足|导出会话已过期|输出目录已失效|ENOSPC|disk full/i;
  let current=null,busy=false,control=null,session=0;
  let renderedRun=null,renderedPanel=null,rowEls=new Map(),stopButton=null;
  const checked=new Set();
  function clearViewCache(){renderedRun=null;renderedPanel=null;rowEls.clear();stopButton=null}
  function reset(){
    session++;control?.abort();current=null;checked.clear();clearViewCache();
    if(typeof Continuation!=="undefined"&&typeof Continuation.clear==="function")Continuation.clear();
  }
  const yieldUi=()=>new Promise(ok=>setTimeout(ok,0));
  function inspect(line,row,cfg){
    const {key,op}=row;
    check(line,t("测线已移除","Survey line no longer exists"));
    check(line.obs?.[key],key==="grav"?t("缺重力数据","Missing gravity"):t("缺磁力数据","Missing magnetics"));
    const steps=cfg.source==="processed"?flow.active(line,key):[];
    if(cfg.type==="processed")check(steps.length,t("没有启用的处理步骤","No enabled processing step"));
    if(cfg.type==="batch"){
      const s=flow.input(line,key,cfg.source);flow.checkPlane(s,cfg.surface);
      steps.push(flow.step(key,op,cfg.dist,cfg.surface,cfg.alpha));
    }
    const model={...line,obs:{[key]:line.obs[key]},pipeline:steps};
    const output=processData(model)[key];
    if(line.terrainPlaceholder&&!line.obs[key].elevations&&output.level===undefined)output.knownSurface=false;
    const actual=output.knownSurface?cfg.vertical:"none";
    const log=steps.map((s,i)=>({...s,...output.diagnostics[i]}));
    check(!output.diagnostics.some(d=>d.converged===false),t("求解未收敛，请调整参数","Solver did not converge"));
    let body=formatProcessed(key,output,log,cfg.ext,line.lineName,actual);
    if(cfg.type==="raw"&&["csv","txt"].includes(cfg.ext))body=body.replace("处理值_","原始观测_");
    check(body.length<=maxPayloadChars,t("输出内容超过 16 MB 上限，请拆分测线或改用 DAT","Output exceeds 16 MB limit; split line or use DAT"));
    const sample=output.rows.slice(0,3).map(([x,v],i)=>[x,...(actual==="none"?[]:[output.heights[i]*(actual==="down"?-1:1)]),v].join("  ")).join("\n");
    const columns=["x (m)",...(actual==="none"?[]:[actual==="down"?"d ↓ (m)":"z ↑ (m)"]),(key==="grav"?"Δg":"ΔT")+" ("+output.unit+")"].join(" / ");
    return {body,sample,columns,count:output.rows.length,warning:output.knownSurface?"":t("高程未定义，仅两列","No defined height, two columns only")};
  }
  function makePlan(cfg){
    check(cfg.ids.length&&cfg.keys.length&&cfg.ops.length,t("请选择测线、通道及方向","Select lines, fields and directions"));
    if(cfg.type==="batch")flow.step(cfg.keys[0],cfg.ops[0],cfg.dist,cfg.surface,cfg.alpha);
    const linesById=new Map(allLines().map(l=>[l.id,l]));
    const rows=[],names=new Set(),seq=new Map();
    for(const id of cfg.ids){
      const line=linesById.get(id);
      check(line,t("测线已改变，请重新选择","Reselect the survey lines"));
      const title=(line.lineName||id).replace(/[^a-zA-Z0-9\u3400-\u9fff_-]+/g,"_").slice(0,48);
      const custom=cfg.overrides?.get(id);
      const options=custom?{...cfg,...custom}:cfg;
      for(const key of cfg.keys)for(const op of cfg.ops){
        const suffix=cfg.type==="batch"?options.source+"_"+options.surface+"_"+op+"_"+String(options.dist).replace("+","")+"m":cfg.type;
        const base="GW_"+title+"_"+key+"_"+suffix;
        let name=base+"."+cfg.ext,low=name.toLowerCase();
        if(names.has(low)){
          let n=seq.get(base.toLowerCase())||2;
          while(names.has((base+"_"+n+"."+cfg.ext).toLowerCase()))n++;
          seq.set(base.toLowerCase(),n+1);
          name=base+"_"+n+"."+cfg.ext;low=name.toLowerCase();
        }
        names.add(low);
        rows.push({id,key,op,name,options,title:line.lineName||id,status:"queued"});
      }
    }
    return {cfg,rows,epoch:epoch(),session,created:new Date().toLocaleTimeString(),elapsedMs:0,haltedReason:"",overwrite:"ask"};
  }
  const active=run=>run===current&&run.epoch===epoch()&&run.session===session&&p;
  const lookup=r=>allLines().find(l=>l.id===r.id);
  const stamp=(line,r)=>flow.fingerprint?flow.fingerprint(line,r.key):JSON.stringify([line.lineName,line.terrainPlaceholder,flow.stamp(line,r.key)]);
  function progressReporter(run,r){
    let last=0;
    return pct=>{
      if(!active(run)||r.status!=="running")return;
      const now=performance.now();
      const clamped=Number.isFinite(pct)?Math.max(0,Math.min(100,Math.round(pct))):0;
      if(clamped<100&&now-last<120)return;
      last=now;r.progress=clamped;paint();
    };
  }
  async function prepare(run,retry=false){
    if(busy||!active(run))return;
    busy=true;const cancel=control=new AbortController(),t0=performance.now();
    run.haltedReason="";
    const pending=run.rows.filter(r=>r.status!=="saved"&&(!retry||r.status!=="ready"));
    for(const r of pending){r.status="queued";r.reason="";r.progress=0;delete r.sample;delete r.columns;delete r.stamp}
    paint();
    try{
      for(let i=0;i<pending.length;i++){
        const r=pending[i];
        if(!active(run))break;
        if(cancel.signal.aborted){r.status="cancelled";continue}
        const line=lookup(r);
        r.status="running";r.progress=0;paint();
        try{
          check(line,t("测线已移除","Missing line"));
          r.stamp=stamp(line,r);
          let output;
          const compute=()=>{output=inspect(line,r,r.options)};
          const work=Continuation.prepare(compute,cancel.signal,progressReporter(run,r),perform=>appJobQueue.submit(r.name,64,cancel,perform));
          if(work){await work;compute()}
          if(!active(run))break;
          if(cancel.signal.aborted){r.status="cancelled";continue}
          if(!lookup(r)||stamp(lookup(r),r)!==r.stamp){r.status="stale";delete r.stamp;continue}
          const {body,...meta}=output;
          Object.assign(r,meta,{status:"ready",progress:100});
        }catch(e){r.status=cancel.signal.aborted?"cancelled":"blocked";r.reason=e.message;delete r.stamp}
        run.elapsedMs=Math.max(0,Math.round(performance.now()-t0));
        if(pending.length>1)await yieldUi();
      }
    }finally{
      for(const r of pending)if(["queued","running","stopping"].includes(r.status))r.status="cancelled";
      run.elapsedMs=Math.max(0,Math.round(performance.now()-t0));
      busy=false;control=null;paint();
    }
  }
  async function write(run){
    if(busy||!active(run))return;
    if(!run.rows.some(r=>r.status==="ready")){paint();return}
    busy=true;
    const cancel=control=new AbortController(),t0=performance.now();
    run.haltedReason="";
    let ticket;
    try{
      paint();
      ticket=await send("batchChoose",{});
      if(!ticket)return;
      let lastYield=performance.now();
      for(const r of run.rows){
        if(r.status!=="ready")continue;
        if(!active(run)||cancel.signal.aborted)break;
        const line=lookup(r);
        if(!line||stamp(line,r)!==r.stamp){r.status="stale";delete r.stamp;paint();if(performance.now()-lastYield>=16){await yieldUi();lastYield=performance.now()}continue}
        r.status="running";r.progress=0;paint();
        try{
          let output;const compute=()=>{output=inspect(line,r,r.options)};
          const work=Continuation.prepare(compute,cancel.signal,progressReporter(run,r),perform=>appJobQueue.submit(r.name,64,cancel,perform));
          if(work){await work;compute()}
          if(!active(run)||cancel.signal.aborted){r.status="cancelled";break}
          if(!lookup(r)||stamp(lookup(r),r)!==r.stamp){r.status="stale";delete r.stamp;paint();if(performance.now()-lastYield>=16){await yieldUi();lastYield=performance.now()}continue}
          const reply=await send("batchSave",{ticket,name:r.name,data:output.body,overwrite:run.overwrite||"ask"});
          output=null;
          check(["saved","skipped","cancelled"].includes(reply?.status),t("写入没有确认","Write not confirmed"));
          Object.assign(r,reply,{progress:reply.status==="saved"?100:0});
          if(reply.status==="saved")delete r.stamp;
          if(reply.status==="cancelled")cancel.abort();
        }catch(e){
          const msg=e?.message||String(e);
          r.status=cancel.signal.aborted?"cancelled":"failed";
          r.reason=msg;
          if(!cancel.signal.aborted&&fatalIoRe.test(msg)){
            run.haltedReason=msg;
            run.elapsedMs=Math.max(0,Math.round(performance.now()-t0));
            paint();
            break;
          }
        }
        run.elapsedMs=Math.max(0,Math.round(performance.now()-t0));
        paint();
        if(!cancel.signal.aborted&&performance.now()-lastYield>=16){await yieldUi();lastYield=performance.now()}
      }
    }catch(e){reportFailure(e)}
    finally{
      if(ticket)await send("batchEnd",{ticket}).catch(reportFailure);
      if(cancel.signal.aborted)for(const r of run.rows)if(["ready","stopping"].includes(r.status))r.status="cancelled";
      run.elapsedMs=Math.max(0,Math.round(performance.now()-t0));
      busy=false;control=null;paint();
    }
  }
  function stop(){
    if(!control)return;
    for(const r of current?.rows||[])if(r.status==="running")r.status="stopping";
    control.abort();paint();
  }
  const el=(root,tag,text,cls)=>{
    const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;root.append(n);return n;
  };
  function syncRow(r,entry){
    const pct=r.status==="running"&&r.progress>0?" "+r.progress+"%":"";
    const statusText=t(...messages[r.status])+pct;
    const noteText=r.reason||r.warning||"";
    const metaText=r.columns?r.columns+"　"+r.count+t(" 行"," rows"):"";
    const sampleText=r.sample||"";
    const pathText=r.path||"";
    const shaText=r.sha256?"SHA-256 "+r.sha256:"";
    const sig=r.status+"|"+statusText+"|"+noteText+"|"+metaText+"|"+sampleText+"|"+pathText+"|"+shaText;
    if(entry.sig===sig)return;
    entry.sig=sig;
    entry.badge.textContent=statusText;
    entry.badge.className=r.status;
    entry.note.hidden=!noteText;
    entry.note.textContent=noteText;
    entry.meta.hidden=!metaText;
    entry.meta.textContent=metaText;
    entry.pre.hidden=!sampleText;
    entry.pre.textContent=sampleText;
    entry.pathEl.hidden=!pathText;
    entry.pathEl.textContent=pathText;
    entry.shaEl.hidden=!shaText;
    entry.shaEl.textContent=shaText;
  }
  function paint(){
    const run=current,panel=$("batchRows");
    if(!run||!panel||!$("dialog").open)return;
    if(renderedRun!==run||renderedPanel!==panel){
      renderedRun=run;renderedPanel=panel;rowEls=new Map();stopButton=null;
      const frag=document.createDocumentFragment();
      for(const r of run.rows){
        const details=document.createElement("details"),header=el(details,"summary");
        const titleEl=el(header,"span",r.title),codeEl=el(header,"code",r.name);
        const badge=el(header,"b",t(...messages[r.status]),r.status);
        let override=null;
        if(r.options!==run.cfg){
          const o=r.options;
          override=el(details,"p",t("本行参数","Line override")+"　"+(o.surface==="fft"?"FFT":t("沿地形","Drape"))+"　"+o.dist+" m　α "+o.alpha);
        }
        const note=el(details,"div",null,"batchWarning");note.hidden=true;
        const meta=el(details,"p",null);meta.hidden=true;
        const pre=el(details,"pre",null);pre.hidden=true;
        const pathEl=el(details,"p",null);pathEl.hidden=true;
        const shaEl=el(details,"code",null);shaEl.hidden=true;
        const entry={details,titleEl,codeEl,badge,override,note,meta,pre,pathEl,shaEl,sig:""};
        syncRow(r,entry);
        rowEls.set(r,entry);
        frag.append(details);
      }
      panel.replaceChildren(frag);
      if(panel.firstElementChild)panel.firstElementChild.open=true;
    }else{
      for(const r of run.rows){
        const entry=rowEls.get(r);
        if(entry)syncRow(r,entry);
      }
    }
    let complete=0,ready=0;
    for(const r of run.rows){
      if(r.status==="saved")complete++;
      if(r.status==="ready")ready++;
    }
    const elapsed=run.elapsedMs?("　"+(run.elapsedMs/1000).toFixed(run.elapsedMs>=10000?1:2)+" s"):"";
    const halt=run.haltedReason?("　"+t("已暂停：","Paused: ")+run.haltedReason):"";
    $("batchSummary").textContent=run.created+"　"+run.rows.length+t(" 项"," items")+"　"+t("通过预检 ","Ready ")+ready+
      "　"+t("已写入 ","Saved ")+complete+"　"+t("未通过或待处理 ","Other ")+(run.rows.length-complete-ready)+elapsed+halt;
    const controls=$("batchActions");
    if(busy){
      if(!stopButton||stopButton.parentNode!==controls){
        controls.replaceChildren();
        stopButton=mkButton(t("停止","Stop"),stop);
        controls.append(stopButton);
      }
      stopButton.disabled=!!control?.signal.aborted;
    }else{
      stopButton=null;
      controls.replaceChildren();
      if(complete)controls.append(mkButton(t("打开输出目录","Open output folder"),()=>send("batchLocate",{}).catch(reportFailure)));
      if(run.rows.length>ready+complete)controls.append(mkButton(t("仅重试未完成项","Retry unfinished"),()=>prepare(run,true)));
      if(ready){
        const policy=document.createElement("select");
        policy.id="batchOverwrite";
        policy.setAttribute("aria-label",t("同名文件策略","Existing file policy"));
        policy.style.cssText="width:auto;min-width:112px;height:30px";
        for(const [v,label] of [["ask",t("覆盖时询问","Ask on conflict")],["overwrite",t("全部覆盖","Overwrite all")],["skip",t("全部跳过","Skip existing")]])
          policy.add(new Option(label,v));
        policy.value=run.overwrite||"ask";
        policy.onchange=()=>{run.overwrite=policy.value};
        controls.append(policy);
        const writeBtn=mkButton(t("仅导出通过的 ","Export ready files: ")+ready+t(" 项",""),()=>write(run));
        writeBtn.id="batchWrite";writeBtn.className="primary";controls.append(writeBtn);
      }
      controls.append(mkButton(t("返回参数","Parameters"),()=>open(run.cfg.type,run.cfg)));
    }
  }
  function history(){
    if(!current||!active(current)){toast(t("没有本工区的批量运行记录","No batch record for this workspace"));return}
    clearViewCache();
    const c=current.cfg;
    dialog(t("运行记录 / 批次预检","Run history / Batch review"),
      '<p id="batchSource"></p><p id="batchSummary" role="status"></p><div id="batchRows"></div><div id="batchActions" class="row"></div>',null,null,true);
    $("batchSource").textContent=[c.source==="raw"?t("原始观测","Raw observations"):t("当前处理链","Processed"),c.type==="batch"?((c.surface==="drape"?t("沿地形","Drape"):"FFT")+"　"+c.dist+" m　α "+c.alpha):"",c.ext.toUpperCase()].filter(Boolean).join("　/　");
    paint();
  }
  function open(type="batch",prev=null){
    if(busy)return history();
    const titles={raw:t("原始观测","Original data"),processed:t("处理结果","Processed"),batch:t("批量延拓","Continuation"),models:t("正反演结果","Models"),figures:t("图件与报告","Figures")};
    const screen=GWWorkspaceView.active();
    if(type==="auto"){
      if(screen!=="profile"||view==="res"||view==="grid")type="models";
      else if(activeStage===4)type="figures";
      else if(displayLayer&&keys().some(k=>processed[k]?.previous))type="processed";
      else type=activeStage===0||activeStage===1?"raw":"models";
    }
    dialog(t("导出中心","Export center"),'<div class="batchTabs row" id="batchTabs"></div><div id="batchForm"></div>',null,null,true);
    for(const [id,name] of Object.entries(titles)){
      const b=mkButton(name,()=>open(id));b.dataset.batchTab=id;b.classList.toggle("on",id===type);$("batchTabs").append(b);
    }
    const form=$("batchForm");
    if(type==="models"||type==="figures"){
      const toAction=(title,action)=>mkButton(title,()=>{$("dialog").close();Promise.resolve(action()).catch(reportFailure)});
      el(form,"p",(p.lineName||p.id)+" / "+keys().map(k=>units[k]).join(" + ")+" / "+t("当前视图","Active view")+" "+(screen==="profile"?view:screen));
      if(screen==="map"){
        if(p.plane){
          el(form,"p",p.plane.nx+" × "+p.plane.ny+"　"+(p.plane.unit||""));
          form.append(toAction(t("平面成果导出","Export grid results"),planeExport));
        }else el(form,"p",t("当前地图没有规则网格，先选择平面网格化。","Grid the map before exporting a regular grid."));
      }
      if(p.imaging){
        el(form,"p",t("成像模型","Inversion model")+"　"+p.imaging.cfg.channels.join(" + ")+(p.imaging.stale?t("　输入已更改，需复核"," · Changed input"):""));
        form.append(toAction(t("反演体元 CSV","Inversion cells CSV"),exportCells),toAction(t("成像剖面 PNG","Imaging PNG"),imagePng));
      }
      if(type==="models"){
        form.append(GWCommandUI.button("inversion.results.dat"));
        form.append(toAction(view==="grid"?t("全剖面 DAT","Profile grid DAT"):t("正演测点 DAT","Forward stations DAT"),()=>save("dat")),
          toAction(t("正演地形线 CSV","Forward profile CSV"),()=>save("csv")));
        if(keys().some(k=>profile.delta[k]))form.append(toAction(t("残差 CSV","Residuals CSV"),()=>save("csv",true)));
        for(const id of ["layout.figures.dxf","layout.data.grid","layout.data.table"]){
          if(screen==="map"&&id==="layout.data.grid")continue;
          form.append(GWCommandUI.button(id));
        }
      }else{
        form.append(toAction(t("剖面图 PNG","Profile PNG"),()=>save("png")));
        for(const id of ["layout.figures.svg","layout.figures.pdf","layout.reports.report","layout.reports.atlas","layout.reports.bundle","layout.page.edit","file.output.folder"])form.append(GWCommandUI.button(id));
      }
      for(const b of form.querySelectorAll("[data-command]"))b.addEventListener("click",()=>{$("dialog").close()},{capture:true});
      return;
    }
    const isBatch=type==="batch";
    const configs=el(form,"div",null,"formgrid");
    function select(title,name,options,init){
      const node=el(el(configs,"label",title),"select");node.id=name;
      for(const [v,caption] of options)node.add(new Option(caption,v));
      node.value=init;return node;
    }
    function input(title,name,value){
      const n=el(el(configs,"label",title),"input");n.type="number";n.step="any";n.value=value;n.id=name;return n;
    }
    function option(root,name,caption,initial){
      const label=el(root,"label"),n=el(label,"input");n.type="checkbox";n.checked=initial;n.value=name;
      label.append(document.createTextNode(caption));return n;
    }
    const source=isBatch?select(t("输入","Source"),"batchOrigin",[["processed",t("当前处理链","Processed")],["raw",titles.raw]],prev?.source||"processed"):null;
    const surface=isBatch?select(t("观测面","Surface"),"batchSurface",[["drape",t("沿地形","Drape")],["fft",t("水平 FFT","Horizontal FFT")]],prev?.surface||"drape"):null;
    const dist=isBatch?input(t("距离 / m","Distance / m"),"batchDist",prev?.dist??50):null;
    const alpha=isBatch?input(t("下延阻尼 α","Damping α"),"batchAlpha",prev?.alpha??gwLoadSettings().defaultDownAlpha):null;
    const ext=select(t("文件格式","Format"),"batchExt",["dat","csv","txt","json"].map(v=>[v,v.toUpperCase()]),prev?.ext||"dat");
    const vertical=select(t("垂向坐标","Vertical coordinate"),"batchZ",[["down",t("深度 d 向下为正","Depth d (down)")],["up",t("高程 z 向上为正","Elevation z (up)")],["none",t("两列 x、异常值","Two columns")]],prev?.vertical||"down");
    const options=el(form,"div",null,"batchOptions");
    const selected=prev?.keys||keys();
    const fields=["grav","mag"].map(k=>option(options,k,(k==="grav"?t("重力","Gravity"):t("磁力","Magnetics"))+" ("+units[k]+")",selected.includes(k)));
    const directions=isBatch?["up","down"].map(op=>option(options,op,op==="up"?t("上延","Up"):t("下延","Down"),prev?.ops?.includes(op)??true)):[];
    const lines=allLines(),lineBox=el(form,"div",null,"batchLines");
    const liveIds=new Set(lines.map(l=>l.id));
    for(const id of checked)if(!liveIds.has(id))checked.delete(id);
    const boxes=lines.map(l=>option(lineBox,l.id,l.lineName||l.id,prev?prev.ids.includes(l.id):isBatch?(!checked.size||checked.has(l.id)):l.id===p.id));
    const overrides=new Map();
    if(isBatch){
      const panel=el(form,"details");panel.id="perLine";
      el(panel,"summary",t("逐线覆盖参数（留空使用上方模板）","Line overrides (blank uses the template)"));
      const table=el(panel,"table"),head=el(table,"tr");
      for(const h of [t("测线","Line"),t("距离 / m","Distance / m"),"α",t("观测面","Surface")])el(head,"th",h);
      lines.forEach((l,i)=>{
        const row=el(table,"tr"),old=prev?.overrides?.get(l.id);
        el(row,"td",l.lineName||l.id);
        const cell=(name,v)=>{
          const field=el(el(row,"td"),"input");
          field.type="number";field.step="any";field.placeholder=t("模板","Default");
          field.value=v??"";field.setAttribute("aria-label",(l.lineName||l.id)+" "+name);
          return field;
        };
        const d=cell("m",old?.dist),a=cell("α",old?.alpha),s=el(el(row,"td"),"select");
        s.setAttribute("aria-label",(l.lineName||l.id)+" "+t("观测面","Surface"));
        for(const [v,name] of [["",t("模板","Default")],["drape",t("沿地形","Drape")],["fft","FFT"]])s.add(new Option(name,v));
        s.value=old?.surface||"";
        overrides.set(l.id,{d,a,s,row});
        const toggle=()=>{row.hidden=!boxes[i].checked};boxes[i].onchange=toggle;toggle();
      });
      panel.append(mkButton(t("恢复整批模板","Use template for all"),()=>{
        for(const {d,a,s} of overrides.values())d.value=a.value=s.value="";
        checkZ();
      }));
    }
    const read=list=>list.filter(n=>n.checked).map(n=>n.value);
    const warning=el(form,"p",null,"batchWarning");
    function checkZ(){
      const planar=isBatch&&surface.value==="fft";
      const unknown=lines.some((l,i)=>boxes[i].checked&&read(fields).some(k=>{
        const obs=l.obs?.[k];if(!obs?.rows?.length)return false;
        if(l.terrainPlaceholder&&!obs.elevations)return true;
        const steps=(type==="processed"||source?.value==="processed")?flow.active(l,k):[];
        if(steps.some(s=>s.op==="levelLine"))return false;
        const override=overrides.get(l.id)?.s.value;
        if(!(override?override==="fft":planar)&&!steps.some(s=>["up","down"].includes(s.op)&&s.surface!=="drape"))return false;
        const start=observationZ(l,k,obs.rows[0][0]);
        return obs.rows.some(([x])=>Math.abs(observationZ(l,k,x)-start)>1e-6);
      }));
      const force=unknown&&(planar||!isBatch||lines.some((line,i)=>boxes[i].checked&&overrides.get(line.id)?.s.value==="fft"));
      vertical.options[0].disabled=vertical.options[1].disabled=force;
      if(force)vertical.value="none";
      warning.textContent=force?t("部分测线高程未定义或起伏面直接 FFT，本次仅输出里程和场值。","Height is undefined or FFT assumes a level surface. Only distance and field will be written."):
        t("请核对已加载的测线。预检不会写文件，单击文件名可查看前三行。","Check loaded lines. Preview only. Expand a file to inspect its first three rows.");
    }
    form.onchange=checkZ;checkZ();
    const go=mkButton(t("预检与预览","Validate and preview"),()=>{
      try{
        const cfg={ids:read(boxes),keys:read(fields),ops:isBatch?read(directions):[type],source:source?.value||type,
          surface:surface?.value,dist:Number(dist?.value),alpha:Number(alpha?.value),ext:ext.value,vertical:vertical.value,type};
        const custom=new Map();
        for(const id of cfg.ids)if(overrides.has(id)){
          const {d,a,s}=overrides.get(id);
          // Store only explicit fields so editing the template after a preview still works.
          if(d.validity.badInput||a.validity.badInput)throw Error(id+t(" 的参数不是有效数字"," has an invalid number"));
          const override={};
          if(d.value!=="")override.dist=Number(d.value);
          if(a.value!=="")override.alpha=Number(a.value);
          if(s.value)override.surface=s.value;
          if(Object.keys(override).length)custom.set(id,override);
        }
        cfg.overrides=custom;
        const run=makePlan(cfg);
        if(isBatch){checked.clear();for(const id of run.cfg.ids)checked.add(id)}
        current=run;history();prepare(run);
      }catch(e){$("dialogError").textContent=e.message}
    });
    if(isBatch){
      const key="gw.batch.template.v1";
      form.append(mkButton(t("保存通用参数","Save defaults"),()=>{
        const settings={dist:Number(dist.value),alpha:Number(alpha.value),source:source.value,surface:surface.value,
          ext:ext.value,vertical:vertical.value,keys:read(fields),ops:read(directions)};
        check(settings.keys.length&&settings.ops.length,t("请选择通道与方向","Choose fields and directions"));
        flow.step(settings.keys[0],"down",settings.dist,settings.surface,settings.alpha);
        localStorage.setItem(key,JSON.stringify(settings));
        toast(t("已保存，不含测线和逐线覆盖参数","Saved without lines or overrides"));
      }),mkButton(t("读取通用参数","Load defaults"),()=>{
        const preset=JSON.parse(localStorage.getItem(key)||"null");
        check(preset&&Array.isArray(preset.keys)&&Array.isArray(preset.ops),t("没有已保存的参数","No saved defaults"));
        for(const [control,value] of [[source,preset.source],[surface,preset.surface],[ext,preset.ext],[vertical,preset.vertical],[dist,preset.dist],[alpha,preset.alpha]])control.value=value;
        for(const field of fields)field.checked=preset.keys.includes(field.value);
        for(const dir of directions)dir.checked=preset.ops.includes(dir.value);
        checkZ();
      }));
    }
    go.id="batchCheck";go.className="primary";form.append(go);
    if(current)form.append(mkButton(t("上次运行","Previous run"),history));
  }
  return {open,history,reset,checked};
})();
