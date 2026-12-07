import { expect } from "@playwright/test";
import { storefrontBehavior, test } from "./reporting";

const productsPath = "/api/v1/products";
const defaultOrder = [
  "Crystal Harbor",
  "Lunar Circuit",
  "Echo Summit",
  "Paper Orbit",
  "Ember Atlas",
  "Tidal Vault",
];
const ascendingOrder = [
  "Paper Orbit",
  "Lantern Transit",
  "Crystal Harbor",
  "Glasswood Trail",
  "Tidal Vault",
  "Canyon Signal",
];

test(
  "applies server sorting and restores the selected order from the URL",
  storefrontBehavior("Catalog", "Sort products and restore the order"),
  async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/store?pageSize=6");
    const sort = page.getByLabel("Sort by");
    const apply = page.getByRole("button", { name: "Apply sort" });
    const cards = page.getByRole("article").getByRole("link");
    await expect(sort).toHaveValue("");
    await expect(cards).toHaveText(defaultOrder);

    for (const [mode, expected] of [
      ["price_asc", ascendingOrder],
      [
        "price_desc",
        [
          "Quartz Colony",
          "Windmill Protocol",
          "Sable Skyway",
          "Drift Observatory",
          "Hollow Voltage",
          "Mossbound Ruins",
        ],
      ],
      [
        "popular",
        [
          "Lunar Circuit",
          "Crystal Harbor",
          "Paper Orbit",
          "Echo Summit",
          "Ember Atlas",
          "Tidal Vault",
        ],
      ],
    ] as const) {
      await sort.selectOption(mode);
      const response = page.waitForResponse(
        (candidate) => {
          const url = new URL(candidate.url());
          return (
            url.pathname === productsPath &&
            url.searchParams.get("sort") === mode
          );
        },
        { timeout: 5000 },
      );
      await apply.click();
      expect((await response).status()).toBe(200);
      expect(new URL(page.url()).searchParams.get("sort")).toBe(mode);
      await expect(sort).toHaveValue(mode);
      await expect(cards).toHaveText([...expected]);
    }

    await page.goBack();
    await expect(sort).toHaveValue("price_desc");
    await expect(cards.first()).toHaveText("Quartz Colony");
    await page.reload();
    await expect(sort).toHaveValue("price_desc");
    await expect(cards.first()).toHaveText("Quartz Colony");

    await sort.selectOption("");
    await apply.click();
    await expect(page).toHaveURL("/store?pageSize=6");
    await expect(cards).toHaveText(defaultOrder);
  },
);

test(
  "keeps search and filters when sorting by relevance on a narrow screen",
  storefrontBehavior("Catalog", "Use sorting with searches and filters"),
  async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 900 });
    await page.goto("/search?q=E&platform=Steam&region=NA&pageSize=3");
    const sort = page.getByLabel("Sort by");
    const apply = page.getByRole("button", { name: "Apply sort" });
    await expect(sort).toHaveValue("");
    await sort.focus();
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowDown");
    await expect(sort).toHaveValue("relevance");
    await apply.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("link", { name: "Echo Summit" })).toBeVisible();
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
      q: "E",
      platform: "Steam",
      region: "NA",
      sort: "relevance",
      pageSize: "3",
    });

    await page.getByRole("link", { name: "Clear filters" }).click();
    const cards = page.getByRole("article").getByRole("link");
    await expect(cards).toHaveText([
      "Echo Summit",
      "Ember Atlas",
      "Paper Orbit",
    ]);
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
      q: "E",
      sort: "relevance",
      pageSize: "3",
    });

    await page.getByLabel("Search games").fill("harbor");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(cards).toHaveText(["Crystal Harbor"]);
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
      q: "harbor",
      sort: "relevance",
      pageSize: "3",
    });

    await page.getByRole("button", { name: "Filters", exact: true }).click();
    const filters = page.getByRole("form", { name: "Catalog filters" });
    await filters.getByLabel("Maximum price (€)").fill("8");
    await filters.getByRole("button", { name: "Apply filters" }).click();
    await expect(page.getByText("No games match these filters.")).toBeVisible();
    await expect(sort).toHaveValue("relevance");
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
      q: "harbor",
      sort: "relevance",
      pageSize: "3",
      maxPriceCents: "800",
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(360);
  },
);

test(
  "ignores unknown sorting in shared URLs and keeps the unfiltered empty state",
  storefrontBehavior("Catalog", "Recover from an invalid sort mode"),
  async ({ page }) => {
    const response = page.waitForResponse(
      (candidate) => new URL(candidate.url()).pathname === productsPath,
      { timeout: 5000 },
    );
    await page.goto("/store?sort=constructor&platform=GOG&pageSize=9");
    const reply = await response;
    const sort = page.getByLabel("Sort by");
    expect(reply.status()).toBe(200);
    expect(Object.fromEntries(new URL(reply.url()).searchParams)).toEqual({
      platform: "GOG",
      pageSize: "9",
    });
    await expect(sort).toHaveValue("");
    await expect(page.getByRole("article").getByRole("link")).toHaveText([
      "Lunar Circuit",
      "Paper Orbit",
      "Tidal Vault",
      "Brass Meridian",
      "Copper Dunes",
      "Glasswood Trail",
      "Lantern Transit",
      "Quartz Colony",
      "Velvet Monsoon",
    ]);

    await page.route(
      (url) =>
        url.pathname === productsPath &&
        url.searchParams.get("sort") === "popular",
      (route) =>
        route.fulfill({
          json: { items: [], total: 0, page: 1, pageSize: 9, totalPages: 0 },
        }),
    );
    await page.goto("/store?sort=popular");
    await expect(sort).toHaveValue("popular");
    await expect(page.getByRole("status")).toHaveText("No products yet.");
    await expect(page.getByRole("link", { name: "Clear filters" })).toHaveCount(
      0,
    );
  },
);
