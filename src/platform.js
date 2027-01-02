"use strict";
Object.assign(icons,{
 geometryLock:"M10 19H3V5h14v5M2 3h3v3H2zM13 14h9v7h-9zM15 14v-2a2.5 2.5 0 0 1 5 0v2",
 propertyLock:"M2 6h20M6 3v6M2 13h8M8 10v6M2 20h8M13 14h9v7h-9zM15 14v-2a2.5 2.5 0 0 1 5 0v2",
 bounds:"M4 4h16M4 20h16M12 7v10M9 10l3-3 3 3M9 14l3 3 3-3",
 lock:"M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3",
 unlock:"M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0",
 play:"M6 3l14 9-14 9z", pin:"M12 21S5 14 5 8a7 7 0 1 1 14 0c0 6-7 13-7 13M14 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0"
});
let panelWeights={grav:1,mag:1,model:1};
const stages=["数据","处理","建模","反演","成图"];
let switchView=()=>{}, inversion=null, clipboardBody=null;
const layerKeys=()=>["grav","mag"].filter(k=>p.obs[k]);
const mkButton=(text,action,ico="")=>{
  const button=document.createElement("button");
  if(ico)button.innerHTML=icon(ico);
  button.append(document.createTextNode(text));
  button.onclick=()=>{try{action();}catch(e){toast(e.message);}};
  return button;
};
function fieldsDialog(title,defs,apply,ok="应用"){
  const html=defs.map(([label,v,options],i)=>{
    const id="arg"+i;
    if(Array.isArray(options))return '<label>'+label+'<select id="'+id+'">'+options.map(([key,n])=>'<option value="'+textEscape(key)+'" '+(v===key?"selected":"")+'>'+textEscape(n)+'</option>').join("")+'</select></label>';
    return '<label>'+label+'<input id="'+id+'" type="'+(options||"number")+'" step="any" value="'+textEscape(v)+'"></label>';
  }).join("");
  dialog(title,'<div class="formgrid">'+html+'</div>',ok,()=>apply(defs.map((d,i)=>d[2]?$("arg"+i).value:numeric($("arg"+i).value))));
}
function addInput(parent,title,value,handler,options){
  const label=document.createElement("label");label.textContent=title;
  const el=document.createElement(options?"select":"input");
  if(options)for(const [id,name] of options)el.add(new Option(name,id));
  else {el.type="number";el.step="any";}
  el.value=value;
  el.onchange=()=>{try{handler(options?el.value:numeric(el.value));}
    catch(e){toast(e.message);el.value=value;}};
  el.onkeydown=e=>{if(e.key==="Enter")el.blur();};
  el.onwheel=e=>{if(e.shiftKey&&!options){
    e.preventDefault();el.value=fmt(numeric(el.value)+(e.deltaY<0?1:-1)*(Math.abs(value)>1?1:.001),6);el.onchange();
  }};
  label.append(el);parent.append(label);return el;
}
const foldedGroups=new Set();
function propertyGroup(parent,name){
  const group=document.createElement("details"),heading=document.createElement("summary");
  group.open=!foldedGroups.has(name);
  group.ontoggle=()=>{if(group.isConnected)group.open?foldedGroups.delete(name):foldedGroups.add(name);};
  heading.textContent=name;group.append(heading);parent.append(group);
  const rows=document.createElement("div");rows.className="formgrid";group.append(rows);return rows;
}
function propertyDrag(input,body,key){
  const handle=document.createElement("span");
  handle.className="scrub";handle.textContent=props[key];
  handle.title="拖动调整，Shift 精调，松开提交一次修改";
  input.parentElement.firstChild.replaceWith(handle);
  const suffix=document.createElement("small");
  suffix.textContent=({rho:"kg/m³",M:"A/m",chi:"SI"})[key];
  input.after(suffix);input.setAttribute("aria-label",props[key]);
  handle.onpointerdown=e=>{
    if(e.button!==0)return;
    e.preventDefault();handle.setPointerCapture(e.pointerId);
    const source=p,initial=body[key],idx=selected;
    let value=initial;
    handle.onpointermove=ev=>{
      if(source!==p||selected!==idx)return;
      const step=key==="rho"?1:key==="M"?.001:.00001;
      value=+(initial+(ev.clientX-e.clientX)*step*(ev.shiftKey?.1:1)).toFixed(8);
      input.value=value;
      if(view==="grid")return;
      const original=profile;
      try{
        body[key]=value;
        computeProfile();draw();
      }finally{body[key]=initial;profile=original;}
    };
    const finish=commit=>{
      handle.onpointermove=handle.onpointerup=handle.onlostpointercapture=null;
      if(commit&&source===p&&selected===idx&&value!==initial)input.onchange();
      else{input.value=initial;draw();}
    };
    handle.onpointerup=()=>finish(true);
    handle.onlostpointercapture=()=>finish(false);
  };
}
function inspector(){
  const panel=$("inspect"),b=p.bodies[selected];
  panel.innerHTML="<h2>属性检视器</h2>";
  if(!b){panel.append("请绘制或选择一个单元");return;}
  const title=document.createElement("div");title.className="object";
  title.textContent=(selected+1)+"　"+b.name;
  panel.append(title);
  const [xmin,xmax]=limits(b.points.map(pt=>pt[0]));
  const [zmin,zmax]=limits(b.points.map(pt=>pt[1]));
  const detail=document.createElement("p");
  detail.className="dimensions";
  detail.textContent=fmt(xmax-xmin,1)+" × "+fmt(zmax-zmin,1)+" m　"+fmt(Math.abs(ringArea(b.points)),1)+" m²　"+b.points.length+(document.documentElement.lang==="en"?" vertices":" 顶点");
  panel.append(detail);
  const box=propertyGroup(panel,"基础物性");
  const set=(key,v)=>change(q=>q.bodies[selected][key]=v,"更新 "+b.name);
  for(const k of propertyKeys())propertyDrag(addInput(box,props[k],b[k],v=>set(k,v)),b,k);
  const shape=propertyGroup(panel,"走向与显示");
  addInput(shape,"走向模型",b.half?"finite":"infinite",v=>set("half",v==="finite"?[250,250]:null),[["infinite","2D 无限"],["finite","2.5D 有限"]]);
  addInput(shape,"地质花纹",b.pattern||"",v=>set("pattern",v),[["","纯色"],["sand","砂岩点纹"],["lime","灰岩砖纹"],["granite","花岗岩十字"],["fault","角砾纹"]]);
  if(b.half)for(let i=0;i<2;i++)addInput(shape,"走向半长 Y"+(i+1)+" (m)",b.half[i],v=>change(q=>q.bodies[selected].half[i]=v,"有限走向更新"));
  const actionBar=document.createElement("div");actionBar.className="row actionrow";
  actionBar.append(mkButton(b.lockGeom?"解除锁定":"锁定几何",()=>set("lockGeom",!b.lockGeom),b.lockGeom?"lock":"unlock"),
    mkButton("剩磁与退磁",()=>fieldsDialog("磁性扩展　"+b.name,[
      ["剩磁 Mr (A/m)",b.Mr||0],["倾角 Ir (°)",b.Ir||0],["偏角 Dr (°)",b.Dr||0],["标量退磁因子 N (0–1)",b.demag||0]
    ],([Mr,Ir,Dr,demag])=>change(q=>Object.assign(q.bodies[selected],{Mr,Ir,Dr,demag}),"更新剩磁与退磁"))));
  const options=propertyGroup(panel,"磁性与反演约束");
  const more=document.createElement("div");more.className="row actionrow";
  more.append(mkButton("独立贡献",()=>{visible.single=!visible.single;view="profile";switchView("profile");refresh();},"wave"),
     mkButton("反演约束",boundsDialog,"lock"));
  if(visible.single)more.firstChild.className="on";

  const extra=document.createElement("div");extra.className="row actionrow";
  extra.append(mkButton("物性库",rockLibrary,"layers"),
    mkButton(b.lockProp?"物性已锁":"锁定物性",()=>set("lockProp",!b.lockProp),b.lockProp?"lock":"unlock"));
  for(const [group,btn,ico] of [[box,extra.firstChild,"layers"],[box,more.firstChild,"wave"],
    [shape,actionBar.firstChild,"geometryLock"],[options,actionBar.lastChild,"magnet"],
    [options,more.lastChild,"bounds"],[options,extra.lastChild,"propertyLock"]]){
    if(ico==="geometryLock"||ico==="propertyLock"){
      const locked=ico==="geometryLock"?!!b.lockGeom:!!b.lockProp;
      btn.classList.toggle("on",locked);btn.setAttribute("aria-pressed",locked);
      btn.textContent=(locked?"解除":"锁定")+(ico==="geometryLock"?"几何":"物性")+(locked?"锁定":"");
    }
    const title=btn.textContent;
    btn.innerHTML=icon(ico);btn.title=title;btn.setAttribute("aria-label",title);
    const heading=group.previousElementSibling;
    const click=btn.onclick;btn.onclick=e=>{e.preventDefault();e.stopPropagation();click();};
    heading.append(btn);
  }
  const info=document.createElement("div");info.className="magInfo";
  info.textContent="Mr "+(b.Mr||0)+" A/m　N "+(b.demagTensor?"张量":b.demag||0)+"　"+(document.documentElement.lang==="en"?(b.lockProp?"Locked":"Free"):(b.lockProp?"物性已锁":"物性自由"));
  options.append(info);
}
function platformUpdate(stageOnly=false){
  if(!stageOnly)inspector();
  $("left").classList.toggle("modelStage",activeStage===2);
  const tree=$("tree");tree.innerHTML='<div class="row"><h2>工区项目</h2><span class="grow"></span></div>';
  tree.firstChild.append(mkButton("",workspaceSettings,"edit"));
  tree.firstChild.lastChild.title="工区属性";
  const project=document.createElement("div");project.className="projectLabel";
  project.innerHTML=icon("folder")+"<span>"+textEscape(p.name)+"</span>";
  tree.append(project);
  const chooser=document.createElement("select");chooser.title="当前测线";
  for(const line of [p,...p.lines])chooser.add(new Option(line.lineName||line.id,line.id));
  const pending=pendingDbLines();
  for(const item of pending)chooser.add(new Option("↓ "+item.name,item.id));
  chooser.onchange=()=>{
    if(pending.some(l=>l.id===chooser.value)){
      const id=chooser.value;chooser.value=p.id;chooser.disabled=true;
      fetchDbLine(id).catch(reportFailure).finally(()=>chooser.disabled=false);
    }else activateLine(chooser.value);
  };
  tree.append(chooser);
  if(layerKeys().length){
    const source=document.createElement("select");
    const en=document.documentElement.lang==="en";
    source.id="profileSource";
    source.setAttribute("aria-label",en?"Profile display source":"剖面显示来源");
    source.title=en?"Display only. Processing inputs are unchanged.":"只切换剖面显示，不改变处理输入";
    source.add(new Option(en?"Model prediction":"显示模型正演","model"));
    const hasSteps=layerKeys().some(k=>processed[k]?.previous);
    source.add(new Option(hasSteps?(en?"Processed curves":"显示处理曲线"):(en?"Observations":"显示原始观测"),"data"));
    source.value=displayLayer?"data":"model";
    source.onchange=()=>{
      if(source.value==="data")showProcessingResults();
      else{displayLayer=false;view="profile";switchView("profile");setStage(2);refresh();}
      $("profileSource")?.focus({preventScroll:true});
    };
    tree.append(source);
  }
  if(pending.length)tree.append(mkButton("载入剩余 "+pending.length+" 条测线",async()=>{
    const origin=p.id,db=lazyDb;
    try{for(const l of pending){if(lazyDb!==db)return;await fetchDbLine(l.id);}activateLine(origin);}
    catch(e){reportFailure(e);}
  }));
  const row=document.createElement("div");row.className="row actionrow";
  row.append(mkButton("添加测线",()=>openData("line"),"plus"),mkButton("方案 "+p.snapshots.length,snapshots,"layers"));
  tree.append(row);GWWorkspaceView.render(tree);
  const stagePanel=$("stagePanel");
  stagePanel.hidden=activeStage===2;
  stagePanel.innerHTML="<h2>"+stages[activeStage]+"</h2>";
  GWCommandUI.stage(stagePanel,activeStage);
  if([1,3].includes(activeStage)&&!layerKeys().length){
    stagePanel.append(GWCommandUI.button("data.line.gravity","gravity"),GWCommandUI.button("data.line.magnetic","magnet"));
  }
  if(activeStage<2)renderBranches(stagePanel);
  $("lockRatio").classList.toggle("on",lockRatio);
  $("boxZoom").classList.toggle("on",tool==="box");
  if(stageOnly)return;
  if(!$("drawer").hidden)renderSheet();
  redrawAux();
}
function renderBranches(panel){
  const en=document.documentElement.lang==="en",tr=(zh,english)=>en?english:zh;
  for(const key of layerKeys()){
    const data=processed[key],root=data.original;
    const children=new Map(),paused=[];
    for(const c of data.curves){
      if(!children.has(c.parent))children.set(c.parent,[]);
      children.get(c.parent).push(c);
    }
    p.pipeline.forEach((s,i)=>{if(s.key===key&&!s.enabled)paused.push(i)});
    const group=document.createElement("div");
    group.className="branchGroup";group.dataset.channel=key;
    const title=document.createElement("strong");
    title.textContent=tr(seriesNames[key],key==="grav"?"Gravity":"Magnetics")+"  ·  "+units[key];
    group.append(title);
    const controls=document.createElement("div");controls.className="profileActions";
    controls.append(mkButton(tr("分屏对照","Compare"),()=>compareStations(key)));
    const archived=p.profileHistory?.[key]?.length;
    if(archived)controls.append(mkButton(tr("历史 ","History ")+archived,()=>showProfileHistory(key)));
    group.append(controls);
    if(data.step&&view==="profile"&&displayLayer&&keys().includes(key))group.append(overlayPicker(key,data,tr));
    const raw=mkButton(curveLabel(root)+"  ·  "+root.rows.length,()=>branchActions(key,root,children.get(root)||[]));
    raw.className="branchRoot";group.append(raw);
    const stack=(children.get(root)||[]).map(c=>[c,0]).reverse();
    while(stack.length){
      const [c,depth]=stack.pop(),next=children.get(c)||[];
      const row=branchRow(key,c.index,c,depth,next);
      if(c.index===data.index)row.classList.add("branchLast");
      group.append(row);
      for(let n=next.length-1;n>=0;n--)stack.push([next[n],depth+1]);
    }
    if(paused.length){
      const note=document.createElement("small");
      note.textContent=tr("已旁路","Bypassed");group.append(note);
      for(const i of paused)group.append(branchRow(key,i,null,0,[]));
    }
    panel.append(group);
  }
}
function overlayPicker(key,data,tr){
  const box=document.createElement("details"),heading=document.createElement("summary");
  box.className="overlayPicker";
  const all=[data.original,...data.curves];
  const label=document.createElement("label"),picker=document.createElement("select");
  label.append(tr("主曲线","Primary"),picker);
  for(const c of all)picker.add(new Option(curveLabel(c),String(c.index??-1)));
  const status=document.createElement("small"),list=document.createElement("div");
  status.textContent=tr("仅调整图件和读数。计算与报告沿用最终结果。","Plot and readout only. Calculations and reports use the final result.");
  box.append(heading,label,status,list);
  function sync(){
    const {main,others}=profileCurves(key,data);
    picker.value=String(main.index??-1);
    heading.textContent=tr("曲线显示","Curves")+" · "+(others.length+1);
    list.replaceChildren();
    for(const c of all){
      if(c.index===main.index)continue;
      const row=document.createElement("label"),input=document.createElement("input");
      input.type="checkbox";
      input.disabled=c.unit!==main.unit;
      input.checked=others.includes(c);
      input.onchange=()=>{
        const selected=all.filter(item=>item===c?input.checked:others.includes(item));
        if(selected.length>4){
          input.checked=false;
          toast(tr("最多叠加四条对照曲线，请先取消一条。","Select up to four comparison curves."));
          return;
        }
        GWWorkspaceView.selectCurves(key,data,main,selected);
        sync();draw();
        list.querySelectorAll("input")[rowIndex].focus({preventScroll:true});
      };
      const rowIndex=list.childElementCount;
      row.append(input,curveLabel(c)+(input.disabled?" · "+c.unit+tr("（单位不同）"," (different unit)"):""));
      list.append(row);
    }
  }
  picker.onchange=()=>{
    const next=all[picker.selectedIndex];
    const {main,others}=profileCurves(key,data);
    const selected=[main,...others].filter(c=>c.index!==next.index&&c.unit===next.unit).slice(0,4);
    GWWorkspaceView.selectCurves(key,data,next,selected);
    sync();draw();
  };
  box.append(mkButton(tr("恢复自动","Reset to automatic"),()=>{
    GWWorkspaceView.selectCurves(key,data,null);sync();draw();
  }));
  sync();
  return box;
}
function branchRow(key,i,c,depth,children){
  const s=p.pipeline[i],en=document.documentElement.lang==="en";
  const row=document.createElement("div");row.className="row pipeline";row.dataset.step=i;
  row.style.setProperty("--branch-depth",Math.min(3,depth));
  const title=curveLabel(c||{step:s,index:i});
  const toggle=mkButton(c?"✓":"–",()=>mutateBranch(i,false));
  toggle.title=c?(en?"Bypass step":"旁路此步，改变计算结果"):(en?"Enable step":"启用此步");
  toggle.setAttribute("aria-label",toggle.title+" "+title);
  toggle.setAttribute("aria-pressed",String(!!c));
  const params=mkButton(title,()=>editStep(i));
  params.title=(en?"Edit parameters":"编辑参数与顺序")+"　"+title;
  if(c){
    const hint=document.createElement("small");
    hint.textContent="← "+curveLabel(c.parent);
    if(s.surface==="drape")hint.append(en?" · Draped":" · 沿地形");
    if(c.info?.converged===false)hint.append(en?" · Not converged":" · 未收敛");
    if(c.info?.fallback)hint.append(en?" · Fallback":" · 已回退");
    if(s.op==="down"&&s.selection&&s.selection!=="manual"&&(c.info?.alpha<=1e-8||c.info?.alpha>=1))hint.append(en?" · Search limit":" · 搜索边界");
    params.append(hint);
    params.title+="　"+hint.textContent;
  }
  const more=mkButton("⋯",()=>branchActions(key,c,children,i));
  more.title=en?"Branch details and actions":"查看分支、继续延拓或删除";
  more.setAttribute("aria-label",more.title+" "+title);
  row.append(toggle,params,more);
  return row;
}
// Curves are in execution order. Follow actual parents, including implicit sequential inputs.
function downstream(key,root){
  if(!root)return [];
  const seen=new Set([root]);
  return processed[key].curves.filter(c=>{
    if(!seen.has(c.parent))return false;
    seen.add(c);
    return true;
  });
}
function branchActions(key,c,children,i=c?.index){
  const en=document.documentElement.lang==="en",tr=(zh,english)=>en?english:zh;
  const step=p.pipeline[i],name=curveLabel(c||{step,index:i});
  dialog(name,"",null);
  const items=[[tr("通道","Channel"),tr(seriesNames[key],key==="grav"?"Gravity":"Magnetics")]];
  if(c){
    items.push([tr("测点数","Stations"),String(c.rows.length)],[tr("单位","Unit"),c.unit]);
    if(!c.step){
      const source=p.obs[key].source,m=source?.mapping;
      if(m){
        items.push(["SHA-256",source.sha256||"未知"],["导入映射","v"+source.version+" · x #"+(m.x+1)+" · "+(m.z==null?"工程地形":(m.sign<0?"d":"z")+" #"+(m.z+1))+" · "+(m.units?.[key]||"未知")+" #"+(m.columns?.[key]+1)],
          ["里程单位",m.length],["高程单位",m.z==null?"工程地形":m.elevation||m.length],["自定义缺失标记",m.sentinel||"未设置"],["缺失值处理",({skip:"跳过缺失行",refuse:"停止导入",interpolate:"内部线性插值"})[m.missing]||"未知"],["水平坐标系",m.crs||"未声明"],["垂向基准",m.datum||"未声明"],["已做改正",m.corrections||"未知"],[source.version===2?"含缺失值行数":"目标列缺失",String(source.missingCount)]);
      }
    }
    if(c.parent)items.push([tr("输入","Input"),curveLabel(c.parent)]);
    if(c.knownSurface){
      const [a,b]=limits(c.heights);
      items.push([tr("高程范围","Elevation"),fmt(a,3)+" – "+fmt(b,3)+" m"]);
    }
    if(step?.revision)items.push([tr("参数版本","Revision"),String(step.revision)]);
    if(step?.configuredAt)items.push([tr("设置时间","Configured"),String(step.configuredAt)]);
    if(c.parent)items.push([tr("输入标识","Input ID"),c.parent.step?.curveId||(c.parent.step?"#"+(c.parent.index+1):"raw")]);
    const info=c.info||{},alpha=info.alpha??step?.alpha;
    if(Number.isFinite(alpha)&&!(step?.op==="up"&&step.surface==="drape"))items.push(["α",alpha.toPrecision(5)]);
    if(Number.isFinite(info.alpha)&&step?.op==="down"&&step.surface!=="drape")
      items.push([tr("理论增益上限","Gain limit"),fmt((1+info.alpha)/(2*Math.sqrt(info.alpha)),2)+" ×"]);
    if(Number.isFinite(info.rmse))items.push([tr("拟合 RMSE","Fit RMSE"),info.rmse.toPrecision(4)+" "+c.unit]);
    if(Number.isFinite(info.sourceDepth))items.push([tr("名义源深","Nominal source depth"),fmt(info.sourceDepth,3)+" m"],[tr("源阻尼","Source damping"),String(info.sourceDamping)]);
    if(Number.isFinite(info.localClearance))items.push([tr("局部净距","Local clearance"),fmt(info.localClearance,3)+" m"]);
    if(info.adjustedSources)items.push([tr("下移源数","Lowered sources"),String(info.adjustedSources)],[tr("最大下移","Maximum drop"),fmt(info.maxSourceDrop,3)+" m"]);
    if(info.sources)items.push([tr("等效源数","Sources"),String(info.sources)],[tr("求解器","Solver"),info.solver==="Cholesky"?"Cholesky":"CGLS · "+info.iteration]);
  }
  const indirect=downstream(key,c).filter(item=>item.parent!==c);
  if(indirect.length)items.push([tr("间接下游","Indirect children"),indirect.map(item=>"#"+(item.index+1)).join(", ")]);
  const desc=children.length?tr("直接下游　","Direct children  ")+children.map(curveLabel).join(" / "):"";
  const note=document.createElement("div");
  analysisNote(note,items,desc,c?.info?.converged===false?[tr("未收敛，请检查参数","Not converged. Review settings.")]:[]);
  $("dialogBody").append(note);
  const action=(text,fn)=>{
    const btn=mkButton(text,()=>{$("dialog").close();fn()});
    $("actions").prepend(btn);
  };
  if(step){
    const label=document.createElement("label"),input=document.createElement("input");
    input.maxLength=32;input.value=typeof step.displayName==="string"?step.displayName:"";
    label.append(tr("图例名称（留空使用自动名称）","Legend label (blank for automatic)"),input);
    $("dialogBody").append(label,mkButton(tr("保存名称","Save label"),()=>{
      change(q=>{
        if(input.value.trim())q.pipeline[i].displayName=input.value.trim();
        else delete q.pipeline[i].displayName;
      },tr("更新图例名称","Updated legend label"));
      $("dialog").close();
    }));
  }
  if(step)action(tr("删除步骤","Delete step"),()=>mutateBranch(i,true));
  if(step){
    const prevIdx=(()=>{for(let j=i-1;j>=0;j--)if(p.pipeline[j].key===key)return j;return -1})();
    const nextIdx=(()=>{for(let j=i+1;j<p.pipeline.length;j++)if(p.pipeline[j].key===key)return j;return -1})();
    if(nextIdx>=0)action(tr("下移预览","Move down"),()=>previewReorder(key,i,nextIdx));
    if(prevIdx>=0)action(tr("上移预览","Move up"),()=>previewReorder(key,i,prevIdx));
  }
  if(step?.op==="down"&&c)action(tr("阻尼对照","Damping comparison"),()=>compareDamping(key,c));
  if(c&&["up","down"].includes(step?.op)){
    if(step.surface==="drape")action(tr("源深与阻尼","Depth and damping"),()=>scanDrapedCurve(key,c));
    action(tr("复用参数","Reuse settings"),()=>continuationDialog(step.op,[key],undefined,c.parent,step));
  }
  if(c&&c.unit===units[key]){
    for(const op of ["down","up"])action(op==="up"?tr("从此上延","Continue up"):tr("从此下延","Continue down"),
      ()=>continuationDialog(op,[key],undefined,c));
  }
}
function scanDrapedCurve(key,curve){
  const origin=p,{step,parent}=curve,down=step.op==="down",factor=step.sourceFactor??2;
  const shift=down?-step.value:step.value,alpha=down?step.alpha??.0025:step.sourceDamping??.0001;
  dialog("沿地形延拓 · 源深与阻尼",'<section id="sourceScan"><p role="status"></p></section>',null,null,true);
  const root=$("sourceScan"),dlg=$("dialog"),status=root.firstChild;
  dlg.style.width="min(980px, 94vw)";
  status.textContent="正在计算连续区段留出误差，关闭窗口可取消。";
  const worker=new Worker("continuation.js",{name:"drape-scan"});
  function stop(){
    worker.terminate();dlg.removeEventListener("close",closed);
  }
  function closed(){if(!dlg.open||!root.isConnected)stop();}
  dlg.addEventListener("close",closed);
  worker.onerror=e=>{stop();status.textContent=e.message||"扫描线程启动失败";};
  worker.onmessage=({data})=>{
    if(!root.isConnected||!dlg.open){stop();return;}
    if(data.done){status.textContent="正在计算参数组　"+data.done+" / "+data.total;return;}
    stop();
    if(data.error){status.textContent=data.error;return;}
    const {cases,amplitude}=data.result;
    status.textContent=seriesNames[key]+"　"+(down?"下延":"上延")+" "+step.value+" m　"+parent.rows.length+" 个测点　误差单位 "+curve.unit;
    reportElement(root,"p","将输入曲线按测点顺序分为五段，逐段留出测值，保留测点位置与高程。内部三段与首尾两段分别计算预测 RMSE。拟合列使用全部输入点。扰动列为叠加振幅 "+amplitude.toPrecision(3)+" "+curve.unit+" 的正弦噪声后，目标场的 RMS 变化。");
    const table=reportElement(root,"table","");
    const header=table.createTHead().insertRow(),body=table.createTBody();
    for(const label of ["系数","源深 / m",down?"目标阻尼":"源阻尼","内部","两端","拟合","扰动","状态","操作"]){
      const cell=reportElement(header,"th",label);cell.scope="col";
    }
    for(const r of cases){
      const row=body.insertRow(),current=r.factor===factor&&r.alpha===alpha;
      if(current)row.className="scanCurrent";
      for(const v of [fmt(r.factor,3),fmt(r.depth,2),r.alpha.toPrecision(3),...[r.interior,r.edge,r.fit,r.sensitivity].map(x=>x.toPrecision(4)),
          !r.ok?"未收敛":r.warning?"复核净空":"收敛"])row.insertCell().textContent=v;
      const button=mkButton(current?"当前":"复用",()=>{
        check(p===origin,"工区已变更，请重新扫描");
        dlg.close();
        continuationDialog(step.op,[key],undefined,parent,{...step,sourceFactor:r.factor,
          ...(down?{alpha:r.alpha,selection:"manual"}:{sourceDamping:r.alpha})});
      });
      button.disabled=current||!r.ok;row.insertCell().append(button);
    }
    reportElement(root,"p","名义源深为系数乘等效源平均间距，下延另加下延距离。陡坡处会按净距下移等效源。复核净空表示源层与目标面或观测面的高程范围存在交叠。");
    reportElement(root,"p","留出误差只检验输入面预测能力。已插值或滤波的数据可能低估误差。请结合两端、扰动和收敛情况选参，边界极值不宜直接采用。"+(down?"下延前请确认目标面未穿过实际场源。":""),"analysisWarnings");
    const columns=["factor","depth","alpha","interior","edge","fit","sensitivity","clearance","lowered","warning","ok"];
    root.append(mkButton("导出扫描 CSV",()=>exportText("drape_scan",[
      "channel,unit,shift_m,perturbation_amplitude,source_factor,nominal_depth_m,"+(down?"target_damping":"source_damping")+",interior_rmse,edge_rmse,fit_rmse,target_change_rms,clearance_min_m,lowered_sources,clearance_warning,converged",
      ...cases.map(r=>[key,curve.unit,shift,amplitude,...columns.map(k=>r[k])].join(","))
    ].join("\r\n")).catch(reportFailure)));
  };
  worker.postMessage([parent.rows,parent.heights,shift,alpha,factor]);
}
function compareDamping(key,curve){
  const alpha=curve.info.alpha??curve.step.alpha??.0025;
  const values=Array.from(new Set([Math.max(1e-8,alpha/10),alpha,Math.min(1,alpha*10)]));
  const results=[];
  const compute=()=>{
    results.length=0;
    for(const a of values){
      const info={},step={...curve.step,alpha:a,selection:"manual"};
      const rows=applyStep(curve.parent.rows,step,p,info,curve.parent.heights);
      results.push({a,rows,info});
    }
  };
  prepareLine(compute,()=>{
    dialog("下延阻尼对照 · "+seriesNames[key],'<div id="dampingPlot"></div>',null,null,true);
    const root=$("dampingPlot");
    const table=reportElement(root,"table","");
    const emit=values=>{const row=table.insertRow();for(const v of values)row.insertCell().textContent=v};
    emit(["α","最小值","最大值","端部最大绝对值","与当前曲线 RMS 差","状态"]);
    const colors=["#2671ae","#b43b2a","#198065"],all=results.map(r=>limits(r.rows.map(v=>v[1])));
    const lo=Math.min(...all.map(a=>a[0])),hi=Math.max(...all.map(a=>a[1]));
    const first=curve.rows[0][0],length=curve.rows.at(-1)[0]-first;
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 720 228");svg.style.background="white";svg.style.width="100%";
    const put=(tag,attrs,text)=>{
      const n=document.createElementNS(svg.namespaceURI,tag);
      for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
      if(text)n.textContent=text;
      svg.append(n);
    };
    put("rect",{x:84,y:15,width:610,height:175,fill:"none",stroke:"#adb4b7"});
    put("text",{x:4,y:23,"font-size":12},fmt(hi,4));put("text",{x:4,y:190,"font-size":12},fmt(lo,4));
    put("text",{x:84,y:213,"font-size":12},fmt(first,2)+" m");
    put("text",{x:694,y:213,"font-size":12,"text-anchor":"end"},fmt(first+length,2)+" m");
    results.forEach(({a,rows,info},i)=>{
      const edge=Math.max(1,Math.ceil(rows.length*.1));
      const peak=Math.max(...rows.slice(0,edge).concat(rows.slice(-edge)).map(r=>Math.abs(r[1])));
      const rms=Math.sqrt(rows.reduce((sum,r,j)=>sum+(r[1]-curve.rows[j][1])**2,0)/rows.length);
      emit([a.toPrecision(4)+(a===alpha?"（当前）":""),...all[i].map(v=>fmt(v,5)),fmt(peak,5),fmt(rms,5),info.converged===false?"未收敛":info.converged?"收敛":"FFT"]);
      table.rows[i+1].cells[0].style.borderLeft="4px solid "+colors[i];
      put("polyline",{points:rows.map(([x,y])=>(84+610*(x-first)/length)+","+(190-175*(y-lo)/(hi-lo||1))).join(" "),fill:"none",stroke:colors[i],"stroke-width":1.7,"stroke-dasharray":["6 3","none","2 2"][i]});
    });
    root.prepend(svg);
    reportElement(root,"p","单位 "+curve.unit+"。端部取首尾各 10% 样点。RMS 差用于衡量参数敏感性，不能当作实测误差。对照不会改变原参数。");
    root.append(mkButton("导出对照 CSV",()=>exportText("damping",["x_m,"+values.map(v=>"alpha_"+v).join(","),...curve.rows.map(([x],j)=>[x,...results.map(r=>r.rows[j][1])].join(","))].join("\r\n")).catch(reportFailure)));
  });
}
function mutateBranch(index,remove){
  const origin=p,step=p.pipeline[index],en=document.documentElement.lang==="en";
  const tr=(zh,english)=>en?english:zh;
  const update=q=>{
    if(remove)q.pipeline.splice(index,1);
    else q.pipeline[index]={...step,enabled:!step.enabled};
  };
  const apply=()=>{
    check(origin===p,tr("测线已变化，请重新选择","Line changed. Select the step again."));
    const next={...p,pipeline:p.pipeline.slice()};
    update(next);
    prepareLine(()=>processData(next),()=>change(update,remove?tr("删除步骤","Deleted step"):tr("切换步骤","Toggled step")));
  };
  const linked=step.curveId?p.pipeline.flatMap((s,i)=>s.key===step.key&&s.inputId===step.curveId?["#"+(i+1)]:[]):[];
  const name=curveLabel({index,step});
  const affected=downstream(step.key,processed[step.key].curves.find(c=>c.index===index));
  const impact=affected.length?tr("　当前下游步骤 ","　Current descendants ")+affected.map(c=>"#"+(c.index+1)).join(", "):"";
  if(linked.length&&(remove||step.enabled)){
    dialog(name,"",null);
    $("dialogBody").textContent=tr("下列步骤明确引用了此曲线。请先更改它们的输入或删除下游步骤，再进行此操作。","Change the input of these dependent steps or delete them first.")+"　"+linked.join(", ")+ (affected.length>linked.length?impact:"");
    return;
  }
  const following=p.pipeline.find((s,j)=>j>index&&s.key===step.key&&s.enabled);
  const reroute=following&&following.inputId==null&&(!remove||step.enabled);
  if(!remove&&!reroute)return apply();
  dialog(name,"",remove?tr("删除步骤","Delete step"):tr("确认切换","Apply"),apply);
  $("dialogBody").textContent=reroute?tr("后续顺序处理的输入将改变，相关结果会重新计算。","The next sequential input will change. Dependent results will be recalculated.")+impact:tr("删除此步骤并保留原始观测。","Delete this step and keep the observations.");
  $("cancel").focus();
}
function setStage(index){
  activeStage=index;
  document.querySelectorAll("#flow .stage").forEach((el,i)=>{
    el.classList.toggle("on",i===index);el.setAttribute("aria-pressed",String(i===index));
  });
  platformUpdate(true);
  if(gwLoadSettings().lang==="en-US")gwTranslateDom("en-US",$("left"));
}
function showProcessingResults(){
  displayLayer=true;view="profile";switchView("profile");setStage(1);refresh();
}
function tensorSettings(){
  const body=p.bodies[selected];
  check(body&&p.kind==="chi","请先选择磁化率模式和一个单元");
  const initial=body.demagTensor||[1/3,1/3,1/3,0,0,0];
  fieldsDialog("张量退磁　"+body.name,[["模式",body.demagTensor?"on":"off",[["off","使用原标量"],["on","对称张量"]]],
    ...["Nxx","Nyy","Nzz","Nxy","Nxz","Nyz"].map((label,i)=>[label,initial[i]])],([enabled,...tensor])=>{
      change(q=>{
        const b=q.bodies[selected];
        if(enabled==="on"){b.demagTensor=tensor;b.demag=0;}else delete b.demagTensor;
      },"已更新张量退磁");
    });
  const box=document.createElement("div");
  box.innerHTML='<canvas id="demagCanvas" width="320" height="120" style="width:100%;max-width:360px;border:1px solid #cbd5e1;border-radius:4px;margin:6px 0"></canvas><p id="demagDiag" style="font-size:12px;margin:4px 0"></p><div style="display:flex;gap:6px;align-items:center"><label>方位旋转(°)<input id="demagRot" type="number" value="'+(p.field?.[3]||0)+'" style="width:80px"></label></div><p style="font-size:12px">x 沿剖面，y 为方位顺时针转 90°，z 向上。张量半正定，迹为 1。启用时清零标量因子。基于均匀磁化近似。</p>';
  $("dialogBody").append(box);
  const inputs=[...$("dialogBody").querySelectorAll("input[type=number]")].slice(0,6);
  const diag=$("demagDiag"),cv=$("demagCanvas"),ctx=cv.getContext("2d");
  const drawDiag=()=>{
    try{
      const t=inputs.map(x=>+x.value),eg=demagEigen(t);
      const chi=body.chi||0,keff=eg.values.map(l=>chi/(1+Math.max(0,l)*chi));
      diag.textContent="迹 tr(N)="+eg.trace.toFixed(6)+" · 特征值 λ=["+eg.values.map(v=>v.toFixed(4)).join(", ")+"] · "+(eg.valid?"通过 (PSD, tr=1)":"无效：须半正定且迹为 1")+" · κ_eff=["+keff.map(v=>v.toPrecision(3)).join(", ")+"] SI";
      ctx.clearRect(0,0,cv.width,cv.height);ctx.fillStyle="#f8fafc";ctx.fillRect(0,0,cv.width,cv.height);
      const drawEll=(cx,cy,[a,d,off],title)=>{
        ctx.strokeStyle="#94a3b8";ctx.beginPath();ctx.moveTo(cx-48,cy);ctx.lineTo(cx+48,cy);ctx.moveTo(cx,cy-42);ctx.lineTo(cx,cy+42);ctx.stroke();
        const mid=0.5*(a+d),rad=Math.hypot(0.5*(a-d),off);
        const l1=mid+rad,l2=mid-rad;
        const rot=(Math.abs(off)>1e-12||Math.abs(a-d)>1e-12)?0.5*Math.atan2(2*off,a-d):0;
        ctx.strokeStyle=eg.valid?"#0f766e":"#b91c1c";ctx.lineWidth=2;
        ctx.beginPath();ctx.ellipse(cx,cy,Math.max(4,Math.sqrt(Math.max(0,l1))*44),Math.max(4,Math.sqrt(Math.max(0,l2))*44),-rot,0,Math.PI*2);ctx.stroke();
        ctx.fillStyle="#334155";ctx.font="11px sans-serif";ctx.fillText(title,cx-48,16);
      };
      drawEll(80,68,[t[0],t[1],t[3]],"XY 主平面");
      drawEll(240,68,[t[0],t[2],t[4]],"XZ 剖面");
    }catch(e){diag.textContent="张量检查失败："+e.message;}
  };
  inputs.forEach(i=>i.addEventListener("input",drawDiag));drawDiag();
  $("actions").prepend(mkButton("按方位角旋转",()=>{
    try{
      const r=rotateDemagTensor(inputs.map(x=>+x.value),+$("demagRot").value);
      r.forEach((v,i)=>inputs[i].value=Number(v.toPrecision(7)));drawDiag();
    }catch(e){diag.textContent="旋转失败："+e.message;}
  }));
}
function backgroundLayers(){
  check(!p.topology||p.topology==="warn","叠加背景层需将重叠策略设为警告并叠加");
  const minZ=Math.min(...(p.terrain||[[0,0]]).map(r=>r[1]));
  const rows=p.bodies.filter(b=>b.background).map(b=>[b.points[2][1],b.points[0][1],b.rho,b.M,b.chi].join(","));
  dialog("层状背景　水平层（D03）","<p>每行五列：顶面高程, 底面高程, 密度差 kg/m³, 磁化强度 A/m, 磁化率 SI。顶面须低于最低地形 ("+minZ.toFixed(2)+" m)。异常体按相对所在层物性差叠加。</p><canvas id='bgCanvas' width='420' height='120' style='width:100%;border:1px solid #cbd5e1;border-radius:4px;margin-bottom:6px'></canvas><textarea id='layerRows' rows='6' style='width:100%' placeholder='-10,-50,100,0.02,0.001'></textarea><p id='bgDiag' style='font-size:12px'></p>","应用背景",()=>{
    const text=$("layerRows").value.trim();
    const raw=text?text.split(/\r?\n/).map(line=>line.trim().split(/[,;\s]+/).map(Number)):[];
    const layers=validateLayeredBackground(raw,extent,minZ).map((ly,i)=>{
      const [a,b]=extent;
      return {name:"背景层 "+(i+1),points:[[a,ly.bottom],[b,ly.bottom],[b,ly.top],[a,ly.top]],rho:ly.rho,M:ly.M,chi:ly.chi,active:true,background:true,lockProp:true,lockGeom:true};
    });
    change(q=>q.bodies=[...layers,...q.bodies.filter(b=>!b.background)],"已更新层状背景");
  });
  const ta=$("layerRows"),dg=$("bgDiag"),cv=$("bgCanvas"),ctx=cv.getContext("2d");
  ta.value=rows.join("\n");
  const drawBg=()=>{
    ctx.clearRect(0,0,cv.width,cv.height);ctx.fillStyle="#f8fafc";ctx.fillRect(0,0,cv.width,cv.height);
    try{
      const text=ta.value.trim();
      const raw=text?text.split(/\r?\n/).map(line=>line.trim().split(/[,;\s]+/).map(Number)):[];
      const norm=validateLayeredBackground(raw,extent,minZ);
      dg.textContent=norm.length?"校验通过："+norm.length+" 层 · 不重叠且均低于地形 ("+minZ.toFixed(1)+" m)":"空背景（将移除所有背景层）";
      if(!norm.length)return;
      const top=Math.max(minZ,...norm.map(l=>l.top)),bot=Math.min(...norm.map(l=>l.bottom));
      const y=z=>12+(top-z)/(top-bot||1)*(cv.height-24);
      ctx.strokeStyle="#0284c7";ctx.setLineDash([4,3]);ctx.beginPath();ctx.moveTo(0,y(minZ));ctx.lineTo(cv.width,y(minZ));ctx.stroke();ctx.setLineDash([]);
      norm.forEach((l,i)=>{
        const col=l.rho>0?"rgba(180,83,9,.32)":l.rho<0?"rgba(14,116,144,.32)":"rgba(100,116,139,.25)";
        ctx.fillStyle=col;ctx.fillRect(8,y(l.top),cv.width-16,Math.max(2,y(l.bottom)-y(l.top)));
        ctx.strokeStyle="#475569";ctx.strokeRect(8,y(l.top),cv.width-16,Math.max(2,y(l.bottom)-y(l.top)));
        ctx.fillStyle="#0f172a";ctx.font="11px sans-serif";ctx.fillText("L"+(i+1)+" ["+l.top+"~"+l.bottom+"m] ρ="+l.rho+" M="+l.M+" χ="+l.chi,14,y(l.top)+12);
      });
    }catch(e){dg.textContent="校验未通过："+e.message;}
  };
  ta.addEventListener("input",drawBg);drawBg();
}
function workspaceSettings(){
  fieldsDialog("工区属性",[
    ["工区名称",p.name,"text"],["测线名称",p.lineName,"text"],["坐标系标识",p.crs||"本地直角坐标","text"],
    ["起点东坐标 (m)",p.east||0],["起点北坐标 (m)",p.north||0],["剖面方位角 (°)",p.field[3]],["高程基准",p.verticalDatum||"","text"]
  ],([name,lineName,crs,east,north,A,datum])=>change(q=>{Object.assign(q,{name,lineName,crs,east,north,verticalDatum:datum.trim()});q.field[3]=A;},"工区已更新"));
}
function activateLine(id){
  const next=p.lines.find(line=>line.id===id);
  if(!next)return;
  GWWorkspaceView.save();
  change(q=>{
    const {lines,...old}=q;
    for(const key of Object.keys(q))delete q[key];
    const {mapData,dem3d,survey3d,imaging,plane,...record}=next;
    Object.assign(q,clone(record),{mapData,dem3d,survey3d,imaging,plane,name:old.name,lines:[old,...lines.filter(l=>l.id!==id)]});
    domain=null;ref=null;selected=0;inversion=null;zScale={};
  },"已切换测线");
  GWWorkspaceView.restore();
}
function snapshots(){
  const items=p.snapshots.map((s,i)=>'<div class="row"><span>'+textEscape(s.name)+'</span><span class="grow"></span><button data-snap="'+i+'">恢复</button></div>').join("");
  dialog("模型方案",items+'<label>保存当前方案<input id="snapshotName" value="方案 '+(p.snapshots.length+1)+'"></label>',"保存快照",()=>{
    change(q=>q.snapshots.push({name:$("snapshotName").value,bodies:clone(p.bodies),field:p.field.slice(),kind:p.kind,offset:p.offset,annotations:p.annotations,pipeline:clone(p.pipeline)}),"已创建方案");
  });
  document.querySelectorAll("[data-snap]").forEach(btn=>btn.onclick=()=>{
    const {name,...snapshot}=p.snapshots[+btn.dataset.snap];
    change(q=>Object.assign(q,clone(snapshot)),"已恢复 "+name);$("dialog").close();
  });
}
function meshSettings(){
  const mesh=p.mesh||{};
  fieldsDialog("全剖面网格",[
    ["横向点数",mesh.nx||361],["垂向点数",mesh.nz||159],["最低高程 (m)",mesh.bottom??-100],["最高高程 (m)",mesh.top??135]
  ],([nx,nz,bottom,top])=>{
    check(Number.isInteger(nx)&&Number.isInteger(nz)&&nx>=3&&nz>=3&&nx<=4096&&nz<=4096&&nx*nz<=4000000&&top>bottom,"每轴 3–4096 点，总计不超过 400 万点，最高高程应大于最低高程");
    view="grid";change(q=>q.mesh={nx,nz,bottom,top},"网格已更新");
  });
}
function settingsField(){
  const src=p.fieldSource||[32.08765,105.07966,0,"2026-12-14"];
  fieldsDialog("WMM2025 地磁参考场",[
    ["纬度 (°)",src[0]],["经度 (°)",src[1]],["椭球高 (m)",src[2]],["日期",src[3],"date"]
  ],([lat,lon,h,date])=>{
    check(Math.abs(lat)<90&&Math.abs(lon)<=180&&date>="2025-01-01"&&date<"2030-01-01"&&h>=-1000&&h<=850000,"请核对经纬度、海拔及 2025–2029 年日期");
    const field=libs.geomag.model(new Date(date),{allowOutOfBoundsModel:true}).point([lat,lon,h/1000]);
    change(q=>{q.fieldSource=[lat,lon,h,date];q.field=[field.incl,field.decl,field.f,q.field[3]].map(n=>+n.toFixed(6));},"已更新 WMM2025 主场");
  },"计算并应用");
}
const dampingChoices=[["manual","手动"],["curve","L 曲线"],["gcv","广义交叉验证 GCV"]];
let lineTask;
function prepareLine(probe,apply,onError){
  const source=p,controller=new AbortController();
  const label=document.createElement("span"),stop=mkButton("取消",()=>controller.abort());
  let update;
  const pending=Continuation.prepare(probe,controller.signal,n=>{
    label.textContent="正在求解等效源 "+n+"%";update?.(n,"等效源");
  },work=>appJobQueue.submit("长剖面延拓",64,controller,ctx=>{update=ctx.progress;return work();}));
  if(!pending)return apply();
  lineTask?.abort();lineTask=controller;
  const bar=document.createElement("div");
  bar.className="lineProgress";label.textContent="准备长剖面…";bar.append(label,stop);document.body.append(bar);
  pending.then(()=>{
    if(controller.signal.aborted)return onError?.(Error("操作已停止"));
    if(source!==p){onError?.(Error("工区已修改，未应用延拓结果"));return toast("工区已修改，未应用延拓结果")}
    apply();
  }).catch(e=>{if(!controller.signal.aborted)toast(e.message);onError?.(e);})
    .finally(()=>{bar.remove();if(lineTask===controller)lineTask=null;});
}
function curveLabel(c){
  const en=document.documentElement.lang==="en",s=c.step;
  if(!s)return en?"Original":"原始曲线";
  if(typeof s.displayName==="string"&&s.displayName)return "#"+(c.index+1)+" "+s.displayName.slice(0,32);
  const op=s.op==="up"?(en?"Up":"上延"):s.op==="down"?(en?"Down":"下延"):s.name||operations[s.op][0];
  return "#"+(c.index+1)+" "+op+(['up','down','levelLine'].includes(s.op)?" "+s.value+" m":"");
}
function analysisNote(host,items,description,warnings=[]){
  host.className="analysisNote";
  host.replaceChildren();
  const list=reportElement(host,"dl","");
  for(const [name,value] of items){
    const pair=reportElement(list,"div","");
    reportElement(pair,"dt",name);
    reportElement(pair,"dd",value);
  }
  if(description)reportElement(host,"p",description);
  if(warnings.length){
    const box=reportElement(host,"div","","analysisWarnings");
    reportElement(box,"strong","注意事项");
    const ul=reportElement(box,"ul","");
    for(const warning of warnings)reportElement(ul,"li",warning);
  }
}
// Preview source changes without running the numerical operators or touching the workspace.
function previewOrder(index,at,selectedParent){
  const order=p.pipeline.map((step,i)=>({step,i}));
  check(Number.isInteger(at)&&at>=0&&at<order.length,"执行次序超出范围");
  const [target]=order.splice(index,1);order.splice(at,0,target);
  const seen=new Set([-1]);
  const key=target.step.key,available=new Map([["raw",-1]]),changes=[];
  const old=new Map(processed[key].curves.map(c=>[c.index,c.parent.index??-1]));
  const name=id=>id===-1?"原场":"#"+(id+1);
  let previous=-1;
  for(const {step,i} of order){
    if(step.key!==key||!step.enabled)continue;
    const from=i===index&&selectedParent!==undefined?selectedParent:
      step.inputId==null?previous:available.get(step.inputId);
    check(seen.has(from),"步骤 "+name(i)+" 的输入尚未生成，请调整执行次序");
    if(from!==old.get(i))changes.push(name(i)+" 输入 "+name(old.get(i))+" → "+name(from));
    seen.add(i);
    if(step.curveId)available.set(step.curveId,i);
    previous=i;
  }
  return changes;
}
function continuationDialog(op,support,index,branch,template){
  const editing=index!==undefined,old=editing?p.pipeline[index]:(template??{}),down=op==="down";
  const [name,param,value]=operations[op];
  const defs=[["处理对象",old.key||keys().find(k=>support.includes(k))||support[0],support.map(k=>[k,seriesNames[k]])],[param,old.value??value]];
  const gs=typeof gwLoadSettings==="function"?gwLoadSettings():null;
  if(down)defs.push(["阻尼选择",old.selection||gs?.defaultDownMode||"gcv",dampingChoices],["手动 α（1e-8 至 1）",old.alpha??gs?.defaultDownAlpha??.0025]);
  const surfaceIndex=defs.length;
  const surfaces=[["drape","沿地形　各观测点相对移动"],["fft","水平 FFT　当前面直接延拓"]];
  if(!editing)surfaces.push(["level","先归算至水平面，再做 FFT"]);
  defs.push(["延拓方式",old.surface||"fft",surfaces]);
  if(!editing)defs.push(["归算基准面高程 / m",0]);
  const inputIndex=defs.length;
  defs.push(["输入曲线","raw",[]]);
  if(editing)defs.push(["执行次序（从 1 开始）",index+1]);
  const sourceIndex=defs.length;
  defs.push(["源深系数（0.5–16）",old.sourceFactor??2]);
  if(!down)defs.push(["源阻尼（1e-8 至 1）",old.sourceDamping??.0001]);
  fieldsDialog(name,defs,args=>{
    const at=editing?args[sourceIndex-1]-1:p.pipeline.length;
    check(Number.isInteger(at)&&at>=0&&at<=p.pipeline.length-Number(editing),"执行次序超出范围");
    const [key,value]=args,surface=args[surfaceIndex],alpha=args[3];
    const selection=surface==="drape"?"manual":args[2];
    check(value>0,"延拓距离应为正");
    const step={op,key,value,surface:surface==="level"?"fft":surface,enabled:old.enabled??true,...(down?{selection,alpha}:{})};
    if(surface==="drape"){
      check(args[sourceIndex]>=.5&&args[sourceIndex]<=16,"源深系数须在 0.5 至 16 之间");
      step.sourceFactor=args[sourceIndex];
      if(!down){
        check(args[sourceIndex+1]>=1e-8&&args[sourceIndex+1]<=1,"源阻尼须在 1e-8 至 1 之间");
        step.sourceDamping=args[sourceIndex+1];
      }
    }
    const input=args[inputIndex],parent=input==="raw"?null:processed[key].curves.find(c=>String(c.index)===input);
    check(input==="raw"||parent,"请选择输入曲线");
    if(editing)previewOrder(index,at,parent?.index??-1);
    const ref=parent?(parent.step.curveId||crypto.randomUUID()):"raw";
    step.curveId=editing&&old.curveId?old.curveId:crypto.randomUUID();
    step.revision=editing?(Number.isSafeInteger(old.revision)?old.revision:0)+1:1;
    step.configuredAt=new Date().toISOString();
    if(editing&&old.displayName)step.displayName=old.displayName;
    const first=surface==="level"?{op:"levelLine",key,value:args[surfaceIndex+1],alpha:.0001,enabled:true}:step;
    first.inputId=ref;
    const update=q=>{
      if(parent)q.pipeline[parent.index]={...q.pipeline[parent.index],curveId:ref};
      if(editing)q.pipeline.splice(index,1);
      if(surface==="level")q.pipeline.splice(at,0,first,step);
      else q.pipeline.splice(at,0,step);
    };
    const next={...p,pipeline:p.pipeline.slice(),obs:{[key]:p.obs[key]}};
    update(next);
    prepareLine(()=>processData(next),()=>{
    change(update,"更新步骤　"+name);
    mode=key==="grav"?"g":"m";buildPanel();showProcessingResults();
    if(step.enabled&&surface==="drape"){
      const info=processed[key].diagnostics[p.pipeline.slice(0,at).filter(s=>s.key===key&&s.enabled).length];
      toast((info.converged?"沿地形延拓完成":"残差未达标，请检查阻尼")+"　拟合 RMSE "+info.rmse.toPrecision(4)+" "+units[key]);
    }else if(down&&step.enabled){
      const diag=processed[key].diagnostics[p.pipeline.slice(0,at+(surface==="level"?1:0)).filter(s=>s.key===key&&s.enabled).length];
      if(selection!=="manual"&&(diag.alpha<=1e-8||diag.alpha>=1))toast("自动阻尼触及搜索边界，建议对比手动 α 并检查噪声放大");
    }
    });
  });
  if(template){
    const hint=document.createElement("p");
    hint.textContent=document.documentElement.lang==="en"?"Apply creates a separate result. The original step is unchanged.":"应用后将新增一条结果曲线，保留原步骤。";
    $("dialogBody").prepend(hint);
  }
  const note=document.createElement("div");$("dialogBody").append(note);
  const surface=$("arg"+surfaceIndex),base=$("arg"+(surfaceIndex+1));
  const picker=$("arg"+inputIndex);
  $("arg0").parentElement.after(picker.parentElement);
  let priorKey,priorInput;
  function update(){
    try{
      const key=$("arg0").value,dist=Number($("arg1").value);
      const data=processed[key];
      if(priorKey!==key){
        const options=data.curves.filter(c=>(!editing||c.index<index)&&c.unit===units[key]);
        picker.replaceChildren(new Option(curveLabel(data.original),"raw"),
          ...options.map(c=>new Option(curveLabel(c)+(c.step.inputId?" ← "+curveLabel(c.parent):""),String(c.index))));
        const last=options.at(-1);
        const selected=branch??(editing?(old.inputId?options.find(c=>c.step.curveId===old.inputId):last):
          (last?.step.op==="up"||last?.step.op==="down"?last.parent:last));
        picker.value=String(selected?.index??"raw");
        if(!picker.value)picker.value="raw";
      }
      const layer=data.curves.find(c=>String(c.index)===picker.value)??data.original,rows=layer.rows;
      const dx=(rows.at(-1)[0]-rows[0][0])/(rows.length-1);
      const lo=Math.min(...layer.heights),hi=Math.max(...layer.heights),relief=hi-lo;
      const peak=Math.max(...rows.map(r=>Math.abs(r[1])));
      if((priorKey!==key||priorInput!==picker.value)&&(!editing||priorKey)){
        if(!template||priorKey)surface.value=layer.knownSurface&&relief>1e-6&&rows.length<=Continuation.maxStations?"drape":"fft";
        if(!editing)base.value=Math.ceil(hi);
      }
      priorKey=key;priorInput=picker.value;
      for(const opt of surface.options)opt.disabled=opt.value==="level"?layer.continued||!layer.knownSurface:
        opt.value==="drape"?!layer.knownSurface:layer.draped&&relief>1e-6;
      const draped=surface.value==="drape",level=surface.value==="level";
      $("arg"+sourceIndex).parentElement.hidden=!draped;
      if(!down)$("arg"+(sourceIndex+1)).parentElement.hidden=!draped;
      if(!editing)base.parentElement.hidden=!level;
      if(down){
        $("arg2").parentElement.hidden=draped;
        $("arg3").parentElement.hidden=!draped&&$("arg2").value!=="manual";
      }
      const delta=down?-dist:dist,warnings=[];
      if(down&&dist>2*dx)warnings.push("下延超过两倍点距，可能显著放大噪声");
      if(Math.max(Math.abs(rows[0][1]),Math.abs(rows.at(-1)[1]))>.1*peak)warnings.push("端点幅值超过峰值的 10%，注意边界效应");
      if((draped||level)&&rows.length>Continuation.maxStations)warnings.push("超过 "+Continuation.maxStations+" 点，请先重采样");
      else if((draped||level)&&rows.length>384)warnings.push("保留全部测点，使用 384 个等效源，短波分辨率受限");
      if(layer.continued)warnings.push("串联延拓会累积平滑和阻尼影响，反向延拓无法保证恢复原场");
      if(level&&Number(base.value)<hi)warnings.push("基准面低于最高测点");
      if(!level&&!draped&&relief>1e-6)warnings.push("直接 FFT 忽略起伏，建议改用沿地形或先归算");
      if(editing){
        const affected=downstream(key,data.curves.find(c=>c.index===index));
        if(affected.length)warnings.push("应用后重新计算当前下游 "+affected.map(c=>"#"+(c.index+1)).join("、")+"。失败时保留原结果");
        const at=Number($("arg"+(inputIndex+1)).value)-1;
        warnings.push(...previewOrder(index,at,layer.index??-1));
      }
      if(down)warnings.push("下延面不得穿过异常源");
      const target=level?fmt(Number(base.value)+delta,3)+" m":draped?fmt(lo+delta,3)+" 至 "+fmt(hi+delta,3)+" m":
        layer.knownSurface&&relief<1e-6?fmt(lo+delta,3)+" m":"未定义";
      analysisNote(note,[
        ["高程来源",!layer.knownSurface?"高程未知":layer.continued?"所选结果面":p.obs[key].elevations?"文件观测高程":"工程地形与仪器高度"],
        ["计算方法",draped?"二维等效源法":level?"曲面归算后做 FFT":"水平面 FFT"],
        ["平均点距",fmt(dx,2)+" m"],["测线高差",fmt(relief,2)+" m"],
        ["延拓距离 / 点距",fmt(dist/dx,2)+" 倍"],["目标高程",target]
      ],level?"将依次添加曲面归算和延拓两个处理步骤。":"",warnings);
    }catch(e){note.textContent=e.message;}
  }
  $("dialogBody").querySelectorAll("input,select").forEach(el=>el.oninput=update);update();
}
function levelDialog(support,index){
  const old=p.pipeline[index],key=old?.key||keys().find(k=>support.includes(k))||support[0];
  const top=Math.max(...p.obs[key].rows.map(([x])=>observationZ(p,key,x)));
  const defs=[["处理对象",key,support.map(k=>[k,seriesNames[k]])],["目标高程 / m",old?.value??Math.ceil(top)],["等效源阻尼 α",old?.alpha??.0001]];
  if(old)defs.push(["执行次序（从 1 开始）",index+1]);
  fieldsDialog(operations.levelLine[0],defs,([key,value,alpha,order])=>{
    check(!old||Number.isInteger(order)&&order>=1&&order<=p.pipeline.length,"执行次序超出范围");
    const update=q=>{
      if(old)q.pipeline.splice(index,1);
      q.pipeline.splice(old?order-1:q.pipeline.length,0,{...old,key,value,alpha,op:"levelLine",enabled:old?.enabled??true});
    };
    const next={...p,pipeline:p.pipeline.slice(),obs:{[key]:p.obs[key]}};
    update(next);
    prepareLine(()=>processData(next),()=>{
    change(update,"已更新曲面归算");
    mode=key==="grav"?"g":"m";buildPanel();showProcessingResults();
    const d=processed[key].diagnostics.find(s=>s.op==="levelLine");
    if(d)toast("拟合 RMSE "+d.rmse.toPrecision(4)+" "+units[key]+(d.converged?"":"　未收敛"));
    });
  });
  const note=document.createElement("div");
  $("arg0").onchange=()=>{
    const k=$("arg0").value,highest=Math.max(...p.obs[k].rows.map(([x])=>observationZ(p,k,x)));
    if(!old)$("arg1").value=Math.ceil(highest);
    analysisNote(note,[["高程来源",p.obs[k].elevations?"文件观测高程":"工程地形与仪器高度"],["最高观测点",fmt(highest,3)+" m"]],
      "归算后可继续上下延拓。",Number($("arg1").value)<highest?["目标面不得低于最高观测点。"]:[]);

  };
  $("arg1").oninput=$("arg0").onchange;
  $("arg0").onchange();
  $("dialogBody").append(note);
}
function stageOperation(op){
  if(op==="formula")return lineFormula();
  const support=layerKeys().filter(k=>!["normal","free","bouguer"].includes(op)||k==="grav").filter(k=>!["main","rtp"].includes(op)||k==="mag");
  check(support.length,"请先导入对应的参考数据");
  if(op==="levelLine")return levelDialog(support);
  if(["up","down"].includes(op))return continuationDialog(op,support);
  const [name,param,value]=operations[op],defs=[["处理对象",support[0],support.map(k=>[k,seriesNames[k]])]];
  if(param)defs.push([param,op==="main"?p.field[2]:value]);
  fieldsDialog(name,defs,([key,val=0])=>{
    check(processed[key].unit===units[key]||["smooth","shift","sample","spike"].includes(op),"请先旁路导数或倾角步骤，再执行此操作");
    change(q=>q.pipeline.push({op,key,value:val,enabled:true}),"增加步骤　"+name);
    mode=key==="grav"?"g":"m";buildPanel();showProcessingResults();
  });
}
function boundsDialog(){
  const b=p.bodies[selected];check(b,"请先选择单元");
  fieldsDialog("反演物性范围",[
    ["密度差下限",b.rhoBounds?.[0]??-1500],["密度差上限",b.rhoBounds?.[1]??1500],
    [props[p.kind]+"下限",b[p.kind+"Bounds"]?.[0]??-1],[props[p.kind]+"上限",b[p.kind+"Bounds"]?.[1]??1]
  ],([a,b,c,d])=>{check(a<b&&c<d,"下限须小于上限");change(q=>{
    q.bodies[selected].rhoBounds=[a,b];q.bodies[selected][q.kind+"Bounds"]=[c,d];
  },"约束已更新");});
}


