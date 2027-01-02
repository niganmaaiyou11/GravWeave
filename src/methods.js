"use strict";
function batchLines(){
  const lines=[p,...p.lines];
  const list=lines.map((s,i)=>'<label class="row"><input style="width:18px;margin-right:8px" type="checkbox" checked value="'+i+'">'+
    textEscape(s.lineName)+"　"+s.terrain.length+" 点</label>").join("");
  dialog("按测线导出成果包","<p>每条勾选的测线输出当前物理模式的完整曲线图、测点 DAT 和曲线 CSV。</p>"+list,"生成 ZIP",()=>{
    const chosen=Array.from($("dialogBody").querySelectorAll(":checked"),el=>+el.value);
    check(chosen.length,"请至少选一条测线");
    const original={p,extent,profile,processed,ref,selected,view,displayLayer,customLimits,single:visible.single};
    const data={};
    let size=0;
    try{
      visible.single=false;displayLayer=false;ref=null;
      for(const i of chosen){
        p=lines[i];
        customLimits=p.colorLimits||{};
        extent=[p.terrain[0][0],p.terrain.at(-1)[0]];
        processed=processData(p);
        computeProfile();
        const prefix=String(i+1).padStart(2,"0")+"_"+(/^[a-z0-9_-]+$/i.test(p.lineName)?p.lineName:"line");
        const png=imageData("profile"),dat=curveFile(true),csv=curveFile();
        size+=png.length+dat.length+csv.length;
        check(size<52000000,"图件过多，请减少本次选中的测线数");
        data[prefix+".png"]=png;data[prefix+".dat"]=dat;data[prefix+".csv"]=csv;
      }
    }finally{
      ({p,extent,profile,processed,ref,selected,view,displayLayer,customLimits}=original);
      visible.single=original.single;
    }
    exportText("多测线成果",data,"zip");
  });
}
// 修正 Gram-Schmidt 求解小型最小二乘问题，秩不足时明确拒绝求解。
function leastSquares(columns,target){
  const q=[],coef=[],r=columns.map(()=>new Float64Array(columns.length));
  const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
  for(let i=0;i<columns.length;i++){
    const v=Float64Array.from(columns[i]);
    for(let j=0;j<i;j++){
      r[j][i]=dot(v,q[j]);
      for(let k=0;k<v.length;k++)v[k]-=r[j][i]*q[j][k];
    }
    r[i][i]=Math.sqrt(dot(v,v));
    check(r[i][i]>1e-12,"数据秩不足，无法估计参数");
    q.push(v.map(value=>value/r[i][i]));
    coef.push(dot(q[i],target));
  }
  for(let i=coef.length-1;i>=0;i--){
    for(let j=i+1;j<coef.length;j++)coef[i]-=r[i][j]*coef[j];
    coef[i]/=r[i][i];
  }
  return coef;
}
function removeTrend(rows,order){
  check(Number.isInteger(order)&&order>=0&&order<=5&&rows.length>order,"请检查样本数和趋势阶次");
  const length=rows.at(-1)[0]-rows[0][0];
  const cols=Array.from({length:order+1},(_,j)=>rows.map(([x])=>(2*(x-rows[0][0])/length-1)**j));
  const beta=leastSquares(cols,rows.map(v=>v[1]));
  return rows.map(([x,y],i)=>[x,y-beta.reduce((s,c,j)=>s+c*cols[j][i],0)]);
}
function editStep(i){
  if(p.pipeline[i].op==="formula")return lineFormula(i);
  const step=p.pipeline[i],[name,label]=operations[step.op];
  if(step.op==="levelLine")return levelDialog([step.key],i);
  if(["up","down"].includes(step.op))return continuationDialog(step.op,[step.key],i);
  const defs=[];
  if(label)defs.push([label,step.value]);
  defs.push(["执行次序（从 1 开始）",i+1]);
  fieldsDialog(step.name||name,defs,args=>{
    const at=args.pop()-1;
    check(Number.isInteger(at)&&at>=0&&at<p.pipeline.length,"执行次序超出范围");
    previewOrder(i,at);
    change(q=>{
      const [current]=q.pipeline.splice(i,1);
      if(label)current.value=args[0];
      q.pipeline.splice(at,0,current);
    },"处理流水线已更新");
  });
  const order=$("arg"+(defs.length-1)),hint=document.createElement("p");
  $("dialogBody").append(hint);
  order.oninput=()=>{
    try{hint.textContent=previewOrder(i,Number(order.value)-1).join("；")||"输入关系不变"}
    catch(e){hint.textContent=e.message}
  };
  order.oninput();
}
function sourceChoices(){
  const available=layerKeys().filter(k=>processed[k].compatible);
  check(available.length,"请导入参考异常并检查量纲");
  return ["目标数据",available[0],available.map(k=>[k,seriesNames[k]])];
}
async function correctionFile(){
  const choices=sourceChoices();
  const file=await send("open",{ext:"correction"});
  if(!file)return;
  const rows=file.text.trim().split(/\r?\n/).map(s=>s.trim().split(/[,\s]+/).map(Number));
  if(!Number.isFinite(rows[0][0]))rows.shift();
  check(rows.length>=2&&rows.every((r,i)=>validXY(r)&&(!i||r[0]>rows[i-1][0])),"使用两列文本，第一列测线距离严格递增，第二列为改正量或待扣除值");
  fieldsDialog("外部改正表　"+file.name,[choices,
    ["类型","自由改正",["自由改正","固体潮","零漂","日变","均衡场","区域背景","仪器高"].map(s=>[s,s])],
    ["运算","-1",[["-1","扣除表值"],["1","加上表值"]]]],
    ([key,name,sign])=>{
      const corrections=rows.map(([x,y])=>[x,y*Number(sign)]);
      change(q=>q.pipeline.push({op:"table",key,name:name+"　"+file.name,enabled:true,value:0,corrections}),"按测点距离插值改正");
      showProcessingResults();
    });
}
function planarPoint(line,x){
  const az=line.field[3]*Math.PI/180;
  return [(line.east||0)+Math.sin(az)*x,(line.north||0)+Math.cos(az)*x];
}
function terrainCorrection(){
  check(p.mapData?.rows?.length&&!p.mapData.features&&!p.mapData.survey&&processed.grav?.compatible,"需要投影坐标系下的规则高程网格和重力观测");
  if(p.mapData.crs)GWReference.metric(p.mapData.crs);
  if(p.mapData.crs&&p.crs)check(GWReference.name(p.mapData.crs)===GWReference.name(p.crs),"请先统一 DEM 与测线投影");
  if(p.mapData.verticalDatum)check(p.mapData.verticalDatum===p.verticalDatum,"请先核对测线与 DEM 高程基准");
  const dem=p.mapData.rows;
  const xSet=Array.from(new Set(dem.map(r=>r[0]))).sort((a,b)=>a-b);
  const ySet=Array.from(new Set(dem.map(r=>r[1]))).sort((a,b)=>a-b);
  check(xSet.length>1&&ySet.length>1&&xSet.length*ySet.length<=dem.length*2,"请检查规则网格及缺值比例");
  const area=(xSet.at(-1)-xSet[0])*(ySet.at(-1)-ySet[0])/(xSet.length-1)/(ySet.length-1);
  fieldsDialog("地形改正　局部平面近似",[
    ["地形密度 (kg/m³)",2670],["内半径 (m)",0],["外半径 (m)",500],
    ["网格单元面积 (m²)",+area.toPrecision(9)]
  ],([rho,inner,outer,cell])=>{
    check(rho>0&&inner>=0&&outer>inner&&cell>0,"请检查地形密度、半径和网格面积");
    check(dem.length*processed.grav.rows.length<=40000000,"请裁减 DEM 或减少计算点");
    const corrections=processed.grav.rows.map(([x])=>{
      const [east,north]=planarPoint(p,x),z=terrainAt(x),radius=Math.sqrt(cell/Math.PI);
      let sum=0,near=0;
      for(const [e,n,h] of dem){
        const r=Math.hypot(e-east,n-north);
        if(r<inner||r>=outer)continue;
        const dz=Math.abs(h-z);
        near++;
        sum+=r<radius*.5?2*Math.PI*(radius+dz-Math.hypot(radius,dz)):
          cell*(1/r-1/Math.hypot(r,dz));
      }
      check(near>0,"部分测点周围没有网格，请检查坐标系、起点和计算半径");
      return [x,6.67430e-6*rho*sum];
    });
    change(q=>q.pipeline.push({op:"terrain",key:"grav",name:"地形 "+inner+"–"+outer+" m",enabled:true,value:rho,corrections}),"已计算 DEM 地形改正");
    showProcessingResults();
  });
  $("dialogBody").append("此处只计算地形质量引力。测点高程保持不变，起伏面归算和上下延拓需另行执行。");
}
function robustShift(values,mode="median"){
  const sorted=values.slice().sort((a,b)=>a-b),n=sorted.length;
  const med=n%2?sorted[(n-1)>>1]:0.5*(sorted[(n>>1)-1]+sorted[n>>1]);
  const mean=values.reduce((a,b)=>a+b,0)/n;
  const devs=values.map(v=>Math.abs(v-med)).sort((a,b)=>a-b);
  const mad=1.4826*(n%2?devs[(n-1)>>1]:0.5*(devs[(n>>1)-1]+devs[n>>1]));
  const outliers=mad>0?values.filter(v=>Math.abs(v-med)>3*mad).length:0;
  let value=mean;
  if(mode==="median")value=med;
  else if(mode==="huber"){
    const scale=mad>1e-12?mad:Math.max(1e-12,Math.sqrt(values.reduce((s,v)=>s+(v-med)**2,0)/n));
    const delta=1.345*scale;
    value=med;
    for(let it=0;it<25;it++){
      let num=0,den=0;
      for(const v of values){
        const r=Math.abs(v-value),w=r<=delta?1:delta/r;
        num+=w*v;den+=w;
      }
      const next=den>0?num/den:value;
      if(Math.abs(next-value)<=1e-12*(1+Math.abs(value)))break;
      value=next;
    }
  }
  return {value,mean,median:med,mad,outliers};
}
function levelCrossings(){
  const choices=sourceChoices();
  check(p.lines.length,"请先添加切割线，并设置各线的起点和方位");
  fieldsDialog("交叉点调平　常量偏移",[choices,["估计方法","median",[["median","中位数（稳健）"],["huber","Huber 稳健均值"],["mean","算术均值"]]]],([key,estimator])=>{
    const values=processed[key].rows;
    const corrections=[];
    for(const line of p.lines){
      const ref=processData(line)[key];
      if(!ref?.compatible||ref.rows.length<2)continue;
      const a=planarPoint(p,0),b=planarPoint(line,0);
      const [x,y]=planarPoint({...p,east:0,north:0},1);
      const [u,v]=planarPoint({...line,east:0,north:0},1);
      const den=x*v-y*u;
      if(Math.abs(den)<1e-7)continue;
      const t=((b[0]-a[0])*v-(b[1]-a[1])*u)/den;
      const s=((b[0]-a[0])*y-(b[1]-a[1])*x)/den;
      if(t<values[0][0]||t>values.at(-1)[0]||s<ref.rows[0][0]||s>ref.rows.at(-1)[0])continue;
      corrections.push(interpolate(ref.rows,s)-interpolate(values,t));
    }
    check(corrections.length>0,"没有具有同类数据的有效交点");
    const est=robustShift(corrections,estimator);
    const label={median:"中位数",huber:"Huber 稳健均值",mean:"算术均值"}[estimator]||estimator;
    change(q=>q.pipeline.push({op:"tie",key,name:corrections.length+" 个交点调平（"+label+"）",enabled:true,value:est.value,corrections:extent.map(x=>[x,est.value])}),
      "已按"+label+"调平 "+est.value.toPrecision(4)+"（均值 "+est.mean.toPrecision(4)+"，异常交点 "+est.outliers+" 个）");
    showProcessingResults();
  });
}

