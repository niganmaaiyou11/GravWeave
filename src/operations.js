"use strict";
// 一维位场变换。先按距离等间隔采样，镜像延伸后做频域运算。
function transformSignal(rows,op,value,field,options={},diagnostic={}){
  const n=rows.length;
  check(n>=4,"频域处理至少需要 4 个样点");
  const N=2**Math.ceil(Math.log2(n*2));
  const fft=new libs.FFT(N);
  const freq=fft.createComplexArray(), spectrum=fft.createComplexArray();
  const dx=(rows.at(-1)[0]-rows[0][0])/(n-1);
  const sample=Continuation.spline(rows),start=Math.floor((N-n)/2);
  const uniform=range(n,rows[0][0],rows.at(-1)[0]).map(sample);
  const pad=new Float64Array(N);
  pad.set(uniform,start);
  Continuation.extend(n,N,i=>uniform[i],(j,v)=>pad[j]=v);
  fft.realTransform(freq,pad);
  if(op==="down")diagnostic.alpha=Continuation.choose(options.selection,options.alpha??.0025,add=>{
    for(let j=1;j<=N/2;j++)add(value*2*Math.PI*j/(N*dx),freq[2*j]**2+freq[2*j+1]**2,j===N/2?1:2);
  },diagnostic);
  const [I,D,,A]=field.map(v=>v*Math.PI/180);
  const hx=Math.cos(I)*Math.cos(D-A), down=Math.sin(I);
  for(let j=0;j<=N/2;j++){
    const k=2*Math.PI*j/(N*dx);
    let re=1,im=0;
    if(op==="match")re=1/Math.sqrt(1+(k*value/(2*Math.PI))**8);
    if(op==="up")re=Math.exp(-value*k);
    if(op==="down"){
      const a=Math.exp(-value*k);
      re=a*(1+diagnostic.alpha)/(a*a+diagnostic.alpha);
    }
    if(op==="vdr")re=k;
    if(op==="vdr2")re=k*k;
    if(op==="rtp"){
      const a=down*down-hx*hx,b=2*down*hx;
      const denom=a*a+b*b+value*value;
      re=j?a/denom:1;im=j&&j<N/2?-b/denom:0;
    }
    spectrum[2*j]=freq[2*j]*re-freq[2*j+1]*im;
    spectrum[2*j+1]=freq[2*j]*im+freq[2*j+1]*re;
  }
  fft.completeSpectrum(spectrum);
  const inverse=fft.createComplexArray();
  fft.inverseTransform(inverse,spectrum);
  const result=uniform.map((_,i)=>[rows[0][0]+i*dx,inverse[2*(i+start)]]);
  const restore=Continuation.spline(result);
  return rows.map(([x])=>[x,restore(x)]);
}
const operations={
  spike:["局部中值去飞点","偏差阈值（原单位）",1],
  sample:["等距重采样","间隔（m）",5],
  smooth:["滑动平均","半窗点数",3],
  detrend:["去线性趋势","",0],
  shift:["常量改正","加到原值的改正量",0],
  drift:["线性漂移扣除","末点相对首点漂移",0],
  table:["逐点改正","",0],
  terrain:["地形改正","",0],
  tie:["交点调平","",0],
  polynomial:["多项式趋势分离","趋势阶数（0–5）",2],
  match:["四阶低通滤波","截止波长（m）",25],
  normal:["正常重力扣除","纬度（°）",32.08765],
  free:["自由空气改正","系数（mGal/m）",.3086],
  bouguer:["中间层改正","密度（kg/m³）",2670],
  main:["磁主场扣除","主场（nT）",52038.842],
  levelLine:["曲面归算至水平面","目标高程（m，向上为正）",0],
  up:["向上延拓","高度（m）",10],
  down:["正则化向下延拓","深度（m）",5],
  vdr:["垂向一阶导数","",0],vdr2:["垂向二阶导数","",0],
  thdr:["水平导数模","",0],asa:["解析信号振幅","",0],tilt:["倾斜角 Tilt","",0],
  rtp:["剖面稳定化极","阻尼（> 0）",.08],
  formula:["测线通道公式","",0],
  adjust:["测点编辑","",0]
};
function observationZ(model,key,x){
  const z=model.obs[key].elevations;
  return z?(z.length===1?z[0][1]:interpolate(z,x)):interpolate(model.terrain,x)+(model.height||0);
}
function applyStep(rows,step,model,diagnostic={},inputZ){
  const {op,value:v}=step;
  check(operations[op]&&Number.isFinite(v),"处理参数无效");
  if(op==="levelLine"||(["up","down"].includes(op)&&step.surface==="drape"))check(!model.terrainPlaceholder||model.obs[step.key].elevations?.length,"请先导入有效高程，空白工区的占位地形不能用于沿地形延拓或归算");
  if(op==="levelLine"){
    const heights=rows.map(([x])=>observationZ(model,step.key,x));
    return Continuation.level(rows,heights,v,step.alpha??.0001,diagnostic);
  }
  if(op==="formula"){
    const calc=parseFormula(step.formula,{V:i=>rows[i][1],X:i=>rows[i][0],H:i=>interpolate(model.terrain,rows[i][0])});
    return rows.map(([x],i)=>[x,calc(i)]);
  }
  if(op==="adjust"){
    const edits=new Map(step.changes);
    return rows.map(([x,y])=>[x,edits.get(x)??y]);
  }
  if(["table","terrain","tie"].includes(op)){
    const r=step.corrections;
    check(r.length&&r.every(validXY)&&rows.every(([x])=>x>=r[0][0]&&x<=r.at(-1)[0]),"改正表需覆盖全部测点");
    return rows.map(([x,y])=>[x,y+(r.length===1?r[0][1]:interpolate(r,x))]);
  }
  if(op==="polynomial")return removeTrend(rows,v);
  check(rows.length>=2,"至少需要两个观测点");
  const x0=rows[0][0],width=rows.at(-1)[0]-x0;
  if(op==="sample"){
    check(v>0&&v<=width&&width/v<=19999,"请调整步长，使结果在 2 至 20000 点之间");
    return Array.from({length:Math.floor(width/v)+1},(_,i)=>{
      const x=Math.min(x0+i*v,rows.at(-1)[0]);return [x,interpolate(rows,x)];
    });
  }
  if(["up","down","rtp","vdr","vdr2","match"].includes(op)){
    check(!["up","down","rtp","match"].includes(op)||v>0,"高度、波长或阻尼必须大于零");
    if(step.surface==="drape"&&["up","down"].includes(op)){
      check(!step.selection||step.selection==="manual","沿地形延拓仅支持手动阻尼");
      return Continuation.drape(rows,inputZ||rows.map(([x])=>observationZ(model,step.key,x)),op==="up"?v:-v,step.alpha??.0025,diagnostic,step);
    }
    return transformSignal(rows,op,v,model.field,step,diagnostic);
  }
  if(op==="detrend"){
    const n=rows.length, xm=rows.reduce((s,r)=>s+r[0],0)/n,ym=rows.reduce((s,r)=>s+r[1],0)/n;
    const slope=rows.reduce((s,[x,y])=>s+(x-xm)*(y-ym),0)/rows.reduce((s,r)=>s+(r[0]-xm)**2,0);
    return rows.map(([x,y])=>[x,y-ym-slope*(x-xm)]);
  }
  const vertical=["asa","tilt"].includes(op)?transformSignal(rows,"vdr",0,model.field):null;
  if(op==="smooth")check(Number.isInteger(v)&&v>0&&v<=500,"半窗点数须为 1–500 的整数");
  if(op==="spike")check(v>0,"阈值须为正数");
  if(op==="normal")check(Math.abs(v)<=90,"纬度应在 ±90° 内");
  return rows.map(([x,y],i)=>{
    const z=interpolate(model.terrain,x);
    const a=rows[Math.max(0,i-1)],b=rows[Math.min(rows.length-1,i+1)];
    const horizontal=Math.abs((b[1]-a[1])/(b[0]-a[0]));
    switch(op){
      case "spike":{
        const vals=rows.slice(Math.max(0,i-2),i+3).map(r=>r[1]).sort((a,b)=>a-b);
        const med=vals[Math.floor(vals.length/2)];
        return [x,Math.abs(y-med)>v?med:y];
      }
      case "smooth":{
        const part=rows.slice(Math.max(0,i-v),i+v+1);
        return [x,part.reduce((s,r)=>s+r[1],0)/part.length];
      }
      case "shift":return [x,y+v];
      case "drift":return [x,y-v*(x-x0)/width];
      case "normal":{
        const s=Math.sin(v*Math.PI/180)**2;
        return [x,y-978032.53359*(1+.00193185265241*s)/Math.sqrt(1-.00669437999013*s)];
      }
      case "free":return [x,y+v*z];
      case "bouguer":return [x,y-2*Math.PI*6.67430e-6*v*z];
      case "main":return [x,y-v];
      case "thdr":return [x,horizontal];
      case "asa":return [x,Math.hypot(horizontal,vertical[i][1])];
      case "tilt":return [x,Math.atan2(vertical[i][1],horizontal)*180/Math.PI];
      default:throw Error("未知处理算子");
    }
  });
}
function processData(model){
  const processed={};
  for(const k of ["grav","mag"]){
    const source=model.obs[k];
    if(!source)continue;
    const diagnostics=[];
    const curves=[],byId=new Map();
    const aligned=!source.elevations||source.rows.every(([x])=>
      Math.abs(observationZ(model,k,x)-interpolate(model.terrain,x)-(model.height||0))<1e-6);
    const original={rows:source.rows,unit:units[k],shift:0,continued:false,draped:false,
      heights:source.rows.map(([x])=>observationZ(model,k,x)),knownSurface:!model.terrainPlaceholder||!!source.elevations?.length};
    let current=original;
    for(const [index,step] of (model.pipeline||[]).entries()){
      if(step.key!==k||!step.enabled)continue;
      const parent=step.inputId==="raw"?original:step.inputId==null?current:byId.get(step.inputId);
      check(parent,"输入曲线不可用，请先更改引用它的延拓步骤，或恢复上游步骤及顺序");
      let {rows,unit,level,continued,draped,shift}=parent;
      if(step.op==="levelLine"){
        check(parent.knownSurface,"归算至水平面需要已知观测高程");
        check(!continued&&unit===units[k],"请在延拓及导数处理之前做一次曲面归算");
        level=step.value;continued=true;
      }
      if(["up","down"].includes(step.op)){
        check(unit===units[k],"请先旁路改变单位的处理步骤");
        check(!step.surface||["fft","drape"].includes(step.surface),"延拓方式无效");
        if(step.surface==="drape")check(parent.knownSurface,"输入曲线缺少有效高程，无法沿地形延拓");
        else check(!draped||parent.heights.every(z=>Math.abs(z-parent.heights[0])<1e-6),"起伏延拓结果请继续使用沿地形方式");
        draped=step.surface==="drape";
        continued=true;
        const delta=step.value*(step.op==="up"?1:-1);
        if(level!==undefined)level+=delta;
        else shift+=delta;
      }
      const info={op:step.op};
      rows=applyStep(rows,step,model,info,parent.heights);
      diagnostics.push(info);
      if(["vdr","thdr","asa"].includes(step.op))unit+="/m";
      if(step.op==="vdr2")unit+="/m²";
      if(step.op==="formula"&&step.sameUnit!==true)unit="自定义";
      if(step.op==="tilt")unit="°";
      check(rows.every(validXY),"处理结果超限，请检查参数");
      const heights=rows.map(([x])=>level??(observationZ(model,k,x)+shift));
      const knownSurface=original.knownSurface&&(!continued||draped||level!==undefined||heights.every(z=>Math.abs(z-heights[0])<1e-6));
      current={index,step,parent,rows,unit,heights,level,shift,continued,draped,knownSurface,info};
      curves.push(current);
      if(step.curveId!=null){
        check(typeof step.curveId==="string"&&step.curveId!=="raw"&&!byId.has(step.curveId),"处理曲线编号重复或无效");
        byId.set(step.curveId,current);
      }
    }
    processed[k]={...current,original,curves,previous:current.parent?.rows??null,diagnostics,aligned,
      compatible:current.unit===units[k]&&!current.continued&&aligned};
  }
  return processed;
}

