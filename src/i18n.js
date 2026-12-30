"use strict";
// Bilingual UI dictionary (zh-CN / en-US) and shared desktop preferences store.
let gwSessionPreferences=globalThis.gwNativePreferences||null;
const GW_SETTINGS_KEY = "gw_settings_v1";
const GW_DEFAULT_SETTINGS = {
  motion: "standard",
  cacheMiB: 1024,
  theme: "light",           // "light" | "dark"
  lang: "zh-CN",            // "zh-CN" | "en-US"
  fontSize: 13,             // 12 | 13 | 14
  showPatterns: true,
  showCrosshair: true,
  autosaveSec: 60,          // 0 | 30 | 60 | 180
  recentLimit: 15,          // 5 | 10 | 15
  confirmClose: true,
  reportLang: "auto",       // "auto" | "zh" | "en"
  sigDigits: 5,             // 3 | 4 | 5 | 6
  defaultPalette: "diverging-rdbu",
  defaultCbMode: "none",
  defaultDpi: 300,
  defaultPaper: "A4-P",
  gpuMode: "auto",          // "auto" | "cpu"
  defaultDownAlpha: 0.0025,
  defaultDownMode: "gcv"    // "gcv" | "curve" | "manual"
};

function gwLoadSettings() {
  let stored = {};
  try {
    const raw = localStorage.getItem(GW_SETTINGS_KEY);
    if (raw) stored = JSON.parse(raw) || {};
  } catch {}
  if(gwSessionPreferences)stored=gwSessionPreferences;
  let legacyNight=false;
  try{legacyNight=localStorage.getItem("scheme")==="night"}catch{}
  const merged = { ...GW_DEFAULT_SETTINGS, ...stored };
  if (!stored.theme) merged.theme = legacyNight ? "dark" : "light";
  if (!["light", "dark"].includes(merged.theme)) merged.theme = "light";
  if (!["zh-CN", "en-US"].includes(merged.lang)) merged.lang = "zh-CN";
  if(!["standard","reduced","off"].includes(merged.motion))merged.motion="standard";
  merged.fontSize = [12, 13, 14].includes(Number(merged.fontSize)) ? Number(merged.fontSize) : 13;
  merged.autosaveSec = [0, 30, 60, 180].includes(Number(merged.autosaveSec)) ? Number(merged.autosaveSec) : 60;
  merged.recentLimit = [5, 10, 15].includes(Number(merged.recentLimit)) ? Number(merged.recentLimit) : 15;
  merged.sigDigits = [3, 4, 5, 6].includes(Number(merged.sigDigits)) ? Number(merged.sigDigits) : 5;
  merged.defaultDpi = Number(merged.defaultDpi) === 600 ? 600 : 300;
  if (!["A4-P", "A4-L", "A3-L"].includes(merged.defaultPaper)) merged.defaultPaper = "A4-P";
  if (!["auto", "zh", "en"].includes(merged.reportLang)) merged.reportLang = "auto";
  if (!["auto", "cpu"].includes(merged.gpuMode)) merged.gpuMode = "auto";
  if (!["gcv", "curve", "manual"].includes(merged.defaultDownMode)) merged.defaultDownMode = "gcv";
  const alpha = Number(merged.defaultDownAlpha);
  merged.defaultDownAlpha = Number.isFinite(alpha) && alpha >= 1e-8 && alpha <= 1 ? alpha : 0.0025;
  merged.cacheMiB=[256,512,1024,2048,4096,8192].includes(Number(merged.cacheMiB))?Number(merged.cacheMiB):1024;
  return merged;
}

function gwApplyMotion(settings){
  if(typeof document!=="undefined" && document.documentElement?.dataset)
    document.documentElement.dataset.motion=settings.motion||"standard";
}
gwApplyMotion(gwLoadSettings());
if(typeof document!=="undefined"&&document.body?.classList&&gwSessionPreferences?.theme==="dark")
  document.body.classList.add("night");
function gwCommandShortcut(e){
  if(!e.ctrlKey||e.altKey||e.shiftKey||e.metaKey||e.isComposing||e.key.toLowerCase()!=="k")return;
  if(!window.chrome?.webview)return;
  e.preventDefault();
  if(!e.repeat)window.chrome.webview.postMessage({type:"focusCommands"});
}
if(typeof window!=="undefined"&&/^\/(settings|cont|section|dl)\.html$/.test(window.location?.pathname))
  window.addEventListener("keydown",gwCommandShortcut,true);

