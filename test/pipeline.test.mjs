// test/pipeline.test.mjs — src/index.mjs를 통째로 돌려 수집 → 판정 → 보충 → 발송 → 이력·비용 기록이 이어지는지 본다.
// 외부 API는 모두 로컬 가짜 서버로 돌리고 그 밖의 주소는 막으므로 메일이 나가거나 비용이 들지 않는다.
// SDK를 실제로 쓰기 때문에 npm 설치가 안 된 곳에서는 건너뛴다. CI(check.yml)는 설치한 뒤 한 번 더 돌린다.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseRunLog } from "../scripts/extract-history.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const installed = ["@anthropic-ai/sdk", "@typesafe-ai/sdk"].every((p) => existsSync(join(root, "node_modules", p)));

// 후보 17건 중 5건이 재탕이라 XR 2건·우주 1건이 모자라는 날 (2026-12-07과 비슷하다). 보충까지 22건이면 쌍 질문이 231개다
const story = (category, headline, key, importance = "medium") => ({ category, headline, key, importance });
const MAIN = [
  ...Array.from({ length: 7 }, (_, i) => story("AI", `AI 소식 ${i + 1}`, `ai${i}`, i === 6 ? "high" : "medium")),
  story("XR", "재탕 XR 1", "xr1"), story("XR", "재탕 XR 2", "xr2"),
  story("우주", "재탕 우주 1", "sp1"), story("우주", "우주 소식 2", "sp2"),
  story("로봇", "재탕 로봇 1", "ro1"), story("로봇", "재탕 로봇 2", "ro2"),
  ...[3, 4, 5, 6].map((n) => story("로봇", `로봇 소식 ${n}`, `ro${n}`)),
];
const EXTRA = [
  story("XR", "새 XR 1", "nx1", "high"), story("XR", "재탕 새 XR 2", "nx2"), story("XR", "새 XR 3", "nx3"),
  story("우주", "새 우주 1", "ns1"), story("우주", "새 우주 2", "ns2"),
];
const url = (s) => `https://news.example.com/2026/12/21/${s.key}-story-12345`;

// Claude 응답(SSE): 웹 검색 한 번 + "### N" 목록
function claudeStream(res, list, firstNo) {
  const text = list.map((s, i) =>
    `### ${firstNo + i}\n카테고리: ${s.category}\n헤드라인: ${s.headline}\n요약: ${s.headline} 요약 문장입니다.\n출처: Example\n` +
    `URL: ${url(s)}\n검색어: example ${s.key}\n중요도: ${s.importance}\n`).join("\n");
  const blocks = [
    { type: "server_tool_use", id: "srv_1", name: "web_search", input: { query: "tech news" } },
    { type: "web_search_tool_result", tool_use_id: "srv_1", content: list.map((s) => ({ type: "web_search_result", title: s.headline, url: url(s), encrypted_content: "x", page_age: "5 hours ago" })) },
    { type: "text", text: "" },
  ];
  res.writeHead(200, { "content-type": "text/event-stream" });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  send("message_start", { message: { id: "m", type: "message", role: "assistant", model: "mock", content: [], stop_reason: null, usage: { input_tokens: 20, cache_creation_input_tokens: 200000, cache_read_input_tokens: 400000, output_tokens: 1 } } });
  blocks.forEach((content_block, index) => {
    send("content_block_start", { index, content_block });
    if (content_block.type === "text") send("content_block_delta", { index, delta: { type: "text_delta", text } });
    send("content_block_stop", { index });
  });
  send("message_delta", { delta: { stop_reason: "end_turn" }, usage: { output_tokens: 9000, server_tool_use: { web_search_requests: 12 } } });
  send("message_stop", {});
  res.end();
}

function jevAnswers({ questions, state }) {
  const answer = (name) => {
    if (name === "relevance") return { type: "score", score: 1.5, confidence: 0.7, legend: {}, probabilities: {} };
    if (name === "category") return { type: "choice", choice: state.candidate.category, confidence: 0.9, probabilities: { none: 0.01 } };
    if (name === "concrete") return { type: "noul", noul: 0.95 };
    return { type: "noul", noul: name === "repeated" && state.candidate.headline.startsWith("재탕") ? 0.91 : 0.04 };
  };
  return Object.fromEntries(Object.keys(questions).map((name) => [name, answer(name)]));
}

