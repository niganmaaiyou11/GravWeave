"use strict";
const {gridRows,spectral,levelGrid}=require("./plane-core");
self.onmessage=({data:{rows,cfg,grid}})=>{
  try{
    cfg.diagnostic={};
    const result=grid?spectral(grid,cfg):["level","iterative"].includes(cfg.method)?levelGrid(rows,cfg):gridRows(rows,cfg);
    self.postMessage({result,diagnostic:cfg.diagnostic});
  }catch(e){self.postMessage({error:e.message});}
};
