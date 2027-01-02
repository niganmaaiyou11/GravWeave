"use strict";
let logarithmic=true;
function terrainMask(cfg,terrain,at){
  const {x0,dx,nx,nz,dz,top}=cfg;
  const surface=Array.from({length:nx+1},(_,i)=>at(x0+i*dx));
  const low=surface.slice(1).map((z,i)=>Math.min(z,surface[i]));
  for(const [x,z] of terrain){
    const col=Math.floor((x-x0)/dx);
    if(col>=0&&col<nx)low[col]=Math.min(low[col],z);
  }
  // Keep a metre of clearance above every active cell to avoid singular surfaces.
  const air=low.map(z=>Math.min(nz,Math.max(0,Math.ceil((top-z+1)/dz))));
  return {air,surface};
}
function makeDem(rows,name){
  if(rows.length<4||rows.length>1e6||!rows.every(r=>r.length===3&&r.every(Number.isFinite)))throw Error("DEM 需 4–100 万个有效的东、北、高程三列节点");
  const axis=k=>[...new Set(rows.map(r=>r[k]))].sort((a,b)=>a-b);
  const east=axis(0),north=axis(1),nx=north.length,ny=east.length;
  if(nx<2||ny<2||nx*ny!==rows.length)throw Error("DEM 必须为完整矩形网格");
  const x0=north[0],y0=east[0],dx=(north.at(-1)-x0)/(nx-1),dy=(east.at(-1)-y0)/(ny-1);
  const values=new Array(rows.length).fill(null);
  for(const [e,n,z] of rows){
    const x=(n-x0)/dx,y=(e-y0)/dy,i=Math.round(x),j=Math.round(y),id=j*nx+i;
    if(Math.abs(x-i)>1e-6||Math.abs(y-j)>1e-6||values[id]!==null)throw Error("DEM 间距不均或坐标重复");
    values[id]=z;
  }
  return {x0,y0,dx,dy,nx,ny,values,name};
}
function volumeMask(cfg,dem,stations){
  const {nx,ny,nz,dx,dy,dz,top,x0,y0}=cfg;
  const x=(n)=>(n-dem.x0)/dem.dx,y=(e)=>(e-dem.y0)/dem.dy;
  if(x(x0)<-1e-7||y(y0)<-1e-7||x(x0+nx*dx)>dem.nx-1+1e-7||y(y0+ny*dy)>dem.ny-1+1e-7)
    throw Error("DEM 必须完整覆盖反演网格，不能向外推算");
  const at=(i,j)=>dem.values[j*dem.nx+i];
  const height=(u,v)=>gridSample(Math.min(dem.nx-1,Math.max(0,u)),Math.min(dem.ny-1,Math.max(0,v)),dem.nx,dem.ny,at);
  if(stations.some(s=>s.z<height(x(s.x),y(s.y))-1e-6))throw Error("存在低于 DEM 的观测点，请检查高程基准与坐标顺序");
  // A bilinear patch has its extrema on the corners of its clipped rectangle.
  const knots=(a,b)=>{
    const list=[a];for(let i=Math.floor(a)+1;i<b;i++)list.push(i);list.push(b);return list;
  };
  const xs=Array.from({length:nx},(_,i)=>knots(x(x0+i*dx),x(x0+(i+1)*dx)));
  const ys=Array.from({length:ny},(_,i)=>knots(y(y0+i*dy),y(y0+(i+1)*dy)));
  const air=[];
  for(const east of ys)for(const north of xs){
    let low=Infinity;
    for(const u of north)for(const v of east)low=Math.min(low,height(u,v));
    air.push(Math.max(0,Math.min(nz,Math.ceil((top-low+1)/dz-1e-10))));
  }
  return {air,demName:dem.name};
}
function excluded(cfg,i){
  const stride=cfg.nx*(cfg.ny||1);
  return !!cfg.air&&Math.floor(i/stride)<cfg.air[i%stride];
}
function observationSigma(cfg,key,value){
  return cfg.noise[key]+cfg.noise.pct/100*Math.abs(value);
}
// Coordinates use cell centres at integer indices. Missing air cells never contribute.
function gridSample(x,y,width,height,at){
  const nearest=at(Math.round(x),Math.round(y));
  if(nearest==null)return null;
  const i=Math.floor(x),j=Math.floor(y);
  let sum=0,weight=0;
  for(let row=j;row<=j+1;row++)for(let col=i;col<=i+1;col++){
    if(row<0||col<0||row>=height||col>=width)continue;
    const value=at(col,row);
    if(value==null)continue;
    const w=(1-Math.abs(x-col))*(1-Math.abs(y-row));
    sum+=w*value;weight+=w;
  }
  return weight?sum/weight:nearest;
}
function sensitivityScale(values){
  let min=1;
  for(const v of values)if(v>0&&v<min)min=v;
  const decades=Math.max(1,Math.min(8,Math.ceil(-Math.log10(min))));
  return {decades,position:v=>v<=0?0:Math.max(0,Math.min(1,1+Math.log10(v)/decades))};
}
let showCoverage=false,showBounds=false,showDoi=false;
const solverLabel=cfg=>cfg.mvi?(cfg.componentBounds?"MVI　L-BFGS-B　":"MVI　PCG　")+(cfg.backend==="cuda"?"CUDA":cfg.backend==="cpu"?"CPU 无矩阵":"CPU 稠密"):(cfg.backend==="cuda"?"CUDA　":cfg.backend==="cpu"?"CPU 无矩阵　":"")+(cfg.solver==="bounded"?"L-BFGS-B":"PCG");
function boundCode(cfg,key,value){
  const [low,high]=cfg.bounds[key],eps=(high-low)*1e-8;
  return value<=low+eps?-1:value>=high-eps?1:0;
}
function stationRows(cfg,rows,key){
  if(!cfg.splitAt)return rows;
  return key==="grav"?rows.slice(0,cfg.splitAt):rows.slice(cfg.splitAt);
}
function readPcg(cfg,rows,blocks){
  const size=cfg.nx*cfg.ny*cfg.nz,n=rows.length;
  const values={},predictions={},coverage={},errors={},diagnostics={},doi={};
  let length=1;
  for(const k of cfg.channels){
    const b=blocks[k];
    check(b.every(Number.isFinite)&&b[0]>=1&&b[0]<=cfg.iterations+1,"反演结果无效，请检查输入");
    const first=4+2*size+n;
    const records=(offset,num)=>Array.from({length:num},(_,i)=>Array.from(b.subarray(offset+4*i,offset+4*i+4)));
    const trace=records(first,b[0]);
    const samples=cfg.choose!=="manual"?records(first+4*(cfg.iterations+1),7):[];
    diagnostics[k]={alpha:b[1],converged:b[2]===1,targetReached:b[2]===3,stalled:b[2]===2,selected:b[3],trace,samples};
    if(cfg.doi){
      const index=first+4*(cfg.iterations+1)+28;
      diagnostics[k].shifted={iterations:b[index],relative:b[index+1],rmse:b[index+2]};
      doi[k]=Array.from(b.subarray(index+3));
    }
    values[k]=Array.from(b.subarray(4,4+size));
    coverage[k]=Array.from(b.subarray(4+size,4+2*size));
    const stations=stationRows(cfg,rows,k);
    predictions[k]=Array.from(b.subarray(4+2*size,4+2*size+stations.length));
    errors[k]=Math.sqrt(stations.reduce((sum,r,i)=>sum+(r[k]-predictions[k][i])**2,0)/stations.length);
    length=Math.max(length,trace.length);
  }
  const history=Array.from({length},(_,i)=>cfg.channels.reduce((sum,k)=>{
    const t=diagnostics[k].trace;
    return sum+t[Math.min(i,t.length-1)][0];
  },0));
  const result={cfg,values,predictions,errors,history,rows,diagnostics,coverage};
  if(cfg.doi&&cfg.channels.every(k=>diagnostics[k].converged&&diagnostics[k].shifted.relative<=cfg.tolerance))result.doi=doi;
  return result;
}
// Score only fully converged candidates. Both standardized fields have equal weight.
function jointScore(result,alpha){
  const scores=["grav","mag"].map(k=>{
    let sum=0;
    const stations=stationRows(result.cfg,result.rows,k);
    stations.forEach((r,i)=>{
      const v=(r[k]-result.predictions[k][i])/observationSigma(result.cfg,k,r[k]);
      sum+=v*v;
    });
    return sum/stations.length;
  });
  const ok=result.cfg.channels.every(k=>result.diagnostics[k].converged);
  const chi=(scores[0]+scores[1])/2;
  if(!Number.isFinite(chi))throw Error("联合标准化残差无效");
  return {alpha,grav:scores[0],mag:scores[1],chi,ok};
}
function jointCandidate(result,alpha){
  const item=jointScore(result,alpha);
  item.fields=inversionFields(result).map(({key,iterations,status,rmse,boundFraction})=>
    ({key,iterations,status,rmse,boundFraction}));
  return item;
}
function jointGap(item,balanced=false){
  if(balanced===true)return Math.hypot(item.grav-1,item.mag-1)/Math.SQRT2;
  return Math.abs(item.chi-1)+0.5*Math.abs(item.grav-item.mag);
}
function refineAlphas(candidates,balanced=false){
  const sorted=candidates.slice().sort((a,b)=>a.alpha-b.alpha);
  let best=null;
  for(const row of candidates){
    if(row.ok&&Number.isFinite(jointGap(row,balanced))&&(!best||jointGap(row,balanced)<jointGap(best,balanced)))best=row;
  }
  if(!best)return [];
  const i=sorted.indexOf(best);
  return [sorted[i-1],sorted[i+1]].filter(Boolean).map(r=>Math.sqrt(best.alpha)*Math.sqrt(r.alpha))
    .filter(a=>Number.isFinite(a)&&a>0&&!sorted.some(r=>r.alpha===a));
}
function jointSummary(result){
  const {jointScan:scan,cfg}=result;
  const rows=scan.candidates.slice().sort((a,b)=>a.alpha-b.alpha);
  const eligible=rows.filter(t=>t.ok&&Number.isFinite(t.chi)&&t.alpha>0);
  const selected=rows.find(t=>t.alpha===cfg.smooth);
  const risks=[];
  if(scan.fallback)risks.push(scan.retry?"首轮无收敛候选，已按手动中心值重试":"无双场收敛候选，已回退至手动中心值");
  if(eligible.length===1)risks.push("仅一个收敛解，无法比较最优性");
  if(!scan.fallback&&eligible.length>1&&(selected===eligible[0]||selected===eligible.at(-1)))
    risks.push("所选 α 位于收敛候选边界，建议移动扫描中心复核");
  if(!(scan.retry??selected)?.ok)risks.push("未取得所选参数的双场收敛记录");
  if(selected?.chi!=null)for(const [key,label] of [["grav","重力"],["mag","磁力"]]){
    const q=selected[key];
    if(q<.5||q>2)risks.push(label+" q = "+q.toPrecision(3)+(q<.5?" 偏低，请核查底噪偏大或过拟合":" 偏高，请核查底噪偏小或欠拟合"));
  }
  if(selected?.fields?.some(f=>f.boundFraction>=.1))risks.push("至少一个通道触界比例达到 10%，请复核物性边界");
  if(cfg.fallbackFrom==="cuda")risks.push("CUDA 不可用，全部候选已改用 CPU 重算");
  if(result.stale)risks.unshift("输入已改变，以下为历史结果");
  return {rows,eligible,selected,risks};
}
function jointCsv(result){
  const {cfg,jointScan:scan}=result;
  const {rows}=jointSummary(result);
  const lines=["alpha,gravity_chi2,magnetic_chi2,mean_chi2,converged,manual,applied,score,fallback,manual_alpha,applied_alpha,iteration_limit,gravity_rmse_mGal,gravity_stop,gravity_steps,gravity_bound_fraction,magnetic_rmse_nT,magnetic_stop,magnetic_steps,magnetic_bound_fraction,gravity_floor_mGal,magnetic_floor_nT,noise_percent,wx,wy,wz,coupling,refinement_requested,refined_candidate,coarse_winner_alpha,manual_retry,balanced_rms"];
  for(const row of scan.retry?[...rows,scan.retry]:rows){
    const details=["grav","mag"].flatMap(key=>{
      const f=row.fields?.find(v=>v.key===key);
      return [f?.rmse,f?.status??(row.error?"error":row.ok?"converged":"unknown"),f?.iterations,f?.boundFraction];
    });
    lines.push([row.alpha,row.grav,row.mag,row.chi,+row.ok,+(row.alpha===scan.manual),+(scan.retry?row===scan.retry:row.alpha===cfg.smooth),
      row.ok&&row!==scan.retry?jointGap(row,scan.balanced):null,+!!scan.fallback,scan.manual,cfg.smooth,cfg.iterations,...details,
      cfg.noise?.grav,cfg.noise?.mag,cfg.noise?.pct,cfg.wx,cfg.ny>1?cfg.wy:null,cfg.wz,cfg.coupling,+!!scan.refined,+!!row.refined,scan.coarseAlpha,+(row===scan.retry),+!!scan.balanced].map(v=>Number.isFinite(v)||["converged","target","stalled","limit","error","unknown"].includes(v)?v:"").join(","));
  }
  return lines.join("\r\n");
}
// Retain bounded summaries only. Full models and observations stay in their own result objects.
function saveInversion(line,run){
  const record={version:2,id:crypto.randomUUID(),at:new Date().toISOString(),lineId:line.id,...run};
  const old=Array.isArray(line.inversionLog)?line.inversionLog:[];
  line.inversionLog=[record,...old.filter(r=>r?.id!==record.id)].slice(0,30);
  return record;
}
function finishProfileFit(job,status){
  if(!job||job.source!==p||job.recordId)return;
  job.done=true;
  const record=saveInversion(p,{solver:job.solver,settings:job.settings,adopted:false,
    fields:[{key:job.k,status,iterations:job.history.length-1,rmse:job.history.at(-1),
      initialRmse:job.history[0],shift:job.shift}]});
  job.recordId=record.id;
  updateDirty();
}
function tensorHistory(rms,status,iterations,alpha){
  return rms.map((rmse,i)=>({key:i?tensorLabels[i].split("_")[0]:"grav",
    unit:i?"E":"mGal",rmse,status,iterations,alpha}));
}
function imageHistory(result){
  const {cfg,dl,tensor,history,errors}=result;
  const iterations=history.length-1;
  const settings={grid:[cfg.nx,cfg.ny,cfg.nz],tolerance:cfg.tolerance,sigma:cfg.sigma,
    maxIterations:cfg.iterations,smooth:cfg.smooth,coupling:cfg.coupling,relative:tensor?.relative};
  if(tensor)return {solver:"ftg",settings,fields:tensorHistory(tensor.rms,tensor.converged?"converged":"limit",iterations,cfg.alpha)};
  const fields=cfg.channels.map(key=>({key,rmse:errors[key],iterations:dl?dl.loadedEpoch:iterations,
    status:dl?(dl.stoppedEarly?"early":"imported"):iterations<cfg.iterations?"stalled":"limit"}));
  return {solver:dl?"dl":"gradient",settings,fields,training:dl&&{seed:dl.trainingSeed,last:dl.lastEpoch,
    best:dl.bestEpoch,loaded:dl.loadedEpoch,device:dl.device,weightsSha256:dl.weightsSha256}};
}
function saveInterfaceRun(line,record){
  line.jointRuns=[record,...(line.jointRuns||[])].slice(0,5);
  const selected=record.independent?1:2;
  const fields=Object.keys(record.observations).map(key=>({
    key,iterations:16,status:"fixed",rmse:record.result[selected].channels[key].rms,
    alternatives:record.result.map(r=>({smooth:r.smooth,weight:r.weight,fixed:r.fixed,rmse:r.channels[key].rms}))
  }));
  saveInversion(line,{solver:record.independent?"interface":"seismic",at:record.created,
    fingerprint:record.fingerprint,settings:{smooth:record.cfg.smooth,weight:record.cfg.weight},fields});
  updateDirty();
}
const runMethods={pcg:"PCG",bounded:"L-BFGS-B",gradient:"梯度法",ftg:"梯度体元",tensorFit:"梯度物性拟合",
  dl:"深度学习",interface:"异高界面",seismic:"地震约束界面",property:"物性拟合",geometry:"几何拟合",parker:"Parker–Oldenburg"};
