"use client";

import type { Settings, SETTINGS_LIMITS } from "@repo/db";
import { useActionState } from "react";
import { saveLimitsAction, type ActionResult } from "../../actions";

const FIELDS: { name: keyof Settings; label: string }[] = [
  { name: "dailyPublishLimit", label: "하루 발행 상한 (건)" },
  { name: "coupangHourlyLimit", label: "쿠팡 API 시간당 호출 상한 (회)" },
  { name: "llmMonthlyBudgetKrw", label: "LLM 월 예산 (원)" },
  { name: "topicAutoApproveDaily", label: "주제 자동 승인: 하루 최대 개수 (0이면 끔)" },
  { name: "topicAutoApproveMinScorePct", label: "주제 자동 승인: 최소 점수 (%, 70 = 점수 0.7 이상)" },
];

export function LimitsForm({ settings, limits }: { settings: Settings; limits: typeof SETTINGS_LIMITS }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(saveLimitsAction, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      {FIELDS.map((f) => (
        <label key={f.name} className="flex flex-col gap-1 text-sm">
          {f.label}
          <input
            name={f.name}
            type="number"
            required
            step={1}
            min={limits[f.name].min}
            max={limits[f.name].max}
            defaultValue={settings[f.name]}
            className="input"
          />
        </label>
      ))}
      {state.error && <p className="text-sm text-red-600">{state.error}</p>}
      {state.message && <p className="text-sm text-green-700">{state.message}</p>}
      <button type="submit" disabled={pending} className="btn-primary self-start">
        저장
      </button>
    </form>
  );
}
