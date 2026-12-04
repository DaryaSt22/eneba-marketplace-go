import { expect } from "@playwright/test";
import { CatalogPanel } from "./catalog-panel";
import { storefrontBehavior, test as base } from "./reporting";

const test = base.extend<{ catalog: CatalogPanel }>({
  catalog: async ({ page }, use) => {
    await use(new CatalogPanel(page));
  },
});

/** D1-01 covers the visible result of reading products from the marketplace API. */
test(
  "shows the PostgreSQL control product in the browser",
  storefrontBehavior("Catalog", "Browse products"),
  async ({ catalog }) => {
    // Open the seeded storefront and capture its request to the live Go API.
    const response = await catalog.openWithProductResponse();

    // Verify the same-origin response and the visible fields of the stored product.
    expect(response).toEqual({ status: 200, sameOrigin: true });
    const product = catalog.product("Crystal Harbor");
    await expect(product).toBeVisible();
    await expect(product).toContainText("Steam");
    await expect(product).toContainText("EU");
  },
);

/** D1-01 covers the empty result when the API returns no products. */
test(
  "shows an empty state when the catalog has no products",
  storefrontBehavior("Catalog", "Show an empty catalog"),
  async ({ catalog }) => {
    // Give the browser an empty catalog response.
    await catalog.simulateEmptyCatalog();

    // Open the catalog and verify the corresponding status message.
    await catalog.open();
    await expect(catalog.emptyMessage()).toBeVisible();
  },
);

/** D1-01 covers a user-visible error when the catalog cannot be loaded. */
test(
  "shows an error when the catalog API is unavailable",
  storefrontBehavior("Catalog", "Handle an unavailable catalog"),
  async ({ catalog }) => {
    // Give the browser the unavailable-catalog response.
    await catalog.simulateUnavailableCatalog();

    // Open the catalog and verify the corresponding alert.
    await catalog.open();
    await expect(catalog.errorMessage()).toHaveText(
      "Could not load products. Refresh to try again.",
    );
  },
);
