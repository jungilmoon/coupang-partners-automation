import { existsSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// Secrets live in the monorepo-root .env.local (shared with apps/worker).
// @next/env's loadEnvConfig is a no-op here (Next already loaded apps/web's env and caches it), and
// forceReload would wipe Next's own runtime variables. process.loadEnvFile only adds missing keys.
const rootEnv = path.resolve(process.cwd(), "../../.env.local");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Workspace packages export TypeScript source directly.
  transpilePackages: ["@repo/content", "@repo/db", "@repo/jobs"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
