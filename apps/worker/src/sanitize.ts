// Error text safe to store or log: no API keys, signatures or auth headers.
const REDACTIONS: [RegExp, string][] = [
  [/Authorization:\s*[^\n]*/gi, "Authorization: [redacted]"],
  [/CEA\s+algorithm=[^\n]*/gi, "CEA [redacted]"],
  [/sk-ant-[A-Za-z0-9_-]+/g, "[redacted]"],
  [/AIza[0-9A-Za-z_-]{20,}/g, "[redacted]"],
  [/([?&](?:secret|key|signature|access[-_]?key|token)=)[^&\s]*/gi, "$1[redacted]"],
];

/** Error text safe to store: no API keys, signatures or auth headers; at most 1000 chars. */
export function sanitizeError(err: unknown): string {
  let msg = err instanceof Error ? err.message : String(err);
  for (const [re, rep] of REDACTIONS) msg = msg.replace(re, rep);
  return msg.slice(0, 1000);
}
