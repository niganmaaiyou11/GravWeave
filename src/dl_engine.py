"""Isolated worker. Inputs are data and an allowlisted graph, never Python expressions."""
from contextlib import contextmanager
import ctypes as ct
import hashlib
import json
import math
import os
import shutil
import tempfile
from pathlib import Path
import subprocess
import sys
import time

from dl_fault import run_fault
from dl_extensions import trusted_class
from dl_training import check_training_options, make_optimizer, pointwise_loss

np = None


def system_ram_mib():
    if os.name != "nt":
        return None
    try:
        class MemoryStatus(ct.Structure):
            _fields_ = [
                ("dwLength", ct.c_uint32),
                ("dwMemoryLoad", ct.c_uint32),
                ("ullTotalPhys", ct.c_uint64),
                ("ullAvailPhys", ct.c_uint64),
                ("ullTotalPageFile", ct.c_uint64),
                ("ullAvailPageFile", ct.c_uint64),
                ("ullTotalVirtual", ct.c_uint64),
                ("ullAvailVirtual", ct.c_uint64),
                ("ullAvailExtendedVirtual", ct.c_uint64),
            ]
        status = MemoryStatus()
        status.dwLength = ct.sizeof(MemoryStatus)
        if not ct.windll.kernel32.GlobalMemoryStatusEx(ct.byref(status)):
            return None
        return dict(totalMiB=round(status.ullTotalPhys / 1048576, 1),
                    freeMiB=round(status.ullAvailPhys / 1048576, 1))
    except Exception:
        return None


def process_rss_mib():
    if os.name != "nt":
        return 0.0
    try:
        class Counters(ct.Structure):
            _fields_ = [
                ("cb", ct.c_uint32),
                ("PageFaultCount", ct.c_uint32),
                ("PeakWorkingSetSize", ct.c_size_t),
                ("WorkingSetSize", ct.c_size_t),
                ("QuotaPeakPagedPoolUsage", ct.c_size_t),
                ("QuotaPagedPoolUsage", ct.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ct.c_size_t),
                ("QuotaNonPagedPoolUsage", ct.c_size_t),
                ("PagefileUsage", ct.c_size_t),
                ("PeakPagefileUsage", ct.c_size_t),
            ]
        counters = Counters()
        counters.cb = ct.sizeof(Counters)
        k32 = ct.windll.kernel32
        k32.GetCurrentProcess.restype = ct.c_void_p
        proc = k32.GetCurrentProcess()
        fn = ct.windll.psapi.GetProcessMemoryInfo
        fn.argtypes = [ct.c_void_p, ct.POINTER(Counters), ct.c_uint32]
        if fn(proc, ct.byref(counters), counters.cb):
            return round(counters.WorkingSetSize / 1048576, 1)
    except Exception:
        pass
    return 0.0


def nvidia_gpu():
    try:
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        out = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=name,memory.total,memory.free,driver_version",
             "--format=csv,noheader,nounits"],
            stderr=subprocess.DEVNULL, timeout=3, creationflags=flags
        ).decode("utf-8", "replace").strip().splitlines()
        if not out:
            return dict(driverPresent=False)
        parts = [x.strip() for x in out[0].split(",")]
        if len(parts) < 4:
            return dict(driverPresent=False)
        return dict(driverPresent=True, name=parts[0],
                    totalMiB=float(parts[1]), freeMiB=float(parts[2]),
                    driverVersion=parts[3])
    except Exception:
        return dict(driverPresent=False)


def probe_env(packages_dir=""):
    def mod_info(name):
        try:
            mod = __import__(name)
            return dict(installed=True, version=str(getattr(mod, "__version__", "unknown")), error=None)
        except Exception as exc:
            return dict(installed=False, version=None, error=str(exc)[:160])

    packages = {k: mod_info(k) for k in ("numpy", "torch", "onnx", "onnxruntime", "onnxscript")}
    gpu = nvidia_gpu()
    torch_info = packages["torch"]
    torch_info.update(cudaBuilt=None, cudaAvailable=False, build=None)
    if torch_info["installed"]:
        try:
            import torch
            if not (hasattr(torch, "version") and hasattr(torch, "Tensor") and hasattr(torch, "nn")):
                raise ImportError("PyTorch 安装不完整（缺少 version/Tensor/nn）")
            cuda_ver = getattr(torch.version, "cuda", None)
            avail = bool(torch.cuda.is_available())
            torch_info.update(cudaBuilt=str(cuda_ver) if cuda_ver else None,
                              cudaAvailable=avail, build="cuda" if cuda_ver else "cpu")
            if avail:
                free_b, total_b = torch.cuda.mem_get_info()
                gpu.update(torchName=torch.cuda.get_device_name(0),
                           torchFreeMiB=round(free_b / 1048576, 1),
                           torchTotalMiB=round(total_b / 1048576, 1))
        except Exception as exc:
            torch_info.update(installed=False, version=None, error=str(exc)[:160])
    ort_info = packages["onnxruntime"]
    ort_info["providers"] = []
    if ort_info["installed"]:
        try:
            import onnxruntime as ort
            ort_info["providers"] = list(ort.get_available_providers())
        except Exception:
            pass
    can_train = packages["numpy"]["installed"] and torch_info["installed"]
    can_infer = packages["numpy"]["installed"] and ort_info["installed"]
    can_export = can_train and packages["onnx"]["installed"]
    missing = [k for k in ("numpy", "torch") if not packages[k]["installed"]]
    if not can_train:
        code, summary = "missing-train-deps", "缺少训练依赖：" + "、".join(missing)
    elif torch_info["cudaAvailable"]:
        code, summary = "ready-cuda", "GPU 可用（CUDA 加速 · " + str(gpu.get("torchName") or gpu.get("name") or "") + "）"
    elif gpu.get("driverPresent") and torch_info["build"] == "cpu":
        code, summary = "cpu-torch-with-gpu-driver", f"检测到显卡驱动 {gpu.get('name')}，但当前 PyTorch 为 CPU 版；如需 GPU 加速请为该解释器安装 CUDA 版 PyTorch"
    else:
        code, summary = "ready-cpu", "CPU 训练就绪（未检测到可用 NVIDIA CUDA 设备）"
    emit("env", ok=True,
         python=dict(path=sys.executable, version=".".join(map(str, sys.version_info[:3])),
                     isolated=bool(sys.flags.isolated),
                     packagesDir=bool(packages_dir and Path(packages_dir).is_dir())),
         packages=packages, gpu=gpu, ram=system_ram_mib(),
         capabilities=dict(train=can_train, onnxInfer=can_infer, onnxExport=can_export),
         diagnosis=code, summary=summary)


def estimate_params(plan, dims, in_ch, head_out):
    sizes = {plan["nodes"][0]["id"]: in_ch}
    total = 0
    for node in plan["nodes"][1:-2]:
        k = node["kind"]
        chans = [sizes[i] for i in node["inputs"]]
        c_in = chans[0] if k == "add" else sum(chans)
        if node.get("branch"):
            c_in -= 1 + int(bool(plan.get("prior")))
        w = int(node.get("width", 8))
        ks = int(node.get("kernel", 3))
        kern = ks ** dims
        one = 1
        def conv_p(a, b, kk=kern):
            return a * b * kk + b
        if k in ("residual", "unet", "aspp"):
            p = conv_p(c_in, w) + conv_p(w, w) + conv_p(w, w)
            if k == "unet":
                p += conv_p(w * 2, w, one)
            out = w
        elif k in ("cont", "deriv"):
            p, out = conv_p(c_in * 3, w, one), w
        elif k == "patch":
            p, out = conv_p(c_in, w, 2 ** dims), w
        elif k == "gate":
            p, out = conv_p(c_in, w) + conv_p(c_in, w, one), w
        elif k == "merge" and node.get("linear"):
            p, out = conv_p(c_in, w, one), w
        elif k in ("gru","lstm"):
            p, out = (3 if k=="gru" else 4)*w*(c_in+w+2), w
        elif k == "unet2":
            p, out = conv_p(c_in,w)+2*conv_p(w,w)+2*conv_p(2*w,w,one), w
        elif k in ("channelnorm","groupnorm"):
            p, out = 2 * c_in, c_in
        elif k in ("custom","silu") or (k == "add" and node.get("pure")):
            p, out = 0, c_in
        elif k == "attention":
            p, out = conv_p(c_in, c_in, one), c_in
        elif k == "transpose":
            p, out = conv_p(c_in, w, 2 ** dims), w
        elif k in ("dropout", "pool", "upsample", "maxpool", "relu", "gelu", "leakyrelu","elu","mish","tanh","sigmoid","softplus"):
            p, out = 0, c_in
        elif k == "head":
            p, out = conv_p(c_in, head_out, one), head_out
        elif k == "mlp":
            p, out = conv_p(c_in, w, one) + conv_p(w, w, one), w
        else:
            p, out = conv_p(c_in, w), w
        total += p
        sizes[node["id"]] = out
    return total


def memory_budget(plan, dims, m, n, c, samples, host_free_mib=None, device_free_mib=None, use_cuda=False, matrix_free=False):
    mode = plan.get("outputMode", "scalar")
    ftg_in = bool(plan.get("ftgInput"))
    hetero = bool(plan.get("heteroscedastic"))
    out_c = 3 if mode == "mvi" else 1 if mode == "interface" else c
    head_out = out_c * (2 if hetero else 1)
    in_ch = out_c * (2 if plan.get("prior") else 1) + (6 if ftg_in else 0) + (7 if dims == 3 else 5) + (4 if plan.get("seismicInput") else 0)
    params = estimate_params(plan, dims, in_ch, head_out)
    params_b = params * 4
    opt_b = params_b * 3  # grad + AdamW m,v
    batch = 1 if plan.get("lineSplit") else min(max(1, int(samples * 0.75)), 8)
    widths = sum(int(node.get("width", 8)) for node in plan["nodes"][1:-2])
    act_b = m * max(widths, in_ch) * batch * 4 * 2  # fwd + bwd retention
    mat_ch = 3 if mode == "mvi" else c
    mat_f64_b = 0 if matrix_free else (mat_ch * n * m * 8 + (6 * n * m * 8 if ftg_in else 0))
    mat_f32_b = 0 if matrix_free else (mat_ch * n * m * 4 + (6 * n * m * 4 if ftg_in else 0))
    samples_b = samples * (out_c * m * 4 + (c + (6 if ftg_in else 0)) * n * 8 + in_ch * m * 4)
    host_peak_b = mat_f64_b + mat_f32_b + samples_b + params_b + opt_b + act_b
    dev_peak_b = (mat_f32_b + params_b + opt_b + act_b + batch * in_ch * m * 4) if use_cuda else 0
    advice = []
    if not matrix_free and (mat_ch * n * m > 4_000_000 or n * m > 4_000_000):
        advice.append("测点 × 体元接近上限，请自动或手动切换无矩阵模式")
    if samples_b / 1048576 > 256:
        advice.append(f"样本缓存约 {samples_b/1048576:.0f} MiB，建议将样本数减半")
    if act_b / 1048576 > 256:
        advice.append(f"激活占用约 {act_b/1048576:.0f} MiB，建议降低通道宽度")
    over_host = bool(host_free_mib and host_peak_b / 1048576 > host_free_mib * 0.85)
    over_dev = bool(use_cuda and device_free_mib and dev_peak_b / 1048576 > device_free_mib * 0.85)
    if over_host:
        advice.append(f"主机内存紧张（预估峰值 {host_peak_b/1048576:.0f} MiB / 可用 {host_free_mib:.0f} MiB），请减少体元、样本数或通道")
    if over_dev:
        advice.append(f"显存紧张（预估峰值 {dev_peak_b/1048576:.0f} MiB / 可用 {device_free_mib:.0f} MiB），建议缩小网格/通道或改用 CPU")
    if not advice and (m * sum(node.get("width", 8) for node in plan["nodes"]) > 6_000_000):
        advice.append("网络激活量接近安全上限（800 万），新增层前建议先压通道")
    mib = lambda b: round(b / 1048576, 2)
    return dict(
        params=params, paramsMiB=mib(params_b), optimizerMiB=mib(opt_b),
        activationMiB=mib(act_b), matrixMiB=mib(mat_f64_b + mat_f32_b),
        matrixDeviceMiB=mib(mat_f32_b), samplesMiB=mib(samples_b),
        hostPeakMiB=mib(host_peak_b), devicePeakMiB=mib(dev_peak_b),
        hostFreeMiB=host_free_mib, deviceFreeMiB=device_free_mib,
        matrixFree=matrix_free, overBudget=(over_host or over_dev), advice=advice,
    )


def emit(event, **data):
    print(json.dumps(dict(event=event, **data), ensure_ascii=True, allow_nan=False), flush=True)


def flatten_plan(plan):
    nodes = plan.get("nodes", [])
    flat = []
    preview_map = {}
    counter = [0]

    def next_id():
        idx = counter[0]
        counter[0] += 1
        return f"n{idx}"

    def expand(node_list, ext_map, depth):
        if depth > 4:
            raise ValueError("子图嵌套层数超过 4 层")
        # Pass 1: allocate deterministic IDs for non-group nodes; keep group placeholders for Pass 2.
        local_map = {}
        entries = []
        for node in node_list:
            if not isinstance(node, dict) or "id" not in node or "kind" not in node:
                raise ValueError("积木格式无效")
            if node["kind"] != "group":
                fid = next_id()
                local_map[node["id"]] = fid
                entries.append(("leaf", node, fid))
            else:
                entries.append(("group", node, None))
        # Pass 2: expand groups recursively (topo-independent once groups only depend on siblings/external).
        pending_groups = [e for e in entries if e[0] == "group"]
        for _ in range(len(pending_groups) + 1):
            if not pending_groups:
                break
            next_pending = []
            progressed = False
            for _, node, _ in pending_groups:
                raw_ins = node.get("inputs", [])
                resolved = []
                ready = True
                for src_id in raw_ins:
                    if src_id in ext_map:
                        resolved.append(ext_map[src_id])
                    elif src_id in local_map:
                        resolved.append(local_map[src_id])
                    else:
                        ready = False
                        break
                if not ready:
                    next_pending.append(("group", node, None))
                    continue
                sub = node.get("sub") or {}
                sub_nodes = sub.get("nodes") or []
                if not sub_nodes:
                    raise ValueError("子图内部为空")
                sub_ext = {f"__in{i}": inp for i, inp in enumerate(resolved)}
                sub_out = expand(sub_nodes, sub_ext, depth + 1)
                exit_id = sub_out[sub.get("exit", sub_nodes[-1]["id"])]
                local_map[node["id"]] = exit_id
                if depth == 0:
                    preview_map[node["id"]] = exit_id
                progressed = True
            if next_pending and not progressed:
                raise ValueError("子图连线缺失或形成循环")
            pending_groups = next_pending
        for kind, node, fid in entries:
            if kind != "leaf":
                continue
            inputs = []
            for src_id in node.get("inputs", []):
                if src_id in ext_map:
                    inputs.append(ext_map[src_id])
                elif src_id in local_map:
                    inputs.append(local_map[src_id])
                else:
                    raise ValueError("子图连线引用缺失")
            copy = {k: v for k, v in node.items() if k not in ("sub", "inNames", "outName", "label")}
            copy["id"] = fid
            copy["inputs"] = inputs
            flat.append(copy)
            if depth == 0:
                preview_map[node["id"]] = fid
            if len(flat) > 64:
                raise ValueError("展开后积木超过 64 个")
        return local_map

    expand(nodes, {}, 0)
    by_id = {n["id"]: n for n in flat}
    ordered, visiting, visited = [], set(), set()
    def topo(nid):
        if nid in visited:
            return
        if nid in visiting:
            raise ValueError("存在循环连线")
        visiting.add(nid)
        for inp in by_id[nid]["inputs"]:
            topo(inp)
        visiting.remove(nid)
        visited.add(nid)
        ordered.append(by_id[nid])
    trains = [n["id"] for n in flat if n["kind"] == "train"]
    if len(trains) != 1:
        raise ValueError("需要唯一的训练器")
    topo(trains[0])
    if len(ordered) != len(flat):
        raise ValueError("有未接入输出的积木")
    out = dict(plan)
    out["nodes"] = ordered
    return out, preview_map


