import { createDb } from "../client";
import { assertLocalDatabase, databaseUrl } from "../env";
import { seed, SEED_COUNTS } from "../seed";

const url = databaseUrl();
// Seed truncates every table: never run it against Supabase/Neon.
assertLocalDatabase(url);
const { db, close } = createDb(url);
try {
  await seed(db);
  console.log(
    `[db:seed] categories=${SEED_COUNTS.categories} products=${SEED_COUNTS.products} posts=${SEED_COUNTS.posts}`,
  );
} finally {
  await close();
}
