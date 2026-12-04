/* 솔라피 문자·알림톡 (HMAC-SHA256). 솔라피는 등록된 고정 IP 요청만 받으므로 SMS_RELAY(AWS 고정 IP 중계 서버,
 * relay/relay.py)를 그대로 거친다. 키는 중계 서버에 두지 않고, 여기서 서명한 Authorization 헤더만 넘긴다. */
const crypto = require("crypto");
const { C, prop, TEST } = require("./config");
const { pool, memCache } = require("./db");
const { kst, uuid, addQ } = require("./util");
const { sendMail } = require("./mailer");

/* 문자 폭탄 대비 하루 총 발송 상한. buyer=true(구매자 문자)는 무료 신청 상한과 상관없이 보냄 */
async function smsQuota(buyer) {
  const max = +(prop("SMS_DAILY_MAX") || 300), k = "sms_" + kst(new Date(), "yyyyMMdd");
  const freeMax = +(prop("SMS_FREE_MAX") || 250); // 솔라피 일일 한도 안에서 구매자 몫을 남겨 둠
  const limit = buyer ? max : Math.min(max, freeMax);
  // 한 문장으로 "상한 미만이면 +1" (인스턴스가 여러 개여도 정확)
  const r = await pool.query(
    "INSERT INTO kv_cache (key, value, expires_at) VALUES ($1, '1', now() + interval '3 days') " +
    "ON CONFLICT (key) DO UPDATE SET value = (kv_cache.value::int + 1)::text WHERE kv_cache.value::int < $2 RETURNING value", [k, limit]);
  if (r.rows.length && +r.rows[0].value <= limit) return true;
  const n = +(((await pool.query("SELECT value FROM kv_cache WHERE key = $1", [k])).rows[0] || {}).value || 0);
  if (n >= max && (buyer || n < freeMax)) { // 상한 도달 메일은 하루 1통
    const first = (await pool.query("INSERT INTO kv_cache VALUES ($1, '1', now() + interval '3 days') ON CONFLICT (key) DO NOTHING RETURNING key", [k + "_mail"])).rows.length;
    if (first && prop("ADMIN_EMAIL")) sendMail({ to: prop("ADMIN_EMAIL"), subject: "[야심한 남자] 오늘 문자 상한(" + max + "건) 도달",
      text: "오늘 문자 인증 발송이 상한에 닿았어요. 오늘은 문자 인증 없이 신청만 받습니다.\n평소보다 많다면 누가 일부러 반복 요청하는 것일 수 있어요. 신청자 표를 확인해 주세요.\n상한은 Secrets 의 SMS_DAILY_MAX 로 바꿀 수 있어요." }).catch(() => {});
  }
  return false;
}

async function solapi(message, buyer) {
  if (!(await smsQuota(buyer))) return { ok: false, quota: true, error: "daily cap" };
  const date = new Date().toISOString();
  const salt = uuid().replace(/-/g, "");
  const sig = crypto.createHmac("sha256", prop("SOLAPI_SECRET")).update(date + salt).digest("hex");
  const relay = prop("SMS_RELAY").replace(/\/$/, "");
  if (relay && memCache.get("relay_down")) return { ok: false, error: "relay down (cached)" }; // 중계 서버가 죽었으면 10분 동안 바로 건너뜀
  let res, body;
  try {
    res = await fetch((relay || "https://api.solapi.com") + "/messages/v4/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "HMAC-SHA256 apiKey=" + prop("SOLAPI_KEY") + ", date=" + date + ", salt=" + salt + ", signature=" + sig },
      body: JSON.stringify({ message }),
      signal: AbortSignal.timeout(30000),
    });
    body = await res.text();
  } catch (err) {
    if (relay) memCache.put("relay_down", "1", 600);
    return { ok: false, error: String(err && (err.cause || err.message) || err).slice(0, 150) };
  }
  return res.status < 300 ? { ok: true } : { ok: false, error: res.status + " " + body.slice(0, 150) };
}

async function sendKakao(phone, name) {
  if (TEST() || !prop("KAKAO_PFID")) return "카톡 미연결";
  const r = await solapi({
    to: phone, from: prop("SMS_FROM"),
    kakaoOptions: { pfId: prop("KAKAO_PFID"), templateId: prop("KAKAO_TEMPLATE_ID"), variables: { "#{이름}": name || "고객", "#{링크}": prop("FREE_PDF_URL") } },
  });
  return r.ok ? "알림톡 발송" : "알림톡 실패: " + r.error;
}

/* 신청 완료 문자: 내 무료 E-BOOK 페이지 링크(정보성) */
async function sendMyLinkSms(phone, id) {
  if (TEST()) return "링크 문자(테스트 모드)";
  const r = await solapi({ to: phone, from: prop("SMS_FROM"), text: "[야심한남자] 무료 E-BOOK 신청 완료\n\n내 E-BOOK 페이지: " + C.MY_PAGE + "?id=" + id + "\n\n이 문자를 보관해 두면 언제든 이어서 읽을 수 있어요." });
  return r.ok ? "링크 문자 발송" : (r.quota ? "링크 문자 상한" : "링크 문자 실패: " + r.error);
}

/* 새 무료 랜딩(free-new.html) 신청 완료 문자: 무료 전자책 바로 열기 링크 1개(정보성) */
async function sendEbookSms(phone) {
  if (TEST()) return "전자책 문자(테스트 모드)";
  const r = await solapi({ to: phone, from: prop("SMS_FROM"), text: "[야심한남자] 신청하신 무료 전자책입니다.\n\n바로 읽기: " + addQ(prop("FREE_PDF_URL"), "src=sms") + "\n\n이 문자를 보관해 두면 언제든 다시 읽을 수 있어요.\n\n광고성 정보 수신 동의 " + kst(new Date(), "yyyy.MM.dd") + " 처리(라이프빌드업). 수신거부: 010-5410-7771로 '거부' 문자" });
  return r.ok ? "전자책 문자 발송" : (r.quota ? "전자책 문자 상한" : "전자책 문자 실패: " + r.error);
}

/* 구매 감사 + 읽기 링크 문자 (페이앱·토스 공용) */
const ftReadSms = ph => solapi({ to: ph, from: prop("SMS_FROM"), text: "[야심한남자] 패스트트랙 구매 감사합니다.\n\n바로 읽기: " + C.FT_READ_URL + "\n\n이 문자를 보관해 두면 언제든 이어서 읽을 수 있어요.\n\n환불: 결제 7일 안 열람 전 전액 환불, 열람 시작 후 철회 제한, 내용이 안내와 다르면 3개월 안 환불. 전문 https://yanam-man.replit.app/policy.html" }, true);

async function relayPing() {
  const relay = prop("SMS_RELAY").replace(/\/$/, ""), t0 = Date.now();
  let st;
  try { const r = await fetch(relay + "/health", { signal: AbortSignal.timeout(20000) }); st = r.status + " " + (await r.text()).slice(0, 60); }
  catch (err) { st = "ERR " + String(err && (err.cause || err.message) || err).slice(0, 160); }
  return { ok: true, relaySet: !!relay, relay: st, ms: Date.now() - t0 };
}

module.exports = { solapi, sendKakao, sendMyLinkSms, sendEbookSms, ftReadSms, relayPing };
