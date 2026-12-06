import { expect, type Page } from "@playwright/test";
import { storefrontBehavior, test } from "./reporting";

const user = { id: 8, email: "coverage-buyer@example.test" };
const product = {
  id: 4,
  slug: "crystal-harbor",
  title: "Crystal Harbor",
  description: "An illustrated adventure",
  platform: "Steam",
  region: "EU",
  minPriceCents: 899,
};
const available = {
  offerId: 7,
  quantity: 1,
  productSlug: product.slug,
  title: product.title,
  platform: product.platform,
  region: product.region,
  sellerName: "Example Seller",
  priceCents: 899,
  available: true,
};
const quote = { items: [available], totalCents: 899, currency: "EUR" };

async function signInFixture(page: Page) {
  await page.route("**/api/v1/auth/me", (route) =>
    route.fulfill({ json: user }),
  );
}

async function persistOffer(page: Page) {
  await page.addInitScript(
    (item) => {
      localStorage.setItem("keyharbor.cart.v1", JSON.stringify([item]));
    },
    {
      offerId: available.offerId,
      quantity: available.quantity,
      productSlug: available.productSlug,
    },
  );
}

test(
  "retries bestsellers and explains an empty search",
  storefrontBehavior("Catalog", "Loading and empty states"),
  async ({ page }) => {
    let bestsellersUnavailable = true;
    await page.route("**/api/v1/home/bestsellers", (route) =>
      bestsellersUnavailable
        ? route.fulfill({ status: 503 })
        : route.fulfill({ json: { items: [] } }),
    );
    await page.route("**/api/v1/auth/me", (route) => route.abort());
    await page.goto("/");
    await expect(page.getByRole("alert")).toHaveText(
      "Could not load bestsellers.",
    );
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Deals" })
        .getByRole("link", { name: "Echo Summit" }),
    ).toBeVisible();
    bestsellersUnavailable = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("No bestsellers yet.")).toBeVisible();
    await page.route("**/api/v1/products?*", (route) =>
      route.fulfill({
        json: { items: [], total: 0, page: 1, pageSize: 3, totalPages: 0 },
      }),
    );
    await page.goto("/search?q=Ghost");
    await expect(page.getByText("No games match this search.")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "View all games" }),
    ).toHaveAttribute("href", "/store");
  },
);

test(
  "handles product errors and shows empty offers and cover artwork",
  storefrontBehavior("Catalog", "Product availability"),
  async ({ page }) => {
    let responseStatus = 404;
    await page.route("**/api/v1/products/crystal-harbor", (route) =>
      responseStatus === 200
        ? route.fulfill({
            json: {
              ...product,
              coverUrl: "/sample-art.jpg",
              minPriceCents: null,
              offers: [],
            },
          })
        : route.fulfill({ status: responseStatus }),
    );
    await page.goto("/products/crystal-harbor");
    await expect(
      page.getByRole("heading", { name: "Game not found" }),
    ).toBeVisible();
    responseStatus = 503;
    await page.reload();
    await expect(page.getByRole("alert")).toHaveText(
      "Could not load this product.",
    );
    responseStatus = 200;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("No seller offers yet.")).toBeVisible();
    await expect(page.getByText("Out of stock")).toBeVisible();
    await expect(page.locator("img[src='/sample-art.jpg']")).toBeVisible();
    await page.goto("/products/%FF");
    await expect(
      page.getByRole("heading", { name: "Page not found" }),
    ).toBeVisible();
  },
);

test(
  "keeps the selected offer visible when browser storage is unavailable",
  storefrontBehavior("Cart", "Storage error"),
  async ({ page }) => {
    await page.addInitScript(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === localStorage) throw new Error("Storage is blocked");
        setItem.call(this, key, value);
      };
    });
    await page.route("**/api/v1/products/crystal-harbor", (route) =>
      route.fulfill({
        json: {
          ...product,
          offers: [
            {
              id: 7,
              sellerId: 8,
              sellerName: "Example Seller",
              priceCents: 899,
              available: true,
            },
            {
              id: 9,
              sellerId: 10,
              sellerName: "Sold Out Seller",
              priceCents: 999,
              available: false,
            },
          ],
        },
      }),
    );
    await page.goto("/products/crystal-harbor");
    await expect(
      page.getByRole("button", { name: "Unavailable" }),
    ).toBeDisabled();
    await page.getByRole("button", { name: "Add to cart" }).click();
    await expect(page.getByRole("alert")).toHaveText(
      "Your cart could not be saved in this browser.",
    );
    await expect(page.getByRole("button", { name: "In cart" })).toBeDisabled();
  },
);

