import { listPrompts } from "@repo/content";
import { POST_TYPES, POST_TYPE_LABELS, type PostType } from "@repo/db";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { NewPromptForm } from "./new-prompt-form";

export const metadata = { title: "프롬프트" };

export default async function PromptsPage({ searchParams }: PageProps<"/admin/settings/prompts">) {
  await requireAdmin("operator");
  const { type } = await searchParams;
  const postType: PostType = (POST_TYPES as readonly string[]).includes(String(type)) ? (type as PostType) : "guide";
  const versions = await listPrompts(getDb(), postType);
  const active = versions.find((r) => r.isActive);

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">프롬프트</h1>
      <nav className="flex gap-3 text-sm">
        {POST_TYPES.map((t) => (
          <Link key={t} href={`/admin/settings/prompts?type=${t}`} className={t === postType ? "font-semibold" : ""}>
            {POST_TYPE_LABELS[t]}
          </Link>
        ))}
      </nav>
      <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
        <ul className="flex flex-col gap-1 text-sm">
          {versions.map((v) => (
            <li key={v.id}>
              v{v.version} {v.isActive && <span className="badge bg-green-100 text-green-800">사용 중</span>}
              <span className="ml-1 text-xs text-neutral-500">
                {new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short" }).format(v.createdAt)}
              </span>
            </li>
          ))}
        </ul>
        <div className="flex flex-col gap-4">
          <section>
            <h2 className="mb-1 text-sm font-medium">사용 중인 버전 미리보기</h2>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded bg-neutral-50 p-3 text-xs dark:bg-neutral-900">
              {active?.body ?? "활성 프롬프트가 없습니다."}
            </pre>
          </section>
          <section>
            <h2 className="mb-1 text-sm font-medium">새 버전 저장 (저장하면 바로 사용됨, 이전 버전은 보관)</h2>
            <NewPromptForm postType={postType} initialBody={active?.body ?? ""} />
          </section>
        </div>
      </div>
    </div>
  );
}
