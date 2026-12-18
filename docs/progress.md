# 진행 상황

단계가 끝날 때마다 위에 추가합니다(최신이 위). 단계 정의와 완료 기준은 `docs/plan.md`의 "작업 순서"를 봅니다.

## 13-1. 유튜브 쇼츠 업로드(비공개 테스트) — 코드 완료 (2026-12-19, 브랜치 `step-13-1-youtube`)

### 기획
- 세 플랫폼의 공식 문서를 확인함(`docs/plan.md` 13단계 "구현 결정")
  - 내 계정에 올리는 데는 앱 심사가 필요 없음
  - 테스트 방식이 다름: 유튜브는 비공개, 스레드는 올린 뒤 삭제, 인스타그램은 테스트 계정
- 운영자 결정: 캐시픽 전용 유튜브 채널을 새로 만들어 연결

### 한 일
- DB: `social_platform`·`social_post_status` enum, `social_accounts`(플랫폼마다 하나, 토큰 암호화), `social_posts`(업로드 기록). 마이그레이션 0016
- `@repo/content` `social.ts`
  - 토큰 암호화(AES-256-GCM, `SOCIAL_TOKEN_KEY`)
  - `buildYoutubeText`: 제목은 훅 + #Shorts(100자 이내), 설명 첫 줄은 대가성 문구, 가격과 꺾쇠괄호 없음
  - 계정·업로드 기록 함수, 공개 업로드 시 `distributed`
- `@repo/video` `social/youtube.ts`
  - 갱신 토큰으로 접근 토큰 받기, 이어 올리기 업로드(비공개/공개, 카테고리 26, 아동용 아님, AI 생성 표시), 썸네일 지정
  - 한국어 오류 안내(연결 끊김, 할당량, 업로드 한도)
  - `createSocialClients`
- 워커 `upload-youtube` 작업: 하루 10회 제한. 표지 지정이 실패하면 메모만 남기고 업로드는 성공으로 처리
- 웹
  - `/admin/settings/channels`(채널 연결, 연결 끊기)
  - Google OAuth 시작·콜백 라우트(state 쿠키, 운영자만)
  - 영상 상세 "플랫폼에 올리기"(비공개/공개 버튼, 업로드 기록과 링크, QA 실패 경고)
