"use strict";
// PPT-style scientific figure composer (v1 frame layout compatible + v2 vector elements).
const COMPOSER_PAPERS = {
  "A4-P": { label: "A4 纵向 (180×260 mm)", w: 900, h: 1300, mmW: 180, mmH: 260 },
  "A4-L": { label: "A4 横向 (260×180 mm)", w: 1300, h: 900, mmW: 260, mmH: 180 },
  "Letter-P": { label: "Letter 纵向 (185×249 mm)", w: 925, h: 1245, mmW: 185, mmH: 249 },
  "A3-P": { label: "A3 纵向 (260×380 mm)", w: 1300, h: 1900, mmW: 260, mmH: 380 },
  "A3-L": { label: "A3 横向 (380×260 mm)", w: 1900, h: 1300, mmW: 380, mmH: 260 }
};
const COMPOSER_ELEMENT_KINDS = ["text", "colorbar", "legend", "arrow", "rect", "ellipse", "polyline"];
const COMPOSER_FRAME_KINDS = ["profile", "grid", "plane", "image", "text"];
const COMPOSER_PALETTE_IDS = ["diverging-rdbu", "diverging-vik", "viridis", "cividis", "plasma", "night"];

function composerPaperSpec(doc) {
  return COMPOSER_PAPERS[doc?.paper] || COMPOSER_PAPERS["A4-P"];
}
function composerHex(s, fallback = "#1266bc") {
  return typeof s === "string" && /^#[0-9a-fA-F]{6}$/.test(s) ? s : fallback;
}
function composerClamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
function composerNum(v, lo, hi) {
  return Number.isFinite(v) && v >= lo && v <= hi;
}
function composerArrLimits(arr, skipFn = null) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (!Number.isFinite(v) || (skipFn && skipFn(i))) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return Number.isFinite(lo) ? [lo, hi] : null;
}
function validateLayoutElement(el, pageW, pageH) {
  if (!el || typeof el !== "object" || !COMPOSER_ELEMENT_KINDS.includes(el.kind)) return false;
  if (el.id != null && (typeof el.id !== "string" || !el.id || el.id.length > 64)) return false;
  if (el.groupId != null && (typeof el.groupId !== "string" || el.groupId.length > 64)) return false;
  if (el.visible != null && typeof el.visible !== "boolean") return false;
  if (el.locked != null && typeof el.locked !== "boolean") return false;
  if (el.color != null && !/^#[0-9a-fA-F]{6}$/.test(el.color)) return false;
  if (el.bg != null && el.bg !== "" && !/^#[0-9a-fA-F]{6}$/.test(el.bg)) return false;
  if (el.borderColor != null && !/^#[0-9a-fA-F]{6}$/.test(el.borderColor)) return false;
  if (el.fill != null && !/^#[0-9a-fA-F]{6}$/.test(el.fill)) return false;
  if (el.width != null && !composerNum(el.width, 0, 24)) return false;
  if (el.borderWidth != null && !composerNum(el.borderWidth, 0, 12)) return false;
  if (el.radius != null && !composerNum(el.radius, 0, 100)) return false;
  if (el.fillAlpha != null && !composerNum(el.fillAlpha, 0, 1)) return false;
  if (el.bgAlpha != null && !composerNum(el.bgAlpha, 0, 1)) return false;
  if (el.kind === "arrow") {
    return [el.x1, el.y1, el.x2, el.y2].every(Number.isFinite) &&
      composerNum(el.x1, -20, pageW + 20) && composerNum(el.x2, -20, pageW + 20) &&
      composerNum(el.y1, -20, pageH + 20) && composerNum(el.y2, -20, pageH + 20) &&
      [undefined, "end", "both", "none"].includes(el.head) &&
      [undefined, "solid", "dash", "dot"].includes(el.dash);
  }
  if (el.kind === "polyline") {
    return Array.isArray(el.points) && el.points.length >= 2 && el.points.length <= 200 &&
      el.points.every(pt => Array.isArray(pt) && pt.length === 2 && composerNum(pt[0], -20, pageW + 20) && composerNum(pt[1], -20, pageH + 20)) &&
      [undefined, "end", "both", "none"].includes(el.head) &&
      [undefined, "solid", "dash", "dot"].includes(el.dash);
  }
  if (![el.x, el.y, el.w, el.h].every(Number.isFinite) || el.x < 0 || el.y < 0 || el.w < 12 || el.h < 12 || el.w > pageW + 0.001 || el.h > pageH + 0.001 || el.x + el.w > pageW + 0.001 || el.y + el.h > pageH + 0.001) return false;
  if (el.kind === "text") {
    return typeof el.text === "string" && el.text.length <= 500 &&
      (el.fontSize == null || composerNum(el.fontSize, 6, 96)) &&
      (el.padX == null || composerNum(el.padX, 0, 40)) &&
      (el.padY == null || composerNum(el.padY, 0, 40)) &&
      (el.align == null || ["left", "center", "right"].includes(el.align)) &&
      (el.rotation == null || composerNum(el.rotation, -180, 180));
  }
  if (el.kind === "colorbar") {
    const palOk = el.paletteId == null || (typeof scientificPalettes !== "undefined" ? Object.hasOwn(scientificPalettes, el.paletteId) : COMPOSER_PALETTE_IDS.includes(el.paletteId));
    const hasRange = el.min != null && el.max != null;
    return [undefined, "vertical", "horizontal"].includes(el.orientation) &&
      [undefined, "plane", "grid", "image"].includes(el.source) &&
      [undefined, null, "grav", "mag"].includes(el.channel) &&
      [undefined, "auto", "fixed", "sci"].includes(el.tickFormat) &&
      palOk &&
      (el.ticks == null || (Number.isInteger(el.ticks) && el.ticks >= 2 && el.ticks <= 15)) &&
      (el.barThickness == null || composerNum(el.barThickness, 6, 120)) &&
      (el.fontSize == null || composerNum(el.fontSize, 6, 36)) &&
      (el.min == null || Number.isFinite(el.min)) && (el.max == null || Number.isFinite(el.max)) &&
      (!hasRange || el.max > el.min) &&
      (el.label == null || (typeof el.label === "string" && el.label.length <= 80)) &&
      (el.unit == null || (typeof el.unit === "string" && el.unit.length <= 40)) &&
      (el.cbMode == null || ["none", "protanopia", "deuteranopia", "tritanopia", "grayscale"].includes(el.cbMode));
  }
  if (el.kind === "legend") {
    return [undefined, "vertical", "horizontal"].includes(el.layout) &&
      (el.columns == null || (Number.isInteger(el.columns) && el.columns >= 1 && el.columns <= 4)) &&
      (el.fontSize == null || composerNum(el.fontSize, 6, 36)) &&
      Array.isArray(el.items) && el.items.length <= 24 &&
      el.items.every(it => it && typeof it.label === "string" && it.label.length <= 80 &&
        (it.color == null || /^#[0-9a-fA-F]{6}$/.test(it.color)) &&
        (it.width == null || composerNum(it.width, 0, 12)) &&
        (it.visible == null || typeof it.visible === "boolean") &&
        [undefined, "circle", "square", "triangle", "none"].includes(it.marker) &&
        [undefined, "solid", "dash", "dot"].includes(it.dash));
  }
  return true;
}
function validateLayout(doc) {
  if (!doc || ![1, 2].includes(doc.version)) throw Error("模板格式或图框范围无效");
  if (doc.paper != null && !Object.hasOwn(COMPOSER_PAPERS, doc.paper)) throw Error("不支持的纸张规格");
  if (![undefined, "none", "km", "geo"].includes(doc.graticule)) throw Error("模板格网设置无效");
  const spec = composerPaperSpec(doc);
  if (!Array.isArray(doc.frames) || doc.frames.length < 1 || doc.frames.length > 20) throw Error("模板格式或图框范围无效");
  const seenIds = new Set();
  for (const f of doc.frames) {
    const ok = f && COMPOSER_FRAME_KINDS.includes(f.kind) &&
      [f.x, f.y, f.w, f.h].every(Number.isFinite) && f.x >= 0 && f.y >= 0 && f.w >= 45 && f.h >= 18 &&
      f.x + f.w <= spec.w + 0.001 && f.y + f.h <= spec.h + 0.001 &&
      typeof f.text === "string" && f.text.length <= 180;
    if (!ok) throw Error("模板格式或图框范围无效");
    if (f.id != null) { if (typeof f.id !== "string" || !f.id || seenIds.has(f.id)) throw Error("图框 ID 重复或无效"); seenIds.add(f.id); }
    if (f.plot != null) {
      const {channel,model,lines,legend,pens={}}=f.plot;
      if(typeof f.plot!=="object"||![undefined,"grav","mag"].includes(channel)||
        [model,lines,legend].some(v=>v!==undefined&&typeof v!=="boolean")||
        !pens||typeof pens!=="object"||Object.keys(pens).length>100)throw Error("曲线设置无效");
      for(const [id,pen] of Object.entries(pens)){
        if(!/^(grav|mag)_(raw|forward|[0-9]+)$/.test(id)||!pen||!/^#[0-9a-f]{6}$/i.test(pen.color)||
           !composerNum(pen.width,.5,8)||!Array.isArray(pen.dash)||pen.dash.length>6||
           !pen.dash.every(n=>composerNum(n,1,40)))throw Error("曲线样式无效");
      }
    }
    if (f.style != null) {
      const st = f.style;
      if (typeof st !== "object" || (st.fontSize != null && !composerNum(st.fontSize, 6, 96)) ||
        (st.color != null && !/^#[0-9a-fA-F]{6}$/.test(st.color)) ||
        (st.bg != null && st.bg !== "" && !/^#[0-9a-fA-F]{6}$/.test(st.bg)) ||
        (st.borderColor != null && !/^#[0-9a-fA-F]{6}$/.test(st.borderColor)) ||
        (st.borderWidth != null && !composerNum(st.borderWidth, 0, 12)) ||
        (st.rotation != null && !composerNum(st.rotation, -180, 180)) ||
        (st.align != null && !["left", "center", "right"].includes(st.align))) throw Error("图框文字样式无效");
    }
  }
  if (doc.elements != null) {
    if (!Array.isArray(doc.elements) || doc.elements.length > 100) throw Error("标注图元数量超限");
    for (const el of doc.elements) {
      if (!validateLayoutElement(el, spec.w, spec.h)) throw Error("标注图元参数无效：" + (el?.kind || "未知"));
      if (el.id != null) { if (seenIds.has(el.id)) throw Error("标注图元 ID 重复：" + el.id); seenIds.add(el.id); }
    }
  }
  return doc;
}

function composerBindRange(source, channel = null) {
  if (source === "plane" && p.plane?.values?.length) {
    const lim = composerArrLimits(p.plane.values);
    const peak = lim ? Math.max(Math.abs(lim[0]), Math.abs(lim[1])) || 1 : 1;
    return { min: -peak, max: peak, unit: p.plane.unit || "", label: p.plane.name || "平面场" };
  }
  if (source === "grid" && grid) {
    const k = channel && grid[channel] ? channel : (mode === "m" ? "mag" : "grav");
    const lim = composerArrLimits(grid[k] || []);
    const full = lim ? Math.max(Math.abs(lim[0]), Math.abs(lim[1])) || 1 : 1;
    const peak = typeof gridLimit === "function" ? gridLimit(k, full) : full;
    return { min: -peak, max: peak, unit: units[k], label: k === "mag" ? "磁异常 ΔT" : "重力异常 Δg" };
  }
  if (source === "image" && p.imaging?.cfg?.channels?.length) {
    const cfg = p.imaging.cfg;
    const k = channel && cfg.channels.includes(channel) ? channel : cfg.channels[0];
    const lim = composerArrLimits(p.imaging.values?.[k] || [], i => excluded(cfg, i));
    if (cfg.mvi) {
      const peak = lim ? Math.max(Math.abs(lim[0]), Math.abs(lim[1])) || 1 : 1;
      return { min: 0, max: peak, unit: "A/m", label: "磁化幅值" };
    }
    const peak = lim ? Math.max(Math.abs(lim[0]), Math.abs(lim[1])) || 1 : 1;
    return { min: -peak, max: peak, unit: k === "grav" ? "kg/m³" : cfg.kind === "M" ? "A/m" : "SI", label: k === "grav" ? "剩余密度" : "磁化物性" };
  }
  return { min: -1, max: 1, unit: "", label: "色标" };
}

function composerActiveDockPanel() {
  const tab = document.querySelector("#dock .dv-tab.dv-active-tab")?.textContent?.trim() || "";
  if (tab.includes("平面测网")) return "map";
  if (tab.includes("物性成像")) return "imaging";
  if (tab.includes("联合剖面")) return "profile";
  return "";
}

function composeFromCurrentView() {
  const dockPanel = composerActiveDockPanel();
  let preset = "profile";
  if (dockPanel === "map" && p.plane) preset = "plane";
  else if (dockPanel === "imaging" && p.imaging) preset = "image";
  else if (view === "grid") preset = "grid";
  if (preset === "grid" && !grid) {
    return getGrid().then(() => composeMap(preset)).catch(reportFailure);
  }
  return composeMap(preset);
}

function composeMap(preset = null) {
  const ns = "http://www.w3.org/2000/svg";
  const svgFont = '"Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", sans-serif';
  const uid = () => "ce_" + Math.random().toString(36).slice(2, 9);
  const node = (tag, attrs = {}, text = null) => {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    if (text != null) el.textContent = text;
    return el;
  };
  const dashStr = d => d === "dash" ? "8 5" : d === "dot" ? "2.5 4" : null;
  const rgba = (hex, a = 1) => {
    const h = composerHex(hex, "#ffffff");
    return `rgba(${parseInt(h.slice(1, 3), 16)},${parseInt(h.slice(3, 5), 16)},${parseInt(h.slice(5, 7), 16)},${composerClamp(Number(a) || 0, 0, 1)})`;
  };
  const frame = (kind, x, y, w, h, text = "", style = null) => ({
    id: uid(), kind, x, y, w, h, text,
    ...(style ? { style } : {})
  });
  const makeColorbar = (source = "grid", x = 742, y = 140, orient = "vertical", channel = null) => {
    const bound = composerBindRange(source, channel);
    return {
      id: uid(), kind: "colorbar", source,
      channel: channel || (source === "grid" ? (mode === "m" ? "mag" : "grav") : null),
      x, y, w: orient === "vertical" ? 124 : 360, h: orient === "vertical" ? 320 : 72,
      orientation: orient,
      paletteId: p.palette || "diverging-rdbu",
      cbMode: p.cbMode || "none",
      autoRange: true, min: bound.min, max: bound.max, reverse: false,
      ticks: 5, tickFormat: "auto", barThickness: 22,
      label: bound.label, unit: bound.unit, fontSize: 12, showFrame: true,
      visible: true, locked: false
    };
  };
  const makeDefaultLegendItems = () => {
    const list = [];
    if (p.obs?.grav || keys().includes("grav")) list.push({ key: "grav", label: "重力异常 Δg", color: "#c7102d", width: 2.2, dash: "solid", marker: "none", visible: true });
    if (p.obs?.mag || keys().includes("mag")) list.push({ key: "mag", label: "磁异常 ΔT", color: "#1266bc", width: 2.2, dash: "solid", marker: "none", visible: true });
    if (processed?.grav?.compatible || processed?.mag?.compatible) list.push({ key: "obs", label: "观测测点", color: "#24292f", width: 0, dash: "solid", marker: "circle", visible: true });
    return list.length ? list : [{ key: "s1", label: "曲线 1", color: "#1266bc", width: 2, dash: "solid", marker: "none", visible: true }];
  };
  const makeLegend = (x = 640, y = 112) => ({
    id: uid(), kind: "legend", x, y, w: 210, h: 96,
    layout: "vertical", columns: 1, fontSize: 13,
    bg: "#ffffff", bgAlpha: 0.94, borderColor: "#adb8c4", borderWidth: 1, radius: 2,
    items: makeDefaultLegendItems(),
    visible: true, locked: false
  });
  const cart=p.cartography||{},english=cart.lang==="en";
  function resizePaper(before,nextPaper){
    const oldSp = composerPaperSpec(before);
    const nextDoc = structuredClone(before);
    nextDoc.paper = nextPaper;
    const sp = composerPaperSpec(nextDoc);
    const sx = sp.w / oldSp.w, sy = sp.h / oldSp.h;
    for (const f of nextDoc.frames) {
      f.w = Math.max(45, Math.min(sp.w, Math.round(f.w * sx)));
      f.h = Math.max(18, Math.min(sp.h, Math.round(f.h * sy)));
      f.x = composerClamp(Math.round(f.x * sx), 0, Math.max(0, sp.w - f.w));
      f.y = composerClamp(Math.round(f.y * sy), 0, Math.max(0, sp.h - f.h));
    }
    for (const el of nextDoc.elements) {
      if (el.kind === "arrow") {
        el.x1 = composerClamp(el.x1 * sx, 0, sp.w); el.x2 = composerClamp(el.x2 * sx, 0, sp.w);
        el.y1 = composerClamp(el.y1 * sy, 0, sp.h); el.y2 = composerClamp(el.y2 * sy, 0, sp.h);
      } else if (el.kind === "polyline") {
        el.points = el.points.map(([x, y]) => [composerClamp(x * sx, 0, sp.w), composerClamp(y * sy, 0, sp.h)]);
      } else {
        el.w = Math.max(12, Math.min(sp.w, el.w));
        el.h = Math.max(12, Math.min(sp.h, el.h));
        el.x = composerClamp(el.x * sx, 0, Math.max(0, sp.w - el.w));
        el.y = composerClamp(el.y * sy, 0, Math.max(0, sp.h - el.h));
      }
    }
    validateLayout(nextDoc);
    return nextDoc;
  }
  const defaults = (modePreset = preset) => {
    const baseFrames = [
      frame("text", 25, 20, 850, 56, (p.name || "工区") + "　" + (p.lineName || ""), { fontSize: 26, bold: true, italic: false, color: "#142436", align: "center", bg: "#ffffff", borderColor: "#334155", borderWidth: 1, rotation: 0 }),
      frame(modePreset || "profile", 25, 90, 850, modePreset ? 780 : 530),
    ];
    const elements = [];
    if (modePreset === "profile") {
      // The profile carries its own series legend.
      baseFrames.push(frame("text", 25, 890, 850, 290, "解释说明：" + (p.lineName || "") + " 重磁联合剖面正反演成果", { fontSize: 16, bold: false, italic: false, color: "#1e293b", align: "left", bg: "#f8fafc", borderColor: "#cbd5e1", borderWidth: 1, rotation: 0 }));
    } else if (modePreset === "grid" || modePreset === "plane" || modePreset === "image") {
      baseFrames[1].w = 708;
      elements.push(makeColorbar(modePreset, 746, 140, "vertical"));
      baseFrames.push(frame("text", 25, 890, 850, 290, "解释说明", { fontSize: 16, bold: false, italic: false, color: "#1e293b", align: "left", bg: "#f8fafc", borderColor: "#cbd5e1", borderWidth: 1, rotation: 0 }));
    } else {
      const lower = p.plane ? "plane" : p.imaging ? "image" : grid ? "grid" : "text";
      baseFrames.push(frame(lower, 25, 630, lower === "text" ? 850 : 708, 558, "解释说明"));
      if (lower !== "text") elements.push(makeColorbar(lower, 746, 660, "vertical"));
    }
    baseFrames.push(frame("text", 25, 1210, 850, 55, "编制　　　　　　　校核　　　　　　　日期　　　第 1 页", { fontSize: 14, bold: false, italic: false, color: "#334155", align: "center", bg: "#ffffff", borderColor: "#334155", borderWidth: 1, rotation: 0 }));
    if(english){
      for(const f of baseFrames)if(f.kind==="text"){
        if(f.text.startsWith("解释说明"))f.text="Interpretation";
        if(f.text.startsWith("编制"))f.text="Prepared by              Checked by              Date              Page 1";
      }
      for(const item of elements)if(item.kind==="legend")
        for(const entry of item.items)entry.label=({grav:"Gravity Δg",mag:"Magnetic ΔT",obs:"Observed"})[entry.key]||entry.label;
    }
    const note=cart.annotations?.[0]?.text;
    if(note){
      const target=baseFrames.find((f,i)=>f.kind==="text"&&i>0&&i<baseFrames.length-1);
      if(target)target.text=String(note).slice(0,180);
      else baseFrames.push(frame("text",25,1189,850,20,String(note).slice(0,180)));
    }
    const template={version:2,paper:"A4-P",graticule:"none",frames:baseFrames,
      elements:elements.filter(e=>e.kind==="legend"?cart.showLegend!==false:cart.showColorbar!==false)};
    if(cart.showColorbar===false)for(const f of baseFrames)if(f.w===708)f.w=850;
    return cart.paper&&cart.paper!=="A4-P"?resizePaper(template,cart.paper):template;
  };
  const ensureIds = d => {
    d.paper = d.paper || "A4-P";
    d.elements = Array.isArray(d.elements) ? d.elements : [];
    for (const f of d.frames) f.id = f.id || uid();
    for (const el of d.elements) el.id = el.id || uid();
    return d;
  };
  const frameNames = { profile: "剖面曲线", plane: "平面网格", grid: "全剖面", image: "当前成像", text: "文字 / 图签" };
  const elemNames = { text: "文字图注", colorbar: "色柱", legend: "图例", arrow: "箭头", rect: "矩形框", ellipse: "椭圆圈", polyline: "折线" };
  let doc = ensureIds(defaults(preset));
  let selectedIds = new Set([doc.frames[1]?.id || doc.frames[0].id]);
  let undoStack = [], redoStack = [], drag = null, guides = [], marquee = null, inlineFinish = null;
  let lastTap = null;
  const cache = new Map();

  if (typeof window.__composerCleanup === "function") {
    try { window.__composerCleanup(); } catch {}
  }
  dialog("图件排版", "", null, null, true);
  const dlg = $("dialog");
  dlg.style.width = "min(96vw, 1260px)";
  dlg.style.maxWidth = "96vw";
  const body = $("dialogBody");
  body.replaceChildren();
  const shell = document.createElement("div");
  shell.id = "composerStudio";

  const toolbar = document.createElement("div");
  toolbar.id = "composerToolbar";
  const editor = document.createElement("div");
  editor.id = "layoutEditor";
  editor.className = "studioV2";
  const stage = document.createElement("div");
  stage.id = "layoutStage";
  const page = node("svg", { id: "layoutPage", viewBox: "0 0 900 1300" });
  const inlineTa = document.createElement("textarea");
  inlineTa.id = "composerInline";
  inlineTa.hidden = true;
  inlineTa.spellcheck = false;
  // Keep viewport geometry off the SVG cloned for export.
  const sheet = document.createElement("div");
  sheet.id = "composerSheet";
  sheet.append(page);
  stage.append(sheet, inlineTa);
  const fields = document.createElement("div");
  fields.id = "layoutFields";
  editor.append(stage, fields);
  shell.append(toolbar, editor);
  body.append(shell);

  const show = e => { $("dialogError").textContent = e?.message || String(e); };
  const action = fn => () => { try { Promise.resolve(fn()).catch(show); } catch (e) { show(e); } };
  const spec = () => composerPaperSpec(doc);
  const allItems = () => [
    ...doc.frames.map((item, idx) => ({ item, pool: "frames", idx })),
    ...doc.elements.map((item, idx) => ({ item, pool: "elements", idx }))
  ];
  const findEntry = id => allItems().find(e => e.item.id === id) || null;
  const selectedEntries = () => [...selectedIds].map(findEntry).filter(Boolean);
  const primaryEntry = () => selectedEntries().at(-1) || null;

  const pushUndo = () => {
    undoStack.push(clone(doc));
    if (undoStack.length > 40) undoStack.shift();
    redoStack = [];
    syncToolbarState();
  };
  const doUndo = () => {
    if (!undoStack.length) return;
    redoStack.push(clone(doc));
    doc = ensureIds(undoStack.pop());
    selectedIds = new Set([...selectedIds].filter(id => findEntry(id)));
    cache.clear();
    render();
  };
  const doRedo = () => {
    if (!redoStack.length) return;
    undoStack.push(clone(doc));
    doc = ensureIds(redoStack.pop());
    selectedIds = new Set([...selectedIds].filter(id => findEntry(id)));
    cache.clear();
    render();
  };

  function getItemBox(item) {
    if (item.kind === "arrow") {
      const x = Math.min(item.x1, item.x2), y = Math.min(item.y1, item.y2);
      return { x, y, w: Math.max(8, Math.abs(item.x2 - item.x1)), h: Math.max(8, Math.abs(item.y2 - item.y1)) };
    }
    if (item.kind === "polyline") {
      const xs = item.points.map(p => p[0]), ys = item.points.map(p => p[1]);
      const x = Math.min(...xs), y = Math.min(...ys);
      return { x, y, w: Math.max(8, Math.max(...xs) - x), h: Math.max(8, Math.max(...ys) - y) };
    }
    return { x: item.x, y: item.y, w: item.w, h: item.h };
  }
  function shiftItem(item, dx, dy) {
    const sp = spec();
    if (item.kind === "arrow") {
      const minX = Math.min(item.x1, item.x2), maxX = Math.max(item.x1, item.x2);
      const minY = Math.min(item.y1, item.y2), maxY = Math.max(item.y1, item.y2);
      const cx = composerClamp(dx, -20 - minX, sp.w + 20 - maxX);
      const cy = composerClamp(dy, -20 - minY, sp.h + 20 - maxY);
      item.x1 += cx; item.x2 += cx; item.y1 += cy; item.y2 += cy;
    } else if (item.kind === "polyline") {
      const xs = item.points.map(pt => pt[0]), ys = item.points.map(pt => pt[1]);
      const cx = composerClamp(dx, -20 - Math.min(...xs), sp.w + 20 - Math.max(...xs));
      const cy = composerClamp(dy, -20 - Math.min(...ys), sp.h + 20 - Math.max(...ys));
      item.points = item.points.map(([x, y]) => [x + cx, y + cy]);
    } else {
      item.x = composerClamp(item.x + dx, 0, Math.max(0, sp.w - item.w));
      item.y = composerClamp(item.y + dy, 0, Math.max(0, sp.h - item.h));
    }
  }
  function expandGroupSelection(id, toggle) {
    const entry = findEntry(id);
    if (!entry) return;
    const gid = entry.item.groupId;
    const members = gid ? allItems().filter(e => e.item.groupId === gid).map(e => e.item.id) : [id];
    if (!toggle) { selectedIds = new Set(members); return; }
    const hasAll = members.every(m => selectedIds.has(m));
    for (const m of members) { if (hasAll) selectedIds.delete(m); else selectedIds.add(m); }
  }
  function alignSelected(modeAlign) {
    const entries = selectedEntries().filter(e => !e.item.locked);
    if (entries.length < 2) return;
    pushUndo();
    const boxes = entries.map(e => ({ e, b: getItemBox(e.item) }));
    const minX = Math.min(...boxes.map(o => o.b.x));
    const maxX = Math.max(...boxes.map(o => o.b.x + o.b.w));
    const minY = Math.min(...boxes.map(o => o.b.y));
    const maxY = Math.max(...boxes.map(o => o.b.y + o.b.h));
    const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
    if (modeAlign === "distH" && boxes.length >= 3) {
      boxes.sort((a, b) => a.b.x - b.b.x);
      const totalW = boxes.reduce((s, o) => s + o.b.w, 0);
      const gap = (maxX - minX - totalW) / (boxes.length - 1);
      let cx = minX;
      for (const o of boxes) { shiftItem(o.e.item, cx - o.b.x, 0); cx += o.b.w + gap; }
    } else if (modeAlign === "distV" && boxes.length >= 3) {
      boxes.sort((a, b) => a.b.y - b.b.y);
      const totalH = boxes.reduce((s, o) => s + o.b.h, 0);
      const gap = (maxY - minY - totalH) / (boxes.length - 1);
      let cy = minY;
      for (const o of boxes) { shiftItem(o.e.item, 0, cy - o.b.y); cy += o.b.h + gap; }
    } else {
      for (const { e, b } of boxes) {
        if (modeAlign === "left") shiftItem(e.item, minX - b.x, 0);
        else if (modeAlign === "centerX") shiftItem(e.item, midX - (b.x + b.w / 2), 0);
        else if (modeAlign === "right") shiftItem(e.item, maxX - (b.x + b.w), 0);
        else if (modeAlign === "top") shiftItem(e.item, 0, minY - b.y);
        else if (modeAlign === "centerY") shiftItem(e.item, 0, midY - (b.y + b.h / 2));
        else if (modeAlign === "bottom") shiftItem(e.item, 0, maxY - (b.y + b.h));
      }
    }
    render();
  }
  function groupSelected() {
    const entries = selectedEntries();
    if (entries.length < 2) return;
    pushUndo();
    const gid = "grp_" + uid();
    for (const e of entries) e.item.groupId = gid;
    render();
  }
  function ungroupSelected() {
    const entries = selectedEntries();
    if (!entries.some(e => e.item.groupId)) return;
    pushUndo();
    const gids = new Set(entries.map(e => e.item.groupId).filter(Boolean));
    for (const e of allItems()) if (gids.has(e.item.groupId)) delete e.item.groupId;
    render();
  }
  function duplicateSelected() {
    const entries = selectedEntries();
    if (!entries.length) return;
    pushUndo();
    const nextSel = new Set();
    const groupMap = new Map();
    for (const e of entries) {
      const copy = clone(e.item);
      copy.id = uid();
      copy.locked = false;
      if (copy.groupId) {
        if (!groupMap.has(copy.groupId)) groupMap.set(copy.groupId, "grp_" + uid());
        copy.groupId = groupMap.get(copy.groupId);
      }
      shiftItem(copy, 20, 20);
      if (e.pool === "frames") {
        if (doc.frames.length >= 20) { toast("主图框数量已达上限 (20)"); continue; }
        doc.frames.push(copy);
      } else {
        if (doc.elements.length >= 100) { toast("标注图元数量已达上限 (100)"); continue; }
        doc.elements.push(copy);
      }
      nextSel.add(copy.id);
    }
    if (nextSel.size) selectedIds = nextSel;
    render();
  }
  function deleteSelected() {
    const entries = selectedEntries();
    if (!entries.length) return;
    const frameRemove = entries.filter(e => e.pool === "frames").length;
    if (doc.frames.length - frameRemove < 1 && frameRemove > 0) throw Error("至少保留一个主图框");
    pushUndo();
    const removeIds = new Set(entries.map(e => e.item.id));
    doc.frames = doc.frames.filter(f => !removeIds.has(f.id));
    doc.elements = doc.elements.filter(el => !removeIds.has(el.id));
    // Clean orphaned single-member groupId tags.
    const counts = new Map();
    for (const en of allItems()) if (en.item.groupId) counts.set(en.item.groupId, (counts.get(en.item.groupId) || 0) + 1);
    for (const en of allItems()) if (en.item.groupId && counts.get(en.item.groupId) < 2) delete en.item.groupId;
    selectedIds = new Set(doc.frames[0] ? [doc.frames[0].id] : []);
    render();
  }
  function reorderSelected(dir) {
    const entry = primaryEntry();
    if (!entry) return;
    const list = entry.pool === "frames" ? doc.frames : doc.elements;
    const i = list.findIndex(x => x.id === entry.item.id);
    if (i < 0) return;
    pushUndo();
    if (dir === "top") list.push(...list.splice(i, 1));
    else if (dir === "bottom") list.unshift(...list.splice(i, 1));
    else if (dir === "up" && i < list.length - 1) [list[i], list[i + 1]] = [list[i + 1], list[i]];
    else if (dir === "down" && i > 0) [list[i], list[i - 1]] = [list[i - 1], list[i]];
    render();
  }
  function addElement(kind) {
    if (doc.elements.length >= 100) throw Error("每页最多 100 个可编辑图元");
    pushUndo();
    const sp = spec();
    const cx = sp.w / 2, cy = sp.h / 2;
    let el;
    if (kind === "text") {
      el = { id: uid(), kind: "text", text: "双击编辑图注", x: cx - 120, y: cy - 30, w: 240, h: 48, fontSize: 18, bold: false, italic: false, align: "center", color: "#142436", bg: "#fffdf3", borderColor: "#d9b96f", borderWidth: 1, padX: 8, padY: 4, rotation: 0, visible: true, locked: false };
    } else if (kind === "colorbar") {
      const src = p.plane ? "plane" : p.imaging ? "image" : grid ? "grid" : "plane";
      el = makeColorbar(src, Math.max(20, sp.w - 130), Math.max(90, cy - 160), "vertical");
    } else if (kind === "legend") {
      el = makeLegend(Math.max(20, sp.w - 245), 110);
    } else if (kind === "arrow") {
      el = { id: uid(), kind: "arrow", x1: cx - 90, y1: cy - 45, x2: cx + 30, y2: cy + 15, color: "#c7102d", width: 3, dash: "solid", head: "end", visible: true, locked: false };
    } else if (kind === "rect") {
      el = { id: uid(), kind: "rect", x: cx - 90, y: cy - 55, w: 180, h: 110, color: "#1266bc", width: 2.5, dash: "dash", fill: "#1266bc", fillAlpha: 0.08, radius: 4, visible: true, locked: false };
    } else if (kind === "ellipse") {
      el = { id: uid(), kind: "ellipse", x: cx - 80, y: cy - 50, w: 160, h: 100, color: "#c7102d", width: 2.5, dash: "solid", fill: "#c7102d", fillAlpha: 0.06, visible: true, locked: false };
    } else {
      el = { id: uid(), kind: "polyline", points: [[cx - 90, cy + 20], [cx - 20, cy - 30], [cx + 80, cy + 10]], color: "#0f766e", width: 2.5, dash: "solid", head: "end", visible: true, locked: false };
    }
    doc.elements.push(el);
    selectedIds = new Set([el.id]);
    render();
    if (kind === "text") openInline(el);
  }
  async function addFrame(kind) {
    if (doc.frames.length >= 20) throw Error("每页最多 20 个图框");
    if (kind === "grid") await getGrid();
    if (kind !== "text") graphic(kind);
    pushUndo();
    const f = frame(kind, 55, 110, Math.min(550, spec().w - 80), Math.min(380, spec().h - 140), kind === "text" ? "备注" : "");
    doc.frames.push(f);
    selectedIds = new Set([f.id]);
    render();
  }

  // Toolbar controls
  const tbBtn = (label, fn, title = "") => {
    const b = mkButton(label, action(fn));
    if (title) b.title = title;
    return b;
  };
  const paperSel = document.createElement("select");
  paperSel.title = "纸张规格";
  for (const [id, sp] of Object.entries(COMPOSER_PAPERS)) paperSel.add(new Option(sp.label, id));
  paperSel.onchange = action(() => {
    const nextPaper = paperSel.value;
    const old = doc.paper;
    if (nextPaper === old) return;
    const before = clone(doc);
    const nextDoc = resizePaper(before,nextPaper);
    undoStack.push(before);
    if (undoStack.length > 40) undoStack.shift();
    redoStack = [];
    doc = nextDoc;
    render();
  });
  const graticule = document.createElement("select");
  graticule.title = "平面图坐标格网";
  graticule.append(new Option("无格网", "none"), new Option("投影 km", "km"), new Option("WGS84", "geo"));
  graticule.onchange = action(() => {
    const old = doc.graticule;
    try { doc.graticule = graticule.value; cache.clear(); render(); }
    catch (e) { doc.graticule = old; cache.clear(); render(); throw e; }
  });
  const framePick = document.createElement("select");
  framePick.title = "新增图框类型";
  for (const [id, lb] of Object.entries(frameNames)) framePick.add(new Option("图框：" + lb, id));

  const undoBtn = tbBtn("撤销", doUndo, "Ctrl+Z");
  const redoBtn = tbBtn("重做", doRedo, "Ctrl+Y");
  const grpBtn = tbBtn("编组", groupSelected, "编组所选图元");
  const ungrpBtn = tbBtn("解组", ungroupSelected, "解除编组");
  const dupBtn = tbBtn("复制", duplicateSelected, "Ctrl+D");
  const delBtn = tbBtn("删除", deleteSelected, "Delete");
  const alignButtons = [
    ["左", "left"], ["中X", "centerX"], ["右", "right"],
    ["顶", "top"], ["中Y", "centerY"], ["底", "bottom"],
    ["等距X", "distH"], ["等距Y", "distV"]
  ].map(([lb, modeAl]) => tbBtn(lb, () => alignSelected(modeAl), "对齐/分布所选图元"));

  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = ".json";
  fileInput.hidden = true;
  fileInput.onchange = action(async () => {
    const f = fileInput.files[0];
    fileInput.value = "";
    if (!f) return;
    check(f.size < 262144, "模板文件过大");
    const next = ensureIds(validateLayout(JSON.parse(await f.text())));
    for (const item of next.frames) {
      if (item.kind === "grid") await getGrid();
      if (item.kind !== "text") graphic(item.kind);
    }
    pushUndo();
    doc = next;
    selectedIds = new Set([doc.frames[0].id]);
    cache.clear();
    render();
    toast("已载入出图模板");
  });

  const exportPngFromComposer = async (chart=null) => {
    const dpi = p.dpi || 300;
    const sp = spec();
    const scale = dpi / 100;
    const svgText = new XMLSerializer().serializeToString(chart||clean());
    const dataUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgText);
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(Error("SVG 转 PNG 失败")); img.src = dataUrl; });
    const canvas = document.createElement("canvas");
    let pngData;
    try {
      canvas.width = Math.round(chart?sp.mmW*dpi/25.4:sp.w*scale);
      canvas.height = Math.round(chart?canvas.width*chart.viewBox.baseVal.height/chart.viewBox.baseVal.width:sp.h*scale);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      pngData = pngWithResolution(canvas, dpi);
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
    await exportText("综合图件", pngData, "png");
  };

  const tokenText = (txt, lineObj, pageNo) => String(txt || "")
    .replaceAll("{工区}", () => lineObj.name || p.name)
    .replaceAll("{测线}", () => lineObj.lineName || "")
    .replaceAll("{页码}", String(pageNo));

  async function printSheets(name){
    const id=doc.paper||"A4-P",paper=PAPER_SIZES[id];
    if(!paper)throw Error("无效纸张");
    const style=document.createElement("style");
    style.textContent="@page{size:"+paper.wMm+"mm "+paper.hMm+"mm;margin:"+paper.marginMm+"mm}"+
      "@media print{#paper>svg.composedSheet{width:"+spec().mmW+"mm;height:"+spec().mmH+"mm;max-height:none;margin:0 auto;display:block;break-inside:avoid}}";
    document.head.append(style);
    try{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      await exportText(name,"","pdf",id);
    }finally{style.remove();}
  }
  const row1 = document.createElement("div"); row1.className = "ctb-row";
  row1.append(
    paperSel, graticule, framePick, tbBtn("＋图框", () => addFrame(framePick.value)),
    tbBtn("＋文字", () => addElement("text")),
    tbBtn("＋色柱", () => addElement("colorbar")),
    tbBtn("＋图例", () => addElement("legend")),
    tbBtn("＋箭头", () => addElement("arrow")),
    tbBtn("＋矩形", () => addElement("rect")),
    tbBtn("＋椭圆", () => addElement("ellipse")),
    tbBtn("＋折线", () => addElement("polyline"))
  );
  const row2 = document.createElement("div"); row2.className = "ctb-row";
  row2.append(
    undoBtn, redoBtn, grpBtn, ungrpBtn, dupBtn, delBtn,
    tbBtn("置顶", () => reorderSelected("top")), tbBtn("上移", () => reorderSelected("up")),
    tbBtn("下移", () => reorderSelected("down")), tbBtn("置底", () => reorderSelected("bottom")),
    ...alignButtons,
    fileInput,
    tbBtn("默认", () => { pushUndo(); doc = ensureIds(defaults(preset)); selectedIds = new Set([doc.frames[1]?.id || doc.frames[0].id]); cache.clear(); render(); }),
    tbBtn("载入模板", () => fileInput.click()),
    tbBtn("存模板", () => exportText("layout.gmlayout", JSON.stringify(doc, null, 2), "json")),
    tbBtn("导出 SVG", () => exportText("综合图件", new XMLSerializer().serializeToString(clean()), "svg")),
    tbBtn("导出 PNG", exportPngFromComposer),
    tbBtn("导出 PDF", async () => {
      $("paper").replaceChildren(clean());
      try {
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        await printSheets("综合图件");
      } finally { $("paper").replaceChildren(); }
    }),
    tbBtn("多测线 PDF", async () => {
      const lines = [p, ...p.lines];
      check(lines.length >= 2, "请先添加其他测线");
      check(!doc.frames.some(f => f.kind === "grid"), "全剖面依赖单线网格缓存，请改用剖面曲线图框");
      check(!comparing(), "请先结束成像左右对照");
      const pages = [], saved = { p, extent, profile, processed, ref, domain, bodySel: selected, customLimits, displayLayer, single: visible.single, doc };
      try {
        domain = ref = null; visible.single = false; displayLayer = false;
        for (const [i, line] of lines.entries()) {
          p = line; extent = [p.terrain[0][0], p.terrain.at(-1)[0]];
          customLimits = p.colorLimits || {}; selected = 0; processed = processData(p); computeProfile();
          doc = clone(saved.doc);
          for (const item of doc.frames) if (item.kind === "text") {
            let t = item.text;
            if (saved.p.lineName && t.includes(saved.p.lineName)) t = t.replaceAll(saved.p.lineName, () => p.lineName || "");
            if (saved.p.name && t.includes(saved.p.name)) t = t.replaceAll(saved.p.name, () => p.name || "");
            t = t.replaceAll("第 1 页", "第 {页码} 页").replaceAll("Page 1", "Page {页码}");
            item.text = tokenText(t, p, i + 1).slice(0, 180);
          }
          for (const el of doc.elements) {
            if (el.kind === "text") el.text = tokenText(el.text, p, i + 1).slice(0, 500);
            if (el.kind === "colorbar" && el.autoRange) {
              const b = composerBindRange(el.source, el.channel);
              el.min = b.min; el.max = b.max;
              if (!el.unit) el.unit = b.unit;
            }
          }
          cache.clear(); render();
          const sheet = clean(), prefix = "sheet" + i + "_";
          for (const el of sheet.querySelectorAll("*")) {
            if (el.id) el.id = prefix + el.id;
            for (const attr of [...el.attributes]) {
              if (attr.value.includes("url(#")) el.setAttribute(attr.name, attr.value.replaceAll("url(#", "url(#" + prefix));
            }
          }
          pages.push(sheet);
        }
      } catch (e) { throw Error(p.lineName + "　" + e.message); }
      finally {
        ({ p, extent, profile, processed, ref, domain, customLimits, displayLayer, doc } = saved);
        selected = saved.bodySel; visible.single = saved.single; cache.clear(); render();
      }
      $("paper").replaceChildren(...pages);
      try {
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        await printSheets("多测线图册");
      } finally { $("paper").replaceChildren(); }
    })
  );
  toolbar.append(row1, row2);

  const en = document.documentElement.lang === "en";
  const tools = document.createElement("div"), percent = document.createElement("output");
  tools.id = "composerZoom";
  let zoom = 1, offsetX = 0, offsetY = 0, pan = null, hand = false;
  function viewport() {
    const {w,h} = spec(), width = stage.clientWidth, height = stage.clientHeight;
    if (width <= 24 || height <= 24) return;
    const ratio = Math.min((width-24)/w,(height-24)/h)*zoom;
    const dx = Math.max(0,(w*ratio-width)/2+12), dy = Math.max(Math.min(80,h*ratio/3),(h*ratio-height)/2+12);
    offsetX = composerClamp(offsetX,-dx,dx);
    offsetY = composerClamp(offsetY,-dy,dy);
    sheet.style.width = w*ratio+"px";
    sheet.style.height = h*ratio+"px";
    sheet.style.transform = "translate("+offsetX+"px,"+offsetY+"px)";
    percent.textContent = Math.round(zoom*100)+"%";
    smaller.disabled = zoom <= .25;
    larger.disabled = zoom >= 8;
  }
  function magnify(factor, event) {
    if (drag || pan || inlineFinish) return;
    const next = composerClamp(zoom*factor,.25,8);
    const r = stage.getBoundingClientRect();
    const x = event ? (event.clientX-r.left-r.width/2)*stage.offsetWidth/r.width : 0;
    const y = event ? (event.clientY-r.top-r.height/2)*stage.offsetHeight/r.height : 0;
    offsetX = x+(offsetX-x)*next/zoom;
    offsetY = y+(offsetY-y)*next/zoom;
    zoom = next;
    viewport();
  }
  function fitPage() {
    zoom = 1;
    offsetX = offsetY = 0;
    viewport();
  }
  const smaller = tbBtn("−",()=>magnify(.8),en?"Zoom out":"缩小");
  const larger = tbBtn("+",()=>magnify(1.25),en?"Zoom in":"放大");
  for (const b of [smaller,larger]) b.setAttribute("aria-label",b.title);
  const move = tbBtn(en?"Pan":"平移",()=>{
    hand = !hand;
    stage.classList.toggle("hand",hand);
    move.setAttribute("aria-pressed",String(hand));
  });
  move.setAttribute("aria-pressed","false");
  const hint = document.createElement("span");
  hint.textContent = en?"Wheel to scroll · Ctrl + wheel to zoom":"滚轮上下移动　Ctrl + 滚轮缩放";
  tools.append(smaller,percent,larger,tbBtn(en?"Fit page":"适合整页",fitPage),move,hint);
  editor.append(tools);
  stage.addEventListener("wheel",e=>{
    if (e.target===inlineTa || !e.deltaY) return;
    e.preventDefault();
    e.stopPropagation();
    const delta=e.deltaY*(e.deltaMode?16:1);
    if(e.ctrlKey) magnify(Math.exp(-composerClamp(delta,-160,160)*.0018),e);
    else if(!drag&&!pan&&!inlineFinish){
      offsetY-=delta;viewport();
    }
  },{passive:false});
  stage.addEventListener("pointerdown",e=>{
    if (e.target===inlineTa||drag||pan) return;
    if (e.button!==1 && !(e.button===0&&(hand||e.target===stage))) return;
    e.stopPropagation();e.preventDefault();
    inlineFinish?.(true);
    const r = stage.getBoundingClientRect();
    pan = {id:e.pointerId,x:e.clientX,y:e.clientY,sx:stage.offsetWidth/r.width,sy:stage.offsetHeight/r.height,offsetX,offsetY};
    stage.setPointerCapture(e.pointerId);
    stage.classList.add("panning");
  },true);
  stage.onpointermove = e=>{
    if (pan?.id!==e.pointerId) return;
    offsetX = pan.offsetX+(e.clientX-pan.x)*pan.sx;
    offsetY = pan.offsetY+(e.clientY-pan.y)*pan.sy;
    viewport();
  };
  stage.onlostpointercapture = e=>{
    if (pan?.id===e.pointerId) {pan=null;stage.classList.remove("panning");}
  };
  const observer = new ResizeObserver(viewport);
  observer.observe(stage);

  function syncToolbarState() {
    undoBtn.disabled = !undoStack.length;
    redoBtn.disabled = !redoStack.length;
    const entries = selectedEntries();
    const cnt = entries.length;
    const unlockedCnt = entries.filter(e => !e.item.locked).length;
    grpBtn.disabled = cnt < 2;
    ungrpBtn.disabled = !entries.some(e => e.item.groupId);
    dupBtn.disabled = cnt < 1;
    delBtn.disabled = cnt < 1;
    alignButtons.forEach((b, idx) => { b.disabled = idx >= 6 ? unlockedCnt < 3 : unlockedCnt < 2; });
    paperSel.value = doc.paper || "A4-P";
    graticule.value = doc.graticule || "none";
  }

  function drawGrid(svg, { L, T, W, H }, g, style) {
    const geo = style === "geo", crs = g.crs || p.crs;
    const x0 = g.x0, y0 = g.y0, dx = (g.nx - 1) * g.dx, dy = (g.ny - 1) * g.dy;
    const point = ([e, n]) => [L + (e - x0) * W / dx, T + H - (n - y0) * H / dy];
    let toGrid = ([x, y]) => [x / 1000, y / 1000], fromGrid = ([x, y]) => [1000 * x, 1000 * y];
    if (geo) {
      check(crs && !/本地|4326|4490|longlat/i.test(crs), "请先为网格设置受支持的米制投影坐标系");
      try {
        const prj = libs.proj4(crs, "EPSG:4326");
        toGrid = pt => prj.forward(pt); fromGrid = pt => prj.inverse(pt);
      } catch { throw Error("无法识别网格投影，请提供已注册 EPSG 或 PROJ 定义"); }
    }
    const corners = [[x0, y0], [x0 + dx, y0], [x0, y0 + dy], [x0 + dx, y0 + dy]].map(toGrid);
    check(corners.flat().every(Number.isFinite), "格网坐标变换失败");
    const bounds = [0, 1].map(k => limits(corners.map(pt => pt[k])));
    for (const k of [0, 1]) {
      const [a, b] = bounds[1 - k];
      for (const tick of ticks(...bounds[k], 6)) {
        let path = "", last = null, first = null;
        for (let j = 0; j <= 128; j++) {
          const v = a + (b - a) * j / 128;
          const [x, y] = point(fromGrid(k ? [v, tick] : [tick, v]));
          if (!(x >= L - 0.01 && x <= L + W + 0.01 && y >= T - 0.01 && y <= T + H + 0.01)) { last = null; continue; }
          path += (last ? "L" : "M") + x + " " + y; last = [x, y]; first ??= last;
        }
        if (!first) continue;
        svg.append(node("path", { d: path, stroke: "#222", "stroke-opacity": 0.58, "stroke-width": 1, "stroke-dasharray": "5 5", fill: "none" }));
        const pos = k ? first : last || first;
        svg.append(node("text", { x: Math.min(L + W - 72, Math.max(L + 5, pos[0] + 4)), y: Math.max(T + 16, Math.min(T + H - 5, pos[1] + 13)), fill: "black", "font-size": 13, "paint-order": "stroke", stroke: "white", "stroke-width": 3 }, Number(tick.toPrecision(9)) + (geo ? "°" : " km")));
      }
    }
  }
  const profileCache=new WeakMap();
  function graphic(k,frame) {
    if(k==="profile"&&frame){
      const signature=JSON.stringify([frame.plot,mode,linesOnly,displayLayer,visible.model]);
      const prev=profileCache.get(frame);
      if(prev?.signature===signature&&prev?.owner===p)return prev.svg;
      const series=[];
      const text=vector(k,{channel:frame.plot?.channel,model:frame.plot?.model,lines:frame.plot?.lines,legend:frame.plot?.legend,pens:frame.plot?.pens,trim:true,collect:(id,label,pen)=>series.push({id,label,pen})});
      const svg=new DOMParser().parseFromString(text,"image/svg+xml").documentElement;
      check(svg.localName==="svg","生成曲线失败");
      profileCache.set(frame,{signature,owner:p,svg,series});
      return svg;
    }
    if (k === "text") return null;
    if (cache.has(k)) return cache.get(k);
    let svg;
    if (k === "plane") {
      const g = p.plane; check(g, "请先网格化平面数据");
      const ctx = new libs.Context(1200, 900); ctx.vectorMap = true;ctx.cartography={...cart,showColorbar:false};
      const box = {}; paintPlane(ctx, g, 1200, 900, 0, false, fullPlane, box);
      svg = ctx.getSvg(); svg.setAttribute("viewBox", "0 0 1200 900");
      if (doc.graticule && doc.graticule !== "none") drawGrid(svg, box, g, doc.graticule);
      const px = box.W / ((g.nx - 1) * g.dx);
      const target = box.W * 0.2 / px, base = 10 ** Math.floor(Math.log10(target));
      const length = [1, 2, 5, 10].map(v => v * base).reduce((a, b) => Math.abs(a - target) < Math.abs(b - target) ? a : b);
      const x = box.L + 10, y = box.T + box.H - 42;
      if(cart.showScaleBar!==false)svg.append(node("rect", { x: x - 6, y: y - 29, width: Math.max(86, length * px + 14), height: 40, fill: "white", opacity: 0.91 }),
        node("text", { x, y: y - 8, "font-size": 16 }, Number(length.toPrecision(4)) + " m"),
        node("path", { d: "M" + x + " " + (y - 4) + "v8m0 -4h" + length * px + "m0 -4v8", stroke: "black", "stroke-width": 3, fill: "none" }));
      svg.append(node("text", { x: 1145, y: 98, "font-size": 22, "text-anchor": "middle" }, "N"),
        node("path", { d: "M1145 105l-12 40 12 -8 12 8Z", fill: "black" }));
    } else if (k === "image") {
      check(p.imaging, "请先完成物性成像");
      const w = comparing() ? 2100 : 1260, h = 94 + 390 * p.imaging.cfg.channels.length;
      const canvas = document.createElement("canvas"), ctx = surface(canvas, w, h, 2);
      ctx.fillStyle = "white"; ctx.fillRect(0, 0, w, h); drawImaging(null, ctx, w, h, true);
      svg = node("svg", { viewBox: "0 0 " + w + " " + h }); svg.append(node("image", { width: w, height: h, href: canvas.toDataURL() }));
    } else {
      if (k === "grid") requireGrid();
      svg = new DOMParser().parseFromString(vector(k), "image/svg+xml").documentElement;
    }
    check(svg.localName === "svg", "生成图件失败");
    cache.set(k, svg);
    return svg;
  }

  function formatTickVal(v, fmtMode) {
    if (!Number.isFinite(v)) return "";
    if (fmtMode === "fixed") return v.toFixed(2);
    if (fmtMode === "sci") return v.toExponential(2);
    if (Math.abs(v) >= 1e5 || (v !== 0 && Math.abs(v) < 1e-3)) return v.toExponential(2);
    return Number(v.toPrecision(4)).toString();
  }

  function renderRichText(boxG, text, w, h, style = {}) {
    const fs = composerClamp(Number(style.fontSize) || Math.min(28, h * 0.48), 6, 96);
    const lh = fs * 1.28;
    const lines = String(text || "").split(/\r?\n/);
    const padX = Number(style.padX ?? 8);
    const bg = style.bg ? composerHex(style.bg, "") : "";
    const bw = Number(style.borderWidth ?? 1);
    const bc = composerHex(style.borderColor, "#334155");
    if (bg || bw > 0) {
      boxG.append(node("rect", { width: w, height: h, fill: bg || "none", stroke: bw > 0 ? bc : "none", "stroke-width": bw }));
    }
    const align = style.align || "center";
    const anchor = align === "left" ? "start" : align === "right" ? "end" : "middle";
    const tx = align === "left" ? padX : align === "right" ? w - padX : w / 2;
    const startY = h / 2 - ((lines.length - 1) * lh) / 2;
    const tg = node("g", style.rotation ? { transform: `rotate(${style.rotation} ${w / 2} ${h / 2})` } : {});
    lines.forEach((ln, idx) => {
      const t = node("text", {
        x: tx, y: startY + idx * lh,
        "dominant-baseline": "central", "text-anchor": anchor,
        "font-size": fs, "font-family": svgFont,
        "font-weight": style.bold ? "600" : "400",
        "font-style": style.italic ? "italic" : "normal",
        fill: composerHex(style.color, "#111a24")
      }, ln);
      tg.append(t);
    });
    boxG.append(tg);
  }

  function renderColorbarSvg(el, defs) {
    const g = node("g", { transform: `translate(${el.x} ${el.y})`, "data-item-id": el.id });
    const bound = el.autoRange ? composerBindRange(el.source, el.channel) : { min: el.min, max: el.max };
    const lo = Number.isFinite(bound.min) ? bound.min : -1;
    const hi = Number.isFinite(bound.max) && bound.max > lo ? bound.max : lo + 1;
    const gradId = "cbgrad_" + el.id;
    let stops = (typeof getPaletteStops === "function" ? getPaletteStops(el.paletteId || "diverging-rdbu", false, el.cbMode || "none") : ["#173e78", "#ffffff", "#921d32"]).slice();
    if (el.reverse) stops.reverse();
    const orient = el.orientation || "vertical";
    const lg = node("linearGradient", orient === "vertical"
      ? { id: gradId, x1: 0, y1: 1, x2: 0, y2: 0 }
      : { id: gradId, x1: 0, y1: 0, x2: 1, y2: 0 });
    stops.forEach((col, i) => lg.append(node("stop", { offset: (i / Math.max(1, stops.length - 1) * 100).toFixed(1) + "%", "stop-color": col })));
    defs.append(lg);

    if (el.showFrame !== false) {
      g.append(node("rect", { width: el.w, height: el.h, fill: "#ffffff", "fill-opacity": 0.95, stroke: "#cbd5e1", "stroke-width": 1, rx: 2 }));
    }
    const baseFs = composerClamp(Number(el.fontSize) || 12, 8, 24);
    const thick = composerClamp(Number(el.barThickness) || 20, 8, orient === "vertical" ? Math.max(10, el.w - 42) : Math.max(10, el.h - 32));
    const nTicks = composerClamp(Number(el.ticks) || 5, 2, 15);
    const fullTitle = [el.label || "", el.unit ? `(${el.unit})` : ""].filter(Boolean).join(" ");
    const fitFs = fullTitle ? Math.min(baseFs, Math.max(8, (el.w - 10) / Math.max(1, fullTitle.length * 0.78))) : baseFs;
    if (orient === "vertical") {
      const bx = 10, by = fullTitle ? 28 : 14, bw = thick, bh = Math.max(24, el.h - by - 14);
      if (fullTitle) g.append(node("text", { x: el.w / 2, y: 15, "font-size": fitFs.toFixed(1), "font-weight": "600", "font-family": svgFont, fill: "#1e293b", "text-anchor": "middle", "dominant-baseline": "central" }, fullTitle));
      g.append(node("rect", { x: bx, y: by, width: bw, height: bh, fill: `url(#${gradId})`, stroke: "#334155", "stroke-width": 1 }));
      for (let i = 0; i < nTicks; i++) {
        const f = i / (nTicks - 1);
        const py = by + bh * (1 - f);
        const val = lo + (hi - lo) * f;
        g.append(node("line", { x1: bx + bw, y1: py, x2: bx + bw + 5, y2: py, stroke: "#334155", "stroke-width": 1 }));
        g.append(node("text", { x: bx + bw + 9, y: py, "font-size": Math.max(9, baseFs - 1), "font-family": svgFont, fill: "#1e293b", "text-anchor": "start", "dominant-baseline": "central" }, formatTickVal(val, el.tickFormat)));
      }
    } else {
      const bx = 16, by = fullTitle ? 24 : 10, bw = Math.max(30, el.w - 32), bh = thick;
      if (fullTitle) g.append(node("text", { x: el.w / 2, y: 12, "font-size": fitFs.toFixed(1), "font-weight": "600", "font-family": svgFont, fill: "#1e293b", "text-anchor": "middle", "dominant-baseline": "central" }, fullTitle));
      g.append(node("rect", { x: bx, y: by, width: bw, height: bh, fill: `url(#${gradId})`, stroke: "#334155", "stroke-width": 1 }));
      for (let i = 0; i < nTicks; i++) {
        const f = i / (nTicks - 1);
        const px = bx + bw * f;
        const val = lo + (hi - lo) * f;
        g.append(node("line", { x1: px, y1: by + bh, x2: px, y2: by + bh + 5, stroke: "#334155", "stroke-width": 1 }));
        g.append(node("text", { x: px, y: by + bh + 15, "font-size": Math.max(9, baseFs - 1), "font-family": svgFont, fill: "#1e293b", "text-anchor": "middle", "dominant-baseline": "central" }, formatTickVal(val, el.tickFormat)));
      }
    }
    return g;
  }

  function renderLegendSvg(el) {
    const g = node("g", { transform: `translate(${el.x} ${el.y})`, "data-item-id": el.id });
    g.append(node("rect", {
      width: el.w, height: el.h, rx: Number(el.radius) || 0,
      fill: composerHex(el.bg, "#ffffff"), "fill-opacity": composerClamp(Number(el.bgAlpha ?? 0.94), 0, 1),
      stroke: (Number(el.borderWidth) ?? 1) > 0 ? composerHex(el.borderColor, "#adb8c4") : "none",
      "stroke-width": Number(el.borderWidth) ?? 1
    }));
    const items = (el.items || []).filter(it => it.visible !== false);
    const cols = el.layout === "horizontal" ? Math.max(1, items.length) : composerClamp(Number(el.columns) || 1, 1, 4);
    const rows = Math.max(1, Math.ceil(items.length / cols));
    const cellW = (el.w - 18) / cols;
    const cellH = (el.h - 14) / rows;
    const fs = composerClamp(Number(el.fontSize) || 13, 8, 28);
    items.forEach((it, idx) => {
      const col = idx % cols, row = Math.floor(idx / cols);
      const x0 = 9 + col * cellW, cy = 7 + cellH * (row + 0.5);
      const ig = node("g", { "data-legend-idx": String(el.items.indexOf(it)) });
      const colHex = composerHex(it.color, "#1266bc");
      const da = dashStr(it.dash);
      const la = { x1: x0, y1: cy, x2: x0 + 26, y2: cy, stroke: colHex, "stroke-width": Number(it.width ?? 2) };
      if (da) la["stroke-dasharray"] = da;
      ig.append(node("line", la));
      if (it.marker === "circle") ig.append(node("circle", { cx: x0 + 13, cy, r: 3.1, fill: colHex }));
      else if (it.marker === "square") ig.append(node("rect", { x: x0 + 9.8, y: cy - 3.2, width: 6.4, height: 6.4, fill: colHex }));
      else if (it.marker === "triangle") ig.append(node("polygon", { points: `${(x0 + 13).toFixed(2)},${(cy - 4).toFixed(2)} ${(x0 + 9.2).toFixed(2)},${(cy + 3.2).toFixed(2)} ${(x0 + 16.8).toFixed(2)},${(cy + 3.2).toFixed(2)}`, fill: colHex }));
      ig.append(node("text", { x: x0 + 33, y: cy, "font-size": fs, "font-family": svgFont, fill: "#1f2933", "dominant-baseline": "central", "text-anchor": "start" }, it.label));
      ig.append(node("rect", { x: x0, y: cy - cellH / 2, width: cellW, height: cellH, fill: "#000000", "fill-opacity": 0, "data-hit": 1 }));
      g.append(ig);
    });
    return g;
  }

  function renderElementSvg(el, defs, interactive = false) {
    if (el.visible === false) return null;
    if (el.kind === "colorbar") return renderColorbarSvg(el, defs);
    if (el.kind === "legend") return renderLegendSvg(el);
    if (el.kind === "text") {
      const g = node("g", { transform: `translate(${el.x} ${el.y})`, "data-item-id": el.id });
      renderRichText(g, el.text, el.w, el.h, el);
      return g;
    }
    const g = node("g", { "data-item-id": el.id });
    const col = composerHex(el.color, "#c7102d");
    const lw = Number(el.width ?? 2.2);
    const da = dashStr(el.dash);
    const dashAttr = da ? { "stroke-dasharray": da } : {};
    const headPoly = (fx, fy, tx, ty) => {
      const sz = Math.max(10, lw * 4.2);
      const ang = Math.atan2(ty - fy, tx - fx);
      return node("polygon", {
        points: `${tx.toFixed(2)},${ty.toFixed(2)} ${(tx - sz * Math.cos(ang - 0.42)).toFixed(2)},${(ty - sz * Math.sin(ang - 0.42)).toFixed(2)} ${(tx - sz * Math.cos(ang + 0.42)).toFixed(2)},${(ty - sz * Math.sin(ang + 0.42)).toFixed(2)}`,
        fill: col
      });
    };
    if (el.kind === "arrow") {
      if (interactive) g.append(node("line", { x1: el.x1, y1: el.y1, x2: el.x2, y2: el.y2, stroke: "#000000", "stroke-opacity": 0, "stroke-width": Math.max(16, lw + 12), "data-hit": 1 }));
      g.append(node("line", { x1: el.x1, y1: el.y1, x2: el.x2, y2: el.y2, stroke: col, "stroke-width": lw, ...dashAttr }));
      if (el.head === "end" || el.head === "both") g.append(headPoly(el.x1, el.y1, el.x2, el.y2));
      if (el.head === "both") g.append(headPoly(el.x2, el.y2, el.x1, el.y1));
    } else if (el.kind === "polyline") {
      const d = el.points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`).join(" ");
      if (interactive) g.append(node("path", { d, fill: "none", stroke: "#000000", "stroke-opacity": 0, "stroke-width": Math.max(14, lw + 10), "data-hit": 1 }));
      g.append(node("path", { d, fill: "none", stroke: col, "stroke-width": lw, ...dashAttr }));
      const n = el.points.length;
      if ((el.head === "end" || el.head === "both") && n >= 2) g.append(headPoly(el.points[n - 2][0], el.points[n - 2][1], el.points[n - 1][0], el.points[n - 1][1]));
      if (el.head === "both" && n >= 2) g.append(headPoly(el.points[1][0], el.points[1][1], el.points[0][0], el.points[0][1]));
    } else if (el.kind === "rect") {
      const hasFill = el.fill && (el.fillAlpha || 0) > 0;
      g.append(node("rect", {
        x: el.x, y: el.y, width: el.w, height: el.h, rx: Number(el.radius) || 0,
        fill: hasFill ? composerHex(el.fill, "#1266bc") : (interactive ? "#000000" : "none"),
        ...(hasFill ? { "fill-opacity": composerClamp(Number(el.fillAlpha), 0, 1) } : interactive ? { "fill-opacity": 0 } : {}),
        stroke: lw > 0 ? col : "none", "stroke-width": lw, ...dashAttr
      }));
    } else if (el.kind === "ellipse") {
      const hasFill = el.fill && (el.fillAlpha || 0) > 0;
      g.append(node("ellipse", {
        cx: el.x + el.w / 2, cy: el.y + el.h / 2, rx: Math.max(1, el.w / 2), ry: Math.max(1, el.h / 2),
        fill: hasFill ? composerHex(el.fill, "#c7102d") : (interactive ? "#000000" : "none"),
        ...(hasFill ? { "fill-opacity": composerClamp(Number(el.fillAlpha), 0, 1) } : interactive ? { "fill-opacity": 0 } : {}),
        stroke: lw > 0 ? col : "none", "stroke-width": lw, ...dashAttr
      }));
    }
    return g;
  }

  function renderHandles(svg) {
    for (const gd of guides) {
      svg.append(node("path", { d: gd, stroke: "#147fd6", "stroke-width": 1.6, "stroke-dasharray": "7 5", "data-handle": 1 }));
    }
    if (marquee) {
      svg.append(node("rect", { x: marquee.x, y: marquee.y, width: marquee.w, height: marquee.h, fill: "rgba(27,77,92,0.12)", stroke: "#1b4d5c", "stroke-width": 1.4, "stroke-dasharray": "5 4", "data-handle": 1 }));
    }
    const entries = selectedEntries();
    for (const e of entries) {
      const it = e.item;
      if (it.kind === "arrow") {
        for (const [hName, cx, cy] of [["start", it.x1, it.y1], ["end", it.x2, it.y2]]) {
          svg.append(node("circle", { cx, cy, r: 7, fill: "#fff", stroke: "#1b4d5c", "stroke-width": 2.2, "data-handle": hName, "data-owner": it.id, style: "cursor:grab" }));
        }
        continue;
      }
      if (it.kind === "polyline") {
        it.points.forEach(([px, py], idx) => {
          svg.append(node("circle", { cx: px, cy: py, r: 6.5, fill: "#fff", stroke: "#1b4d5c", "stroke-width": 2, "data-handle": "pt:" + idx, "data-owner": it.id, style: "cursor:grab" }));
        });
        continue;
      }
      const b = getItemBox(it);
      svg.append(node("rect", { x: b.x, y: b.y, width: b.w, height: b.h, fill: "none", stroke: it.locked ? "#9c6a1a" : "#1b4d5c", "stroke-width": 2.2, "stroke-dasharray": it.groupId ? "6 3" : "none", "data-handle": 1 }));
      if (entries.length === 1 && !it.locked) {
        const pts = [
          ["nw", b.x, b.y, "nwse-resize"], ["n", b.x + b.w / 2, b.y, "ns-resize"], ["ne", b.x + b.w, b.y, "nesw-resize"],
          ["e", b.x + b.w, b.y + b.h / 2, "ew-resize"], ["se", b.x + b.w, b.y + b.h, "nwse-resize"],
          ["s", b.x + b.w / 2, b.y + b.h, "ns-resize"], ["sw", b.x, b.y + b.h, "nesw-resize"], ["w", b.x, b.y + b.h / 2, "ew-resize"]
        ];
        for (const [nm, hx, hy, cur] of pts) {
          svg.append(node("rect", { x: hx - 6, y: hy - 6, width: 12, height: 12, fill: "#fff", stroke: "#1b4d5c", "stroke-width": 1.8, "data-handle": nm, "data-owner": it.id, style: `cursor:${cur}` }));
        }
      }
    }
  }

  function clean() {
    validateLayout(doc);
    const sp = spec();
    const out = page.cloneNode(true);
    out.removeAttribute("id");
    out.setAttribute("xmlns", ns);
    out.setAttribute("class", "composedSheet");
    out.setAttribute("viewBox", `0 0 ${sp.w} ${sp.h}`);
    out.setAttribute("width", sp.mmW + "mm");
    out.setAttribute("height", sp.mmH + "mm");
    out.querySelectorAll("[data-handle], [data-hit]").forEach(el => el.remove());
    return out;
  }

  function addProp(label, controls) {
    const lb = document.createElement("label");
    if (Array.isArray(controls)) {
      lb.className = "wide";
      const sp = document.createElement("span");
      sp.textContent = label;
      const wrap = document.createElement("div");
      wrap.className = "cf-inline";
      wrap.append(...controls);
      lb.append(sp, wrap);
    } else {
      lb.append(label, controls);
    }
    fields.append(lb);
    return lb;
  }
  function mkNumIn(val, min, max, step, onChange) {
    const inp = document.createElement("input");
    inp.type = "number";
    inp.step = String(step);
    inp.value = String(Number.isFinite(Number(val)) ? +Number(val).toFixed(4) : 0);
    inp.onchange = () => {
      const n = Number(inp.value);
      if (Number.isFinite(n)) { pushUndo(); onChange(composerClamp(n, min, max)); render(); }
    };
    return inp;
  }
  function mkColorIn(val, onChange) {
    const inp = document.createElement("input");
    inp.type = "color";
    inp.value = composerHex(val, "#1266bc");
    inp.onchange = () => { pushUndo(); onChange(inp.value); render(); };
    return inp;
  }
  function mkSelIn(opts, val, onChange, skipAutoUndo = false) {
    const sel = document.createElement("select");
    for (const [v, t] of opts) sel.add(new Option(t, v));
    sel.value = val;
    sel.onchange = action(async () => {
      const nextVal = sel.value;
      if (!skipAutoUndo) pushUndo();
      try {
        await onChange(nextVal);
        if (dlg.open && $("composerStudio")) render();
      } catch (e) {
        sel.value = val;
        throw e;
      }
    });
    return sel;
  }

  let activePen="";
  function profileControls(frame){
    const cfg=frame.plot||{};
    const set=patch=>{frame.plot={...cfg,...patch};};
    const group=reportElement(fields,"div",en?"Profile appearance":"曲线与图例","wide cf-title");
    group.dataset.plot="true";
    const choice=mkSelIn([["current","当前剖面"],["curves","仅异常曲线"],["grav","仅重力曲线"],["mag","仅磁力曲线"]],
      cfg.channel||(cfg.model===false?"curves":"current"),v=>set({channel:["grav","mag"].includes(v)?v:undefined,model:v==="current"?undefined:false}));
    choice.id="plotScope";
    addProp("图框范围",choice);
    addProp("绘图方式",mkSelIn([["line","仅曲线"],["fill","填色曲线"]],(cfg.lines??linesOnly)?"line":"fill",v=>set({lines:v==="line"})));
    const chart=graphic("profile",frame);
    const series=profileCache.get(frame).series;
    const selected=series.find(s=>s.id===activePen)||series[0];
    if(!selected)return;
    const {id,pen}=selected;
    const edit=patch=>set({pens:{...cfg.pens,[id]:{...pen,...patch}}});
    addProp("编辑曲线",[mkSelIn(series.map(s=>[s.id,s.label]),id,v=>{activePen=v;},true)]);
    const patterns=[["","实线"],["9,3","长虚线"],["4,3","短虚线"],["2,3","点线"],["9,3,2,3","点划线"]];
    addProp("线型",mkSelIn(patterns,pen.dash.join(","),v=>edit({dash:v?v.split(",").map(Number):[]})));
    addProp("线宽 / px",mkNumIn(pen.width,.5,8,.25,v=>edit({width:v})));
    const color=mkColorIn(pen.color,v=>edit({color:v}));
    const hex=document.createElement("input");
    hex.type="text";hex.value=pen.color;hex.maxLength=7;
    hex.onchange=action(()=>{
      check(/^#[0-9a-f]{6}$/i.test(hex.value),"请输入十六进制颜色，例如 #205B86");
      pushUndo();edit({color:hex.value});render();
    });
    addProp("线条颜色",[color,hex]);
    const picker=reportElement(fields,"div","","wide plotPicker");
    const wheel=reportElement(picker,"div","","plotWheel");
    wheel.title="点击或拖动选择色相与饱和度";
    const box=reportElement(picker,"div","");
    reportElement(box,"small","明度");
    const value=document.createElement("input");
    value.type="range";value.min=0;value.max=255;
    value.setAttribute("aria-label","明度");
    const rgb=pen.color.slice(1).match(/../g).map(s=>parseInt(s,16));
    value.value=Math.max(...rgb);
    let rgbUnit=rgb.map(n=>+value.value?n/value.value:1);
    box.append(value);
    function preview(){
      color.value=hex.value="#"+rgbUnit.map(n=>Math.round(n*value.value).toString(16).padStart(2,"0")).join("");
      wheel.style.filter="brightness("+value.value/255+")";
    }
    function pick(e){
      const r=wheel.getBoundingClientRect(),x=(e.clientX-r.left)/r.width-.5,y=(e.clientY-r.top)/r.height-.5;
      const h=(Math.atan2(x,-y)*3/Math.PI+6)%6,s=Math.min(1,2*Math.hypot(x,y));
      rgbUnit=[5,3,1].map(n=>{const k=(h+n)%6;return 1-s*Math.max(0,Math.min(k,4-k,1));});
      if(+value.value===0)value.value=255;
      preview();
    }
    wheel.onpointerdown=e=>{wheel.setPointerCapture(e.pointerId);pick(e);};
    wheel.onpointermove=e=>{if(wheel.hasPointerCapture(e.pointerId))pick(e);};
    wheel.onpointerup=e=>{pick(e);color.onchange();};
    value.oninput=preview;value.onchange=()=>color.onchange();
    preview();
    if(series.some(s=>s.id.endsWith("_raw"))&&series.length>1)addProp("自动图例",mkSelIn([["yes","显示"],["no","隐藏"]],cfg.legend===false?"no":"yes",v=>set({legend:v==="yes"})));
    fields.append(tbBtn("恢复线条样式",()=>{pushUndo();set({pens:{}});render();}));
    const save=reportElement(fields,"div","","wide cf-inline");
    save.append(tbBtn("单图 SVG",()=>exportText("剖面曲线",new XMLSerializer().serializeToString(chart),"svg")),
      tbBtn("单图 PNG",()=>exportPngFromComposer(chart)));
  }

  function renderInspector() {
    fields.replaceChildren();
    const entries = selectedEntries();
    if (entries.length > 1) {
      const info = document.createElement("div");
      info.className = "wide cf-title";
      info.textContent = `已选 ${entries.length} 个对象`;
      fields.append(info);
      const hint = document.createElement("small");
      hint.className = "wide";
      hint.textContent = "可使用上方工具栏对齐、等距分布、编组/解组或批量拖动。";
      fields.append(hint);
      return;
    }
    const entry = entries[0];
    if (!entry) {
      const hint = document.createElement("small");
      hint.className = "wide";
      hint.textContent = "单击选中图元，Shift+单击多选，空白处拖动框选；双击文字或图例项原地改字。";
      fields.append(hint);
      return;
    }
    const it = entry.item;
    const sp = spec();
    const hdr = document.createElement("div");
    hdr.className = "wide cf-title";
    hdr.textContent = (entry.pool === "frames" ? "图框：" + frameNames[it.kind] : elemNames[it.kind]) + (it.groupId ? "（已编组）" : "");
    fields.append(hdr);

    if (entry.pool === "frames") {
      addProp("内容类型", mkSelIn(Object.entries(frameNames), it.kind, async v => {
        if (v === "grid") await getGrid();
        if (!dlg.open || !$("composerStudio") || !findEntry(it.id)) return;
        if (v !== "text") graphic(v);
        pushUndo();
        it.kind = v;
      }, true));
    }
    if (it.kind !== "arrow" && it.kind !== "polyline") {
      const minWpx = entry.pool === "frames" ? 45 : 16;
      const minHpx = entry.pool === "frames" ? 18 : 16;
      addProp("左 / mm", mkNumIn(it.x / 5, 0, sp.mmW, 0.5, v => { it.x = composerClamp(v * 5, 0, sp.w - it.w); }));
      addProp("上 / mm", mkNumIn(it.y / 5, 0, sp.mmH, 0.5, v => { it.y = composerClamp(v * 5, 0, sp.h - it.h); }));
      addProp("宽 / mm", mkNumIn(it.w / 5, minWpx / 5, sp.mmW, 0.5, v => { it.w = composerClamp(v * 5, minWpx, sp.w - it.x); }));
      addProp("高 / mm", mkNumIn(it.h / 5, minHpx / 5, sp.mmH, 0.5, v => { it.h = composerClamp(v * 5, minHpx, sp.h - it.y); }));
    }

    if (it.kind === "text") {
      const styleObj = entry.pool === "frames" ? (it.style ||= { fontSize: 18, bold: false, italic: false, color: "#142436", align: "center", bg: "#ffffff", borderColor: "#334155", borderWidth: 1, rotation: 0 }) : it;
      const ta = document.createElement("textarea");
      ta.value = it.text;
      ta.maxLength = entry.pool === "frames" ? 180 : 500;
      ta.onchange = () => { pushUndo(); it.text = ta.value; render(); };
      addProp("文字内容（支持 {工区}/{测线}/{页码}）", ta).className = "wide";
      addProp("字号 / 颜色", [mkNumIn(styleObj.fontSize || 16, 6, 96, 1, v => { styleObj.fontSize = v; }), mkColorIn(styleObj.color || "#142436", v => { styleObj.color = v; })]);
      addProp("字形 / 对齐", [
        mkButton(styleObj.bold ? "粗体✓" : "粗体", () => { pushUndo(); styleObj.bold = !styleObj.bold; render(); }),
        mkButton(styleObj.italic ? "斜体✓" : "斜体", () => { pushUndo(); styleObj.italic = !styleObj.italic; render(); }),
        mkSelIn([["left", "左"], ["center", "中"], ["right", "右"]], styleObj.align || "center", v => { styleObj.align = v; })
      ]);
      const bgChk = document.createElement("input");
      bgChk.type = "checkbox";
      bgChk.checked = !!styleObj.bg;
      bgChk.onchange = () => { pushUndo(); styleObj.bg = bgChk.checked ? "#fff8e8" : ""; render(); };
      addProp("底色 / 边框 / 旋转", [bgChk, mkColorIn(styleObj.bg || "#fff8e8", v => { styleObj.bg = v; }), mkNumIn(styleObj.borderWidth || 0, 0, 6, 0.5, v => { styleObj.borderWidth = v; }), mkNumIn(styleObj.rotation || 0, -180, 180, 15, v => { styleObj.rotation = v; })]);
    } else if (it.kind === "colorbar") {
      addProp("方向", mkSelIn([["vertical", "竖排"], ["horizontal", "横排"]], it.orientation || "vertical", v => {
        if (it.orientation !== v) {
          const tmp = it.w; it.w = Math.min(it.h, sp.w); it.h = Math.min(tmp, sp.h);
          it.x = composerClamp(it.x, 0, Math.max(0, sp.w - it.w));
          it.y = composerClamp(it.y, 0, Math.max(0, sp.h - it.h));
          it.orientation = v;
        }
      }));
      addProp("绑定源", mkSelIn([["plane", "平面网格"], ["grid", "全剖面"], ["image", "物性成像"]], it.source || "plane", v => {
        it.source = v;
        if (it.autoRange) { const b = composerBindRange(v); it.min = b.min; it.max = b.max; it.label = b.label; it.unit = b.unit; }
      }));
      const palOpts = typeof scientificPalettes !== "undefined" ? Object.entries(scientificPalettes).map(([k, v]) => [k, v.label]) : [["diverging-rdbu", "红蓝发散"]];
      addProp("配色方案", mkSelIn(palOpts, it.paletteId || "diverging-rdbu", v => { it.paletteId = v; })).className = "wide";
      addProp("色盲预览", mkSelIn([["none", "正常"], ["protanopia", "红色盲"], ["deuteranopia", "绿色盲"], ["tritanopia", "蓝色盲"], ["grayscale","灰度"]], it.cbMode || "none", v => { it.cbMode = v; }));
      const autoChk = document.createElement("input");
      autoChk.type = "checkbox"; autoChk.checked = !!it.autoRange;
      autoChk.onchange = () => { pushUndo(); it.autoRange = autoChk.checked; if (it.autoRange) { const b = composerBindRange(it.source); it.min = b.min; it.max = b.max; } render(); };
      const revChk = document.createElement("input");
      revChk.type = "checkbox"; revChk.checked = !!it.reverse;
      revChk.onchange = () => { pushUndo(); it.reverse = revChk.checked; render(); };
      addProp("自动范围 / 反向", [autoChk, document.createTextNode("自动"), revChk, document.createTextNode("反向")]);
      addProp("最小值", mkNumIn(it.min, -1e9, 1e9, 0.1, v => {
        if (v >= it.max) throw Error("色标最小值须小于最大值");
        it.autoRange = false; it.min = v;
      }));
      addProp("最大值", mkNumIn(it.max, -1e9, 1e9, 0.1, v => {
        if (v <= it.min) throw Error("色标最大值须大于最小值");
        it.autoRange = false; it.max = v;
      }));
      addProp("刻度数 / 格式", [mkNumIn(it.ticks || 5, 2, 15, 1, v => { it.ticks = Math.round(v); }), mkSelIn([["auto", "自动"], ["fixed", "定点"], ["sci", "科学"]], it.tickFormat || "auto", v => { it.tickFormat = v; })]);
      addProp("条宽 / 字号", [mkNumIn(it.barThickness || 20, 8, 80, 1, v => { it.barThickness = v; }), mkNumIn(it.fontSize || 12, 8, 24, 1, v => { it.fontSize = v; })]);
      const lblIn = document.createElement("input"); lblIn.type = "text"; lblIn.value = it.label || ""; lblIn.onchange = () => { pushUndo(); it.label = lblIn.value; render(); };
      const unitIn = document.createElement("input"); unitIn.type = "text"; unitIn.value = it.unit || ""; unitIn.onchange = () => { pushUndo(); it.unit = unitIn.value; render(); };
      addProp("标题 / 单位", [lblIn, unitIn]);
    } else if (it.kind === "legend") {
      addProp("排列 / 列数", [mkSelIn([["vertical", "竖排"], ["horizontal", "横排"]], it.layout || "vertical", v => { it.layout = v; }), mkNumIn(it.columns || 1, 1, 4, 1, v => { it.columns = Math.round(v); })]);
      addProp("字号 / 透明", [mkNumIn(it.fontSize || 13, 8, 28, 1, v => { it.fontSize = v; }), mkNumIn(it.bgAlpha ?? 0.94, 0, 1, 0.05, v => { it.bgAlpha = v; })]);
      addProp("底色 / 边框", [mkColorIn(it.bg || "#ffffff", v => { it.bg = v; }), mkColorIn(it.borderColor || "#adb8c4", v => { it.borderColor = v; }), mkNumIn(it.borderWidth ?? 1, 0, 6, 0.5, v => { it.borderWidth = v; })]);
      const listWrap = document.createElement("div");
      listWrap.className = "wide cf-legend-list";
      (it.items || []).forEach((li, idx) => {
        const card = document.createElement("div");
        card.className = "cf-litem";
        const ck = document.createElement("input"); ck.type = "checkbox"; ck.checked = li.visible !== false;
        ck.onchange = () => { pushUndo(); li.visible = ck.checked; render(); };
        const txt = document.createElement("input"); txt.type = "text"; txt.value = li.label;
        txt.onchange = () => { pushUndo(); li.label = txt.value; render(); };
        const col = mkColorIn(li.color, v => { li.color = v; });
        const mk = mkSelIn([["none", "无线"], ["circle", "圆"], ["square", "方"], ["triangle", "三角"]], li.marker || "none", v => { li.marker = v; });
        const ds = mkSelIn([["solid", "实"], ["dash", "虚"], ["dot", "点"]], li.dash || "solid", v => { li.dash = v; });
        const rm = mkButton("×", () => { pushUndo(); it.items.splice(idx, 1); render(); });
        card.append(ck, txt, col, mk, ds, rm);
        listWrap.append(card);
      });
      listWrap.append(mkButton("＋ 添加图例项", () => {
        if (it.items.length >= 24) return;
        pushUndo();
        it.items.push({ key: uid(), label: "新条目", color: "#1266bc", width: 2, dash: "solid", marker: "none", visible: true });
        render();
      }));
      fields.append(listWrap);
    } else if (it.kind === "arrow" || it.kind === "polyline") {
      addProp("颜色 / 线宽", [mkColorIn(it.color, v => { it.color = v; }), mkNumIn(it.width ?? 2.2, 0.5, 12, 0.2, v => { it.width = v; })]);
      addProp("线型 / 箭头", [mkSelIn([["solid", "实线"], ["dash", "虚线"], ["dot", "点线"]], it.dash || "solid", v => { it.dash = v; }), mkSelIn([["end", "单箭头"], ["both", "双箭头"], ["none", "无"]], it.head || "end", v => { it.head = v; })]);
    } else if (it.kind === "rect" || it.kind === "ellipse") {
      addProp("描边 / 线宽", [mkColorIn(it.color, v => { it.color = v; }), mkNumIn(it.width ?? 2, 0, 12, 0.2, v => { it.width = v; })]);
      addProp("线型", mkSelIn([["solid", "实线"], ["dash", "虚线"], ["dot", "点线"]], it.dash || "solid", v => { it.dash = v; }));
      addProp("填充 / 透明", [mkColorIn(it.fill || "#1266bc", v => { it.fill = v; }), mkNumIn(it.fillAlpha ?? 0.08, 0, 0.95, 0.05, v => { it.fillAlpha = v; })]);
      if (it.kind === "rect") addProp("圆角", mkNumIn(it.radius || 0, 0, 60, 1, v => { it.radius = v; }));
    }
    if(it.kind==="profile")profileControls(it);
    const lockBtn = mkButton(it.locked ? "解除锁定" : "锁定位置", () => { pushUndo(); it.locked = !it.locked; render(); });
    lockBtn.className = "wide";
    fields.append(lockBtn);
  }

  function render() {
    $("dialogError").textContent = "";
    const sp = spec();
    page.setAttribute("viewBox", `0 0 ${sp.w} ${sp.h}`);
    if (sheet.dataset.paper !== (doc.paper || "A4-P")) {
      sheet.dataset.paper = doc.paper || "A4-P";
      fitPage();
    }
    const defs = node("defs");
    page.replaceChildren(defs, node("rect", { width: sp.w, height: sp.h, fill: "white" }), node("rect", { x: 10, y: 10, width: sp.w - 20, height: sp.h - 20, stroke: "#0f172a", "stroke-width": 1.2, fill: "none" }));
    doc.frames.forEach((f, i) => {
      const g = node("g", { transform: `translate(${f.x} ${f.y})`, "data-item-id": f.id });
      const content = node("svg", { width: f.w, height: f.h, overflow: "hidden" });
      content.style.width = f.w + "px"; content.style.height = f.h + "px";
      if (f.kind === "text") {
        renderRichText(content, f.text, f.w, f.h, f.style || { fontSize: Math.min(30, f.h * 0.52), align: "center", color: "#000000", bg: "#ffffff", borderColor: "#333333", borderWidth: 1 });
      } else {
        content.append(node("rect", { width: "100%", height: "100%", fill: "white", stroke: "#333" }));
        const nested = graphic(f.kind,f).cloneNode(true);
        nested.style.width = "100%"; nested.style.height = "100%"; nested.setAttribute("width", "100%"); nested.setAttribute("height", "100%");
        for (const el of nested.querySelectorAll("[id]")) el.id = "f" + i + "_" + el.id;
        for (const el of nested.querySelectorAll("*")) for (const attr of [...el.attributes]) {
          if (attr.value.includes("url(#")) el.setAttribute(attr.name, attr.value.replaceAll("url(#", "url(#f" + i + "_"));
        }
        content.append(nested);
      }
      g.append(content);
      page.append(g);
    });
    for (const el of doc.elements) {
      const g = renderElementSvg(el, defs, true);
      if (g) page.append(g);
    }
    renderHandles(page);
    renderInspector();
    syncToolbarState();
  }

  function openInline(item, legendIdx = null) {
    if (inlineFinish) inlineFinish(true);
    const stageRect = stage.getBoundingClientRect();
    const pgRect = page.getBoundingClientRect();
    const sp = spec();
    const sx = pgRect.width / sp.w, sy = pgRect.height / sp.h;
    const ox = pgRect.left - stageRect.left, oy = pgRect.top - stageRect.top;
    let initial, bx, by, bw, bh, fs, applyFn;
    if (legendIdx != null) {
      const li = item.items[legendIdx];
      if (!li) return;
      const visList = (item.items || []).filter(x => x.visible !== false);
      const visIdx = Math.max(0, visList.indexOf(li));
      const cols = item.layout === "horizontal" ? Math.max(1, visList.length) : composerClamp(Number(item.columns) || 1, 1, 4);
      const rows = Math.max(1, Math.ceil(visList.length / cols));
      const cellW = (item.w - 18) / cols, cellH = (item.h - 14) / rows;
      initial = li.label;
      bx = item.x + 36 + (visIdx % cols) * cellW;
      by = item.y + 7 + Math.floor(visIdx / cols) * cellH;
      bw = Math.max(110, cellW - 36); bh = Math.max(24, cellH); fs = item.fontSize || 13;
      inlineTa.maxLength = 80;
      applyFn = v => { if (v !== initial) { pushUndo(); li.label = v; } };
    } else if (item.kind === "colorbar") {
      initial = item.label || "";
      bx = item.x; by = item.y; bw = Math.max(120, item.w); bh = 32; fs = item.fontSize || 12;
      inlineTa.maxLength = 80;
      applyFn = v => { if (v !== initial) { pushUndo(); item.label = v; } };
    } else {
      initial = item.text || "";
      bx = item.x; by = item.y; bw = item.w; bh = Math.max(32, item.h); fs = (item.style?.fontSize || item.fontSize || 18);
      inlineTa.maxLength = findEntry(item.id)?.pool === "frames" ? 180 : 500;
      applyFn = v => { if (v !== initial) { pushUndo(); item.text = v; } };
    }
    inlineTa.style.left = composerClamp(ox + bx * sx, 4, Math.max(4, stageRect.width - 140)) + "px";
    inlineTa.style.top = composerClamp(oy + by * sy, 4, Math.max(4, stageRect.height - 40)) + "px";
    inlineTa.style.width = Math.max(120, Math.min(bw * sx, stageRect.width - 16)) + "px";
    inlineTa.style.height = Math.max(30, Math.min(bh * sy, stageRect.height - 16)) + "px";
    inlineTa.style.fontSize = Math.max(11, fs * sy) + "px";
    inlineTa.value = initial;
    inlineTa.hidden = false;
    let hasFocused = false;
    inlineTa.onfocus = () => { hasFocused = true; };
    requestAnimationFrame(() => { inlineTa.focus(); inlineTa.select(); });
    const done = commit => {
      if (!inlineFinish) return;
      inlineFinish = null;
      inlineTa.hidden = true;
      inlineTa.onblur = null;
      inlineTa.onfocus = null;
      inlineTa.onkeydown = null;
      if (commit) applyFn(inlineTa.value);
      render();
    };
    inlineFinish = done;
    inlineTa.onblur = () => { if (hasFocused) done(true); };
    inlineTa.onkeydown = e => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(false); }
      else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); done(true); }
    };
  }

  const position = e => new DOMPoint(e.clientX, e.clientY).matrixTransform(page.getScreenCTM().inverse());
  page.onpointerdown = e => {
    if (e.button !== 0 || pan) return;
    const pt = position(e);
    const hName = typeof e.target.dataset?.handle === "string" ? e.target.dataset.handle : null;
    if (hName && e.target.dataset?.owner) {
      const owner = findEntry(e.target.dataset.owner);
      if (!owner || owner.item.locked) return;
      pushUndo();
      drag = { kind: "handle", handle: hName, id: owner.item.id, start: pt, snapshot: clone(owner.item) };
      page.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    const legItem = e.target.closest?.("[data-legend-idx]");
    const hit = e.target.closest?.("[data-item-id]");
    if (!hit) {
      if (!e.shiftKey) selectedIds.clear();
      lastTap = null;
      drag = { kind: "marquee", start: pt };
      page.setPointerCapture(e.pointerId);
      render();
      e.preventDefault();
      return;
    }
    const id = hit.dataset.itemId;
    const legIdx = legItem ? Number(legItem.dataset.legendIdx) : null;
    const now = Date.now();
    const isDbl = lastTap && lastTap.id === id && lastTap.legIdx === legIdx && now - lastTap.t < 420 && Math.hypot(pt.x - lastTap.x, pt.y - lastTap.y) < 12;
    lastTap = isDbl ? null : { id, legIdx, t: now, x: pt.x, y: pt.y };
    if (e.shiftKey) expandGroupSelection(id, true);
    else if (!selectedIds.has(id)) expandGroupSelection(id, false);
    const entry = findEntry(id);
    if (isDbl && entry && !entry.item.locked && (entry.item.kind === "text" || entry.item.kind === "colorbar" || legIdx != null)) {
      openInline(entry.item, legIdx);
      e.preventDefault();
      return;
    }
    const movable = selectedEntries().filter(en => !en.item.locked);
    if (movable.length) {
      drag = { kind: "move", start: pt, snapshots: movable.map(en => ({ id: en.item.id, snap: clone(en.item) })), pushed: false };
      page.setPointerCapture(e.pointerId);
    } else {
      render();
    }
    e.preventDefault();
  };
  page.onpointermove = e => {
    if (!drag) return;
    const pt = position(e), sp = spec();
    if (drag.kind === "marquee") {
      marquee = { x: Math.min(drag.start.x, pt.x), y: Math.min(drag.start.y, pt.y), w: Math.abs(pt.x - drag.start.x), h: Math.abs(pt.y - drag.start.y) };
      render();
      return;
    }
    const dx = pt.x - drag.start.x, dy = pt.y - drag.start.y;
    guides = [];
    if (drag.kind === "move") {
      if (!drag.pushed && Math.hypot(dx, dy) > 2) { pushUndo(); drag.pushed = true; }
      let sdx = dx, sdy = dy;
      if (!e.altKey && drag.snapshots.length === 1 && drag.snapshots[0].snap.kind !== "arrow" && drag.snapshots[0].snap.kind !== "polyline") {
        const b = getItemBox(drag.snapshots[0].snap);
        const mx = sp.w / 2, my = sp.h / 2;
        if (Math.abs((b.x + dx + b.w / 2) - mx) <= 7) { sdx = mx - b.w / 2 - b.x; guides.push(`M${mx} 0V${sp.h}`); }
        if (Math.abs((b.y + dy + b.h / 2) - my) <= 7) { sdy = my - b.h / 2 - b.y; guides.push(`M0 ${my}H${sp.w}`); }
      }
      for (const { id, snap } of drag.snapshots) {
        const entry = findEntry(id);
        if (!entry) continue;
        Object.assign(entry.item, clone(snap));
        shiftItem(entry.item, sdx, sdy);
      }
    } else if (drag.kind === "handle") {
      const entry = findEntry(drag.id);
      if (!entry) return;
      const it = entry.item, sn = drag.snapshot;
      if (it.kind === "arrow") {
        if (drag.handle === "start") { it.x1 = composerClamp(pt.x, 0, sp.w); it.y1 = composerClamp(pt.y, 0, sp.h); }
        else { it.x2 = composerClamp(pt.x, 0, sp.w); it.y2 = composerClamp(pt.y, 0, sp.h); }
      } else if (it.kind === "polyline" && drag.handle.startsWith("pt:")) {
        const idx = Number(drag.handle.slice(3));
        if (it.points[idx]) it.points[idx] = [composerClamp(pt.x, 0, sp.w), composerClamp(pt.y, 0, sp.h)];
      } else {
        let x0 = sn.x, y0 = sn.y, x1 = sn.x + sn.w, y1 = sn.y + sn.h;
        const minW = entry.pool === "frames" ? 45 : it.kind === "colorbar" ? 64 : 16;
        const minH = entry.pool === "frames" ? 18 : it.kind === "colorbar" ? 48 : 16;
        if (drag.handle.includes("w")) x0 = composerClamp(pt.x, 0, x1 - minW);
        if (drag.handle.includes("e")) x1 = composerClamp(pt.x, x0 + minW, sp.w);
        if (drag.handle.includes("n")) y0 = composerClamp(pt.y, 0, y1 - minH);
        if (drag.handle.includes("s")) y1 = composerClamp(pt.y, y0 + minH, sp.h);
        it.x = x0; it.y = y0; it.w = x1 - x0; it.h = y1 - y0;
      }
    }
    render();
  };
  page.onpointerup = page.onpointercancel = e => {
    if (!drag) return;
    if (drag.kind === "marquee" && marquee && marquee.w > 6 && marquee.h > 6) {
      const m = marquee;
      for (const en of allItems()) {
        const b = getItemBox(en.item);
        const hit = b.x < m.x + m.w && b.x + b.w > m.x && b.y < m.y + m.h && b.y + b.h > m.y;
        if (hit) expandGroupSelection(en.item.id, true);
      }
    }
    drag = null; marquee = null; guides = [];
    try { page.releasePointerCapture(e.pointerId); } catch {}
    render();
  };

  const onKey = e => {
    if (!dlg.open || !$("composerStudio")) { document.removeEventListener("keydown", onKey, true); return; }
    const inInput = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName);
    if (inInput) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.stopPropagation(); if (e.shiftKey) doRedo(); else doUndo(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); e.stopPropagation(); doRedo(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") { e.preventDefault(); e.stopPropagation(); action(duplicateSelected)(); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); e.stopPropagation(); action(deleteSelected)(); }
    else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key) && selectedEntries().some(en => !en.item.locked)) {
      e.preventDefault(); e.stopPropagation();
      const step = e.shiftKey ? 10 : 5;
      const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
      const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
      pushUndo();
      for (const en of selectedEntries()) if (!en.item.locked) shiftItem(en.item, dx, dy);
      render();
    }
  };
  const cleanup = () => {
    document.removeEventListener("keydown", onKey, true);
    dlg.removeEventListener("close", cleanup);
    observer.disconnect();
    dlg.style.height = "";
    dlg.style.maxWidth = "";
    if (window.__composerCleanup === cleanup) window.__composerCleanup = null;
  };
  window.__composerCleanup = cleanup;
  dlg.addEventListener("close", cleanup);
  document.addEventListener("keydown", onKey, true);
  render();
}
if (typeof module !== "undefined") module.exports = { validateLayout, COMPOSER_PAPERS };
