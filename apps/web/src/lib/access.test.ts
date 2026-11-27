import { describe, expect, it } from "vitest";
import { decideAccess, isAdminPath, type AccessInput } from "./access";

const user = { id: "00000000-0000-0000-0000-000000000001", email: "operator@example.com" };
const operator = { email: "operator@example.com", role: "operator" as const };
const editor = { email: "editor@example.com", role: "editor" as const };

function input(overrides: Partial<AccessInput> = {}): AccessInput {
  return { user, aal: "aal2", admin: operator, need: "editor", ...overrides };
}

describe("decideAccess", () => {
  // 5단계 완료 기준: 로그인 없이 /admin 접근 시 막힌다.
  it("ACCEPTANCE: blocks a visitor with no session and sends them to the login page", () => {
    expect(decideAccess(input({ user: null, aal: null, admin: null }))).toEqual({
      ok: false,
      reason: "no_session",
      redirectTo: "/admin/login",
    });
  });

  it("checks the session first, even if admin and aal values are present", () => {
    expect(decideAccess(input({ user: null, aal: "aal2", admin: operator, need: "operator" }))).toEqual({
      ok: false,
      reason: "no_session",
      redirectTo: "/admin/login",
    });
  });

  it("requires the second factor (aal2) before anything else", () => {
    for (const aal of ["aal1", null] as const) {
      expect(decideAccess(input({ aal }))).toEqual({
        ok: false,
        reason: "mfa_required",
        redirectTo: "/admin/login/mfa",
      });
    }
  });

  it("asks for MFA before revealing whether the account is an admin", () => {
    expect(decideAccess(input({ aal: "aal1", admin: null }))).toMatchObject({ ok: false, reason: "mfa_required" });
  });

  it("rejects a signed-in user who is not in the admins table", () => {
    expect(decideAccess(input({ admin: null }))).toEqual({
      ok: false,
      reason: "not_admin",
      redirectTo: "/admin/login?error=not_admin",
    });
  });

  it("forbids an editor from operator-only pages", () => {
    expect(decideAccess(input({ admin: editor, need: "operator" }))).toEqual({
      ok: false,
      reason: "forbidden",
      redirectTo: "/admin?error=forbidden",
    });
  });

  it("lets an editor into editor pages", () => {
    expect(decideAccess(input({ admin: editor, need: "editor" }))).toEqual({
      ok: true,
      email: "editor@example.com",
      role: "editor",
    });
  });

  it("lets an operator into both operator and editor pages", () => {
    for (const need of ["editor", "operator"] as const) {
      expect(decideAccess(input({ need }))).toEqual({ ok: true, email: "operator@example.com", role: "operator" });
    }
  });

  it("takes the email from the admins row", () => {
    const result = decideAccess(input({ user: { id: user.id, email: null } }));
    expect(result).toEqual({ ok: true, email: "operator@example.com", role: "operator" });
  });
});

describe("isAdminPath", () => {
  it("matches /admin and every page below it", () => {
    for (const p of ["/admin", "/admin/", "/admin/drafts", "/admin/drafts/3", "/admin/settings/limits"]) {
      expect(isAdminPath(p)).toBe(true);
    }
  });

  it("excludes the login pages so a visitor can sign in", () => {
    for (const p of ["/admin/login", "/admin/login/", "/admin/login/mfa"]) {
      expect(isAdminPath(p)).toBe(false);
    }
  });

  it("does not treat lookalike paths as login pages", () => {
    expect(isAdminPath("/admin/loginx")).toBe(true);
    expect(isAdminPath("/admin/login-help")).toBe(true);
  });

  it("does not match other paths", () => {
    for (const p of ["/", "/administrator", "/admins", "/guides/admin", "/go/1"]) {
      expect(isAdminPath(p)).toBe(false);
    }
  });
});
