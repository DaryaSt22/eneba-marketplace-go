import { expect } from "@playwright/test";
import { savePageCoverage } from "./coverage";
import { storefrontBehavior, test } from "./reporting";

const bannerApi = "**/api/v1/home/banner";
const campaign = {
  headline: "Weekend game picks",
  body: "Compare offers in this weekend collection.",
  imageUrl: "/assets/weekend-banner.jpg",
  ctaLabel: "See Crystal Harbor",
  ctaHref: "/products/crystal-harbor",
};

test(
  "renders a delayed campaign and follows its server-supplied link",
  storefrontBehavior("Homepage", "Display the active banner"),
  async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 900 });
    await page.route("**/assets/weekend-banner.jpg", (route) =>
      route.fulfill({ path: "public/assets/keyharbor-hero.jpg" }),
    );
    let releaseBanner = () => {};
    const ready = new Promise<void>((resolve) => {
      releaseBanner = resolve;
    });
    await page.route(bannerApi, async (route) => {
      await ready;
      await route.fulfill({ json: { item: campaign } });
    });

    try {
      await page.goto("/");
      await expect(
        page.getByText("Loading banner…", { exact: true }),
      ).toBeVisible();
      await expect(
        page
          .getByRole("region", { name: "Bestsellers" })
          .getByRole("link", { name: "Crystal Harbor", exact: true }),
      ).toBeVisible();
    } finally {
      releaseBanner();
    }

    const banner = page.getByRole("region", { name: campaign.headline });
    await expect(banner.getByRole("heading", { level: 1 })).toHaveText(
      campaign.headline,
    );
    await expect(
      banner.getByText(campaign.body, { exact: true }),
    ).toBeVisible();
    const image = banner.locator("img");
    await expect(image).toHaveAttribute("src", campaign.imageUrl);
    await expect
      .poll(() =>
        image.evaluate((element) => (element as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
    const action = banner.getByRole("link", { name: campaign.ctaLabel });
    await expect(action).toHaveAttribute("href", campaign.ctaHref);
    await savePageCoverage(page);
    await action.click();
    await expect(page).toHaveURL(campaign.ctaHref);
  },
);

test(
  "shows bestsellers as the main content when no banner is active",
  storefrontBehavior("Homepage", "Hide an empty banner"),
  async ({ page }) => {
    await page.route(bannerApi, (route) =>
      route.fulfill({ json: { item: null } }),
    );
    await page.goto("/");

    await expect(
      page.getByRole("heading", { level: 1, name: "Bestsellers" }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Bestsellers" })
        .getByRole("link", { name: "Crystal Harbor", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Loading banner…", { exact: true }),
    ).toHaveCount(0);
  },
);

test(
  "recovers the banner after a service error without reloading bestsellers",
  storefrontBehavior("Homepage", "Retry only the failed banner"),
  async ({ page }) => {
    let bannerRequests = 0;
    let bestsellerRequests = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/v1/home/bestsellers") {
        bestsellerRequests += 1;
      }
    });
    await page.route(bannerApi, (route) => {
      bannerRequests += 1;
      return bannerRequests === 1
        ? route.fulfill({ status: 503, json: { code: "catalog_unavailable" } })
        : route.fulfill({
            json: {
              item: { ...campaign, imageUrl: "/assets/keyharbor-hero.jpg" },
            },
          });
    });

    await page.goto("/");
    await expect(page.getByRole("alert")).toHaveText("Could not load banner.");
    const bestseller = page
      .getByRole("region", { name: "Bestsellers" })
      .getByRole("link", {
        name: "Crystal Harbor",
        exact: true,
      });
    await expect(bestseller).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Deals" })
        .getByRole("link", { name: "Echo Summit" }),
    ).toBeVisible();
    await savePageCoverage(page);

    await page.getByRole("button", { name: "Try again" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: campaign.headline }),
    ).toBeVisible();
    await expect(bestseller).toBeVisible();
    expect(bannerRequests).toBe(2);
    expect(bestsellerRequests).toBe(1);
  },
);
