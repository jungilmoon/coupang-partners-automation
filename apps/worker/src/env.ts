import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Load the monorepo-root .env.local (secrets) into process.env.
 * Values already set in the real environment (e.g. on Railway) win.
 */
export function loadRootEnv(): void {
  const envPath = fileURLToPath(new URL("../../../.env.local", import.meta.url));
  if (existsSync(envPath)) {
    process.loadEnvFile(envPath);
  }
}
