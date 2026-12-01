# 야심한 남자 서버 (Replit · Node.js + PostgreSQL)

`backend/apps-script.gs`(Apps Script + 구글 시트)를 그대로 옮긴 서버입니다.
요청·응답 모양이 Apps Script 웹앱과 **똑같아서**, 페이지는 `ENDPOINT` 주소만 바꾸면 됩니다.
**지금 운영 중인 사이트(github.io + Apps Script)는 건드리지 않았습니다.** 컷오버 전까지는 그대로 돌아갑니다.

- 한 서버가 **페이지(저장소 루트의 HTML·이미지·`ft/*.bin`)** 와 **API(`/api`, `/exec`)** 를 함께 냅니다.
  페이지 원본은 저장소 루트 하나뿐(복사 안 함). `replit/`, `backend/`, `relay/`, 점(.)파일은 밖에 내보내지 않습니다.
- 문자는 지금처럼 **AWS 고정 IP 중계 서버(`SMS_RELAY`, `relay/relay.py`)** 를 거쳐 솔라피로 갑니다(Replit 도 IP가 바뀜).

## 파일

| 파일 | 내용 |
|---|---|
| `server.js` | Express. `/api`·`/exec` (GET·POST), 정적 페이지, 종료 시 기록 저장 |
| `lib/handlers.js` | doPost/doGet: sendCode, verifyCode, lead, booking, event, copySave, tossConfirm, 페이앱 통보, ?my= ?pos= ?copy= ?unsub= ?ping= |
| `lib/ft.js` | 패스트트랙 읽기: ftStart, ftCode, ftMailCode, ftForgot, ftOpen, ftPos (+ ftClaim, 데모) |
| `lib/sms.js` | 솔라피 서명·중계 서버·하루 문자 상한·알림톡 |
| `lib/mailer.js` | 메일 (SMTP 설정 없으면 보내지 않고 로그만) |
| `lib/buffer.js` | event·ftPos 를 모았다가 한 번에 저장 |
| `lib/db.js` | DB 연결, 잠금(LockService 대신), 만료 있는 캐시(CacheService 대신) |
| `schema.sql` | 표 (시트 탭과 1:1) — 서버가 처음 DB를 쓸 때 자동 생성 |
| `scripts/import-sheet.js` | 시트 탭 CSV → DB |
| `scripts/cutover-endpoint.sh` | 컷오버 때 HTML 의 ENDPOINT 를 `/api` 로 바꾸는 스크립트 (아직 실행 안 함) |
| `scripts/round-alerts.js` | 회차 알림(현재 사용 안 함) |
| `../.replit` | Replit 설정 (저장소 루트에 있음) |

## 시트 탭 ↔ 표

| 시트 탭 | 표 |
|---|---|
| 신청자 | `leads` (L열 회차 기록 = `round_log`) |
| 상담예약 | `bookings` |
| 결제 | `payments` |
| 이벤트 | `events` |
| 열람기기 | `ft_devices` |
| 열람 | `ft_reads` |
| 열람코드 | `ft_codes` |
| (별도 시트) 야남 무료 랜딩 문구 | `landing_copy` |
| CacheService·스크립트 속성 카운터 | `kv_cache` |

## Replit 설정

1. Replit 에서 GitHub 저장소를 가져오기(Import) (`.replit` 은 이미 저장소 루트에 있음).
2. 왼쪽 **Database(PostgreSQL)** 추가 → `DATABASE_URL` 이 Secrets 에 자동으로 들어감.
3. **Secrets** 에 아래 값 넣기 (코드에 쓰지 말 것).
4. **Run** 으로 확인 → **Deploy > Autoscale** 로 배포.

### Secrets

Apps Script 스크립트 속성 그대로:

