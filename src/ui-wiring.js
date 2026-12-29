"use strict";
// Desktop UI wiring for E02-E05, D04/D06, and F01-F02 modules.
// Uses existing dialog(), fieldsDialog(), mkButton(), toast(), save(), exportText(), textEscape() helpers.

const appJobQueue = typeof BackgroundJobQueue === "function"
  ? new BackgroundJobQueue({ maxConcurrent: 2, maxMemoryMiB: 2048 })
  : null;
const appLogger = typeof DiagnosticLogger === "function"
  ? new DiagnosticLogger({ maxEntries: 500, minLevel: "info" })
  : null;
const uiMeasurements = [];

function forwardDiagLog(level, scope, message) {
  try { native?.postMessage({ action: "diagLog", level, scope, message: String(message || "").slice(0, 1000) }); } catch {}
}

if (appLogger && typeof window !== "undefined") {
  window.addEventListener("error", ev => {
    const msg = ev.message || "未捕获脚本错误";
    appLogger.error("window", msg, { line: ev.lineno, col: ev.colno });
    forwardDiagLog("error", "window", msg);
  });
  window.addEventListener("unhandledrejection", ev => {
    const msg = ev.reason?.message || String(ev.reason || "未处理 Promise 拒绝");
    appLogger.error("promise", msg);
    forwardDiagLog("error", "promise", msg);
  });
}

function uiPaletteOptions() {
  if (typeof scientificPalettes !== "object" || !scientificPalettes) {
    return [["diverging-rdbu", "红蓝发散（默认）"]];
  }
  return Object.entries(scientificPalettes).map(([id, spec]) => [id, spec.label || id]);
}

const uiCvdOptions = [
  ["none", "正常视力（无模拟）"],
  ["protanopia", "红色盲预览（Protanopia）"],
  ["deuteranopia", "绿色盲预览（Deuteranopia）"],
  ["tritanopia", "蓝色盲预览（Tritanopia）"],
  ["grayscale", "灰度预览"],
];

function appendPrintPreview(selector){
  const en=document.documentElement.lang==="en";
  const box=document.createElement("section");
  box.id="printChecks";
  $("dialogBody").append(box);
  function render(){
    box.replaceChildren();
    for(const [mode,label] of [["none",en?"Color":"原色"],["grayscale",en?"Grayscale":"灰度"],
        ["deuteranopia",en?"Deuteranopia":"绿色盲"],["protanopia",en?"Protanopia":"红色盲"],["tritanopia",en?"Tritanopia":"蓝色盲"]]){
      const stops=getPaletteStops(selector.value,false,mode);
      const row=document.createElement("div"),bar=document.createElement("span");
      row.className="row";
      row.textContent=label;
      bar.style.cssText="flex:1;height:14px;background:linear-gradient(to right,"+stops.join(",")+")";
      row.append(bar);box.append(row);
    }
    const note=document.createElement("p");
    note.textContent=scientificPalettes[selector.value]?.diverging?
      (en?"Opposite signs can look alike in grayscale. Add signed labels or contours.":"发散色带两侧在灰度下可能相近，建议标注正负值或叠加等值线。"):
      (en?"Check adjacent levels in grayscale and color-vision previews before export.":"导出前请对照灰度和色盲预览，确认相邻色阶可区分。");
    box.append(note);
  }
  selector.addEventListener("change",render);render();
}

function openPaletteDialog() {
  check(p, "请先打开或创建工区");
  const curPal = p.palette || "diverging-rdbu";
  const curCb = p.cbMode || "none";
  fieldsDialog("配色与色盲预览", [
    ["配色方案", curPal, uiPaletteOptions()],
    ["色盲模拟", curCb, uiCvdOptions],
  ], ([paletteId, cbMode]) => {
    if (paletteId === curPal && cbMode === curCb) { toast("配色未变化"); return; }
    const settings = { palette: paletteId, cbMode };
    validate({ ...p, ...settings });
    undo.push({ ...p, lines: [] });
    if (undo.length > 35) undo.shift();
    redo = [];
    Object.assign(p, settings);
    $("undo").disabled = false;
    $("redo").disabled = true;
    appLogger?.info("ui", "更新科研配色与色盲预览", settings);
    updateDirty();
    refresh();
    redrawAux();
    toast("已应用配色：" + paletteId + (cbMode === "none" ? "" : "（" + cbMode + "）"));
  }, "应用");
  appendPrintPreview($("arg0"));
}

