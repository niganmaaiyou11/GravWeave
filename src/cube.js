"use strict";
const GWCube=(()=>{
 function geometry(n,row,source="cdp"){
   const ids=new Map(),ils=new Set(),xls=new Set();
   let dup=0,time0=Infinity,time1=-Infinity,s=0,t=0,e=0,f=0;
   for(let k=0;k<n;k++){
     const r=row(k),i=r.inline,j=r.crossline,key=i+","+j;
     const x=source==="cdp"?r.cdpX:r.x,y=source==="cdp"?r.cdpY:r.y;
     if(r.units!==1||![x,y,i,j,r.delay,r.interval].every(Number.isFinite)||!Number.isInteger(i)||!Number.isInteger(j))
       throw Error("需要米制平面坐标和整数线号，请先核对道头映射");
     if(ids.has(key)){dup++;continue}
     ids.set(key,{x,y,i,j,k});ils.add(i);xls.add(j);s+=i;t+=j;e+=x;f+=y;
     time0=Math.min(time0,r.delay);time1=Math.max(time1,r.delay+(r.n-1)*r.interval/1000);
   }
   if(dup)throw Error("发现 "+dup+" 个重复线号组合，请先选定单一叠后道集");
   if(ils.size<2||xls.size<2||time1<=time0)throw Error("缺少三维线号或时间范围，请在二维剖面核对 Inline / Crossline");
   const I=[...ils].sort((a,b)=>a-b),J=[...xls].sort((a,b)=>a-b);
   const increment=list=>list.slice(1).reduce((a,v,i)=>Math.min(a,v-list[i]),Infinity);
   const di=increment(I),dj=increment(J);
   if(I.some(v=>(v-I[0])%di)||J.some(v=>(v-J[0])%dj))throw Error("线号间隔不规则，请先核对道头");
   const ni=(I.at(-1)-I[0])/di+1,nj=(J.at(-1)-J[0])/dj+1;
   if(ni*nj>4000000)throw Error("三维索引超过 400 万格，请分区");
   s/=n;t/=n;e/=n;f/=n;
   let a=0,b=0,c=0,d=0,g=0,h=0,l=0;
   for(const {x,y,i,j} of ids.values()){
     const u=(i-s)/di,v=(j-t)/dj;
     a+=u*u;b+=u*v;c+=v*v;d+=u*(x-e);g+=v*(x-e);h+=u*(y-f);l+=v*(y-f);
   }
   const det=a*c-b*b;
   if(!(det>0))throw Error("测网退化为单线");
   const A=(d*c-g*b)/det,B=(g*a-d*b)/det,C=(h*c-l*b)/det,D=(l*a-h*b)/det;
   const area=A*D-B*C,si=Math.hypot(A,C),sj=Math.hypot(B,D);
   if(!(Math.abs(area)>.01*si*sj))throw Error("坐标无法定位三维测网，请切换坐标来源或改用逐道查看");
   const xy=(i,j)=>[e+A*(i-s)/di+B*(j-t)/dj,f+C*(i-s)/di+D*(j-t)/dj];
   const ij=(x,y)=>[s+di*((x-e)*D-(y-f)*B)/area,t+dj*((y-f)*A-(x-e)*C)/area];
   let error=0;
   for(const pt of ids.values()){
     const [x,y]=xy(pt.i,pt.j);error=Math.max(error,Math.hypot(x-pt.x,y-pt.y));
   }
   if(error>Math.min(si,sj)*.45)throw Error("坐标拟合偏差 "+error.toFixed(2)+" m，超出规则旋转测网容差");
   const info={source,i0:I[0],j0:J[0],ni,nj,di,dj,si,sj,azimuth:(Math.atan2(A,C)*180/Math.PI+360)%360,
     missing:ni*nj-n,error,time0,time1,origin:xy(I[0],J[0]),inlineVector:[A,C],crosslineVector:[B,D]};
   function weights(i,j){
     const u=(i-I[0])/di,v=(j-J[0])/dj;
     if(!Number.isFinite(u+v)||u< -1e-7||v< -1e-7||u>ni-1+1e-7||v>nj-1+1e-7)return [];
     const res=[];
     for(const k of new Set([Math.floor(u),Math.ceil(u)]))for(const m of new Set([Math.floor(v),Math.ceil(v)])){
       const w=(1-Math.abs(k-u))*(1-Math.abs(m-v));
       if(w<1e-7)continue;
       const pt=ids.get((I[0]+k*di)+","+(J[0]+m*dj));
       if(!pt)return [];
       res.push([pt.k,w]);
     }
     return res;
   }
   return {info,xy,ij,weights};
 }
 function path(vertices,step){
   const out=[];
   if(vertices.length<2||!(step>0))throw Error("至少指定两个不同的平面坐标");
   let distance=0;
   for(let k=1;k<vertices.length;k++){
     const [x,y]=vertices[k-1],[X,Y]=vertices[k],length=Math.hypot(X-x,Y-y),n=Math.ceil(length/step);
     if(!Number.isFinite(length)||!length||n+out.length>2048)throw Error("折线顶点无效或超过 2048 个采样位置");
     for(let j=k===1?0:1;j<=n;j++)out.push([x+(X-x)*j/n,y+(Y-y)*j/n,distance+length*j/n]);
     distance+=length;
   }
   return out;
 }
 function sample(v,r,time){
   const a=(time-r.delay)*1000/r.interval;
   if(!Number.isFinite(a)||a< -1e-8||a>v.length-1+1e-8)return NaN;
   const i=Math.max(0,Math.min(v.length-1,Math.floor(a)));
   return v[i]+(a-i)*((v[i+1]??v[i])-v[i]);
 }
 return {geometry,path,sample};
})();
if(typeof module!=="undefined")module.exports=GWCube;
