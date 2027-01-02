# Offline after build. Run inside the development checkout, without publishing.
param(
    [switch]$Gpu, [switch]$Desktop, [switch]$Large, [switch]$Learning,
    [switch]$SkipFreshness, [switch]$SkipLocalTests, [switch]$Stress, [switch]$ExtendedDesktop,
    [string]$Python=(Get-Command python.exe).Source,
    [string]$TrainingPython,
    [string]$UiPython=$Python
)
$ErrorActionPreference = 'Stop'
$root=Split-Path -Parent $PSScriptRoot
Push-Location $root
function Invoke-VerifiedStep([string]$Name, [scriptblock]$Command) {
    $clock=[Diagnostics.Stopwatch]::StartNew()
    Write-Host "Running $Name"
    & $Command
    if($LASTEXITCODE -ne 0){throw "$Name failed ($LASTEXITCODE)"}
    Write-Host ("Passed {0} in {1:n2} s" -f $Name,$clock.Elapsed.TotalSeconds)
}
try {
    $hasLocalTests=Test-Path -LiteralPath tests/plane.test.js -PathType Leaf
    if(!$hasLocalTests -and ($Desktop -or $Learning -or $Large -or $ExtendedDesktop)){
        throw 'Requested integration suite unavailable. Restore the local tests/ directory before requesting desktop checks.'
    }
    if(!(Test-Path sdk/field.dll)){throw 'Build the product first.'}
    if(!$SkipFreshness){
        $latestRs=(Get-ChildItem -Path src -Filter *.rs | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1).LastWriteTimeUtc
        $dllTime=(Get-Item sdk/field.dll).LastWriteTimeUtc
        if($dllTime -lt $latestRs){throw 'sdk/field.dll is older than src/*.rs; run build.ps1 first.'}
        foreach($pair in @(
            @('src/workbench.js','src/workbench.tsx'),
            @('src/plane.bundle.js','src/plane-worker.js'),
            @('src/replay.bundle.js','src/replay-worker.js'),
            @('sdk/workflow.cjs','src/sdk-bridge.js')
        )){
            if(!(Test-Path $pair[0])){throw "$($pair[0]) missing; run build.ps1 first."}
            if((Get-Item $pair[0]).LastWriteTimeUtc -lt (Get-Item $pair[1]).LastWriteTimeUtc){throw "$($pair[0]) is older than $($pair[1]); run build.ps1 first."}
        }
        if(Test-Path dist/GravWeave.exe){
            $exeTime=(Get-Item dist/GravWeave.exe).LastWriteTimeUtc
            $latestSrc=(Get-ChildItem -Path src -File | Where-Object { $_.Extension -in '.js','.tsx','.css','.html','.cs','.py','.rs','.txt' -and $_.Name -notin @('workbench.js','workbench.css','plane.bundle.js') } | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1).LastWriteTimeUtc
            $readmeTime=if(Test-Path README.md){(Get-Item README.md).LastWriteTimeUtc}else{[DateTime]::MinValue}
            if($exeTime -lt $latestSrc -or $exeTime -lt $readmeTime){throw 'dist/GravWeave.exe is older than src/* or README.md; run build.ps1 first.'}
        }
    }
    $rustcCmd = Get-Command rustc.exe -ErrorAction SilentlyContinue
    if($rustcCmd){
        $rustc = $rustcCmd.Source
        $sysroot = (& $rustc --print sysroot).Trim()
        $hostLine = (& $rustc -vV) | Where-Object { $_ -like 'host:*' } | Select-Object -First 1
        $hostTriple = if($hostLine){ $hostLine.Substring(5).Trim() } else { '' }
    } else {
        $sysroot = "$HOME\.rustup\toolchains\stable-x86_64-pc-windows-gnu"
        $rustc = "$sysroot\bin\rustc.exe"
        $hostTriple = 'x86_64-pc-windows-gnu'
    }
    $gnuLld = Join-Path $sysroot 'lib\rustlib\x86_64-pc-windows-gnu\bin\rust-lld.exe'
    $useGnuLld = ($hostTriple -like '*windows-gnu') -and (Test-Path $gnuLld)
    git rev-parse --short HEAD
    node --version
    & $Python --version
    & $rustc --version
    Get-FileHash sdk/field.dll,dist/GravWeave.exe
    $flags=@()
    if($Gpu){$flags+='--gpu'}
    Invoke-VerifiedStep 'Physical benchmarks' { & $Python scripts/verify-numerics.py @flags }
    $temp=Join-Path ([IO.Path]::GetTempPath()) ("gravweave-"+[guid]::NewGuid()+".exe")
    try {
        Invoke-VerifiedStep 'Rust compile' {
            if($useGnuLld){
                & $rustc --test -O -C link-self-contained=yes -C linker-flavor=ld.lld -C "linker=$gnuLld" src/kernel.rs -o $temp
            } else {
                & $rustc --test -O src/kernel.rs -o $temp
            }
        }
        Invoke-VerifiedStep 'Rust tests' { & $temp }
    } finally {
        if(Test-Path -LiteralPath $temp){Remove-Item -LiteralPath $temp}
    }
    $perfArgs=@()
    if($Stress){$perfArgs+='--stress'}
    Invoke-VerifiedStep 'Viewport and continuation budget' { node scripts/verify-performance.js @perfArgs }
    if($hasLocalTests -and !$SkipLocalTests){
        Invoke-VerifiedStep 'JS tests' { node --test tests/*.test.js }
        Invoke-VerifiedStep 'Spectrum parity' { & $Python tests/spectral-check.py }
        Invoke-VerifiedStep 'MVI' { & $Python tests/mvi-check.py @flags }
    } elseif(!$hasLocalTests){
        Write-Warning 'Local tests/ absent. Skipping JS integration, spectrum parity and MVI. Public checks remain enabled.'
    } else {
        Write-Warning 'Skipping JS integration, spectrum parity and MVI by -SkipLocalTests.'
    }
    if($TrainingPython){
        Invoke-VerifiedStep 'CUDA training, AMP and resume' { & $TrainingPython -I -X utf8 scripts/verify-training.py }
    }
    $ui=@()
    Invoke-VerifiedStep 'Command paths, languages and script scopes' { node scripts/verify-workbench.js }
    if($Desktop){Invoke-VerifiedStep 'Native batch text files' { & powershell.exe -NoProfile -ExecutionPolicy Bypass -File tests/batch-files-check.ps1 }}
    if($Desktop){$ui+=@('windows','nativeprefs','coldstart','settings','scales','workspace','flow','batch','line','stability','ftg','joint')}
    if($Large){$ui+='large'}
    if($ExtendedDesktop){$ui+=@('vertex','paper','qc','cont','tools','dl-mode')}
    if($Learning){$ui+='dl'}
    $shell = if (Get-Command pwsh -ErrorAction SilentlyContinue) { 'pwsh' } else { 'powershell.exe' }
    foreach($suite in $ui){
        if(!(Test-Path "tests/$suite-check.ps1")){throw "Missing local desktop suite: $suite"}
        Invoke-VerifiedStep "WebView2 $suite" { & $shell -NoProfile -ExecutionPolicy Bypass -File "tests/$suite-check.ps1" -python $UiPython }
    }
} finally {Pop-Location}
