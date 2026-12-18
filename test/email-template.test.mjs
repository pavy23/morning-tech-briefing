// test/email-template.test.mjs — 메일 형식. 텍스트 본문은 Drive 보관 스크립트(tools/drive-archive)도 읽는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildEmailHTML, buildEmailText, buildSubject, modelDisplayName } from "../src/email-template.mjs";

const fetchedAt = new Date("2026-12-18T07:50:00+09:00");
const items = [
  { category: "AI", headline: "구글, 사이버보안 모델 '티타늄' 공개", summary: "요약 1.", source: "TechCrunch",
    url: "https://example.com/a?x=1&y=2", importance: "high" },
  { category: "로봇", headline: "휴머노이드 출하 1만 대", summary: "요약 2.", source: "ABI Research",
    url: "https://www.google.com/search?q=humanoid", linkStatus: "fallback" },
  { category: "우주", headline: "<script>alert(1)</script> 발사", summary: "\"따옴표\" & 기호", source: "<b>매체</b>", url: "" },
];
const news = { items, fetchedAt, model: "claude-sonnet-5-5", costLine: "API 비용(추정) 이번 실행 $1.00", costAlert: null };

test("buildEmailText: 줄 형식", () => {
  const lines = buildEmailText({ ...news, costAlert: "월 환산 $60 — 기준 초과" }).split("\n");
  assert.deepEqual(lines, [
    "Morning Tech Briefing — 2026년 12월 18일 금요일 (KST)",
    "",
    "⚠️ 월 환산 $60 — 기준 초과",
    "",
    "[01] (AI) 구글, 사이버보안 모델 '티타늄' 공개",
    "     요약 1.",
    "     출처: TechCrunch",
    "     https://example.com/a?x=1&y=2",
    "",
    "[02] (로봇) 휴머노이드 출하 1만 대",
    "     요약 2.",
    "     출처: ABI Research",
    "     관련 기사 검색: https://www.google.com/search?q=humanoid",
    "",
    "[03] (우주) <script>alert(1)</script> 발사",
    "     \"따옴표\" & 기호",
    "     출처: <b>매체</b>",
    "",
    "— 매일 아침 KST 발송 · 수집 모델: Claude Sonnet 5.5",
    "— API 비용(추정) 이번 실행 $1.00",
  ]);
});

test("buildEmailHTML: 기사 내용은 이스케이프하고 링크 종류를 구분한다", () => {
  const html = buildEmailHTML(news);
  assert.ok(!html.includes("<script>alert(1)</script>"), "헤드라인의 태그가 그대로 들어가면 안 된다");
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt; 발사"));
  assert.ok(html.includes("&lt;b&gt;매체&lt;/b&gt;"));
  assert.ok(html.includes("&quot;따옴표&quot; &amp; 기호"));
  assert.ok(html.includes('href="https://example.com/a?x=1&amp;y=2"'));
  assert.ok(html.includes("🔗 원문 보기 →"));
  assert.ok(html.includes("🔎 관련 기사 검색 →"));
  assert.ok(html.includes("링크 정보 없음"));
  assert.ok(!html.includes("⚠️"), "비용 경고가 없으면 경고 상자도 없다");
  assert.ok(buildEmailHTML({ ...news, costAlert: "기준 초과" }).includes("⚠️ 기준 초과"));
});

test("buildSubject: 날짜, 주목 기사, 길이 제한", () => {
  assert.equal(buildSubject(news), "📡 12월 18일 테크 브리핑 — 구글, 사이버보안 모델 '티타늄' 공개");
  assert.equal(buildSubject({ fetchedAt, items: items.slice(1) }), "📡 12월 18일 테크 브리핑");
  const long = buildSubject({ fetchedAt, items: [{ ...items[0], headline: "가".repeat(100) }] });
  assert.equal(long.length, 78);
  assert.ok(long.endsWith("..."));
});

test("modelDisplayName", () => {
  assert.equal(modelDisplayName("claude-sonnet-5-5"), "Claude Sonnet 5.5");
  assert.equal(modelDisplayName("gemini-3.6-flash"), "Gemini 3.6 Flash");
  assert.equal(modelDisplayName(""), "AI");
});