function gwSaveSettings(patch = {}) {
  gwSessionPreferences={...gwLoadSettings(),...patch};
  const next=gwLoadSettings();
  gwApplyMotion(next);
  try {
    localStorage.setItem(GW_SETTINGS_KEY, JSON.stringify(Object.fromEntries(Object.keys(GW_DEFAULT_SETTINGS).map(k=>[k,next[k]]))));
    localStorage.setItem("scheme", next.theme === "dark" ? "night" : "day");
  } catch {}
  return next;
}

// Chinese -> English lookup table for UI chrome across main workbench, Hub,
// Deep Learning Studio (dl.html), and Drape Continuation (cont.html).
const GW_ZH_TO_EN = {
  // Top menus & chrome
  "文件": "File", "编辑": "Edit", "视图": "View", "数据": "Data", "处理": "Process",
  "建模": "Model", "反演": "Invert", "成图": "Layout", "帮助": "Help", "工具与帮助": "Tools & Help",
  "搜索　Ctrl K": "Search  Ctrl K", "导出 ": "Export ", "导出": "Export", "导出 ▾": "Export ▾",
  "设置": "Settings", "设置…": "Settings…", "日间 / 夜间": "Light / Dark",
  "设置　Ctrl+,": "Settings  Ctrl+,", "切换日间与夜间": "Toggle light / dark theme",
  "使用说明  F1": "User Guide  F1", "命令面板": "Command Palette",
  "撤销  Ctrl+Z": "Undo  Ctrl+Z", "重做  Ctrl+Y": "Redo  Ctrl+Y",
  "保存分片工区 .gmpz  Ctrl+S": "Save workspace .gmpz  Ctrl+S",
  "修改工程名称": "Rename workspace", "移除对比基准": "Drop baseline",
  "设置全剖面拉伸与输出分辨率": "Color scale & export DPI",
  "保存当前曲线并与修改后的曲线对照": "Save current curve as baseline",
  "更新基准": "Update Baseline",

  // Stage rail & actions
  "数据管理": "Data", "位场处理": "Processing", "正演建模": "Modeling",
  "反演解释": "Inversion", "成图报告": "Cartography",
  "反演与解释": "Inversion & Interpretation", "成图与报告": "Layout & Reports",
  "添加处理步骤": "Add Process Step",

  // All 26 operations from operations.js
  "局部中值去飞点": "Median Despike",
  "等距重采样": "Equidistant Resample",
  "滑动平均": "Moving Average",
  "去线性趋势": "Remove Linear Trend",
  "常量改正": "Constant Shift",
  "线性漂移扣除": "Linear Drift Removal",
  "逐点改正": "Pointwise Correction",
  "地形改正": "Terrain Correction",
  "交点调平": "Tie-Line Leveling",
  "多项式趋势分离": "Polynomial Trend Removal",
  "四阶低通滤波": "4th-Order Low-Pass Filter",
  "正常重力扣除": "Normal Gravity Removal",
  "自由空气改正": "Free-Air Correction",
  "中间层改正": "Bouguer Slab Correction",
  "磁主场扣除": "Main Field Removal",
  "曲面归算至水平面": "Level to Flat Datum",
  "向上延拓": "Upward Continuation",
  "正则化向下延拓": "Downward Continuation",
  "垂向一阶导数": "1st Vertical Derivative",
  "垂向二阶导数": "2nd Vertical Derivative",
  "水平导数模": "Total Horizontal Derivative",
  "解析信号振幅": "Analytic Signal Amplitude",
  "倾斜角 Tilt": "Tilt Angle",
  "剖面稳定化极": "Profile RTP (Stabilized)",
  "测线通道公式": "Line Channel Formula",
  "测点编辑": "Station Edit",

  // Toolbar modes & views
  "重力异常": "Gravity", "磁异常": "Magnetics", "重磁联合": "Joint",
  "设为基准": "Set Baseline", "色标": "Colorbar",
  "填色曲线": "Filled Curves", "仅曲线": "Lines Only", "全剖面": "Full Section", "残差": "Residual",
  "读数": "Inspect", "顶点": "Vertices", "平移": "Pan", "图层 ": "Layers ", "图层": "Layers",

  // Left / Right sidebars & inspector
  "模型单元": "Model Bodies", "新建": "New", "磁化强度差": "Magnetization", "磁化率差": "Susceptibility",
  "编辑单元": "Edit Body", "变换": "Transform", "地磁场参数": "Geomagnetic Field",
  "恢复默认": "Reset", "测线数据": "Line Data", "数据表": "Table",
  "测点表": "Stations", "统计指标": "Statistics", "计算日志": "Log",
  "单元名称": "Body Name", "地形测点": "Terrain", "重力异常参考值": "Gravity Obs",
  "磁异常参考值": "Magnetic Obs", "导入": "Import", "移除": "Remove", "添加测线": "Add Line",
  "工区项目": "Workspace", "方案快照": "Snapshots", "属性检视器": "Inspector",
  "请绘制或选择一个单元": "Draw or select a body",
  "磁倾角 I (°)": "Inclination I (°)", "磁偏角 D (°)": "Declination D (°)",
  "总场 F (nT)": "Total Field F (nT)", "测线方位 (°)": "Line Azimuth (°)",
  "未命名工区": "Untitled Workspace", "计算全剖面中…": "Computing section…",
  "正在加载模型…": "Loading model…", "工程已加载": "Workspace loaded",
  "关闭": "Close", "确认": "OK", "取消": "Cancel", "保存": "Save", "删除": "Delete",
  "移动鼠标联动读数": "Move cursor to inspect values",
  "地形线": "Terrain",
  "基础物性": "Base Properties", "走向与显示": "Strike & Display", "磁性与反演约束": "Magnetics & Bounds",
  "走向模型": "Strike Model", "地质花纹": "Hatch Pattern", "2D 无限": "2D Infinite", "2.5D 有限": "2.5D Finite", "纯色": "Solid Fill",
  "密度差": "Density Δρ",
  "砂岩点纹": "Sandstone Stipple", "灰岩砖纹": "Limestone Brick", "花岗岩十字": "Granite Cross", "角砾纹": "Fault Breccia",
  "测点与观测": "Stations & Observations", "筛选距离": "Filter distance", "距离排序": "Sort distance",
  "上一页": "Prev", "下一页": "Next",
  "距离 m": "Dist m", "高程 m": "Elev m",
  "重力目标 / mGal": "Grav Obs / mGal", "磁力目标 / nT": "Mag Obs / nT",
  "垂向重力异常": "Vertical Gravity Anomaly", "垂向重力残差": "Gravity Residual",
  "总场磁力异常": "Total Magnetic Anomaly", "总场磁力残差": "Magnetic Residual",
  "构造剖面": "Structural Section", "高程 / m": "Elev / m",
  "按密度差着色": "Shaded by Δρ", "按磁化强度差着色": "Shaded by ΔM", "按磁化率差着色": "Shaded by Δχ",
  "测线距离 / m": "Line Distance / m",
  "重力异常处理结果": "Processed Gravity", "磁异常处理结果": "Processed Magnetics",
  "输入曲线":"Input curve", "结果曲线":"Result curve", "原始曲线":"Original curve",
  "原始观测层": "Raw observation layer", "虚线　前一步   实线　处理结果": "Dashed: previous   Solid: result",

  // Layers & Export menus
  "选中体贡献": "Selected Body Contribution", "等值线": "Contours", "构造模型": "Structural Model",
  "示例层理与断层标记": "Reference Bedding & Faults", "参考点": "Observed Points", "全剖面叠加单元边界": "Overlay Body Outlines",
  "当前图 PNG": "Current View PNG", "全剖面 DAT": "Full Section DAT", "正演测点 DAT": "Forward Stations DAT",
  "正演地形线 CSV": "Forward Profile CSV", "残差 CSV": "Residuals CSV", "打包导出 ZIP": "Export Bundle ZIP",
  "进入出图编辑": "Figure Studio", "PPT 式": "PPT-style", "单通道": "Single channel",
  "技术报告 PDF": "Technical Report PDF",

  // Dockview tabs
  "联合剖面": "Joint Profile", "平面测网": "Plan Grid", "交会图": "Crossplot",
  "反演监控": "Monitor", "物性成像": "Imaging", "三维模型": "3D Model",

  // Hub welcome page
  "工区": "Workspaces",
  "打开本地工区，或从测线与测网开始。": "Open a local workspace, or start from profiles and grids.",
  "开始": "Start", "最近工区": "Recent",
  "新建空白工区": "New Blank Workspace",
  "打开工区　Ctrl+O": "Open Workspace  Ctrl+O",
  "工区库分页浏览": "Browse Workspace DB",
  "打开工区库　.gmproj": "Open Workspace DB  .gmproj",
  "导入剖面地形与异常": "Import Profile & Terrain",
  "导入平面测网": "Import Plan Grid",
  "尚无最近记录。可拖入 GMPZ、GMP2、DAT、CSV 或 XYZ。": "No recent workspaces. Drag in GMPZ, GMP2, DAT, CSV, or XYZ.",
  "恢复最近副本": "Restore Latest", "查看全部": "View All", "忽略": "Dismiss",

  // Key menu items
  "导入地形": "Import Terrain", "打开工区": "Open Workspace", "保存分片工区": "Save Archive (.gmpz)",
  "写入工区库版本": "Commit DB Version", "打开工区库": "Open DB (.gmproj)",
  "另存为旧版 GMP2": "Save Legacy GMP2", "恢复工区": "Recover Workspace",
  "关闭当前工区": "Close Workspace", "六体示例": "Six-Body Example",
  "生成六体合成观测": "Synthetic Six-Body Obs", "工区属性": "Workspace Properties",
  "打开结果文件夹": "Open Output Folder",
  "撤销": "Undo", "重做": "Redo", "克隆单元": "Duplicate Body", "删除单元": "Delete Body",
  "编辑顶点": "Edit Vertices", "重叠策略": "Overlap Policy", "共边联动": "Shared Edges",
  "操作历史": "History", "专注画布": "Focus Canvas", "适应测线": "Fit Line",
  "真倾角 1:1": "True Scale 1:1", "框选放大": "Box Zoom", "图层设置": "Layer Settings",
  "配色与色盲预览": "Palettes & CVD", "三维距离与面积测量": "3D Measure",
  "重力参考值": "Gravity Reference", "磁力参考值": "Magnetic Reference",
  "通道公式计算器": "Channel Calculator", "编辑当前通道": "Edit Channel",
  "删除当前通道": "Delete Channel", "导出平面通道表": "Export Channels",
  "地震与地质剖面底图": "Seismic / Section Backdrop", "GeoTIFF 影像底图": "GeoTIFF Backdrop",
  "移除配准底图": "Remove Backdrop", "LAS 直孔曲线": "LAS Borehole Log",
  "ASEG-GDF2 导入": "Import ASEG-GDF2", "平面测网导入": "Import Plan Grid",
  "视口空间索引检视": "Spatial Index Inspector", "投影转换": "Projection Transform",
  "平面重磁测点": "Plan Survey Stations", "三维地形 DEM": "3D Terrain DEM",
  "DEM 坐标系": "DEM CRS", "野外重磁改正": "Field Reduction",
  "航迹质控与模板库": "Flight QC & Templates", "野外改正明细": "Reduction Details",
  "外部改正表": "External Corrections", "测线航迹": "Line Route",
  "交点网络平差": "Network Adjustment", "多批平差对比": "Compare Batches",
  "移除平差批次": "Remove Batch", "单线交点调平": "Tie-Line Leveling",
  "开始录制处理宏": "Record Macro", "保存处理宏": "Save Macro", "重放处理宏": "Replay Macro",
  "取消录制": "Cancel Recording", "平面网格化": "Gridding", "二维 FFT": "2D FFT",
  "SPI 与 Tilt-Depth": "SPI & Tilt-Depth", "平面成果导出": "Export Grid",
  "平面示例": "Grid Example", "二维欧拉反褶积": "2D Euler Deconv",
  "沿地形延拓对比图": "Drape Continuation Figure", "导出处理结果": "Export Processed",
  "处理曲线": "Processed Curves",
  "绘制异常体": "Draw Body", "形状模板": "Shape Templates", "平移与缩放": "Move & Scale",
  "布尔裁剪": "Boolean Cut", "自定义层位与标注": "Horizons & Notes",
  "物性库": "Rock Library", "全剖面网格": "Section Mesh", "平面测点正演": "Forward to Stations",
  "层状背景": "Layered Background", "张量退磁": "Tensor Demag",
  "共享三维多面体": "Link 3D Polyhedra", "三维多面体与重力梯度": "3D Polyhedra & FTG",
  "观测高度与背景": "Sensor Height & Offset", "独立贡献": "Single-Body Contribution",
  "重力梯度联合反演": "FTG Joint Inversion", "重力梯度体元反演": "FTG Voxel Inversion",
  "几何反演": "Geometry Inversion", "单界面反演": "Interface Inversion (Parker)",
  "二维物性反演": "2D Property Inversion", "三维体元反演": "3D Voxel Inversion",
  "磁化矢量反演": "MVI Inversion", "深度学习反演": "Deep Learning Inversion",
  "成像诊断": "Imaging Diagnostics", "成像切片": "Imaging Slices",
  "物性反演": "Property Inversion", "反演约束": "Inversion Bounds",
  "暂停 / 继续": "Pause / Resume", "停止迭代": "Stop Iteration", "采纳结果": "Adopt Result",
  "残差统计": "Residual Stats", "残差视图": "Residual View",
  "图幅设置": "Color & Frame Setup", "纸张与双语制图规范": "Paper & i18n Spec",
  "导出中心": "Export Center", "矢量图 SVG": "Vector SVG", "剖面 PDF": "Profile PDF",
  "进入出图编辑（PPT 式）": "Figure Studio (PPT-style)", "图件排版": "Figure Layout",
  "技术报告": "Technical Report", "模型 DXF": "Model DXF", "成果包 ZIP": "Export ZIP",
  "多测线批量出图": "Batch Multi-Line Plot", "批量图册缺图检查": "Atlas Check",
  "灰度预览": "Grayscale preview",
  "全局命令": "Command Palette", "后台任务与脱敏诊断": "Jobs & Diagnostics",
  "地磁场计算器": "Geomagnetic Calc", "单位换算": "Unit Converter", "使用说明": "User Guide",

  // Continuation window (cont.html / cont.js)
  "通道": "Channel", "观测面": "Surface", "沿地形": "Drape", "水平 FFT": "Level FFT",
  "距离(m)": "Dist (m)", "阻尼 α": "Damp α", "重算": "Recompute",
  "查看": "View", "编辑图面": "Edit Slide", "重置视图": "Reset View", "同步测线": "Sync Line",
  "应用 ▾": "Apply ▾", "导出/模板 ▾": "Export/Tpl ▾", "导出 PNG": "Export PNG",
  "添加上延至处理链": "Add Upward to Pipeline", "添加下延至处理链": "Add Downward to Pipeline",
  "导出矢量图 SVG（可入 PPT/AI）": "Export Vector SVG (PPT/AI)",
  "导出当前缩放视图 PNG": "Export Zoomed View PNG",
  "上延 DAT（制表符，无表头）": "Upward DAT (tab, no header)",
  "下延 DAT（制表符，无表头）": "Downward DAT (tab, no header)",
  "三线对比 CSV（UTF-8）": "3-Curve Comparison CSV",
  "三线数据与诊断 JSON": "Data & Diagnostics JSON",
  "叠加参考 DAT（同里程、同单位）": "Overlay Reference DAT",
  "移除参考曲线": "Remove Reference",
  "保存版式模板 (.json)": "Save Layout Template (.json)",
  "载入版式模板 (.json)": "Load Layout Template (.json)",
  "后台求解等效源…": "Solving equivalent sources…",
  "尚未收到测线数据，请点击「同步测线」或从主窗口重新打开。": "No line data yet. Click Sync Line or reopen from main window.",
  "等待数据…": "Waiting for data…",
  "添加图元": "Insert", "＋ 文字图注": "+ Text", "＋ 箭头": "+ Arrow",
  "＋ 矩形框": "+ Rect", "＋ 椭圆圈": "+ Ellipse", "恢复默认版式": "Reset Layout",
  "提示：双击标题/轴标签/图注/图例项可直接改字；拖动时按住 Alt 关闭吸附；Delete 删除选中标注。": "Tip: Double-click labels/legend to edit text. Hold Alt while dragging to disable snap. Delete removes selected item.",

  // Deep Learning Studio (dl.html / dl.js)
  "环境": "Env", "＋ 新建": "+ New", "克隆方案": "Clone", "加载": "Load",
  "一键对齐": "Auto Align", "试跑 5 轮": "Trial 5 Ep", "开始训练": "Train",
  "推理": "Infer", "推回主窗口": "Push Back", "更多操作": "More",
  "同地形剖面批量推理": "Batch Infer (Same Terrain)",
  "导入异构工区清单…": "Import Multi-Survey Manifest…",
  "导入泛化盲测清单…": "Import Generalization Manifest…",
  "导出当前输入快照": "Export Input Snapshot",
  "导出当前快照参数": "Export Snapshot Config",
  "多参数网格搜索…": "Hyperparameter Grid Search…",
  "扫描三档学习率": "3-Step LR Sweep",
  "合成造样并导出": "Synthesize & Export Samples",
  "断点续训": "Resume Training", "物理微调": "Physics Fine-Tune",
  "保存检查点": "Save Checkpoint", "导出模型元数据": "Export Model Metadata",
  "导出标定曲线": "Export Calibration Curve", "导出 ONNX": "Export ONNX",
  "导入 ONNX": "Import ONNX", "ONNX 推理": "ONNX Infer", "导出训练脚本": "Export Train Script",
  "标准积木": "Standard Blocks", "底层散件": "Primitives", "我的模块": "My Blocks",
  "搜索模块": "Search blocks", "监控": "Monitor", "停止": "Stop", "方案参数": "Plan Config",
  "请选择场景": "Select a scenario",
  "新建反演方案": "New Inversion Plan", "从一个场景开始": "Start from a scenario",
  "训练监控　对数轴": "Training Monitor (Log Scale)",
  "多工区评估": "Multi-Survey Evaluation", "另存完整 JSON 报告": "Save Full JSON Report",
  "运行环境与硬件检测": "Runtime & Hardware Check", "正在检测…": "Probing…",
  "选择解释器…": "Select Python…", "恢复自动发现": "Auto-Discover", "重新检测": "Re-probe",
  "本机 Conda 环境": "Local Conda Envs", "使用所选环境": "Use Selected",
  "打包为子图": "Group into Subgraph", "子图名称": "Subgraph Name",
  "输入端口名（逗号分隔）": "Input Ports (comma-sep)", "输出端口名": "Output Port",
  "同时保存到「我的模块」": "Also save to My Blocks", "确认打包": "Create Subgraph",
  "多参数网格搜索（最多 12 组）": "Grid Search (max 12 runs)",
  "学习率（逗号分隔）": "Learning Rates (comma-sep)",
  "开始搜索": "Start Search",
  "将打开对应标签并按验证/拟合误差排序。": "Opens tabs and ranks runs by validation/fit error.",
  "点击积木查看属性，右键编辑结构，拖动圆点连接端口": "Click a block for properties, right-click to edit, drag dots to wire",
  "收起 →": "Collapse →", "高级参数": "Advanced", "展开内部网络": "Expand Sub-network",
  "进入子图编辑": "Edit Subgraph", "主网络": "Root Graph", "子图": "Subgraph",
  "子图输入端口": "Subgraph Input", "子图内部": "Inside Subgraph", "待连线": "Unwired",
  "FP32　物理残差": "FP32 Physics Residual",
  "按合成体中心横坐标区间隔离训练与验证。物理损失用当前观测，验证损失仅针对合成模型。": "Train/val split is isolated by synthetic body X-center. Physics loss uses live obs; val loss uses synthetic models.",
  "① 数据输入": "① Input", "② 特征提取": "② Features", "③ 网络主干": "③ Backbone",
  "④ 输出与约束": "④ Head & Loss", "⑤ 训练评估": "⑤ Training",
  // DL blocks
  "观测输入": "Obs Input", "特征提取": "Feature Extractor", "多尺度延拓": "Multi-Scale Cont.",
  "空间导数": "Spatial Deriv.", "U-Net 编解码": "U-Net Encoder-Dec", "残差特征": "Residual Block",
  "物性输出": "Property Head", "物理约束": "Physics Loss", "训练器": "Trainer",
  "卷积": "Conv Block", "通道注意力": "Channel Attention", "多尺度空洞卷积": "ASPP Block",
  "分块令牌": "Patch Tokens", "门控融合": "Gated Fusion", "随机失活": "Dropout",
  "坐标感知机": "Coord MLP", "拼接融合": "Concat Merge", "相加融合": "Add Fusion",
  "平均池化": "Avg Pool", "上采样": "Upsample", "自定义子图": "Custom Subgraph",
  "重力特征": "Gravity Features", "磁力特征": "Magnetic Features",
  // DL scenes & descriptions
  "剖面快速反演": "Quick Profile Inversion", "三维体元成像": "3D Voxel Imaging",
  "重磁联合反演": "Joint Grav-Mag Inversion", "无标签物理反演": "Unsupervised PINN",
  "空白画布": "Blank Canvas",
  "剖面　U-Net": "Profile · U-Net", "平面观测　3D": "Plan Grid · 3D",
  "双物性　交叉梯度": "Joint · Cross-grad", "坐标编码　PINN": "Coord · PINN", "自行连接模块": "Custom graph",
  // DL parameter labels & options
  "目标": "Target", "输出模式": "Output Mode", "FTG 六分量输入": "FTG 6-Comp Input",
  "界面物性差": "Contrast", "异方差输出 (μ,σ²)": "Heteroscedastic (μ,σ²)",
  "直孔硬约束": "Borehole Constraint", "三维": "3D Volume",
  "北向 / 剖面": "North / Profile", "东向": "East", "垂向": "Depth",
  "地形掩膜": "Terrain Mask", "厚度 m": "Thickness m", "成像先验": "Imaging Prior",
  "仅选择你信任的解释器": "Only select a trusted interpreter", "调度器": "Scheduler",
  "沿地形延拓对比": "Drape Continuation",
  "处理方式": "Mode", "地表上方高度 m": "Height Above Ground m",
  "重力偏移 mGal": "Gravity Offset mGal", "磁力偏移 nT": "Magnetic Offset nT",
  "归一化": "Norm", "卷积核": "Kernel", "失活率": "Dropout",
  "物理权重": "Physics Wt", "平滑权重": "Smooth Wt", "交叉梯度": "Cross-Grad",
  "无标签": "Unsupervised", "样本数": "Samples", "学习率": "LR", "优化器": "Optimizer",
  "学习率调度": "Scheduler", "CUDA 混合精度": "CUDA AMP", "早停容忍": "Patience",
  "轮数": "Epochs", "噪声比": "Noise", "MC 随机推理": "MC Passes", "冻结": "Freeze",
  "重力": "Gravity", "磁力": "Magnetics", "重磁": "Joint",
  "标量物性": "Scalar", "磁化矢量 (MVI)": "MVI Vector", "界面深度": "Interface",
  "标准化": "Z-score", "极差": "Min-Max", "对称对数": "Symlog",
  "SGD 动量": "SGD Mom.", "常量": "Constant", "余弦退火": "Cosine", "平台衰减": "Plateau",
  // DL monitor legend & env table
  "总损失  ": "Total  ", "模型  ": "Model  ", "物理  ": "Physics  ", "交叉  ": "Cross  ", "验证  ": "Val  ",
  "解释器来源": "Python Source", "失效路径": "Missing Path", "NVIDIA 驱动 / 显卡": "NVIDIA Driver / GPU",
  "PyTorch 实测显存": "PyTorch VRAM", "系统内存": "System RAM", "训练": "Train",
  "自动发现": "Auto-detected", "自定义": "Custom", "未找到": "Not found", "未安装": "Not installed", "未检测到": "Not detected",
  "展开全部参数": "Show All Params", "自动对齐　1×1 卷积": "Auto Align (1×1 Conv)",
  "打包为子图…": "Group into Subgraph…", "复制副本": "Duplicate", "保存为我的模块": "Save to My Blocks",
  "旁路并移除": "Bypass & Remove", "删除此模块": "Delete Block", "插入卷积": "Insert Conv", "断开连线": "Disconnect"
};

