//! Triangular polyhedra. Public coordinates ENU, calculations and tensor axes NED.
use std::sync::atomic::{AtomicI32, Ordering};
type V = [f64; 3];
fn sub(a: V, b: V) -> V {
    std::array::from_fn(|i| a[i] - b[i])
}
fn dot(a: V, b: V) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: V, b: V) -> V {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn norm(a: V) -> f64 {
    dot(a, a).sqrt()
}
fn unit(a: V) -> Result<V, i32> {
    let n = norm(a);
    if n < 1e-10 {
        return Err(-1);
    }
    Ok(a.map(|x| x / n))
}
fn ned(p: &[f64]) -> V {
    [p[1], p[0], -p[2]]
}
struct Triangle {
    v: [V; 3],
    normal: V,
    sides: [(f64, V); 3],
}
struct Body {
    rho: f64,
    mag: V,
    faces: Vec<Triangle>,
}
fn integer(x: f64, max: usize) -> Result<usize, i32> {
    if x < 0. || x > max as f64 || x.fract() != 0. {
        return Err(-1);
    }
    Ok(x as usize)
}
fn parse(mut p: &[f64]) -> Result<Vec<Body>, i32> {
    let mut result = vec![];
    while !p.is_empty() {
        if p.len() < 6 || result.len() >= 100 {
            return Err(-1);
        }
        let n = integer(p[0], 50000)?;
        let m = integer(p[1], 50000)?;
        let end = 6 + 3 * (m + n);
        if n < 4 || m < 4 || p.len() < end {
            return Err(-1);
        }
        let points: Vec<_> = p[6..6 + 3 * n].chunks_exact(3).map(ned).collect();
        let mut volume = 0.;
        let mut edges = std::collections::HashSet::new();
        let mut indices = Vec::with_capacity(m);
        for f in p[6 + 3 * n..end].chunks_exact(3) {
            let ids = [
                integer(f[0], n - 1)?,
                integer(f[1], n - 1)?,
                integer(f[2], n - 1)?,
            ];
            for i in 0..3 {
                if !edges.insert((ids[i], ids[(i + 1) % 3])) {
                    return Err(-1);
                }
            }
            let [a, b, c] = ids.map(|i| sub(points[i], points[0]));
            volume += dot(a, cross(b, c));
            indices.push(ids);
        }
        if volume.abs() < 1e-10 || edges.iter().any(|&(i, j)| !edges.contains(&(j, i))) {
            return Err(-1);
        }
        let mut faces = Vec::with_capacity(m);
        for mut ids in indices {
            if volume < 0. {
                ids.reverse()
            }
            let v = ids.map(|i| points[i]);
            let normal = unit(cross(sub(v[1], v[0]), sub(v[2], v[0])))?;
            let mut sides = [(0., [0.; 3]); 3];
            for i in 0..3 {
                let edge = sub(v[(i + 1) % 3], v[i]);
                sides[i] = (norm(edge), cross(unit(edge)?, normal));
            }
            faces.push(Triangle { v, normal, sides });
        }
        result.push(Body {
            rho: p[2],
            mag: ned(&p[3..6]),
            faces,
        });
        p = &p[end..];
    }
    if result.is_empty() {
        return Err(-1);
    }
    Ok(result)
}
fn at(bodies: &[Body], station: V, field: V, cancel: &AtomicI32) -> Result<[f64; 8], i32> {
    let mut out = [0.; 8];
    for body in bodies {
        let mut solid = 0.;
        let mut down = 0.;
        let mut h = [0.; 9];
        for f in &body.faces {
            if cancel.load(Ordering::Relaxed) != 0 {
                return Err(1);
            }
            let r = f.v.map(|v| sub(v, station));
            let [a, b, c] = r;
            let d = r.map(norm);
            let omega = 2.
                * dot(a, cross(b, c)).atan2(
                    d[0] * d[1] * d[2] + d[0] * dot(b, c) + d[1] * dot(a, c) + d[2] * dot(a, b),
                );
            solid += omega;
            let mut pot = -dot(f.normal, a) * omega;
            let mut row = f.normal.map(|x| -x * omega);
            for i in 0..3 {
                let (len, u) = f.sides[i];
                let gap = d[i] + d[(i + 1) % 3] - len;
                if gap <= 1e-13 * len {
                    return Err(-8);
                }
                let log = (2. * len / gap).ln_1p();
                pot += dot(r[i], u) * log;
                for j in 0..3 {
                    row[j] += u[j] * log;
                }
            }
            down -= f.normal[2] * pot;
            for j in 0..9 {
                h[j] += f.normal[j / 3] * row[j % 3];
            }
        }
        if solid.abs() > 1e-5 {
            return Err(-8);
        }
        out[0] += 6.67430e-6 * body.rho * down;
        for i in 0..9 {
            out[1] += 100. * field[i / 3] * h[i] * body.mag[i % 3];
        }
        for (j, i) in [0, 1, 2, 4, 5, 8].iter().enumerate() {
            out[j + 2] += 0.066743 * body.rho * h[*i];
        }
    }
    if !out.iter().all(|v| v.is_finite()) {
        return Err(-3);
    }
    Ok(out)
}
#[no_mangle]
pub unsafe extern "C" fn poly_forward(
    input: *const f64,
    len: usize,
    output: *mut f64,
    count: usize,
    cancel: &AtomicI32,
) -> i32 {
    compute(input, len, output, count, cancel, false)
}
#[no_mangle]
pub unsafe extern "C" fn poly_cuda(
    input: *const f64,
    len: usize,
    output: *mut f64,
    count: usize,
    cancel: &AtomicI32,
) -> i32 {
    compute(input, len, output, count, cancel, true)
}
unsafe fn compute(
    input: *const f64,
    len: usize,
    output: *mut f64,
    count: usize,
    cancel: &AtomicI32,
    gpu: bool,
) -> i32 {
    if input.is_null()
        || output.is_null()
        || count == 0
        || count % 4 != 0
        || count > 4_000_000
        || len < 2 + 3 * (count / 4)
    {
        return -1;
    }
    let p = std::slice::from_raw_parts(input, len);
    if !p.iter().all(|v| v.is_finite()) || p[0].abs() > 90. {
        return -1;
    }
    let (s, c) = p[0].to_radians().sin_cos();
    let (e, n) = p[1].to_radians().sin_cos();
    let field = [c * n, c * e, s];
    let end = 2 + 3 * (count / 4);
    let bodies = match parse(&p[end..]) {
        Ok(v) => v,
        Err(code) => return code,
    };
    let out = std::slice::from_raw_parts_mut(output, 2 * count);
    if gpu {
        let mut data = vec![(count / 4) as f64, bodies.len() as f64];
        data.extend(field);
        for point in p[2..end].chunks_exact(3) {
            data.extend(ned(point));
        }
        for body in bodies {
            data.extend([body.faces.len() as f64, body.rho]);
            data.extend(body.mag);
            for face in body.faces {
                for v in face.v {
                    data.extend(v);
                }
                data.extend(face.normal);
                for (l, v) in face.sides {
                    data.push(l);
                    data.extend(v);
                }
            }
        }
        return super::pcg::cuda::poly(&data, out, cancel)
            .err()
            .unwrap_or(0);
    }
    let workers = std::thread::available_parallelism()
        .map_or(1, |n| n.get())
        .min(16);
    let chunk = (count / 4).div_ceil(workers).max(16);
    std::thread::scope(|scope| {
        let mut handles = vec![];
        for (rows, dst) in p[2..end].chunks(chunk * 3).zip(out.chunks_mut(chunk * 8)) {
            let b = &bodies;
            handles.push(scope.spawn(move || {
                for (station, res) in rows.chunks_exact(3).zip(dst.chunks_exact_mut(8)) {
                    match at(b, ned(station), field, cancel) {
                        Ok(v) => res.copy_from_slice(&v),
                        Err(code) => return code,
                    }
                }
                0
            }));
        }
        handles
            .into_iter()
            .map(|h| h.join().unwrap_or(-1))
            .find(|&v| v != 0)
            .unwrap_or(0)
    })
}