| 이름 | 설명 |
|---|---|
| `SOLAPI_KEY`, `SOLAPI_SECRET` | 솔라피 API 키. **비우면 테스트 모드**(인증번호 000000, 문자·알림톡 안 보냄) |
| `SMS_FROM` | 솔라피 발신번호 |
| `SMS_RELAY` | AWS 고정 IP 중계 서버 주소 (예: `https://3.35.1.2`) |
| `KAKAO_PFID`, `KAKAO_TEMPLATE_ID` | 알림톡 |
| `FREE_PDF_URL` | E-BOOK 링크 (비우면 `…/ebook.html`) |
| `SMS_DAILY_MAX` | 하루 문자 상한 (기본 300) |
| `SMS_FREE_MAX` | 무료 신청 몫 상한 (기본 380) |
| `PAYAPP_LINKVAL` | 페이앱 연동 VALUE |
| `TOSS_SECRET_KEY` | 토스페이먼츠 시크릿 키 (비우면 "준비 중") |
| `FT_TEST_PHONES` | 결제 없이 구매자로 볼 번호(쉼표) |
| `DEMO_KEY` | 전달 방식 데모 열쇠 (비우면 데모 꺼짐) |

새로 생긴 것 (구글 서비스 대신):

| 이름 | 설명 |
|---|---|
| `DATABASE_URL` | Replit PostgreSQL (자동) |
| `FT_KEY` | 패스트트랙 열람 열쇠 = 비공개 드라이브 열쇠 파일(`FT_KEY_FILE_ID`)의 **내용** 그대로. 비우면 ftOpen 이 "준비 중" |
| `COPY_SOURCE_URL` | 기존 Apps Script /exec 주소. 넣으면 랜딩 문구를 코치님 구글 시트에서 그대로 읽고 저장함(추천) |
| `COPY_EDIT_KEY` | COPY_SOURCE_URL 을 안 쓸 때만: 랜딩 문구 편집 키 |
| `SMTP_URL` | 메일 발송 (예: `smtps://계정:앱비밀번호@smtp.gmail.com:465`). 비우면 메일은 보내지 않고 로그만 |
| `MAIL_FROM` | 보내는 주소 (비우면 SMTP 계정) |
| `ADMIN_EMAIL` | 문자 상한 도달 알림 받을 메일 (Apps Script 소유자 메일 대신) |
| `PUBLIC_URL` | 이 서버 주소 (메일의 수신 거부 링크용, 예: `https://yanam.replit.app`) |
| `SITE_BASE` | 문자·메일에 들어가는 페이지 주소의 앞부분. 기본 `https://gydnjs6580-boop.github.io/yanam` — 페이지도 Replit 으로 옮긴 뒤 바꿀 것 |

선택: `FLUSH_MS`(기본 60000), `FLUSH_ROWS`(기본 50), `PG_POOL_MAX`(기본 5), `DEMO_DIR`, `STATIC_ROOT`, `PORT`.

## 비용을 줄이는 방식 (PostgreSQL 은 깨어 있는 시간만큼 과금)

- `event`(조회·클릭·E-BOOK 위치 `pos`)와 `ftPos`(패스트트랙 쪽 넘김)는 **메모리에 모았다가 50줄 또는 60초마다 한 번에 저장**,
  종료 신호(SIGTERM) 때도 저장. 정적 페이지와 event 만 오는 동안은 DB 를 깨우지 않습니다.
  인스턴스가 비정상 종료되면 저장 전 기록(최대 수십 줄의 조회 기록)은 잃을 수 있습니다.
  아직 저장 전인 위치도 같은 인스턴스의 `?pos=`·`ftOpen` 에는 바로 반영됩니다.
- 쉬는 DB 연결은 10초 뒤 닫아 DB 가 잠들 수 있게 합니다.
- **인증번호·인증 토큰·횟수 제한·하루 문자 상한은 DB(`kv_cache`)에 둡니다.** Autoscale 은 인스턴스가 여러 개 뜨거나
  새로 뜰 수 있어서, 메모리에 두면 "A 인스턴스에서 받은 인증번호를 B 에서 확인 → 만료" 같은 오류가 납니다.
  이 요청들은 어차피 신청자 표를 읽어야 해서 DB 를 깨우므로 비용 차이가 거의 없습니다.
- 메모리에만 두는 것(틀려도 괜찮은 값): 중계 서버 장애 표시(10분), 랜딩 문구(1분), 출입증→번호 확인 결과(10분).
  그래서 기기 4대째 로그인으로 밀려난 기기가 다른 인스턴스에서는 최대 10분 더 열릴 수 있습니다.

## 데이터 옮기기 (구글 시트 → DB)

