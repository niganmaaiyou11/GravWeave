"""Explicitly trusted extensions. No execution on metadata inspection."""
import hashlib
import json
import os
from pathlib import Path
import types
import re
import sys


def plugin_metadata(filename):
    """Resolve a local entry or distribution file without importing extension code."""
    from importlib.metadata import distribution, version, PackageNotFoundError
    from packaging.requirements import Requirement
    from packaging.version import Version

    manifest = Path(filename).resolve(strict=True)
    if manifest.stat().st_size > 32768:
        raise ValueError("插件清单超过 32 KiB")
    raw = manifest.read_bytes()
    data = json.loads(raw.decode("utf-8-sig"))
    if not isinstance(data, dict) or type(data.get("apiVersion")) is not int or data["apiVersion"] != 1:
        raise ValueError("需要 apiVersion 1 插件清单")
    for field in ("id","kind","name","author","license","entry","version","sha256","minAppVersion"):
        value = data.get(field)
        if not isinstance(value, str) or not 0 < len(value.strip()) <= 100 or not value.isprintable():
            raise ValueError("缺少或不合法的字段 " + field)
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_.-]*", data["id"]):
        raise ValueError("插件 ID 无效")
    if data["kind"] not in ("loss", "layer"):
        raise ValueError("只支持 layer 和 loss")
    for field in ("version","minAppVersion"):
        if not re.fullmatch(r"[0-9]+[.][0-9]+[.][0-9]+",data[field]):
            raise ValueError("需要三段式版本号 " + field)
    if Version(data["minAppVersion"]) > Version("0.2.4"):
        raise ValueError("插件要求更高版本的 GravWeave")
    for field in ("onnxSupported", "ampSupported", "deterministic"):
        if type(data.get(field)) is not bool:
            raise ValueError("缺少布尔字段 " + field)
    if data.get("parameters"):
        raise ValueError("本版请将构造参数默认值放入已审阅的 Python 入口")
    if not re.fullmatch(r"[A-Za-z_]\w*(?:[.][A-Za-z_]\w*)*:[A-Za-z_]\w*",data["entry"],re.ASCII):
        raise ValueError("入口应为 package.module:Class")
    module, entry = data["entry"].split(":")
    relative = module.replace(".", "/") + ".py"
    package = data.get("distribution")
    dependencies = data.get("dependencies")
    if not isinstance(dependencies,list) or not 1 <= len(dependencies) <= 16:
        raise ValueError("需要包含版本约束的 dependencies 列表")
    locked = {}
    for spec in dependencies:
        req = Requirement(spec)
        if req.url or req.marker or req.extras or not req.specifier:
            raise ValueError("仅支持带版本约束的本地依赖 " + spec)
        try:
            actual = version(req.name)
        except PackageNotFoundError:
            raise ValueError("缺少依赖 " + req.name) from None
        if actual not in req.specifier:
            raise ValueError(f"{spec} 与已安装版本 {actual} 不兼容")
        locked[req.name.lower()] = actual
    if "torch" not in locked:
        raise ValueError("dependencies 中必须包含 torch 版本范围")
    if package is not None:
        if not isinstance(package,str) or not re.fullmatch("[a-zA-Z0-9_.-]+",package) or package.lower() not in locked:
            raise ValueError("请在 dependencies 中声明安装包名称和版本")
        dist = distribution(package)
        if not any(p.as_posix()==relative for p in dist.files or []):
            raise ValueError("安装包中没有声明的模块入口")
        source = Path(dist.locate_file(relative)).resolve(strict=True)
    else:
        source = (manifest.parent/relative).resolve(strict=True)
        if manifest.parent not in source.parents:
            raise ValueError("入口超出清单目录")
    if source.stat().st_size>262144 or hashlib.sha256(source.read_bytes()).hexdigest()!=data["sha256"]:
        raise ValueError("入口源码 SHA-256 不匹配或文件过大")
    identity = hashlib.sha256(raw).hexdigest()
    return dict(key=identity, role=data["kind"], path=str(source), sourceHash=data["sha256"],
                label=data["name"], entry=entry, module=module, package=package, manifest=str(manifest),
                id=data["id"], version=data["version"], author=data["author"], license=data["license"],
                dependencies=locked, python=sys.version.split()[0])



