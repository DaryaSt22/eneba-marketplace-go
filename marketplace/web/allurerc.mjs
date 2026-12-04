import { env } from "node:process";

export default {
  name: "Marketplace verification",
  resultsDir: env.MARKETPLACE_ALLURE_RESULTS ?? "./allure-results",
  output: env.MARKETPLACE_ALLURE_REPORT ?? "./allure-report",
  plugins: {
    awesome: {
      enabled: true,
      options: {
        groupBy: ["epic", "feature", "story"],
      },
    },
    dashboard: {
      enabled: true,
      options: {
        reportName: "Marketplace dashboard",
      },
    },
  },
};
