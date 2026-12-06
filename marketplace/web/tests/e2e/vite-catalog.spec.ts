import { expect } from "@playwright/test";
import { createServer } from "vite";
import { CatalogPanel } from "./catalog-panel";
import { storefrontBehavior, test as base } from "./reporting";

const test = base.extend<{ devCatalog: { panel: CatalogPanel; url: string } }>({
  devCatalog: async ({ page }, use) => {
    const server = await createServer({
      logLevel: "silent",
      mode: process.env.MARKETPLACE_COVERAGE_DIRECTORY
        ? "coverage"
        : "development",
      server: { host: "127.0.0.1", port: 0 },
    });
    try {
      await server.listen();
      const url = server.resolvedUrls?.local[0];
      if (!url) {
        throw new Error("The Vite development server has no local URL.");
      }
      await use({ panel: new CatalogPanel(page), url });
    } finally {
      await server.close();
    }
  },
});

/** D1-01 also applies when developing the catalog through Vite. */
test(
  "loads the real catalog through the Vite development proxy",
  storefrontBehavior("Catalog", "Browse products"),
  async ({ devCatalog }) => {
    // Open the Vite catalog against the running Go and PostgreSQL services.
    const { panel, url } = devCatalog;
    const response = await panel.openWithProductResponse(
      new URL("/store", url).href,
    );

    // Verify that the development origin exposes the same product as Compose.
    expect(response).toEqual({ status: 200, sameOrigin: true });
    await expect(panel.product("Crystal Harbor")).toBeVisible();
  },
);

test(
  "renders a direct search link with a trailing slash in Vite",
  storefrontBehavior("Navigation", "Trailing slash links in development"),
  async ({ devCatalog, page }) => {
    const url = new URL("/search/?q=Crystal%20Harbor", devCatalog.url);
    const response = await devCatalog.panel.openWithProductResponse(url.href);
    expect(response).toEqual({ status: 200, sameOrigin: true });
    await expect(page).toHaveURL(url.href);
    await expect(devCatalog.panel.product("Crystal Harbor")).toBeVisible();
    await expect(page.getByLabel("Search games")).toHaveValue("Crystal Harbor");
  },
);

test(
  "ignores responses from the previous effect after React remounts",
  storefrontBehavior("Storefront", "Stale request lifecycle"),
  async ({ devCatalog, page }) => {
    await page.addInitScript(() => {
      const originalFetch = window.fetch.bind(window);
      const attempts = new Set<RequestInfo | URL>();
      window.fetch = (input, options) => {
        const account = input === "/api/v1/auth/me";
        if (!account && input !== "/api/v1/home/bestsellers") {
          return originalFetch(input, options);
        }
        if (attempts.has(input)) {
          return Promise.resolve(
            account
              ? new Response(null, { status: 401 })
              : Response.json({ items: [] }),
          );
        }
        attempts.add(input);
        return new Promise((resolve) => {
          window.addEventListener(
            "release-stale-responses",
            () => {
              if (!account) {
                document.body.dataset.staleCatalogCanceled = String(
                  options?.signal?.aborted,
                );
              }
              resolve(
                account
                  ? Response.json({ id: 8, email: "former@example.test" })
                  : Response.json({
                      items: [
                        {
                          id: 1,
                          slug: "old-listing",
                          title: "Old listing",
                          platform: "Steam",
                          region: "EU",
                          minPriceCents: 899,
                        },
                      ],
                    }),
              );
            },
            { once: true },
          );
        });
      };
    });

    await page.goto(devCatalog.url);
    await expect(page.getByText("No bestsellers yet.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
    await page.evaluate(async () => {
      window.dispatchEvent(new Event("release-stale-responses"));
      await new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      );
    });
    await expect(page.locator("body")).toHaveAttribute(
      "data-stale-catalog-canceled",
      "true",
    );
    await expect(page.getByText("No bestsellers yet.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(page.getByText("Old listing")).toHaveCount(0);
  },
);
