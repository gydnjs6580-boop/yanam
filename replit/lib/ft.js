/* 패스트트랙 ③ 사이트에서 읽기 (ft-read.html) + 옛 ftClaim + 전달 방식 데모 */
const fs = require("fs");
const path = require("path");
const { C, prop, TEST } = require("./config");
const { pool, withLock, cache, memCache } = require("./db");
const buffer = require("./buffer");
const { s, phoneOk, EMAIL_RE, uuid, mask, maskMail, code6, KST } = require("./util");
const { solapi } = require("./sms");
const { sendMail } = require("./mailer");

const TOKEN_MEM_TTL = 600; // 출입증 → 번호 메모리 캐시(초). 여러 인스턴스에서 기기 초과 로그아웃이 늦게 반영될 수 있는 최대 시간

async function ftBuyer(phone, db = pool) { // → {paidAt(ms)} 또는 null
  const tests = (prop("FT_TEST_PHONES") || "").split(",").map(x => x.trim()).filter(Boolean);
  if (tests.indexOf(phone) >= 0) return { paidAt: Date.now(), test: true };
  const r = (await db.query("SELECT notified_at FROM payments WHERE phone = $1 AND state = '4' AND verified = 'Y' AND product LIKE $2 ORDER BY id DESC LIMIT 1", [phone, C.FT_MATCH_SQL])).rows[0];
  return r ? { paidAt: new Date(r.notified_at).getTime() } : null;
}
const ftDevices = async (phone, db = pool) =>
  (await db.query("SELECT id, token FROM ft_devices WHERE phone = $1 AND status = '사용' ORDER BY id", [phone])).rows;

async function ftIssue(phone, ua, how, db) {
  const token = uuid().replace(/-/g, "") + uuid().replace(/-/g, "").slice(0, 8);
  await db.query("INSERT INTO ft_devices (issued_at, phone, token, last_used, ua, status, method) VALUES (now(), $1, $2, now(), $3, '사용', $4)", [phone, token, s(ua, 120), how]);
  const act = await ftDevices(phone, db);
  for (const x of act.slice(0, Math.max(0, act.length - C.FT_MAX_DEVICES))) {
    await db.query("UPDATE ft_devices SET status = $2 WHERE id = $1", [x.id, "만료(기기 " + C.FT_MAX_DEVICES + "대 초과)"]);
    memCache.remove("ftt_" + x.token);
  }
  memCache.put("ftt_" + token, phone, TOKEN_MEM_TTL);
  return token;
}

async function ftWho(token) { // 출입증 → 휴대폰
  if (!token || String(token).length < 30) return "";
  const hit = memCache.get("ftt_" + token);
  if (hit) return hit;
  const r = (await pool.query("SELECT id, issued_at, phone, status FROM ft_devices WHERE token = $1 ORDER BY id DESC LIMIT 1", [String(token)])).rows[0];
  if (!r || r.status !== "사용") return "";
  if (Date.now() - new Date(r.issued_at).getTime() > C.FT_TOKEN_DAYS * 864e5) { await pool.query("UPDATE ft_devices SET status = '만료(기간)' WHERE id = $1", [r.id]); return ""; }
  await pool.query("UPDATE ft_devices SET last_used = now() WHERE id = $1", [r.id]);
  memCache.put("ftt_" + token, r.phone, TOKEN_MEM_TTL);
  return r.phone;
}

/* 열람 열쇠: 드라이브 비공개 파일(FT_KEY_FILE_ID) 내용 → Secrets 의 FT_KEY */
const ftKey = () => String(prop("FT_KEY")).trim();

const ftCodeRow = async (phone, db = pool) => {
  const r = (await db.query("SELECT code, email FROM ft_codes WHERE phone = $1", [phone])).rows[0];
  return { code: r ? r.code : "", mail: r ? r.email : "" };
};
const setCodeMail = (phone, email, db = pool) => db.query("UPDATE ft_codes SET email = $2 WHERE phone = $1", [phone, email]);

