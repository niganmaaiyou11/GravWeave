//! Jacobi-PCG on normalized model increments. G is row-major, never form GᵀG.
use super::{sensitivity, slice, AtomicI32, Ordering};
#[path = "bounded.rs"]
mod bounded;
#[path = "evaluation.rs"]
mod evaluation;

#[path = "cuda.rs"]
pub(crate) mod cuda;
#[path = "operator.rs"]
mod operator;
struct Problem<'a> {
    stream: Option<operator::Stream<'a>>,
    matrix: &'a [f64], // physical G
    reference: &'a [f64],
    observed: &'a [f64],
    scale: f64,
    depth: &'a [f64],
    edges: &'a [(usize, usize, f64)],
    // None: original RMS normalisation. Some(0): whitened, no early stop.
    chi_target: Option<f64>,
    cancel: &'a AtomicI32,
}
struct Solution {
    model: Vec<f64>,
    predicted: Vec<f64>,
    coverage: Vec<f64>,
    trace: Vec<[f64; 4]>, // objective, physical RMSE, regularization norm, relative normal residual
    reason: usize,
}
fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}
impl Problem<'_> {
    fn check(&self) -> Result<(), i32> {
        if self.cancel.load(Ordering::Relaxed) != 0 {
            Err(1)
        } else {
            Ok(())
        }
    }
    fn solve(&self, alpha: f64, steps: usize, tol: f64) -> Result<Solution, i32> {
        self.solve_with(alpha, steps, tol, &[], false)
    }
    fn solve_with(
        &self,
        alpha: f64,
        steps: usize,
        tol: f64,
        factor: &[f64],
        unit_shift: bool,
    ) -> Result<Solution, i32> {
        self.solve_rhs(alpha, steps, tol, factor, unit_shift, None)
    }
    fn solve_rhs(
        &self,
        alpha: f64,
        steps: usize,
        tol: f64,
        factor: &[f64],
        unit_shift: bool,
        probe: Option<&[f64]>,
    ) -> Result<Solution, i32> {
        let m = self.reference.len();
        let n = self.observed.len();
        let rms = (dot(self.observed, self.observed) / n as f64).sqrt();
        let rms = if self.chi_target.is_some() || rms == 0. {
            1.
        } else {
            rms
        };
        let gain = self.scale / rms;
        let mut error = if let Some(z) = probe {
            z.iter().map(|v| -v / rms).collect()
        } else if unit_shift {
            vec![0.; n]
        } else {
            self.apply(0, self.reference)?
        };
        if !unit_shift && probe.is_none() {
            for i in 0..n {
                error[i] = (error[i] - self.observed[i]) / rms;
            }
        }
        let mut diag = self.apply(2, &[])?;
        let mut residual = self.apply(1, &error)?;
        for j in 0..m {
            diag[j] *= gain * gain;
            residual[j] *= -gain;
        }
        let max_diag = diag.iter().copied().fold(0., f64::max);
        let coverage = diag
            .iter()
            .map(|v| {
                if max_diag > 0. {
                    (v / max_diag).sqrt()
                } else {
                    0.
                }
            })
            .collect();
        let mu = alpha * n as f64 / m as f64;
        for j in 0..m {
            diag[j] += mu * self.depth[j];
            if unit_shift {
                residual[j] = mu * self.depth[j];
            }
        }
        for &(i, j, w) in self.edges {
            diag[i] += mu * w;
            diag[j] += mu * w;
        }
        if diag.iter().any(|d| !d.is_finite() || *d <= 0.) {
            return Err(-3);
        }
        let mut x = vec![0f64; m];
        let precondition = |r: &[f64], z: &mut [f64]| {
            if factor.is_empty() {
                for j in 0..m {
                    z[j] = r[j] / diag[j];
                }
            } else {
                z.copy_from_slice(r);
                evaluation::forward(factor, z);
                evaluation::backward(factor, z);
            }
        };
        let mut dir = vec![0.; m];
        precondition(&residual, &mut dir);
        let mut z = vec![0.; m];
        let mut h = vec![0.; m];

        let mut rz = dot(&dir, &residual);
        let start = dot(&residual, &residual).sqrt();
        let mut trace = Vec::new();
        let mut reason = 0;
        for iter in 0..=steps {
            self.check()?;
            let mut penalty = 0.;
            for j in 0..m {
                penalty += self.depth[j] * (x[j] - if unit_shift { 1. } else { 0. }).powi(2);
            }
            for &(i, j, w) in self.edges {
                penalty += w * (x[j] - x[i]).powi(2);
            }
            let misfit = dot(&error, &error) / n as f64;
            let reg = penalty / m as f64;
            let rel = if start > 0. {
                dot(&residual, &residual).sqrt() / start
            } else {
                0.
            };
            let metrics = [
                0.5 * (misfit + alpha * reg),
                misfit.sqrt() * rms,
                reg.sqrt(),
                rel,
            ];
            if !metrics.iter().all(|v| v.is_finite()) {
                return Err(-3);
            }
            trace.push(metrics);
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
            for j in 0..m {
                h[j] = mu * self.depth[j] * dir[j];
            }
            for &(i, j, w) in self.edges {
                let diff = mu * w * (dir[i] - dir[j]);
                h[i] += diff;
                h[j] -= diff;
            }
            let mut projected = self.apply(0, &dir)?;
            for v in &mut projected {
                *v *= gain;
            }
            let adj = self.apply(1, &projected)?;
            for j in 0..m {
                h[j] += gain * adj[j];
            }
            let denom = dot(&dir, &h);
            if denom <= 0. || !denom.is_finite() || rz <= 0. {
                return Err(-3);
            }
            let step = rz / denom;
            for j in 0..m {
                x[j] += step * dir[j];
                residual[j] -= step * h[j];
            }
            precondition(&residual, &mut z);
            for i in 0..n {
                error[i] += step * projected[i];
            }
            let next = dot(&z, &residual);
            for j in 0..m {
                dir[j] = z[j] + (next / rz) * dir[j];
            }
            rz = next;
        }
        let model: Vec<_> = x
            .iter()
            .zip(self.reference)
            .map(|(v, b)| {
                if unit_shift {
                    *v
                } else {
                    v * self.scale + if probe.is_some() { 0. } else { *b }
                }
            })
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

// Signed discrete curvature for increasing alpha: residual grows, regularization norm falls.
// Fixed-size diagnostic block: two bracket endpoints, then five bisections.
fn discrepancy(
    center: f64,
    target: f64,
    mut sample: impl FnMut(f64) -> Result<[f64; 4], i32>,
) -> Result<(Vec<[f64; 4]>, Option<usize>), i32> {
    if target <= 0. || !target.is_finite() {
        return Err(-1);
    }
    let mut rows = Vec::new();
    let (mut left, mut right) = (-3., 3.);
    for i in 0..7 {
        let power = match i {
            0 => left,
            1 => right,
            _ => 0.5 * (left + right),
        };
        let row = sample(center * 10f64.powf(power))?;
        if row[3] != 1. || !row.iter().all(|v| v.is_finite()) {
            return Err(-7);
        }
        if i >= 2 {
            if row[1] * row[1] <= target {
                left = power;
            } else {
                right = power;
            }
        }
        rows.push(row);
    }
    rows.sort_by(|a, b| a[0].total_cmp(&b[0]));
    let distance = |i: usize| (rows[i][1].powi(2) - target).abs();
    let selected = (0..7).min_by(|&i, &j| distance(i).total_cmp(&distance(j)));
    Ok((rows, selected))
}

fn corner(samples: &[[f64; 4]]) -> Option<usize> {
    if samples.len() == 7 && samples.iter().filter(|r| r[3] == 1.).count() < 5 {
        return None;
    }
    let mut best = None;
    let mut max = 1e-8;
    for (i, s) in samples.windows(3).enumerate() {
        if s.iter().any(|r| r[1] <= 0. || r[2] <= 0. || r[3] != 1.) {
            continue;
        }
        let dx = (s[1][1] / s[0][1]).ln();
        let dy = (s[1][2] / s[0][2]).ln();
        let u = (s[2][1] / s[1][1]).ln();
        let v = (s[2][2] / s[1][2]).ln();
        if dx <= 0. || dy >= 0. || u <= 0. || v >= 0. {
            continue;
        }
        let den = dx.hypot(dy) * u.hypot(v) * (dx + u).hypot(dy + v);
        if den <= 1e-18 {
            continue;
        }
        let score = 2. * (dx * v - dy * u) / den;
        if score > max {
            max = score;
            best = Some(i + 1);
        }
    }
    best
}

fn run(
    input: &[f64],
    out: &mut [f64],
    count: usize,
    cancel: &AtomicI32,
    progress: Option<&AtomicI32>,
) -> Result<(), i32> {
    // Header: n, mask, iterations, alpha, depth, wx, wy, wz, tolerance, auto,
    // magnetic scale, density ref, magnetic ref, use previous. Then sensitivity input,
    // two observation vectors, optionally two reference grids, then 4 limits for L-BFGS-B or 2 reference shifts for DOI.
    if input.len() < 66 || !input.iter().all(|v| v.is_finite()) {
        return Err(-1);
    }
    let a = &input[..14];
    let n = a[0] as usize;
    let steps = a[2] as usize;
    let mask = a[1] as usize;
    let g = &input[14..];
    let (nx, ny, nz) = (g[0] as usize, g[1] as usize, g[2] as usize);
    if !(4..=20000).contains(&n)
        || !(1..=10_000).contains(&steps)
        || a[2] != steps as f64
        || !(1..=3).contains(&mask)
        || [nx, ny, nz].iter().any(|v| !(1..=256).contains(v))
        || a[3] <= 0.
        || a[4] < 0.
        || a[4] > 4.
        || a[5..8].iter().any(|&v| v < 0.)
        || a[8] <= 0.
        || a[8] >= 1.
        || a[10] <= 0.
        || g[6] <= 0.
        || g[8] <= 0.
        || (ny > 1 && g[7] <= 0.)
    {
        return Err(-1);
    }
    let m = nx * ny * nz;
    let end = 52 + 3 * n;
    let flags = a[13] as usize;
    if flags & !(2016 | 2048 | 4096) > 23 || flags & 192 == 192 || a[13] != flags as f64 {
        return Err(-1);
    }
    // Flag 4096 appends a second regularization parameter for coupled scalar profiles.
    let (g, mag_alpha) = if flags & 4096 != 0 {
        let (&value, body) = g.split_last().ok_or(-1)?;
        if value <= 0. || ny != 1 || mask != 3 || flags & !(4096 | 4 | 2) != 0 || a[9] != 0. {
            return Err(-1);
        }
        (body, value)
    } else { (g, a[3]) };
    // A split profile packs gravity stations first and magnetics second.
    // The final scalar is the split index. Each operator sees only its own rows.
    let split = flags & 2048 != 0;
    let (g, starts, lengths) = if split {
        let (&cut, body) = g.split_last().ok_or(-1)?;
        if mask != 3 || ny != 1 || cut.fract() != 0. || cut < 4. || cut + 4. > n as f64 {
            return Err(-1);
        }
        let cut = cut as usize;
        (body, [0, cut], [cut, n - cut])
    } else {
        (g, [0, 0], [n, n])
    };
    let probes = match flags & 192 {
        64 => 32,
        128 => 64,
        _ => 16,
    };
    let prev = flags & 1 != 0;
    let masked = flags & 2 != 0;
    let start = end + 2 * n + if prev { 2 * m } else { 0 };
    let noise_start = start + if masked { nx * ny } else { 0 };
    let weighted = flags & 4 != 0;
    let base = noise_start + if weighted { 2 * n + 1 } else { 0 };
    if g.len() < base {
        return Err(-2);
    }
    // Optional fixed bivariate Gaussian mixture, followed by weight and class count.
    let (g, mixture) = if flags & 32 != 0 {
        if mask != 3 || g.len() < base + 20 {
            return Err(-1);
        }
        let num = g[g.len() - 1];
        if !(2.0..=32.0).contains(&num)
            || num.fract() != 0.
            || g.len() < base + 8 + 6 * num as usize
        {
            return Err(-1);
        }
        let split = g.len() - 2 - 6 * num as usize;
        let mix = &g[split..];
        if mix[mix.len() - 2] <= 0.
            || mix
                .chunks_exact(6)
                .any(|r| r[0] <= 0. || r[3] <= 0. || r[4] <= 0. || r[5].abs() >= 1.)
        {
            return Err(-1);
        }
        (&g[..split], mix)
    } else {
        (g, &[][..])
    };
    let (g, bounded_doi) = if flags & 1024 != 0 {
        if g.len() != base + 6 || flags & (256 | 512 | 32) != 0 {
            return Err(-1);
        }
        (&g[..base + 4], Some(&g[base + 4..]))
    } else {
        (g, None)
    };
    let (g, vector_joint) = if flags & 512 != 0 {
        if mask != 3
            || g.len() < base + 91
            || a[9] != 0.
            || !mixture.is_empty()
            || flags & 256 != 0
            || flags & 24 == 0
        {
            return Err(-1);
        }
        let i = g.len() - 5;
        if g[i] >= g[i + 1] || g[i + 2] >= g[i + 3] || g[i + 4] <= 0. {
            return Err(-1);
        }
        (
            &g[..i],
            Some([g[i], g[i + 1], g[i + 2], g[i + 3], g[i + 4], 0.]),
        )
    } else {
        (g, None)
    };
    let (g, component_bounds) = if flags & 256 != 0 {
        if mask != 2 || g.len() < base + 88 || a[9] == 2. {
            return Err(-1);
        }
        let i = g.len() - 2;
        if g[i] >= g[i + 1] {
            return Err(-1);
        }
        (&g[..i], Some([g[i], g[i + 1]]))
    } else {
        (g, None)
    };
    // MVI sends two more 43-value prism descriptors after the north basis.
    let vector = g.len() == base + 86 || g.len() == base + 86 + 3 * m;
    if (component_bounds.is_some() || vector_joint.is_some()) && !vector {
        return Err(-1);
    }
    if vector && ((mask != 2 && vector_joint.is_none()) || ny < 2 || prev || m > 100000) {
        return Err(-1);
    }
    let nonlinear = g.len() >= base + 6 && (g.len() - base - 6) % 3 == 0;
    if flags & 4096 != 0 && (!nonlinear || g.len() != base + 6) { return Err(-1); }
    if !mixture.is_empty() && !nonlinear {
        return Err(-1);
    }
    if nonlinear
        && (a[9] != 0.
            || g[base + 4] < 0.
            || (g[base + 4] > 0. && mask != 3)
            || g[base + 5] < 0.
            || g[base + 5] > 1.)
    {
        return Err(-1);
    }
    let bounded = nonlinear || g.len() == base + 4;
    let doi = g.len() == base + 2 || bounded_doi.is_some();
    let basic = 4 + 2 * m + n + 4 * (steps + 1) + 28;
    if (a[9] == 3. && (!weighted || g[noise_start] <= 0.))
        || ![0., 1., 2., 3.].contains(&a[9])
        || (a[9] == 2. && nonlinear)
    {
        return Err(-4);
    }
    let streaming = flags & 24 != 0;
    if streaming && m > 1_000_000 {
        return Err(-2);
    }
    if (!streaming && m * n > 4_000_000 / if vector { 3 } else { 1 })
        || (bounded && m > 100_000)
        || (!bounded && !doi && !vector && g.len() != base)
        || count
            != basic
                + if doi {
                    m + 3
                } else if vector {
                    3 * m
                } else {
                    0
                }
    {
        return Err(-2);
    }
    // Exclude air from both the design matrix and the regularisation graph.
    let air = &g[start..noise_start];
    let chi_target = if weighted {
        let t = g[noise_start];
        if t < 0.
            || (t > 0. && a[9] != 3. && (doi || a[9] != 0.))
            || g[noise_start + 1..base].iter().any(|&v| v <= 0.)
        {
            return Err(-1);
        }
        Some(if a[9] == 3. { 0. } else { t })
    } else {
        None
    };
    if air
        .iter()
        .any(|&v| v < 0. || v > nz as f64 || v.fract() != 0.)
    {
        return Err(-1);
    }
    let active: Vec<_> = (0..m)
        .filter(|&i| !masked || i / (nx * ny) >= air[i % (nx * ny)] as usize)
        .collect();
    if active.is_empty() {
        return Err(-1);
    }
    let mut indices = vec![usize::MAX; m];
    for (j, &i) in active.iter().enumerate() {
        indices[i] = j;
    }
    let mut matrices = Vec::new();
    if !streaming {
        matrices.resize(2 * m * n, 0.);
        let status = unsafe { sensitivity(g.as_ptr(), end, matrices.as_mut_ptr(), m * n, cancel) };
        if status != 0 {
            return Err(status);
        }
    }
    let mut edges = Vec::new();
    let mut depth = Vec::with_capacity(active.len());
    let spacing = g[6]
        .min(g[8])
        .min(if ny == 1 { f64::INFINITY } else { g[7] });
    for &i in &active {
        let layer = i / (nx * ny);
        depth.push(0.05 / (1. + layer as f64 / nz as f64).powf(2. * a[4]));
        if i % nx + 1 < nx {
            edges.push((i, i + 1, a[5] * (spacing / g[6]).powi(2)));
        }
        if i / nx % ny + 1 < ny {
            edges.push((i, i + nx, a[6] * (spacing / g[7]).powi(2)));
        }
        if layer + 1 < nz {
            edges.push((i, i + nx * ny, a[7] * (spacing / g[8]).powi(2)));
        }
    }
    edges.retain_mut(|(i, j, _)| {
        *i = indices[*i];
        *j = indices[*j];
        *j != usize::MAX
    });
    out.fill(0.);
    if vector {
        let q = active.len();
        let mut matrix = if streaming {
            Vec::new()
        } else {
            vec![0.; 3 * q * n]
        };
        let mut descriptors = vec![];
        let weights = if weighted {
            g[noise_start + 1 + n..base].to_vec()
        } else {
            vec![1.; n]
        };
        let mut input = g[..end].to_vec();
        for component in 0..3 {
            if component > 0 {
                let offset = base + (component - 1) * 43;
                input[9..52].copy_from_slice(&g[offset..offset + 43]);
            }
            if streaming {
                descriptors.push(input.clone());
                continue;
            }
            if component > 0 {
                let status = unsafe {
                    sensitivity(input.as_ptr(), end, matrices.as_mut_ptr(), m * n, cancel)
                };
                if status != 0 {
                    return Err(status);
                }
            }
            for r in 0..n {
                for (j, &i) in active.iter().enumerate() {
                    matrix[(3 * r + component) * q + j] = matrices[(n + r) * m + i];
                }
            }
        }
        let mut observed = g[end + n..end + 2 * n].to_vec();
        let sigma = |r: usize| {
            if weighted {
                g[noise_start + 1 + n + r]
            } else {
                1.
            }
        };
        for (r, v) in observed.iter_mut().enumerate() {
            *v /= sigma(r);
        }
        for (r, row) in matrix.chunks_exact_mut(3 * q).enumerate() {
            for v in row {
                *v /= sigma(r);
            }
        }
        let mut graph = Vec::with_capacity(edges.len() * 3);
        for c in 0..3 {
            graph.extend(edges.iter().map(|&(i, j, w)| (i + c * q, j + c * q, w)));
        }
        let mut zero = vec![0.; 3 * q];
        if g.len() > base + 86 {
            for c in 0..3 {
                for (j, &i) in active.iter().enumerate() {
                    zero[c * q + j] = g[base + 86 + c * m + i];
                }
            }
        }
        let mut streams: Vec<operator::Stream<'_>> = Vec::new();
        for desc in &descriptors {
            streams.push(operator::Stream {
                grid: desc,
                cells: &active,
                sigma: &weights,
                channel: 1,
                extra: Vec::new(),
                device: if flags & 16 != 0 {
                    Some(match streams.first().and_then(|s| s.device.as_ref()) {
                        Some(first) => first.component(desc)?,
                        None => cuda::Device::new(desc, &active, &weights)?,
                    })
                } else {
                    None
                },
            });
        }
        let stream = if streaming {
            let mut first = streams.remove(0);
            first.extra = streams;
            Some(first)
        } else {
            None
        };
        let depths = depth.repeat(3);
        let model = Problem {
            matrix: &matrix,
            observed: &observed,
            reference: &zero,
            scale: a[10],
            depth: &depths,
            edges: &graph,
            stream,
            chi_target,
            cancel,
        };
        let solve = |alpha| match component_bounds {
            Some(bounds) => model.bounded(alpha, steps, a[8], bounds),
            None => model.solve(alpha, steps, a[8]),
        };
        let sample = |alpha| {
            let sol = solve(alpha)?;
            let last = sol.trace.last().unwrap();
            Ok([alpha, last[1], last[2], sol.reason as f64])
        };
        let (samples, selected) = if a[9] == 1. {
            let mut data = Vec::new();
            for e in -3..=3 {
                data.push(sample(a[3] * 10f64.powi(e))?);
            }
            let index = corner(&data);
            (data, index)
        } else if a[9] == 2. {
            let (data, index, _) =
                model.trace_gcv_progress(a[3], steps, a[8], probes, progress, None)?;
            (data, index)
        } else if a[9] == 3. {
            discrepancy(a[3], g[noise_start], sample)?
        } else {
            (Vec::new(), None)
        };
        let alpha = selected.map_or(a[3], |i| samples[i][0]);
        let s = if let Some(options) = vector_joint {
            let weights_g = if weighted {
                g[noise_start + 1..noise_start + 1 + n].to_vec()
            } else {
                vec![1.; n]
            };
            let observed_g = g[end..end + n]
                .iter()
                .zip(&weights_g)
                .map(|(v, s)| v / s)
                .collect::<Vec<_>>();
            let reference_g = vec![0.; q];
            let gravity = Problem {
                matrix: &[],
                observed: &observed_g,
                reference: &reference_g,
                scale: 500.,
                depth: &depth,
                edges: &edges,
                stream: Some(operator::Stream {
                    grid: &g[..end],
                    cells: &active,
                    sigma: &weights_g,
                    channel: 0,
                    extra: Vec::new(),
                    device: if flags & 16 != 0 {
                        Some(cuda::Device::new(&g[..end], &active, &weights_g)?)
                    } else {
                        None
                    },
                }),
                chi_target,
                cancel,
            };
            let mut results = bounded::joint(
                &[(0, gravity), (1, model)],
                &options,
                &[],
                &active,
                alpha,
                alpha,
                steps,
                a[8],
            )?;
            let gr = &results[0];
            let b = &mut out[..count];
            b[..4].copy_from_slice(&[gr.trace.len() as f64, alpha, gr.reason as f64, -1.]);
            for (j, &i) in active.iter().enumerate() {
                b[4 + i] = gr.model[j];
                b[4 + m + i] = gr.coverage[j];
            }
            for (i, v) in gr.predicted.iter().enumerate() {
                b[4 + 2 * m + i] = v * weights_g[i];
            }
            for (dst, src) in b[4 + 2 * m + n..basic].chunks_exact_mut(4).zip(&gr.trace) {
                dst.copy_from_slice(src);
            }
            results.pop().unwrap()
        } else {
            solve(alpha)?
        };
        let block = &mut out[count..2 * count];
        block[..4].copy_from_slice(&[
            s.trace.len() as f64,
            alpha,
            s.reason as f64,
            selected.map_or(-1., |i| i as f64),
        ]);
        for (dst, src) in block[basic - 28..basic].chunks_exact_mut(4).zip(&samples) {
            dst.copy_from_slice(src);
        }
        let mut peak = 0f64;
        for (j, &i) in active.iter().enumerate() {
            for c in 0..3 {
                let k = c * q + j;
                block[basic + c * m + i] = s.model[k];
                block[4 + i] = block[4 + i].hypot(s.model[k]);
                block[4 + m + i] = block[4 + m + i].hypot(s.coverage[k]);
            }
            peak = peak.max(block[4 + m + i]);
        }
        if peak > 0. {
            for v in &mut block[4 + m..4 + 2 * m] {
                *v /= peak;
            }
        }
        for (r, v) in s.predicted.iter().enumerate() {
            block[4 + 2 * m + r] = v * sigma(r);
        }
        for (dst, src) in block[4 + 2 * m + n..basic]
            .chunks_exact_mut(4)
            .zip(&s.trace)
        {
            dst.copy_from_slice(src);
        }
        return Ok(());
    }
    let mut grids = [Vec::new(), Vec::new()];
    let mut refs = [Vec::new(), Vec::new()];
    let mut obs = [Vec::new(), Vec::new()];
    let mut sigmas = [Vec::new(), Vec::new()];
    for k in 0..2 {
        if mask & (1 << k) == 0 {
            continue;
        }
        let start = starts[k];
        let stations = lengths[k];
        if split && streaming {
            grids[k].extend_from_slice(&g[..52]);
            grids[k].extend_from_slice(&g[52 + 3 * start..52 + 3 * (start + stations)]);
        }
        let reference = if prev {
            active.iter().map(|&i| g[end + 2 * n + k * m + i]).collect()
        } else {
            vec![a[11 + k]; active.len()]
        };
        let matrix = if streaming {
            &mut matrices[..]
        } else {
            &mut matrices[(k * n + start) * m..(k * n + start + stations) * m]
        };
        if masked && !streaming {
            for row in 0..stations {
                for (j, &i) in active.iter().enumerate() {
                    matrix[row * active.len() + j] = matrix[row * m + i];
                }
            }
        }
        let mut observed = g[end + k * n + start..end + k * n + start + stations].to_vec();
        let sigma_start = noise_start + 1 + k * n + start;
        if weighted {
            for (row, d) in observed.iter_mut().enumerate() {
                let sigma = g[sigma_start + row];
                *d /= sigma;
                if streaming {
                    continue;
                }
                for a in &mut matrix[row * active.len()..(row + 1) * active.len()] {
                    *a /= sigma;
                }
            }
        }
        let weights = if weighted {
            g[sigma_start..sigma_start + stations].to_vec()
        } else {
            vec![1.; stations]
        };
        refs[k] = reference;
        obs[k] = observed;
        sigmas[k] = weights;
    }
    let mut problems = Vec::new();
    for k in 0..2 {
        if mask & (1 << k) == 0 {
            continue;
        }
        let weights = &sigmas[k];
        let station_grid = if split { &grids[k][..] } else { &g[..end] };
        let offset = (k * n + starts[k]) * m;
        let matrix = if streaming {
            &[][..]
        } else {
            &matrices[offset..offset + active.len() * lengths[k]]
        };
        let problem = Problem {
            stream: if streaming {
                Some(operator::Stream {
                    device: if flags & 16 != 0 {
                        Some(cuda::Device::new(station_grid, &active, weights)?)
                    } else {
                        None
                    },
                    grid: station_grid,
                    cells: &active,
                    sigma: &weights,
                    channel: k,
                    extra: Vec::new(),
                })
            } else {
                None
            },
            chi_target,
            matrix: if streaming {
                &[]
            } else {
                &matrix[..active.len() * lengths[k]]
            },
            reference: &refs[k],
            observed: &obs[k],
            scale: if k == 0 { 500. } else { a[10] },
            depth: &depth,
            edges: &edges,
            cancel,
        };
        problems.push((k, problem));
    }
    let mut options = if nonlinear {
        g[base..].to_vec()
    } else {
        Vec::new()
    };
    if nonlinear {
        let mut seen = std::collections::HashSet::new();
        for row in options[6..].chunks_exact_mut(3) {
            let k = row[0] as usize;
            let i = row[1] as usize;
            if k > 1
                || row[0] != k as f64
                || mask & (1 << k) == 0
                || i >= m
                || row[1] != i as f64
                || indices[i] == usize::MAX
                || row[2] < g[base + 2 * k]
                || row[2] > g[base + 2 * k + 1]
                || !seen.insert((k, i))
            {
                return Err(-1);
            }
            row[1] = indices[i] as f64;
        }
    }
    let mut joint = if nonlinear {
        bounded::joint(&problems, &options, mixture, &active, a[3], mag_alpha, steps, a[8])?.into_iter()
    } else {
        Vec::new().into_iter()
    };
    for (k, problem) in problems {
        let sigma_start = noise_start + 1 + k * n + starts[k];
        let solve = |alpha: f64| {
            if bounded {
                problem.bounded(alpha, steps, a[8], [g[base + 2 * k], g[base + 2 * k + 1]])
            } else {
                problem.solve(alpha, steps, a[8])
            }
        };
        let mut samples = Vec::new();
        let mut selected = None;
        let mut factor = Vec::new();
        if a[9] == 1. {
            for power in -3..=3 {
                let alpha = a[3] * 10.0f64.powi(power);
                let s = solve(alpha)?;
                let last = s.trace.last().unwrap();
                samples.push([alpha, last[1], last[2], s.reason as f64]);
            }
            selected = corner(&samples);
        } else if a[9] == 3. {
            (samples, selected) = discrepancy(a[3], g[noise_start], |alpha| {
                let s = solve(alpha)?;
                let last = s.trace.last().unwrap();
                Ok([alpha, last[1], last[2], s.reason as f64])
            })?;
        } else if a[9] == 2. {
            (samples, selected, factor) = if bounded || streaming || m > 1024 || n > 512 {
                problem.trace_gcv_progress(
                    a[3],
                    steps,
                    a[8],
                    probes,
                    progress,
                    if bounded {
                        Some([g[base + 2 * k], g[base + 2 * k + 1]])
                    } else {
                        None
                    },
                )?
            } else {
                problem.gcv(a[3])?
            };
        }
        let alpha = selected.map_or(if k == 1 { mag_alpha } else { a[3] }, |i| samples[i][0]);
        let s = if nonlinear {
            joint.next().ok_or(-3)?
        } else if factor.is_empty() {
            solve(alpha)?
        } else {
            problem.solve_with(alpha, steps, a[8], &factor, false)?
        };
        let block = &mut out[k * count..(k + 1) * count];
        block[..4].copy_from_slice(&[
            s.trace.len() as f64,
            alpha,
            s.reason as f64,
            selected.map_or(-1., |i| i as f64),
        ]);
        for (j, &i) in active.iter().enumerate() {
            block[4 + i] = s.model[j];
            block[4 + m + i] = s.coverage[j];
        }
        for (row, &pred) in s.predicted.iter().enumerate() {
            block[4 + 2 * m + row] = if weighted {
                pred * g[sigma_start + row]
            } else {
                pred
            };
        }
        if doi {
            let mut shifted = vec![0.; 3 + active.len()];
            if let Some(shifts) = bounded_doi {
                let delta = shifts[k];
                if delta <= 0. {
                    return Err(-1);
                }
                let prior: Vec<_> = problem.reference.iter().map(|v| v + delta).collect();
                let alt = problem.bounded_data(
                    alpha,
                    steps,
                    a[8],
                    [g[base + 2 * k], g[base + 2 * k + 1]],
                    problem.observed,
                    &prior,
                )?;
                if alt.reason != 1 || s.reason != 1 {
                    return Err(-9);
                }
                let last = alt.trace.last().unwrap();
                shifted[..3].copy_from_slice(&[(alt.trace.len() - 1) as f64, last[3], last[1]]);
                for (j, v) in alt.model.iter().enumerate() {
                    shifted[3 + j] = ((v - s.model[j]) / delta).abs();
                }
            } else {
                problem.doi(&s, alpha, steps, a[8], g[base + k], &factor, &mut shifted)?;
            }
            block[basic..basic + 3].copy_from_slice(&shifted[..3]);
            for (j, &i) in active.iter().enumerate() {
                block[basic + 3 + i] = shifted[3 + j];
            }
        }
        let trace = &mut block[4 + 2 * m + n..basic];
        for (to, from) in trace.chunks_exact_mut(4).zip(&s.trace) {
            to.copy_from_slice(from);
        }
        for (to, from) in trace[4 * (steps + 1)..].chunks_exact_mut(4).zip(&samples) {
            to.copy_from_slice(from);
        }
    }
    Ok(())
}

#[no_mangle]
pub unsafe extern "C" fn pcg(
    input: *const f64,
    n: usize,
    out: *mut f64,
    count: usize,
    cancel: &AtomicI32,
) -> i32 {
    execute(input, n, out, count, cancel, None)
}

// The desktop host owns both atomics until the synchronous FFI call returns.
#[no_mangle]
pub unsafe extern "C" fn pcg_desktop(
    input: *const f64,
    n: usize,
    out: *mut f64,
    count: usize,
    state: &[AtomicI32; 2],
) -> i32 {
    execute(input, n, out, count, &state[0], Some(&state[1]))
}
unsafe fn execute(
    input: *const f64,
    n: usize,
    out: *mut f64,
    count: usize,
    cancel: &AtomicI32,
    progress: Option<&AtomicI32>,
) -> i32 {
    if input.is_null() || out.is_null() || count == 0 || count > 4_000_000 {
        return -1;
    }
    match run(
        slice::from_raw_parts(input, n),
        slice::from_raw_parts_mut(out, 2 * count),
        count,
        cancel,
        progress,
    ) {
        Ok(()) => 0,
        Err(code) => code,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn joint_unequal_stations_use_channel_means() {
        let stop = AtomicI32::new(0);
        let make = |n: usize| Problem {
            matrix: &[1.; 8][..n],
            reference: &[0.],
            observed: &[2.; 8][..n],
            scale: 1.,
            depth: &[1.],
            edges: &[],
            stream: None,
            chi_target: Some(0.),
            cancel: &stop,
        };
        // Each channel minimizes ((x - 2)^2 + x^2) / 2, even after duplicating rows.
        for (a, b) in [(4, 8), (8, 4)] {
            let fields = [(0, make(a)), (1, make(b))];
            let result = bounded::joint(
                &fields, &[-5., 5., -5., 5., 0., 0.], &[], &[0], 1., 1., 50, 1e-9,
            ).unwrap();
            let pair = bounded::joint(
                &fields, &[-5., 5., -5., 5., 0., 0.], &[], &[0], 1., 3., 50, 1e-9,
            ).unwrap();
            assert!((pair[0].model[0] - 1.).abs() < 1e-9);
            assert!((pair[1].model[0] - 0.5).abs() < 1e-9);
            for (solution, count) in result.iter().zip([a, b]) {
                assert_eq!(solution.reason, 1);
                assert_eq!(solution.predicted.len(), count);
                assert!((solution.model[0] - 1.).abs() < 1e-9);
            }
        }
    }

    #[test]
    fn analytic_reference_and_smoothing() {
        let stop = AtomicI32::new(0);
        let problem = Problem {
            matrix: &[1., 0., 0., 1.],
            reference: &[1., 0.],
            observed: &[1., -1.],
            scale: 1.,
            depth: &[1., 1.],
            edges: &[(0, 1, 1.)],
            stream: None,
            chi_target: None,
            cancel: &stop,
        };
        // (I + R) delta = [0,-1], symmetric 2x2 system with diagonal 3 and off-diagonal -1.
        let s = problem.solve(1., 10, 1e-10).unwrap();
        assert_eq!(s.reason, 1);
        assert!((s.model[0] - 0.875).abs() < 1e-11 && (s.model[1] + 0.375).abs() < 1e-11);
        assert!(s.trace.windows(2).all(|r| r[1][0] <= r[0][0] + 1e-12));
        assert_eq!(s.model, s.predicted);
        assert_eq!(s.coverage, [1., 1.]);
        stop.store(1, Ordering::Relaxed);
        assert!(matches!(problem.solve(1., 10, 1e-10), Err(1)));
    }

    #[test]
    fn discrepancy_search_and_unreachable_target() {
        let solve = |a: f64| Ok([a, 2. * a / (1. + a), 0., 1.]);
        for (target, idx) in [(1., 3), (5., 6), (1e-10, 0)] {
            let (s, best) = discrepancy(1., target, solve).unwrap();
            assert_eq!(s.len(), 7);
            if target == 1. {
                assert_eq!(s[best.unwrap()][0], 1.);
            } else {
                assert_eq!(best, Some(idx));
            }
        }
        assert_eq!(discrepancy(1., 1., |_| Ok([0.; 4])).unwrap_err(), -7);
    }
    #[test]
    fn weighted_solution_and_target_stop() {
        let cancel = AtomicI32::new(0);
        // G=[1,1], d=[1,5], sigma=[1,2]. Solve after row whitening.
        let mut p = Problem {
            matrix: &[1., 0.5],
            observed: &[1., 2.5],
            reference: &[0.],
            scale: 1.,
            depth: &[1.],
            edges: &[],
            stream: None,
            chi_target: Some(0.),
            cancel: &cancel,
        };
        for s in [
            p.solve(0.5, 20, 1e-9).unwrap(),
            p.bounded(0.5, 20, 1e-9, [-10., 10.]).unwrap(),
        ] {
            assert!((s.model[0] - 1.).abs() < 1e-8);
            assert!((s.trace.last().unwrap()[1] - 2f64.sqrt()).abs() < 1e-8);
        }
        p.chi_target = Some(2.1);
        for s in [
            p.solve(0.5, 20, 1e-9).unwrap(),
            p.bounded(0.5, 20, 1e-9, [-10., 10.]).unwrap(),
        ] {
            assert_eq!(s.reason, 3);
            assert_eq!(s.trace.len(), 2);
        }
    }
    #[test]
    fn nonuniform_columns_and_exact_reference() {
        let stop = AtomicI32::new(0);
        let p = Problem {
            matrix: &[0., 0., 1., 0., 0., 2.],
            reference: &[2., -3., 4.],
            observed: &[4., 8.],
            scale: 500.,
            depth: &[0.05, 0.05, 0.02],
            edges: &[],
            stream: None,
            chi_target: None,
            cancel: &stop,
        };
        let s = p.solve(0.2, 12, 1e-6).unwrap();
        assert_eq!(s.model, p.reference);
        assert_eq!(s.trace.len(), 1);
        assert_eq!(s.coverage, [0., 0., 1.]);
        assert_eq!(s.reason, 1);
    }

    #[test]
    fn corner_requires_convergence_and_curvature() {
        let mut points = [[0.1, 1., 100., 1.], [1., 2., 2., 1.], [10., 100., 1., 1.]];
        assert_eq!(corner(&points), Some(1));
        points[0][3] = 0.;
        assert_eq!(corner(&points), None);
        assert_eq!(corner(&[[1., 1., 1., 1.]; 7]), None);
        let mut sparse = [[0., 0., 0., 0.]; 7];
        points[0][3] = 1.;
        sparse[2..5].copy_from_slice(&points);
        assert_eq!(corner(&sparse), None);
    }

    #[test]
    fn malformed_layout_is_rejected() {
        let stop = AtomicI32::new(0);
        assert_eq!(run(&[0.; 100], &mut [0.; 20], 10, &stop, None), Err(-1));
    }
}
