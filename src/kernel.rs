use std::{f64::consts::TAU, slice, thread, sync::atomic::{AtomicI32, Ordering}};

mod pcg;
mod poly;
mod spectral;
mod briggs;

struct Unit<'a> {
    magnet: f64,
    half: [f64;2],
    edges: &'a [f64],
}

fn field(unit: &Unit, x: f64, z: f64) -> (f64,f64) {
    let (mut g,mut m,mut wind)=(0.,0.,0.);
    for e in unit.edges.chunks_exact(10) {
        let (dx,dz)=(x-e[0],z-e[1]);
        let (a,b)=(dx*e[3]+dz*e[4],dx*e[4]-dz*e[3]);
        let c=e[2]-a;
        let phi=(b*e[2]).atan2(b*b-a*c);
        wind+=phi;
        let (r,s)=(a*a+b*b+1e-24,c*c+b*b+1e-24);
        if unit.half==[0.,0.] {
            let (l,q)=(0.5*r.ln(),0.5*s.ln());
            g+=e[5]*(c*q+a*l+b*phi-e[2]);
            m+=e[6]*(l-q)+e[7]*phi;
        } else {
            for (side,&h) in unit.half.iter().enumerate() {
                let d=(b*b+h*h+1e-24).sqrt();
                let near=(h/r.sqrt()).asinh();
                let far=(h/s.sqrt()).asinh();
                let edge=(a/d).asinh()+(c/d).asinh();
                let signed=if side==0 {-edge} else {edge};
                let omega=if b==0. {0.} else {b.signum()*((a*h).atan2(b.abs()*(r+h*h).sqrt())
                    +(c*h).atan2(b.abs()*(s+h*h).sqrt()))};
                g-=e[5]*(a*near+c*far+h*edge-b*omega)/2.;
                m+=(e[6]*(far-near)+e[7]*omega+e[8]*signed-e[9]*(omega-(if h==0. {0.} else {h.signum()})*phi))/2.;
            }
        }
    }
    // 精确落在有限体端面时采用两侧极限均值。双零是无限走向的编码。
    let weight=if unit.half==[0.,0.] {1.}
        else if unit.half.iter().any(|&h|h<0.) {0.}
        else if unit.half.contains(&0.) {0.5} else {1.};
    let interior=weight*(-wind/TAU+0.5).floor();
    (g,m+interior*unit.magnet)
}

// 规则网格的灵敏度矩阵。北向为 x，东向为 y；二维时只使用剖面横距。
// 每行对应一个观测点，每列对应一个单元，单元顺序为 x 最快、深度最慢。
#[no_mangle]
pub unsafe extern "C" fn sensitivity(input:*const f64,n:usize,out:*mut f64,count:usize,cancel:&AtomicI32)->i32 {
    if input.is_null()||out.is_null()||n<55||count==0||count>4_000_000{return -1}
    let v=slice::from_raw_parts(input,n);
    if !v.iter().all(|x|x.is_finite()){return -1}
    let (nx,ny,nz)=(v[0] as usize,v[1] as usize,v[2] as usize);
    if !(1..=512).contains(&nx)||!(1..=512).contains(&ny)||!(1..=512).contains(&nz){return -1}
    let cells=nx*ny*nz;
    if count%cells!=0||n!=52+3*(count/cells){return -2}
    let (gx,gy,top,dx,dy,dz)=(v[3],v[4],v[5],v[6],v[7],v[8]);
    let (grav,mag)=slice::from_raw_parts_mut(out,2*count).split_at_mut(count);
    let threads=thread::available_parallelism().map_or(2,|n|n.get()).min(12);
    let block=count.div_ceil(threads);
    thread::scope(|scope|{
        for(k,(gg,mm))in grav.chunks_mut(block).zip(mag.chunks_mut(block)).enumerate(){
            scope.spawn(move||{
                for j in 0..gg.len(){
                    if j%64==0 && cancel.load(Ordering::Relaxed)!=0 {return;}
                    let index=k*block+j;
                    let cell=index%cells;
                    let s=52+3*(index/cells);
                    let x=v[s]-gx-(cell%nx) as f64*dx;
                    let y=v[s+1]-gy-((cell/nx)%ny) as f64*dy;
                    let z=v[s+2]-top+(cell/(nx*ny)) as f64*dz;
                    let half=if ny==1 {[0.,0.]} else {[y,dy-y]};
                    let prism=Unit{edges:&v[12..52],magnet:v[9],half};
                    let (g,m)=field(&prism,x,z);
                    gg[j]=g;mm[j]=m;
                }
            });
        }
    });
    cancel.load(Ordering::Relaxed)
}

