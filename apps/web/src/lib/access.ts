// Pure access decision for /admin (no Next imports, unit-tested).
// Order matters: session → second factor (AAL2) → admins table → role.

export type AdminRole = "operator" | "editor";

export type AccessInput = {
  user: { id: string; email: string | null } | null;
  aal: "aal1" | "aal2" | null;
  admin: { email: string; role: AdminRole } | null;
  need: AdminRole;
};

export type AccessDecision =
  | { ok: true; email: string; role: AdminRole }
  | { ok: false; reason: "no_session" | "mfa_required" | "not_admin" | "forbidden"; redirectTo: string };

export function decideAccess({ user, aal, admin, need }: AccessInput): AccessDecision {
  if (!user) return { ok: false, reason: "no_session", redirectTo: "/admin/login" };
  // Ask for the second factor before revealing whether the account is an admin.
  if (aal !== "aal2") return { ok: false, reason: "mfa_required", redirectTo: "/admin/login/mfa" };
  if (!admin) return { ok: false, reason: "not_admin", redirectTo: "/admin/login?error=not_admin" };
  if (need === "operator" && admin.role !== "operator") {
    return { ok: false, reason: "forbidden", redirectTo: "/admin?error=forbidden" };
  }
  return { ok: true, email: admin.email, role: admin.role };
}

/** Admin pages that need a session. The login pages themselves are excluded. */
export function isAdminPath(pathname: string): boolean {
  if (pathname !== "/admin" && !pathname.startsWith("/admin/")) return false;
  return !(pathname === "/admin/login" || pathname.startsWith("/admin/login/"));
}
