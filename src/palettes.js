"use strict";
// E02: Scientific colormaps, zero-centered/quantile display range, and CVD (colorblind) simulation.

const scientificPalettes = {
  "diverging-rdbu": {
    label: "红蓝发散（默认）",
    diverging: true,
    stops: ["#173e78","#286ba8","#71b2d5","#cce6ef","#ffffff","#f9d6bc","#f49b70","#d24c37","#921d32"],
  },
  "diverging-vik": {
    label: "蓝白棕（Crameri vik）",
    diverging: true,
    stops: ["#001260","#054580","#4f86b2","#afcce0","#eae5e0","#d9b291","#b87039","#8a3610","#590007"],
  },
  "viridis": {
    label: "Viridis（色盲友好顺序）",
    diverging: false,
    stops: ["#440154","#46327e","#365c8d","#277f8e","#1fa187","#4ac16d","#a0da39","#fde725"],
  },
  "cividis": {
    label: "Cividis（红绿色弱优化）",
    diverging: false,
    stops: ["#002051","#1f3c6d","#42566e","#626f70","#82896e","#a7a461","#cfc14a","#fdea45"],
  },
  "plasma": {
    label: "Plasma（高对比顺序）",
    diverging: false,
    stops: ["#0d0887","#5302a3","#8b0aa5","#b83289","#db5c68","#f48849","#febd2a","#f0f921"],
  },
  "night": {
    label: "深色红蓝发散",
    diverging: true,
    stops: ["#80d2ff","#4599e1","#326ca4","#274563","#20242b","#603832","#ab503f","#ea7353","#ffbd84"],
  },
};

function hexToRgb(hex) {
  let s = String(hex || "").trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(s)) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
  if (!/^[0-9a-fA-F]{6}$/.test(s)) throw Error("无效的十六进制颜色：" + hex);
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}
function rgbToHex([r, g, b]) {
  const h = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return "#" + h(r) + h(g) + h(b);
}

// Approximate Vienot 1999 linearized sRGB simulation for CVD preview.
function simulateColorBlind([r, g, b], mode = "none") {
  if (!mode || mode === "none") return [r, g, b];
  const lin = c => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  const gam = c => { const s = Math.max(0, Math.min(1, c)); return 255 * (s <= 0.0031308 ? s * 12.92 : 1.055 * s ** (1 / 2.4) - 0.055); };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  if(mode==="grayscale")return Array(3).fill(gam(.2126*R+.7152*G+.0722*B));
  let M;
  if (mode === "protanopia") M = [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]];
  else if (mode === "deuteranopia") M = [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]];
  else if (mode === "tritanopia") M = [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]];
  else throw Error("不支持的色盲模拟模式：" + mode);
  return M.map(row => gam(row[0] * R + row[1] * G + row[2] * B));
}

function getPaletteStops(id = "diverging-rdbu", dark = false, cbMode = "none") {
  const entry = scientificPalettes[id] || scientificPalettes[dark ? "night" : "diverging-rdbu"];
  if (id === "diverging-rdbu" && dark) return scientificPalettes.night.stops.map(h => cbMode === "none" ? h : rgbToHex(simulateColorBlind(hexToRgb(h), cbMode)));
  return entry.stops.map(h => cbMode === "none" ? h : rgbToHex(simulateColorBlind(hexToRgb(h), cbMode)));
}

function samplePalette(id, t, cbMode = "none") {
  if (!Number.isFinite(t)) throw Error("采样参数 t 须为有限数值");
  const entry = scientificPalettes[id] || scientificPalettes["diverging-rdbu"];
  const stops = entry.stops.map(hexToRgb);
  const u = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(u)), f = u - i;
  const rgb = [0, 1, 2].map(k => stops[i][k] + (stops[i + 1][k] - stops[i][k]) * f);
  return simulateColorBlind(rgb, cbMode);
}

function computeDisplayRange(values, opts = {}) {
  const { qLow = 0.01, qHigh = 0.99, zeroCenter = true } = opts;
  if (!(qLow >= 0 && qLow < qHigh && qHigh <= 1)) throw Error("分位范围须满足 0 <= qLow < qHigh <= 1");
  const valid = [];
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) valid.push(values[i]);
  if (!valid.length) return { min: -1, max: 1, zeroAt: 0.5, clipped: 0, count: 0 };
  valid.sort((a, b) => a - b);
  const at = q => {
    const pos = (valid.length - 1) * q, j = Math.floor(pos);
    return valid[j] + (valid[Math.min(valid.length - 1, j + 1)] - valid[j]) * (pos - j);
  };
  let lo = at(qLow), hi = at(qHigh);
  if (zeroCenter) {
    const peak = Math.max(Math.abs(lo), Math.abs(hi)) || 1e-12;
    lo = -peak; hi = peak;
  } else if (hi <= lo) {
    hi = lo + 1e-12;
  }
  let clipped = 0;
  for (let i = 0; i < valid.length; i++) if (valid[i] < lo || valid[i] > hi) clipped++;
  const zeroAt = Math.max(0, Math.min(1, (0 - lo) / (hi - lo)));
  return { min: lo, max: hi, zeroAt, clipped, count: valid.length };
}

if (typeof module !== "undefined") {
  module.exports = { scientificPalettes, hexToRgb, rgbToHex, simulateColorBlind, getPaletteStops, samplePalette, computeDisplayRange };
}
