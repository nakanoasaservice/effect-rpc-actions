import { bindings, defineConfig, defineWorker } from "cf/config";

// As `vinext init --platform=cloudflare` writes it.
export default defineConfig({
  worker: defineWorker({
    name: "effect-rpc-actions-e2e",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-12-30",
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: { ASSETS: bindings.assets() },
  }),
});
