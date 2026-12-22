//! Box-constrained quadratic inversion. Limited-memory Hessian, generalized
//! Cauchy point and free-variable subspace solve (Byrd et al., 1995).
use super::{dot, Problem, Solution};
use std::collections::VecDeque;

const MEMORY: usize = 5;
type History = VecDeque<(Vec<f64>, Vec<f64>)>;
struct Hessian {
    theta: f64,
    terms: Vec<(f64, Vec<f64>)>,
}
impl Hessian {
    fn apply(&self, x: &[f64]) -> Vec<f64> {
        let mut y: Vec<_> = x.iter().map(|v| v * self.theta).collect();
        for (factor, v) in &self.terms {
            let t = factor * dot(v, x);
            for (a, b) in y.iter_mut().zip(v) {
                *a += t * b;
            }
        }
        y
    }
    fn from_history(pairs: &History) -> Self {
        let theta = pairs
            .back()
            .map_or(1., |(s, y)| dot(y, y) / dot(s, y))
            .clamp(1e-12, 1e12);
        let mut b = Self {
            theta,
            terms: Vec::new(),
        };
        for (s, y) in pairs {
            let bs = b.apply(s);
            let denom = dot(&bs, s);
            if denom > 0. {
                b.terms.push((-1. / denom, bs));
                b.terms.push((1. / dot(s, y), y.clone()));
            }
        }
        b
    }

    // Minimize q along P(x-t*g), updating only the rank terms at each breakpoint.
    fn cauchy(&self, x: &[f64], grad: &[f64], lo: &[f64], hi: &[f64]) -> Vec<f64> {
        let mut breaks = Vec::new();
        let mut norm = 0.;
        let mut slope = vec![0.; self.terms.len()];
        let mut fixed = vec![0.; self.terms.len()];
        for (i, &g) in grad.iter().enumerate() {
            if g == 0. {
                continue;
            }
            let t = (x[i] - if g > 0. { lo[i] } else { hi[i] }) / g;
            if t <= 0. {
                continue;
            }
            breaks.push((t, i));
            norm += g * g;
            for (a, (_, r)) in slope.iter_mut().zip(&self.terms) {
                *a -= r[i] * g;
            }
        }
        breaks.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
        let mut time = 0.;
        for (next, i) in breaks {
            let mut derivative = norm * (self.theta * time - 1.);
            let mut curvature = norm * self.theta;
            for (k, (sign, _)) in self.terms.iter().enumerate() {
                derivative += sign * slope[k] * (fixed[k] + time * slope[k]);
                curvature += sign * slope[k] * slope[k];
            }
            if derivative >= 0. {
                break;
            }
            if curvature > 0. && time - derivative / curvature < next {
                time -= derivative / curvature;
                break;
            }
            time = next;
            norm = (norm - grad[i] * grad[i]).max(0.);
            for (k, (_, r)) in self.terms.iter().enumerate() {
                let q = r[i] * grad[i];
                slope[k] += q;
                fixed[k] -= q * time;
            }
        }
        (0..x.len())
            .map(|i| (x[i] - time * grad[i]).clamp(lo[i], hi[i]))
            .collect()
    }

    fn step(&self, x: &[f64], grad: &[f64], lo: &[f64], hi: &[f64]) -> Vec<f64> {
        let c = self.cauchy(x, grad, lo, hi);
        let m = x.len();
        let free: Vec<_> = (0..m).map(|j| c[j] > lo[j] && c[j] < hi[j]).collect();
        let base: Vec<_> = (0..m).map(|i| c[i] - x[i]).collect();
        let mut r = self.apply(&base);
        for j in 0..m {
            r[j] = if free[j] { -grad[j] - r[j] } else { 0. };
        }
        // CG on the restricted diagonal-plus-low-rank BFGS approximation.
        let mut p = r.clone();
        let mut z = vec![0.; m];
        let initial = dot(&r, &r);
        let mut rr = initial;
        for _ in 0..=self.terms.len() {
            if rr <= initial * 1e-16 {
                break;
            }
            let bp = self.apply(&p);
            let denom = dot(&p, &bp);
            if denom <= 0. {
                break;
            }
            let alpha = rr / denom;
            for j in 0..m {
                if free[j] {
                    z[j] += alpha * p[j];
                    r[j] -= alpha * bp[j];
                }
            }
            let next = dot(&r, &r);
            for j in 0..m {
                p[j] = r[j] + next / rr * p[j];
            }
            rr = next;
        }
        let mut fraction = 1f64;
        for i in 0..m {
            if z[i] > 0. {
                fraction = fraction.min((hi[i] - c[i]) / z[i]);
            }
            if z[i] < 0. {
                fraction = fraction.min((lo[i] - c[i]) / z[i]);
            }
        }
        let step: Vec<_> = (0..m)
            .map(|i| (c[i] + fraction * z[i]).clamp(lo[i], hi[i]) - x[i])
            .collect();
        if dot(grad, &step) < 0. {
            step
        } else {
            base
        }
    }
}

