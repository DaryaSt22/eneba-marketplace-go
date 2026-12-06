"""Provide disposable PostgreSQL fixtures and the public catalog client."""

import json
import os
import secrets
import subprocess
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

from catalog_reporting import catalog_step


MARKETPLACE = Path(__file__).resolve().parents[2]
PRODUCTS_ROUTE = "/api/v1/products"


@dataclass(frozen=True)
class CatalogResponse:
    """Expose the response status, media type, and JSON body to a scenario."""

    status: int
    media_type: str
    body: dict | None


class CatalogApi:
    """Wrap the marketplace HTTP operations used by catalog scenarios."""

    def __init__(self, address: str):
        """Bind requests to the published address of the fixture application."""
        self.origin = f"http://{address}"

    def list_products(self, **filters: str | int) -> CatalogResponse:
        """Read the product list with optional query filters."""
        path = f"{PRODUCTS_ROUTE}?{urlencode(filters)}" if filters else PRODUCTS_ROUTE
        return self._get("List catalog products", PRODUCTS_ROUTE, path=path)

    def search_products(self, title: str) -> CatalogResponse:
        """Search product titles for the supplied substring."""
        return self._get(
            "Search catalog products", PRODUCTS_ROUTE, path=f"{PRODUCTS_ROUTE}?{urlencode({'q': title})}",
        )

    def get_product(self, slug: str) -> CatalogResponse:
        """Read the product card identified by slug."""
        return self._get(
            "Open a product", "/api/v1/products/{slug}", path=f"{PRODUCTS_ROUTE}/{quote(slug, safe='')}",
        )

    def get_homepage_banner(self) -> CatalogResponse:
        """Read the active homepage campaign."""
        return self._get("Read the homepage banner", "/api/v1/home/banner")

    def list_homepage_deals(self) -> CatalogResponse:
        """Read the homepage promotion selection."""
        return self._get("Read homepage deals", "/api/v1/home/deals")

    def list_bestsellers(self) -> CatalogResponse:
        """Read the homepage bestseller selection."""
        return self._get("List homepage bestsellers", "/api/v1/home/bestsellers")

    def _get(self, operation: str, route: str, *, path: str | None = None) -> CatalogResponse:
        """Send a bounded GET and record its fixed route and safe response fields."""
        with catalog_step(operation, route) as exchange:
            request = Request(self.origin + (path or route), headers={"Accept": "application/json"})
            try:
                response = urlopen(request, timeout=10)
            except HTTPError as error:
                response = error
            with response:
                # Keep the received metadata even if decoding the response fails.
                media_type = response.headers.get_content_type()
                metadata = {"status": response.status, "contentType": _safe_media_type(media_type)}
                if exchange is not None:
                    exchange["response"] = metadata
                body = json.load(response) if media_type == "application/json" else None
                if exchange is not None and body is not None:
                    metadata["body"] = _summarize_body(body)
                return CatalogResponse(response.status, media_type, body)


def _safe_media_type(media_type: str) -> str:
    """Keep the catalog's known content types without retaining arbitrary header values."""
    if media_type in {"application/json", "application/problem+json", "text/plain", "text/html"}:
        return media_type
    return "other"


def _summarize_body(body: object) -> dict:
    """Extract public catalog counts and known error codes without retaining raw body text."""
    if not isinstance(body, dict):
        return {"shape": type(body).__name__}

    summary = {}
    for field in ("total", "minPriceCents"):
        if type(body.get(field)) is int:
            summary[field] = body[field]
    for field, summary_field in (("items", "itemCount"), ("offers", "offerCount")):
        if isinstance(body.get(field), list):
            summary[summary_field] = len(body[field])
    if body.get("code") in ("product_not_found", "catalog_unavailable", "invalid_catalog_filters"):
        summary["code"] = body["code"]
    return summary


