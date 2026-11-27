import { PostPage, metadataFor, staticParamsFor } from "@/components/post-page";

// Pages published after the build are rendered on demand with their params, so this route is
// allowed to block instead of serving an instant shell (Next 16 instant-navigation validation).
export const instant = false;

export function generateStaticParams() {
  return staticParamsFor("guide");
}

export async function generateMetadata({ params }: PageProps<"/guide/[slug]">) {
  return metadataFor("guide", (await params).slug);
}

export default async function GuidePage({ params }: PageProps<"/guide/[slug]">) {
  return <PostPage type="guide" slug={(await params).slug} />;
}
