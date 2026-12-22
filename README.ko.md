# Morning Tech Briefing 📡

**한국어** · [English](README.md)

매일 **아침 8시 무렵(KST)**에 AI · XR · 우주 · 로봇 분야 글로벌 주요 뉴스 10개를 수집해 이메일로 발송합니다. 웹앱과 동일한 카드 디자인의 HTML 메일을 받아볼 수 있습니다.

- ⏰ **GitHub Actions**로 매일 자동 실행 (PC 안 켜져 있어도 작동). 정시 발송은 외부 예약 서비스가 07:40에 실행을 깨우고(아래 ⏰ 절), GitHub 예약(00:23~07:23 KST 한 시간마다)은 백업. 먼저 시작한 실행이 07:50까지 기다렸다가 발송
- 🤖 **Claude Sonnet 5.5 + 웹 검색**으로 당일 뉴스 후보를 최대 20개 수집하고, 기사 주소는 검색 결과와 대조해 확인 (Claude가 막히면 **Gemini 3.6 Flash**로 자동 전환)
- 🧪 **TypeSafe(Jev) 판정**으로 전날 재탕·같은 날 중복·일반론·주제 이탈을 걸러 10개 선별 (선택, 하루 약 0.01달러)
- 📧 **Resend**로 HTML 이메일 발송 (무료 월 3,000통)
- 🎨 웹 카드 디자인 그대로 재현
- 💸 **API 비용 자동 표시**: 메일 하단과 Actions 실행 요약에 이번 실행·이번 달 누적·월 환산 비용. 월 환산이 기준(기본 $50)을 넘으면 경고 (Sonnet 5.5 기준 월 약 $35)

---

## 🚀 셋업 (약 15분)

순서대로 따라하면 됩니다. **Claude Code**를 쓰면 3~6단계를 자동으로 처리할 수 있습니다 (맨 아래 참고).

### 1단계 · API 키 발급

**① Anthropic(Claude) API 키** — 뉴스 수집용 (유료, 크레딧 필요)
1. https://platform.claude.com 로그인
2. (권장) **Settings → Workspaces**에서 이 브리핑 전용 워크스페이스를 만들고 **월 지출 한도**를 겁니다. 기본(Default) 워크스페이스에는 한도를 걸 수 없습니다
3. **Settings → API keys → Create key**에서 그 워크스페이스로 범위를 정한 키를 발급 (`sk-ant-...`). 워크스페이스를 정하지 않은 개인 키는 요청마다 워크스페이스 ID가 필요합니다 (3단계 `ANTHROPIC_WORKSPACE_ID`)

**② Gemini API 키** (선택, 권장) — Claude가 막힐 때 쓰는 백업
1. https://aistudio.google.com/apikey 접속 (Google 계정으로 로그인)
2. "Create API Key" 클릭 → 키 복사 (`AIzaSy...`)
3. 백업 모델 `gemini-3.6-flash`는 **유료 등급(결제 등록)**이 필요합니다. 이 저장소에 쓰인 키의 무료 등급은 3.x 모델 할당량이 0이었습니다

**③ Resend API 키** (이메일 발송용)
1. https://resend.com 가입 (GitHub 계정으로 가능)
2. https://resend.com/api-keys → "Create API Key" → 키 복사 (`re_...`)
3. **도메인 없이 바로 사용 가능**: 발신 주소 `onboarding@resend.dev` 기본 제공
   - 단, 이 경우 **본인이 가입한 이메일로만** 발송 가능 (수신 주소 `TO_EMAIL`이 Resend 가입 이메일이어야 함)
   - 다른 주소로 보내려면 도메인 인증 필요 (선택, README 하단 참고)

### 2단계 · GitHub 저장소 생성

1. https://github.com/new 에서 새 저장소 생성 (예: `morning-tech-briefing`, **Private 권장**)
2. 이 폴더의 모든 파일을 저장소에 푸시:

```bash
cd morning-tech-briefing
git init
git add .
git commit -m "Initial commit: Morning Tech Briefing Mailer"
git branch -M main
git remote add origin https://github.com/<본인계정>/morning-tech-briefing.git
git push -u origin main
```

### 3단계 · GitHub Secrets 등록

저장소 페이지에서 **Settings → Secrets and variables → Actions → "New repository secret"**

`ANTHROPIC_API_KEY`·`RESEND_API_KEY`·`TO_EMAIL`·`FROM_EMAIL`은 필수, 나머지는 선택:

| Name | Value |
|------|-------|
| `ANTHROPIC_API_KEY` | `sk-ant-...` (1단계 ①) |
| `GEMINI_API_KEY` | (선택, 권장) `AIzaSy...` (1단계 ②). 없으면 Claude가 막히는 날 백업 없이 실패 |
| `RESEND_API_KEY` | `re_...` (1단계 ③) |
| `TO_EMAIL` | 수신 이메일 (필수 — 코드에 기본값 없음) |
| `FROM_EMAIL` | `Morning Tech Briefing <onboarding@resend.dev>` |
| `TYPESAFE_API_KEY` | (선택) `ts_...` — [TypeSafe](https://typesafe.ai) 키. 있으면 Jev 판정·선별이 켜짐 (아래 🧪 절 참고) |
| `READER_PROFILE` | (선택) 관련도 판정용 독자 프로필. JSON 한 줄, 예: `{"role":"...","strong_interests":["..."],"weak_interests":["..."]}`. 개인정보라 Secret으로 등록. 없으면 일반 프로필 |
| `OP_SERVICE_ACCOUNT_TOKEN` | (선택) 1Password 서비스 계정 토큰. 있으면 위 API 키 Secret에 키 대신 1Password 비밀 참조(`op://…`)를 넣을 수 있음 (아래 🔐 절 참고) |

> **공개 저장소로 전환해도 Secrets는 노출되지 않습니다.** Secrets는 저장소 파일이 아니라 GitHub가 암호화해
> 보관하는 값이며, 워크플로우 실행 시에만 주입되고 로그에서는 `***`로 가려집니다. 단, 공개 저장소는
> **Actions 로그와 아티팩트(판정 리포트)가 누구에게나 보이므로** 뉴스 헤드라인·링크는 공개됩니다.
> 수신 이메일과 독자 프로필은 코드에 두지 않고 Secrets(`TO_EMAIL`, `READER_PROFILE`)에서만 읽습니다.

> (선택) **Variables** 탭에서 바꿀 수 있는 값
> - `MODEL` — 수집 모델. 등록하지 않으면 `claude-sonnet-5-5`. 비용을 줄이려면 `claude-haiku-5-5`, Gemini로 돌아가려면 `gemini-3.6-flash`
> - `FALLBACK_MODEL` — 기본 모델이 막히거나 Claude가 환각 의심 결과만 거듭 낼 때 쓰는 백업. 비워 두면 Claude 기본일 때 `gemini-3.6-flash`, Gemini 기본일 때 `gemini-3.5-flash-lite`. `MODEL`과 같게 두면 폴백 비활성
> - `NEWS_EFFORT`(기본 `medium`), `NEWS_MAX_SEARCHES`(기본 25) — Claude의 생각 깊이와 1회 웹 검색 한도 (검색 1회 $0.01)
> - `NEWS_TOPUP_SEARCHES`(기본 24) — 선별 뒤 모자란 분야만 더 찾는 보충 요청의 검색 한도. 모자란 분야마다 6회씩, 합쳐서 이 횟수까지 씁니다. 0이면 보충 안 함
> - `NEWS_SEARCH_TOOL`(기본 `web_search_20250305`) — Claude 웹 검색 도구 버전
> - `COST_ALERT_USD`(기본 50) — 월 환산 API 비용이 이 금액(USD)을 넘으면 메일 상단과 Actions에 경고
> - `ANTHROPIC_WORKSPACE_ID` — 워크스페이스를 정하지 않은 개인 키를 쓸 때만 (`wrkspc_...`)
> - `SEND_AT`(기본 `07:50`) — 발송 시각(KST, `HH:MM`). 예약 실행은 이 시각까지 기다렸다가 보냅니다
> - `REPEAT_THRESHOLD`(기본 0.6) — 재탕 제거 기준. Jev가 "이전 브리핑에서 이미 다룬 사건"이라고 본 확률이 이 값 이상이면 뺍니다. 재탕이 새어 나오면 낮추고, 새 소식까지 빠지면 올립니다
>
> ⚠️ `gemini-2.5-flash`와 `gemini-2.5-flash-lite`는 Google 공지 기준 **2026-10-16**에 Gemini API에서 종료될 예정입니다 (2.5 Flash의 후속으로 `gemini-3.6-flash`가 안내됨). 그 전에 `MODEL`을 지원되는 모델로 옮기세요.

### 4단계 · 테스트 실행

1. 저장소의 **Actions** 탭 클릭
2. 좌측 "Daily Morning Tech Briefing" 워크플로 선택
3. 우측 **"Run workflow"** 버튼 클릭 → 실행 (`skip_email`을 체크하면 메일 없이 로그만 확인)
4. 1~2분 후 로그 확인, `TO_EMAIL` 메일함 확인

✅ 메일이 도착하면 완료! 이후 **매일 아침 07:50 KST 무렵 자동 발송**됩니다 (자정부터 한 시간마다 걸어 둔 예약 중 먼저 시작한 실행이 그 시각까지 기다렸다가 발송).

---

## ⚙️ 동작 방식

```
매일 07:40 KST 외부 예약 서비스가 GitHub API로 실행 요청 (as_scheduled=true, 정시 발송 담당)
매일 00:23 ~ 07:23 KST 한 시간마다 GitHub 예약 (UTC 15:23~22:23, 백업. 12시간 넘게 늦는 날도 있음)
        │   먼저 시작한 실행이 07:50 KST(SEND_AT)까지 기다렸다가 보내고,
        │   나머지는 오늘 이력을 보고 API 호출 없이 끝남 (발송 시각보다 3시간 넘게 일찍 시작한 실행은 바로 끝남)
        ▼
GitHub Actions 자동 트리거 (.github/workflows/daily.yml)
        │
        ▼
src/index.mjs 실행  (주제·카테고리·색상은 briefing.config.json에서 읽음)
        │
        ├─ fetch-news.mjs   → Claude Sonnet 5.5 + 웹 검색으로 후보 최대 20개 수집 (claude-news.mjs)
        │                     + 기사 주소를 검색 결과와 대조·검증 (환각 배치 가드), 실패하면 Gemini 백업
        ├─ judge.mjs        → TypeSafe(Jev)로 재탕·중복·일반론·주제 이탈·관련도·카테고리 판정
        ├─ select.mjs       → 재탕·중복·일반론·주제 이탈 제거 후 카테고리 배분대로 10개 선별
        ├─ email-template.mjs → 웹 카드 디자인 HTML 생성 (하단에 수집 모델·API 비용)
        ├─ send-email.mjs   → Resend로 TO_EMAIL 주소에 발송
        └─ cost.mjs         → API 사용량으로 비용 추정, .briefing-state/costs.json에 누적
```

### 🔗 뉴스 링크 처리

**Claude(기본)** — 웹 검색 결과에 발행처의 실제 기사 주소와 `page_age`(페이지 갱신 시점)가 그대로 옵니다. 모델이 항목마다 쓴 `URL:`을 검색 결과 목록과 대조해서:

1. 검색 결과에 있으면 그대로 사용. 검색 엔진이 방금 가져온 페이지라 접속 확인은 생략합니다 (봇을 막는 언론사가 많아 Actions에서 확인하면 멀쩡한 기사도 403으로 떨어짐)
2. 없으면 그 항목 요약에 붙은 인용(citation)의 주소로 대체
3. 둘 다 없으면 지어낸 주소일 수 있어 직접 접속을 확인하고, 실패하면 아래의 검색 대체 링크

2026-10-08 실측(Sonnet 5.5, 3회): 16~18건 모두 검색 결과로 확인된 주소였고, 그중 0~3건은 요약·목록 페이지라 검색 대체 링크가 됐습니다. 프롬프트에서 처음 보도한 언론사·공식 발표를 우선하라고 한 뒤로는 18건 모두 기사 링크였습니다.

**게시 시점** — 최근 24시간 기사를 우선하고 모자라면 48시간까지 받습니다. 일·월요일 아침(KST)의 48시간에는 미국·유럽의 평일이 거의 들어가지 않아 72시간까지 받습니다. 2026-11-21~12-22에 본 요청이 모은 건수는 화~금 평균 15건, 일·월 평균 10건이었습니다.

**분야 보충** — 한 번에 모이는 건수는 날마다 6~20건으로 들쭉날쭉하고, 재탕·중복을 빼면 더 줄어듭니다. 그래서 **선별을 마친 뒤** 카테고리 배분보다 모자란 분야가 있으면 그 분야만 짧은 새 요청으로 더 찾고(분야마다 검색 6회, 게시 시점은 본 요청보다 하루 더, 이미 모은 후보 목록을 주어 중복 제외), 판정과 선별을 한 번 더 합니다. 그 결과가 처음보다 줄면 처음 선별을 그대로 씁니다. 예전에는 재탕을 빼기 전에 보충할지 정하고 검색도 분야 수와 상관없이 10회였는데, 2026-11-21~12-22 발송 32일 중 10일이 건수나 분야가 모자란 채 나갔습니다 (12-07은 재탕 5건이 빠져 8건, XR·우주 0건). 첫 대화를 이어서 보충하면 앞의 검색 결과가 캐시에 다시 쓰여 1회 $1.70이었고, 새 요청으로는 $1.16이었습니다.

**최근 발송분 피하기** — 수집 요청(Claude 본 요청·분야 보충, Gemini 백업)에 최근 7번의 발송 헤드라인(약 70건)을 함께 넣고, 같은 사건은 다시 고르지 말되 그 뒤의 새 전개(발사 예정 → 발사, 협상 → 계약 체결 등)는 넣으라고 지시합니다. 2026-11-08에는 후보 19건 중 9건이 재탕으로 빠져 남는 후보가 0건이었습니다. 처음에는 3번치만 넣었는데, 2026-11-21~12-22에 재탕으로 빠진 43건 중 21건이 4~7번 전에 보낸 기사와 겹쳐 7번으로 늘렸습니다. 최종 재탕 판정은 여전히 Jev가 14일치 이력과 비교해 합니다. 로그: `[fetch-news] 최근 발송 70건(12-15·…·12-21)과 같은 사건은 빼도록 요청`.

**Gemini(백업)** — Gemini가 주는 원문 URL은 Google 그라운딩 리다이렉트(시간이 지나면 만료→404)이거나
모델이 만든 가짜 주소일 수 있습니다. 그래서 `fetch-news.mjs`는 **수집 시점에**:

1. 잘린 리다이렉트 URL을 `groundingChunks`의 정식 URL과 매칭해 복원
2. 발행처의 **실제 기사 URL**로 변환 (만료 없는 영구 링크)
3. 톱페이지·섹션·영상 페이지·죽은 링크면 기사마다 모델이 함께 준 **원문 키워드 3~4개로 Google 검색 뉴스 탭 링크**를 붙이고, 버튼 문구를 "🔗 원문 보기" 대신 "🔎 관련 기사 검색"으로 표시

→ 대부분의 카드는 기사 본문으로 바로 연결되고, 메일의 링크는 모두 살아있는 링크입니다. 예전 대체 링크는 한국어 헤드라인 전체로 Google 뉴스를 검색했습니다. 2026-10-05 점검에서 최근 10일간 보낸 9건 중 4건이 결과 0건이었는데, 헤드라인이 영어 기사를 모델이 한국어로 옮겨 쓴 문장이기 때문입니다. 같은 사건을 키워드로 찾으면 44건이 나왔습니다. 모바일에서는 "콘텐츠를 찾을 수 없습니다"로 끝나기도 했습니다 (안드로이드는 news.google.com 링크를 Google 뉴스 앱이 열도록 등록돼 있음).

대체 링크마다 Actions 로그의 `[link]` 블록에 사유(출처 연결 안 됨 / 출처 주소 확인 실패 / 기사 주소 아님 / 직접 URL 접속 실패), 기사로 인정하지 못한 주소, 사용한 검색어가 남습니다.

### 🛡 그라운딩 누락(환각 배치) 가드

모델이 503 등으로 재시도된 뒤 성공할 때, 드물게 **웹 검색 없이 모델 기억만으로**
뉴스를 지어내는 경우가 있습니다 (실제 사례: 2026-09-17, "제미니 울트라 2.0 공개 임박" 등
존재하지 않는 뉴스 10건이 그대로 발송됨). 이런 배치는 URL도 전부 가짜라서 위 링크 검증에서
거의 살아남지 못합니다. 그래서 `fetch-news.mjs`는 **시도마다 링크 검증 결과를 집계**해:

- 실제 기사 URL로 확정된 링크가 `MIN_GROUNDED_LINKS`개 미만이면 → 환각 배치로 보고 **재수집**. 기본값은 요청 건수에 비례해 **30%, 최소 3건** (10건 요청 → 3, 후보 20건 → 6). 정상일은 20건 중 12~16건, 환각일은 2~3건이 살아남음
- 기사가 적은 날을 환각으로 잘못 보지 않게, Claude 수집은 항목의 **80% 이상이 검색 결과에 나온 기사 주소**면 위 개수에 못 미쳐도 통과시키고 모자란 건수는 분야 보충에 맡김 (2026-11-21~12-22 발송 32일에 이 비율은 89~100%). 5건 미만이면 그래도 재수집
- 기본 모델이 **검색 출처를 0개** 돌려주면(Gemini는 그라운딩 chunk, Claude는 검색 결과) 웹 검색이 실행되지 않은 것이므로 링크 개수와 무관하게 재수집 (2026-09-25에는 가짜 URL 3개가 우연히 살아 있어 개수 기준만으로는 통과했음). 분야 보충에서 그러면 그 기사들만 버림
- 최대 6회 시도(1회 약 $0.9인 Claude는 품질 때문에 다시 모으는 것이 2회까지) 중 가장 나은 결과를 채택: 환각 의심이 없는 결과 → 웹 검색을 한 결과 → 실제 링크가 많은 결과 순. Claude가 환각 의심 결과만 내면 그대로 보내기 전에 백업 모델을 써 보고, 모두 실패해도 발송 누락보다는 낫다고 보고 발송. 실을 기사가 한 건도 없으면 빈 메일을 보내지 않고 실패로 끝내, 그날의 다음 예약 실행이 다시 시도
- 시작한 지 15분이 지나면 보낼 기사가 있는 한 재수집과 보충을 멈추고 발송 (작업 제한 시간이 25분)
- Actions 로그에 시도별 `항목 수 / 검색 출처 수 / 실제 기사 링크 수 / 검색 폴백 수`를 남기고,
  각 뉴스 옆에 `⚠️검색폴백` 표시를 붙여 며칠치 로그로 기준값을 조정할 수 있게 함
- **게시일 확인 (Gemini)**: Gemini 그라운딩 결과에는 게시 시점이 없어 2년 전 기사가 섞인 적이 있습니다 (2026-11-03 검증 실행: ChatGPT Search 출시, 클로드 3.5 소넷 컴퓨터 유즈 등 2024년 기사). 그래서 Gemini로 모은 항목은 기사 페이지의 게시일 메타데이터 → 주소 속 날짜(`/2024/10/31/`) → 모델이 적은 게시일 순으로 날짜를 정해 **72시간보다 오래된 기사를 뺍니다**. 날짜를 알 수 없는 항목은 남깁니다. 로그의 `[date] 게시일 확인: 페이지 · 주소 · 모델 · 모름 → N건 제외` 줄과 제외 목록으로 확인할 수 있고, 많이 빠지면 위 기준에 걸려 재수집됩니다. Claude는 검색 결과의 게시 시점을 보고 고르므로 이 확인을 거치지 않습니다

기준값은 Variables 탭의 `MIN_GROUNDED_LINKS`에 절대 개수로 지정(0이면 가드 비활성화, 비워 두면 기본값).
정상일 때 보통 몇 개가 살아남는지 로그로 확인한 뒤, 그 절반 아래로 두는 것을 권장합니다.

### 🧪 TypeSafe(Jev) 판정과 선별 — 재탕·중복·일반론·주제 이탈은 빼고, 순서는 아직 그대로

코드로는 못 하는 **의미 판단**을 [TypeSafe](https://typesafe.ai)의 System One 모델 Jev에 묻습니다.
Jev는 텍스트를 생성하지 않고 정해진 형식의 판단(예/아니오 확률, 등급, 선택)만 돌려주는 모델입니다.

| 판정 | 방식 | 지금 쓰임 |
|---|---|---|
| 전날 재탕 | 최근 14일 헤드라인 대비 "이미 나온 사건인가" (Noul) | **선별에 적용**: 확률 ≥ 0.6이면 제외 (`REPEAT_THRESHOLD`) |
| 같은 날 중복 | 후보 쌍마다 "같은 사건인가" (Noul) | **선별에 적용**: 확률 ≥ 0.7이면 뒤쪽 하나 제외 |
| 일반론 | "구체적 사건(발표·계약·출시·사고·보고서)이 있는 기사인가" (Noul) | **선별에 적용**: 사건 확률 ≤ 0.3이면 제외 |
| 주제 이탈 | 카테고리 선택지에 "해당 없음"을 두고 그 확률을 봄 (Choice) | **선별에 적용**: 해당 없음 ≥ 0.7이면 제외 |
| 독자 관련도 | `READER_PROFILE`의 역할·관심사 기준 0~3 등급 (Score) | 기록만 (제안 순서를 로그에 남김) |
| 카테고리 재분류 | 설정 파일의 카테고리 중 택1 (Choice) | 기록만 |

**선별 흐름**: 수집 모델에 목표의 2배(`briefing.config.json`의 `candidates`, 기본 20)를 요청 (최근 7번의 발송분과 같은 사건은 빼도록) → Jev 판정 →
주제 이탈·일반론·재탕·중복 제거 → 설정의 카테고리 배분(예: AI 3, XR 2, 우주 2, 로봇 3)대로 채움 → 남은 자리는 순서대로 채움 →
그래도 배분보다 모자란 분야가 있으면 그 분야만 더 찾아 판정·선별을 한 번 더 함 (위의 분야 보충).
순서는 수집 모델이 매긴 중요도 순을 유지합니다. 관련도 정렬은 독자가 채점해 확인한 뒤 켤 예정입니다.

근거 (87일치 백테스트, 2026-06-22 ~ 09-19, 852건):

| 판정 | 표시율 | 확인 내용 |
|---|---|---|
| 전날 재탕 | 10.0% | 같은 사건이 최대 6일 반복(중국산 로봇 수입 금지 7/29~8/7). 손으로 확인한 9건 중 5건 감지, 놓친 4건은 절반이 "새 전개"라 규칙상 재탕이 아님 |
| 같은 날 중복 | 5쌍 | 글자까지 같은 헤드라인이 한 메일에 두 번 실린 날 2회 포함 |
| 일반론 | 14.3% | 시장 규모 전망·트렌드 해설·칼럼이 대부분 |
| 주제 이탈 | 0.4% | 메모리 반도체 로드맵, M&A 전망, 농업 칼럼 |

재탕 확률은 양극화되어 있습니다(75%가 0.2 미만, 8%가 0.8 이상). 처음 기준은 0.7이었으나, 2026-11-07 백테스트에서
운영 판정이 남은 발송 475건을 보니 0.6~0.7 구간 16건 중 15건이 실제 재탕(전날 머리기사가 다음 날 다시 실린 경우 등)이었고
0.5~0.6 구간 12건은 절반이 "발사 임박 → 발사" 같은 새 전개여서 기준을 0.6으로 낮췄습니다. 0.3~0.6 회색지대는
제거하지 않습니다. 사건성 확률도 0.3 이하 14%, 0.7 이상 64%로 갈려 있어 0.3은 확실한 일반론만 걸러냅니다.
재탕과 일반론을 합치면 후보의 약 4분의 1이 빠질 수 있어 20건 과수집이 필요합니다.

동작 조건과 산출물:

- Secrets에 `TYPESAFE_API_KEY`가 있을 때만 판정. 없거나 실패하면 **재탕·중복을 거르지 않고 카테고리 배분만
  맞춰** 보내므로 메일은 끊기지 않음
- Variables에 `JEV_SELECT=shadow`를 두면 판정만 기록하고 메일은 수집 결과 그대로 (요청 건수도 목표와 같아지고, 분야 보충을 하지 않아 10건보다 적게 나갈 수 있음)
- 판정 한 번에 요청 41회(중복 1 + 후보별 2×20, 분야를 보충한 날은 두 번 판정), 입력 약 22만 토큰 → 공개 단가 기준 약 0.01달러
- Actions 로그: `(c01)…` 후보 목록 → `[shadow]` 항목별 판정 → `[select]` 제거 사유 → `📬 발송 목록`.
  `out/judge-YYYY-MM-DD.json`(판정 + 선별 근거)이 아티팩트 `shadow-report-*`로 90일 보관
- 발송한 헤드라인 이력은 `.briefing-state/history.json`에 두고 Actions 캐시로 하루 단위로 이어 받음
  (저장소에 커밋하지 않음). 제거된 후보는 이력에 넣지 않음
- 제거 기준 확률은 `DUP_THRESHOLD` (기본 0.7), `REPEAT_THRESHOLD` (기본 0.6, Variables로 조정), `GENERIC_THRESHOLD` (기본 0.3, 이하면 일반론),
  `OFFTOPIC_THRESHOLD` (기본 0.7, 이상이면 주제 이탈). 0~1 사이 숫자가 아니면 Actions에 경고를 남기고 기본값을 씁니다

**테스트**: Actions 탭 → Run workflow → `skip_email` 체크 → 메일 없이 수집·판정·선별 로그만 확인.
이 모드에서는 이력도 갱신하지 않습니다.

**한꺼번에 시험하기 (백테스트)**: 매일 기다리지 않고 과거 90일치 실제 발송 헤드라인으로 한 번에
검증할 수 있습니다. Actions 탭 → "Jev Backtest (past briefings)" → Run workflow.
`scripts/extract-history.mjs`가 Actions 로그(보관 90일)에서 날짜별 헤드라인을 뽑고,
`scripts/backtest.mjs`가 날짜순으로 롤링 이력(14일)을 적용해 판정한 뒤 아티팩트 `jev-backtest-*`에
`summary.md`(재탕·중복·일반론·주제 이탈 목록, 정답지 대조, 날짜별 관련도 상위 3, 확률 분포, 재탕 기준 민감도), `grading.csv`(직접 채점용 시트),
`results.json`을 올립니다. 요약 전문은 실행 로그에도 찍힙니다. 메일 발송과 Gemini 호출은 없고 Jev 비용은 90일 기준 약 0.3달러입니다.
로그에는 헤드라인·카테고리만 있어 실제 운영보다 정보가 적으므로 결과는 하한선으로 봅니다.
재탕 기준을 바꿀 때는 `summary.md`의 "재탕 기준 민감도"를 봅니다. 기준별로 더 빠지는 건수를 운영 확률(그날 실제 실행이
요약까지 보고 매긴 값)과 백테스트 확률로 세고, 확률 0.5 이상인 항목마다 가장 닮은 이전 헤드라인 3개를 붙여 실제 재탕인지 가릴 수 있게 합니다.

**다음 단계**: 백테스트 아티팩트의 `grading.csv`로 관련도 판정을 채점해 동의율이 충분하면 관련도 순 정렬을 켭니다.
그 뒤 "같은 논쟁 묶기"(같은 사건은 아니지만 같은 주제의 변주를 한 건으로 제한) 판정을 백테스트로 검증한 후 추가합니다.
판정 질문은 `src/judge.mjs`에, 독자 프로필은 Secret `READER_PROFILE`에 있습니다.

---

## 🧪 로컬 테스트

GitHub에 올리기 전 내 PC에서 먼저 확인하려면:

```bash
cp .env.example .env
# .env 파일에 ANTHROPIC_API_KEY, RESEND_API_KEY, TO_EMAIL 입력 (GEMINI_API_KEY·TYPESAFE_API_KEY는 선택)

npm install
npm start
```

콘솔에 후보 목록·판정·발송 목록이 뜨고, 메일이 발송됩니다. `SKIP_EMAIL=1 npm start`로 발송 없이 확인할 수 있습니다.
`.env`의 API 키 자리에 1Password 비밀 참조(`op://…`)를 넣었다면 1Password CLI로 `op run --env-file=.env -- npm start`처럼 실행합니다.

코드를 고쳤다면 `npm test`(= `bash scripts/check.sh`)를 돌리세요. API 키 없이 몇 초 안에 문법 검사와 테스트(`test/`, `tools/drive-archive/`)를 돌립니다. PR마다 GitHub Actions(`check` 작업)가 같은 검사를 하고 가짜 API로 발송 전체를 한 번 돌려 보며, Claude Code 클라우드 세션은 끝내기 전에 Stop 훅으로 이 검사를 통과해야 합니다. Claude Code용 규칙은 [`CLAUDE.md`](CLAUDE.md)와 `.claude/settings.json`에 있습니다.

---

## 🔧 커스터마이징

**발송 시각 변경** — Variables에 `SEND_AT`(KST, 기본 `07:50`)을 등록합니다
- 예약 실행은 이 시각까지 기다렸다가 보냅니다. 발송 시각보다 3시간(`MAX_WAIT_MIN`) 넘게 일찍 시작한 실행은 바로 끝내고 다음 예약에 맡기며, 발송 시각이 지나 시작한 실행은 기다리지 않습니다
- 예약(cron)은 `.github/workflows/daily.yml`에 `23 15`~`23 22` (UTC) = 00:23~07:23 KST로 한 시간마다 걸려 있습니다. 발송 시각을 크게 앞당기면 cron도 그만큼 앞당기세요
- cron은 UTC 기준(KST−9시간)이고, **정각(0분)은 GitHub 부하가 몰려 지연이 큽니다** (이 저장소의 08:00 예약은 2026-09-01~10-08에 1.8~3.9시간 늦은 09:47~11:51에 시작했고, 08-24~26은 실행이 누락됨). 23분으로 옮긴 뒤에도 05:23 예약이 2026-10-27~11-02에 3.1~3.7시간, 11-03에 6.1시간 늦게 시작했습니다. 분은 정각을 피하세요
- 실제 지연은 Actions 로그의 `[schedule] 예정 … → 시작 … (지연 N분)`과 실행 요약에서 확인
- 외부 예약 서비스를 쓰면 그 호출 시각도 함께 옮기세요 (발송 시각 10분 전 권장)

### ⏰ 외부 예약 서비스로 정시에 깨우기 (권장)

GitHub 예약 실행은 늦게 시작하는 날이 많고 점점 심해졌습니다. 2026-11-24에는 11시간, 12-01에는 12.5~14.5시간 늦게 시작해 오후에야 메일이 나갔습니다.
GitHub 문서도 부하가 높으면 `schedule` 이벤트가 지연되거나 일부가 버려질 수 있다고 적고 있습니다.
반면 API로 실행을 요청하면 몇 초 안에 시작합니다 (12-01 수동 실행: 요청 5초 뒤 시작, 2분 뒤 발송).

그래서 외부 예약 서비스가 매일 07:40 KST에 이 워크플로를 `as_scheduled=true`로 실행합니다. 이 실행은 예약 실행과 똑같이
07:50(`SEND_AT`)까지 기다렸다가 보내고, 오늘 이미 보냈으면 바로 끝납니다. GitHub 예약은 그대로 두어 외부 호출이 실패한 날의 백업으로 씁니다.

1. **GitHub 토큰 발급** — GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token
   - Repository access: **Only select repositories** → 이 저장소 하나만
   - Repository permissions: **Actions → Read and write** (이 API에 필요한 최소 권한. 코드 수정이나 Secrets 열람은 할 수 없음)
   - 만료일을 정하고, 만료 전에 새로 발급해 아래 헤더를 바꿉니다. 토큰은 발급 화면에서 한 번만 보입니다
2. **외부 예약 서비스에 작업 등록** — 예: [cron-job.org](https://cron-job.org) (무료)
   - 일정: 매일 07:40, 시간대 Asia/Seoul
   - 주소: `https://api.github.com/repos/<소유자>/<저장소>/actions/workflows/daily.yml/dispatches`
   - 방식: `POST`
   - 헤더: `Accept: application/vnd.github+json`, `Authorization: Bearer <토큰>`, `X-GitHub-Api-Version: 2022-11-28`, `User-Agent: morning-tech-briefing` (GitHub API는 User-Agent 없는 요청을 거부. cron-job.org는 자체 User-Agent를 보내고 이 헤더는 무시하므로 생략 가능)
   - 본문: `{"ref":"main","inputs":{"as_scheduled":"true"}}`
   - 성공하면 HTTP 204가 돌아옵니다. 실패 알림을 켜 두세요
3. **확인** — 다음 날 07:40쯤 Actions에 `workflow_dispatch` 실행이 생기고, 로그에 `[schedule] 외부 예약 서비스 호출(as_scheduled)로 시작`이 찍힙니다.
   그날 메일이 이미 나간 뒤에 시험 호출을 하면 `이미 발송됨`으로 바로 끝나므로 API 비용 없이 확인할 수 있습니다

**뉴스 주제/카테고리/개수/색상** — 저장소 루트의 `briefing.config.json` 하나만 수정 (아래 절 참고)

**이메일 디자인** — 카테고리 색상은 `briefing.config.json`의 `color`/`bg`, 카드 레이아웃은 `src/email-template.mjs`의 `renderCard` 수정
- 메일은 **다크 테마 전용**입니다. `color-scheme`/`supported-color-schemes` 메타와 배경
  `bgcolor` 속성으로 라이트 자동변환을 막아, **Gmail 웹·Apple Mail** 등에서는 다크로 고정됩니다.
- ⚠️ **Gmail 모바일 앱**은 메일 코드와 무관하게 **기기/앱 테마를 따라갑니다** (코드로 강제 불가).
  PC와 일관되게 다크로 보려면 **받는 쪽에서** Gmail 앱 → 설정 → 일반 설정 → 테마 → **어둡게**로
  설정하면 됩니다.

**주말 제외** — `daily.yml`의 cron 네 줄 모두 요일 칸을 `0-4`로 변경 (예: `"23 20 * * 0-4"`, 일~목 UTC = 월~금 KST)

### 🗂 주제 바꾸기 — `briefing.config.json`

수집 프롬프트, 메일의 배지 색상·푸터 문구·제목, Jev 카테고리 판정이 **모두 이 파일 하나**를 읽습니다.
포크해서 다른 주제로 쓰려면 코드는 건드리지 않고 이 파일만 고치면 됩니다.

```json
{
  "title": "Morning Tech Briefing",
  "subjectLabel": "테크 브리핑",
  "topicLabel": "AI · XR · 우주 · 로봇",
  "searchScope": "AI, XR(AR/VR/MR), 우주산업, 로봇산업 분야",
  "total": 10,
  "candidates": 20,
  "categories": [
    { "key": "AI", "count": 3, "color": "#00D4FF", "bg": "#0a2730",
      "description": "AI models, companies, policy, chips, safety" },
    { "key": "로봇", "count": 3,
      "description": "Humanoids, industrial and service robots, physical AI" }
  ]
}
```

| 필드 | 뜻 | 생략 시 |
|---|---|---|
| `title` | 메일 헤더·푸터·평문 첫 줄의 브리핑 이름 | "Morning Tech Briefing" |
| `subjectLabel` | 메일 제목의 "📡 9월 18일 ○○○" 부분 | "브리핑" |
| `topicLabel` | 메일 푸터와 Jev 기본 프로필에 쓰는 주제 요약 | 카테고리 key를 " · "로 이어 붙임 |
| `searchScope` | Gemini 프롬프트의 "…분야 가장 중요한 뉴스" 자리에 들어갈 검색 범위 | `topicLabel` + " 분야" |
| `total` | 하루 뉴스 개수 | 10 |
| `candidates` | Jev 선별이 켜졌을 때 Gemini에 요청할 후보 수. 카테고리 배분은 비례 확대 | `total`의 2배 |
| `categories[].key` | 카테고리 이름. 프롬프트 허용값, 메일 배지, Jev 선택지에 그대로 쓰임 (필수, 중복 불가) | — |
| `categories[].count` | 권장 개수 | 남는 개수를 고르게 배분 |
| `categories[].color` / `bg` | 배지·버튼 색 (다크 배경 기준) | 기본 팔레트 8색을 순서대로 배정 |
| `categories[].description` | Jev가 카테고리를 재분류할 때 보는 정의. 영어로 쓰면 판정이 더 안정적 | 이름만으로 판정 |

주의할 점:

- 모델이 설정에 없는 카테고리를 돌려주면 첫 번째 카테고리로 대체하고 로그에 남깁니다.
- `total`을 바꾸면 "응답 잘림" 재시도 기준(절반 미만)도 함께 따라갑니다.
- 다른 경로의 설정 파일을 쓰려면 환경변수 `BRIEFING_CONFIG=경로`로 지정할 수 있습니다.
- 독자 개인의 관심사는 여기가 아니라 Secret `READER_PROFILE`에 둡니다. 이 파일은 공개해도 되는 "브리핑 정의"만 담습니다.
- 프롬프트와 메일 문구는 한국어입니다. 다른 언어로 받으려면 `src/fetch-news.mjs`의 `buildPrompt`와 `src/email-template.mjs`의 문구를 고치면 됩니다.

---

## 📧 (선택) 본인 도메인으로 발송

`onboarding@resend.dev` 대신 `noreply@yourdomain.com`처럼 보내려면:

1. https://resend.com/domains → "Add Domain"
2. 안내된 DNS 레코드(SPF, DKIM)를 도메인 관리 페이지에 추가
3. 인증 완료 후 `FROM_EMAIL` Secret을 `Morning Tech Briefing <noreply@yourdomain.com>`로 변경

도메인 인증을 하면 **임의의 수신자**에게도 발송 가능하고, 스팸함에 덜 들어갑니다.

---

## 🗄 (선택) 받은 브리핑을 Google Drive에 매일 보관

Gmail로 받은 브리핑을 날짜별 `.md` 파일과 기사 목록 시트(기사 1건 = 1행)로 Drive에 쌓는 Google Apps Script입니다. 본인 구글 계정에서 돌아가서 비용이 없고, 처음 실행하면 지난 메일도 모두 저장합니다. 설치 방법은 [`tools/drive-archive/README.md`](tools/drive-archive/README.md)를 보세요.

발신 주소(`FROM_EMAIL`)를 바꾸면 이 스크립트의 `searchQuery`도 같이 바꿔야 새 메일을 찾습니다.

---

## 🔐 (선택) API 키를 1Password로 관리

API 키를 GitHub Secrets에 직접 넣는 대신 1Password에 두고, 실행할 때마다 1Password에서 읽어 오게 할 수 있습니다. 그 뒤로 키를 바꿀 때는 1Password 항목만 고치면 됩니다.

1. 1Password에 이 브리핑 전용 볼트를 만들고 API 키 항목을 넣습니다. 서비스 계정은 기본 볼트(Personal·Private·Employee, 기본 Shared)에는 접근할 수 없습니다
2. 각 항목의 키 필드에서 **비밀 참조 복사(Copy Secret Reference)** → `op://볼트/항목/필드` 형식의 참조가 복사됩니다
3. 1Password에서 서비스 계정을 만들어 그 볼트에 **읽기** 권한만 주고, 발급된 토큰을 Secret `OP_SERVICE_ACCOUNT_TOKEN`으로 등록합니다
4. Secrets의 `ANTHROPIC_API_KEY`·`GEMINI_API_KEY`·`RESEND_API_KEY`·`TYPESAFE_API_KEY`를 하나씩 **Update** 해서 키 대신 2에서 복사한 참조를 넣습니다
5. 4단계처럼 `skip_email`을 체크해 수동 실행합니다. `Load API keys from 1Password` 단계에 키마다 `Populating variable: …` 줄이 보이고 뉴스 수집까지 끝나면 성공

동작 방식:
- 워크플로가 1Password 공식 Action([`1password/load-secrets-action`](https://github.com/1Password/load-secrets-action) v5.0.1, 커밋 SHA로 고정)으로 참조를 실제 키로 바꿔 다음 단계에 넘깁니다. 키 값은 로그에서 `***`로 가려집니다
- `OP_SERVICE_ACCOUNT_TOKEN`이 없으면 이 단계를 건너뛰고 Secrets 값을 그대로 씁니다. 참조가 아닌 값(기존 키)도 그대로 쓰므로 Secrets를 하나씩 옮겨도 발송이 끊기지 않습니다
- 참조를 하나라도 못 읽으면(항목 삭제, 볼트 권한 없음 등) 그 실행은 이 단계에서 멈춥니다. 고치면 그날 다음 예약 실행이 보냅니다
- 1Password에서 볼트·항목·필드 이름을 바꾸면 참조가 달라질 수 있으니, 다시 복사해 Secret을 고칩니다
- `TO_EMAIL`·`FROM_EMAIL`·`READER_PROFILE`은 API 키가 아니라서 Secrets에 그대로 둡니다

---

## 🖼 (참고) 발신자 프로필 사진(아바타)

Gmail에서 발신자 이름 옆 동그란 로고는 **BIMI** 표준으로 표시되며, 다음이 모두 필요합니다:

- 본인 소유 도메인 (공용 `onboarding@resend.dev`로는 **불가**)
- SPF + DKIM + **DMARC 강제(`p=quarantine` 이상)**
- 정사각형 SVG 로고 호스팅
- **Gmail은 추가로 VMC 인증서**(연 $1,000+)까지 요구

→ **Resend에 이미지를 올린다고 해결되지 않습니다.** 개인용 브리핑에선 비용 대비 효율이 낮아
빈 아바타로 두는 것을 권장합니다(기능엔 전혀 영향 없음).

---

## 💰 비용 — Claude Sonnet 5.5 기준 월 약 $35

| 항목 | 비용 |
|------|------|
| GitHub Actions | 무료 (공개 저장소 무료, Private 월 2,000분). 발송 실행 1회 2~3분, 이미 보낸 날의 나머지 예약 실행은 수십 초. 07:50까지 기다리는 시간(하루 최대 3시간)도 실행 시간으로 잡혀, **Private 저장소면 월 2,000분을 넘을 수 있습니다** |
| Resend | 무료 (월 3,000통, 우리는 월 30통) |
| Claude API — `claude-sonnet-5-5` (기본) | 2026-10-08 실측 1회 **$0.83~0.89** (보충 없음) = 웹 검색 24~25회 $0.24~0.25 + 토큰 약 $0.6 (캐시 쓰기 19만~21만·캐시 읽기 31만~41만·출력 약 8천), 분야 보충이 붙으면 **$1.16**. 2026-11-21~12-22 발송 32회 평균은 **$1.15** ($0.75~1.29, 보충한 날 평균 $1.23) → **월 약 $35** |
| Claude API — `claude-haiku-5-5` (선택) | 같은 날 같은 조건 1회 $0.29~0.47 → 월 약 $9~14 |
| Gemini API (백업) | Claude가 막힐 때만 사용. `gemini-3.6-flash` 1회 입력 약 1천·출력 약 1만 토큰(thinking 포함) → 약 $0.04 (도입가, 2027년부터 약 $0.08). 검색 그라운딩은 월 5,000회 무료 |
| TypeSafe(Jev) | 선택. 판정 1회에 41요청·입력 약 22만 토큰 = **약 $0.01** (입력 $0.042/M, 출력 무료). 분야를 보충한 날은 2회라 **월 $0.3~0.6**. 백테스트 1회(87일) 약 $0.3 |

단가 (2026-10-08 [Claude 가격표](https://platform.claude.com/docs/en/about-claude/pricing) 기준, 100만 토큰당): Sonnet 5.5 입력 $2·출력 $10·캐시 읽기 $0.10·캐시 쓰기 $2.50, Haiku 5.5 입력 $0.10·출력 $0.50 (프롬프트 10만 토큰 초과 시 $0.50·$2.50), 웹 검색 1,000회당 $10. 검색 결과는 입력 토큰으로도 과금되며, 한 응답 안에서 검색이 반복될 때마다 누적됩니다. 그래서 요청에 자동 캐싱(`cache_control`)을 켜 두어 반복해서 읽는 앞부분을 캐시 읽기 요율로 냅니다.

### 📈 API 비용 모니터링

- 매 실행마다 API 응답의 사용량(토큰·웹 검색 횟수)에 위 단가를 곱해 비용을 추정하고, `.briefing-state/costs.json`(Actions 캐시)에 쌓습니다
- **메일 맨 아래**: `API 비용(추정) 이번 실행 $0.84 · 10월 누적 $… · 월 환산 $… (최근 발송 7회 평균 × 30, 경고 기준 $50.00)`
- **Actions 실행 요약(Summary)**: 단계(수집·보충·판정)별 모델·토큰(캐시 포함)·검색 횟수·비용 표
- 월 환산이 `COST_ALERT_USD`(기본 50)를 넘으면 **메일 상단에 노란 경고**와 Actions 경고가 뜹니다 → Variables의 `MODEL`을 `claude-haiku-5-5`로 바꾸거나 `NEWS_MAX_SEARCHES`를 낮추는 것을 검토
- 이번 달 누적에는 수동 테스트(`skip_email`)도 들어가고, 월 환산은 실제 발송된 실행만으로 계산합니다
- 추정치입니다. 정확한 청구액은 Claude Console의 Usage·Cost 화면(Gemini는 Google AI Studio)에서 확인하세요. Haiku 5.5는 검색 루프의 반복별 프롬프트 길이가 응답에 나오지 않아, 합산 입력이 10만 토큰을 넘으면 비싼 요율로 잡습니다(상한 추정)

### Jev 대신 일반 LLM으로도 되나?

됩니다. 판정 6가지 모두 Gemini 같은 LLM에 JSON 출력으로 물어도 구현 가능합니다. 차이는 능력이 아니라
비용·속도·출력 형태·운영 위험이며, 이 저장소의 실측(2026-09-19)으로 비교하면 다음과 같습니다.

| 항목 | Jev (jev-1.13) | Gemini 2.5 Flash | Gemini 2.5 Flash-Lite |
|---|---|---|---|
| 단가 | 입력 $0.042/M, 출력 무료 | 입력 $0.30/M, 출력 $2.50/M | 입력 $0.05/M, 출력 $0.20/M (2026-10-16 퇴역 예정) |
| 하루 운영 (41요청) | 약 $0.003 | 약 $0.03 (무료 등급이면 $0) | 약 $0.005 (무료 등급이면 $0) |
| 하루 소요 시간 | 약 1초 | 수십 초 | 수 초 |
| 87일 백테스트 1회 | $0.3, 2분 | 약 $2.5~3, 무료 등급이면 분당 요청 한도 때문에 2시간 이상 | 약 $0.4 |
| 출력 | 정해진 형식의 확률만 반환 | JSON 잘림·파싱 실패 가능 (이 저장소가 겪었던 문제) | 동일 |
| 재현성 | 두 번 실행 시 확률 차이 ±0.02 | temperature 0이어도 흔들릴 수 있음 | 동일 |
| 벤더 위험 | 2026-09-15 출시된 신생 서비스 | 이미 파이프라인에 있어 키 하나로 통합 | 동일 |

- **일일 운영 비용**만 보면 우열이 없습니다. 무료 등급 Gemini면 둘 다 0원 근처입니다.
- **Jev가 유리한 점**: 확률 출력이라 "0.7 이상만 제거, 0.3~0.7은 유지" 같은 조절이 되고, 검증 반복이
  10배 싸고 50배 빨라 백테스트를 여러 번 돌리며 켤지 말지 정할 수 있습니다.
- **LLM이 유리한 점**: "새 전개인가, 같은 사건인가" 같은 미묘한 판단과 벤더 위험. 판정 코드는
  `src/judge.mjs` 한 파일에 모여 있어 필요하면 같은 질문을 LLM으로 옮길 수 있습니다.

단가 출처: TypeSafe 공개 단가 정리([Developers Digest](https://www.developersdigest.tech/blog/typesafe-jev-system-one-models-release-guide-2026)),
Gemini 2026년 단가 정리([CloudZero](https://www.cloudzero.com/blog/gemini-pricing/), [Morph](https://www.morphllm.com/gemini-api-pricing)).
무료 등급 한도는 모델·시기별로 달라 Google AI Studio 요금 페이지에서 확인하세요.

**모델 선택** (`MODEL` 변수) — 2026-10-08 같은 날 같은 프롬프트로 비교한 실측

| 모델 | 후보 수 (AI·XR·우주·로봇) | 기사 주소 확인 | 소요 | 1회 비용 |
|---|---|---|---|---|
| `claude-sonnet-5-5` (**기본**) | 16~18 (6·3·3·4~6) | 모두 검색 결과로 확인, 기사 링크 13~18건 | 61~66초 | $0.83~0.89 |
| `claude-haiku-5-5` | 19 (6·4·4·5) | 19건 모두 검색 결과로 확인 | 142초 | $0.29~0.47 |
| `gemini-3.6-flash` (백업) | 20 | 실제 기사 링크 19/20 (기사 날짜 정보 없음) | 50초 | 약 $0.05 |

- Claude는 검색 결과의 게시 시점으로 날짜를 확인한 기사만 넣어 20건을 다 채우지 않는 날이 있습니다. Gemini는 날짜 정보가 없어 오래된 기사를 거르는 일을 Jev에 기댑니다 (같은 날 아침 실행에서 20건 중 5건이 재탕으로 빠짐)
- Claude 웹 검색은 기본 검색(`web_search_20250305`)을 씁니다. 검색 결과를 코드로 거르는 동적 필터링(`web_search_20260209`)은 토큰이 적게 들지만, Sonnet 5.5로 4번 돌려 보니 검색 코드가 오류를 내며 검색 한도만 쓰고 10~12건에 그쳤습니다. Variables의 `NEWS_SEARCH_TOOL`로 바꿀 수 있습니다
- `NEWS_EFFORT=high`는 같은 조건에서 비용이 두 배($1.35)였고 후보 수는 늘지 않았습니다
- `gemini-2.5-flash`·`gemini-2.5-flash-lite`는 **2026-10-16 Gemini API에서 종료**됩니다

> **Gemini 3.x와 JSON.** 3.x 모델은 프롬프트에서 JSON 출력을 요구하면 Google 검색을 조용히 건너뜁니다
> ([cookbook#1274](https://github.com/google-gemini/cookbook/issues/1274); 이 저장소 실측: 7회 모두
> `groundingMetadata` 없음, 실제 링크 20건 중 1~4건). 그래서 `gemini-3*` 모델에는 JSON 대신 라벨이 붙은
> 번호 목록으로 받고, 각 항목의 출처는 `groundingSupports`에서 코드로 붙입니다. 모델이 URL을 직접 쓰지
> 않습니다. `NEWS_FORMAT=json|list`로 자동 선택을 덮어쓸 수 있습니다.
>
> 참고: thinking 토큰도 `maxOutputTokens`에 포함됩니다. 2.5-flash는 약 2,700, 3.6-flash는 약 7,000~9,000토큰을
> 쓰므로 `src/fetch-news.mjs`의 한도는 **32768**입니다. 이보다 훨씬 낮으면 출력이 잘려 뉴스가 몇 개만 나옵니다.

---

## 🛠 트러블슈팅

**메일이 안 옴**
- Actions 탭에서 실행 로그의 에러 확인
- `onboarding@resend.dev` 사용 중이면 수신 주소가 Resend 가입 이메일과 같은지 확인
- Gmail 스팸함 확인

**메일이 늦게 옴 / Actions가 정시에 안 돌아감**
- GitHub 예약 실행은 몇 시간씩 늦게 시작합니다 (05:23 예약이 2026-10-27~11-02에 3.1~3.7시간, 11-03에 6.1시간, 12-01에는 12.5~14.5시간, 12-10~15에는 14~21시간 늦음, 08-24~26은 누락). 그래서 00:23~07:23 KST에 한 시간마다 걸어 두고, 먼저 시작한 실행이 07:50(`SEND_AT`)까지 기다렸다가 보냅니다
- 07:50보다 늦게 온 날은 모든 예약이 그 시각 이후에 시작한 경우입니다. Actions 로그의 `[schedule] 예정 … → 시작 … (지연 N분)`으로 실제 지연을 확인하세요. 정시 발송이 필요하면 위 ⏰ 절의 외부 예약 서비스를 설정합니다
- 2026-12-16에는 그날 브리핑이 자정 직후(00:01)에 왔습니다. 전날 예약이 23:59에 시작해 gate를 지난 뒤 발송 단계에서 날짜가 바뀐 경우입니다. 지금은 예약 실행이 발송 시각 전이면 보내지 않습니다 (로그 `[schedule] 발송 시각 … 남음 → 이번 예약 실행은 보내지 않습니다`)
- 외부 예약 서비스를 설정했는데 늦었다면: 그 서비스의 실행 기록(HTTP 204가 아니면 실패), 토큰 만료, Actions에 07:40쯤 `workflow_dispatch` 실행이 생겼는지 확인
- 아무 실행도 생기지 않는다면 워크플로가 꺼졌는지 확인: 공개 저장소는 60일 동안 저장소 활동이 없으면 GitHub이 예약 워크플로를 자동으로 끕니다. Actions 탭 → Daily Morning Tech Briefing → **Enable workflow**로 다시 켭니다
- 발송 시각을 기다리는 실행이 있는 동안 수동 실행을 누르면 그 실행이 끝난 뒤에 시작합니다. 그사이 다른 예약 실행이 대기열에 들어오면 수동 실행은 취소되니, 07:50 이후에 다시 누르세요
- 급하면 `workflow_dispatch`로 수동 실행 (수동 실행은 그날 이미 보냈어도 다시 보냄. `as_scheduled`를 켜면 예약 실행처럼 이미 보낸 날은 건너뜀)

**같은 날 메일이 두 번 옴**
- 예약 실행이 "오늘 이미 보냄" 기록(Actions 캐시)을 내려받지 못한 경우입니다. 2026-10-31에는 캐시 다운로드가 `Egress is over the account limit`로 실패해 10:41에 한 번 더 발송됐습니다
- 지금은 캐시가 있는데 내려받지 못하면 예약 실행이 `이력 복원 실패` 경고를 남기고 보내지 않으며(다음 예약이 다시 시도), 빈 이력을 저장하지도 않습니다
- 이미 두 번 나갔다면 그 실행이 이력·비용 기록을 비운 작은 캐시(약 2KB)를 저장한 상태입니다. Actions → Caches에서 그 뒤에 생긴 작은 `briefing-state-…` 캐시를 지우면, 다음 실행이 이전 기록(약 15KB)을 이어 받습니다

**"Anthropic 인증 정보가 없습니다"** / **Claude 401·403**
- Secrets의 `ANTHROPIC_API_KEY`가 없거나 틀린 키. 이때 `GEMINI_API_KEY`가 있으면 재시도 없이 바로 Gemini로 넘겨 그날 메일은 나갑니다 (로그 `설정 오류 … 백업 모델 gemini-3.6-flash로 전환`, 메일 하단 `수집 모델: Gemini 3.6 Flash`)
- `This API key is not scoped to a workspace` → 워크스페이스로 범위를 정한 키를 쓰거나, Variables에 `ANTHROPIC_WORKSPACE_ID`(`wrkspc_...`) 등록

**Claude 529 overloaded / 429**
- 일시 오류. 20초·40초 기다리며 다시 시도하고, 3회째 막히면 Gemini 백업으로 전환. 형식이 깨진 응답이나 5분 안에 끝나지 않은 응답도 같은 횟수로 세고, 기사를 하나도 쓰지 않고 거절한 응답(`stop_reason: refusal`)은 바로 백업으로 넘깁니다

**메일 상단에 "API 비용 월 환산 … 초과" 경고**
- 최근 발송 평균 × 30이 `COST_ALERT_USD`(기본 $50)를 넘은 것. Variables의 `MODEL`을 `claude-haiku-5-5`로 바꾸거나 `NEWS_MAX_SEARCHES`를 낮추기. 기준 자체를 바꾸려면 `COST_ALERT_USD`

**Claude 후보가 10여 건뿐이거나 한 분야가 비어 있음**
- 날짜·주소를 검색으로 확인한 기사만 넣기 때문입니다 (실측 6~20건). 선별 뒤 모자란 분야는 보충 요청으로 더 찾고, 로그의 `보충: … 요청 → N건 추가`로 확인할 수 있습니다. 바로 아래 `검색어` 줄에 무엇을 검색했는지도 남습니다. 그래도 자주 비면 본 요청의 `NEWS_MAX_SEARCHES`(기본 25)를 올리거나, `src/claude-news.mjs`의 `TOPUP_SEARCHES_PER_CATEGORY`(보충할 때 분야당 6회)를 올리기 (검색 1회 $0.01). `NEWS_TOPUP_SEARCHES`(기본 24)는 보충 검색을 모두 합친 상한이라, 이것만 올려서는 늘지 않습니다

**"GEMINI_API_KEY 환경변수가 없습니다"** (Gemini가 기본 모델일 때) / **"TO_EMAIL 환경변수가 없습니다"**
- 3단계 Secrets 등록을 빠뜨렸거나 이름 오타. 대소문자 정확히 일치해야 함

**"1Password 참조가 실제 키로 바뀌지 않았습니다"**
- Secret에 `op://…` 참조를 넣었는데 `OP_SERVICE_ACCOUNT_TOKEN`이 없어 1Password 단계를 건너뛰었거나, 1Password 항목의 값이 비어 있는 것. 토큰 Secret 이름과 항목 값을 확인

**`Load API keys from 1Password` 단계 실패**
- 바로 위 `Populating variable: …` 줄의 키를 못 읽은 것. 서비스 계정에 그 볼트의 읽기 권한이 있는지, 참조를 복사한 뒤 볼트·항목·필드 이름이 바뀌지 않았는지, 토큰이 폐기되지 않았는지 확인

**"Gemini API 429" (quota/rate limit)**
- 무료 등급은 분당 요청 수 제한(예: `limit: 20`)이 있음. **하루 1회 자동 발송은 절대 안 걸리지만**, 짧은 시간에 테스트를 여러 번 돌리면 일시적으로 초과됨 → 1~2분 뒤 재시도하면 풀림
- `gemini-3.5-flash`로 바꾼 뒤 계속 429라면, 그 키엔 해당 모델의 무료 grounded 할당량이 없는 것 → `MODEL`을 `gemini-2.5-flash`로 변경

**"Gemini API 503"**
- Gemini 서버 일시 과부하(transient). `fetch-news.mjs`가 기본 모델의 일시 오류(429/5xx) 사이에 **20초, 40초**를 기다리고, 3회째 막히면 **백업 모델(`gemini-3.5-flash-lite`)로 전환**해 발송 누락을 막음. 가벼운 모델은 긴 출력이 잘리므로 백업에는 후보 전체가 아니라 `total`건만 요청하고, 같은 그라운딩 가드를 적용함. 백업 모델 자체가 실패하면(잘못된 ID, 할당량 0) 남은 시도는 기본 모델로 복귀. 총 6회 시도
- 그래도 실패하면 과부하가 길게 이어진 것 → 잠시 후 Actions에서 수동 재실행(Re-run jobs)
- 백업 모델은 `FALLBACK_MODEL` 변수로 변경 가능 (`MODEL`과 같게 두면 폴백 비활성)

**뉴스가 1~2개만 옴**
- `maxOutputTokens`가 낮아 JSON이 잘린 경우. `src/fetch-news.mjs`에서 16384 이상인지 확인

**뉴스가 전부 뻔한 일반론이거나 존재하지 않는 발표 (예: "○○ 2.0 공개 임박")**
- Google 검색 그라운딩이 빠진 채 모델이 지어낸 배치. 로그에서 `실제 기사 링크 0/20` 같은 줄과
  `(환각 배치) 의심 → 재시도`로 끝나는 줄이 보이면 가드가 동작한 것
- 끝내 실패해 그대로 발송됐다면 `재시도 후에도 실제 기사 링크 N개뿐` 또는 `재시도 후에도 웹 검색 없이 쓴 결과뿐` 경고가 남음 → 수동 재실행
- 반대로 정상 뉴스인데 매일 재시도가 걸린다면 `MIN_GROUNDED_LINKS`를 낮추기 (로그의 정상일 실제 링크 수 참고)

**메일에 "🔗 원문 보기" 대신 "🔎 관련 기사 검색"이 자주 보임**
- 기사 주소를 확인하지 못한 뉴스입니다. Actions 로그의 `[link]` 블록에서 같은 사유와 같은 사이트가 반복되면 (예: `기사 주소 아님 | youtube.com/watch`) `src/fetch-news.mjs`의 `isLikelyArticle()` 규칙을 손보기
- 2026-09-26~10-05 실측: 하루 후보 20건 중 0~6건, 발송 10건 중 0~3건

**`[select]` 줄에 "미사용 0건"이 자주 보임**
- 재탕·일반론 제거 후 후보가 모자란 것. `briefing.config.json`의 `candidates`를 25~30으로 올리기

**`[judge] 판정 실패`가 보임**
- TypeSafe 장애나 키 문제. 그날은 재탕·중복을 거르지 못하고 카테고리 배분만 맞춰 보냅니다. 반복되면 키 확인

**JSON 파싱 오류**
- 코드에 잘린 JSON 복구 로직이 있어 대부분 자동 처리됨. 계속 실패하면 `maxOutputTokens`를 더 올리거나 모델 변경

---

## 🤖 Claude Code로 자동 셋업하기

이 폴더에서 Claude Code를 실행한 뒤 이렇게 요청하세요:

> "이 프로젝트를 GitHub의 새 private 저장소에 올리고, gh CLI로 Secrets(ANTHROPIC_API_KEY, GEMINI_API_KEY, RESEND_API_KEY, TO_EMAIL, FROM_EMAIL)를 등록한 다음, workflow를 한 번 수동 실행해서 테스트해줘."

Claude Code가 `git`, `gh secret set`, `gh workflow run` 명령을 순서대로 실행해 2~4단계를 한 번에 처리합니다. (API 키 값은 Claude Code 실행 시 직접 입력)

---

## 📂 구조

```
morning-tech-briefing/
├── .github/workflows/
│   ├── daily.yml                 # 00:23~07:23 KST 매시 cron, 먼저 시작한 실행이 07:50까지 대기 후 발송(gate), 1Password 키 로드(선택), 이력·비용 캐시, 판정 리포트 아티팩트
│   ├── backtest.yml              # 과거 90일치로 Jev 판정 일괄 검증 (수동 실행)
│   └── check.yml                 # PR마다 scripts/check.sh와 전체 흐름 테스트 실행 (시크릿 없음)
├── briefing.config.json          # 주제·카테고리·개수·색상 정의 (주제 바꾸려면 여기)
├── src/
│   ├── index.mjs                 # 메인 엔트리: 수집 → 판정 → 선별 → 발송 → 이력 기록
│   ├── config.mjs                # briefing.config.json 로더·검증
│   ├── secrets.mjs               # API 키에 1Password 참조가 풀리지 않은 채 들어왔는지 점검
│   ├── fetch-news.mjs            # 뉴스 수집(모델별 분기·재시도·백업 전환) + 링크 검증 + 환각 배치 가드
│   ├── items.mjs                 # 카테고리 정규화·중요도 정렬 (수집과 선별이 같이 씀)
│   ├── article-date.mjs          # 기사 페이지 메타데이터·주소에서 게시일 읽기 (Gemini 오래된 기사 제외)
│   ├── claude-news.mjs           # Claude + 웹 검색 수집·분야 보충, 기사 주소를 검색 결과와 대조
│   ├── cost.mjs                  # API 비용 추정·원장(.briefing-state/costs.json)·월 환산
│   ├── schedule.mjs              # 예약 실행(cron·as_scheduled) 중복 발송 방지·지연 계산
│   ├── judge.mjs                 # TypeSafe(Jev) 판정 (재탕·중복·일반론·주제 이탈·관련도·카테고리)
│   ├── select.mjs                # 판정 결과로 제거·배분·선별, 모자란 분야 보충
│   ├── history.mjs               # 발송 헤드라인 이력 (.briefing-state/, 캐시로 유지)
│   ├── email-template.mjs        # HTML 이메일 생성
│   └── send-email.mjs            # Resend 발송
├── scripts/
│   ├── check.sh                  # PR 전에 통과해야 하는 검사 (npm test, Stop 훅, CI가 같이 씀)
│   ├── extract-history.mjs       # Actions 로그에서 과거 발송 헤드라인 추출
│   └── backtest.mjs              # 날짜순 롤링 이력으로 판정 재현, 요약·채점 시트 생성
├── test/                         # 단위 테스트 (발송 일정, 수집·백업 전환, 선별·보충, 시간 제한, 메일 형식, 비용) + 전체 흐름 테스트
├── tools/drive-archive/          # (선택) 받은 브리핑을 Google Drive에 보관하는 Apps Script(Code.gs)와 테스트
├── CLAUDE.md                     # Claude Code용 지침 (코드로 알 수 없는 운영 사실만)
├── .claude/settings.json         # 되돌릴 수 없는 작업을 막는 deny 규칙 + Stop 훅 등록
├── .claude/hooks/on-stop.sh      # 클라우드 세션이 끝내기 전에 scripts/check.sh 실행
├── .claude/skills/typesafe-ai/   # TypeSafe 스킬 (Claude Code용, 런타임과 무관)
├── package.json / package-lock.json
├── .env.example
├── README.md                     # English
└── README.ko.md                  # 한국어 (이 문서)
```

## 📄 License

MIT