function euler(){
  fieldsDialog("二维欧拉反褶积　等高剖面",[sourceChoices(),["构造指数 N",1],["窗口点数（奇数）",11],["等高观测面 (m)",0]],
    ([key,N,width,height])=>{
      const input=processed[key].rows;
      check(N>0&&Number.isInteger(width)&&width%2===1&&width>=5&&width<=input.length&&width<=301,"指数应为正数，窗口须为有效奇数");
      const n=input.length;
      const xs=range(n,input[0][0],input.at(-1)[0]);
      const samples=xs.map(x=>[x,interpolate(input,x)]);
      const dz=transformSignal(samples,"vdr",0,p.field).map(r=>r[1]);
      const dx=samples.map((_,i)=>{
        const a=samples[Math.max(i-1,0)],b=samples[Math.min(i+1,n-1)];
        return(b[1]-a[1])/(b[0]-a[0]);
      });
      const output=[],rej={singular:0,outside:0};
      for(let start=0;start+width<=n;start++){
        const stop=start+width,center=xs[start+(width-1)/2];
        const target=samples.slice(start,stop).map(([x,v],j)=>(x-center)*dx[start+j]+N*v);
        try{
          const [shift,depth,base]=leastSquares([dx.slice(start,stop),dz.slice(start,stop),Array(width).fill(1)],target);
          if(depth>0&&center+shift>=xs[start]&&center+shift<=xs[stop-1])
            output.push([center,center+shift,height-depth,depth,base/N]);
          else rej.outside++;
        }catch(err){
          if(!err.message.includes("秩不足"))throw err;
          rej.singular++;
        }
      }
      check(output.length>0,"没有落在窗口内且深度为正的有效解（秩不足 "+rej.singular+"，越界 "+rej.outside+"）");
      const dAvg=output.reduce((s,r)=>s+r[3],0)/output.length;
      const dStd=Math.sqrt(output.reduce((s,r)=>s+(r[3]-dAvg)**2,0)/output.length);
      const xAvg=output.reduce((s,r)=>s+r[1],0)/output.length;
      const xStd=Math.sqrt(output.reduce((s,r)=>s+(r[1]-xAvg)**2,0)/output.length);
      change(q=>q.euler=output,"欧拉解 "+output.length+" 个（拒绝：秩不足 "+rej.singular+" / 越界 "+rej.outside+"；深度 "+fmt(dAvg,1)+"±"+fmt(dStd,1)+" m，位置 σ="+fmt(xStd,1)+" m）");
      setStage(2);
      exportText("欧拉解","\uFEFF窗口中心,距离,高程,深度,背景值\r\n"+output.map(row=>row.join(",")).join("\r\n"));
    },"计算并导出");
}

