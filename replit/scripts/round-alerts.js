#!/usr/bin/env node
/* (사용 안 함 — 11/30 결정으로 E-BOOK 전체 즉시 공개. 켜지 말 것)
 * Apps Script roundAlerts + installRoundTrigger(매일 20시 KST) 이식본.
 * 다시 쓰게 되면 Replit Scheduled Deployment 로 매일 11:00 UTC(= 20:00 KST)에
 *   cd replit && node scripts/round-alerts.js
 * 를 실행하게 등록한다. */
const { C, prop, TEST } = require("../lib/config");
const { pool } = require("../lib/db");
const { phoneOk } = require("../lib/util");
const { solapi } = require("../lib/sms");

async function roundAlerts() {
  if (TEST()) return console.log("테스트 모드: 보내지 않음");
  const v = (await pool.query("SELECT id, created_at, phone, agree_marketing, send_result, lead_id, round_log FROM leads ORDER BY id")).rows;
  const dayNo = t => Math.floor((t + 9 * 36e5) / 864e5), today = dayNo(Date.now());
  const first = {}, linked = {}, phoneOf = {}, optout = {};
  v.forEach((r, i) => {
    const id = String(r.lead_id); if (!id) return;
    if (!(id in first)) first[id] = i;
    if (/링크 문자 발송/.test(String(r.send_result))) { linked[id] = true; phoneOf[id] = r.phone; }
    if (/^N\(거부/.test(String(r.agree_marketing))) optout[id] = true;
  });
  const done = new Set();
  for (const id of Object.keys(linked)) {
    const r = v[first[id]], phone = phoneOf[id];
    if (optout[id] || !phoneOk(phone) || done.has(phone)) continue; done.add(phone);
    const d = today - dayNo(new Date(r.created_at).getTime()), msg = C.ROUND_ALERTS[d], tag = "d" + d, log = String(r.round_log || "");
    if (!msg || log.split(",").includes(tag)) continue;
    const m = await solapi({ to: phone, from: prop("SMS_FROM"), text: "[야심한남자] 무료 E-BOOK " + msg + "\n\n이어 읽기: " + C.MY_PAGE + "?id=" + id + "\n\n신청하신 무료 자료 안내 문자입니다." });
    await pool.query("UPDATE leads SET round_log = $2 WHERE id = $1", [r.id, (log ? log + "," : "") + tag + (m.ok ? "" : "(실패)")]);
  }
}

roundAlerts().then(() => pool.end()).catch(e => { console.error(e); process.exit(1); });
