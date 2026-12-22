// src/judge.mjs
// TypeSafe(Jev) 판정: 수집된 뉴스에 대해 코드로는 못 하는 "의미 판단"을 묻는다. 메일 내용은 바꾸지 않고
// 확률만 돌려준다. 무엇을 뺄지는 select.mjs가 이 결과로 정한다 (JEV_SELECT=shadow면 기록만 하고 선별하지 않음).
// "shadow"라는 이름은 선별을 켜기 전 기록만 하던 때의 것으로, 로그 표시([shadow])를 백테스트 도구가 읽어서 그대로 둔다.
//
// 판정 4종
//   1. 같은 날 중복   : 후보 쌍마다 "같은 사건인가" (Noul)      → 후보 20건이면 질문 190개 (요청당 190개까지)
//   2. 전날 재탕      : "이전 브리핑에 이미 나온 사건인가" (Noul) → 항목별 요청
//   3. 독자 관련도    : 독자 프로필 기준 중요도 0~3 (Score)      → 항목별 요청
//   4. 카테고리 재분류: AI/XR/우주/로봇 중 택1 (Choice)          → 3과 같은 요청
//
// 설계 근거(docs.typesafe.ai 및 SKILL.md):
//   - 서로 독립인 질문은 같은 state에 묶어 한 요청으로 보내면 병렬 처리된다.
//   - 질문에 불필요한 state 필드가 있으면 정확도가 떨어진다 → 재탕 판정만 이전 헤드라인을 state에 넣는다.
//   - 날짜 비교는 모델이 약하다 → 날짜는 참고 표시일 뿐 판정 기준으로 쓰지 않는다.
//   - 질문은 문자 그대로 읽는다 → 지시문에 "같은 사건"의 정의와 반례를 명시한다.

import { config } from "./config.mjs";

export function isJudgeEnabled() {
  return Boolean(process.env.TYPESAFE_API_KEY);
}

// 환경변수의 기준 확률. 비어 있으면 기본값, 0~1 숫자가 아니면 경고를 남기고 기본값
// (오타가 NaN이 되면 비교가 늘 거짓이라 그 판정이 조용히 꺼진다)
function thresholdFromEnv(name, fallback) {
  const raw = String(process.env[name] ?? "").trim();
  if (!raw) return fallback;
  const v = Number(raw);
  if (Number.isFinite(v) && v >= 0 && v <= 1) return v;
  console.log(`::warning title=${name} 값 오류::'${raw}'을 0~1 사이 숫자로 읽지 못해 기본값 ${fallback}을 씁니다`);
  return fallback;
}

// 제거·표시 기준 확률 (판정 자체는 확률 그대로 저장)
export const DUP_THRESHOLD = thresholdFromEnv("DUP_THRESHOLD", 0.7);       // 같은 사건 쌍
// 이전 브리핑 재탕. 2026-11-07 백테스트(운영 판정이 남은 발송 475건)에서 0.6~0.7은 16건 중 15건이 실제 재탕,
// 0.5~0.6은 12건 중 절반이 "예정→실제" 같은 새 전개라 0.7에서 0.6으로 낮췄다. Variables의 REPEAT_THRESHOLD로 조정
export const REPEAT_THRESHOLD = thresholdFromEnv("REPEAT_THRESHOLD", 0.6);
export const GENERIC_THRESHOLD = thresholdFromEnv("GENERIC_THRESHOLD", 0.3); // "구체적 사건" 확률이 이 값 이하면 일반론
export const OFFTOPIC_THRESHOLD = thresholdFromEnv("OFFTOPIC_THRESHOLD", 0.7); // "해당 없음" 확률이 이 값 이상이면 주제 이탈

// 카테고리 재분류 선택지: briefing.config.json의 key와 description을 그대로 쓴다.
// description이 없으면 라벨만으로 판정한다(null = 설명 없는 선택지).
// 어느 카테고리에도 안 맞는 후보(예: 헬기 조달 기사)를 잡기 위해 "해당 없음" 선택지를 둔다.
export const NONE_KEY = "none";
const CATEGORY_CRITERIA = {
  ...Object.fromEntries(config.categories.map((c) => [c.key, c.description ?? null])),
  [NONE_KEY]: `Outside every section of this briefing. The main subject is not any of: ${config.categories.map((c) => c.key).join(", ")} (for example general military procurement, finance, or consumer news that only mentions these fields in passing).`,
};

