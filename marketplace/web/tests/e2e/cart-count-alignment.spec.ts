import { expect, type Locator } from "@playwright/test";
import { storefrontBehavior, test } from "./reporting";
import {
  CartPanel,
  SellerOffers,
  StorefrontHeader,
} from "./storefront-controls";

async function badgeOffsets(cart: Locator) {
  const screenshot = await cart.screenshot({ scale: "css" });

  return cart.evaluate(async (_, png) => {
    const bytes = Uint8Array.from(atob(png), (character) =>
      character.charCodeAt(0),
    );
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const { width, height } = bitmap;
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not inspect the Cart link");
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const { data } = context.getImageData(0, 0, width, height);

    function bounds(
      name: string,
      matches: (red: number, green: number, blue: number) => boolean,
      x1: number,
      x2: number,
      y1: number,
      y2: number,
    ) {
      let left = width;
      let right = -1;
      let top = height;
      let bottom = -1;
      for (let y = y1; y < y2; y++) {
        for (let x = x1; x < x2; x++) {
          const pixel = (y * width + x) * 4;
          if (matches(data[pixel], data[pixel + 1], data[pixel + 2])) {
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
          }
        }
      }
      if (right < 0) throw new Error(`The Cart link ${name} is missing`);
      return { left, right, top, bottom };
    }

    const circle = bounds(
      "yellow badge",
      (red, green, blue) => red === 255 && green === 216 && blue === 77,
      Math.floor(width / 2),
      width - 2,
      2,
      height - 2,
    );
    const label = bounds(
      "white label",
      (red, green, blue) => red > 220 && green > 220 && blue > 220,
      2,
      circle.left,
      2,
      height - 2,
    );
    const digit = bounds(
      "dark digit",
      (red, green, blue) => red < 100 && green < 100 && blue < 100,
      circle.left + 4,
      circle.right - 3,
      circle.top + 4,
      circle.bottom - 3,
    );

    return {
      digitX: (digit.left + digit.right - circle.left - circle.right) / 2,
      digitY: (digit.top + digit.bottom - circle.top - circle.bottom) / 2,
      labelY: (label.top + label.bottom - circle.top - circle.bottom) / 2,
      frameY: (circle.top + circle.bottom + 1 - height) / 2,
    };
  }, screenshot.toString("base64"));
}

const viewports = [360, 1280];
const fonts = ["site font", "fallback font"] as const;

for (const width of viewports) {
  for (const font of fonts) {
    test(
      `centers the Cart badge and its digit at ${width} px with the ${font}`,
      storefrontBehavior("Cart", "Align the badge with the Cart label"),
      async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        const offers = new SellerOffers(page);
        const cart = new StorefrontHeader(page).cartLink();
        await offers.openProduct("crystal-harbor");
        if (font === "fallback font") {
          await page.addStyleTag({
            content:
              '.header-nav .cart-link { font-family: "Liberation Sans", sans-serif; }',
          });
        }

        await expect(cart).toHaveAccessibleName("Cart 0");
        const empty = await badgeOffsets(cart);

        await offers
          .offer("North Shore Keys")
          .getByRole("button", { name: "Add to cart" })
          .click();
        await expect(cart).toHaveAccessibleName("Cart 1");
        const filled = await badgeOffsets(cart);

        for (const [digit, offsets] of [
          ["0", empty],
          ["1", filled],
        ] as const) {
          for (const [feature, offset] of Object.entries(offsets)) {
            expect
              .soft(Math.abs(offset), `Cart ${digit} ${feature} offset`)
              .toBeLessThanOrEqual(0.5);
          }
        }

        await cart.click();
        await expect(page).toHaveURL("/cart");
        await expect(
          new CartPanel(page).sellerItem("North Shore Keys"),
        ).toBeVisible();
      },
    );
  }
}
