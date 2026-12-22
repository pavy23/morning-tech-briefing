// test/timeouts.test.mjs — 응답 없이 매달린 요청을 제한 시간에 끊는지. 하나라도 못 끊으면 발송 작업이 25분에 강제로 끝나 메일이 안 간다.
import { test } from "node:test";
import assert from "node:assert/strict";

Object.assign(process.env, { MODEL: "gemini-3.6-flash", FALLBACK_MODEL: "gemini-3.6-flash", GEMINI_API_KEY: "test", RESEND_API_KEY: "test" });
const { fetchNews } = await import("../src/fetch-news.mjs");
const { fetchClaudeItems, fetchClaudeTopup } = await import("../src/claude-news.mjs");
const { sendEmail } = await import("../src/send-email.mjs");

// 제한 시간(분)은 적어 두고 실제로는 10ms 뒤에 끊는다. 요청은 신호가 올 때까지 끝나지 않는다
let limits = [];
AbortSignal.timeout = (ms) => {
  limits.push(ms / 60_000);
  const c = new AbortController();
  setTimeout(() => c.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError")), 10);
  return c.signal;
};
const hang = (signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
globalThis.fetch = (_url, init) => hang(init.signal);
const client = { messages: { stream: (_params, opts) => ({ finalMessage: () => hang(opts.signal) }) } };

const quiet = (fn) => async () => {
  const saved = [console.log, console.error];
  console.log = console.error = () => {};
  limits = [];
  try { await fn(); } finally { [console.log, console.error] = saved; }
};

test("Claude 본 요청은 5분, 보충은 3분", quiet(async () => {
  const opts = { todayKst: "2026-12-22", parseList: () => ({ items: [] }), client };
  await assert.rejects(fetchClaudeItems("claude-sonnet-5-5", 20, opts), /5분 안에 끝나지 않아/);
  await assert.rejects(fetchClaudeTopup("claude-sonnet-5-5", { short: [{ key: "XR", need: 2 }], existing: [] }, opts), /3분 안에 끝나지 않아/);
  assert.deepEqual(limits, [5, 3]);
}));

test("Gemini 요청은 4분", quiet(async () => {
  await assert.rejects(fetchNews({ deps: { sleep: async () => {} } }), { name: "TimeoutError" });
  assert.deepEqual([...new Set(limits)], [4]);
}));

test("메일 발송 요청은 30초", quiet(async () => {
  await assert.rejects(sendEmail({ to: "a@example.com", from: "b@example.com", subject: "s", html: "", text: "" }), { name: "TimeoutError" });
  assert.deepEqual(limits, [0.5]);
}));
