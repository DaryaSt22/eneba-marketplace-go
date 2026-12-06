import { expect } from "@playwright/test";
import { CatalogPanel } from "./catalog-panel";
import { savePageCoverage } from "./coverage";
import { PurchaseFlow } from "./purchase-flow";
import { storefrontBehavior, test as base } from "./reporting";
import {
  CartPanel,
  SellerOffers,
  StorefrontChecks,
  StorefrontHeader,
} from "./storefront-controls";

const test = base.extend<{
  catalog: CatalogPanel;
  header: StorefrontHeader;
  offers: SellerOffers;
  cart: CartPanel;
  purchase: PurchaseFlow;
  checks: StorefrontChecks;
  otherTab: { header: StorefrontHeader; offers: SellerOffers; cart: CartPanel };
}>({
  catalog: async ({ page }, use) => use(new CatalogPanel(page)),
  header: async ({ page }, use) => use(new StorefrontHeader(page)),
  offers: async ({ page }, use) => use(new SellerOffers(page)),
  cart: async ({ page }, use) => use(new CartPanel(page)),
  purchase: async ({ page }, use) => use(new PurchaseFlow(page)),
  checks: async ({ page }, use) => use(new StorefrontChecks(page)),
  otherTab: async ({ context }, use) => {
    const page = await context.newPage();
    try {
      await use({
        header: new StorefrontHeader(page),
        offers: new SellerOffers(page),
        cart: new CartPanel(page),
      });
    } finally {
      await savePageCoverage(page);
      await page.close();
    }
  },
});

/** EN-05 and EN-06: a buyer completes checkout and reopens the private order. */
test(
  "buys a key and reopens the order after signing in again",
  storefrontBehavior("Checkout", "Complete and revisit an order", [
    { type: "private-evidence" },
  ]),
  async ({ offers, header, cart, purchase }) => {
    const email = `buyer-${Date.now()}-${Math.random().toString(16).slice(2)}@example.test`;
    const password = "Mvp-demo-passphrase-47";

    // Add a stocked offer as a guest and proceed from the persisted cart.
    await offers.openProduct("crystal-harbor");
    await offers.choose("Harbor Games");
    await header.openCart();
    await expect(cart.items()).toHaveCount(1);
    await purchase.startCheckout();

    // Register from the sign-in screen and return to the server quote.
    await purchase.openRegistration();
    await purchase.register(email, password);
    await expect(cart.items()).toHaveCount(1);

    // Lose the committed response, reload, and safely replay the same purchase.
    await purchase.loseFirstPurchaseResponse();
    await purchase.reloadCheckout();

    // Complete the replay and prove a concealed key was issued.
    await purchase.completePurchase(200);
    await expect(purchase.orderItems()).toHaveCount(1);
    await expect(purchase.orderItems().first()).toContainText("Crystal Harbor");
    await expect(purchase.revealKeyButton()).toHaveCount(1);
    await expect(header.cartLink()).toHaveText(/Cart\s*0/);

    // Sign out, sign in again, and reopen the same private order from history.
    await purchase.openOrders();
    await purchase.logout();
    await purchase.loginForOrders(email, password);
    await purchase.openFirstOrder();
    await expect(purchase.orderItems()).toHaveCount(1);
    await expect(purchase.revealKeyButton()).toHaveCount(1);
  },
);

/** D1-02: the homepage renders the dedicated selection from the same-origin API. */
test(
  "shows the seeded bestseller selection on the homepage",
  storefrontBehavior("Catalog", "Bestsellers"),
  async ({ catalog, page }) => {
    // Open the homepage and observe its selection request.
    const response = await catalog.openWithBestsellers();

    expect(response).toEqual({ status: 200, sameOrigin: true });
    const selection = page.getByRole("region", { name: "Bestsellers" });
    await expect(
      selection.getByRole("link", { name: "Crystal Harbor", exact: true }),
    ).toBeVisible();
    await expect(
      selection.getByRole("link", { name: "Echo Summit", exact: true }),
    ).toHaveCount(0);
  },
);

/** D1-03: a direct product URL opens the requested seller offer list. */
test(
  "opens a product and its sellers from a direct link",
  storefrontBehavior("Product details", "Seller offers"),
  async ({ offers }) => {
    // Navigate directly to the seeded product rather than via the catalog.
    await offers.openProduct("crystal-harbor");

    // Verify a specific offer from the requested product.
    await expect(offers.offer("Harbor Games")).toContainText("€8.99");
  },
);

/** D1-03 and EN-05: distinct seller offers survive updates in two open tabs. */
test(
  "keeps both Crystal Harbor offers added in two tabs after reload",
  storefrontBehavior("Cart", "Keep offers from multiple tabs"),
  async ({ header, offers, otherTab }) => {
    // Open the same product in both tabs before changing their shared cart.
    await Promise.all([
      offers.openProduct("crystal-harbor"),
      otherTab.offers.openProduct("crystal-harbor"),
    ]);
    await expect(offers.offer("Harbor Games")).toBeVisible();
    await expect(otherTab.offers.offer("North Shore Keys")).toBeVisible();

    // Add a different seller in each tab without reloading either product page.
    await offers.choose("Harbor Games");
    await expect(header.cartLink()).toHaveText(/Cart\s*1/);
    await otherTab.offers.choose("North Shore Keys");
    await otherTab.header.openCart();
    await expect(otherTab.cart.items()).toHaveCount(2);

    // Verify that both distinct offers and their prices survive a fresh document.
    await otherTab.cart.reload();
    await expect(otherTab.cart.items()).toHaveCount(2);
    await expect(otherTab.cart.sellerItem("Harbor Games")).toContainText(
      "€8.99",
    );
    await expect(otherTab.cart.sellerItem("North Shore Keys")).toContainText(
      "€10.99",
    );
    await expect(header.cartLink()).toHaveText(/Cart\s*2/);
  },
);

for (const width of [360, 1280]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    /** D1-02, D1-03 and EN-07: the selected offer survives navigation and reload. */
    test(
      "keeps the selected seller and price after reloading the cart",
      storefrontBehavior("Cart", "Restore the selected offer"),
      async ({ catalog, header, offers, cart, checks }) => {
        // Search from the homepage and open the matching game.
        await catalog.open("/");
        await header.search("CRYSTAL");
        await expect(catalog.product("Echo Summit")).toHaveCount(0);
        expect(await checks.fitsViewport()).toBe(true);
        await catalog.openProduct("Crystal Harbor");

        // Choose the second seller from the real API and open the cart.
        await offers.choose("North Shore Keys");
        expect(await checks.fitsViewport()).toBe(true);
        await header.openCart();
        await expect(cart.items()).toHaveCount(1);

        // Reload and verify the exact offer and its current price.
        await cart.reload();
        await expect(cart.items()).toHaveCount(1);
        await expect(cart.items().first()).toContainText("Crystal Harbor");
        await expect(cart.items().first()).toContainText("North Shore Keys");
        await expect(cart.items().first()).toContainText("€10.99");
        expect(await checks.fitsViewport()).toBe(true);
        expect(checks.errors).toEqual([]);
      },
    );
  });
}
