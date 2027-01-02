"use strict";
// Internally Z is always elevation. Convert only the coordinate column at serialization.
const GWInversionDat=(()=>{
  const t=(zh,en)=>document.documentElement.lang==="en"?en:zh;
  const xLabel=()=>t("里程 m","Distance m");
  function datasets(volume=false){
    const entries=[];
    const xy=volume?[t("北 m","North m"),t("东 m","East m")]:[xLabel()];
    function add(id,title,columns,rows){
      entries.push({id,title,columns:[...xy,"Z",...columns],z:xy.length,rows});
    }
    function fields(k,points){
      const name=k==="grav"?t("重力","Gravity"):t("磁力","Magnetic");
      const labels=[t("目标","Target"),t("预测","Predicted"),t("残差","Residual")].map(v=>v+" "+units[k]);
      const types=["target","predicted","residual"];
      for(let j=0;j<3;j++){
        add(k+"-"+types[j],name+" / "+labels[j],[labels[j]],function*(){
          for(const [coords,a,b,r] of points())yield [...coords,[a,b,r][j]];
        });
      }
      add(k+"-fit",name+" / "+t("逐点拟合","Station fit"),labels,function*(){
        for(const [coords,a,b,r] of points())yield [...coords,a,b,r];
      });
    }
    return {entries,add,fields};
  }
  function image(s){
    const {cfg,values}=s,{nx,ny,nz,x0,y0,dx,dy,dz,top}=cfg;
    const {entries,add,fields}=datasets(ny>1);
    const horizontal=i=>ny>1?[x0+(i%nx+.5)*dx,y0+(Math.floor(i/nx)%ny+.5)*dy]:[x0+(i%nx+.5)*dx];
    const location=r=>ny>1?[r.x,r.y,r.z]:[r.x,r.z];
    function cells(id,label,arrays,columns=[label]){
      add(id,label,columns,function*(){
        for(let i=0;i<nx*ny*nz;i++){
          if(excluded(cfg,i))continue;
          yield [...horizontal(i),top-(Math.floor(i/(nx*ny))+.5)*dz,...arrays.map(a=>a[i])];
        }
      });
    }
    for(const k of cfg.channels){
      const label=k==="grav"?t("密度差","Density contrast")+" kg/m³":cfg.mvi?t("磁化幅值","Magnetization magnitude")+" A/m":
        cfg.kind==="M"?t("磁化强度差","Magnetization contrast")+" A/m":t("磁化率差","Susceptibility contrast")+" SI";
      cells(k+"-cells",label,[values[k]]);
      if(k==="mag"&&s.components)cells("mag-vector",t("磁化矢量","Magnetization vector"),s.components,["N A/m","E A/m","D A/m"]);
      fields(k,function*(){
        const stations=stationRows(cfg,s.rows,k),pred=s.predictions[k];
        check(stations.length===pred.length,t("预测值与站位数不一致","Prediction count differs from station count"));
        for(const [i,r] of stations.entries())yield [location(r),r[k],pred[i],r[k]-pred[i]];
      });
    }
    if(!cfg.mvi&&cfg.channels.includes("grav")&&cfg.channels.includes("mag")){
      cells("joint-cells",t("联合体元 / 密度差与磁性差","Joint cells / density and magnetics"),
        [values.grav,values.mag],[t("密度差","Density contrast")+" kg/m³",cfg.kind==="M"?t("磁化强度差","Magnetization contrast")+" A/m":t("磁化率差","Susceptibility contrast")+" SI"]);
    }
    if(s.pairReview){
      const spread=s.pairReview.spread;
      if(spread)cells("fold-std",t("三折模型标准差","Fold standard deviation"),[spread.grav,spread.mag],["SD kg/m³",cfg.kind==="M"?"SD A/m":"SD SI"]);
      if(s.doi)cells("joint-doi",t("联合参考模型依赖性","Joint reference sensitivity"),[s.doi.grav,s.doi.mag],["DOI G","DOI M"]);
    }
    if(s.interfaceElevation)add("interface",t("界面坐标","Interface coordinates"),[],function*(){
      for(let i=0;i<nx*ny;i++)yield [...horizontal(i),s.interfaceElevation[i]];
    });
    if(s.tensor)add("ftg-fit",t("重力梯度七分量拟合","FTG seven-component fit"),
      tensorLabels.flatMap(k=>["target","predicted","residual"].map(v=>k+" "+v)),function*(){
        for(const [i,r] of s.rows.entries())yield [...location(r),...s.tensor.table[i].flatMap(([a,b])=>[a,b,a-b])];
      });
    if(s.ftgPredictions||s.tensor){
      const labels=tensorLabels.slice(1);
      const parts=[["predicted",t("预测","Predicted")],["target",t("目标","Target")],["residual",t("残差","Residual")]];
      for(const [type,label] of parts){
        if(type!=="predicted"&&!s.tensor&&!s.ftgObserved)continue;
        add("ftg-"+type,t("六分量梯度 / ","Gradients / ")+label,labels,function*(){
          for(const [i,r] of s.rows.entries()){
            yield [...location(r),...labels.map((_,j)=>{
              const offset=j*s.rows.length+i;
              const [a,b]=s.tensor?s.tensor.table[i][j+1]:[s.ftgObserved?.[offset],s.ftgPredictions[offset]];
              return type==="predicted"?b:type==="target"?a:a-b;
            })];
          }
        });
      }
    }
    for(const [id,title,scalar,vector] of [
      ["mc",t("MC 标准差","MC standard deviation"),s.uncertainty,s.vectorMcStd],
      ["aleatoric",t("异方差模型标准差","Aleatoric standard deviation"),s.aleatoric,s.vectorAleatoricStd]
    ]){
      if(vector)cells("mag-vector-"+id,title+" / N E D",vector,["σN A/m","σE A/m","σD A/m"]);
      if(scalar)for(const k of cfg.channels){
        const unit=k==="grav"?"kg/m³":cfg.kind==="M"?"A/m":"SI";
        cells(k+"-"+id,title+" / "+unit,[scalar[k]]);
      }
    }
    if(s.interfaceStd)add("interface-std",t("界面及标准差","Interface and standard deviation"),["σ m"],function*(){
      for(let i=0;i<nx*ny;i++)yield [...horizontal(i),s.interfaceElevation[i],s.interfaceStd[i]];
    });
    return entries;
  }
  function profileSnapshot(run){
    const k=run.k,rows=processed[k].rows,x=rows.map(r=>r[0]),z=x.map(v=>terrainAt(v)+(p.height||0));
    const pred=solveModel({...p,bodies:run.bodies},x,z)[k];
    return {k,kind:p.kind,fit:rows.map(([v,a],i)=>[v,z[i],a,pred[i]]),
      vertices:run.bodies.flatMap((b,i)=>b.active?b.points.map(([v,h],j)=>[v,h,i+1,j+1,b.rho,b[p.kind]]):[])};
  }
  function profile(snapshot){
    const {entries,fields,add}=datasets();
    add("body-vertices",t("单元顶点及物性","Vertices and properties"),
      [t("单元号","Body"),t("顶点号","Vertex"),"Δρ kg/m³",snapshot.kind==="M"?"ΔM A/m":"Δχ SI"],()=>snapshot.vertices);
    fields(snapshot.k,function*(){
      for(const [x,z,a,b] of snapshot.fit)yield [[x,z],a,b,a-b];
    });
    return entries;
  }
  function joint(rec){
    const {entries,fields}=datasets();
    const labels=rec.independent?[t("无平滑","Unsmoothed"),t("指定平滑","Selected"),t("双倍平滑","Double")]:
      [t("无约束","Free"),t("零权重","Zero"),t("候选","Candidate"),t("双倍权重","Double")];
    const chosen=rec.result[rec.independent?1:2];
    entries.push({id:"interface",title:t("各方案界面坐标","Interface by case"),z:1,zCount:rec.result.length,
      columns:[xLabel(),...labels.map(l=>l+" Z")],
      rows:()=>rec.grid.cells.map((c,i)=>[c.x,...rec.result.map(r=>r.values[i])])});
    for(const [k,o] of Object.entries(rec.observations))fields(k,function*(){
      for(let i=0;i<o.x.length;i++){
        const r=chosen.channels[k].residual[i];
        yield [[o.x[i],o.z[i]],o.y[i],o.y[i]-r,r];
      }
    });
    return entries;
  }
  function encode(entry,down,limit=Infinity){
    const lines=[];
    let size=0;
    for(const row of entry.rows()){
      check(row.length===entry.columns.length&&row.every(Number.isFinite),t("存在缺失或非有限数值，未导出","Missing or non-finite values"));
      const line=row.map((v,j)=>down&&j>=entry.z&&j<entry.z+(entry.zCount||1)?-v:v).join("\t");
      // The desktop bridge serializes tabs and CRLF as escaped JSON characters.
      size+=line.length+row.length+3;
      check(size<60000000,t("超过保存容量，请缩小网格","Reduce grid size before saving"));
      lines.push(line);
      if(lines.length>=limit)break;
    }
    check(lines.length,t("没有可导出的有效数据","No valid data to export"));
    return lines.join("\r\n")+"\r\n";
  }
  function sources(){
    const result=[];
    if(p.imaging)result.push(["image",t("物性成像","Imaging"),()=>image(p.imaging),p.imaging.stale?
      t("输入已变更，导出的是上次成像快照。","Inputs changed. Exporting the last snapshot."):""]);
    if(inversion&&inversion.source===p&&(inversion.done||inversion.paused))
      result.push(["pending",t("反演监控 / 未采纳","Monitor / not adopted"),()=>profile(profileSnapshot(inversion))]);
    const last=p.records?.at(-1)?.datSnapshot;
    if(last)result.push(["adopted",t("最近采纳的剖面反演","Last adopted profile"),()=>profile(last)]);
    const po=p.annotations?.find(a=>a.name==="P–O 界面");
    if(po)result.push(["parker","Parker–Oldenburg",()=>[{id:"interface",title:t("界面","Interface"),columns:[xLabel(),"Z"],z:1,rows:()=>po.points}]]);
    for(const [i,r] of (p.jointRuns||[]).entries())result.push(["joint-"+i,t("界面记录","Interface")+" "+r.created,()=>joint(r),
      r.independent?t("拟合取指定平滑方案，目标已扣除常数偏移。","Fit uses selected smoothing and offset-corrected targets."):
      t("拟合取候选方案。","Fit uses the candidate solution.")]);
    return result;
  }
  function open(preferred){
    check(p,t("请先打开工区","Open a workspace first"));
    const choices=sources();
    check(choices.length,t("请先完成成像或暂停剖面反演，再导出结果。","Complete imaging or pause a profile inversion first."));
    check(!preferred||choices.some(c=>c[0]===preferred),t("当前结果没有可导出的反演快照，请重新反演。","No snapshot for this result. Run inversion again."));
    const source=p,initialImage=p.imaging;
    dialog(t("反演结果 DAT","Inversion results DAT"),'<div class="formgrid" id="invDatOptions"></div><p id="invDatNote"></p><p id="invDatCols"></p><pre id="invDatPreview" tabindex="0"></pre>',t("另存 DAT","Save DAT"),()=>{
      check(source===p&&(group.value!=="image"||(!imageProcess&&initialImage===p.imaging)),t("请等待计算完成后重新打开导出窗口","Reopen after computation finishes"));
      const entry=entries[+field.value],down=vertical.value==="down";
      exportText("inversion-"+group.value+"-"+entry.id+(down?"-d":"-z"),encode(entry,down),"dat").catch(reportFailure);
    },true);
    const form=$("invDatOptions");
    const group=addInput(form,t("结果来源","Source"),preferred||choices[0][0],()=>{},choices);
    const field=addInput(form,t("导出数据","Dataset"),"",()=>{},[]);
    const vertical=addInput(form,t("垂向坐标","Vertical coordinate"),"down",()=>{},
      [["down",t("d = −高程，向下为正","d = −elevation, positive down")],["up",t("高程，向上为正","Elevation, positive up")]]);
    let entries;
    function preview(reset){
      $("confirm").disabled=true;
      $("dialogError").textContent=$("invDatPreview").textContent=$("invDatCols").textContent="";
      try{
        if(reset){
          const [,,get,note]=choices.find(c=>c[0]===group.value);
          field.replaceChildren();
          entries=[];
          $("invDatNote").textContent=(note||"")+t("无表头，制表符分隔。残差 = 目标 − 预测。体元取中心，跳过空气。","Headerless TSV. Residual = target − predicted. Cell centers exclude air.");
          entries=get();
          field.replaceChildren(...entries.map((e,i)=>{
            const option=new Option(e.title,i);option.dataset.id=e.id;return option;
          }));
        }
        const e=entries[+field.value],down=vertical.value==="down";
        check(e,t("当前结果缺少数据","No data in this result"));
        $("invDatCols").textContent=e.columns.map(c=>c.replace(/Z$/,down?"d m":t("高程 m","Elevation m"))).join("   /   ");
        $("invDatPreview").textContent=encode(e,down,4);
        $("confirm").disabled=false;
      }catch(error){$("dialogError").textContent=error.message;}
    }
    group.onchange=()=>preview(true);
    field.onchange=vertical.onchange=()=>preview(false);
    preview(true);
  }
  return {open,profileSnapshot,image,encode,joint};
})();
