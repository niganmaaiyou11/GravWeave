//! Optional Windows CUDA driver. Each inversion owns a context on its worker thread.
use std::ffi::c_void;
use std::sync::atomic::{AtomicI32, Ordering};
type Handle = usize;
type Error = i32;
#[link(name = "kernel32")]
extern "system" {
    fn LoadLibraryExW(name: *const u16, file: usize, flags: u32) -> Handle;
    fn GetProcAddress(module: Handle, name: *const u8) -> *const c_void;
    fn FreeLibrary(module: Handle) -> i32;
}
struct Library(Handle);
impl Drop for Library {
    fn drop(&mut self) {
        unsafe {
            FreeLibrary(self.0);
        }
    }
}
fn check(code: i32) -> Result<(), Error> {
    if code == 0 {
        Ok(())
    } else {
        Err(-5)
    }
}
macro_rules! driver{
 ($($name:ident($($arg:ty),*);)*)=>{
 #[allow(non_snake_case)]
 struct Driver{_lib:Library,$($name:unsafe extern "system" fn($($arg),*)->i32,)*}
 impl Driver{
 unsafe fn load()->Result<Self,Error>{
 let path:Vec<_>="nvcuda.dll\0".encode_utf16().collect();
 let h=LoadLibraryExW(path.as_ptr(),0,0x800);
 if h==0{return Err(-5);}
 let lib=Library(h);
 Ok(Self{$($name:{
 let addr=GetProcAddress(h,concat!(stringify!($name),"\0").as_ptr());
 if addr.is_null(){return Err(-5);}
 std::mem::transmute::<*const c_void,unsafe extern "system" fn($($arg),*)->i32>(addr)
 },)*_lib:lib})
 }
 }
 };
}
driver! {
 cuInit(u32);
 cuDeviceGet(*mut i32,i32);
 cuCtxCreate_v2(*mut Handle,u32,i32);
 cuCtxDestroy_v2(Handle);
 cuCtxSetCurrent(Handle);
 cuModuleLoadData(*mut Handle,*const u8);
 cuModuleGetFunction(*mut Handle,Handle,*const u8);
 cuMemAlloc_v2(*mut u64,usize);
 cuMemcpyHtoD_v2(u64,*const c_void,usize);
 cuMemcpyDtoH_v2(*mut c_void,u64,usize);
 cuLaunchKernel(Handle,u32,u32,u32,u32,u32,u32,u32,Handle,*mut *mut c_void,*mut *mut c_void);
 cuCtxSynchronize();
}
struct Context {
    driver: Driver,
    ctx: Handle,
}
pub(super) struct Device {
    owner: std::sync::Arc<Context>,
    kernel: Handle,
    ptr: [u64; 5],
    cap: usize,
}
impl Drop for Context {
    fn drop(&mut self) {
        unsafe {
            (self.driver.cuCtxDestroy_v2)(self.ctx);
        }
    }
}
impl Device {
    pub fn new(grid: &[f64], cells: &[usize], sigma: &[f64]) -> Result<Self, Error> {
        unsafe {
            let d = Driver::load()?;
            check((d.cuInit)(0))?;
            let mut dev = 0;
            check((d.cuDeviceGet)(&mut dev, 0))?;
            let mut ctx = 0;
            check((d.cuCtxCreate_v2)(&mut ctx, 0, dev))?;
            let cap = cells.len().max(sigma.len());
            let mut gpu = Self {
                owner: std::sync::Arc::new(Context { driver: d, ctx }),
                kernel: 0,
                ptr: [0; 5],
                cap,
            };
            let d = &gpu.owner.driver;
            let mut module = 0;
            let ptx = concat!(include_str!("prism.ptx"), "\0");
            check((d.cuModuleLoadData)(&mut module, ptx.as_ptr()))?;
            check((d.cuModuleGetFunction)(
                &mut gpu.kernel,
                module,
                b"product\0".as_ptr(),
            ))?;
            for (i, len) in [grid.len(), cells.len(), sigma.len(), cap, cap]
                .iter()
                .enumerate()
            {
                check((d.cuMemAlloc_v2)(&mut gpu.ptr[i], len * 8))?;
            }
            check((d.cuMemcpyHtoD_v2)(
                gpu.ptr[0],
                grid.as_ptr().cast(),
                grid.len() * 8,
            ))?;
            check((d.cuMemcpyHtoD_v2)(
                gpu.ptr[1],
                cells.as_ptr().cast(),
                cells.len() * 8,
            ))?;
            check((d.cuMemcpyHtoD_v2)(
                gpu.ptr[2],
                sigma.as_ptr().cast(),
                sigma.len() * 8,
            ))?;
            Ok(gpu)
        }
    }
    // Component streams run serially on one worker and share scratch buffers.
    pub fn component(&self, grid: &[f64]) -> Result<Self, Error> {
        let mut ptr = self.ptr;
        unsafe {
            let d = &self.owner.driver;
            check((d.cuCtxSetCurrent)(self.owner.ctx))?;
            check((d.cuMemAlloc_v2)(&mut ptr[0], grid.len() * 8))?;
            check((d.cuMemcpyHtoD_v2)(
                ptr[0],
                grid.as_ptr().cast(),
                grid.len() * 8,
            ))?;
        }
        Ok(Self {
            owner: self.owner.clone(),
            kernel: self.kernel,
            ptr,
            cap: self.cap,
        })
    }
    pub fn run(
        &self,
        mode: usize,
        key: usize,
        inner: usize,
        input: &[f64],
        out: &mut [f64],
        cancel: &AtomicI32,
    ) -> Result<(), Error> {
        if inner == 0
            || inner > self.cap
            || out.len() > self.cap
            || (mode != 2 && input.len() != inner)
        {
            return Err(-5);
        }
        unsafe {
            let d = &self.owner.driver;
            check((d.cuCtxSetCurrent)(self.owner.ctx))?;
            if !input.is_empty() {
                check((d.cuMemcpyHtoD_v2)(
                    self.ptr[3],
                    input.as_ptr().cast(),
                    input.len() * 8,
                ))?;
            }
            let chunk = (4_000_000 / inner).max(1);
            for start in (0..out.len()).step_by(chunk) {
                if cancel.load(Ordering::Relaxed) != 0 {
                    return Err(1);
                }
                let [a, b, c, e, f] = self.ptr;
                let mut args = [
                    a,
                    b,
                    c,
                    e,
                    f,
                    inner as u64,
                    mode as u64,
                    key as u64,
                    start as u64,
                ];
                let mut params = args.each_mut().map(|x| x as *mut u64 as *mut c_void);
                check((d.cuLaunchKernel)(
                    self.kernel,
                    (out.len() - start).min(chunk) as u32,
                    1,
                    1,
                    128,
                    1,
                    1,
                    0,
                    0,
                    params.as_mut_ptr(),
                    std::ptr::null_mut(),
                ))?;
                check((d.cuCtxSynchronize)())?;
            }
            check((d.cuMemcpyDtoH_v2)(
                out.as_mut_ptr().cast(),
                self.ptr[4],
                out.len() * 8,
            ))
        }
    }
}

