// Step 15: how often a person agreed with the machine (display only; the switches are never locked).
export function AgreementNote({ rate, n, what }: { rate: number | null; n: number; what: string }) {
  if (n === 0 || rate === null) {
    return <p className="text-xs text-amber-700 dark:text-amber-400">{what} 일치율: 사람 판정 기록이 아직 없습니다(사람이 직접 승인하거나 올리면 쌓입니다).</p>;
  }
  const pct = Math.round(rate * 100);
  const low = rate < 0.9;
  const few = n < 10;
  return (
    <p className={`text-xs ${low || few ? "text-amber-700 dark:text-amber-400" : "text-green-700 dark:text-green-400"}`}>
      {what} 최근 {n}건 일치율 {pct}% · 사람 판정 {n}건
      {low && " — 90% 아래입니다. 자동 처리 결과를 더 자주 확인하세요."}
      {!low && few && " — 기록이 아직 적습니다."}
    </p>
  );
}
