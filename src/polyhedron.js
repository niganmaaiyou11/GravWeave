"use strict";
// Constant-density closed triangular surfaces. Internal axes north, east, down.
const polyDot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const polySub=(a,b)=>a.map((x,i)=>x-b[i]);
const polyCross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const polyNorm=a=>Math.hypot(...a);
const polyUnit=a=>{const n=polyNorm(a);if(n<1e-10)throw Error("面片退化");return a.map(v=>v/n);};
const polyKeys=["gD_mGal","T_nT","GNN_E","GNE_E","GND_E","GEE_E","GED_E","GDD_E"];
function polyMesh(body){
  const {vertices,faces,rho,mag}=body;
  const triple=r=>Array.isArray(r)&&r.length===3&&r.every(Number.isFinite);
  if(!Number.isFinite(rho)||!triple(mag)||!Array.isArray(vertices)||vertices.length<4||!vertices.every(triple)||
     !Array.isArray(faces)||faces.length<4||faces.length>50000)throw Error("检查顶点、三角面、密度差和磁化矢量");
  const points=vertices.map(([e,n,z])=>[n,e,-z]);
  const edges=new Map(),adj=faces.map(()=>[]);
  let volume=0;
  for(const [i,f] of faces.entries()){
    if(!triple(f)||!f.every(j=>Number.isInteger(j)&&j>=0&&j<points.length))throw Error("无效三角面索引");
    const [a,b,c]=f.map(j=>polySub(points[j],points[0]));
    volume+=polyDot(a,polyCross(b,c));
    f.forEach((u,j)=>{
      const v=f[(j+1)%3],id=Math.min(u,v)+":"+Math.max(u,v),other=edges.get(id);
      if(!other)edges.set(id,[u,i]);
      else{
        if(other[0]!==v||other[2])throw Error("面片绕序不一致或存在非流形边");
        adj[i].push(other[1]);adj[other[1]].push(i);other[2]=true;
      }
    });
  }
  const visited=new Set([0]);for(const i of visited)for(const j of adj[i])visited.add(j);
  if(visited.size!==faces.length||adj.some(v=>v.length!==3)||Math.abs(volume)<1e-10)throw Error("每个体必须为单个封闭非零体积网格");
  const triangles=faces.map(f=>{
    const ids=volume>0?f:f.slice().reverse(),[a,b,c]=ids.map(i=>points[i]);
    const normal=polyUnit(polyCross(polySub(b,a),polySub(c,a)));
    const sides=ids.map((j,i)=>{
      const v=polySub(points[ids[(i+1)%3]],points[j]);
      return [polyNorm(v),polyCross(polyUnit(v),normal)];
    });
    return {ids,normal,sides};
  });
  // JSON uses ENU for vertices and magnetization. Convert both to NED.
  return {triangles,points,rho,mag:[mag[1],mag[0],-mag[2]]};
}
function polyValue({triangles,points,rho,mag},station,field){
  const rv=points.map(p=>polySub(p,station)),dist=rv.map(polyNorm),H=new Float64Array(9);
  let solid=0,down=0;
  for(const {ids,normal,sides} of triangles){
    const [i,j,k]=ids,a=rv[i],b=rv[j],c=rv[k];
    const h=polyDot(normal,a);
    const omega=2*Math.atan2(polyDot(a,polyCross(b,c)),dist[i]*dist[j]*dist[k]+
      dist[i]*polyDot(b,c)+dist[j]*polyDot(a,c)+dist[k]*polyDot(a,b));
    solid+=omega;
    let potential=-h*omega;
    const row=normal.map(x=>-x*omega);
    for(let q=0;q<3;q++){
      const [length,out]=sides[q],gap=dist[ids[q]]+dist[ids[(q+1)%3]]-length;
      if(gap<=1e-13*length)throw Error("观测点位于边或顶点附近");
      const log=Math.log1p(2*length/gap);
      potential+=polyDot(rv[ids[q]],out)*log;
      for(let t=0;t<3;t++)row[t]+=out[t]*log;
    }
    down-=normal[2]*potential;
    for(let t=0;t<9;t++)H[t]+=normal[Math.floor(t/3)]*row[t%3];
  }
  if(Math.abs(solid)>1e-5)throw Error("测点位于体内或表面，请核对高程");
  let total=0;
  for(let t=0;t<9;t++)total+=field[Math.floor(t/3)]*H[t]*mag[t%3];
  return [6.67430e-6*rho*down,100*total,...[0,1,2,4,5,8].map(i=>.066743*rho*H[i])];
}
function polyForward(bodies,stations,inc,dec){
  if(!Array.isArray(bodies)||!bodies.length||bodies.length>100)throw Error("需要 1–100 个多面体");
  const meshes=bodies.map(polyMesh),i=inc*Math.PI/180,d=dec*Math.PI/180;
  const field=[Math.cos(i)*Math.cos(d),Math.cos(i)*Math.sin(d),Math.sin(i)];
  return stations.map(({x,y,z},index)=>{
    const result=Array(8).fill(0);
    try{
      for(const mesh of meshes)polyValue(mesh,[x,y,-z],field).forEach((v,k)=>result[k]+=v);
      if(!result.every(Number.isFinite))throw Error("结果超出数值范围");
    }catch(e){throw Error("测点 "+(index+1)+"　"+e.message);}
    return result;
  });
}
// Detect triangle-triangle intersections on non-adjacent face pairs (ignores shared vertices/edges).
function polySegTriIntersect(p0,p1,a,b,c){
  const e1=polySub(b,a),e2=polySub(c,a),dir=polySub(p1,p0);
  const h=polyCross(dir,e2),det=polyDot(e1,h);
  if(Math.abs(det)<1e-12)return false;
  const inv=1/det,s=polySub(p0,a),u=inv*polyDot(s,h);
  if(u<-1e-9||u>1+1e-9)return false;
  const q=polyCross(s,e1),v=inv*polyDot(dir,q);
  if(v<-1e-9||u+v>1+1e-9)return false;
  const t=inv*polyDot(e2,q);
  return t>=-1e-9&&t<=1+1e-9;
}
function polyPtInTri2D(p,a,b,c,scale2){
  const eps=1e-9*Math.max(1e-30,scale2);
  const s=(u,v,w)=>(u[0]-w[0])*(v[1]-w[1])-(v[0]-w[0])*(u[1]-w[1]);
  const d1=s(p,a,b),d2=s(p,b,c),d3=s(p,c,a);
  return !((d1<-eps||d2<-eps||d3<-eps)&&(d1>eps||d2>eps||d3>eps));
}
function polySeg2D(a,b,c,d,scale2){
  const eps=1e-9*Math.max(1e-30,scale2),lenEps=1e-9*Math.max(1e-15,Math.sqrt(scale2));
  const o=(p,q,r)=>(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]);
  const on=(p,q,r)=>r[0]>=Math.min(p[0],q[0])-lenEps&&r[0]<=Math.max(p[0],q[0])+lenEps&&r[1]>=Math.min(p[1],q[1])-lenEps&&r[1]<=Math.max(p[1],q[1])+lenEps;
  const o1=o(a,b,c),o2=o(a,b,d),o3=o(c,d,a),o4=o(c,d,b);
  if((o1>eps&&o2<-eps||o1<-eps&&o2>eps)&&(o3>eps&&o4<-eps||o3<-eps&&o4>eps))return true;
  return (Math.abs(o1)<=eps&&on(a,b,c))||(Math.abs(o2)<=eps&&on(a,b,d))||(Math.abs(o3)<=eps&&on(c,d,a))||(Math.abs(o4)<=eps&&on(c,d,b));
}
function polyCoplanarOverlap(tI,tJ){
  const nI=polyCross(polySub(tI[1],tI[0]),polySub(tI[2],tI[0]));
  const nJ=polyCross(polySub(tJ[1],tJ[0]),polySub(tJ[2],tJ[0]));
  const lI=polyNorm(nI),lJ=polyNorm(nJ);
  if(lI<1e-12||lJ<1e-12)return false;
  const uI=nI.map(v=>v/lI),uJ=nJ.map(v=>v/lJ);
  if(Math.abs(polyDot(uI,uJ))<1-1e-9)return false;
  const scale2=Math.max(lI,lJ);
  if(Math.abs(polyDot(uI,polySub(tJ[0],tI[0])))>1e-9*Math.max(1e-12,Math.sqrt(scale2)))return false;
  const ax=[Math.abs(uI[0]),Math.abs(uI[1]),Math.abs(uI[2])];
  const drop=ax[0]>=ax[1]&&ax[0]>=ax[2]?0:(ax[1]>=ax[2]?1:2);
  const keep=[0,1,2].filter(k=>k!==drop);
  const pI=tI.map(v=>[v[keep[0]],v[keep[1]]]),pJ=tJ.map(v=>[v[keep[0]],v[keep[1]]]);
  if(pI.some(p=>polyPtInTri2D(p,...pJ,scale2))||pJ.some(p=>polyPtInTri2D(p,...pI,scale2)))return true;
  return [[0,1],[1,2],[2,0]].some(([a,b])=>[[0,1],[1,2],[2,0]].some(([c,d])=>polySeg2D(pI[a],pI[b],pJ[c],pJ[d],scale2)));
}
function polySelfIntersect(body){
  const {vertices:vs,faces:fs}=body;
  const hits=[];
  const boxes=fs.map(f=>{
    const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
    for(const idx of f)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],vs[idx][k]);hi[k]=Math.max(hi[k],vs[idx][k]);}
    return [lo,hi];
  });
  for(let i=0;i<fs.length;i++){
    const fi=fs[i],[ai,bi]=boxes[i];
    for(let j=i+1;j<fs.length;j++){
      const fj=fs[j];
      if(fi.some(v=>fj.includes(v)))continue;
      const [aj,bj]=boxes[j];
      if(ai[0]>bj[0]||aj[0]>bi[0]||ai[1]>bj[1]||aj[1]>bi[1]||ai[2]>bj[2]||aj[2]>bi[2])continue;
      const triI=fi.map(k=>vs[k]),triJ=fj.map(k=>vs[k]);
      const hit=[[0,1],[1,2],[2,0]].some(([a,b])=>polySegTriIntersect(triI[a],triI[b],...triJ)||polySegTriIntersect(triJ[a],triJ[b],...triI))||polyCoplanarOverlap(triI,triJ);
      if(hit){hits.push([i,j]);if(hits.length>=16)return hits;}
    }
  }
  return hits;
}
function validatePolyModel(bodies){
  if(!Array.isArray(bodies)||!bodies.length||bodies.length>100)throw Error("需要 1–100 个多面体");
  return bodies.map((body,idx)=>{
    const mesh=polyMesh(body);
    const hits=polySelfIntersect(body);
    if(hits.length)throw Error("第 "+(idx+1)+" 个多面体存在自交面片 ("+hits[0][0]+" 与 "+hits[0][1]+")");
    let vol6=0;const edgeSet=new Set();
    for(const f of body.faces){
      const [a,b,c]=f.map(i=>mesh.points[i]);
      vol6+=polyDot(a,polyCross(b,c));
      for(let k=0;k<3;k++){const u=f[k],v=f[(k+1)%3];edgeSet.add(Math.min(u,v)+":"+Math.max(u,v));}
    }
    const V=body.vertices.length,F=body.faces.length,E=edgeSet.size;
    return {index:idx,vertices:V,edges:E,faces:F,volume_m3:Math.abs(vol6)/6,euler:V-E+F,closed:true,selfIntersections:0};
  });
}
function editPolyVertex(body,idx,[de,dn,dz]){
  if(!Number.isInteger(idx)||idx<0||idx>=body.vertices.length||![de,dn,dz].every(Number.isFinite))throw Error("顶点索引或位移无效");
  const next={...body,vertices:body.vertices.map((v,i)=>i===idx?[v[0]+de,v[1]+dn,v[2]+dz]:v.slice()),faces:body.faces.map(f=>f.slice()),mag:body.mag.slice()};
  validatePolyModel([next]);return next;
}
function editPolyEdge(body,v1,v2,delta){
  const hasEdge=body.faces.some(f=>[[f[0],f[1]],[f[1],f[2]],[f[2],f[0]]].some(([a,b])=>(a===v1&&b===v2)||(a===v2&&b===v1)));
  if(!hasEdge||!delta.every(Number.isFinite))throw Error("边索引无效或位移非法");
  const next={...body,vertices:body.vertices.map((v,i)=>(i===v1||i===v2)?[v[0]+delta[0],v[1]+delta[1],v[2]+delta[2]]:v.slice()),faces:body.faces.map(f=>f.slice()),mag:body.mag.slice()};
  validatePolyModel([next]);return next;
}
function editPolyFace(body,faceIdx,offset){
  if(!Number.isInteger(faceIdx)||faceIdx<0||faceIdx>=body.faces.length||!Number.isFinite(offset))throw Error("面索引或法向偏移无效");
  const f=body.faces[faceIdx],pts=body.vertices;
  // Outward normal in ENU matches mesh orientation check.
  const mesh=polyMesh(body);
  const fIds=mesh.triangles[faceIdx].ids;
  const pA=pts[fIds[0]],pB=pts[fIds[1]],pC=pts[fIds[2]];
  const nEnu=polyUnit(polyCross(polySub(pB,pA),polySub(pC,pA)));
  const idSet=new Set(f);
  const next={...body,vertices:pts.map((v,i)=>idSet.has(i)?[v[0]+nEnu[0]*offset,v[1]+nEnu[1]*offset,v[2]+nEnu[2]*offset]:v.slice()),faces:body.faces.map(fc=>fc.slice()),mag:body.mag.slice()};
  validatePolyModel([next]);return next;
}
// Intersect a closed ENU polyhedron with the vertical profile plane through (e0, n0) along azimuthDeg (clockwise from N).
function slicePolyAtProfile(body,e0,n0,azimuthDeg=0){
  validatePolyModel([body]);
  const rad=azimuthDeg*Math.PI/180,ux=Math.sin(rad),uy=Math.cos(rad);
  // Signed distance to vertical plane (normal = (cos az, -sin az, 0)).
  const nxP=uy,nyP=-ux;
  const dVal=v=>(v[0]-e0)*nxP+(v[1]-n0)*nyP;
  const toProf=v=>[(v[0]-e0)*ux+(v[1]-n0)*uy,v[2]];
  const keyPt=pt=>pt[0].toFixed(4)+","+pt[1].toFixed(4);
  const segs=[];
  const segKeys=new Set();
  for(const f of body.faces){
    const pts=f.map(i=>body.vertices[i]),ds=pts.map(dVal),hits=[];
    for(let k=0;k<3;k++){
      const a=pts[k],b=pts[(k+1)%3],da=ds[k],db=ds[(k+1)%3];
      if(Math.abs(da)<1e-9&&Math.abs(db)<1e-9){hits.push(toProf(a),toProf(b));continue;}
      if(Math.abs(da)<1e-9)hits.push(toProf(a));
      else if((da<0&&db>0)||(da>0&&db<0)){
        const t=da/(da-db);
        hits.push(toProf([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),a[2]+t*(b[2]-a[2])]));
      }
    }
    const uniq=[];
    for(const h of hits)if(!uniq.some(u=>Math.hypot(u[0]-h[0],u[1]-h[1])<1e-6))uniq.push(h);
    if(uniq.length===2){
      const k1=keyPt(uniq[0]),k2=keyPt(uniq[1]);
      const sk=k1<k2?k1+"|"+k2:k2+"|"+k1;
      if(!segKeys.has(sk)){segKeys.add(sk);segs.push(uniq);}
    }
  }
  if(!segs.length)return [];
  const used=new Array(segs.length).fill(false),loops=[];
  for(let i=0;i<segs.length;i++){
    if(used[i])continue;
    used[i]=true;
    const loop=[segs[i][0],segs[i][1]];
    let progressed=true;
    while(progressed){
      progressed=false;
      const tail=loop.at(-1);
      for(let j=0;j<segs.length;j++){
        if(used[j])continue;
        const [p0,p1]=segs[j];
        if(Math.hypot(p0[0]-tail[0],p0[1]-tail[1])<1e-4){used[j]=true;loop.push(p1);progressed=true;break;}
        if(Math.hypot(p1[0]-tail[0],p1[1]-tail[1])<1e-4){used[j]=true;loop.push(p0);progressed=true;break;}
      }
    }
    if(loop.length>=4&&Math.hypot(loop[0][0]-loop.at(-1)[0],loop[0][1]-loop.at(-1)[1])<1e-3){
      loop.pop();
      // Remove duplicate adjacent keys just in case.
      const clean=loop.filter((pt,idx)=>idx===0||keyPt(pt)!==keyPt(loop[idx-1]));
      if(clean.length>=3){
        // Enforce CCW winding in (s, z) to match solver.js positive-density convention.
        let area2=0;
        for(let q=0;q<clean.length;q++){const a=clean[q],b=clean[(q+1)%clean.length];area2+=a[0]*b[1]-b[0]*a[1];}
        if(area2<0)clean.reverse();
        if(Math.abs(area2)>1e-9)loops.push(clean);
      }
    }
  }
  return loops;
}
function checkCrossLinePoly(project){
  const all=[project,...(project.lines||[])],byId=new Map(all.map(l=>[l.id,l]));
  const issues=[],owners=new Map();
  for(const line of all){
    if(!line.polyOwner)continue;
    const owner=byId.get(line.polyOwner);
    if(!owner){issues.push(line.lineName+": 共享来源测线不存在");continue;}
    if(owner===line||owner.polyOwner){issues.push(line.lineName+": 共享链无效或成环");continue;}
    if((owner.crs||"本地直角坐标")!==(line.crs||"本地直角坐标"))issues.push(line.lineName+": 与来源 "+owner.lineName+" 坐标系不一致");
    if(JSON.stringify(owner.polyModel)!==JSON.stringify(line.polyModel))issues.push(line.lineName+": 模型与来源 "+owner.lineName+" 不一致");
    owners.set(line.id,owner.id);
  }
  return {ok:!issues.length,issues,linkedCount:owners.size};
}
if(typeof module!=="undefined")module.exports={tensorStability,polyForward,polyMesh,polySelfIntersect,validatePolyModel,editPolyVertex,editPolyEdge,editPolyFace,slicePolyAtProfile,checkCrossLinePoly,fitTensor,parseTensor,syncPolyModels};
else if(typeof document==="undefined")self.onmessage=({data})=>{
  try{
    if(data.task==="stability")postMessage({stats:tensorStability(...data.args,n=>postMessage({progress:n}))});
    else postMessage({rows:polyForward(...data)});
  }catch(e){postMessage({error:e.message});}
};

