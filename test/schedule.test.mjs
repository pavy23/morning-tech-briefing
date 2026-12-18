// test/schedule.test.mjs — 예약 실행 판단. 실제 사고(2026-12-15~16) 시각으로 확인한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isScheduledRun, alreadySent, minutesUntilSendAt, scheduleDelay } from "../src/schedule.mjs";

const kst = (s) => new Date(`${s}+09:00`);

test("minutesUntilSendAt: 자정을 넘긴 예약 실행은 아직 발송 시각 전으로 본다", () => {
  // 12-15 23:59:55에 gate를 지난 실행이 00:00:00에 발송 단계를 시작해 12-16자를 00:01에 보냈다
  assert.equal(minutesUntilSendAt("07:50", kst("2026-12-16T00:00:00")), 470);
  assert.equal(minutesUntilSendAt("07:50", kst("2026-12-15T23:59:55")), -970);
  assert.equal(minutesUntilSendAt("07:50", kst("2026-12-15T21:06:00")), -796);
});

test("minutesUntilSendAt: 발송 시각 근처와 형식", () => {
  assert.equal(minutesUntilSendAt("07:50", kst("2026-12-18T07:24:00")), 26);
  assert.equal(minutesUntilSendAt("07:50", kst("2026-12-18T07:50:40")), -1);
  assert.equal(minutesUntilSendAt("7:50", kst("2026-12-16T00:00:00")), 470);
  for (const bad of ["abc", "25:00", "07:60", "", undefined, null]) {
    assert.equal(minutesUntilSendAt(bad, kst("2026-12-18T07:00:00")), null, String(bad));
  }
});

test("isScheduledRun: cron이나 as_scheduled 호출만 예약 실행", () => {
  assert.equal(isScheduledRun({ GITHUB_EVENT_NAME: "schedule" }), true);
  assert.equal(isScheduledRun({ GITHUB_EVENT_NAME: "workflow_dispatch", AS_SCHEDULED: "1" }), true);
  assert.equal(isScheduledRun({ GITHUB_EVENT_NAME: "workflow_dispatch" }), false);
  assert.equal(isScheduledRun({}), false);
});

test("alreadySent: 오늘 날짜가 이력에 있으면 이미 보낸 것", () => {
  const history = [{ date: "2026-12-17" }, { date: "2026-12-18" }];
  assert.equal(alreadySent(history, "2026-12-18"), true);
  assert.equal(alreadySent(history, "2026-12-19"), false);
  assert.equal(alreadySent([], "2026-12-19"), false);
});

test("scheduleDelay: 늦게 시작한 예약과 자정 표기", () => {
  // 00:23 KST 예약이 12-15 21:07 KST에야 시작
  const late = scheduleDelay("23 15 * * *", kst("2026-12-15T21:07:00"));
  assert.equal(late.minutes, 1244);
  assert.equal(late.text, "예정 00:23 KST → 시작 21:07 KST (지연 1244분)");
  // 자정은 "24:23"이 아니라 "00:23" (2026-11-04 Node 20에서 있었던 표기 문제)
  const onTime = scheduleDelay("23 15 * * *", kst("2026-11-04T00:23:00"));
  assert.equal(onTime.minutes, 0);
  assert.equal(onTime.text, "예정 00:23 KST → 시작 00:23 KST (지연 0분)");
  assert.equal(scheduleDelay("", kst("2026-12-18T07:00:00")), null);
});
