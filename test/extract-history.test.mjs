// test/extract-history.test.mjs — Actions 로그를 읽는 도구가 index.mjs의 로그 형식을 계속 읽을 수 있는지
import { test } from "node:test";
import assert from "node:assert/strict";
import { mayHaveSent, parseRunLog } from "../scripts/extract-history.mjs";

const T = "2026-12-22T00:51:47.1234567Z ";

test("mayHaveSent: 1분 안에 끝난 실행은 로그를 받지 않는다", () => {
  const run = (sec) => ({ startedAt: "2026-12-22T01:00:00Z", updatedAt: new Date(Date.UTC(2026, 11, 22, 1, 0, sec)).toISOString() });
  assert.equal(mayHaveSent(run(56)), false);
  assert.equal(mayHaveSent(run(83)), true);
  assert.equal(mayHaveSent({ createdAt: "2026-12-22T01:00:00Z" }), true); // 끝난 시각을 모르면 읽는다
});

test("parseRunLog: 보충으로 판정이 두 번 찍힌 로그에서도 발송 목록과 재탕 확률을 읽는다", () => {
  const log = [
    "시각(KST): 2026. 12. 22. 오전 7:50:41",
    "  (c01) [AI] 후보 기사",
    "  01. 관련도 1.50 (conf 0.70) [AI] 사건 0.95 이탈 0.01 재탕 0.04 | AI 소식",
    "[select] 모자란 분야: XR 2건 → 그 분야만 더 찾습니다",
    "추가 후보 1건",
    "  (c14) [XR] 새 XR ⚠️검색폴백",
    "  01. 관련도 1.50 (conf 0.70) [AI] 사건 0.95 이탈 0.01 재탕 0.05 | AI 소식",
    "  14. 관련도 1.20 (conf 0.70) [XR] 사건 0.95 이탈 0.01 재탕 0.12 | 새 XR",
    "📬 발송 목록 2건",
    "  01. [AI] AI 소식",
    "  02. [XR] 새 XR ⚠️검색폴백",
    "✓ 발송 완료 (id: x)",
  ].map((l) => T + l).join("\n");
  assert.deepEqual(parseRunLog(log), {
    date: "2026-12-22", sent: true,
    items: [
      { category: "AI", headline: "AI 소식", prod_repeat: 0.05 },
      { category: "XR", headline: "새 XR", prod_repeat: 0.12 },
    ],
  });
});
