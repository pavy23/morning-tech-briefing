// src/index.mjs
// 메인 엔트리: 뉴스 수집 → 이메일 HTML 생성 → 발송

import { fetchNews, fetchTopup, FALLBACK_REASON_LABEL } from "./fetch-news.mjs";
import { buildEmailHTML, buildEmailText, buildSubject } from "./email-template.mjs";
import { sendEmail } from "./send-email.mjs";
import { isJudgeEnabled, runShadowJudgments, formatShadowReport } from "./judge.mjs";
import { judgeAndSelect, formatSelection } from "./select.mjs";
import { loadHistory, appendHistory, previousHeadlines, recentHeadlines, todayKst } from "./history.mjs";
import { isScheduledRun, alreadySent, scheduleDelay, minutesUntilSendAt } from "./schedule.mjs";
import {
  recordUsage, loadLedger, appendLedger, buildRunRecord, costOverview,
  formatCostLine, formatCostSummary, isOverBudget,
} from "./cost.mjs";
import { config } from "./config.mjs";
import { assertSecretsResolved } from "./secrets.mjs";
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, writeFile } from "node:fs/promises";

// 수신 주소는 코드에 두지 않는다 (공개 저장소 대비). Secrets의 TO_EMAIL 필수.
const TO_EMAIL = process.env.TO_EMAIL;
// Resend는 도메인 인증 전까지 onboarding@resend.dev 발신만 허용
const FROM_EMAIL = process.env.FROM_EMAIL || "Morning Tech Briefing <onboarding@resend.dev>";
// 테스트용: "1"이면 수집·판정만 하고 메일은 보내지 않는다 (이력도 갱신하지 않음)
const SKIP_EMAIL = process.env.SKIP_EMAIL === "1" || process.env.SKIP_EMAIL === "true";
// 판정 리포트 저장 폴더 (Actions 아티팩트로 업로드)
const OUT_DIR = process.env.OUT_DIR || "out";
// Jev 선별 모드. 기본 켜짐: 재탕·같은 날 중복을 실제로 빼고 과수집한 후보로 채운다.
// "0" / "off" / "shadow" 로 두면 판정만 기록하고 메일은 수집 결과 그대로 보낸다.
const JEV_SELECT = !/^(0|false|off|shadow)$/i.test((process.env.JEV_SELECT || "1").trim());
// 발송 시각(KST). 워크플로가 gate 작업과 같은 값(Variables의 SEND_AT, 기본 07:50)을 넘긴다
const SEND_AT = process.env.SEND_AT || "07:50";
// 예약 실행이 발송 시각보다 이 분 수를 넘게 일찍 발송 단계에 오면 보내지 않는다. gate가 발송 시각까지 기다렸다 넘기므로
// 정상이면 늘 발송 시각 뒤에 온다. 여유는 러너 사이 시계 오차 대비
const EARLY_TOLERANCE_MIN = 5;

// 일시 실패용 재시도 래퍼.
// 주의: fetchNews는 내부에 자체 재시도(백오프+모델 폴백)가 있으므로 여기서 감싸지 않는다
// (이중 재시도 → 호출 폭주 → 오히려 429 유발). 자체 재시도가 없는 발송 단계에만 사용.
async function withRetry(fn, label, maxAttempts = 3) {
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      console.error(`[${label}] 시도 ${attempt}/${maxAttempts} 실패: ${e.message}`);
      if (attempt < maxAttempts) {
        const waitMs = attempt * 5000;
        console.log(`  ${waitMs / 1000}초 후 재시도...`);
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  }
  throw lastErr;
}

// Actions 실행 요약 패널에 마크다운을 덧붙인다 (로컬 실행이면 무시)
async function addJobSummary(markdown) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  try {
    await appendFile(file, markdown + "\n");
  } catch (e) {
    console.error(`[summary] 기록 실패: ${e.message}`);
  }
}

