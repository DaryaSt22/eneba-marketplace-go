#Requires -Version 7.2
param(
    [Parameter(Mandatory)][string]$InputDirectory,
    [Parameter(Mandatory)][string]$ReportDirectory
)

$ErrorActionPreference = 'Stop'
$marketplace = Split-Path -Parent $PSScriptRoot
$inputRoot = (Resolve-Path -LiteralPath $InputDirectory).Path
$reportRoot = [IO.Path]::GetFullPath($ReportDirectory)
if (Test-Path -LiteralPath $reportRoot) {
    throw "Coverage report directory already exists: $reportRoot"
}
New-Item -ItemType Directory -Path $reportRoot | Out-Null

function Invoke-CoverageDocker {
    & docker @args
    if ($LASTEXITCODE -ne 0) {
        throw "Docker coverage command failed with exit code $LASTEXITCODE."
    }
}

$mounts = @('--volume', "${inputRoot}:/coverage-input:ro", '--volume', "${reportRoot}:/coverage-report")
$goImage = Invoke-CoverageDocker build --quiet --target server-coverage-report $marketplace
$webImage = Invoke-CoverageDocker build --quiet --target web-source $marketplace

Invoke-CoverageDocker run --rm @mounts $goImage sh /opt/coverage/go-report.sh
Invoke-CoverageDocker run --rm @mounts $webImage node tests/coverage/report.mjs /coverage-input /coverage-report/web
Invoke-CoverageDocker run --rm @mounts $goImage python3 -B /opt/coverage/report.py check /coverage-report
