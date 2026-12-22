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
      if(!(residual>0&&norm>0&&trace>0)){info.fallback=true;return .0025;}
      path.push({alpha,x:Math.log(residual),y:Math.log(norm),score:residual/(trace*trace)});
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
  // Fit a layer of 2D Poisson kernels below the survey using damped CGLS.
  function level(rows,heights,target,alpha,info,shift=0,beta=0){
    const draped=shift!==0;
    if(!Number.isFinite(shift)||!Number.isFinite(beta)||beta<0||beta>1)throw Error("延拓距离或阻尼无效");
    if(heights.length!==rows.length||!heights.every(Number.isFinite))throw Error("缺少测点高程");
    if(draped&&rows.length>256)throw Error("沿地形延拓当前最多支持 256 点，请先重采样");
    const n=rows.length;
    if(n<4||n>1024)throw Error("曲面归算支持 4–1024 点，请截取测线或先等距重采样");
    if(!draped&&(!Number.isFinite(target)||target<Math.max(...heights)))throw Error("目标高程不得低于最高观测点");
    if(!Number.isFinite(alpha)||alpha<1e-8||alpha>1)throw Error("归算阻尼须在 1e-8 至 1 之间");
    const dx=(rows.at(-1)[0]-rows[0][0])/(n-1);
    const m=Math.min(n,384),span=(rows.at(-1)[0]-rows[0][0])/(m-1);
    const depth=2*Math.max(dx,span)+Math.max(0,-shift),base=(rows[0][1]+rows.at(-1)[1])/2;
    const src=Array.from({length:m},(_,j)=>{
      const i=Math.round(j*(n-1)/(m-1));
      // Drape each source below its own observation, preserving local resolution.
      return [rows[i][0],heights[i]-depth];
    });
    const kernel=(x,z,[sx,sz])=>depth*(z-sz)/((x-sx)**2+(z-sz)**2);
    const A=rows.map(([x],i)=>Float64Array.from(src,s=>kernel(x,heights[i],s)));
    const r=Float64Array.from(rows,row=>row[1]-base),q=new Float64Array(n);
    const model=new Float64Array(m),grad=new Float64Array(m),dir=new Float64Array(m);
    const dot=v=>v.reduce((s,x)=>s+x*x,0);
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
    const limit=draped?1500:n<=256?300:120;
    const tolerance=initial*(draped?1e-24:1e-14);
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
    Object.assign(info,{rmse:Math.sqrt(dot(r)/n),iteration,converged:prev<=tolerance});
    if(draped){
      Object.assign(info,{shift,sourceDamping:alpha,alpha:beta});
      return rows.map(([x],i)=>[x,base+product(B[i],model)]);
    }
    info.target=target;
    return rows.map(([x])=>[x,base+src.reduce((s,source,j)=>s+model[j]*kernel(x,target,source),0)]);
  }
  const cache=new Map();
  function drape(rows,heights,shift,alpha,info){
    if(!Number.isFinite(shift)||!shift)throw Error("延拓距离无效");
    const down=shift<0;
    if(down&&(!Number.isFinite(alpha)||alpha<1e-8||alpha>1))throw Error("下延阻尼须在 1e-8 至 1 之间");
    const id=JSON.stringify([rows,heights,shift,alpha]);
    if(!cache.has(id)){
      const stats={};
      const result=level(rows,heights,null,down?.00001:.0001,stats,shift,down?alpha:0);
      if(cache.size>=8)cache.delete(cache.keys().next().value);
      cache.set(id,{stats,result});
    }
    const {result,stats}=cache.get(id);
    Object.assign(info,stats);
    return result.map(r=>r.slice());
  }
  return {spline,extend,choose,level,drape};
})();
if(typeof module!=="undefined")module.exports=Continuation;
