import { expect, type Page } from "@playwright/test";
import { storefrontBehavior, test } from "./reporting";

const cards = Array.from({ length: 24 }, (_, index) => {
  const id = index + 1;
  return {
    id,
    slug: `archive-entry-${id}`,
    title: `Archive Entry ${id}`,
    platform: "Steam",
    region: "EU",
    minPriceCents: 899,
  };
});

async function expectDesktopGrid(page: Page) {
  const tiles = page.getByRole("article");
  const filters = page.getByRole("form", { name: "Catalog filters" });
  await expect(tiles).toHaveCount(9);
  await expect(filters).toBeVisible();

  const boxes = await tiles.evaluateAll((elements) =>
    elements.map((element) => {
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return { left, top, right, bottom };
    }),
  );
  expect(new Set(boxes.map((box) => Math.round(box.left))).size).toBe(3);
  expect(new Set(boxes.map((box) => Math.round(box.top))).size).toBe(3);
  expect(boxes[8].bottom).toBeLessThanOrEqual(900);

  const filtersBox = await filters.boundingBox();
  const sortButton = await page
    .getByRole("button", { name: "Apply sort" })
    .boundingBox();
  expect(filtersBox).not.toBeNull();
  expect(sortButton).not.toBeNull();
  expect(Math.abs(filtersBox!.y - boxes[0].top)).toBeLessThanOrEqual(1);
  expect(sortButton!.y + sortButton!.height).toBeLessThan(boxes[0].top);
  expect(
    Math.abs(sortButton!.x + sortButton!.width - boxes[2].right),
  ).toBeLessThanOrEqual(1);
}

test(
  "shows a three-by-three desktop catalog and keeps nine results per page",
  storefrontBehavior("Catalog", "Browse nine games in each desktop page"),
  async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.route("**/api/v1/products?**", async (route) => {
      const { searchParams } = new URL(route.request().url());
      const pageNumber = Number(searchParams.get("page") ?? 1);
      const pageSize = Number(searchParams.get("pageSize") ?? 24);
      const offset = (pageNumber - 1) * pageSize;
      await route.fulfill({
        json: {
          items: cards.slice(offset, offset + pageSize),
          page: pageNumber,
          pageSize,
          total: cards.length,
          totalPages: Math.ceil(cards.length / pageSize),
        },
      });
    });

    await page.goto("/store");
    await expectDesktopGrid(page);
    const pagination = page.getByRole("navigation", {
      name: "Catalog pagination",
    });
    const next = pagination.getByRole("link", { name: "Next page" });
    await expect(pagination.getByText("Page 1 of 3")).toBeVisible();
    await next.click();
    await expectDesktopGrid(page);
    await expect(page.getByRole("article").first()).toContainText(
      "Archive Entry 10",
    );
    await next.click();
    await expect(page.getByRole("article")).toHaveCount(6);
    await expect(page.getByRole("article").first()).toContainText(
      "Archive Entry 19",
    );

    await page.goto("/search?q=Archive&platform=Steam");
    await expectDesktopGrid(page);
    await expect(
      page.getByRole("heading", { name: "Search results" }),
    ).toBeVisible();
    await expect(
      page.getByRole("list", { name: "Active filters" }),
    ).toBeVisible();

    await page.setViewportSize({ width: 360, height: 900 });
    const tiles = page.getByRole("article");
    await expect(tiles).toHaveCount(9);
    const columns = await tiles.evaluateAll(
      (elements) =>
        new Set(elements.map((element) => element.getBoundingClientRect().left))
          .size,
    );
    expect(columns).toBe(1);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(360);
  },
);
