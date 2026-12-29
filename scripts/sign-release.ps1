# Opt-in signing before packaging. Always sign copies so a failed signing run leaves outputs unchanged.
param(
    [Parameter(Mandatory=$true)][ValidatePattern('^[0-9A-Fa-f]{40}$')][string]$Thumbprint,
    [Parameter(Mandatory=$true)][ValidatePattern('^https://')][string]$TimestampServer
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$cert=Get-Item -LiteralPath "Cert:\CurrentUser\My\$Thumbprint"
if(!$cert.HasPrivateKey -or $cert.NotAfter -lt (Get-Date)){throw 'A valid signing certificate with a private key is required.'}
$work=New-Item -ItemType Directory -Path (Join-Path $root ("dist/signed-"+[guid]::NewGuid()))
foreach($path in 'dist/GravWeave.exe','sdk/field.dll'){
    $file=Copy-Item -LiteralPath (Join-Path $root $path) -Destination $work.FullName -PassThru
    $signed=Set-AuthenticodeSignature -FilePath $file.FullName -Certificate $cert -HashAlgorithm SHA256 -TimestampServer $TimestampServer
    $check=Get-AuthenticodeSignature -FilePath $file.FullName
    if($signed.Status -ne 'Valid' -or $check.Status -ne 'Valid' -or $check.SignerCertificate.Thumbprint -ne $Thumbprint -or !$check.TimeStamperCertificate){
        throw "Signature or timestamp verification failed for $path"
    }
}
Write-Output "Verified signed copies: $($work.FullName)"
