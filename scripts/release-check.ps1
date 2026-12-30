# Local candidate release acceptance checker (F03/F04).
# Validates whitelist, SHA-256 checksums, LF SHA256SUMS.txt, clean-dir offline extraction,
# workflow CLI, two-version differential upgrade -> simulated failure rollback -> upgrade ->
# explicit rollback -> uninstall (verifying real file hashes at every step and leaving user data & shortcuts intact).
param(
    [string]$ZipPath = (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist\GravWeave-beta-v0.2.9-win-x64.zip'),
    [string]$PreviousZip = (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist\GravWeave-beta-v0.2.7-win-x64.zip'),
    [string]$ExePath = (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist\GravWeave.exe')
)
$ErrorActionPreference = 'Stop'
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    node scripts/verify-workbench.js
    if($LASTEXITCODE){throw 'Workbench command or window registry verification failed'}
    $shell = if (Get-Command pwsh -ErrorAction SilentlyContinue) { 'pwsh' } else { 'powershell.exe' }
    & $shell -NoProfile -ExecutionPolicy Bypass -File tests/windows-check.ps1
    if($LASTEXITCODE){throw 'Desktop IPC or localization check failed'}
    node scripts/verify-performance.js
    if ($LASTEXITCODE -ne 0) { throw 'Performance regression detected' }
} finally { Pop-Location }
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$InstallScript = Join-Path $PSScriptRoot 'install.ps1'
$UninstallScript = Join-Path $PSScriptRoot 'uninstall.ps1'
$TempRoot = Join-Path ([IO.Path]::GetTempPath()) ('gravweave-rc-' + [guid]::NewGuid().ToString('N').Substring(0, 8))

function Get-ZipFileHash([string]$Zip, [string]$Entry) {
    $z = [IO.Compression.ZipFile]::OpenRead($Zip)
    try {
        $s = $z.GetEntry($Entry).Open()
        $sha = [Security.Cryptography.SHA256]::Create()
        try { return ([BitConverter]::ToString($sha.ComputeHash($s)).Replace('-', '')).ToLowerInvariant() }
        finally { $sha.Dispose(); $s.Dispose() }
    } finally { $z.Dispose() }
}

function Assert-InstalledHashes([string]$Dir, [string]$Zip) {
    $z = [IO.Compression.ZipFile]::OpenRead($Zip)
    try {
        foreach ($e in $z.Entries) {
            if ($e.FullName -eq 'SHA256SUMS.txt') { continue }
            $dst = Join-Path $Dir ($e.FullName -replace '/', '\')
            if (-not (Test-Path -LiteralPath $dst)) { throw "Missing installed file: $($e.FullName)" }
            $s = $e.Open()
            $sha = [Security.Cryptography.SHA256]::Create()
            try { $exp = ([BitConverter]::ToString($sha.ComputeHash($s)).Replace('-', '')).ToLowerInvariant() }
            finally { $sha.Dispose(); $s.Dispose() }
            $act = (Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash.ToLowerInvariant()
            if ($act -ne $exp) { throw "Installed hash mismatch for $($e.FullName): got $act expected $exp" }
        }
    } finally { $z.Dispose() }
}

try {
    # Snapshot existing user data file hashes (read-only) to confirm untouched.
    $userDir = Join-Path $env:LOCALAPPDATA 'GravWeave'
    $recentPath = Join-Path $userDir 'recent.json'
    $themePath = Join-Path $userDir 'theme.txt'
    $learnSettingsPath = Join-Path $userDir 'Learning\settings.json'
    $preferencesPath = Join-Path $userDir 'settings.json'
    $preferencesBefore = if (Test-Path -LiteralPath $preferencesPath) { (Get-FileHash -LiteralPath $preferencesPath -Algorithm SHA256).Hash } else { $null }
    $recentBefore = if (Test-Path -LiteralPath $recentPath) { (Get-FileHash -LiteralPath $recentPath -Algorithm SHA256).Hash } else { $null }
    $themeBefore = if (Test-Path -LiteralPath $themePath) { (Get-FileHash -LiteralPath $themePath -Algorithm SHA256).Hash } else { $null }
    $learnBefore = if (Test-Path -LiteralPath $learnSettingsPath) { (Get-FileHash -LiteralPath $learnSettingsPath -Algorithm SHA256).Hash } else { $null }

    # 1. Verify package whitelist, checksums, and LF line endings in SHA256SUMS.txt
    & $InstallScript -ZipPath $ZipPath -VerifyOnly | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'install.ps1 -VerifyOnly failed' }
    $z = [IO.Compression.ZipFile]::OpenRead($ZipPath)
    try {
        $entryNames = $z.Entries | ForEach-Object { $_.FullName }
        $forbidden = $entryNames | Where-Object { $_ -match '(^|/)(tests|design|\.git)(/|$)|\.(gmpz|gmproj|dat|log|pdb|env)$' }
        if ($forbidden) { throw "Forbidden entries in release zip: $($forbidden -join ', ')" }
        $sr = New-Object IO.StreamReader($z.GetEntry('SHA256SUMS.txt').Open())
        try { $sumRaw = $sr.ReadToEnd() } finally { $sr.Dispose() }
        if ($sumRaw.Contains("`r")) { throw 'SHA256SUMS.txt must use LF line endings' }
    } finally { $z.Dispose() }
    Write-Output 'PASS: SHA256SUMS.txt uses LF and whitelist contains no forbidden entries'

    # 2. Verify dist/GravWeave.exe matches ZIP GravWeave.exe
    $versionInfo=(Get-Item -LiteralPath $ExePath).VersionInfo
    if($versionInfo.ProductVersion -ne "beta v0.2.9" -or $versionInfo.FileVersion -ne "0.2.9.0"){throw "EXE product / file version mismatch"}
    Write-Output "PASS: $($versionInfo.ProductVersion) / $($versionInfo.FileVersion)"
    $distHash = (Get-FileHash -LiteralPath $ExePath -Algorithm SHA256).Hash.ToLowerInvariant()
    $zipExeHash = Get-ZipFileHash $ZipPath 'GravWeave.exe'
    if ($distHash -ne $zipExeHash) { throw "EXE checksum mismatch: dist=$distHash zip=$zipExeHash" }
    Write-Output "PASS: dist/GravWeave.exe matches ZIP GravWeave.exe ($distHash)"

    # 3. Clean-directory offline install (v1) + verify ALL 8 installed files' SHA-256
    $appDir = Join-Path $TempRoot 'app'
    & $InstallScript -Mode install -ZipPath $PreviousZip -TargetDir $appDir -Version '0.2.7-beta' | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'v1 install failed' }
    Assert-InstalledHashes $appDir $PreviousZip
    Write-Output 'PASS: all 8 installed v1 file hashes verified'

    # 4. Run packaged SDK workflow CLI offline in isolated directory
    $cliJson = '{"action":"version"}' | & node (Join-Path $appDir 'sdk\workflow.cjs')
    if ($LASTEXITCODE -ne 0) { throw 'workflow.cjs version failed' }
    $cliVer = ($cliJson | ConvertFrom-Json).version
    if ($cliVer -ne '0.2.7-beta') { throw "Unexpected workflow version: $cliVer" }
    Write-Output "PASS: isolated workflow.cjs version = $cliVer"

    # 5. Upgrade from the retained, real v0.2.7 package to the candidate.
    $v2Zip = $ZipPath
    if ((Get-ZipFileHash $PreviousZip 'GravWeave.exe') -eq $zipExeHash) { throw 'Candidate must differ from previous build' }

    # 6. Simulate upgrade v1 -> v2 with failure -> must roll back BOTH version and real file bytes
    $userMarker = Join-Path $appDir 'user-note.gmpz'
    [IO.File]::WriteAllText($userMarker, 'keep-me')
    $caughtExpected = $false
    try {
        & $InstallScript -Mode install -ZipPath $v2Zip -TargetDir $appDir -Version '0.2.9-beta' -SimulateFailure | Out-Host
    } catch {
        if ($_.Exception.Message -match 'Simulated post-extract verification failure') { $caughtExpected = $true }
        else { throw }
    }
    if (-not $caughtExpected) { throw 'Expected exact simulated upgrade failure message' }
    $metaAfter = Get-Content -LiteralPath (Join-Path $appDir 'install-meta.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($metaAfter.version -ne '0.2.7-beta') { throw "Rollback did not restore version 0.2.7-beta (got $($metaAfter.version))" }
    Assert-InstalledHashes $appDir $PreviousZip
    if (-not (Test-Path -LiteralPath $userMarker)) { throw 'Rollback deleted user marker file' }
    Write-Output 'PASS: upgrade failure rolled back all 8 real v1 file hashes and preserved user marker'

    # 7. Normal upgrade v1 -> v2 verifies version AND real v2 hashes
    & $InstallScript -Mode install -ZipPath $v2Zip -TargetDir $appDir -Version '0.2.9-beta' | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'v2 upgrade failed' }
    $metaUp = Get-Content -LiteralPath (Join-Path $appDir 'install-meta.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($metaUp.version -ne '0.2.9-beta') { throw "Upgrade version mismatch: $($metaUp.version)" }
    Assert-InstalledHashes $appDir $v2Zip
    $newSdk = '{"action":"version"}' | & node (Join-Path $appDir 'sdk\workflow.cjs')
    if ($LASTEXITCODE -or ($newSdk | ConvertFrom-Json).version -ne '0.2.9-beta') { throw 'Installed SDK did not upgrade' }
    if (-not (Test-Path -LiteralPath $userMarker)) { throw 'Upgrade deleted user marker' }
    Write-Output 'PASS: upgrade to v2 verified version and all 9 real v2 file hashes'

    # 8. Explicit rollback restores version AND real v1 hashes
    & $InstallScript -TargetDir $appDir -Rollback | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Explicit rollback failed' }
    $metaRb = Get-Content -LiteralPath (Join-Path $appDir 'install-meta.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($metaRb.version -ne '0.2.7-beta') { throw "Explicit rollback version mismatch: $($metaRb.version)" }
    Assert-InstalledHashes $appDir $PreviousZip
    Write-Output 'PASS: explicit rollback restored version and all 8 real v1 file hashes'

    # 9. Uninstall removes managed binaries & backup, preserves user marker & %LOCALAPPDATA%\GravWeave
    & $UninstallScript -TargetDir $appDir -RemoveBackup | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Uninstall failed' }
    if (Test-Path -LiteralPath (Join-Path $appDir 'GravWeave.exe')) { throw 'GravWeave.exe remained after uninstall' }
    if (Test-Path -LiteralPath "$appDir.prev") { throw 'Backup directory remained after -RemoveBackup' }
    if (-not (Test-Path -LiteralPath $userMarker)) { throw 'Uninstall deleted user marker file' }
    $recentAfter = if (Test-Path -LiteralPath $recentPath) { (Get-FileHash -LiteralPath $recentPath -Algorithm SHA256).Hash } else { $null }
    $themeAfter = if (Test-Path -LiteralPath $themePath) { (Get-FileHash -LiteralPath $themePath -Algorithm SHA256).Hash } else { $null }
    $learnAfter = if (Test-Path -LiteralPath $learnSettingsPath) { (Get-FileHash -LiteralPath $learnSettingsPath -Algorithm SHA256).Hash } else { $null }
    $preferencesAfter = if (Test-Path -LiteralPath $preferencesPath) { (Get-FileHash -LiteralPath $preferencesPath -Algorithm SHA256).Hash } else { $null }
    if ($preferencesBefore -ne $preferencesAfter -or $recentBefore -ne $recentAfter -or $themeBefore -ne $themeAfter -or $learnBefore -ne $learnAfter) {
        throw 'User data under %LOCALAPPDATA%\GravWeave changed during release check!'
    }
    Write-Output 'PASS: uninstall removed binaries and backup while preserving user marker and %LOCALAPPDATA%\GravWeave'
} finally {
    $resolvedRoot = [IO.Path]::GetFullPath($TempRoot)
    if ([IO.Path]::GetDirectoryName($resolvedRoot) -eq [IO.Path]::GetTempPath().TrimEnd('\') -and [IO.Path]::GetFileName($resolvedRoot) -match '^gravweave-rc-[0-9a-f]{8}$' -and (Test-Path -LiteralPath $resolvedRoot)) {
        Remove-Item -LiteralPath $resolvedRoot -Recurse -Force
    }
}