def validate(plan):
    allowed = {"gru","lstm","unet2","elu","mish","tanh","sigmoid","channelnorm","softplus","relu","gelu","leakyrelu","maxpool","transpose","custom", "linearconv", "silu", "groupnorm", "input", "features", "conv", "residual", "unet", "attention", "aspp",
               "cont", "deriv", "patch", "gate",
               "dropout", "mlp", "merge", "add", "pool", "upsample", "head", "loss", "train"}
    nodes = plan["nodes"]
    if plan.get("norm") not in ("zscore","minmax","symlog"):
        raise ValueError("请选择归一化方式")
    output_mode = plan.get("outputMode", "scalar")
    if output_mode not in ("scalar", "mvi", "interface"):
        raise ValueError("不支持的输出模式：" + str(output_mode))
    ftg_in = bool(plan.get("ftgInput"))
    if output_mode == "mvi":
        if not plan.get("volume"):
            raise ValueError("三分量磁化矢量 (MVI) 仅支持三维体元模式")
        if plan.get("target") != "mag":
            raise ValueError("三分量磁化矢量 (MVI) 仅支持纯磁力通道")
        if plan.get("prior"):
            raise ValueError("三分量磁化矢量 (MVI) 暂不支持标量先验")
    if output_mode == "interface":
        if plan.get("target") not in ("grav", "mag"):
            raise ValueError("界面深度模式仅支持单一重力或磁力通道")
        raw_contrast = plan.get("contrast", 400.0)
        if isinstance(raw_contrast, bool) or not isinstance(raw_contrast, (int, float)):
            raise ValueError("界面深度模式需要有限且非零的数值物性差 contrast")
        contrast = float(raw_contrast)
        if not math.isfinite(contrast) or contrast == 0.0:
            raise ValueError("界面深度模式需要有限且非零的物性差 contrast")
    if ftg_in:
        if not plan.get("volume"):
            raise ValueError("FTG 六分量输入仅支持三维体元模式")
        if plan.get("target") not in ("grav", "both"):
            raise ValueError("FTG 六分量输入需要启用重力通道")
        ftg_sigma = plan.get("ftgSigma")
        if ftg_sigma is not None and (not isinstance(ftg_sigma, list) or len(ftg_sigma) != 6 or any(not isinstance(s, (int, float)) or isinstance(s, bool) or not math.isfinite(s) or s <= 0 for s in ftg_sigma)):
            raise ValueError("FTG 六分量标准差需为 6 个正数 (E)")
    if plan.get("heteroscedastic") is not None and not isinstance(plan.get("heteroscedastic"), bool):
        raise ValueError("heteroscedastic 应为布尔值")
    if not isinstance(plan.get("amp", False), bool):
        raise ValueError("amp 应为布尔值")
    check_training_options(plan)
    if plan.get("scheduler", "none") not in ("none", "cosine", "plateau", "step", "exponential", "warmup", "restart"):
        raise ValueError("不支持的学习率调度")
    seed = plan.get("seed", 2718)
    if type(seed) is not int or not 0 <= seed <= 2147483647:
        raise ValueError("训练随机种子须为 0 至 2147483647 的整数")
    patience = plan.get("patience", 0)
    if type(patience) is not int or not 0 <= patience <= 500:
        raise ValueError("早停容忍轮数应为 0–500 的整数")
    if not 4 <= len(nodes) <= 64:
        raise ValueError("需要 4–64 个积木（含展开子图）")
    seen = {}
    for node in nodes:
        name, kind = node["id"], node["kind"]
        if not isinstance(name, str) or not name.isalnum() or name in seen or kind not in allowed:
            raise ValueError("未知或重复的积木")
        inputs = node.get("inputs", [])
        if any(seen.get(k,{}).get("kind") in ("head","loss","train") for k in inputs) and kind not in ("loss","train"):
            raise ValueError("输出端仅允许连接约束和训练器")
        if len(inputs) > 4 or any(k not in seen for k in inputs) or bool(inputs) == (kind == "input"):
            raise ValueError("连线缺失或形成循环")
        if len(inputs) != len(set(inputs)) or (kind not in ("merge","add") and len(inputs)>1):
            raise ValueError("请用融合块连接分支")
        if kind in ("merge","add") and len(inputs)<2:
            raise ValueError("融合块需要至少两条输入")
        if kind in ("loss","train") and seen[inputs[0]]["kind"] != ("head" if kind=="loss" else "loss"):
            raise ValueError("请连接输出、物理约束和训练器")
        if node.get("branch") and (kind!="features" or plan["target"]!="both" or node["branch"] not in ("grav","mag") or seen[inputs[0]]["kind"]!="input"):
            raise ValueError("分场特征必须直接连接重磁联合输入")
        if not 1 <= node.get("width",8) <= 64 or node.get("kernel",3) not in (1,3,5):
            raise ValueError("通道应为 1–64，卷积核为 1、3 或 5")
        if not 0 <= node.get("drop",.1) <= .8:
            raise ValueError("失活概率应在 0–0.8")
        seen[name]=node
    if nodes[-1]["kind"]!="train" or any(sum(n["kind"]==k for n in nodes)!=1 for k in ("input","head","loss","train")):
        raise ValueError("需要唯一的数据源、输出、约束和训练器")
    live={nodes[-1]["id"]}
    for node in reversed(nodes):
        if node["id"] not in live:
            raise ValueError("有未接入输出的积木")
        live.update(node["inputs"])
    for key,a,b in (("epochs",1,5000),("samples",8,512),("lr",1e-6,.1),("noise",0,.5),
                    ("physics",0,100),("smooth",0,50),("cross",0,50),("mc",1,50)):
        if key in ("samples","epochs","mc") and type(plan[key]) is not int:
            raise ValueError("轮数和样本数必须是整数")
        if not a<=plan[key]<=b:
            raise ValueError("训练参数越界 "+key)


def sensitivity(path, a, n, m):
    global np
    if np is None:
        import numpy as _np
        np = _np
    if n*m>4000000 or len(a)!=52+3*n or not np.isfinite(a).all():
        raise ValueError("本地稠密灵敏度限制为 400 万个系数")
    data=np.ascontiguousarray(a,dtype=np.float64)
    response=np.empty((2,n,m),np.float64)
    fn=ct.CDLL(str(path)).sensitivity
    fn.argtypes=[ct.c_void_p,ct.c_size_t,ct.c_void_p,ct.c_size_t,ct.c_void_p]
    status=fn(data.ctypes.data,len(data),response.ctypes.data,m*n,ct.byref(ct.c_int()))
    if status or not np.isfinite(response).all():
        raise ValueError("几何或灵敏度计算失败")
    return response


def matrix_free_op(path, grid, mode, channel, vec, n, m, cancel=None):
    global np
    if np is None:
        import numpy as _np
        np = _np
    if len(grid) != 52 + 3 * n or not np.isfinite(grid).all():
        raise ValueError("无矩阵网格描述无效")
    g = np.ascontiguousarray(grid, dtype=np.float64)
    n_ch = 2 if channel == 2 else 1
    if mode == 2:
        batch = 1
        inp = np.empty(0, dtype=np.float64)
        inp_ptr = None
        out = np.empty((n_ch, m), dtype=np.float64)
    else:
        arr = np.ascontiguousarray(vec, dtype=np.float64)
        expect_in = m if mode == 0 else n
        if arr.ndim == 2:
            arr = arr[None]
        if arr.ndim != 3 or arr.shape[1] != n_ch or arr.shape[2] != expect_in or not np.isfinite(arr).all():
            raise ValueError(f"无矩阵输入维度不匹配: {arr.shape}")
        batch = arr.shape[0]
        inp = arr
        inp_ptr = arr.ctypes.data
        out_len = n if mode == 0 else m
        out = np.empty((batch, n_ch, out_len), dtype=np.float64)
    tok = ct.c_int(0) if cancel is None else cancel
    fn = ct.CDLL(str(path)).matrix_free
    fn.argtypes = [ct.c_void_p, ct.c_size_t, ct.c_int, ct.c_int, ct.c_size_t, ct.c_void_p, ct.c_void_p, ct.c_void_p]
    fn.restype = ct.c_int
    status = fn(g.ctypes.data, len(g), int(mode), int(channel), int(batch), inp_ptr, out.ctypes.data, ct.byref(tok))
    if status != 0 or not np.isfinite(out).all():
        raise ValueError("无矩阵正演/伴随计算失败（status=" + str(status) + "）")
    return out


FTG_COMPONENTS = ("GNN", "GNE", "GND", "GEE", "GED", "GDD")
CAL_LEVELS = (0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95)
CAL_Z = (0.1256613468550741, 0.2533471031357997, 0.3853204664075677, 0.5244005127080407,
         0.6744897501960817, 0.8416212335729143, 1.0364333894937898, 1.2815515655446004,
         1.6448536269514722, 1.959963984540054)


def unit_edges_ned(field, dx, dz):
    """Exact port of GravWeave solver.js edgesFor() for unit MVI Cartesian bases (N, E, Down)."""
    if len(field) != 4 or not all(math.isfinite(float(x)) for x in field):
        raise ValueError("地磁场参数无效，需提供倾角、偏角、总场、方位角 4 个有限数")
    inc, dec, _, _ = [float(x) for x in field]
    rad = math.pi / 180.0
    u = math.cos(inc * rad) * math.cos(dec * rad)
    v = -math.sin(inc * rad)
    w = math.cos(inc * rad) * math.sin(dec * rad)
    mr = 400.0 * math.pi
    pts = ((0.0, -dz), (dx, -dz), (dx, 0.0), (0.0, 0.0))
    bases = []
    for ir_deg, dr_deg in ((0.0, 0.0), (0.0, 90.0), (90.0, 0.0)):
        ir, dr = ir_deg * rad, dr_deg * rad
        mx = mr * math.cos(ir) * math.cos(dr)
        my = mr * math.cos(ir) * math.sin(dr)
        mz = -mr * math.sin(ir)
        magnet = u * mx + w * my + v * mz
        edges = []
        for i in range(4):
            x1, z1 = pts[i]
            x2, z2 = pts[(i + 1) % 4]
            length = math.hypot(x2 - x1, z2 - z1)
            tx, tz = (x2 - x1) / length, (z2 - z1) / length
            normal = u * tz - v * tx
            tangent = u * tx + v * tz
            mn = mx * tz - mz * tx
            edges.extend((
                x1, z1, length, tx, tz,
                2.0 * 6.67430e-6 * tx,
                mn * tangent / (2.0 * math.pi),
                mn * normal / (2.0 * math.pi),
                (mn * w + my * normal) / (2.0 * math.pi),
                my * w / (2.0 * math.pi),
            ))
        bases.append((magnet, edges))
    return bases


def validate_constraints(fixed_cells, active_channels, mask, limits):
    global np
    if np is None:
        import numpy as _np
        np = _np
    out_ch = len(active_channels)
    m = len(mask)
    fix_mask = np.zeros((out_ch, m), dtype=np.float64)
    fix_vals = np.zeros((out_ch, m), dtype=np.float64)
    if fixed_cells is None or (isinstance(fixed_cells,list) and len(fixed_cells)==0):
        return fix_mask, fix_vals, 0, None
    if not isinstance(fixed_cells, list):
        raise ValueError("钻孔约束 fixedCells 必须为数组")
    if len(fixed_cells) > 20000:
        raise ValueError("钻孔约束最多 20000 条")
    seen = {}
    dedup = 0
    for row_i, item in enumerate(fixed_cells):
        if not isinstance(item, dict) or not {"channel", "index", "value"} <= set(item.keys()):
            raise ValueError(f"钻孔约束第 {row_i + 1} 条格式无效，需包含 channel/index/value")
        ch = item["channel"]
        idx = item["index"]
        val = item["value"]
        if ch not in active_channels:
            raise ValueError(f"钻孔约束第 {row_i + 1} 条通道 {ch} 未启用")
        if type(idx) is not int or not (0 <= idx < m):
            raise ValueError(f"钻孔约束第 {row_i + 1} 条体元索引越界：{idx}")
        if not isinstance(val, (int, float)) or isinstance(val, bool) or not math.isfinite(float(val)):
            raise ValueError(f"钻孔约束第 {row_i + 1} 条物性值无效：{val}")
        val_f = float(val)
        if mask[idx] <= 0:
            raise ValueError(f"钻孔约束第 {row_i + 1} 条命中空气单元（体元 {idx}）")
        ci = active_channels.index(ch)
        lo, hi = float(limits[ci, 0]), float(limits[ci, 1])
        if val_f < lo or val_f > hi:
            raise ValueError(f"钻孔约束第 {row_i + 1} 条物性值 {val_f} 超出界限 [{lo}, {hi}]")
        key = (ci, idx)
        if key in seen:
            if abs(seen[key] - val_f) <= 1e-9:
                dedup += 1
                continue
            raise ValueError(f"钻孔约束冲突：通道 {ch} 体元 {idx} 存在不同数值 {seen[key]} 与 {val_f}")
        seen[key] = val_f
        fix_mask[ci, idx] = 1.0
        fix_vals[ci, idx] = val_f
    digest = hashlib.sha256(fix_mask.tobytes() + fix_vals.tobytes()).hexdigest()
    return fix_mask, fix_vals, dedup, digest


def compute_calibration(y_true, mu, std, valid_mask=None):
    global np
    if np is None:
        import numpy as _np
        np = _np
    err = np.abs(y_true - mu)
    sd = np.maximum(std, 1e-12)
    if valid_mask is not None:
        sel = np.broadcast_to(valid_mask > 0, err.shape)
        err = err[sel]
        sd = sd[sel]
    else:
        err = err.ravel()
        sd = sd.ravel()
    if err.size == 0:
        return None
    curve = []
    ece_sum = 0.0
    for nom, z in zip(CAL_LEVELS, CAL_Z):
        emp = float(np.mean(err <= z * sd))
        ece_sum += abs(emp - nom)
        curve.append(dict(nominal=nom, empirical=round(emp, 6), z=round(z, 6)))
    nll = float(np.mean(0.5 * ((err / sd) ** 2 + 2.0 * np.log(sd))))
    return dict(
        curve=curve,
        picp90=curve[8]["empirical"],
        picp95=curve[9]["empirical"],
        ece=round(ece_sum / len(CAL_LEVELS), 6),
        meanStd=round(float(np.mean(sd)), 6),
        meanAbsErr=round(float(np.mean(err)), 6),
        nll=round(nll, 6),
        count=int(err.size),
        split="holdout-right-third",
    )


def make_native_forward_fn(torch_mod):
    global np
    if np is None:
        import numpy as _np
        np = _np
    class NativeForward(torch_mod.autograd.Function):
        @staticmethod
        def forward(ctx, model, grid_np, mask_np, dll_path, channel_mode, n_obs, m_cells):
            ctx.grid_np = grid_np
            ctx.mask_np = mask_np
            ctx.dll_path = dll_path
            ctx.channel_mode = channel_mode
            ctx.n_obs = n_obs
            ctx.m_cells = m_cells
            ctx.orig_dtype = model.dtype
            ctx.orig_device = model.device
            single = model.ndim == 2
            x = model.detach().to(device="cpu", dtype=torch_mod.float64).numpy()
            if single:
                x = x[None]
            xm = np.ascontiguousarray(x * mask_np, dtype=np.float64)
            y = matrix_free_op(dll_path, grid_np, 0, channel_mode, xm, n_obs, m_cells)
            if single:
                y = y[0]
            out_dtype = torch_mod.float64 if ctx.orig_dtype == torch_mod.float64 else torch_mod.float32
            return torch_mod.from_numpy(y).to(device=ctx.orig_device, dtype=out_dtype)

        @staticmethod
        def backward(ctx, grad_out):
            single = grad_out.ndim == 2
            g = grad_out.detach().to(device="cpu", dtype=torch_mod.float64).numpy()
            if single:
                g = g[None]
            adj = matrix_free_op(ctx.dll_path, ctx.grid_np, 1, ctx.channel_mode, g, ctx.n_obs, ctx.m_cells)
            adj = adj * ctx.mask_np
            if single:
                adj = adj[0]
            return torch_mod.from_numpy(adj).to(device=ctx.orig_device, dtype=ctx.orig_dtype), None, None, None, None, None, None
    return NativeForward


