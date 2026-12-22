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
fn run(data: &[f64], dst: &mut [f64], cancel: &AtomicI32) -> i32 {
    if data.len() != dst.len() + 10 || !data.iter().all(|v| v.is_finite()) {
        return -1;
    }
    let (nx, ny) = (data[0] as usize, data[1] as usize);
    if !(4..=2048).contains(&nx)
        || !(4..=2048).contains(&ny)
        || nx * ny != dst.len()
        || data[2] <= 0.
        || data[3] <= 0.
    {
        return -1;
    }
    let (op, d, alpha) = (data[4] as usize, data[5], data[6]);
    if op > 4
        || d <= 0.
        || alpha <= 0.
        || op >= 3 && (data[7] < 0. || data[8] <= data[7] || data[9] <= 0.)
    {
        return -1;
    }
    let (w, h) = (
        (2 * (nx - 1)).next_power_of_two(),
        (2 * (ny - 1)).next_power_of_two(),
    );
    let k = w / 2 + 1;
    let ox = (w - nx) / 2;
    let oy = (h - ny) / 2;
    let src = &data[10..];
    let mut a = vec![[0.; 2]; h * k];
    parallel(&mut a, k, cancel, |y, row| {
        let mut buf = vec![[0.; 2]; w];
        for (x, v) in buf.iter_mut().enumerate() {
            v[0] = if op == 2 {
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
        for (y, v) in col.iter_mut().enumerate() {
            let r = TAU
                * (x as f64 / (w as f64 * data[2]))
                    .hypot(y.min(h - y) as f64 / (h as f64 * data[3]));
            let gain = match op {
                0 => (-d * r).exp(),
                1 => {
                    let q = (-d * r).exp();
                    (1. + alpha) * q / (q * q + alpha)
                }
                2 => r,
                _ => {
                    let ratio = data[9] * (-2. * r * (data[8] - data[7])).exp();
                    if op == 3 {
                        1. / (1. + ratio)
                    } else {
                        ratio / (1. + ratio)
                    }
                }
            };
            v[0] *= gain;
            v[1] *= gain;
        }
        fft(col, true);
    });
    drop(a);
    if cancel.load(Ordering::Relaxed) != 0 {
        return 1;
    }
    parallel(dst, nx, cancel, |y, row| {
        let mut buf = vec![[0.; 2]; w];
        for x in 0..k {
            let v = b[x * h + y + if op == 2 { 0 } else { oy }];
            buf[x] = v;
            if x > 0 && x < w / 2 {
                buf[w - x] = [v[0], -v[1]];
            }
        }
        fft(&mut buf, true);
        for (x, v) in row.iter_mut().enumerate() {
            *v = buf[x + if op == 2 { 0 } else { ox }][0];
        }
    });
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
    if input.is_null() || out.is_null() || count > 2048 * 2048 || len != count + 10 {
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
