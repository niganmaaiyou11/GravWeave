"use strict";
// Internal layout is north-fastest, east next, layer zero at the top.
function modelOrder(cfg,format){
  const {nx,ny,nz}=cfg;
  const order=new Uint32Array(nx*ny*nz);
  let i=0;
  if(format==="vtk"){
    for(let z=nz-1;z>=0;z--)for(let n=0;n<nx;n++)for(let e=0;e<ny;e++)
      order[i++]=(z*ny+e)*nx+n;
  }else if(format==="ubc"){
    for(let n=0;n<nx;n++)for(let e=0;e<ny;e++)for(let z=0;z<nz;z++)
      order[i++]=(z*ny+e)*nx+n;
  }else throw Error("未知体元排列");
  return order;
}
function volumeFiles(result,format){
  const {cfg,values}=result;
  const {nx,ny,nz,x0,y0,top,dx,dy,dz}=cfg;
  if(ny<=1)throw Error("需要三维体元结果");
  const order=modelOrder(cfg,format);
  const active=i=>!cfg.air||Math.floor(i/(nx*ny))>=cfg.air[i%(nx*ny)];
  const text=fn=>Array.from(order,i=>String(fn(i))).join("\n")+"\n";
  const magnetic=cfg.mvi?"amplitude_A_m":cfg.kind==="M"?"magnetization_A_m":"susceptibility_SI";
  if(format==="ubc"){
    const files={"mesh.msh":[[ny,nx,nz],[y0,x0,top],Array(ny).fill(dy),Array(nx).fill(dx),Array(nz).fill(dz)].map(a=>a.join(" ")).join("\n")+"\n",
      "active.mod":text(i=>Number(active(i))),
      "README.txt":"E N elevation (m). Model order: down, east, north. Contrasts only. Air = 0, apply active.mod before use. Magnetization in A/m is NOT susceptibility.\n"};
    for(const k of cfg.channels)files[(k==="grav"?"density_g_cm3":magnetic)+".mod"]=text(i=>active(i)?values[k][i]/(k==="grav"?1000:1):0);
    if(cfg.mvi)result.components.forEach((c,j)=>files[["north","east","down"][j]+"_A_m.mod"]=text(i=>active(i)?c[i]:0));
    return files;
  }
  const data=["# vtk DataFile Version 3.0","Gravity and magnetic contrasts (E,N,elevation)","ASCII","DATASET STRUCTURED_POINTS",
    "DIMENSIONS "+[ny+1,nx+1,nz+1].join(" "),"ORIGIN "+[y0,x0,top-nz*dz].join(" "),
    "SPACING "+[dy,dx,dz].join(" "),"CELL_DATA "+order.length];
  function scalar(name,fn,type="double"){
    data.push("SCALARS "+name+" "+type+" 1","LOOKUP_TABLE default",text(fn).trimEnd());
  }
  scalar("active",i=>Number(active(i)),"unsigned_char");
  for(const k of cfg.channels){
    scalar(k==="grav"?"density_kg_m3":magnetic,i=>active(i)?values[k][i]:0);
    for(const layer of ["coverage","doi"])if(result[layer])scalar(k+"_"+layer,i=>active(i)?result[layer][k][i]:0);
  }
  if(cfg.mvi)result.components.forEach((c,j)=>scalar(["north","east","down"][j]+"_A_m",i=>active(i)?c[i]:0));
  return data.join("\n")+"\n";
}
// Marching Cubes on cell centres, coordinates relative to the volume centre.
// Scene axes are east, elevation, minus north; no vertical exaggeration.
function isoVertices(cfg,values,level,table){
  const {nx,ny,nz,dx,dy,dz,air}=cfg;
  const stride=nx*ny,vertices=[];
  const offsets=[0,nx,nx+1,1,stride,stride+nx,stride+nx+1,stride+1];
  const corners=[[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
  const edges=[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
  for(let z=0;z<nz-1;z++)for(let e=0;e<ny-1;e++)for(let n=0;n<nx-1;n++){
    const col=e*nx+n;
    if(air&&z<Math.max(air[col],air[col+1],air[col+nx],air[col+nx+1]))continue;
    const base=z*stride+col;
    let code=0;
    for(let i=0;i<8;i++)if(values[base+offsets[i]]<level)code|=1<<i;
    if(!code||code===255)continue;
    for(let index=code*16;table[index]>=0;index++){
      const [a,b]=edges[table[index]],p=corners[a],q=corners[b];
      const va=values[base+offsets[a]],vb=values[base+offsets[b]],t=(level-va)/(vb-va);
      vertices.push((e+.5+p[0]+t*(q[0]-p[0])-ny/2)*dy,
        (nz/2-z-.5-p[2]-t*(q[2]-p[2]))*dz,(nx/2-n-.5-p[1]-t*(q[1]-p[1]))*dx);
      if(vertices.length>4500000)throw Error("等值面超过 50 万三角形，请提高阈值或减小网格");
    }
  }
  return new Float32Array(vertices);
}
if(typeof module!=="undefined")module.exports={modelOrder,volumeFiles,isoVertices,readVolumePrior};

// Read cell-centred Cartesian contrasts only. Do not infer units or resample.
function readVolumePrior(files,cfg){
  const {nx,ny,nz,x0,y0,top,dx,dy,dz,kind,channels,air}=cfg;
  const m=nx*ny*nz;
  const need=(ok,msg)=>{if(!ok)throw Error("参考模型　"+msg);};
  need(ny>1&&m<=1000000,"需三维规则网格");
  const numbers=text=>text.trim().split(/\s+/).map(Number);
  const match=(a,b)=>need(a.length===b.length&&a.every((v,i)=>Number.isFinite(v)&&Math.abs(v-b[i])<=1e-7*Math.max(1,Math.abs(b[i])*1e-4)),"网格尺寸、原点或步长不一致");
  const names=Object.keys(files),vtk=names.find(k=>/\.vtk$/i.test(k));
  const fields=new Map(),order=modelOrder(cfg,vtk?"vtk":"ubc");
  if(vtk){
    need(names.length===1,"请选择单独的 VTK");
    const lines=files[vtk].trim().split(/\r?\n/).map(l=>l.trim());
    need(lines[2]==="ASCII"&&lines[3]==="DATASET STRUCTURED_POINTS","仅支持 ASCII STRUCTURED_POINTS");
    const tokens=lines.slice(4).join(" ").trim().split(/\s+/);
    let i=0;
    const expect=k=>need(tokens[i++]===k,"缺少 "+k);
    const vector=(k,a)=>{expect(k);match(a.map(()=>Number(tokens[i++])),a);};
    vector("DIMENSIONS",[ny+1,nx+1,nz+1]);vector("ORIGIN",[y0,x0,top-nz*dz]);
    vector("SPACING",[dy,dx,dz]);vector("CELL_DATA",[m]);
    while(i<tokens.length){
      expect("SCALARS");const key=tokens[i++];i++;
      if(tokens[i]==="1")i++;
      expect("LOOKUP_TABLE");expect("default");
      need(!fields.has(key)&&i+m<=tokens.length,"重复字段或数据截断");
      fields.set(key,tokens.slice(i,i+m).map(Number));i+=m;
    }
  }else{
    const mesh=names.filter(k=>/\.msh$/i.test(k));
    need(mesh.length===1,"请选择一个 .msh 及对应 .mod");
    const tokens=files[mesh[0]].trim().split(/\s+/);
    const header=tokens.splice(0,6).map(Number);
    match(header,[ny,nx,nz,y0,x0,top]);
    const widths=[];
    for(const t of tokens){
      const parts=t.split("*"),n=parts.length===1?1:Number(parts[0]);
      need(parts.length<=2&&Number.isInteger(n)&&n>0&&widths.length+n<=nx+ny+nz,"网格步长记录无效");
      for(let j=0;j<n;j++)widths.push(Number(parts.at(-1)));
    }
    match(widths,[...Array(ny).fill(dy),...Array(nx).fill(dx),...Array(nz).fill(dz)]);
    for(const k of names)if(/\.mod$/i.test(k))fields.set(k.slice(0,-4),numbers(files[k]));
  }
  const active=fields.get("active");
  need(active?.length===m,"需要 active 掩膜");
  order.forEach((id,i)=>need(active[i]===Number(!air||Math.floor(id/(nx*ny))>=air[id%(nx*ny)]),"空气掩膜不匹配"));
  const prior={};
  for(const k of channels){
    const key=k==="grav"?(vtk?"density_kg_m3":"density_g_cm3"):kind==="M"?"magnetization_A_m":"susceptibility_SI";
    const src=fields.get(key);
    need(src?.length===m,"缺少或长度不符 "+key);
    const a=prior[k]=new Array(m);
    order.forEach((id,i)=>{a[id]=active[i]?src[i]*(k==="grav"&&!vtk?1000:1):0;});
    need(a.every(Number.isFinite),"物性值无效");
  }
  return prior;
}
