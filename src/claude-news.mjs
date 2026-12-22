// src/claude-news.mjs
// Claude + 웹 검색 도구로 뉴스 후보를 모은다. 재시도·가드·링크 처리는 fetch-news.mjs가 맡는다.
//
// Gemini 그라운딩과 달리 검색 결과에 발행처의 실제 기사 주소와 page_age(페이지 갱신 시점)가
// 그대로 오므로, 모델이 쓴 URL을 검색 결과 목록과 대조해 "검색으로 확인된 기사"인지 코드로 판별한다.

import { config, quotasFor, normalizeCategory } from "./config.mjs";
import { recordUsage, estimateUsd } from "./cost.mjs";
import { recentBlock, recentRule } from "./history.mjs";

export function isClaudeModel(model) {
  return /^claude-/i.test(String(model || ""));
}

// 기본 검색(web_search_20250305)을 쓴다. 검색 결과를 코드로 거르는 동적 필터링(web_search_20260209)은
// 토큰은 적게 들지만, 2026-10-08 실측(Sonnet 5.5, 4회)에서 검색 코드가 자주 오류를 내 검색 한도만
// 소진하고 기사를 10~12건밖에 못 모았다(분야별 분할 호출에선 XR·로봇 0건).
// 기본 검색 + 프롬프트 캐싱은 같은 날 16건(분야 고르게), 1회 약 $0.83이었다. NEWS_SEARCH_TOOL로 바꿀 수 있다.
export function webSearchToolFor() {
  return String(process.env.NEWS_SEARCH_TOOL || "").trim() || "web_search_20250305";
}

function intEnv(name, fallback) {
  const raw = String(process.env[name] ?? "").trim();
  return raw !== "" && Number.isFinite(Number(raw)) ? Math.max(1, Math.floor(Number(raw))) : fallback;
}

// 검색 한 번에 $0.01. 한도를 넘긴 검색은 실패로 돌아오므로 프롬프트에도 같은 숫자를 알려 준다.
export const searchBudget = () => intEnv("NEWS_MAX_SEARCHES", 25);
// 선별 뒤에 분야가 모자랄 때 그 분야만 더 찾는 보충 요청의 검색 횟수: 분야마다 6회, 합쳐서 NEWS_TOPUP_SEARCHES(기본 24)까지.
// 0이면 보충 안 함. 예전에는 분야 수와 상관없이 10회였는데, 2026-11-21~12-22에 한 분야를 찾은 날은 부탁한 23건 중
// 19건을 찾았지만 네 분야를 한꺼번에 찾은 날은 51건 중 16건에 그쳤다.
const TOPUP_SEARCHES_PER_CATEGORY = 6;
export const topupBudget = (categories) => {
  const raw = String(process.env.NEWS_TOPUP_SEARCHES ?? "").trim();
  const cap = raw !== "" && Number.isFinite(Number(raw)) ? Math.max(0, Math.floor(Number(raw))) : 24;
  return Math.min(cap, categories * TOPUP_SEARCHES_PER_CATEGORY);
};
const effortLevel = () => String(process.env.NEWS_EFFORT || "medium").trim().toLowerCase();
// 서버 쪽 검색 루프는 10회 반복마다 pause_turn으로 멈춘다. 그대로 돌려보내 이어 가게 하는 횟수 상한.
const MAX_CONTINUATIONS = 5;
// 요청 하나(이어 받기 포함)를 기다리는 시간. 2026-11-21~12-22 발송 32번은 본 요청과 보충을 합쳐 59~101초에 끝났다.
// SDK의 timeout은 응답이 시작될 때까지만 재서, 받던 중에 멈추면 작업 제한 시간(25분)까지 매달린다.
// 본 요청이 세 번 멈춰도 백업 모델로 넘길 시간이 남게 정했다.
const MAIN_TIMEOUT_MIN = 5;
const TOPUP_TIMEOUT_MIN = 3;

// 본 요청이 받는 기사의 게시 시점 한도(시간). 보충은 여기에 24시간을 더한다. 일·월요일 아침(KST)에서 48시간을 거슬러 가면
// 미국·유럽의 평일이 하루도 다 들어가지 않거나 하루뿐이라 하루 넓힌다. 2026-11-21~12-22에 본 요청이 모은 건수는
// 일·월 평균 10건, 화~금 평균 15건이었고, 건수나 분야가 모자란 채 나간 10일 중 7일이 일·월이었다.
export function freshnessHours(todayKst) {
  const weekday = new Date(`${todayKst}T00:00:00Z`).getUTCDay(); // 0 일요일, 1 월요일
  return weekday <= 1 ? 72 : 48;
}

