const crypto = require("crypto");

const s = (v, n) => String(v == null ? "" : v).slice(0, n);
const phoneOk = p => /^01[016789]\d{7,8}$/.test(p);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const uuid = () => crypto.randomUUID();
const mask = p => p.slice(0, 3) + "-****-" + p.slice(-4);
const maskMail = m => { const [a, b] = m.split("@"); return a.slice(0, Math.min(2, a.length)) + "***@" + b; };
const code6 = () => String(crypto.randomInt(100000, 1000000));

/* 한국 시각 문자열 (Utilities.formatDate(..., "Asia/Seoul", fmt) 대신) */
function kst(d = new Date(), fmt = "yyyy-MM-dd HH:mm:ss") {
  const t = new Date(new Date(d).getTime() + 9 * 36e5);
  const p = n => String(n).padStart(2, "0");
  return fmt
    .replace("yyyy", t.getUTCFullYear()).replace("MM", p(t.getUTCMonth() + 1)).replace("dd", p(t.getUTCDate()))
    .replace("HH", p(t.getUTCHours())).replace("mm", p(t.getUTCMinutes())).replace("ss", p(t.getUTCSeconds()));
}
const KST = () => kst();
const addQ = (u, q) => String(u) + (String(u).indexOf("?") >= 0 ? "&" : "?") + q; // 주소 뒤에 ?src= 붙이기

module.exports = { s, phoneOk, EMAIL_RE, uuid, mask, maskMail, code6, kst, KST, addQ };
