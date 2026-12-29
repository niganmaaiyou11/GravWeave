# Offline uninstaller for GravWeave. Removes only validated, managed product files by default.
# User config and projects under %LOCALAPPDATA%\GravWeave are preserved unless -RemoveUserData is passed.
param(
    [string]$TargetDir = (Join-Path $env:LOCALAPPDATA 'Programs\GravWeave'),
    [switch]$RemoveUserData,
    [switch]$RemoveBackup
)
$ErrorActionPreference = 'Stop'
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

$TargetDir = [IO.Path]::GetFullPath($TargetDir).TrimEnd('\', '/')
if (-not $TargetDir -or $TargetDir -match '^[A-Za-z]:$') {
    throw "TargetDir must not be empty or a drive root: $TargetDir"
}

function Assert-NotReparsePoint([string]$Path) {
    if (Test-Path -LiteralPath $Path) {
        $item = Get-Item -LiteralPath $Path -Force
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
            throw "Refusing to delete symlink/junction (ReparsePoint): $Path"
        }
    }
}

Assert-NotReparsePoint $TargetDir
Assert-NotReparsePoint (Join-Path $TargetDir 'sdk')
Assert-NotReparsePoint (Join-Path $TargetDir 'notices')
$exeCheck = [IO.Path]::GetFullPath((Join-Path $TargetDir 'GravWeave.exe'))
$running = Get-Process -Name 'GravWeave' -ErrorAction SilentlyContinue | Where-Object {
    try { $_.Path -and [IO.Path]::GetFullPath($_.Path).Equals($exeCheck, [StringComparison]::OrdinalIgnoreCase) } catch { $false }
}
if ($running) { throw "GravWeave is currently running from $TargetDir. Close it before uninstalling." }
$MetaFile = Join-Path $TargetDir 'install-meta.json'

if (Test-Path -LiteralPath $MetaFile) {
    $meta = Get-Content -LiteralPath $MetaFile -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not $meta -or -not $meta.files) {
        throw "Corrupt install-meta.json in $TargetDir; refusing to delete files."
    }
    foreach ($f in $meta.files) {
        $rel = [string]$f
        if ($rel.Contains('\') -or $rel.StartsWith('/') -or $rel -match '^[A-Za-z]:' -or ($rel.Split('/') -contains '..')) {
            throw "Unsafe path in install-meta.json: $rel"
        }
        if (-not $WhitelistExact.Contains($rel)) {
            throw "Non-whitelisted path in install-meta.json: $rel"
        }
    }
    foreach ($f in $meta.files) {
        $p = Join-Path $TargetDir (([string]$f) -replace '/', '\')
        if (Test-Path -LiteralPath $p) {
            Assert-NotReparsePoint $p
            Remove-Item -LiteralPath $p -Force
        }
    }
    Remove-Item -LiteralPath $MetaFile -Force
    foreach ($sub in 'sdk', 'notices') {
        $d = Join-Path $TargetDir $sub
        if ((Test-Path -LiteralPath $d) -and -not (Get-ChildItem -LiteralPath $d -Force)) {
            Assert-NotReparsePoint $d
            Remove-Item -LiteralPath $d -Force
        }
    }
    if ((Test-Path -LiteralPath $TargetDir) -and -not (Get-ChildItem -LiteralPath $TargetDir -Force)) {
        Remove-Item -LiteralPath $TargetDir -Force
    }
} else {
    Write-Warning "install-meta.json not found in $TargetDir; refusing wildcard delete."
}

# Remove Start Menu shortcut ONLY if its TargetPath actually matches this $TargetDir\GravWeave.exe.
$lnkPath = Join-Path ([Environment]::GetFolderPath('Programs')) 'GravWeave.lnk'
if (Test-Path -LiteralPath $lnkPath) {
    try {
        $ws = New-Object -ComObject WScript.Shell
        $sc = $ws.CreateShortcut($lnkPath)
        $expectedExe = [IO.Path]::GetFullPath((Join-Path $TargetDir 'GravWeave.exe'))
        if ($sc.TargetPath -and [IO.Path]::GetFullPath($sc.TargetPath).Equals($expectedExe, [StringComparison]::OrdinalIgnoreCase)) {
            Remove-Item -LiteralPath $lnkPath -Force
        }
    } catch {
        Write-Warning "Skipped shortcut inspection: $($_.Exception.Message)"
    }
}

if ($RemoveBackup) {
    $bak = "$TargetDir.prev"
    if (Test-Path -LiteralPath $bak) {
        Assert-NotReparsePoint $bak
        Remove-Item -LiteralPath $bak -Recurse -Force
    }
}

if ($RemoveUserData) {
    $userDir = Join-Path $env:LOCALAPPDATA 'GravWeave'
    if (Test-Path -LiteralPath $userDir) {
        Assert-NotReparsePoint $userDir
        Remove-Item -LiteralPath $userDir -Recurse -Force
    }
} else {
    Write-Output "User config and projects preserved in $env:LOCALAPPDATA\GravWeave"
}
Write-Output "Uninstall completed for $TargetDir"
exit 0
