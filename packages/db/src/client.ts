import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

/** Connect to Postgres (local docker, Supabase or Neon). Call close() when done. */
export function createDb(url: string) {
  const client = postgres(url, { max: 5 });
  const db = drizzle({ client, schema });
  return { db, close: () => client.end() };
}

export type Db = ReturnType<typeof createDb>["db"];