function checkOverlap(model){
  const hits=[];
  const rings=model.bodies.map(b=>[b.points.concat([b.points[0]])]);
  for(let i=0;i<rings.length;i++){
    for(let j=i+1;j<rings.length;j++){
      if(!model.bodies[i].active||!model.bodies[j].active)continue;
      if(libs.clipping.intersection(rings[i],rings[j]).some(poly=>Math.abs(ringArea(poly[0]))>1e-6))
        hits.push([i,j]);
    }
  }
  if(model.topology==="reject"&&hits.length)throw Error("单元 "+hits[0].map(n=>n+1).join(" 与 ")+" 重叠");
  return hits;
}
function ringArea(points){
  return points.reduce((a,[x,y],i)=>{
    const b=points[(i+1)%points.length];return a+x*b[1]-y*b[0];
  },0)/2;
}
function cutBody(model,host,tool,operation){
  const a=model.bodies[host],b=model.bodies[tool];
  check(host!==tool&&a&&b,"请选择两个不同的单元");
  check(!a.lockGeom&&(!b.lockGeom||operation==="difference"),"请先解除将被修改的单元的几何锁定");
  const result=libs.clipping[operation]([a.points],[b.points]);
  const parts=[];
  for(const polygon of result){
    if(polygon.length===1){parts.push(polygon[0].slice(0,-1));continue;}
    // 内孔沿穿过孔的竖线拆分，避免把围岩与侵入体重复叠加。
    const xs=[-1e9,...polygon.slice(1).map(h=>{
      const x=h.map(r=>r[0]);return (Math.min(...x)+Math.max(...x))/2;
    }).sort((a,b)=>a-b),1e9];
    for(let i=1;i<xs.length;i++){
      const l=xs[i-1],r=xs[i];
      if(l===r)continue;
      for(const piece of libs.clipping.intersection(polygon,[[[l,-1e9],[r,-1e9],[r,1e9],[l,1e9]]])){
        check(piece.length===1,"请先拆分复杂内孔");parts.push(piece[0].slice(0,-1));
      }
    }
  }
  check(parts.length,"运算产生空单元，请换用其他操作");
  if(operation!=="difference")model.bodies.splice(tool,1);
  model.bodies.splice(model.bodies.indexOf(a),1,...parts.map((points,i)=>({...a,points,name:a.name+(i?" "+(i+1):"")})));
}

function formatProcessed(key,{rows,unit,heights,knownSurface},steps,ext,line,vertical="none"){
  const triple=vertical!=="none";
  if(triple)check(knownSurface&&heights?.length===rows.length,"起伏数据直接做水平 FFT 无法确定目标高程，请选两列，或使用沿地形延拓");
  const output=triple?rows.map(([x,y],i)=>[x,vertical==="down"?-heights[i]:heights[i],y]):rows;
  if(ext==="json")return JSON.stringify({line,key,unit,distanceUnit:"m",vertical,steps,rows:output},null,2);
  const sep=ext==="csv"?",":ext==="dat"?" ":"\t";
  const middle=triple?(vertical==="down"?"d_m":"高程_m")+sep:"";
  const header=ext==="dat"?"":"\uFEFF距离_m"+sep+middle+(key==="grav"?"重力":"磁力")+"处理值_"+unit+"\r\n";
  return header+output.map(row=>row.join(sep)).join("\r\n");
}

if(typeof module!=="undefined")module.exports={processData,operations,formatProcessed};
