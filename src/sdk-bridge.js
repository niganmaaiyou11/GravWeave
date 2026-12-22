"use strict";
const fs=require("node:fs"),plane=require("./plane-core"),field=require("./field");
const {macroSteps,solveCrossings}=require("./methods");
const {processData}=require("./operations");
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
function run({action,options,rows}){
 switch(action){
 case "reduce":{
   const records=field.parse(rows,field.igrf(require("./igrf14coeffs.txt"),require("geomagnetism")));
   return field.reduce(records,options);
 }
 case "level":return solveCrossings(rows,options.reference||"fixed",options.minAngle??15,options.maxGap??100,options.maxHeight??5,null,options.order??1);
 case "grid":return ["level","iterative"].includes(options.method)?plane.levelGrid(rows,options):plane.gridRows(rows,options);
 case "replay":{
   if(options.format!=="GM-line"||options.version!==1)throw Error("Unknown macro");
   const pipeline=macroSteps(options.steps);
   for(const s of pipeline)if(!rows.obs[s.key])throw Error("Missing channel "+s.key);
   return processData({...rows,pipeline});
 }
 default:throw Error("Unknown workflow");
 }
}
try{
 const result=run(JSON.parse(fs.readFileSync(0,"utf8")));
 process.stdout.write(JSON.stringify(result,(_,v)=>ArrayBuffer.isView(v)?Array.from(v):v));
}catch(e){process.stderr.write(e.message);process.exitCode=1;}
