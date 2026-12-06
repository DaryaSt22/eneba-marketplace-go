import assert from "node:assert/strict";
import { coverageReviewFixture } from "../../src/coverage-review-fixture.ts";
import { unitTest } from "./reporting.mjs";

unitTest("coverage review fixture selects an available item", () => {
  assert.equal(coverageReviewFixture(true), "selected");
});
