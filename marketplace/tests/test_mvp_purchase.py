"""Verify the authenticated MVP purchase flow against isolated PostgreSQL."""

import unittest
from uuid import uuid4

from catalog_reporting import catalog_behavior
from fixtures.purchase_mvp import PurchaseApi, PurchaseFixture, PurchaseResponse


PASSWORD = "Mvp-Passphrase-42!"


class PurchaseAssertions(unittest.TestCase):
    """Provide safe assertions shared by EN-05, EN-06, and EN-11 scenarios."""

    def json_body(self, response: PurchaseResponse, status: int) -> dict:
        """Require one JSON object without printing credentials or key values."""
        self.assertEqual(response.status, status)
        self.assertIn(response.media_type, {"application/json", "application/problem+json"})
        self.assertIsInstance(response.body, dict)
        return response.body

    def assert_error(self, response: PurchaseResponse, status: int, code: str) -> None:
        """Require a stable safe error without comparing its free-form message."""
        body = self.json_body(response, status)
        self.assertEqual(body.get("code"), code)
        self.assertTrue(isinstance(body.get("message"), str) and bool(body["message"].strip()))

    def register(self, api: PurchaseApi, label: str) -> dict:
        """Create a unique account without exposing its password in diagnostics."""
        email = f"{label}-{uuid4().hex[:12]}@example.test"
        account = self.json_body(api.register(email, PASSWORD), 201)
        self.assertEqual(account["email"], email)
        self.assertIs(type(account["id"]), int)
        self.assertTrue(api.has_session_cookie())
        return account

    def checkout_item(self, offer: dict) -> dict:
        """Build the one-unit line confirmed by the buyer."""
        return {"offerId": offer["id"], "quantity": 1, "priceCents": offer["priceCents"]}


class AuthenticationTests(PurchaseAssertions):
    """Verify EN-06 registration, login, logout, session, and origin rules."""

    @classmethod
    def setUpClass(cls) -> None:
        """Start one clean database for independent authentication scenarios."""
        cls.fixture = PurchaseFixture()
        cls.addClassCleanup(cls.fixture.close)
        cls.api = cls.fixture.start_purchase()

    def setUp(self) -> None:
        """Give every scenario an independent cookie jar."""
        self.browser = self.fixture.new_session(self.api)

    @catalog_behavior("Authentication", "Register an account")
    def test_registration_signs_in_and_rejects_duplicate_email(self) -> None:
        """Verify EN-06 account creation, session creation, and unique email handling."""
        # Register a new buyer and read the account through its server session.
        email = f"registered-{uuid4().hex[:12]}@example.test"
        account = self.json_body(self.browser.register(email, PASSWORD), 201)
        current = self.json_body(self.browser.me(), 200)

        # The same email must not create another account or replace the session.
        duplicate = self.fixture.new_session(self.api).register(email, PASSWORD)
        self.assertEqual(current, account)
        self.assertTrue(self.browser.has_session_cookie())
        self.assert_error(duplicate, 409, "account_exists")

    @catalog_behavior("Authentication", "Sign in and out")
    def test_logout_invalidates_session_and_login_restores_it(self) -> None:
        """Verify EN-06 logout, protected session reads, and repeat login."""
        # Create an account and invalidate its first session.
        email = f"login-{uuid4().hex[:12]}@example.test"
        self.json_body(self.browser.register(email, PASSWORD), 201)
        self.assertEqual(self.browser.logout().status, 204)
        self.assert_error(self.browser.me(), 401, "sign_in_required")

        # A wrong password fails, while the registered password creates a new session.
        self.assert_error(
            self.browser.login(email, "Wrong-Passphrase-42!"), 401, "invalid_credentials"
        )
        account = self.json_body(self.browser.login(email, PASSWORD), 200)
        self.assertEqual(self.json_body(self.browser.me(), 200), account)
        self.assertTrue(self.browser.has_session_cookie())

    @catalog_behavior("Authentication", "Protect account writes")
    def test_cross_origin_registration_is_rejected(self) -> None:
        """Verify EN-06 origin protection before processing account credentials."""
        # Submit otherwise valid registration data from an unrelated web origin.
        response = self.browser.register(
            f"origin-{uuid4().hex[:12]}@example.test", PASSWORD,
            origin="https://unrelated.example.test",
        )

        # The request must be rejected before creating a session.
        self.assert_error(response, 403, "forbidden_origin")
        self.assertFalse(self.browser.has_session_cookie())