function beginInversion(){
  const key=keys().find(k=>profile.delta[k]);
  check(key,"请导入对应的参考数据，或旁路量纲变化的处理步骤");
  fieldsDialog("固定几何　有界物性反演",[
    ["目标异常",key,keys().filter(k=>profile.delta[k]).map(k=>[k,seriesNames[k]])],
    ["最大迭代轮数",60],["相对阻尼",.001],["停止 RMSE",.00001]
  ],([k,n,damping,tol])=>{
    check(n>=1&&n<=500&&Number.isInteger(n)&&damping>=0&&tol>=0,"请检查迭代参数");
    const target=processed[k].rows;
    const xs=target.map(row=>row[0]),zs=xs.map(x=>terrainAt(x)+(p.height||0));
    const field=k==="grav"?"rho":p.kind;
    const candidates=[];
    const bodies=clone(p.bodies);
    for(const b of bodies)if(b.active&&!b.lockProp){
      const bounds=b[field+"Bounds"]||(field==="rho"?[-1500,1500]:[-1,1]);
      check(!(field==="chi"&&(b.demag||b.demagTensor)),"磁化率线性反演需将退磁因子设为 0");
      const result=solveModel({...p,bodies:[{...b,[field]:1,Mr:0}],offset:[0,0]},xs,zs);
      candidates.push({b,bounds,a:result[k],prior:b[field]});
      b[field]=Math.max(bounds[0],Math.min(bounds[1],b[field]));
    }
    check(candidates.length,"没有参与计算且未锁定的单元");
    const initial=solveModel({...p,bodies},xs,zs)[k];
    const r=initial.map((v,i)=>target[i][1]-v);
    const rms=()=>Math.sqrt(r.reduce((s,v)=>s+v*v,0)/r.length);
    const jobState={bodies,history:[rms()],paused:false,done:false,source:p,k,field,solver:"property",settings:{field,damping,tol,maxIterations:n}};
    inversion=jobState;
    switchView("monitor");
    function iterate(){
      if(inversion!==jobState||jobState.source!==p||jobState.done)return;
      if(!jobState.paused){
        for(const {b,bounds:[lo,hi],a,prior} of candidates){
          let norm=0, dot=0;
          for(let j=0;j<r.length;j++){norm+=a[j]*a[j];dot+=a[j]*r[j];}
          if(norm<=1e-24)continue;
          const step=(dot/norm-damping*(b[field]-prior))/(1+damping);
          const next=Math.max(lo,Math.min(hi,b[field]+step));
          for(let j=0;j<r.length;j++)r[j]-=a[j]*(next-b[field]);
          b[field]=next;
        }
        jobState.history.push(rms());
        if(jobState.history.length>n||rms()<=tol)finishProfileFit(jobState,rms()<=tol?"target":"limit");
        redrawAux();
      }
      if(!jobState.done)setTimeout(iterate,50);
    }
    iterate();
  },"开始反演");
}
function adopt(){
  const run=inversion;
  check(run&&run.source===p,"请先对当前方案运行反演");
  finishProfileFit(run,"stopped");
  const datSnapshot=GWInversionDat.profileSnapshot(run);
  $("reference").click();
  change(q=>{
    q.snapshots.push({name:"反演前　"+(p.snapshots.length+1),bodies:q.bodies,field:q.field,kind:q.kind,
      offset:q.offset,annotations:q.annotations,pipeline:clone(q.pipeline)});
    q.bodies=clone(run.bodies);
    const record=q.inversionLog?.find(r=>r.id===run.recordId);
    if(record)record.adopted=true;
    const records=(q.records||[]).map(({datSnapshot,...summary})=>summary);
    q.records=[...records,{field:run.field,history:run.history,datSnapshot}];
  },"已采纳反演结果");
  inversion=null;switchView("profile");
}
function boolDialog(){
  check(p.bodies.length>=2,"至少需要两个单元");
  const other=selected===0?1:0;
  fieldsDialog("布尔运算　保留选中体物性",[
    ["操作对象",other,p.bodies.map((b,i)=>[i,(i+1)+" "+b.name]).filter(row=>row[0]!==selected)],
    ["运算","difference",[["difference","选中体减去对象"],["intersection","交集并替换两体"],["union","并集合并两体"]]]
  ],([j,op])=>change(q=>cutBody(q,selected,+j,op),"布尔运算已完成"));
}
function addAnnotation(){
  dialog("地质标注与层位线",'<p>每行填写名称和坐标，例如「断层 A | 120 30, 180 -30」。只写一个点即可标注文字。</p><textarea id="marks"></textarea>',"保存标注",()=>{
    const rows=$("marks").value.split(/\r?\n/).filter(l=>l.trim()).map(line=>{
      const [name,coords]=line.split("|");
      check(name&&coords,"名称和坐标之间请用 | 分隔");
      const points=coords.split(/[,，]/).map(row=>row.trim().split(/\s+/).map(numeric));
      check(points.every(validXY),"需要 x 和高程 z 两列");return {name:name.trim(),points};
    });
    change(q=>q.annotations=rows,"标注已保存");
  });
  $("marks").value=(p.annotations||[]).map(a=>a.name+" | "+a.points.map(row=>row.join(" ")).join(", ")).join("\n");
}
function exportText(name,data,ext="csv",paper){
  return send("save",{ext,name:name+"."+ext,data,paper}).then(result=>{if(result)toast("已保存 "+result);});
}
function exportProcess(){
  const available=layerKeys().filter(k=>processed[k]?.previous);
  check(available.length,"请先启用至少一个测线处理步骤。网格请用「平面成果导出」。");
  const current=keys().find(k=>available.includes(k))||available[0];
  fieldsDialog("导出处理结果　单通道",[
    ["测线通道",current,available.map(k=>[k,seriesNames[k]+"　"+processed[k].unit+"　"+processed[k].rows.length+" 点"])],
    ["文件格式","dat",[["dat","DAT　无表头"],["csv","CSV　含列名和单位"],["txt","TXT　制表符分列"],["json","JSON　含处理步骤"]]],
    ["坐标列","none",[["down","三列　距离、d 向下为正、处理值"],["up","三列　距离、高程向上为正、处理值"],["none","两列　距离、处理值"]]],
    ["结果曲线","",[]]
  ],([k,ext,vertical,id])=>{
    const layer=processed[k].curves.find(c=>String(c.index)===id);
    check(layer,"请选择结果曲线");
    const steps=[];
    for(let c=layer;c.step;c=c.parent)steps.unshift({...c.step,...c.info});
    exportText("处理结果_"+seriesNames[k]+"_"+(layer.index+1),formatProcessed(k,layer,steps,ext,p.lineName,vertical),ext).catch(e=>toast(e.message));
  },"另存为");
  const note=document.createElement("div"),result=$("arg3");
  $("arg0").parentElement.after(result.parentElement);
  result.onchange=()=>{
    const layer=processed[$("arg0").value].curves.find(c=>String(c.index)===result.value);
    $("arg2").value=layer.knownSurface?"down":"none";
    analysisNote(note,[["有效测点",layer.rows.length],["结果单位",layer.unit]],
      layer.knownSurface?"按所选结果面输出，距离和垂向坐标单位均为 m。":"",layer.knownSurface?[]:["起伏数据直接做水平 FFT 无法确定目标高程，仅支持两列。"]);
  };
  $("arg0").onchange=()=>{
    result.replaceChildren(...processed[$("arg0").value].curves.map(c=>new Option(curveLabel(c)+" ← "+curveLabel(c.parent)+" · "+c.unit,String(c.index))));
    result.selectedIndex=result.length-1;result.onchange();
  };
  $("arg0").onchange();
  $("dialogBody").append(note);
}
function vector(requested=view,options={}){
  const n=plotChannels(requested,options).length+Number(options.model??visible.model);
  const width=options.width||1320,height=n*(options.rowHeight||315)+(options.trim?10:65);
  const ctx=new libs.Context(width,height);
  draw({vector:ctx},requested,options);
  const svg=ctx.getSvg();
  svg.setAttribute("viewBox","0 0 "+width+" "+height);
  for(const line of svg.querySelectorAll("path")){
    if(line.getAttribute("fill")?.startsWith("url(")&&!line.getAttribute("d")?.trim().endsWith("Z"))
      line.setAttribute("fill","none");
  }
  return ctx.getSerializedSvg();
}
function reportElement(parent,tag,content,cls=""){
  const element=document.createElement(tag);
  element.textContent=content;
  element.className=cls;
  parent.append(element);
  return element;
}
function insertGraphic(parent,svg){
  const image=new DOMParser().parseFromString(svg,"image/svg+xml").documentElement;
  check(image.localName==="svg","图形输出失败");
  parent.append(document.importNode(image,true));
}
function resultReport(paper){
  const [inc,dec,f,az]=p.field;
  const root=reportElement(paper,"div","","technicalReport");
  const section=(name)=>{
    const page=reportElement(root,"div","","techPage");
    const bar=reportElement(page,"div","","techBar");
    reportElement(bar,"b","GRAVWEAVE    /    重磁技术报告");
    reportElement(bar,"span",new Date().toLocaleDateString("sv-SE"));
    reportElement(page,"h2",String(root.children.length).padStart(2,"0")+"　"+name);
    reportElement(page,"p",[p.name,p.lineName,p.crs||"本地坐标"].filter(Boolean).join("　 / 　"),"techMeta");
    return page;
  };
  const metrics=(page,pairs)=>{
    const list=reportElement(page,"div","","techMetrics");
    for(const [label,value] of pairs){
      const cell=reportElement(list,"div","");
      reportElement(cell,"small",label);
      reportElement(cell,"b",value);
    }
  };
  const figure=(page,svg,caption)=>{
    const box=reportElement(page,"figure","");
    insertGraphic(box,svg);
    reportElement(box,"figcaption",caption);
  };
  const channels=keys().filter(k=>processed[k]?.previous);
  if(channels.length){
    const results=section("测线处理与异常分析");
    metrics(results,[["测线范围",extent.map(x=>fmt(x)).join(" – ")+" m"],["处理通道",channels.map(k=>seriesNames[k]).join(" / ")],["启用步骤",p.pipeline.filter(s=>s.enabled&&channels.includes(s.key)).length]]);
    for(const k of channels){
      const data=processed[k],peak=limits(data.rows.map(r=>r[1]));
      figure(results,vector("profile",{channel:k,model:false,trim:true,processed:true,finalResult:true,width:850,rowHeight:channels.length===1?400:240}),seriesNames[k]+"　"+continuationLabel(data,false)+"　/　"+data.rows.length+" 个测点");
      const where=v=>fmt(data.rows.find(r=>r[1]===v)[0],2);
      reportElement(results,"p","极小值 "+fmt(peak[0],5)+" "+data.unit+"（测距 "+where(peak[0])+" m），极大值 "+fmt(peak[1],5)+" "+data.unit+"（测距 "+where(peak[1])+" m）。峰峰值 "+fmt(peak[1]-peak[0],5)+" "+data.unit+"。");
    }
    if(channels.length===1){
      const data=processed[channels[0]];
      reportElement(results,"h3","逐步统计　/　"+data.unit);
      const stats=reportElement(results,"table","");
      stats.createTHead().innerHTML="<tr><th>曲线</th><th>测点数</th><th>最小值</th><th>最大值</th><th>峰峰值</th></tr>";
      const tbody=stats.createTBody();
      for(const curve of [data.original,...data.curves].filter(c=>c.unit===data.unit)){
        const [lo,hi]=limits(curve.rows.map(row=>row[1]));
        const row=tbody.insertRow();
        for(const value of [curveLabel(curve),curve.rows.length,fmt(lo,5),fmt(hi,5),fmt(hi-lo,5)])row.insertCell().textContent=value;
      }
    }
    const history=channels.reduce((sum,k)=>sum+processed[k].curves.length,0)>6?section("处理步骤与输入来源"):results;
    if(history===results)reportElement(results,"h3","处理步骤与输入来源");
    for(const k of channels)for(const c of processed[k].curves){
      const step=c.step,method=step.surface==="drape"?"沿地形等效源":step.surface==="fft"?"水平 FFT":"";
      reportElement(history,"p",[seriesNames[k],curveLabel(c),"输入 "+curveLabel(c.parent),method,c.info.sourceDepth?"名义源深 "+fmt(c.info.sourceDepth,3)+" m　源阻尼 "+c.info.sourceDamping:"",step.op==="down"?"α = "+(c.info.alpha??step.alpha??.0025):"",c.info.converged===false?"拟合未收敛":""].filter(Boolean).join("　 / 　"),"techStep");
    }
    if(channels.some(k=>processed[k].curves.some(c=>c.step.op==="down")))reportElement(history,"p","下延可能放大短波噪声。请结合点距、阻尼和端点效应复核局部峰值，目标面不得穿过异常源。","summary");
  }
  paper=section("正演曲线与构造模型");
  metrics(paper,[["测线范围",extent.map(x=>fmt(x)).join(" – ")+" m"],["地形测点",p.terrain.length+" 个"],["仪器高度",(p.height||0)+" m"]]);
  const showModel=visible.model,layer=displayLayer;
  try{
    visible.model=true;
    displayLayer=false;
    figure(paper,vector("profile",{trim:true,width:900,rowHeight:keys().length===1?246:180}),"正演异常与构造剖面　/　高程向上为正，重力向下为正");
    for(const k of keys()){
      const array=profile[k],[low,high]=limits(array);
      const x0=profile.x[array.indexOf(low)],x1=profile.x[array.indexOf(high)];
      const error=profile.delta[k];
      const fit=error?"　拟合 "+error.rows.length+" 点，RMSE "+error.rmse.toPrecision(4)+" "+units[k]:"";
      reportElement(paper,"p",seriesNames[k]+"　最小值 "+fmt(low,5)+" "+units[k]+"（x = "+fmt(x0)+
        " m），最大值 "+fmt(high,5)+" "+units[k]+"（x = "+fmt(x1)+" m）。"+fit,"summary");
    }
    const table=document.createElement("table");
    table.createTHead().innerHTML="<tr><th>编号</th><th>模型单元</th><th>Δρ (kg/m³)</th><th>"+(p.kind==="M"?"ΔM (A/m)":"Δχ (SI)")+"</th><th>走向 Y₁ / Y₂ (m)</th><th>状态</th></tr>";
    const tbody=table.createTBody();
    p.bodies.forEach((b,i)=>{
      const tr=tbody.insertRow();
      for(const val of [i+1,b.name,fmt(b.rho),fmt(b[p.kind],6),b.half?b.half.join(" / "):"二维无限",b.active?"参与":"停用"])
        tr.insertCell().textContent=val;
    });
    if(p.bodies.length){
      const modelPage=p.bodies.length>7?section("模型单元与物性参数"):paper;
      if(modelPage===paper)reportElement(paper,"h3","模型单元与物性参数");
      modelPage.append(table);
    }
    let next=section("全剖面异常场");
    figure(next,vector("grid",{trim:true,width:870,rowHeight:keys().length===1?340:222}),"全剖面网格计算　/　高程单位 m");
    reportElement(next,"p","网格 "+grid.xs.length+" × "+grid.zs.length+"，高程范围 "+fmt(grid.zs[0])+" 至 "+fmt(grid.zs.at(-1))+
      " m。色标采用"+stretchLabels[gridStretch()]+"，超限值仅在图中饱和。全剖面包含单元内部的计算值，磁场在介质边界附近随采样位置变化。");
    reportElement(next,"h3","网格统计与极值位置");
    for(const k of keys()){
      const [lo,hi]=limits(grid[k]);
      const pos=v=>{
        const i=grid[k].indexOf(v);
        return "x = "+fmt(grid.xs[i%grid.xs.length],2)+" m，z = "+fmt(grid.zs[Math.floor(i/grid.xs.length)],2)+" m";
      };
      reportElement(next,"p",seriesNames[k]+"　极小值 "+fmt(lo,5)+" "+units[k]+"（"+pos(lo)+"），极大值 "+fmt(hi,5)+" "+units[k]+"（"+pos(hi)+"）。","summary");
    }
    if(p.imaging?.couplingReview)renderCouplingReview(section("交叉梯度耦合对照"),p.imaging);
    if(p.imaging?.pairReview)pairDiagnostics(section("分场反演与留出验证"),p.imaging);
     if(p.imaging?.jointScan)renderJointScan(section("联合反演选参诊断"),p.imaging,true);
    next=section("计算条件与分析依据");
    reportElement(next,"h3","数据来源与模型假设");
    reportElement(next,"p","地磁倾角 "+fmt(inc)+"°，偏角 "+fmt(dec)+"°，总场 "+fmt(f)+" nT，测线方位角 "+fmt(az)+"°。重力与磁力背景偏移分别为 "+(p.offset?.[0]||0)+" mGal、"+(p.offset?.[1]||0)+" nT。");
    reportElement(next,"p","计算采用均匀物性多边形截面。二维模式假定走向无限长，有限走向模式计入两个端面的影响。磁异常按主场方向作一阶投影。");
    for(const k of keys()){
      const obs=p.obs[k];
      if(obs)reportElement(next,"p",seriesNames[k]+"参考文件　"+obs.name+"（"+obs.rows.length+" 点）。");
      for(const c of processed[k]?.curves||[]){
        const step=c.step;
        if(!["up","down","levelLine"].includes(step.op))reportElement(next,"p",curveLabel(c)+"　"+(step.op==="formula"?step.formula:step.value));
      }
    }
    for(const [i,b] of p.bodies.entries())if(b.Mr||b.demag)
      reportElement(next,"p",(i+1)+" 号体　剩磁 "+(b.Mr||0)+" A/m，倾角 "+(b.Ir||0)+"°，偏角 "+(b.Dr||0)+"°，退磁因子 "+(b.demag||0)+"。");
    if(overlaps.length)reportElement(next,"p","存在重叠单元，叠加计算的单元对为 "+overlaps.map(pair=>pair.map(i=>i+1).join("/")).join("、"));
    if(typeof buildScientificReport==="function"){
      const conv=typeof imagingConvergenceSummary==="function"?imagingConvergenceSummary(p.imaging):"仅正演模拟";
      const reportErrors=keys().filter(k=>profile.delta[k]).map(k=>({channel:seriesNames[k],rmse:Number(profile.delta[k].rmse.toPrecision(4)),unit:units[k]}));
      const sr=buildScientificReport({
        title:p.name+"　"+p.lineName,
        crs:p.crs||"本地直角坐标",
        convergence:conv,
        errors:reportErrors,
        params:{height:p.height||0,kind:p.kind,bodyCount:p.bodies.length,grid:grid.xs.length+"×"+grid.zs.length,imaging:p.imaging?.cfg?.channels||null},
        sources:keys().map(k=>p.obs[k]?seriesNames[k]+": "+p.obs[k].name+" ("+p.obs[k].rows.length+" 点)":seriesNames[k]+": 无外部观测"),
      });
      reportElement(next,"h3","核心公式与局限");
      for(const f of sr.formulas)reportElement(next,"p",f,"techFormula");
      reportElement(next,"p","收敛状态："+sr.convergence);
      for(const e of sr.errors)reportElement(next,"p","拟合误差　"+e.channel+" RMSE = "+e.rmse+(e.unit?" "+e.unit:""));
      for(const l of sr.limitations)reportElement(next,"p","局限："+l);
      reportElement(next,"h3","参考文献");
      sr.references.forEach((r,i)=>reportElement(next,"p","["+(i+1)+"] "+r.citation,"techRef"));
    }
  }finally{visible.model=showModel;displayLayer=layer;}
}
async function exportVector(type){
  const source=p;
  if(view==="grid"||type==="report")await getGrid();
  check(source===p,"参数已更新，请重新导出");
  if(type==="svg")return exportText("重磁剖面",vector(),"svg");
  const paper=$("paper");
  paper.replaceChildren();
  if(type==="report")resultReport(paper);
  else{
    reportElement(paper,"h2",p.name+"　"+p.lineName);
    insertGraphic(paper,vector());
  }
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  return exportText(type==="report"?"重磁技术报告":"重磁剖面","","pdf",type==="report"?"A4-P":undefined);
}
function exportDxf(){
  const lines=["0","SECTION","2","ENTITIES"];
  function polyline(points,layer,closed){
    lines.push("0","LWPOLYLINE","8",layer,"90",points.length,"70",closed?1:0);
    for(const [x,z] of points)lines.push("10",x,"20",z);
  }
  polyline(p.terrain,"TOPO",false);
  p.bodies.forEach((b,i)=>polyline(b.points,"BODY_"+(i+1),true));
  lines.push("0","ENDSEC","0","EOF");
  return exportText("构造剖面",lines.join("\r\n"),"dxf");
}
function deliveryItems(){
  return [null,["file","矢量图 SVG","",()=>exportVector("svg")],["map","剖面 PDF","",()=>exportVector("pdf")],
    ["points","模型 DXF","",exportDxf],["file","技术报告 PDF","",()=>exportVector("report")],
    ["layers","多测线批量出图","",batchLines],
    ["folder","打开结果文件夹","",()=>send("folder",{})]];
}


