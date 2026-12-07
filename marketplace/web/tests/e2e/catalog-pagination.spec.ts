import { expect } from "@playwright/test";
import { storefrontBehavior, test } from "./reporting";

const productsPath = "/api/v1/products";
const pageOne = [
  "Crystal Harbor",
  "Lunar Circuit",
  "Echo Summit",
  "Paper Orbit",
  "Ember Atlas",
  "Tidal Vault",
  "Aurora Relay",
  "Brass Meridian",
  "Canyon Signal",
];
const pageTwo = [
  "Clockwork Fen",
  "Copper Dunes",
  "Drift Observatory",
  "Frostline Courier",
  "Glasswood Trail",
  "Hollow Voltage",
  "Inkstone Isles",
  "Lantern Transit",
  "Mossbound Ruins",
];
const pageThree = [
  "Neon Switchyard",
  "Quartz Colony",
  "Red Mesa Archive",
  "Sable Skyway",
  "Velvet Monsoon",
  "Windmill Protocol",
];

test(
  "loads the next catalog page from the API and restores it from the URL",
  storefrontBehavior("Catalog", "Browse pages and restore the current page"),
  async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/store");
    const pagination = page.getByRole("navigation", {
      name: "Catalog pagination",
    });
    const next = pagination.getByRole("link", { name: "Next page" });
    const previous = pagination.getByRole("link", { name: "Previous page" });
    const cards = page.getByRole("article").getByRole("link");
    await expect(pagination.getByText("Page 1 of 3")).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("24 games");
    await expect(cards).toHaveText(pageOne);
    await expect(previous).toHaveCount(0);

    const response = page.waitForResponse(
      (candidate) => {
        const url = new URL(candidate.url());
        return (
          url.pathname === productsPath && url.searchParams.get("page") === "2"
        );
      },
      { timeout: 5000 },
    );
    await next.click();
    const reply = await response;
    expect(reply.status()).toBe(200);
    expect(new URL(reply.url()).searchParams.get("pageSize")).toBe("9");
    await expect(page).toHaveURL("/store?page=2");
    await expect(pagination.getByText("Page 2 of 3")).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("24 games");
    await expect(cards).toHaveText(pageTwo);
    await expect(next).toBeVisible();

    await page.reload();
    await expect(cards).toHaveText(pageTwo);
    await page.goBack();
    await expect(page).toHaveURL("/store");
    await expect(cards).toHaveText(pageOne);
    await next.click();
    await previous.click();
    await expect(page).toHaveURL("/store");
    await expect(cards).toHaveText(pageOne);

    await next.click();
    await next.click();
    await expect(pagination.getByText("Page 3 of 3")).toBeVisible();
    await expect(cards).toHaveText(pageThree);
    await expect(page.locator("article .product-art-sheet")).toHaveCount(6);
    await expect(next).toHaveCount(0);
  },
);

test(
  "keeps the active criteria on mobile page links and resets the page after changes",
  storefrontBehavior("Catalog", "Page filtered and sorted search results"),
  async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 900 });
    await page.goto(
      "/search?q=a&platform=Steam&region=EU&sort=price_asc&pageSize=1",
    );
    const pagination = page.getByRole("navigation", {
      name: "Catalog pagination",
    });
    const next = pagination.getByRole("link", { name: "Next page" });
    const cards = page.getByRole("article").getByRole("link");
    const criteria = { q: "a", platform: "Steam", region: "EU", pageSize: "1" };
    const parameters = () =>
      Object.fromEntries(new URL(page.url()).searchParams);

    await expect(pagination.getByText("Page 1 of 2")).toBeVisible();
    await expect(cards).toHaveText(["Crystal Harbor"]);
    await next.focus();
    await page.keyboard.press("Enter");
    await expect(cards).toHaveText(["Ember Atlas"]);
    expect(parameters()).toEqual({ ...criteria, sort: "price_asc", page: "2" });

    await page.getByLabel("Sort by").selectOption("price_desc");
    await page.getByRole("button", { name: "Apply sort" }).click();
    await expect(pagination.getByText("Page 1 of 2")).toBeVisible();
    await expect(cards).toHaveText(["Ember Atlas"]);
    expect(parameters()).toEqual({ ...criteria, sort: "price_desc" });
    await next.click();
    await expect(cards).toHaveText(["Crystal Harbor"]);

    await page.getByRole("button", { name: "Filters", exact: true }).click();
    const filters = page.getByRole("form", { name: "Catalog filters" });
    await filters.getByLabel("Maximum price (€)").fill("14.99");
    await filters.getByRole("button", { name: "Apply filters" }).click();
    await expect(pagination.getByText("Page 1 of 2")).toBeVisible();
    expect(parameters()).toEqual({
      ...criteria,
      sort: "price_desc",
      maxPriceCents: "1499",
    });

    await next.click();
    await expect(cards).toHaveText(["Crystal Harbor"]);
    await page.getByRole("link", { name: "Clear filters" }).click();
    await expect(pagination.getByText(/^Page 1 of \d+$/)).toBeVisible();
    expect(parameters()).toEqual({ q: "a", pageSize: "1", sort: "price_desc" });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(360);

    await next.click();
    await expect(cards).toHaveCount(1);
    expect(parameters().page).toBe("2");
    await page.getByLabel("Search games").fill("paper");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(cards).toHaveText(["Paper Orbit"]);
    expect(parameters()).toEqual({
      q: "paper",
      pageSize: "1",
      sort: "price_desc",
    });
    await expect(pagination).toHaveCount(0);
  },
);

test(
  "offers a way back from an out-of-range link and keeps a true empty search state",
  storefrontBehavior("Catalog", "Recover from page links outside the results"),
  async ({ page }) => {
    await page.goto("/store?sort=price_asc&page=99&pageSize=2");
    const pagination = page.getByRole("navigation", {
      name: "Catalog pagination",
    });
    const cards = page.getByRole("article").getByRole("link");
    await expect(page.getByRole("status")).toHaveText(
      "This page has no games.",
    );
    await expect(cards).toHaveCount(0);
    await expect(pagination).toHaveCount(0);

    await page.getByRole("link", { name: "Go to first page" }).click();
    await expect(cards).toHaveText(["Paper Orbit", "Lantern Transit"]);
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
      sort: "price_asc",
      pageSize: "2",
    });
    await pagination.getByRole("link", { name: "Next page" }).click();
    await expect(cards).toHaveText(["Crystal Harbor", "Glasswood Trail"]);
    await expect(
      pagination.getByRole("link", { name: "Previous page" }),
    ).toBeVisible();
    await expect(
      pagination.getByRole("link", { name: "Next page" }),
    ).toBeVisible();

    await page.goto("/search?q=Ghost&page=2&pageSize=2");
    await expect(page.getByRole("status")).toHaveText(
      "No games match this search.",
    );
    await expect(
      page.getByRole("link", { name: "Go to first page" }),
    ).toHaveCount(0);
    await expect(pagination).toHaveCount(0);
  },
);
