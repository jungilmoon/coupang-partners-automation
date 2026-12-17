// Article template for guides and reviews. The disclosure is fixed directly under the title by
// this template (it is not part of the post data, so it cannot be edited away). Prices are DB
// values shown with their basis date. Product links go through /go and only on a reader's click.
import type { PublicPost } from "@repo/content";
import { Disclosure } from "./disclosure";
import { ProductImage, ProductLink } from "./product-link";

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

export function Price({ price, basisDate }: { price: number; basisDate: string }) {
  return (
    <span className="whitespace-nowrap">
      <span className="font-semibold tabular-nums">{won(price)}</span>{" "}
      <span className="text-xs text-neutral-500">({basisDate} 기준, 변동될 수 있음)</span>
    </span>
  );
}

export function GuideArticle({ post }: { post: PublicPost }) {
  const byId = new Map(post.products.map((p) => [p.productId, p]));
  return (
    <article className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <h1 className="text-2xl font-bold leading-snug">{post.title}</h1>
        <Disclosure />
        <p className="text-neutral-700 dark:text-neutral-300">{post.summary}</p>
      </header>

      {post.criteria.length > 0 && (
        <section aria-labelledby="criteria">
          <h2 id="criteria" className="mb-2 text-lg font-semibold">
            고르는 기준
          </h2>
          <ol className="flex flex-col gap-2">
            {post.criteria.map((c, i) => (
              <li key={i}>
                <strong>{c.name}</strong>
                <span className="text-neutral-700 dark:text-neutral-300"> — {c.description}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section aria-labelledby="compare">
        <h2 id="compare" className="mb-2 text-lg font-semibold">
          한눈에 비교
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-neutral-300 text-left dark:border-neutral-700">
                <th scope="col" className="py-2 pr-2">상품</th>
                <th scope="col" className="py-2 pr-2">가격</th>
                {post.comparison.columns.map((c, i) => (
                  <th key={i} scope="col" className="py-2 pr-2">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {post.comparison.rows.map((r) => {
                const p = byId.get(r.productId);
                return (
                  <tr key={r.productId} className="border-b border-neutral-200 dark:border-neutral-800">
                    <th scope="row" className="py-2 pr-2 text-left font-medium">
                      {r.name}
                    </th>
                    <td className="py-2 pr-2">
                      {p && (p.isAvailable ? <Price price={p.price} basisDate={post.priceBasisDate} /> : "품절")}
                    </td>
                    {r.cells.map((cell, i) => (
                      <td key={i} className="py-2 pr-2">
                        {cell}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="products" className="flex flex-col gap-4">
        <h2 id="products" className="text-lg font-semibold">
          추천 상품
        </h2>
        {post.products.map((p, i) => (
          <div key={p.productId} className="flex flex-col gap-3 rounded border border-neutral-200 p-4 dark:border-neutral-800">
            <h3 className="font-semibold">
              {i + 1}. {p.name}
              {p.isRocket && <span className="ml-2 rounded bg-blue-100 px-1.5 py-0.5 text-xs font-normal text-blue-800">로켓배송</span>}
            </h3>
            {p.imageUrl && (
              // Only image URLs returned by the Coupang API are stored in products.image_url (1000px).
              <ProductImage
                src={p.imageUrl}
                alt={p.name}
                size={320}
                linkId={p.isAvailable ? p.linkId : null}
                postId={post.id}
                className="w-full max-w-80 rounded bg-white"
              />
            )}
            <p className="text-sm text-neutral-600 dark:text-neutral-400">추천 대상: {p.bestFor}</p>
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <p className="font-medium">장점</p>
                <ul className="ml-5 list-disc">
                  {p.pros.map((x, j) => (
                    <li key={j}>{x}</li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="font-medium">단점</p>
                <ul className="ml-5 list-disc">
                  {p.cons.map((x, j) => (
                    <li key={j}>{x}</li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {p.isAvailable ? (
                <Price price={p.price} basisDate={post.priceBasisDate} />
              ) : (
                <span className="rounded bg-red-100 px-2 py-0.5 text-sm text-red-800">품절</span>
              )}
              {p.isAvailable && p.linkId !== null && <ProductLink linkId={p.linkId} postId={post.id} />}
            </div>
          </div>
        ))}
      </section>

      {post.faq.length > 0 && (
        <section aria-labelledby="faq">
          <h2 id="faq" className="mb-2 text-lg font-semibold">
            자주 묻는 질문
          </h2>
          <dl className="flex flex-col gap-3">
            {post.faq.map((f, i) => (
              <div key={i}>
                <dt className="font-medium">Q. {f.q}</dt>
                <dd className="text-neutral-700 dark:text-neutral-300">A. {f.a}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </article>
  );
}
