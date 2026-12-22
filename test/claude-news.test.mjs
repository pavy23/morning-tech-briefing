// test/claude-news.test.mjs — Claude 응답 해석(검색 결과 대조·이어 받기·거절·보충). API 대신 가짜 응답을 넣는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchClaudeItems, fetchClaudeTopup, freshnessHours, topupBudget } from "../src/claude-news.mjs";
import { parseNewsList } from "../src/fetch-news.mjs";
import { resetUsage, runEntries } from "../src/cost.mjs";

const quiet = (fn) => async () => {
  const saved = [console.log, console.error];
  console.log = console.error = () => {};
  resetUsage();
  try { await fn(); } finally { [console.log, console.error] = saved; }
};

const item = (n, { category = "AI", headline = `헤드라인 ${n}`, url }) =>
  `### ${n}\n카테고리: ${category}\n헤드라인: ${headline}\n요약: 요약\n출처: 매체\nURL: ${url}\n검색어: a b c\n중요도: medium\n`;
const search = (query, urls) => [
  { type: "server_tool_use", name: "web_search", input: { query } },
  { type: "web_search_tool_result", content: urls.map((url) => ({ url, page_age: "3 hours ago" })) },
];
const text = (t) => ({ type: "text", text: t });
const message = (content, stop_reason = "end_turn") => ({
  content, stop_reason,
  usage: {
    input_tokens: 10, output_tokens: 500, cache_read_input_tokens: 2000, cache_creation_input_tokens: 30000,
    server_tool_use: { web_search_requests: 1 },
  },
});
function fakeClient(messages) {
  const requests = [];
  return {
    requests,
    messages: { stream: (params) => { requests.push(structuredClone(params)); return { finalMessage: async () => messages[requests.length - 1] }; } },
  };
}
const opts = (client) => ({ todayKst: "2026-12-22", parseList: parseNewsList, client });

test("검색 결과에 있는 주소만 확인된 기사로 표시하고 사용량을 기록한다", quiet(async () => {
  const client = fakeClient([message([
    ...search("openai chips", ["https://news.example.com/2026/12/21/a"]),
    text(item(1, { url: "https://news.example.com/2026/12/21/a" }) + item(2, { url: "https://made-up.example.com/x" })),
  ])]);
  const r = await fetchClaudeItems("claude-sonnet-5-5", 20, opts(client));
  assert.deepEqual(r.items.map((it) => [it.sourceVerified, Math.round(it.ageHours ?? -1)]), [[true, 3], [false, -1]]);
  assert.equal(r.chunkUris.length, 1);
  const [e] = runEntries();
  assert.deepEqual([e.stage, e.searches, e.cacheWrite], ["collect", 1, 30000]);
}));

test("게시 시점: 평일 아침은 48시간, 평일이 거의 안 들어가는 일·월요일 아침은 72시간. 보충은 하루 더", quiet(async () => {
  const days = ["2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22"]; // 토 일 월 화
  assert.deepEqual(days.map(freshnessHours), [48, 72, 72, 48]);
  const promptOn = async (todayKst, topup) => {
    const client = fakeClient([message([text(item(1, { url: "https://n.example.com/2026/12/21/a" }))])]);
    const o = { ...opts(client), todayKst };
    if (topup) await fetchClaudeTopup("claude-sonnet-5-5", { short: [{ key: "XR", need: 2 }], existing: [] }, o);
    else await fetchClaudeItems("claude-sonnet-5-5", 20, o);
    return client.requests[0].messages[0].content.match(/최근 (\d+)시간 이내 기사를 우선하고, 모자라면 (\d+)시간 이내/).slice(1).map(Number);
  };
  assert.deepEqual(await promptOn("2026-12-22", false), [24, 48]);
  assert.deepEqual(await promptOn("2026-12-21", false), [24, 72]);
  assert.deepEqual(await promptOn("2026-12-22", true), [48, 72]);
  assert.deepEqual(await promptOn("2026-12-21", true), [72, 96]);
}));

test("보충 검색 횟수: 모자란 분야마다 6회, NEWS_TOPUP_SEARCHES가 상한이고 0이면 보충 안 함", () => {
  process.env.NEWS_TOPUP_SEARCHES = "";
  assert.deepEqual([1, 2, 3, 4].map(topupBudget), [6, 12, 18, 24]);
  process.env.NEWS_TOPUP_SEARCHES = "10";
  assert.deepEqual([1, 2, 4].map(topupBudget), [6, 10, 10]);
  process.env.NEWS_TOPUP_SEARCHES = "0";
  assert.equal(topupBudget(3), 0);
  process.env.NEWS_TOPUP_SEARCHES = "";
});

test("pause_turn이면 받은 응답을 그대로 돌려보내 이어 받는다", quiet(async () => {
  const first = message([...search("q1", ["https://n.example.com/2026/12/21/a"]), text(item(1, { url: "https://n.example.com/2026/12/21/a" }))], "pause_turn");
  const second = message([...search("q2", ["https://n.example.com/2026/12/21/b"]), text(item(2, { url: "https://n.example.com/2026/12/21/b" }))]);
  const client = fakeClient([first, second]);
  const r = await fetchClaudeItems("claude-sonnet-5-5", 20, opts(client));
  assert.equal(client.requests.length, 2);
  assert.deepEqual(client.requests[1].messages[1], { role: "assistant", content: first.content });
  assert.deepEqual(r.items.map((it) => it.sourceVerified), [true, true]);
}));

test("거절 응답은 refusal 표시를 달아 던지고, 쓴 사용량은 남긴다", quiet(async () => {
  const refused = { ...message([], "refusal"), stop_details: { category: "cyber" } };
  await assert.rejects(fetchClaudeItems("claude-sonnet-5-5", 20, opts(fakeClient([refused]))), (e) => e.refusal === true && /cyber/.test(e.message));
  assert.equal(runEntries().length, 1);
}));

test("보충: 이미 모은 기사를 알려 주고, 겹치는 항목은 뺀다", quiet(async () => {
  const existing = [{ category: "XR", headline: "이미 있는 기사", source: "매체", url: "https://n.example.com/2026/12/21/a", sourceVerified: true }];
  const client = fakeClient([message([
    ...search("xr glasses", ["https://n.example.com/2026/12/21/a", "https://n.example.com/2026/12/21/new"]),
    text(item(2, { category: "XR", headline: "이미 있는 기사 다른 제목", url: "https://n.example.com/2026/12/21/a" }) +
      item(3, { category: "XR", headline: "새 기사", url: "https://n.example.com/2026/12/21/new" })),
  ])]);
  const { items } = await fetchClaudeTopup("claude-sonnet-5-5", { short: [{ key: "XR", need: 2 }], existing, budget: 10 }, opts(client));
  assert.deepEqual(items.map((it) => it.headline), ["새 기사"]);
  const prompt = client.requests[0].messages[0].content;
  assert.match(prompt, /- XR 2건/);
  assert.match(prompt, /- \[XR\] 이미 있는 기사 \(매체\)/);
  assert.equal(client.requests[0].tools[0].max_uses, 10);
  assert.equal(runEntries()[0].stage, "topup");
}));

test("보충: 찾은 기사가 없으면 빈 목록", quiet(async () => {
  const client = fakeClient([message([...search("xr", []), text("조건에 맞는 새 기사를 찾지 못했습니다.")])]);
  const { items } = await fetchClaudeTopup("claude-sonnet-5-5", { short: [{ key: "XR", need: 2 }], existing: [], budget: 10 }, opts(client));
  assert.deepEqual(items, []);
}));
