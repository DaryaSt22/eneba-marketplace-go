import type { Locator, Page } from "@playwright/test";
import { browserStep } from "./reporting";

const productsPath = "/api/v1/products";
const bestsellersPath = "/api/v1/home/bestsellers";

/** Exposes the catalog panel interactions and observable states used by D1-01. */
export class CatalogPanel {
  /** Binds the catalog panel to the scenario's browser tab. */
  constructor(private readonly page: Page) {}

  /** Opens the catalog screen at the supplied URL or the configured origin. */
  async open(url = "/store"): Promise<void> {
    await browserStep(this.page, "Open the storefront", async () => {
      await this.page.goto(url);
    });
  }

  /** Opens the catalog at url and observes the request for product summaries. */
  async openWithProductResponse(url = "/store"): Promise<{
    status: number;
    sameOrigin: boolean;
  }> {
    return browserStep(this.page, "Open the catalog and read products", () =>
      this.openWithResponse(url, productsPath),
    );
  }

  /** Opens the homepage and observes the bestseller selection request. */
  async openWithBestsellers(): Promise<{
    status: number;
    sameOrigin: boolean;
  }> {
    return browserStep(
      this.page,
      "Open the homepage and read bestsellers",
      () => this.openWithResponse("/", bestsellersPath),
    );
  }

  /** Opens the selected card through its product link. */
  async openProduct(title: string): Promise<void> {
    await browserStep(this.page, "Open the selected product", () =>
      this.product(title).getByRole("link", { name: title }).click(),
    );
  }

  /** Opens a page and reports the status and origin of the requested operation. */
  private async openWithResponse(
    url: string,
    path: string,
  ): Promise<{ status: number; sameOrigin: boolean }> {
    const [response] = await Promise.all([
      this.page.waitForResponse(
        (candidate) => new URL(candidate.url()).pathname === path,
        { timeout: 5000 },
      ),
      this.page.goto(url),
    ]);
    return {
      status: response.status(),
      sameOrigin:
        new URL(response.url()).origin === new URL(this.page.url()).origin,
    };
  }

  /** Provides an empty catalog response to this scenario's browser. */
  async simulateEmptyCatalog(): Promise<void> {
    await browserStep(this.page, "Provide an empty catalog", () =>
      this.page.route(
        (url) => url.pathname === productsPath,
        (route) =>
          route.fulfill({
            json: { items: [], total: 0, page: 1, pageSize: 3, totalPages: 0 },
          }),
      ),
    );
  }

  /** Simulates the API response for an unavailable catalog. */
  async simulateUnavailableCatalog(): Promise<void> {
    await browserStep(
      this.page,
      "Make the catalog temporarily unavailable",
      () =>
        this.page.route(
          (url) => url.pathname === productsPath,
          (route) =>
            route.fulfill({
              status: 503,
              json: { code: "catalog_unavailable" },
            }),
        ),
    );
  }

  /** Finds the rendered product summary for the supplied title. */
  product(title: string): Locator {
    return this.page.getByRole("article").filter({
      has: this.page.getByRole("heading", { name: title, exact: true }),
    });
  }

  /** Finds the catalog status message shown for an empty result. */
  emptyMessage(): Locator {
    return this.page
      .getByRole("status")
      .filter({ hasText: "No products yet." });
  }

  /** Finds the alert exposed when the catalog cannot be loaded. */
  errorMessage(): Locator {
    return this.page.getByRole("alert");
  }
}
