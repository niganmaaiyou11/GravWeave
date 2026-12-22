//! Minimum bending energy on a hierarchy of refined grids.
//! Off-node weights match first and second Taylor moments of the Laplacian
//! (Briggs 1974, Smith & Wessel 1990). Mirror residuals after removing a plane.
use std::sync::atomic::{AtomicI32, Ordering};
#[derive(Clone, Copy, Default)]
struct Observation {
    x: f64,
    y: f64,
    z: f64,
}
fn relax(
    u: &mut [f64],
    nx: usize,
    ny: usize,
    obs: &[Observation],
    ratio: f64,
    flag: &AtomicI32,
) -> f64 {
    let r = ratio;
    let s = 2. * (1. + r);
    let c = 2. * (1. + r * r);
    let workers = if u.len() < 65536 {
        1
    } else {
        std::thread::available_parallelism()
            .map_or(1, |v| v.get())
            .min(12)
            .min(ny / 4)
            .max(1)
    };
    let lines = ny.div_ceil(workers);
    // Snapshot the two halo rows on either side of each block for block SOR.
    let halos: Vec<_> = (0..ny)
        .step_by(lines)
        .map(|start| {
            let end = (start + lines).min(ny);
            (
                u[start.saturating_sub(2) * nx..start * nx].to_vec(),
                u[end * nx..(end + 2).min(ny) * nx].to_vec(),
            )
        })
        .collect();
    std::thread::scope(|scope| {
        let mut handles = vec![];
        for (block, (rows, (lower, upper))) in u.chunks_mut(lines * nx).zip(halos).enumerate() {
            handles.push(scope.spawn(move || {
                let start = block * lines;
                let mut delta = 0f64;
                for i in 0..rows.len() {
                    if i % nx == 0 && flag.load(Ordering::Relaxed) != 0 {
                        break;
                    }
                    let x = i % nx;
                    let y = start + i / nx;
                    let p = obs[start * nx + i];
                    if p.x == 0. && p.y == 0. {
                        rows[i] = p.z;
                        continue;
                    }
                    let get = |a: isize, b: isize| {
                        let reflect = |v: usize, d: isize, n: usize| {
                            let t = (v as isize + d).unsigned_abs();
                            if t >= n {
                                2 * (n - 1) - t
                            } else {
                                t
                            }
                        };
                        let j = reflect(y, b, ny) * nx + reflect(x, a, nx);
                        if j < start * nx {
                            lower[lower.len() + j - start * nx]
                        } else if j >= start * nx + rows.len() {
                            upper[j - start * nx - rows.len()]
                        } else {
                            rows[j - start * nx]
                        }
                    };
                    let near = get(-1, 0) + get(1, 0) + r * (get(0, -1) + get(0, 1));
                    let far = get(-2, 0)
                        + get(2, 0)
                        + r * r * (get(0, -2) + get(0, 2))
                        + 2. * r * (get(-1, -1) + get(-1, 1) + get(1, -1) + get(1, 1));
                    let next = if p.x.is_nan() {
                        (2. * s * near - far) / (c + s * s)
                    } else {
                        let (a, b) = (p.x.abs(), p.y.abs());
                        let (sx, sy) =
                            (if p.x < 0. { -1 } else { 1 }, if p.y < 0. { -1 } else { 1 });
                        let d = a + b;
                        let w = s / (d * (1. + d));
                        let west = 2. - w * a * d;
                        let south = 2. * r - w * b * d;
                        let pair = w * a * b;
                        let skew = west - w * a;
                        let nw = (pair - skew) * 0.5;
                        let se = pair - nw;
                        let sum = nw * get(-sx, sy)
                            + west * get(-sx, 0)
                            + south * get(0, -sy)
                            + se * get(sx, -sy)
                            + w * p.z;
                        (s * (near + sum) - far) / (c + s * (pair + west + south + w))
                    };
                    let step = 1.15 * (next - rows[i]);
                    rows[i] += step;
                    delta = delta.max(step.abs());
                }
                delta
            }));
        }
        handles
            .into_iter()
            .map(|h| h.join().unwrap_or(f64::INFINITY))
            .fold(0., f64::max)
    })
}
fn compute(data: &[f64], dst: &mut [f64], cancel: &AtomicI32) -> i32 {
    if data.len() < 15 || (data.len() - 6) % 3 != 0 || !data.iter().all(|x| x.is_finite()) {
        return -1;
    }
    let (w, h) = (data[0] as usize, data[1] as usize);
    if !(4..=2048).contains(&w)
        || !(4..=2048).contains(&h)
        || dst.len() != w * h + 2
        || data[4] <= 0.
        || data[5] <= 0.
    {
        return -1;
    }
    let points: Vec<_> = data[6..]
        .chunks_exact(3)
        .map(|p| [(p[0] - data[2]) / data[4], (p[1] - data[3]) / data[5], p[2]])
        .collect();
    if points
        .iter()
        .any(|p| p[0] < -1e-6 || p[0] > 1.000001 || p[1] < -1e-6 || p[1] > 1.000001)
    {
        return -1;
    }
    let mean: [f64; 3] =
        std::array::from_fn(|j| points.iter().map(|v| v[j]).sum::<f64>() / points.len() as f64);
    let moment = |j: usize, k: usize| {
        points
            .iter()
            .map(|v| (v[j] - mean[j]) * (v[k] - mean[k]))
            .sum::<f64>()
    };
    let (xx, xy, yy, xz, yz) = (
        moment(0, 0),
        moment(0, 1),
        moment(1, 1),
        moment(0, 2),
        moment(1, 2),
    );
    let det = xx * yy - xy * xy;
    if det <= 1e-12 * xx * yy {
        return -1;
    }
    let plane = |x: f64, y: f64| {
        mean[2] + ((x - mean[0]) * (xz * yy - yz * xy) + (y - mean[1]) * (yz * xx - xz * xy)) / det
    };
    let tol = 1e-6
        * points
            .iter()
            .map(|p| (p[2] - mean[2]).abs())
            .fold(1e-12, f64::max);
    let mut levels = vec![(w, h)];
    while let Some(&(a, b)) = levels.last() {
        if a.min(b) <= 17 {
            break;
        }
        levels.push((a / 2 + 1, b / 2 + 1));
    }
    let (mut old, mut ow, mut oh) = (Vec::<f64>::new(), 0, 0);
    let mut it = 0;
    let mut delta = 0.;
    for (nx, ny) in levels.into_iter().rev() {
        let mut u = vec![0.; nx * ny];
        let mut obs = vec![
            Observation {
                x: f64::NAN,
                y: 0.,
                z: 0.
            };
            nx * ny
        ];
        let (sx, sy) = ((nx - 1) as f64, (ny - 1) as f64);
        if ow > 0 {
            for (i, value) in u.iter_mut().enumerate() {
                let x = (i % nx) as f64 / sx * (ow - 1) as f64;
                let y = (i / nx) as f64 / sy * (oh - 1) as f64;
                let a = (x as usize).min(ow - 2);
                let b = (y as usize).min(oh - 2);
                let mix = |j| old[j] + (x - a as f64) * (old[j + 1] - old[j]);
                let j = b * ow + a;
                *value = mix(j) + (y - b as f64) * (mix(j + ow) - mix(j));
            }
        }
        for &[x, y, z] in &points {
            let (a, b) = ((x * sx).round() as usize, (y * sy).round() as usize);
            let row = &mut obs[b * nx + a];
            let (dx, dy) = (x * sx - a as f64, y * sy - b as f64);
            if row.x.is_nan() || dx * dx + dy * dy < row.x * row.x + row.y * row.y {
                *row = Observation {
                    x: dx,
                    y: dy,
                    z: z - plane(x, y),
                };
                if dx.abs() + dy.abs() < 1e-7 {
                    row.x = 0.;
                    row.y = 0.;
                    u[b * nx + a] = row.z;
                }
            }
        }
        let r = (data[4] * sy / (data[5] * sx)).powi(2);
        for _ in 0..if nx * ny > 65536 { 450 } else { 1200 } {
            if cancel.load(Ordering::Relaxed) != 0 {
                return 1;
            }
            delta = relax(&mut u, nx, ny, &obs, r, cancel);
            it += 1;
            if delta <= tol {
                break;
            }
            if !delta.is_finite() || delta > 1e15 * tol {
                return -3;
            }
        }
        old = u;
        ow = nx;
        oh = ny;
    }
    for i in 0..w * h {
        dst[i] = old[i]
            + plane(
                (i % w) as f64 / (w - 1) as f64,
                (i / w) as f64 / (h - 1) as f64,
            );
    }
    dst[w * h] = if delta <= tol {
        it as f64
    } else {
        -(it as f64)
    };
    dst[w * h + 1] = delta;
    0
}
#[no_mangle]
pub unsafe extern "C" fn briggs(
    input: *const f64,
    len: usize,
    out: *mut f64,
    count: usize,
    cancel: &AtomicI32,
) -> i32 {
    if input.is_null() || out.is_null() || count > 2048 * 2048 + 2 || len > 3000006 {
        return -1;
    }
    compute(
        std::slice::from_raw_parts(input, len),
        std::slice::from_raw_parts_mut(out, count),
        cancel,
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn irregular_plane() {
        let data = [
            17., 15., 0., 0., 4., 7., 0., 0., 1., 4., 0., 5., 0., 7., 15., 2.33, 2.45, 8.23,
        ];
        let mut out = vec![0.; 257];
        let stop = AtomicI32::new(0);
        assert_eq!(compute(&data, &mut out, &stop), 0);
        assert!((out[254] - 19.).abs() < 1e-7);
    }
}