// 항목 형식 (본 요청·보충 요청 공용). fetch-news.mjs의 "### N" 파서가 이 줄들을 읽는다.
function itemFormat(firstNo, category) {
  return `### ${firstNo}
카테고리: ${category}
헤드라인: 한국어 헤드라인 (60자 이내)
요약: 핵심 내용 요약 (100~150자 한국어). 검색으로 확인한 사실만 쓰고, 기사에 있는 구체적 수치·고유명사를 포함하세요.
출처: 출처 언론사명
URL: 검색 결과에 나온 그 기사의 주소 그대로
검색어: 원문 기사를 다시 찾을 수 있는 키워드 3~4개. 원문 기사 제목에 나오는 회사·제품·인물 같은 고유명사 위주로, 원문 기사의 언어 그대로 씁니다 (영어 기사면 영어).
중요도: high`;
}

export function buildClaudePrompt(cfg = config, want = cfg.total, budget = searchBudget(), recent = [], maxAge = 48) {
  const quotas = quotasFor(want, cfg);
  const allowed = cfg.categories.map((c) => c.key).join(", ");
  const scope = cfg.categories
    .map((c) => `- ${c.key} ${quotas.find((q) => q.key === c.key)?.count ?? 0}건${c.description ? `: ${c.description}` : ""}`)
    .join("\n");
  return `당신은 글로벌 테크 뉴스 에디터입니다.
웹 검색으로 ${cfg.searchScope} 최신 글로벌 주요 뉴스 ${want}건을 찾아, 각 뉴스를 아래 형식의 항목으로 정리하세요.

분야와 권장 건수:
${scope}

${recentBlock(recent)}${itemFormat(1, cfg.categories[0].key)}

규칙:
- 게시 시점: 오늘(KST) 기준 최근 24시간 이내 기사를 우선하고, 모자라면 ${maxAge}시간 이내 기사로 채웁니다. 그보다 오래됐거나 게시 시점을 확인할 수 없는 기사는 넣지 않습니다.
- URL은 검색 결과에 실제로 나온 개별 기사 주소만 씁니다. 홈페이지·섹션 페이지·추측한 주소는 쓰지 않습니다.
- 출처는 처음 보도한 언론사나 회사·기관의 공식 발표를 우선하고, 다른 기사를 옮겨 실은 집계·요약 사이트는 피합니다.
- 여러 소식을 묶은 요약 페이지(뉴스레터, "오늘의 AI 뉴스" 모음 등)의 주소는 쓰지 않습니다. 거기서 본 소식은 원 기사를 다시 검색해 그 주소를 씁니다.
- 분야별 권장 건수를 채우는 것을 우선합니다. 한 분야의 기사가 모자라면 그 분야를 다른 검색어(회사·제품 이름, 영어 검색어 등)로 다시 검색합니다.
- 웹 검색은 최대 ${budget}회까지 쓸 수 있고, 한도를 넘기면 그 검색은 실패합니다. 분야마다 고르게 나눠 쓰세요.
- 카테고리는 반드시 ${allowed} 중 하나, 중요도는 high 또는 medium
- 각 항목은 "### 번호"로 시작하고, 위 일곱 줄만 씁니다. 머리말·맺음말·표는 쓰지 않습니다.
- 서로 다른 뉴스여야 하며, 같은 사건을 두 번 넣지 않습니다.${recentRule(recent)}`;
}

// 인증: ANTHROPIC_API_KEY(워크스페이스 전용 키 권장). 여러 워크스페이스용 개인 키라면
// ANTHROPIC_WORKSPACE_ID도 함께 주면 요청마다 워크스페이스 헤더를 붙인다.
// 키가 없으면 SDK가 Workload Identity Federation 환경변수(ANTHROPIC_FEDERATION_RULE_ID 등)를 찾는다.
export function hasClaudeCredentials(env = process.env) {
  const has = (k) => String(env[k] ?? "").trim() !== "";
  return has("ANTHROPIC_API_KEY") || has("ANTHROPIC_AUTH_TOKEN") || has("ANTHROPIC_PROFILE") ||
    (has("ANTHROPIC_FEDERATION_RULE_ID") && has("ANTHROPIC_ORGANIZATION_ID"));
}