test(
  "retries a failed quote and removes a missing seller's offer",
  storefrontBehavior("Cart", "Missing seller and retry"),
  async ({ page }) => {
    await persistOffer(page);
    let quoteUnavailable = true;
    let sellerMissing = false;
    await page.route("**/api/v1/cart/quote", (route) =>
      quoteUnavailable
        ? route.fulfill({ status: 503 })
        : route.fulfill({
            json: sellerMissing
              ? { ...quote, items: [], totalCents: 0 }
              : { ...quote, items: [{ ...available, productSlug: "" }] },
          }),
    );
    await page.goto("/cart");
    await expect(page.getByRole("alert")).toHaveText(
      "Could not load cart offers.",
    );
    quoteUnavailable = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(
      page.getByRole("link", { name: product.title, exact: true }),
    ).toHaveAttribute("href", "/products/crystal-harbor");
    sellerMissing = true;
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Game unavailable" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Checkout" })).toBeDisabled();
    await page.getByRole("button", { name: "Remove unavailable game" }).click();
    await expect(page.getByText("Your cart is empty.")).toBeVisible();
  },
);

test(
  "constrains the sign-in destination and explains authentication errors",
  storefrontBehavior("Account", "Credential failures"),
  async ({ page }) => {
    let code: string | null = "account_exists";
    await page.route("**/api/v1/auth/login", (route) =>
      code
        ? route.fulfill({
            status: 400,
            json: { code, message: "Other account error" },
          })
        : route.abort(),
    );
    await page.goto("/login?returnTo=https%3A%2F%2Fexample.test");
    await expect(
      page.getByRole("link", { name: "Create account" }),
    ).toHaveAttribute("href", "/register?returnTo=%2F");
    await page.getByLabel("Email").fill("coverage-buyer@example.test");
    await page.getByLabel("Password").fill("Demo-password-402");
    for (const [failure, message] of [
      [
        "account_exists",
        "An account already exists for that email. Sign in instead.",
      ],
      ["invalid_credentials", "Email or password is incorrect."],
      ["rate_limited", "Too many attempts. Try again in a minute."],
      [
        "invalid_request",
        "Enter a valid email and a password of at least eight characters.",
      ],
      ["unknown", "Other account error"],
      [null, "Could not reach the marketplace. Try again."],
    ] as const) {
      code = failure;
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page.getByRole("alert")).toHaveText(message);
    }

    await page
      .getByLabel("Email")
      .evaluate((field) => field.removeAttribute("name"));
    await page
      .getByLabel("Password")
      .evaluate((field) => field.removeAttribute("name"));
    code = "invalid_request";
    const submission = page.waitForRequest("**/api/v1/auth/login");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    expect((await submission).postDataJSON()).toEqual({
      email: "",
      password: "",
    });
  },
);

test(
  "discards malformed saved checkouts and requests the current quote",
  storefrontBehavior("Checkout", "Invalid saved attempt"),
  async ({ page }) => {
    await signInFixture(page);
    await persistOffer(page);
    await page.route("**/api/v1/cart/quote", (route) =>
      route.fulfill({ json: quote }),
    );
    await page.goto("/checkout");
    const storageKey = "keyharbor.checkout.v1";
    const invalidQuote = JSON.stringify({
      accountId: user.id,
      key: "9ba7eb94-0318-4fe7-b015-1d3a1378da04",
      quote: null,
    });

    for (const saved of ["{", invalidQuote]) {
      await page.evaluate(
        ({ storageKey, saved }) => {
          sessionStorage.setItem(storageKey, saved);
        },
        { storageKey, saved },
      );
      await page.reload();
      await expect(
        page.getByRole("button", { name: "Complete purchase" }),
      ).toBeEnabled();
      expect(
        await page.evaluate((key) => sessionStorage.getItem(key), storageKey),
      ).toBeNull();
    }
  },
);

