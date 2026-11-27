import { PostPage, metadataFor, staticParamsFor } from "@/components/post-page";

export function generateStaticParams() {
  return staticParamsFor("review");
}

export async function generateMetadata({ params }: PageProps<"/review/[slug]">) {
  return metadataFor("review", (await params).slug);
}

export default async function ReviewPage({ params }: PageProps<"/review/[slug]">) {
  return <PostPage type="review" slug={(await params).slug} />;
}