시트에서 탭마다 **파일 > 다운로드 > CSV** 후 Replit Shell 에서:

```bash
cd replit
node scripts/import-sheet.js 신청자   신청자.csv   --truncate
node scripts/import-sheet.js 상담예약 상담예약.csv --truncate
node scripts/import-sheet.js 결제     결제.csv     --truncate
node scripts/import-sheet.js 이벤트   이벤트.csv   --truncate
node scripts/import-sheet.js 열람기기 열람기기.csv --truncate
node scripts/import-sheet.js 열람     열람.csv     --truncate
node scripts/import-sheet.js 열람코드 열람코드.csv --truncate
node scripts/import-sheet.js 문구     문구.csv     --truncate   # 「야남 무료 랜딩 문구」 시트 첫 탭
```

"가장 최근 줄" 판단을 줄 순서(id)로 하므로, **새 서버가 신청을 받기 전에** 넣어야 합니다.

## 컷오버 순서 (나중에)

1. Replit 배포 주소에서 `/free.html`, `/api?ping=relay` 확인. 데이터 최종 이관(위 명령, `--truncate`).
2. `bash replit/scripts/cutover-endpoint.sh` 로 바뀔 줄 확인 → `--apply` → 커밋.
   (페이지를 github.io 에 남기고 API 만 옮기려면 `NEW=https://<배포주소>/api bash … --apply`. 서버가 CORS 허용)
3. 페이앱 **설정 > 연동정보 > 공통 통보 URL** 을 `https://<배포주소>/api` 로 변경. (응답 본문 `SUCCESS` 동일)
4. 도메인·`SITE_BASE`·`PUBLIC_URL` 정리. Apps Script 는 한동안 그대로 두고 시트에 새 줄이 안 생기는지 확인.

## 1:1 로 옮기지 못한 것

- **메일(MailApp)**: `lib/mailer.js` 로 교체. `SMTP_URL` 없으면 보내지 않고 로그만 남기며, 화면에는
  "메일을 보낼 수 없어요" 쪽 응답이 갑니다(이메일 신청의 발송결과는 `메일 미발송(SMTP 없음)`).
- **ftClaim (ft.html, 드라이브 폴더 보기 권한)**: 구글 드라이브 API 가 없어 권한 부여를 못 함 → ft-read.html 로 안내만.
  ft.html 은 지금 어느 페이지에서도 링크되지 않습니다.
- **열람 열쇠**: 드라이브 파일 대신 Secrets `FT_KEY`.
- **데모(드라이브 폴더)**: `replit/demo-files/` (또는 `DEMO_DIR`)에 `demo_wm.pdf`, `p01.jpg`~`p10.jpg` 를 두면 동작. git 에는 안 올림.
- **랜딩 문구 시트**: `landing_copy` 표로. 코치님이 시트에서 직접 고치던 방식은 `free.html?edit=키` 편집 모드로만 가능.
- **시간 트리거 roundAlerts / installRoundTrigger**: 현재 사용 안 함. 다시 쓰면 Replit **Scheduled Deployment** 로
  매일 11:00 UTC(20:00 KST)에 `cd replit && node scripts/round-alerts.js`.
- 편집기에서 한 번 실행하던 `lockFastTrack`, `authorizeDrive`, `setupDemo` 는 드라이브 작업이라 옮기지 않음.

## 로컬 시험

```bash
cd replit && npm install
DATABASE_URL=postgres://localhost/yanam PORT=3000 npm start
curl -X POST -H 'Content-Type: text/plain' --data '{"kind":"sendCode","phone":"01012345678"}' localhost:3000/api
```

## 구글 시트 사본 (12/1)
전환 후 원본은 Postgres. 신청자·결제·이벤트(이어 읽기 pos 제외)는 기존 시트 「12_야남 무료자료 신청 DB」에도 같은 열 순서로 한 줄씩 남는다(코치님 보기·아침 숫자 점검용).
- 레플릿 → 기존 Apps Script /exec 에 `kind:"mirror"` (주소는 `MIRROR_URL`, 없으면 `COPY_SOURCE_URL`). 서명은 `sha256(FT_KEY + "|mirror")` 라 따로 설정할 것 없음.
- 끄려면 환경변수 `MIRROR_OFF=1`.