async function main() {
  console.log("=== Morning Tech Briefing ===");
  console.log(`수신자: ${TO_EMAIL || "(미설정)"}`);
  console.log(`시각(KST): ${new Date().toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}`);

  // 예약을 하루 여러 번 걸어 두었으므로, 오늘 이미 보냈으면 API를 부르지 않고 끝낸다.
  // (수동 실행은 테스트·재발송 용도라 그대로 진행. 단 외부 예약 서비스가 as_scheduled=true로 부른 실행은 예약 실행과 같다)
  const today = todayKst();
  const history = await loadHistory();
  // 예약 실행은 gate 작업에서 발송 시각까지 기다렸다가 오므로, 지연은 gate가 시작한 시각으로 계산한다
  const startedAt = Date.parse(process.env.SCHEDULE_STARTED_AT || "");
  const delay = isScheduledRun()
    ? scheduleDelay(process.env.SCHEDULE_CRON, Number.isFinite(startedAt) ? new Date(startedAt) : new Date())
    : null;
  if (delay) console.log(`[schedule] ${delay.text}`);
  else if (process.env.AS_SCHEDULED === "1") console.log("[schedule] 외부 예약 서비스 호출(as_scheduled)로 시작");
  // gate가 자정 직전에 "발송 시각이 지났다"고 넘긴 실행은 여기서 날짜가 바뀌어 다음 날 브리핑을 새벽에 보내게 된다
  // (2026-12-15 23:59 KST에 시작한 실행이 12-16자를 00:01에 발송). 예약 실행은 발송 시각 전이면 보내지 않고,
  // 그날 브리핑은 발송 시각 뒤에 오는 실행(외부 예약 호출이나 다음 예약)에 맡긴다.
  if (isScheduledRun()) {
    const left = minutesUntilSendAt(SEND_AT);
    if (left !== null && left > EARLY_TOLERANCE_MIN) {
      console.log(`[schedule] 발송 시각 ${SEND_AT} KST까지 ${left}분 남음 → 이번 예약 실행은 보내지 않습니다 (자정 직전에 gate를 지나 날짜가 바뀐 경우 등)`);
      return;
    }
  }
  // 이력 캐시가 있는데 내려받지 못하면(워크플로가 STATE_RESTORE_FAILED=1을 넘김) 이력이 비어 보여 같은 날 또 보내게 된다.
  // 예약 실행은 건너뛰고 다음 예약이 다시 시도한다. 수동 실행은 진행하되, 이 실행의 이력·비용은 저장되지 않는다.
  if (process.env.STATE_RESTORE_FAILED === "1") {
    if (isScheduledRun()) {
      console.log("::warning title=이력 복원 실패::저장된 이력을 내려받지 못해 이번 예약 실행은 보내지 않습니다 (다음 예약 실행이 다시 시도)");
      return;
    }
    console.log("::warning title=이력 복원 실패::저장된 이력 없이 진행합니다 (재탕 판정에 이전 헤드라인이 없고, 이번 실행의 이력·비용은 저장하지 않음)");
  }
  if (isScheduledRun() && alreadySent(history, today)) {
    console.log(`[schedule] ${today} 브리핑은 이미 발송됨 → 이번 예약 실행은 건너뜁니다`);
    return;
  }
  // Secrets에 넣은 1Password 참조가 키로 바뀌지 않았으면 API를 부르기 전에 멈춘다
  assertSecretsResolved();
  console.log("");

  // API를 부르는 동안 쌓인 사용량은 성공·실패와 관계없이 비용 원장에 남긴다
  const ledger = await loadLedger();
  const run = { sent: false, model: null };
  try {
    await runBriefing({ today, history, ledger, run, delay });
  } finally {
    await finalizeCost({ ledger, today, run, delay });
  }
}

// 이번 실행 비용을 원장에 쌓고, 로그·실행 요약·경고로 알린다
async function finalizeCost({ ledger, today, run, delay }) {
  const record = buildRunRecord({ date: today, trigger: process.env.GITHUB_EVENT_NAME, sent: run.sent, model: run.model });
  if (record.entries.length === 0) return; // API를 부르기 전에 끝난 실행
  try {
    const runs = await appendLedger(ledger, record);
    const overview = costOverview(runs, today);
    console.log(`[cost] ${formatCostLine(record, overview)}`);
    if (isOverBudget(overview)) {
      console.log(
        `::warning title=API 비용 경고::월 환산 $${overview.monthlyRunRate.toFixed(2)}가 기준 ` +
        `$${overview.alertUsd.toFixed(2)}를 넘었습니다. Variables의 MODEL을 claude-haiku-5-5로 바꾸는 것을 검토하세요.`
      );
    }
    await addJobSummary([delay ? `- 예약 실행: ${delay.text}` : "", formatCostSummary(record, overview)].filter(Boolean).join("\n"));
  } catch (e) {
    console.error(`[cost] 원장 기록 실패: ${e.message}`);
  }
}