const runStates={converged:"收敛",target:"达到阈值",stalled:"步长停滞",limit:"达到上限",fixed:"固定轮数完成",
  stopped:"手动停止",early:"训练早停",imported:"推回结果",solved:"直接求解"};
function inversionHistory(){
  const runs=(Array.isArray(p.inversionLog)?p.inversionLog:[]).filter(r=>Array.isArray(r?.fields)).slice(0,30);
  dialog("反演运行历史　"+p.lineName,
    '<div id="runAudit"><div class="auditBar"><label>求解方法 <select id="auditMethod"></select></label><label>终止状态 <select id="auditState"></select></label><span role="status"></span></div><div class="auditScroll"><table></table></div><details><summary>参数与候选值</summary><dl></dl><pre></pre></details></div>',null,null,true);
  $("dialog").style.width="min(1120px,94vw)";
  const root=$("runAudit"),table=root.querySelector("table"),details=root.querySelector("details");
  const method=$("auditMethod"),state=$("auditState");
  const label=(map,key)=>Object.hasOwn(map,key)?map[key]:"未知";
  const entries=runs.flatMap((run,i)=>run.fields.filter(f=>f&&typeof f==="object").map(f=>({run,i,f})));
  const methodName=r=>(r.mvi?"MVI · ":"")+label(runMethods,r.solver);
  function filterOptions(select,values){
    select.add(new Option("全部",""));
    for(const value of new Set(values))select.add(new Option(value,value));
    select.onchange=render;
  }
  filterOptions(method,entries.map(e=>methodName(e.run)));
  filterOptions(state,entries.map(e=>label(runStates,e.f.status)));
  const heads=["时间","方法","通道","终止状态","步数","RMSE","单位","输入 α","最终 α","触界比例"];
  const safe=v=>Number.isFinite(v)?v:null;
  function values({run,f}){
    const date=new Date(typeof run.at==="string"?run.at:NaN);
    return [Number.isFinite(date.getTime())?date.toISOString():null,methodName(run),
      f.key==="grav"?"重力":f.key==="mag"?"磁力":typeof f.key==="string"&&/^G[NED]{2}$/.test(f.key)?f.key:"未知",
      label(runStates,f.status),safe(f.iterations),safe(f.rmse),Object.hasOwn(units,f.key)?units[f.key]:f.unit==="E"?"E":null,
      safe(run.requested),safe(f.alpha),safe(f.boundFraction)];
  }
  let filtered=[];
  function render(){
    filtered=entries.filter(({run,f})=>(!method.value||methodName(run)===method.value)&&(!state.value||label(runStates,f.status)===state.value));
    root.querySelector("span").textContent=runs.length?new Set(filtered.map(e=>e.i)).size+" / "+runs.length+" 次运行":"当前测线暂无反演记录";
    table.replaceChildren();details.hidden=!filtered.length;details.open=false;
    details.querySelector("pre").textContent="";details.querySelector("dl").replaceChildren();
    const header=table.createTHead().insertRow();
    for(const title of [...heads,"详情"]){const th=document.createElement("th");th.textContent=title;header.append(th)}
    const body=table.createTBody();
    for(const e of filtered){
      const row=body.insertRow(),cells=values(e);
      if(cells[0])cells[0]=new Date(cells[0]).toLocaleString();
      if(cells[9]!=null)cells[9]=(100*cells[9]).toFixed(1)+"%";
      for(const v of cells)row.insertCell().textContent=typeof v==="number"?Number(v.toPrecision(6)):v??"—";
      row.insertCell().append(mkButton("查看",()=>{
        const r=e.run,f=e.f,t=r.training,a=r.settings,dl=details.querySelector("dl");
        dl.replaceChildren();
        const pairs=[["求解方法",methodName(r)],["通道",cells[2]],["计算后端",r.backend??t?.device],
          ["结果采纳",r.adopted==null?null:r.adopted?"已采纳":"未采纳"],["选参方式",({pair:"分场正则化",manual:"手动",auto:"L 曲线",joint:"联合偏差扫描",jointBalanced:"双场均衡扫描",couplingScan:"交叉梯度对照",gcv:"GCV",morozov:"偏差准则"})[r.selection]??r.selection],
          ["参考模型",r.reference],["网格",Array.isArray(a?.grid)?a.grid.join(" × "):null],
          ["最大迭代步",a?.maxIterations],["交叉梯度权重",a?.coupling],["初始 RMSE",f.initialRmse],["相对残差",f.relative??a?.relative],["加权残差",f.weightedResidual],
          ["最终位移 / m",f.shift],["末次变化 / m",a?.update],["停止阈值",a?.tol??a?.tolerance],
          ["训练种子",t?.seed],["最佳验证步",t?.best],["采用权重步",t?.loaded],["最后更新步",t?.last]];
        for(const [name,v] of pairs)if(v!=null){
          const dt=document.createElement("dt"),dd=document.createElement("dd");
          dt.textContent=name;dd.textContent=String(v);dl.append(dt,dd);
        }
        const extra=f.alternatives??r.scan?.candidates??f.candidates;
        details.querySelector("pre").textContent=Array.isArray(extra)?extra.map((v,i)=>{
          if(Array.isArray(v))return "候选 "+(i+1)+"　α "+v[0]+"　"+v.slice(1).join("　");
          if(Array.isArray(v?.fields)){
            const channel=v.fields.find(item=>item?.key===f.key);
            if(channel){
              const num=x=>Number.isFinite(x)?String(+x.toPrecision(5)):"—";
              const coupling=r.selection==="couplingScan";
              const applied=coupling?v.weight===a?.coupling:v.alpha===f.alpha;
              return (applied?"采用　":"候选　")+(coupling?"耦合 "+num(v.weight):"α "+num(v.alpha))+
                "　"+label(runStates,channel.status)+"　RMSE "+num(channel.rmse)+" "+cells[6]+
                "　q "+num(v[f.key])+(coupling?"　模型变化 "+num(channel.modelChange):"");
            }
          }
          if(v?.rmse!=null)return "方案 "+(i+1)+"　"+(v.fixed?"固定":v.smooth!=null?"平滑 "+v.smooth:"权重 "+v.weight)+"　RMSE "+v.rmse+" "+cells[6];
          return "候选 "+(i+1)+"　α "+v?.alpha+"　χ²/N "+(v?.chi??"无效");
        }).join("\n"):"";
        details.open=true;details.scrollIntoView({block:"nearest"});
      }));
    }
    csv.disabled=json.disabled=!filtered.length;
  }
  const csv=mkButton("导出筛选 CSV",()=>{
    const rows=[heads,...filtered.map(values)];
    exportText("inversion-history","\uFEFF"+rows.map(r=>r.join(",")).join("\r\n")).catch(reportFailure);
  });
  const json=mkButton("导出筛选 JSON",()=>{
    const result=runs.flatMap((r,i)=>{
      const fields=filtered.filter(e=>e.i===i).map(e=>e.f);
      return fields.length?[{...r,fields}]:[];
    });
    exportText("inversion-history",JSON.stringify(result,null,2),"json").catch(reportFailure);
  });
  $("actions").prepend(csv,json);
  const note=document.createElement("p");
  note.textContent="最近 30 次，每个通道单列。界面取指定参数组，深度学习步数为采用权重步。缺失项显示 —。CSV 时间为 UTC。";
  root.append(note);render();
}
function inversionFields(result){
  const {cfg,diagnostics}=result;
  return cfg.channels.map(key=>{
    const d=diagnostics[key],last=d.trace.at(-1);
    let total=0,bound=0;
    const limits=cfg.bounds?.[key]??(key==="grav"?cfg.densityBounds:cfg.componentBounds);
    if(limits){
      const [low,high]=limits,eps=(high-low)*1e-8;
      const arrays=cfg.mvi&&key==="mag"?result.components:[result.values[key]];
      for(const values of arrays||[])values.forEach((v,i)=>{
        if(excluded(cfg,i))return;
        total++;
        if(v<=low+eps||v>=high-eps)bound++;
      });
    }
    return {key,alpha:d.alpha,selected:d.selected,candidates:d.samples,iterations:d.trace.length-1,
      status:d.converged?"converged":d.targetReached?"target":d.stalled?"stalled":"limit",
      rmse:result.errors[key],weightedResidual:last[1],relative:last[3],boundFraction:total?bound/total:null};
  });
}
function recordInversion(result,requested){
  const {cfg}=result,fields=inversionFields(result);
  return {at:new Date().toISOString(),solver:cfg.componentBounds?"bounded":cfg.solver,mvi:!!cfg.mvi,backend:cfg.backend,
    selection:result.pairReview?"pair":result.couplingReview?"couplingScan":result.jointScan?.balanced?"jointBalanced":result.jointScan?"joint":cfg.choose,
    settings:{grid:[cfg.nx,cfg.ny,cfg.nz],tolerance:cfg.tolerance,maxIterations:cfg.iterations,
      depthWeight:cfg.depthWeight,coupling:cfg.coupling,bounds:cfg.bounds,componentBounds:cfg.componentBounds,
      densityBounds:cfg.densityBounds,refG:cfg.refG,refM:cfg.refM},
    requested,stationAudit:cfg.stationAudit,reference:cfg.reference,noise:cfg.noise,weights:[cfg.wx,cfg.wy,cfg.wz],fields,scan:result.jointScan??result.couplingReview};
}
// Separate regularization for co-located scalar profiles. Refit from the same
// prior for each trial. No held-out field values enter a fold's fit or selection.
function profileNoise(rows,key){
  const median=v=>{const a=v.slice().sort((x,y)=>x-y),i=a.length>>1;return a.length%2?a[i]:(a[i-1]+a[i])/2;};
  const diff=[];
  for(let i=1;i+1<rows.length;i++){
    const a=rows[i-1],b=rows[i],c=rows[i+1],t=(b.x-a.x)/(c.x-a.x);
    if(!(t>0&&t<1))throw Error("测点里程须严格递增");
    diff.push((b[key]-(1-t)*a[key]-t*c[key])/Math.hypot(1,1-t,t));
  }
  const mid=median(diff);
  return median(diff.map(v=>Math.abs(v-mid)))/.6744897501960817;
}
function profileBlocks(rows){
  const start=rows[0].x,span=rows.at(-1).x-start;
  const groups=[[],[],[]];
  for(const r of rows)groups[Math.min(2,Math.floor(3*(r.x-start)/span))].push(r);
  if(groups.some(g=>g.length<3))throw Error("沿线三等分后每段至少需要 3 个测点");
  return groups;
}
function pairTrials(g,m,scan){
  const scales=scan?[1,.1,10]:[1];
  return scales.flatMap(a=>scales.map(b=>[g*a,m*b]));
}
async function jointProfile(cfg,rows,kernel,progress,guard){
  const keys=["grav","mag"],opt=cfg.pair,noise=cfg.noise;
  const report={noise:{},trials:[],folds:[],checks:[],holdout:[]};
  for(const k of keys)report.noise[k]=profileNoise(rows,k);
  const geom=(c,points)=>{
    const a=kernel.slice(0,52);
    if(c.nx!==cfg.nx||c.nz!==cfg.nz){
      const unit=edgesFor({points:[[0,-c.dz],[c.dx,-c.dz],[c.dx,0],[0,0]],rho:1,M:1,chi:1},p.field,c.kind);
      a.splice(12,40,...unit.edges.flatMap(e=>Object.values(e)));
    }
    a[0]=c.nx;a[2]=c.nz;a[6]=c.dx;a[8]=c.dz;
    for(const r of points)a.push(r.x,r.y,r.z);
    return a;
  };
  let done=0;
  const total=(opt.scan?13:1)*(opt.review?4:1)+(opt.review?6:0);
  async function solve(c,points,ag,am,label){
    guard();progress(done++,total,label);
    const n=points.length,m=c.nx*c.nz;
    const data=[n,3,c.iterations,ag,c.depthWeight,c.wx,c.wy,c.wz,c.tolerance,0,c.kind==="M"?.1:.005,c.refG,c.refM,4096+4+(c.air?2:0),...geom(c,points)];
    for(const key of keys)for(const r of points)data.push(r[key]);
    if(c.air)data.push(...c.air);
    data.push(0);
    for(const key of keys)for(const r of points)data.push(observationSigma(c,key,r[key]));
    data.push(...c.bounds.grav,...c.bounds.mag,c.coupling,0,am);
    const b=await send("pcg",{data,count:4+2*m+n+4*(c.iterations+1)+28});
    try{
      guard();
      const result=readPcg({...c,smooth:ag,magAlpha:am,choose:"manual"},points,b);
      const q=jointScore(result,ag);
      return {result,row:{ag,am,ok:q.ok,qg:q.grav,qm:q.mag,score:jointGap(q,true),steps:result.history.length-1,...result.errors}};
    }finally{b.release();}
  }
  const search=async(points,where)=>{
    let best;
    const queue=pairTrials(cfg.smooth,opt.center,opt.scan);
    for(const [i,[ag,am]] of queue.entries()){
      const trial=await solve(cfg,points,ag,am,where);
      report.trials.push({where,...trial.row,selected:false});
      if(trial.row.ok&&(!best||trial.row.score<best.row.score))best=trial;
      if(i===8&&best){
        const {ag:g,am:m}=best.row;
        for(const f of [1/Math.sqrt(10),Math.sqrt(10)]){
          if(g*f>=cfg.smooth/10&&g*f<=cfg.smooth*10)queue.push([g*f,m]);
          if(m*f>=opt.center/10&&m*f<=opt.center*10)queue.push([g,m*f]);
        }
      }
    }

    return best;
  };
  const full=await search(rows,"full");
  check(full,"全线没有双场收敛的参数组合，未覆盖旧结果。请提高迭代上限或调整扫描中心。");
  const {result,row:{ag,am}}=full;
  report.trials.find(r=>r.where==="full"&&r.ag===ag&&r.am===am).selected=true;
  if(opt.review){
    const groups=profileBlocks(rows),m=cfg.nx*cfg.nz;
    const matrix=await send("sensitivity",{data:geom(cfg,rows),count:m*rows.length});
    const kernels={};
    try{for(const k of keys)kernels[k]=matrix[k].slice();}finally{matrix.release();}
    function predict(r,k,i){
      let v=0;
      for(let j=0;j<m;j++)v+=kernels[k][i*m+j]*r.values[k][j];
      return v;
    }
    for(const k of keys)for(let i=0;i<rows.length;i++)
      check(Math.abs(predict(result,k,i)-result.predictions[k][i])<1e-6*(1+Math.abs(result.predictions[k][i])),"正演矩阵核对失败，请检查站位与单位");
    const models=[];
    for(const [index,held] of groups.entries()){
      const set=new Set(held),where="fold"+(index+1);
      const fit=await search(rows.filter(r=>!set.has(r)),where);
      const fold={where,n:held.length,start:held[0].x,end:held.at(-1).x,ok:!!fit};
      report.folds.push(fold);
      if(!fit)continue;
      models.push(fit.result.values);
      fold.ag=fit.row.ag;fold.am=fit.row.am;
      report.trials.find(r=>r.where===where&&r.ag===fold.ag&&r.am===fold.am).selected=true;
      const sums={grav:0,mag:0};
      rows.forEach((r,i)=>{
        if(!set.has(r))return;
        const rec={where,x:r.x,z:r.z};
        for(const k of keys){
          const y=predict(fit.result,k,i);
          rec[k]=r[k];rec[k+"Pred"]=y;sums[k]+=(r[k]-y)**2;
        }
        report.holdout.push(rec);
      });
      for(const k of keys)fold[k]=Math.sqrt(sums[k]/held.length);
    }
    if(models.length===3){
      report.spread={};
      for(const k of keys)report.spread[k]=result.values[k].map((_,i)=>{
        const mean=models.reduce((a,v)=>a+v[k][i],0)/models.length;
        return Math.sqrt(models.reduce((a,v)=>a+(v[k][i]-mean)**2,0)/(models.length-1));
      });
    }
    // One reference shift per field isolates the response under fixed coupling.
    const doi={};
    for(const k of keys){
      const ref=k==="grav"?"refG":"refM",shift=opt[k];
      const trial=await solve({...cfg,[ref]:cfg[ref]+shift},rows,ag,am,"reference-"+k);
      report.checks.push({where:"reference-"+k,...trial.row});
      const d=trial.result.diagnostics[k];
      result.diagnostics[k].shifted={iterations:d.trace.length-1,relative:d.trace.at(-1)[3],rmse:d.trace.at(-1)[1]};
      if(trial.row.ok)doi[k]=trial.result.values[k].map((v,i)=>Math.abs(v-result.values[k][i])/shift);
    }
    if(doi.grav&&doi.mag){
      result.doi=doi;
      result.cfg.doi={grav:opt.grav,mag:opt.mag,threshold:.2};
    }
    for(const scale of [.5,2]){
      const c={...cfg,noise:{...noise,grav:noise.grav*scale,mag:noise.mag*scale}};
      const where="floor-x"+scale;
      const trial=await solve(c,rows,ag,am,where);
      report.checks.push({where,...trial.row});
    }
    for(const scale of [.75,1.25]){
      const nx=Math.round(cfg.nx*scale),nz=Math.round(cfg.nz*scale);
      const c={...cfg,nx,nz,dx:cfg.dx*cfg.nx/nx,dz:cfg.dz*cfg.nz/nz};
      if(c.air){
        Object.assign(c,terrainMask(c,p.terrain,terrainAt));
        check(c.air.some(a=>a<nz),"对照网格全为空气，请增加反演厚度");
      }
      const where="grid-"+nx+"x"+nz;
      const trial=await solve(c,rows,ag,am,where);
      const summary={where,...trial.row};
      if(trial.row.ok){
        for(const k of keys){
          let diff=0,count=0;
          result.values[k].forEach((v,i)=>{
            const j=Math.floor((i%cfg.nx+.5)*nx/cfg.nx)+nx*Math.floor((Math.floor(i/cfg.nx)+.5)*nz/cfg.nz);
            if(!excluded(cfg,i)&&!excluded(c,j)){count++;diff+=(v-trial.result.values[k][j])**2;}
          });
          if(count)summary[k+"Change"]=Math.sqrt(diff/count);
        }
      }
      report.checks.push(summary);
    }
  }
  result.pairReview=report;
  return result;
}
async function startPcg(cfg,rows,kernel,external=null,ctx=null){
  const requestedAlpha=cfg.smooth;
  const source=p,marker={terminate(){}},original=cfg;
  imageProcess=marker;switchView("imaging");
  const status=$("imageStatus");
  status.textContent=solverLabel(cfg)+(cfg.choose==="gcv"?"　正在计算 GCV…":cfg.choose==="auto"?"　正在扫描 L 曲线…":"　正在求解…");
  try{
    const {channels,iterations,nx,ny,nz}=cfg;
    const mask=Number(channels.includes("grav"))+2*Number(channels.includes("mag"));
    const size=nx*ny*nz,previous=cfg.reference==="previous"||cfg.reference==="external";
    const prior=external??source.imaging?.values;
    const data=[rows.length,mask,iterations,cfg.smooth,cfg.depthWeight,cfg.wx,cfg.wy,cfg.wz,
      cfg.tolerance,cfg.choose==="morozov"?3:cfg.choose==="gcv"?2:Number(cfg.choose==="auto"),cfg.kind==="M" ? .1 : .005,cfg.refG,cfg.refM,Number(previous)+(cfg.doi&&cfg.solver==="bounded"?1024:0)+(cfg.jointVector?512:cfg.componentBounds?256:0)+(cfg.probes===64?128:cfg.probes===32?64:0)+(cfg.pgi?32:0)+(cfg.air?2:0)+(cfg.noise?4:0)+(cfg.backend==="cuda"?16:cfg.backend==="cpu"?8:0),...kernel];
    const corrected=rows.map(r=>({...r}));
    for(const [i,k] of ["grav","mag"].entries())for(const r of corrected){
      const present=channels.includes(k)&&(!cfg.splitAt||Object.hasOwn(r,k));
      if(present)r[k]-=source.offset?.[i]||0;
      data.push(present?r[k]:0);
    }
    if(previous)for(const k of ["grav","mag"])for(let i=0;i<size;i++)
      data.push(channels.includes(k)?prior[k][i]:0);
    if(cfg.air)data.push(...cfg.air);
    if(cfg.noise){
      data.push(cfg.noise.target);
      for(const key of ["grav","mag"])for(const r of corrected)
        data.push(channels.includes(key)&&Object.hasOwn(r,key)?observationSigma(cfg,key,r[key]):1);
    }
    if(cfg.solver==="bounded")data.push(...cfg.bounds.grav,...cfg.bounds.mag);
    const couplingIndex=data.length;
    if(cfg.solver==="bounded"&&(cfg.focus||cfg.coupling||cfg.pins||cfg.pgi)){
      data.push(cfg.coupling,cfg.focus?(cfg.epsilon??.01):0);
      for(const pin of cfg.pins||[])data.push(...pin);
      if(cfg.pgi)data.push(...cfg.pgi.classes.flat(),cfg.pgi.weight,cfg.pgi.classes.length);
    }
    if(cfg.doi)data.push(cfg.doi.grav,cfg.doi.mag);
    if(cfg.mvi){
      const {dx,dz}=cfg,field=source.field.slice();field[3]=0;
      for(const [Ir,Dr] of [[0,90],[90,0]]){
        const u=edgesFor({points:[[0,-dz],[dx,-dz],[dx,0],[0,0]],rho:1,M:0,Mr:1,Ir,Dr},field,"M");
        data.push(u.magnet,0,0,...u.edges.flatMap(e=>Object.values(e)));
      }
      if(cfg.reference==="vector")for(const c of source.imaging.components)for(const v of c)data.push(v);
      if(cfg.jointVector)data.push(...cfg.densityBounds,...cfg.componentBounds,cfg.coupling);
      else if(cfg.componentBounds)data.push(...cfg.componentBounds);
    }
    if(cfg.splitAt){
      check(ny===1&&mask===3&&!cfg.mvi&&Number.isInteger(cfg.splitAt)&&cfg.splitAt>=4&&rows.length-cfg.splitAt>=4&&
        rows.every((r,i)=>Number.isFinite(r[i<cfg.splitAt?"grav":"mag"])),"独立站位分组无效");
      data[13]+=2048;
      data.push(cfg.splitAt);
    }
    const count=4+2*size+rows.length+4*(iterations+1)+28+(cfg.doi?size+3:cfg.mvi?3*size:0);
    let scan=null,cachedResult=null,cachedComponents=null;
    if(cfg.pair){
      cachedResult=await jointProfile(cfg,corrected,kernel,(i,n,label)=>{
        status.textContent="分场反演 "+(i+1)+" / "+n+"　"+label;
        ctx?.progress(i*100/n,"分场反演");
      },()=>check(marker===imageProcess&&source===p&&!ctx?.signal.aborted,"反演取消或工区已切换"));
      cfg=cachedResult.cfg;
    }
    if(cfg.couplingScan){
      check(cfg.solver==="bounded"&&cfg.choose==="manual"&&mask===3&&cfg.noise&&!cfg.pgi&&!cfg.doi&&
        cfg.coupling/10>0&&Number.isFinite(cfg.coupling*10),"交叉梯度对照参数无效");
      const candidates=[];
      let baseline;
      // Keep the joint optimizer and data weights identical, including at zero coupling.
      for(const scale of [0,.1,1,10]){
        if(marker!==imageProcess||source!==p){if(marker===imageProcess)stopImage();return;}
        const weight=cfg.coupling*scale;
        ctx?.progress(candidates.length*25,"交叉梯度对照");
        status.textContent="交叉梯度对照 "+(candidates.length+1)+" / 4　权重 "+weight.toPrecision(4);
        data[couplingIndex]=weight;
        const trial=await send("pcg",{data,count});
        try{
          const parsed=readPcg({...cfg,coupling:weight},corrected,trial);
          if(scale===0)baseline=parsed.values;
          const row=jointCandidate(parsed,cfg.smooth);
          row.weight=weight;
          for(const f of row.fields){
            let sum=0,n=0;
            parsed.values[f.key].forEach((v,i)=>{
              if(!excluded(cfg,i)){sum+=(v-baseline[f.key][i])**2;n++;}
            });
            f.modelChange=Math.sqrt(sum/n);
            check(Number.isFinite(f.modelChange),"交叉梯度对照的模型差异无效");
          }
          candidates.push(row);
          if(scale===1)cachedResult=parsed;
        }finally{trial.release();}
      }
      if(marker!==imageProcess||source!==p){if(marker===imageProcess)stopImage();return;}
      cachedResult.couplingReview={candidates};
    }
    if(cfg.choose==="joint"){
      check(Number.isFinite(cfg.smooth*1000)&&cfg.smooth*.001>0,"联合选参需要有效的正 α 扫描范围");
      scan={manual:cfg.smooth,candidates:[],fallback:true,refined:!!cfg.refineJoint,balanced:!!cfg.balanced};
      let best=Infinity,rounds=0;
      const requested=cfg.smooth;
      cfg={...cfg,choose:"manual"};
      const queue=[1,.1,10,.01,100,.001,1000].map(scale=>requested*scale);
      for(let index=0;index<queue.length;index++){
        if(marker!==imageProcess||source!==p){if(marker===imageProcess)stopImage();return;}
        ctx?.progress(index*100/(scan.balanced?13:scan.refined?9:7),"联合选参");
        const alpha=queue[index];
        status.textContent=(index<7?"联合偏差扫描 ":"局部加密 ")+(index+1)+" / "+queue.length+"　α "+alpha.toPrecision(4);
        data[3]=alpha;
        try{
          const trial=await send("pcg",{data,count});
          try{
            const parsed=readPcg(cfg,corrected,trial);
            const components=cfg.mvi?[3,2,1].map(k=>trial.mag.subarray(count-k*size,count-(k-1)*size)):null;
            if(components)parsed.components=components;
            const item=jointCandidate(parsed,alpha);
            scan.candidates.push(item);
            // Penalize mean deviation and inter-field imbalance so (0, 2) cannot beat (1, 1).
            const gap=jointGap(item,scan.balanced);
            if(item.ok&&gap<best){
              cfg.smooth=alpha;best=gap;scan.fallback=false;
              cachedResult=parsed;
              cachedComponents=components?.map(v=>Array.from(v))??null;
            }else if(scan.fallback&&index===0){
              cachedResult=parsed;
              cachedComponents=components?.map(v=>Array.from(v))??null;
            }
          }finally{trial.release();}
        }catch(e){
          if(marker!==imageProcess||source!==p||e.kernelStatus===-5||String(e.message).includes("取消"))throw e;
          scan.candidates.push({alpha,grav:null,mag:null,chi:null,ok:false,error:e.message});
        }
        if(index>=7)scan.candidates.at(-1).refined=true;
        if(index===6&&scan.refined)scan.coarseAlpha=scan.fallback?null:cfg.smooth;
        if(index===queue.length-1&&scan.refined&&rounds<(scan.balanced?3:1)){
          rounds++;
          const next=refineAlphas(scan.candidates,scan.balanced);
          queue.push(...next);
        }
      }
      if(marker!==imageProcess||source!==p){if(marker===imageProcess)stopImage();return;}
      data[3]=cfg.smooth;
      status.textContent="联合偏差扫描结束　应用 α "+cfg.smooth.toPrecision(4);
    }
    const applyResult=(result,components)=>{
      if(cfg.mvi&&components)result.components=components;
      if(scan){
        // A failed centre trial can be retried when no candidate converged.
        if(!cachedResult&&scan.fallback){
          scan.retry=jointCandidate(result,cfg.smooth);
        }
        result.jointScan=scan;
      }
      if(cfg.reference==="vector")result.vectorPrior=source.imaging.components;
      if(previous)result.prior=Object.fromEntries(channels.map(k=>[k,prior[k]]));
      showCoverage=false;showBounds=false;showDoi=false;
      if(!cfg.mvi)$("slice").value=0;
      imageProcess=null;
      check(source===p,"测线已变化，未写回旧反演结果");
      const record=recordInversion(result,requestedAlpha);
      const ok=record.fields.every(f=>f.status==="converged"||f.status==="target");
      change(q=>{
        q.imaging=result;
        saveInversion(q,record);
      },solverLabel(cfg)+(ok?" 成像完成":" 未收敛，已保留诊断"));
      if(!ok)toast("部分通道未收敛，请查看成像诊断");
      redrawAux();
      if(result.couplingReview?.candidates.some(r=>!r.ok))toast("耦合对照存在未收敛档，请查看成像诊断");
      else if(scan?.fallback)toast("7 档均未收敛，已回退手动 α，请查看诊断");
      else if(cfg.doi&&!result.doi)toast("参考模型试验未全部收敛，已保留主反演，未生成 DOI。请查看诊断。");
      else if(Object.values(result.diagnostics).some(d=>d.samples.length&&d.selected<0))
        toast(cfg.choose==="gcv"?"GCV 分数缺少区分度，已回退手动 α。":"部分场没有可靠的 L 曲线拐点，已用手动 α。请查看诊断。");
    };
    if(cachedResult){
      applyResult(cachedResult,cachedComponents);
      return;
    }
    const blocks=await send("pcg",{data,count,onProgress(code){
      ctx?.progress(Math.min(99,100*(code%1000)/Math.max(1,iterations)),"PCG");
      if(marker===imageProcess)status.textContent=solverLabel(cfg)+"　GCV 试算 "+(Math.floor(code/1000)+1)+" / "+code%1000;
    }});
    try{
      if(marker!==imageProcess||source!==p)return;
      const result=readPcg(cfg,corrected,blocks);
      const components=cfg.mvi?[3,2,1].map(k=>Array.from(blocks.mag.subarray(count-k*size,count-(k-1)*size))):null;
      applyResult(result,components);
    }finally{blocks.release();}
  }catch(e){
    // Restart the entire scan to keep every candidate on the same backend.
    if(e.kernelStatus===-5&&original.backend==="cuda"&&original.allowCpuFallback&&
       marker===imageProcess&&source===p&&!ctx?.signal.aborted){
      toast("CUDA 不可用，已回退至 CPU 无矩阵计算");
      return startPcg({...original,backend:"cpu",allowCpuFallback:false,fallbackFrom:"cuda"},rows,kernel,external,ctx);
    }
    if(marker!==imageProcess&&imageProcess!==null)return;
    if(marker!==imageProcess&&e.message.includes("取消"))return;
    imageProcess=null;status.textContent=solverLabel(cfg)+" 中止";if(ctx)throw e;toast(e.message);
  }
}
function imageCsv(type){
  const s=p.imaging;check(s,"请先完成成像");
  const rows=[],keys=s.cfg.channels;
  const metricUnit=k=>s.cfg.noise?"σ":units[k];
  if(type==="fit"&&s.cfg.splitAt){
    rows.push("通道,单位,里程_m,高程_m,目标,预测,目标减预测,标准差,标准化残差");
    for(const k of keys)stationRows(s.cfg,s.rows,k).forEach((r,i)=>{
      const pred=s.predictions[k][i],diff=r[k]-pred,sigma=s.cfg.noise?observationSigma(s.cfg,k,r[k]):null;
      rows.push([k,units[k],r.x,r.z,r[k],pred,diff,sigma??"",sigma?diff/sigma:""].join(","));
    });
  }else if(type==="fit"){
    rows.push((s.cfg.ny>1?"北_m,东_m":"里程_m")+",高程_m,"+keys.flatMap(k=>["目标","预测","目标减预测"].map(v=>v+"_"+units[k])).join(","));
    if(s.cfg.noise)rows[0]+=","+keys.flatMap(k=>[k+"_sigma_"+units[k],k+"_标准化残差"]).join(",");
    s.rows.forEach((r,i)=>{
      const row=s.cfg.ny>1?[r.x,r.y,r.z]:[r.x,r.z];
      for(const k of keys)row.push(r[k],s.predictions[k][i],r[k]-s.predictions[k][i]);
      if(s.cfg.noise)for(const k of keys){
        const sigma=observationSigma(s.cfg,k,r[k]);
        row.push(sigma,(r[k]-s.predictions[k][i])/sigma);
      }
      rows.push(row.join(","));
    });
  }else if(type==="gcv"){
    rows.push("场,单位,系数,数据RMSE,有效自由度,GCV得分,是否采用,迹方法");
    for(const k of keys){
      const d=s.diagnostics[k];
      d.samples.forEach(([a,r,df,score])=>rows.push([k,metricUnit(k),a,r,df,score,Number(a===d.alpha),s.cfg.randomTrace?"Hutchinson-"+(s.cfg.probes||16):"exact"].join(",")));
    }
  }else if(type==="morozov"){
    rows.push("场,系数,目标χ²/N,实际χ²/N,正则范数,是否收敛,是否采用");
    for(const k of keys){
      const d=s.diagnostics[k];
      d.samples.forEach(([a,r,m,ok],i)=>rows.push([k,a,s.cfg.noise.target,r*r,m,Number(ok===1),Number(i===d.selected)].join(",")));
    }
  }else if(type==="curve"){
    rows.push("场,单位,系数,数据RMSE,模型正则范数,是否收敛,是否采用");
    for(const k of keys){
      const d=s.diagnostics[k];
      d.samples.forEach(([a,r,m,ok])=>rows.push([k,metricUnit(k),a,r,m,Number(ok===1),Number(a===d.alpha)].join(",")));
    }
  }else if(s.diagnostics){
    rows.push("场,单位,迭代,目标函数,数据RMSE,模型正则范数,"+(s.cfg.bounds?"相对投影梯度":"相对正规方程残差")+",系数");
    for(const k of keys){
      const d=s.diagnostics[k];
      d.trace.forEach((v,i)=>rows.push([k,metricUnit(k),i,...v,d.alpha].join(",")));
    }
  }else{
    rows.push("迭代,总目标函数");
    s.history.forEach((v,i)=>rows.push([i,v].join(",")));
  }
  return exportText(({fit:"成像逐点拟合",morozov:"偏差准则候选",curve:"L曲线候选",gcv:"GCV候选",trace:"成像迭代记录"})[type],"\uFEFF"+rows.join("\r\n"));
}
function diagnosticPlot(parent,title,points,xTitle,yTitle,marked=-1){
  const holder=document.createElement("div");
  holder.className="diagnosticPlot";parent.append(holder);
  const repaint=()=>{
    const w=holder.clientWidth,h=holder.clientHeight;
    if(!w||!h)return;
    const ctx=new libs.Context(w,h);ctx.dark=document.body.classList.contains("night");
    paintDiagnostic(ctx,w,h,title,points,xTitle,yTitle,marked);
    const svg=ctx.getSvg();
    svg.setAttribute("viewBox","0 0 "+w+" "+h);
    svg.setAttribute("aria-label",title);svg.setAttribute("role","img");
    holder.replaceChildren(svg);
  };
  const observer=new ResizeObserver(repaint);
  observer.observe(holder);
  $("dialog").addEventListener("close",()=>observer.disconnect(),{once:true});
  repaint();
}
function paintDiagnostic(ctx,w,h,title,points,xTitle,yTitle,marked){
  ctx.fillStyle=ctx.dark?"#14171c":"white";ctx.fillRect(0,0,w,h);
  const [x0,x1]=limits(points.map(v=>v[0])),[y0,y1]=limits(points.map(v=>v[1]));
  const X=x=>x1===x0?w/2:65+(w-90)*(x-x0)/(x1-x0);
  const Y=y=>y1===y0?h/2:h-46-(h-94)*(y-y0)/(y1-y0);
  caption(ctx,title,12,15,"#192f43",13,"left",true);
  caption(ctx,yTitle,12,33,"#455e73",11);
  for(const v of y0===y1?[y0]:ticks(y0,y1,4)){
    line(ctx,63,Y(v),w-22,Y(v),"#e3e8f0");
    caption(ctx,+v.toPrecision(4),58,Y(v),"#405264",11,"right");
  }
  for(const v of x0===x1?[x0]:ticks(x0,x1,4))
    caption(ctx,+v.toPrecision(4),X(v),h-30,"#405264",11,"center");
  caption(ctx,xTitle,w/2,h-12,"#405264",11,"center");
  path(ctx,points,X,Y);ctx.lineWidth=1.6;ctx.strokeStyle=ctx.dark?"#80d2ff":"#1d568b";ctx.stroke();
  if(points.length<30)points.forEach(([x,y,ok],i)=>{
    ctx.beginPath();ctx.arc(X(x),Y(y),i===marked?5:3,0,Math.PI*2);
    ctx.fillStyle=i===marked?"#e47023":ok===0?"#939da8":ctx.strokeStyle;ctx.fill();
  });
}
function couplingRows(result){
  const labels=["零耦合","弱耦合","输入值","强耦合"];
  return result.couplingReview.candidates.flatMap((r,i)=>r.fields.map(f=>({
    label:labels[i],weight:r.weight,applied:i===2,alpha:r.alpha,q:r[f.key],...f
  })));
}
function couplingCsv(result){
  const lines=["alpha,coupling,applied,field,rmse,q,iterations,stop,bound_fraction,model_change_rms,model_unit,observation_unit,baseline_converged"];
  for(const r of couplingRows(result))lines.push([r.alpha,r.weight,+r.applied,r.key,r.rmse,r.q,r.iterations,r.status,
    r.boundFraction,r.modelChange,r.key==="grav"?"kg/m3":result.cfg.kind==="M"?"A/m":"SI",
    r.key==="grav"?"mGal":"nT",+result.couplingReview.candidates[0].ok].join(","));
  return lines.join("\r\n");
}
function renderCouplingReview(parent,result){
  const {cfg,couplingReview}=result,box=reportElement(parent,"div","","jointReview");
  const fmt=v=>Number.isFinite(v)?String(+v.toPrecision(4)):"—";
  const labels={converged:"收敛",target:"目标早停",limit:"达到上限",stalled:"停滞"};
  reportElement(box,"p","交叉梯度对照　固定 α "+fmt(cfg.smooth)+"　采用输入权重 "+fmt(cfg.coupling)+"　"+solverLabel(cfg),"jointTitle");
  reportElement(box,"p","底噪 "+fmt(cfg.noise?.grav)+" mGal、"+fmt(cfg.noise?.mag)+" nT，相对误差 "+fmt(cfg.noise?.pct)+"%，迭代上限 "+cfg.iterations+" 轮。");
  const failed=couplingReview.candidates.filter(r=>!r.ok);
  if(failed.length)reportElement(box,"p",failed.length+" 档未达到双场收敛，请勿据此排列模型优劣。"+(!couplingReview.candidates[0].ok?"零耦合基线未收敛，模型变化仅供排查。":""),"jointWarning");
  if(result.stale)reportElement(box,"p","输入已改变，以下为历史结果。","jointWarning");
  const table=reportElement(box,"table",""),head=table.createTHead().insertRow(),body=table.createTBody();
  for(const h of ["档位","权重","场","RMSE","q","模型变化","触界","轮数","状态"])reportElement(head,"th",h).scope="col";
  for(const r of couplingRows(result)){
    const row=body.insertRow();
    if(r.applied)row.className="jointSelected";
    for(const v of [r.label,fmt(r.weight),r.key==="grav"?"重力":"磁力",fmt(r.rmse),fmt(r.q),fmt(r.modelChange),
      r.boundFraction==null?"—":fmt(r.boundFraction*100)+"%",r.iterations,labels[r.status]])row.insertCell().textContent=v;
  }
  reportElement(box,"p","重力与磁力 RMSE 分别用 mGal、nT。q 为标准化残差平方均值。模型变化为相对零耦合解的非空气体元 RMS 差，密度用 kg/m³，磁性用 "+(cfg.kind==="M"?"A/m":"SI")+"。");
  reportElement(box,"p","四档使用相同求解器、参考模型和观测权重。交叉梯度鼓励物性梯度平行或反平行。两场来源不同时，过强约束可能引入虚假共界。请结合独立测点与地质资料复核。");
}
function renderJointScan(parent,result,print=false){
  const {cfg,jointScan:scan}=result,{rows,eligible,selected,risks}=jointSummary(result);
  const box=reportElement(parent,"div","","jointReview");
  const num=v=>Number.isFinite(v)?String(+v.toPrecision(4)):"—";
  const note=(v,style="")=>reportElement(box,"p",v,style);
  const status={converged:"收敛",target:"目标早停",stalled:"停滞",limit:"达到上限"};
  const noise=cfg.noise;
  note((scan.balanced?"双场均衡扫描":"联合偏差扫描")+"　中心 α "+num(scan.manual)+"　采用 α "+num(cfg.smooth)+"　"+eligible.length+" / "+rows.length+" 组双场收敛","jointTitle");
  note("请求联合选参　/　实际"+(scan.fallback?"手动回退":"联合评分后固定 α")+"　/　"+solverLabel(cfg)+"　/　上限 "+cfg.iterations+" 轮");
  if(scan.refined)note("局部加密　首轮采用 α "+num(scan.coarseAlpha)+"，补算 "+(rows.length-7)+" 档。+ 标记加密档，原始七档仍参与评分。");
  if(risks.length)note(((scan.retry??selected)?.ok?"已收敛，拟合仍有风险。":"请复核求解状态。")+risks.join("。")+"。","jointWarning");
  note("每场 q 为标准化残差平方均值。仅双场收敛解参与评分，"+(scan.balanced?
    "双场均衡 S = √(((q重 − 1)² + (q磁 − 1)²) / 2)。":"S = |(q重 + q磁)/2 − 1| + |q重 − q磁|/2。")+
    (selected?.ok&&!scan.fallback?"按最低分采用，S = "+num(jointGap(selected,scan.balanced))+"。同分保留先试值。":"未按评分选取。"));
  note("底噪 "+num(noise?.grav)+" mGal、"+num(noise?.mag)+" nT，另加观测绝对值的 "+num(noise?.pct)+"%。平滑权重 "+
    (cfg.ny>1?"X/Y/Z ":"X/Z ")+[cfg.wx,...(cfg.ny>1?[cfg.wy]:[]),cfg.wz].map(num).join(" / ")+"，耦合 "+num(cfg.coupling??0)+"。");
  if(eligible.length){
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 720 135");svg.setAttribute("role","img");
    svg.setAttribute("aria-label","双场收敛候选的评分，横轴按 α 对数间隔，方形为采用值");
    const draw=(tag,attrs,text)=>{
      const el=document.createElementNS(svg.namespaceURI,tag);
      for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
      if(text!=null)el.textContent=text;
      svg.append(el);
    };
    const scores=eligible.map(r=>jointGap(r,scan.balanced)),lo=Math.min(...scores),hi=Math.max(...scores);
    const base=hi-lo>Math.max(1e-12,hi*.001)?lo:0;
    const span=Math.max(1e-12,hi-base);
    const ink=print?"black":"currentColor";
    for(const t of [0,.5,1]){
      const y=95-65*t;
      draw("line",{x1:64,y1:y,x2:701,y2:y,stroke:ink,opacity:.25});
      draw("text",{x:59,y:y+4,fill:ink,"text-anchor":"end"},num(base+t*span));
    }
    draw("text",{x:10,y:14,fill:ink},"S　双场收敛候选 · 分数越低越接近选参目标　　■ 采用值");
    rows.forEach((r,i)=>{
      const first=Math.log10(rows[0].alpha),last=Math.log10(rows.at(-1).alpha);
      const x=83+595*(Math.log10(r.alpha)-first)/(last-first||1);
      if(!scan.balanced||!r.refined||r===selected)draw("text",{x,y:r.refined?132:117,fill:ink,"text-anchor":"middle"},num(r.alpha));
      if(!eligible.includes(r))return;
      const y=95-65*(jointGap(r,scan.balanced)-base)/span;
      if(r===selected)draw("rect",{x:x-5,y:y-5,width:10,height:10,fill:ink});
      else draw("circle",{cx:x,cy:y,r:4,stroke:ink,fill:"none","stroke-width":1.6});
    });
    draw("text",{x:708,y:118,fill:ink},"α");
    box.append(svg);
  }
  const table=reportElement(box,"table","");
  const head=table.createTHead().insertRow(),body=table.createTBody();
  for(const v of ["参数 α","场","RMSE","q","轮数","终止原因","触界","S"])reportElement(head,"th",v).scope="col";
  for(const r of scan.retry?[...rows,scan.retry]:rows){
    const applied=r===(scan.retry??selected);
    for(const key of ["grav","mag"]){
      const f=r.fields?.find(v=>v.key===key),row=body.insertRow();
      if(applied)row.className="jointSelected";
      const stop=r.error?"计算失败":status[f?.status]??(r.ok?"收敛":"未记录");
      for(const v of [num(r.alpha)+(r.refined?" +":"")+(applied?" *":""),key==="grav"?"重力":"磁力",num(f?.rmse),num(r[key]),f?.iterations??"—",stop,
        Number.isFinite(f?.boundFraction)?num(100*f.boundFraction)+"%":"—",r.ok&&r!==scan.retry?num(jointGap(r,scan.balanced)):"—"])row.insertCell().textContent=v;
    }
  }
  note("* 为采用值。重力、磁力 RMSE 分别用 mGal、nT。— 表示未记录或不适用。q 超出 0.5–2 或触界达到 10% 仅提示复核，不参与评分。");
  for(const r of rows)if(r.error)note("α "+num(r.alpha)+"　"+r.error);
}
function pairCsv(r,held=false){
  const cols=held?["where","x","z","grav","gravPred","mag","magPred"]:
    ["where","ag","am","ok","selected","steps","score","qg","qm","grav","mag","gravChange","magChange"];
  const rows=held?r.holdout:[...r.trials,...r.checks];
  const safe=v=>typeof v==="boolean"?+v:Number.isFinite(v)||typeof v==="string"&&/^[a-z][a-z0-9.-]*$/i.test(v)?v:"";
  return [cols.join(","),...rows.map(row=>cols.map(k=>safe(row[k])).join(","))].join("\r\n");
}
function pairDiagnostics(parent,s){
  const r=s.pairReview,box=reportElement(parent,"div","","jointReview");
  const num=v=>Number.isFinite(v)?Number(v.toPrecision(4)):"—";
  const note=(v,cls="")=>reportElement(box,"p",v,cls);
  const table=(headers,rows)=>{
    const t=reportElement(box,"table",""),head=t.createTHead().insertRow(),body=t.createTBody();
    for(const title of headers)reportElement(head,"th",title).scope="col";
    for(const values of rows){
      const row=body.insertRow();
      for(const v of values)row.insertCell().textContent=v;
    }
  };
  note("分场正则化　重力 α "+num(s.cfg.smooth)+"　磁力 α "+num(s.cfg.magAlpha),"jointTitle");
  note("相邻三点去线性趋势的 MAD 噪声估计　"+num(r.noise.grav)+" mGal / "+num(r.noise.mag)+" nT。曲率和噪声均有贡献，未替换输入底噪。");
  note("仅双场收敛的组合参与评分，取两场 q 与 1 的偏差均方根最小值。q 为标准化残差平方均值，* 标记采用值。");
  const main=r.trials.filter(v=>v.where==="full");
  table(["重力 α","磁力 α","重力 q","磁力 q","评分","轮数","状态"],main.map(v=>
    [num(v.ag),num(v.am),num(v.qg),num(v.qm),v.ok?num(v.score):"—",v.steps,v.selected?"* 采用":v.ok?"收敛":"未收敛"]));
  const best=main.find(v=>v.selected);
  if(best&&[best.qg,best.qm].some(q=>q<.5||q>2))note("分场 q 超出 0.5–2，请核实噪声与拟合程度。","jointWarning");
  if(!r.folds.length)return;
  note("空间留出验证　每段单独留出，训练段独立选参。两端为外推，中段为内插。","jointTitle");
  table(["里程 / m","点数","重力 α","磁力 α","RMSE / mGal","RMSE / nT"],r.folds.map(v=>
    [num(v.start)+" – "+num(v.end),v.n,num(v.ag),num(v.am),v.ok?num(v.grav):"无收敛解",num(v.mag)]));
  if(!r.spread)note("部分折无收敛解，不计算三折模型标准差。","jointWarning");
  note("固定入选参数的敏感性试验　模型差为共用区域内相对主解的均方根差。","jointTitle");
  table(["试验","状态","重力 / mGal","磁力 / nT","密度差 / kg/m³","磁性差 / "+(s.cfg.kind==="M"?"A/m":"SI")],r.checks.map(v=>
    [v.where,v.ok?"收敛":"未收敛",num(v.grav),num(v.mag),num(v.gravChange),num(v.magChange)]));
  note("reference 分别改变两场参考值，floor 同比改变底噪，grid 改变网格。留出模型标准差表示数据覆盖敏感性，不是置信区间。");
  if(!s.doi)note("参考试验未全部收敛，未生成 DOI。","jointWarning");
}
function imageDiagnostics(){
  const s=p.imaging;check(s,"请先完成网格成像");
  const {cfg,diagnostics}=s;
  dialog("成像诊断　"+(cfg.ny>1?"三维体元":"二维剖面"),'<div id="diagnosticBody"></div>',null,null,true);
  const body=$("diagnosticBody");
  function note(value){
    const el=document.createElement("p");el.textContent=value;body.append(el);
  }
  if(cfg.splitAt)note("各场独立站位：重力 "+cfg.splitAt+" 点，磁力 "+(s.rows.length-cfg.splitAt)+" 点。无插值。");
  if(p.inversionLog?.length)body.append(mkButton("本测线反演记录 · 最近 "+p.inversionLog.length+" 次",inversionHistory));
  if(s.pairReview){
    pairDiagnostics(body,s);
    $("actions").prepend(mkButton("分场扫描 CSV",()=>exportText("pair-scan",pairCsv(s.pairReview)).catch(reportFailure)));
    if(s.pairReview.holdout.length)$("actions").prepend(mkButton("留出预测 CSV",()=>exportText("profile-holdout",pairCsv(s.pairReview,true)).catch(reportFailure)));
  }
  if(s.couplingReview){
    renderCouplingReview(body,s);
    $("actions").prepend(mkButton("耦合对照 CSV",()=>exportText("coupling",couplingCsv(s)).catch(reportFailure)));
  }
  if(s.jointScan){
    renderJointScan(body,s);
    $("actions").prepend(mkButton("联合扫描 CSV",()=>exportText("joint-scan",jointCsv(s)).catch(reportFailure)));
  }
  if(cfg.pgi)note("PGI　"+cfg.pgi.classes.length+" 类，权重 "+cfg.pgi.weight+"。体元 CSV 的类别编号按输入行序从 1 开始。");
  if(s.stale)note("测线输入已改变，以下为上次成像的历史结果。");
  note([cfg.nx,cfg.ny,cfg.nz].join(" × ")+"　"+s.rows.length+" 个测点　"+
    (s.tensor?"FTG CGLS　零参考 α "+cfg.alpha:s.dl?"DL　"+s.dl.name+"　第 "+s.dl.epoch+" 轮":diagnostics?solverLabel(cfg)+(cfg.coupling?"　交叉梯度 "+cfg.coupling:"　无交叉梯度")+(cfg.focus?"　平滑 TV ε="+(cfg.epsilon??.01):"　二次平滑")+"　固定体元 "+(cfg.pins?.length||0):"梯度法　"+(cfg.focus?"聚焦":"二次平滑")));
  const log=v=>Math.log10(Math.max(v,1e-30));
  if(diagnostics){
    note("参考模型　"+(cfg.reference==="vector"?"上次 MVI 三分量":cfg.reference==="external"?"导入体元　"+cfg.priorFiles.join("、"):cfg.reference==="previous"?"同网格上次结果":cfg.channels.map(k=>k==="grav"?cfg.refG+" kg/m³":cfg.refM+(cfg.kind==="M"?" A/m":" SI")).join("，"))+
      "　平滑权重 "+[cfg.wx,...(cfg.ny>1?[cfg.wy]:[]),cfg.wz].join(" / ")+"　相对阈值 "+cfg.tolerance);
    for(const key of cfg.channels){
      const d=diagnostics[key],t=d.trace;
      if(cfg.noise){
        const ratio=t.at(-1)[1]**2;
        note(seriesNames[key]+"　底噪 "+cfg.noise[key]+" "+units[key]+" + "+cfg.noise.pct+"%　χ²/N = "+ratio.toPrecision(4)+
          (cfg.noise.target?"　目标 "+cfg.noise.target:"　目标早停关闭")+"　初始标准化 RMSE "+t[0][1].toPrecision(4));
      }
      note(seriesNames[key]+"　α = "+Number(d.alpha.toPrecision(5))+"　"+(d.targetReached?"达到 χ² 目标，提前停止":d.converged?"已收敛":d.stalled?"步长停滞，未收敛":"达到上限，未收敛")+"　"+(t.length-1)+" 轮　RMSE "+
        (cfg.noise?"":t[0][1].toPrecision(4)+" → ")+s.errors[key].toPrecision(4)+" "+units[key]+(cfg.bounds?"　相对投影梯度 ":"　相对残差 ")+t.at(-1)[3].toExponential(2));
      if(cfg.bounds){
        const count=[0,0,0],unit=key==="grav"?"kg/m³":cfg.kind==="M"?"A/m":"SI";
        s.values[key].forEach((value,i)=>{if(!excluded(cfg,i))count[boundCode(cfg,key,value)+1]++;});
        note("范围 "+cfg.bounds[key].join(" 至 ")+" "+unit+"　下限 "+count[0]+"　范围内 "+count[1]+"　上限 "+count[2]+"　触界比例 "+((count[0]+count[2])*100/(count[0]+count[1]+count[2])).toFixed(1)+"%");
      }
      const pair=document.createElement("div");pair.className="diagnosticPair";body.append(pair);
      diagnosticPlot(pair,"目标函数收敛",t.map((v,i)=>[i,log(v[0])]),"迭代次数","log₁₀ 目标函数");
      if(!s.stale&&cfg.reference!=="previous"&&cfg.reference!=="external"&&cfg.reference!=="vector"&&d.samples.length&&
          ([0,d.samples.length-1].includes(d.selected)||cfg.choose==="auto"&&d.selected<0)){
        const edges=d.selected<0?[0,d.samples.length-1]:[d.selected];
        for(const i of edges){
          const center=d.samples[i][0],btn=document.createElement("button");
          btn.textContent=seriesNames[key]+"　以 α="+Number(center.toPrecision(5))+" 为中心重扫全部所选场";
          btn.onclick=async ()=>{
            if(p.imaging!==s||s.stale||imageProcess)return;
            try{
              const rows=cfg.splitAt?independentVoxelInput().rows:imagingInput(cfg.ny>1);
              if(cfg.splitAt)check(rows.length===s.rows.length&&rows.every((r,i)=>{
                const key=i<cfg.splitAt?"grav":"mag",old=s.rows[i];
                return r.x===old.x&&r.z===old.z&&r[key]-(p.offset?.[key==="grav"?0:1]||0)===old[key];
              }),"测点或目标已变化，请重新设置异高反演");
              $("dialog").close();
              await startImage({...cfg,smooth:center},rows,cfg.nx*cfg.ny*cfg.nz*rows.length);
            }catch(error){reportFailure(error);}
          };
          body.append(btn);
        }
      }
      if(cfg.choose==="gcv"){
        diagnosticPlot(pair,"广义交叉验证",d.samples.map(r=>[log(r[0]),log(r[3])]),"log₁₀ α","log₁₀ GCV",d.selected);
        if(d.selected<0)note("候选分数接近常数，使用手动 α。");
        else{
          const [,rmse,df,score]=d.samples[d.selected];
          note((cfg.randomTrace?"随机迹估计（"+(cfg.probes||16)+" 个探针）　":"精确迹　")+"GCV 最小得分 "+score.toPrecision(5)+"　有效自由度 "+fmt(df,2)+"　数据 RMSE "+rmse.toPrecision(4)+" "+(cfg.noise?"σ":units[key])+
            ([0,6].includes(d.selected)?"。最小值在扫描边缘，建议移动 α 中心复核。":""));
        }
      }else if(cfg.choose==="morozov"){
        const target=cfg.noise.target,actual=d.samples[d.selected][1]**2;
        diagnosticPlot(pair,"偏差准则",d.samples.map(r=>[log(r[0]),r[1]**2]),"log₁₀ α","χ²/N",d.selected);
        note("目标 χ²/N "+target+"，选中值 "+actual.toPrecision(5)+
          (target<d.samples[0][1]**2||target>d.samples.at(-1)[1]**2?"。目标在扫描范围外，请检查误差或移动 α 中心。":"。"));
      }else if(d.samples.length){
        diagnosticPlot(pair,"L 曲线",d.samples.map(r=>[log(r[1]),log(r[2]),Number(r[3]===1)]),cfg.noise?"log₁₀ 标准化 RMSE":"log₁₀ 数据 RMSE","log₁₀ 正则范数",d.selected);
        note(d.selected<0?"未找到可靠拐点，使用手动 α。灰点为未收敛候选。":"橙点是选中的离散拐点，灰点为未收敛候选。");
      }else diagnosticPlot(pair,"拟合误差",t.map((v,i)=>[i,log(v[1])]),"迭代次数",cfg.noise?"log₁₀ 标准化 RMSE":"log₁₀ RMSE");
    }
    if(cfg.doi){
      for(const k of cfg.channels){
        const d=diagnostics[k].shifted;
        note(seriesNames[k]+"　参考值增加 "+cfg.doi[k]+(k==="grav"?" kg/m³":cfg.kind==="M"?" A/m":" SI")+
           "　扰动方程 "+d.iterations+" 轮　相对残差 "+d.relative.toExponential(2)+"　RMSE "+d.rmse.toPrecision(4)+" "+(cfg.noise?"σ":units[k])+
          (s.doi?"　DOI 范围 "+limits(s.doi[k]).map(v=>v.toPrecision(4)).join(" 至 "):""));
      }
      note(s.doi?"试算阈值 "+cfg.doi.threshold+"。DOI 是改变参考模型后物性变化的相对幅度。高值表示较强的参考模型依赖，不能作为确定的探深或置信区间。":"两次反演未全部收敛，不展示 DOI，请增加迭代次数或检查正则化。");
    }
    note((cfg.noise?"已按观测 σ 对核矩阵各行加权。":"")+"灵敏度为核矩阵列范数除以全网格最大列范数，取值 0–1。它反映相对响应强度，不能直接用于判定分辨率或有效探深。");
  }else if(s.dl){
    for(const k of cfg.channels)note(seriesNames[k]+" RMSE "+s.errors[k].toPrecision(5)+" "+units[k]);
    note("本地方案 "+s.dl.slot+(s.uncertainty||s.vectorMcStd?"　含随机失活标准差":"")+
      (s.aleatoric||s.vectorAleatoricStd||s.interfaceStd?"　含异方差模型标准差":""));
    if(s.ftgObserved&&s.ftgPredictions){
      const n=s.rows.length;
      note("重力梯度回代 RMSE（E）　"+tensorLabels.slice(1).map((label,j)=>{
        const sum=s.rows.reduce((v,_,i)=>v+(s.ftgObserved[j*n+i]-s.ftgPredictions[j*n+i])**2,0);
        return label.split("_")[0]+" "+Math.sqrt(sum/n).toPrecision(4);
      }).join("　"));
    }else if(s.ftgPredictions)note("快照未保存梯度观测，仅可导出六分量预测。");
  }else diagnosticPlot(body,"总目标函数",s.history.map((v,i)=>[i,log(v)]),"迭代次数","log₁₀ 目标函数");
  const actions=$("actions");
  if(s.tensor){
    note((s.tensor.converged?"已收敛":"未收敛")+"　相对正规残差 "+s.tensor.relative.toExponential(3));
    tensorLabels.forEach((name,i)=>note(name+"　RMSE "+s.tensor.rms[i].toPrecision(5)+"　标准差 "+cfg.sigma[i]));
    actions.prepend(mkButton("七分量 CSV",()=>tensorCsv(s).catch(reportFailure)));
  }
  actions.prepend(mkButton("拟合 CSV",()=>imageCsv("fit")));
  if(!s.dl||s.history.length>1)actions.prepend(mkButton("迭代 CSV",()=>imageCsv("trace")));
  if(s.doi)actions.prepend(mkButton("DOI 分界 CSV",exportDoi));
  if(diagnostics&&cfg.choose==="gcv")actions.prepend(mkButton("GCV CSV",()=>imageCsv("gcv")));
  if(diagnostics&&cfg.choose==="morozov")actions.prepend(mkButton("偏差准则 CSV",()=>imageCsv("morozov")));
  if(diagnostics&&cfg.choose==="auto")actions.prepend(mkButton("L 曲线 CSV",()=>imageCsv("curve")));
}

