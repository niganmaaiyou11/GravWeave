"use strict";
// D06: Complex flight-track QC, anomaly segment tagging, instrument/terrain template library, multi-batch adjustment comparison.

function median(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b), mid = s.length >> 1;
  return s.length % 2 ? s[mid] : 0.5 * (s[mid - 1] + s[mid]);
}

function qcFlightTrack(points, opts = {}) {
  if (!Array.isArray(points) || !points.length) throw Error("航迹点为空");
  const {
    maxGapSec = 10,
    maxStepM = 200,
    maxTurnDeg = 45,
    maxSpeedMps = 120,
    maxAltDevM = 50,
    spikeZ = 4.5,
    stuckCount = 4,
  } = opts;
  const originalValues = points.map(pt => pt.value);
  const validVals = originalValues.filter(Number.isFinite);
  const medV = median(validVals);
  const madV = Math.max(1e-12, 1.4826 * median(validVals.map(v => Math.abs(v - medV))));
  const medZ = median(points.map(pt => pt.z).filter(Number.isFinite));
  const flags = points.map(() => []);
  let prevHeading = null, stuckRun = 1;
  for (let i = 0; i < points.length; i++) {
    const cur = points[i];
    if (!Number.isFinite(cur.x) || !Number.isFinite(cur.y) || !Number.isFinite(cur.value)) {
      flags[i].push("missing");
      stuckRun = 1;
      prevHeading = null;
      continue;
    }
    if (Math.abs(cur.value - medV) / madV > spikeZ) flags[i].push("spike");
    if (Number.isFinite(cur.z) && Math.abs(cur.z - medZ) > maxAltDevM) flags[i].push("altitude");
    if (i > 0) {
      const prev = points[i - 1];
      if (Number.isFinite(prev.value) && cur.value === prev.value) {
        stuckRun++;
        if (stuckRun >= stuckCount) {
          for (let k = i - stuckRun + 1; k <= i; k++) if (!flags[k].includes("stuck")) flags[k].push("stuck");
        }
      } else stuckRun = 1;
      const dist = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      const dt = Number.isFinite(cur.t) && Number.isFinite(prev.t) ? cur.t - prev.t : NaN;
      if (dist > maxStepM) flags[i].push("distance_gap");
      if (Number.isFinite(dt) && dt <= 0) flags[i].push("time_order");
      else if (Number.isFinite(dt) && dt > maxGapSec) flags[i].push("time_gap");
      else if (Number.isFinite(dt) && dt > 0 && dist / dt > maxSpeedMps) flags[i].push("speed_spike");
      if (dist > 1e-6) {
        const heading = Math.atan2(cur.y - prev.y, cur.x - prev.x) * 180 / Math.PI;
        if (prevHeading !== null) {
          let turn = Math.abs(heading - prevHeading);
          if (turn > 180) turn = 360 - turn;
          if (turn > maxTurnDeg) flags[i].push("sharp_turn");
        }
        prevHeading = heading;
      }
    }
  }
  const segments = [];
  let start = -1, segFlags = new Set();
  for (let i = 0; i < flags.length; i++) {
    if (flags[i].length) {
      if (start < 0) { start = i; segFlags = new Set(); }
      flags[i].forEach(f => segFlags.add(f));
    } else if (start >= 0) {
      segments.push({ startIdx: start, endIdx: i - 1, count: i - start, flags: [...segFlags] });
      start = -1;
    }
  }
  if (start >= 0) segments.push({ startIdx: start, endIdx: flags.length - 1, count: flags.length - start, flags: [...segFlags] });
  const flaggedCount = flags.filter(f => f.length > 0).length;
  const auditEntry = {
    id: "qc_" + points.length + "_" + flaggedCount,
    time: new Date().toISOString(),
    action: "qc_flight_track",
    totalPoints: points.length,
    flaggedPoints: flaggedCount,
    segments: segments.length,
    thresholds: { maxGapSec, maxStepM, maxTurnDeg, maxSpeedMps, maxAltDevM, spikeZ, stuckCount },
  };
  return {
    originalValues,
    flags,
    segments,
    summary: { total: points.length, flagged: flaggedCount, ok: points.length - flaggedCount, segments: segments.length },
    auditLog: [auditEntry],
  };
}

