import "server-only";
import { findAdminByEmail } from "@repo/db";
import { redirect } from "next/navigation";
import { decideAccess, type AccessInput } from "./access";
import { getDb } from "./db";
import { createSupabaseServerClient } from "./supabase/server";

export type AdminContext = { email: string; role: "operator" | "editor" };

/**
 * The authoritative admin check. Call it first in every admin page and Server Action.
 * Requires a verified Supabase session at AAL2 (TOTP done) and an email in the admins table.
 */
export async function requireAdmin(need: AccessInput["need"] = "editor"): Promise<AdminContext> {
  const supabase = await createSupabaseServerClient();
  // getClaims() verifies the JWT; never trust getSession() data from cookies.
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  const email = typeof claims?.email === "string" ? claims.email : null;
  const rawAal: unknown = claims?.aal;
  const aal: AccessInput["aal"] = rawAal === "aal1" || rawAal === "aal2" ? rawAal : null;
  const admin = claims && email ? await findAdminByEmail(getDb(), email) : null;

  const decision = decideAccess({
    user: claims ? { id: claims.sub, email } : null,
    aal,
    admin,
    need,
  });
  if (!decision.ok) redirect(decision.redirectTo);
  return { email: decision.email, role: decision.role };
}
