// x 向右，z 向上。多边形依逆时针顺序积分，磁化差沿区域主场。
"use strict";
// Symmetric demagnetization tensor in profile, transverse and up axes.
function demagVector(t,chi,[x,y,z]){
  if(!Array.isArray(t)||t.length!==6||!t.every(Number.isFinite))throw Error("退磁张量需六个数值");
  const [xx,yy,zz,xy,xz,yz]=t;
  const det=(a,b,c,d,e,f)=>a*b*c+2*d*e*f-a*f*f-b*e*e-c*d*d;
  if(Math.abs(xx+yy+zz-1)>1e-6||Math.min(xx,yy,zz,xx*yy-xy*xy,xx*zz-xz*xz,yy*zz-yz*yz,det(...t))< -1e-10)
    throw Error("退磁张量须半正定且对角线之和为 1");
  const [a,b,c,d,e,f]=t.map((v,i)=>v*chi+Number(i<3));
  const D=det(a,b,c,d,e,f);
  if(a<=0||a*b-d*d<=0||D<=1e-9)throw Error("退磁响应矩阵非正定或接近奇异");
  return [((b*c-f*f)*x+(e*f-c*d)*y+(d*f-b*e)*z)/D,
    ((e*f-c*d)*x+(a*c-e*e)*y+(d*e-a*f)*z)/D,
    ((d*f-b*e)*x+(d*e-a*f)*y+(a*b-d*d)*z)/D];
}
function edgesFor(body, field, kind) {
  const [inc, dec, strength, azimuth] = field;
  const rad = Math.PI / 180;
  const u = Math.cos(inc * rad) * Math.cos((dec - azimuth) * rad);
  const v = -Math.sin(inc * rad);
  const w = Math.cos(inc*rad)*Math.sin((dec-azimuth)*rad);
  if(kind==="chi"&&(body.demag||0)>0&&body.demagTensor)throw Error("不可同时设置标量退磁因子与退磁张量");
  const induced = kind === "M" ? body.M*400*Math.PI : body.chi*strength/(1+(body.demag||0)*body.chi);
  const mr = (body.Mr||0)*400*Math.PI, ir=(body.Ir||0)*rad, dr=((body.Dr||0)-azimuth)*rad;
  let mx=u*induced+mr*Math.cos(ir)*Math.cos(dr);
  let my=w*induced+mr*Math.cos(ir)*Math.sin(dr);
  let mz=v*induced-mr*Math.sin(ir);
  if(kind==="chi"&&body.demagTensor)[mx,my,mz]=demagVector(body.demagTensor,body.chi,[mx,my,mz]);
  const magnet=u*mx+w*my+v*mz;
  const edges = [];
  body.points.forEach(([x, z], i) => {
    const [x2, z2] = body.points[(i + 1) % body.points.length];
    const length = Math.hypot(x2 - x, z2 - z);
    if (length < 1e-10) return;
    const tx = (x2 - x) / length, tz = (z2 - z) / length;
    const normal = u * tz - v * tx;
    const tangent = u * tx + v * tz;
    const mn = mx*tz-mz*tx;
    edges.push({x, z, length, tx, tz, g: 2 * 6.67430e-6 * body.rho * tx,
      logWeight: mn*tangent/(2*Math.PI), angleWeight: mn*normal/(2*Math.PI),
      crossWeight:(mn*w+my*normal)/(2*Math.PI), endWeight:my*w/(2*Math.PI)});
  });
  return {edges, magnet};
}

const unitCache = new Map();
function solveModel(p, xs, zs, grid=false, cache=false) {
  const count = grid ? xs.length * zs.length : xs.length;
  const grav = new Float64Array(count), mag = new Float64Array(count);
  grav.fill(p.offset?.[0]||0);
  mag.fill(p.offset?.[1]||0);
  const signature=cache?JSON.stringify([xs,zs,p.field,p.kind]):"";
  for (const [index, body] of p.bodies.entries()) {
    if (!body.active) continue;
    const id=cache?signature+JSON.stringify(body):"";
    const hit=cache&&unitCache.get(index);
    if(hit&&hit.id===id){
      for(let j=0;j<count;j++){grav[j]+=hit.g[j];mag[j]+=hit.m[j];}
      continue;
    }
    const g=new Float64Array(count),m=new Float64Array(count);
    const {edges, magnet} = edgesFor(body, p.field, p.kind);
    for (let j = 0; j < count; j++) {
      const x = xs[j % xs.length], z = grid ? zs[Math.floor(j / xs.length)] : zs[j];
      let gravity = 0, projection = 0, winding = 0;
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const dx = x - e.x, dz = z - e.z;
        const a = dx * e.tx + dz * e.tz, b = dx * e.tz - dz * e.tx;
        const end = e.length - a;
        const log1 = .5 * Math.log(a*a + b*b + 1e-24);
        const log2 = .5 * Math.log(end*end + b*b + 1e-24);
        const angle = Math.atan2(b * e.length, b*b - a*end);
        if(!body.half){
          gravity += e.g * (end*log2 + a*log1 + b*angle - e.length);
          projection += e.logWeight * (log1 - log2) + e.angleWeight * angle;
        }else{
          // 侧面矩形的势积分、立体角及两个端面的磁荷项。
          for(let side=0;side<2;side++){
            const h=body.half[side],B=Math.abs(b),d=Math.hypot(b,h,1e-12);
            const R=Math.hypot(a,b,1e-12),S=Math.hypot(end,b,1e-12);
            const near=Math.asinh(h/R),far=Math.asinh(h/S);
            const edge=Math.asinh(a/d)+Math.asinh(end/d);
            const omega=Math.sign(b)*(Math.atan2(a*h,B*Math.hypot(R,h))+Math.atan2(end*h,B*Math.hypot(S,h)));
            gravity-=e.g*(a*near+end*far+h*edge-b*omega)/2;
            projection+=(e.logWeight*(far-near)+e.angleWeight*omega+
                         e.crossWeight*(side?edge:-edge)-e.endWeight*(omega-Math.sign(h)*angle))/2;
          }
        }
        winding += angle;
      }
      g[j]=gravity;
      // 离散测点恰落在有限体端面时取内、外侧极限的均值，与原生核一致。
      const weight=!body.half?1:body.half.some(h=>h<0)?0:body.half.includes(0)?.5:1;
      m[j]=projection+weight*Math.round(-winding/(2*Math.PI))*magnet;
      grav[j]+=g[j];mag[j]+=m[j];
    }
    if(cache)unitCache.set(index,{id,g,m});
  }
  return {grav, mag};
}

