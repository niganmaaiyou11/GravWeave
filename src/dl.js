"use strict";
const $=id=>document.getElementById(id),host=chrome.webview,post=(type,extra={})=>host.postMessage({type,...extra});
const titles={input:"观测输入",features:"特征提取",unet:"U-Net 编解码",residual:"残差特征",head:"物性输出",loss:"物理约束",train:"训练器",conv:"卷积",attention:"通道注意力",aspp:"多尺度空洞卷积",dropout:"随机失活",mlp:"坐标感知机",merge:"拼接融合",add:"相加融合",pool:"平均池化",upsample:"上采样"};
const stages=["① 数据输入","② 特征提取","③ 网络主干","④ 输出与约束","⑤ 训练评估"];
const tone=["#45769b","#518b87","#627399","#b47e34","#287367"];
const lane=k=>({input:0,features:1,head:3,loss:3,train:4})[k]??2;
const scenes=["剖面快速反演","三维体元成像","重磁联合反演","无标签物理反演","空白画布"];
const tabs=[],mine=JSON.parse(localStorage.getItem("gmBlocks")||"[]");
let current,plan,selected,busy=false,info={},queue=[];
if(localStorage.getItem("scheme")==="night")document.body.className="night";
function el(parent,tag,text,click){
  const item=document.createElement(tag);
  if(text!=null)item.textContent=text;
  if(click)item.onclick=click;
  parent.append(item);return item;
}
const button=(parent,title,fn)=>el(parent,"button",title,fn);
const status=text=>$("status").textContent=text;
const find=id=>plan.nodes.find(a=>a.id===id);
const make=kind=>({kind,id:"b"+crypto.randomUUID().replaceAll("-",""),inputs:[],width:8,kernel:3,drop:.15});
function create(index){
  const volume=index===1,pinn=index===3;
  const p={name:scenes[index],volume,pinn,prior:false,mask:!volume,target:index===2?"both":info.gravity?"grav":"mag",
    nx:volume?12:32,ny:12,nz:volume?8:16,depth:300,epochs:30,samples:32,lr:.002,noise:.02,physics:pinn?1:.1,smooth:.01,cross:.1,mc:1,norm:"zscore",nodes:[]};
  if(index!==4){
    for(const k of ["input","features",pinn?"mlp":"unet","dropout","head","loss","train"]){
      const node=make(k);
      if(p.nodes.length)node.inputs=[p.nodes.at(-1).id];
      p.nodes.push(node);
    }
  }
  if(index===2){
    const [input,gravity,backbone,drop,head,loss,train]=p.nodes;
    const magnetic=make("features"),join=make("merge");
    gravity.branch="grav";magnetic.branch="mag";magnetic.inputs=[input.id];
    join.inputs=[gravity.id,magnetic.id];backbone.inputs=[join.id];
    p.nodes=[input,gravity,magnetic,join,backbone,drop,head,loss,train];
  }
  addTab(p);
}
function addTab(p,slot=crypto.randomUUID()){
  if(tabs.some(t=>t.slot===slot))throw Error("此方案已打开");
  if(tabs.length>=12)return status("最多打开 12 个方案");
  if(!Array.isArray(p.nodes)||p.nodes.length>32||typeof p.name!=="string"||p.nodes.some(n=>!Object.hasOwn(titles,n.kind)||!/^\w{1,64}$/.test(n.id)||!Array.isArray(n.inputs)))throw Error("无效的网络方案");
  if(new Set(p.nodes.map(n=>n.id)).size!==p.nodes.length)throw Error("积木编号重复");
  const t={slot,plan:p,undo:[],redo:[],history:[]};
  tabs.push(t);$("start").close();activate(t);
}
function activate(t){
  if(busy)return;
  current=t;plan=t.plan;selected=null;$("inspector").hidden=true;
  $("tabs").replaceChildren();
  tabs.forEach((item,i)=>button($("tabs"),(i+1)+" "+item.plan.name,()=>activate(item)).classList.toggle("selected",item===t));
  render();monitor();status("点击积木查看属性，右键编辑结构，拖动圆点连接端口");
}
function edit(fn){
  if(!current||busy)return;
  current.undo.push(structuredClone(plan));if(current.undo.length>80)current.undo.shift();
  current.redo=[];fn();render();
}
function historyStep(key){
  const p=current[key].pop();if(!p)return;
  current[key==="undo"?"redo":"undo"].push(plan);current.plan=plan=p;render();
}
function compatible(a,b){
  if(!a||!b||a===b||a.kind==="train"||b.kind==="input")return false;
  if(a.kind==="head"||b.kind==="loss")return a.kind==="head"&&b.kind==="loss";
  if(a.kind==="loss"||b.kind==="train")return a.kind==="loss"&&b.kind==="train";
  return true;
}
function graph(){
  const list=[],visiting=new Set(),sizes=new Map();
  const visit=n=>{
    if(list.includes(n))return;
    if(visiting.has(n))throw Error("存在循环连线");
    visiting.add(n);
    const merge=["add","merge"].includes(n.kind);
    if(merge?n.inputs.length<2||n.inputs.length>4:n.inputs.length!==Number(n.kind!=="input"))throw Error(titles[n.kind]+"　请检查输入数");
    const parents=n.inputs.map(find);
    parents.forEach(a=>{if(!compatible(a,n))throw Error("端口不兼容");visit(a);});
    let [w,...shape]=sizes.get(parents[0])||[(plan.target==="both"?2:1)*(plan.prior?2:1)+(plan.volume?7:5),plan.nz,...(plan.volume?[plan.ny]:[]),plan.nx];
    if(n.kind==="add"&&parents.some(a=>sizes.get(a)[0]!==w))throw Error("相加通道不匹配，右键融合块自动对齐");
    if(["pool","unet"].includes(n.kind)&&Math.min(...shape)<2)throw Error("下采样尺寸不足");
    if(n.kind==="pool")shape=shape.map(v=>Math.floor(v/2));
    if(n.kind==="upsample")shape=shape.map(v=>v*2);
    if(["features","conv","mlp","aspp","residual","unet","merge","add"].includes(n.kind))w=n.width;
    if(n.kind==="head")w=plan.target==="both"?2:1;
    sizes.set(n,[w,...shape]);list.push(n);visiting.delete(n);
  };
  for(const k of ["input","head","loss","train"])if(plan.nodes.filter(n=>n.kind===k).length!==1)throw Error("需要一个"+titles[k]);
  visit(plan.nodes.find(n=>n.kind==="train"));
  if(list.length!==plan.nodes.length)throw Error("有孤立节点，请连接或删除");
  return {list,sizes};
}
const labels={target:"目标",volume:"三维",nx:"北向 / 剖面",ny:"东向",nz:"垂向",mask:"地形掩膜",depth:"厚度 m",prior:"成像先验",norm:"归一化",width:"通道",kernel:"卷积核",drop:"失活率",physics:"物理权重",smooth:"平滑权重",cross:"交叉梯度",pinn:"无标签",samples:"样本数",lr:"学习率",epochs:"轮数",noise:"噪声比",mc:"随机推理次数",freeze:"冻结"};
const options={target:{grav:"重力",mag:"磁力",both:"重磁"},norm:{zscore:"标准化",minmax:"极差",symlog:"对称对数"}};
function field(parent,n,key){
  const owner=["width","kernel","drop","freeze"].includes(key)?n:plan;
  const label=el(parent,"label",labels[key]);
  const input=el(label,options[key]?"select":"input");
  if(options[key]){
    for(const [value,text] of Object.entries(options[key]))el(input,"option",text).value=value;
    input.value=owner[key];
  }else if(typeof owner[key]==="boolean"||key==="freeze"){
    input.type="checkbox";input.checked=!!owner[key];
  }else{
    input.type="number";input.step="any";input.value=owner[key];
    input.onwheel=e=>{if(e.shiftKey){e.preventDefault();input.value=+(+input.value-Math.sign(e.deltaY)*(["lr","drop","physics","smooth","cross","noise"].includes(key)?.001:1)).toFixed(6);}};
    input.onkeydown=e=>{if(e.key==="Enter")input.blur();};
    input.onblur=()=>{if(input.isConnected&&+input.value!==owner[key])input.onchange();};
  }
  input.disabled=busy;
  input.onchange=()=>edit(()=>owner[key]=options[key]?input.value:input.type==="checkbox"?input.checked:+input.value);
}
function params(n){
  return ({input:["target","mask","nx","ny","nz","depth","prior","volume"],features:["width","norm","kernel","freeze"],head:["mc","freeze"],loss:["physics","smooth","cross","pinn"],train:["epochs","lr","samples","noise"],dropout:["drop"],pool:[],upsample:[],attention:["freeze"],mlp:["width","freeze"]})[n.kind]||["width","kernel","freeze"];
}
function preview(n){
  inspect(n);
  const result=current.result;
  const slice=result?.meta.slices?.[n.id];
  if(!slice||current.signature!==JSON.stringify(plan)){
    status("先在当前方案试跑或执行 PyTorch 推理，可预览输入和网络特征。约束及训练器请看监控。");
    $("monitor").hidden=false;return;
  }
  const [start,h,w]=slice,pixels=result.values.subarray(start,start+w*h);
  const canvas=el($("inspector"),"canvas");canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext("2d"),peak=Math.max(1e-15,...pixels.map(Math.abs));
  pixels.forEach((v,i)=>{
    ctx.fillStyle="hsl("+(v>=0?12:210)+" 62% "+(96-50*Math.abs(v)/peak)+"%)";
    ctx.fillRect(i%w,Math.floor(i/w),1,1);
  });
  el($("inspector"),"small","首通道　"+w+" × "+h+"　±"+peak.toPrecision(4)+(plan.volume?"　中层":""));
  status("特征预览　红正蓝负　数值为网络内部特征");
}
function unfold(n){
  if(plan.nodes.length>28)return status("展开后超过 32 个积木");
  edit(()=>{
    const [pool,c1,c2,up]=["pool","conv","conv","upsample"].map(make);
    const base=make("conv");base.inputs=n.inputs;
    for(const a of [base,c1,c2])Object.assign(a,{kernel:n.kernel,width:n.width,freeze:n.freeze});
    pool.inputs=[base.id];c1.inputs=[pool.id];c2.inputs=[c1.id];up.inputs=[c2.id];
    n.inputs=[base.id,up.id];n.kind="merge";n.kernel=1;n.linear=true;
    plan.nodes.splice(plan.nodes.indexOf(n),0,base,pool,c1,c2,up);
  });
  status("已展开编码、下采样、卷积、上采样和跳连。修改后请重新训练，Ctrl+Z 恢复组合块。");
}
function inspect(n){
  selected=n?.id;const area=$("inspector");area.hidden=false;area.replaceChildren();
  button(area,"收起 →",()=>{area.hidden=true;render();});
  el(area,"b",n?titles[n.kind]:"方案参数");
  const keys=n?params(n):Object.keys(labels).filter(k=>!["freeze","width","kernel","drop"].includes(k));
  keys.slice(0,4).forEach(k=>field(area,n,k));
  if(keys.length>4){
    const details=el(area,"details");el(details,"summary","高级参数");
    keys.slice(4).forEach(k=>field(details,n,k));
  }
  if(n?.kind==="unet")button(area,"展开内部网络",()=>unfold(n));
  el(area,"p","按合成体中心横坐标区间隔离训练与验证。物理损失用当前观测，验证损失仅针对合成模型。");
  if(current.grid)el(area,"p",current.grid.units.join(" / ")+"　"+current.grid.grid.map(x=>x.toFixed(2)).join(" × ")+" m　"+current.grid.crs);
}
function menuAt(x,y,fill){
  const menu=$("menu");menu.replaceChildren();menu.hidden=false;fill(menu);
  menu.style.left=Math.min(x,innerWidth-menu.offsetWidth-6)+"px";menu.style.top=Math.min(y,innerHeight-menu.offsetHeight-6)+"px";
}
function remove(n,bypass=false){
  plan.nodes=plan.nodes.filter(a=>a!==n);
  plan.nodes.forEach(a=>a.inputs=a.inputs.flatMap(i=>i!==n.id?[i]:bypass?n.inputs:[]));selected=null;
}
function context(n,x,y){
  selected=n.id;
  menuAt(x,y,area=>{
    el(area,"b",titles[n.kind]);
    params(n).slice(0,3).forEach(k=>field(area,n,k));
    button(area,"展开全部参数",()=>{inspect(n);render();});
    if(n.kind==="add")button(area,"自动对齐　1×1 卷积",()=>edit(()=>{
      n.inputs=n.inputs.map(id=>{const b=make("conv");b.kernel=1;b.width=n.width;b.inputs=[id];plan.nodes.push(b);return b.id;});
    }));
    if(lane(n.kind)===2){
      button(area,"替换为"+(n.kind==="conv"?"残差块":"卷积"),()=>edit(()=>n.kind=n.kind==="conv"?"residual":"conv"));
      if(n.inputs.length===1)button(area,"旁路并移除",()=>edit(()=>remove(n,true)));
    }
    button(area,"复制副本",()=>add(n));
    button(area,"保存为我的模块",()=>{mine.push({...n,inputs:[]});localStorage.setItem("gmBlocks",JSON.stringify(mine));library();});
    button(area,"删除",()=>edit(()=>remove(n)));
  });
}
function add(n){
  edit(()=>{if(plan.nodes.length<32)plan.nodes.push({...n,id:make(n.kind).id,inputs:[],x:35,y:265});});
}
function library(){
  $("library").replaceChildren();
  const i=$("level").selectedIndex;
  const items=i===2?mine:Object.keys(titles).slice(i?7:0,i?undefined:7).map(make);
  for(const n of items)if((titles[n.kind]+n.kind).includes($("search").value))button($("library"),titles[n.kind],()=>add(n));
}
function render(){
  if(!current)return;
  const board=$("board"),w=Math.max(835,board.parentElement.clientWidth),counts=[0,0,0,0,0],positions=new Map();
  $("lanes").style.minWidth=board.style.minWidth=w===835?"835px":"";
  $("nodes").replaceChildren();$("wires").replaceChildren();
  let sizes,issue="";
  try{sizes=graph().sizes;}catch(e){issue=e.message;}
  const m=plan.nx*plan.nz*(plan.volume?plan.ny:1);
  const valid=plan.volume?info.stations:plan.target==="both"?info.gravity&&info.magnetic:plan.target==="grav"?info.gravity:info.magnetic;
  $("checks").textContent=(issue?"○ "+issue:"● 连线完整")+"　"+(valid?"● 有观测":"○ 请先导入观测")+"　约 "+Math.ceil(m*plan.nodes.reduce((s,n)=>s+(+n.width||8),0)*8*4/1048576)+" MiB 激活量";
  $("checks").className=issue||!valid?"warn":"";
  $("checks").title=$("checks").textContent;
  document.querySelectorAll("[data-run],#new,#clone,#load,#save,#more").forEach(a=>a.disabled=busy);
  $("stop").disabled=!busy;$("push").disabled=busy||!current.result||current.signature!==JSON.stringify(plan);
  plan.nodes.forEach(n=>{
    const l=lane(n.kind),idx=counts[l]++,box=el($("nodes"),"div");
    const x=Math.max(9,Math.min(w-160,n.x??((l+.5)*w/5-75))),y=n.y??(idx*157+36+(l===4?140:0));
    positions.set(n.id,{x,y,box});
    box.className="node"+(n.id===selected?" focus":"");box.tabIndex=0;box.dataset.id=n.id;
    box.style.cssText="left:"+x+"px;top:"+y+"px;--tone:"+tone[l];
    const dims=sizes?.get(n)?.join(" × ")||"待连线";
    button(box,"◎",()=>preview(n));
    el(box,"b",n.branch?(n.branch==="grav"?"重力特征":"磁力特征"):titles[n.kind]);el(box,"small",n.kind==="train"?"AdamW":n.kind==="loss"?"FP32　物理残差":dims);
    params(n).slice(0,2).forEach(k=>field(box,n,k));
    if(n.kind!=="input")el(box,"i").className="in";
    if(n.kind!=="train")el(box,"i").className="out";
    box.ondblclick=e=>{if(n.kind==="unet"&&!e.target.closest("input,button"))unfold(n);};
    box.oncontextmenu=e=>{if(e.target.matches("input,select"))return;e.preventDefault();context(n,e.clientX,e.clientY);};
    box.onpointerdown=e=>{
      if(busy||e.button||e.target.closest("input,select,button,label,.in"))return;
      selected=n.id;
      const from=e.target.matches(".out"),sx=e.clientX,sy=e.clientY;
      if(from){
        board.classList.add("linking");
        for(const [key,pos] of positions)if(compatible(n,find(key)))pos.box.querySelector(".in")?.classList.add("match");
      }
      document.onpointermove=v=>{
        if(from)return;
        box.style.left=Math.max(8,x+v.clientX-sx)+"px";box.style.top=Math.max(0,y+v.clientY-sy)+"px";
      };
      document.onpointerup=v=>{
        document.onpointermove=document.onpointerup=null;board.classList.remove("linking");
        if(from){
          const dest=find(v.target.closest(".node")?.dataset.id);
          if(compatible(n,dest))edit(()=>dest.inputs=["merge","add"].includes(dest.kind)?[...new Set([...dest.inputs,n.id])]:[n.id]);
          else render();
        }else if(Math.abs(v.clientX-sx)+Math.abs(v.clientY-sy)>3)edit(()=>{n.x=box.offsetLeft;n.y=box.offsetTop;});
        else {inspect(n);box.focus({preventScroll:true});}
      };
    };
  });
  let height=420;
  for(const n of plan.nodes){
    const b=positions.get(n.id);height=Math.max(height,b.y+165);
    for(const id of n.inputs){
      const a=positions.get(id);if(!a)continue;
      const path=document.createElementNS("http://www.w3.org/2000/svg","path");
      const x=a.x+150,y=a.y+46,z=b.y+46;
      path.setAttribute("d","M"+x+" "+y+" C"+(x+38)+" "+y+" "+(b.x-38)+" "+z+" "+b.x+" "+z);
      path.oncontextmenu=e=>{
        e.preventDefault();menuAt(e.clientX,e.clientY,area=>{
          el(area,"b",sizes?.get(find(id))?.join(" × ")||"待检查");
          if(lane(n.kind)<4&&n.kind!=="loss")button(area,"插入卷积",()=>edit(()=>{
            const node=make("conv");node.inputs=[id];n.inputs[n.inputs.indexOf(id)]=node.id;plan.nodes.push(node);
          }));
          button(area,"断开连线",()=>edit(()=>n.inputs=n.inputs.filter(x=>x!==id)));
        });
      };
      $("wires").append(path);
    }
  }
  board.style.minHeight=height+"px";
  if(!$("inspector").hidden)inspect(find(selected));
}
function monitor(){
  const history=current.history.slice(-5000),plot=$("plot");plot.replaceChildren();
  const fields=["loss","data","physics","cross","val"],colors=["#327ca8","#528776","#c58336","#a55e85","#8686c7"];
  $("metrics").replaceChildren();
  const log=v=>Math.log10(Math.max(v,1e-10));
  const vals=history.flatMap(h=>fields.filter(k=>h[k]>0).map(k=>log(h[k])));
  const lo=Math.min(...vals,0),hi=Math.max(...vals,0);
  fields.forEach((k,i)=>{
    el($("metrics"),"span",["总损失  ","模型  ","物理  ","交叉  ","验证  "][i]).style.color=colors[i];
    const line=document.createElementNS("http://www.w3.org/2000/svg","polyline");
    line.style.cssText="stroke:"+colors[i]+";stroke-width:2;fill:none";
    line.setAttribute("points",history.map((r,j)=>[j*490/Math.max(1,history.length-1),130-124*(log(r[k])-lo)/(hi-lo||1)].join(",")).join(" "));
    if(history.some(r=>r[k]>0))plot.append(line);
    if(i===0&&history.length){
      for(const [y,text] of [[15,hi.toFixed(1)],[128,lo.toFixed(1)],[150,"轮次 "+history[0].epoch+" – "+history.at(-1).epoch]]){
        const t=document.createElementNS("http://www.w3.org/2000/svg","text");
        t.setAttribute("x",y===150?180:-45);t.setAttribute("y",y);t.setAttribute("fill","currentColor");t.textContent=text;plot.append(t);
      }
    }
  });
  $("compare").replaceChildren();
  for(const t of tabs)if(t.result){
    const area=el($("compare"),"div"),{meta,values,config}=t.result;
    el(area,"b",config.name+"　"+meta.seconds.toFixed(1)+" s");
    const {nx,ny,nz}=config,volume=config.volume,sy=volume?ny:nz,m=nx*sy*(volume?nz:1);
    const canvas=el(area,"canvas");canvas.width=nx;canvas.height=sy;
    const ctx=canvas.getContext("2d"),select=el(area,"select");
    t.grid.channels.forEach((k,i)=>el(select,"option",k+" RMSE "+meta.errors[i].toPrecision(3)));
    if(meta.uncertainty)t.grid.channels.forEach(k=>el(select,"option",k+" 标准差"));
    const slider=el(area,"input");slider.type="range";slider.min=0;slider.max=nz-1;slider.value=0;slider.hidden=!volume;
    function draw(){
      const c=t.grid.channels.length,i=select.selectedIndex;
      const start=(i<c?0:c*(m+t.grid.n))+(i%c)*m+(volume?slider.value*nx*sy:0);
      const pixels=values.subarray(start,start+nx*sy),max=Math.max(1e-15,...pixels.map(Math.abs));
      pixels.forEach((v,j)=>{
        ctx.fillStyle="hsl("+(v>0?12:210)+" 65% "+(97-55*Math.abs(v)/max)+"%)";ctx.fillRect(j%nx,Math.floor(j/nx),1,1);
      });
      canvas.title="切片 "+(+slider.value+1)+"　色阶 ±"+max.toPrecision(4);
    }
    select.onchange=slider.oninput=draw;draw();
  }
}
function run(task){
  if(busy)return;
  try{
    const {list}=graph();
    if(plan.nodes.some(n=>n.branch)&&plan.target!=="both")throw Error("分场特征需使用重磁联合通道");
    if(plan.mc>1&&!list.some(n=>n.kind==="dropout"))throw Error("随机推理需要随机失活积木");
    if(task==="scan"){
      if(tabs.length>9)throw Error("扫描需要 3 个空余标签");
      queue=[.5,1,2].map(f=>({...structuredClone(plan),lr:Math.min(.1,plan.lr*f),name:"学习率 "+Math.min(.1,plan.lr*f)}));
      addTab(queue.shift());return run("trial");
    }
    current.task=task;
    if(!["infer","resume","export","batch","onnx"].includes(task))current.history=[];current.result=null;busy=true;
    $("monitor").hidden=false;status("正在检查当前工区…");render();monitor();
    post("run",{slot:current.slot,task,plan:{...plan,nodes:list}});
  }catch(e){busy=false;status(e.message);}
}
const save=name=>post("save",{slot:current.slot,name,plan:{plan,slot:current.slot,grid:current.grid}});
host.addEventListener("message",({data:d})=>{
  if(d.event==="ready"){
    info=d;$("line").textContent=d.line;$("hint").textContent=d.crs+"　"+(d.gravity?"重力已就绪  ":"")+(d.magnetic?"磁力已就绪  ":"")+"平面测点 "+d.stations+"　请先在主窗口导入相应观测";
    return;
  }
  if(d.event==="load"){
    try{const p=d.plan;addTab(p.plan,p.slot);current.grid=p.grid;}catch(e){status(e.message);}
  }
  if(d.event==="grid")current.grid=d;
  if(d.event==="error"||d.event==="samples"){
    queue=[];busy=false;render();status(d.message||"已生成 "+d.size+" 个样本");
    if(d.event==="samples")save("samples.gmdata");
  }
  if(d.event==="status")status(d.text);
  if(d.event==="epoch"){
    current.history.push(d);status("第 "+d.epoch+" 轮　Loss "+d.loss.toPrecision(5)+"　验证 "+d.val.toPrecision(4)+"　"+(d.memory?d.memory.toFixed(0)+" MiB":"CPU"));
    if(current.history.length<30||current.history.length%10===0)monitor();
  }
});
host.addEventListener("sharedbufferreceived",e=>{
  const buf=e.getBuffer();
  try{
    current.result={meta:e.additionalData.dlOutput,values:new Float64Array(buf).slice(),config:structuredClone(plan)};
    current.signature=JSON.stringify(plan);busy=false;render();monitor();
    status("已完成　"+current.result.meta.epoch+" 轮　结果可推回独立测线");
    if(current.result.meta.batch.length)status("已完成 "+(1+current.result.meta.batch.length)+" 条剖面，当前预览第一条。推回将同时新增全部结果。");
    if(queue.length){addTab(queue.shift());run("trial");return;}
    if(current.task==="export")save("network.onnx");
  }finally{host.releaseBuffer(buf);}
});
for(const [i,title] of scenes.entries()){
  const card=button($("cards"),"",()=>create(i));
  card.innerHTML='<svg viewBox="0 0 160 75"><path d="M5 36 H155"/>'+tone.map((color,j)=>'<rect x="'+(j*32+3)+'" y="'+(i===4?28:14+Math.abs(i-j)*4)+'" width="24" height="'+(i===4?16:44-Math.abs(i-j)*8)+'" rx="4" fill="'+color+'"/>').join("")+'</svg>';
  el(card,"b",title);el(card,"small",["剖面　U-Net","平面观测　3D","双物性　交叉梯度","坐标编码　PINN","自行连接模块"][i]);
}
stages.forEach(s=>el($("lanes"),"span",s));
$("start").oncancel=e=>{if(!current)e.preventDefault();};
$("start").showModal();post("ready");library();
$("level").onchange=$("search").oninput=library;
$("new").onclick=()=>$("start").showModal();
$("clone").onclick=()=>addTab({...structuredClone(plan),name:plan.name+" 副本"});
$("save").onclick=()=>save("plan.gmnet.json");$("load").onclick=()=>post("load");
$("settings").onclick=()=>{if(current){inspect();render();}};
$("toggle").onclick=()=>$("monitor").hidden=!$("monitor").hidden;
$("stop").onclick=()=>post("cancel");$("push").onclick=()=>post("push",{slot:current.slot,ticket:current.result.meta.ticket});
for(const b of document.querySelectorAll("[data-run]"))b.onclick=()=>run(b.dataset.run);
$("more").onchange=e=>{
  const v=e.target.value;e.target.value="";
  if(v==="import")post("import",{slot:current.slot});
  else if(v.includes("."))save(v);else if(v)run(v);
};
document.addEventListener("click",e=>{if(!e.target.closest("#menu")||e.target.matches("button"))$("menu").hidden=true;});
document.onkeydown=e=>{
  if(e.key==="Escape")$("menu").hidden=true;
  if(busy||!current||e.target.matches("input,select"))return;
  if(e.ctrlKey&&["z","y"].includes(e.key))historyStep(e.key==="z"?"undo":"redo");
  if(e.key==="Delete"&&find(selected))edit(()=>remove(find(selected)));
  if(e.key==="F10"&&e.shiftKey&&find(selected)){e.preventDefault();context(find(selected),250,150);}
};
new ResizeObserver(()=>render()).observe($("board").parentElement);
window.onresize=()=>render();
