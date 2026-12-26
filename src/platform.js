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
  detail.textContent=fmt(xmax-xmin,1)+" × "+fmt(zmax-zmin,1)+" m　"+fmt(Math.abs(ringArea(b.points)),1)+" m²　"+b.points.length+" 顶点";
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
  info.textContent="Mr "+(b.Mr||0)+" A/m　N "+(b.demagTensor?"张量":b.demag||0)+"　"+(b.lockProp?"物性已锁":"物性自由");
  options.append(info);
}
function platformUpdate(){
  inspector();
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
  if(pending.length)tree.append(mkButton("载入剩余 "+pending.length+" 条测线",async()=>{
    const origin=p.id,db=lazyDb;
    try{for(const l of pending){if(lazyDb!==db)return;await fetchDbLine(l.id);}activateLine(origin);}
    catch(e){reportFailure(e);}
  }));
  const row=document.createElement("div");row.className="row actionrow";
  row.append(mkButton("添加测线",()=>openData("line"),"plus"),mkButton("方案 "+p.snapshots.length,snapshots,"layers"));
  tree.append(row);
  const stagePanel=$("stagePanel");
  stagePanel.hidden=activeStage===2;
  stagePanel.innerHTML="<h2>"+stages[activeStage]+"</h2>";
  const items=[
    ["导入地形","重力参考值","磁力参考值","平面测网导入","平面重磁测点","通道公式计算器","导出平面通道表","测点表","局部中值去飞点","等距重采样"],
    ["曲面归算至水平面","向上延拓","正则化向下延拓","沿地形延拓对比图","平面网格化","二维 FFT","平面成果导出","平面示例","交点网络平差","移除平差批次","添加处理步骤","处理曲线","导出处理结果","地磁场计算器"],
    [],["物性反演","几何反演","单界面反演","二维物性反演","三维体元反演","深度学习反演","反演监控","交会图","残差统计","残差视图"],
    ["图幅设置","图层设置","导出中心","矢量图 SVG","剖面 PDF","技术报告","图件排版","多测线批量出图","打开结果文件夹"]
  ];
  const actionIcons=[
    ["map","gravity","magnet","upload","points","edit","download","table","edit","wave"],
    ["map","wave","download","layers","compare","trash","plus","wave","download","magnet"],[],
    ["play","move","layers","map","stack","layers","wave","points","bars","compare"],
    ["edit","layers","download","file","file","file","stack","folder"]
  ];
  items[activeStage].forEach((item,i)=>stagePanel.append(mkButton(item,()=>runCommand(item),actionIcons[activeStage][i])));
  if(activeStage<2){
    p.pipeline.forEach((step,i)=>{
      const line=document.createElement("div");line.className="row pipeline";
      const params=mkButton((step.name||operations[step.op][0])+(step.key==="mag"?"　磁":"　重"),()=>editStep(i));
      if(step.enabled&&step.op==="levelLine"){
        const info=processed[step.key].diagnostics[p.pipeline.slice(0,i).filter(s=>s.key===step.key&&s.enabled).length];
        params.title="目标高程 "+step.value+" m，拟合 RMSE "+info.rmse.toPrecision(4)+" "+units[step.key]+"，"+info.sources+" 个源，"+(info.solver==="Cholesky"?"Cholesky 直接求解":"CGLS 迭代 "+info.iteration+" 次")+(info.converged?"":"（未收敛）");
        params.append("　"+step.value+" m");
      }
      if(step.enabled&&step.surface==="drape"){
        const info=processed[step.key].diagnostics[p.pipeline.slice(0,i).filter(s=>s.key===step.key&&s.enabled).length];
        params.append("　沿地形 "+step.value+" m"+(info.converged?"":"　未收敛"));
        params.title="沿观测面延拓，拟合 RMSE "+info.rmse.toPrecision(4)+" "+units[step.key]+"，"+info.sources+" 个源，"+(info.solver==="Cholesky"?"Cholesky 直接求解":"CGLS 迭代 "+info.iteration+" 次")+(info.converged?"":"（未收敛）");
      }else if(step.enabled&&step.op==="down"){
        const info=processed[step.key].diagnostics[p.pipeline.slice(0,i).filter(s=>s.key===step.key&&s.enabled).length];
        const limit=step.selection&&step.selection!=="manual"&&(info.alpha<=1e-8||info.alpha>=1);
        params.append((info.fallback?" 回退":limit?" 搜索边界":"")+" α="+info.alpha.toPrecision(3));
        params.title="下延 α="+info.alpha.toPrecision(5)+"，理论增益上限 "+fmt((1+info.alpha)/(2*Math.sqrt(info.alpha)),2)+" 倍"+(limit?"。自动选参触及搜索边界，请检查噪声并对比手动阻尼。":"");
      }
      params.title||="编辑步骤参数与顺序";
      line.append(mkButton("",()=>change(q=>q.pipeline[i].enabled=!step.enabled,"切换步骤"),step.enabled?"eye":"hidden"),params,
        mkButton("",()=>change(q=>q.pipeline.splice(i,1),"删除步骤"),"trash"));
      if(!step.enabled)line.style.opacity=".55";
      stagePanel.append(line);
    });
  }
  $("lockRatio").classList.toggle("on",lockRatio);
  $("boxZoom").classList.toggle("on",tool==="box");
  if(!$("drawer").hidden)renderSheet();
  redrawAux();
}
function setStage(index){
  activeStage=index;
  document.querySelectorAll("#flow .stage").forEach((el,i)=>el.classList.toggle("on",i===index));
  displayLayer=index===1;
  if(index===1){
    view="profile";
    const available=layerKeys();
    if(available.length&&!keys().some(k=>p.obs[k])){
      mode=available[0]==="grav"?"g":"m";buildPanel();
    }
  }
  if(index===0)toggleSheet("data",true);
  else $("drawer").hidden=true;
  switchView("profile");refresh();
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
    ["起点东坐标 (m)",p.east||0],["起点北坐标 (m)",p.north||0],["剖面方位角 (°)",p.field[3]]
  ],([name,lineName,crs,east,north,A])=>change(q=>{Object.assign(q,{name,lineName,crs,east,north});q.field[3]=A;},"工区已更新"));
}
function activateLine(id){
  const next=p.lines.find(line=>line.id===id);
  if(!next)return;
  change(q=>{
    const {lines,...old}=q;
    for(const key of Object.keys(q))delete q[key];
    const {mapData,dem3d,survey3d,imaging,plane,...record}=next;
    Object.assign(q,clone(record),{mapData,dem3d,survey3d,imaging,plane,name:old.name,lines:[old,...lines.filter(l=>l.id!==id)]});
    domain=null;ref=null;selected=0;inversion=null;zScale={};
  },"已切换测线");
  restorePlaneView();redrawAux();
  switchView("profile");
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
function prepareLine(probe,apply){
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
    if(controller.signal.aborted)return;
    if(source!==p)return toast("工区已修改，未应用延拓结果");
    apply();
  }).catch(e=>{if(!controller.signal.aborted)toast(e.message);})
    .finally(()=>{bar.remove();if(lineTask===controller)lineTask=null;});
}
function continuationDialog(op,support,index){
  const editing=index!==undefined,old=editing?p.pipeline[index]:{},down=op==="down";
  const [name,param,value]=operations[op];
  const defs=[["处理对象",old.key||keys().find(k=>support.includes(k))||support[0],support.map(k=>[k,seriesNames[k]])],[param,old.value??value]];
  const gs=typeof gwLoadSettings==="function"?gwLoadSettings():null;
  if(down)defs.push(["阻尼选择",old.selection||gs?.defaultDownMode||"gcv",dampingChoices],["手动 α（1e-8 至 1）",old.alpha??gs?.defaultDownAlpha??.0025]);
  const surfaceIndex=defs.length;
  const surfaces=[["drape","沿地形　各观测点相对移动"],["fft","水平 FFT　当前面直接延拓"]];
  if(!editing)surfaces.push(["level","先归算至水平面，再做 FFT"]);
  defs.push(["延拓方式",old.surface||"fft",surfaces]);
  if(!editing)defs.push(["归算基准面高程 / m",0]);
  if(editing)defs.push(["执行次序（从 1 开始）",index+1]);
  fieldsDialog(name,defs,args=>{
    const at=editing?args.pop()-1:p.pipeline.length;
    check(Number.isInteger(at)&&at>=0&&at<=p.pipeline.length-Number(editing),"执行次序超出范围");
    const [key,value]=args,surface=args[surfaceIndex],alpha=args[3];
    const selection=surface==="drape"?"manual":args[2];
    check(value>0,"延拓距离应为正");
    const step={op,key,value,surface:surface==="level"?"fft":surface,enabled:old.enabled??true,...(down?{selection,alpha}:{})};
    const update=q=>{
      if(editing)q.pipeline.splice(index,1);
      if(surface==="level")q.pipeline.splice(at,0,{op:"levelLine",key,value:args[surfaceIndex+1],alpha:.0001,enabled:true},step);
      else q.pipeline.splice(at,0,step);
    };
    const next={...p,pipeline:p.pipeline.slice(),obs:{[key]:p.obs[key]}};
    update(next);
    prepareLine(()=>{if(surface!=="fft")processData(next);},()=>{
    change(update,"更新步骤　"+name);
    mode=key==="grav"?"g":"m";buildPanel();setStage(1);
    if(step.enabled&&surface==="drape"){
      const info=processed[key].diagnostics[p.pipeline.slice(0,at).filter(s=>s.key===key&&s.enabled).length];
      toast((info.converged?"沿地形延拓完成":"残差未达标，请检查阻尼")+"　拟合 RMSE "+info.rmse.toPrecision(4)+" "+units[key]);
    }else if(down&&step.enabled){
      const diag=processed[key].diagnostics[p.pipeline.slice(0,at+(surface==="level"?1:0)).filter(s=>s.key===key&&s.enabled).length];
      if(selection!=="manual"&&(diag.alpha<=1e-8||diag.alpha>=1))toast("自动阻尼触及搜索边界，建议对比手动 α 并检查噪声放大");
    }
    });
  });
  const note=document.createElement("p");$("dialogBody").append(note);
  const surface=$("arg"+surfaceIndex),base=$("arg"+(surfaceIndex+1));
  let priorKey;
  function update(){
    try{
      const key=$("arg0").value,dist=Number($("arg1").value);
      const before=p.pipeline.filter((_,i)=>i!==index).slice(0,editing?Number($("arg"+(defs.length-1)).value)-1:p.pipeline.length);
      const layer=processData({...p,pipeline:before})[key],rows=layer.rows;
      const dx=(rows.at(-1)[0]-rows[0][0])/(rows.length-1);
      const lo=Math.min(...layer.heights),hi=Math.max(...layer.heights),relief=hi-lo;
      const peak=Math.max(...rows.map(r=>Math.abs(r[1])));
      const hasStep=layer.diagnostics.some(d=>["up","down","levelLine"].includes(d.op));
      if(priorKey!==key&&!editing){
        surface.value=!hasStep&&relief>1e-6&&rows.length<=Continuation.maxStations?"drape":"fft";
        base.value=Math.ceil(hi);
      }
      priorKey=key;
      const draped=surface.value==="drape",level=surface.value==="level";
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
      if(hasStep&&(draped||level))warnings.push("请先旁路之前的归算或延拓");
      if(level&&Number(base.value)<hi)warnings.push("基准面低于最高测点");
      if(!level&&!draped&&relief>1e-6)warnings.push("直接 FFT 忽略起伏，建议改用沿地形或先归算");
      if(down)warnings.push("下延面不得穿过异常源");
      const target=level?fmt(Number(base.value)+delta,3)+" m":draped?fmt(lo+delta,3)+" 至 "+fmt(hi+delta,3)+" m":
        layer.knownSurface&&relief<1e-6?fmt(lo+delta,3)+" m":"未定义";
      note.textContent=(p.obs[key].elevations?"文件观测高程":"工程地形 + 仪器高度")+"　平均点距 "+fmt(dx,2)+" m，延拓 "+fmt(dist/dx,2)+" 倍点距，高差 "+fmt(relief,2)+" m。目标高程 "+target+"。"+
        (draped?"采用二维等效源。":level?"将添加归算与延拓两个步骤。":"水平 FFT 假定等高观测。")+
        (warnings.length?"注意："+warnings.join("。")+"。":"");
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
      q.pipeline.splice(old?order-1:q.pipeline.length,0,{key,value,alpha,op:"levelLine",enabled:old?.enabled??true});
    };
    const next={...p,pipeline:p.pipeline.slice(),obs:{[key]:p.obs[key]}};
    update(next);
    prepareLine(()=>processData(next),()=>{
    change(update,"已更新曲面归算");
    mode=key==="grav"?"g":"m";buildPanel();setStage(1);
    const d=processed[key].diagnostics.find(s=>s.op==="levelLine");
    if(d)toast("拟合 RMSE "+d.rmse.toPrecision(4)+" "+units[key]+(d.converged?"":"　未收敛"));
    });
  });
  const note=document.createElement("p");
  $("arg0").onchange=()=>{
    const k=$("arg0").value,highest=Math.max(...p.obs[k].rows.map(([x])=>observationZ(p,k,x)));
    if(!old)$("arg1").value=Math.ceil(highest);
    note.textContent=(p.obs[k].elevations?"文件观测高程":"工程地形 + 仪器高度")+"　全线最高观测高程 "+fmt(highest,3)+" m。目标面不得低于最高点。归算后可继续上下延拓。";
  };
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
    mode=key==="grav"?"g":"m";buildPanel();setStage(1);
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
    const jobState={bodies,history:[rms()],paused:false,done:false,source:p,k,field};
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
        jobState.done=jobState.history.length>n||rms()<=tol;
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
  run.done=true;
  $("reference").click();
  change(q=>{
    q.snapshots.push({name:"反演前　"+(p.snapshots.length+1),bodies:q.bodies,field:q.field,kind:q.kind,
      offset:q.offset,annotations:q.annotations,pipeline:clone(q.pipeline)});
    q.bodies=clone(run.bodies);
    q.records=[...(q.records||[]),{field:run.field,history:run.history}];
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
function buildContPayload(){
  check(p,"请先打开工区或测线");
  const available=layerKeys();
  check(available.length,"请先导入重力或磁力观测值");
  const series={};
  for(const k of available){
    const rows=p.obs[k].rows.map(r=>[r[0],r[1]]);
    const heights=rows.map(([x])=>observationZ(p,k,x));
    series[k]={rows,heights,unit:units[k],label:seriesNames[k],symbol:symbols[k]};
  }
  const defaultChannel=keys().find(k=>available.includes(k))||available[0];
  return {lineId:p.id,lineName:p.lineName,defaultChannel,defaultDist:50,defaultAlpha:.0025,dpi:p.dpi||300,series};
}
function syncContinuationWindow(){
  try{
    send("contOpen",{payload:buildContPayload()}).catch(reportFailure);
  }catch(e){reportFailure(e);}
}
function applyContinuationFromWindow(msg){
  try{
    check(p&&msg&&typeof msg==="object","主窗口未打开有效测线");
    const {lineId,key,op,value,alpha}=msg;
    check(lineId===p.id,"主窗口测线已切换，请先点击「同步测线」");
    check(["grav","mag"].includes(key)&&Object.hasOwn(p.obs,key)&&p.obs[key],"通道无效或缺少观测值");
    check(["up","down"].includes(op)&&Number.isFinite(value)&&value>0,"延拓参数无效");
    if(op==="down")check(Number.isFinite(alpha)&&alpha>=1e-8&&alpha<=1,"下延阻尼须在 1e-8 至 1 之间");
    const hasPriorSteps=(p.pipeline||[]).some(s=>s.enabled&&s.key===key);
    const surface=msg.surface??"drape";
    check(["drape","fft"].includes(surface),"不支持的延拓方式");
    const step={op,key,value,surface,enabled:true,...(op==="down"?{selection:"manual",alpha}:{})};
    const next={...p,pipeline:[...(p.pipeline||[]),step],obs:{[key]:p.obs[key]}};
    prepareLine(()=>processData(next),()=>{
      change(q=>q.pipeline.push(step),"已应用"+(surface==="fft"?"水平 FFT":"沿地形")+(op==="up"?"上延":"下延")+" "+value+" m");
      mode=key==="grav"?"g":"m";displayLayer=true;buildPanel();setStage(1);
      if(hasPriorSteps)toast("提示：流水线已有前置启用步骤，主窗口结果与独立窗口原场对比可能存在差异");
    });
  }catch(e){reportFailure(e);}
}
function drapeFigure(){
  if(native){
    syncContinuationWindow();
    return;
  }
  const available=layerKeys();
  check(available.length,"请先导入重力或磁力观测值");
  const key=keys().find(k=>available.includes(k))||available[0];
  fieldsDialog("沿地形延拓对比图",[
    ["原始通道",key,available.map(k=>[k,seriesNames[k]])],
    ["双向距离 / m",50],["下延阻尼 α",.0025]
  ],([k,value,alpha])=>{
    check(value>0,"请输入正距离");
    const compute=()=>["up","down"].map(op=>processData({...p,obs:{[k]:p.obs[k]},
      pipeline:[{op,key:k,surface:"drape",enabled:true,value,alpha}]})[k]);
    prepareLine(compute,()=>{
    const layers=compute();
    check(layers.every(l=>l.diagnostics[0].converged),"等效源求解达到上限，请检查点距和阻尼");
    const rows=[p.obs[k].rows,...layers.map(l=>l.rows)];
    const dpi=p.dpi||300,canvas=document.createElement("canvas");
    const ctx=surface(canvas,1200,640,dpi/100);
    ctx.fillStyle="white";ctx.fillRect(0,0,1200,640);
    const all=rows.flat().map(r=>r[1]),lo=Math.min(...all),hi=Math.max(...all);
    const pad=(hi-lo||Math.abs(hi)||1)*.09;
    const a=rows[0][0][0],b=rows[0].at(-1)[0];
    const X=x=>130+(x-a)/(b-a)*1025,Y=y=>566-(y-lo+pad)/(hi-lo+2*pad)*455;
    function text(s,x,y,size=16){
      ctx.fillStyle="black";ctx.font=size+'px "Microsoft YaHei", sans-serif';
      ctx.fillText(s,x,y);
    }
    function line(x,y,u,v){
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);ctx.stroke();
    }
    ctx.textAlign="center";text(seriesNames[k]+"原场与沿地形上下延拓 "+value+" m 对比",600,36,23);
    text("测线距离 x (m)",644,625,18);
    ctx.save();ctx.translate(30,339);ctx.rotate(-Math.PI/2);
    text(seriesNames[k]+" ("+units[k]+")",0,0,18);ctx.restore();
    ctx.strokeStyle="black";ctx.strokeRect(110,111,1065,455);
    for(const x of ticks(a,b,10)){line(X(x),566,X(x),572);text(+x.toPrecision(7),X(x),594);}
    ctx.textAlign="right";
    for(const y of ticks(lo-pad,hi+pad,8)){line(104,Y(y),110,Y(y));text(+y.toPrecision(6),98,Y(y)+5);}
    if(lo<=0&&hi>=0){ctx.strokeStyle="#888";line(110,Y(0),1175,Y(0));}
    ctx.textAlign="left";
    rows.forEach((curve,i)=>{
      ctx.strokeStyle=["#343434","#1266bc","#c7102d"][i];ctx.lineWidth=1.8;
      const marker=(x,y)=>{
        ctx.fillStyle=ctx.strokeStyle;ctx.beginPath();
        if(i===0)ctx.arc(x,y,2.7,0,2*Math.PI);
        else if(i===1)ctx.rect(x-2.6,y-2.6,5.2,5.2);
        else{ctx.moveTo(x,y-3.6);ctx.lineTo(x-3.4,y+2.8);ctx.lineTo(x+3.4,y+2.8);}
        ctx.fill();
      };
      const left=245+i*265;
      line(left,75,left+40,75);marker(left+20,75);
      text(["原场（原测点）","上延 "+value+" m","下延 "+value+" m"][i],left+52,80);
      ctx.beginPath();
      curve.forEach(([x,y],j)=>j?ctx.lineTo(X(x),Y(y)):ctx.moveTo(X(x),Y(y)));
      ctx.stroke();
      for(const [x,y] of curve)marker(X(x),Y(y));
    });
    exportText(seriesNames[k]+"沿地形延拓对比",pngWithResolution(canvas,dpi),"png").catch(reportFailure);
    });
  },"导出 PNG");
  const note=document.createElement("p");
  note.textContent="从导入的原场分别计算两条曲线，忽略已有处理步骤，不改变工区。下延可能放大噪声或穿过异常源。";
  $("dialogBody").append(note);
}
function exportProcess(){
  const available=layerKeys().filter(k=>processed[k]?.previous);
  check(available.length,"请先启用至少一个测线处理步骤。网格请用「平面成果导出」。");
  const current=keys().find(k=>available.includes(k))||available[0];
  fieldsDialog("导出处理结果　单通道",[
    ["测线通道",current,available.map(k=>[k,seriesNames[k]+"　"+processed[k].unit+"　"+processed[k].rows.length+" 点"])],
    ["文件格式","dat",[["dat","DAT　无表头"],["csv","CSV　含列名和单位"],["txt","TXT　制表符分列"],["json","JSON　含处理步骤"]]],
    ["坐标列","none",[["down","三列　距离、d 向下为正、处理值"],["up","三列　距离、高程向上为正、处理值"],["none","两列　距离、处理值"]]]
  ],([k,ext,vertical])=>{
    const steps=p.pipeline.filter(s=>s.enabled&&s.key===k).map((s,i)=>({...s,...processed[k].diagnostics[i]}));
    exportText("处理结果_"+seriesNames[k],formatProcessed(k,processed[k],steps,ext,p.lineName,vertical),ext).catch(e=>toast(e.message));
  },"另存为");
  const note=document.createElement("p");
  $("arg0").onchange=()=>{
    const layer=processed[$("arg0").value];
    $("arg2").value=layer.knownSurface?"down":"none";
    note.textContent=layer.knownSurface?"按当前结果面输出，距离和垂向坐标单位均为 m。":"起伏数据直接做水平 FFT 无法确定目标高程，仅支持两列。";
  };
  $("arg0").onchange();
  $("dialogBody").append(note);
}
function vector(requested=view){
  const n=(requested==="res"?keys().filter(k=>profile.delta[k]):keys()).length+Number(visible.model);
  const ctx=new libs.Context(1320,n*315+65);
  draw({vector:ctx},requested);
  const svg=ctx.getSvg();
  svg.setAttribute("viewBox","0 0 1320 "+(n*315+65));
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
  reportElement(paper,"h2",p.name+"　"+p.lineName+"　GravWeave技术报告");
  reportElement(paper,"p","测线 "+extent.map(x=>fmt(x)).join(" 至 ")+" m，地形测点 "+p.terrain.length+
    " 个，计算高度为地表以上 "+(p.height||0)+" m。高程向上、重力向下取正。");
  reportElement(paper,"p","地磁倾角 "+fmt(inc)+"°，偏角 "+fmt(dec)+"°，总场 "+fmt(f)+" nT，测线方位角 "+fmt(az)+"°。"+
    "重力与磁力背景偏移分别为 "+(p.offset?.[0]||0)+" mGal、"+(p.offset?.[1]||0)+" nT。");
  const showModel=visible.model,layer=displayLayer;
  try{
    visible.model=true;
    displayLayer=false;
    insertGraphic(paper,vector("profile"));
    for(const k of keys()){
      const array=profile[k],[low,high]=limits(array);
      const x0=profile.x[array.indexOf(low)],x1=profile.x[array.indexOf(high)];
      const error=profile.delta[k];
      const fit=error?"　拟合 "+error.rows.length+" 点，RMSE "+error.rmse.toPrecision(4)+" "+units[k]:"";
      reportElement(paper,"p",seriesNames[k]+"　最小值 "+fmt(low,5)+" "+units[k]+"（x = "+fmt(x0)+
        " m），最大值 "+fmt(high,5)+" "+units[k]+"（x = "+fmt(x1)+" m）。"+fit,"summary");
    }
    const table=document.createElement("table");
    table.innerHTML="<tr><th>编号</th><th>模型单元</th><th>Δρ (kg/m³)</th><th>"+(p.kind==="M"?"ΔM (A/m)":"Δχ (SI)")+"</th><th>走向 Y₁ / Y₂ (m)</th><th>状态</th></tr>";
    p.bodies.forEach((b,i)=>{
      const tr=table.insertRow();
      for(const val of [i+1,b.name,fmt(b.rho),fmt(b[p.kind],6),b.half?b.half.join(" / "):"二维无限",b.active?"参与":"停用"])
        tr.insertCell().textContent=val;
    });
    paper.append(table);
    const next=reportElement(paper,"div","","report-page");
    reportElement(next,"h2",p.name+"　全剖面异常场");
    insertGraphic(next,vector("grid"));
    reportElement(next,"p","网格 "+grid.xs.length+" × "+grid.zs.length+"，高程范围 "+fmt(grid.zs[0])+" 至 "+fmt(grid.zs.at(-1))+
      " m。色标采用"+stretchLabels[gridStretch()]+"，超限值仅在图中饱和。全剖面包含单元内部的计算值，磁场在介质边界附近随采样位置变化。");
    for(const k of keys()){
      const [lo,hi]=limits(grid[k]);
      reportElement(next,"p",seriesNames[k]+"网格范围　"+fmt(lo,5)+" 至 "+fmt(hi,5)+" "+units[k]+"。");
    }
    reportElement(next,"h3","计算条件与数据来源");
    reportElement(next,"p","计算采用均匀物性多边形截面。二维模式假定走向无限长，有限走向模式计入两个端面的影响。磁异常按主场方向作一阶投影。");
    for(const k of keys()){
      const obs=p.obs[k];
      if(obs)reportElement(next,"p",seriesNames[k]+"参考文件　"+obs.name+"（"+obs.rows.length+" 点）。"+
        "处理记录　"+(p.pipeline.filter(s=>s.enabled&&s.key===k).map(s=>operations[s.op][0]+" "+(s.op==="formula"?s.formula:s.value)).join(" → ")||"原始观测层"));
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
      for(const f of sr.formulas)reportElement(next,"p",f);
      reportElement(next,"p","收敛状态："+sr.convergence);
      for(const e of sr.errors)reportElement(next,"p","拟合误差　"+e.channel+" RMSE = "+e.rmse+(e.unit?" "+e.unit:""));
      for(const l of sr.limitations)reportElement(next,"p","局限："+l);
      reportElement(next,"h3","参考文献");
      for(const r of sr.references)reportElement(next,"p","["+r.id+"] "+r.citation);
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
  return exportText(type==="report"?"重磁技术报告":"重磁剖面","","pdf");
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
  fieldsDialog("平面坐标转换",[
    ["源坐标系","EPSG:4326","text"],["目标坐标系","+proj=utm +zone=48 +datum=WGS84 +units=m","text"]
  ],([source,target])=>{
    libs.proj4.defs("EPSG:4490","+proj=longlat +ellps=GRS80 +no_defs");
    libs.proj4.defs("EPSG:4544","+proj=tmerc +lat_0=0 +lon_0=105 +k=1 +x_0=500000 +y_0=0 +ellps=GRS80 +units=m");
    const transform=libs.proj4(source,target);
    change(q=>{
      q.mapData={...q.mapData, rows:q.mapData.rows.map(([x,y,z])=>[...transform.forward([x,y]),z])};
      if(q.mapData.survey)q.survey3d=q.survey3d.map((s,i)=>({...s,x:q.mapData.rows[i][1],y:q.mapData.rows[i][0]}));
      if(q.mapData.features)q.mapData.features=q.mapData.features.map(shape=>shape.map(v=>transform.forward(v)));
      check(q.mapData.rows.every(r=>r.every(Number.isFinite)),"转换超出定义范围");
      q.mapData.crs=target;
    },"已转换平面测网");
  });
}
function addLine(file){
  const rows=file.text.trim().split(/\r?\n/).map(s=>s.trim().split(/[,\s]+/).map(Number));
  if(!Number.isFinite(rows[0][0]))rows.shift();
  check(rows.every(row=>row.length>=2&&row.length<=4&&row.every(Number.isFinite)),"请选择 x、d、可选重力和磁力四列文件");
  const line={version:1,id:"L"+Date.now(),name:p.name,lineName:file.name,crs:p.crs,terrain:rows.map(r=>[r[0],-r[1]]),
    obs:{},pipeline:[],snapshots:[],field:p.field.slice(),kind:p.kind,bodies:[],guide:false};
  check(rows.length>=2&&rows.every(row=>row.length===rows[0].length),"至少需要两个点且列数须一致");
  if(rows[0].length===3){
    fieldsDialog("选择第三列的单位",[["第三列","grav",[["grav","重力异常（mGal）"],["mag","磁异常（nT）"]]]],([key])=>{
      line.obs[key]={name:file.name,rows:rows.map(r=>[r[0],r[2]])};
      validate(line);change(q=>q.lines.push(line),"已添加测线");activateLine(line.id);
    });
    return;
  }
  if(rows[0].length===4){
    for(const [i,key] of ["grav","mag"].entries())line.obs[key]={name:file.name,rows:rows.map(r=>[r[0],r[i+2]])};
  }
  validate(line);
  change(q=>q.lines.push(line),"已添加测线");
  activateLine(line.id);
}


const auxViews={};
let renderVolume=null;
function syncViews(x){
  if(!p||!profile)return;
  const i=x==null?null:nearest(p.terrain.map(r=>r[0]),x);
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


function runCommand(title){
  const item=menus.flatMap(group=>group[1]).find(i=>i[0]===title);
  if(item)return item[1]();
  const op=Object.keys(operations).find(k=>operations[k][0]===title);
  if(op)return stageOperation(op);
  if(title==="添加处理步骤")return commandPalette("",true);
  if(title==="反演监控")return switchView("monitor");
  if(title==="交会图")return switchView("scatter");
  if(title==="残差统计")return toggleSheet("stats",true);
  if(title==="残差视图")return document.querySelector('[data-view="res"]').click();
  if(title==="处理曲线"){displayLayer=true;view="profile";switchView("profile");refresh();}
}
function commandPalette(query="",onlyOps=false){
  dialog(onlyOps?"选择处理步骤":"命令面板",'<input id="query" placeholder="搜索中文、英文或拼音首字母"><div id="results"></div>',null,null);
  const input=$("query");
  input.value=query;
  const candidates=menus.flatMap(([group,actions])=>actions.map(([name,action,shortcut,alias])=>({group,name,action,shortcut,alias})));
  for(const s of [p,...p.lines])candidates.push({group:"测线",name:s.lineName,action:()=>activateLine(s.id)});
  input.oninput=()=>{
    const result=$("results");result.replaceChildren();
    for(const c of candidates){
      if(onlyOps&&!Object.values(operations).some(a=>a[0]===c.name))continue;
      const text=[c.name,c.group,c.alias||"",c.shortcut||"",libs.initials(c.name)].join(" ").toLowerCase();
      if(!text.includes(input.value.trim().toLowerCase()))continue;
      result.append(mkButton(c.group+"　/　"+c.name,()=>{$("dialog").close();c.action();}));
    }
  };
  input.onkeydown=e=>{if(e.key==="Enter")$("results").firstElementChild?.click();};
  input.oninput();input.focus();
}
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
const physicalOps=["normal","drift","free","bouguer","main","shift","sample","spike"];
const opItems=names=>names.map(op=>[operations[op][0],()=>stageOperation(op),"",op]);
const menus=[
  ["文件",[
    ["工区库分页浏览",()=>browseDbPages().catch(reportFailure)],["导入地形",()=>openData("terrain"),"","drdx terrain"],["添加测线",()=>openData("line"),"","tjcx line"],
    ["打开工区",()=>openData("gmp"),"Ctrl+O","dkgq open"],["保存分片工区",()=>saveArchive(),"Ctrl+S","bcgq save gmpz"],
    ["写入工区库版本",()=>writeDatabase().catch(reportFailure),"","gmproj sqlite"],["打开工区库",()=>readDatabase().catch(reportFailure),"","gmproj sqlite"],
    ["另存为旧版 GMP2",()=>save("gmp")],["恢复工区",()=>recoveryCenter()],
    ["关闭当前工区",closeWorkspace],["方案快照",snapshots,"","fakz snapshot"],["六体示例",()=>openExample()],
    ["生成六体合成观测",()=>openExample(true)],
    ["工区属性",workspaceSettings,"","gqsx"],["打开结果文件夹",()=>send("folder",{})]
  ]],
  ["编辑",[
    ["撤销",()=>$("undo").click(),"Ctrl+Z","cx undo"],["重做",()=>$("redo").click(),"Ctrl+Y","cz redo"],
    ["克隆单元",cloneUnit,"Ctrl+D","kldy"],["删除单元",()=>$("remove").click(),"Del"],
    ["编辑顶点",editUnit,"E"],["重叠策略",()=>fieldsDialog("拓扑检查",[["处理方式",p.topology||"warn",[["warn","警告并叠加"],["reject","拒绝重叠"],["cut","侵位扣减宿主"]]]],
       ([v])=>change(q=>q.topology=v,"更新拓扑策略"))],
    ["共边联动",()=>change(q=>q.shared=!q.shared,p.shared?"关闭共边联动":"开启共边联动")],["操作历史",()=>toggleSheet("log",true)]
  ]],
  ["视图",[
    ["联合剖面",()=>switchView("profile")],["平面测网",()=>switchView("map")],["交会图",()=>switchView("scatter")],["三维模型",()=>switchView("volume")],
    ["测点表",()=>toggleSheet("data",true)],["专注画布",focusMode,"F11"],["适应测线",()=>$("fit").click(),"Home"],
    ["真倾角 1:1",()=>$("lockRatio").click(),"L"],["框选放大",()=>toolByName("box"),"Z"],
    ["图层设置",()=>$("layers").click()],["配色与色盲预览",()=>openPaletteDialog(),"","palette colorblind"],["三维距离与面积测量",()=>measure3DDialog(),"","measure distance area"],["日间 / 夜间",()=>$("theme").click()]
  ]],
  ["数据",[
    ["重力参考值",()=>openData("grav"),"","zlckz gravity"],["磁力参考值",()=>openData("mag"),"","clckz magnetic"],
    ["通道公式计算器",()=>channelDialog(),"","formula calculator"],["编辑当前通道",()=>channelDialog(true)],["删除当前通道",removeChannel],["导出平面通道表",exportChannels],
    ["地震与地质剖面底图",()=>importSurveyFile("section").catch(reportFailure),"","SEG-Y PNG JPG"],["GeoTIFF 影像底图",()=>importSurveyFile("photo").catch(reportFailure)],
    ["移除配准底图",()=>change(q=>{delete q.sectionPhoto;delete q.mapPhoto;},"已移除底图")],
    ["LAS 直孔曲线",()=>importSurveyFile("las").catch(reportFailure)],["ASEG-GDF2 导入",()=>importSurveyFile("aseg").catch(reportFailure)],
    ["平面测网导入",importSpatial,"","xyz grd dem tiff dxf shp"],["视口空间索引检视",()=>streamingInspectorDialog(),"","streaming spatial index"],["投影转换",projection],["平面重磁测点",loadSurvey],["三维地形 DEM",()=>loadDem().catch(reportFailure)],["DEM 坐标系",demCrs],
    ["野外重磁改正",()=>fieldWizard().catch(reportFailure),"","field"],["航迹质控与模板库",()=>qcToolsDialog(),"","qc flight track template"],["野外改正明细",()=>exportField().catch(reportFailure)],["外部改正表",correctionFile],["地形改正",terrainCorrection],["测线航迹",editRoute,"","track route 折线"],["交点网络平差",networkWizard],["多批平差对比",networkBatches],["移除平差批次",removeNetwork],["单线交点调平",levelCrossings],...opItems(physicalOps)
  ]],
  ["位场处理",[["开始录制处理宏",startMacro],["保存处理宏",()=>saveMacro().catch(reportFailure)],["重放处理宏",replayMacro],["取消录制",()=>{macroRecording=null;toast("录制已取消");}],["平面网格化",()=>planeWizard()],["二维 FFT",planeProcess],["SPI 与 Tilt-Depth",planeContact],["平面成果导出",planeExport],["平面示例",()=>planeWizard(true)],...opItems(Object.keys(operations).filter(op=>!physicalOps.includes(op)&&!["adjust","table","terrain","tie"].includes(op))),
    ["二维欧拉反褶积",euler,"","euler"],
    ["沿地形延拓对比图",drapeFigure],["导出处理结果",exportProcess],["处理曲线",()=>{displayLayer=true;view="profile";switchView("profile");refresh();}]]],
  ["建模",[
    ["绘制异常体",()=>toolByName("new"),"N","hzyct polygon"],["形状模板",guideModel],
    ["平移与缩放",transform],["布尔裁剪",boolDialog],["自定义层位与标注",addAnnotation],
    ["物性库",rockLibrary],["全剖面网格",meshSettings,"","qpmwg grid"],["平面测点正演",predictSurvey],["层状背景",backgroundLayers],["张量退磁",tensorSettings],["共享三维多面体",linkPolyModel],["三维多面体与重力梯度",()=>polyDialog().catch(reportFailure),"","FTG"],
    ["观测高度与背景",()=>fieldsDialog("观测高度与背景偏移",[["地表上方高度 m",p.height||0],["重力偏移 mGal",p.offset?.[0]||0],["磁力偏移 nT",p.offset?.[1]||0]],
      ([h,g,m])=>{check(h>=0,"高度应非负");change(q=>{q.height=h;q.offset=[g,m];},"已修改观测设置");})],
    ["独立贡献",()=>{visible.single=!visible.single;view="profile";refresh();}]
  ]],
  ["反演与解释",[
    ["重力梯度联合反演",()=>tensorWizard().catch(reportFailure),"","FTG"],["重力梯度体元反演",()=>tensorVolumeWizard().catch(reportFailure),"","FTG CGLS"],
    ["几何反演",fitBoundary],["单界面反演",parker,"","parker oldenburg"],
    ["二维物性反演",()=>imageWizard(false),"","pcg gcv doi lbfgsb 二维成像 有界"],["三维体元反演",()=>imageWizard(true),"","pcg gcv doi lbfgsb 三维成像 有界"],["磁化矢量反演",mviWizard,"","MVI"],["深度学习反演",()=>send("dlOpen",{}).catch(reportFailure),"","dl unet pinn nn"],
    ["成像诊断",imageDiagnostics],["成像切片",()=>switchView("imaging")],
    ["物性反演",beginInversion,"","wxfy inversion"],["反演约束",boundsDialog],["反演监控",()=>switchView("monitor")],
    ["暂停 / 继续",()=>{check(inversion&&!inversion.done,"没有正在迭代的任务");inversion.paused=!inversion.paused;redrawAux();}],
    ["停止迭代",()=>{if(inversion)inversion.done=true;redrawAux();}],["采纳结果",adopt],
    ["残差统计",()=>toggleSheet("stats",true)],["残差视图",()=>document.querySelector('[data-view="res"]').click()]
  ]],
  ["成图与报告",[
    ["图幅设置",configureColors],["纸张与双语制图规范",()=>cartographySpecDialog(),"","paper i18n bilingual"],["导出中心",()=>$("export").click(),"Ctrl+E","dczx export"],
    ["矢量图 SVG",()=>exportVector("svg")],["剖面 PDF",()=>exportVector("pdf")],
    ["进入出图编辑（PPT 式）",()=>composeFromCurrentView(),"","composer ppt layout edit 出图编辑 色柱"],
    ["图件排版",()=>composeMap()],["技术报告",()=>exportVector("report")],["模型 DXF",exportDxf],["成果包 ZIP",()=>save("zip")],
    ["多测线批量出图",batchLines],["批量图册缺图检查",()=>atlasCheckDialog(),"","atlas check"]
  ]],
  ["工具与帮助",[
    ["全局命令",()=>commandPalette(),"Ctrl+K"],["设置…",()=>send("settingsOpen",{}),"Ctrl+,", "settings preferences 设置 语言 主题"],["后台任务与脱敏诊断",()=>opsCenterDialog(),"","ops queue log diagnostic"],["地磁场计算器",settingsField,"","wmm dccjsq"],["单位换算",convert],["使用说明",()=>$("help").click(),"F1"]
  ]]
];
function translateAppChrome(lang){
  if(typeof gwTranslateDom==="function")gwTranslateDom(lang,document.body);
  document.querySelectorAll("#dock .dv-default-tab-content").forEach(el=>{
    if(el.dataset.gwZh===undefined)el.dataset.gwZh=el.textContent;
    el.textContent=lang==="en-US"?gwTr(el.dataset.gwZh,"en-US"):el.dataset.gwZh;
  });
}
function applyAppSettings(patch={},fromHost=false){
  if(typeof gwSaveSettings!=="function")return;
  const s=gwSaveSettings(patch);
  document.body.classList.toggle("night",s.theme==="dark");
  document.documentElement.style.setProperty("--gw-ui-font",s.fontSize+"px");
  visible.patterns=!!s.showPatterns;
  visible.crosshair=!!s.showCrosshair;
  translateAppChrome(s.lang);
  if(p){draw();redrawAux();if(Object.hasOwn(patch,"autosaveSec"))updateDirty();}
  if(!fromHost&&native)native.postMessage({action:"settingsChanged",settings:s});
}
function initializeWorkbench(){
  $("file").hidden=$("import").hidden=true;
  for(const [title,items] of menus){
    const anchor=mkButton(["文件","编辑","视图","数据","处理","建模","反演","成图","帮助"][$("menus").children.length],()=>menu(anchor,items.map(([name,action,shortcut])=>["blank",name,shortcut||"",()=>{try{action();}catch(err){toast(err.message);}}])));
    $("menus").append(anchor);
  }
  stages.forEach((n,i)=>{
    const b=mkButton(n,()=>setStage(i),["table","wave","layers","compare","map"][i]);
    b.title=(i+1)+"　"+n;
    b.setAttribute("aria-label",n);
    b.lastChild.textContent=["数据","处理","建模","反演","成图"][i];
    b.className="stage"+(i===2?" on":"");$("flow").append(b);
  });
  const settingsBtn=mkButton("",()=>send("settingsOpen",{}),"settings");
  settingsBtn.id="settingsBtn";
  settingsBtn.title="设置　Ctrl+,";
  settingsBtn.setAttribute("aria-label","设置");
  $("flow").append(Object.assign(document.createElement("span"),{className:"grow"}),settingsBtn,$("theme"));
  const nav=document.querySelector("nav");
  nav.prepend($("save"));
  nav.append($("export"));
  $("stretch").onclick=configureColors;
  $("search").onclick=()=>commandPalette();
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
    el.onpointerdown=e=>{
      el.setPointerCapture(e.pointerId);
      const width=$(side).offsetWidth,start=e.clientX;
      el.onpointermove=ev=>{ $(side).style.width=Math.max(219,Math.min(innerWidth*.32,width+(ev.clientX-start)*sign))+"px"; };
      el.onpointerup=()=>el.onpointermove=null;
    };
    el.ondblclick=()=>$(side).hidden=!$(side).hidden;
  }
  for(const id of ["map","scatter","monitor","imaging","volume"]){
    const el=document.createElement("div");el.className="auxiliary";
    el.innerHTML='<canvas></canvas><i class="stationMarker" hidden></i>';auxViews[id]=el;
    if(id==="imaging")initImaging(el);
    if(id==="map")mapControls(el);
    new ResizeObserver(()=>renderAux(id,el)).observe(el);
  }
  const actions=document.createElement("div");actions.className="row monitorButtons";
  for(const label of ["物性反演","暂停 / 继续","停止迭代","采纳结果"])actions.append(mkButton(label,()=>runCommand(label)));
  auxViews.monitor.append(actions);
  libs.setup($("dock"),{profile:$("profilePane"),...auxViews},select=>{switchView=select;});
  if(initialSettings)translateAppChrome(initialSettings.lang);
}
document.addEventListener("keydown",e=>{
  if(p&&e.ctrlKey&&e.key===","&&!$("dialog").open){e.preventDefault();send("settingsOpen",{});return;}
  if(!p||$("dialog").open||e.target.matches("input,textarea,select"))return;
  const k=e.key.toLowerCase();
  if(k===" "){spacePan=true;e.preventDefault();return;}
  const keyMap={v:"select",r:"read",n:"new",e:"edit",h:"pan",z:"box"};
  const cmd=e.ctrlKey?{k:()=>commandPalette(),d:cloneUnit,e:()=>$("export").click(),
    c:()=>clipboardBody=clone(p.bodies[selected]),v:()=>{if(clipboardBody)change(q=>q.bodies.push({...clipboardBody,active:false}),"粘贴为停用副本");}}:
    {l:()=>$("lockRatio").click(),delete:()=>$("remove").click(),home:()=>$("fit").click(),f11:focusMode};
  if(cmd[k]){e.preventDefault();try{cmd[k]();}catch(err){toast(err.message);}}
  else if(!e.ctrlKey&&keyMap[k]){e.preventDefault();toolByName(keyMap[k]);}
},true);
window.addEventListener("keyup",e=>{if(e.key===" ")spacePan=false;});
window.addEventListener("blur",()=>spacePan=false);
initializeWorkbench();