const LINK_TAG = { grounded: "", direct: " (직접URL)", fallback: " ⚠️검색폴백" };

// 후보 목록. 번호 형식을 발송 목록("01. [AI] …")과 다르게 두어 로그 파서가 헷갈리지 않게 한다.
// 링크 상태를 함께 남겨 두면 "정상일 때 보통 몇 개가 살아남는지" 기준을 잡을 수 있다.
function logCandidates(items, title = "", offset = 0) {
  if (title) console.log(`${title} ${items.length}건`);
  const no = (i) => `(c${String(offset + i + 1).padStart(2, "0")})`;
  items.forEach((it, i) => {
    console.log(`  ${no(i)} [${it.category}] ${it.headline}${LINK_TAG[it.linkStatus] ?? ""}`);
  });
  // 검색 대체 링크가 된 후보마다 사유, 기사로 인정하지 못한 주소, 메일에 들어갈 검색어를 남긴다.
  // 같은 사유가 반복되면(예: 특정 사이트의 영상·섹션 페이지) 기사 판별 규칙을 손볼 근거가 된다.
  const fallbacks = items.map((it, i) => ({ it, i })).filter(({ it }) => it.linkStatus === "fallback");
  if (fallbacks.length === 0) return;
  console.log(`[link] 검색 대체 링크 ${fallbacks.length}건 (사유 | 원래 주소 | 검색어)`);
  for (const { it, i } of fallbacks) {
    const f = it.linkFallback || {};
    const label = FALLBACK_REASON_LABEL[f.reason] || f.reason || "사유 미상";
    console.log(`  ${no(i)} ${label} | ${f.detail || "-"} | ${f.query || "-"}`);
  }
}

// 이전 브리핑과 비교하는 판정 함수. 부를 때마다 판정 결과를 로그에, 사용량을 비용에 남긴다.
function judgeWith(previous) {
  return async (items) => {
    const report = await runShadowJudgments(items, previous);
    console.log(formatShadowReport(report));
    recordUsage({
      provider: "typesafe", model: report.model || "jev", stage: "judge",
      input: report.usage?.input_tokens || 0, output: report.usage?.output_tokens || 0,
    });
    return report;
  };
}