function gwTr(text, lang = null) {
  if (typeof text !== "string" || !text) return text;
  const active = lang || (typeof gwLoadSettings === "function" ? gwLoadSettings().lang : "zh-CN");
  if (active !== "en-US") return text;
  if (Object.hasOwn(GW_ZH_TO_EN, text)) return GW_ZH_TO_EN[text];
  const trimmed = text.trim();
  if (Object.hasOwn(GW_ZH_TO_EN, trimmed)) {
    return text.replace(trimmed, GW_ZH_TO_EN[trimmed]);
  }
  let m;
  if ((m = trimmed.match(/^方案\s+(\d+)$/))) return text.replace(trimmed, `Snapshots ${m[1]}`);
  if ((m = trimmed.match(/^(\d+)\s*点$/))) return text.replace(trimmed, `${m[1]} pts`);
  if ((m = trimmed.match(/^(\d+)\s*行$/))) return text.replace(trimmed, `${m[1]} rows`);
  if ((m = trimmed.match(/^工程已加载\s+(.+)$/))) return text.replace(trimmed, `Loaded  ${m[1]}`);
  if ((m = trimmed.match(/^实时正演\s+(.+)$/))) return text.replace(trimmed, `Forward  ${m[1]}`);
  if ((m = trimmed.match(/^已更新(?:工程|单元)?\s*(.*)$/))) return text.replace(trimmed, m[1] ? `Updated  ${m[1]}` : "Updated");
  if ((m = trimmed.match(/^(\d+)\s+(剖面快速反演|三维体元成像|重磁联合反演|无标签物理反演|空白画布)$/))) {
    return text.replace(trimmed, `${m[1]} ${GW_ZH_TO_EN[m[2]] || m[2]}`);
  }
  if ((m = trimmed.match(/^环境\s*·\s*(CUDA|CPU|缺依赖)$/))) {
    return text.replace(trimmed, `Env · ${m[1] === "缺依赖" ? "Missing deps" : m[1]}`);
  }
  if ((m = trimmed.match(/^(\d+)\s*层\s*·\s*双击编辑$/))) {
    return text.replace(trimmed, `${m[1]} layers · double-click to edit`);
  }
  if (trimmed.includes("峰值约 ") && (trimmed.includes("连线完整") || trimmed.includes("导入观测") || trimmed.includes("有观测"))) {
    return trimmed
      .replace("● 连线完整", "● Graph valid")
      .replace("○ 请先导入观测", "○ Import observations first")
      .replace("● 有观测", "● Obs ready")
      .replace("运行时选择 11 列 FTG CSV", "Pick 11-col FTG CSV at runtime")
      .replace("峰值约 ", "Est. peak ")
      .replace("（点击定位）", " (click to locate)")
      .replace("(超预算)", "(over budget)");
  }
  if (trimmed.includes("请先在主窗口导入相应观测")) {
    return trimmed
      .replace("本地直角坐标", "Local Cartesian")
      .replace("本地坐标", "Local CRS")
      .replace("重力已就绪", "Gravity ready")
      .replace("磁力已就绪", "Magnetics ready")
      .replace(/平面测点\s*(\d+)/, "Plan stations $1")
      .replace("请先在主窗口导入相应观测", "Import observations in the main window first");
  }
  if (trimmed.includes("测点　高程↑")) {
    return trimmed
      .replace("本地坐标", "Local CRS")
      .replace("本地直角坐标", "Local Cartesian")
      .replace(/(\d+)\s*测点/, "$1 pts")
      .replace("高程↑", "Elev↑");
  }
  return text;
}