async function nativePoly(bodies,stations,inc,dec,gpu=false,selfCheck=false){
  polyForward(bodies,[],inc,dec);
  const data=[inc,dec];
  for(const s of stations)data.push(s.y,s.x,s.z);
  for(const b of bodies){
    data.push(b.vertices.length,b.faces.length,b.rho,...b.mag);
    for(const pt of b.vertices)data.push(...pt);
    for(const face of b.faces)data.push(...face);
  }
  const result=await send("poly",{data,gpu,selfCheck,count:stations.length*4});
  try{
    const flat=new Float64Array(result.grav.buffer);
    return stations.map((_,i)=>Array.from(flat.subarray(i*8,i*8+8)));
  }finally{result.release();}
}
async function polyDialog(){
  const source=p,stations=p.survey3d;
  check(stations?.length,"请先导入平面重磁测点");
  const sample="[]";
  check(source===p,"测线已切换");
  dialog("三维多面体与重力梯度　"+stations.length+" 点",'<p>顶点 vertices（m）和磁化矢量 mag（A/m）均按东、北、向上排列。三角面索引从 0 开始。rho 为密度差 kg/m³。测点须在全部体外。</p><label>计算引擎<select id="polyEngine"><option value="cpu">Rust 多线程</option><option value="gpu">CUDA 双精度</option></select></label><input type="file" id="polyFile" accept=".json"><textarea id="polyText" rows="13" spellcheck="false" style="width:100%"></textarea><p id="polyInfo"></p>',null,null,true);
  const area=$("polyText"),file=$("polyFile"),note=$("polyInfo"),dlg=$("dialog");
  area.value=source.polyModel?JSON.stringify(source.polyModel,null,2):sample;
  note.textContent=source.polyModel?"已加载当前测线模型。":"请导入多面体 JSON 或填写模型。计算结果不含区域背景。";
  const save=mkButton("保存模型 JSON",()=>{
    try{
      const model=JSON.parse(area.value);
      polyForward(model,[],0,0);
      exportText("三维多面体",JSON.stringify(model,null,2),"json").catch(e=>note.textContent=e.message);
    }catch(e){note.textContent="模型未保存　"+e.message;}
  });
  file.onchange=async()=>{
    const f=file.files?.[0];if(!f)return;
    try{check(f.size<=8000000,"模型文件超过 8 MB");area.value=await f.text();note.textContent=f.name;}
    catch(e){note.textContent=e.message;}
  };
  let worker,busy=false;
  const calculate=mkButton("计算并预览",()=>{
    let bodies;
    try{bodies=JSON.parse(area.value);}catch{note.textContent="JSON 无法解析，请检查括号、逗号和数字";return;}
    if(native&&imageProcess){note.textContent="请先完成或停止当前反演";return;}
    busy=true;
    worker=native?null:new Worker("polyhedron.js");
    const finish=()=>{busy=false;worker?.terminate();calculate.disabled=area.disabled=file.disabled=false;};
    calculate.disabled=area.disabled=file.disabled=true;
    note.textContent="计算中，关闭窗口可取消…";
    if(worker)worker.onerror=e=>{finish();note.textContent=e.message;};
    const receive=({data})=>{
      if(!busy)return;
      finish();
      if(data.error){note.textContent=data.error;return;}
      if(source!==p){note.textContent="当前测线已改变，请重新计算";return;}
      const rows=data.rows;
      const stats=polyKeys.map((key,i)=>{
        const [lo,hi]=limits(rows.map(r=>r[i]));
        return "<tr><td>"+key+"</td><td>"+lo.toPrecision(6)+"</td><td>"+hi.toPrecision(6)+"</td></tr>";
      }).join("");
      const trace=limits(rows.map(r=>Math.abs(r[2]+r[5]+r[7])))[1];
      dialog("三维多面体　"+bodies.length+" 个体　"+rows.length+" 测点",
        '<p>向下为正，梯度坐标为北、东、向下。外部场张量迹最大绝对值 '+trace.toExponential(3)+' E。</p><table><tr><th>分量</th><th>最小值</th><th>最大值</th></tr>'+stats+'</table><p>选择成图分量</p><select id="polyComponent">'+polyKeys.map((k,i)=>'<option value="'+i+'">'+k+'</option>').join("")+'</select>',null,null,true);
      const download=mkButton("导出全部 CSV",()=>{
        const table=["E_m,N_m,elevation_m,"+polyKeys.join(",")];
        stations.forEach((s,i)=>table.push([s.y,s.x,s.z,...rows[i]].join(",")));
        exportText("多面体重磁及梯度",table.join("\r\n")).catch(reportFailure);
      });
      const keep=mkButton("存入当前线",()=>{
        check(p===source&&!p.polyOwner,"请在共享来源测线编辑模型，或先解除关联");validatePolyModel(bodies);change(q=>{q.polyModel=bodies;},"多面体参数已保存至测线");dlg.close();
      });
      const edit3d=mkButton("面/边/顶点编辑",()=>polyEditDialog(bodies,source));
      const grid=mkButton("分量网格化",()=>{
        check(p===source,"测线已切换");
        const i=+$("polyComponent").value;
        const layer={name:"多面体　"+polyKeys[i],key:i===0?"grav":i===1?"mag":"other",
          unit:i===0?"mGal":i===1?"nT":"E",rows:stations.map((s,j)=>[s.y,s.x,rows[j][i],s.z])};
        dlg.close();planeWizard(false,layer);
      });
      $("actions").prepend(download,keep,edit3d,grid);
    };
    const args=[bodies,stations,p.field[0],p.field[1]];
    if(worker){worker.onmessage=receive;worker.postMessage(args);}
    else nativePoly(...args,$('polyEngine').value==='gpu').then(rows=>receive({data:{rows}}),e=>receive({data:{error:e.message}}));
  });
  dlg.addEventListener("close",()=>{if(busy&&native)native.postMessage({action:"cancelImaging"});busy=false;worker?.terminate();},{once:true});
  $("actions").prepend(save,calculate);
}