class QuoteTests(PurchaseAssertions):
    """Verify EN-05 server pricing for available and unavailable cart lines."""

    @classmethod
    def setUpClass(cls) -> None:
        """Start and seed a clean catalog for quote scenarios."""
        cls.fixture = PurchaseFixture()
        cls.addClassCleanup(cls.fixture.close)
        cls.api = cls.fixture.start_purchase()
        error = cls.fixture.seed_demo()
        if error:
            raise RuntimeError(error)

    @catalog_behavior("Checkout", "Quote a cart")
    def test_quote_returns_server_prices_and_excludes_unavailable_line_from_total(self) -> None:
        """Verify EN-05 pricing, line metadata, EUR currency, and stock status."""
        # Quote one available offer and the seeded offer with no keys.
        available = self.fixture.offer("crystal-harbor", "Harbor Games")
        unavailable = self.fixture.offer("lunar-circuit")
        quote = self.json_body(self.api.quote([
            {"offerId": available["id"], "quantity": 1},
            {"offerId": unavailable["id"], "quantity": 1},
        ]), 200)

        # Both requested lines remain visible and only the available line contributes to the total.
        self.assertEqual(quote["currency"], "EUR")
        self.assertEqual(quote["totalCents"], available["priceCents"])
        self.assertEqual(
            [line["offerId"] for line in quote["items"]],
            [available["id"], unavailable["id"]],
        )
        self.assertEqual([line["available"] for line in quote["items"]], [True, False])
        expected_fields = {
            "offerId", "quantity", "productSlug", "title", "platform", "region",
            "sellerName", "priceCents", "available",
        }
        for line in quote["items"]:
            self.assertEqual(set(line), expected_fields)

    @catalog_behavior("Checkout", "Validate a cart")
    def test_quote_rejects_quantity_other_than_one(self) -> None:
        """Verify the EN-05 MVP rule that each offer can appear once with quantity one."""
        # Ask the server to quote a quantity outside the MVP contract.
        offer = self.fixture.offer("crystal-harbor", "Harbor Games")
        response = self.api.quote([{"offerId": offer["id"], "quantity": 2}])

        # The invalid cart must not be priced.
        self.assert_error(response, 400, "invalid_request")


