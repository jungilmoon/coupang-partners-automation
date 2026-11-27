"use client";

import { useActionState } from "react";
import { signInAction, type FormState } from "./actions";

export function LoginForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(signInAction, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        이메일
        <input name="email" type="email" required autoComplete="username" className="input" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        비밀번호
        <input name="password" type="password" required autoComplete="current-password" className="input" />
      </label>
      {state.error && <p className="text-sm text-red-600">{state.error}</p>}
      <button type="submit" disabled={pending} className="btn-primary">
        {pending ? "확인 중…" : "로그인"}
      </button>
    </form>
  );
}
