export function StaticPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <article className="flex flex-col gap-4 text-sm leading-relaxed [&_h2]:mt-4 [&_h2]:text-base [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc">
      <h1 className="text-2xl font-bold">{title}</h1>
      {children}
    </article>
  );
}
