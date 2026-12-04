/* doPost / doGet 이식 (backend/apps-script.gs 와 같은 요청·응답) */
const { C, prop, TEST, SITE } = require("./config");
const { pool, withLock, cache, memCache } = require("./db");
const buffer = require("./buffer");
const { s, phoneOk, EMAIL_RE, uuid, kst, KST, addQ } = require("./util");
const { solapi, sendKakao, sendMyLinkSms, sendEbookSms, ftReadSms, relayPing } = require("./sms");

/* 유입 꼬리표(utm_*) 묶음 → "source=..&medium=..&campaign=..&content=..&v=.." (소문자, 200자) */
const utmStr = u => { if (!u || typeof u !== "object") return ""; return ["source", "medium", "campaign", "content", "v"].map(k => u[k] ? k + "=" + s(String(u[k]).toLowerCase(), 60) : "").filter(Boolean).join("&").slice(0, 200); };
const { sendMail } = require("./mailer");
const ft = require("./ft");
const { mirror } = require("./mirror");

const COPY_SRC = () => String(process.env.COPY_SOURCE_URL || "").trim(); // 예: 기존 Apps Script /exec 주소
const PUBLIC_API = () => (process.env.PUBLIC_URL || SITE).replace(/\/$/, "") + "/api"; // 메일 수신 거부 링크용

/* 메일로 E-BOOK 링크 (이메일 신청) */
async function sendLeadMail(email, name, id) {
  const html = "<div style='font-family:sans-serif;max-width:520px;line-height:1.7;color:#222'>" +
    "<p>" + (name ? name + "님, " : "") + "안녕하세요, 야심한 남자입니다.</p><p>신청하신 무료 E-BOOK을 보내드립니다.</p>" +
    "<p><a href='" + C.MY_PAGE + "?id=" + id + "' style='display:inline-block;background:#d9b15f;color:#1a1407;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold'>내 E-BOOK 페이지 열기</a></p>" +
    "<p style='font-size:13px;color:#666'>이 메일을 보관해 두면 언제든 다시 읽을 수 있어요.</p>" +
    "<p>읽어보고 혼자서 더 빠르게 바꾸고 싶다면 실전 가이드 <a href='" + C.FASTTRACK_URL + "?src=mail&c=" + id + "'>패스트트랙</a>(신청자 14일 전용가 " + C.COUPON_PRICE + ")도 준비되어 있습니다.</p><hr style='border:none;border-top:1px solid #eee'><p style='font-size:12px;color:#888'>무료 E-BOOK 신청에 따라 발송된 메일입니다. <a style='color:#888' href='" + PUBLIC_API() + "?unsub=" + encodeURIComponent(email) + "'>수신 거부</a></p></div>";
  const r = await sendMail({ to: email, subject: "[야심한 남자] 신청하신 무료 E-BOOK 보내드립니다", html });
  return r.ok ? "메일 발송" : r.stub ? "메일 미발송(SMTP 없음)" : "메일 실패: " + r.error;
}

