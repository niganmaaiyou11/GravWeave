"use strict";
const Continuation=require("./continuation");
const FFT=require("fft.js");
function requireValid(ok,message){if(!ok)throw Error(message);}
function solve(matrix){
  const n=matrix.length;
  for(let i=0;i<n;i++){
    let best=i;
    for(let j=i+1;j<n;j++)if(Math.abs(matrix[j][i])>Math.abs(matrix[best][i]))best=j;
    [matrix[i],matrix[best]]=[matrix[best],matrix[i]];
    const pivot=matrix[i];
    requireValid(Math.abs(pivot[i])>1e-13,"测点过近或分布退化，请合并近邻、调整变程或改用其他插值");
    for(let j=i+1;j<n;j++){
      const row=matrix[j],scale=row[i]/pivot[i];
      if(scale)for(let k=i+1;k<=n;k++)row[k]-=pivot[k]*scale;
    }
  }
  const x=new Float64Array(n);
  for(let i=n-1;i>=0;i--){
    const row=matrix[i];let value=row[n];
    for(let j=i+1;j<n;j++)value-=row[j]*x[j];
    x[i]=value/row[i];
  }
  return x;
}
// 自然三次样条，按东西、南北两个方向依次计算。
function spline(axis,v,count,start=axis[0],end=axis.at(-1)){
  const n=axis.length,second=new Float64Array(n),work=new Float64Array(n);
  for(let i=1;i<n-1;i++){
    const left=axis[i]-axis[i-1],right=axis[i+1]-axis[i];
    const a=left/(left+right),den=2+a*second[i-1];
    second[i]=(a-1)/den;
    work[i]=(6*((v[i+1]-v[i])/right-(v[i]-v[i-1])/left)/(left+right)-a*work[i-1])/den;
  }
  for(let i=n-2;i>=0;i--)second[i]=second[i]*second[i+1]+work[i];
  let j=0;
  return Array.from({length:count},(_,i)=>{
    const x=start+i*(end-start)/(count-1);
    while(j<n-2&&x>axis[j+1])j++;
    const h=axis[j+1]-axis[j],b=(x-axis[j])/h,a=1-b;
    return a*v[j]+b*v[j+1]+((a*a*a-a)*second[j]+(b*b*b-b)*second[j+1])*h*h/6;
  });
}
// Balanced implicit KD tree, one index array, exact k-nearest query with
// deterministic coordinate ordering for ties on survey lines.
function partitionStations(order,compare){
  const n=order.length;
  function build(lo,hi,axis){
    if(hi-lo<=1)return;
    if(hi-lo!==n)order.subarray(lo,hi).sort(compare[axis]);
    const mid=(lo+hi)>>1;
    build(lo,mid,1-axis);build(mid+1,hi,1-axis);
  }
  build(0,n,0);
}

