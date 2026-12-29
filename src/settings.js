"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const native = window.chrome?.webview;

  const ICONS = {
    general: "M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z",
    appearance: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z",
    language: "M3 5h12M9 3v2m1.048 9.5A18.022 18.022 0 0 1 6.412 9m6.088 9h7M11 21l5-10 5 10M12.751 5C11.783 10.77 8.07 15.61 3 18.129",
    cartography: "M2 6l6-3 8 3 6-3v15l-6 3-8-3-6 3ZM8 3v15m8 3V6",
    compute: "M4 6h16M4 12h16M4 18h16M9 4v4M15 10v4M10 16v4",
    dl: "M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3ZM12 12l8-4.5M12 12v9M12 12L4 7.5",
    privacy: "M12 3l7 3v6c0 5-3.5 8-7 9-3.5-1-7-4-7-9V6l7-3Z",
    shortcuts: "M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM6 10h2m3 0h2m3 0h2M6 14h12",
    about: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 16v-4M12 8h.01"
  };

  const PALETTE_EN = {
    "diverging-rdbu": "RdBu Diverging (Default)",
    "diverging-vik": "Blue-White-Brown (Crameri vik)",
    "viridis": "Viridis (CVD-safe Sequential)",
    "cividis": "Cividis (Red-Green Friendly)",
    "plasma": "Plasma (High-Contrast Sequential)",
    "night": "Dark RdBu Diverging"
  };

  const svgIcon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name] || ICONS.general}"/></svg>`;

  const SHORTCUTS = [
    [["打开设置", "Open Settings"], "Ctrl + ,"],
    [["命令面板", "Command Palette"], "Ctrl + K"],
    [["打开工区", "Open Workspace"], "Ctrl + O"],
    [["保存分片工区 (.gmpz)", "Save Workspace (.gmpz)"], "Ctrl + S"],
    [["撤销 / 重做", "Undo / Redo"], "Ctrl + Z / Ctrl + Y"],
    [["导出中心", "Export Center"], "Ctrl + E"],
    [["克隆选中单元", "Duplicate Selected Body"], "Ctrl + D"],
    [["删除选中单元", "Delete Selected Body"], "Delete"],
    [["单元变换 / 读数 / 绘制 / 顶点 / 平移 / 框选", "Transform / Inspect / Draw / Vertices / Pan / Zoom"], "V / R / N / E / H / Z"],
    [["适应完整测线", "Fit Full Line"], "Home"],
    [["真倾角 1:1 比例", "True Dip Ratio 1:1"], "L"],
    [["专注画布视图", "Focus Canvas"], "F11"],
    [["使用说明", "User Guide"], "F1"],
    [["取消操作 / 关闭菜单", "Cancel / Close Menu"], "Esc"]
  ];

  let state = gwLoadSettings();
  let activeCat = "general";
  let searchText = "";
  let toastTimer = null;
  let confirmReset = false;
  let confirmClearRecent = false;

  const isEn = () => state.lang === "en-US";
  const t = (zh, en) => (isEn() ? en : zh);

  function post(msg) {
    if (native) native.postMessage(msg);
  }

  function showToast(text, err = false) {
    clearTimeout(toastTimer);
    const el = $("toast");
    el.textContent = text;
    el.classList.toggle("err", !!err);
    el.hidden = false;
    toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
  }

  function applyThemeAndMeta() {
    document.body.classList.toggle("night", state.theme === "dark");
    document.documentElement.lang = isEn() ? "en" : "zh-CN";
    document.title = t("设置　GravWeave beta v0.2.8", "Settings　GravWeave beta v0.2.8");
    $("backLabel").textContent = t("返回应用", "Back to app");
    $("searchInput").placeholder = t("搜索设置", "Search settings");
  }

  function commitPatch(patch) {
    const focusKey=document.activeElement?.closest("[data-setting]")?.dataset.setting;
    state = gwSaveSettings(patch);
    confirmReset = false;
    confirmClearRecent = false;
    applyThemeAndMeta();
    render();
    if(focusKey)document.querySelector('[data-setting="'+CSS.escape(focusKey)+'"] :is(select,input,button.active,button:not(.theme-pill))')?.focus({preventScroll:true});
    post({ type: "update", settings: state });
  }

  function paletteOptions() {
    if (typeof scientificPalettes !== "undefined") {
      return Object.entries(scientificPalettes).map(([id, entry]) => [
        id,
        isEn() ? (PALETTE_EN[id] || entry.label) : entry.label
      ]);
    }
    return Object.entries(PALETTE_EN).map(([id, en]) => [id, isEn() ? en : id]);
  }

  function getCategories() {
    return [
      {
        group: t("应用", "Application"),
        items: [
          {
            id: "general",
            icon: "general",
            label: t("通用", "General"),
            desc: t("管理工区保存策略、最近记录与窗口退出行为", "Manage workspace autosave, recent list, and exit behavior"),
            sections: [
              {
                title: t("工区与恢复", "Workspaces & Recovery"),
                rows: [
                  {
                    type: "select",
                    key: "autosaveSec",
                    label: t("自动恢复保存间隔", "Auto-recovery interval"),
                    desc: t("有未保存修改时定时写入恢复副本，降低意外退出风险", "Periodically snapshot unsaved changes to recovery storage"),
                    options: [
                      ["0", t("关闭", "Off")],
                      ["30", t("每 30 秒", "Every 30 s")],
                      ["60", t("每 60 秒（默认）", "Every 60 s (Default)")],
                      ["180", t("每 180 秒", "Every 180 s")]
                    ]
                  },
                  {
                    type: "select",
                    key: "recentLimit",
                    label: t("最近工区记录上限", "Recent workspaces limit"),
                    desc: t("控制启动页保留的本地最近工区数量", "Maximum number of recent workspaces kept on the start screen"),
                    options: [
                      ["5", t("5 条", "5 items")],
                      ["10", t("10 条", "10 items")],
                      ["15", t("15 条（默认）", "15 items (Default)")]
                    ]
                  },
                  {
                    type: "toggle",
                    key: "confirmClose",
                    label: t("退出时提示未保存更改", "Prompt before closing with unsaved changes"),
                    desc: t("关闭主窗口时若存在未保存编辑，弹出二次确认对话框", "Show a confirmation dialog when exiting with unsaved edits")
                  }
                ]
              },
              {
                title: t("诊断与队列", "Diagnostics"),
                rows: [
                  {
                    type: "button",
                    label: t("后台任务与脱敏诊断", "Background jobs & diagnostics"),
                    desc: t("在主窗口打开任务队列与诊断摘要面板", "Open the job queue and diagnostic panel in the main window"),
                    btnText: t("打开面板", "Open"),
                    onClick: () => post({ type: "action", name: "openOps" })
                  }
                ]
              }
            ]
          },
          {
            id: "appearance",
            icon: "appearance",
            label: t("外观", "Appearance"),
            desc: t("调整界面配色主题、字号密度与剖面视觉细节", "Adjust theme, text scale, and profile visual overlays"),
            sections: [
              {
                title: t("主题与排版", "Theme & Typography"),
                rows: [
                  {
                    type: "theme",
                    key: "theme",
                    label: t("界面主题", "Theme"),
                    desc: t("在制图浅（暖纸）与仪器深（炭灰）之间实时切换，所有窗口同步", "Switch live between Survey Vellum (Light) and Instrument Charcoal (Dark)")
                  },
                  {
                    type: "select",
                    key: "motion",
                    label: t("界面动效","Interface motion"),
                    desc: t("系统开启减少动态效果时自动停用动效。","System reduced motion overrides this setting."),
                    options: [["standard", t("标准","Standard")], ["reduced", t("精简","Reduced")], ["off", t("关闭","Off")]]
                  },
                  {
                    type: "select",
                    key: "fontSize",
                    label: t("界面字号", "Interface font size"),
                    desc: t("调整侧栏、菜单与启动页的文字显示尺寸（不影响画布坐标比例）", "Scale menus, sidebars, and welcome screen text without affecting plot geometry"),
                    options: [
                      ["12", t("12 px　紧凑", "12 px  Compact")],
                      ["13", t("13 px　标准", "13 px  Default")],
                      ["14", t("14 px　宽松", "14 px  Comfortable")]
                    ]
                  }
                ]
              },
              {
                title: t("剖面显示", "Profile Overlays"),
                rows: [
                  {
                    type: "toggle",
                    key: "showPatterns",
                    label: t("显示地质花纹", "Show geological hatch patterns"),
                    desc: t("在构造剖面多边形内部绘制岩性点纹、砖纹与角砾纹理", "Render lithology stipple, brick, and fault hatch fills inside model bodies")
                  },
                  {
                    type: "toggle",
                    key: "showCrosshair",
                    label: t("显示联动十字游标", "Show linked crosshair cursor"),
                    desc: t("移动鼠标时在重力、磁力与构造三幅剖面间同步竖向定位线", "Sync the vertical tracking line across gravity, magnetic, and model panels")
                  }
                ]
              }
            ]
          },
          {
            id: "language",
            icon: "language",
            label: t("语言与格式", "Language & Format"),
            desc: t("切换应用界面语言、导出报告语言与数值显示精度", "Configure UI language, report language, and numeric display precision"),
            sections: [
              {
                title: t("语言", "Language"),
                rows: [
                  {
                    type: "select",
                    key: "lang",
                    label: t("界面语言", "Interface language"),
                    desc: t("即时切换设置窗口、启动页与主工作台菜单及标签语言", "Switch Settings, Start Hub, main menus, and tab labels immediately"),
                    options: [
                      ["zh-CN", "简体中文 (zh-CN)"],
                      ["en-US", "English (en-US)"]
                    ]
                  },
                  {
                    type: "select",
                    key: "reportLang",
                    label: t("默认报告与图件语言", "Default report & figure language"),
                    desc: t("新建出图版式与技术报告时采用的默认标注语言", "Default annotation language for newly created figure layouts and reports"),
                    options: [
                      ["auto", t("跟随界面语言", "Match UI language")],
                      ["zh", "简体中文"],
                      ["en", "English"]
                    ]
                  }
                ]
              },
              {
                title: t("数值格式", "Numeric Formatting"),
                rows: [
                  {
                    type: "select",
                    key: "sigDigits",
                    label: t("读数栏小数精度", "Readout precision"),
                    desc: t("控制主界面底部联动读数栏的异常值显示位数", "Decimal digits displayed in the bottom cursor readout bar"),
                    options: [
                      ["3", t("3 位小数", "3 decimals")],
                      ["4", t("4 位小数", "4 decimals")],
                      ["5", t("5 位小数（默认）", "5 decimals (Default)")],
                      ["6", t("6 位小数", "6 decimals")]
                    ]
                  }
                ]
              }
            ]
          },
          {
            id: "cartography",
            icon: "cartography",
            label: t("画布与制图", "Canvas & Cartography"),
            desc: t("设置默认色带、色盲预览模式及图件导出规格", "Set default colormaps, CVD preview, and print export specs"),
            sections: [
              {
                title: t("配色方案", "Color Schemes"),
                rows: [
                  {
                    type: "select",
                    key: "defaultPalette",
                    label: t("默认配色", "Default palette"),
                    desc: t("用于新建色标视图及色标设置对话框的初始色带", "Initial colormap used for new color-shaded sections and setup dialogs"),
                    options: paletteOptions()
                  },
                  {
                    type: "select",
                    key: "defaultCbMode",
                    label: t("默认色盲预览", "Default color-vision preview"),
                    desc: t("模拟不同色觉类型以检验图件色带可区分性", "Simulate color vision deficiency when inspecting colormap legibility"),
                    options: [
                      ["none", t("正常视力", "Normal vision")],
                      ["protanopia", t("红色盲模拟 (Protanopia)", "Protanopia simulation")],
                      ["deuteranopia", t("绿色盲模拟 (Deuteranopia)", "Deuteranopia simulation")],
                      ["tritanopia", t("蓝色盲模拟 (Tritanopia)", "Tritanopia simulation")],
                      ["grayscale", t("灰度预览","Grayscale preview")]
                    ]
                  }
                ]
              },
              {
                title: t("导出规格", "Export Defaults"),
                rows: [
                  {
                    type: "select",
                    key: "defaultDpi",
                    label: t("默认导出分辨率 (DPI)", "Default export DPI"),
                    desc: t("应用于 PNG 图像导出与独立延拓对比图默认清晰度", "Resolution applied to PNG exports and continuation figure windows"),
                    keywords: "dpi png resolution 分辨率 清晰度",
                    options: [
                      ["300", "300 dpi"],
                      ["600", "600 dpi"]
                    ]
                  },
                  {
                    type: "select",
                    key: "defaultPaper",
                    label: t("默认出图纸张", "Default paper size"),
                    desc: t("用于报告排版与 PDF 图件输出的默认纸张方向", "Default page size and orientation for PDF layout exports"),
                    options: [
                      ["A4-P", t("A4 纵向", "A4 Portrait")],
                      ["A4-L", t("A4 横向", "A4 Landscape")],
                      ["A3-L", t("A3 横向", "A3 Landscape")]
                    ]
                  }
                ]
              }
            ]
          }
        ]
      },
      {
        group: t("求解", "Compute"),
        items: [
          {
            id: "compute",
            icon: "compute",
            label: t("计算与求解", "Compute & Solvers"),
            desc: t("配置默认求解后端及向下延拓正则化参数", "Configure solver backend preference and downward continuation defaults"),
            sections: [
              {
                title: t("并行加速", "Acceleration"),
                rows: [
                  {
                    type: "select",
                    key: "gpuMode",
                    label: t("三维求解计算后端", "3D solver backend"),
                    desc: t("默认优先使用可用 GPU，无兼容显卡时自动回退 CPU 无矩阵计算", "Prefer GPU when available and fall back to matrix-free CPU automatically"),
                    options: [
                      ["auto", t("自动（GPU 优先）", "Auto (GPU preferred)")],
                      ["cpu", t("仅使用 CPU 无矩阵", "CPU matrix-free only")]
                    ]
                  }
                ]
              },
              {
                title: t("位场延拓默认值", "Continuation Defaults"),
                rows: [
                  {
                    type: "select",
                    key: "defaultDownMode",
                    label: t("默认下延阻尼策略", "Default damping selection"),
                    desc: t("新建正则化向下延拓步骤时的初始参数选择方法", "Initial regularization method for new downward continuation steps"),
                    options: [
                      ["gcv", t("广义交叉验证 (GCV)", "Generalized Cross-Validation (GCV)")],
                      ["curve", t("L 曲线拐点", "L-curve corner")],
                      ["manual", t("手动指定 α", "Manual α")]
                    ]
                  },
                  {
                    type: "number",
                    key: "defaultDownAlpha",
                    label: t("默认手动阻尼系数 α", "Default manual damping α"),
                    desc: t("有效范围 1e-8 至 1，数值越小保留高频越多但对噪声越敏感", "Range 1e-8 to 1. Lower values keep higher frequencies with more noise sensitivity")
                  }
                ]
              }
            ]
          },
          {
            id: "dl",
            icon: "dl",
            label: t("深度学习", "Deep Learning"),
            desc: t("打开模块化深度学习反演工作台以管理网络与训练环境", "Launch the modular deep learning workbench and environment tools"),
            sections: [
              {
                title:t("训练环境","Training environment"),
                rows:[
                  {type:"button",label:t("默认 Python / Conda","Default Python / Conda"),desc:state.configuredPython||t("自动发现。选择可信环境内的 python.exe。","Automatic. Choose python.exe in a trusted environment."),btnText:t("选择解释器","Choose interpreter"),onClick:()=>post({type:"preference",name:"selectPython"})},
                  {type:"button",label:t("恢复自动发现","Reset interpreter"),desc:t("训练设备由所选环境的 PyTorch 决定。三维求解器的 GPU 偏好单独设置。","PyTorch selects the training device separately from the 3D solver preference."),btnText:t("恢复","Reset"),onClick:()=>post({type:"preference",name:"resetPython"})},
                ]
              },
              {
                title: t("独立工作台", "Workbench"),
                rows: [
                  {
                    type: "button",
                    label: t("深度学习反演窗口", "Deep Learning Inversion Studio"),
                    desc: t("通过可视化模块自由拼装网络结构、配置训练超参数并监测曲线", "Assemble network blocks visually, tune hyperparameters, and monitor training curves"),
                    btnText: t("打开工作台", "Open Studio"),
                    primary: true,
                    onClick: () => post({ type: "action", name: "openDl" })
                  }
                ]
              }
            ]
          }
        ]
      },
      {
        group: t("系统", "System"),
        items: [
          {
            id: "privacy",
            icon: "privacy",
            label: t("数据与存储", "Data & Storage"),
            desc: t("快速访问本地恢复副本、脱敏诊断日志与最近工区历史", "Quickly access local recovery snapshots, diagnostic logs, and recent history"),
            sections: [
              {
                title:t("工区与缓存","Workspace and cache"),
                rows:[
                  {type:"button",label:t("默认工区目录","Default workspace folder"),desc:state.workspacePath||t("使用程序默认位置","Application default"),btnText:t("选择目录","Choose folder"),onClick:()=>post({type:"preference",name:"workspacePath"})},
                  {type:"button",label:t("外部资料缓存目录","External data cache"),desc:state.cachePath||t("存放地震索引，不改变原始文件位置。","Seismic trace index directory. Source files stay in place."),btnText:t("选择目录","Choose folder"),onClick:()=>post({type:"preference",name:"cachePath"})},
                  {type:"select",key:"cacheMiB",label:t("磁盘缓存配额","Disk cache limit"),desc:t("用于地震道头索引，不改变计算内存上限。","For large-file indexes, independent of the RAM limit."),options:[256,512,1024,2048,4096,8192].map(n=>[String(n),n+" MiB"])},
                  {type:"button",label:t("地震索引","Seismic indexes"),desc:t("仅清除当前缓存目录的地震索引","Only indexes in this cache directory"),btnText:t("清理","Clear"),onClick:()=>post({type:"clearTraceCache"})},
                  {type:"button",label:t("恢复默认目录","Reset directories"),desc:t("不移除文件","Keeps files in place"),btnText:t("恢复","Reset"),onClick:()=>post({type:"preference",name:"resetFolders"})}
                ]
              },
              {
                title:t("可信插件授权","Trusted plugins"),
                rows:[{type:"button",label:t("本地代码授权","Local code grants"),desc:t("已授权 "+(state.pluginGrantCount||0)+" 项。此版本不加载外部插件。","Stored grants: "+(state.pluginGrantCount||0)+". External plugins are disabled."),btnText:t("撤销全部","Revoke all"),onClick:()=>post({type:"preference",name:"revokePlugins"})}]
              },
              {
                title: t("本地目录", "Local Folders"),
                rows: [
                  {
                    type: "button",
                    label: t("配置目录","Configuration folder"),
                    desc: t("查看本机设置与窗口布局","View local preferences and window layouts"),
                    btnText: t("打开目录","Open folder"),
                    onClick: () => post({type:"action",name:"openConfig"})
                  },
                  {
                    type:"button",
                    label: t("地震索引缓存","Seismic index cache"),
                    desc: t("打开当前使用的地震索引目录","Open the active seismic index directory"),
                    btnText: t("打开目录","Open folder"),
                    onClick: () => post({type:"action",name:"openCache"})
                  },
                  {
                    type:"button",
                    label: t("恢复副本目录", "Recovery folder"),
                    desc: t("查看软件自动保存的工区恢复副本文件", "Open the directory containing automatic workspace recovery snapshots"),
                    btnText: t("打开目录", "Open folder"),
                    onClick: () => post({ type: "action", name: "openRecovery" })
                  },
                  {
                    type: "button",
                    label: t("诊断日志目录", "Diagnostic logs"),
                    desc: t("查看本地脱敏运行日志，便于排查求解或文件读写问题", "Open sanitized local runtime logs for troubleshooting"),
                    btnText: t("打开目录", "Open folder"),
                    onClick: () => post({ type: "action", name: "openLogs" })
                  }
                ]
              },
              {
                title: t("历史清理", "History"),
                rows: [
                  {
                    type: "button",
                    label: t("清空最近工区列表", "Clear recent workspaces"),
                    desc: t("仅清除启动页中的路径记录，不会删除磁盘上的原始工区文件", "Removes entries from the Start Hub list without deleting files on disk"),
                    btnText: confirmClearRecent ? t("再次点击确认清空", "Click again to confirm") : t("清空列表", "Clear list"),
                    danger: true,
                    confirming: confirmClearRecent,
                    onClick: () => {
                      if (!confirmClearRecent) {
                        confirmClearRecent = true;
                        render();
                        return;
                      }
                      confirmClearRecent = false;
                      post({ type: "action", name: "clearRecent" });
                      render();
                    }
                  }
                ]
              }
            ]
          },
          {
            id: "shortcuts",
            icon: "shortcuts",
            label: t("快捷键", "Shortcuts"),
            desc: t("主工作台与启动页支持的常用键盘快捷键", "Keyboard shortcuts available in the Start Hub and main workbench"),
            custom: "shortcuts"
          },
          {
            id: "about",
            icon: "about",
            label: t("关于", "About"),
            desc: t("版本信息、使用文档与偏好设置重置", "Version information, user guide, and preference reset"),
            custom: "about"
          }
        ]
      }
    ];
  }

  function buildControl(row) {
    const wrap = document.createElement("div");
    wrap.className = "row-ctrl";
    if(row.key)wrap.dataset.setting=row.key;

    if (row.type === "theme") {
      const box = document.createElement("div");
      box.className = "theme-pills";
      const opts = [
        ["light", "#f4f2ec", t("制图浅", "Light")],
        ["dark", "#181a1c", t("仪器深", "Dark")]
      ];
      for (const [val, swatchColor, label] of opts) {
        const b = document.createElement("button");
        b.type = "button";
        b.setAttribute("aria-pressed",String(state.theme===val));
        b.className = "theme-pill" + (state.theme === val ? " active" : "");
        b.innerHTML = `<span class="swatch" style="background:${swatchColor}"></span><span>${label}</span>`;
        b.onclick = () => {
          if (state.theme !== val) commitPatch({ theme: val });
        };
        box.append(b);
      }
      wrap.append(box);
      return wrap;
    }

    if (row.type === "select") {
      const sel = document.createElement("select");
      sel.className = "ctrl-select";
      sel.setAttribute("aria-label", row.label);
      const cur = String(state[row.key]);
      for (const [val, text] of row.options) {
        const opt = new Option(text, String(val));
        if (String(val) === cur) opt.selected = true;
        sel.add(opt);
      }
      sel.onchange = () => {
        const raw = sel.value;
        const numKeys = ["fontSize", "autosaveSec", "recentLimit", "sigDigits", "defaultDpi", "cacheMiB"];
        commitPatch({ [row.key]: numKeys.includes(row.key) ? Number(raw) : raw });
      };
      wrap.append(sel);
      return wrap;
    }

    if (row.type === "toggle") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toggle";
      btn.setAttribute("role", "switch");
      btn.setAttribute("aria-label", row.label);
      const checked = !!state[row.key];
      btn.setAttribute("aria-checked", String(checked));
      btn.onclick = () => commitPatch({ [row.key]: !checked });
      wrap.append(btn);
      return wrap;
    }

    if (row.type === "number") {
      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "ctrl-num";
      inp.value = String(state[row.key]);
      inp.setAttribute("aria-label", row.label);
      inp.spellcheck = false;
      const saveVal = () => {
        const n = Number(inp.value.trim());
        if (!Number.isFinite(n) || n < 1e-8 || n > 1) {
          inp.value = String(state[row.key]);
          showToast(t("α 须为 1e-8 至 1 之间的有效数值", "α must be between 1e-8 and 1"), true);
          return;
        }
        if (n !== state[row.key]) commitPatch({ [row.key]: n });
      };
      inp.onchange = saveVal;
      inp.onkeydown = e => { if (e.key === "Enter") inp.blur(); };
      wrap.append(inp);
      return wrap;
    }

    if (row.type === "button") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ctrl-btn"
        + (row.primary ? " primary" : "")
        + (row.danger ? " danger" : "")
        + (row.confirming ? " confirming" : "");
      btn.textContent = row.btnText;
      btn.onclick = row.onClick;
      wrap.append(btn);
      return wrap;
    }

    return wrap;
  }

  function appendRow(parent, row) {
    const el = document.createElement("div");
    el.className = "row";
    const info = document.createElement("div");
    info.className = "row-info";
    const title = document.createElement("div");
    title.className = "row-label";
    title.textContent = row.label;
    info.append(title);
    if (row.desc) {
      const desc = document.createElement("div");
      desc.className = "row-desc";
      desc.textContent = row.desc;
      info.append(desc);
    }
    el.append(info, buildControl(row));
    parent.append(el);
  }

  function renderShortcuts(parent) {
    const tbl = document.createElement("table");
    tbl.className = "kbd-table";
    for (const [[zh, en], keys] of SHORTCUTS) {
      const tr = document.createElement("tr");
      const td1 = document.createElement("td");
      td1.textContent = isEn() ? en : zh;
      const td2 = document.createElement("td");
      const kbd = document.createElement("kbd");
      kbd.textContent = keys;
      td2.append(kbd);
      tr.append(td1, td2);
      tbl.append(tr);
    }
    parent.append(tbl);
  }

  let deployment="unknown",safeMode=false;
  function renderAbout(parent) {
    const card = document.createElement("div");
    card.className = "about-card";
    card.innerHTML = `<img src="app.png" alt="GravWeave"><div class="about-meta"><h2>GravWeave beta v0.2.8</h2><p>${t("Windows 10 / 11 x64 · .NET Framework 4.8 · WebView2", "Windows 10 / 11 x64 · .NET Framework 4.8 · WebView2")}</p></div>`;
    const mode=document.createElement("p");
    mode.textContent=(deployment==="install"?t("安装版","Installed"):deployment==="portable"?t("便携版","Portable"):t("未识别安装方式","Unknown installation type"))
      +(safeMode?t(" / 安全模式，外部插件已停用"," / Safe mode, external plugins disabled"):"");
    card.querySelector(".about-meta").append(mode);
    parent.append(card);

    const sec = document.createElement("div");
    sec.className = "sec-block";
    appendRow(sec, {
      type: "button",
      label: t("使用说明与第三方声明", "User guide & third-party notices"),
      desc: t("在主窗口中打开软件使用说明与开源组件许可", "Open the built-in guide and third-party license notices"),
      btnText: t("查看说明", "Open guide"),
      onClick: () => post({ type: "action", name: "openHelp" })
    });
    appendRow(sec, {
      type: "button",
      label: t("恢复全部默认设置", "Reset all settings"),
      desc: t("将主题、语言、字号、制图和求解默认值恢复至出厂状态", "Restore theme, language, font size, cartography, and solver defaults"),
      btnText: confirmReset ? t("再次点击确认重置", "Click again to reset") : t("恢复默认", "Reset defaults"),
      danger: true,
      confirming: confirmReset,
      onClick: () => {
        if (!confirmReset) {
          confirmReset = true;
          render();
          return;
        }
        confirmReset = false;
        commitPatch({ ...GW_DEFAULT_SETTINGS });
        showToast(t("已恢复全部默认设置", "All settings restored to defaults"));
      }
    });
    parent.append(sec);
  }

  function renderNav(groups) {
    const nav = $("navList");
    nav.replaceChildren();
    for (const grp of groups) {
      const lbl = document.createElement("div");
      lbl.className = "nav-group-label";
      lbl.textContent = grp.group;
      nav.append(lbl);
      for (const item of grp.items) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "nav-item" + (!searchText && item.id === activeCat ? " active" : "");
        b.innerHTML = svgIcon(item.icon) + `<span></span>`;
        b.lastElementChild.textContent = item.label;
        b.dataset.cat = item.id;
        if(b.classList.contains("active"))b.setAttribute("aria-current","page");
        b.onclick = () => {
          searchText = "";
          $("searchInput").value = "";
          activeCat = item.id;
          confirmReset = false;
          confirmClearRecent = false;
          render();
          $("detail").scrollTop = 0;
          nav.querySelector(".nav-item.active")?.focus({preventScroll:true});
        };
        nav.append(b);
      }
    }
  }

  function render() {
    const groups = getCategories();
    renderNav(groups);
    const content = $("content");
    content.replaceChildren();
    const q = searchText.trim().toLowerCase();

    if (q) {
      const head = document.createElement("div");
      head.className = "page-head";
      const h1 = document.createElement("h1");
      h1.textContent = t("搜索结果", "Search results");
      const sub = document.createElement("p");
      sub.textContent = t(`筛选关键词：“${searchText.trim()}”`, `Filtering by “${searchText.trim()}”`);
      head.append(h1, sub);
      content.append(head);

      let matches = 0;
      for (const grp of groups) {
        for (const item of grp.items) {
          const hitRows = [];
          for (const sec of item.sections || []) {
            for (const r of sec.rows) {
              const optText = (r.options || []).map(o => o[1]).join(" ");
              const hay = `${item.label} ${sec.title} ${r.label} ${r.desc || ""} ${r.keywords || ""} ${r.key || ""} ${optText}`.toLowerCase();
              if (hay.includes(q)) hitRows.push(r);
            }
          }
          if (hitRows.length) {
            const tag = document.createElement("div");
            tag.className = "search-group-tag";
            tag.textContent = item.label;
            content.append(tag);
            hitRows.forEach(r => { appendRow(content, r); matches++; });
          } else if (item.custom === "shortcuts") {
            const hits = SHORTCUTS.filter(([[zh, en], keys]) => `${zh} ${en} ${keys}`.toLowerCase().includes(q));
            if (hits.length) {
              const tag = document.createElement("div");
              tag.className = "search-group-tag";
              tag.textContent = item.label;
              content.append(tag);
              const tbl = document.createElement("table");
              tbl.className = "kbd-table";
              for (const [[zh, en], keys] of hits) {
                const tr = document.createElement("tr");
                const td1 = document.createElement("td");
                td1.textContent = isEn() ? en : zh;
                const td2 = document.createElement("td");
                const kbd = document.createElement("kbd");
                kbd.textContent = keys;
                td2.append(kbd);
                tr.append(td1, td2);
                tbl.append(tr);
                matches++;
              }
              content.append(tbl);
            }
          }
        }
      }
      if (!matches) {
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.textContent = t("未找到匹配的设置项，请换个关键词。", "No matching settings found.");
        content.append(empty);
      }
      return;
    }

    const flat = groups.flatMap(g => g.items);
    const cat = flat.find(i => i.id === activeCat) || flat[0];
    const head = document.createElement("div");
    head.className = "page-head";
    const h1 = document.createElement("h1");
    h1.textContent = cat.label;
    const sub = document.createElement("p");
    sub.textContent = cat.desc;
    head.append(h1, sub);
    content.append(head);

    if (cat.custom === "shortcuts") {
      renderShortcuts(content);
      return;
    }
    if (cat.custom === "about") {
      renderAbout(content);
      return;
    }

    for (const sec of cat.sections || []) {
      const block = document.createElement("div");
      block.className = "sec-block";
      const h2 = document.createElement("h2");
      h2.className = "sec-title";
      h2.textContent = sec.title;
      block.append(h2);
      for (const row of sec.rows) appendRow(block, row);
      content.append(block);
    }
  }

  $("backBtn").onclick = () => post({ type: "close" });
  $("searchInput").oninput = e => {
    searchText = e.target.value;
    $("detail").scrollTop = 0;
    render();
  };
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      if ($("searchInput").value) {
        $("searchInput").value = "";
        searchText = "";
        render();
      } else {
        post({ type: "close" });
      }
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
      e.preventDefault();
      $("searchInput").focus();
      $("searchInput").select();
    }
  });

  native?.addEventListener("message", ({ data }) => {
    if (!data) return;
    if (data.event === "settings" && data.settings) {
      deployment=data.mode||deployment;
      safeMode=data.safeMode??safeMode;
      state = gwSaveSettings(data.settings);
      applyThemeAndMeta();
      render();
    } else if (data.event === "toast") {
      const msg = data.text === "recentCleared"
        ? t("已清空最近工区列表", "Recent workspaces cleared")
        : data.text;
      showToast(msg, !!data.err);
    }
  });

  applyThemeAndMeta();
  render();
  post({ type: "ready" });
})();
