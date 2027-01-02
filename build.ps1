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
& "$modules\@esbuild\win32-x64\esbuild.exe" "$base\replay-worker.js" --bundle --minify --target=es2021 "--outfile=$base\replay.bundle.js" --legal-comments=inline
if ($LASTEXITCODE -ne 0) { throw 'Profile replay worker build failed' }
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
$appPng = Join-Path $base 'app.png'
if (!(Test-Path -LiteralPath $appPng)) { throw 'Missing src/app.png icon master' }
$sizes = @(16,24,32,48,64,128,256)
$master = [Drawing.Bitmap]::new($appPng)
try {
    $images = foreach ($size in $sizes) {
        $bmp = [Drawing.Bitmap]::new($size,$size,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $bmp.SetResolution(96,96)
        $ctx = [Drawing.Graphics]::FromImage($bmp)
        $ctx.Clear([Drawing.Color]::Transparent)
        $ctx.CompositingMode = 'SourceCopy'
        $ctx.CompositingQuality = 'HighQuality'
        $ctx.InterpolationMode = 'HighQualityBicubic'
        $ctx.SmoothingMode = 'AntiAlias'
        $ctx.PixelOffsetMode = 'HighQuality'
        $wrap = [Drawing.Imaging.ImageAttributes]::new()
        $wrap.SetWrapMode([Drawing.Drawing2D.WrapMode]::TileFlipXY)
        $ctx.DrawImage($master,[Drawing.Rectangle]::new(0,0,$size,$size),0,0,$master.Width,$master.Height,[Drawing.GraphicsUnit]::Pixel,$wrap)
        $wrap.Dispose()
        $buffer = [IO.MemoryStream]::new()
        $bmp.Save($buffer,[Drawing.Imaging.ImageFormat]::Png)
        Write-Output -NoEnumerate ($buffer.ToArray())
        $ctx.Dispose()
        $bmp.Dispose()
        $buffer.Dispose()
    }
} finally { $master.Dispose() }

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
$assets = @('workspace-view.js','survey-batch.js','survey-flow.js','commands.js','command-ui.js','command-ui.css','i18n.js','work-notice.js','settings.html','settings.css','settings.js','palettes.js','presentation.js','ops.js','ui-wiring.js','streaming.js','qc.js','tensor.js','dl_engine.py','dl_extensions.py','learning.js','dl.html','dl-tools.js','dl-session.js','dl-modules.js','dl-panel.js','dl-panel.html','dl.css','dl.js','fft.bundle.js','hub.js' ,'polyhedron.js','composer.js','igrf14coeffs.txt','field.js','volume.js','pcg.js','channels.js','archive.js','plane.js','plane.bundle.js','replay.bundle.js','workbench.js','workbench.css','platform.js','continuation.js','operations.js','platform.css','app.png','index.html','app.css','app.js','solver.js','analysis.js','inversion-dat.js','imaging.js','segy-export.js','seismic-core.js','section.html','ui-theme.css','section.css','delivery.js','cube.js','cube-view.js','section.js','seismic-assets.js','joint.js','joint-core.js','joint-solver.js','reference.js','segy.js','segy-view.js','survey-io.js','methods.js')
$options = @('/nologo',"/resource:$cache\field.dll,field.dll",'/optimize+','/platform:x64','/target:winexe','/codepage:65001',"/win32icon:$icon",
    "/win32manifest:$base\app.manifest",
    "/out:$target\dist\GravWeave.exe",'/r:System.Web.Extensions.dll','/r:System.IO.Compression.dll',
    "/resource:$target\README.md,README.md","/resource:$wv\runtimes\win-x64\native\WebView2Loader.dll,WebView2Loader.dll")
foreach ($example in 'example_layer.py','example_loss.py','example_layer.gmmodule.json','example_loss.gmmodule.json') {
    $options += "/resource:$target\sdk\$example,$example"
}
foreach ($library in 'Core','WinForms') {
    $dll="Microsoft.Web.WebView2.$library.dll"
    $options += "/r:$wv\lib\net462\$dll"
    $options += "/resource:$wv\lib\net462\$dll,$dll"
}
$options += "/resource:$target\notices\THIRD-PARTY.txt,THIRD-PARTY.txt"
$options += "/resource:$target\notices\WebView2-LICENSE.txt,WebView2-LICENSE.txt"
# Preserve single-file training exports and Python isolated mode.
$worker=[IO.File]::ReadAllText("$base/dl_engine.py")
$helpers=[IO.File]::ReadAllText("$base/dl_training.py")
$faultMarker='from dl_fault import run_fault'
if(!$worker.Contains($faultMarker)){throw 'Missing fault helper import'}
$worker=$worker.Replace($faultMarker,[IO.File]::ReadAllText("$base/dl_fault.py"))
$worker=$worker.Replace("from dl_extensions import trusted_class",[IO.File]::ReadAllText("$base/dl_extensions.py"))
$marker='from dl_training import check_training_options, make_optimizer, pointwise_loss'
if(!$worker.Contains($marker)){throw 'Missing training helper import'}
[IO.File]::WriteAllText("$cache/dl_engine.py",$worker.Replace($marker,$helpers),[Text.UTF8Encoding]::new($false))
foreach ($asset in $assets) {
    $folder=if($asset -eq 'dl_engine.py'){$cache}else{$base}
    $options += "/resource:$folder\$asset,$asset"
}
foreach ($item in $assets) {
    if (!(Test-Path -LiteralPath "$base/$item")) {throw "Missing asset $item"}
}
& $compiler @options "$base\Desktop.cs" "$base\WindowLayout.cs" "$base\Delivery.cs" "$base\Seismic.cs" "$base\Archive.cs" "$base\ProjectDb.cs" "$base\Learning.cs" "$base\PluginReview.cs" "$base\SettingsView.cs" "$base\Preferences.cs" "$base\BatchExport.cs"
if ($LASTEXITCODE -ne 0) { throw '编译失败' }

Copy-Item "$cache/field.dll" "$target/sdk/field.dll" -Force
