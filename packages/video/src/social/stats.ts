// Step 14: per-post numbers from the platforms (views, likes, comments, shares). A number the
// platform does not give (yet) is null, never 0. Missing insight permissions surface as
// StatsPermissionError so the daily job can say "권한 필요" without failing the other platforms.

export interface PostStats {
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
}

export class StatsPermissionError extends Error {
  constructor(
    readonly platform: "youtube" | "threads" | "instagram",
    message: string,
  ) {
    super(message);
    this.name = "StatsPermissionError";
  }
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

/**
 * Meta insights ({ data: [{ name, values: [{ value }] }] }) → PostStats. `names` maps our field to
 * the metric name(s) to sum (Threads "replies", Instagram "comments").
 */
export function parseInsights(body: unknown, names: Record<keyof PostStats, string[]>): PostStats {
  const data = (body as { data?: { name?: string; values?: { value?: unknown }[]; total_value?: { value?: unknown } }[] })?.data ?? [];
  const byName = new Map<string, number | null>();
  for (const d of data) {
    if (!d?.name) continue;
    byName.set(d.name, num(d.values?.[0]?.value ?? d.total_value?.value));
  }
  const pick = (keys: string[]) => {
    const vals = keys.map((k) => byName.get(k)).filter((v): v is number => typeof v === "number");
    return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
  };
  return { views: pick(names.views), likes: pick(names.likes), comments: pick(names.comments), shares: pick(names.shares) };
}

/** Graph error codes 10 / 200 / 190-with-permission text, or a 403: the insights permission is missing. */
export function isMetaPermissionError(status: number, code: string, message: string): boolean {
  return code === "10" || code === "200" || status === 403 || /permission|insights/i.test(message);
}

export { num as statNumber };
