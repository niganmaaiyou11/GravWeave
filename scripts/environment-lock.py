"""Record and compare a metadata-only GravWeave training environment."""
import argparse
import hashlib
import importlib.metadata as metadata
import json
import platform
import sys
from pathlib import Path

from packaging.requirements import Requirement

ROOT = Path(__file__).resolve().parents[1]


def snapshot(plugins):
    sys.path.insert(0, str(ROOT / "src"))
    from dl_extensions import plugin_metadata

    packages = {}
    for line in (ROOT / "requirements.txt").read_text(encoding="utf-8-sig").splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        req = Requirement(line)
        try:
            installed = metadata.version(req.name)
        except metadata.PackageNotFoundError:
            installed = None
        packages[req.name] = {"version": installed, "constraint": str(req.specifier),
                              "compatible": bool(installed and installed in req.specifier)}
    entries = {}
    for path in plugins:
        item = plugin_metadata(path)
        name = item["id"] + "@" + item["version"]
        record = {k: item[k] for k in ("key", "role", "sourceHash", "dependencies")}
        if name in entries and entries[name] != record:
            raise ValueError("Conflicting contents for " + name)
        entries[name] = record
    # Only product sources are hashed. Never copy plugins, machine paths, data or checkpoints.
    engine = {p.name: hashlib.sha256(p.read_bytes().replace(b"\r\n", b"\n")).hexdigest()
              for p in sorted((ROOT / "src").glob("dl_*.py"))}
    return {"schema": 1, "application": json.loads((ROOT / "package.json").read_text())["version"],
            "python": platform.python_version(), "architecture": platform.machine(),
            "os": platform.system(), "packages": packages, "plugins": entries, "engine": engine}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["record", "check"])
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--plugin", action="append", default=[], type=Path)
    parser.add_argument("--training-only", action="store_true", help="Omit optional ONNX packages for PyTorch-only experiments")
    args = parser.parse_args()
    now = snapshot(args.plugin)
    now["trainingOnly"] = args.training_only
    if args.training_only:
        now["packages"] = {k:v for k,v in now["packages"].items() if k in ("numpy","torch","packaging")}
    if args.mode == "record":
        with args.manifest.open("x", encoding="utf-8") as out:
            json.dump(now, out, sort_keys=True, indent=2)
        print("Recorded environment. Missing or incompatible packages:",
              [k for k,v in now["packages"].items() if not v["compatible"]])
        return
    old = json.loads(args.manifest.read_text(encoding="utf-8-sig"))
    diff = [key for key in now if old.get(key) != now[key]]
    if diff:
        raise SystemExit("Different environment: " + ", ".join(diff))
    missing = [k for k,v in now["packages"].items() if not v["compatible"]]
    if missing:
        raise SystemExit("Matching environment but missing or incompatible: " + ", ".join(missing))
    print("Environment and plugin identities match.")


if __name__ == "__main__":
    main()