- 환경변수 `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `SOCIAL_TOKEN_KEY`(비밀값 가림 목록에 추가). `SOCIAL_TOKEN_KEY`는 새로 만들어 `.env.local`에 넣음
- 테스트: 토큰 암호화·캡션·DB 7개, 유튜브 클라이언트 3개, 업로드 작업 4개, OAuth 2개, 작업 이름 1개
  - 대부분 구현과 같이 써서, 실패부터 확인하지는 못함

### 남은 일
- 운영자: 캐시픽 채널, YouTube Data API 사용 설정, OAuth 동의 화면(프로덕션), 웹 OAuth 클라이언트를 만들고 `.env.local`에 키를 넣기
- 로컬에서 채널을 연결하고 9TJ를 비공개로 올려 확인 → 운영 서버에 키 3개 추가(운영자 확인 뒤) → 운영에서 다시 연결
- 13-2 스레드

## 12d. 초안 자동 승인 · 영상 자동 생성 버튼 — 코드 완료 (2026-12-19, 브랜치 `step-12d-auto-approve`)

### 기획 (운영자 요청)
- 검수 큐 화면에 "초안 자동 승인", 영상 화면에 "영상 자동 생성" 켜기/끄기 버튼을 둡니다. 켜면 자동, 끄면 지금처럼 수동입니다. 기본값은 둘 다 꺼짐
- `docs/plan.md` 12단계 "자동 승인과 영상 자동 생성"에 기록
- CLAUDE.md의 "초안 승인은 항상 사람" 규칙을 "버튼이 꺼져 있으면 사람"으로 고침

### 한 일
- DB: `settings.draft_auto_approve`, `settings.video_auto_create`(기본 false, 마이그레이션 0015). `getAutomation`/`setAutomation`(true/false만 받음, 숫자 한도와 분리)
- `@repo/content` `autoApproveDrafts`
  - 검수 대기 초안을 오래된 순으로 `approveDraft`로 승인합니다. 자동 점검 5종, slug 확인, 하루 발행 상한, 10:00 KST 예약은 기존 승인과 같습니다.
  - 승인자는 `자동 승인`으로 남깁니다.
  - 전에 승인된 적이 있는 글(`reviewed_at`이 있음, 업데이트 필요에서 돌아온 글 등)은 사람에게 남깁니다.
- 워커
  - `runAutoApprove`: 초안 생성(09:00) 직후와 예약 발행(30분마다) 앞에서 실행합니다. 승인하면 텔레그램으로 알립니다.
  - 예약 발행: 영상 버튼이 켜져 있으면 발행한 글마다 `generate-video-script`를 넣습니다.
  - `runVideoJob`: 버튼이 켜져 있으면 대본이 끝나면 음성을, 음성이 끝나면 렌더링을 넣습니다. 렌더링 완료 알림이 QA를 넣습니다(12단계).
- 어드민
  - `AutomationSwitch` 컴포넌트, `setDraftAutoApproveAction`/`setVideoAutoCreateAction`(`requireAdmin("operator")`)
  - 영상 목록 상태를 "완성 · QA 통과/실패/일부 확인 못함"으로 표시. 영상 상태 이름 `in_review`를 "완성(검수 대기)"로 바꿈
  - 영상 화면 안내 문구 정리
- 테스트: 설정 3개, 자동 승인 2개, 워커 자동화 6개(꺼짐이 기본, 켜짐이면 승인·예약·알림, 발행하면 대본 넣기, 대본 → 음성 → 렌더링 연결), 영상 목록 QA 1개. 먼저 실패를 확인함

### 남은 일
- 운영에서 두 버튼을 켜고 다음 날 09:00 초안부터 실제로 확인
- 13단계(소셜 배포)에서 "QA 통과 영상 자동 업로드" 버튼을 같은 방식으로 붙일 수 있음

## 12b. QA 첫 실측 반영(상품 이름 읽기) — 코드 완료 (2026-12-18, 브랜치 `step-12b-qa-names`)

### 9TJ 첫 QA 결과
- 8개 항목 중 7개 통과. 실패는 음성 내용 하나(일치율 94.7%, 장면 2·3·5 상품 이름이 안 들림)
- 원인 1(실제 대본 문제): "EZn이지엔 플러스"를 TTS가 "이지엔 이지엔"으로 브랜드를 두 번 읽음. 받아쓴 글은 "EZN EZN 플러스"
- 원인 2(받아쓰기 오류): 드문 상품 이름을 잘못 받아씀. "레디홈"은 "레디온", "도톰형"은 "노토명"

### 한 일
- `sayableName`(`spoken-name.ts`): 영문 약자 뒤에 그 글자 읽기가 한글로 붙은 이름("EZn이지엔")은 한글만 읽음. 글자 이름 표로 확인하므로 "LG전자"처럼 읽기가 아닌 경우는 그대로 둠. 자막은 원래 표기 유지
- QA 이름 비교 `nameVariants`: 읽은 대로("이지엔 플러스")와 쓴 대로("EZN 플러스") 모두 인정
- Whisper에 상품 이름을 `initial_prompt` 힌트로 줌. 9TJ 실제 음성으로 비교함
  - 힌트 없이: "레디온 케이스형", "브릭글로 노토명"
  - 힌트를 주면: "레디홈 케이스형", "브릭글로 도톰형"
- 테스트: 이름 읽기 2개, QA 이름 변형 1개, 힌트 전달 2개

### 남은 일
- 9TJ는 대본부터 다시 만들어야 이름 읽기가 바뀜: 대본 → 음성 → 렌더링 → QA
- (12c에서 해결) 검수 대기 영상은 대본 버튼이 막혀 있었음. 이제 검수 대기도 대본을 다시 만들 수 있음(`isScriptRewritable`, 음성과 QA 결과는 지움, 예전 MP4는 새로 렌더링할 때까지 둠). 렌더링 중이거나 배포된 영상은 그대로 막음

## 12단계. QA 에이전트(무료) — 코드 완료 (2026-12-18, 브랜치 `step-12-qa`)

### 기획 (운영자 승인: "무료로")
- 영상은 대본·DB·템플릿으로 만들어지므로 결과를 미리 압니다. 계산으로 확인할 수 있는 것은 계산으로 검사하고, AI는 Whisper 받아쓰기와 상품 사진 비전 확인에만 씁니다(Workers AI 무료 한도). `docs/plan.md` 12단계 "구현 결정"에 기록

### 한 일
- `@repo/content` `video-qa.ts`(순수 함수)
  - 측정 분석 `analyzeAudio`(50ms 단위 음량으로 1초 넘는 무음, 평균 dB), `analyzeFrames`(검은 화면, 2.5초 넘게 멈춘 화면)
  - 글자 일치율 `textMatchRatio`(공백·문장부호 제외 편집 거리)
  - `evaluateQa`: 항목 8개(규격, 음성 품질, 음성 내용, 자막, 화면, 사실, 대가성 문구, 중복)를 통과/실패/확인 못함과 장면 번호로 판정
    - 상품 이름은 한글 부분이 들리는지 봅니다(TTS가 영문을 소리로 읽음)
    - 끝 장면의 조용한 구간은 무음 검사에서 뺍니다
  - `QaStateSchema`(측정값, 리포트, 자동 재렌더링 횟수)
- DB: `videos.qa_json`(마이그레이션 0014). 완료 알림이 측정값을 저장하고 이전 리포트를 지움. `getVideoForQa`, `saveQaReport`, `recentVideoNarrations`(최근 30일)
- `fetchCoupangImage`를 `@repo/content`로 옮김(Actions와 워커가 같은 검사를 씀)
- `@repo/render` `measure.ts`: Remotion에 든 ffmpeg/ffprobe로 측정
  - 줄인 빌드라 blackdetect 등이 없음. 64×114 회색조 프레임(초당 2장)과 16kHz WAV를 뽑아 계산함
  - 9TJ 실제 영상: 12초 걸림. 1080×1920, 30fps, 34.2초, −20.3dB, 무음은 끝 장면뿐, 검은 화면·멈춘 화면 없음
- `ci-core`: 렌더링 뒤 측정해서 완료 알림에 넣음(측정 실패는 렌더링을 실패시키지 않음). 알림 크기 제한 8KB
- `@repo/video` `qa/workers-ai.ts`
  - Whisper large-v3-turbo(한국어, 16kHz로 줄여 보냄)
  - Llama 3.2 Vision(사진 속 글자를 읽게 하고, 가격·할인은 `photoFindingFromText`가 판정). 처음에는 JSON으로 참/거짓을 물었는데, 9TJ 사진 두 장(가격 없음)을 모두 "가격 있음"으로 답해서 바꿈. 글자 읽기는 다섯 장 모두 정확했음(한 장 약 30뉴런, 3초)
  - 라이선스 동의 필요 오류 안내, `ObjectStorage.get`, `createQaClients`(AI 토큰이 없으면 AI 검사는 "확인 못함")
- 워커 `qa-video` 작업: 렌더링 지시서로 판정하고, 렌더링 오류면 한 번 자동으로 다시 렌더링(`render-video`를 다시 넣음)
- 웹: 완료 알림 뒤 `qa-video`를 넣음. 어드민 영상 상세에 "QA 리포트"(판정, 항목, 장면, 받아쓴 음성)와 "QA 다시 검사" 버튼
- 테스트
  - QA 판정 12개: 오류 영상 5개(무음, 검은 화면, 규격, 상품 이름 오독, 사진 속 가격)를 모두 잡고 정상 영상은 통과(완료 기준)
  - 측정 파싱 3개, Actions 2개, Workers AI 7개, DB 2개, 워커 작업 5개, 작업 이름 1개
  - 대부분 테스트를 먼저 썼지만, `video-qa.test.ts`는 구현 직후 처음 실행해서 실패부터 확인하지는 못함

### 남은 일
- (완료) Workers AI 비전 모델의 Meta 라이선스 동의: 운영자 승인 뒤 2026-12-18에 보냄
- 배포 뒤 9TJ를 다시 렌더링해 실제 측정값, 받아쓰기, 사진 판정으로 기준(일치율 95%, 이름 80%)이 맞는지 확인
- 처음 2주는 사람 판정과 QA 판정을 나란히 기록(기획서)
- 캡션 첫 줄의 대가성 문구 검사는 13단계

## 11-3d. 영상에 상품 이미지 넣기 — 코드 완료 (2026-12-18, 브랜치 `step-11-3d-product-images`)

### 기획
- 쿠팡 파트너스 서면 답변(2026-12-18, `docs/coupang-inquiry-2026-12-18.md`)
  - 파트너스 활동 목적의 상세페이지와 제품 이미지 컷은 사용 가능할 것으로 보인다
  - 판매자나 쿠팡이 블라인드를 요청할 수 있다
  - 상품평은 무단 사용 금지
- 운영자 결정: 쿠팡 API 이미지만 쓰고, 블라인드 요청 시 상품별로 뺌. CLAUDE.md 절대 규칙에 이 예외 하나를 적음

### 한 일
- DB: `products.video_image_opt_out`(기본 false, 마이그레이션 0013)
- `@repo/content`
  - `isCoupangImageUrl`: https, `ads-partners.coupang.com`과 `*.coupangcdn.com`만 허용. 계정 정보나 포트가 붙은 주소, 비슷한 이름의 도메인은 거부
  - `RenderPropsSchema` 장면에 `productImage`(상품 장면만, 쿠팡 주소만)
  - `buildRenderProps({ productImages })`
  - `getVideoForRender`가 블라인드하지 않은 상품의 쿠팡 이미지를 넘김
  - `setProductVideoImageOptOut` 추가. 어드민 영상의 상품 목록에 `hasImage`와 `videoImageOptOut` 표시
- 워커: 렌더링 지시서에 상품 이미지 주소를 넣음(이미지 파일은 저장하지 않음)
- `@repo/render`
  - `fetchProductImage`
    - 쿠팡 주소인지 요청 전과 리다이렉트 뒤에 모두 확인
    - `image/*` 형식, 8MB 이하만 받음
    - 실패하면 그 장면만 아이콘으로 렌더링
    - Actions 임시 폴더에만 둠
  - 템플릿: 상품 장면의 아이콘 자리에 흰 액자 사진(튀어나오기, 흔들림), 아이콘은 모서리 배지. 사진 위에는 아무것도 그리지 않음
- 어드민 영상 상세: 상품마다 "이미지 빼기"/"이미지 다시 쓰기"(`requireAdmin("operator")`)
- 확인
  - 9TJ 상품 5개의 실제 이미지를 받아 봄. `ads-partners.coupang.com`에서 `imageN.coupangcdn.com`으로 리다이렉트되고, JPEG 4개와 PNG 1개
  - 정지 화면으로 배치를 확인
- 테스트: 주소 검사·렌더링 입력 3개, 블라인드 1개, 워커 1개, Actions 다운로드 2개. 먼저 실패를 확인함

### 남은 일
- 9TJ를 다시 렌더링해 영상으로 확인
- 판매자 이미지 안에 가격이나 할인 문구가 그려져 있을 수 있음. 검수 때 보고, 있으면 "이미지 빼기"를 누름(12단계 QA에서 자동 검사 후보)
- '로켓배송' 표기는 쿠팡 답변에 없었음. 지금 표기를 유지

## 11-3c. 영상 맨 앞 표지(썸네일처럼) — 코드 완료 (2026-12-18, 브랜치 `step-11-3c-cover-intro`)

### 한 일
- 운영자 요청: "영상의 맨 첫 부분에 세로 표지 이미지를 넣어 썸네일처럼 보이게"
- 첫 렌더링 결과(9TJ, Actions 7분 48초, 34.2초 MP4)를 확인했고, 표지가 첫 프레임 캡처라 썸네일 느낌이 약했음
- `Cover.tsx`: 처음 1.2초(`COVER_MS`, `@repo/content/browser`)에 표지 화면을 둠
  - 구성: 큰 훅 문구(118px, 주황 형광 강조), "캐시픽 구매 가이드" 배지, 1.7배 진행자(위를 가리킴), 장면 아이콘, 코드 배지, 첫 장면 AI 배경
  - 마지막 8프레임 동안 커지며 사라지고, "휙" 효과음과 함께 본편으로 넘어감(`coverExit`)
- 음성은 표지 동안에도 바로 시작함(앞에 무음 없음). 대가성 문구는 표지 위에 그대로 고정
- `cover.jpg`는 0번 프레임이라 이 표지가 됨
- 테스트: `coverExit` 1개. 먼저 실패를 확인함. 9TJ 실제 배경으로 0번과 34번 프레임을 렌더링해 확인

### 남은 일
- 배포 뒤 9TJ를 "다시 렌더링"해서 확인

## 11-3b. GitHub Actions 렌더링 연결과 썸네일 — 코드 완료 (2026-12-18, 브랜치 `step-11-3b-gha-render`)

### 한 일
- DB: `videos.render_id`(진행 중인 Actions 실행), `videos.rendered_at` 추가(마이그레이션 0012)
- `@repo/content` `video-render-state.ts`
  - R2 파일 이름 `videoRenderKeys`(render.json, voice.wav, video.mp4, cover.jpg, og.jpg, backdrop-i.jpg)
  - 지시서 스키마 `RenderManifestSchema`(렌더링 입력은 `RenderPropsSchema`로 다시 검증)
  - 상태 전환: `startVideoRender`(같은 상태일 때만 바꿈, 30분 지난 렌더링은 다시 시작 가능), `revertVideoRender`, `completeVideoRender`(같은 `render_id`의 렌더링 중인 영상만)
  - 콜백 서명 `signRenderCallback`/`verifyRenderCallback`(HMAC-SHA256, 길이 고정 비교)
  - 공개 영상에 `rendered` 표시, 어드민 영상에 `videoKey`, `renderedAt`
- `@repo/video` `render/github.ts`: `workflow_dispatch` 호출(토큰은 헤더로만, 오류 문구에서 토큰 제거), `createRenderClients`(운영에서 R2나 GitHub 토큰이 없으면 거부, AI 토큰은 선택)
- 워커 `render-video` 작업(`video` 큐, 재시도 없음): 렌더링 입력 → AI 배경(실패하면 배경 없이) → 지시서 업로드 → Actions 실행. 실행에 실패하면 이전 단계로 되돌리고 한국어 사유를 남김
- `@repo/render`
  - `ci-core.ts`/`ci.ts`: R2에서 지시서·음성·배경을 받아 렌더링하고, 표지·공유 이미지·MP4를 올린 뒤 서명한 결과를 사이트에 알림. 실패도 알리고, 오류 문구에서 비밀값과 서명 주소를 지움
  - `render.ts`: `--thumbs` 폴더에 `cover.jpg`(영상 첫 화면)와 `og.jpg` 저장
  - 공유 이미지 화면 `CashPickOg`(1200×630): 훅, 코드, 주소, 진행자, 첫 장면 아이콘과 배경, 대가성 문구
- `.github/workflows/render.yml`: 입력 형식 검사, `@repo/render`만 설치, 20분 제한, 같은 코드는 마지막 실행만
- 웹
  - 어드민 영상 상세에 "영상 만들기(렌더링)"/"다시 렌더링" 버튼, MP4 재생(표지 포스터), 공유 이미지 미리보기
  - `/api/render-callback`(서명 확인, 4KB 제한, 반영 뒤 공개 캐시 갱신)
  - `/v/[code]/og.jpg`(R2 공유 이미지 전달)와 og:image 메타데이터
- 환경변수: `GITHUB_RENDER_TOKEN`, `GITHUB_RENDER_REPO`, `RENDER_CALLBACK_SECRET`(알림 비밀값 가림 목록에 추가)
- 테스트: 렌더링 상태 11개, GitHub 실행 5개, 워커 작업 5개, Actions 흐름 5개, 작업 이름 1개

### 남은 일
- 운영 준비(운영자)
  - GitHub fine-grained 토큰 만들기: 이 저장소만, Actions 읽기·쓰기
  - 운영 `.env.production`에 `GITHUB_RENDER_TOKEN`, `RENDER_CALLBACK_SECRET`, `CLOUDFLARE_AI_TOKEN` 추가
  - 저장소 Secrets에 R2 키 4개와 `RENDER_CALLBACK_SECRET` 등록
- 배포 뒤 9TJ로 실제 렌더링을 확인(Actions 시간, 화질, 콜백)
- 12단계 QA는 "검수 대기" 영상을 대상으로 함

## 11-3a. Remotion 영상 템플릿 — 코드 완료 (2026-12-18, 브랜치 `step-11-3a-remotion-template`)

### 기획
- 11-3을 11-3a(템플릿과 렌더링 스크립트)와 11-3b(GitHub Actions 연결)로 나눔. `docs/plan.md` 11단계 "렌더링" 항목에 기록
- 상품 이미지는 쿠팡 파트너스 약관을 확인하기 전까지 쓰지 않음(그래픽과 자막만)

### 한 일
- `@repo/content`
  - `video-render.ts`: `buildRenderProps`(대본 + 음성 시간 → 렌더링 입력, 60초 이하, 장면 수 일치), 자막 분할 `splitSubtitles`(한 줄 14자, 글자 수 비례 시간)
  - `RenderPropsSchema`의 대가성 문구는 `DISCLOSURE_TEXT`만 허용하고, 렌더링 입력에는 가격과 상품 번호가 없음
  - 브라우저 번들용 진입점 `@repo/content/browser`(대가성 문구와 상수만, DB 코드 없음)
- 새 패키지 `@repo/render`(Remotion 4.0.550, React 19.3.0). 워커와 웹 실행 이미지에는 들어가지 않음
  - 템플릿 `CashPickShort`(1080×1920, 30fps)
    - 첫 3.5초 위쪽에 "광고 + DISCLOSURE_TEXT"를 고정. 문구는 템플릿 상수에서 가져옴
    - 도입 장면은 훅, 장면마다 종류 표시(추천·비교 포인트·정리)와 짧은 이름, 음성에 맞춘 자막
    - 끝 3초는 "프로필 링크 → 코드"와 캐시픽
    - 아래쪽 400px와 오른쪽 170px에는 글자를 두지 않음
  - 글꼴은 Noto Sans KR(700, 900)
  - `src/render.ts`: 렌더링 입력을 검증하고, 음성을 번들의 public 폴더에 넣어 H.264/AAC MP4로 렌더링
- 테스트: content 렌더링 입력 6개와 browser 진입점 2개, render 시간 계산 4개. 렌더링 입력 테스트는 먼저 실패를 확인함. browser 진입점 테스트는 구현과 같이 씀
- 전체 lint·typecheck·test 통과(패키지 11개)

### 그래픽과 모션 (운영자 요청: "이미지도 없고 애니메이션도 없다")
- 쿠팡 파트너스 약관 조사
  - 이용가이드 v1.1(공식 PDF 53쪽)을 확인함. 운영정책과 이용약관 페이지는 자동 접속이 막혀(403) 읽지 못함
  - 상품 이미지를 영상에 써도 된다는 허용 문구는 없음
  - 금지 조항은 두 가지: "쿠팡 지식재산 이미지가 담긴 사진"(43~45쪽), "타인의 저작물을 활용한 광고"(47쪽)
  - 43쪽은 '로켓배송' 같은 상표를 문장 안에 넣는 사용도 금지 예시로 듦
  - 운영자가 쿠팡에 서면으로 문의하기로 함. 그때까지는 자체 그래픽만 씀
- `pickSceneIcon`(content): 장면 낱말로 아이콘을 고름
  - 종류: 상품 종류, 비교 기준, 도입 검색, 정리 체크리스트
  - 같은 종류 상품은 특징으로 나눔(도톰형 → 겹, 케이스형 → 상자, 대용량 → 묶음). 렌더링 입력의 장면마다 `icon`이 들어감
- 템플릿 모션
  - 움직이는 배경(빛 덩어리, 떠오르는 입자), 위쪽 진행 막대
  - 아이콘 원이 튀어나와 흔들리고 고리가 퍼짐
  - 장면마다 다른 등장(밀기, 확대, 닦아내기, 올라오기), 상품 이름 글자별 튀어나오기와 밑줄, 상품 순서 점
  - 읽는 낱말이 주황색으로 바뀌는 자막, 끝 장면 코드 맥박과 화살표
  - 아이콘은 lucide(ISC 라이선스)
- 테스트: 아이콘 19개, 모션 계산 2개(읽는 낱말, 등장 방식). 먼저 실패를 확인함

### 진행자, 강조 모션, 1.5배속 (운영자 요청: "사람이 움직이면서 설명하는 것처럼", "일점오 배속")
- 진행자 캐릭터(`Presenter.tsx`, SVG로 직접 그림)
  - 입은 음성 크기에 맞춰 움직임(`@remotion/media-utils`)
  - 눈 깜빡임, 몸 흔들림, 고개 끄덕임
  - 장면마다 자세가 바뀜: 도입은 손 흔들기, 상품과 비교는 카드 가리키기, 정리는 끄덕이기, 끝은 코드 가리키기
  - 말풍선은 숫자 없는 고정 맞장구
- 강조 모션(`Emphasis.tsx`): 손끝에서 늘어나는 화살표, 상품 이름 형광펜, 비교 아이콘 둘레에 그려지는 원, 정리 장면 체크 목록
- 음성 1.5배속
  - Google TTS `speakingRate` 1.5를 씀(음 높이 유지). 같은 문장이 5.36초에서 3.56초로 줄어드는 것을 확인함
  - 대본 길이 추정은 초당 8.25자(1.0배 실측 5.5자 × 1.5)
  - 여유가 생겨 9TJ 대본에 상품 장점 문장이 다시 들어감
- 테스트: 진행자 계산 3개(말풍선, 체크 목록, 입 벌림), 속도 관련 테스트 갱신. 먼저 실패를 확인함

### 시네마틱·실사 느낌 (운영자 요청: "더 시네마틱하고 실사처럼, 무료로")
- 연출(`Cinematic.tsx`)
  - 장면마다 카메라 푸시인과 이동, 장면 전환 빛 번짐
  - 필름 그레인, 비네팅, 색 보정, 배경 흐림과 느린 시차
- 효과음(`sfx.ts`): "휙"(전환), "톡"(화살표·체크), "딩"(끝)을 코드로 합성함(저작권 없음)
- AI 분위기 배경
  - Cloudflare Workers AI FLUX.1 schnell을 씀. 하루 무료 10,000뉴런 안이고, 1024² 한 장이 약 58뉴런
  - `backdropPrompt`(content): 아이콘별로 정해 둔 영어 공간 묘사만 씀. 상품 이름, 브랜드, 사람, 글자, 로고, 상품은 그리지 않음. 렌더링 입력의 장면마다 `backdrop` 프롬프트가 들어감
  - `createWorkersAiImages`(video): 호출 전 `api_usage`(cf-ai)에 기록하고 하루 60장으로 제한함. 토큰은 헤더로만 보냄
  - 템플릿 `Backdrop`: 켄 번스 확대·이동, 흐림과 어둡게 눌러 글자가 읽히게 함. 렌더링 CLI에 `--images` 옵션 추가
- 운영자가 Workers AI 토큰(Workers AI 읽기·편집, 이 계정만)을 발급해 `.env.local`에 넣음. `SECRET_ENV_KEYS`와 `.env.example`에 추가
- 테스트(먼저 실패 확인): 효과음 5개, 배경 프롬프트 3개, 렌더링 입력 1개, Workers AI 4개, 비밀값 가리기 1개

### 로컬 확인
- 실사 배경판: 9TJ 장면 7장을 생성함(약 400뉴런)
  - 장면: 아침 거실, 주방 조리대, 천 질감, 정리된 창고, 상자, 팬트리, 책상
  - 사람, 로고, 상표 없음을 확인함
  - 46.1초, 30.7MB
- 1.5배속 최종본: 운영 9TJ 가이드, 장점 문장 포함, 음성 43.1초(TTS 7회) → 46.1초, 17.2MB
- 정지 화면으로 확인하며 고친 것
  - 팔이 반대로 향함
  - 상품 카드의 배지와 이름이 겹침
  - 화살표와 말풍선이 겹침
  - 끝 장면 말풍선이 코드를 가림
- 이전 판: 운영 9TJ 가이드 문장으로 대본을 조립하고, Orus 음성(45.4초, TTS 7회)으로 렌더링 → 48.5초, 1080×1920, 30fps
  - 모션 없는 판은 약 4.1MB, 모션 판은 14.7MB
  - 로컬 렌더링 시간은 약 2분
- 정지 화면으로 레이아웃을 확인하며 고친 것
  - 훅이 낱말 중간에서 끊김 → 낱말 단위로 묶음
  - 자막이 두 줄로 넘어감 → 한 줄 14자로 줄임
  - 강조 자막의 띄어쓰기가 붙음
  - 상품 아이콘이 모두 같음 → 특징으로 나눔

### 남은 일
- 11-3b: 썸네일 두 장(세로 표지 cover.jpg, 가로 공유 og.jpg)을 MP4와 함께 만들고, `/v/[code]`의 og:image로 씀(2026-12-18 결정, `docs/plan.md`)
- 11-3b: GitHub Actions 렌더링 연결
  - 순서: 어드민 "렌더링" 버튼 → 워커가 렌더링 입력을 R2에 올리고 workflow_dispatch로 Actions 실행 → Actions가 MP4를 R2에 올림 → 사이트에 완료 알림 → 검수 대기
  - 운영자 준비: GitHub 토큰(이 저장소의 Actions 실행 권한만)과 저장소 Secrets(R2, 완료 알림용 비밀값)
- 쿠팡 답변 받기: 상품 이미지를 영상에 써도 되는지, '로켓배송' 표기(사이트 배지, 대본)를 써도 되는지

## 11-1c. 말하는 대본(사람 말투) — 코드 완료 (2026-12-18, 브랜치 `step-11-1c-spoken-script`)

### 원인 (운영자 지적, 9TJ 대본)
- 가이드의 "추천 대상"이 이미 "~분께 맞습니다."인데 "~에게 잘 맞아요"를 덧붙여 "맞습니다에게 잘 맞아요"가 됨(버그)
- 상품 장면이 모두 "N번째 상품은 ~에게 잘 맞아요" 한 가지 틀이라 기계 말투였음
- "가이드입니다" 같은 글말을 그대로 읽었고, 자막에 "…플러스,"처럼 쉼표가 남음

### 한 일
- `docs/plan.md` 11단계에 "말하는 대본 지침"을 추가
- `video-assemble.ts`
  - `toHaeyo`: "~합니다/~입니다/~있습니다" 같은 글말 끝맺음을 해요체로 바꿈. 바꿀 수 없는 문장은 버림
  - "상품명에 적힌", "라는 이름의", "로켓배송 상품입니다" 같은 설명용 문장과 "10종 x 10p" 같은 크기 표기(TTS가 "엑스"로 읽음)는 읽지 않음
  - 추천 대상은 "~분"만 꺼내 씀
  - `withJosa`: 은/는, 이/가, 을/를, 이라면/라면, 이랑/랑을 받침에 맞춤
  - `spokenProductNames`: 브랜드와 구분되는 낱말로 짧은 이름을 만듦(예: "브릭글로 도톰형", "EZn이지엔 플러스/라이트", "세타필 로션/여행용/크림"). 단위·숫자·쉼표는 뺌
  - 상품 장면은 "먼저 …", 가운데는 틀 세 가지를 돌려 쓰고, 끝은 "마지막으로 …"
  - 도입은 "~ 고를 때 뭘 봐야 할지 헷갈리시죠?", 정리는 "정리하면 A랑 B, 그리고 C부터 보시면 돼요."
- 테스트: 운영 9TJ 가이드를 그대로 픽스처로 써서 35개. 글말 끝맺음, 반복 틀, 메타 문장, 자막 쉼표가 없는지 확인. 새 테스트는 먼저 실패하는 것을 확인함
- 운영 가이드 4편(위생장갑, 습자지, 가습기, 세타필)으로 뽑아 보니 모두 35~44초로 자연스럽게 읽힘

### 남은 일
- 운영자가 예시 대본을 확인한 뒤 배포하고, 9TJ 대본과 음성을 다시 만들어 확인

## 11-2. 음성(Google TTS 무료 한도)과 R2 — 코드 완료 (2026-12-17, 브랜치 `step-11-2-voice`)

### 운영자 준비(완료)
- Google Cloud 프로젝트 `cashpick`에서 Text-to-Speech API를 켜고 API 키 발급(TTS로만 제한)
  - 키로 음성 목록을 조회해 보니 한국어 Chirp 3 HD 음성이 30개 있었음
  - 샘플 8개를 비교해 **Orus**(남성)로 결정
- Cloudflare R2를 활성화하고(월 $0, 무료 한도 안), 버킷 `cashpick-media`(표준, 비공개)와 이 버킷 전용 읽기·쓰기 토큰 발급
- 키는 로컬 `.env.local`과 운영 `.env.production`에 넣음
  - 운영 파일에는 값을 화면에 출력하지 않고 추가했고, 원본은 `.env.production.bak-20261217`로 백업

### 한 일
- DB 마이그레이션 `0011`: `videos.voice_json`(목소리, 샘플레이트, 전체 길이, 장면별 시작·길이)
- `@repo/content`
  - `r2-sign.ts`: R2용 S3 SigV4 서명. 업로드 서명과 GET 서명 주소를 만드는 순수 함수
  - `videos.ts`: 음성 스키마, `saveVideoVoice`(대본 단계, 장면 수 일치, 55초 이하만 저장), TTS 사용량과 상한(KST 하루 150회, 월 2,000회)
  - 대본을 다시 만들면 음성을 지움
- `@repo/video/src/voice`
  - WAV 조립, Google TTS 클라이언트(키는 헤더로, 오류에서 키를 가림), 장면별 합성(호출 전 `api_usage` 기록, 상한 초과 시 호출 없이 중단), R2 업로드
  - 개발 환경은 무음 가짜 음성과 메모리 저장소를 씀. 운영에서 키가 없으면 작업을 거부함
- `@repo/jobs`·워커: `generate-video-voice`(`videoId`만 받음, 재시도 없음)
  - 실패 이유는 한국어로 영상 행, `jobs`, 텔레그램 알림에 남김(한도, 키 거부, R2 저장 실패)
- 어드민 영상 상세: "음성 만들기" 버튼(운영자), 오늘·이번 달 사용량, 서명 주소로 재생, 장면별 시작·길이 표시
- 비밀값 가리기 목록에 `GOOGLE_TTS_API_KEY`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`를 추가하고, `.env.example`에도 추가
- 대본 길이 추정을 실측(Orus 초당 약 5.5자)으로 바꿈
  - 처음 7자 기준일 때는 예상 42초가 실제 54.8초였음
  - 바꾼 뒤에는 예상 37.3초, 실제 38.4초
- 테스트(먼저 실패 확인): db 1, content 11, video 15, jobs 2, worker 6, alerts 1

### 로컬 확인 (실제 Google TTS와 R2)
- 로컬 영상 `8NP`(시드 글, 장면 7개)로 음성 생성 → R2 업로드 → 서명 주소로 다운로드(24kHz WAV) → 삭제까지 성공
- 쓴 TTS 호출은 샘플 8회와 영상 2회(장면 14회)로, 무료 한도 안

### 남은 일
- 배포(마이그레이션 `0011`) 뒤 운영 영상 9TJ로 확인. 순서는 대본 다시 만들기(무료 조립) → 음성 만들기 → 어드민에서 재생
- 11-3: Remotion 렌더링(GitHub Actions)
  - 자막은 `voice_json`의 장면 시간으로 맞춤
  - 대가성 문구는 첫 3초 이상 고정, 마지막에 코드 장면
  - 쿠팡 API 상품 이미지 사용 가능 여부는 약관 확인 필요

## 11-1b. 영상 대본을 무료로 (가이드 글로 조립) — 코드 완료 (2026-12-17, 브랜치 `step-11-1b-free-script`)

### 기획 변경
- 운영자 결정: 영상 제작은 무료로 합니다.
  - 대본은 가이드 글로 조립하고, 음성은 Google Cloud TTS 무료 한도를 씁니다.
  - 렌더링은 GitHub Actions, 저장은 R2 무료 한도 안에서 합니다.
  - `docs/plan.md` 11단계 "구현 결정"에 기록
- 운영자가 녹음한 목소리 파일(`moon_voice.m4a`)은 지금 쓰지 않습니다. `.gitignore`에 넣어 저장소에 올라가지 않게 했습니다.

### 한 일
- `@repo/content/src/video-assemble.ts`의 `assembleVideoScript`: LLM 호출 없이 발행 글의 문장으로 대본을 만듭니다.
  - 훅은 글 제목, 도입은 글 요약입니다.
  - 상품 장면은 "첫 번째 상품은 ~에게 잘 맞아요"에 장점 한 문장을 붙이고, 자막은 줄인 상품 이름입니다.
  - 상품이 적으면 고르는 기준 장면을 더하고, 정리는 고르는 기준입니다.
  - 길면 단계적으로 줄여 50초 안에 맞춥니다.
  - 입력에 없는 숫자, 금액, 금지어가 든 문장은 건너뜁니다. 저장 전에 LLM 대본과 같은 `validateVideoScript`를 통과해야 합니다.
  - 상품은 6개까지 다룹니다(7개 이상이면 거부).
- `loadVideoScriptInput`이 상품마다 가이드의 추천 대상(`bestFor`)과 장점(`pros`)을 함께 읽습니다.
- 워커는 기본으로 조립합니다(`llm_model`에 `guide-assembly`로 기록). Claude 대본은 `VIDEO_SCRIPT_MODE=llm`일 때만 씁니다(`.env.example`에 추가).
- 어드민 영상 화면의 안내 문구를 바꾸고, 조립한 대본은 "가이드 글로 조립(무료)"로 표시합니다.
- 테스트(먼저 실패 확인): 조립 8개, `loadVideoScriptInput` 1개, 워커 기본 조립과 모드 2개
- 워커 테스트 동시 실행 수를 코어의 절반으로 줄였습니다(`maxWorkers: "50%"`). 11-1 뒤로 전체 테스트에서 PGlite 테스트가 30초 시간 초과로 자주 실패했기 때문입니다.
- 로컬 시드 글로 조립한 대본: 장면 7개, 약 42초. 문장이 자연스럽게 읽힘

### 남은 일
- 배포 뒤 운영 글 1편으로 무료 대본을 만들어 확인
- 11-2(Google TTS, 자막 타이밍, R2) 전에 운영자가 할 일
  - Google Cloud에서 Text-to-Speech API를 켜고 서비스 계정 키를 만들기(결제 수단 등록 필요)
  - Cloudflare R2 버킷 만들기

## 11-1. 영상 대본과 랜딩 — 완료 (2026-12-17, 브랜치 `step-11-1-video-script`, PR #33)

### 기획 변경
- 11단계를 11-1(대본·랜딩), 11-2(TTS·자막 타이밍·R2), 11-3(Remotion 렌더링)으로 나눔. 렌더링은 운영 서버가 아니라 GitHub Actions에서 함(운영자 결정). `docs/plan.md` 11단계 "구현 결정"에 기록

### 한 일
- DB 마이그레이션 `0010`: `videos`(글 하나에 영상 하나, 코드 unique, 대본 JSON, 음성·영상 주소, 길이, 상태, 모델, 오류), `video_status`(대본, 렌더링 중, 검수 대기, 배포됨, 실패). 시드가 `videos`도 비움
- `@repo/content/src/videos.ts`
  - 대본 스키마: 훅, 장면 5~7개, 장면 종류, 내레이션, 자막. 상품은 `productId`로만 가리키고, 가격 필드는 없음
  - 검증: 모르는 상품이나 빠진 상품, 예상 길이 50초 초과, 금액(항상 거부), 입력에 없는 숫자, 금지어를 모두 거부
  - 영상 코드: 헷갈리는 글자를 뺀 3자리
  - 그 밖에 대본 입력(발행 글, 상품, 최신 레퍼런스 형식 3개), 저장(대본·실패 상태만 다시 쓰기 가능), 공개·어드민 조회 함수
- `@repo/video/src/script`: 대본 프롬프트와 `generateVideoScript`. LLM에 보내는 응답 형식은 모양만 정하고, 받은 뒤 엄격하게 검증함
- `@repo/jobs`: `generate-video-script`(별도 `video` 큐, cron 없음, 재시도 없음)
- 워커: 대본 작업과 `jobs` 기록. 실패하면 기존 영상을 실패로 표시함. `LLM_MOCK`용 가짜 대본도 추가
- 어드민 `/admin/videos`(발행 글 골라 대본 만들기, 목록)와 `/admin/videos/[id]`(장면별 대본, 템플릿이 넣는 대가성 문구와 코드 장면 표시). 운영자 권한
- 독자 사이트
  - `/v/[코드]`: 대소문자 구분 없음. h1 아래 대가성 문구, 상품 카드(가격과 기준일, `/go` 링크), 원본 가이드 링크
  - `/links`: 최신 영상 목록과 코드 찾기. 이동은 독자가 링크를 눌렀을 때만 함
  - 두 페이지 모두 noindex
- 테스트: content 92, video 9, jobs 추가분, worker 10, db 추가분, web 서버 액션 권한 1
  - `test-writer`가 쓰는 동안 구현을 병행해서, "먼저 실패" 단계는 확인하지 못함
  - 전체 test·typecheck·lint와 web 운영 빌드 통과. 첫 전체 실행에서는 워커 기존 테스트 3개가 부하 때문에 일시적으로 실패했고, 다시 돌리자 통과함

### 로컬 확인
- 로컬 DB에 `0010` 적용, mock LLM으로 시드 글 1편의 대본 생성(코드 `8NP`, 장면 7개)
- `/v/8NP`, `/v/8np`(200), `/v/ZZZ`(404), `/links?code=8np`를 Playwright로 확인: 대가성 문구, `rel="sponsored nofollow"`, 가격 옆 기준일, noindex
- 어드민 화면은 로그인(TOTP)이 필요해 운영 배포 뒤 확인

### 운영 확인
- 2026-12-17 배포, 마이그레이션 `0010` 적용
- 운영자가 `/admin/videos`에서 "손이 편한 위생장갑 고르는 법과 상품 5종 비교"의 대본을 만듦. 실제 LLM(`claude-sonnet-5-5`) 1회 호출, 장면 7개, 코드 `9TJ`, 작업 성공
- `https://cashpick.kr/v/9tj`: 대가성 문구, `rel="sponsored nofollow"`, 가격 옆 기준일, noindex 확인
- 버그: `/links` 목록에 새 영상이 안 나옴. 워커가 대본을 저장한 뒤 공개 캐시를 갱신하지 않았음 → 대본 저장 뒤와 기존 영상을 실패로 바꾼 뒤 `revalidate`를 부르도록 고침(브랜치 `fix-video-revalidate`, 테스트 2개 먼저 실패 확인)
- 없는 코드(`/v/ZZZ`)는 운영에서 200과 "찾을 수 없음"(noindex)으로 응답함. 기존 글 주소와 같은 알려진 동작(6단계 메모)

### 남은 일
- 11-2 전에 운영자가 정할 것: TTS 업체(한국어 샘플 비교), Cloudflare R2 버킷 만들기
- 영상에 쿠팡 API 상품 이미지를 써도 되는지 파트너스 약관 확인(11-3 전)
- 상품이 6개 이상인 글은 장면 7개 안에 모든 상품을 넣을 수 없어 대본 검증에 실패함 → 무료 조립(11-1b)은 6개까지 다루고 7개 이상은 거부함

## 9-11. 초안 화면에서 바로 가격 확인 — 완료 (2026-12-17, 브랜치 `draft-price-recheck`, PR #31)

### 원인
- 검수 대기 초안(6번, 펜몽 습자지)이 "가격 기준일" 점검에 걸림(기준일 2026-11-30, 17일 지남, 최대 7일). 고치려면 초안 화면을 떠나 상품 화면에서 상품마다 "가격 확인"을 눌러야 했음

### 한 일
- `loadDraftForReview`가 `priceProducts`(상품별 출처, 가격, 마지막 확인일 KST, 판매 여부)를 함께 돌려줌
- 초안 화면 "자동 점검" 아래에 "상품 가격 확인" 칸 추가. 수동 상품은 상품 화면과 같은 `RecheckPriceForm`(`recheckPriceAction`, `requireAdmin()` 먼저)을 쓰고, API 상품은 03:00 가격 점검이 갱신한다고 안내. 편집할 수 없는 상태의 글은 상품 화면으로 안내
- 저장·승인 시도 때 받은 점검 결과가 화면에 계속 남던 문제 수정. 가격 확인 뒤에는 새로 계산한 서버 점검 결과와 `canApprove`를 씀(승인할 때 서버가 다시 점검하는 것은 그대로)
- 테스트: `review.test.ts` 1개 추가(먼저 실패 확인). 전체 test·typecheck·lint 통과, 정책 검토 위반 없음

### 운영 확인
- 2026-12-17 배포 완료(마이그레이션 없음)
- 6번 글: 가격 기준일이 2026-12-17로 갱신된 뒤 승인되어 발행됨(운영 DB 확인). 완료 기준 충족
- 같은 날 확인한 9-10 남은 일: 12-15부터 매일 주제 5개 추천, 그중 1개 자동 승인. 발행 글 23편

### 남은 일
- 12-15, 12-16에 하루 5편씩 발행됨. 하루 발행 상한(시작값 3)을 운영자가 올린 것인지 확인

## 9-10. 검수 큐가 비는 문제와 주제 추천 0건 수정 — 완료 (2026-12-14, 브랜치 `fix-collect-dedupe-and-topics`, PR #27)

### 원인 (운영 DB와 워커 로그로 확인)
- 12-13부터 검수 큐에 새 초안이 들어오지 않음. 승인된 주제 18개, `products_collected` 글 12편이 쌓여 있었음
- 쿠팡 검색 결과 상위 5개 안에 같은 상품 번호가 두 번 나오는 경우가 많음(옵션이 다른 같은 상품). 같은 상품을 한 글에 두 번 연결하려다 `post_products` 기본키 오류가 났고, 글은 그보다 먼저 저장돼 있어서 **상품 0개인 글** 7편이 남음. 이 주제들은 글이 있는 것으로 처리돼 다시 수집되지 않음
- 09:00 초안 생성은 오래된 글부터 3편을 고르는데, 그 3편이 빈 글이라 매일 같은 3편이 실패함(`unknown productId 0`). 그래서 상품이 정상인 글 5편도 초안까지 가지 못함
- 12-14 주제 추천 0건: 쿠팡 클라이언트의 캐시 이름에 요청 경로가 빠져 있었음. 베스트 조회는 카테고리 번호가 경로에 있으므로 13개 카테고리가 캐시 하나를 함께 씀(하루 실제 호출 1번, 모든 카테고리가 같은 5개 상품). 그 5개와 12월 시즌 키워드 3개가 모두 최근 30일 안에 쓰여서 0건이 됨

### 한 일
- `@repo/coupang`: 캐시 이름에 경로를 넣음(베스트는 카테고리별로 캐시). mock 검색어 `__duplicates__`(같은 상품을 두 번씩 돌려줌)
- 상품 수집: 검색 결과에서 같은 상품 번호는 한 번만 씀. 글과 상품 연결을 한 트랜잭션으로 저장
- 초안 생성: 상품이 연결된 글만 고름
- 주제 추천은 하루 0건이 되지 않음
  - 순서는 시즌 → 베스트(시작 카테고리를 날마다 바꿈) → 상시 키워드(`evergreen-topics.ts`, 16개 카테고리 × 4개). 남은 칸을 상시 키워드로 채움
  - 베스트 조회가 실패하면 그 카테고리는 건너뛰고, 한도에 걸리면 조회를 멈추고 상시 키워드로 채움
  - 모두 30일 안에 썼다면 가장 오래전에 쓴 상시 키워드를 하나 다시 추천함
- DB 마이그레이션 `0009`: `topic_source`에 `evergreen`("상시") 추가
- 테스트(수정 전 실패 확인): coupang 1, 상품 수집 2, 초안 생성 1, 주제 추천 8(쿠팡 HTTP 429면 베스트 조회를 멈춤, 정책 검토 제안 반영). 전체 test·typecheck·lint 통과

### 운영 확인
- 배포 완료(2026-12-14). 마이그레이션 `0009` 적용, `topic_source`에 `evergreen` 있음
- 상품 0개인 글 7편(13·14·15·16·17·20·24번) 삭제(조건: 상품 수집됨 + 상품 0개, 7편이 아니면 되돌리도록 함). 그 주제들은 08:30부터 하루 2개씩 다시 수집됨
- 자동 승인 최소 점수를 70% → 60%로 낮춤(운영자). 베스트(최대 0.6)·상시(0.6) 주제도 자동 승인 대상
- 초안 생성을 손으로 실행해 상품이 있는 글 5편 중 3편이 검수 큐에 들어감. 남은 2편은 다음 09:00에 먼저 처리됨(지우지 않기로 함)

### 남은 일
- ~~2026-12-15 08:00 주제 추천이 1건 이상 만들어지고, 09:00 뒤 검수 큐에 초안이 들어오는지 확인~~ → 확인함(2026-12-17, 9-11 참고)

## 10단계. 레퍼런스 분석 — 완료 (2026-12-11, 브랜치 `step-10-references`, PR #23)

### 기획 변경
- 10단계는 가이드 20편 조건 없이 바로 시작(11단계부터 20편·색인 조건). `docs/plan.md` 2부 머리말과 10단계 "구현 결정"에 기록

### 한 일
- DB 마이그레이션 `0008`: `video_references`(영상 ID unique, 출처, 키워드, 유튜브 메타데이터, 상태, 분석서 JSON, 모델, 오류). 영상 파일·썸네일·자막 칸 없음(테스트가 컬럼 목록 고정)
- `@repo/content/src/references.ts`: 유튜브 주소 판별(shorts, youtu.be, watch?v=만), 분석서 스키마(항목별 글자 수 상한, 따옴표로 묶인 15자 넘는 인용 거부, 다른 키 거부), DB 함수, 30일 지난 메타데이터 삭제, 오늘 사용량
- `@repo/video/src/references`: YouTube Data API 클라이언트(search.list + videos.list, 키는 헤더로, 키워드별 24시간 캐시, 하루 검색 20회), Gemini 분석기(유튜브 주소를 file_uri로만 전달, JSON 검증, 하루 30개), mock 클라이언트. 호출은 모두 `api_usage`에 보내기 전에 기록
- `@repo/jobs`: `reference-search`, `reference-analyze`(별도 `references` 큐, cron 없음, 재시도 없음)
- 워커: 키워드 작업은 60초 이하 조회수 상위 5개를 저장하고 하나씩 분석(실패한 것은 실패로 남기고 계속). 주소 작업은 메타데이터를 받고 3분 넘으면 거부. 실행은 `jobs`에 기록, 실패 시 텔레그램 알림. 운영에서 `REFERENCE_MOCK`이 false가 아니면 차단. 6시간마다 오래된 메타데이터와 만료된 유튜브 검색 캐시 정리(정책 검토 지적 반영, 30일은 실제로 받은 시각부터)
- 어드민 `/admin/references`(키워드 검색, 주소 붙여넣기, 오늘 사용량, 목록)와 `/admin/references/[id]`(분석서, 다시 분석). 운영자 권한. web은 `@repo/video`를 import할 수 없음(eslint)
- 비밀값 가리기: 텔레그램 알림 목록에 `YOUTUBE_API_KEY`, `GEMINI_API_KEY`, 오류 저장 시 `AIza…` 키 패턴
- 테스트(먼저 실패 확인): content 46, video 22, jobs 5, worker 레퍼런스 작업 12·실행기 4·운영 차단 2, db 2, alerts 갱신, web 서버 액션 `requireAdmin` 검사 3. 전체 test·typecheck·lint 통과, web 컴파일 통과

### 운영 확인 (완료 기준 충족)
- 운영 `.env.production`에 `YOUTUBE_API_KEY`, `GEMINI_API_KEY`, `REFERENCE_MOCK=false` 입력(운영자가 직접). 키 확인 호출: 유튜브 videos.list 200, Gemini `gemini-3.8-flash` 모델 조회 200
- 키워드 "주방 정리"로 60초 이하 조회수 상위 5개(290만~920만 회)를 찾아 분석서 5개 생성(`gemini-3.8-flash`). 유튜브 호출은 검색 1회 + videos 1회
- 첫 실행은 Gemini 결제 계정의 선불 잔액이 0원이라 HTTP 402로 5개 모두 실패 → 운영자가 최소 금액 충전(사용료는 GCP 크레딧에서 먼저 차감) → 다시 분석
- 다시 분석 중 1개는 Gemini가 따옴표로 긴 문장을 넣어 인용 차단에 걸려 저장 거부됨(의도한 동작). 한 번 더 분석해서 통과
- `video_references`에 파일·썸네일·자막·URL 관련 컬럼 없음 확인

### 남은 일 / 메모
- ~~분석 실패 오류가 zod 원문(JSON)으로 저장되어 어드민에서 읽기 어려움~~ → 한국어 설명으로 바꿈(`describeReferenceError`, 브랜치 `reference-errors-ko`). 레퍼런스 행, `jobs`, 텔레그램 알림에 적용
- 인용 차단에 걸린 분석은 사람이 "다시 분석"을 눌러야 함. 자주 걸리면 프롬프트를 보강하거나 1회 자동 재시도를 검토
- Gemini 결제 계정은 다른 프로젝트(veo3 등)와 공유. AI Studio "비용 제한"에 월 한도를 걸어 두길 권장
- 다음은 11단계(영상 생성). 시작 조건: 가이드 20편 + 색인 확인

## 9-9단계. 주제 자동 승인 설정 — 코드 완료, 운영 확인 남음 (2026-12-11, 브랜치 `step-09-9-topic-auto-approve`)

### 한 일
- `docs/plan.md`: 데이터 모델(settings 두 칸, topics.auto_approved_at), 배치 규칙, 9-9단계 추가
- DB 마이그레이션 `0007`
  - `settings.topic_auto_approve_daily`(0~3, 기본 0=끔)
  - `settings.topic_auto_approve_min_score_pct`(50~100, 기본 70)
  - `topics.auto_approved_at`
- `getSettings`/`updateSettings`에 두 설정 추가(범위 검사 포함)
- 워커 `topic-suggest`: 점수 재계산 뒤, 설정이 켜져 있으면 카테고리가 있고 점수가 기준 이상인 대기 주제를 점수 순으로 승인함. 하루 개수는 KST 하루 동안의 `auto_approved_at`으로 셈. 결과에 `autoApproved` 건수
- 어드민: 한도 화면에 두 칸과 설명, 주제 목록의 상태 옆에 "자동" 표시
- 초안 승인(발행 전 검수)은 바뀌지 않음
- 테스트: settings 갱신·5개 추가, topic-suggest 6개 추가(먼저 실패 확인). 전체 통과, typecheck, lint, web build 통과

### 남은 일 (완료 기준)
- 배포(마이그레이션 0007) → 한도 화면에서 켜기 → 다음 08:00(또는 주제 추천 "지금 실행") 뒤 자동 승인과 08:30 상품 수집·09:00 초안 확인

## 9-8. 본문에 내부 상품 번호가 나오지 않게 (2026-12-11, 브랜치 `step-09-8-product-refs`)

### 원인
- 11-29에 쓴 다우니 초안이 "5번 상품과 이름이 같아…"처럼 productId를 본문에 그대로 씀. 상품 정보가 바뀐 뒤 숫자 점검(3, 360, 5)에 걸려서 발견함
- 숫자 점검은 입력에 없는 숫자만 잡으므로, 상품 번호가 우연히 입력의 숫자와 같으면 통과할 수 있었음

### 한 일
- 초안 고정 규칙(`FIXED_PROMPT_RULES`): 상품은 이름이나 "첫 번째 상품"처럼 순서로 부르고, "5번 상품"·"상품 ID"처럼 productId를 쓰지 않음
- 자동 점검 "금지어"(`checkForbiddenWords`)에 내부 상품 번호 표현을 추가함: `N번 상품`, `상품 ID/아이디/번호`, `productId`. "3번 세탁", "1위 상품", "첫 번째 상품"은 통과
- 운영의 발행·예약·검수 중인 글 6편을 검사함 → 해당 표현 없음
- 테스트: 점검 10개, 프롬프트 규칙 1개 추가(먼저 실패 확인). 전체 통과

## 9-7. 가격 변동 글의 기준일 버그 수정과 검수 큐 개선 (2026-12-11, 브랜치 `step-09-7-review-queue`)

### 원인
- 수동 실행한 가격 점검이 성공해(상품 10개, 갱신 6, 찾지 못함 2) 가격이 10% 넘게 오른 글 2편을 "업데이트 필요"로 돌림
- 그런데 이 글들의 가격 기준일이 11-29로 남아서, 검수 화면의 "가격 기준일" 점검(최대 7일)이 승인을 잠금
  - 나이키 글: 버그. 가격 점검이 글을 업데이트 필요로 바꾼 뒤 기준일 갱신 대상을 "발행·예약" 글로만 골라서 빠짐
  - 다우니 글: 정상. 한 상품이 검색에서 안 잡혀 확인일이 11-29로 남음 → "가격 확인"으로 갱신해야 함
- "업데이트 필요" 글은 검수 큐에 보이지 않아 발행 글 메뉴로 가야 했음

### 한 일
- 워커 `price-check`: 기준일을 갱신할 글을 상태를 바꾸기 **전에** 고름 → 업데이트 필요로 바뀐 글도 기준일이 갱신됨
- `refreshBasisDates`(워커)와 `recheckManualPrice`(수동 상품)의 갱신 대상에 `needs_update` 추가
- 검수 큐(`/admin/drafts`) 맨 위에 "업데이트 필요" 글 목록과 "검토 시작" 버튼(→ 검수 대기)
- Claude Code 훅 `.claude/hooks/korean-reminder.mjs`(UserPromptSubmit): 매 요청마다 "사용자에게 쓰는 글은 모두 한국어" 규칙을 붙임. 사용자가 세 번 요청함
- 테스트: price-check 1개, manual-products 1개 추가(둘 다 수정 전에 실패 확인). 전체 통과, typecheck, lint, web build 통과

### 운영 확인
- 배포 완료(2026-12-11). 나이키·다우니 글의 기준일이 2026-12-11로 갱신되어 승인 가능 상태가 됨

## 9-6단계. 빈 카테고리 숨기기 — 완료 (2026-12-11, 브랜치 `step-09-6-empty-categories`)

### 한 일
- 운영 카테고리 20개 생성(쿠팡 연결 13개, 연결 없음 7개). 서버에서 `createCategory`·`setCategoryCoupangId`로 만들고, 주방가전의 1013은 새 "주방용품"으로 옮김
- `docs/plan.md` 글 화면 규칙: 발행 글이 없는 카테고리는 메뉴·첫 화면에서 숨기고 noindex
- `listCategories`: 발행 글이 1편 이상인 카테고리만 돌려줌(초안·예약·비공개는 세지 않음)
- `getCategoryPage`: `indexable`(발행 글 여부). `/c/[category]`는 글이 없으면 `robots: noindex, follow`. 페이지는 계속 열림(대가성 문구 그대로)
- 사이트맵은 이미 글이 있는 카테고리만 넣고 있어 그대로 둠
- 테스트: public-site 6개 추가(먼저 실패 확인), 전체 통과. 로컬 `next start`로 확인: 빈 카테고리 noindex, 메뉴에는 글 있는 카테고리만

### 운영 확인
- 배포 뒤 cashpick.kr 메뉴에는 주방가전만 보이고, `/c/beauty`는 `noindex, follow`, `/c/kitchen-appliances`는 색인 허용. 사이트맵 그대로

## 9-5. 가격 점검 검색어 길이 오류 수정 (2026-12-11, 브랜치 `step-09-5-price-check`)

### 원인
- 실제 API 전환 뒤 첫 03:00 가격 점검이 4번(재시도 포함) 모두 실패함: `HTTP 200, rCode unknown`
- 진단 결과, 쿠팡이 `rCode 400 "keyword maximum length is 50"`을 돌려줌. 가격 점검은 상품명을 그대로 검색어로 쓰는데, 수동 등록 상품명이 58자였음
- 오류 응답에 `data`가 없어 응답 형식 검사가 실패했고, 그래서 rCode와 메시지가 기록되지 않았음

### 한 일
- `@repo/coupang`
  - `SEARCH_KEYWORD_MAX = 50`. 50자를 넘는 검색어는 보내기 전에 거부함(호출 낭비 없음)
  - 응답 형식에서 `data`를 선택 항목으로 바꿈 → 오류 응답의 rCode와 rMessage가 기록됨
  - 형식이 다른 응답도 code와 message(또는 필드 이름)를 오류 메시지에 남김
- 워커 `price-check`
  - `priceCheckKeyword`: 50자 안에서 단어 경계로 자름(모델명 유지)
  - 상품 하나의 쿠팡 오류(`CoupangApiError`)는 건너뛰고 나머지를 계속 점검함(`failed` 건수). 한도 대기는 그대로 작업을 미룸
- `coupang:verify`에 검색어 인자 추가(진단용, 검색 1회)
- 실제 확인: 50자로 줄인 검색어가 정상 응답함. 다만 그 수동 상품은 검색 결과 6개 안에 없어서 "찾지 못함"으로 남음(가격은 바꾸지 않음). 수동 상품 가격은 계속 "가격 확인"으로 갱신함
- 테스트: coupang 59, worker 160 등 전체 통과

### 남은 일
- 배포 후 다음 03:00 가격 점검이 성공으로 기록되는지 확인
- 관리자가 만든 주제 키워드가 50자를 넘으면 상품 수집 검색이 거부됨. 필요하면 주제 키워드 길이 제한 추가

## 9-4단계. 카테고리와 쿠팡 카테고리 연결 — 완료 (2026-12-11, 브랜치 `step-09-4-categories`)

### 한 일
- 쿠팡 공식 호출 제한을 확인함(파트너스 API 가이드, 2026-12-11)
  - 검색 1분당 50회, 리포트 1시간당 500회. 베스트·골드박스·딥링크는 숫자 제한이 적혀 있지 않음
  - 제한에 도달하면 24시간 사용 제한. 종류와 관계없이 비정상적인 과도한 호출도 제한 대상
  - 우리 상한은 시간당 20회 그대로 둠(하루 사용량 약 20회). `docs/plan.md`에 기록함
- `docs/plan.md`에 9-4단계를 추가함
- DB 마이그레이션 `0006`: `categories.coupang_category_id`에 unique 인덱스. 개발용 시드는 실제 번호를 씀(주방 1013, 육아 1011, 디지털 1016, 캠핑 1017, 생활 1014)
- `@repo/content/src/coupang-categories.ts`
  - `COUPANG_BEST_CATEGORIES`(19개), `isCoupangBestCategoryId`
  - `shortenProductKeyword`: 상품명에서 괄호, 숫자가 든 토큰, 홍보어를 빼고 앞 4단어·30자 이내로 줄임
- `manual-products.ts`: `createCategory`가 쿠팡 번호(선택)를 받음. `setCategoryCoupangId`(연결·변경·해제, 번호표 밖·중복 거부). `listCategoryOptions`에 번호 추가
- 워커 `topic-suggest`
  - 시즌 키워드는 쿠팡 번호로 우리 카테고리를 먼저 찾고, 없으면 slug로 찾음
  - 베스트 주제 키워드는 줄인 상품명. 2자 미만이면 건너뜀
- 어드민 `/admin/categories`: 카테고리마다 쿠팡 카테고리 선택·저장, 추가 양식에도 선택 상자(운영자만)
- 느린 `manual-post.test.ts`의 제한 시간을 30초로 늘림(전체 실행 중 한 번 시간 초과)
- 테스트: content 635, worker 154 등 전체 통과. typecheck, lint, web build 통과

### 운영 확인 (완료 기준)
- 배포(마이그레이션 0006) 뒤 주방가전에 1013(주방용품)을 연결하고 주제 추천을 수동 실행함 → 성공, 주제 5개 생성
- 베스트 조회 1회 성공(번호 1013 확인). "코멧 깨끗한 천연펄프 키친타월" 등 베스트 주제 2개가 주방가전으로 생김
- 시즌 주제 3개(가습기, 온수매트, 아기 체온계)는 1016·1014·1011에 연결된 카테고리가 없어 카테고리 없이 생김(설계대로)
- 참고: 1013 주방용품 베스트는 소모품(키친타월) 위주라 "주방가전"과 결이 다름. 1016 가전디지털 연결이나 카테고리 추가를 검토

## 9-3. 쿠팡 최종 승인 후 실제 API 전환 — 완료 (2026-12-11, 브랜치 `step-09-3-coupang-live`)

### 한 일
- 2026-12-11 쿠팡 파트너스 최종 승인. 사용자가 `.env.local`에 Open API 키를 넣고 `COUPANG_SUB_ID=cashpick`으로 설정함
- `pnpm --filter worker coupang:verify`(`apps/worker/src/scripts/coupang-verify.ts`)를 추가함
  - CoupangClient로 검색 1회와 딥링크 1회만 호출함. 로컬 DB에서만 실행되고, 키는 출력하지 않음
- 실제 응답이 `src/schemas.ts`의 zod 검증을 그대로 통과함. 타입과 fixture는 고치지 않음
  - 검색: productId·가격은 number, isRocket은 boolean, 이미지는 ads-partners.coupang.com, 링크는 link.coupang.com
  - 딥링크: www.coupang.com → link.coupang.com 단축 링크
- 로컬 `api_usage`에 coupang 호출 2건이 기록됨. 다시 실행하면 캐시에서 읽어서 호출이 늘지 않음
- 운영 전환: 사용자가 `.env.production`에 키, `COUPANG_SUB_ID=cashpick`, `COUPANG_MOCK=false`를 넣음 → web·worker를 다시 시작함. 워커 일정 7/7, web 컨테이너에는 쿠팡 키 없음

### 남은 일
- 호출 한도: 공식 값 확인 완료(9-4). 20 유지
- 카테고리 쿠팡 번호 연결 → 9-4단계에서 처리

## 9-2단계. 수동 상품·링크 등록 — 완료 (2026-12-11, 브랜치 `step-09-2-manual`)

### 한 일
- `docs/plan.md`에 9-2단계(프롬프트, 완료 기준)를 추가하고, 데이터 모델에 `products.source`를 넣음
- DB 마이그레이션 `0005`: `products.source` enum(`api`/`manual`, 기본 `api`)
- `@repo/content/src/manual-products.ts`
  - `parseCoupangProductId`: `https://(www.|m.)coupang.com/vp/products/숫자`만 받음
  - `isPartnersLink`: `https://link.coupang.com/a/...`, `/re/...`, `https://coupa.ng/...`만 받음. 일반 상품 페이지는 수수료가 없어서 거부함
  - `createCategory`, `listCategoryOptions`
  - `addManualProduct`
    - 가격은 1원~1억 원 정수
    - 등록 시각이 가격 기준 시각이 됨
    - 가격 이력과 링크(sub_id `manual`)를 함께 저장함. 같은 상품을 다시 넣으면 갱신함
    - 이미지는 넣지 않음
  - `recheckManualPrice`: 수동 상품만 받음. 10% 이상 변동이나 품절이면 발행·예약 글을 "업데이트 필요"로 돌리고, 글의 기준일을 갱신함
  - `createManualPost`: 상품 2~5개로 `products_collected` 글을 만듦. 가격을 점검했고, 판매 중이고, 링크가 있는 상품만 받고, 같은 주제로 글이 두 번 생기지 않게 막음
- `listProducts`에 `source`와 `linkCount`를 추가함
- 어드민
  - `/admin/categories`(목록, 추가는 운영자만)
  - `/admin/products`: "수동" 표시, 가격 확인 양식, 상품 직접 등록, 상품으로 글 만들기(만들면 초안 작업을 바로 요청)
  - 메뉴에 "카테고리" 추가
- 워커: 시작할 때 guide 프롬프트가 하나도 없으면 v1을 넣음(`ensureDefaultPrompts`). 운영 DB는 시드를 하지 않아 프롬프트가 없었고, 이대로면 초안 작성이 실패했을 것임
- 테스트
  - content: manual-products 97개, listProducts 1개
  - worker: 시드 없는 DB에서 수동 글 → 초안 작업 흐름, 프롬프트 설치
  - 전체 937개 통과, typecheck, lint, web build 통과

### 운영 확인 (완료 기준)
- 2026-11-28 배포: 마이그레이션 0005 적용, 워커가 guide 프롬프트 v1을 설치함
- 운영 어드민에서 카테고리(주방가전)와 수동 상품 3개를 등록하고, 글 "에어프라이어 고르는 법"을 만들어 초안 → 승인 → 11-28 10:00 발행까지 확인함
- `/go/1~3`이 파트너스 링크(link.coupang.com)로 302 이동함(HEAD로 확인, 클릭 기록 없음)
- 2026-12-11 현재: 발행 5편, 검수 대기 1편, 상품 11개, 클릭 89회, 실패한 작업 없음

### 남은 일
- 쿠팡 파트너스 최종 승인(2026-12-11 사용자 확인) → 실제 API로 전환: `docs/plan.md` "최종 승인 전후"
- 가이드 20편이 쌓이고 색인이 확인되면 10단계(레퍼런스 분석)

## 9단계. 배포 — 완료 (2026-11-28, 브랜치 `step-09-deploy`, `step-09-arm`)

### 결정 사항 (사용자와 합의)
- 서버 비용 0원: AI콘텐츠스튜디오가 쓰는 **기존 AWS EC2(서울)에 함께** 올림
  - Vercel Hobby는 제휴 사이트에 쓸 수 없고(비상업 전용), Oracle 무료 서버는 가입이 안 돼 제외
- 외부 접속은 **cashpick.kr 전용 Cloudflare 터널**로만 받음. 도메인은 카페24에서 구입했고 네임서버를 Cloudflare로 옮김(`asa`/`greg.ns.cloudflare.com`, 반영 확인)
- DB는 Supabase 무료 Postgres(로그인과 같은 프로젝트)를 쓰고, 기존 서비스의 RDS와는 분리
- 오류 알림은 텔레그램 봇
- `docs/plan.md`의 배포 표와 9단계 프롬프트를 이 방식으로 수정함

### 한 일
- 이미지
  - `apps/web/Dockerfile`: Next standalone. `NEXT_PUBLIC_*`만 빌드 인자로 넣음
  - `apps/worker/Dockerfile`: worker와 그 의존 패키지만 설치. 보조 명령 `db-migrate`, `admin-add`, `telegram-check`
  - 두 이미지 모두 `app=cashpick` 라벨을 붙임
  - `.dockerignore`: `.env*`, `node_modules` 등 제외
- `docker-compose.prod.yml`(프로젝트 이름 `cashpick`)
  - 메모리 상한: web 384MB, worker 320MB(CPU 우선순위 낮음), redis 96MB(noeviction, AOF), cloudflared 64MB
  - 외부에 여는 포트 없음
  - `NODE_ENV=production`을 compose에서 고정
  - web 컨테이너에는 쿠팡·LLM·터널 비밀값을 비워서 넘김
- `scripts/deploy.sh`
  - 이미지 받기 → 마이그레이션 → 컨테이너 재시작 → 상태 확인 → 공개 캐시 갱신
  - 이미지 정리는 캐시픽 라벨이 붙은 것만 함
- GitHub Actions
  - `ci.yml`: PR과 main에서 lint, typecheck, test 실행. 비밀값 필요 없음
  - `images.yml`: main 병합 때 임시 Postgres로 빌드한 뒤 GHCR에 올림
- `@repo/alerts`(새 패키지): 텔레그램 알림
  - 설정이 없으면 꺼짐, 10분 안의 같은 알림은 생략, 실패해도 예외를 던지지 않음
  - 비밀값 가리기: Authorization, CEA 서명, `sk-ant-`, 쿼리의 비밀값, `user:password@`의 비밀번호, 알려진 비밀 환경변수 값(봇 토큰, REVALIDATE_SECRET, 쿠팡 키, Anthropic 키, 터널 토큰, DB 비밀번호)
  - `telegram-check` 스크립트: chat id 확인과 시험 알림
- 워커
  - `schedule.ts`: 운영이면서 mock 모드이면 쿠팡 작업 5개를 일정에서 빼고, 기존 일정도 지움
  - `runJob`은 손으로 실행해도 막고 `jobs`에 "최종 승인 전"으로 기록함
  - 재시도까지 모두 실패하면 텔레그램 알림. 한도 때문에 미뤄진 작업은 알리지 않음
- 웹
  - `instrumentation.ts`의 `onRequestError`로 서버 오류 알림(경로만 보내고 쿼리는 뺌)
  - 검색엔진 소유 확인 메타태그(`siteVerification`)
  - 보안 헤더: `nosniff`, `Referrer-Policy`, `/admin` 프레임 금지. `poweredByHeader` 끔
- `@repo/db`: `connectionOptions`(트랜잭션 풀러면 prepare 끔, `DB_POOL_MAX`)
- `.env.example`, `.env.production.example`, `docs/deploy.md`(설치·업데이트·되돌리기·점검·환경변수 표)
- `pnpm-workspace.yaml`: `msgpackr-extract` 빌드 허용 여부를 명시함(BullMQ 선택 의존성)
- 테스트: alerts 28, db 78, worker 144, web 40, content 453, coupang 56, jobs 37. `test-writer`의 테스트가 먼저 실패하는 것을 확인한 뒤 구현함

### 로컬에서 확인한 것
- web 이미지 빌드 성공
  - 컨테이너에서 `/`, 가이드, `/sitemap.xml`, `/robots.txt`가 200이고 `/admin`은 로그인 화면으로 307
  - 보안 헤더 확인. 메모리 약 52MB
- worker 이미지 빌드 성공(1.17GB)
  - 운영 + mock 설정에서 일정이 "2/7 jobs"로 등록됨(쿠팡 작업 제외)
  - `db-migrate`, `telegram-check` 동작

### 정책 검토
- 위반 없음
- 권고를 모두 반영함: 알림 비밀값 가리기 범위 확대(테스트 먼저 추가), web 컨테이너 비밀값 줄이기, 이미지 정리를 라벨로 제한, `NODE_ENV` 고정, GHCR 공개 범위 확인 안내

### 서버 확인 후 수정 (브랜치 `step-09-arm`)
- 서버 `13.209.43.33`을 읽기 전용으로 점검함: **ARM(aarch64)**, 메모리 1.8GB(여유 약 765MB, 스왑 4GB), 디스크 여유 5.6GB, 기존 컨테이너 3개는 정상
- 이미지를 `linux/arm64`로 빌드하도록 변경(QEMU + buildx, 빌드 DB는 host 네트워크)
- 워커 이미지를 실행용 의존성만 담게 줄임: 1.17GB → 439MB(`tsx`를 실행 의존성으로 옮김). arm64 빌드와 실행을 로컬에서 확인함

### 실제 배포 (2026-11-28)
- 서버 `~/cashpick`: 읽기 전용 배포 키(`github-cashpick`)로 저장소를 받음. `.env.production`의 비밀값은 사용자가 직접 넣음
- `scripts/deploy.sh` 첫 배포 성공: 운영 DB(Supabase) 마이그레이션 적용, 컨테이너 4개 실행. AI콘텐츠스튜디오 컨테이너 3개는 그대로 정상
- 배포 뒤 서버 여유 메모리 약 480MB, 디스크 여유 5.1GB
- Cloudflare 터널 경로 2개: `cashpick.kr`, `www.cashpick.kr` → `http://web:3000`
- 확인 결과: https://cashpick.kr, `/guide`, `/sitemap.xml`, `/robots.txt`는 200, `/admin`은 로그인 화면으로 이동
- 운영 DB에 관리자 등록(`admin-add`, operator)
- 텔레그램 시험 알림 수신 확인(`TELEGRAM_CHAT_ID` 설정)
- 워커: 운영 + mock이라 일정 2/7개만 등록(초안 생성, 예약 발행). 쿠팡 작업은 최종 승인 전까지 막힘
- 구글 서치 콘솔: 도메인 속성(Cloudflare DNS 자동 확인), 사이트맵 제출
- 네이버 서치어드바이저: HTML 태그 값을 GitHub 변수로 넣고 다시 빌드·배포함. 소유확인과 사이트맵 제출은 사용자가 진행

### 남은 일
- 운영 DB에는 카테고리와 상품이 없어 사이트가 비어 있음
- 다음: "9-2 수동 상품·링크 등록"(최종 승인 전에 글을 쓰기 위한 기능). `docs/plan.md`를 먼저 고침
- 쿠팡 최종 승인 뒤: `COUPANG_MOCK=false`, 쿠팡 키 입력, 실제 API 응답 형식 확인
- 로컬 Redis에서는 운영 모드로 시험 실행하는 동안 쿠팡 작업 일정이 지워졌음. 로컬에서 워커(`pnpm --filter worker dev`)를 다시 켜면 다시 등록됨

## 8단계. 클릭 추적과 성과 리포트 — 완료 (2026-11-27, 브랜치 `step-08-reports`)

### 한 일
- DB 마이그레이션 `0004`
  - `report_orders` 테이블: 쿠팡 주문 리포트를 상품 단위 원본 행으로 저장
  - `topics.base_score`(추천할 때의 원래 점수), `topics.score_reason`(점수 설명)
  - 기존 주제는 `base_score`를 지금 점수로 채움
- `@repo/content/src/reports.ts`
  - 귀속 규칙: 주문 리포트의 상품을 우리 상품과 맞춘 뒤, 기간 안에 그 상품의 `/go` 링크를 클릭한 글들에 클릭 수 비율로 주문·수수료를 나눔. 클릭이 없으면 "글 밖에서 발생"으로 분류
  - `reportByPost`, `reportByCategory`, `dailySeries`, `referrerBreakdown`(도메인만 표시)
  - `categoryPerformance`: 지난 14일 수수료(없으면 클릭)를 1위 대비 비율로 계산한 0~1 지수
  - `rescoreTopics`: 대기 주제만 `score = min(1, base + 0.3 × 지수)`로 다시 계산하고 설명을 붙임
  - `toCsv`: BOM, CRLF, 따옴표 처리, 수식 주입 방지(`=`, `+`, `-`, `@`로 시작하는 글자 칸 앞에 `'`)
- 워커
  - `sync-reports`: `report_orders`도 저장함. 요청 기간과 응답 날짜를 지우고 다시 넣어서 중복이 생기지 않음
  - `topic-suggest`: 새 주제에 `base_score`를 기록하고, 끝나면 `rescoreTopics`를 실행
- web
  - `/admin/reports`
    - 기간 필터(기본 14일)
    - 요약 카드: 클릭, 주문, 수수료, 전환율
    - 일별 그래프 3개: 클릭, 주문, 수수료. 단위가 달라 이축 그래프 대신 작은 그래프로 나눔. 서버 SVG로 그리고 마우스를 올리면 툴팁이 뜸
    - 표: 글별(글 밖에서 발생한 몫 포함), 카테고리별, 유입 경로별
  - `/admin/reports/export?groupBy=post|category`: 관리자만 받을 수 있는 CSV
  - 주제 화면: 점수 설명 표시, "성과 반영해 점수 다시 계산" 버튼
  - 어드민 메뉴에 "성과" 추가
- 시드: 실행 시각 기준 지난 13일의 가짜 데이터
  - 주방 글 클릭(google, naver, 직접 유입), 카테고리 페이지 클릭, 주방 주문, `report_daily`
  - 카테고리마다 원래 점수 0.5인 대기 주제 하나씩
  - `seed(db, { now })`
- `docs/plan.md`: 데이터 모델과 귀속·점수 규칙 추가
- 테스트: content 453, worker 117, db 62, coupang 56, jobs 37, web 32. `test-writer`의 테스트가 먼저 실패하는 것을 확인한 뒤 구현함

### 정책 검토
- 위반 없음
- 권고 반영: CSV 수식 주입 방지(테스트를 먼저 추가함)
- 권고 확인: 로그인하지 않으면 CSV 경로가 307로 로그인 화면으로 이동함

### 완료 기준 확인
- 운영 빌드에서 사용자가 `/admin/reports`의 카드, 그래프, 표, 기간 필터, CSV를 확인함
- 대기 주제 점수 재계산 결과
  - "커피 머신 고르는 법"(주방): 0.50 → **0.80**, "카테고리 성과 +0.30 (지난 14일 1위)"
  - 제습기(0.64)보다 위로 올라감
  - 나머지 카테고리는 성과 데이터가 없어 그대로임
- `pnpm test`, `typecheck`, `lint`, `pnpm --filter web build` 통과

### 남은 일 / 메모
- 글별 주문·수수료는 추정값임. 같은 상품을 여러 글에서 클릭하면 클릭 비율로 나눔. 쿠팡이 Sub ID를 여러 개 허용하면(최종 승인 후 확인) 카테고리별 Sub ID로 정확도를 높일 것
- 취소(cancels)는 리포트에 아직 반영하지 않음. 실제 리포트 형식을 확인한 뒤(최종 승인 후) 추가할 것
- 운영 모드 서버(`next start`)는 요청 로그를 남기지 않음. 문제를 추적하려면 로그 설정이 필요함(9단계 에러 알림과 함께)
- 다음은 9단계(배포). 여기까지 끝나면 MVP

## 7단계. 워커와 스케줄러 — 완료 (2026-11-27, 브랜치 `step-07-worker`)

### 한 일
- `@repo/jobs`(새 패키지)
  - 작업 이름 7개, KST cron 일정표, 입력값 스키마(`parseJobPayload`)
  - 큐 배정: 쿠팡 작업은 `coupang` 큐, 나머지는 `general` 큐
  - 재시도 설정(1회 실행 + 3회 재시도, 지수 간격)
  - `enqueueJob`: 검증을 먼저 하고 Redis에 넣음
- `apps/worker`
  - `index.ts`: BullMQ Worker 2개(각각 동시 실행 1), `upsertJobScheduler`로 cron(Asia/Seoul) 등록
  - 쿠팡 한도에 걸리면 `moveToDelayed`로 그 시각까지 미룸(재시도 횟수에 세지 않음)
  - `runner.ts`: 실행마다 `jobs`에 행 기록(running → succeeded/failed/deferred, trigger, attempt, detail)
  - `sanitizeError`: 오류에서 Authorization 헤더, CEA 서명, `sk-ant-` 키, secret/key/signature 쿼리 값을 지움
  - 작업 7개(`jobs/*.ts`)
    - 가격 점검: 최대 10개. 10% 이상 변동이면 `needs_update`. 검색 결과에 없다고 품절 처리하지 않음. 기준일 재계산
    - 골드박스: 상품·이력·딥링크(1회로 묶음)·오늘의 deals 교체
    - 주제 추천: 계절표와 카테고리 베스트로 최대 5개, 30일 안에 나온 키워드는 건너뜀
    - 상품 수집: 주제당 검색 1회 + 딥링크 1회. 글을 `products_collected`로 생성
    - 초안 생성: 최대 3개, `in_review`, `api_usage`에 anthropic 기록
    - 예약 발행: 발행 직전에 점검 재실행, 하루 상한 재확인, 캐시 갱신
    - 리포트 동기화: `report_daily` upsert
  - `llm.ts`: `LLM_MOCK=true`이면 무료 mock LLM, 아니면 Claude
  - 캐시 갱신: `WEB_INTERNAL_URL/api/revalidate`에 `REVALIDATE_SECRET`을 담아 호출
- `@repo/coupang`: `createCoupangClientWithDb(db, { hourlyLimit })`. 적용 한도는 min(환경변수, 설정값, 30). 워커는 `settings.coupang_hourly_limit`을 넘김
- DB 마이그레이션 `0003`
  - `deals` 테이블
  - `jobs`에 `trigger`·`attempt`·`detail` 컬럼과 `deferred` 상태
  - 시드 카테고리에 가짜 쿠팡 카테고리 ID
- `@repo/content`: `reschedulePost`(지금 이후 시각만, 하루 상한), `listDeals`, `listJobRuns`
- web
  - `POST /api/revalidate`: 비밀값을 상수 시간으로 비교, 비밀값이 설정되지 않았으면 503, 틀리면 401
  - `lib/queue.ts`: web은 작업을 큐에 넣기만 함
  - `/admin/jobs`(운영자 전용): 일정, 다음 실행 시각, 최근 기록, "지금 실행" 버튼
  - 버튼 연결: 주제의 "상품 수집", 편집기의 "재생성"
  - 발행 글 화면에 "예약 변경" 추가
  - `/deals`, `/deals/[date]`: 대가성 문구, 기준일, `ProductLink` 사용
  - 파라미터가 있는 페이지에 `instant = false`(빌드 후 발행된 글의 dev 경고 해결)
- 새 환경변수: `LLM_MOCK`, `REVALIDATE_SECRET`, `WEB_INTERNAL_URL`
- 루트 `pnpm test`를 `--concurrency=2`로 바꿈. 모든 패키지를 동시에 돌리면 PGlite가 많이 떠서 테스트가 시간 초과로 무작위 실패했음
- `docs/plan.md`: 데이터 모델(jobs, deals)과 배치 작업 세부 규칙 추가
- 테스트: worker 103, jobs 37, content 396, coupang 56, db 51, web 32. `test-writer`의 테스트가 먼저 실패하는 것을 확인한 뒤 구현함

### 정책 검토
- 위반 없음
- 확인 사항 중 반영한 것
  - 하루 발행 상한을 비공개로 우회할 수 있던 문제: 발행 작업, 승인(`nextPublishSlot`), 예약 변경 모두 "그날 발행된 글(지금 상태와 무관) + 예약 글"로 셈. 테스트를 먼저 추가함
  - 예약 변경에 승인과 같은 advisory lock 적용
  - 콘솔 로그에도 `sanitizeError` 적용(`src/sanitize.ts`로 분리)
  - "하루 생성량 상한"을 실제 동작대로 "한 번 실행당 상한"으로 문서 수정
- 남긴 것
  - 워커는 하나만 띄우는 전제임(여러 개면 advisory lock 필요)
  - LLM 월 예산 확인은 15단계

### 완료 기준 확인 (쿠팡 mock 모드, Claude 실제 호출 1회)
- 워커와 web을 띄운 뒤 운영자가 진행함
  1. 주제 "제습기 고르는 법" 승인 → "상품 수집"(manual): 주제 1, 상품 5, 글 1
  2. "초안 생성": 생성 1, 실패 0. 모델 `claude-sonnet-5-5`
  3. 검수 큐에서 승인
  4. 발행 글 화면에서 예약을 몇 분 뒤로 변경
  5. "예약 발행": 발행 1
- 결과
  - 글 4가 `published`(예약 21:26, 발행 21:28 KST)
  - `/guide/draft-20261127121734200-t4`가 200을 돌려주고 대가성 문구, 기준일, `sponsored nofollow` 링크 5개가 있음
  - sitemap, 가이드 목록, RSS에 포함됨
  - `jobs` 테이블에 각 실행이 trigger=manual, 결과 건수와 함께 기록됨
- 자동 테스트(`full-cycle.test.ts`)도 같은 흐름을 가짜 LLM으로 확인함
- `pnpm test`, `typecheck`, `lint`, `pnpm --filter web build` 통과

### 남은 일 / 메모
- 시연 글의 slug가 자동으로 붙은 `draft-…-t4`로 발행됨 → 사용자와 정한 B안으로 보완함
  - 초안 생성 때 Claude가 영문 slug를 제안함(`LlmDraftSchema.slug`, 본문에는 저장하지 않음)
  - 워커는 자동 slug일 때만 제안으로 바꾸고, 겹치면 `-2`를 붙임
  - `approveDraft`는 `draft-` slug를 거부함. 편집기에도 안내를 표시함
  - mock LLM(`LLM_MOCK=true`)은 slug를 제안하지 않으므로 검수자가 직접 입력함
- mock 검색은 어떤 키워드든 같은 상품(텐트 등)을 돌려줌. 그래서 "제습기" 글에 텐트가 묶였고, Claude가 본문에 그 불일치를 그대로 적음. 실제 API에서는 키워드에 맞는 상품이 나옴
- mock 상품 이미지 URL(`.invalid`)은 브라우저에서 로드 실패함(mock 전용)
- 없는 글 주소는 여전히 HTTP 200 + noindex(`instant = false`로도 바뀌지 않음)
- LLM 월 예산은 `api_usage`(anthropic)에 호출 수만 기록함. 비용 계산과 예산 초과 시 자동 중지는 15단계
- 워커를 여러 개 띄우려면 Postgres advisory lock이 필요함(지금은 프로세스 하나 기준)
- "검색엔진 알림"(사이트맵 ping 등)은 하지 않음. 서치어드바이저 제출은 도메인이 생긴 뒤
- 다음은 8단계(클릭 추적과 성과 리포트)

## 6단계. 독자 사이트 — 완료 (2026-11-27, 브랜치 `step-06-site`)

### 한 일
- 사이트 이름은 **캐시픽(CashPick)**. 운영자 문정일과 연락 이메일을 소개·개인정보처리방침·문의 페이지에 표시함(사용자가 제공)
- `apps/web/src/app/(site)/`
  - 홈, `/guide`와 `/guide/[slug]`, `/review`와 `/review/[slug]`, `/c/[category]`
  - `/deals`와 `/deals/[date]`: 준비 중 화면. 데이터는 7단계에서 들어옴
  - `/search`: DB 검색, noindex
  - `/about`, `/disclosure`, `/privacy`, `/contact`
  - 헤더(카테고리 드롭다운)와 푸터(대가성 문구 한 줄)
- 글 템플릿 `GuideArticle`
  - 제목 바로 아래 `DISCLOSURE_TEXT` 고정
  - 비교표와 상품 카드의 가격 옆에 "(기준일 기준, 변동될 수 있음)"
  - 상품 링크는 `ProductLink`(`/go/{linkId}?p={postId}`, `rel="sponsored nofollow"`, `target="_blank"`, Next `Link` 대신 일반 `<a>`)
  - 품절 상품은 링크 없이 "품절"로 표시
- `/go/[linkId]`(Route Handler)
  - 링크 조회 → 쿠팡 도메인 허용 목록 확인(mock 모드에서는 `mock-deeplink.invalid`만) → 클릭 기록 → 302
  - 봇과 HEAD 요청은 기록하지 않음
  - `X-Robots-Tag: noindex`, `Cache-Control: no-store`, robots.txt에서 차단
- `sitemap.xml`(발행 글과 카테고리), `robots.txt`, `rss.xml`, 메타태그(canonical, Open Graph), JSON-LD(ItemList+Product Offer KRW, FAQPage)
- 캐시: 공개 데이터는 `"use cache"` + `cacheTag("public-site")`로 캐시하고, 어드민의 저장·승인·상태 변경 액션이 `updateTag`로 바로 갱신함
- `@repo/content`
  - `public-site.ts`: 발행 글만 조회. 가격·이름·재고는 products 테이블에서 읽음
  - `outlink.ts`: 허용 도메인, referrer 정리(origin+path), 봇 판별, 클릭 기록
  - `seo.ts`: JSON-LD, RSS
  - `slug.ts`
- slug 규칙: 영문 소문자, 숫자, 하이픈, 3~80자
  - `saveDraft`는 규칙에 맞지 않으면 거부하고, `updateDraft`로 바꿀 수 있음(중복 거부)
  - `approveDraft`는 규칙에 맞지 않는 slug를 거부함. 초안 편집기에 slug 입력칸 추가
  - `draft:demo`는 `draft-<시각>` slug를 씀
- 새 환경변수 `NEXT_PUBLIC_SITE_URL`(기본 http://localhost:3000)
- 테스트: content 381, web 22, db 51, coupang 45. `test-writer`가 쓴 테스트가 먼저 실패하는 것을 확인한 뒤 구현함

### 정책 검토 지적과 수정
- 지적 1: 카테고리와 검색 페이지에서 가격을 한 번도 점검하지 않은 상품(`last_checked_at` NULL)은 기준일 없이 가격만 보임
  - 수정: 그런 상품은 목록에서 뺌. 기준일이 없는 발행 글도 독자 화면에 보이지 않게 함(`getPublishedPost`가 null 반환)
- 지적 2: 카테고리와 검색 페이지는 상품 링크가 있는데 대가성 문구가 푸터에만 있음
  - 수정: 공통 `Disclosure` 컴포넌트를 만들어 h1 바로 아래에 넣음(글 템플릿도 같은 컴포넌트 사용)
- 위 두 가지는 실패하는 테스트를 먼저 추가한 뒤 고침
- 7단계 확인 사항으로 넘긴 것
  - 03:00 가격 점검이 `products.price`를 바꿀 때 글의 `price_basis_date`를 같이 갱신할지, 글을 `needs_update`로 내릴지 정할 것
  - 워커가 바꾼 상태가 공개 캐시에 반영되게 할 것

### 완료 기준 확인
- 운영 빌드(`next build && next start`)에서 `/guide/air-fryer-guide`를 Playwright로 확인
  - 모바일(390px): 비교표는 가로 스크롤. PC(1280px)에서도 제대로 보임
  - 스크린샷 `.playwright-mcp/step06-guide-*.png`
- Lighthouse 12 SEO 점수
  - 가이드 페이지: 모바일 100, PC 100
  - 홈(모바일): 100
  - 접근성과 권장사항도 모두 100
- `/go`
  - 페이지만 열면 기록 0건. 클릭하면 302와 함께 1건이 기록됨(post_id 1, referrer는 쿼리와 # 부분이 빠진 값)
  - 봇과 HEAD 요청은 기록되지 않음. 없는 링크는 404
- `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm --filter web build` 통과

### 남은 일 / 메모
- 발행되지 않은 글이나 없는 주소는 "찾을 수 없음" 화면과 `noindex`로 응답하지만 HTTP 상태는 200임(Partial Prerender가 먼저 화면 틀을 보내기 때문)
  - 검색엔진에는 noindex로 빠짐. 진짜 404 상태가 필요하면 Next 16의 방법을 따로 찾아볼 것
- 7단계
  - 워커가 예약 글을 발행할 때 공개 캐시를 갱신해야 함. 워커는 `updateTag`를 쓸 수 없으므로 web에 보호된 revalidate 엔드포인트가 필요하거나 캐시 수명을 짧게 해야 함
  - `/deals` 골드박스 데이터 연결
- 상품 이미지는 쿠팡 API가 준 `image_url`만 씀(시드는 모두 null). 실제 이미지를 쓸 때 `next.config`의 이미지 도메인 설정과 쿠팡 정책을 확인할 것
- 도메인이 정해지면 `NEXT_PUBLIC_SITE_URL`을 바꾸고 구글·네이버 서치어드바이저에 sitemap을 제출할 것
- 다음은 7단계(워커와 스케줄러)

## 5단계. 어드민 — 완료 (2026-11-27, 브랜치 `step-05-admin`)

### 한 일
- 인증
  - Supabase Auth(이메일·비밀번호 + TOTP 인증 앱)를 쓰고, Supabase는 인증에만 씀. 데이터는 그대로 로컬 Postgres에 둠
  - `src/proxy.ts`: `/admin`에서만 동작. 세션 쿠키를 갱신하고, 세션이 없으면 로그인 화면으로 보냄
  - `requireAdmin()`: 모든 어드민 페이지와 서버 액션이 맨 처음 호출. 검증된 JWT(`getClaims`), `aal2`, `admins` 등록, 역할을 확인
  - 판정 로직은 순수 함수 `decideAccess()`로 분리하고 단위 테스트함
  - `/admin/login`(로그인), `/admin/login/mfa`(QR 등록과 코드 입력)
- 화면
  - 대시보드, 주제(승인·보류·제외, 직접 추가), 상품(가격 이력, "내가 써 봄" 표시), 검수 큐(점검 배지)
  - 초안 편집기: 대가성 문구 읽기 전용 고정, 가격은 DB 값 표시만, 비교표 "스펙 확인 필요" 강조, 내 경험 메모, 오른쪽 체크리스트
  - 발행 글(상태 필터, 비공개, 검수로 되돌리기), 프롬프트(버전 목록, 미리보기, 새 버전), 한도
  - 프롬프트와 한도는 운영자만 사용
- `@repo/content`
  - `review.ts`
    - `loadDraftForReview`, `updateDraft`
    - `approveDraft`: 서버에서 점검을 다시 하고, 통과하면 하루 상한 안의 가장 빠른 10:00 KST에 예약. 동시 승인은 advisory lock으로 하나씩 처리
    - `changePostStatus`(허용 전환표), `nextPublishSlot`
  - `admin-queries.ts`: 목록과 대시보드 집계
  - 5번째 점검 `price_basis`: 기준일이 7일보다 오래됐거나 품절 상품이 있으면 실패
  - `FIXED_PROMPT_RULES`: 프롬프트 버전과 관계없이 시스템 프롬프트 끝에 항상 붙는 DB 전용 규칙
- `@repo/db`
  - `settings` 테이블(한 행, CHECK 제약), `posts.editor_notes`, `reviewed_by`, `reviewed_at`(마이그레이션 `0002`)
  - `getSettings`/`updateSettings`(범위 검증), `findAdminByEmail`/`upsertAdmin`/`markAdminMfa`
  - `pnpm admin:add <email> [operator|editor]`
  - 시드: 글 본문을 `GuideDraft` 형식으로 바꿈(검수 대기 글에는 일부러 틀린 가격), settings 기본 행 추가, admins는 지우지 않음
- `docs/plan.md` 수정: 데이터 모델(settings, posts 컬럼), 승인 규칙, 내부 API는 서버 액션으로 처리
- 테스트: db 51, content 209, web 13, coupang 45. 이번에는 `test-writer`가 쓴 테스트가 먼저 실패하는 것을 확인한 뒤 구현함

### 고친 기존 문제
- web이 루트 `.env.local`을 실제로는 읽지 못하고 있었음. `@next/env`의 `loadEnvConfig`는 이미 불러온 결과를 캐시해서 두 번째 호출이 아무것도 하지 않았고, `forceReload`를 켜면 Next 내부 환경변수가 지워져 Turbopack이 죽음(0xc0000142)
  - `next.config.ts`에서 `process.loadEnvFile`로 바꿈(없는 키만 추가)
- Supabase URL을 Data API 화면에서 복사하면 `/rest/v1/`이 붙어 인증이 404가 됨. 코드에서 origin만 쓰게 함
- Supabase 클라이언트가 시계를 읽어 프리렌더 중 `Date.now()` 오류가 났음. `createSupabaseServerClient`에 `await connection()` 추가

### 정책 검토
- 위반 없음
- 지적 반영: 운영자가 제약 문장을 지운 프롬프트를 저장해도 고정 규칙(`FIXED_PROMPT_RULES`)이 항상 붙게 함

### 완료 기준 확인
- 로그아웃 상태에서 `/admin`, `/admin/drafts/3`, `/admin/settings/limits`에 접근하면 307로 `/admin/login`으로 이동함(curl, Playwright)
- 운영자가 로그인하고 TOTP를 등록한 뒤 승인
  - "무선 이어폰" 초안: `scheduled`, 2026-11-28 10:00 KST, `reviewed_by`와 `reviewed_at` 기록
  - "동계 캠핑" 글(틀린 가격): 숫자 점검 실패로 승인 버튼이 잠기고 `in_review` 유지
- `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm --filter web build` 통과

### 남은 일 / 메모
- 7단계
  - 워커가 `settings.coupang_hourly_limit`을 읽게 연결할 것. 클라이언트 안의 30 상한은 유지하고, 환경변수와 DB 값 중 작은 쪽을 씀(지금은 환경변수만 적용)
  - 상품 수집, 재생성 버튼(지금 비활성) 연결
  - 예약 글을 발행하는 작업
  - 편집자 메모를 LLM 입력으로 넘기면 메모의 숫자가 본문으로 옮겨질 수 있음(숫자 점검은 메모 숫자를 허용)
- 이번에 만들지 않은 어드민 화면: 발행 캘린더, 성과 리포트, 링크 성과, 작업 로그(`/admin/jobs`, 7단계), 연동, 계정 관리
- 서버 액션의 인증은 `decideAccess` 단위 테스트와 코드 검토로 확인함. 로그인하지 않은 상태로 서버 액션을 직접 호출하는 E2E 테스트는 없음
- 인증 앱을 잃어버리면 Supabase 대시보드에서 해당 사용자의 MFA 요소를 지우고 다시 등록해야 함(복구 코드 기능 없음)
- 초안 slug 영문 규칙은 6단계 전에 정할 것
- 다음은 6단계(독자 사이트)

## 4단계. 초안 생성과 자동 점검 — 완료 (2026-11-27, 브랜치 `step-04-content`)

### 한 일
- `packages/content`
  - `draft-schema.ts`: 초안 구조화 출력 스키마(zod strict). 제목, 요약, 고르는 기준, 상품별 장단점·추천 대상, 비교표, FAQ. **가격 필드가 없음**(가격·기준일은 화면에서 DB 값으로 넣음)
  - `llm.ts`: `LlmClient` 인터페이스와 `createAnthropicLlm()`(구조화 출력, 기본 `claude-sonnet-5-5`, 거절·잘림 오류 처리)
  - `generate-draft.ts`: DB 사실만 담은 사용자 메시지, 출력 검증(없는·빠진·중복 상품, 가격 키 거부)
  - `render.ts`: 점검용 본문. 맨 위에 `DISCLOSURE_TEXT` 고정, 가격 옆에 "YYYY-MM-DD 기준, 변동될 수 있음"
  - `checks/`: 대가성 문구, 금지어, 숫자와 DB 값 일치, 기존 글과의 유사도(문자 3-gram 자카드, 0.5 이상 실패). `runChecks()`가 체크리스트 결과를 돌려줌
  - `db.ts`: 활성 프롬프트 조회, 새 프롬프트 버전(이전 버전 보관, 활성 1개), 초안 입력 불러오기, 초안 저장(항상 `draft`)
  - `prompts/guide.v1.md`: 실제 가이드 프롬프트. 시드가 이 파일을 guide v1로 넣음
  - `scripts/draft-demo.ts`(`pnpm --filter @repo/content draft:demo`): 완료 기준 확인용. localhost DB에서만 실행
- 새 환경변수 `ANTHROPIC_MODEL`(비우면 Sonnet 5.5)
- 루트 devDependency `@opentelemetry/api`: Anthropic SDK가 이 패키지를 끌어와 drizzle-orm이 두 벌 설치되면서 패키지 사이 DB 타입이 맞지 않던 문제 해결
- `apps/web`은 `createAnthropicLlm`, `generateDraft`를 import할 수 없음(eslint). LLM 호출은 워커만
- 테스트 108개(content): 스키마, 렌더링, 생성 검증, 점검 4종, PGlite DB 함수, 완료 기준 시나리오(가짜 LLM)

### 정책 검토 지적과 수정
- 지적: 가격 기준일을 "오늘"로 정하면 실제 가격 점검일과 다른 날짜가 표시됨
  - 수정: 고른 상품들의 `last_checked_at` 중 가장 오래된 날(KST)을 기준일로 씀. 가격을 한 번도 점검하지 않은 상품은 초안에서 뺌
- 숫자 점검 보강
  - 1~상품 수의 숫자는 "N가지, N위, N번째, N선, N개, N종"일 때만 허용("2년 무상 AS", "3배"는 실패)
  - "4만9천원" 같은 혼합 금액 인식, "삼만 원"·"만원대" 같은 한글 금액은 항상 실패
- "쿠팡 파트너스", "수수료를 제공"을 금지어에 추가(LLM이 대가성 문구를 바꿔 쓰지 못하게)

### 완료 기준 확인
- Docker DB에서 migrate, seed 후 `draft:demo` 실행. 주제 "무선 이어폰 고르는 법", 상품 5개, Sonnet 5.5 1회 호출
  - 생성된 초안: 4가지 점검 모두 통과. `posts.id=4`, status `draft`, 기준일 2026-11-25, `llm_model`과 `prompt_version` 기록
  - 틀린 가격 주입(DB 59,000원 → 본문 49,000원): 숫자 점검이 "금액 49,000원이 DB 가격과 맞지 않습니다"로 실패
- `pnpm test`(content 108, coupang 45, db 15), `pnpm typecheck`, `pnpm lint` 통과

### 남은 일 / 메모
- 숫자 없는 스펙 주장("저소음", "스테인리스 내솥")은 자동으로 못 잡음. 프롬프트 제한과 사람 검수에 맡김. 비교표 칸을 검수 화면에서 눈에 띄게 보여 줄 것(5단계)
- 편집자 메모(`notes`)의 숫자는 허용 목록에 들어감. 5단계 편집기에서 메모 작성자와 출처를 분명히 할 것
- 대가성 문구 점검은 렌더링 결과를 보므로 지금은 항상 통과함. 실제 고정 표시와 편집 불가는 5단계 편집기, 6단계 글 템플릿에서 확인
- review, deal 프롬프트는 아직 임시 문구. 해당 글 유형을 만들 때 작성
- 초안 slug가 한글(`무선-이어폰-draft-...`)임. 6단계 전에 slug 규칙(영문) 정할 것
- 시드의 "디지털" 카테고리는 이어폰, 보조배터리, 키보드 등이 섞여 있어 초안 제목이 "무선 이어폰 … PC 주변기기"로 나옴. 실제 상품 수집(7단계)에서는 주제 키워드로 상품을 고를 것
- 초안 생성 작업(재시도, `jobs` 기록, LLM 월 예산)은 7단계 워커에서 연결
- 다음은 5단계(어드민)

## 3단계. 쿠팡 클라이언트 — 완료 (2026-11-26, 브랜치 `step-03-coupang`)

### 한 일
- `packages/coupang`: `CoupangClient`(search, bestCategories, goldbox, deeplink, reports)
  - CEA HMAC-SHA256 서명(`sign.ts`)
  - `api_usage` 기반 최근 1시간 한도(`rate-limit.ts`)
  - 캐시(`api_cache`), 실제 HTTP 전송과 mock 전송(`transport.ts`), zod 응답 검증(`schemas.ts`)
  - 환경변수로 클라이언트를 만드는 함수(`factory.ts`)
- `fixtures/coupang/`: 검색, 카테고리 베스트, 골드박스, 리포트 3종, 오류 응답. 이미지와 링크는 `.invalid` 가짜 도메인
- `@repo/db`: `api_cache` 테이블과 마이그레이션 `0001` 추가. 시드가 `api_cache`도 비움
- 새 환경변수 `COUPANG_MAX_WAIT_MS`(기본 1시간)
- 테스트 37개(coupang)
  - 서명: openssl로 따로 계산한 값과 비교
  - 한도: 대기, 어느 1시간에도 상한 이하, 분당 50회, 대기 시간 초과 시 미루기
  - 캐시: 24시간 보관과 만료, 리포트는 캐시 안 함
  - 사용량 기록, rCode·HTTP·형식 오류, 동시 호출 직렬화
  - mock 모드에서 네트워크 미사용, 실제 모드에서 키와 Sub ID 필수
  - DB 저장소(PGlite)

### 기획서와 다르게 한 것 (승인받음)
- 토큰 버킷 대신 `api_usage` 기반 최근 1시간 호출 수. 재시작해도 한도가 유지되고, 어느 1시간을 봐도 상한 이하
- `api_cache` 테이블 추가, zod 사용

### 정책 검토 지적과 수정
- 지적: 공개된 함수에 가짜 시계나 메모리 저장소를 넣으면 실제 모드에서도 한도, `api_usage` 기록, 캐시를 우회할 수 있음
- 수정 내용
  - 패키지 공개 API를 `createCoupangClientWithDb`와 오류·타입만으로 축소
  - 실제 모드에서는 DB 저장소와 실제 시계만 허용
  - `api_usage.provider`는 mock 여부에서 자동으로 정하고 바깥에서 넣을 수 없게 함
  - `COUPANG_HOURLY_LIMIT` 상한 30
  - `apps/web`에서 `@repo/coupang` import를 금지하는 eslint 규칙 추가
  - 비밀값 누출 테스트 보강
- 재검토 지적과 수정
  - 실제 모드에서 db가 진짜 Drizzle Postgres DB인지 확인(가짜 객체 거부)
  - `CACHE_TTL_MS` 고정(`Object.freeze`)
  - `api_usage` 기록을 전송 전으로 옮김(기록 실패 시 전송 안 함)
  - 클라이언트 내부 필드를 `#private`으로 변경

### 완료 기준 확인
- 테스트 통과(전체: coupang 45, db 15, content 6)
- Docker DB, mock 모드에서 상한 2에 최근 1시간 호출 2건을 넣어 둔 상태로 호출: 3번째 호출이 오류 없이 5.0초 기다린 뒤 성공했고 `api_usage`에 기록됨

### 남은 일 / 메모
- 최종 승인 후: 엔드포인트 경로, 응답 필드, 호출 한도를 공식 문서와 실제 호출 1회로 확인하고 `schemas.ts`와 fixture를 맞출 것
- 한도 확인과 기록의 직렬화는 한 프로세스 안에서만 보장됨. 7단계에서 쿠팡 작업 큐는 동시 실행 1개로 두고, 워커를 여러 개 띄울 경우 Postgres advisory lock을 추가할 것
- `api_usage.status`는 이제 `sent`만 기록함(응답 결과는 오류와 `jobs` 테이블로 확인). 7단계에서 작업 오류를 `jobs`에 남길 때 요청 헤더(Authorization)가 들어가지 않는지 확인할 것
- `RateLimitDeferredError`를 받으면 `retryAt`으로 다시 예약하는 처리는 7단계 워커에서 구현
- 다음은 4단계(초안 생성과 자동 점검)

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
