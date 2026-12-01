#!/usr/bin/env node
/* 구글 시트 탭을 CSV 로 내려받아(파일 > 다운로드 > CSV, 탭마다 한 번) PostgreSQL 에 넣는다.
 *
 *   node scripts/import-sheet.js <탭> <파일.csv> [--truncate]
 *
 *   <탭>: 신청자 | 상담예약 | 결제 | 이벤트 | 열람기기 | 열람 | 열람코드 | 문구
 *         (영문도 됨: leads | bookings | payments | events | devices | reads | codes | copy)
 *   --truncate : 넣기 전에 그 표를 비움 (컷오버 직전 최종 이관 때)
 *
 * 열은 시트의 열 순서(A, B, C …)로 맞춘다. 첫 줄(머리글)은 건너뜀.
 * 시각은 한국 시각으로 읽는다: "2025-11-30 15:04:05", "2025. 11. 30 오후 3:04:05", "2025/11/30 15:04:05" 등.
 * 휴대폰 앞의 ' 는 지우고 숫자만 남김(앞자리 0 이 빠진 10자리 1xxxxxxxxx 는 0 을 붙임). */
const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

const TABS = {
  leads: { alias: "신청자", table: "leads",
    cols: ["created_at:ts", "name", "phone:phone", "email", "agree_privacy", "agree_marketing", "src", "vid", "send_result", "lead_id", "quiz", "round_log"] },
  bookings: { alias: "상담예약", table: "bookings",
    cols: ["created_at:ts", "name", "phone:phone", "slot1", "slot2", "slot3", "memo", "src", "status"] },
  payments: { alias: "결제", table: "payments",
    cols: ["notified_at:ts", "pay_no", "state", "product", "amount:int", "phone:phone", "method", "pay_date", "verified", "grant_email", "granted_at"] },
  events: { alias: "이벤트", table: "events",
    cols: ["at:ts", "type", "target", "src", "vid", "ua"] },
  devices: { alias: "열람기기", table: "ft_devices",
    cols: ["issued_at:ts", "phone:phone", "token", "last_used:tsnull", "ua", "status", "method"] },
  reads: { alias: "열람", table: "ft_reads", conflict: "phone",
    cols: ["phone:phone", "last_part:int1", "p1:int1", "p2:int1", "max1:int1", "max2:int1", "updated_at:ts", "first_opened_at:ts"] },
  codes: { alias: "열람코드", table: "ft_codes", conflict: "phone",
    cols: ["phone:phone", "code:digits", "issued_at:ts", "email"] },
  copy: { alias: "문구", table: "landing_copy", conflict: "key", rowNo: "sort",
    cols: ["col_a", "col_b", "value", "key:trim"] },
};

/* RFC 4180 CSV */
function parseCsv(text) {
  const rows = []; let row = [], f = "", q = false;
  text = text.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
    else f += c;
  }
  if (f !== "" || row.length) { row.push(f); rows.push(row); }
  return rows;
}

/* 한국 시각 문자열 → Date */
function parseKst(v) {
  v = String(v || "").trim(); if (!v) return null;
  let m, y, mo, d, h = 0, mi = 0, s = 0;
  if ((m = v.match(/^(\d{4})[-./]\s*(\d{1,2})[-./]\s*(\d{1,2})\.?\s*(?:(오전|오후|AM|PM)\s*)?(?:(\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*(AM|PM)?$/i))) {
    [y, mo, d] = [m[1], m[2], m[3]]; h = +(m[5] || 0); mi = +(m[6] || 0); s = +(m[7] || 0);
    const ap = (m[4] || m[8] || "").toUpperCase();
    if ((ap === "오후" || ap === "PM") && h < 12) h += 12;
    if ((ap === "오전" || ap === "AM") && h === 12) h = 0;
  } else if ((m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/))) { // 미국식 M/D/YYYY
    [mo, d, y] = [m[1], m[2], m[3]]; h = +(m[4] || 0); mi = +(m[5] || 0); s = +(m[6] || 0);
  } else {
    const t = Date.parse(v); if (!isNaN(t)) return new Date(t);
    throw new Error("시각을 읽을 수 없음: " + v);
  }
  return new Date(Date.UTC(+y, +mo - 1, +d, h - 9, mi, s));
}

function conv(type, v) {
  v = v == null ? "" : String(v);
  switch (type) {
    case "ts": return parseKst(v) || new Date();
    case "tsnull": return parseKst(v);
    case "int": return parseInt(v.replace(/[^0-9-]/g, ""), 10) || 0;
    case "int1": return parseInt(v.replace(/[^0-9-]/g, ""), 10) || 1;
    case "phone": { let p = v.replace(/^'/, "").replace(/[^0-9]/g, ""); if (/^1[016789]\d{7,8}$/.test(p)) p = "0" + p; return p; }
    case "digits": return v.replace(/^'/, "").trim();
    case "trim": return v.trim();
    default: return v.replace(/^'/, "");
  }
}

async function main() {
  const [tabArg, file, ...rest] = process.argv.slice(2);
  const spec = Object.values(TABS).find(t => t === TABS[tabArg] || t.alias === tabArg);
  if (!spec || !file) {
    console.log("사용법: node scripts/import-sheet.js <" + Object.entries(TABS).map(([k, v]) => v.alias + "|" + k).join(", ") + "> <파일.csv> [--truncate]");
    process.exit(1);
  }
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL 이 필요합니다."); process.exit(1); }
  const rows = parseCsv(fs.readFileSync(file, "utf8")).slice(1).filter(r => r.some(x => String(x).trim() !== ""));
  const names = spec.cols.map(c => c.split(":")[0]).concat(spec.rowNo ? [spec.rowNo] : []);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const c = await pool.connect();
  let n = 0, skipped = 0;
  try {
    await c.query(fs.readFileSync(path.join(__dirname, "..", "schema.sql"), "utf8"));
    await c.query("BEGIN");
    if (rest.includes("--truncate")) await c.query(`TRUNCATE ${spec.table}`);
    const ph = names.map((_, i) => "$" + (i + 1)).join(",");
    const sql = `INSERT INTO ${spec.table} (${names.join(",")}) VALUES (${ph})` + (spec.conflict ? ` ON CONFLICT (${spec.conflict}) DO NOTHING` : ""); // 같은 번호가 여러 줄이면 시트처럼 첫 줄을 씀
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const vals = spec.cols.map((cdef, j) => conv(cdef.split(":")[1], r[j]));
      if (spec.rowNo) vals.push(i + 1);
      if (spec.conflict && !vals[names.indexOf(spec.conflict)]) { skipped++; continue; }
      const res = await c.query(sql, vals);
      if (res.rowCount) n++; else skipped++;
    }
    await c.query("COMMIT");
    console.log(`${spec.alias}(${spec.table}): ${n}줄 넣음, ${skipped}줄 건너뜀`);
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    console.error("실패(아무것도 넣지 않음):", e.message);
    process.exitCode = 1;
  } finally { c.release(); await pool.end(); }
}

if (require.main === module) main();
module.exports = { parseCsv, parseKst };