function toggleSheet(which,force=false){
  $("drawer").hidden=!force&&sheet===which&&!$("drawer").hidden;
  sheet=which;
  if(!$("drawer").hidden)renderSheet();
}
let filter="",sortOrder=1;
function curveDiffStats(a,b){
  if(!a||!b||a.unit!==b.unit||!a.rows?.length||!b.rows?.length)return null;
  if(a.rows.length!==b.rows.length)return {aligned:false};
  let maxDiff=0,sumSq=0;
  for(let i=0;i<a.rows.length;i++){
    if(Math.abs(a.rows[i][0]-b.rows[i][0])>1e-9)return {aligned:false};
    const d=Math.abs(a.rows[i][1]-b.rows[i][1]);
    if(d>maxDiff)maxDiff=d;
    sumSq+=d*d;
  }
  return {aligned:true,maxDiff,rmsDiff:Math.sqrt(sumSq/a.rows.length),peakA:Math.max(...a.rows.map(r=>Math.abs(r[1]))),peakB:Math.max(...b.rows.map(r=>Math.abs(r[1])))};
}
function previewReorder(key,fromIndex,toIndex){
  const en=document.documentElement.lang==="en",tr=(zh,english)=>en?english:zh;
  const origin=p,nextPipe=p.pipeline.slice();
  [nextPipe[fromIndex],nextPipe[toIndex]]=[nextPipe[toIndex],nextPipe[fromIndex]];
  const candidate={...p,pipeline:nextPipe};
  let afterAll;
  const show=()=>{
    check(p===origin,tr("测线已变化，请重新打开","Line changed. Reopen preview."));
    const before=processed[key],after=afterAll[key];
    const orderText=pipe=>pipe.map((s,idx)=>s.key===key?(curveLabel({index:idx,step:s})+(s.enabled?"":" ["+tr("已旁路","off")+"]")):null).filter(Boolean).join(" → ");
    const stats=curveDiffStats(before,after);
    const same=before.unit===after.unit;
    dialog(tr("重排步骤 · 前后差异预览","Reorder step · Diff preview"),
      '<p id="reorderOrder"></p><div id="reorderChart" class="pastChart"></div><p id="reorderStats"></p>',
      tr("确认重排","Apply reorder"),()=>{
        check(p===origin,tr("测线已变化，请重新打开","Line changed. Reopen preview."));
        change(q=>{q.pipeline=nextPipe;},tr("重排处理步骤","Reordered pipeline step"));
        showProcessingResults();
      },true);
    $("reorderOrder").textContent=tr("原顺序：","Before: ")+orderText(origin.pipeline)+"\n"+tr("新顺序：","After:  ")+orderText(nextPipe);
    const lo=Math.min(before.rows[0][0],after.rows[0][0]),hi=Math.max(before.rows.at(-1)[0],after.rows.at(-1)[0]);
    const image=document.createElement("img");image.alt=tr("重排前后曲线对照","Before and after reorder plot");
    image.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(vector("profile",{model:false,isolated:true,channel:key,
      curveSet:{main:{...after,step:{displayName:tr("重排后","After"),op:"after"}},others:same?[{...before,step:{displayName:tr("重排前","Before"),op:"before"}}]:[]},
      distanceRange:[lo,hi],lines:true,trim:true,width:860,rowHeight:300}));
    $("reorderChart").replaceChildren(image);
    $("reorderStats").textContent=!same
      ?tr("单位变化：","Unit changed: ")+before.unit+" → "+after.unit+tr("（未直接计算差值）"," (difference skipped)")
      :stats?.aligned
        ?tr("最大绝对差 ","Max |Δ| ")+stats.maxDiff.toPrecision(4)+" "+after.unit+"　RMS 差 "+stats.rmsDiff.toPrecision(4)+" "+after.unit+"　峰值 "+stats.peakA.toPrecision(4)+" → "+stats.peakB.toPrecision(4)+" "+after.unit
        :tr("测点数量或里程不一致（","Station grid differs (")+before.rows.length+" → "+after.rows.length+tr("），未直接计算逐点差值。",").");
  };
  try{
    prepareLine(()=>{afterAll=processData(candidate);return afterAll},show);
  }catch(e){
    dialog(tr("无法重排步骤","Cannot reorder step"),"",null);
    $("dialogBody").textContent=tr("新顺序会导致输入引用冲突或参数无效：","New order violates curve dependencies or parameters: ")+e.message;
  }
}
function showProfileHistory(key){
  const list=p.profileHistory[key],field=processed[key],line=p;
  dialog(seriesNames[key]+" · 历史结果",'<label>归档时间及原因<select id="pastVersion"></select></label><div id="pastChart" class="pastChart"></div><p id="pastNote"></p>',null,null,true);
  const pick=$("pastVersion"),chart=$("pastChart");
  list.forEach((item,i)=>pick.add(new Option(new Date(item.at).toLocaleString()+" · #"+(item.oldIndex+1)+" · "+item.reason,String(i))));
  const chosen=()=>list[Number(pick.value)];
  function render(){
    const item=chosen(),rows=item.rows,unit=item.unit;
    const old={rows,unit,step:{displayName:"历史结果",op:"history"},index:-1};
    const same=field.unit===unit;
    const current={...field,step:{displayName:"当前结果",op:"current"}};
    const lo=Math.min(rows[0][0],extent[0]),hi=Math.max(rows.at(-1)[0],extent[1]);
    const image=document.createElement("img");image.alt="历史结果与当前计算对照";
    image.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(vector("profile",{model:false,isolated:true,channel:key,
      curveSet:{main:old,others:same?[current]:[]},distanceRange:[lo,hi],lines:true,trim:true,width:860,rowHeight:320}));
    chart.replaceChildren(image);
    const inputs=item.steps.map((step,i)=>curveLabel({step,index:i})).join(" → ");
    const stats=curveDiffStats(old,field);
    const diffText=stats?.aligned?"　最大 |Δ| "+stats.maxDiff.toPrecision(4)+" "+unit+"　RMS 差 "+stats.rmsDiff.toPrecision(4)+" "+unit:"";
    const curHash=line.obs[key]?.source?.sha256;
    const hashWarn=item.sourceHash&&curHash&&item.sourceHash!==curHash?"　提示：该历史快照来自不同原始文件，共享工区前请核对或删除。":"";
    $("pastNote").textContent="历史结果仅供对照，不参与当前计算。"+(same?"仅按里程对照，观测面可能不同。":"单位不同，未叠加当前结果。")+
      "　"+rows.length+" 点 · "+unit+diffText+"　"+inputs+"　原文件摘要 "+(item.sourceHash||"未记录")+hashWarn;
  }
  pick.onchange=render;render();
  $("actions").prepend(mkButton("导出历史 DAT",()=>{
    const item=chosen(),data={rows:item.rows,heights:item.elevations,knownSurface:!!item.elevations,unit:item.unit};
    exportText("history-"+key,formatProcessed(key,data,[],"dat",p.id,data.knownSurface?"up":"none"),"dat").catch(reportFailure);
  }),mkButton("用当前观测重算",()=>{
    check(p===line,"测线已变化，请重新打开历史");
    const item=chosen();
    if(!confirm("将历史参数链追加为新分支，使用当前原场和当前高程重新计算。原有步骤保留，最终结果将切换到新分支。"))return;
    let inputId="raw";
    const steps=item.steps.map(step=>{
      const copy={...step,inputId,curveId:crypto.randomUUID(),enabled:true,configuredAt:new Date().toISOString()};
      inputId=copy.curveId;
      return copy;
    });
    const next={...p,pipeline:[...p.pipeline,...steps]};
    prepareLine(()=>processData(next),()=>{
      change(q=>q.pipeline.push(...steps),"从历史参数重算");
      $("dialog").close();showProcessingResults();
    });
  }),mkButton("删除此版本",()=>{
    check(p===line,"测线已变化，请重新打开历史");
    const idx=Number(pick.value);
    if(!confirm("仅删除当前选中的这一条历史结果？"))return;
    change(q=>{
      const nextList=(q.profileHistory?.[key]||[]).filter((_,j)=>j!==idx);
      q.profileHistory={...q.profileHistory};
      if(nextList.length)q.profileHistory[key]=nextList;
      else delete q.profileHistory[key];
      if(!Object.keys(q.profileHistory).length)delete q.profileHistory;
    },"删除单条曲线历史");
    $("dialog").close();
    if(p.profileHistory?.[key]?.length)showProfileHistory(key);
  }),mkButton("清空历史",()=>{
    if(!confirm("清空本通道历史结果？当前处理链保持不变。"))return;
    change(q=>{q.profileHistory={...q.profileHistory};delete q.profileHistory[key]},"清空曲线历史");
    $("dialog").close();
  }));
}
// The independent variable shared with the potential-field plots is distance only.
function seismicStationPanel({index,state,reg},canvas,note){
  let generation=0,readId=0,bytes=0;
  const cache=new Map(),header=k=>GWTraceIO.edited(index,k,state.changes||[]);
  const datumFor=k=>reg.datumAt?reg.datumAt(reg.km[k],k):reg.datum;
  const ordinate=(t,k)=>reg.model?datumFor(k)-reg.model.depth(t):t;
  const time=(y,k)=>reg.model?reg.model.time(datumFor(k)-y):y;
  const unit=reg.model?"m":"ms";
  const current=()=>canvas.isConnected&&$("dialog").open&&!canvas.closest(".stationPanel").hidden;
  async function samples(k){
    if(cache.has(k))return cache.get(k);
    const v=await GWSegy.samples(index,k);
    if(!cache.has(k)&&v.byteLength<=12582912){
      while(bytes+v.byteLength>12582912){
        const first=cache.keys().next().value;
        bytes-=cache.get(first).byteLength;cache.delete(first);
      }
      cache.set(k,v);bytes+=v.byteLength;
    }
    return v;
  }
  const status=document.createElement("output");
  canvas.parentElement.after(status);
  function cancel(){generation++;readId++;status.textContent="";}
  function draw(frame,[xmin,xmax],right){
    cancel();
    const ticket=generation,left=56,top=40,bottom=225,W=right-left,H=bottom-top;
    const X=x=>left+(x-xmin)*W/(xmax-xmin);
    frame.panel={left,right,top,bottom,X,xmin,xmax};
    const dpr=Math.max(2,Math.min(4,devicePixelRatio*canvas.clientWidth/600));
    canvas.width=Math.round(600*dpr);canvas.height=Math.round(270*dpr);
    const ctx=canvas.getContext("2d");
    ctx.scale(canvas.width/600,canvas.height/270);
    ctx.fillStyle="#fff";ctx.fillRect(0,0,600,270);
    ctx.font='12px "Microsoft YaHei UI", sans-serif';ctx.fillStyle="#202932";
    ctx.fillText(reg.model?"高程 / m":"双程时 / ms",8,22);
    ctx.fillText(index.file.name,105,22,300);
    ctx.textAlign="center";
    for(let j=0;j<=5;j++)ctx.fillText(fmt(xmin+j*(xmax-xmin)/5,2),left+j*W/5,242,78);
    ctx.fillText("测线距离 / m",left+W/2,261);
    ctx.strokeStyle="#c9c4b8";ctx.strokeRect(left,top,W,H);
    const columns=new Map();
    for(let i=0;i<W;i++){
      const x=xmin+(i+.5)*(xmax-xmin)/W;
      if(x<reg.lo||x>reg.hi)continue;
      const k=reg.nearest(x);
      if(!columns.has(k))columns.set(k,{a:header(k),pixels:[]});
      columns.get(k).pixels.push(i);
    }
    if(!columns.size){status.textContent="当前窗口无共同覆盖";return}
    let begin=Infinity,end=-Infinity;
    const keys=[...columns.keys()];
    for(const {a} of columns.values()){
      begin=Math.min(begin,a.delay);end=Math.max(end,a.delay+(a.n-1)*a.interval/1000);
    }
    const y0=Math.max(...keys.map(k=>ordinate(begin,k))),y1=Math.min(...keys.map(k=>ordinate(end,k)));
    if(!Number.isFinite(y0+y1)||y0===y1){status.textContent="请检查采样时间和速度模型";return}
    frame.panel.yAt=t=>y0+(y1-y0)*t;
    ctx.textAlign="right";
    for(let i=0;i<=4;i++)ctx.fillText(fmt(y0+(y1-y0)*i/4,1),left-5,top+i*H/4+4,48);
    const raster=document.createElement("canvas");
    raster.width=W;raster.height=H;
    const rasterCtx=raster.getContext("2d"),image=rasterCtx.createImageData(W,H);
    const values=new Float64Array(W*H).fill(NaN);
    const ys=Array.from({length:H},(_,i)=>frame.panel.yAt((i+.5)/H));
    status.textContent="正在读取 SEG-Y…";
    async function render(){
      let peak=0;
      for(const [k,{a,pixels}] of columns){
        if(generation!==ticket||!current())return;
        const trace=await samples(k);
        for(let j=0;j<H;j++){
          const v=GWTrace.at(trace,(time(ys[j],k)-a.delay)*1000/a.interval);
          if(!Number.isFinite(v))continue;
          peak=Math.max(peak,Math.abs(v));
          for(const i of pixels)values[j*W+i]=v;
        }
      }
      if(generation!==ticket||!current())return;
      values.forEach((v,i)=>{
        if(!Number.isFinite(v))return;
        const m=Math.abs(v)/(peak||1),q=4*i;
        image.data[q]=248-m*(v<0?216:68);
        image.data[q+1]=248-m*(v<0?157:189);
        image.data[q+2]=248-m*(v<0?114:206);image.data[q+3]=255;
      });
      rasterCtx.putImageData(image,0,0);ctx.drawImage(raster,left,top);
      ctx.fillText("振幅 ±"+peak.toPrecision(3),right,22,110);
      for(const pt of reg.points){
        const x=X(pt.x),y=top+H*(ordinate(pt.t,pt.k)-y0)/(y1-y0);
        if(x<left||x>right||y<top||y>bottom)continue;
        ctx.fillStyle=pt.kind==="断层"?"#ac5800":"#006b53";ctx.fillRect(x-2,y-2,4,4);
      }
      status.textContent="预览 "+columns.size+" 道 · 窗口振幅归一化 · 绿色层位 / 橙色断层";
    }
    render().catch(e=>{if(generation===ticket&&current())status.textContent="地震读取失败："+e.message});
  }
  function read(x,vertical,visible){
    const id=++readId;
    if(!visible||!current()){note.textContent="";return}
    if(x<reg.lo||x>reg.hi){note.textContent="超出共同里程，地震未测";return}
    const k=reg.nearest(x),a=header(k);
    const text="道序 "+(k+1)+"　CDP "+a.cdp+"　道里程 "+fmt(reg.km[k],2)+" m　里程差 "+fmt(reg.km[k]-x,2)+" m";
    note.textContent=text;
    if(!Number.isFinite(vertical))return;
    const t=time(vertical,k);
    samples(k).then(v=>{
      if(id!==readId||!current())return;
      const amp=GWTrace.at(v,(t-a.delay)*1000/a.interval);
      note.textContent=text+"　"+fmt(vertical,2)+" "+unit+"　振幅 "+(Number.isFinite(amp)?amp.toPrecision(5):"未测");
    }).catch(e=>{if(id===readId&&current())note.textContent=e.message});
  }
  return {draw,read,cancel};
}
function stationPropertyPanel(frame,result,range,right){
  const {nx,nz,x0,dx,dz,top,kind}=result.cfg,{channel}=frame.opts,values=result.values[channel];
  const [xmin,xmax]=range,left=56,bottom=225,y0=40;
  const unit=channel==="grav"?"kg/m³":kind==="M"?"A/m":"SI";
  const X=x=>left+(x-xmin)*(right-left)/(xmax-xmin);
  frame.panel={left,right,top:y0,bottom,X,xmin,xmax,yAt:f=>top-f*nz*dz};
  const canvas=frame.img,scale=Math.max(2,Math.min(4,devicePixelRatio*canvas.clientWidth/600));
  canvas.width=Math.round(scale*600);canvas.height=Math.round(scale*270);
  const ctx=canvas.getContext("2d");ctx.scale(canvas.width/600,canvas.height/270);
  ctx.fillStyle="white";ctx.fillRect(0,0,600,270);
  ctx.fillStyle="#202932";ctx.font='12px "Microsoft YaHei UI",sans-serif';
  ctx.fillText("高程 / m",8,21);ctx.fillText("物性 / "+unit,420,21);
  ctx.textAlign="right";
  for(let j=0;j<=4;j++)ctx.fillText(fmt(top-j*nz*dz/4,2),left-5,y0+j*(bottom-y0)/4+4,49);
  ctx.textAlign="center";
  for(let j=0;j<=5;j++)ctx.fillText(fmt(xmin+j*(xmax-xmin)/5,2),left+j*(right-left)/5,242,78);
  ctx.fillText("测线距离 / m",(left+right)/2,261);
  const limit=Math.max(...limits(values).map(Math.abs))||1;
  ctx.fillStyle=scaleGradient(ctx,y0,bottom);ctx.fillRect(right+8,y0,7,bottom-y0);
  ctx.fillStyle="#202932";ctx.textAlign="left";
  for(const v of [-1,0,1])ctx.fillText(String(+(v*limit).toPrecision(3)),right+18,y0+4+(1-v)*(bottom-y0)/2,580-right);
  const raster=document.createElement("canvas");raster.width=nx;raster.height=nz;
  const rc=raster.getContext("2d"),image=rc.createImageData(nx,nz);
  const ramp=document.createElement("canvas");ramp.width=1;ramp.height=257;
  const c=ramp.getContext("2d");c.fillStyle=scaleGradient(c,0,257);c.fillRect(0,0,1,257);
  const colors=c.getImageData(0,0,1,257).data;
  values.forEach((v,i)=>{
    if(excluded(result.cfg,i))return;
    const pos=4*Math.round(128*(1-v/limit));
    image.data.set(colors.subarray(pos,pos+4),4*i);
  });
  rc.putImageData(image,0,0);
  ctx.save();ctx.beginPath();ctx.rect(left,y0,right-left,bottom-y0);ctx.clip();
  ctx.imageSmoothingEnabled=false;
  ctx.drawImage(raster,X(x0),y0,X(x0+nx*dx)-X(x0),bottom-y0);
  ctx.restore();ctx.strokeStyle="#c9c4b8";ctx.strokeRect(left,y0,right-left,bottom-y0);
  frame.read=(x,z)=>{
    const col=Math.floor((x-x0)/dx),row=Math.floor((top-z)/dz);
    if(col<0||row<0||col>=nx||row>=nz)return "网格外";
    const i=row*nx+col;
    return "高程 "+fmt(z,2)+" m　"+(excluded(result.cfg,i)?"空气单元":values[i].toPrecision(5)+" "+unit);
  };
}
function compareStations(key,withSeismic=false){
  const field=processed[key];
  check(field,"请先导入观测");
  const {main,others}=profileCurves(key,field);
  const layers=[["原始场","profile",{processed:true,original:true}],["当前主曲线","profile",{processed:true}],
    ["模型预测","profile",{processed:false}],["最终目标残差","res",{}]];
  dialog("测线对照 · "+seriesNames[key],'<div class="profileMatrix"></div><p id="stationValues"></p><div class="sourceMapping"><label>里程 / m<select id="stationPick"></select></label><label>标记<select id="markType"><option value="bookmark">书签</option><option value="interpret">解释</option><option value="exclude">建议排除</option></select></label><label>说明或排除理由<input id="stationText" maxlength="240"></label></div><p>标记仅供审阅，不删除或自动剔除测点。缺少同面、同单位目标时不计算残差。</p><div id="stationMarks"></div>',"保存标记",()=>{
    const x=Number($("stationPick").value),type=$("markType").value,text=$("stationText").value.trim();
    check(type==="bookmark"||text,"请填写解释或排除理由");
    change(q=>{
      const notes=(q.stationNotes||[]).filter(m=>m.x!==x||m.key!==key||m.type!==type);
      q.stationNotes=[...notes,{x,key,type,text}];
    },"已保存测点标记");
  },true);
  const matrix=$("dialogBody").querySelector(".profileMatrix"),pick=$("stationPick");
  const locations=Array.from(new Set([...field.original.rows,...main.rows].map(r=>r[0]))).sort((a,b)=>a-b);
  for(const x of locations)pick.append(new Option(String(x),String(x)));
  const maps=[new Map(field.original.rows),new Map(main.rows),new Map(profile.x.map((x,i)=>[x,profile[key][i]])),new Map(profile.delta[key]?.rows||[])];
  const other=key==="grav"?"mag":"grav";
  if(processed[other]){
    layers.push([seriesNames[other]+" · 原始场","profile",{channel:other,processed:true,original:true}]);
    maps.push(new Map(processed[other].original.rows));
  }
  let section,registration,reason="";
  try{
    if(!p.jointLink)throw Error("尚未配准。请先导入 SEG-Y，再在「视图 → 地震与联合 → 重磁震联合剖面」核对坐标、道距与横向容差。");
    registration=GWJoint.connect(p.jointLink);
    check(registration.channels[key],"所选通道的单位或观测面不兼容，请先旁路相关处理");
  }catch(err){registration=null;reason=err.message}
  const modelIndex=layers.length;
  layers.push(["构造剖面","profile",{modelOnly:true,modelProperty:key==="grav"?"rho":p.kind}]);
  const volumeIndex=layers.length;
  layers.push(["三维建模体","volume",{}]);
  const seismicIndex=registration?layers.length:-1;
  if(registration)layers.push(["地震剖面","seismic",{}]);
  for(const channel of [key,other]){
    for(const curve of processed[channel]?.curves||[]){
      layers.push([seriesNames[channel]+" "+curveLabel(curve),"profile",{channel,curveSet:{main:curve,others:[]}}]);
    }
  }
  const image=p.imaging;
  if(image&&!image.stale&&image.cfg.ny===1&&!image.cfg.mvi){
    for(const channel of image.cfg.channels)if(image.values?.[channel]){
      layers.push([channel==="grav"?"反演密度差":image.cfg.kind==="M"?"反演磁化强度差":"反演磁化率差","property",{channel}]);
    }
  }
  const readout=document.createElement("output");readout.className="stationReadout";
  matrix.after(readout);
  $("dialog").style.width="1160px";
  const toolbar=document.createElement("div");toolbar.className="stationLayout";
  toolbar.innerHTML='<select aria-label="分屏方式"><option value="four">四图</option><option value="custom">自选四图</option><option value="side">左右对照</option><option value="stack">上下对照</option></select><select aria-label="第一图"></select><select aria-label="第二图"></select><select aria-label="第三图"></select><select aria-label="第四图"></select><label><input type="checkbox" checked>联动里程</label><label><input type="checkbox" checked>同步范围</label><label><input type="checkbox">统一色限</label>';
  const [layout,...selectors]=toolbar.querySelectorAll("select");
  const [first,second]=selectors;
  const [linked,syncRange,syncLimit]=toolbar.querySelectorAll("input");
  matrix.before(toolbar);
  const hint=document.createElement("p");hint.className="stationHint";toolbar.after(hint);
  if(registration){
    const r=registration.reg;
    hint.textContent="共同里程 "+fmt(r.lo,2)+" – "+fmt(r.hi,2)+" m　"+(r.reverse?"反向":"正向")+"　"+
      (r.max==null?"手工里程，横向偏离未核验":"最大横向偏离 "+fmt(r.max,2)+" m")+"　"+
      (r.model?"按已保存速度模型显示高程":"时间域，仅联动里程");
    toolbar.append(mkButton("地震对照",()=>{
      layout.value="stack";first.value="1";second.value=String(seismicIndex);focused=-1;active=1;
      selectors[2].value="2";selectors[3].value="3";
      for(let j=0;j<ranges.length;j++)ranges[j]=[r.lo,r.hi];
      paint();
    }));
  }else if(p.jointLink||p.externalAssets?.length)hint.textContent="地震联动不可用　"+reason;
  else hint.hidden=true;
  const frames=[],ranges=layers.map(()=>extent.slice());
  let scene=null,resizeScene=null;
  const modelData={...p,polyModel:undefined,imaging:undefined};
  const lineNote=document.createElement("output");lineNote.className="stationLinkInfo";matrix.before(lineNote);
  const coordinate=x=>!p.terrainPlaceholder&&x>=p.terrain[0][0]&&x<=p.terrain.at(-1)[0]?terrainAt(x):null;
  function scenePanel(frame){
    if(!scene){
      const noop=()=>{};
      try{
        scene=libs.volumeView(frame.viewport,noop,noop,noop,noop,()=>"",x=>{
          active=volumeIndex;
          pick.selectedIndex=nearest(locations,x);
          show();
        });
      }catch(e){frame.viewport.textContent="三维建模体需要 WebGL 2。"+e.message;return}
      resizeScene=new ResizeObserver(()=>{
        if(scene&&frame.viewport.isConnected&&!frame.box.hidden)scene(modelData,key==="grav"?"rho":p.kind,selected);
      });
      resizeScene.observe(frame.viewport);
    }
    scene(modelData,key==="grav"?"rho":p.kind,selected);
  }
  toolbar.append(mkButton("模型对照",()=>{
    layout.value="custom";
    [0,1,modelIndex,volumeIndex].forEach((v,i)=>selectors[i].value=String(v));
    active=1;focused=-1;paint();
  }));
  const filled={};
  for(const channel of [key,other]){
    const obs=p.obs[channel];
    filled[channel]=new Set(obs?.interpolatedX||[]);
    if(obs?.missing==="interpolate")for(const r of obs.raw||[])if(r[1]==null)filled[channel].add(r[0]);
  }
  lineNote.title="● 曲线上已有的样点　○ 线性插值或已记录的导入补点　偏距为最近测点里程减光标里程";
  const compatibleLimit=main.unit===units[key];
  syncLimit.disabled=!compatibleLimit;
  if(!compatibleLimit)syncLimit.parentElement.title="单位不同，不能共用色限";
  const shared=Math.max(1e-12,...[...maps.slice(0,4),...others.map(c=>new Map(c.rows))].map(m=>{
    let peak=0;for(const v of m.values())peak=Math.max(peak,Math.abs(v));return peak;
  }));
  let active=0,focused=-1;
  function mark(x,y){
    const z=coordinate(x),near=locations[nearest(locations,x)];
    const summary=["里程 "+fmt(x,2)+" m","地表高程 "+(z==null?"—":fmt(z,2)+" m"),"最近测点 "+fmt(near,2)+" m","偏距 "+fmt(near-x,2)+" m"];
    if(Number.isFinite(y)&&frames[active]?.read)summary.push(frames[active].read(x,y));
    for(const [i,frame] of frames.entries()){
      if(frame.box.hidden||(!linked.checked&&active!==i)||!frame.series)continue;
      const {rows,unit,label}=frame.series;
      if(!rows?.length||x<rows[0][0]||x>rows.at(-1)[0]){summary.push(label+" —");continue;}
      frame.axis??=rows.map(r=>r[0]);
      const j=nearest(frame.axis,x),exact=rows[j][0]===x;
      const value=exact?rows[j][1]:interpolate(rows,x);
      const sample=exact&&(i===2||!filled[frame.opts.channel||key].has(x));
      summary.push(label+" "+(sample?"● ":"○ ")+fmt(value,5)+" "+unit);
    }
    lineNote.textContent=summary.join("　");
    if(scene&&!frames[volumeIndex].box.hidden){
      const visible=z!=null&&(linked.checked||active===volumeIndex);
      scene.station(visible?x:null,z??0);
      frames[volumeIndex].note.textContent=(visible?"里程 "+fmt(x,2)+" m　":"")+"沿走向示意，点击实体定位，拖动旋转，滚轮缩放";
    }
    if(section){
      section.read(x,y,linked.checked||active===seismicIndex);
    }
    frames.forEach(({panel,cursor},i)=>{
      if(!panel)return;
      cursor.hidden=(i===seismicIndex&&(x<registration.reg.lo||x>registration.reg.hi))||(!linked.checked&&active!==i)||x<panel.xmin||x>panel.xmax;
      cursor.style.left=panel.X(x)/6+"%";
      cursor.style.top=panel.top/2.7+"%";
      cursor.style.height=(panel.bottom-panel.top)/2.7+"%";
    });
  }
  function zoom(i,scale,center){
    const [a,b]=ranges[i],total=extent[1]-extent[0];
    const width=Math.max(total/64,Math.min(total,(b-a)*scale));
    const left=Math.max(extent[0],Math.min(center-(center-a)*width/(b-a),extent[1]-width));
    ranges[i]=[left,left+width];active=i;
    if(syncRange.checked)for(let j=0;j<ranges.length;j++)ranges[j]=ranges[i].slice();
    paint();
  }
  layers.forEach(([title,type,opts],i)=>{
    for(const select of selectors)select.add(new Option(title,String(i)));
    const box=document.createElement("div");box.className="stationPanel";matrix.append(box);
    const head=mkButton(title+(i===1?" · "+curveLabel(main):""),()=>{
      focused=focused===i?-1:i;active=i;paint();
    });
    head.title="聚焦此图或返回分屏";box.append(head);
    const frame={box,type,opts};frames.push(frame);
    if(type==="volume"){
      frame.viewport=reportElement(box,"div","","stationVolume");
      frame.note=reportElement(box,"small","");
      return;
    }
    const curve=opts.curveSet?.main;
    if(curve||i<maps.length){
      const rows=curve?.rows??Array.from(maps[i]);
      frame.series={rows,unit:curve?.unit??(i===1?main.unit:units[i===4?other:key]),label:title};

    }
    if(type==="res"&&!profile.delta[key]){reportElement(box,"p","当前目标不可直接与预测值比较");return}
    const wrap=document.createElement("div");wrap.className="stationPlot";
    const img=document.createElement(type==="seismic"||type==="property"?"canvas":"img");img.alt=title;img.draggable=false;
    img.setAttribute("aria-label",title);
    const cursor=document.createElement("i");cursor.hidden=true;
    wrap.append(img,cursor);box.append(wrap);Object.assign(frame,{img,cursor});
    if(type==="seismic")section=seismicStationPanel(registration,img,readout);
    const locate=e=>{
      const b=wrap.getBoundingClientRect(),a=frame.panel;
      const t=((e.clientX-b.left)*600/b.width-a.left)/(a.right-a.left);
      return a.xmin+Math.min(1,Math.max(0,t))*(a.xmax-a.xmin);
    };
    wrap.onpointermove=e=>{
      const b=wrap.getBoundingClientRect(),a=frame.panel;
      if(!a||!b.width||!b.height)return;
      const px=(e.clientX-b.left)*600/b.width;
      if(px<a.left||px>a.right){mark(Number(pick.value));return}
      const y=(e.clientY-b.top)*270/b.height;
      active=i;const x=locate(e);
      mark(x,y>=a.top&&y<=a.bottom?a.yAt?.((y-a.top)/(a.bottom-a.top)):undefined);
    };
    wrap.onpointerleave=()=>mark(Number(pick.value));
    wrap.onclick=e=>{
      const b=wrap.getBoundingClientRect(),px=(e.clientX-b.left)*600/b.width;
      if(!frame.panel||px<frame.panel.left||px>frame.panel.right)return;
      active=i;pick.selectedIndex=nearest(locations,locate(e));show();
    };
    wrap.onwheel=e=>{
      if(!e.ctrlKey)return;
      e.preventDefault();zoom(i,e.deltaY<0?.8:1.25,locate(e));
    };
  });
  selectors.forEach((el,i)=>{el.value=String(i)});
  if(withSeismic&&registration){
    layout.value="stack";first.value="1";second.value=String(seismicIndex);
    for(let i=0;i<ranges.length;i++)ranges[i]=[registration.reg.lo,registration.reg.hi];
  }
  function paint(){
    const four=layout.value==="four",custom=layout.value==="custom";
    const pair=four?[0,1,2,3]:selectors.slice(0,custom?4:2).map(el=>+el.value);
    if(focused!==-1)active=focused;
    else if(four?active>=4:!pair.includes(active))active=four?0:pair[0];
    selectors.forEach((el,i)=>el.hidden=four||(!custom&&i>1));
    const comparable=pair.every(i=>frames[i].series&&frames[i].series.unit===frames[pair[0]].series?.unit&&
      (frames[i].opts.channel||key)===(frames[pair[0]].opts.channel||key));
    syncLimit.disabled=four?!compatibleLimit:!comparable;
    if(syncLimit.disabled)syncLimit.checked=false;
    const sharedLimit=syncLimit.checked?pair.reduce((peak,i)=>{
      for(const [,v] of frames[i].series?.rows||[])peak=Math.max(peak,Math.abs(v));
      return peak;
    },pair.includes(1)?shared:1e-12):0;
    syncLimit.parentElement.title=syncLimit.disabled?"仅同通道、同单位的曲线支持统一色限":"";
    readout.textContent="";
    section?.cancel();
    matrix.dataset.focus=String(focused!==-1);
    matrix.dataset.layout=focused!==-1?"stack":custom?"four":layout.value;
    frames.forEach((frame,i)=>{
      const {box,img,type,opts}=frame;
      box.hidden=focused!==-1?focused!==i:four?i>=4:!pair.includes(i);
      box.style.order=four?i:pair.indexOf(i);
      if(box.hidden)return;
      if(type==="volume"){scenePanel(frame);return}
      if(!img||type==="seismic"||type==="property")return;
      img.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(vector(type,{channel:key,...opts,
        isolated:true,model:!!opts.modelOnly,width:600,rowHeight:260,trim:true,distanceRange:ranges[i],
        sharedLimit,onPanel:panel=>frame.panel=panel}));
    });
    const right=frames.find(f=>!f.box.hidden&&f.img?.tagName==="IMG"&&f.panel)?.panel.right??530;
    for(const i of pair)if(frames[i].type==="property"&&!frames[i].box.hidden)stationPropertyPanel(frames[i],image,ranges[i],right);
    if(section&&!frames[seismicIndex].box.hidden)section.draw(frames[seismicIndex],ranges[seismicIndex],right);
    for(const el of selectors)el.dataset.last=el.value;
    mark(Number(pick.value));
  }
  toolbar.onchange=e=>{
    if(e.target===syncRange&&syncRange.checked){
      const reference=active===volumeIndex?frames.findIndex(f=>!f.box.hidden&&f.panel):active;
      for(let j=0;j<ranges.length;j++)ranges[j]=ranges[Math.max(0,reference)].slice();
    }
    if(e.target.matches("select")){
      focused=-1;
      const used=new Set();
      const changed=selectors.includes(e.target)?e.target:null;
      for(const el of [changed,...selectors.filter(s=>s!==changed)]){
        if(!el)continue;
        if(used.has(el.value)){
          const previous=changed?.dataset.last;
          el.value=previous&&!selectors.some(s=>s.value===previous)?previous:
            String(layers.findIndex((_,i)=>!selectors.some(s=>+s.value===i)));
        }
        used.add(el.value);
      }
      active=+(changed??first).value;
    }
    paint();
  };
  toolbar.append(mkButton("全范围",()=>{ranges.forEach((_,i)=>ranges[i]=extent.slice());focused=-1;paint()}));
  $("dialog").addEventListener("cancel",exitFocus);
  function exitFocus(e){if(focused!==-1){e.preventDefault();focused=-1;paint()}}
  function closeComparison(){
    // A queued close event can arrive after the shared dialog has reopened.
    if($("dialog").open&&matrix.isConnected)return;
    $("dialog").removeEventListener("close",closeComparison);
    $("dialog").removeEventListener("cancel",exitFocus);
    section?.cancel();
    resizeScene?.disconnect();scene?.dispose();scene=null;
  }
  $("dialog").addEventListener("close",closeComparison);
  paint();
  function show(){
    const x=Number(pick.value);
    mark(x);track(x);
    $("stationValues").textContent=layers.slice(0,maps.length).map(([title],i)=>title+" "+(maps[i].has(x)?fmt(maps[i].get(x),6)+" "+(i===1?main.unit:units[i===4?other:key]):"—")).join("　");
    $("stationText").value=p.stationNotes?.find(m=>m.key===key&&m.x===x&&m.type===$("markType").value)?.text||"";
  }
  pick.onchange=$("markType").onchange=show;
  if(cursorX!=null)pick.selectedIndex=nearest(locations,cursorX);
  show();
  for(const mark of p.stationNotes||[])if(mark.key===key){
    const row=document.createElement("div");row.className="row";
    const button=mkButton(mark.x+" m · "+({bookmark:"书签",interpret:"解释",exclude:"建议排除"})[mark.type]+" "+mark.text,()=>{
      pick.value=String(mark.x);$("markType").value=mark.type;show();
    });
    button.disabled=!maps[0].has(mark.x)&&!maps[1].has(mark.x);
    row.append(button,mkButton("移除",()=>{
      change(q=>{q.stationNotes=q.stationNotes.filter(m=>m.key!==key||m.x!==mark.x||m.type!==mark.type)},"已移除标记");
      $("dialog").close();
    }));$("stationMarks").append(row);
  }
}
function renderSheet(){
  const drawer=$("drawer");
  drawer.replaceChildren();
  const bar=document.createElement("div");bar.className="row sheetbar";drawer.append(bar);
  const body=document.createElement("div");body.className="sheetBody";drawer.append(body);
  bar.innerHTML="<strong>"+({data:"测点与观测",stats:"统计指标",log:"计算日志"})[sheet]+"</strong><span class='grow'></span>";
  if(sheet==="data"){
    const search=document.createElement("input");search.placeholder="筛选距离";search.value=filter;
    let page=0,ordered=[];
    const pageInfo=document.createElement("span");
    const size=250;
    const back=mkButton("上一页",()=>{page--;renderRows();});
    const forward=mkButton("下一页",()=>{page++;renderRows();});
    const renderRows=()=>{
      const positions=new Set(p.terrain.map(r=>r[0]));
      for(const item of Object.values(processed))for(const [x] of item.rows)positions.add(x);
      const rows=Array.from(positions).sort((a,b)=>a-b).map(x=>[x,terrainAt(x),profile.indices.get(x)]).filter(r=>String(r[0]).includes(filter));
      if(sortOrder<0)rows.reverse();
      ordered=rows;
      const pages=Math.max(1,Math.ceil(rows.length/size));
      page=Math.max(0,Math.min(pages-1,page));
      back.disabled=!page;forward.disabled=page>=pages-1;
      pageInfo.textContent=(page+1)+" / "+pages;
      const sourceMaps=["grav","mag"].map(k=>new Map(processed[k]?.rows||[]));
      body.innerHTML='<table><thead><tr><th>距离 m</th><th>高程 m</th><th>Δg / mGal</th><th>ΔT / nT</th><th>重力目标 / '+(processed.grav?.unit||"mGal")+'</th><th>磁力目标 / '+(processed.mag?.unit||"nT")+'</th></tr></thead><tbody>'+
        rows.slice(page*size,(page+1)*size).map(([x,z,i])=>'<tr data-index="'+i+'"><td>'+fmt(x,6)+'</td><td>'+fmt(z,6)+'</td><td>'+fmt(profile.grav[i],6)+'</td><td>'+fmt(profile.mag[i],5)+'</td>'+
          sourceMaps.map((m,j)=>m.has(x)?'<td><input data-x="'+x+'" data-k="'+(j?"mag":"grav")+'" value="'+m.get(x)+'"></td>':"<td>—</td>").join("")+"</tr>").join("")+"</tbody></table>";
      if(typeof gwTranslateDom==="function"&&typeof gwLoadSettings==="function"&&gwLoadSettings().lang==="en-US")gwTranslateDom("en-US",body);
    };
    search.oninput=()=>{filter=search.value;page=0;renderRows();};
    for(const k of layerKeys())bar.append(mkButton((k==="grav"?"重力":"磁力")+"对照",()=>compareStations(k)));
    bar.append(search,mkButton("距离排序",()=>{sortOrder*=-1;page=0;renderRows();}),back,pageInfo,forward);
    const edit=(el,lines)=>{
      const k=el.dataset.k,x=+el.dataset.x;
      const allowed=new Set(processed[k].rows.map(r=>r[0]));
      const editable=ordered.filter(r=>allowed.has(r[0]));
      const start=editable.findIndex(r=>r[0]===x);
      const changes=lines.map((line,i)=>{
        const row=editable[start+i];
        check(row,"粘贴内容超出测线范围");return [row[0],numeric(line)];
      });
      const scroll=body.scrollTop;
      change(q=>q.pipeline.push({op:"adjust",value:0,key:k,changes,enabled:true}),"已添加观测修正步骤");
      $("drawer").querySelector(".sheetBody").scrollTop=scroll;
    };
    body.onchange=e=>{try{edit(e.target,[e.target.value]);}catch(err){toast(err.message);renderRows();}};
    body.onpaste=e=>{
      if(!e.target.dataset.k)return;
      e.preventDefault();
      try{edit(e.target,e.clipboardData.getData("text").trim().split(/\r?\n/));}catch(err){toast(err.message);}
    };
    body.onmouseover=e=>{
      const row=e.target.closest("tr[data-index]");
      if(row)track(profile.x[+row.dataset.index]);
    };
    renderRows();
  }else if(sheet==="log"){
    body.innerText=eventsLog.join("\n");
  }else{
    body.innerText=["测线距离 "+extent.join(" 至 ")+" m",...keys().map(k=>{
      const d=profile.delta[k];
      return seriesNames[k]+" "+limits(profile[k]).map(x=>fmt(x,6)).join(" 至 ")+" "+units[k]+
        (d?"，RMSE "+d.rmse.toPrecision(4)+"，平均残差 "+fmt(d.rows.reduce((s,r)=>s+r[1],0)/d.rows.length,7):"");
    })].join("\n");
  }
  bar.append(mkButton("",()=>drawer.hidden=true,"close"));
}
function guideModel(){
  fieldsDialog("添加参数化单元",[
    ["形态","lens",[["lens","透镜体"],["wedge","倾斜破碎带"],["bed","层状体"]]],
    ["中心距离 (m)",fmt((domain[0]+domain[1])/2)],["地表下埋深 (m)",35],
    ["宽度 (m)",35],["厚度 (m)",12],["向右下倾角 (°)",30]
  ],([kind,x,h,w,t,angle])=>{
    check(w>0&&t>0&&h>0,"尺寸与埋深须大于零");
    const z=terrainAt(x)-h,a=angle*Math.PI/180;
    const coords=kind==="lens"?range(33,0,2*Math.PI).slice(0,-1).map(u=>[Math.cos(u)*w/2,Math.sin(u)*t/2]):
      [[-w/2,-t/2],[w/2,-t/2],[w/2,t/2],[-w/2,t/2]];
    const points=coords.map(([u,v])=>[x+u*Math.cos(a)+v*Math.sin(a),z-u*Math.sin(a)+v*Math.cos(a)]);
    change(q=>q.bodies.push({name:({lens:"透镜体",wedge:"破碎带",bed:"层状体"})[kind],points,rho:kind==="wedge"?-300:300,M:.02,chi:.02,active:true}),"已创建单元");
    selectBody(p.bodies.length-1);
  });
}
async function importSpatial(file){
  const owner=p;
  const commitSpatial=(apply,label)=>{
    check(p===owner,"工区已切换，请重新导入");
    if(!owner)blankWorkspace();
    change(apply,label);
  };
  const f=file?.name?file:await send("open",{ext:"xyz"});
  if(!f)return;
  let rows=[];
  if(/\.shp$/i.test(f.name)){
    const source=await libs.openShp(f.bytes);
    const features=[];
    function append(coords){
      if(typeof coords?.[0]==="number")features.push([coords.slice(0,2)]);
      else if(typeof coords?.[0]?.[0]==="number")features.push(coords.map(point=>point.slice(0,2)));
      else for(const group of coords||[])append(group);
    }
    for(;;){
      const {value,done}=await source.read();
      if(done)break;
      if(value)append(value.coordinates);
    }
    const rows=features.flat().map(([x,y])=>[x,y,0]);
    check(rows.length>0&&rows.length<=200000,"SHP 需要 1 至 200000 个平面顶点");
    commitSpatial(q=>q.mapData={name:f.name,features,rows},"已导入 SHP 平面几何");
    switchView("map");
    return;
  }else if(f.bytes){
    const file=await libs.tiff.fromArrayBuffer(f.bytes);
    const im=await file.getImage();
    const box=im.getBoundingBox(),nx=im.getWidth(),ny=im.getHeight();
    const step=Math.max(1,Math.ceil(Math.sqrt(nx*ny/80000)));
    const width=Math.ceil(nx/step),height=Math.ceil(ny/step);
    const [data]=await im.readRasters({samples:[0],width,height});
    for(let i=0;i<data.length;i++)if(Number.isFinite(data[i])&&data[i]!==im.getGDALNoData())
      rows.push([box[0]+(i%width+.5)*(box[2]-box[0])/width,box[3]-(Math.floor(i/width)+.5)*(box[3]-box[1])/height,data[i]]);
  }else if(/\.dxf$/i.test(f.name)){
    const parsed=new libs.DxfParser().parseSync(f.text);
    const annotations=parsed.entities.filter(e=>e.vertices?.length).map(e=>({name:e.layer||"层位",points:e.vertices.map(v=>[v.x,v.y])}));
    check(annotations.length,"未找到二维线段");
    return commitSpatial(q=>q.annotations=annotations,"已导入 DXF 约束线");
  }else{
    const header=/^\s*DSAA\s+(\d+)\s+(\d+)\s+/i.exec(f.text);
    if(header&&Number(header[1])*Number(header[2])>1000000){
      const nx=Number(header[1]),ny=Number(header[2]);
      check(nx>=4&&ny>=4&&nx<=4096&&ny<=4096,"大网格每轴 4–4096 个节点");
      planeBudget(nx,ny,false,await send("memoryBudget",{}));
      const token=/\S+/g;token.lastIndex=header[0].length;
      const next=()=>Number(token.exec(f.text)?.[0]);
      const x0=next(),x1=next(),y0=next(),y1=next();
      check([x0,x1,y0,y1].every(Number.isFinite)&&x1>x0&&y1>y0,"DSAA 网格坐标范围无效");
      next();next();
      const values=new Array(nx*ny);
      for(let i=0;i<values.length;i++){
        const z=next();
        check(Number.isFinite(z)&&z<1e37,"DSAA 长度不足或含空白节点，请先填补缺失值");
        values[i]=z;
      }
      check(!token.exec(f.text),"DSAA 数据超过网格尺寸");
      fieldsDialog("导入规则网格 "+nx+" × "+ny,[["数据通道","grav",[["grav","重力 / mGal"],["mag","磁力 / nT"],["other","其他标量"]]]],([key])=>{
        commitSpatial(q=>{q.plane={nx,ny,x0,y0,dx:(x1-x0)/(nx-1),dy:(y1-y0)/(ny-1),values,key,unit:units[key]||"原单位",name:f.name,crs:q.crs||"本地直角坐标",steps:["DSAA 直接载入"]};},"已导入完整网格");
        restorePlaneView();switchView("map");redrawAux();
      });
      return;
    }
    const lines=f.text.trim().split(/\r?\n/);
    if(lines[0].trim()==="DSAA"){
      const [nx,ny,x1,x2,y1,y2,,,...vals]=lines.slice(1).join(" ").trim().split(/\s+/).map(Number);
      check(nx>1&&ny>1&&nx*ny===vals.length,"GRD 网格尺寸错误");
      vals.forEach((z,i)=>{if(z<1e37)rows.push([x1+(i%nx)*(x2-x1)/(nx-1),y1+Math.floor(i/nx)*(y2-y1)/(ny-1),z]);});
    }else if(/^ncols/i.test(lines[0])){
      const head=Object.fromEntries(lines.slice(0,6).map(s=>s.trim().toLowerCase().split(/\s+/)));
      const nx=+head.ncols,ny=+head.nrows,d=+head.cellsize;
      const x0=+(head.xllcenter??(+head.xllcorner+d/2)), y0=+(head.yllcenter??(+head.yllcorner+d/2));
      const vals=lines.slice(6).join(" ").trim().split(/\s+/).map(Number);
      check(nx*ny===vals.length,"ASC 网格尺寸错误");
      vals.forEach((z,i)=>{if(z!==+head.nodata_value)rows.push([x0+(i%nx)*d,y0+(ny-1-Math.floor(i/nx))*d,z]);});
    }else{
      rows=lines.map(s=>s.trim().split(/[,\s]+/).slice(0,3).map(Number)).filter(r=>r.length===3&&r.every(Number.isFinite));
    }
  }
  check(rows.length&&rows.length<=1000000&&rows.every(row=>row.every(Number.isFinite)),"需要 1 至 1000000 个有效 XYZ 点");
  commitSpatial(q=>q.mapData={name:f.name,rows},"已导入平面测网");
  switchView("map");
}
function projection(){
  check(p.mapData,"请先导入平面测网");
  const datum=p.mapData.verticalDatum||p.verticalDatum||"";
  fieldsDialog("测网投影与高程基准",[
    ["源 EPSG / PROJ",p.mapData.crs||"EPSG:4326","text"],["目标 EPSG / PROJ","EPSG:32648","text"],
    ["第三列类型",p.mapData.survey?"survey":"value",p.mapData.survey?[["survey","测站高程（独立 Z）"]]:[["value","物理量，不改值"],["height","高程 m"]]],
    ["源高程基准",datum,"text"],["目标高程基准",datum,"text"],["目标减源 / m",0]
  ],([source,target,kind,from,to,offset])=>{
    const convert=GWReference.transform(source,target);
    const shift=z=>GWReference.height(z,from.trim(),to.trim(),offset);
    if(kind==="value")check(offset===0&&from===to,"物理量不能进行高程改正");
    if(kind==="survey")GWReference.metric(target);
    change(q=>{
      const old=q.mapData;
      q.mapData={...old,rows:old.rows.map(([x,y,z])=>[...convert([x,y]),kind==="height"?shift(z):z]),
        crs:GWReference.name(target),transform:{source,target,kind,from,to,offset}};
      if(kind!=="value")q.mapData.verticalDatum=to.trim();
      if(old.survey)q.survey3d=q.survey3d.map((r,i)=>{
        const z=shift(r.z);
        if(!Number.isFinite(r.grav))q.mapData.rows[i][2]=z;
        return {...r,x:q.mapData.rows[i][1],y:q.mapData.rows[i][0],z};
      });
      if(old.features)q.mapData.features=old.features.map(shape=>shape.map(convert));
    },"已转换平面测网");
  },"转换");
  $("dialogBody").append("经纬度按经、纬输入，投影坐标按东、北输入。仅对选定测网生效。垂向只应用用户给定的常量偏移，不进行大地水准面格网改正。");
}
const auxViews={};
let renderVolume=null;
function syncViews(x){
  if(!p||!profile)return;
  const i=x==null?null:nearest(p.terrain.map(r=>r[0]),x);
  if(renderVolume&&auxViews.volume?.clientWidth)renderVolume.station(p.terrainPlaceholder?null:x,x==null?0:terrainAt(x));
  if(!$("drawer").hidden&&sheet==="data"){
    const highlighted=$("drawer").querySelector("tr.highlight");
    const row=i==null?null:$("drawer").querySelector('tr[data-index="'+profile.indices.get(p.terrain[i][0])+'"]');
    if(row!==highlighted){
      highlighted?.classList.remove("highlight");
      if(row){
        row.classList.add("highlight");
        if(!document.activeElement.closest(".sheetBody")&&overlay.matches(":hover"))row.scrollIntoView({block:"nearest"});
      }
    }
  }
  for(const type of ["map","scatter"]){
    const node=auxViews[type];
    if(!node?.clientWidth||!node.links)continue;
    const marker=node.querySelector(".stationMarker");
    if(!marker)continue;
    marker.hidden=i===null||!node.links[i];
    if(!marker.hidden){
      marker.style.left=node.links[i][0]+"px";marker.style.top=node.links[i][1]+"px";
    }
  }
}
function renderAux(id,node){
  if(!p||node.clientWidth<10||node.clientHeight<10)return;
  if(id==="volume"){
    try{
      renderVolume??=libs.volumeView(node,selectBody,(z,nz)=>{
        const slice=$("slice");
        if(slice){slice.max=nz-1;slice.value=z;redrawAux();}
      },rows=>change(q=>{q.holes=rows;},"已更新测线直孔"),(source,bi,vi,delta)=>{
        check(source===p&&!p.polyOwner&&p.polyModel?.[bi],"工区已切换或当前为共享副本");
        const updated=p.polyModel.map((b,i)=>i===bi?editPolyVertex(b,vi,delta):b);
        validatePolyModel(updated);
        change(q=>{q.polyModel=updated;},"已移动三维顶点并同步共享测线");
      },recordVolumeMeasurement);
      renderVolume(p,propertyKeys()[0],selected);
      GWWorkspaceView.restoreCamera();
      renderVolume.station(p.terrainPlaceholder?null:cursorX,cursorX==null?0:terrainAt(cursorX));
    }catch(e){node.textContent="三维视图需要 WebGL 2。"+e.message;}
    return;
  }
  const canvas=node.querySelector("canvas");
  const w=node.clientWidth,h=node.clientHeight;
  const ctx=surface(canvas,w,h,devicePixelRatio);
  ctx.fillStyle=ctx.dark?"#14171c":"white";ctx.fillRect(0,0,w,h);
  if(id==="imaging"){drawImaging(node,ctx,w,h);return;}
  let points=[],title="",xlabel="",ylabel="";
  const paths=[];
  if(id==="map"&&planeView(node,canvas,ctx,w,h))return;
  const offset=id==="map"?node.querySelector(".planeControls").offsetHeight+12:0;
  const map=id==="map"?surveyLayer():null;
  if(id==="map"){
    title=map?.name||"测线位置（航迹或起点与方位角）";
    xlabel="X / 东";ylabel="Y / 北";
    node.links=null;
    if(!map&&!p.plane)caption(ctx,"处理 → 平面示例，可试用网格化与二维 FFT",18,48+offset,"#536679",12);
    for(const s of [p,...p.lines]){
      if(map&&!s.route&&(s.east==null||s.north==null))continue;
      const route=surveyRoute(s);
      const line=s.terrain.map(([d])=>routeAt(route,d));
      const shape=route.map(([,e,n])=>[e,n]);
      points.push(...shape);paths.push({line,s,shape});
    }
    if(map){
      const missing=p.lines.length+1-paths.length;
      if(missing)caption(ctx,missing+" 条测线未定位，请在工区属性填写起点东、北坐标",18,48+offset,"#8c4731",12);
      points=points.concat(map.rows);
    }
  }else if(id==="scatter"){
    title="重磁交会　地形测点";xlabel="Δg / mGal";ylabel="ΔT / nT";
    points=p.terrain.map(([x])=>{const i=profile.indices.get(x);return [profile.grav[i],profile.mag[i],x];});
  }else{
    const run=inversion?.source===p?inversion:p.records?.at(-1);
    title="反演监控　"+(run?run.field+"   RMSE "+run.history.at(-1).toPrecision(5)+"   第 "+(run.history.length-1)+" 轮　"+(run.done||run!==inversion?"已停止":run.paused?"已暂停":"计算中"):"请导入参考值后启动反演");
    if(run)points=run.history.map((v,i)=>[i,v]);
    xlabel="迭代轮数";ylabel="RMSE";
  }
  caption(ctx,title,18,(id==="map"?17:24)+offset,"#213655",14,"left",true);
  if(!points.length){canvas.onclick=null;return;}
  const [x0,x1]=limits(points.map(r=>r[0])),[y0,y1]=limits(points.map(r=>r[1]));
  const scale=Math.min((w-106)/(x1-x0||1),(h-145-offset)/(y1-y0||1));
  if(id==="map"&&(!(scale>0)||!Number.isFinite(scale)))return;
  const X=x=>id==="map"?(w+18)/2+(x-(x0+x1)/2)*scale:62+(w-106)*(x1===x0?.5:(x-x0)/(x1-x0));
  const Y=y=>id==="map"?(h+offset)/2+12-(y-(y0+y1)/2)*scale:h-58-(h-160)*(y1===y0?.5:(y-y0)/(y1-y0));
  // 按视口实际跨度取刻度，单条南北向或东西向测线也能保留等比例坐标。
  const xMarks=id==="map"?ticks((x0+x1)/2-(w-106)/(2*scale),(x0+x1)/2+(w-106)/(2*scale),Math.max(2,Math.floor((w-106)/92))):ticks(x0,x1===x0?x0+1:x1,6);
  for(const x of xMarks){
    line(ctx,X(x),58+offset,X(x),h-54,"#e3e8f0");caption(ctx,fmt(x,3),X(x),h-36,"#475d75",11,"center");
  }
  const yMarks=id==="map"?ticks((y0+y1)/2-(h-145-offset)/(2*scale),(y0+y1)/2+(h-145-offset)/(2*scale),6):ticks(y0,y1===y0?y0+1:y1,6);
  for(const y of yMarks){
    line(ctx,56,Y(y),w-30,Y(y),"#e3e8f0");caption(ctx,fmt(y,4),52,Y(y),"#475d75",11,"right");
  }
  caption(ctx,xlabel,w/2,h-13,"#475d75",12,"center");caption(ctx,ylabel,12,id==="map"?65+offset:47);
  const hits=[];
  if(id==="scatter"){
    node.links=points.map(([x,y])=>[X(x),Y(y)]);
    for(const [x,y,d] of points){
      ctx.fillStyle=y>0?"#bf563a":"#326eaf";ctx.beginPath();ctx.arc(X(x),Y(y),3,0,Math.PI*2);ctx.fill();
      hits.push([X(x),Y(y),()=>{switchView("profile");requestAnimationFrame(()=>track(d));},d]);
    }
  }else if(id==="map"){
    if(map&&!map.features){
      const [low,high]=limits(map.rows.map(r=>r[2]));
      const maxAbs=Math.max(Math.abs(low),Math.abs(high))||1;
      const size=Math.max(3,Math.min(18,.75*Math.sqrt(w*h/map.rows.length)));
      const stops=typeof getPaletteStops==="function"?getPaletteStops(p?.palette||"diverging-rdbu",!!ctx.dark,p?.cbMode||"none"):(ctx.dark?nightPalette:palette);
      const maxIdx=stops.length-1;
      for(const [x,y,z] of map.rows){
        const frac=p.mapData.survey?0.5+0.5*z/maxAbs:(z-low)/(high-low||1);
        const colorIndex=Math.max(0,Math.min(maxIdx,Math.round(frac*maxIdx)));
        ctx.fillStyle=stops[colorIndex];ctx.fillRect(X(x)-size/2,Y(y)-size/2,size,size);
      }
      caption(ctx,fmt(low)+" ~ "+fmt(high),w-18,24+offset,"#52647a",11,"right");
    }
    for(const shape of map?.features||[]){
      if(shape.length===1){
        ctx.beginPath();ctx.arc(X(shape[0][0]),Y(shape[0][1]),2.5,0,2*Math.PI);
        ctx.fillStyle="#8c4731";ctx.fill();continue;
      }
      path(ctx,shape,X,Y);ctx.strokeStyle="#8c4731";ctx.lineWidth=1.4;ctx.stroke();
    }
    for(const {line:pts,s,shape} of paths.reverse()){
      if(s===p)node.links=pts.map(([x,y])=>[X(x),Y(y)]);
      path(ctx,shape,X,Y);ctx.strokeStyle=s===p?"#305bdd":"#728699";ctx.lineWidth=2;ctx.stroke();
      caption(ctx,s.lineName,X(pts[0][0])+6,Y(pts[0][1])-8);
      for(const [i,[x,y]] of pts.entries()){
        ctx.fillStyle=ctx.strokeStyle;ctx.fillRect(X(x)-2,Y(y)-2,4,4);
        hits.push([X(x),Y(y),()=>{if(s!==p)activateLine(s.id);else switchView("profile");requestAnimationFrame(()=>track(s.terrain[i][0]));},s===p?s.terrain[i][0]:null]);
      }
    }
    drawQcOverlay(ctx,X,Y);
  }else{
    path(ctx,points,X,Y);ctx.strokeStyle="#305bdd";ctx.lineWidth=2;ctx.stroke();
  }
  const hit=e=>hits.reduce((a,r)=>{const d=Math.hypot(r[0]-e.offsetX,r[1]-e.offsetY);return d<a.d?{d,fn:r[2],x:r[3]}:a;},{d:16});
  canvas.onclick=e=>hit(e).fn?.();
  canvas.onpointermove=e=>{const x=hit(e).x;if(x!=null)track(x);};
  canvas.onpointerleave=()=>track(null);
}
function redrawAux(){
  for(const [id,el] of Object.entries(auxViews))renderAux(id,el);
}
function drawHandles(ctx,panel){
  const points=drag?.points||p.bodies[selected].points;
  const [x0,x1]=limits(points.map(a=>panel.X(a[0]))),[y0,y1]=limits(points.map(a=>panel.Y(a[1])));
  ctx.strokeStyle="#305bdd";ctx.lineWidth=1;ctx.setLineDash([4,3]);ctx.strokeRect(x0,y0,x1-x0,y1-y0);ctx.setLineDash([]);
  panel.handles=[[x0,y0],[x1,y0],[x1,y1],[x0,y1],[(x0+x1)/2,y0-15]];
  line(ctx,(x0+x1)/2,y0,(x0+x1)/2,y0-15,"#305bdd");
  for(const [x,y] of panel.handles){ctx.fillStyle="white";ctx.fillRect(x-4,y-4,8,8);ctx.strokeRect(x-4,y-4,8,8);}
}
function rockPattern(ctx,name,l,r,t,b){
  ctx.save();ctx.clip();ctx.fillStyle="#ffffff75";ctx.strokeStyle="#ffffff75";
  for(let y=t;y<b;y+=10)for(let x=l;x<r;x+=14){
    if(name==="sand")ctx.fillRect(x,y,2,2);
    if(name==="lime"){line(ctx,x,y,x+14,y,"#ffffff75",.7);const offset=(Math.floor(y/10)%2)*7;line(ctx,x+offset,y,x+offset,y+10,"#ffffff75",.7);}
    if(name==="granite"){line(ctx,x-3,y,x+3,y,"#ffffff85");line(ctx,x,y-3,x,y+3,"#ffffff85");}
    if(name==="fault"){line(ctx,x-4,y+3,x,y-3,"#ffffff85");line(ctx,x,y-3,x+4,y+2,"#ffffff85");line(ctx,x+4,y+2,x-4,y+3,"#ffffff85");}
  }
  ctx.restore();
}
let rasterEngine;
function createRasterEngine(){
  const canvas=document.createElement("canvas");
  const gl=canvas.getContext("webgl2",{antialias:false,preserveDrawingBuffer:true});
  if(!gl)return null;
  const prog=gl.createProgram();
  const fragment=`precision highp float;
    uniform highp sampler2D tex;
    uniform float scale,lines;
    uniform int stopCount;
    uniform vec3 colors[16],contourColor;
    uniform vec4 region;
    uniform vec2 resolution;
    out vec4 result;
    void main(){
      ivec2 hi=textureSize(tex,0)-1;
      vec2 p=mix(region.xy,region.zw,gl_FragCoord.xy/resolution);
      if(any(lessThan(p,vec2(-.5)))||any(greaterThan(p,vec2(hi)+.5))){result=vec4(0.);return;}
      p=clamp(p,vec2(0.),vec2(hi));
      ivec2 a=ivec2(p),b=min(a+1,hi);
      vec2 t=fract(p);
      float v=mix(mix(texelFetch(tex,a,0).r,texelFetch(tex,ivec2(b.x,a.y),0).r,t.x),
                  mix(texelFetch(tex,ivec2(a.x,b.y),0).r,texelFetch(tex,b,0).r,t.x),t.y)/scale;
      float span=float(max(1,stopCount-1));
      float pos=clamp((v*.5+.5)*span,0.,span);
      int i=min(max(0,stopCount-2),int(pos));
      vec3 color=mix(colors[i],colors[i+1],pos-float(i));
      float level=v*5.;
      float width=fwidth(level);
      float dist=abs(level-clamp(round(level),-4.,4.));
      if(lines>0.&&width>1e-7)color=mix(color,contourColor,.56*(1.-smoothstep(.1,1.,dist/width)));
      result=vec4(color,1.);
    }`;
  for(const [type,source] of [[gl.VERTEX_SHADER,"void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}"],[gl.FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(type);
    gl.shaderSource(shader,"#version 300 es\n"+source);gl.compileShader(shader);
    gl.attachShader(prog,shader);gl.deleteShader(shader);
  }
  gl.linkProgram(prog);
  if(!gl.getProgramParameter(prog,gl.LINK_STATUS))return null;
  gl.useProgram(prog);
  canvas.addEventListener("webglcontextlost",()=>{rasterEngine=undefined;});
  return {gl,canvas,prog,textures:{}};
}
function gpuRaster(key,limit,dark,region,width,height,lines){
  if(rasterEngine===undefined)rasterEngine=createRasterEngine();
  if(!rasterEngine)return null;
  const {gl,canvas,prog,textures}=rasterEngine;
  if(gl.isContextLost()||width<1||height<1)return null;
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  if(gl.drawingBufferWidth!==width||gl.drawingBufferHeight!==height)return null;
  gl.viewport(0,0,width,height);
  const slot=textures[key]??={texture:gl.createTexture()};
  gl.bindTexture(gl.TEXTURE_2D,slot.texture);
  if(slot.source!==grid[key]){
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,grid.xs.length,grid.zs.length,0,gl.RED,gl.FLOAT,new Float32Array(grid[key]));
    if(gl.getError()!==gl.NO_ERROR)return null;
    slot.source=grid[key];
  }
  const location=name=>gl.getUniformLocation(prog,name);
  gl.uniform3fv(location("contourColor"),dark?[.88,.92,.96]:[.18,.23,.28]);
  gl.uniform1f(location("scale"),limit);
  gl.uniform1f(location("lines"),Number(lines));
  gl.uniform2f(location("resolution"),width,height);
  gl.uniform4fv(location("region"),region);
  const stops=(typeof getPaletteStops==="function"?getPaletteStops(p?.palette||"diverging-rdbu",!!dark,p?.cbMode||"none"):(dark?nightPalette:palette)).slice(0,16);
  const packed=new Float32Array(48);
  stops.forEach((hex,idx)=>{
    const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);
    packed[idx*3]=r;packed[idx*3+1]=g;packed[idx*3+2]=b;
  });
  gl.uniform1i(location("stopCount"),stops.length);
  gl.uniform3fv(location("colors[0]"),packed);
  gl.drawArrays(gl.TRIANGLES,0,3);
  if(gl.getError()!==gl.NO_ERROR)return null;
  return canvas;
}
function contours(ctx,g,key,limit,X,Y,vector=false){
  const nx=g.xs.length,ny=g.zs.length,a=g[key];
  const stride=vector?1:Math.max(1,Math.ceil(Math.sqrt(nx*ny/90000)));
  const step=limit/5;
  if(!(step>0))return;
  let segments=0;
  ctx.beginPath();
  for(let j=0;j<ny-stride;j+=stride)for(let i=0;i<nx-stride;i+=stride){
    const index=j*nx+i,next=index+nx*stride;
    const low=Math.min(a[index],a[index+stride],a[next],a[next+stride]);
    const high=Math.max(a[index],a[index+stride],a[next],a[next+stride]);
    const first=Math.max(-4,Math.floor(low/step)+1),last=Math.min(4,Math.floor(high/step));
    if(first>last)continue;
    const corners=[[i,j],[i+stride,j],[i+stride,j+stride],[i,j+stride]];
    const v=[a[index],a[index+stride],a[next+stride],a[next]];
    for(let k=first;k<=last;k++){
      const level=k*step,hits=[];
      for(let n=0;n<4;n++){
        const m=(n+1)%4;
        if((v[n]<level)===(v[m]<level))continue;
        const f=(level-v[n])/(v[m]-v[n]);
        const x=X(g.xs[corners[n][0]]*(1-f)+g.xs[corners[m][0]]*f);
        const y=Y(g.zs[corners[n][1]]*(1-f)+g.zs[corners[m][1]]*f);
        hits.push([x,y]);
      }
      if(hits.length===4&&(v[0]-level)*(v[2]-level)<(v[1]-level)*(v[3]-level))hits.unshift(hits.pop());
      for(let m=0;m+1<hits.length;m+=2){
        const [x,y]=hits[m],[u,w]=hits[m+1];
        if(x===u&&y===w)continue;
        if(vector)check(++segments<=250000,"等值线段过多，请减小网格或关闭等值线后导出");
        ctx.moveTo(x,y);ctx.lineTo(u,w);
      }
    }
  }
  ctx.lineWidth=.65;ctx.strokeStyle=ctx.dark?"#d7e2f0":"#192b43";ctx.stroke();
}


