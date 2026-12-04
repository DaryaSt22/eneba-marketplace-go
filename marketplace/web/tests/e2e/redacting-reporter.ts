import type { Reporter, TestCase, TestResult } from "@playwright/test/reporter";

/** Removes accessibility snapshots that can contain private form or order values. */
export default class RedactingReporter implements Reporter {
  /** Drops the automatic Markdown snapshot for scenarios that process private values. */
  onTestEnd(test: TestCase, result: TestResult): void {
    if (!test.annotations.some(({ type }) => type === "private-evidence"))
      return;
    for (let index = result.attachments.length - 1; index >= 0; index -= 1) {
      if (result.attachments[index].name === "error-context") {
        result.attachments.splice(index, 1);
      }
    }
  }
}