// 仅在相邻体元中心之间插值。顶层已经超阈值或整列都低于阈值时不外推。
function doiCrossing(values,index,stride,nz,dz,threshold,first=0){
  if(first>=nz)return {depth:null,status:"无有效单元"};
  if(values[index+first*stride]>=threshold)return {depth:null,status:"顶层已达阈值"};
  for(let j=first+1;j<nz;j++){
    const a=values[index+(j-1)*stride],b=values[index+j*stride];
    if(b>=threshold)return {depth:dz*(j-.5+(threshold-a)/(b-a)),status:"首次达到"};
  }
  return {depth:null,status:"网格内未达到"};
}
function drawDoiBoundary(ctx,s,key,left,top,w,h){
  const {nx,nz,dz,doi}=s.cfg;
  let count=0;
  ctx.save();ctx.beginPath();
  for(let i=0;i<nx;i++){
    const {depth}=doiCrossing(s.doi[key],i,nx,nz,dz,doi.threshold,s.cfg.air?.[i]);
    if(depth==null)continue;
    count++;
    const y=top+h*depth/(dz*nz);
    ctx.moveTo(left+i*w/nx,y);ctx.lineTo(left+(i+1)*w/nx,y);
  }
  ctx.setLineDash([5,3]);ctx.lineWidth=3.5;ctx.strokeStyle="#fff";ctx.stroke();
  ctx.lineWidth=1.6;ctx.strokeStyle="#13283e";ctx.stroke();ctx.restore();
  if(w>340)caption(ctx,"试算阈值 "+doi.threshold+"　可插值 "+count+"/"+nx+" 列",left+w+85,top-21,"#345166",12,"right");
}
function doiSettings(){
  check(p.imaging?.doi,"请先完成 DOI 计算");
  check(!imageProcess,"请等成像结束后再修改阈值");
  fieldsDialog("DOI 试算分界",[["首次达到阈值",p.imaging.cfg.doi.threshold]],([threshold])=>{
    check(threshold>0,"阈值必须大于 0");
    change(q=>{
      const {cfg}=q.imaging;
      q.imaging={...q.imaging,cfg:{...cfg,doi:{...cfg.doi,threshold}}};
    },"已更新 DOI 试算阈值");
  });
  const note=document.createElement("p");
  note.textContent="从网格顶面向下查找首次达到阈值的位置，仅在相邻单元中心间插值。修改阈值不会重新反演。";
  $("dialogBody").append(note);
}
function exportDoi(){
  const s=p.imaging;check(s?.doi,"没有可用的 DOI 指数");
  const {nx,ny,nz,dx,dy,dz,x0,y0,top,doi,channels}=s.cfg;
  const lines=["场,"+(ny>1?"北坐标_m,东坐标_m":"测线里程_m")+",阈值,距网格顶面_m,分界高程_m,状态"];
  for(const key of channels)for(let i=0;i<nx*ny;i++){
    const {depth,status}=doiCrossing(s.doi[key],i,nx*ny,nz,dz,doi.threshold,s.cfg.air?.[i]);
    const row=[key,x0+(i%nx+.5)*dx];
    if(ny>1)row.push(y0+(Math.floor(i/nx)+.5)*dy);
    lines.push([...row,doi.threshold,depth,depth==null?null:top-depth,status].join(","));
  }
  return exportText("DOI试算分界","\uFEFF"+lines.join("\r\n"));
}
if(typeof module!=="undefined")module.exports={profileNoise,profileBlocks,pairTrials,pairCsv,refineAlphas,jointScore,jointSummary,jointCsv,jointGap,fitPgi,boreholePins,parsePgi,pgiClass,parsePins,doiCrossing,sensitivityScale,terrainMask,excluded,observationSigma,gridSample,makeDem,volumeMask};

