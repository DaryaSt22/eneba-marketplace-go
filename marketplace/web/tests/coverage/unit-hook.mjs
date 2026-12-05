import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { coverageSource, instrument } from "./instrument.mjs";

const root = process.env.MARKETPLACE_COVERAGE_DIRECTORY;
if (!root) throw new Error("Set MARKETPLACE_COVERAGE_DIRECTORY.");
const destination = join(root, "web-unit");

registerHooks({
  load(url, context, nextLoad) {
    const file = url.startsWith("file:") ? fileURLToPath(url) : undefined;
    const path = file && coverageSource(file);
    if (!path) return nextLoad(url, context);
    const source = readFileSync(file, "utf8");
    const { code } = instrument(source, path);
    return {
      format: "module",
      shortCircuit: true,
      source: stripTypeScriptTypes(code),
    };
  },
});

// Node's test runner executes each test file in its own process.
process.on("exit", () => {
  if (!globalThis.__coverage__) return;
  mkdirSync(destination, { recursive: true });
  writeFileSync(
    join(destination, `${process.pid}.json`),
    JSON.stringify(globalThis.__coverage__),
  );
});
