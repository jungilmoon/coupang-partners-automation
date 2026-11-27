// Admin accounts (step 5). The email must match a Supabase Auth user; access also needs AAL2 (TOTP).
import { eq, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { AdminRole } from "./labels";
import * as schema from "./schema";

type AnyDb = PgDatabase<PgQueryResultHKT, typeof schema>;
type Db<T extends PgQueryResultHKT> = PgDatabase<T, typeof schema>;

const normalize = (email: string) => email.trim().toLowerCase();
const byEmail = (email: string) => eq(sql`lower(${schema.admins.email})`, normalize(email));

export async function findAdminByEmail<T extends PgQueryResultHKT>(
  db: Db<T>,
  email: string,
): Promise<{ id: string; email: string; role: AdminRole; mfaEnabled: boolean } | null> {
  const [row] = await (db as unknown as AnyDb)
    .select({
      id: schema.admins.id,
      email: schema.admins.email,
      role: schema.admins.role,
      mfaEnabled: schema.admins.mfaEnabled,
    })
    .from(schema.admins)
    .where(byEmail(email));
  return row ?? null;
}

export async function upsertAdmin<T extends PgQueryResultHKT>(
  db: Db<T>,
  { email, role }: { email: string; role: AdminRole },
): Promise<{ id: string; email: string; role: AdminRole }> {
  const d = db as unknown as AnyDb;
  const existing = await findAdminByEmail(d, email);
  if (existing) {
    const [row] = await d
      .update(schema.admins)
      .set({ role })
      .where(eq(schema.admins.id, existing.id))
      .returning({ id: schema.admins.id, email: schema.admins.email, role: schema.admins.role });
    return row!;
  }
  const [row] = await d
    .insert(schema.admins)
    .values({ email: normalize(email), role })
    .returning({ id: schema.admins.id, email: schema.admins.email, role: schema.admins.role });
  return row!;
}

export async function markAdminMfa<T extends PgQueryResultHKT>(db: Db<T>, email: string, enabled: boolean): Promise<void> {
  await (db as unknown as AnyDb).update(schema.admins).set({ mfaEnabled: enabled }).where(byEmail(email));
}
