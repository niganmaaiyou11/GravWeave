import React, {useLayoutEffect, useRef} from "react";
import {createRoot} from "react-dom/client";
import {DockviewReact, IDockviewPanelProps, DockviewReadyEvent} from "dockview";
import "dockview/dist/styles/dockview.css";
import * as clipping from "polygon-clipping";
import {Context} from "svgcanvas";
import FFT from "fft.js";
import geomag from "geomagnetism";
import proj4 from "proj4";
import * as tiff from "geotiff";
import DxfParser from "dxf-parser";
import * as THREE from "three";
import {triTable} from "three/examples/jsm/objects/MarchingCubes.js";
import {OrbitControls} from "three/examples/jsm/controls/OrbitControls.js";
import {pinyin} from "pinyin-pro";
import {openShp} from "shapefile";
import {gzipSync,gunzipSync,strToU8,strFromU8} from "fflate";

type Body = {name:string,points:number[][],half?:number[],active:boolean,rho:number,M:number,chi:number};
type ImageResult={cfg:{nx:number,ny:number,nz:number,dx:number,dy:number,dz:number,kind:string,mvi?:boolean,channels:string[],x0:number,y0:number,top:number,air?:number[]},values:Record<string,number[]>,stale?:boolean};
declare function surveyRoute(line:Line):number[][];
declare function routeAt(route:number[][],s:number):number[];
type Line = {id?:string,polyOwner?:string,palette?:string,cbMode?:string,polyModel?:{vertices:number[][],faces:number[][],rho:number,mag:number[]}[],crs?:string,holes?:number[][],east?:number,north?:number,route?:number[][],dem3d?:{crs?:string,nx:number,ny:number,dx:number,dy:number,x0:number,y0:number,values:number[]},terrain:number[][],bodies:Body[],imaging?:ImageResult};
declare function isoVertices(cfg:ImageResult["cfg"],values:number[],level:number,table:Int32Array):Float32Array;

