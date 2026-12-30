"use strict";
// Bind actions lazily so startup does not depend on declarations in later scripts.
const GWCommandUI=(()=>{
  const handlers={
    "view.seismic.volume": ()=>GWAssets.openSection(true),
    "view.seismic.combined": ()=>GWJoint.setup(),
    "inversion.parameters.seismic": ()=>GWJoint.setup(true),
    "inversion.results.compare": ()=>GWJoint.compare(),
    "data.seismic.manage": ()=>GWAssets.manage(),
    "data.seismic.coordinates": ()=>GWAssets.openSection(),
    "view.seismic.section": ()=>GWAssets.openSection(),
    "data.seismic.import": ()=>GWSeismic.open("import"),
    "data.seismic.headers": ()=>GWSeismic.open("headers"),
    "layout.data.seismic": ()=>GWSeismic.open("export"),
    "file.workspace.open": ()=>openData("gmp"),
    "file.workspace.save": ()=>saveArchive(),
    "file.workspace.legacy": ()=>save("gmp"),
    "file.workspace.recover": ()=>recoveryCenter(),
    "file.workspace.close": ()=>closeWorkspace(),
    "file.workspace.properties": ()=>workspaceSettings(),
    "file.versions.snapshots": ()=>snapshots(),
    "file.versions.database": ()=>readDatabase().catch(reportFailure),
    "file.versions.browse": ()=>browseDbPages().catch(reportFailure),
    "file.versions.commit": ()=>writeDatabase().catch(reportFailure),
    "file.examples.model": ()=>openExample(),
    "file.examples.synthetic": ()=>openExample(true),
    "file.examples.plane": ()=>planeWizard(true),
    "file.output.folder": ()=>send("folder",{}),
    "edit.history.undo": ()=>$("undo").click(),
    "edit.history.redo": ()=>$("redo").click(),
    "edit.history.activity": ()=>toggleSheet("log",true),
    "edit.history.runs": ()=>GWSurveyBatch.history(),
    "edit.bodies.clone": ()=>cloneUnit(),
    "edit.bodies.vertices": ()=>editUnit(),
    "edit.bodies.remove": ()=>$("remove").click(),
    "edit.geometry.overlap": ()=>fieldsDialog("拓扑检查",[["处理方式",p.topology||"warn",[["warn","警告并叠加"],["reject","拒绝重叠"],["cut","侵位扣减宿主"]]]],
       ([v])=>change(q=>q.topology=v,"更新拓扑策略")),
    "edit.geometry.shared": ()=>change(q=>q.shared=!q.shared,p.shared?"关闭共边联动":"开启共边联动"),
    "view.workspace.profile": ()=>switchView("profile"),
    "view.workspace.map": ()=>switchView("map"),
    "view.workspace.scatter": ()=>switchView("scatter"),
    "view.workspace.volume": ()=>switchView("volume"),
    "view.workspace.table": ()=>toggleSheet("data",true),
    "view.workspace.slice": ()=>switchView("imaging"),
    "view.canvas.fit": ()=>$("fit").click(),
    "view.canvas.scale": ()=>$("lockRatio").click(),
    "view.canvas.zoom": ()=>toolByName("box"),
    "view.canvas.layouts": ()=>GWDelivery.layouts(),
    "layout.reports.review": ()=>GWDelivery.review(),
    "help.diagnostics.updates": ()=>GWDelivery.updates(),
    "view.canvas.focus": ()=>focusMode(),
    "view.layers.options": ()=>$("layers").click(),
    "view.layers.palette": ()=>openPaletteDialog(),
    "view.layers.theme": ()=>$("theme").click(),
    "view.spatial.measure": ()=>measure3DDialog(),
    "data.line.add": ()=>openData("line"),
    "data.line.terrain": ()=>openData("terrain"),
    "data.line.gravity": ()=>openData("grav"),
    "data.line.magnetic": ()=>openData("mag"),
    "data.line.route": ()=>editRoute(),
    "data.spatial.stations": ()=>loadSurvey(),
    "data.spatial.grid": ()=>importSpatial(),
    "data.spatial.dem": ()=>loadDem().catch(reportFailure),
    "data.spatial.crs": ()=>demCrs(),
    "data.spatial.project": ()=>projection(),
    "data.channels.formula": ()=>channelDialog(),
    "data.channels.edit": ()=>channelDialog(true),
    "data.channels.remove": ()=>removeChannel(),
    "data.channels.profile": ()=>stageOperation("formula"),
    "data.exchange.section": ()=>importSurveyFile("section").catch(reportFailure),
    "data.exchange.photo": ()=>importSurveyFile("photo").catch(reportFailure),
    "data.exchange.las": ()=>importSurveyFile("las").catch(reportFailure),
    "data.exchange.aseg": ()=>importSurveyFile("aseg").catch(reportFailure),
    "data.exchange.clear": ()=>change(q=>{delete q.sectionPhoto;delete q.mapPhoto;},"已移除底图"),
    "data.qc.flight": ()=>qcToolsDialog(),
    "data.qc.network": ()=>networkWizard(),
    "data.qc.level": ()=>levelCrossings(),
    "data.qc.compare": ()=>networkBatches(),
    "data.qc.remove": ()=>removeNetwork(),
    "processing.profile.up": ()=>stageOperation("up"),
    "processing.profile.down": ()=>stageOperation("down"),
    "processing.profile.level": ()=>stageOperation("levelLine"),
    "processing.field.wizard": ()=>fieldWizard().catch(reportFailure),
    "processing.field.table": ()=>correctionFile(),
    "processing.field.terrain": ()=>terrainCorrection(),
    "processing.field.normal": ()=>stageOperation("normal"),
    "processing.field.drift": ()=>stageOperation("drift"),
    "processing.field.free": ()=>stageOperation("free"),
    "processing.field.bouguer": ()=>stageOperation("bouguer"),
    "processing.field.main": ()=>stageOperation("main"),
    "processing.prepare.spike": ()=>stageOperation("spike"),
    "processing.prepare.sample": ()=>stageOperation("sample"),
    "processing.prepare.smooth": ()=>stageOperation("smooth"),
    "processing.prepare.detrend": ()=>stageOperation("detrend"),
    "processing.prepare.polynomial": ()=>stageOperation("polynomial"),
    "processing.prepare.lowpass": ()=>stageOperation("match"),
    "processing.prepare.shift": ()=>stageOperation("shift"),
    "processing.interpret.vdr": ()=>stageOperation("vdr"),
    "processing.interpret.vdr2": ()=>stageOperation("vdr2"),
    "processing.interpret.horizontal": ()=>stageOperation("thdr"),
    "processing.interpret.analytic": ()=>stageOperation("asa"),
    "processing.interpret.tilt": ()=>stageOperation("tilt"),
    "processing.interpret.rtp": ()=>stageOperation("rtp"),
    "processing.interpret.euler": ()=>euler(),
    "processing.grid.create": ()=>planeWizard(),
    "processing.grid.fft": ()=>planeProcess(),
    "processing.grid.contact": ()=>planeContact(),
    "processing.pipeline.curves": ()=>{displayLayer=true;view="profile";switchView("profile");refresh();},
    "processing.pipeline.record": ()=>startMacro(),
    "processing.pipeline.save": ()=>saveMacro().catch(reportFailure),
    "processing.pipeline.replay": ()=>replayMacro(),
    "processing.pipeline.cancel": ()=>{macroRecording=null;toast("录制已取消");},
    "processing.pipeline.batch": ()=>GWSurveyBatch.open(),
    "model.geometry.draw": ()=>toolByName("new"),
    "model.geometry.templates": ()=>guideModel(),
    "model.geometry.transform": ()=>transform(),
    "model.geometry.clip": ()=>boolDialog(),
    "model.geometry.annotations": ()=>addAnnotation(),
    "model.properties.library": ()=>rockLibrary(),
    "model.properties.layers": ()=>backgroundLayers(),
    "model.properties.tensor": ()=>tensorSettings(),
    "model.properties.field": ()=>fieldsDialog("观测高度与背景偏移",[["地表上方高度 m",p.height||0],["重力偏移 mGal",p.offset?.[0]||0],["磁力偏移 nT",p.offset?.[1]||0]],
      ([h,g,m])=>{check(h>=0,"高度应非负");change(q=>{q.height=h;q.offset=[g,m];},"已修改观测设置");}),
    "model.forward.grid": ()=>meshSettings(),
    "model.forward.stations": ()=>predictSurvey(),
    "model.forward.single": ()=>{visible.single=!visible.single;view="profile";refresh();},
    "model.volume.link": ()=>linkPolyModel(),
    "model.volume.poly": ()=>polyDialog().catch(reportFailure),
    "inversion.learning.open": ()=>send("dlOpen",{}).catch(reportFailure),
    "inversion.parameters.fit": ()=>beginInversion(),
    "inversion.parameters.geometry": ()=>fitBoundary(),
    "inversion.parameters.interface": ()=>parker(),
    "inversion.parameters.bounds": ()=>boundsDialog(),
    "inversion.voxel.profile": ()=>imageWizard(false),
    "inversion.voxel.volume": ()=>imageWizard(true),
    "inversion.voxel.mvi": ()=>mviWizard(),
    "inversion.tensor.fixed": ()=>tensorWizard().catch(reportFailure),
    "inversion.tensor.volume": ()=>tensorVolumeWizard().catch(reportFailure),
    "inversion.iteration.monitor": ()=>switchView("monitor"),
    "inversion.iteration.pause": ()=>{check(inversion&&!inversion.done,"没有正在迭代的任务");inversion.paused=!inversion.paused;redrawAux();},
    "inversion.iteration.stop": ()=>{if(inversion)inversion.done=true;redrawAux();},
    "inversion.iteration.adopt": ()=>adopt(),
    "inversion.results.imaging": ()=>imageDiagnostics(),
    "inversion.results.stats": ()=>toggleSheet("stats",true),
    "inversion.results.view": ()=>document.querySelector('[data-view="res"]').click(),
    "layout.page.edit": ()=>composeFromCurrentView(),
    "layout.page.create": ()=>composeMap(),
    "layout.page.limits": ()=>configureColors(),
    "layout.page.paper": ()=>cartographySpecDialog(),
    "layout.data.profile": ()=>exportProcess(),
    "layout.data.grid": ()=>planeExport(),
    "layout.data.table": ()=>exportChannels(),
    "layout.data.correction": ()=>exportField().catch(reportFailure),
    "layout.figures.export": ()=>$("export").click(),
    "layout.figures.svg": ()=>exportVector("svg"),
    "layout.figures.pdf": ()=>exportVector("pdf"),
    "layout.figures.dxf": ()=>exportDxf(),
    "layout.reports.report": ()=>exportVector("report"),
    "layout.reports.bundle": ()=>save("zip"),
    "layout.reports.atlas": ()=>batchLines(),
    "layout.reports.check": ()=>atlasCheckDialog(),
    "help.find.commands": ()=>commandPalette(),
    "help.find.manual": ()=>$("help").click(),
    "help.find.settings": ()=>send("settingsOpen",{}),
    "help.tools.field": ()=>settingsField(),
    "help.tools.convert": ()=>convert(),
    "help.diagnostics.jobs": ()=>opsCenterDialog(),
    "help.diagnostics.index": ()=>streamingInspectorDialog(),
  };
  const registry=GWCommands, initials=new Map();
  const en=()=>document.documentElement.lang==="en";
  const label=id=>registry.text(id,en());
  const t=(zh,english)=>en()?english:zh;
  const shortcut=new Map(registry.entries.filter(c=>c.key).map(c=>[c.key.toLowerCase(),c.id]));
  const flags=key=>{
    try{
      const data=JSON.parse(localStorage.getItem(key)||'[]');
      return Array.isArray(data)?data.filter(id=>registry.find(id)?.id===id).slice(0,32):[];
    }catch{return []}
  };
  const recent=flags("gwRecentCommands"),pins=flags("gwPinnedCommands");
  let usage={};
  try{
    const saved=JSON.parse(localStorage.getItem("gwCommandUsage")||"{}");
    for(const c of registry.entries)if(Number.isSafeInteger(saved?.[c.id])&&saved[c.id]>0)
      usage[c.id]=Math.min(999,saved[c.id]);
  }catch{}
  function keep(key,values){
    try{localStorage.setItem(key,JSON.stringify(values))}catch{toast(t("偏好仅在本次会话有效","Preferences apply for this session only"))}
  }
  function prerequisite(c){
    if(c.planned)return null;
    if(["view.seismic.volume","view.seismic.combined","inversion.parameters.seismic","data.seismic.headers","layout.data.seismic","view.seismic.section","data.seismic.coordinates"].includes(c.id)&&!GWSeismic.ready())
      return {message:t("当前工区还没有可用的地震资料。请先导入 SEG-Y 文件。","Import a SEG-Y file into this workspace first."),actions:["data.seismic.import"]};
    if(["processing.grid.fft","processing.grid.contact","layout.data.grid"].includes(c.id)&&!p?.plane)
      return {message:t("当前工区暂无规则网格，请先将散点数据网格化。","No regular grid is available. Grid the scattered data first."),actions:["processing.grid.create"]};
    if(!c.op||!p)return null;
    if(["normal","free","bouguer"].includes(c.op)&&!p.obs.grav)
      return {message:t("当前测线缺少重力观测。请先导入重力数据。","Import gravity observations for this line first."),actions:["data.line.gravity"]};
    if(["main","rtp"].includes(c.op)&&!p.obs.mag)
      return {message:t("当前测线缺少磁力观测。请先导入磁力数据。","Import magnetic observations for this line first."),actions:["data.line.magnetic"]};
    if(!layerKeys().length)
      return {message:t("当前测线暂无观测数据，请选择要导入的类型。","No observations on this line. Import gravity or magnetic observations first."),actions:["data.line.gravity","data.line.magnetic"]};
    return null;
  }
  function why(c){
    const need=prerequisite(c);
    if(need)return need.message;
    if(c.id==="inversion.results.compare"&&!p?.jointRuns?.length)return t("请先完成地震约束反演","Run seismic constraints first");
    if(c.planned)return t("计划于 v","Planned for v")+c.planned;
    if(c.id==="processing.pipeline.batch"&&lineTask)return t("请先等待或停止当前测线处理","Finish or stop the current line job first");
    if(c.id.startsWith("inversion.voxel.")&&imageProcess)return t("成像任务进行中，可在后台任务中查看","Imaging in progress. See Background jobs");
    if(["edit.bodies.vertices","edit.bodies.clone","edit.bodies.remove"].includes(c.id)&&!p?.bodies?.[selected])return t("请先选中模型单元","Select a model body first");
    if(c.id==="edit.history.undo"&&!undo.length)return t("没有可撤销的修改","Nothing to undo");
    if(c.id==="edit.history.redo"&&!redo.length)return t("没有可重做的修改","Nothing to redo");
    if(["inversion.iteration.pause","inversion.iteration.stop"].includes(c.id)&&(!inversion||inversion.done))return t("没有正在迭代的任务","No iteration in progress");
    if(c.id==="view.workspace.slice"&&!p?.imaging)return t("请先生成成像结果","Run imaging first");
    return "";
  }
  function showPrerequisite(c,need){
    const routes={
      "data.line.gravity":["gravity","Δg / mGal"],
      "data.line.magnetic":["magnet","ΔT / nT"],
      "data.seismic.import":["wave","SEG-Y"],
      "processing.grid.create":["points",t("散点转网格","Scattered data")]
    };
    const line=need.actions[0].startsWith("data.line.");
    const subject=line?p.lineName:p?.name;
    const context=line?t("测线","Line"):t("工区","Workspace");
    const heading=subject?context+"  "+subject:context;
    dialog(label(c.id),"",null,null);
    const dlg=$("dialog"),body=$("dialogBody");
    dlg.style.width="440px";
    dlg.setAttribute("aria-describedby","commandReason dialogError");
    const panel=document.createElement("div");
    panel.id="commandNotice";
    panel.dataset.gwFixed="1";
    body.append(panel);
    const message=document.createElement("p");
    message.id="commandReason";
    message.textContent=need.message;
    panel.append(message);
    for(const id of need.actions){
      const [symbol,detail]=routes[id];
      const next=mkButton("",()=>{dlg.close();run(id);},symbol);
      next.className="cmdNext";
      next.dataset.next=id;
      const name=document.createElement("span"),meta=document.createElement("small");
      name.textContent=label(id);
      meta.textContent=detail;
      next.append(name,meta);
      next.insertAdjacentHTML("beforeend",icon("nextAction"));
      panel.append(next);
    }
    const scope=document.createElement("span");
    scope.className="cmdScope";
    scope.textContent=scope.title=heading;
    $("actions").prepend(scope);
    $("cancel").textContent=t("取消","Cancel");
    panel.querySelector("button").focus({preventScroll:true});
  }
  function run(value){
    if(value==="添加处理步骤")return palette("",true);
    const c=registry.find(value);
    if(!c){toast(t("未识别命令","Unknown command"));return}
    const reason=why(c);
    if(reason){
      const need=prerequisite(c);
      if(!need){toast(reason);return}
      showPrerequisite(c,need);
      return;
    }
    if(c.id!=="help.find.commands"){
      if(recent.includes(c.id))recent.splice(recent.indexOf(c.id),1);
      usage[c.id]=Math.min(999,(usage[c.id]||0)+1);keep("gwCommandUsage",usage);
      recent.unshift(c.id);recent.splice(12);keep("gwRecentCommands",recent);
    }
    try{
      const result=handlers[c.id]();
      if(result?.catch)result.catch(reportFailure);
      return result;
    }catch(e){reportFailure(e)}
  }
  function button(id,ico=""){
    const c=registry.find(id),b=mkButton(label(id),()=>run(id),ico);
    b.dataset.command=id;b.dataset.gwFixed="1";b.title=why(c)||registry.path(c,en());
    if(why(c))b.setAttribute("aria-description",why(c));return b;
  }
  const stageCommands=[
    [["data.line.terrain","map"],["data.line.gravity","gravity"],["data.line.magnetic","magnet"],["data.spatial.grid","upload"],["data.spatial.stations","points"],["view.workspace.table","table"]],
    [["processing.profile.up","wave"],["processing.profile.level","map"],["processing.grid.create","points"],["processing.grid.fft","layers"],["processing.pipeline.batch","stack"],["layout.data.profile","download"]],
    [],
    [["inversion.parameters.fit","play"],["inversion.parameters.geometry","move"],["inversion.voxel.profile","map"],["inversion.voxel.volume","stack"],["inversion.learning.open","layers"],["inversion.iteration.monitor","wave"]],
    [["layout.page.limits","edit"],["view.layers.options","layers"],["layout.figures.export","download"],["layout.page.create","stack"],["layout.reports.atlas","file"],["layout.reports.report","file"]]
  ];
  function stage(parent,index){
    for(const [id,ico] of stageCommands[index])parent.append(button(id,ico));
    if(index===1)parent.append(mkButton(t("添加处理步骤","Add processing step"),()=>palette("",true),"plus"));
  }
  const menu=$("menu");
  let anchor=null;
  function close(restore=false){
    if(!anchor)return;
    const old=anchor;anchor=null;old.setAttribute("aria-expanded","false");
    menu.hidden=true;menu.classList.remove("commandMenu");menu.onkeydown=null;
    if(restore)old.focus();
  }
  function place(node){
    const box=node.getBoundingClientRect();
    menu.style.left=Math.max(4,Math.min(box.left,innerWidth-menu.offsetWidth-8))+"px";
    menu.style.top=Math.max(3,Math.min(box.bottom+3,innerHeight-menu.offsetHeight-5))+"px";
  }
  function cycle(target,key){
    const a=Array.from(target.parentElement.querySelectorAll(":scope > button"));
    if(!a.length)return;
    const i=a.indexOf(target),change=["ArrowUp","ArrowLeft"].includes(key)?-1:1;
    a[key==="Home"?0:key==="End"?a.length-1:(i+change+a.length)%a.length].focus();
  }
  function open(tab,node){
    const same=anchor===node&&!menu.hidden;close();if(same)return;
    anchor=node;node.setAttribute("aria-expanded","true");
    menu.classList.add("commandMenu");
    menu.innerHTML='<div class="cmdCols" data-gw-fixed="1"><div class="cmdGroups"></div><div class="cmdItems"></div></div><div class="cmdHelp" role="status"></div>';
    const groups=menu.querySelector(".cmdGroups"),items=menu.querySelector(".cmdItems"),help=menu.querySelector(".cmdHelp");
    const show=(g,b)=>{
      if(b.classList.contains("on"))return;
      for(const el of groups.children)el.classList.toggle("on",el===b);
      help.textContent=label(tab.id)+" / "+label(g.id);items.replaceChildren();
      for(const c of g.items){
        const a=button(c.id);
        if(c.key||c.planned){
          const hint=document.createElement("kbd");
          hint.textContent=c.planned?"v"+c.planned:c.key;
          a.append(hint);
        }
        const detail=a.title;
        a.removeAttribute("title");
        a.onmouseenter=a.onfocus=()=>{help.textContent=detail;place(node);};
        a.onclick=()=>{close(true);run(c.id)};
        items.append(a);
      }
      if(!menu.hidden)place(node);
    };
    for(const g of tab.groups){
      const b=mkButton(label(g.id),()=>{show(g,b);items.firstElementChild.focus()});
      b.onfocus=()=>show(g,b);groups.append(b);
    }
    menu.onkeydown=e=>{
      const k=e.key;
      if(!["ArrowUp","ArrowDown","Home","End","ArrowLeft","ArrowRight","Escape"].includes(k))return;
      e.preventDefault();e.stopPropagation();
      if(k==="Escape")return close(true);
      if(k==="ArrowLeft")return items.contains(e.target)?groups.querySelector(".on").focus():close(true);
      if(k==="ArrowRight")return items.firstElementChild.focus();
      cycle(e.target,k);
    };
    menu.hidden=false;
    const first=tab.id==="file"&&!layerKeys().length?2:0;
    groups.children[first].focus();place(node);
  }
  function mount(){
    const bar=$("menus");bar.replaceChildren();bar.dataset.gwFixed="1";
    for(const tab of registry.tree){
      const b=mkButton(label(tab.id),()=>open(tab,b));b.dataset.section=tab.id;
      b.setAttribute("aria-expanded","false");b.setAttribute("aria-haspopup","true");
      b.onkeydown=e=>{
        if(e.key==="ArrowDown"){e.preventDefault();open(tab,b)}
        else if(["ArrowLeft","ArrowRight","Home","End"].includes(e.key)){e.preventDefault();close();cycle(b,e.key)}
      };
      bar.append(b);
    }
  }
  function language(){
    close();
    for(const b of document.querySelectorAll("[data-section]")){
      if(registry.tree.some(t=>t.id===b.dataset.section))b.textContent=label(b.dataset.section);
    }
    for(const b of document.querySelectorAll("button[data-command]")){
      const c=registry.find(b.dataset.command);
      if(!c)continue;
      const text=Array.from(b.childNodes).find(n=>n.nodeType===3);
      if(text)text.nodeValue=label(c.id);
      b.title=why(c)||registry.path(c,en());
    }
  }
  function palette(query="",onlyOps=false){
    close();
    dialog(onlyOps?t("选择处理步骤","Add processing step"):label("help.find.commands"),
      '<input id="query" autocomplete="off"><div id="results" data-gw-fixed="1"></div>',null,null);
    const input=$("query"),results=$("results");input.value=query;
    input.placeholder=t("查找命令、旧名、拼音首字母或测线","Find a command, alias or survey line");
    input.setAttribute("aria-label",input.placeholder);
    input.setAttribute("aria-controls","results");
    results.setAttribute("role","group");
    results.setAttribute("aria-label",t("匹配结果","Matches"));
    function render(){
      const q=input.value.trim().toLowerCase();results.replaceChildren();
      const list=[];
      for(const c of registry.entries){
        if(onlyOps&&!c.op)continue;
        if(!initials.has(c.id))initials.set(c.id,libs.initials(c.zh)+" "+libs.initials(c.legacy||c.zh));
        const score=registry.matches(c,q,initials.get(c.id));
        if(!score)continue;
        const pinned=pins.includes(c.id),rank=recent.indexOf(c.id);
        const boost=(pinned?40:0)+(rank<0?0:12-rank)+Math.min(10,Math.log2(1+(usage[c.id]||0))*2);
        list.push({c,score:100*score+boost+(why(c)?0:24)});
      }
      const add=(name,detail,reason,action,c)=>{
        const row=document.createElement("div");row.className="cmdHit";
        const b=mkButton(name,()=>{if(reason&&(!c||!prerequisite(c))){$("dialogError").textContent=reason;return}$("dialog").close();action()});
        const small=document.createElement("small");small.textContent=reason||detail;b.append(small);
        if(reason)b.setAttribute("aria-description",reason);row.append(b);
        if(c){
          const pin=mkButton(pins.includes(c.id)?"★":"☆",()=>{
            const at=pins.indexOf(c.id);if(at<0){pins.unshift(c.id);pins.splice(32)}else pins.splice(at,1);
            keep("gwPinnedCommands",pins);render();input.focus();
          });
          pin.setAttribute("aria-pressed",String(pins.includes(c.id)));
          pin.title=t("固定或取消固定","Toggle favorite")+" "+name;pin.setAttribute("aria-label",pin.title);row.append(pin);
        }
        results.append(row);
      };
      for(const {c} of list.sort((a,b)=>b.score-a.score)){
        add(label(c.id),label(c.tab)+" / "+label(c.group)+(c.key?"　"+c.key:""),why(c),()=>run(c.id),c);
      }
      if(!onlyOps)for(const line of [p,...p.lines]){
        const name=line.lineName||line.id;
        if(name.toLowerCase().includes(q))add(name,t("测线","Line"),"",()=>activateLine(line.id));
      }
      if(!results.children.length)results.textContent=t("未找到匹配项","No matching commands");
    }
    input.oninput=render;
    $("dialogBody").onkeydown=e=>{
      if(!input.isConnected||e.isComposing)return;
      if(!["ArrowUp","ArrowDown"].includes(e.key))return;
      const choices=[input,...results.querySelectorAll(".cmdHit > button:first-child")];
      e.preventDefault();choices[(choices.indexOf(e.target)+(e.key==="ArrowDown"?1:choices.length-1))%choices.length].focus();
    };
    $("dialog").addEventListener("close",()=>{if(!input.isConnected||!$("dialog").open)$("dialogBody").onkeydown=null},{once:true});
    render();input.focus();
  }
  function keys(e){
    if(!p||e.defaultPrevented||e.isComposing||e.keyCode===229||$("dialog").open)return;
    if(!menu.hidden&&anchor&&menu.contains(e.target))return;
    if(e.target.matches("input,textarea,select,[contenteditable=true]")||e.altKey||e.metaKey||e.shiftKey)return;
    const k=e.key.toLowerCase();
    if(k==="f10"){e.preventDefault();$("menus").firstElementChild.focus();return}
    const id=shortcut.get((e.ctrlKey?"ctrl+":"")+(k==="delete"?"del":k));
    if(id){e.preventDefault();close(true);run(id)}
  }
  document.addEventListener("keydown",keys,true);
  document.addEventListener("pointerdown",e=>{if(!menu.contains(e.target)&&!anchor?.contains(e.target))close()},true);
  document.addEventListener("focusin",e=>{if(anchor&&!menu.contains(e.target)&&e.target!==anchor)close()});
  window.addEventListener("resize",()=>close());
  function favorites(next){
    if(next){
      pins.splice(0,pins.length,...next.filter(k=>registry.find(k)?.id===k).slice(0,32));
      keep("gwPinnedCommands",pins);
    }
    return pins.slice();
  }
  return {run,button,stage,mount,language,palette,close,favorites};
})();
function runCommand(id){return GWCommandUI.run(id)}
function commandPalette(query="",onlyOps=false){GWCommandUI.palette(query,onlyOps)}
