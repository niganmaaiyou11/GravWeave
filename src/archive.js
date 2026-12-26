"use strict";
// 共享缓冲区中的每段以小端 uint32 字节数开头。第 0 段是 UTF-8 清单。
const archiveLimit=256*1024*1024;
function archiveParts(workspace,limit=archiveLimit){
  const parts=[null];
  let size=4;
  function encode(rows,width){
    const length=rows.length;
    if(!length)return rows;
    const bytes=length*width*8;
    if(bytes+size+4>limit||parts.length>=8192)throw Error("工区超过分片容量，请拆分测线");
    const data=new Float64Array(length*width);
    for(let j=0;j<width;j++)for(let i=0;i<length;i++){
      const v=width===1?rows[i]:rows[i][j];
      if(!Number.isFinite(v))throw Error("工区含无效数值，未保存");
      data[j*length+i]=v;
    }
    const part=parts.push(new Uint8Array(data.buffer))-1;
    size+=4+bytes;
    return {part,length,width};
  }
  const lines=workspace.surveys.lines.map(line=>{
    const out={...line,terrain:encode(line.terrain,2),obs:{...line.obs}};
    for(const k of ["grav","mag"])if(line.obs[k])out.obs[k]={...line.obs[k],rows:encode(line.obs[k].rows,2)};
    if(line.mapData)out.mapData={...line.mapData,rows:encode(line.mapData.rows,3)};
    if(line.mapData?.channels)out.mapData.channels=line.mapData.channels.map(c=>({...c,values:encode(c.values,1)}));
    if(line.survey3d?.length){
      const columns=["x","y","z","grav","mag"].filter(k=>line.survey3d.every(r=>Number.isFinite(r[k])));
      if(columns.length!==3&&columns.length!==5)throw Error("平面测点列不完整");
      out.survey3d={columns,rows:encode(line.survey3d.map(s=>columns.map(k=>s[k])),columns.length)};
    }
    if(line.dem3d)out.dem3d={...line.dem3d,values:encode(line.dem3d.values,1)};
    if(line.plane)out.plane={...line.plane,values:encode(line.plane.values,1)};
    if(line.imaging){
      const values={};
      for(const k of line.imaging.cfg.channels)values[k]=encode(line.imaging.values[k],1);
      out.imaging={...line.imaging,values};
      if(line.imaging.uncertainty){
        out.imaging.uncertainty={};
        for(const k of line.imaging.cfg.channels)out.imaging.uncertainty[k]=encode(line.imaging.uncertainty[k],1);
      }
      if(line.imaging.vectorPrior)out.imaging.vectorPrior=line.imaging.vectorPrior.map(a=>encode(a,1));
      if(line.imaging.cfg.mvi)out.imaging.components=line.imaging.components.map(a=>encode(a,1));
      if(line.imaging.prior){
        out.imaging.prior={};
        for(const k of line.imaging.cfg.channels)out.imaging.prior[k]=encode(line.imaging.prior[k],1);
      }
      if(line.imaging.doi){
        out.imaging.doi={};
        for(const k of line.imaging.cfg.channels)out.imaging.doi[k]=encode(line.imaging.doi[k],1);
      }
      if(line.imaging.coverage){
        out.imaging.coverage={};
        for(const k of line.imaging.cfg.channels)out.imaging.coverage[k]=encode(line.imaging.coverage[k],1);
      }
    }
    return out;
  });
  const meta={format:"GMPZ",version:1,encoding:"Float64LE",workspace:{...workspace,surveys:{...workspace.surveys,lines}}};
  parts[0]=new TextEncoder().encode(JSON.stringify(meta));
  size+=parts[0].length;
  if(size>limit)throw Error("工区展开后超过 256 MiB，请拆分测线");
  return {parts,size,write(buffer){
    const lens=new DataView(buffer),target=new Uint8Array(buffer);
    let at=0;
    for(const bytes of parts){
      lens.setUint32(at,bytes.length,true);
      target.set(bytes,at+4);at+=bytes.length+4;
    }
  }};
}
function unpackParts(buffer){
  const view=new DataView(buffer),parts=[];
  function valid(ok){if(!ok)throw Error("分片工区损坏或版本不受支持");}
  valid(buffer.byteLength>4&&buffer.byteLength<=archiveLimit);
  for(let at=0;at<buffer.byteLength;){
    valid(at+4<=buffer.byteLength&&parts.length<8192);
    const bytes=view.getUint32(at,true);at+=4;
    valid(bytes&&at+bytes<=buffer.byteLength);
    parts.push(new Uint8Array(buffer,at,bytes));at+=bytes;
  }
  return decodeParts(parts);
}
function decodeParts(parts){
  function valid(ok){if(!ok)throw Error("工区分片损坏");}
  const meta=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(parts[0]));
  valid(meta.format==="GMPZ"&&meta.version===1&&meta.encoding==="Float64LE"&&meta.workspace?.version===2);
  const used=new Set([0]);
  function decode(ref,width,max){
    if(Array.isArray(ref)&&!ref.length)return [];
    const {part,length}=ref;
    valid(Number.isInteger(part)&&part>0&&part<parts.length&&!used.has(part)&&
      Number.isInteger(length)&&length>0&&length<=max&&ref.width===width&&parts[part].length===8*length*width);
    used.add(part);
    const arr=new Float64Array(parts[part].slice().buffer);
    valid(arr.every(Number.isFinite));
    if(width===1){
      const values=new Array(length);
      for(let i=0;i<length;i++)values[i]=arr[i];
      return values;
    }
    return Array.from({length},(_,i)=>{
      const row=new Array(width);
      for(let j=0;j<width;j++)row[j]=arr[j*length+i];
      return row;
    });
  }
  for(const line of meta.workspace.surveys.lines){
    line.terrain=decode(line.terrain,2,20000);
    for(const key of ["grav","mag"])if(line.obs[key])line.obs[key].rows=decode(line.obs[key].rows,2,20000);
    if(line.mapData)line.mapData.rows=decode(line.mapData.rows,3,1000000);
    if(line.mapData?.channels)for(const c of line.mapData.channels)c.values=decode(c.values,1,1000000);
    if(line.survey3d&&!Array.isArray(line.survey3d)){
      const {columns,rows}=line.survey3d;
      valid(Array.isArray(columns)&&["x,y,z","x,y,z,grav,mag"].includes(columns.join()));
      line.survey3d=decode(rows,columns.length,20000).map(r=>Object.fromEntries(columns.map((k,i)=>[k,r[i]])));
    }
    if(line.dem3d)line.dem3d.values=decode(line.dem3d.values,1,1000000);
    if(line.plane)line.plane.values=decode(line.plane.values,1,4096*4096);
    if(line.imaging?.vectorPrior)line.imaging.vectorPrior=line.imaging.vectorPrior.map(a=>decode(a,1,100000));
    if(line.imaging?.cfg.mvi)line.imaging.components=line.imaging.components.map(a=>decode(a,1,100000));
    if(line.imaging)for(const k of line.imaging.cfg.channels){
      valid(k==="grav"||k==="mag");
      line.imaging.values[k]=decode(line.imaging.values[k],1,4000000);
      if(line.imaging.uncertainty)line.imaging.uncertainty[k]=decode(line.imaging.uncertainty[k],1,65536);
      if(line.imaging.prior)line.imaging.prior[k]=decode(line.imaging.prior[k],1,4000000);
      if(line.imaging.doi)line.imaging.doi[k]=decode(line.imaging.doi[k],1,4000000);
      if(line.imaging.coverage)line.imaging.coverage[k]=decode(line.imaging.coverage[k],1,4000000);
    }
  }
  valid(used.size===parts.length);
  return meta.workspace;
}
let transferPending=null,backupTimer=0,firstChange=0,backupRevision=0;
async function transferArchive(action,parts,name,isCancelled){
  while(transferPending)await transferPending.catch(()=>{});
  if(isCancelled?.())throw Error("已停止平面计算");
  const run=async()=>{
    const {buf,ticket}=await send("allocate",{size:parts.size});
    if(isCancelled?.()){
      native.releaseBuffer(buf);
      await send("abandon",{ticket});
      throw Error("已停止平面计算");
    }
    try{parts.write(buf);}
    catch(e){await send("abandon",{ticket});throw e;}
    finally{native.releaseBuffer(buf);}
    if(action==="dlRun"){
      if(learningInputs.size>=8)learningInputs.delete(learningInputs.keys().next().value);
      learningInputs.set(ticket,learningPending);
    }
    return send(action,{ticket,name});
  };
  const task=transferPending=run();
  try{return await task;}finally{if(transferPending===task)transferPending=null;}
}
// Heavy data are immutable across property edits, matching projectState's block versions.
const recoveryBlocks=["mapData","dem3d","survey3d","plane","imaging"];
let baseBackup=null;
function backupSnapshot(ws,previous,token,version){
  const versions=JSON.stringify(ws.surveys.lines.map(l=>[l.id,...recoveryBlocks.map(k=>version(l[k]))]));
  const delta=previous?.versions===versions;
  const revision=delta?previous.revision:token;
  const workspace={...ws,recoveryRevision:revision};
  if(delta){
    workspace.surveys={...ws.surveys,lines:ws.surveys.lines.map(line=>{
      const small={...line};
      for(const key of recoveryBlocks)delete small[key];
      return small;
    })};
  }
  return {workspace,delta,base:{revision,versions}};
}
function combineBackup(ws,edit){
  const {recoveryRevision,...base}=ws;
  if(!edit||!recoveryRevision||edit.recoveryRevision!==recoveryRevision)return base;
  const {recoveryRevision:ignored,...merged}=edit;
  const lines=merged.surveys.lines;
  if(lines.length!==base.surveys.lines.length)throw Error("恢复增量测线数量不匹配");
  lines.forEach((line,i)=>{
    const original=base.surveys.lines[i];
    if(original.id!==line.id)throw Error("恢复增量测线编号不匹配");
    for(const k of recoveryBlocks)if(original[k]!==undefined)line[k]=original[k];
  });
  return merged;
}
async function restoreRecovery(id){
  const file=await send("restore",{recovery:id});
  if(!file.workspace.recoveryRevision)return file;
  let edit;
  try{edit=await send("restoreEdit",{recovery:id});}
  catch(e){
    if(!confirm("恢复增量无法读取："+e.message+"。仅打开较早的基础副本？"))throw Error("已取消恢复");
  }
  file.workspace=combineBackup(file.workspace,edit?.workspace);
  return file;
}
async function saveArchive(backup=false){
  if(!backup&&pendingDbLines().length&&!confirm("按需加载中。此副本只包含已载入的测线，继续保存？"))return;
  const record=backup?null:projectState();
  const name=p.name.replace(/[\\/:*?"<>|]/g,"_")+".gmpz";
  if(backup){
    const ws=workspaceData(),rev=backupRevision;
    const snap=backupSnapshot(ws,baseBackup,crypto.randomUUID(),blockVersion);
    let result=await transferArchive(snap.delta?"editBackup":"backup",archiveParts(snap.workspace),name);
    if(!result&&snap.delta){
      baseBackup=null;
      if(rev===backupRevision)return saveArchive(true);
    }
    if(result&&rev===backupRevision)baseBackup=snap.base;
    else baseBackup=null;
    return result;
  }
  const result=await transferArchive("pack",archiveParts(workspaceData()),name);
  if(result&&!backup){
    saved=record;updateDirty();toast("已保存 "+result);
  }
  return result;
}
function scheduleBackup(dirty){
  clearTimeout(backupTimer);
  const revision=++backupRevision;
  const intervalSec=typeof gwLoadSettings==="function"?gwLoadSettings().autosaveSec:60;
  if(!native||!dirty||intervalSec===0){firstChange=0;baseBackup=null;return;}
  const maxWait=Math.max(1000,intervalSec*1000);
  const idleWait=Math.min(12000,maxWait);
  firstChange||=Date.now();
  backupTimer=setTimeout(async()=>{
    firstChange=0;
    try{
      await saveArchive(true);
      if(revision===backupRevision)$("state").textContent="恢复副本已更新　"+new Date().toLocaleTimeString();
    }catch(e){toast("自动恢复副本写入失败："+e.message);}
  },Math.min(idleWait,Math.max(0,maxWait-(Date.now()-firstChange))));
}
const dbPageSize=4194304;
async function writeDatabase(){
  check(!pendingDbLines().length,"仍有未载入的测线，请先载入全部测线再提交数据库版本");
  if(!await send("dbStart",{write:true}))return;
  try{
    const ws=workspaceData(),record=projectState();
    const meta={version:1,name:ws.meta.name,date:new Date().toISOString(),lines:[]};
    for(const [line,item] of ws.surveys.lines.entries()){
      $("state").textContent="正在写入 "+item.lineName;
      const single={...ws,surveys:{activeLineId:item.id,lines:[item]},scenarios:item.snapshots||[]};
      const {parts}=archiveParts(single,1024**3);
      meta.lines.push({name:item.lineName,id:item.id,sizes:parts.map(a=>a.length)});
      for(const [part,bytes] of parts.entries()){
        for(let offset=0;offset<bytes.length;offset+=dbPageSize){
          const data=bytes.subarray(offset,offset+dbPageSize);
          const {buf,ticket}=await send("allocate",{size:data.length});
          try{new Uint8Array(buf).set(data);}finally{native.releaseBuffer(buf);}
          await send("dbPut",{ticket,line,part,page:offset/dbPageSize});
        }
      }
    }
    const id=await send("dbCommit",{meta:JSON.stringify(meta)});
    saved=record;updateDirty();toast("工区库已提交版本 "+id);
  }finally{await send("dbEnd");$("state").textContent="就绪";}
}
let lazyDb=null;
async function readDbLine(line,entry,rev){
      const parts=[];
      check(entry.sizes.length<=8192&&entry.sizes.every(n=>Number.isSafeInteger(n)&&n>0)&&entry.sizes.reduce((a,b)=>a+b,0)<=1024**3,"数据页大小无效");
      for(const [part,n] of entry.sizes.entries()){
        const bytes=new Uint8Array(n);
        for(let offset=0;offset<n;offset+=dbPageSize){
          const page=await send("dbRead",{line,part,rev,page:offset/dbPageSize});
          check(page.length===Math.min(dbPageSize,n-offset),"数据库页长度不符");
          bytes.set(page,offset);
        }
        parts.push(bytes);
      }
      const single=decodeParts(parts);
      check(single.surveys.lines.length===1&&single.surveys.lines[0].id===entry.id,"测线索引不符");
      return single;
}
function pendingDbLines(){
  if(!lazyDb||!p)return [];
  const ids=new Set([p,...p.lines].map(l=>l.id));
  return lazyDb.entries.filter(line=>!ids.has(line.id));
}
async function fetchDbLine(id){
  const db=lazyDb,source=p;
  const line=db?.entries.findIndex(l=>l.id===id);
  check(line>=0&&!db.busy,"测线不存在或正在读取");
  db.busy=true;
  let opened=false;
  try{
    const list=await send("dbStart",{write:false,recent:db.path});
    opened=!!list;
    check(list?.some(item=>item.id===db.rev&&item.meta===db.meta),"数据库版本已改变，请重新打开");
    const ws=await readDbLine(line,db.entries[line],db.rev);
    const record=ws.surveys.lines[0];validate(record);processData(record);
    check(source===p&&db===lazyDb,"工区已变更");
    const clean=saved===projectState();
    change(q=>q.lines.push(record),"按需载入 "+record.lineName);
    activateLine(record.id);
    if(clean){saved=projectState();updateDirty();}
  }finally{
    if(opened)await send("dbEnd");
    db.busy=false;
  }
}
async function readDatabase(recent=null,approved){
  const list=await send("dbStart",recent?{write:false,recent}:{write:false});
  if(!list)return;
  try{
    check(list.length,"没有已提交版本");
    for(const item of list){
      item.data=JSON.parse(item.meta);
      check(item.data.version===1&&Array.isArray(item.data.lines)&&item.data.lines.length,"无效版本索引");
    }
    const pick=await new Promise(resolve=>{
      fieldsDialog("工区库　按版本和测线读取",[
        ["历史版本","0",list.map(({id,data},i)=>[String(i),"#"+id+"　"+data.name+"　"+new Date(data.date).toLocaleString()])],
        ["加载范围","all",[["all","完整工区"]]]
      ],v=>resolve(v),"打开");
      const update=()=>{
        const select=$("arg1");select.length=1;
        select.add(new Option("按需加载　先打开首条测线","lazy"));
        list[+$("arg0").value].data.lines.forEach((s,i)=>select.add(new Option(s.name,String(i))));
        select.selectedIndex=0;
      };
      $("arg0").onchange=update;update();
      $("dialog").addEventListener("close",()=>resolve(null),{once:true});
    });
    if(!pick)return;
    const {id:rev,data}=list[+pick[0]];
    let workspace;
    for(const [line,entry] of data.lines.entries()){
      if(pick[1]!=="all"&&line!==(pick[1]==="lazy"?0:+pick[1]))continue;
      const single=await readDbLine(line,entry,rev);
      if(!workspace)workspace=single;
      else workspace.surveys.lines.push(single.surveys.lines[0]);
    }
    if((approved!==undefined&&approved===(p?projectState():null))||mayDiscard()){
      load(workspace);
      if(pick[1]==="lazy"){
        const item=list[+pick[0]];
        lazyDb={path:item.path,meta:item.meta,entries:data.lines,rev};
        buildPanel();platformUpdate();
      }
      switchView("profile");toast("已打开版本 "+rev+"　"+data.lines.length+" 条线中载入 "+workspace.surveys.lines.length+" 条");}
  }finally{await send("dbEnd");}
}
async function recoveryCenter(startup=false){
  const list=await send("recoveries",{});
  if(!list.length){if(!startup)toast("没有可用的恢复副本");return;}
  if(startup&&($("dialog").open||saved!==projectState()))return;
  if(startup&&localStorage.getItem("recoverySeen")===list[0].id+list[0].date)return;
  localStorage.setItem("recoverySeen",list[0].id+list[0].date);
  const choices=list.map(f=>[f.id,f.date+"　"+Math.ceil(f.size/1024)+" KiB　"+f.id.slice(0,6)]);
  fieldsDialog("本机工区恢复",[["其他会话的副本",choices[0][0],choices]],([id])=>{
    queueMicrotask(()=>restoreCopy(id).catch(reportFailure));
  },"打开副本");
  async function restoreCopy(id){
      const file=await restoreRecovery(id);
      if(mayDiscard()){
        load(file.workspace);saved="";updateDirty();switchView("profile");
        toast("恢复副本已打开，请另存工区。原文件未改动。");
      }
  }
  const note=document.createElement("p");
  note.textContent="当前登录会话内仍在编辑的新版窗口已排除。关闭此提示后可从「文件 → 恢复工区」再次访问。";
  $("dialogBody").append(note);
}
if(typeof module!=="undefined")module.exports={archiveParts,unpackParts,backupSnapshot,combineBackup};

// Read column-major Float64 ranges without materialising a whole survey.
async function browseDbPages(){
  const list=await send("dbStart",{write:false});if(!list)return;
  let alive=true,sequence=0;
  try{
    check(list.length,"工区库暂无版本");
    const revisions=list.map(item=>({...item,data:JSON.parse(item.meta)}));
    dialog("工区库　分页浏览",'<div class="formgrid"><label>版本<select id="pageRev"></select></label><label>测线<select id="pageLine"></select></label><label>数据表<select id="pageTable"></select></label><label>页码<input type="number" min="1" id="pageNumber" value="1"></label></div><p id="pageReport"></p><div id="pageValues" style="max-height:43vh;overflow:auto"></div>',null,null,true);
    const rev=$("pageRev"),line=$("pageLine"),table=$("pageTable"),page=$("pageNumber"),report=$("pageReport"),view=$("pageValues");
    const cache=new Map();
    async function read(part,offset,length,version,index,sizes){
      check(Number.isSafeInteger(part)&&part>=0&&Number.isSafeInteger(sizes[part])&&offset>=0&&offset+length<=sizes[part]&&length<=64*1024*1024,"索引或读取范围无效");
      const bytes=new Uint8Array(length);
      for(let done=0;done<length;){
        check(alive,"预览已关闭");
        const position=offset+done,chunk=Math.floor(position/dbPageSize),inner=position%dbPageSize;
        const key=[version,index,part,chunk].join("/");
        if(!cache.has(key)){
          const block=await send("dbRead",{rev:version,line:index,part,page:chunk});
          check(block.length===Math.min(sizes[part]-chunk*dbPageSize,dbPageSize),"分页数据不完整");
          if(cache.size>=8)cache.delete(cache.keys().next().value);
          cache.set(key,block);
        }
        const buffer=cache.get(key),count=Math.min(length-done,buffer.length-inner);
        bytes.set(buffer.subarray(inner,inner+count),done);done+=count;
      }
      return bytes;
    }
    const update=async(reset=false)=>{
      const ticket=++sequence;
      try{
        const record=revisions[+rev.value],index=+line.value,entry=record.data.lines[index];
        const get=(part,offset,len)=>read(part,offset,len,record.id,index,entry.sizes);
        const json=await get(0,0,entry.sizes[0]);
        if(!alive||ticket!==sequence)return;
        const model=JSON.parse(new TextDecoder().decode(json)).workspace.surveys.lines[0];
        const tables=[["地形",model.terrain,["里程","高程"]],["重力",model.obs.grav?.rows,["里程","mGal"]],["磁力",model.obs.mag?.rows,["里程","nT"]],
          ["平面测网",model.mapData?.rows,["东","北","场值"]],["平面重磁测点",model.survey3d?.rows,model.survey3d?.columns],["平面网格",model.plane?.values,["网格值"]],["地形 DEM",model.dem3d?.values,["高程"]],
          ...(model.mapData?.channels||[]).map(c=>[c.name,c.values,[c.name]])].filter(a=>a[1]?.part);
        if(reset){table.replaceChildren(...tables.map(([name],i)=>new Option(name,String(i))));page.value=1;}
        const [,ref,labels]=tables[+table.value];
        const max=Math.ceil(ref.length/100),start=(Number(page.value)-1)*100,n=Math.min(100,ref.length-start);
        check(Number.isInteger(+page.value)&&start>=0&&n>0&&ref.width===labels.length&&ref.width<=5,"请检查页码或表结构");
        const columns=[];
        for(let j=0;j<ref.width;j++){
          const bytes=await get(ref.part,8*(j*ref.length+start),n*8);
          if(!alive||ticket!==sequence)return;
          columns.push(new Float64Array(bytes.buffer));
        }
        report.textContent="共 "+ref.length+" 行　第 "+page.value+" / "+max+" 页　只读";
        page.max=max;
        view.innerHTML="<table><tr><th>行号</th>"+labels.map(v=>"<th>"+textEscape(v)+"</th>").join("")+"</tr>"+
          Array.from({length:n},(_,i)=>"<tr><td>"+(start+i+1)+"</td>"+columns.map(col=>"<td>"+Number(col[i].toPrecision(10))+"</td>").join("")+"</tr>").join("")+"</table>";
        view.scrollTop=0;
      }catch(e){if(alive&&ticket===sequence){view.replaceChildren();report.textContent=e.message;}}
    };
    revisions.forEach((r,i)=>rev.add(new Option("#"+r.id+"　"+r.data.name,String(i))));
    rev.onchange=()=>{line.replaceChildren(...revisions[+rev.value].data.lines.map((l,i)=>new Option(l.name,String(i))));update(true);};
    line.onchange=()=>update(true);table.onchange=()=>{page.value=1;update();};page.onchange=()=>update();
    for(const [name,d] of [["上一页",-1],["下一页",1]])$("actions").prepend(mkButton(name,()=>{
      page.value=Math.max(1,Math.min(+page.max,+page.value+d));update();
    }));
    rev.onchange();
    await new Promise(resolve=>$("dialog").addEventListener("close",resolve,{once:true}));
  }finally{alive=false;await send("dbEnd");}
}
