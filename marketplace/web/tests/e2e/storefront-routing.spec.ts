import { expect } from "@playwright/test";
import { storefrontBehavior, test } from "./reporting";

test(
  "opens storefront links with a trailing slash and preserves search and sign-in destinations",
  storefrontBehavior("Navigation", "Trailing slash links"),
  async ({ page }) => {
    const routes = [
      ["/store/", "/store", "Game catalog"],
      [
        "/search/?q=Crystal%20Harbor#catalog-title",
        "/search?q=Crystal%20Harbor#catalog-title",
        "Search results",
      ],
      [
        "/products/crystal-harbor/",
        "/products/crystal-harbor",
        "Crystal Harbor",
      ],
      ["/cart/", "/cart", "Cart"],
      ["/register/", "/register", "Create account"],
    ];
    for (const [direct, canonical, heading] of routes) {
      await test.step(`Open ${direct}`, async () => {
        expect((await page.goto(direct))?.status()).toBe(200);
        await expect(page).toHaveURL(canonical);
        await expect(
          page.getByRole("heading", { name: heading, exact: true }),
        ).toBeVisible();
        if (heading === "Search results") {
          await expect(page.getByLabel("Search games")).toHaveValue(
            "Crystal Harbor",
          );
          await expect(
            page.getByRole("link", { name: "Crystal Harbor", exact: true }),
          ).toBeVisible();
        }
      });
    }

    await page.goto("/login/?returnTo=%2Forders%2F17%2F");
    await expect(
      page.getByRole("link", { name: "Create account", exact: true }),
    ).toHaveAttribute("href", "/register?returnTo=%2Forders%2F17");

    for (const target of ["/checkout", "/orders", "/orders/17"]) {
      await test.step(`Sign in after opening ${target}/ as a guest`, async () => {
        await page.goto(`${target}/`, { waitUntil: "commit" });
        await expect(page).toHaveURL(
          `/login?${new URLSearchParams({ returnTo: target })}`,
        );
        await expect(
          page.getByRole("heading", { name: "Sign in", exact: true }),
        ).toBeVisible();
      });
    }
  },
);
