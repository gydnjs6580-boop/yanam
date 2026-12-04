/* 새 랜딩 성적표: 유입 꼬리표(src)별 "랜딩 1 방문자당 30일 패스트트랙 매출" (보고서 주 지표 [P7-01-c6])
 * 실행: node scripts/funnel-report.js [일수=30]
 *  - 방문자: free-new.html 조회(view) 이벤트의 서로 다른 방문자 ID(vid)
 *  - 신청: leads.page = 'free-new'
 *  - 구매: 같은 휴대폰 번호의 페이앱 결제 완료(state 4, 검증 Y, 상품명에 '패스트'), 신청 뒤 N일 안
 *  - 테스트 유입(src 가 test_·qa·claude_·review 로 시작)은 뺀다
 * src 는 "utm_source|utm_content" 모양(free-new.html 이 만듦). 결과가 너무 좋으면 계측부터 의심할 것 [P8-04-c7]. */
const { pool, init } = require("../lib/db");

const DAYS = +(process.argv[2] || 30);
const TEST = "^(test_|qa|claude_|review|mirror_check_)";

(async () => {
  await init();
  const q = `
    WITH v AS (
      SELECT src, COUNT(DISTINCT vid) AS visitors FROM events
      WHERE type = 'view' AND target = 'free_new' AND src !~ $2 GROUP BY src
    ), l AS (
      SELECT src, phone, MIN(created_at) AS at FROM leads
      WHERE page = 'free-new' AND phone <> '' AND src !~ $2 GROUP BY src, phone
    ), b AS (
      SELECT l.src, COUNT(DISTINCT l.phone) AS buyers, COALESCE(SUM(p.amount), 0) AS revenue
      FROM l JOIN payments p ON p.phone = l.phone AND p.state = '4' AND p.verified = 'Y' AND p.product LIKE '%패스트%'
        AND p.notified_at >= l.at AND p.notified_at < l.at + ($1 || ' days')::interval
      GROUP BY l.src
    )
    SELECT COALESCE(v.src, lc.src) AS src, COALESCE(v.visitors, 0) AS visitors, COALESCE(lc.leads, 0) AS leads,
           COALESCE(b.buyers, 0) AS buyers, COALESCE(b.revenue, 0) AS revenue
    FROM v FULL JOIN (SELECT src, COUNT(*) AS leads FROM l GROUP BY src) lc ON lc.src = v.src
    LEFT JOIN b ON b.src = COALESCE(v.src, lc.src)
    ORDER BY visitors DESC`;
  const rows = (await pool.query(q, [String(DAYS), TEST])).rows;
  const won = n => Math.round(n).toLocaleString("ko-KR");
  console.log(`유입\t방문자\t신청\t신청률\t구매(${DAYS}일)\t매출\t방문자당 매출`);
  for (const r of rows) {
    const vis = +r.visitors, leads = +r.leads, rev = +r.revenue;
    console.log([r.src || "(없음)", vis, leads, vis ? (leads / vis * 100).toFixed(1) + "%" : "-", r.buyers, won(rev) + "원", vis ? won(rev / vis) + "원" : "-"].join("\t"));
  }
  console.log("\n주의: 최근 " + DAYS + "일 안에 신청한 사람은 아직 기간이 다 안 찼어요. 판정은 기간이 다 찬 신청자만으로 하세요.");
  await pool.end();
})().catch(e => { console.error(e); process.exit(1); });
