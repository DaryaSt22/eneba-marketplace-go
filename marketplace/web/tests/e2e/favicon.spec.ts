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
    const frames: string[] = [];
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
      frames.push(icon.subarray(offset, offset + length).toString("base64"));
    }

    const centers = await page.evaluate(async (images) => {
      return Promise.all(
        images.map(async (png) => {
          const image = new Image();
          image.src = "data:image/png;base64," + png;
          await image.decode();
          const size = image.naturalWidth;
          const canvas = new OffscreenCanvas(size, size);
          const context = canvas.getContext("2d");
          if (!context) throw new Error("Cannot inspect the favicon artwork.");
          context.drawImage(image, 0, 0);
          const { data } = context.getImageData(0, 0, size, size);
          let left = size;
          let right = -1;
          let top = size;
          let bottom = -1;
          for (let pixel = 0; pixel < size * size; pixel++) {
            // Use the dark letter rather than the yellow tile or transparent corners.
            if (data[pixel * 4] < 128 && data[pixel * 4 + 3] > 240) {
              const x = pixel % size;
              const y = Math.floor(pixel / size);
              left = Math.min(left, x);
              right = Math.max(right, x);
              top = Math.min(top, y);
              bottom = Math.max(bottom, y);
            }
          }
          if (left > right)
            throw new Error("The favicon is missing its letter.");
          return {
            size,
            horizontal: Math.abs(left + right - (size - 1)) / 2,
            vertical: Math.abs(top + bottom - (size - 1)) / 2,
          };
        }),
      );
    }, frames);
    for (const { size, horizontal, vertical } of centers) {
      expect(horizontal, `${size}px horizontal ink offset`).toBeLessThanOrEqual(
        1,
      );
      expect(vertical, `${size}px vertical ink offset`).toBeLessThanOrEqual(1);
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
