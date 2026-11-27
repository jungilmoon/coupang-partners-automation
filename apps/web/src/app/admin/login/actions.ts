"use server";

import { findAdminByEmail, markAdminMfa } from "@repo/db";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type FormState = { error?: string };

export async function signInAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!email || !password) return { error: "이메일과 비밀번호를 입력하세요." };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  // Same message for every failure: do not reveal which accounts exist.
  // The server log keeps only Supabase's error code/status for diagnosis (no email, no password).
  if (error) {
    console.warn(`[admin login] sign-in failed: code=${error.code ?? "-"} status=${error.status ?? "-"}`);
    return { error: "이메일 또는 비밀번호가 맞지 않습니다." };
  }
  redirect("/admin/login/mfa");
}

export type EnrollState = { error?: string; factorId?: string; qrCode?: string; secret?: string };

/** Starts TOTP enrollment. Old unverified factors are removed first so they do not pile up. */
export async function startEnrollAction(): Promise<EnrollState> {
  const supabase = await createSupabaseServerClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims) redirect("/admin/login");

  const { data: factors } = await supabase.auth.mfa.listFactors();
  for (const f of factors?.all ?? []) {
    if (f.factor_type === "totp" && f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `admin-${Date.now()}` });
  if (error || !data) return { error: "인증 앱 등록을 시작하지 못했습니다. Supabase에서 TOTP가 켜져 있는지 확인하세요." };
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

export async function verifyMfaAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const factorId = String(formData.get("factorId") ?? "");
  const code = String(formData.get("code") ?? "").replace(/\s+/g, "");
  if (!factorId || !/^\d{6}$/.test(code)) return { error: "인증 앱의 6자리 코드를 입력하세요." };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) return { error: "코드가 맞지 않습니다. 인증 앱의 현재 코드를 다시 입력하세요." };

  const { data } = await supabase.auth.getClaims();
  const email = data?.claims?.email;
  if (typeof email === "string" && (await findAdminByEmail(getDb(), email))) {
    await markAdminMfa(getDb(), email, true);
  }
  redirect("/admin");
}

export async function signOutAction(): Promise<void> {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  redirect("/admin/login");
}
