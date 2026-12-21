import Link from "next/link";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth";
import { signOutAction } from "../login/actions";

export const metadata = { title: { default: "관리자", template: "%s · 관리자" }, robots: { index: false, follow: false } };

const NAV = [
  { href: "/admin", label: "대시보드" },
  { href: "/admin/topics", label: "주제" },
  { href: "/admin/categories", label: "카테고리" },
  { href: "/admin/products", label: "상품" },
  { href: "/admin/drafts", label: "검수 큐" },
  { href: "/admin/posts", label: "발행 글" },
  { href: "/admin/reports", label: "성과" },
  { href: "/admin/references", label: "레퍼런스" },
  { href: "/admin/videos", label: "영상" },
  { href: "/admin/distribution", label: "배포" },
  { href: "/admin/settings/prompts", label: "프롬프트" },
  { href: "/admin/settings/limits", label: "한도" },
  { href: "/admin/settings/channels", label: "채널 연결" },
  { href: "/admin/jobs", label: "작업" },
] as const;

async function Account() {
  const admin = await requireAdmin();
  return (
    <div className="flex items-center gap-3 text-xs text-neutral-500">
      <span>
        {admin.email} · {admin.role === "operator" ? "운영자" : "편집자"}
      </span>
      <form action={signOutAction}>
        <button type="submit" className="underline">
          로그아웃
        </button>
      </form>
    </div>
  );
}

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="sticky top-0 z-40 border-b border-neutral-200 bg-background dark:border-neutral-800">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <nav className="flex flex-wrap gap-4 text-sm">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} className="hover:underline">
                {n.label}
              </Link>
            ))}
          </nav>
          <Suspense fallback={null}>
            <Account />
          </Suspense>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <Suspense fallback={<p className="text-sm text-neutral-500">불러오는 중…</p>}>{children}</Suspense>
      </main>
    </div>
  );
}