def make_native_mvi_forward_fn(torch_mod):
    global np
    if np is None:
        import numpy as _np
        np = _np
    class NativeMviForward(torch_mod.autograd.Function):
        @staticmethod
        def forward(ctx, model, kernels_np, mask_np, dll_path, n_obs, m_cells):
            ctx.kernels_np = kernels_np
            ctx.mask_np = mask_np
            ctx.dll_path = dll_path
            ctx.n_obs = n_obs
            ctx.m_cells = m_cells
            ctx.orig_dtype = model.dtype
            ctx.orig_device = model.device
            single = model.ndim == 2
            x = model.detach().to(device="cpu", dtype=torch_mod.float64).numpy()
            if single:
                x = x[None]
            xm = np.ascontiguousarray(x * mask_np, dtype=np.float64)
            y = np.zeros((xm.shape[0], 1, n_obs), dtype=np.float64)
            for k, hk in enumerate(kernels_np):
                y += matrix_free_op(dll_path, hk, 0, 1, xm[:, k:k + 1], n_obs, m_cells)
            if single:
                y = y[0]
            out_dtype = torch_mod.float64 if ctx.orig_dtype == torch_mod.float64 else torch_mod.float32
            return torch_mod.from_numpy(y).to(device=ctx.orig_device, dtype=out_dtype)

        @staticmethod
        def backward(ctx, grad_out):
            single = grad_out.ndim == 2
            g = grad_out.detach().to(device="cpu", dtype=torch_mod.float64).numpy()
            if single:
                g = g[None]
            parts = []
            for hk in ctx.kernels_np:
                parts.append(matrix_free_op(ctx.dll_path, hk, 1, 1, g, ctx.n_obs, ctx.m_cells) * ctx.mask_np)
            adj = np.concatenate(parts, axis=1)
            if single:
                adj = adj[0]
            return torch_mod.from_numpy(adj).to(device=ctx.orig_device, dtype=ctx.orig_dtype), None, None, None, None, None
    return NativeMviForward


@contextmanager
def prediction_precision(torch, device):
    """Keep reported FP32 predictions comparable with CPU ONNX without changing training."""
    if device.type != "cuda":
        yield
        return
    conv, mat = torch.backends.cudnn, torch.backends.cuda.matmul
    previous = conv.allow_tf32, mat.allow_tf32
    try:
        conv.allow_tf32 = mat.allow_tf32 = False
        yield
    finally:
        conv.allow_tf32, mat.allow_tf32 = previous


