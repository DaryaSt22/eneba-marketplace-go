# Eneba Marketplace Demo

The marketplace runs a React and TypeScript frontend and a Go API with PostgreSQL 18. Go connects to the database and applies pending migrations before serving requests.

## Run on Windows

Open PowerShell in this directory with Docker Desktop running in Linux container mode.

```powershell
if (-not (Test-Path -LiteralPath '.env')) {
    Copy-Item -LiteralPath '.env.example' -Destination '.env'
}
```

On first setup, set `MARKETPLACE_DB_PASSWORD` in `.env` to a password for the local Compose database. The default host port is `8081`. The application listens on port `8080` inside its container. Set `MARKETPLACE_HOST_PORT` in `.env` to use another host port.

Save database exports in `dumps/` and local diagnostics in `diagnostics/`. These directories, local `.env` files, and generated test reports are excluded from Git and the Docker build context. SQL migrations and test fixtures are kept with the source.

```powershell
docker compose config --quiet
docker compose up --build --wait
$appAddress = docker compose port app 8080
if ($LASTEXITCODE -ne 0 -or -not $appAddress) {
    throw 'The Compose application port is unavailable.'
}
$baseUrl = "http://$appAddress"
$baseUrl
```

Compose waits for PostgreSQL and for `/healthz` to return HTTP `200` after Go applies its startup migrations. Open the printed address in your browser. Use the same PowerShell session for the checks below so they use the published port selected by `MARKETPLACE_HOST_PORT`.

## Develop the frontend

With Compose running, start Vite in this directory using PowerShell with Node.js 24 available:

```powershell
npm.cmd --prefix web ci
npm.cmd --prefix web run dev
```

Open the address printed by Vite. Its `/api` proxy uses `MARKETPLACE_HOST_PORT` from the process environment or this directory's `.env`, defaulting to `8081`.

## Read the control product

Load the control product into the local Compose database and request the catalog:

```powershell
Get-Content -Raw ./tests/fixtures/control-product.sql |
    docker compose exec -T db psql -v ON_ERROR_STOP=1 -U marketplace -d marketplace
Invoke-RestMethod "$baseUrl/api/v1/products" | ConvertTo-Json -Depth 4
```

The response contains `Crystal Harbor` with platform `Steam` and region `EU`. Repeating the insert preserves the existing row. The catalog screen reads the same data from the API on the same origin. The [OpenAPI contract](api/openapi.yaml) describes the product list and the `/healthz` startup check.

With the control product loaded, run the local Postman collection to check the [saved catalog request](postman/collections/marketplace/list-products.request.yaml):

```powershell
postman collection run ./postman/collections/marketplace --env-var "baseUrl=$baseUrl" --no-report-events
```

## Load the demo catalog

With Compose running, load the six demo products, seller offers, demo keys, and homepage selection:

```powershell
docker compose run --rm app seed-demo
Invoke-RestMethod "$baseUrl/api/v1/products?q=CRYSTAL" | ConvertTo-Json -Depth 4
Invoke-RestMethod "$baseUrl/api/v1/products/crystal-harbor" | ConvertTo-Json -Depth 4
Invoke-RestMethod "$baseUrl/api/v1/home/bestsellers" | ConvertTo-Json -Depth 4
```

Running the seed again preserves existing products, offers, and issued keys. When using the [OpenAPI contract](api/openapi.yaml) with local tools, set its `port` server variable to the port in `$baseUrl`.

## Verify the marketplace

From a clean checkout, run the full verification with Docker Compose, PowerShell 7.2+, and Python 3 available:

```powershell
pwsh -NoProfile -File ./tests/verify.ps1
```

The command builds the application, starts an isolated PostgreSQL volume on a Compose-assigned app port, and loads the demo catalog. It runs the scaffold, Go and cart unit tests, PostgreSQL-backed API and migration tests, and Chromium checks. With the Postman CLI installed, it also validates OpenAPI and runs the saved catalog assertion. Each run removes its temporary containers and volumes.

The [GitHub Actions workflow](../.github/workflows/marketplace-verify.yml) runs `build` on Ubuntu 24.04 for pushes and pull requests. `lint` and `checkstyle` run after `build`, and `verify` starts after both pass. `coverage` checks the counters from the successful test run. The verification script supplies the temporary Compose settings for the checkout.

Each local run prints its output directory under `diagnostics/`. Open the Awesome and Dashboard views under `allure-report/`. The `test-diagnostics.zip` archive contains the sanitized console log and HTTP evidence. GitHub Actions saves the two outputs as `allure-report` and `test-diagnostics` artifacts after passing or failing tests.

### Measure coverage

Run the following from `marketplace/` with Docker Compose, PowerShell and Python. Choose new output directories for each run.

```powershell
pwsh -NoProfile -File ./tests/verify.ps1 -Coverage -ReportDirectory ./diagnostics/coverage-run
pwsh -NoProfile -File ./tests/coverage.ps1 -InputDirectory ./diagnostics/coverage-run/coverage-input -ReportDirectory ./diagnostics/coverage-report
```

The Go line report combines unit and integration test counters. A separate Docker pass runs the Go unit and PostgreSQL API suites with branch probes attached to a test copy of the server. The probes track runtime outcomes of `if`, conditional `for`, short-circuit operators, `range` iteration and exhaustion, and `switch`, type switch and `select` destinations. Compile-time constant conditions have no runtime branch. The instrumenter fails on labeled jumps and fallthrough so they cannot silently distort the report.

