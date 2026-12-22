"use strict";
// A4 portrait, 180 × 260 mm drawing area at 5 user units per mm.
function validateLayout(doc){
  const valid=doc?.version===1&&[undefined,"none","km","geo"].includes(doc.graticule)&&Array.isArray(doc.frames)&&doc.frames.length>0&&doc.frames.length<=20&&
    doc.frames.every(f=>["profile","grid","plane","image","text"].includes(f.kind)&&
      [f.x,f.y,f.w,f.h].every(Number.isFinite)&&f.x>=0&&f.y>=0&&f.w>=45&&f.h>=18&&f.x+f.w<=900.001&&f.y+f.h<=1300.001&&
      typeof f.text==="string"&&f.text.length<=180);
  if(!valid)throw Error("模板格式或图框范围无效");
  return doc;
}
function composeMap(){
  const ns="http://www.w3.org/2000/svg";
  const node=(tag,attrs={},text)=>{
    const el=document.createElementNS(ns,tag);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
    if(text!=null)el.textContent=text;
    return el;
  };
  const frame=(kind,x,y,w,h,text="")=>({kind,x,y,w,h,text});
  const defaults=()=>({version:1,frames:[
    frame("text",25,20,850,56,p.name+"　"+p.lineName),
    frame("profile",25,90,850,530),
    frame(p.plane?"plane":p.imaging?"image":grid?"grid":"text",25,630,850,558,"解释说明"),
    frame("text",25,1210,850,55,"编制　　　　　　　校核　　　　　　　日期")
  ]});
  const names={profile:"剖面曲线",plane:"平面网格",grid:"全剖面",image:"当前成像",text:"文字 / 图签"};
  let doc=defaults(),active=1,drag=null;
  const cache=new Map();
  dialog("图件排版　A4 纵向",'<div id="layoutEditor"><svg id="layoutPage" viewBox="0 0 900 1300"></svg><div id="layoutFields"></div></div>',null,null,true);
  $("dialog").style.width="950px";
  const page=$("layoutPage"),fields=$("layoutFields");
  const action=(fn)=>()=>{try{Promise.resolve(fn()).catch(show);}catch(e){show(e);}};
  function show(e){$("dialogError").textContent=e.message;}
  function select(){
    const el=document.createElement("select");el.className="wide";fields.append(el);return el;
  }
  const current=select(),kind=select();
  for(const [id,label] of Object.entries(names))kind.add(new Option(label,id));
  current.onchange=()=>{active=+current.value;render();};
  const inputs={};
  for(const [key,name] of Object.entries({x:"左 / mm",y:"上 / mm",w:"宽 / mm",h:"高 / mm",text:"文字内容"})){
    const label=document.createElement("label"),input=document.createElement("input");
    if(key==="text"){input.maxLength=180;label.className="wide";}
    else{input.type="number";input.step=".2";}
    label.append(name,input);fields.append(label);inputs[key]=input;
    input.onchange=()=>{
      const f=doc.frames[active],before=f[key];
      f[key]=key==="text"?input.value:5*Number(input.value);
      try{validateLayout(doc);render();}catch(e){f[key]=before;sync();show(e);}
    };
  }
  function button(label,fn){fields.append(mkButton(label,action(fn)));}
  button("添加图框",()=>{
    check(doc.frames.length<20,"每页最多 20 个图框");
    active=doc.frames.push(frame(kind.value,55,110,550,380,"备注"))-1;render();
  });
  button("删除图框",()=>{
    check(doc.frames.length>1,"至少保留一个图框");doc.frames.splice(active,1);active=Math.min(active,doc.frames.length-1);render();
  });
  button("置于顶层",()=>{doc.frames.push(...doc.frames.splice(active,1));active=doc.frames.length-1;render();});
  button("恢复默认",()=>{doc=defaults();active=1;render();});
  const graticule=select();
  graticule.add(new Option("平面图　无格网","none"));
  graticule.add(new Option("投影坐标格网　km","km"));
  graticule.add(new Option("经纬度格网　WGS84","geo"));
  graticule.onchange=action(()=>{
    const old=doc.graticule;
    try{doc.graticule=graticule.value;cache.clear();render();}
    catch(e){doc.graticule=old;cache.clear();render();throw e;}
  });
  const file=document.createElement("input");file.type="file";file.accept=".json";file.hidden=true;
  file.onchange=action(async()=>{
    const f=file.files[0];if(!f)return;
    file.value="";check(f.size<65536,"模板文件过大");
    const next=validateLayout(JSON.parse(await f.text()));
    for(const item of next.frames)graphic(item.kind);
    const before=doc,selection=active;
    try{doc=next;active=0;cache.clear();render();}
    catch(e){doc=before;active=selection;cache.clear();render();throw e;}
  });
  fields.append(file);
  button("载入模板",()=>file.click());
  button("保存模板",()=>exportText("图件模板",JSON.stringify(doc,null,2),"json"));
  button("导出 SVG",()=>exportText("综合图件",new XMLSerializer().serializeToString(clean()),"svg"));
  button("导出 PDF",async()=>{
    $("paper").replaceChildren(clean());
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    await exportText("综合图件","","pdf");
  });
  button("多测线 PDF",async()=>{
    const lines=[p,...p.lines];
    check(lines.length>=2,"请先添加其他测线");
    check(!doc.frames.some(f=>f.kind==="grid"),"全剖面依赖单线网格缓存，请改用剖面曲线图框");
    check(!comparing(),"请先结束成像左右对照");
    const pages=[],saved={p,extent,profile,processed,ref,domain,selected,customLimits,displayLayer,single:visible.single,doc};
    try{
      domain=ref=null;visible.single=false;displayLayer=false;
      for(const [i,line] of lines.entries()){
        p=line;extent=[p.terrain[0][0],p.terrain.at(-1)[0]];
        customLimits=p.colorLimits||{};selected=0;processed=processData(p);computeProfile();
        doc=clone(saved.doc);
        for(const item of doc.frames)if(item.kind==="text"){
          if(item.text===saved.p.name+"　"+saved.p.lineName)item.text="{工区}　{测线}";
          item.text=item.text.replaceAll("{工区}",()=>saved.p.name).replaceAll("{测线}",()=>p.lineName).replaceAll("{页码}",String(i+1));
        }
        cache.clear();render();
        const sheet=clean(),prefix="sheet"+i+"_";
        for(const el of sheet.querySelectorAll("*")){
          if(el.id)el.id=prefix+el.id;
          for(const attr of el.attributes)if(attr.value.includes("url(#"))attr.value=attr.value.replaceAll("url(#","url(#"+prefix);
        }
        pages.push(sheet);
      }
    }catch(e){throw Error(p.lineName+"　"+e.message);}
    finally{
      ({p,extent,profile,processed,ref,domain,selected,customLimits,displayLayer,doc}=saved);
      visible.single=saved.single;cache.clear();render();
    }
    $("paper").replaceChildren(...pages);
    try{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      await exportText("多测线图册","","pdf");
    }finally{$("paper").replaceChildren();}
  });
  const hint=document.createElement("small");hint.className="wide";hint.textContent="拖动图框移动，拖右下角调整大小。图框内容随当前测线生成。模板保留图签文字，换工区后请核对。";
  fields.append(hint);
  kind.onchange=action(async()=>{
    const next=kind.value,frame=doc.frames[active];
    try{
      if(next==="grid")await getGrid();
      graphic(next);frame.kind=next;render();
    }catch(e){kind.value=frame.kind;throw e;}
  });
  function drawGrid(svg,{L,T,W,H},g,style){
    const geo=style==="geo",crs=g.crs||p.crs;
    const x0=g.x0,y0=g.y0,dx=(g.nx-1)*g.dx,dy=(g.ny-1)*g.dy;
    const point=([e,n])=>[L+(e-x0)*W/dx,T+H-(n-y0)*H/dy];
    let toGrid=([x,y])=>[x/1000,y/1000],fromGrid=([x,y])=>[1000*x,1000*y];
    if(geo){
      check(crs&&!/本地|4326|4490|longlat/i.test(crs),"请先为网格设置受支持的米制投影坐标系");
      try{
        const prj=libs.proj4(crs,"EPSG:4326");
        toGrid=p=>prj.forward(p);fromGrid=p=>prj.inverse(p);
      }catch{throw Error("无法识别网格投影，请提供已注册 EPSG 或 PROJ 定义");}
    }
    const corners=[[x0,y0],[x0+dx,y0],[x0,y0+dy],[x0+dx,y0+dy]].map(toGrid);
    check(corners.flat().every(Number.isFinite),"格网坐标变换失败");
    const bounds=[0,1].map(k=>limits(corners.map(p=>p[k])));
    for(const k of [0,1]){
      const [a,b]=bounds[1-k];
      for(const tick of ticks(...bounds[k],6)){
        let path="",last=null,first=null;
        for(let j=0;j<=128;j++){
          const v=a+(b-a)*j/128;
          const [x,y]=point(fromGrid(k?[v,tick]:[tick,v]));
          if(!(x>=L-.01&&x<=L+W+.01&&y>=T-.01&&y<=T+H+.01)){last=null;continue;}
          path+=(last?"L":"M")+x+" "+y;last=[x,y];first??=last;
        }
        if(!first)continue;
        svg.append(node("path",{d:path,stroke:"#222","stroke-opacity":.58,"stroke-width":1,"stroke-dasharray":"5 5",fill:"none"}));
        const pos=k?first:last||first;
        svg.append(node("text",{x:Math.min(L+W-72,Math.max(L+5,pos[0]+4)),y:Math.max(T+16,Math.min(T+H-5,pos[1]+13)),fill:"black","font-size":13,"paint-order":"stroke",stroke:"white","stroke-width":3},Number(tick.toPrecision(9))+(geo?"°":" km")));
      }
    }
  }
  function graphic(k){
    if(k==="text")return null;
    if(cache.has(k))return cache.get(k);
    let svg;
    if(k==="plane"){
      const g=p.plane;check(g,"请先网格化平面数据");
      const ctx=new libs.Context(1200,900);ctx.vectorMap=true;
      const box={};paintPlane(ctx,g,1200,900,0,false,fullPlane,box);
      svg=ctx.getSvg();svg.setAttribute("viewBox","0 0 1200 900");
      if(doc.graticule&&doc.graticule!=="none")drawGrid(svg,box,g,doc.graticule);
      const px=box.W/((g.nx-1)*g.dx);
      const target=box.W*.2/px,base=10**Math.floor(Math.log10(target));
      const length=[1,2,5,10].map(v=>v*base).reduce((a,b)=>Math.abs(a-target)<Math.abs(b-target)?a:b);
      const x=box.L+10,y=box.T+box.H-42;
      svg.append(node("rect",{x:x-6,y:y-29,width:Math.max(86,length*px+14),height:40,fill:"white",opacity:.91}),
        node("text",{x,y:y-8,"font-size":16},Number(length.toPrecision(4))+" m"),
        node("path",{d:"M"+x+" "+(y-4)+"v8m0 -4h"+length*px+"m0 -4v8",stroke:"black","stroke-width":3,fill:"none"}),
        node("text",{x:1145,y:98,"font-size":22,"text-anchor":"middle"},"N"),
        node("path",{d:"M1145 105l-12 40 12 -8 12 8Z",fill:"black"}));
    }else if(k==="image"){
      check(p.imaging,"请先完成物性成像");
      const w=comparing()?2100:1260,h=94+390*p.imaging.cfg.channels.length;
      const canvas=document.createElement("canvas"),ctx=surface(canvas,w,h,2);
      ctx.fillStyle="white";ctx.fillRect(0,0,w,h);drawImaging(null,ctx,w,h,true);
      svg=node("svg",{viewBox:"0 0 "+w+" "+h});svg.append(node("image",{width:w,height:h,href:canvas.toDataURL()}));
    }else{
      if(k==="grid")requireGrid();
      svg=new DOMParser().parseFromString(vector(k),"image/svg+xml").documentElement;
    }
    check(svg.localName==="svg","生成图件失败");cache.set(k,svg);return svg;
  }
  function sync(){
    graticule.value=doc.graticule||"none";
    const f=doc.frames[active];current.value=active;kind.value=f.kind;
    for(const [key,input] of Object.entries(inputs))input.value=key==="text"?f.text:+(f[key]/5).toFixed(2);
    inputs.text.parentElement.hidden=f.kind!=="text";
  }
  function clean(){
    validateLayout(doc);
    const out=page.cloneNode(true);out.removeAttribute("id");out.setAttribute("class","composedSheet");out.setAttribute("width","180mm");out.setAttribute("height","260mm");
    out.querySelectorAll("[data-handle]").forEach(el=>el.remove());return out;
  }
  function render(){
    $("dialogError").textContent="";
    page.replaceChildren(node("rect",{width:900,height:1300,fill:"white"}),node("rect",{x:10,y:10,width:880,height:1280,stroke:"black",fill:"none"}));
    current.replaceChildren();
    doc.frames.forEach((f,i)=>{
      current.add(new Option((i+1)+"　"+names[f.kind],i));
      const g=node("g",{transform:"translate("+f.x+" "+f.y+")","data-frame":i});
      const content=node("svg",{width:f.w,height:f.h,overflow:"hidden"});
      content.style.width=f.w+"px";content.style.height=f.h+"px";
      content.append(node("rect",{width:"100%",height:"100%",fill:"white",stroke:"#333"}));
      if(f.kind==="text"){
        const text=node("text",{x:"50%",y:"50%","dominant-baseline":"middle","text-anchor":"middle","font-size":Math.min(32,f.h*.54),"font-family":"Microsoft YaHei UI",fill:"black"},f.text);
        content.append(text);
      }else{
        const nested=graphic(f.kind).cloneNode(true);
        nested.style.width="100%";nested.style.height="100%";nested.setAttribute("width","100%");nested.setAttribute("height","100%");
        for(const el of nested.querySelectorAll("[id]"))el.id="f"+i+"_"+el.id;
        for(const el of nested.querySelectorAll("*"))for(const attr of el.attributes){
          if(attr.value.includes("url(#"))attr.value=attr.value.replaceAll("url(#","url(#f"+i+"_");
        }
        content.append(nested);
      }
      g.append(content);page.append(g);
      const t=content.querySelector(":scope > text");
      if(f.kind==="text"&&t&&t.getComputedTextLength()>f.w-12){t.setAttribute("textLength",Math.max(1,f.w-12));t.setAttribute("lengthAdjust","spacingAndGlyphs");}
      if(i===active)g.append(node("rect",{width:f.w,height:f.h,fill:"none",stroke:"#2563eb","stroke-width":3,"data-handle":1}),
        node("rect",{x:f.w-10,y:f.h-10,width:20,height:20,fill:"#2563eb","data-handle":2,style:"cursor:nwse-resize"}));
    });
    sync();
  }
  const position=e=>new DOMPoint(e.clientX,e.clientY).matrixTransform(page.getScreenCTM().inverse());
  page.onpointerdown=e=>{
    const g=e.target.closest("[data-frame]");if(!g)return;
    active=+g.dataset.frame;drag={start:position(e),f:{...doc.frames[active]},resize:e.target.dataset.handle==="2"};
    page.setPointerCapture(e.pointerId);render();e.preventDefault();
  };
  page.onpointermove=e=>{
    if(!drag)return;
    const {start,f,resize}=drag,pt=position(e),dx=Math.round(pt.x-start.x),dy=Math.round(pt.y-start.y);
    const target=doc.frames[active];
    if(resize){target.w=Math.min(900-f.x,Math.max(45,f.w+dx));target.h=Math.min(1300-f.y,Math.max(18,f.h+dy));}
    else{target.x=Math.max(0,Math.min(900-f.w,f.x+dx));target.y=Math.max(0,Math.min(1300-f.h,f.y+dy));}
    page.querySelectorAll("[data-guide]").forEach(n=>n.remove());
    if(!resize&&!e.altKey){
      for(const [axis,size,edge] of [["x","w",900],["y","h",1300]]){
        const mid=(edge-target[size])/2;
        if(Math.abs(target[axis]-mid)<=6){
          target[axis]=mid;
          page.append(node("path",{d:axis==="x"?"M450 0V1300":"M0 650H900",stroke:"#147fd6","stroke-width":2,"stroke-dasharray":"8 6","data-guide":1,"data-handle":1}));
        }else target[axis]=Math.max(0,Math.min(edge-target[size],Math.round(target[axis]/5)*5));
      }
    }
    const g=page.querySelector('[data-frame="'+active+'"]');
    g.setAttribute("transform","translate("+target.x+" "+target.y+")");
    if(resize){g.firstChild.style.width=target.w+"px";g.firstChild.style.height=target.h+"px";g.firstChild.setAttribute("width",target.w);g.firstChild.setAttribute("height",target.h);}
    sync();
  };
  page.onpointerup=page.onpointercancel=()=>{drag=null;render();};
  render();
}
if(typeof module!=="undefined")module.exports={validateLayout};
