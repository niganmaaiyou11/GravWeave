"use strict";
(async()=>{
 const $=id=>document.getElementById(id),num=id=>$(id).valueAsNumber,sel=id=>$(id).selectedIndex;
 function note(text,error=false){$("status").textContent=text;$("status").className=error?"error":""}
 const fail=e=>{const text=e?.message||String(e);note(text,true);workNotice("地震剖面操作失败",text)};
 window.onunhandledrejection=e=>fail(e.reason);
 window.onerror=(m,u,l,c,e)=>fail(e||m);
 const channel=new BroadcastChannel(location.hash.slice(1));
 function applySettings(s){
   gwApplyMotion(s);
   document.body.classList.toggle("night",s.theme==="dark");
   document.documentElement.style.setProperty("--gw-ui-font",s.fontSize+"px");
   gwTranslateDom(s.lang);
 }
 function theme(name){return getComputedStyle(document.body).getPropertyValue("--"+name).trim()}
 const session=await new Promise((resolve,reject)=>{
   const wait=setTimeout(()=>reject(Error("主窗口连接超时，请重新打开")),15000);
   channel.onmessage=({data})=>{
     if(data.index){clearTimeout(wait);resolve(data)}
     if(data.settings&&!data.index){
       applySettings(data.settings);draw();
       if(!$("freq").hidden)spectrum($("freq").dataset.mode==="average").catch(fail);
     }
     if(data.error)fail(Error(data.error));
     if(data.saved)note("已写入当前工区，请在主窗口保存工区文件");
   };
   channel.postMessage({ready:true});
 });
 applySettings(session.settings);
 for(const [key,path] of Object.entries(session.icons)){
   const ns="http://www.w3.org/2000/svg",svg=document.createElementNS(ns,"svg"),d=document.createElementNS(ns,"path");
   svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("aria-hidden","true");
   d.setAttribute("d",path);svg.append(d);$(key).prepend(svg);
 }
 const idx=session.index,total=idx.traces.length;
 $("name").textContent=idx.file.name+"　"+total+" 道　"+idx.hash.slice(0,12);
 const plot=$("plot"),ctx=plot.getContext("2d"),cache=new Map(),undo=[],redo=[];
 let usage=0,token=0,frame,drag,anchor,moving,controller,zoom=null;
 const defaults={chain:[],changes:[],points:[],versions:[],options:{}};
 let data={...defaults,...session.state};
 for(const key of Object.keys(GWTraceIO.fields)){
   $("field").add(new Option(key,key));
   $("mapping").add(new Option(key,key));
 }
 function mappingMode(){$("value").disabled=$("step").disabled=Boolean($("mapping").value)}
 $("mapping").onchange=mappingMode;
 const presetKey="gw.segy.header.v1";
 $("saveHeaderPreset").onclick=()=>{
   const key=$("field").value,from=$("mapping").value;
   if(!from&&!Number.isFinite(num("value")+num("step")))return note("请填写有效的首值及增量",true);
   localStorage.setItem(presetKey,JSON.stringify({key,from,value:num("value"),step:num("step")}));
   note("已保存本机道头模板，不保存文件、道范围或筛选项");
 };
 $("loadHeaderPreset").onclick=()=>{
   const saved=JSON.parse(localStorage.getItem(presetKey)||"null");
   if(!saved||!Object.hasOwn(GWTraceIO.fields,saved.key)||(saved.from?!Object.hasOwn(GWTraceIO.fields,saved.from):!Number.isFinite(saved.value+saved.step)))
     return note("请先保存有效的道头模板",true);
   $("field").value=saved.key;$("mapping").value=saved.from;
   $("value").value=saved.value;$("step").value=saved.step;
   mappingMode();note("参数已读取，核对道范围并点击预览区间修改后才会应用");
 };
 $("last").value=Math.min(120,total);
 const persistent=[...document.querySelectorAll("input,select")].filter(n=>!["datumFile","tool","compare","value","step","match"].includes(n.id));
 function sync(confirm=false){
   data.provenance={source:idx.hash,scope:range(),boundary:"mirror",phase:"zero",processing:"full trace before crop",updated:new Date().toISOString()};
   data.options=Object.fromEntries(persistent.map(n=>[n.id,n.type==="checkbox"?n.checked:n.value]));
   channel.postMessage({state:data,confirm});
 }
 function mutate(fn){
   const old=structuredClone(data);
   try{fn();sync()}catch(e){data=old;throw e}
   undo.push(old);if(undo.length>60)undo.shift();redo.length=0;refresh();
 }
 function restore(a,b){if(a.length){b.push(data);data=a.pop();sync();refresh()}}
 function button(title,fn){const b=document.createElement("button");b.textContent=title;b.onclick=fn;return b}
 function refresh(){
   $("undo").disabled=!undo.length;$("redo").disabled=!redo.length;
   $("chain").replaceChildren();moving=null;
   $("freq").hidden=true;$("peak").textContent="";
   data.chain.forEach((s,i)=>{
     const row=document.createElement("div"),check=document.createElement("input"),span=document.createElement("span");
     check.type="checkbox";check.checked=s.enabled;check.onchange=()=>mutate(()=>s.enabled=check.checked);
     span.textContent=([...$("op").options].find(opt=>opt.value===s.op)?.text||s.op)+" "+(["dc","trend"].includes(s.op)?"":s.a+(["band","notch"].includes(s.op)?"–"+s.b:""));
     const move=j=>{if(j>=0&&j<data.chain.length)mutate(()=>data.chain.splice(j,0,...data.chain.splice(i,1)))};
     row.append(check,span,button("↑",()=>move(i-1)),button("↓",()=>move(i+1)),button("×",()=>mutate(()=>data.chain.splice(i,1))));
     $("chain").append(row);
   });
   const comp=$("compare"),was=comp.value;comp.replaceChildren(new Option("关闭",""));
   data.versions.forEach((v,i)=>comp.add(new Option(v.name,String(i))));
   comp.value=was;draw();
 }
 for(const n of persistent)if(n.id in data.options){
   if(n.type==="checkbox")n.checked=data.options[n.id];else n.value=data.options[n.id];
 }
 datumToggle();
 const range=()=>{
   const first=num("first"),last=num("last");
   GWSegy.subset(idx,first,last);return {first,last};
 };
 const row=k=>GWTraceIO.edited(idx,k,data.changes);
 function velocity(){return GWTrace.velocity($("model").value,num("velocity"),num("gradient"),$("layers").value)}
 function datumToggle(){
   const m=$("datumMode").value;
   $("datum").parentElement.hidden=m==="table"||m==="header";
   $("datumSlope").parentElement.hidden=m!=="linear";
   $("datumTable").parentElement.hidden=m!=="table";
   $("datumFile").parentElement.hidden=m!=="table";
   $("datumHeader").parentElement.hidden=m!=="header";
 }
 $("datumMode").onchange=()=>{datumToggle();zoom=null;draw()};
 $("datumFile").onchange=async e=>{
   const file=e.target.files[0];
   e.target.value="";
   if(!file)return;
   if(file.size>1024*1024)throw Error("基准表请限制在 1 MiB 以内");
   const points=GWTrace.parseDatumTable(await file.text());
   $("datumTable").value=points.map(pair=>pair.join(":")).join(",");
   zoom=null;draw();
 };
 function datumModel(){
   return GWTrace.datumSurface($("datumMode").value,num("datum"),{
     slope:num("datumSlope"),origin:Number($("origin").value)||0,
     table:$("datumTable").value,field:$("datumHeader").value,measurement:idx.measurement
   });
 }
 function traceMileage(k){
   const m=$("datumMode").value;
   if(m==="linear"||m==="table"){
     if(!(num("spacing")!==0&&Number.isFinite(num("spacing"))&&Number.isFinite(num("origin"))))
       throw Error("非常量基准需先在「道头与坐标」标定里程原点与道间距");
   }
   return (Number($("origin").value)||0)+(Number($("spacing").value)||0)*k;
 }
 function traceDatum(dm,k,r){
   const z=dm.at(traceMileage(k),r);
   if(!Number.isFinite(z))throw Error("第 "+(k+1)+" 道超出非常量基准表范围或缺少道头基准");
   return z;
 }
 function axis(k){
   if(!sel("axis"))return k+1;
   if(sel("axis")===1)return row(k).cdp;
   if(!(num("spacing")>0&&Number.isFinite(num("origin"))))throw Error("请先标定里程原点与道间距");
   return +(num("origin")+num("spacing")*k).toFixed(2);
 }
 async function raw(k){
   if(cache.has(k)){const v=cache.get(k);cache.delete(k);cache.set(k,v);return v}
   const v=await GWSegy.samples(idx,k);
   if(!cache.has(k)){cache.set(k,v);usage+=v.byteLength}
   while(usage>33554432){const key=cache.keys().next().value;usage-=cache.get(key).byteLength;cache.delete(key)}
   return v;
 }
 const processed=(v,r)=>GWTrace.process(v,r,data.chain);
 const ms=(r,j)=>r.delay+j*r.interval/1000;
 const sample=(r,t)=>(t-r.delay)*1000/r.interval;
 function download(blob,name){
   const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;a.click();
   setTimeout(()=>URL.revokeObjectURL(a.href),60000);
 }
 const textFile=(s,n)=>download(new Blob([s],{type:"text/plain;charset=utf-8"}),n);
 function draw(){render().catch(fail)}
 async function render(){
   frame=null;
   const id=++token,{first,last}=range(),W=plot.clientWidth,H=plot.clientHeight;
   const dpi=devicePixelRatio,top=54,h=H-top-28,side=sel("source")===2?2:1;
   if(h<5||W<150)return;
   const margin=94,width=(W-margin-8)/side-12,keys=[],pitch=num("pitch"),field=$("field").value;
   for(let i=first-1;i<last;i++){
     if($("match").value.trim()!==""&&row(i)[field]!==Number($("match").value))continue;
     keys.push(i);
     if(pitch>0&&keys.length*pitch>=width)break;
   }
   if(!keys.length)throw Error("筛选无匹配道");
   const count=Math.min(keys.length,Math.max(1,Math.floor(width*dpi)),512,
      Math.max(1,Math.floor(8388608/idx.max)));
   const columns=[],dz=sel("vertical"),model=dz?velocity():null;
   // Use negative elevation as the downward screen coordinate on each trace.
   const dm=dz===2?datumModel():null,datums=new Map();
   const vertical=(t,k)=>dz?model.depth(t)-(dm?datums.get(k):0):t;
   const time=(z,k)=>dz?model.time(z+(dm?datums.get(k):0)):z;
   let low=Infinity,high=-Infinity,energy=0,n=0;
   const stride=Math.max(1,Math.ceil(count/80));
   // Preview decimation must not drop the earliest or latest trace.
   for(const k of keys){
     const r=data.changes.length?row(k):idx.traces[k];
     if(dm)datums.set(k,traceDatum(dm,k,r));
     low=Math.min(low,vertical(r.delay,k));high=Math.max(high,vertical(ms(r,r.n-1),k));
   }
   for(let i=0;i<count;i++){
     const k=keys[count===1?0:Math.round(i*(keys.length-1)/(count-1))],r=row(k),v=await raw(k);
     if(token!==id)return;
     const y=sel("source")===1?v:processed(v,r);
     const series=side===2?[v,y]:[y];
     for(const signal of series)for(const a of signal){energy+=a*a;n++}
     columns.push({k,r,series});
   }
   if(zoom)[low,high]=zoom;
   if(low===high)high++;
   const dx=width/count,scale=($("flip").checked?-1:1)*num("gain")/(num("clip")*(Math.sqrt(energy/n)||1));
   if(!Number.isFinite(low+high+scale)||!(num("gain")>0&&num("clip")>0))throw Error("检查速度模型与增益");
   const start=j=>margin+j*(width+12),zAt=y=>low+(y-top)/h*(high-low),tAt=(y,k)=>time(zAt(y),k),yAt=(t,k)=>top+(vertical(t,k)-low)*h/(high-low);
   frame={columns,keys,start,h,top,width,dx,side,tAt,yAt,zAt,low,high};
   plot.width=Math.round(W*dpi);plot.height=Math.round(H*dpi);
   const ink=theme("ink"),line=theme("line"),font=getComputedStyle(document.body);
   ctx.scale(dpi,dpi);ctx.fillStyle=theme("canvas");ctx.fillRect(0,0,W,H);
   ctx.font=font.fontSize+" "+font.fontFamily;
   const legend=$("scale");
   legend.classList.toggle("color",sel("palette")===1);
   legend.classList.toggle("reverse",$("flip").checked);
   legend.hidden=sel("palette")===2;
   const limit=(1/Math.abs(scale)).toPrecision(3);
   legend.firstElementChild.textContent="−"+limit;
   legend.lastElementChild.textContent="+"+limit;
   ctx.fillStyle=ink;ctx.fillText($("vertical").value,5,18);
   for(let i=0;i<=8;i++){
     const z=low+(high-low)*i/8;
     ctx.fillText((dm?-z:z).toFixed(1),4,top+i*h/8+4);
   }
   for(let j=0;j<side;j++){
     const left=start(j),lines=Math.ceil(h*dpi),image=document.createElement("canvas");
     image.width=count;image.height=lines;
     const c=image.getContext("2d"),raster=c.createImageData(count,lines),color=sel("palette"),wiggle=sel("wiggle");
     ctx.fillStyle=ink;ctx.fillText((side===2?["原始","处理后"][j]:$("source").value)+"　"+$("axis").value,left,18);
     for(let i=0;i<count;i+=Math.max(1,Math.ceil(64/dx)))ctx.fillText(axis(columns[i].k),left+i*dx,42);
     const times=dm?null:Array.from({length:lines},(_,l)=>tAt(top+h*(l+.5)/lines));
     for(let i=0;i<count;i++){
       const {r,series}=columns[i];
       for(let l=0;l<lines;l++){
         const a=GWTrace.at(series[j],sample(r,times?times[l]:tAt(top+h*(l+.5)/lines,columns[i].k)));
         if(!Number.isFinite(a)||color===2)continue;
         const u=Math.min(1,Math.max(-1,scale*a)),p=(l*count+i)*4;
         const v=128-126*u,m=Math.abs(u);
         raster.data[p]=color?248-m*(u<0?216:68):v;
         raster.data[p+1]=color?248-m*(u<0?157:189):v;
         raster.data[p+2]=color?248-m*(u<0?114:206):v;
         raster.data[p+3]=255;
       }
     }
     c.putImageData(raster,0,0);ctx.imageSmoothingEnabled=false;
     ctx.drawImage(image,left,top,width,h);
     ctx.strokeStyle=line;ctx.strokeRect(left,top,width,h);
     ctx.save();ctx.beginPath();ctx.rect(left,top,width,h);ctx.clip();
     if(wiggle)for(let i=0;i<count;i+=stride){
       const {r,series}=columns[i],x=left+(i+.5)*dx;
       ctx.strokeStyle=color===2?ink:"#122b39";ctx.lineWidth=.8;ctx.beginPath();
       for(let l=0;l<h;l++){
         const a=GWTrace.at(series[j],sample(r,tAt(top+l,columns[i].k)));
         if(!Number.isFinite(a))continue;
         const v=Math.max(-1,Math.min(1,scale*a))*stride*dx;
         ctx.lineTo(x+v,top+l);
         if(wiggle===2&&v>0||wiggle===3&&v<0)ctx.fillRect(x,top+l,v,1);
       }
       ctx.stroke();
     }
     const keyIndex=new Map(keys.map((v,i)=>[v,i]));
     for(const [points,muted] of [[data.versions[$("compare").value]?.points||[],true],[data.points,false]]){
       const previous=new Map();
       for(const p of points){
         if(p.k<keys[0]||p.k>keys.at(-1))continue;
         const i=keyIndex.get(p.k);if(i===undefined)continue;
         const x=left+(keys.length===1?.5:(.5+i*(count-1)/(keys.length-1)))*dx;
         ctx.fillStyle=muted?"#8792a2":p.kind==="断层"?"#dd4212":"#00a481";
         const y=yAt(p.t,p.k);
         if(p.kind==="断层"){
           const prev=previous.get(p.segment);
           if(prev){
             ctx.beginPath();ctx.strokeStyle=ctx.fillStyle;ctx.lineWidth=1.6;
             ctx.moveTo(prev.x,prev.y);ctx.lineTo(x,y);ctx.stroke();
           }
           previous.set(p.segment,{x,y});
         }
         ctx.beginPath();ctx.arc(x,y,3.6,0,Math.PI*2);ctx.fill();
       }
     }
     ctx.restore();
   }
   note(count+" / "+keys.length+" 道　"+data.points.length+" 拾取　±"+(1/Math.abs(scale)).toPrecision(4)+"　"+(keys.length>count?"抽道预览，缩放查看细节":"原道采样"));
 }

 function hit(e){
   if(!frame)return;
   const {start,side,columns,top,h,dx,tAt}=frame;
   const j=side===2&&e.offsetX>=start(1)?1:0,i=Math.floor((e.offsetX-start(j))/dx);
   const col=columns[i];
   if(!col||e.offsetY<top||e.offsetY>top+h)return;
   const t=tAt(e.offsetY,col.k),s=sample(col.r,t),x=col.series[j],a=GWTrace.at(x,s);
   return {...col,t,s,x,a,px:e.offsetX,py:e.offsetY};
 }
 function setRange(first,last){
   const n=Math.min(total,Math.max(1,Math.round(last-first+1)));
   $("first").value=Math.max(1,Math.min(Math.round(first),total-n+1));$("last").value=num("first")+n-1;draw();
 }
 function shift(d){const {first,last}=range();setRange(first+d,last+d)}
 function fit(){zoom=null;$("pitch").value=0;setRange(1,total)}
 plot.ondblclick=fit;
 plot.onwheel=e=>{
   const pt=hit(e);if(!pt)return;
   e.preventDefault();
   const f=e.deltaY<0?.65:1.5,k=pt.k+1;
   setRange(k+(num("first")-k)*f,k+(num("last")-k)*f);
 };
 plot.onpointermove=e=>{
   const pt=hit(e);
   if(!pt)return;
   if(drag&&sel("tool")===1){
     const box=$("selection");box.hidden=false;
     Object.assign(box.style,{left:Math.min(e.offsetX,drag.px)+"px",top:Math.min(e.offsetY,drag.py)+"px",
       width:Math.abs(e.offsetX-drag.px)+"px",height:Math.abs(e.offsetY-drag.py)+"px"});
   }
   $("cursor").textContent="#"+(pt.k+1)+"　"+pt.t.toFixed(3)+" ms　A "+(Number.isFinite(pt.a)?pt.a.toPrecision(6):"—");
 };
 plot.onpointerdown=e=>{drag=hit(e);plot.setPointerCapture(e.pointerId)};
 function makePoint(k,t){
   const r=row(k),confidence=num("confidence");
   if(!(confidence>=0&&confidence<=1)||!$("segment").value.trim())throw Error("需输入段名和 0–1 置信度");
   return {k,t,id:r.id,x:r.x,y:r.y,units:r.units,confidence,kind:sel("kind")?"断层":"层位",segment:$("segment").value,author:$("author").value};
 }
 plot.onpointercancel=()=>{drag=null;$("selection").hidden=true};
 plot.onpointerup=e=>{
   $("selection").hidden=true;
   const a=drag,b=hit(e);drag=null;
   if(!a||!b)return;
   const {k,r,t,x,s}=b;
   if(sel("tool")>=4&&frame.columns.length!==frame.keys.length)
     return note("当前为抽道预览，请缩小道范围后再拾取或编辑",true);
   if(num("single")!==k+1){$("freq").hidden=true;$("peak").textContent=""}
   $("single").value=k+1;$("head").textContent=JSON.stringify(r);
   switch(sel("tool")){
     case 1:
       if(Math.abs(a.py-b.py)>1)zoom=[frame.zAt(Math.min(a.py,b.py)),frame.zAt(Math.max(a.py,b.py))];
       return setRange(Math.min(k,a.k)+1,Math.max(k,a.k)+1);
     case 2:return shift(a.k-k);
     case 3:
       if(!anchor){anchor=b;note("请选择第二点");return}
       note("Δ道 "+(k-anchor.k)+"　Δt "+(t-anchor.t).toFixed(3)+" ms　Δ"+$("axis").value+" "+(axis(k)-axis(anchor.k)).toFixed(2));anchor=null;return;
     case 4:case 5:case 6:break;
     default:return;
   }
   if(!Number.isFinite(b.a))return note("当前道在此处没有样点",true);
   if(sel("tool")===6||sel("tool")===5&&!moving){
     const p=data.points.filter(p=>p.k===k).sort((u,v)=>Math.abs(u.t-t)-Math.abs(v.t-t))[0];
     if(!p||Math.abs(frame.yAt(p.t,k)-frame.yAt(t,k))>16)return note("请点击已有拾取点",true);
     if(sel("tool")===6)return mutate(()=>data.points.splice(data.points.indexOf(p),1));
     moving=p;note("请点击目标位置");return;
   }
   const j=GWTrace.snap(x,s,$("snap").value);
   if(j===null)return note("附近未找到指定事件",true);
   const pt=makePoint(k,ms(r,j));
   if(moving){
     const old=moving;moving=null;
     mutate(()=>Object.assign(old,{k,t:pt.t,id:r.id,x:r.x,y:r.y,units:r.units}));
   }else mutate(()=>data.points.push(pt));
 };
 $("tool").onchange=()=>{anchor=moving=null};
 $("pick").onclick=()=>{$("tool").selectedIndex=4;moving=null;note("在剖面上点击拾取")};
 $("track").onclick=async()=>{
   const seed=data.points.at(-1),mode=$("snap").value;
   if(seed?.kind!=="层位"||mode==="free")throw Error("请先拾取层位并选择波峰、波谷或过零");
   const blocked=new Set(data.points.filter(p=>p.kind==="断层").map(p=>p.k)),points=[];
   let t=seed.t;
   const faultEnds=new Map();
   for(const p of data.points)if(p.kind==="断层"){
     if(faultEnds.has(p.segment)){
       const prev=faultEnds.get(p.segment);
       for(let k=Math.max(0,Math.min(prev,p.k));k<=Math.min(total-1,Math.max(prev,p.k));k++)blocked.add(k);
     }
     faultEnds.set(p.segment,p.k);
   }
   if(blocked.has(seed.k))throw Error("不能从断层道起追");
   const version=token;
   for(let k=seed.k+1;k<num("last");k++){
     if(blocked.has(k)||k-seed.k>2000)break;
     const r=row(k),v=await raw(k);
     if(version!==token)return;
     if(t<r.delay||t>ms(r,r.n-1))break;
     const j=GWTrace.snap(sel("source")===1?v:processed(v,r),sample(r,t),mode,4);
     if(j===null)break;
     t=ms(r,j);points.push({...seed,k,t,id:r.id,x:r.x,y:r.y,units:r.units});
   }
   if(points.length)mutate(()=>data.points.push(...points));else note("无可延续事件或已到断层边界");
 };
 $("snapshot").onclick=()=>mutate(async()=>{
   if(data.versions.length>=20)throw Error("最多保存 20 个解释版本");
   data.versions.push({name:new Date().toISOString(),points:structuredClone(data.points)});
 });
 function modelRecord(){
   return {kind:$("model").value,v:num("velocity"),gradient:num("gradient"),layers:$("layers").value,
     origin:num("origin"),spacing:num("spacing"),datumMode:$("datumMode").value,datum:num("datum"),datumSlope:num("datumSlope"),
     datumTable:$("datumTable").value,datumHeader:$("datumHeader").value,dz:num("dz")};
 }
 $("points").onclick=()=>{
   const m=velocity(),dm=datumModel(),model=modelRecord();
   const points=data.points.map(p=>{
     const d=m.depth(p.t),r=row(p.k),zRef=traceDatum(dm,p.k,r);
     if(!Number.isFinite(d+zRef))throw Error("深度或基准面无效");
     return {...p,trace:p.k+1,editedX:r.x,editedY:r.y,twtMs:p.t,depthM:d,datumM:zRef,elevationM:zRef-d};
   });
   textFile(JSON.stringify({sha256:idx.hash,model,points,versions:data.versions,chain:data.chain,changes:data.changes},null,2),"interpretation.json");
 };
 function times(){
   const lo=$("lo").value===""?-Infinity:num("lo"),hi=$("hi").value===""?Infinity:num("hi");
   if(!(lo<=hi))throw Error("时窗范围无效");return {lo,hi};
 }
 $("depth").onclick=async()=>{
   const {first,last}=range(),m=velocity(),dm=datumModel(),model=modelRecord(),{lo,hi}=times(),dz=model.dz;
   if(!(dz>0))throw Error("请设置正的深度步长");
   const rows=["trace,twt_ms,depth_m,elevation_m,amplitude"];
   for(let k=first-1;k<last;k++){
     const r=row(k),x=processed(await raw(k),r),zRef=traceDatum(dm,k,r);
     const a=Math.ceil(m.depth(Math.max(lo,r.delay))/dz),b=Math.floor(m.depth(Math.min(hi,ms(r,r.n-1)))/dz);
     if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||rows.length+b-a>1000000)throw Error("请缩小范围，单批最多一百万行");
     for(let i=a;i<=b;i++){
       const d=i*dz,t=m.time(d),j=sample(r,t);
       const v=GWTrace.at(x,Math.min(x.length-1,Math.max(0,j)));
       if(!Number.isFinite(v))throw Error("速度模型超出有效范围");
       rows.push([k+1,t,d,zRef-d,v].join(","));
     }
   }
   if(rows.length===1)throw Error("时窗内没有有效样点");
   const meta=JSON.stringify({model,datumDesc:dm.describe(),sha256:idx.hash,chain:data.chain,changes:data.changes,first,last});
   textFile("# "+meta+"\n"+rows.join("\n"),"depth.csv");
 };
 $("edit").onclick=async()=>{
   const {first,last}=range(),key=$("field").value,value=num("value"),step=num("step");
   const from=$("mapping").value;
   if(!from&&!Number.isFinite(value+step))throw Error("请输入数字");
   const c=from?{first,last,key,from}:{first,last,key,value,step};
   const preview=[first,...(last!==first?[last]:[])].map(i=>{
     const r=row(i-1);
     return " #"+i+"　"+r[key]+" → "+(from?r[from]:value+(i-first)*step);
   });
   if(await workNotice("批量修改道头","修改 "+(last-first+1)+" 道的 "+key+"，忽略筛选。\n"+preview.join("\n"),"应用修改"))mutate(()=>data.changes.push(c));
 };
 $("headers").onclick=()=>{
   const {first,last}=range(),names=Object.keys(row(first-1)),lines=["trace,"+names.join(",")];
   if(last-first>100000)throw Error("请按十万道分批");
   for(let k=first-1;k<last;k++){
     const r=row(k);
     if($("match").value.trim()!==""&&r[$("field").value]!==Number($("match").value))continue;
     lines.push([k+1,...names.map(key=>r[key])].join(","));
   }
   textFile(lines.join("\n"),"headers.csv");
 };
 $("raw").onclick=()=>{const {first,last}=range();download(GWSegy.subset(idx,first,last),"raw.sgy")};
 $("stop").onclick=()=>{controller?.abort();token++;note("已取消")};
 $("encoded").onclick=async()=>{
   if(controller)return;
   const {first,last}=range(),{lo,hi}=times();
   if(!await workNotice("另存 SEG-Y","道 "+first+"–"+last+"，时窗 "+lo+" 至 "+hi+" ms。将应用 "+data.chain.filter(x=>x.enabled).length+" 个步骤、"+data.changes.length+" 项道头修改，按原字节序另存 IEEE 单精度。","另存文件"))return;
   controller=new AbortController();
   const copy=structuredClone(data);
   try{
     const blob=await GWTraceIO.write(idx,{first,last,lo,hi,changes:copy.changes,signal:controller.signal,
       transform:(v,r)=>GWTrace.process(v,r,copy.chain),progress:f=>note("输出 "+Math.floor(f*100)+"%")});
     download(blob,"processed.sgy");note("已生成处理文件");
   }catch(e){if(e.name!=="AbortError")throw e}finally{controller=null}
 };
 $("image").onclick=()=>plot.toBlob(blob=>download(blob,"section.png"));

 async function spectrum(group){
   let {first,last}=range();
   if(!group)first=last=num("single");
   GWSegy.subset(idx,first,last);
   if(last-first>=512)throw Error("平均谱每批最多 512 道");
   const {lo,hi}=times();
   let sum,interval,length;
   for(let k=first-1;k<last;k++){
     const r=row(k),x=await raw(k),a=Math.max(0,Math.ceil(sample(r,lo))),b=Math.min(x.length,1+Math.floor(sample(r,hi)));
     if(b-a<4)throw Error("时窗内不足 4 个样点");
     if(sum&&(r.interval!==interval||length!==b-a))throw Error("请按相同采样间隔和时窗长度分组");
     const v=sel("source")===1?x:processed(x,r);
     const s=GWTrace.spectrum(v.slice(a,b),r.interval,$("window").value);
     if(!sum){sum=s;length=b-a;interval=r.interval}
     else for(let i=0;i<s.length;i++)sum[i][1]+=s[i][1];
   }
   for(const a of sum)a[1]/=last-first+1;
   const peak=sum.reduce((a,b)=>a[1]>b[1]?a:b),canvas=$("freq"),c=canvas.getContext("2d");
   canvas.dataset.mode=group?"average":"single";canvas.hidden=false;canvas.width=600;canvas.height=300;
   c.strokeStyle=theme("line");c.lineWidth=1;
   c.beginPath();c.moveTo(0,group?250:135);c.lineTo(600,group?250:135);
   if(!group){c.moveTo(0,205);c.lineTo(600,205)}
   c.stroke();
   c.fillStyle=theme("ink");c.font="24px Segoe UI";c.fillText("0",2,293);c.fillText(sum.at(-1)[0].toFixed(1)+" Hz",440,293);
   for(const col of group?[1]:[1,2]){
     c.beginPath();c.strokeStyle=col===1?theme("primary"):theme("sel-body");c.lineWidth=2;
     sum.forEach((a,i)=>c.lineTo(i*599/(sum.length-1),col===1?(group?250:135)-(group?235:120)*a[1]/(peak[1]||1):205-a[2]*50/Math.PI));c.stroke();
   }
   $("peak").textContent=(group?"平均幅值":"上图幅值，下图相位 ±π")+"　单边窗和归一化　Δt "+interval+" µs　"+length+" 样点　峰值 "+peak[0].toFixed(2)+" Hz / "+peak[1].toPrecision(4);
 }
 for(const id of ["lo","hi","single","window","source"])$(id).addEventListener("change",()=>{
   $("freq").hidden=true;$("peak").textContent="";
 });
 $("spectrum").onclick=()=>spectrum(false);$("average").onclick=()=>spectrum(true);
 $("add").onclick=()=>{
   const step={op:$("op").value,a:num("a"),b:num("b"),enabled:true};
   GWTrace.process(new Float64Array(8),row(num("first")-1),[step]);
   mutate(()=>data.chain.push(step));
 };
 function params(){
   const op=$("op").value;
   $("labelA").hidden=["dc","trend"].includes(op);$("labelB").hidden=!["band","notch"].includes(op);
   $("labelA").firstChild.nodeValue=({gain:"指数",agc:"窗长 ms",band:"下限 Hz",notch:"下限 Hz"})[op]||"参数";
 }
 $("op").onchange=()=>{params();$("a").value=({gain:1,agc:100,band:10,notch:48})[$("op").value]||0;$("b").value=$("op").value==="notch"?52:80};
 $("undo").onclick=()=>restore(undo,redo);$("redo").onclick=()=>restore(redo,undo);
 $("draw").onclick=draw;$("fit").onclick=fit;$("left").onclick=()=>shift(-10);$("right").onclick=()=>shift(10);
 $("save").onclick=()=>sync(true);
 for(const id of ["source","palette","wiggle","vertical","axis","gain","pitch","clip","flip","compare","match","field","spacing","origin","model","gradient","velocity","layers","datum","datumSlope","datumTable","datumHeader"]){
   $(id).onchange=()=>{if(["vertical","model","velocity","gradient","layers","spacing","origin"].includes(id)||id.startsWith("datum"))zoom=null;draw()};
 }
 new ResizeObserver(draw).observe($("paper"));
 $("cube").onclick=()=>GWCubeView({idx,row,raw,velocity,modelRecord,download,theme});
 mappingMode();params();refresh();
 if(session.volume)$("cube").click();
})();
