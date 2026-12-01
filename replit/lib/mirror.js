/* 구글 시트 사본: 신청자·결제·이벤트를 기존 「12_야남 무료자료 신청 DB」 시트에도 그대로 한 줄씩 남긴다.
 * (코치님 보기용 + 매일 아침 숫자 점검이 시트를 읽음). 원본은 Postgres, 시트는 사본.
 * 기존 Apps Script /exec 에 kind:"mirror" 로 보냄. 서명 = sha256(FT_KEY + "|mirror") — 열쇠 원문은 보내지 않음.
 * 실패해도 신청·결제 처리는 막지 않음(로그만). MIRROR_URL 이 없으면 COPY_SOURCE_URL 을 씀. MIRROR_OFF=1 이면 끔. */
const crypto = require("crypto");

const URL_ = () => String(process.env.MIRROR_URL || process.env.COPY_SOURCE_URL || "").trim();
const sig = () => crypto.createHash("sha256").update(String(process.env.FT_KEY || "").trim() + "|mirror").digest("hex");

async function mirror(tab, rows) {
  if (process.env.MIRROR_OFF === "1" || !URL_() || !process.env.FT_KEY || !rows || !rows.length) return false;
  try {
    const r = await fetch(URL_(), {
      method: "POST", headers: { "Content-Type": "text/plain" }, redirect: "follow", signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ kind: "mirror", sig: sig(), tab, rows }),
    });
    const t = await r.text();
    if (!/"ok"\s*:\s*true/.test(t)) { console.error("[mirror]", tab, r.status, t.slice(0, 200)); return false; }
    return true;
  } catch (e) { console.error("[mirror]", tab, e.message); return false; }
}

module.exports = { mirror, sig };