class SuccessfulCheckoutTests(PurchaseAssertions):
    """Verify EN-05, EN-06, and EN-11 through a completed owned order."""

    @classmethod
    def setUpClass(cls) -> None:
        """Start and seed a private database for the successful purchase journey."""
        cls.fixture = PurchaseFixture()
        cls.addClassCleanup(cls.fixture.close)
        cls.api = cls.fixture.start_purchase()
        error = cls.fixture.seed_demo()
        if error:
            raise RuntimeError(error)

    @catalog_behavior("Orders", "Complete and reopen a purchase")
    def test_purchase_replays_safely_and_only_owner_can_read_issued_key(self) -> None:
        """Verify the critical MVP journey, idempotency, ownership, and repeat login."""
        # Register a buyer and purchase one key from each Crystal Harbor seller.
        buyer = self.fixture.new_session(self.api)
        account = self.register(buyer, "buyer")
        offer = self.fixture.offer("crystal-harbor", "Harbor Games")
        other_offer = self.fixture.offer("crystal-harbor", "North Shore Keys")
        lines = [self.checkout_item(offer), self.checkout_item(other_offer)]
        idempotency_key = str(uuid4())
        created = self.json_body(buyer.checkout(lines, idempotency_key), 201)
        order_id = created["orderId"]

        # A retry returns the committed order after reordering items or changing live prices.
        self.fixture.set_offer_price(offer["id"], offer["priceCents"] + 100)
        replay = self.json_body(buyer.checkout(list(reversed(lines)), idempotency_key), 200)
        conflict = buyer.checkout([
            {**lines[0], "priceCents": offer["priceCents"] + 100}, lines[1]
        ], idempotency_key)
        self.assertEqual(replay["orderId"], order_id)
        self.assert_error(conflict, 409, "idempotency_conflict")

        # The buyer sees one immutable summary and one distinct key for each offer.
        history_response = buyer.list_orders()
        history = self.json_body(history_response, 200)
        detail_response = buyer.get_order(order_id)
        detail = self.json_body(detail_response, 200)
        self.assertEqual(history_response.cache_control, "no-store")
        self.assertEqual(detail_response.cache_control, "no-store")
        self.assertEqual(len(history["items"]), 1)
        self.assertEqual(history["items"][0]["id"], order_id)
        total = offer["priceCents"] + other_offer["priceCents"]
        self.assertEqual(history["items"][0]["totalCents"], total)
        self.assertEqual(detail["totalCents"], total)
        self.assertEqual(detail["currency"], "EUR")
        self.assertEqual(len(detail["items"]), 2)
        by_offer = {item["offerId"]: item for item in detail["items"]}
        purchased = by_offer[offer["id"]]
        self.assertEqual(
            {field: purchased[field] for field in (
                "offerId", "quantity", "title", "platform", "region", "sellerName", "priceCents"
            )},
            {
                "offerId": offer["id"], "quantity": 1, "title": "Crystal Harbor",
                "platform": "Steam", "region": "EU", "sellerName": "Harbor Games",
                "priceCents": offer["priceCents"],
            },
        )
        purchased_from_other = by_offer[other_offer["id"]]
        self.assertEqual(purchased_from_other["quantity"], 1)
        self.assertEqual(purchased_from_other["sellerName"], "North Shore Keys")
        self.assertEqual(purchased_from_other["priceCents"], other_offer["priceCents"])
        keys = {item.get("key") for item in detail["items"]}
        self.assertTrue(len(keys) == 2 and all(
            isinstance(key, str) and key.startswith("DEMO-") for key in keys
        ))
        for selected in (offer, other_offer):
            self.assertEqual(
                self.fixture.available_key_count(selected["id"]), selected["availableKeys"] - 1
            )

        # Another account and a guest receive no information about the order.
        stranger = self.fixture.new_session(self.api)
        self.register(stranger, "stranger")
        guest = self.fixture.new_session(self.api)
        self.assert_error(stranger.get_order(order_id), 404, "order_not_found")
        self.assert_error(guest.get_order(order_id), 401, "sign_in_required")

        # Signing in again restores the buyer's order and the same issued keys.
        email = account["email"]
        self.assertEqual(buyer.logout().status, 204)
        self.json_body(buyer.login(email, PASSWORD), 200)
        reopened = self.json_body(buyer.get_order(order_id), 200)
        self.assertEqual(reopened["id"], detail["id"])
        self.assertEqual(reopened["totalCents"], detail["totalCents"])
        self.assertTrue({item.get("key") for item in reopened["items"]} == keys)

        # A schema downgrade must not discard the only record of key ownership.
        self.assertFalse(self.fixture.permits_purchase_downgrade())