def network(plan, dims, inputs, outputs, raw_head=False):
    import torch
    from torch import nn
    import torch.nn.functional as F
    conv=nn.Conv3d if dims==3 else nn.Conv2d
    pool=nn.AvgPool3d if dims==3 else nn.AvgPool2d
    class Block(nn.Module):
        def __init__(self, node, channels):
            super().__init__()
            k=node["kind"]
            self.kind=k
            width=int(node.get("width",8))
            size=int(node.get("kernel",3))
            def layer(a,b,d=1):
                return nn.Sequential(conv(a,b,size,padding=d*(size//2),dilation=d),nn.SiLU())
            self.width=width
            if k in ("residual","unet","aspp"):
                self.base=layer(channels,width)
                self.deep=nn.Sequential(layer(width,width,2 if k=="aspp" else 1),layer(width,width,3 if k=="aspp" else 1))
                self.pool=pool(2)
                if k=="unet":
                    self.join=conv(width*2,width,1)
            elif k == "cont":
                self.conv_op = F.conv3d if dims == 3 else F.conv2d
                self.in_ch = channels
                r = 2
                def make_poisson(h):
                    axes = [torch.arange(-r, r + 1, dtype=torch.float32) for _ in range(dims)]
                    grid = torch.meshgrid(*axes, indexing="ij")
                    rr = sum(g * g for g in grid)
                    ker = h / (rr + h * h).pow(1.5 if dims == 3 else 1.0)
                    return ker / ker.sum()
                self.register_buffer("k1", make_poisson(1.0).view(1, 1, *([2 * r + 1] * dims)).repeat(channels, 1, *([1] * dims)))
                self.register_buffer("k2", make_poisson(2.5).view(1, 1, *([2 * r + 1] * dims)).repeat(channels, 1, *([1] * dims)))
                self.op = nn.Sequential(conv(channels * 3, width, 1), nn.SiLU())
            elif k == "deriv":
                self.conv_op = F.conv3d if dims == 3 else F.conv2d
                self.in_ch = channels
                def axis_ker(axis):
                    full = torch.zeros([3] * dims, dtype=torch.float32)
                    sl = tuple(slice(None) if d == axis else 1 for d in range(dims))
                    full[sl] = torch.tensor([-0.5, 0.0, 0.5], dtype=torch.float32)
                    return full.view(1, 1, *([3] * dims)).repeat(channels, 1, *([1] * dims))
                self.register_buffer("kz", axis_ker(0))
                self.register_buffer("kx", axis_ker(dims - 1))
                if dims == 3:
                    self.register_buffer("ky", axis_ker(1))
                self.op = nn.Sequential(conv(channels * 3, width, 1), nn.SiLU())
            elif k == "patch":
                self.op = nn.Sequential(conv(channels, width, 2, stride=2), nn.SiLU())
            elif k == "gate":
                self.val = conv(channels, width, size, padding=size // 2)
                self.gate = conv(channels, width, 1)
            elif k in ("gru","lstm"):
                self.op=(nn.GRU if k=="gru" else nn.LSTM)(channels,width,batch_first=True)
            elif k=="channelnorm":
                self.width=channels
                self.op=nn.LayerNorm(channels)
            elif k=="unet2":
                self.pool=pool(2)
                self.enc=layer(channels,width)
                self.mid=layer(width,width)
                self.bottom=layer(width,width)
                self.join1=conv(2*width,width,1)
                self.join2=conv(2*width,width,1)
            elif k=="custom":
                self.width=channels
                self.op=trusted_class(node.get("plugin"), "layer")(channels, dims)
            elif k=="linearconv":
                self.op=conv(channels,width,size,padding=size//2)
            elif k=="silu" or (k=="add" and node.get("pure")):
                self.width=channels
                self.op=nn.SiLU() if k=="silu" else nn.Identity()
            elif k=="groupnorm":
                groups=node.get("groups")
                if type(groups) is not int or groups<=0 or channels%groups:
                    raise ValueError("分组数必须整除通道数")
                self.width=channels
                self.op=nn.GroupNorm(groups,channels)
            elif k=="merge" and node.get("linear"):
                self.op=conv(channels,width,1)
            elif k=="attention":
                self.width=channels
                self.fc=conv(channels,channels,1)
            elif k=="dropout":
                self.width=channels
                self.op=nn.Dropout(node.get("drop",.1))
            elif k=="head":
                self.width=outputs
                self.op=conv(channels,outputs,1) if raw_head else nn.Sequential(conv(channels,outputs,1),nn.Tanh())
            elif k in ("relu","gelu","leakyrelu","elu","mish","tanh","sigmoid","softplus"):
                self.width=channels
                self.op={"relu":nn.ReLU,"gelu":nn.GELU,"leakyrelu":nn.LeakyReLU,"elu":nn.ELU,"mish":nn.Mish,"tanh":nn.Tanh,"sigmoid":nn.Sigmoid,"softplus":nn.Softplus}[k]()
            elif k=="maxpool":
                self.width=channels
                self.op=(nn.MaxPool3d if dims==3 else nn.MaxPool2d)(2)
            elif k=="transpose":
                self.op=(nn.ConvTranspose3d if dims==3 else nn.ConvTranspose2d)(channels,width,2,stride=2)
            elif k in ("pool","upsample"):
                self.width=channels
                self.op=pool(2) if k=="pool" else nn.Upsample(scale_factor=2)
            elif k=="mlp":
                self.op=nn.Sequential(conv(channels,width,1),nn.Tanh(),conv(width,width,1),nn.Tanh())
            else:
                self.op=layer(channels,width)
        def forward(self,x):
            if self.kind in ("residual","unet","aspp"):
                y=self.base(x)
                if self.kind=="unet":
                    deep=F.interpolate(self.deep(self.pool(y)),size=y.shape[2:],mode="nearest")
                    return self.join(torch.cat([y,deep],1))
                return y+self.deep(y)
            if self.kind in ("gru","lstm"):
                # Every row is an independent sequence along the last spatial axis.
                a=x.movedim(1,-1)
                y,_=self.op(a.reshape(-1,a.shape[-2],a.shape[-1]))
                return y.reshape(*a.shape[:-1],self.width).movedim(-1,1)
            if self.kind=="channelnorm":
                return self.op(x.movedim(1,-1)).movedim(-1,1)
            if self.kind=="unet2":
                if min(x.shape[2:])<4:raise ValueError("双层 U-Net 每轴至少四格")
                a=self.enc(x)
                b=self.mid(self.pool(a))
                c=self.bottom(self.pool(b))
                y=self.join1(torch.cat([b,F.interpolate(c,size=b.shape[2:],mode="nearest")],1))
                return self.join2(torch.cat([a,F.interpolate(y,size=a.shape[2:],mode="nearest")],1))
            if self.kind=="attention":
                return x*torch.sigmoid(self.fc(x.mean(tuple(range(2,x.ndim)),keepdim=True)))
            if self.kind=="cont":
                c1=self.conv_op(x,self.k1,padding=2,groups=self.in_ch)
                c2=self.conv_op(x,self.k2,padding=2,groups=self.in_ch)
                return self.op(torch.cat([x,c1,c2],1))
            if self.kind=="deriv":
                dz=self.conv_op(x,self.kz,padding=1,groups=self.in_ch)
                dx=self.conv_op(x,self.kx,padding=1,groups=self.in_ch).float()
                if dims==3:
                    dy=self.conv_op(x,self.ky,padding=1,groups=self.in_ch).float()
                    thdr=torch.sqrt(dx*dx+dy*dy+1e-12)
                else:
                    thdr=torch.sqrt(dx*dx+1e-12)
                return self.op(torch.cat([x,thdr,dz],1))
            if self.kind=="patch":
                if min(x.shape[2:])<2:
                    return F.silu(x)
                return F.interpolate(self.op(x),size=x.shape[2:],mode="nearest")
            if self.kind=="gate":
                return F.silu(self.val(x))*torch.sigmoid(self.gate(x))
            out = self.op(x)
            if self.kind=="custom" and out.shape!=x.shape:
                raise ValueError("自定义层改变了张量尺寸")
            return out
    class Graph(nn.Module):
        def __init__(self):
            super().__init__()
            self.capture=None
            self.layers=nn.ModuleList()
            self.nodes=plan["nodes"][1:-2]
            sizes={plan["nodes"][0]["id"]:inputs}
            for node in self.nodes:
                channels=[sizes[i] for i in node["inputs"]]
                if node["kind"]=="add" and len(set(channels))!=1:
                    raise ValueError("相加前通道数不相同，请按自动对齐")
                count=channels[0] if node["kind"]=="add" else sum(channels)
                if node.get("branch"):count-=1+int(plan.get("prior",False))
                b=Block(node,count)
                if node.get("freeze"):b.requires_grad_(False)
                self.layers.append(b)
                sizes[node["id"]]=b.width
        def forward(self,x):
            features={plan["nodes"][0]["id"]:x}
            for node,block in zip(self.nodes,self.layers):
                a=[features[i] for i in node["inputs"]]
                if node.get("branch"):
                    i=int(node["branch"]=="mag")
                    a=[x[:,i:i+1],x[:,2:]]
                    if plan.get("prior"):a=[a[0],x[:,2:-2],x[:,-2:-1] if i==0 else x[:,-1:]]
                elif len(a)>1:
                    a=[a[0]]+[F.interpolate(t,size=a[0].shape[2:],mode="nearest") for t in a[1:]]
                if node["kind"] in ("upsample","transpose") and any(s*2>t for s,t in zip(a[0].shape[2:],x.shape[2:])):
                    raise ValueError("上采样超过网格大小，请先下采样")
                y=block(sum(a) if node["kind"]=="add" else torch.cat(a,1))
                features[node["id"]]=y
            if self.capture is not None:
                for key,value in features.items():
                    image=value[0,0]
                    if image.ndim==3:image=image[image.shape[0]//2]
                    self.capture[key]=image.cpu().numpy()
            return F.interpolate(y,size=x.shape[2:],mode="nearest")
    return Graph()


def file_sha256(path):
    p = Path(path)
    if not p.is_file():
        return None
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def training_start(root, action, recovering, replay):
    """Pin the exact input before save_progress replaces either working checkpoint."""
    cache = Path(os.environ.get("GW_TRAINING_STARTS") or root / "Starts")
    if replay is not None:
        digest = replay.get("sha256")
        kind = replay.get("kind")
        if (not isinstance(digest, str) or len(digest) != 64 or
                any(c not in "0123456789abcdef" for c in digest) or
                kind not in ("interrupted", "weights") or (kind == "interrupted" and action != "resume")):
            raise ValueError("起始检查点记录无效")
        archived = cache / (digest + ".pt")
        if not archived.is_file():
            raise ValueError("本机缺少原始起始检查点，请恢复 Learning/Starts 中对应的文件")
    else:
        kind = "interrupted" if recovering else "weights"
        source = root / (kind + ".pt")
        digest = file_sha256(source)
        if not digest:
            raise ValueError("没有可用的起始检查点，请先训练")
        cache.mkdir(parents=True, exist_ok=True)
        archived = cache / (digest + ".pt")
        if not archived.exists():
            with tempfile.TemporaryDirectory(dir=cache) as staging:
                temp = Path(staging) / "start.pt"
                shutil.copyfile(source, temp)
                if file_sha256(temp) != digest:
                    raise ValueError("起始检查点在复制时发生变化，请重试")
                temp.replace(archived)
    if file_sha256(archived) != digest:
        raise ValueError("起始检查点摘要不符，已停止加载")
    return archived, dict(kind=kind, sha256=digest)


def survey_bbox(cfg, datum_shift=(0.0, 0.0, 0.0)):
    dn, de, dz_s = [float(x) for x in datum_shift]
    nx, ny, nz = int(cfg["nx"]), int(cfg.get("ny", 1)), int(cfg["nz"])
    dx, dy, dz = float(cfg["dx"]), float(cfg.get("dy", 0.0)), float(cfg["dz"])
    x0 = float(cfg.get("x0", 0.0)) + dn
    y0 = float(cfg.get("y0", 0.0)) + de
    top = float(cfg.get("top", 0.0)) + dz_s
    return (x0, x0 + nx * dx, y0, y0 + (ny * dy if ny > 1 else 0.0), top - nz * dz, top)


def bboxes_overlap(a, b, is_2d=False, tol=1.0):
    if a[1] <= b[0] or b[1] <= a[0]:
        return False
    if is_2d:
        return abs(a[2] - b[2]) <= tol
    return not (a[3] <= b[2] or b[3] <= a[2])


def field_angle_deg(f1, f2):
    def vec(f):
        inc, dec = math.radians(float(f[0])), math.radians(float(f[1]))
        return (math.cos(inc) * math.cos(dec), math.cos(inc) * math.sin(dec), math.sin(inc))
    v1, v2 = vec(f1), vec(f2)
    dot = max(-1.0, min(1.0, sum(a * b for a, b in zip(v1, v2))))
    return math.degrees(math.acos(dot))


def check_split_leakage(entries):
    # Holdout groups stay together, even when their crops have disjoint extents.
    roles = {"train": "train", "val": "val", "eval": "test", "test": "test"}
    labeled = [e for e in entries if e["split"] in roles]
    for index, left in enumerate(labeled):
        for right in labeled[index + 1:]:
            if roles[left["split"]] == roles[right["split"]]:
                continue
            pair = f"{left['id']} ({left['split']}) 与 {right['id']} ({right['split']})"
            if left["id"] == right["id"]:
                raise ValueError(f"数据泄露：{pair} 编号相同")
            if left.get("groupId") and left["groupId"] == right.get("groupId"):
                raise ValueError(f"数据泄露：{pair} 来自同一工区或测线组")
            if left.get("fingerprint") and left["fingerprint"] == right.get("fingerprint"):
                raise ValueError(f"数据泄露：{pair} 观测及掩膜指纹相同")
            if left["crs"] == right["crs"]:
                is_2d = all(int(e["cfg"].get("ny", 1)) == 1 for e in (left, right))
                tol = max(float(left["cfg"].get("dx", 1)), float(right["cfg"].get("dx", 1)), 1.0)
                if bboxes_overlap(left["bbox"], right["bbox"], is_2d=is_2d, tol=tol):
                    raise ValueError(f"数据泄露：{pair} 空间范围重叠（同基准 {left['crs']}）")


def extrapolation_risk(tr_stat, ev_stat):
    reasons = []
    def ratio(a, b):
        if a <= 0 or b <= 0:
            return 1.0
        return max(a / b, b / a)
    sp_axes = [ratio(ev_stat["dx"], tr_stat["dx"]), ratio(ev_stat["dz"], tr_stat["dz"])]
    if tr_stat["ny"] > 1 and ev_stat["ny"] > 1:
        sp_axes.append(ratio(ev_stat["dy"], tr_stat["dy"]))
    spacing_ratio = max(sp_axes)
    extent_ratio = ratio(ev_stat["extent"], tr_stat["extent"])
    terrain_ratio = abs(ev_stat["zStd"] - tr_stat["zStd"]) / max(tr_stat["dz"], 1e-6)
    obs_ratio = ratio(ev_stat["obsRms"], tr_stat["obsRms"])
    ang_deg = field_angle_deg(tr_stat["field"], ev_stat["field"])
    crs_mismatch = bool(ev_stat["crs"] != tr_stat["crs"])
    risk = 0.0
    if spacing_ratio > 1.5:
        risk += min(0.3, (spacing_ratio - 1.5) * 0.25)
        reasons.append(f"站距/网格尺度比 {spacing_ratio:.2f}×")
    if extent_ratio > 1.8:
        risk += min(0.2, (extent_ratio - 1.8) * 0.1)
        reasons.append(f"工区范围比 {extent_ratio:.2f}×")
    if terrain_ratio > 0.5:
        risk += min(0.2, terrain_ratio * 0.15)
        reasons.append(f"地形起伏差异 {terrain_ratio:.2f} 倍层厚")
    if obs_ratio > 3.0:
        risk += min(0.25, math.log10(obs_ratio) * 0.22)
        reasons.append(f"观测幅值比 {obs_ratio:.2f}×")
    if ang_deg > 10.0:
        risk += min(0.25, (ang_deg - 10.0) / 80.0)
        reasons.append(f"地磁方向夹角 {ang_deg:.1f}°")
    if crs_mismatch:
        risk += 0.15
        reasons.append(f"坐标基准不同（{tr_stat['crs']} vs {ev_stat['crs']}，已按 datumShift 对齐）")
    score = round(min(1.0, risk), 4)
    level = "high" if score >= 0.65 else "medium" if score >= 0.35 else "low"
    return dict(
        score=score, level=level,
        spacingRatio=round(spacing_ratio, 4),
        extentRatio=round(extent_ratio, 4),
        terrainRoughnessRatio=round(terrain_ratio, 4),
        obsScaleRatio=round(obs_ratio, 4),
        fieldAngleDeg=round(ang_deg, 3),
        crsMismatch=crs_mismatch,
        reasons=reasons,
    )


def run_multi_survey(job, root, dll):
    """C12 (hetero_batch) & C14 (generalize): multi-survey transfer, failure isolation, leakage guard & blind eval."""
    global np
    import numpy as _np
    np = _np
    import torch
    start = time.monotonic()
    action = job["action"]
    raw_plan = job["plan"]
    plan, _ = flatten_plan(raw_plan)
    validate(plan)
    output_mode = plan.get("outputMode", "scalar")
    hetero = bool(plan.get("heteroscedastic"))
    if plan.get("ftgInput"):
        raise ValueError("多工区异构批处理暂不支持内联 FTG 矩阵，请先按单工区运行")
    surveys = job.get("surveys") or []
    if not isinstance(surveys, list) or not surveys:
        raise ValueError("surveys 列表为空")
    if len(surveys) > 64:
        raise ValueError("单批最多处理 64 条测线/工区")
    ckpt = root / "weights.pt"
    if not ckpt.is_file():
        raise FileNotFoundError("未找到检查点 weights.pt，请先在训练工区完成训练")
    torch.set_num_threads(min(6, os.cpu_count() or 1))
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    state = torch.load(ckpt, weights_only=True, map_location=device)
    ref_meta = state["meta"]
    ref_cfg = ref_meta["cfg"]
    ref_channels = ref_cfg["channels"]
    ref_ids = [["grav", "mag"].index(k) for k in ref_channels]
    ref_out_ch = 3 if output_mode == "mvi" else len(ref_channels)
    ref_head_out = ref_out_ch * (2 if hetero else 1)
    ref_dims = 3 if ref_cfg["ny"] > 1 else 2
    ref_in_ch = ref_out_ch * (2 if plan.get("prior") else 1) + (7 if ref_dims == 3 else 5)
    ref_crs = ref_meta["crs"]
    ref_units = ref_meta["units"]
    ref_kind = ref_cfg.get("kind", "M")
    ref_field = ref_meta["field"]
    cur_arch = [{k: v for k, v in node.items() if k in ("kind", "linear", "branch", "width", "drop", "kernel", "inputs", "id")} for node in plan["nodes"]]
    idx_map = {node["id"]: i for i, node in enumerate(plan["nodes"])}
    for nd in cur_arch:
        del nd["id"]
        nd["inputs"] = [idx_map[k] for k in nd["inputs"]]
    if ref_meta.get("architecture") != cur_arch:
        raise ValueError("检查点网络结构与当前方案不一致")
    if ref_meta.get("normalization", "zscore") != plan.get("norm", "zscore"):
        raise ValueError("检查点归一化方式与当前方案不一致")
    if bool(ref_meta.get("priorHash")) != bool(plan.get("prior")):
        raise ValueError("检查点先验通道配置与当前方案不一致")
    if ref_meta.get("outputMode", "scalar") != output_mode:
        raise ValueError("检查点输出模式与当前方案不一致")
    if bool(ref_meta.get("heteroscedastic", False)) != hetero:
        raise ValueError("检查点异方差输出配置与当前方案不一致")
    if bool(ref_meta.get("ftgInput", False)) != bool(plan.get("ftgInput", False)):
        raise ValueError("检查点 FTG 输入配置与当前方案不一致")
    if output_mode == "interface" and float(ref_meta.get("contrast", 400.0)) != float(plan.get("contrast", 400.0)):
        raise ValueError("检查点界面物性差与当前方案不一致")
    if job.get("fixedCells") or plan.get("fixedCells"):
        raise ValueError("请逐工区声明 fixedCells，不能跨网格复用全局体元索引")
    survey_root=Path(job.get("surveyRoot",root)).resolve()
    if any(not isinstance(s,dict) for s in surveys):
        raise ValueError("每个工区必须为对象")
    ids=[str(s.get("id","")).strip() for s in surveys]
    if any(not k or k=="__train_ref__" for k in ids) or len(set(ids))!=len(ids):
        raise ValueError("工区编号不能为空或重复")
    net = network(plan, ref_dims, ref_in_ch, ref_head_out, raw_head=(hetero or output_mode == "interface")).to(device)
    net.load_state_dict(state["model"])
    net.eval()

    # Check leakage before touching any evaluation survey outputs.
    leakage_entries = []
    if any("groupId" in s for s in surveys):
        if any(not isinstance(s.get("groupId"), str) or not s["groupId"].strip() for s in surveys):
            raise ValueError("分组盲测要求每个工区都提供非空 groupId")
    pre_errors = {}
    validated = {}
    for s in surveys:
        sid = str(s.get("id", "unknown"))
        split = str(s.get("split", "eval" if action == "generalize" else "infer"))
        try:
            ds = s.get("datumShift")
            if ds is None:
                ds = [0.0, 0.0, 0.0]
            if not isinstance(ds, list) or len(ds) != 3 or not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(float(v)) for v in ds):
                raise ValueError("datumShift 需为 3 个有限数 [dN, dE, dZ]")
            s_cfg = s["cfg"]
            s_crs = str(s.get("crs", ref_crs))
            if s_crs != ref_crs and s.get("datumShift") is None:
                raise ValueError(f"坐标基准不一致（{s_crs} vs {ref_crs}）且未提供 datumShift 变换")
            eff_crs = ref_crs if s.get("datumShift") is not None else s_crs
            in_path = (survey_root / str(s["inputFile"])).resolve()
            if split not in (("train","eval","val","test") if action=="generalize" else ("train","eval","val","test","infer")):
                raise ValueError("split 标记无效")
            if survey_root not in in_path.parents or in_path.suffix.lower()!=".bin":
                raise ValueError("输入路径越界")
            if not in_path.is_file():
                raise ValueError(f"缺少快照文件 {s['inputFile']}")
            n_s = int(s["n"])
            nx_s, ny_s, nz_s = int(s_cfg["nx"]), int(s_cfg.get("ny", 1)), int(s_cfg["nz"])
            m_s = nx_s * ny_s * nz_s
            if not 2<=n_s<=1_000_000 or not 1<=m_s<=65536 or min(nx_s,ny_s,nz_s)<1:
                raise ValueError("工区测点或网格规模无效")
            base_s = 52 + 5 * n_s + 3 * m_s
            has_truth = bool(s.get("hasTruth", False))
            expect_s = base_s + (ref_out_ch * m_s if has_truth else 0)
            if in_path.stat().st_size!=8*expect_s:
                raise ValueError("快照长度与工区参数不一致")
            raw_s = np.fromfile(in_path, dtype="<f8",count=expect_s)
            geometry=[nx_s,ny_s,nz_s,s_cfg.get("x0",0),s_cfg.get("y0",0),s_cfg.get("top",0),
                      s_cfg["dx"],s_cfg.get("dy",0),s_cfg["dz"]]
            if not np.allclose(raw_s[:9],geometry,rtol=0,atol=1e-7):
                raise ValueError("快照与申报的网格几何不一致")
            if len(raw_s) != expect_s or not np.isfinite(raw_s).all():
                raise ValueError(f"快照长度或数值无效（期望 {expect_s}，实际 {len(raw_s)}）")
            obs_s = raw_s[52 + 3 * n_s:52 + 5 * n_s]
            mask_s = raw_s[52 + 5 * n_s:52 + 5 * n_s + m_s]
            if not np.isin(mask_s,[0.,1.]).all():
                raise ValueError("空气掩膜必须为 0 或 1")
            fp = hashlib.sha256(obs_s.reshape(2,n_s)[ref_ids].tobytes() + mask_s.tobytes()).hexdigest()
            validated[sid]=(in_path,hashlib.sha256(raw_s.tobytes()).digest(),expect_s)
            leakage_entries.append(dict(id=sid, split=split, groupId=s.get("groupId", "").strip().casefold(), crs=eff_crs, cfg=s_cfg,
                                        bbox=survey_bbox(s_cfg, ds), fingerprint=fp))
        except Exception as exc:
            pre_errors[sid] = str(exc)[:240]
    if action == "generalize":
        for ref in ref_meta.get("lineSplit", []):
            for entry in leakage_entries:
                if entry["split"] != "train" and (ref["obsHash"] == entry["fingerprint"] or
                        ref["groupId"] == entry.get("groupId") or ref["id"] == entry["id"]):
                    raise ValueError("外部盲测与跨线实验已有资料重复，请另选独立测区")
        ref_fp = ref_meta.get("obsHash")
        leakage_entries.append(dict(id="__train_ref__", split="train", crs=ref_crs, cfg=ref_cfg,
                                    bbox=survey_bbox(ref_cfg), fingerprint=ref_fp))
    check_split_leakage(leakage_entries)

    # Derive training geometry statistics (use explicit train survey if supplied, else ref_cfg + state scale).
    tr_stat = dict(
        dx=float(ref_cfg.get("dx", 1.0)),
        dy=float(ref_cfg.get("dy", 0.0)),
        dz=float(ref_cfg.get("dz", 1.0)),
        ny=int(ref_cfg.get("ny", 1)),
        extent=float(ref_cfg["nx"]) * float(ref_cfg.get("dx", 1.0)) * (float(ref_cfg["ny"]) * float(ref_cfg.get("dy", 1.0)) if ref_cfg.get("ny", 1) > 1 else 1.0),
        zStd=float(job.get("trainZStd", 0.0)),
        obsRms=float(np.mean([row[0] for row in ref_meta["scale"]])) if ref_meta.get("scale") else 1.0,
        field=ref_field,
        crs=ref_crs,
    )
    if job.get("trainStats"):
        tr_stat.update({k: v for k, v in job["trainStats"].items() if k in tr_stat})

    stab_repeats = max(0, min(20, int(job.get("stabRepeats", 5 if action == "generalize" else 0))))
    stab_noise = float(job.get("stabNoise", 0.02))
    out_dir = root / ("generalize" if action == "generalize" else "hetero")
    out_dir.mkdir(exist_ok=True)
    rng = np.random.default_rng(20261224)

    def np_sig(a):
        return 1.0 / (1.0 + np.exp(-np.clip(a, -40.0, 40.0)))

    results = []
    for s in surveys:
        sid = str(s.get("id", "unknown"))
        split = str(s.get("split", "eval" if action == "generalize" else "infer"))
        if sid in pre_errors:
            results.append(dict(id=sid, split=split, ok=False, error=pre_errors[sid]))
            continue
        try:
            if (root/"cancel.flag").exists():
                emit("cancelled",message=f"已停止，已处理 {len(results)} 个工区")
                return
            s_cfg = s["cfg"]
            s_dims = 3 if int(s_cfg.get("ny", 1)) > 1 else 2
            if s_dims != ref_dims:
                raise ValueError(f"维度不匹配（模型 {ref_dims}D vs 工区 {s_dims}D）")
            if list(s_cfg["channels"]) != list(ref_channels):
                raise ValueError("观测通道与训练模型不一致")
            if list(s.get("units", ref_units)) != list(ref_units):
                raise ValueError("物性单位与训练模型不一致")
            if str(s_cfg.get("kind", ref_kind)) != ref_kind:
                raise ValueError("磁参数类型（M/chi）与训练模型不一致")
            s_crs = str(s.get("crs", ref_crs))
            ds = s.get("datumShift")
            if s_crs != ref_crs and ds is None:
                raise ValueError(f"坐标基准不一致（{s_crs} vs {ref_crs}）且未提供 datumShift 变换")
            shift = [float(v) for v in (ds if ds is not None else [0.0, 0.0, 0.0])]
            nx_s, ny_s, nz_s = int(s_cfg["nx"]), int(s_cfg.get("ny", 1)), int(s_cfg["nz"])
            shape_s = (nz_s, ny_s, nx_s) if ny_s > 1 else (nz_s, nx_s)
            if min(shape_s) < 4:
                raise ValueError("每轴至少需要 4 格")
            m_s = math.prod(shape_s)
            n_s = int(s["n"])
            use_mf_s = n_s * m_s > 4_000_000 or m_s > 32768
            if m_s > (65536 if use_mf_s else 32768):
                raise ValueError("体元数量超限")
            in_path,digest,expected=validated[sid]
            raw_s=np.fromfile(in_path,dtype="<f8",count=expected)
            if hashlib.sha256(raw_s.tobytes()).digest()!=digest:
                raise ValueError("工区快照在检查后发生变化")
            base_s = 52 + 5 * n_s + 3 * m_s
            has_truth = bool(s.get("hasTruth", False))
            raw_b = raw_s[:base_s]
            kernel_s = raw_b[:52 + 3 * n_s].copy()
            # Apply explicit datum shift consistently to grid origin and station coordinates.
            kernel_s[3] += shift[0]; kernel_s[4] += shift[1]; kernel_s[5] += shift[2]
            st_s = kernel_s[52:].reshape(n_s, 3)
            st_s[:, 0] += shift[0]; st_s[:, 1] += shift[1]; st_s[:, 2] += shift[2]
            obs_s = raw_b[52 + 3 * n_s:52 + 5 * n_s].reshape(2, n_s)[ref_ids]
            mask_s = raw_b[52 + 5 * n_s:52 + 5 * n_s + m_s]
            prior_s = raw_b[-2 * m_s:].reshape(2, m_s)[ref_ids] if output_mode != "mvi" else np.zeros((0, m_s))
            if mask_s.sum() <= 0:
                raise ValueError("空气掩膜全为空")
            s_field = list(s.get("field", ref_field))
            limits_s = np.asarray([s_cfg["limits"].get(k, s_cfg["limits"]["mag"]) for k in ("mn", "me", "md")], np.float64) if output_mode == "mvi" else np.asarray([s_cfg["limits"][k] for k in ref_channels], np.float64)
            pins=s.get("fixedCells",[])
            if not isinstance(pins,list) or (pins and output_mode=="interface"):
                raise ValueError("硬约束需为数组且不适用于界面输出")
            pin_mask,pin_values,duplicates,_=validate_constraints(
                pins, ["mn","me","md"] if output_mode=="mvi" else ref_channels, mask_s, limits_s)
            free=(mask_s>0)&(pin_mask==0)
            if not free.any():
                raise ValueError("无可评估自由体元")
            center_s = limits_s.mean(1)[:, None]
            scale_s = (limits_s[:, 1:] - limits_s[:, :1]) / 2
            if (scale_s <= 0).any():
                raise ValueError("物性界限无效")
            ch_mode_s = 2 if len(ref_ids) == 2 else ref_ids[0]
            dx_s, dy_s, dz_s = float(kernel_s[6]), float(kernel_s[7]), float(kernel_s[8])
            top_s = float(kernel_s[5])
            if output_mode == "mvi":
                bases_s = unit_edges_ned(s_field, dx_s, dz_s)
                mvi_k_s = []
                for mv, ev in bases_s:
                    hk = kernel_s.copy(); hk[9] = mv; hk[12:52] = ev; mvi_k_s.append(hk)
                if use_mf_s:
                    col_n_s = np.stack([np.sqrt(matrix_free_op(dll, hk, 2, 1, None, n_s, m_s)[0] * mask_s + 1e-28) for hk in mvi_k_s], axis=0)
                    fwd_s = lambda mod: sum(matrix_free_op(dll, hk, 0, 1, (mod * mask_s)[:, k:k + 1], n_s, m_s) for k, hk in enumerate(mvi_k_s))
                    adj_s = lambda res: np.concatenate([matrix_free_op(dll, hk, 1, 1, res, n_s, m_s) * mask_s for hk in mvi_k_s], axis=1)
                else:
                    G_s = np.stack([sensitivity(dll, hk, n_s, m_s)[1] * mask_s for hk in mvi_k_s], axis=0)
                    col_n_s = np.sqrt((G_s ** 2).sum(1) + 1e-28)
                    fwd_s = lambda mod: np.einsum("bcm,cnm->bn", mod * mask_s, G_s, optimize=True)[:, None, :]
                    adj_s = lambda res: np.einsum("bn,cnm->bcm", res[:, 0, :], G_s, optimize=True) * mask_s
            elif use_mf_s:
                col_n_s = np.sqrt(matrix_free_op(dll, kernel_s, 2, ch_mode_s, None, n_s, m_s) * mask_s + 1e-28)
                fwd_s = lambda mod: matrix_free_op(dll, kernel_s, 0, ch_mode_s, mod * mask_s, n_s, m_s)
                adj_s = lambda res: matrix_free_op(dll, kernel_s, 1, ch_mode_s, res, n_s, m_s) * mask_s
            else:
                G_s = sensitivity(dll, kernel_s, n_s, m_s)[ref_ids] * mask_s
                col_n_s = np.sqrt((G_s ** 2).sum(1) + 1e-28)
                fwd_s = lambda mod: np.einsum("bcm,cnm->bcn", mod * mask_s, G_s, optimize=True)
                adj_s = lambda res: np.einsum("bcn,cnm->bcm", res, G_s, optimize=True) * mask_s
            scale_y_s = np.maximum(np.sqrt(np.mean(obs_s ** 2, axis=1, keepdims=True)), 1e-10)
            coords_s = np.indices(shape_s).reshape(len(shape_s), -1) / np.maximum(1, np.array(shape_s)[:, None] - 1) * 2 - 1
            def feat_s(y_in):
                b = adj_s(y_in / scale_y_s) / col_n_s
                if plan.get("norm") == "minmax":
                    b = (b - b.min(-1, keepdims=True)) / np.maximum(np.ptp(b, axis=-1, keepdims=True), 1e-10) * 2 - 1
                elif plan.get("norm") == "symlog":
                    b = np.sign(b) * np.log1p(abs(b))
                else:
                    b = (b - b.mean(-1, keepdims=True)) / np.maximum(b.std(-1, keepdims=True), 1e-10)
                constant = np.concatenate((coords_s, np.sin(np.pi * coords_s), mask_s[None]), 0)
                if plan.get("prior"):
                    constant = np.concatenate((constant, (prior_s - center_s) / scale_s), 0)
                return np.concatenate((b, np.repeat(constant[None], len(b), 0)), 1).reshape(len(y_in), -1, *shape_s).astype("float32")
            def infer_phys(y_in):
                with torch.no_grad(), prediction_precision(torch, device):
                    raw_out = net(torch.as_tensor(feat_s(y_in), device=device, dtype=torch.float32)).cpu().numpy()
                if output_mode == "interface":
                    col_sh = (ny_s, nx_s) if ny_s > 1 else (nx_s,)
                    mu = np_sig(raw_out[:, :1].mean(axis=2).reshape(raw_out.shape[0], 1, math.prod(col_sh)))
                    depth_s = dz_s * nz_s
                    soft_s = max(0.1, float(plan.get("interfaceSmooth", 0.5))) * dz_s
                    zc = (top_s - (np.arange(nz_s, dtype=np.float64) + 0.5) * dz_s).reshape((1, 1, nz_s) + (1,) * len(col_sh))
                    zs = top_s - mu.reshape(raw_out.shape[0], 1, 1, *col_sh) * depth_s
                    return (float(plan.get("contrast", 400.0)) * np_sig((zs - zc) / soft_s)).reshape(raw_out.shape[0], 1, m_s) * mask_s
                mu = np.tanh(raw_out[:, :ref_out_ch].reshape(raw_out.shape[0], ref_out_ch, m_s))
                return (mu * scale_s + center_s) * free + pin_values
            pred_phys = infer_phys(obs_s[None])[0]
            obs_pred = fwd_s(pred_phys[None])[0]
            if not np.isfinite(pred_phys).all() or not np.isfinite(obs_pred).all():
                raise ValueError("推理输出含非有限数值")
            res_vec = obs_pred - obs_s
            obs_rmse = np.sqrt(np.mean(res_vec ** 2, axis=1))
            rel_res = float(np.linalg.norm(res_vec) / max(1e-12, float(np.linalg.norm(obs_s))))
            max_res = float(np.max(np.abs(res_vec)))
            prop_err = None
            if has_truth:
                truth = raw_s[base_s:].reshape(ref_out_ch, m_s)
                sel = free
                diff = (pred_phys - truth)[sel]
                t_sel = truth[sel]
                p_sel = pred_phys[sel]
                rmse_p = float(np.sqrt(np.mean(diff ** 2)))
                mae_p = float(np.mean(np.abs(diff)))
                max_p = float(np.max(np.abs(diff)))
                denom_sc = float(np.mean(scale_s))
                if np.std(t_sel) > 1e-12 and np.std(p_sel) > 1e-12:
                    corr = float(np.corrcoef(t_sel, p_sel)[0, 1])
                else:
                    corr = 0.0
                prop_err = dict(rmse=round(rmse_p, 6), mae=round(mae_p, 6), maxAbsErr=round(max_p, 6),
                                nrmse=round(rmse_p / max(denom_sc, 1e-12), 6), pearsonR=round(corr, 6))
            stability = None
            if stab_repeats > 0:
                pert_obs = obs_s[None] + rng.normal(size=(stab_repeats, *obs_s.shape)) * scale_y_s * stab_noise
                pert_models = infer_phys(pert_obs)
                std_m = pert_models.std(axis=0)
                sel_m = free
                mean_std = float(np.mean(std_m[sel_m]))
                max_std = float(np.max(std_m[sel_m]))
                rel_gain = float(np.mean(np.linalg.norm((pert_models - pred_phys[None])[:, sel_m], axis=1) /
                                         np.maximum(1e-12, np.linalg.norm((pert_obs - obs_s[None]).reshape(stab_repeats, -1), axis=1))))
                stability = dict(repeats=stab_repeats, noise=stab_noise, meanStd=round(mean_std, 6),
                                 maxStd=round(max_std, 6), relativeGain=round(rel_gain, 6))
            ev_stat = dict(
                dx=dx_s, dy=dy_s, dz=dz_s, ny=ny_s,
                extent=float(nx_s) * dx_s * (float(ny_s) * dy_s if ny_s > 1 else 1.0),
                zStd=float(np.std(st_s[:, 2])),
                obsRms=float(np.mean(scale_y_s)),
                field=s_field,
                crs=s_crs,
            )
            risk = extrapolation_risk(tr_stat, ev_stat)
            safe_id = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in sid)[:40] + "_" + hashlib.sha1(sid.encode("utf-8")).hexdigest()[:8]
            out_file = out_dir / f"{safe_id}.npy"
            np.save(out_file, pred_phys)
            results.append(dict(
                id=sid, split=split, ok=True, shape=list(shape_s), stations=n_s,
                crs=s_crs, spacing=[dx_s, dy_s, dz_s], datumShift=shift,
                predFile=str(out_file.relative_to(root)).replace("\\", "/"),
                constraints=dict(count=int(pin_mask.sum()),deduplicated=duplicates,
                                 maxError=float(np.max(abs((pred_phys-pin_values)*pin_mask)))),
                propertyError=prop_err,
                residual=dict(obsRmse=[round(float(x), 6) for x in obs_rmse],
                              relResidual=round(rel_res, 6), maxResidual=round(max_res, 6)),
                stability=stability,
                extrapolationRisk=risk,
            ))
        except Exception as exc:
            results.append(dict(id=sid, split=split, ok=False, error=str(exc)[:240]))

    def summarize(items):
        good = [r for r in items if r["ok"]]
        if not good:
            return dict(count=0, failed=len(items))
        with_err = [r["propertyError"]["nrmse"] for r in good if r.get("propertyError")]
        with_stab = [r["stability"]["meanStd"] for r in good if r.get("stability")]
        return dict(
            count=len(good),
            failed=len(items) - len(good),
            meanRelResidual=round(float(np.mean([r["residual"]["relResidual"] for r in good])), 6),
            meanPropNrmse=round(float(np.mean(with_err)), 6) if with_err else None,
            meanStabilityStd=round(float(np.mean(with_stab)), 6) if with_stab else None,
            maxRiskScore=round(float(max(r["extrapolationRisk"]["score"] for r in good)), 4),
        )

    report = dict(
        action=action,
        leakageChecked=any(e["split"] == "train" for e in leakage_entries) and
                       any(e["split"] in ("val", "test", "eval") for e in leakage_entries),
        splitAudit=[dict(id=e["id"], split=e["split"], groupId=e.get("groupId") or None,
                         fingerprint=e["fingerprint"]) for e in leakage_entries],
        createdAt=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        totalCount=len(results),
        failedCount=sum(1 for r in results if not r["ok"]),
        trainSummary=summarize([r for r in results if r["split"] == "train"]),
        evalSummary=summarize([r for r in results if r["split"] != "train"]),
        trainStats=tr_stat,
        results=results,
    )
    report_name = "generalization.json" if action == "generalize" else "hetero_report.json"
    (root / report_name).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    # A multi-survey report must leave the current single-workspace result intact.
    emit("done", batch=[], epoch=int(state.get("epoch", 0)), slices={}, history=[], seconds=time.monotonic() - start,
         errors=[0.0], uncertainty=False, stoppedEarly=False, bestEpoch=state.get("bestEpoch") or None,
         lastEpoch=state.get("epoch"), loadedEpoch=state.get("loadedEpoch",state.get("bestEpoch") if state.get("lastModel") is not None else state.get("epoch")),
         outputMode=output_mode, reportFile=report_name,
         **({ "generalization": report } if action == "generalize" else { "heteroReport": report }))


def line_partition(lines, observations, mask, geometries=None):
    if not isinstance(lines, list) or len(lines) != len(observations):
        raise ValueError("测线划分与输入数量不一致")
    groups, seen, hashes, audit = {}, set(), set(), []
    for row, values in zip(lines, observations):
        if not isinstance(row, dict):
            raise ValueError("测线记录无效")
        role = row.get("split")
        group = row.get("groupId")
        key = row.get("id")
        if not isinstance(key, str) or not key.strip() or key in seen:
            raise ValueError("测线编号缺失或重复")
        seen.add(key)
        if role not in ("train", "val", "test") or not isinstance(group, str) or not group.strip():
            raise ValueError("需为每条测线指定用途和来源组")
        group = group.strip().casefold()
        if groups.setdefault(group, role) != role:
            raise ValueError("同一来源组不能跨训练、验证或测试集")
        raw = (values + 0.).tobytes()
        signature = hashlib.sha256(raw).digest()
        if signature in hashes:
            raise ValueError("测线观测重复，请排除重复或复制的测线")
        hashes.add(signature)
        local_mask = geometries[len(audit)][1] if geometries else mask
        digest = hashlib.sha256(raw + local_mask.tobytes()).hexdigest()
        audit.append(dict(id=key, name=row.get("name", key), split=role, groupId=group, obsHash=digest))
    roles = [r["split"] for r in audit]
    if roles[0] != "train" or roles.count("train") < 2 or "val" not in roles:
        raise ValueError("主线须参与训练，至少两条训练线和一条独立验证线")
    return audit


def run(job,root,dll):
    if job.get("plan",{}).get("seismicInput"):
        if (job.get("action") in ("fault","hetero_batch","generalize","samples") or job.get("batchCount",1)!=1
                or not job["plan"].get("pinn") or job["plan"].get("volume") or job["plan"].get("ftgInput")):
            raise ValueError("地震特征仅用于单测线无标签二维物理反演")
    if job.get("action")=="fault":
        plan, _=flatten_plan(job["plan"])
        validate(plan)
        return run_fault({**job,"plan":plan},root,emit,network,make_optimizer)
    if job.get("action") in ("hetero_batch","generalize"):
        return run_multi_survey(job,root,dll)
    global np
    import numpy as _np
    np=_np
    start=time.monotonic()
    raw_plan=job["plan"]
    plan,preview_map=flatten_plan(raw_plan)
    has_plugin=bool(plan.get("customLoss")) or any(n["kind"]=="custom" for n in plan["nodes"])
    if has_plugin and (plan.get("amp") or job["action"] in ("export","onnx")):
        raise ValueError("自定义插件仅支持 PyTorch FP32，不能使用 AMP 或 ONNX")
    if plan.get("customLoss") and (plan.get("pinn") or plan.get("heteroscedastic") or job["action"]=="tune"):
        raise ValueError("带权损失仅适用有标签的监督训练")
    validate(plan)
    output_mode=plan.get("outputMode","scalar")
    ftg_in=bool(plan.get("ftgInput"))
    hetero=bool(plan.get("heteroscedastic"))
    contrast=float(plan.get("contrast",400.0))
    stopped_early=False;best_epoch=0
    cfg=job["cfg"]
    shape=(cfg["nz"],cfg["ny"],cfg["nx"]) if cfg["ny"]>1 else (cfg["nz"],cfg["nx"])
    col_shape=(cfg["ny"],cfg["nx"]) if cfg["ny"]>1 else (cfg["nx"],)
    n_cols=math.prod(col_shape)
    m=math.prod(shape)
    n=job["n"]
    channels=cfg["channels"]
    if output_mode=="mvi" and channels!=["mag"]:
        raise ValueError("MVI 模式需要工区配置为纯磁力通道")
    if output_mode=="interface" and len(channels)!=1:
        raise ValueError("界面深度模式需要工区配置为单一重力或磁力通道")
    if ftg_in and "grav" not in channels:
        raise ValueError("FTG 六分量输入需要工区包含重力通道")
    active_channels=["mn","me","md"] if output_mode=="mvi" else list(channels)
    out_ch=len(active_channels)
    head_out=out_ch*(2 if hetero else 1)
    use_mf=bool(job.get("matrixFree")) or n*m>4_000_000 or m>32768
    if ftg_in and 6*n*m>4_000_000:
        raise ValueError("FTG 灵敏度矩阵超过 400 万系数，请缩小网格或减少测点")
    if min(shape)<4 or m>(65536 if use_mf else 32768):
        raise ValueError("每轴至少 4 格，最多 65536（无矩阵）/ 32768（稠密）个体元")
    if not use_mf and m*sum(node.get("width",8) for node in plan["nodes"])>8000000:
        raise ValueError("网络激活量超限，请减少通道或体元")
    sample_count = job.get("batchCount", 1) if plan.get("lineSplit") is not None else int(plan["samples"])
    if m*sample_count*(len(shape)*2+5)>64000000:
        raise ValueError("样本缓存超限，请减少样本数或网格")
    ram_info=system_ram_mib()
    budget=memory_budget(plan,len(shape),m,n,len(channels),sample_count,
                         ram_info["freeMiB"] if ram_info else None,None,False,matrix_free=use_mf)
    emit("budget",**budget)
    ids=[["grav","mag"].index(k) for k in channels]
    ch_mode=2 if len(ids)==2 else ids[0]
    raw_all=np.fromfile(root/"input.bin",dtype="<f8")
    count=job.get("batchCount",1)
    multi = plan.get("lineSplit") is not None
    if multi and (job["action"] not in ("train","trial","resume","infer","export")
                  or not plan.get("pinn") or len(shape)!=2 or output_mode!="scalar" or hetero
                  or plan.get("prior") or job.get("fixedCells") or plan.get("fixedCells") or ftg_in or plan.get("seismicInput")):
        raise ValueError("跨线训练仅支持同里程二维无标签标量反演，不支持先验或钻孔约束")
    if not 1<=count<=32 or (count>1 and not multi and job["action"]!="infer"):
        raise ValueError("批量推理数量无效")
    if ftg_in and count>1:
        raise ValueError("FTG 六分量输入暂不支持批量剖面推理")
    base_len=52+5*n+3*m
    extra_len=(count-1)*2*n
    if len(raw_all)<base_len+extra_len:
        raise ValueError("快照长度或数值无效")
    extra=raw_all[base_len:base_len+extra_len].reshape(count-1,2,n)[:,ids]
    if not np.isfinite(extra).all():raise ValueError("批量观测值无效")
    raw=raw_all[:base_len]
    tail=raw_all[base_len+extra_len:]
    kernel=raw[:52+3*n]
    if not np.isfinite(raw).all() or len(raw)!=base_len:
        raise ValueError("快照长度或数值无效")
    obs=raw[52+3*n:52+5*n].reshape(2,n)[ids]
    mask=raw[52+5*n:52+5*n+m]
    # Each secondary profile shares horizontal stations and cell dimensions only.
    geometries=[(kernel,mask)]*count
    if "lineGeometry" in job:
        nx,nz=cfg["nx"],cfg["nz"]
        allow_infer=job["action"]=="infer" and count>=2 and plan.get("pinn") and len(shape)==2 and output_mode=="scalar" and not hetero and not plan.get("prior") and not job.get("fixedCells") and not plan.get("fixedCells") and not ftg_in and not plan.get("seismicInput")
        if (not multi and not allow_infer) or (multi and count<3) or job["lineGeometry"]!=1 or len(tail)!=(count-1)*(1+nx+n) or not np.isfinite(tail).all():
            raise ValueError("跨线地形数据段无效")
        for i,block in enumerate(tail.reshape(count-1,-1),1):
            top,air,z=block[0],block[1:1+nx],block[1+nx:]
            if (np.any(air!=np.floor(air)) or np.any(air<0) or np.any(air>nz)
                    or not np.any(air<nz) or (not plan.get("mask") and (air.any() or top>=z.min()))):
                raise ValueError("跨线网格顶面或空气掩膜无效")
            local=kernel.copy()
            local[5]=top
            local[54::3]=z
            active_mask=(np.arange(nz)[:,None]>=air).astype(np.float64).ravel()
            if not np.array_equal(local,kernel) or not np.array_equal(active_mask,mask):
                geometries[i]=(local,active_mask)
        tail=tail[len(tail):]
    prior=raw[-2*m:].reshape(2,m)[ids] if output_mode!="mvi" else np.zeros((0,m),dtype=np.float64)
    ftg_obs=ftg_G=ftg_sigma=ftg_scale=ftg_col_norm=None
    if ftg_in:
        expect_ftg=6*n+6*n*m
        if len(tail)!=expect_ftg or not np.isfinite(tail).all():
            raise ValueError(f"FTG 数据段长度或数值无效（期望 {expect_ftg}，实际 {len(tail)}）")
        ftg_obs=tail[:6*n].reshape(6,n)
        ftg_G=np.ascontiguousarray(tail[6*n:].reshape(6,n,m)*mask,dtype=np.float64)
        ftg_sigma=np.asarray(job.get("ftgSigma") or plan.get("ftgSigma") or [1.0]*6,dtype=np.float64)
        if ftg_sigma.shape!=(6,) or not np.isfinite(ftg_sigma).all() or (ftg_sigma<=0).any():
            raise ValueError("FTG 六分量标准差需为 6 个正数 (E)")
        ftg_scale=np.maximum(np.sqrt(np.mean(ftg_obs**2,axis=1,keepdims=True)),ftg_sigma[:,None])
        ftg_col_norm=np.sqrt((ftg_G**2).sum(1)+1e-28)
    elif len(tail)!=0:
        raise ValueError("快照包含未声明的尾部数据")
    if output_mode=="mvi":
        limits=np.asarray([cfg["limits"].get(k,cfg["limits"]["mag"]) for k in ("mn","me","md")],np.float64)
    else:
        limits=np.asarray([cfg["limits"][k] for k in channels],np.float64)
    center=limits.mean(1)[:,None]
    scale=(limits[:,1:]-limits[:,:1])/2
    if (scale<=0).any() or mask.sum()==0:
        raise ValueError("请检查物性界限和空气掩膜")
    fixed_cells=job.get("fixedCells") if "fixedCells" in job else plan.get("fixedCells")
    if fixed_cells and output_mode=="interface":
        raise ValueError("界面深度模式暂不支持体元硬约束")
    fix_mask,fix_vals,dedup_count,constraints_hash=validate_constraints(fixed_cells,active_channels,mask,limits)
    has_fix=int(fix_mask.sum())>0
    def apply_fix_np(arr):
        return arr*(1.0-fix_mask)+fix_vals*fix_mask if has_fix else arr
    def fix_max_err(arr):
        return float(np.max(np.abs(arr[fix_mask>0]-fix_vals[fix_mask>0]))) if has_fix else 0.0
    mvi_kernels=None;G=None;G_mvi=None
    if output_mode=="mvi":
        bases=unit_edges_ned(job["field"],float(cfg.get("dx",kernel[6])),float(cfg.get("dz",kernel[8])))
        mvi_kernels=[]
        for mag_val,edges_val in bases:
            hk=kernel.copy();hk[9]=mag_val;hk[12:52]=edges_val;mvi_kernels.append(hk)
        if use_mf:
            emit("status",text="准备 Rust 无矩阵 MVI 三分量核")
            col_norm=np.stack([np.sqrt(matrix_free_op(dll,hk,2,1,None,n,m)[0]*mask+1e-28) for hk in mvi_kernels],axis=0)
            def fwd_np(models):
                acc=np.zeros((models.shape[0],1,n),dtype=np.float64)
                xm=models*mask
                for k,hk in enumerate(mvi_kernels):acc+=matrix_free_op(dll,hk,0,1,xm[:,k:k+1],n,m)
                return acc
            def adj_np(res):
                return np.concatenate([matrix_free_op(dll,hk,1,1,res,n,m)*mask for hk in mvi_kernels],axis=1)
        else:
            emit("status",text="计算 Rust MVI 三分量灵敏度")
            G_mvi=np.stack([sensitivity(dll,hk,n,m)[1]*mask for hk in mvi_kernels],axis=0)
            col_norm=np.sqrt((G_mvi**2).sum(1)+1e-28)
            def fwd_np(models):
                return np.einsum("bcm,cnm->bn",models*mask,G_mvi,optimize=True)[:,None,:]
            def adj_np(res):
                return np.einsum("bn,cnm->bcm",res[:,0,:],G_mvi,optimize=True)*mask
    elif use_mf:
        emit("status",text="准备 Rust 无矩阵正演/伴随核")
        col_norm=np.sqrt(matrix_free_op(dll,kernel,2,ch_mode,None,n,m)*mask+1e-28)
        def fwd_np(models):
            return matrix_free_op(dll,kernel,0,ch_mode,models*mask,n,m)
        def adj_np(res):
            return matrix_free_op(dll,kernel,1,ch_mode,res,n,m)*mask
    else:
        emit("status",text="计算 Rust 正演核")
        G=sensitivity(dll,kernel,n,m)[ids]*mask
        col_norm=np.sqrt((G**2).sum(1)+1e-28)
        def fwd_np(models):
            return np.einsum("bcm,cnm->bcn",models*mask,G,optimize=True)
        def adj_np(res):
            return np.einsum("bcn,cnm->bcm",res,G,optimize=True)*mask
    dz_val=float(cfg.get("dz",kernel[8]))
    top_val=float(cfg.get("top",kernel[5]))
    depth=dz_val*float(cfg["nz"])
    soft_w=max(0.1,float(plan.get("interfaceSmooth",0.5)))*dz_val
    z_cell_np=(top_val-(np.arange(cfg["nz"],dtype=np.float64)+0.5)*dz_val).reshape((1,1,cfg["nz"])+(1,)*len(col_shape))
    def np_sigmoid(a):
        return 1.0/(1.0+np.exp(-np.clip(a,-40.0,40.0)))
    def iface_to_voxels_np(z_rel):
        z_surf=top_val-z_rel.reshape(z_rel.shape[0],1,1,*col_shape)*depth
        return (contrast*np_sigmoid((z_surf-z_cell_np)/soft_w)).reshape(z_rel.shape[0],1,m)*mask
    def split_head_np(raw_out):
        if output_mode=="interface":
            mu=np_sigmoid(raw_out[:,:1].mean(axis=2).reshape(raw_out.shape[0],1,n_cols))
            lv=np.clip(raw_out[:,1:2].mean(axis=2).reshape(raw_out.shape[0],1,n_cols),-8.0,2.0) if hetero else None
        else:
            mu=np.tanh(raw_out[:,:out_ch].reshape(raw_out.shape[0],out_ch,m))
            lv=np.clip(raw_out[:,out_ch:].reshape(raw_out.shape[0],out_ch,m),-8.0,2.0) if hetero else None
        return mu,lv
    def decode_np(raw_out,line=0):
        mu,lv=split_head_np(raw_out)
        if output_mode=="interface":
            z_rel=mu[0]
            phys=iface_to_voxels_np(mu)[0]
            z_surf=top_val-z_rel*depth
            alea=(np.exp(0.5*lv[0])*depth) if hetero else None
            return phys,z_surf,alea
        phys=apply_fix_np((mu[0]*scale+center)*geometries[line][1])
        alea=(np.exp(0.5*lv[0])*scale*mask*(1.0-fix_mask)) if hetero else None
        return phys,None,alea
    scale_y=np.maximum(np.sqrt(np.mean(obs**2,axis=1,keepdims=True)),1e-10)
    coords=np.indices(shape).reshape(len(shape),-1)/np.maximum(1,np.array(shape)[:,None]-1)*2-1
    rng=np.random.default_rng(20261221)
    def norm_feat(b):
        if plan.get("norm")=="minmax":
            return (b-b.min(-1,keepdims=True))/np.maximum(np.ptp(b,axis=-1,keepdims=True),1e-10)*2-1
        if plan.get("norm")=="symlog":
            return np.sign(b)*np.log1p(abs(b))
        return (b-b.mean(-1,keepdims=True))/np.maximum(b.std(-1,keepdims=True),1e-10)
    seismic=None
    if plan.get("seismicInput"):
        payload=job.get("seismic") or {}
        if not payload.get("fingerprint") or payload["fingerprint"]!=cfg.get("seismicFingerprint") or len(shape)!=2:
            raise ValueError("地震资料来源或配准已失效")
        seismic=np.asarray(payload.get("arrays"),dtype=np.float64)
        if (seismic.shape!=(4,m) or not np.isfinite(seismic).all() or (abs(seismic[0])>6).any()
                or (seismic[1:]<0).any() or (seismic[1:]>1).any() or not np.isin(seismic[3],[0,1]).all()
                or not seismic[3].any() or np.any(seismic[:3, seismic[3]==0])):
            raise ValueError("地震特征尺寸、数值或掩膜无效")
    def line_forward(model,line):
        grid,keep=geometries[line]
        if grid is kernel:
            return fwd_np(model[None])[0]
        return matrix_free_op(dll,grid,0,ch_mode,model*keep,n,m)[0]

    def feature(y,y_ftg=None,line=0):
        grid,keep=geometries[line]
        if grid is kernel:
            b=norm_feat(adj_np(y/scale_y)/col_norm)
        else:
            norm=np.sqrt(matrix_free_op(dll,grid,2,ch_mode,None,n,m)*keep+1e-28)
            b=norm_feat(matrix_free_op(dll,grid,1,ch_mode,y/scale_y,n,m)*keep/norm)
        parts=[b]
        if ftg_in:
            if y_ftg is None:raise ValueError("FTG 特征输入缺失")
            bf=np.einsum("bkn,knm->bkm",y_ftg/ftg_scale,ftg_G,optimize=True)*mask/ftg_col_norm
            parts.append(norm_feat(bf))
        constant=np.concatenate((coords,np.sin(np.pi*coords),keep[None]),0)
        if seismic is not None:constant=np.concatenate((constant,seismic),0)
        if plan.get("prior"):constant=np.concatenate((constant,(prior-center)/scale),0)
        parts.append(np.repeat(constant[None],len(b),0))
        return np.concatenate(parts,1).reshape(len(y),-1,*shape).astype("float32")
    real=feature(obs[None],ftg_obs[None] if ftg_in else None)
    meta=dict(cfg=cfg,geometry=hashlib.sha256(kernel.tobytes()+mask.tobytes()).hexdigest(),
              obsHash=hashlib.sha256(obs.tobytes()+mask.tobytes()).hexdigest(),
              priorHash=hashlib.sha256(prior.tobytes()).hexdigest() if plan.get("prior") else None,normalization=plan["norm"],scale=scale_y.tolist(),coordinates="N,E,z-up",field=job["field"],
              units=job["units"],crs=job["crs"],maskHash=hashlib.sha256(mask.tobytes()).hexdigest())
    if multi:
        observations = [obs, *extra]
        audit = line_partition(plan["lineSplit"], observations, mask, geometries)
        if job.get("lineGeometry"):
            for row,(grid,keep) in zip(audit,geometries):
                row.update(geometryHash=hashlib.sha256(grid.tobytes()+keep.tobytes()).hexdigest(),
                           top=float(grid[5]),activeCells=int(keep.sum()),
                           elevationRange=[float(grid[54::3].min()),float(grid[54::3].max())])
        meta["lineSplit"] = audit
        training = [i for i,r in enumerate(audit) if r["split"]=="train"]
        validation = [i for i,r in enumerate(audit) if r["split"]=="val"]
    if seismic is not None:
        meta["seismicHash"]=hashlib.sha256(seismic.tobytes()).hexdigest()
    if has_plugin:
        meta["layerPlugins"]=[n.get("plugin") for n in plan["nodes"] if n["kind"]=="custom"]
    if output_mode!="scalar":meta["outputMode"]=output_mode
    if output_mode=="interface":meta["contrast"]=contrast
    if output_mode=="mvi":meta.update(mviComponents=["mn","me","md"],mviUnits="A/m")
    if ftg_in:
        meta.update(ftgInput=True,ftgComponents=list(FTG_COMPONENTS),ftgUnits="E",
                    ftgObsHash=hashlib.sha256(ftg_obs.tobytes()).hexdigest(),
                    ftgSigma=[float(s) for s in ftg_sigma],ftgHash=hashlib.sha256(ftg_G.tobytes()).hexdigest(),
                    ftgConvention="N,E,Down")
    if has_fix:meta["constraintsHash"]=constraints_hash
    if hetero:meta["heteroscedastic"]=True
    uncertainty=None
    aleatoric=None
    iface_depth=None
    calibration=None
    history=[]
    previews={}
    meta["architecture"]=[{k:v for k,v in node.items() if k in ("kind","linear","branch","width","drop","kernel","inputs","id")} for node in plan["nodes"]]
    indices={node["id"]:i for i,node in enumerate(plan["nodes"])}
    for node in meta["architecture"]:
        del node["id"]
        node["inputs"]=[indices[k] for k in node["inputs"]]
    root_model=root/"network.onnx"
    cal_file=root/"calibration.json"
    if job["action"]=="onnx":
        import onnxruntime as ort
        session=ort.InferenceSession(str(root_model),providers=["CPUExecutionProvider"])
        manifest=json.loads(session.get_modelmeta().custom_metadata_map["geomodel"])
        if manifest!=meta:
            raise ValueError("ONNX 工区几何、物性、坐标、约束或输出模式与当前方案不同，请核对模型")
        raw_pred=session.run(None,{session.get_inputs()[0].name:real})[0]
        prediction,iface_depth,aleatoric=decode_np(raw_pred)
        if hetero and cal_file.is_file():
            try:calibration=json.loads(cal_file.read_text(encoding="utf-8"))
            except Exception:calibration=None
        epoch=0
    else:
        import torch
        # Vary initialization and stochastic layers while keeping synthetic samples fixed.
        seed = plan.get("seed", 2718)
        torch.manual_seed(seed)
        torch.set_num_threads(min(6,os.cpu_count() or 1))
        device=torch.device("cuda" if torch.cuda.is_available() else "cpu")
        dev_free_mib=None
        if device.type=="cuda":
            try:dev_free_mib=round(torch.cuda.mem_get_info()[0]/1048576,1)
            except Exception:dev_free_mib=None
        budget=memory_budget(plan,len(shape),m,n,len(channels),sample_count,
                             ram_info["freeMiB"] if ram_info else None,dev_free_mib,device.type=="cuda",matrix_free=use_mf)
        emit("budget",**budget)
        NativeForward=make_native_forward_fn(torch) if (use_mf or job.get("lineGeometry")) and output_mode!="mvi" else None
        NativeMviForward=make_native_mvi_forward_fn(torch) if (use_mf and output_mode=="mvi") else None
        use_amp=(device.type=="cuda" and bool(plan.get("amp",False)))
        scaler=None
        if use_amp:
            scaler=(torch.amp.GradScaler("cuda",init_scale=1024.) if hasattr(torch.amp,"GradScaler")
                    else torch.cuda.amp.GradScaler(init_scale=1024.))
        if device.type=="cuda":
            torch.cuda.reset_peak_memory_stats()
        if plan.get("amp") and not use_amp:
            emit("status",text="CUDA 不可用，本次使用 CPU FP32")
        def tensor(x):
            return torch.as_tensor(x,device=device,dtype=torch.float32)
        net=network(plan,len(shape),real.shape[1],head_out,raw_head=(hetero or output_mode=="interface")).to(device)
        custom_loss=trusted_class(plan["customLoss"], "loss")().to(device) if plan.get("customLoss") else None
        params=sum(p.numel() for p in net.parameters())
        emit("status",text=f"{device}　{params} 个参数　生成样本")
        opt_name=plan.get("optimizer","adamw")
        opt=make_optimizer(torch, net.parameters(), opt_name, plan["lr"])
        sched_name=plan.get("scheduler","none")
        sched=None
        patience=int(plan.get("patience",0))
        best_val=math.inf;best_state=None;bad_epochs=0
        checkpoint=root/"weights.pt"
        recovery=root/"interrupted.pt"
        cancel=root/"cancel.flag"
        recovering=job["action"]=="resume" and recovery.is_file() and (
            not checkpoint.is_file() or recovery.stat().st_mtime_ns>checkpoint.stat().st_mtime_ns)
        accumulation=plan.get("accumulate",1)
        resume_config=dict(optimizer=opt_name,scheduler=sched_name,patience=patience,
                           samples=plan["samples"],noise=plan["noise"],amp=use_amp,
                           physics=plan["physics"],smooth=plan["smooth"],cross=plan["cross"],
                           pinn=bool(plan.get("pinn")))
        if seed != 2718:resume_config["seed"] = seed
        if accumulation!=1:resume_config["accumulate"]=accumulation
        if custom_loss is not None:
            resume_config.update(customLoss=plan["customLoss"])
        if plan.get("dataLoss", "mse") != "mse":
            resume_config.update(dataLoss=plan["dataLoss"], lossScale=plan.get("lossScale", 1))
        state={}
        epoch=0
        origin=None
        if job["action"] in ("resume","infer","tune","export"):
            start_path=checkpoint
            if job["action"] in ("resume","tune"):
                start_path,origin=training_start(root,job["action"],recovering,job.get("replayStart"))
                recovering=origin["kind"]=="interrupted"
            state=torch.load(start_path,weights_only=True,map_location="cpu")
            if origin:
                origin["epoch"]=state["epoch"]
            if job["action"]=="tune" and state["meta"].get("lineSplit"):
                raise ValueError("跨线模型不支持单线微调，请保留训练划分并续训")
            if job["action"]!="tune" and state["meta"]!=meta:
                raise ValueError("检查点与当前数据不一致")
            if state["meta"]["architecture"]!=meta["architecture"]:
                raise ValueError("网络结构与检查点不一致，请恢复原结构")
            if state["meta"]["units"]!=meta["units"]:
                raise ValueError("迁移前请匹配输入通道和物性单位")
            net.load_state_dict(state["model"])
            if job["action"] in ("infer","export","resume"):
                best_epoch=state.get("bestEpoch") or 0
                best_val=state.get("bestVal",math.inf)
            if job["action"]=="resume":
                if state.get("training", {}).get("seed", 2718) != seed:
                    raise ValueError("续训随机种子与检查点不一致，请恢复训练时的种子")
                if state.get("training",resume_config)!=resume_config:
                    raise ValueError("续训需保持优化器、调度、精度、正则与样本设置一致")
                if state.get("lastModel") is not None:
                    net.load_state_dict(state["lastModel"])
                opt.load_state_dict(state["optimizer"])
                if scaler is not None and state.get("scaler"):
                    scaler.load_state_dict(state["scaler"])
                if patience and state.get("bestState") is not None:
                    best_state=state["bestState"]
                    best_val=state["bestVal"]
                    best_epoch=state["bestEpoch"]
                    bad_epochs=state["badEpochs"] if recovering else 0
            epoch=state["epoch"]
            if job["action"]!="tune":history=state.get("history",[])
            if job["action"]=="resume" and "rng" in state:
                torch.set_rng_state(state["rng"].cpu())
                if device.type=="cuda" and "cuda_rng" in state:torch.cuda.set_rng_state(state["cuda_rng"].cpu())
        size=0 if multi or job["action"] in ("infer","export") else int(plan["samples"])
        train=int(size*.75)
        if output_mode=="interface":
            col_coords=np.indices(col_shape).reshape(len(col_shape),-1)/np.maximum(1,np.array(col_shape)[:,None]-1)*2-1
            y=np.empty((size,1,n_cols),np.float32)
            syn_vox=np.empty((size,1,m),np.float64)
            for i in range(size):
                surf=np.full((1,n_cols),0.5)
                for _ in range(2):
                    c=rng.uniform(-.8,.8,(len(col_shape),1))
                    c[-1]=rng.uniform(-.85,.1) if i<train else rng.uniform(.35,.85)
                    r=rng.uniform(.18,.45,(len(col_shape),1))
                    surf+=rng.uniform(-.28,.28)*np.exp(-.5*(((col_coords-c)/r)**2).sum(0))
                z_rel=np.clip(surf,0.12,0.88).astype(np.float32)
                y[i]=z_rel
                syn_vox[i]=iface_to_voxels_np(z_rel[None])[0]
            synthetic=np.concatenate([fwd_np(syn_vox[s:s+16]) for s in range(0,size,16)],axis=0) if size else np.empty((0,len(ids),n),np.float64)
            syn_ftg=np.einsum("bm,knm->bkn",syn_vox[:,0,:],ftg_G,optimize=True) if (ftg_in and size) else None
        else:
            y=np.empty((size,out_ch,m),np.float32)
            for i in range(size):
                targets=np.zeros((out_ch,m))
                for _ in range(2):
                    c=rng.uniform(-.8,.8,(len(shape),1))
                    c[-1]=rng.uniform(-.85,.1) if i<train else rng.uniform(.35,.85)
                    r=rng.uniform(.12,.42,(len(shape),1))
                    targets+=rng.uniform(-.9,.9,(out_ch,1))*np.exp(-.5*(((coords-c)/r)**2).sum(0))
                y[i]=np.clip(targets,-1,1)*mask
            syn_phys=(y*scale+center)*mask if size else np.empty((0,out_ch,m),np.float64)
            if has_fix and size:
                syn_phys=syn_phys*(1.0-fix_mask)+fix_vals*fix_mask
                y=((syn_phys-center)/scale*mask).astype(np.float32)
            syn_n=1 if output_mode=="mvi" else len(ids)
            synthetic=np.concatenate([fwd_np(syn_phys[s:s+16]) for s in range(0,size,16)],axis=0) if size else np.empty((0,syn_n,n),np.float64)
            syn_ftg=np.einsum("bm,knm->bkn",syn_phys[:,0,:],ftg_G,optimize=True) if (ftg_in and size) else None
        synthetic+=rng.normal(size=synthetic.shape)*synthetic.std(-1,keepdims=True)*plan["noise"]
        if ftg_in and syn_ftg is not None:
            syn_ftg+=rng.normal(size=syn_ftg.shape)*np.maximum(syn_ftg.std(-1,keepdims=True),ftg_sigma[:,None]*0.01)*plan["noise"]
        if job["action"]=="samples":
            save_kw=dict(observations=synthetic,models=(y if output_mode=="interface" else (y*scale+center)*mask),air=1-mask,
                         stations=kernel[52:].reshape(-1,3),split=train,meta=json.dumps(meta))
            if ftg_in and syn_ftg is not None:save_kw["ftg"]=syn_ftg
            with (root/"samples.gmdata").open("wb") as f:
                np.savez_compressed(f,**save_kw)
            emit("samples",size=size);return
        if size:x=tensor(feature(synthetic,syn_ftg));y_t=tensor(y)
        real_t=tensor(real)
        if multi:
            # Test lines enter the network only after checkpoint selection.
            line_features = {i: feature(observations[i][None],line=i) for i in training + validation}
            line_steps = len(training) * accumulation
        else:
            line_steps = accumulation
        matrices=None if (use_mf or output_mode=="mvi") else tensor(G)
        matrices_mvi=None if (use_mf or output_mode!="mvi") else tensor(G_mvi)
        ftg_G_t=tensor(ftg_G) if ftg_in else None
        ftg_obs_t=tensor(ftg_obs) if ftg_in else None
        ftg_sigma_t=tensor(ftg_sigma)[:,None] if ftg_in else None
        active=tensor(mask)
        fix_mask_t=tensor(fix_mask)
        fix_vals_t=tensor(fix_vals)
        scale_t=tensor(scale);center_t=tensor(center);scale_y_t=tensor(scale_y);obs_t=tensor(obs)
        z_cell_t=tensor(z_cell_np)
        data_mask_t=1.0 if output_mode=="interface" else active*(1.0-fix_mask_t)
        def split_head_t(raw_out):
            if output_mode=="interface":
                mu=torch.sigmoid(raw_out[:,:1].mean(dim=2).reshape(raw_out.shape[0],1,n_cols))
                lv=raw_out[:,1:2].mean(dim=2).reshape(raw_out.shape[0],1,n_cols).clamp(-8.0,2.0) if hetero else None
            else:
                mu=torch.tanh(raw_out[:,:out_ch].flatten(2))
                lv=raw_out[:,out_ch:].flatten(2).clamp(-8.0,2.0) if hetero else None
            return mu,lv
        epochs=5 if job["action"]=="trial" else 0 if job["action"] in ("infer","export") else int(plan["epochs"])
        if sched_name=="cosine" and epochs>0:
            sched=torch.optim.lr_scheduler.CosineAnnealingLR(opt,T_max=max(1,epochs))
        elif sched_name=="step" and epochs>0:
            sched=torch.optim.lr_scheduler.StepLR(opt,step_size=10,gamma=0.5)
        elif sched_name=="exponential" and epochs>0:
            sched=torch.optim.lr_scheduler.ExponentialLR(opt,gamma=0.95)
        elif sched_name=="warmup" and epochs>0:
            sched=torch.optim.lr_scheduler.LinearLR(opt,start_factor=.1,total_iters=5)
        elif sched_name=="restart" and epochs>0:
            sched=torch.optim.lr_scheduler.CosineAnnealingWarmRestarts(opt,T_0=10)
        elif sched_name=="plateau" and epochs>0:
            sched=torch.optim.lr_scheduler.ReduceLROnPlateau(opt,patience=max(1,patience//2 if patience else 5),factor=0.5)
        if job["action"]=="resume" and sched and state.get("schedule"):
            sched.load_state_dict(state["schedule"])
            for group, saved in zip(opt.param_groups,state["optimizer"]["param_groups"]):
                group["lr"]=saved["lr"]
        physics_only=plan.get("pinn") or job["action"]=="tune" or (recovering and state.get("tuning",False))

        def save_progress(path, last_model=None):
            # Replace only after a complete write. Never overwrite the last finished
            # model with a partial training run, even when the worker is killed.
            snapshot=dict(model=net.state_dict(),lastModel=last_model,optimizer=opt.state_dict(),
                          epoch=epoch,meta=meta,history=history,rng=torch.get_rng_state(),
                          training=resume_config,tuning=bool(physics_only),
                          schedule=sched.state_dict() if sched else None,
                          scaler=scaler.state_dict() if scaler else None,
                          bestState=best_state,bestVal=best_val,bestEpoch=best_epoch or None,badEpochs=bad_epochs,
                          loadedEpoch=best_epoch if last_model is not None else epoch)
            if device.type=="cuda":
                snapshot["cuda_rng"]=torch.cuda.get_rng_state()
            temp=root/"pending.pt"
            torch.save(snapshot,temp)
            temp.replace(path)

        if recovering:
            emit("status",text=f"已恢复第 {epoch} 轮检查点，将继续训练 {epochs} 轮")
        if physics_only and plan["physics"]<=0:raise ValueError("无标签反演需要正物理权重")
        it=overflow_retries=0
        while it<epochs:
            if cancel.exists():
                if it>0:save_progress(recovery)
                emit("cancelled",epoch=epoch,message=f"已停止，保留第 {epoch} 轮检查点" if epoch else "已停止，尚无完整训练轮次")
                return
            net.train()
            opt.zero_grad()
            if use_amp:
                batch_rng=torch.cuda.get_rng_state()
            totals=torch.zeros(5,dtype=torch.float64,device=device)
            for micro in range(line_steps):
                grid,keep=kernel,mask
                active_line=active
                if multi:
                    line_idx = training[micro % len(training)]
                    grid,keep=geometries[line_idx]
                    if grid is not kernel:
                        active_line=tensor(keep)
                    input_t = tensor(line_features[line_idx])
                    target_t = tensor(observations[line_idx])
                else:
                    batch=torch.randint(train,(min(train,8),),device=device)
                    input_t, target_t = real_t, obs_t
                with torch.amp.autocast(device_type=device.type,enabled=use_amp):
                    raw_model=net(input_t)
                    raw_data=net(x[batch]) if not physics_only else None
                with torch.amp.autocast(device_type=device.type,enabled=False):
                    mu_r,_=split_head_t(raw_model.float())
                    if output_mode=="interface":
                        z_surf=top_val-mu_r.reshape(1,1,1,*col_shape)*depth
                        result=(contrast*torch.sigmoid((z_surf-z_cell_t)/soft_w)).reshape(1,m)*active
                        reg_field=mu_r.reshape(1,*col_shape)
                    else:
                        model=mu_r.reshape(out_ch,m)
                        result=(model*scale_t+center_t)*active_line
                        if has_fix:result=result*(1.0-fix_mask_t)+fix_vals_t*fix_mask_t
                        reg_field=((result-center_t)/scale_t*active_line).reshape(out_ch,*shape)
                    if output_mode=="mvi":
                        if use_mf:forward=NativeMviForward.apply(result,mvi_kernels,mask,dll,n,m)
                        else:forward=torch.einsum("cm,cnm->n",result,matrices_mvi).unsqueeze(0)
                    elif use_mf or grid is not kernel:
                        forward=NativeForward.apply(result,grid,keep,dll,ch_mode,n,m)
                    else:
                        forward=torch.einsum("cm,cnm->cn",result,matrices)
                    physics=(((forward-target_t)/scale_y_t)**2).mean()
                    if ftg_in:
                        ftg_pred_t=torch.einsum("m,knm->kn",result[0],ftg_G_t)
                        physics=physics+(((ftg_pred_t-ftg_obs_t)/ftg_sigma_t)**2).mean()
                    if physics_only:
                        data=physics*0
                    else:
                        mu_d,lv_d=split_head_t(raw_data.float())
                        if hetero:
                            sq=(mu_d-y_t[batch]).square()
                            elem=0.5*(torch.exp(-lv_d)*sq+lv_d)
                        else:
                            elem=pointwise_loss(torch, mu_d, y_t[batch], plan)
                        if custom_loss is not None:
                            weight=torch.ones_like(mu_d)*data_mask_t
                            data=custom_loss(mu_d,y_t[batch],weight)
                            if data.ndim!=0:
                                raise ValueError("自定义损失必须返回标量")
                        elif output_mode=="interface":
                            data=elem.mean()
                        else:
                            data=(elem*data_mask_t).sum()/torch.clamp(data_mask_t.sum()*len(batch),min=1.0)
                    reg_dims=tuple(range(1,reg_field.ndim))
                    grads=torch.gradient(reg_field,dim=reg_dims)
                    smooth=sum(v.square().mean() for v in grads)
                    cross=sum((a[0]*b[1]-a[1]*b[0]).square().mean() for i,a in enumerate(grads) for b in grads[i+1:]) if (output_mode=="scalar" and out_ch==2) else smooth*0
                    loss=data+physics*plan["physics"]+smooth*plan["smooth"]+cross*plan["cross"]
                if not torch.isfinite(loss):raise ValueError("损失发散，请降低学习率")
                totals+=torch.stack([v.detach().double().reshape(()) for v in (loss,data,physics,smooth,cross)])
                objective=loss/line_steps
                if scaler is not None and use_amp:
                    scaler.scale(objective).backward()
                else:
                    objective.backward()
            loss,data,physics,smooth,cross=totals/line_steps
            if scaler is not None and use_amp:
                scaler.unscale_(opt)
                torch.nn.utils.clip_grad_norm_(net.parameters(),1.)
                old_scale=scaler.get_scale()
                scaler.step(opt)
                scaler.update()
                if scaler.get_scale()<old_scale:
                    # A skipped update must not consume a step or anneal the LR.
                    overflow_retries+=1
                    if overflow_retries>24:
                        raise ValueError("混合精度梯度连续溢出，请降低学习率或关闭 AMP")
                    torch.cuda.set_rng_state(batch_rng)
                    emit("status",text="梯度溢出，已自动降尺度重试")
                    continue
                overflow_retries=0
            else:
                torch.nn.utils.clip_grad_norm_(net.parameters(),1.)
                opt.step()
            epoch+=1
            it+=1
            net.eval()
            with torch.no_grad():
                val_n=max(0,size-train)
                if multi:
                    val_n = len(validation)
                    losses = []
                    for i in validation:
                        model = decode_np(net(tensor(line_features[i])).cpu().numpy(),line=i)[0]
                        residual = line_forward(model,i) - observations[i]
                        losses.append(float(np.mean((residual / scale_y)**2)))
                    val_f = sum(losses) / val_n
                    if not math.isfinite(val_f):
                        raise ValueError("跨线验证损失非有限数")
                elif val_n:
                    val_sum=0.0;denom_sum=0.0
                    for s in range(train,size,16):
                        mv,_=split_head_t(net(x[s:s+16]).float())
                        sq=(mv-y_t[s:s+16]).square()
                        if output_mode=="interface":
                            val_sum+=float(sq.sum().item());denom_sum+=sq.numel()
                        else:
                            val_sum+=float((sq*data_mask_t).sum().item())
                            denom_sum+=float(data_mask_t.sum().item())*mv.shape[0]
                    val_f=val_sum/max(1.0,denom_sum)
                else:
                    val_f=0.0
            step_lr=float(opt.param_groups[0]["lr"])
            history.append(loss.item())
            if sched is not None:
                if sched_name=="plateau":sched.step(val_f if val_n else loss.item())
                else:sched.step()
            cur_lr=float(opt.param_groups[0]["lr"])
            if val_n and not patience and val_f<best_val:
                best_val=val_f
                best_epoch=epoch
            if patience>0 and val_n:
                if val_f<best_val-1e-9:
                    best_val=val_f;best_epoch=epoch;bad_epochs=0
                    best_state={k:v.detach().cpu().clone() for k,v in net.state_dict().items()}
                else:
                    bad_epochs+=1
                    if bad_epochs>=patience:
                        stopped_early=True
                        emit("status",text=f"早停触发：第 {epoch} 步停止，将恢复第 {best_epoch} 步权重")
            stopping=cancel.exists()
            if stopping or it==1 or epoch%10==0:
                save_progress(recovery)
            emit("epoch",epoch=epoch,loss=loss.item(),data=data.item(),physics=physics.item(),smooth=smooth.item(),
                 cross=cross.item(),val=val_f if val_n else None,validationCount=val_n,stepLr=step_lr,lr=cur_lr,
                 weights={"data":0 if physics_only else 1,"physics":plan["physics"],"smooth":plan["smooth"],
                          "cross":plan["cross"] if output_mode=="scalar" and out_ch==2 else 0},
                 allocatedMiB=round(torch.cuda.memory_allocated()/1048576,1) if device.type=="cuda" else None,amp=use_amp,networkDtype=str(raw_model.dtype),physicsDtype=str(forward.dtype),
                 memory=round(torch.cuda.max_memory_allocated()/1048576,1) if device.type=="cuda" else 0,
                 cudaReserved=round(torch.cuda.max_memory_reserved()/1048576,1) if device.type=="cuda" else 0,
                 ramMiB=process_rss_mib())
            if stopping:
                emit("cancelled",epoch=epoch,message=f"已停止，第 {epoch} 步可续训")
                return
            if stopped_early:
                break
        last_model=None
        if best_state is not None:
            last_model={k:v.detach().cpu().clone() for k,v in net.state_dict().items()}
            net.load_state_dict(best_state)
        if epochs:
            save_progress(checkpoint,last_model)
            recovery.unlink(missing_ok=True)
        net.eval()
        with torch.no_grad(), prediction_precision(torch, device):
            net.capture=previews
            raw_real=net(real_t).cpu().numpy()
            net.capture=None
            prediction,iface_depth,aleatoric=decode_np(raw_real)
            if hetero and size>train:
                mu_list=[];sd_list=[]
                for s in range(train,size,16):
                    mv,lv=split_head_np(net(x[s:s+16]).cpu().numpy())
                    mu_list.append(mv);sd_list.append(np.exp(0.5*lv))
                cal_mu=np.concatenate(mu_list,axis=0)
                cal_sd=np.concatenate(sd_list,axis=0)
                cal_mask=None if output_mode=="interface" else (mask*(1.0-fix_mask))
                calibration=compute_calibration(y[train:size],cal_mu,cal_sd,cal_mask)
                if calibration is not None:
                    cal_file.write_text(json.dumps(calibration,ensure_ascii=False,indent=2),encoding="utf-8")
            elif hetero and cal_file.is_file():
                if job["action"] in ("train","trial","resume","tune"):
                    try:cal_file.unlink()
                    except OSError:pass
                    calibration=None
                else:
                    try:calibration=json.loads(cal_file.read_text(encoding="utf-8"))
                    except Exception:calibration=None
            if plan["mc"]>1:
                net.train()
                draws=np.stack([decode_np(net(real_t).cpu().numpy())[0] for _ in range(int(plan["mc"]))])
                uncertainty=draws.std(0)
                net.eval()
        if job["action"]=="export":
            import onnx
            torch.onnx.export(net,real_t,str(root_model),opset_version=17,dynamo=False,input_names=["features"],output_names=["properties"])
            model=onnx.load(root_model)
            onnx.helper.set_model_props(model,{"geomodel":json.dumps(meta)})
            onnx.checker.check_model(model)
            onnx.save(model,root_model)
    max_fix_err=fix_max_err(prediction)
    if has_fix and max_fix_err>1e-12:
        raise ValueError(f"钻孔硬约束校核失败：最大偏差 {max_fix_err:.3e}")
    predicted=fwd_np(prediction[None])[0]
    error=np.sqrt(((predicted-obs)**2).mean(1))
    if not np.isfinite(error).all():raise ValueError("预测出现无效值")
    ftg_pred=None;ftg_rms=None
    if ftg_in:
        ftg_pred=np.einsum("m,knm->kn",prediction[0],ftg_G,optimize=True)
        ftg_rms=np.sqrt(((ftg_pred-ftg_obs)**2).mean(1)).tolist()
    blocks=[prediction.flatten(),predicted.flatten()]
    offset=sum(map(len,blocks))
    mc_offset=None;aleatoric_offset=None;iface_offset=None;ftg_offset=None
    if uncertainty is not None:
        mc_offset=offset;blocks.append(uncertainty.flatten());offset+=uncertainty.size
    if aleatoric is not None:
        aleatoric_offset=offset;blocks.append(aleatoric.flatten());offset+=aleatoric.size
    if iface_depth is not None:
        iface_offset=offset;blocks.append(iface_depth.flatten());offset+=iface_depth.size
    if ftg_pred is not None:
        ftg_offset=offset;blocks.append(ftg_pred.flatten());offset+=ftg_pred.size
    with_batch=[]
    for i,sample in enumerate(extra,1):
        with torch.no_grad(), prediction_precision(torch, device):
            model=decode_np(net(tensor(feature(sample[None],line=i))).cpu().numpy(),line=i)[0]
        response=line_forward(model,i)
        if not np.isfinite(response).all():raise ValueError("批量预测异常")
        blocks.extend((model.flatten(),response.flatten()))
        offset+=model.size+response.size
        with_batch.append(np.sqrt(((response-sample)**2).mean(1)).tolist())
    slices={}
    mapped_previews=dict(previews)
    for orig_id,flat_id in preview_map.items():
        if flat_id in previews:
            mapped_previews[orig_id]=previews[flat_id]
    for key,value in mapped_previews.items():
        slices[key]=[offset,*value.shape]
        blocks.append(value.ravel())
        offset+=value.size
    np.concatenate(blocks).astype("<f8").tofile(root/"result.bin")
    final_loss=float(history[-1]) if history else None
    prev_stale=False
    if (root/"model_meta.json").is_file():
        try:prev_stale=bool(json.loads((root/"model_meta.json").read_text(encoding="utf-8")).get("onnxStale",False))
        except Exception:prev_stale=False
    is_weight_update=job["action"] in ("train","trial","resume","tune")
    # Report the validation optimum separately from the weights used for prediction.
    last_epoch=epoch if job["action"]!="onnx" else None
    loaded_epoch=last_epoch
    if job["action"] in ("infer","export"):
        loaded_epoch=state.get("loadedEpoch",best_epoch if state.get("lastModel") is not None else epoch)
    elif is_weight_update and best_state is not None:
        loaded_epoch=best_epoch
    training_seed = None
    if is_weight_update:
        training_seed = seed
    elif job["action"] in ("infer","export"):
        training_seed = state.get("training", {}).get("seed", 2718) if "training" in state else None
    model_meta=dict(trainingSeed=training_seed,
        schemaVersion=2, engineVersion="0.3.1-beta-dl",
        createdAt=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        action=job["action"], outputMode=output_mode, outputChannels=active_channels,
        ftgInput=ftg_in, heteroscedastic=hetero, normalization=plan["norm"],
        scale=scale_y.tolist(), units=job["units"], field=job["field"], crs=job["crs"], cfg=cfg,
        architecture=meta["architecture"],
        geometryHash=meta["geometry"], maskHash=meta["maskHash"],
        priorHash=meta.get("priorHash"), ftgHash=meta.get("ftgHash"),
        constraintsHash=meta.get("constraintsHash"),
        epoch=epoch, lastEpoch=last_epoch, loadedEpoch=loaded_epoch, bestEpoch=best_epoch or None, stoppedEarly=stopped_early,
        finalLoss=final_loss, obsRmse=error.tolist(),
        constraints=dict(count=int(fix_mask.sum()), deduplicated=dedup_count, maxError=max_fix_err),
        calibration=calibration,
        weightsSha256=file_sha256(root/"weights.pt"),
        onnxSha256=file_sha256(root_model) if job["action"] in ("export","onnx") else None,
        onnxStale=False if job["action"]=="export" else (bool(root_model.is_file()) if is_weight_update else prev_stale),
    )
    if is_weight_update:
        model_meta["startCheckpoint"]=origin
        model_meta["trainingRuntime"] = dict(
            python=sys.version.split()[0], numpy=np.__version__, torch=str(torch.__version__),
            device=str(device), gpu=torch.cuda.get_device_name(device) if device.type == "cuda" else None,
            cuda=torch.version.cuda, cudnn=torch.backends.cudnn.version() if device.type == "cuda" else None,
            threads=torch.get_num_threads(), amp=use_amp, matrixFree=use_mf,
            deterministic=torch.are_deterministic_algorithms_enabled(),
            engineSha256=file_sha256(__file__), fieldSha256=file_sha256(dll),
        )
    if multi:
        model_meta["lineMetrics"] = [dict(row, rmse=rmse) for row, rmse in zip(audit, [error.tolist(), *with_batch])]
        group_metrics = []
        for group in dict.fromkeys(row["groupId"] for row in audit):
            members = [r for r in model_meta["lineMetrics"] if r["groupId"] == group]
            pooled = np.sqrt(np.mean(np.square([r["rmse"] for r in members]), axis=0))
            group_metrics.append(dict(groupId=group, split=members[0]["split"], count=len(members), rmse=pooled.tolist()))
        model_meta["groupMetrics"] = group_metrics
        model_meta["validationMetric"] = "observation MSE normalized by primary training line RMS"
    if job["action"] in ("train","trial","resume","tune") and not hetero and cal_file.is_file():
        try:cal_file.unlink()
        except OSError:pass
    if job["action"]!="onnx":
        (root/"model_meta.json").write_text(json.dumps(model_meta, ensure_ascii=False, indent=2), encoding="utf-8")
    elif (root/"model_meta.json").is_file():
        try:
            saved_mm=json.loads((root/"model_meta.json").read_text(encoding="utf-8"))
            saved_mm["onnxSha256"]=file_sha256(root_model)
            if saved_mm.get("onnxStale"):
                emit("status",text="提示：当前 ONNX 模型早于最新训练权重，请先重新导出以确保一致")
            model_meta=saved_mm
        except Exception:
            pass
    done_extra=dict(device=str(device) if job["action"]!="onnx" else "ONNX Runtime",outputMode=output_mode,outputChannels=active_channels,hasHetero=hetero,
                    ftgInput=ftg_in,constraints=dict(count=int(fix_mask.sum()),deduplicated=dedup_count,maxError=max_fix_err),
                    modelMeta=model_meta)
    if mc_offset is not None:done_extra["mcOffset"]=mc_offset
    if aleatoric_offset is not None:
        done_extra["aleatoricOffset"]=aleatoric_offset
        done_extra["aleatoricShape"]=list(aleatoric.shape)
    if iface_offset is not None:
        done_extra["interfaceOffset"]=iface_offset
        done_extra["interfaceShape"]=list(col_shape)
    if ftg_offset is not None:
        done_extra["ftgOffset"]=ftg_offset
        done_extra["ftgRms"]=ftg_rms
    if calibration is not None:
        done_extra["calibration"]=calibration
    emit("done",trainingSeed=training_seed,batch=with_batch,epoch=epoch,slices=slices,history=history[-5000:],seconds=time.monotonic()-start,
         errors=error.tolist(),uncertainty=uncertainty is not None,
         stoppedEarly=stopped_early,bestEpoch=best_epoch or None,lastEpoch=last_epoch,loadedEpoch=loaded_epoch,**done_extra)


if __name__=="__main__":
    try:
        if len(sys.argv)>1 and sys.argv[1]=="--probe":
            pkg_dir=sys.argv[2] if len(sys.argv)>2 else ""
            if pkg_dir and Path(pkg_dir).is_dir():sys.path.append(pkg_dir)
            probe_env(pkg_dir)
            sys.exit(0)
        if len(sys.argv)>3:sys.path.append(sys.argv[3])
        directory=Path(sys.argv[1])
        run(json.loads(sys.stdin.readline()),directory,Path(sys.argv[2]))
    except FileNotFoundError:
        emit("error",message="未找到检查点或模型，请先训练或导入模型")
        sys.exit(1)
    except ModuleNotFoundError as exc:
        emit("error",message="当前 Python 环境缺少依赖 "+str(exc.name)+"，请查看 README")
        sys.exit(1)
    except Exception as exc:
        emit("error",message=str(exc)[:380])
        sys.exit(1)