// 输入为固定长度的网格描述，后接各单元的边界积分系数。输出为两个连续的行优先数组。
#[no_mangle]
pub unsafe extern "C" fn compute(input:*const f64,n:usize,out:*mut f64,count:usize,cancel:&AtomicI32)->i32 {
    if input.is_null()||out.is_null()||n<8||count==0||count>4_000_000{return -1}
    let v=slice::from_raw_parts(input,n);
    let width=v[0] as usize;
    if width==0||width>count||!v.iter().all(|x|x.is_finite()){return -1}
    let scattered=v[1]==-1.;
    let mut units=Vec::new();
    let mut i=if scattered {8+3*count} else {8};
    if i>n{return -1}
    while i<n {
        if n-i<4||v[i]<0.||v[i]>20000.{return -2}
        let end=i+4+10*(v[i] as usize);
        if end>n{return -2}
        units.push(Unit{magnet:v[i+1],half:[v[i+2],v[i+3]],edges:&v[i+4..end]});
        i=end;
    }
    let (grav,mag)=slice::from_raw_parts_mut(out,2*count).split_at_mut(count);
    let threads=thread::available_parallelism().map_or(2,|n|n.get()).min(12);
    let block=count.div_ceil(threads);
    thread::scope(|scope|{
        for (k,(gg,mm)) in grav.chunks_mut(block).zip(mag.chunks_mut(block)).enumerate(){
            let bodies=&units;
            scope.spawn(move||{
                for j in 0..gg.len(){
                    if j%64 == 0 && cancel.load(Ordering::Relaxed)!=0 {return;}
                    let idx=k*block+j;
                    let (x,y,z)=if scattered {
                        (v[8+3*idx],v[9+3*idx],v[10+3*idx])
                    }else{
                        (v[2]+(idx%width) as f64*v[3],0.,v[4]+(idx/width) as f64*v[5])
                    };
                    let (mut g,mut m)=(v[6],v[7]);
                    for unit in bodies{
                        let (a,b)=if scattered && unit.half!=[0.,0.]{
                            let local=Unit{half:[unit.half[0]+y,unit.half[1]-y],..*unit};
                            field(&local,x,z)
                        }else{field(unit,x,z)};
                        g+=a;m+=b;
                    }
                    gg[j]=g;mm[j]=m;
                }
            });
        }
    });
    cancel.load(Ordering::Relaxed)
}

