"use strict";
let learningPending=null;
const learningSnapshots=new Map(),learningInputs=new Map();
const learningFeedback=feedback=>send("dlFeedback",{feedback});
let cancelTensorSnapshot=null;
function tensorSnapshot(cfg,stations,observed){
  return new Promise((resolve,reject)=>{
    const worker=new Worker("tensor.js");
    const done=(err,tail)=>{
      worker.terminate();cancelTensorSnapshot=null;
      if(err)reject(Error(err));else resolve(tail);
    };
    cancelTensorSnapshot=()=>done("已取消 FTG 灵敏度计算");
    worker.onmessage=({data})=>{
      if(data.progress)learningFeedback({event:"status",text:data.progress});
      else done(data.error,data.tail);
    };
    worker.onerror=e=>done(e.message||"FTG 计算失败");
    worker.postMessage({training:true,cfg,stations,observed});
  });
}
async function learningRequest({type,plan,slot,task,ticket,expected,expectedJob,replayStart}){
  try{
    if(type==="cancelSnapshot"){cancelTensorSnapshot?.();return;}
    if(type==="runContext"){
      return learningFeedback({event:"runContext",context:p?{lines:[p,...p.lines.filter(l=>l.obs&&!l.imaging?.dl)].map(l=>({id:l.id,name:l.lineName})),lineId:p.id,lineName:p.lineName,workspace:p.name,crs:p.crs||"本地直角坐标",
        grav:!!processed.grav?.compatible,mag:!!processed.mag?.compatible,stations:p.survey3d?.length||0,holes:p.holes?.length||0}:null});
    }
    if(type==="ready"){
      learningSnapshots.clear();learningInputs.clear();
      if(!p)return await learningFeedback({event:"ready",line:"未打开工区",kind:"M",crs:"本地直角坐标",
        gravity:false,magnetic:false,stations:0});
      await learningFeedback({event:"ready",line:p.lineName,kind:p.kind,crs:p.crs||"本地直角坐标",
        gravity:processed.grav?.compatible,magnetic:processed.mag?.compatible,stations:p.survey3d?.length||0});
      const base=p.imaging;
      if(base&&!base.stale&&!base.dl&&base.cfg?.channels?.length){
        const ch=base.cfg.channels[0],arr=base.values?.[ch]||[];
        const {nx,ny,nz}=base.cfg,sy=ny>1?ny:nz;
        if(nx*sy<=4096&&arr.length>=nx*sy){
          await learningFeedback({event:"baseline",solver:base.tensor?"FTG CGLS":base.cfg.solver||"传统反演",
            nx,sy,channels:base.cfg.channels,errors:base.cfg.channels.map(k=>base.errors?.[k]??0),
            slice:arr.slice(0,nx*sy)});
        }
      }
      return;
    }
    check(p,"请在主窗口打开工区，选择观测数据后再试");
    if(type==="push"){
      const snap=learningSnapshots.get(slot);
      check(snap?.ticket===ticket,'结果未同步，请稍后重试');
      check(snap&&snap.source===p,"工区或测线已变更，请重新推理");
      if(snap.seismic){
        const c=GWJoint.connect(p.jointLink);
        check(await GWJoint.digest(c.identity)===snap.seismic&&p===snap.source,"地震解释、测线或基准已更新，请重新推理");
      }
      const id=crypto.randomUUID();
      change(q=>{
        const {lines,...record}=q;
        for(const [i,item] of snap.batch.entries()){
          const line=i===0?record:item.line;
          const snapshot={...line,id:i===0?id:crypto.randomUUID(),lineName:"DL　"+item.result.dl.name+"　"+line.lineName,imaging:item.result,inversionLog:[]};
          saveInversion(snapshot,imageHistory(item.result));
          lines.push(snapshot);
        }
      },"已添加独立反演快照");
      activateLine(id);
      showCoverage=showDoi=showBounds=compareImage=false;
      if(snap.source.imaging)imageBase={id,result:snap.source.imaging};
      switchView("imaging");redrawAux();
      return await learningFeedback({event:"status",text:"已推回 "+snap.batch.length+" 条独立结果　"+p.lineName});
    }
    check(!learningPending,"已有任务运行中");
    const source=p,volume=plan.volume;
    let tensor;
    if(plan.ftgInput){
      check(volume&&["both","grav"].includes(plan.target),"FTG 需要三维重力或联合通道");
      await learningFeedback({event:"status",text:"打开多面体 11 列 CSV，含重力、磁力与六分量梯度"});
      const file=await send("open",{ext:"csv"});
      check(file&&source===p,"已取消 FTG 导入或工区已改变");
      tensor=parseTensor(file.text);
    }
    const old=mode;
    let rows,channels;
    try{
      mode=({grav:"g",mag:"m",both:"both"})[plan.target];
      check(mode,"请选择反演通道");
      rows=tensor?tensor.stations.map((s,i)=>({...s,grav:tensor.observed[i][0],mag:tensor.observed[i][1]})):imagingInput(volume);
      channels=keys();
    }finally{mode=old;}
    const n=rows.length,{nx,nz,depth}=plan,ny=volume?plan.ny:1,m=nx*ny*nz;
    check([nx,nz,...(volume?[ny]:[])].every(v=>Number.isInteger(v)&&v>=4&&v<=256)&&m<=65536&&Number.isFinite(depth)&&depth>0,"每轴 4–256 格，总体元 ≤ 65536，厚度须为正");
    check(n>=2&&n<=20000,"需要 2–20000 个测点");
    check(!tensor||n*m*6<=4000000,"FTG 六分量 × 测点 × 体元不得超过 400 万");
    check(!tensor||m<=32768,"FTG 矩阵最多 32768 个体元");
    check(plan.outputMode!=="mvi"||p.kind==="M","MVI 需在主窗口选择磁化强度 A/m");
    check(task!=="batch"||!plan.ftgInput,"FTG 仅支持单工区推理");
    const [x0,x1]=limits(rows.map(r=>r.x)),[y0,y1]=limits(rows.map(r=>r.y)),[low,high]=limits(rows.map(r=>r.z));
    check(x1>x0&&(!volume||y1>y0),"测区覆盖不足");
    const dx=(x1-x0)/nx,dy=volume?(y1-y0)/ny:0,dz=depth/nz,top=plan.mask?high:low-1;
    const base=p.imaging,field=p.field.slice();
    if(volume)field[3]=0;
    const cfg={nx,ny,nz,dx,dy,dz,x0,y0,top,kind:p.kind,channels,solver:"dl",
      limits:base?.cfg.bounds||{grav:[-800,800],mag:p.kind==="M"?[-.2,.2]:[-.01,.01]}};
    if(plan.outputMode==="mvi")cfg.mvi=true;
    if(plan.mask)Object.assign(cfg,volume?volumeMask(cfg,requireDemCrs(p.dem3d),rows):terrainMask(cfg,p.terrain,terrainAt));
    if(plan.prior){
      check(base&&!base.stale&&!base.cfg.mvi&&channels.every(k=>base.values[k])&&base.cfg.kind===p.kind&&
        ["nx","ny","nz","x0","y0","dx","dy","dz","top","air"].every(k=>JSON.stringify(cfg[k])===JSON.stringify(base.cfg[k])),
        "先验需要同网格、同物性的有效标量成像结果");
    }
    const unit=edgesFor({points:[[0,-dz],[dx,-dz],[dx,0],[0,0]],rho:1,M:1,chi:1},field,p.kind);
    const data=[nx,ny,nz,x0,y0,top,dx,dy,dz,unit.magnet,0,0];
    for(const edge of unit.edges)data.push(...Object.values(edge));
    for(const r of rows)data.push(r.x,r.y,r.z);
    for(const k of ["grav","mag"])for(const r of rows)data.push(r[k]??0);
    for(let i=0;i<m;i++)data.push(+!excluded(cfg,i));
    for(const k of ["grav","mag"])for(let i=0;i<m;i++)data.push(plan.prior?base.values[k]?.[i]??0:0);
    check(data.length===52+5*n+3*m&&data.every(Number.isFinite),"输入快照格式无效");
    const batch=[{line:p,rows}];
    const split=plan.lineSplit;
    if(split){
      check(Array.isArray(split)&&split.length>=3&&split.length<=32&&split[0].id===p.id,
        "主测线已变更或划分无效，请重新选择跨线训练资料");
      check(!volume&&plan.pinn&&!plan.prior&&!plan.useBoreholes&&!plan.seismicInput&&!plan.ftgInput&&
        !plan.heteroscedastic&&(plan.outputMode||"scalar")==="scalar","跨线训练需要二维无标签标量模式，暂不支持附加特征、先验和硬约束");
      for(const k of channels)check(processed[k].rows.length===n&&processed[k].rows.every(([x],i)=>x===rows[i].x),
        "跨线训练要求主线各通道测点完全一致");
    }
    if(task==="batch"||split){
      check(!volume&&!plan.prior,"批量模式仅支持无先验剖面");
      const pool=p.lines.filter(l=>l.obs&&!l.imaging?.dl);
      const candidates=split?split.slice(1).map(r=>pool.find(l=>l.id===r.id)):pool;
      check(candidates.every(Boolean),"所选测线已移除，请重新划分");
      check(candidates.length&&candidates.length<=31,"请先载入 1–31 条其他原始测线");
      const allowDiffTerrain=!!split||(task==="batch"&&!!plan.pinn&&!volume&&!plan.prior&&!plan.useBoreholes&&!plan.ftgInput&&!plan.seismicInput&&!plan.heteroscedastic&&(plan.outputMode||"scalar")==="scalar");
      for(const line of candidates){
        const values=processData(line),fail=line.lineName+" 与主测线几何、通道或单位不匹配";
        check(line.kind===p.kind&&line.crs===p.crs&&JSON.stringify(line.field)===JSON.stringify(p.field),fail);
        if(!allowDiffTerrain)check(JSON.stringify(line.terrain)===JSON.stringify(p.terrain)&&(line.height||0)===(p.height||0),fail);
        const ground=x=>interpolate(line.terrain,x);
        const sub=rows.map(r=>({x:r.x,y:r.y,z:allowDiffTerrain?ground(r.x)+(line.height||0):r.z}));
        for(const k of ["grav","mag"]){
          if(channels.includes(k)){
            const s=values[k];
            check(s?.compatible&&s.rows[0][0]<=rows[0].x&&s.rows.at(-1)[0]>=rows.at(-1).x,fail);
            if(allowDiffTerrain){
              check(s.knownSurface&&line.verticalDatum===p.verticalDatum&&s.rows.length===n&&
                s.rows.every(([x],i)=>x===rows[i].x&&Math.abs(s.heights[i]-sub[i].z)<1e-6),
                line.lineName+" 的测点里程或垂向基准不匹配，或观测高程与本线地形不符");
              for(const prop of ["crs","datum"])check((line.obs[k].source?.mapping?.[prop]||"")===(p.obs[k].source?.mapping?.[prop]||""),fail);
            }
            for(const r of sub)r[k]=interpolate(s.rows,r.x);
          }
          for(const r of sub)data.push(r[k]??0);
        }
        let local=cfg;
        if(allowDiffTerrain){
          const [bottom,highest]=limits(sub.map(r=>r.z));
          local={...cfg,top:plan.mask?highest:bottom-1};
          if(plan.mask){
            Object.assign(local,terrainMask(local,line.terrain,ground));
            check(local.air.some(a=>a<nz),line.lineName+" 的网格全为空气，请增加厚度");
          }
        }
        batch.push({line,rows:sub,cfg:local});
      }
    }
    const fixedCells=[];
    if(plan.useBoreholes){
      check(plan.outputMode!=="interface","界面深度模式暂不支持体元硬约束");
      check(plan.outputMode!=="mvi","MVI 模式请使用三分量 mn/me/md 约束");
      const text=boreholePins(p.holes||[],channels);
      const rowsTxt=text.trim().split(/\r?\n/);
      check(rowsTxt.length<=20000,"硬约束最多 2 万行");
      for(const [i,line] of rowsTxt.entries()){
        const cols=line.trim().split(/[,;\s]+/);
        const k=["G","M"].indexOf(cols[0].toUpperCase()),key=["grav","mag"][k];
        const [x,y,z,value]=cols.slice(1).map(Number);
        check(cols.length===5&&channels.includes(key)&&[x,y,z,value].every(Number.isFinite),"钻孔约束第 "+(i+1)+" 行格式无效");
        const ix=Math.floor((x-x0)/dx),iy=ny===1?0:Math.floor((y-y0)/dy),iz=Math.floor((top-z)/dz);
        check(ix>=0&&ix<nx&&iy>=0&&iy<ny&&iz>=0&&iz<nz&&(ny>1||y===0),"钻孔约束第 "+(i+1)+" 行坐标越界");
        fixedCells.push({channel:key,index:ix+nx*(iy+ny*iz),value});
      }
    }
    const job={slot,action:task==="batch"?"infer":task,batchCount:batch.length,plan,cfg,n,field,fixedCells,units:channels.map(k=>k==="grav"?"mGal → kg/m³":p.kind==="M"?"nT → A/m":"nT → SI"),crs:p.crs||"本地直角坐标"};
    if(split)job.plan={...plan,lineSplit:split.map((r,i)=>({...r,name:batch[i].line.lineName}))};
    if((split||task==="batch")&&batch.slice(1).some(item=>item.cfg.top!==top||
        JSON.stringify(item.cfg.air)!==JSON.stringify(cfg.air)||item.rows.some((r,i)=>r.z!==rows[i].z))){
      job.lineGeometry=1;
      for(const item of batch.slice(1)){
        data.push(item.cfg.top,...(item.cfg.air||Array(nx).fill(0)));
        for(const r of item.rows)data.push(r.z);
      }
    }
    if(plan.seismicInput){
      check(!volume&&plan.pinn&&!["batch","samples","generalize","hetero_batch"].includes(task),"地震输入仅用于单剖面无标签反演，禁止复用于盲测数据");
      job.seismic=await GWJoint.features(cfg);
      cfg.seismicFingerprint=job.seismic.fingerprint;
    }
    const tail=tensor?await tensorSnapshot(cfg,tensor.stations,tensor.observed):null;
    check(p===source,"工区已变更，请重新运行");
    // Keep the six observed blocks without retaining the sensitivity matrix.
    learningPending={source,job,batch,ftgObserved:tail?Array.from(tail.subarray(0,6*n)):null};
    try{
      const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");
      const fingerprint=await digest(new TextEncoder().encode(JSON.stringify([await digest(new Float64Array(data)),tail?await digest(tail):"",cfg,channels,fixedCells,field,job.units,job.crs,...(split?[job.plan.lineSplit]:[])])));
      // A replay gets its own storage slot. Object key order can change on a JSON round-trip.
      const canonical=(_,v)=>v&&typeof v==="object"&&!Array.isArray(v)
        ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v;
      const jobSha256=await digest(new TextEncoder().encode(JSON.stringify({...job,slot:undefined},canonical)));
      check(source===p,"测线已变更，请重新运行");
      if(expected&&expected!==fingerprint)throw Error("当前观测指纹与原记录不同，已中止。请在方案菜单选择「绑定当前资料」后再运行。");
      if(expectedJob&&expectedJob!==jobSha256)throw Error("训练任务摘要与原记录不同，已停止复训。请核对网络、参数和附加输入。");
      if(expectedJob&&["resume","tune"].includes(task)){
        check(replayStart?.sha256,"复训缺少起始检查点摘要");
        job.replayStart={kind:replayStart.kind,sha256:replayStart.sha256};
      }
      await learningFeedback({event:"grid",workspace:p.name,lineId:p.id,lineName:p.lineName,fingerprint,jobSha256,origin:[x0,y0,top],n,m,channels,limits:cfg.limits,units:job.units,crs:job.crs,field,grid:[dx,dy,dz]});
      await transferArchive("dlRun",{size:data.length*8+(tail?.byteLength||0),write(buf){const dest=new Float64Array(buf);dest.set(data);if(tail)dest.set(tail,data.length);}},JSON.stringify(job));
    }finally{learningPending=null;}
  }catch(e){await learningFeedback({event:"error",message:e.message});}
}
function learningResult(meta,data){
  const input=learningInputs.get(meta.ticket);if(!input)return;learningInputs.delete(meta.ticket);
  const {source,job:{cfg,slot,plan,n},batch}=input,m=cfg.nx*cfg.ny*cfg.nz;
  const vector=meta.outputMode==="mvi",surface=meta.outputMode==="interface";
  const slice=(off,count)=>Array.from(data.subarray(off,off+count));
  let index=0;
  const read=count=>Object.fromEntries(cfg.channels.map(k=>[k,Array.from(data.subarray(index,(index+=count)))]));
  for(const [i,item] of batch.entries()){
  const rows=item.rows;
  let values,components;
  if(vector){
    components=[0,1,2].map(j=>slice(index+j*m,m));index+=3*m;
    values={mag:components[0].map((v,j)=>Math.hypot(v,components[1][j],components[2][j]))};
  }else values=read(m);
  const predictions=read(n);
  let uncertainty=null,aleatoric=null;
  const extra={};
  const vectorStd=()=>Array.from({length:3},()=>{const values=slice(index,m);index+=m;return values;});
  if(!i){
    // Optional result blocks occur once before the first extra profile.
    if(meta.uncertainty){
      if(vector)extra.vectorMcStd=vectorStd();
      else uncertainty=read(m);
    }
    if(meta.aleatoricOffset!=null){
      if(surface){
        extra.interfaceStd=slice(index,cfg.nx*cfg.ny);
        index+=cfg.nx*cfg.ny;
      }
      else if(vector)extra.vectorAleatoricStd=vectorStd();
      else aleatoric=read(m);
    }
    if(meta.interfaceOffset!=null)index+=cfg.nx*cfg.ny;
    if(meta.ftgOffset!=null)index+=6*n;
  }
  const errors=Object.fromEntries(cfg.channels.map((k,i)=>[k,Math.sqrt(rows.reduce((s,r,j)=>s+(r[k]-predictions[k][j])**2,0)/n)]));
  const result={cfg,values,predictions,uncertainty,aleatoric,calibration:!i?meta.calibration||null:null,constraints:meta.constraints||null,errors,rows,history:meta.history?.length?meta.history:[meta.errors[0]],dl:{name:plan.name,epoch:meta.epoch,slot,
    trainingSeed:meta.trainingSeed??null,bestEpoch:meta.bestEpoch??null,lastEpoch:meta.lastEpoch??null,loadedEpoch:meta.loadedEpoch??null,
    device:meta.device??null,weightsSha256:meta.modelMeta?.weightsSha256??null,
    stoppedEarly:meta.stoppedEarly??null,optimizer:plan.optimizer||"adamw",scheduler:plan.scheduler||"none"}};
    if(meta.modelMeta?.lineMetrics?.[i])result.dl.lineMetric=meta.modelMeta.lineMetrics[i];
    if(components)result.components=components;
    if(!i&&surface)result.interfaceElevation=slice(meta.interfaceOffset,cfg.nx*cfg.ny);
    if(!i&&meta.ftgOffset!=null){
      result.ftgPredictions=slice(meta.ftgOffset,6*n);
      result.ftgObserved=input.ftgObserved;
    }
    if(item.cfg)result.cfg=item.cfg;
    Object.assign(result,extra);
    item.result=result;
  }
  learningSnapshots.set(slot,{source,batch,ticket:meta.ticket,seismic:cfg.seismicFingerprint});
  if(learningSnapshots.size>12)learningSnapshots.delete(learningSnapshots.keys().next().value);
}
