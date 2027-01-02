"""GravWeave modelling SDK. Scan and RAPS require Node.js. PDF export uses ReportLab."""
import argparse
import sys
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
    if any(v is None or not math.isfinite(v) for v in values):
        raise ValueError("FFT requires a complete grid without blank nodes")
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
    allowed = (
        "version", "reduce", "batch_reduce", "level", "grid", "replay",
        "forward", "poly_forward", "qc", "templates", "compare_batches",
        "validate_layout", "export_csv", "spatial_query", "raps",
    )
    if action not in allowed:
        raise ValueError("Unknown workflow")
    if action == "grid" and options.get("method") == "curvature":
        nx, ny = options["nx"], options["ny"]
        values, iterations, converged, delta = briggs(rows, nx, ny)
        x, y, _ = zip(*rows)
        geometry = dict(nx=nx, ny=ny, x0=min(x), y0=min(y), dx=(max(x)-min(x))/(nx-1),
                        dy=(max(y)-min(y))/(ny-1))
        radius = options.get("radius", 0)
        clip_hull = bool(options.get("clipHull", False))
        support = _node_workflow("coverage", rows, dict(**geometry, radius=radius, clipHull=clip_hull)) if (radius or clip_hull) else {}
        for i, flag in enumerate(support.get("blankMask", "")):
            if flag == "1":
                values[i] = None
        return dict(**geometry, **support, values=values,
                    relax=dict(iter=iterations, converged=converged, delta=delta))
    return _node_workflow(action, rows, options)


def _node_workflow(action, rows, options):
    import subprocess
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


def continuation_scan(rows, *, channel, distances, damping=(0.0025,), surface="fft"):
    """Scan signed offsets in metres over (distance, elevation, anomaly) rows."""
    points = [list(map(float,row)) for row in rows]
    distances, damping = list(distances), list(damping)
    if channel not in ("grav", "mag") or surface not in ("fft", "drape"):
        raise ValueError("Expected grav or mag, fft or drape")
    if not 4 <= len(points) <= 20000 or any(
        len(row) != 3 or not all(math.isfinite(v) for v in row)
        or (i and row[0] <= points[i-1][0]) for i, row in enumerate(points)
    ):
        raise ValueError("Expected 4-20000 finite x,z,value rows with strictly increasing x")
    if surface == "drape" and len(points) > 4096:
        raise ValueError("Draped continuation supports up to 4096 stations")
    if surface == "fft" and any(abs(z - points[0][1]) > 1e-6 for _, z, _ in points):
        raise ValueError("FFT requires level data. Use drape for terrain-relative continuation.")
    if not distances or any(not math.isfinite(d) or d == 0 for d in distances):
        raise ValueError("Specify nonzero offsets (+up, -down)")
    if not damping or any(not 1e-8 <= a <= 1 for a in damping):
        raise ValueError("Damping must be within [1e-8, 1]")
    if sum(1 if d > 0 else len(damping) for d in distances) > 64:
        raise ValueError("At most 64 cases in a scan")
    terrain = [[x,z] for x,z,_ in points]
    source = [[x,v] for x,_,v in points]
    model = dict(terrain=terrain, field=[90,0,50000,0],
                 obs={channel: dict(rows=source, elevations=terrain)})
    cases = []
    for d in distances:
        for alpha in (damping if d < 0 else [None]):
            step = dict(op="up" if d > 0 else "down", value=abs(d), key=channel,
                        surface=surface, enabled=True, selection="manual")
            if alpha is not None:
                step["alpha"] = alpha
            job = workflow("replay", model, format="GM-line", version=1, steps=[step], withAudit=True)
            result = job["result"][channel]
            values = [v for _,v in result["rows"]]
            if len(values) != len(points) or not all(math.isfinite(v) for v in values):
                raise ValueError("Invalid continuation output")
            delta = math.sqrt(math.fsum((a-b)**2 for a,(_,b) in zip(values, source))/len(points))
            cases.append(dict(distance_m=d, damping=alpha, values=values, target_z_m=result["heights"],
                              rms_change=delta, minimum=min(values), maximum=max(values),
                              params_sha256=job["paramsHash"], diagnostics=result["diagnostics"]))
    return dict(version=job["version"], channel=channel, unit=result["unit"],
                surface=surface, source=points, cases=cases)


