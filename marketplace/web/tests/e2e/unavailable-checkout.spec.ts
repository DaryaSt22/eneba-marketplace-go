import { expect } from "@playwright/test";
import type { CartQuote } from "../../src/purchase-api";
import { savePageCoverage } from "./coverage";
import { storefrontBehavior, test } from "./reporting";
import {
  CartPanel,
  SellerOffers,
  StorefrontHeader,
} from "./storefront-controls";

test(
  "blocks Enter on Checkout until the unavailable offer is removed",
  storefrontBehavior("Cart", "Block checkout for an unavailable offer"),
  async ({ page }) => {
    const offers = new SellerOffers(page);
    const header = new StorefrontHeader(page);
    const cart = new CartPanel(page);
    await offers.openProduct("crystal-harbor");
    await offers.choose("Harbor Games");
    await offers.choose("North Shore Keys");

    // Simulate one seller running out of stock after both offers were added.
    await page.route("**/api/v1/cart/quote", async (route) => {
      const response = await route.fetch();
      const quote: CartQuote = await response.json();
      const items = quote.items.map((item) =>
        item.sellerName === "North Shore Keys"
          ? { ...item, available: false }
          : item,
      );
      const totalCents = items.reduce(
        (total, item) => total + (item.available ? (item.priceCents ?? 0) : 0),
        0,
      );
      await route.fulfill({ response, json: { ...quote, items, totalCents } });
    });
    await header.openCart();
    const unavailable = cart.sellerItem("North Shore Keys");
    await expect(unavailable).toContainText("Out of stock");
    await savePageCoverage(page);

    const summary = page.getByRole("complementary", { name: "Cart summary" });
    const checkout = summary.getByText("Checkout", { exact: true });
    await expect(checkout).toBeDisabled();
    await checkout.focus();
    const keyboardFocus = await checkout.evaluate(
      (control) => control === document.activeElement,
    );
    await page.keyboard.press("Enter");
    expect(keyboardFocus).toBe(false);
    await expect(page).toHaveURL(/\/cart$/);

    // Removing the blocked offer restores checkout for the remaining seller.
    await unavailable.getByRole("button", { name: /^Remove/ }).click();
    const availableCheckout = summary.getByRole("link", { name: "Checkout" });
    await expect(availableCheckout).toBeEnabled();
    await availableCheckout.press("Enter");
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fcheckout$/);
  },
);
