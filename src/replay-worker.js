"use strict";
// Only the installed processing code runs. No paths, URLs, markup or scripts are loaded from the archive.
const {unzipSync}=require("fflate");
const {processData,operations,formatProcessed}=require("./operations");
function check(condition,message){if(!condition)throw Error(message);}
function validXY(r){return Array.isArray(r)&&r.length===2&&r.every(v=>Number.isFinite(v)&&Math.abs(v)<1e9);}
Object.assign(globalThis,{
  check,validXY,units:{grav:"mGal",mag:"nT"},libs:{FFT:require("fft.js")},
  Continuation:require("./continuation"),parseFormula:require("./channels").parseFormula,
  removeTrend:require("./methods").removeTrend,
  range:(n,a,b)=>Array.from({length:n},(_,i)=>i===n-1?b:a+(b-a)*i/(n-1)),
  interpolate(rows,x){
    if(rows.length===1)return rows[0][1];
    let l=0,h=rows.length-1;
    while(h-l>1){const j=(l+h)>>1;if(rows[j][0]>x)h=j;else l=j;}
    return rows[l][1]+(rows[h][1]-rows[l][1])*(x-rows[l][0])/(rows[h][0]-rows[l][0]);
  }
});
const decoder=new TextDecoder("utf-8",{fatal:true});
const allowed=/^(?:manifest\.json|SHA256SUMS\.txt|README\.txt|profile\.gmp2|profile-report\.pdf|imaging-review\.json|(?:grav|mag)(?:\.svg|(?:-step-[1-9]\d*)?\.dat))$/;
const ceiling=96*1024**2;
async function unpack(inputs){
  const names=new Set();
  let size=0;
  function accept(name,length){
    check(Number.isSafeInteger(length)&&length>=0,"文件长度无效");
    check(allowed.test(name)&&!names.has(name),"不支持的文件名或重复文件："+name.slice(0,100));
    size+=length;names.add(name);
    check(names.size<=1024&&size<=ceiling,"复现包超过 96 MiB 或 1024 个文件");
  }
  if(inputs.length===1&&/\.zip$/i.test(inputs[0].name)){
    check(inputs[0].size<=ceiling,"ZIP 超过 96 MiB");
    const zip=unzipSync(new Uint8Array(await inputs[0].arrayBuffer()),{filter:entry=>{
      accept(entry.name,entry.originalSize);return true;
    }});
    const files=new Map(Object.entries(zip));
    check(files.size===names.size&&Array.from(files.values()).reduce((n,b)=>n+b.length,0)===size,"ZIP 文件长度不符");
    return files;
  }
  const files=new Map();
  for(const f of inputs){
    accept(f.name,f.size);
    files.set(f.name,new Uint8Array(await f.arrayBuffer()));
  }
  return files;
}
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");
function text(files,name){
  check(files.has(name),"缺少 "+name);
  return decoder.decode(files.get(name));
}
function ordered(rows){
  return Array.isArray(rows)&&rows.length>0&&rows.length<=20000&&rows.every((r,i)=>validXY(r)&&(!i||r[0]>rows[i-1][0]));
}
async function inspect(inputs){
  const files=await unpack(inputs);
  const sums=new Map();
  for(const line of text(files,"SHA256SUMS.txt").trimEnd().split(/\r?\n/)){
    const entry=/^([0-9a-f]{64})  (.+)$/.exec(line);
    check(entry&&allowed.test(entry[2])&&!sums.has(entry[2]),"SHA256SUMS.txt 格式错误或重复登记");
    sums.set(entry[2],entry[1]);
  }
  check(sums.has("manifest.json")&&!sums.has("SHA256SUMS.txt"),"校验表缺少清单或错误地包含自身");
  for(const [name,hash] of sums){
    check(files.has(name),"缺少 "+name);
    check(await sha(files.get(name))===hash,"文件摘要不符："+name);
  }
  check(files.size===sums.size+1,"存在未登记文件");
  const manifest=JSON.parse(text(files,"manifest.json"));
  const {schema,sha256,fields,version,buildId}=manifest;
  check(schema==="gravweave-profile/1"&&typeof version==="string"&&sha256&&Array.isArray(fields)&&
    fields.length>=1&&fields.length<=2,"不支持的复现清单格式");
  const required=new Set(["README.txt","profile.gmp2","profile-report.pdf"]);
  if(files.has("imaging-review.json"))required.add("imaging-review.json");
  const doc=JSON.parse(text(files,"profile.gmp2")),line=doc.surveys?.lines?.[0];
  check(doc.version===2&&doc.surveys?.lines?.length===1&&line?.id===doc.surveys.activeLineId&&
    line.obs&&ordered(line.terrain)&&line.terrain.length>=2&&Array.isArray(line.field)&&line.field.length===4&&
    line.field.every(Number.isFinite)&&Number.isFinite(line.height)&&Array.isArray(line.pipeline)&&line.pipeline.length<=1024,
    "仅支持单测线处理复现包，请核对高程、地磁参数与工区格式");
  const keys=new Set(fields.map(f=>f.key));
  const [inclination,declination,total,azimuth]=line.field;
  check(Math.abs(inclination)<=90&&Math.abs(declination)<=180&&total>0&&total<1e9&&azimuth>=0&&azimuth<=360&&
    line.height>=0&&line.terrain.at(-1)[0]-line.terrain[0][0]>=.01,"测线长度、观测高度或地磁参数超出范围");
  check(keys.size===fields.length&&Object.keys(line.obs).length===keys.size,"清单与观测通道数量不一致");
  for(const step of line.pipeline)check(step&&keys.has(step.key)&&typeof step.enabled==="boolean"&&
    typeof step.op==="string"&&Object.hasOwn(operations,step.op),"存在未知处理步骤");
  for(const {key,results} of fields){
    const obs=line.obs[key];
    check(["grav","mag"].includes(key)&&ordered(obs?.rows)&&Array.isArray(results),"观测通道或测点顺序无效");
    check(obs.rows[0][0]>=line.terrain[0][0]&&obs.rows.at(-1)[0]<=line.terrain.at(-1)[0],"测点超出地形范围");
    if(obs.elevations!=null)check(ordered(obs.elevations)&&obs.elevations.length===obs.rows.length&&
      obs.elevations.every((r,i)=>r[0]===obs.rows[i][0]),"观测高程与测点不匹配");
    required.add(key+".svg");
    const ids=[-1,...line.pipeline.flatMap((s,i)=>s.enabled&&s.key===key?[i]:[])];
    check(results.length===ids.length,"处理步骤数量与清单不一致");
    results.forEach((r,i)=>{
      const file=key+(i?"-step-"+(ids[i]+1):"")+".dat";
      check(r.id===ids[i]&&r.file===file,"步骤编号或输出文件名不匹配");
      required.add(file);
    });
  }
  check(required.size===sums.size-1&&required.size===Object.keys(sha256).length,"成果文件数量不一致");
  for(const name of required)check(sums.has(name)&&sha256[name]===sums.get(name),"清单与校验表不符："+name);
  return {files,line,fields,preview:{version,buildId:typeof buildId==="string"?buildId:null,manifestSHA256:sums.get("manifest.json"),
    count:files.size,imaging:files.has("imaging-review.json"),channels:fields.map(f=>({key:f.key,stations:line.obs[f.key].rows.length,
      steps:f.results.length-1,hash:sha256[f.key+".dat"]}))}};
}
function compare(curve,r,key,files){
  const columns=curve.knownSurface?"x_m z_up_m value":"x_m value";
  check(r.columns===columns&&r.unit===curve.unit&&r.parent===(curve.parent?.index??-1),"通道单位、高程列或父步骤不同："+r.file);
  const reference=text(files,r.file);
  const actual=formatProcessed(key,curve,[],"dat","L01",curve.knownSurface?"up":"none");
  const expected=reference.trim().split(/\r?\n/);
  const result={file:r.file,unit:curve.unit,n:curve.rows.length,hasZ:curve.knownSurface,exact:actual===reference,
    converged:curve.info?.converged??null,changed:0,firstDifference:null,maxX:0,maxZ:0,maxValue:0,rms:0};
  check(expected.length===result.n,"测点数量不同："+r.file);
  if(!result.exact){
    let ss=0;
    for(const [i,row] of curve.rows.entries()){
      const ref=expected[i].trim().split(/\s+/).map(Number);
      check(ref.length===(curve.knownSurface?3:2)&&ref.every(Number.isFinite),"DAT 格式错误："+r.file);
      const dx=Math.abs(ref[0]-row[0]),dz=curve.knownSurface?Math.abs(ref[1]-curve.heights[i]):0;
      const dv=Math.abs(ref.at(-1)-row[1]);
      check(Number.isFinite(dv*dv+ss)&&Number.isFinite(dx+dz),"DAT 数值超限："+r.file);
      if(dx||dz||dv){
        result.changed++;
        result.firstDifference??={line:i+1,reference:ref,computed:curve.knownSurface?[row[0],curve.heights[i],row[1]]:row};
      }
      result.maxX=Math.max(dx,result.maxX);result.maxZ=Math.max(dz,result.maxZ);
      result.maxValue=Math.max(dv,result.maxValue);ss+=dv*dv;
    }
    result.rms=Math.sqrt(ss/result.n);
  }
  return result;
}
let verified=null;
self.onmessage=async({data})=>{
  try{
    if(data.files){
      verified=await inspect(data.files);
      self.postMessage({preview:verified.preview});
      return;
    }
    check(verified&&data.run===true,"请先完成文件核对");
    const {files,fields,line}=verified;
    const computed=processData(line);
    const rows=fields.flatMap(({key,results})=>{
      const curves=[computed[key].original,...computed[key].curves];
      return results.map((r,i)=>compare(curves[i],r,key,files));
    });
    self.postMessage({rows});
  }catch(e){self.postMessage({error:e.message});}
};
