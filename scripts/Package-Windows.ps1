param([string]$OutputDirectory)

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
if (!$OutputDirectory) { $OutputDirectory = Join-Path $project 'dist' }
$package = Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw | ConvertFrom-Json
if ($package.name -ne 'petaldesk' -or $package.version -notmatch '^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$') {
    throw 'The release manifest contains an invalid name or version.'
}
$name = "$($package.name)-$($package.version)-windows"
$null = New-Item -ItemType Directory -Path $OutputDirectory -Force
$zip = Join-Path $OutputDirectory "$name.zip"
$checksum = Join-Path $OutputDirectory "$name.sha256"
if ((Test-Path -LiteralPath $zip) -or (Test-Path -LiteralPath $checksum)) {
    throw "Release already exists in $OutputDirectory. Choose another output directory."
}

$files = @(
    'PetalDesk.cmd', 'Start-PetalDesk.ps1', 'assistant.mjs', 'desktop.ps1',
    'adapters.json', 'Overlay.cs', 'package.json', 'README.md', 'BENCHMARKS.md', 'LICENSE',
    'CONTRIBUTING.md', 'RELEASING.md', 'verify.mjs', 'scripts/Package-Windows.ps1',
    'docs/setup.md', 'docs/architecture.md'
)
$stage = Join-Path $OutputDirectory ('.stage-' + [Guid]::NewGuid())
$bundle = Join-Path $stage $name
$stagedZip = Join-Path $stage "$name.zip"
$stagedChecksum = Join-Path $stage "$name.sha256"
$null = New-Item -ItemType Directory -Path $bundle
try {
    foreach ($file in $files) {
        $destination = Join-Path $bundle $file
        $null = New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force
        Copy-Item -LiteralPath (Join-Path $project $file) -Destination $destination
    }
    Compress-Archive -LiteralPath $bundle -DestinationPath $stagedZip -CompressionLevel Optimal
    $stream = [IO.File]::OpenRead($stagedZip)
    $sha256 = [Security.Cryptography.SHA256]::Create()
    try {
        $hash = [BitConverter]::ToString($sha256.ComputeHash($stream)).Replace('-','').ToLowerInvariant()
    } finally {
        $sha256.Dispose()
        $stream.Dispose()
    }
    Set-Content -LiteralPath $stagedChecksum -Encoding ascii -Value "$hash  $name.zip"
    Move-Item -LiteralPath $stagedChecksum -Destination $checksum
    Move-Item -LiteralPath $stagedZip -Destination $zip
    Get-Item -LiteralPath $zip
} finally {
    foreach ($file in $files) {
        Remove-Item -LiteralPath (Join-Path $bundle $file) -ErrorAction SilentlyContinue
    }
    Remove-Item -LiteralPath $stagedZip,$stagedChecksum,(Join-Path $bundle 'scripts'),(Join-Path $bundle 'docs'),$bundle,$stage -ErrorAction SilentlyContinue
}
