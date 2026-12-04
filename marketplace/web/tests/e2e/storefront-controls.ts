import type { Locator, Page } from "@playwright/test";
import { browserStep } from "./reporting";

/** Performs navigation and search through the shared storefront header. */
export class StorefrontHeader {
  /** Binds header controls to the browser tab shared by the scenario. */
  constructor(private readonly page: Page) {}

  /** Submits the title query from the shared search field. */
  async search(query: string): Promise<void> {
    await browserStep(this.page, "Search for a game", async () => {
      const input = this.page.getByRole("searchbox", { name: "Search games" });
      await input.fill(query);
      await input.press("Enter");
    });
  }

  /** Follows the header link to the current cart. */
  async openCart(): Promise<void> {
    await browserStep(this.page, "Open the cart", () =>
      this.cartLink().click(),
    );
  }

  /** Exposes the cart link and the current number of selected offers. */
  cartLink(): Locator {
    return this.page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: /^Cart/ });
  }
}

/** Selects a seller's listing from the product offer list. */
export class SellerOffers {
  /** Binds offer controls to the browser tab shared by the scenario. */
  constructor(private readonly page: Page) {}

  /** Opens a specific product directly using its public URL. */
  async openProduct(slug: string): Promise<void> {
    await browserStep(this.page, "Open a product directly", async () => {
      await this.page.goto(`/products/${encodeURIComponent(slug)}`);
    });
  }

  /** Returns the offer row identified by the displayed seller name. */
  offer(seller: string): Locator {
    return this.page
      .getByRole("list", { name: "Seller offers" })
      .getByRole("listitem")
      .filter({ has: this.page.getByRole("heading", { name: seller }) });
  }

  /** Adds the named seller's offer to the cart. */
  async choose(seller: string): Promise<void> {
    await browserStep(this.page, "Add a seller offer to the cart", () =>
      this.offer(seller).getByRole("button", { name: "Add to cart" }).click(),
    );
  }
}

/** Exposes the persisted order lines rendered by the cart component. */
export class CartPanel {
  /** Binds cart controls to the browser tab shared by the scenario. */
  constructor(private readonly page: Page) {}

  /** Returns the lines currently shown in the cart. */
  items(): Locator {
    return this.page
      .getByRole("list", { name: "Cart items" })
      .getByRole("listitem");
  }

  /** Finds the persisted cart row for the named seller. */
  sellerItem(seller: string): Locator {
    return this.items().filter({ hasText: seller });
  }

  /** Reloads the cart document to exercise restoring the saved selection. */
  async reload(): Promise<void> {
    await browserStep(this.page, "Reload and restore the cart", async () => {
      await this.page.reload();
    });
  }
}

/** Measures observable layout and runtime failures for a storefront tab. */
export class StorefrontChecks {
  readonly errors: string[] = [];

  /** Captures uncaught page errors before any storefront navigation. */
  constructor(private readonly page: Page) {
    page.on("pageerror", (error) => this.errors.push(error.message));
  }

  /** Returns whether the document fits within the current viewport. */
  async fitsViewport(): Promise<boolean> {
    return browserStep(this.page, "Check the storefront layout", () =>
      this.page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
  }
}
