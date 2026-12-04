import { defineConfig } from "@playwright/test";

const resultsDir = process.env.MARKETPLACE_ALLURE_RESULTS;

export default defineConfig({
  testDir: "./tests/e2e",
  reporter: resultsDir
    ? [
        ["dot"],
        ["./tests/e2e/redacting-reporter.ts"],
        ["allure-playwright", { resultsDir, detail: false }],
      ]
    : "list",
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:8081",
    browserName: "chromium",
    screenshot: resultsDir ? "only-on-failure" : "off",
    video: resultsDir ? "retain-on-failure" : "off",
  },
});
