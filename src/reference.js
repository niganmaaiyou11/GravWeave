"use strict";
const GWReference=(()=>{
 const engine=typeof require==="function"?require("proj4"):libs.proj4;
 engine.defs("EPSG:4490","+proj=longlat +ellps=GRS80 +no_defs");
 for(const [start,zone,count,width,prefix] of [[4491,13,11,6,true],[4502,13,11,6,false],[4513,25,21,3,true],[4534,25,21,3,false]]){
   for(let i=0;i<count;i++){
     const cm=(zone+i)*width-(width===6?3:0),east=500000+(prefix?(zone+i)*1e6:0);
     engine.defs("EPSG:"+(start+i),"+proj=tmerc +lat_0=0 +lon_0="+cm+" +k=1 +x_0="+east+" +y_0=0 +ellps=GRS80 +units=m +no_defs");
   }
 }
 for(let z=1;z<=60;z++)for(const south of [false,true])
   engine.defs("EPSG:"+((south?32700:32600)+z),"+proj=utm +zone="+z+(south?" +south":"")+" +datum=WGS84 +units=m +no_defs");
 function name(v){return String(v||"").trim().replace(/^(?:epsg\s*:\s*)?(\d+)$/i,"EPSG:$1")}
 function definition(v){
   const s=name(v),d=engine.defs(s);
   if(d)return d;
   if(s.startsWith("+proj="))return new engine.Proj(s);
   throw Error("无法识别坐标系 "+s+"，请填写 EPSG 或 PROJ 定义");
 }
 function metric(v){
   const d=definition(v);
   if(d.projName==="longlat"||d.units!=="m")throw Error("测线必须使用以米为单位的投影坐标系");
 }
 function transform(source,target){
   const a=name(source),b=name(target),geo=definition(a).projName==="longlat";
   definition(b);
   const tr=engine(a,b);
   return ([x,y])=>{
     if(!Number.isFinite(x+y)||geo&&(Math.abs(x)>180||Math.abs(y)>90))throw Error("坐标越界，请按经度、纬度或东、北顺序输入");
     const result=tr.forward([x,y]);
     if(!result.every(Number.isFinite))throw Error("投影超出范围");
     return result;
   };
 }
 function height(z,from,to,offset){
   if(!from||!to||!Number.isFinite(offset)||!Number.isFinite(z)||from===to&&offset!==0)
     throw Error("需指明高程基准和已知改正量，同基准偏移应为零");
   return z+offset;
 }
 function register(points,source,line,tolerance){
   metric(line.crs);
   const project=transform(source,line.crs),rad=line.field[3]*Math.PI/180;
   if(!(tolerance>=0&&Number.isFinite(tolerance)))throw Error("横向容差无效");
   let max=0,sign=0,last;
   const km=points.map(pt=>{
     const [e,n]=project(pt),x=e-(line.east||0),y=n-(line.north||0);
     const s=x*Math.sin(rad)+y*Math.cos(rad),off=x*Math.cos(rad)-y*Math.sin(rad);
     max=Math.max(max,Math.abs(off));
     if(last!==undefined){
       const delta=s-last;
       if(Math.abs(delta)<1e-6||sign&&Math.sign(delta)!==sign)throw Error("投影里程重复或折返，请检查坐标和测线方向");
       sign=Math.sign(delta);
     }
     last=s;return s;
   });
   if(!sign||!Number.isFinite(max)||max>tolerance)throw Error("测线不匹配，最大横向偏离 "+max.toFixed(2)+" m");
   return {km,max,reverse:sign<0};
 }
 return {name,metric,transform,height,register};
})();
if(typeof module!=="undefined")module.exports=GWReference;
