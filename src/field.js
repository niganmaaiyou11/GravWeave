"use strict";
// All output corrections are additive. UTC milliseconds, SI distances, mGal, nT.
const FieldReduction=(()=>{
  const rad=Math.PI/180,G=6.67430e-6,R=6371000;
  function requireThat(ok,text){if(!ok)throw Error(text);}
  function tide(time,lat,lon,height){
    const d=time/86400000-10956,eps=(23.4393-3.563e-7*d)*rad;
    const theta=(280.46061837+360.98564736629*(d-1.5)+lon)*rad;
    const {sin,cos,sqrt}=Math;
    const phi=lat*rad,ux=cos(phi)*cos(theta),uy=cos(phi)*sin(theta),uz=sin(phi);
    function body(node,inc,arg,a,e,m,gm){
      node*=rad;inc*=rad;m=(m%360)*rad;
      let E=m;
      for(let i=0;i<5;i++)E-=(E-e*sin(E)-m)/(1-e*cos(E));
      const v=Math.atan2(sqrt(1-e*e)*sin(E),cos(E)-e)+arg*rad;
      const x=cos(node)*cos(v)-sin(node)*sin(v)*cos(inc);
      const y=sin(node)*cos(v)+cos(node)*sin(v)*cos(inc),z=sin(v)*sin(inc);
      const q=ux*x+uy*(y*cos(eps)-z*sin(eps))+uz*(y*sin(eps)+z*cos(eps));
      const dist=a*(1-e*cos(E)),r=R+height;
      return 1.16e5*gm*((dist*q-r)/(dist*dist+r*r-2*r*dist*q)**1.5-q/dist**2);
    }
    // Positive correction cancels the upward component of differential attraction.
    return body(0,0,282.9404+4.70935e-5*d,149597870700,.016709-1.151e-9*d,356.047+.9856002585*d,1.3271244e20)
      +body(125.1228-.0529538083*d,5.1454,318.0634+.1643573223*d,60.2666*6378137,.0549,115.3654+13.0649929509*d,4.9028e12);
  }
  function cap(h,rho,radius){
    requireThat(h>=0&&h<=15000&&rho>0&&radius>0&&radius<=Math.PI*R,"球面帽要求地表高程 0–15000 m、正密度和有效弧长半径");
    // Angular integral of a spherical shell; composite Simpson in radius.
    const r0=R+h,u=4*Math.sin(radius/(2*R))**2;
    let sum=0;
    for(let i=0;i<=128;i++){
      const t=h*i/128,r=r0-t,s=Math.sqrt(t*t+r0*r*u);
      sum+=(i===0||i===128?1:i%2?4:2)*r*(s-t*(r0+r)/s+2*r);
    }
    return Math.PI*G*rho*(sum/(r0*r0))*h/384;
  }
  function prism(x1,x2,y1,y2,h){
    function f(x,y,z){
      const r=Math.hypot(x,y,z);
      return (x?x*Math.asinh(y/Math.hypot(x,z)):0)+(y?y*Math.asinh(x/Math.hypot(y,z)):0)
        -(z?z*Math.atan2(x*y,z*r):0);
    }
    const edge=z=>f(x2,y2,z)-f(x1,y2,z)-f(x2,y1,z)+f(x1,y1,z);
    return edge(0)-edge(Math.abs(h));
  }
  function terrain(pt,dem,rho,radius){
    const {nx,ny,dx,dy,x0,y0,values}=dem;
    const i=(pt.n-x0)/dx,j=(pt.e-y0)/dy;
    requireThat(Math.min((i+.5)*dx,(nx-.5-i)*dx,(j+.5)*dy,(ny-.5-j)*dy)>=radius,"DEM 未覆盖地形改正半径，里程 "+pt.x);
    let sum=0;
    for(let b=Math.ceil(j-radius/dy);b<=j+radius/dy;b++)for(let a=Math.ceil(i-radius/dx);a<=i+radius/dx;a++){
      const x=(a-i)*dx,y=(b-j)*dy;
      if(x*x+y*y>radius*radius)continue;
      sum+=prism(x-dx/2,x+dx/2,y-dy/2,y+dy/2,values[b*nx+a]-pt.h);
    }
    return G*rho*sum;
  }
  function igrf(text,magnetic){
    const rows=text.trim().split(/\r?\n/).slice(4).map(s=>s.trim().split(/\s+/));
    requireThat(rows.length===195&&rows.every(r=>r.length===30),"IGRF-14 系数表不完整");
    const Model=magnetic.model(new Date("2025-01-01")).constructor;
    return (t,lat,lon,height)=>{
      const y=new Date(t).getUTCFullYear();
      const date=y+(t-Date.UTC(y,0,1))/(Date.UTC(y+1,0,1)-Date.UTC(y,0,1));
      requireThat(date>=1900&&date<=2030&&Math.abs(lat)<=90&&Math.abs(lon)<=180,"IGRF-14 需要有效经纬度与 1900–2030.0 年内时间");
      const epoch=Math.min(25,Math.floor((date-1900)/5)),dt=date-1900-epoch*5;
      const g=Array(105).fill(0),h=g.slice();
      for(const row of rows){
        const n=+row[1],m=+row[2],a=+row[3+epoch],b=+row[4+epoch];
        (row[0]==="g"?g:h)[n*(n+1)/2+m]=a+dt*(epoch===25?b:(b-a)/5);
      }
      return new Model({n_max:13,main_field_coeff_g:g,main_field_coeff_h:h}).point([lat,lon,height/1000]).f;
    };
  }
  function parse(text,mainField){
    const rows=text.replace(/^\uFEFF/,"").trim().split(/\r?\n/).filter(l=>l.trim()&&!l.trim().startsWith("#"));
    const names=rows.shift()?.toLowerCase().split(",").map(s=>s.trim())||[];
    const number=(v,k,i)=>{requireThat(v?.trim()&&Number.isFinite(+v),"第 "+(i+2)+" 行缺少或无效的 "+k);return +v;};
    return rows.map((s,i)=>{
      const fields=s.split(",").map(t=>t.trim()),get=k=>fields[names.indexOf(k)],num=k=>number(get(k),k,i);
      const type=get("type"),utc=get("utc"),t=Date.parse(utc);
      requireThat(["G","M","BG","BM"].includes(type)&&/T.*(Z|[+-]\d\d:\d\d)$/.test(utc)&&Number.isFinite(t),"请检查第 "+(i+2)+" 行类型和带时区的时间");
      const r={type,utc,t,value:num("value")};
      if(type.startsWith("B"))r.base=num("base");
      else Object.assign(r,{x:num("x"),e:num("e"),n:num("n"),h:num("h")});
      if(type.endsWith("G")){
        if(get("tide"))r.tide=num("tide");
        if(!type.startsWith("B")||r.tide==null){
          Object.assign(r,{lat:num("lat"),lon:num("lon"),h:num("h")});
          requireThat(Math.abs(r.lat)<=90&&Math.abs(r.lon)<=180,"经纬度超限");
        }
        r.source=r.tide==null?"approx":"input";
        r.tide??=tide(t,r.lat,r.lon,r.h);
      }else if(type==="M"){
        r.source=get("main")?"input":"IGRF14";
        if(r.source==="input")r.main=num("main");
        else{
          requireThat(mainField,"需要主场或 IGRF-14 系数");
          r.lat=num("lat");r.lon=num("lon");
          r.main=mainField(t,r.lat,r.lon,get("ellipsoid")?num("ellipsoid"):r.h);
        }
      }
      return r;
    });
  }
  function loopFit(records){
    const base=records.filter(r=>r.type==="BG").sort((a,b)=>a.t-b.t);
    requireThat(base.length>=3&&base[0].base===base.at(-1).base,"闭环平差至少需三次重力基站读数，首末须回到相同基准值");
    const start=base[0].t,elapsed=r=>(r.t-start)/3600000;
    const bias=r=>r.value+r.tide-r.base;
    const center=f=>base.reduce((s,r)=>s+f(r),0)/base.length;
    const x=center(elapsed),y=center(bias);
    const variance=center(r=>(elapsed(r)-x)**2);
    requireThat(variance>0,"重力基站时刻无跨度");
    const slope=center(r=>(elapsed(r)-x)*(bias(r)-y))/variance;
    const predicted=r=>y+slope*(elapsed(r)-x);
    return {slope,intercept:y-slope*x,start,closure:bias(base.at(-1))-bias(base[0]),
      residuals:base.map(r=>({utc:r.utc,residual:bias(r)-predicted(r)})),
      rms:Math.sqrt(center(r=>(bias(r)-predicted(r))**2))};
  }
  function reduce(records,{rho=2670,arc=166700,radius=0,gap=240,dem,drift="segments"}={}){
    requireThat(gap>0&&radius>=0&&rho>0,"底站间隔、半径或密度无效");
    if(radius>0)requireThat(dem,"请先导入三维地形 DEM 或将地形半径设为 0");
    const result={};
    for(const kind of ["G","M"]){
      const stations=records.filter(r=>r.type===kind).sort((a,b)=>a.x-b.x);
      if(!stations.length)continue;
      const base=records.filter(r=>r.type==="B"+kind).sort((a,b)=>a.t-b.t);
      requireThat(base.length>=2&&base.every((r,i)=>!i||r.t>base[i-1].t),kind+" 需至少两个不同时刻的基站记录，时间不可重复");
      requireThat(stations.length>=2&&stations.length<=20000&&stations.every((r,i)=>!i||r.x>stations[i-1].x),"每个场需 2–20000 个不同里程的测点");
      const fit=kind==="G"&&drift==="loop"?loopFit(records):null;
      const bias=b=>b.value+(b.tide||0)-b.base;
      if(kind==="G"&&radius>0)requireThat(stations.length*(2*radius/dem.dx+2)*(2*radius/dem.dy+2)<3e7,"地形计算量过大，请缩小半径或分段");
      result[kind]=stations.map(pt=>{
        let l=0,h=base.length-1;
        while(h-l>1){const m=(l+h)>>1;if(pt.t<base[m].t)h=m;else l=m;}
        const a=base[l],b=base[h],u=(pt.t-a.t)/(b.t-a.t);
        requireThat(u>=0&&u<=1&&((b.t-a.t)<=gap*60000||u===0||u===1),"基站未覆盖或插值间隔过长："+pt.utc);
        const delta=fit?-(fit.intercept+fit.slope*(pt.t-fit.start)/3600000):-(bias(a)*(1-u)+bias(b)*u);
        const terms=kind==="G"?{tide:pt.tide,drift:delta}:{diurnal:delta,main:-pt.main};
        if(kind==="G"){
          const s=Math.sin(pt.lat*rad)**2;
          terms.normal=-978032.53359*(1+.00193185265241*s)/Math.sqrt(1-.00669437999013*s);
          terms.free=.3086*pt.h;
          terms.bouguer=-cap(pt.h,rho,arc);
          terms.terrain=radius?terrain(pt,dem,rho,radius):0;
        }
        const value=pt.value+Object.values(terms).reduce((s,v)=>s+v,0);
        requireThat(Number.isFinite(value),"非有限计算结果");
        return {pt,terms,value};
      });
    }
    requireThat(result.G||result.M,"没有流动站记录");
    return result;
  }
  return {parse,reduce,loopFit,tide,prism,cap,terrain,igrf};
})();
const fieldLabels={tide:"固体潮",drift:"基站零漂与基准",normal:"正常重力",free:"自由空气",bouguer:"球面帽布格",terrain:"DEM 棱柱地形",diurnal:"基站日变",main:"磁主场"};
function fieldLine(source,file,records,result,params){
  const points=new Map(),obs={},pipeline=[];
  for(const [type,rows] of Object.entries(result)){
    const key=type==="G"?"grav":"mag";
    obs[key]={name:file.name,rows:rows.map(({pt})=>[pt.x,pt.value])};
    for(const {pt} of rows){
      const prev=points.get(pt.x);
      check(!prev||["h","e","n"].every(k=>Math.abs(prev[k]-pt[k])<.001),"重磁同里程点坐标或高程不一致");
      points.set(pt.x,pt);
    }
    for(const term of Object.keys(rows[0].terms)){
      if(term==="terrain"&&!params.radius)continue;
      pipeline.push({key,op:"table",enabled:true,value:0,name:fieldLabels[term],corrections:rows.map(({pt,terms})=>[pt.x,terms[term]])});
    }
  }
  const pts=[...points.values()].sort((a,b)=>a.x-b.x);
  const a=pts[0],b=pts.at(-1);
  const field=source.field.slice();field[3]=(360+Math.atan2(b.e-a.e,b.n-a.n)*180/Math.PI)%360;
  return {version:1,name:source.name,id:crypto.randomUUID(),lineName:file.name,obs,pipeline,snapshots:[],kind:source.kind,
    field,crs:source.crs,east:a.e,north:a.n,bodies:[],guide:false,terrain:pts.map(r=>[r.x,r.h]),route:pts.map(r=>[r.x,r.e,r.n]),
    fieldLog:{records,params,result,dem:params.radius?source.dem3d?.name:null}};
}
function exportField(log=p.fieldLog){
  check(log,"当前测线没有野外改正记录");
  const keys=Object.keys(fieldLabels);
  const rows=["类型,UTC,里程_m,东_m,北_m,高程_m,原读数,"+keys.map(k=>fieldLabels[k]).join(",")+",初次改正后,单位,潮汐或主场来源"];
  for(const [type,group] of Object.entries(log.result))for(const {pt,terms,value} of group)
    rows.push([type,new Date(pt.t).toISOString(),pt.x,pt.e,pt.n,pt.h,pt.value,...keys.map(k=>terms[k]),value,type==="G"?"mGal":"nT",pt.source].join(","));
  if(log.loop){
    const controls=["UTC,基站残差_mGal,零漂_mGal_h,闭合差_mGal,RMS_mGal",...log.loop.residuals.map(r=>[new Date(r.utc).toISOString(),r.residual,log.loop.slope,log.loop.closure,log.loop.rms].join(","))];
    return exportText("闭环改正",{"stations.csv":"\uFEFF"+rows.join("\r\n"),"base.csv":"\uFEFF"+controls.join("\r\n")},"zip");
  }
  return exportText("野外改正明细","\uFEFF"+rows.join("\r\n"));
}
async function fieldWizard(sample){
  const source=p,file=sample||await send("open",{ext:"csv"});
  if(!file)return;
  check(typeof file.text==="string","请选择野外观测 CSV");
  const response=await fetch("igrf14coeffs.txt");
  const records=FieldReduction.parse(file.text,FieldReduction.igrf(await response.text(),libs.geomag));
  fieldsDialog("野外重磁改正　"+file.name,[
    ["密度 (kg/m³)",2670],["球面帽弧长半径 (m)",166700],["DEM 地形半径 (m)，0 跳过",0],["基站最大间隔 (min)",240],["重力零漂","segments",[["segments","基站分段插值"],["loop","同基准闭环　线性最小二乘"]]]
  ],([rho,arc,radius,gap,drift])=>{
    check(source===p,"测线已变化，请重试");
    const params={rho,arc,radius,gap,drift};
    if(radius>0)requireDemCrs(source?.dem3d);
    const result=FieldReduction.reduce(records,{...params,dem:source?.dem3d});
    const line=fieldLine(source||{name:file.name,field:regionalField,kind:"M"},file,records,result,params);
    if(result.G&&drift==="loop")line.fieldLog.loop=FieldReduction.loopFit(records);
    validate(line);processData(line);
    setTimeout(()=>{
      const summary=Object.entries(result).map(([k,group])=>{
        const isG=k==="G",bases=records.filter(r=>r.type==="B"+k).sort((a,b)=>a.t-b.t);
        const bias=r=>r.value+(r.tide||0)-r.base;
        const unit=isG?" mGal":" nT";
        return "<p>"+(isG?"重力":"磁力")+"　"+group.length+" 点，基站 "+bases.length+" 次，首末偏差变化 "+
          fmt(bias(bases.at(-1))-bias(bases[0]),5)+unit+"，改正后 "+limits(group.map(r=>r.value)).map(v=>fmt(v,5)).join(" 至 ")+unit+"</p>";
      }).join("");
      const fit=line.fieldLog.loop;
      const report=fit?"<p>闭环线性零漂 "+fmt(fit.slope,6)+" mGal/h，基站残差 RMS "+fmt(fit.rms,6)+" mGal</p>":"";
      dialog("野外改正预览",summary+report+"<p>新增独立测线，保留原读数。各项改正可在处理链中单独启停。明细固定为本次计算值。</p>","新增测线",()=>{
        check(source===p,"工区已变化");
        if(!source){load(line);saved="";updateDirty();showProcessingResults();return;}
        change(q=>q.lines.push(line),"已添加野外测线");activateLine(line.id);showProcessingResults();
      });
      $("actions").prepend(mkButton("导出明细",()=>exportField(line.fieldLog).catch(reportFailure)));
    },0);
  },"计算并检查");
  const message=document.createElement("p");
  message.textContent="需有前后基站记录。未填潮汐改正量时用近似日月模型。地形半径为 0 时不含地形改正。当前 DEM："+(p?.dem3d?.name||"未导入");
  $("dialogBody").append(message);
  const key="gm.field.templates.v1";
  const templates=JSON.parse(localStorage.getItem(key)||"[]");
  const select=document.createElement("select"),name=document.createElement("input");
  name.placeholder="仪器或测区模板名称";name.maxLength=48;
  const sync=()=>{
    select.replaceChildren(new Option("选择已存改正模板",""));
    templates.forEach((item,i)=>select.add(new Option(item.name,String(i))));
    localStorage.setItem(key,JSON.stringify(templates));
  };
  select.onchange=()=>{
    const item=templates[select.value];if(!item)return;
    name.value=item.name;item.args.forEach((v,i)=>$("arg"+i).value=v);
  };
  sync();
  $("dialogBody").append(select,name,mkButton("保存参数模板",()=>{
    const title=name.value.trim();check(title,"请填写模板名称");
    const args=[0,1,2,3,4].map(i=>$("arg"+i).value);
    const index=templates.findIndex(t=>t.name===title);
    if(index>=0&&!confirm("更新同名模板？"))return;
    templates.splice(index<0?templates.length:index,index<0?0:1,{name:title,args});sync();
  }),mkButton("删除所选模板",()=>{
    if(select.value&&confirm("删除选择的参数模板？")){templates.splice(+select.value,1);sync();}
  }));
}

if(typeof module!=="undefined")module.exports=FieldReduction;
