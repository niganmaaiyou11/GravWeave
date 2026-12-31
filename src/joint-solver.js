"use strict";
// Independent column model. Fit column tops by coordinate search and bounded contrasts by least squares.
if(typeof importScripts==="function")importScripts("solver.js");
function fitSection(job,weight,fixed=false){
 const forward=typeof require==="function"?require("./solver").solveModel:solveModel;
 const {grid,observations,field,kind,cfg}=job,{cells,dx,breaks}=grid;
 const active=fixed||weight>0,mask=new Set(active?breaks:[]);
 const names=Object.keys(observations),n=cells.length;
 const values=cells.map((c,i)=>active&&c.weight?c.z:cfg.initial);
 if(!(cfg.floor<cfg.initial&&cfg.initial<cfg.ceiling)||cells.some(c=>c.weight&&(c.z<=cfg.floor||c.z>=cfg.ceiling)))throw Error("初始界面与解释点须在底界以上、最高允许界面以下");
 const limits=names.map(k=>cfg.bounds[k]);
 if(limits.some(([a,b])=>!Number.isFinite(a+b)||b<a))throw Error("物性上下限无效");
 const region=cells.map((c,i)=>active&&cfg.zoned&&breaks.some(k=>k>0&&k<=i)?1:0);
 const bounds=names.map((k,i)=>[limits[i],cfg.right?.[k]||limits[i]]);
 const response=(i,z)=>{
   const l=cells[i].x-dx/2,r=l+dx;
   const body={active:true,rho:1,M:1,chi:1,points:[[l,cfg.floor],[r,cfg.floor],[r,z],[l,z]]};
   return names.map(k=>{
     const o=observations[k];
     return forward({bodies:[body],field,kind},o.x,o.z)[k];
   });
 };
 const kernels=values.map((z,i)=>response(i,z));
 const scale=names.map(k=>Math.max(1e-10,observations[k].y.reduce((s,v)=>s+v*v,0)));
 const factors=names.map((k,j)=>bounds[j].map(([a,b])=>.5*(a+b)));
 function predict(j){
   const result=new Float64Array(observations[names[j]].y.length);
   for(let i=0;i<n;i++)for(let t=0;t<result.length;t++)result[t]+=kernels[i][j][t]*factors[j][region[i]];
   return result;
 }
 const pred=names.map((_,j)=>predict(j));
 function fitContrast(){
   names.forEach((key,j)=>{
     for(const zone of [0,1]){
       const y=observations[key].y,unit=new Float64Array(y.length);
       for(let i=0;i<n;i++)if(region[i]===zone)for(let t=0;t<unit.length;t++)unit[t]+=kernels[i][j][t];
       let a=0,b=0;
       for(let t=0;t<y.length;t++){a+=unit[t]*(y[t]-pred[j][t]);b+=unit[t]**2}
       if(!b)continue;
       const [lo,hi]=bounds[j][zone],old=factors[j][zone];
       const value=Math.min(hi,Math.max(lo,old+a/b));factors[j][zone]=value;
       for(let t=0;t<y.length;t++)pred[j][t]+=unit[t]*(value-old);
     }
   });
 }
 function cost(i,z,trial){
   let sum=0;
   names.forEach((k,j)=>{
     const y=observations[k].y;
     for(let t=0;t<y.length;t++)sum+=(pred[j][t]+(trial[j][t]-kernels[i][j][t])*factors[j][region[i]]-y[t])**2/scale[j];
   });
   if(i&&!mask.has(i))sum+=cfg.smooth*((z-values[i-1])/dx)**2/n;
   if(i+1<n&&!mask.has(i+1))sum+=cfg.smooth*((z-values[i+1])/dx)**2/n;
   if(cells[i].weight)sum+=weight*cells[i].weight*((z-cells[i].z)/cfg.sigma)**2/n;
   return sum;
 }
 for(let round=0;round<16;round++){
   fitContrast();
   const step=(cfg.ceiling-cfg.floor)/8*2**(-Math.floor(round/2));
   for(let u=0;u<n;u++){
     const i=round%2?n-1-u:u;
     if(fixed&&cells[i].weight)continue;
     let best=cost(i,values[i],kernels[i]),win=null;
     for(const z of [values[i]-step,values[i]+step]){
       if(z<=cfg.floor||z>=cfg.ceiling)continue;
       const trial=response(i,z),score=cost(i,z,trial);
       if(score<best){best=score;win={trial,z}}
     }
     if(!win)continue;
     pred.forEach((p,j)=>{for(let t=0;t<p.length;t++)p[t]+=(win.trial[j][t]-kernels[i][j][t])*factors[j][region[i]]});
     kernels[i]=win.trial;values[i]=win.z;
   }
 }
 fitContrast();
 const channels={};
 names.forEach((key,j)=>{
   const residual=observations[key].y.map((v,t)=>v-pred[j][t]);
   const rms=Math.sqrt(residual.reduce((s,x)=>s+x*x,0)/residual.length);
   if(!Number.isFinite(rms))throw Error("计算溢出，请检查物性与坐标");
   channels[key]={residual,rms,contrast:factors[j].slice(0,region.includes(1)?2:1)};
 });
 const picked=cells.filter(c=>c.weight).length;
 const deviation=picked?Math.sqrt(cells.reduce((s,c,i)=>s+(c.weight?(c.z-values[i])**2:0),0)/picked):null;
 return {weight,fixed,channels,values,deviation};
}
if(typeof module!=="undefined")module.exports=fitSection;
else self.onmessage=({data})=>{
 try{
   const {cfg}=data;
   const result=data.independent?[0,cfg.smooth,2*cfg.smooth].map(smooth=>{
     const fit=fitSection({...data,cfg:{...cfg,smooth}},0);
     return {...fit,smooth};
   }):[fitSection(data,0),fitSection(data,0,false),fitSection(data,cfg.weight,cfg.fixed),fitSection(data,cfg.weight*2)];
   self.postMessage({result});
 }catch(e){self.postMessage({error:e.message})}
};