impl Problem<'_> {
    pub(super) fn bounded(
        &self,
        alpha: f64,
        steps: usize,
        tol: f64,
        bounds: [f64; 2],
    ) -> Result<Solution, i32> {
        self.bounded_data(alpha, steps, tol, bounds, self.observed, self.reference)
    }
    pub(super) fn bounded_data(
        &self,
        alpha: f64,
        steps: usize,
        tol: f64,
        bounds: [f64; 2],
        observed: &[f64],
        reference: &[f64],
    ) -> Result<Solution, i32> {
        let m = reference.len();
        let n = self.observed.len();
        let rms = (dot(self.observed, self.observed) / n as f64).sqrt();
        let rms = if self.chi_target.is_some() || rms == 0. {
            1.
        } else {
            rms
        };
        let gain = self.scale / rms;
        let mu = alpha * n as f64 / m as f64;
        let mut diag = self.apply(2, &[])?;
        for v in &mut diag {
            *v *= gain * gain;
        }
        let mut error = self.apply(0, reference)?;
        for i in 0..n {
            error[i] = (error[i] - observed[i]) / rms;
        }
        let peak = diag.iter().copied().fold(0., f64::max);
        let coverage = diag
            .iter()
            .map(|v| if peak > 0. { (v / peak).sqrt() } else { 0. })
            .collect();
        for i in 0..m {
            diag[i] += mu * self.depth[i];
        }
        for &(i, j, w) in self.edges {
            diag[i] += mu * w;
            diag[j] += mu * w;
        }
        if diag.iter().any(|v| !v.is_finite() || *v <= 0.) || bounds[0] >= bounds[1] {
            return Err(-3);
        }
        let scale: Vec<_> = diag.iter().map(|d| 1. / d.sqrt()).collect();
        let convert = |b: f64| -> Vec<f64> {
            (0..m)
                .map(|i| (b - reference[i]) / (self.scale * scale[i]))
                .collect()
        };
        let lo = convert(bounds[0]);
        let hi = convert(bounds[1]);
        let mut x: Vec<_> = (0..m).map(|i| 0f64.clamp(lo[i], hi[i])).collect();
        let mut pairs = History::new();
        let mut trace = Vec::new();
        let mut reason = 0;
        let mut initial = 0.;
        // Evaluate Hx or the full gradient in diagonally scaled coordinates.
        let eval = |arg: &[f64], full: bool| -> Result<(Vec<f64>, f64, f64), i32> {
            let u: Vec<_> = (0..m).map(|i| scale[i] * arg[i]).collect();
            let mut g: Vec<_> = (0..m).map(|i| self.depth[i] * u[i]).collect();
            for &(i, j, w) in self.edges {
                let diff = w * (u[i] - u[j]);
                g[i] += diff;
                g[j] -= diff;
            }
            let penalty = dot(&u, &g).max(0.) / m as f64;
            for v in &mut g {
                *v *= mu;
            }
            let mut projected = self.apply(0, &u)?;
            for i in 0..n {
                projected[i] = gain * projected[i] + if full { error[i] } else { 0. };
            }
            let ss = dot(&projected, &projected);
            let adj = self.apply(1, &projected)?;
            for j in 0..m {
                g[j] += gain * adj[j];
            }
            for j in 0..m {
                g[j] *= scale[j];
            }
            if !g.iter().all(|v| v.is_finite()) || !ss.is_finite() || !penalty.is_finite() {
                return Err(-3);
            }
            Ok((g, ss / n as f64, penalty))
        };
        let (mut grad, mut misfit, mut penalty) = eval(&x, true)?;
        for iter in 0..=steps {
            self.check()?;
            let projected = (0..m)
                .map(|i| (x[i] - (x[i] - grad[i]).clamp(lo[i], hi[i])).abs())
                .fold(0., f64::max);
            if iter == 0 {
                initial = projected;
            }
            let rel = if initial == 0. {
                0.
            } else {
                projected / initial
            };
            let cost = 0.5 * (misfit + alpha * penalty);
            trace.push([cost, rms * misfit.sqrt(), penalty.sqrt(), rel]);
            if self.chi_target.is_some_and(|t| t > 0. && misfit <= t) {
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
            let b = Hessian::from_history(&pairs);
            let mut dir = b.step(&x, &grad, &lo, &hi);
            if dot(&dir, &grad) >= 0. {
                pairs.clear();
                for i in 0..m {
                    dir[i] = (x[i] - grad[i]).clamp(lo[i], hi[i]) - x[i];
                }
            }
            let (h, _, _) = eval(&dir, false)?;
            let curvature = dot(&dir, &h);
            if curvature <= 0. {
                reason = 2;
                break;
            }
            // Exact line minimization on the feasible segment for this quadratic.
            let t = (-dot(&grad, &dir) / curvature).clamp(0., 1.);
            let next: Vec<_> = (0..m)
                .map(|i| (x[i] + t * dir[i]).clamp(lo[i], hi[i]))
                .collect();
            if x == next {
                reason = 2;
                break;
            }
            let (ng, nd, nr) = eval(&next, true)?;
            if 0.5 * (nd + alpha * nr) > cost + 1e-13 * cost.max(1.) {
                reason = 2;
                break;
            }
            let s: Vec<_> = (0..m).map(|i| next[i] - x[i]).collect();
            let y: Vec<_> = (0..m).map(|i| ng[i] - grad[i]).collect();
            if dot(&s, &y) > 1e-12 * (dot(&s, &s) * dot(&y, &y)).sqrt() {
                if pairs.len() == MEMORY {
                    pairs.pop_front();
                }
                pairs.push_back((s, y));
            }
            x = next;
            grad = ng;
            misfit = nd;
            penalty = nr;
        }
        let model: Vec<_> = (0..m)
            .map(|i| (reference[i] + x[i] * self.scale * scale[i]).clamp(bounds[0], bounds[1]))
            .collect();
        let predicted = self.apply(0, &model)?;
        Ok(Solution {
            model,
            predicted,
            coverage,
            trace,
            reason,
        })
    }
}

