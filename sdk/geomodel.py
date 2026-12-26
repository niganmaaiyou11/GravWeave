"""Windows x64 gravity and magnetic forward modelling. Standard library only."""
import argparse
import csv
import ctypes as ct
import hashlib
import json
import math
import sqlite3
import struct
import zipfile
from contextlib import closing
from pathlib import Path


def _part(db, rev, line, part, expected):
    if not 0 < expected <= 1024**3:
        raise ValueError("Invalid segment size")
    data = bytearray()
    query = """SELECT page,p.hash,b.payload FROM pages p JOIN blocks b ON b.hash=p.hash
               WHERE rev=? AND line=? AND part=? ORDER BY page"""
    for i, (page, digest, payload) in enumerate(db.execute(query, (rev, line, part))):
        if page != i or len(data) + len(payload) > expected or hashlib.sha256(payload).digest() != digest:
            raise ValueError("Invalid page or checksum")
        data.extend(payload)
    if len(data) != expected:
        raise ValueError("Missing project data")
    return data


def read_model(path, line=0, revision=None):
    """Read a selected line, including polyModel if present. forward() uses profile bodies only."""
    def selected(lines):
        if not isinstance(lines, list) or not isinstance(line, int) or not 0 <= line < len(lines):
            raise ValueError("Line index outside workspace")
        return lines[line]
    path = Path(path).resolve()

    if path.suffix.lower() == ".gmp2":
        if revision is not None:
            raise ValueError("Revision requires .gmproj")
        model = selected(json.loads(path.read_text(encoding="utf-8-sig"))["surveys"]["lines"])
    elif path.suffix.lower() == ".gmpz":
        if revision is not None:
            raise ValueError("Revision requires .gmproj")
        with zipfile.ZipFile(path) as archive:
            items = archive.infolist()
            n = len(items)-1
            if not (1 <= n <= 8192 and items[-1].filename == "checksums.bin"
                    and items[-1].file_size == 32*n and sum(i.file_size for i in items) <= 257*1024**2):
                raise ValueError("Invalid GMPZ archive")
            digests = archive.read(items[-1])
            for i, item in enumerate(items[:-1]):
                if item.filename != (f"db/{i:05}.f64" if i else "project.json"):
                    raise ValueError("Unexpected GMPZ segment")
                data = archive.read(item)
                if hashlib.sha256(data).digest() != digests[i*32:i*32+32]:
                    raise ValueError("GMPZ checksum mismatch")
                if i == 0:
                    meta = json.loads(data)
                    if (meta["format"], meta["version"], meta["encoding"]) != ("GMPZ", 1, "Float64LE"):
                        raise ValueError("Unsupported GMPZ")
                    model = selected(meta["workspace"]["surveys"]["lines"])
                    ref = model["terrain"]
                    if not 0 < ref["part"] < n or ref["width"] != 2 or not 2 <= ref["length"] <= 20000:
                        raise ValueError("Invalid terrain reference")
                elif i == ref["part"]:
                    count = ref["length"]
                    if type(count) is not int or len(data) != 16 * count:
                        raise ValueError("Invalid GMPZ terrain byte length")
                    coords = struct.unpack(f"<{2*count}d", data)
                    model["terrain"] = list(zip(coords[:count], coords[count:]))
    elif path.suffix.lower() == ".gmproj":
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
            db.execute("BEGIN")
            if revision is None:
                revision = db.execute("SELECT max(id) FROM revisions").fetchone()[0]
            row = db.execute("SELECT manifest FROM revisions WHERE id=?", (revision,)).fetchone()
            if not row:
                raise ValueError("Revision not found")
            entry = selected(json.loads(row[0])["lines"])
            sizes = entry["sizes"]
            meta = json.loads(_part(db, revision, line, 0, sizes[0]))
            if meta["encoding"] != "Float64LE" or meta["version"] != 1:
                raise ValueError("Unsupported project encoding")
            model = meta["workspace"]["surveys"]["lines"][0]
            ref = model["terrain"]
            k, n = ref["part"], ref["length"]
            if model["id"] != entry["id"] or not 1 <= k < len(sizes) or ref["width"] != 2 or sizes[k] != 16*n:
                raise ValueError("Invalid terrain reference")
            block = _part(db, revision, line, k, sizes[k])
            model["terrain"] = [struct.unpack_from("<d", block, i*8) +
                                struct.unpack_from("<d", block, (n+i)*8) for i in range(n)]
    else:
        raise ValueError("Expected .gmp2, .gmpz or .gmproj")
    return {k: model[k] for k in ("id", "lineName", "field", "kind", "bodies", "terrain",
                                   "height", "offset", "route", "east", "north", "polyModel") if k in model}