pub(crate) fn poly(data: &[f64], output: &mut [f64], cancel: &AtomicI32) -> Result<(), i32> {
    unsafe {
        let d = Driver::load()?;
        check((d.cuInit)(0))?;
        let mut dev = 0;
        check((d.cuDeviceGet)(&mut dev, 0))?;
        let mut ctx = 0;
        check((d.cuCtxCreate_v2)(&mut ctx, 0, dev))?;
        let owner = Context { driver: d, ctx };
        let d = &owner.driver;
        let (mut module, mut kernel) = (0, 0);
        let ptx = concat!(include_str!("prism.ptx"), "\0");
        check((d.cuModuleLoadData)(&mut module, ptx.as_ptr()))?;
        check((d.cuModuleGetFunction)(
            &mut kernel,
            module,
            b"polycalc\0".as_ptr(),
        ))?;
        let mut input = 0;
        let mut out = 0;
        check((d.cuMemAlloc_v2)(&mut input, data.len() * 8))?;
        check((d.cuMemAlloc_v2)(&mut out, output.len() * 8))?;
        check((d.cuMemcpyHtoD_v2)(
            input,
            data.as_ptr().cast(),
            data.len() * 8,
        ))?;
        let n = output.len() / 8;
        let chunk = (48_000_000 / (data.len() - 3 * n)).clamp(64, 16384);
        for i in (0..n).step_by(chunk) {
            if cancel.load(Ordering::Relaxed) != 0 {
                return Err(1);
            }
            let end = (i + chunk).min(n);
            let mut args = [input, out, i as u64, end as u64];
            let mut params = args.each_mut().map(|x| x as *mut u64 as *mut c_void);
            check((d.cuLaunchKernel)(
                kernel,
                (end - i).div_ceil(64) as u32,
                1,
                1,
                64,
                1,
                1,
                0,
                0,
                params.as_mut_ptr(),
                std::ptr::null_mut(),
            ))?;
            check((d.cuCtxSynchronize)())?;
        }
        check((d.cuMemcpyDtoH_v2)(
            output.as_mut_ptr().cast(),
            out,
            output.len() * 8,
        ))?;
        if output.iter().any(|v| !v.is_finite()) {
            return Err(-8);
        }
        Ok(())
    }
}
