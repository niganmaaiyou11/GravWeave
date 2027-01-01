"use strict";
// Components are gD, NN, NE, ND, EE, ED and DD. Stations use north, east, up.
const tensorComponents=[0,2,3,4,5,6,7];
const tensorLabels=["gD_mGal","GNN_E","GNE_E","GND_E","GEE_E","GED_E","GDD_E"];
function tensorCell(cfg,i){
  const {nx,ny,x0,y0,top,dx,dy,dz}=cfg;
  const n=x0+i%nx*dx,e=y0+Math.floor(i/nx)%ny*dy,z=top-Math.floor(i/(nx*ny))*dz;
  const vertices=[];
  for(const up of [z-dz,z])vertices.push([e,n,up],[e+dy,n,up],[e+dy,n+dx,up],[e,n+dx,up]);
  const faces=[[0,2,1],[0,3,2],[4,5,6],[4,6,7]];
  for(let a=0;a<4;a++){
    const b=(a+1)%4;
    faces.push([a,b,b+4],[a,b+4,a+4]);
  }
  return {vertices,faces,rho:1,mag:[0,0,0]};
}
function tensorOperator(cfg,stations,progress=()=>{}){
  const {nx,ny,nz,air,sigma}=cfg,m=nx*ny*nz,n=stations.length;
  if(!n||n>20000||m>32768||!sigma||sigma.length!==7||!sigma.every(s=>s>0&&Number.isFinite(s)))
    throw Error("无效的 FTG 规模或标准差");
  const indices=[];
  for(let i=0;i<m;i++)if(!air||Math.floor(i/(nx*ny))>=air[i%(nx*ny)])indices.push(i);
  if(!indices.length||indices.length*n>1000000)throw Error("需有非空气体元，有效体元 × 测点不得超过 100 万");
  const forward=typeof module==="undefined"?polyForward:require("./polyhedron").polyForward;
  const columns=indices.map((i,j)=>{
    if(j%16===0)progress("计算七分量响应 "+j+" / "+indices.length);
    const a=new Float64Array(n*7);
    const response=forward([tensorCell(cfg,i)],stations,90,0);
    for(let t=0;t<n;t++)for(let k=0;k<7;k++)a[t*7+k]=response[t][tensorComponents[k]]/sigma[k];
    return a;
  });
  return {indices,columns,
    apply(x){
      const y=new Float64Array(7*n);
      for(let j=0;j<columns.length;j++){
        const a=columns[j],v=x[j];
        for(let k=0;k<y.length;k++)y[k]+=v*a[k];
      }
      return y;
    },
    transpose(y){
      return Float64Array.from(columns,a=>{
        let sum=0;
        for(let k=0;k<y.length;k++)sum+=y[k]*a[k];
        return sum;
      });
    }};
}
function invertTensor(cfg,stations,observed,progress=()=>{}){
  const {sigma,alpha,nx,ny,nz,iterations,tolerance}=cfg;
  const op=tensorOperator(cfg,stations,progress);
  const target=Float64Array.from(observed.flatMap(row=>tensorComponents.map((k,i)=>row[k]/sigma[i])));
  if(target.length!==stations.length*7||!target.every(Number.isFinite))throw Error("观测矩阵无效");
  const norm=a=>a.reduce((s,v)=>s+v*v,0);
  const model=new Float64Array(op.indices.length),residual=target.slice(),dir=op.transpose(residual);
  const initial=norm(dir),history=[norm(target)];
  let gg=initial;
  for(let it=0;it<iterations&&gg>initial*tolerance*tolerance;it++){
    const projected=op.apply(dir),denom=norm(projected)+alpha*norm(dir);
    if(!Number.isFinite(denom)||denom<=0)throw Error("数值溢出，请核对标准差和正则参数");
    const step=gg/denom;
    if(!Number.isFinite(step))throw Error("数值溢出，请核对标准差和正则参数");
    for(let j=0;j<model.length;j++)model[j]+=step*dir[j];
    for(let i=0;i<residual.length;i++)residual[i]-=step*projected[i];
    const grad=op.transpose(residual);
    for(let j=0;j<model.length;j++)grad[j]-=alpha*model[j];
    const next=norm(grad),obj=norm(residual)+alpha*norm(model);
    if(!Number.isFinite(next)||!Number.isFinite(obj))throw Error("数值溢出，请核对标准差和正则参数");
    for(let j=0;j<model.length;j++)dir[j]=grad[j]+next/gg*dir[j];
    gg=next;
    history.push(obj);
    if(it%5===0)progress("FTG 迭代 "+(it+1)+" / "+iterations);
  }
  if(!model.every(Number.isFinite)||!history.every(Number.isFinite)||!Number.isFinite(gg))
    throw Error("数值溢出，请核对标准差和正则参数");
  const values=new Array(nx*ny*nz).fill(0);
  op.indices.forEach((i,j)=>values[i]=model[j]);
  const fitted=op.apply(model),rows=stations.map((s,i)=>({...s,grav:observed[i][0]}));
  const table=observed.map((row,i)=>tensorComponents.map((k,j)=>[row[k],fitted[i*7+j]*sigma[j]]));
  const rms=sigma.map((_,k)=>Math.sqrt(table.reduce((sum,r)=>sum+(r[k][0]-r[k][1])**2,0)/rows.length));
  return {cfg,rows,values:{grav:values},predictions:{grav:table.map(r=>r[0][1])},history,errors:{grav:rms[0]},
    tensor:{rms,table,converged:gg<=initial*tolerance*tolerance,relative:initial?Math.sqrt(gg/initial):0}};
}
// Component-major blocks match the training engine: [6,n] followed by [6,n,m].
function learningTensorTail(cfg,stations,observed,progress=()=>{}){
  const n=stations.length,m=cfg.nx*cfg.ny*cfg.nz;
  if(!n||n>20000||n*m*6>4000000||observed.length!==n)throw Error("FTG 数据规模超限");
  const out=new Float64Array(6*n*(1+m));
  const op=tensorOperator({...cfg,sigma:Array(7).fill(1)},stations,progress);
  for(let t=0;t<n;t++)for(let k=0;k<6;k++)out[k*n+t]=observed[t][k+2];
  op.indices.forEach((i,j)=>{
    const col=op.columns[j];
    for(let t=0;t<n;t++)for(let k=0;k<6;k++)out[6*n+(k*n+t)*m+i]=col[7*t+k+1];
  });
  if(!out.every(Number.isFinite))throw Error("FTG 数值无效");
  return out;
}
if(typeof module!=="undefined")module.exports={tensorCell,tensorOperator,invertTensor,learningTensorTail};
else if(typeof document==="undefined"){
  importScripts("polyhedron.js");
  self.onmessage=({data})=>{
    try{
      if(data.training){
        const tail=learningTensorTail(data.cfg,data.stations,data.observed,progress=>postMessage({progress}));
        postMessage({tail},[tail.buffer]);return;
      }
      const result=invertTensor(data.cfg,data.stations,data.observed,progress=>postMessage({progress}));
      postMessage({result});
    }catch(e){postMessage({error:e.message});}
  };
}
async function tensorVolumeWizard(){
  const source=p,file=await send("open",{ext:"csv"});
  if(!file)return;
  check(source===p,"工区已切换");
  const {stations,observed}=parseTensor(file.text);
  const [x0,x1]=limits(stations.map(r=>r.x)),[y0,y1]=limits(stations.map(r=>r.y));
  const [minZ]=limits(stations.map(r=>r.z));
  check(x1>x0&&y1>y0,"三维反演需要平面测网");
  fieldsDialog("重力梯度体元反演",[
    ["北向格数",6],["东向格数",6],["垂向格数",4],["顶面高程 m",minZ-1],["总厚度 m",Math.max(x1-x0,y1-y0)/2],
    ["地形","flat",[["flat","水平顶面"],["dem","独立 DEM 掩膜"]]],
    ["零参考正则 α",1e-6],["迭代上限",150],["相对正规残差",1e-7],
    ...tensorLabels.map((s,i)=>[s+" 标准差",i?1:.01])
  ],([nx,ny,nz,top,depth,surface,alpha,iterations,tolerance,...sigma])=>{
    check(p===source&&!imageProcess,"输入已改变或有计算尚未完成");
    check([nx,ny,nz].every(k=>Number.isInteger(k)&&k>=2&&k<=128)&&nx*ny*nz<=32768,"每轴 2–128 格，总体元不超过 32768");
    check(alpha>0&&depth>0&&tolerance>0&&tolerance<1&&Number.isInteger(iterations)&&iterations>0&&iterations<=1000&&sigma.every(v=>v>0),"检查正则、标准差、厚度、阈值和迭代次数");
    const cfg={nx,ny,nz,top,x0,y0,dx:(x1-x0)/nx,dy:(y1-y0)/ny,dz:depth/nz,
      kind:p.kind,solver:"ftg",channels:["grav"],sigma,alpha,iterations,tolerance};
    if(surface==="dem")Object.assign(cfg,volumeMask(cfg,requireDemCrs(p.dem3d),stations));
    else check(top<minZ,"顶面须低于全部测点");
    const worker=imageProcess=new Worker("tensor.js");
    switchView("imaging");
    const fail=msg=>{if(worker===imageProcess){stopImage();toast(msg);}};
    worker.onerror=e=>fail(e.message||"体元反演线程异常");
    worker.onmessage=({data})=>{
      if(worker!==imageProcess)return;
      if(source!==p)return fail("工区已变更，未采用本次结果");
      if(data.error)return fail(data.error);
      if(data.progress){$("imageStatus").textContent=data.progress;return;}
      stopImage();showCoverage=showDoi=showBounds=compareImage=false;
      change(q=>{q.imaging=data.result;saveInversion(q,imageHistory(data.result));},"重力梯度体元反演完成");
      redrawAux();
      if(!data.result.tensor.converged)toast("达到迭代上限，未收敛");
    };
    worker.postMessage({cfg,stations,observed});
  },"开始反演");
  $("dialogBody").insertAdjacentHTML("beforeend","<p>采用多面体导出的 11 列 CSV，磁异常列不参与拟合。梯度按北、东、下排列，权重为各标准差的倒数。有效体元 × 测点 ≤ 100 万。将替换当前线成像，请先保存原方案。</p>");
}
function tensorCsv(s){
  const header=["E_m","N_m","elevation_m",...tensorLabels.flatMap(k=>[k,k+"_predicted",k+"_residual"])];
  const rows=s.tensor.table.map((r,i)=>[s.rows[i].y,s.rows[i].x,s.rows[i].z,...r.flatMap(([a,b])=>[a,b,a-b])].join(","));
  return exportText("ftg-fit",[header.join(","),...rows].join("\r\n"));
}