// SDK는 실제로 부를 때 불러온다. scripts/check.sh의 테스트가 npm 설치 없이도 돌아야 하기 때문이다 (CI와 새 클라우드 세션).
let client = null;
async function claudeClient() {
  if (client) return client;
  if (!hasClaudeCredentials()) {
    const e = new Error("Anthropic 인증 정보가 없습니다 (Secrets에 ANTHROPIC_API_KEY를 등록하세요)");
    e.status = 401;
    throw e;
  }
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const workspace = String(process.env.ANTHROPIC_WORKSPACE_ID || "").trim();
  const apiKey = String(process.env.ANTHROPIC_API_KEY || "").trim();
  client = new Anthropic({
    // 과부하(529)·한도(429)는 fetch-news.mjs의 재시도 루프가 20~60초씩 기다리며 처리한다
    maxRetries: 1,
    timeout: 10 * 60 * 1000,
    ...(apiKey && workspace ? { defaultHeaders: { "anthropic-workspace-id": workspace } } : {}),
  });
  return client;
}

// URL 비교용 정규화: 프로토콜·www·끝 슬래시·추적 파라미터를 무시한다.
export function normalizeUrl(u) {
  try {
    const x = new URL(u);
    x.hash = "";
    for (const k of [...x.searchParams.keys()]) {
      if (/^(utm_|ref$|fbclid$|gclid$)/i.test(k)) x.searchParams.delete(k);
    }
    return (x.hostname.replace(/^www\./, "") + x.pathname.replace(/\/+$/, "") + x.search).toLowerCase();
  } catch {
    return String(u || "").trim().toLowerCase();
  }
}

// page_age("3 hours ago", "October 7, 2026" 등)를 기준 시각에서 몇 시간 전인지로 바꾼다. 모르면 null.
export function pageAgeHours(pageAge, now = Date.now()) {
  if (!pageAge) return null;
  const m = String(pageAge).match(/(\d+)\s*(minute|min|hour|hr|day|week|month|year)s?\s+ago/i);
  if (m) {
    const n = Number(m[1]);
    const u = m[2].toLowerCase();
    if (u.startsWith("min")) return n / 60;
    if (u.startsWith("h")) return n;
    if (u.startsWith("d")) return n * 24;
    if (u.startsWith("w")) return n * 168;
    if (u.startsWith("mo")) return n * 720;
    return n * 8760;
  }
  if (/yesterday/i.test(pageAge)) return 24;
  const t = Date.parse(pageAge);
  return Number.isNaN(t) ? null : Math.max(0, (now - t) / 3600000);
}

// 응답 블록들을 하나의 텍스트로 잇고(인용 위치 포함), 검색 결과 목록을 모은다.
// 검색 호출 등으로 끊긴 뒤의 텍스트는 새 줄에서 시작하게 해 "### N" 머리를 놓치지 않는다.
export function collectResponse(responses) {
  let text = "";
  const spans = [];
  const results = new Map();
  const queries = [];
  const searchErrors = [];
  for (const res of responses) {
    let gap = true;
    for (const b of res.content || []) {
      if (b.type !== "text") {
        gap = true;
        if (b.type === "server_tool_use" && b.name === "web_search") queries.push(b.input?.query);
        if (b.type === "web_search_tool_result") {
          if (Array.isArray(b.content)) {
            for (const r of b.content) if (r?.url) results.set(normalizeUrl(r.url), r);
          } else if (b.content?.error_code) {
            searchErrors.push(b.content.error_code);
          }
        }
        continue;
      }
      if (gap && text && !text.endsWith("\n")) text += "\n";
      gap = false;
      const start = text.length;
      text += b.text;
      spans.push({ start, end: text.length, citations: (b.citations || []).map((c) => c.url).filter(Boolean) });
    }
  }
  return { text, spans, results, queries, searchErrors };
}

