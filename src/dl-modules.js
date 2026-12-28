"use strict";
// Portable JSON contains data only. A module must have one reachable output.
const moduleIO=(()=>{
  const identifier=s=>typeof s==="string"&&/^[a-zA-Z][\w.-]{0,95}$/.test(s);
  const requireValue=(ok,msg)=>{if(!ok)throw Error(msg)};
  const portable={Conv2d:"linearconv",GroupNorm:"groupnorm",SiLU:"silu",Add:"add"};
  function read(doc,volume){
    requireValue(doc?.apiVersion===1&&doc.kind==="subgraph"&&identifier(doc.id)&&typeof doc.version==="string"&&/^\d+\.\d+\.\d+$/.test(doc.version),"不支持的子图标识、版本或类型");
    requireValue(typeof doc.name==="string"&&doc.name.trim()&&doc.name.length<=80,"请填写模块名称");
    const layout=volume?"NCDHW":"NCHW";
    requireValue(doc.input===layout&&doc.output===layout,"当前方案需要 "+layout+" 端口");
    requireValue(Array.isArray(doc.nodes)&&doc.nodes.length&&doc.nodes.length<=32,"子图应包含 1–32 个节点");
    const names=doc.inNames??["输入"];
    const list=doc.nodes.map(n=>{
      if(!Object.hasOwn(n,"op"))return structuredClone(n);
      requireValue(!volume&&Object.hasOwn(portable,n.op)&&Array.isArray(n.from),"不支持的算子 "+n.op);
      const kind=portable[n.op];
      return {id:n.id,kind,width:doc.channels??8,kernel:n.kernel??3,groups:n.groups??1,
        pure:kind==="add",inputs:n.from.map(a=>a==="input"?"__in0":a)};
    });
    const entry={kind:"group",label:doc.name,moduleId:doc.id,version:doc.version,inNames:names,
      outName:doc.outName||"输出",inputs:[],sub:{nodes:list,exit:doc.exit??list.at(-1).id},layout};
    let budget=64;
    function validate(g,depth){
      requireValue(depth<=4&&Array.isArray(g.inNames)&&g.inNames.length>0&&g.inNames.length<=16&&
        g.inNames.every(v=>typeof v==="string"&&v.trim().length>0&&v.length<=80)&&typeof g.outName==="string","端口数量、名称或嵌套层数无效");
      const nodes=g.sub?.nodes;
      requireValue(Array.isArray(nodes)&&nodes.length&&nodes.length<=32,"子图大小无效");
      const table=new Map(),ports=new Set(g.inNames.map((_,i)=>"__in"+i));
      for(const n of nodes){
        requireValue(n&&typeof n.id==="string"&&/^\w{1,64}$/.test(n.id)&&!n.id.startsWith("__")&&!table.has(n.id),"节点编号重复或非法");
        requireValue(Object.hasOwn(titles,n.kind)&&!["input","train","head","loss"].includes(n.kind)&&!n.branch,"不支持的内部节点 "+n.kind);
        requireValue(Array.isArray(n.inputs)&&new Set(n.inputs).size===n.inputs.length,"重复或无效输入");
        requireValue(Number.isInteger(n.width??8)&&(n.width??8)>0&&(n.width??8)<=64&&[1,3,5].includes(n.kernel??3)&&
          Number.isFinite(n.drop??0)&&(n.drop??0)>=0&&(n.drop??0)<=.8,"参数越界 "+n.id);
        if(n.kind==="groupnorm")requireValue(Number.isInteger(n.groups)&&n.groups>=1&&n.groups<=64,"归一化分组无效");
        if(n.kind==="group")validate(n,depth+1);
        else requireValue(--budget>=0,"展开后超过 64 个节点");
        requireValue(["merge","add"].includes(n.kind)?n.inputs.length>=2&&n.inputs.length<=4:n.inputs.length===(n.kind==="group"?n.inNames.length:1),"节点端口数量不符 "+n.id);
        table.set(n.id,n);
      }
      const stack=new Set(),done=new Set(),used=new Set();
      function walk(id){
        if(ports.has(id)){used.add(id);return;}
        requireValue(table.has(id)&&!stack.has(id),"悬空端口或循环引用 "+id);
        if(done.has(id))return;
        stack.add(id);table.get(id).inputs.forEach(walk);stack.delete(id);done.add(id);
      }
      requireValue(table.has(g.sub.exit),"出口不存在");
      walk(g.sub.exit);
      requireValue(done.size===nodes.length&&used.size===ports.size,"存在孤立节点或未使用的输入端口");
    }
    validate(entry,1);return entry;
  }
  function pack(n){
    const shape=plan.volume?"NCDHW":"NCHW";
    const doc={apiVersion:1,id:n.moduleId||"studio."+n.id,kind:"subgraph",version:n.version||"1.0.0",name:n.label,
      input:shape,output:shape,inNames:n.inNames,outName:n.outName,nodes:n.sub.nodes,exit:n.sub.exit};
    read(doc,plan.volume);return doc;
  }
  function install(doc){
    const n=read(doc,plan.volume),same=mine.find(v=>v.moduleId===n.moduleId&&v.version===n.version);
    if(same&&JSON.stringify(n)!==JSON.stringify(same))throw Error("同一版本已有不同内容，请升级模块版本");
    if(!same){
      const items=mine.concat(n);
      localStorage.setItem("gmBlocks",JSON.stringify(items));mine=items;
    }
    $("level").value="11";$("search").value="";library();openTool("library");status("已导入 "+n.label);
  }
  function expand(n){
    const items=activeList();
    try{
      pack(n);
      requireValue(items.length+n.sub.nodes.length<=33&&n.inputs.length===n.inNames.length,"请先连接所有端口并检查节点数");
      const ids=new Map(n.sub.nodes.map(v=>[v.id,make(v.kind).id]));
      n.inputs.forEach((id,i)=>ids.set("__in"+i,id));
      const out=ids.get(n.sub.exit);
      const children=n.sub.nodes.map(v=>({...structuredClone(v),id:ids.get(v.id),inputs:v.inputs.map(id=>ids.get(id))}));
      edit(()=>{
        for(const dest of items)dest.inputs=dest.inputs.map(id=>id===n.id?out:id);
        const parent=activeGroup();if(parent?.sub.exit===n.id)parent.sub.exit=out;
        items.splice(items.indexOf(n),1,...children);selected=out;selectedSet.clear();
      });
    }catch(e){status(e.message)}
  }
  return {read,pack,install,expand};
})();
