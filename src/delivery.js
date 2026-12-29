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
 function review(){
   check(p,"请打开工区");
   const lines=[p,...p.lines],plan=planBatchAtlas(lines.map(l=>({...l,hasGrid:!!l.plane})),p.layout?.frames?.length?p.layout:{frames:[{kind:'plane'},{kind:'image'}]});
   const list=lines.map(l=>({
     line:l.lineName||l.id,crs:l.crs||"未声明",datum:l.verticalDatum||"未声明",
     fields:["grav","mag"].filter(k=>l.obs[k]).map(k=>({channel:k,unit:l.obs[k].unit||(k==="grav"?"mGal":"nT"),raw:l.obs[k].rows?.length||0,
       enabled:(l.pipeline||[]).filter(s=>s.enabled&&s.key===k).map(s=>s.op)})),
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
 return {layouts,review,updates};
})();