def radial_spectrum(values, nx, ny, dx, dy, *, channel, bands=()):
    """East-fastest grid, spacing in m, fit bands in cycles/m. Depth only for magnetic nT."""
    if channel not in ("grav", "mag"):
        raise ValueError("Use grav or mag")
    grid = dict(nx=nx, ny=ny, dx=dx, dy=dy, values=list(values),
                key=channel, unit="nT" if channel == "mag" else "mGal")
    job = workflow("raps", grid, bands=list(bands), withAudit=True)
    return dict(version=job["version"], params_sha256=job["paramsHash"],
                channel=channel, nx=nx, ny=ny, dx_m=dx, dy_m=dy, frequency_unit="cycles/m",
                **job["result"])


def _plot_scan(report, path):
    from reportlab.pdfgen.canvas import Canvas
    pdf = Canvas(str(path), pagesize=(842, 595), invariant=1)
    source = report["source"]
    x0, x1 = source[0][0], source[-1][0]
    original = [v for _,_,v in source]
    for case in report["cases"]:
        low = min(min(original), case["minimum"])
        high = max(max(original), case["maximum"])
        pad = (high-low)*.06 or 1.
        low, high = low-pad, high+pad
        pdf.setFont("Helvetica-Bold", 16)
        pdf.drawString(76,550,"GravWeave   /   "+report["channel"]+"    "+report["surface"])
        pdf.setFont("Helvetica", 11)
        pdf.drawString(76,526,"Vertical offset: %+.4g m    Damping: %s    RMS change: %.6g %s" %
                       (case["distance_m"], case["damping"], case["rms_change"], report["unit"]))
        for i in range(6):
            y=90+76*i
            pdf.setStrokeColorRGB(.85,.87,.88)
            pdf.line(85,y,787,y)
            pdf.drawRightString(78,y-4,"%.5g" % (low+(high-low)*i/5))
            pdf.drawCentredString(85+702*i/5,70,"%.6g" % (x0+(x1-x0)*i/5))
        pdf.drawString(85,481,report["unit"])
        pdf.drawCentredString(436,48,"Distance (m)")
        for idx,values in enumerate((original,case["values"])):
            color=(.12,.15,.18) if not idx else ((.13,.36,.53) if case["distance_m"]>0 else (.7,.22,.16))
            pdf.setStrokeColorRGB(*color)
            pdf.setDash([4,2] if not idx else [])
            pdf.setLineWidth(1.4)
            line=pdf.beginPath()
            for j,((x,_,_),v) in enumerate(zip(source,values)):
                (line.lineTo if j else line.moveTo)(85+702*(x-x0)/(x1-x0),90+380*(v-low)/(high-low))
            pdf.drawPath(line)
            x=550+idx*120
            pdf.line(x,497,x+28,497)
            pdf.drawString(x+33,493,"Continued" if idx else "Original")
        pdf.setFont("Courier",8)
        pdf.drawString(85,20,case["params_sha256"])
        pdf.showPage()
    pdf.save()


