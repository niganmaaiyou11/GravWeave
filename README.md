# GravWeave

**beta v0.1**　|　Windows x64　|　重力与磁法勘探工作台

GravWeave 将测线处理、地质建模、重磁正反演和成果制图放在同一个本地工区。适用于教学、科研原型和勘探数据初步分析。

[下载 Windows 便携版](https://github.com/niganmaaiyou11/GravWeave/releases/tag/v0.1.0-beta.1)　[反馈问题](https://github.com/niganmaaiyou11/GravWeave/issues)

## 快速开始

1. 在 Windows 10 或 11 x64 上解压便携包，启动 GravWeave.exe。需 .NET Framework 4.8 和 Microsoft Edge WebView2 Runtime。
2. 在欢迎页选择「合成六体剖面」，软件会在本地生成模型，并用正演结果作为合成观测。也可以直接导入自己的剖面或平面测网。
3. 导入剖面时核对列顺序和单位。里程以米计，高程 z 向上为正，深度坐标 d 向下为正。重力异常以 mGal 计，磁异常以 nT 计。
4. 通过左侧阶段栏进入处理、建模、反演和成图。Ctrl+K 搜索命令，Ctrl+S 保存 GMPZ 工区，F1 打开说明。

## 主要功能

| 模块 | 可执行的工作 |
| --- | --- |
| 工区与数据 | 多测线管理、分片存储、SQLite 工区、通道计算、测网与地形导入 |
| 野外处理 | 基站插值、漂移与日变改正、地形影响计算、交点调平、质量检查 |
| 位场处理 | 网格化、频谱分析、正则化下延、上延、曲面归算、导数与化极 |
| 正演与解释 | 剖面多边形、有限走向体、三维多面体、重磁联合显示、重力梯度 |
| 反演 | 几何与物性反演、PCG、有界求解、磁化矢量、交叉梯度、GCV 与 DOI |
| 深度学习 | 可视化搭建网络、合成造样、物理约束训练、检查点、ONNX 推理及独立快照 |
| 交付与扩展 | DAT、CSV、网格与体元导出、图册 PDF、处理宏、Python SDK |

**延拓提示**　原始观测、上延和下延可通过「沿地形延拓对比图」同图检查。水平 FFT 适用于等高观测。起伏测线需明确目标是统一水平面还是相对各测点移动。地形质量改正和观测面归算各自独立。下延可能放大噪声，请核对阻尼、端部效应和场源深度。

**反演提示**　先检查物性界限、地磁参数、坐标系和数据质量。原生反演部分算子可使用 NVIDIA CUDA。深度学习训练后选择「推回主窗口」将新增独立测线。五轮试跑用于检查流程，合成验证误差无法衡量真实工区解释精度。

## 环境与构建

常规桌面功能可直接运行。使用深度学习工作台时，请安装当前用户版 Python 3.12 x64，默认路径为 %LOCALAPPDATA%\Programs\Python\Python312\python.exe。用此解释器安装 requirements.txt 中的依赖。工作台以隔离模式启动，普通用户 site 目录和其他虚拟环境中的包不会自动加载。

```powershell
py -3.12 -m pip install -r requirements.txt
```

源码构建需要 Windows x64、PowerShell 7、Node.js 22 或更新版本、npm、Rust 的 stable-x86_64-pc-windows-gnu 工具链及 .NET Framework 4.8 编译器。首次构建需联网获取前端依赖与 WebView2 SDK。

```powershell
npm ci
rustup toolchain install stable-x86_64-pc-windows-gnu
npm run build
```

构建输出在 dist/GravWeave.exe，配套 SDK 位于 sdk/。离线推理需准备可信来源的模型和匹配的工区参数。深度学习任务文件在 %LOCALAPPDATA%\GravWeave\Learning 下，包含观测快照，请按测区资料管理要求保管。

## 目录结构

| 路径 | 内容 |
| --- | --- |
| src/ | Windows 宿主、界面、Rust 与 CUDA 计算核、可选训练进程 |
| sdk/ | Python 接口，构建时生成原生库和工作流桥接程序 |
| scripts/ | 便携包构建脚本 |
| notices/ | 第三方许可和组件声明 |
| build.ps1 | Windows 构建入口 |
| requirements.txt | 可选的 Python 运行环境 |

测试、内部设计稿、观测数据和计算结果独立保存在开发环境。公开仓库和便携包不附带这些资料。

## 下一版本预览

beta v0.2 计划优先改进以下体验，具体范围以发布记录为准。

- **大测网处理**　扩展原生频域算子的覆盖范围，完善内存预算和任务进度提示。
- **反演质量控制**　增加异构测线批处理前的几何、单位及坐标检查，完善不确定性显示。
- **深度学习**　改进训练环境检测与显存预估，扩展 CUDA 训练验证。
- **界面与制图**　继续优化多屏缩放、长标签排版和批量图册图框。

## 数据资料引用声明

- 国际地磁参考场采用 IAGA 发布的第 14 代 IGRF 系数，来源可查阅 [NOAA NCEI 的 IGRF 资料页](https://www.ncei.noaa.gov/products/international-geomagnetic-reference-field)。该系数文件是地磁计算所需的模型参数。默认地磁参数仅供初始化，请根据测区、日期和高程重新计算。
- 二维多边形重力正演的理论参考包括 [Talwani、Worzel 与 Landisman（1959）](https://doi.org/10.1029/JZ064i001p00049)。DOI 分析借鉴 [Oldenburg 与 Li（1999）](https://doi.org/10.1190/1.1444545) 的双参考模型思路。
- 内置演示由程序生成，无实测测区含义。用户导入的观测、底图、钻孔及模型资料由各自权利人管理。公开报告请注明原始来源、授权范围、坐标基准、处理参数及软件版本。

## 产品声明

GravWeave beta v0.1 为测试版本，仍在持续验证。位场反演存在多解性，请结合地质资料、独立观测及专业人员复核后使用。请保留原始数据和可回溯的工区备份。

第三方组件依其各自许可使用，详见 notices/。本仓库供公开查阅，未另行授予本项目代码的商业分发许可。产品名称和版本不代表第三方机构对结果的认可或认证。
