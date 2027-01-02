"use strict";
const GWAssets=(()=>{
 const linked=new Map();
 const columns="pos n interval id shot channel cdp offset scalar x y units delay cdpX cdpY inline crossline elevScalar recElev srcElev recDatum srcDatum".split(" ");
 const packIndex=index=>index.traces.map(r=>columns.map(k=>r[k]));
 function unpackIndex(rows){
   if(!Array.isArray(rows)||rows.length>150000)throw Error("缓存道数超限");
   return rows.map(values=>{
     if(!Array.isArray(values)||values.length!==columns.length||!values.every(Number.isFinite))throw Error("无效道头缓存");
     const row={};
     for(let i=0;i<columns.length;i++)row[columns[i]]=values[i];
     return row;
   });
 }
 let active=null,windowRef=null,partial=null;
 function list(){return Array.isArray(p?.externalAssets)?p.externalAssets:[]}
 function current(){return list().find(a=>a.hash===active&&a.type==="SEG-Y")&&linked.get(active)?.index}
 function remember(entry){
   if(!p)blankWorkspace();
   if(!p)throw Error("请先建立工区");
   p.externalAssets=[entry,...list().filter(a=>a.hash!==entry.hash)];
   updateDirty();
 }
 function save(key,state){
   const old=list().find(a=>a.hash===key);
   if(!old||!linked.has(key))throw Error("工区或资料已切换，请重新关联");
   remember({...old,state:structuredClone(state)});
 }
 async function attach(file,type,endian="auto",signal,progress=()=>{},expected){
   const owner=p;
   const ticket=crypto.randomUUID();
   const stop=()=>send("assetCancel",{ticket}).catch(reportFailure);
   signal?.addEventListener("abort",stop,{once:true});
   let hash;
   try{hash=await send("assetHash",{ticket},[file])}
   finally{signal?.removeEventListener("abort",stop)}
   signal?.throwIfAborted();
   if(owner!==p)throw Error("工区已切换");
   const replaced=list().find(a=>a.name===file.name&&a.hash!==hash);
   if(!expected&&replaced&&linked.get(replaced.hash)?.file.name===file.name){
     linked.delete(replaced.hash);
     if(active===replaced.hash)active=null;
   }
   if(expected&&expected!==hash){
     linked.delete(expected);
     if(active===expected)active=null;
     throw Error("文件内容已变化，旧解释已停用。请作为新资料导入。");
   }
   const old=list().find(a=>a.hash===hash);
   if(old&&old.type!==type)throw Error("文件已按 "+old.type+" 登记，请先移除旧引用");
   let index,warning="";
   if(type==="SEG-Y"){
     const head=new DataView(await file.slice(3224,3226).arrayBuffer());
     const le=endian==="little"||endian==="auto"&&![1,2,3,5,6,7,8,9,10,11,12,15,16].includes(head.getUint16(0));
     const key=hash+(le?"l":"b");
     try{
       const data=await send("indexGet",{key});
       if(data){
         const a=JSON.parse(data);
         a.traces=unpackIndex(a.traces);
         let pos=a.start;
         if(a.indexVersion===2&&a.hash===hash&&a.le===le&&Number.isInteger(a.measurement)&&a.traces.length&&a.traces.every(r=>{
           if(pos!==r.pos||!Number.isInteger(r.n)||r.n<1||r.n>8388608||!(r.interval>0))return false;
           pos+=240+r.n*a.size;return true;
         })&&pos===file.size){index={...a,file};warning="已复用磁盘索引";}
       }
     }catch{warning="索引不可用，重新扫描。"}
     if(!index){
       const checkpoint=partial?.key===key?partial:{key};
       partial=null;
       try{index=await GWSegy.scan(file,endian,signal,progress,checkpoint)}
       catch(e){
         if(signal?.aborted&&checkpoint.traces?.length)partial=checkpoint;
         throw e;
       }
       if(index.traces.length<=150000){
         try{if(!await send("indexPut",{key,data:JSON.stringify({...index,traces:packIndex(index),file:undefined,hash})}))warning="索引超限，仅在内存使用。"}
         catch{warning="磁盘缓存写入失败，仅在内存使用。"}
       }else warning="超大道集仅保留内存索引。";
     }
     index.hash=hash;index.warning=warning;
     if(partial?.key===key)partial=null;
   }
   signal?.throwIfAborted();
   if(p!==owner)throw Error("工区已切换");
   const entry={hash,type,name:file.name,relativePath:file.name,size:file.size,checked:new Date().toISOString(),little:index?.le,
     geometry:index&&{count:index.traces.length,dt:index.dt,format:index.format},state:old?.state};
   remember(entry);linked.set(hash,{file,index});
   if(index)active=hash;
   return index;
 }
 async function openSection(volume=false){
   const index=current();
   if(!index)throw Error("请先导入或重新关联 SEG-Y");
   const key=index.hash,channel=crypto.randomUUID(),port=new BroadcastChannel(channel);
   windowRef?.close();windowRef=port;
   const scope=p.id;
   port.onmessage=({data})=>{
     try{
       if(p?.id!==scope||current()!==index)throw Error("工区或资料已切换，请重新打开剖面");
       if(data.ready)port.postMessage({index,volume,icons:{undo:icons.undo,redo:icons.redo,save:icons.save,image:icons.download,fit:icons.fit,draw:icons.reset,add:icons.plus,headers:icons.table,pick:icons.edit},settings:gwLoadSettings(),state:list().find(a=>a.hash===key).state});
       if(data.state){save(key,data.state);if(data.confirm)port.postMessage({saved:true})}
     }catch(e){port.postMessage({error:e.message})}
   };
   await send("sectionOpen",{channel});
 }
 function manage(){
   const d=document.createElement("dialog");
   d.id="sgReview";
   d.innerHTML='<header><strong>工区外部资料 / SHA-256</strong><button>关闭</button></header><section><select><option>SEG-Y</option><option>DEM</option><option>GeoTIFF</option><option>ONNX</option><option>Checkpoint</option><option>GMPZ</option></select><input type="file"><button>打包已关联资料</button></section><small>迁移工区请先保存工区，再添加对应的 GMPZ 文件。解压后按哈希重新关联。模型文件仅登记，不执行。</small><p></p><article></article>';
   const [close,pack]=d.querySelectorAll("button"),input=d.querySelector("input"),select=d.querySelector("select"),note=d.querySelector("p");
   let pending;
   function render(){
     const body=d.querySelector("article");body.replaceChildren();
     for(const a of list()){
       const line=document.createElement("section"),label=document.createElement("span");
       label.textContent=[a.type,a.name,(a.size/1048576).toFixed(2)+" MiB",linked.has(a.hash)?"已关联":"需定位",a.checked].join("　");
       label.title=a.hash;line.append(label);
       const button=(label,click)=>{const b=document.createElement("button");b.textContent=label;b.onclick=click;line.append(b)};
       button("重新定位",()=>{pending=a;input.click()});
       if(a.type==="SEG-Y"&&linked.get(a.hash)?.index)button("打开",()=>{active=a.hash;d.close();openSection().catch(reportFailure)});
       button("移除",()=>{if(confirm("仅移除工区引用与关联解释，保留源文件？")){
         p.externalAssets=list().filter(x=>x.hash!==a.hash);linked.delete(a.hash);updateDirty();render();
       }});
       body.append(line);
     }
   }
   input.oncancel=()=>pending=null;
   input.onchange=async()=>{
     const file=input.files[0],ref=pending;pending=null;input.value="";
     if(!file)return;
     note.textContent="正在校验内容…";
     try{
       await attach(file,ref?.type||select.value,ref?ref.little?"little":"big":"auto",undefined,undefined,ref?.hash);
       note.textContent="已关联 "+file.name;
     }catch(e){note.textContent=e.message}
     render();
   };
   pack.onclick=async()=>{
     const hashes=list().map(a=>a.hash),files=hashes.map(h=>linked.get(h)?.file);
     if(!files.length||files.includes(undefined)){note.textContent="请先定位全部外部资料";return}
     try{note.textContent=await send("assetPack",{hashes},files)?"已写入 ZIP 与校验清单":"已取消"}
     catch(e){note.textContent=e.message}
   };
   close.onclick=()=>d.close();d.onclose=()=>d.remove();
   document.body.append(d);render();d.showModal();
 }
 return {current,attach,manage,openSection,settings:settings=>{
   windowRef?.postMessage({settings});
   document.getElementById("sgReview")?.dispatchEvent(new Event("gw-theme"));
 }};
})();
