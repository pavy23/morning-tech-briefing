// src/select.mjs
// Jev 판정 결과로 후보를 실제 선별한다: 재탕 제거 → 같은 날 중복 제거 → 카테고리 배분대로 채움.
// 그 뒤에도 배분을 못 채운 분야가 있으면 그 분야만 더 찾아 한 번 더 선별한다(judgeAndSelect).
// 순서는 입력 순서(모델이 매긴 중요도 → 원래 순)를 유지한다. 관련도 정렬은 아직 적용하지 않는다
// (백테스트로 재탕·중복은 검증됐고, 관련도는 독자 채점 뒤에 켠다).

import { config, quotasFor } from "./config.mjs";
import { REPEAT_THRESHOLD, DUP_THRESHOLD } from "./judge.mjs";
import { sortByImportance } from "./items.mjs";

// items: 후보 배열 (report.items와 같은 인덱스), report: runShadowJudgments 결과
export function selectItems(items, report, {
  total = config.total,
  repeatThreshold = report?.thresholds?.repeat ?? REPEAT_THRESHOLD,
  dupThreshold = report?.thresholds?.duplicate ?? DUP_THRESHOLD,
} = {}) {
  const n = items.length;
  const removed = []; // { index, reason: "offtopic" | "generic" | "repeat" | "duplicate", prob, of? }
  const gone = new Set();

  // 1) 주제 이탈("해당 없음" 확률), 일반론(구체적 사건 확률이 낮음), 재탕(이전 브리핑에서 이미 다룬 사건)
  for (const j of report?.items ?? []) {
    if (j.offtopic?.flagged) {
      gone.add(j.index);
      removed.push({ index: j.index, reason: "offtopic", prob: j.offtopic.prob });
    } else if (j.concrete?.flagged) {
      gone.add(j.index);
      removed.push({ index: j.index, reason: "generic", prob: j.concrete.prob });
    } else if (j.repeat && j.repeat.prob >= repeatThreshold) {
      gone.add(j.index);
      removed.push({ index: j.index, reason: "repeat", prob: j.repeat.prob });
    }
  }

  // 2) 같은 날 중복: 확률 높은 쌍부터, 둘 다 살아 있으면 뒤쪽(i<j이므로 j = 중요도가 낮거나 나중 순서)을 뺀다
  const pairs = [...(report?.duplicate_pairs_all ?? [])]
    .filter((p) => p.prob >= dupThreshold)
    .sort((a, b) => b.prob - a.prob || a.i - b.i);
  for (const p of pairs) {
    if (gone.has(p.i) || gone.has(p.j)) continue;
    gone.add(p.j);
    removed.push({ index: p.j, reason: "duplicate", prob: p.prob, of: p.i });
  }

  // 3) 카테고리 배분대로 채우고, 모자라면 남은 후보로 보충 (모두 입력 순서 유지)
  const alive = [];
  for (let i = 0; i < n; i++) if (!gone.has(i)) alive.push(i);
  const chosen = new Set();
  for (const q of quotasFor(total)) {
    let need = q.count;
    for (const i of alive) {
      if (need <= 0) break;
      if (!chosen.has(i) && items[i].category === q.key) { chosen.add(i); need--; }
    }
  }
  for (const i of alive) {
    if (chosen.size >= total) break;
    chosen.add(i);
  }
  const selectedIdx = [...chosen].sort((a, b) => a - b).slice(0, total);

  // 선별 근거를 항목에 남긴다 (리포트·로그용). 후보 인덱스는 0부터.
  const selected = selectedIdx.map((i) => ({ ...items[i], candidateIndex: i }));
  const byCat = {};
  for (const it of selected) byCat[it.category] = (byCat[it.category] || 0) + 1;

  return {
    selected,
    removed: removed.sort((a, b) => a.index - b.index),
    unused: alive.filter((i) => !chosen.has(i)), // 살아남았지만 자리가 없어 안 실린 후보
    counts: byCat,
    candidates: n,
  };
}

// 선별 결과가 카테고리 배분보다 모자란 분야와 더 찾을 건수. 찾은 것이 재탕일 수 있어 하나씩 더 부른다.
// 배분 합계가 total이라, 어느 분야도 모자라지 않으면 전체 건수도 모자라지 않는다.
export function selectionShortfall(selection, total = config.total) {
  return quotasFor(total)
    .map((q) => ({ key: q.key, need: q.count - (selection.counts[q.key] || 0) }))
    .filter((x) => x.need > 0)
    .map((x) => ({ key: x.key, need: x.need + 1 }));
}

