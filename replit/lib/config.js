/* 사업 상수 (backend/apps-script.gs 와 같은 값) + 비밀 값은 모두 process.env(Replit Secrets) 에서 읽는다 */
const SITE = (process.env.SITE_BASE || "https://yanam-man.replit.app").replace(/\/$/, ""); // 컷오버(12/1) 후 레플릿 주소가 기본

const C = {
  FREE_PDF_URL_DEFAULT: SITE + "/ebook.html",   // 무료 E-BOOK(웹 원고)
  FASTTRACK_URL: SITE + "/fasttrack.html",      // 판매 페이지(신청자는 ?c=ID 로 쿠폰가)
  COUPON_DAYS: 14,                              // 신청일부터 쿠폰 유효 기간(일)
  COUPON_PRICE: "99,000원",                      // 무료 신청자 14일 전용가. 일반가는 129,000원
  COUPON_URL: "https://www.payapp.kr/L/z4oQj1", // 99,000원 페이앱 링크
  MY_PAGE: SITE + "/my.html",
  FT_READ_URL: SITE + "/ft-read.html",

  PAYAPP_USERID: "yerpgigi",
  FT_FOLDER_ID: "1iIKSR3tUUK9A1G5FTA2QmiynKj-WPu4t", // 드라이브 "패스트트랙 (구매자용)" (ftClaim, 이제 안 씀)
  FT_MATCH: /패스트/,                               // 결제 상품명에 이 글자가 있으면 패스트트랙
  FT_MATCH_SQL: "%패스트%",

  TOSS_PRICE: 99000,
  TOSS_API: "https://api.tosspayments.com/v1/payments/",

  // 새 랜딩(free-new.html·ft-new.html, 12/4)
  V2_MARKETING_REQUIRED: true,                  // true: 광고 수신 동의를 해야 신청 진행(12/4 효원님 결정). false 로 바꾸면 선택 동의. free-new.html 의 같은 이름 값도 함께 바꿀 것
  FT_NEW_URL: SITE + "/ft-new.html",

  FT_MAX_DEVICES: 3,
  FT_TOKEN_DAYS: 90,

  DEMO_PHONE: "01000001234",
  DEMO_PAGES: 10,

  ROUND_ALERTS: { 1: "2회차가 열렸어요", 3: "3회차가 열렸어요", 5: "4회차가 열렸어요", 7: "마지막 5회차가 열렸어요", 13: "열람 기간이 내일 끝나요" },
};

/* Apps Script 의 prop(k): 스크립트 속성 → 여기서는 환경 변수 */
const prop = k => process.env[k] || (k === "FREE_PDF_URL" ? C.FREE_PDF_URL_DEFAULT : "");
/* 솔라피 키가 없으면 테스트 모드: 인증번호 000000, 실제 발송 없음 */
const TEST = () => !prop("SOLAPI_KEY");

module.exports = { C, prop, TEST, SITE };
