"use strict";
const $=id=>document.getElementById(id)||toolElement(id),host=chrome.webview,post=(type,extra={})=>host.postMessage({type,...extra});
const titles={gru:"GRU 序列",lstm:"LSTM 序列",unet2:"双层 U-Net",channelnorm:"通道 LayerNorm",elu:"ELU",tanh:"Tanh",sigmoid:"Sigmoid",mish:"Mish",softplus:"Softplus",relu:"ReLU",gelu:"GELU",leakyrelu:"Leaky ReLU",maxpool:"最大池化",transpose:"转置卷积",custom:"Python 层",linearconv:"线性卷积",groupnorm:"分组归一化",silu:"SiLU",input:"观测输入",features:"特征提取",cont:"多尺度延拓",deriv:"空间导数",unet:"U-Net 编解码",residual:"残差特征",head:"物性输出",loss:"物理约束",train:"训练器",conv:"卷积",attention:"通道注意力",aspp:"多尺度空洞卷积",patch:"分块令牌",gate:"门控融合",dropout:"随机失活",mlp:"坐标感知机",merge:"拼接融合",add:"相加融合",pool:"平均池化",upsample:"上采样",group:"自定义子图"};
const portLabels={profile:"1D 剖面",grid:"2D 网格",volume:"3D 体元",mask:"掩膜",operator:"物理算子",loss:"损失/目标"};
const standardKinds=["input","features","cont","deriv","unet","residual","head","loss","train"];
const stages=["① 数据输入","② 特征提取","③ 网络主干","④ 输出与约束","⑤ 训练评估"];
const tone=["#45769b","#518b87","#627399","#b47e34","#287367"];
const lane=k=>({input:0,features:1,cont:1,deriv:1,head:3,loss:3,train:4})[k]??2;
const scenes=["剖面快速反演","三维体元成像","重磁联合反演","无标签物理反演","空白画布","双层 U-Net","ResNet","GRU 序列","LSTM 序列","通道注意力"];
const tabs=[];
let mine=[];
try{const saved=JSON.parse(localStorage.getItem("gmBlocks")||"[]");if(Array.isArray(saved))mine=saved.filter(n=>n&&typeof n==="object"&&Object.hasOwn(titles,n.kind));}catch{}
const modelSig=p=>JSON.stringify({...p,name:undefined},(key,v)=>["x","y"].includes(key)?undefined:v);
let current,plan,selected,busy=false,info={},baseline=null,envInfo=null,queue=[],searchResults=[],inSearch=false,selectedSet=new Set(),lastErr=null;
function activeGroup(){
  let list=plan.nodes,grp=null;
  for(const id of current?.scope||[]){
    grp=list.find(a=>a.id===id&&a.kind==="group");
    if(!grp){current.scope=[];return null;}
    list=grp.sub.nodes;
  }
  return grp;
}
function activeList(){const g=activeGroup();return g?g.sub.nodes:plan.nodes;}
function portType(n,dir){
  const data=plan?.volume?"volume":"profile";
  if(!n)return data;
  if(n.kind==="train")return dir==="in"?"loss":null;
  if(n.kind==="loss")return dir==="in"?data:"loss";
  if(n.kind==="input")return dir==="out"?data:null;
  return data;
}
function flattenPlan(p){
  const flat=[],origin=new Map(),originPath=new Map();
  let seq=0;
  const expand=(list,ext,depth,rootId,scopePath)=>{
    if(depth>4)throw Error("子图嵌套超过 4 层");
    const local=new Map();
    const pending=[];
    for(const n of list){
      if(n.kind!=="group"){
        const id="f"+(seq++);
        local.set(n.id,id);
        pending.push({kind:"leaf",node:n,id});
      }else{
        pending.push({kind:"group",node:n});
      }
    }
    const groups=pending.filter(e=>e.kind==="group");
    for(let pass=0;pass<=groups.length&&groups.length;pass++){
      const next=[];
      let progressed=false;
      for(const item of groups){
        const n=item.node,rId=rootId||n.id,curPath=[...scopePath,n.id];
        const rawIns=n.inputs||[];
        const resolved=[];
        let ready=true;
        for(const sid of rawIns){
          if(ext.has(sid))resolved.push(ext.get(sid));
          else if(local.has(sid))resolved.push(local.get(sid));
          else{ready=false;break;}
        }
        if(!ready){next.push(item);continue;}
        const sub=n.sub||{};
        if(!Array.isArray(sub.nodes)||!sub.nodes.length)throw Object.assign(Error((n.label||"子图")+" 内部为空"),{nodeId:rId,path:scopePath});
        const subExt=new Map(resolved.map((v,i)=>["__in"+i,v]));
        const subMap=expand(sub.nodes,subExt,depth+1,rId,curPath);
        const exit=subMap.get(sub.exit||sub.nodes.at(-1).id);
        if(!exit)throw Object.assign(Error((n.label||"子图")+" 出口无效"),{nodeId:rId,path:scopePath});
        local.set(n.id,exit);
        progressed=true;
      }
      if(next.length&&!progressed){
        const n=next[0].node;
        throw Object.assign(Error((n.label||titles[n.kind])+" 连线引用缺失或形成循环"),{nodeId:rootId||n.id,path:scopePath});
      }
      groups.splice(0,groups.length,...next);
    }
    for(const item of pending){
      if(item.kind!=="leaf")continue;
      const n=item.node,rId=rootId||n.id;
      const ins=(n.inputs||[]).map(sid=>ext.has(sid)?ext.get(sid):local.get(sid));
      if(ins.some(x=>!x))throw Object.assign(Error((n.label||titles[n.kind])+" 连线引用缺失"),{nodeId:rId,path:scopePath});
      flat.push({...n,id:item.id,inputs:ins});
      origin.set(item.id,rId);
      originPath.set(item.id,[...scopePath,n.id]);
      if(flat.length>64)throw Error("展开后积木超过 64 个");
    }
    return local;
  };
  expand(p.nodes,new Map(),0,null,[]);
  return {nodes:flat,origin,originPath};
}
function estimateBudget(){
  if(!plan)return null;
  const dims=plan.volume?3:2,c=plan.target==="both"?2:1,m=plan.nx*plan.nz*(plan.volume?plan.ny:1);
  const mode=plan.outputMode||"scalar",ftgIn=!!plan.ftgInput,hetero=!!plan.heteroscedastic;
  const outC=mode==="mvi"?3:mode==="interface"?1:c,headOut=outC*(hetero?2:1);
  const n=current?.grid?.n||(plan.volume?(info.stations||plan.nx*plan.ny):Math.max(16,plan.nx*2));
  const matrixFree=(n*m>4000000)||(m>32768);
  const inCh=outC*(plan.prior?2:1)+(plan.seismicInput?4:0)+(ftgIn?6:0)+(dims===3?7:5),sizes=new Map();
  let params=0,flatMid=null;
  try{
    const {list}=graph();
    flatMid=list.slice(1,-2);
    sizes.set(list[0].id,inCh);
    for(const node of flatMid){
      const k=node.kind,ch=node.inputs.map(id=>sizes.get(id)||8);
      let ci=k==="add"?ch[0]:ch.reduce((a,b)=>a+b,0);
      if(node.branch)ci-=1+Number(!!plan.prior);
      const w=+node.width||8,ks=+node.kernel||3,kern=ks**dims,cp=(a,b,kk=kern)=>a*b*kk+b;
      let p=0,out=w;
      if(k==="custom"){p=0;out=ci;}
      else if(k==="gru"||k==="lstm"){p=(k==="gru"?3:4)*w*(ci+w+2);out=w;}
      else if(k==="unet2"){p=cp(ci,w)+2*cp(w,w)+2*cp(2*w,w,1);out=w;}
      else if(k==="channelnorm"||k==="groupnorm"){p=2*ci;out=ci;}
      else if(k==="silu"||(k==="add"&&node.pure)){p=0;out=ci;}
      else if(["residual","unet","aspp"].includes(k)){p=cp(ci,w)+cp(w,w)*2+(k==="unet"?cp(w*2,w,1):0);}
      else if(["cont","deriv"].includes(k))p=cp(ci*3,w,1);
      else if(k==="patch")p=cp(ci,w,2**dims);
      else if(k==="gate")p=cp(ci,w)+cp(ci,w,1);
      else if(k==="merge"&&node.linear)p=cp(ci,w,1);
      else if(k==="attention"){p=cp(ci,ci,1);out=ci;}
      else if(k==="transpose")p=cp(ci,w,2**dims);
      else if(["elu","mish","sigmoid","softplus","tanh","dropout","pool","upsample","relu","gelu","leakyrelu","maxpool"].includes(k))out=ci;
      else if(k==="head"){p=cp(ci,headOut,1);out=headOut;}
      else if(k==="mlp")p=cp(ci,w,1)+cp(w,w,1);
      else p=cp(ci,w);
      params+=p;sizes.set(node.id,out);
    }
  }catch{}
  const samples=plan.lineSplit?.length||Math.max(0,+plan.samples||0),batch=plan.lineSplit?1:Math.min(Math.max(1,Math.floor(samples*.75)),8);
  const widths=(flatMid||plan.nodes.slice(1,-2)).reduce((s,node)=>s+(+node.width||8),0);
  const paramsB=params*4,optB=paramsB*3,actB=m*Math.max(widths,inCh)*batch*8;
  const matCh=mode==="mvi"?3:c;
  const matF64=matrixFree?0:(matCh*n*m*8+(ftgIn?6*n*m*8:0)),matF32=matrixFree?0:(matCh*n*m*4+(ftgIn?6*n*m*4:0));
  const sampB=samples*(outC*m*4+(c+(ftgIn?6:0))*n*8+inCh*m*4);
  const useCuda=!!envInfo?.packages?.torch?.cudaAvailable;
  const hostPeakB=matF64+matF32+sampB+paramsB+optB+actB;
  const devPeakB=useCuda?matF32+paramsB+optB+actB+batch*inCh*m*4:0;
  const hostFree=envInfo?.ram?.freeMiB||null;
  const devFree=useCuda?(envInfo?.gpu?.torchFreeMiB??envInfo?.gpu?.freeMiB??null):null;
  const mb=b=>+(b/1048576).toFixed(1),advice=[];
  if(matrixFree)advice.push("已自动切换无矩阵模式（matrixMiB = 0）");
  if(sampB/1048576>256)advice.push("样本缓存偏大，建议减少样本数");
  if(actB/1048576>256)advice.push("激活占用偏大，建议降低通道宽度");
  const overHost=!!(hostFree&&mb(hostPeakB)>hostFree*.85);
  const overDev=!!(useCuda&&devFree&&mb(devPeakB)>devFree*.85);
  if(overHost)advice.push("主机内存紧张，请缩小网格、样本数或通道");
  if(overDev)advice.push("显存紧张，建议缩小网格/通道或切回 CPU");
  return {params,paramsMiB:mb(paramsB),optimizerMiB:mb(optB),activationMiB:mb(actB),matrixMiB:mb(matF64+matF32),
    samplesMiB:mb(sampB),hostPeakMiB:mb(hostPeakB),devicePeakMiB:mb(devPeakB),hostFreeMiB:hostFree,deviceFreeMiB:devFree,
    matrixFree,overBudget:overHost||overDev,advice,exact:!!current?.grid?.n};
}
function renderBudgetBar(){
  const bar=$("budgetBar"),b=current?.budget||estimateBudget();
  if(!bar||!b){if(bar)bar.textContent="";return;}
  const last=current?.history?.at(-1);
  const live=last?" · 实测 RSS "+(last.ramMiB?last.ramMiB.toFixed(0)+" MiB":"—")+(last.memory?" / 峰值显存 "+last.memory.toFixed(0)+" MiB":""):"";
  bar.textContent="参数 "+b.paramsMiB+" · 优化器 "+b.optimizerMiB+" · 激活 "+b.activationMiB+" · 物理矩阵 "+b.matrixMiB+" · 样本 "+b.samplesMiB+" · 张量增量峰值 "+b.hostPeakMiB+" MiB"+(b.devicePeakMiB?" (GPU "+b.devicePeakMiB+" MiB)":"")+live+(b.advice?.length?" · 建议："+b.advice[0]:"");
  bar.className=b.overBudget||b.advice?.length?"warn":"";
  bar.title=b.advice?.join("\n")||bar.textContent;
}
function renderEnv(){
  const sum=$("envSummary"),tbl=$("envTable"),caps=$("envCaps"),btn=$("envBtn");
  if(!envInfo){sum.textContent="正在检测…";return;}
  if(envInfo.python?.path&&Array.from($("condaPaths").options).some(o=>o.value===envInfo.python.path))$("condaPaths").value=envInfo.python.path;
  const srcMap={custom:"自定义","auto-fallback":"自定义失效，已回退自动发现",auto:"自动发现",missing:"未找到"};
  const okCls=v=>v?"ok":"bad";
  sum.textContent=envInfo.summary||"";
  sum.className=envInfo.ok&&["ready-cuda","ready-cpu"].includes(envInfo.diagnosis)?"ok":"warn";
  btn.textContent=envInfo.packages?.torch?.cudaAvailable?"环境 · CUDA":envInfo.capabilities?.train?"环境 · CPU":"环境 · 缺依赖";
  btn.classList.toggle("warn",!envInfo.capabilities?.train||envInfo.source==="auto-fallback");
  tbl.replaceChildren();
  const row=(k,v,cls="")=>{const tr=el(tbl,"tr");el(tr,"th",k);el(tr,"td",v).className=cls;};
  row("解释器来源",srcMap[envInfo.source]||envInfo.source||"—",envInfo.source==="auto-fallback"?"warn":"");
  if(envInfo.missingPython)row("失效路径",envInfo.missingPython,"warn");
  if(envInfo.python)row("Python",envInfo.python.path+" ("+envInfo.python.version+(envInfo.python.isolated?" · 隔离":"")+")");
  const pkgs=envInfo.packages||{};
  for(const [k,label] of [["numpy","NumPy"],["torch","PyTorch"],["onnxruntime","ONNX Runtime"],["onnx","ONNX 导出"]]){
    const p=pkgs[k];
    if(!p)continue;
    let txt=p.installed?p.version:"未安装";
    if(k==="torch"&&p.installed)txt+=" ("+(p.cudaAvailable?"CUDA "+p.cudaBuilt:p.build==="cpu"?"CPU 版":"CUDA 不可用")+")";
    if(k==="onnxruntime"&&p.installed&&p.providers?.length)txt+=" · "+p.providers.join(", ");
    row(label,txt,okCls(p.installed));
  }
  const g=envInfo.gpu||{};
  row("NVIDIA 驱动 / 显卡",g.driverPresent?g.name+" · 驱动 "+g.driverVersion+" · "+Math.round(g.freeMiB)+"/"+Math.round(g.totalMiB)+" MiB 可用":"未检测到",g.driverPresent?"ok":"");
  if(g.torchTotalMiB!=null)row("PyTorch 实测显存",Math.round(g.torchFreeMiB)+" / "+Math.round(g.torchTotalMiB)+" MiB 可用","ok");
  if(envInfo.ram)row("系统内存",Math.round(envInfo.ram.freeMiB)+" / "+Math.round(envInfo.ram.totalMiB)+" MiB 可用");
  caps.replaceChildren();
  if(envInfo.capabilities){
    const c=envInfo.capabilities;
    for(const [label,ok] of [["训练",c.train],["ONNX 推理",c.onnxInfer],["ONNX 导出",c.onnxExport]])
      el(caps,"b",(ok?"● ":"○ ")+label).className=okCls(ok);
  }
  renderBudgetBar();
}
const NODE_W=176;
function dlLang(){return typeof gwLoadSettings==="function"?gwLoadSettings().lang:"zh-CN";}
function dlTr(s){return typeof gwTr==="function"?gwTr(s,dlLang()):s;}
function applyDlSettings(patch=null){
  const s=patch&&typeof gwSaveSettings==="function"?gwSaveSettings(patch):(typeof gwLoadSettings==="function"?gwLoadSettings():{theme:localStorage.getItem("scheme")==="night"?"dark":"light",lang:"zh-CN"});
  document.body.classList.toggle("night",s.theme==="dark");
  document.documentElement.style.setProperty("--gw-ui-font",s.fontSize+"px");
  document.documentElement.lang=s.lang==="en-US"?"en":"zh-CN";
  document.title=s.lang==="en-US"?"Deep Learning Inversion":"深度学习反演";
  if(typeof gwTranslateDom==="function")gwTranslateDom(s.lang,document.body);
  if(current){render();monitor();if(!$("inspector").hidden)inspect(find(selected));}
  const st=$("status");if(st?.dataset?.gwRaw)st.textContent=dlTr(st.dataset.gwRaw);
  library();
}
if((typeof gwLoadSettings==="function"?gwLoadSettings().theme:(localStorage.getItem("scheme")==="night"?"dark":"light"))==="dark")document.body.classList.add("night");
function el(parent,tag,text,click){
  const item=document.createElement(tag);
  if(text!=null)item.textContent=text;
  if(click)item.onclick=click;
  parent.append(item);return item;
}
const button=(parent,title,fn)=>el(parent,"button",title,fn);
const status=text=>{const s=$("status");s.dataset.gwRaw=text;s.textContent=dlTr(text);};
const find=id=>activeList().find(a=>a.id===id);
const findGlobal=id=>plan.nodes.find(a=>a.id===id);
const make=kind=>({kind,id:"b"+crypto.randomUUID().replaceAll("-",""),inputs:[],width:8,kernel:3,drop:.15,...(kind==="groupnorm"?{groups:1}:{})});
function create(index){
  const volume=index===1,pinn=index===3;
  const p={name:scenes[index],volume,pinn,prior:false,mask:!volume,target:index===2?"both":info.gravity?"grav":"mag",
    outputMode:"scalar",ftgInput:false,seismicInput:false,contrast:400,heteroscedastic:false,useBoreholes:false,
    nx:volume?12:32,ny:12,nz:volume?8:16,depth:300,epochs:30,seed:2718,accumulate:1,samples:32,lr:.002,optimizer:"adamw",scheduler:"none",amp:false,patience:0,noise:.02,physics:pinn?1:.1,smooth:.01,cross:.1,mc:1,norm:"zscore",nodes:[]};
  if(index!==4){
    const blocks=[["unet2"],["residual","residual"],["gru","channelnorm"],["lstm","channelnorm"],["residual","attention","gate"]][index-5]||[pinn?"mlp":"unet"];
    for(const k of ["input","features",...blocks,"dropout","head","loss","train"]){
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
function validateNodeList(nodes,depth=0){
  if(depth>4)throw Error("子图嵌套超过 4 层");
  if(!Array.isArray(nodes)||nodes.length>32)throw Error("无效的网络方案");
  if(depth>0&&!nodes.length)throw Error("子图内部为空");
  const seen=new Set();
  for(const n of nodes){
    if(!n||!Object.hasOwn(titles,n.kind)||!/^\w{1,64}$/.test(n.id)||!Array.isArray(n.inputs)||(n.branch!=null&&!["grav","mag"].includes(n.branch))||(n.x!=null&&!Number.isFinite(n.x))||(n.y!=null&&!Number.isFinite(n.y)))throw Error("无效的网络方案");
    if(seen.has(n.id))throw Error("积木编号重复");
    seen.add(n.id);
    if(n.kind==="group"){
      if(!n.sub||typeof n.sub!=="object"||!Array.isArray(n.sub.nodes)||!n.sub.nodes.length)throw Error((n.label||"子图")+" 结构无效或内部为空");
      validateNodeList(n.sub.nodes,depth+1);
    }
  }
}
function addTab(p,slot=crypto.randomUUID()){
  if(busy)return;
  const opened=tabs.find(t=>t.slot===slot);if(opened)return activate(opened);
  if(tabs.length>=12)return status("最多打开 12 个方案");
  if(!p||typeof p!=="object"||typeof p.name!=="string")throw Error("无效的网络方案");
  validateNodeList(p.nodes,0);
  if(p.norm!=null&&!["zscore","minmax","symlog"].includes(p.norm))throw Error("归一化参数无效");
  if(p.outputMode!=null&&!["scalar","mvi","interface"].includes(p.outputMode))throw Error("输出模式无效");
  if(p.seed!==undefined&&(!Number.isInteger(p.seed)||p.seed<0||p.seed>2147483647))throw Error("训练随机种子须为 0 至 2147483647 的整数");
  if(p.accumulate!=null&&(!Number.isInteger(p.accumulate)||p.accumulate<1||p.accumulate>16))throw Error("梯度累积次数应为 1–16 的整数");
  if(p.optimizer!=null&&!["adamw","adam","sgd","rmsprop","adagrad","adamax","radam","nadam","adadelta","asgd","rprop"].includes(p.optimizer))throw Error("优化器参数无效");
  if(p.dataLoss!=null&&!Object.hasOwn(options.dataLoss,p.dataLoss))throw Error("不支持的监督损失");
  if(p.lossScale!=null&&(!Number.isFinite(p.lossScale)||p.lossScale<.001||p.lossScale>100))throw Error("损失阈值超出范围");
  if(p.scheduler!=null&&!["none","cosine","plateau","step","exponential","warmup","restart"].includes(p.scheduler))throw Error("学习率调度参数无效");
  if(p.patience!=null&&(typeof p.patience==="boolean"||p.patience===""||Array.isArray(p.patience)||!Number.isInteger(+p.patience)||+p.patience<0||+p.patience>500))throw Error("早停容忍轮数应为 0–500 的整数");
  if(["nx","ny","nz","depth","contrast","epochs","samples","lr","noise","physics","smooth","cross","mc"].some(k=>p[k]!=null&&(typeof p[k]==="boolean"||p[k]===""||Array.isArray(p[k])||!Number.isFinite(+p[k]))))throw Error("方案数值参数无效");
  if(p.contrast!=null&&+p.contrast===0)throw Error("界面物性差不得为 0");
  const t={slot,plan:p,saved:JSON.stringify(p),undo:[],redo:[],history:[],scope:[]};
  tabs.push(t);$("start").close();activate(t);
}
function activate(t){
  if(busy)return;
  current=t;comparePair=[];plan=t.plan;applyZoom(t.zoom||1);current.scope=current.scope||[];selected=null;selectedSet.clear();$("inspector").hidden=true;
  $("tabs").replaceChildren();
  tabs.forEach((item,i)=>button($("tabs"),(i+1)+" "+item.plan.name,()=>activate(item)).classList.toggle("selected",item===t));
  render();monitor();status("点击积木查看属性，右键编辑结构，拖动圆点连接端口");
}
function edit(fn){
  if(!current||busy)return;
  current.undo.push(structuredClone(plan));if(current.undo.length>80)current.undo.shift();
  current.redo=[];current.budget=null;fn();render();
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
  const mode=plan.outputMode||"scalar",ftgIn=!!plan.ftgInput,hetero=!!plan.heteroscedastic;
  if(plan.seismicInput&&(plan.volume||!plan.pinn||ftgIn))throw Error("地震特征只用于单测线二维无标签物理反演");
  if(mode==="mvi"){
    if(!plan.volume)throw Error("三分量磁化矢量 (MVI) 仅支持三维体元模式");
    if(plan.target!=="mag")throw Error("三分量磁化矢量 (MVI) 仅支持纯磁力通道");
    if(plan.prior)throw Error("三分量磁化矢量 (MVI) 暂不支持标量先验");
  }
  if(mode==="interface"){
    if(!["grav","mag"].includes(plan.target))throw Error("界面深度模式仅支持单一重力或磁力通道");
    if(typeof plan.contrast==="boolean"||!Number.isFinite(+(plan.contrast??400))||+(plan.contrast??400)===0)throw Error("界面深度模式需要非零物性差");
    if(plan.useBoreholes)throw Error("界面深度模式暂不支持体元硬约束");
  }
  if(ftgIn){
    if(!plan.volume)throw Error("FTG 六分量输入仅支持三维体元模式");
    if(!["grav","both"].includes(plan.target))throw Error("FTG 六分量输入需要启用重力通道");
  }
  const outC=mode==="mvi"?3:mode==="interface"?1:(plan.target==="both"?2:1);
  const headOut=outC*(hetero?2:1);
  const inCh=outC*(plan.prior?2:1)+(plan.seismicInput?4:0)+(ftgIn?6:0)+(plan.volume?7:5);
  const {nodes:flat,origin,originPath}=flattenPlan(plan);
  const byId=new Map(flat.map(n=>[n.id,n]));
  const list=[],visiting=new Set(),sizes=new Map();
  const visit=n=>{
    if(list.includes(n))return;
    const rid=origin.get(n.id),npath=originPath.get(n.id)||[rid];
    if(visiting.has(n))throw Object.assign(Error("存在循环连线"),{nodeId:rid,path:npath});
    visiting.add(n);
    const merge=["add","merge"].includes(n.kind);
    if(merge?n.inputs.length<2||n.inputs.length>4:n.inputs.length!==Number(n.kind!=="input"))throw Object.assign(Error(titles[n.kind]+"　请检查输入数"),{nodeId:rid,path:npath});
    const parents=n.inputs.map(id=>byId.get(id));
    parents.forEach(a=>{if(!a||!compatible(a,n))throw Object.assign(Error("端口类型不兼容"),{nodeId:rid,path:npath});visit(a);});
    let [w,...shape]=sizes.get(parents[0])||[inCh,plan.nz,...(plan.volume?[plan.ny]:[]),plan.nx];
    if(n.kind==="add"&&parents.some(a=>sizes.get(a)[0]!==w))throw Object.assign(Error("相加通道不匹配，可点击「一键对齐」"),{nodeId:rid,path:npath,align:true});
    if(n.kind==="unet2"&&Math.min(...shape)<4)throw Error("双层 U-Net 每轴至少四格");
    if(["pool","maxpool","unet","patch"].includes(n.kind)&&Math.min(...shape)<2)throw Object.assign(Error("下采样或分块尺寸不足"),{nodeId:rid,path:npath});
    if(n.kind==="pool"||n.kind==="maxpool")shape=shape.map(v=>Math.floor(v/2));
    if(n.kind==="upsample"||n.kind==="transpose"){
      shape=shape.map(v=>v*2);
      const limit=[plan.nz,...(plan.volume?[plan.ny]:[]),plan.nx];
      if(shape.some((v,i)=>v>limit[i]))throw Object.assign(Error("上采样前请先下采样"),{nodeId:rid,path:npath});
    }
    if(n.kind==="groupnorm"&&(!Number.isInteger(n.groups)||n.groups<1||w%n.groups))throw Object.assign(Error("归一化分组必须整除通道数"),{nodeId:rid,path:npath});
    if(["gru","lstm","unet2","features","cont","deriv","conv","linearconv","transpose","mlp","aspp","patch","gate","residual","unet","merge","add"].includes(n.kind)&&!(n.kind==="add"&&n.pure))w=n.width;
    if(n.kind==="head")w=headOut;
    sizes.set(n,[w,...shape]);list.push(n);visiting.delete(n);
  };
  for(const k of ["input","head","loss","train"])if(flat.filter(n=>n.kind===k).length!==1)throw Error("需要一个"+titles[k]);
  visit(flat.find(n=>n.kind==="train"));
  if(list.length!==flat.length){
    const orphan=flat.find(n=>!list.includes(n));
    throw Object.assign(Error("有孤立节点，请连接或删除"),{nodeId:origin.get(orphan.id),path:originPath.get(orphan.id)});
  }
  const topSizes=new Map();
  for(const [node,shp] of sizes){const oid=origin.get(node.id);if(oid)topSizes.set(oid,shp);}
  return {list,sizes:topSizes,origin,originPath};
}
const labels={seed:"训练随机种子",accumulate:"梯度累积次数 1–16",groups:"分组数",target:"目标",outputMode:"输出模式",seismicInput:"地震振幅、层位、断层与覆盖（二维无标签）",ftgInput:"FTG 六分量输入",contrast:"界面物性差",heteroscedastic:"异方差输出 (μ,σ²)",useBoreholes:"直孔硬约束",volume:"三维",nx:"北向 / 剖面",ny:"东向",nz:"垂向",mask:"地形掩膜",depth:"厚度 m",prior:"成像先验",norm:"归一化",width:"通道",kernel:"卷积核",drop:"失活率",physics:"物理权重",smooth:"平滑权重",cross:"交叉梯度",pinn:"无标签",samples:"样本数",lr:"学习率",dataLoss:"监督损失",lossScale:"损失阈值 δ / β",optimizer:"优化器",scheduler:"学习率调度",amp:"CUDA 混合精度",patience:"早停容忍",epochs:"轮数",noise:"噪声比",mc:"MC 随机推理",freeze:"冻结"};
const options={target:{grav:"重力",mag:"磁力",both:"重磁"},outputMode:{scalar:"标量物性",mvi:"磁化矢量 (MVI)",interface:"界面深度"},norm:{zscore:"标准化",minmax:"极差",symlog:"对称对数"},optimizer:{adamw:"AdamW",adam:"Adam",sgd:"SGD 动量",rmsprop:"RMSprop",adagrad:"Adagrad",adamax:"Adamax",radam:"RAdam",nadam:"NAdam",adadelta:"Adadelta",asgd:"ASGD",rprop:"Rprop"},dataLoss:{mse:"MSE",mae:"MAE",huber:"Huber",smooth_l1:"Smooth L1"},scheduler:{none:"常量",cosine:"余弦退火",plateau:"平台衰减",step:"StepLR · 10 轮 × 0.5",exponential:"指数衰减 × 0.95",warmup:"线性预热 · 5 轮",restart:"余弦重启 · 10 轮"}};
function field(parent,n,key){
  const owner=["width","kernel","drop","freeze","groups"].includes(key)?n:plan;
  const label=el(parent,"label",labels[key]);
  const input=el(label,options[key]?"select":"input");
  if(options[key]){
    for(const [value,text] of Object.entries(options[key]))el(input,"option",text).value=value;
    input.value=owner[key]??(key==="outputMode"?"scalar":key==="dataLoss"?"mse":key==="optimizer"?"adamw":key==="scheduler"?"none":"");
  }else if(typeof owner[key]==="boolean"||["freeze","seismicInput","ftgInput","heteroscedastic","useBoreholes","amp"].includes(key)){
    input.type="checkbox";input.checked=!!owner[key];
  }else{
    input.type="number";input.step="any";input.value=owner[key]??(key==="seed"?2718:key==="lossScale"||key==="accumulate"?1:key==="contrast"?400:0);
    input.onwheel=e=>{if(e.shiftKey){e.preventDefault();input.value=+(+input.value-Math.sign(e.deltaY)*(["lr","drop","physics","smooth","cross","noise"].includes(key)?.001:1)).toFixed(6);}};
    input.onkeydown=e=>{if(e.key==="Enter")input.blur();};
    input.onblur=()=>{if(input.isConnected&&+input.value!==owner[key])input.onchange();};
  }
  input.disabled=busy;
  input.onchange=()=>edit(()=>{owner[key]=options[key]?input.value:input.type==="checkbox"?input.checked:+input.value;if(key==="dataLoss")delete plan.customLoss});
}
function params(n){
  return ({gru:["width","freeze"],lstm:["width","freeze"],channelnorm:["freeze"],elu:[],tanh:[],sigmoid:[],softplus:[],mish:[],maxpool:[],relu:[],gelu:[],leakyrelu:[],transpose:["width","freeze"],custom:["freeze"],groupnorm:["groups","freeze"],silu:[],input:["target","volume","ftgInput","seismicInput","useBoreholes","mask","nx","ny","nz","depth","prior"],features:["width","norm","kernel","freeze"],cont:["width","freeze"],deriv:["width","freeze"],patch:["width","freeze"],gate:["width","kernel","freeze"],group:[],head:["outputMode","heteroscedastic","mc","contrast","freeze"],loss:["dataLoss","lossScale","physics","smooth","cross","pinn"],train:["epochs","seed","accumulate","lr","optimizer","scheduler","amp","patience","samples","noise"],dropout:["drop"],pool:[],upsample:[],attention:["freeze"],mlp:["width","freeze"]})[n.kind]||["width","kernel","freeze"];
}
function preview(n){
  selected=n.id;
  openTool("properties");inspect(n);
  const result=current.result;
  const slice=result?.meta.slices?.[n.id];
  if(!slice||current.signature!==modelSig(plan)){
    status("先在当前方案试跑或执行 PyTorch 推理，可预览输入和网络特征。约束及训练器请看监控。");
    openTool("results");return;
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
  el(area,"b",n?(n.label||titles[n.kind]):"方案参数");
  const keys=n?params(n):Object.keys(labels).filter(k=>!["freeze","width","kernel","drop","groups"].includes(k));
  keys.slice(0,4).forEach(k=>field(area,n,k));
  if(keys.length>4){
    const details=el(area,"details");el(details,"summary","高级参数");
    keys.slice(4).forEach(k=>field(details,n,k));
  }
  if(n?.kind==="unet")button(area,"展开内部网络",()=>unfold(n));
  if(n?.kind==="group"){
    el(area,"small","输入："+(n.inNames||["特征输入"]).join("、")+"　→　输出："+(n.outName||"特征输出"));
    button(area,"进入子图编辑",()=>{current.scope.push(n.id);selected=null;selectedSet.clear();render();});
  }
  el(area,"p","按合成体中心横坐标区间隔离训练与验证。物理损失用当前观测，验证损失仅针对合成模型。");
    if(typeof gwTranslateDom==="function")gwTranslateDom(dlLang(),$("inspector"));
  if(current.grid)el(area,"p",current.grid.units.join(" / ")+"　"+current.grid.grid.map(x=>x.toFixed(2)).join(" × ")+" m　"+current.grid.crs);
}
function menuAt(x,y,fill){
  const menu=$("menu");menu.replaceChildren();menu.hidden=false;fill(menu);
  menu.style.left=Math.min(x,innerWidth-menu.offsetWidth-6)+"px";menu.style.top=Math.min(y,innerHeight-menu.offsetHeight-6)+"px";
}
function remove(n,bypass=false){
  const list=activeList();
  const idx=list.indexOf(n);if(idx>=0)list.splice(idx,1);
  list.forEach(a=>a.inputs=a.inputs.flatMap(i=>i!==n.id?[i]:bypass?n.inputs:[]));
  selectedSet.delete(n.id);selected=null;
}
function alignNode(n){
  if(!n||n.kind!=="add")return;
  edit(()=>{
    const list=activeList();
    n.inputs=n.inputs.map(id=>{const b=make("conv");b.kernel=1;b.width=n.width;b.inputs=[id];list.push(b);return b.id;});
  });
}
function openGroupDialog(ids){
  const list=activeList(),sel=list.filter(n=>ids.includes(n.id));
  if(!sel.length)return status("请先框选或按住 Shift 选择要打包的积木");
  if(sel.some(n=>["input","head","loss","train"].includes(n.kind)))return status("输入、输出、物理约束和训练器不能打包进子图");
  const idSet=new Set(sel.map(n=>n.id));
  // Convexity check: reject non-contiguous selection that would create a cycle through an unselected node.
  const fwdAdj=new Map(list.map(n=>[n.id,[]]));
  for(const n of list)for(const inp of n.inputs)if(fwdAdj.has(inp))fwdAdj.get(inp).push(n.id);
  const reachFromSel=new Set(),q1=sel.flatMap(n=>fwdAdj.get(n.id)||[]).filter(id=>!idSet.has(id));
  while(q1.length){const u=q1.pop();if(reachFromSel.has(u)||idSet.has(u))continue;reachFromSel.add(u);for(const v of fwdAdj.get(u)||[])q1.push(v);}
  for(const u of reachFromSel){
    if((fwdAdj.get(u)||[]).some(v=>idSet.has(v))){
      const bad=list.find(n=>n.id===u);
      return status("选区不连续（遗漏中间节点「"+(bad?.label||titles[bad?.kind]||u)+"」），请一并选中以免形成循环");
    }
  }
  const exits=sel.filter(n=>list.some(o=>!idSet.has(o.id)&&o.inputs.includes(n.id)));
  const internalOnly=sel.filter(n=>!sel.some(o=>o!==n&&o.inputs.includes(n.id)));
  const exitCandidates=exits.length?exits:internalOnly;
  if(exitCandidates.length!==1)return status("所选子图须有唯一输出节点（当前 "+exitCandidates.length+" 个）");
  const extIns=[];
  for(const n of sel)for(const inp of n.inputs)if(!idSet.has(inp)&&!extIns.includes(inp))extIns.push(inp);
  if(extIns.length>4)return status("子图外部输入最多 4 个");
  $("grpName").value="子图 "+(list.filter(n=>n.kind==="group").length+1);
  $("grpIn").value=extIns.length?extIns.map((_,i)=>"输入 "+(i+1)).join(", "):"特征输入";
  $("grpOut").value="特征输出";
  $("groupDialog").showModal();
  $("grpOk").onclick=()=>{
    const label=$("grpName").value.trim()||"自定义子图";
    const inNames=$("grpIn").value.split(/[,，]/).map(s=>s.trim()).filter(Boolean);
    const outName=$("grpOut").value.trim()||"特征输出";
    const saveMine=$("grpSave").checked;
    const revExt=new Map(extIns.map((id,i)=>[id,"__in"+i]));
    const subNodes=sel.map(n=>({...structuredClone(n),inputs:n.inputs.map(id=>revExt.has(id)?revExt.get(id):id)}));
    const exitId=exitCandidates[0].id;
    const grp={kind:"group",id:"g"+crypto.randomUUID().replaceAll("-",""),label,inNames:extIns.map((_,i)=>inNames[i]||("输入 "+(i+1))),outName,inputs:extIns,sub:{nodes:subNodes,exit:exitId},x:sel[0].x,y:sel[0].y};
    $("groupDialog").close();
    edit(()=>{
      const cur=activeList();
      const firstIdx=cur.findIndex(n=>idSet.has(n.id));
      const kept=cur.filter(n=>!idSet.has(n.id));
      kept.splice(Math.max(0,firstIdx),0,grp);
      for(const n of kept)n.inputs=n.inputs.map(i=>i===exitId?grp.id:i);
      cur.splice(0,cur.length,...kept);
      selectedSet.clear();selected=grp.id;
    });
    if(saveMine){
      const {id,x,y,...tpl}=structuredClone(grp);
      mine.push({...tpl,inputs:[]});
      try{localStorage.setItem("gmBlocks",JSON.stringify(mine));}catch{}
      library();
    }
    status("已打包为「"+label+"」，右键进入子图编辑");
  };
}
function context(n,x,y){
  selected=n.id;
  menuAt(x,y,area=>{
    el(area,"b",n.label||titles[n.kind]);
    params(n).slice(0,3).forEach(k=>field(area,n,k));
    button(area,"展开全部参数",()=>openTool("properties"));
    if(n.kind==="group"){
      for(const other of mine.filter(m=>m.kind==="group"&&m.inNames?.length===n.inputs.length&&(!m.layout||m.layout===(plan.volume?"NCDHW":"NCHW")))){
        button(area,"替换为 "+other.label,()=>{
          try{
            moduleIO.pack({...other,id:n.id});
            const list=activeList(),i=list.indexOf(n);
            if(i>=0)edit(()=>{list[i]={...structuredClone(other),id:n.id,inputs:n.inputs,x:n.x,y:n.y}});
          }catch(e){status(e.message)}
        });
      }
      button(area,"导出组合子图…",()=>{try{post("saveModule",{doc:moduleIO.pack(n)})}catch(e){status(e.message)}});
      button(area,"展开为独立节点",()=>moduleIO.expand(n));
    }
    if(n.kind==="group")button(area,"进入子图编辑",()=>{current.scope.push(n.id);selected=null;selectedSet.clear();render();});
    if(n.kind==="add")button(area,"自动对齐　1×1 卷积",()=>alignNode(n));
    if(lane(n.kind)===2&&n.kind!=="group"){
      button(area,"替换为"+(n.kind==="conv"?"残差块":"卷积"),()=>edit(()=>n.kind=n.kind==="conv"?"residual":"conv"));
      if(n.inputs.length===1)button(area,"旁路并移除",()=>edit(()=>remove(n,true)));
    }
    if(selectedSet.size>1||(!["input","head","loss","train"].includes(n.kind)))
      button(area,"打包为子图…",()=>openGroupDialog(selectedSet.has(n.id)&&selectedSet.size>1?[...selectedSet]:[n.id]));
    button(area,"复制副本",()=>placeModule(n));
    button(area,"保存为我的模块",()=>{
      const {id,x,y,...tpl}=structuredClone(n);mine.push({...tpl,inputs:[]});
      try{localStorage.setItem("gmBlocks",JSON.stringify(mine));}catch{status("保存至本地存储失败");}
      library();
    });
    button(area,"删除",()=>edit(()=>remove(n)));
  });
}
function library(){renderCatalog();}
function render(){
  if(!current)return;
  syncToolWindows();
  const grp=activeGroup(),list=activeList();
  const crumbs=$("crumbs");crumbs.replaceChildren();
  crumbs.hidden=!(current.scope?.length);
  if(!crumbs.hidden){
    button(crumbs,"主网络",()=>{current.scope=[];selected=null;selectedSet.clear();render();});
    let walk=plan.nodes;
    current.scope.forEach((gid,idx)=>{
      el(crumbs,"span","›");
      const g=walk.find(a=>a.id===gid);
      if(!g)return;
      button(crumbs,g.label||"子图",()=>{current.scope=current.scope.slice(0,idx+1);selected=null;selectedSet.clear();render();});
      walk=g.sub.nodes;
    });
  }
  const board=$("board"),w=Math.max(960,board.parentElement.clientWidth,...list.map(n=>(n.x||0)+NODE_W+24)),counts=[0,0,0,0,0],positions=new Map();
  $("lanes").style.minWidth=board.style.minWidth=w+"px";
  $("nodes").replaceChildren();$("wires").replaceChildren();
  let sizes,issue="";lastErr=null;
  try{sizes=graph().sizes;}catch(e){issue=e.message;lastErr=e;}
  const b=estimateBudget();
  const valid=plan.volume?(plan.ftgInput||info.stations):plan.target==="both"?info.gravity&&info.magnetic:plan.target==="grav"?info.gravity:info.magnetic;
  $("checks").textContent=(issue?"○ "+issue+(lastErr?.nodeId?"（点击定位）":""):"● 连线完整")+"　"+(plan.ftgInput?"运行时选择 11 列 FTG CSV":valid?"● 有观测":"○ 请先导入观测")+"　峰值约 "+(b?b.hostPeakMiB:0)+" MiB"+(b?.devicePeakMiB?" / GPU "+b.devicePeakMiB+" MiB":"")+(b?.overBudget?" (超预算)":"");
  if(plan.lineSplit)$("checks").textContent+="　跨线物理训练 "+plan.lineSplit.length+" 条";
  $("checks").className=issue||!valid||b?.overBudget?"warn":"";
  $("checks").title=b?.advice?.length?b.advice.join("\n"):$("checks").textContent;
  $("alignFix").hidden=!(lastErr?.align&&findGlobal(lastErr.nodeId));
  renderBudgetBar();
  document.querySelectorAll("[data-run],#new,#clone,#load,#save,#more").forEach(a=>a.disabled=busy);
  $("organize").disabled=busy;
  $("acceptTrial").hidden=$("discardTrial").hidden=!current.trial;
  $("planMenu").disabled=busy;
  $("save").disabled=busy||!!current.trial;
  $("stop").disabled=!busy;$("push").disabled=busy||!!current.trial||!current.result||current.signature!==modelSig(plan);
  if(grp){
    (grp.inNames||["特征输入"]).forEach((nm,i)=>{
      const id="__in"+i,box=el($("nodes"),"div"),y=36+i*120;
      positions.set(id,{x:9,y,box});
      box.className="node";box.style.cssText="left:9px;top:"+y+"px;--tone:#7b8794;cursor:default";
      el(box,"b",nm);el(box,"small","子图输入端口");
      const out=el(box,"i");out.className="out";out.dataset.port=plan.volume?"volume":"profile";out.title="输出："+portLabels[out.dataset.port];
    });
  }
  list.forEach(n=>{
    const l=lane(n.kind),idx=counts[l]++,box=el($("nodes"),"div");
    const x=Math.max(9,Math.min(w-NODE_W-12,n.x??((l+.5)*w/5-NODE_W/2))),y=n.y??(idx*157+36+(l===4?140:0));
    positions.set(n.id,{x,y,box});
    const isErr=lastErr?.nodeId===n.id;
    box.className="node"+(n.id===selected?" focus":"")+(selectedSet.has(n.id)?" selected-multi":"")+(isErr?" error-node":"")+(n.kind==="group"?" group-node":"");
    box.tabIndex=0;box.dataset.id=n.id;
    box.style.cssText="left:"+x+"px;top:"+y+"px;--tone:"+tone[l];
    const dims=grp?"子图内部":sizes?.get(n.id)?.join(" × ")||"待连线";
    button(box,"◎",()=>preview(n));
    el(box,"b",n.label||(n.branch?(n.branch==="grav"?"重力特征":"磁力特征"):titles[n.kind]));
    el(box,"small",n.kind==="train"?(options.optimizer[plan.optimizer||"adamw"]+" · "+(plan.scheduler||"none")):n.kind==="loss"?(plan.pinn?"物理残差":plan.heteroscedastic?"Gaussian NLL":plan.customLoss?"Python · "+plan.customLoss.slice(0,8):options.dataLoss[plan.dataLoss||"mse"]):n.kind==="group"?((n.sub?.nodes?.length||0)+" 层 · 双击编辑"):dims);
    params(n).slice(0,2).forEach(k=>field(box,n,k));
    if(n.kind!=="input"){
      const pt=portType(n,"in"),dot=el(box,"i");dot.className="in";dot.dataset.port=pt;
      dot.title="输入："+(portLabels[pt]||pt)+(n.kind==="loss"?"（含物理算子与掩膜）":"");
    }
    if(n.kind!=="train"){
      const pt=portType(n,"out"),dot=el(box,"i");dot.className="out";dot.dataset.port=pt;
      dot.title="输出："+(portLabels[pt]||pt);
    }
    box.ondblclick=e=>{
      if(e.target.closest("input,button"))return;
      selected=n.id;openTool("properties");
    };
    box.oncontextmenu=e=>{if(e.target.matches("input,select"))return;e.preventDefault();context(n,e.clientX,e.clientY);};
    box.onpointerdown=e=>{
      if(busy||e.button||e.target.closest("input,select,button,label,.in"))return;
      if(e.shiftKey){selectedSet.has(n.id)?selectedSet.delete(n.id):selectedSet.add(n.id);selected=n.id;render();return;}
      selected=n.id;
      if(!selectedSet.has(n.id))selectedSet.clear();
      const from=e.target.matches(".out"),sx=e.clientX,sy=e.clientY;
      let ghost=null;
      if(from){
        board.classList.add("linking");
        for(const [key,pos] of positions)if(compatible(n,find(key)))pos.box.querySelector(".in")?.classList.add("match");
        ghost=document.createElementNS("http://www.w3.org/2000/svg","path");
        ghost.setAttribute("class","preview-wire");$("wires").append(ghost);
      }
      document.onpointermove=v=>{
        if(from){
          const rect=board.getBoundingClientRect(),ax=x+NODE_W,ay=y+46,bx=(v.clientX-rect.left)/(current.zoom||1),by=(v.clientY-rect.top)/(current.zoom||1);
          ghost?.setAttribute("d","M"+ax+" "+ay+" C"+(ax+38)+" "+ay+" "+(bx-38)+" "+by+" "+bx+" "+by);
          return;
        }
        box.style.left=Math.max(8,x+(v.clientX-sx)/(current.zoom||1))+"px";box.style.top=Math.max(0,y+(v.clientY-sy)/(current.zoom||1))+"px";
      };
      document.onpointerup=v=>{
        document.onpointermove=document.onpointerup=null;board.classList.remove("linking");ghost?.remove();
        if(from){
          const dest=find(v.target.closest(".node")?.dataset.id);
          if(compatible(n,dest))edit(()=>dest.inputs=(["merge","add"].includes(dest.kind)||dest.kind==="group"&&dest.inNames?.length>1)?[...new Set([...dest.inputs,n.id])].slice(0,dest.inNames?.length??4):[n.id]);
          else render();
        }else if(Math.abs(v.clientX-sx)+Math.abs(v.clientY-sy)>3)edit(()=>{n.x=box.offsetLeft;n.y=box.offsetTop;});
        else {inspect(n);box.focus({preventScroll:true});}
      };
    };
  });
  let height=420;
  for(const n of list){
    const b=positions.get(n.id);height=Math.max(height,b.y+165);
    for(const id of n.inputs){
      const a=positions.get(id);if(!a)continue;
      const path=document.createElementNS("http://www.w3.org/2000/svg","path");
      const x=a.x+NODE_W,y=a.y+46,z=b.y+46;
      const bend=y<z?z-66:y+98;
      const d=b.x>x+12?"M"+x+" "+y+" C"+(x+38)+" "+y+" "+(b.x-38)+" "+z+" "+b.x+" "+z:
        "M"+x+" "+y+" h13 V"+bend+" H"+(b.x-13)+" V"+z+" h13";
      path.setAttribute("d",d);
      path.dataset.from=id;path.dataset.to=n.id;
      const pt=portType(find(id),"out");
      if(pt)path.setAttribute("title",portLabels[pt]);
      path.oncontextmenu=e=>{
        e.preventDefault();menuAt(e.clientX,e.clientY,area=>{
          el(area,"b",sizes?.get(id)?.join(" × ")||portLabels[pt]||"待检查");
          if(lane(n.kind)<4&&n.kind!=="loss")button(area,"插入卷积",()=>edit(()=>{
            const node=make("conv");node.inputs=[id];n.inputs[n.inputs.indexOf(id)]=node.id;activeList().push(node);
          }));
          button(area,"断开连线",()=>edit(()=>n.inputs=n.inputs.filter(x=>x!==id)));
        });
      };
      $("wires").append(path);
    }
  }
  board.style.minHeight=height+"px";
  if(!$("inspector").hidden)inspect(find(selected));
  if(typeof gwTranslateDom==="function")gwTranslateDom(dlLang(),document.body);
}
const hiddenMetrics=new Set();
let trainingTimer, lastPaint=-Infinity, lockedStep=null, plottedHistory;
function scheduleTraining(){
  if(trainingTimer)return;
  trainingTimer=setTimeout(drawTraining,Math.max(0,200-(performance.now()-lastPaint)));
}
// Mean over consecutive visible optimizer steps. Never bridge gaps or mutate exported samples.
function rawTrainingCsv(rows){
  const keys=["epoch","loss","data","physics","smooth","cross","val","validationCount","stepLr","lr"];
  const weights=["data","physics","smooth","cross"];
  return [[...keys,...weights.map(k=>"weight_"+k)].join(","),...rows.map(row=>
    [...keys.map(k=>row[k]),...weights.map(k=>row.weights?.[k])].map(v=>Number.isFinite(v)?v:"").join(","))].join("\r\n");
}
$("historyCsv").onclick=()=>{
  if(!current?.history.length)return status("尚无可导出的训练步");
  post("historyCsv",{csv:rawTrainingCsv(current.history)});
};
function averageTraining(rows,size,keys){
  const result=rows.map(r=>({...r}));
  for(const key of keys){
    let start=0,sum=0;
    for(let i=0;i<rows.length;i++){
      if(i&&rows[i].epoch!==rows[i-1].epoch+1){start=i;sum=0}
      const value=rows[i][key];
      if(!Number.isFinite(value)){start=i+1;sum=0;continue}
      if(i-start===size)sum-=rows[start++][key];
      sum+=value;
      result[i][key]=sum/(i-start+1);
    }
  }
  return result;
}
function drawTraining(){
  clearTimeout(trainingTimer);trainingTimer=null;
  const plot=$("plot");
  if(!current||!plot||plot.ownerDocument.hidden||!plot.getClientRects().length)return;
  lastPaint=performance.now();
  const all=current.history;
  if(plottedHistory!==all){lockedStep=null;plottedHistory=all;}
  const limit=Number($("plotRange").value),source=limit?all.slice(-limit):all;
  const weighted=$("plotMetric").selectedIndex===2;
  const rawHistory=weighted?source.map(r=>{
    const row={...r};
    for(const key of ["data","physics","smooth","cross"])
      row[key]=Number.isFinite(r[key])&&r.weights?.[key]>0?r[key]*r.weights[key]:null;
    return row;
  }):source;
  const validation=$("plotMetric").selectedIndex===1;
  const windowSize=Number($("plotAverage").value);
  const history=windowSize===1?rawHistory:averageTraining(rawHistory,windowSize,validation?["val"]:["loss","data","physics","smooth","cross"]);
  const specs=validation?[["val","验证 MSE","#8664b1"]]:[
    ["loss","总损失","#2979b7"],["data","数据项","#24816a"],["physics","物理项","#ba711f"],
    ["smooth","平滑项","#8664b1"],["cross","交叉项","#c45370"]
   ].filter(([k])=>k==="loss"||history.some(r=>Number.isFinite(r[k])&&
    (r.weights?r.weights[k]>0:!weighted&&(k==="data"?!plan.pinn:plan[k]>0))));
  const metrics=$("metrics"),signature=specs.map(v=>v[0]).join(",");
  if(metrics.dataset.keys!==signature){
    metrics.dataset.keys=signature;metrics.replaceChildren();
    for(const [key,name,color] of specs){
      const b=button(metrics,name,()=>{
        if(hiddenMetrics.has(key))hiddenMetrics.delete(key);else hiddenMetrics.add(key);
        drawTraining();
      });
      b.style.setProperty("--series",color);
    }
  }
  specs.forEach(([k],i)=>metrics.children[i].setAttribute("aria-pressed",String(!hiddenMetrics.has(k))));
  const series=specs.filter(([k])=>!hiddenMetrics.has(k));
  plot.replaceChildren();
  plot.onpointermove=plot.onpointerleave=plot.onclick=plot.onkeydown=null;
  $("stepDetail").textContent="";$("stepValues").textContent="";
  const svg=(tag,attrs,text)=>{
    const node=plot.ownerDocument.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);
    if(text!=null)node.textContent=text;
    plot.append(node);return node;
  };
  const label=(x,y,t,anchor="middle")=>svg("text",{x,y,fill:"currentColor","text-anchor":anchor},t);
  let min=Infinity,max=-Infinity;
  for(const r of history)for(const [k] of series)if(Number.isFinite(r[k])){
    min=Math.min(min,r[k]);max=Math.max(max,r[k]);
  }
  if(min===Infinity){
    $("scaleLabel").textContent="训练监控";
    label(240,70,!history.length?"等待训练数据":!series.length?"请打开图例中的指标":validation?"未验证":"暂无有效指标");return;
  }
  const mode=$("plotScale").selectedIndex,log=mode!==1&&min>0;
  $("scaleLabel").textContent=(validation?(plan.lineSplit?"验证线归一化 MSE":"验证集 MSE"):"训练损失")+"　"+(log?"对数轴":mode!==1&&min<=0?"线性轴（含零或负值）":"线性轴");
  if(windowSize>1)$("scaleLabel").textContent+="　后向均值 "+windowSize+" 步（缺口重置）";
  const scale=v=>log?Math.log10(v):v;
  let lo=scale(min),hi=scale(max);
  if(lo===hi){const pad=log ? 0.1 : Math.abs(lo)*.05||.01;lo-=pad;hi+=pad;}
  const first=history[0].epoch,last=history.at(-1).epoch;
  const x=r=>last===first?245:490*(r.epoch-first)/(last-first),y=v=>132-124*(scale(v)-lo)/(hi-lo);
  const fmt=v=>Number.isFinite(v)?String(+v.toPrecision(4)):"—";
  for(let i=0;i<=4;i++){
    const h=132-31*i,t=lo+(hi-lo)*i/4;
    svg("line",{x1:0,x2:490,y1:h,y2:h,stroke:"var(--line-soft)"});
    label(-6,h+4,fmt(log?10**t:t),"end");
  }
  const ticks=Math.min(5,last-first);
  for(let i=0;i<=ticks;i++){
    const epoch=first+Math.round(i*(last-first)/(ticks||1));label(x({epoch}),151,epoch);
  }
  label(245,174,"更新步");
  for(const [k,,color] of series){
    // Keep the first, minimum, maximum and last sample per pixel, in step order.
    let path="",prev,bucket=-1,group=[];
    const density=Math.max(1,plot.clientWidth)/595;
    function flush(){
      if(!group.length)return;
      const keep=group.length<=4?group:Array.from(new Set([group[0],
        group.reduce((a,b)=>a[k]<b[k]?a:b),group.reduce((a,b)=>a[k]>b[k]?a:b),
        group.at(-1)])).sort((a,b)=>a.epoch-b.epoch);
      for(const r of keep){
        path+=(prev?"L":"M")+x(r)+","+y(r[k])+(prev?"":"h0");
        prev=r;
      }
      group=[];
    }
    for(const r of history){
      if(!Number.isFinite(r[k])){flush();prev=null;continue;}
      const px=Math.floor(x(r)*density),before=group.at(-1)||prev;
      if(before&&r.epoch!==before.epoch+1){flush();prev=null;}
      if(px!==bucket){flush();bucket=px;}
      group.push(r);
    }
    flush();
    if(path)svg("path",{d:path,stroke:color,"stroke-width":2,"stroke-linecap":"round",fill:"none"});
  }
  const cursor=svg("line",{y1:5,y2:132,stroke:"currentColor","stroke-dasharray":"3 3",opacity:.55});
  const pinned=()=>lockedStep===null?-1:history.findIndex(r=>r.epoch===lockedStep);
  if(pinned()<0)lockedStep=null;
  function show(i){
    const r=history[i];
    cursor.setAttribute("x1",x(r));cursor.setAttribute("x2",x(r));
    $("stepValues").textContent=(lockedStep===null?"":"已锁定　")+"第 "+r.epoch+" 步　"+series.map(([k,name])=>name+" "+fmt(r[k])+(windowSize>1?"（原值 "+fmt(rawHistory[i][k])+"）":"")).join("　");
    $("stepDetail").textContent=(r.validationCount===0?"未验证":"验证样本 "+(r.validationCount??"—"))+"　学习率 "+fmt(r.stepLr)+"　下一步 "+fmt(r.lr);
  }
  function nearest(e){
    const px=new DOMPoint(e.clientX,e.clientY).matrixTransform(plot.getScreenCTM().inverse()).x;
    let left=0,right=history.length-1;
    while(left<right){const mid=(left+right)>>1;if(x(history[mid])<px)left=mid+1;else right=mid;}
    return left&&px-x(history[left-1])<x(history[left])-px?left-1:left;
  }
  const follow=()=>show(lockedStep===null?history.length-1:pinned());
  plot.onpointermove=e=>{if(lockedStep===null)show(nearest(e));};
  plot.onpointerleave=follow;
  plot.onclick=e=>{lockedStep=lockedStep===null?history[nearest(e)].epoch:null;plot.focus();follow();};
  plot.onkeydown=e=>{
    if(e.key==="Escape")lockedStep=null;
    else if(["ArrowLeft","ArrowRight"].includes(e.key)){
      const at=lockedStep===null?history.length-1:pinned();
      lockedStep=history[Math.max(0,Math.min(history.length-1,at+(e.key==="ArrowLeft"?-1:1)))].epoch;
    }else return;
    e.preventDefault();follow();
  };
  follow();
}
for(const id of ["plotMetric","plotRange","plotScale","plotAverage"])$(id).onchange=drawTraining;
function monitor(){
  drawTraining();
  $("compare").replaceChildren();
  if(current.fault)drawFault(current.fault);
  if(!current.fault&&!baseline&&!tabs.some(t=>t.result))el($("compare"),"p",toolText("训练或推理后显示物性分布","Run training or inference to see results"));
  const calBox=$("calBox"),cal=current.result?.meta?.calibration;
  calBox.replaceChildren();calBox.hidden=!cal;
  if(cal){
    el(calBox,"b","异方差标定曲线");
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 120 100");
    const diag=document.createElementNS("http://www.w3.org/2000/svg","line");
    diag.setAttribute("x1","14");diag.setAttribute("y1","86");diag.setAttribute("x2","112");diag.setAttribute("y2","8");
    diag.setAttribute("stroke","#9aaab8");diag.setAttribute("stroke-dasharray","3 2");svg.append(diag);
    const poly=document.createElementNS("http://www.w3.org/2000/svg","polyline");
    poly.style.cssText="fill:none;stroke:#196766;stroke-width:2";
    poly.setAttribute("points",cal.curve.map(pt=>(14+pt.nominal*98).toFixed(1)+","+(86-pt.empirical*78).toFixed(1)).join(" "));
    svg.append(poly);calBox.append(svg);
    el(calBox,"small","PICP90 "+(cal.picp90*100).toFixed(1)+"% · PICP95 "+(cal.picp95*100).toFixed(1)+"%\nECE "+cal.ece.toFixed(3)+" · n="+cal.count+" (独立于 MC Dropout)");
  }
  if(baseline){
    const bArea=el($("compare"),"div");
    el(bArea,"b","传统反演　"+(baseline.solver||""));
    const c=el(bArea,"canvas");c.width=baseline.nx;c.height=baseline.sy;
    const ctx=c.getContext("2d"),pix=baseline.slice||[],peak=Math.max(1e-15,...pix.map(Math.abs));
    pix.forEach((v,j)=>{ctx.fillStyle="hsl("+(v>0?12:210)+" 65% "+(97-55*Math.abs(v)/peak)+"%)";ctx.fillRect(j%baseline.nx,Math.floor(j/baseline.nx),1,1);});
    el(bArea,"small","RMSE: "+(baseline.errors||[]).map(v=>v.toPrecision(3)).join(" / "));
  }
  const ptTab=current.ptResult?{grid:current.ptGrid,result:current.ptResult}:tabs.find(t=>t.result&&t.result.kind!=="onnx");
  const oxTab=tabs.find(t=>t.result&&t.result.kind==="onnx");
  if(current.ptResult&&current.result?.kind==="onnx"){
    const pa=el($("compare"),"div"),pm=current.ptResult.meta;
    el(pa,"b","[PyTorch] "+current.ptResult.config.name+"　"+pm.seconds.toFixed(1)+" s");
    if(pm.modelMeta?.weightsSha256)el(pa,"small","PT "+pm.modelMeta.weightsSha256.slice(0,8)+" · ep "+pm.epoch);
    el(pa,"small","RMSE: "+pm.errors.map(v=>v.toPrecision(3)).join("/"));
  }
  for(const t of reviewRuns())if(t.result){
    const area=el($("compare"),"div"),{meta,values,config}=t.result;
    const kindLbl=t.result.kind==="onnx"?"[ONNX] ":"[PyTorch] ";
    const tag=(meta.outputMode==="mvi"?" · MVI TMI RMSE "+meta.errors[0].toPrecision(3):"")+(meta.constraints?.count?(" · 固定"+meta.constraints.count+"格(误差"+meta.constraints.maxError.toExponential(0)+")"):"");
    el(area,"b",kindLbl+config.name+"　"+(t.grid.lineName||"")+"　"+meta.seconds.toFixed(1)+" s"+tag);
    if(meta.modelMeta?.lineMetrics){
      const table=el(area,"table");table.className="cmpTable";
      const header=el(table,"tr");
      const terrain=meta.modelMeta.lineMetrics.some(r=>r.elevationRange);
      if(terrain)el(area,"small","各线独立计算地形。观测高程向上为正，异地形副线使用 CPU 无矩阵正演与伴随计算。");
      for(const title of ["测线","用途","来源组",...t.grid.channels.map(k=>k==="grav"?"重力 RMSE / mGal":"磁力 RMSE / nT")])el(header,"th",title);
      if(terrain)for(const title of ["观测高程 / m","网格顶面 / m","有效体元"])el(header,"th",title);
      for(const r of meta.modelMeta.lineMetrics){
        const row=el(table,"tr");
        for(const v of [r.name,splitNames[r.split],r.groupId,...r.rmse.map(y=>y.toPrecision(5))])el(row,"td",v);
        if(terrain)for(const v of [r.elevationRange.map(z=>z.toFixed(2)).join(" – "),r.top.toFixed(2),r.activeCells])el(row,"td",v);
      }
      for(const r of meta.modelMeta.groupMetrics||[]){
        const row=el(table,"tr");row.className="seedSummary";
        for(const v of ["合计 "+r.count+" 条",splitNames[r.split],r.groupId,...r.rmse.map(y=>y.toPrecision(5))])el(row,"td",v);
        if(terrain)el(row,"td","—").colSpan=3;
      }
      el(area,"small","分线误差为观测回代 RMSE，仅评价数据拟合，不能据此判断地下物性精度。");
    }
    if(meta.modelMeta?.weightsSha256||meta.modelMeta?.onnxSha256){
      const hs=meta.modelMeta.onnxSha256?"ONNX "+meta.modelMeta.onnxSha256.slice(0,8):"PT "+meta.modelMeta.weightsSha256.slice(0,8);
      el(area,"small",hs+" · 种子 "+(meta.trainingSeed??"未知")+" · 末步 "+(meta.lastEpoch??meta.epoch??"—")+" · 最佳验证 "+(meta.bestEpoch??"未记录")+" · 采用权重 "+(meta.loadedEpoch??"未知")+(meta.stoppedEarly?" · 早停":""));
    }
    if(baseline?.fingerprint&&baseline.fingerprint===t.grid.fingerprint&&baseline.errors?.length&&meta.errors?.length&&t.grid.channels.length===baseline.errors.length){
      const delta=meta.errors.map((e,i)=>(e-baseline.errors[i]).toPrecision(2)).join("/");
      el(area,"small","较传统 RMSE Δ: "+delta);
    }
    const chEq=JSON.stringify(ptTab?.result?.meta?.outputChannels||ptTab?.grid?.channels)===JSON.stringify(meta.outputChannels||t.grid.channels);
    if(t===oxTab&&gridMatches(ptTab,t)&&ptTab.grid.m===t.grid.m&&ptTab.grid.n===t.grid.n&&chEq&&ptTab.result.meta.outputMode===meta.outputMode){
      const len=(meta.outputChannels||t.grid.channels).length*t.grid.m;
      let md=0;for(let j=0;j<len;j++)md=Math.max(md,Math.abs(values[j]-ptTab.result.values[j]));
      el(area,"small","PyTorch↔ONNX 最大差: "+md.toExponential(2));
    }
    const {nx,ny,nz}=config,volume=config.volume,sy=volume?ny:nz,m=nx*sy*(volume?nz:1);
    const outChs=meta.outputChannels||t.grid.channels,c=outChs.length;
    const canvas=el(area,"canvas");canvas.width=nx;canvas.height=sy;
    const legend=el(area,"div");legend.className="scaleBar";
    const ctx=canvas.getContext("2d"),select=el(area,"select"),views=[];
    outChs.forEach((k,i)=>views.push({label:k+(meta.outputMode==="mvi"?" (A/m)":" RMSE "+meta.errors[i].toPrecision(3)+(k==="grav"?" mGal":" nT")),base:i*m,isVol:volume}));
    if(meta.uncertainty&&meta.mcOffset!=null)outChs.forEach((k,i)=>views.push({label:k+" MC Dropout 认知标准差",base:meta.mcOffset+i*m,isVol:volume}));
    else if(meta.uncertainty)outChs.forEach((k,i)=>views.push({label:k+" MC Dropout 认知标准差",base:c*(m+t.grid.n)+i*m,isVol:volume}));
    if(meta.hasHetero&&meta.aleatoricOffset!=null){
      if(meta.outputMode==="interface")views.push({label:"界面深度 异方差偶然标准差 (m)",base:meta.aleatoricOffset,isVol:false,isSurf:true});
      else outChs.forEach((k,i)=>views.push({label:k+" 异方差偶然标准差",base:meta.aleatoricOffset+i*m,isVol:volume}));
    }
    if(meta.interfaceOffset!=null)views.push({label:"预测界面高程 (m)",base:meta.interfaceOffset,isVol:false,isSurf:true});
    views.forEach(v=>el(select,"option",v.label));
    if(meta.ftgRms?.length)el(area,"small","FTG RMS(E): "+meta.ftgRms.map(v=>v.toPrecision(2)).join("/"));
    const slider=el(area,"input");slider.type="range";slider.min=0;slider.max=nz-1;slider.value=0;slider.hidden=!volume;
    const cursor=el(area,"small");
    const scale=el(area,"input");scale.type="range";scale.min=1;scale.max=4;scale.step=.25;scale.value=1;scale.title="显示倍率";
    const wrap=el(area,"div");wrap.className="sliceFrame";area.insertBefore(wrap,legend);wrap.append(canvas);
    scale.oninput=()=>canvas.style.width=scale.value*100+"%";
    function draw(){
      const v=views[select.selectedIndex]||views[0];
      const h=v.isSurf?(volume?ny:1):sy;
      canvas.height=h;
      const start=v.base+(v.isVol?slider.value*nx*sy:0);
      const pixels=values.subarray(start,start+nx*h),max=Math.max(1e-15,...pixels.map(Math.abs));
      pixels.forEach((val,j)=>{
        ctx.fillStyle="hsl("+(val>0?12:210)+" 65% "+(97-55*Math.abs(val)/max)+"%)";ctx.fillRect(j%nx,Math.floor(j/nx),1,1);
      });
      slider.hidden=!v.isVol;
      cursor.textContent="移动指针查看网格坐标与数值";
      canvas.onpointermove=e=>{
        const box=canvas.getBoundingClientRect();
        const ix=Math.floor((e.clientX-box.left)*nx/box.width),iy=Math.floor((e.clientY-box.top)*h/box.height);
        const [x,y,top]=t.grid.origin||[0,0,0],[dx,dy,dz]=t.grid.grid;
        const where=["X "+(x+(ix+.5)*dx).toFixed(2)];
        if(volume)where.push("Y "+(y+(iy+.5)*dy).toFixed(2));
        if(!v.isSurf)where.push("Z "+(top-((v.isVol?Number(slider.value):iy)+.5)*dz).toFixed(2));
        cursor.textContent=where.join("　")+" m　"+pixels[iy*nx+ix]?.toPrecision(6);
      };
      legend.textContent="−"+max.toPrecision(3)+"     /     0     /     +"+max.toPrecision(3)+(v.isVol?"　Z "+(+slider.value+1)+"/"+nz:"");
      canvas.title=(v.isVol?"切片 "+(+slider.value+1)+"　":"")+"色阶 ±"+max.toPrecision(4);
    }
    select.onchange=slider.oninput=draw;draw();
  }
  if(searchResults.length)renderSearchResults($("compare"),searchResults);
}
function renderSearchResults(parent,runs){
  const panel=el(parent,"div");panel.className="scanTable";
  el(panel,"b","参数试跑　"+runs.length+" 组");
  el(panel,"small","分通道显示观测拟合 RMSE。相同输入与参数下，每个种子计一次。± 为样本标准差，单次试跑不估计波动。");
  const groups=new Map();
  for(const r of runs){
    const id=JSON.stringify([r.grid.fingerprint||r.scheme.slot,r.grid.lineId,r.grid.channels,r.lr,r.physics,r.smooth,r.optimizer,r.scheduler]);
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id).push(r);
  }
  const tbl=el(panel,"table");tbl.className="cmpTable";
  const hdr=el(tbl,"tr");
  for(const h of ["组别","学习率","物理","平滑","优化器","调度","种子","重力 / mGal","磁力 / nT","耗时","方案"])el(hdr,"th",h);
  let index=0;
  for(const group of groups.values()){
    index++;
    const row=(r,summary)=>{
      const tr=el(tbl,"tr");
      if(summary)tr.className="seedSummary";
      const metric=key=>{
        const values=(summary?group:[r]).map(t=>t.errors?.[t.grid.channels.indexOf(key)]).filter(Number.isFinite);
        if(!values.length)return "—";
        const mean=values.reduce((a,b)=>a+b,0)/values.length;
        if(!summary)return mean.toPrecision(5);
        if(values.length!==group.length)return "数据不全";
        const sd=Math.sqrt(values.reduce((a,v)=>a+(v-mean)**2,0)/(values.length-1));
        return mean.toPrecision(5)+" ± "+sd.toPrecision(3);
      };
      for(const v of [index,r.lr,r.physics,r.smooth,r.optimizer,r.scheduler,summary?group.length+" 次":r.seed??"未知",metric("grav"),metric("mag"),summary?"—":r.seconds.toFixed(1)+" s"])
        el(tr,"td",String(v));
      if(summary)el(tr,"td","均值 ± SD");
      else button(el(tr,"td"),"打开方案",()=>openScanned(r)).disabled=busy;
    };
    for(const run of group)row(run,false);
    if(group.length>1&&group.every(r=>Number.isInteger(r.seed))&&new Set(group.map(r=>r.seed)).size===group.length)row(group[0],true);
  }
}
function openSearchDialog(){
  $("srchLr").value=[+(plan.lr*.5).toPrecision(3),plan.lr,+Math.min(.1,plan.lr*2).toPrecision(3)].join(", ");
  $("srchSeeds").value=String(plan.seed??2718);
  $("srchPhys").value=String(plan.physics);
  $("srchSmooth").value=String(plan.smooth);
  $("srchOpt").value=plan.optimizer||"adamw";
  $("srchSched").value=plan.scheduler||"none";
  $("srchInfo").textContent="每组试跑 5 步。种子用逗号分隔，固定样本生成设置，按通道比较拟合误差。";
  $("srchInfo").className="";
  const srchErr=msg=>{$("srchInfo").textContent=msg;$("srchInfo").className="warn";};
  $("searchDialog").showModal();
  $("srchOk").onclick=()=>{
    const nums=s=>s.split(/[,，\s]+/).filter(Boolean).map(Number).filter(v=>Number.isFinite(v)&&v>=0);
    const strs=(s,ok)=>s.split(/[,，\s]+/).map(x=>x.trim().toLowerCase()).filter(x=>ok.includes(x));
    const lrs=nums($("srchLr").value).filter(v=>v>=1e-6&&v<=.1);
    const phys=nums($("srchPhys").value).filter(v=>v<=100);
    const sms=nums($("srchSmooth").value).filter(v=>v<=50);
    const opts=strs($("srchOpt").value,["adamw","adam","sgd","rmsprop","adagrad","adamax","radam","nadam","adadelta","asgd","rprop"]);
    const schs=strs($("srchSched").value,["none","cosine","plateau","step","exponential","warmup","restart"]);
    const seeds=$("srchSeeds").value.split(/[,，\s]+/).filter(Boolean).map(Number);
    if(!seeds.length||seeds.some(v=>!Number.isInteger(v)||v<0||v>2147483647)||new Set(seeds).size!==seeds.length)
      return srchErr("种子须为不重复的 0 至 2147483647 整数");
    const axes=[lrs,phys,sms,opts,schs,seeds];
    if(axes.some(a=>!a.length||new Set(a).size!==a.length))return srchErr("请检查参数，搜索项不能为空或重复");
    const count=axes.reduce((n,a)=>n*a.length,1);
    if(count>12)return srchErr("含随机种子共 "+count+" 组，最多 12 组，请精简参数");
    const combos=[];
    for(const lr of lrs)for(const p of phys)for(const sm of sms)for(const o of opts)for(const sc of schs)
      for(const seed of seeds)combos.push({lr,physics:p,smooth:sm,optimizer:o,scheduler:sc,seed});
    $("searchDialog").close();
    const candidates=combos.map((c,i)=>({...structuredClone(plan),...c,name:"S"+(i+1)+" lr="+c.lr+" "+c.optimizer+" seed="+c.seed}));
    startScan(candidates);
  };
}
let splitOwner=null;
const splitNames={train:"训练",val:"验证",test:"测试"};
function lineDialog(lines){
  const owner=splitOwner;splitOwner=null;
  if(!owner||owner!==current||busy)return;
  if(!lines?.length)return workNotice("没有测线","请在主窗口打开工区");
  const body=$("lineRows");body.replaceChildren();
  const fields=lines.map(({id,name},i)=>{
    const old=plan.lineSplit?.find(r=>r.id===id);
    const tr=el(body,"tr");el(tr,"td",name+(i?"":"（主线）"));
    const role=el(el(tr,"td"),"select");
    for(const [k,v] of Object.entries({skip:"不使用",...splitNames}))role.add(new Option(v,k));
    role.value=i?old?.split||"skip":"train";role.disabled=!i;
    role.setAttribute("aria-label",name+" 用途");
    const group=el(el(tr,"td"),"input");
    group.value=old?.groupId||"";group.maxLength=80;group.placeholder="填写来源组";
    group.setAttribute("aria-label",name+" 来源组");
    return {id,role,group};
  });
  function checkRows(){
    const groups=new Map(),rows=[];
    let reason="";
    for(const {id,role,group} of fields){
      const split=role.value,groupId=group.value.trim();
      group.disabled=split==="skip";
      if(group.disabled)continue;
      const key=groupId.toLowerCase();
      if(!key)reason="请填写所选测线的来源组";
      else if(groups.has(key)&&groups.get(key)!==split)reason="同一来源组不能跨集合";
      groups.set(key,split);rows.push({id,split,groupId});
    }
    const count=k=>rows.filter(r=>r.split===k).length;
    if(count("train")<2||!count("val"))reason="至少需要两条训练线和一条独立验证线";
    if(rows.length>32)reason="最多选择 32 条测线";
    $("lineSummary").textContent="训练 "+count("train")+"　验证 "+count("val")+"　测试 "+count("test")+"　"+reason;
    $("lineApply").disabled=!!reason;
    return rows;
  }
  body.oninput=body.onchange=checkRows;checkRows();
  $("lineCancel").onclick=()=>$("lineDialog").close();
  $("lineClear").onclick=()=>{
    edit(()=>{delete plan.lineSplit;});$("lineDialog").close();status("已恢复单线，保留当前损失设置");
  };
  $("lineApply").onclick=()=>{
    const rows=checkRows();
    if($("lineApply").disabled||owner!==current)return;
    if(plan.volume||plan.ftgInput||plan.seismicInput||plan.prior||plan.useBoreholes||plan.heteroscedastic||
      (plan.outputMode||"scalar")!=="scalar"||plan.customLoss||(plan.dataLoss||"mse")!=="mse"||!(plan.physics>0)){
      $("lineSummary").textContent="请选择二维标量输出、默认 MSE 和正物理权重，关闭先验、硬约束、附加特征及异方差。";
      return;
    }
    edit(()=>{plan.lineSplit=rows;plan.pinn=true;});
    $("lineDialog").close();status("跨线物理训练已启用，选择试跑或训练。当前共 "+rows.length+" 条测线");
  };
  $("lineDialog").showModal();
}
function run(task,replay=null){
  if(busy)return;
  if(current.trial)return status("请先采用或放弃试跑权重");
  try{
    const {list}=graph();
    if(list.some(n=>n.branch)&&plan.target!=="both")throw Error("分场特征需使用重磁联合通道");
    if(plan.mc>1&&!list.some(n=>n.kind==="dropout"))throw Error("随机推理需要随机失活积木");
    for(const key of list.filter(n=>n.kind==="custom").map(n=>n.plugin).concat(plan.customLoss||[])){
      if(!verifiedPlugins.has(key))throw Error("模块未授权，请通过方案菜单验证原始 Python 文件");
      if(plan.amp||["onnx","export","hetero_batch","generalize"].includes(task))throw Error("自定义插件当前只支持单工区 PyTorch FP32");
    }
    if(task==="hetero_batch"||task==="generalize"){
      if(plan.seismicInput)throw Error("地震特征不能跨工区复用，请为盲测区独立配准");
      busy=true;render();status("请选择多工区 JSON 清单");
      return post("multiSurvey",{task,slot:current.slot,plan:structuredClone(plan)});
    }
    if(plan.lineSplit&&!["train","resume","trial","infer","export"].includes(task))
      throw Error("请在「跨测线训练划分」恢复单线后再执行此操作");
    if(task==="search")return openSearchDialog();
    if(task==="scan"){
      const candidates=[.5,1,2].map(f=>({...structuredClone(plan),lr:Math.min(.1,plan.lr*f),name:"学习率 "+Math.min(.1,plan.lr*f)}));
      return startScan(candidates);
    }
    if((plan.pinn||plan.heteroscedastic)&&(plan.dataLoss||"mse")!=="mse")throw Error("无标签和异方差模式使用专用目标，请恢复默认监督损失");
    if(plan.amp&&envInfo?.ok&&!envInfo.packages?.torch?.cudaAvailable&&["train","trial","resume","tune"].includes(task))
      throw Error("当前解释器无法使用 CUDA。请在环境中选择 GPU 版 PyTorch，或关闭混合精度。");
    const slot=beginLearningRun(task);
    if(replay)current.pending.reference=replay;
    if(task==="onnx"&&current.result?.kind==="pytorch"&&current.signature===modelSig(plan)){current.ptResult=current.result;current.ptGrid=current.grid;}
    if(!["infer","resume","export","batch","onnx"].includes(task)){current.history=[];current.ptResult=null;}busy=true;
    status("正在检查当前工区…");render();monitor();
    post("run",{slot,task,expected:current.expected,expectedJob:replay?.grid.jobSha256,
      replayStart:replay?.startCheckpoint,plan:structuredClone(plan)});
  }catch(e){finishLearningRun("error",e.message);busy=false;finishScan();status(e.message);workNotice("无法启动任务",e.message);}
}
const save=name=>post("save",{slot:current.slot,name,plan:{plan,slot:current.slot,grid:current.grid}});
host.addEventListener("message",({data:d})=>{
  if(d.event==="faultInput"&&current?.pending?.task==="fault"){
    current.pending.input={...d,lineName:current.pending.fault.demo?"断层合成示例":"外部 NPZ"};return;
  }
  if(d.event==="faultEpoch"){
    status("断层分类　"+d.epoch+" 轮　交叉熵 "+d.ce.toPrecision(4)+"　Dice 损失 "+d.dice.toPrecision(4));return;
  }
  if(d.event==="faultDone"&&current?.pending?.task==="fault"){
    current.fault={...d,slot:current.pending.slot,input:current.pending.input,demo:current.pending.fault.demo};
    busy=false;finishLearningRun("success");render();monitor();openTool("results");
    status("断层分类完成，已验证 "+d.count+" 幅剖面");return;
  }
  if(d.event==="historyRecord"){receiveHistory(d);return;}
  if(d.event==="historyWarning"){$("runWarnings").textContent=d.text;status(d.text);return;}
  if(d.event==="runContext"){runContext=d.context;if(splitOwner)lineDialog(runContext?.lines);if($("runsDialog").open)openRunList(false);return;}
  if(d.event==="ready"){
    info=d;$("line").textContent=d.line;$("hint").textContent=d.crs+"　"+(d.gravity?"重力已就绪  ":"")+(d.magnetic?"磁力已就绪  ":"")+"平面测点 "+d.stations+"　请先在主窗口导入相应观测";
    if(typeof gwTranslateDom==="function")gwTranslateDom(dlLang(),$("start"));
    return;
  }
  if(d.event==="baseline"){baseline=d;if(current)monitor();return;}
  if(d.event==="moduleDrop"){routedDrop(d);return;}
  if(d.event==="pluginsCleared"){verifiedPlugins.clear();library();status("已清除当前会话的插件授权");return;}
  if(d.event==="pluginReady"){
    const item=d.role==="layer"?{...make("custom"),plugin:d.key}:{setting:"customLoss",kind:"loss",value:d.key};
    verifiedPlugins.set(d.key,{...item,label:d.label});$("level").value="11";$("search").value="";
    library();openTool("library");status((d.unverified?"当前 PyTorch 组合未经完整回归。":"")+"试运行通过 "+d.label+"　"+d.key.slice(0,12));return;
  }
  if(d.event==="module"){
    try{if(!busy)moduleIO.install(d.doc);}catch(e){status(e.message)}
    return;
  }
  if(d.event==="load"){
    if(busy)return;
    try{const p=d.plan;if(!p?.plan||typeof p.slot!=="string")throw Error("方案缺少编号");
      const existing=tabs.find(t=>t.slot===p.slot);
      if(existing){activate(existing);$("start").close();}
      else if(tabs.length<12){addTab(p.plan,p.slot);rememberScheme({plan:p.plan,slot:p.slot});}
      else status("请先关闭一个方案");}catch(e){status(e.message);}
  }
  if(d.event==="surveyReport"){
    busy=false;render();
    const report=d.generalization||d.heteroReport,table=$("surveyRows");
    $("surveyTitle").textContent=d.generalization?"多工区泛化盲测":"多工区迁移推理";
    const message=report.totalCount+" 个工区，失败 "+report.failedCount+" 个，耗时 "+d.seconds.toFixed(2)+" s";
    status(message);$("surveySummary").textContent=message;
    table.replaceChildren();
    const heading=el(table,"tr");
    for(const title of ["工区","分组","各通道 RMSE","固定格数","外推风险 / 错误"])el(heading,"th",title);
    for(const item of report.results){
      const tr=el(table,"tr");
      for(const v of [item.id,item.split,item.residual?.obsRmse?.join(" / "),item.constraints?.count,item.error??item.extrapolationRisk?.score])
        el(tr,"td",String(v??"—"));
    }
    $("surveySave").onclick=()=>save(d.reportFile);
    $("surveyClose").onclick=()=>$("surveyReport").close();
    $("surveyReport").showModal();return;
  }
  if(d.event==="envList"){
    $("condaRow").hidden=!d.choices?.length;
    $("condaPaths").replaceChildren(...d.choices.map(path=>new Option(path,path)));
    return;
  }
  if(d.event==="settings"){applyDlSettings(d.settings);return;}
  if(d.event==="env"){envInfo=d;renderEnv();if(current)render();return;}
  if(d.event==="budget"){current.budget=d;renderBudgetBar();return;}
  if(d.event==="grid"&&current.pending)current.pending.input=d;
  if(d.event==="error"||d.event==="samples"||d.event==="cancelled"){
    if(!current){$("hint").textContent=d.message;if(d.event==="error")workNotice("无法载入方案",d.message);return;}
    finishLearningRun(d.event,d.message);busy=false;finishScan();render();monitor();status(d.message||"已生成 "+d.size+" 个样本");
    if(d.event==="error")workNotice("深度学习操作失败",d.message||"请检查运行环境与输入资料。");
    if(d.event==="samples")save("samples.gmdata");
  }
  if(d.savedPlan){const t=tabs.find(v=>v.slot===d.savedPlan.slot);if(t)t.saved=JSON.stringify(d.savedPlan.plan);rememberScheme({plan:d.savedPlan.plan,slot:d.savedPlan.slot});}
  if(d.event==="status"){if(current?.pending&&/回退|内存不足|警告|未收敛/.test(d.text))current.pending.warnings.push(d.text);status(d.text);}
  if(d.event==="epoch"){
    current.history.push(d);
    const mem=d.memory?("当前显存 "+(d.allocatedMiB??"—")+" MiB / 峰值 "+d.memory.toFixed(0)+" MiB"+(d.cudaReserved?" / 峰值保留 "+d.cudaReserved.toFixed(0):"")):("RSS "+(d.ramMiB?d.ramMiB.toFixed(0)+" MiB":"CPU"));
    status("第 "+d.epoch+" 步　Loss "+d.loss.toPrecision(5)+"　"+(Number.isFinite(d.val)?"验证 MSE "+d.val.toPrecision(4):"未验证")+"　"+mem+(d.amp?"　AMP / 物理 FP32":""));
    renderBudgetBar();
    scheduleTraining();
  }
});
host.addEventListener("sharedbufferreceived",e=>{
  const buf=e.getBuffer();
  try{
    current.result={meta:e.additionalData.dlOutput,values:new Float64Array(buf).slice(),config:structuredClone(plan),kind:current.task==="onnx"?"onnx":"pytorch"};
    current.grid=current.pending?.input??current.grid;
    const replay=current.pending?.reference;
    current.signature=modelSig(plan);busy=false;finishLearningRun("success");
    if(inSearch)searchResults.push({scheme:current,name:plan.name,lr:plan.lr,physics:plan.physics,smooth:plan.smooth,optimizer:plan.optimizer||"adamw",scheduler:plan.scheduler||"none",seed:current.result.meta.trainingSeed,errors:current.result.meta.errors,grid:current.grid,seconds:current.result.meta.seconds});
    render();monitor();
    status("已完成　"+current.result.meta.epoch+" 步　"+(current.trial?"可采用或放弃本次试跑":"结果可推回独立测线"));
    if(current.result.meta.batch.length)status("已完成 "+(1+current.result.meta.batch.length)+" 条剖面，当前预览第一条。推回将同时新增全部结果。");
    if(queue.length)return nextScan();
    if(inSearch){finishScan();status("扫描完成，请在结果分析中选择方案");return;}
    if(current.task==="export")save("network.onnx");
    if(replay)openRunList();
  }finally{host.releaseBuffer(buf);}
});
const scenePatterns=[[46,38,29,38,46],[25,35,47,35,25],[40,20,40,20,40],[19,24,31,40,48],[16,16,16,16,16],
 [50,30,12,30,50],[29,45,29,45,29],[32,32,32,32,32],[45,45,45,45,45],[14,22,51,18,34]];
for(const [i,title] of scenes.entries()){
  const card=button($("cards"),"",()=>create(i));
  card.innerHTML='<svg viewBox="0 0 160 75"><path d="M5 36 H155"/>'+tone.map((color,j)=>'<rect x="'+(j*32+3)+'" y="'+((75-scenePatterns[i][j])/2)+'" width="24" height="'+(scenePatterns[i][j])+'" rx="4" fill="'+color+'"/>').join("")+'</svg>';
  el(card,"b",title);el(card,"small",["剖面　U-Net","平面观测　3D","双物性　交叉梯度","坐标编码　PINN","自行连接模块","两级编码与跳接","双残差块","沿末轴逐行编码","沿末轴长短期记忆","残差与门控融合"][i]);
}
stages.forEach(s=>el($("lanes"),"span",s));
$("start").oncancel=e=>{if(!current)e.preventDefault();};
$("start").showModal();post("ready");applyDlSettings();
$("level").onchange=$("search").oninput=library;
$("new").onclick=()=>$("start").showModal();
$("envBtn").onclick=()=>{renderEnv();$("envDialog").showModal();};
$("envClose").onclick=()=>$("envDialog").close();
$("condaApply").onclick=()=>{if(!busy&&$("condaPaths").value)post("envConda",{path:$("condaPaths").value});};
$("envPick").onclick=()=>post("envPick");
$("envReset").onclick=()=>post("envReset");
$("envRefresh").onclick=()=>post("envProbe");
$("grpCancel").onclick=()=>$("groupDialog").close();
$("srchCancel").onclick=()=>$("searchDialog").close();
$("checks").onclick=()=>{
  if(lastErr?.nodeId){
    const pth=lastErr.path;
    current.scope=pth?.length>1?pth.slice(0,-1):[];
    selected=pth?.length?pth.at(-1):lastErr.nodeId;render();
    const dom=document.querySelector('[data-id="'+selected+'"]');
    dom?.scrollIntoView({block:"center",inline:"center"});
  }
};
$("alignFix").onclick=()=>{
  if(lastErr?.align&&lastErr.nodeId){
    const pth=lastErr.path;
    current.scope=pth?.length>1?pth.slice(0,-1):[];
    const targetId=pth?.length?pth.at(-1):lastErr.nodeId;
    alignNode(find(targetId));
  }
};
$("board").onpointerdown=e=>{
  if(e.button===1||(e.button===0&&e.altKey)){
    e.preventDefault();
    const frame=$("board").parentElement,x=e.clientX+frame.scrollLeft,y=e.clientY+frame.scrollTop;
    document.onpointermove=v=>frame.scrollTo(x-v.clientX,y-v.clientY);
    document.onpointerup=()=>{document.onpointermove=document.onpointerup=null};
    return;
  }
  if(busy||e.button||e.target.closest(".node,path"))return;
  const rect=$("board").getBoundingClientRect(),sx=(e.clientX-rect.left)/(current.zoom||1),sy=(e.clientY-rect.top)/(current.zoom||1),mq=$("marquee");
  if(!e.shiftKey)selectedSet.clear();
  mq.hidden=false;mq.style.cssText="left:"+sx+"px;top:"+sy+"px;width:0;height:0";
  document.onpointermove=v=>{
    const cx=(v.clientX-rect.left)/(current.zoom||1),cy=(v.clientY-rect.top)/(current.zoom||1);
    mq.style.left=Math.min(sx,cx)+"px";mq.style.top=Math.min(sy,cy)+"px";
    mq.style.width=Math.abs(cx-sx)+"px";mq.style.height=Math.abs(cy-sy)+"px";
  };
  document.onpointerup=v=>{
    document.onpointermove=document.onpointerup=null;mq.hidden=true;
    const x0=Math.min(sx,(v.clientX-rect.left)/(current.zoom||1)),y0=Math.min(sy,(v.clientY-rect.top)/(current.zoom||1));
    const x1=Math.max(sx,(v.clientX-rect.left)/(current.zoom||1)),y1=Math.max(sy,(v.clientY-rect.top)/(current.zoom||1));
    if(x1-x0>6||y1-y0>6){
      for(const dom of document.querySelectorAll("#nodes .node[data-id]")){
        const nx=dom.offsetLeft,ny=dom.offsetTop,nw=dom.offsetWidth,nh=dom.offsetHeight;
        if(nx+nw>=x0&&nx<=x1&&ny+nh>=y0&&ny<=y1)selectedSet.add(dom.dataset.id);
      }
    }
    render();
  };
};
$("clone").onclick=()=>addTab({...structuredClone(plan),name:plan.name+" 副本"});
$("save").onclick=()=>save("plan.gmnet.json");$("load").onclick=()=>post("load");
$("settings").onclick=()=>{if(current){inspect();render();}};
bindLearningTools();bindSessions();bindCanvas();
$("stop").onclick=()=>post("cancel");$("push").onclick=async()=>{
  if(busy||current.trial||!current.result)return;
  const names=current.result.meta.modelMeta?.lineMetrics?.map(r=>r.name)||[current.grid.lineName,...(current.result.meta.batch||[]).map(v=>v.name||v.lineName||"批量测线")];
  const result=current.result;
  if(await workNotice("写回反演结果","向来源工区新增 "+names.length+" 条独立测线？\n"+names.map(n=>"DL　"+current.result.config.name+"　"+n).join("\n"),"新增测线")&&!busy&&current?.result===result)
    post("push",{slot:current.slot,ticket:current.result.meta.ticket});
};
for(const b of document.querySelectorAll("[data-run]"))b.onclick=()=>run(b.dataset.run);
$("more").onchange=e=>{
  const v=e.target.value;e.target.value="";
  if(v==="lineSplit"){splitOwner=current;return post("runContext");}
  if(v==="fault")return showFaultDialog();
  if(v==="import")post("import",{slot:current.slot});
  else if(v.includes("."))save(v);else if(v)run(v);
};
document.addEventListener("click",e=>{if(!e.target.closest("#menu")||e.target.matches("button"))$("menu").hidden=true;});
document.onkeydown=e=>{
  if(e.key==="Escape")$("menu").hidden=true;
  if(busy||!current||$("lineDialog").open||e.target.matches("input,select"))return;
  const key=e.key.toLowerCase();
  if(e.ctrlKey&&["z","y"].includes(key)){e.preventDefault();historyStep(key==="z"?"undo":"redo");}
  if(e.key==="Delete"&&find(selected))edit(()=>remove(find(selected)));
  if(e.key==="F10"&&e.shiftKey&&find(selected)){e.preventDefault();context(find(selected),250,150);}
};
new ResizeObserver(()=>render()).observe($("board").parentElement);
window.onresize=()=>render();
