"use strict";
const GWJointCore=(()=>{
 const ref=typeof require==="function"?require("./reference"):GWReference;
 const trace=typeof require==="function"?require("./seismic-core"):GWTrace;
 const io=typeof require==="function"?require("./segy-export"):GWTraceIO;
 function align(index,state,line,channels,config){
   const n=index.traces.length;
   if(n<2||config.line!==line.id||config.hash!==index.hash)throw Error("绑定的测线或 SEG-Y 已变化");
   let reg;
   if(config.mode==="manual"){
     if(!Number.isFinite(config.start)||!Number.isFinite(config.step)||!config.step)throw Error("起始里程和有符号道距无效");
     reg={km:Array.from({length:n},(_,k)=>config.start+config.step*k),reverse:config.step<0,max:null};
   }else{
     const points=index.traces.map((_,k)=>{
       const r=io.edited(index,k,state.changes||[]);
       if(r.units!==1)throw Error("需使用投影长度坐标（units=1），或选择手工里程配准");
       return [r.x,r.y];
     });
     if(index.measurement===2)throw Error("英尺坐标请先换算为米或按已知里程配准");
     ref.metric(config.source);
     reg=ref.register(points,config.source,line,config.tolerance);
   }
   const km=reg.km;
   let lo=Math.min(km[0],km.at(-1)),hi=Math.max(km[0],km.at(-1));
   for(const rows of [line.terrain,...Object.values(channels)]){
     if(rows.length<2||rows.some(([x,y],i)=>!Number.isFinite(x+y)||i&&x<=rows[i-1][0]))throw Error("测点需按里程严格递增");
     lo=Math.max(lo,rows[0][0]);hi=Math.min(hi,rows.at(-1)[0]);
   }
   if(!(hi>lo))throw Error("测线没有共同覆盖区间");
   const opts=state.options||{};
   let model=null,datum=null,datumSurf=null,datumAt=null,datumMode="constant",datumRange=null;
   if(config.depth){
     if(!line.verticalDatum||line.verticalDatum!==config.datum||!config.datum.trim())throw Error("高程基准不一致或未声明，请先核对工区和地震基准");
     datumMode=opts.datumMode||"constant";
     if(!["constant","gradient","layers"].includes(opts.model)||!opts.velocity||(datumMode!=="table"&&datumMode!=="header"&&(typeof opts.datum!=="string"||!opts.datum.trim())))throw Error("请先在地震剖面确认速度模型和基准高程并写入工区");
     model=trace.velocity(opts.model,+opts.velocity,+opts.gradient,opts.layers);
     datumSurf=trace.datumSurface(datumMode,+opts.datum,{
       slope:+(opts.datumSlope??0),
       origin:+(opts.origin??0),
       table:opts.datumTable||"",
       field:opts.datumHeader||"recDatum",
       measurement:index.measurement
     });
     datumAt=(x,k)=>datumSurf.at(x,io.edited(index,k,state.changes||[]));
     // Verify all traces inside common overlap produce finite datum elevations (no silent extrapolation!).
     let dMin=Infinity,dMax=-Infinity;
     for(let k=0;k<n;k++){
       if(km[k]<lo||km[k]>hi)continue;
       const z=datumAt(km[k],k);
       if(!Number.isFinite(z))throw Error("第 "+(k+1)+" 道里程 "+km[k].toFixed(2)+" m 超出非常量基准表范围或缺少道头高程");
       dMin=Math.min(dMin,z);dMax=Math.max(dMax,z);
     }
     if(!Number.isFinite(dMin+dMax))throw Error("共同覆盖区间内没有有效的基准高程");
     datumRange=[dMin,dMax];
     datum=datumMode==="constant"?dMin:(dMin+dMax)/2;
   }
   const points=(state.points||[]).map(a=>{
     const x=km[a.k];
     if(Number.isFinite(x)&&(x<lo||x>hi))return null;
     const z=model?datumAt(x,a.k)-model.depth(a.t):null;
     if(!Number.isFinite(x)||!Number.isFinite(a.t)||model&&!Number.isFinite(z)||!(a.confidence>=0&&a.confidence<=1))
       throw Error("解释点无效，请检查道号、时间和置信度");
     return {...a,x,z};
   }).filter(Boolean);
   const order=Array.from({length:n},(_,k)=>reg.reverse?n-1-k:k).filter(k=>km[k]>=lo&&km[k]<=hi);
   if(!order.length)throw Error("共同覆盖区间内没有地震道");
   const nearest=x=>{
     let i=0,j=order.length-1;
     while(j-i>1){const m=(i+j)>>1;if(km[order[m]]<=x)i=m;else j=m}
     return order[Math.abs(x-km[order[i]])<=Math.abs(x-km[order[j]])?i:j];
   };
   return {...reg,lo,hi,nearest,model,datum,datumMode,datumRange,datumAt,datumDesc:datumSurf?datumSurf.describe():null,points};
 }
 function constraints(reg,segment,n){
   if(!reg.model)throw Error("时间域只能水平联动，请先启用并核对时深转换");
   const dx=(reg.hi-reg.lo)/n;
   const cells=Array.from({length:n},(_,i)=>({x:reg.lo+(i+.5)*dx,z:null,weight:0,fault:false}));
   const boundaries=new Set();
   for(const pt of reg.points){
     const k=Math.min(n-1,Math.floor((pt.x-reg.lo)/dx)),cell=cells[k];
     if(pt.kind==="断层"){
       boundaries.add(Math.round((pt.x-reg.lo)/dx));cell.fault=true;
     }else if(pt.segment===segment&&pt.confidence>0){
       if(cell.z!=null&&Math.abs(cell.z-pt.z)>dx)throw Error("第 "+(k+1)+" 格内解释高差超过格宽，请细分网格或分段");
       cell.z=((cell.z||0)*cell.weight+pt.z*pt.confidence)/(cell.weight+pt.confidence);
       cell.weight+=pt.confidence;
     }
   }
   for(const c of cells)c.weight=Math.min(1,c.weight);
   return {cells,dx,breaks:[...boundaries]};
 }
 function interpolate(rows,x){
   if(x<rows[0][0]||x>rows.at(-1)[0])return NaN;
   let a=0,b=rows.length-1;
   while(b-a>1){const m=(a+b)>>1;if(rows[m][0]<x)a=m;else b=m}
   const [x0,y0]=rows[a],[x1,y1]=rows[b];
   return y0+(y1-y0)*(x-x0)/(x1-x0);
 }
 return {align,constraints,interpolate};
})();
if(typeof module!=="undefined")module.exports=GWJointCore;
