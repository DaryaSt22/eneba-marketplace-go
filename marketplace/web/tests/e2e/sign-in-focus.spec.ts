import { expect } from "@playwright/test";
import { storefrontBehavior, test } from "./reporting";

for (const width of [360, 1280]) {
  test(
    `returns keyboard focus to Password after invalid sign-in at ${width} px`,
    storefrontBehavior(
      "Account",
      "Correct credentials after a rejected sign-in",
      [{ type: "private-evidence" }],
    ),
    async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/login?returnTo=%2Fcheckout");

      const email = page.getByLabel("Email", { exact: true });
      const password = page.getByLabel("Password", { exact: true });
      const signIn = page.getByRole("button", { name: "Sign in", exact: true });
      await email.fill(`keyboard-focus-${width}@example.test`);
      await password.fill("Fixture-password-47");
      await page.keyboard.press("Tab");
      await expect(signIn).toBeFocused();

      const failure = page.waitForResponse(
        (response) => new URL(response.url()).pathname === "/api/v1/auth/login",
      );
      await page.keyboard.press("Enter");
      expect((await failure).status()).toBe(401);

      const message = "Email or password is incorrect.";
      await expect(page.getByRole("alert")).toHaveText(message);
      await expect(password).toBeFocused();
      await expect(password).toHaveAccessibleDescription(message);
      await expect(email).toHaveValue(`keyboard-focus-${width}@example.test`);
      await expect(page).toHaveURL("/login?returnTo=%2Fcheckout");

      await page.keyboard.press("Tab");
      await expect(signIn).toBeFocused();
    },
  );
}
