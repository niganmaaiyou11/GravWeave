"use strict";
const GWSeismic=(()=>{
 let request;
 function open(mode){
   let index=GWAssets.current();
   const dialog=document.createElement("dialog");
   dialog.id="sgReview";
   const en=document.documentElement.lang==="en",t=(a,b)=>en?b:a;
   dialog.innerHTML=`
   <header><strong>SEG-Y　${t("原始道集","Raw traces")}</strong><button data-close>${t("关闭","Close")}</button></header>
   <section><input type="file" accept=".sgy,.segy">
   <select aria-label="Endian"><option value="auto">${t("自动判断字节序","Auto endian")}</option><option value="big">Big endian</option><option value="little">Little endian</option></select>
   <button class="primary" data-section>${t("剖面与处理","Section")}</button><button data-scan>${t("读取","Scan")}</button></section>
   <p role="status"></p><div hidden>
   <details><summary>${t("文本头","Text header")}</summary><pre></pre></details>
   <section><label>${t("道序","Trace")} <input type="number" min="1" value="1"></label><button data-prev>◀</button><button data-next>▶</button><output></output></section>
   <canvas height="360" width="2000"></canvas>
   <article><table></table></article>
   <section><label>${t("起道","From")} <input type="number" min="1" value="1"></label><label>${t("末道","To")} <input type="number" min="1"></label>
   <button class="primary" data-copy>${t("导出原始道","Export raw traces")}</button>
   <small>${t("保留原文件头、道号和编码，不重排。关闭程序后需重新选择源文件。","Original headers, numbering and encoding. Reopen source after restart.")}</small></section>
   </div>`;
   const q=s=>dialog.querySelector(s),status=q("p"),file=q("input"),panel=q("div"),canvas=q("canvas");
   const [trace,first,last]=dialog.querySelectorAll('input[type=number]');
   let ticket=0,values;
   const fail=e=>status.textContent=e.message;
   dialog.onclose=()=>{ticket++;request?.abort();dialog.remove()};
   q("[data-section]").onclick=()=>{if(index){dialog.close();GWAssets.openSection().catch(reportFailure)}else file.click()};
   q("[data-close]").onclick=()=>dialog.close();
   document.body.append(dialog);dialog.showModal();
   async function show(){
     const k=trace.valueAsNumber-1,stamp=++ticket;
     const row=index.traces[k];
     values=null;
     const c=canvas.getContext("2d");
     c.clearRect(0,0,canvas.width,canvas.height);
     q("output").textContent="";
     if(!row){q("output").textContent=t("道序无效","Invalid trace");return}
     const names=["id","shot","channel","cdp","offset","scalar","x","y","units","delay","n","interval","inline","crossline","elevScalar","recElev","srcElev","recDatum","srcDatum"];
     const start=Math.max(0,k-4);
     q("table").innerHTML="<tr><th>#</th>"+names.map(n=>"<th>"+n+"</th>").join("")+"</tr>"+
       index.traces.slice(start,start+10).map((r,j)=>'<tr data-k="'+(start+j)+'" class="'+(start+j===k?"active":"")+'"><td>'+(start+j+1)+'</td>'+names.map(n=>"<td>"+r[n]+"</td>").join("")+"</tr>").join("");
     try{
       const v=await GWSegy.samples(index,k);
       if(stamp!==ticket)return;
       values=v;
       let peak=0;
       for(const a of v)peak=Math.max(peak,Math.abs(a));
       const dpi=devicePixelRatio;
       canvas.width=Math.max(1,Math.round(canvas.clientWidth*dpi));
       canvas.height=Math.round(canvas.clientHeight*dpi);
       c.scale(canvas.width/2000,canvas.height/360);
       const theme=getComputedStyle(document.body);
       c.strokeStyle=theme.getPropertyValue("--line");c.beginPath();c.moveTo(0,180);c.lineTo(2000,180);c.stroke();
       c.beginPath();c.strokeStyle=theme.getPropertyValue("--primary");c.lineWidth=3;
       v.forEach((a,j)=>c.lineTo(2000*j/Math.max(1,v.length-1),180-a/(peak||1)*173));c.stroke();
       q("output").textContent=row.delay+" – "+(row.delay+(row.n-1)*row.interval/1000)+" ms　Δt "+row.interval+" µs　|max| "+peak;
     }catch(e){if(stamp===ticket)fail(e)}
   }
   canvas.onpointermove=e=>{
     if(!values)return;
     const r=index.traces[trace.valueAsNumber-1],j=Math.round(e.offsetX/canvas.clientWidth*(values.length-1));
     if(r)q("output").textContent="#"+(j+1)+"　"+(r.delay+j*r.interval/1000)+" ms　A "+values[j];
   };
   trace.oninput=show;
   dialog.addEventListener("gw-theme",()=>{if(index&&!panel.hidden)show()});
   q("table").onclick=e=>{const r=e.target.closest("[data-k]");if(r){trace.value=+r.dataset.k+1;show()}};
   q("[data-prev]").onclick=()=>{trace.stepDown();show()};
   q("[data-next]").onclick=()=>{trace.stepUp();show()};
   function display(){
     const a=index;
     status.textContent=[a.warning,a.file.name,a.le?"LE":"BE","Rev "+((a.rev>>8)+((a.rev&255)?"."+(a.rev&255):"")),"Format "+a.format+(GWSegy.formatNames?.[a.format]?" ("+GWSegy.formatNames[a.format]+")":""),
       a.traces.length+t(" 道"," traces"),"ns "+a.ns+" → "+a.min+"–"+a.max,"Δt "+a.dt+" µs",
       t("扩展文本头 ","Extended text headers ")+a.extraText,t("道头冲突 ","Header conflicts ")+a.conflicts].join("　");
     for(const input of [trace,first,last])input.max=a.traces.length;
     trace.value=first.value=1;last.value=a.traces.length;
     q("pre").textContent=(a.isEBCDIC?"EBCDIC CP037":"ASCII / Latin-1")+"\n"+a.text;
     panel.hidden=false;show();
     if(mode==="export")first.focus();
   }
   q("[data-scan]").onclick=async()=>{
     const selected=file.files[0]||index?.file;
     if(!selected){file.click();return}
     request?.abort();ticket++;
     const signal=(request=new AbortController()).signal;
     panel.hidden=true;index=null;status.textContent=t("正在校验 SHA-256…","Checking SHA-256…");
     try{
       const a=await GWAssets.attach(selected,"SEG-Y",q("select").value,signal,f=>status.textContent=Math.floor(100*f)+"%");
       if(!signal.aborted){index=a;display()}
     }catch(e){if(!signal.aborted)fail(e)}
   };
   file.onchange=()=>{if(file.files.length)q("[data-scan]").click()};
   q("[data-copy]").onclick=()=>{
     try{
       const blob=GWSegy.subset(index,first.valueAsNumber,last.valueAsNumber);
       const a=document.createElement("a"),url=URL.createObjectURL(blob);
       a.download="traces-"+first.value+"-"+last.value+".sgy";a.href=url;a.click();
       setTimeout(()=>URL.revokeObjectURL(url),60000);
     }catch(e){fail(e)}
   };
   if(index)display();else status.textContent=t("选择 SEG-Y 文件。关闭窗口可取消扫描。","Select SEG-Y. Close to cancel.");
 }
 return {open,ready:()=>Boolean(GWAssets.current())};
})();
