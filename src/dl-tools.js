"use strict";
// Each tool owns a native view, but the network and trainer live in dl.html only.
const learningTools=new Map(),toolRoles={
  library:["catalog"],properties:["inspector"],training:["trainingPane","calBox"],results:["compare"]
};
const toolText=(zh,en)=>document.documentElement.lang.startsWith("en")?en:zh;
function toolElement(id){
  for(const w of learningTools.values()){
    if(!w.closed){const item=w.document.getElementById(id);if(item)return item;}
  }
}
function syncToolWindows(){
  for(const [role,w] of learningTools){
    if(w.closed)continue;
    const doc=w.document;
    doc.body.classList.toggle("night",document.body.classList.contains("night"));
    doc.documentElement.dataset.motion=document.documentElement.dataset.motion;
    doc.documentElement.lang=document.documentElement.lang;
    doc.documentElement.style.cssText=document.documentElement.style.cssText;
    const title=$("windows").querySelector('[value="'+role+'"]').textContent;
    doc.title=title;
    doc.getElementById("caption").textContent=title+"   /   "+(plan?.name||"GravWeave");
  }
}
function mountLearningPanel(role,w){
  if(!Object.hasOwn(toolRoles,role)||w.location.href!==location.origin+"/dl-panel.html?"+role)return;
  const parts=toolRoles[role].map($);
  learningTools.set(role,w);
  for(const item of parts)w.document.body.appendChild(item);
  syncToolWindows();
  if(role==="training")w.document.addEventListener("visibilitychange",()=>{if(!w.document.hidden&&current)drawTraining()});
  if(role==="library")library();
  if(role==="properties"&&current)inspect(find(selected));
  if(current&&(role==="training"||role==="results"))monitor();
}
function openTool(role){
  if(!Object.hasOwn(toolRoles,role)||!current)return;
  if(role==="properties")inspect(find(selected));
  if(learningTools.has(role))post("panel",{role});
  else if(!window.open("dl-panel.html?"+role,"_blank"))status("窗口启动失败，请重试");
}
const verifiedPlugins=new Map();
let draggedModule=null;
function completeModuleDrop(item,x,y,wire){
  if(!item||busy||current!==item.tab||activeList()!==item.scope)return;
  const board=$("board"),r=board.getBoundingClientRect(),scale=r.width/board.offsetWidth;
  placeModule(item.n,{x:(x-r.left)/scale,y:(y-r.top)/scale},wire);
}
function routedDrop(data){
  if(!draggedModule||data.key!==draggedModule.key)return;
  const item=draggedModule;draggedModule=null;
  if(!data.valid)return status("已取消添加");
  const x=data.x*innerWidth,y=data.y*innerHeight,el=document.elementFromPoint(x,y);
  if(!$("board").contains(el))return status("请拖入网络画布");
  completeModuleDrop(item,x,y,el.closest("path[data-to]"));
}
function captureModule(button,n){
  button.onpointerdown=e=>{
    if(e.button!==0||busy||!current)return;
    const w=button.ownerDocument.defaultView;
    const item={n,key:crypto.randomUUID(),tab:current,scope:activeList()};
    button.setPointerCapture(e.pointerId);
    const stop=()=>{
      w.removeEventListener("keydown",escape);
      button.onpointerup=button.onpointermove=button.onpointercancel=button.onlostpointercapture=null;
      button.classList.remove("moving");
    };
    function escape(v){if(v.key==="Escape")stop()}
    w.addEventListener("keydown",escape);
    button.onpointercancel=button.onlostpointercapture=stop;
    button.onpointermove=v=>{
      if(Math.hypot(v.clientX-e.clientX,v.clientY-e.clientY)>5)button.classList.add("moving");
    };
    button.onpointerup=v=>{
      const moved=button.classList.contains("moving");stop();
      if(!moved)return;
      draggedModule=item;
      post("moduleDrop",{key:item.key,x:v.clientX/w.innerWidth,y:v.clientY/w.innerHeight});
    };
  };
}
function placeModule(n,point,wire){
  if(!current||busy)return;
  const list=activeList();
  if(n.layout&&n.layout!==(plan.volume?"NCDHW":"NCHW"))return status("模块维度与当前方案不一致");
  if(wire&&n.kind==="group"&&n.inNames?.length!==1)return status("多输入子图请先拖到空白处");
  const key=moduleKey(n);
  try{localStorage.setItem("gw.module.recent",JSON.stringify([key,...moduleList("recent").filter(v=>v!==key)].slice(0,12)))}catch{}
  if(n.setting==="customLoss"){
    if(plan.pinn||plan.heteroscedastic||wire)return status("请先选择有标签的监督模式");
    edit(()=>{plan.customLoss=n.value;plan.dataLoss="mse"});
    return status("已选择带权损失 "+n.label);
  }
  if(n.setting){
    if(wire)return status("训练参数不能插入特征连线");
    if(n.setting==="dataLoss"&&n.value!=="mse"&&(plan.pinn||plan.heteroscedastic))return status("当前模式使用专用训练目标");
    if((plan[n.setting]??(n.setting==="optimizer"?"adamw":"mse"))!==n.value||n.setting==="dataLoss"&&plan.customLoss)
      edit(()=>{plan[n.setting]=n.value;if(n.setting==="dataLoss")delete plan.customLoss});
    selected=list.find(v=>v.kind===n.kind)?.id;
    status("已设置 "+n.label+"　"+(selected?"":"当前子图无对应节点，请检查主网络"));
    return;
  }
  if(list.length>=32)return status("当前网络最多 32 个模块");
  if(["input","loss","train","head"].includes(n.kind)&&list.some(v=>v.kind===n.kind)){
    selected=list.find(v=>v.kind===n.kind).id;openTool("properties");return;
  }
  const node={...structuredClone(n),id:make(n.kind).id,inputs:[]};
  const board=$("board"),shift=list.length%6*22;
  node.x=Math.min(board.clientWidth-NODE_W-12,Math.max(9,(point?.x??(124+shift))-NODE_W/2));
  node.y=Math.max(0,(point?.y??(280+shift))-46);
  const dest=wire&&find(wire.dataset.to),src=wire&&find(wire.dataset.from);
  if(wire&&(!dest||!src||!compatible(src,node)||!compatible(node,dest)||["merge","add"].includes(n.kind)))
    return status("端口不匹配，请拖至空白处后手动连接");
  edit(()=>{
    if(wire){node.inputs=[src.id];dest.inputs=dest.inputs.map(id=>id===src.id?node.id:id);}
    list.push(node);selected=node.id;
  });
  status("已添加 "+(n.label||titles[n.kind])+"　Ctrl + Z 撤销");
}
const moduleGroups=[
  ["输入与数据","Input",["input"]],["预处理","Preprocessing",["features","cont","deriv"]],
  ["卷积","Convolution",["conv","linearconv","aspp"]],["采样","Sampling",["pool","maxpool","upsample","transpose","patch"]],
  ["网络主干","Backbones",["unet","unet2","residual","mlp","gru","lstm"]],["注意力","Attention",["attention","gate"]],
  ["融合","Fusion",["merge","add"]],["激活与正则化","Activation and regularization",["relu","gelu","leakyrelu","silu","elu","mish","tanh","sigmoid","softplus","dropout","groupnorm","channelnorm"]],
  ["输出","Output",["head"]],["损失","Loss",["loss"]],["优化与训练","Training",["train"]],["我的模块","Saved",[]]
];
const moduleKey=n=>n.moduleId?n.moduleId+"@"+n.version:n.plugin||(n.setting?n.setting+":"+n.value:n.kind+(n.label?":"+n.label:""));
function moduleList(key){
  try{const list=JSON.parse(localStorage.getItem("gw.module."+key)||"[]");if(Array.isArray(list))return list;}catch{}
  return [];
}
function renderCatalog(){
  const root=$("library"),filter=$("level");
  if(!filter.dataset.ready){
    filter.replaceChildren(new Option(toolText("全部组件","All components"),"all"));
    filter.add(new Option(toolText("收藏","Favorites"),"pins"));
    filter.add(new Option(toolText("最近使用","Recently used"),"recent"));
    moduleGroups.forEach(([zh,en],i)=>filter.add(new Option(toolText(zh,en),String(i))));
    filter.dataset.ready="1";
    try{
      const pref=JSON.parse(localStorage.getItem("gw.dl.catalog")||"{}");
      if([...filter.options].some(o=>o.value===pref.group))filter.value=pref.group;
      $("search").value=pref.search||"";
    }catch{filter.value="all";}
  }
  const search=$("search").value.trim().toLowerCase();
  try{localStorage.setItem("gw.dl.catalog",JSON.stringify({group:filter.value,search}))}catch{status("无法保存模块筛选条件");}
  root.replaceChildren();
  const pins=moduleList("pins"),recent=moduleList("recent");
  moduleGroups.forEach(([zh,en,kinds],idx)=>{
    if(!["all","recent","pins",String(idx)].includes(filter.value))return;
    const entries=kinds.length?kinds.map(make):[...mine,...verifiedPlugins.values()];
    if(kinds.includes("train"))for(const [value,label] of Object.entries(options.scheduler))entries.push({kind:"train",label,value,setting:"scheduler"});
    const setting=kinds.includes("train")?"optimizer":kinds.includes("loss")?"dataLoss":null;
    if(setting)for(const [value,label] of Object.entries(options[setting])){
      entries.push({kind:kinds[0],label,value,setting});
    }
    let group;
    for(const n of entries){
      const id=moduleKey(n),pinned=pins.includes(id);
      if(filter.value==="pins"&&!pinned||filter.value==="recent"&&!recent.includes(id))continue;
      const caption=n.label||titles[n.kind];
      if(![zh,en,n.kind,caption,dlTr(caption)].join(" ").toLowerCase().includes(search))continue;
      if(!group){group=el(root,"section");el(group,"h3",toolText(zh,en));}
      const row=el(group,"div");row.className="moduleRow";
      const b=el(row,"button",dlTr(caption));
      const pin=button(row,pinned?"★":"☆",()=>{
        localStorage.setItem("gw.module.pins",JSON.stringify(pinned?pins.filter(k=>k!==id):[id,...pins]));library();
      });
      pin.setAttribute("aria-label",toolText("收藏 ","Favorite ")+caption);pin.setAttribute("aria-pressed",String(pinned));
      b.draggable=false;b.dataset.kind=n.kind;captureModule(b,n);
      if(n.setting)b.dataset.value=n.value;
      el(b,"small",n.setting?toolText("方案参数","Parameter"):n.kind.toUpperCase());
      b.ondblclick=()=>placeModule(n);
      b.onkeydown=e=>{if(e.key==="Enter"&&!e.repeat)placeModule(n)};
      b.ondragstart=e=>{
        draggedModule={n,key:crypto.randomUUID(),tab:current,scope:activeList()};
        e.dataTransfer.setData("text/plain",draggedModule.key);e.dataTransfer.effectAllowed="copy";
      };
      b.ondragend=()=>{draggedModule=null};
      if(mine.includes(n))b.oncontextmenu=async e=>{
        e.preventDefault();
        if(!await workNotice("移除个人模块","将从个人库移除「"+caption+"」。","移除模块",true,b.ownerDocument))return;
        mine=mine.filter(v=>v!==n);localStorage.setItem("gmBlocks",JSON.stringify(mine));library();
      };
    }
  });
  if(!root.children.length)el(root,"p",toolText("没有匹配的模块","No matching modules"));
}
function bindLearningTools(){
  const board=$("board");
  board.ondragover=e=>{if(draggedModule&&!busy){e.preventDefault();e.dataTransfer.dropEffect="copy";}};
  board.ondrop=e=>{
    e.preventDefault();
    const item=draggedModule;draggedModule=null;
    if(!item||item.key!==e.dataTransfer.getData("text/plain")||current!==item.tab||activeList()!==item.scope)return;
    completeModuleDrop(item,e.clientX,e.clientY,e.target.closest("path[data-to]"));
  };
  $("modules").onclick=()=>openTool("library");
  $("windows").onchange=e=>{openTool(e.target.value);e.target.value=""};
  $("toggle").onclick=()=>openTool("training");
  $("analysis").onclick=()=>openTool("results");
  $("settings").onclick=()=>{selected=null;openTool("properties")};
}

