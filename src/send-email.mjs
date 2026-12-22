// src/send-email.mjs
// Resend API로 HTML 이메일 발송

export async function sendEmail({ to, from, subject, html, text, idempotencyKey }) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY 환경변수가 없습니다");

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    // 응답 없이 매달리면 index.mjs의 재시도까지 가지 못한다. 같은 Idempotency-Key로 다시 보내므로 두 번 발송되지 않는다
    signal: AbortSignal.timeout(30_000),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: JSON.stringify({
      from,
      to: Array.isArray(to) ? to : [to],
      subject,
      html,
      text,
    }),
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(
      `Resend API ${res.status}: ${data?.message || JSON.stringify(data)}`
    );
  }

  return data; // { id: "..." }
}
