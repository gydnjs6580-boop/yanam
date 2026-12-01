/* 쓰기 모아 두기: DB 가 깨어 있는 시간을 줄이려고 event(조회·클릭·pos)와 ftPos(패스트트랙 읽은 쪽)는
 * 메모리에 모았다가 FLUSH_ROWS 개가 모이거나 FLUSH_MS 가 지나면 한 번에 저장. 종료 신호(SIGTERM) 때도 저장.
 * 인스턴스가 갑자기 죽으면 저장 안 된 몇십 줄은 잃을 수 있다(조회 기록이라 허용). */
const { pool, init } = require("./db");
const { mirror } = require("./mirror");

const FLUSH_ROWS = +(process.env.FLUSH_ROWS || 50);
const FLUSH_MS = +(process.env.FLUSH_MS || 60000);
const MAX_KEEP = 5000; // DB 장애가 길어질 때 메모리 상한

let events = [];              // { at, type, target, src, vid, ua }
const ftPos = new Map();      // phone -> { part, p1, p2, max1, max2, at }
let oldest = 0, flushing = null;

function pushEvent(e) {
  if (!events.length && !ftPos.size) oldest = Date.now();
  events.push(e);
  if (events.length >= FLUSH_ROWS) flush();
}

function pushFtPos(phone, part, page) {
  if (!events.length && !ftPos.size) oldest = Date.now();
  const x = ftPos.get(phone) || { part, p1: null, p2: null, max1: 1, max2: 1 };
  x.part = part; x.at = new Date();
  if (part === 1) { x.p1 = page; x.max1 = Math.max(x.max1, page); } else { x.p2 = page; x.max2 = Math.max(x.max2, page); }
  ftPos.set(phone, x);
  if (ftPos.size >= FLUSH_ROWS) flush();
}

/* GET ?pos= : 아직 저장 안 된 최신 pos 가 있으면 그걸 먼저 */
function pendingPos(vid) {
  for (let i = events.length - 1; i >= 0; i--) if (events[i].type === "pos" && events[i].vid === vid) return events[i].target;
  return null;
}
const pendingFtPos = phone => ftPos.get(phone) || null;

/* 요청이 들어올 때마다 호출: 오래 묵은 버퍼면 저장 (Autoscale 은 요청이 없을 때 CPU 가 멈출 수 있어 타이머만 믿지 않음) */
function maybeFlush() { if ((events.length || ftPos.size) && Date.now() - oldest >= FLUSH_MS) flush(); }

function flush() {
  if (flushing) return flushing;
  if (!events.length && !ftPos.size) return Promise.resolve();
  const ev = events, fp = new Map(ftPos);
  events = []; ftPos.clear(); oldest = Date.now();
  flushing = (async () => {
    try {
      await init();
      if (ev.length) {
        await pool.query(
          "INSERT INTO events (at, type, target, src, vid, ua) SELECT * FROM unnest($1::timestamptz[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[])",
          [ev.map(e => e.at), ev.map(e => e.type), ev.map(e => e.target), ev.map(e => e.src), ev.map(e => e.vid), ev.map(e => e.ua)]);
      }
      const evOut = ev.filter(e => e.type !== "pos"); // 이어 읽기 위치(pos)는 시트 사본에서 뺌(양만 많음)
      if (evOut.length) await mirror("events", evOut.map(e => ({ at: e.at, type: e.type, target: e.target, src: e.src, vid: e.vid, ua: e.ua })));
      if (fp.size) {
        const ph = [...fp.keys()], v = [...fp.values()];
        await pool.query(
          `UPDATE ft_reads r SET last_part = u.part, p1 = COALESCE(u.p1, r.p1), p2 = COALESCE(u.p2, r.p2),
             max1 = GREATEST(r.max1, u.max1), max2 = GREATEST(r.max2, u.max2), updated_at = u.at
           FROM unnest($1::text[], $2::int[], $3::int[], $4::int[], $5::int[], $6::int[], $7::timestamptz[]) AS u(phone, part, p1, p2, max1, max2, at)
           WHERE r.phone = u.phone`,
          [ph, v.map(x => x.part), v.map(x => x.p1), v.map(x => x.p2), v.map(x => x.max1), v.map(x => x.max2), v.map(x => x.at)]);
      }
      if (ev.length || fp.size) console.log(`[flush] events ${ev.length}, ftPos ${fp.size}`);
    } catch (e) {
      console.error("[flush] 실패, 다음에 다시 시도:", e.message);
      events = ev.concat(events).slice(-MAX_KEEP);
      for (const [k, x] of fp) if (!ftPos.has(k)) ftPos.set(k, x);
    } finally { flushing = null; }
  })();
  return flushing;
}

const timer = setInterval(maybeFlush, Math.min(FLUSH_MS, 15000));
timer.unref();

module.exports = { pushEvent, pushFtPos, pendingPos, pendingFtPos, maybeFlush, flush, size: () => events.length + ftPos.size };
