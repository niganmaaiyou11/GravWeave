"""Build-time only. The Windows app needs the NVIDIA driver, not the CUDA toolkit."""
import ctypes as c
from pathlib import Path
import os

root = Path(__file__).parent
directory = Path(os.environ["CUDA_PATH"]) / "bin" / "x64"
with os.add_dll_directory(str(directory)):
    nv = c.WinDLL(str(next(directory.glob("nvrtc64_*_0.dll"))))
    p = c.c_void_p()
    if nv.nvrtcCreateProgram(c.byref(p), (root/"prism.cu").read_bytes(), b"prism.cu", 0, None, None):
        raise RuntimeError("NVRTC initialization failed")
    try:
        opts = (c.c_char_p*2)(b"--gpu-architecture=compute_75", b"--fmad=false")
        status = nv.nvrtcCompileProgram(p, len(opts), opts)
        size = c.c_size_t()
        if status:
            nv.nvrtcGetProgramLogSize(p, c.byref(size))
            log = c.create_string_buffer(size.value)
            nv.nvrtcGetProgramLog(p, log)
            raise RuntimeError(log.value.decode())
        if nv.nvrtcGetPTXSize(p, c.byref(size)):
            raise RuntimeError("PTX size failed")
        data = c.create_string_buffer(size.value)
        if nv.nvrtcGetPTX(p, data):
            raise RuntimeError("PTX output failed")
        (root/"prism.ptx").write_bytes(b"\n".join(line.rstrip() for line in data.value.rstrip().splitlines()) + b"\n")
    finally:
        nv.nvrtcDestroyProgram(c.byref(p))