async function post(d) {
  const now = new Date();
  switch (d.kind) {
    case "event":
      buffer.pushEvent({ at: now, type: s(d.type, 20), target: s(d.target, 40), src: s(d.src, 60), vid: s(d.vid, 20), ua: s(d.ua, 120) });
      return { ok: true };

    case "sendCode": {
      const p = s(d.phone, 11);
      if (!phoneOk(p)) return { ok: false, error: "휴대전화 번호를 확인해 주세요." };
      const cntKey = "cnt_" + p, cnt = +((await cache.get(cntKey)) || 0);
      if (cnt >= 5) return { ok: false, error: "잠시 후 다시 시도해 주세요. (10분 제한)" };
      const vKey = "vsms_" + s(d.vid, 20), vCnt = +((await cache.get(vKey)) || 0); // 같은 브라우저는 6시간에 3번
      if (d.vid && vCnt >= 3) return { ok: false, error: "인증 요청이 너무 많아요. 잠시 후 다시 시도해 주세요." };
      await cache.put(cntKey, cnt + 1, 600); if (d.vid) await cache.put(vKey, vCnt + 1, 21600);
      // 이미 신청한 번호면 인증번호도 보내지 않음
      const dup = (await pool.query("SELECT 1 FROM leads WHERE phone = $1 LIMIT 1", [p])).rows.length > 0;
      if (dup) return { ok: false, dup: true, error: "이미 등록된 회원입니다.", pdf: d.flow === "v2" ? addQ(prop("FREE_PDF_URL"), "src=lp_dup") : undefined };
      const code = TEST() ? "000000" : String(Math.floor(100000 + Math.random() * 900000));
      await cache.put("code_" + p, code, 300);
      if (!TEST()) {
        const r = await solapi({ to: p, from: prop("SMS_FROM"), text: "[야심한 남자] 인증번호 " + code + " (5분 안에 입력해 주세요)" });
        if (!r.ok) { await cache.put("skip_" + p, "1", 1800); return { ok: false, skip: true }; } // 상한·솔라피 장애: 이 번호는 30분간 인증 없이 신청 허용
      }
      return { ok: true };
    }

    case "verifyCode": {
      const p = s(d.phone, 11), c = s(d.code, 6);
      const saved = await cache.get("code_" + p);
      if (!saved) return { ok: false, error: "인증번호가 만료됐어요. 다시 받아 주세요." };
      if (saved !== c) {
        const wk = "vbad_" + p, w = +((await cache.get(wk)) || 0) + 1; await cache.put(wk, w, 300);
        if (w >= 5) { await cache.remove("code_" + p); await cache.remove(wk); return { ok: false, error: "여러 번 틀렸어요. 인증번호를 다시 받아 주세요." }; }
        return { ok: false, error: "인증번호가 맞지 않습니다." };
      }
      await cache.remove("vbad_" + p);
      await cache.remove("code_" + p);
      const token = uuid();
      await cache.put("tok_" + token, p, 1800);
      return { ok: true, token };
    }

    case "copySave": { // 코치님 편집 모드(free.html?edit=키) 저장. COPY_SOURCE_URL 이 있으면 기존 Apps Script(문구 시트)로 그대로 넘김
      if (COPY_SRC()) {
        const r = await fetch(COPY_SRC(), { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ kind: "copySave", key: s(d.key, 40), copy: d.copy || {} }), redirect: "follow" });
        memCache.remove("copy_free");
        try { return JSON.parse(await r.text()); } catch (e) { return { ok: false, error: "저장 실패. 잠시 후 다시 해 주세요." }; }
      }
      const key = String(prop("COPY_EDIT_KEY")).trim();
      if (!key || s(d.key, 40) !== key) return { ok: false, error: "편집 권한이 없어요." };
      const copy = d.copy || {};
      const rows = (await pool.query("SELECT key, value FROM landing_copy")).rows;
      let n = 0;
      for (const r of rows) {
        if (typeof copy[r.key] === "string") { const v = copy[r.key].slice(0, 400); if (v !== r.value) { await pool.query("UPDATE landing_copy SET value = $2 WHERE key = $1", [r.key, v]); n++; } }
      }
      memCache.remove("copy_free");
      return { ok: true, changed: n };
    }

    case "lead": {
      const name = s(d.name, 20).trim();
      const email = s(d.email, 100).trim().toLowerCase();
      let phone = "";
      if (d.token) { // 휴대폰 인증 신청
        phone = (await cache.get("tok_" + d.token)) || "";
        if (!phone || phone !== s(d.phone, 11)) return { ok: false, error: "휴대전화 인증을 다시 해 주세요." };
      } else if (d.phone) { // 문자 인증 없이 신청
        phone = s(d.phone, 11);
        if (!phoneOk(phone)) return { ok: false, error: "휴대전화 번호를 확인해 주세요." };
        if (d.flow === "v2" && !(await cache.get("skip_" + phone))) return { ok: false, error: "휴대전화 인증을 다시 해 주세요." }; // 서버가 건너뛰기를 허용한 번호만
      } else if (!EMAIL_RE.test(email)) {
        return { ok: false, error: "invalid" };
      }
      if (!d.agreePrivacy) return { ok: false, error: "필수 동의가 필요합니다." };
      const V2 = d.flow === "v2";
      if (V2 && C.V2_MARKETING_REQUIRED && !d.agreeMarketing) return { ok: false, error: "필수 동의가 필요합니다." };

      return withLock(async db => {
        const hit = (await db.query("SELECT lead_id FROM leads WHERE ($1 <> '' AND phone = $1) OR ($2 <> '' AND email = $2) ORDER BY id LIMIT 1", [phone, email])).rows[0];
        const dup = !!hit;
        if (dup && phone && !d.quiz) return { ok: false, dup: true, error: "이미 등록된 회원입니다." };
        const id = hit && hit.lead_id && (d.token || !phone) ? String(hit.lead_id) : uuid().slice(0, 12); // 인증 안 된 번호로 남의 전용 페이지를 받아 가지 못하게
        let result = "중복(재발송 안 함)";
        const res = [];
        let smsSent = false;
        if (V2) { // 새 무료 랜딩(free-new.html): 문자 1통(무료 전자책 링크)만
          if (!dup && phone && d.token) { const x = await sendEbookSms(phone); res.push(x); smsSent = / 발송|테스트/.test(x); }
        } else {
          if (!dup) {
            if (phone) res.push(await sendKakao(phone, name));
            if (email) res.push(await sendLeadMail(email, name, id));
          }
          if (phone && d.token) res.push(await sendMyLinkSms(phone, id));
        }
        if (res.length) result = (dup ? "중복 / " : "") + res.join(" / ");
        await db.query("INSERT INTO leads (created_at, name, phone, email, agree_privacy, agree_marketing, src, vid, send_result, lead_id, quiz, page, utm) VALUES ($1,$2,$3,$4,'Y',$5,$6,$7,$8,$9,$10,$11,$12)",
          [now, name, phone, email, d.agreeMarketing ? (phone && !d.token ? "미인증" : "Y") : "N", s(d.src, 60), s(d.vid, 20), result, id, s(d.quiz, 800), V2 ? "free-new" : s(d.page, 20), utmStr(d.utm)]);
        mirror("leads", [{ at: now, name, phone, email, mk: !!d.agreeMarketing, src: s(d.src, 60), vid: s(d.vid, 20), result, id, quiz: s(d.quiz, 800) }]); // 기다리지 않음(신청 응답을 늦추지 않게)
        const token = uuid();
        if (phone) await cache.put("tok_" + token, phone, 1800, db);
        if (V2) return { ok: true, dup, sms: smsSent, pdf: addQ(prop("FREE_PDF_URL"), "src=lp_done") };
        return { ok: true, dup, token, id, my: C.MY_PAGE + "?id=" + id, pdf: prop("FREE_PDF_URL"), fasttrack: C.FASTTRACK_URL };
      });
    }

    case "tossConfirm": return tossConfirm(d);
    case "ftClaim": return ft.ftClaim(d);
    case "demoAuth": return ft.demoAuth(d);
    case "ftStart": case "ftCode": case "ftMailCode": case "ftForgot": case "ftOpen": case "ftPos": return ft.ftReader(d);

    case "booking": {
      let phone = d.token ? ((await cache.get("tok_" + d.token)) || "") : "";
      if (!phone && d.id) { // 전용 페이지에서 예약
        const r = (await pool.query("SELECT name, phone FROM leads WHERE lead_id = $1 ORDER BY id LIMIT 1", [String(d.id)])).rows[0];
        if (r) { phone = r.phone; if (!d.name) d.name = r.name; }
      }
      if (!phone) return { ok: false, error: "세션이 만료되었습니다." };
      const sl = (Array.isArray(d.slots) ? d.slots : []).slice(0, 3).map(x => s(x, 30));
      await pool.query("INSERT INTO bookings (created_at, name, phone, slot1, slot2, slot3, memo, src, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'대기')",
        [now, s(d.name, 20), phone, sl[0] || "", sl[1] || "", sl[2] || "", s(d.memo, 300), s(d.src, 60)]);
      return { ok: true };
    }
  }
  return { ok: false, error: "unknown kind" };
}

