# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# 쿠팡파트너스 콘텐츠 자동화

구매 가이드 사이트 + 어드민 + 워커. 흐름은 주제 선정 → 상품 수집 → AI 초안 → 검수 → 발행 → 숏폼 → 배포입니다.

## 현재 상태

작업 전에 `docs/progress.md`를 읽어 지금 몇 단계까지 끝났는지 확인합니다. 기획 전체(데이터 모델, 라우터 표, 배치 일정, 단계별 프롬프트와 완료 기준)는 `docs/plan.md`에 있습니다. 원본은 Claude Docs 문서이고, 같은 내용의 PDF가 루트에 있습니다.

## 스택
- pnpm(12) + Turborepo 모노레포, TypeScript strict(`tsconfig.base.json`), Node.js 22 이상
- `apps/web`: Next.js 16 App Router + Tailwind 4(Turbopack). 독자 사이트, `/admin`, `/api`를 한 앱에 둡니다. 인증은 Supabase Auth(5단계).
- `apps/worker`: Node + tsx + BullMQ(Redis). 배치 작업 9개(14단계 조회수 수집·주간 성과 반영 포함)를 KST cron으로 돌립니다(아래 "워커" 참고).
- `packages/*`: `@repo/db`, `@repo/coupang`, `@repo/content`, `@repo/jobs`, `@repo/video`(10단계 레퍼런스 클라이언트, 11단계 대본·음성), `@repo/render`(11-3 Remotion, GitHub Actions 전용), `@repo/qa`, `@repo/social`. 빌드 없이 TypeScript 소스를 바로 export합니다(`"exports": "./src/index.ts"`). 그래서 web에서 쓰려면 `next.config.ts`의 `transpilePackages`에 추가해야 합니다.
- DB: PostgreSQL(운영은 Supabase/Neon) + Drizzle ORM(2단계)
- LLM: Anthropic SDK 구조화 출력(JSON), 기본 모델은 Sonnet 5.5
- 영상: Remotion + TTS, 파일은 Cloudflare R2
- 테스트: Vitest(패키지마다 `src/**/*.test.ts`)

**Next.js 16 주의:** 학습 데이터와 API가 다릅니다. `apps/web`에서 코드를 쓰기 전에 `apps/web/AGENTS.md`의 안내대로 `apps/web/node_modules/next/dist/docs/`의 해당 가이드를 확인합니다. `cacheComponents`가 켜져 있고, `LayoutProps`/`PageProps` 같은 라우트 타입은 `next typegen`이 생성합니다.