async function ftEmailFor(phone, db = pool) { // 열람코드 메일 → 결제 표 권한 이메일
  const x = await ftCodeRow(phone, db); if (EMAIL_RE.test(x.mail)) return x.mail;
  const rows = (await db.query("SELECT grant_email FROM payments WHERE phone = $1 ORDER BY id DESC", [phone])).rows;
  for (const r of rows) if (EMAIL_RE.test(String(r.grant_email).trim())) return String(r.grant_email).trim().toLowerCase();
  return "";
}
async function ftSendCodeMail(email, code) {
  const r = await sendMail({ to: email, subject: "[야심한 남자] 패스트트랙 열람 코드",
    text: "패스트트랙 열람 코드: " + code + "\n\n새 휴대폰이나 PC에서 열 때 결제하신 휴대폰 번호와 이 코드를 넣으면 이어서 읽을 수 있어요.\n\n바로 읽기: " + C.FT_READ_URL + "\n\n이 메일을 보관해 주세요. 코드는 다른 사람에게 알려 주지 마세요." });
  return r.ok;
}
async function ftCodeFor(phone, db = pool) { // 없으면 새로 만듦
  const x = await ftCodeRow(phone, db);
  if (x.code) return x.code;
  const code = code6();
  await db.query("INSERT INTO ft_codes (phone, code, issued_at, email) VALUES ($1, $2, now(), '') ON CONFLICT (phone) DO NOTHING", [phone, code]);
  return (await ftCodeRow(phone, db)).code;
}

