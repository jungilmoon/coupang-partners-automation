import Link from "next/link";
import { kstDateLabel } from "@/lib/site";

export type PostListItem = {
  id: number;
  slug: string;
  type: "guide" | "review" | "deal";
  title: string;
  summary: string;
  publishedAt: Date;
  categoryName: string | null;
};

export function PostList({ posts, empty }: { posts: PostListItem[]; empty: string }) {
  if (posts.length === 0) return <p className="text-sm text-neutral-500">{empty}</p>;
  return (
    <ul className="flex flex-col gap-4">
      {posts.map((p) => (
        <li key={p.id} className="rounded border border-neutral-200 p-4 dark:border-neutral-800">
          <Link href={`/${p.type === "review" ? "review" : "guide"}/${p.slug}`} className="text-base font-semibold hover:underline">
            {p.title}
          </Link>
          <p className="mt-1 line-clamp-2 text-sm text-neutral-600 dark:text-neutral-400">{p.summary}</p>
          <p className="mt-2 text-xs text-neutral-500">
            {p.categoryName ? `${p.categoryName} · ` : ""}
            {kstDateLabel(p.publishedAt)}
          </p>
        </li>
      ))}
    </ul>
  );
}