function parsePins(text,cfg){
  const {nx,ny,nz,x0,y0,top,dx,dy,dz}=cfg;
  const seen=new Set();
  const rows=text.trim().split(/\r?\n/);
  if(rows.length>20000)throw Error("硬约束最多 2 万行");
  return rows.map((line,i)=>{
    const cols=line.trim().split(/[,;\s]+/);
    const k=["G","M"].indexOf(cols[0].toUpperCase()),key=["grav","mag"][k];
    const [x,y,z,value]=cols.slice(1).map(Number);
    const fail=reason=>{throw Error("约束第 "+(i+1)+" 行　"+reason);};
    if(cols.length!==5||!cfg.channels.includes(key)||![x,y,z,value].every(Number.isFinite))fail("需 G/M 与四个数值，场须已启用");
    const ix=Math.floor((x-x0)/dx),iy=ny===1?0:Math.floor((y-y0)/dy),iz=Math.floor((top-z)/dz);
    if(ix<0||ix>=nx||iy<0||iy>=ny||iz<0||iz>=nz||ny===1&&y!==0)fail("坐标越界，二维东坐标须为零");
    const idx=ix+nx*(iy+ny*iz);
    if(excluded(cfg,idx))fail("命中空气单元");
    if(value<cfg.bounds[key][0]||value>cfg.bounds[key][1])fail("物性值超出边界");
    const id=k+":"+idx;
    if(seen.has(id))fail("同场同一体元只允许一条约束");
    seen.add(id);return [k,idx,value];
  });
}

