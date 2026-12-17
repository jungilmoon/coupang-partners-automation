import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // db tests boot PGlite (in-process Postgres) and apply migrations.
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Each file boots its own PGlite; with one fork per core, the root run (2 packages at once)
    // starved the CPU and long tests hit the 30s timeout. Half the cores is enough.
    maxWorkers: "50%",
  },
});