class CatalogFixture:
    """Own a private Compose project, its database, and its temporary app port."""

    def __init__(self):
        """Choose a unique project, database password, and dynamic host port."""
        self.project = f"eneba-mvp-test-{secrets.token_hex(4)}"
        self.environment = {
            **os.environ,
            "MARKETPLACE_DB_PASSWORD": secrets.token_hex(24),
            "MARKETPLACE_HOST_PORT": "0",
        }
        self.environment.pop("COMPOSE_PROFILES", None)

    def start(self) -> CatalogApi:
        """Start the application and return a client after startup migrations."""
        self._compose("up", "--build", "--wait", "--wait-timeout", "60", timeout=240)
        address = self._compose("port", "app", "8080")
        return CatalogApi(address.strip())

    def close(self) -> None:
        """Remove the fixture project and its disposable database volume."""
        self._compose("down", "--volumes", "--remove-orphans")

    def run_app_with(self, env: str, *command: str) -> str:
        """Run an isolated app command with one overridden setting."""
        return self._compose(
            "run", "--rm", "--no-deps", "-T", "--env", env, "app", *command, timeout=30,
        )

    def create_invalid_migration_schema(self) -> None:
        """Prepare a separate schema with an incompatible migration ledger."""
        self._sql("""
            CREATE SCHEMA broken_migration_fixture;
            CREATE TABLE broken_migration_fixture.goose_db_version (unexpected boolean);
        """)

    def load_search_products(self) -> None:
        """Insert one matching and one unrelated product into the fixture database."""
        control_product = MARKETPLACE / "tests" / "fixtures" / "control-product.sql"
        self._sql(control_product.read_text(encoding="utf-8"))
        self._sql("""
            INSERT INTO products (slug, title, description, platform, region)
            VALUES ('lunar-circuit', 'Lunar Circuit', 'A fictional racing game.', 'GOG', 'NA');
        """)

    @catalog_step("Seed the demo catalog")
    def seed_demo(self) -> str | None:
        """Run the public demo command and return a diagnostic if it cannot complete."""
        container = f"{self.project}-seed"
        try:
            # Start detached so the wait can be interrupted on Windows.
            self._compose(
                "run", "--detach", "--no-deps", "--name", container, "app", "seed-demo",
                timeout=30,
            )
        except RuntimeError as error:
            return str(error)

        # Bound the CLI operation and remove the one-off container after it finishes.
        try:
            exit_code = self._docker("container", "wait", container, timeout=12).strip()
            return None if exit_code == "0" else f"seed-demo exited with code {exit_code}."
        except subprocess.TimeoutExpired:
            return "seed-demo did not exit within 12 seconds."
        finally:
            self._docker("container", "rm", "--force", container, timeout=20)

    @catalog_step("Read the configured bestseller selection")
    def bestseller_cards(self) -> list[dict]:
        """Read the configured card content and order directly from PostgreSQL."""
        return json.loads(self._sql("""
            SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'id', products.id,
                'slug', products.slug,
                'title', products.title,
                'platform', products.platform,
                'region', products.region
            ) ORDER BY featured_products.position), '[]'::jsonb)
            FROM featured_products
            JOIN products ON products.id = featured_products.product_id;
        """))

    @contextmanager
    def move_first_bestseller_to_end(self) -> Iterator[None]:
        """Change the configured order until the scenario finishes reading it."""
        with catalog_step("Move the first bestseller to the end"):
            first_card = self._sql("""
                WITH first AS (
                    SELECT product_id, position FROM featured_products ORDER BY position LIMIT 1
                )
                UPDATE featured_products AS featured
                SET position = (SELECT max(position) + 1 FROM featured_products)
                FROM first
                WHERE featured.product_id = first.product_id
                RETURNING first.product_id, first.position;
            """)
            product_id, previous_position = map(int, first_card.strip().split("|"))
        try:
            yield
        finally:
            with catalog_step("Restore the original bestseller order"):
                self._sql(f"""
                    UPDATE featured_products SET position = {previous_position}
                    WHERE product_id = {product_id};
                """)

    @catalog_step("Read the demo catalog snapshot")
    def seed_snapshot(self) -> dict:
        """Record stable demo IDs, bestseller positions, and key data."""
        return json.loads(self._sql("""
            SELECT jsonb_build_object(
                'products', (SELECT jsonb_agg(id ORDER BY id) FROM products),
                'sellers', (SELECT jsonb_agg(id ORDER BY id) FROM sellers),
                'offers', (SELECT jsonb_agg(id ORDER BY id) FROM offers),
                'bestsellers', (
                    SELECT jsonb_object_agg(position, product_id) FROM featured_products
                ),
                'keys', (
                    SELECT jsonb_agg(key_data ORDER BY key_data)
                    FROM (
                        SELECT to_jsonb(digital_keys) - 'created_at' - 'updated_at' AS key_data
                        FROM digital_keys
                    ) AS keys
                )
            );
        """))

    @catalog_step("Issue one demo key")
    def issue_first_demo_key(self) -> None:
        """Record one issued key before retrying the seed."""
        key_id = self._sql("""
            UPDATE digital_keys
            SET issued_at = CURRENT_TIMESTAMP
            WHERE id = (SELECT min(id) FROM digital_keys WHERE issued_at IS NULL)
            RETURNING id;
        """)
        if not key_id.strip():
            raise RuntimeError("The first demo seed created no available keys.")

    def _sql(self, statement: str) -> str:
        """Execute fixture SQL through the private PostgreSQL container."""
        return self._compose(
            "exec", "-T", "db", "psql", "-X", "-v", "ON_ERROR_STOP=1",
            "-U", "marketplace", "-d", "marketplace", "-Aqt", input_text=statement,
        )

    def _compose(self, *args: str, input_text: str | None = None, timeout: int = 60) -> str:
        """Run a bounded Compose command scoped to the fixture project."""
        files = ["-f", "compose.yaml"]
        if self.environment.get("MARKETPLACE_COVERAGE_DIRECTORY"):
            files.extend(["-f", "compose.coverage.yaml"])
        return self._docker(
            "compose", *files, "-p", self.project, *args,
            input_text=input_text, timeout=timeout,
        )

    def _docker(self, *args: str, input_text: str | None = None, timeout: int = 60) -> str:
        """Execute Docker against this fixture and return its standard output."""
        result = subprocess.run(
            ["docker", *args],
            cwd=MARKETPLACE, env=self.environment, input=input_text, capture_output=True,
            encoding="utf-8", errors="replace", timeout=timeout,
        )
        if result.returncode:
            detail = (result.stderr or result.stdout).strip()
            raise RuntimeError(f"Docker {' '.join(args)} exited {result.returncode}: {detail[-2200:]}")
        return result.stdout