function cartographySpecDialog() {
  check(p, "请先打开或创建工区");
  const cur = p.cartography || { paper: "A4-P", lang: "zh", showAxes: true, showLegend: true, showColorbar: true, showScaleBar: true, annotations: [] };
  const paperOpts = typeof PAPER_SIZES === "object"
    ? Object.entries(PAPER_SIZES).map(([k, v]) => [k, v.label || k])
    : [["A4-P", "A4 纵向"]];
  fieldsDialog("纸张尺寸与双语制图规范", [
    ["纸张尺寸", cur.paper || "A4-P", paperOpts],
    ["标注语言", cur.lang || "zh", [["zh", "中文 (zh)"], ["en", "English (en)"]]],
    ["显示坐标轴", cur.showAxes !== false ? "1" : "0", [["1", "显示"], ["0", "隐藏"]]],
    ["显示图例", cur.showLegend !== false ? "1" : "0", [["1", "显示"], ["0", "隐藏"]]],
    ["显示色标", cur.showColorbar !== false ? "1" : "0", [["1", "显示"], ["0", "隐藏"]]],
    ["显示比例尺", cur.showScaleBar !== false ? "1" : "0", [["1", "显示"], ["0", "隐藏"]]],
    ["图面附注（可选）", cur.annotations?.[0]?.text || "", "text"],
  ], ([paper, lang, axes, legend, colorbar, scaleBar, note]) => {
    const rest = Array.isArray(cur.annotations) ? cur.annotations.slice(1) : [];
    const nextAnn = note.trim() ? [{ x: cur.annotations?.[0]?.x || 0, y: cur.annotations?.[0]?.y || 0, text: note.trim() }, ...rest] : rest;
    const spec = validateCartography({
      paper,
      lang,
      showAxes: axes === "1",
      showLegend: legend === "1",
      showColorbar: colorbar === "1",
      showScaleBar: scaleBar === "1",
      annotations: nextAnn,
    });
    change(q => { q.cartography = spec; }, "更新制图规范");
    appLogger?.info("cartography", "更新制图规范", { paper: spec.paper, lang: spec.lang });
    toast("制图规范已保存：" + spec.paper + " · " + spec.lang + "（viewBox " + spec.viewBox[2] + "×" + spec.viewBox[3] + "）");
  }, "保存");
}

