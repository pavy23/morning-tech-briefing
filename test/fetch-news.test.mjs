// test/fetch-news.test.mjs — 수집 재시도와 백업 모델 전환. API·링크 확인·대기는 가짜로 넣는다.
import { test } from "node:test";
import assert from "node:assert/strict";

// 모델 설정은 모듈을 읽을 때 정해지므로 import 전에 넣는다
Object.assign(process.env, {
  MODEL: "claude-sonnet-5-5", FALLBACK_MODEL: "gemini-3.6-flash",
  ANTHROPIC_API_KEY: "test", GEMINI_API_KEY: "test", MIN_GROUNDED_LINKS: "",
});
const { fetchNews, fetchTopup } = await import("../src/fetch-news.mjs");
const CLAUDE = "claude-sonnet-5-5";
const GEMINI = "gemini-3.6-flash";

const quiet = (fn) => async () => {
  const saved = [console.log, console.error];
  console.log = console.error = () => {};
  try { await fn(); } finally { [console.log, console.error] = saved; }
};

// 검색 결과로 확인된 기사 n건 (링크 확인에 네트워크를 쓰지 않는다)
const good = (n = 16) => ({
  items: Array.from({ length: n }, (_, i) => ({
    category: i % 2 ? "xr" : "AI", headline: `기사 ${i}`, summary: "", source: "s", keywords: "",
    importance: i % 3 ? "medium" : "high", url: `https://news.example.com/2026/12/22/story-${i}`, sourceVerified: true,
  })),
  chunkUris: ["https://news.example.com/a"], finishReason: "end_turn", format: "list",
});
// 실제 기사 주소가 하나도 없는 결과 (환각 배치 의심)
const ungrounded = () => {
  const r = good();
  r.items.forEach((it) => { it.url = null; it.sourceVerified = false; });
  return r;
};
// 웹 검색 없이 쓴 결과. 지어낸 주소 중 alive개는 우연히 열린다
const guessed = (alive) => {
  const r = ungrounded();
  r.items.forEach((it, i) => { it.alive = i < alive; });
  return { ...r, chunkUris: [] };
};
const httpError = (status) => Object.assign(new Error(`status ${status}`), { status });

// steps: 부를 때마다 차례로 쓸 결과(객체) 또는 오류. minutes: 매 시도 뒤에 "시작한 지 몇 분"으로 보일 값
async function run(steps, { minutes = [0] } = {}) {
  const models = [];
  const waits = [];
  const deps = {
    elapsedMin: () => minutes[Math.min(models.length, minutes.length) - 1],
    resolveLinks: async (items) => {
      for (const it of items) it.linkStatus = it.sourceVerified ? "grounded" : it.alive ? "direct" : "fallback";
      const count = (s) => items.filter((it) => it.linkStatus === s).length;
      return { grounded: count("grounded"), direct: count("direct"), fallback: count("fallback"), real: items.length - count("fallback"), total: items.length };
    },
    fetchRaw: async (model) => {
      models.push(model);
      const step = steps[Math.min(models.length, steps.length) - 1];
      if (step instanceof Error) throw step;
      return step;
    },
    dropStale: async () => ({ sources: { page: 0, url: 0, model: 0, unknown: 0 }, dropped: [] }),
    sleep: async (ms) => { waits.push(ms); },
  };
  let news = null;
  let error = null;
  try { news = await fetchNews({ want: 20, deps }); } catch (e) { error = e; }
  return { models, waits, news, error };
}

test("정상: 한 번에 끝나고 분야 이름과 중요도 순서를 정리한다", quiet(async () => {
  const { models, news } = await run([good()]);
  assert.deepEqual(models, [CLAUDE]);
  assert.equal(news.items.length, 16);
  assert.deepEqual([...new Set(news.items.map((it) => it.category))].sort(), ["AI", "XR"]);
  const order = news.items.map((it) => it.importance);
  assert.deepEqual(order, [...order].sort((a, b) => (a === b ? 0 : a === "high" ? -1 : 1)));
}));

