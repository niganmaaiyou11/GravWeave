"use strict";
// Only profile preferences travel with a line. Camera and panel geometry stay local.
const GWWorkspaceView=(()=>{
  const states=new Map(), tr=(a,b)=>document.documentElement.lang==="en"?b:a;
  let activePanel=()=>"profile",pendingCamera=null,showLayers=false;
  function attach(select,getActive){switchView=select;activePanel=getActive}
  const choices=new Map(), signatures=new WeakMap();
  function reset(){choices.clear();states.clear();pendingCamera=null;showLayers=false;renderVolume?.resetLine?.()}
  // Reject stale step numbers after edits, including changes to upstream branches.
  function signature(data){
    if(!signatures.has(data))signatures.set(data,JSON.stringify(data.curves.map(c=>
      [c.index,c.parent.index,c.unit,Object.entries(c.step).filter(([k])=>k!=="displayName").sort(([a],[b])=>a.localeCompare(b,"en"))])));
    return signatures.get(data);
  }
  function preferences(line){
    if(!choices.has(line.id)){
      const saved=line.profileView?.version===1?line.profileView.curves:null;
      choices.set(line.id,{grav:saved?.grav,mag:saved?.mag});
    }
    return choices.get(line.id);
  }
  function snapshotSelection(data,main,others){return {signature:signature(data),main,others}}
  function selectCurves(key,data,main,others){
    preferences(p)[key]=main?{signature:signature(data),main:main.index??-1,others:others.map(c=>c.index??-1)}:undefined;
  }
  function curves(key,data){
    const pref=preferences(p)[key];
    if(!pref)return null;
    const available=new Map(data.curves.map(c=>[c.index,c]));
    available.set(-1,data.original);
    const main=available.get(pref.main),ids=pref.others;
    if(main&&Array.isArray(ids)&&ids.length<=4&&new Set(ids).size===ids.length&&
       ids.every(id=>id!==pref.main&&available.get(id)?.unit===main.unit)&&pref.signature===signature(data)){
      return {main,others:ids.map(id=>available.get(id))};
    }
    selectCurves(key,data,null);
    return null;
  }
  function profileFor(line){
    const state=line===p?{mode,linesOnly,displayLayer}:states.get(line.id);
    if(!state)return line.profileView;
    const selection=preferences(line);
    return {version:1,...(selection.grav||selection.mag?{curves:{...selection}}:{}),mode:state.mode,linesOnly:state.linesOnly,source:state.displayLayer?"data":"model"};
  }
  function restoreProfile(line){
    const v=line.profileView;
    const valid=v?.version===1&&["g","m","both"].includes(v.mode)&&
      typeof v.linesOnly==="boolean"&&["data","model"].includes(v.source);
    const available=["grav","mag"].filter(k=>line.obs[k]);
    const enabled=available.filter(k=>line.pipeline.some(s=>s.enabled&&s.key===k));
    // Older processed surveys with no model otherwise reopen as a flat zero line.
    displayLayer=valid?v.source==="data"&&available.length>0:!line.bodies.length&&enabled.length>0;
    linesOnly=valid&&v.linesOnly;
    if(valid)mode=v.mode;
    else if(displayLayer)mode=enabled.length===2?"both":enabled[0]==="grav"?"g":"m";
    view="profile";
  }
  function save(){
    states.set(p.id,{panel:activePanel(),domain:domain?.slice(),zScale:clone(zScale),selected,mode,view,displayLayer,linesOnly,activeStage,
      camera:renderVolume?.capture?.(p.id)||pendingCamera,collapsed:[...foldedGroups],sheet,drawer:!$("drawer").hidden,
      planeDisplay,planeLines,planeRelief,visible:{...visible},track:$("surveyLayer")?.value});
  }
  function restore(){
    const saved=states.get(p.id);
    restorePlaneView();
    if(!saved){
      restoreProfile(p);
      setStage(displayLayer?1:2);
      redrawAux();refresh();return;
    }
    const [lo,hi]=extent;
    if(saved.domain){
      const a=Math.max(lo,saved.domain[0]),b=Math.min(hi,saved.domain[1]);
      domain=b>a?[a,b]:[lo,hi];
    }
    zScale=saved.zScale;mode=saved.mode;view=saved.view;
    selected=Math.max(0,Math.min(saved.selected,p.bodies.length-1));
    displayLayer=saved.displayLayer;linesOnly=saved.linesOnly;
    foldedGroups.clear();for(const item of saved.collapsed)foldedGroups.add(item);
    Object.assign(visible,saved.visible);
    sheet=saved.sheet;$("drawer").hidden=!saved.drawer;
    planeLines=saved.planeLines;planeRelief=saved.planeRelief;
    if(p.plane&&(saved.planeDisplay!=="power"||p.plane.power))planeDisplay=saved.planeDisplay;
    if(saved.track&&$("surveyLayer"))$("surveyLayer").value=saved.track;
    pendingCamera=saved.camera;
    setStage(saved.activeStage);
    switchView(saved.panel);
    buildPanel();refresh();
  }
  function restoreCamera(){
    if(pendingCamera){renderVolume.restore(pendingCamera);pendingCamera=null}
  }
  function context(anchor,id){
    const items=["processing.profile.up","processing.profile.down","view.workspace.profile","layout.data.profile","processing.pipeline.batch"];
    menu(anchor,items.map(k=>["blank",GWCommands.text(k,document.documentElement.lang==="en"),"",()=>{
      if(k==="processing.pipeline.batch"){
        GWSurveyBatch.open("batch",{ids:[id],keys:keys(),ops:["up","down"]});return;
      }
      if(id!==p.id)activateLine(id);
      if(id===p.id)runCommand(k);
    }]));
    const caption=document.createElement("strong");
    caption.textContent=tr("测线　","Line  ")+[p,...p.lines].find(s=>s.id===id)?.lineName;
    $("menu").prepend(caption);
  }
  function render(tree){
    const group=document.createElement("details");group.className="lineScope";
    group.open=!foldedGroups.has("scope")&&!!p.lines.length;
    group.ontoggle=()=>{if(group.isConnected&&p.lines.length)group.open?foldedGroups.delete("scope"):foldedGroups.add("scope")};
    const title=document.createElement("summary");title.textContent=tr("工区资料 / 本视图","Workspace / layers");
    group.append(title);tree.append(group);
    const bar=document.createElement("div");bar.className="row";
    function drawBody(){
      group.replaceChildren(title,bar);bar.replaceChildren();
      for(const [id,text] of [[false,tr("测线","Lines")],[true,tr("剖面图层","Profile layers")]]){
        const b=mkButton(text,()=>{showLayers=id;drawBody()});b.classList.toggle("on",showLayers===id);bar.append(b);
      }
      const list=document.createElement("div");list.className="scopeList";group.append(list);
      if(showLayers){
        for(const [key,zh,en] of [["model","构造模型","Structures"],["observed","观测点","Observations"],["contours","等值线","Contours"],["geometry","单元边界","Body outlines"]]){
          const label=document.createElement("label"),box=document.createElement("input");
          box.type="checkbox";box.checked=visible[key];box.onchange=()=>{visible[key]=box.checked;if(!visible.model)setTool("read");draw()};
          label.append(box,tr(zh,en));list.append(label);
        }
        return;
      }
      const batch=mkButton("",()=>runCommand("processing.pipeline.batch"),"stack");
      const actions=document.createElement("div");actions.className="profileActions";
      const selection=()=>[p,...p.lines].filter(l=>GWSurveyBatch.checked.has(l.id));
      const common=(selected,type)=>["grav","mag"].filter(k=>selected.every(l=>l.obs[k]&&
        (type!=="processed"||l.pipeline?.some(s=>s.enabled&&s.key===k))));
      function openSelected(type){
        const selected=selection(),keys=common(selected,type);
        check(selected.length&&keys.length,tr("没有共同的可用通道","No common fields"));
        GWSurveyBatch.open(type,{keys,ids:selected.map(l=>l.id),ops:["up","down"]});
      }
      const raw=mkButton(tr("导出原场","Raw data"),()=>openSelected("raw"));
      const results=mkButton(tr("导出结果","Processed"),()=>openSelected("processed"));
      const info=document.createElement("small");
      const selectAll=mkButton("",()=>{
        const all=[p,...p.lines],reset=all.every(l=>GWSurveyBatch.checked.has(l.id));
        GWSurveyBatch.checked.clear();
        if(!reset)for(const l of all)GWSurveyBatch.checked.add(l.id);
        drawBody();
      });
      actions.append(selectAll,batch,raw,results);
      const count=()=>{
        const selected=selection(),n=selected.length,fields=n?common(selected,"raw"):[];
        selectAll.textContent=n===p.lines.length+1?tr("清空选择","Clear"):tr("全选","All");
        batch.lastChild.textContent=n?tr("批量延拓","Run batch")+" ("+n+")":tr("选择批次…","Select batch…");
        batch.hidden=n>0&&!fields.length;raw.hidden=!fields.length;
        results.hidden=!n||!common(selected,"processed").length;
        batch.onclick=()=>n?openSelected("batch"):runCommand("processing.pipeline.batch");
        info.textContent=n?tr("已选 ","Selected ")+n+" · "+(fields.map(k=>k==="grav"?tr("重力","Gravity"):tr("磁力","Magnetics")).join(" + ")||tr("无共同通道","No common fields")):"";
      };
      for(const line of [p,...p.lines]){
        const row=document.createElement("div");row.className="row";
        const box=document.createElement("input");box.type="checkbox";box.checked=GWSurveyBatch.checked.has(line.id);
        box.setAttribute("aria-label",tr("批量选择 ","Select for batch ")+line.lineName);
        box.onchange=()=>{if(box.checked)GWSurveyBatch.checked.add(line.id);else GWSurveyBatch.checked.delete(line.id);count()};
        const b=mkButton(line.lineName||line.id,()=>activateLine(line.id));
        b.title=line.lineName||line.id;b.dataset.lineId=line.id;b.classList.toggle("on",line.id===p.id);
        b.oncontextmenu=e=>{e.preventDefault();context(b,line.id)};
        b.onkeydown=e=>{if(e.key==="F10"&&e.shiftKey){e.preventDefault();context(b,line.id)}};
        row.append(box,b);list.append(row);
      }
      count();group.append(info,actions);
    }
    drawBody();
  }
  return {attach,reset,snapshotSelection,curves,selectCurves,save,restore,restoreCamera,profileFor,restoreProfile,render,active:()=>activePanel()};
})();