async function ftReader(d) {
  const phone = s(d.phone, 11).replace(/[^0-9]/g, "");
  switch (d.kind) {
    case "ftStart": {
      if (!phoneOk(phone)) return { ok: false, error: "결제하신 휴대폰 번호를 확인해 주세요." };
      const b = await ftBuyer(phone);
      if (!b) return { ok: false, error: "이 번호로 확인된 패스트트랙 결제가 없어요. 결제 직후라면 1~2분 뒤 다시 시도해 주세요." };
      const first = await withLock(async db => {
        if ((TEST() || b.test) && !(await ftCodeRow(phone, db)).code && (b.test || (await ftDevices(phone, db)).length === 0)) {
          const code = await ftCodeFor(phone, db), token = await ftIssue(phone, d.ua, "첫 열람", db);
          if (!TEST()) return { ok: true, first: true, token };
          const email = await ftEmailFor(phone, db); let mailed = "";
          if (email && await ftSendCodeMail(email, code)) { await setCodeMail(phone, email, db); mailed = maskMail(email); }
          return { ok: true, first: true, code, token, mailed };
        }
        return null;
      });
      if (first) return first;
      if (!TEST() && !b.test) { // 새 기기: 결제 번호로 문자 인증번호 (번호당 10분 5회)
        const nk = "ftsn_" + phone, n = +((await cache.get(nk)) || 0);
        if (n >= 5) return { ok: false, error: "인증 요청이 많아요. 10분 뒤 다시 시도해 주세요." };
        await cache.put(nk, n + 1, 600);
        const sc = code6();
        const r = await solapi({ to: phone, from: prop("SMS_FROM"), text: "[야심한 남자] 패스트트랙 인증번호 " + sc + " (5분 안에 입력해 주세요)" }, true);
        if (r.ok) { await cache.put("ftsms_" + phone, sc, 300); return { ok: false, need: "code", sms: true }; }
        if ((await ftDevices(phone)).length === 0) { // 문자가 막힌 날 첫 기기는 바로 열기
          return withLock(async db => { await ftCodeFor(phone, db); return { ok: true, first: true, token: await ftIssue(phone, d.ua, "첫 열람(문자 실패)", db) }; });
        }
      }
      return { ok: false, need: "code" };
    }
    case "ftCode": {
      if (!phoneOk(phone)) return { ok: false, error: "휴대폰 번호를 확인해 주세요." };
      const k = "ftc_n_" + phone, n = +((await cache.get(k)) || 0);
      if (n >= 5) return { ok: false, error: "여러 번 틀렸어요. 10분 뒤 다시 시도해 주세요." };
      await cache.put(k, n + 1, 600);
      const x = await ftCodeRow(phone), c = s(d.code, 6), sms = await cache.get("ftsms_" + phone);
      if (!(sms && sms === c) && !(x.code && x.code === c)) return { ok: false, error: sms ? "인증번호가 맞지 않아요. 문자를 다시 확인해 주세요." : "열람 코드가 맞지 않아요. 잊으셨다면 아래 「코드를 잊었어요」를 눌러 주세요." };
      await cache.remove(k); if (sms === c) await cache.remove("ftsms_" + phone);
      return withLock(async db => ({ ok: true, token: await ftIssue(phone, d.ua, "새 기기 인증", db) }));
    }
    case "ftMailCode": {
      const ph = await ftWho(d.token); if (!ph) return { ok: false, error: "다시 열어 주세요." };
      const email = s(d.email, 100).trim().toLowerCase();
      if (!EMAIL_RE.test(email)) return { ok: false, error: "이메일 주소를 확인해 주세요." };
      const x = await ftCodeRow(ph); if (!x.code) return { ok: false };
      if (!(await ftSendCodeMail(email, x.code))) return { ok: false, error: "지금은 메일을 보낼 수 없어요. 화면을 캡처해 두세요." };
      await setCodeMail(ph, email);
      return { ok: true };
    }
    case "ftForgot": { // 등록된 메일로 다시 보내기 (번호당 1시간에 3번)
      if (!phoneOk(phone)) return { ok: false, error: "결제하신 휴대폰 번호를 확인해 주세요." };
      if (!(await ftBuyer(phone))) return { ok: false, error: "이 번호로 확인된 패스트트랙 결제가 없어요." };
      const k = "ftf_n_" + phone, n = +((await cache.get(k)) || 0);
      if (n >= 3) return { ok: false, error: "방금 메일을 보냈어요. 메일함(스팸함 포함)을 확인해 주세요." };
      const x = await ftCodeRow(phone); if (!x.code) return { ok: false, error: "아직 열람 코드가 없어요. 처음 결제한 휴대폰에서 먼저 열어 주세요." };
      const email = await ftEmailFor(phone);
      if (!email) return { ok: false, nomail: true, error: "등록된 메일이 없어요. 이미 열려 있는 기기가 있다면 🔑 버튼에서 코드를 볼 수 있어요. 없다면 카카오톡 채널 「야심한남자」로 결제 번호를 보내 주세요." };
      await cache.put(k, n + 1, 3600);
      if (!(await ftSendCodeMail(email, x.code))) return { ok: false, error: "지금은 메일을 보낼 수 없어요. 잠시 후 다시 눌러 주세요." };
      if (!x.mail) await setCodeMail(phone, email);
      return { ok: true, to: maskMail(email) };
    }
    case "ftOpen": {
      const ph = await ftWho(d.token);
      if (!ph) return { ok: false, relogin: true };
      if (!(await ftBuyer(ph))) return { ok: false, relogin: true, error: "결제가 취소되어 더 이상 열 수 없어요." };
      const key = ftKey(); if (!key) return { ok: false, error: "준비 중이에요. 잠시 후 다시 열어 주세요." };
      const r = (await pool.query("SELECT last_part, p1, p2 FROM ft_reads WHERE phone = $1", [ph])).rows[0];
      if (!r) await pool.query("INSERT INTO ft_reads (phone) VALUES ($1) ON CONFLICT DO NOTHING", [ph]);
      memCache.put("ftr_" + ph, 1, 21600);
      let pos = r ? { part: +r.last_part || 1, p1: +r.p1 || 1, p2: +r.p2 || 1 } : null;
      const pend = buffer.pendingFtPos(ph); // 아직 저장 안 된 읽은 위치
      if (pend) { pos = pos || { part: 1, p1: 1, p2: 1 }; pos.part = pend.part; if (pend.p1) pos.p1 = pend.p1; if (pend.p2) pos.p2 = pend.p2; }
      return { ok: true, key, label: mask(ph), code: await ftCodeFor(ph), pos };
    }
    case "ftPos": { // 쪽 넘길 때마다 옴 → 메모리에 모았다가 저장
      const ph = await ftWho(d.token); if (!ph) return { ok: false };
      const part = d.part === 2 ? 2 : 1, pg = Math.max(1, Math.min(400, parseInt(d.page, 10) || 1));
      if (!memCache.get("ftr_" + ph)) {
        if (!(await pool.query("SELECT 1 FROM ft_reads WHERE phone = $1", [ph])).rows.length) return { ok: false };
        memCache.put("ftr_" + ph, 1, 21600);
      }
      buffer.pushFtPos(ph, part, pg);
      return { ok: true };
    }
  }
  return { ok: false, error: "unknown kind" };
}

