"use strict";
const planeMethods={curvature:"Briggs 最小曲率　V 循环与 SOR",bidirE:"Bi-dir　东西测线",bidirN:"Bi-dir　南北测线",local:"局部反距离加权　KD 树",tps:"最小弯曲能量　薄板样条",kriging:"普通克里金　指数模型",spline:"双向自然三次样条",level:"等效源曲化平",iterative:"分块曲化平　CGLS"};
const planeOps={shallow:"匹配滤波　浅层",deep:"匹配滤波　深层",micro:"微调平　定向去条纹",band:"余弦带通",direction:"方向余弦保留",reject:"方向余弦抑制",up:"向上延拓",down:"稳定向下延拓",rtp:"稳定化极",lowRtp:"低纬化极　幅度倾角",pseudo:"假重力　泊松转换",vdr:"垂向一阶导数",thdr:"水平导数模",asa:"解析信号振幅",tilt:"倾斜角 Tilt",power:"径向平均功率谱"};
let planeTask=null,planeDisplay="grid",planeRelief=true,planeLines=true;
function restorePlaneView(){
  activePlaneStore=null;
  planeDisplay=p.plane?.power?"power":p.plane?"grid":"raw";
  const select=$("surveyLayer");
  if(select)select.value=Number.isFinite(p.survey3d?.[0]?.grav)?"obs-grav":"pred-grav";
}
function validPlaneRange(g){
  if(!g.blankMask)return limits(g.values);
  let low=Infinity,high=-Infinity;
  for(let i=0;i<g.values.length;i++)if(g.blankMask[i]==="0"){
    low=Math.min(low,g.values[i]);high=Math.max(high,g.values[i]);
  }
  return [low,high];
}
function validatePlane(g){
    if(g.blankMask!=null)check(typeof g.blankMask==="string"&&g.blankMask.length===g.nx*g.ny&&
    /^[01]+$/.test(g.blankMask)&&g.blankMask.includes("0"),"网格空白遮罩无效");
    if(g.extrapMask!=null)check(typeof g.extrapMask==="string"&&g.extrapMask.length===g.nx*g.ny&&
    /^[01]+$/.test(g.extrapMask),"网格外推遮罩无效");
  check([g.nx,g.ny].every(n=>Number.isInteger(n)&&n>=4&&n<=4096)&&
    [g.x0,g.y0,g.dx,g.dy].every(Number.isFinite)&&g.dx>0&&g.dy>0&&
    g.x0+g.dx>g.x0&&g.y0+g.dy>g.y0&&
    Array.isArray(g.values)&&g.values.length===g.nx*g.ny&&g.values.every(Number.isFinite)&&
    ["grav","mag","other"].includes(g.key)&&typeof g.name==="string"&&typeof g.unit==="string"&&Array.isArray(g.steps)&&g.steps.length>0&&g.steps.every(s=>typeof s==="string")&&
    (!g.contact||Array.isArray(g.contact.rows)&&g.contact.rows.length<=30000&&g.contact.rows.every(r=>Array.isArray(r)&&r.length===7&&r.every(Number.isFinite))&&[g.contact.threshold,g.contact.spacing,g.contact.range].every(Number.isFinite))&&
    (!g.euler||Array.isArray(g.euler.clusters)&&g.euler.clusters.length<=30000&&g.euler.clusters.every(c=>Array.isArray(c)&&c.length===6&&c.every(Number.isFinite))&&[g.euler.index,g.euler.width,g.euler.stride,g.euler.minCount,g.euler.radius,g.euler.maxError,g.euler.count,g.euler.accepted].every(Number.isFinite))&&
    (!g.power||Array.isArray(g.power)&&g.power.length&&g.power.every(row=>Array.isArray(row)&&row.length===3&&row.every(Number.isFinite))),
    "平面网格数据无效");
}
function stopPlane(){
  planeTask?.terminate();planeTask=null;
  if($("stopPlane"))$("stopPlane").hidden=true;
}
function planeBudget(nx,ny,fft,available){
  const padded=n=>2**Math.ceil(Math.log2(2*(n-1)));
  // Input, result, temporary copies and two complex half spectra plus reserve.
  const need=nx*ny*64+(fft?16*padded(nx)*padded(ny):nx*ny*64)+512*1024**2;
  if(need>available)throw Error("网格计算预计需要 "+Math.ceil(need/1024**2)+" MiB，可用 "+Math.floor(available/1024**2)+" MiB。请缩小网格或释放内存");
  return need;
}
function runPlane(data,finish){
  stopPlane();
  const {grid:g,cfg}=data;
  check(!g?.blankMask,"网格含无观测支持的空白区。请先截取完整区域或重新网格化，不能对缺值直接做频域处理或解释。");
  const method=["up","down","vdr","shallow","deep","band","direction","reject","micro","rtp","lowRtp","pseudo","thdr","asa","tilt","power"].indexOf(cfg.op);
  const briggs=cfg.method==="curvature";
  if(briggs)check([cfg.nx,cfg.ny].every(n=>Number.isInteger(n)&&n>=4&&n<=4096),"每轴 4–4096 节点");
  const autoDown=method===1&&["gcv","curve"].includes(cfg.selection);
  const compiled=native&&(briggs||g&&method>=0);
  const dims=g||cfg;
  const large=dims.nx>=2048||dims.ny>=2048;
  check(!large||compiled,"达到或超过 2048 节点请使用原生 Briggs 或二维 FFT；Euler 和接触带需先缩小网格");
  let maskWorker;
  const source=p,worker=compiled?{
    terminate(){maskWorker?.terminate();native.postMessage({action:"cancelPlane"});},
    async postMessage(){
      try{
        if(large){
          const available=await send("memoryBudget",{});
          if(worker!==planeTask)return;
          planeBudget(dims.nx,dims.ny,!briggs,available);
        }
        if(briggs){
          const {rows}=data,{nx,ny}=cfg;
          const [x0,x1]=limits(rows.map(r=>r[0])),[y0,y1]=limits(rows.map(r=>r[1]));
          const values=await transferArchive("briggs",{size:(6+rows.length*3)*8,write(buf){
            const a=new Float64Array(buf);a.set([nx,ny,x0,y0,x1-x0,y1-y0]);
            rows.forEach(([x,y,z],i)=>a.set([x,y,z],6+3*i));
          }},"Briggs",()=>worker!==planeTask);
          const delta=values.pop(),steps=values.pop();
          if(worker!==planeTask)return;
          const geometry={nx,ny,x0,y0,dx:(x1-x0)/(nx-1),dy:(y1-y0)/(ny-1)};
          const grid={...geometry,values,relax:{delta,iter:Math.abs(steps),converged:steps>0}};
          if(cfg.radius||cfg.clipHull){
            maskWorker=new Worker("plane.bundle.js");
            maskWorker.onerror=worker.onerror;
            maskWorker.onmessage=({data:{result,error}})=>{
              if(worker!==planeTask)return;
              if(result?.blankMask)for(let i=0;i<values.length;i++)if(result.blankMask[i]==="1")values[i]=0;
              worker.onmessage({data:{result:Object.assign(grid,result),error}});
            };
            maskWorker.postMessage({rows,cfg,maskGeometry:geometry});
          }else worker.onmessage({data:{result:grid}});
          return;
        }
        const count=g.nx*g.ny;
        const result=await transferArchive("planeFft",{size:(count+10)*8,write(buf){
          const a=new Float64Array(buf);
          const args=[cfg.value??1,1,0,0,0];
          if(method===1)args[1]=autoDown?(cfg.selection==="gcv"?-1:-2):cfg.alpha;
          if(method===3||method===4)args.splice(2,3,...cfg.match);
          if(method===5)args.splice(1,4,...cfg.band);
          if(method===6||method===7)args.splice(1,2,cfg.azimuth,cfg.exponent);
          if(method===8)args.splice(1,3,cfg.azimuth,...cfg.band);
          if(method>=9&&method<=11)args.splice(1,4,...cfg.field,cfg.amplitude,cfg.densityRatio);
          a.set([g.nx,g.ny,g.dx,g.dy,method,...args]);
          a.set(g.values,10);
        }},"FFT",()=>worker!==planeTask);
        const diagnostic=autoDown?{fallback:!!result.pop(),alpha:result.pop()}:{alpha:cfg.alpha};
        const output=method===15?Array.from({length:result[0]},(_,i)=>result.slice(1+3*i,4+3*i)):result;
        worker.onmessage({data:{result:output,diagnostic}});
      }catch(e){worker.onmessage({data:{error:e.message}});}
    }
  }:new Worker("plane.bundle.js");
  planeTask=worker;
  switchView("map");
  $("stopPlane").hidden=false;
  $("state").textContent="平面测网计算中…";
  worker.onerror=e=>{stopPlane();$("state").textContent="计算失败";toast(e.message||"平面计算线程异常");};
  worker.onmessage=({data:{result,error,diagnostic}})=>{
    if(worker!==planeTask)return;
    stopPlane();
    try{
      check(source===p,"测线已改变，未采用旧结果");
      check(!error,error);
      const output=finish(result,diagnostic);
      validatePlane(output);
      planeDisplay=output.power?"power":"grid";
      change(q=>{q.plane=output;},"平面测网　"+output.steps.at(-1));
      if(mappedResult?.source===source)mappedResult.source=p;
      if(output.power)$("state").textContent="径向平均功率谱　"+output.power.length+" 个频带";
      switchView("map");redrawAux();
    }catch(e){$("state").textContent="平面计算未采用";toast(e.message);}
  };
  worker.postMessage(data);
}
function planeExample(){
  const rows=[];
  for(let j=0;j<17;j++)for(let i=0;i<21;i++){
    const x=i*20,y=j*20;
    const peak=(a,b,r)=>Math.pow(1+((x-a)**2+(y-b)**2)/(r*r),-1.5);
    rows.push([x,y,78*peak(120,190,60)-53*peak(240,110,50)+34*peak(310,245,45)]);
  }
  return {rows,name:"合成磁异常　三峰示例",key:"mag"};
}
function planeInput(){
  check(p.mapData&&!p.mapData.features,"请先导入 XYZ 或平面重磁测点，也可在处理菜单打开平面示例");
  check(!/4326|4490|longlat/i.test(p.mapData.crs||p.crs||""),"请先投影到以米为单位的平面直角坐标系");
  const channel=currentChannel();
  if(channel){
    const layer=surveyLayer();
    if(p.mapData.survey)layer.rows=layer.rows.map((r,i)=>[...r,p.survey3d[i].z]);
    return {...layer,key:channel.key};
  }
  if(!p.mapData.survey)return p.mapData;
  const [type,key]=$("surveyLayer").value.split("-");
  check(type==="obs"||mappedResult?.source===p,"请先运行平面正演，或将通道切换到参考值");
  check(type==="pred"||Number.isFinite(p.survey3d[0][key]),"该通道没有观测值");
  const layer=surveyLayer();
  return {...layer,key,name:p.mapData.name+"　"+layer.name,rows:layer.rows.map((r,i)=>[...r,p.survey3d[i].z])};
}
function planeWizard(example=false,supplied=null){
  const input=supplied||(example?planeExample():planeInput());
  const {rows}=input;
  const [e0,e1]=limits(rows.map(r=>r[0])),[n0,n1]=limits(rows.map(r=>r[1]));
  const span=Math.max(e1-e0,n1-n0);
  check(e1>e0&&n1>n0,"测点需要覆盖东西和南北两个方向");
  const cols=new Set(rows.map(r=>r[0])).size,lines=new Set(rows.map(r=>r[1])).size;
  const complete=cols*lines===rows.length;
  const keep=complete&&!example&&cols>=4&&lines>=4&&cols<=4096&&lines<=4096;
  const z=rows[0].length===4?limits(rows.map(r=>r[3])):null;
  const varying=z&&z[1]-z[0]>1e-6;
  const choices=Object.entries(planeMethods).filter(([k])=>z||!["level","iterative"].includes(k));
  const fields=[
    ["数据通道",input.key||"grav",input.key?[[input.key,seriesNames[input.key]||"其他标量"]]:[["grav","重力 / mGal"],["mag","磁力 / nT"],["other","其他标量"]]],
    ["网格化方法",varying?(rows.length>700?"iterative":"level"):complete?"spline":rows.length>700?"local":"tps",choices],
    ["东西节点数",keep?cols:129],["南北节点数",keep?lines:129],["克里金实际变程 / m",+((span/3).toPrecision(5))]];
  if(z)fields.push(["目标高程 / m",z[1]],["最低点以下源深 / m",+(span/15).toPrecision(4)],["等效源阻尼",.01]);
  const localStart=fields.length;
  fields.push(["最近邻点数",12],["距离指数",2],["覆盖半径 / m（0 不限）",0]);
  if(z)fields.push(["每轴分块数",16],["迭代上限",150],["相对正规残差阈值",1e-6]);
  const hullIndex=fields.length;
  fields.push(["外推遮罩","none",[["none","允许外推"],["hull","裁切至测点凸包"]]]);
  const anisoIndex=fields.length;
  fields.push(["优势方位 / °",0],["各向异性比（1 各向同性）",1]);
  fieldsDialog("平面网格化　"+rows.length+" 点",fields,values=>{
    const [key,method,nx,ny,range,height,depth,damping]=values;
    const [neighbors,power,radius,tiles,iterations,tolerance]=values.slice(localStart,hullIndex);
    const clipHull=values[hullIndex]==="hull";
    const anisoAz=Number(values[anisoIndex]??0),anisoRatio=Number(values[anisoIndex+1]??1);
    const aniso=method==="local"&&anisoRatio>1?{azimuth:anisoAz,ratio:anisoRatio}:null;
    check(!varying||method==="level"||method==="iterative","测点高程不同，请选择等效源曲化平");
    check(Number.isFinite(radius)&&radius>=0,"覆盖半径必须为非负数");
    check(method!=="local"||(anisoRatio>=1&&anisoRatio<=20&&anisoAz>=0&&anisoAz<=180),"各向异性比须在 1–20，优势方位 0–180°");
    const cfg={method,nx,ny,range,height,depth,damping,neighbors,power,radius,clipHull,aniso,tiles,iterations,tolerance};
    if(example&&!p)blankWorkspace();
    runPlane({rows,cfg},g=>({...g,key,unit:input.unit||units[key]||"原单位",name:input.name,crs:example?"本地坐标":p.mapData.crs||p.crs||"本地坐标",
      steps:[planeMethods[method]+(g.relax?"　"+g.relax.iter+" 轮，"+(g.relax.converged?"已收敛":"未收敛"):method==="local"?"　k="+Math.min(neighbors,rows.length)+"，p="+power+(aniso?"，各向异性 "+anisoRatio+"× @"+anisoAz+"°":""):method==="kriging"?"　变程 "+range+" m":method==="iterative"?
        (g.iterative.matrixFree?"　无矩阵 ":"　")+g.iterative.count+" 源，"+g.iterative.step+" 轮，"+(g.iterative.converged?"已收敛":"未收敛")+"，RMSE "+g.fit.toPrecision(4):method==="level"?
        "　z="+height+" m，源深 "+depth+" m，阻尼 "+damping+"，RMSE "+g.fit.toPrecision(4):"")+(radius?"　覆盖半径 "+radius+" m，空白 "+(g.blanks||0):"")+(clipHull?"　凸包遮罩（外推 "+(g.extrapolated||0)+"，内空 "+(g.gapBlanks||0)+"）":"")]}));
  },"生成网格");
  const localHint=document.createElement("p");
  localHint.textContent=document.documentElement.lang==="en"
    ?"Larger neighborhoods smooth local extrema. With multiple similar peaks, a different peak may become the maximum."
    :"增大邻域可能平滑局部极值。多峰高度接近时，最大值可能切换到另一处峰顶。";
  localHint.textContent+=document.documentElement.lang==="en"?" A zero radius permits extrapolation. Cells without samples inside a positive radius are masked.":" 半径为 0 允许外推。设置正半径后，范围内无测点的节点留空。";
  const coverageHint=document.createElement("p");
  coverageHint.textContent=document.documentElement.lang==="en"?
    "A positive radius hides nodes without nearby observations after fitting. Zero allows extrapolation.":
    "按平面距离检查观测覆盖。正半径只遮罩拟合后无邻近测点的节点，不改变拟合参数。0 允许外推。";
  $("arg"+(localStart+2)).parentElement.after(localHint,coverageHint);
  const update=()=>{
    const method=$("arg1").value;
    localHint.hidden=method!=="local";coverageHint.hidden=!localHint.hidden;
    for(let i=4;i<fields.length;i++){
      const visible=i===hullIndex?true:i>=anisoIndex?method==="local":i===4?method==="kriging":i<localStart?["level","iterative"].includes(method):
        i===localStart+2?true:i<localStart+2?method==="local":method==="iterative";
      $("arg"+i).parentElement.hidden=!visible;
    }
  };
  $("arg1").onchange=update;update();
  const note=document.createElement("p");
  note.textContent=input.name+"。使用米制平面坐标。散点矩形边角可能外推。"+(p?.plane?"生成后替换当前网格，可撤销。":"")+(varying?"高程起伏 "+fmt(z[1]-z[0],2)+" m，需曲化平。":"三列数据按等高面处理。");
  $("dialogBody").append(note);
}
function planeProcess(){
  const g=p.plane;
  check(g,"请先生成平面网格");
  const opts=Object.entries(planeOps).filter(([k])=>!["rtp","lowRtp","pseudo"].includes(k)||g.key==="mag"&&g.unit==="nT");
  const wave=Math.max(g.dx,g.dy);
  fieldsDialog("二维 FFT　当前网格",[
    ["处理方法","up",opts],["延拓距离 / m",10],["化极阻尼",.08],["磁倾角 / °",p.field[0]],["磁偏角 / °",p.field[1]],
    ["短波截止 / m",2*wave],["短波通带 / m",4*wave],["长波通带 / m",16*wave],["长波截止 / m",32*wave],
    ["波矢方位（北起顺时针）/ °",90],["方向指数",4],["沿测线平滑 σ / m",10*wave],["跨线高通 σ / m",2*wave],["条纹扣除比例",.7],["幅度校正倾角 / °",Math.max(30,Math.abs(p.field[0]))],["Δρ / M（kg/m³ 每 A/m）",1000],["下延阻尼选择","manual",dampingChoices],["手动 α（1e-8 至 1）",.0025],["浅层深度 / m",2*wave],["深层深度 / m",10*wave],["深浅零频功率比",10]
  ],([op,distance,damping,I,D,a,b,c,d,azimuth,exponent,along,cross,ratio,amplitude,densityRatio,selection,alpha,shallow,deep,powerRatio])=>{
    const magnetic=["rtp","lowRtp","pseudo"].includes(op);
    const value=op==="micro"?ratio:magnetic?damping:distance;
    if(magnetic)check(damping>0&&Math.abs(I)<=90&&Math.abs(D)<=180,"检查阻尼、磁倾角和磁偏角");
    if(["up","down"].includes(op))check(value>0,"延拓距离应为正");
    const band=op==="micro"?[along,cross]:[a,b,c,d];
    if(op==="band")check(band.every((v,i)=>v>(i?band[i-1]:0)),"四个波长须为严格递增的正数");
    if(["direction","reject"].includes(op))check(azimuth>=0&&azimuth<=180&&exponent>=1&&exponent<=64,"方位 0–180°，指数 1–64");
    if(op==="down"&&selection==="manual")check(alpha>=1e-8&&alpha<=1,"阻尼应为 1e-8 至 1");
    const matched=["shallow","deep"].includes(op);
    if(matched)check(shallow>=0&&deep>shallow&&powerRatio>0,"须满足 0 ≤ 浅层深度 < 深层深度，功率比为正");
    const cfg={op,value,field:[I,D],band,azimuth,exponent,amplitude,densityRatio,selection,alpha,match:[shallow,deep,powerRatio]};
    runPlane({grid:g,cfg},(result,diagnostic)=>{
      if(op==="power")return {...g,power:result};
      const label=planeOps[op]+(matched?"　"+shallow+" / "+deep+" m，功率比 "+powerRatio:op==="micro"?"　测线 "+azimuth+"°，σ "+along+" / "+cross+" m，扣除 "+ratio:op==="band"?"　"+band.map(x=>fmt(x,3)).join(" / ")+" m":
        ["direction","reject"].includes(op)?"　波矢 "+azimuth+"°，指数 "+exponent:magnetic?" I="+I+"° D="+D+"° λ="+damping+(op==="lowRtp"?" Ia="+amplitude+"°":op==="pseudo"?" Δρ/M="+densityRatio:""):["up","down"].includes(op)?" "+value+" m"+(op==="down"?"　"+(diagnostic.fallback?"自动无解，回退":selection)+" α="+diagnostic.alpha.toPrecision(4):""):"");
      const unit=op==="pseudo"?"mGal":op==="tilt"?"°":["thdr","asa","vdr"].includes(op)?derivativeUnit(g.unit):g.unit;
      return {...g,...(op==="pseudo"?{key:"grav",name:"假重力　"+g.name}:{}),unit,values:result,power:null,euler:null,contact:null,steps:[...g.steps,label]};
    });
  },"应用到网格");
  const update=()=>{
    const op=$("arg0").value;
    $("arg9").parentElement.firstChild.textContent=op==="micro"?"测线方位（北起顺时针）/ °":"波矢方位（北起顺时针）/ °";
    for(let j=18;j<21;j++)$("arg"+j).parentElement.hidden=!["shallow","deep"].includes(op);
    $("arg16").parentElement.hidden=op!=="down";$("arg17").parentElement.hidden=op!=="down"||$("arg16").value!=="manual";
    const ratio=Number($("arg1").value)/Math.min(g.dx,g.dy);
    risk.textContent=["up","down"].includes(op)?"水平网格　延拓 "+fmt(ratio,2)+" 倍最小网距。"+(op==="down"&&ratio>2?"下延超过两倍网距，注意噪声放大。":""):"";
    $("arg14").parentElement.hidden=op!=="lowRtp";$("arg15").parentElement.hidden=op!=="pseudo";
    for(let i=1;i<=13;i++)$("arg"+i).parentElement.hidden=op==="micro"?![9,11,12,13].includes(i):i>10?true:i===1?!["up","down"].includes(op):i<=4?!["rtp","lowRtp","pseudo"].includes(op):i<=8?op!=="band":!["direction","reject"].includes(op);
  };
  const risk=document.createElement("p");$("dialogBody").append(risk);
  $("arg16").onchange=$("arg1").oninput=$("arg0").onchange=update;update();
  const note=document.createElement("div");
  analysisNote(note,[["处理记录",g.steps.join(" → ")||"原始网格"],["撤销","Ctrl + Z"]],
    "假重力输入原始磁异常，内部已含化极。带通按波长设置两端余弦过渡。波矢垂直条纹，南北条纹选 90° 抑制，微调平则填测线方位 0°。",
    ["增大低纬幅度倾角会减弱部分方向的幅值。","去条纹可能削弱同方向地质异常。","向下延拓可能放大噪声。"]);
  $("dialogBody").append(note);
}
function derivativeUnit(unit){
  const digits="⁰¹²³⁴⁵⁶⁷⁸⁹";
  const match=unit.match(/^(.*?)((?:\/m[⁰¹²³⁴⁵⁶⁷⁸⁹]*)+)$/);
  if(!match)return unit+"/m";
  const power=match[2].split("/m").slice(1).reduce((n,p)=>n+(p?Number([...p].map(d=>digits.indexOf(d)).join("")):1),1);
  return match[1]+"/m"+[...String(power)].map(d=>digits[d]).join("");
}
function planeWindow(view,zoom,x,y,panX=0,panY=0){
  zoom=Math.max(1,Math.min(32,zoom));
  const bound=v=>Math.max(0,Math.min(1-1/zoom,v));
  return {zoom,u:bound(view.u+x*(1/view.zoom-1/zoom)-panX/zoom),
    v:bound(view.v+y*(1/view.zoom-1/zoom)-panY/zoom)};
}
const spectralFits=new WeakMap();
function spectrumFit(power,f1,f2,magnetic){
  const data=power.filter(([k,v])=>v>0&&k>0&&k/(2*Math.PI)>=Math.min(f1,f2)&&k/(2*Math.PI)<=Math.max(f1,f2))
    .map(([k,v])=>[k/(2*Math.PI),Math.log10(v)]);
  const count=data.length;
  if(count<4)throw Error("请至少选中 4 个正功率频带");
  const mx=data.reduce((s,r)=>s+r[0],0)/count,my=data.reduce((s,r)=>s+r[1],0)/count;
  let xx=0,yy=0,xy=0;
  for(const [x,y] of data){xx+=(x-mx)**2;yy+=(y-my)**2;xy+=(x-mx)*(y-my);}
  if(!(xx>0&&yy>1e-24))throw Error("频带跨度或功率变化不足");
  const slope=xy/xx,intercept=my-slope*mx;
  return {count,slope,intercept,r2:Math.min(1,xy*xy/(xx*yy)),from:data[0][0],to:data.at(-1)[0],
    depth:magnetic&&slope<0?-slope*Math.LN10/(4*Math.PI):null};
}
function fitSummary(fit){
  const num=v=>Number(v.toPrecision(4));
  return fit.count+" 带　斜率 "+num(fit.slope)+"　R² "+num(fit.r2)+
    (fit.depth==null?"　不估深":"　表观深度 "+num(fit.depth)+" m");
}
function spectrumSelection(node,canvas,g,box,probe){
  const {upper,bottom,max}=box;
  const freq=x=>Math.max(0,Math.min(max,(x-65)*max/(node.clientWidth-95)));
  const drag=node.querySelector(".frequencyBand");
  let start=null;
  canvas.onpointerdown=e=>{
    if(e.button!==0||e.offsetY<upper||e.offsetY>bottom||e.offsetX<65||e.offsetX>node.clientWidth-30)return;
    canvas.setPointerCapture(e.pointerId);start=e.offsetX;
    Object.assign(drag.style,{left:start+"px",width:"0px",top:upper+"px",height:(bottom-upper)+"px"});drag.hidden=false;
  };
  canvas.onpointermove=e=>{
    if(start==null){$("planeReadout").textContent=probe(e.offsetX,e.offsetY);return;}
    const end=Math.max(65,Math.min(node.clientWidth-30,e.offsetX));
    drag.style.left=Math.min(start,end)+"px";drag.style.width=Math.abs(end-start)+"px";
    $("planeReadout").textContent=fmt(freq(start),6)+" → "+fmt(freq(end),6)+" 周期/m";
  };
  canvas.onpointercancel=canvas.onlostpointercapture=()=>{start=null;drag.hidden=true;};
  canvas.onpointerup=e=>{
    if(start==null)return;
    drag.hidden=true;
    const x=start;start=null;
    if(Math.abs(e.offsetX-x)<4)return;
    try{
      const fit=spectrumFit(g.power,freq(x),freq(e.offsetX),g.key==="mag"&&g.unit==="nT");
      spectralFits.set(g,fit);redrawAux();
    }catch(err){toast(err.message);}
  };
  canvas.ondblclick=()=>{spectralFits.delete(g);redrawAux();};
}
if(typeof module!=="undefined")module.exports={planeWindow,derivativeUnit,spectrumFit,planeBudget};
const fullPlane={zoom:1,u:0,v:0};
function installPlaneNavigation(node,canvas,box,probe){
  const {L,T,W,H}=box;
  const inside=e=>e.offsetX>=L&&e.offsetX<=L+W&&e.offsetY>=T&&e.offsetY<=T+H;
  const update=next=>{
    node.window2d=next;
    if(!node.refreshPlane)node.refreshPlane=requestAnimationFrame(()=>{node.refreshPlane=0;renderAux("map",node);});
  };
  canvas.onwheel=e=>{
    if(!inside(e))return;
    e.preventDefault();
    const v=node.window2d;
    update(planeWindow(v,v.zoom*(e.deltaY<0?1.25:.8),(e.offsetX-L)/W,(e.offsetY-T)/H));
  };
  canvas.ondblclick=()=>update(fullPlane);
  canvas.onpointerdown=e=>{
    if(!inside(e)||e.button!==0||node.window2d.zoom===1)return;
    canvas.setPointerCapture(e.pointerId);
    node.pan={x:e.clientX,y:e.clientY,view:node.window2d};
    canvas.style.cursor="grabbing";
  };
  canvas.onlostpointercapture=canvas.onpointerup=canvas.onpointercancel=()=>{
    node.pan=null;canvas.style.cursor="";
  };
  canvas.onpointermove=e=>{
    const pan=node.pan;
    if(pan){
      update(planeWindow(pan.view,pan.view.zoom,0,0,(e.clientX-pan.x)/W,(e.clientY-pan.y)/H));
      return;
    }
    canvas.style.cursor=inside(e)?"crosshair":"";
    $("planeReadout").textContent=probe(e.offsetX,e.offsetY);
    const cross=node.cross;
    cross.hidden=!inside(e);
    if(!cross.hidden)Object.assign(cross.style,{left:L+"px",top:T+"px",width:W+"px",height:H+"px",
      backgroundPosition:"0 "+(e.offsetY-T)+"px,"+(e.offsetX-L)+"px 0"});
  };
  canvas.onpointerleave=()=>{node.cross.hidden=true;$("planeReadout").textContent="";};
}
function planeContact(){
  const g=p.plane;
  check(g?.key==="mag"&&g.unit==="nT","请先准备等高磁异常网格（nT）");
  const step=Math.max(g.dx,g.dy);
  fieldsDialog("垂直接触带　SPI 与 Tilt-Depth",[
    ["最低解析信号幅值 / 峰值",g.contact?.threshold??.1],
    ["解点最小间距 / m",g.contact?.spacing??4*step],
    ["单侧搜索范围 / m",g.contact?.range??30*step],
    ["输入条件","check",[["check","请核对输入条件"],["pole","已化极或等效垂直磁化"]]]
  ],([threshold,spacing,range,confirmed])=>{
    check(confirmed==="pole","请先完成化极，或确认输入符合垂直磁化条件");
    runPlane({grid:g,cfg:{op:"contact",contact:{threshold,spacing,range}}},result=>({...g,power:null,euler:null,contact:result}));
  },"沿零值线估深");
  const note=document.createElement("p");
  note.textContent="两法均从观测面向下计深。只保留沿法线找到 ±45° 的点。图中依次标出 SPI / Tilt-Depth，完整结果见成果表。此操作替换当前解点层，可撤销。";
  $("dialogBody").append(note);
}
function planeEuler(){
  const g=p.plane;
  check(g,"请先网格化等高面数据");
  const prev=g.euler||{},step=Math.max(g.dx,g.dy);
  fieldsDialog("三维 Euler 反褶积　滑动窗口",[
    ["构造指数（0–5，须大于零）",prev.index??(g.key==="mag"?3:2)],
    ["窗口边长（奇数节点）",prev.width??15],["滑动步长（节点）",prev.stride??Math.max(2,Math.ceil(Math.max(g.nx,g.ny)/100))],
    ["空间聚类半径 / m",prev.radius??step*4],["最少解数",prev.minCount??3],["最大相对残差",prev.maxError??.35]
  ],([index,width,stride,radius,minCount,maxError])=>{
    const euler={index,width,stride,radius,minCount,maxError};
    runPlane({grid:g,cfg:{op:"euler",euler}},result=>({...g,power:null,euler:result,contact:null}));
  },"定位并聚类");
  const note=document.createElement("p");
  note.textContent="深度从当前水平观测面向下计。默认指数仅供试算，须按目标体和输入场选择。十字标记为解簇均值，成果菜单可导出全部解簇。";
  $("dialogBody").append(note,mkButton("多窗口与指数稳定性扫描",()=>{
    const index=Number($("arg0").value),width=Number($("arg1").value),stride=Number($("arg2").value);
    const radius=Number($("arg3").value),minCount=Number($("arg4").value),maxError=Number($("arg5").value);
    setTimeout(()=>{
      dialog("Euler 多窗口与构造指数扫描",'<p id="esStatus" role="status">正在计算多组窗宽与构造指数…</p><div id="esOut"></div>',null,null,true);
      const w=new Worker("plane.bundle.js");
      const dlg=$("dialog"),stop=()=>{w.terminate();dlg.removeEventListener("close",stop);};
      dlg.addEventListener("close",stop);
      w.onerror=e=>{stop();if($("esStatus"))$("esStatus").textContent="扫描失败："+(e.message||"worker error");};
      w.onmessage=({data:{result,error}})=>{
        stop();
        if(!$("esStatus"))return;
        if(error){$("esStatus").textContent="扫描失败："+error;return;}
        $("esStatus").textContent=`有效组合 ${result.okCount}/${result.total} · 主簇深度跨度 ${result.depthSpread==null?"无法计算":result.depthSpread.toPrecision(4)+" m"}（仅供参考，不给出单一确定深度）`;
        const tbl=document.createElement("table");
        tbl.innerHTML="<tr><th>N</th><th>窗宽</th><th>状态</th><th>通过/总窗</th><th>解簇数</th><th>主簇深 / m</th><th>深度 σ / m</th><th>水平 σ / m</th><th>投票</th><th>弱场 / 病态 / 越界 / 高残差 / 小簇</th></tr>"+
          result.cases.map(c=>c.ok
            ?`<tr><td>${c.index}</td><td>${c.width}</td><td>有解</td><td>${c.accepted}/${c.windows}</td><td>${c.clusters}</td><td>${c.topZ.toPrecision(4)}</td><td>${c.stdZ.toPrecision(3)}</td><td>${c.stdH.toPrecision(3)}</td><td>${c.topCount}</td><td>${Object.values(c.rejected).join(" / ")}</td></tr>`
            :`<tr><td>${c.index}</td><td>${c.width}</td><td>无解</td><td colspan="7" style="text-align:left">${textEscape(c.reason||"")}</td></tr>`).join("");
        $("esOut").replaceChildren(tbl);
        $("actions").prepend(mkButton("导出扫描 CSV",()=>{
          const csv="index,width,ok,accepted,windows,clusters,topZ_m,stdZ_m,stdH_m,topCount,flat,singular,bounds,error,smallCluster,reason\r\n"+
            result.cases.map(c=>[c.index,c.width,c.ok?1:0,c.accepted,c.windows,c.clusters,c.topZ??"",c.stdZ??"",c.stdH??"",c.topCount??"",...(c.rejected?Object.values(c.rejected):["","","","",""]),JSON.stringify(c.reason||"")].join(",")).join("\r\n");
          exportText("euler-stability",csv,"csv").catch(reportFailure);
        }));
      };
      w.postMessage({grid:g,cfg:{op:"eulerStability",index,width,stride,radius,minCount,maxError}});
    },0);
  }));
}
function planeCVDialog(){
  const input=planeInput();
  const {rows}=input;
  const [e0,e1]=limits(rows.map(r=>r[0])),[n0,n1]=limits(rows.map(r=>r[1]));
  const span=Math.max(e1-e0,n1-n0);
  fieldsDialog("测网沿线留出验证（Leave-Line-Out CV）",[
    ["插值算法","local",[["local","局部反距离加权"],["tps","薄板样条"],["kriging","普通克里金"],["curvature","最小曲率"],["bidirN","Bi-dir 南北线"],["bidirE","Bi-dir 东西线"]]],
    ["测线方向","auto",[["auto","自动识别平行线"],["ns","南北测线（按东坐标分组）"],["ew","东西测线（按北坐标分组）"]]],
    ["各向异性比（local，1=同性）",1],["优势方位 / °",0],["克里金变程 / m",+((span/3).toPrecision(5))]
  ],([method,axis,anisoRatio,anisoAz,range])=>{
    const aniso=method==="local"&&anisoRatio>1?{ratio:anisoRatio,azimuth:anisoAz}:null;
    check(method!=="local"||(anisoRatio>=1&&anisoRatio<=20&&anisoAz>=0&&anisoAz<=180),"各向异性比须在 1–20，优势方位 0–180°");
    const cfg={op:"leaveLineOutCV",method,axis,range,aniso};
    $("dialog").addEventListener("close",()=>{
    dialog("留线交叉验证计算中",'<p id="cvStatus" role="status">正在逐线留出并插值评估…</p><div id="cvOut"></div>',null,null,true);
    const w=new Worker("plane.bundle.js");
    const dlg=$("dialog"),stop=()=>{w.terminate();dlg.removeEventListener("close",stop);};
    dlg.addEventListener("close",stop);
    w.onerror=e=>{stop();if($("cvStatus"))$("cvStatus").textContent="验证失败："+(e.message||"worker error");};
    w.onmessage=({data:{result,error}})=>{
      stop();
      if(!$("cvStatus"))return;
      if($("dialogTitle"))$("dialogTitle").textContent="留线交叉验证结果";
      if(error){$("cvStatus").textContent="验证失败："+error;return;}
      const unit=input.unit||units[input.key]||"";
      $("cvStatus").textContent="方向 "+result.axis.toUpperCase()+"　评估 "+result.linesTested+"/"+result.linesTotal+" 条测线　有效点 "+result.evaluated+"（跳过 "+result.skipped+"，未抽取 "+result.unsampled+"）　总体 RMSE "+result.rmse.toPrecision(4)+" "+unit+"　MAE "+result.mae.toPrecision(4)+"　偏差 "+result.bias.toPrecision(4);
      const table=document.createElement("table");
      table.innerHTML="<tr><th>线序</th><th>线坐标 / m</th><th>点数</th><th>RMSE</th><th>MAE</th><th>偏差</th><th>最大 |Δ|</th></tr>"+
        result.perLine.map(r=>`<tr><td>${r.line}</td><td>${fmt(r.coord,2)}</td><td>${r.n}</td><td>${r.rmse.toPrecision(4)}</td><td>${r.mae.toPrecision(4)}</td><td>${r.bias.toPrecision(4)}</td><td>${r.maxAbs.toPrecision(4)}</td></tr>`).join("");
      $("cvOut").replaceChildren(table);
      $("actions").prepend(mkButton("导出 CV CSV",()=>{
        const csv="line,coord_m,n,rmse,mae,bias,max_abs\r\n"+result.perLine.map(r=>[r.line,r.coord,r.n,r.rmse,r.mae,r.bias,r.maxAbs].join(",")).join("\r\n");
        exportText("plane-line-cv",csv,"csv").catch(reportFailure);
      }));
    };
    w.postMessage({rows,cfg});
    },{once:true});
  },"开始验证");
}
function planeControls(node,row){
  row.classList.add("planeControls");
  const select=document.createElement("select");select.id="planeDisplay";select.title="平面显示内容";
  select.onchange=()=>{planeDisplay=select.value;redrawAux();};
  for(const [key,title] of [["raw","原测点"],["grid","网格场"],["power","功率谱"]])select.add(new Option(title,key));
  const stop=mkButton("停止",()=>{stopPlane();$("state").textContent="平面任务已停止";});
  stop.id="stopPlane";stop.hidden=true;
  const style=mkButton("图层",()=>fieldsDialog("平面图层",[
    ["等值线与标注",String(+planeLines),[["1","显示"],["0","隐藏"]]],
    ["阴影浮雕",String(+planeRelief),[["1","显示"],["0","隐藏"]]]
  ],([a,b])=>{planeLines=a==="1";planeRelief=b==="1";redrawAux();}));
  const reset=mkButton("全图",()=>{node.window2d=fullPlane;redrawAux();});
  reset.id="planeReset";reset.title="滚轮缩放，拖动平移，双击恢复全图";
  node.insertAdjacentHTML("beforeend",'<div class="frequencyBand" hidden></div>');
  node.cross=document.createElement("div");node.cross.className="planeCross";node.cross.hidden=true;node.append(node.cross);
  row.append(select,reset,mkButton("网格化",()=>planeWizard()),mkButton("留线验证",planeCVDialog),mkButton("二维 FFT",planeProcess),mkButton("Euler",planeEuler),mkButton("SPI",planeContact),style,mkButton("成果",planeExport),stop);
  const status=document.createElement("div");status.id="planeReadout";node.append(status);
}
async function planeVector(g,type){
  const ctx=new libs.Context(1200,900);
  ctx.fillStyle="#ffffff";ctx.fillRect(0,0,1200,900);
  ctx.vectorMap=true;
  paintPlane(ctx,g,1200,900,0,false);
  const root=ctx.getSvg();
  root.setAttribute("viewBox","0 0 1200 900");
  const svg=ctx.getSerializedSvg();
  if(type==="svg")return exportText("平面等值线",svg,"svg");
  const paper=$("paper");
  paper.replaceChildren();
  insertGraphic(paper,svg);
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  return exportText("平面等值线","","pdf");
}
function planeExport(){
  const g=p.plane;check(g,"请先生成平面网格");
  const options=[["grd","Surfer ASCII 网格 (.grd)"],["csv","网格 CSV"],["dat","三列 E N 值 (.dat)"],["png","白底图件 PNG"],["svg","平面等值线 SVG"],["pdf","平面等值线 PDF"],["json","网格与处理记录 JSON"]];
  if(g.contact)options.push(["contact","SPI 与 Tilt-Depth 解点 CSV"]);
  if(g.euler)options.push(["euler","Euler 解簇 CSV"]);
  if(g.power)options.push(["spectrum","径向谱 CSV"]);
  if(spectralFits.has(g))options.push(["fit","选段拟合 CSV"]);
  fieldsDialog("平面成果导出",[["输出内容",planeDisplay==="power"&&g.power?"spectrum":"grd",options]],([type])=>{
    if(g.values.length>4194304&&["grd","dat","csv","json"].includes(type))throw Error("大网格请用 Ctrl+S 保存完整 GMPZ 工区，避免文本超限");
    if(type==="svg"||type==="pdf")return planeVector(g,type).catch(reportFailure);
    let ext=type,data;
    if(type==="png"){
      const canvas=document.createElement("canvas"),ctx=surface(canvas,1200,900,(p.dpi||300)/120);
      ctx.fillStyle="white";ctx.fillRect(0,0,1200,900);
      paintPlane(ctx,g,1200,900,0,planeDisplay==="power"&&g.power);
      data=pngWithResolution(canvas,p.dpi||300);
    }else if(type==="json")data=JSON.stringify(g.blankMask?{...g,values:g.values.map((v,i)=>g.blankMask[i]==="1"?null:v)}:g);
    else if(type==="fit"){
      ext="csv";
      const f=spectralFits.get(g);
      data="from_cycles_m,to_cycles_m,count,slope_log10,intercept_log10,R2,apparent_depth_m\r\n"+
        [f.from,f.to,f.count,f.slope,f.intercept,f.r2,f.depth].join(",")+"\r\n";
    }else if(type==="contact"){
      const r=g.contact;
      ext="csv";data="E_m,N_m,SPI_m,TiltDepth_m,minus45_m,plus45_m,relative_strength,min_signal,spacing_m,range_m\r\n"+
        r.rows.map(row=>[...row,r.threshold,r.spacing,r.range].join(",")).join("\r\n");
    }else if(type==="euler"){
      const r=g.euler;
      ext="csv";data="E_m,N_m,depth_below_plane_m,background,relative_error,count,index,width,stride,radius_m,min_count,max_error\r\n"+
        r.clusters.map(c=>[...c,r.index,r.width,r.stride,r.radius,r.minCount,r.maxError].join(",")).join("\r\n");
    }else if(type==="spectrum"){
      ext="csv";data="frequency_cycles_per_m,mean_power,count\r\n"+g.power.map(([r,v,n])=>[r/(2*Math.PI),v,n].join(",")).join("\r\n");
    }else data=planeText(g,type);
    return exportText("平面测网_"+(type==="fit"?"选段拟合":type==="spectrum"?"功率谱":"成果"),data,ext);
  },"保存");
}
function planeText(g,type){
  const {nx,ny,x0,y0,dx,dy,values}=g;
  const lines=[];
  if(type==="grd"){
    lines.push("DSAA",nx+" "+ny,x0+" "+(x0+dx*(nx-1)),y0+" "+(y0+dy*(ny-1)),validPlaneRange(g).join(" "));
    for(let j=0;j<ny;j++)lines.push(values.slice(j*nx,(j+1)*nx).map((v,i)=>g.blankMask?.[j*nx+i]==="1"?"1.70141e38":v).join(" "));
  }else{
    if(type==="csv")lines.push("\uFEFFE_m,N_m,value_"+g.unit);
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)if(g.blankMask?.[j*nx+i]!=="1")lines.push([x0+i*dx,y0+j*dy,values[j*nx+i]].join(type==="csv"?",":"\t"));
  }
  return lines.join("\r\n")+"\r\n";
}