def _html_scan(report, path):
    """Embed numeric series only. No paths, remote scripts or external assets."""
    data = {k: report[k] for k in ("source", "unit", "surface", "version")}
    data["cases"] = [{k: c[k] for k in ("values", "distance_m", "damping", "rms_change")}
                     for c in report["cases"]]
    payload = json.dumps(data, allow_nan=False, separators=(",", ":")).replace("<", "\\u003c")
    page = """<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline'">
<title>GravWeave · 延拓对比</title>
<style>
body{margin:4vw auto;padding:0 4vw;max-width:1080px;color:#172f46;font:15px/1.7 system-ui,sans-serif}
header,section{display:flex;align-items:center;gap:16px;flex-wrap:wrap}
header{justify-content:space-between;border-bottom:2px solid #255987}
h1{font-size:22px;margin:10px 0}section{margin:18px 0}
button,select{background:white;color:inherit;font:inherit;border:1px solid #92a8bb;padding:4px 10px;border-radius:5px}
svg{display:block;width:100%;font:14px system-ui;fill:#29465e}
output{font-variant-numeric:tabular-nums}input{width:min(45vw,420px);vertical-align:middle}
#legend span{border-bottom:3px solid;padding:0 3px}small{color:#486178}
</style>
<header><h1>GravWeave　延拓剖面对比</h1><span id="meta"></span></header>
<section><label>上延 <select id="up"></select></label><label>下延 <select id="down"></select></label>
<button id="zoom">放大测点附近</button><button id="reset">全剖面</button></section>
<svg viewBox="0 0 960 390" role="img" aria-label="原场与延拓曲线，横轴为距离（米）"></svg>
<section><label>测点 <input type="range" id="station" min="0" step="1"></label><output id="position"></output></section>
<section id="legend" aria-live="polite"></section>
<small>拖动滑块或用方向键逐点查看。RMS 为相对原场的均方根变化量，不能用来衡量延拓精度。</small>
<script type="application/json" id="data">PAYLOAD</script>
<script>
"use strict";
const el=id=>document.getElementById(id);
const {source,cases,unit,surface,version}=JSON.parse(el("data").textContent);
const slider=el("station"),svg=document.querySelector("svg"),last=source.length-1;
slider.max=last; slider.value=Math.floor(last/2);
el("meta").textContent=[version,surface==="fft"?"水平 FFT":"沿地形",source.length+" 个测点",unit].join("　");
const menus=[el("up"),el("down")];
cases.forEach((c,i)=>menus[c.distance_m>0?0:1].add(new Option(
    Math.abs(c.distance_m)+" m"+(c.damping===null?"":" · α "+c.damping),i)));
for(const menu of menus){menu.parentElement.hidden=!menu.length;menu.onchange=draw}
const original=source.map(p=>p[2]);
let width=last;
function draw(){
    const i=Number(slider.value),a=Math.min(last-width,Math.max(0,i-Math.floor(width/2))),b=a+width;
    const series=[["原场","#253849",original,""]];
    menus.forEach((menu,j)=>{
        if(!menu.length)return;
        const c=cases[menu.value];
        series.push([j?"下延":"上延",j?"#b33920":"#1268b5",c.values,j?"8 3":"3 2",c.rms_change]);
    });
    const low=Math.min(...series.map(s=>Math.min(...s[2].slice(a,b+1))));
    const high=Math.max(...series.map(s=>Math.max(...s[2].slice(a,b+1))));
    const pad=(high-low)*.05||1;
    const X=k=>98+808*(source[k][0]-source[a][0])/(source[b][0]-source[a][0]);
    const Y=v=>332-300*(v-low+pad)/(high-low+2*pad);
    svg.replaceChildren();
    function add(tag,attrs,label=""){
        const node=document.createElementNS(svg.namespaceURI,tag);
        for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);
        node.textContent=label;svg.append(node);
    }
    for(let k=0;k<=5;k++){
        const y=332-k*60;
        add("path",{d:"M98 "+y+"h808",stroke:"#d3dfe9"});
        add("text",{x:90,y:y+5,"text-anchor":"end"},(low-pad+k*(high-low+2*pad)/5).toPrecision(4));
        add("text",{x:98+k*808/5,y:355,"text-anchor":"middle"},
            (source[a][0]+k*(source[b][0]-source[a][0])/5).toFixed(1));
    }
    add("text",{x:98,y:20},unit);add("text",{x:475,y:385},"距离 (m)");
    add("path",{d:"M"+X(i)+" 32v300",stroke:"#688199"});
    el("position").textContent="x = "+source[i][0]+" m　高程 "+source[i][1]+" m";
    el("legend").replaceChildren();
    for(const [name,color,values,dash,rms] of series){
        const points=values.slice(a,b+1).map((v,k)=>X(a+k)+","+Y(v)).join(" ");
        add("polyline",{points,fill:"none",stroke:color,"stroke-width":2,"stroke-dasharray":dash||"none"});
        add("circle",{cx:X(i),cy:Y(values[i]),r:4,fill:color});
        const item=document.createElement("span");item.style.borderColor=color;
        item.textContent=name+" "+values[i].toPrecision(6)+" "+unit+(rms==null?"":" · RMS "+rms.toPrecision(4));
        el("legend").append(item);
    }
}
slider.oninput=draw;
el("zoom").onclick=()=>{width=Math.min(last,Math.max(2,Math.floor(width/2)));draw()};
el("reset").onclick=()=>{width=last;draw()};
draw();
</script></html>"""
    path.write_text(page.replace("PAYLOAD", payload), encoding="utf8")


