// src/schedule.mjs
// GitHub 예약 실행은 수 시간씩 늦어지기도 해서(2026-09-01~10-08 실측 1.8~3.9시간, 11-03 6.1시간, 12-01 12.5~14.5시간,
// 08-24~26은 누락), 하루에 예약을 여러 번 걸어 두고 먼저 돈 실행만 메일을 보내게 한다. 정시 발송은 외부 예약 서비스가
// workflow_dispatch(as_scheduled=true)로 깨운 실행이 맡는다. 발송 시각까지 기다리는 건 워크플로의 gate 작업.

// 이번 실행을 예약 실행으로 다룰지: cron으로 시작했거나, 외부 예약 서비스가 as_scheduled=true로 불렀을 때
// (워크플로가 AS_SCHEDULED=1을 넘김). 예약 실행은 오늘 이미 보냈으면 건너뛴다.
export function isScheduledRun(env = process.env) {
  return env.GITHUB_EVENT_NAME === "schedule" || env.AS_SCHEDULED === "1";
}

// 오늘(KST) 브리핑을 이미 보냈는지: 발송에 성공하면 이력에 오늘 날짜가 기록된다
export function alreadySent(history, today) {
  return history.some((d) => d.date === today);
}

// 오늘(KST) 발송 시각(SEND_AT, "HH:MM")까지 남은 분. 지났으면 0 이하, 형식을 못 읽으면 null.
// gate는 자기가 돈 날짜를 기준으로 발송 시각이 지났는지 본다. 그래서 자정 직전에 gate를 지난 실행은 발송 단계에서
// 날짜가 바뀌어 다음 날 브리핑을 새벽에 보낼 수 있다(2026-12-15 23:59 KST에 시작한 실행이 12-16자를 00:01에 발송).
// 예약 실행은 이 값이 양수(아직 발송 시각 전)면 보내지 않는다.
export function minutesUntilSendAt(sendAt, now = new Date()) {
  const m = String(sendAt ?? "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  const KST_OFFSET_MS = 9 * 60 * 60 * 1000; // KST = UTC+9, 서머타임 없음
  const k = new Date(now.getTime() + KST_OFFSET_MS);
  const target = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate(), Number(m[1]), Number(m[2])) - KST_OFFSET_MS;
  return Math.round((target - now.getTime()) / 60000);
}

// 어느 예약에서 얼마나 늦게 시작했는지. SCHEDULE_CRON은 워크플로가 넘기는 github.event.schedule
// ("분 시 * * *", UTC). 예정 시각을 모르면 null.
export function scheduleDelay(cron, now = new Date()) {
  const m = String(cron || "").trim().match(/^(\d{1,2})\s+(\d{1,2})\s/);
  if (!m) return null;
  const planned = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), Number(m[2]), Number(m[1])));
  if (planned > now) planned.setUTCDate(planned.getUTCDate() - 1);
  // hour12: false는 Node 20에서 ko-KR 자정을 "24:23"으로 찍었다(2026-11-04). hourCycle로 00~23시를 못 박는다
  const kst = (d) => d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Seoul" });
  const minutes = Math.round((now - planned) / 60000);
  return { planned, minutes, text: `예정 ${kst(planned)} KST → 시작 ${kst(now)} KST (지연 ${minutes}분)` };
}
