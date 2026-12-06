import { expect } from "@playwright/test";
import { savePageCoverage } from "./coverage";
import { storefrontBehavior, test } from "./reporting";

const dealsApi = "**/api/v1/home/deals";
const bestsellerName = "Crystal Harbor";

test(
  "renders the seeded deal order and prices and opens a product",
  storefrontBehavior("Homepage", "Browse deals from the API"),
  async ({ page }) => {
    let status: number | undefined;
    page.on("response", (response) => {
      if (new URL(response.url()).pathname === "/api/v1/home/deals") {
        status = response.status();
      }
    });
    await page.goto("/");
    const deals = page.getByRole("region", { name: "Deals" });
    await expect(deals.getByRole("heading", { level: 3 })).toHaveText([
      "Echo Summit",
      "Crystal Harbor",
      "Ember Atlas",
    ]);
    expect(status).toBe(200);

    const cards = deals.getByRole("article");
    await expect(
      cards.nth(0).getByText("€12.99", { exact: true }),
    ).toBeVisible();
    await expect(
      cards.nth(1).getByText("€8.99", { exact: true }),
    ).toBeVisible();
    await expect(
      cards.nth(2).getByText("€14.99", { exact: true }),
    ).toBeVisible();
    const product = deals.getByRole("link", { name: bestsellerName });
    await expect(product).toHaveAttribute("href", "/products/crystal-harbor");
    await savePageCoverage(page);
    await product.click();
    await expect(page).toHaveURL("/products/crystal-harbor");
    await expect(
      page.getByRole("heading", { name: "Seller offers" }),
    ).toBeVisible();
  },
);

test(
  "displays an empty deals collection after loading it independently",
  storefrontBehavior("Homepage", "Loading and empty deals"),
  async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 900 });
    let releaseDeals = () => {};
    const ready = new Promise<void>((resolve) => {
      releaseDeals = resolve;
    });
    await page.route(dealsApi, async (route) => {
      await ready;
      await route.fulfill({ json: { items: [], total: 0 } });
    });

    const deals = page.getByRole("region", { name: "Deals" });
    try {
      await page.goto("/");
      await expect(deals.getByRole("status")).toHaveText("Loading deals…");
      await expect(
        page.getByRole("heading", { level: 1, name: "Find your next game." }),
      ).toBeVisible();
      await expect(
        page
          .getByRole("region", { name: "Bestsellers" })
          .getByRole("link", { name: bestsellerName }),
      ).toBeVisible();
    } finally {
      releaseDeals();
    }
    await expect(deals.getByRole("status")).toHaveText("No deals yet.");
    await expect(deals.getByRole("article")).toHaveCount(0);
  },
);

test(
  "retries only deals when that endpoint fails",
  storefrontBehavior("Homepage", "Retry failed deals"),
  async ({ page }) => {
    const homepageRequests: string[] = [];
    let dealsRequests = 0;
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith("/api/v1/home/")) homepageRequests.push(path);
    });
    await page.route(dealsApi, (route) => {
      dealsRequests += 1;
      return dealsRequests === 1
        ? route.fulfill({ status: 503 })
        : route.continue();
    });

    await page.goto("/");
    const deals = page.getByRole("region", { name: "Deals" });
    await expect(deals.getByRole("alert")).toHaveText("Could not load deals.");
    const banner = page.getByRole("heading", {
      level: 1,
      name: "Find your next game.",
    });
    const bestseller = page
      .getByRole("region", { name: "Bestsellers" })
      .getByRole("link", { name: bestsellerName });
    await expect(banner).toBeVisible();
    await expect(bestseller).toBeVisible();
    await savePageCoverage(page);
    await deals.getByRole("button", { name: "Try again" }).click();
    await expect(
      deals.getByRole("link", { name: "Echo Summit" }),
    ).toBeVisible();
    expect(homepageRequests.sort()).toEqual([
      "/api/v1/home/banner",
      "/api/v1/home/bestsellers",
      "/api/v1/home/deals",
      "/api/v1/home/deals",
    ]);
  },
);
