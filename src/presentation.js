"use strict";
// E01/E03/E04/E05/E06: Unified theme/DPI check, bilingual paper cartography spec,
// 3D distance/area measurements, batch atlas integrity planner, and scientific report builder.

const THEME_TOKENS = {
  fontFamily: '"Microsoft YaHei UI","Microsoft YaHei","Segoe UI",sans-serif',
  fontMono: 'Consolas,"Microsoft YaHei UI",monospace',
  fontSizeBase: 13,
  scales: [1.0, 1.25, 1.5, 2.0],
  spacing: { sm: 6, md: 10, lg: 14, xl: 18 },
  radii: { sm: 4, md: 6, lg: 9 },
};

function checkDpiScale(dpr, cssWidth, cssHeight, actualBackingW, actualBackingH) {
  if (!Number.isFinite(dpr) || dpr <= 0 || !Number.isFinite(cssWidth) || !Number.isFinite(cssHeight) || cssWidth <= 0 || cssHeight <= 0) {
    throw Error("DPI 或视口尺寸无效");
  }
  const backingW = Math.round(cssWidth * dpr);
  const backingH = Math.round(cssHeight * dpr);
  const effW = actualBackingW === undefined ? backingW : actualBackingW;
  const effH = actualBackingH === undefined ? backingH : actualBackingH;
  if (!Number.isFinite(effW) || !Number.isFinite(effH) || effW <= 0 || effH <= 0) {
    throw Error("实际渲染缓冲尺寸无效");
  }
  const clipped = cssWidth < 880 || cssHeight < 560;
  const upscaled = effW < backingW || effH < backingH;
  const nearestScale = THEME_TOKENS.scales.reduce((a, b) => Math.abs(b - dpr) < Math.abs(a - dpr) ? b : a);
  return { dpr, nearestScale, backingW, backingH, actualBackingW: effW, actualBackingH: effH, clipped, upscaled, crisp: !clipped && !upscaled && dpr >= 1 };
}

const PAPER_SIZES = {
  "A4-P": { wMm: 210, hMm: 297, marginMm: 15, label: "A4 纵向 (210×297 mm)" },
  "A4-L": { wMm: 297, hMm: 210, marginMm: 15, label: "A4 横向 (297×210 mm)" },
  "A3-P": { wMm: 297, hMm: 420, marginMm: 18, label: "A3 纵向 (297×420 mm)" },
  "A3-L": { wMm: 420, hMm: 297, marginMm: 18, label: "A3 横向 (420×297 mm)" },
  "Letter-P": { wMm: 215.9, hMm: 279.4, marginMm: 15, label: "Letter 纵向" },
};

const LABELS_I18N = {
  zh: { distance: "沿线距离 (m)", east: "东坐标 E (m)", north: "北坐标 N (m)", elevation: "高程 z (m)", legend: "图例", colorbar: "色标", scaleBar: "比例尺", northArrow: "指北针" },
  en: { distance: "Distance (m)", east: "Easting E (m)", north: "Northing N (m)", elevation: "Elevation z (m)", legend: "Legend", colorbar: "Colorbar", scaleBar: "Scale Bar", northArrow: "North" },
};

function validateCartography(spec = {}) {
  const paper = spec.paper || "A4-P";
  const lang = spec.lang || "zh";
  if (!PAPER_SIZES[paper]) throw Error("不支持的纸张尺寸：" + paper);
  if (!LABELS_I18N[lang]) throw Error("不支持的语言：" + lang);
  const p = PAPER_SIZES[paper];
  const drawWMm = p.wMm - 2 * p.marginMm, drawHMm = p.hMm - 2 * p.marginMm;
  const annotations = Array.isArray(spec.annotations) ? spec.annotations : [];
  if (annotations.length > 50) throw Error("图面标注最多 50 条");
  return {
    paper,
    lang,
    labels: LABELS_I18N[lang],
    wMm: p.wMm,
    hMm: p.hMm,
    viewBox: [0, 0, Math.round(drawWMm * 5), Math.round(drawHMm * 5)],
    showAxes: spec.showAxes !== false,
    showLegend: spec.showLegend !== false,
    showColorbar: spec.showColorbar !== false,
    showScaleBar: spec.showScaleBar !== false,
    annotations: annotations.map(a => ({ x: +a.x || 0, y: +a.y || 0, text: String(a.text || "").slice(0, 120) })),
  };
}

