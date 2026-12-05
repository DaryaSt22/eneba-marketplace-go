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

$python = if ($IsWindows) { 'py' } else { 'python3' }
$pythonFlags = if ($IsWindows) { @('-3', '-B') } else { @('-B') }
$reportScript = Join-Path $PSScriptRoot 'coverage/report.py'
$mounts = @('--volume', "${inputRoot}:/coverage-input:ro", '--volume', "${reportRoot}:/coverage-report")
$goImage = Invoke-CoverageDocker build --quiet --target server-coverage-report $marketplace
$webImage = Invoke-CoverageDocker build --quiet --target web-source $marketplace

$integrationProfile = Join-Path $reportRoot 'go-integration.out'
# Keep the temporary file owned by the runner when the container writes to it.
New-Item -ItemType File -Path $integrationProfile | Out-Null
Invoke-CoverageDocker run --rm @mounts $goImage go tool covdata textfmt `
    '-i=/coverage-input/go-runtime' '-o=/coverage-report/go-integration.out'
& $python @pythonFlags $reportScript merge-go (Join-Path $inputRoot 'go-unit.out') `
    $integrationProfile (Join-Path $reportRoot 'go.out')
if ($LASTEXITCODE -ne 0) { throw 'Could not merge the Go coverage profiles.' }
Remove-Item -LiteralPath $integrationProfile

Invoke-CoverageDocker run --rm @mounts $goImage sh -ec `
    'go tool cover -html=/coverage-report/go.out -o /coverage-report/go.html && go-cobertura -by-files -ignore-non-code-lines -strict </coverage-report/go.out >/coverage-report/go.cobertura.xml'
Invoke-CoverageDocker run --rm @mounts $webImage node tests/coverage/report.mjs /coverage-input /coverage-report/web

& $python @pythonFlags $reportScript check $reportRoot
if ($LASTEXITCODE -ne 0) { throw 'Coverage report is incomplete or below the configured minimum.' }
