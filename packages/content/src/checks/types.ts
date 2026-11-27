export type CheckId = "disclosure" | "forbidden_words" | "numbers" | "similarity" | "price_basis";

export interface CheckResult {
  id: CheckId;
  /** Korean label shown in the admin checklist. */
  label: string;
  passed: boolean;
  issues: string[];
}

export function result(id: CheckId, label: string, issues: string[]): CheckResult {
  return { id, label, passed: issues.length === 0, issues };
}
