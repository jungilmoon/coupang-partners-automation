# 캐시픽 운영 배포

캐시픽은 AI콘텐츠스튜디오가 쓰는 **AWS EC2(서울) 한 대에 함께** 올립니다. 서버 비용이 추가로 들지 않습니다.

```
방문자 → Cloudflare(cashpick.kr) → 캐시픽 전용 Cloudflare 터널 → EC2
                                                         ├ web       사이트·어드민 (메모리 384MB)
                                                         ├ worker    배치 작업 7개 (320MB, CPU 우선순위 낮음)
                                                         ├ redis     작업 대기열 (96MB)
                                                         └ cloudflared  터널 (64MB)
                                  DB → Supabase 무료 Postgres (로그인과 같은 프로젝트)
```

- 서버: 운영 서버(서울, 주소는 비공개), **ARM(aarch64) 2코어**, 메모리 1.8GB + 스왑 4GB, 디스크 29GB(2026-11-28 기준 여유 5.6GB). 이미지는 그래서 `linux/arm64`로 만들고, 워커 이미지는 실행에 필요한 것만 담아 작게(약 440MB) 유지합니다.
- 서버는 캐시픽을 위해 포트를 열지 않습니다. 외부 접속은 터널로만 받습니다.
- 이미지(프로그램 상자)는 **GitHub Actions가 만들어 GHCR에 올리고**, 서버는 받아서 켜기만 합니다. 서버에서 빌드하지 않으므로 기존 서비스가 느려지지 않습니다.
- 비밀값은 서버의 `.env.production`에만 둡니다. 저장소에는 절대 커밋하지 않습니다.

## 0. 준비물

| 항목 | 어디서 | 메모 |
| --- | --- | --- |
| cashpick.kr | 카페24 → 네임서버를 Cloudflare로 | Cloudflare에서 "활성"이어야 함 |
| Supabase 프로젝트 | 로그인에 쓰는 기존 프로젝트 | DB 연결 문자열이 필요 |
| 텔레그램 봇 | @BotFather | 토큰, chat id |
| EC2 접속 | 기존 SSH 키 | AI콘텐츠스튜디오 README와 같은 방법 |
| GitHub 토큰 | GitHub → Settings → Developer settings → Personal access tokens | 서버가 이미지를 받을 때 사용. 권한은 `read:packages`만 |

## 1. Supabase DB 연결 문자열

1. Supabase 대시보드 → 프로젝트 → **Connect**(또는 Project Settings → Database).
2. **Session pooler** 연결 문자열을 복사합니다(`postgresql://postgres.xxxx:[비밀번호]@aws-...pooler.supabase.com:5432/postgres`).
   - EC2가 IPv4만 쓰는 경우가 많아 Direct connection 대신 Session pooler를 씁니다.
   - 비밀번호를 모르면 같은 화면의 **Reset database password**로 새로 정합니다.
3. 이 값이 `.env.production`의 `DATABASE_URL`입니다.
- **시드(`pnpm db:seed`)는 운영 DB에 절대 실행하지 않습니다.** 가짜 데이터로 모든 표를 비웁니다(스크립트도 localhost만 허용).

## 2. 텔레그램 봇

1. 텔레그램에서 **@BotFather** → `/newbot` → 이름을 정하면 **토큰**을 줍니다 → `TELEGRAM_BOT_TOKEN`.
2. 만든 봇과의 대화창을 열고 아무 메시지나 보냅니다(이걸 해야 봇이 나에게 보낼 수 있음).
3. chat id는 6단계에서 서버에 올린 뒤 이렇게 확인합니다.
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.production run --rm worker telegram-check
   ```
   봇에게 보낸 메시지의 chat id를 출력하고, `TELEGRAM_CHAT_ID`가 채워져 있으면 시험 알림을 보냅니다.

## 3. Cloudflare 터널 (cashpick.kr 전용)

1. Cloudflare 대시보드 → **Zero Trust** → **네트워크(Networks) → 터널(Tunnels)** → **터널 만들기** → **Cloudflared**.
2. 이름: `cashpick`. 저장하면 설치 명령이 나오는데, 그 안의 **토큰**(`eyJ...`로 시작하는 긴 값)만 복사합니다 → `CLOUDFLARE_TUNNEL_TOKEN`.
   - 설치 명령은 실행하지 않습니다. 터널은 docker-compose의 `cloudflared`가 띄웁니다.
3. **공개 호스트 이름(Public hostname)** 두 개를 추가합니다.
   - `cashpick.kr` → 유형 **HTTP**, URL `web:3000`
   - `www.cashpick.kr` → 유형 **HTTP**, URL `web:3000`
4. AI콘텐츠스튜디오의 터널(`aicontentstudio.kr`)은 건드리지 않습니다.

## 4. GitHub 설정과 이미지 만들기

1. 저장소 → **Settings → Secrets and variables → Actions → Variables** 탭에 추가합니다(모두 공개 값):

   | 이름 | 값 |
   | --- | --- |
   | `NEXT_PUBLIC_SITE_URL` | `https://cashpick.kr` |
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://xxxx.supabase.co` |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...` |
   | `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` | (9단계에서 채움) |
   | `NEXT_PUBLIC_NAVER_SITE_VERIFICATION` | (9단계에서 채움) |

2. **Actions → Images → Run workflow**로 이미지를 만듭니다(main에 병합될 때마다 자동 실행).
3. 끝나면 GitHub 프로필 → **Packages**에 `cashpick-web`, `cashpick-worker`가 생깁니다.
   - 각 패키지 → **Package settings**에서 공개 범위가 **Private**인지 확인합니다. 이미지에는 비밀값이 없지만 소스 전체가 들어 있습니다.

## 5. 서버 최초 설정

