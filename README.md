# KeyHarbor

KeyHarbor is a demo marketplace for digital game keys built with Go, React with TypeScript, and PostgreSQL. Browse the catalog, compare seller offers, and use simulated checkout to receive a demo key. Signed-in buyers can reopen their orders from their account history.

## Run locally

Start Docker Desktop and configure the local PostgreSQL password in `marketplace/.env` using the [Windows setup guide](marketplace/README.md#run-on-windows). Then run these commands from the repository root.

```powershell
cd marketplace
docker compose up --build --wait
docker compose run --rm app seed-demo
docker compose port app 8080
```

Open the address printed by Docker Compose in your browser. The default address is `http://127.0.0.1:8081/`. Start with Crystal Harbor to compare two sellers and [try a demo purchase](marketplace/README.md#try-a-demo-purchase).

## Verification

From `marketplace/`, run the Docker Compose verification suite with PowerShell 7 and Python 3 available.

```powershell
pwsh -NoProfile -File ./tests/verify.ps1
```

GitHub Actions runs the same suite and saves the `allure-report` and `test-diagnostics` artifacts. [Workflow configuration](.github/workflows/marketplace-verify.yml)

## Project documentation

- [Application setup and Render packaging](marketplace/README.md)
- [OpenAPI contract](marketplace/api/openapi.yaml)
- [Implementation plan](docs/eneba/implementation-plan.md)
