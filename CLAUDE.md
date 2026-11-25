# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# 쿠팡파트너스 콘텐츠 자동화

구매 가이드 사이트 + 어드민 + 워커. 흐름은 주제 선정 → 상품 수집 → AI 초안 → 검수 → 발행 → 숏폼 → 배포입니다.

## 현재 상태 (중요)

아직 코드가 없습니다. 지금 저장소에는 기획 문서만 있습니다.
- `쿠팡파트너스 콘텐츠 자동화 기획서.pdf`: 전체 기획(28쪽). 19쪽부터는 "Claude Code 개발 계획" 탭으로, 15단계 작업 순서, 단계별 프롬프트, 완료 기준이 들어 있습니다. 1단계에서 이 내용을 Markdown으로 옮겨 `docs/plan.md`에 넣을 예정입니다.
- `저장소이름.txt`: GitHub 저장소 이름은 `coupang-partners-automation`입니다.

아래 스택, 명령어, 구조는 **기획서에 정해 둔 목표**입니다. 1단계가 끝나기 전에는 실제로 존재하지 않습니다. 작업 전에는 `docs/progress.md`(생기면)를 확인해 지금 어느 단계인지 봅니다.

## 스택 (계획)
- pnpm + Turborepo 모노레포, TypeScript strict, Node.js 22 LTS
- `apps/web`: Next.js App Router + Tailwind, Supabase Auth. 독자 사이트, `/admin`, `/api`를 한 앱에 둡니다.
- `apps/worker`: Node + BullMQ(Redis). 배치 작업, 큐 처리, 영상 렌더링을 맡습니다.
- DB: PostgreSQL(Supabase/Neon) + Drizzle ORM. 로컬에서는 docker-compose로 Postgres와 Redis를 띄웁니다.
- LLM: Anthropic SDK 구조화 출력(JSON), 기본 모델은 Sonnet 5.5
- 영상: Remotion + TTS, 파일은 Cloudflare R2에 둡니다.
- 테스트: Vitest

## 명령어 (계획)
- `pnpm dev` / `pnpm build` / `pnpm test` / `pnpm lint` / `pnpm typecheck`
- `pnpm db:migrate` / `pnpm db:seed`
- 테스트 하나만 실행: `pnpm --filter <패키지> exec vitest run <파일>` (1단계 이후 실제 스크립트에 맞게 고칩니다)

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
- 모든 글과 영상 템플릿의 제목 바로 아래(영상은 첫 3초 이상)에 대가성 문구를 고정하고, 편집으로 지울 수 없게 합니다:
  "이 포스팅은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다."
- 자동 리다이렉트, 팝업, 페이지 진입 시 쿠팡 이동, 클릭 유도 가림막을 만들지 않습니다. 쿠팡 측의 "납치광고" 제재 대상입니다. `/go`는 독자가 클릭했을 때만 302로 보냅니다.
- 상품 링크에는 `rel="sponsored nofollow"`를 붙이고 새 창으로 엽니다. 가격 옆에는 기준일을 표시합니다.
- 가격과 스펙은 DB 값만 씁니다. LLM이 숫자를 만들어 내지 않게 합니다.
- 다른 사람의 영상이나 이미지를 다운로드하거나 크롤링하는 코드를 쓰지 않습니다. 레퍼런스는 구조 분석(텍스트)에만 씁니다.
- 대량 발행 모드는 만들지 않습니다. 하루 발행 상한(시작값 3)을 둡니다.
- 비밀값은 `.env.local`에만 둡니다. 새 환경변수는 `.env.example`에 추가합니다.

## 작업 방식
- 한 단계는 한 브랜치(예: `step-05-admin`)로 진행합니다. 단계를 마치면 `docs/progress.md`에 한 일과 남은 일을 기록합니다.
- 테스트를 먼저 쓰고, 끝나면 `pnpm test && pnpm typecheck`를 통과시킵니다.
- UI는 한국어로, 코드와 커밋 메시지는 영어로 씁니다.
- 기획을 바꿀 때는 `docs/plan.md`를 먼저 고친 뒤 코드를 고칩니다.
