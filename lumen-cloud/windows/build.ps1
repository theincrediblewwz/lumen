# Run in Windows PowerShell or PowerShell 7. Only public hostnames go in the executable.
param(
    [string]$Site = '',
    [string]$PreviousSite = ''
)
$ErrorActionPreference = 'Stop'
foreach ($address in @($Site, $PreviousSite)) {
    if ($address -and $address -cnotmatch '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.){2}workers\.dev\z') {
        throw 'Expected an HTTPS workers.dev origin, without credentials, slash, code or query.'
    }
}
if ($PreviousSite -and !$Site) { throw 'Specify Site when using PreviousSite.' }
Push-Location $PSScriptRoot
try {
    $arch = go env GOARCH
    if ($LASTEXITCODE -ne 0 -or $arch -notin @('amd64','arm64') -or (go env GOOS) -ne 'windows') {
        throw 'Use Go 1.24 or newer on Windows x64 or ARM64.'
    }
    go test -count=1 ./...
    if ($LASTEXITCODE) { throw 'Receiver tests failed.' }
    $resource = "rsrc_windows_$arch.syso"
    if (Test-Path $resource) { throw "Resource already exists. Check $resource before retry." }
    try {
        go tool rsrc -arch $arch -manifest relay.manifest -ico ../../src-tauri/icons/icon.ico -o $resource
        if ($LASTEXITCODE) { throw 'Icon generation failed.' }
        $flags = '-s -w -H=windowsgui'
        if ($Site) { $flags += " -X main.defaultSite=$Site" }
        if ($PreviousSite) { $flags += " -X main.previousSite=$PreviousSite" }
        go build -trimpath -buildvcs=false -ldflags $flags -o LumenRelay.exe .
        if ($LASTEXITCODE) { throw 'Receiver build failed.' }
    } finally {
        Remove-Item $resource -ErrorAction SilentlyContinue
    }
    Get-FileHash -Algorithm SHA256 LumenRelay.exe
} finally {
    Pop-Location
}
