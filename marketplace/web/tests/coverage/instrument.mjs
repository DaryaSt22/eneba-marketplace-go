import { relative, sep } from "node:path";
import { createInstrumenter } from "istanbul-lib-instrument";

/** Use the same source names and counter locations in Node and Vite. */
export function coverageSource(file) {
  const path = relative(process.cwd(), file).split(sep).join("/");
  return /^src\/.*\.(ts|tsx)$/.test(path) && !path.endsWith(".d.ts")
    ? path
    : undefined;
}

export function instrument(source, path) {
  const parserPlugins = path.endsWith(".tsx")
    ? ["typescript", "jsx"]
    : ["typescript"];
  const instrumenter = createInstrumenter({
    parserPlugins,
    produceSourceMap: true,
  });
  const code = instrumenter.instrumentSync(source, path);
  return {
    code,
    map: instrumenter.lastSourceMap(),
    counters: instrumenter.lastFileCoverage(),
  };
}