/* 옛 방식(ft.html): 결제 번호 + 구글 이메일 → 드라이브 폴더 보기 권한.
 * 드라이브 권한 부여(DriveApp.addViewer)는 구글 API 없이 할 수 없어 이식하지 않음 → ft-read.html 로 안내.
 * (ft.html 은 지금 어느 페이지에서도 링크되지 않음) */
async function ftClaim(d) {
  const phone = s(d.phone, 11).replace(/[^0-9]/g, "");
  const email = s(d.email, 100).trim().toLowerCase();
  if (!phoneOk(phone)) return { ok: false, error: "결제하신 휴대전화 번호를 확인해 주세요." };
  if (!EMAIL_RE.test(email)) return { ok: false, error: "이메일 주소를 확인해 주세요." };
  return { ok: false, error: "이제 사이트에서 바로 읽어요: " + C.FT_READ_URL };
}

/* ===== 전달 방식 데모 (효원 테스트용) =====
 * 드라이브 '패스트트랙 전달 방식 데모' 폴더 대신 DEMO_DIR(기본 replit/demo-files) 의 demo_wm.pdf, p01.jpg~p10.jpg
 * 열쇠: Secrets 의 DEMO_KEY. 없으면 데모 꺼짐 */
const DEMO_DIR = () => process.env.DEMO_DIR || path.join(__dirname, "..", "demo-files");
const demoFile = name => { try { return fs.readFileSync(path.join(DEMO_DIR(), path.basename(name))); } catch (e) { return null; } };

async function demoGet(q) {
  const key = prop("DEMO_KEY");
  if (!key) return { ok: false, error: "데모가 아직 켜지지 않았어요." };
  if (q.demo === "pdf") {
    if (q.k !== key) return { ok: false, error: "데모 링크가 올바르지 않아요." };
    const f = demoFile("demo_wm.pdf"); if (!f) return { ok: false, error: "데모 파일이 없어요." };
    return { ok: true, name: "패스트트랙_1부_샘플(구매자표시).pdf", b64: f.toString("base64") };
  }
  if (q.demo === "page") {
    if (!q.t || (await cache.get("demo_t_" + q.t)) !== "1") return { ok: false, error: "다시 인증해 주세요." };
    const n = Math.max(1, Math.min(C.DEMO_PAGES, parseInt(q.n, 10) || 1)), f = demoFile("p" + ("0" + n).slice(-2) + ".jpg");
    if (!f) return { ok: false, error: "데모 파일이 없어요." };
    return { ok: true, n, total: C.DEMO_PAGES, b64: f.toString("base64") };
  }
  return { ok: false };
}
async function demoAuth(d) {
  const key = prop("DEMO_KEY");
  if (!key || d.k !== key) return { ok: false, error: "데모 링크가 올바르지 않아요." };
  if (String(d.phone || "").replace(/\D/g, "") !== C.DEMO_PHONE) return { ok: false, error: "결제 내역이 없는 번호예요. (데모: 01000001234)" };
  const t = uuid();
  await cache.put("demo_t_" + t, "1", 6 * 3600);
  return { ok: true, token: t, total: C.DEMO_PAGES, label: "010-****-1234" };
}

module.exports = { ftReader, ftClaim, demoGet, demoAuth };
