#Requires -Version 7.2
param([Parameter(Mandatory)][string]$OutputDirectory)

$ErrorActionPreference = 'Stop'
$output = [IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $output) {
    throw "Go branch output directory already exists: $output"
}
New-Item -ItemType Directory -Path (Join-Path $output 'go-runtime') -Force | Out-Null

$originalDirectory = $env:MARKETPLACE_COVERAGE_DIRECTORY
$originalTarget = $env:MARKETPLACE_GO_COVERAGE_TARGET
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    $source = docker build --quiet --target server-branch-source .
    if ($LASTEXITCODE -ne 0) { throw 'Failed to build the instrumented Go sources.' }
    docker run --rm --volume "${output}:/branch-coverage" $source sh -ec '
        cp /opt/go-branches.json /branch-coverage/manifest.json
        go test -count=1 -covermode=atomic -coverpkg=./... -coverprofile=/branch-coverage/go-unit.out ./...
    '
    if ($LASTEXITCODE -ne 0) { throw 'Instrumented Go unit tests failed.' }

    # The existing PostgreSQL fixtures select the coverage image for each private project.
    $env:MARKETPLACE_COVERAGE_DIRECTORY = $output
    $env:MARKETPLACE_GO_COVERAGE_TARGET = 'go-branch-app'
    $pythonProgram = if ($IsWindows) { 'py' } else { 'python3' }
    $pythonArguments = @('-B', '-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_mvp_*.py')
    if ($IsWindows) { $pythonArguments = @('-3') + $pythonArguments }
    & $pythonProgram @pythonArguments
    if ($LASTEXITCODE -ne 0) { throw 'Instrumented Go API integration tests failed.' }
    $runtimeCounters = Get-ChildItem -LiteralPath (Join-Path $output 'go-runtime') -File -Filter 'covcounters.*' |
        Select-Object -First 1
    if (!$runtimeCounters) { throw 'The instrumented Go API tests produced no runtime branch counters.' }
} finally {
    $env:MARKETPLACE_COVERAGE_DIRECTORY = $originalDirectory
    $env:MARKETPLACE_GO_COVERAGE_TARGET = $originalTarget
    Pop-Location
}
