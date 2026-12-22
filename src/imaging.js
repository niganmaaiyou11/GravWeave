"use strict";
// 数据按每个物理场的 RMS 归一化。未知量按各自的特征物性归一化。
// 空间正则项使用前向差分，交叉梯度使用各坐标平面上 2x2 子式的平方和。
function solveImage(cfg, rows, kernels) {
  const {nx,ny,nz,dx,dy,dz,smooth,coupling,focus,iterations}=cfg;
  const size=nx*ny*nz;
  const channels=cfg.channels.map(key=>{
    const data=Float64Array.from(rows,r=>r[key]);
    const rms=Math.sqrt(data.reduce((s,v)=>s+v*v,0)/data.length)||1;
    const columnScale=key==="grav"?500:cfg.kind==="M"?.1:.005;
    const G=kernels[key];
    const weights=Float64Array.from({length:size},(_,i)=>
      columnScale*(1+Math.floor(i/(nx*ny))/nz)**cfg.depthWeight);
    for(let i=0;i<G.length;i++)G[i]*=weights[i%size]/rms;
    const estimate=new Float64Array(size);
    const gradient=new Float64Array(size);
    return {data,rms,G,key,weights,estimate,gradient,columnScale};
  });
  const neighbours=[];
  const pairs=[];
  const cellScale=Math.min(dx,ny===1?Infinity:dy,dz);
  for(let i=0;i<size;i++){
    const links=[];
    if(i%nx<nx-1)links.push([i+1,cellScale/dx]);
    if(Math.floor(i/nx)%ny<ny-1)links.push([i+nx,cellScale/dy]);
    if(i+nx*ny<size)links.push([i+nx*ny,cellScale/dz]);
    for(const [j,a] of links){
      neighbours.push([i,j,a]);
      for(const [k,b] of links)if(k>j)pairs.push([i,j,k,a*b]);
    }
  }
  function evaluate(vectors,needGradient){
    let cost=0;
    const errors={};
    channels.forEach(({G,gradient,key,data,rms,weights,columnScale},m)=>{
      const x=vectors[m];
      if(needGradient)gradient.fill(0);
      let ss=0;
      for(let i=0;i<rows.length;i++){
        const start=i*size;
        let error=-data[i]/rms;
        for(let j=0;j<size;j++)error+=G[start+j]*x[j];
        ss+=error*error;
        if(needGradient)for(let j=0;j<size;j++)gradient[j]+=G[start+j]*error/rows.length;
      }
      cost+=ss/rows.length;
      errors[key]=rms*Math.sqrt(ss/rows.length);
      for(let i=0;i<size;i++){
        cost+=smooth*.05*x[i]*x[i]/size;
        if(needGradient)gradient[i]+=smooth*.05*x[i]/size;
      }
      for(const [i,j,a] of neighbours){
        const diff=(x[j]*weights[j]-x[i]*weights[i])*a/columnScale;
        const penalty=focus?Math.sqrt(.01+diff*diff):1;
        cost+=smooth*(focus?2*(penalty-.1):diff*diff)/size;
        if(needGradient){
          const q=smooth*diff*a/(size*columnScale*penalty);
          gradient[i]-=q*weights[i];gradient[j]+=q*weights[j];
        }
      }
    });
    if(channels.length===2&&coupling>0){
      const norm=channels.map(c=>c.weights.map(w=>w/c.columnScale));
      const [a,b]=vectors.map((x,i)=>x.map((v,j)=>v*norm[i][j]));
      const [ga,gb]=channels.map(c=>c.gradient);
      for(const [i,j,k,s] of pairs){
        const ax=a[j]-a[i],ay=a[k]-a[i],bx=b[j]-b[i],by=b[k]-b[i];
        const det=ax*by-ay*bx;
        const q=coupling*det*s*s/size;
        cost+=q*det;
        if(needGradient){
          ga[j]+=q*by*norm[0][j];ga[k]-=q*bx*norm[0][k];ga[i]+=q*(bx-by)*norm[0][i];
          gb[j]-=q*ay*norm[1][j];gb[k]+=q*ax*norm[1][k];gb[i]+=q*(ay-ax)*norm[1][i];
        }
      }
    }
    return {cost:cost/2,errors};
  }
  let current=channels.map(c=>c.estimate);
  let step=1;
  const history=[];
  for(let i=0;i<=iterations;i++){
    const metrics=evaluate(current,true);
    if(!Number.isFinite(metrics.cost))throw Error("目标函数溢出，请检查参数和输入单位");
    history.push(metrics.cost);
    if(i===iterations)break;
    let accepted=false;
    for(let attempt=0;attempt<35;attempt++){
      const next=current.map((x,k)=>x.map((v,j)=>v-step*channels[k].gradient[j]));
      if(evaluate(next,false).cost<metrics.cost){
        current=next;step*=1.35;accepted=true;break;
      }
      step*=.5;
    }
    if(!accepted)break;
    if(i%3===0)postMessage({progress:i+1,cost:metrics.cost});
  }
  const values={},predictions={};
  channels.forEach(({key,weights,G,rms},k)=>{
    values[key]=Array.from(current[k],(v,j)=>v*weights[j]);
    predictions[key]=rows.map((row,i)=>{
      let y=0;
      for(let j=0;j<size;j++)y+=G[i*size+j]*current[k][j];
      return y*rms;
    });
  });
  return {cfg,values,history,errors:evaluate(current,false).errors,predictions,rows};
}
self.onmessage=({data})=>{
  try { postMessage({result:solveImage(data.cfg,data.rows,data.kernels)}); }
  catch(error){postMessage({error:error.message});}
};
