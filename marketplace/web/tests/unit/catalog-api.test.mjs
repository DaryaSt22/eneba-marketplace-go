import assert from "node:assert/strict";
import {
  getProduct,
  listBestsellers,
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