// 독자 프로필은 개인정보라 코드에 두지 않는다. 환경변수 READER_PROFILE(Secrets 권장)에
// JSON 한 줄 또는 자유 텍스트로 넣는다. 없으면 아래 일반 프로필로 판정한다.
// 예) {"role":"...","strong_interests":["..."],"weak_interests":["..."]}
const DEFAULT_READER_PROFILE = {
  role: "A professional who follows global technology news",
  briefing_purpose: `Daily global news briefing on: ${config.topicLabel}`,
  strong_interests: [
    "major model, product, and platform launches",
    "large investments, deals, and policy decisions that shape the industry",
    "technology strategy and industrial applications",
  ],
  weak_interests: ["consumer gadget rumors", "entertainment or gaming-only news", "minor product updates"],
};

export function loadReaderProfile(raw = process.env.READER_PROFILE) {
  const text = (raw || "").trim();
  if (!text) return { profile: DEFAULT_READER_PROFILE, source: "default" };
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object") return { profile: parsed, source: "env:json" };
  } catch {
    // JSON이 아니면 자유 텍스트 프로필로 그대로 사용
  }
  return { profile: text, source: "env:text" };
}

const { profile: READER_PROFILE, source: READER_PROFILE_SOURCE } = loadReaderProfile();

const SAME_EVENT_RULE = {
  same_event: "Both describe the same concrete occurrence: the same announcement, launch, deal, funding round, report, incident, or statement, even if the wording, emphasis, or source differs.",
  not_same_event: "They merely share a topic, company, technology, or theme; or one is a genuinely new development (a new date, a new deal, a follow-up reaction) that the other does not contain.",
};

// 비어 있는 필드는 넣지 않는다 (불필요한 state 필드는 판정 정확도를 떨어뜨린다; 백테스트는 헤드라인만 있음)
function candidateView(it) {
  const v = {};
  for (const k of ["category", "headline", "summary", "source"]) {
    if (typeof it[k] === "string" && it[k].trim()) v[k] = it[k];
  }
  return v;
}

// 한 요청에 담는 쌍 질문 수. 후보 20건(쌍 190개)까지는 한 요청으로 보내 온 실적이 있고, 보충으로 후보가 늘면 나눠 보낸다
export const MAX_PAIRS_PER_REQUEST = 190;

// 1. 같은 날 중복: 쌍별 Noul (쌍이 많으면 여러 요청으로 나눔)
async function judgeDuplicates({ client, noul }, items) {
  const candidates = items.map((it, index) => ({ index, headline: it.headline, summary: it.summary }));
  const all = [];
  for (let i = 0; i < candidates.length; i++) for (let j = i + 1; j < candidates.length; j++) all.push([i, j]);
  const chunks = [];
  for (let k = 0; k < all.length; k += MAX_PAIRS_PER_REQUEST) chunks.push(all.slice(k, k + MAX_PAIRS_PER_REQUEST));
  const responses = await Promise.all(chunks.map((chunk) => client.systemOne({
    state: { candidates },
    questions: Object.fromEntries(chunk.map(([i, j]) => [`same_${i}_${j}`, noul(
      {
        question: `Do \`candidates[${i}]\` and \`candidates[${j}]\` report the same underlying news event?`,
        rule: SAME_EVENT_RULE,
      },
      { true: SAME_EVENT_RULE.same_event, false: SAME_EVENT_RULE.not_same_event }
    )])),
  })));
  const pairs = responses.flatMap((res) => Object.entries(res.answers).map(([key, ans]) => {
    const [, i, j] = key.split("_").map(Number);
    return { i, j, prob: ans.noul };
  }));
  return { pairs, usages: responses.map((r) => r.usage), model: responses[0]?.model };
}

