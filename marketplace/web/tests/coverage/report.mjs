import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import coverageLibrary from "istanbul-lib-coverage";
import reportLibrary from "istanbul-lib-report";
import reports from "istanbul-reports";
import { coverageSource, instrument } from "./instrument.mjs";

const [input, output] = process.argv.slice(2);
const coverage = coverageLibrary.createCoverageMap({});

// Seed the denominator with every application source, including unimported files.
for (const entry of readdirSync("src", {
  recursive: true,
  withFileTypes: true,
})) {
  if (!entry.isFile()) continue;
  const file = join(entry.parentPath, entry.name);
  const path = coverageSource(file);
  if (path) {
    const { counters } = instrument(readFileSync(file, "utf8"), path);
    // Implicit branch locations may contain undefined fields before JSON serialization.
    coverage.addFileCoverage(JSON.parse(JSON.stringify(counters)));
  }
}

for (const suite of ["web-unit", "web-browser"]) {
  const folder = join(input, suite);
  const snapshots = readdirSync(folder).filter((file) =>
    file.endsWith(".json"),
  );
  assert(snapshots.length, `No coverage snapshots for ${suite}`);
  let hasHits = false;
  for (const snapshot of snapshots) {
    const raw = JSON.parse(readFileSync(join(folder, snapshot), "utf8"));
    for (const [path, counters] of Object.entries(raw)) {
      const expected = coverage.fileCoverageFor(path).toJSON();
      assert.deepEqual(counters.statementMap, expected.statementMap, path);
      assert.deepEqual(counters.branchMap, expected.branchMap, path);
      hasHits ||= Object.values(counters.s).some((hits) => hits > 0);
      coverage.addFileCoverage(counters);
    }
  }
  assert(hasHits, `No covered application statements for ${suite}`);
}

const context = reportLibrary.createContext({
  dir: output,
  coverageMap: coverage,
});
for (const format of ["html", "json", "cobertura"]) {
  reports.create(format).execute(context);
}
writeFileSync(
  join(output, "summary.json"),
  JSON.stringify(coverage.getCoverageSummary().toJSON()),
);
