/* 메일 발송 (Apps Script MailApp 대체). 끼워 넣는 방식:
 *  - SMTP_URL (예: smtps://user:pass@smtp.gmail.com:465) 이 있고 nodemailer 가 설치돼 있으면 실제 발송
 *  - 없으면 보내지 않고 로그만 남기고 { ok:false, stub:true } (화면에는 "메일을 보낼 수 없어요" 쪽으로 처리됨)
 * 보내는 주소: MAIL_FROM (없으면 SMTP 사용자) */
let transport = null;

async function sendMail({ to, subject, text, html, name = "야심한 남자" }) {
  const url = process.env.SMTP_URL;
  if (!url) {
    console.log("[mail:stub] SMTP_URL 없음 → 발송 안 함:", JSON.stringify({ to, subject }));
    return { ok: false, stub: true, error: "SMTP 미설정" };
  }
  try {
    if (!transport) transport = require("nodemailer").createTransport(url);
    const from = process.env.MAIL_FROM || (new URL(url).username ? decodeURIComponent(new URL(url).username) : "");
    await transport.sendMail({ from: { name, address: from }, to, subject, text, html });
    return { ok: true };
  } catch (e) {
    console.error("[mail] 실패:", e.message);
    return { ok: false, error: String(e.message || e).slice(0, 150) };
  }
}

module.exports = { sendMail };