/* 페이앱 공통 통보 URL (form POST). 응답 본문 "SUCCESS" 를 받아야 페이앱이 재통보를 멈춘다 */
async function payappFeedback(p) {
  const ok = !!prop("PAYAPP_LINKVAL") && p.linkval === prop("PAYAPP_LINKVAL") && p.userid === C.PAYAPP_USERID;
  const ph = s(p.recvphone, 11).replace(/[^0-9]/g, "");
  let sendTo = null;
  await withLock(async db => {
    const found = (await db.query("SELECT id, grant_email FROM payments WHERE pay_no = $1 ORDER BY id LIMIT 1", [String(p.mul_no)])).rows[0];
    const row = [new Date(), String(p.mul_no), String(p.pay_state), s(p.goodname, 60), Number(p.price) || 0, ph, String(p.pay_type || ""), s(p.pay_date, 20), ok ? "Y" : "N"];
    let rowId = found && found.id;
    if (!found) rowId = (await db.query("INSERT INTO payments (notified_at, pay_no, state, product, amount, phone, method, pay_date, verified) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id", row)).rows[0].id;
    else if (ok) await db.query("UPDATE payments SET notified_at=$2, pay_no=$3, state=$4, product=$5, amount=$6, phone=$7, method=$8, pay_date=$9, verified=$10 WHERE id=$1", [found.id, ...row]); // 검증된 통보만 상태 갱신, 권한 칸은 유지
    if (ok && String(p.pay_state) === "4" && C.FT_MATCH.test(String(p.goodname)) && (!found || !found.grant_email)) {
      if (phoneOk(ph) && !TEST()) {
        const m = await ftReadSms(ph);
        await db.query("UPDATE payments SET grant_email = $2 WHERE id = $1", [rowId, m.ok ? "읽기 문자 발송" : "문자 실패"]);
      }
    }
  });
  await mirrorPayment(String(p.mul_no));
  return "SUCCESS";
}

