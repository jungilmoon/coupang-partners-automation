import { redirect } from "next/navigation";
import { Suspense } from "react";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { signOutAction } from "../actions";
import { EnrollTotp, VerifyTotp } from "./mfa-forms";

export const metadata = { title: "2단계 인증", robots: { index: false, follow: false } };

async function MfaStep() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) redirect("/admin/login");
  if (data.claims.aal === "aal2") redirect("/admin");

  const { data: factors } = await supabase.auth.mfa.listFactors();
  const verified = factors?.totp.find((f) => f.status === "verified");
  return verified ? <VerifyTotp factorId={verified.id} /> : <EnrollTotp />;
}

export default function MfaPage() {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 px-4 py-16">
      <h1 className="text-xl font-semibold">2단계 인증</h1>
      <Suspense fallback={<p className="text-sm text-neutral-500">확인 중…</p>}>
        <MfaStep />
      </Suspense>
      <form action={signOutAction}>
        <button type="submit" className="text-xs text-neutral-500 underline">
          다른 계정으로 로그인
        </button>
      </form>
    </main>
  );
}
