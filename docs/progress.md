# 진행 상황

단계가 끝날 때마다 위에 추가합니다(최신이 위). 단계 정의와 완료 기준은 `docs/plan.md`의 "작업 순서"를 봅니다.

## 2단계. 데이터베이스 — 완료 (2026-11-26, 브랜치 `step-02-db`)

### 한 일
- `packages/db`: Drizzle 스키마(기획서 데이터 모델의 13개 테이블), enum 6개, 한국어 이름표(`labels.ts`), `createDb(url)`(postgres.js)
- 첫 마이그레이션 `drizzle/0000_*.sql`
- 시드: 카테고리 5, 상품 30(`mock-` ID, 이미지 없음), 가격 이력 30, 링크 30, 주제 5, 프롬프트 3(유형별 v1 활성), 글 3(published, in_review, draft 각 1개, 상품 5개씩 연결). 여러 번 실행해도 결과가 같음
- 루트 명령 `pnpm db:generate | db:migrate | db:seed | db:studio`
- 테스트 15개(PGlite): 테이블 13개, 글 상태 순서, 이름표, 시드 개수와 연결, mock ID와 이미지 없음, 가짜 딥링크(`.invalid` 도메인), 재실행 시 결과 동일, slug 중복과 활성 프롬프트 중복 거부, clicks 컬럼에 개인정보 없음, 원격 DB 시드 차단
- 정책 검토 후 보완: `db:seed`는 localhost DB에서만 실행(`assertLocalDatabase`), 시드 딥링크는 `https://mock-deeplink.invalid/...`

### 기획서와 다르게 한 것 (승인받음)
- 글 상태에 `unpublished`(비공개) 추가. 어드민 "발행 글" 화면의 비공개 필터용
- `posts`에 `category_id`, `topic_id` 추가. 카테고리별 성과 집계와 주제 추적용

### 완료 기준 확인
- Docker Postgres에서 `pnpm db:migrate && pnpm db:seed` 실행 후 psql로 개수 확인: categories 5, products 30, posts 3(각각 상품 5개 연결)
- `pnpm lint`, `pnpm typecheck`, `pnpm test` 통과(db 테스트 15개, content 테스트 6개)

### 남은 일 / 메모
- 로컬 Postgres 포트를 5432에서 5434로 변경(이 PC의 5432는 Windows PostgreSQL 16 서비스, 5433은 다른 프로젝트 컨테이너가 사용 중). 각자의 `.env.local`도 5434로 맞출 것
- 하루 발행 상한, 쿠팡 시간당 호출 상한, LLM 월 예산을 저장할 설정 테이블은 5단계(어드민 설정 화면)에서 추가
- 숏폼 테이블(`videos`, `social_accounts`, `social_posts`)은 11단계와 13단계에서 추가
- 다음은 3단계(쿠팡 클라이언트): `CoupangClient`가 `api_usage` 테이블로 최근 1시간 호출 수를 셈(인덱스 준비됨)

## 1단계. 저장소와 Claude Code 설정 — 완료 (2026-11-26, 브랜치 `step-01-setup`)

### 한 일
- pnpm + Turborepo 모노레포: `apps/web`(Next.js 16, Tailwind 4), `apps/worker`(Node + tsx), `packages/{db,coupang,content,video,qa,social}`
- 루트에서 `pnpm lint` / `pnpm typecheck` / `pnpm test`(Vitest) / `pnpm dev` 실행
- 공용 설정: `tsconfig.base.json`(strict), 루트 `eslint.config.mjs`(worker와 packages용, web은 eslint-config-next)
- `docker-compose.yml`: Postgres 17, Redis 7 (`pnpm db:up`)
- `.env.example`: 루트 `.env.local` 하나를 web과 worker가 함께 읽음
- `@repo/content`에 `DISCLOSURE_TEXT`와 `hasDisclosure`를 테스트 6개와 함께 추가. web 홈 화면에서 사용하는 것으로 workspace 연결도 확인
- `.claude/`: lint 훅, `/next-step` 명령, `policy-reviewer`·`test-writer` 서브에이전트
- `docs/plan.md`: 기획서 두 탭을 Markdown으로 옮김(원본 다이어그램 2개는 글과 표로 대체)

### 완료 기준 확인
- `pnpm dev` 실행 후 http://localhost:3000 에 빈 페이지(제목과 대가성 문구)가 뜨는 것을 Playwright로 확인
- `pnpm lint`, `pnpm typecheck`, `pnpm test`: 8개 패키지 모두 통과
- `docker compose up -d --wait`: postgres, redis 모두 healthy

### 남은 일 / 메모
- 다음은 2단계(데이터베이스): `packages/db`에 Drizzle 스키마, 마이그레이션, 시드를 만들고 `pnpm db:migrate`, `pnpm db:seed`를 추가
- 쿠팡 최종 승인 전이므로 `COUPANG_MOCK=true`를 유지
- 설치된 pnpm은 12.23.0, Node는 v24입니다. 기획서 권장인 Node 22 이상을 만족합니다.
