"""Independent scalar and tensor oracles. Generates geometry in memory only."""
import argparse
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from sdk.geomodel import forward, poly_forward

G = 6.67430e-11
RADIUS, DENSITY = 12.0, 470.0
FIELD = (48.0, -12.0, 52000.0, 0.0)
MAG = (0.17, -0.13, -0.28)  # east, north, up
UNITS = ("mGal", "nT", "E", "E", "E", "E", "E", "E")
STATIONS = [(9, -7, 45), (-16, 20, 32), (27, 12, 49), (-6, -15, 34)]


def require(condition, message):
    if not condition:
        raise ArithmeticError(message)


def sphere_mesh(order):
    vertices = [(RADIUS * math.cos(i * math.pi / 2),
                 RADIUS * math.sin(i * math.pi / 2), 0.) for i in range(4)]
    vertices.extend([(0., 0., RADIUS), (0., 0., -RADIUS)])
    faces = [(i, (i+1) % 4, 4) for i in range(4)]
    faces += [((i+1) % 4, i, 5) for i in range(4)]
    cache = {}

    def mid(i, j):
        key = min(i, j), max(i, j)
        if key not in cache:
            v = [a+b for a, b in zip(vertices[i], vertices[j])]
            cache[key] = len(vertices)
            vertices.append(tuple(x * RADIUS / math.hypot(*v) for x in v))
        return cache[key]

    for _ in range(order):
        refined = []
        for i, j, k in faces:
            a, b, c = mid(i, j), mid(j, k), mid(k, i)
            refined.extend([(i, a, c), (a, j, b), (c, b, k), (a, b, c)])
        faces = refined
    return dict(vertices=vertices, faces=faces, mag=MAG, rho=DENSITY)


def sphere_oracle(station):
    e, n, z = station
    x = n, e, -z
    r = math.hypot(*x)
    volume = 4 * math.pi * RADIUS**3 / 3
    # Hessian of V/r in NED. Magnetic induction is its product with M.
    h = [[volume * (3*x[i]*x[j]/r**2 - (i == j)) / r**3
          for j in range(3)] for i in range(3)]
    inc, dec = map(math.radians, FIELD[:2])
    direction = (math.cos(inc)*math.cos(dec), math.cos(inc)*math.sin(dec), math.sin(inc))
    m = (MAG[1], MAG[0], -MAG[2])
    total = 100 * sum(direction[i]*h[i][j]*m[j] for i in range(3) for j in range(3))
    tensor = [G*DENSITY*1e9*h[i][j] for i in range(3) for j in range(i, 3)]
    return [G*DENSITY*volume*z*1e5/r**3, total, *tensor]


def cylinder_error(sides):
    points = [(RADIUS*math.cos(math.tau*i/sides), RADIUS*math.sin(math.tau*i/sides))
              for i in range(sides)]
    body = dict(points=points, active=True, rho=DENSITY, M=0.)
    result = forward(dict(field=FIELD, kind="M", bodies=[body]), STATIONS)
    return max(abs(g - 2*math.pi*G*DENSITY*RADIUS**2*z*1e5/(x*x+z*z))
               for x, _, z, g, _ in result)


def prism_check(gpu):
    vertices = [(x, y, z) for z in (-9., 9.) for x, y in
                ((-7., -11.), (7., -11.), (7., 11.), (-7., 11.))]
    faces = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7)]
    for i in range(4):
        j = (i + 1) % 4
        faces.extend([(i, j, j+4), (i, j+4, i+4)])
    body = dict(vertices=vertices, faces=faces, mag=MAG, rho=DENSITY)
    poly = poly_forward(dict(field=FIELD, polyModel=[body]), STATIONS, gpu=gpu)
    # The profile prism uses north for x, east along strike and up for z.
    e, n, z = MAG
    prism = dict(points=[(-11., -9.), (11., -9.), (11., 9.), (-11., 9.)],
                 rho=DENSITY, half=[7., 7.], active=True, M=0., Mr=math.hypot(*MAG),
                 Ir=math.degrees(math.atan2(-z, math.hypot(e, n))),
                 Dr=math.degrees(math.atan2(e, n)))
    profile = forward(dict(field=FIELD, kind="M", bodies=[prism]),
                      [(n, e, z) for e, n, z in STATIONS])
    errors = [max(abs(a[k] - b[3+k]) for a, b in zip(poly, profile)) for k in range(2)]
    require(errors[0] < 1e-10 and errors[1] < 1e-7, f"prism mismatch {errors}")
    return errors


def verify(gpu=False):
    exact = [sphere_oracle(pt) for pt in STATIONS]
    history = []
    for level in (2, 3, 4, 5):
        model = dict(field=FIELD, polyModel=[sphere_mesh(level)])
        values = poly_forward(model, STATIONS)
        require(all(abs(row[2]+row[5]+row[7]) < 1e-8 for row in values), "FTG trace")
        errors = [max(abs(a[k]-b[k]) for a, b in zip(values, exact)) for k in range(8)]
        history.append(errors)
    for k, unit in enumerate(UNITS):
        require(all(a[k] > b[k] for a, b in zip(history, history[1:])), f"mesh drift {k}")
        require(history[-1][k] < (1e-4, .02, .04, .04, .04, .04, .04, .04)[k],
                f"sphere component {k}: {history[-1][k]} {unit}")
    cylinder = [cylinder_error(n) for n in (64, 256, 1024)]
    require(cylinder[2] < 2e-6 and cylinder[2] < cylinder[1] < cylinder[0], str(cylinder))
    report = dict(units=UNITS, sphere=history, cylinder_mGal=cylinder, prism=prism_check(False))
    if gpu:
        other = poly_forward(model, STATIONS, gpu=True)
        difference = [max(abs(a[k]-b[k]) for a, b in zip(other, values)) for k in range(8)]
        require(all(v < 1e-7 for v in difference), f"GPU mismatch {difference}")
        report.update(gpu_difference=difference, gpu_prism=prism_check(True))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--gpu", action="store_true", help="require CUDA and compare to CPU")
    print(json.dumps(verify(parser.parse_args().gpu), indent=2))