function placeSashes(){
  const existing=[...plot.querySelectorAll(".hSash")];
  for(let i=0;i<panels.length-1;i++){
    const node=existing[i]||document.createElement("div");
    node.className="hSash";
    node.style.top=panels[i].bottom+3+"px";
    if(!existing[i])plot.append(node);
    node.onpointerdown=e=>{
      const start=e.clientY,one=panels[i].key,two=panels[i+1].key;
      const a=panelWeights[one],b=panelWeights[two];
      node.setPointerCapture(e.pointerId);
      node.onpointermove=ev=>{
        const diff=(ev.clientY-start)*panels.length/plot.clientHeight;
        panelWeights[one]=Math.min(a+b-.7,Math.max(.7,a+diff));panelWeights[two]=a+b-panelWeights[one];draw();
      };
      node.onpointerup=()=>node.onpointermove=null;
    };
    node.ondblclick=()=>{panelWeights={grav:1,mag:1,model:1};draw();};
  }
  existing.slice(panels.length-1).forEach(el=>el.remove());
}
function pointerProbe(loc){
  const tip=$("probe");
  if(!p||!profile||!loc||drag||!(loc.panel.key==="model"||view==="grid")){tip.hidden=true;return;}
  const i=nearest(profile.x,loc.x);
  const lines=["x "+fmt(loc.x,2)+" m　地表 "+fmt(terrainAt(loc.x),2)+" m",
    "地形线  "+keys().map(k=>symbols[k]+" "+fmt(profile[k][i],4)+" "+units[k]).join("　")];
  if(grid&&view==="grid"&&loc.z>=grid.zs[0]&&loc.z<=grid.zs.at(-1)){
    const ix=nearest(grid.xs,loc.x),iz=nearest(grid.zs,loc.z),j=iz*grid.xs.length+ix;
    lines.push("网格 x "+fmt(grid.xs[ix],2)+"　z "+fmt(grid.zs[iz],2)+" m",
      keys().map(k=>symbols[k]+" "+fmt(grid[k][j],4)+" "+units[k]).join("　"));
  }else lines.push("高程 "+fmt(loc.z,2)+" m　埋深 "+fmt(terrainAt(loc.x)-loc.z,2)+" m");
  p.bodies.forEach((b,j)=>{if(inside([loc.x,loc.z],b.points))lines.push((j+1)+" "+b.name+"  Δρ "+b.rho+"  "+(p.kind==="M"?"ΔM ":"Δχ ")+b[p.kind]);});
  tip.innerText=lines.join("\n");tip.hidden=false;
  tip.style.left=Math.max(3,loc.u+tip.offsetWidth+18>plot.clientWidth?loc.u-tip.offsetWidth-14:loc.u+14)+"px";
  const h=tip.offsetHeight;
  const areas=[loc.panel,...panels.filter(a=>a!==loc.panel)];
  let y;
  for(const a of areas){
    const lo=a.top+6,hi=a.bottom-h-4;
    if(hi<lo)continue;
    y=[loc.v+14,loc.v-h-14,lo,hi].find(t=>t>=lo&&t<=hi&&(t>loc.v+6||t+h<loc.v-6));
    if(y!==undefined)break;
  }
  tip.style.top=(y??Math.max(4,Math.min(loc.v+14,plot.clientHeight-h-3)))+"px";
}
const standardDown=overlay.onpointerdown,standardMove=overlay.onpointermove;
function preview(points){
  const old=p.bodies[selected].points;
  const models=p.bodies.map((body,index)=>{
    if(index===selected)return {...body,points};
    if(!p.shared||drag.vertex==null||body.lockGeom)return body;
    const [x,z]=old[drag.vertex];
    return {...body,points:body.points.map(v=>Math.hypot(v[0]-x,v[1]-z)<1e-6?points[drag.vertex]:v)};
  });
  return models;
}
function updatePreview(){
  if(!drag?.points)return;
  const t=performance.now();
  const models=preview(drag.points);
  const result=solveModel({...p,bodies:models},profile.x,profile.z,false,true);
  for(const k of ["grav","mag"]){
    profile[k]=result[k];
    if(processed[k]?.compatible){
      const rows=processed[k].rows.map(([x,v])=>[x,v-result[k][profile.indices.get(x)]]);
      profile.delta[k]={rows,rmse:Math.sqrt(rows.reduce((s,r)=>s+r[1]*r[1],0)/rows.length)};
    }
  }
  const hit=checkOverlap({...p,bodies:models,topology:"warn"});
  $("state").textContent=(hit.length?"检测到重叠　":"")+"实时正演 "+fmt(performance.now()-t,1)+" ms";
  $("state").classList.toggle("warning",!!hit.length);
  draw();
}
let pendingFrame=0;
overlay.onpointerdown=e=>{
  const loc=locate(e);
  if(!loc)return;
  if(e.button===1||spacePan||tool==="pan"){
    e.preventDefault();drag={panel:loc.panel,origin:domain.slice(),start:loc.x,pan:true,initial:loc.z};
    overlay.setPointerCapture(e.pointerId);return;
  }
  if(e.button!==0)return;
  if(tool==="box"){
    drag={box:loc,panel:loc.panel};overlay.setPointerCapture(e.pointerId);return;
  }
  if(tool==="select"&&loc.panel.key==="model"){
    const hit=loc.panel.handles?.findIndex(([x,y])=>Math.hypot(x-loc.u,y-loc.v)<8)??-1;
    if(hit<0){
      const i=p.bodies.findIndex(b=>inside([loc.x,loc.z],b.points));
      if(i<0)return;
      selectBody(i);
    }
    const b=p.bodies[selected];if(!b||b.lockGeom)return toast("该单元的几何已锁定");
    const [x0,x1]=limits(b.points.map(a=>a[0])),[y0,y1]=limits(b.points.map(a=>a[1]));
    drag={panel:loc.panel,points:clone(b.points),start:loc,handle:hit,cx:(x0+x1)/2,cz:(y0+y1)/2};
    overlay.setPointerCapture(e.pointerId);return;
  }
  if(tool==="edit"&&p.bodies[selected]?.lockGeom)return toast("请先解除几何锁定");
  standardDown(e);
};
overlay.onpointermove=e=>{
  const loc=locate(e,drag?.panel);
  pointerProbe(loc);
  if(!drag||!loc){standardMove(e);return;}
  if(drag.pan){
    const width=drag.origin[1]-drag.origin[0];
    const left=Math.max(extent[0],Math.min(extent[1]-width,drag.origin[0]+drag.start-loc.x));
    domain=[left,left+width];
    const key=drag.panel.key,delta=drag.initial-loc.z;
    if(Math.abs(delta)>.00001)zScale[key]=[drag.panel.zlo+delta,drag.panel.zhi+delta];
    draw();return;
  }
  if(drag.box){
    track(null);
    const ctx=overlay.getContext("2d");ctx.fillStyle="#305bdd28";ctx.strokeStyle="#305bdd";
    const box=[drag.box.u,drag.box.v,loc.u-drag.box.u,loc.v-drag.box.v];
    ctx.fillRect(...box);ctx.strokeRect(...box);return;
  }
  const pts=p.bodies[selected].points;
  if(drag.handle!=null){
    const {start,cx,cz,handle}=drag;
    const angle=Math.atan2(loc.z-cz,loc.x-cx)-Math.atan2(start.z-cz,start.x-cx);
    const sx=Math.max(.05,(loc.x-cx)/(start.x-cx||1)),sy=Math.max(.05,(loc.z-cz)/(start.z-cz||1));
    drag.points=pts.map(([x,z])=>{
      if(handle<0)return [x+loc.x-start.x,z+loc.z-start.z];
      if(handle===4)return [cx+(x-cx)*Math.cos(angle)-(z-cz)*Math.sin(angle),cz+(x-cx)*Math.sin(angle)+(z-cz)*Math.cos(angle)];
      return [cx+(x-cx)*sx,cz+(z-cz)*(e.shiftKey?sx:sy)];
    });
  }else{
    let {x,z}=loc;
    if(e.altKey){
      x=Math.round(x);z=Math.round(z);
      for(const [i,b] of p.bodies.entries())if(i!==selected)for(const v of b.points)
        if(Math.hypot(v[0]-x,v[1]-z)<3)[x,z]=v;
      if(Math.abs(z-terrainAt(x))<2)z=terrainAt(x)-.01;
    }
    if(e.shiftKey){
      const [a,b]=pts[drag.vertex];
      if(Math.abs(x-a)>Math.abs(z-b))z=b;else x=a;
    }
    drag.points[drag.vertex]=[x,z];
    const prev=pts[(drag.vertex+pts.length-1)%pts.length];
    $("readout").textContent="x "+fmt(x)+" m　高程 "+fmt(z)+" m　埋深 "+fmt(terrainAt(x)-z)+" m　邻边倾角 "+fmt(Math.atan2(Math.abs(prev[1]-z),Math.abs(prev[0]-x))*180/Math.PI,1)+"°";
  }
  if(!pendingFrame)pendingFrame=requestAnimationFrame(()=>{pendingFrame=0;updatePreview();});
};
overlay.onpointerup=e=>{
  if(!drag)return;
  const loc=locate(e,drag.panel);
  if(drag.box){
    if(Math.abs(loc.u-drag.box.u)>6)domain=[Math.max(extent[0],Math.min(loc.x,drag.box.x)),Math.min(extent[1],Math.max(loc.x,drag.box.x))];
    if(Math.abs(loc.v-drag.box.v)>6)zScale[loc.panel.key]=[Math.min(loc.z,drag.box.z),Math.max(loc.z,drag.box.z)];
    drag=null;setTool("read");return;
  }
  const bodies=drag.points&&preview(drag.points);drag=null;
  if(bodies)try{
    change(q=>q.bodies=clone(bodies),"几何已更新");
  }catch(err){recalc("已退回修改前的位置");toast(err.message);}
};
overlay.onpointercancel=()=>{drag=null;recalc("已取消拖动");};
overlay.onpointerleave=()=>{track(null);$("probe").hidden=true;};
overlay.onwheel=e=>{
  e.preventDefault();if(drag)return;
  const area=overlay.getBoundingClientRect(),x=e.clientX-area.left,y=e.clientY-area.top;
  const panel=panels.find(a=>y>=a.top&&y<=a.bottom);
  const factor=e.deltaY>0?1.2:1/1.2;
  if(panel&&x<panel.left&&(!lockRatio||panel.key!=="model"&&view!=="grid")){
    const middle=(panel.zhi+panel.zlo)/2,d=(panel.zhi-panel.zlo)*factor/2;
    if(d>1e-10&&d<1e8)zScale[panel.key]=[middle-d,middle+d];
    draw();
  }else zoom(factor,locate(e)?.x);
};


