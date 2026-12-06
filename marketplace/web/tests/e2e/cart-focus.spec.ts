import { expect } from "@playwright/test";
import { storefrontBehavior, test } from "./reporting";
import {
  CartPanel,
  SellerOffers,
  StorefrontHeader,
} from "./storefront-controls";

for (const width of [360, 1280]) {
  test(
    `moves keyboard focus to Cart after adding an offer at ${width} px`,
    storefrontBehavior(
      "Cart",
      "Continue to the cart after a keyboard selection",
    ),
    async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const offers = new SellerOffers(page);
      const header = new StorefrontHeader(page);
      await offers.openProduct("crystal-harbor");

      const secondSeller = offers.offer("North Shore Keys");
      await secondSeller.getByRole("button", { name: "Add to cart" }).focus();
      await page.keyboard.press(width === 360 ? "Space" : "Enter");

      await expect(
        secondSeller.getByRole("button", { name: "In cart" }),
      ).toBeDisabled();
      await expect(header.cartLink()).toHaveAccessibleName("Cart 1");
      await expect(header.cartLink()).toBeFocused();
      await expect(page).toHaveURL("/products/crystal-harbor");

      await page.keyboard.press("Enter");
      await expect(page).toHaveURL("/cart");
      await expect(
        new CartPanel(page).sellerItem("North Shore Keys"),
      ).toBeVisible();
    },
  );
}
