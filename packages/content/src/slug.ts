// Post URL slugs: ASCII lowercase, digits and single hyphens (e.g. "wireless-earbuds-guide").
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidSlug(s: string): boolean {
  return s.length >= 3 && s.length <= 80 && SLUG_RE.test(s);
}

/** Temporary slug for a new draft; the editor sets the real one before approval. */
export function defaultDraftSlug(now: Date): string {
  const stamp = now.toISOString().replace(/\D/g, "").slice(0, 17); // yyyymmddhhmmssSSS
  return `draft-${stamp}`;
}
