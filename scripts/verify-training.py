"""Exercise real CUDA AMP, physical precision, cancellation and exact continuation."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from unittest.mock import patch

import numpy as np
import torch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
import dl_engine as dl

DLL = ROOT / "sdk" / "field.dll"


def training_input(folder):
    code = "const self={};\n" + (ROOT / "src/solver.js").read_text(encoding="utf8") + """
    const unit=edgesFor({points:[[0,-5],[5,-5],[5,0],[0,0]],rho:1,M:1},[50,-2,52000,0],"M");
    console.log(JSON.stringify([16,8,8,0,0,0,5,5,5,unit.magnet,0,0,...unit.edges.flatMap(Object.values)]));"""
    header = json.loads(subprocess.check_output(["node", "-e", code]))
    kernel = np.r_[header, np.array([[x*5, y*5, 5] for x in range(16) for y in range(8)]).ravel()]
    matrix = dl.sensitivity(DLL, kernel, 128, 1024)
    obs = matrix[:, :, 534]*np.array([[200], [.05]])
    np.r_[kernel, obs.ravel(), np.ones(1024), np.zeros(2048)].astype("<f8").tofile(folder / "input.bin")
    return matrix


def train(folder, matrix, amp=True, stop=None, action="train", epochs=8, seed=2718, replay=None):
    nodes = [dict(kind=k, id=str(i), inputs=[str(i-1)] if i else [])
             for i, k in enumerate(["input", "features", "unet", "dropout", "head", "loss", "train"])]
    plan = dict(seed=seed, nodes=nodes, target="both", epochs=epochs, samples=12, lr=.001, noise=.02, physics=.1,
                smooth=.01, cross=.1, mc=1, norm="zscore", scheduler="cosine", amp=amp)
    cfg = dict(nx=16, ny=8, nz=8, channels=["grav", "mag"], limits=dict(grav=[-800, 800], mag=[-.2, .2]))
    job = dict(plan=plan, cfg=cfg, n=128, field=[50, -2, 52000, 0], units=["mGal", "nT"], crs="local", action=action)
    if replay is not None:
        job["replayStart"] = replay
    events = []
    flag = folder / "cancel.flag"
    flag.unlink(missing_ok=True)

    def collect(event, **data):
        events.append((event, data))
        if event == "epoch":
            if data["physicsDtype"] != "torch.float32" or data["amp"] != amp or not data["memory"]:
                raise AssertionError(data)
            if stop == data["epoch"]:
                flag.touch()

    precisions = set()

    def record(module, inputs, output):
        if isinstance(module, torch.nn.Conv3d) and module.training:
            precisions.add(output.dtype)

    hook = torch.nn.modules.module.register_module_forward_hook(record)
    try:
        with patch.object(dl, "emit", collect):
            dl.run(job, folder, DLL)
    finally:
        hook.remove()
    if (torch.float16 if amp else torch.float32) not in precisions:
        raise AssertionError(precisions)
    event, result = events[-1]
    if stop is not None:
        if event != "cancelled" or result["epoch"] != stop or not (folder/"interrupted.pt").exists():
            raise AssertionError(events[-1])
        print(event, result["epoch"])
        return
    if event != "done" or result["epoch"] != 8 or (folder/"interrupted.pt").exists():
        raise AssertionError(events[-1])
    if result["trainingSeed"] != seed or json.loads((folder/"model_meta.json").read_text(encoding="utf8"))["trainingSeed"] != seed:
        raise AssertionError("Training seed not recorded")
    if result["lastEpoch"] != 8 or result["loadedEpoch"] != 8:
        raise AssertionError("The non-early-stopping run must use the last update")
    if action == "train":
        best = min((v for e, v in events if e == "epoch"), key=lambda v: v["val"])
        if result["bestEpoch"] != best["epoch"]:
            raise AssertionError("Reported best step differs from validation history")
    stats = next(v for e, v in reversed(events) if e == "epoch")
    values = np.fromfile(folder/"result.bin", "<f8")
    if not np.isfinite(values).all():
        raise AssertionError("Non-finite result")
    model = values[:2048].reshape(2, -1)
    np.testing.assert_allclose(np.einsum("cnm,cm->cn", matrix, model),
                               values[2048:2304].reshape(2, -1), rtol=1e-6, atol=1e-6)
    print(action, "AMP" if amp else "FP32", result["seconds"], "seconds", stats["memory"], "MiB",
          precisions, stats["physicsDtype"], result["errors"], flush=True)
    return model.copy()


def main():
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA-enabled PyTorch and a visible GPU are required.")
    print(torch.__version__, torch.cuda.get_device_name(), torch.cuda.mem_get_info(), flush=True)
    torch.backends.cudnn.deterministic = True
    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        matrix = training_input(folder)
        fp32 = train(folder, matrix, amp=False)
        mixed = train(folder, matrix)
        other = train(folder, matrix, seed=42)
        if np.allclose(mixed, other):
            raise AssertionError("Changing initialization seed had no effect")
        np.testing.assert_allclose(train(folder, matrix, seed=42), other, rtol=1e-5, atol=1e-6)
        print("PASS distinct initializations and repeated seed", flush=True)
        before = (folder/"weights.pt").read_bytes()
        train(folder, matrix, stop=3)
        if before != (folder/"weights.pt").read_bytes():
            raise AssertionError("Cancellation corrupted the finished model")
        try:
            train(folder, matrix, action="resume", epochs=5, seed=42)
        except ValueError as exc:
            if "种子" not in str(exc):
                raise
        else:
            raise AssertionError("Changed seed accepted on resume")
        resumed = train(folder, matrix, action="resume", epochs=5)
        np.testing.assert_allclose(mixed, resumed, rtol=1e-5, atol=1e-6)
        start = json.loads((folder / "model_meta.json").read_text(encoding="utf8"))["startCheckpoint"]
        if start["kind"] != "interrupted" or start["epoch"] != 3:
            raise AssertionError("Resume did not record the interrupted checkpoint")
        replayed = train(folder, matrix, action="resume", epochs=5, replay=start)
        np.testing.assert_allclose(resumed, replayed, rtol=1e-5, atol=1e-6)
        print("PASS interrupted checkpoint replay after working weights advanced", flush=True)
        relative = np.linalg.norm(fp32-mixed, axis=1)/np.maximum(np.linalg.norm(fp32, axis=1), 1e-12)
        print("relative L2 per channel", relative, "resume max abs", abs(resumed-mixed).max())
        if np.any(relative > .05):
            raise AssertionError("AMP changed synthetic model by more than 5%")


if __name__ == "__main__":
    main()