// Andrew's monotone chain 2D convex hull (CCW order, collinear interior points dropped).
function convexHull(rows){
  const pts=rows.map(r=>[r[0],r[1]]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const uniq=[];
  for(const pt of pts){
    const prev=uniq.at(-1);
    if(!prev||pt[0]!==prev[0]||pt[1]!==prev[1])uniq.push(pt);
  }
  const cross=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);
  if(uniq.length<=2)return uniq;
  const lower=[];
  for(const p of uniq){
    while(lower.length>=2&&cross(lower[lower.length-2],lower[lower.length-1],p)<=0)lower.pop();
    lower.push(p);
  }
  const upper=[];
  for(let i=uniq.length-1;i>=0;i--){
    const p=uniq[i];
    while(upper.length>=2&&cross(upper[upper.length-2],upper[upper.length-1],p)<=0)upper.pop();
    upper.push(p);
  }
  lower.pop();upper.pop();
  return lower.concat(upper);
}
function pointInConvexHull(x,y,hull,eps=0){
  const m=hull.length;
  if(m<3)return false;
  for(let i=0;i<m;i++){
    const a=hull[i],b=hull[(i+1)%m];
    const ex=b[0]-a[0],ey=b[1]-a[1],len=Math.hypot(ex,ey)||1;
    // Signed distance to left side of CCW edge (negative => strictly outside).
    if((ex*(y-a[1])-ey*(x-a[0]))/len<-eps)return false;
  }
  return true;
}
// The radius and convex-hull masks clip output support only. They do not change the fitted surface.
function coverageMask(rows,{x0,y0,dx,dy,nx,ny},radius=0,clipHull=false){
  requireValid(Number.isFinite(radius)&&radius>=0,"覆盖半径必须为非负数");
  if(!radius&&!clipHull)return {};
  const hull=clipHull?convexHull(rows):null;
  const eps=clipHull?1e-9*Math.max(dx*(nx-1),dy*(ny-1),1):0;
  let covered=()=>true;
  if(radius){
    const order=Uint32Array.from(rows,(_,i)=>i);
    const compare=[(a,b)=>rows[a][0]-rows[b][0],(a,b)=>rows[a][1]-rows[b][1]];
    order.sort(compare[0]);
    partitionStations(order,compare);
    const visit=(lo,hi,axis,x,y)=>{
      if(lo>=hi)return false;
      const mid=(lo+hi)>>1,r=rows[order[mid]],ex=x-r[0],ey=y-r[1],delta=axis?ey:ex;
      if(Math.hypot(ex,ey)<=radius)return true;
      const next=1-axis;
      if(delta<0)return visit(lo,mid,next,x,y)||(delta>=-radius&&visit(mid+1,hi,next,x,y));
      return visit(mid+1,hi,next,x,y)||(delta<=radius&&visit(lo,mid,next,x,y));
    };
    covered=(x,y)=>visit(0,order.length,0,x,y);
  }
  let blanks=0,extrapolated=0,gapBlanks=0;
  const mask=new Uint8Array(nx*ny);
  const extrap=clipHull?new Uint8Array(nx*ny):null;
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
    const k=j*nx+i,x=x0+i*dx,y=y0+j*dy;
    const outHull=clipHull&&!pointInConvexHull(x,y,hull,eps);
    const outRad=radius>0&&!covered(x,y);
    if(outHull){extrap[k]=1;extrapolated++;}
    if(outHull||outRad){
      mask[k]=1;blanks++;
      if(!outHull&&outRad)gapBlanks++;
    }
  }
  requireValid(blanks<mask.length,"遮罩后没有可用网格节点");
  const maskMode=radius&&clipHull?"both":clipHull?"hull":"radius";
  return {
    ...(radius?{radius}:{}),
    ...(clipHull?{clipHull:true,extrapolated,gapBlanks,...(extrapolated?{extrapMask:extrap.join("")}:{})}:{}),
    ...(blanks?{blanks,blankMask:mask.join("")}:{}),
    maskMode
  };
}
function clipCoverage(rows,g,radius=0,clipHull=false){
  Object.assign(g,coverageMask(rows,g,radius,clipHull));
  if(g.blankMask)for(let i=0;i<g.values.length;i++)if(g.blankMask[i]==="1")g.values[i]=0;
  return g;
}
function localGrid(rows,nx,ny,k,power,radius=0,aniso=null){
  requireValid(Number.isFinite(radius)&&radius>=0,"搜索半径必须为非负数");
  const ratio=Number(aniso?.ratio??1),azimuth=Number(aniso?.azimuth??0);
  requireValid(Number.isFinite(ratio)&&ratio>=1&&ratio<=20&&Number.isFinite(azimuth)&&azimuth>=0&&azimuth<=180,"各向异性比须为 1–20，方位角须为 0–180°");
  const useAniso=ratio>1;
  const rad=azimuth*Math.PI/180,sinA=Math.sin(rad),cosA=Math.cos(rad);
  const missing=radius?new Uint8Array(nx*ny):null;
  let blanks=0;
  const n=rows.length;
  requireValid(n>=3&&n<=1e6,"局部插值需要 3 至 100 万个测点");
  requireValid(Number.isInteger(k)&&k>=2&&k<=64&&power>=.5&&power<=6,"近邻数须为 2–64 的整数，距离指数为 0.5–6");
  k=Math.min(n,k);
  const order=new Uint32Array(n);
  let y0=Infinity,y1=-Infinity;
  for(let i=0;i<n;i++){
    const [x,y,v]=rows[i];
    requireValid(Number.isFinite(x)&&Number.isFinite(y)&&Number.isFinite(v),"存在无效观测值");
    order[i]=i;y0=Math.min(y0,y);y1=Math.max(y1,y);
  }
  const compare=[(a,b)=>rows[a][0]-rows[b][0]||rows[a][1]-rows[b][1],
    (a,b)=>rows[a][1]-rows[b][1]||rows[a][0]-rows[b][0]];
  order.sort(compare[0]);
  for(let i=1;i<n;i++)requireValid(compare[0](order[i-1],order[i])!==0,"存在重复平面坐标，请先合并重复点");
  const [x0,b]=rows[order[0]],[x1,d]=rows[order[n-1]];
  const dx=(x1-x0)/(nx-1),dy=(y1-y0)/(ny-1);
  requireValid(dx>0&&dy>0&&rows.some(([x,y])=>Math.abs((x-x0)/(x1-x0)*(d-b)/(y1-y0)-(y-b)/(y1-y0))>1e-12),"共线测点不能形成平面网格");
  const values=new Array(nx*ny);
  if(useAniso){
    // Project coordinates into strike-aligned metric space so IDW stretches along azimuth by ratio.
    // Coverage radius masking still checks true Euclidean distance.
    const sx=new Float64Array(n),sy=new Float64Array(n);
    for(let i=0;i<n;i++){
      const ex=rows[i][0]-x0,ey=rows[i][1]-y0;
      sx[i]=(ex*sinA+ey*cosA)/ratio;
      sy[i]=ex*cosA-ey*sinA;
    }
    const aOrder=Uint32Array.from(rows,(_,i)=>i);
    const aCmp=[(a,b)=>sx[a]-sx[b]||sy[a]-sy[b],(a,b)=>sy[a]-sy[b]||sx[a]-sx[b]];
    aOrder.sort(aCmp[0]);
    partitionStations(aOrder,aCmp);
    const distances=new Float64Array(k),ids=new Uint32Array(k),r2Max=radius*radius;
    let count=0;
    const visitAniso=(lo,hi,axis,qx,qy,rx,ry)=>{
      if(lo>=hi)return;
      const mid=(lo+hi)>>1,id=aOrder[mid];
      const ux=qx-sx[id],uy=qy-sy[id],delta=axis?uy:ux,d2=ux*ux+uy*uy;
      if(!radius||(rx-rows[id][0])**2+(ry-rows[id][1])**2<=r2Max){
        let j=count;
        while(j&&(distances[j-1]>d2||distances[j-1]===d2&&compare[0](ids[j-1],id)>0)){
          if(j<k){distances[j]=distances[j-1];ids[j]=ids[j-1];}
          j--;
        }
        if(j<k){distances[j]=d2;ids[j]=id;if(count<k)count++;}
      }
      if(delta<0)visitAniso(lo,mid,1-axis,qx,qy,rx,ry);else visitAniso(mid+1,hi,1-axis,qx,qy,rx,ry);
      const prune=delta*delta<=(count===k?distances[k-1]:radius?r2Max:Infinity);
      if(prune){
        if(delta<0)visitAniso(mid+1,hi,1-axis,qx,qy,rx,ry);else visitAniso(lo,mid,1-axis,qx,qy,rx,ry);
      }
    };
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      const rx=i===nx-1?x1:x0+i*dx,ry=j===ny-1?y1:y0+j*dy;
      const ex=rx-x0,ey=ry-y0,qx=(ex*sinA+ey*cosA)/ratio,qy=ex*cosA-ey*sinA;
      count=0;visitAniso(0,n,0,qx,qy,rx,ry);
      if(!count){missing[j*nx+i]=1;values[j*nx+i]=0;blanks++;continue;}
      if(distances[0]===0){values[j*nx+i]=rows[ids[0]][2];continue;}
      let sum=0,total=0;
      for(let a=0;a<count;a++){
        const weight=(distances[0]/distances[a])**(power/2);
        sum+=rows[ids[a]][2]*weight;total+=weight;
      }
      values[j*nx+i]=sum/total;
    }
    requireValid(blanks<values.length,"搜索半径内没有可用网格节点");
    return {x0,y0,nx,ny,dx,dy,values,aniso:{azimuth,ratio},...(blanks?{blankMask:missing.join(""),blanks}:{}),...(radius?{radius}:{})};
  }
  partitionStations(order,compare);
  const distances=new Float64Array(k),ids=new Uint32Array(k);
  let count=0;
  function visit(lo,hi,axis,x,y){
    if(lo>=hi)return;
    const mid=(lo+hi)>>1,id=order[mid],r=rows[id];
    const ex=x-r[0],ey=y-r[1],delta=axis?ey:ex,r2=ex*ex+ey*ey;
    let j=count;
    while(j&&(distances[j-1]>r2||distances[j-1]===r2&&compare[0](ids[j-1],id)>0)){
      if(j<k){distances[j]=distances[j-1];ids[j]=ids[j-1];}
      j--;
    }
    if(j<k){distances[j]=r2;ids[j]=id;if(count<k)count++;}
    if(delta<0)visit(lo,mid,1-axis,x,y);else visit(mid+1,hi,1-axis,x,y);
    if(count<k||delta*delta<=distances[k-1]){
      if(delta<0)visit(mid+1,hi,1-axis,x,y);else visit(lo,mid,1-axis,x,y);
    }
  }
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
    count=0;
    visit(0,n,0,i===nx-1?x1:x0+i*dx,j===ny-1?y1:y0+j*dy);
    if(radius){
      while(count&&distances[count-1]>radius*radius)count--;
      if(!count){missing[j*nx+i]=1;values[j*nx+i]=0;blanks++;continue}
    }
    let sum=0,total=0;
    if(distances[0]===0){values[j*nx+i]=rows[ids[0]][2];continue;}
    for(let a=0;a<count;a++){
      const weight=(distances[0]/distances[a])**(power/2);
      sum+=rows[ids[a]][2]*weight;total+=weight;
    }
    values[j*nx+i]=sum/total;
  }
  requireValid(blanks<values.length,"搜索半径内没有可用网格节点");
  return {x0,y0,nx,ny,dx,dy,values,...(blanks?{blankMask:missing.join(""),blanks}:{}),...(radius?{radius}:{})};
}
// Interpolate along parallel lines first. Restrict output to their shared span.
function bidirectional(rows,nx,ny,vertical){
  const groups=new Map();
  const cross=vertical?0:1;
  let id;
  for(const [x,y,v] of rows.slice().sort((a,b)=>a[cross]-b[cross])){
    requireValid([x,y,v].every(Number.isFinite),"测线坐标或读数无效");
    const coordinate=vertical?x:y;
    if(id===undefined||Math.abs(id-coordinate)>Math.max(1e-8,Math.abs(coordinate)*Number.EPSILON*16))id=coordinate;
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id).push([vertical?y:x,v]);
  }
  const ids=[...groups.keys()].sort((a,b)=>a-b),along=vertical?ny:nx,across=vertical?nx:ny;
  requireValid(ids.length>=2&&ids.length*along<=16000000,"至少需要两条平行线，沿线中间网格最多 1600 万项");
  let start=-Infinity,end=Infinity;
  for(const line of groups.values()){
    line.sort((a,b)=>a[0]-b[0]);
    requireValid(line.length>=2&&line.every(([v],i)=>!i||v>line[i-1][0]),"每线至少两个点且坐标不能重复，请检查方向");
    start=Math.max(start,line[0][0]);end=Math.min(end,line.at(-1)[0]);
  }
  requireValid(end>start,"平行线无公共里程范围");
  const profiles=ids.map(id=>{
    const line=groups.get(id);
    return spline(line.map(r=>r[0]),line.map(r=>r[1]),along,start,end);
  });
  const values=new Array(nx*ny);
  for(let i=0;i<along;i++){
    const col=spline(ids,profiles.map(r=>r[i]),across);
    for(let j=0;j<across;j++)values[vertical?i*nx+j:j*nx+i]=col[j];
  }
  const da=(end-start)/(along-1),db=(ids.at(-1)-ids[0])/(across-1);
  return {nx,ny,x0:vertical?ids[0]:start,y0:vertical?start:ids[0],dx:vertical?db:da,dy:vertical?da:db,values};
}
// Minimize squared second differences and twice the mixed derivative energy.
// Nearest-node constraints stay fixed, with a mean where observations coincide.
function curvature(rows,nx,ny){
  const g=localGrid(rows,nx,ny,12,2),{x0,y0,dx,dy,values:v}=g;
  const fixed=new Uint32Array(v.length),grad=new Float64Array(v.length);
  let lo=Infinity,hi=-Infinity;
  for(const [x,y,z] of rows){
    const k=Math.round((y-y0)/dy)*nx+Math.round((x-x0)/dx);
    v[k]+=(z-v[k])/++fixed[k];lo=Math.min(lo,z);hi=Math.max(hi,z);
  }
  const a=(Math.min(dx,dy)/dx)**2,b=(Math.min(dx,dy)/dy)**2;
  const step=.95/(16*(a+b)**2);
  for(let iter=1;iter<=300;iter++){
    grad.fill(0);
    for(let y=0,k=0;y<ny;y++)for(let x=0;x<nx;x++,k++){
      if(x>0&&x<nx-1){
        const d=a*a*(v[k-1]-2*v[k]+v[k+1]);
        grad[k-1]+=d;grad[k]-=2*d;grad[k+1]+=d;
      }
      if(y>0&&y<ny-1){
        const d=b*b*(v[k-nx]-2*v[k]+v[k+nx]);
        grad[k-nx]+=d;grad[k]-=2*d;grad[k+nx]+=d;
      }
      if(x&&y){
        const d=2*a*b*(v[k]-v[k-1]-v[k-nx]+v[k-nx-1]);
        grad[k]+=d;grad[k-1]-=d;grad[k-nx]-=d;grad[k-nx-1]+=d;
      }
    }
    let delta=0;
    for(let k=0;k<v.length;k++)if(!fixed[k]){
      v[k]-=step*grad[k];delta=Math.max(delta,Math.abs(step*grad[k]));
    }
    g.relax={iter,delta,converged:delta<=(hi-lo)*1e-6};
    if(g.relax.converged)break;
  }
  return g;
}
function gridRows(rows,cfg,geometryOnly=false){
  const g=interpolateGrid(rows,cfg,geometryOnly);
  if(geometryOnly)return g;
  if(cfg.method==="local"){
    if(!cfg.clipHull)return cfg.radius?Object.assign(g,{gapBlanks:g.blanks||0,extrapolated:0,maskMode:"radius"}):g;
    const extra=coverageMask(rows,g,0,true);
    let blanks=0,gapBlanks=0;
    const total=g.values.length,merged=new Uint8Array(total);
    for(let i=0;i<total;i++){
      const outH=extra.extrapMask?.[i]==="1";
      const outR=g.blankMask?.[i]==="1";
      if(outH||outR){merged[i]=1;blanks++;g.values[i]=0;}
      if(!outH&&outR)gapBlanks++;
    }
    requireValid(blanks<total,"遮罩后没有可用网格节点");
    return Object.assign(g,extra,{blanks,gapBlanks,...(blanks?{blankMask:merged.join("")}:{}),maskMode:cfg.radius?"both":"hull"});
  }
  return clipCoverage(rows,g,cfg.radius,Boolean(cfg.clipHull));
}
function interpolateGrid(rows,{nx,ny,method,range,neighbors=12,power=2,radius=0,clipHull=false,aniso=null},geometryOnly){
  requireValid([nx,ny].every(n=>Number.isInteger(n)&&n>=4&&n<=4096),"网格每轴需 4–4096 个节点");
  if(method==="bidirN"||method==="bidirE")return bidirectional(rows,nx,ny,method==="bidirN");
  if(method==="curvature")return curvature(rows,nx,ny);
  if(method==="local")return localGrid(rows,nx,ny,neighbors,power,radius,aniso);
  const lookup=new Map();
  for(const [x,y,v] of rows){
    requireValid([x,y,v].every(Number.isFinite),"存在无效观测值");
    const key=x+","+y;
    requireValid(!lookup.has(key),"存在重复平面坐标，请先合并重复点");
    lookup.set(key,v);
  }
  const axis=k=>Array.from(new Set(rows.map(r=>r[k]))).sort((a,b)=>a-b);
  const xs=axis(0),ys=axis(1),x0=xs[0],y0=ys[0],sx=xs.at(-1)-x0,sy=ys.at(-1)-y0;
  requireValid(sx>0&&sy>0&&rows.length>=3,"至少需要三个非共线平面测点");
  const dx=sx/(nx-1),dy=sy/(ny-1),span=Math.max(sx,sy);
  const values=new Array(nx*ny);
  if(method==="spline"){
    requireValid(xs.length*ys.length===rows.length,"双向样条需要完整矩形测网，散点请选薄板样条或克里金");
    const horizontal=ys.map(y=>spline(xs,xs.map(x=>lookup.get(x+","+y)),nx));
    for(let i=0;i<nx;i++){
      const column=spline(ys,horizontal.map(row=>row[i]),ny);
      column.forEach((v,j)=>values[j*nx+i]=v);
    }
  }else{
    const n=rows.length,tps=method==="tps";
    requireValid(geometryOnly||n<=700,"全局散点插值限 700 点，请选择局部反距离加权或完整矩形测网双向样条");
    requireValid(tps||method==="kriging"&&range>0,"变程必须大于零");
    const points=rows.map(([x,y,v])=>[(x-x0)/span,(y-y0)/span,v]);
    const [a,b]=points[0],far=points.find(([x])=>Math.abs(x-a)>.25*sx/span);
    requireValid(points.some(([x,y])=>Math.abs((x-a)*(far[1]-b)-(y-b)*(far[0]-a))>1e-12),"共线测点不能形成平面网格");
    if(geometryOnly)return {x0,y0,nx,ny,dx,dy,values};
    const basis=(x,y)=>{
      const row=new Float64Array(n+(tps?3:1)+1);
      for(let i=0;i<n;i++){
        const point=points[i],r2=(x-point[0])**2+(y-point[1])**2;
        row[i]=tps?(r2 ? .5*r2*Math.log(r2):0):Math.exp(-3*Math.sqrt(r2)*span/range);
      }
      row[n]=1;
      if(tps){row[n+1]=x;row[n+2]=y;}
      return row;
    };
    // 对称增广系统的对偶形式，普通克里金用单位基台指数协方差。
    const matrix=points.map(([x,y,v])=>{const r=basis(x,y);r[r.length-1]=v;return r;});
    for(let j=n;j<n+(tps?3:1);j++){
      const row=new Float64Array(matrix[0].length);
      for(let i=0;i<n;i++)row[i]=matrix[i][j];
      matrix.push(row);
    }
    const coeff=solve(matrix);
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      const row=basis(i*dx/span,j*dy/span);
      let sum=0;for(let k=0;k<coeff.length;k++)sum+=row[k]*coeff[k];
      values[j*nx+i]=sum;
    }
  }
  requireValid(values.every(Number.isFinite),"插值不稳定，请检查坐标和数据范围");
  return {x0,y0,nx,ny,dx,dy,values};
}
function fft2(data,w,h,inverse=false){
  for(const [length,count,stride,start] of [[w,h,1,w],[h,w,w,1]]){
    const fft=new FFT(length),src=new Float64Array(2*length),dst=src.slice();
    for(let j=0;j<count;j++){
      for(let i=0;i<length;i++){
        const k=2*(j*start+i*stride);
        src[2*i]=data[k];src[2*i+1]=data[k+1];
      }
      if(inverse)fft.inverseTransform(dst,src);else fft.transform(dst,src);
      for(let i=0;i<length;i++){
        const k=2*(j*start+i*stride);
        data[k]=dst[2*i];data[k+1]=dst[2*i+1];
      }
    }
  }
}
function spectral(g,{match,alpha=.0025,selection,diagnostic={},op,value=0,field=[90,0],periodic=false,band,azimuth,exponent,euler,contact,amplitude,densityRatio}){
  requireValid(!g.blankMask,"网格含空白节点，请先截取完整区域再进行频域处理");
  if(op==="lowRtp")requireValid(Number.isFinite(amplitude)&&amplitude>=1&&amplitude<=90&&amplitude>=Math.abs(field[0]),"幅度倾角须在 1–90° 且不小于实际倾角绝对值");
  if(op==="pseudo")requireValid(Number.isFinite(densityRatio)&&densityRatio!==0,"请输入非零密度差与磁化强度之比");
  if(["lowRtp","pseudo"].includes(op))requireValid(Math.abs(field[0])<=90&&Math.abs(field[1])<=180&&value>0,"检查磁场方向与阻尼");
  if(op==="micro")requireValid(Number.isFinite(azimuth)&&azimuth>=0&&azimuth<=180&&band?.[0]>0&&band[1]>0&&value>0&&value<=1,
    "测线方位需在 0–180°，两个尺度须为正，扣除比例须在 (0,1] 内");
  if(op==="band")requireValid(Array.isArray(band)&&band.length===4&&band.every((x,i)=>Number.isFinite(x)&&x>(i?band[i-1]:0)),
    "请按严格递增顺序填写四个正波长");
  if(op==="direction"||op==="reject")requireValid(Number.isFinite(azimuth)&&azimuth>=0&&azimuth<=180&&exponent>=1&&exponent<=64,
    "波矢方位须在 0–180°，方向指数须在 1–64 之间");
  const az=azimuth*Math.PI/180,ux=Math.sin(az),uy=Math.cos(az);
  const ramp=t=>.5-.5*Math.cos(Math.PI*t);
  const {nx,ny,dx,dy,values}=g;
  const size=n=>2**Math.ceil(Math.log2(periodic?n:Math.max(n+2,2*(n-1))));
  const w=size(nx),h=size(ny);
  requireValid(!periodic||(w===nx&&h===ny),"周期模式要求两轴为 2 的幂");
  const src=new Float64Array(2*w*h);
  const tapered=!periodic&&["up","down","shallow","deep"].includes(op);
  const ox=tapered?Math.floor((w-nx)/2):0,oy=tapered?Math.floor((h-ny)/2):0;
  if(tapered){
    for(let y=0;y<ny;y++){
      const offset=(y+oy)*w;
      for(let x=0;x<nx;x++)src[2*(offset+ox+x)]=values[y*nx+x];
      Continuation.extend(nx,w,x=>values[y*nx+x],(x,v)=>src[2*(offset+x)]=v);
    }
    for(let x=0;x<w;x++)Continuation.extend(ny,h,y=>src[2*((oy+y)*w+x)],(y,v)=>src[2*(y*w+x)]=v);
  }else{
  const mirror=(i,n,m)=>periodic?i:Math.min(i,m-i,n-1);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)src[2*(y*w+x)]=values[mirror(y,ny,h)*nx+mirror(x,nx,w)];
  }
  fft2(src,w,h);
  const [inc,dec]=field.map(a=>a*Math.PI/180);
  const de=2*Math.PI/(w*dx),dn=2*Math.PI/(h*dy);
  if(op==="down")diagnostic.alpha=alpha=Continuation.choose(selection,alpha,add=>{
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const k=2*(j*w+i);
      add(value*Math.hypot(Math.min(i,w-i)*de,Math.min(j,h-j)*dn),src[k]**2+src[k+1]**2);
    }
  },diagnostic);
  const bins=new Map(),dr=Math.max(de,dn);
  function filter(kind){
    const out=new Float64Array(src.length);
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const k=2*(j*w+i),east=(i>w/2?i-w:i)*de,north=(j>h/2?j-h:j)*dn;
      const r=Math.hypot(east,north),e=i===w/2?0:east,n=j===h/2?0:north;
      let re=0,im=0;
      if(kind==="power"){
        if(!r||r>Math.min(Math.PI/dx,Math.PI/dy)*(1+8*Number.EPSILON))continue;
        const index=Math.max(1,Math.round(r/dr+8*Number.EPSILON*Math.max(1,r/dr)));
        if(!bins.has(index))bins.set(index,[0,0,0]);
        const bin=bins.get(index);bin[0]+=r;bin[1]+=(src[k]**2+src[k+1]**2)/(w*h)**2;bin[2]++;
        continue;
      }
      if(kind==="micro"){
        // Along-line low-pass times cross-line high-pass estimates line noise.
        const stripe=(x,y)=>Math.exp(-.5*((x*ux+y*uy)*band[0])**2)*
          (-Math.expm1(-.5*((x*uy-y*ux)*band[1])**2));
        const noise=i===w/2||j===h/2?(stripe(east,north)+stripe(-east,north))/2:stripe(east,north);
        re=1-value*noise;
      }else if(kind==="band"){
        const [a,b,c,d]=band;
        const lambda=r?2*Math.PI/r:Infinity;
        if(lambda>a&&lambda<d)re=lambda<b?ramp((lambda-a)/(b-a)):lambda>c?ramp((d-lambda)/(d-c)):1;
      }else if(kind==="direction"||kind==="reject"){
        if(!r)re=1;
        else{
          const gain=(x,y)=>Math.min(1,Math.abs(x*ux+y*uy)/r)**exponent;
          // Nyquist axes are self-conjugate. Average the two possible signs.
          const response=i===w/2||j===h/2?(gain(east,north)+gain(-east,north))/2:gain(east,north);
          re=kind==="direction"?response:1-response;
        }
      }else if(kind==="shallow"||kind==="deep"){
        const ratio=match[2]*Math.exp(-2*r*(match[1]-match[0]));
        re=(kind==="deep"?ratio:1)/(1+ratio);
      }else if(kind==="up")re=Math.exp(-r*value);
      else if(kind==="down"){const s=Math.exp(-r*value);re=(1+alpha)*s/(s*s+alpha);}
      else if(kind==="vdr")re=r;
      else if(kind==="east")im=e;
      else if(kind==="north")im=n;
      else if(["rtp","lowRtp","pseudo"].includes(kind)){
        if(!r)re=kind==="pseudo"?0:1;
        else{
          const q=Math.cos(inc)*(e*Math.sin(dec)+n*Math.cos(dec))/r,d=Math.sin(inc);
          const a=d*d-q*q,b=2*d*q,den=a*a+b*b+value*value;
          re=a/den;im=-b/den;
          if(kind==="lowRtp"){
            // Keep the measured phase, limit directional gain using the amplitude inclination.
            const ia=amplitude*Math.PI/180,cosDir=(e*Math.sin(dec)+n*Math.cos(dec))/r;
            const mag=Math.sin(ia)**2+(Math.cos(ia)*cosDir)**2;
            const scale=Math.hypot(a,b)/mag;
            re*=scale;im*=scale;
          }else if(kind==="pseudo"){
            // Poisson relation: 4πG/μ0 × 1e-9 T/nT × 1e5 mGal/(m/s²).
            const scale=6.67430e-8*densityRatio/r;
            re*=scale;im*=scale;
          }
        }
      }else throw Error("未知平面算子");
      out[k]=src[k]*re-src[k+1]*im;out[k+1]=src[k]*im+src[k+1]*re;
    }
    if(kind==="power")return Array.from(bins.values(),([k,p,n])=>[k/n,p/n,n]).sort((a,b)=>a[0]-b[0]);
    fft2(out,w,h,true);
    return values.map((_,i)=>out[2*((Math.floor(i/nx)+oy)*w+i%nx+ox)]);
  }
  if(op==="contact"){
    const ex=filter("east"),nr=filter("north"),dz=filter("vdr");
    const tilt=ex.map((v,i)=>Math.atan2(dz[i],Math.hypot(v,nr[i])));
    const strength=ex.map((v,i)=>Math.hypot(v,nr[i],dz[i]));
    return contactDepth(g,tilt,strength,contact);
  }
  if(op==="euler")return eulerWindows(g,filter("east"),filter("north"),filter("vdr"),euler);
  if(["thdr","asa","tilt"].includes(op)){
    const ex=filter("east"),nyv=filter("north"),v=op==="thdr"?null:filter("vdr");
    return ex.map((a,i)=>{
      const b=Math.hypot(a,nyv[i]);
      return op==="thdr"?b:op==="asa"?Math.hypot(b,v[i]):Math.atan2(v[i],b)*180/Math.PI;
    });
  }
  return filter(op);
}
// 等效点源位于最低观测面下方的水平层，核函数 depth/r，去均值后做岭回归。
// Pool source locations by horizontal tiles, retaining every observation.
// Damped CGLS operates on the rectangular kernel without forming AᵀA.
function iterativeLevel(rows,cfg,shape,kernel,mean){
  const {depth,height,damping,nx,ny,tiles=16,iterations=150,tolerance=1e-6}=cfg;
  requireValid(Number.isInteger(tiles)&&tiles>=2&&tiles<=32&&Number.isInteger(iterations)&&iterations>0&&iterations<=500&&
    tolerance>0&&tolerance<1,"分块数须为 2–32，迭代上限为 1–500，相对阈值须在 0–1 之间");
  const bins=new Map(),n=rows.length;
  for(const [x,y] of rows){
    const i=Math.min(tiles-1,Math.floor((x-shape.x0)*tiles/((nx-1)*shape.dx)));
    const j=Math.min(tiles-1,Math.floor((y-shape.y0)*tiles/((ny-1)*shape.dy)));
    const id=j*tiles+i,bin=bins.get(id)||[0,0,0];
    bin[0]+=x;bin[1]+=y;bin[2]++;bins.set(id,bin);
  }
  const sources=Array.from(bins.values(),([x,y,c])=>[x/c,y/c]),m=sources.length;
  const A=n*m<=8000000?new Float64Array(n*m):null;
  const coefficient=(i,j)=>A?A[i*m+j]:kernel(rows[i][0],rows[i][1],rows[i][3],sources[j]);
  const residual=Float64Array.from(rows,r=>r[2]-mean);
  if(A)for(let i=0;i<n;i++){
    const [x,y,,z]=rows[i];
    for(let j=0;j<m;j++)A[i*m+j]=kernel(x,y,z,sources[j]);
  }
  const model=new Float64Array(m),gradient=new Float64Array(m),projection=new Float64Array(n);
  const norm=a=>a.reduce((sum,v)=>sum+v*v,0);
  function gradientNorm(){
    for(let j=0;j<m;j++)gradient[j]=-damping*damping*model[j];
    for(let i=0;i<n;i++)for(let j=0;j<m;j++)gradient[j]+=coefficient(i,j)*residual[i];
    return norm(gradient);
  }
  const start=gradientNorm(),direction=gradient.slice();
  let previous=start,step=0;
  while(previous>start*tolerance*tolerance&&step<iterations){
    for(let i=0;i<n;i++){
      let sum=0;
      for(let j=0;j<m;j++)sum+=coefficient(i,j)*direction[j];
      projection[i]=sum;
    }
    const alpha=previous/(norm(projection)+damping*damping*norm(direction));
    requireValid(Number.isFinite(alpha),"迭代数值异常，请检查阻尼和坐标");
    for(let j=0;j<m;j++)model[j]+=alpha*direction[j];
    for(let i=0;i<n;i++)residual[i]-=alpha*projection[i];
    const current=gradientNorm(),beta=current/previous;
    for(let j=0;j<m;j++)direction[j]=gradient[j]+beta*direction[j];
    previous=current;step++;
  }
  const relative=start?Math.sqrt(previous/start):0;
  requireValid(Number.isFinite(relative)&&Number.isFinite(norm(residual)),"迭代误差无效");
  shape.fit=Math.sqrt(norm(residual)/n);
  shape.iterative={matrixFree:!A,count:m,step,relative,converged:relative<=tolerance,tiles,tolerance,iterations,depth,damping,height};
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
    const x=shape.x0+i*shape.dx,y=shape.y0+j*shape.dy;
    let sum=mean;
    for(let k=0;k<m;k++)sum+=kernel(x,y,height,sources[k])*model[k];
    shape.values[j*nx+i]=sum;
  }
  return shape;
}
function levelGrid(rows,cfg){
  return clipCoverage(rows,fitLevelGrid(rows,cfg),cfg.radius,Boolean(cfg.clipHull));
}
function fitLevelGrid(rows,cfg){
  const {depth,height,damping,nx,ny}=cfg,n=rows.length;
  const iterative=cfg.method==="iterative";
  requireValid(n>=3&&n<=(iterative?1000000:700)&&rows.every(r=>r.length===4&&r.every(Number.isFinite)),
    iterative?"分块曲化平需 3–1000000 个带高程的测点":"直接曲化平需 3–700 个带高程的测点，大测网请用分块曲化平");
  let low=Infinity,high=-Infinity;
  for(const r of rows){low=Math.min(low,r[3]);high=Math.max(high,r[3]);}
  const base=low-depth;
  requireValid(depth>0&&damping>0&&height>=high,"源深与阻尼必须为正，目标面不得低于最高测点");
  const shape=gridRows(rows,{...cfg,method:"tps"},true);
  const mean=rows.reduce((s,r)=>s+r[2],0)/n;
  const kernel=(x,y,z,r)=>depth/Math.hypot(x-r[0],y-r[1],z-base);
  if(iterative)return iterativeLevel(rows,cfg,shape,kernel,mean);
  const A=rows.map(([x,y,,z])=>Float64Array.from(rows,r=>kernel(x,y,z,r)));
  const normal=rows.map(()=>new Float64Array(n+1));
  for(let i=0;i<n;i++){
    for(let j=0;j<n;j++){
      const v=A[i][j],row=normal[j];
      for(let k=0;k<=j;k++)row[k]+=v*A[i][k];
      row[n]+=v*(rows[i][2]-mean);
    }
  }
  for(let j=0;j<n;j++){
    for(let k=0;k<j;k++)normal[k][j]=normal[j][k];
    normal[j][j]+=damping*damping;
  }
  const coeff=solve(normal);
  function predict(x,y,z){
    let sum=mean;
    for(let i=0;i<n;i++)sum+=kernel(x,y,z,rows[i])*coeff[i];
    return sum;
  }
  shape.fit=Math.sqrt(rows.reduce((s,[x,y,v,z])=>s+(predict(x,y,z)-v)**2,0)/n);
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)
    shape.values[j*nx+i]=predict(shape.x0+i*shape.dx,shape.y0+j*shape.dy,height);
  return shape;
}
// Reid et al. (1990), DOI 10.1190/1.1442774. Plane at z=0, positive down.
// Eliminate the constant regional field by centering each window.
function eulerWindows(g,east,north,down,{index,width,stride,radius,minCount,maxError}){
  const {nx,ny,x0,y0,dx,dy,values}=g;
  requireValid(Number.isFinite(index)&&index>0&&index<=5&&Number.isInteger(width)&&width>=5&&width%2===1&&width<=Math.min(81,nx,ny),"构造指数须在 (0,5]，窗口须为 5–81 的奇数且不超过网格");
  requireValid(Number.isInteger(stride)&&stride>=1&&radius>0&&Number.isFinite(radius)&&Number.isInteger(minCount)&&minCount>=1&&maxError>0&&maxError<=1,"请检查步长、聚类半径、最少解数和相对误差");
  const half=(width-1)/2,n=width*width;
  const count=(1+Math.floor((nx-width)/stride))*(1+Math.floor((ny-width)/stride));
  requireValid(count<=30000&&count*n<=25000000,"窗口过多，请增加步长");
  const candidates=[];
  const rejected={flat:0,singular:0,bounds:0,error:0,smallCluster:0};
  const a=Array.from({length:4},()=>new Float64Array(n));
  const dot=(u,v)=>{let s=0;for(let i=0;i<n;i++)s+=u[i]*v[i];return s;};
  for(let y=half;y<ny-half;y+=stride)for(let x=half;x<nx-half;x+=stride){
    const avg=[0,0,0,0];
    let t=0;
    for(let j=-half;j<=half;j++)for(let i=-half;i<=half;i++){
      const k=(y+j)*nx+x+i;
      a[0][t]=east[k];a[1][t]=north[k];a[2][t]=down[k];
      a[3][t]=i*dx*east[k]+j*dy*north[k]+index*values[k];
      for(let h=0;h<4;h++)avg[h]+=a[h][t]/n;
      t++;
    }
    for(let h=0;h<4;h++)for(let k=0;k<n;k++)a[h][k]-=avg[h];
    const scale=a.map(v=>Math.sqrt(dot(v,v)));
    if(scale.some(v=>!Number.isFinite(v)||v===0)){rejected.flat++;continue;}
    const normal=[0,1,2].map(i=>a.map((v,j)=>dot(a[i],v)/scale[i]/scale[j]));
    const [ab,ac,bc]=[normal[0][1],normal[0][2],normal[1][2]];
    if(1+2*ab*ac*bc-ab*ab-ac*ac-bc*bc<1e-6){rejected.singular++;continue;}
    const [u,v,z]=solve(normal).map((q,i)=>q*scale[3]/scale[i]);
    if(!(z>0&&z<=width*Math.max(dx,dy)&&Math.abs(u)<=half*dx&&Math.abs(v)<=half*dy)){rejected.bounds++;continue;}
    let ss=0;
    for(let k=0;k<n;k++)ss+=(a[3][k]-u*a[0][k]-v*a[1][k]-z*a[2][k])**2;
    const error=Math.sqrt(ss)/scale[3];
    if(error<=maxError)candidates.push([x0+x*dx+u,y0+y*dy+v,z,(avg[3]-u*avg[0]-v*avg[1]-z*avg[2])/index,error]);
    else rejected.error++;
  }
  // Greedy seed-radius clustering in E,N,depth; each estimate votes once.
  const bins=new Map(),groups=[];
  for(const r of candidates.sort((a,b)=>a[4]-b[4])){
    const [x,y,z]=r.slice(0,3).map(t=>Math.floor(t/radius));
    requireValid([x,y,z].every(Number.isSafeInteger),"聚类半径过小，请增大半径");
    let group=null,best=radius;
    for(let i=x-1;i<=x+1;i++)for(let j=y-1;j<=y+1;j++)for(let k=z-1;k<=z+1;k++){
      for(const g of bins.get([i,j,k].join())||[]){
        const d=Math.hypot(g.seed[0]-r[0],g.seed[1]-r[1],g.seed[2]-r[2]);
        if(d<=best){best=d;group=g;}
      }
    }
    if(!group){
      group={seed:r,sum:[0,0,0,0,0],sq:[0,0,0],count:0};groups.push(group);
      const id=[x,y,z].join();if(!bins.has(id))bins.set(id,[]);bins.get(id).push(group);
    }
    group.count++;r.forEach((v,i)=>{group.sum[i]+=v;if(i<3)group.sq[i]+=v*v;});
  }
  const kept=groups.filter(g=>g.count>=minCount).sort((a,b)=>b.count-a.count);
  rejected.smallCluster=groups.length-kept.length;
  const clusters=kept.map(g=>[...g.sum.map(v=>v/g.count),g.count]);
  const clusterStats=kept.map(g=>{
    const mean=g.sum.slice(0,3).map(v=>v/g.count);
    const std=mean.map((m,i)=>Math.sqrt(Math.max(0,g.sq[i]/g.count-m*m)));
    return {e:mean[0],n:mean[1],z:mean[2],stdE:std[0],stdN:std[1],stdZ:std[2],count:g.count};
  });
  requireValid(clusters.length,"没有稳定解簇（弱场 "+rejected.flat+"，病态 "+rejected.singular+"，越界 "+rejected.bounds+"，高残差 "+rejected.error+"，小簇 "+rejected.smallCluster+"）");
  return {clusters,clusterStats,rejected,count,accepted:candidates.length,index,width,stride,radius,minCount,maxError};
}
// Vertical contact on a pole-reduced horizontal grid. Distances are metres.
function contactDepth({nx,ny,x0,y0,dx,dy},tilt,strength,{threshold,spacing,range}){
  requireValid(nx>=7&&ny>=7&&threshold>=0&&threshold<=1&&spacing>=Math.min(dx,dy)&&range>=Math.min(dx,dy)&&[threshold,spacing,range].every(Number.isFinite),"至少 7×7 节点，强度比例 0–1，间距和搜索半径不小于最小网格步长");
  const peak=strength.reduce((s,v)=>Math.max(s,v),0),step=.5*Math.min(dx,dy);
  requireValid(peak>0,"常量场没有可定位的接触带");
  const gradient=new Float64Array(nx*ny);
  for(let y=1;y<ny-1;y++)for(let x=1;x<nx-1;x++){
    const i=y*nx+x;
    gradient[i]=Math.hypot((tilt[i+1]-tilt[i-1])/(2*dx),(tilt[i+nx]-tilt[i-nx])/(2*dy));
  }
  const at=(a,x,y)=>{
    const i=Math.floor(x),j=Math.floor(y),k=j*nx+i,u=x-i,v=y-j;
    return (a[k]*(1-u)+a[k+1]*u)*(1-v)+(a[k+nx]*(1-u)+a[k+nx+1]*u)*v;
  };
  const rows=[],bins=new Map();
  function inspect(x,y){
    const E=x*dx,N=y*dy,bx=Math.floor(E/spacing),by=Math.floor(N/spacing);
    for(let a=bx-1;a<=bx+1;a++)for(let b=by-1;b<=by+1;b++)
      for(const [u,v] of bins.get(a+","+b)||[])if(Math.hypot(E-u,N-v)<spacing)return;
    const signal=at(strength,x,y)/peak;
    if(signal<threshold)return;
    const ge=(at(tilt,x+1,y)-at(tilt,x-1,y))/(2*dx);
    const gn=(at(tilt,x,y+1)-at(tilt,x,y-1))/(2*dy);
    const len=Math.hypot(ge,gn);
    if(!(len>0))return;
    const ux=ge/len/dx,uy=gn/len/dy;
    let kmax=at(gradient,x,y);
    function walk(sign){
      let prev=0;
      for(let j=1;j*step<=range;j++){
        const d=j*step,u=x+sign*ux*d,v=y+sign*uy*d;
        if(u<1||u>=nx-2||v<1||v>=ny-2)break;
        const angle=sign*at(tilt,u,v);
        if(angle<prev-1e-6)break;
        kmax=Math.max(kmax,at(gradient,u,v));
        if(angle>=Math.PI/4)return d-step+step*(Math.PI/4-prev)/(angle-prev);
        prev=angle;
      }
      return null;
    }
    const minus=walk(-1),plus=walk(1);
    if(!minus||!plus||!kmax)return;
    const id=bx+","+by;
    if(!bins.has(id))bins.set(id,[]);
    bins.get(id).push([E,N]);
    rows.push([x0+E,y0+N,1/kmax,(minus+plus)/2,minus,plus,signal]);
    requireValid(rows.length<=30000,"解点过多，请增大最小间距");
  }
  for(let y=2;y<ny-3;y++)for(let x=2;x<nx-3;x++){
    const i=y*nx+x,a=tilt[i];
    for(const stride of [1,nx]){
      const b=tilt[i+stride];
      if((a<0)===(b<0))continue;
      const t=a/(a-b);
      inspect(x+(stride===1?t:0),y+(stride===nx?t:0));
    }
  }
  requireValid(rows.length,"没有找到完整的 ±45° 配对，请检查化极、信号强度和搜索范围");
  return {threshold,spacing,range,rows};
}
// Leave-line-out cross-validation: holds out each parallel survey line and evaluates predictions at interior points.
function leaveLineOutCV(rows,cfg){
  requireValid(Array.isArray(rows)&&rows.length>=6,"留线交叉验证至少需要 6 个平面测点");
  const mode=cfg.axis||"auto";
  const groupAxis=axis=>{
    const keyIdx=axis==="ns"?0:1;
    const sorted=rows.slice().sort((a,b)=>a[keyIdx]-b[keyIdx]);
    const groups=[];
    let cur=null;
    for(const r of sorted){
      const c=r[keyIdx];
      const tol=Math.max(1e-8,Math.abs(c)*Number.EPSILON*16);
      if(!cur||Math.abs(c-cur.coord)>tol){
        cur={coord:c,rows:[]};groups.push(cur);
      }
      cur.rows.push(r);
    }
    return groups;
  };
  const gNS=groupAxis("ns"),gEW=groupAxis("ew");
  let axis=mode,lines;
  if(mode==="ns")lines=gNS;
  else if(mode==="ew")lines=gEW;
  else{
    // Pick the axis representing parallel flight lines (fewer distinct lines >= 3, preferring >= 2 pts per line).
    const okNS=gNS.length>=3&&gNS.every(g=>g.rows.length>=2);
    const okEW=gEW.length>=3&&gEW.every(g=>g.rows.length>=2);
    if(okNS&&(!okEW||gNS.length<=gEW.length)){axis="ns";lines=gNS;}
    else if(okEW){axis="ew";lines=gEW;}
    else throw Error("无法识别平行测线，请检查方向及每条线的测点数");
  }
  requireValid(lines.length>=3&&lines.every(g=>g.rows.length>=2),"留线交叉验证至少需要 3 条平行测线，每线至少两个点");
  requireValid(rows.every(r=>r.length<4||r[3]===rows[0][3]),"留线验证需要等高测点，请先核对观测高程");
  const method=cfg.method||"local";
  requireValid(["local","tps","kriging","curvature","bidirN","bidirE"].includes(method),"留线验证暂支持 local / tps / kriging / curvature / bidirN / bidirE");
  requireValid(cfg.maxLines==null||Number.isInteger(cfg.maxLines)&&cfg.maxLines>=3,"留线抽样至少需要 3 条线");
  const maxLines=Math.min(lines.length,cfg.maxLines||32);
  const sampleIdx=lines.length<=maxLines?lines.map((_,i)=>i):Array.from({length:maxLines},(_,k)=>Math.round(k*(lines.length-1)/(maxLines-1)));
  const evalCfg={
    method,nx:Math.min(65,Math.max(17,cfg.nx||41)),ny:Math.min(65,Math.max(17,cfg.ny||41)),
    range:cfg.range,neighbors:cfg.neighbors??12,power:cfg.power??2,
    radius:cfg.radius??0,clipHull:true,aniso:cfg.aniso||null
  };
  const perLine=[];
  let totalSq=0,totalAbs=0,totalBias=0,evaluated=0,skipped=0;
  for(const idx of sampleIdx){
    const held=lines[idx];
    if(idx===0||idx===lines.length-1){skipped+=held.rows.length;continue;}
    const heldSet=new Set(held.rows);
    const train=rows.filter(r=>!heldSet.has(r));
    let g;
    try{g=gridRows(train,evalCfg);}catch(e){throw Error("留出第 "+(idx+1)+" 线后网格化失败："+e.message);}
    let sq=0,abs=0,bias=0,cnt=0,mx=0;
    for(const [x,y,obs] of held.rows){
      const fx=(x-g.x0)/g.dx,fy=(y-g.y0)/g.dy;
      if(fx<0||fx>g.nx-1||fy<0||fy>g.ny-1){skipped++;continue;}
      const i0=Math.min(g.nx-2,Math.floor(fx)),j0=Math.min(g.ny-2,Math.floor(fy));
      const u=fx-i0,v=fy-j0,k0=j0*g.nx+i0;
      const mask=g.blankMask;
      if(mask&&((1-u)*(1-v)>0&&mask[k0]==="1"||u*(1-v)>0&&mask[k0+1]==="1"||(1-u)*v>0&&mask[k0+g.nx]==="1"||u*v>0&&mask[k0+g.nx+1]==="1")){skipped++;continue;}
      const pred=(g.values[k0]*(1-u)+g.values[k0+1]*u)*(1-v)+(g.values[k0+g.nx]*(1-u)+g.values[k0+g.nx+1]*u)*v;
      if(!Number.isFinite(pred)){skipped++;continue;}
      const err=pred-obs,ae=Math.abs(err);
      sq+=err*err;abs+=ae;bias+=err;if(ae>mx)mx=ae;cnt++;
    }
    if(cnt){
      perLine.push({line:idx+1,coord:held.coord,n:cnt,rmse:Math.sqrt(sq/cnt),mae:abs/cnt,bias:bias/cnt,maxAbs:mx});
      totalSq+=sq;totalAbs+=abs;totalBias+=bias;evaluated+=cnt;
    }
  }
  requireValid(evaluated>0,"留线验证无有效内部测点可评估（边缘线在训练凸包外）");
  return {axis,method,linesTested:perLine.length,linesTotal:lines.length,evaluated,skipped,unsampled:rows.length-evaluated-skipped,
    rmse:Math.sqrt(totalSq/evaluated),mae:totalAbs/evaluated,bias:totalBias/evaluated,perLine};
}
// Multi-window and structural-index stability sweep for 3D Euler deconvolution.
function eulerStability(g,opts){
  requireValid(g.nx<2048&&g.ny<2048,"Euler 扫描请先缩小网格到每轴 2048 节点以下");
  requireValid(opts.indices?.length||opts.index>0&&opts.index<=5,"构造指数须在 (0,5]");
  requireValid(opts.widths?.length||Number.isInteger(opts.width)&&opts.width%2===1&&opts.width>=5&&opts.width<=Math.min(81,g.nx,g.ny),"中心窗宽必须为不超过网格的 5–81 奇数");
  requireValid(!g.blankMask,"网格含空白节点，请先截取完整区域再进行频域处理");
  const east=spectral(g,{op:"east"}),north=spectral(g,{op:"north"}),down=spectral(g,{op:"vdr"});
  const limit=Math.min(81,g.nx,g.ny),maxW=limit-(limit%2===0?1:0);
  const rawWidths=Array.isArray(opts.widths)&&opts.widths.length?opts.widths:[opts.width-4,opts.width,opts.width+4];
  const widths=[...new Set(rawWidths.map(w=>Math.max(5,Math.min(maxW,w%2?w:w+1))).filter(w=>w>=5&&w<=maxW))];
  const rawIdx=Array.isArray(opts.indices)&&opts.indices.length?opts.indices:[Math.max(0.5,opts.index-0.5),opts.index,Math.min(5,opts.index+0.5)];
  const indices=[...new Set(rawIdx.filter(v=>Number.isFinite(v)&&v>0&&v<=5))];
  const cases=[];
  for(const index of indices)for(const width of widths){
    try{
      const r=eulerWindows(g,east,north,down,{index,width,stride:opts.stride,radius:opts.radius,minCount:opts.minCount,maxError:opts.maxError});
      const top=r.clusters[0],st=r.clusterStats[0];
      cases.push({index,width,ok:true,windows:r.count,accepted:r.accepted,clusters:r.clusters.length,
        topE:top[0],topN:top[1],topZ:top[2],stdZ:st.stdZ,stdH:Math.hypot(st.stdE,st.stdN),topCount:top[5],rejected:r.rejected});
    }catch(e){
      cases.push({index,width,ok:false,windows:0,accepted:0,clusters:0,reason:e.message});
    }
  }
  const okZ=cases.filter(c=>c.ok).map(c=>c.topZ);
  const depthSpread=okZ.length>=2?Math.max(...okZ)-Math.min(...okZ):null;
  return {cases,okCount:okZ.length,total:cases.length,depthSpread};
}
module.exports={coverageMask,convexHull,pointInConvexHull,gridRows,spectral,levelGrid,eulerWindows,eulerStability,contactDepth,leaveLineOutCV};
