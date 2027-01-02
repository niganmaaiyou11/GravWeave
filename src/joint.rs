//! Joint projected limited-memory solve with differentiable TV and cross gradients.
use super::{dot, Hessian, History, Problem, Solution, MEMORY};

// Build pairs of orthogonal edges around each active voxel. Each axis
// pair has unit total weight even when one side is missing at the surface.
fn stencils(edges: &[(usize, usize, f64)], cells: &[usize]) -> Vec<(usize, usize, usize, f64)> {
    let mut neighbors = vec![Vec::new(); cells.len()];
    for &(i, j, w) in edges {
        let axis = cells[j].abs_diff(cells[i]);
        neighbors[i].push((j, w, axis));
        neighbors[j].push((i, w, axis));
    }
    let mut pairs = Vec::new();
    for (i, list) in neighbors.iter().enumerate() {
        for (t, &(j, w, a)) in list.iter().enumerate() {
            for &(l, v, b) in &list[t + 1..] {
                if a == b {
                    continue;
                }
                let count = |axis| list.iter().filter(|r| r.2 == axis).count();
                pairs.push((i, j, l, w * v / (count(a) * count(b)) as f64));
            }
        }
    }
    pairs
}
fn spatial(
    u: &[f64],
    grad: &mut [f64],
    edges: &[(usize, usize, f64)],
    m: usize,
    eps: f64,
    pairs: &[(usize, usize, usize, f64)],
    ratio: f64,
    mag_ratio: f64,
) -> [f64; 2] {
    let mut penalty = [0.; 2];
    let focus = eps > 0.;
    for &(i, j, w) in edges {
        for k in 0..u.len() / m {
            let w = if k == 0 { w } else { w * mag_ratio };
            let a = k * m + i;
            let b = k * m + j;
            let d = u[b] - u[a];
            let r = (d * d + eps.powi(2)).sqrt();
            let slope = if focus { w * d / r } else { w * d };
            penalty[k.min(1)] += if focus { 2. * w * (r - eps) } else { w * d * d };
            grad[a] -= slope;
            grad[b] += slope;
        }
    }
    for &(i, j, l, w) in pairs {
        let a = u[j] - u[i];
        let b = u[l] - u[i];
        for m in (m..u.len()).step_by(m) {
            let c = u[m + j] - u[m + i];
            let d = u[m + l] - u[m + i];
            let det = a * d - b * c;
            let h = ratio * w * det;
            for x in &mut penalty {
                *x += 0.5 * h * det;
            }
            grad[j] += h * d;
            grad[l] -= h * c;
            grad[i] += h * (c - d);
            grad[m + j] -= h * b;
            grad[m + l] += h * a;
            grad[m + i] += h * (b - a);
        }
    }
    penalty
}

// Log probabilities are shifted by their maximum. Subtract the upper
// density bound to keep the penalty nonnegative without changing gradients.
fn petrophysics(g: f64, b: f64, mix: &[f64]) -> (f64, f64, f64) {
    let mut terms = [(0., 0., 0.); 32];
    let mut peak = f64::NEG_INFINITY;
    let mut upper = 0.;
    for (term, r) in terms.iter_mut().zip(mix.chunks_exact(6)) {
        let x = (g - r[1]) / r[3];
        let y = (b - r[2]) / r[4];
        let rho = r[5];
        let det = 1. - rho * rho;
        let w = r[0] / (r[3] * r[4] * det.sqrt());
        upper += w;
        let logp = w.ln() - 0.5 * ((x - rho * y).powi(2) / det + y * y);
        *term = (
            logp,
            (x - rho * y) / (det * r[3]),
            (y - rho * x) / (det * r[4]),
        );
        peak = peak.max(logp);
    }
    let (mut sum, mut dg, mut db) = (0., 0., 0.);
    for &(logp, x, y) in &terms[..mix.len() / 6] {
        let w = (logp - peak).exp();
        sum += w;
        dg += w * x;
        db += w * y;
    }
    ((upper.ln() - peak - sum.ln()).max(0.), dg / sum, db / sum)
}