Istanbul combines the TypeScript unit and Chromium snapshots and includes application files the tests never import. All four metrics require 100% in [thresholds.json](tests/coverage/thresholds.json). Missing or invalid coverage input or a result below any floor fails CI. The `coverage-report` artifact and local report directory include `go.html`, `go-branches.md`, `go-branches.json`, `web/index.html` and `summary.md`.

On pull requests from this repository, **Files changed** marks added and edited executable Go and TypeScript lines as covered, partially covered, or uncovered. Tests and reports use the pull request head to match the line numbers. **Coverage on changed lines** in **Checks** summarizes the diff and links to the full report. Fork pull requests receive the coverage report and the four threshold checks.

### Check style and lint before pushing

Enable the hook once per clone. With Docker Desktop running, execute this from the repository root:

```powershell
git config --local core.hooksPath marketplace/git-hooks
```

This setting is shared by the clone's linked worktrees. If the clone already uses a custom hooks directory, integrate `marketplace/git-hooks/pre-push` with the existing pre-push hook. The hook runs the Docker style and lint checks on each outgoing commit. A failed check rejects the push.

To check the current working tree from the repository root, run the same commands used by CI. Use Git Bash on Windows:

```sh
sh marketplace/tests/checkstyle.sh
sh marketplace/tests/lint.sh
```

`checkstyle` enforces Go formatting with `gofmt` and import grouping with `gci`. The web check uses Prettier and the TypeScript naming rules in `web/eslint.style.config.mjs`. `lint` runs ESLint, TypeScript type checking, and `golangci-lint`.

### Run the checks separately

```powershell
$port = ([uri]$baseUrl).Port
pwsh -NoProfile -File ./tests/check-scaffold.ps1 -Port $port
Invoke-RestMethod "$baseUrl/healthz"
docker compose exec -T db psql -U marketplace -d marketplace -Atc 'SELECT 1'
```

The scaffold script checks the page and its built JavaScript asset. The health request checks the running Go application, and the PostgreSQL check should print `1`. The release image build compiles the Go application and bundles the storefront.

Run the integration check with `pwsh -NoProfile -File ./tests/check-catalog.ps1`. It uses a separate Compose project and database volume on port `8082` by default. Pass `-Port 0` to let Docker assign the port, or pass another free port explicitly. It checks HTTP `200` from `/healthz`, an empty catalog, and the JSON control product from `/api/v1/products`. It inserts the fixture after the first startup, confirms the same product after container recreation, and checks the API response when PostgreSQL is stopped.

Run the Stage 2 integration scenarios with `py -3 -B -m unittest discover -s tests -p test_mvp_catalog.py -v`. They use disposable Compose projects with dynamically assigned host ports to check search, product offers, homepage selection, and repeated execution of `seed-demo`.

Run the cart unit tests in the Node image used for the frontend build:

```powershell
$web = (Resolve-Path -LiteralPath 'web').Path
$nodeImage = ((Get-Content -LiteralPath Dockerfile -TotalCount 1) -split ' ')[1]
docker run --rm --mount "type=bind,source=$web,target=/src/web,readonly" --workdir /src/web $nodeImage npm run test:unit
```

With Compose running, seed the demo offers before running the browser checks:

```powershell
docker compose run --rm app seed-demo
docker compose --profile test run --build --rm --no-deps browser-test
```

The Chromium tests cover the Go API through both the built app and Vite, the bestseller selection, a direct product link, and the search-to-cart journey at desktop and mobile widths. The cart saves offer IDs and product references in browser storage and reads current seller details when opened.

Use `docker compose down` to stop the stack. PostgreSQL data stays in the named volume.

## Try a demo purchase

After loading the demo catalog, open Crystal Harbor, choose a seller, and proceed from the cart to Checkout. Create a demo account or sign in. The server confirms the price and available stock before the simulated payment. The order page lets you reveal the purchased demo key. Use Orders to open it again after signing out and signing in.

The demo does not accept payment details. Orders and sessions are stored in PostgreSQL. If a checkout response is interrupted, retry the same confirmation to recover the existing order without issuing another key.

## Render packaging

Set the repository root to the directory containing this `Dockerfile` and select the Docker runtime on Render. The image serves the frontend on the port supplied through `PORT`. Set `DATABASE_URL` to a direct external PostgreSQL connection with TLS so the migration runner can hold its session lock. Configure `/healthz` as the startup check. The application uses Render's `RENDER_EXTERNAL_URL` to enable Secure session cookies behind the HTTPS proxy. On another HTTPS host, set `MARKETPLACE_PUBLIC_ORIGIN` to the canonical public origin.

### Seed the hosted demo database

In a fresh local PowerShell session, open `marketplace/` from the revision you deploy to Render. Build the image locally and, when prompted, enter the direct TLS connection string for the dedicated Neon demo database. Shell access and one-off jobs on Render require a paid plan. [Render Free limits](https://render.com/docs/free)

```powershell
docker build --tag marketplace-demo .
if ($LASTEXITCODE -ne 0) { throw 'Could not build the demo image.' }

$env:DATABASE_URL = Read-Host -MaskInput 'Direct TLS connection string for the Neon demo database'
try {
    docker run --rm --env DATABASE_URL marketplace-demo seed-demo
    if ($LASTEXITCODE -ne 0) { throw 'Could not seed the demo database.' }
} finally {
    Remove-Item Env:DATABASE_URL
}
```

`seed-demo` applies pending migrations and adds the demo catalog. You can run it again without resetting existing orders or reissuing keys.