// 본 요청이 main, 보충 요청이 extra를 돌려주는 날의 src/index.mjs를 끝까지 돌린다
async function runDay(main, extra) {
  const dir = mkdtempSync(join(tmpdir(), "briefing-test-"));
  const calls = { main: 0, topup: 0, mostQuestions: 0, mails: [] };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const data = JSON.parse(body);
      const json = (o) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
      if (req.url === "/api.anthropic.com") {
        const topup = data.messages[0].content.includes("찾을 분야와 건수");
        calls[topup ? "topup" : "main"]++;
        return claudeStream(res, topup ? extra : main, topup ? main.length + 1 : 1);
      }
      if (req.url === "/api.typesafe.ai") {
        calls.mostQuestions = Math.max(calls.mostQuestions, Object.keys(data.questions).length);
        return json({ model: "jev-mock", answers: jevAnswers(data), usage: { input_tokens: 1000, output_tokens: 0 } });
      }
      calls.mails.push({ mail: data, key: req.headers["idempotency-key"] });
      return json({ id: "mail-1" });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));

  // 허용한 세 곳만 가짜 서버로 돌리고 나머지는 막는다
  const preload = `const real = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const { hostname } = new URL(input?.url ?? input);
      if (!["api.anthropic.com", "api.typesafe.ai", "api.resend.com"].includes(hostname)) throw new TypeError("막은 주소: " + hostname);
      return real("http://127.0.0.1:${server.address().port}/" + hostname, init);
    };`;
  // 워크플로는 등록하지 않은 Variables를 빈 문자열로 넘긴다
  const unset = Object.fromEntries([
    "ANTHROPIC_WORKSPACE_ID", "NEWS_EFFORT", "NEWS_MAX_SEARCHES", "NEWS_TOPUP_SEARCHES", "NEWS_SEARCH_TOOL", "READER_PROFILE", "FROM_EMAIL",
    "FALLBACK_MODEL", "MIN_GROUNDED_LINKS", "DEBUG_GEMINI_RESPONSE", "JEV_SELECT", "REPEAT_THRESHOLD", "SKIP_EMAIL", "COST_ALERT_USD",
    "SCHEDULE_CRON", "AS_SCHEDULED", "SCHEDULE_STARTED_AT", "STATE_RESTORE_FAILED", "GEMINI_API_KEY",
  ].map((k) => [k, ""]));
  const files = { history: join(dir, "history.json"), costs: join(dir, "costs.json") };
  writeFileSync(files.history, JSON.stringify({ days: [{ date: "2026-12-20", items: [{ headline: "예전 기사", category: "XR", url: "u" }] }] }));

  try {
    const child = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(preload)}`, join(root, "src/index.mjs")], {
      cwd: root,
      timeout: 30_000,
      env: {
        ...unset, PATH: process.env.PATH, HOME: dir, GITHUB_EVENT_NAME: "workflow_dispatch", SEND_AT: "07:50",
        MODEL: "claude-sonnet-5-5", ANTHROPIC_API_KEY: "test", TYPESAFE_API_KEY: "test", RESEND_API_KEY: "test", TO_EMAIL: "reader@example.com",
        BRIEFING_HISTORY_FILE: files.history, BRIEFING_COST_FILE: files.costs, OUT_DIR: join(dir, "out"),
      },
    });
    let log = "";
    child.stdout.on("data", (b) => { log += b; });
    child.stderr.on("data", (b) => { log += b; });
    const code = await new Promise((r) => child.on("close", r));
    const read = (f) => JSON.parse(readFileSync(f, "utf8"));
    return { code, log, calls, lastDay: read(files.history).days.at(-1), cost: read(files.costs).runs.at(-1) };
  } finally {
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const options = { skip: !installed && "npm 설치가 안 된 곳" };

test("전체 흐름: 재탕을 빼고 모자란 분야를 채워 10건을 한 번 보낸다", options, async () => {
  const { code, log, calls, lastDay, cost } = await runDay(MAIN, EXTRA);
  assert.equal(code, 0, log);

  // 요청: 수집 1번, 보충 1번, 발송 1번. 판정은 한 요청에 쌍 질문 190개까지
  assert.deepEqual([calls.main, calls.topup, calls.mails.length], [1, 1, 1], log);
  assert.equal(calls.mostQuestions, 190);

  // 백테스트 도구가 실제 로그에서 읽은 발송 목록 = 메일에 실린 기사 = 이력에 남은 기사
  const sent = parseRunLog(log);
  assert.equal(sent.sent, true);
  assert.deepEqual(sent.items.map((it) => it.headline), [
    "AI 소식 7", "새 XR 1", "AI 소식 1", "AI 소식 2", "우주 소식 2", "로봇 소식 3", "로봇 소식 4", "로봇 소식 5", "새 XR 3", "새 우주 1",
  ], log);
  assert.ok(sent.items.every((it) => it.prod_repeat === 0.04), JSON.stringify(sent.items));
  const [{ mail, key }] = calls.mails;
  assert.ok(key && mail.to.includes("reader@example.com"));
  for (const it of sent.items) assert.ok(mail.text.includes(it.headline) && mail.html.includes(it.headline), it.headline);
  assert.deepEqual(lastDay.items.map((it) => it.headline), sent.items.map((it) => it.headline));
  assert.equal(sent.date, lastDay.date);

  assert.deepEqual([cost.sent, cost.unpriced.filter((m) => !m.startsWith("jev"))], [true, []]);
  assert.deepEqual(cost.entries.map((e) => e.stage), ["collect", "judge", "topup", "judge"]);
});

test("실을 기사가 한 건도 없는 날: 빈 메일을 보내거나 이력에 남기지 않고 실패로 끝낸다", options, async () => {
  const { code, log, calls, lastDay, cost } = await runDay(MAIN.filter((s) => s.headline.startsWith("재탕")), []);
  assert.equal(code, 1, log);
  assert.match(log, /실을 기사가 0건/);
  assert.deepEqual([calls.topup, calls.mails.length], [1, 0]);
  assert.equal(lastDay.date, "2026-12-20"); // 미리 넣어 둔 날이 그대로 마지막이다
  assert.equal(cost.sent, false);
});