function configureColors(){
  const palOpts=typeof uiPaletteOptions==="function"?uiPaletteOptions():[["diverging-rdbu","红蓝发散（默认）"]];
  const cbOpts=typeof uiCvdOptions!=="undefined"?uiCvdOptions:[["none","正常视力"]];
  fieldsDialog("色标与图幅",[
    ["重力对称上限（0 自动）",customLimits.grav||0],["磁力对称上限（0 自动）",customLimits.mag||0],
    ["全剖面拉伸",gridStretch(),Object.entries(stretchLabels)],
    ["配色方案",p.palette||"diverging-rdbu",palOpts],
    ["色盲预览",p.cbMode||"none",cbOpts],
    ["图幅标题",p.name,"text"],["PNG 分辨率",String(p.dpi||300),[["300","300 dpi"],["600","600 dpi"]]]
  ],([g,m,stretch,paletteId,cbMode,name,dpi])=>{
    check(g>=0&&m>=0,"色标上限必须非负");
    // 图幅设置不改变正演输入，保留正在显示的原生网格与纹理。
    if(g===(customLimits.grav||0)&&m===(customLimits.mag||0)&&stretch===gridStretch()&&paletteId===(p.palette||"diverging-rdbu")&&cbMode===(p.cbMode||"none")&&name===p.name&&Number(dpi)===(p.dpi||300)){toast("图幅设置未变化");return;}
    const settings={name,dpi:Number(dpi),stretch,palette:paletteId,cbMode,colorLimits:{grav:g,mag:m}};
    validate({...p,...settings});
    undo.push({...p,lines:[]});
    if(undo.length>35)undo.shift();
    redo=[];
    Object.assign(p,settings);
    customLimits=p.colorLimits;
    $("undo").disabled=false;$("redo").disabled=true;
    updateDirty();refresh();redrawAux();
  });
  appendPrintPreview($("arg3"));
}
function cloneUnit(){
  const body=p.bodies[selected];check(body,"请先选择一个单元");
  change(q=>q.bodies.push({...clone(body),name:body.name+" 副本",active:false,lockGeom:false}),"副本已创建，移动后可启用");
  selectBody(p.bodies.length-1);
}
function focusMode(){
  document.body.classList.toggle("focus");
  $("left").hidden=false;$("right").hidden=false;
}
function rockLibrary(){
  check(p.bodies[selected],"请先选择一个单元");
  const props=p.library||[];
  dialog("物性库",'<p>保存选中体的密度差、磁化强度差及磁化率差，供当前测线复用。</p>'+
    props.map((r,i)=>'<button data-rock="'+i+'">'+textEscape(r.name)+"　"+r.rho+" kg/m³　"+r.M+" A/m</button>").join("")+
    '<input id="rockName" maxlength="48" value="'+textEscape(p.bodies[selected].name)+'">',"保存到库",()=>{
      const {rho,M,chi}=p.bodies[selected];
      change(q=>q.library=[...props,{name:$("rockName").value,rho,M,chi}],"已保存物性");
    });
  document.querySelectorAll("[data-rock]").forEach(el=>el.onclick=()=>{
    const {rho,M,chi}=props[+el.dataset.rock];
    change(q=>Object.assign(q.bodies[selected],{rho,M,chi}),"物性已应用");$("dialog").close();
  });
}
function convert(){
  fieldsDialog("物性与单位换算",[
    ["输入数值",1],["转换方向","mag",[["mag","Δχ → A/m"],["chi","A/m → Δχ"],["gu","mGal → g.u."],["mg","g.u. → mGal"]]]
  ],([v,type])=>toast("换算结果　"+({mag:v*p.field[2]/(400*Math.PI),chi:v*400*Math.PI/p.field[2],gu:v*10,mg:v/10})[type].toPrecision(9)),"换算");
}
function toolByName(name){switchView("profile");setTool(name);}
const DOCK_TAB_EN_TO_ZH={
  "Joint Profile":"联合剖面","Plan Grid":"平面测网","Crossplot":"交会图",
  "Monitor":"反演监控","Imaging":"物性成像","3D Model":"三维模型"
};
function translateAppChrome(lang){
  document.querySelectorAll("#dock .dv-default-tab-content").forEach(el=>{
    el.dataset.gwFixed="1";
    if(el.dataset.gwZh===undefined){
      const cur=el.textContent.trim();
      el.dataset.gwZh=Object.hasOwn(DOCK_TAB_EN_TO_ZH,cur)?DOCK_TAB_EN_TO_ZH[cur]:cur;
    }
    el.textContent=lang==="en-US"?gwTr(el.dataset.gwZh,"en-US"):el.dataset.gwZh;
  });
  if(typeof gwTranslateDom==="function")gwTranslateDom(lang,document.body);
  $("splitL").setAttribute("aria-label",lang==="en-US"?"Left panel":"左栏");
  $("splitR").setAttribute("aria-label",lang==="en-US"?"Right panel":"右栏");
  GWCommandUI.language();
}
function applyAppSettings(patch={},fromHost=false){
  if(typeof gwSaveSettings!=="function")return;
  const s=gwSaveSettings(patch);
  document.body.classList.toggle("night",s.theme==="dark");
  document.documentElement.style.setProperty("--gw-ui-font",s.fontSize+"px");
  GWAssets.settings(s);
  visible.patterns=!!s.showPatterns;
  visible.crosshair=!!s.showCrosshair;
  translateAppChrome(s.lang);
  if(p){platformUpdate();translateAppChrome(s.lang);draw();if(Object.hasOwn(patch,"autosaveSec"))updateDirty();}
  if(!fromHost&&native)native.postMessage({action:"settingsChanged",settings:s});
}
function initializeWorkbench(){
  $("file").hidden=$("import").hidden=true;
  GWCommandUI.mount();
  $("readout").title="双击复制最近一次测点读数 · Ctrl+Shift+C";
  $("readout").ondblclick=copyReading;
  document.addEventListener("keydown",e=>{
    if(!p||$("dialog").open||e.isComposing||e.target.matches("input,textarea,select,[contenteditable=true]"))return;
    if(e.ctrlKey&&e.shiftKey&&e.key.toLowerCase()==="c"){e.preventDefault();copyReading()}
  });
  stages.forEach((n,i)=>{
    const b=mkButton(n,()=>setStage(i),["table","wave","layers","compare","map"][i]);
    b.onpointerdown=e=>{if(document.activeElement?.matches("input,textarea"))e.preventDefault()};
    b.title=(i+1)+"　"+n;
    b.setAttribute("aria-label",n);
    b.lastChild.textContent=["数据","处理","建模","反演","成图"][i];
    b.className="stage"+(i===2?" on":"");$("flow").append(b);
  });
  const settingsBtn=mkButton("",()=>runCommand("help.find.settings"),"settings");
  settingsBtn.id="settingsBtn";
  settingsBtn.title="设置　Ctrl+,";
  settingsBtn.setAttribute("aria-label","设置");
  $("flow").append(Object.assign(document.createElement("span"),{className:"grow"}),settingsBtn,$("theme"));
  const nav=document.querySelector("nav");
  nav.prepend($("save"));
  nav.append($("export"));
  $("stretch").onclick=configureColors;
  $("search").onclick=()=>runCommand("help.find.commands");
  $("theme").onclick=()=>applyAppSettings({theme:document.body.classList.contains("night")?"light":"dark"});
  const initialSettings=typeof gwLoadSettings==="function"?gwLoadSettings():null;
  if(initialSettings){
    document.body.classList.toggle("night",initialSettings.theme==="dark");
    document.documentElement.style.setProperty("--gw-ui-font",initialSettings.fontSize+"px");
    visible.patterns=!!initialSettings.showPatterns;
    visible.crosshair=!!initialSettings.showCrosshair;
    native?.postMessage({action:"settingsChanged",settings:initialSettings});
  }else if(localStorage.getItem("scheme")==="night")document.body.classList.add("night");
  $("lockRatio").onclick=()=>{lockRatio=!lockRatio;zScale={};refresh();};
  $("boxZoom").onclick=()=>setTool("box");
  $("expand").onclick=focusMode;
  $("detail").onclick=()=>toggleSheet("data");
  for(const [i,title] of ["测点表","统计指标","计算日志"].entries()){
    $("drawerbar").append(mkButton(title,()=>toggleSheet(["data","stats","log"][i]),["table","bars","file"][i]));
  }
  for(const [id,side,sign] of [["splitL","left",1],["splitR","right",-1]]){
    const el=$(id);
    const pane=$(side),key="gw-pane-"+side;
    let ratio=0;
    try{ratio=Number(localStorage.getItem(key))}catch{}
    const restore=()=>{
      if(ratio>0&&ratio<=.32)pane.style.width=Math.max(219,Math.round(innerWidth*ratio))+"px";
      el.setAttribute("aria-valuenow",String(Math.round(pane.offsetWidth/innerWidth*100)||0));
    };
    const size=width=>{ratio=Math.min(.32,Math.max(219,width)/innerWidth);restore()};
    const persist=()=>{try{localStorage.setItem(key,String(ratio))}catch{}};
    el.tabIndex=0;el.setAttribute("role","separator");el.setAttribute("aria-orientation","vertical");
    el.setAttribute("aria-controls",side);
    el.setAttribute("aria-label",side==="left"?"左栏":"右栏");
    const threshold=sign===1?960:1180;
    const compact=matchMedia("(max-width: "+(threshold-1)+"px)");
    const toggle=mkButton(sign===1?"☰":"⚙",()=>{pane.hidden=!pane.hidden;restore()});
    toggle.setAttribute("aria-label",sign===1?"显示或隐藏工区栏":"显示或隐藏属性栏");
    toggle.setAttribute("aria-controls",side);
    toggle.className="paneToggle";
    $("search").before(toggle);
    const adapt=()=>{
      pane.hidden=compact.matches;
      restore();
    };
    const status=new MutationObserver(()=>toggle.setAttribute("aria-expanded",String(!pane.hidden)));
    status.observe(pane,{attributes:true,attributeFilter:["hidden"]});
    toggle.setAttribute("aria-expanded",String(!compact.matches));
    compact.addEventListener("change",adapt);adapt();
    window.addEventListener("resize",restore);
    el.onpointerdown=e=>{
      el.setPointerCapture(e.pointerId);
      const width=pane.offsetWidth,start=e.clientX;
      el.onpointermove=ev=>size(width+(ev.clientX-start)*sign);
      el.onlostpointercapture=()=>{el.onpointermove=null;persist()};
    };
    el.ondblclick=()=>{pane.hidden=!pane.hidden;restore()};
    el.onkeydown=e=>{
      if(e.key==="Enter"){e.preventDefault();el.ondblclick();return}
      if(!["ArrowLeft","ArrowRight"].includes(e.key))return;
      e.preventDefault();size(pane.offsetWidth+(e.key==="ArrowRight"?10:-10)*sign);persist();
    };
  }
  for(const id of ["map","scatter","monitor","imaging","volume"]){
    const el=document.createElement("div");el.className="auxiliary";
    el.innerHTML='<canvas></canvas><i class="stationMarker" hidden></i>';auxViews[id]=el;
    if(id==="imaging")initImaging(el);
    if(id==="map")mapControls(el);
    new ResizeObserver(()=>renderAux(id,el)).observe(el);
  }
  const actions=document.createElement("div");actions.className="row monitorButtons";
  for(const id of ["inversion.parameters.fit","inversion.iteration.pause","inversion.iteration.stop","inversion.iteration.adopt"])actions.append(GWCommandUI.button(id));
  actions.append(mkButton("DAT",()=>{
    check(!inversion||inversion.done||inversion.paused,"请暂停迭代或等待反演结束");
    GWInversionDat.open(inversion?.source===p?"pending":"adopted");
  }));
  auxViews.monitor.append(actions);
  libs.setup($("dock"),{profile:$("profilePane"),...auxViews},GWWorkspaceView.attach);
  if(initialSettings)translateAppChrome(initialSettings.lang);
}
document.addEventListener("keydown",e=>{
  if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.target.closest("#menu"))return;
  if(!p||$("dialog").open||e.target.matches("input,textarea,select"))return;
  const k=e.key.toLowerCase();
  if(k===" "){spacePan=true;e.preventDefault();return;}
  const keyMap={v:"select",r:"read",n:"new",e:"edit",h:"pan",z:"box"};
  const cmd=e.ctrlKey?{
    c:()=>clipboardBody=clone(p.bodies[selected]),v:()=>{if(clipboardBody)change(q=>q.bodies.push({...clipboardBody,active:false}),"粘贴为停用副本");}}:
    {};
  if(cmd[k]){e.preventDefault();try{cmd[k]();}catch(err){toast(err.message);}}
  else if(!e.ctrlKey&&keyMap[k]){e.preventDefault();toolByName(keyMap[k]);}
},true);
window.addEventListener("keyup",e=>{if(e.key===" ")spacePan=false;});
window.addEventListener("blur",()=>spacePan=false);
initializeWorkbench();