// 无矩阵批量正演、伴随与列范数平方核。复用 sensitivity 的规则网格头与边界积分。
// mode: 0 = G*v ([batch,c,cells] -> [batch,c,n_obs])
//       1 = G^T*v ([batch,c,n_obs] -> [batch,c,cells])
//       2 = diag(G^T*G) ([c,cells], 忽略 input 与 batch)
// channel: 0 = grav, 1 = mag, 2 = both (planar: 通道 0 为 grav，通道 1 为 mag)
#[no_mangle]
pub unsafe extern "C" fn matrix_free(
    grid: *const f64,
    grid_len: usize,
    mode: i32,
    channel: i32,
    batch: usize,
    input: *const f64,
    out: *mut f64,
    cancel: &AtomicI32,
) -> i32 {
    if grid.is_null() || out.is_null() || grid_len < 55 || !(0..=2).contains(&mode) || !(0..=2).contains(&channel) {
        return -1;
    }
    if (grid_len - 52) % 3 != 0 {
        return -2;
    }
    let v = slice::from_raw_parts(grid, grid_len);
    if !v.iter().all(|x| x.is_finite()) {
        return -1;
    }
    let (nx, ny, nz) = (v[0] as usize, v[1] as usize, v[2] as usize);
    if !(1..=512).contains(&nx) || !(1..=512).contains(&ny) || !(1..=512).contains(&nz) {
        return -1;
    }
    let cells = match nx.checked_mul(ny).and_then(|t| t.checked_mul(nz)) {
        Some(c) if c > 0 && c <= 262_144 => c,
        _ => return -1,
    };
    let n_obs = (grid_len - 52) / 3;
    if n_obs == 0 || n_obs > 100_000 {
        return -2;
    }
    let b = if mode == 2 { 1 } else { batch };
    if b == 0 || b > 128 {
        return -1;
    }
    let n_ch = if channel == 2 { 2usize } else { 1usize };
    let (in_len, out_len) = match mode {
        0 => (cells, n_obs),
        1 => (n_obs, cells),
        _ => (0, cells),
    };
    if mode != 2 && input.is_null() {
        return -1;
    }
    let inp = if mode == 2 {
        &[][..]
    } else {
        let total = match b.checked_mul(n_ch).and_then(|t| t.checked_mul(in_len)) {
            Some(t) => t,
            None => return -1,
        };
        let s = slice::from_raw_parts(input, total);
        if !s.iter().all(|x| x.is_finite()) {
            return -1;
        }
        s
    };
    let out_total = match b.checked_mul(n_ch).and_then(|t| t.checked_mul(out_len)) {
        Some(t) => t,
        None => return -1,
    };
    let dst = slice::from_raw_parts_mut(out, out_total);
    let (gx, gy, top, dx, dy, dz, magnet) = (v[3], v[4], v[5], v[6], v[7], v[8], v[9]);
    let edges = &v[12..52];
    let threads = thread::available_parallelism().map_or(2, |p| p.get()).min(12);
    // 并行维度：mode=0 按 (batch, obs) 切块；mode=1/2 按 cell 切块，避免竞争写入。
    if mode == 0 {
        let per_batch = n_ch * n_obs;
        for (bi, batch_out) in dst.chunks_exact_mut(per_batch).enumerate() {
            let (out_a, out_b) = if n_ch == 2 { batch_out.split_at_mut(n_obs) } else { (batch_out, &mut [][..]) };
            let in_base = bi * n_ch * cells;
            let (in_a, in_b) = if n_ch == 2 {
                (&inp[in_base..in_base + cells], &inp[in_base + cells..in_base + 2 * cells])
            } else {
                (&inp[in_base..in_base + cells], &[][..])
            };
            let obs_block = n_obs.div_ceil(threads);
            let mut b_chunks = out_b.chunks_mut(obs_block);
            thread::scope(|scope| {
                for (k, part_a) in out_a.chunks_mut(obs_block).enumerate() {
                    let mut part_b = if n_ch == 2 { b_chunks.next() } else { None };
                    scope.spawn(move || {
                        let start_o = k * obs_block;
                        for off in 0..part_a.len() {
                            if cancel.load(Ordering::Relaxed) != 0 {
                                return;
                            }
                            let o = start_o + off;
                            let s = 52 + 3 * o;
                            let sx = v[s] - gx;
                            let sy = v[s + 1] - gy;
                            let sz = v[s + 2] - top;
                            let (mut sa, mut sb) = (0.0f64, 0.0f64);
                            for c in 0..cells {
                                if c % 512 == 0 && cancel.load(Ordering::Relaxed) != 0 {
                                    return;
                                }
                                let x = sx - (c % nx) as f64 * dx;
                                let y = sy - ((c / nx) % ny) as f64 * dy;
                                let z = sz + (c / (nx * ny)) as f64 * dz;
                                let half = if ny == 1 { [0., 0.] } else { [y, dy - y] };
                                let prism = Unit { edges, magnet, half };
                                let (g, m) = field(&prism, x, z);
                                if channel == 0 {
                                    sa += g * in_a[c];
                                } else if channel == 1 {
                                    sa += m * in_a[c];
                                } else {
                                    sa += g * in_a[c];
                                    sb += m * in_b[c];
                                }
                            }
                            part_a[off] = sa;
                            if let Some(pb) = part_b.as_deref_mut() {
                                pb[off] = sb;
                            }
                        }
                    });
                }
            });
            if cancel.load(Ordering::Relaxed) != 0 {
                return cancel.load(Ordering::Relaxed);
            }
        }
    } else {
        let per_batch = n_ch * cells;
        for (bi, batch_out) in dst.chunks_exact_mut(per_batch).enumerate() {
            let (out_a, out_b) = if n_ch == 2 { batch_out.split_at_mut(cells) } else { (batch_out, &mut [][..]) };
            let (in_a, in_b) = if mode == 2 {
                (&[][..], &[][..])
            } else {
                let in_base = bi * n_ch * n_obs;
                if n_ch == 2 {
                    (&inp[in_base..in_base + n_obs], &inp[in_base + n_obs..in_base + 2 * n_obs])
                } else {
                    (&inp[in_base..in_base + n_obs], &[][..])
                }
            };
            let cell_block = cells.div_ceil(threads);
            let mut b_chunks = out_b.chunks_mut(cell_block);
            thread::scope(|scope| {
                for (k, part_a) in out_a.chunks_mut(cell_block).enumerate() {
                    let mut part_b = if n_ch == 2 { b_chunks.next() } else { None };
                    scope.spawn(move || {
                        let start_c = k * cell_block;
                        for off in 0..part_a.len() {
                            if cancel.load(Ordering::Relaxed) != 0 {
                                return;
                            }
                            let c = start_c + off;
                            let cx = gx + (c % nx) as f64 * dx;
                            let cy = gy + ((c / nx) % ny) as f64 * dy;
                            let cz = top - (c / (nx * ny)) as f64 * dz;
                            let (mut sa, mut sb) = (0.0f64, 0.0f64);
                            for o in 0..n_obs {
                                if o % 512 == 0 && cancel.load(Ordering::Relaxed) != 0 {
                                    return;
                                }
                                let s = 52 + 3 * o;
                                let x = v[s] - cx;
                                let y = v[s + 1] - cy;
                                let z = v[s + 2] - cz;
                                let half = if ny == 1 { [0., 0.] } else { [y, dy - y] };
                                let prism = Unit { edges, magnet, half };
                                let (g, m) = field(&prism, x, z);
                                if mode == 2 {
                                    if channel == 0 {
                                        sa += g * g;
                                    } else if channel == 1 {
                                        sa += m * m;
                                    } else {
                                        sa += g * g;
                                        sb += m * m;
                                    }
                                } else if channel == 0 {
                                    sa += g * in_a[o];
                                } else if channel == 1 {
                                    sa += m * in_a[o];
                                } else {
                                    sa += g * in_a[o];
                                    sb += m * in_b[o];
                                }
                            }
                            part_a[off] = sa;
                            if let Some(pb) = part_b.as_deref_mut() {
                                pb[off] = sb;
                            }
                        }
                    });
                }
            });
            if cancel.load(Ordering::Relaxed) != 0 {
                return cancel.load(Ordering::Relaxed);
            }
        }
    }
    cancel.load(Ordering::Relaxed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matrix_free_matches_sensitivity_and_adjoint() {
        let (nx, ny, nz) = (4usize, 3usize, 2usize);
        let cells = nx * ny * nz;
        let n_obs = 5usize;
        let mut grid = vec![nx as f64, ny as f64, nz as f64, 0., 0., 0., 5., 5., 5., 1.2, 0., 0.];
        for (x, z, tx, tz) in [(0., -5., 1., 0.), (5., -5., 0., 1.), (5., 0., -1., 0.), (0., 0., 0., -1.)] {
            grid.extend_from_slice(&[x, z, 5., tx, tz, tx * 0.5, 0.25, 0.15, 0.1, 0.2]);
        }
        for i in 0..n_obs {
            grid.extend_from_slice(&[2.0 + i as f64 * 4.0, 1.5 + i as f64 * 2.5, 4.0 + i as f64]);
        }
        let cancel = AtomicI32::new(0);
        let mut dense = vec![0.0f64; 2 * n_obs * cells];
        unsafe {
            assert_eq!(sensitivity(grid.as_ptr(), grid.len(), dense.as_mut_ptr(), n_obs * cells, &cancel), 0);
        }
        let (gg, mm) = dense.split_at(n_obs * cells);
        let model: Vec<f64> = (0..2 * cells).map(|i| ((i as f64 + 1.0) * 0.37).sin()).collect();
        let residual: Vec<f64> = (0..2 * n_obs).map(|i| ((i as f64 + 2.0) * 0.53).cos()).collect();
        let mut fwd = vec![0.0f64; 2 * n_obs];
        let mut adj = vec![0.0f64; 2 * cells];
        let mut col2 = vec![0.0f64; 2 * cells];
        unsafe {
            assert_eq!(matrix_free(grid.as_ptr(), grid.len(), 0, 2, 1, model.as_ptr(), fwd.as_mut_ptr(), &cancel), 0);
            assert_eq!(matrix_free(grid.as_ptr(), grid.len(), 1, 2, 1, residual.as_ptr(), adj.as_mut_ptr(), &cancel), 0);
            assert_eq!(matrix_free(grid.as_ptr(), grid.len(), 2, 2, 1, std::ptr::null(), col2.as_mut_ptr(), &cancel), 0);
        }
        for o in 0..n_obs {
            let eg: f64 = (0..cells).map(|c| gg[o * cells + c] * model[c]).sum();
            let em: f64 = (0..cells).map(|c| mm[o * cells + c] * model[cells + c]).sum();
            assert!((fwd[o] - eg).abs() < 1e-12);
            assert!((fwd[n_obs + o] - em).abs() < 1e-12);
        }
        let lhs: f64 = fwd.iter().zip(&residual).map(|(a, b)| a * b).sum();
        let rhs: f64 = model.iter().zip(&adj).map(|(a, b)| a * b).sum();
        assert!((lhs - rhs).abs() < 1e-12, "adjoint mismatch: {} vs {}", lhs, rhs);
        for c in 0..cells {
            let cg: f64 = (0..n_obs).map(|o| gg[o * cells + c].powi(2)).sum();
            let cm: f64 = (0..n_obs).map(|o| mm[o * cells + c].powi(2)).sum();
            assert!((col2[c] - cg).abs() < 1e-12);
            assert!((col2[cells + c] - cm).abs() < 1e-12);
        }
    }

    #[test]
    fn end_face_matches_mean_of_limits() {
        let mut edges=Vec::new();
        for (x,z,tx,tz) in [(-5.,-5.,1.,0.),(5.,-5.,0.,1.),(5.,5.,-1.,0.),(-5.,5.,0.,-1.)] {
            edges.extend_from_slice(&[x,z,10.,tx,tz,tx,1.,0.5,0.3,0.8]);
        }
        for side in [0,1] {
            let value=|h:f64|{
                let mut half=[15.-h;2];
                half[side]=h;
                field(&Unit{magnet:3.,half,edges:&edges},1.,2.).1
            };
            let mean=(value(-1e-6)+value(1e-6))*0.5;
            assert!((value(0.)-mean).abs()<1e-9);
            assert_eq!(value(-0.),value(0.));
        }
    }
}