test("응답 형식이 깨진 실패도 세어 3번이면 백업 모델로 넘긴다", quiet(async () => {
  const broken = new Error("목록 항목(### N)을 찾을 수 없습니다");
  const { models, news } = await run([broken, broken, broken, good()]);
  assert.deepEqual(models, [CLAUDE, CLAUDE, CLAUDE, GEMINI]);
  assert.equal(news.model, GEMINI);
}));

test("일시 오류(529) 3번이면 백업 모델로 넘기고, 그 전에는 길게 기다린다", quiet(async () => {
  const { models, waits } = await run([httpError(529), httpError(529), httpError(529), good()]);
  assert.deepEqual(models, [CLAUDE, CLAUDE, CLAUDE, GEMINI]);
  assert.equal(waits.length, 2); // 백업으로 넘어갈 때는 기다리지 않는다
  assert.ok(waits[0] >= 15000 && waits[1] >= 30000, String(waits));
}));

test("요청 거절은 바로 백업 모델로, 백업도 실패하면 기본 모델로 돌아온다", quiet(async () => {
  const refusal = Object.assign(new Error("거절"), { refusal: true });
  assert.deepEqual((await run([refusal, good()])).models, [CLAUDE, GEMINI]);
  assert.deepEqual((await run([refusal, httpError(429), good()])).models, [CLAUDE, GEMINI, CLAUDE]);
}));

test("거듭 실패해 넘긴 백업 모델도 실패하면 기본 모델로 돌아온다", quiet(async () => {
  const { models, news } = await run([httpError(529), httpError(529), httpError(529), httpError(429), good()]);
  assert.deepEqual(models, [CLAUDE, CLAUDE, CLAUDE, GEMINI, CLAUDE]);
  assert.equal(news.model, CLAUDE);
}));

test("인증 오류는 바로 백업 모델로 넘긴다", quiet(async () => {
  assert.deepEqual((await run([httpError(401), good()])).models, [CLAUDE, GEMINI]);
}));

test("오류 메시지 속 숫자를 상태 코드로 잘못 읽지 않는다", quiet(async () => {
  const odd = new Error("Gemini 응답에 candidates 없음: {\"tokenCount\": 404}");
  assert.deepEqual((await run([odd, good()])).models, [CLAUDE, CLAUDE]);
}));

test("기사가 적은 날: 대부분 검색으로 확인됐으면 다시 모으지 않고 보충에 맡긴다", quiet(async () => {
  const { models, news } = await run([good(5), good()]);
  assert.deepEqual(models, [CLAUDE]);
  assert.equal(news.items.length, 5);
  // 보충을 꺼 두었으면 채울 방법이 없으니 다시 모은다
  process.env.NEWS_TOPUP_SEARCHES = "0";
  try { assert.deepEqual((await run([good(5), good()])).models, [CLAUDE, CLAUDE]); } finally { process.env.NEWS_TOPUP_SEARCHES = ""; }
}));

test("너무 적은 결과가 이어지면 Claude로는 3번까지만 모으고 가장 나은 결과를 쓴다", quiet(async () => {
  const { models, news } = await run([good(2), good(4), good(3)]);
  assert.deepEqual(models, [CLAUDE, CLAUDE, CLAUDE]);
  assert.equal(news.items.length, 4);
}));

test("환각 의심 결과만 3번이면 보내기 전에 백업 모델을 써 보고, 백업도 실패하면 가장 나은 결과를 쓴다", quiet(async () => {
  const used = await run([guessed(3), ungrounded(), guessed(8), good()]);
  assert.deepEqual(used.models, [CLAUDE, CLAUDE, CLAUDE, GEMINI]);
  assert.equal(used.news.model, GEMINI);
  const better = good(8);
  better.items.slice(4).forEach((it) => { it.sourceVerified = false; });
  const failed = await run([ungrounded(), better, ungrounded(), httpError(429), good()]);
  assert.deepEqual(failed.models, [CLAUDE, CLAUDE, CLAUDE, GEMINI]);
  assert.equal(failed.news.stats.real, 4);
}));

