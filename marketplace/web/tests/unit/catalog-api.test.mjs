import assert from "node:assert/strict";
import {
  getHomepageBanner,
  getProduct,
  listBestsellers,
  listHomepageDeals,
  listProducts,
} from "../../src/catalog-api.ts";
import { unitTest } from "./reporting.mjs";

const story = { feature: "Catalog", story: "API response validation" };

unitTest(
  "requests the catalog without a query by default",
  async (_, context) => {
    const signal = new AbortController().signal;
    const fetch = context.mock.method(globalThis, "fetch", async () =>
      Response.json({ items: [] }),
    );
    assert.deepEqual(await listProducts(signal), []);
    assert.deepEqual(fetch.mock.calls[0].arguments, [
      "/api/v1/products",
      { signal },
    ]);
  },
  story,
);

unitTest(
  "distinguishes a missing product from malformed offers",
  async (_, context) => {
    const signal = new AbortController().signal;
    const fetch = context.mock.method(
      globalThis,
      "fetch",
      async () => new Response(null, { status: 404 }),
    );
    assert.equal(await getProduct("harbor/edition", signal), null);
    assert.deepEqual(fetch.mock.calls[0].arguments, [
      "/api/v1/products/harbor%2Fedition",
      { signal },
    ]);
    fetch.mock.mockImplementation(async () => Response.json({ offers: null }));
    await assert.rejects(
      getProduct("harbor", signal),
      /missing its seller offers/,
    );
  },
  story,
);

unitTest(
  "rejects a malformed selection and a failed catalog request",
  async (_, context) => {
    const signal = new AbortController().signal;
    const fetch = context.mock.method(globalThis, "fetch", async () =>
      Response.json({ items: null }),
    );
    await assert.rejects(listBestsellers(signal), /missing its product list/);
    assert.deepEqual(fetch.mock.calls[0].arguments, [
      "/api/v1/home/bestsellers",
      { signal },
    ]);
    fetch.mock.mockImplementation(
      async () => new Response(null, { status: 503 }),
    );
    await assert.rejects(listProducts(signal, "harbor"), /HTTP 503/);
  },
  story,
);

unitTest(
  "reads the active banner and accepts a null campaign",
  async (_, context) => {
    const signal = new AbortController().signal;
    const item = {
      headline: "Weekend picks",
      body: "Compare current offers.",
      imageUrl: "/assets/keyharbor-hero.jpg",
      ctaLabel: "Browse games",
      ctaHref: "/store",
    };
    const fetch = context.mock.method(globalThis, "fetch", async () =>
      Response.json({ item }),
    );
    assert.deepEqual(await getHomepageBanner(signal), item);
    assert.deepEqual(fetch.mock.calls[0].arguments, [
      "/api/v1/home/banner",
      { signal },
    ]);

    fetch.mock.mockImplementation(async () => Response.json({ item: null }));
    assert.equal(await getHomepageBanner(signal), null);
  },
  { feature: "Homepage", story: "API response validation" },
);

unitTest(
  "rejects a banner response missing its item or fields",
  async (_, context) => {
    const signal = new AbortController().signal;
    const fetch = context.mock.method(globalThis, "fetch", async () =>
      Response.json(null),
    );
    await assert.rejects(getHomepageBanner(signal), /invalid campaign/);

    fetch.mock.mockImplementation(async () =>
      Response.json({ item: { headline: "Weekend picks" } }),
    );
    await assert.rejects(getHomepageBanner(signal), /invalid campaign/);
  },
  { feature: "Homepage", story: "API response validation" },
);

unitTest(
  "reads the deals in their server order and rejects a malformed list",
  async (_, context) => {
    const signal = new AbortController().signal;
    const items = [
      { slug: "echo-summit", minPriceCents: 1299 },
      { slug: "crystal-harbor", minPriceCents: 899 },
    ];
    const fetch = context.mock.method(globalThis, "fetch", async () =>
      Response.json({ items, total: items.length }),
    );
    assert.deepEqual(await listHomepageDeals(signal), items);
    assert.deepEqual(fetch.mock.calls[0].arguments, [
      "/api/v1/home/deals",
      { signal },
    ]);

    fetch.mock.mockImplementation(async () => Response.json({ items: null }));
    await assert.rejects(listHomepageDeals(signal), /missing its product list/);
  },
  { feature: "Homepage", story: "API response validation" },
);

unitTest(
  "sends only catalog filters alongside the title search",
  async (_, context) => {
    const signal = new AbortController().signal;
    const fetch = context.mock.method(globalThis, "fetch", async () =>
      Response.json({ items: [] }),
    );
    const filters = new URLSearchParams({
      platform: "Steam & Deck",
      region: "EU",
      minPriceCents: "0",
      maxPriceCents: "899",
      unused: "ignored",
    });

    assert.deepEqual(await listProducts(signal, "Crystal Harbor", filters), []);
    const [path, options] = fetch.mock.calls[0].arguments;
    const request = new URL(path, "http://localhost");
    assert.equal(request.pathname, "/api/v1/products");
    assert.deepEqual(Object.fromEntries(request.searchParams), {
      q: "Crystal Harbor",
      platform: "Steam & Deck",
      region: "EU",
      minPriceCents: "0",
      maxPriceCents: "899",
    });
    assert.deepEqual(options, { signal });
  },
  story,
);

unitTest(
  "sends supported sorting with search and filters and omits unknown modes",
  async (_, context) => {
    const signal = new AbortController().signal;
    const fetch = context.mock.method(globalThis, "fetch", async () =>
      Response.json({ items: [] }),
    );
    const options = new URLSearchParams({
      sort: "price_desc",
      platform: "Steam",
      region: "EU",
    });

    assert.deepEqual(await listProducts(signal, "Atlas", options), []);
    const valid = new URL(fetch.mock.calls[0].arguments[0], "http://localhost");
    assert.deepEqual(Object.fromEntries(valid.searchParams), {
      q: "Atlas",
      platform: "Steam",
      region: "EU",
      sort: "price_desc",
    });

    options.set("sort", "constructor");
    await listProducts(signal, "Atlas", options);
    const invalid = new URL(
      fetch.mock.calls[1].arguments[0],
      "http://localhost",
    );
    assert.deepEqual(Object.fromEntries(invalid.searchParams), {
      q: "Atlas",
      platform: "Steam",
      region: "EU",
    });
  },
  story,
);