function volumeView(element:HTMLElement, select:(i:number)=>void,pickLayer:(i:number,n:number)=>void,saveHoles:(rows:number[][])=>void,moveVertex:(line:Line,body:number,index:number,delta:number[])=>void,measure:(points:number[][])=>string,stationPick?:(x:number)=>void){
  const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setClearColor(0xf4f7fb);
  const scene=new THREE.Scene();
  const camera=new THREE.PerspectiveCamera(36,1,.01,1000000);
  const controls=new OrbitControls(camera,renderer.domElement);
  controls.screenSpacePanning=true;
  const compass=document.createElement("canvas");
  compass.className="volumeCompass";
  const ortho=new THREE.OrthographicCamera();
  let parallel=false;
  const draw=()=>{
    if(parallel){
      const half=camera.position.distanceTo(controls.target)*Math.tan(camera.fov*Math.PI/360);
      ortho.position.copy(camera.position);ortho.quaternion.copy(camera.quaternion);
      ortho.top=half;ortho.bottom=-half;ortho.left=-half*camera.aspect;ortho.right=-ortho.left;
      ortho.near=camera.near;ortho.far=camera.far;ortho.updateProjectionMatrix();
    }
    renderer.render(scene,parallel?ortho:camera);
    if(compass.hidden)return;
    const ratio=devicePixelRatio;
    const box=compass.getBoundingClientRect();
    compass.width=Math.round(box.width*ratio);compass.height=Math.round(box.height*ratio);
    const c=compass.getContext("2d")!;
    c.scale(compass.width/108,compass.height/108);c.translate(54,54);c.font='600 13px "Segoe UI"';
    c.textAlign="center";c.textBaseline="middle";c.lineWidth=2;
    const inverse=camera.quaternion.clone().invert();
    const axes:[string,number[],string][]=[["E",[1,0,0],"#cf5e39"],["N",[0,0,-1],"#118475"],["Z",[0,1,0],"#467cc7"]];
    for(const [label,dir,color] of axes){
      const v=new THREE.Vector3(...dir).applyQuaternion(inverse);
      c.strokeStyle=c.fillStyle=color;
      c.beginPath();c.moveTo(0,0);c.lineTo(v.x*32,-v.y*32);c.stroke();
      c.fillText(label,v.x*43,-v.y*43);
    }
  };
  controls.addEventListener("change",draw);
  const geometry=new THREE.Group();
  scene.add(geometry,new THREE.HemisphereLight(0xffffff,0x8390a0,2.15));
  const sun=new THREE.DirectionalLight(0xffffff,1.9);
  sun.position.set(-2,4,4);
  scene.add(sun);
  const legend=document.createElement("div");
  legend.className="volumeLegend";
  const home=document.createElement("button");
  home.textContent="复位";
  home.onclick=()=>controls.reset();
  const info=document.createElement("span");
  const mode=document.createElement("select"),level=document.createElement("input");
  mode.id="volumeMode";mode.setAttribute("aria-label","三维显示内容");
  mode.add(new Option("建模体","model"));
  level.id="isoLevel";level.type="range";level.min="1";level.max="99";level.value="25";
  level.setAttribute("aria-label","等值面阈值占绝对峰值的百分比");
  let repaint=()=>{},pending=0,lastImage:ImageResult|undefined,rendered:ImageResult|undefined;
  mode.onchange=()=>repaint();
  level.oninput=()=>{if(!pending)pending=requestAnimationFrame(()=>{pending=0;repaint();});};
  const projection=document.createElement("button");
  projection.textContent="正交";
  projection.onclick=()=>{parallel=!parallel;projection.textContent=parallel?"透视":"正交";draw();};
  const layers=document.createElement("details");
  layers.className="volumeLayers";
  layers.innerHTML='<summary>复合图层</summary>';
  const overlays=new THREE.Group();scene.add(overlays);
  let refreshLayers=()=>{};
  function option(name:string,value?:number){
    const label=document.createElement("label"),input=document.createElement("input");
    input.type=value===undefined?"checkbox":"range";
    if(value!==undefined){input.min="1";input.max="100";input.value=String(value);}
    label.append(input,name);layers.append(label);input.oninput=()=>refreshLayers();return input;
  }
  const dem=option("地形"),outline=option("测线及模型"),alpha=option("等值面不透明度",100);
  const sections=["东","北","高程"].map(name=>[option(name),option("位置",50)]);
  const split=option("单独设负阈值"),negative=option("负阈值 %",25);
  negative.disabled=true;negative.max="99";negative.id="negativeLevel";
  split.id="splitLevel";
  split.oninput=()=>{negative.disabled=!split.checked;negative.value=level.value;repaint();};
  negative.oninput=level.oninput;
  const readout=document.createElement("output");readout.className="voxelReadout";readout.hidden=true;
  const holes=document.createElement("input");holes.type="file";holes.accept=".csv,.txt,.dat";
  const label=document.createElement("label");label.append("直孔　东 北 孔口高程 深度 (m) [密度差 磁性]",holes);layers.append(label);
  const status=document.createElement("small");layers.append(status);
  const clear=document.createElement("button");clear.textContent="清除直孔";clear.onclick=()=>saveHoles([]);layers.append(clear);
  function opacity(){
    for(const o of geometry.children)if(o instanceof THREE.Mesh&&o.userData.voxel){
      o.material.opacity=+alpha.value/100;o.material.transparent=o.material.opacity<1;
      o.material.depthWrite=!o.material.transparent;o.renderOrder=1;
    }
  }
  alpha.oninput=()=>{opacity();draw();};
  holes.onchange=async()=>{
    const file=holes.files?.[0],target=lastImage;
    if(!file||!target)return;
    try{
      if(file.size>1000000)throw Error("钻孔文件超过 1 MB");
      const rows=(await file.text()).trim().split(/\r?\n/).map(r=>r.trim().split(/[,;\s]+/).map(Number));
      if(rows.length>2000||rows.some(r=>![4,6].includes(r.length)||!r.every(Number.isFinite)||r[3]<=0))throw Error("请输入至多 2000 行四列或六列纯数字，孔深须为正");
      if(target!==lastImage)throw Error("测线已变更");saveHoles(rows);
    }catch(e){status.textContent=String(e);}
    holes.value="";
  };
  const resetLayers=()=>{
    overlays.traverse((o:any)=>{o.geometry?.dispose();o.material?.dispose();});overlays.clear();
  };
  const tool=document.createElement("select");
  tool.id="volumeTool";tool.setAttribute("aria-label","三维操作");
  for(const [id,label] of [["orbit","旋转与拾取"],["distance","两点测距"],["area","多边形面积"],["E","沿东拖顶点"],["N","沿北拖顶点"],["Z","垂向拖顶点"]])
    tool.add(new Option(label,id));
  const finish=document.createElement("button"),clearPicks=document.createElement("button");
  finish.id="finishArea";finish.textContent="闭合面积";clearPicks.textContent="清除";
  finish.hidden=clearPicks.hidden=true;
  legend.append(mode,level,info,projection,home,tool,finish,clearPicks,layers,readout);
  if(stationPick){
    // Embedded profile views expose navigation only and must not duplicate editor control IDs.
    legend.replaceChildren(projection,home);
    renderer.domElement.setAttribute("aria-label","测线三维建模体，点击模型定位测点");
  }
  element.replaceChildren(renderer.domElement,compass,legend);
  const station=new THREE.Group();
  station.visible=false;
  const guide=new THREE.Line(new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0,-1,0),new THREE.Vector3(0,1,0)
  ]),new THREE.LineBasicMaterial({color:0x11768b,depthTest:false,depthWrite:false}));
  const dot=new THREE.Points(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]),
    new THREE.PointsMaterial({size:8,sizeAttenuation:false,color:0xef8b19,depthTest:false,depthWrite:false}));
  guide.renderOrder=200;dot.renderOrder=201;
  station.add(guide,dot);scene.add(station);
  const ray=new THREE.Raycaster();
  let mouse=[0,0],previous="",activeLine="",activeData:Line;
  const isEdit=()=>["E","N","Z"].includes(tool.value);
  const vertexDots=new THREE.Group();scene.add(vertexDots);
  const dotStyle=new THREE.PointsMaterial({color:0xffc63a,size:9*devicePixelRatio,sizeAttenuation:false,depthTest:false});
  const instructions=(s:string)=>{readout.hidden=!s;readout.textContent=s;};
  const measuring=()=>tool.value==="distance"||tool.value==="area";
  const centerENU=new THREE.Vector3(),picks:THREE.Vector3[]=[];
  const traceGeometry=new THREE.BufferGeometry();
  const trace=new THREE.Line(traceGeometry,new THREE.LineBasicMaterial({color:0xff7b00,depthTest:false}));
  const marks=new THREE.Points(traceGeometry,new THREE.PointsMaterial({size:8*devicePixelRatio,color:0xf53b23,depthTest:false,sizeAttenuation:false}));
  trace.renderOrder=6;marks.renderOrder=7;scene.add(trace,marks);
  let completed=false;
  const tracePoints=(closed=false)=>{
    const pts=closed?[...picks,picks[0]]:picks;
    traceGeometry.dispose();
    traceGeometry.setAttribute("position",new THREE.Float32BufferAttribute(pts.flatMap(q=>q.toArray()),3));
    traceGeometry.boundingSphere=null;
    marks.visible=trace.visible=pts.length>0;finish.disabled=pts.length<3||closed;
  };
  const resetPicks=()=>{picks.length=0;completed=false;tracePoints();};
  resetPicks();
  const confirmMeasure=()=>{
    try{
      const world=picks.map(pt=>{
        const v=pt.clone().add(centerENU);
        return [v.x,-v.z,v.y];
      });
      const result=measure(world);completed=true;tracePoints(world.length>2);instructions(result);draw();
    }catch(e){instructions(String(e));}
  };
  finish.onclick=confirmMeasure;
  const updateTools=()=>{
    resetPicks();finish.hidden=tool.value!=="area";clearPicks.hidden=!measuring();
    vertexDots.visible=isEdit();
    instructions(isEdit()?"拖动黄色顶点，松开后校验并同步。空白处可旋转视图。":measuring()?"在模型表面点击取点，拖动可旋转视图。":"");
    draw();
  };
  tool.onchange=clearPicks.onclick=updateTools;
  type DragVertex={el:THREE.Mesh,idx:number,origin:THREE.Vector3,axis:THREE.Vector3,screen:THREE.Vector2,
    start:THREE.Vector2,delta:number,line:Line,pointer:number};
  let dragVertex:DragVertex|null=null;
  const canvas=renderer.domElement;
  const screenPoint=(p:THREE.Vector3)=>{
    const v=p.clone().project(parallel?ortho:camera),box=canvas.getBoundingClientRect();
    return new THREE.Vector2(box.left+box.width*(1+v.x)/2,box.top+box.height*(1-v.y)/2);
  };
  canvas.addEventListener("pointerdown",e=>{
    if(!isEdit()||mode.value!=="poly"||activeData.polyOwner||e.button!==0||dragVertex)return;
    const axis=tool.value==="E"?new THREE.Vector3(1,0,0):tool.value==="N"?new THREE.Vector3(0,0,-1):new THREE.Vector3(0,1,0);
    let best=14;
    const start=new THREE.Vector2(e.clientX,e.clientY);
    for(const el of geometry.children){
      if(!(el instanceof THREE.Mesh))continue;
      const pos=el.geometry.getAttribute("position");
      for(let i=0;i<pos.count;i++){
        const origin=new THREE.Vector3().fromBufferAttribute(pos,i);
        const pt=screenPoint(origin),distance=pt.distanceTo(start);
        if(distance>=best)continue;
        const screen=screenPoint(origin.clone().add(axis)).sub(pt);
        if(screen.lengthSq()<1e-10)continue;
        best=distance;
        dragVertex={el,idx:i,origin,axis,screen,start,delta:0,line:activeData,pointer:e.pointerId};
      }
    }
    if(dragVertex){controls.enabled=false;canvas.setPointerCapture(e.pointerId);e.stopImmediatePropagation();}
  },true);
  canvas.addEventListener("pointermove",e=>{
    const d=dragVertex;
    if(!d||d.pointer!==e.pointerId)return;
    d.delta=new THREE.Vector2(e.clientX,e.clientY).sub(d.start).dot(d.screen)/d.screen.lengthSq();
    const v=d.origin.clone().addScaledVector(d.axis,d.delta);
    const pos=d.el.geometry.getAttribute("position");
    pos.setXYZ(d.idx,v.x,v.y,v.z);pos.needsUpdate=true;
    instructions("体 "+(d.el.userData.polyIndex+1)+"　顶点 "+d.idx+"　位移 "+d.delta.toFixed(3)+" m");draw();
  });
  const endDrag=(commit:boolean)=>{
    const d=dragVertex;if(!d)return;
    dragVertex=null;controls.enabled=true;
    const pos=d.el.geometry.getAttribute("position");
    pos.setXYZ(d.idx,d.origin.x,d.origin.y,d.origin.z);pos.needsUpdate=true;
    if(commit&&Math.abs(d.delta)>1e-8){
      try{
        moveVertex(d.line,d.el.userData.polyIndex,d.idx,[d.axis.x*d.delta,-d.axis.z*d.delta,d.axis.y*d.delta]);
        instructions("顶点已同步，可撤销");
      }catch(e){instructions("修改已撤回　"+String(e));}
    }
    draw();
  };
  canvas.addEventListener("pointerup",e=>{
    if(dragVertex?.pointer===e.pointerId){e.stopImmediatePropagation();endDrag(true);}
  },true);
  for(const name of ["lostpointercapture","pointercancel"])canvas.addEventListener(name,()=>endDrag(false));
  renderer.domElement.addEventListener("pointerdown",e=>{mouse=[e.clientX,e.clientY]});
  renderer.domElement.addEventListener("pointerup",e=>{
    if(Math.hypot(e.clientX-mouse[0],e.clientY-mouse[1])>4)return;
    const box=renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((e.clientX-box.left)/box.width*2-1,1-(e.clientY-box.top)/box.height*2),parallel?ortho:camera);
    if(measuring()){
      const hit=ray.intersectObjects([...geometry.children,...overlays.children],false)
        .find(h=>h.object instanceof THREE.Mesh&&(mode.value==="poly"||h.object.userData.voxel));
      if(!hit){instructions("请点击实体表面或体元切片");return;}
      if(completed)resetPicks();
      if(picks.length>=1000){instructions("顶点数量已达上限");return;}
      if(picks.length&&picks.at(-1)!.distanceTo(hit.point)<1e-7)return;
      picks.push(hit.point.clone());tracePoints();
      const q=hit.point.clone().add(centerENU);
      instructions("已选 "+picks.length+" 点　E "+q.x.toFixed(2)+"　N "+(-q.z).toFixed(2)+"　Z "+q.y.toFixed(2)+" m");
      if(tool.value==="distance"&&picks.length===2)confirmMeasure();else draw();
      return;
    }
    if(lastImage&&mode.value!=="model"&&mode.value!=="poly"){
      const hit=ray.intersectObjects([...geometry.children,...overlays.children],false)
        .find(o=>o.object.userData.voxel);
      readout.hidden=true;
      if(!hit)return;
      const {nx,ny,nz,x0,y0,top,dx,dy,dz,air,kind,channels}=lastImage.cfg;
      const n=Math.floor(nx/2-hit.point.z/dx),e=Math.floor(ny/2+hit.point.x/dy),z=Math.floor(nz/2-hit.point.y/dz);
      const col=e*nx+n,idx=z*nx*ny+col;
      if(n<0||n>=nx||e<0||e>=ny||z<0||z>=nz||air&&z<air[col])return;
      const loc=[y0+(e+.5)*dy,x0+(n+.5)*dx,top-(z+.5)*dz].map(v=>v.toFixed(2));
      readout.textContent="第 "+(z+1)+" 层　体元中心 E "+loc[0]+"   N "+loc[1]+"   Z "+loc[2]+" m　"+
        channels.map(k=>lastImage!.values[k][idx].toPrecision(5)+(k==="grav"?" kg/m³":kind==="M"?" A/m":" SI")).join("　");
      readout.hidden=false;
      pickLayer(z,nz);return;
    }
    const hit=ray.intersectObjects(geometry.children,false).find(o=>o.object instanceof THREE.Mesh);
    if(stationPick){
      if(e.button!==0)return;
      if(hit){stationPick(hit.point.x);return;}
      const line=geometry.children[0];
      if(line instanceof THREE.Line){
        ray.params.Line.threshold=camera.position.distanceTo(controls.target)*.009;
        const ground=ray.intersectObject(line,false)[0];
        if(ground)stationPick(ground.point.x);
      }
      return;
    }
    if(hit&&Number.isInteger(hit.object.userData.body))select(hit.object.userData.body);
  });
  let hadPoly=false,lastMode="",lastLine:Line|undefined;
  const render=(data:Line,property:"rho"|"M"|"chi",selection:number)=>{
    const w=element.clientWidth,h=element.clientHeight;
    if(!w||!h)return;
    if(activeData!==data)endDrag(false);
    if(activeData!==data||mode.value!=="model")station.visible=false;
    activeData=data;
    repaint=()=>render(data,property,selection);
    const image=data.imaging&&data.imaging.cfg.ny>1?data.imaging:undefined;
    if(lastImage!==image||hadPoly!==!!data.polyModel){
      readout.hidden=true;
      const old=mode.value;
      mode.length=1;
      if(image)for(const k of image.cfg.channels)mode.add(new Option(k==="grav"?"密度差等值面":image.cfg.mvi?"磁化幅值等值面":"磁性等值面",k));
      if(data.polyModel)mode.add(new Option("封闭多面体","poly"));
      mode.value=data.polyModel&&!hadPoly?"poly":old;hadPoly=!!data.polyModel;if(mode.selectedIndex<0)mode.value="model";
      lastImage=image;
    }
    split.parentElement!.hidden=negative.parentElement!.hidden=!!image?.cfg.mvi&&mode.value==="mag";
    layers.hidden=!image||mode.value==="model"||mode.value==="poly";
    if(layers.hidden){if(!measuring()&&!isEdit())readout.hidden=true;resetLayers();refreshLayers=()=>{};layers.open=false;}
    mode.hidden=!image&&!data.polyModel;level.hidden=layers.hidden;compass.hidden=mode.value==="model";
    tool.hidden=mode.value==="model";
    for(const opt of Array.from(tool.options).slice(3))opt.disabled=mode.value!=="poly"||!!data.polyOwner;
    if(tool.hidden||tool.selectedOptions[0]?.disabled)tool.value="orbit";
    if(lastMode!==mode.value||lastLine!==data){resetPicks();lastMode=mode.value;lastLine=data;}
    finish.hidden=tool.value!=="area";clearPicks.hidden=!measuring();
    vertexDots.visible=isEdit();
    const night=document.body.classList.contains("night");
    renderer.setClearColor(night?0x14171c:0xffffff);
    if(renderer.getPixelRatio()!==devicePixelRatio)renderer.setPixelRatio(devicePixelRatio);
    renderer.setSize(w,h,false);
    camera.aspect=w/h;
    if(data.polyModel&&mode.value==="poly"){
      const stamp="poly:"+JSON.stringify([data.polyModel,property,night]);
      if(previous!==stamp){
        geometry.traverse((o:any)=>{o.geometry?.dispose();o.material?.dispose();});geometry.clear();
        vertexDots.clear();
        const bounds=new THREE.Box3();
        for(const body of data.polyModel)for(const [e,n,z] of body.vertices)bounds.expandByPoint(new THREE.Vector3(e,z,-n));
        const center=bounds.getCenter(new THREE.Vector3()),span=bounds.getSize(new THREE.Vector3()).length();
        centerENU.copy(center);
        for(const body of data.polyModel){
          const shape=new THREE.BufferGeometry();
          const xyz=body.vertices.flatMap(([e,n,z])=>[e-center.x,z-center.y,-n-center.z]);
          shape.setAttribute("position",new THREE.Float32BufferAttribute(xyz,3));shape.setIndex(body.faces.flat());
          shape.computeVertexNormals();
          const color=property==="rho"?(body.rho<0?0x307abc:0xd36442):0x127c79;
          const mesh=new THREE.Mesh(shape,new THREE.MeshStandardMaterial({color,flatShading:true,side:THREE.DoubleSide}));
          mesh.userData.polyIndex=vertexDots.children.length;
          geometry.add(mesh);
          const dots=new THREE.Points(shape,dotStyle);dots.renderOrder=5;vertexDots.add(dots);
          geometry.add(new THREE.LineSegments(new THREE.EdgesGeometry(shape),new THREE.LineBasicMaterial({color:night?0xffffff:0x223344})));
        }
        camera.near=span/5000;camera.far=span*50;
        camera.position.set(.72,.65,1.4).multiplyScalar(span/Math.min(1,camera.aspect));
        controls.target.set(0,0,0);controls.update();controls.saveState();activeLine=previous=stamp;
        info.textContent="封闭多面体　"+data.polyModel.length+" 个体　东 / 北 / 高程（m）";
      }
      camera.updateProjectionMatrix();draw();return;
    }
    if(image&&mode.value!=="model"){
      const c=image.cfg;
      centerENU.set(c.y0+c.ny*c.dy/2,c.top-c.nz*c.dz/2,-c.x0-c.nx*c.dx/2);
      const paletteId=data.palette||"diverging-rdbu",cbMode=data.cbMode||"none";
      const cfg=image.cfg,key=mode.value,stamp="iso:"+key+":"+level.value+":"+(split.checked?negative.value:"sync")+":"+night+":"+!!image.stale;
      if(rendered!==image||previous!==stamp){
        const {nx,ny,nz,dx,dy,dz}=cfg;
        const values=image.values[key],peak=values.reduce((a,b)=>Math.max(a,Math.abs(b)),0);
        const threshold=peak*Number(level.value)/100;
        const lower=split.checked?peak*Number(negative.value)/100:threshold;
        const size=[ny*dy,nz*dz,nx*dx],span=Math.max(...size);
        const id="volume:"+size.join(",");
        geometry.traverse((o:any)=>{o.geometry?.dispose();o.material?.dispose();});geometry.clear();
        const box=new THREE.BoxGeometry(...size);
        geometry.add(new THREE.LineSegments(new THREE.EdgesGeometry(box),new THREE.LineBasicMaterial({color:night?0x8f9cac:0x8193a7})));
        box.dispose();
        let count=0;
        try{
          for(const sign of (cfg.mvi&&key==="mag")?[1]:[1,-1]){
            const points=isoVertices(cfg,values,sign>0?threshold:-lower,triTable);
            if(!points.length)continue;
            const geo=new THREE.BufferGeometry();
            geo.setAttribute("position",new THREE.BufferAttribute(points,3));geo.computeVertexNormals();
            const material=new THREE.MeshStandardMaterial({color:sign>0?0xd45431:0x287fba,side:THREE.DoubleSide,roughness:.72});
            const iso=new THREE.Mesh(geo,material);iso.userData.voxel=true;iso.userData.isoSign=sign;geometry.add(iso);count+=points.length/9;
          }
          const isRdbu=paletteId==="diverging-rdbu"||paletteId==="night";
          info.textContent=(image.stale?"历史结果　":"")+((cfg.mvi&&key==="mag")?"磁化幅值　":isRdbu?"红正 蓝负　":"正/负等值面　")+((cfg.mvi&&key==="mag")?threshold.toPrecision(4):split.checked?"+"+threshold.toPrecision(4)+" / −"+lower.toPrecision(4):"±"+threshold.toPrecision(4))+(key==="grav"?" kg/m³":cfg.kind==="M"?" A/m":" SI")+
            "　"+level.value+"%"+(split.checked&&!(cfg.mvi&&key==="mag")?" / "+negative.value+"%":"")+"　"+(count?count+" 三角面":"无交面，请调阈值");
        }catch(error){info.textContent=String(error);}
        if(activeLine!==id){
          camera.near=span/5000;camera.far=span*2000;camera.position.set(span*1.2,span*1.12,span*1.8);
          controls.target.set(0,0,0);controls.update();controls.saveState();activeLine=id;
        }
        previous=stamp;rendered=image;
      }
      refreshLayers=()=>{
        resetLayers();
        const {nx,ny,nz,dx,dy,dz,x0,y0,top,air}=cfg;
        const at=(e:number,n:number,h:number)=>new THREE.Vector3(e-y0-ny*dy/2,h-top+nz*dz/2,x0+nx*dx/2-n);
        const values=image.values[key];
        const peak=values.reduce((a,b)=>Math.max(a,Math.abs(b)),0)||1;
        const notes:string[]=[];
        opacity();
        if(dem.checked){
          const d=data.dem3d;
          if(!d||image.stale)notes.push("缺少与当前结果匹配的 DEM");
          else if(d.crs&&data.crs&&d.crs!==data.crs)notes.push("DEM 坐标系不匹配");
          else if(x0<d.x0-1e-6||y0<d.y0-1e-6||x0+nx*dx>d.x0+(d.nx-1)*d.dx+1e-6||y0+ny*dy>d.y0+(d.ny-1)*d.dy+1e-6)notes.push("DEM 覆盖不足");
          else{
            const points:number[]=[],indices:number[]=[];
            for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
              const n=x0+i*dx,e=y0+j*dy;
              const u=(n-d.x0)/d.dx,v=(e-d.y0)/d.dy;
              const a=Math.max(0,Math.min(d.nx-2,Math.floor(u))),b=Math.max(0,Math.min(d.ny-2,Math.floor(v)));
              const row=(k:number)=>d.values[k*d.nx+a]*(1-u+a)+d.values[k*d.nx+a+1]*(u-a);
              const h=row(b)*(1-v+b)+row(b+1)*(v-b);
              points.push(...at(e,n,h).toArray());
              if(i&&j){const t=points.length/3-1;indices.push(t,t-1,t-nx-2,t,t-nx-2,t-nx-1);}
            }
            {
              const g=new THREE.BufferGeometry();g.setAttribute("position",new THREE.Float32BufferAttribute(points,3));g.setIndex(indices);g.computeVertexNormals();
              const shell=new THREE.Mesh(g,new THREE.MeshStandardMaterial({color:0x529b82,side:THREE.DoubleSide,transparent:true,opacity:.35,depthWrite:false}));shell.renderOrder=2;overlays.add(shell);
              notes.push("DEM");
            }
          }
        }
        if(outline.checked){
          if(!data.route&&!(Number.isFinite(data.east)&&Number.isFinite(data.north)))notes.push("请先设置测线坐标");
          else{
            const route=surveyRoute(data);
            for(const body of [{points:data.terrain,active:true},...data.bodies])if(body.active){
              const line=body.points.map(([s,h])=>{const [e,n]=routeAt(route,s);return at(e,n,h);});
              if(body.points!==data.terrain)line.push(line[0]);
              overlays.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(line),new THREE.LineBasicMaterial({color:night?0xffe580:0x322461})));
            }
          }
        }
        const stopsFn=(globalThis as any).getPaletteStops;
        const palDict=(globalThis as any).scientificPalettes;
        const isSeq=!!(cfg.mvi&&key==="mag");
        const effPalette=isSeq&&palDict?.[paletteId]?.diverging?"viridis":paletteId;
        const stops:string[]|null=typeof stopsFn==="function"?stopsFn(effPalette,night,cbMode):null;
        const paletteColors=stops?stops.map(h=>new THREE.Color(h)):null;
        const posColor=paletteColors&&paletteColors.length>=2?paletteColors[paletteColors.length-1]:new THREE.Color(0xd45431);
        const negColor=paletteColors&&paletteColors.length>=2?paletteColors[0]:new THREE.Color(0x287fba);
        geometry.traverse((o:any)=>{
          if(o.userData?.voxel&&o.material?.color){
            o.material.color.copy(o.userData.isoSign<0?negColor:posColor);
          }
        });
        const scratchColor=new THREE.Color();
        const sampleColor=(v:number)=>{
          if(paletteColors&&paletteColors.length>=2){
            const t=isSeq?Math.max(0,Math.min(1,v)):Math.max(0,Math.min(1,0.5+0.5*v));
            const u=t*(paletteColors.length-1);
            const i=Math.min(paletteColors.length-2,Math.floor(u));
            return scratchColor.copy(paletteColors[i]).lerp(paletteColors[i+1],u-i);
          }
          return scratchColor.setHex(0xf0f4fa).lerp(new THREE.Color(v>0?0xc93820:0x1554b0),Math.abs(v));
        };
        const dims=[ny,nx,nz],step=[dy,dx,-dz],origin=[y0,x0,top];
        sections.forEach(([visible,slider],axis)=>{
          if(!visible.checked)return;
          const index=Math.round((+slider.value-1)*(dims[axis]-1)/99);
          notes.push(["E","N","Z"][axis]+" "+(origin[axis]+step[axis]*(index+.5)).toFixed(2)+" m");
          const xyz:number[]=[],rgb:number[]=[],a=(axis+1)%3,b=(axis+2)%3;
          const ijk=[0,0,0];ijk[axis]=index;
          for(let i=0;i<dims[a];i++)for(let j=0;j<dims[b];j++){
            ijk[a]=i;ijk[b]=j;
            const [e,n,z]=ijk,col=e*nx+n;
            if(air&&z<air[col])continue;
            const v=values[z*nx*ny+col]/peak;
            const c=sampleColor(v);
            for(const t of [0,1,3,0,3,2]){
              const x=ijk.map((u,k)=>origin[k]+step[k]*(u+(k===axis ? .5 : k===a ? (t&1) : (t>>1))));
              xyz.push(...at(x[0],x[1],x[2]).toArray());rgb.push(c.r,c.g,c.b);
            }
          }
          const g=new THREE.BufferGeometry();g.setAttribute("position",new THREE.Float32BufferAttribute(xyz,3));
          g.setAttribute("color",new THREE.Float32BufferAttribute(rgb,3));
          const section=new THREE.Mesh(g,new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide}));
          section.userData.voxel=true;overlays.add(section);
        });
        const rows=data.holes||[];let count=0;
        for(const [e,n,h,depth] of rows){
          if(e<y0||e>y0+ny*dy||n<x0||n>x0+nx*dx)continue;
          const r=Math.min(dx,dy)*.085;
          const hole=new THREE.Mesh(new THREE.CylinderGeometry(r,r,depth,12),new THREE.MeshStandardMaterial({color:0xe5ae27}));
          hole.position.copy(at(e,n,h-depth/2));overlays.add(hole);count++;
        }
        if(rows.length)notes.push("范围内直孔 "+count+"/"+rows.length);
        status.textContent=notes.join("　");draw();
      };
      camera.updateProjectionMatrix();refreshLayers();return;
    }
    const x0=data.terrain[0][0],x1=data.terrain.at(-1)![0],span=x1-x0;
    const lineId=JSON.stringify([data.id,x0,x1,data.terrain[0][1]]);
    const stamp=JSON.stringify([data.bodies,property,selection,night,data.terrain]);
    if(previous!==stamp){
      geometry.traverse((o:any)=>{o.geometry?.dispose();o.material?.dispose();});
      geometry.clear();
      const terrain=data.terrain.map(([x,z])=>new THREE.Vector3(x,z,0));
      geometry.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(terrain),new THREE.LineBasicMaterial({color:night?0xe3e7ed:0x203342})));
      const half=span*.14;
      let longest=half;
      data.bodies.forEach((b,i)=>{
        if(!b.active)return;
        const [back,front]=b.half||[half,half];
        longest=Math.max(longest,front,back);
        const section=new THREE.Shape(b.points.map(([x,z])=>new THREE.Vector2(x,z)));
        const solid=new THREE.ExtrudeGeometry(section,{depth:front+back,bevelEnabled:false});
        solid.translate(0,0,-back);
        const color=b[property]===0?0xa8b3be:b[property]>0?0xd36f47:0x4186b5;
        const mesh=new THREE.Mesh(solid,new THREE.MeshStandardMaterial({color,roughness:.86,side:THREE.DoubleSide}));
        mesh.userData.body=i;
        const outline=new THREE.LineSegments(new THREE.EdgesGeometry(solid,15),new THREE.LineBasicMaterial({color:i===selection?0x1628dc:0x33455a}));
        geometry.add(mesh,outline);
      });
      const bounds=new THREE.Box3().setFromObject(geometry);
      guide.position.y=(bounds.max.y+bounds.min.y)/2;
      guide.scale.y=Math.max((bounds.max.y-bounds.min.y)*.55,span*.04);
      const grid=new THREE.GridHelper(span*1.15,16,0x92a7be,night?0x37404a:0xd6dfe9);
      grid.position.set((x1+x0)/2,bounds.min.y-span*.045,0);
      geometry.add(grid);
      if(activeLine!==lineId){
        const focus=bounds.getCenter(new THREE.Vector3());
        const distance=Math.max(span*1.25,longest*2.8,bounds.max.y-bounds.min.y);
        camera.position.copy(focus).add(new THREE.Vector3(.42,.46,1).multiplyScalar(distance));
        camera.near=distance/5000;camera.far=distance*50;
        controls.target.copy(focus);controls.update();controls.saveState();
        activeLine=lineId;
      }
      info.textContent="沿走向展示　二维单元示意半长 "+half.toFixed(1)+" m　有限单元按 Y₁ / Y₂ 绘制";
      previous=stamp;
    }
    camera.updateProjectionMatrix();draw();
  };
  return Object.assign(render,{
    station(x:number|null,z:number){
      const show=mode.value==="model"&&x!==null&&Number.isFinite(x)&&Number.isFinite(z);
      if(show===station.visible&&(!show||(station.position.x===x&&dot.position.y===z)))return;
      station.visible=show;
      if(show&&x!==null){station.position.x=x;dot.position.y=z;}
      draw();
    },
    capture(id:string){
      if(activeData?.id!==id)return null;
      return {position:camera.position.toArray(),target:controls.target.toArray(),near:camera.near,far:camera.far,mode:mode.value};
    },
    restore(snapshot:{position:number[],target:number[],near:number,far:number,mode:string}){
      if(mode.value!==snapshot.mode){
        if(!Array.from(mode.options).some(o=>o.value===snapshot.mode))return;
        mode.value=snapshot.mode;repaint();
      }
      camera.position.fromArray(snapshot.position);controls.target.fromArray(snapshot.target);
      camera.near=snapshot.near;camera.far=snapshot.far;camera.updateProjectionMatrix();controls.update();draw();
    },
    resetLine(){activeLine=previous="";},
    dispose(){
    if(pending)cancelAnimationFrame(pending);
    dotStyle.dispose();controls.dispose();
    scene.traverse((node:any)=>{
      node.geometry?.dispose();
      for(const material of [node.material].flat())material?.dispose();
    });
    renderer.dispose();renderer.forceContextLoss();
    element.replaceChildren();
  }});
}