pub(crate) fn joint(
    fields: &[(usize, Problem)],
    options: &[f64],
    mixture: &[f64],
    cells: &[usize],
    alpha: f64,
    mag_alpha: f64,
    steps: usize,
    tol: f64,
) -> Result<Vec<Solution>, i32> {
    let p = &fields[0].1;
    let m = p.reference.len();
    let n = p.observed.len();
    let size = fields.iter().map(|(_, f)| f.reference.len()).sum::<usize>();
    // Scale only the magnetic depth and edge terms. Cross gradients retain their own weight.
    let mu = alpha * n as f64 / m as f64;
    let mag_ratio = mag_alpha / alpha;
    if !mag_ratio.is_finite() || mag_ratio <= 0. { return Err(-1); }
    let mut scales = Vec::new();
    let mut lo = Vec::new();
    let mut hi = Vec::new();
    let mut norms = Vec::new();
    let mut results = Vec::new();
    for (k, f) in fields {
        let m = f.reference.len();
        // Each field contributes its mean squared residual, independent of station count.
        let field_n = f.observed.len() as f64;
        let balance = n as f64 / field_n;
        let rms = (dot(f.observed, f.observed) / field_n).sqrt();
        let norm = if f.chi_target.is_some() || rms == 0. {
            1.
        } else {
            rms
        };
        norms.push(norm);
        let mu = if *k == 1 { mu * mag_ratio } else { mu };
        let mut diag = f.apply(2, &[])?;
        let peak = diag.iter().copied().fold(0., f64::max);
        let coverage = diag
            .iter()
            .map(|v| if peak > 0. { (v / peak).sqrt() } else { 0. })
            .collect();
        for j in 0..m {
            diag[j] = diag[j] * balance * (f.scale / norm).powi(2) + mu * f.depth[j];
        }
        for &(i, j, w) in f.edges {
            diag[i] += mu * w;
            diag[j] += mu * w;
        }
        let (low, high) = (options[2 * k], options[2 * k + 1]);
        if low >= high {
            return Err(-1);
        }
        for j in 0..m {
            let s = 1. / diag[j].sqrt();
            if !s.is_finite() || s <= 0. {
                return Err(-3);
            }
            scales.push(s);
            lo.push((low - f.reference[j]) / (s * f.scale));
            hi.push((high - f.reference[j]) / (s * f.scale));
        }
        results.push(Solution {
            coverage,
            trace: Vec::new(),
            reason: 0,
            model: Vec::new(),
            predicted: Vec::new(),
        });
    }
    let mut pins = Vec::new();
    for row in options[6..].chunks_exact(3) {
        let k = fields
            .iter()
            .position(|(id, _)| *id == row[0] as usize)
            .ok_or(-1)?;
        let f = &fields[k].1;
        let i = row[1] as usize;
        let j = k * m + i;
        lo[j] = (row[2] - f.reference[i]) / (f.scale * scales[j]);
        hi[j] = lo[j];
        pins.push((k, i, row[2]));
    }
    let pairs = if options[4] > 0. {
        stencils(p.edges, cells)
    } else {
        vec![]
    };
    let eval = |x: &[f64]| -> Result<_, i32> {
        let u: Vec<_> = x.iter().zip(&scales).map(|(a, b)| a * b).collect();
        let mut grad = vec![0.; size];
        let mut reg = spatial(
            &u,
            &mut grad,
            p.edges,
            m,
            options[5],
            &pairs,
            options[4] / alpha,
            mag_ratio,
        );
        if !mixture.is_empty() {
            let weight = mixture[mixture.len() - 2] / alpha;
            let (a, b) = (&fields[0].1, &fields[1].1);
            for j in 0..m {
                let (loss, dg, db) = petrophysics(
                    a.reference[j] + u[j] * a.scale,
                    b.reference[j] + u[m + j] * b.scale,
                    mixture,
                );
                grad[j] += weight * dg * a.scale;
                grad[m + j] += weight * db * b.scale;
                reg[0] += weight * loss;
                reg[1] += weight * loss;
            }
        }
        let mut err = [0.; 2];
        let mut cost = 0.;
        for (k, (_, f)) in fields.iter().enumerate() {
            let start = k * m;
            let model: Vec<_> = (0..f.reference.len())
                .map(|i| f.reference[i] + u[start + i] * f.scale)
                .collect();
            let mut r = f.apply(0, &model)?;
            for (v, y) in r.iter_mut().zip(f.observed) {
                *v = (*v - y) / norms[k];
            }
            let adj = f.apply(1, &r)?;
            let balance = n as f64 / f.observed.len() as f64;
            for i in 0..f.reference.len() {
                let j = start + i;
                let depth = if k == 0 { f.depth[i] } else { mag_ratio * f.depth[i] };
                reg[k] += depth * u[j] * u[j];
                grad[j] =
                    scales[j] * (mu * (grad[j] + depth * u[j]) + balance * adj[i] * f.scale / norms[k]);
            }
            err[k] = dot(&r, &r) / f.observed.len() as f64;
            reg[k] /= m as f64;
            cost += 0.5 * (err[k] + alpha * reg[k]);
        }
        if !cost.is_finite() || !grad.iter().all(|v| v.is_finite()) {
            return Err(-3);
        }
        Ok((cost, grad, err, reg))
    };
    let mut x: Vec<_> = (0..size).map(|i| 0f64.clamp(lo[i], hi[i])).collect();
    let mut state = eval(&x)?;
    let mut history = History::new();
    let mut initial = 0.;
    let mut reason = 0;
    for iter in 0..=steps {
        p.check()?;
        let (cost, g, err, reg) = &state;
        let residual = (0..size)
            .map(|i| (x[i] - (x[i] - g[i]).clamp(lo[i], hi[i])).abs())
            .fold(0., f64::max);
        if iter == 0 {
            initial = residual;
        }
        // A matching reference can leave only floating-point roundoff.
        // Dividing by that initial residual makes a stationary start look unconverged.
        let roundoff = 256. * f64::EPSILON;
        let rel = if initial == 0. || (iter == 0 && *cost <= roundoff.powi(2) && residual <= roundoff) {
            0.
        } else {
            residual / initial
        };
        for (k, s) in results.iter_mut().enumerate() {
            s.trace.push([
                0.5 * (err[k] + alpha * reg[k]),
                norms[k] * err[k].sqrt(),
                reg[k].sqrt(),
                rel,
            ]);
        }
        if p.chi_target
            .is_some_and(|t| t > 0. && err[..fields.len()].iter().all(|v| *v <= t))
        {
            reason = 3;
            break;
        }
        if rel <= tol {
            reason = 1;
            break;
        }
        if iter == steps {
            break;
        }
        let mut d = Hessian::from_history(&history).step(&x, g, &lo, &hi);
        if dot(&d, g) >= 0. {
            history.clear();
            for i in 0..size {
                d[i] = (x[i] - g[i]).clamp(lo[i], hi[i]) - x[i];
            }
        }
        let slope = dot(g, &d) / n as f64;
        let mut accepted = None;
        for back in 0..32 {
            let t = 0.5f64.powi(back);
            let next: Vec<_> = (0..size)
                .map(|i| (x[i] + t * d[i]).clamp(lo[i], hi[i]))
                .collect();
            if next == x {
                break;
            }
            let trial = eval(&next)?;
            if trial.0 <= cost + 1e-4 * t * slope {
                accepted = Some((next, trial));
                break;
            }
        }
        let Some((next, trial)) = accepted else {
            reason = 2;
            break;
        };
        let s: Vec<_> = (0..size).map(|i| next[i] - x[i]).collect();
        let y: Vec<_> = (0..size).map(|i| trial.1[i] - g[i]).collect();
        if dot(&s, &y) > 1e-12 * (dot(&s, &s) * dot(&y, &y)).sqrt() {
            if history.len() == MEMORY {
                history.pop_front();
            }
            history.push_back((s, y));
        }
        x = next;
        state = trial;
    }
    for (k, (_, f)) in fields.iter().enumerate() {
        let s = &mut results[k];
        s.reason = reason;
        let field = fields[k].0;
        s.model = (0..f.reference.len())
            .map(|i| {
                (f.reference[i] + f.scale * x[k * m + i] * scales[k * m + i])
                    .clamp(options[2 * field], options[2 * field + 1])
            })
            .collect();
        for &(channel, i, value) in &pins {
            if k == channel {
                s.model[i] = value;
            }
        }
        s.predicted = f.apply(0, &s.model)?;
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mixture_derivative_and_tail() {
        let m = [
            0.4, -200., -0.02, 60., 0.03, -0.5, 0.6, 150., 0.05, 110., 0.02, 0.4,
        ];
        let eval = |x, y| petrophysics(x, y, &m);
        let (v, g, b) = eval(-5., 0.01);
        assert!(v > 0. && eval(9000., -100.).0.is_finite());
        assert!((g - (eval(-4.999, 0.01).0 - eval(-5.001, 0.01).0) / 0.002).abs() < 1e-8);
        assert!((b - (eval(-5., 0.0100001).0 - eval(-5., 0.0099999).0) / 2e-7).abs() < 1e-6);
    }
    #[test]
    fn terrain_cross_gradient_directional_derivative() {
        // Three columns, two rows per layer. Missing surface cells form a step.
        let cells = [0, 2, 3, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
        let mut edges = Vec::new();
        for (i, &cell) in cells.iter().enumerate() {
            for (stride, weight) in [(1, 1.), (3, 0.7), (6, 1.4)] {
                if (stride == 1 && cell % 3 == 2) || (stride == 3 && cell % 6 >= 3) {
                    continue;
                }
                if let Ok(j) = cells.binary_search(&(cell + stride)) {
                    edges.push((i, j, weight));
                }
            }
        }
        let pairs = stencils(&edges, &cells);
        assert!(pairs.iter().any(|&(i, _, _, _)| cells[i] < 6));
        for channels in [2, 4] {
            let n = cells.len() * channels;
            let x: Vec<_> = (0..n).map(|i| (i as f64 * 0.71).sin()).collect();
            let d: Vec<_> = (0..n).map(|i| (i as f64 * 0.31).cos()).collect();
            for ratio in [0., 0.1, 10.] {
                for eps in [0., 0.03] {
                    let mut grad = vec![0.; n];
                    spatial(&x, &mut grad, &edges, cells.len(), eps, &pairs, ratio, 1.);
                    let energy = |h: f64| {
                        let y: Vec<_> = x.iter().zip(&d).map(|(a, b)| a + h * b).collect();
                        spatial(&y, &mut vec![0.; n], &edges, cells.len(), eps, &pairs, ratio, 1.)
                            .iter().sum::<f64>() / 2.
                    };
                    let fd = (energy(1e-6) - energy(-1e-6)) / 2e-6;
                    let exact = dot(&grad, &d);
                    assert!((fd - exact).abs() < 1e-6 * (1. + exact.abs()));
                }
            }
        }
    }

    #[test]
    fn mirror_symmetry_at_boundary() {
        let edges = [(0, 1, 1.), (0, 2, 1.), (1, 3, 1.), (2, 3, 1.)];
        let pairs = stencils(&edges, &[0, 1, 2, 3]);
        assert_eq!(pairs.len(), 4);
        let score = |v: &[f64]| {
            spatial(v, &mut [0.; 8], &edges, 4, 0.03, &pairs, 1., 1.)
                .iter()
                .sum::<f64>()
        };
        assert!(
            (score(&[1., 2., 3., 7., 4., 0., 5., 1.]) - score(&[2., 1., 7., 3., 0., 4., 1., 5.]))
                .abs()
                < 1e-10
        );
    }
    #[test]
    fn spatial_gradient() {
        let mut x = [0.2, -0.7, 0.1, 0.6, 0.3, -0.1, 0.9, 0.2];
        let eval = |v: &[f64], g: &mut [f64]| {
            spatial(
                v,
                g,
                &[(0, 1, 1.), (0, 2, 0.7), (0, 3, 2.)],
                4,
                0.01,
                &[(0, 1, 2, 0.7), (0, 1, 3, 2.), (0, 2, 3, 1.4)],
                3.,
                0.23,
            )
            .iter()
            .sum::<f64>()
                / 2.
        };
        let mut g = [0.; 8];
        eval(&x, &mut g);
        for i in 0..8 {
            let orig = x[i];
            x[i] = orig + 1e-6;
            let plus = eval(&x, &mut [0.; 8]);
            x[i] = orig - 1e-6;
            let minus = eval(&x, &mut [0.; 8]);
            x[i] = orig;
            assert!(((plus - minus) / 2e-6 - g[i]).abs() < 1e-7);
        }
    }
}
