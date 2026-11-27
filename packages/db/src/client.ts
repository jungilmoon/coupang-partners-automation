import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

/**
 * Connection settings for a database URL.
 * - Supabase's transaction pooler (port 6543 or ?pgbouncer=true) cannot use prepared statements.
 * - DB_POOL_MAX caps connections per process (production runs web + worker on a small free plan).
 */
export function connectionOptions(
  url: string,
  env: Record<string, string | undefined> = process.env,
): { max: number; prepare: boolean } {
  let prepare = true;
  try {
    const u = new URL(url);
    if (u.port === "6543" || u.searchParams.get("pgbouncer") === "true") prepare = false;
  } catch {
    // Not a URL (e.g. a socket path): keep the defaults.
  }
  const raw = (env.DB_POOL_MAX ?? "").trim();
  const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
  return { max: Number.isInteger(n) && n > 0 ? n : 5, prepare };
}

/** Connect to Postgres (local docker, Supabase or Neon). Call close() when done. */
export function createDb(url: string) {
  const client = postgres(url, connectionOptions(url));
  const db = drizzle({ client, schema });
  return { db, close: () => client.end() };
}

export type Db = ReturnType<typeof createDb>["db"];