class CheckoutFailureTests(PurchaseAssertions):
    """Verify EN-11 checkout errors roll back orders and key allocation."""

    @classmethod
    def setUpClass(cls) -> None:
        """Start and seed a database whose offers are split across failure scenarios."""
        cls.fixture = PurchaseFixture()
        cls.addClassCleanup(cls.fixture.close)
        cls.api = cls.fixture.start_purchase()
        error = cls.fixture.seed_demo()
        if error:
            raise RuntimeError(error)

    def setUp(self) -> None:
        """Register a fresh buyer for every rejected checkout."""
        self.buyer = self.fixture.new_session(self.api)
        self.register(self.buyer, "failure")

    @catalog_behavior("Checkout", "Require authentication")
    def test_anonymous_checkout_is_rejected(self) -> None:
        """Verify EN-06 prevents a guest from purchasing an available key."""
        # Submit a current line without a session.
        offer = self.fixture.offer("paper-orbit")
        guest = self.fixture.new_session(self.api)
        response = guest.checkout([self.checkout_item(offer)], str(uuid4()))

        # The key remains available and the guest receives an authentication error.
        self.assert_error(response, 401, "sign_in_required")
        self.assertEqual(self.fixture.available_key_count(offer["id"]), offer["availableKeys"])

    @catalog_behavior("Checkout", "Reject a changed price")
    def test_changed_price_rolls_back_without_order_or_key(self) -> None:
        """Verify EN-11 stale client prices cannot commit any purchase state."""
        # Capture a price and change it before submitting checkout.
        offer = self.fixture.offer("echo-summit")
        self.fixture.set_offer_price(offer["id"], offer["priceCents"] + 100)
        response = self.buyer.checkout([self.checkout_item(offer)], str(uuid4()))

        # The server reports the conflict and preserves all keys and empty history.
        self.assert_error(response, 409, "price_changed")
        self.assertEqual(self.fixture.available_key_count(offer["id"]), offer["availableKeys"])
        self.assertEqual(self.json_body(self.buyer.list_orders(), 200)["items"], [])

    @catalog_behavior("Checkout", "Decline a simulated payment")
    def test_declined_payment_rolls_back_without_order_or_key(self) -> None:
        """Verify EN-05 simulated refusal leaves the cart resources untouched."""
        # Submit a current available line using the visible declined simulation.
        offer = self.fixture.offer("paper-orbit")
        response = self.buyer.checkout(
            [self.checkout_item(offer)], str(uuid4()), payment="declined"
        )

        # No order or key allocation survives the refused transaction.
        self.assert_error(response, 422, "payment_declined")
        self.assertEqual(self.fixture.available_key_count(offer["id"]), offer["availableKeys"])
        self.assertEqual(self.json_body(self.buyer.list_orders(), 200)["items"], [])

    @catalog_behavior("Checkout", "Commit cart atomically")
    def test_unavailable_line_rolls_back_other_cart_lines(self) -> None:
        """Verify EN-11 a multi-line cart commits all key allocations or none."""
        # Remove stock from the higher ID so the lower ID is processed first.
        available, unavailable = sorted(
            [self.fixture.offer("ember-atlas"), self.fixture.offer("paper-orbit")],
            key=lambda offer: offer["id"],
        )
        self.fixture.keep_available_keys(unavailable["id"], 0)
        self.assertGreater(available["availableKeys"], 0)
        response = self.buyer.checkout([
            self.checkout_item(available), self.checkout_item(unavailable)
        ], str(uuid4()))

        # The unavailable line rejects the purchase and the other key remains free.
        self.assert_error(response, 409, "offer_unavailable")
        self.assertEqual(
            self.fixture.available_key_count(available["id"]), available["availableKeys"]
        )
        self.assertEqual(self.json_body(self.buyer.list_orders(), 200)["items"], [])


class CheckoutConcurrencyTests(PurchaseAssertions):
    """Verify EN-11 allocates a last key to exactly one competing buyer."""

    @classmethod
    def setUpClass(cls) -> None:
        """Start and seed the isolated race scenario."""
        cls.fixture = PurchaseFixture()
        cls.addClassCleanup(cls.fixture.close)
        cls.api = cls.fixture.start_purchase()
        error = cls.fixture.seed_demo()
        if error:
            raise RuntimeError(error)

    @catalog_behavior("Checkout", "Allocate the last key once")
    def test_two_buyers_competing_for_last_key_get_one_order(self) -> None:
        """Verify EN-11 serializes key allocation under concurrent checkout calls."""
        # Register two buyers and leave exactly one key for the selected offer.
        first = self.fixture.new_session(self.api)
        second = self.fixture.new_session(self.api)
        self.register(first, "race-first")
        self.register(second, "race-second")
        offer = self.fixture.offer("tidal-vault")
        self.fixture.keep_available_keys(offer["id"], 1)
        line = self.checkout_item(offer)

        # Submit both purchases concurrently with separate idempotency keys.
        responses = self.fixture.submit_together([
            (first, [line], str(uuid4())),
            (second, [line], str(uuid4())),
        ])

        # Exactly one buyer receives the key and the other sees normal stock exhaustion.
        self.assertEqual(sorted(response.status for response in responses), [201, 409])
        failed = next(response for response in responses if response.status == 409)
        self.assertEqual(failed.body.get("code"), "offer_unavailable")
        self.assertEqual(self.fixture.available_key_count(offer["id"]), 0)
        history_counts = [
            len(self.json_body(first.list_orders(), 200)["items"]),
            len(self.json_body(second.list_orders(), 200)["items"]),
        ]
        self.assertEqual(sorted(history_counts), [0, 1])