/* 결제 한 줄을 시트 사본에 (결제번호 기준으로 있으면 갱신) */
async function mirrorPayment(payNo) {
  const r = (await pool.query("SELECT * FROM payments WHERE pay_no = $1 ORDER BY id LIMIT 1", [payNo])).rows[0];
  if (r) await mirror("payments", [{ at: r.notified_at, no: r.pay_no, state: r.state, product: r.product, amount: r.amount, phone: r.phone, method: r.method, payDate: r.pay_date, verified: r.verified, grant: r.grant_email, grantAt: r.granted_at }]);
}

/* 토스페이먼츠 결제 승인 (pay-done.html) */
async function tossFetch(path, body) {
  const opt = { method: body ? "POST" : "GET", headers: { Authorization: "Basic " + Buffer.from(prop("TOSS_SECRET_KEY") + ":").toString("base64") }, signal: AbortSignal.timeout(30000) };
  if (body) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
  try { const res = await fetch(C.TOSS_API + path, opt); const t = await res.text(); return { code: res.status, j: JSON.parse(t || "{}") }; }
  catch (err) { return { code: 0, j: { message: String(err).slice(0, 150) } }; }
}

async function tossConfirm(d) {
  const key = prop("TOSS_SECRET_KEY");
  if (!key) return { ok: false, final: true, error: "결제 기능을 준비 중이에요. 잠시 후 다시 시도해 주세요." };
  const paymentKey = s(d.paymentKey, 200), orderId = s(d.orderId, 64), amount = Number(d.amount);
  const phone = s(d.phone, 11).replace(/[^0-9]/g, "");
  if (!paymentKey || !/^[A-Za-z0-9_-]{6,64}$/.test(orderId)) return { ok: false, final: true, error: "결제 정보가 올바르지 않아요." };
  if (amount !== C.TOSS_PRICE) return { ok: false, final: true, error: "결제 금액이 올바르지 않아요." };
  if (!phoneOk(phone)) return { ok: false, final: true, error: "휴대폰 번호를 확인해 주세요." };

  return withLock(async db => {
    if ((await db.query("SELECT 1 FROM payments WHERE pay_no = $1 OR pay_no = $2 LIMIT 1", [paymentKey, orderId])).rows.length) return { ok: true, again: true };
    let r = await tossFetch("confirm", { paymentKey, orderId, amount: C.TOSS_PRICE });
    if (r.code !== 200 && r.j.code === "ALREADY_PROCESSED_PAYMENT") r = await tossFetch(encodeURIComponent(paymentKey));
    const p = r.j || {};
    if (r.code !== 200 || p.status !== "DONE") {
      const msg = r.code === 0 ? "결제 서버와 연결하지 못했어요. 다시 확인해 주세요." : (p.message || "결제 승인에 실패했어요.");
      return { ok: false, final: r.code >= 400 && r.code < 500 && p.code !== "PROVIDER_ERROR", error: msg, code: p.code || "" };
    }
    if (Number(p.totalAmount) !== C.TOSS_PRICE || String(p.orderId) !== orderId) return { ok: false, final: true, error: "결제 정보가 일치하지 않아요. 카페로 문의해 주세요." };
    const product = key.indexOf("test_") === 0 ? "패스트트랙 (토스 테스트)" : "패스트트랙 (토스)";
    const at = p.approvedAt ? kst(new Date(p.approvedAt)) : KST();
    const id = (await db.query("INSERT INTO payments (notified_at, pay_no, state, product, amount, phone, method, pay_date, verified) VALUES (now(),$1,'4',$2,$3,$4,$5,$6,'Y') RETURNING id",
      [paymentKey, product, C.TOSS_PRICE, phone, s(p.method, 20), at])).rows[0].id;
    let sms = false;
    if (!TEST()) { const m = await ftReadSms(phone); sms = m.ok; await db.query("UPDATE payments SET grant_email = $2 WHERE id = $1", [id, m.ok ? "읽기 문자 발송" : "문자 실패"]); }
    return { ok: true, sms };
  }).then(async r => { if (r && r.ok && !r.again) await mirrorPayment(paymentKey); return r; });
}

