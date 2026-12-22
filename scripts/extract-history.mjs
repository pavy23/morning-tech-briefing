// scripts/extract-history.mjs
// 과거 GitHub Actions 실행 로그(보관 90일)에서 실제 발송된 브리핑 헤드라인을 추출해
// backtest/days.json 으로 저장한다. Actions 러너에 기본 설치된 gh CLI를 사용한다.
//
// 출력 형식: { days: [ { date: "2026-09-19", run_id, items: [ { category, headline, prod_repeat } ] } ] }
// prod_repeat: 그 실행의 섀도 판정이 매긴 재탕 확률 (섀도 판정 이전 로그나 이력이 없던 날은 null)
// 같은 날짜에 발송이 여러 번이면(수동 테스트) 가장 늦은 실행을 채택한다.

import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const OUT = process.argv[2] || "backtest/days.json";
const WORKFLOW = process.env.BACKTEST_WORKFLOW || "daily.yml";
// 예약이 하루 8번이라 로그가 남는 90일이면 실행이 700건을 넘는다 (400건이면 50일치에서 끊겼다)
const LIMIT = process.env.BACKTEST_RUN_LIMIT || "1000";

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

// 발송하지 않고 끝난 실행(오늘 이미 보낸 날의 나머지 예약)은 1분 안에 끝난다. 하루 대부분이 그런 실행이라
// 로그를 받지 않고 건너뛴다. 2026-12-11~12-22 실행 100건 실측: 이미 보낸 날의 예약 실행은 최대 56초, 발송한 실행은 최소 83초.
export function mayHaveSent(run) {
  const sec = (Date.parse(run.updatedAt) - Date.parse(run.startedAt || run.createdAt)) / 1000;
  return !Number.isFinite(sec) || sec >= 60;
}

// 로그 한 실행분에서 날짜·발송 여부·헤드라인 목록을 뽑는다 (export: 단위 테스트용)
export function parseRunLog(text, createdAt) {
  const sent = /발송 완료/.test(text);
  let date = null;
  const m = text.match(/시각\(KST\): (\d{4})\. (\d{1,2})\. (\d{1,2})\./);
  if (m) date = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  else if (createdAt) date = new Date(createdAt).toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" });

  // 운영 섀도 판정 줄의 재탕 확률 (요약까지 보고 판정한 값):
  // "01. 관련도 1.25 (conf 0.72) [AI] 사건 0.92 이탈 0.01 재탕 0.08 | 헤드라인"
  const prodRepeat = new Map();
  for (const line of text.split("\n")) {
    const s = line.match(/(?:^|\s)\d{2}\. 관련도 [\d.]+ \(conf [\d.]+\) \[[^\]]+\] .*?재탕 ([\d.]+)(?:⚠️)? \| (.+?)\s*$/);
    if (s) prodRepeat.set(s[2], Number(s[1]));
  }

  const items = [];
  const seen = new Set();
  for (const line of text.split("\n")) {
    // gh run view --log 는 "job\tstep\ttimestamp text" 형태로 접두사가 붙는다 → 뒤쪽만 본다
    const mm = line.match(/(?:^|\s)(\d{2})\. \[([^\]]+)\] (.+?)\s*$/);
    if (!mm) continue;
    const idx = Number(mm[1]);
    if (seen.has(idx)) continue; // 섀도 블록 등 뒤에 오는 동일 번호는 무시
    seen.add(idx);
    const headline = mm[3].replace(/ \(직접URL\)$/, "").replace(/ ⚠️검색폴백$/, "").trim();
    items.push({ category: mm[2].trim(), headline, prod_repeat: prodRepeat.get(headline) ?? null });
  }
  return { date, sent, items };
}

async function main() {
  const runs = JSON.parse(gh([
    "run", "list", "--workflow", WORKFLOW, "--limit", LIMIT,
    "--json", "databaseId,createdAt,startedAt,updatedAt,event,conclusion,status",
  ]));
  const candidates = runs.filter(mayHaveSent);
  console.log(`[extract] 실행 목록 ${runs.length}건 중 발송했을 만한 ${candidates.length}건의 로그를 읽습니다`);

  const byDate = new Map();
  let parsed = 0, skipped = 0;
  for (const run of candidates) {
    if (run.status !== "completed" || run.conclusion !== "success") { skipped++; continue; }
    let text;
    try {
      text = gh(["run", "view", String(run.databaseId), "--log"]);
    } catch (e) {
      console.error(`[extract] run ${run.databaseId} 로그 읽기 실패: ${String(e.message).slice(0, 120)}`);
      skipped++;
      continue;
    }
    const r = parseRunLog(text, run.createdAt);
    if (!r.sent || !r.date || r.items.length === 0) { skipped++; continue; }
    parsed++;
    const prev = byDate.get(r.date);
    if (!prev || new Date(run.createdAt) > new Date(prev.createdAt)) {
      byDate.set(r.date, { date: r.date, run_id: run.databaseId, createdAt: run.createdAt, items: r.items });
    }
  }

  const days = [...byDate.values()]
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .map(({ createdAt, ...d }) => d);

  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify({ extracted_at: new Date().toISOString(), days }, null, 2));
  console.log(`[extract] 발송 로그 ${parsed}건 파싱, ${skipped}건 제외 → ${days.length}일치 저장: ${OUT}`);
  if (days.length) console.log(`[extract] 기간: ${days[0].date} ~ ${days[days.length - 1].date}`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
