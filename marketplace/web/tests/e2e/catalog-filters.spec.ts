import { expect } from "@playwright/test";
import { savePageCoverage } from "./coverage";
import { storefrontBehavior, test } from "./reporting";

const productsPath = "/api/v1/products";
const rangeError = "Minimum price must be no higher than maximum price.";
const priceError = "Enter a valid euro price with up to two decimal places.";

test(
  "applies combined catalog filters through the API and restores them on reload",
  storefrontBehavior("Catalog", "Filter by platform, region, and price"),
  async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/store");
    const filters = page.getByRole("form", { name: "Catalog filters" });
    const crystal = page.getByRole("link", { name: "Crystal Harbor" });
    await expect(filters).toBeVisible();
    await expect(crystal).toBeVisible();
    const filterBox = await filters.boundingBox();
    const productBox = await page.getByRole("article").first().boundingBox();
    expect(filterBox!.x + filterBox!.width).toBeLessThan(productBox!.x);

    await filters.getByLabel("Platform").fill("Steam");
    await filters.getByLabel("Region").fill("EU");
    await filters.getByLabel("Minimum price (€)").fill("8,99");
    await filters.getByLabel("Maximum price (€)").fill("9");
    const response = page.waitForResponse(
      (candidate) =>
        new URL(candidate.url()).pathname === productsPath &&
        new URL(candidate.url()).searchParams.has("platform"),
      { timeout: 5000 },
    );
    await filters.getByRole("button", { name: "Apply filters" }).click();
    const reply = await response;
    const expected = {
      platform: "Steam",
      region: "EU",
      minPriceCents: "899",
      maxPriceCents: "900",
    };
    expect(reply.status()).toBe(200);
    expect(Object.fromEntries(new URL(reply.url()).searchParams)).toEqual({
      ...expected,
      pageSize: "9",
    });
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual(
      expected,
    );
    await expect(page.getByRole("status")).toHaveText("1 game");
    await expect(crystal).toBeVisible();
    await expect(page.getByRole("article")).toHaveCount(1);

    await page.reload();
    await expect(filters.getByLabel("Platform")).toHaveValue("Steam");
    await expect(filters.getByLabel("Region")).toHaveValue("EU");
    await expect(filters.getByLabel("Minimum price (€)")).toHaveValue("8.99");
    await expect(filters.getByLabel("Maximum price (€)")).toHaveValue("9.00");
    await expect(page.getByRole("status")).toHaveText("1 game");
  },
);

test(
  "opens filters with the keyboard and keeps them when changing the search",
  storefrontBehavior("Catalog", "Filter and clear searches on a narrow screen"),
  async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 900 });
    await page.goto("/search?q=harbor");
    const toggle = page.getByRole("button", { name: "Filters", exact: true });
    const filters = page.getByRole("form", { name: "Catalog filters" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(filters).toBeHidden();
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(filters).toBeVisible();
    await filters.getByLabel("Platform").fill("GOG");
    await filters.getByLabel("Maximum price (€)").fill("9.00");
    await filters.getByRole("button", { name: "Apply filters" }).click();

    await expect(page.getByText("No games match these filters.")).toBeVisible();
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
      q: "harbor",
      platform: "GOG",
      maxPriceCents: "900",
    });
    await expect(filters).toBeHidden();
    const active = page.getByRole("list", { name: "Active filters" });
    await expect(active).toContainText("Platform GOG");
    await expect(active).toContainText("Max €9.00");

    await page.getByLabel("Search games").fill("paper");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByRole("link", { name: "Paper Orbit" })).toBeVisible();
    await expect(active).toContainText("Platform GOG");
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
      q: "paper",
      platform: "GOG",
      maxPriceCents: "900",
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(360);

    await page.getByRole("link", { name: "Clear filters" }).click();
    await expect(page).toHaveURL("/search?q=paper");
    await expect(active).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Paper Orbit" })).toBeVisible();

    await page.goBack();
    await expect(active).toContainText("Platform GOG");
    await expect(page.getByRole("link", { name: "Paper Orbit" })).toBeVisible();
  },
);

test(
  "explains invalid euro prices and retries the active filters on API failure",
  storefrontBehavior("Catalog", "Validate prices and retry filtered results"),
  async ({ page }) => {
    let calls = 0;
    await page.route(
      (url) =>
        url.pathname === productsPath &&
        url.searchParams.get("minPriceCents") === "1299",
      (route) => {
        calls += 1;
        return calls === 1 ? route.fulfill({ status: 503 }) : route.continue();
      },
    );
    await page.goto("/store");
    await expect(
      page.getByRole("link", { name: "Crystal Harbor" }),
    ).toBeVisible();

    const filters = page.getByRole("form", { name: "Catalog filters" });
    const minimum = filters.getByLabel("Minimum price (€)");
    const maximum = filters.getByLabel("Maximum price (€)");
    const apply = filters.getByRole("button", { name: "Apply filters" });
    const alert = filters.getByRole("alert");
    for (const [min, max, message] of [
      ["€9", "", priceError],
      ["", "9.999", priceError],
      ["92233720368547758.08", "", priceError],
      ["10", "9", rangeError],
    ]) {
      await minimum.fill(min);
      await maximum.fill(max);
      await apply.click();
      await expect(alert).toHaveText(message);
      await expect(page).toHaveURL("/store");
    }

    await savePageCoverage(page);
    await minimum.fill("12.99");
    await maximum.fill("");
    await apply.click();
    await expect(page.getByRole("alert")).toHaveText(
      "Could not load products. Refresh to try again.",
    );
    await expect(minimum).toHaveValue("12.99");
    await expect(
      page.getByRole("list", { name: "Active filters" }),
    ).toContainText("Min €12.99");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("status")).toHaveText("14 games");
    expect(calls).toBe(2);
  },
);

test(
  "recovers from a malformed price in a shared catalog URL",
  storefrontBehavior("Catalog", "Clear a malformed filter in a shared link"),
  async ({ page }) => {
    await page.goto("/store?unused=demo&maxPriceCents=bad");
    await expect(page.getByRole("alert")).toHaveText(
      "Could not load products. Refresh to try again.",
    );
    const filters = page.getByRole("form", { name: "Catalog filters" });
    await expect(filters.getByLabel("Maximum price (€)")).toHaveValue("bad");
    await page.getByRole("link", { name: "Clear filters" }).click();
    await expect(page).toHaveURL("/store");
    await expect(
      page.getByRole("link", { name: "Crystal Harbor" }),
    ).toBeVisible();
  },
);
