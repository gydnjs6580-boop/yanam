-- 야심한 남자 DB 스키마 (구글 시트 탭 → 표)
-- 서버가 켜질 때 자동으로 실행된다(IF NOT EXISTS 라 여러 번 실행해도 안전).
-- 시각은 모두 timestamptz(UTC 저장). 화면·문자에 쓸 때 한국 시각(KST)으로 바꾼다.
-- 휴대폰은 숫자만 저장(시트의 앞 ' 는 없앰).

-- 「신청자」 시트
CREATE TABLE IF NOT EXISTS leads (
  id              bigserial PRIMARY KEY,
  created_at      timestamptz NOT NULL DEFAULT now(), -- 신청시각
  name            text NOT NULL DEFAULT '',           -- 이름
  phone           text NOT NULL DEFAULT '',           -- 휴대폰
  email           text NOT NULL DEFAULT '',           -- 이메일
  agree_privacy   text NOT NULL DEFAULT '',           -- 개인정보동의 (Y)
  agree_marketing text NOT NULL DEFAULT '',           -- 마케팅동의 (Y / N / N(거부 yyyy-MM-dd))
  src             text NOT NULL DEFAULT '',           -- 유입(src)
  vid             text NOT NULL DEFAULT '',           -- 방문자ID
  send_result     text NOT NULL DEFAULT '',           -- 발송결과
  lead_id         text NOT NULL DEFAULT '',           -- ID (전용 페이지 my.html?id=)
  quiz            text NOT NULL DEFAULT '',           -- 진단
  round_log       text NOT NULL DEFAULT ''            -- L열(회차 알림 기록, roundAlerts)
);
-- 12/4 새 랜딩: 어느 페이지에서 신청했는지, 유입 꼬리표 전체(utm_*)
ALTER TABLE leads ADD COLUMN IF NOT EXISTS page text NOT NULL DEFAULT '';
ALTER TABLE leads ADD COLUMN IF NOT EXISTS utm  text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS leads_phone_idx ON leads (phone) WHERE phone <> '';
CREATE INDEX IF NOT EXISTS leads_email_idx ON leads (email) WHERE email <> '';
CREATE INDEX IF NOT EXISTS leads_lead_id_idx ON leads (lead_id) WHERE lead_id <> '';

-- 「상담예약」 시트
CREATE TABLE IF NOT EXISTS bookings (
  id         bigserial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(), -- 신청시각
  name       text NOT NULL DEFAULT '',           -- 이름
  phone      text NOT NULL DEFAULT '',           -- 휴대폰
  slot1      text NOT NULL DEFAULT '',           -- 1순위
  slot2      text NOT NULL DEFAULT '',           -- 2순위
  slot3      text NOT NULL DEFAULT '',           -- 3순위
  memo       text NOT NULL DEFAULT '',           -- 고민
  src        text NOT NULL DEFAULT '',           -- 유입(src)
  status     text NOT NULL DEFAULT '대기'         -- 처리상태
);

-- 「결제」 시트 (페이앱 통보 + 토스 승인)
CREATE TABLE IF NOT EXISTS payments (
  id          bigserial PRIMARY KEY,
  notified_at timestamptz NOT NULL DEFAULT now(), -- 통보시각
  pay_no      text NOT NULL DEFAULT '',           -- 결제번호 (페이앱 mul_no / 토스 paymentKey)
  state       text NOT NULL DEFAULT '',           -- 상태 (4 = 결제 완료)
  product     text NOT NULL DEFAULT '',           -- 상품
  amount      integer NOT NULL DEFAULT 0,         -- 금액
  phone       text NOT NULL DEFAULT '',           -- 휴대폰
  method      text NOT NULL DEFAULT '',           -- 결제수단
  pay_date    text NOT NULL DEFAULT '',           -- 결제일시 (결제사가 준 문자열 그대로)
  verified    text NOT NULL DEFAULT '',           -- 검증 (Y/N)
  grant_email text NOT NULL DEFAULT '',           -- 권한 이메일 (또는 '읽기 문자 발송'/'문자 실패')
  granted_at  text NOT NULL DEFAULT ''            -- 권한 시각
);
CREATE INDEX IF NOT EXISTS payments_pay_no_idx ON payments (pay_no);
CREATE INDEX IF NOT EXISTS payments_phone_idx ON payments (phone);

-- 「이벤트」 시트 (조회·클릭·E-BOOK 읽은 위치 pos). 서버가 메모리에 모았다가 한꺼번에 저장
CREATE TABLE IF NOT EXISTS events (
  id     bigserial PRIMARY KEY,
  at     timestamptz NOT NULL DEFAULT now(), -- 시각
  type   text NOT NULL DEFAULT '',           -- 종류
  target text NOT NULL DEFAULT '',           -- 대상
  src    text NOT NULL DEFAULT '',           -- 유입(src)
  vid    text NOT NULL DEFAULT '',           -- 방문자ID
  ua     text NOT NULL DEFAULT ''            -- 브라우저
);
CREATE INDEX IF NOT EXISTS events_pos_idx ON events (vid, id) WHERE type = 'pos';

-- 「열람기기」 시트 (패스트트랙 읽기 출입증)
CREATE TABLE IF NOT EXISTS ft_devices (
  id        bigserial PRIMARY KEY,
  issued_at timestamptz NOT NULL DEFAULT now(), -- 발급시각
  phone     text NOT NULL DEFAULT '',           -- 휴대폰
  token     text NOT NULL DEFAULT '',           -- 출입증
  last_used timestamptz,                        -- 마지막 사용
  ua        text NOT NULL DEFAULT '',           -- 브라우저
  status    text NOT NULL DEFAULT '사용',        -- 상태 (사용 / 만료(...))
  method    text NOT NULL DEFAULT ''            -- 방법
);
CREATE INDEX IF NOT EXISTS ft_devices_token_idx ON ft_devices (token);
CREATE INDEX IF NOT EXISTS ft_devices_phone_idx ON ft_devices (phone);

-- 「열람」 시트 (패스트트랙 읽은 위치, 번호당 1줄)
CREATE TABLE IF NOT EXISTS ft_reads (
  phone           text PRIMARY KEY,               -- 휴대폰
  last_part       integer NOT NULL DEFAULT 1,     -- 마지막 부
  p1              integer NOT NULL DEFAULT 1,     -- 1부 마지막 쪽
  p2              integer NOT NULL DEFAULT 1,     -- 2부 마지막 쪽
  max1            integer NOT NULL DEFAULT 1,     -- 1부 최대 쪽
  max2            integer NOT NULL DEFAULT 1,     -- 2부 최대 쪽
  updated_at      timestamptz NOT NULL DEFAULT now(), -- 갱신시각
  first_opened_at timestamptz NOT NULL DEFAULT now()  -- 처음 연 시각
);

-- 「열람코드」 시트 (번호당 1줄)
CREATE TABLE IF NOT EXISTS ft_codes (
  phone     text PRIMARY KEY,                   -- 휴대폰
  code      text NOT NULL,                      -- 열람 코드
  issued_at timestamptz NOT NULL DEFAULT now(), -- 발급시각
  email     text NOT NULL DEFAULT ''            -- 메일
);

-- 「야남 무료 랜딩 문구 (코치님 직접 수정)」 별도 스프레드시트의 첫 탭 (A·B열은 설명, C열=문구, D열=키)
CREATE TABLE IF NOT EXISTS landing_copy (
  key     text PRIMARY KEY, -- D열 (영문 소문자·숫자·_)
  col_a   text NOT NULL DEFAULT '', -- A열
  col_b   text NOT NULL DEFAULT '', -- B열
  value   text NOT NULL DEFAULT '', -- C열 (free.html 에 들어가는 문구)
  sort    integer NOT NULL DEFAULT 0 -- 시트의 줄 순서
);

-- Apps Script CacheService / 스크립트 속성 카운터 대신 쓰는 만료 있는 키-값
-- (인증번호·인증 토큰·횟수 제한·하루 문자 상한). Autoscale 은 인스턴스가 여러 개일 수 있어 DB에 둔다.
CREATE TABLE IF NOT EXISTS kv_cache (
  key        text PRIMARY KEY,
  value      text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS kv_cache_expires_idx ON kv_cache (expires_at);