// a가 b보다 건수가 적거나, 건수는 같아도 분야 배분을 덜 채웠는지
function isWorse(a, b, total) {
  const empty = (sel) => selectionShortfall(sel, total).reduce((n, x) => n + x.need - 1, 0);
  return a.selected.length < b.selected.length ||
    (a.selected.length === b.selected.length && empty(a) > empty(b));
}

// 판정 → 선별 → (모자란 분야가 있으면) 그 분야만 더 찾아 후보에 더하고 판정·선별을 한 번 더 한다.
// 보충을 선별 뒤에 하는 이유: 예전에는 재탕을 빼기 전에 보충할지 정해서, 그 뒤 재탕으로 빠진 자리를 채우지 못했다.
// 2026-11-21~12-22 발송 32일 중 10일이 건수나 분야가 모자란 채 나갔다 (12-07은 후보 13건 중 5건이 재탕으로 빠져
// 8건, XR·우주 0건).
//   judge(items) → 판정 리포트 (실패하면 throw), topup(short, items) → 새 후보 배열. 없으면 null.
// 판정·보충이 실패하거나 보충 뒤 오히려 줄어도, throw하지 않고 그때까지의 가장 나은 선별을 돌려준다. 발송을 막지 않기 위해서다.
export async function judgeAndSelect({ items, total = config.total, judge = null, topup = null }) {
  let report = null;
  if (judge) {
    try {
      report = await judge(items);
    } catch (e) {
      console.error(`[judge] 판정 실패 → 재탕·중복은 걸러지지 않지만 분야 배분은 지켜 선별합니다: ${e.message}`);
    }
  }
  const first = { items, report, selection: selectItems(items, report, { total }), topup: null };
  const short = selectionShortfall(first.selection, total);
  if (!topup || short.length === 0) return first;

  console.log(`[select] 모자란 분야: ${short.map((x) => `${x.key} ${x.need - 1}`).join("·")}건 → 그 분야만 더 찾습니다`);
  try {
    const extra = await topup(short, items);
    if (extra.length === 0) return first;
    // 새 후보는 뒤에 붙인다. 같은 사건이면 먼저 모은 기사가 남아, 새 기사 하나가 이미 고른 기사 둘을 밀어내지 않는다
    const merged = [...items, ...extra];
    const mergedReport = judge && await judge(merged).catch((e) => {
      if (report) throw e; // 처음 판정은 됐으니, 재탕을 거르지 못한 목록보다 처음 선별이 낫다
      return null;
    });
    const selection = selectItems(merged, mergedReport, { total });
    selection.selected = sortByImportance(selection.selected); // 뒤에 붙인 기사도 메일에는 중요도 순으로 싣는다
    const added = { short, added: extra.length };
    // 판정 확률은 부를 때마다 조금씩 달라(±0.02), 기준 바로 아래 있던 기사가 이번에는 재탕으로 빠질 수 있다.
    // 처음 판정이 실패했다면 줄어든 것은 재탕을 이제야 뺐기 때문이니 새 선별을 쓴다
    if (report && isWorse(selection, first.selection, total)) {
      console.log(`[select] 보충 뒤 선별이 ${selection.selected.length}건으로 오히려 줄어, 처음 선별한 ${first.selection.selected.length}건으로 진행합니다`);
      return { ...first, topup: added };
    }
    return { items: merged, report: mergedReport, selection, topup: added };
  } catch (e) {
    console.error(`[select] 보충 실패 → 처음 선별한 ${first.selection.selected.length}건으로 진행합니다: ${e.message}`);
    return first;
  }
}

// 콘솔 한 줄 요약 + 제거 목록
export function formatSelection(sel, items) {
  const lines = [];
  const LABEL = {
    offtopic: (r) => `주제 이탈(해당 없음 ${r.prob.toFixed(2)})`,
    generic: (r) => `일반론(사건성 ${r.prob.toFixed(2)})`,
    repeat: (r) => `재탕 ${r.prob.toFixed(2)}`,
    duplicate: (r) => `중복(#${r.of + 1}과 같은 사건 ${r.prob.toFixed(2)})`,
  };
  const reasons = sel.removed.map((r) => `#${r.index + 1} ${LABEL[r.reason](r)} "${items[r.index].headline}"`);
  const counts = Object.entries(sel.counts).map(([k, v]) => `${k} ${v}`).join(", ");
  lines.push(`[select] 후보 ${sel.candidates}건 → 제거 ${sel.removed.length}건 → ${sel.selected.length}건 선별 (${counts}), 미사용 ${sel.unused.length}건`);
  for (const r of reasons) lines.push(`  - 제거: ${r}`);
  return lines.join("\n");
}
