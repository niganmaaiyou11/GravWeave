"use strict";
// D04: Viewport streaming, spatial bucket index, hierarchical decimation, and LRU dirty-consistent tile store.

class SpatialGridIndex {
  constructor(cellSize = 100) {
    if (!Number.isFinite(cellSize) || cellSize <= 0) throw Error("空间索引网格步长须为正数");
    this.cellSize = cellSize;
    this.buckets = new Map();
    this.points = [];
  }
  _key(cx, cy) { return cx + "," + cy; }
  build(points) {
    this.buckets.clear();
    this.points = points;
    const inv = 1 / this.cellSize;
    for (let i = 0; i < points.length; i++) {
      const p = points[i], x = Array.isArray(p) ? p[0] : p.x, y = Array.isArray(p) ? p[1] : p.y;
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const k = this._key(Math.floor(x * inv), Math.floor(y * inv));
      let arr = this.buckets.get(k);
      if (!arr) { arr = []; this.buckets.set(k, arr); }
      arr.push(i);
    }
    return this;
  }
  queryRect(x0, y0, x1, y1) {
    if (!(x0 <= x1 && y0 <= y1)) throw Error("查询范围无效");
    const inv = 1 / this.cellSize;
    const cx0 = Math.floor(x0 * inv), cx1 = Math.floor(x1 * inv);
    const cy0 = Math.floor(y0 * inv), cy1 = Math.floor(y1 * inv);
    const hits = [];
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const arr = this.buckets.get(this._key(cx, cy));
        if (!arr) continue;
        for (let t = 0; t < arr.length; t++) {
          const idx = arr[t], p = this.points[idx];
          const x = Array.isArray(p) ? p[0] : p.x, y = Array.isArray(p) ? p[1] : p.y;
          if (x >= x0 && x <= x1 && y >= y0 && y <= y1) hits.push(idx);
        }
      }
    }
    return hits;
  }
}