test(
  "shows checkout errors and clears terminal attempts",
  storefrontBehavior("Checkout", "Rejected purchase and recovery"),
  async ({ page }) => {
    await signInFixture(page);
    await persistOffer(page);
    let quoteUnavailable = true;
    await page.route("**/api/v1/cart/quote", (route) =>
      quoteUnavailable
        ? route.fulfill({ status: 503 })
        : route.fulfill({ json: quote }),
    );
    let code = "price_changed";
    await page.route("**/api/v1/checkout", (route) =>
      route.fulfill({
        status: code === "payment_declined" ? 422 : 409,
        json: { code, message: "Other checkout error" },
      }),
    );
    await page.goto("/checkout");
    await expect(page.getByRole("alert")).toHaveText(
      "Could not calculate your cart.",
    );
    quoteUnavailable = false;
    await page.getByRole("button", { name: "Try again" }).click();
    for (const [failure, message] of [
      [
        "price_changed",
        "A price changed. Recalculate the total before trying again.",
      ],
      [
        "offer_unavailable",
        "An offer is no longer available. Review your cart.",
      ],
      [
        "payment_declined",
        "The simulated payment was declined. Your cart is unchanged.",
      ],
      [
        "idempotency_conflict",
        "This purchase attempt no longer matches the cart. Recalculate the total.",
      ],
      ["other", "Other checkout error"],
    ] as const) {
      code = failure;
      await page.getByRole("button", { name: "Complete purchase" }).click();
      await expect(page.getByRole("alert")).toHaveText(message);
      expect(
        await page.evaluate(() =>
          sessionStorage.getItem("keyharbor.checkout.v1"),
        ),
      ).toBeNull();
    }
  },
);

test(
  "prevents checkout for empty carts and missing prices",
  storefrontBehavior("Checkout", "Unavailable selection"),
  async ({ page }) => {
    await signInFixture(page);
    await page.goto("/checkout");
    await expect(page.getByText("Your cart is empty.")).toBeVisible();
    await persistOffer(page);
    await page.route("**/api/v1/cart/quote", (route) =>
      route.fulfill({
        json: {
          items: [
            { ...available, title: "", sellerName: "", priceCents: null },
          ],
          totalCents: 0,
          currency: "EUR",
        },
      }),
    );
    await page.reload();
    await expect(page.getByText("This offer no longer exists")).toBeVisible();
    await expect(page.getByRole("alert")).toHaveText(
      "Remove unavailable offers before checkout.",
    );
    await expect(
      page.getByRole("button", { name: "Complete purchase" }),
    ).toBeDisabled();
  },
);

test(
  "shows empty and failed order views without exposing a key",
  storefrontBehavior("Orders", "Error and empty states"),
  async ({ page }) => {
    await signInFixture(page);
    await page.route("**/api/v1/auth/logout", (route) =>
      route.fulfill({ status: 503 }),
    );
    let empty = false;
    await page.route("**/api/v1/orders", (route) =>
      empty
        ? route.fulfill({ json: { items: [] } })
        : route.fulfill({ status: 503 }),
    );
    await page.goto("/orders");
    await expect(page.getByRole("alert")).toHaveText(
      "Could not load your orders.",
    );
    empty = true;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("You have no orders yet.")).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("alert")).toHaveText(
      "Could not sign out. Try again.",
    );
    await page.route("**/api/v1/orders/7", (route) =>
      route.fulfill({ status: 404 }),
    );
    await page.goto("/orders/7");
    await expect(page.getByRole("alert")).toHaveText(
      "Could not load this order.",
    );
    await expect(page.getByRole("button", { name: "Reveal key" })).toHaveCount(
      0,
    );
    const demoKey = "MOCK-XXXX-YYYY";
    await page.route("**/api/v1/orders/7", (route) =>
      route.fulfill({
        json: {
          id: 7,
          createdAt: "invalid date",
          totalCents: quote.totalCents,
          currency: quote.currency,
          items: [{ ...available, key: demoKey }],
        },
      }),
    );
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Date unavailable")).toBeVisible();
    await expect(page.getByText(demoKey)).toHaveCount(0);
    await page.getByRole("button", { name: "Reveal key" }).click();
    await expect(page.getByText(demoKey)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Key revealed" }),
    ).toBeDisabled();
  },
);

test(
  "reports a missing app root before rendering",
  storefrontBehavior("Storefront", "Static entry point"),
  async ({ page }) => {
    await page.route("**/store", async (route) => {
      const response = await route.fetch();
      const pageSource = await response.text();
      await route.fulfill({
        response,
        body: pageSource.replace('id="root"', 'id="unavailable"'),
      });
    });
    const failure = page.waitForEvent("pageerror");
    await page.goto("/store");
    expect((await failure).message).toBe("Missing the React root element.");
  },
);
