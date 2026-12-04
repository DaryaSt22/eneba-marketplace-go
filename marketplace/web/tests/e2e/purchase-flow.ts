import type { Locator, Page } from "@playwright/test";
import { browserStep } from "./reporting";

/** Drives the authenticated purchase journey without exposing credentials or keys. */
export class PurchaseFlow {
  /** Binds the purchase screens to the browser tab shared by the scenario. */
  constructor(private readonly page: Page) {}

  /** Starts checkout from the cart and waits for the sign-in screen. */
  async startCheckout(): Promise<void> {
    await browserStep(this.page, "Start checkout from the cart", async () => {
      await this.page.getByRole("link", { name: "Checkout" }).click();
      await this.page.waitForURL(/\/login\?returnTo=%2Fcheckout$/);
    });
  }

  /** Opens registration while retaining the safe checkout return route. */
  async openRegistration(): Promise<void> {
    await browserStep(this.page, "Choose account registration", async () => {
      await this.page.getByRole("link", { name: "Create account" }).click();
      await this.page.waitForURL(/\/register\?returnTo=%2Fcheckout$/);
    });
  }

  /** Registers a new buyer and returns to the quoted checkout. */
  async register(email: string, password: string): Promise<void> {
    await browserStep(this.page, "Register a buyer for checkout", async () => {
      await this.page.getByLabel("Email").fill(email);
      await this.page.getByLabel("Password").fill(password);
      await this.page.getByRole("button", { name: "Create account" }).click();
      await this.page.waitForURL("**/checkout");
    });
  }

  /** Confirms the server-quoted purchase and waits for its order. */
  async completePurchase(expectedStatus = 201): Promise<void> {
    await browserStep(this.page, "Complete the simulated payment", async () => {
      const [response] = await Promise.all([
        this.page.waitForResponse(
          (candidate) =>
            new URL(candidate.url()).pathname === "/api/v1/checkout",
        ),
        this.page.getByRole("button", { name: "Complete purchase" }).click(),
      ]);
      if (response.status() !== expectedStatus) {
        throw new Error("Purchase returned an unexpected status.");
      }
      await this.page.waitForURL(/\/orders\/\d+$/);
    });
  }

  /** Commits the first request but hides its response to exercise safe replay. */
  async loseFirstPurchaseResponse(): Promise<void> {
    await browserStep(
      this.page,
      "Simulate an uncertain purchase result",
      async () => {
        const routePattern = "**/api/v1/checkout";
        let firstRequest = true;
        let committedStatus: number | undefined;
        await this.page.route(routePattern, async (route) => {
          if (!firstRequest) {
            await route.fallback();
            return;
          }
          firstRequest = false;
          const response = await route.fetch();
          committedStatus = response.status();
          await route.abort("failed");
        });
        await this.page
          .getByRole("button", { name: "Complete purchase" })
          .click();
        await this.page
          .getByRole("alert")
          .filter({ hasText: "result is uncertain" })
          .waitFor();
        await this.page.unroute(routePattern);
        if (committedStatus !== 201) {
          throw new Error(
            "The interrupted purchase did not commit as a new order.",
          );
        }
      },
    );
  }

  /** Reloads checkout so it must resume the stored purchase attempt. */
  async reloadCheckout(): Promise<void> {
    await browserStep(this.page, "Reload the pending checkout", async () => {
      await this.page.reload();
      await this.page
        .getByRole("button", { name: "Complete purchase" })
        .waitFor();
    });
  }

  /** Opens the signed-in buyer's order history. */
  async openOrders(): Promise<void> {
    await browserStep(this.page, "Open order history", async () => {
      await this.page
        .getByRole("link", { name: "Orders", exact: true })
        .click();
      await this.page.waitForURL("**/orders");
    });
  }

  /** Opens the first order shown in the buyer's history. */
  async openFirstOrder(): Promise<void> {
    await browserStep(this.page, "Reopen the completed order", async () => {
      await this.page
        .getByRole("list", { name: "Order history" })
        .getByRole("link", { name: /View order/ })
        .first()
        .click();
      await this.page.waitForURL(/\/orders\/\d+$/);
    });
  }

  /** Signs out without placing identity or session values in test output. */
  async logout(): Promise<void> {
    await browserStep(this.page, "Sign out the buyer", async () => {
      await this.page.getByRole("button", { name: "Sign out" }).click();
      await this.page.waitForURL("**/");
    });
  }

  /** Signs the same buyer back in and opens their history. */
  async loginForOrders(email: string, password: string): Promise<void> {
    await browserStep(
      this.page,
      "Sign in and return to order history",
      async () => {
        await this.page.goto("/login?returnTo=%2Forders");
        await this.page.getByLabel("Email").fill(email);
        await this.page.getByLabel("Password").fill(password);
        await this.page.getByRole("button", { name: "Sign in" }).click();
        await this.page.waitForURL("**/orders");
      },
    );
  }

  /** Returns the order lines without reading the sensitive key value. */
  orderItems(): Locator {
    return this.page
      .getByRole("list", { name: "Purchased items" })
      .getByRole("listitem");
  }

  /** Returns the control that confirms a key exists while keeping it concealed. */
  revealKeyButton(): Locator {
    return this.page.getByRole("button", { name: "Reveal key" });
  }
}
