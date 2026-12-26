//! Real-input plane FFT. Keep only nonnegative east frequencies between passes.
use std::f64::consts::TAU;
use std::sync::atomic::{AtomicI32, Ordering};
type C = [f64; 2];
fn fft(a: &mut [C], inverse: bool) {
    let n = a.len();
    for i in 1..n {
        let j = i.reverse_bits() >> (usize::BITS - n.trailing_zeros());
        if i < j {
            a.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let (s, c) = ((if inverse { TAU } else { -TAU }) / len as f64).sin_cos();
        for block in a.chunks_exact_mut(len) {
            let (u, v) = block.split_at_mut(len / 2);
            let (mut re, mut im) = (1., 0.);
            for (x, y) in u.iter_mut().zip(v) {
                let [r, t] = *x;
                let a = re * y[0] - im * y[1];
                let b = im * y[0] + re * y[1];
                *x = [r + a, t + b];
                *y = [r - a, t - b];
                (re, im) = (re * c - im * s, re * s + im * c);
            }
        }
        len *= 2;
    }
    if inverse {
        for x in a {
            x[0] /= n as f64;
            x[1] /= n as f64;
        }
    }
}
fn parallel<T: Send>(
    data: &mut [T],
    width: usize,
    cancel: &AtomicI32,
    func: impl Fn(usize, &mut [T]) + Sync,
) {
    let workers = std::thread::available_parallelism()
        .map_or(1, |n| n.get())
        .min(16);
    let chunk = (data.len() / width).div_ceil(workers);
    std::thread::scope(|s| {
        for (b, slice) in data.chunks_mut(width * chunk).enumerate() {
            let f = &func;
            s.spawn(move || {
                for (i, row) in slice.chunks_exact_mut(width).enumerate() {
                    if cancel.load(Ordering::Relaxed) != 0 {
                        break;
                    }
                    f(b * chunk + i, row)
                }
            });
        }
    });
}
fn extend(i: usize, n: usize, m: usize, get: impl Fn(usize) -> f64) -> f64 {
    let start = (m - n) / 2;
    if (start..start + n).contains(&i) {
        return get(i - start);
    }
    let d = if i < start {
        start - i
    } else {
        i - start - n + 1
    };
    let base = (get(0) + get(n - 1)) / 2.;
    let width = start.min(n - 1);
    if d >= width {
        return base;
    }
    let (e, j) = if i < start {
        (0, d)
    } else {
        (n - 1, n - 1 - d)
    };
    base + (2. * get(e) - get(j) - base)
        * (0.5 + 0.5 * (std::f64::consts::PI * d as f64 / width as f64).cos())
}
// Match the desktop's logarithmic candidate scan. Interior columns
// represent a conjugate pair in the full real-input spectrum.
fn damping(b: &[C], w: usize, h: usize, data: &[f64], cancel: &AtomicI32) -> Option<(f64, bool)> {
    let mut bins = vec![(0., 0.); 2049];
    let de = TAU / (w as f64 * data[2]);
    let dn = TAU / (h as f64 * data[3]);
    for (x, col) in b.chunks_exact(h).enumerate() {
        if cancel.load(Ordering::Relaxed) != 0 {
            return None;
        }
        let weight = if x == 0 || x == w / 2 { 1. } else { 2. };
        for (y, &[r, i]) in col.iter().enumerate() {
            if x == 0 && y == 0 {
                continue;
            }
            let kd = data[5] * (x as f64 * de).hypot(y.min(h - y) as f64 * dn);
            let bin = &mut bins[((kd * 128.).round() as usize).min(2048)];
            bin.0 += weight;
            bin.1 += weight * (r * r + i * i);
        }
    }
    let mut path = Vec::new();
    for i in 0..=32 {
        let alpha = 10f64.powf(-8. + i as f64 / 4.);
        let (mut residual, mut norm, mut trace) = (0., 0., 0.);
        for (j, &(count, power)) in bins.iter().enumerate() {
            if count == 0. {
                continue;
            }
            let a = (-(j as f64) / 128.).exp();
            let gain = (1. + alpha) * a / (a * a + alpha);
            let err = 1. - a * gain;
            residual += power * err * err;
            norm += power * gain * gain;
            trace += count * err;
        }
        if !(residual.is_finite()
            && norm.is_finite()
            && trace.is_finite()
            && residual > 0.
            && norm > 0.
            && trace > 0.)
        {
            return Some((0.0025, true));
        }
        let score = residual / (trace * trace);
        if !score.is_finite() {
            return Some((0.0025, true));
        }
        path.push((alpha, residual.ln(), norm.ln(), score));
    }
    if data[6] == -1. {
        return Some((
            path.iter().min_by(|a, b| a.3.total_cmp(&b.3)).unwrap().0,
            false,
        ));
    }
    let (mut best, mut selected) = (0., 0.0025);
    for triple in path.windows(3) {
        let (a, b, c) = (triple[0], triple[1], triple[2]);
        let (u, v, s, t) = (b.1 - a.1, b.2 - a.2, c.1 - b.1, c.2 - b.2);
        let k = 2. * (u * t - v * s) / (u.hypot(v) * s.hypot(t) * (u + s).hypot(v + t));
        if k > best {
            best = k;
            selected = b.0;
        }
    }
    Some((selected, best == 0.))
}
fn run(data: &[f64], dst: &mut [f64], cancel: &AtomicI32) -> i32 {
    let auto = data.len() >= 10 && data[4] == 1. && (data[6] == -1. || data[6] == -2.);
    let extra = if auto { 2 } else { 0 };
    if data.len() + extra != dst.len() + 10 || !data.iter().all(|v| v.is_finite()) {
        return -1;
    }
    let (dst, diagnostic) = dst.split_at_mut(dst.len() - extra);
    if !data[0].is_finite()
        || !data[1].is_finite()
        || data[0] < 0.
        || data[1] < 0.
        || data[0].fract() != 0.
        || data[1].fract() != 0.
    {
        return -1;
    }
    let (nx, ny) = (data[0] as usize, data[1] as usize);
    if !(4..=4096).contains(&nx)
        || !(4..=4096).contains(&ny)
        || nx * ny != dst.len()
        || data[2] <= 0.
        || data[3] <= 0.
    {
        return -1;
    }
    let (op, d, alpha) = (data[4] as usize, data[5], data[6]);
    if op > 15
        || op as f64 != data[4]
        || (matches!(op, 0 | 1 | 8..=11) && d <= 0.)
        || (op == 1 && !auto && !(1e-8..=1.).contains(&alpha))
        || matches!(op, 3 | 4) && (data[7] < 0. || data[8] <= data[7] || data[9] <= 0.)
        || op == 5 && (alpha <= 0. || data[6..10].windows(2).any(|p| p[0] >= p[1]))
        || matches!(op, 6..=8) && !(0.0..=180.).contains(&alpha)
        || matches!(op, 6 | 7) && !(1.0..=64.).contains(&data[7])
        || op == 8 && (d > 1. || data[7] <= 0. || data[8] <= 0.)
        || matches!(op, 9..=11) && (alpha.abs() > 90. || data[7].abs() > 180.)
        || op == 10 && (!(1.0..=90.).contains(&data[8]) || data[8] < alpha.abs())
        || op == 11 && data[9] == 0.
    {
        return -1;
    }
    let (w, h) = (
        (2 * (nx - 1)).next_power_of_two(),
        (2 * (ny - 1)).next_power_of_two(),
    );
    let k = w / 2 + 1;
    let mirrored = op == 2 || op >= 5;
    let ox = (w - nx) / 2;
    let oy = (h - ny) / 2;
    let src = &data[10..];
    let mut a = vec![[0.; 2]; h * k];
    parallel(&mut a, k, cancel, |y, row| {
        let mut buf = vec![[0.; 2]; w];
        for (x, v) in buf.iter_mut().enumerate() {
            v[0] = if mirrored {
                src[y.min(h - y).min(ny - 1) * nx + x.min(w - x).min(nx - 1)]
            } else {
                extend(y, ny, h, |j| extend(x, nx, w, |i| src[j * nx + i]))
            };
        }
        fft(&mut buf, false);
        row.copy_from_slice(&buf[..k]);
    });
    if cancel.load(Ordering::Relaxed) != 0 {
        return 1;
    }
    let mut b = vec![[0.; 2]; k * h];
    parallel(&mut b, h, cancel, |x, col| {
        for (y, v) in col.iter_mut().enumerate() {
            *v = a[y * k + x];
        }
        fft(col, false);
    });
    drop(a);
    if cancel.load(Ordering::Relaxed) != 0 {
        return 1;
    }
    let alpha = if auto {
        let Some((value, fallback)) = damping(&b, w, h, data, cancel) else {
            return 1;
        };
        diagnostic[0] = value;
        diagnostic[1] = if fallback { 1. } else { 0. };
        value
    } else {
        alpha
    };
    let de = TAU / (w as f64 * data[2]);
    let dn = TAU / (h as f64 * data[3]);
    if op == 15 {
        let limit = (TAU / 2.) / data[2].max(data[3]);
        let dr = de.max(dn);
        let mut bins = vec![[0.; 3]; w.min(h) / 2 + 2];
        for (x, col) in b.chunks_exact(h).enumerate() {
            if cancel.load(Ordering::Relaxed) != 0 {
                return 1;
            }
            let weight = if x == 0 || x == w / 2 { 1. } else { 2. };
            for (y, &[re, im]) in col.iter().enumerate() {
                let r = (x as f64 * de).hypot(y.min(h - y) as f64 * dn);
                if r == 0. || r > limit*(1.+8.*f64::EPSILON) {
                    continue;
                }
                let index = ((r / dr + 8.*f64::EPSILON*(r/dr).max(1.)).round() as usize).max(1);
                let bucket = &mut bins[index];
                bucket[0] += weight * r;
                bucket[1] += weight * (re * re + im * im) / ((w * h) as f64).powi(2);
                bucket[2] += weight;
            }
        }
        dst.fill(0.);
        let mut count = 0;
        for [freq, power, n] in bins {
            if n > 0. {
                let off = 1 + 3 * count;
                if off + 3 > dst.len() || !power.is_finite() {
                    return -3;
                }
                dst[off..off + 3].copy_from_slice(&[freq / n, power / n, n]);
                count += 1;
            }
        }
        dst[0] = count as f64;
        return 0;
    }
    let (ux, uy) = alpha.to_radians().sin_cos();
    let (sd, cd) = data[7].to_radians().sin_cos();
    let (sa, ca) = data[8].to_radians().sin_cos();
    let passes = match op {
        12 => 2,
        13 | 14 => 3,
        _ => 1,
    };
    // Reuse the forward half spectrum for the derivative components.
    let mut scratch = if passes > 1 {
        vec![[0.; 2]; b.len()]
    } else {
        vec![]
    };
    for pass in 0..passes {
        let filtered = if pass + 1 == passes {
            &mut b
        } else {
            scratch.copy_from_slice(&b);
            &mut scratch
        };
        parallel(filtered, h, cancel, |x, col| {
            let east = x as f64 * de;
            for (y, v) in col.iter_mut().enumerate() {
                let north = if y > h / 2 {
                    -((h - y) as f64) * dn
                } else {
                    y as f64 * dn
                };
                let r = east.hypot(north);
                let e = if x == w / 2 { 0. } else { east };
                let n = if y == h / 2 { 0. } else { north };
                let symmetric = |f: &dyn Fn(f64) -> f64| {
                    if x == w / 2 || y == h / 2 {
                        (f(east) + f(-east)) / 2.
                    } else {
                        f(east)
                    }
                };
                let mut im = 0.;
                let re = match op {
                    0 => (-d * r).exp(),
                    1 => {
                        let q = (-d * r).exp();
                        (1. + alpha) * q / (q * q + alpha)
                    }
                    2 => r,
                    3 | 4 => {
                        let ratio = data[9] * (-2. * r * (data[8] - data[7])).exp();
                        if op == 3 {
                            1. / (1. + ratio)
                        } else {
                            ratio / (1. + ratio)
                        }
                    }
                    5 => {
                        let wave = TAU / r;
                        let ramp = |t: f64| 0.5 - 0.5 * (t * TAU / 2.).cos();
                        if wave <= alpha || wave >= data[9] {
                            0.
                        } else if wave < data[7] {
                            ramp((wave - alpha) / (data[7] - alpha))
                        } else if wave > data[8] {
                            ramp((data[9] - wave) / (data[9] - data[8]))
                        } else {
                            1.
                        }
                    }
                    6 | 7 => {
                        if r == 0. {
                            1.
                        } else {
                            let gain = symmetric(&|a| {
                                ((a * ux + north * uy).abs() / r).min(1.).powf(data[7])
                            });
                            if op == 6 {
                                gain
                            } else {
                                1. - gain
                            }
                        }
                    }
                    8 => {
                        1. - d * symmetric(&|a| {
                            (-0.5 * ((a * ux + north * uy) * data[7]).powi(2)).exp()
                                * -(-0.5 * ((a * uy - north * ux) * data[8]).powi(2)).exp_m1()
                        })
                    }
                    9..=11 => {
                        if r == 0. {
                            if op == 11 {
                                0.
                            } else {
                                1.
                            }
                        } else {
                            let dir = (e * sd + n * cd) / r;
                            let q = uy * dir;
                            let (a, t) = (ux * ux - q * q, 2. * ux * q);
                            let scale = match op {
                                10 => a.hypot(t) / (sa * sa + (ca * dir).powi(2)),
                                11 => 6.67430e-8 * data[9] / r,
                                _ => 1.,
                            } / (a * a + t * t + d * d);
                            im = -t * scale;
                            a * scale
                        }
                    }
                    _ => {
                        if pass == 2 {
                            r
                        } else {
                            im = if pass == 0 { e } else { n };
                            0.
                        }
                    }
                };
                *v = [v[0] * re - v[1] * im, v[0] * im + v[1] * re];
            }
            fft(col, true);
        });
        if cancel.load(Ordering::Relaxed) != 0 {
            return 1;
        }
        parallel(dst, nx, cancel, |y, row| {
            let mut buf = vec![[0.; 2]; w];
            for x in 0..k {
                let v = filtered[x * h + y + if mirrored { 0 } else { oy }];
                buf[x] = v;
                if x > 0 && x < w / 2 {
                    buf[w - x] = [v[0], -v[1]];
                }
            }
            fft(&mut buf, true);
            for (x, v) in row.iter_mut().enumerate() {
                let component = buf[x + if mirrored { 0 } else { ox }][0];
                *v = match pass {
                    0 => component,
                    2 if op == 14 => component.atan2(*v).to_degrees(),
                    _ => v.hypot(component),
                };
            }
        });
        if cancel.load(Ordering::Relaxed) != 0 {
            return 1;
        }
    }
    if cancel.load(Ordering::Relaxed) != 0 {
        1
    } else if dst.iter().all(|v| v.is_finite()) {
        0
    } else {
        -3
    }
}
#[no_mangle]
pub unsafe extern "C" fn plane_fft(
    input: *const f64,
    len: usize,
    out: *mut f64,
    count: usize,
    cancel: &AtomicI32,
) -> i32 {
    if input.is_null()
        || out.is_null()
        || count > 4096 * 4096 + 2
        || (len != count + 10 && len != count + 8)
    {
        return -1;
    }
    run(
        std::slice::from_raw_parts(input, len),
        std::slice::from_raw_parts_mut(out, count),
        cancel,
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn down_selection_and_cancel() {
        let mut a = vec![13., 17., 2., 4., 1., 5., -1., 0., 0., 0.];
        a.resize(231, 7.);
        let mut dst = vec![0.; 223];
        let cancel = AtomicI32::new(0);
        for selection in [-1., -2.] {
            a[6] = selection;
            assert_eq!(run(&a, &mut dst, &cancel), 0);
            assert_eq!(&dst[221..], &[0.0025, 1.]);
            assert!(dst[..221].iter().all(|v| (v - 7.).abs() < 1e-10));
        }
        assert_eq!(run(&a, &mut dst[..221], &cancel), -1);
        cancel.store(1, Ordering::Relaxed);
        assert_eq!(run(&a, &mut dst, &cancel), 1);
    }
    #[test]
    fn matched_sum() {
        let mut a = vec![13., 17., 2., 4., 3., 1., 1., 5., 20., 4.];
        a.extend((0..221).map(|i| (i as f64).sin()));
        let mut u = vec![0.; 221];
        let mut v = u.clone();
        let flag = AtomicI32::new(0);
        assert_eq!(run(&a, &mut u, &flag), 0);
        a[4] = 4.;
        assert_eq!(run(&a, &mut v, &flag), 0);
        assert!((0..221).all(|i| (u[i] + v[i] - a[10 + i]).abs() < 1e-10));
    }
}