// QR by Givens rotations. Accumulate one weighted observation at a time.
function fitTensor(columns,observed,prior,sg,st,alpha){
  const n=columns.length;
  if(!n||![sg,st,alpha].every(x=>Number.isFinite(x)&&x>0))throw Error("标准差和正则系数须为正");
  const r=Array.from({length:n},()=>new Float64Array(n+1));
  const add=row=>{
    for(let i=0;i<n;i++){
      const h=Math.hypot(r[i][i],row[i]);
      if(!h)continue;
      const c=r[i][i]/h,s=row[i]/h;
      for(let j=i;j<=n;j++){
        const a=r[i][j],b=row[j];
        r[i][j]=c*a+s*b;row[j]=c*b-s*a;
      }
    }
  };
  for(let i=0;i<n;i++){
    const row=new Float64Array(n+1);
    row[i]=Math.sqrt(alpha);row[n]=row[i]*prior[i];add(row);
  }
  const fields=[0,2,3,4,5,6,7];
  observed.forEach((values,j)=>{
    for(const k of fields){
      const sigma=k?st:sg;
      const row=columns.map(col=>col[j][k]/sigma);
      row.push(values[k]/sigma);add(row);
    }
  });
  const rho=prior.slice();
  for(let i=n-1;i>=0;i--){
    let sum=r[i][n];
    for(let j=i+1;j<n;j++)sum-=r[i][j]*rho[j];
    rho[i]=sum/r[i][i];
  }
  if(!rho.every(Number.isFinite))throw Error("解不稳定，请核对输入和权重");
  const residual=observed.map((v,j)=>fields.map(k=>v[k]-columns.reduce((s,col,i)=>s+rho[i]*col[j][k],0)));
  const rms=fields.map((_,k)=>Math.sqrt(residual.reduce((s,row)=>s+row[k]**2,0)/observed.length));
  return {rho,rms,residual};
}
// Repeat the same Gaussian perturbations for each regularization strength.
// A basic parametric bootstrap interval assumes known independent channel noise.
function tensorStability(columns,observed,prior,sg,st,alpha,repeats,seed,progress=()=>{}){
  if(!Number.isInteger(seed)||seed<0||seed>4294967295||!Number.isInteger(repeats)||repeats<40||repeats>1000)
    throw Error("随机种子须为无符号 32 位整数，重复次数为 40–1000");
  if(!observed.length||observed.length*columns.length**2*repeats>20000000)
    throw Error("扰动规模超限，请减少重复次数或测点");
  const fields=[0,2,3,4,5,6,7],out=[];
  for(const [index,factor] of [.1,1,10].entries()){
    let state=seed;
    const random=()=>{
      state=(Math.imul(1664525,state)+1013904223)>>>0;
      return (state+.5)/4294967296;
    };
    const gaussian=()=>Math.sqrt(-2*Math.log(random()))*Math.cos(2*Math.PI*random());
    const strength=alpha*factor;
    const fit=fitTensor(columns,observed,prior,sg,st,strength);
    const sensitivity=prior.map((_,i)=>Math.sqrt(columns[i].reduce((s,row)=>
      s+fields.reduce((a,k)=>a+(row[k]/(k?st:sg))**2,0),0)));
    const predicted=observed.map((row,j)=>{
      const v=row.slice();fields.forEach((k,i)=>v[k]-=fit.residual[j][i]);return v;
    });
    const samples=prior.map(()=>[]);
    for(let i=0;i<repeats;i++){
      const noisy=predicted.map(row=>row.map((v,k)=>k===1?v:v+gaussian()*(k?st:sg)));
      const trial=fitTensor(columns,noisy,prior,sg,st,strength);
      samples.forEach((arr,j)=>arr.push(trial.rho[j]));
      if(i%10===0)progress(Math.floor(100*(index*repeats+i)/(3*repeats)));
    }
    const misfit=Math.sqrt(fit.rms.reduce((s,v,k)=>s+(v/(k?st:sg))**2,0)/7);
    samples.forEach((a,i)=>{
      a.sort((x,y)=>x-y);
      const mean=a.reduce((s,x)=>s+x,0)/repeats;
      const std=Math.sqrt(a.reduce((s,x)=>s+(x-mean)**2,0)/(repeats-1));
      function quantile(p){
        const pos=(repeats-1)*p,j=Math.floor(pos);
        return a[j]+(pos-j)*(a[j+1]-a[j]);
      }
      const rho=fit.rho[i];
      // Center the 95% noise interval on the regularized fit to avoid reversing Tikhonov shrinkage bias.
      out.push([i+1,strength,rho,std,rho+quantile(.025)-mean,rho+quantile(.975)-mean,sensitivity[i],misfit,sg,st,repeats,seed]);
    });
  }
  if(!out.every(row=>row.every(Number.isFinite)))throw Error("扰动结果数值溢出");
  return out;
}
function stabilityPanel(columns,observed,prior,sg,st,alpha,source){
  const area=document.createElement("section");
  area.innerHTML='<h3>噪声与稳定性</h3><p>独立高斯扰动，采用已填重力和梯度标准差。比较 0.1α、α、10α。围绕当前正则解 ρ̂ 居中的 95% 噪声置信区间仅反映指定噪声与固定几何（不含正则化收缩偏差），不能替代 DOI 或地质约束。</p>'+
    '<label>重复次数<input type="number" value="100" min="40" max="1000"></label><label>随机种子<input type="number" value="2026" min="0" max="4294967295"></label>';
  const [reps,seed]=area.querySelectorAll("input");
  const report=document.createElement("div"),dlg=$("dialog");
  let worker=null;
  function stop(){
    worker?.terminate();worker=null;button.textContent="扫描正则参数";reps.disabled=seed.disabled=false;
  }
  const button=mkButton("扫描正则参数",()=>{
    if(worker){stop();report.textContent="已停止";return;}
    if(p!==source)return toast("工区已改变");
    const args=[columns,observed,prior,sg,st,alpha,reps.valueAsNumber,seed.valueAsNumber];
    const task=worker=new Worker("polyhedron.js");
    reps.disabled=seed.disabled=true;button.textContent="停止扫描";report.textContent="开始扰动分析";
    task.onerror=e=>{if(task===worker){stop();report.textContent=e.message;}};
    task.onmessage=({data})=>{
      if(worker!==task)return;
      if(data.progress!=null){report.textContent="扰动分析 "+data.progress+"%";return;}
      stop();
      if(data.error||source!==p){report.textContent=data.error||"工区已改变";return;}
      const header="body,alpha,rho_kg_m3,std_kg_m3,lower95_kg_m3,upper95_kg_m3,weighted_sensitivity,weighted_rmse,sigma_mGal,sigma_E,repeats,seed";
      report.innerHTML="<table><tr><th>体号</th><th>α</th><th>密度差</th><th>标准差</th><th>下限</th><th>上限</th><th>灵敏度</th><th>加权 RMS</th></tr>"+
        data.stats.map(row=>"<tr>"+row.slice(0,8).map((v,i)=>"<td>"+(i?v.toPrecision(4):v)+"</td>").join("")+"</tr>").join("")+"</table>";
      report.append(mkButton("稳定性 CSV",()=>exportText("tensor-stability",[header,...data.stats.map(row=>row.join(","))].join("\r\n")).catch(reportFailure)));
    };
    task.postMessage({task:"stability",args});
  });
  dlg.addEventListener("close",stop,{once:true});
  area.append(button,report);$("dialogBody").append(area);
}
function parseTensor(text){
  const lines=text.trim().split(/\r?\n/);
  if(lines[0].trim().replace(/^\uFEFF/,"")!==["E_m","N_m","elevation_m",...polyKeys].join(","))throw Error("请使用多面体导出的 11 列 CSV 表头与单位");
  const stations=[],observed=[];
  for(const line of lines.slice(1)){
    const parts=line.split(",");
    if(parts.length!==11||!parts.every(v=>v.trim()&&Number.isFinite(Number(v))))throw Error("第 "+(stations.length+2)+" 行缺少数值");
    const [y,x,z,...values]=parts.map(Number);stations.push({x,y,z});observed.push(values);
  }
  if(!stations.length)throw Error("没有观测点");
  return {stations,observed};
}
async function tensorWizard(){
  const source=p,bodies=p.polyModel;
  check(!p.polyOwner,"联合拟合请在模型来源测线上执行");
  check(bodies?.length,"请先在建模菜单将封闭多面体存入当前线");
  const file=await send("open",{ext:"csv"});
  if(!file)return;
  const {stations,observed}=parseTensor(file.text);
  check(p===source&&stations.length*bodies.length**2<=3000000,"工区已更换或单次求解规模超限");
  fieldsDialog("重力与六分量梯度联合反演",[
    ["重力标准差 mGal",.01],["梯度标准差 E",1],["密度差先验系数 α",1e-6],
    ["引擎","cpu",[["cpu","Rust 多线程"],["gpu","CUDA"]]]
  ],args=>queueMicrotask(()=>solve(args).catch(reportFailure)),"开始拟合");
  $("dialogBody").insertAdjacentHTML("beforeend","<p>固定几何，拟合 "+bodies.length+" 个体的密度差。以模型密度差为先验，各梯度等权。磁异常列不参与拟合。</p>");
  async function solve([sg,st,alpha,engine]){
    check(!imageProcess&&p===source&&Math.min(sg,st,alpha)>0,"请核对参数并等待当前求解完成");
    const columns=[];
    dialog("联合反演","<p id='tensorProgress'></p>",null,null);
    const progress=$("tensorProgress"),dlg=$("dialog");
    const cancel=()=>native.postMessage({action:"cancelImaging"});
    dlg.addEventListener("close",cancel,{once:true});
    try{
      for(const b of bodies){
        progress.textContent="生成单位密度响应 "+(columns.length+1)+" / "+bodies.length;
        columns.push(await nativePoly([{...b,rho:1,mag:[0,0,0]}],stations,source.field[0],source.field[1],engine==="gpu"));
        check(dlg.open&&p===source,"计算已中止");
      }
    }finally{dlg.removeEventListener("close",cancel);}
    const fit=fitTensor(columns,observed,bodies.map(b=>b.rho),sg,st,alpha);
    const record=saveInversion(p,{solver:"tensorFit",backend:engine,adopted:false,settings:{sg,st,alpha},
      fields:tensorHistory(fit.rms,"solved",null,alpha)});
    updateDirty();
    const labels=polyKeys.filter((_,i)=>i!==1);
    dialog("密度差拟合　"+stations.length+" 点","<p>各分量 RMSE</p><p>"+labels.map((k,i)=>k+" "+fit.rms[i].toPrecision(4)).join("　")+"</p><table><tr><th>体号</th><th>原密度差</th><th>拟合值 kg/m³</th></tr>"+fit.rho.map((v,i)=>"<tr><td>"+(i+1)+"</td><td>"+bodies[i].rho+"</td><td>"+v.toPrecision(7)+"</td></tr>").join("")+"</table>","应用密度差",()=>{
      check(source===p,"测线已改变");
      change(q=>{q.polyModel.forEach((b,i)=>b.rho=fit.rho[i]);const entry=q.inversionLog.find(r=>r.id===record.id);if(entry)entry.adopted=true;},"已应用重力梯度联合拟合");
    });
    stabilityPanel(columns,observed,bodies.map(b=>b.rho),sg,st,alpha,source);
    $("actions").prepend(mkButton("残差 CSV",()=>exportText("重力梯度联合拟合残差",["E_m,N_m,elevation_m,"+labels.join(","),...stations.map((s,i)=>[s.y,s.x,s.z,...fit.residual[i]].join(","))].join("\r\n")).catch(reportFailure)));
  }
}

