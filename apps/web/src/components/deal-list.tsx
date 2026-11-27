import { ProductLink } from "./product-link";

export type DealItem = {
  productId: number;
  name: string;
  price: number;
  imageUrl: string | null;
  isRocket: boolean;
  linkId: number | null;
  rank: number;
  basisDate: string;
};

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

export function DealList({ deals }: { deals: DealItem[] }) {
  if (deals.length === 0) return <p className="text-sm text-neutral-500">이 날짜의 특가 정보가 없습니다.</p>;
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {deals.map((d) => (
        <li key={d.productId} className="flex flex-col gap-2 rounded border border-neutral-200 p-3 text-sm dark:border-neutral-800">
          {d.imageUrl && (
            // Only image URLs returned by the Coupang API.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={d.imageUrl} alt={d.name} width={120} height={120} loading="lazy" className="h-28 w-28 object-contain" />
          )}
          <p className="font-medium">
            {d.rank}. {d.name}
            {d.isRocket && <span className="ml-1 rounded bg-blue-100 px-1.5 py-0.5 text-xs text-blue-800">로켓배송</span>}
          </p>
          <p>
            <span className="font-semibold tabular-nums">{won(d.price)}</span>
            <span className="ml-1 text-xs text-neutral-500">({d.basisDate} 기준, 변동될 수 있음)</span>
          </p>
          {d.linkId !== null && <ProductLink linkId={d.linkId} postId={null} />}
        </li>
      ))}
    </ul>
  );
}
