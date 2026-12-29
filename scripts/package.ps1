# Package only product files. No directory recursion or wildcard collection.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Split-Path -Parent $PSScriptRoot
$files = @(
    'dist/GravWeave.exe', 'README.md', 'requirements.txt',
    'sdk/geomodel.py', 'sdk/field.dll', 'sdk/workflow.cjs',
    'notices/THIRD-PARTY.txt', 'notices/WebView2-LICENSE.txt'
)
$target = Join-Path $root 'dist/GravWeave-beta-v0.2.5-win-x64.zip'
$temp = "$target.tmp"
$hashes = foreach ($item in $files) {
    $path = Join-Path $root $item
    $name = $item -replace '^dist/', ''
    $digest = Get-FileHash -LiteralPath $path -Algorithm SHA256
    "$($digest.Hash.ToLowerInvariant())  $name"
}
$stream = [IO.File]::Create($temp)
try {
    $archive = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($item in $files) {
            $path = Join-Path $root $item
            $name = $item -replace '^dist/', ''
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $path, $name) | Out-Null
        }
        $utf8NoBom = New-Object Text.UTF8Encoding($false)
        $writer = New-Object IO.StreamWriter($archive.CreateEntry('SHA256SUMS.txt').Open(), $utf8NoBom)
        try {
            $writer.NewLine = "`n"
            $writer.Write(($hashes -join "`n") + "`n")
        }
        finally { $writer.Dispose() }
    } finally { $archive.Dispose() }
} finally { $stream.Dispose() }
Move-Item -LiteralPath $temp -Destination $target -Force
Get-FileHash -LiteralPath $target -Algorithm SHA256
