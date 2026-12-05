import assert from "node:assert/strict";
import {
  getCurrentAccount,
  logout,
  PurchaseApiError,
  quoteCart,
} from "../../src/purchase-api.ts";
import { unitTest } from "./reporting.mjs";

const story = { feature: "Checkout", story: "API errors" };

unitTest(
  "uses the API code and message when logout is rejected",
  async (_, context) => {
    const fetch = context.mock.method(globalThis, "fetch", async () =>
      Response.json(
        { code: "purchase_unavailable", message: "Try again." },
        { status: 503 },
      ),
    );
    await assert.rejects(logout(), {
      name: "PurchaseApiError",
      status: 503,
      code: "purchase_unavailable",
      message: "Try again.",
    });
    assert.deepEqual(fetch.mock.calls[0].arguments, [
      "/api/v1/auth/logout",
      { method: "POST" },
    ]);
  },
  story,
);

unitTest(
  "uses safe defaults for non-JSON and incomplete API errors",
  async (_, context) => {
    const fetch = context.mock.method(
      globalThis,
      "fetch",
      async () => new Response("proxy response", { status: 502 }),
    );
    await assert.rejects(getCurrentAccount(), (error) => {
      assert.ok(error instanceof PurchaseApiError);
      assert.equal(error.status, 502);
      assert.equal(error.code, "request_failed");
      assert.equal(error.message, "Please try again.");
      return true;
    });
    fetch.mock.mockImplementation(async () =>
      Response.json({ code: 123, message: null }, { status: 500 }),
    );
    await assert.rejects(quoteCart([]), {
      status: 500,
      code: "request_failed",
      message: "Please try again.",
    });
    fetch.mock.mockImplementation(async () =>
      Response.json(null, { status: 500 }),
    );
    await assert.rejects(getCurrentAccount(), { code: "request_failed" });
  },
  story,
);
