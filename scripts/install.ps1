# Offline Windows installer / portable extractor / updater / rollback for GravWeave.
# Compatible with Windows PowerShell 5.1 and PowerShell 7+. Never deletes user data on upgrade.
param(
    [ValidateSet('install', 'portable')][string]$Mode = 'install',
    [string]$ZipPath = (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist\GravWeave-beta-v0.2.8-win-x64.zip'),
    [string]$TargetDir = '',
    [string]$Version = '0.2.8-beta',
    [switch]$VerifyOnly,
    [switch]$Rollback,
    [switch]$SimulateFailure,
    [switch]$CreateShortcut
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$Whitelist = @(
    'GravWeave.exe',
    'README.md',
    'requirements.txt',
    'sdk/geomodel.py',
    'sdk/field.dll',
    'sdk/workflow.cjs',
    'notices/SBOM.json',
    'notices/THIRD-PARTY.txt',
    'notices/WebView2-LICENSE.txt',
    'SHA256SUMS.txt'
)
$WhitelistExact = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::Ordinal)
foreach ($w in $Whitelist) { [void]$WhitelistExact.Add($w) }

if (-not $TargetDir) {
    $TargetDir = if ($Mode -eq 'install') {
        Join-Path $env:LOCALAPPDATA 'Programs\GravWeave'
    } else {
        Join-Path (Get-Location).Path 'GravWeave-portable'
    }
}
$TargetDir = [IO.Path]::GetFullPath($TargetDir).TrimEnd('\', '/')
if (-not $TargetDir -or $TargetDir -match '^[A-Za-z]:$') {
    throw "TargetDir must not be empty or a drive root: $TargetDir"
}
$UserDataDir = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'GravWeave')).TrimEnd('\', '/')

function Test-PathOverlap([string]$A, [string]$B) {
    $na = $A.TrimEnd('\', '/').ToLowerInvariant()
    $nb = $B.TrimEnd('\', '/').ToLowerInvariant()
    return ($na -eq $nb) -or $na.StartsWith($nb + '\') -or $nb.StartsWith($na + '\')
}

function Assert-NotReparsePoint([string]$Path) {
    if (Test-Path -LiteralPath $Path) {
        $item = Get-Item -LiteralPath $Path -Force
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
            throw "Refusing to operate on symlink/junction (ReparsePoint): $Path"
        }
    }
}

function Assert-AppNotRunning([string]$Dir) {
    $exePath = [IO.Path]::GetFullPath((Join-Path $Dir 'GravWeave.exe'))
    $running = Get-Process -Name 'GravWeave' -ErrorAction SilentlyContinue | Where-Object {
        try {
            $_.Path -and [IO.Path]::GetFullPath($_.Path).Equals($exePath, [StringComparison]::OrdinalIgnoreCase)
        } catch { $false }
    }
    if ($running) {
        throw "GravWeave is currently running from $Dir. Close it before installing or rolling back."
    }
}

function Get-ValidatedMetaFiles([string]$MetaPath) {
    if (-not (Test-Path -LiteralPath $MetaPath)) { return $null }
    $raw = Get-Content -LiteralPath $MetaPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not $raw -or -not $raw.files) { throw "Corrupt install-meta.json: $MetaPath" }
    $validated = @()
    foreach ($f in $raw.files) {
        $rel = [string]$f
        if ($rel.Contains('\') -or $rel.StartsWith('/') -or $rel -match '^[A-Za-z]:' -or ($rel.Split('/') -contains '..')) {
            throw "Unsafe path in install-meta.json: $rel"
        }
        if (-not $WhitelistExact.Contains($rel)) {
            throw "Non-whitelisted file in install-meta.json: $rel"
        }
        $validated += $rel
    }
    return $validated
}

if (Test-PathOverlap $TargetDir $UserDataDir) {
    throw "TargetDir must not equal or overlap user data directory ($UserDataDir)."
}
$BackupDir = "$TargetDir.prev"
$BackupStaging = "$TargetDir.prev.new"
$MetaFile = Join-Path $TargetDir 'install-meta.json'

function Get-StreamSha256([IO.Stream]$Stream) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        return ([BitConverter]::ToString($sha.ComputeHash($Stream)).Replace('-', '')).ToLowerInvariant()
    } finally { $sha.Dispose() }
}

function Restore-FromBackup {
    Assert-NotReparsePoint $BackupDir
    Assert-NotReparsePoint $TargetDir
    if (-not (Test-Path -LiteralPath $BackupDir)) {
        throw "Backup directory not found: $BackupDir"
    }
    Assert-AppNotRunning $TargetDir
    $metaPrev = Join-Path $BackupDir 'install-meta.json'
    $prevFiles = Get-ValidatedMetaFiles $metaPrev
    if (-not $prevFiles) {
        $prevFiles = @()
        foreach ($w in $Whitelist) {
            if (Test-Path -LiteralPath (Join-Path $BackupDir ($w -replace '/', '\'))) {
                $prevFiles += $w
            }
        }
    }
    if (-not $prevFiles -or $prevFiles.Count -eq 0) {
        throw "Backup directory contains no valid whitelisted files: $BackupDir"
    }
    # Verify all backup entries exist BEFORE touching $TargetDir.
    foreach ($rel in $prevFiles) {
        $src = Join-Path $BackupDir ($rel -replace '/', '\')
        if (-not (Test-Path -LiteralPath $src)) {
            throw "Backup is incomplete (missing $rel); refusing to overwrite $TargetDir"
        }
    }
    New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
    foreach ($rel in $Whitelist) {
        $p = Join-Path $TargetDir ($rel -replace '/', '\')
        if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force }
    }
    if (Test-Path -LiteralPath $MetaFile) { Remove-Item -LiteralPath $MetaFile -Force }
    foreach ($rel in $prevFiles) {
        $src = Join-Path $BackupDir ($rel -replace '/', '\')
        $dst = Join-Path $TargetDir ($rel -replace '/', '\')
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dst) | Out-Null
        Copy-Item -LiteralPath $src -Destination $dst -Force
    }
    if (Test-Path -LiteralPath $metaPrev) {
        Copy-Item -LiteralPath $metaPrev -Destination $MetaFile -Force
    }
    Write-Output "Rolled back $TargetDir from $BackupDir"
}

if ($Rollback) {
    Restore-FromBackup
    exit 0
}

if (-not (Test-Path -LiteralPath $ZipPath)) {
    throw "Package zip not found: $ZipPath"
}

$zip = [IO.Compression.ZipFile]::OpenRead($ZipPath)
try {
    $seenExact = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::Ordinal)
    $seenLower = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
    $entryMap = @{}
    foreach ($e in $zip.Entries) {
        $rawName = $e.FullName
        if ($rawName.Contains('\') -or $rawName.StartsWith('/') -or $rawName -match '^[A-Za-z]:' -or ($rawName.Split('/') -contains '..')) {
            throw "Unsafe or non-canonical path in zip: $rawName"
        }
        if (-not $seenExact.Add($rawName) -or -not $seenLower.Add($rawName)) {
            throw "Duplicate or case-colliding entry in zip: $rawName"
        }
        if (-not $WhitelistExact.Contains($rawName)) {
            throw "Non-whitelisted entry in zip: $rawName"
        }
        $entryMap[$rawName] = $e
    }
    # Only the previous upgrade baseline predates the inventory.
    $packageFiles = @($Whitelist)
    if ($Version -eq '0.2.7-beta' -and !$seenExact.Contains('notices/SBOM.json')) {
        $packageFiles = @($Whitelist | Where-Object { $_ -ne 'notices/SBOM.json' })
    }
    $missing = $packageFiles | Where-Object { -not $seenExact.Contains($_) }
    if ($missing) {
        throw "Release whitelist missing entries: $($missing -join ', ')"
    }
    $sumEntry = $entryMap['SHA256SUMS.txt']
    $reader = New-Object IO.StreamReader($sumEntry.Open())
    try { $sumLines = $reader.ReadToEnd() -split "`r?`n" | Where-Object { $_.Trim() } }
    finally { $reader.Dispose() }
    $expected = @{}
    foreach ($line in $sumLines) {
        if ($line -notmatch '^([0-9a-fA-F]{64})\s+(.+)$') {
            throw "Invalid SHA256SUMS line: $line"
        }
        $key = $matches[2].Trim()
        if ($key.Contains('\') -or $expected.ContainsKey($key) -or -not $WhitelistExact.Contains($key) -or $key -eq 'SHA256SUMS.txt') {
            throw "Invalid, duplicate, or non-whitelisted SHA256SUMS entry: $key"
        }
        $expected[$key] = $matches[1].ToLowerInvariant()
    }
    foreach ($rel in ($packageFiles | Where-Object { $_ -ne 'SHA256SUMS.txt' })) {
        if (-not $expected.ContainsKey($rel)) { throw "Missing checksum entry for $rel" }
        $s = $entryMap[$rel].Open()
        try { $actual = Get-StreamSha256 $s } finally { $s.Dispose() }
        if ($actual -ne $expected[$rel]) {
            throw "Checksum mismatch for $rel (expected $($expected[$rel]), got $actual)"
        }
    }
    Write-Output "Verified package whitelist ($($entryMap.Count) entries) and SHA-256 checksums."
    if ($VerifyOnly) { exit 0 }

    Assert-NotReparsePoint $TargetDir
    Assert-NotReparsePoint (Join-Path $TargetDir 'sdk')
    Assert-NotReparsePoint (Join-Path $TargetDir 'notices')
    Assert-NotReparsePoint $BackupDir
    Assert-NotReparsePoint $BackupStaging
    Assert-AppNotRunning $TargetDir

    $hadExisting = Test-Path -LiteralPath (Join-Path $TargetDir 'GravWeave.exe')
    if ($hadExisting) {
        # Stage backup atomically so existing .prev is preserved if backup copy fails mid-way.
        if (Test-Path -LiteralPath $BackupStaging) { Remove-Item -LiteralPath $BackupStaging -Recurse -Force }
        New-Item -ItemType Directory -Force -Path $BackupStaging | Out-Null
        foreach ($rel in $Whitelist) {
            $old = Join-Path $TargetDir ($rel -replace '/', '\')
            if (Test-Path -LiteralPath $old) {
                $bak = Join-Path $BackupStaging ($rel -replace '/', '\')
                New-Item -ItemType Directory -Force -Path (Split-Path -Parent $bak) | Out-Null
                Copy-Item -LiteralPath $old -Destination $bak -Force
            }
        }
        if (Test-Path -LiteralPath $MetaFile) {
            Copy-Item -LiteralPath $MetaFile -Destination (Join-Path $BackupStaging 'install-meta.json') -Force
        }
        if (Test-Path -LiteralPath $BackupDir) { Remove-Item -LiteralPath $BackupDir -Recurse -Force }
        Move-Item -LiteralPath $BackupStaging -Destination $BackupDir
    }

    try {
        New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
        foreach ($rel in $packageFiles) {
            $dst = Join-Path $TargetDir ($rel -replace '/', '\')
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dst) | Out-Null
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entryMap[$rel], $dst, $true)
        }
        if ($SimulateFailure) { throw 'Simulated post-extract verification failure.' }
        foreach ($rel in ($packageFiles | Where-Object { $_ -ne 'SHA256SUMS.txt' })) {
            $dst = Join-Path $TargetDir ($rel -replace '/', '\')
            $actual = (Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash.ToLowerInvariant()
            if ($actual -ne $expected[$rel]) {
                throw "Post-extract checksum mismatch for $rel"
            }
        }
        $meta = [ordered]@{
            product = 'GravWeave'
            version = $Version
            mode = $Mode
            installedAt = (Get-Date).ToUniversalTime().ToString('o')
            sourceZip = [IO.Path]::GetFileName($ZipPath)
            backupDir = if ($hadExisting) { $BackupDir } else { $null }
            files = $packageFiles
        }
        $metaJson = $meta | ConvertTo-Json -Depth 4
        [IO.File]::WriteAllText($MetaFile, $metaJson, (New-Object Text.UTF8Encoding($false)))
        if ($CreateShortcut -and $Mode -eq 'install') {
            $ws = New-Object -ComObject WScript.Shell
            $lnkPath = Join-Path ([Environment]::GetFolderPath('Programs')) 'GravWeave.lnk'
            $sc = $ws.CreateShortcut($lnkPath)
            $sc.TargetPath = Join-Path $TargetDir 'GravWeave.exe'
            $sc.WorkingDirectory = $TargetDir
            $sc.Save()
        }
        Write-Output "Installed GravWeave $Version ($Mode) to $TargetDir"
    } catch {
        if ($hadExisting -and (Test-Path -LiteralPath $BackupDir)) {
            Write-Warning "Install failed ($($_.Exception.Message)); rolling back to previous version."
            Restore-FromBackup
        }
        throw
    }
} finally {
    $zip.Dispose()
}
exit 0
