# CLAUDE.md

## 검사
- `npm test`(= `bash scripts/check.sh`)가 통과해야 끝난 것이다. API 키·네트워크 없이 몇 초면 돈다. 클라우드 세션에서는 Stop 훅(`.claude/hooks/on-stop.sh`)이, PR에서는 CI(`.github/workflows/check.yml`)가 같은 스크립트를 돌린다.
- 테스트를 통과시키려고 테스트나 `scripts/check.sh`를 느슨하게 고치지 않는다. CI도 같은 스크립트를 써서, 여기서 약해지면 깨진 코드가 그대로 main에 들어간다.

## 운영에서 코드에 안 보이는 것
- 매일 발송은 07:40 KST에 Claude 예약 작업(이 저장소를 붙인 전용 세션)이 `gh api`로 `daily.yml`을 `workflow_dispatch`(`as_scheduled=true`)로 부르면서 시작된다. GitHub cron은 몇 시간씩 늦어서 백업일 뿐이다. 그래서 `daily.yml` 파일 이름이나 `as_scheduled` 입력을 바꾸면 발송이 조용히 멈춘다.
- `as_scheduled` 없이 수동 실행하면 오늘 이미 보냈어도 메일이 한 번 더 가고 API 비용(약 $1)이 든다. `src/index.mjs`도 키가 있는 곳에서 돌리면 실제로 발송하므로 확인은 `SKIP_EMAIL=1`로 한다.
- main에 합친 코드는 다음 날 아침 발송에 바로 쓰인다. 그래서 merge는 사용자가 요청할 때만 squash로 한다.
- 공개 저장소라 60일 동안 저장소 활동이 없으면 GitHub가 예약 실행(cron 백업)을 끈다.

## 막아 둔 것
- 되돌릴 수 없는 작업은 `.claude/settings.json`의 deny 규칙으로 막혀 있다: `.env` 읽기, `gh workflow run`(수동 발송), GitHub 시크릿·변수 변경, Resend 커넥터의 메일 발송과 API 키·도메인 삭제. 필요하면 사용자에게 직접 해 달라고 한다. 시크릿 값은 GitHub에만 있어 덮어쓰면 되돌릴 수 없고, Resend 키를 지우면 다음 날 발송이 멈추기 때문이다.
- API 키 값은 출력하거나 붙여 넣지 않는다. 대화 기록에 남는다.

## Drive 보관 스크립트
- `tools/drive-archive/Code.gs`는 사용자의 Google 계정에 붙여 넣어 돌리는 Apps Script다. 여기서 고쳐도 배포되지 않으니, 고쳤으면 다시 붙여 넣어야 한다고 알린다.
- 메일 텍스트 형식(`buildEmailText`)을 바꾸면 `Code.gs`의 `parseBriefing_`도 같이 고친다. 지난 메일을 Drive에 쌓는 파서가 이 형식을 읽는다.

## 문서
- `README.md`(영어)와 `README.ko.md`(한국어)는 같이 고친다. 둘 다 읽히는 문서다.