function fitBoundary(){
  const body=p.bodies[selected];
  check(body&&!body.lockGeom&&body.active,"请选择已启用且未锁定几何的单元");
  fieldsDialog("多边形几何反演　"+body.name,[sourceChoices(),
    ["待反演参数","depth",[["depth","整体垂向位移"],["x","整体水平位移"],["vertex","单顶点高程"]]],
    ["顶点编号（从 1 开始）",1],["最大位移 m",10],["起始步长 m",1],["停止步长 m",.02]
  ],([key,parameter,index,limit,initial,tolerance])=>{
    const rows=processed[key].rows;
    check(limit>0&&initial>tolerance&&tolerance>0&&limit>=initial,"请检查位移范围和步长");
    if(parameter==="vertex")check(Number.isInteger(index)&&index>=1&&index<=body.points.length,"顶点编号超出范围");
    const xs=rows.map(row=>row[0]),zs=xs.map(x=>terrainAt(x)+(p.height||0));
    const target=rows.map(row=>row[1]);
    const background=solveModel({...p,bodies:p.bodies.filter(b=>b!==body)},xs,zs)[key];
    const unitIndex=selected;
    let step=initial,shift=0;
    const state={source:p,bodies:clone(p.bodies),k:key,field:"几何位移 (m)",solver:"geometry",settings:{parameter,index,limit,initial,tolerance,unitIndex},history:[profile.delta[key].rmse],done:false,paused:false};
    inversion=state;
    switchView("monitor");
    function iteration(){
      if(state!==inversion||p!==state.source||state.done)return;
      if(state.paused){setTimeout(iteration,60);return;}
      let best=state.history.at(-1),bestShift=shift;
      for(const amount of [shift-step,shift+step]){
        if(Math.abs(amount)>limit)continue;
        const points=body.points.map(([x,z],i)=>parameter==="x"?[x+amount,z]:
          [x,z+(parameter==="depth"||index===i+1?amount:0)]);
        const candidate={...body,points};
        const trial={...p,bodies:p.bodies.map((b,i)=>i===unitIndex?candidate:b)};
        try{
          validate(trial);
          if(checkOverlap(trial).length>overlaps.length)continue;
        }catch(err){continue;}
        const y=solveModel({...p,bodies:[candidate],offset:[0,0]},xs,zs)[key];
        const rmse=Math.sqrt(y.reduce((s,v,i)=>s+(v+background[i]-target[i])**2,0)/rows.length);
        if(rmse<best){
          best=rmse;bestShift=amount;state.bodies[unitIndex]=candidate;
        }
      }
      if(shift===bestShift)step*=.5;
      shift=bestShift;
      state.history.push(best);
      state.shift=shift;
      if(step<tolerance||state.history.length>150)finishProfileFit(state,step<tolerance?"target":"limit");
      state.field="位移 "+fmt(shift,4)+" m";
      redrawAux();
      if(!state.done)setTimeout(iteration,35);
    }
    iteration();
  },"开始反演");
}

