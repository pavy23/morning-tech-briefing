// test/select.test.mjs — 판정 → 선별 → 모자란 분야 보충. API는 부르지 않고 판정·보충 함수를 가짜로 넣는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { selectItems, selectionShortfall, judgeAndSelect } from "../src/select.mjs";

const quiet = (fn) => async () => {
  const saved = [console.log, console.error];
  console.log = console.error = () => {};
  try { await fn(); } finally { [console.log, console.error] = saved; }
};

// "AI5 XR2" → AI 5건, XR 2건 (모두 medium, 헤드라인은 분야+번호)
const make = (spec, prefix = "") => spec.split(" ").flatMap((s) => {
  const [, key, n] = s.match(/^(\D+)(\d+)$/);
  return Array.from({ length: Number(n) }, (_, i) => ({ category: key, headline: `${prefix}${key}${i + 1}`, importance: "medium" }));
});
// 재탕으로 표시할 헤드라인을 주면 그 항목만 재탕 확률 0.9
// same: 같은 사건으로 볼 헤드라인 쌍 [[a, b], …]
const reportFor = (items, repeats = [], same = []) => ({
  thresholds: { repeat: 0.6, duplicate: 0.7 },
  duplicate_pairs_all: same.map(([a, b]) => {
    const [i, j] = [a, b].map((h) => items.findIndex((it) => it.headline === h)).sort((x, y) => x - y);
    return { i, j, prob: 0.8 };
  }).filter((p) => p.i >= 0),
  items: items.map((it, index) => ({
    index, offtopic: { flagged: false }, concrete: { flagged: false },
    repeat: { prob: repeats.includes(it.headline) ? 0.9 : 0.05 },
  })),
});

test("selectItems: 판정이 없어도 분야 배분(AI 3·XR 2·우주 2·로봇 3)을 지킨다", () => {
  const sel = selectItems(make("AI8 XR3 우주3 로봇4"), null, { total: 10 });
  assert.deepEqual(sel.counts, { AI: 3, XR: 2, 우주: 2, 로봇: 3 });
});

test("selectItems: 같은 날 같은 사건이면 앞의 기사만 남긴다", () => {
  const items = make("AI4 XR2 우주2 로봇3");
  const sel = selectItems(items, reportFor(items, [], [["AI1", "AI2"]]), { total: 10 });
  assert.deepEqual(sel.removed.map((r) => [items[r.index].headline, r.reason, items[r.of].headline]), [["AI2", "duplicate", "AI1"]]);
  assert.equal(sel.selected.length, 10);
});

test("selectionShortfall: 모자란 분야마다 하나씩 더 부른다", () => {
  const sel = selectItems(make("AI5 로봇3"), null, { total: 10 });
  assert.equal(sel.selected.length, 8);
  assert.deepEqual(selectionShortfall(sel, 10), [{ key: "XR", need: 3 }, { key: "우주", need: 3 }]);
});

test("judgeAndSelect: 모자라지 않으면 보충 검색을 하지 않는다", quiet(async () => {
  let calls = 0;
  const r = await judgeAndSelect({
    items: make("AI5 XR3 우주3 로봇4"),
    judge: async (items) => reportFor(items),
    topup: async () => { calls++; return []; },
  });
  assert.equal(calls, 0);
  assert.equal(r.selection.selected.length, 10);
}));

// 2026-12-07 발송: 후보 13건에서 재탕 5건을 빼니 8건, XR·우주 0건이 됐다
const DEC7 = make("AI5 XR2 우주1 로봇5");
const DEC7_REPEATS = ["XR1", "XR2", "우주1", "로봇1", "로봇2"];

test("judgeAndSelect: 재탕을 뺀 뒤 모자란 분야만 더 찾아 10건과 분야 배분을 채운다", quiet(async () => {
  let asked = null;
  const extra = make("XR3 우주2", "새");
  const r = await judgeAndSelect({
    items: DEC7,
    judge: async (items) => reportFor(items, DEC7_REPEATS),
    topup: async (short, existing) => { asked = { short, existing: existing.length }; return extra; },
  });
  assert.deepEqual(asked, { short: [{ key: "XR", need: 3 }, { key: "우주", need: 3 }], existing: 13 });
  assert.deepEqual(r.selection.counts, { AI: 3, 로봇: 3, XR: 2, 우주: 2 });
  assert.equal(r.items.length, 18);
  assert.ok(r.selection.selected.every((it) => !DEC7_REPEATS.includes(it.headline)));
  assert.deepEqual(r.topup, { short: asked.short, added: 5 });
}));

