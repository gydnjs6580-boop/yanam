/* PostgreSQL 연결 + Apps Script 의 LockService / CacheService 대체 */
const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

if (!process.env.DATABASE_URL) console.warn("[db] DATABASE_URL 이 없습니다. Replit 에서 PostgreSQL 을 추가하세요.");

// Replit PostgreSQL 은 쓰는 시간만큼 과금 → 쉬는 연결은 빨리 닫아 DB가 잠들 수 있게 한다
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: +(process.env.PG_POOL_MAX || 5),
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 15000,
});
pool.on("error", e => console.error("[db] idle client error", e.message));

let ready = null;
function init() {
  if (!ready) ready = pool.query(fs.readFileSync(path.join(__dirname, "..", "schema.sql"), "utf8")).catch(e => { ready = null; throw e; });
  return ready;
}

/* LockService.getScriptLock() 대신: DB 트랜잭션 + advisory lock (인스턴스가 여러 개여도 한 번에 하나) */
const LOCK_MAIN = 7101;
const local = new Map(); // 같은 인스턴스 안에서는 먼저 줄 세워서, 기다리는 요청이 DB 연결을 붙잡지 않게
function withLock(fn, key = LOCK_MAIN) {
  const prev = local.get(key) || Promise.resolve();
  const run = prev.catch(() => {}).then(() => dbLock(fn, key));
  const tail = run.catch(() => {});
  local.set(key, tail);
  tail.then(() => { if (local.get(key) === tail) local.delete(key); });
  return run;
}
async function dbLock(fn, key) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL lock_timeout = '25s'");
    await c.query("SELECT pg_advisory_xact_lock($1)", [key]);
    const r = await fn(c);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    try { await c.query("ROLLBACK"); } catch (_) {}
    throw e;
  } finally { c.release(); }
}

/* CacheService 대체 (DB). 인증번호·토큰·횟수 제한처럼 인스턴스끼리 맞아야 하는 값 */
const cache = {
  async get(key, db = pool) {
    const r = await db.query("SELECT value FROM kv_cache WHERE key = $1 AND expires_at > now()", [key]);
    return r.rows.length ? r.rows[0].value : null;
  },
  async put(key, value, ttlSec, db = pool) {
    await db.query(
      "INSERT INTO kv_cache (key, value, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3)) " +
      "ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at", [key, String(value), ttlSec]);
  },
  async remove(key, db = pool) { await db.query("DELETE FROM kv_cache WHERE key = $1", [key]); },
  async purge() { await pool.query("DELETE FROM kv_cache WHERE expires_at < now()"); },
};

/* 인스턴스 안에서만 쓰는 메모리 캐시 (틀려도 괜찮은 값: 중계 서버 상태·문구·열람 열쇠·출입증 확인 결과) */
const mem = new Map();
const memCache = {
  get(k) { const v = mem.get(k); if (!v) return null; if (v.exp < Date.now()) { mem.delete(k); return null; } return v.val; },
  put(k, val, ttlSec) { mem.set(k, { val, exp: Date.now() + ttlSec * 1000 }); if (mem.size > 20000) for (const [kk, vv] of mem) if (vv.exp < Date.now()) mem.delete(kk); },
  remove(k) { mem.delete(k); },
};

module.exports = { pool, init, withLock, cache, memCache };
