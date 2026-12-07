"""Verify the MVP catalog through the Go API backed by isolated PostgreSQL."""

import unittest
from urllib.request import urlopen

from catalog_reporting import catalog_behavior
from fixtures.catalog_mvp import CatalogApi, CatalogFixture, CatalogResponse


class CatalogAssertions(unittest.TestCase):
    """Check the JSON response convention shared by D1-02 and D1-03."""

    def json_body(self, response: CatalogResponse, status: int) -> dict:
        """Require the expected status and an object body from the API."""
        self.assertEqual(response.status, status)
        self.assertEqual(response.media_type, "application/json")
        self.assertIsInstance(response.body, dict)
        return response.body


class CatalogStartupTests(unittest.TestCase):
    """Check startup commands against a disposable Compose project."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.fixture = CatalogFixture()
        cls.addClassCleanup(cls.fixture.close)
        cls.fixture.start()

    @catalog_behavior("Catalog", "Startup diagnostics")
    def test_database_configuration_failures(self) -> None:
        """Reject absent, malformed, and unreachable database settings."""
        for setting, message in (
            ("DATABASE_URL=", "DATABASE_URL is required"),
            ("DATABASE_URL=invalid configuration", "DATABASE_URL has an invalid PostgreSQL configuration"),
            ("DATABASE_URL=postgresql://marketplace@127.0.0.1:1/marketplace?sslmode=disable", "connect to PostgreSQL"),
        ):
            with self.subTest(message=message):
                with self.assertRaisesRegex(RuntimeError, message):
                    self.fixture.run_app_with(setting)

    @catalog_behavior("Catalog", "Startup diagnostics")
    def test_seed_reports_absent_database_configuration(self) -> None:
        with self.assertRaisesRegex(RuntimeError, "DATABASE_URL is required"):
            self.fixture.run_app_with("DATABASE_URL=", "seed-demo")

    @catalog_behavior("Catalog", "Startup diagnostics")
    def test_explicit_serve_argument_uses_server_startup(self) -> None:
        with self.assertRaisesRegex(RuntimeError, "DATABASE_URL is required"):
            self.fixture.run_app_with("DATABASE_URL=", "serve")

    @catalog_behavior("Catalog", "Startup diagnostics")
    def test_health_command_reports_default_port_when_no_server_is_listening(self) -> None:
        with self.assertRaisesRegex(RuntimeError, r"127\.0\.0\.1:8080"):
            self.fixture.run_app_with("PORT=", "healthcheck")

    @catalog_behavior("Catalog", "Startup diagnostics")
    def test_migration_failure_prevents_startup(self) -> None:
        self.fixture.create_invalid_migration_schema()
        settings = (
            "DATABASE_URL=postgresql://marketplace@db:5432/marketplace"
            "?sslmode=disable&search_path=broken_migration_fixture"
        )
        with self.assertRaisesRegex(RuntimeError, "apply database migrations"):
            self.fixture.run_app_with(settings)


class CatalogSearchTests(CatalogAssertions):
    """Verify catalog listing and search for D1-02, plus the unknown-slug contract."""

    @classmethod
    def setUpClass(cls) -> None:
        """Start a clean database and insert independent search fixtures."""
        fixture = CatalogFixture()
        cls.addClassCleanup(fixture.close)
        cls.catalog = fixture.start()
        fixture.load_search_products()

    @catalog_behavior("Catalog", "Browse products")
    def test_catalog_lists_all_products(self) -> None:
        """Verify D1-02 by reading both stored product summaries with no search."""
        # Open the catalog with the two known products in the fixture.
        catalog = self.json_body(self.catalog.list_products(), 200)

        # Check the count, order, and published fields of each product.
        self.assertEqual(catalog["total"], 2)
        cards = [
            (item["slug"], item["title"], item["platform"], item["region"])
            for item in catalog["items"]
        ]
        self.assertEqual(cards, [
            ("crystal-harbor", "Crystal Harbor", "Steam", "EU"),
            ("lunar-circuit", "Lunar Circuit", "GOG", "NA"),
        ])

    @catalog_behavior("Catalog", "Search products")
    def test_search_matches_title_substring_regardless_of_case(self) -> None:
        """Verify D1-02 by filtering two products with an uppercase title fragment."""
        # Search for an uppercase fragment that starts inside Crystal Harbor.
        catalog = self.json_body(self.catalog.search_products("  YSTAL HAR  "), 200)

        # Only the matching product should be returned and counted.
        self.assertEqual([item["slug"] for item in catalog["items"]], ["crystal-harbor"])
        self.assertEqual(catalog["total"], 1)

    @catalog_behavior("Catalog", "Find a game despite a typo in its title")
    def test_search_finds_a_misspelled_title(self) -> None:
        for query in ("crytal harbor", "  CRYTAL HARBOR  "):
            with self.subTest(query=query):
                catalog = self.json_body(self.catalog.search_products(query), 200)
                self.assertEqual(catalog["total"], 1)
                self.assertEqual([item["slug"] for item in catalog["items"]], ["crystal-harbor"])

    @catalog_behavior("Catalog", "Keep short and punctuation searches literal")
    def test_search_keeps_short_and_punctuation_queries_literal(self) -> None:
        short = self.json_body(self.catalog.search_products("cry"), 200)
        self.assertEqual([item["slug"] for item in short["items"]], ["crystal-harbor"])
        for query in ("crx", "crystal_harbor", "crystal%harbor", "crystal-harbor"):
            with self.subTest(query=query):
                catalog = self.json_body(self.catalog.search_products(query), 200)
                self.assertEqual(catalog, {
                    "items": [], "total": 0, "page": 1, "pageSize": 24, "totalPages": 0,
                })

    @catalog_behavior("Catalog", "Search products")
    def test_search_without_matches_returns_empty_catalog(self) -> None:
        """Verify D1-02 by checking that an unmatched query returns an empty list."""
        # Search for a phrase that appears in neither title.
        catalog = self.json_body(self.catalog.search_products("No Such Game"), 200)

        # The API should return an empty array and a zero count.
        self.assertEqual(catalog["items"], [])
        self.assertEqual(catalog["total"], 0)

    @catalog_behavior("Catalog", "Search products")
    def test_search_treats_wildcards_as_literal_title_characters(self) -> None:
        """Verify D1-02 by searching literally for characters absent from both titles."""
        for character in ("%", "_"):
            with self.subTest(character=character):
                # Search for a literal character that SQL patterns interpret specially.
                catalog = self.json_body(self.catalog.search_products(character), 200)

                # Neither title contains the character.
                self.assertEqual(catalog["items"], [])
                self.assertEqual(catalog["total"], 0)

    @catalog_behavior("Catalog", "Search products")
    def test_search_with_null_byte_returns_empty_catalog(self) -> None:
        """Verify D1-02 by treating a title substring containing NUL as unmatched."""
        # Insert a NUL in an otherwise matching product title.
        catalog = self.json_body(self.catalog.search_products("Crystal\x00 Harbor"), 200)

        # Keep the normal empty-result shape for a title that cannot match.
        self.assertEqual(catalog, {"items": [], "total": 0, "page": 1, "pageSize": 24, "totalPages": 0})

    @catalog_behavior("Product details", "Missing products")
    def test_unknown_slug_returns_product_not_found(self) -> None:
        """Verify the EN-04 product API contract for a missing product slug."""
        # Request a slug that is absent from the fixture database.
        body = self.json_body(self.catalog.get_product("unknown-game"), 404)

        # Require the public error code and a readable message.
        self.assertEqual(body["code"], "product_not_found")
        self.assertIsInstance(body["message"], str)
        self.assertTrue(body["message"].strip())

    @catalog_behavior("Product details", "Missing products")
    def test_slug_with_null_byte_returns_product_not_found(self) -> None:
        """Verify the EN-04 missing-product response for a slug containing NUL."""
        # Insert a NUL in the slug of an existing product.
        body = self.json_body(self.catalog.get_product("crystal-\x00harbor"), 404)

        # A slug that cannot exist still uses the public not-found code.
        self.assertEqual(body["code"], "product_not_found")


class DemoCatalogTests(CatalogAssertions):
    """Verify D1-02 bestsellers, D1-03 offers, and the Stage 2 demo seed."""

    @classmethod
    def setUpClass(cls) -> None:
        """Start a new database and record whether the initial demo seed completes."""
        cls.fixture = CatalogFixture()
        cls.addClassCleanup(cls.fixture.close)
        cls.catalog = cls.fixture.start()
        cls.seed_error = cls.fixture.seed_demo()

    def assert_page(self, slugs: list[str], metadata: dict, **parameters: str | int) -> None:
        """Check the ordered products and metadata returned by the catalog API."""
        catalog = self.json_body(self.catalog.list_products(**parameters), 200)
        self.assertEqual([item["slug"] for item in catalog["items"]], slugs)
        self.assertEqual({field: catalog.get(field) for field in metadata}, metadata)

    @catalog_behavior("Demo data", "Browse all 24 demo games and their offers")
    def test_seed_creates_twenty_four_games_with_stock(self) -> None:
        self.assertIsNone(self.seed_error, self.seed_error)
        products = []
        for number, size in enumerate((9, 9, 6), start=1):
            with self.subTest(page=number):
                page = self.json_body(self.catalog.list_products(page=number, pageSize=9), 200)
                self.assertEqual(
                    {key: page[key] for key in ("page", "pageSize", "total", "totalPages")},
                    {"page": number, "pageSize": 9, "total": 24, "totalPages": 3},
                )
                self.assertEqual(len(page["items"]), size)
                products.extend(page["items"])

        self.assertEqual(len({game["slug"] for game in products}), 24)
        self.assertEqual(len({game["id"] for game in products}), 24)
        stocked = [game for game in products if game["slug"] != "lunar-circuit"]
        for game in stocked:
            with self.subTest(game=game["slug"]):
                self.assertGreater(game["minPriceCents"], 0)
                detail = self.json_body(self.catalog.get_product(game["slug"]), 200)
                self.assertTrue(any(offer["available"] for offer in detail["offers"]))


    @catalog_behavior("Catalog", "Use the default page size and preserve an out-of-range page")
    def test_pagination_defaults_and_large_page(self) -> None:
        self.fixture._sql("""
            INSERT INTO products (slug, title, description, platform, region)
            SELECT 'paging-fixture-' || number, 'Paging fixture ' || number, 'Page fixture', 'Steam', 'EU'
            FROM generate_series(1, 25) AS fixtures(number)
            ORDER BY number;
        """)
        self.addCleanup(self.fixture._sql, "DELETE FROM products WHERE slug LIKE 'paging-fixture-%';")
        self.assert_page(
            [f"paging-fixture-{number}" for number in range(1, 25)],
            {"page": 1, "pageSize": 24, "total": 25, "totalPages": 2},
            q="paging fixture",
        )
        self.assert_page(
            ["paging-fixture-25"],
            {"page": 2, "pageSize": 24, "total": 25, "totalPages": 2},
            q="paging fixture", page=2,
        )
        self.assert_page(
            [],
            {"page": 2147483647, "pageSize": 100, "total": 25, "totalPages": 1},
            q="paging fixture", page=2147483647, pageSize=100,
        )

    @catalog_behavior("Catalog", "Keep price ties stable across consecutive pages")
    def test_pagination_keeps_price_ties_stable(self) -> None:
        self.assertIsNone(self.seed_error, self.seed_error)
        tidal_offer = """
            FROM products AS product, sellers AS seller
            WHERE product_id = product.id AND seller_id = seller.id
                AND product.slug = 'tidal-vault' AND seller.slug = 'north-shore-keys';
        """
        self.fixture._sql("UPDATE offers SET price_cents = 899 " + tidal_offer)
        self.addCleanup(self.fixture._sql, "UPDATE offers SET price_cents = 949 " + tidal_offer)
        pages = [
            ["crystal-harbor"],
            ["tidal-vault"],
            ["glasswood-trail"],
            [],
        ]
        for number, slugs in enumerate(pages, start=1):
            with self.subTest(page=number):
                self.assert_page(
                    slugs, {"page": number, "pageSize": 1, "total": 3, "totalPages": 3},
                    sort="price_asc", minPriceCents=899, maxPriceCents=899, page=number, pageSize=1,
                )
        self.assert_page(
            pages[1], {"page": 2, "pageSize": 1, "total": 3, "totalPages": 3},
            sort="price_asc", minPriceCents=899, maxPriceCents=899, page=2, pageSize=1,
        )


    @catalog_behavior("Catalog", "Count filtered matches before slicing the sorted results")
    def test_pagination_counts_filtered_results(self) -> None:
        self.assertIsNone(self.seed_error, self.seed_error)
        filters = {
            "q": "a", "platform": "Steam", "region": "EU",
            "minPriceCents": 899, "maxPriceCents": 1499, "sort": "price_desc", "pageSize": 1,
        }
        self.assert_page(
            ["ember-atlas"], {"page": 1, "pageSize": 1, "total": 2, "totalPages": 2}, **filters,
        )
        self.assert_page(
            ["crystal-harbor"], {"page": 2, "pageSize": 1, "total": 2, "totalPages": 2},
            **filters, page=2,
        )
        self.assert_page(
            [], {"page": 2, "pageSize": 3, "total": 0, "totalPages": 0},
            q="no such title", page=2, pageSize=3,
        )

    @catalog_behavior("Catalog", "Reject invalid page numbers and sizes")
    def test_pagination_rejects_invalid_values(self) -> None:
        for parameters in (
            {"page": 0}, {"page": -1}, {"page": ""}, {"page": "first"}, {"page": 2147483648},
            {"pageSize": 0}, {"pageSize": -1}, {"pageSize": ""}, {"pageSize": 101}, {"pageSize": "2.5"},
        ):
            with self.subTest(parameters=parameters):
                response = self.json_body(self.catalog.list_products(**parameters), 400)
                self.assertEqual(response, {
                    "code": "invalid_catalog_filters",
                    "message": "Check the catalog filters.",
                })

    def assert_filtered_products(self, expected: list[tuple[str, int | None]], **filters: str | int) -> None:
        """Check the ordered slugs, prices, and matching count."""
        catalog = self.json_body(self.catalog.list_products(**filters), 200)
        self.assertEqual(
            [(item["slug"], item["minPriceCents"]) for item in catalog["items"]],
            expected,
        )
        self.assertEqual(catalog["total"], len(expected))

    @catalog_behavior("Catalog", "Combine platform, region, and title filters")
    def test_filters_combine_facets_with_title_search(self) -> None:
        self.assertIsNone(self.seed_error, self.seed_error)
        for filters, expected in (
            ({"platform": "  gog ", "region": "nA"}, [("lunar-circuit", None), ("tidal-vault", 949)]),
            ({"platform": "Steam", "region": "EU"}, [("crystal-harbor", 899), ("ember-atlas", 1499)]),
            ({"platform": "steam", "region": "EU", "q": " AL HARB "}, [("crystal-harbor", 899)]),
            ({"platform": "gog", "region": "EU", "q": "harbor"}, []),
            ({"platform": "Ste"}, []),
            ({"region": "unknown"}, []),
            ({"platform": " ", "region": " ", "q": "paper"}, [("paper-orbit", 599)]),
        ):
            with self.subTest(filters=filters):
                self.assert_filtered_products(expected, **filters)

    @catalog_behavior("Catalog", "Filter inclusive prices of stocked offers")
    def test_filters_use_inclusive_bounds_on_available_prices(self) -> None:
        self.assertIsNone(self.seed_error, self.seed_error)
        for filters, expected in (
            ({"maxPriceCents": 799}, [("paper-orbit", 599), ("lantern-transit", 799)]),
            ({"minPriceCents": 1299, "platform": "Steam", "region": "Global"},
             [("clockwork-fen", 1399), ("frostline-courier", 1299), ("inkstone-isles", 1499),
              ("neon-switchyard", 1599), ("sable-skyway", 1999)]),
            ({"minPriceCents": 899, "maxPriceCents": 1299, "platform": "Steam"},
             [("crystal-harbor", 899), ("echo-summit", 1299),
              ("aurora-relay", 1199), ("frostline-courier", 1299)]),
            ({"minPriceCents": 899, "maxPriceCents": 899}, [("crystal-harbor", 899), ("glasswood-trail", 899)]),
            ({"q": "crystal", "minPriceCents": 1000, "maxPriceCents": 1100}, []),
            ({"maxPriceCents": 0}, []),
            ({"q": "paper", "maxPriceCents": 9223372036854775807}, [("paper-orbit", 599)]),
        ):
            with self.subTest(filters=filters):
                self.assert_filtered_products(expected, **filters)

    @catalog_behavior("Catalog", "Use the next available price when an offer is disabled")
    def test_filters_follow_live_available_price(self) -> None:
        self.assertIsNone(self.seed_error, self.seed_error)
        requested = {"q": "crystal", "minPriceCents": 1099, "maxPriceCents": 1099}
        self.assert_filtered_products([], **requested)
        offer = """
            FROM products AS product, sellers AS seller
            WHERE product_id = product.id AND seller_id = seller.id
                AND product.slug = 'crystal-harbor' AND seller.slug = 'harbor-games';
        """
        self.fixture._sql("UPDATE offers SET active = FALSE " + offer)
        try:
            self.assert_filtered_products([("crystal-harbor", 1099)], **requested)
            self.assert_filtered_products([], q="crystal", maxPriceCents=899)
        finally:
            self.fixture._sql("UPDATE offers SET active = TRUE " + offer)

    @catalog_behavior("Catalog", "Reject invalid filters with a public error")
    def test_filters_reject_invalid_bounds_and_text(self) -> None:
        for filters in (
            {"minPriceCents": -1},
            {"maxPriceCents": "8.99"},
            {"minPriceCents": ""},
            {"maxPriceCents": " 899 "},
            {"maxPriceCents": 9223372036854775808},
            {"minPriceCents": 900, "maxPriceCents": 899},
            {"platform": "Steam\x00"},
            {"region": "EU\x00"},
        ):
            with self.subTest(filters=filters):
                response = self.json_body(self.catalog.list_products(**filters), 400)
                self.assertEqual(
                    response,
                    {"code": "invalid_catalog_filters", "message": "Check the catalog filters."},
                )

    @catalog_behavior("Catalog", "Sort available prices in both directions and stabilize ties")
    def test_sort_by_available_price_in_both_directions(self) -> None:
        self.assertIsNone(self.seed_error, self.seed_error)
        tidal_offer = """
            FROM products AS product, sellers AS seller
            WHERE product_id = product.id AND seller_id = seller.id
                AND product.slug = 'tidal-vault' AND seller.slug = 'north-shore-keys';
        """
        self.fixture._sql("UPDATE offers SET price_cents = 899 " + tidal_offer)
        self.addCleanup(self.fixture._sql, "UPDATE offers SET price_cents = 949 " + tidal_offer)
        for mode, reverse in (("price_asc", False), ("price_desc", True)):
            with self.subTest(mode=mode):
                payload = self.json_body(self.catalog.list_products(sort=mode), 200)
                self.assertEqual(payload["total"], 24)
                games = payload["items"]
                self.assertEqual(games[-1]["slug"], "lunar-circuit")
                self.assertIsNone(games[-1]["minPriceCents"])
                prices = [game["minPriceCents"] for game in games[:-1]]
                self.assertEqual(prices, sorted(prices, reverse=reverse))
                self.assertEqual(
                    [game["slug"] for game in games if game["minPriceCents"] == 899],
                    ["crystal-harbor", "tidal-vault", "glasswood-trail"],
                )
        self.assert_filtered_products([
            ("ember-atlas", 1499), ("crystal-harbor", 899),
        ], sort="price_desc", platform="steam", region="EU", minPriceCents=899)


        cheaper_crystal_offer = """
            FROM products AS product, sellers AS seller
            WHERE product_id = product.id AND seller_id = seller.id
                AND product.slug = 'crystal-harbor' AND seller.slug = 'harbor-games';
        """
        self.fixture._sql("UPDATE offers SET active = FALSE " + cheaper_crystal_offer)
        self.addCleanup(self.fixture._sql, "UPDATE offers SET active = TRUE " + cheaper_crystal_offer)
        payload = self.json_body(
            self.catalog.list_products(sort="price_asc", minPriceCents=899, maxPriceCents=1299),
            200,
        )
        self.assertEqual([
            (game["slug"], game["minPriceCents"])
            for game in payload["items"]
            if game["slug"] in {"tidal-vault", "crystal-harbor", "echo-summit"}
        ], [("tidal-vault", 899), ("crystal-harbor", 1099), ("echo-summit", 1299)])


    @catalog_behavior("Catalog", "Follow live bestseller positions in popularity order")
    def test_sort_by_popularity_uses_configured_bestsellers(self) -> None:
        self.assertIsNone(self.seed_error, self.seed_error)
        self.assert_page(
            ["lunar-circuit", "crystal-harbor", "paper-orbit", "echo-summit", "ember-atlas", "tidal-vault"],
            {"page": 1, "pageSize": 6, "total": 24, "totalPages": 4}, sort="popular", pageSize=6,
        )

        with self.fixture.move_first_bestseller_to_end():
            self.assert_page(
                ["paper-orbit", "lunar-circuit", "tidal-vault"],
                {"page": 1, "pageSize": 3, "total": 9, "totalPages": 3},
                sort="popular", platform="gog", pageSize=3,
            )


    @catalog_behavior("Catalog", "Rank exact titles, prefixes, and other substring matches")
    def test_sort_by_relevance_ranks_title_matches(self) -> None:
        self.assertIsNone(self.seed_error, self.seed_error)
        original_order = [
            "crystal-harbor", "lunar-circuit", "echo-summit", "paper-orbit", "ember-atlas", "tidal-vault",
        ]
        first_page = {"page": 1, "pageSize": 6, "total": 24, "totalPages": 4}
        self.assert_page(original_order, first_page, sort="relevance", q=" ", pageSize=6)
        self.assert_page(original_order, first_page, sort="", pageSize=6)


        self.fixture._sql("""
            INSERT INTO products (slug, title, description, platform, region)
            VALUES
                ('sort-middle-a', 'Beyond Harbor Trial', 'Sort fixture', 'Steam', 'EU'),
                ('sort-prefix-a', 'Harbor Trial Deluxe', 'Sort fixture', 'Steam', 'EU'),
                ('sort-exact', 'Harbor Trial', 'Sort fixture', 'Steam', 'EU'),
                ('sort-middle-b', 'Another Harbor Trial', 'Sort fixture', 'Steam', 'EU'),
                ('sort-prefix-b', 'Harbor Trial Edition', 'Sort fixture', 'Steam', 'EU');
        """)
        self.addCleanup(self.fixture._sql, """
            DELETE FROM products WHERE slug IN (
                'sort-middle-a', 'sort-prefix-a', 'sort-exact', 'sort-middle-b', 'sort-prefix-b'
            );
        """)
        self.assert_filtered_products([
            ("sort-exact", None), ("sort-prefix-a", None), ("sort-prefix-b", None),
            ("sort-middle-a", None), ("sort-middle-b", None),
        ], sort="relevance", q="  HARBOR TRIAL  ", platform="Steam")
        self.assert_filtered_products([], sort="relevance", q="unknown test title")

    @catalog_behavior("Catalog", "Rank and page fuzzy title matches alongside literal results")
    def test_search_relevance_ranks_and_pages_typo_matches(self) -> None:
        self.assertIsNone(self.seed_error, self.seed_error)
        self.fixture._sql("""
            INSERT INTO products (slug, title, description, platform, region)
            VALUES
                ('typo-less-similar', 'Crytal Harbor', 'Search fixture', 'Steam', 'EU'),
                ('typo-close', 'Crystal Harbur', 'Search fixture', 'Steam', 'EU'),
                ('typo-tied', 'Crystal Harbur', 'Search fixture', 'Steam', 'EU'),
                ('typo-substring', 'Beyond Crystal Harbor', 'Search fixture', 'Steam', 'EU'),
                ('typo-prefix', 'Crystal Harbor Deluxe', 'Search fixture', 'Steam', 'EU'),
                ('typo-other-platform', 'Crystal Harbor', 'Search fixture', 'GOG', 'EU');
        """)
        self.addCleanup(self.fixture._sql, "DELETE FROM products WHERE slug LIKE 'typo-%';")
        criteria = {"q": "Crystal Harbor", "platform": "Steam", "region": "EU", "pageSize": 2}
        pages = [
            ["crystal-harbor", "typo-prefix"],
            ["typo-substring", "typo-close"],
            ["typo-tied", "typo-less-similar"],
        ]
        for number, slugs in enumerate(pages, start=1):
            with self.subTest(page=number):
                self.assert_page(
                    slugs, {"page": number, "pageSize": 2, "total": 6, "totalPages": 3},
                    **criteria, page=number, sort="relevance",
                )
        self.assert_page(
            pages[0], {"page": 1, "pageSize": 2, "total": 6, "totalPages": 3},
            **criteria,
        )

    @catalog_behavior("Catalog", "Combine fuzzy title matches with price and facet filters")
    def test_search_filters_fuzzy_matches_by_available_price(self) -> None:
        self.assertIsNone(self.seed_error, self.seed_error)
        self.assert_filtered_products(
            [("crystal-harbor", 899)], q="crytal harbor", platform="Steam", region="EU",
            minPriceCents=899, maxPriceCents=899, sort="price_desc",
        )
        self.assert_filtered_products([], q="crytal harbor", platform="GOG", region="EU")
        self.assert_filtered_products([], q="crytal harbor", minPriceCents=900)

    @catalog_behavior("Catalog", "Reject unsupported sorting values")
    def test_sort_rejects_unknown_mode(self) -> None:
        for mode in ("rating", "PRICE_ASC", " ", "price_asc\x00"):
            with self.subTest(sort=mode):
                payload = self.json_body(self.catalog.list_products(sort=mode), 400)
                self.assertEqual(payload, {
                    "code": "invalid_catalog_filters",
                    "message": "Check the catalog filters.",
                })

    @catalog_behavior("Product details", "Seller offers")
    def test_product_returns_two_distinct_seller_offers(self) -> None:
        """Verify D1-03 by checking separate offers, prices, and stock flags."""
        # Open the two-seller demo product using its stable slug.
        product = self.json_body(self.catalog.get_product("crystal-harbor"), 200)

        # Check that the selected product and both offers can be distinguished.
        self.assertEqual(product["slug"], "crystal-harbor")
        self.assertEqual(product["title"], "Crystal Harbor")
        offers = product["offers"]
        self.assertEqual(len(offers), 2)
        self.assertEqual(len({offer["id"] for offer in offers}), 2)
        self.assertEqual(len({offer["sellerId"] for offer in offers}), 2)
        self.assertEqual(
            {offer["sellerName"]: offer["priceCents"] for offer in offers},
            {"Harbor Games": 899, "North Shore Keys": 1099},
        )
        for offer in offers:
            self.assertIs(type(offer["priceCents"]), int)
            self.assertIs(offer["available"], True)
        self.assertEqual(product["minPriceCents"], 899)

    @catalog_behavior("Catalog", "Bestsellers")
    def test_bestsellers_return_cards_in_database_order(self) -> None:
        """Verify D1-02 by comparing the homepage cards with the stored selection."""
        # Load the homepage selection and its configured order.
        selection = self.json_body(self.catalog.list_bestsellers(), 200)
        expected_cards = self.fixture.bestseller_cards()
        self.assertGreaterEqual(len(expected_cards), 2)

        # Change the stored order and fetch the selection again without restarting Go.
        with self.fixture.move_first_bestseller_to_end():
            reordered = self.json_body(self.catalog.list_bestsellers(), 200)

        # Both sets of cards should match the contents and order read from PostgreSQL.
        for result, expected in (
            (selection, expected_cards), (reordered, expected_cards[1:] + expected_cards[:1])
        ):
            self.assertEqual(result["total"], len(expected))
            self.assertEqual(len(result["items"]), len(expected))
            for item, card in zip(result["items"], expected):
                self.assertEqual({field: item[field] for field in card}, card)

    @catalog_behavior("Product details", "Seller offers")
    def test_out_of_stock_offer_remains_visible_without_a_starting_price(self) -> None:
        """Verify D1-03 by reading a product whose seller has no available keys."""
        # Open the demo product with an offer and no stock.
        product = self.json_body(self.catalog.get_product("lunar-circuit"), 200)

        # Keep the offer visible and leave the starting price unset.
        self.assertEqual(product["slug"], "lunar-circuit")
        self.assertEqual(len(product["offers"]), 1)
        self.assertIs(product["offers"][0]["available"], False)
        self.assertIsNone(product["minPriceCents"])

    @catalog_behavior("Demo data", "Seed demo data")
    def test_repeating_demo_seed_preserves_existing_rows(self) -> None:
        """Verify Stage 2 seed idempotency by comparing before and after snapshots."""
        # Account for an already issued key when capturing the seeded database.
        self.assertIsNone(self.seed_error, self.seed_error)
        self.fixture.issue_first_demo_key()
        before = self.fixture.seed_snapshot()
        for entity, rows in before.items():
            self.assertTrue(rows, f"The first demo seed created no {entity}.")

        # Run the same command against the populated database.
        repeat_error = self.fixture.seed_demo()
        self.assertIsNone(repeat_error, repeat_error)

        # IDs, selection positions, and demo key data should stay stable.
        self.assertEqual(self.fixture.seed_snapshot(), before)


class HomepageBannerTests(CatalogAssertions):
    """Check that the banner follows database configuration in the release build."""

    @catalog_behavior("Homepage", "Read the active banner from PostgreSQL")
    def test_banner_lifecycle_preserves_edits_and_inactive_state(self) -> None:
        fixture = CatalogFixture()
        self.addCleanup(fixture.close)
        homepage = fixture.start()

        self.assertEqual(self.json_body(homepage.get_homepage_banner(), 200), {"item": None})

        seed_error = fixture.seed_demo()
        self.assertIsNone(seed_error, seed_error)
        expected = {
            "headline": "Find your next game.",
            "body": "Discover PC games and compare offers from different sellers.",
            "imageUrl": "/assets/keyharbor-hero.jpg",
            "ctaLabel": "Browse games",
            "ctaHref": "/store",
        }
        seeded = self.json_body(homepage.get_homepage_banner(), 200)
        self.assertEqual(seeded, {"item": expected})
        with urlopen(homepage.origin + seeded["item"]["imageUrl"], timeout=10) as image:
            self.assertEqual(image.status, 200)
            self.assertEqual(image.headers.get_content_type(), "image/jpeg")
            self.assertEqual(image.read(2), bytes.fromhex("ffd8"))

        fixture._sql("UPDATE campaigns SET headline = 'New weekend picks' WHERE active;")
        expected["headline"] = "New weekend picks"
        self.assertEqual(self.json_body(homepage.get_homepage_banner(), 200), {"item": expected})
        repeat_error = fixture.seed_demo()
        self.assertIsNone(repeat_error, repeat_error)
        self.assertEqual(self.json_body(homepage.get_homepage_banner(), 200), {"item": expected})

        fixture._sql("UPDATE campaigns SET active = FALSE WHERE active;")
        inactive_seed_error = fixture.seed_demo()
        self.assertIsNone(inactive_seed_error, inactive_seed_error)
        self.assertEqual(self.json_body(homepage.get_homepage_banner(), 200), {"item": None})


class HomepageDealsTests(CatalogAssertions):
    """Check that promotions follow current prices, inventory, and the configured order."""

    def assert_deals(self, homepage: CatalogApi, expected: list[tuple[str, int]]) -> None:
        payload = self.json_body(homepage.list_homepage_deals(), 200)
        self.assertEqual(payload["total"], len(expected))
        self.assertEqual(
            [(item["slug"], item["minPriceCents"]) for item in payload["items"]],
            expected,
        )

    @catalog_behavior("Homepage", "Read live deals in promotion order")
    def test_deals_follow_configuration_and_available_offers(self) -> None:
        fixture = CatalogFixture()
        self.addCleanup(fixture.close)
        homepage = fixture.start()

        self.assertEqual(self.json_body(homepage.list_homepage_deals(), 200), {"items": [], "total": 0})

        seed_error = fixture.seed_demo()
        self.assertIsNone(seed_error, seed_error)
        self.assert_deals(homepage, [("echo-summit", 1299), ("crystal-harbor", 899), ("ember-atlas", 1499)])

        fixture._sql("""
            UPDATE promotions SET position = 4
            WHERE product_id = (SELECT id FROM products WHERE slug = 'echo-summit');

            UPDATE promotions SET active = FALSE
            WHERE product_id = (SELECT id FROM products WHERE slug = 'ember-atlas');

            UPDATE offers SET price_cents = 1199
            WHERE product_id = (SELECT id FROM products WHERE slug = 'echo-summit');

            UPDATE digital_keys SET issued_at = NOW()
            WHERE offer_id IN (
                SELECT offer.id FROM offers AS offer
                JOIN products AS product ON product.id = offer.product_id
                WHERE product.slug = 'crystal-harbor' AND offer.price_cents = 899
            );
        """)
        current = [("crystal-harbor", 1099), ("echo-summit", 1199)]
        self.assert_deals(homepage, current)

        repeat_error = fixture.seed_demo()
        self.assertIsNone(repeat_error, repeat_error)
        self.assert_deals(homepage, current)

        fixture._sql("""
            UPDATE digital_keys SET issued_at = NOW()
            WHERE issued_at IS NULL AND offer_id IN (
                SELECT offer.id FROM offers AS offer
                JOIN products AS product ON product.id = offer.product_id
                WHERE product.slug = 'crystal-harbor'
            );
        """)
        self.assert_deals(homepage, [("echo-summit", 1199)])
        featured = self.json_body(homepage.list_bestsellers(), 200)
        self.assertIn("crystal-harbor", [item["slug"] for item in featured["items"]])
