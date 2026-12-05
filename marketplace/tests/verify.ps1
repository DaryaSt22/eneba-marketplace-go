#Requires -Version 7.2
<#
.SYNOPSIS
Builds and verifies the marketplace against disposable PostgreSQL databases.

.DESCRIPTION
Runs the package checks for EN-08 and D1-01, the D1-02 and D1-03 catalog,
cart, and browser suites, and the optional saved Postman assertion.
Returns a failing exit status when a required check or cleanup fails.

.PARAMETER ReportDirectory
New output directory for the Allure views and the sanitized diagnostics archive.

.PARAMETER Coverage
Collect Go and TypeScript coverage data alongside the usual test reports.
#>
param(
    [string]$ReportDirectory = $env:MARKETPLACE_REPORT_DIRECTORY,
    [switch]$Coverage
)

$ErrorActionPreference = 'Stop'
$project = 'eneba-verify-' + [guid]::NewGuid().ToString('N').Substring(0, 12)
$failures = [System.Collections.Generic.List[string]]::new()
. (Join-Path $PSScriptRoot 'verification-report.ps1')

# Create fresh results and diagnostic directories for this run.
$appRoot = Split-Path -Parent $PSScriptRoot
$reportRoot = if ($ReportDirectory) { [IO.Path]::GetFullPath($ReportDirectory) } else { Join-Path $appRoot "diagnostics/$project" }
if (Test-Path -LiteralPath $reportRoot) {
    throw "Report directory already exists: $reportRoot"
}
$resultsPath = Join-Path $reportRoot 'allure-results'
$diagnosticsPath = Join-Path $reportRoot 'test-diagnostics'
$consoleLog = Join-Path $diagnosticsPath 'console.log'
New-Item -ItemType Directory -Path $resultsPath, $diagnosticsPath -Force | Out-Null
New-Item -ItemType File -Path $consoleLog | Out-Null
$reportMount = "${reportRoot}:/run-report"
$reportImage = "$project-browser-test"
$goTestImage = "$project-server-test"
$reportImageBuilt = $false

<#
.SYNOPSIS
Writes a compact progress message to the terminal and diagnostics log.
#>
function Write-VerificationStatus {
    param([string]$Message)

    Add-Content -LiteralPath $consoleLog -Encoding utf8 -Value $Message
    Write-Output $Message
}

<#
.SYNOPSIS
Captures sanitized command output and fails on a nonzero exit.
#>
function Invoke-VerificationTool {
    param([string]$Program, [string[]]$Arguments, [switch]$Capture)

    # Keep both output streams and handle the native exit status explicitly.
    $PSNativeCommandUseErrorActionPreference = $false
    $records = @(& $Program @Arguments 2>&1)
    $exitCode = $LASTEXITCODE
    $sanitized = @($records | ForEach-Object { Protect-VerificationText ([string]$_) })
    if ($sanitized.Count) {
        Add-Content -LiteralPath $consoleLog -Encoding utf8 -Value $sanitized
    }

    # Return scalar output only for commands whose caller needs it.
    if ($exitCode -ne 0) {
        throw "$Program exited with code $exitCode."
    }
    if ($Capture) {
        $records | Where-Object { $_ -is [string] }
    } else {
        $sanitized | Where-Object {
            $_ -match '^\s*(?:[✓✔✖]|[ℹ]\s*(?:tests|pass|fail)|\d+\s+(?:tests|passed|failed)|Ran \d+ tests|OK$|Pass\s|Catalog integration checks passed\.)'
        }
    }
}

<#
.SYNOPSIS
Runs Docker Compose against this verification run's unique project.
#>
function Invoke-VerificationCompose {
    $files = @('-f', 'compose.yaml')
    if ($Coverage) {
        $files += @('-f', 'compose.coverage.yaml')
    }
    Invoke-VerificationTool 'docker' (@('compose') + $files + @('-p', $project) + $args)
}

<#
.SYNOPSIS
Runs one check and records any failure so independent checks can still run.
#>
function Test-MarketplaceCheck {
    param([string]$Name, [scriptblock]$Action, [switch]$ReportCase)

    $started = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $logOffset = @(Get-Content -LiteralPath $consoleLog).Count
    Write-VerificationStatus "Running $Name"
    try {
        & $Action
    } catch {
        $failures.Add($Name)
        $message = Protect-VerificationText $_.Exception.Message
        Write-VerificationStatus "FAIL ${Name}: $message"
        if ($ReportCase) {
            $evidence = Get-Content -LiteralPath $consoleLog | Select-Object -Skip $logOffset | Select-Object -Last 60
            Write-MarketplaceCheckResult $Name $started 'failed' $message $evidence
        }
        return
    }

    Write-VerificationStatus "PASS $Name"
    if ($ReportCase) {
        Write-MarketplaceCheckResult $Name $started 'passed'
    }
}

