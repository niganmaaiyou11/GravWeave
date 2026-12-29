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
 return {process,spectrum,velocity,at,snap};
})();
if(typeof module!=="undefined")module.exports=GWTrace;
