import { expect } from "@playwright/test";
import { storefrontBehavior, test } from "./reporting";

const favicon = "/favicon.ico";
const sizes = [16, 32, 48];

test(
  "serves the KeyHarbor favicon on the home page and direct storefront routes",
  storefrontBehavior("Branding", "Display the KeyHarbor favicon"),
  async ({ page }) => {
    for (const route of ["/", "/products/crystal-harbor/"]) {
      await page.goto(route);
      const icon = page.locator('head link[rel="icon"]');
      await expect(icon).toHaveAttribute("href", favicon);
      await expect(icon).toHaveAttribute(
        "sizes",
        sizes.map((size) => `${size}x${size}`).join(" "),
      );
    }

    const response = await page.request.get(favicon);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toMatch(
      /^image\/(x-icon|vnd\.microsoft\.icon)\b/,
    );
    const icon = await response.body();
    expect(icon.readUInt16LE(0)).toBe(0);
    expect(icon.readUInt16LE(2)).toBe(1);
    expect(icon.readUInt16LE(4)).toBe(sizes.length);
    for (const [index, size] of sizes.entries()) {
      const entry = 6 + index * 16;
      expect([icon[entry], icon[entry + 1]]).toEqual([size, size]);
      const offset = icon.readUInt32LE(entry + 12);
      const length = icon.readUInt32LE(entry + 8);
      expect(offset + length).toBeLessThanOrEqual(icon.length);
      expect(icon.toString("ascii", offset + 12, offset + 16)).toBe("IHDR");
      expect([
        icon.readUInt32BE(offset + 16),
        icon.readUInt32BE(offset + 20),
      ]).toEqual([size, size]);
    }

    const dimensions = await page.evaluate(async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    }, favicon);
    expect(sizes).toContain(dimensions[0]);
    expect(dimensions[1]).toBe(dimensions[0]);
  },
);
