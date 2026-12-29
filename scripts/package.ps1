# Package only product files. No directory recursion or wildcard collection.
param([string]$SignedDirectory)
$ErrorActionPreference = 'Stop'
function Get-PackageSource([string]$relative) {
    if($SignedDirectory -and $relative -in 'dist/GravWeave.exe','sdk/field.dll'){
        $file=Join-Path $SignedDirectory (Split-Path -Leaf $relative)
        $sig=Get-AuthenticodeSignature -FilePath $file
        if($sig.Status -ne 'Valid' -or !$sig.TimeStamperCertificate){throw "Invalid signed file $relative"}
        return $file
    }
    return Join-Path $root $relative
}
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Split-Path -Parent $PSScriptRoot
& node (Join-Path $root 'scripts/sbom.cjs')
if($LASTEXITCODE){throw 'SBOM audit failed'}
$fixedDate = [DateTimeOffset]::new(2000,1,1,0,0,0,[TimeSpan]::Zero)
$files = @(
    'dist/GravWeave.exe', 'README.md', 'requirements.txt',
    'sdk/geomodel.py', 'sdk/field.dll', 'sdk/workflow.cjs',
    'notices/SBOM.json', 'notices/THIRD-PARTY.txt', 'notices/WebView2-LICENSE.txt'
)
$target = Join-Path $root 'dist/GravWeave-beta-v0.2.8-win-x64.zip'
if($SignedDirectory){$target=Join-Path $SignedDirectory (Split-Path -Leaf $target)}
$temp = "$target.tmp"
$hashes = foreach ($item in $files) {
    $path = Get-PackageSource $item
    $name = $item -replace '^dist/', ''
    $digest = Get-FileHash -LiteralPath $path -Algorithm SHA256
    "$($digest.Hash.ToLowerInvariant())  $name"
}
$stream = [IO.File]::Create($temp)
try {
    $archive = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($item in $files) {
            $path = Get-PackageSource $item
            $name = $item -replace '^dist/', ''
            $entry = $archive.CreateEntry($name)
            $entry.LastWriteTime = $fixedDate
            $source = [IO.File]::OpenRead($path)
            try {
                $dest = $entry.Open()
                try { $source.CopyTo($dest) } finally { $dest.Dispose() }
            } finally { $source.Dispose() }
        }
        $utf8NoBom = New-Object Text.UTF8Encoding($false)
        $checksumEntry = $archive.CreateEntry('SHA256SUMS.txt')
        $checksumEntry.LastWriteTime = $fixedDate
        $writer = New-Object IO.StreamWriter($checksumEntry.Open(), $utf8NoBom)
        try {
            $writer.NewLine = "`n"
            $writer.Write(($hashes -join "`n") + "`n")
        }
        finally { $writer.Dispose() }
    } finally { $archive.Dispose() }
} finally { $stream.Dispose() }
Move-Item -LiteralPath $temp -Destination $target -Force
Get-FileHash -LiteralPath $target -Algorithm SHA256
