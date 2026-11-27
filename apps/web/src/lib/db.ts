import "server-only";
import { createDb, type Db } from "@repo/db";

// One connection pool per server process (reused across dev hot reloads).
const globalForDb = globalThis as unknown as { __db?: Db };

export function getDb(): Db {
  if (!globalForDb.__db) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local at the repo root.");
    globalForDb.__db = createDb(url).db;
  }
  return globalForDb.__db;
}
