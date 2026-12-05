import { AssertionError } from "node:assert";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

/** Runs a Node unit scenario and writes its outcome when reporting is enabled. */
export function unitTest(
  name,
  scenario,
  { feature = "Cart", story = "Offer selection" } = {},
) {
  test(name, async (context) => {
    const directory = process.env.MARKETPLACE_ALLURE_RESULTS;
    if (!directory) {
      await scenario((_, action) => action(), context);
      return;
    }

    const uuid = randomUUID();
    const result = {
      uuid,
      name,
      fullName: `${feature} > ${name}`,
      stage: "finished",
      status: "passed",
      start: Date.now(),
      labels: [
        { name: "epic", value: "Marketplace" },
        { name: "feature", value: feature },
        { name: "story", value: story },
        { name: "tag", value: "unit" },
      ],
      steps: [],
    };

    // Keep the original assertion or runtime error visible to the Node runner.
    let failed = false;
    try {
      await scenario(
        (title, action) => recordStep(result.steps, title, action),
        context,
      );
    } catch (error) {
      failed = true;
      markFailure(result, error);
      throw error;
    } finally {
      result.stop = Date.now();
      try {
        mkdirSync(directory, { recursive: true });
        writeFileSync(
          join(directory, `${uuid}-result.json`),
          JSON.stringify(result),
        );
      } catch (error) {
        if (!failed) {
          throw error;
        }
        process.stderr.write("Could not save the failed unit test report.\n");
      }
    }
  });
}

/** Records a synchronous business step without changing its outcome. */
function recordStep(steps, name, action) {
  const step = { name, stage: "finished", status: "passed", start: Date.now() };
  steps.push(step);
  try {
    return action();
  } catch (error) {
    markFailure(step, error);
    throw error;
  } finally {
    step.stop = Date.now();
  }
}

/** Describes an assertion failure or an unexpected runtime error for Allure. */
function markFailure(item, error) {
  item.status = error instanceof AssertionError ? "failed" : "broken";
  item.statusDetails = {
    message: error instanceof Error ? error.message : String(error),
    trace: error instanceof Error ? error.stack : undefined,
  };
}
