// Applies drizzle/*.sql with the same migrator the tests use (PGlite), so errors are printed in full.
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { fileURLToPath } from "node:url";
import { createDb } from "../client";
import { databaseUrl } from "../env";

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

const { db, close } = createDb(databaseUrl());
try {
  await migrate(db, { migrationsFolder });
  console.log("[db:migrate] migrations applied");
} finally {
  await close();
}