function recordVolumeMeasurement(points) {
  const area=points.length>2;
  const r=area?measureArea3D(points):measureDistance3D(points[0],points[1]);
  const value=area?r.area:r.total;
  check(Number.isFinite(value)&&value>0,"测点重合或多边形退化");
  uiMeasurements.push({type:area?"area":"distance",label:points.map(pt=>pt.map(v=>v.toFixed(4)).join(",")).join(" → "),
    value:+value.toPrecision(8),unit:r.unit,extra:area?"perim="+r.perimeter:"az="+r.azimuthDeg});
  return (area?"矢量面积 ":"空间距离 ")+value.toPrecision(7)+" "+r.unit+"　已记录，可在三维测量中导出";
}
function measure3DDialog() {
  check(typeof measureDistance3D === "function" && typeof measureArea3D === "function", "测量模块未加载");
  const html = [
    '<div class="formgrid">',
    '<label>单位<select id="m3Unit"><option value="m">米 / m²</option><option value="km">千米 / km²</option></select></label>',
    '<label>测点 A (E,N,Z)<input id="m3A" value="0,0,0"></label>',
    '<label>测点 B (E,N,Z)<input id="m3B" value="100,0,0"></label>',
    '<label>多边形顶点（每行 E,N,Z）<textarea id="m3Poly" style="height:82px">0,0,0\n100,0,0\n100,100,0\n0,100,0</textarea></label>',
    '</div>',
    '<div id="m3Out" style="margin-top:8px;font-size:12px"></div>',
    '<div class="row actionrow" style="margin-top:8px"><button id="m3Dist" type="button">测量距离</button><button id="m3Area" type="button">测量面积</button><button id="m3Csv" type="button">导出 CSV</button><button id="m3Clear" type="button">清空记录</button></div>',
  ].join("");
  dialog("三维距离与面积测量", html, null, null, true);
  const parsePt = text => {
    const arr = text.split(/[,\s]+/).filter(Boolean).map(Number);
    check(arr.length === 3 && arr.every(Number.isFinite), "三维测点须为 E,N,Z 三个有限数值");
    return arr;
  };
  const out = $("m3Out");
  const renderHistory = latest => {
    out.replaceChildren();
    if (latest) {
      const pre = document.createElement("pre");
      pre.textContent = latest;
      out.append(pre);
    }
    if (uiMeasurements.length) {
      const info = document.createElement("p");
      info.textContent = "已记录 " + uiMeasurements.length + " 条测量结果（可导出 CSV）。";
      out.append(info);
    }
  };
  $("m3Dist").onclick = () => {
    try {
      $("dialogError").textContent = "";
      const r = measureDistance3D(parsePt($("m3A").value), parsePt($("m3B").value), $("m3Unit").value);
      const summary = `距离 = ${r.total.toPrecision(6)} ${r.unit}，水平 = ${r.horiz.toPrecision(6)} ${r.unit}，高差 = ${r.dz.toPrecision(6)} ${r.unit}，方位 = ${r.azimuthDeg.toFixed(2)}°，倾角 = ${r.dipDeg.toFixed(2)}°`;
      uiMeasurements.push({ type: "distance", label: $("m3A").value + "→" + $("m3B").value, value: +r.total.toPrecision(8), unit: r.unit, extra: `az=${r.azimuthDeg.toFixed(2)};dip=${r.dipDeg.toFixed(2)}` });
      renderHistory(summary);
    } catch (e) { $("dialogError").textContent = e.message; }
  };
  $("m3Area").onclick = () => {
    try {
      $("dialogError").textContent = "";
      const pts = $("m3Poly").value.trim().split(/\r?\n/).filter(l => l.trim()).map(parsePt);
      const r = measureArea3D(pts, $("m3Unit").value);
      const summary = `面积 = ${r.area.toPrecision(6)} ${r.unit}，周长 = ${r.perimeter.toPrecision(6)} ${r.lengthUnit}`;
      uiMeasurements.push({ type: "area", label: pts.length + " 顶点多边形", value: +r.area.toPrecision(8), unit: r.unit, extra: `perim=${r.perimeter.toPrecision(6)}` });
      renderHistory(summary);
    } catch (e) { $("dialogError").textContent = e.message; }
  };
  $("m3Csv").onclick = () => {
    $("dialogError").textContent = "";
    if (!uiMeasurements.length) { $("dialogError").textContent = "暂无测量记录"; return; }
    exportText("measurements-3d", exportMeasurementsCsv(uiMeasurements), "csv");
  };
  $("m3Clear").onclick = () => {
    $("dialogError").textContent = "";
    uiMeasurements.length = 0;
    renderHistory("已清空测量记录。");
  };
}

function atlasCheckDialog() {
  check(p && typeof planBatchAtlas === "function", "请先打开工区");
  const loaded = [p, ...(p.lines || [])].map(l => ({ ...l, hasGrid: !!(l.hasGrid || l.plane) }));
  const unloaded = typeof pendingDbLines === "function"
    ? pendingDbLines().map(e => ({ id: e.id, lineName: e.name || e.id, unloaded: true }))
    : [];
  const doc = p.layout || { frames: [{ kind: "plane" }, { kind: "image" }] };
  const plan = planBatchAtlas([...loaded, ...unloaded], doc);
  const rows = plan.pageMap.map(r =>
    `<tr><td>${r.page}</td><td>${textEscape(r.lineName || r.lineId)}</td><td>${textEscape(r.status)}</td><td>${textEscape(r.missing.join(", ") || "—")}</td></tr>`
  ).join("");
  dialog(
    "批量图册缺图检查",
    `<p>共 ${plan.pageCount} 页 · 就绪 ${plan.readyCount} · 缺图 ${plan.partialCount} · 占位/未载入 ${plan.placeholderCount}</p><table><tr><th>页码</th><th>测线</th><th>状态</th><th>缺失图框</th></tr>${rows}</table>`,
    null, null, true
  );
}

