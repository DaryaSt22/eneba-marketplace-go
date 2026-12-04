"""Provide isolated purchase fixtures and a privacy-safe marketplace API client."""

import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from http.cookiejar import CookieJar
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, Request, build_opener

from catalog_reporting import catalog_step
from fixtures.catalog_mvp import MARKETPLACE, CatalogFixture


@dataclass(frozen=True)
class PurchaseResponse:
    """Expose the observable response fields used by purchase scenarios."""

    status: int
    media_type: str
    body: dict | None
    cache_control: str | None = None


class PurchaseApi:
    """Wrap authentication, quoting, checkout, and order HTTP operations."""

    def __init__(self, origin: str):
        """Bind a new cookie-backed browser session to origin."""
        self.origin = origin
        self.cookies = CookieJar()
        self.opener = build_opener(HTTPCookieProcessor(self.cookies))

    def register(self, email: str, password: str, *, origin: str | None = None) -> PurchaseResponse:
        """Create an account and retain its server session cookie."""
        return self._request(
            "Register an account", "POST", "/api/v1/auth/register",
            {"email": email, "password": password}, origin=origin,
        )

    def login(self, email: str, password: str) -> PurchaseResponse:
        """Authenticate an existing account in this browser session."""
        return self._request(
            "Sign in", "POST", "/api/v1/auth/login", {"email": email, "password": password}
        )

    def logout(self) -> PurchaseResponse:
        """Invalidate the active server session."""
        return self._request("Sign out", "POST", "/api/v1/auth/logout")

    def me(self) -> PurchaseResponse:
        """Read the account attached to the active session."""
        return self._request("Read the signed-in account", "GET", "/api/v1/auth/me")

    def quote(self, items: list[dict]) -> PurchaseResponse:
        """Ask the server to price the selected offer lines."""
        return self._request("Quote the cart", "POST", "/api/v1/cart/quote", {"items": items})

    def checkout(
        self, items: list[dict], idempotency_key: str, *, payment: str = "success"
    ) -> PurchaseResponse:
        """Submit a simulated payment with a stable idempotency key."""
        return self._request(
            "Complete checkout", "POST", "/api/v1/checkout",
            {"items": items, "payment": payment},
            headers={"Idempotency-Key": idempotency_key},
        )

    def list_orders(self) -> PurchaseResponse:
        """Read summaries owned by the active account."""
        return self._request("List order history", "GET", "/api/v1/orders")

    def get_order(self, order_id: int) -> PurchaseResponse:
        """Read one owned order and its issued demo keys."""
        return self._request("Open an order", "GET", f"/api/v1/orders/{order_id}")

    def has_session_cookie(self) -> bool:
        """Report whether the expected opaque session cookie is retained."""
        return any(
            cookie.name == "marketplace_session" and bool(cookie.value)
            for cookie in self.cookies
        )

    def _request(
        self,
        operation: str,
        method: str,
        path: str,
        payload: dict | None = None,
        *,
        headers: dict[str, str] | None = None,
        origin: str | None = None,
    ) -> PurchaseResponse:
        """Send one bounded request while logging only allowlisted response facts."""
        route = _route_template(path)
        with catalog_step(operation, route) as exchange:
            request_headers = {"Accept": "application/json", **(headers or {})}
            data = None
            if payload is not None:
                data = json.dumps(payload).encode("utf-8")
                request_headers["Content-Type"] = "application/json"
            if method != "GET":
                request_headers["Origin"] = origin if origin is not None else self.origin
            request = Request(self.origin + path, data=data, method=method, headers=request_headers)
            if exchange is not None:
                exchange["request"] = {"method": method, "path": route}
            try:
                response = self.opener.open(request, timeout=10)
            except HTTPError as error:
                response = error
            with response:
                media_type = response.headers.get_content_type()
                raw = response.read()
                body = json.loads(raw) if raw and media_type in {
                    "application/json", "application/problem+json"
                } else None
                if exchange is not None:
                    exchange["response"] = {
                        "status": response.status,
                        "contentType": media_type,
                        "summary": _summarize_response(body),
                    }
                return PurchaseResponse(
                    response.status, media_type, body, response.headers.get("Cache-Control")
                )


def _route_template(path: str) -> str:
    """Remove an order identifier before persisting a diagnostic route."""
    if path.startswith("/api/v1/orders/"):
        return "/api/v1/orders/{id}"
    return path


