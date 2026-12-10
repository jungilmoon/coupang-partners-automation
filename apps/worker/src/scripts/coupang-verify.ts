// One-time check after Coupang Partners final approval (docs/plan.md "최종 승인 전후"):
// exactly 1 search + 1 deeplink through CoupangClient (limits, api_usage, cache all apply),
// against the LOCAL database only. Prints the shape of the answers, never the keys.
//   pnpm --filter worker coupang:verify            (search "에어프라이어" + 1 deeplink)
//   pnpm --filter worker coupang:verify -- "검색어"  (that search only, to diagnose a keyword)
import { createCoupangClientWithDb } from "@repo/coupang";
import { createDb } from "@repo/db";
import { loadRootEnv } from "../env";
import { sanitizeError } from "../sanitize";

loadRootEnv();

function fail(msg: string): never {
  console.error(`[coupang:verify] ${msg}`);
  process.exit(1);
}

if (process.env.COUPANG_MOCK !== "false") fail("COUPANG_MOCK=false 로 바꾼 뒤 실행하세요(지금은 mock 모드입니다).");
if (!process.env.COUPANG_ACCESS_KEY?.trim() || !process.env.COUPANG_SECRET_KEY?.trim()) {
  fail(".env.local 의 COUPANG_ACCESS_KEY, COUPANG_SECRET_KEY 가 비어 있습니다.");
}
const url = process.env.DATABASE_URL ?? "";
let host = "";
try {
  host = new URL(url).hostname;
} catch {
  fail("DATABASE_URL 이 올바르지 않습니다.");
}
if (!["localhost", "127.0.0.1"].includes(host)) fail("로컬 DB(localhost)에서만 실행합니다.");

const hostOf = (u: string | null | undefined) => {
  try {
    return u ? new URL(u).hostname : "(없음)";
  } catch {
    return "(주소 아님)";
  }
};

const { db, close } = createDb(url);
const coupang = createCoupangClientWithDb(db);
let ok = true;
try {
  const keyword = process.argv.slice(2).find((a) => a !== "--")?.trim();
  const result = await coupang.search(keyword || "에어프라이어", { limit: 3 });
  const first = result.productData[0];
  console.log(`[search] OK · 상품 ${result.productData.length}개`);
  if (keyword) {
    console.log(`[search] 검색어 ${keyword.length}자: 딥링크는 건너뜀`);
  } else if (first) {
    console.log(
      `  첫 상품: productId=${first.productId} (${typeof first.productId}), 가격=${first.productPrice} (${typeof first.productPrice}), ` +
        `로켓=${first.isRocket}, 이미지=${hostOf(first.productImage)}, 링크=${hostOf(first.productUrl)}`,
    );
    const [link] = await coupang.deeplink([`https://www.coupang.com/vp/products/${first.productId}`]);
    console.log(`[deeplink] OK · 원래=${hostOf(link?.originalUrl)} → 단축=${hostOf(link?.shortenUrl)}`);
  } else {
    console.log("[deeplink] 건너뜀: 검색 결과가 비어 있습니다.");
  }
} catch (e) {
  ok = false;
  console.error(`[coupang:verify] 실패: ${sanitizeError(e)}`);
} finally {
  await close();
}
process.exitCode = ok ? 0 : 1;