# Isolate Compose configuration and keep test credentials in the process environment.
$previousEnvironment = @{}
$environmentNames = @(
    'MARKETPLACE_DB_PASSWORD', 'MARKETPLACE_HOST_PORT', 'COMPOSE_FILE', 'COMPOSE_PROFILES',
    'MARKETPLACE_ALLURE_RESULTS', 'MARKETPLACE_TEST_DIAGNOSTICS', 'MARKETPLACE_COVERAGE_DIRECTORY',
    'MARKETPLACE_GO_COVERAGE_TARGET'
)
foreach ($name in $environmentNames) {
    $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

Push-Location $appRoot
$setupStarted = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
try {
    $env:MARKETPLACE_DB_PASSWORD = [Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
    $env:MARKETPLACE_HOST_PORT = '0'
    $env:COMPOSE_FILE = $null
    $env:COMPOSE_PROFILES = $null
    $env:MARKETPLACE_ALLURE_RESULTS = $resultsPath
    $env:MARKETPLACE_TEST_DIAGNOSTICS = $diagnosticsPath
    $env:MARKETPLACE_COVERAGE_DIRECTORY = $null
    $env:MARKETPLACE_GO_COVERAGE_TARGET = $null
    $coverageArgs = @()
    if ($Coverage) {
        $env:MARKETPLACE_COVERAGE_DIRECTORY = Join-Path $reportRoot 'coverage-input'
        New-Item -ItemType Directory -Path (Join-Path $env:MARKETPLACE_COVERAGE_DIRECTORY 'go-runtime') -Force | Out-Null
        $coverageArgs = @('--env', 'MARKETPLACE_COVERAGE_DIRECTORY=/run-report/coverage-input')
    }

    # Prepare the pinned reporter before application setup so startup failures can be reported.
    Write-VerificationStatus 'Building browser and report tools'
    Invoke-VerificationCompose --profile test build browser-test
    $reportImageBuilt = $true

    $pythonProgram = if ($IsWindows) { 'py' } else { 'python3' }
    [string[]]$pythonFlags = if ($IsWindows) { @('-3', '-B') } else { @('-B') }
    Test-MarketplaceCheck 'Go unit tests' {
        Invoke-VerificationTool 'docker' @('build', '--target', 'server-test', '--tag', $goTestImage, '.')
        Invoke-VerificationTool $pythonProgram ($pythonFlags + @('./tests/run_go_report.py', $goTestImage))
    }

    # Build the release image and wait for startup migrations before loading demo data.
    Write-VerificationStatus 'Building and starting the isolated marketplace'
    Invoke-VerificationCompose up --build --wait --wait-timeout 60
    $address = Invoke-VerificationTool -Capture 'docker' @('compose', '-f', 'compose.yaml', '-p', $project, 'port', 'app', '8080')
    if ($address -notmatch '^127\.0\.0\.1:[1-9][0-9]*$') {
        throw 'Docker Compose did not publish a loopback port for the application.'
    }
    $baseUrl = [uri]"http://$address/"
    Invoke-VerificationCompose run -T --rm --no-deps app seed-demo

    Test-MarketplaceCheck -ReportCase 'HTTP scaffold' {
        Invoke-VerificationTool 'pwsh' @('-NoProfile', '-File', './tests/check-scaffold.ps1', '-Port', [string]$baseUrl.Port)
        $healthUri = [uri]::new($baseUrl, 'healthz')
        $health = Invoke-RestMethod -Uri $healthUri -TimeoutSec 5 -SkipHttpErrorCheck -StatusCodeVariable healthStatus -ResponseHeadersVariable healthHeaders
        Write-MarketplaceHttpEvidence 'scaffold' $healthUri $healthStatus ($healthHeaders['Content-Type'] -join ',') @{ expectedStatus = ($health.status -ceq 'ok') }
        if ($healthStatus -ne 200 -or $health.status -cne 'ok') {
            throw 'The health endpoint did not report completed startup.'
        }
        foreach ($path in @('api/v1/not-found', 'assets/no-such.js')) {
            $uri = [uri]::new($baseUrl, $path)
            $missing = Invoke-WebRequest -Uri $uri -SkipHttpErrorCheck -TimeoutSec 5
            Write-MarketplaceHttpEvidence 'scaffold' $uri $missing.StatusCode ($missing.Headers['Content-Type'] -join ',') @{ expectedStatus = 404 }
            if ($missing.StatusCode -ne 404) {
                throw "Expected HTTP 404 from /$path."
            }
        }
    }

    Test-MarketplaceCheck 'Cart unit tests' {
        if ($Coverage) {
            Invoke-VerificationTool 'docker' (@(
                'run', '--rm', '--volume', $reportMount,
                '--env', 'MARKETPLACE_ALLURE_RESULTS=/run-report/allure-results'
            ) + $coverageArgs + @($reportImage, 'npm', 'run', 'test:unit:coverage'))
            return
        }
        $web = (Resolve-Path -LiteralPath 'web').Path
        $nodeBase = Select-String -LiteralPath 'Dockerfile' -Pattern '^FROM\s+(node:[^\s]+)\s+AS\s+web-source$' |
            Select-Object -First 1
        if (-not $nodeBase) {
            throw 'Could not identify the Node image used by the frontend build.'
        }
        $nodeImage = $nodeBase.Matches[0].Groups[1].Value
        Invoke-VerificationTool 'docker' @(
            'run', '--rm', '--mount', "type=bind,source=$web,target=/src/web,readonly",
            '--volume', $reportMount, '--env', 'MARKETPLACE_ALLURE_RESULTS=/run-report/allure-results',
            '--workdir', '/src/web', $nodeImage, 'npm', 'run', 'test:unit'
        )
    }

    # The integration suites create their own projects and start with empty databases.
    Test-MarketplaceCheck -ReportCase 'Startup and migration integration' {
        Invoke-VerificationTool 'pwsh' @('-NoProfile', '-File', './tests/check-catalog.ps1', '-Port', '0')
    }

    Test-MarketplaceCheck 'API integration' {
        Invoke-VerificationTool $pythonProgram ($pythonFlags + @('./tests/run_catalog_report.py'))
    }

    if ($Coverage) {
        Test-MarketplaceCheck -ReportCase 'Go branch coverage collection' {
            $branchOutput = Join-Path $env:MARKETPLACE_COVERAGE_DIRECTORY 'go-branches'
            Invoke-VerificationTool 'pwsh' @('-NoProfile', '-File', './tests/go-branches.ps1', '-OutputDirectory', $branchOutput)
        }
    }

    Test-MarketplaceCheck 'Chromium end-to-end tests' {
        $browserArgs = @(
            '--profile', 'test', 'run', '-T', '--rm', '--no-deps', '--volume', $reportMount,
            '--env', 'MARKETPLACE_ALLURE_RESULTS=/run-report/allure-results',
            '--env', 'MARKETPLACE_TEST_DIAGNOSTICS=/run-report/test-diagnostics'
        ) + $coverageArgs + @('browser-test')
        Invoke-VerificationCompose @browserArgs
    }

    if (Get-Command postman -ErrorAction SilentlyContinue) {
        Test-MarketplaceCheck -ReportCase 'Postman contract and catalog smoke' {
            Invoke-VerificationTool 'postman' @('spec', 'lint', './api/openapi.yaml', '--issueType', 'syntax', '--no-report-events')
            Invoke-VerificationTool 'postman' @(
                'collection', 'run', './postman/collections/marketplace',
                '--env-var', "baseUrl=$($baseUrl.GetLeftPart([UriPartial]::Authority))", '--no-report-events'
            )
        }
    } else {
        Write-VerificationStatus 'Optional Postman smoke skipped because its CLI is unavailable.'
    }
} catch {
    $failures.Add('Verification setup')
    $setupError = Protect-VerificationText $_.Exception.Message
    Write-VerificationStatus "FAIL Verification setup: $setupError"
    Write-MarketplaceCheckResult 'Verification setup' $setupStarted 'broken' $setupError (Get-Content -LiteralPath $consoleLog -Tail 60)
} finally {
    try {
        # Remove only this run's containers and their disposable volume.
        Test-MarketplaceCheck 'Compose cleanup' {
            Invoke-VerificationCompose down --volumes --remove-orphans
        }
        if ($reportImageBuilt) {
            Test-MarketplaceCheck 'Allure report' {
                Invoke-VerificationTool 'docker' @(
                    'run', '--rm', '--volume', $reportMount,
                    '--env', 'MARKETPLACE_ALLURE_RESULTS=/run-report/allure-results',
                    '--env', 'MARKETPLACE_ALLURE_REPORT=/run-report/allure-report',
                    $reportImage, 'npm', 'exec', '--', 'allure', 'generate'
                )
            }
        }
        Test-MarketplaceCheck 'Diagnostics archive' {
            [IO.Compression.ZipFile]::CreateFromDirectory(
                $diagnosticsPath, (Join-Path $reportRoot 'test-diagnostics.zip')
            )
        }
    } finally {
        foreach ($name in $environmentNames) {
            [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process')
        }
        Pop-Location
    }
}

Write-Output "Verification artifacts: $reportRoot"
if ($failures.Count) {
    throw "Marketplace verification failed: $($failures -join ', ')."
}
Write-Output 'Marketplace verification passed.'
