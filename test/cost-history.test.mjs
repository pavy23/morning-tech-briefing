// test/cost-history.test.mjs — 비용 추정과 "최근 발송 뉴스" 목록
import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateUsd, formatCostSummary, costOverview, buildRunRecord, recordUsage, resetUsage } from "../src/cost.mjs";
import { recentHeadlines } from "../src/history.mjs";

test("비용: Sonnet 5.6 단가가 있고, 캐시 토큰이 요약 표에 보인다", () => {
  const usage = { input: 20, output: 10_000, cacheRead: 1_000_000, cacheWrite: 200_000, searches: 25 };
  const usd = estimateUsd({ model: "claude-sonnet-5-5", ...usage }, "2026-12-22");
  assert.equal(usd.toFixed(3), "0.950"); // 0.00004 + 0.10 + 0.10 + 0.50 + 0.25
  assert.equal(estimateUsd({ model: "claude-sonnet-5-6", ...usage }, "2026-12-22"), usd);

  resetUsage();
  recordUsage({ provider: "anthropic", model: "claude-sonnet-5-5", stage: "collect", ...usage });
  const record = buildRunRecord({ date: "2026-12-22", trigger: "schedule", sent: true, model: "claude-sonnet-5-5" });
  const summary = formatCostSummary(record, costOverview([record], "2026-12-22"));
  assert.match(summary, /\| collect \| claude-sonnet-5-5 \| 20 \| 200,000 \| 1,000,000 \| 10,000 \| 25 \| \$0\.95 \|/);
  resetUsage();
});

test("수집 요청에 넣는 이미 보낸 뉴스: 오늘을 뺀 최근 7번의 발송분", () => {
  const days = Array.from({ length: 14 }, (_, i) => ({
    date: `2026-12-${String(i + 9).padStart(2, "0")}`,
    items: [{ headline: `기사 ${i + 9}일`, category: "AI", url: "u" }],
  }));
  const recent = recentHeadlines(days, "2026-12-22");
  assert.deepEqual(recent.map((r) => r.date), ["15", "16", "17", "18", "19", "20", "21"].map((d) => `2026-12-${d}`));
});
