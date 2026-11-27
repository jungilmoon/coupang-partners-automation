import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // db tests boot PGlite (in-process Postgres) and apply migrations.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
