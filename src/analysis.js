"use strict";
let imageProcess=null;
function imagingInput(volume) {
  if(volume){
    check(p.survey3d?.length,"请先从「数据」导入平面重磁测点");
    check(p.survey3d.every(s=>Number.isFinite(s.grav)&&Number.isFinite(s.mag)),"三维反演需要五列平面重磁观测值");
    return p.survey3d;
  }
  const target=keys().map(k=>processed[k]);
  check(target.every(t=>t?.compatible),"请核对原始场单位和观测面，已延拓或观测面不一致的通道不能直接反演");
  check(target.every(t=>t.knownSurface),"缺少可靠观测高程，请先导入测点高程或真实地形");
  for(const prop of ["crs","datum"]){
    const stated=new Set(keys().map(k=>p.obs[k].source?.mapping?.[prop]).filter(Boolean));
    check(stated.size<=1,prop==="crs"?"两通道水平坐标系不同":"两通道垂向基准不同");
  }
  const low=Math.max(...target.map(t=>t.rows[0][0]));
  const high=Math.min(...target.map(t=>t.rows.at(-1)[0]));
  check(high>low,"观测里程没有有效重叠区间");
  // 采用重叠区内较稀疏的原始测点，避免把插值点当成额外独立观测。
  const axes=target.map(t=>t.rows.filter(([x])=>x>=low&&x<=high));
  const axis=axes.sort((a,b)=>a.length-b.length)[0];
  check(axis.length>=2,"共同范围内测点不足，无法进行剖面反演");
  return axis.map(([x])=>{
    const row={x,y:0,z:terrainAt(x)+(p.height||0)};
    for(const key of keys())row[key]=interpolate(processed[key].rows,x);
    return row;
  });
}
function stationAudit(rows){
  const fields=keys().map(key=>{
    const layer=processed[key],points=layer.rows;
    let i=0,interpolated=0,span=0;
    for(const {x} of rows){
      while(i<points.length&&points[i][0]<x)i++;
      if(points[i]?.[0]===x)continue;
      check(i>0&&i<points.length,"联合输入超出观测区间");
      span=Math.max(span,points[i][0]-points[i-1][0]);interpolated++;
    }
    return {key,original:layer.original.rows.length,processed:points.length,interpolated,maxSpan:span};
  });
  return {fields,count:rows.length,start:rows[0].x,end:rows.at(-1).x};
}
function requireDemCrs(dem){
  check(dem,"尚未导入独立 DEM");
  check(!dem.crs||!p.crs||dem.crs===p.crs,"DEM 与工区坐标系不一致，请在数据菜单核对 DEM 坐标系或重新投影后导入");
  return dem;
}
function demCrs(){
  check(p.dem3d,"请先导入独立 DEM");
  fieldsDialog("DEM 坐标系",[["工区坐标系",p.crs||"本地直角坐标","text"],["DEM 坐标系",p.dem3d.crs||p.crs||"本地直角坐标","text"]],([,crs])=>{
    check(crs.trim(),"请填写 DEM 坐标系");
    change(q=>q.dem3d={...q.dem3d,crs:crs.trim()},"已更新 DEM 坐标系标识，坐标值未改变");
  },"确认标识");
  $("arg0").readOnly=true;
  $("dialogBody").insertAdjacentHTML("beforeend","<p>仅修改标识，不进行投影转换。请确认源坐标确实采用此坐标系。</p>");
}
async function loadDem(){
  const source=p;
  const file=await send("open",{ext:"xyz"});
  if(!file)return;
  check(p===source,"当前测线已变更，请重新导入");
  check(typeof file.text==="string","请选择三列 XYZ、DAT、CSV 或 TXT 文本");
  const rows=file.text.split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!s.startsWith("#")).map(s=>s.split(/[,\s，]+/).map(Number));
  if(rows[0]?.every(Number.isNaN))rows.shift();
  const dem=makeDem(rows,file.name);dem.crs=p.crs||"本地直角坐标";
  change(q=>q.dem3d=dem,"已加载独立地形 "+dem.nx+" × "+dem.ny+" 节点");
}
async function loadSurvey(){
  const f=await send("open",{ext:"xyz"});
  if(!f)return;
  const rows=f.text.trim().split(/\r?\n/).filter(l=>l.trim()&&!l.startsWith("#")).map(line=>line.trim().split(/[\s,，]+/));
  if(!Number.isFinite(Number(rows[0]?.[0])))rows.shift();
  check(rows.length>=4&&rows.length<=20000,"平面重磁测点需 4–20000 行");
  const hasObserved=rows[0].length===5;
  const stations=rows.map((row,i)=>{
    check(row.length===(hasObserved?5:3),"第 "+(i+1)+" 行应为 E、N、高程三列，或再附加重力、磁力两列");
    const [y,x,z,grav,mag]=row.map(numeric);
    return {x,y,z,grav,mag};
  });
  change(q=>{
    q.survey3d=stations;
    q.mapData={name:f.name,rows:stations.map(s=>[s.y,s.x,hasObserved?s.grav:s.z]),survey:true};
  },"导入平面重磁测点");
  if(hasObserved)$("surveyLayer").value="obs-grav";
  planeDisplay="raw";switchView("map");redrawAux();
}
let mappedResult=null;
async function predictSurvey(){
  check(p.survey3d?.length,"请先导入平面重磁测点（东、北、高程，可附重磁观测值）");
  check(p.east!=null&&p.north!=null,"请在工区属性中确认测线起点东、北坐标与方位角");
  check(!imageProcess,"请等待成像完成或停止成像任务");
  const source=p,stations=p.survey3d;
  const az=p.field[3]*Math.PI/180,cos=Math.cos(az),sin=Math.sin(az);
  const data=[stations.length,-1,0,0,0,0,...(p.offset||[0,0])];
  for(const {x:north,y:east,z} of stations){
    const e=east-p.east,n=north-p.north;
    data.push(e*sin+n*cos,e*cos-n*sin,z);
  }
  for(const b of p.bodies)if(b.active){
    const unit=edgesFor(b,p.field,p.kind);
    data.push(unit.edges.length,unit.magnet,...(b.half||[0,0]));
    for(const edge of unit.edges)data.push(...Object.values(edge));
  }
  const response=await send("stations",{data,count:stations.length});
  try{
    check(p===source,"测线或参数已更新，请重新计算");
    mappedResult={source:p,grav:response.grav.slice(),mag:response.mag.slice()};
    planeDisplay="raw";$("surveyLayer").value="pred-grav";switchView("map");redrawAux();
    toast("已计算 "+stations.length+" 个测点。二维单元按无限走向延伸。");
  }finally{response.release();}
}
function exportSurvey(){
  check(mappedResult?.source===p,"请先重新计算当前平面测点");
  const observed=p.survey3d[0].grav!=null;
  const rows=["\uFEFF东坐标_m,北坐标_m,高程_m,计算重力_mGal,计算磁力_nT"+(observed?",参考重力_mGal,参考磁力_nT,重力残差_mGal,磁力残差_nT":"")];
  p.survey3d.forEach(({x,y,z,grav,mag},i)=>{
    const g=mappedResult.grav[i],m=mappedResult.mag[i];
    const row=[y,x,z,g,m];
    if(observed)row.push(grav,mag,grav-g,mag-m);
    rows.push(row.join(","));
  });
  return exportText("平面测点重磁响应",rows.join("\r\n"));
}
function surveyLayer(){
  const channel=currentChannel();
  if(channel)return {name:channel.name+"　"+(units[channel.key]||"其他标量"),rows:p.mapData.rows.map(([x,y],i)=>[x,y,channel.values[i]])};
  if(!p.survey3d?.length||!p.mapData?.survey)return p.mapData;
  const [type,key]=$("surveyLayer").value.split("-");
  const valid=mappedResult?.source===p;
  const observed=Number.isFinite(p.survey3d[0][key]);
  if((type==="obs"&&!observed)||(type!=="obs"&&!valid)||(type==="res"&&!observed)){
    return {...p.mapData,name:p.mapData.name+"　"+(observed?"参考重力 mGal":"高程 m")};
  }
  return {name:$("surveyLayer").selectedOptions[0].textContent+" / "+units[key],
    rows:p.survey3d.map((s,i)=>[s.y,s.x,type==="obs"?s[key]:
      type==="res"?s[key]-mappedResult[key][i]:mappedResult[key][i]])};
}
function mapControls(node){
  const row=document.createElement("div");row.className="row monitorButtons";
  const pick=document.createElement("select");pick.id="surveyLayer";
  for(const [type,name] of [["pred","计算"],["obs","参考"],["res","残差"]]){
    for(const key of ["grav","mag"])pick.add(new Option(name+seriesNames[key],type+"-"+key));
  }
  pick.onchange=()=>{
    planeDisplay="raw";
    if(currentChannel()||pick.value==="raw"){redrawAux();return;}
    if(!p.survey3d?.length)return toast("请先导入平面重磁测点");
    if(!pick.value.startsWith("obs")&&mappedResult?.source!==p)toast("请先计算平面测点");
    else if(!pick.value.startsWith("pred")&&p.survey3d[0].grav==null)toast("当前测点没有参考值");
    redrawAux();
  };
  row.append(pick,mkButton("平面正演",predictSurvey),mkButton("导出 CSV",exportSurvey));
  for(const b of row.querySelectorAll("button"))b.classList.add("stationOnly");
  planeControls(node,row);
  node.append(row);
}
function computeEngineField(volume){
  const settings=volume&&typeof gwLoadSettings==="function"?gwLoadSettings():null;
  const options=[["auto","自动 CPU　大网格无矩阵"],["cpu","CPU 无矩阵"],["cuda","NVIDIA CUDA　双精度"]];
  if(volume)options.unshift(["prefer","自动　GPU 优先，失败时回退 CPU 无矩阵"]);
  return ["计算引擎",settings?(settings.gpuMode==="cpu"?"cpu":"prefer"):"auto",options];
}
function imagingBackend(engine,count){
  if(engine==="prefer")return "cuda";
  if(engine==="auto")return count>4000000?"cpu":"dense";
  return engine;
}
function mviWizard(){
  const rows=imagingInput(true);
  const [x0,x1]=limits(rows.map(s=>s.x)),[y0,y1]=limits(rows.map(s=>s.y));
  const low=limits(rows.map(s=>s.z))[0];
  check(rows.length>=4&&x1>x0&&y1>y0,"至少需要覆盖二维区域的四个磁测点");
  const terrain=p.dem3d;
  const opts=[["flat","水平顶面"]];
  if(terrain)opts.push(["dem","独立 DEM"]);
  fieldsDialog("三维磁化矢量反演　MVI",[
    ["北向格数",10],["东向格数",10],["垂向层数",8],["地形掩膜",terrain?"dem":"flat",opts],
    ["顶面高程 / m",terrain?Math.ceil(limits(terrain.values)[1]):low-1],["总厚度 / m",100],
    ["正则系数 α",.05],["深度指数",1],["迭代上限",600],["相对残差阈值",1e-6],["测点标准差 nT（0 用 RMS）",0],
    computeEngineField(true),
    ["选参","manual",[["manual","手动"],["joint","联合偏差扫描　7 档 α"],["jointFine","联合偏差扫描　局部加密（最多 9 档）"],["auto","L 曲线"],["gcv","随机迹 GCV"],["morozov","Morozov　χ²/N = 1"]]],
    ["参考矢量","constant",[["constant","零矢量"],["vector","上次同网格 MVI 分量"]]],["GCV 探针数","16",[["16","16"],["32","32"],["64","64"]]],
    ["分量约束","off",[["off","无界 PCG"],["on","三分量共用边界　L-BFGS-B"],["joint","密度 + 三分量交叉梯度联合"]]],["分量下限 A/m",-1],["分量上限 A/m",1],["密度差下限 kg/m³",-1000],["密度差上限 kg/m³",1000],["交叉梯度权重",.01],["重力标准差 mGal",.01]
  ],([nx,ny,nz,mask,top,depth,smooth,depthWeight,iterations,tolerance,sigma,engine,choose,reference,probes,limited,lower,upper,gl,gu,coupling,sigmaG])=>{
    const refineJoint=choose==="jointFine";
    if(refineJoint)choose="joint";
    const count=3*nx*ny*nz*rows.length;
    check([nx,ny,nz].every(v=>Number.isInteger(v)&&v>=2&&v<=256)&&nx*ny*nz<=100000,"每轴 2–256，最多 10 万体元");
    check(depth>0&&smooth>0&&depthWeight>=0&&depthWeight<=4&&tolerance>0&&tolerance<1&&Number.isInteger(iterations)&&iterations>0&&iterations<=1000&&sigma>=0,"检查厚度、正则系数、深度指数、迭代次数、阈值及标准差");
    check(mask==="dem"||top<low,"水平顶面须低于所有测点");
    const cfg={nx,ny,nz,x0,y0,top,dx:(x1-x0)/nx,dy:(y1-y0)/ny,dz:depth/nz,kind:"M",channels:["mag"],mvi:true,
      iterations,smooth,depthWeight,tolerance,wx:1,wy:1,wz:1,refineJoint,choose,reference,probes:+probes,randomTrace:choose==="gcv",refG:0,refM:0,solver:"pcg",backend:imagingBackend(engine,count),allowCpuFallback:engine==="prefer",focus:false,coupling:0};
    if(limited!=="off"){
      check(choose!=="gcv","有界 MVI 不适用线性 GCV，请选手动、L 曲线或偏差准则");
      check(lower<upper,"分量下限必须小于上限");
      cfg.componentBounds=[lower,upper];
    }
    check(choose!=="morozov"||sigma>0,"偏差准则需要正标准差");
    if(sigma>0)cfg.noise={mag:sigma,grav:1,pct:0,target:choose==="morozov"?1:0};
    if(mask==="dem"){
      Object.assign(cfg,volumeMask(cfg,requireDemCrs(terrain),rows));check(cfg.air.some(k=>k<nz),"请增加厚度以包含有效单元");
    }
    if(choose==="joint")check(limited==="joint"&&sigma>0,"联合扫描需选密度 + 三分量联合，并填写磁力标准差");
    if(limited==="joint"){
      check(["manual","joint"].includes(choose)&&gl<gu&&coupling>0&&sigmaG>0,"联合反演需手动 α 或联合偏差扫描，密度上下限有序，权重和重力标准差为正");
      Object.assign(cfg,{jointVector:true,channels:["grav","mag"],densityBounds:[gl,gu],coupling,backend:cfg.backend==="cuda"?"cuda":"cpu"});
      if(cfg.noise)cfg.noise.grav=sigmaG;
    }
    if(reference==="vector"){
      const old=p.imaging?.cfg;
      check(old?.mvi&&JSON.stringify(old.air)===JSON.stringify(cfg.air)&&["nx","ny","nz","dx","dy","dz","x0","y0","top"].every(k=>old[k]===cfg[k]),"需要同网格、同空气掩膜的 MVI 结果");
    }
    if(choose==="gcv"&&cfg.backend!=="dense"&&!confirm("GCV 将进行 "+(7*(1+Number(probes)))+" 次无矩阵试算，可能耗时较长。是否继续？"))throw Error("已取消试算");
    startImage(cfg,rows,count).catch(reportFailure);
  },"开始反演");
  const note=document.createElement("p");
  note.textContent="从总场磁异常同时估计北、东、向下磁化分量。按三个分量合计，400 万项以上自动切换 CPU 无矩阵。随机迹 GCV 需 119 至 455 次试算。解具有多解性，低幅值处方向不可靠。";
  $("dialogBody").append(note);
  $("arg15").onchange=()=>{for(const i of [16,17])$("arg"+i).parentElement.hidden=$("arg15").value==="off";for(const i of [18,19,20,21])$("arg"+i).parentElement.hidden=$("arg15").value!=="joint";};
  $("arg15").onchange();
  $("arg3").onchange=()=>{$("arg4").value=$("arg3").value==="dem"?Math.ceil(limits(terrain.values)[1]):low-1;};
}
function independentStations(key){
  const layer=processed[key],obs=p.obs[key];
  for(let c=layer;c?.step;c=c.parent)
    check(c.step.op!=="sample","独立站位反演不能使用等距重采样结果，请旁路重采样步骤");
  const filled=new Set(obs.interpolatedX||[]);
  if(obs.missing==="interpolate"&&Array.isArray(obs.raw)){
    for(const row of obs.raw)if(row[1]==null)filled.add(row[0]);
  }
  if(!filled.size)return layer;
  const rows=[],heights=[];
  layer.rows.forEach((row,i)=>{
    if(!filled.has(row[0])){rows.push(row);heights.push(layer.heights[i]);}
  });
  check(rows.length>=2,"排除导入插值点后，独立观测不足");
  return {...layer,rows,heights,excluded:layer.rows.length-rows.length};
}
function independentVoxelInput(){
  const channels=["grav","mag"];
  for(const [attr,datum] of [["crs",p.crs],["datum",p.verticalDatum]]){
    const values=[datum,...channels.map(k=>p.obs[k]?.source?.mapping?.[attr])].filter(Boolean);
    check(new Set(values).size<=1,"重磁水平或垂向基准不一致，请先转换");
  }
  check(channels.every(k=>processed[k]?.knownSurface&&!processed[k].continued&&processed[k].unit===units[k]),
    "请载入重磁两个通道的原单位观测和真实测点高程，旁路延拓、归算及导数步骤");
  const layers=channels.map(independentStations);
  const lo=Math.max(...layers.map(layer=>layer.rows[0][0]));
  const hi=Math.min(...layers.map(layer=>layer.rows.at(-1)[0]));
  check(hi>lo,"两场没有共同里程");
  const rows=[],fields=[];
  for(const key of channels){
    const layer=layers[fields.length],start=rows.length;
    layer.rows.forEach(([x,value],i)=>{
      if(x<lo||x>hi)return;
      const z=layer.heights[i];
      check(Number.isFinite(z),"观测点缺少高程");
      rows.push({x,y:0,z,[key]:value});
    });
    check(rows.length-start>=4,"重叠区间内重力和磁力各需至少 4 个测点");
    fields.push({key,original:layer.original.rows.length,processed:processed[key].rows.length,excluded:layer.excluded||0,used:rows.length-start,
      heights:limits(rows.slice(start).map(r=>r.z)),interpolated:0,maxSpan:0});
  }
  check(rows.length<=20000,"独立站位合计限 20000 点，请缩短测线范围");
  return {rows,audit:{fields,count:rows.length,start:lo,end:hi,splitAt:fields[0].used}};
}
function imageWizard(volume,fast=true,independent=false){
  const separate=independent?independentVoxelInput():null;
  const rows=separate?.rows??imagingInput(volume);
  check(rows.length>=4,"参与反演的共同测点至少需要 4 个");
  const minZ=Math.min(...rows.map(r=>r.z));
  const audit=volume?null:separate?.audit??stationAudit(rows);
  const priorBounds=p.imaging?.cfg?.bounds;
  const [gLow,gHigh]=priorBounds?.grav||[-800,800];
  const [mLow,mHigh]=priorBounds&&p.imaging.cfg.kind===p.kind?priorBounds.mag:(p.kind==="M"?[-.2,.2]:[-.01,.01]);
  let pinText="",priorFiles=null;
  const defs=[["沿线 / 北向格数",volume?12:32],["东向格数",volume?12:1],
    ["深度层数",volume?6:10],["网格顶面高程 (m)",Math.floor(minZ)-1],
    ["总厚度 (m)",100],["迭代上限",fast==="gcv"?1000:fast==="bounded"?600:fast?300:35],["正则化系数 α",.05],
    ["交叉梯度权重（联合模式）",fast?0:.1],["深度加权指数",1],
    ["正则项","smooth",[["smooth","二次平滑"],["compact","聚焦　平滑总变差"]]],
    ["求解方法",fast==="bounded"?"bounded":fast?"pcg":"gradient",[["bounded","L-BFGS-B　物性上下界"],["pcg","原生 PCG　各场独立"],["gradient","梯度法　支持联合约束"]]],
    ["正则化选参",fast==="gcv"?"gcv":"manual",[["manual","手动 α"],["pair","分场 α · 二维参数扫描与验证"],["jointBalanced","双场均衡扫描　逐轮加密（最多 13 档）"],["couplingScan","固定 α · 交叉梯度四档对照"],["joint","联合偏差扫描　7 档 α"],["jointFine","联合偏差扫描　局部加密（最多 9 档）"],["auto","L 曲线　7 个候选值"],["gcv","GCV　7 个候选值"],["morozov","Morozov　目标 χ²/N"]]],
    ["相对残差阈值",fast==="gcv"?1e-8:.00001],["沿线 / 北向平滑权重",1],["东向平滑权重",1],["垂向平滑权重",1],
    ["参考模型","constant",[["constant","均匀背景"],["previous","上次同网格成像"],...(volume?[["external","导入 VTK / UBC"]]:[])]],
    ["参考密度差 (kg/m³)",0],[p.kind==="M"?"参考磁化强度差 (A/m)":"参考磁化率差 (SI)",0],
    ["密度差下限 (kg/m³)",gLow],["密度差上限 (kg/m³)",gHigh],
    [p.kind==="M"?"磁化强度差下限 (A/m)":"磁化率差下限 (SI)",mLow],
    [p.kind==="M"?"磁化强度差上限 (A/m)":"磁化率差上限 (SI)",mHigh],
    ["参考模型依赖性",fast==="gcv"?"yes":"no",[["no","不计算"],["yes","计算 DOI 指数"]]],
    ["密度差增量 (kg/m³)",500],[p.kind==="M"?"磁化强度差增量 (A/m)":"磁化率差增量 (SI)",p.kind==="M" ? .1 : .005],["DOI 试算阈值",.5],["地形处理","flat",[["flat","水平顶面"],["terrain",volume?"三维 DEM 掩膜　避让 1 m":"二维地形掩膜　避让 1 m"]]],
    ["观测误差","none",[["none","统一 RMS 归一化"],["sigma","底噪 + 相对误差"]]],
    ["重力底噪 (mGal)",.01],["磁力底噪 (nT)",1],["相对误差 (%)",2],
    ["目标 χ²/N（0 关闭）",0],computeEngineField(volume),
    ["TV 平滑 ε（归一化）",.01],["随机迹探针数","16",[["16","16"],["32","32"],["64","64"]]]];
  defs.push(["磁力 α 中心",.3],["参数组合","scan",[["scan","3 × 3 对数网格 + 局部加密"],["fixed","固定两场 α"]]],
    ["独立复核","yes",[["yes","三段留出、底噪、网格和 DOI"],["no","只做全线求解"]]],
    ["密度参考增量 kg/m³",100],["磁性参考增量",p.kind==="M"?.2:.001]);
  fieldsDialog(independent?"异高重磁体元反演":(volume?"三维体元":"二维剖面")+"成像　"+({g:"重力",m:"磁力",both:"重磁联合"})[mode],defs,
    ([nx,ny,nz,top,depth,iterations,smooth,coupling,depthWeight,penalty,solver,choose,tolerance,wx,wy,wz,reference,refG,refM,gl,gu,ml,mu,doi,shiftG,shiftM,threshold,relief,noise,grav,mag,pct,target,engine,epsilon,probes,magAlpha,pairMode,review,shiftRho,shiftMag])=>{
      const dual=choose==="pair";
      if(dual)choose="manual";
      const couplingScan=choose==="couplingScan";
      if(couplingScan){
        check(solver==="bounded"&&mode==="both"&&coupling>0&&Number.isFinite(coupling*10)&&coupling/10>0&&noise==="sigma"&&doi!=="yes"&&!pgiEnabled.checked,
          "耦合对照需要重磁联合有界求解、正交叉梯度权重和标准差误差模型，请关闭 DOI 与岩性混合先验");
        choose="manual";
      }
      const balanced=choose==="jointBalanced";
      const refineJoint=balanced||choose==="jointFine";
      if(refineJoint)choose="joint";
      if(independent){
        check(mode==="both","请先切换至重磁联合模式");
        check(solver==="bounded"||solver==="pcg","独立站位须使用 PCG 或有界求解器");
        check(JSON.stringify(independentVoxelInput().rows)===JSON.stringify(rows),"测点已变化，请重新打开反演设置");
      }
      if(independent||audit?.fields.some(f=>f.interpolated))check($("sameLineReview").checked,independent?"请核对同线、同向及高程基准":"请核对两场的测线位置、里程方向及插值跨度");
      const mask=solver!=="gradient"&&relief==="terrain";
      check([nx,ny,nz,iterations].every(Number.isInteger)&&nx>=2&&nz>=2&&nx<=256&&nz<=256&&
        (volume?ny>=2&&ny<=256:ny===1),"二维东向格数取 1，其余格数取 2–256");
      const maxIterations=solver==="gradient"?300:10000;
      check(iterations>=1&&iterations<=maxIterations&&depth>0&&smooth>=0&&coupling>=0&&depthWeight>=0&&depthWeight<=4&&(mask||top<minZ),
        "水平顶面须低于所有观测点、厚度为正、迭代 1–"+maxIterations+" 轮、权重非负、深度指数 0–4");
      const count=nx*ny*nz*rows.length;
      const backend=solver==="gradient"?"dense":imagingBackend(engine,count);
      check(backend!=="dense"||count<=4000000,"梯度法限 400 万项，请使用原生求解器");
      check(nx*ny*nz<=1000000,"无矩阵 PCG 最多 100 万体元");
      const [x0,x1]=limits(rows.map(r=>r.x)),[y0,y1]=limits(rows.map(r=>r.y));
      check(x1>x0&&(!volume||y1>y0),"测点覆盖范围不足");
      const cfg={stationAudit:audit,splitAt:audit?.splitAt,backend,allowCpuFallback:backend==="cuda"&&engine==="prefer",nx,ny,nz,top,x0,y0,dx:(x1-x0)/nx,dy:volume?(y1-y0)/ny:0,dz:depth/nz,
        iterations,smooth,coupling,depthWeight,focus:penalty==="compact",channels:keys(),kind:p.kind};
      if(choose==="joint")check(smooth>0&&solver==="bounded"&&mode==="both"&&noise==="sigma"&&doi!=="yes","联合扫描要求正 α、重磁联合、有界求解、标准差误差模型并关闭 DOI");
      if(choose==="morozov")check(noise==="sigma"&&target>0,"偏差准则须设置观测误差及正目标 χ²/N");
      if(noise==="sigma"&&solver!=="gradient"){
        check((mode==="m"||grav>0)&&(mode==="g"||mag>0)&&pct>=0&&target>=0,"底噪须为正，相对误差和目标须非负");
        cfg.noise={grav,mag,pct,target:choose==="morozov"?target:!couplingScan&&choose==="manual"&&!(solver!=="gradient"&&doi==="yes")?target:0};
      }
      if(mask){
        check(!volume||p.dem3d,"请先从「数据 → 三维地形 DEM」导入独立地形");
        Object.assign(cfg,volume?volumeMask(cfg,requireDemCrs(p.dem3d),rows):terrainMask(cfg,p.terrain,terrainAt));
        check(cfg.air.some(n=>n<nz),"地形下没有完整单元，请增加总厚度");
      }
      if(solver!=="gradient"&&choose==="gcv")cfg.randomTrace=solver==="bounded"||backend!=="dense"||nx*ny*nz>1024||rows.length>512;
      if(solver!=="gradient"&&doi==="yes"){
        check((mode==="m"||shiftG>0)&&(mode==="g"||shiftM>0)&&threshold>0,"参考增量和试算阈值须大于 0");
        cfg.doi={grav:shiftG,mag:shiftM,threshold};
      }
      if(solver==="bounded"){
        check(nx*ny*nz<=100000,"有界成像最多 10 万个单元");
        check(mode==="m"||gl<gu,"密度差下限必须小于上限");
        check(mode==="g"||ml<mu,"磁性下限必须小于上限");
        cfg.bounds={grav:[gl,gu],mag:[ml,mu]};
      }
      if(solver!=="gradient"){
        check(smooth>0&&tolerance>0&&tolerance<1&&Math.min(wx,wy,wz)>=0,"要求 α 为正、阈值在 0 与 1 之间，各向权重非负");
        Object.assign(cfg,{solver,choose,refineJoint,balanced,couplingScan,tolerance,wx,wy,wz,reference,refG,refM,coupling:solver==="bounded"&&mode==="both"?coupling:0,focus:solver==="bounded"&&penalty==="compact"});
        check(!file.disabled,"请等待约束文件读取完成");
        cfg.probes=+probes;
        if(cfg.focus){check(epsilon>=1e-6&&epsilon<=1,"TV 平滑 ε 应在 0.000001–1 之间");cfg.epsilon=epsilon;}
        if(solver==="bounded"&&pinText)cfg.pins=parsePins(pinText,cfg);
        if(solver==="bounded"&&mode==="both"&&pgiEnabled.checked)cfg.pgi=parsePgi(pgiText.value,Number(pgiWeight.value));
        if(cfg.coupling||cfg.focus||cfg.pins||cfg.pgi)check(["manual","joint"].includes(choose)&&!cfg.doi,"非线性约束请使用手动 α 或联合偏差扫描并关闭 DOI");
        if(reference==="previous"){
          const prev=p.imaging?.cfg;
          check(prev&&!prev.mvi&&JSON.stringify(prev.air)===JSON.stringify(cfg.air)&&["nx","ny","nz","top","dx","dy","dz","x0","y0"].every(k=>prev[k]===cfg[k])&&
            cfg.channels.every(k=>prev.channels.includes(k))&&(!cfg.channels.includes("mag")||prev.kind===cfg.kind),
            "上次成像与本次网格、物理场或磁性单位不一致");
        }
      }
      let external=null;
      if(cfg.reference==="external"){
        check(!priorInput.disabled&&priorFiles,"请加载 VTK 或解压后的 UBC 模型文件");
        external=readVolumePrior(priorFiles,cfg);
        cfg.priorFiles=Object.keys(priorFiles);
      }
      if(dual){
        check(!volume&&!independent&&mode==="both"&&solver==="bounded"&&backend==="dense"&&noise==="sigma"&&!cfg.doi&&!cfg.focus&&!cfg.pins&&!cfg.pgi&&reference==="constant",
          "分场 α 需要二维同站重磁、稠密 CPU、有界二次平滑、均匀参考、底噪加相对误差，不支持固定单元或岩性先验");
        check(!audit.fields.some(f=>f.interpolated)&&rows.length>=9&&magAlpha>0&&Math.min(nx,nz)>=4,"需至少 9 个同站实测点、每轴至少 4 格且磁力 α 为正");
        check(rows.every((r,i)=>!i||r.x>rows[i-1].x),"请先合并重复里程");
        check([smooth,magAlpha].every(a=>a*.1>0&&Number.isFinite(a*10)),"请调整两场参数范围");
        if(review==="yes"){
          profileBlocks(rows);
          check(Math.round(nx*1.25)*Math.round(nz*1.25)*rows.length<=4000000&&Math.max(nx,nz)<=205,"加密网格超出 CPU 限制，请缩小网格");
          check(shiftRho>0&&shiftMag>0&&refG>=gl&&refG+shiftRho<=gu&&refM>=ml&&refM+shiftMag<=mu,"参考值及正增量须在物性边界内");
        }
        cfg.noise.target=0;
        cfg.pair={gravityCenter:smooth,scan:pairMode==="scan",review:review==="yes",grav:shiftRho,mag:shiftMag,center:magAlpha};
      }
      startImage(cfg,rows,count,external);
    },"开始成像");
  const gridForm=$("dialogBody").querySelector(".formgrid");
  const body=$("dialogBody"),tabs=document.createElement("div"),summary=document.createElement("div");summary.className="solverSummary";
  $("dialog").style.width="850px";
  const layout=document.createElement("div");
  layout.className="inversionSetup";
  layout.append(tabs,gridForm,summary);body.append(layout);
  const field=i=>$("arg"+i);
  const sections=[[27,0,1,2,3,4],[10,33,5,12,8,9,34,7,28,29,30,31,32],[16,17,18,13,14,15,19,20,21,22],[11,35,6,36,37,38,39,40,23,24,25,26]];
  const titles=["网格与地形","求解与约束","先验与边界","选参与诊断"];
  let active=0;
  const buttons=titles.map((title,i)=>mkButton((i+1)+"　"+title,()=>{active=i;toggle();}));
  tabs.append(...buttons);
  const presets=document.createElement("div");presets.className="solverPresets";
  for(const [label,solver,iterations,penalty] of [
    ["快速预览","pcg",60,"smooth"],["光滑稳健","pcg",300,"smooth"],
    ["聚焦锐化","bounded",600,"compact"],["有界岩性","bounded",600,"smooth"]]){
    presets.append(mkButton(label,()=>{
      field(10).value=solver;field(5).value=iterations;field(9).value=penalty;
      field(12).value=.00001;field(11).value="manual";field(23).value="no";
      toggle();
    }));
  }
  gridForm.append(presets);
  for(const i of sections.flat())gridForm.append(field(i).parentElement);
  const pins=document.createElement("div"),file=document.createElement("input"),pinStatus=document.createElement("span");
  file.type="file";file.accept=".txt,.csv,.dat";file.id="pinFile";
  file.onchange=async()=>{
    const f=file.files?.[0];pinText="";pinStatus.textContent="";
    if(!f)return;
    file.disabled=clearPins.disabled=true;
    try{
      if(f.size>2000000)throw Error("约束文件超过 2 MB");
      const t=await f.text();
      if(!t.trim())throw Error("约束文件为空");
      pinText=t;pinStatus.textContent="已加载　启动时校验网格";
    }catch(e){file.value="";pinStatus.textContent=e.message;}
    finally{file.disabled=clearPins.disabled=false;}
  };
  const clearPins=mkButton("清除约束",()=>{file.value=pinText=pinStatus.textContent="";});
  pins.append("固定体元　场,沿线或北,东,高程,物性值",file,pinStatus,clearPins);
  if(volume)pins.append(mkButton("直孔采样点转约束",()=>{
    if(file.disabled)return;
    try{
      const text=boreholePins(p.holes||[],keys());
      if(pinText&&!confirm("替换当前向导中的固定体元约束？"))return;
      file.value="";pinText=text;pinStatus.textContent="已载入直孔约束　"+text.split("\n").length+" 条，按孔口高程减深度定位";
    }catch(e){pinStatus.textContent=e.message;}
  }));
  const priorBox=document.createElement("div"),priorInput=document.createElement("input"),priorStatus=document.createElement("small");
  priorInput.type="file";priorInput.multiple=true;priorInput.accept=".vtk,.msh,.mod";priorInput.id="priorFiles";
  priorBox.append("单个 VTK 或同时选择 UBC 网格、掩膜和物性文件",priorInput,priorStatus);
  priorInput.onchange=async()=>{
    const files=Array.from(priorInput.files);
    priorFiles=null;priorInput.disabled=true;priorStatus.textContent="读取中…";
    try{
      check(files.length>0&&files.reduce((a,f)=>a+f.size,0)<=128*1024*1024,"文件合计上限 128 MiB");
      const data=Object.create(null);
      for(const f of files){check(!Object.hasOwn(data,f.name),"文件重名");data[f.name]=await f.text();}
      priorFiles=data;priorStatus.textContent=files.length+" 个文件，启动时校验";
    }catch(e){priorStatus.textContent=e.message;}
    finally{priorInput.disabled=false;}
  };
  const pgi=document.createElement("div");
  pgi.style.gridColumn="1/-1";
  pgi.innerHTML='<label><input type="checkbox" id="pgiEnabled"> PGI 岩石物理引导　固定高斯混合</label><div hidden><label>引导权重<input type="number" id="pgiWeight" step="any" value="0.01"></label><p>每行一类，依次为相对权重、密度差均值、磁性均值、密度差标准差、磁性标准差、相关系数。单位 kg/m³ 与 '+(p.kind==="M"?"A/m":"SI")+'。不含表头。</p><textarea id="pgiText" rows="4" style="width:100%" placeholder="粘贴 2 至 32 行岩性统计参数"></textarea></div>';
  gridForm.append(pins,priorBox,pgi);
  const pgiEnabled=$("pgiEnabled"),pgiText=$("pgiText"),pgiWeight=$("pgiWeight");
  const fit=document.createElement("details");
  fit.innerHTML='<summary>从物性样本拟合高斯混合</summary><label>类别数<input type="number" min="2" max="32" value="2"></label><textarea rows="4" style="width:100%" placeholder="每行两列，密度差与磁性，无表头"></textarea>';
  const samples=fit.querySelector("textarea"),fitStatus=document.createElement("p");
  const estimateMixture=data=>{
    try{
      const classes=fitPgi(data,Number(fit.querySelector("input").value));
      pgiText.value=classes.map(row=>row.join(",")).join("\n");
      fitStatus.textContent=data.length+" 个样本　已生成 "+classes.length+" 类，请复核下方参数";
    }catch(e){fitStatus.textContent=e.message;}
  };
  fit.append(mkButton("拟合样本",()=>estimateMixture(samples.value.trim().split(/\r?\n/).map(s=>s.trim().split(/[,;\s]+/).map(Number)))),
    mkButton("使用六列直孔样本",()=>estimateMixture((p.holes||[]).filter(r=>r.length===6).map(r=>r.slice(4)))),fitStatus);
  pgiText.before(fit);
  pgiEnabled.onchange=()=>{pgi.lastChild.hidden=!pgiEnabled.checked;};
  const size=document.createElement("strong"),info=document.createElement("p"),note=document.createElement("p");
  const fallback=mkButton("改用 L 曲线",()=>{field(11).value="auto";toggle();});
  summary.append(size,info,note,fallback);
  if(audit){
    const details=document.createElement("details");
    reportElement(details,"summary","站位核对 · "+audit.count+" 个参与点");
    reportElement(details,"p","参与区间 "+fmt(audit.start,3)+" 至 "+fmt(audit.end,3)+" m");
    for(const field of audit.fields)reportElement(details,"p",seriesNames[field.key]+" · 原始 "+field.original+"，处理 "+field.processed+
      (independent?"，排除插值 "+field.excluded+"，参与 "+field.used+"，高程 "+field.heights.map(v=>fmt(v,3)).join(" 至 ")+" m":"，插值 "+field.interpolated+"，最大插值跨度 "+fmt(field.maxSpan,3)+" m"));
    if(independent){
      reportElement(details,"p","按各场 x 和 z 独立计算，不补点。仅适用于同一二维剖面。");
      field(10).querySelector('[value="gradient"]').disabled=true;
    }
    summary.append(details);
    if(independent||audit.fields.some(f=>f.interpolated)){
      details.open=true;
      const label=document.createElement("label"),confirmLine=document.createElement("input");
      confirmLine.id="sameLineReview";confirmLine.type="checkbox";
      label.append(confirmLine,independent?" 已核对同线、同向及高程基准":" 已核对同一测线、里程方向和插值跨度");summary.append(label);
    }
  }
  function estimate(){
    const n=rows.length, m=+field(0).value*field(1).value*field(2).value;
    const large=m*n>4000000,over=large&&field(10).value==="gradient",limited=m>1024||n>512||field(33).value!=="auto";
    const gcv=field(10).value!=="gradient"&&field(11).value==="gcv";
    size.textContent=n+" 测点　"+m+" 单元";
    info.textContent=(large||field(33).value!=="auto"?"按需计算　单场稠密等价 ":"单场矩阵 ")+(m*n*8/1048576).toFixed(2)+" MiB\n最低测点 "+fmt(minZ,2)+" m\n"+
      ({gradient:"梯度法",bounded:"L-BFGS-B",pcg:"PCG"})[field(10).value]+
      (field(10).value==="gradient"?"":"　"+field(11).selectedOptions[0].text)+
      (over?"\n矩阵超过 400 万项，请减小网格":limited&&gcv?"\nHutchinson 随机迹　每场 "+(7*(1+Number(field(35).value)))+" 次试算":"");
    fallback.hidden=!limited||!gcv||over;
  }
  gridForm.addEventListener("input",estimate);
  for(const i of [13,14,15]){
    const range=document.createElement("input"),input=field(i);
    range.type="range";range.min=0;range.step=.05;range.max=4;range.value=input.value;
    range.setAttribute("aria-label",defs[i][0]);
    range.oninput=()=>{input.value=range.value;};
    input.oninput=()=>{range.max=Math.max(4,+input.value);range.value=input.value;};
    input.after(range);
  }
  const toggle=()=>{
    for(const i of sections.flat())field(i).parentElement.hidden=i===1&&!volume;
    const pcg=$("arg10").value!=="gradient",bounded=$("arg10").value==="bounded",constant=$("arg16").value==="constant";
    for(let i=11;i<=18;i++)$("arg"+i).parentElement.hidden=!pcg||i===14&&!volume||
      i===17&&(!constant||mode==="m")||i===18&&(!constant||mode==="g");
    $("arg7").parentElement.hidden=pcg&&!bounded||mode!=="both";$("arg9").parentElement.hidden=pcg&&!bounded;
    priorBox.hidden=!volume||!pcg||active!==2||field(16).value!=="external";
    pgi.hidden=!bounded||mode!=="both"||active!==2;
    field(34).parentElement.hidden=!bounded||field(9).value!=="compact";
    field(35).parentElement.hidden=field(11).value!=="gcv";
    pins.hidden=!bounded||active!==2;
    for(let i=19;i<=22;i++)$("arg"+i).parentElement.hidden=!bounded||(i<21?mode==="m":mode==="g");
    $("arg12").parentElement.firstChild.textContent=bounded?"相对投影梯度阈值":"相对残差阈值";
    const linear=pcg;
    if(!pcg)field(11).value="manual";
    $("arg11").querySelector('[value="gcv"]').disabled=!linear;
    for(const option of field(11).options)if(["joint","jointFine","jointBalanced","couplingScan"].includes(option.value))option.disabled=!bounded||mode!=="both";
    if((!bounded||mode!=="both")&&["joint","jointFine","jointBalanced","couplingScan"].includes(field(11).value))field(11).value="manual";
    if(!linear&&$("arg11").value==="gcv")$("arg11").value="manual";
    $("arg23").parentElement.hidden=!linear;
    for(let i=24;i<=26;i++)$("arg"+i).parentElement.hidden=!linear||$("arg23").value!=="yes"||i===24&&mode==="m"||i===25&&mode==="g";
    note.textContent=bounded&&field(11).value==="gcv"?"有界 GCV 以随机扰动差分近似自由度。仅适用于各场独立二次平滑，候选解需收敛。":linear&&$("arg11").value==="gcv"?"GCV 以输入 α 为中心扫描，小型稠密问题使用精确迹，其余使用所选数量的随机探针，耗时较长。DOI 阈值仅用于参考模型依赖性试算。":bounded?"交叉梯度权重为正时联合求解。联合偏差扫描用两场标准差评估 7 档 α，仅采用收敛解。硬约束文件无表头，场为 G 或 M，二维东坐标填 0。":pcg?"二次平滑作用于相对参考模型的变化。重磁分别求解，不施加交叉梯度。L 曲线扫描约需 8 次求解。":
      "梯度法支持平滑、聚焦和重磁交叉梯度约束。";
    const pairOption=Array.from(field(11).options).find(o=>o.value==="pair");
    pairOption.disabled=volume||independent||!bounded||mode!=="both";
    if(pairOption.disabled&&field(11).value==="pair")field(11).value="manual";
    const pair=field(11).value==="pair";
    for(const i of [36,37,38,39,40])field(i).parentElement.hidden=!pair||(i>=39&&field(38).value!=="yes");
    field(6).parentElement.firstChild.textContent=pair?"重力 α 中心":"正则化系数 α";
    if(pair)for(const i of [23,24,25,26])field(i).parentElement.hidden=true;
    const weighted=pcg&&field(28).value==="sigma";
    field(33).parentElement.hidden=!pcg;
    field(28).parentElement.hidden=!pcg;
    field(29).parentElement.hidden=!weighted||mode==="m";
    field(30).parentElement.hidden=!weighted||mode==="g";
    field(31).parentElement.hidden=!weighted;
    field(32).parentElement.hidden=!weighted;
    const discrepancy=field(11).value==="morozov";
    field(32).disabled=!discrepancy&&(field(11).value!=="manual"||(linear&&field(23).value==="yes"));
    if(weighted)note.textContent="σ = 底噪 + 百分比 × |扣背景后数据|。默认值仅供试算。"+(field(32).disabled?"自动选参或 DOI 时禁用目标早停。":"χ²/N 首次不超过目标即停止，0 表示只按求解器条件求解。");
    if(field(11).value==="couplingScan")note.textContent="固定 α，比较零耦合、输入权重的 0.1 倍、原值和 10 倍。正式结果使用输入权重。请在求解与约束中核对正权重和两场底噪。";
    if(field(11).value==="jointFine")note.textContent="先扫描 7 档，再在得分最低的收敛解与相邻档之间按对数中点加密。扫描边界只向内加密，无收敛解则回退手动值。";
    if(field(11).value==="jointBalanced")note.textContent="以两场标准化残差平方均值分别接近 1 为目标，仅对双场收敛解评分。7 档初扫后最多加密 3 轮。请按实际噪声设定底噪，迭代上限可增至 10000。";
    if(pair)note.textContent="两场 α 分别取中心值的 0.1、1、10 倍。局部加密后全复核最多 58 次求解，按里程留出三段并在训练段重新选参。噪声估计只作参考。";
    if(discrepancy)note.textContent="按底噪和相对误差加权，扫描输入 α 的 0.001 至 1000 倍。7 次试算中选择 χ²/N 最接近目标的收敛解。请在求解与约束页核对 σ 和目标。";
    field(27).parentElement.hidden=!pcg;
    if(volume&&pcg&&active===0)note.textContent=p.dem3d?"独立地形："+p.dem3d.name+"。观测点须在地表或地表以上。":"如需地形掩膜，请先从「数据 → 三维地形 DEM」载入米制 E、N、高程三列规则网格。";
    buttons[2].disabled=!pcg;
    if(active===2&&!pcg)active=1;
    buttons.forEach((b,i)=>{b.classList.toggle("on",active===i);b.setAttribute("aria-pressed",i===active);});
    presets.hidden=active!==1;
    for(const i of sections.flat())if(!sections[active].includes(i))field(i).parentElement.hidden=true;
    estimate();
  };
  field(38).onchange=toggle;
  field(9).onchange=toggle;
  field(28).onchange=toggle;
  field(27).onchange=()=>{
    if(field(27).value==="terrain"){
      if(volume&&!p.dem3d){field(27).value="flat";$("dialogError").textContent="请先导入三维地形 DEM";return;}
      const [low,peak]=limits(volume?p.dem3d.values:p.terrain.map(r=>r[1]));
      const high=Math.ceil(peak);
      field(4).value=Math.max(+field(4).value,high-(volume?low:minZ)+100);field(3).value=high;
    }else field(3).value=Math.floor(minZ)-1;
    estimate();
  };
  $("arg10").onchange=()=>{
    if(field(10).value==="gradient"&&field(27).value==="terrain"){field(27).value="flat";field(27).onchange();}$("arg5").value=({bounded:600,pcg:300,gradient:35})[$("arg10").value];toggle();};
  $("arg16").onchange=toggle;
  $("arg11").onchange=$("arg23").onchange=()=>{
    if(["joint","jointFine","jointBalanced","couplingScan","pair"].includes(field(11).value)){
      field(28).value="sigma";
      field(23).value="no";
      field(32).value=0;
      field(5).value=Math.max(+field(5).value,["jointBalanced","pair"].includes(field(11).value)?5000:1000);
    }
    if(field(11).value==="morozov"){
      field(28).value="sigma";
      if(+field(32).value<=0)field(32).value=1;
      field(5).value=1000;
    }
    if($("arg10").value!=="gradient"&&($("arg11").value==="gcv"||$("arg23").value==="yes")){
      if($("arg5").value==="300")$("arg5").value=1000;
      if(+$("arg12").value===1e-5)$("arg12").value=1e-8;
    }
    toggle();
  };
  toggle();
}
let imageController=null;
async function startImage(cfg,rows,count,external=null){
  stopImage();
  const source=p,controller=new AbortController();
  const marker={terminate(){}};
  imageController=controller;imageProcess=marker;
  controller.signal.addEventListener("abort",()=>{
    if(imageController===controller)stopImage();
  },{once:true});
  const voxels=cfg.nx*cfg.ny*cfg.nz;
  const matrixFree=cfg.backend==="cpu"||cfg.backend==="cuda";
  const bytes=voxels*(cfg.mvi?840:384)+rows.length*256+
    (matrixFree?0:voxels*rows.length*(cfg.mvi?32:24));
  try{
    await appJobQueue.submit("体元成像　"+cfg.solver,Math.ceil(bytes/1048576)+16,controller,async ctx=>{
      if(source!==p||imageProcess!==marker)throw Error("测线已切换，取消成像");
      return executeImage(cfg,rows,count,external,ctx);
    });
  }catch(err){
    if(!controller.signal.aborted)toast(err.message);
  }finally{
    if(imageController===controller){
      imageController=null;
      if(imageProcess===marker)imageProcess=null;
    }
  }
}
async function executeImage(cfg,rows,count,external,ctx){
  const {nx,ny,nz,dx,dy,dz,x0,y0,top}=cfg;
  const source=p;
  const field=p.field.slice();
  if(ny>1)field[3]=0;
  const cell={points:[[0,-dz],[dx,-dz],[dx,0],[0,0]],rho:1,M:1,chi:1};
  const unit=cfg.mvi?edgesFor({...cell,M:0,Mr:1,Ir:0,Dr:0},field,"M"):edgesFor(cell,field,p.kind);
  const data=[nx,ny,nz,x0,y0,top,dx,dy,dz,unit.magnet,0,0];
  for(const e of unit.edges)data.push(...Object.values(e));
  for(const pt of rows)data.push(pt.x,pt.y,pt.z);
  if(cfg.solver==="pcg"||cfg.solver==="bounded")return startPcg(cfg,rows,data,external,ctx);
  showCoverage=false;showBounds=false;showDoi=false;
  return new Promise((resolve,reject)=>{
  const worker=new Worker("imaging.js");
  ctx.signal.addEventListener("abort",()=>{worker.terminate();reject(ctx.signal.reason);},{once:true});
  imageProcess=worker;
  switchView("imaging");
  const status=$("imageStatus");
  status.textContent="生成灵敏度矩阵…";
  function fail(message){
    if(worker!==imageProcess)return;
    worker.terminate();imageProcess=null;status.textContent=message;reject(Error(message));
  }
  worker.onerror=e=>fail(e.message||"成像线程异常");
  worker.onmessage=({data})=>{
    if(worker!==imageProcess)return;
    if(data.error)return fail(data.error);
    if(p!==source)return fail("工区已修改，已放弃本次成像结果");
    if(data.progress){ctx.progress(data.progress/cfg.iterations*100);status.textContent="迭代 "+data.progress+" / "+cfg.iterations+"　目标函数 "+data.cost.toPrecision(4);return;}
    worker.terminate();imageProcess=null;
    try{
      change(q=>{q.imaging=data.result;saveInversion(q,imageHistory(data.result));},"网格成像完成");
      $("slice").value=0;
      redrawAux();resolve();
    }catch(err){reject(err);}
  };
  send("sensitivity",{data,count}).then(matrix=>{
    try{
      if(worker!==imageProcess)return;
      const kernels={grav:matrix.grav.slice(),mag:matrix.mag.slice()};
      const values=rows.map(r=>({...r,grav:r.grav-(p.offset?.[0]||0),mag:r.mag-(p.offset?.[1]||0)}));
      worker.postMessage({cfg,rows:values,kernels},[kernels.grav.buffer,kernels.mag.buffer]);
    }finally{matrix.release();}
  }).catch(e=>fail(e.message));
  });
}
function stopImage(){
  const controller=imageController;imageController=null;
  controller?.abort();
  if(imageProcess){native?.postMessage({action:"cancelImaging"});imageProcess.terminate();imageProcess=null;}
  if($("imageStatus"))$("imageStatus").textContent="已停止";
}
let smoothImage=false,outlineModel=false,overlayDoi=false;
function imageDisplaySettings(){
  const flags=[["0","关闭"],["1","开启"]];
  fieldsDialog("成像显示选项",[
    ["双线性插值　连续场",String(+smoothImage),flags],
    ["当前建模体轮廓　二维",String(+outlineModel),flags],
    ["DOI 分界叠加　二维",String(+overlayDoi),flags]
  ],([a,b,c])=>{
    smoothImage=a==="1";outlineModel=b==="1";overlayDoi=c==="1";redrawAux();
  });
  const note=document.createElement("p");
  note.textContent="插值只改变显示与 PNG。触界分布始终按原始格显示。二维轮廓取当前启用的建模体，历史成像与当前模型可能不同。DOI 分界需要已收敛的试算结果。";
  $("dialogBody").append(note);
}
let imageBase=null,compareImage=false;
function resetComparison(){
  imageBase=null;compareImage=showCoverage=showDoi=showBounds=false;
}
function matchingImage(){
  if(imageBase?.id!==p.id||!p.imaging)return false;
  const a=imageBase.result.cfg,b=p.imaging.cfg;
  return !!a.mvi===!!b.mvi&&["nx","ny","nz","dx","dy","dz","x0","y0","top","kind"].every(k=>a[k]===b[k])&&
    JSON.stringify(a.channels)===JSON.stringify(b.channels)&&JSON.stringify(a.air)===JSON.stringify(b.air);
}
function comparing(){
  return compareImage&&matchingImage()&&!showCoverage&&!showDoi&&!showBounds;
}
function probeComparison(node,width,height,margin,slice){
  const canvas=node.querySelector("canvas"),a=imageBase.result,b=p.imaging;
  const {nx,ny,nz,channels}=b.cfg,volume=ny>1;
  const status=$("imageProbe"),marks=node.querySelectorAll(".comparisonPoint");
  const panel=(height-margin-12)/channels.length;
  const clear=()=>{marks.forEach(m=>m.hidden=true);status.hidden=true;};
  canvas.onpointerleave=clear;
  canvas.onpointermove=e=>{
    const x=e.offsetX%width-80,y=e.offsetY-margin-22;
    const f=Math.floor(y/panel),dy=y-f*panel;
    if(x<0||x>=width-190||f<0||f>=channels.length||dy>=panel-78)return clear();
    const col=Math.floor(x/(width-190)*(volume?ny:nx)),row=Math.floor(dy/(panel-78)*(volume?nx:nz));
    const index=volume?slice*nx*ny+col*nx+nx-1-row:row*nx+col;
    if(excluded(b.cfg,index))return clear();
    const k=channels[f],v=a.values[k][index],u=b.values[k][index];
    marks.forEach((m,i)=>{
      m.hidden=false;m.style.left=(i*width+80+x)+"px";m.style.top=e.offsetY+"px";
    });
    status.hidden=false;
    status.textContent="原始体元　基准 "+v.toPrecision(5)+"　当前 "+u.toPrecision(5)+"　差值 "+(u-v).toPrecision(5)+(k==="grav"?" kg/m³":b.cfg.kind==="M"?" A/m":" SI");
  };
}
function initImaging(el){
  const row=document.createElement("div");row.className="row imageActions";
  const item=(name,action)=>["table",name,"",()=>Promise.resolve().then(action).catch(reportFailure)];
  const create=mkButton("新建反演 ▾",()=>menu(create,[
    item("二维物性反演",()=>imageWizard(false)),item("三维体元反演",()=>imageWizard(true)),item("磁化矢量反演",mviWizard)
  ]),"plus");
  const output=mkButton("导出 ▾",()=>{
    const r=p.imaging;check(r,"请先完成成像");
    const list=[item(document.documentElement.lang==="en"?"Inversion DAT":"反演结果 DAT",()=>GWInversionDat.open("image")),
      item("体元 CSV",exportCells),item("逐点拟合 CSV",()=>imageCsv("fit"))];
    if(r.cfg.ny===1&&r.diagnostics&&!r.tensor){
      list.push(item(document.documentElement.lang==="en"?"Fit and model PNG":"拟合曲线与物性组合图 PNG",()=>exportText("inversion-profile",fitModelPng(r),"png")));
    }
    if(r.diagnostics){
      list.push(item("迭代记录 CSV",()=>imageCsv("trace")));
      if(r.cfg.choose==="morozov")list.push(item("偏差准则 CSV",()=>imageCsv("morozov")));
      if(r.cfg.choose==="auto")list.push(item("L 曲线 CSV",()=>imageCsv("curve")));
      if(r.cfg.choose==="gcv")list.push(item("GCV 评分 CSV",()=>imageCsv("gcv")));
    }
    if(r.doi)list.push(item("DOI 分界 CSV",exportDoi));
    if(r.cfg.ny>1)list.push(item("三维体元 VTK",()=>exportText("三维体元",volumeFiles(r,"vtk"),"vtk")),
      item("UBC 网格与模型 ZIP",()=>exportText("UBC三维体元",volumeFiles(r,"ubc"),"zip")));
    menu(output,[...list,null,item("当前图层 PNG",imagePng)]);
  });
  const layers=document.createElement("div");layers.className="imageLayers";
  const model=mkButton("物性",()=>{showCoverage=showBounds=showDoi=false;redrawAux();});
  model.id="propertyLayer";
  row.append(create,mkButton("停止",stopImage),layers);
  const details=mkButton("诊断",imageDiagnostics),coverage=mkButton("灵敏度",()=>{
    showCoverage=!showCoverage;showBounds=false;showDoi=false;redrawAux();
  });
  details.id="diagnostics";coverage.id="coverage";
  const bounds=mkButton("触界分布",()=>{showBounds=!showBounds;showCoverage=false;showDoi=false;redrawAux();});
  bounds.id="boundMap";
  const doi=mkButton("DOI",()=>{showDoi=!showDoi;showBounds=false;showCoverage=false;redrawAux();});
  doi.id="doiLayer";doi.title="参考模型依赖性指数";
  const cutoff=mkButton("阈值",doiSettings);cutoff.id="doiThreshold";
  layers.append(model,coverage,bounds,doi);
  const log=mkButton("log₁₀",()=>{logarithmic=!logarithmic;redrawAux();});
  log.id="logSensitivity";log.title="切换对数与线性色标，导出的灵敏度数值保持原值";
  const compare=mkButton("对照 ▾",()=>menu(compare,[
    item("将当前成像设为基准",()=>{
      check(p.imaging&&!imageProcess,"请先完成成像");
      imageBase={id:p.id,result:p.imaging};compareImage=false;redrawAux();
      toast("已保留基准，在同一网格重新成像后可左右对照");
    }),item(comparing()?"结束左右对照":"左右对照物性",()=>{
      if(comparing())compareImage=false;
      else{
        check(imageBase,"请先设置成像基准");
        check(matchingImage(),"需要同一测线、网格、掩膜、场和物性单位");
        check(imageBase.result!==p.imaging,"请先更改参数并重新成像");
        showCoverage=showBounds=showDoi=false;compareImage=true;
      }
      redrawAux();
    }),item("清除基准",()=>{imageBase=null;compareImage=false;redrawAux();})
  ]));
  compare.id="compareImage";
  el.insertAdjacentHTML("beforeend",'<i class="comparisonPoint" hidden></i><i class="comparisonPoint" hidden></i><span id="imageProbe" hidden></span>');
  row.append(log,cutoff,mkButton("显示",imageDisplaySettings),compare,details,output);
  const slider=document.createElement("input");slider.type="range";slider.id="slice";slider.min=0;slider.value=0;
  slider.oninput=redrawAux;
  const status=document.createElement("span");status.id="imageStatus";
  row.append(slider,status);
  el.append(row);
}
function drawImaging(node,ctx,w,h,exporting=false){
  const result=p.imaging;
  const slider=$("slice");
  slider.hidden=!result||result.cfg.ny===1;
  $("propertyLayer").classList.toggle("on",!showCoverage&&!showBounds&&!showDoi);
  $("doiThreshold").hidden=!result?.doi||!(showDoi||overlayDoi&&result.cfg.ny===1);
  $("doiLayer").hidden=!result?.doi;$("doiLayer").classList.toggle("on",showDoi);
  $("boundMap").hidden=result?.cfg.solver!=="bounded";
  $("boundMap").classList.toggle("on",showBounds);
  $("logSensitivity").hidden=!showCoverage||!result?.coverage;
  $("logSensitivity").classList.toggle("on",logarithmic);
  $("logSensitivity").setAttribute("aria-pressed",logarithmic);
  $("coverage").hidden=!result?.coverage;
  $("coverage").classList.toggle("on",showCoverage);
  $("diagnostics").disabled=!result;
  $("compareImage").classList.toggle("on",comparing());
  if(node){
    node.querySelector("canvas").onpointermove=null;
    node.querySelectorAll(".comparisonPoint,#imageProbe").forEach(el=>el.hidden=true);
  }
  const margin=exporting?82:node.querySelector(".imageActions").offsetHeight+36;
  if(!result){
    caption(ctx,"载入参考异常后，按当前重力、磁力或联合模式启动网格成像。",18,85,"#39536a",12);
    return;
  }
  const {cfg,history}=result;
  const {nx,ny,nz,dx,dy,dz,x0,y0,top}=cfg;
  const volume=ny>1;
  slider.max=nz-1;
  if(slider.lastModel!==result){
    slider.lastModel=result;
    if(cfg.mvi){
      let peak=-1,index=0;
      result.values.mag.forEach((v,i)=>{if(!excluded(cfg,i)&&v>peak){peak=v;index=i;}});
      slider.value=Math.floor(index/(nx*ny));
    }
  }
  if(!imageProcess)$("imageStatus").textContent=result.stale?"输入已更改　显示历史结果":result.dl?"DL　"+result.dl.name+"　第 "+result.dl.epoch+" 轮　RMSE "+cfg.channels.map(k=>result.errors[k].toPrecision(4)+(k==="grav"?" mGal":" nT")).join(" / "):"迭代 "+(history.length-1)+" 轮　"+(cfg.focus?"聚焦":"平滑");
  if(result.tensor&&!imageProcess&&!result.stale)$("imageStatus").textContent="FTG CGLS　"+(history.length-1)+" 轮　"+(result.tensor.converged?"已收敛":"未收敛");
  const slice=volume?+slider.value:0;

  if(result.diagnostics&&!imageProcess&&!result.stale)$("imageStatus").textContent=solverLabel(cfg)+"　"+(history.length-1)+" 轮　"+
    (cfg.channels.every(k=>result.diagnostics[k].converged||result.diagnostics[k].targetReached)?(cfg.channels.some(k=>result.diagnostics[k].targetReached)?"含目标早停":"已收敛"):cfg.channels.some(k=>result.diagnostics[k].stalled)?"步长停滞":"达到迭代上限");
  if(comparing()){
    if(w<650){caption(ctx,"左右对照需要更宽的成像窗口",18,margin);return;}
    const baseline=imageBase.result;
    const range=Object.fromEntries(cfg.channels.map(k=>[k,Math.max(...limits(baseline.values[k]).map(Math.abs),...limits(result.values[k]).map(Math.abs))||1]));
    for(const [i,s] of [baseline,result].entries()){
      ctx.save();ctx.translate(w*i/2,0);ctx.beginPath();ctx.rect(0,0,w/2,h);ctx.clip();
      const name=(i?"当前":"基准")+"　"+(s.diagnostics?solverLabel(s.cfg):"梯度法");
      if(!exporting)caption(ctx,name,16,margin-16,"#193850",12,"left",true);
      paintImaging(s,ctx,w/2,h,margin+(exporting?0:12),slice,exporting,range,name);
      ctx.restore();
    }
    if(node)probeComparison(node,w/2,h,margin+12,slice);
  }else paintImaging(result,ctx,w,h,margin,slice,exporting);
}
function paintImaging(result,ctx,w,h,margin,slice,exporting,range=null,name="",profile=false){
  const {cfg,values,errors}=result;
  const {nx,ny,nz,dx,dy,dz,x0,y0,top}=cfg;
  const volume=ny>1;
  const sensitivity=!profile&&showCoverage&&result.coverage;
  const doi=!profile&&showDoi&&result.doi;
  const boundMap=!profile&&showBounds&&cfg.solver==="bounded";
  if(exporting){
    const label=(volume?"三维水平切片":"二维剖面")+(doi?"　DOI 参考模型依赖性":boundMap?"　触界分布":sensitivity?"　归一化灵敏度":"　物性成像");
    caption(ctx,(name?name+"　":"")+label+"　"+p.lineName,20,21,"#111",18,"left",true);
    const method=result.diagnostics?solverLabel(cfg)+"　"+cfg.channels.map(k=>seriesNames[k]+" α="+Number(result.diagnostics[k].alpha.toPrecision(5))+
       (result.diagnostics[k].targetReached?"（目标早停）":result.diagnostics[k].converged?"":"（未收敛）")).join("   "):"梯度法";
    caption(ctx,method+"　"+nx+" × "+ny+" × "+nz+"　"+result.rows.length+" 个测点"+(result.stale?"　历史结果":""),20,47,"#111",14);
  }
  const height=(h-margin-12)/cfg.channels.length;
  if(height<95||w<300){caption(ctx,"请放大成像面板",18,margin);return;}
  for(const [i,key] of cfg.channels.entries()){
    const scale=sensitivity&&logarithmic?sensitivityScale(sensitivity[key]):null;
    const title=doi?seriesNames[key]+"　DOI 指数":sensitivity?seriesNames[key]+"　归一化灵敏度"+(scale?" (log₁₀)":"") :key==="grav"?"密度差 kg/m³":cfg.mvi?"磁化矢量幅值 A/m":cfg.kind==="M"?"磁化强度差 A/m":"磁化率差 SI";
    const vals=doi?doi[key]:sensitivity?sensitivity[key]:values[key],limit=range?range[key]:doi?(Math.max(...cfg.channels.map(k=>limits(doi[k])[1]))||1):Math.max(...limits(vals).map(Math.abs))||1;
    const topY=margin+22+i*height,left=80,chartW=w-190,chartH=height-78;
    const columns=volume?ny:nx,lines=volume?nx:nz;
    caption(ctx,title+"    RMSE "+errors[key].toPrecision(4)+" "+units[key],16,topY-21,"#193850",13,"left",true);
    if(volume&&w>540)caption(ctx,"层中心高程 "+fmt(top-(slice+.5)*dz)+" m",w-20,topY-21,"#35516b",11,"right");
    if(boundMap&&!volume&&w>565){
      const hits=vals.reduce((sum,v,i)=>sum+Number(!excluded(cfg,i)&&boundCode(cfg,key,v)!==0),0);
      const valid=vals.length-(cfg.air?.reduce((a,b)=>a+b,0)||0);
      caption(ctx,"触界 "+hits+" / "+valid+"　"+fmt(100*hits/valid,1)+"%",w-20,topY-21,"#35516b",12,"right");
    }
    const colorKey=document.createElement("canvas");colorKey.width=1;colorKey.height=257;
    const c=colorKey.getContext("2d");
    c.dark=ctx.dark;c.fillStyle=scaleGradient(c,0,257);c.fillRect(0,0,1,257);
    if(doi||sensitivity||(cfg.mvi&&key==="mag")){
      const grad=c.createLinearGradient(0,0,0,257);
      const palId=typeof p==="object"&&p?.palette||"diverging-rdbu";
      const cb=typeof p==="object"&&p?.cbMode||"none";
      const palEntry=typeof scientificPalettes==="object"&&scientificPalettes?.[palId];
      let ramp=null;
      if(typeof getPaletteStops==="function"){
        // Gradient runs top (max=1) to bottom (min=0), so reverse low->high palette stops.
        if(doi)ramp=getPaletteStops(palEntry?.diverging?palId:"diverging-rdbu",!!ctx.dark,cb).slice().reverse();
        else ramp=getPaletteStops(palEntry&&!palEntry.diverging?palId:"viridis",!!ctx.dark,cb).slice().reverse();
      }
      if(!ramp||ramp.length<2)ramp=doi?["#90294a","#de7449","#ffdea0","#76bba8","#183d63"]:["#172b54","#14618f","#36a19d","#a0d9b4","#faf8e4"];
      ramp.forEach((s,i)=>grad.addColorStop(i/(ramp.length-1),s));
      c.fillStyle=grad;c.fillRect(0,0,1,257);
    }
    const boundColors=["#2876ae",ctx.dark?"#343e49":"#edf0f3","#c95232"];
    const colors=c.getImageData(0,0,1,257).data;
    if(!profile&&smoothImage&&!boundMap){
      const raster=document.createElement("canvas");
      const width=raster.width=Math.max(columns,Math.min(1800,Math.round(chartW*ctx.getTransform().a)));
      const rows=raster.height=Math.max(lines,Math.min(900,Math.round(chartH*ctx.getTransform().d)));
      const rc=raster.getContext("2d"),pixels=rc.createImageData(width,rows);
      const sample=(col,row)=>{
        const idx=volume?slice*nx*ny+col*nx+nx-1-row:row*nx+col;
        return excluded(cfg,idx)?null:vals[idx];
      };
      for(let y=0;y<rows;y++)for(let x=0;x<width;x++){
        const value=gridSample((x+.5)*columns/width-.5,(y+.5)*lines/rows-.5,columns,lines,sample);
        if(value==null)continue;
        const at=Math.round((1-(scale?scale.position(value):value/limit))*(doi||sensitivity||(cfg.mvi&&key==="mag")?256:128))*4;
        const dest=4*(y*width+x);
        for(let k=0;k<4;k++)pixels.data[dest+k]=colors[at+k];
      }
      rc.putImageData(pixels,0,0);ctx.drawImage(raster,left,topY,chartW,chartH);
    }else for(let col=0;col<columns;col++)for(let row=0;row<lines;row++){
      const idx=volume?slice*nx*ny+col*nx+nx-1-row:row*nx+col;
      if(excluded(cfg,idx))continue;
      const offset=Math.round((1-(scale?scale.position(vals[idx]):vals[idx]/limit))*(doi||sensitivity||(cfg.mvi&&key==="mag")?256:128))*4;
      ctx.fillStyle=boundMap?boundColors[1+boundCode(cfg,key,vals[idx])]:"rgb("+colors[offset]+","+colors[offset+1]+","+colors[offset+2]+")";
      ctx.fillRect(left+col*chartW/columns,topY+row*chartH/lines,chartW/columns+.5,chartH/lines+.5);
    }
    if(cfg.air&&!volume){
      ctx.save();ctx.beginPath();ctx.rect(left,topY,chartW,chartH);ctx.clip();
      ctx.beginPath();cfg.surface.forEach((z,j)=>ctx.lineTo(left+j*chartW/nx,topY+(top-z)*chartH/(nz*dz)));
      ctx.strokeStyle=ctx.dark?"#f0f1f2":"#172433";ctx.lineWidth=1.6;ctx.stroke();ctx.restore();
    }
    if(!profile&&outlineModel&&!volume){
      ctx.save();ctx.beginPath();ctx.rect(left,topY,chartW,chartH);ctx.clip();
      for(const body of p.bodies)if(body.active){
        ctx.beginPath();
        for(const [x,z] of body.points)ctx.lineTo(left+(x-x0)*chartW/(dx*nx),topY+(top-z)*chartH/(nz*dz));
        ctx.closePath();ctx.strokeStyle="#ffffffbc";ctx.lineWidth=3;ctx.stroke();
        ctx.strokeStyle="#1a2738";ctx.lineWidth=1.2;ctx.stroke();
      }
      ctx.restore();
    }
    if(!profile&&(doi||overlayDoi&&result.doi)&&!volume&&!boundMap&&!range)drawDoiBoundary(ctx,result,key,left,topY,chartW,chartH);
    if(boundMap){
      const [lo,hi]=cfg.bounds[key];
      [hi,null,lo].forEach((v,i)=>{
        const y=topY+(i+.5)*chartH/3;
        ctx.fillStyle=boundColors[2-i];ctx.fillRect(w-98,y-6,12,12);
        caption(ctx,v===null?"范围内":(i?"下限 ":"上限 ")+v,w-80,y,"#415366",11);
      });
    }else{
    ctx.drawImage(colorKey,w-95,topY,10,chartH);
    if(scale){
      const n=scale.decades;
      for(const i of (n>1&&chartH>66?[0,Math.floor(n/2),n]:[0,n]))
        caption(ctx,i===0?"1":(i===n?"≤ ":"")+"1e−"+i,w-78,topY+chartH*i/n);
    }else for(const v of (doi||sensitivity||(cfg.mvi&&key==="mag")?[0,.5,1]:[-1,0,1]))caption(ctx,v?(v*limit).toPrecision(3):'0',w-78,topY+chartH*(1-v)/(doi||sensitivity||(cfg.mvi&&key==="mag")?1:2));
    }
    for(const t of [0,.5,1]){
      caption(ctx,fmt(volume?y0+t*ny*dy:x0+t*nx*dx,1),left+t*chartW,topY+chartH+14,"#536679",11,"center");
      caption(ctx,fmt(volume?x0+(1-t)*nx*dx:top-t*nz*dz,1),left-8,topY+t*chartH,"#536679",11,"right");
    }
    caption(ctx,(volume?"东坐标 / m　纵轴为北坐标 / m":"测线距离 / m　纵轴为高程 / m")+(!profile&&!volume&&outlineModel?"　当前模型轮廓":"")+(!profile&&smoothImage&&!boundMap?"　双线性显示":""),w/2,topY+chartH+33,"#37536b",12,"center");
  }
}
// Plot the stored observation snapshot and native cells, independent of current layer toggles.
function fitModelPng(result){
  const {cfg,rows,predictions}=result;
  const w=1080,left=80,right=w-110,step=245,offset=cfg.channels.length*step;
  const h=80+cfg.channels.length*360,dpi=p.dpi||300;
  const ctx=surface(document.createElement("canvas"),w,h+offset,dpi/120);
  ctx.fillStyle="white";ctx.fillRect(0,0,w,h+offset);
  const X=x=>left+(x-cfg.x0)*(right-left)/(cfg.nx*cfg.dx);
  const en=document.documentElement.lang==="en";
  for(const [i,key] of cfg.channels.entries()){
    const points=stationRows(cfg,rows,key),pred=predictions[key];
    check(points.length&&points.length===pred.length,"预测值与测点数不一致");
    const series=points.map((r,j)=>[r.x,r[key],pred[j]]).sort((a,b)=>a[0]-b[0]);
    const [lo,hi]=limits(series.flatMap(r=>r.slice(1))),pad=(hi-lo||Math.abs(hi)||1)*.08;
    const top=i*step+46,bottom=top+157,Y=v=>bottom-(v-lo+pad)*(bottom-top)/(hi-lo+2*pad);
    caption(ctx,seriesNames[key]+" / "+units[key]+"     RMSE "+result.errors[key].toPrecision(4),left,top-23,"black",16,"left",true);
    ctx.strokeStyle="#ddd";ctx.lineWidth=1;
    for(let j=0;j<=4;j++){
      const v=lo-pad+(hi-lo+2*pad)*j/4,y=Y(v);
      ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();
      caption(ctx,+v.toPrecision(4),left-7,y,"black",12,"right");
      caption(ctx,fmt(cfg.x0+cfg.nx*cfg.dx*j/4,1),left+(right-left)*j/4,bottom+15,"black",12,"center");
    }
    caption(ctx,en?"Distance / m":"测线距离 / m",(left+right)/2,bottom+32,"black",12,"center");
    ctx.strokeStyle="#444";ctx.strokeRect(left,top,right-left,bottom-top);
    ctx.strokeStyle="#b43321";ctx.lineWidth=2;ctx.beginPath();
    for(const [x,,v] of series)ctx.lineTo(X(x),Y(v));
    ctx.moveTo(right-94,top-23);ctx.lineTo(right-64,top-23);ctx.stroke();
    const dot=(x,y)=>{ctx.beginPath();ctx.arc(x,y,3,0,2*Math.PI);ctx.fillStyle="white";ctx.fill();ctx.stroke();};
    ctx.strokeStyle="#171717";ctx.lineWidth=1.3;
    for(const [x,v] of series)dot(X(x),Y(v));
    dot(right-180,top-23);
    caption(ctx,en?"Observed":"输入",right-169,top-23,"black",14);
    caption(ctx,en?"Predicted":"预测",right-58,top-23,"black",14);
  }
  ctx.translate(0,offset);
  paintImaging(result,ctx,w,h,70,0,true,null,"",true);
  return pngWithResolution(ctx.canvas,dpi);
}
function imagePng(){
  check(p.imaging,"请先完成成像");
  const canvas=document.createElement("canvas"),w=comparing()?2100:1260,h=94+390*p.imaging.cfg.channels.length;
  const ctx=surface(canvas,w,h,(p.dpi||300)/120);
  ctx.fillStyle="white";ctx.fillRect(0,0,w,h);
  drawImaging(null,ctx,w,h,true);
  return exportText(comparing()?"物性左右对照":showDoi&&p.imaging.doi?"DOI参考模型依赖性":showBounds&&p.imaging.cfg.bounds?"触界分布":showCoverage&&p.imaging.coverage?"归一化灵敏度":"物性成像",pngWithResolution(canvas,p.dpi||300),"png");
}
function exportCells(){
  check(p.imaging,"请先完成网格成像");
  const {cfg,values}=p.imaging;
  const {nx,ny,nz,dx,dy,dz,top,x0,y0}=cfg;
  const rows=["\uFEFF"+(ny===1?"测线距离_m":"北坐标_m,东坐标_m")+",中心高程_m,"+cfg.channels.map(k=>k==="grav"?"密度差_kg_m3":cfg.mvi?"磁化幅值_A_m":cfg.kind==="M"?"磁化强度差_A_m":"磁化率差_SI").join(",")];
  if(cfg.pgi)rows[0]+=",PGI类别,PGI最大后验概率";
  if(cfg.mvi)rows[0]+=",北_A_m,东_A_m,向下_A_m,倾角_deg,偏角_deg";
  if(p.imaging.uncertainty)rows[0]+=","+cfg.channels.map(k=>k+"_mc_std").join(",");
  if(p.imaging.doi)rows[0]+=","+cfg.channels.map(k=>k+"_DOI").join(",");
  if(cfg.bounds)rows[0]+=","+cfg.channels.map(k=>k+"_bound_status").join(",");
  if(p.imaging.prior)rows[0]+=","+cfg.channels.map(k=>k+"_reference").join(",");
  if(p.imaging.coverage)rows[0]+=","+cfg.channels.map(k=>k+"_relative_sensitivity").join(",");
  for(let i=0;i<nx*ny*nz;i++){
    if(excluded(cfg,i))continue;
    const point=[x0+(i%nx+.5)*dx];
    if(ny>1)point.push(y0+(Math.floor(i/nx)%ny+.5)*dy);
    point.push(top-(Math.floor(i/(nx*ny))+.5)*dz,...cfg.channels.map(k=>values[k][i]));
    if(cfg.pgi)point.push(...pgiClass(cfg.pgi,values.grav[i],values.mag[i]));
    if(cfg.mvi){
      const [n,e,d]=p.imaging.components.map(c=>c[i]);
      point.push(n,e,d,values.mag[i]?Math.atan2(d,Math.hypot(n,e))*180/Math.PI:"",n||e?Math.atan2(e,n)*180/Math.PI:"");
    }
    if(p.imaging.uncertainty)point.push(...cfg.channels.map(k=>p.imaging.uncertainty[k][i]));
    if(p.imaging.doi)point.push(...cfg.channels.map(k=>p.imaging.doi[k][i]));
    if(cfg.bounds)point.push(...cfg.channels.map(k=>boundCode(cfg,k,values[k][i])));
    if(p.imaging.prior)point.push(...cfg.channels.map(k=>p.imaging.prior[k][i]));
    if(p.imaging.coverage)point.push(...cfg.channels.map(k=>p.imaging.coverage[k][i]));
    rows.push(point.join(","));
  }
  return exportText("网格成像",rows.join("\r\n"));
}