#[path = "joint.rs"]
mod nonlinear;
pub(super) use self::nonlinear::joint;
#[cfg(test)]
mod tests {
    use super::super::AtomicI32;
    use super::*;
    #[test]
    fn constraint_changes_free_variable() {
        let cancel = AtomicI32::new(0);
        let p = Problem {
            matrix: &[1., 0., 0., 1.],
            reference: &[0., 0.],
            observed: &[2., 0.],
            scale: 1.,
            depth: &[1., 1.],
            edges: &[(0, 1, 1.)],
            stream: None,
            chi_target: None,
            cancel: &cancel,
        };
        // Normal matrix [[3,-1],[-1,3]], RHS [2,0]. Fixing x0=.3 forces x1=.1.
        let a = p.bounded(0.5, 100, 1e-10, [-0.3, 0.3]).unwrap();
        assert_eq!(a.reason, 1);
        assert!((a.model[0] - 0.3).abs() < 1e-10 && (a.model[1] - 0.1).abs() < 1e-8);
        let unconstrained = p.solve(0.5, 100, 1e-10).unwrap();
        assert!((unconstrained.model[1] - 0.25).abs() < 1e-8);
    }
    #[test]
    fn wide_limits_match_pcg() {
        let cancel = AtomicI32::new(0);
        let p = Problem {
            matrix: &[1., 2., -1., 3., 0., 1., 2., 4., 1., 1., 1., 1.],
            reference: &[0.2, -0.1, 0.3],
            observed: &[2., -1., 0.7, 0.2],
            scale: 2.,
            depth: &[0.05, 0.1, 0.12],
            edges: &[(0, 1, 1.), (1, 2, 0.35)],
            stream: None,
            chi_target: None,
            cancel: &cancel,
        };
        let a = p.bounded(0.15, 100, 1e-9, [-50., 50.]).unwrap();
        let b = p.solve(0.15, 100, 1e-9).unwrap();
        for i in 0..3 {
            assert!((a.model[i] - b.model[i]).abs() < 1e-7);
        }
        assert!(a.trace.windows(2).all(|r| r[1][0] <= r[0][0] + 1e-12));
    }
    #[test]
    fn outside_reference_and_tied_breakpoints() {
        let cancel = AtomicI32::new(0);
        let p = Problem {
            matrix: &[1., 0., 0., 1.],
            reference: &[-3., 3.],
            observed: &[2., -2.],
            scale: 1.,
            depth: &[0.05, 0.05],
            edges: &[],
            stream: None,
            chi_target: None,
            cancel: &cancel,
        };
        let a = p.bounded(0.01, 100, 1e-8, [-0.1, 0.1]).unwrap();
        assert_eq!(a.reason, 1);
        assert!((a.model[0] - 0.1).abs() < 1e-12 && (a.model[1] + 0.1).abs() < 1e-12);
        assert!(p.bounded(0.1, 10, 1e-4, [1., 0.]).is_err());
    }
}
