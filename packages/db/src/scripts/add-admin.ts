// Registers an admin in the local/target DB: pnpm admin:add <email> [operator|editor]
// The same email must exist as a Supabase Auth user (created in the Supabase dashboard).
import { upsertAdmin } from "../admins";
import { createDb } from "../client";
import { databaseUrl } from "../env";
import { ADMIN_ROLES, type AdminRole } from "../labels";

const [email, roleArg = "operator"] = process.argv.slice(2);
if (!email || !email.includes("@")) {
  console.error("Usage: pnpm admin:add <email> [operator|editor]");
  process.exit(1);
}
if (!(ADMIN_ROLES as readonly string[]).includes(roleArg)) {
  console.error(`Role must be one of: ${ADMIN_ROLES.join(", ")}`);
  process.exit(1);
}

const { db, close } = createDb(databaseUrl());
try {
  const admin = await upsertAdmin(db, { email, role: roleArg as AdminRole });
  console.log(`[admin:add] ${admin.email} → ${admin.role}`);
} finally {
  await close();
}
