# Package only product files. No directory recursion or wildcard collection.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$files = @(
    'dist/GravWeave.exe', 'README.md', 'requirements.txt',
    'sdk/geomodel.py', 'sdk/field.dll', 'sdk/workflow.cjs',
    'notices/THIRD-PARTY.txt', 'notices/WebView2-LICENSE.txt'
)
$target = Join-Path $root 'dist/GravWeave-beta-v0.1-win-x64.zip'
$hashes = foreach ($item in $files) {
    $path = Join-Path $root $item
    $name = $item -replace '^dist/', ''
    $digest = Get-FileHash -LiteralPath $path -Algorithm SHA256
    "$($digest.Hash.ToLowerInvariant())  $name"
}
$stream = [IO.File]::Create($target)
try {
    $archive = [IO.Compression.ZipArchive]::new($stream, 'Create')
    try {
        foreach ($item in $files) {
            $path = Join-Path $root $item
            $name = $item -replace '^dist/', ''
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $path, $name) | Out-Null
        }
        $writer = [IO.StreamWriter]::new($archive.CreateEntry('SHA256SUMS.txt').Open())
        try { $writer.WriteLine($hashes -join [Environment]::NewLine) }
        finally { $writer.Dispose() }
    } finally { $archive.Dispose() }
} finally { $stream.Dispose() }
Get-FileHash -LiteralPath $target -Algorithm SHA256
