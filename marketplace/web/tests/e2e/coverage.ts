import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { BrowserContext, Page } from "@playwright/test";

type CoverageWindow = Window & {
  __coverage__?: object;
  __writeMarketplaceCoverage: (snapshots: object[]) => Promise<void>;
  __saveMarketplaceCoverage?: () => Promise<void>;
};

export async function collectBrowserCoverage(context: BrowserContext) {
  const root = process.env.MARKETPLACE_COVERAGE_DIRECTORY;
  if (!root) return;
  const destination = join(root, "web-browser");
  await mkdir(destination, { recursive: true });
  await context.exposeBinding(
    "__writeMarketplaceCoverage",
    async (_, snapshots: object[]) => {
      await Promise.all(
        snapshots.map((counters) =>
          writeFile(
            join(destination, `${randomUUID()}.json`),
            JSON.stringify(counters),
          ),
        ),
      );
    },
  );
  await context.addInitScript(() => {
    const browser = window as CoverageWindow;
    const key = "__marketplace_test_coverage";
    const pending = (): object[] =>
      JSON.parse(sessionStorage.getItem(key) ?? "[]");
    browser.__saveMarketplaceCoverage = async () => {
      if (!browser.__coverage__) return;
      await browser.__writeMarketplaceCoverage([
        ...pending(),
        browser.__coverage__,
      ]);
      sessionStorage.removeItem(key);
    };
    // Saving synchronously keeps counters when navigation discards this document.
    window.addEventListener("pagehide", () => {
      if (browser.__coverage__) {
        sessionStorage.setItem(
          key,
          JSON.stringify([...pending(), browser.__coverage__]),
        );
      }
    });
  });
}

export async function savePageCoverage(page: Page) {
  if (process.env.MARKETPLACE_COVERAGE_DIRECTORY) {
    await page.evaluate(() =>
      (window as CoverageWindow).__saveMarketplaceCoverage?.(),
    );
  }
}