// 각 항목의 URL을 검색 결과와 대조한다.
//  - 모델이 쓴 URL이 검색 결과에 있으면 그 결과로 확인 (sourceVerified)
//  - 없으면 그 항목 문장에 붙은 인용(citations) 중 검색 결과에 있는 주소로 대체
//  - 둘 다 없으면 모델이 쓴 주소를 그대로 두고, 링크 처리 단계에서 접속 확인을 받게 한다
export function verifyAgainstResults(items, collected, now = Date.now()) {
  const { spans, results } = collected;
  for (const it of items) {
    const cited = [...new Set(spans
      .filter((s) => s.end > it._start && s.start < it._end)
      .flatMap((s) => s.citations))];
    let hit = it.url ? results.get(normalizeUrl(it.url)) : null;
    if (!hit) {
      const c = cited.find((u) => results.has(normalizeUrl(u)));
      if (c) hit = results.get(normalizeUrl(c));
    }
    if (hit) {
      it.url = hit.url;
      it.sourceVerified = true;
      it.pageAge = hit.page_age ?? null;
      it.ageHours = pageAgeHours(hit.page_age, now);
    } else {
      it.sourceVerified = false;
    }
  }
}

// usage 합산 (pause_turn으로 이어 받은 응답까지)
function sumUsage(responses) {
  const u = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, searches: 0, thinking: 0 };
  for (const r of responses) {
    u.input += r.usage?.input_tokens || 0;
    u.output += r.usage?.output_tokens || 0;
    u.cacheRead += r.usage?.cache_read_input_tokens || 0;
    u.cacheWrite += r.usage?.cache_creation_input_tokens || 0;
    u.searches += r.usage?.server_tool_use?.web_search_requests || 0;
    u.thinking += r.usage?.output_tokens_details?.thinking_tokens || 0;
  }
  return u;
}

// 보충: 재탕·중복을 뺀 선별 결과에서 모자란 분야만 더 찾는다 (select.mjs의 judgeAndSelect가 부른다).
// 첫 대화를 잇지 않고 짧은 새 대화로 보낸다. 첫 대화를 이으면 앞의 검색 결과 전체(30만 토큰 안팎)가
// 캐시에 다시 쓰여 1회 비용이 두 배($0.84 → $1.70, 2026-10-08 실측)가 됐다. 새 대화로는 $1.16.
// 기사가 드문 분야를 채우려는 것이라 게시 시점은 본 요청보다 하루 더 허용한다 (재탕은 Jev가 이력과 비교해 거른다).
// existing은 이미 모은 후보 전부(재탕으로 빠진 것까지)라, 빠진 기사를 다시 골라 오지 않는다.
export function buildTopupPrompt(short, existing, nextNo, budget, cfg = config, recent = [], maxAge = 72) {
  const scope = short
    .map((x) => {
      const c = cfg.categories.find((cat) => cat.key === x.key);
      return `- ${x.key} ${x.need}건${c?.description ? `: ${c.description}` : ""}`;
    })
    .join("\n");
  const taken = existing.map((it) => `- [${it.category}] ${it.headline} (${it.source})`).join("\n");
  return `당신은 글로벌 테크 뉴스 에디터입니다.
웹 검색으로 아래 분야의 최신 글로벌 주요 뉴스를 찾아, 각 뉴스를 아래 형식의 항목으로 정리하세요.

찾을 분야와 건수:
${scope}

이미 모은 기사 (같은 사건은 넣지 않습니다):
${taken}

${recentBlock(recent)}${itemFormat(nextNo, short[0].key)}

규칙:
- 게시 시점: 오늘(KST) 기준 최근 ${maxAge - 24}시간 이내 기사를 우선하고, 모자라면 ${maxAge}시간 이내 기사로 채웁니다. 그보다 오래됐거나 게시 시점을 확인할 수 없는 기사는 넣지 않습니다.
- URL은 검색 결과에 실제로 나온 개별 기사 주소만 씁니다. 홈페이지·섹션 페이지·추측한 주소는 쓰지 않습니다.
- 출처는 처음 보도한 언론사나 회사·기관의 공식 발표를 우선하고, 여러 소식을 묶은 요약 페이지의 주소는 쓰지 않습니다.
- 웹 검색은 최대 ${budget}회까지 쓸 수 있고, 한도를 넘기면 그 검색은 실패합니다.
- 중요도는 high 또는 medium
- 번호는 ${nextNo}번부터 이어 쓰고, 각 항목은 "### 번호"로 시작해 위 일곱 줄만 씁니다. 머리말·맺음말·표는 쓰지 않습니다.
- 찾지 못하면 찾은 만큼만 씁니다.${recentRule(recent)}`;
}