// E04: 3D distance, azimuth, dip, and Newell planar polygon area with explicit unit conversion.
function measureDistance3D(a, b, unit = "m") {
  if (![a, b].every(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite))) throw Error("三维测点须为 [E, N, Z] 数值");
  if (unit !== "m" && unit !== "km") throw Error("长度单位须为 m 或 km");
  const scale = unit === "km" ? 0.001 : 1;
  const de = b[0] - a[0], dn = b[1] - a[1], dz = b[2] - a[2];
  const horiz = Math.hypot(de, dn), total = Math.hypot(horiz, dz);
  const rawAz = (Math.atan2(de, dn) * 180 / Math.PI + 360) % 360;
  const rawDip = Math.atan2(-dz, horiz) * 180 / Math.PI;
  const azimuthDeg = rawAz === 0 ? 0 : rawAz;
  const dipDeg = rawDip === 0 ? 0 : rawDip;
  return { unit, total: total * scale, horiz: horiz * scale, dz: dz * scale, azimuthDeg, dipDeg };
}

function measureArea3D(points, unit = "m") {
  if (!Array.isArray(points) || points.length < 3 || !points.every(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite))) {
    throw Error("面积测量至少需要 3 个 [E, N, Z] 测点");
  }
  if (unit !== "m" && unit !== "km") throw Error("单位须为 m 或 km");
  let nx = 0, ny = 0, nz = 0, perim = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i], q = points[(i + 1) % points.length];
    nx += (p[1] - q[1]) * (p[2] + q[2]);
    ny += (p[2] - q[2]) * (p[0] + q[0]);
    nz += (p[0] - q[0]) * (p[1] + q[1]);
    perim += Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
  }
  const len = Math.hypot(nx, ny, nz);
  const areaM2 = 0.5 * len;
  const lScale = unit === "km" ? 0.001 : 1;
  const aScale = unit === "km" ? 1e-6 : 1;
  return {
    unit: unit + "²",
    lengthUnit: unit,
    area: areaM2 * aScale,
    perimeter: perim * lScale,
    normal: len > 1e-12 ? [nx / len, ny / len, nz / len] : [0, 0, 1],
  };
}

function exportMeasurementsCsv(items) {
  const esc = v => { const s = String(v ?? ""); return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s; };
  const rows = [["type", "label", "value", "unit", "extra"].map(esc).join(",")];
  for (const it of items || []) rows.push([it.type, it.label || "", it.value, it.unit, it.extra || ""].map(esc).join(","));
  return rows.join("\r\n");
}

// E05: Multi-page batch atlas planner handling grid frames, unloaded lines, and missing graphics cleanly.
function planBatchAtlas(lines, doc) {
  if (!Array.isArray(lines) || !lines.length) throw Error("测线列表为空");
  const frames = Array.isArray(doc?.frames) ? doc.frames : [];
  if (!frames.length) throw Error("图册模板不含图框");
  const needGrid = frames.some(f => f.kind === "grid");
  const needPlane = frames.some(f => f.kind === "plane");
  const needImage = frames.some(f => f.kind === "image");
  const pageMap = [];
  let page = 1;
  for (const line of lines) {
    const missing = [];
    if (line.unloaded || !line.terrain?.length) {
      pageMap.push({ page: page++, lineId: line.id, lineName: line.lineName, status: "placeholder", missing: ["unloaded"] });
      continue;
    }
    if (needGrid && !line.hasGrid) missing.push("grid");
    if (needPlane && !line.plane) missing.push("plane");
    if (needImage && !line.imaging) missing.push("image");
    pageMap.push({
      page: page++,
      lineId: line.id,
      lineName: line.lineName,
      status: missing.length ? "partial" : "ready",
      missing,
    });
  }
  return {
    pageCount: pageMap.length,
    lineCount: lines.length,
    readyCount: pageMap.filter(p => p.status === "ready").length,
    partialCount: pageMap.filter(p => p.status === "partial").length,
    placeholderCount: pageMap.filter(p => p.status === "placeholder").length,
    pageMap,
  };
}

// E06: Structured scientific report with formulas, units, errors, convergence, limitations, and references.
const STANDARD_REFERENCES = [
  { id: "Talwani1959", citation: "Talwani, M., Worzel, J. L., & Landisman, M. (1959). Rapid gravity computations for two-dimensional bodies with application to the Mendocino submarine fracture zone. JGR, 64(1), 49–59." },
  { id: "OldenburgLi1999", citation: "Oldenburg, D. W., & Li, Y. (1999). Estimating depth of investigation in DC resistivity and IP surveys. Geophysics, 64(2), 403–416." },
  { id: "Briggs1974", citation: "Briggs, I. C. (1974). Machine contouring using minimum curvature. Geophysics, 39(1), 39–48." },
  { id: "IGRF14", citation: "IAGA (2024). International Geomagnetic Reference Field (IGRF-14), NOAA NCEI." },
];

