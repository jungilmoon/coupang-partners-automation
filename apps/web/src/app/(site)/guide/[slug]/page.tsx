import { PostPage, metadataFor, staticParamsFor } from "@/components/post-page";

export function generateStaticParams() {
  return staticParamsFor("guide");
}

export async function generateMetadata({ params }: PageProps<"/guide/[slug]">) {
  return metadataFor("guide", (await params).slug);
}

export default async function GuidePage({ params }: PageProps<"/guide/[slug]">) {
  return <PostPage type="guide" slug={(await params).slug} />;
}