// 같은 항목이 두 번 나오거나 이미 모은 후보(existing)와 겹치면 앞의 것만 남긴다. 요약 페이지 주소는
// 여러 소식이 공유하므로 주소가 아니라 헤드라인으로만 비교한다.
function dedupeItems(items, isArticle, existing = []) {
  const keysOf = (it) => {
    const keys = [`h:${it.headline.replace(/\s+/g, "")}`];
    if (it.sourceVerified && isArticle(it.url)) keys.push(`u:${normalizeUrl(it.url)}`);
    return keys;
  };
  const seen = new Set(existing.flatMap(keysOf));
  return items.filter((it) => {
    const keys = keysOf(it);
    if (keys.some((k) => seen.has(k))) return false;
    keys.forEach((k) => seen.add(k));
    return true;
  });
}

// 안전 분류기가 요청을 거절하면 HTTP 200에 stop_reason "refusal"로 온다. 같은 요청은 또 거절되기 쉬워서
// fetch-news.mjs가 바로 백업 모델로 넘기도록 표시해 둔다.
function refusalError(msg) {
  const e = new Error(`Claude가 요청을 거절했습니다 (stop_reason: refusal, ${msg.stop_details?.category || "사유 미상"})`);
  e.refusal = true;
  return e;
}

// 한 번의 요청(검색 루프 포함)을 끝까지 받는다. 서버 검색 루프가 pause_turn으로 멈추면 그대로 이어 보낸다.
// 받은 응답은 responses에 쌓아, 중간에 실패해도 그때까지의 사용량을 비용에 넣을 수 있게 한다.
async function converse(client, { model, prompt, maxUses, todayKst, responses, timeoutMin }) {
  const conversation = [{ role: "user", content: `오늘은 ${todayKst} (KST)입니다.\n\n${prompt}` }];
  const tool = { type: webSearchToolFor(), name: "web_search", max_uses: maxUses };
  const signal = AbortSignal.timeout(timeoutMin * 60 * 1000);
  for (let turn = 0; turn < MAX_CONTINUATIONS; turn++) {
    const msg = await client.messages
      .stream({
        model,
        max_tokens: 32000,
        messages: conversation,
        tools: [tool],
        output_config: { effort: effortLevel() },
        // 자동 캐싱: 검색 루프가 결과 뒤에 캐시 지점을 넣어, 반복마다 다시 읽는 앞부분이 캐시 읽기
        // (Sonnet 5.5 기준 입력 단가의 5%)로 과금된다. 실측 입력 60만 토큰 중 41만이 캐시 읽기.
        cache_control: { type: "ephemeral" },
      }, { signal })
      .finalMessage()
      .catch((e) => {
        // 사용량은 응답이 끝나야 알 수 있어, 끊은 요청의 비용은 원장에 들어가지 않는다
        throw signal.aborted ? new Error(`Claude 응답이 ${timeoutMin}분 안에 끝나지 않아 중단했습니다 (이 요청의 비용은 집계에 빠짐)`) : e;
      });
    responses.push(msg);
    conversation.push({ role: "assistant", content: msg.content });
    if (msg.stop_reason !== "pause_turn") return;
  }
}

// 응답들에서 항목을 뽑아 출처를 확인한다. 항목이 하나도 없으면 throw (거절이면 refusal 표시).
function parseResponses(responses, { parseList, isArticle, existing = [] }) {
  const last = responses.at(-1);
  const refused = last?.stop_reason === "refusal";
  const collected = collectResponse(responses);
  if (!collected.text.trim()) {
    throw refused ? refusalError(last) : new Error(`Claude 텍스트 응답 없음. stop_reason: ${last?.stop_reason}`);
  }
  let parsed;
  try {
    parsed = parseList(collected.text);
  } catch (e) {
    throw refused ? refusalError(last) : e;
  }
  verifyAgainstResults(parsed.items, collected);
  for (const it of parsed.items) {
    delete it._start;
    delete it._end;
  }
  return { collected, items: dedupeItems(parsed.items, isArticle, existing) };
}

const countByCategory = (items) => {
  const counts = {};
  for (const it of items) counts[it.category] = (counts[it.category] || 0) + 1;
  return Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(" · ") || "없음";
};

// 비용은 대부분 검색 결과를 캐시에 쓰는 토큰이라, 새 입력·출력만 보면 왜 비싼지 알 수 없다
function formatUsage(usage, model, date) {
  const usd = estimateUsd({ model, ...usage }, date);
  return `토큰 새 입력 ${usage.input}·캐시 쓰기 ${usage.cacheWrite}·캐시 읽기 ${usage.cacheRead}·출력 ${usage.output}` +
    (usd == null ? "" : ` (약 $${usd.toFixed(2)})`);
}