function demagEigen(t){
  if(!Array.isArray(t)||t.length!==6||!t.every(Number.isFinite))throw Error("退磁张量需六个数值");
  const [xx,yy,zz,xy,xz,yz]=t;
  const A=[[xx,xy,xz],[xy,yy,yz],[xz,yz,zz]];
  const V=[[1,0,0],[0,1,0],[0,0,1]];
  for(let iter=0;iter<40;iter++){
    let p=0,q=1,mx=Math.abs(A[0][1]);
    if(Math.abs(A[0][2])>mx){p=0;q=2;mx=Math.abs(A[0][2]);}
    if(Math.abs(A[1][2])>mx){p=1;q=2;mx=Math.abs(A[1][2]);}
    if(mx<1e-13)break;
    const phi=0.5*Math.atan2(2*A[p][q],A[q][q]-A[p][p]),c=Math.cos(phi),s=Math.sin(phi);
    const app=A[p][p],aqq=A[q][q],apq=A[p][q];
    A[p][p]=c*c*app-2*s*c*apq+s*s*aqq;
    A[q][q]=s*s*app+2*s*c*apq+c*c*aqq;
    A[p][q]=A[q][p]=0;
    for(let r=0;r<3;r++)if(r!==p&&r!==q){
      const arp=A[r][p],arq=A[r][q];
      A[r][p]=A[p][r]=c*arp-s*arq;A[r][q]=A[q][r]=s*arp+c*arq;
    }
    for(let r=0;r<3;r++){
      const vrp=V[r][p],vrq=V[r][q];
      V[r][p]=c*vrp-s*vrq;V[r][q]=s*vrp+c*vrq;
    }
  }
  const pairs=[0,1,2].map(i=>({val:A[i][i],vec:[V[0][i],V[1][i],V[2][i]]})).sort((a,b)=>b.val-a.val);
  const trace=xx+yy+zz,minEig=pairs[2].val;
  return {values:pairs.map(p=>p.val),vectors:pairs.map(p=>p.vec),trace,valid:Math.abs(trace-1)<=1e-6&&minEig>=-1e-10};
}
// Rotate symmetric 3x3 demagnetization tensor around vertical z-axis by azimuthDeg (clockwise from N).
function rotateDemagTensor(t,azimuthDeg){
  if(!Array.isArray(t)||t.length!==6||!t.every(Number.isFinite)||!Number.isFinite(azimuthDeg))throw Error("退磁张量或方位角无效");
  const rad=azimuthDeg*Math.PI/180,c=Math.cos(rad),s=Math.sin(rad);
  const [xx,yy,zz,xy,xz,yz]=t;
  const N=[[xx,xy,xz],[xy,yy,yz],[xz,yz,zz]];
  const R=[[c,s,0],[-s,c,0],[0,0,1]];
  const T=[[0,0,0],[0,0,0],[0,0,0]],O=[[0,0,0],[0,0,0],[0,0,0]];
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)for(let k=0;k<3;k++)T[i][j]+=R[i][k]*N[k][j];
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)for(let k=0;k<3;k++)O[i][j]+=T[i][k]*R[j][k];
  return [O[0][0],O[1][1],O[2][2],0.5*(O[0][1]+O[1][0]),0.5*(O[0][2]+O[2][0]),0.5*(O[1][2]+O[2][1])];
}
function validateLayeredBackground(layers,extent,minTerrain=Infinity){
  if(!Array.isArray(layers))throw Error("背景层列表无效");
  if(!layers.length)return [];
  const [a,b]=extent;
  if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a)throw Error("测线范围无效");
  const norm=layers.map((ly,i)=>{
    const [top,bottom,rho,M,chi]=ly;
    if(![top,bottom,rho,M,chi].every(Number.isFinite)||top<=bottom)throw Error("第 "+(i+1)+" 层数值或厚度无效");
    if(Number.isFinite(minTerrain)&&top>=minTerrain)throw Error("第 "+(i+1)+" 层顶面 ("+top+") 须低于最低地形 ("+minTerrain+")");
    return {top,bottom,rho,M,chi};
  }).sort((x,y)=>y.top-x.top);
  for(let i=1;i<norm.length;i++){
    if(norm[i].top>norm[i-1].bottom)throw Error("背景层之间存在重叠（"+norm[i].top+" > "+norm[i-1].bottom+"）");
  }
  return norm;
}
if (typeof module !== "undefined") {
  module.exports = {demagVector,demagEigen,rotateDemagTensor,validateLayeredBackground,edgesFor,solveModel};
} else if (typeof document === "undefined") {
  self.onmessage = ({data}) => {
    try {
      const {grav, mag} = solveModel(data.p, data.xs, data.zs, true);
      self.postMessage({grav, mag}, [grav.buffer, mag.buffer]);
    } catch (error) {
      self.postMessage({error: error.message});
    }
  };
}