// 3+4. 독자 관련도 + 카테고리: 항목별 한 요청 (state는 후보 하나만)
async function judgeItem({ client, noul, score, choice }, it) {
  const res = await client.systemOne({
    state: { candidate: candidateView(it), reader: READER_PROFILE },
    questions: {
      relevance: score(
        "How important is the news in `candidate` for the reader described in `reader`? Judge by the substance of the event against the reader's stated role and interests, not by the wording of the headline.",
        [
          "Level 0: Not useful to this reader. Matches the reader's weak interests, or is generic commentary with no concrete event.",
          "Level 1: General news worth a glance. A real event within the briefing's topics, but with no plausible link to the reader's role or strong interests.",
          "Level 2: Significant development the reader should know. A major model, product, launch, policy, or deal with plausible implications for the reader's field or strong interests.",
          "Level 3: Directly relevant. Concerns the reader's stated industry or strong interests head-on, or is a strategic shift large enough that the reader's organization would need to respond.",
        ]
      ),
      category: choice(
        `Which section of the briefing does \`candidate\` belong to? Choose by the main subject of the event, not by which technologies are mentioned in passing. Choose "${NONE_KEY}" only when the main subject fits no section.`,
        CATEGORY_CRITERIA
      ),
      concrete: noul(
        {
          question: "Does `candidate` report a concrete news event?",
          concrete_event: "A specific announcement, launch, deal, funding, decision, regulation, incident, test result, or published report with an identifiable actor, that happened or was announced at a specific time.",
          not_concrete: "Generic commentary, a trend explainer, an opinion or forecast piece, a listicle or roundup, an evergreen overview, or a vague claim with no identifiable actor or occurrence.",
        },
        { true: "Yes: a concrete, datable event with an identifiable actor.", false: "No: generic commentary, trend piece, overview, or forecast without a concrete occurrence." }
      ),
    },
  });
  return {
    relevance: res.answers.relevance,
    category: res.answers.category,
    concrete: res.answers.concrete,
    usage: res.usage,
    model: res.model,
  };
}

// 2. 전날 재탕: 항목별 한 요청 (state에 이전 헤드라인 포함)
async function judgeRepeat({ client, noul }, it, previous) {
  if (previous.length === 0) return null;
  const res = await client.systemOne({
    state: { candidate: candidateView(it), previous_headlines: previous },
    questions: {
      repeated: noul(
        {
          question: "Was the event in `candidate` already covered by any entry in `previous_headlines`, which are headlines this reader received in earlier daily briefings?",
          rule: SAME_EVENT_RULE,
          note: "The dates are for reference only. Judge by whether the event itself is the same.",
        },
        { true: "Yes: the same event as at least one previous headline.", false: "No: a new event, or only the same topic or company as before." }
      ),
    },
  });
  return { prob: res.answers.repeated.noul, usage: res.usage, model: res.model };
}

// 전체 실행. 실패는 호출 측에서 잡아 메일 발송에 영향이 없게 한다.
export async function runShadowJudgments(items, previous, { fetch: fetchImpl } = {}) {
  // SDK는 실제로 부를 때 불러온다. 이 파일의 기준 확률을 쓰는 테스트가 npm 설치 없이도 돌아야 하기 때문이다
  const { TypeSafeClient, choice, noul, score } = await import("@typesafe-ai/sdk");
  const client = new TypeSafeClient({
    timeout: 15000,
    logLevel: "warn",
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });
  const jev = { client, choice, noul, score };
  const started = Date.now();

  const [dup, perItem, repeats] = await Promise.all([
    judgeDuplicates(jev, items),
    Promise.all(items.map((it) => judgeItem(jev, it))),
    Promise.all(items.map((it) => judgeRepeat(jev, it, previous))),
  ]);

  const usage = { requests: 0, input_tokens: 0, output_tokens: 0 };
  const addUsage = (u) => {
    if (!u) return;
    usage.requests += 1;
    usage.input_tokens += u.input_tokens || 0;
    usage.output_tokens += u.output_tokens || 0;
  };
  dup.usages.forEach(addUsage);
  perItem.forEach((r) => addUsage(r.usage));
  repeats.forEach((r) => addUsage(r?.usage));

  const judged = items.map((it, index) => ({
    index,
    position: index + 1, // 메일에 실린 순서
    category: it.category,
    headline: it.headline,
    source: it.source,
    url: it.url,
    linkStatus: it.linkStatus,
    linkFallback: it.linkFallback, // 검색 대체 링크일 때만: { reason, detail, query }
    gemini_importance: it.importance,
    relevance: {
      score: perItem[index].relevance.score,
      confidence: perItem[index].relevance.confidence,
      probabilities: perItem[index].relevance.probabilities,
    },
    category_judged: {
      choice: perItem[index].category.choice,
      confidence: perItem[index].category.confidence,
      // "해당 없음"은 재분류 제안이 아니라 주제 이탈 신호로 따로 다룬다
      changed: perItem[index].category.choice !== it.category && perItem[index].category.choice !== NONE_KEY,
    },
    offtopic: {
      prob: perItem[index].category.probabilities?.[NONE_KEY] ?? 0,
      flagged: (perItem[index].category.probabilities?.[NONE_KEY] ?? 0) >= OFFTOPIC_THRESHOLD,
    },
    concrete: {
      prob: perItem[index].concrete.noul,
      flagged: perItem[index].concrete.noul <= GENERIC_THRESHOLD, // 일반론으로 표시
    },
    repeat: repeats[index] ? { prob: repeats[index].prob, flagged: repeats[index].prob >= REPEAT_THRESHOLD } : null,
  }));

  const duplicates = dup.pairs
    .filter((p) => p.prob >= DUP_THRESHOLD)
    .sort((a, b) => b.prob - a.prob);

  // 제안 순서: 주제 이탈·일반론·재탕·중복 쌍의 뒤쪽(j)을 뺀 뒤 관련도 점수 내림차순 (동점이면 원래 순서)
  const dropped = new Set();
  for (const j of judged) if (j.offtopic.flagged || j.concrete.flagged || j.repeat?.flagged) dropped.add(j.index);
  for (const p of duplicates) if (!dropped.has(p.i)) dropped.add(p.j);
  const proposed = judged
    .filter((j) => !dropped.has(j.index))
    .sort((a, b) => b.relevance.score - a.relevance.score || a.index - b.index)
    .map((j) => j.index);

  return {
    mode: "shadow",
    model: dup.model || perItem[0]?.model || null,
    reader_profile_source: READER_PROFILE_SOURCE, // 프로필 내용은 리포트에 남기지 않는다

    thresholds: { duplicate: DUP_THRESHOLD, repeat: REPEAT_THRESHOLD, generic: GENERIC_THRESHOLD, offtopic: OFFTOPIC_THRESHOLD },
    elapsed_ms: Date.now() - started,
    usage,
    previous_headlines: previous.length,
    items: judged,
    duplicate_pairs_all: dup.pairs,
    duplicates,
    dropped: [...dropped].sort((a, b) => a - b),
    proposed_order: proposed,
  };
}