AI콘텐츠스튜디오 README의 방법으로 SSH 접속한 뒤:

```bash
free -h                                     # 메모리·스왑 확인 (스왑 4GB가 이미 있어야 함)
git clone https://github.com/jungilmoon/coupang-partners-automation.git ~/cashpick
cd ~/cashpick
cp .env.production.example .env.production
nano .env.production                        # 1~3단계 값과 나머지 비밀값을 채움
chmod 600 .env.production
echo "<GitHub 토큰>" | docker login ghcr.io -u jungilmoon --password-stdin
chmod +x scripts/deploy.sh
./scripts/deploy.sh
```

- 저장소가 비공개라 `git clone`에 인증이 필요하면, AI콘텐츠스튜디오처럼 **읽기 전용 배포 키**(Deploy key)를 저장소에 추가해 SSH 주소로 clone 합니다.
- `REVALIDATE_SECRET`은 `openssl rand -hex 32`로 만듭니다.
- `.env.production`에 `NODE_ENV`는 넣지 않습니다. `docker-compose.prod.yml`이 `production`으로 고정하며, 이 값이 최종 승인 전 쿠팡 작업을 막는 조건입니다.

## 6. 관리자 등록과 알림 확인

```bash
cd ~/cashpick
C="docker compose -f docker-compose.prod.yml --env-file .env.production"
$C run --rm worker admin-add 본인이메일@example.com operator   # Supabase Auth 사용자와 같은 이메일
$C run --rm worker telegram-check                              # chat id 확인 → .env.production에 넣고
./scripts/deploy.sh                                            # 다시 배포 → telegram-check 한 번 더(시험 알림)
```

## 7. Supabase Auth 주소

Supabase → **Authentication → URL Configuration** → **Site URL**을 `https://cashpick.kr`로 바꿉니다.

## 8. 배포 후 점검

- [ ] https://cashpick.kr , `/guide`, `/sitemap.xml`, `/robots.txt`가 열린다
- [ ] https://cashpick.kr/admin → 로그인 화면으로 이동, 로그인·2단계 인증 후 대시보드
- [ ] `/admin/jobs`에 일정이 보인다. **최종 승인 전(mock)에는 쿠팡 작업 5개가 등록되지 않고**, 손으로 실행하면 "최종 승인 전" 오류로 기록된다
- [ ] `docker stats --no-stream`에서 캐시픽 컨테이너가 상한 안에 있다
- [ ] 시험 알림이 텔레그램으로 온다

## 9. 검색엔진 등록과 사이트맵 제출

1. **구글 서치 콘솔**(search.google.com/search-console) → 속성 추가 → **URL 접두어** `https://cashpick.kr` → 확인 방법 **HTML 태그** → `content="..."` 안의 값만 복사 → GitHub 변수 `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION`.
2. **네이버 서치어드바이저**(searchadvisor.naver.com) → 사이트 등록 `https://cashpick.kr` → **HTML 태그** → `content` 값 → GitHub 변수 `NEXT_PUBLIC_NAVER_SITE_VERIFICATION`.
3. Actions → Images → Run workflow → 끝나면 서버에서 `./scripts/deploy.sh`.
4. 두 곳에서 **확인** 버튼 → 통과하면 사이트맵 메뉴에 `https://cashpick.kr/sitemap.xml` 제출.

## 업데이트와 되돌리기

- **업데이트:** main에 병합 → Images 작업이 끝나면 서버에서 `cd ~/cashpick && ./scripts/deploy.sh`.
- **되돌리기:** `.env.production`의 `CASHPICK_TAG`를 이전 커밋 SHA로 바꾸고 `./scripts/deploy.sh`. DB 마이그레이션은 되돌리지 않으니, 마이그레이션이 있는 변경은 신중히.
- **로그:** `docker compose -f docker-compose.prod.yml --env-file .env.production logs --tail 100 web` (worker도 같은 방법).

## 환경변수 목록

| 이름 | 넣는 곳 | 비밀 | 설명 |
| --- | --- | --- | --- |
| `DATABASE_URL` | 서버 `.env.production` | 예 | Supabase Session pooler 연결 문자열 |
| `DB_POOL_MAX` | 서버 | 아니오 | 컨테이너당 DB 연결 수(3) |
| `COUPANG_MOCK` | 서버 | 아니오 | 최종 승인 전 `true`. 운영+mock이면 쿠팡 작업 정지 |
| `COUPANG_ACCESS_KEY`, `COUPANG_SECRET_KEY`, `COUPANG_SUB_ID` | 서버 | 예 | 최종 승인 후 |
| `COUPANG_HOURLY_LIMIT` | 서버 | 아니오 | 30 이하 |
| `ANTHROPIC_API_KEY` | 서버 | 예 | 초안 생성 |
| `ANTHROPIC_MODEL`, `LLM_MOCK` | 서버 | 아니오 | |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | 서버 + GitHub 변수 | 아니오(공개 키) | 로그인 |
| `NEXT_PUBLIC_SITE_URL` | 서버 + GitHub 변수 | 아니오 | `https://cashpick.kr` |
| `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION`, `NEXT_PUBLIC_NAVER_SITE_VERIFICATION` | GitHub 변수 | 아니오 | 검색엔진 소유 확인 |
| `REVALIDATE_SECRET` | 서버 | 예 | 워커 → 웹 캐시 갱신 |
| `CLOUDFLARE_TUNNEL_TOKEN` | 서버 | 예 | cashpick 터널 |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | 서버 | 토큰은 예 | 오류 알림 |
| `CASHPICK_TAG` | 서버 | 아니오 | 실행할 이미지 태그 |
| `REDIS_URL`, `WEB_INTERNAL_URL` | docker-compose가 지정 | 아니오 | 직접 넣지 않음 |
