"use strict";
const GWTrace=(()=>{
 const FFT=typeof require==="function"?require("fft.js"):ContinuationFFT;
 function spectrum(x,dt,window="hann"){
   const n=x.length;
   if(n<4||!(dt>0))throw Error("频谱至少需要四个有效样点");
   const N=2**Math.ceil(Math.log2(n)),fft=new FFT(N),a=new Float64Array(N),z=fft.createComplexArray();
   let sum=0;
   for(let i=0;i<n;i++){
     const weight=window==="hann"?.5-.5*Math.cos(2*Math.PI*i/(n-1)):1;
     sum+=weight;a[i]=x[i]*weight;
   }
   fft.realTransform(z,a);
   return Array.from({length:N/2+1},(_,k)=>[k*1e6/(N*dt),Math.hypot(z[2*k],z[2*k+1])*(k&&k<N/2?2:1)/sum,Math.atan2(z[2*k+1],z[2*k])]);
 }
 function filter(x,dt,lo,hi,notch){
   if(x.length<4||!(lo>0&&hi>lo&&hi<5e5/dt))throw Error("频带须位于 0 与奈奎斯特频率之间，且道长至少为 4");
   const n=x.length,N=2**Math.ceil(Math.log2(n*2)),pad=Math.floor((N-n)/2);
   const fft=new FFT(N),a=new Float64Array(N),z=fft.createComplexArray(),out=fft.createComplexArray();
   for(let j=0;j<N;j++){
     const i=(j-pad+2*n)%(2*n);
     a[j]=x[i<n?i:2*n-i-1];
   }
   fft.realTransform(z,a);
   for(let k=0;k<=N/2;k++){
     const f=k*1e6/(dt*N),gain=1/Math.sqrt((1+(lo/f)**8)*(1+(f/hi)**8));
     const v=notch?1-1/Math.sqrt(1+Math.abs((2*f-lo-hi)/(hi-lo))**8):gain;
     z[2*k]*=v;z[2*k+1]*=v;
   }
   fft.completeSpectrum(z);fft.inverseTransform(out,z);
   for(let i=0;i<n;i++)x[i]=out[(pad+i)*2];
 }
 function process(raw,r,chain){
   const x=Float64Array.from(raw),n=x.length;
   for(const {op,a,b,enabled} of chain){
     if(!enabled)continue;
     if(!Number.isFinite(a)||!Number.isFinite(b))throw Error("处理参数无效");
     if(op==="dc"||op==="trend"){
       const mean=x.reduce((s,y)=>s+y,0)/n,c=(n-1)/2;
       const slope=op==="trend"&&n>1?x.reduce((s,y,i)=>s+y*(i-c),0)*12/(n*(n*n-1)):0;
       for(let i=0;i<n;i++)x[i]-=mean+slope*(i-c);
     }else if(op==="agc"){
       if(a<=0)throw Error("AGC 窗长必须大于零");
       const half=Math.round(500*a/r.interval),s=new Float64Array(n+1);
       for(let i=0;i<n;i++)s[i+1]=s[i]+x[i]**2;
       for(let i=0;i<n;i++){
         const l=Math.max(0,i-half),h=Math.min(n,i+half+1);
         x[i]/=Math.sqrt((s[h]-s[l])/(h-l))||1;
       }
     }else if(op==="gain"){
       if(a<0||a>6)throw Error("时间增益指数范围为 0–6");
       for(let i=0;i<n;i++)x[i]*=Math.max(.001,(r.delay+i*r.interval/1000)/1000)**a;
     }else if(op==="band"||op==="notch")filter(x,r.interval,a,b,op==="notch");
     else throw Error("未知处理步骤");
   }
   if(!x.every(Number.isFinite))throw Error("处理结果溢出");
   return x;
 }
 // Interval velocity in m/s. Layer boundaries are two-way milliseconds.
 function velocity(kind,v,g,layers){
   if(!(v>0&&Number.isFinite(v))||!Number.isFinite(g))throw Error("速度或梯度无效");
   if(kind==="gradient"&&g!==0)return {depth:t=>v*Math.expm1(g*t/2000)/g,time:d=>2000*Math.log1p(g*d/v)/g};
   const segments=[{t:0,d:0,v}];
   if(kind==="layers")for(const pair of layers.split(",")){
     const [t,s]=pair.split(":").map(Number),prev=segments.at(-1);
     if(!(t>prev.t&&s>0&&Number.isFinite(t+s)))throw Error("界面时间须递增，速度须为正");
     segments.push({t,d:prev.d+(t-prev.t)*prev.v/2000,v:s});
   }
   segments.reverse();
   return {depth:t=>{const a=segments.find(l=>t>=l.t)||segments.at(-1);return a.d+(t-a.t)*a.v/2000},
     time:d=>{const a=segments.find(l=>d>=l.d)||segments.at(-1);return a.t+(d-a.d)*2000/a.v}};
 }
 // Non-constant vertical datum conversion (m, positive upward).
 // Supports: constant, linear (slope wrt origin), table ("x1:z1, x2:z2, ..."), and SEG-Y trace header fields.
 function parseDatumTable(text){
   if(typeof text!=="string"||!text.trim())throw Error("分段基准表不能为空，格式：里程:高程, ...");
   const rows=text.trim().split(/\r?\n/);
   if(/^x_m\s*,\s*datum_m$/i.test(rows[0])){
     text=rows.slice(1).map(row=>{
       const fields=row.split(",").map(s=>s.trim());
       if(fields.length!==2||!fields.every(v=>v&&Number.isFinite(Number(v))))throw Error("基准 CSV 每行应有里程、高程两个数值");
       return fields.join(":");
     }).join(",");
   }
   const pts=text.split(/[,;，；\n]+/).map(s=>s.trim()).filter(Boolean).map(pair=>{
     const parts=pair.split(/[:\s]+/).filter(Boolean);
     if(parts.length!==2)throw Error("分段基准表格式无效，请使用 里程:高程");
     const x=Number(parts[0]),z=Number(parts[1]);
     if(!Number.isFinite(x+z))throw Error("分段基准表含非有限数值");
     return [x,z];
   });
   if(pts.length<2)throw Error("分段基准表至少需要两个控制点");
   for(let i=1;i<pts.length;i++)if(pts[i][0]<=pts[i-1][0])throw Error("分段基准表里程须严格递增");
   return pts;
 }
 function datumStaticShift(zDatum,zRef,vRep){
   if(!Number.isFinite(zDatum+zRef+vRep)||!(vRep>0))throw Error("静校正参数无效：替代速度须为正");
   return 2000*(zDatum-zRef)/vRep;
 }
 const headerDatumFields=["recDatum","srcDatum","recElev","srcElev","avgElev"];
 function datumSurface(mode="constant",base=0,extra={}){
   const kind=mode||"constant";
   if(kind==="constant"){
     const z0=Number(base);
     if(!Number.isFinite(z0))throw Error("基准高程无效");
     return {mode:kind,at:()=>z0,describe:()=>z0.toFixed(2)+" m"};
   }
   if(kind==="linear"){
     const z0=Number(base),slope=Number(extra.slope??0),x0=Number(extra.origin??0);
     if(!Number.isFinite(z0+slope+x0))throw Error("线性基准参数无效");
     return {
       mode:kind,
       at:x=>{if(!Number.isFinite(x))throw Error("测线里程无效");return z0+slope*(x-x0)},
       describe:()=>"线性 "+z0.toFixed(2)+" + "+slope+"·(x-"+x0+") m"
     };
   }
   if(kind==="table"){
     const pts=Array.isArray(extra.points)?extra.points:parseDatumTable(extra.table);
     const lo=pts[0][0],hi=pts.at(-1)[0];
     return {
       mode:kind,lo,hi,points:pts,
       at:x=>{
         if(!Number.isFinite(x)||x<lo||x>hi)return NaN;
         let a=0,b=pts.length-1;
         while(b-a>1){const m=(a+b)>>1;if(pts[m][0]<=x)a=m;else b=m}
         const [x0,z0]=pts[a],[x1,z1]=pts[b];
         return z0+(z1-z0)*(x-x0)/(x1-x0);
       },
       describe:()=>"分段表 "+pts.length+" 点 ["+lo+"–"+hi+" m]"
     };
   }
   if(kind==="header"){
     const field=extra.field||"recDatum";
     if(!headerDatumFields.includes(field))throw Error("不支持的道头基准字段："+field);
     if(extra.measurement===2)throw Error("英尺单位的道头高程请先换算为米或改用分段基准表");
     return {
       mode:kind,field,
       at:(_x,row)=>{
         if(!row)throw Error("缺少道头记录，无法读取基准高程");
         const val=field==="avgElev"?0.5*(Number(row.recElev)+Number(row.srcElev)):Number(row[field]);
         if(!Number.isFinite(val))throw Error("道头基准字段 "+field+" 缺失或无效");
         return val;
       },
       describe:()=>"道头 "+field+" (m)"
     };
   }
   throw Error("未知基准模式："+kind);
 }
 function at(x,i){
   if(!Number.isFinite(i)||i<0||i>x.length-1)return NaN;
   const j=Math.floor(i);
   return x[j]+(i-j)*((x[j+1]??x[j])-x[j]);
 }
 function snap(x,i,mode,radius=6){
   if(mode==="free")return i;
   let best=null;
   for(let k=Math.max(0,Math.floor(i-radius));k<=Math.min(x.length-2,i+radius);k++){
     let j=k;
     if(mode==="zero"){
       if(x[k]*x[k+1]>0||x[k]===x[k+1])continue;
       j-=x[k]/(x[k+1]-x[k]);
     }else if(!k||(mode==="peak"?!(x[k]>x[k-1]&&x[k]>=x[k+1]):!(x[k]<x[k-1]&&x[k]<=x[k+1])))continue;
     if(best===null||Math.abs(j-i)<Math.abs(best-i))best=j;
   }
   return best;
 }
 return {process,spectrum,velocity,datumSurface,parseDatumTable,datumStaticShift,headerDatumFields,at,snap};
})();
if(typeof module!=="undefined")module.exports=GWTrace;
