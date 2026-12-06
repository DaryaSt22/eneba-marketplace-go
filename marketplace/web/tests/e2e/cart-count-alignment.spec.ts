import { expect, type Locator } from "@playwright/test";
import { storefrontBehavior, test } from "./reporting";
import {
  CartPanel,
  SellerOffers,
  StorefrontHeader,
} from "./storefront-controls";

async function digitOffset(badge: Locator) {
  const screenshot = await badge.screenshot({ scale: "css" });

  return badge.evaluate(async (_, png) => {
    const bytes = Uint8Array.from(atob(png), (character) =>
      character.charCodeAt(0),
    );
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const { width, height } = bitmap;
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not inspect the cart badge");
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const { data } = context.getImageData(0, 0, width, height);

    let left = width;
    let right = -1;
    let top = height;
    let bottom = -1;
    // Inspect the dark digit inside the solid yellow center of the badge.
    for (let y = 4; y < height - 4; y++) {
      for (let x = 4; x < width - 4; x++) {
        const pixel = (y * width + x) * 4;
        if (
          data[pixel] < 100 &&
          data[pixel + 1] < 100 &&
          data[pixel + 2] < 100
        ) {
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
      }
    }
    if (right < 0) throw new Error("The cart badge digit is missing");

    return {
      horizontal: (left + right + 1 - width) / 2,
      vertical: (top + bottom + 1 - height) / 2,
    };
  }, screenshot.toString("base64"));
}

for (const width of [360, 1280]) {
  test(
    `centers the cart count before and after adding an offer at ${width} px`,
    storefrontBehavior("Cart", "Keep the cart count centered"),
    async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const offers = new SellerOffers(page);
      const cart = new StorefrontHeader(page).cartLink();
      const badge = cart.locator(".cart-count");
      await offers.openProduct("crystal-harbor");

      await expect(badge).toHaveText("0");
      const empty = await digitOffset(badge);

      await offers
        .offer("North Shore Keys")
        .getByRole("button", { name: "Add to cart" })
        .click();
      await expect(cart).toHaveAccessibleName("Cart 1");
      const filled = await digitOffset(badge);

      for (const [digit, offset] of [
        ["0", empty],
        ["1", filled],
      ] as const) {
        expect
          .soft(Math.abs(offset.horizontal), `${digit} horizontal offset`)
          .toBeLessThanOrEqual(0.5);
        expect
          .soft(Math.abs(offset.vertical), `${digit} vertical offset`)
          .toBeLessThanOrEqual(0.5);
      }

      await cart.click();
      await expect(page).toHaveURL("/cart");
      await expect(
        new CartPanel(page).sellerItem("North Shore Keys"),
      ).toBeVisible();
    },
  );
}
