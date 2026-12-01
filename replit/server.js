/* 야심한 남자 서버: 정적 페이지(저장소 루트) + API(/api, /exec) — Apps Script 웹앱과 같은 요청·응답 */
const path = require("path");
const express = require("express");
const db = require("./lib/db");
const buffer = require("./lib/buffer");
const { post, get, payappFeedback } = require("./lib/handlers");

const ROOT = path.resolve(process.env.STATIC_ROOT || path.join(__dirname, "..")); // 저장소 루트 = 페이지 원본 하나
const PORT = +(process.env.PORT || 3000);
const API = ["/api", "/exec"];

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", true);

/* Apps Script 응답처럼 어디서든 부를 수 있게 (컷오버 전 github.io 페이지에서 시험할 때도) */
app.use(API, (req, res, next) => {
  res.set("Access-Control-Allow-Origin", "*");
  if (req.method === "OPTIONS") { res.set("Access-Control-Allow-Methods", "GET, POST"); res.set("Access-Control-Allow-Headers", "Content-Type"); return res.sendStatus(204); }
  buffer.maybeFlush();
  next();
});

const sendOut = (res, r) => {
  if (r.html != null) return res.type("html").send(r.html);
  res.type("application/json").send(r.raw != null ? r.raw : JSON.stringify(r.json));
};
const fail = (res, e) => { console.error("[api]", e); res.status(500).type("application/json").send(JSON.stringify({ ok: false, error: "server error" })); };

app.get(API, async (req, res) => {
  try { await db.init(); sendOut(res, await get(req.query || {})); } catch (e) { fail(res, e); }
});

/* 페이지는 JSON 을 text/plain 으로 보낸다(CORS 사전 요청 피하려고). 페이앱은 form POST */
app.post(API,
  express.text({ type: () => true, limit: "256kb" }), // 본문은 항상 원문 문자열로 받음 (Apps Script e.postData.contents)
  async (req, res) => {
    try {
      const raw = typeof req.body === "string" ? req.body : "";
      const form = req.is("application/x-www-form-urlencoded") ? Object.fromEntries(new URLSearchParams(raw)) : {};
      const params = Object.assign({}, req.query, form); // Apps Script e.parameter = 쿼리 + form
      if (params.mul_no && params.linkval !== undefined) { await db.init(); return res.type("text/plain").send(await payappFeedback(params)); }
      let d;
      try { d = JSON.parse(raw); } catch (err) { return sendOut(res, { json: { ok: false, error: "bad json" } }); }
      if (!d || typeof d !== "object") return sendOut(res, { json: { ok: false, error: "bad json" } });
      if (d.kind !== "event") await db.init(); // event 는 DB 를 깨우지 않음
      sendOut(res, { json: await post(d) });
    } catch (e) { fail(res, e); }
  });

app.get("/healthz", (req, res) => res.json({ ok: true, buffered: buffer.size() }));

/* 정적 파일: 저장소 루트. 서버 코드·백엔드·중계 서버 소스는 내보내지 않음 */
app.use((req, res, next) => {
  if (/^\/(replit|backend|relay|node_modules)(\/|$)/i.test(req.path) || /(^|\/)\./.test(req.path)) return res.sendStatus(404);
  next();
});
app.use(express.static(ROOT, { dotfiles: "ignore", extensions: ["html"], index: ["index.html"], maxAge: "5m" }));
app.use((req, res) => res.status(404).type("text/plain").send("Not found"));

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`[server] http://0.0.0.0:${PORT}  static=${ROOT}  test=${!process.env.SOLAPI_KEY}`);
  // DB 는 처음 필요할 때 깨운다(정적 페이지·event 만 오는 동안은 DB 를 깨우지 않음)
});

/* 종료 신호: 모아 둔 기록 저장 후 종료 */
let closing = false;
async function shutdown(sig) {
  if (closing) return; closing = true;
  console.log(`[server] ${sig} → 버퍼 저장 후 종료`);
  server.close();
  try { await buffer.flush(); await buffer.flush(); } catch (e) { console.error(e); }
  try { await db.pool.end(); } catch (e) {}
  process.exit(0);
}
["SIGTERM", "SIGINT"].forEach(sig => process.on(sig, () => shutdown(sig)));