function planeView(node,canvas,ctx,w,h){
  if(activePlaneStore&&activePlaneStore.source!==p.plane?.values)activePlaneStore=null;
  const g=p.plane,select=$("planeDisplay"),panel=node.querySelector(".planeControls");
  select.hidden=!g;
  if(!g)planeDisplay="raw";
  else if(planeDisplay==="power"&&!g.power)planeDisplay="grid";
  select.options[2].disabled=!g?.power;select.value=planeDisplay;
  syncChannels();
  for(const button of panel.querySelectorAll(".stationOnly"))button.hidden=!p.survey3d?.length;
  $("planeReadout").textContent="";
  node.cross.hidden=true;
  node.querySelector(".frequencyBand").hidden=true;
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=null;
  canvas.onwheel=canvas.ondblclick=canvas.onpointerdown=canvas.onpointermove=canvas.onpointerleave=null;
  canvas.style.cursor="";
  if(node.planeSource!==g){node.planeSource=g;node.window2d=fullPlane;node.pan=null;}
  $("planeReset").hidden=planeDisplay!=="grid";
  if(planeDisplay==="raw")return false;
  node.links=null;node.querySelector(".stationMarker").hidden=true;
  canvas.onclick=null;canvas.onpointermove=null;
  const y=panel.offsetHeight+10;
  if(w<310||h-y<200){caption(ctx,"请扩大平面视图",16,y+24);return true;}
  const box={};
  const probe=paintPlane(ctx,g,w,h,y,planeDisplay==="power",node.window2d,box);
  if(planeDisplay==="grid"){
    $("planeReset").textContent=node.window2d.zoom===1?"全图":fmt(node.window2d.zoom,2)+"×　全图";
    installPlaneNavigation(node,canvas,box,probe);return true;
  }
  spectrumSelection(node,canvas,g,box,probe);
  canvas.onpointerleave=()=>{$("planeReadout").textContent="";};
  return true;
}
let activePlaneStore=null;
function planeTiles(g){
  if(activePlaneStore?.source===g.values&&activePlaneStore.store.nx===g.nx&&activePlaneStore.store.ny===g.ny)
    return activePlaneStore;
  const {nx,ny,values}=g,tileSize=128;
  const store=new PagedTileStore({nx,ny,tileSize,maxBytes:16*1024*1024,loadTile(tx,ty){
    const x=tx*tileSize,y=ty*tileSize,w=Math.min(tileSize,nx-x),h=Math.min(tileSize,ny-y);
    const tile=new Float64Array(w*h);
    for(let j=0;j<h;j++)for(let i=0;i<w;i++)tile[j*w+i]=values[(y+j)*nx+x+i];
    return tile;
  }});
  return activePlaneStore={source:values,store,range:limits(values)};
}
function paintPlane(ctx,g,w,h,top,power,viewport=fullPlane,box={}){
  const raw=g;
  if(!power&&!g.blankMask&&g.nx*g.ny>1500000){
    const {u,v,zoom}=viewport;
    const nx=Math.min(g.nx,Math.max(4,Math.ceil(w*zoom)),Math.max(4,Math.ceil(1024*zoom)));
    const ny=Math.min(g.ny,Math.max(4,Math.ceil(h*zoom)),Math.max(4,Math.ceil(1024*zoom)));
    // Restrict the preview to the visible window; cursor values always use the source.
    const cols=Math.max(4,Math.min(1024,Math.ceil(nx/zoom))),rows=Math.max(4,Math.min(1024,Math.ceil(ny/zoom)));
    const x=u*(g.nx-1),y=(1-v-1/zoom)*(g.ny-1);
    const sx=(g.nx-1)/zoom/(cols-1),sy=(g.ny-1)/zoom/(rows-1);
    const preview=planeTiles(g).store.sampleWindow(x,y,sx,sy,cols,rows);
    g={...g,nx:cols,ny:rows,x0:g.x0+x*g.dx,y0:g.y0+y*g.dy,dx:sx*g.dx,dy:sy*g.dy,values:preview};
    viewport=fullPlane;
  }
  const {x0,y0,dx,dy,nx,ny,values,unit}=g;
  const name=power?"径向平均功率谱　"+g.steps.at(-1):g.steps.at(-1);
  const ink=ctx.dark?"#dae6ee":"#182733";
  const print=top===0;
  const label=(s,x,y,align="left",bold=false,size=12)=>caption(ctx,s,x,y,ink,size+(print?4:0),align,bold);
  ctx.save();
  ctx.beginPath();ctx.rect(0,top,w,55);ctx.clip();
  label((g.contact&&!power?"SPI / Tilt-Depth (m)　"+g.contact.rows.length+" 点　":g.euler&&!power?"Euler　SI "+g.euler.index+"　"+g.euler.clusters.length+" 簇 / "+g.euler.accepted+" 解 / "+g.euler.count+" 窗　":"")+name,16,top+13,"left",true,14);
  label(g.name+"　"+raw.nx+" × "+raw.ny+(g===raw?"":"　抽样显示")+"　"+unit+"　"+g.crs,16,top+35);
  ctx.restore();
  const bottom=h-68,upper=top+(power?90:66);
  if(power){
    const rows=g.power.map(([k,v,n])=>[k/(2*Math.PI),Math.log10(Math.max(v,1e-30)),n]);
    const [lo,hi]=limits(rows.map(r=>r[1]));
    const max=rows.at(-1)[0],X=x=>65+x/max*(w-95),Y=y=>bottom-(y-lo+1)/(hi-lo+2)*(bottom-upper);
    Object.assign(box,{upper,bottom,max});
    const fit=spectralFits.get(g);
    if(fit){
      ctx.fillStyle=ctx.dark?"#58b6ff20":"#337fc718";
      ctx.fillRect(X(fit.from),upper,X(fit.to)-X(fit.from),bottom-upper);
      label(fitSummary(fit),65,upper-26,"left",true);
    }else if(!print)label("拖选至少四个频带拟合，双击清除。深度仅作试算。",65,upper-26);
    for(const t of ticks(lo-1,hi+1,6)){
      line(ctx,65,Y(t),w-30,Y(t),"#e3e8f0");label(fmt(t),57,Y(t),"right");
    }
    for(const t of ticks(0,max,Math.max(2,Math.floor(w/105))))label(+t.toPrecision(4),X(t),bottom+18,"center");
    path(ctx,rows,X,Y);ctx.strokeStyle=ctx.dark?"#80d2ff":"#18598c";ctx.lineWidth=1.7;ctx.stroke();
    if(fit){
      ctx.save();ctx.beginPath();ctx.rect(65,upper,w-95,bottom-upper);ctx.clip();
      ctx.beginPath();ctx.moveTo(X(fit.from),Y(fit.intercept+fit.slope*fit.from));
      ctx.lineTo(X(fit.to),Y(fit.intercept+fit.slope*fit.to));
      ctx.strokeStyle=ctx.dark?"#ffc466":"#b9471a";ctx.lineWidth=2.5;ctx.stroke();ctx.restore();
    }
    label("log₁₀ P",9,upper-9);label("空间频率 / 周期·m⁻¹",w/2,bottom+40,"center");
    return x=>{
      const [f,v,n]=rows.reduce((a,b)=>Math.abs(X(a[0])-x)<Math.abs(X(b[0])-x)?a:b);
      return "频率 "+f.toPrecision(5)+" /m　波长 "+fmt(1/f,2)+" m　log₁₀ P "+fmt(v)+"　"+n+" 项";
    };
  }
  const spanX=(nx-1)*dx,spanY=(ny-1)*dy;
  const scale=Math.min((w-185)/spanX,(bottom-upper)/spanY);
  const W=spanX*scale,H=spanY*scale,L=80+(w-185-W)/2,T=upper+(bottom-upper-H)/2;
  Object.assign(box,{L,T,W,H});
  const {u,v:vertical,zoom}=viewport;
  const west=x0+u*spanX,south=y0+(1-vertical-1/zoom)*spanY;
  const X=i=>L+(i*dx*scale-u*W)*zoom,Y=j=>T+((1-vertical)*H-j*dy*scale)*zoom;
  const [lo,hi]=activePlaneStore?.source===raw.values?activePlaneStore.range:validPlaneRange(raw),limit=Math.max(Math.abs(lo),Math.abs(hi))||1;
  const raster=document.createElement("canvas");raster.width=nx;raster.height=ny;
  const c=raster.getContext("2d"),image=c.createImageData(nx,ny);
  const stops=typeof getPaletteStops==="function"?getPaletteStops(p?.palette||"diverging-rdbu",!!ctx.dark,p?.cbMode||"none"):(ctx.dark?nightPalette:palette);
  const colors=stops.map(s=>[1,3,5].map(k=>parseInt(s.slice(k,k+2),16)));
  const cSpan=colors.length-1;
  const at=(i,j)=>values[j*nx+i];
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
    if(g.blankMask?.[j*nx+i]==="1")continue;
    const pos=Math.max(0,Math.min(cSpan,(0.5+0.5*at(i,j)/limit)*cSpan)),m=Math.min(cSpan-1,Math.floor(pos)),q=pos-m;
    const off=4*((ny-1-j)*nx+i);
    let shade=1;
    if(planeRelief&&!g.blankMask){
      const sx=(at(Math.min(i+1,nx-1),j)-at(Math.max(i-1,0),j))/dx;
      const sy=(at(i,Math.min(j+1,ny-1))-at(i,Math.max(j-1,0)))/dy;
      shade+=.22*Math.tanh((sx-sy)*Math.min(spanX,spanY)/(14*limit));
    }
    for(let k=0;k<3;k++)image.data[off+k]=(colors[m][k]*(1-q)+colors[m+1][k]*q)*shade;
    image.data[off+3]=255;
  }
  c.putImageData(image,0,0);
  ctx.save();ctx.beginPath();ctx.rect(L,T,W,H);ctx.clip();
  if(g.blankMask)ctx.imageSmoothingEnabled=false;
  ctx.drawImage(raster,.5+u*(nx-1),.5+vertical*(ny-1),(nx-1)/zoom,(ny-1)/zoom,L,T,W,H);
  if(p.mapPhoto&&(!p.mapPhoto.crs||!g.crs||p.mapPhoto.crs===g.crs))
    drawRegistered(ctx,p.mapPhoto,x=>X((x-x0)/dx),y=>Y((y-y0)/dy));
  ctx.font=(print?15:12)+'px "Segoe UI","Microsoft YaHei UI",sans-serif';
  const labels=[];
  if((planeLines||ctx.vectorMap)&&hi-lo>1e-12*limit){
    const levels=ticks(lo,hi,12);
    for(const [index,v] of levels.entries()){
      ctx.beginPath();
      const text=String(+v.toPrecision(4)),pad=Math.ceil(ctx.measureText(text).width/2)+5;
      let spot=null;
      for(let j=0;j<ny-1;j++)for(let i=0;i<nx-1;i++){
        if(g.blankMask){
          const n=j*nx+i,m=g.blankMask;
          if(m[n]==="1"||m[n+1]==="1"||m[n+nx]==="1"||m[n+nx+1]==="1")continue;
        }
        const a=at(i,j),b=at(i+1,j),d=at(i,j+1),e=at(i+1,j+1);
        if(v<Math.min(a,b,d,e)||v>=Math.max(a,b,d,e))continue;
        const hits=[];
        if((a>v)!==(b>v))hits.push([X(i+(v-a)/(b-a)),Y(j)]);
        if((b>v)!==(e>v))hits.push([X(i+1),Y(j+(v-b)/(e-b))]);
        if((e>v)!==(d>v))hits.push([X(i+(v-d)/(e-d)),Y(j+1)]);
        if((d>v)!==(a>v))hits.push([X(i),Y(j+(v-a)/(d-a))]);
        if(hits.length===4&&((a+e+b+d)/4>v)!==(a>v))hits.unshift(hits.pop());
        for(let k=0;k<hits.length;k+=2){
          const [x,y]=hits[k];ctx.moveTo(x,y);ctx.lineTo(...hits[k+1]);
          if(!spot&&index%2===0&&x>L+pad&&x<L+W-pad&&y>T+14&&y<T+H-14&&
             labels.every(([cx,t,,r])=>Math.abs(x-cx)>r+pad+6||Math.abs(y-t)>30))spot=[x,y,text,pad];
        }
      }
      ctx.strokeStyle=ctx.vectorMap?"#344c60":ctx.dark?"#d6e5ef99":"#26384990";ctx.lineWidth=v===0?1.35:index%2?.55:.95;ctx.stroke();
      if(spot)labels.push(spot);
    }
  }
  for(const [x,y,v,pad] of labels){
    ctx.fillStyle=ctx.vectorMap?"#ffffff":ctx.dark?"#14171cee":"#ffffffdf";ctx.fillRect(x-pad,y-10,pad*2,20);label(v,x,y,"center",false,11);
  }
  if(g.contact){
    const placed=[];
    for(const [east,north,spi,td] of g.contact.rows){
      const x=X((east-x0)/dx),y=Y((north-y0)/dy);
      if(x<L||x>L+W||y<T||y>T+H)continue;
      ctx.fillStyle="#151f32";ctx.strokeStyle="#ffffff";ctx.lineWidth=1;
      ctx.beginPath();ctx.arc(x,y,3,0,2*Math.PI);ctx.fill();ctx.stroke();
      if(placed.length<10&&x<L+W-105&&y>T+12&&y<T+H-12&&placed.every(([a,b])=>Math.abs(a-x)>110||Math.abs(b-y)>42)){
        placed.push([x,y,spi,td]);
      }
    }
    for(const [x,y,spi,td] of placed){
        ctx.fillStyle=ctx.dark?"#14171c":"#fff";ctx.fillRect(x+6,y-10,97,20);
        label(Number(spi.toPrecision(3))+" / "+Number(td.toPrecision(3)),x+9,y,"left",true,11);
    }
  }
  if(g.euler){
    const depthLabels=[];
    for(const [i,[east,north,depth]] of g.euler.clusters.entries()){
      const x=X((east-x0)/dx),y=Y((north-y0)/dy);
      if(x<L||y<T||x>L+W||y>T+H)continue;
      for(const [color,width] of [["#ffffff",4],["#111827",1.8]]){
        ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();ctx.moveTo(x-6,y);ctx.lineTo(x+6,y);ctx.moveTo(x,y-6);ctx.lineTo(x,y+6);ctx.stroke();
      }
      if(i<6&&x<L+W-78&&depthLabels.every(([a,b])=>Math.abs(x-a)>77||Math.abs(y-b)>24)){
        depthLabels.push([x,y]);
        ctx.fillStyle=ctx.dark?"#14171c":"#ffffff";ctx.fillRect(x+7,y-10,70,20);
        label(Number(depth.toPrecision(3))+" m",x+9,y,"left",true,11);
      }
    }
  }
  if(!print&&typeof drawQcOverlay==="function"&&(!g.crs||!p.crs||g.crs===p.crs))
    drawQcOverlay(ctx,e=>X((e-x0)/dx),n=>Y((n-y0)/dy));
  ctx.restore();ctx.strokeStyle=ink;ctx.lineWidth=1;ctx.strokeRect(L,T,W,H);
  if(ctx.cartography?.showAxes!==false){
  for(const t of ticks(west,west+spanX/zoom,Math.max(1,Math.floor(W/95))))label(fmt(t,3),X((t-x0)/dx),T+H+16,"center");
  for(const t of ticks(south,south+spanY/zoom,Math.max(1,Math.floor(H/50))))label(fmt(t,3),L-7,Y((t-y0)/dy),"right");
  const en=ctx.cartography?.lang==="en";
  label(en?"Easting / m":"东坐标 / m",L+W/2,T+H+38,"center");label(en?"N / m":"北 / m",L-8,T-14,"right");
  }
  if(ctx.cartography?.showColorbar!==false){
  const bx=L+W+20;
  ctx.fillStyle=scaleGradient(ctx,upper,bottom);ctx.fillRect(bx,upper,11,bottom-upper);
  for(const v of [-1,-.5,0,.5,1])label(+(v*limit).toPrecision(3),bx+16,upper+(bottom-upper)*(1-v)/2);
  label(unit,bx,upper-14);
  }
  return (x,y)=>{
    if(x<L||x>L+W||y<T||y>T+H)return "";
    const i=Math.round((u+(x-L)/W/zoom)*(nx-1)),j=Math.round((1-vertical-(y-T)/H/zoom)*(ny-1));
    const col=Math.round((x0-raw.x0+(x-L)/W*spanX/zoom+u*spanX)/raw.dx);
    const row=Math.round((y0-raw.y0+(1-vertical-(y-T)/H/zoom)*spanY)/raw.dy);
    if(raw.extrapMask?.[row*raw.nx+col]==="1")return "外推区 · 超出测点凸包";
    if(raw.blankMask?.[row*raw.nx+col]==="1")return "空白区 · 搜索半径内无测点";
    return "节点 E "+fmt(raw.x0+col*raw.dx)+"　N "+fmt(raw.y0+row*raw.dy)+" m　"+raw.values[row*raw.nx+col].toPrecision(6)+" "+unit;
  };
}
