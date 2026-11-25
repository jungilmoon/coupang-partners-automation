import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // PGlite boots an in-process Postgres and applies migrations per suite.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
