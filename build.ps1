# 在 Windows PowerShell 5.1 或 PowerShell 7 中运行，需 .NET Framework 4.8。
$ErrorActionPreference = 'Stop'
$base = Join-Path $PSScriptRoot 'src'
$target = $PSScriptRoot
New-Item -ItemType Directory -Force "$target/dist" | Out-Null
$cache = Join-Path ([IO.Path]::GetTempPath()) 'gravweave-build'
New-Item -ItemType Directory -Force -Path $cache | Out-Null
$wv = Join-Path $cache 'wv'
$localTemp = Join-Path $env:USERPROFILE 'AppData\Local\Temp'
if (Test-Path "$localTemp\gravweave-build\wv\lib\net462\Microsoft.Web.WebView2.Core.dll") {
    $wv = "$localTemp\gravweave-build\wv"
}
$modules = Join-Path $target 'node_modules'
if (!(Test-Path $modules)) { throw 'Run npm ci first.' }
$env:NODE_PATH = $modules
& "$modules\@esbuild\win32-x64\esbuild.exe" "$modules\fft.js\lib\fft.js" --bundle --minify --global-name=ContinuationFFT --target=es2021 "--outfile=$base\fft.bundle.js" --legal-comments=inline
if ($LASTEXITCODE -ne 0) { throw 'Continuation FFT build failed' }
& "$modules\@esbuild\win32-x64\esbuild.exe" "$base\workbench.tsx" --bundle --minify --target=es2021 "--outfile=$base\workbench.js" --legal-comments=inline
if ($LASTEXITCODE -ne 0) { throw 'UI build failed' }
& "$modules\@esbuild\win32-x64\esbuild.exe" "$base\sdk-bridge.js" --bundle --platform=node --loader:.txt=text --minify --target=node18 "--outfile=$target\sdk\workflow.cjs" --legal-comments=inline
if ($LASTEXITCODE -ne 0) { throw 'Workflow build failed' }
& "$modules\@esbuild\win32-x64\esbuild.exe" "$base\plane-worker.js" --bundle --minify --target=es2021 "--outfile=$base\plane.bundle.js" --legal-comments=inline
if ($LASTEXITCODE -ne 0) { throw 'Plane worker build failed' }
$rust = "$env:USERPROFILE\.rustup\toolchains\stable-x86_64-pc-windows-gnu"
& "$rust\bin\rustc.exe" --remap-path-prefix "$base=src" --crate-type cdylib -O -C link-self-contained=yes -C linker-flavor=ld.lld -C "linker=$rust\lib\rustlib\x86_64-pc-windows-gnu\bin\rust-lld.exe" "$base\kernel.rs" -o "$cache\field.dll"
if ($LASTEXITCODE -ne 0) { throw 'Rust build failed' }
$webviewFiles = @('lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll','runtimes/win-x64/native/WebView2Loader.dll')
if ($webviewFiles | Where-Object { !(Test-Path -LiteralPath (Join-Path $wv $_)) }) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $package = Join-Path $cache 'webview2-1.0.4402.50.zip'
    Invoke-WebRequest -UseBasicParsing 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4402.50/microsoft.web.webview2.1.0.4402.50.nupkg' -OutFile $package
    $archive=[IO.Compression.ZipFile]::OpenRead($package)
    try {
        foreach ($relative in $webviewFiles) {
            $entry=$archive.GetEntry($relative)
            if (!$entry) { throw "Missing SDK assembly: $relative" }
            $dest=Join-Path $wv $relative
            [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dest)) | Out-Null
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$dest,$true)
        }
    } finally { $archive.Dispose() }
}
Add-Type -AssemblyName System.Drawing
$icon = Join-Path $cache 'profile.ico'
# 用相同的矢量路径逐档绘制重磁曲线，避免小图标二次缩放。
$steel = [Drawing.ColorTranslator]::FromHtml('#194C72')
$teal = [Drawing.ColorTranslator]::FromHtml('#63DCD1')
$sizes = @(16,24,32,48,64,128,256)
$images = foreach ($size in $sizes) {
    $bmp = [Drawing.Bitmap]::new($size,$size)
    $bmp.SetResolution(96,96)
    $ctx = [Drawing.Graphics]::FromImage($bmp)
    $ctx.SmoothingMode='AntiAlias'
    $ctx.Clear($steel)
    $ctx.ScaleTransform($size/32.0,$size/32.0)
    $gPen=[Drawing.Pen]::new([Drawing.Color]::White,2.6)
    $mPen=[Drawing.Pen]::new($teal,2.6)
    $path=[Drawing.Drawing2D.GraphicsPath]::new()
    $path.AddBezier(3,16,12,16,8,1,16,9)
    $path.AddBezier(16,9,19,12,19,16,29,16)
    $ctx.DrawPath($gPen,$path)
    $path.Reset()
    $path.AddBezier(3,21,14,21,12,13,18,22)
    $path.AddBezier(18,22,24,31,23,21,29,21)
    $ctx.DrawPath($mPen,$path)
    $path.Dispose()
    $gPen.Dispose()
    $mPen.Dispose()
    if($size -eq 256){$bmp.Save("$base\app.png",[Drawing.Imaging.ImageFormat]::Png)}
    $buffer = [IO.MemoryStream]::new()
    $bmp.Save($buffer,[Drawing.Imaging.ImageFormat]::Png)
    Write-Output -NoEnumerate ($buffer.ToArray())
    $ctx.Dispose()
    $bmp.Dispose()
    $buffer.Dispose()
}