function linkPolyModel(){
  const candidates=p.lines.filter(l=>l.polyModel&&!l.polyOwner&&(l.crs||"本地直角坐标")===(p.crs||"本地直角坐标"));
  check(candidates.length||p.polyOwner,"请先在其他同坐标系测线保存多面体");
  const choices=[["","解除共享，保留独立副本"],...candidates.map(l=>[l.id,l.lineName])];
  fieldsDialog("跨测线共享多面体",[["模型来源",p.polyOwner||candidates[0]?.id||"",choices]],([id])=>{
    check(!id||!p.lines.some(l=>l.polyOwner===p.id),"当前线是其他测线的模型来源，请先解除其共享");
    change(q=>{
      if(id){
        const owner=candidates.find(l=>l.id===id);check(owner,"找不到源测线");
        q.polyOwner=id;q.polyModel=owner.polyModel;
      }else delete q.polyOwner;
    },"已更新共享关系");
  });
  $("dialogBody").insertAdjacentHTML("beforeend","<p>在来源测线编辑，关联测线同步显示和计算。建立关联将替换本线多面体，可撤销。坐标按同一米制东、北、高程系统解释。</p>");
}
function syncPolyModels(project){
  const all=[project,...project.lines],byId=new Map(all.map(s=>[s.id,s]));
  function update(line){
    if(!line.polyOwner)return line;
    const owner=byId.get(line.polyOwner);
    if(!owner)return {...line,polyOwner:undefined};
    check(owner!==line&&!owner.polyOwner,"多面体共享关系无效");
    if(!owner.polyModel)return {...line,polyOwner:undefined};
    check((owner.crs||"本地直角坐标")===(line.crs||"本地直角坐标"),"共享测线坐标系不一致，请先解除多面体共享");
    return {...line,polyModel:owner.polyModel};
  }
  const result=update(project);
  result.lines=project.lines.map(update);
  return result;
}
function polyEditDialog(bodies,source){
  check(p===source&&!p.polyOwner,"请在共享来源测线编辑模型，或先解除关联");
  const stats=validatePolyModel(bodies);
  const cross=checkCrossLinePoly(p);
  const bodyOpts=bodies.map((b,i)=>'<option value="'+i+'">体 '+(i+1)+'（'+b.vertices.length+'V/'+b.faces.length+'F · '+stats[i].volume_m3.toFixed(1)+' m³）</option>').join("");
  dialog("共享地质体三维编辑（D01）",
    '<p>闭合性：全部通过 · 自交：0 · 跨线一致性：'+(cross.ok?'一致（'+cross.linkedCount+' 条共享）':'异常 '+textEscape(cross.issues.join('；')))+'</p>'+
    '<p style="font-size:12px">提示：面法向偏移仅移动所选三角面的 3 个顶点（不含共面邻点）。</p>'+
    '<label>目标体<select id="peBody">'+bodyOpts+'</select></label>'+
    '<label>元素类型<select id="peKind"><option value="vertex">顶点 (ΔE,ΔN,ΔZ)</option><option value="edge">边 (v1,v2 + ΔE,ΔN,ΔZ)</option><option value="face">面法向偏移 (m)</option></select></label>'+
    '<label>索引 / 边 (如 0 或 0,1)<input id="peIdx" value="0"></label>'+
    '<label>位移或法向偏移 (m)<input id="peDelta" value="0,0,1"></label>'+
    '<p id="peInfo"></p>',null,null,true);
  const info=$("peInfo");
  const show=()=>{const st=validatePolyModel(bodies)[+$("peBody").value||0];info.textContent="V="+st.vertices+" E="+st.edges+" F="+st.faces+" · 欧拉示性数 χ="+st.euler+" · 体积 "+st.volume_m3.toFixed(2)+" m³ · 闭合非自交";};
  $("peBody").onchange=show;show();
  const apply=mkButton("应用并同步（可撤销）",()=>{
    try{
      const bi=+$("peBody").value,kind=$("peKind").value;
      const idxParts=$("peIdx").value.split(/[,，\s]+/).map(Number);
      const dParts=$("peDelta").value.split(/[,，\s]+/).map(Number);
      const cur=bodies[bi];
      const next=kind==="vertex"?editPolyVertex(cur,idxParts[0],dParts):kind==="edge"?editPolyEdge(cur,idxParts[0],idxParts[1],dParts):editPolyFace(cur,idxParts[0],dParts[0]);
      const updated=bodies.map((b,i)=>i===bi?next:b);
      validatePolyModel(updated);
      change(q=>{q.polyModel=updated;},"三维多面体编辑并同步");
      bodies=updated;show();info.textContent+=" · 已应用";
    }catch(e){info.textContent="编辑被拒绝："+e.message;}
  });
  const sliceBtn=mkButton("切片联动到剖面",()=>{
    try{
      const bi=+$("peBody").value,loops=slicePolyAtProfile(bodies[bi],p.east||0,p.north||0,p.field?.[3]||0);
      check(loops.length,"当前剖面平面未切到所选地质体");
      change(q=>{
        const prefix="3D切片_"+(bi+1);
        // Only replace slices generated for this body. Human-readable names are not identifiers.
        const keep=q.bodies.filter(b=>b.polySliceSource!==bi);
        const used=new Set(keep.map(b=>b.name));
        const generated=loops.map((points,k)=>{
          let name=k?prefix+"_"+(k+1):prefix;
          while(used.has(name))name+="_";
          used.add(name);
          return {name,polySliceSource:bi,points,rho:bodies[bi].rho,M:0,chi:0,active:true,lockGeom:true};
        });
        q.bodies=[...keep,...generated];
      },"已将三维地质体切片联动至剖面");
      info.textContent="已联动生成 "+loops.length+" 个闭合剖面体";
    }catch(e){info.textContent="切片失败："+e.message;}
  });
  $("actions").prepend(apply,sliceBtn);
}
