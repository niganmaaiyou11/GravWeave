"use strict";
const Continuation=(()=>{
  // Natural cubic spline on a strictly increasing, possibly irregular line.
  function spline(rows){
    const n=rows.length,a=new Float64Array(n),b=new Float64Array(n);
    for(let i=1;i<n-1;i++){
      const [x,y]=rows[i],l=x-rows[i-1][0],r=rows[i+1][0]-x;
      if(!(l>0&&r>0))throw Error("样点距离须严格递增");
      const den=2*(l+r)-l*a[i-1];
      a[i]=r/den;
      b[i]=(6*((rows[i+1][1]-y)/r-(y-rows[i-1][1])/l)-l*b[i-1])/den;
    }
    for(let i=n-2;i>0;i--)b[i]-=a[i]*b[i+1];
    let i=0;
    return x=>{
      while(i<n-2&&x>rows[i+1][0])i++;
      while(i&&x<rows[i][0])i--;
      const h=rows[i+1][0]-rows[i][0],t=(x-rows[i][0])/h,u=1-t;
      return u*rows[i][1]+t*rows[i+1][1]+h*h*((u*u*u-u)*b[i]+(t*t*t-t)*b[i+1])/6;
    };
  }
  // Odd reflection preserves the end slope. Both tails taper to the same level.
  function extend(n,m,get,set){
    const left=Math.floor((m-n)/2),width=Math.min(left,n-1);
    const base=(get(0)+get(n-1))/2;
    for(let j=0;j<m;j++){
      const i=j-left;
      if(i>=0&&i<n)continue;
      const edge=i<0?0:n-1,d=Math.abs(i-edge);
      set(j,d>=width?base:base+(2*get(edge)-get(2*edge-i)-base)*(.5+.5*Math.cos(Math.PI*d/width)));
    }
  }
  function choose(mode,alpha,visit,info={}){
    if(!mode||mode==="manual"){
      if(!Number.isFinite(alpha)||alpha<1e-8||alpha>1)throw Error("阻尼 α 应在 1e-8 到 1 之间");
      return alpha;
    }
    if(!["gcv","curve"].includes(mode))throw Error("未知阻尼选择方式");
    // Log bins limit work for large 2D grids. Exclude the preserved DC term.
    const power=new Float64Array(2049),counts=new Float64Array(2049);
    visit((kd,p,w=1)=>{
      if(!kd)return;
      const j=Math.min(2048,Math.round(kd*128));
      counts[j]+=w;power[j]+=p*w;
    });
    const path=[];
    for(let i=0;i<=32;i++){
      const alpha=10**(-8+i/4);
      let residual=0,norm=0,trace=0;
      for(let j=0;j<counts.length;j++)if(counts[j]){
        const a=Math.exp(-j/128),gain=(1+alpha)*a/(a*a+alpha),err=1-a*gain;
        residual+=power[j]*err*err;norm+=power[j]*gain*gain;trace+=counts[j]*err;
      }
      if(!(Number.isFinite(residual)&&Number.isFinite(norm)&&Number.isFinite(trace)&&residual>0&&norm>0&&trace>0)){info.fallback=true;return .0025;}
      const score=residual/(trace*trace);
      if(!Number.isFinite(score)){info.fallback=true;return .0025;}
      path.push({alpha,x:Math.log(residual),y:Math.log(norm),score});
    }
    if(mode==="gcv")return path.reduce((a,b)=>a.score<=b.score?a:b).alpha;
    let best=0,selected=.0025;
    for(let i=1;i<path.length-1;i++){
      const [a,b,c]=path.slice(i-1,i+2),u=b.x-a.x,v=b.y-a.y,s=c.x-b.x,t=c.y-b.y;
      const curvature=2*(u*t-v*s)/(Math.hypot(u,v)*Math.hypot(s,t)*Math.hypot(u+s,v+t));
      if(curvature>best){best=curvature;selected=b.alpha;}
    }
    if(!best)info.fallback=true;
    return selected;
  }
  const maxStations=4096;
  // Long lines use a bounded source-space normal system. Positive damping
  // makes it SPD. Check the residual against the original operator afterwards.
  function direct(A,B,r,lambda,beta,progress){
    const m=A[0].length,L=Array.from({length:m},()=>new Float64Array(m));
    const rhs=new Float64Array(m);
    for(let i=0;i<A.length;i++){
      if(progress&&i%64===0)progress(Math.floor(90*i/A.length));
      const a=A[i],b=beta?B[i]:null;
      for(let j=0;j<m;j++){
        const row=L[j],v=a[j],u=beta?beta*b[j]:0;
        rhs[j]+=v*r[i];
        if(beta)for(let k=0;k<=j;k++)row[k]+=v*a[k]+u*b[k];
        else for(let k=0;k<=j;k++)row[k]+=v*a[k];
      }
    }
    for(let j=0;j<m;j++){
      const row=L[j];
      for(let k=0;k<=j;k++){
        let v=row[k];
        for(let h=0;h<k;h++)v-=row[h]*L[k][h];
        if(k===j){
          if(!(v+lambda>0))throw Error("等效源方程病态，请增大阻尼");
          row[j]=Math.sqrt(v+lambda);
        }else row[k]=v/L[k][k];
      }
      for(let k=0;k<j;k++)rhs[j]-=row[k]*rhs[k];
      rhs[j]/=row[j];
    }
    for(let j=m-1;j>=0;j--){
      for(let k=j+1;k<m;k++)rhs[j]-=L[k][j]*rhs[k];
      rhs[j]/=L[j][j];
    }
    return rhs;
  }
  // Fit a layer of 2D Poisson kernels below the survey using damped CGLS.
  function solve(rows,heights,target,alpha,info,shift=0,beta=0,progress,factor=2,hold=null){
    const draped=shift!==0;
    if(!Number.isFinite(shift)||!Number.isFinite(beta)||beta<0||beta>1)throw Error("延拓距离或阻尼无效");
    if(heights.length!==rows.length||!heights.every(Number.isFinite))throw Error("缺少测点高程");
    if(!rows.every(([x,y],i)=>Number.isFinite(x)&&Number.isFinite(y)&&(!i||x>rows[i-1][0])))
      throw Error("测值须有限，测点距离须严格递增");
    if(!draped&&beta)throw Error("目标场阻尼仅适用于沿地形延拓");
    const n=rows.length;
    if(n<4||n>maxStations)throw Error("沿地形延拓和曲面归算支持 4–"+maxStations+" 点");
    if(!draped&&(!Number.isFinite(target)||target<Math.max(...heights)))throw Error("目标高程不得低于最高观测点");
    if(!Number.isFinite(alpha)||alpha<1e-8||alpha>1)throw Error("归算阻尼须在 1e-8 至 1 之间");
    const dx=(rows.at(-1)[0]-rows[0][0])/(n-1);
    const m=Math.min(n,384),span=(rows.at(-1)[0]-rows[0][0])/(m-1);
    if(!Number.isFinite(factor)||factor<.5||factor>16)throw Error("源深系数须在 0.5 至 16 之间");
    const depth=factor*Math.max(dx,span)+Math.max(0,-shift);
    const base=(rows[hold?.[0]===0?hold[1]:0][1]+rows[hold?.[1]===n?hold[0]-1:n-1][1])/2;
    if(draped)info.sourceDepth=depth;
    const src=Array.from({length:m},(_,j)=>{
      if(n>m){
        const x=j===m-1?rows[n-1][0]:rows[0][0]+j*span;
        let a=0,b=n-1;
        while(b-a>1){const mid=(a+b)>>1;if(rows[mid][0]<=x)a=mid;else b=mid;}
        return [x,heights[a]+(heights[b]-heights[a])*(x-rows[a][0])/(rows[b][0]-rows[a][0])-depth];
      }
      const i=j;
      // Drape each source below its own observation, preserving local resolution.
      return [rows[i][0],heights[i]-depth];
    });
    // Keep the source layer locally below *both* surfaces. A global
    // minimum would move a whole sloping traverse down to the valley floor.
    const radius=Math.max(dx,span),clearance=radius/2;
    let lowered=0,maxDrop=0,left=0;
    for(const s of src){
      while(left<n&&rows[left][0]<s[0]-radius)left++;
      let cap=s[1];
      for(let i=left;i<n&&rows[i][0]<=s[0]+radius;i++)
        cap=Math.min(cap,heights[i]+Math.min(shift,0)-clearance);
      if(cap<s[1]){lowered++;maxDrop=Math.max(maxDrop,s[1]-cap);s[1]=cap;}
    }
    if(info){
      info.adjustedSources=lowered;
      info.maxSourceDrop=maxDrop;
      info.localClearance=clearance;
      const maxSz=Math.max(...src.map(s=>s[1]));
      const minZ=draped?Math.min(...heights.map(h=>Math.min(h,h+shift))):Math.min(target,...heights);
      if(minZ<=maxSz)info.clearanceWarning=true;
    }
    const kernel=(x,z,[sx,sz])=>depth*(z-sz)/((x-sx)**2+(z-sz)**2);
    const A=rows.map(([x],i)=>Float64Array.from(src,s=>kernel(x,heights[i],s)));
    const r=Float64Array.from(rows,row=>row[1]-base),q=new Float64Array(n);
    const model=new Float64Array(m),grad=new Float64Array(m),dir=new Float64Array(m);
    const dot=v=>v.reduce((s,x)=>s+x*x,0);
    // Preserve known survey geometry but remove the held observations, including endpoint baselines.
    const omitted=[];
    if(hold)for(let i=hold[0];i<hold[1];i++){
      omitted.push(A[i]);A[i]=new Float64Array(m);r[i]=0;
    }
    const lambda=alpha*Math.max(...A.map(dot));
    // For downward continuation penalize the predicted field relative to the edge baseline.
    const B=draped?rows.map(([x],i)=>Float64Array.from(src,s=>kernel(x,heights[i]+shift,s))):null;
    function product(row,v){
      let sum=0;
      for(let j=0;j<m;j++)sum+=row[j]*v[j];
      return sum;
    }
    const gradient=()=>{
      for(let j=0;j<m;j++)grad[j]=-lambda*model[j];
      for(let i=0;i<n;i++)for(let j=0;j<m;j++)grad[j]+=A[i][j]*r[i];
      if(beta)for(const row of B){
        const v=product(row,model);
        for(let j=0;j<m;j++)grad[j]-=beta*v*row[j];
      }
      return dot(grad);
    };
    const initial=gradient();
    let prev=initial;
    dir.set(grad);
    let iteration=0;
    const useDirect=n>256||!!hold;
    if(useDirect&&initial>0){
      model.set(direct(A,B,r,lambda,beta,progress));
      for(let i=0;i<n;i++)r[i]-=product(A[i],model);
      prev=gradient();
    }
    const limit=useDirect?0:draped?1500:300;
    let tolerance=initial*(useDirect?1e-16:draped?1e-24:1e-14);
    for(;iteration<limit&&prev>tolerance;iteration++){
      for(let i=0;i<n;i++){
        let v=0;
        for(let j=0;j<m;j++)v+=A[i][j]*dir[j];
        q[i]=v;
      }
      let extra=0;
      if(beta)for(const row of B){
        const v=product(row,dir);
        extra+=beta*v*v;
      }
      const step=prev/(dot(q)+lambda*dot(dir)+extra);
      for(let j=0;j<m;j++)model[j]+=step*dir[j];
      for(let i=0;i<n;i++)r[i]-=step*q[i];
      const next=gradient();
      for(let j=0;j<m;j++)dir[j]=grad[j]+next/prev*dir[j];
      prev=next;
    }
    const retry=!useDirect&&prev>tolerance;
    if(retry){
      for(let i=0;i<n;i++)r[i]=rows[i][1]-base;
      model.set(direct(A,B,r,lambda,beta,progress));
      for(let i=0;i<n;i++)r[i]-=product(A[i],model);
      prev=gradient();
      tolerance=initial*1e-16;
    }
    if(!Number.isFinite(prev)||!Number.isFinite(dot(r)))throw Error("延拓数值溢出，请核对测值与高程");
    Object.assign(info,{sources:m,solver:useDirect?"Cholesky":retry?"CGLS → Cholesky":"CGLS",relativeGradient:initial?Math.sqrt(prev/initial):0,rmse:Math.sqrt(dot(r)/n),iteration,converged:prev<=tolerance});
    if(hold){
      info.predictions=omitted.map(row=>base+product(row,model));
      return;
    }
    if(draped){
      Object.assign(info,{shift,sourceDamping:alpha,alpha:beta});
      return rows.map(([x],i)=>[x,base+product(B[i],model)]);
    }
    info.target=target;
    return rows.map(([x])=>[x,base+src.reduce((s,source,j)=>s+model[j]*kernel(x,target,source),0)]);
  }
  const cache=new Map(),cacheBudget=32*1024*1024;
  let cacheBytes=0;
  let capture=false;
  function level(rows,heights,target,alpha,info,shift=0,beta=0,factor=2){
    if(rows.length<=256&&!shift)return solve(rows,heights,target,alpha,info,shift,beta);
    if(!Number.isFinite(shift)||!Number.isFinite(beta)||!Number.isFinite(alpha)||!shift&&!Number.isFinite(target))
      throw Error("延拓参数无效");
    const params=[rows,heights,target,alpha,shift,beta,factor],key=JSON.stringify(params);
    if(!cache.has(key)){
      if(capture&&rows.length>256)throw Object.assign(Error("等待后台计算"),{params,key});
      const stats={};
      remember(key,{stats,result:solve(rows,heights,target,alpha,stats,shift,beta,null,factor)});
    }
    const entry=cache.get(key),{stats,result}=entry;
    cache.delete(key);cache.set(key,entry);
    Object.assign(info,stats);
    return result.map(r=>r.slice());
  }
  function remember(key,entry){
    const bytes=2*key.length+entry.result.length*96+1024;
    if(cache.has(key)){cacheBytes-=cache.get(key).bytes;cache.delete(key);}
    while(cache.size&&(cache.size>=128||cacheBytes+bytes>cacheBudget)){
      const oldest=cache.keys().next().value;
      cacheBytes-=cache.get(oldest).bytes;cache.delete(oldest);
    }
    cache.set(key,{...entry,bytes});cacheBytes+=bytes;
  }
  function drape(rows,heights,shift,alpha,info,options={}){
    if(!Number.isFinite(shift)||!shift)throw Error("延拓距离无效");
    if(shift<0&&(!Number.isFinite(alpha)||alpha<1e-8||alpha>1))throw Error("下延阻尼须在 1e-8 至 1 之间");
    return level(rows,heights,null,shift<0?.00001:options.sourceDamping??.0001,info,shift,shift<0?alpha:0,options.sourceFactor??2);
  }
  function scanDrape(rows,h,shift,alpha,factor=2,progress=()=>{}){
    const n=rows.length;
    if(n<10||n>maxStations)throw Error("分段验证需要 10 至 "+maxStations+" 个测点");
    if(!Number.isFinite(shift)||!shift||!Number.isFinite(alpha)||alpha<1e-8||alpha>1)
      throw Error("请检查延拓距离和阻尼");
    if(!Number.isFinite(factor)||factor<.5||factor>16)throw Error("源深系数无效");
    const factors=[...new Set([Math.max(.5,factor/2),factor,Math.min(16,factor*2)])];
    const weights=[...new Set([Math.max(1e-8,alpha/10),alpha,Math.min(1,alpha*10)])];
    const values=rows.map(r=>r[1]),amplitude=(Math.max(...values)-Math.min(...values))*.005;
    const noisy=rows.map(([x,v],i)=>[x,v+amplitude*Math.sin(1.7*i)]);
    const cases=[];
    for(const f of factors)for(const a of weights){
      const sa=shift<0?.00001:a,beta=shift<0?a:0,stats={},trial={};
      const fit=(data,info,hold)=>solve(data,h,null,sa,info,shift,beta,null,f,hold);
      const result=fit(rows,stats),perturbed=fit(noisy,trial);
      let inside=0,edges=0,ni=0,ne=0,ok=stats.converged&&trial.converged;
      for(let k=0;k<5;k++){
        const lo=Math.floor(k*n/5),hi=Math.floor((k+1)*n/5),test={};
        fit(rows,test,[lo,hi]);
        ok=ok&&test.converged;
        test.predictions.forEach((v,j)=>{
          const sq=(v-rows[lo+j][1])**2;
          if(k===0||k===4){edges+=sq;ne++}else{inside+=sq;ni++}
        });
      }
      const sensitivity=Math.sqrt(result.reduce((s,r,i)=>s+(r[1]-perturbed[i][1])**2,0)/n);
      const interior=Math.sqrt(inside/ni),edge=Math.sqrt(edges/ne);
      if(![interior,edge,sensitivity].every(Number.isFinite))throw Error("扫描结果溢出，请检查测值");
      cases.push({factor:f,depth:stats.sourceDepth,alpha:a,interior,edge,fit:stats.rmse,sensitivity,
        clearance:stats.localClearance,lowered:stats.adjustedSources,warning:!!stats.clearanceWarning,ok});
      progress(cases.length,factors.length*weights.length);
    }
    return {cases,amplitude};
  }
  // Probe a pure pipeline before mutating its workspace. Only the numerical
  // kernel runs in the worker, so input preprocessing stays identical.
  function prepare(probe,signal,onProgress,schedule=null,seen=new Set()){
    if(signal.aborted)throw signal.reason;
    let pending;
    capture=true;
    try{probe();return null;}
    catch(error){if(!error.params)throw error;pending=error;}
    finally{capture=false;}
    if(seen.has(pending.key))throw Error("延拓链超出缓存预算，请分段处理");
    seen.add(pending.key);
    const work=()=>new Promise((resolve,reject)=>{
      if(signal.aborted){reject(signal.reason);return;}
      const w=new Worker("continuation.js",{name:"profile-continuation"});
      const finish=()=>{w.terminate();signal.removeEventListener("abort",cancel);};
      function cancel(){finish();reject(signal.reason);}
      signal.addEventListener("abort",cancel,{once:true});
      w.onerror=e=>{finish();reject(Error(e.message));};
      w.onmessage=({data})=>{
        if(signal.aborted)return;
        if(data.progress!==undefined){onProgress(data.progress);return;}
        finish();
        if(data.error){reject(Error(data.error));return;}
        remember(pending.key,data);
        try{resolve(prepare(probe,signal,onProgress,null,seen));}catch(e){reject(e);}
      };
      w.postMessage(pending.params);
    });
    return schedule?schedule(work):work();
  }
  if(typeof self!=="undefined"&&typeof document==="undefined"&&self.name==="drape-scan"){
    self.onmessage=({data})=>{
      try{
        const result=scanDrape(...data,(done,total)=>self.postMessage({done,total}));
        self.postMessage({result});
      }catch(e){self.postMessage({error:e.message});}
    };
  }
  if(typeof self!=="undefined"&&typeof document==="undefined"&&self.name==="profile-continuation"){
    self.onmessage=({data:[rows,h,target,alpha,shift,beta,factor]})=>{
      try{
        const stats={};
        const result=solve(rows,h,target,alpha,stats,shift,beta,progress=>self.postMessage({progress}),factor);
        self.postMessage({stats,result});
      }catch(e){self.postMessage({error:e.message});}
    };
  }
  return {spline,extend,choose,level,drape,scanDrape,maxStations,prepare,cacheStats:()=>({entries:cache.size,bytes:cacheBytes,budget:cacheBudget}),clear:()=>{cache.clear();cacheBytes=0;}};
})();
if(typeof module!=="undefined")module.exports=Continuation;
