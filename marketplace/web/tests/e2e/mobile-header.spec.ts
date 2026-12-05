import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { storefrontBehavior, test } from "./reporting";

test.use({ viewport: { width: 360, height: 900 } });

test(
  "keeps the brand clear of Catalog after sign-in at 360 px",
  storefrontBehavior("Navigation", "Keep signed-in mobile links accessible", [
    { type: "private-evidence" },
  ]),
  async ({ page, request }) => {
    const email = `mobile-${randomUUID()}@example.test`;
    const password = "Mvp-mobile-passphrase-47";
    const account = await request.post("/api/v1/auth/register", {
      data: { email, password },
    });
    expect(account.status()).toBe(201);

    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    const navigation = page.getByRole("navigation", { name: "Main" });
    await expect(
      navigation.getByRole("button", { name: "Sign out" }),
    ).toBeVisible();

    const brand = page
      .getByRole("link", { name: "KeyHarbor home" })
      .getByText("KeyHarbor", { exact: true });
    const catalog = navigation.getByRole("link", {
      name: "Catalog",
      exact: true,
    });
    const brandBox = await brand.boundingBox();
    const catalogBox = await catalog.boundingBox();
    if (!brandBox || !catalogBox) {
      throw new Error("The brand and Catalog must both be visible.");
    }
    const overlap =
      brandBox.x < catalogBox.x + catalogBox.width &&
      brandBox.x + brandBox.width > catalogBox.x &&
      brandBox.y < catalogBox.y + catalogBox.height &&
      brandBox.y + brandBox.height > catalogBox.y;
    expect(overlap).toBe(false);

    await catalog.click();
    await expect(page).toHaveURL(/\/store$/);
  },
);