function imagingConvergenceSummary(imaging) {
  if (!imaging) return "仅正演模拟";
  if (imaging.stale) return "已过期，请重算";
  if (imaging.tensor) {
    return imaging.tensor.converged ? "FTG CGLS 已收敛" : "FTG CGLS 未收敛（达到迭代上限）";
  }
  if (imaging.diagnostics && typeof imaging.diagnostics === "object") {
    const chs = Array.isArray(imaging.cfg?.channels) && imaging.cfg.channels.length
      ? imaging.cfg.channels
      : Object.keys(imaging.diagnostics);
    const ds = chs.map(k => imaging.diagnostics[k]).filter(Boolean);
    if (ds.length) {
      if (ds.some(d => d.stalled)) return "未收敛（步长停滞）";
      if (ds.every(d => d.converged || d.targetReached)) {
        return ds.some(d => d.targetReached) ? "已收敛（含 χ² 目标早停）" : "已收敛";
      }
      return "未收敛（达到迭代上限）";
    }
  }
  return "已输出物性成像（无迭代诊断记录）";
}

function buildScientificReport(ctx = {}) {
  const software = ctx.software || "GravWeave beta v0.2.2 (0.2.2-beta)";
  const sources = Array.isArray(ctx.sources) && ctx.sources.length ? ctx.sources : ["未提供原始观测来源"];
  const params = ctx.params || {};
  const formulas = Array.isArray(ctx.formulas) && ctx.formulas.length ? ctx.formulas : [
    "Δg(x) = 2Gρ ∮ (z ln r + x θ) — 二维多边形重力正演 (mGal)",
    "ΔT(x) = μ₀/(4π) ∫ M·∇∇(1/r) dV · t̂₀ — 主场方向一阶磁异常投影 (nT)",
    "U_up(Δz) = F⁻¹{ F{U₀} · exp(-|k| Δz) } — 等高平面向上延拓",
  ];
  const errors = Array.isArray(ctx.errors) ? ctx.errors : [];
  const convergence = ctx.convergence || "未执行反演迭代 / 未提供收敛记录";
  const limitations = Array.isArray(ctx.limitations) && ctx.limitations.length ? ctx.limitations : [
    "位场正反演存在固有多解性，需结合钻孔、地震或地质剖面综合复核。",
    "规则平面 FFT 延拓假设观测面近似等高；起伏地形须先区分质量改正与曲面归算。",
    "合成验证误差不等同于真实工区解释精度；涉密/生产成果须保留原始观测备份。",
  ];
  const refs = ctx.references || STANDARD_REFERENCES;
  const md = [
    `# ${ctx.title || "GravWeave 重磁勘探科研报告"}`,
    `- **软件版本**：${software}`,
    `- **坐标系 / 单位**：${ctx.crs || "本地直角坐标"} · ${ctx.units || "m / mGal / nT / E / kg/m³"}`,
    "## 1. 数据来源",
    ...sources.map(s => `- ${s}`),
    "## 2. 计算参数",
    ...Object.entries(params).map(([k, v]) => `- \`${k}\`: ${v === undefined ? "未设置" : JSON.stringify(v)}`),
    "## 3. 物理公式",
    ...formulas.map(f => `- ${f}`),
    "## 4. 误差与收敛状态",
    `- **收敛状态**：${convergence}`,
    ...(errors.length ? errors.map(e => `- ${e.channel}: RMSE = ${e.rmse}${e.unit ? " " + e.unit : ""}`) : ["- 暂无误差统计"]),
    "## 5. 局限性与风险提示",
    ...limitations.map(l => `- ${l}`),
    "## 6. 参考文献",
    ...refs.map(r => `- [${r.id}] ${r.citation}`),
  ].join("\n");
  return { software, sources, params, formulas, errors, convergence, limitations, references: refs, markdown: md };
}

if (typeof module !== "undefined") {
  module.exports = {
    THEME_TOKENS, checkDpiScale, PAPER_SIZES, LABELS_I18N, validateCartography,
    measureDistance3D, measureArea3D, exportMeasurementsCsv,
    planBatchAtlas, STANDARD_REFERENCES, imagingConvergenceSummary, buildScientificReport,
  };
}
