import { Suspense } from "react";
import { LoginForm } from "./login-form";

export const metadata = { title: "관리자 로그인", robots: { index: false, follow: false } };

const ERRORS: Record<string, string> = {
  not_admin: "관리자로 등록되지 않은 계정입니다. 운영자에게 등록을 요청하세요.",
};

async function ErrorMessage({ searchParams }: { searchParams: PageProps<"/admin/login">["searchParams"] }) {
  const { error } = await searchParams;
  const message = typeof error === "string" ? ERRORS[error] : undefined;
  return message ? <p className="rounded bg-red-50 p-3 text-sm text-red-700">{message}</p> : null;
}

export default function LoginPage({ searchParams }: PageProps<"/admin/login">) {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 px-4 py-16">
      <h1 className="text-xl font-semibold">관리자 로그인</h1>
      <Suspense fallback={null}>
        <ErrorMessage searchParams={searchParams} />
      </Suspense>
      <LoginForm />
      <p className="text-xs text-neutral-500">로그인 후 인증 앱(2단계 인증) 코드를 입력합니다.</p>
    </main>
  );
}