// 水平观测面、单界面、下部相对上部的密度差为正时，界面上隆引起正异常。
function parker(){
  check(processed.grav?.compatible,"请导入等高重力剩余异常");
  fieldsDialog("Parker–Oldenburg 单界面　等高观测",[
    ["下层减上层密度 (kg/m³)",500],["观测高程 (m)",0],["平均埋深 (m)",30],
    ["最小保留波长 (m)",140],["迭代次数",20],["最大变化阈值 (m)",.01]
  ],([rho,h,depth,wavelength,steps,tol])=>{
    const rows=processed.grav.rows;
    const length=rows.at(-1)[0]-rows[0][0];
    check(rows.length>=8&&rho!==0&&depth>0&&wavelength>=depth&&wavelength<2*length&&Number.isInteger(steps)&&steps>0&&steps<=100&&tol>0,
      "需至少 8 点，密度差非零，波长在平均埋深与两倍测线长度之间，迭代 1–100 次");
    const n=2**Math.ceil(Math.log2(rows.length*2)),fft=new libs.FFT(n);
    const k0=2*Math.PI/wavelength;
    const data=Float64Array.from({length:n},(_,i)=>interpolate(rows,rows[0][0]+Math.min(i,n-i)*2*length/n));
    const signal=fft.createComplexArray();
    fft.realTransform(signal,data);
    let u=new Float64Array(n),update=Infinity,count=0;
    const freq=fft.createComplexArray(),power=fft.createComplexArray(),inverse=fft.createComplexArray();
    for(;count<steps&&update>tol;count++){
      freq.fill(0);
      for(let j=1;j<=n/2;j++){
        const k=Math.PI*j/length;
        if(k>=k0)continue;
        const gain=Math.exp(k*depth)/(2*Math.PI*6.67430e-6*rho);
        freq[2*j]=gain*signal[2*j];freq[2*j+1]=gain*signal[2*j+1];
      }
      let factorial=1;
      for(let m=2;m<=6;m++){
        factorial*=m;
        fft.realTransform(power,u.map(x=>x**m));
        for(let j=1;j<=n/2;j++){
          const k=Math.PI*j/length;
          if(k>=k0)break;
          const factor=k**(m-1)/factorial;
          freq[2*j]-=factor*power[2*j];freq[2*j+1]-=factor*power[2*j+1];
        }
      }
      for(let j=1;j<=n/2;j++){
        const f=Math.PI*j/length/k0;
        const taper=f<=.65?1:.5*(1+Math.cos(Math.PI*Math.min(1,(f-.65)/.35)));
        freq[2*j]*=taper;freq[2*j+1]*=taper;
      }
      fft.completeSpectrum(freq);fft.inverseTransform(inverse,freq);
      update=0;
      for(let i=0;i<n;i++){
        const delta=.65*(inverse[2*i]-u[i]);
        u[i]+=delta;update=Math.max(update,Math.abs(delta));
        check(Math.abs(u[i])<depth*.8,"界面起伏超出稳定范围，请增大波长或检查密度差");
      }
    }
    const points=Array.from({length:n/2+1},(_,j)=>[rows[0][0]+j*2*length/n,h-depth+u[j]]);
    change(q=>{
      saveInversion(q,{solver:"parker",settings:{rho,h,depth,wavelength,steps,tol,update},
        fields:[{key:"grav",iterations:count,status:update>tol?"limit":"target"}]});
      q.annotations=[...(q.annotations||[]).filter(a=>a.name!=="P–O 界面"),{name:"P–O 界面",points}];
    },"单界面反演 "+count+" 轮，末次变化 "+fmt(update,5)+" m"+(update>tol?"，未达阈值":""));
    setStage(2);
    exportText("界面深度","\uFEFF测线距离,界面高程,埋深\r\n"+points.map(([x,z])=>[x,z,h-z].join(",")).join("\r\n"));
  },"求解并导出");
}