// 콘솔용 요약 (Actions 로그에서 바로 읽을 수 있게)
export function formatShadowReport(rep) {
  const lines = [];
  lines.push(
    `[shadow] 모델 ${rep.model}, 요청 ${rep.usage.requests}회, 입력 ${rep.usage.input_tokens} 토큰, ` +
    `${(rep.elapsed_ms / 1000).toFixed(1)}초, 이전 헤드라인 ${rep.previous_headlines}개, ` +
    `독자 프로필 ${rep.reader_profile_source}`
  );
  lines.push("[shadow] 항목별 판정 (관련도 0~3 / 카테고리 / 사건성 / 이탈 / 재탕확률)");
  for (const j of rep.items) {
    const cat = j.category_judged.changed ? `${j.category}→${j.category_judged.choice}` : j.category;
    const rep_ = j.repeat ? `재탕 ${j.repeat.prob.toFixed(2)}${j.repeat.flagged ? "⚠️" : ""}` : "재탕 -";
    const con = `사건 ${j.concrete.prob.toFixed(2)}${j.concrete.flagged ? "⚠️" : ""}`;
    const off = `이탈 ${j.offtopic.prob.toFixed(2)}${j.offtopic.flagged ? "⚠️" : ""}`;
    lines.push(
      `  ${String(j.position).padStart(2, "0")}. 관련도 ${j.relevance.score.toFixed(2)} ` +
      `(conf ${j.relevance.confidence.toFixed(2)}) [${cat}] ${con} ${off} ${rep_} | ${j.headline}`
    );
  }
  if (rep.duplicates.length) {
    lines.push(`[shadow] 같은 날 중복 의심 (확률 ≥ ${rep.thresholds.duplicate}):`);
    for (const p of rep.duplicates) {
      lines.push(`  ${p.prob.toFixed(2)}: #${p.i + 1} ↔ #${p.j + 1}`);
    }
  } else {
    lines.push("[shadow] 같은 날 중복 의심 없음");
  }
  lines.push(
    `[shadow] 제안 순서: ${rep.proposed_order.map((i) => `#${i + 1}`).join(" ")}` +
    (rep.dropped.length ? `  (제외: ${rep.dropped.map((i) => `#${i + 1}`).join(" ")})` : "")
  );
  return lines.join("\n");
}
