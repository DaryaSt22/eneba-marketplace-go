import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { coverageSource, instrument } from "./tests/coverage/instrument.mjs";

// Use the Compose host port for same-origin API requests in development.
export default defineConfig(({ mode }) => {
  const marketplaceDir = fileURLToPath(new URL("../", import.meta.url));
  const { MARKETPLACE_HOST_PORT } = loadEnv(
    mode,
    marketplaceDir,
    "MARKETPLACE_HOST_PORT",
  );
  const port = MARKETPLACE_HOST_PORT || "8081";

  return {
    plugins: [
      react(),
      mode === "coverage" && {
        name: "marketplace-coverage",
        enforce: "pre",
        transform(source, id) {
          const path = coverageSource(id);
          if (path) {
            const { code, map } = instrument(source, path);
            return { code, map };
          }
        },
      },
    ],
    server: {
      proxy: {
        "/api": `http://127.0.0.1:${port}`,
      },
    },
  };
});