class TemplateLibrary {
  constructor() {
    this.items = new Map();
    const builtins = [
      { id: "cg5", kind: "instrument", name: "Scintrex CG-5 重力仪", params: { scaleFactor: 1.0, driftModel: "linear", tideEnabled: true, noiseFloorMgal: 0.005 } },
      { id: "cg6", kind: "instrument", name: "Scintrex CG-6 重力仪", params: { scaleFactor: 1.0, driftModel: "spline", tideEnabled: true, noiseFloorMgal: 0.002 } },
      { id: "g858", kind: "instrument", name: "Geometrics G-858 磁力仪", params: { headingErrorNt: 0.5, diurnalEnabled: true, noiseFloorNt: 0.05 } },
      { id: "terrain_2670", kind: "terrain", name: "标准地壳地形改正 (2670)", params: { densityKgM3: 2670, innerRadiusM: 0, outerRadiusM: 1000, sphericalCap: true } },
      { id: "terrain_2750", kind: "terrain", name: "山地基岩地形改正 (2750)", params: { densityKgM3: 2750, innerRadiusM: 0, outerRadiusM: 2500, sphericalCap: true } },
    ];
    for (const b of builtins) this.items.set(b.id, b);
  }
  register(tpl) {
    if (!tpl || typeof tpl.id !== "string" || !tpl.id || !["instrument", "terrain"].includes(tpl.kind) || !tpl.name || typeof tpl.params !== "object") {
      throw Error("模板须包含 id、kind (instrument/terrain)、name 和 params");
    }
    this.items.set(tpl.id, JSON.parse(JSON.stringify(tpl)));
    return tpl.id;
  }
  get(id) { return this.items.get(id) || null; }
  list(kind = null) { return [...this.items.values()].filter(t => !kind || t.kind === kind); }
  exportJson() { return JSON.stringify([...this.items.values()], null, 2); }
  importJson(text) {
    const arr = JSON.parse(text);
    if (!Array.isArray(arr)) throw Error("模板库 JSON 必须为数组");
    for (const t of arr) this.register(t);
    return arr.length;
  }
}

function compareAdjustmentBatches(rawValues, batches) {
  if (!Array.isArray(rawValues) || !rawValues.length || !rawValues.every(Number.isFinite)) throw Error("原始观测数组无效");
  if (!Array.isArray(batches) || !batches.length) throw Error("至少需要一个平差批次");
  const n = rawValues.length;
  const stats = batches.map(b => {
    if (!b.values || b.values.length !== n || !b.values.every(Number.isFinite)) throw Error("批次 " + b.name + " 数据长度或数值无效");
    const diffs = b.values.map((v, i) => v - rawValues[i]);
    const meanShift = diffs.reduce((s, x) => s + x, 0) / n;
    const rmsCorrection = Math.sqrt(diffs.reduce((s, x) => s + x * x, 0) / n);
    const maxCorrection = Math.max(...diffs.map(Math.abs));
    const meanVal = b.values.reduce((s, x) => s + x, 0) / n;
    const stdVal = Math.sqrt(b.values.reduce((s, x) => s + (x - meanVal) ** 2, 0) / n);
    return { name: b.name, method: b.method || "custom", params: b.params || {}, meanShift, rmsCorrection, maxCorrection, stdVal };
  });
  const pairwise = [];
  for (let i = 0; i < batches.length; i++) {
    for (let j = i + 1; j < batches.length; j++) {
      let sq = 0, mx = 0;
      for (let k = 0; k < n; k++) {
        const d = Math.abs(batches[i].values[k] - batches[j].values[k]);
        sq += d * d; if (d > mx) mx = d;
      }
      pairwise.push({ a: batches[i].name, b: batches[j].name, rmsDiff: Math.sqrt(sq / n), maxDiff: mx });
    }
  }
  return {
    rawValues: rawValues.slice(),
    batches: stats,
    pairwise,
    auditLog: [{ time: new Date().toISOString(), action: "compare_adjustment_batches", batchCount: batches.length, points: n }],
  };
}

if (typeof module !== "undefined") module.exports = { qcFlightTrack, TemplateLibrary, compareAdjustmentBatches };