def export_scan(report, directory, *, pdf=False, html=False):
    """Write a fresh directory. Refuse to overwrite previous results."""
    import tempfile
    if pdf:
        import reportlab
    target = Path(directory).absolute()
    if target.exists():
        raise FileExistsError(target)
    target.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        folder=Path(temp)/"scan"
        folder.mkdir()
        (folder/"scan.json").write_text(json.dumps(report, allow_nan=False, indent=2),encoding="utf8")
        with (folder/"scan.csv").open("w", newline="", encoding="utf8") as stream:
            writer=csv.writer(stream)
            writer.writerow(["case","channel","unit","distance_m","damping","x_m","source_z_m",
                             "target_z_m","original","continued","change"])
            for i,c in enumerate(report["cases"],1):
                for (x,z,v),tz,y in zip(report["source"],c["target_z_m"],c["values"],strict=True):
                    writer.writerow([i,report["channel"],report["unit"],c["distance_m"],c["damping"],x,z,tz,v,y,y-v])
        if pdf:
            _plot_scan(report,folder/"curves.pdf")
        if html:
            _html_scan(report, folder/"curves.html")
        lines=[hashlib.sha256(p.read_bytes()).hexdigest()+"  "+p.name for p in sorted(folder.iterdir())]
        (folder/"SHA256SUMS.txt").write_text("\n".join(lines)+"\n",encoding="utf8")
        folder.rename(target)
    return target


def scan_cli():
    parser=argparse.ArgumentParser(prog="gravweave-cli scan",description=continuation_scan.__doc__)
    parser.add_argument("input",type=Path,help="CSV header: x,z,value (m, m up, mGal or nT)")
    parser.add_argument("output",type=Path)
    parser.add_argument("--channel",choices=["grav","mag"],required=True)
    parser.add_argument("--distance",type=float,nargs="+",required=True)
    parser.add_argument("--damping",type=float,nargs="+",default=[.0025])
    parser.add_argument("--surface",choices=["fft","drape"],default="fft")
    parser.add_argument("--pdf",action="store_true",help="Add comparison plots (requires reportlab)")
    parser.add_argument("--html",action="store_true",help="Add a standalone interactive profile report")
    args=parser.parse_args(sys.argv[2:])
    try:
        with args.input.open(encoding="utf-8-sig",newline="") as stream:
            reader=csv.reader(stream)
            if next(reader,None)!=["x","z","value"]:
                raise ValueError("CSV header must be x,z,value")
            rows=[list(map(float,row)) for row in reader if row]
        report=continuation_scan(rows,channel=args.channel,distances=args.distance,
                                 damping=args.damping,surface=args.surface)
        print(export_scan(report,args.output,pdf=args.pdf,html=args.html))
    except (ValueError,TypeError,ImportError,ArithmeticError,OSError) as exc:
        parser.error(str(exc))


def spectrum_cli():
    parser = argparse.ArgumentParser(prog="gravweave-cli raps", description=radial_spectrum.__doc__)
    parser.add_argument("input", type=Path, help="JSON object with nx, ny, dx, dy, values and channel")
    parser.add_argument("output", type=Path)
    parser.add_argument("--band", type=float, nargs=2, metavar=("FROM", "TO"), action="append")
    args = parser.parse_args(sys.argv[2:])
    try:
        grid = json.loads(args.input.read_text(encoding="utf-8-sig"))
        if args.band:
            grid["bands"] = args.band
        result = radial_spectrum(**grid)
        content = json.dumps(result, allow_nan=False, indent=2)
        with args.output.open("x", encoding="utf-8") as out:
            out.write(content)
        print(hashlib.sha256(args.output.read_bytes()).hexdigest(), args.output)
    except (KeyError, AttributeError, ValueError, TypeError, OSError) as exc:
        parser.error(str(exc))


def main():
    if sys.argv[1:2] == ["raps"]:
        return spectrum_cli()
    if sys.argv[1:2] == ["scan"]:
        return scan_cli()
    parser = argparse.ArgumentParser(description=__doc__, epilog="Additional commands: scan --help, raps --help")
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
