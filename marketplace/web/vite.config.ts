import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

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
    plugins: [react()],
    server: {
      proxy: {
        "/api": `http://127.0.0.1:${port}`,
      },
    },
  };
});