function View({params}:IDockviewPanelProps) {
  const node=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    if(node.current) node.current.append(params.element);
  }, [params.element]);
  return <div className="workspace-pane" ref={node} />;
}
function setup(node:HTMLElement,views:Record<string,HTMLElement>,ready:Function) {
  function init({api}:DockviewReadyEvent) {
    const titles={profile:"联合剖面",map:"平面测网",scatter:"交会图",monitor:"反演监控",imaging:"物性成像",volume:"三维模型"};
    for(const [id,title] of Object.entries(titles)){
      api.addPanel({id,title,component:"view",params:{element:views[id]},renderer:"always"});
    }
    api.getPanel("profile")?.api.setActive();
    ready((id:string)=>api.getPanel(id)?.api.setActive(),()=>api.activePanel?.id??"profile");
  }
  createRoot(node).render(<DockviewReact className="dockview-theme-light" components={{view:View}}
    onReady={init} disableFloatingGroups={true} />);
}
Object.assign(window,{libs:{setup,clipping,Context,FFT,geomag,proj4,tiff,DxfParser,volumeView,openShp,
  initials:(name:string)=>pinyin(name,{pattern:"first",toneType:"none",separator:""}),
  compress:(text:string)=>gzipSync(strToU8(text)),unpack:(bytes:Uint8Array)=>strFromU8(gunzipSync(bytes))}});