$writer=[IO.BinaryWriter]::new([IO.File]::Create($icon))
$writer.Write([int16]0)
$writer.Write([int16]1)
$writer.Write([int16]$sizes.Length)
$offset=6+16*$sizes.Length
for ($i=0; $i -lt $sizes.Length; $i++) {
    $s = [byte]($sizes[$i] % 256)
    $writer.Write([byte[]]@($s,$s,0,0,1,0,32,0))
    $writer.Write([int]$images[$i].Length)
    $writer.Write([int]$offset)
    $offset += $images[$i].Length
}
foreach ($image in $images) { $writer.Write([byte[]]$image) }
$writer.Dispose()
$compiler="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$assets = @('i18n.js','settings.html','settings.css','settings.js','palettes.js','presentation.js','ops.js','ui-wiring.js','streaming.js','qc.js','tensor.js','dl_engine.py','learning.js','dl.html','dl.css','dl.js','cont.html','cont.css','cont.js','fft.bundle.js','hub.js' ,'polyhedron.js','composer.js','igrf14coeffs.txt','field.js','volume.js','pcg.js','channels.js','archive.js','plane.js','plane.bundle.js','workbench.js','workbench.css','platform.js','continuation.js','operations.js','platform.css','app.png','index.html','app.css','app.js','solver.js','analysis.js','imaging.js','survey-io.js','methods.js')
$options = @('/nologo',"/resource:$cache\field.dll,field.dll",'/optimize+','/platform:x64','/target:winexe','/codepage:65001',"/win32icon:$icon",
    "/win32manifest:$base\app.manifest",
    "/out:$target\dist\GravWeave.exe",'/r:System.Web.Extensions.dll','/r:System.IO.Compression.dll',
    "/resource:$target\README.md,README.md","/resource:$wv\runtimes\win-x64\native\WebView2Loader.dll,WebView2Loader.dll")
foreach ($library in 'Core','WinForms') {
    $dll="Microsoft.Web.WebView2.$library.dll"
    $options += "/r:$wv\lib\net462\$dll"
    $options += "/resource:$wv\lib\net462\$dll,$dll"
}
$options += "/resource:$target\notices\THIRD-PARTY.txt,THIRD-PARTY.txt"
$options += "/resource:$target\notices\WebView2-LICENSE.txt,WebView2-LICENSE.txt"
foreach ($asset in $assets) { $options += "/resource:$base\$asset,$asset" }
foreach ($item in $assets) {
    if (!(Test-Path -LiteralPath "$base/$item")) {throw "Missing asset $item"}
}
& $compiler @options "$base\Desktop.cs" "$base\Archive.cs" "$base\ProjectDb.cs" "$base\Learning.cs" "$base\ContinuationView.cs" "$base\SettingsView.cs"
if ($LASTEXITCODE -ne 0) { throw '编译失败' }

Copy-Item "$cache/field.dll" "$target/sdk/field.dll" -Force
