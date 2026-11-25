# 진행 상황

단계가 끝날 때마다 위에 추가합니다(최신이 위). 단계 정의와 완료 기준은 `docs/plan.md`의 "작업 순서"를 봅니다.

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
