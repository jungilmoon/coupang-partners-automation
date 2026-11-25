import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * Guard for destructive dev-only scripts (db:seed truncates every table).
 * Throws unless the URL points at a local database.
 */
export function assertLocalDatabase(url: string): void {
  const host = new URL(url).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(`Refusing to run against non-local database host "${host}". Seed is for local development only.`);
  }
}

/** Load the monorepo-root .env.local and return DATABASE_URL (throws if missing). */
export function databaseUrl(): string {
  const envPath = fileURLToPath(new URL("../../../.env.local", import.meta.url));
  if (existsSync(envPath)) process.loadEnvFile(envPath);
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local at the repo root.");
  return url;
}