test("judgeAndSelect: 보충·판정이 실패해도 그때까지의 선별로 진행한다", quiet(async () => {
  const judge = async (items) => reportFor(items, DEC7_REPEATS);
  const failedTopup = await judgeAndSelect({ items: DEC7, judge, topup: async () => { throw new Error("529"); } });
  assert.equal(failedTopup.selection.selected.length, 8);

  let n = 0;
  const secondJudgeFails = await judgeAndSelect({
    items: DEC7,
    judge: async (items) => { if (n++) throw new Error("timeout"); return reportFor(items, DEC7_REPEATS); },
    topup: async () => make("XR2 우주2", "새"),
  });
  assert.equal(secondJudgeFails.selection.selected.length, 8);

  // 판정이 계속 안 되면, 돈 들여 찾은 보충 기사를 버리지 않고 분야 배분만 맞춘다
  const noJudge = await judgeAndSelect({ items: DEC7, judge: async () => { throw new Error("down"); }, topup: async () => make("우주2", "새") });
  assert.equal(noJudge.report, null);
  assert.deepEqual(noJudge.selection.counts, { AI: 3, XR: 2, 우주: 2, 로봇: 3 });
}));

// XR이 하나 모자란 9건. 보충으로 후보가 늘면 판정을 한 번 더 한다
const NINE = make("AI3 XR1 우주2 로봇3");
const headlines = (r) => r.selection.selected.map((it) => it.headline);

test("judgeAndSelect: 보충한 기사는 중요도 순으로 싣고, 이미 고른 기사를 밀어내지 않는다", quiet(async () => {
  const high = (headline) => [{ category: "XR", headline, importance: "high" }];
  const added = await judgeAndSelect({ items: NINE, judge: async (items) => reportFor(items), topup: async () => high("새 XR") });
  assert.equal(added.selection.selected.length, 10);
  assert.equal(headlines(added)[0], "새 XR");
  assert.equal(added.items.at(-1).headline, "새 XR"); // 후보 번호는 로그에 찍은 "(c10)"과 같아야 한다
  // 새 기사 하나가 이미 고른 기사 둘과 같은 사건이면 새 기사가 빠진다
  const same = [["종합", "로봇1"], ["종합", "로봇2"]];
  const covered = await judgeAndSelect({ items: NINE, judge: async (items) => reportFor(items, [], same), topup: async () => high("종합") });
  assert.deepEqual(headlines(covered), NINE.map((it) => it.headline));
}));

test("judgeAndSelect: 두 번째 판정에서 오히려 줄면 처음 선별로 보낸다. 처음 판정이 실패했으면 재탕을 뺀 새 선별로", quiet(async () => {
  const judgeSeq = (...steps) => { let n = 0; return async (items) => steps[n++](items); };
  const topup = async () => make("XR1", "재탕");
  const drift = await judgeAndSelect({
    items: NINE, topup,
    judge: judgeSeq((items) => reportFor(items), (items) => reportFor(items, ["재탕XR1", "로봇2"])),
  });
  assert.deepEqual(headlines(drift), NINE.map((it) => it.headline));
  assert.equal(drift.items.length, 9); // 리포트·선별·후보 번호가 모두 처음 것이어야 한다
  assert.equal(drift.report.items.length, 9);
  // 건수는 10건으로 같아도 하나뿐이던 XR이 빠졌다면 처음 선별이 낫다
  const noXr = await judgeAndSelect({
    items: make("AI5 XR1 우주2 로봇3"), topup,
    judge: judgeSeq((items) => reportFor(items), (items) => reportFor(items, ["재탕XR1", "XR1"])),
  });
  assert.deepEqual(noXr.selection.counts, { AI: 4, XR: 1, 우주: 2, 로봇: 3 });

  const late = await judgeAndSelect({
    items: NINE, topup,
    judge: judgeSeq(() => { throw new Error("timeout"); }, (items) => reportFor(items, ["재탕XR1", "로봇2"])),
  });
  assert.deepEqual(headlines(late), NINE.map((it) => it.headline).filter((h) => h !== "로봇2"));
}));