function parsePgi(text,weight){
  const classes=text.trim().split(/\r?\n/).map(s=>s.trim().split(/[,;\s]+/).map(Number));
  if(classes.length<2||classes.length>32||!Number.isFinite(weight)||weight<=0)throw Error("PGI 需 2–32 类，且引导权重为正");
  for(const [i,r] of classes.entries()){
    if(r.length!==6||!r.every(Number.isFinite)||r[0]<=0||r[3]<=0||r[4]<=0||Math.abs(r[5])>=1)
      throw Error("PGI 第 "+(i+1)+" 行须有六列，权重与标准差为正，相关系数绝对值小于 1");
  }
  return {classes,weight};
}
function pgiClass(pgi,g,b){
  const scores=pgi.classes.map(([w,u,v,s,t,r])=>{
    const x=(g-u)/s,y=(b-v)/t,d=1-r*r;
    return Math.log(w/(s*t*Math.sqrt(d)))-.5*((x-r*y)**2/d+y*y);
  });
  const peak=Math.max(...scores);
  return [scores.indexOf(peak)+1,1/scores.reduce((a,v)=>a+Math.exp(v-peak),0)];
}

function boreholePins(holes,channels){
  const samples=holes.filter(r=>r.length===6);
  if(!samples.length)throw Error("请先导入附带密度差、磁性两列的直孔样本");
  return samples.flatMap(([e,n,collar,depth,rho,mag])=>channels.map(k=>
    [k==="grav"?"G":"M",n,e,collar-depth,k==="grav"?rho:mag].join(","))).join("\n");
}

