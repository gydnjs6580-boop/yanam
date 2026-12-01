#!/usr/bin/env bash
# 컷오버용 (지금 실행하지 말 것): 루트 HTML 의 Apps Script 주소(ENDPOINT)를 같은 서버의 "/api" 로 바꾼다.
#   bash replit/scripts/cutover-endpoint.sh          → 바뀔 줄만 보여 줌
#   bash replit/scripts/cutover-endpoint.sh --apply  → 실제로 바꿈 (git diff 로 확인 후 커밋)
# 주의: 페이지를 github.io 에 그대로 두고 API 만 옮길 때는 "/api" 대신 Replit 전체 주소(https://…/api)를 쓰도록
#       NEW 값을 바꿔 실행할 것 (서버가 CORS 를 허용함).
set -euo pipefail
cd "$(dirname "$0")/../.."
OLD='https://script.google.com/macros/s/AKfycbyDikW7vC9o-0FAMhvntntr0zPU2HVy_aYtXc7LqE_jA26Kvat0uEQg-gNoHl8ecbMK/exec'
NEW="${NEW:-/api}"
FILES=$(grep -rl --include='*.html' -F "$OLD" . | grep -v '^./replit/' || true)
[ -z "$FILES" ] && { echo "바꿀 파일 없음"; exit 0; }
if [ "${1:-}" != "--apply" ]; then grep -n -F "$OLD" $FILES; echo; echo "위 줄들이 \"$NEW\" 로 바뀜. 실제로 바꾸려면 --apply"; exit 0; fi
for f in $FILES; do sed -i "s#${OLD}#${NEW}#g" "$f"; echo "바꿈: $f"; done