// 검색 한도를 어디에 썼는지 남긴다. 후보가 적은 날 원인을 찾고 검색 규칙을 고칠 근거가 된다
function logQueries(label, queries) {
  const qs = queries.filter(Boolean);
  if (qs.length) console.log(`[fetch-news] ${label} 검색어 ${qs.length}개: ${qs.join(" | ")}`);
}

// Claude 호출 + 목록 파싱 + 출처 확인.
// parseList는 fetch-news.mjs의 "### N" 파서, isArticle은 기사 주소 판별 함수, client는 테스트용(기본: 실제 API).
// 반환 형태는 Gemini 경로와 같다: { items, chunkUris, finishReason, format }
export async function fetchClaudeItems(model, want, { todayKst, parseList, isArticle = () => true, recent = [], client = null }) {
  const budget = searchBudget();
  const responses = [];
  let result;
  try {
    await converse(client || await claudeClient(), {
      model, prompt: buildClaudePrompt(config, want, budget, recent, freshnessHours(todayKst)),
      maxUses: budget, todayKst, responses, timeoutMin: MAIN_TIMEOUT_MIN,
    });
    result = parseResponses(responses, { parseList, isArticle });
  } finally {
    // 실패한 시도라도 이미 받은 응답의 사용량은 비용에 넣는다
    if (responses.length) recordUsage({ provider: "anthropic", model, stage: "collect", ...sumUsage(responses) });
  }

  const { collected, items } = result;
  const usage = sumUsage(responses);
  const finishReason = responses.at(-1)?.stop_reason || "unknown";
  const verified = items.filter((it) => it.sourceVerified).length;
  const fresh = items.filter((it) => it.ageHours != null && it.ageHours <= 48).length;
  console.log(
    `[fetch-news] Claude ${model} (${webSearchToolFor()}, effort ${effortLevel()}): 검색 ${usage.searches}회` +
    `${collected.searchErrors.length ? ` (실패 ${collected.searchErrors.join(",")})` : ""}, 결과 URL ${collected.results.size}개 → ` +
    `항목 ${items.length}개 (${countByCategory(items)}), ` +
    `검색 결과로 확인된 주소 ${verified}개, 48시간 이내 ${fresh}개 | ${formatUsage(usage, model, todayKst)}`
  );
  logQueries("본 요청", collected.queries);
  if (finishReason === "refusal") {
    console.log("[fetch-news] ⚠️ 응답이 중간에 거절로 끊겨, 그때까지 쓴 항목만 사용합니다");
  }
  return { items, chunkUris: [...collected.results.values()].map((r) => r.url), finishReason, format: "list" };
}

// 선별 뒤 모자란 분야만 더 찾는다. short: [{ key, need }], existing: 이미 모은 후보 전부.
// 새 항목이 없으면 빈 목록을 돌려준다. API 오류는 그대로 throw (호출 측이 처음 선별한 목록으로 발송을 이어 간다).
export async function fetchClaudeTopup(
  model,
  { short, existing, recent = [], budget = topupBudget(short.length) },
  { todayKst, parseList, isArticle = () => true, client = null },
) {
  const responses = [];
  try {
    await converse(client || await claudeClient(), {
      model,
      prompt: buildTopupPrompt(short, existing, existing.length + 1, budget, config, recent, freshnessHours(todayKst) + 24),
      maxUses: budget, todayKst, responses, timeoutMin: TOPUP_TIMEOUT_MIN,
    });
  } finally {
    if (responses.length) recordUsage({ provider: "anthropic", model, stage: "topup", ...sumUsage(responses) });
  }
  const usage = sumUsage(responses);
  let items = [];
  let collected = { results: new Map(), queries: [], searchErrors: [] };
  try {
    ({ collected, items } = parseResponses(responses, { parseList, isArticle, existing }));
  } catch (e) {
    console.log(`[fetch-news] 보충: 새 항목 없음 (${e.message})`);
  }
  console.log(
    `[fetch-news] 보충: ${short.map((x) => `${x.key} ${x.need}`).join("·")}건 요청 → ${items.length}건 추가 ` +
    `(${countByCategory(items)}) | 검색 ${usage.searches}회` +
    `${collected.searchErrors.length ? ` (실패 ${collected.searchErrors.join(",")})` : ""}, ${formatUsage(usage, model, todayKst)}`
  );
  logQueries("보충", collected.queries);
  return { items, chunkUris: [...collected.results.values()].map((r) => r.url) };
}