## 명령어
- `pnpm dev`: web(http://localhost:3000)과 worker 실행
- `pnpm lint` / `pnpm typecheck` / `pnpm test` / `pnpm build`: turbo로 모든 패키지 실행(결과 캐시)
- 한 패키지만: `pnpm --filter @repo/content test` (web, worker는 `--filter web`, `--filter worker`)
- 테스트 파일 하나만: `pnpm --filter @repo/content exec vitest run src/disclosure.test.ts`
- 테스트 이름으로: `pnpm --filter @repo/content exec vitest run -t "hasDisclosure"`
- 로컬 Postgres와 Redis: `pnpm db:up` / `pnpm db:down` (docker compose)
- DB 스키마 변경: `packages/db/src/schema.ts`를 고친 뒤 `pnpm db:generate`(SQL 마이그레이션 생성, `packages/db/drizzle/`에 커밋) → `pnpm db:migrate` → 필요하면 `pnpm db:seed`(모든 테이블을 비우고 가짜 데이터를 다시 넣음). DB 내용을 화면으로 보려면 `pnpm db:studio`
- `pnpm db:migrate`는 drizzle-kit이 아니라 `packages/db/src/scripts/migrate.ts`를 실행합니다. drizzle-kit migrate는 실패 원인을 출력하지 않기 때문입니다.

## DB (`@repo/db`)
- 스키마 `packages/db/src/schema.ts`, enum 값과 한국어 이름표는 `packages/db/src/labels.ts` 한 곳에서 관리합니다. enum을 바꿀 때는 labels.ts를 고칩니다.
- 글 상태 enum은 영어 값을 씁니다: `topic_candidate → products_collected → draft → in_review → scheduled → published → needs_update`, 그리고 `unpublished`(비공개). 주제 상태(`pending/approved/held/rejected`)는 별도 enum입니다.
- 금액은 원 단위 정수, 시각은 `timestamptz`, 가격 기준일은 `posts.price_basis_date`입니다. `clicks`에는 개인정보 컬럼을 두지 않습니다(테스트가 컬럼 목록을 고정합니다).
- DB 테스트는 PGlite(메모리 안의 Postgres)에 실제 마이그레이션을 적용해서 돌리므로 Docker 없이 실행됩니다. 다만 PGlite는 통과하는데 운영 드라이버(postgres.js)에서만 실패하는 경우가 있습니다. `sql` 템플릿 안의 식(예: `coalesce(...)`)과 비교할 때는 `Date`를 그대로 넘기지 말고 `toISOString()` 문자열로 넘깁니다(14단계 `social-stats` 실패, 2026-12-20). 새 쿼리는 로컬 Docker Postgres에서도 한 번 돌려 봅니다. 앱 코드의 연결은 `createDb(url)`(postgres.js)을 씁니다.
- `api_cache`는 기획서 데이터 모델에 없던 테이블입니다(3단계에서 승인받아 추가). 외부 API 응답 캐시용입니다.

## 쿠팡 클라이언트 (`@repo/coupang`)
- 패키지가 공개하는 생성 함수는 `createCoupangClientWithDb(db)` 하나입니다. 환경변수를 읽고, `api_usage`와 `api_cache` 테이블을 씁니다. `CoupangClient` 생성자, 메모리 저장소, `FakeClock`, 전송 함수는 일부러 공개하지 않습니다. 한도·기록·캐시를 우회하지 못하게 하려는 것이고, 테스트에서만 상대 경로로 가져옵니다(정책 검토 지적 반영). `index.ts`의 공개 목록은 테스트가 고정합니다.
- 실제 모드(`COUPANG_MOCK=false`)에서는 DB 저장소와 실제 시계만 허용합니다. `COUPANG_HOURLY_LIMIT`은 30을 넘을 수 없습니다.
- `apps/web`은 `@repo/coupang`을 import할 수 없습니다(eslint `no-restricted-imports`). 쿠팡 호출은 워커만 합니다.
- 호출 하나는 `src/client.ts`의 `#request()` 안에서 다음 순서로 처리됩니다: 캐시 → 한도 확인(대기) → `api_usage` 기록(status `sent`) → 전송 → `rCode`와 zod 검증 → 캐시 저장. 기록을 **전송보다 먼저** 하기 때문에, 기록에 실패한 호출은 보내지지 않습니다. 한도 확인부터 전송까지는 프로세스 안에서 한 번에 하나씩만 실행됩니다. 내부 필드는 ES `#private`이고, `CACHE_TTL_MS`는 `Object.freeze`로 고정했습니다.
- 실제 모드에서는 `createCoupangClientWithDb`에 넘긴 db가 진짜 Drizzle Postgres DB(`createDb`)인지 실행 중에도 확인합니다(drizzle `is(db, PgDatabase)`).
- 쿠팡 공식 제한(2026-12-11 확인): 검색 1분당 50회, 리포트 1시간당 500회, 제한에 도달하면 24시간 사용 정지. 우리 상한(기본 20/시간, 최대 30)은 이보다 훨씬 낮게 유지합니다. 입력 제한: 검색어 50자(`SEARCH_KEYWORD_MAX`), 딥링크 URL 20개(`DEEPLINK_URL_MAX`). 클라이언트가 넘는 요청은 보내기 전에 거부하고, `createLinks`는 20개씩 나눠 보냅니다. API 응답의 `productUrl`이 이미 우리 Sub ID의 파트너스 링크(`isTrackedPartnerUrl`)이면 딥링크를 부르지 않고 그대로 저장합니다(다시 변환하면 "url convert failed").
- 한도는 토큰 버킷이 아니라 `api_usage`의 최근 1시간 호출 수로 겁니다(승인받은 변경). 기본은 시간당 20회이고, 검색은 분당 50회 제한이 추가로 걸립니다. 기다려야 하는 시간이 `COUPANG_MAX_WAIT_MS`를 넘으면 `RateLimitDeferredError`(`retryAt` 포함)를 던집니다. 이 경우 워커 작업은 그 시각으로 다시 예약합니다.
- 캐시 보관 기간: 검색·카테고리 베스트 24시간, 골드박스 1시간, 딥링크 30일. 리포트는 캐시하지 않습니다.
- mock 모드(`COUPANG_MOCK`가 정확히 `"false"`가 아니면 전부 mock)에서는 `fixtures/coupang/*.json`을 씁니다. 사용량은 `provider="coupang-mock"`으로 따로 기록되어 실제 한도에 섞이지 않습니다. 검색어 `__error__`를 넣으면 rCode 오류 응답이 나옵니다.
- 엔드포인트 경로(`/v2/providers/affiliate_open_api/apis/openapi/v1/...`)와 응답 형식(`src/schemas.ts`, fixture)은 공개 자료를 기준으로 만들었습니다. 최종 승인 뒤 실제 호출로 확인해야 합니다(`docs/plan.md` "최종 승인 전후").
- 테스트에서는 `FakeClock`(sleep을 호출하면 시간이 바로 흐름), `MemoryUsageStore`, `MemoryCacheStore`를 씁니다.

## 초안과 자동 점검 (`@repo/content`)
- LLM 출력 스키마(`src/draft-schema.ts`)에는 가격 필드가 없습니다. 상품은 `productId`로만 가리키고, 가격과 기준일은 렌더링할 때 DB 값으로 넣습니다. 스키마에 숫자 필드를 추가하지 않습니다.
- 가격 기준일은 고른 상품들의 `last_checked_at` 중 가장 오래된 날(KST)입니다. 한 번도 가격을 점검하지 않은 상품은 초안에 넣지 않습니다.
- 본문에 내부 상품 번호("5번 상품", "상품 ID", productId)를 쓰지 않습니다. 고정 규칙에 있고, 금지어 점검이 잡습니다.
- 자동 점검은 `runChecks()`(대가성 문구, 금지어, 숫자와 DB 값 일치, 유사도 0.5) 하나로 실행하고, 하나라도 실패하면 승인을 잠급니다. 숫자 점검은 금액이 DB 가격과 같은지, 다른 숫자가 입력(상품명, 주제, 메모)에 있는지 봅니다.
- 금지어 자동 교체(2026-12-24, `forbidden-fix.ts`): "무조건"은 주장이 아닌 문장(질문, "…것은 아닙니다", "…기보다", "…확인하세요")에서만 항상·무작정·되도록으로 바꿉니다(LLM 호출 없음, 허용 목록 방식). "무조건 좋습니다" 같은 단정은 순화하지 않고 막아 둡니다. 초안 생성 직후, 자동 승인 직전(사람이 승인한 적 없는 글만), 검토 화면의 버튼에서 씁니다. 가격·효과·건강 주장("최저가 보장", "치료 효과" 등)은 비슷한 말로 바꾸면 거짓 주장이 점검을 통과하게 되므로 바꾸지 않고 사람이 고칩니다.
- 초안 검토 화면의 문구 찾기는 `searchDraft`(`draft-search.ts`)가 합니다. 편집 칸을 추가하면 `draftFields`와 입력칸의 `data-field`도 함께 추가합니다. 두 모듈은 브라우저에서도 쓰므로 `@repo/content/browser`로 가져옵니다.
- 테스트는 가짜 `LlmClient`를 씁니다. 실제 호출 확인은 `pnpm --filter @repo/content draft:demo`(로컬 DB 전용, 1회 호출)로 합니다.
- 프롬프트 원문은 `src/prompts/*.md`이고, 시드가 이를 `prompts` 테이블 v1로 넣습니다. 새 버전은 `createPromptVersion()`으로 추가합니다.
- `apps/web`은 `createAnthropicLlm`, `generateDraft`를 import할 수 없습니다(eslint). LLM 호출은 워커만 합니다.

## 수동 상품 (`@repo/content/src/manual-products.ts`, 9-2단계)
- 쿠팡 API 최종 승인 전에는 관리자가 쿠팡 상품 페이지를 보고 상품을 직접 등록합니다(`products.source = "manual"`). 쿠팡 페이지를 읽어 오는 코드는 만들지 않고, 수동 상품에는 이미지를 넣지 않습니다.
- 링크는 파트너스 사이트에서 만든 `link.coupang.com/a/...`, `coupa.ng/...`만 받습니다(`isPartnersLink`). 일반 상품 페이지 주소는 수수료가 없어서 받지 않습니다.
- 수동 상품의 가격은 "가격 확인"(`recheckManualPrice`)으로만 갱신합니다. 초안 검토 화면에서는 API 상품도 같은 버튼으로 확인합니다(2026-12-28, 검색에서 못 찾는 상품 때문에 기준일이 잠기는 문제). "쿠팡에서 보기"는 제휴 링크가 아닌 일반 상품 주소(`coupangPageUrl`)입니다. API 가격 점검과 같은 규칙(10% 이상 변동이나 품절이면 발행 글을 업데이트 필요로)을 씁니다.
- 수동 글은 `createManualPost`로 `products_collected` 상태로 만들고, 초안은 기존 `generate-drafts` 작업이 씁니다.
- 운영 DB에는 시드를 하지 않으므로, 워커가 시작할 때 guide 프롬프트가 없으면 v1을 넣습니다(`apps/worker/src/prompts.ts`).

## 카테고리와 쿠팡 카테고리 (9-4단계)
- 우리 카테고리는 `categories.coupang_category_id`로 쿠팡 베스트 카테고리 하나에 연결합니다(unique). 번호표는 `@repo/content`의 `COUPANG_BEST_CATEGORIES` 한 곳에서 관리하고, 연결은 `setCategoryCoupangId`로만 합니다.
- 08:00 주제 추천은 연결된 카테고리마다 베스트를 한 번 조회합니다. 시즌 키워드는 쿠팡 번호로 카테고리를 찾고, 없으면 slug로 찾습니다. 베스트 주제 키워드는 `shortenProductKeyword`로 줄입니다.
- 주제 추천은 하루 0건이 되면 안 됩니다. 시즌 → 베스트 → 상시 키워드(`apps/worker/src/jobs/evergreen-topics.ts`, 출처 `evergreen`) 순서로 채우고, 베스트 조회가 실패하거나 한도에 걸려도 상시 키워드로 채웁니다. 쿠팡 캐시 이름에는 요청 경로가 들어갑니다(베스트는 카테고리 번호가 경로에 있음).
- 주제는 그 계절의 저렴한 생활 아이디어 상품 위주입니다(2026-12-21 운영자 결정). 시즌 키워드는 달마다 15개(여러 카테고리), 상시 키워드도 저렴한 생활용품이고, 가격 상한은 `@repo/content`의 `TOPIC_PRICE_MAX`(30,000원) 하나입니다. 베스트는 상한보다 비싼 상품을 주제로 만들지 않고, 상품 수집은 상한 이하만 넣으며 3개(`MIN_PRODUCTS_PER_POST`)보다 적으면 주제를 보류로 바꾸고 이유를 `score_reason`에 남깁니다. 시즌 점수는 그날 고른 순서로 0.8부터 0.02씩 내려갑니다.
- 시즌·상시 키워드는 DB `topic_keywords`에 있고 어드민 `/admin/topics/keywords`(주제 화면의 "추천 키워드 관리", 바꾸기는 operator)에서 고칩니다(2026-12-21). 코드의 `SEASON_KEYWORDS`·`EVERGREEN_TOPICS`는 기본값이고, 워커가 시작할 때와 주제 추천 때 `ensureDefaultTopicKeywords`가 `settings.topic_keywords_installed_at`이 비어 있을 때 **한 번만** 넣습니다(카테고리는 그때 쿠팡 번호 → slug로 찾음). 그 뒤에는 코드 기본값을 바꿔도 운영에 반영되지 않으니 화면에서 고칩니다. 함수는 `@repo/content`의 `topic-keywords.ts`입니다.
- 상품 수집(하루 3개 주제, 2026-12-21 하루 3개 발행)은 오래된 주제부터 고르고 점수는 같은 시각 주제끼리만 봅니다(2026-12-20, 점수 순이면 사람이 승인한 주제가 굶음). 주제 자동 승인 개수는 수집 개수를 넘기지 않습니다(운영 설정 3). 검색 결과의 중복 상품을 빼고, 글과 `post_products`를 한 트랜잭션으로 저장합니다. 초안 생성은 상품이 연결된 글만 고릅니다.

## 레퍼런스 분석 (10단계, `@repo/video/src/references`, `/admin/references`)
- 인기 쇼츠의 **형식**(훅, 장면 수, 컷 길이, 자막, CTA)만 텍스트로 저장합니다(`video_references`). 영상·썸네일·자막을 내려받거나 저장하는 코드와 컬럼을 만들지 않습니다.
- 검색은 YouTube Data API(공식), 분석은 Gemini `generateContent`에 유튜브 주소(`file_data.file_uri`)만 넘깁니다. 키는 URL이 아니라 `x-goog-api-key` 헤더로 보냅니다.
- 하루 상한(KST): 검색 20회, 분석 30개(`REFERENCE_DAILY_*`, `@repo/content`). 호출은 보내기 전에 `api_usage`(provider `youtube`/`gemini`)에 기록하고, 검색은 `api_cache`에 24시간 둡니다.
- 분석서는 `ReferenceAnalysisSchema`로 검증합니다. 다른 키는 거부하고, 따옴표로 묶인 15자 넘는 문장(대사 인용)이 있으면 저장하지 않습니다.
- 작업 `reference-search`/`reference-analyze`는 `references` 큐에서 어드민이 눌렀을 때만 실행되고 재시도하지 않습니다. 운영에서 `REFERENCE_MOCK`이 정확히 `false`가 아니면 막힙니다.
- 실패 사유는 `describeReferenceError`가 한국어로 바꿔서 레퍼런스 행, `jobs`, 텔레그램 알림에 남깁니다(형식 검사 실패는 항목 이름과 이유, 402·429·비공개 영상·하루 한도는 안내 문장).
- 유튜브에서 받은 제목·채널·길이·조회수·게시일은 30일이 지나면 지웁니다(워커가 6시간마다 `purgeStaleReferenceMetadata`). 만료된 유튜브 검색 캐시(`api_cache`의 `youtube:*`)도 같이 지우고(`purgeExpiredYoutubeCache`), 30일은 캐시가 아니라 실제로 받은 시각(`fetchedAt`)부터 셉니다.
- `apps/web`은 `@repo/video`를 import할 수 없습니다(eslint). 화면은 `@repo/content`의 DB 함수만 씁니다.

## 숏폼 영상 (11단계, `@repo/content/src/videos.ts`, `@repo/video/src/script`, `/admin/videos`)
- 11-3b(GitHub Actions 렌더링 연결)까지 했습니다. **렌더링은 GitHub Actions에서 하고, 운영 서버에서는 하지 않습니다.**
- 렌더링 연결(11-3b, `@repo/content/src/video-render-state.ts`, `apps/worker/src/jobs/video-render.ts`, `.github/workflows/render.yml`)
  - 어드민 "영상 만들기(렌더링)" → `render-video` 작업 → 워커가 AI 배경과 지시서(`videos/{코드}/render.json`)를 R2에 올림 → 영상을 `rendering`으로 바꾸고 `render_id`를 저장 → `render.yml` 실행
  - Actions(`packages/render/src/ci.ts`)가 `video.mp4`, `cover.jpg`, `og.jpg`를 R2에 올리고 `/api/render-callback`에 HMAC 서명(`RENDER_CALLBACK_SECRET`)으로 알립니다. 콜백은 같은 `render_id`의 `rendering` 영상만 바꿉니다(`completeVideoRender`).
  - GitHub 토큰(`GITHUB_RENDER_TOKEN`)은 이 저장소 Actions 권한만 가진 fine-grained 토큰이고 운영 서버에만 둡니다. 저장소 Secrets에는 R2 키와 콜백 비밀값만 둡니다.
  - 30분 넘게 끝나지 않은 렌더링은 다시 시작할 수 있습니다(`RENDER_STALE_MS`). 실패하면 이전 단계로 돌아가고, 예전 MP4는 그대로 둡니다.
  - `/v/{코드}/og.jpg`는 R2의 공유 이미지를 사이트 주소로 전달합니다(og:image).
  - 영상 맨 앞 1.2초(`COVER_MS`)는 썸네일 전용 표지(`Cover.tsx`)이고 `cover.jpg`도 이 화면입니다. 음성은 표지 동안에도 시작하고, 대가성 문구는 표지 위에 그대로 있습니다.
- 운영자에게 영상을 말할 때(화면, 텔레그램 알림)는 영상 번호(`/admin/videos/33`의 33)와 제목, 코드로 적습니다(`videoLabel`, 2027-01-01). 글 번호는 쓰지 않습니다.
- `videos`는 글 하나에 영상 하나입니다. 코드는 3자리(`VIDEO_CODE_ALPHABET`, 0·O·1·I·L 없음)이고, `/v/[code]`는 대소문자를 가리지 않습니다.
- 대본 스키마 `VideoScriptSchema`는 `@repo/content`에 있습니다. 상품은 `productId`로만 가리키고 가격 필드는 없습니다. `validateVideoScript`는 금액을 항상 거부합니다(영상은 남고 가격은 바뀜). 입력에 없는 숫자, 금지어, 예상 길이 50초 초과도 거부합니다.
- **광고형 영상(2026-12-29 운영자 결정, 2026-12-31 자료 영상 보관함으로 변경, `video-ad.ts`, `stock-library.ts`, `video-footage.ts`, `video-style.ts`, `@repo/video/src/ad`, `packages/render/src/AdScenes.tsx`, `packages/render/python/motion.py`)**
  - 방식은 `ad_a`(A안, 기본), `ad_b`(B안)입니다. **예전 모션 그래픽(`classic`)으로는 새로 만들지 않고, 실패해도 그쪽으로 바꾸지 않습니다**(2026-12-31 운영자 결정, 화면 선택지는 `NEW_VIDEO_STYLES`). `classic`은 예전에 만든 영상을 위해 코드에만 남깁니다. 기본값은 `settings.video_style`, 영상별 값은 `videos.style`입니다.
  - **대본을 먼저 쓰고**, 장면마다 맞는 화면을 자동으로 찾습니다. 순서는 Pixabay·Coverr의 실사 영상과 보관함 → Pixabay의 실제 사진(천천히 움직이는 화면) → 상품 화면입니다. 운영자에게 영상을 찾아 올려 달라고 하지 않습니다(2026-12-31). 한 번 쓴 영상도 대본에 맞으면 다시 씁니다. 비슷하면 최근 30일(`recentFootageKeys`)에 안 쓴 것을 먼저 고르고, 한 영상 안에서는 긴 영상의 다른 부분을 여러 장면에 나눠 씁니다(`freePiece`). 그린 화면(Cloudflare FLUX)은 `AD_DRAW_SCENES=true`일 때만 넣고 기본은 끕니다. 돈이 드는 방법은 쓰지 않습니다.
  - **자료 영상 보관함**(`stock_clips`, R2 `library/{id}.mp4`, `/admin/videos/library`): 사람이 보고 고른 실사 영상입니다. 온라인 후보와 함께 설명과 영어 태그(`shows`)로 고릅니다. 다시 렌더링하면 빈 장면만 다시 찾습니다.
  - 보관함 업로드는 `/api/library-upload`(operator, 90MB, 메모리에 두지 않고 R2로 흘려 보냄)입니다. 출처는 Coverr·Pexels·Pixabay 페이지 주소만 받습니다. **Pexels는 약관이 자동 수집을 금지하므로 코드나 Claude가 내려받지 않고** 사람이 사이트에서 받아 올립니다. Coverr·Pixabay는 공식 API로 골라 몇 편씩만 받습니다.
  - 사람은 국적·인종과 상관없이 나와도 됩니다(2026-12-31 운영자 결정). 어린이, 상표, 술·담배·약, 노출은 계속 뺍니다(`isUnsuitable`). 그린 화면에는 사람을 넣지 않습니다(`hasPeople`).
  - Pixabay 사진(`createPixabayPhotos`, `endpoint photo-search`, 하루 200회)은 주소가 24시간만 살아 있어서 고른 사진만 R2 `videos/{코드}/ad-scene-{i}.jpg`에 두고 `ad_assets.photos`에 출처를 남깁니다. 표시는 `STOCK_SCENE_LABEL`입니다. Pixabay의 `isLowQuality`는 "추천작이 아님"이라는 뜻이라 거르지 않습니다.
  - 무료 한도(Cloudflare 429, 하루 상한)로 화면을 확인하지 못하면 찾은 것까지 저장하고 3시간 뒤 저절로 다시 렌더링합니다(`FootageWaitError`, `RENDER_WAITS_MAX` 12번, 마지막에는 상품 화면으로 완성). 확인하지 못한 화면은 쓰지 않습니다. 빈 장면은 `SECOND_LOOK_PROMPT`로 한 번 더, 소재·장소·해결된 모습까지 넓혀 고릅니다. 영상 사이트의 일시 오류(5xx)는 `joinFootage`가 쉬었다가 세 번까지 다시 묻고, 그래도 안 되면 첫 렌더링만 한 번 기다립니다(`patient`).
  - 영상 하나는 **상품 하나**만 다룹니다. 워커가 `pickAdProduct`로 글의 상품 사진(블라인드 제외)을 메모리로만 받아 흰 배경·윤곽·크기·선명도를 점수 매기고, 비슷하면 글의 순서를 따릅니다. 쓸 사진이 없어도 영상은 만듭니다(아래 지침).
  - **영상 제작 지침(2027-01-01 운영자 결정): 대본이나 상품 사진 때문에 영상을 못 만드는 일은 없게 합니다.**
    - 대본: 사진이 좋은 상품 → 다음 상품 → 30분마다 다시(4번 거부되거나 19시가 되면) → 예비 대본(`script/ad-backup.ts`, LLM 없음, 어떤 상품에도 맞는 "고르기 어려울 때" 이야기 12개). 손으로 누른 대본은 바로 예비 대본으로 넘어갑니다. 예비 대본에 상품의 효능을 쓰지 않습니다.
    - 사진: 누끼 → 사진 카드 → 쿠팡 큐에서 사진 주소만 다시 찾기(`price-check`에 `postId`, `refreshProductPhotos`) → 상품 이름 카드(`AdProduct`의 `name`, 공개 전에는 "?").
    - 그날 영상(`video_tasks`, `daily-videos.ts`): 스위치가 켜진 동안 발행된 글을 적어 두고, 30분마다 `publish-scheduled` 끝에서 멈춘 단계부터 이어 합니다. 처음 발행되는 글만 적고 다시 발행되는 글은 적지 않으며(2027-01-02 운영자 결정), 스위치를 켜기 전 글도 저절로 만들지 않습니다. 비디오 큐가 비었을 때만 움직입니다. 19시부터는 80% 자동 중지를 무시하고(각 API 상한은 그대로), 21시부터는 무료 한도를 기다리지 않습니다(`settle`). 못 끝낸 글은 이틀 더 이어 합니다. 업로드는 한 번도 시도하지 않은 플랫폼만 다시 합니다.
    - 차례를 기다리는 영상(`video_tasks.held`, `holdVideos`): 만들어 둔 영상을 그날 하루 한도(3개)만큼 공개된 날에만, 그 뒤에 하루 한 편, 영상 번호 순으로 올립니다(`releaseNextHeld`). 기다리는 영상은 다시 렌더링해 QA를 통과해도 올리지 않습니다(`autoUploadAfterQa`의 `isVideoHeld`).
    - 22시 30분에 그날 결과를 텔레그램으로 한 번 보냅니다.
  - 장면은 `AD_SCENES` 7개로 고정입니다: 후킹 → 상황 → 하던 방법의 불편 → 집기 → 쓰기 → 상품 공개 → 특징(그 뒤 템플릿의 프로필 링크). 상품 이름은 상품 공개 전에 말하지 않습니다. 글자는 읽는 자막 대신 `caption`을 크고 짧은 두 줄로 넣습니다(`ad-text.ts`).
  - 대본은 Claude가 씁니다(`generateAdScript`, 초안 최대 3번 + 흐름 다듬기 1번). `script.ad.shots`에 앞 여섯 장면의 영어 검색어(`queries`), 꼭 보여야 하는 것(`show`, "table/counter"처럼 같은 뜻은 `/`), 물건과 장소만 적은 그림 설명(`picture`)이 들어갑니다. 빨간 액체는 피처럼 보여서 거부합니다. 써 본 척하는 표현은 거부합니다(`adScriptIssues`). 상품 이름 속 흔한 낱말(usb, suv, lint 등, `COMMON_NAME_WORDS`)은 상표로 보지 않습니다. AI 인물 시절 대본은 `shots`가 없어서 광고형으로 렌더링하려면 대본을 다시 만듭니다.
  - 실사 영상 고르기(`pickFootage`, `joinFootage`로 두 곳을 함께 검색): **공식 API만** 씁니다(`api_usage` 선기록, 24시간 캐시, AI·유료 영상 제외). Pixabay(`PIXABAY_API_KEY`, 하루 200회, 키가 주소에 들어가므로 오류에 주소를 남기지 않음, 출처 표시 의무 없음)가 주력이고, Coverr(`COVERR_API_KEY`, 시간당 50회, 하루 150회)를 더합니다. 시간당 한도 초과도 HTTP 403("Exceeded query limit")으로 옵니다. 영상이 대부분 가로라 가운데를 잘라 씁니다. 찾은 후보와 보관함 영상의 설명을 Claude가 대본 줄의 뜻과 맞춰 고르고(`createFootageChooser`, 글자만 보내는 요청 1번. 낱말로만 고르면 "tape"에 녹음기가 나옴), 고른 영상의 미리보기를 Cloudflare 비전(`footage-check`, 하루 250회, 한 번에 약 30뉴런)이 보고 어린이·상표가 없을 때만 씁니다. 답에 `Logo:` 줄이 빠지면 상표만 짧게 한 번 더 묻습니다(2027-01-01). 그림은 가장 큰 미리보기(사진은 영상에 들어가는 그 사진)로 보고, 설명에 태그·라벨·글자가 나오면 "상표 없음"이라고 답해도 쓰지 않습니다(`showsLettering`. 직접 물으면 없다고 잘못 답함). Claude가 답하지 못하면 `show`의 낱말이 모두 맞는 것만 쓰고(`footageFits`), 어린이·상표·술·담배·약·노출은 뺍니다.
  - 장면 그리기(`drawScene`, `AD_DRAW_SCENES=true`일 때만): 맞는 영상이 없으면 `picture`를 FLUX로 그려 R2 `videos/{코드}/ad-scene-{i}.jpg`에 두고, `motion.py`의 `still()`이 천천히 움직이는 화면으로 만듭니다. 사람이 보이거나 필요한 물건이 없으면 한 번 다시 그리고, 그래도 안 되면 상품 화면(`AdStandIn`)입니다.
  - 비전 모델에게 맞는지 묻지 않고 **보이는 것만 적게 한 뒤** 코드가 판정합니다. 확인하지 못한 화면은 쓰지 않습니다. 상품 화면으로 둔 장면은 텔레그램으로 알립니다.
  - 고른 영상의 주소와 시작 시각, 그린 장면 번호만 `videos.ad_assets`에 두고 다시 렌더링할 때 재사용합니다. 자동으로 찾은 영상은 GitHub Actions가 `cdn.pixabay.com`과 `cdn.coverr.co`에서만 받고 저장하지 않으며, 보관함 영상은 R2에서 읽습니다. "다른 화면으로 렌더링"은 지금 쓴 영상을 빼고 다시 찾고 그림도 새로 그립니다. 다른 영상이 없는 장면은 쓰던 영상이 대본에 맞는지 Claude가 다시 보고, 맞지 않으면 상품 화면으로 둡니다(2027-01-01). 온라인 영상은 `motion.py`의 `find_action`이 렌더링할 때 움직임이 뚜렷한 앞쪽 구간(10초 안에서만 옮김)과 자를 위치를 정합니다. 보관함 영상과 상품 공개 장면은 그대로 둡니다.
  - 표시: 자료 영상이 보이는 구간은 `STOCK_SCENE_LABEL`("이해를 돕기 위한 자료 영상"), B안의 AI 영상 장면은 `AD_SCENE_LABEL`("연출된 장면 · AI 생성", 그린 화면도 같음)입니다. Coverr 영상이 들어간 영상은 `/v/코드` 아래 Coverr 링크와 게시글마다 `STOCK_CREDIT` 한 줄을 넣습니다(무료 이용 조건이라 "URL 없음"의 예외, `stock`). 출처는 렌더링이 끝났을 때 실제로 들어간 영상만 `ad_assets.credits`에 저장한 것입니다.
  - 마지막 화면의 "다른 제품과 비교는 프로필 링크에서 확인하세요!"(`AD_OUTRO_TEXT`)는 음성(`voice.outro`)과 글자로 반드시 들어가는 고정 문구입니다. 같은 글의 다른 상품 최대 3개(`pickOtherProducts`)를 함께 보여 주고(흰 배경 사진이 2개 이상이면 누끼, 아니면 사진 카드), 가격·이름·순위·별점은 넣지 않습니다. 사진에 가격·할인·행사·순위·후기 글자가 있거나 사진 속 개수가 상품 이름과 다르면 빼고, 글자를 읽지 못한 사진도 뺍니다. 광고형에는 캐릭터가 나오지 않습니다.
  - **B안은 특정 회사에 묶지 않습니다**(2026-12-30 운영자 결정, Higgsfield 제거). `AD_CLIP_PROVIDER`와 `AD_CLIP_API_KEY`를 둘 다 넣었을 때만 쓰기 장면(`AD_HERO_SCENE`) 하나를 유료 AI 영상(5초, 하루 3회)으로 만들고, 없으면 A안과 같습니다. `GEMINI_API_KEY`로 저절로 켜지지 않습니다. 새 회사는 `AD_CLIP_PROVIDERS`(`video-clip-config.ts`)와 `clip.ts`의 `CLIENTS`에 더합니다. 지금은 `gemini-omni`가 있고, 문서와 가짜 응답으로만 확인했으므로 첫 실제 호출은 운영자와 함께 봅니다. 접수 번호를 `ad_assets.clipRequest`에 먼저 저장하고, 응답을 모르는 요청(`CLIP_UNCONFIRMED`)은 자동으로 다시 보내지 않습니다(중복 결제 방지).
  - 누끼와 프레임은 GitHub Actions에서 OpenCV(`motion.py`)로 렌더링할 때만 만들고 저장하지 않습니다. 흰 배경이 아니거나 윤곽이 불확실하면 원본 사진 카드를 씁니다. 상품 사진 편집(누끼) 사용은 2026-12-29에 운영자가 확인했습니다. 상품 자체는 AI로 그리지 않습니다.
- **그 밖의 영상 제작은 무료로 합니다(운영자 결정).**
  - 기존 방식(`classic`)의 대본은 가이드 글을 조립합니다(`assembleVideoScript`, LLM 호출 없음). Claude 대본은 `VIDEO_SCRIPT_MODE=llm`일 때만 씁니다.
  - 대본은 사람이 말하듯 씁니다(운영자 요청).
    - 해요체로 바꾸고(`toHaeyo`), 조사는 받침에 맞춥니다(`withJosa`).
    - 영문 약자 뒤에 한글 읽기가 붙은 이름("EZn이지엔")은 내레이션에서 한글만 읽습니다(`sayableName`). 자막은 원래 표기입니다. QA의 Whisper에는 상품 이름을 힌트로 줍니다.
    - 상품은 짧은 이름(`spokenProductNames`)으로 부르고, "N번째 상품"이나 한 가지 틀의 반복은 쓰지 않습니다.
    - 설명용 문장과 "10종 x 10p" 같은 표기는 읽지 않습니다.
    - 규칙을 바꾸면 `video-assemble.test.ts`의 운영 픽스처(9TJ)로 확인합니다.
  - 음성은 Google Cloud TTS 무료 한도(11-2)를 쓰고, 렌더링은 GitHub Actions, 저장은 R2 무료 한도 안에서 합니다.
  - 유료 API를 새로 붙이기 전에 먼저 묻습니다.
- 음성(11-2, `@repo/video/src/voice`)
  - Google TTS 무료 한도(`ko-KR-Chirp3-HD-Orus`)로 장면마다 한 번씩 만들어 WAV 하나로 합칩니다. 장면별 시간은 `videos.voice_json`에 둡니다.
  - 파일은 비공개 R2 버킷 `videos/{코드}/voice.wav`에 둡니다. 서명은 `@repo/content`의 `r2-sign.ts`가 하고, 어드민은 서명 주소로 재생합니다.
  - 호출은 보내기 전에 `api_usage`(`google-tts`)에 기록하고, 상한은 하루 150회, 월 2,000회입니다.
  - 음성은 1.5배속(`TTS_SPEAKING_RATE`)입니다. 대본 길이 추정은 초당 8.25자(Orus 1.0배 실측 5.5자 × 1.5)이고, 목소리나 속도를 바꾸면 다시 잽니다.
- 렌더링(11-3, `@repo/render`)
  - Remotion 템플릿 `CashPickShort`는 1080×1920, 30fps입니다. 입력은 `@repo/content`의 `buildRenderProps`가 만듭니다.
  - 대가성 문구는 템플릿이 `DISCLOSURE_TEXT` 상수로 첫 3.5초 동안 고정합니다. 입력 스키마도 이 문구만 허용합니다.
  - 템플릿 코드는 브라우저 번들이라 `@repo/content/browser`만 import합니다(본 진입점은 DB 코드를 끌어옴).
  - 이 패키지는 GitHub Actions에서만 실행합니다. 워커나 웹이 의존하지 않게 둡니다(운영 이미지 크기 보호).
  - 로컬 렌더링: `pnpm --filter @repo/render render --props render.json --audio voice.wav --out video.mp4 [--images 폴더] [--thumbs 폴더]`
  - 그림은 장면마다 `pickSceneIcon`이 고른 lucide 아이콘이 기본입니다.
  - 상품 장면에는 쿠팡 API가 준 상품 이미지를 넣습니다(11-3d). 근거는 쿠팡 파트너스 서면 답변(`docs/coupang-inquiry-2026-12-18.md`)입니다.
    - 허용 주소는 `isCoupangImageUrl`(`ads-partners.coupang.com`, `*.coupangcdn.com`, https)만입니다. 쿠팡 페이지를 긁어 오거나 다른 곳의 이미지를 쓰지 않습니다.
    - 상품평과 별점은 영상에 쓰지 않습니다.
    - 블라인드 요청이 오면 상품의 `video_image_opt_out`을 켜고 다시 렌더링합니다. 이미지는 Actions가 렌더링할 때만 받고 따로 저장하지 않습니다.
  - 모션: 장면별로 바뀌는 등장 방식, 글자별 등장, 읽는 낱말 강조 자막, 진행 막대, 움직이는 배경을 씁니다.
  - 진행자 캐릭터(`Presenter.tsx`)는 직접 그린 SVG입니다. 입은 음성 크기를 따르고, 장면마다 자세가 바뀌며, 말풍선은 숫자 없는 고정 문구입니다.
  - 강조 모션(`Emphasis.tsx`)은 화살표, 형광펜, 원, 체크 목록입니다.
  - 배치를 바꾸면 정지 화면(`renderStill`)으로 겹침을 확인합니다.
  - 시네마틱 연출(`Cinematic.tsx`): 카메라 이동, 빛 번짐, 그레인, 비네팅. 효과음은 `sfx.ts`가 코드로 합성합니다.
  - AI 분위기 배경
    - Cloudflare Workers AI(FLUX.1 schnell)로 만듭니다. `createWorkersAiImages`가 호출 전에 `api_usage`(cf-ai)에 기록하고, 하루 상한은 60장입니다.
    - 프롬프트는 `backdropPrompt`의 고정 영어 문장만 씁니다. **상품, 사람, 글자, 로고는 그리지 않습니다**(기존 방식 배경). 광고형의 장면 그림은 `scenePicturePrompt`로만 만들고(`isScenePicturePrompt`가 확인) 하루 72장입니다. 업로드할 때 AI 표시를 켭니다.
- QA(12단계, `@repo/content/src/video-qa.ts`, `apps/worker/src/jobs/video-qa.ts`)
  - 무료로 합니다. 영상은 대본·DB·템플릿으로 만들어지므로 대부분 계산으로 확인하고, AI는 두 곳(Whisper 받아쓰기, 상품 사진 비전 확인)에만 씁니다.
  - 측정: GitHub Actions가 렌더링 직후 Remotion에 든 ffmpeg으로 잽니다(`packages/render/src/measure.ts`). 대상은 규격, 무음, 평균 음량, 검은 화면, 멈춘 화면입니다. 줄인 빌드라 필터가 적어서, 작은 회색조 프레임과 16kHz PCM을 뽑아 `analyzeAudio`/`analyzeFrames`로 계산합니다. 결과는 완료 알림에 담겨 `videos.qa_json.measurements`에 저장됩니다.
  - 검사: 완료 알림이 오면 사이트가 `qa-video` 작업을 넣습니다. 워커는 R2의 렌더링 지시서(실제 렌더링 입력)와 `voice.wav`를 읽고 Workers AI를 부른 뒤 `evaluateQa`로 항목 8개를 판정합니다. 호출은 `api_usage`(cf-ai, whisper 하루 30회, llama-vision 100회)에 먼저 기록합니다.
  - 판정: 항목마다 통과/실패/확인 못함과 장면 번호를 남깁니다. 렌더링 오류(규격, 무음, 검은 화면, 멈춘 화면)는 한 번만 자동으로 다시 렌더링하고(`QA_MAX_AUTO_RETRIES`), 내용 문제는 사람이 판단합니다. 영상 상태는 "검수 대기" 그대로입니다.
  - 음성 내용과 화면(AI 검사)은 "확인 못함"이어도 최종 판정을 통과로 둡니다(12e, `QA_SKIP_OK`). Cloudflare 무료 하루 한도(10,000뉴런, 최근 24시간 사용량으로 보임, 2026-12-30)를 넘으면 429가 오고, 그 검사에서는 남은 AI 호출을 보내지 않고 이유를 리포트에 남깁니다.
  - 음성 내용은 대본과 일치율이 60%(`QA_VOICE_MATCH_MIN`) 이상이면 통과이고, 안 들린 상품 이름은 참고로만 적습니다(2027-01-01 운영자 결정). 받아쓴 말 속 금액·금지어는 사실 항목에서 그대로 실패입니다.
  - 상품 이름이 들렸는지는 글자로 한 번, 연음을 풀어(`linkSounds`, "돌이"→"도리") 소리로 한 번 비교해 더 높은 값을 씁니다(2026-12-20 TWS 오판정).
  - 비전 모델(`@cf/meta/llama-3.2-11b-vision-instruct`)은 사진 속 **글자만 읽고**, 가격·할인 판정은 `photoFindingFromText`가 합니다. 모델에게 참/거짓을 바로 물으면 잘못 판정했습니다. Meta 라이선스 동의는 2026-12-18에 보냈습니다.
- 영상 자동 생성(12d, `settings.video_auto_create`, 기본 꺼짐, 영상 화면의 버튼): 켜져 있으면 발행 시 대본 → 음성 → 렌더링 → QA를 잇습니다(`runner.ts`의 다음 작업 넣기, 발행은 `publish-scheduled`가 대본을 넣음).
- 운영자 목소리 녹음(`moon_voice.*`)은 개인정보입니다. 커밋하거나 외부 서비스에 올리지 않습니다.
- 대가성 문구(첫 3초)와 마지막 "프로필 링크 → 코드" 장면은 대본이 아니라 영상 템플릿이 넣습니다.
- 대본 생성(`generate-video-script`)은 `video` 큐에서 어드민이 눌렀을 때, 또는 "영상 자동 생성"이 켜져 있을 때 글 발행 직후에 실행하고 재시도하지 않습니다. GitHub Actions 렌더링은 하루 10회(`api_usage` github-actions)로 제한합니다. `apps/web`은 `@repo/video`를 import할 수 없습니다.
- `/v/[code]`와 `/links`는 발행 글의 영상(실패 제외)만 보여 주고 noindex입니다. `/links`의 "영상 보기"는 유튜브에 공개로 올라간 우리 쇼츠(`PublicVideo.youtubeId`)만 누를 때 대화상자로 띄웁니다. 공개 업로드가 끝나면 워커가 공개 캐시를 갱신합니다. 페이지 진입 시 쿠팡이나 다른 곳으로 자동 이동하지 않습니다.

## 소셜 배포 (13단계, `@repo/content/src/social.ts`, `@repo/video/src/social`, `/admin/settings/channels`)
- 한 플랫폼씩 붙입니다. 13-1 유튜브 쇼츠(캐시픽 전용 채널) → 13-2 스레드 → 13-3 인스타그램 릴스 → 13-4 업로드 키트 → 13-5 자동 업로드 버튼. 처음에는 비공개(테스트)로 올립니다.
- 채널 토큰은 `SOCIAL_TOKEN_KEY`(32바이트, base64)로 AES-256-GCM 암호화해 `social_accounts`에 둡니다. 화면과 로그에는 토큰을 내보내지 않습니다(`listSocialAccounts`는 토큰 없이 반환).
- 유튜브 연결은 Google OAuth입니다. `/admin/settings/channels/youtube/start`에서 시작하고, `callback`에서 state 쿠키를 확인한 뒤 갱신 토큰과 채널 이름을 받습니다. 둘 다 `requireAdmin("operator")`를 거칩니다.
- 업로드는 워커 `upload-youtube`(video 큐, `socialPostId`)가 합니다. 어드민 액션은 `social_posts` 행을 먼저 만듭니다(제목·설명은 `buildYoutubeText`: 첫 줄 대가성 문구, 프로필 링크 → 코드, /v 주소, 해시태그, 가격 없음).
  - `containsSyntheticMedia`(AI 생성 표시)를 켭니다.
  - 설명은 대가성 문구 → 프로필 링크·/v → 대본 전체 → 상품 목록 → 해시태그이고, 태그는 `buildYoutubeTags`가 20개(한글 15: 쿠팡파트너스·캐시픽·구매가이드 고정 + 주제·상품·기준, 영어 5)를 만듭니다(13-1b).
  - 표지는 유튜브가 영상 처리를 끝낸 뒤에 지정합니다(`waitForProcessing`, 처리 중에 보내면 무시됨). 지정에 실패해도 업로드는 성공으로 둡니다.
  - 이미 올린 영상은 `update-youtube`(영상 상세 "유튜브 정보 업데이트")로 제목·설명·태그·표지만 다시 보냅니다.
- 자동 업로드(13-1d): 영상 화면의 플랫폼별 버튼(`settings.youtube_auto_upload`, 기본 꺼짐)이 켜져 있으면 QA 판정이 **통과**일 때만 공개로 올립니다(`autoUploadAfterQa`, `runner.ts`의 qa-video 뒤). 통과가 아니거나 채널이 없으면 텔레그램으로 알리고 올리지 않습니다. 그 플랫폼에 이미 올라간 영상(비공개 포함, `hasPublishedSocialPost`)은 화면 버튼("이미 올라감"), 서버 액션, 자동 업로드, 워커 모두 다시 올리지 않습니다(2026-12-20). 실패·삭제된 기록은 다시 올릴 수 있습니다. 나중에 "전체 자동 업로드" 버튼을 더합니다(13-5).
  - 하루 10회(`api_usage` youtube-upload)로 제한합니다.
  - 공개로 올리면 영상 상태가 `distributed`가 됩니다.
- 스레드(13-2, `@repo/video/src/social/threads.ts`, `apps/worker/src/jobs/social-threads.ts`)
  - 연결: `/admin/settings/channels/threads/start|callback`(state 쿠키, `requireAdmin("operator")`). 코드 → 짧은 토큰 → 60일 토큰(`th_exchange_token`)을 암호화해 저장하고, `user_id`는 JSON 숫자가 길어서 응답 글자에서 읽습니다. 키는 `THREADS_APP_ID`, `THREADS_APP_SECRET`(Threads 앱 ID/시크릿)입니다.
  - 업로드(`upload-threads`): R2 영상을 1시간 서명 주소로 넘겨 영상 컨테이너(`is_made_with_ai`)를 만들고, `FINISHED`까지 기다려 게시한 뒤 `/v/코드` 링크 답글(`buildThreadsReply`, 첫 줄 대가성 문구)을 답니다. 본문은 `buildThreadsText`(첫 줄 대가성 문구, 훅, 답글 안내, 해시태그 최대 10개(주제 태그가 맨 앞), 500자, 가격 없음)입니다. 답글 실패는 메모로만 남깁니다.
  - 토큰은 만료 7일 전부터 업로드할 때 갱신(`th_refresh_token`)해 저장하고, 실패하면 텔레그램으로 알립니다.
  - 스레드에는 비공개가 없어 영상 상세의 "스레드에서 삭제"(`delete-threads`)로 지웁니다(상태 `deleted`).
  - 하루 상한은 게시 10회, 답글 10회(`api_usage` threads)이고, 자동 업로드 버튼은 `settings.threads_auto_upload`(기본 꺼짐, 유튜브와 같은 조건)입니다. `autoUploadAfterQa`는 플랫폼별 결과를 돌려주고, 확인 필요 알림은 한 번만 보냅니다.
- 인스타그램 릴스(13-3, `@repo/video/src/social/instagram.ts`, `apps/worker/src/jobs/social-instagram.ts`)
  - "Unified login"(Facebook 비즈니스 로그인)입니다. 새 Meta 앱은 "Instagram 로그인"을 쓸 수 없습니다. 페이스북 페이지는 필요 없고, 캐시픽 인스타 계정은 프로페셔널이어야 합니다. 키는 `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`(Facebook 앱의 앱 ID/시크릿), `INSTAGRAM_LOGIN_CONFIG_ID`(로그인 구성 ID, 비밀값 아님)입니다.
  - 연결: `/admin/settings/channels/instagram/start|callback`(state 쿠키, `requireAdmin("operator")`). `facebook.com/dialog/oauth`에 `config_id`로 보내고, 코드를 `graph.facebook.com/v27.0/oauth/access_token`에서 **만료 없는 시스템 사용자 토큰**으로 바꿔 암호화해 저장합니다(갱신 없음, 취소되면 다시 연결). 인스타 계정은 `/me/assigned_instagram_accounts`의 첫 계정이고, 번호는 응답 글자에서 읽습니다.
  - 업로드(`upload-instagram`, `graph.facebook.com`): `video.mp4`와 `cover.jpg`를 1시간 서명 주소로 넘겨 릴스 컨테이너(`share_to_feed`, `cover_url`, `is_ai_generated`, 거부되면 한 번 빼고 다시 만든 뒤 메모)를 만들고, `status_code`가 `FINISHED`가 되면 게시한 뒤 `/v/코드` 주소 댓글(`buildInstagramComment`, 첫 줄 대가성 문구)을 한 번 답니다(`comment_id`, 실패는 메모).
  - 캡션은 `buildInstagramCaption`(첫 줄 대가성 문구, 훅, "프로필 링크 → 코드", 해시태그 최대 15개, 2,200자, 가격·URL 없음)입니다. 인스타그램은 캡션·댓글 링크가 눌리지 않아 프로필 링크로 보냅니다.
  - 비공개 업로드와 API 삭제가 없습니다. 지운 릴스는 인스타 앱에서 지운 뒤 "인스타그램에서 지웠어요"로 기록만 `deleted`로 바꾸고, 자동 업로드는 `deleted`가 있는 영상을 다시 올리지 않습니다.
  - 하루 상한은 게시 10회, 댓글 10회(`api_usage` instagram), 자동 업로드 버튼은 `settings.instagram_auto_upload`(기본 꺼짐)입니다.
  - `createSocialClients`는 R2와 `SOCIAL_TOKEN_KEY`만 먼저 확인하고, Google 키는 유튜브 클라이언트를 만들 때만 확인합니다.
- 링크 댓글(13-1e): 공개 업로드 뒤 채널 이름으로 댓글 하나(`buildYoutubeComment`: 대가성 문구 → `/v/코드` 주소 → 프로필 안내, 가격 없음)를 답니다. 쇼츠에서는 링크가 눌리지 않지만 복사할 수 있습니다. `social_posts.comment_id`로 한 번만 달고, 이미 공개된 영상은 "유튜브 정보 업데이트"에서 답니다. 고정은 API가 없어 스튜디오에서 사람이 합니다. 실패해도 업로드는 성공으로 둡니다(하루 30회).
- 업로드 키트와 배포 화면(13-4, `/admin/distribution`, 메뉴 "배포"): 렌더링이 끝난 영상마다 플랫폼 5개(유튜브·스레드·인스타그램·틱톡·네이버 클립)의 최신 게시 상태와 링크를 봅니다(`listDistribution`).
  - 틱톡·네이버 클립은 API가 없어 사람이 올립니다. 키트는 MP4·표지 내려받기(R2 1시간 서명 주소, `presignR2Url`의 `responseContentDisposition`으로 파일 이름 지정, 서버를 거치지 않음), 복사용 글(`buildTiktokCaption`, `buildNaverClipText`: 첫 줄 대가성 문구 → 훅 → 프로필 링크 → 코드 → 해시태그 5개, 가격·URL 없음), 확인 목록(AI 표시, 광고 표시, 프로필 링크)입니다.
  - "올렸어요"는 `recordManualPost`로 `social_posts`(플랫폼 `tiktok`/`naver_clip`, 공개, 올라감)를 남기고 영상을 `distributed`로 바꿉니다. 게시물 주소는 선택이고 `isManualPostUrl`(https, 틱톡은 tiktok.com, 클립은 naver.com·naver.me)만 받습니다. "기록 지우기"(`deleteManualPost`)는 이 두 플랫폼 기록만 지웁니다. 자동 업로드 대상이 아닙니다.
  - **틱톡·클립 자동 업로드는 만들지 않습니다**(2026-12-20 운영자 결정). 틱톡 가이드라인이 내 계정에 올리는 도구를 허용하지 않고, 클립은 API가 없습니다. 브라우저 자동 조작도 하지 않습니다. 틱톡은 키트 + TikTok Studio 예약 게시로 올립니다.
- 전체 자동 업로드(13-5): 영상 화면 맨 위 버튼이 `setAllAutoUpload`로 유튜브·스레드·인스타그램 자동 업로드 설정 셋을 함께 바꿉니다(별도 설정 칸 없음, `UPLOAD_AUTOMATION_KEYS`). 상태는 `uploadAutomationState`(all/some/off)로 "켜짐/일부 켜짐/꺼짐"을 보이고, 켤 때 연결 안 된 채널을 알려 줍니다.

## 완전 자동 전환 (15단계, `@repo/content/src/automation.ts`, `decisions.ts`, 워커 `jobs/budget-guard.ts`)
- 판정 일치율(표시만, 스위치를 잠그지 않음, 2026-12-20 운영자 결정): `automation_decisions`에 초안·영상마다 한 줄(마지막 사람 판정이 덮어씀)로 자동 판정과 사람 판정을 남기고, `agreementRate`(최근 30건)를 검수 큐·영상 화면의 스위치 아래에 보입니다. 90% 아래나 10건 미만이면 주황색 경고만 띄웁니다.
  - 초안: 사람 승인(`approveDraft`, 승인자가 `자동 승인`이 아닐 때) = pass, 다시 생성 요청·비공개로 내림 = fail. 자동 판정은 그 순간의 점검 5종입니다. 자동 승인은 기록하지 않습니다.
  - 영상: 사람이 공개로 올림(유튜브 공개·스레드·인스타그램 버튼) = pass, QA 뒤 다시 렌더링·대본 다시 만듦 = fail. 자동 판정은 저장된 QA 판정(일부 확인 못함은 fail), QA 리포트가 없으면 기록하지 않습니다.
- 샘플 검수는 없앴습니다(2026-12-21 운영자 결정). 스위치가 켜져 있으면 점검·QA를 통과한 건을 모두 자동으로 처리하고, 일치율에는 사람이 직접 처리한 건만 쌓입니다.
- 예산·한도 자동 중지: 자동 단계(자동 승인, 발행 시 영상 대본 넣기, 영상 체인의 다음 단계, 자동 업로드) 직전에 `budgetStatus`(오늘 KST 사용량, TTS는 이번 달도)를 보고 하나라도 80%(`BUDGET_PAUSE_RATIO`)를 넘으면 건너뜁니다. 텔레그램은 하루 한 번(`claimBudgetPauseNotice`, `api_usage` automation/budget-paused 표시). 스위치 값은 바꾸지 않고, 손으로 누르는 버튼은 막지 않습니다. 상한 표 `AUTOMATION_CAPS`는 각 클라이언트의 상수와 같아야 하고 워커 테스트가 확인합니다. LLM 월 예산은 사용 금액을 기록하지 않아 아직 넣지 않았습니다.

## 어드민 (`apps/web/src/app/admin`)
- 인증
  - Supabase Auth(이메일·비밀번호 + TOTP)를 쓰고, Supabase는 인증에만 씁니다.
  - `src/proxy.ts`는 `/admin`에서만 1차로 확인합니다. 진짜 판정은 `requireAdmin()`(`src/lib/auth.ts`)이 합니다. 기준은 `getClaims()`로 검증한 JWT, `aal2`, `admins` 테이블입니다.
  - **새 어드민 페이지와 서버 액션은 반드시 맨 처음에 `requireAdmin()`을 호출합니다**(설정 화면은 `requireAdmin("operator")`). 서버 액션은 누구나 호출할 수 있는 공개 엔드포인트입니다.
- 관리자 등록은 `pnpm admin:add <email> [operator|editor]`로 합니다. 시드는 admins를 지우지 않습니다.
- 데이터 변경은 서버 액션(`(panel)/actions.ts`)으로 하고, 로직은 `@repo/content`의 `review.ts`, `admin-queries.ts`에 둡니다(PGlite로 테스트).
- 승인 규칙
  - 승인은 `approveDraft()` 하나로만 합니다. 서버에서 점검 5종을 다시 하고, 통과하면 하루 발행 상한(`settings`) 안의 가장 빠른 10:00 KST에 예약합니다.
  - 재발행(전에 발행된 글, `published_at`이 있음)은 하루 발행 상한에 넣지 않고 다음 10:00 KST에 예약합니다(2026-12-28 운영자 결정). `published_at`은 처음 발행일을 유지하고, 한 번 발행된 글의 slug는 `updateDraft`가 바꾸지 못하게 막습니다(화면은 읽기 전용). 또한 이미 영상이 있으면 영상 대본을 다시 넣지 않습니다. `markVideoFailed`는 렌더링 중이거나 배포된 영상을 건드리지 않습니다.
  - `published`로는 수동 전환할 수 없습니다(`ALLOWED_TRANSITIONS`). 여러 글을 한꺼번에 승인하는 버튼(일괄 승인)은 만들지 않습니다. 예외는 아래 "초안 자동 승인" 스위치로, 글마다 `approveDraft`를 따로 거칩니다.
  - 초안 자동 승인(12d, `settings.draft_auto_approve`, 기본 꺼짐, 검수 큐 화면의 버튼)이 켜져 있으면 워커가 같은 `approveDraft`로 승인합니다(`autoApproveDrafts`). 한 번도 승인된 적 없는 검수 대기 초안만, 점검 5종 통과와 영문 slug가 있을 때만 하고, 승인자는 `자동 승인`입니다. 하루 발행 상한은 그대로입니다.
  - "업데이트 필요" 글은 검수 큐 맨 위에 보이고, "검토 시작"으로 검수 대기로 옮긴 뒤 다시 승인합니다. 가격 점검은 검수 대기·업데이트 필요 글의 상품도 점검해 기준일을 갱신하고(상태는 바꾸지 않음), 6일 넘게 점검하지 못한 상품을 먼저 봅니다. 검색에서 못 찾은 상품은 `products.price_check_missed_at`만 남겨 뒤로 보내고 `last_checked_at`은 그대로 둡니다.
- `cacheComponents` 때문에 세션이나 DB를 읽는 부분은 `<Suspense>` 안에 둡니다. 패널 레이아웃이 children을 감쌉니다.
- `src/lib/db.ts`(`getDb()`)는 서버 전용입니다. 클라이언트 컴포넌트에서는 `@repo/content`와 `@repo/db`를 `import type`으로만 씁니다.

## 독자 사이트 (`apps/web/src/app/(site)`)
- 사이트 이름은 캐시픽(CashPick)입니다. 이름, 메뉴, 운영자 연락처는 `src/lib/site.ts` 한 곳에서 관리합니다.
- 공개 데이터는 `src/lib/public-data.ts`의 캐시 함수(`"use cache"` + `cacheTag(PUBLIC_TAG)`)로만 읽습니다. 글 상태나 본문을 바꾸는 어드민 액션은 `updateTag(PUBLIC_TAG)`를 호출합니다.
- 글 본문은 `GuideArticle` 템플릿 하나로 그립니다. 상품 링크가 있는 모든 페이지(글, 카테고리, 검색)는 h1 바로 아래에 `Disclosure` 컴포넌트를 둡니다.
- 메뉴와 첫 화면의 카테고리는 발행 글이 있는 것만 보여 줍니다(`listCategories`). 글이 없는 카테고리 페이지는 열리지만 noindex입니다(`indexable`).
- 가격은 기준일이 있을 때만 보여 줍니다. 가격을 점검하지 않은 상품과 기준일 없는 글은 독자 화면에 나오지 않습니다.
- 상품으로 가는 링크는 반드시 `ProductLink`(`/go/...`, `rel="sponsored nofollow"`, 새 창, 일반 `<a>`)를 씁니다. 가격은 항상 기준일과 함께 보여 줍니다.
- `/go/[linkId]`는 쿠팡 도메인만 허용하고, 클릭(링크, 발행 글, referrer origin+path)만 기록한 뒤 302로 보냅니다. 봇과 HEAD 요청은 기록하지 않습니다.
- slug는 `isValidSlug`(영문 소문자, 숫자, 하이픈, 3~80자)를 따릅니다. 규칙에 맞지 않으면 저장과 승인이 거부됩니다. `draft-`로 시작하는 자동 주소로는 승인할 수 없습니다. 초안을 만들 때 LLM이 제안한 영문 slug가 자동 주소를 대신합니다.

## 워커 (`apps/worker`, `@repo/jobs`)
- 작업 이름, cron(Asia/Seoul), 입력값 스키마, 큐 배정은 `@repo/jobs` 한 곳에서 관리합니다. web은 `enqueueJob`으로 큐에 넣기만 하고, 쿠팡과 LLM 호출은 워커만 합니다.
- 작업 로직은 `apps/worker/src/jobs/*.ts`에 둡니다. `JobDeps`(db, coupang, llm, now, revalidate, subId)를 받는 함수라 PGlite, mock 쿠팡, 가짜 LLM으로 테스트합니다(`src/test-helpers.ts`).
- 쿠팡 작업은 `coupang` 큐에서 하나씩 실행합니다. 한도는 min(환경변수, `settings`, 30)이고, 한도에 걸리면 `deferred`로 기록하고 그 시각으로 미룹니다.
- 모든 실행은 `runJob`이 `jobs`에 기록합니다. 오류는 `sanitizeError`를 거쳐서만 저장합니다.
- 글 상태를 바꾸는 작업은 끝나면 `deps.revalidate()`를 부릅니다. 이 함수가 web의 `/api/revalidate`(`REVALIDATE_SECRET`)로 공개 캐시를 갱신합니다.
- 실행: `pnpm --filter worker dev`(Docker의 Redis 필요). `LLM_MOCK=true`이면 LLM 비용 없이 초안을 만듭니다.
- 테스트는 PGlite를 많이 띄우므로 루트 `pnpm test`는 패키지 2개씩 실행합니다.

## 성과 리포트 (`@repo/content/src/reports.ts`, `/admin/reports`)
- 클릭은 `/go` 기록(`clicks`)을, 주문과 수수료는 쿠팡 주문 리포트 원본(`report_orders`, 상품 단위)을 씁니다. 주문은 기간 안에 그 상품을 클릭한 글들에 클릭 수 비율로 나누고, 클릭이 없으면 "글 밖에서 발생"으로 둡니다.
- 주제 자동 승인(9-9단계, 기본 꺼짐): `settings.topic_auto_approve_daily`(0~3)와 최소 점수 %를 한도 화면에서 정합니다. 08:00 주제 추천이 끝난 뒤 카테고리가 있고 점수가 기준 이상인 대기 주제를 하루 개수만큼 승인하고 `topics.auto_approved_at`을 남깁니다. 카테고리당 하루 1개만, 최근 7일 글(비공개 제외)과 글이 아직 없는 승인 주제를 합쳐 2개 이상인 카테고리는 뒤로 미루되(2026-12-20 물티슈 쏠림), 하루 개수가 모자라면 그 합이 적은 곳부터 채웁니다(`categoryLoad`, 2027-01-02 운영자 결정). 초안 승인은 "초안 자동 승인" 버튼이 꺼져 있으면 사람이 합니다.
- 주제 점수는 `score = min(1, base_score + 0.3 × 사이트 성과 지수 + 0.2 × 영상 성과 지수)`입니다(지난 14일, `rescoreTopics`, 14단계에서 영상 추가). 이유는 "카테고리 성과 — 사이트 +0.12 (지난 14일 2위) · 영상 +0.08 (1위)"처럼 남깁니다. 대기 주제만 다시 계산하며, 승인이나 발행은 하지 않습니다. 매일 08:00 주제 추천과 매주 월 06:00 `performance-weekly`가 실행합니다.
- 영상 성과(14단계, `/admin/reports/social`, `videoFunnel`): 영상마다 플랫폼 조회수 → /v 방문 → /v에서 누른 상품 클릭 → 주문·수수료(그 상품 전체 클릭 중 /v 클릭 비율)를 봅니다.
  - 조회수: `social-stats`(매일 05:00) 작업이 유튜브 `videos.list` 통계(50개씩), 스레드 `/{id}/insights`(`threads_manage_insights`), 인스타그램 `/{id}/insights`(`instagram_manage_insights`, 새 로그인 구성 필요, 최대 48시간 늦음)를 읽어 `social_post_stats`에 하루 한 줄씩 둡니다. 호출은 `api_usage`(endpoint `stats`)에 먼저 기록하고 플랫폼별 하루 100회입니다. 권한이 없으면 그 플랫폼만 건너뛰고 텔레그램으로 한 번 알립니다. 틱톡·클립 조회수는 배포 화면에서 직접 넣습니다(`recordManualStats`).
  - /v 방문: `/v/[code]`의 비콘(`VideoVisitBeacon`, 탭마다 코드당 30분에 한 번)이 `POST /api/v-visit`으로 날짜·영상별 숫자만 올립니다(`video_visits`). IP·user agent·쿠키는 저장하지 않고 봇과 다른 사이트에서 온 요청은 세지 않습니다.
  - /v 클릭은 `clicks.referrer` 경로가 `/v/코드`인 클릭입니다. 영상 성과 지수 = (방문 + 5×클릭) ÷ 조회수를 가장 좋은 카테고리 대비 0~1로 봅니다.
  - `videos.hook_type`(조립식 "assembled", LLM "llm")은 훅 유형 비교용으로 기록만 합니다.
- CSV는 `toCsv`로 만듭니다. BOM과 CRLF를 쓰고, 글자 칸의 수식은 무력화합니다.
- 시드는 실행 시각 기준 지난 13일의 가짜 성과 데이터를 넣습니다(`seed(db, { now })`).

## 운영 배포 (`docs/deploy.md`)
- 기존 AWS EC2(AI콘텐츠스튜디오와 같은 서버)에서 `docker-compose.prod.yml`(프로젝트 이름 `cashpick`)로 돌립니다. 외부 접속은 cashpick.kr 전용 Cloudflare 터널로만 받고, 서버 포트는 열지 않습니다.
- 이미지는 GitHub Actions(`images.yml`)가 GHCR에 올리고, 서버는 `scripts/deploy.sh`로 받아서 켜기만 합니다. **서버에서 빌드하지 않습니다**(같은 서버의 다른 서비스를 보호하기 위해서). 메모리 상한을 늘릴 때는 서버 전체 메모리부터 확인합니다.
- 운영 DB는 Supabase Postgres입니다. 운영 DB에는 시드를 실행하지 않습니다. 마이그레이션은 `deploy.sh`가 `db-migrate`로 적용합니다.
- 운영(`NODE_ENV=production`, compose에서 고정)이면서 `COUPANG_MOCK`이 `false`가 아니면 쿠팡 작업 5개는 등록되지 않고, 손으로 실행해도 막힙니다(`apps/worker/src/schedule.ts`).
- 오류 알림은 `@repo/alerts`(텔레그램)로 보냅니다. 메시지는 비밀값을 가린 뒤 보내고, 새 비밀 환경변수를 추가하면 `SECRET_ENV_KEYS`에도 넣습니다.
- CI(`ci.yml`)는 비밀값 없이 lint, typecheck, test를 실행합니다.
- **저장소는 공개입니다**(2026-12-20, 비공개 Actions 무료 시간 소진으로 운영자 결정). 비밀값·개인정보·서버 주소·목소리 파일을 커밋하지 않습니다. 작은 수정은 모아서 한 번에 배포합니다.

## 환경변수
- 비밀값은 **루트 `.env.local`** 하나에 둡니다. web은 `next.config.ts`에서, worker는 `apps/worker/src/env.ts`에서, db 스크립트는 `packages/db/src/env.ts`에서 이 파일을 읽습니다. 형식은 `.env.example`을 따릅니다.
- web의 `next.config.ts`는 `process.loadEnvFile`로 루트 파일을 읽습니다. `@next/env`의 `loadEnvConfig`는 캐시 때문에 두 번째 호출이 아무것도 하지 않고, `forceReload`를 켜면 Turbopack이 죽습니다. 환경변수를 바꾸면 dev 서버를 다시 켭니다.
- `NEXT_PUBLIC_SUPABASE_URL`은 `https://xxxx.supabase.co`까지만 씁니다(코드도 origin만 씀). 키는 publishable 키만 쓰고, secret이나 service_role 키는 쓰지 않습니다.
- `docker-compose.yml`에는 `name:`이 꼭 있어야 합니다. 폴더 이름이 한글이라 Compose가 프로젝트 이름을 만들지 못하기 때문입니다.
- 로컬 Docker Postgres는 호스트 포트 **5434**를 씁니다. 이 PC에서는 5432를 Windows의 PostgreSQL 16 서비스가, 5433을 다른 프로젝트 컨테이너가 쓰고 있습니다. 연결 오류가 나면 `DATABASE_URL`의 포트부터 확인합니다.

## Claude Code 설정 (`.claude/`)
- 훅: Edit/Write 후 `.claude/hooks/lint.mjs`가 `pnpm lint`를 실행합니다. 실패하면 오류가 Claude에게 전달되니 바로 고칩니다.
- 훅: 사용자가 메시지를 보낼 때마다 `.claude/hooks/korean-reminder.mjs`가 "사용자에게 쓰는 글은 모두 한국어" 규칙을 Claude에게 붙입니다(UserPromptSubmit).
- `/next-step`: progress.md를 읽고 다음 단계 계획을 세웁니다.
- 서브에이전트: 커밋 전에는 `policy-reviewer`로 절대 규칙 위반을 검토합니다. 기능 구현 전에는 `test-writer`로 실패하는 테스트부터 씁니다.
- Playwright MCP(`.mcp.json`): 브라우저로 화면을 열어 확인합니다. 스크린샷은 `.playwright-mcp/`에 저장되고, 이 폴더는 git에서 제외됩니다.

## 아키텍처 핵심
- **쿠팡 API는 워커만 호출하고, 독자 화면은 DB만 읽습니다.** 방문자가 늘어도 호출 한도와 비용이 늘지 않도록 하는 구조입니다. 사이트 검색(`/search`)도 DB 검색으로 처리합니다.
- 모든 쿠팡 호출은 `packages/coupang`의 `CoupangClient`를 거칩니다. 이 클라이언트가 HMAC-SHA256 서명, 시간당 호출 상한(토큰 버킷, 기본 20회, 환경변수로 조절), `api_usage` 기록, 검색 결과 24시간 캐시를 처리합니다. 한도를 넘는 호출은 실패시키지 않고 대기시킵니다. 응답의 `rCode`가 0이 아니면 에러로 처리합니다.
- 쿠팡 Open API는 파트너스 "최종 승인" 이후에만 열립니다. 그 전까지는 `COUPANG_MOCK=true`로 두고 `fixtures/coupang`의 JSON을 씁니다.
- 패키지 구성: `db`(스키마), `coupang`, `content`(프롬프트, 초안 생성, 자동 점검), `video`, `qa`(STT와 프레임 기반 영상 검사), `social`(YouTube, Instagram, Threads 업로더)
- 글 상태 enum: 주제 후보 → 상품 수집됨 → 초안 → 검수 대기 → 예약 → 발행 → 업데이트 필요(가격 변동이나 품절 시) → 다시 검수 대기. 자동 점검(대가성 문구 누락, 금지어, DB와 숫자 불일치, 기존 글과의 유사도)에 실패하면 승인 버튼이 잠깁니다.
- 성과 루프: 쿠팡 리포트는 Sub ID 단위로만 집계됩니다. 그래서 글별 성과는 `/go/[linkId]` 클릭 로그와 `report_daily`를 합쳐 추정하고, 그 결과를 주제 추천 점수에 다시 반영합니다.
- 배치 일정(KST): 03:00 가격·품절 점검, 07:40 골드박스, 08:00 주제 추천, 08:30 상품 수집·딥링크 생성, 09:00 초안 생성, 30분마다 예약 발행, 15:30 리포트 동기화. 실패하면 3회까지 재시도하고 `jobs` 테이블에 기록합니다.
- 숏폼 영상은 내 사이트의 `/v/[code]` 랜딩으로만 유입시킵니다(캡션 링크는 클릭되지 않기 때문입니다). TikTok과 네이버 클립은 자동 업로드하지 않고 "업로드 키트"로 사람이 올립니다.
- 데이터 모델, 라우터 표, 어드민 메뉴, QA 검사 기준은 기획서(`docs/plan.md`)의 표를 그대로 따릅니다.

## 절대 규칙
- 쿠팡 API는 `CoupangClient`로만 호출합니다. 호출 한도와 캐시를 우회하지 않습니다. 테스트는 항상 mock으로 돌립니다.
- 모든 글과 영상 템플릿의 제목 바로 아래(영상은 첫 3초 이상)에 대가성 문구를 고정하고, 편집으로 지울 수 없게 합니다. 문구는 직접 다시 쓰지 말고 `@repo/content`의 `DISCLOSURE_TEXT`를 씁니다(본문 첫머리 검사는 `hasDisclosure`):
  "이 포스팅은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다."
- 자동 리다이렉트, 팝업, 페이지 진입 시 쿠팡 이동, 클릭 유도 가림막을 만들지 않습니다. 쿠팡 측의 "납치광고" 제재 대상입니다. `/go`는 독자가 클릭했을 때만 302로 보냅니다.
- 상품 링크에는 `rel="sponsored nofollow"`를 붙이고 새 창으로 엽니다. 가격 옆에는 기준일을 표시합니다.
- 가격과 스펙은 DB 값만 씁니다. LLM이 숫자를 만들어 내지 않게 합니다.
- 다른 사람의 영상이나 이미지를 다운로드하거나 크롤링하는 코드를 쓰지 않습니다. 레퍼런스는 구조 분석(텍스트)에만 씁니다. 예외는 둘입니다: 쿠팡 API가 준 상품 이미지를 파트너스 영상에 넣는 것(쿠팡 서면 답변, 블라인드 요청 시 제거), 광고 이용이 허용된 무료 자료 영상과 사진을 공식 API(Coverr, Pixabay)로 찾거나 사람이 직접 받아 보관함에 올려 영상에 넣는 것(2026-12-30, 2026-12-31 운영자 결정).
- 대량 발행 모드는 만들지 않습니다. 하루 발행 상한(시작값 3)을 둡니다.
- 비밀값은 `.env.local`에만 둡니다. 새 환경변수는 `.env.example`에 추가합니다.

## 작업 방식
- 한 단계는 한 브랜치(예: `step-05-admin`)로 진행합니다. 단계를 마치면 `docs/progress.md`에 한 일과 남은 일을 기록합니다.
- 테스트를 먼저 쓰고, 끝나면 `pnpm test && pnpm typecheck`를 통과시킵니다.
- **사용자와의 대화(답변, 진행 상황, 결과 보고, 계획, 질문)는 항상 한국어로 씁니다.** 작업이 길어져도 영어로 바꾸지 않고, 영어로 나온 명령 결과는 한국어로 풀어서 전합니다.
- UI는 한국어로, 코드와 커밋 메시지·PR 본문은 영어로 씁니다.
- 기획을 바꿀 때는 `docs/plan.md`를 먼저 고친 뒤 코드를 고칩니다.