function validateRoute(route,terrain){
  check(Array.isArray(route)&&route.length>=2&&route.length<=20000&&
    route.every((r,i)=>Array.isArray(r)&&r.length===3&&r.every(Number.isFinite)&&(!i||
      r[0]>route[i-1][0]&&Math.hypot(r[1]-route[i-1][1],r[2]-route[i-1][2])>1e-7)),
    "航迹须有 2–20000 行，里程严格递增，相邻坐标不能重合");
  check(route[0][0]===terrain[0][0]&&route.at(-1)[0]===terrain.at(-1)[0],"航迹起止里程须与当前测线一致");
}
function surveyRoute(line){
  if(line.route)return line.route;
  const rad=line.field[3]*Math.PI/180;
  return [line.terrain[0],line.terrain.at(-1)].map(([s])=>[s,(line.east||0)+s*Math.sin(rad),(line.north||0)+s*Math.cos(rad)]);
}
function routeAt(route,s){
  let a=0,b=route.length-1;
  while(b-a>1){const m=(a+b)>>1;if(route[m][0]<=s)a=m;else b=m;}
  const u=(s-route[a][0])/(route[b][0]-route[a][0]);
  return [1,2].map(k=>route[a][k]+u*(route[b][k]-route[a][k]));
}
function editRoute(){
  const source=p;
  dialog("测线航迹　米制坐标","<p>每行三列，里程、东坐标、北坐标。支持粘贴或载入文本。起止里程与地形一致，清空可恢复直线。仅影响平面显示与交点网络，既有平差需移除后重算。</p><textarea id='routeText'></textarea>","应用航迹",()=>{
    check(p===source,"测线已改变，请重新打开");
    const text=$("routeText").value.trim();
    if(text){
      const route=text.split(/\r?\n/).filter(r=>r.trim()).map(s=>s.trim().split(/[,\s]+/).map(Number));
      if(!Number.isFinite(route[0][0])&&route[0].every(Number.isNaN))route.shift();
      validateRoute(route,p.terrain);
      change(q=>q.route=route,"已应用折线航迹");
    }else change(q=>{delete q.route;},"恢复直线测线");
    planeDisplay="raw";switchView("map");redrawAux();
  },true);
  const area=$("routeText");
  area.value=surveyRoute(p).map(r=>r.join("\t")).join("\n");
  $("actions").prepend(mkButton("载入航迹文件",()=>{
    send("open",{ext:"xyz"}).then(file=>{if(file&&area.isConnected)area.value=file.text;}).catch(reportFailure);
  }));
}
function routeSegments(line){
  const path=surveyRoute(line);
  return path.slice(1).map(([end,e,n],i)=>{
    const [start,e0,n0]=path[i],dx=e-e0,dy=n-n0;
    return {start,end,e0,n0,dx,dy,length:Math.hypot(dx,dy),west:Math.min(e,e0),east:Math.max(e,e0),south:Math.min(n,n0),north:Math.max(n,n0)};
  }).sort((a,b)=>a.west-b.west);
}
// In linear mode, solve for a midpoint correction and an end-to-end change.
function solveCrossings(lines,reference,minAngle,maxGap,maxHeight,drift=null,order=1,maxDifference=0){
  check(lines.length>=2&&lines.length<=80,"请选择 2 至 80 条有效测线");
  check(minAngle>=0&&minAngle<=90&&maxGap>=0&&maxHeight>=0,"夹角须在 0–90°，阈值不能为负");
  const bases=lines.map(s=>{
    if(s.route)validateRoute(s.route,s.terrain);
    else check(Number.isFinite(s.east)&&Number.isFinite(s.north),s.lineName+" 未设置起点东、北坐标");
    check((s.crs||"本地直角坐标")===(lines[0].crs||"本地直角坐标")&&!/4326|4490|longlat/i.test(s.crs||""),"请统一各线米制投影坐标系");
    return routeSegments(s);
  });
  function sample(rows,t){
    const tolerance=1e-7;
    if(t<rows[0][0]-tolerance||t>rows.at(-1)[0]+tolerance)return null;
    let lo=0,hi=rows.length-1;
    while(hi-lo>1){
      const mid=(lo+hi)>>1;
      if(rows[mid][0]<=t)lo=mid;else hi=mid;
    }
    const [x,a]=rows[lo],[y,b]=rows[hi];
    if(Math.abs(t-x)<=tolerance)return a;
    if(Math.abs(t-y)<=tolerance)return b;
    if(maxGap>0&&y-x>maxGap)return null;
    return a+(b-a)*(t-x)/(y-x);
  }
  const pairs=[],degree=lines.map(()=>0);
  let rejected=0;
  let candidates=0;
  for(let i=0;i<lines.length;i++)for(let j=0;j<i;j++){
    const a=lines[i],b=lines[j],seen=new Set();
    // Sweep segment bounding boxes in easting order. Separate visits to the
    // same geographic point are distinct when their chainages differ.
    let cursor=0;
    for(const u of bases[i]){
      while(cursor<bases[j].length&&bases[j][cursor].east<u.west-1e-7)cursor++;
      for(let q=cursor;q<bases[j].length;q++){
        const v=bases[j][q];
        if(v.west>u.east+1e-7)break;
        check(++candidates<=5000000,"候选线段过多，请先简化密集航迹或减少测线");
        if(v.east<u.west-1e-7||v.north<u.south-1e-7||v.south>u.north+1e-7)continue;
        const den=u.dx*v.dy-u.dy*v.dx,sine=Math.abs(den)/(u.length*v.length);
        if(sine<1e-8)continue;
        const angle=Math.asin(Math.min(1,sine))*180/Math.PI;
        if(angle+1e-7<minAngle)continue;
        const de=v.e0-u.e0,dn=v.n0-u.n0;
        const x=(de*v.dy-dn*v.dx)/den,y=(de*u.dy-dn*u.dx)/den;
        if(x< -1e-10||x>1+1e-10||y< -1e-10||y>1+1e-10)continue;
        const t=u.start+Math.max(0,Math.min(1,x))*(u.end-u.start);
        const s=v.start+Math.max(0,Math.min(1,y))*(v.end-v.start);
        const id=t.toFixed(7)+":"+s.toFixed(7);
        if(seen.has(id))continue;
        const left=sample(a.rows,t),right=sample(b.rows,s);
        if(left==null||right==null)continue;
        const dz=sample(a.terrain,t),other=sample(b.terrain,s);
        if(maxHeight>0&&(dz==null||other==null||Math.abs(dz-other)>maxHeight))continue;
        seen.add(id);
        if(maxDifference>0&&Math.abs(left-right)>maxDifference){rejected++;continue;}
        check(pairs.length<10000,"有效交点超过一万个，请分区平差");
        pairs.push({i,j,t,s,east:u.e0+x*u.dx,north:u.n0+x*u.dy,angle,
          height:dz==null||other==null?null:dz-other,before:left-right});
        degree[i]++;degree[j]++;
      }
    }
  }
  pairs.rejected=rejected;
  const groups=[],seenLines=new Set();
  for(let start=0;start<lines.length;start++)if(!seenLines.has(start)){
    const group=new Set([start]);
    for(const id of group)for(const {i,j} of pairs){
      if(i===id)group.add(j);
      if(j===id)group.add(i);
    }
    groups.push([...group]);for(const i of group)seenLines.add(i);
  }
  check(groups.length===1||reference==="subnet"&&groups.every(g=>g.length>=2),
    "交点网络不连通，请选择分子网平差并排除无交点测线："+lines.filter((_,i)=>!degree[i]).map(s=>s.lineName).join("、"));
  const weights=lines.map(s=>s.networkWeight??1);
  check(weights.every(w=>Number.isFinite(w)&&w>=.001&&w<=1000),"测线权重范围 0.001–1000");
  const free=groups.flatMap(g=>g.slice(1));
  const columns=free.map(k=>pairs.map(({i,j})=>Number(i===k)-Number(j===k)));
  const target=pairs.map(r=>-r.before);
  const fraction=(i,x)=>{
    const t=lines[i].terrain,a=t[0][0],b=t.at(-1)[0];
    return (x-(a+b)/2)/(b-a);
  };
  const variable=[],terms=[];
  if(drift!=null){
    check(Number.isFinite(drift)&&drift>0&&[1,2,3].includes(order),"漂移需要正阻尼与 1–3 阶多项式");
    for(let k=reference==="fixed"?1:0;k<lines.length;k++){
      const distances=new Set(pairs.flatMap(r=>r.i===k?[r.t.toFixed(6)]:r.j===k?[r.s.toFixed(6)]:[]));
      if(distances.size<2)continue;
      variable.push(k);
      for(let power=1;power<=Math.min(order,distances.size-1);power++){
        terms.push([k,power]);
        columns.push(pairs.map(r=>r.i===k?fraction(k,r.t)**power:r.j===k?-(fraction(k,r.s)**power):0));
      }
    }
    check(variable.length>0,"漂移估计至少需要一条非固定测线有两个不同里程的交点");
  }
  pairs.forEach((r,j)=>{
    r.weight=2/(1/weights[r.i]+1/weights[r.j]);
    const w=Math.sqrt(r.weight);
    target[j]*=w;for(const col of columns)col[j]*=w;
  });
  terms.forEach(([line],j)=>{
    target.push(0);
    columns.forEach((c,k)=>c.push(k===free.length+j?Math.sqrt(drift*weights[line]):0));
  });
  const beta=leastSquares(columns,target);
  const shifts=lines.map(()=>0),coeff=lines.map(()=>[0,0,0]);
  free.forEach((k,j)=>shifts[k]=beta[j]);
  terms.forEach(([k,power],j)=>coeff[k][power-1]=beta[free.length+j]);
  if(reference!=="fixed")for(const group of groups){
    const mean=group.reduce((s,i)=>s+shifts[i],0)/group.length;
    for(const i of group)shifts[i]-=mean;
  }
  const slopes=coeff.map(([a,,c])=>a+c/4);
  const correction=(i,x)=>{
    const u=fraction(i,x),[a,b,c]=coeff[i];
    return shifts[i]+u*(a+u*(b+u*c));
  };
  for(const r of pairs){
    r.left=correction(r.i,r.t);r.right=correction(r.j,r.s);
    r.after=r.before+r.left-r.right;
  }
  const rms=k=>Math.sqrt(pairs.reduce((s,r)=>s+r[k]**2,0)/pairs.length);
  return {terms:terms.length+free.length,pairs,degree,shifts,slopes,variable,drift,coeff,correction,groups,weights,order,before:rms("before"),after:rms("after"),reference};
}

