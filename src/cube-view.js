"use strict";
function GWCubeView({idx,row,raw,velocity,modelRecord,download,theme}){
 const d=document.createElement("dialog");d.id="volumeDialog";
 d.innerHTML=`<header><strong>三维地震体</strong><select id="coords"><option value="cdp">CDP 坐标</option><option value="source">震源坐标</option></select>
 <select id="cut"><option>Inline</option><option>Crossline</option><option>时间平面</option><option>深度平面</option><option>任意折线</option></select>
 <label>IL<input type="number" id="il"></label><label>XL<input type="number" id="xl"></label>
 <label>双程时 ms<input type="number" id="ms" step="any"></label><label>深度 m<input type="number" id="metres" step="any"></label>
 <button id="slice" class="primary">生成切片</button><button id="csv">CSV</button><button id="png">PNG</button><button id="exit">返回剖面</button></header>
 <section><label>折线 E,N（m）<input id="vertices" placeholder="东,北；东,北"></label><small>点击平面定位，Shift + 单击追加折点。原始振幅，空间双线性、时间线性插值，灰色表示缺失。</small></section>
 <p role="status"></p><canvas></canvas>`;
 document.body.append(d);d.showModal();
 const q=id=>d.querySelector("#"+id),msg=d.querySelector("p"),cv=d.querySelector("canvas"),ctx=cv.getContext("2d");
 let geo,seq=0,output,hit;
 const disable=()=>{output=null;q("csv").disabled=q("png").disabled=true};
 q("exit").onclick=()=>d.close();d.onclose=()=>{seq++;d.remove()};
 d.oninput=()=>{seq++;disable();msg.textContent="参数已变化，请重新生成切片"};
 function setup(){
   disable();geo=null;hit=null;ctx.clearRect(0,0,cv.width,cv.height);
   try{
     if(idx.measurement!==1)throw Error("请先确认二进制头坐标单位为米");
     geo=GWCube.geometry(idx.traces.length,row,q("coords").value);
     const {i0,j0,ni,nj,di,dj,time0,time1}=geo.info;
     for(const [id,base,count,step] of [["il",i0,ni,di],["xl",j0,nj,dj]]){
       Object.assign(q(id),{min:base,max:base+(count-1)*step,step,value:base+Math.floor(count/2)*step});
     }
     q("ms").value=(time0+time1)/2;
     q("metres").value=velocity().depth(+q("ms").value);
     q("vertices").value=[geo.xy(i0,j0),geo.xy(i0+di*(ni-1),j0+dj*(nj-1))].map(a=>a.join(",")).join(";");
     run();
   }catch(e){msg.textContent=e.message}
 }
 function run(){render().catch(e=>{msg.textContent=e.message;disable()})}
 async function render(){
   if(!geo)return;
   const my=++seq;disable();hit=null;
   const mode=q("cut").selectedIndex,horizontal=mode===2||mode===3;
   const {i0,j0,ni,nj,di,dj,missing,time0,time1,si,sj,azimuth,error}=geo.info;
   const i=q("il").valueAsNumber,j=q("xl").valueAsNumber;
   if(!q("il").checkValidity()||!q("xl").checkValidity()||!Number.isFinite(i+j))throw Error("请使用有效线号");
   const t=mode===3?velocity().time(q("metres").valueAsNumber):q("ms").valueAsNumber;
   if(!(t>=time0&&t<=time1))throw Error("切片超出时间范围 "+time0+" – "+time1+" ms");
   q("ms").value=t;
   if(mode!==3)q("metres").value=velocity().depth(t);
   const positions=mode===4?GWCube.path(q("vertices").value.split(/[;；]/).map(s=>s.trim().split(/[,，]/).map(Number)),Math.min(si,sj)):null;
   const w=positions?positions.length:mode===1?ni:nj,h=horizontal?ni:Math.min(idx.max,1200);
   if(w>4096||w*h>2500000||horizontal&&w*h>100000)throw Error("请分区查看，平面最多 10 万道，单幅不超过 250 万样点");
   const values=new Float64Array(w*h).fill(NaN),columns=[];
   let peak=0;
   for(let x=0;x<w;x++){
     const coord=positions?geo.ij(...positions[x]):[mode===1?i0+di*x:i,mode===1?j:j0+dj*x];
     columns.push(coord);
     for(let y=0;y<(horizontal?h:1);y++){
       if(my!==seq)return;
       const weights=geo.weights(horizontal?i0+y*di:coord[0],coord[1]);
       if(!weights.length)continue;
       const entries=await Promise.all(weights.map(async([k,b])=>[await raw(k),row(k),b]));
       for(let z=horizontal?y:0;z<(horizontal?y+1:h);z++){
         const time=horizontal?t:time0+(time1-time0)*z/(h-1);
         let v=0;for(const [a,r,b] of entries)v+=GWCube.sample(a,r,time)*b;
         if(Number.isFinite(v)){values[z*w+x]=v;peak=Math.max(peak,Math.abs(v))}
       }
     }
     if(!(x%25))msg.textContent="读取原始振幅　"+(x+1)+" / "+w;
   }
   if(my!==seq)return;
   const title=q("cut").value+"　IL "+i+"　XL "+j+"　"+t.toFixed(2)+" ms"+(mode===3?"　"+q("metres").value+" m":"");
   const meta={source:idx.hash,geometry:geo.info,mode:q("cut").value,i,j,twtMs:t,velocity:modelRecord(),positions,
     vertical:horizontal?"Inline":"TWT ms",interpolation:"bilinear XY; linear time",width:w,height:h};
   const tmp=document.createElement("canvas");tmp.width=w;tmp.height=h;
   const c=tmp.getContext("2d"),img=c.createImageData(w,h);
   values.forEach((v,k)=>{
     const a=v/(peak||1),m=Math.abs(a);
     img.data.set(Number.isFinite(v)?[248-m*(a<0?216:68),248-m*(a<0?157:189),248-m*(a<0?114:206),255]:[170,170,170,255],4*k);
   });
   c.putImageData(img,0,0);
   cv.width=2400;cv.height=1320;ctx.scale(2,2);ctx.fillStyle="#fff";ctx.fillRect(0,0,1200,660);
   ctx.font="15px Microsoft YaHei UI";ctx.fillStyle="#1d1f21";ctx.fillText(title,30,28);
   ctx.imageSmoothingEnabled=false;ctx.drawImage(tmp,395,74,770,515);
   const u=(j-j0)/dj/(nj-1),v=(i-i0)/di/(ni-1),f=(t-time0)/(time1-time0);
   const line=(a,b,color="#687c85")=>{ctx.strokeStyle=color;ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke()};
   const xyz=(a,b,z)=>[165+144*a-120*b,336+64*a+80*b+144*z];
   for(const a of [0,1])for(const b of [0,1]){
     line(xyz(0,a,b),xyz(1,a,b));line(xyz(a,0,b),xyz(a,1,b));line(xyz(a,b,0),xyz(a,b,1));
   }
   const map=(a,b)=>[36+264*a,76+193*b];
   ctx.strokeRect(36,76,264,193);ctx.fillText("平面定位　XL →　IL ↓",36,59);
   ctx.fillText("三维定位　TWT ↓",36,321);
   if(!positions){
     ctx.save();
     const [x,y]=horizontal?xyz(0,0,f):mode===0?xyz(0,v,0):xyz(u,0,0);
     ctx.transform(mode===1?-120:144,mode===1?80:64,horizontal?-120:0,horizontal?80:144,x,y);
     ctx.drawImage(tmp,0,0,1,1);ctx.restore();
   }
   for(const z of [0,1]){
     line(xyz(0,v,z),xyz(1,v,z),"#b43b2a");line(xyz(u,0,z),xyz(u,1,z),"#205b86");
   }
   for(const a of [0,1]){
     line(xyz(0,a,f),xyz(1,a,f),"#1b4d5c");line(xyz(a,0,f),xyz(a,1,f),"#1b4d5c");
   }
   line(xyz(u,v,0),xyz(u,v,1),"#b43b2a");
   if(positions){
     for(const z of [0,1]){
       let prev;
       for(const [a,b] of columns){
         const point=xyz((b-j0)/dj/(nj-1),(a-i0)/di/(ni-1),z);
         if(prev)line(prev,point,"#00765b");prev=point;
       }
     }
   }
   const cross=(x,y)=>{ctx.fillStyle="#d58a10";ctx.beginPath();ctx.arc(x,y,5,0,2*Math.PI);ctx.fill()};
   cross(...xyz(u,v,f));
   line(map(0,v),map(1,v),"#b43b2a");line(map(u,0),map(u,1),"#205b86");
   if(positions){
     let prev;for(const [a,b] of columns){const point=map((b-j0)/dj/(nj-1),(a-i0)/di/(ni-1));if(prev)line(prev,point,"#00765b");prev=point}
   }
   cross(...map(u,v));
   const X=mode===1?v:u,Y=horizontal?v:f;
   const track=positions?columns.reduce((a,[il,xl],k)=>Math.hypot(il-i,xl-j)<Math.hypot(columns[a][0]-i,columns[a][1]-j)?k:a,0)/(w-1):X;
   line([395+770*track,74],[395+770*track,589],"#b43b2a");
   line([395,74+515*Y],[1165,74+515*Y],"#205b86");
   ctx.fillStyle="#1d1f21";
   for(let k=0;k<=5;k++){
     const y=horizontal?i0+di*(ni-1)*k/5:time0+(time1-time0)*k/5;
     ctx.fillText(y.toFixed(1),321,80+515*k/5);
     const x=positions?positions.at(-1)[2]*k/5:mode===1?i0+di*(ni-1)*k/5:j0+dj*(nj-1)*k/5;
     ctx.fillText(x.toFixed(1),379+770*k/5,612);
   }
   ctx.fillText(meta.vertical+"　/　"+(positions?"里程 m":mode===1?"Inline":"Crossline"),395,55);
   ctx.fillText("振幅 ±"+peak.toPrecision(4)+"　红正蓝负　缺失留灰　"+q("coords").value+"　"+idx.hash.slice(0,12),395,645);
   const [east,north]=geo.xy(i,j);
   msg.textContent=ni+" × "+nj+"　缺道 "+missing+"　IL / XL 间距 "+si.toFixed(2)+" / "+sj.toFixed(2)+" m　IL 方位 "+azimuth.toFixed(2)+"°　拟合偏差 ≤ "+error.toFixed(2)+" m　E "+east.toFixed(2)+"　N "+north.toFixed(2);
   hit=e=>{
     const x=e.offsetX*1200/cv.clientWidth,y=e.offsetY*660/cv.clientHeight;
     let a,b;
     if(x>=36&&x<=300&&y>=76&&y<=269){
       a=i0+di*Math.round((ni-1)*(y-76)/193);b=j0+dj*Math.round((nj-1)*(x-36)/264);
       if(e.shiftKey){q("vertices").value+=(q("vertices").value?";":"")+geo.xy(a,b).join(",");q("cut").selectedIndex=4}
     }else if(x>=395&&x<=1165&&y>=74&&y<=589){
       [a,b]=columns[Math.round((w-1)*(x-395)/770)];
       if(horizontal)a=i0+di*Math.round((ni-1)*(y-74)/515);
       else q("ms").value=time0+(time1-time0)*(y-74)/515;
     }else return;
     q("il").value=i0+di*Math.round((a-i0)/di);q("xl").value=j0+dj*Math.round((b-j0)/dj);run();
   };
   output={values,meta};q("csv").disabled=q("png").disabled=false;
 }
 cv.onclick=e=>hit?.(e);
 q("coords").onchange=setup;q("slice").onclick=run;q("cut").onchange=run;
 q("png").onclick=()=>cv.toBlob(b=>download(b,"slice.png"));
 q("csv").onclick=()=>{
   const {values,meta}=output,lines=["# "+JSON.stringify(meta)];
   for(let y=0;y<meta.height;y++)lines.push(Array.from(values.subarray(y*meta.width,(y+1)*meta.width),v=>Number.isFinite(v)?v:"").join(","));
   download(new Blob([lines.join("\n")]),"slice.csv");
 };
 setup();
}