def _unit(body, field, kind):
    inc, dec, strength, az = field
    i, d = math.radians(inc), math.radians(dec-az)
    u, v, w = math.cos(i)*math.cos(d), -math.sin(i), math.cos(i)*math.sin(d)
    if kind == "M":
        induced = body["M"]*400*math.pi
    elif kind == "chi":
        chi = body["chi"]
        induced = chi*strength/(1+body.get("demag", 0)*chi)
    else:
        raise ValueError("Unknown magnetic parameter")
    mr = body.get("Mr", 0)*400*math.pi
    ir, dr = math.radians(body.get("Ir", 0)), math.radians(body.get("Dr", 0)-az)
    mx = u*induced + mr*math.cos(ir)*math.cos(dr)
    my = w*induced + mr*math.cos(ir)*math.sin(dr)
    mz = v*induced - mr*math.sin(ir)
    if kind == "chi" and body.get("demagTensor"):
        t = body["demagTensor"]
        a,b,c,d,e,f = [chi*x + (i < 3) for i,x in enumerate(t)]
        det = a*b*c + 2*d*e*f - a*f*f - b*e*e - c*d*d
        if body.get("demag") or det <= 1e-9 or a <= 0 or a*b <= d*d:
            raise ValueError("Invalid demagnetization tensor")
        mx,my,mz = (((b*c-f*f)*mx+(e*f-c*d)*my+(d*f-b*e)*mz)/det,
                    ((e*f-c*d)*mx+(a*c-e*e)*my+(d*e-a*f)*mz)/det,
                    ((d*f-b*e)*mx+(d*e-a*f)*my+(a*b-d*d)*mz)/det)
    points, edges = body["points"], []
    if not 3 <= len(points) <= 20000:
        raise ValueError("Invalid polygon size")
    for (x, z), (xx, zz) in zip(points, points[1:]+points[:1]):
        length = math.hypot(xx-x, zz-z)
        if length < 1e-10:
            continue
        tx, tz = (xx-x)/length, (zz-z)/length
        normal, tangent, mn = u*tz-v*tx, u*tx+v*tz, mx*tz-mz*tx
        edges.extend([x, z, length, tx, tz, 2*6.67430e-6*body["rho"]*tx,
                      mn*tangent/math.tau, mn*normal/math.tau,
                      (mn*w+my*normal)/math.tau, my*w/math.tau])
    back, front = body.get("half") or (0, 0)
    return [len(edges)//10, u*mx+w*my+v*mz, back, front, *edges]


def project_station(model, station):
    """Project E,N,elevation to chainage, right offset and elevation."""
    east, north, height = station
    if model.get("route"):
        best = None
        for (s, e, n), (t, a, b) in zip(model["route"], model["route"][1:]):
            de, dn = a-e, b-n
            length = math.hypot(de, dn)
            if not length or t <= s:
                raise ValueError("Invalid route")
            f = ((east-e)*de+(north-n)*dn)/length**2
            u = max(0., min(1., f))
            distance = math.hypot(east-e-u*de, north-n-u*dn)
            if best is None or distance < best[0]:
                best = (distance, s+u*(t-s), ((east-e)*dn-(north-n)*de)/length, height)
        if best is None:
            raise ValueError("Missing route segments")
        return best[1:]
    if model.get("east") is None or model.get("north") is None:
        raise ValueError("Set line origin or route before ENU projection")
    az = math.radians(model["field"][3])
    e, n = east-model["east"], north-model["north"]
    return (e*math.sin(az)+n*math.cos(az), e*math.cos(az)-n*math.sin(az), height)


def briggs(rows, nx, ny):
    """Gridded E,N,value samples. Return east-fastest values, iterations, convergence and last change."""
    if not (4 <= nx <= 4096 and 4 <= ny <= 4096 and 3 <= len(rows) <= 1000000):
        raise ValueError("Invalid dimensions")
    x, y, _ = zip(*rows)
    data = [nx, ny, min(x), min(y), max(x)-min(x), max(y)-min(y)]
    for row in rows:
        data.extend(row)
    fn = ct.CDLL(str(Path(__file__).resolve().with_name("field.dll"))).briggs
    ptr = ct.POINTER(ct.c_double)
    fn.argtypes = [ptr, ct.c_size_t, ptr, ct.c_size_t, ct.POINTER(ct.c_int)]
    result = (ct.c_double * (nx*ny+2))()
    if fn((ct.c_double * len(data))(*data), len(data), result, len(result), ct.byref(ct.c_int())):
        raise ValueError("Invalid or degenerate sample geometry")
    return result[:-2], int(abs(result[-2])), result[-2] > 0, result[-1]


def plane_fft(values, nx, ny, dx, dy, operation, distance=10., alpha=.0025, match=(10., 50., 10.)):
    """Flat, east-fastest grid. Match parameters are shallow/deep depths and deep:shallow zero-frequency power."""
    op = ["up", "down", "vdr", "shallow", "deep"].index(operation)
    if nx * ny != len(values) or len(match) != 3 or not (4 <= nx <= 4096 and 4 <= ny <= 4096):
        raise ValueError("Invalid plane dimensions")
    data = [nx, ny, dx, dy, op, distance, alpha, *match, *values]
    fn = ct.CDLL(str(Path(__file__).resolve().with_name("field.dll"))).plane_fft
    ptr = ct.POINTER(ct.c_double)
    fn.argtypes = [ptr, ct.c_size_t, ptr, ct.c_size_t, ct.POINTER(ct.c_int)]
    result = (ct.c_double * len(values))()
    code = fn((ct.c_double * len(data))(*data), len(data), result, len(values), ct.byref(ct.c_int()))
    if code:
        raise ValueError("Invalid grid or FFT parameters")
    return list(result)


def poly_forward(model, stations, *, gpu=False):
    """ENU stations -> rows of gD (mGal), T (nT), NN, NE, ND, EE, ED, DD (E)."""
    points = list(stations)
    bodies = model.get("polyModel", [])
    if not 1 <= len(points) <= 1000000 or not 1 <= len(bodies) <= 100:
        raise ValueError("Expected stations and 1-100 polyhedra")
    data = list(model["field"][:2])

    def triple(row):
        if len(row) != 3 or not all(map(math.isfinite, row)):
            raise ValueError("Expected finite triples")
        data.extend(row)

    for point in points:
        triple(point)
    for body in bodies:
        vertices, faces = body["vertices"], body["faces"]
        data.extend((len(vertices), len(faces), body["rho"]))
        triple(body["mag"])
        for vertex in vertices:
            triple(vertex)
        for face in faces:
            triple(face)
    lib = ct.CDLL(str(Path(__file__).resolve().with_name("field.dll")))
    fn = lib.poly_cuda if gpu else lib.poly_forward
    ptr = ct.POINTER(ct.c_double)
    fn.argtypes = [ptr, ct.c_size_t, ptr, ct.c_size_t, ct.POINTER(ct.c_int)]
    result = (ct.c_double * (8 * len(points)))()
    code = fn((ct.c_double * len(data))(*data), len(data), result,
              4 * len(points), ct.byref(ct.c_int()))
    if code:
        raise ValueError("Invalid mesh or non-exterior station (status %d)" % code)
    return [tuple(result[i:i+8]) for i in range(0, len(result), 8)]


def forward(model, stations=None, *, enu=False):
    """Return (distance, crossline, elevation, mGal, nT) rows in input order."""
    if stations is None and enu:
        raise ValueError("Supply ENU stations")
    if stations is None:
        stations = [(x, 0, z+model.get("height", 0)) for x, z in model["terrain"]]
    stations = [project_station(model, s) for s in stations] if enu else list(stations)
    n = len(stations)
    if not 1 <= n <= 4_000_000:
        raise ValueError("Expected 1 to 4000000 stations")
    g, m = model.get("offset") or (0, 0)
    data = [1, -1, 0, 0, 0, 0, g, m]
    for x, y, z in stations:
        data.extend([x, y, z])
    for body in model["bodies"]:
        if body["active"]:
            data.extend(_unit(body, model["field"], model["kind"]))
    if not all(map(math.isfinite, data)):
        raise ValueError("Non-finite inputs")
    compute = ct.CDLL(str(Path(__file__).resolve().with_name("field.dll"))).compute
    ptr = ct.POINTER(ct.c_double)
    compute.argtypes = [ptr, ct.c_size_t, ptr, ct.c_size_t, ct.POINTER(ct.c_int)]
    compute.restype = ct.c_int
    out = (ct.c_double*(2*n))()
    code = compute((ct.c_double*len(data))(*data), len(data), out, n, ct.byref(ct.c_int()))
    if code or not all(map(math.isfinite, out)):
        raise ArithmeticError(f"Forward modelling failed ({code})")
    return [(*s, out[j], out[n+j]) for j, s in enumerate(stations)]


def workflow(action, rows, **options):
    """Use Node 18+ to run the bundled desktop workflow operations."""
    import subprocess
    allowed = (
        "version", "reduce", "batch_reduce", "level", "grid", "replay",
        "forward", "poly_forward", "qc", "templates", "compare_batches",
        "validate_layout", "export_csv", "spatial_query",
    )
    if action not in allowed:
        raise ValueError("Unknown workflow")
    if action == "grid" and options.get("method") == "curvature":
        nx, ny = options["nx"], options["ny"]
        values, iterations, converged, delta = briggs(rows, nx, ny)
        x, y, _ = zip(*rows)
        return dict(nx=nx, ny=ny, x0=min(x), y0=min(y), dx=(max(x)-min(x))/(nx-1),
                    dy=(max(y)-min(y))/(ny-1), values=values,
                    relax=dict(iter=iterations, converged=converged, delta=delta))
    payload = json.dumps(dict(action=action, rows=rows, options=options), allow_nan=False)
    result = subprocess.run(["node", str(Path(__file__).with_name("workflow.cjs"))],
                            input=payload, encoding="utf-8", capture_output=True)
    if result.returncode:
        raise ValueError(result.stderr)
    return json.loads(result.stdout)


def invert_volume(stations, grid, channel="grav", *, field=(51., -3., 52000., 0.),
                  alpha=.05, steps=500, tolerance=1e-6, gpu=False, bounds=None):
    """Flat 3D grid, N/E/z-up/value stations. Return contrasts in north-fastest order.

    grid = (nN,nE,nZ,Nmin,Emin,Ztop,dN,dE,dZ). Magnetization is in A/m.
    """
    nx, ny, nz, x0, y0, top, dx, dy, dz = grid
    if not all(type(i) is int and 2 <= i <= 256 for i in (nx,ny,nz)):
        raise ValueError("Invalid dimensions")
    n, m = len(stations), nx * ny * nz
    if not 4 <= n <= 20000 or m > 1000000 or not 1 <= steps <= 1000:
        raise ValueError("Inversion size out of range")
    if channel not in ("grav", "mag") or any(len(s) != 4 or s[2] <= top for s in stations):
        raise ValueError("Invalid channel or station")
    body = dict(points=[[0,-dz],[dx,-dz],[dx,0],[0,0]], rho=1, M=1)
    desc = _unit(body, [*field[:3],0], "M")
    key = int(channel == "mag")
    head = [n,key+1,steps,alpha,1,1,1,1,tolerance,0,.1,0,0,16 if gpu else 8]
    args = head+list(grid)+[desc[1],0,0,*desc[4:]]+[x for s in stations for x in s[:3]]
    args += [s[3] if k == key else 0 for k in range(2) for s in stations]
    if bounds is not None:
        lo, hi = bounds
        if lo >= hi or m > 100000:
            raise ValueError("Invalid limits for bounded inversion")
        args += [lo, hi]*2
    if not all(map(math.isfinite, args)):
        raise ValueError("Invalid input")
    size = 4+2*m+n+4*(steps+1)+28
    fn = ct.CDLL(str(Path(__file__).with_name("field.dll"))).pcg
    ptr = ct.POINTER(ct.c_double)
    fn.argtypes = [ptr,ct.c_size_t,ptr,ct.c_size_t,ct.POINTER(ct.c_int)]
    out = (ct.c_double*(size*2))()
    code = fn((ct.c_double*len(args))(*args),len(args),out,size,ct.byref(ct.c_int()))
    if code:
        raise ArithmeticError(f"PCG failed ({code})")
    base = key*size
    return dict(model=out[base+4:base+4+m], predicted=out[base+4+2*m:base+4+2*m+n],
                converged=out[base+2]==1, iterations=int(out[base])-1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--line", type=int, default=0)
    parser.add_argument("--revision", type=int)
    parser.add_argument("--enu", action="store_true", help="Input columns E,N,z (metres)")
    parser.add_argument("--stations", type=Path, help="CSV with x,y,z header, metres")
    args = parser.parse_args()
    model = read_model(args.project, args.line, args.revision)
    stations = None
    if args.stations:
        with args.stations.open(encoding="utf-8-sig", newline="") as file:
            stations = [tuple(float(row[k]) for k in ("ENz" if args.enu else "xyz")) for row in csv.DictReader(file)]
    result = forward(model, stations, enu=args.enu)
    with args.output.open("x", encoding="utf-8", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(["x", "y", "z", "gravity_mGal", "magnetic_nT"])
        writer.writerows(result)


if __name__ == "__main__":
    main()