function networkWizard(){
  const choice=sourceChoices(),lines=[p,...p.lines];
  check(lines.length>1,"请添加交叉测线，并填写每条线的起点与剖面方位");
  fieldsDialog("交点网络平差",[
    choice,["基准","fixed",[["fixed","固定当前测线"],["mean","全网中点改正均值为零"],["subnet","分子网　各自中点均值为零"]]],
    ["最小交角 / °",15],["最大插值跨度 / m（0 不限）",0],["最大地形高差 / m（0 不限）",0],
    ["改正模型","constant",[["constant","常量偏移"],["linear","常量 + 线性漂移"],["2","二阶漂移"],["3","三阶漂移"]]],["全线漂移阻尼 λ",.1],["剔除绝对交点差超过（原单位，0 不限）",0]
  ],([key,reference,minAngle,maxGap,maxHeight,model,damping,maxDifference])=>{
    const selected=lines.filter((_,i)=>$("net"+i).checked);
    const inputs=selected.map(s=>{
      const networkWeight=+$("netWeight"+lines.indexOf(s)).value;
      const series=processData(s)[key];
      check(series?.compatible&&series.rows.length>=2,s.lineName+" 缺少同量纲的有效数据，请取消选择或检查处理链");
      return {...s,networkWeight,rows:series.rows};
    });
    check(maxDifference>=0,"交点差阈值不能为负");
    const result=solveCrossings(inputs,reference,minAngle,maxGap,maxHeight,model==="constant"?null:damping,model==="linear"?1:Number(model)||1,maxDifference);
    queueMicrotask(()=>networkPreview(selected,key,result));
  },"预览平差");
  $("arg5").onchange=()=>{$("arg6").parentElement.hidden=$("arg5").value==="constant";};
  $("arg5").onchange();
  const list=document.createElement("div");list.className="networkList";
  list.innerHTML=lines.map((s,i)=>'<label><input type="checkbox" id="net'+i+'" '+(!i?"checked disabled":"")+'>'+textEscape(s.lineName)+(i?"":"　当前线")+'</label>').join("");
  for(const [i,label] of Array.from(list.children).entries()){
    const weight=document.createElement("input");
    weight.id="netWeight"+i;weight.type="number";weight.step="any";weight.value="1";
    weight.style.width="74px";weight.setAttribute("aria-label",lines[i].lineName+" 权重");
    const group=document.createElement("div");label.before(group);group.append(label," 权重 ",weight);group.style.cssText="display:flex;align-items:center;gap:5px;flex-wrap:wrap";
  }
  $("dialogBody").append(list);
  const sync=()=>lines.forEach((s,i)=>{
    if(i)$("net"+i).checked=!!s.obs[$("arg0").value]&&(!!s.route||Number.isFinite(s.east)&&Number.isFinite(s.north));
  });
  $("arg0").onchange=sync;sync();
}

