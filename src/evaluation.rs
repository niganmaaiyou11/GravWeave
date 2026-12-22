//! Data-space GCV for fixed-reference unconstrained quadratic inversion.
//! Cholesky factors are kept in the lower triangle, with explicit size guards.
use super::{dot, Problem};

fn cholesky(a: &mut [f64], n: usize, p: &Problem<'_>) -> Result<(), i32> {
    for i in 0..n {
        p.check()?;
        for j in 0..=i {
            let d = a[i * n + j] - dot(&a[i * n..i * n + j], &a[j * n..j * n + j]);
            if !d.is_finite() || (i == j && d <= 0.) {
                return Err(-4);
            }
            a[i * n + j] = if i == j { d.sqrt() } else { d / a[j * n + j] };
        }
    }
    Ok(())
}
pub(super) fn forward(l: &[f64], b: &mut [f64]) {
    let n = b.len();
    for i in 0..n {
        b[i] = (b[i] - dot(&l[i * n..i * n + i], &b[..i])) / l[i * n + i];
    }
}
pub(super) fn backward(l: &[f64], b: &mut [f64]) {
    let n = b.len();
    for i in (0..n).rev() {
        b[i] /= l[i * n + i];
        for j in 0..i {
            b[j] -= b[i] * l[i * n + j];
        }
    }
}
impl Problem<'_> {
    // Identical Rademacher probes across alpha values. Use the original
    // observation normalization and zero prior for the linear hat operator.
    #[cfg(test)]
    pub(super) fn trace_gcv(
        &self,
        center: f64,
        steps: usize,
        tol: f64,
        probes: usize,
    ) -> Result<(Vec<[f64; 4]>, Option<usize>, Vec<f64>), i32> {
        self.trace_gcv_progress(center, steps, tol, probes, None, None)
    }
    pub(super) fn trace_gcv_progress(
        &self,
        center: f64,
        steps: usize,
        tol: f64,
        probes: usize,
        progress: Option<&std::sync::atomic::AtomicI32>,
        bounds: Option<[f64; 2]>,
    ) -> Result<(Vec<[f64; 4]>, Option<usize>, Vec<f64>), i32> {
        let n = self.observed.len();
        let mut scores = Vec::new();
        for exponent in -3..=3 {
            self.check()?;
            let alpha = center * 10f64.powi(exponent);
            let report = |index: usize| {
                if let Some(counter) = progress {
                    let done = (exponent + 3) as usize * (probes + 1) + index;
                    counter.store(
                        (done * 1000 + 7 * (probes + 1)) as i32,
                        std::sync::atomic::Ordering::Relaxed,
                    );
                }
            };
            report(0);
            let fit = match bounds {
                Some(b) => self.bounded(alpha, steps, tol.min(1e-7), b)?,
                None => self.solve(alpha, steps, tol)?,
            };
            if fit.reason != 1 {
                return Err(-6);
            }
            let rmse = fit.trace.last().unwrap()[1];
            let eps = 1e-3
                * (dot(self.observed, self.observed) / n as f64)
                    .sqrt()
                    .max(1e-10);
            let mut seed = 0x7892a4b916e305cfu64;
            let mut df = 0.;
            let mut z = vec![0.; n];
            for probe in 0..probes {
                report(probe + 1);
                for v in &mut z {
                    seed ^= seed << 13;
                    seed ^= seed >> 7;
                    seed ^= seed << 17;
                    *v = if seed >> 63 == 0 { 1. } else { -1. };
                }
                if let Some(b) = bounds {
                    // Finite-difference trace of the nonlinear fitted data, at fixed normalization.
                    let data: Vec<_> = self
                        .observed
                        .iter()
                        .zip(&z)
                        .map(|(y, d)| y + eps * d)
                        .collect();
                    let pert =
                        self.bounded_data(alpha, steps, tol.min(1e-7), b, &data, self.reference)?;
                    if pert.reason != 1 {
                        return Err(-6);
                    }
                    df += z
                        .iter()
                        .enumerate()
                        .map(|(i, d)| d * (pert.predicted[i] - fit.predicted[i]))
                        .sum::<f64>()
                        / (eps * probes as f64);
                    continue;
                }
                let h = self.solve_rhs(alpha, steps, tol, &[], false, Some(&z))?;
                if h.reason != 1 {
                    return Err(-6);
                }
                df += dot(&z, &h.predicted) / probes as f64;
            }
            let denom = 1. - df / n as f64;
            let score = (rmse / denom).powi(2);
            if !score.is_finite() || denom <= 0. || df < -1e-8 {
                return Err(-4);
            }
            scores.push([alpha, rmse, df.max(0.), score]);
        }
        let best = (0..7)
            .min_by(|&i, &j| scores[i][3].total_cmp(&scores[j][3]))
            .unwrap();
        let max = scores.iter().map(|s| s[3]).fold(0., f64::max);
        let chosen = (max - scores[best][3] > max * 1e-10).then_some(best);
        Ok((scores, chosen, Vec::new()))
    }

    pub(super) fn gcv(&self, center: f64) -> Result<(Vec<[f64; 4]>, Option<usize>, Vec<f64>), i32> {
        let n = self.observed.len();
        let m = self.reference.len();
        if m > 1024 || n > 512 || m == 0 || n == 0 {
            return Err(-4);
        }
        let rms = (dot(self.observed, self.observed) / n as f64).sqrt();
        let gain = self.scale
            / if self.chi_target.is_some() || rms == 0. {
                1.
            } else {
                rms
            };
        let mut r = vec![0.; m * m];
        for j in 0..m {
            r[j * m + j] = self.depth[j];
        }
        for &(i, j, w) in self.edges {
            r[i * m + i] += w;
            r[j * m + j] += w;
            r[i * m + j] -= w;
            r[j * m + i] -= w;
        }
        let regularizer = self.chi_target.map(|_| r.clone());
        cholesky(&mut r, m, self)?;
        let mut y = self.observed.to_vec();
        let mut a = self.matrix.to_vec();
        for (i, row) in a.chunks_exact_mut(m).enumerate() {
            self.check()?;
            y[i] -= dot(row, self.reference);
            for entry in row.iter_mut() {
                *entry *= gain;
            }
            forward(&r, row);
        }
        // K = A R^-1 A^T. A contains the same normalization as the PCG kernel.
        let mut gram = vec![0.; n * n];
        for i in 0..n {
            self.check()?;
            for j in 0..=i {
                gram[i * n + j] = dot(&a[i * m..(i + 1) * m], &a[j * m..(j + 1) * m]);
            }
        }
        let mut scores = Vec::new();
        for exponent in -3..=3 {
            let alpha = center * 10f64.powi(exponent);
            let mu = alpha * n as f64 / m as f64;
            let mut l = gram.clone();
            for j in 0..n {
                l[j * n + j] += mu;
            }
            cholesky(&mut l, n, self)?;
            let mut u = y.clone();
            forward(&l, &mut u);
            backward(&l, &mut u);
            // tr((K+mu I)^-1) = ||L^-1||_F^2. No random probes.
            let mut col = vec![0.; n];
            let mut tr = 0.;
            for j in 0..n {
                self.check()?;
                col.fill(0.);
                col[j] = 1.;
                for i in j..n {
                    col[i] = (col[i] - dot(&l[i * n + j..i * n + i], &col[j..i])) / l[i * n + i];
                }
                tr += dot(&col, &col);
            }
            let denom = mu * tr / n as f64;
            let rmse = mu * (dot(&u, &u) / n as f64).sqrt();
            let score = (rmse / denom).powi(2);
            if !score.is_finite() || denom <= 0. || denom > 1. + 1e-8 {
                return Err(-4);
            }
            scores.push([alpha, rmse, (n as f64 * (1. - denom)).max(0.), score]);
        }
        let low = scores
            .iter()
            .enumerate()
            .min_by(|a, b| a.1[3].total_cmp(&b.1[3]))
            .unwrap()
            .0;
        let max = scores.iter().map(|r| r[3]).fold(0., f64::max);
        let chosen = if max - scores[low][3] <= max * 1e-10 {
            None
        } else {
            Some(low)
        };
        // Whitening can make the data term dominate the regularizer by many
        // orders of magnitude. Factor the selected normal operator once and
        // reuse it for both PCG right-hand sides, including the DOI shift.
        if let Some(mut h) = regularizer {
            let mu = chosen.map_or(center, |i| scores[i][0]) * n as f64 / m as f64;
            for v in &mut h {
                *v *= mu;
            }
            for row in self.matrix.chunks_exact(m) {
                self.check()?;
                for i in 0..m {
                    let a = row[i] * gain * gain;
                    for j in 0..=i {
                        h[i * m + j] += a * row[j];
                    }
                }
            }
            match cholesky(&mut h, m, self) {
                Ok(()) => r = h,
                Err(-4) => {} // Keep the SPD regularizer if rounding destroys a pivot.
                Err(code) => return Err(code),
            }
        }
        Ok((scores, chosen, r))
    }

    pub(super) fn doi(
        &self,
        base: &super::Solution,
        alpha: f64,
        steps: usize,
        tol: f64,
        shift: f64,
        factor: &[f64],
        output: &mut [f64],
    ) -> Result<(), i32> {
        if shift <= 0. || output.len() != self.reference.len() + 3 {
            return Err(-2);
        }
        // Subtract the two normal equations analytically. For a uniform reference
        // perturbation, R*1 is the smallness diagonal. This avoids cancellation in m2-m1.
        let delta = self.solve_with(alpha, steps, tol, factor, true)?;
        let metrics = delta.trace.last().unwrap();
        let ss = (0..self.observed.len())
            .map(|i| (base.predicted[i] + shift * delta.predicted[i] - self.observed[i]).powi(2))
            .sum::<f64>();
        output[..3].copy_from_slice(&[
            (delta.trace.len() - 1) as f64,
            metrics[3],
            (ss / self.observed.len() as f64).sqrt(),
        ]);
        for (out, v) in output[3..].iter_mut().zip(delta.model) {
            *out = v.abs();
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::super::AtomicI32;
    use super::*;
    #[test]
    fn trace_above_exact_limit() {
        let cancel = AtomicI32::new(0);
        let n = 513;
        let mut matrix = vec![0.; n * 2];
        matrix[0] = 2.;
        matrix[3] = 1.;
        let y = vec![3.; n];
        let p = Problem {
            matrix: &matrix,
            reference: &[1., 2.],
            observed: &y,
            scale: 3.,
            depth: &[1., 1.],
            edges: &[],
            stream: None,
            chi_target: None,
            cancel: &cancel,
        };
        assert_eq!(p.gcv(1.).unwrap_err(), -4);
        let result = p.trace_gcv(2. / n as f64, 10, 1e-9, 32).unwrap();
        assert!((result.0[3][2] - 1.3).abs() < 1e-10);
        assert_eq!(result, p.trace_gcv(2. / n as f64, 10, 1e-9, 32).unwrap());
        cancel.store(1, std::sync::atomic::Ordering::Relaxed);
        assert_eq!(p.trace_gcv(1., 10, 1e-9, 32).unwrap_err(), 1);
    }
    #[test]
    fn diagonal_gcv_and_reference_shift() {
        let cancel = AtomicI32::new(0);
        let p = Problem {
            matrix: &[1., 0., 0., 0.],
            reference: &[0.25, 0.],
            observed: &[1., 1.],
            scale: 1.,
            depth: &[1., 1.],
            edges: &[],
            stream: None,
            chi_target: None,
            cancel: &cancel,
        };
        let (samples, _, factor) = p.gcv(1.).unwrap();
        let estimated = p.trace_gcv(1., 20, 1e-10, 64).unwrap().0;
        for (a, b) in estimated.iter().zip(&samples) {
            assert!((a[2] - b[2]).abs() < 1e-10 && (a[3] - b[3]).abs() < 1e-10);
        }
        let s = samples[3];
        assert!((s[2] - 0.5).abs() < 1e-12);
        assert!((s[3] - (0.375f64.powi(2) + 1.) / 2. / 0.75f64.powi(2)).abs() < 1e-12);
        let base = p.solve(1., 20, 1e-10).unwrap();
        let mut values = [0.; 5];
        p.doi(&base, 1., 20, 1e-10, 2., &factor, &mut values)
            .unwrap();
        assert!((values[3] - 0.5).abs() < 1e-12 && (values[4] - 1.).abs() < 1e-12);
    }
    #[test]
    fn coupled_gcv_matches_pcg() {
        let cancel = AtomicI32::new(0);
        let p = Problem {
            matrix: &[1., 2., 3., -1., 0., 1.],
            reference: &[-2., 1.],
            observed: &[2., -1., 0.5],
            scale: 7.,
            depth: &[0.3, 0.8],
            edges: &[(0, 1, 2.)],
            stream: None,
            chi_target: None,
            cancel: &cancel,
        };
        for s in p.gcv(0.1).unwrap().0 {
            let sol = p.solve(s[0], 50, 1e-12).unwrap();
            assert!((sol.trace.last().unwrap()[1] - s[1]).abs() < 1e-8);
            assert!(s[2] >= 0. && s[2] <= 2.);
        }
    }
    #[test]
    fn weighted_factor_reproduces_data_space_fit_and_shift() {
        let cancel = AtomicI32::new(0);
        let p = Problem {
            matrix: &[12., -2., 0.1, 0.3, 1., 2.],
            observed: &[8., -2., 1.],
            reference: &[1., -1.],
            scale: 2.,
            depth: &[0.5, 0.2],
            edges: &[(0, 1, 1.)],
            stream: None,
            chi_target: Some(0.),
            cancel: &cancel,
        };
        let (scores, chosen, factor) = p.gcv(0.1).unwrap();
        let best = scores[chosen.unwrap()];
        let solution = p.solve_with(best[0], 5, 1e-9, &factor, false).unwrap();
        assert_eq!(solution.reason, 1);
        assert!((solution.trace.last().unwrap()[1] - best[1]).abs() < 1e-8);
        let mut doi = [0.; 5];
        p.doi(&solution, best[0], 5, 1e-9, 1., &factor, &mut doi)
            .unwrap();
        let shifted = Problem {
            reference: &[2., 0.],
            ..p
        }
        .solve(best[0], 30, 1e-10)
        .unwrap();
        for i in 0..2 {
            assert!((doi[i + 3] - (shifted.model[i] - solution.model[i]).abs()).abs() < 1e-8);
        }
    }
    #[test]
    fn flat_scores_do_not_pick_an_endpoint() {
        let cancel = AtomicI32::new(0);
        let p = Problem {
            matrix: &[0., 0.],
            reference: &[0.],
            observed: &[1., -2.],
            scale: 1.,
            depth: &[1.],
            edges: &[],
            stream: None,
            chi_target: None,
            cancel: &cancel,
        };
        assert_eq!(p.gcv(0.1).unwrap().1, None);
        cancel.store(1, std::sync::atomic::Ordering::Relaxed);
        assert!(matches!(p.gcv(0.1), Err(1)));
    }
}
