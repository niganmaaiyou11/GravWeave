"use strict";
const GWJoint=(()=>{
 const core=GWJointCore;
 function context(){
   const index=GWAssets.current();
   if(!index)throw Error("请先导入 SEG-Y 或重新定位外部资料");
   const asset=p.externalAssets.find(a=>a.hash===index.hash),state=asset.state||{};
   const channels={};
   for(const key of ["grav","mag"])if(processed[key]?.compatible)channels[key]=processed[key].rows;
   if(!Object.keys(channels).length)throw Error("需要有效重力或磁力观测");
   return {index,state,channels};
 }
 function connect(cfg){
   const c=context();
   if(cfg.version){
     const version=c.state.versions?.find(v=>v.name===cfg.version);
     if(!version)throw Error("所选解释版本已不存在，请重新配准");
     c.state={...c.state,points:version.points};
   }
   const reg=core.align(c.index,c.state,p,c.channels,cfg);
   const identity=JSON.stringify([cfg,p.id,p.lineName,p.crs,p.east,p.north,p.verticalDatum,p.field,p.height,p.kind,p.terrain,c.channels,
     c.state.changes,c.state.points,c.state.options?.model,c.state.options?.velocity,c.state.options?.gradient,c.state.options?.layers,c.state.options?.datum,
     c.state.options?.datumMode,c.state.options?.datumSlope,c.state.options?.datumTable,c.state.options?.datumHeader,c.state.options?.origin]);
   return {...c,cfg,reg,identity};
 }
 async function digest(s){
   return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),a=>a.toString(16).padStart(2,"0")).join("");
 }
 function setup(invert=false){
   const {index,state}=context(),last=p.jointLink?.hash===index.hash?p.jointLink:{},o=state.options||{};
   const segments=[...new Set([...(state.points||[]),...(state.versions||[]).flatMap(v=>v.points)].filter(a=>a.kind==="层位").map(a=>a.segment))];
   fieldsDialog("重磁震配准　"+index.file.name,[
     ["定位方式",last.mode||"project",[["project","震源东、北坐标（米）"],["manual","已知起始里程与有符号道距"]]],
     ["震源坐标 EPSG",last.source||p.crs||"","text"],["横向容差 m",last.tolerance??20],
     ["首道里程 m",last.start??(+o.origin||0)],["有符号道距 m",last.step??(+o.spacing||0)],
     ["纵轴",invert||last.depth?"depth":"time",[["time","仅时间，水平联动"],["depth","由已保存速度模型换算高程"]]],
     ["地震高程基准",last.datum||"","text"],
     ["解释层位",last.segment||segments[0]||"",segments.length?segments.map(s=>[s,s]):[["","无拾取"]]],
     ["解释版本",last.version||"",[["","当前解释"],...(state.versions||[]).map(v=>[v.name,v.name])]]
   ],([mode,source,tolerance,start,step,axis,datum,segment,version])=>{
     const cfg={hash:index.hash,line:p.id,mode,source,tolerance,start,step,depth:axis==="depth",datum:datum.trim(),segment,version};
     const c=connect(cfg);
     if(invert&&!c.reg.points.some(a=>a.kind==="层位"&&a.segment===segment&&a.confidence>0))throw Error("所选版本与重叠范围内没有此层位的有效拾取");
     if(invert&&(!cfg.depth||!cfg.segment))throw Error("约束反演需要高程轴和已拾取的层位");
     p.jointLink=cfg;updateDirty();
     setTimeout(()=>{try{if(invert)configure(c);else show(c).catch(reportFailure)}catch(e){reportFailure(e)}},0);
   },"配准与预览");
   const toggle=()=>{
     [1,2,3,4].forEach(i=>$("arg"+i).parentElement.hidden=($("arg0").value==="manual")===(i<3));
     $("arg6").parentElement.hidden=$("arg5").value==="time";
   };
   $("arg0").onchange=$("arg5").onchange=toggle;toggle();
   $("dialogBody").append("手工配准须自行核对测线，反向道距填负值。深度模式使用剖面中已写入工区的速度与基准高程。");
 }
 function summary(r){
   return "共同里程 "+r.lo.toFixed(1)+"–"+r.hi.toFixed(1)+" m　"+(r.reverse?"反向":"正向")+"　"+
     (r.max===null?"手工标定，未核验横向偏离":"最大偏离 "+r.max.toFixed(2)+" m")+"　重磁线性插值 / 地震最近道";
 }
 function modal(title){
   // The native close event may still be queued when the next review opens.
   document.querySelectorAll("dialog#sgReview:not([open])").forEach(old=>old.remove());
   const d=document.createElement("dialog");d.id="sgReview";d.className="joint";
   d.innerHTML='<header><strong></strong><button>关闭</button></header><section></section><p></p><canvas></canvas><output></output><article></article>';
   d.querySelector("strong").textContent=title;d.querySelector("button").onclick=()=>d.close();
   d.onclose=()=>d.remove();document.body.append(d);d.showModal();
   return d;
 }
 function action(d,title,fn){
   const b=document.createElement("button");b.textContent=title;
   b.onclick=async()=>{try{await fn(b)}catch(e){d.querySelector("output").textContent=e.message}};
   d.querySelector("section").append(b);return b;
 }
 function download(name,blob){
   const a=document.createElement("a");a.download=name;a.href=URL.createObjectURL(blob);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
 }
 function chart(d){
   const canvas=d.querySelector("canvas");
   canvas.width=2400;canvas.height=1440;
   const ctx=canvas.getContext("2d");ctx.scale(2,2);ctx.fillStyle="#fff";ctx.fillRect(0,0,1200,720);
   ctx.font='14px "Microsoft YaHei UI"';ctx.fillStyle="#1d1f21";return ctx;
 }
 async function show(c){
   const {index,state,reg:r,channels}=c;
   const d=modal("重磁震联合剖面　"+p.lineName),canvas=d.querySelector("canvas"),out=d.querySelector("output");
   d.querySelector("p").textContent=summary(r);
   let lo=r.lo,hi=r.hi,version=0,models=false,readId=0;
   const cache=new Map(),keys=Object.keys(channels);
   const xAt=x=>lo+(hi-lo)*(x-105)/980;
   const row=k=>GWTraceIO.edited(index,k,state.changes||[]);
   const datumFor=(x,k)=>r.datumAt?r.datumAt(x,k):r.datum;
   const convert=(t,k)=>r.model?datumFor(r.km[k],k)-r.model.depth(t):t;
   const finish=a=>a.delay+(a.n-1)*a.interval/1000;
   async function render(){
     const id=++version;
     canvas.onpointermove=null;marker.hidden=true;out.textContent="";
     const X=x=>105+(x-lo)*980/(hi-lo),columns=[],count=Math.min(700,index.traces.length);
     let start=Infinity,end=-Infinity,scale=0;
     for(let i=0;i<count;i++){
       const x=lo+(hi-lo)*i/(count-1),k=r.nearest(x),a=row(k);
       if(!cache.has(k)){
         const v=await GWSegy.samples(index,k);
         if(id!==version||!d.open)return;
         if(cache.size>=256)cache.delete(cache.keys().next().value);
         cache.set(k,v);
       }
       const v=cache.get(k);columns.push({k,x:r.km[k],v,a,datum:r.model?datumFor(r.km[k],k):null});
       start=Math.min(start,a.delay);end=Math.max(end,finish(a));
       for(const y of v)scale=Math.max(scale,Math.abs(y));
     }
     if(end<=start)throw Error("地震时窗不足");
     const ctx=chart(d);
     ctx.fillText(p.lineName+"　"+index.file.name+"　"+summary(r)+(r.datumDesc&&r.datumMode!=="constant"?"　"+r.datumDesc:""),15,21,1160);
     const h=240/keys.length;
     keys.forEach((key,i)=>{
       const top=35+h*i,rows=channels[key],color=key==="grav"?"#b43b2a":"#205b86";
       const v=Array.from({length:981},(_,j)=>core.interpolate(rows,lo+(hi-lo)*j/980));
       const min=Math.min(...v),max=Math.max(...v);
       ctx.fillStyle=color;ctx.fillText(key==="grav"?"Δg / mGal":"ΔT / nT",12,top+23);
       ctx.fillText(max.toPrecision(5),1094,top+16);ctx.fillText(min.toPrecision(5),1094,top+h-14);
       ctx.strokeStyle="#c9c4b8";ctx.strokeRect(105,top,980,h-12);
       const ramp=ctx.createLinearGradient(0,top,0,top+h-12);
       ramp.addColorStop(0,"#b43b2a");ramp.addColorStop(.5,"#f8f8f8");ramp.addColorStop(1,"#205b86");
       ctx.fillStyle=ramp;ctx.fillRect(1086,top,5,h-12);
       ctx.strokeStyle=color;ctx.lineWidth=1.6;ctx.beginPath();
       v.forEach((a,j)=>ctx.lineTo(105+j,top+5+(h-22)*(max===min?.5:(max-a)/(max-min))));ctx.stroke();
     });
     const top=291,H=340;
     let z0=-Infinity,z1=Infinity;
     if(r.model){
       z0=Math.max(...columns.map(col=>convert(start,col.k)));
       z1=Math.min(...columns.map(col=>convert(end,col.k)));
     }else{z0=start;z1=end;}
     if(models)for(const b of p.bodies)if(b.active)for(const [,z] of b.points){z0=Math.max(z0,z);z1=Math.min(z1,z)}
     if(!Number.isFinite(z0+z1)||z0===z1)throw Error("速度模型无效");
     const Y=z=>top+(z-z0)*H/(z1-z0),image=ctx.createImageData(count,H);
     for(let j=0;j<H;j++){
       const z=z0+(z1-z0)*j/(H-1);
       columns.forEach(({a,v,datum},i)=>{
         const t=r.model?r.model.time(datum-z):z;
         const y=GWTrace.at(v,(t-a.delay)*1000/a.interval)/(scale||1);
         if(!Number.isFinite(y))return;
         const m=Math.abs(y),q=(j*count+i)*4;
         image.data[q]=248-m*(y<0?216:68);image.data[q+1]=248-m*(y<0?157:189);image.data[q+2]=248-m*(y<0?114:206);image.data[q+3]=255;
       });
     }
     const buf=document.createElement("canvas");buf.width=count;buf.height=H;buf.getContext("2d").putImageData(image,0,0);
     ctx.drawImage(buf,105,top,980,H);
     ctx.fillStyle="#1d1f21";ctx.fillText(r.model?"高程 m":"双程时 ms",9,top-9);
     for(let i=0;i<=5;i++)ctx.fillText((z0+(z1-z0)*i/5).toFixed(1),12,top+H*i/5+4);
     const gradient=ctx.createLinearGradient(0,top,0,top+H);
     gradient.addColorStop(0,"#b43b2a");gradient.addColorStop(.5,"#f8f8f8");gradient.addColorStop(1,"#205b86");
     ctx.fillStyle=gradient;ctx.fillRect(1094,top,14,H);ctx.fillStyle="#1d1f21";
     ctx.fillText("振幅",1114,top-5);ctx.fillText(scale.toPrecision(3),1114,top+13);ctx.fillText("0",1114,top+H/2);ctx.fillText((-scale).toPrecision(3),1114,top+H);
     ctx.save();ctx.beginPath();ctx.rect(105,top,980,H);ctx.clip();
     if(models)for(const b of p.bodies)if(b.active){
       ctx.strokeStyle="#19354b";ctx.beginPath();for(const [x,z] of b.points)ctx.lineTo(X(x),Y(z));ctx.closePath();ctx.stroke();
     }
     for(const pt of r.points){
       ctx.fillStyle=pt.kind==="断层"?"#d37a00":"#007b61";ctx.fillRect(X(pt.x)-3,Y(convert(pt.t,pt.k))-3,6,6);
     }
     ctx.restore();
     ctx.fillStyle="#1d1f21";for(let i=0;i<=8;i++)ctx.fillText((lo+(hi-lo)*i/8).toFixed(1),88+980*i/8,654);
     ctx.fillText("里程 m　　绿色：层位　橙色：断层　"+(models?"深色轮廓：地质模型":"")+"　原始地震振幅",350,690);
     canvas.onpointermove=e=>{
       const rect=canvas.getBoundingClientRect();
       const u=(e.clientX-rect.left)/rect.width;
       const x=xAt(u*1200);
       const ticket=++readId;
       if(x<lo||x>hi){marker.hidden=true;out.textContent="";return;}
       const k=r.nearest(x),a=row(k);
       const y=(e.clientY-rect.top)*720/rect.height;
       const z=z0+(y-top)*(z1-z0)/H;
       const t=r.model?r.model.time(datumFor(r.km[k],k)-z):z;
       const renderValue=detail=>{
         if(ticket!==readId||id!==version||!d.open)return;
         out.textContent="里程 "+x.toFixed(2)+" m　道序 "+(k+1)+"　CDP "+a.cdp+detail+"　"+keys.map(key=>core.interpolate(channels[key],x).toPrecision(5)+(key==="grav"?" mGal":" nT")).join("　");
       };
       renderValue("");
       if(y>=top&&y<=top+H){
         const showSample=trace=>{
           const amp=GWTrace.at(trace,(t-a.delay)*1000/a.interval);
           renderValue("　"+z.toFixed(2)+(r.model?" m":" ms")+"　振幅 "+(Number.isFinite(amp)?amp.toPrecision(5):"未测"));
         };
         if(cache.has(k))showSample(cache.get(k));
         else GWSegy.samples(index,k).then(showSample).catch(err=>renderValue("　"+err.message));
       }
       canvas.style.setProperty("--cursor",100*u+"%");
       marker.style.left=(canvas.offsetLeft+u*canvas.clientWidth)+"px";marker.style.top=canvas.offsetTop+"px";marker.style.height=canvas.clientHeight+"px";marker.hidden=false;
     };
   }
   const marker=document.createElement("div");marker.className="jointMarker";marker.hidden=true;d.append(marker);
   canvas.onpointerleave=()=>{readId++;marker.hidden=true;out.textContent=""};
   canvas.onwheel=e=>{
     e.preventDefault();const rect=canvas.getBoundingClientRect(),x=xAt((e.clientX-rect.left)*1200/rect.width),f=e.deltaY<0?.7:1.4;
     if(x<lo||x>hi||f<1&&hi-lo<.01)return;
     lo=Math.max(r.lo,x+(lo-x)*f);hi=Math.min(r.hi,x+(hi-x)*f);render().catch(e=>out.textContent=e.message);
   };
   action(d,"分屏对照",()=>{
     const key=keys[0];d.close();compareStations(key,true);
   });
   action(d,"全览",()=>{lo=r.lo;hi=r.hi;return render()});
   const overlay=action(d,"地质轮廓",b=>{models=!models;b.classList.toggle("primary",models);return render()});
   overlay.disabled=!r.model;overlay.title=r.model?"叠加高程模型":"时间域无法叠合高程模型";
   action(d,"导出 PNG",()=>canvas.toBlob(blob=>download("integrated.png",blob)));
   action(d,"约束反演",()=>{d.close();setup(true)});
   await render();
 }

 function configure(c,prior=null){
   const min=p.terrain.reduce((v,r)=>Math.min(v,r[1]),Infinity);
   const base=c.reg.points.filter(a=>a.segment===c.cfg.segment&&a.kind==="层位");
   if(!base.length)throw Error("共同里程内缺少层位");
   const floor=base.reduce((m,a)=>Math.min(m,a.z-50),min-200);
   fieldsDialog("地震约束　分段界面反演",[
     ["列数 4–64",24],["初始高程 m",(min+floor)/2],["底界高程 m",floor],["最高允许高程 m",min-1],
     ["解释约束","soft",[["soft","软约束"],["fixed","固定拾取格"]]],["权重",1],["允许偏移尺度 m",10],["横向平滑",.1],
     ["密度差范围 kg/m³","","text"],[p.kind==="M"?"磁化强度差 A/m":"磁化率差 SI","","text"],
     ["独立物性依据","","text"]
   ],([n,initial,bottom,ceiling,type,weight,sigma,smooth,g,m,basis])=>{
     check(Number.isInteger(n)&&n>=4&&n<=64&&bottom<initial&&initial<ceiling&&ceiling<min,"请核对网格和界面高程");
     check(weight>=0&&sigma>0&&smooth>=0&&basis.trim(),"请填写物性依据、非负权重和平滑参数，偏移尺度须为正");
     const bounds={},right={};let zoned=false;
     for(const k of Object.keys(c.channels)){
       const parts=(k==="grav"?g:m).trim().split(/[,，\s]+/);
       check([2,4].includes(parts.length)&&parts.every(s=>s&&Number.isFinite(+s)),"每个有效通道输入两或四个物性界限");
       const a=parts.map(Number);check(a[0]<=a[1]&&(a.length===2||a[2]<=a[3]),"物性下限不得高于上限");
       bounds[k]=a.slice(0,2);if(a.length===4){right[k]=a.slice(2);zoned=true}
     }
     const grid=core.constraints(c.reg,c.cfg.segment,n);
     check(grid.cells.some(cell=>cell.weight),"缺少有效置信度");
     check(!zoned||grid.breaks.some(k=>k>0&&k<n),"分区物性需要区间内的断层");
     const observations={};
     for(const [key,rows] of Object.entries(c.channels)){
       const a=rows.filter(([x])=>x>=c.reg.lo&&x<=c.reg.hi);
       check(a.length>=2&&a.length<=5000,"每通道重叠区内需 2–5000 个测点");
       observations[key]={x:a.map(r=>r[0]),y:a.map(r=>r[1]),z:a.map(r=>terrainAt(r[0])+(p.height||0))};
     }
     check(grid.cells.every(cell=>!cell.weight||cell.z>bottom&&cell.z<ceiling),"拾取点超出界面高程范围");
     const cfg={initial,floor:bottom,ceiling,fixed:type==="fixed",weight,sigma,smooth,basis,bounds,right,zoned};
     setTimeout(()=>preview(c,{grid,cfg,observations,field:p.field.slice(),kind:p.kind}),0);
   },"检查覆盖");
   if(prior){
     const a=prior.cfg,range=k=>[...(a.bounds[k]||[]),...(a.right[k]||[])].join(",");
     [prior.grid.cells.length,a.initial,a.floor,a.ceiling,a.fixed?"fixed":"soft",a.weight,a.sigma,a.smooth,
       range("grav"),range("mag"),a.basis].forEach((v,i)=>$("arg"+i).value=v);
   }
   $("dialogBody").append("填下限、上限，逗号分隔。相同值固定物性。可追加首个断层右侧分区的两项界限。界面高程向上为正；各道使用原测点，未拾取区域只受数据与平滑约束。");
 }
 function preview(c,job){
   const d=modal("反演前检查"),{grid,cfg}=job,opts=c.state.options;
   d.querySelector("canvas").hidden=true;
   const picked=grid.cells.filter(a=>a.weight).length;
   d.querySelector("p").textContent=summary(c.reg)+"　层位 "+c.cfg.segment+"　"+c.cfg.datum+"　"+opts.model+" / "+opts.velocity+" m/s　基准 "+c.reg.datumDesc+"　格宽 "+grid.dx.toFixed(2)+" m　已约束 "+picked+" / "+grid.cells.length+" 格　断层边界 "+grid.breaks.join(",")+"　"+(c.cfg.version||c.state.provenance?.updated||c.index.hash.slice(0,12));
   d.querySelector("article").innerHTML="<table><tr><th>里程 m</th><th>高程 m</th><th>权重系数</th><th>断层</th></tr>"+grid.cells.map(a=>"<tr><td>"+a.x.toFixed(2)+"</td><td>"+(a.z?.toFixed(2)??"未约束")+"</td><td>"+a.weight.toFixed(2)+"</td><td>"+(a.fault?"是":"")+"</td></tr>").join("")+"</table>";
   let worker;d.addEventListener("close",()=>worker?.terminate());
   action(d,"运行四组对照",async b=>{
     b.disabled=true;const out=d.querySelector("output");out.textContent="正在计算，关闭可取消";
     worker=new Worker("joint-solver.js");
     worker.onerror=e=>{b.disabled=false;out.textContent=e.message};
     worker.onmessage=async({data})=>{
       try{
         if(data.error)throw Error(data.error);
         const fingerprint=await digest(c.identity);
         if(!d.open||connect(p.jointLink).identity!==c.identity)throw Error("输入已变更，请重新配准");
         const record={fingerprint,link:c.cfg,grid,cfg,observations:job.observations,result:data.result,
           velocity:opts,field:job.field,kind:job.kind,created:new Date().toISOString()};
         saveInterfaceRun(p,record);d.close();await compare();
       }catch(e){b.disabled=false;out.textContent=e.message}finally{worker.terminate()}
     };
     worker.postMessage(job);
   }).className="primary";
 }
 // Different elevations and station spacing are evaluated in each physical operator.
 function independentInput(){
   const channels=["grav","mag"];
   check(channels.map(k=>processed[k]).every((d,i)=>d?.knownSurface&&!d.continued&&d.unit===units[channels[i]]),
     "需要重磁两个通道的真实观测高程与原单位。请先旁路延拓、归算或导数步骤。");
   for(const [attr,declared] of [["crs",p.crs],["datum",p.verticalDatum]]){
     const values=[declared,...channels.map(k=>p.obs[k].source?.mapping?.[attr])].filter(Boolean);
     check(new Set(values).size<=1,"两通道的水平或垂向基准不一致，请先统一坐标基准");
   }
   const layers=channels.map(independentStations);
   const lo=Math.max(...layers.map(d=>d.rows[0][0])),hi=Math.min(...layers.map(d=>d.rows.at(-1)[0]));
   check(hi>lo,"两个通道没有重叠区间");
   const observations={};
   let min=Math.min(...p.terrain.map(r=>r[1]));
   channels.forEach((k,i)=>{
     const d=layers[i],o={x:[],y:[],z:[],offset:p.offset?.[i]??0};
     d.rows.forEach(([x,y],j)=>{
       if(x<lo||x>hi)return;
       const z=d.heights[j];
       check(Number.isFinite(z),"观测高程缺失");
       o.x.push(x);o.y.push(y-o.offset);o.z.push(z);min=Math.min(min,z);
     });
     check(o.x.length>=2&&o.x.length<=5000,"共同区间内每场需要 2 至 5000 个站点");
     observations[k]=o;
   });
   const identity=JSON.stringify(["interface-v1",p.id,p.crs,p.verticalDatum,p.field,p.kind,lo,hi,min,observations]);
   return {lo,hi,min,identity,observations};
 }
 function independent(prior){
   const source=p,input=independentInput(),{lo,hi,min,observations}=input;
   const old=prior?.cfg;
   fieldsDialog("异高重磁界面反演",[
     ["列数 4–64",prior?.grid.cells.length??24],["初始界面高程 m",old?.initial??min-60],
     ["底界高程 m",old?.floor??min-200],["界面上限 m",old?.ceiling??min-1],
     ["横向平滑系数",old?.smooth??.1],["密度差范围 kg/m³",old?.bounds.grav.join(",")??"-800,800","text"],
     [p.kind==="M"?"磁化强度差范围 A/m":"磁化率差范围 SI",old?.bounds.mag.join(",")??(p.kind==="M"?"-2,2":"-0.1,0.1"),"text"],
     ["物性范围依据",old?.basis??"","text"]
   ],([n,initial,floor,ceiling,smooth,g,m,basis])=>{
     check(source===p&&input.identity===independentInput().identity,"输入已变化，请重新打开");
     check($("independentSameLine").checked,"请确认同线、同向与基准");
     check(Number.isInteger(n)&&n>=4&&n<=64&&floor<initial&&initial<ceiling&&ceiling<min,"界面范围须低于最低测点及地表，且底界 < 初始 < 上限");
     check(smooth>0&&basis.trim(),"请填写正平滑系数和物性依据");
     const bounds={};
     for(const [k,text] of [["grav",g],["mag",m]]){
       const a=text.trim().split(/[,，\s]+/);
       check(a.length===2&&a.every(v=>v&&Number.isFinite(Number(v)))&&+a[0]<=+a[1],"请输入物性下限、上限");
       bounds[k]=a.map(Number);
     }
     const dx=(hi-lo)/n;
     const grid={dx,breaks:[],cells:Array.from({length:n},(_,i)=>({x:lo+(i+.5)*dx,weight:0,z:null}))};
     const cfg={bounds,initial,floor,ceiling,smooth,basis:basis.trim(),sigma:1};
     const job={grid,cfg,observations,kind:source.kind,field:source.field.slice(),independent:true};
     const worker=new Worker("joint-solver.js");
     const d=modal("异高重磁界面反演");d.querySelector("canvas").hidden=true;
     const out=d.querySelector("output");
     out.textContent="计算三组平滑系数，关闭窗口可取消";
     d.addEventListener("close",()=>worker.terminate(),{once:true});
     worker.onerror=e=>{out.textContent=e.message;worker.terminate()};
     worker.onmessage=async({data})=>{
       worker.terminate();
       try{
         check(!data.error,data.error);
         const fingerprint=await digest(input.identity);
         if(!d.open)return;
         check(p===source&&independentInput().identity===input.identity,"输入已变化，未写回结果");
         const record={independent:true,fingerprint,grid,cfg,observations,result:data.result,
           field:job.field,kind:job.kind,created:new Date().toISOString()};
         saveInterfaceRun(p,record);
         d.close();await compare();
       }catch(e){out.textContent=e.message}
     };
     worker.postMessage(job);
   },"运行三组对照");
   const note=document.createElement("div");
   const describe=o=>o.x.length+" 点 · 高程 "+limits(o.z).map(v=>fmt(v,3)).join(" 至 ")+" m";
   analysisNote(note,[["重力",describe(observations.grav)],["磁力",describe(observations.mag)],
     ["共同里程",fmt(lo,3)+" 至 "+fmt(hi,3)+" m"]],"采用各场当前处理目标及独立高程，扣除模型常数偏移。二维无限走向、固定底界、各场均匀物性。仅拟合共同区间，保留各自站位，排除导入时插值的异常点。",
     ["分段界面采用 16 轮坐标搜索。对照平滑系数 0、指定值及双倍值，结果不保证全局最优。"]);
   $("dialogBody").prepend(note);
   const label=document.createElement("label"),box=document.createElement("input");
   box.id="independentSameLine";box.type="checkbox";
   label.append(box," 两场在同一测线上，里程起点、方向及水平和高程基准一致");$("dialogBody").append(label);
 }
 async function compare(){
   const runs=p.jointRuns||[];
   if(!runs.length)throw Error("当前测线暂无界面反演记录");
   const d=modal("反演对照　"+p.lineName),choose=document.createElement("select");
   runs.forEach((v,i)=>choose.add(new Option(v.created+" / "+(v.independent?"异高重磁":v.link.segment),String(i))));
   d.querySelector("section").append(choose);
   const names=["无约束","零权重","候选","双倍权重软约束"];
   const exportButton=action(d,"导出记录 JSON",()=>download("comparison.json",new Blob([JSON.stringify(runs[+choose.value],null,2)])));
   action(d,"导出 DAT",()=>GWInversionDat.open("joint-"+choose.value));
   let serial=0;
   const rerun=action(d,"复用参数",async()=>{
     const rec=runs[+choose.value];
     if(rec.independent){
       if(rec.fingerprint!==await digest(independentInput().identity))throw Error("观测已变化");
       d.close();independent(rec);return;
     }
     const c=connect(p.jointLink);
     if(rec.fingerprint!==await digest(c.identity))throw Error("资料已变化，请重新配准");
     d.close();configure(c,rec);
   });
   async function display(){
     const rec=runs[+choose.value],{grid,result,cfg}=rec;
     const id=++serial;rerun.disabled=true;let valid=false;
     try{valid=rec.fingerprint===await digest(rec.independent?independentInput().identity:connect(p.jointLink).identity)}catch{}
     if(id!==serial)return;
     rerun.disabled=!valid;exportButton.title="包含原始观测、界面、逐点残差、速度和物性来源";
     d.querySelector("p").textContent=(valid?"当前输入匹配":"已过期或缺少关联资料，仅显示历史记录")+"　"+cfg.basis+"　"+(cfg.fixed?"固定界面":"软约束")+"　σ "+cfg.sigma+" m　平滑 "+cfg.smooth;
     if(rec.independent)d.querySelector("p").textContent=(valid?"当前输入匹配":"历史结果，当前输入已变化")+"　"+cfg.basis+"　独立站位，16 轮搜索。重力 "+rec.observations.grav.x.length+" 点，磁力 "+rec.observations.mag.x.length+" 点。";
     const labels=rec.independent?["无平滑","指定平滑","双倍平滑"]:names;
     const c=chart(d),keys=Object.keys(rec.observations),colors=["#555","#8297ac","#b43b2a","#205b86"];
     labels.forEach((name,i)=>{c.fillStyle=colors[i];c.fillText(name,110+230*i,24)});
     function series(i,label,arr,axes){
       const y=50+i*216;let min=Infinity,max=-Infinity;
       for(const row of arr)for(const a of row){min=Math.min(min,a);max=Math.max(max,a)}
       const X=x=>100+1000*(x-(grid.cells[0].x-grid.dx/2))/(grid.cells.length*grid.dx);
       c.fillStyle="#1d1f21";c.fillText(label,100,y);c.fillText(max.toPrecision(4),12,y+20);c.fillText(min.toPrecision(4),12,y+180);
       c.strokeStyle="#c9c4b8";c.strokeRect(100,y+10,1000,175);
       arr.forEach((row,k)=>{
         c.strokeStyle=colors[k];c.lineWidth=2;c.setLineDash(k===1?[3,6]:[]);c.beginPath();
         row.forEach((v,j)=>c.lineTo(X(axes[j]),y+12+170*(max===min?.5:(max-v)/(max-min))));c.stroke();
       });c.setLineDash([]);
     }
     series(0,"界面高程 / m",result.map(a=>a.values),grid.cells.map(a=>a.x));
     keys.forEach((k,j)=>series(j+1,k==="grav"?"重力残差 / mGal":"磁残差 / nT",result.map(a=>a.channels[k].residual),rec.observations[k].x));
     c.fillStyle="#1d1f21";c.fillText("里程 m　"+(grid.cells[0].x-grid.dx/2).toFixed(1)+" – "+(grid.cells.at(-1).x+grid.dx/2).toFixed(1),100,705);
     const table=document.createElement("table");
     for(const row of [["方案",rec.independent?"平滑系数":"权重","界面偏差 RMS / m",...keys.map(k=>k==="grav"?"mGal / kg·m⁻³":"nT / "+(rec.kind==="M"?"A/m":"SI"))],
       ...result.map((a,i)=>[labels[i],rec.independent?a.smooth:a.fixed?"固定":a.weight,a.deviation==null?"—":a.deviation.toFixed(3),...keys.map(k=>a.channels[k].rms.toPrecision(4)+" / "+a.channels[k].contrast.map(v=>v.toPrecision(4)).join(", "))])]){
       const tr=table.insertRow();for(const v of row)tr.insertCell().textContent=v;
     }
     d.querySelector("article").replaceChildren(table);
   }
   choose.onchange=()=>display().catch(reportFailure);await display();
 }

 async function features(cfg){
   if(!p.jointLink)throw Error("请先用重磁震联合剖面进行高程配准");
   const c=connect(p.jointLink),{reg,index,state}=c;
   const {nx,nz,dx,dz,x0,top}=cfg;
   const arrays=Array.from({length:4},()=>new Array(nx*nz).fill(0));
   if(!reg.model)throw Error("时间域地震数据不可作为空间约束");
   const inside=x=>x>=reg.lo&&x<=reg.hi;
   let sum=0,count=0;
   for(let i=0;i<nx;i++){
     const x=x0+(i+.5)*dx;
     if(!inside(x))continue;
     const k=reg.nearest(x),r=GWTraceIO.edited(index,k,state.changes||[]),v=await GWSegy.samples(index,k);
     const dElev=reg.datumAt?reg.datumAt(reg.km[k],k):reg.datum;
     for(let j=0;j<nz;j++){
       const t=reg.model.time(dElev-top+(j+.5)*dz);
       const y=GWTrace.at(v,(t-r.delay)*1000/r.interval),a=i+j*nx;
       if(!Number.isFinite(y)||excluded(cfg,a))continue;
       arrays[0][a]=y;arrays[3][a]=1;sum+=y*y;count++;
     }
   }
   if(!count)throw Error("地震时深范围未覆盖有效训练网格");
   const rms=Math.sqrt(sum/count)||1;
   arrays[0]=arrays[0].map(v=>Math.max(-6,Math.min(6,v/rms)));
   for(const pt of reg.points){
     const i=Math.floor((pt.x-x0)/dx),j=Math.floor((top-pt.z)/dz),a=i+j*nx;
     if(i<0||i>=nx||j<0||j>=nz||!arrays[3][a])continue;
     if(pt.kind==="断层")arrays[2][a]=Math.max(arrays[2][a],pt.confidence);
     else if(pt.segment===p.jointLink.segment)arrays[1][a]=Math.max(arrays[1][a],pt.confidence);
   }
   const fingerprint=await digest(c.identity);
   if(connect(p.jointLink).identity!==c.identity)throw Error("生成地震特征时配准发生变化");
   return {arrays,fingerprint,source:index.hash,segment:c.cfg.segment,datum:c.cfg.datum};
 }
 return {setup,compare,features,connect,digest,independent};
})();