const qcOverlays=new WeakMap();
function drawQcOverlay(ctx,east,north){
  const overlay=qcOverlays.get(p);
  if(!overlay)return;
  ctx.save();
  ctx.strokeStyle="#ce1741";ctx.fillStyle="#ce1741";ctx.lineWidth=2.5;
  for(const {pts,res} of overlay){
    for(const seg of res.segments){
      ctx.beginPath();
      for(let i=seg.startIdx;i<=seg.endIdx;i++){
        const pt=pts[i],x=east(pt.y),y=north(pt.x);
        if(!Number.isFinite(x)||!Number.isFinite(y))continue;
        if(i===seg.startIdx)ctx.moveTo(x,y);else ctx.lineTo(x,y);
        ctx.fillRect(x-3,y-3,6,6);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}
function qcToolsDialog() {
  check(p && typeof qcFlightTrack === "function" && typeof TemplateLibrary === "function", "质控模块未加载");
  const lib = new TemplateLibrary();
  const tpls = lib.list().map(t => `<tr><td>${textEscape(t.kind)}</td><td>${textEscape(t.name)}</td><td>${textEscape(JSON.stringify(t.params))}</td></tr>`).join("");
  const html = [
    '<div class="row actionrow"><button id="qcRun" type="button">检测当前测线航迹/观测</button><button id="qcMap" disabled type="button">在地图查看异常段</button><button id="qcClear" type="button">清除高亮</button><button id="qcBatches" type="button">比对多批平差</button></div>',
    '<div id="qcOut" style="margin-top:8px;font-size:12px"></div>',
    '<h3 style="margin:12px 0 6px;font-size:13px">内置仪器与地形模板库</h3>',
    `<div style="max-height:200px;overflow:auto"><table><tr><th>类别</th><th>名称</th><th>参数</th></tr>${tpls}</table></div>`,
  ].join("");
  dialog("航迹质控、模板与平差比对", html, null, null, true);
  $("qcMap").onclick=()=>{
    $("dialog").close();planeDisplay="raw";switchView("map");redrawAux();
    toast("红色标记为待复核异常段，原始数据未修改");
  };
  $("qcClear").onclick=()=>{qcOverlays.delete(p);$("qcMap").disabled=true;redrawAux();};
  $("qcRun").onclick = () => {
    try {
      $("dialogError").textContent = "";
      const runs = [];
      if (Array.isArray(p.survey3d) && p.survey3d.length) {
        const pts = p.survey3d.map(r => ({ x: r.x, y: r.y, z: r.z, t: NaN, value: Number.isFinite(r.grav) ? r.grav : r.mag }));
        runs.push({ label: "平面测点", pts, res: qcFlightTrack(pts) });
      } else {
        for (const [k, label] of [["grav", "重力剖面"], ["mag", "磁力剖面"]]) {
          if (p.obs?.[k]?.rows?.length) {
            const route=surveyRoute(p);
            const pts=p.obs[k].rows.map(([s,value])=>{
              const [y,x]=routeAt(route,s);
              return {x,y,z:terrainAt(s),t:NaN,value};
            });
            runs.push({ label, pts, res: qcFlightTrack(pts) });
          }
        }
      }
      check(runs.length > 0, "当前测线缺少可用观测点（survey3d 或 grav/mag 观测）");
      qcOverlays.set(p,runs);
      $("qcMap").disabled=!runs.some(r=>r.res.segments.length);
      redrawAux();
      for (const r of runs) appLogger?.info("qc", "执行航迹质控(" + r.label + ")", r.res.summary);
      $("qcOut").innerHTML = runs.map(({ label, res }) =>
        `<p><b>${textEscape(label)}</b>：总测点 ${res.summary.total} · 正常 ${res.summary.ok} · 标记异常 ${res.summary.flagged} · 异常段 ${res.summary.segments}</p>` +
        (res.segments.length ? `<table><tr><th>起始</th><th>结束</th><th>点数</th><th>标记</th></tr>${res.segments.slice(0, 30).map(s => `<tr><td>${s.startIdx}</td><td>${s.endIdx}</td><td>${s.count}</td><td>${textEscape(s.flags.join(", "))}</td></tr>`).join("")}</table>` : "")
      ).join("");
    } catch (e) { $("dialogError").textContent = e.message; }
  };
  $("qcBatches").onclick = () => {
    try {
      networkBatches();
    } catch (e) { $("dialogError").textContent = e.message; }
  };
}

function streamingInspectorDialog() {
  check(p && typeof SpatialGridIndex === "function", "流式索引模块未加载");
  const isProfile = !(p.mapData?.rows?.length || p.survey3d?.length);
  const pts = p.mapData?.rows?.length
    ? p.mapData.rows
    : (p.survey3d?.length ? p.survey3d.map(r => [r.x, r.y]) : (p.terrain || []));
  check(pts.length > 0 && pts.every(pt => Number.isFinite(pt[0]) && Number.isFinite(pt[1])), "当前测线无有效有限空间点可建索引");
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const pt of pts) {
    const x = pt[0], y = pt[1];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const cell = Math.max(1, (Math.max(x1 - x0, y1 - y0) || 100) / 16);
  const idx = new SpatialGridIndex(cell).build(pts);
  const [lx, ly] = isProfile ? ["里程", "高程"] : ["x", "y"];
  const html = [
    `<p>已为 ${pts.length} 个点构建分桶空间索引（步长 ${cell.toPrecision(4)} m，桶数 ${idx.buckets.size}）。</p>`,
    `<div class="formgrid"><label>${lx}Min<input id="sqX0" value="${x0}"></label><label>${lx}Max<input id="sqX1" value="${(x0 + x1) / 2}"></label><label>${ly}Min<input id="sqY0" value="${y0}"></label><label>${ly}Max<input id="sqY1" value="${y1}"></label></div>`,
    '<div class="row actionrow"><button id="sqRun" type="button">查询窗口</button></div><p id="sqOut"></p>',
  ].join("");
  dialog("视口空间索引检视", html, null, null, true);
  $("sqRun").onclick = () => {
    try {
      $("dialogError").textContent = "";
      const parseBound = id => {
        const raw = $(id).value.trim();
        check(raw !== "", "查询边界不得为空");
        const v = Number(raw);
        check(Number.isFinite(v), "查询边界须为有限数值");
        return v;
      };
      const hits = idx.queryRect(parseBound("sqX0"), parseBound("sqY0"), parseBound("sqX1"), parseBound("sqY1"));
      $("sqOut").textContent = `命中 ${hits.length} / ${pts.length} 点（索引桶 ${idx.buckets.size}）`;
    } catch (e) { $("dialogError").textContent = e.message; }
  };
}

// Synthetic cylinder and closed prism. No project coordinates or workspace model are used.
async function localSolverCheck(cuda){
  const stations=[{x:9,y:-7,z:45},{x:-16,y:20,z:32},{x:27,y:12,z:49},{x:-6,y:-15,z:34}];
  const report={version:OPS_VERSION,benchmark:"cylinder-prism-v1",checks:[],cuda:"disabled"};
  function measure(name,unit,deltas,tolerance){
    if(!deltas.length||!deltas.every(Number.isFinite))throw Error("Non-finite solver output");
    const max=Math.max(...deltas.map(Math.abs));
    report.checks.push({name,unit,max,rms:Math.hypot(...deltas)/Math.sqrt(deltas.length),tolerance,pass:max<=tolerance});
  }
  const points=Array.from({length:1024},(_,k)=>{
    const a=2*Math.PI*k/1024;return [12*Math.cos(a),12*Math.sin(a)];
  });
  const model={kind:"M",field:[48,-12,52000,0],bodies:[{points,rho:470,M:0,active:true}]};
  const values=solveModel(model,stations.map(s=>s.x),stations.map(s=>s.z)).grav;
  measure("Cylinder / analytic","mGal",stations.map(({x,z},i)=>
    values[i]-2*Math.PI*6.67430e-6*470*144*z/(x*x+z*z)),2e-6);
  const vertices=[-9,9].flatMap(z=>[[-7,-11],[7,-11],[7,11],[-7,11]].map(([x,y])=>[x,y,z]));
  const faces=[[0,2,1],[0,3,2],[4,5,6],[4,6,7]];
  for(let i=0;i<4;i++){const j=(i+1)%4;faces.push([i,j,j+4],[i,j+4,i+4])}
  const args=[[{vertices,faces,rho:470,mag:[.17,-.13,-.28]}],stations,48,-12];
  const reference=polyForward(...args),cpu=await nativePoly(...args,false,true);
  function compare(name,a,b){
    for(const [k,unit] of ["mGal","nT","E","E","E","E","E","E"].entries())
      measure(name+" "+polyKeys[k],unit,stations.map((_,i)=>a[i][k]-b[i][k]),k===0?1e-9:1e-7);
  }
  compare("CPU / JS",cpu,reference);
  if(cuda){
    let gpu;
    try{gpu=await nativePoly(...args,true,true)}
    catch(e){report.cuda="unavailable-or-failed";report.cudaMessage=String(e.message).slice(0,200)}
    if(gpu){compare("CUDA / CPU",gpu,cpu);report.cuda="tested"}
  }
  report.status=report.checks.some(c=>!c.pass)?"failed":report.cuda==="tested"?"passed":"cpu-only";
  return report;
}

function wireLocalChecks(english){
  const t=(zh,en)=>english?en:zh;
  const run=$("opsSelfCheck"),save=$("opsSaveCheck"),output=$("opsCheckStatus");
  const cuda=$("opsCuda");
  cuda.checked=gwLoadSettings().gpuMode!=="cpu";
  run.onclick=async()=>{
    run.disabled=true;save.disabled=true;cuda.disabled=true;
    output.textContent=t("正在核验合成模型…","Checking synthetic models…");
    try{
      const result=await localSolverCheck(cuda.checked);
      const status={passed:t("全部通过","Passed"),failed:t("超出容差","Out of tolerance"),
        "cpu-only":t("CPU 通过，CUDA 未完成核验","CPU passed, CUDA not verified")};
      output.textContent=status[result.status]+(result.cudaMessage?" — "+result.cudaMessage:"");
      const table=document.createElement("table");
      const row=(items,tag)=>{const tr=table.insertRow();for(const v of items){
        const cell=document.createElement(tag);cell.textContent=v;tr.append(cell)}};
      row([t("对照项","Comparison"),"RMS",t("最大绝对差","Max abs."),t("容差","Tolerance"),t("结果","Result")],"th");
      for(const c of result.checks)row([c.name+" ("+c.unit+")",c.rms.toExponential(3),c.max.toExponential(3),c.tolerance,c.pass?"✓ OK":"⚠ FAIL"],"td");
      output.append(table);
      save.onclick=()=>exportText("gravweave-self-check",JSON.stringify(result,null,2),"json").catch(reportFailure);
      save.disabled=false;
    }catch(e){output.textContent=t("自检未完成，","Check incomplete. ")+e.message}
    finally{run.disabled=false;cuda.disabled=false}
  };
  $("opsFeedback").onclick=async()=>{
    const template="GravWeave "+OPS_VERSION+"\n"+t("操作步骤\n预期结果\n实际结果\n复现频率\n自检结果（可选）","Steps\nExpected result\nActual result\nFrequency\nSelf-check (optional)");
    try{await navigator.clipboard.writeText(template);toast(t("已复制反馈模板","Feedback template copied"))}
    catch{const box=document.createElement("textarea");box.value=template;box.readOnly=true;output.replaceChildren(box);box.select()}
  };
}

function opsCenterDialog() {
  check(appJobQueue && appLogger, "运维模块未加载");
  const st = appJobQueue.stats();
  const jobs = appJobQueue.list();
  const logs = appLogger.exportEntries("info").slice(-40).reverse();
  const english=document.documentElement.lang==="en";
  const stateLabels=english?{queued:"Queued",running:"Running",stopping:"Stopping",cancelled:"Stopped",completed:"Complete",failed:"Failed",stale:"Stale"}:
    {queued:"排队",running:"运行",stopping:"停止中",cancelled:"已停止",completed:"成功",failed:"失败",stale:"结果过期"};
  const jobRows = jobs.length
    ? jobs.map(j => `<tr><td>${textEscape(j.label)}</td><td>${textEscape(stateLabels[j.status]||j.status)}</td><td>${j.progress}%</td><td>${j.attempts}</td><td>${(j.status === "queued" || j.status === "running") ? `<button data-cancel-job="${textEscape(j.id)}">取消</button>` : textEscape(j.error || "—")}</td></tr>`).join("")
    : '<tr><td colspan="5" style="text-align:center">暂无队列任务</td></tr>';
  const logRows = logs.length
    ? logs.map(l => `<tr><td>${textEscape(l.level)}</td><td>${textEscape(l.scope)}</td><td style="text-align:left">${textEscape(l.message)}</td></tr>`).join("")
    : '<tr><td colspan="3" style="text-align:center">暂无日志</td></tr>';
  const html = [
    `<div class="row actionrow"><button id="opsSelfCheck">${english?"Run solver check":"本机算法自检"}</button><label><input type="checkbox" id="opsCuda"> CUDA</label><button id="opsSaveCheck" disabled>${english?"Save summary":"保存核验摘要"}</button><button id="opsFeedback">${english?"Copy feedback template":"复制反馈模板"}</button></div><div role="status" id="opsCheckStatus" style="max-height:180px;overflow:auto"></div>`,
    `<p>队列状态：运行 ${st.active}/${st.maxConcurrent} · 排队 ${st.queued} · 重试中 ${st.retrying || 0} · 完成 ${st.completed} · 失败 ${st.failed} · 已用内存 ${st.usedMemoryMiB}/${st.maxMemoryMiB} MiB</p>`,
    '<div class="row actionrow"><button id="opsExport" type="button">导出脱敏诊断包 (.json)</button><button id="opsCheckFile" type="button">工区文件完整性体检…</button><button id="opsClearLog" type="button">清空前端日志</button></div>',
    '<div id="opsFileMsg" style="font-size:12px;margin:6px 0"></div>',
    `<h3 style="margin:8px 0 4px;font-size:13px">后台任务队列</h3><div style="max-height:130px;overflow:auto"><table><tr><th>任务</th><th>状态</th><th>进度</th><th>尝试</th><th>操作/说明</th></tr>${jobRows}</table></div>`,
    `<h3 style="margin:8px 0 4px;font-size:13px">脱敏运行日志（最近 ${logs.length} 条）</h3><div style="max-height:150px;overflow:auto"><table><tr><th>级别</th><th>模块</th><th>消息</th></tr>${logRows}</table></div>`,
  ].join("");
  dialog("后台任务与脱敏诊断", html, null, null, true);
  wireLocalChecks(english);
  $("dialogBody").querySelectorAll("[data-cancel-job]").forEach(btn => {
    btn.onclick = () => {
      appJobQueue.cancel(btn.dataset.cancelJob);
      opsCenterDialog();
    };
  });
  $("opsExport").onclick = async () => {
    try{
    const host=await send("nativeReport",{});
    const bundle = buildDiagnosticBundle({
      logger: appLogger,
      system: { host, userAgent: navigator.userAgent, dpr: window.devicePixelRatio, viewport: [window.innerWidth, window.innerHeight] },
      workspaceMeta: p ? { hasImaging: !!p.imaging, lineCount: 1 + (p.lines?.length || 0), palette: p.palette || "diverging-rdbu", cbMode: p.cbMode || "none" } : {},
      crashedJobs: appJobQueue.list().filter(j => j.status === "failed" || j.status === "interrupted"),
    });
    exportText("gravweave-diagnostic", JSON.stringify(bundle, null, 2), "json");
    }catch(e){reportFailure(e)}
  };
  $("opsClearLog").onclick = () => { appLogger.clear(); opsCenterDialog(); };
  $("opsCheckFile").onclick = () => {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = ".gmpz,.gmproj,.gmp,.gmp2";
    inp.onchange = async () => {
      try {
        const f = inp.files?.[0];
        if (!f) return;
        const msgEl = $("opsFileMsg");
        if (f.size > 256 * 1024 * 1024) {
          if (msgEl) msgEl.textContent = `异常：${f.name} 超过 256 MiB 上限，已跳过整文件读取`;
          return;
        }
        const buf = new Uint8Array(await f.arrayBuffer());
        const res = inspectProjectIntegrity(buf, f.name);
        const curMsg = $("opsFileMsg");
        if (!curMsg) return;
        curMsg.textContent = res.ok
          ? (res.kind === "gmpz"
            ? `初检通过：${f.name}（gmpz 容器头与目录完整；正式打开时仍执行逐片 SHA-256 校验）`
            : `初检通过：${f.name}（${res.kind}，头部/格式合法）`)
          : `异常：${f.name} — ${res.issues.join("；")}`;
      } catch (e) {
        const curMsg = $("opsFileMsg");
        if (curMsg) curMsg.textContent = "体检失败：" + (e.message || String(e));
      }
    };
    inp.click();
  };
}