test("검색 없이 쓴 결과는 우연히 열리는 주소가 더 많아도 검색한 결과에 밀린다", quiet(async () => {
  const { models, news } = await run([guessed(8), good(7)]);
  assert.deepEqual(models, [CLAUDE, CLAUDE]);
  assert.equal(news.stats.grounded, 7);
}));

test("오래된 기사를 빼고 남은 것이 없는 결과는 쓰지 않는다: 앞서 모은 것을 쓰거나 더 모으고, 끝내 없으면 오류로 끝낸다", quiet(async () => {
  const kept = await run([guessed(8), guessed(8), guessed(8), good(0)]);
  assert.equal(kept.news.items.length, 16);
  const later = await run([httpError(529), httpError(529), httpError(529), good(0), good()], { minutes: [5, 10, 15, 16, 17] });
  assert.deepEqual(later.models, [CLAUDE, CLAUDE, CLAUDE, GEMINI, GEMINI]);
  assert.equal(later.news.items.length, 16);
  const none = await run([good(0)]);
  assert.deepEqual(none.models, [CLAUDE, CLAUDE, CLAUDE, GEMINI, GEMINI, GEMINI]);
  assert.match(none.error.message, /수집에 실패/);
}));

test("시작한 지 15분이 지나면 보낼 것이 있는 한 더 모으거나 보충하지 않는다", quiet(async () => {
  assert.deepEqual((await run([good(4), good()], { minutes: [16] })).models, [CLAUDE]);
  assert.deepEqual((await run([httpError(529), good()], { minutes: [16] })).models, [CLAUDE, CLAUDE]); // 보낼 것이 없으면 계속한다
  let calls = 0;
  const topup = (minutes) => fetchTopup({
    model: CLAUDE, short: [{ key: "XR", need: 2 }], existing: [],
    deps: { claudeTopup: async () => { calls++; return good(2); }, elapsedMin: () => minutes },
  });
  assert.equal((await topup(16)).length, 0);
  assert.equal((await topup(14)).length, 2);
  assert.equal(calls, 1);
}));

test("fetchTopup: Gemini로 모은 날과 검색 한도 0이면 부르지 않는다", quiet(async () => {
  let calls = 0;
  const deps = { claudeTopup: async () => { calls++; return good(2); } };
  const args = { short: [{ key: "XR", need: 2 }], existing: [], deps };
  assert.deepEqual(await fetchTopup({ model: GEMINI, ...args }), []);
  process.env.NEWS_TOPUP_SEARCHES = "0";
  assert.deepEqual(await fetchTopup({ model: CLAUDE, ...args }), []);
  process.env.NEWS_TOPUP_SEARCHES = "";
  const items = await fetchTopup({ model: CLAUDE, ...args });
  assert.equal(calls, 1);
  assert.deepEqual(items.map((it) => [it.category, it.linkStatus]), [["AI", "grounded"], ["XR", "grounded"]]);
}));

test("fetchTopup: 웹 검색 없이 쓴 기사는 쓰지 않는다 (MIN_GROUNDED_LINKS=0으로 가드를 끄면 확인하지 않는다)", quiet(async () => {
  const topup = () => fetchTopup({
    model: CLAUDE, short: [{ key: "XR", need: 2 }], existing: [],
    deps: { claudeTopup: async () => ({ ...good(2), chunkUris: [] }) },
  });
  assert.deepEqual(await topup(), []);
  process.env.MIN_GROUNDED_LINKS = "0";
  try { assert.equal((await topup()).length, 2); } finally { process.env.MIN_GROUNDED_LINKS = ""; }
}));