// EM in standardised units; farthest-point seeds make repeated runs deterministic.
function fitPgi(samples,k){
  const n=samples.length;
  if(!Number.isInteger(k)||k<2||k>32||n<3*k||n>10000||
     !samples.every(a=>a.length===2&&a.every(Number.isFinite)))
    throw Error("每行两列数值，2–32 类，每类至少准备 3 个样本，最多 1 万行");
  const mean=[0,1].map(j=>samples.reduce((s,r)=>s+r[j],0)/n);
  const sd=mean.map((m,j)=>Math.sqrt(samples.reduce((s,r)=>s+(r[j]-m)**2,0)/n));
  if(!sd.every(v=>v>0&&Number.isFinite(v)))throw Error("两个物性通道均须有变化");
  const data=samples.map(r=>r.map((v,j)=>(v-mean[j])/sd[j]));
  const near=new Float64Array(n).fill(Infinity);
  let models=[];
  for(let i=0;i<k;i++){
    const index=near.indexOf(Math.max(...near));
    if(near[index]<1e-10)throw Error("不同样本数少于类别数");
    const [a,b]=data[index];
    models.push([1/k,a,b,1,1,0]);
    data.forEach(([x,y],j)=>near[j]=Math.min(near[j],(x-a)**2+(y-b)**2));
  }
  let last=-Infinity;
  for(let iter=0;iter<150;iter++){
    const stats=models.map(()=>new Float64Array(6));
    let likelihood=0;
    for(const [x,y] of data){
      const scores=models.map(([w,a,b,s,t,r])=>{
        const u=(x-a)/s,v=(y-b)/t,d=1-r*r;
        return Math.log(w/(s*t*Math.sqrt(d)))-.5*((u-r*v)**2/d+v*v);
      });
      const peak=Math.max(...scores),total=scores.reduce((a,v)=>a+Math.exp(v-peak),0);
      likelihood+=peak+Math.log(total);
      scores.forEach((v,j)=>{
        const w=Math.exp(v-peak)/total,a=stats[j];
        a[0]+=w;a[1]+=w*x;a[2]+=w*y;a[3]+=w*x*x;a[4]+=w*y*y;a[5]+=w*x*y;
      });
    }
    models=stats.map(([w,X,Y,XX,YY,XY])=>{
      if(!(w>=1.5))throw Error("存在样本不足的类别，请减少类别或补充样本");
      const a=X/w,b=Y/w,s=Math.sqrt(Math.max(0,XX/w-a*a)+1e-4),t=Math.sqrt(Math.max(0,YY/w-b*b)+1e-4);
      return [w/n,a,b,s,t,Math.max(-.999,Math.min(.999,(XY/w-a*b)/(s*t)))];
    });
    if(Math.abs(likelihood-last)<1e-7*(1+Math.abs(likelihood))){
      return models.map(([w,a,b,s,t,r])=>[w,mean[0]+sd[0]*a,mean[1]+sd[1]*b,sd[0]*s,sd[1]*t,r])
        .sort((a,b)=>a[1]-b[1]);
    }
    last=likelihood;
  }
  throw Error("混合模型 150 轮未收敛，请检查样本和类别数");
}
