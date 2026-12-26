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
#[inline]
fn target(p: Observation, r: f64, get: impl Fn(isize, isize) -> f64) -> f64 {
    let s = 2. * (1. + r);
    let c = 2. * (1. + r * r);
    let near = get(-1, 0) + get(1, 0) + r * (get(0, -1) + get(0, 1));
    let far = get(-2, 0)
        + get(2, 0)
        + r * r * (get(0, -2) + get(0, 2))
        + 2. * r * (get(-1, -1) + get(-1, 1) + get(1, -1) + get(1, 1));
    let next = if p.x.is_nan() {
        (2. * s * near - far) / (c + s * s)
    } else {
        let (a, b) = (p.x.abs(), p.y.abs());
        let (sx, sy) = (if p.x < 0. { -1 } else { 1 }, if p.y < 0. { -1 } else { 1 });
        let d = a + b;
        let w = s / (d * (1. + d));
        let west = 2. - w * a * d;
        let south = 2. * r - w * b * d;
        let pair = w * a * b;
        let skew = west - w * a;
        let nw = (pair - skew) * 0.5;
        let se = pair - nw;
        if west < 0. || south < 0. {
            // Extreme anisotropic off-node fallback: convex positive blend avoids axial weight sign flips.
            let bg = (2. * s * near - far) / (c + s * s);
            let alpha = 1. / (1. + a * a + b * b);
            alpha * p.z + (1. - alpha) * bg
        } else {
            let sum = nw * get(-sx, sy)
                + west * get(-sx, 0)
                + south * get(0, -sy)
                + se * get(sx, -sy)
                + w * p.z;
            (s * (near + sum) - far) / (c + s * (pair + west + south + w))
        }
    };
    next
}
fn relax(
    u: &mut [f64],
    nx: usize,
    ny: usize,
    obs: &[Observation],
    ratio: f64,
    flag: &AtomicI32,
    rhs: Option<&[f64]>,
) -> f64 {
    let r = ratio;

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
            let mut smooth = move || {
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
                    let next = target(p, r, get) + rhs.map_or(0., |f| f[start * nx + i]);
                    let step = 1.15 * (next - rows[i]);
                    rows[i] += step;
                    delta = delta.max(step.abs());
                }
                delta
            };
            if workers == 1 {
                return smooth();
            }
            handles.push(scope.spawn(smooth));
        }
        handles
            .into_iter()
            .map(|h| h.join().unwrap_or(f64::INFINITY))
            .fold(0., f64::max)
    })
}
// Residual of the normalized stencil, including the exact off-node equation.
fn residual(
    u: &[f64],
    nx: usize,
    ny: usize,
    obs: &[Observation],
    r: f64,
    rhs: Option<&[f64]>,
    flag: &AtomicI32,
) -> Vec<f64> {
    let mut out = vec![0.; u.len()];
    for (i, v) in out.iter_mut().enumerate() {
        if i % nx == 0 && flag.load(Ordering::Relaxed) != 0 {
            break;
        }
        let p = obs[i];
        if p.x == 0. && p.y == 0. {
            continue;
        }
        let reflect = |x: usize, d: isize, n: usize| {
            let a = (x as isize + d).unsigned_abs();
            if a >= n {
                2 * (n - 1) - a
            } else {
                a
            }
        };
        *v = target(p, r, |a, b| {
            u[reflect(i / nx, b, ny) * nx + reflect(i % nx, a, nx)]
        }) - u[i]
            + rhs.map_or(0., |f| f[i]);
    }
    out
}
fn prolong(old: &[f64], ow: usize, oh: usize, u: &mut [f64], nx: usize, ny: usize) {
    for (i, value) in u.iter_mut().enumerate() {
        let x = (i % nx) as f64 / (nx - 1) as f64 * (ow - 1) as f64;
        let y = (i / nx) as f64 / (ny - 1) as f64 * (oh - 1) as f64;
        let a = (x as usize).min(ow - 2);
        let b = (y as usize).min(oh - 2);
        let mix = |j: usize| old[j] + (x - a as f64) * (old[j + 1] - old[j]);
        let j = b * ow + a;
        *value += mix(j) + (y - b as f64) * (mix(j + ow) - mix(j));
    }
}
// Rediscretized error equation. Restrict with bilinear weights and the
// fourth-power mesh scaling of the biharmonic operator.
fn correct(
    u: &mut [f64],
    nx: usize,
    ny: usize,
    obs: &[Observation],
    r: f64,
    rhs: Option<&[f64]>,
    flag: &AtomicI32,
) -> bool {
    if nx.min(ny) < 17 || flag.load(Ordering::Relaxed) != 0 {
        return false;
    }
    let (w, h) = (nx / 2 + 1, ny / 2 + 1);
    let sx = (nx - 1) as f64 / (w - 1) as f64;
    let sy = (ny - 1) as f64 / (h - 1) as f64;
    let mut coarse = vec![
        Observation {
            x: f64::NAN,
            y: 0.,
            z: 0.
        };
        w * h
    ];
    let mut weights = vec![0.; w * h];
    let mut force = vec![0.; w * h];
    let fine = residual(u, nx, ny, obs, r, rhs, flag);
    let norm = |a: &[f64]| a.iter().map(|x| x * x).sum::<f64>();
    let before = norm(&fine);
    if !(before > 0.) {
        return false;
    }
    for (i, p) in obs.iter().enumerate() {
        if i % nx == 0 && flag.load(Ordering::Relaxed) != 0 {
            return false;
        }
        let x = (i % nx) as f64 / sx;
        let y = (i / nx) as f64 / sy;
        if !p.x.is_nan() {
            coarse[y.round() as usize * w + x.round() as usize] = Observation::default();
        }
        let a = (x as usize).min(w - 2);
        let b = (y as usize).min(h - 2);
        let (tx, ty) = (x - a as f64, y - b as f64);
        for (j, k) in [
            (0, (1. - tx) * (1. - ty)),
            (1, tx * (1. - ty)),
            (w, (1. - tx) * ty),
            (w + 1, tx * ty),
        ] {
            weights[b * w + a + j] += k;
            force[b * w + a + j] += fine[i] * k;
        }
    }
    drop(fine);
    for (f, v) in force.iter_mut().zip(weights) {
        *f *= sx.powi(4) / v;
    }
    let mut error = vec![0.; w * h];
    let ratio = r * (sx / sy).powi(2);
    let sweeps = if w.min(h) < 17 { 15 } else { 3 };
    for _ in 0..sweeps {
        relax(&mut error, w, h, &coarse, ratio, flag, Some(&force));
    }
    correct(&mut error, w, h, &coarse, ratio, Some(&force), flag);
    for _ in 0..sweeps {
        relax(&mut error, w, h, &coarse, ratio, flag, Some(&force));
    }
    if flag.load(Ordering::Relaxed) != 0 {
        return false;
    }
    let mut trial = u.to_vec();
    prolong(&error, w, h, &mut trial, nx, ny);
    for _ in 0..4 {
        relax(&mut trial, nx, ny, obs, r, flag, rhs);
    }
    let after = norm(&residual(&trial, nx, ny, obs, r, rhs, flag));
    // Discard unstable coarse corrections near sparse or anisotropic constraints.
    if after < before && flag.load(Ordering::Relaxed) == 0 {
        u.copy_from_slice(&trial);
        return true;
    }
    false
}
fn correct_counted(
    u: &mut [f64],
    nx: usize,
    ny: usize,
    obs: &[Observation],
    r: f64,
    rhs: Option<&[f64]>,
    flag: &AtomicI32,
) -> (bool, usize) {
    let ok = correct(u, nx, ny, obs, r, rhs, flag);
    (ok, 4)
}
// Highly unequal cell spacings leave line-parallel modes almost unchanged
// by point relaxation. For small grids solve the same fixed-point equations
// in band storage. Bad pivots or an inaccurate solution fall back to SOR.
fn anisotropic_grid(
    nx: usize,
    ny: usize,
    obs: &[Observation],
    ratio: f64,
    tolerance: f64,
    flag: &AtomicI32,
) -> Option<Vec<f64>> {
    let n = nx * ny;
    if n > 4096 || (0.015625..=64.0).contains(&ratio) {
        return None;
    }
    let short = nx.min(ny);
    let half = short * 2;
    let width = half * 2 + 1;
    let order = |x: usize, y: usize| if nx <= ny { y * nx + x } else { x * ny + y };
    let reflect = |x: usize, d: isize, len: usize| {
        let j = (x as isize + d).unsigned_abs();
        if j >= len {
            2 * (len - 1) - j
        } else {
            j
        }
    };
    let mut band = vec![0.; width * n];
    let mut b = vec![0.; n];
    for (i, &p) in obs.iter().enumerate() {
        let (x, y) = (i % nx, i / nx);
        if x == 0 && flag.load(Ordering::Relaxed) != 0 {
            return None;
        }
        let row = order(x, y);
        band[row * width + half] = 1.;
        if p.x == 0. && p.y == 0. {
            b[row] = p.z;
            continue;
        }
        b[row] = target(p, ratio, |_, _| 0.);
        let homogeneous = Observation { z: 0., ..p };
        for dy in -2isize..=2 {
            for dx in -2isize..=2 {
                if dx.abs() + dy.abs() > 2 || (dx == 0 && dy == 0) {
                    continue;
                }
                let col = order(reflect(x, dx, nx), reflect(y, dy, ny));
                let coeff = target(
                    homogeneous,
                    ratio,
                    |a, c| if (dx, dy) == (a, c) { 1. } else { 0. },
                );
                band[row * width + half + col - row] -= coeff;
            }
        }
    }
    for k in 0..n {
        if k % short == 0 && flag.load(Ordering::Relaxed) != 0 {
            return None;
        }
        let diagonal = k * width + half;
        let pivot = band[diagonal];
        if !pivot.is_finite() || pivot.abs() < 1e-12 {
            return None;
        }
        let end = (k + half + 1).min(n);
        for row in k + 1..end {
            let start = row * width + half + k - row;
            let f = band[start] / pivot;
            if f == 0. {
                continue;
            }
            for t in 1..end - k {
                band[start + t] -= f * band[diagonal + t];
            }
            b[row] -= f * b[k];
        }
    }
    for k in (0..n).rev() {
        let diagonal = k * width + half;
        for j in k + 1..(k + half + 1).min(n) {
            b[k] -= band[diagonal + j - k] * b[j];
        }
        b[k] /= band[diagonal];
        if !b[k].is_finite() {
            return None;
        }
    }
    let result: Vec<_> = (0..n).map(|i| b[order(i % nx, i / nx)]).collect();
    residual(&result, nx, ny, obs, ratio, None, flag)
        .iter()
        .all(|v| v.abs() <= tolerance)
        .then_some(result)
}
fn compute(data: &[f64], dst: &mut [f64], cancel: &AtomicI32) -> i32 {
    solve(data, dst, cancel, true)
}
fn solve(data: &[f64], dst: &mut [f64], cancel: &AtomicI32, cycles: bool) -> i32 {
    if data.len() < 15 || (data.len() - 6) % 3 != 0 || !data.iter().all(|x| x.is_finite()) {
        return -1;
    }
    if !data[0].is_finite()
        || !data[1].is_finite()
        || data[0] < 0.
        || data[1] < 0.
        || data[0].fract() != 0.
        || data[1].fract() != 0.
    {
        return -1;
    }
    let (w, h) = (data[0] as usize, data[1] as usize);
    if !(4..=4096).contains(&w)
        || !(4..=4096).contains(&h)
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
        let mut counts = vec![0u32; nx * ny];
        let (sx, sy) = ((nx - 1) as f64, (ny - 1) as f64);
        if ow > 0 {
            prolong(&old, ow, oh, &mut u, nx, ny);
        }
        for &[x, y, z] in &points {
            let (a, b) = ((x * sx).round() as usize, (y * sy).round() as usize);
            let idx = b * nx + a;
            let row = &mut obs[idx];
            let (mut dx, mut dy) = (x * sx - a as f64, y * sy - b as f64);
            if dx.abs() + dy.abs() < 1e-7 {
                dx = 0.;
                dy = 0.;
            }
            let zr = z - plane(x, y);
            let d2 = dx * dx + dy * dy;
            let cur_d2 = row.x * row.x + row.y * row.y;
            if row.x.is_nan() || d2 + 1e-18 < cur_d2 {
                *row = Observation {
                    x: dx,
                    y: dy,
                    z: zr,
                };
                counts[idx] = 1;
                if dx == 0. && dy == 0. {
                    u[idx] = row.z;
                }
            } else if (d2 - cur_d2).abs() <= 1e-18
                && (dx - row.x).abs() <= 1e-9
                && (dy - row.y).abs() <= 1e-9
            {
                let c = counts[idx] as f64;
                row.z = (row.z * c + zr) / (c + 1.);
                counts[idx] = counts[idx].saturating_add(1);
                if row.x == 0. && row.y == 0. {
                    u[idx] = row.z;
                }
            }
        }
        let r = (data[4] * sy / (data[5] * sx)).powi(2);
        if cycles {
            if let Some(exact) = anisotropic_grid(nx, ny, &obs, r, tol, cancel) {
                u = exact;
            }
        }
        for sweep in 0..if nx * ny > 65536 { 450 } else { 1200 } {
            if cancel.load(Ordering::Relaxed) != 0 {
                return 1;
            }
            if cycles && sweep % 24 == 8 {
                let (_, inner) = correct_counted(&mut u, nx, ny, &obs, r, None, cancel);
                it += inner;
            }
            delta = relax(&mut u, nx, ny, &obs, r, cancel, None);
            if cancel.load(Ordering::Relaxed) != 0 {
                return 1;
            }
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
    if input.is_null() || out.is_null() || count > 4096 * 4096 + 2 || len > 3000006 {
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
    fn strong_anisotropy_both_axes() {
        let flag = AtomicI32::new(0);
        for &(nx, ny) in &[(41usize, 33usize), (33, 41)] {
            let (sx, sy) = if nx > ny { (20., 1.) } else { (1., 20.) };
            let mut data = vec![
                nx as f64,
                ny as f64,
                0.,
                0.,
                (nx - 1) as f64 * sx,
                (ny - 1) as f64 * sy,
            ];
            for y in (0..ny).step_by(8) {
                for x in (0..nx).step_by(8) {
                    data.extend([
                        x as f64 * sx,
                        y as f64 * sy,
                        (x as f64 * 0.17).sin() + (y as f64 * 0.12).cos(),
                    ]);
                }
            }
            let mut out = vec![0.; nx * ny + 2];
            assert_eq!(compute(&data, &mut out, &flag), 0);
            assert!(out[nx * ny] > 0. && out[nx * ny + 1] < 1e-5);
            for p in data[6..].chunks_exact(3) {
                let i = (p[1] / sy) as usize * nx + (p[0] / sx) as usize;
                assert!((out[i] - p[2]).abs() < 1e-8);
            }
        }
    }
    #[test]
    fn vcycle_comparison() {
        let mut data = vec![65., 57., 0., 0., 64., 56.];
        for j in 0..8 {
            for i in 0..9 {
                let x = if i == 0 || i == 8 {
                    8. * i as f64
                } else {
                    8. * i as f64 + 0.22
                };
                let y = 8. * j as f64;
                data.extend([x, y, (x / 16.).sin() * (y / 19.).cos()]);
            }
        }
        let mut reference = vec![0.; 65 * 57 + 2];
        let mut result = reference.clone();
        let flag = AtomicI32::new(0);
        for (cycles, out) in [(false, &mut reference), (true, &mut result)] {
            let clock = std::time::Instant::now();
            assert_eq!(solve(&data, out, &flag, cycles), 0);
            println!(
                "cycles={cycles} sweeps={} delta={} {:?}",
                out[65 * 57],
                out[65 * 57 + 1],
                clock.elapsed()
            );
            assert!(out[65 * 57] > 0.);
        }
        let err = result[..65 * 57]
            .iter()
            .zip(&reference)
            .map(|(a, b)| (a - b).abs())
            .fold(0., f64::max);
        println!("maximum difference {err}");
        assert!(err < 0.002);
        assert!(result[65 * 57] < reference[65 * 57]);
    }
    #[test]
    fn sparse_boundaries_and_cancel() {
        let input = [
            48., 37., 0., 0., 47., 36., 0., 0., 1., 47., 0., -1., 0., 36., -2., 47., 36., 3.,
            25.31, 13.18, 0.8,
        ];
        let flag = AtomicI32::new(0);
        let mut out = vec![0.; 48 * 37 + 2];
        assert_eq!(compute(&input, &mut out, &flag), 0);
        for (i, v) in [(0, 1.), (47, -1.), (48 * 36, -2.), (48 * 37 - 1, 3.)] {
            assert!((out[i] - v).abs() < 1e-12);
        }
        assert!(out.iter().all(|v| v.is_finite()));
        flag.store(1, Ordering::Relaxed);
        assert_eq!(compute(&input, &mut out, &flag), 1);
    }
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