function gwTranslateDom(lang = "zh-CN", root = document.body) {
  if (!root) return;
  document.documentElement.lang = lang === "en-US" ? "en" : "zh-CN";
  const skipTags = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "CODE", "PRE"]);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || skipTags.has(parent.tagName) || parent.closest("[data-gw-fixed]")) return NodeFilter.FILTER_REJECT;
      if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  let node;
  while ((node = walker.nextNode())) {
    if (node.__gwZh === undefined) {
      const orig = node.nodeValue;
      const key = orig.trim();
      if (gwTr(orig, "en-US") !== orig || Object.hasOwn(GW_ZH_TO_EN, orig) || Object.hasOwn(GW_ZH_TO_EN, key)) {
        node.__gwZh = orig;
      } else {
        continue;
      }
    }
    node.nodeValue = lang === "en-US" ? gwTr(node.__gwZh, "en-US") : node.__gwZh;
  }
  root.querySelectorAll("[title]").forEach(el => {
    if (typeof el.title !== "string" || el.closest("[data-gw-fixed]")) return;
    if (el.dataset.gwTitleZh === undefined) {
      if (gwTr(el.title, "en-US") !== el.title || Object.hasOwn(GW_ZH_TO_EN, el.title.trim())) el.dataset.gwTitleZh = el.title;
      else return;
    }
    el.title = lang === "en-US" ? gwTr(el.dataset.gwTitleZh, "en-US") : el.dataset.gwTitleZh;
  });
  root.querySelectorAll("input[placeholder]").forEach(el => {
    if (typeof el.placeholder !== "string") return;
    if (el.dataset.gwPhZh === undefined) {
      if (Object.hasOwn(GW_ZH_TO_EN, el.placeholder.trim())) el.dataset.gwPhZh = el.placeholder;
      else return;
    }
    el.placeholder = lang === "en-US" ? gwTr(el.dataset.gwPhZh, "en-US") : el.dataset.gwPhZh;
  });
  root.querySelectorAll("option").forEach(el => {
    if (el.dataset.gwOptZh === undefined) {
      const orig = el.textContent;
      if (gwTr(orig, "en-US") !== orig || Object.hasOwn(GW_ZH_TO_EN, orig.trim())) el.dataset.gwOptZh = orig;
      else return;
    }
    el.textContent = lang === "en-US" ? gwTr(el.dataset.gwOptZh, "en-US") : el.dataset.gwOptZh;
  });
}

if (typeof module !== "undefined") {
  module.exports = { GW_DEFAULT_SETTINGS, GW_ZH_TO_EN, gwLoadSettings, gwSaveSettings, gwTr };
}