class PagedTileStore {
  constructor({ nx, ny, tileSize = 256, maxBytes = 16 * 1024 * 1024, loadTile, saveTile }) {
    if (!Number.isInteger(nx) || !Number.isInteger(ny) || nx < 1 || ny < 1) throw Error("网格尺寸无效");
    if (!Number.isInteger(tileSize) || tileSize < 4 || tileSize > 1024) throw Error("分块尺寸须为 4–1024");
    if (!Number.isFinite(maxBytes) || maxBytes < tileSize * tileSize * 8) throw Error("缓存预算至少容得下单块");
    if (typeof loadTile !== "function") throw Error("需要提供 loadTile 分页加载函数");
    this.nx = nx; this.ny = ny; this.tileSize = tileSize; this.maxBytes = maxBytes;
    this.loadTile = loadTile; this.saveTile = saveTile || null;
    this.txCount = Math.ceil(nx / tileSize);
    this.tyCount = Math.ceil(ny / tileSize);
    this.cache = new Map(); // insertion order = LRU (oldest first)
    this.bytes = 0;
    this.revision = 0;
    this.hits = 0; this.misses = 0; this.evictions = 0; this.flushes = 0;
  }
  _key(tx, ty) { return tx + ":" + ty; }
  _touch(key, entry) {
    this.cache.delete(key);
    this.cache.set(key, entry);
  }
  _evictIfNeeded() {
    while (this.bytes > this.maxBytes && this.cache.size > 0) {
      const [oldKey, entry] = this.cache.entries().next().value;
      if (entry.dirty) {
        if (!this.saveTile) throw Error("存在未落盘脏块且未配置 saveTile，拒绝淘汰以免丢写");
        this.saveTile(entry.tx, entry.ty, entry.data, entry.rev);
        entry.dirty = false;
        this.flushes++;
      }
      this.cache.delete(oldKey);
      this.bytes -= entry.data.byteLength;
      this.evictions++;
    }
  }
  tileShape(tx, ty) {
    const w = Math.min(this.tileSize, this.nx - tx * this.tileSize);
    const h = Math.min(this.tileSize, this.ny - ty * this.tileSize);
    return { w, h };
  }
  _getTileRef(tx, ty) {
    if (!Number.isInteger(tx) || !Number.isInteger(ty) || tx < 0 || tx >= this.txCount || ty < 0 || ty >= this.tyCount) throw Error("分块索引越界");
    const key = this._key(tx, ty);
    const hit = this.cache.get(key);
    if (hit) {
      this.hits++;
      this._touch(key, hit);
      return hit.data;
    }
    this.misses++;
    const raw = this.loadTile(tx, ty);
    const data = raw instanceof Float64Array ? raw : Float64Array.from(raw);
    const { w, h } = this.tileShape(tx, ty);
    if (data.length !== w * h) throw Error(`分块 (${tx},${ty}) 长度不匹配：期望 ${w * h}，实际 ${data.length}`);
    this.cache.set(key, { tx, ty, data, dirty: false, rev: this.revision });
    this.bytes += data.byteLength;
    this._evictIfNeeded();
    return data;
  }
  getTile(tx, ty) {
    // Return a defensive copy so callers cannot mutate cached tiles while bypassing dirty tracking.
    return this._getTileRef(tx, ty).slice();
  }
  writeTile(tx, ty, values) {
    if (!Number.isInteger(tx) || !Number.isInteger(ty) || tx < 0 || tx >= this.txCount || ty < 0 || ty >= this.tyCount) throw Error("分块索引越界");
    const { w, h } = this.tileShape(tx, ty);
    const data = values instanceof Float64Array ? values.slice() : Float64Array.from(values);
    if (data.length !== w * h) throw Error(`写入分块 (${tx},${ty}) 长度无效`);
    const key = this._key(tx, ty);
    const prev = this.cache.get(key);
    if (prev) {
      this.bytes -= prev.data.byteLength;
      this.cache.delete(key);
    }
    this.revision++;
    this.cache.set(key, { tx, ty, data, dirty: true, rev: this.revision });
    this.bytes += data.byteLength;
    this._evictIfNeeded();
    return this.revision;
  }
  flushAll() {
    if (!this.saveTile) return 0;
    let n = 0;
    for (const entry of this.cache.values()) {
      if (entry.dirty) {
        this.saveTile(entry.tx, entry.ty, entry.data, entry.rev);
        entry.dirty = false;
        n++; this.flushes++;
      }
    }
    return n;
  }
  // Hierarchical power-of-2 viewport sampling (reads only intersecting tiles, never loads entire mesh).
  sampleViewport({ ix0, iy0, ix1, iy1 }, maxStep = 1) {
    const x0 = Math.max(0, Math.floor(ix0)), y0 = Math.max(0, Math.floor(iy0));
    const x1 = Math.min(this.nx - 1, Math.ceil(ix1)), y1 = Math.min(this.ny - 1, Math.ceil(iy1));
    if (x0 > x1 || y0 > y1) return { width: 0, height: 0, step: 1, values: new Float64Array(0), loadedTiles: 0 };
    const step = Math.max(1, 2 ** Math.floor(Math.log2(Math.max(1, maxStep))));
    const outW = Math.floor((x1 - x0) / step) + 1, outH = Math.floor((y1 - y0) / step) + 1;
    const values = new Float64Array(outW * outH);
    const touched = new Set();
    for (let oy = 0; oy < outH; oy++) {
      const gy = y0 + oy * step, ty = Math.floor(gy / this.tileSize), ly = gy - ty * this.tileSize;
      for (let ox = 0; ox < outW; ox++) {
        const gx = x0 + ox * step, tx = Math.floor(gx / this.tileSize), lx = gx - tx * this.tileSize;
        touched.add(tx + ":" + ty);
        const tile = this._getTileRef(tx, ty);
        const tw = Math.min(this.tileSize, this.nx - tx * this.tileSize);
        values[oy * outW + ox] = tile[ly * tw + lx];
      }
    }
    return { width: outW, height: outH, step, values, loadedTiles: touched.size };
  }
  // Keep the preview endpoints aligned with the exact visible rectangle.
  sampleWindow(x, y, sx, sy, cols, rows) {
    if (![x,y,sx,sy].every(Number.isFinite) || sx<=0 || sy<=0 ||
        ![cols,rows].every(n=>Number.isInteger(n)&&n>0&&n<=4096) ||
        x< -1e-7 || y< -1e-7 || x+sx*(cols-1)>this.nx-1+1e-7 || y+sy*(rows-1)>this.ny-1+1e-7)
      throw Error("采样窗口超出网格");
    const step=this.tileSize, result=new Float64Array(rows*cols);
    const indexes=Int32Array.from({length:cols},(_,i)=>Math.round(x+i*sx));
    for(let j=0;j<rows;j++){
      const gy=Math.round(y+j*sy),ty=Math.floor(gy/step);
      for(let i=0;i<cols;){
        const tx=Math.floor(indexes[i]/step),tile=this._getTileRef(tx,ty);
        const start=tx*step,end=Math.min(this.nx,start+step);
        const offset=(gy-ty*step)*(end-start)-start;
        while(i<cols&&indexes[i]<end){
          result[j*cols+i]=tile[offset+indexes[i]];
          i++;
        }
      }
    }
    return result;
  }
  async loadViewportAsync(rect, maxStep = 1, signal = null) {
    if (signal?.aborted) throw Error("视口分页已取消");
    await Promise.resolve();
    if (signal?.aborted) throw Error("视口分页已取消");
    return this.sampleViewport(rect, maxStep);
  }
  stats() {
    let dirtyTiles = 0;
    for (const e of this.cache.values()) if (e.dirty) dirtyTiles++;
    return {
      cachedTiles: this.cache.size,
      cachedBytes: this.bytes,
      maxBytes: this.maxBytes,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      flushes: this.flushes,
      dirtyTiles,
      revision: this.revision,
    };
  }
}

if (typeof module !== "undefined") module.exports = { SpatialGridIndex, PagedTileStore };
