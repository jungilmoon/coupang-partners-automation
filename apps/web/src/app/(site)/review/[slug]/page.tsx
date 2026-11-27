import { PostPage, metadataFor, staticParamsFor } from "@/components/post-page";

// Pages published after the build are rendered on demand with their params, so this route is
// allowed to block instead of serving an instant shell (Next 16 instant-navigation validation).
export const instant = false;

export function generateStaticParams() {
  return staticParamsFor("review");
}

export async function generateMetadata({ params }: PageProps<"/review/[slug]">) {
  return metadataFor("review", (await params).slug);
}

export default async function ReviewPage({ params }: PageProps<"/review/[slug]">) {
  return <PostPage type="review" slug={(await params).slug} />;
}
