"use strict";
let learningPending=null;
const learningSnapshots=new Map(),learningInputs=new Map();
const learningFeedback=feedback=>send("dlFeedback",{feedback});
async function learningRequest({type,plan,slot,task,ticket}){
  try{
    if(type==="ready"){
      learningSnapshots.clear();learningInputs.clear();
      return await learningFeedback({event:"ready",line:p.lineName,kind:p.kind,crs:p.crs||"本地直角坐标",
        gravity:processed.grav?.compatible,magnetic:processed.mag?.compatible,stations:p.survey3d?.length||0});
    }
    if(type==="push"){
      const snap=learningSnapshots.get(slot);
      check(snap?.ticket===ticket,'结果未同步，请稍后重试');
      check(snap&&snap.source===p,"工区或测线已变更，请重新推理");
      const id=crypto.randomUUID();
      change(q=>{
        const {lines,...record}=q;
        for(const [i,item] of snap.batch.entries()){
          const line=i===0?record:item.line;
          lines.push({...line,id:i===0?id:crypto.randomUUID(),lineName:"DL　"+item.result.dl.name+"　"+line.lineName,imaging:item.result});
        }
      },"已添加独立反演快照");
      activateLine(id);
      showCoverage=showDoi=showBounds=compareImage=false;
      if(snap.source.imaging)imageBase={id,result:snap.source.imaging};
      switchView("imaging");redrawAux();
      return await learningFeedback({event:"status",text:"已推回 "+snap.batch.length+" 条独立结果　"+p.lineName});
    }
    check(!learningPending,"已有任务运行中");
    const volume=plan.volume,old=mode;
    let rows,channels;
    try{
      mode=({grav:"g",mag:"m",both:"both"})[plan.target];
      check(mode,"请选择反演通道");
      rows=imagingInput(volume);channels=keys();
    }finally{mode=old;}
    const n=rows.length,{nx,nz,depth}=plan,ny=volume?plan.ny:1,m=nx*ny*nz;
    check([nx,nz,...(volume?[ny]:[])].every(v=>Number.isInteger(v)&&v>=4&&v<=256)&&m<=32768&&depth>0,"每轴 4–256 格，总体元 ≤ 32768，厚度须为正");
    check(n>=2&&n*m<=4000000,"测点不足或测点 × 体元超过 400 万，请减小网格");
    const [x0,x1]=limits(rows.map(r=>r.x)),[y0,y1]=limits(rows.map(r=>r.y)),[low,high]=limits(rows.map(r=>r.z));
    check(x1>x0&&(!volume||y1>y0),"测区覆盖不足");
    const dx=(x1-x0)/nx,dy=volume?(y1-y0)/ny:0,dz=depth/nz,top=plan.mask?high:low-1;
    const base=p.imaging,field=p.field.slice();
    if(volume)field[3]=0;
    const cfg={nx,ny,nz,dx,dy,dz,x0,y0,top,kind:p.kind,channels,solver:"dl",
      limits:base?.cfg.bounds||{grav:[-800,800],mag:p.kind==="M"?[-.2,.2]:[-.01,.01]}};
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
    if(task==="batch"){
      check(!volume&&!plan.prior,"批量模式仅支持无先验剖面");
      const candidates=p.lines.filter(l=>l.obs&&!l.imaging?.dl);
      check(candidates.length&&candidates.length<=31,"请先载入 1–31 条其他原始测线");
      for(const line of candidates){
        const values=processData(line),fail=line.lineName+" 与主测线几何、通道或单位不匹配";
        check(line.kind===p.kind&&line.crs===p.crs&&JSON.stringify(line.field)===JSON.stringify(p.field)&&
          JSON.stringify(line.terrain)===JSON.stringify(p.terrain)&&(line.height||0)===(p.height||0),fail);
        const sub=rows.map(r=>({x:r.x,y:r.y,z:r.z}));
        for(const k of ["grav","mag"]){
          if(channels.includes(k)){
            const s=values[k];
            check(s?.compatible&&s.rows[0][0]<=rows[0].x&&s.rows.at(-1)[0]>=rows.at(-1).x,fail);
            for(const r of sub)r[k]=interpolate(s.rows,r.x);
          }
          for(const r of sub)data.push(r[k]??0);
        }
        batch.push({line,rows:sub});
      }
    }
    const job={slot,action:task==="batch"?"infer":task,batchCount:batch.length,plan,cfg,n,field,units:channels.map(k=>k==="grav"?"mGal → kg/m³":p.kind==="M"?"nT → A/m":"nT → SI"),crs:p.crs||"本地直角坐标"};
    learningPending={source:p,job,batch};
    try{
      await learningFeedback({event:"grid",n,m,channels,limits:cfg.limits,units:job.units,crs:job.crs,field,grid:[dx,dy,dz]});
      await transferArchive("dlRun",{size:data.length*8,write(buf){new Float64Array(buf).set(data);}},JSON.stringify(job));
    }finally{learningPending=null;}
  }catch(e){await learningFeedback({event:"error",message:e.message});}
}
function learningResult(meta,data){
  const input=learningInputs.get(meta.ticket);if(!input)return;learningInputs.delete(meta.ticket);
  const {source,job:{cfg,slot,plan,n},batch}=input,m=cfg.nx*cfg.ny*cfg.nz;
  let index=0;
  const read=count=>Object.fromEntries(cfg.channels.map(k=>[k,Array.from(data.subarray(index,(index+=count)))]));
  for(const [i,item] of batch.entries()){
  const rows=item.rows;
  const values=read(m),predictions=read(n),uncertainty=!i&&meta.uncertainty?read(m):null;
  const errors=Object.fromEntries(cfg.channels.map((k,i)=>[k,Math.sqrt(rows.reduce((s,r,j)=>s+(r[k]-predictions[k][j])**2,0)/n)]));
  const result={cfg,values,predictions,uncertainty,errors,rows,history:meta.history?.length?meta.history:[meta.errors[0]],dl:{name:plan.name,epoch:meta.epoch,slot}};
    item.result=result;
  }
  learningSnapshots.set(slot,{source,batch,ticket:meta.ticket});
  if(learningSnapshots.size>12)learningSnapshots.delete(learningSnapshots.keys().next().value);
}
