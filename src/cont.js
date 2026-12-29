"use strict";

// The independent window uses the same spectral operator as the main view.
const libs={FFT:ContinuationFFT};
const range=(n,a,b)=>Array.from({length:n},(_,i)=>i===n-1?b:a+(b-a)*i/(n-1));
function check(ok,message){if(!ok)throw Error(message);}
(() => {
  const $ = id => document.getElementById(id);
  const native = window.chrome?.webview;
  const SVG_NS = "http://www.w3.org/2000/svg";
  const DOC_W = 1200;
  const DOC_H = 640;
  const FONT = '"Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", sans-serif';
  const SERIES_KEYS = ["raw", "up", "down"];
  const activeKeys = () => state.computed?.reference ? [...SERIES_KEYS,"reference"] : SERIES_KEYS;
  const referenceStyle=()=>({label:"参考场",customLabel:false,color:"#13866f",width:1.8,dash:"dash",marker:"none",visible:true});

  const uid = () => "el_" + Math.random().toString(36).slice(2, 9);
  const clone = obj => JSON.parse(JSON.stringify(obj));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const isHexColor = s => typeof s === "string" && /^#[0-9a-fA-F]{6}$/.test(s);

  function defaultAutoLabels(comp) {
    const dTxt = fmtNum(comp.dist, 6);
    const origin=comp.source==="processed"?"处理场":"原场";
    if(comp.surface==="fft")return {
      title:comp.label+origin+"与上、下延拓 "+dTxt+" m 对比（水平 FFT"+(comp.knownSurface?"":" 近似")+"）",
      xlabel:"测线距离 x (m)",ylabel:comp.label+" "+comp.symbol+" ("+comp.unit+")",
      items:{raw:origin,up:"上延 "+dTxt+" m",down:"下延 "+dTxt+" m"}
    };
    return {
      title: `${comp.label}${origin}与上、下延拓 ${dTxt} m 对比（相对原测点）`,
      xlabel: "测线距离 x (m)",
      ylabel: `${comp.label} ${comp.symbol} (${comp.unit})`,
      items: {
        raw: origin+"（沿地形）",
        up: `上延 ${dTxt} m（d - ${dTxt} m）`,
        down: `下延 ${dTxt} m（d + ${dTxt} m）`
      }
    };
  }

  function makeDefaultDoc(comp = null) {
    const labels = comp ? defaultAutoLabels(comp) : {
      title: "沿地形延拓对比（相对原测点）",
      xlabel: "测线距离 x (m)",
      ylabel: "异常场",
      items: { raw: "原场（沿地形）", up: "上延", down: "下延" }
    };
    return {
      version: 1,
      plot: { left: 96, top: 62, width: 1068, height: 500 },
      grid: { show: true, color: "#e6ebf0" },
      zeroLine: { show: true, color: "#8a94a0" },
      title: {
        id: "title", kind: "text", role: "title", autoBind: true,
        text: labels.title, x: 630, y: 31, fontSize: 19, bold: true, italic: false,
        color: "#111a24", align: "center", bg: "", borderColor: "#b8c3cf", borderWidth: 0,
        padX: 8, padY: 3, rotation: 0, visible: true, locked: false
      },
      xlabel: {
        id: "xlabel", kind: "text", role: "xlabel", autoBind: true,
        text: labels.xlabel, x: 630, y: 608, fontSize: 14.5, bold: false, italic: false,
        color: "#1f2933", align: "center", bg: "", borderColor: "#b8c3cf", borderWidth: 0,
        padX: 6, padY: 2, rotation: 0, visible: true, locked: false
      },
      ylabel: {
        id: "ylabel", kind: "text", role: "ylabel", autoBind: true,
        text: labels.ylabel, x: 26, y: 312, fontSize: 14.5, bold: false, italic: false,
        color: "#1f2933", align: "center", bg: "", borderColor: "#b8c3cf", borderWidth: 0,
        padX: 6, padY: 2, rotation: -90, visible: true, locked: false
      },
      legend: {
        id: "legend", kind: "legend", x: 938, y: 76, manualPos: false,
        layout: "vertical", fontSize: 13, bg: "#ffffff", bgAlpha: 0.94,
        borderColor: "#adb8c4", borderWidth: 1, radius: 2, visible: true, locked: false,
        items: {
          reference: referenceStyle(),
          raw: { label: labels.items.raw, customLabel: false, color: "#24292f", width: 1.9, dash: "solid", marker: "circle", visible: true },
          up: { label: labels.items.up, customLabel: false, color: "#1266bc", width: 1.9, dash: "solid", marker: "square", visible: true },
          down: { label: labels.items.down, customLabel: false, color: "#c7102d", width: 1.9, dash: "solid", marker: "triangle", visible: true }
        }
      },
      extras: []
    };
  }

  const state = {
    payload: null,
    channel: null,
    dist: 50,
    alpha: 0.0025,
    dpi: 300,
    computed: null,
    doc: makeDefaultDoc(null),
    mode: "view", // "view" | "edit"
    selectedId: null,
    undo: [],
    redo: [],
    view: null,
    fullView: null,
    drag: null, // view pan/zoom drag OR edit drag
    snapGuides: [],
    spaceDown: false,
    hoverIdx: null,
    workerAbort: null,
    toastTimer: null,
    inlineCommit: null,
    measureCtx: null
  };

  function post(msg) {
    if (native) native.postMessage(msg);
  }

  function toast(text, isErr = false) {
    clearTimeout(state.toastTimer);
    const el = $("toast");
    el.textContent = text;
    el.classList.toggle("err", isErr);
    el.hidden = false;
    state.toastTimer = setTimeout(() => { el.hidden = true; }, isErr ? 5500 : 3200);
  }

  function fmtNum(v, digits = 5) {
    if (!Number.isFinite(v)) return "—";
    if (v === 0) return "0";
    const abs = Math.abs(v);
    if (abs >= 1e5 || (abs > 0 && abs < 1e-3)) return v.toExponential(Math.max(1, digits - 2));
    return Number(v.toPrecision(digits)).toString();
  }

  function fmtG15(v) {
    return Number(v.toPrecision(15)).toString();
  }

  function niceStep(span, count) {
    const raw = Math.abs(span) / Math.max(1, count);
    if (!Number.isFinite(raw) || raw === 0) return 1;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const norm = raw / mag;
    if (norm <= 1) return mag;
    if (norm <= 2) return 2 * mag;
    if (norm <= 2.5) return 2.5 * mag;
    if (norm <= 5) return 5 * mag;
    return 10 * mag;
  }

  function makeTicks(lo, hi, count) {
    if (!(hi > lo)) return [lo];
    const step = niceStep(hi - lo, count);
    const first = Math.ceil(lo / step - 1e-9) * step;
    const out = [];
    for (let v = first; v <= hi + step * 1e-9 && out.length < 40; v += step) {
      out.push(Math.abs(v) < step * 1e-12 ? 0 : +v.toPrecision(12));
    }
    return out.length ? out : [lo, hi];
  }

  function dashArray(dash, s = 1) {
    if (dash === "dash") return [8 * s, 5 * s];
    if (dash === "dot") return [2.5 * s, 4 * s];
    return [];
  }

  function hexToRgba(hex, alpha = 1) {
    if (!isHexColor(hex)) return `rgba(255,255,255,${alpha})`;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},${clamp(Number(alpha) || 0, 0, 1)})`;
  }

  function svgFillAttrs(hex, alpha = 1, fallback = "#ffffff") {
    const a = clamp(Number.isFinite(Number(alpha)) ? Number(alpha) : 0, 0, 1);
    if (a <= 0) return { fill: "none" };
    const col = isHexColor(hex) ? hex : fallback;
    return a < 1 ? { fill: col, "fill-opacity": Number(a.toFixed(3)) } : { fill: col };
  }

  function seriesVisKey(doc = state.doc) {
    return activeKeys().map(k => (doc?.legend?.items?.[k]?.visible ? "1" : "0")).join("");
  }

  function clampViewSpan(next, full) {
    if (!full || !next) return next;
    const fx = Math.max(1e-12, full.x1 - full.x0);
    const fy = Math.max(1e-12, full.y1 - full.y0);
    const cx = (next.x0 + next.x1) / 2;
    const cy = (next.y0 + next.y1) / 2;
    const xSpan = clamp(next.x1 - next.x0, fx * 0.005, fx * 50);
    const ySpan = clamp(next.y1 - next.y0, fy * 0.005, fy * 50);
    return { x0: cx - xSpan / 2, x1: cx + xSpan / 2, y0: cy - ySpan / 2, y1: cy + ySpan / 2 };
  }

  function getMeasureCtx() {
    if (!state.measureCtx) {
      const c = document.createElement("canvas");
      state.measureCtx = c.getContext("2d");
    }
    return state.measureCtx;
  }

  function measureTextWidth(text, fontSize, bold = false, italic = false) {
    const ctx = getMeasureCtx();
    ctx.font = `${italic ? "italic " : ""}${bold ? "600 " : ""}${fontSize}px ${FONT}`;
    return ctx.measureText(text).width;
  }

  function getTextBox(el) {
    const lines = String(el.text || "").split(/\r?\n/);
    const fs = clamp(Number(el.fontSize) || 14, 8, 72);
    const lh = fs * 1.28;
    const padX = Number(el.padX) || 0;
    const padY = Number(el.padY) || 0;
    let maxW = 0;
    for (const ln of lines) maxW = Math.max(maxW, measureTextWidth(ln || " ", fs, el.bold, el.italic));
    const w = Math.max(24, maxW + padX * 2);
    const h = Math.max(fs + padY * 2, lines.length * lh + padY * 2);
    let left = el.x - w / 2;
    if (el.align === "left") left = el.x;
    else if (el.align === "right") left = el.x - w;
    return { lines, fs, lh, padX, padY, left, top: el.y - h / 2, w, h };
  }

  function getLegendLayout(leg) {
    const fs = clamp(Number(leg.fontSize) || 13, 8, 30);
    const padX = 11, padY = 8, swW = 30, gapText = 7, rowH = Math.max(21, fs * 1.62), colGap = 14;
    const items = activeKeys().map(k => ({ key: k, ...leg.items[k] }));
    const vis = items.filter(it => it.visible);
    const list = vis.length ? vis : items;
    if (leg.layout === "horizontal") {
      const cells = list.map(it => ({ it, w: swW + gapText + measureTextWidth(it.label, fs, false, false) }));
      const totalW = padX * 2 + cells.reduce((s, c) => s + c.w, 0) + Math.max(0, cells.length - 1) * colGap;
      const totalH = padY * 2 + rowH;
      let cx = leg.x + padX;
      const positions = cells.map(c => {
        const pos = { ...c.it, x: cx, y: leg.y + padY + rowH / 2, swW, textX: cx + swW + gapText, cellW: c.w, rowH };
        cx += c.w + colGap;
        return pos;
      });
      return { x: leg.x, y: leg.y, w: totalW, h: totalH, fs, positions };
    }
    let maxW = 0;
    for (const it of list) maxW = Math.max(maxW, measureTextWidth(it.label, fs, false, false));
    const totalW = padX * 2 + swW + gapText + maxW;
    const totalH = padY * 2 + rowH * list.length;
    const positions = list.map((it, i) => ({
      ...it,
      x: leg.x + padX,
      y: leg.y + padY + rowH * (i + 0.5),
      swW,
      textX: leg.x + padX + swW + gapText,
      cellW: totalW - padX * 2,
      rowH
    }));
    return { x: leg.x, y: leg.y, w: totalW, h: totalH, fs, positions };
  }

  function autoPlaceLegend() {
    const leg = state.doc.legend;
    const comp = state.computed;
    const bounds = state.view;
    if (!comp || !bounds || leg.manualPos) return;
    const lay = getLegendLayout(leg);
    const P = state.doc.plot;
    const rightX = P.left + P.width - lay.w - 14;
    const leftX = P.left + 14;
    const topY = P.top + 14;
    const X = x => P.left + ((x - bounds.x0) / (bounds.x1 - bounds.x0)) * P.width;
    const Y = y => P.top + P.height - ((y - bounds.y0) / (bounds.y1 - bounds.y0)) * P.height;
    const countHits = bx => {
      let hits = 0;
      for (const k of activeKeys()) {
        if (!leg.items[k].visible) continue;
        const rows = comp[k];
        for (const [xv, yv] of rows) {
          const px = X(xv), py = Y(yv);
          if (px >= bx - 6 && px <= bx + lay.w + 6 && py >= topY - 6 && py <= topY + lay.h + 6) hits++;
        }
      }
      return hits;
    };
    const rHits = countHits(rightX);
    const lHits = countHits(leftX);
    leg.x = lHits < rHits ? leftX : rightX;
    leg.y = topY;
  }

  function syncAutoLabels() {
    if (!state.computed) return;
    const labels = defaultAutoLabels(state.computed);
    for (const role of ["title", "xlabel", "ylabel"]) {
      if (state.doc[role].autoBind) state.doc[role].text = labels[role];
    }
    for (const k of SERIES_KEYS) {
      if (!state.doc.legend.items[k].customLabel) {
        state.doc.legend.items[k].label = labels.items[k];
      }
    }
  }

  function pushUndo() {
    state.undo.push(clone(state.doc));
    if (state.undo.length > 40) state.undo.shift();
    state.redo = [];
    syncUndoButtons();
  }

  function syncUndoButtons() {
    $("undoBtn").disabled = !state.undo.length;
    $("redoBtn").disabled = !state.redo.length;
  }

  function undo() {
    if (!state.undo.length) return;
    const prevVis = seriesVisKey();
    state.redo.push(clone(state.doc));
    state.doc = state.undo.pop();
    if (state.selectedId && !findElement(state.selectedId)) state.selectedId = null;
    syncUndoButtons();
    if (state.computed) {
      state.fullView = computeFullView(state.computed);
      if (!state.view || seriesVisKey() !== prevVis) state.view = { ...state.fullView };
    }
    redraw();
    renderInspector();
  }

  function redo() {
    if (!state.redo.length) return;
    const prevVis = seriesVisKey();
    state.undo.push(clone(state.doc));
    state.doc = state.redo.pop();
    if (state.selectedId && !findElement(state.selectedId)) state.selectedId = null;
    syncUndoButtons();
    if (state.computed) {
      state.fullView = computeFullView(state.computed);
      if (!state.view || seriesVisKey() !== prevVis) state.view = { ...state.fullView };
    }
    redraw();
    renderInspector();
  }

  function findElement(id) {
    if (!id) return null;
    if (id === "title" || id === "xlabel" || id === "ylabel" || id === "legend") return state.doc[id];
    return state.doc.extras.find(e => e.id === id) || null;
  }

  function computeFullView(comp) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const k of activeKeys()) {
      if (!state.doc.legend.items[k].visible) continue;
      for (const [x, y] of comp[k]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    if (!Number.isFinite(x0)) {
      for (const [x, y] of comp.raw) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    if (!(x1 > x0)) { x0 -= 1; x1 += 1; }
    const ySpan = y1 - y0 || Math.abs(y1) || 1;
    const pad = ySpan * 0.085;
    return { x0, x1, y0: y0 - pad, y1: y1 + pad };
  }

  function plotTransforms(bounds) {
    const P = state.doc.plot;
    const X = x => P.left + ((x - bounds.x0) / (bounds.x1 - bounds.x0)) * P.width;
    const Y = y => P.top + P.height - ((y - bounds.y0) / (bounds.y1 - bounds.y0)) * P.height;
    return { ...P, right: P.left + P.width, bottom: P.top + P.height, X, Y, bounds };
  }

  function drawMarkerCanvas(ctx, shape, x, y, color, s = 1) {
    if (shape === "none") return;
    ctx.fillStyle = color;
    ctx.beginPath();
    if (shape === "circle") {
      ctx.arc(x, y, 2.8 * s, 0, Math.PI * 2);
    } else if (shape === "square") {
      const h = 2.75 * s;
      ctx.rect(x - h, y - h, h * 2, h * 2);
    } else {
      ctx.moveTo(x, y - 3.9 * s);
      ctx.lineTo(x - 3.55 * s, y + 2.9 * s);
      ctx.lineTo(x + 3.55 * s, y + 2.9 * s);
      ctx.closePath();
    }
    ctx.fill();
  }

  function renderDataToCanvas(ctx, comp, bounds, scale = 1) {
    const W = DOC_W * scale, H = DOC_H * scale;
    const L = plotTransforms(bounds);
    const s = scale;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);

    const xTicks = makeTicks(bounds.x0, bounds.x1, Math.max(5, Math.floor(L.width / 110)));
    const yTicks = makeTicks(bounds.y0, bounds.y1, Math.max(4, Math.floor(L.height / 75)));

    if (state.doc.grid.show) {
      ctx.strokeStyle = state.doc.grid.color || "#e6ebf0";
      ctx.lineWidth = 1 * s;
      ctx.beginPath();
      for (const xv of xTicks) {
        const px = L.X(xv) * s;
        if (px > L.left * s && px < L.right * s) { ctx.moveTo(px, L.top * s); ctx.lineTo(px, L.bottom * s); }
      }
      for (const yv of yTicks) {
        const py = L.Y(yv) * s;
        if (py > L.top * s && py < L.bottom * s) { ctx.moveTo(L.left * s, py); ctx.lineTo(L.right * s, py); }
      }
      ctx.stroke();
    }

    if (state.doc.zeroLine.show && bounds.y0 <= 0 && bounds.y1 >= 0) {
      const zy = L.Y(0) * s;
      ctx.strokeStyle = state.doc.zeroLine.color || "#8a94a0";
      ctx.lineWidth = 1.05 * s;
      ctx.beginPath();
      ctx.moveTo(L.left * s, zy);
      ctx.lineTo(L.right * s, zy);
      ctx.stroke();
    }

    const markerStep = comp.raw.length > 400 ? Math.ceil(comp.raw.length / 220) : 1;
    ctx.save();
    ctx.beginPath();
    ctx.rect(L.left * s, L.top * s, L.width * s, L.height * s);
    ctx.clip();
    for (const k of activeKeys()) {
      const item = state.doc.legend.items[k];
      if (!item.visible) continue;
      const rows = comp[k];
      ctx.strokeStyle = item.color;
      ctx.lineWidth = (Number(item.width) || 1.9) * s;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.setLineDash(dashArray(item.dash, s));
      ctx.beginPath();
      rows.forEach(([x, y], j) => {
        const px = L.X(x) * s, py = L.Y(y) * s;
        if (j === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.setLineDash([]);
      if (item.marker !== "none") {
        for (let j = 0; j < rows.length; j += markerStep) {
          drawMarkerCanvas(ctx, item.marker, L.X(rows[j][0]) * s, L.Y(rows[j][1]) * s, item.color, s);
        }
      }
    }
    ctx.restore();

    ctx.strokeStyle = "#2b3642";
    ctx.lineWidth = 1.25 * s;
    ctx.strokeRect(L.left * s, L.top * s, L.width * s, L.height * s);

    ctx.fillStyle = "#1f2933";
    ctx.font = `${12.5 * s}px ${FONT}`;
    ctx.strokeStyle = "#2b3642";
    ctx.lineWidth = 1.1 * s;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const xv of xTicks) {
      const px = L.X(xv);
      if (px < L.left - 1 || px > L.right + 1) continue;
      ctx.beginPath();
      ctx.moveTo(px * s, L.bottom * s);
      ctx.lineTo(px * s, (L.bottom + 6) * s);
      ctx.stroke();
      ctx.fillText(fmtNum(xv, 7), px * s, (L.bottom + 10) * s);
    }
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (const yv of yTicks) {
      const py = L.Y(yv);
      if (py < L.top - 1 || py > L.bottom + 1) continue;
      ctx.beginPath();
      ctx.moveTo((L.left - 6) * s, py * s);
      ctx.lineTo(L.left * s, py * s);
      ctx.stroke();
      ctx.fillText(fmtNum(yv, 6), (L.left - 10) * s, py * s);
    }
  }

  function renderTextToCanvas(ctx, el, s) {
    if (!el.visible) return;
    const box = getTextBox(el);
    ctx.save();
    ctx.translate(el.x * s, el.y * s);
    if (el.rotation) ctx.rotate((el.rotation * Math.PI) / 180);
    const localLeft = (box.left - el.x) * s;
    const localTop = -box.h / 2 * s;
    if (isHexColor(el.bg)) {
      ctx.fillStyle = el.bg;
      ctx.fillRect(localLeft, localTop, box.w * s, box.h * s);
    }
    if ((Number(el.borderWidth) || 0) > 0) {
      ctx.strokeStyle = el.borderColor || "#333333";
      ctx.lineWidth = Number(el.borderWidth) * s;
      ctx.strokeRect(localLeft, localTop, box.w * s, box.h * s);
    }
    ctx.fillStyle = el.color || "#111a24";
    ctx.font = `${el.italic ? "italic " : ""}${el.bold ? "600 " : ""}${box.fs * s}px ${FONT}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = el.align || "center";
    const tx = el.align === "left" ? localLeft + box.padX * s
      : el.align === "right" ? localLeft + (box.w - box.padX) * s
      : localLeft + (box.w / 2) * s;
    box.lines.forEach((ln, idx) => {
      const ty = localTop + (box.padY + box.lh * (idx + 0.5)) * s;
      ctx.fillText(ln, tx, ty);
    });
    ctx.restore();
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rad = Math.min(Math.max(0, r), w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function renderLegendToCanvas(ctx, leg, s) {
    if (!leg.visible) return;
    const lay = getLegendLayout(leg);
    ctx.save();
    roundRectPath(ctx, lay.x * s, lay.y * s, lay.w * s, lay.h * s, (Number(leg.radius) || 0) * s);
    ctx.fillStyle = hexToRgba(leg.bg, leg.bgAlpha);
    ctx.fill();
    if ((Number(leg.borderWidth) || 0) > 0) {
      ctx.strokeStyle = leg.borderColor || "#adb8c4";
      ctx.lineWidth = Number(leg.borderWidth) * s;
      ctx.stroke();
    }
    ctx.font = `${lay.fs * s}px ${FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (const pos of lay.positions) {
      ctx.strokeStyle = pos.color;
      ctx.lineWidth = (Number(pos.width) || 1.9) * s;
      ctx.setLineDash(dashArray(pos.dash, s));
      ctx.beginPath();
      ctx.moveTo(pos.x * s, pos.y * s);
      ctx.lineTo((pos.x + pos.swW) * s, pos.y * s);
      ctx.stroke();
      ctx.setLineDash([]);
      drawMarkerCanvas(ctx, pos.marker, (pos.x + pos.swW / 2) * s, pos.y * s, pos.color, s * 0.92);
      ctx.fillStyle = pos.visible ? "#1f2933" : "#9aa5b1";
      ctx.fillText(pos.label, pos.textX * s, pos.y * s);
    }
    ctx.restore();
  }

  function drawArrowHeadCanvas(ctx, fx, fy, tx, ty, size, color) {
    const ang = Math.atan2(ty - fy, tx - fx);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(tx - size * Math.cos(ang - 0.42), ty - size * Math.sin(ang - 0.42));
    ctx.lineTo(tx - size * Math.cos(ang + 0.42), ty - size * Math.sin(ang + 0.42));
    ctx.closePath();
    ctx.fill();
  }

  function renderExtraToCanvas(ctx, el, s) {
    if (!el.visible) return;
    if (el.kind === "text") return renderTextToCanvas(ctx, el, s);
    ctx.save();
    if (el.kind === "arrow") {
      const lw = (Number(el.width) || 2) * s;
      const headSize = Math.max(10 * s, lw * 4.5);
      ctx.strokeStyle = el.color || "#c7102d";
      ctx.lineWidth = lw;
      ctx.setLineDash(dashArray(el.dash, s));
      ctx.beginPath();
      ctx.moveTo(el.x1 * s, el.y1 * s);
      ctx.lineTo(el.x2 * s, el.y2 * s);
      ctx.stroke();
      ctx.setLineDash([]);
      if (el.head === "end" || el.head === "both") {
        drawArrowHeadCanvas(ctx, el.x1 * s, el.y1 * s, el.x2 * s, el.y2 * s, headSize, el.color || "#c7102d");
      }
      if (el.head === "both") {
        drawArrowHeadCanvas(ctx, el.x2 * s, el.y2 * s, el.x1 * s, el.y1 * s, headSize, el.color || "#c7102d");
      }
    } else if (el.kind === "rect") {
      roundRectPath(ctx, el.x * s, el.y * s, el.w * s, el.h * s, (Number(el.radius) || 0) * s);
      if (el.fill && el.fillAlpha > 0) {
        ctx.fillStyle = hexToRgba(el.fill, el.fillAlpha);
        ctx.fill();
      }
      if ((Number(el.width) || 0) > 0) {
        ctx.strokeStyle = el.color || "#1266bc";
        ctx.lineWidth = Number(el.width) * s;
        ctx.setLineDash(dashArray(el.dash, s));
        ctx.stroke();
        ctx.setLineDash([]);
      }
    } else if (el.kind === "ellipse") {
      ctx.beginPath();
      ctx.ellipse((el.x + el.w / 2) * s, (el.y + el.h / 2) * s, Math.max(1, el.w / 2) * s, Math.max(1, el.h / 2) * s, 0, 0, Math.PI * 2);
      if (el.fill && el.fillAlpha > 0) {
        ctx.fillStyle = hexToRgba(el.fill, el.fillAlpha);
        ctx.fill();
      }
      if ((Number(el.width) || 0) > 0) {
        ctx.strokeStyle = el.color || "#1266bc";
        ctx.lineWidth = Number(el.width) * s;
        ctx.setLineDash(dashArray(el.dash, s));
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.restore();
  }

  function renderFullDocToCanvas(ctx, comp, bounds, scale) {
    renderDataToCanvas(ctx, comp, bounds, scale);
    renderTextToCanvas(ctx, state.doc.title, scale);
    renderTextToCanvas(ctx, state.doc.xlabel, scale);
    renderTextToCanvas(ctx, state.doc.ylabel, scale);
    for (const el of state.doc.extras) renderExtraToCanvas(ctx, el, scale);
    renderLegendToCanvas(ctx, state.doc.legend, scale);
  }

  function svgEl(tag, attrs = {}, text = null) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    if (text != null) el.textContent = text;
    return el;
  }

  function svgMarkerNode(shape, cx, cy, color, s = 1) {
    if (shape === "none") return null;
    const x = Number(cx), y = Number(cy);
    if (shape === "circle") return svgEl("circle", { cx: x.toFixed(2), cy: y.toFixed(2), r: (2.8 * s).toFixed(2), fill: color });
    if (shape === "square") {
      const h = 2.75 * s;
      return svgEl("rect", { x: (x - h).toFixed(2), y: (y - h).toFixed(2), width: (h * 2).toFixed(2), height: (h * 2).toFixed(2), fill: color });
    }
    return svgEl("polygon", {
      points: `${x.toFixed(2)},${(y - 3.9 * s).toFixed(2)} ${(x - 3.55 * s).toFixed(2)},${(y + 2.9 * s).toFixed(2)} ${(x + 3.55 * s).toFixed(2)},${(y + 2.9 * s).toFixed(2)}`,
      fill: color
    });
  }

  function buildTextSvgGroup(el, interactive = false) {
    const box = getTextBox(el);
    const g = svgEl("g", {
      transform: `translate(${el.x} ${el.y})${el.rotation ? ` rotate(${el.rotation})` : ""}`,
      "data-id": el.id
    });
    if (interactive) g.classList.add("el-hit");
    if (interactive && el.locked) g.classList.add("locked");
    const localLeft = box.left - el.x;
    const localTop = -box.h / 2;
    const hasBg = isHexColor(el.bg);
    if (hasBg || (Number(el.borderWidth) || 0) > 0 || interactive) {
      g.appendChild(svgEl("rect", {
        x: localLeft, y: localTop, width: box.w, height: box.h,
        ...(hasBg ? { fill: el.bg } : interactive ? { fill: "#000000", "fill-opacity": 0.001 } : { fill: "none" }),
        stroke: (Number(el.borderWidth) || 0) > 0 ? (isHexColor(el.borderColor) ? el.borderColor : "#333333") : "none",
        "stroke-width": Number(el.borderWidth) || 0
      }));
    }
    const anchor = el.align === "left" ? "start" : el.align === "right" ? "end" : "middle";
    const tx = el.align === "left" ? localLeft + box.padX
      : el.align === "right" ? localLeft + box.w - box.padX
      : localLeft + box.w / 2;
    box.lines.forEach((ln, i) => {
      g.appendChild(svgEl("text", {
        x: tx,
        y: localTop + box.padY + box.lh * (i + 0.5),
        "font-family": FONT,
        "font-size": box.fs,
        "font-weight": el.bold ? "600" : "400",
        "font-style": el.italic ? "italic" : "normal",
        fill: el.color || "#111a24",
        "text-anchor": anchor,
        "dominant-baseline": "central"
      }, ln));
    });
    return { g, box };
  }

  function buildLegendSvgGroup(leg, interactive = false) {
    const lay = getLegendLayout(leg);
    const g = svgEl("g", { "data-id": leg.id });
    if (interactive) g.classList.add("el-hit");
    if (interactive && leg.locked) g.classList.add("locked");
    g.appendChild(svgEl("rect", {
      x: lay.x, y: lay.y, width: lay.w, height: lay.h,
      rx: Number(leg.radius) || 0,
      ...svgFillAttrs(leg.bg, leg.bgAlpha, "#ffffff"),
      stroke: (Number(leg.borderWidth) || 0) > 0 ? (isHexColor(leg.borderColor) ? leg.borderColor : "#adb8c4") : "none",
      "stroke-width": Number(leg.borderWidth) || 0
    }));
    for (const pos of lay.positions) {
      const itemG = svgEl("g", interactive ? { "data-legend-key": pos.key } : {});
      const lineAttrs = {
        x1: pos.x, y1: pos.y, x2: pos.x + pos.swW, y2: pos.y,
        stroke: isHexColor(pos.color) ? pos.color : "#24292f", "stroke-width": Number(pos.width) || 1.9
      };
      const da = dashArray(pos.dash, 1);
      if (da.length) lineAttrs["stroke-dasharray"] = da.join(" ");
      itemG.appendChild(svgEl("line", lineAttrs));
      const mk = svgMarkerNode(pos.marker, pos.x + pos.swW / 2, pos.y, isHexColor(pos.color) ? pos.color : "#24292f", 0.92);
      if (mk) itemG.appendChild(mk);
      itemG.appendChild(svgEl("text", {
        x: pos.textX, y: pos.y,
        "font-family": FONT, "font-size": lay.fs,
        fill: pos.visible ? "#1f2933" : "#9aa5b1",
        "dominant-baseline": "central", "text-anchor": "start"
      }, pos.label));
      if (interactive) {
        itemG.appendChild(svgEl("rect", {
          x: pos.x, y: pos.y - pos.rowH / 2, width: pos.cellW, height: pos.rowH,
          fill: "#000000", "fill-opacity": 0.001
        }));
      }
      g.appendChild(itemG);
    }
    return { g, lay };
  }

  function buildExtraSvgGroup(el, interactive = false) {
    if (el.kind === "text") return buildTextSvgGroup(el, interactive).g;
    const g = svgEl("g", { "data-id": el.id });
    if (interactive) g.classList.add("el-hit");
    if (interactive && el.locked) g.classList.add("locked");
    const da = dashArray(el.dash, 1);
    const dashAttr = da.length ? { "stroke-dasharray": da.join(" ") } : {};
    if (el.kind === "arrow") {
      const col = isHexColor(el.color) ? el.color : "#c7102d";
      const lw = Number(el.width) || 2;
      const headSize = Math.max(10, lw * 4.5);
      if (interactive) {
        g.appendChild(svgEl("line", { x1: el.x1, y1: el.y1, x2: el.x2, y2: el.y2, stroke: "#000000", "stroke-opacity": 0.001, "stroke-width": Math.max(14, lw + 10) }));
      }
      g.appendChild(svgEl("line", { x1: el.x1, y1: el.y1, x2: el.x2, y2: el.y2, stroke: col, "stroke-width": lw, ...dashAttr }));
      const headPoly = (fx, fy, tx, ty) => {
        const ang = Math.atan2(ty - fy, tx - fx);
        const p1 = `${(tx - headSize * Math.cos(ang - 0.42)).toFixed(2)},${(ty - headSize * Math.sin(ang - 0.42)).toFixed(2)}`;
        const p2 = `${(tx - headSize * Math.cos(ang + 0.42)).toFixed(2)},${(ty - headSize * Math.sin(ang + 0.42)).toFixed(2)}`;
        return svgEl("polygon", { points: `${Number(tx).toFixed(2)},${Number(ty).toFixed(2)} ${p1} ${p2}`, fill: col });
      };
      if (el.head === "end" || el.head === "both") g.appendChild(headPoly(el.x1, el.y1, el.x2, el.y2));
      if (el.head === "both") g.appendChild(headPoly(el.x2, el.y2, el.x1, el.y1));
    } else if (el.kind === "rect") {
      const hasFill = isHexColor(el.fill) && Number(el.fillAlpha) > 0;
      g.appendChild(svgEl("rect", {
        x: el.x, y: el.y, width: Math.max(2, el.w), height: Math.max(2, el.h),
        rx: Number(el.radius) || 0,
        ...(hasFill ? svgFillAttrs(el.fill, el.fillAlpha, "#1266bc") : interactive ? { fill: "#000000", "fill-opacity": 0.001 } : { fill: "none" }),
        stroke: (Number(el.width) || 0) > 0 ? (isHexColor(el.color) ? el.color : "#1266bc") : "none",
        "stroke-width": Number(el.width) || 0,
        ...dashAttr
      }));
    } else if (el.kind === "ellipse") {
      const hasFill = isHexColor(el.fill) && Number(el.fillAlpha) > 0;
      g.appendChild(svgEl("ellipse", {
        cx: el.x + el.w / 2, cy: el.y + el.h / 2,
        rx: Math.max(1, el.w / 2), ry: Math.max(1, el.h / 2),
        ...(hasFill ? svgFillAttrs(el.fill, el.fillAlpha, "#1266bc") : interactive ? { fill: "#000000", "fill-opacity": 0.001 } : { fill: "none" }),
        stroke: (Number(el.width) || 0) > 0 ? (isHexColor(el.color) ? el.color : "#1266bc") : "none",
        "stroke-width": Number(el.width) || 0,
        ...dashAttr
      }));
    }
    return g;
  }

  function renderSelectionOverlay(svg) {
    for (const guide of state.snapGuides) {
      svg.appendChild(svgEl("line", {
        x1: guide.x1, y1: guide.y1, x2: guide.x2, y2: guide.y2,
        stroke: "#1266bc", "stroke-width": 1.1, "stroke-dasharray": "6 4"
      }));
    }
    if (state.mode !== "edit" || !state.selectedId) return;
    const el = findElement(state.selectedId);
    if (!el || !el.visible) return;
    if (el.kind === "text") {
      const box = getTextBox(el);
      const g = svgEl("g", { transform: `translate(${el.x} ${el.y})${el.rotation ? ` rotate(${el.rotation})` : ""}` });
      g.appendChild(svgEl("rect", {
        x: box.left - el.x - 4, y: -box.h / 2 - 4, width: box.w + 8, height: box.h + 8,
        fill: "none", stroke: "#1266bc", "stroke-width": 1.3, "stroke-dasharray": "4 3"
      }));
      svg.appendChild(g);
    } else if (el.kind === "legend") {
      const lay = getLegendLayout(el);
      svg.appendChild(svgEl("rect", {
        x: lay.x - 3, y: lay.y - 3, width: lay.w + 6, height: lay.h + 6,
        fill: "none", stroke: "#1266bc", "stroke-width": 1.3, "stroke-dasharray": "4 3"
      }));
    } else if (el.kind === "arrow") {
      for (const end of ["start", "end"]) {
        const cx = end === "start" ? el.x1 : el.x2;
        const cy = end === "start" ? el.y1 : el.y2;
        const h = svgEl("circle", {
          cx, cy, r: 5.5, fill: "#ffffff", stroke: "#1266bc", "stroke-width": 2, "data-handle": end
        });
        h.classList.add("handle", "h-end");
        svg.appendChild(h);
      }
    } else if (el.kind === "rect" || el.kind === "ellipse") {
      svg.appendChild(svgEl("rect", {
        x: el.x - 2, y: el.y - 2, width: el.w + 4, height: el.h + 4,
        fill: "none", stroke: "#1266bc", "stroke-width": 1.2, "stroke-dasharray": "4 3"
      }));
      const corners = [
        ["nw", el.x, el.y], ["ne", el.x + el.w, el.y],
        ["sw", el.x, el.y + el.h], ["se", el.x + el.w, el.y + el.h]
      ];
      for (const [name, hx, hy] of corners) {
        const h = svgEl("rect", {
          x: hx - 4.5, y: hy - 4.5, width: 9, height: 9,
          fill: "#ffffff", stroke: "#1266bc", "stroke-width": 1.7, "data-handle": name
        });
        h.classList.add("handle", "h-" + name);
        svg.appendChild(h);
      }
    }
  }

  function renderEditLayer() {
    const svg = $("editLayer");
    svg.replaceChildren();
    if (!state.computed) return;
    for (const role of ["title", "xlabel", "ylabel"]) {
      if (state.doc[role].visible) svg.appendChild(buildTextSvgGroup(state.doc[role], true).g);
    }
    for (const el of state.doc.extras) {
      if (el.visible) svg.appendChild(buildExtraSvgGroup(el, true));
    }
    if (state.doc.legend.visible) svg.appendChild(buildLegendSvgGroup(state.doc.legend, true).g);
    renderSelectionOverlay(svg);
  }

  function fitPaperSize() {
    const desk = $("desk").getBoundingClientRect();
    const maxW = Math.max(240, desk.width - 8);
    const maxH = Math.max(128, desk.height - 8);
    const ratio = DOC_W / DOC_H;
    let w = maxW, h = w / ratio;
    if (h > maxH) { h = maxH; w = h * ratio; }
    const paper = $("paper");
    paper.style.width = Math.floor(w) + "px";
    paper.style.height = Math.floor(h) + "px";
    return { w: Math.max(1, Math.floor(w)), h: Math.max(1, Math.floor(h)) };
  }

  function redrawOverlay() {
    const ov = $("figOverlay");
    const paper = $("paper").getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(paper.width));
    const h = Math.max(1, Math.round(paper.height));
    if (ov.width !== Math.round(w * dpr) || ov.height !== Math.round(h * dpr)) {
      ov.width = Math.round(w * dpr);
      ov.height = Math.round(h * dpr);
    }
    const ctx = ov.getContext("2d");
    const sx = w / DOC_W;
    ctx.setTransform(dpr * sx, 0, 0, dpr * (h / DOC_H), 0, 0);
    ctx.clearRect(0, 0, DOC_W, DOC_H);
    if (!state.computed || !state.view || state.mode === "edit") return;
    const L = plotTransforms(state.view);

    if (state.drag?.mode === "zoom") {
      const { sx: x0, sy: y0, cx, cy } = state.drag;
      const rx = Math.min(x0, cx), ry = Math.min(y0, cy);
      ctx.fillStyle = "rgba(18, 102, 188, 0.12)";
      ctx.fillRect(rx, ry, Math.abs(cx - x0), Math.abs(cy - y0));
      ctx.strokeStyle = "#1266bc";
      ctx.lineWidth = 1.2;
      ctx.strokeRect(rx, ry, Math.abs(cx - x0), Math.abs(cy - y0));
      return;
    }

    if (state.hoverIdx != null && state.hoverIdx >= 0 && state.hoverIdx < state.computed.raw.length) {
      const xVal = state.computed.raw[state.hoverIdx][0];
      const px = L.X(xVal);
      if (px >= L.left && px <= L.right) {
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = "#526171";
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(px, L.top);
        ctx.lineTo(px, L.bottom);
        ctx.stroke();
        ctx.restore();
        for (const k of activeKeys()) {
          const item = state.doc.legend.items[k];
          if (!item.visible) continue;
          const py = L.Y(state.computed[k][state.hoverIdx][1]);
          if (py < L.top || py > L.bottom) continue;
          ctx.beginPath();
          ctx.arc(px, py, 5.2, 0, Math.PI * 2);
          ctx.fillStyle = item.color;
          ctx.fill();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
      }
    }
  }

  function redraw() {
    const size = fitPaperSize();
    const canvas = $("figCanvas");
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(size.w * dpr);
    const targetH = Math.round(size.h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (!state.computed || !state.view) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, targetW, targetH);
      $("editLayer").replaceChildren();
      $("empty").hidden = false;
      redrawOverlay();
      return;
    }
    $("empty").hidden = true;
    const scaleX = targetW / DOC_W;
    const scaleY = targetH / DOC_H;
    const uni = Math.min(scaleX, scaleY);
    ctx.setTransform(scaleX / uni, 0, 0, scaleY / uni, 0, 0);
    renderDataToCanvas(ctx, state.computed, state.view, uni);
    renderEditLayer();
    updateDiag();
    updateReadout();
    redrawOverlay();
  }

  function updateDiag() {
    const diag = $("diag");
    diag.replaceChildren();
    const c = state.computed;
    if (!c) return;
    const n = c.raw.length;
    const dx = (c.raw[n - 1][0] - c.raw[0][0]) / (n - 1);
    const meta = document.createElement("span");
    if(c.surface!=="fft")meta.textContent = `${n} 点 · 点距 ${fmtNum(dx, 3)} m (${fmtNum(c.dist / dx, 2)}×) · 上延RMSE ${fmtNum(c.upInfo.rmse, 3)} · 下延RMSE ${fmtNum(c.downInfo.rmse, 3)} ${c.unit} · ${c.downInfo.solver || "CGLS"}`;
    if(c.surface==="fft"){
      meta.textContent=n+" 点　水平 FFT　α "+c.alpha+"　"+(c.knownSurface?"等高测线":"起伏测线仅作等高近似，延拓 DAT 只输出里程和场值");
      if(!c.knownSurface)meta.className="badge warn";
    }
    if(c.reference)meta.textContent+="　参考 "+c.referenceName;
    if(c.downInfo.adjustedSources)meta.textContent+="　已调整 "+c.downInfo.adjustedSources+" 个等效源";
    diag.appendChild(meta);
    if (c.upInfo.clearanceWarning || c.downInfo.clearanceWarning) {
      const w = document.createElement("span");
      w.className = "badge warn";
      w.title = "地形高差大于等效源埋深，部分测点高于或低于局部等效源面";
      w.textContent = "陡地形等效源提示";
      diag.appendChild(w);
    }
    if (!c.upInfo.converged || !c.downInfo.converged) {
      const e = document.createElement("span");
      e.className = "badge err";
      e.title = "迭代达到上限，残差可能未完全收敛；当前仍显示结果供排查";
      e.textContent = "求解未完全收敛";
      diag.appendChild(e);
    }
  }

  function updateReadout(idx = state.hoverIdx) {
    const el = $("readout");
    const c = state.computed;
    if (!c) {
      el.textContent = "等待数据…";
      return;
    }
    el.replaceChildren();
    const add = (prefix, boldText, suffix = "", color = "") => {
      const sp = document.createElement("span");
      if (color) sp.style.color = color;
      if (prefix) sp.appendChild(document.createTextNode(prefix));
      if (boldText != null) {
        const b = document.createElement("b");
        b.textContent = boldText;
        sp.appendChild(b);
      }
      if (suffix) sp.appendChild(document.createTextNode(suffix));
      el.appendChild(sp);
    };
    if (state.mode === "edit") {
      add("编辑模式：", state.selectedId ? (findElement(state.selectedId)?.role || findElement(state.selectedId)?.kind || "元素") : "未选中");
      add("提示：", "双击文字或图例项改字 · 拖动按 Alt 关吸附 · Ctrl+Z/Y 撤销重做 · Delete 删除", "", "#5a6b7d");
      return;
    }
    if (idx == null || idx < 0 || idx >= c.raw.length) {
      const rVals = c.raw.map(r => r[1]);
      const uVals = c.up.map(r => r[1]);
      const dVals = c.down.map(r => r[1]);
      add("", c.lineName);
      add(c.source==="processed"?"处理场 ":"原场 ", `[${fmtNum(Math.min(...rVals), 4)}, ${fmtNum(Math.max(...rVals), 4)}]`);
      add("上延 ", `[${fmtNum(Math.min(...uVals), 4)}, ${fmtNum(Math.max(...uVals), 4)}]`, "", state.doc.legend.items.up.color);
      add("下延 ", `[${fmtNum(Math.min(...dVals), 4)}, ${fmtNum(Math.max(...dVals), 4)}] ${c.unit}`, "", state.doc.legend.items.down.color);
      add("", "左键框选 · 滚轮缩放 · 右键拖动 · 双击重置", "", "#6c7b8a");
      return;
    }
    const x = c.raw[idx][0];
    const h = c.heights[idx];
    add("x ", `${fmtNum(x, 6)} m`);
    add("高程 h ", `${fmtNum(h, 5)} m`, ` (d ${fmtNum(-h, 5)} m)`);
    add(c.source==="processed"?"处理场 ":"原场 ", fmtNum(c.raw[idx][1], 5));
    add("上延 ", fmtNum(c.up[idx][1], 5), "", state.doc.legend.items.up.color);
    if(c.reference)add("参考 ",fmtNum(c.reference[idx][1],5),"",state.doc.legend.items.reference.color);
    add("下延 ", fmtNum(c.down[idx][1], 5), ` ${c.unit}`, state.doc.legend.items.down.color);
  }

  function setMode(next) {
    if (state.inlineCommit) state.inlineCommit(true);
    state.drag = null;
    $("figOverlay").style.cursor = "crosshair";
    state.mode = next === "edit" ? "edit" : "view";
    document.body.classList.toggle("editing", state.mode === "edit");
    $("modeView").classList.toggle("on", state.mode === "view");
    $("modeEdit").classList.toggle("on", state.mode === "edit");
    $("props").hidden = state.mode !== "edit";
    state.snapGuides = [];
    if (state.mode === "edit") renderInspector();
    redraw();
  }

  function addPropRow(parent, label, control) {
    const row = document.createElement("div");
    row.className = "prop-row";
    if (label) {
      const lb = document.createElement("label");
      lb.className = "lbl";
      lb.textContent = label;
      row.appendChild(lb);
    }
    if (Array.isArray(control)) control.forEach(c => row.appendChild(c));
    else row.appendChild(control);
    parent.appendChild(row);
    return row;
  }

  function mkBtn(text, onClick, cls = "") {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    if (cls) b.className = cls;
    b.onclick = onClick;
    return b;
  }

  function mkNum(val, min, max, step, onChange) {
    const inp = document.createElement("input");
    inp.type = "number";
    inp.value = String(val);
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    inp.onchange = () => {
      const v = Number(inp.value);
      if (Number.isFinite(v)) { pushUndo(); onChange(clamp(v, min, max)); redraw(); }
    };
    return inp;
  }

  function mkColor(val, onChange) {
    const inp = document.createElement("input");
    inp.type = "color";
    inp.value = isHexColor(val) ? val : "#1266bc";
    let sessionPushed = false;
    let lastVal = inp.value;
    inp.oninput = () => {
      if (!sessionPushed && inp.value !== lastVal) { pushUndo(); sessionPushed = true; }
      onChange(inp.value);
      lastVal = inp.value;
      redraw();
    };
    inp.onchange = () => {
      if (!sessionPushed && inp.value !== lastVal) pushUndo();
      onChange(inp.value);
      lastVal = inp.value;
      redraw();
      sessionPushed = false;
    };
    inp.onblur = () => { sessionPushed = false; };
    return inp;
  }

  function mkSelect(opts, val, onChange) {
    const sel = document.createElement("select");
    for (const [v, t] of opts) sel.add(new Option(t, v));
    sel.value = val;
    sel.onchange = () => { pushUndo(); onChange(sel.value); redraw(); };
    return sel;
  }

  function renderInspector() {
    const body = $("propBody");
    body.replaceChildren();
    const el = findElement(state.selectedId);
    const title = document.createElement("h3");
    if (!el) {
      title.textContent = "画布与参考线";
      body.appendChild(title);
      const gridChk = document.createElement("input");
      gridChk.type = "checkbox";
      gridChk.checked = state.doc.grid.show;
      gridChk.onchange = () => { pushUndo(); state.doc.grid.show = gridChk.checked; redraw(); };
      addPropRow(body, "网格线", [gridChk, mkColor(state.doc.grid.color, v => { state.doc.grid.color = v; })]);

      const zeroChk = document.createElement("input");
      zeroChk.type = "checkbox";
      zeroChk.checked = state.doc.zeroLine.show;
      zeroChk.onchange = () => { pushUndo(); state.doc.zeroLine.show = zeroChk.checked; redraw(); };
      addPropRow(body, "零值线", [zeroChk, mkColor(state.doc.zeroLine.color, v => { state.doc.zeroLine.color = v; })]);

      const legVis = document.createElement("input");
      legVis.type = "checkbox";
      legVis.checked = state.doc.legend.visible;
      legVis.onchange = () => { pushUndo(); state.doc.legend.visible = legVis.checked; redraw(); };
      addPropRow(body, "显示图例", legVis);

      const quickTitle = mkBtn("选中标题", () => { state.selectedId = "title"; redraw(); renderInspector(); });
      const quickLeg = mkBtn("选中图例", () => { state.selectedId = "legend"; redraw(); renderInspector(); });
      const row = addPropRow(body, "", [quickTitle, quickLeg]);
      row.classList.add("inline-btns");
      return;
    }

    if (el.kind === "text") {
      const names = { title: "标题", xlabel: "X 轴标签", ylabel: "Y 轴标签" };
      title.textContent = el.role ? `${names[el.role]} 属性` : "文字图注属性";
      body.appendChild(title);

      const ta = document.createElement("textarea");
      ta.value = el.text;
      ta.maxLength = 500;
      let taPushed = false;
      ta.oninput = () => {
        if (!taPushed) { pushUndo(); taPushed = true; }
        el.text = ta.value;
        if (el.role) el.autoBind = false;
        redraw();
      };
      ta.onchange = () => {
        if (!taPushed && el.text !== ta.value) pushUndo();
        el.text = ta.value;
        if (el.role) el.autoBind = false;
        redraw();
        taPushed = false;
      };
      ta.onblur = () => { taPushed = false; };
      addPropRow(body, "文字", ta);

      addPropRow(body, "字号/色", [mkNum(el.fontSize, 8, 60, 1, v => { el.fontSize = v; }), mkColor(el.color, v => { el.color = v; })]);

      const bBtn = mkBtn("粗体", () => { pushUndo(); el.bold = !el.bold; redraw(); renderInspector(); }, el.bold ? "on" : "");
      const iBtn = mkBtn("斜体", () => { pushUndo(); el.italic = !el.italic; redraw(); renderInspector(); }, el.italic ? "on" : "");
      const rBtn = addPropRow(body, "字形", [bBtn, iBtn]);
      rBtn.classList.add("inline-btns");

      addPropRow(body, "对齐", mkSelect([["left", "左对齐"], ["center", "居中"], ["right", "右对齐"]], el.align || "center", v => { el.align = v; }));
      addPropRow(body, "旋转(°)", mkNum(el.rotation || 0, -180, 180, 15, v => { el.rotation = v; }));

      const bgChk = document.createElement("input");
      bgChk.type = "checkbox";
      bgChk.checked = !!el.bg;
      bgChk.onchange = () => { pushUndo(); el.bg = bgChk.checked ? "#fff8e8" : ""; redraw(); renderInspector(); };
      addPropRow(body, "底色框", [bgChk, mkColor(el.bg || "#fff8e8", v => { el.bg = v; })]);
      addPropRow(body, "边框", [mkNum(el.borderWidth || 0, 0, 6, 0.5, v => { el.borderWidth = v; }), mkColor(el.borderColor || "#b8c3cf", v => { el.borderColor = v; })]);
    } else if (el.kind === "legend") {
      title.textContent = "图例与曲线样式";
      body.appendChild(title);
      addPropRow(body, "排列", mkSelect([["vertical", "竖排"], ["horizontal", "横排"]], el.layout, v => { el.layout = v; }));
      addPropRow(body, "字号", mkNum(el.fontSize, 8, 28, 0.5, v => { el.fontSize = v; }));
      addPropRow(body, "底色/不透", [mkColor(el.bg, v => { el.bg = v; }), mkNum(el.bgAlpha, 0, 1, 0.05, v => { el.bgAlpha = v; })]);
      addPropRow(body, "边框", [mkNum(el.borderWidth, 0, 5, 0.5, v => { el.borderWidth = v; }), mkColor(el.borderColor, v => { el.borderColor = v; })]);

      const h4 = document.createElement("h4");
      h4.textContent = "曲线条目（可改名/颜色/线型/标记）";
      body.appendChild(h4);

      for (const k of activeKeys()) {
        const it = el.items[k];
        const card = document.createElement("div");
        card.className = "series-card";
        const head = document.createElement("div");
        head.className = "series-head";
        const chk = document.createElement("input");
        chk.type = "checkbox";
        chk.checked = it.visible;
        chk.title = "显示/隐藏该曲线";
        chk.onchange = () => {
          pushUndo();
          it.visible = chk.checked;
          if (state.computed) { state.fullView = computeFullView(state.computed); state.view = { ...state.fullView }; }
          redraw();
        };
        const lblInput = document.createElement("input");
        lblInput.type = "text";
        lblInput.maxLength = 120;
        lblInput.value = it.label;
        let lblPushed = false;
        lblInput.oninput = () => {
          if (!lblPushed) { pushUndo(); lblPushed = true; }
          it.label = lblInput.value;
          it.customLabel = true;
          redraw();
        };
        lblInput.onchange = () => {
          if (!lblPushed && it.label !== lblInput.value) pushUndo();
          it.label = lblInput.value;
          it.customLabel = true;
          redraw();
          lblPushed = false;
        };
        lblInput.onblur = () => { lblPushed = false; };
        head.append(chk, lblInput);

        const ctrls = document.createElement("div");
        ctrls.className = "series-controls";
        ctrls.append(
          mkColor(it.color, v => { it.color = v; }),
          mkNum(it.width, 0.5, 6, 0.2, v => { it.width = v; }),
          mkSelect([["solid", "实线"], ["dash", "虚线"], ["dot", "点线"]], it.dash || "solid", v => { it.dash = v; }),
          mkSelect([["circle", "圆点"], ["square", "方块"], ["triangle", "三角"], ["none", "无"]], it.marker, v => { it.marker = v; })
        );
        card.append(head, ctrls);
        body.appendChild(card);
      }
    } else if (el.kind === "arrow") {
      title.textContent = "箭头属性";
      body.appendChild(title);
      addPropRow(body, "颜色/线宽", [mkColor(el.color, v => { el.color = v; }), mkNum(el.width, 0.8, 10, 0.2, v => { el.width = v; })]);
      addPropRow(body, "线型", mkSelect([["solid", "实线"], ["dash", "虚线"], ["dot", "点线"]], el.dash || "solid", v => { el.dash = v; }));
      addPropRow(body, "箭头", mkSelect([["end", "单箭头"], ["both", "双箭头"], ["none", "无箭头"]], el.head || "end", v => { el.head = v; }));
    } else if (el.kind === "rect" || el.kind === "ellipse") {
      title.textContent = el.kind === "rect" ? "矩形框属性" : "椭圆圈属性";
      body.appendChild(title);
      addPropRow(body, "描边", [mkColor(el.color, v => { el.color = v; }), mkNum(el.width, 0, 10, 0.2, v => { el.width = v; })]);
      addPropRow(body, "线型", mkSelect([["solid", "实线"], ["dash", "虚线"], ["dot", "点线"]], el.dash || "solid", v => { el.dash = v; }));
      addPropRow(body, "填充/透明", [mkColor(el.fill || "#ffdd88", v => { el.fill = v; }), mkNum(el.fillAlpha || 0, 0, 0.9, 0.05, v => { el.fillAlpha = v; })]);
      if (el.kind === "rect") addPropRow(body, "圆角", mkNum(el.radius || 0, 0, 40, 1, v => { el.radius = v; }));
    }

    // Shared actions
    const lockRow = document.createElement("div");
    lockRow.className = "prop-row inline-btns";
    lockRow.appendChild(mkBtn(el.locked ? "解除锁定" : "锁定位置", () => { pushUndo(); el.locked = !el.locked; redraw(); renderInspector(); }, el.locked ? "on" : ""));
    if (el.role) {
      lockRow.appendChild(mkBtn("恢复默认", () => {
        pushUndo();
        const def = makeDefaultDoc(state.computed)[el.role];
        state.doc[el.role] = def;
        redraw();
        renderInspector();
      }));
    } else if (el.kind === "legend") {
      lockRow.appendChild(mkBtn("自动避让", () => {
        pushUndo();
        el.manualPos = false;
        autoPlaceLegend();
        redraw();
      }));
    }
    body.appendChild(lockRow);

    if (!el.role && el.kind !== "legend") {
      const zRow = document.createElement("div");
      zRow.className = "prop-row inline-btns";
      zRow.append(
        mkBtn("置顶", () => moveZ(el.id, true)),
        mkBtn("置底", () => moveZ(el.id, false)),
        mkBtn("复制", () => duplicateExtra(el.id)),
        mkBtn("删除", () => deleteSelected(), "danger")
      );
      body.appendChild(zRow);
    }
  }

  function moveZ(id, toTop) {
    const idx = state.doc.extras.findIndex(e => e.id === id);
    if (idx < 0) return;
    pushUndo();
    const [item] = state.doc.extras.splice(idx, 1);
    if (toTop) state.doc.extras.push(item);
    else state.doc.extras.unshift(item);
    redraw();
  }

  function duplicateExtra(id) {
    const src = state.doc.extras.find(e => e.id === id);
    if (!src) return;
    pushUndo();
    const copy = clone(src);
    copy.id = uid();
    copy.locked = false;
    if (copy.kind === "arrow") { copy.x1 += 18; copy.y1 += 18; copy.x2 += 18; copy.y2 += 18; }
    else { copy.x += 18; copy.y += 18; }
    state.doc.extras.push(copy);
    state.selectedId = copy.id;
    redraw();
    renderInspector();
  }

  function deleteSelected() {
    const idx = state.doc.extras.findIndex(e => e.id === state.selectedId);
    if (idx < 0) return;
    pushUndo();
    state.doc.extras.splice(idx, 1);
    state.selectedId = null;
    redraw();
    renderInspector();
  }

  function addExtra(kind) {
    if (state.mode !== "edit") setMode("edit");
    pushUndo();
    const P = state.doc.plot;
    const cx = P.left + P.width / 2;
    const cy = P.top + P.height / 2;
    let el;
    if (kind === "text") {
      el = {
        id: uid(), kind: "text", text: "双击编辑图注", x: cx, y: P.top + 88,
        fontSize: 15, bold: false, italic: false, color: "#1a2430", align: "center",
        bg: "#fffdf3", borderColor: "#d9b96f", borderWidth: 1, padX: 9, padY: 5,
        rotation: 0, visible: true, locked: false
      };
    } else if (kind === "arrow") {
      el = {
        id: uid(), kind: "arrow", x1: cx - 75, y1: cy - 55, x2: cx, y2: cy,
        color: "#c7102d", width: 2.2, dash: "solid", head: "end", visible: true, locked: false
      };
    } else if (kind === "rect") {
      el = {
        id: uid(), kind: "rect", x: cx - 70, y: cy - 45, w: 140, h: 90,
        color: "#1266bc", width: 2, dash: "dash", fill: "#1266bc", fillAlpha: 0.08,
        radius: 3, visible: true, locked: false
      };
    } else {
      el = {
        id: uid(), kind: "ellipse", x: cx - 65, y: cy - 45, w: 130, h: 90,
        color: "#c7102d", width: 2, dash: "solid", fill: "#c7102d", fillAlpha: 0.06,
        visible: true, locked: false
      };
    }
    state.doc.extras.push(el);
    state.selectedId = el.id;
    redraw();
    renderInspector();
    if (kind === "text") openInlineEditor(el);
  }

  function svgPoint(e) {
    const rect = $("paper").getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * DOC_W,
      y: ((e.clientY - rect.top) / rect.height) * DOC_H
    };
  }

  function snapMove(val, targets, tol = 7) {
    for (const t of targets) {
      if (Math.abs(val - t) <= tol) return { v: t, snapped: t };
    }
    return { v: val, snapped: null };
  }

  function openInlineEditor(el, legendKey = null) {
    if (state.inlineCommit) state.inlineCommit(true);
    const paper = $("paper").getBoundingClientRect();
    const sx = paper.width / DOC_W;
    const sy = paper.height / DOC_H;
    const inp = $("inlineEdit");
    let left, top, w, h, fs, initial, onApply;
    if (legendKey) {
      const lay = getLegendLayout(state.doc.legend);
      const pos = lay.positions.find(p => p.key === legendKey);
      if (!pos) return;
      left = pos.textX * sx - 4;
      top = (pos.y - pos.rowH / 2) * sy - 2;
      w = Math.max(150, (pos.cellW - pos.swW) * sx + 28);
      h = Math.max(24, pos.rowH * sy + 4);
      fs = Math.max(11, lay.fs * sy);
      initial = state.doc.legend.items[legendKey].label;
      onApply = val => {
        if (val !== initial) {
          pushUndo();
          state.doc.legend.items[legendKey].label = val;
          state.doc.legend.items[legendKey].customLabel = true;
        }
      };
    } else {
      const box = getTextBox(el);
      const isVert = Math.abs(((el.rotation || 0) % 180) + 180) % 180 > 45 && Math.abs(((el.rotation || 0) % 180) + 180) % 180 < 135;
      if (isVert) {
        w = Math.max(180, Math.min(360, box.w * sx + 28));
        h = Math.max(30, box.h * sy + 12);
        left = el.x * sx - w / 2;
        top = el.y * sy - h / 2;
      } else {
        w = Math.max(160, box.w * sx + 24);
        h = Math.max(28, box.h * sy + 10);
        if (el.align === "left") left = box.left * sx;
        else if (el.align === "right") left = (box.left + box.w) * sx - w;
        else left = (box.left + box.w / 2) * sx - w / 2;
        top = (el.y - box.h / 2) * sy - 4;
      }
      fs = Math.max(11, box.fs * sy);
      initial = el.text;
      onApply = val => {
        if (val !== initial) {
          pushUndo();
          el.text = val;
          if (el.role) el.autoBind = false;
        }
      };
    }
    inp.maxLength = legendKey ? 120 : 500;
    inp.style.left = clamp(left, 4, Math.max(4, paper.width - w - 4)) + "px";
    inp.style.top = clamp(top, 4, Math.max(4, paper.height - h - 4)) + "px";
    inp.style.width = Math.min(w, paper.width - 8) + "px";
    inp.style.height = h + "px";
    inp.style.fontSize = fs + "px";
    inp.value = initial;
    inp.hidden = false;
    let hasFocused = false;
    inp.onfocus = () => { hasFocused = true; };
    requestAnimationFrame(() => { inp.focus(); inp.select(); });

    const finish = commit => {
      if (!state.inlineCommit) return;
      state.inlineCommit = null;
      inp.hidden = true;
      inp.onfocus = null;
      inp.onblur = null;
      inp.onkeydown = null;
      if (commit) onApply(inp.value);
      redraw();
      renderInspector();
    };
    state.inlineCommit = finish;
    inp.onblur = () => { if (hasFocused) finish(true); };
    inp.onkeydown = e => {
      if (e.key === "Escape") { e.preventDefault(); finish(false); }
      else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); finish(true); }
    };
  }

  function parseAlpha(text) {
    const s = String(text ?? "").trim();
    if (!s) throw Error("请填写下延阻尼 α（1e-8 至 1）");
    const v = Number(s);
    if (!Number.isFinite(v) || v < 1e-8 || v > 1) throw Error("下延阻尼 α 应在 1e-8 至 1 之间");
    return v;
  }

  function parseDist(text) {
    const s = String(text ?? "").trim();
    if (!s) throw Error("请填写延拓距离（m）");
    const v = Number(s);
    if (!Number.isFinite(v) || v <= 0) throw Error("延拓距离须为正数");
    return v;
  }

  function setSolvingUi(busy) {
    if (busy) closeMenus();
    for (const id of ["exportPng", "dataBtn", "applyBtn", "channel", "surface", "inputSource", "dist", "alpha"]) {
      const el = $(id);
      if (el) el.disabled = busy;
    }
    $("busy").hidden = !busy;
    if (!busy) $("busy").textContent = "后台求解等效源…";
  }

  // Keep unfinished edits separate from the inputs that produced the visible curves.
  const channelDrafts=new Map();
  function draftKey(){return JSON.stringify([state.payload?.epoch,state.payload?.lineId,$("channel").value])}
  function storeInputs(key,value){
    channelDrafts.delete(key);
    channelDrafts.set(key,value);
    if(channelDrafts.size>64)channelDrafts.delete(channelDrafts.keys().next().value);
  }
  function rememberDraft(){
    const key=draftKey();
    storeInputs(key,{...channelDrafts.get(key),draft:{dist:$("dist").value,alpha:$("alpha").value}});
    inputNotice("参数有改动，请重算后再应用或导出",true);
  }
  async function refreshInput(){
    const key=draftKey(),slot=channelDrafts.get(key),token=state.payload.token;
    const record=state.payload.series[$("channel").value],source=$("inputSource");
    const last=slot?.last?.token===token?slot.last:null;
    source.options[1].disabled=!record?.count;
    source.value=record?.count?(last?.source??"processed"):"raw";
    const plane=record?.processed?.continued&&!record.processed.draped;
    $("surface").value=last?.surface??(plane?"fft":"drape");
    $("dist").value=slot?.last?.dist??state.payload.defaultDist??50;
    $("alpha").value=slot?.last?.alpha??state.payload.defaultAlpha??.0025;
    await recompute({resetView:true});
    if(key===draftKey()&&token===state.payload?.token&&slot?.draft&&!state.stale){
      $("dist").value=slot.draft.dist;$("alpha").value=slot.draft.alpha;
      rememberDraft();
    }
  }
  function inputNotice(message="",warning=false){
    const box=$("inputState");
    box.textContent=message;
    box.classList.toggle("stale",warning);
  }
  function validPreview(){
    const c=state.computed;
    if(!c||c.token!==state.payload?.token||state.stale||state.workerAbort||c.channel!==$("channel").value||
        c.source!==$("inputSource").value||c.surface!==$("surface").value||c.dist!==Number($("dist").value)||c.alpha!==Number($("alpha").value)){
      toast(state.stale?"预览已过期，请同步测线":"输入或参数已改变，请先重算",true);return false;
    }
    return true;
  }

  async function recompute({ preserveView = false, resetView = false } = {}) {
    if (!state.payload?.series) return;
    const ch = $("channel").value || state.channel;
    if(state.stale){toast("预览已过期，请先同步测线",true);return}
    const base = state.payload.series[ch];
    const source=$("inputSource").value;
    const s=source==="processed"?base?.processed:base;
    const token=state.payload.token;
    if (!s) {
      state.computed = null;
      redraw();
      return;
    }
    let dist, alpha;
    try {
      if(s.invalid)throw Error(s.invalid);
      if(s.changedUnit)throw Error("处理链改变了场值单位，请改选原始观测");
      if(s.draped)throw Error("处理链已经沿地形延拓，请改选原始观测");
      if($("surface").value==="drape"&&(!s.hasZ||s.continued))throw Error(s.continued?"当前场已归算或延拓，请选水平 FFT 或原始观测":"缺少高程，不能沿地形延拓");
      dist = parseDist($("dist").value);
      alpha = parseAlpha($("alpha").value);
    } catch (err) {
      inputNotice(err.message+"　已保留上一次预览。",true);
      toast(err.message, true);
      return;
    }

    if (state.workerAbort) state.workerAbort.abort();
    const abort = new AbortController();
    state.workerAbort = abort;

    const { rows, heights } = s;
    const surface=$("surface").value;
    const runSync = () => {
      const upInfo = {}, downInfo = {};
      if(surface==="fft"){
        const options={alpha,selection:"manual"},field=[0,0,0,0];
        const up=transformSignal(rows,"up",dist,field,options,upInfo);
        const down=transformSignal(rows,"down",dist,field,options,downInfo);
        upInfo.converged=downInfo.converged=true;
        return {up,down,upInfo,downInfo};
      }
      const up = Continuation.drape(rows, heights, dist, 0.0001, upInfo);
      const down = Continuation.drape(rows, heights, -dist, alpha, downInfo);
      return { up, down, upInfo, downInfo };
    };

    try {
      let result;
      if (surface==="drape"&&rows.length > 256) {
        setSolvingUi(true);
        const job = Continuation.prepare(runSync, abort.signal, pct => {
          $("busy").textContent = `后台求解等效源… ${pct}%`;
        });
        if (job) await job;
        result = runSync();
      } else {
        result = runSync();
      }
      if (abort.signal.aborted) return;
      if(token!==state.payload?.token||state.stale)return;
      state.channel = ch;
      storeInputs(draftKey(),{last:{dist,alpha,source,surface,token}});
      state.dist = dist;
      state.alpha = alpha;
      state.computed = {
        channel: ch,
        lineId: state.payload.lineId,
        lineName: state.payload.lineName || "当前测线",
        token,source,separate:source==="raw"&&base.count>0,unit:s.unit,hasZ:s.hasZ&&s.knownSurface,
        label: base.label,
        symbol: base.symbol,
        dist,
        alpha,
        surface,knownSurface:s.hasZ&&s.knownSurface&&(surface==="drape"||heights.every(h=>Math.abs(h-heights[0])<1e-6)),
        reference:base.reference?.length===rows.length&&base.reference.every((a,i)=>a[0]===rows[i][0])?base.reference:null,referenceName:base.referenceName,
        raw: rows,
        heights,
        up: result.up,
        down: result.down,
        upInfo: result.upInfo,
        downInfo: result.downInfo
      };
      $("refClear").disabled=!base.reference;
      const separate=state.computed.separate,english=document.documentElement.lang==="en";
      inputNotice([state.computed.lineName,base.label,s.unit,source==="processed"?(english?"Processed ":"当前处理链 ")+base.count:(english?"Raw":"原始观测"),
        surface==="fft"?"FFT":(english?"Drape":"沿地形"),dist+" m",separate?(english?"Apply creates a new line":"应用将另建结果测线"):""].filter(Boolean).join("　/　"));
      for(const b of document.querySelectorAll("[data-apply]")){
        const up=b.dataset.apply==="up";
        b.textContent=english?((up?"Upward":"Downward")+(separate?" to new line":" to pipeline")):((up?"上延":"下延")+(separate?"另建结果测线":"追加至处理链"));
      }
      syncAutoLabels();
      state.fullView = computeFullView(state.computed);
      if (!preserveView || resetView || !state.view) state.view = { ...state.fullView };
      autoPlaceLegend();
      redraw();
      if (state.mode === "edit") renderInspector();
    } catch (err) {
      if (abort.signal.aborted) return;
      inputNotice(err.message+"　已保留上一次预览。",true);
      toast(err.message || "延拓计算失败", true);
    } finally {
      if (state.workerAbort === abort) {
        state.workerAbort = null;
        setSolvingUi(false);
      }
    }
  }

  function applyPayload(payload) {
    state.workerAbort?.abort();
    state.computed=null;state.hoverIdx = null;
    if (!payload || !payload.series) {
      state.payload = null;
      state.computed = null;
      redraw();
      return;
    }
    if(payload.epoch!==state.payload?.epoch)channelDrafts.clear();
    state.payload = payload;state.stale=false;
    const keys = Object.keys(payload.series);
    const sel = $("channel");
    const prev = sel.value;
    sel.replaceChildren();
    for (const k of keys) sel.add(new Option(payload.series[k].label, k));
    if (keys.includes(prev)) sel.value = prev;
    else if (payload.defaultChannel && keys.includes(payload.defaultChannel)) sel.value = payload.defaultChannel;
    if (payload.dpi === 600 || payload.dpi === 300) {
      $("dpi").value = String(payload.dpi);
      state.dpi = payload.dpi;
    }
    const isEn = typeof gwLoadSettings === "function" && gwLoadSettings().lang === "en-US";
    if (typeof gwTranslateDom === "function") gwTranslateDom(isEn ? "en-US" : "zh-CN", sel);
    document.title = `${payload.lineName ? payload.lineName + " · " : ""}${isEn ? "Drape Continuation" : "沿地形延拓对比"}　GravWeave beta v0.2.7`;
    refreshInput();
  }

  function pngWithResolution(canvas, dpi) {
    const png = atob(canvas.toDataURL("image/png").split(",")[1]);
    const block = new Uint8Array(21);
    const dv = new DataView(block.buffer);
    dv.setUint32(0, 9);
    block.set([112, 72, 89, 115], 4);
    const ppm = Math.round(dpi / 0.0254);
    dv.setUint32(8, ppm);
    dv.setUint32(12, ppm);
    block[16] = 1;
    let crc = 0xffffffff;
    for (let i = 4; i < 17; i++) {
      crc ^= block[i];
      for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    dv.setUint32(17, (crc ^ 0xffffffff) >>> 0);
    let pos = 33;
    for (let i = 33; i + 12 < png.length;) {
      const size = png.charCodeAt(i) * 16777216 + png.charCodeAt(i + 1) * 65536 + png.charCodeAt(i + 2) * 256 + png.charCodeAt(i + 3);
      if (png.slice(i + 4, i + 8) === "pHYs") return btoa(png.slice(0, i) + String.fromCharCode(...block) + png.slice(i + 12 + size));
      if (png.slice(i + 4, i + 8) === "IDAT") { pos = i; break; }
      i += size + 12;
    }
    return btoa(png.slice(0, pos) + String.fromCharCode(...block) + png.slice(pos));
  }

  function buildExportSvg(useZoom = false) {
    const c = state.computed;
    const bounds = useZoom && state.view ? state.view : computeFullView(c);
    const L = plotTransforms(bounds);
    const svg = svgEl("svg", { xmlns: SVG_NS, viewBox: `0 0 ${DOC_W} ${DOC_H}`, width: DOC_W, height: DOC_H });
    svg.appendChild(svgEl("rect", { width: DOC_W, height: DOC_H, fill: "#ffffff" }));
    const defs = svgEl("defs");
    const clip = svgEl("clipPath", { id: "plotClip" });
    clip.appendChild(svgEl("rect", { x: L.left, y: L.top, width: L.width, height: L.height }));
    defs.appendChild(clip);
    svg.appendChild(defs);

    const xTicks = makeTicks(bounds.x0, bounds.x1, Math.max(5, Math.floor(L.width / 110)));
    const yTicks = makeTicks(bounds.y0, bounds.y1, Math.max(4, Math.floor(L.height / 75)));
    if (state.doc.grid.show) {
      for (const xv of xTicks) {
        const px = L.X(xv);
        if (px > L.left && px < L.right) svg.appendChild(svgEl("line", { x1: px, y1: L.top, x2: px, y2: L.bottom, stroke: state.doc.grid.color, "stroke-width": 1 }));
      }
      for (const yv of yTicks) {
        const py = L.Y(yv);
        if (py > L.top && py < L.bottom) svg.appendChild(svgEl("line", { x1: L.left, y1: py, x2: L.right, y2: py, stroke: state.doc.grid.color, "stroke-width": 1 }));
      }
    }
    if (state.doc.zeroLine.show && bounds.y0 <= 0 && bounds.y1 >= 0) {
      const zy = L.Y(0);
      svg.appendChild(svgEl("line", { x1: L.left, y1: zy, x2: L.right, y2: zy, stroke: state.doc.zeroLine.color, "stroke-width": 1.05 }));
    }

    const curvesG = svgEl("g", { "clip-path": "url(#plotClip)" });
    const markerStep = c.raw.length > 400 ? Math.ceil(c.raw.length / 220) : 1;
    for (const k of activeKeys()) {
      const item = state.doc.legend.items[k];
      if (!item.visible) continue;
      const rows = c[k];
      const d = rows.map(([x, y], j) => `${j === 0 ? "M" : "L"}${L.X(x).toFixed(2)} ${L.Y(y).toFixed(2)}`).join(" ");
      const da = dashArray(item.dash, 1);
      const attrs = { d, fill: "none", stroke: item.color, "stroke-width": item.width, "stroke-linejoin": "round", "stroke-linecap": "round" };
      if (da.length) attrs["stroke-dasharray"] = da.join(" ");
      curvesG.appendChild(svgEl("path", attrs));
      if (item.marker !== "none") {
        for (let j = 0; j < rows.length; j += markerStep) {
          const mk = svgMarkerNode(item.marker, L.X(rows[j][0]), L.Y(rows[j][1]), item.color, 1);
          if (mk) curvesG.appendChild(mk);
        }
      }
    }
    svg.appendChild(curvesG);
    svg.appendChild(svgEl("rect", { x: L.left, y: L.top, width: L.width, height: L.height, fill: "none", stroke: "#2b3642", "stroke-width": 1.25 }));

    for (const xv of xTicks) {
      const px = L.X(xv);
      if (px < L.left - 1 || px > L.right + 1) continue;
      svg.appendChild(svgEl("line", { x1: px, y1: L.bottom, x2: px, y2: L.bottom + 6, stroke: "#2b3642", "stroke-width": 1.1 }));
      svg.appendChild(svgEl("text", { x: px, y: L.bottom + 18, "font-family": FONT, "font-size": 12.5, fill: "#1f2933", "text-anchor": "middle", "dominant-baseline": "central" }, fmtNum(xv, 7)));
    }
    for (const yv of yTicks) {
      const py = L.Y(yv);
      if (py < L.top - 1 || py > L.bottom + 1) continue;
      svg.appendChild(svgEl("line", { x1: L.left - 6, y1: py, x2: L.left, y2: py, stroke: "#2b3642", "stroke-width": 1.1 }));
      svg.appendChild(svgEl("text", { x: L.left - 10, y: py, "font-family": FONT, "font-size": 12.5, fill: "#1f2933", "text-anchor": "end", "dominant-baseline": "central" }, fmtNum(yv, 6)));
    }

    for (const role of ["title", "xlabel", "ylabel"]) {
      if (state.doc[role].visible) svg.appendChild(buildTextSvgGroup(state.doc[role], false).g);
    }
    for (const el of state.doc.extras) {
      if (el.visible) svg.appendChild(buildExtraSvgGroup(el, false));
    }
    if (state.doc.legend.visible) svg.appendChild(buildLegendSvgGroup(state.doc.legend, false).g);
    return new XMLSerializer().serializeToString(svg);
  }

  function exportPng(useZoom = false) {
    if(!validPreview())return;
    const c = state.computed;
    if(!validPreview())return;
    const dpi = Number($("dpi").value) === 600 ? 600 : 300;
    const scale = dpi / 100;
    const off = document.createElement("canvas");
    try {
      off.width = Math.round(DOC_W * scale);
      off.height = Math.round(DOC_H * scale);
      const ctx = off.getContext("2d");
      const bounds = useZoom && state.view ? state.view : computeFullView(c);
      renderFullDocToCanvas(ctx, c, bounds, scale);
      post({
        type: "save",
        ext: "png",
        name: `${c.channel}_${c.surface}_${fmtNum(c.dist, 6)}m${useZoom ? "_zoom" : ""}.png`,
        data: pngWithResolution(off, dpi)
      });
    } finally {
      off.width = 0;
      off.height = 0;
    }
  }

  function validateTemplate(obj) {
    const isPlain = v => v != null && typeof v === "object" && !Array.isArray(v);
    const numIn = (v, lo, hi, msg) => {
      const n = Number(v);
      if (typeof v !== "number" || !Number.isFinite(n) || n < lo || n > hi) throw Error(msg);
      return n;
    };
    const boolVal = (v, def, msg) => {
      if (v === undefined) return def;
      if (typeof v !== "boolean") throw Error(msg);
      return v;
    };
    const enumVal = (v, list, def, msg) => {
      if (v === undefined) return def;
      if (!list.includes(v)) throw Error(msg);
      return v;
    };
    const hexVal = (v, allowEmpty, msg) => {
      if (allowEmpty && v === "") return "";
      if (!isHexColor(v)) throw Error(msg);
      return v;
    };

    if (!isPlain(obj) || obj.version !== 1 || !isPlain(obj.title) || !isPlain(obj.xlabel) || !isPlain(obj.ylabel) || !isPlain(obj.legend) || !Array.isArray(obj.extras)) {
      throw Error("版式模板格式无效");
    }
    if (obj.extras.length > 80) throw Error("标注图元超过上限 (80)");

    const defDoc = makeDefaultDoc(null);
    let plot = defDoc.plot;
    if (obj.plot !== undefined) {
      if (!isPlain(obj.plot)) throw Error("模板绘图区配置损坏");
      const left = numIn(obj.plot.left, 0, DOC_W - 20, "绘图区 left 越界");
      const top = numIn(obj.plot.top, 0, DOC_H - 20, "绘图区 top 越界");
      const width = numIn(obj.plot.width, 20, DOC_W - left, "绘图区 width 越界");
      const height = numIn(obj.plot.height, 20, DOC_H - top, "绘图区 height 越界");
      plot = { left, top, width, height };
    }

    let grid = defDoc.grid;
    if (obj.grid !== undefined) {
      if (!isPlain(obj.grid)) throw Error("模板网格线配置损坏");
      grid = { show: boolVal(obj.grid.show, true, "网格线 show 须为布尔值"), color: hexVal(obj.grid.color, false, "网格线颜色格式无效") };
    }

    let zeroLine = defDoc.zeroLine;
    if (obj.zeroLine !== undefined) {
      if (!isPlain(obj.zeroLine)) throw Error("模板零值线配置损坏");
      zeroLine = { show: boolVal(obj.zeroLine.show, true, "零值线 show 须为布尔值"), color: hexVal(obj.zeroLine.color, false, "零值线颜色格式无效") };
    }

    const normText = (src, id, role = null) => {
      if (!isPlain(src) || typeof src.text !== "string" || src.text.length > 500) throw Error("模板文字节点损坏");
      const out = {
        id,
        kind: "text",
        text: src.text,
        x: numIn(src.x, 0, DOC_W, "文字坐标 x 越界"),
        y: numIn(src.y, 0, DOC_H, "文字坐标 y 越界"),
        fontSize: numIn(src.fontSize ?? 14, 6, 96, "文字字号应在 6 至 96 之间"),
        bold: boolVal(src.bold, false, "文字 bold 须为布尔值"),
        italic: boolVal(src.italic, false, "文字 italic 须为布尔值"),
        color: hexVal(src.color ?? "#111a24", false, "文字颜色格式无效"),
        align: enumVal(src.align, ["left", "center", "right"], "center", "文字对齐方式无效"),
        bg: hexVal(src.bg ?? "", true, "文字背景色格式无效"),
        borderColor: hexVal(src.borderColor ?? "#b8c3cf", false, "文字边框颜色格式无效"),
        borderWidth: numIn(src.borderWidth ?? 0, 0, 12, "文字边框宽度越界"),
        padX: numIn(src.padX ?? 6, 0, 40, "文字横向留白越界"),
        padY: numIn(src.padY ?? 2, 0, 40, "文字纵向留白越界"),
        rotation: numIn(src.rotation ?? 0, -180, 180, "文字旋转角度越界"),
        visible: boolVal(src.visible, true, "文字 visible 须为布尔值"),
        locked: boolVal(src.locked, false, "文字 locked 须为布尔值")
      };
      if (role) {
        out.role = role;
        out.autoBind = boolVal(src.autoBind, false, "文字 autoBind 须为布尔值");
      }
      return out;
    };

    const legSrc = obj.legend;
    if (!isPlain(legSrc.items)) throw Error("模板图例节点损坏");
    const items = {};
    for (const k of [...SERIES_KEYS,"reference"]) {
      const it = k==="reference" && !legSrc.items[k] ? referenceStyle() : legSrc.items[k];
      if (!isPlain(it) || typeof it.label !== "string" || it.label.length > 120) throw Error(`模板图例项 ${k} 损坏`);
      items[k] = {
        label: it.label,
        customLabel: boolVal(it.customLabel, false, "图例 customLabel 须为布尔值"),
        color: hexVal(it.color, false, `图例项 ${k} 颜色无效`),
        width: numIn(it.width, 0.2, 12, `图例项 ${k} 线宽越界`),
        dash: enumVal(it.dash, ["solid", "dash", "dot"], "solid", `图例项 ${k} 线型无效`),
        marker: enumVal(it.marker, ["circle", "square", "triangle", "none"], "circle", `图例项 ${k} 标记无效`),
        visible: boolVal(it.visible, true, `图例项 ${k} visible 须为布尔值`)
      };
    }
    const legend = {
      id: "legend",
      kind: "legend",
      x: numIn(legSrc.x, 0, DOC_W, "图例坐标 x 越界"),
      y: numIn(legSrc.y, 0, DOC_H, "图例坐标 y 越界"),
      manualPos: boolVal(legSrc.manualPos, true, "图例 manualPos 须为布尔值"),
      layout: enumVal(legSrc.layout, ["vertical", "horizontal"], "vertical", "图例排列方式无效"),
      fontSize: numIn(legSrc.fontSize ?? 13, 6, 48, "图例字号越界"),
      bg: hexVal(legSrc.bg ?? "#ffffff", false, "图例底色无效"),
      bgAlpha: numIn(legSrc.bgAlpha ?? 0.94, 0, 1, "图例透明度越界"),
      borderColor: hexVal(legSrc.borderColor ?? "#adb8c4", false, "图例边框色无效"),
      borderWidth: numIn(legSrc.borderWidth ?? 1, 0, 12, "图例边框宽度越界"),
      radius: numIn(legSrc.radius ?? 2, 0, 40, "图例圆角越界"),
      visible: boolVal(legSrc.visible, true, "图例 visible 须为布尔值"),
      locked: boolVal(legSrc.locked, false, "图例 locked 须为布尔值"),
      items
    };

    const seenIds = new Set(["title", "xlabel", "ylabel", "legend"]);
    const extras = obj.extras.map(raw => {
      if (!isPlain(raw)) throw Error("模板标注图元损坏");
      if (typeof raw.id !== "string" || !raw.id || raw.id.length > 64 || seenIds.has(raw.id)) {
        throw Error("模板标注图元 id 无效或重复");
      }
      seenIds.add(raw.id);
      if (raw.kind === "text") return normText(raw, raw.id, null);
      if (raw.kind === "arrow") {
        return {
          id: raw.id,
          kind: "arrow",
          x1: numIn(raw.x1, 0, DOC_W, "箭头 x1 越界"),
          y1: numIn(raw.y1, 0, DOC_H, "箭头 y1 越界"),
          x2: numIn(raw.x2, 0, DOC_W, "箭头 x2 越界"),
          y2: numIn(raw.y2, 0, DOC_H, "箭头 y2 越界"),
          color: hexVal(raw.color ?? "#c7102d", false, "箭头颜色无效"),
          width: numIn(raw.width ?? 2, 0.2, 20, "箭头线宽越界"),
          dash: enumVal(raw.dash, ["solid", "dash", "dot"], "solid", "箭头线型无效"),
          head: enumVal(raw.head, ["end", "both", "none"], "end", "箭头样式无效"),
          visible: boolVal(raw.visible, true, "箭头 visible 须为布尔值"),
          locked: boolVal(raw.locked, false, "箭头 locked 须为布尔值")
        };
      }
      if (raw.kind === "rect" || raw.kind === "ellipse") {
        const x = numIn(raw.x, 0, DOC_W - 2, "形状 x 越界");
        const y = numIn(raw.y, 0, DOC_H - 2, "形状 y 越界");
        const w = numIn(raw.w, 2, DOC_W - x, "形状宽度越界");
        const h = numIn(raw.h, 2, DOC_H - y, "形状高度越界");
        const shape = {
          id: raw.id,
          kind: raw.kind,
          x, y, w, h,
          color: hexVal(raw.color ?? "#1266bc", false, "形状边框色无效"),
          width: numIn(raw.width ?? 2, 0, 20, "形状边框宽度越界"),
          dash: enumVal(raw.dash, ["solid", "dash", "dot"], "solid", "形状线型无效"),
          fill: hexVal(raw.fill ?? "", true, "形状填充色无效"),
          fillAlpha: numIn(raw.fillAlpha ?? 0, 0, 1, "形状透明度越界"),
          visible: boolVal(raw.visible, true, "形状 visible 须为布尔值"),
          locked: boolVal(raw.locked, false, "形状 locked 须为布尔值")
        };
        if (raw.kind === "rect") shape.radius = numIn(raw.radius ?? 0, 0, 100, "矩形圆角越界");
        return shape;
      }
      throw Error("模板包含不支持的标注图元类型");
    });

    return {
      version: 1,
      plot,
      grid,
      zeroLine,
      title: normText(obj.title, "title", "title"),
      xlabel: normText(obj.xlabel, "xlabel", "xlabel"),
      ylabel: normText(obj.ylabel, "ylabel", "ylabel"),
      legend,
      extras
    };
  }

  function exportData(kind) {
    const c = state.computed;
    if (kind === "tpl-load") { $("tplFile").click(); return; }
    if (kind === "tpl-save") {
      post({ type: "save", ext: "json", name: `cont_layout_${c ? c.channel : "tpl"}.json`, data: JSON.stringify(state.doc, null, 2) });
      return;
    }
    if(!validPreview())return;
    if (kind === "png-zoom") return exportPng(true);
    const dStr = fmtNum(c.dist, 6);
    if (kind === "svg") {
      post({ type: "save", ext: "svg", name: `${c.channel}_${c.surface}_${dStr}m.svg`, data: buildExportSvg(false) });
    } else if (kind === "up-dat" || kind === "down-dat") {
      const isUp = kind === "up-dat";
      const rows = isUp ? c.up : c.down;
      const shift = isUp ? c.dist : -c.dist;
      const text = !c.knownSurface ? rows.map(([x,v])=>[fmtG15(x),fmtG15(v)].join("\t")).join("\n")+"\n" : rows.map(([x, v], i) => `${fmtG15(x)}\t${fmtG15(-(c.heights[i] + shift))}\t${fmtG15(v)}`).join("\n") + "\n";
      post({ type: "save", ext: "dat", name: `${isUp ? "up" : "dw"}_${c.channel}_${dStr}m.dat`, data: text });
    } else if (kind === "csv") {
      const header = `测线距离_m,输入高程_m,输入d_m,输入场_${c.unit},上延d_m,上延_${c.unit},下延d_m,下延_${c.unit}`;
      const lines = c.raw.map(([x, rv], i) => {
        const h = c.heights[i];
        return [x, c.hasZ?h:null, c.hasZ?-h:null, rv, c.knownSurface?-(h+c.dist):null, c.up[i][1], c.knownSurface?-(h-c.dist):null, c.down[i][1]].map(v=>v===null?"":fmtG15(v)).join(",");
      });
      post({ type: "save", ext: "csv", name: `${c.surface}_${c.channel}_${dStr}m.csv`, data: "\uFEFF" + header + "\r\n" + lines.join("\r\n") + "\r\n" });
    } else if (kind === "json") {
      post({
        type: "save",
        ext: "json",
        name: `${c.surface}_${c.channel}_${dStr}m.json`,
        data: JSON.stringify({
          lineName: c.lineName,source:c.source,
          channel: c.channel,
          unit: c.unit,
          method: c.surface==="fft"?"fft-horizontal":"drape-equivalent-source-2d",knownSurface:c.knownSurface,reference:c.reference,
          distance: c.dist,
          downAlpha: c.alpha,
          diagnostics: { up: c.upInfo, down: c.downInfo },
          rows: c.raw.map(([x, rv], i) => ({ x, h:c.hasZ?c.heights[i]:null, d:c.hasZ?-c.heights[i]:null, raw: rv, up: c.up[i][1], down: c.down[i][1] }))
        }, null, 2)
      });
    }
  }

  function closeMenus() {
    $("applyMenu").hidden = true;
    $("dataMenu").hidden = true;
  }

  function toggleMenu(menuEl) {
    const willOpen = menuEl.hidden;
    closeMenus();
    menuEl.hidden = !willOpen;
  }

  function nearestIndex(xVal) {
    const rows = state.computed?.raw;
    if (!rows?.length) return null;
    let lo = 0, hi = rows.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rows[mid][0] < xVal) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0 && Math.abs(rows[lo - 1][0] - xVal) <= Math.abs(rows[lo][0] - xVal)) return lo - 1;
    return lo;
  }

  function bindEvents() {
    $("surface").onchange=()=>recompute({resetView:true});
    $("refLoad").onclick=()=>{closeMenus();$("refFile").click();};
    $("refClear").onclick=()=>{
      closeMenus();
      const source=state.payload?.series?.[state.channel];
      if(source){delete source.reference;delete source.referenceName;recompute({resetView:true});}
    };
    $("refFile").onchange=async e=>{
      const file=e.target.files[0],c=state.computed;
      e.target.value="";
      if(!file||!c)return;
      try{
        check(file.size<=4*1024*1024,"参考文件过大");
        const lines=(await file.text()).trim().split(/\r?\n/).filter(s=>s.trim()&&!s.trim().startsWith("#"));
        check(lines.length===c.raw.length,"参考数据应与当前测线等点数、同里程，且无表头");
        const reference=lines.map((line,i)=>{
          const parts=line.trim().split(/[\s,]+/).map(Number);
          check((parts.length===2||parts.length===3)&&parts.every(Number.isFinite)&&Math.abs(parts[0]-c.raw[i][0])<=1e-5,"参考第 "+(i+1)+" 行格式或里程不匹配");
          check(!/^[,]|[,]$|,\s*,/.test(line.trim()),"参考行存在空字段");
          return [c.raw[i][0],parts.at(-1)];
        });
        check(state.computed===c,"测线已改变，请重新载入");
        Object.assign(state.payload.series[c.channel],{reference,referenceName:file.name});
        state.doc.legend.items.reference.visible=true;
        await recompute({resetView:true});
      }catch(err){toast(err.message,true);}
    };
    $("recalc").onclick = () => recompute({ preserveView: false });
    $("channel").onchange = refreshInput;
    $("inputSource").onchange = () => recompute({resetView:true});
    $("dist").oninput=$("alpha").oninput=rememberDraft;
    $("dist").onkeydown = $("alpha").onkeydown = e => {
      if (e.key === "Enter") { e.preventDefault(); recompute({ preserveView: false }); }
    };
    $("dpi").onchange = () => { state.dpi = Number($("dpi").value); };
    $("modeView").onclick = () => setMode("view");
    $("modeEdit").onclick = () => setMode("edit");
    $("undoBtn").onclick = undo;
    $("redoBtn").onclick = redo;
    $("resetView").onclick = () => {
      if (!state.computed) return;
      state.fullView = computeFullView(state.computed);
      state.view = { ...state.fullView };
      redraw();
    };
    $("resetLayout").onclick = () => {
      pushUndo();
      state.doc = makeDefaultDoc(state.computed);
      state.selectedId = null;
      if (state.computed) {
        state.fullView = computeFullView(state.computed);
        state.view = { ...state.fullView };
        autoPlaceLegend();
      }
      redraw();
      renderInspector();
    };
    $("sync").onclick = () => post({ type: "sync" });
    $("exportPng").onclick = () => { closeMenus(); exportPng(false); };
    $("dataBtn").onclick = e => { e.stopPropagation(); toggleMenu($("dataMenu")); };
    $("applyBtn").onclick = e => { e.stopPropagation(); toggleMenu($("applyMenu")); };
    $("dataMenu").onclick = e => {
      const btn = e.target.closest("[data-exp]");
      if (!btn) return;
      closeMenus();
      exportData(btn.dataset.exp);
    };
    $("applyMenu").onclick = e => {
      const btn = e.target.closest("[data-apply]");
      if (!btn) return;
      closeMenus();
      const c = state.computed;
      if (!c) return toast("当前没有可应用的结果", true);
      if(!validPreview())return;
      post({ type: "apply",token:c.token,source:c.source,destination:c.separate?"new":"append", lineId: c.lineId, key: c.channel, surface:c.surface, op: btn.dataset.apply, value: c.dist, alpha: c.alpha });
    };
    $("addText").onclick = () => addExtra("text");
    $("addArrow").onclick = () => addExtra("arrow");
    $("addRect").onclick = () => addExtra("rect");
    $("addEllipse").onclick = () => addExtra("ellipse");
    $("tplFile").onchange = async () => {
      const f = $("tplFile").files[0];
      $("tplFile").value = "";
      if (!f) return;
      const prevDoc = clone(state.doc);
      const prevSel = state.selectedId;
      const prevFull = state.fullView ? { ...state.fullView } : null;
      const prevView = state.view ? { ...state.view } : null;
      try {
        if (f.size > 262144) throw Error("模板文件过大");
        const next = validateTemplate(JSON.parse(await f.text()));
        state.doc = next;
        syncAutoLabels();
        state.selectedId = null;
        if (state.computed) { state.fullView = computeFullView(state.computed); state.view = { ...state.fullView }; }
        redraw();
        renderInspector();
        state.undo.push(prevDoc);
        if (state.undo.length > 40) state.undo.shift();
        state.redo = [];
        syncUndoButtons();
        toast("已载入版式模板");
      } catch (err) {
        state.doc = prevDoc;
        state.selectedId = prevSel;
        state.fullView = prevFull;
        state.view = prevView;
        redraw();
        renderInspector();
        toast(err.message || "载入模板失败", true);
      }
    };
    document.addEventListener("click", closeMenus);

    // Edit layer pointer interactions (PPT-style select / drag / resize / double-click inline edit)
    const editSvg = $("editLayer");
    let lastTap = null;
    editSvg.onpointerdown = e => {
      if (state.mode !== "edit") return;
      const pt = svgPoint(e);
      const handle = e.target.dataset?.handle;
      if (handle && state.selectedId) {
        const el = findElement(state.selectedId);
        if (!el || el.locked) return;
        pushUndo();
        editSvg.setPointerCapture(e.pointerId);
        state.drag = { mode: "handle", handle, id: el.id, sx: pt.x, sy: pt.y, start: clone(el) };
        e.preventDefault();
        return;
      }
      const legNode = e.target.closest?.("[data-legend-key]");
      const hit = e.target.closest?.("[data-id]");
      if (!hit) {
        state.selectedId = null;
        lastTap = null;
        redraw();
        renderInspector();
        return;
      }
      const id = hit.dataset.id;
      const legKey = legNode?.dataset?.legendKey || null;
      const now = Date.now();
      const isDouble = lastTap && lastTap.id === id && lastTap.legKey === legKey && (now - lastTap.time) < 420 && Math.hypot(pt.x - lastTap.x, pt.y - lastTap.y) < 8;
      lastTap = isDouble ? null : { id, legKey, time: now, x: pt.x, y: pt.y };
      const el = findElement(id);
      if (!el) return;
      state.selectedId = el.id;
      redraw();
      renderInspector();
      if (isDouble) {
        e.preventDefault();
        if (legKey) {
          if (!state.doc.legend.locked) openInlineEditor(state.doc.legend, legKey);
          return;
        }
        if (el.kind === "text" && !el.locked) {
          openInlineEditor(el);
          return;
        }
      }
      if (!el.locked) {
        editSvg.setPointerCapture(e.pointerId);
        state.drag = { mode: "move", id: el.id, sx: pt.x, sy: pt.y, start: clone(el), pushed: false };
      }
      e.preventDefault();
    };

    editSvg.onpointermove = e => {
      if (state.mode !== "edit" || !state.drag) return;
      const d = state.drag;
      const el = findElement(d.id);
      if (!el) return;
      const pt = svgPoint(e);
      const dx = pt.x - d.sx, dy = pt.y - d.sy;
      if (d.mode === "move" && !d.pushed && Math.hypot(dx, dy) > 2) {
        pushUndo();
        d.pushed = true;
      }
      state.snapGuides = [];
      const P = state.doc.plot;
      const cxTargets = [P.left + P.width / 2, P.left, P.left + P.width];
      const cyTargets = [P.top + P.height / 2, P.top, P.top + P.height];

      if (d.mode === "move") {
        if (el.kind === "arrow") {
          const minDx = -Math.min(d.start.x1, d.start.x2);
          const maxDx = DOC_W - Math.max(d.start.x1, d.start.x2);
          const minDy = -Math.min(d.start.y1, d.start.y2);
          const maxDy = DOC_H - Math.max(d.start.y1, d.start.y2);
          const rdx = clamp(dx, minDx, maxDx);
          const rdy = clamp(dy, minDy, maxDy);
          el.x1 = d.start.x1 + rdx;
          el.y1 = d.start.y1 + rdy;
          el.x2 = d.start.x2 + rdx;
          el.y2 = d.start.y2 + rdy;
        } else if (el.kind === "legend") {
          const lay = getLegendLayout(el);
          let nx = clamp(d.start.x + dx, 4, Math.max(4, DOC_W - lay.w - 4));
          let ny = clamp(d.start.y + dy, 4, Math.max(4, DOC_H - lay.h - 4));
          if (!e.altKey) {
            const sr = snapMove(nx + lay.w, [P.left + P.width - 14]);
            if (sr.snapped != null) { nx = sr.snapped - lay.w; state.snapGuides.push({ x1: sr.snapped, y1: P.top, x2: sr.snapped, y2: P.top + P.height }); }
            const sl = snapMove(nx, [P.left + 14]);
            if (sl.snapped != null) { nx = sl.snapped; state.snapGuides.push({ x1: sl.snapped, y1: P.top, x2: sl.snapped, y2: P.top + P.height }); }
          }
          el.x = nx;
          el.y = ny;
          el.manualPos = true;
        } else if (el.kind === "text") {
          let nx = clamp(d.start.x + dx, 12, DOC_W - 12);
          let ny = clamp(d.start.y + dy, 10, DOC_H - 10);
          if (!e.altKey) {
            const sx = snapMove(nx, cxTargets);
            if (sx.snapped != null) { nx = sx.v; state.snapGuides.push({ x1: sx.snapped, y1: 0, x2: sx.snapped, y2: DOC_H }); }
            const sy = snapMove(ny, cyTargets);
            if (sy.snapped != null) { ny = sy.v; state.snapGuides.push({ x1: 0, y1: sy.snapped, x2: DOC_W, y2: sy.snapped }); }
          }
          el.x = nx;
          el.y = ny;
        } else {
          let nx = clamp(d.start.x + dx, 0, DOC_W - el.w);
          let ny = clamp(d.start.y + dy, 0, DOC_H - el.h);
          if (!e.altKey) {
            const sx = snapMove(nx + el.w / 2, cxTargets);
            if (sx.snapped != null) { nx = sx.v - el.w / 2; state.snapGuides.push({ x1: sx.snapped, y1: 0, x2: sx.snapped, y2: DOC_H }); }
            const sy = snapMove(ny + el.h / 2, cyTargets);
            if (sy.snapped != null) { ny = sy.v - el.h / 2; state.snapGuides.push({ x1: 0, y1: sy.snapped, x2: DOC_W, y2: sy.snapped }); }
          }
          el.x = nx;
          el.y = ny;
        }
      } else if (d.mode === "handle") {
        if (el.kind === "arrow") {
          if (d.handle === "start") { el.x1 = clamp(pt.x, 4, DOC_W - 4); el.y1 = clamp(pt.y, 4, DOC_H - 4); }
          else { el.x2 = clamp(pt.x, 4, DOC_W - 4); el.y2 = clamp(pt.y, 4, DOC_H - 4); }
        } else {
          const st = d.start;
          let x0 = st.x, y0 = st.y, x1 = st.x + st.w, y1 = st.y + st.h;
          if (d.handle.includes("w")) x0 = clamp(pt.x, 0, x1 - 14);
          if (d.handle.includes("e")) x1 = clamp(pt.x, x0 + 14, DOC_W);
          if (d.handle.includes("n")) y0 = clamp(pt.y, 0, y1 - 14);
          if (d.handle.includes("s")) y1 = clamp(pt.y, y0 + 14, DOC_H);
          el.x = x0; el.y = y0; el.w = x1 - x0; el.h = y1 - y0;
        }
      }
      renderEditLayer();
    };

    editSvg.onpointerup = editSvg.onpointercancel = e => {
      if (!state.drag || state.mode !== "edit") return;
      state.drag = null;
      state.snapGuides = [];
      try { editSvg.releasePointerCapture(e.pointerId); } catch {}
      renderEditLayer();
    };

    editSvg.ondblclick = e => {
      if (state.mode === "edit") e.preventDefault();
    };

    // View mode interactions (hover readout / box zoom / wheel zoom / pan / dblclick reset)
    const ov = $("figOverlay");
    ov.oncontextmenu = e => e.preventDefault();
    ov.ondblclick = () => $("resetView").click();

    ov.onpointerdown = e => {
      if (state.mode !== "view" || !state.view) return;
      const pt = svgPoint(e);
      const L = plotTransforms(state.view);
      if (pt.x < L.left || pt.x > L.right || pt.y < L.top || pt.y > L.bottom) return;
      ov.setPointerCapture(e.pointerId);
      const isPan = e.button === 1 || e.button === 2 || state.spaceDown;
      state.drag = { mode: isPan ? "pan" : "zoom", sx: pt.x, sy: pt.y, cx: pt.x, cy: pt.y, startView: { ...state.view } };
      if (isPan) ov.style.cursor = "grabbing";
    };

    ov.onpointermove = e => {
      if (state.mode !== "view" || !state.view || !state.computed) return;
      const pt = svgPoint(e);
      const L = plotTransforms(state.view);
      if (state.drag) {
        state.drag.cx = pt.x;
        state.drag.cy = pt.y;
        if (state.drag.mode === "pan") {
          const sv = state.drag.startView;
          const dx = ((pt.x - state.drag.sx) / L.width) * (sv.x1 - sv.x0);
          const dy = ((pt.y - state.drag.sy) / L.height) * (sv.y1 - sv.y0);
          state.view = { x0: sv.x0 - dx, x1: sv.x1 - dx, y0: sv.y0 + dy, y1: sv.y1 + dy };
          redraw();
        } else {
          redrawOverlay();
        }
        return;
      }
      if (pt.x >= L.left && pt.x <= L.right && pt.y >= L.top && pt.y <= L.bottom) {
        const xv = state.view.x0 + ((pt.x - L.left) / L.width) * (state.view.x1 - state.view.x0);
        state.hoverIdx = nearestIndex(xv);
      } else {
        state.hoverIdx = null;
      }
      updateReadout();
      redrawOverlay();
    };

    ov.onpointerup = e => {
      if (state.mode !== "view" || !state.drag) return;
      const d = state.drag;
      state.drag = null;
      ov.style.cursor = "crosshair";
      try { ov.releasePointerCapture(e.pointerId); } catch {}
      if (d.mode === "zoom" && state.view) {
        const L = plotTransforms(state.view);
        const rx0 = Math.max(L.left, Math.min(d.sx, d.cx));
        const rx1 = Math.min(L.right, Math.max(d.sx, d.cx));
        const ry0 = Math.max(L.top, Math.min(d.sy, d.cy));
        const ry1 = Math.min(L.bottom, Math.max(d.sy, d.cy));
        if (rx1 - rx0 >= 10 && ry1 - ry0 >= 10) {
          const v = state.view;
          const nx0 = v.x0 + ((rx0 - L.left) / L.width) * (v.x1 - v.x0);
          const nx1 = v.x0 + ((rx1 - L.left) / L.width) * (v.x1 - v.x0);
          const ny1 = v.y1 - ((ry0 - L.top) / L.height) * (v.y1 - v.y0);
          const ny0 = v.y1 - ((ry1 - L.top) / L.height) * (v.y1 - v.y0);
          if (nx1 > nx0 && ny1 > ny0) {
            state.view = clampViewSpan({ x0: nx0, x1: nx1, y0: ny0, y1: ny1 }, state.fullView);
            redraw();
            return;
          }
        }
      }
      redrawOverlay();
    };

    ov.onpointercancel = e => {
      if (!state.drag) return;
      state.drag = null;
      ov.style.cursor = "crosshair";
      try { ov.releasePointerCapture(e.pointerId); } catch {}
      redrawOverlay();
    };

    ov.onpointerleave = () => {
      if (state.drag) return;
      state.hoverIdx = null;
      updateReadout();
      redrawOverlay();
    };

    ov.onwheel = e => {
      if (state.mode !== "view" || !state.view) return;
      const pt = svgPoint(e);
      const L = plotTransforms(state.view);
      if (pt.x < L.left || pt.x > L.right || pt.y < L.top || pt.y > L.bottom) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 0.82 : 1.22;
      const v = state.view;
      const fx = (pt.x - L.left) / L.width;
      const fy = (L.bottom - pt.y) / L.height;
      const xSpan = (v.x1 - v.x0) * (!e.altKey ? factor : 1);
      const ySpan = (v.y1 - v.y0) * (!e.shiftKey ? factor : 1);
      const ax = v.x0 + fx * (v.x1 - v.x0);
      const ay = v.y0 + fy * (v.y1 - v.y0);
      state.view = clampViewSpan({ x0: ax - fx * xSpan, x1: ax + (1 - fx) * xSpan, y0: ay - fy * ySpan, y1: ay + (1 - fy) * ySpan }, state.fullView);
      redraw();
    };

    document.addEventListener("keydown", e => {
      const inInput = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName);
      if (e.code === "Space" && !inInput && state.mode === "view") {
        state.spaceDown = true;
        ov.style.cursor = "grab";
      }
      if (e.key === "Escape") {
        closeMenus();
        if (state.inlineCommit) state.inlineCommit(false);
        else if (state.mode === "edit" && state.selectedId) { state.selectedId = null; redraw(); renderInspector(); }
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (state.inlineCommit) state.inlineCommit(true);
        exportPng(false);
      }
      if (inInput) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d" && state.mode === "edit" && state.doc.extras.some(it => it.id === state.selectedId)) {
        e.preventDefault();
        duplicateExtra(state.selectedId);
      }
      if ((e.key === "Delete" || e.key === "Backspace") && state.mode === "edit" && state.doc.extras.some(it => it.id === state.selectedId)) {
        e.preventDefault();
        deleteSelected();
      }
      if (e.key === "Home" && state.mode === "view") { e.preventDefault(); $("resetView").click(); }
      if (state.mode === "edit" && state.selectedId && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
        const el = findElement(state.selectedId);
        if (!el || el.locked) return;
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        pushUndo();
        if (el.kind === "arrow") {
          const rdx = clamp(dx, -Math.min(el.x1, el.x2), DOC_W - Math.max(el.x1, el.x2));
          const rdy = clamp(dy, -Math.min(el.y1, el.y2), DOC_H - Math.max(el.y1, el.y2));
          el.x1 += rdx; el.x2 += rdx; el.y1 += rdy; el.y2 += rdy;
        } else if (el.kind === "legend") {
          const lay = getLegendLayout(el);
          el.x = clamp(el.x + dx, 4, Math.max(4, DOC_W - lay.w - 4));
          el.y = clamp(el.y + dy, 4, Math.max(4, DOC_H - lay.h - 4));
          el.manualPos = true;
        } else if (el.kind === "text") {
          el.x = clamp(el.x + dx, 12, DOC_W - 12);
          el.y = clamp(el.y + dy, 10, DOC_H - 10);
        } else {
          el.x = clamp(el.x + dx, 0, Math.max(0, DOC_W - el.w));
          el.y = clamp(el.y + dy, 0, Math.max(0, DOC_H - el.h));
        }
        redraw();
      }
    });
    document.addEventListener("keyup", e => {
      if (e.code === "Space") {
        state.spaceDown = false;
        if (!state.drag) ov.style.cursor = "crosshair";
      }
    });

    new ResizeObserver(() => redraw()).observe($("desk"));
  }

  function applyContSettings(patch = null) {
    const s = patch && typeof gwSaveSettings === "function" ? gwSaveSettings(patch)
      : (typeof gwLoadSettings === "function" ? gwLoadSettings() : { theme: "light", lang: "zh-CN" });
    document.body.classList.toggle("night", s.theme === "dark");
    document.documentElement.style.setProperty("--gw-ui-font",s.fontSize+"px");
    document.documentElement.lang = s.lang === "en-US" ? "en" : "zh-CN";
    document.title = s.lang === "en-US" ? "Drape Continuation" : "沿地形延拓对比";
    if (typeof gwTranslateDom === "function") gwTranslateDom(s.lang, document.body);
  }

  native?.addEventListener("message", ({ data }) => {
    if (!data) return;
    if (data.event === "settings") { applyContSettings(data.settings); return; }
    if(data.event==="inputStatus"&&state.payload?.token===data.token){
      state.stale=true;state.workerAbort?.abort();inputNotice(data.message,true);return;
    }
    if (data.event === "data") applyPayload(data.payload);
    else if (data.event === "saved") toast(`已保存 ${data.name}`);
    else if (data.event === "error") toast(data.message || "操作失败", true);
  });

  bindEvents();
  applyContSettings();
  post({ type: "ready" });
})();
