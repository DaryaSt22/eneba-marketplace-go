import { expect } from "@playwright/test";
import { createServer } from "vite";
import { CatalogPanel } from "./catalog-panel";
import { storefrontBehavior, test as base } from "./reporting";

const test = base.extend<{ devCatalog: { panel: CatalogPanel; url: string } }>({
  devCatalog: async ({ page }, use) => {
    const server = await createServer({
      logLevel: "silent",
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