function networkPreview(lines,key,result){
  const {pairs,degree,shifts,before,after,reference,slopes,variable,drift}=result,unit=units[key];
  const linear=drift!=null;
  const title=reference==="fixed"?"固定 "+lines[0].lineName:result.groups.length+" 个子网分别令中点改正均值为零";
  const names=lines.map(s=>s.lineName);
  const format=v=>Number(v.toPrecision(6));
  const header=lines.length+" 条线　"+pairs.length+" 个交点　超限剔除 "+pairs.rejected+" 个　交点差 RMS "+format(before)+" → "+format(after)+" "+unit;
  const table=(labels,rows)=>"<table><thead><tr>"+labels.map(t=>"<th>"+textEscape(t)+"</th>").join("")+"</tr></thead><tbody>"+
    rows.map(row=>"<tr>"+row.map(v=>"<td>"+textEscape(v)+"</td>").join("")+"</tr>").join("")+"</tbody></table>";
  const rows=names.map((s,i)=>[s,result.groups.findIndex(g=>g.includes(i))+1,result.weights[i],degree[i],format(shifts[i]),...(linear?[variable.includes(i)?format(slopes[i]):i===0&&reference==="fixed"?"固定":"交点不足，按常量"]:[])]);
  const detail=pairs.map(r=>[names[r.i],names[r.j],fmt(r.east),fmt(r.north),fmt(r.angle,1),format(r.before),format(r.after)]);
  const html="<p>"+textEscape(header)+"</p><p>"+textEscape(title)+(linear?"。中点改正 + 至多 "+result.order+" 阶漂移，交点不足自动降阶，λ = "+drift+"。全线变化为终点减起点。阻尼约束了不能独立确定的趋势，请检查交点覆盖。":"。每条线只改正常量偏移，原始观测保留。")+
    (pairs.length<=result.terms?"交点数未超过未知数，高阶解可能依赖阻尼，不能仅凭残差评价精度。":"")+"</p>"+
    table(["测线","子网","权重","交点数",(linear?"中点改正":"加到当前值")+" / "+unit,...(linear?["全线变化 / "+unit]:[])],rows)+"<h3>交点差　A 减 B</h3>"+
    table(["A","B","东 / m","北 / m","交角 / °","平差前","平差后"],detail.slice(0,80))+
    "<p>最多预览 80 个交点。导出包含全部交点。应用后可在数据菜单按批次移除。</p>";
  const original=p;
  dialog("交点网络平差　"+seriesNames[key],html,"应用到所选测线",()=>{
    check(original===p,"当前工区已变更，请重新计算");
    const batch=crypto.randomUUID();
    const patches=new Map(lines.map((s,i)=>{
      const c=shifts[i],knots=[s.terrain[0][0],s.terrain.at(-1)[0]];
      if(linear&&result.order>1){
        for(const [x] of processData(s)[key].rows)knots.push(x);
        for(const r of pairs)if(r.i===i||r.j===i)knots.push(r.i===i?r.t:r.s);
      }
      const corrections=[...new Set(knots)].sort((a,b)=>a-b).map(x=>[x,result.correction(i,x)]);
      const step={op:"tie",key,enabled:true,value:c,corrections,network:batch,datum:title,stats:{before,after,count:pairs.length,rejected:pairs.rejected,order:result.order},
        name:linear?"网络平差　中点 "+format(c)+" 漂移 "+format(slopes[i])+" "+unit:"网络平差 "+(c>0?"+":"")+format(c)+" "+unit};
      return [s.id,[...s.pipeline,step]];
    }));
    applyNetwork(patches,key,"已应用网络平差");
  },true);
  const button=mkButton("导出全部交点 CSV",()=>{
    const quote=v=>typeof v==="string"?'"'+(/^[=+@\-\t\r]/.test(v)?"'":"")+v.replaceAll('"','""')+'"':v;
    const data=pairs.map(r=>[names[r.i],names[r.j],r.east,r.north,r.t,r.s,r.angle,r.height,r.before,
      r.left,r.right,r.after,unit,title,r.weight,...(linear?[slopes[r.i],slopes[r.j],drift]:[])].map(quote).join(","));
    exportText("交点网络平差","\uFEFFA,B,东_m,北_m,A里程_m,B里程_m,交角_deg,地形高差_m,平差前_A减B,A改正数,B改正数,平差后_A减B,单位,基准,交点权重"+(linear?",A全线变化,B全线变化,阻尼λ":"")+"\r\n"+data.join("\r\n"));
  },"download");
  $("actions").prepend(button);
}

// 全部校验完成后才替换工程。每条测线单独保留撤销历史。
function applyNetwork(patches,key,message){
  const lines=[p,...p.lines];
  const updated=lines.map(s=>{
    if(!patches.has(s.id))return s;
    const next={...s,pipeline:patches.get(s.id)};
    if(s.imaging)next.imaging={...s.imaging,stale:true};
    validate(next);processData(next);
    return next;
  });
  for(const s of lines){
    if(!patches.has(s.id))continue;
    const stack=s===p?undo:lineHistory.get(s.id)?.undo||[];
    stack.push({...s,lines:[]});
    if(stack.length>35)stack.shift();
    if(s===p)redo=[];else lineHistory.set(s.id,{undo:stack,redo:[]});
  }
  p={...updated[0],lines:updated.slice(1)};
  mode=key==="grav"?"g":"m";
  recalc(message);showProcessingResults();
}
function removeNetwork(){
  const lines=[p,...p.lines],groups=new Map();
  for(const s of lines)for(const step of s.pipeline)if(step.network){
    if(!groups.has(step.network))groups.set(step.network,{key:step.key,datum:step.datum,count:0});
    groups.get(step.network).count++;
  }
  check(groups.size,"当前工区没有网络平差步骤");
  const choices=Array.from(groups,([id,g])=>[id,seriesNames[g.key]+"　"+g.datum+"　"+g.count+" 线　"+id.slice(0,6)]).reverse();
  fieldsDialog("移除网络平差步骤",[["批次",choices[0][0],choices]],([id])=>{
    const patches=new Map();
    for(const s of lines)if(s.pipeline.some(step=>step.network===id))patches.set(s.id,s.pipeline.filter(step=>step.network!==id));
    applyNetwork(patches,groups.get(id).key,"已移除平差批次");
  },"移除批次");
}

