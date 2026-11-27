// Step-4 completion check (local dev only):
// 1. generate one real draft from seed products (1 Anthropic call), run the checks, save it as "draft"
// 2. inject a wrong price into a copy and confirm the numbers check catches it.
// Usage: pnpm db:up && pnpm db:migrate && pnpm db:seed && pnpm --filter @repo/content draft:demo
import { createDb, schema } from "@repo/db";
import { eq } from "drizzle-orm";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { allChecksPassed, runChecks, type CheckResult } from "../checks";
import { getActivePrompt, loadDraftInput, loadExistingPostTexts, saveDraft } from "../db";
import { generateDraft } from "../generate-draft";
import { defaultDraftSlug } from "../slug";
import { createAnthropicLlm } from "../llm";
import { formatWon } from "../text";

const TOPIC_KEYWORD = process.argv[2] ?? "무선 이어폰";

const envPath = fileURLToPath(new URL("../../../../.env.local", import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set in .env.local");
if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set in .env.local");
const host = new URL(url).hostname;
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
  throw new Error(`draft:demo writes a draft row; refusing non-local database host "${host}"`);
}

function print(title: string, results: CheckResult[]): void {
  console.log(`\n[${title}] ${allChecksPassed(results) ? "모두 통과" : "실패 있음 (승인 잠금)"}`);
  for (const r of results) {
    console.log(`  ${r.passed ? "✔" : "✘"} ${r.label}`);
    for (const issue of r.issues) console.log(`      - ${issue}`);
  }
}

const { db, close } = createDb(url);
let exitCode = 0;
try {
  const [topic] = await db.select().from(schema.topics).where(eq(schema.topics.keyword, TOPIC_KEYWORD));
  if (!topic) throw new Error(`No topic with keyword "${TOPIC_KEYWORD}". Run pnpm db:seed first.`);

  const input = await loadDraftInput(db, topic.id);
  const prompt = await getActivePrompt(db, "guide");
  const llm = createAnthropicLlm({ model: process.env.ANTHROPIC_MODEL || undefined });
  console.log(`[draft:demo] topic="${topic.title}" products=${input.products.length} model=${llm.model} prompt=v${prompt.version}`);

  const { draft, model, promptVersion, slugSuggestion } = await generateDraft({ llm, prompt, input });
  console.log(`[draft:demo] slug suggestion: ${slugSuggestion ?? "(none)"}`);
  const existingPosts = await loadExistingPostTexts(db);
  const results = runChecks({ draft, input, existingPosts });
  print("생성된 초안", results);

  const slug = slugSuggestion ? `${slugSuggestion}-${Date.now().toString(36)}` : defaultDraftSlug(new Date());
  const { postId } = await saveDraft(db, { draft, input, model, promptVersion, slug });
  console.log(`\n제목: ${draft.title}\n저장: posts.id=${postId} slug=${slug} status=draft`);

  // Deliberate error: a price that differs from the DB value.
  const target = input.products[0]!;
  const wrong = target.price - 10_000;
  const tampered = structuredClone(draft);
  tampered.products[0]!.pros.push(`지금 ${formatWon(wrong)}에 살 수 있습니다.`);
  const tamperedResults = runChecks({ draft: tampered, input, existingPosts });
  print(`틀린 가격 주입: ${target.name} DB ${formatWon(target.price)} → 본문 ${formatWon(wrong)}`, tamperedResults);

  const numbers = tamperedResults.find((r) => r.id === "numbers")!;
  if (!allChecksPassed(results)) exitCode = 1;
  if (numbers.passed) {
    console.error("\n[draft:demo] 숫자 점검이 틀린 가격을 잡지 못했습니다.");
    exitCode = 1;
  }
} finally {
  await close();
}
process.exit(exitCode);