async function runBriefing({ today, history, ledger, run }) {
  // 1. 뉴스 수집 (fetchNews 내부에 자체 재시도+폴백이 있어 추가 래핑 불필요)
  //    Jev 선별이 켜져 있으면 목표보다 많이(config.candidates) 받아 재탕·중복을 뺀 자리를 채운다.
  const shadow = isJudgeEnabled() && !JEV_SELECT; // 판정만 기록하고 메일은 수집 결과 그대로
  const active = isJudgeEnabled() && JEV_SELECT;
  const want = active ? config.candidates : config.total;
  console.log(`📡 뉴스 수집 중... (모드: ${active ? "Jev 선별" : shadow ? "Jev 섀도" : "분야 배분만"})`);
  // 최근 발송 헤드라인을 수집 요청에 넣어 같은 사건을 처음부터 덜 모으게 한다 (최종 재탕 판정은 Jev가 14일치로)
  const recent = recentHeadlines(history, today);
  const news = await fetchNews({ want, recent });
  run.model = news.model;
  console.log(
    `✓ ${news.items.length}개 후보 수집 완료 (모델: ${news.model}, ` +
    `실제 기사 링크 ${news.stats.real}/${news.stats.total}, 검색 폴백 ${news.stats.fallback})`
  );
  logCandidates(news.items);
  console.log("");

  // 2. TypeSafe(Jev) 판정 → 선별 → 모자란 분야 보충. 판정이나 보충이 실패해도 그때까지의 선별로 발송은 지킨다.
  const judge = isJudgeEnabled() ? judgeWith(previousHeadlines(history, today)) : null;
  if (!judge) console.log("[judge] TYPESAFE_API_KEY 없음 → 판정 없이 분야 배분만 맞춥니다");
  else console.log(`🧪 TypeSafe 판정 중... (${shadow ? "섀도: 기록만" : "재탕·중복 제거 적용"})`);
  let report = null;
  let selection = null;
  let topup = null;
  if (shadow) {
    report = await judge(news.items).catch((e) => {
      console.error(`[judge] 판정 실패 (메일 발송에는 영향 없음): ${e.message}`);
      return null;
    });
    news.items = news.items.slice(0, config.total);
  } else {
    const picked = await judgeAndSelect({
      items: news.items,
      judge,
      topup: async (short, existing) => {
        const extra = await fetchTopup({ model: news.model, short, existing, recent });
        if (extra.length) logCandidates(extra, "추가 후보", existing.length);
        return extra;
      },
    });
    ({ report, selection, topup } = picked);
    console.log(formatSelection(selection, picked.items));
    news.items = selection.selected;
  }

  if (report) {
    try {
      await mkdir(OUT_DIR, { recursive: true });
      const file = `${OUT_DIR}/judge-${today}.json`;
      const body = {
        date: today,
        ...report,
        mode: shadow ? "shadow" : "active",
        topup, // { short: [{ key, need }], added } | null
        selection: selection && {
          candidates: selection.candidates,
          removed: selection.removed,
          unused: selection.unused,
          counts: selection.counts,
          selected_candidate_indices: selection.selected.map((it) => it.candidateIndex),
        },
      };
      await writeFile(file, JSON.stringify(body, null, 2));
      console.log(`[judge] 리포트 저장: ${file}`);
    } catch (e) {
      console.error(`[judge] 리포트 저장 실패: ${e.message}`);
    }
  }
  console.log("");

  // 발송 목록 (이 형식 "NN. [카테고리] 헤드라인"을 백테스트 로그 파서가 읽는다)
  console.log(`📬 발송 목록 ${news.items.length}건`);
  news.items.forEach((it, i) => {
    console.log(`  ${String(i + 1).padStart(2, "0")}. [${it.category}] ${it.headline}${LINK_TAG[it.linkStatus] ?? ""}`);
  });
  console.log("");
  // 빈 메일이라도 보내면 이력에 "발송함"으로 남아 그날의 다음 예약 실행까지 건너뛴다. 실패로 끝내 다시 시도하게 한다
  if (news.items.length === 0) throw new Error("실을 기사가 0건이라 메일을 보내지 않습니다");

  // 3. 이메일 구성. 푸터에 이번 실행까지의 API 비용(추정)과 월 환산을 싣는다.
  const preview = buildRunRecord({ date: today, trigger: process.env.GITHUB_EVENT_NAME, sent: !SKIP_EMAIL, model: news.model });
  const overview = costOverview([...ledger, preview], today);
  news.costLine = formatCostLine(preview, overview);
  news.costAlert = isOverBudget(overview)
    ? `API 비용 월 환산 $${overview.monthlyRunRate.toFixed(2)} — 기준 $${overview.alertUsd.toFixed(2)} 초과. ` +
      `Haiku 5.5로 바꾸는 것을 검토하세요 (Variables의 MODEL → claude-haiku-5-5).`
    : null;
  const html = buildEmailHTML(news);
  const text = buildEmailText(news);
  const subject = buildSubject(news);
  console.log(`📧 제목: ${subject}`);

  if (SKIP_EMAIL) {
    console.log("SKIP_EMAIL 설정 → 발송과 이력 갱신을 생략합니다.");
    return;
  }

  // 4. 발송 (자체 재시도가 없으므로 일시 실패 대비 withRetry로 감쌈)
  if (!TO_EMAIL) throw new Error("TO_EMAIL 환경변수가 없습니다 (GitHub Secrets에 수신 주소를 등록하세요)");
  console.log("발송 중...");
  // 같은 실행에서 재시도할 때 동일한 키를 사용해 중복 발송을 막는다.
  const idempotencyKey = `morning-tech-briefing/${randomUUID()}`;
  const result = await withRetry(
    () => sendEmail({
      to: TO_EMAIL,
      from: FROM_EMAIL,
      subject,
      html,
      text,
      idempotencyKey,
    }),
    "send-email"
  );
  console.log(`✓ 발송 완료 (id: ${result.id})`);
  run.sent = true;

  // 5. 발송한 헤드라인을 이력에 기록 (다음 날 재탕 판정의 근거)
  try {
    const days = await appendHistory(history, today, news.items);
    console.log(`[history] ${today} 기록 완료 (보관 ${days.length}일)`);
  } catch (e) {
    console.error(`[history] 기록 실패: ${e.message}`);
  }
}

main().catch((e) => {
  console.error("");
  console.error("❌ 실패:", e.message);
  process.exit(1);
});
