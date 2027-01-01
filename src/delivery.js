"use strict";
const GWDelivery=(()=>{
 const pref="gw.layout.v1",en=()=>document.documentElement.lang==="en";
 const presets=[
   ["现场质控","Field QC",0,"data",["view.workspace.table","processing.field.terrain"]],
   ["解释建模","Interpretation",2,"",["view.seismic.section","view.seismic.combined"]],
   ["试验对照","Experiments",3,"stats",["inversion.results.compare","inversion.learning.open"]],
   ["成果制图","Publishing",4,"",["layout.figures.export","layout.reports.review"]]
 ];
 function capture(){
   return {stage:activeStage,panel:GWWorkspaceView.active(),drawer:$("drawer").hidden?"":sheet,
     focus:document.body.classList.contains("focus"),domain:domain?.slice(),pins:GWCommandUI.favorites()};
 }
 function apply(v){
   if(!v||!Number.isInteger(v.stage)||!stages[v.stage]||!["data","stats","log",""].includes(v.drawer)||!Array.isArray(v.pins))
     throw Error("未保存该布局或格式不正确");
   const [a,b]=v.domain||extent;
   domain=Number.isFinite(a+b)&&Math.min(extent[1],b)>Math.max(extent[0],a)?[Math.max(extent[0],a),Math.min(extent[1],b)]:extent.slice();
   document.body.classList.toggle("focus",!!v.focus);
   GWCommandUI.favorites(v.pins);
   setStage(v.stage);switchView(v.panel||"profile");
   if(v.drawer)toggleSheet(v.drawer,true);else $("drawer").hidden=true;
   refresh();
 }
 function layouts(){
   check(p,"请打开工区");
   fieldsDialog(en()?"Workspace layout":"工作布局",[
     [en()?"Layout":"布局","0",[...presets.map((v,i)=>[String(i),v[en()?1:0]]),["personal",en()?"Personal":"个人布局"],["workspace",en()?"Project":"工区布局"],["reset",en()?"Restore defaults":"恢复默认布局"]]],
     [en()?"Action":"操作","apply",[["apply",en()?"Apply":"应用布局"],["save",en()?"Save current view":"保存当前视图到个人或工区"]]]
   ],([key,action])=>{
     if(action==="save"){
       check(["personal","workspace"].includes(key),"请选择个人布局或工区布局");
       const v=capture();
       if(key==="personal")localStorage.setItem(pref,JSON.stringify(v));
       else{for(const line of [p,...p.lines])delete line.workspaceLayout;p.workspaceLayout=v;updateDirty()}
       return;
     }
     if(key==="personal")return apply(JSON.parse(localStorage.getItem(pref)||"null"));
     if(key==="workspace")return apply(p.workspaceLayout||p.lines.find(x=>x.workspaceLayout)?.workspaceLayout);
     const [,,stage,drawer,pins]=presets[+key]||[null,null,0,"",[]];
     apply({stage,drawer,pins,panel:"profile"});
   });
   $("dialogBody").append(en()?"Changes panels, favorites and viewport only.":"仅调整面板、命令搜索收藏和视口。保存工区布局后请保存工区文件。");
 }
 async function digest(text){
   const raw=await crypto.subtle.digest("SHA-256",typeof text==="string"?new TextEncoder().encode(text):text);
   return Array.from(new Uint8Array(raw),n=>n.toString(16).padStart(2,"0")).join("");
 }
 function lineSnapshot(){
   // Allow only data needed to reproduce processing. Do not serialize paths, history or plugins.
   const obs={},files={},fields=[],channels=Object.keys(processed);
   check(channels.length,"当前测线没有已加载的观测");
   const pipeline=p.pipeline.map(s=>{
     const allowed=["key","op","value","enabled","inputId","curveId","revision","configuredAt","surface","alpha","selection","sourceFactor","sourceDamping",
       "sameUnit","formula","corrections","changes","order","width","method"];
     return Object.fromEntries(allowed.filter(k=>Object.hasOwn(s,k)).map(k=>[k,s[k]]));
   });
   for(const key of channels){
     const original=p.obs[key],data=processed[key];
     obs[key]={name:key+".dat",rows:original.rows,elevations:original.elevations};
     const filled=original.missing==="interpolate"&&Array.isArray(original.raw)
       ?original.raw.filter(r=>r[1]==null).map(r=>r[0]):original.interpolatedX;
     if(filled?.length)obs[key].interpolatedX=filled;
     const {main,others}=profileCurves(key,data);
     const results=[];
     for(const c of [data.original,...data.curves]){
       const id=c.index??-1,file=key+(id<0?"":"-step-"+(id+1))+".dat";
       files[file]=formatProcessed(key,c,[],"dat","L01",c.knownSurface?"up":"none");
       results.push({id,file,parent:c.parent?.index??-1,unit:c.unit,columns:c.knownSurface?"x_m z_up_m value":"x_m value",
         alpha:c.info?.alpha??c.step?.alpha??null,solver:c.info?.solver??null,converged:c.info?.converged??null,
         rmse:c.info?.rmse??null,iterations:c.info?.iteration??null});
     }
     fields.push({key,originalSHA256:original.source?.sha256??null,main:main.index??-1,overlays:others.map(c=>c.index??-1),results});
     files[key+".svg"]=vector("profile",{channel:key,model:false,processed:true,trim:true,width:1240,rowHeight:420});
   }
   const line={version:1,name:"Profile",lineName:"L01",id:"L01",height:p.height??0,terrain:p.terrain,terrainPlaceholder:!!p.terrainPlaceholder,
     field:p.field,kind:p.kind,bodies:[],obs,pipeline,guide:false,snapshots:[]};
   validate(line);
   const again=processData(line);
   for(const {key,results} of fields){
     const curves=[again[key].original,...again[key].curves];
     check(curves.length===results.length&&curves.every((c,i)=>formatProcessed(key,c,[],"dat","L01",c.knownSurface?"up":"none")===files[results[i].file]),
       "精简参数无法复现此处理链，已停止导出。请另存完整工区。");
   }
   line.profileView={version:1,source:"data",mode:channels.length===2?"both":channels[0]==="grav"?"g":"m",linesOnly,curves:{}};
   for(const f of fields)line.profileView.curves[f.key]=GWWorkspaceView.snapshotSelection(again[f.key],f.main,f.overlays);
   files["profile.gmp2"]=JSON.stringify({version:2,surveys:{activeLineId:line.id,lines:[line]},scenarios:[]});
   files["README.txt"]="GravWeave "+OPS_VERSION+"\r\n解压后先查看 SVG 与 manifest.json。DAT 无表头，列顺序见清单，距离与高程均为米。原场为导入映射后的数值。步骤号从 1 开始，清单索引从 0 开始，-1 代表原场。打开 profile.gmp2 复算本测线处理结果。无模型、外部插件和原文件路径。此包不复现反演或训练。\r\n";
   return {files,fields};
 }
 function imageRecord(image){
   const {cfg,dl}=image;
   const select=(o,keys)=>Object.fromEntries(keys.filter(k=>o?.[k]!==undefined).map(k=>[k,o[k]]));
   return {
     schema:"gravweave-imaging-review/1",stale:!!image.stale,
     grid:select(cfg,["nx","ny","nz","x0","y0","top","dx","dy","dz","channels","kind","splitAt"]),
     solver:select(cfg,["solver","backend","iterations","choose","smooth","tolerance","wx","wy","wz","reference","refG","refM","noise","bounds","fallbackFrom"]),
     training:dl?select(dl,["epoch","trainingSeed","lastEpoch","loadedEpoch","bestEpoch","device","weightsSha256","stoppedEarly","optimizer","scheduler"]):null,
     errors:image.errors,history:image.history,fields:image.values,predictions:image.predictions,
     stations:image.rows?.map(r=>select(r,["x","y","z","grav","mag"])),
     diagnostics:image.diagnostics,components:image.components,uncertainty:image.uncertainty,
     interfaceElevation:image.interfaceElevation
   };
 }
 async function printSnapshot(files,fields,review){
   const paper=$("paper");
   paper.replaceChildren();
   const root=reportElement(paper,"div","","technicalReport");
   function page(title){
     const section=reportElement(root,"div","","techPage");
     reportElement(section,"div","GRAVWEAVE     /     "+OPS_VERSION+"     ·     测线处理复核","techBar");
     reportElement(section,"h2",title);
     return section;
   }
   for(const field of fields){
     const section=page(seriesNames[field.key]+" · 处理剖面");
     reportElement(section,"p","里程和高程均以米计，高程向上为正。图件按当前选择绘制，附表列出全部启用的处理结果。");
     const figure=reportElement(section,"figure","");
     insertGraphic(figure,files[field.key+".svg"]);
     reportElement(figure,"figcaption","图中主曲线　"+(field.main<0?"原场":"步骤 "+(field.main+1)));
     const table=reportElement(section,"table","");
     const row=values=>{const tr=table.insertRow();for(const value of values)tr.insertCell().textContent=value};
     row(["步骤","文件","输入","单位","阻尼 α","收敛"]);
     for(const r of field.results)row([r.id<0?"原场":r.id+1,r.file,r.id<0?"—":r.parent<0?"原场":r.parent+1,r.unit,
       r.alpha==null?"—":Number(r.alpha).toPrecision(4),r.converged==null?"未记录":r.converged?"是":"否"]);
     reportElement(section,"p","原文件 SHA-256　"+(field.originalSHA256||"未记录"),"techRef");
   }
   if(review){
     const section=page("成像结果复核");
     reportElement(section,"p",review.stale?"输入已变化，本页为历史结果，不能用作当前拟合结论。":"随附数值快照用于检查结果，不包含训练权重。","summary");
     for(const [k,d] of Object.entries(review.diagnostics||{})){
       reportElement(section,"p",(seriesNames[k]||k)+"　"+(d.converged?"收敛":d.targetReached?"达到目标":"未收敛")+"　α "+(d.alpha??"—"));
     }
     if(review.training){
       const t=review.training;
       reportElement(section,"p","训练种子 "+(t.trainingSeed??"未知")+"　最后更新步 "+(t.lastEpoch??"未知")+"　最佳验证步 "+(t.bestEpoch??"未记录")+"　采用权重步 "+(t.loadedEpoch??"未知"));
     }
     for(const [k,v] of Object.entries(review.errors||{}))reportElement(section,"p",(seriesNames[k]||k)+"　RMSE "+v+" "+(units[k]||""));
   }
   try{
     await document.fonts.ready;
     await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
     check(root.isConnected,"报告已切换，请重新导出");
     return await send("profileReportPdf",{});
   }finally{root.remove()}
 }
 let printing=false;
 async function reproduce(includeImage){
   check(!printing,"正在生成复现包");
   printing=true;
   try{
   const {files,fields}=lineSnapshot();
   const review=includeImage&&p.imaging?imageRecord(p.imaging):null;
   if(review){
     files["imaging-review.json"]=JSON.stringify(review);
     files["README.txt"]+="成像快照仅用于复核，未包含训练权重、插件、外部先验及其文件路径。\r\n";
   }
   const pdf=await printSnapshot(files,fields,review);
   files["profile-report.pdf"]=pdf;
   const manifest={schema:"gravweave-profile/1",version:OPS_VERSION,created:new Date().toISOString(),fields,sha256:{}};
   let size=0;
   for(const [name,content] of Object.entries(files)){
     size+=JSON.stringify(content).length;
     check(size<56000000,"材料超过单包限制，请精简处理链或取消附带成像快照");
     manifest.sha256[name]=await digest(name==="profile-report.pdf"?Uint8Array.from(atob(content),ch=>ch.charCodeAt(0)):content);
   }
   files["manifest.json"]=JSON.stringify(manifest,null,2);
   files["SHA256SUMS.txt"]=Object.entries({...manifest.sha256,"manifest.json":await digest(files["manifest.json"])}).map(([name,sum])=>sum+"  "+name).join("\n")+"\n";
   await exportText("profile-reproduction",files,"zip");
   }finally{printing=false}
 }
 function verifyPackage(){
   const picker=document.createElement("input");picker.multiple=true;picker.type="file";
   picker.onchange=async()=>{
     try{
       const files=new Map(Array.from(picker.files,f=>[f.name,f])),manifest=files.get("manifest.json");
       check(manifest&&manifest.size<4000000,"请选择解压后的 manifest.json 和全部成果文件");
       const m=JSON.parse(await manifest.text());
       check(m.schema==="gravweave-profile/1"&&Array.isArray(m.fields)&&m.sha256&&Object.keys(m.sha256).length>0,"不支持的清单格式");
       check(Object.hasOwn(m.sha256,"profile.gmp2")&&m.fields.length>=1&&m.fields.length<=2,"清单缺少工区或有效通道");
       const rows=[m.version===OPS_VERSION?"版本一致":"版本不同 · "+String(m.version)];
       for(const [name,sum] of Object.entries(m.sha256)){
         const f=files.get(name);
         const state=!f?"缺文件":f.size>268435456?"超出校验上限":await digest(await f.arrayBuffer())===sum?"一致":"内容不符";
         rows.push(name+"　"+state);
       }
       for(const field of m.fields){
         if(!["grav","mag"].includes(field?.key))continue;
         const current=processed[field.key]?.original;
         const same=current&&await digest(formatProcessed(field.key,current,[],"dat","L01",current.knownSurface?"up":"none"))===m.sha256[field.key+".dat"];
         rows.push(seriesNames[field.key]+"　"+(!current?"当前无输入":same?"当前输入一致":"当前输入不同"));
       }
       dialog("复现包只读核对","",null,null,true);
       reportElement($("dialogBody"),"pre",rows.join("\n"),"sourcePreview");
     }catch(error){reportFailure(error)}
   };
   picker.click();
 }
 function review(){
   check(p,"请打开工区");
   const lines=[p,...p.lines],plan=planBatchAtlas(lines.map(l=>({...l,hasGrid:!!l.plane})),p.layout?.frames?.length?p.layout:{frames:[{kind:'plane'},{kind:'image'}]});
   const list=lines.map(l=>({
     line:l.lineName||l.id,crs:l.crs||"未声明",datum:l.verticalDatum||"未声明",
     fields:["grav","mag"].filter(k=>l.obs[k]).map(k=>({channel:k,unit:l.obs[k].unit||(k==="grav"?"mGal":"nT"),raw:l.obs[k].rows?.length||0,
       sourceSHA256:l.obs[k].source?.sha256??null,mappingVersion:l.obs[k].source?.version??null,enabled:(l.pipeline||[]).filter(s=>s.enabled&&s.key===k).map(s=>s.op)})),
     missing:plan.pageMap.find(r=>r.lineId===l.id)?.missing||[],stale:!!l.imaging?.stale,
     run:l.imaging?.dl?.slot||l.jointRuns?.[0]?.fingerprint||null,
     external:(l.externalAssets||[]).map(a=>({type:a.type,hash:a.hash}))
   }));
   const rows=list.map(a=>"<tr>"+[a.line,a.crs+" / "+a.datum,a.fields.map(f=>f.unit+" × "+f.raw+" → "+(f.enabled.join(",")||"原始")).join(" / ")||"无观测",a.missing.join(",")||"—",a.stale?"已过期":a.run||"无引用"].map(s=>"<td>"+textEscape(String(s))+"</td>").join("")+"</tr>").join("");
   dialog("交付检查　"+OPS_VERSION,'<p>已加载 '+list.length+' 条测线，未加载 '+pendingDbLines().length+' 条。请确认原始与处理后字段、图件单位、授权和目标路径。</p><table><tr><th>测线</th><th>坐标 / 高程</th><th>原始样点 → 处理</th><th>缺图</th><th>运行引用</th></tr>'+rows+'</table><label>数据来源与授权依据<input id="reviewRights"></label><label><input type="checkbox" id="reviewUnits">已复核图件单位、缺图和处理版本</label><label><input type="checkbox" id="reviewOverwrite">已核对目标位置和覆盖风险</label>',"导出核对记录",()=>{
     const rights=$("reviewRights").value.trim();
     check(rights&&$("reviewUnits").checked&&$("reviewOverwrite").checked,"请填写来源与授权依据，并完成两项人工核对");
     exportText("delivery-review",JSON.stringify({version:OPS_VERSION,created:new Date().toISOString(),rights,unitsReviewed:true,overwriteReviewed:true,
       unloaded:pendingDbLines().length,layoutConfigured:!!p.layout,lines:list},null,2),"json");
   },true);
   const docs=$("dialogBody");
   reportElement(docs,"p","测线复现包仅包含当前测线的归一化观测、处理参数、每步 DAT、曲线 SVG、PDF 与校验清单。请检查图中名称及数据分享权限。解压后可多选文件只读核对。");
   const include=document.createElement("input");include.type="checkbox";include.id="includeImageReview";
   if(p.imaging){
     const label=document.createElement("label");
     label.append(include," 附带成像复核快照（含测点坐标和物性值，不含模型权重）");docs.append(label);
   }
   docs.append(mkButton("核对解压文件",verifyPackage),mkButton("导出测线复现包",()=>{
     check($("reviewRights").value.trim()&&$("reviewUnits").checked&&$("reviewOverwrite").checked,"请先完成交付检查");
     $("dialog").close();reproduce(include.checked).catch(reportFailure);
   }));
 }
 function updates(){
   dialog("手动检查更新","<p>仅在点击检查后访问 GitHub 公开发布清单。不会上传工区或自动安装。可选择已下载的 ZIP 核对 SHA-256。</p><button id='releaseQuery'>检查 GitHub 预发布</button> <button id='releaseHash' disabled>核对本地 ZIP</button><p id='releaseState'></p>",null,null,true);
   const button=$("releaseQuery"),verify=$("releaseHash"),label=$("releaseState");
   let current;
   button.onclick=async()=>{
     button.disabled=verify.disabled=true;label.textContent="检查中…";
     try{
       current=await send("releaseQuery",{});
       label.textContent=(current.newer?"有更新版本":"未发现更高版本")+"　"+current.tag+"　"+current.name+"　SHA-256 "+current.hash;
       verify.disabled=false;
     }catch(e){label.textContent="无法检查更新　"+e.message}
     finally{button.disabled=false}
   };
   verify.onclick=async()=>{
     verify.disabled=button.disabled=true;
     try{
       const digest=await send("releaseHash",{});
       if(digest)label.textContent=(digest===current.hash?"哈希匹配":"哈希不符，请勿安装")+"　"+current.name+"　实际 SHA-256 "+digest;
     }catch(e){label.textContent=e.message}
     finally{verify.disabled=button.disabled=false}
   };
 }
 return {layouts,review,updates,lineSnapshot};
})();
