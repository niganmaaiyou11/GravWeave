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

#[cfg(test)]
mod tests {
    use super::*;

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
