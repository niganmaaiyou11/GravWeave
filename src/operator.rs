use super::Problem;
use crate::{field, Unit};
use std::sync::atomic::Ordering;
pub(super) struct Stream<'a> {
    pub device: Option<super::cuda::Device>,
    pub grid: &'a [f64],
    pub cells: &'a [usize],
    pub sigma: &'a [f64],
    pub channel: usize,
    pub extra: Vec<Stream<'a>>,
}
impl Stream<'_> {
    fn coeff(&self, row: usize, col: usize) -> f64 {
        let g = self.grid;
        let cell = self.cells[col];
        let nx = g[0] as usize;
        let ny = g[1] as usize;
        let s = 52 + row * 3;
        let x = g[s] - g[3] - (cell % nx) as f64 * g[6];
        let y = g[s + 1] - g[4] - ((cell / nx) % ny) as f64 * g[7];
        let z = g[s + 2] - g[5] + (cell / (nx * ny)) as f64 * g[8];
        let unit = Unit {
            edges: &g[12..52],
            magnet: g[9],
            half: if ny == 1 { [0., 0.] } else { [y, g[7] - y] },
        };
        let (a, b) = field(&unit, x, z);
        (if self.channel == 0 { a } else { b }) / self.sigma[row]
    }
}
impl Problem<'_> {
    // 0: Jv; 1: J^T r; 2: diagonal of J^T J.
    pub(super) fn apply(&self, mode: usize, input: &[f64]) -> Result<Vec<f64>, i32> {
        let m = self.reference.len();
        let n = self.observed.len();
        let len = if mode == 0 { n } else { m };
        let mut out = vec![0.; len];
        if mode != 2 && input.iter().all(|v| *v == 0.) {
            return Ok(out);
        }
        if self.stream.is_none() {
            for (i, row) in self.matrix.chunks_exact(m).enumerate() {
                self.check()?;
                if mode == 0 {
                    out[i] = super::dot(row, input);
                } else {
                    for j in 0..m {
                        out[j] += row[j] * if mode == 2 { row[j] } else { input[i] };
                    }
                }
            }
            return Ok(out);
        }
        let stream = self.stream.as_ref().unwrap();
        let q = stream.cells.len();
        for (k, basis) in std::iter::once(stream)
            .chain(stream.extra.iter())
            .enumerate()
        {
            let arg = if mode == 0 {
                &input[k * q..(k + 1) * q]
            } else {
                input
            };
            let part = self.apply_block(basis, mode, arg, n, q)?;
            if mode == 0 {
                for (a, b) in out.iter_mut().zip(part) {
                    *a += b;
                }
            } else {
                out[k * q..(k + 1) * q].copy_from_slice(&part);
            }
        }
        Ok(out)
    }
    fn apply_block(
        &self,
        stream: &Stream,
        mode: usize,
        input: &[f64],
        n: usize,
        m: usize,
    ) -> Result<Vec<f64>, i32> {
        let (len, inner) = if mode == 0 { (n, m) } else { (m, n) };
        let mut out = vec![0.; len];
        if let Some(device) = &stream.device {
            device.run(mode, stream.channel, inner, input, &mut out, self.cancel)?;
            return Ok(out);
        }
        let cancel = self.cancel;
        let workers = std::thread::available_parallelism()
            .map_or(2, |p| p.get())
            .min(16);
        let chunk = len.div_ceil(workers);
        std::thread::scope(|scope| {
            for (k, part) in out.chunks_mut(chunk).enumerate() {
                scope.spawn(move || {
                    for (offset, v) in part.iter_mut().enumerate() {
                        let i = k * chunk + offset;
                        for j in 0..inner {
                            if j % 256 == 0 && cancel.load(Ordering::Relaxed) != 0 {
                                return;
                            }
                            let a = if mode == 0 {
                                stream.coeff(i, j)
                            } else {
                                stream.coeff(j, i)
                            };
                            *v += a * if mode == 2 { a } else { input[j] };
                        }
                    }
                });
            }
        });
        self.check()?;
        Ok(out)
    }
}
