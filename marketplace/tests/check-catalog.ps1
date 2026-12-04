<#
.SYNOPSIS
Checks the catalog API against a fresh PostgreSQL 18 database in Docker.

.DESCRIPTION
Verifies D1-01 (EN-08 and the local portion of EN-10). The tests cover startup,
the empty catalog, a product read from a fixture, and migration idempotency.

.PARAMETER Port
Free local TCP port for the isolated test project. Use 0 for an automatic port.
#>
param(
    [ValidateRange(0, 65535)]
    [int]$Port = 8082
)

$ErrorActionPreference = 'Stop'
$project = 'eneba-catalog-check-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
. (Join-Path $PSScriptRoot 'verification-report.ps1')
<#
.SYNOPSIS
Runs a Compose operation against the isolated fixture project.
#>
function Invoke-TestCompose {
    docker compose -f compose.yaml -p $project @args
    if ($LASTEXITCODE -ne 0) {
        throw "Docker Compose failed during $($args[0])."
    }
}

<#
.SYNOPSIS
Returns the current HTTP origin of the isolated application after Docker publishes its port.
#>
function Get-TestOrigin {
    $address = Invoke-TestCompose port app 8080
    if ($address -notmatch '^127\.0\.0\.1:[1-9][0-9]*$') {
        throw 'Docker Compose did not publish a loopback port for the test application.'
    }

    [uri]"http://$address/"
}

<#
.SYNOPSIS
Reads product summaries through the public HTTP operation.
#>
function Get-Products {
    $uri = [uri]::new((Get-TestOrigin), 'api/v1/products')
    $catalog = Invoke-RestMethod -Uri $uri -TimeoutSec 10 `
        -MaximumRedirection 0 -SkipHttpErrorCheck -StatusCodeVariable status -ResponseHeadersVariable headers
    Write-MarketplaceHttpEvidence 'migration' $uri $status ($headers['Content-Type'] -join ',') @{ total = $catalog.total }
    if ($status -ne 200 -or ($headers['Content-Type'] -join ',') -notmatch '^application/json(?:\s*;|$)') {
        throw 'Expected HTTP 200 and application/json from the product list.'
    }
    $catalog
}

<#
.SYNOPSIS
Verifies D1-01 through the successful startup endpoint after migrations.
#>
function Test-StartupHealth {
    # Confirm that Compose waited for application readiness before HTTP requests.
    $app = Invoke-TestCompose ps --format json app | ConvertFrom-Json
    if ($app.Health -cne 'healthy') {
        throw 'Expected Compose to report the application as healthy.'
    }

    # Read the health response immediately after Compose returns.
    $uri = [uri]::new((Get-TestOrigin), 'healthz')
    $health = Invoke-RestMethod -Uri $uri -TimeoutSec 5 `
        -MaximumRedirection 0 -SkipHttpErrorCheck -StatusCodeVariable status -ResponseHeadersVariable headers
    Write-MarketplaceHttpEvidence 'migration' $uri $status ($headers['Content-Type'] -join ',') @{ expectedStatus = ($health.status -ceq 'ok') }

    # Require the contract's exact status and startup signal.
    if ($status -ne 200 -or $health.status -cne 'ok') {
        throw 'Expected HTTP 200 and status ok from the startup endpoint.'
    }
}

<#
.SYNOPSIS
Verifies D1-01 when the application starts against an empty database.
#>
function Test-EmptyCatalogAfterStartup {
    # Read the product list before loading the test fixture.
    $catalog = Get-Products

    # Verify the shape and count of an empty catalog response.
    if ($catalog.total -ne 0 -or $catalog.items -isnot [array] -or $catalog.items.Count -ne 0) {
        throw 'Expected an empty catalog array.'
    }
}

<#
.SYNOPSIS
Verifies D1-01 by comparing an API response to the seeded control product.
#>
function Get-VerifiedControlProduct {
    # Read the catalog returned by the Go process.
    $catalog = Get-Products

    # Check fields supplied by PostgreSQL and capture the assigned product ID.
    if ($catalog.total -ne 1 -or $catalog.items.Count -ne 1) {
        throw 'Expected one product in the catalog.'
    }
    $product = $catalog.items[0]
    if ($product.id -le 0 -or $product.slug -cne 'crystal-harbor' -or
        $product.title -cne 'Crystal Harbor' -or $product.platform -cne 'Steam' -or
        $product.region -cne 'EU') {
        throw 'The API did not return the control product.'
    }
    $product
}

<#
.SYNOPSIS
Verifies D1-01 by restarting the application and checking the same stored row.
.PARAMETER ProductId
Database ID read before reapplying startup migrations.
#>
function Test-ProductSurvivesRecreation {
    param([long]$ProductId)

    # Recreate PostgreSQL and Go while retaining the isolated database volume.
    Invoke-TestCompose up -d --force-recreate --wait --wait-timeout 60
    Test-StartupHealth
    $product = Get-VerifiedControlProduct

    # Confirm that startup migrated the existing database without replacing the row.
    if ($product.id -ne $ProductId) {
        throw 'The control product ID changed after recreation.'
    }
}

<#
.SYNOPSIS
Verifies the catalog contract when PostgreSQL is temporarily unavailable.
#>
function Test-CatalogReportsUnavailableDatabase {
    # Stop PostgreSQL in the isolated project and read the API response.
    Invoke-TestCompose stop db
    $uri = [uri]::new((Get-TestOrigin), 'api/v1/products')
    $body = Invoke-RestMethod -Uri $uri -TimeoutSec 10 `
        -SkipHttpErrorCheck -StatusCodeVariable status -ResponseHeadersVariable headers
    Write-MarketplaceHttpEvidence 'migration' $uri $status ($headers['Content-Type'] -join ',') @{ expectedError = ($body.code -ceq 'catalog_unavailable') }

    # Require the public error code and message without database details.
    if ($status -ne 503 -or $body.code -cne 'catalog_unavailable' -or
        $body.message -cne 'The catalog is temporarily unavailable.') {
        throw 'Expected a safe 503 response while PostgreSQL is stopped.'
    }
}

Push-Location (Split-Path -Parent $PSScriptRoot)
$previousPassword = $env:MARKETPLACE_DB_PASSWORD
$previousPort = $env:MARKETPLACE_HOST_PORT
$env:MARKETPLACE_DB_PASSWORD = [Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
$env:MARKETPLACE_HOST_PORT = [string]$Port
try {
    # Start a new database and let the application apply its migrations.
    Invoke-TestCompose up --build --wait --wait-timeout 60
    Test-StartupHealth
    Test-EmptyCatalogAfterStartup

    # Add the known fixture through PostgreSQL and read it through the API.
    Get-Content -Raw -LiteralPath 'tests/fixtures/control-product.sql' |
        docker compose -f compose.yaml -p $project exec -T db psql -v ON_ERROR_STOP=1 -U marketplace -d marketplace
    if ($LASTEXITCODE -ne 0) {
        throw 'Failed to insert the control product fixture.'
    }
    $product = Get-VerifiedControlProduct
    Test-ProductSurvivesRecreation -ProductId $product.id
    Test-CatalogReportsUnavailableDatabase
    $product | ConvertTo-Json -Compress
    Write-Output 'Catalog integration checks passed.'
} finally {
    try {
        # Remove only the test project and its disposable database volume.
        Invoke-TestCompose down --volumes
    } finally {
        $env:MARKETPLACE_DB_PASSWORD = $previousPassword
        $env:MARKETPLACE_HOST_PORT = $previousPort
        Pop-Location
    }
}