def trusted_class(key, role):
    # Only the desktop host can supply session grants. Never read paths from plans.
    grants = json.loads(os.environ.get("GW_DL_GRANTS", "{}"))
    grant = grants.get(key)
    if not grant or grant["role"] != role:
        raise ValueError("未授权的插件，请在方案菜单中重新验证 " + str(key)[:12])
    if grant.get("manifest"):
        live = plugin_metadata(grant["manifest"])
        if live != grant or key != live["key"]:
            raise ValueError("插件清单、依赖或环境已改变，请重新验证")
    path = Path(grant["path"])
    if path.stat().st_size > 262144:
        raise ValueError("插件过大")
    source = path.read_bytes()
    if hashlib.sha256(source).hexdigest() != grant.get("sourceHash",key):
        raise ValueError("插件源码已变更，请重新授权 " + path.name)
    module = types.ModuleType("gw_extension_" + key)
    module.__file__ = str(path)
    if grant.get("package"):
        module.__package__ = grant["module"].rpartition(".")[0]
    exec(compile(source, str(path), "exec"), module.__dict__)
    return getattr(module, grant["entry"])


def check_torch_version(raw, cuda):
    from packaging.version import Version
    import warnings

    version = Version(raw)
    base = Version(version.base_version)
    if not Version("2.6") <= base < Version("3"):
        raise ValueError(f"插件需要 PyTorch >=2.6,<3，当前为 {version}")
    tested = {"2.6.0+cu124"} if cuda else {"2.6.0+cu124", "2.13.0+cpu"}
    if str(version) not in tested:
        device = "CUDA" if cuda else "CPU"
        warnings.warn(f"GW_TORCH_UNVERIFIED {version} {device} 未经完整回归，将继续张量验证",
                      RuntimeWarning, stacklevel=2)


def test_extension(key, role):
    import torch
    check_torch_version(torch.__version__, torch.cuda.is_available())
    factory = trusted_class(key, role)
    for device in (["cpu", "cuda"] if torch.cuda.is_available() else ["cpu"]):
        block = factory(8, 2) if role == "layer" else factory()
        if not isinstance(block, torch.nn.Module):
            raise TypeError("入口必须返回 torch.nn.Module")
        block = block.to(device)
        x = torch.linspace(-1, 1, 128, device=device).reshape(1, 8, 4, 4).requires_grad_()
        if role == "layer":
            y = block(x)
            if y.shape != x.shape:
                raise ValueError("层必须保持形状")
            loss = y.square().mean()
        else:
            if list(block.parameters()):
                raise ValueError("带权损失当前不支持可训练参数")
            mask = torch.ones_like(x)
            mask[..., 0] = 0
            loss = block(x, torch.zeros_like(x), mask)
        if loss.ndim != 0 or not torch.isfinite(loss):
            raise ValueError("损失必须为有限标量")
        loss.backward()
        if x.grad is None or not torch.isfinite(x.grad).all() or not x.grad.abs().sum():
            raise ValueError("梯度检查失败")
        if role == "loss" and x.grad[..., 0].abs().max() > 1e-7:
            raise ValueError("权重为零的单元不应产生监督梯度")
    print("GW_PLUGIN_OK")


if __name__ == "__main__":
    import sys
    if Path(sys.argv[0]).name == "dl_extensions.py":
        if sys.argv[1]=="--inspect":
            try:
                print(json.dumps(plugin_metadata(sys.argv[2])))
            except Exception as exc:
                print(str(exc), file=sys.stderr)
                sys.exit(2)
        else:
            test_extension(sys.argv[1], sys.argv[2])
