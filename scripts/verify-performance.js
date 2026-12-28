"use strict";
// Fixed workloads, local wall time and incremental RSS. No survey files or telemetry.
const { performance } = require("node:perf_hooks");
const assert = require("node:assert/strict");
const { PagedTileStore } = require("../src/streaming");
const { evaluatePerfBaseline } = require("../src/ops");
const continuation = require("../src/continuation");

const extended = process.argv.includes("--stress");
const rounds = extended ? 240 : 12;
const n = extended ? 4096 : 2048;
const rss = () => process.memoryUsage().rss / 1048576;
const start = rss(), begin = performance.now();
let peak = start;
const source = Float64Array.from({length: n*n}, (_, i) => (i%1171 - 500)/32);
const grid = new PagedTileStore({
  nx:n, ny:n, tileSize:128, maxBytes:16*1048576,
  loadTile(tx,ty) {
    const tile=new Float64Array(128*128);
    for(let row=0;row<128;row++){
      const at=(ty*128+row)*n+tx*128;
      tile.set(source.subarray(at,at+128),row*128);
    }
    return tile;
  }
});
const heights=Array.from({length:513},(_,i)=>20*Math.sin(i/140));
for(let step=0;step<rounds;step++){
  const x=(step*73)%(n-1024),y=(step*127)%(n-1024);
  const preview=grid.sampleWindow(x,y,1.5,1.5,680,680);
  for(let i=0;i<preview.length;i+=311){
    const iy=Math.round(y+1.5*Math.floor(i/680)),ix=Math.round(x+1.5*(i%680));
    assert.equal(preview[i],source[iy*n+ix]);
  }
  if(step%4===0){
    const info={};
    const rows=heights.map((h,i)=>[i*3,Math.sin(i/35+step*.01)]);
    const result=continuation.drape(rows,heights,-25,.0025,info);
    assert.ok(info.converged&&result.every(row=>Number.isFinite(row[1])));
  }
  peak=Math.max(peak,rss());
}
const measured={seconds:(performance.now()-begin)/1000,peakRssIncreaseMiB:peak-start,
  tilesMiB:grid.stats().cachedBytes/1048576,continuationMiB:continuation.cacheStats().bytes/1048576};
const checks=evaluatePerfBaseline(measured,{
  seconds:extended?180:35,peakRssIncreaseMiB:extended?1024:512,tilesMiB:16,continuationMiB:32
});
console.log(JSON.stringify({rounds,n,...checks}));
if(!checks.ok)process.exitCode=1;