/* ===== GET ===== */
async function myPage(id) {
  const rows = (await pool.query("SELECT created_at, name, quiz FROM leads WHERE lead_id = $1 ORDER BY id", [id])).rows;
  const r = rows[0];
  if (!r) return { ok: false, error: "not found" };
  const q = rows.filter(x => x.quiz).map(x => String(x.quiz)).pop() || ""; // 가장 최근 진단
  const t = new Date(r.created_at).getTime();
  return {
    ok: true, name: String(r.name), created: t, diag: q.split(" | ")[0].replace(/^유형:\s*/, ""), deadline: t + C.COUPON_DAYS * 864e5,
    pdf: prop("FREE_PDF_URL"), fasttrack: C.FASTTRACK_URL,
    coupon: C.COUPON_URL && C.COUPON_PRICE ? { url: C.COUPON_URL, price: C.COUPON_PRICE } : null,
  };
}

/* 반환: { json } 또는 { html } 또는 { raw(JSON 문자열) } */
async function get(q) {
  if (q.copy === "free") { // 랜딩 문구. 1분 캐시(인스턴스별)
    const hit = memCache.get("copy_free");
    if (hit) return { raw: hit };
    if (COPY_SRC()) { // 코치님이 고치는 구글 시트를 그대로 쓰기: 기존 Apps Script ?copy=free 응답을 받아 1분 캐시
      try {
        const r = await fetch(COPY_SRC() + "?copy=free", { redirect: "follow" });
        const body = await r.text(); JSON.parse(body);
        memCache.put("copy_free", body, 60); return { raw: body };
      } catch (e) { console.error("copy source", e.message); } // 실패하면 아래 DB 문구로
    }
    const rows = (await pool.query("SELECT key, value FROM landing_copy ORDER BY sort, key")).rows;
    const m = {}; rows.forEach(r => { const k = String(r.key || "").trim(), v = String(r.value || "").trim(); if (/^[a-z_0-9]+$/.test(k) && v) m[k] = v.slice(0, 400); });
    const body = JSON.stringify({ ok: true, copy: m }); memCache.put("copy_free", body, 60);
    return { raw: body };
  }
  if (q.ping === "relay") return { json: await relayPing() };
  if (q.my) return { json: await myPage(String(q.my)) };
  if (q.demo) return { json: await ft.demoGet(q) };
  if (q.pos) { // 무료 E-BOOK 이어 읽기: 마지막 pos 이벤트
    const id = String(q.pos).slice(0, 20);
    const pend = buffer.pendingPos(id);
    if (pend != null) return { json: { ok: true, pos: String(pend) } };
    const r = (await pool.query("SELECT target FROM events WHERE type = 'pos' AND vid = $1 ORDER BY id DESC LIMIT 1", [id])).rows[0];
    return { json: r ? { ok: true, pos: String(r.target) } : { ok: false } };
  }
  if (q.unsub) {
    const email = String(q.unsub).trim().toLowerCase();
    await pool.query("UPDATE leads SET agree_marketing = $2 WHERE email = $1", [email, "N(거부 " + kst(new Date(), "yyyy-MM-dd") + ")"]);
    return { html: "<meta name='viewport' content='width=device-width'><p style='font-family:sans-serif;padding:24px'>수신 거부 처리되었습니다.</p>" };
  }
  return { json: { ok: true } };
}

module.exports = { post, get, payappFeedback };
