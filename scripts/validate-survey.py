"""Run local holdouts against the distributed GravWeave gridding engine.

Use the original CC BY archives from Fatiando a Terra (no downloads).
Osborne: Geoscience Australia P1029, https://doi.org/10.5281/zenodo.5882209
Bushveld: NOAA NCEI and ETOPO1, https://doi.org/10.5281/zenodo.6511942
Strictly a spatial reconstruction benchmark, not a geological ground truth.
"""
import argparse
import hashlib
import json
import lzma
from pathlib import Path
import subprocess
import sys

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sdk"))
from geomodel import workflow

ARCHIVES = {
    "osborne-magnetic": "12d4fc2c98c71a71ab5bbe5d9a82dd263bdbf30643ccf7832cbfec6249d40ded",
    "bushveld-gravity": "3fc1daf74a2fc3bcc3cf7f72a632518f8c6b6e306ce12fddf4055d7cb44945c8",
}


def read_data(folder, key):
    file = folder / (key + ".csv.xz")
    if hashlib.sha256(file.read_bytes()).hexdigest() != ARCHIVES[key]:
        raise ValueError(f"Unexpected archive version: {file}")
    with lzma.open(file) as data:
        next(data)
        if key.startswith("osborne"):
            lines = {str(k).encode() for k in (*range(5672, 5681), 5817, 5818)}
            return np.loadtxt((s for s in data if s.partition(b",")[0] in lines), delimiter=",")
        return np.loadtxt(data, delimiter=",")


def project(coords, zone):
    # Same proj4 package as the desktop, WGS84 -> southern UTM in metres.
    code = """const project=require('proj4')('WGS84', '+proj=utm +zone='+process.argv[1]+' +south +datum=WGS84 +units=m');
    console.log(JSON.stringify(JSON.parse(require('fs').readFileSync(0,'utf8')).map(p=>project.forward(p))));"""
    proc = subprocess.run(["node", "-e", code, str(zone)], cwd=ROOT, text=True, check=True,
                          input=json.dumps(coords.tolist()), stdout=subprocess.PIPE)
    return np.asarray(json.loads(proc.stdout))


def score(grid, train, test):
    u, v = (test[:, :2] - [grid["x0"], grid["y0"]]).T / np.array([[grid["dx"]], [grid["dy"]]])
    inside = (u >= 0) & (v >= 0) & (u <= grid["nx"] - 1) & (v <= grid["ny"] - 1)
    u, v = u[inside], v[inside]
    if len(u) < 10:
        raise ValueError("Too few interior validation points")
    x = np.minimum(u.astype(int), grid["nx"] - 2)
    y = np.minimum(v.astype(int), grid["ny"] - 2)
    a, b = u - x, v - y
    z = np.asarray(grid["values"]).reshape(grid["ny"], grid["nx"])
    pred = ((1-b) * ((1-a)*z[y, x] + a*z[y, x+1]) +
            b * ((1-a)*z[y+1, x] + a*z[y+1, x+1]))
    actual = test[inside, 2]
    residual = pred - actual
    i, j = actual.argmax(), pred.argmax()
    xy = test[inside, :2]
    # Compare maxima only among the same in-bounds holdout stations.
    runner_up = np.argsort(-pred, kind="stable")[1]
    return dict(count=len(actual), outside=len(test)-len(actual),
                rmse=np.sqrt(np.mean(residual**2)), mae=np.mean(abs(residual)),
                bias=np.mean(residual), meanBaseline=np.sqrt(np.mean((actual-train[:, 2].mean())**2)),
                observedMax=actual[i], predictedMax=pred[j], observedEN=xy[i].tolist(),
                predictedAtObservedMax=pred[i], observedAtPredictedMax=actual[j],
                predictedRunnerUpEN=xy[runner_up].tolist(), predictedPeakMargin=pred[j]-pred[runner_up],
                predictedEN=xy[j].tolist(), peakShiftMetres=np.linalg.norm(xy[i]-xy[j]))


def benchmark(train, groups, nx, ny):
    # Exclude coincident stations too. No selection based on the anomaly values.
    held = {tuple(s[:2]) for rows in groups.values() for s in rows}
    train = np.array([s for s in train if tuple(s[:2]) not in held])
    results = {"training": len(train)}
    for neighbors in (12, 24):
        grid = workflow("grid", train.tolist(), nx=nx, ny=ny, method="local",
                        neighbors=neighbors, power=2)
        results[str(neighbors)] = {key: score(grid, train, rows) for key, rows in groups.items()}
    return results


def run(folder):
    mag = read_data(folder, "osborne-magnetic")
    line = mag[:, 0]
    t = np.column_stack((project(mag[:, 1:3], 54), mag[:, -1]))
    gravity = read_data(folder, "bushveld-gravity")
    g = np.column_stack((project(gravity[:, :2], 35), gravity[:, -1]))
    band = abs(gravity[:, 1] + 25.6) < .04
    interior = (gravity[:, 0] >= 26) & (gravity[:, 0] <= 30.75)
    # Select ~10% of the remaining stations with a fixed seed independent of field.
    controls = (~band) & (np.random.default_rng(20261221).random(len(g)) < .1)
    return dict(
        osborne_nT_UTM54S=benchmark(t[(line < 5800) & (line != 5676)],
            {"line5676": t[line == 5676], "ties5817_5818": t[line >= 5800]}, 1025, 65),
        bushveld_mGal_UTM35S=benchmark(g[~(band | controls)],
            {"section": g[band & interior], "controls": g[controls]}, 257, 161))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="Directory containing both original .csv.xz files")
    report = run(parser.parse_args().folder)
    print(json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2))
    if any(metrics["rmse"] >= metrics["meanBaseline"] for survey in report.values()
           for k in ("12", "24") for metrics in survey[k].values()):
        raise SystemExit("At least one group did not improve over the training mean.")