def _summarize_response(body: object) -> dict:
    """Retain counts and public error codes without credentials or demo keys."""
    if not isinstance(body, dict):
        return {}
    summary = {}
    if isinstance(body.get("items"), list):
        summary["itemCount"] = len(body["items"])
    if type(body.get("totalCents")) is int:
        summary["totalCents"] = body["totalCents"]
    if body.get("currency") == "EUR":
        summary["currency"] = "EUR"
    if body.get("code") in {
        "sign_in_required", "account_exists", "invalid_credentials", "invalid_request",
        "forbidden_origin", "idempotency_conflict", "price_changed", "offer_unavailable",
        "payment_declined", "order_not_found",
    }:
        summary["code"] = body["code"]
    return summary


class PurchaseFixture(CatalogFixture):
    """Extend the disposable catalog fixture with purchase test operations."""

    def start_purchase(self) -> PurchaseApi:
        """Start the application and return a fresh cookie-backed session."""
        return PurchaseApi(self.start().origin)

    def new_session(self, api: PurchaseApi) -> PurchaseApi:
        """Create another independent browser session against the same application."""
        return PurchaseApi(api.origin)

    def offer(self, product_slug: str, seller_name: str | None = None) -> dict:
        """Read a stable offer identifier, price, and available key count."""
        seller_filter = (
            "" if seller_name is None else "AND seller.name = " + _sql_literal(seller_name)
        )
        result = self._sql(f"""
            SELECT jsonb_build_object(
                'id', offer.id,
                'priceCents', offer.price_cents,
                'availableKeys', count(key.id)
            )
            FROM offers AS offer
            JOIN products AS product ON product.id = offer.product_id
            JOIN sellers AS seller ON seller.id = offer.seller_id
            LEFT JOIN digital_keys AS key ON key.offer_id = offer.id AND key.issued_at IS NULL
            WHERE product.slug = {_sql_literal(product_slug)} {seller_filter}
            GROUP BY offer.id
            ORDER BY offer.id
            LIMIT 1;
        """)
        return json.loads(result)

    def set_offer_price(self, offer_id: int, price_cents: int) -> None:
        """Change one current price to exercise stale quote handling."""
        self._sql(f"UPDATE offers SET price_cents = {price_cents} WHERE id = {int(offer_id)};")

    def keep_available_keys(self, offer_id: int, count: int) -> None:
        """Keep at most count unissued keys for one offer."""
        self._sql(f"""
            DELETE FROM digital_keys
            WHERE offer_id = {int(offer_id)} AND issued_at IS NULL
              AND id NOT IN (
                SELECT id FROM digital_keys
                WHERE offer_id = {int(offer_id)} AND issued_at IS NULL
                ORDER BY id LIMIT {int(count)}
              );
        """)

    def available_key_count(self, offer_id: int) -> int:
        """Count remaining keys without reading their secret values."""
        return int(self._sql(f"""
            SELECT count(*) FROM digital_keys
            WHERE offer_id = {int(offer_id)} AND issued_at IS NULL;
        """).strip())

    def permits_purchase_downgrade(self) -> bool:
        """Probe migration rollback in a transaction without dropping test data."""
        migration = MARKETPLACE / "server/migrations/00003_create_accounts_and_orders.sql"
        _, _, down = migration.read_text(encoding="utf-8").partition("-- +goose Down")
        if not down.strip():
            raise RuntimeError("The purchase migration has no Down section.")
        try:
            self._sql(f"BEGIN;\n{down}\nROLLBACK;")
        except RuntimeError as error:
            if "Purchase schema downgrade would discard account or order data" in str(error):
                return False
            raise
        return True

    @staticmethod
    def submit_together(
        requests: list[tuple[PurchaseApi, list[dict], str]],
    ) -> list[PurchaseResponse]:
        """Start competing checkout calls together and return both outcomes."""
        with ThreadPoolExecutor(max_workers=len(requests)) as executor:
            futures = [executor.submit(api.checkout, items, key) for api, items, key in requests]
            return [future.result(timeout=15) for future in futures]


def _sql_literal(value: str) -> str:
    """Quote a fixed fixture value for a PostgreSQL statement."""
    return "'" + value.replace("'", "''") + "'"
