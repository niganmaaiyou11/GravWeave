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
if(typeof module!=="undefined")module.exports={polyForward,polyMesh,fitTensor,parseTensor,syncPolyModels};
else if(typeof document==="undefined")self.onmessage=({data})=>{
  try{postMessage({rows:polyForward(...data)});}catch(e){postMessage({error:e.message});}
};

async function nativePoly(bodies,stations,inc,dec,gpu=false){
  polyForward(bodies,[],inc,dec);
  const data=[inc,dec];
  for(const s of stations)data.push(s.y,s.x,s.z);
  for(const b of bodies){
    data.push(b.vertices.length,b.faces.length,b.rho,...b.mag);
    for(const pt of b.vertices)data.push(...pt);
    for(const face of b.faces)data.push(...face);
  }
  const result=await send("poly",{data,gpu,count:stations.length*4});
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
        check(p===source&&!p.polyOwner,"请在共享来源测线编辑模型，或先解除关联");change(q=>{q.polyModel=bodies;},"多面体参数已保存至测线");dlg.close();
      });
      const grid=mkButton("分量网格化",()=>{
        check(p===source,"测线已切换");
        const i=+$("polyComponent").value;
        const layer={name:"多面体　"+polyKeys[i],key:i===0?"grav":i===1?"mag":"other",
          unit:i===0?"mGal":i===1?"nT":"E",rows:stations.map((s,j)=>[s.y,s.x,rows[j][i],s.z])};
        dlg.close();planeWizard(false,layer);
      });
      $("actions").prepend(download,keep,grid);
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
    const labels=polyKeys.filter((_,i)=>i!==1);
    dialog("密度差拟合　"+stations.length+" 点","<p>各分量 RMSE</p><p>"+labels.map((k,i)=>k+" "+fit.rms[i].toPrecision(4)).join("　")+"</p><table><tr><th>体号</th><th>原密度差</th><th>拟合值 kg/m³</th></tr>"+fit.rho.map((v,i)=>"<tr><td>"+(i+1)+"</td><td>"+bodies[i].rho+"</td><td>"+v.toPrecision(7)+"</td></tr>").join("")+"</table>","应用密度差",()=>{
      check(source===p,"测线已改变");
      change(q=>{q.polyModel.forEach((b,i)=>b.rho=fit.rho[i]);},"已应用重力梯度联合拟合");
    });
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