let macroRecording=null;
function startMacro(){
  check(!macroRecording,"已有录制中的处理宏");
  macroRecording={id:p.id,steps:JSON.stringify(p.pipeline),offset:p.pipeline.length};
  toast("开始录制新增的剖面处理步骤。完成后选择「保存处理宏」。");
}
function macroSteps(steps){
  const allowed=["up","down","levelLine","shift","drift","smooth","spike","detrend","sample","polynomial","match","normal","free","bouguer","main","vdr","vdr2","thdr","asa","tilt","rtp","formula"];
  if(!Array.isArray(steps)||!steps.length||steps.length>100)throw Error("宏须含 1–100 个处理步骤");
  const ids=new Map();
  return steps.map(step=>{
    if(!allowed.includes(step.op)||!["grav","mag"].includes(step.key)||!Number.isFinite(step.value)||typeof step.enabled!=="boolean")
      throw Error("宏含不支持的步骤或无效参数。逐点编辑、外部改正表及网络平差不跨线重放");
    if(step.op==="formula"&&(typeof step.formula!=="string"||step.formula.length>1024))throw Error("公式无效");
    const entry={};
    if(step.inputId!=null){
      check(step.inputId==="raw"||ids.has(step.inputId),"请将输入曲线一同录入宏");
      entry.inputId=step.inputId==="raw"?"raw":ids.get(step.inputId);
    }
    if(step.curveId)ids.set(step.curveId,entry.curveId=crypto.randomUUID());
    for(const k of ["op","key","value","enabled","surface","selection","alpha","formula","sameUnit"]){
      if(step[k]!==undefined){
        if(!["string","number","boolean"].includes(typeof step[k]))throw Error("宏参数类型无效");
        entry[k]=step[k];
      }
    }
    return entry;
  });
}
async function saveMacro(){
  const rec=macroRecording;
  if(rec)check(p.id===rec.id&&JSON.stringify(p.pipeline.slice(0,rec.offset))===rec.steps,"录制期间已有步骤被改动，请切回原测线或取消录制");
  const steps=macroSteps(p.pipeline.slice(rec?.offset||0));
  const result=await send("save",{name:"workflow.json",ext:"json",data:JSON.stringify({format:"GM-line",version:1,steps},null,2)});
  if(result){macroRecording=null;toast("已保存 "+steps.length+" 个步骤");}
}
function replayMacro(){
  const owner=p;
  dialog("重放测线处理宏",'<input id="macroFile" type="file" accept=".json"><p>追加至当前测线。逐步校验后一次应用，可整体撤销。</p><ol id="macroSteps"></ol>',"追加步骤",()=>{
    check(owner===p&&steps,"请先选择有效宏，并保持当前测线");
    change(q=>q.pipeline.push(...steps),"已重放处理宏");showProcessingResults();
  });
  let steps=null;
  const file=$("macroFile");
  file.onchange=async()=>{
    steps=null;$("macroSteps").replaceChildren();$("dialogError").textContent="";
    file.disabled=true;
    try{
      const f=file.files[0];check(f&&f.size<512000,"请选择不超过 500 KB 的宏");
      const doc=JSON.parse(await f.text());
      check(doc.format==="GM-line"&&doc.version===1,"处理宏版本错误");
      const list=macroSteps(doc.steps);
      for(const s of list){
        check(owner.obs[s.key],"缺少 "+seriesNames[s.key]+" 数据");
        const li=document.createElement("li");
        li.textContent=seriesNames[s.key]+"　"+operations[s.op][0]+" "+(s.formula||s.value)+(s.enabled?"":"（旁路）");$("macroSteps").append(li);
      }
      processData({...owner,pipeline:owner.pipeline.concat(list)});
      steps=list;
    }catch(e){$("dialogError").textContent=e.message;}finally{file.disabled=false;}
  };
}
if(typeof module!=="undefined")module.exports={macroSteps,solveCrossings,removeTrend};

function networkBatches(){
  const batches=new Map();
  for(const line of [p,...p.lines])for(const step of line.pipeline){
    if(!step.network)continue;
    if(!batches.has(step.network))batches.set(step.network,{step,names:[]});
    batches.get(step.network).names.push(line.lineName);
  }
  check(batches.size,"没有可比较的平差批次");
  const rows=[...batches.values()].map(({step:s,names},i)=>{
    const t=s.stats;
    const values=[i+1,seriesNames[s.key],s.datum,names.join("、"),t?.count??"—",t?.rejected??"—",t?fmt(t.before,6):"—",t?fmt(t.after,6):"—"];
    return "<tr>"+values.map(v=>"<td>"+textEscape(String(v))+"</td>").join("")+"</tr>";
  });
  dialog("多批平差对比","<p>列出当前已载入测线的各批次原始解算记录。重力用 mGal，磁力用 nT。</p><table><tr><th>批次</th><th>通道</th><th>基准</th><th>参与线</th><th>交点</th><th>剔除</th><th>改正前 RMS</th><th>改正后 RMS</th></tr>"+rows.join("")+"</table>",null,null,true);
}
