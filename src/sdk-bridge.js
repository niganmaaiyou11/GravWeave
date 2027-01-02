"use strict";
const fs=require("node:fs"),crypto=require("node:crypto"),plane=require("./plane-core"),field=require("./field");
const {macroSteps,solveCrossings}=require("./methods");
const {processData}=require("./operations");
const {solveModel}=require("./solver");
const {polyForward}=require("./polyhedron");
const {validateLayout}=require("./composer");
const {qcFlightTrack,TemplateLibrary,compareAdjustmentBatches}=require("./qc");
const {SpatialGridIndex,PagedTileStore}=require("./streaming");
const WORKFLOW_VERSION="0.3.0-beta";
Object.assign(globalThis,{
  units:{grav:"mGal",mag:"nT"},libs:{FFT:require("fft.js")},Continuation:require("./continuation"),
  parseFormula:require("./channels").parseFormula,
  check(ok,reason){if(!ok)throw Error(reason);},
  validXY:r=>r.length===2&&r.every(Number.isFinite),
  range:(n,a,b)=>Array.from({length:n},(_,i)=>i===n-1?b:a+(b-a)*i/(n-1)),
  interpolate(rows,x){
    if(rows.length===1)return rows[0][1];
    let l=0,h=rows.length-1;
    while(h-l>1){const j=(l+h)>>1;if(rows[j][0]>x)h=j;else l=j;}
    return rows[l][1]+(rows[h][1]-rows[l][1])*(x-rows[l][0])/(rows[h][0]-rows[l][0]);
  }
});
function run({action,options={},rows}){
 switch(action){
 case "version":return {version:WORKFLOW_VERSION,schemaVersion:1,actions:["version","reduce","batch_reduce","level","grid","replay","forward","poly_forward","qc","templates","compare_batches","validate_layout","export_csv","spatial_query","raps"]};
 case "reduce":{
   const records=field.parse(rows,field.igrf(require("./igrf14coeffs.txt"),require("geomagnetism")));
   return field.reduce(records,options);
 }
 case "batch_reduce":{
   const model=field.igrf(require("./igrf14coeffs.txt"),require("geomagnetism"));
   if(!Array.isArray(rows)||!rows.length)throw Error("batch_reduce 需要非空批次数组");
   return rows.map(item=>{
     try{
       const recs=field.parse(item.rows,model);
       return {id:item.id,ok:true,result:field.reduce(recs,item.options||options)};
     }catch(e){return {id:item.id,ok:false,error:e.message};}
   });
 }
 case "level":return solveCrossings(rows,options.reference||"fixed",options.minAngle??15,options.maxGap??100,options.maxHeight??5,null,options.order??1);
 case "coverage":{
   if(![options.nx,options.ny].every(n=>Number.isInteger(n)&&n>=4&&n<=4096))throw Error("Invalid grid dimensions");
   return plane.coverageMask(rows,options,options.radius||0,Boolean(options.clipHull));
 }
 case "grid":{
   const g=["level","iterative"].includes(options.method)?plane.levelGrid(rows,options):plane.gridRows(rows,options);
   if(g.blankMask)for(let i=0;i<g.values.length;i++)if(g.blankMask[i]==="1")g.values[i]=null;
   return g;
 }
 case "raps":{
   if(rows.blankMask)throw Error("Grid contains unsupported nodes. Crop to a fully sampled region before spectral analysis.");
   const {nx,ny,dx,dy,values}=rows;
   if(![nx,ny].every(v=>Number.isInteger(v)&&v>=4&&v<=4096)||![dx,dy].every(v=>Number.isFinite(v)&&v>0)||
      !Array.isArray(values)||values.length!==nx*ny||!values.every(Number.isFinite))throw Error("Invalid RAPS grid or spacing");
   const bands=plane.spectral(rows,{op:"power"});
   if(bands.some(r=>!r.every(Number.isFinite)))throw Error("Power spectrum overflow");
   const fitRanges=options.bands??[];
   if(!Array.isArray(fitRanges)||fitRanges.length>64)throw Error("Expected at most 64 fit bands");
   const fits=fitRanges.map(range=>{
     if(!Array.isArray(range)||range.length!==2||!range.every(Number.isFinite)||range[0]<0||range[1]<=range[0]||
       range[1]>Math.min(.5/dx,.5/dy))throw Error("Invalid frequency band (cycles/m)");
     return require("./plane").spectrumFit(bands,...range,rows.key==="mag"&&rows.unit==="nT");
   });
   return {spectrum:bands.map(([k,p,count])=>[k/(2*Math.PI),p,count]),fits};
 }
 case "replay":{
   if(options.format!=="GM-line"||options.version!==1)throw Error("Unknown macro");
   const pipeline=macroSteps(options.steps);
   for(const s of pipeline)if(!rows.obs[s.key])throw Error("Missing channel "+s.key);
   return processData({...rows,pipeline});
 }
 case "forward":{
   const {model,xs,zs,grid=false}=rows;
   const out=solveModel(model,xs,zs,grid,false);
   return {grav:Array.from(out.grav),mag:Array.from(out.mag)};
 }
 case "poly_forward":{
   const {bodies,stations,inc=90,dec=0}=rows;
   return polyForward(bodies,stations,inc,dec);
 }
 case "qc":return qcFlightTrack(rows,options);
 case "templates":{
   const lib=new TemplateLibrary();
   if(options.importJson)lib.importJson(options.importJson);
   return lib.list(options.kind||null);
 }
 case "compare_batches":return compareAdjustmentBatches(rows.raw,rows.batches);
 case "validate_layout":return validateLayout(rows);
 case "export_csv":{
   const {header=[],records=[],meta={}}=rows;
   const esc=v=>{const s=String(v??"");return /[",\r\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;};
   const lines=[header.map(esc).join(","),...records.map(r=>r.map(esc).join(","))];
   const text=lines.join("\r\n");
   const sha256=crypto.createHash("sha256").update(text,"utf8").digest("hex");
   return {text,sha256,rows:records.length,meta:{version:WORKFLOW_VERSION,...meta}};
 }
 case "spatial_query":{
   const idx=new SpatialGridIndex(options.cellSize||100).build(rows.points);
   const [x0,y0,x1,y1]=options.rect;
   return {indices:idx.queryRect(x0,y0,x1,y1)};
 }
 default:throw Error("Unknown workflow");
 }
}
function canonicalJson(v){
  if(v===null||typeof v!=="object")return JSON.stringify(v);
  if(Array.isArray(v))return "["+v.map(canonicalJson).join(",")+"]";
  return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonicalJson(v[k])).join(",")+"}";
}
try{
 const payload=JSON.parse(fs.readFileSync(0,"utf8"));
 const started=Date.now();
 const result=run(payload);
 const cleanOpts={...(payload.options||{})};
 delete cleanOpts.withAudit;
 const wrapped=payload.options?.withAudit?{
   version:WORKFLOW_VERSION,
   schemaVersion:1,
   action:payload.action,
   paramsHash:crypto.createHash("sha256").update(canonicalJson({action:payload.action,options:cleanOpts,rows:payload.rows??null})).digest("hex"),
   elapsedMs:Date.now()-started,
   result,
 }:result;
 process.stdout.write(JSON.stringify(wrapped,(_,v)=>ArrayBuffer.isView(v)?Array.from(v):v));
}catch(e){process.stderr.write(e.message);process.exitCode=1;}
