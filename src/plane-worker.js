"use strict";
const {coverageMask,gridRows,spectral,levelGrid,leaveLineOutCV,eulerStability}=require("./plane-core");
self.onmessage=({data:{rows,cfg,grid,maskGeometry}})=>{
  try{
    if(maskGeometry){
      self.postMessage({result:coverageMask(rows,maskGeometry,cfg.radius,Boolean(cfg.clipHull))});
      return;
    }
    if(cfg?.op==="leaveLineOutCV"){
      self.postMessage({result:leaveLineOutCV(rows,cfg)});
      return;
    }
    if(cfg?.op==="eulerStability"){
      self.postMessage({result:eulerStability(grid,cfg)});
      return;
    }
    cfg.diagnostic={};
    const result=grid?spectral(grid,cfg):["level","iterative"].includes(cfg.method)?levelGrid(rows,cfg):gridRows(rows,cfg);
    self.postMessage({result,diagnostic:cfg.diagnostic});
  }catch(e){self.postMessage({error:e.message});}
};