function applyZoom(value){
  const z=current.zoom=Math.max(.25,Math.min(2,value));
  $("board").style.zoom=$("lanes").style.zoom=String(z);
  $("zoomReset").textContent=Math.round(z*100)+"%";
}
function bindCanvas(){
  const board=$("board"),frame=board.parentElement;
  function zoom(z,point){
    if(!current)return;
    const rect=board.getBoundingClientRect(),bounds=frame.getBoundingClientRect();
    const x=point?.clientX??bounds.left+bounds.width/2,y=point?.clientY??bounds.top+bounds.height/2;
    const old=current.zoom||1;
    applyZoom(z);
    const after=board.getBoundingClientRect();
    frame.scrollBy(after.left+(x-rect.left)*current.zoom/old-x,after.top+(y-rect.top)*current.zoom/old-y);
  }
  frame.addEventListener("wheel",e=>{
    if(!e.ctrlKey)return;
    e.preventDefault();zoom(current.zoom*(e.deltaY<0?1.1:1/1.1),e);
  },{passive:false});
  $("zoomOut").onclick=()=>zoom(current.zoom/1.2);
  $("zoomReset").onclick=()=>zoom(1);
  $("zoomIn").onclick=()=>zoom(current.zoom*1.2);
  $("fit").onclick=()=>{
    applyZoom(Math.min(1,(frame.clientWidth-18)/board.offsetWidth,(frame.clientHeight-18)/(board.offsetHeight+$("lanes").offsetHeight)));
    frame.scrollTo(0,0);
  };
  $("organize").onclick=()=>edit(()=>{
    const counts=[0,0,0,0,0];
    for(const n of activeList()){
      const col=lane(n.kind);
      n.x=16+col*212;n.y=30+counts[col]++*158;
    }
  });
}
