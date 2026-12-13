#!/usr/bin/env bash
# 배포 뒤 점검(15항목). 맥북 등 바깥에서 실행한다.
#   bash deploy/smoke.sh https://neolneol.duckdns.org
#   bash deploy/smoke.sh https://neolneol.duckdns.org --no-model   (Bedrock 호출 없이)
# 실패한 항목이 있으면 종료 코드 1
set -uo pipefail
BASE="${1:-}"; BASE="${BASE%/}"
[[ -n "$BASE" ]] || { echo "사용법: bash $0 https://<도메인> [--no-model]"; exit 2; }
MODEL=1; [[ "${2:-}" == "--no-model" ]] && MODEL=0
HOST="${BASE#*://}"; HOST="${HOST%%/*}"
PASS=0; FAIL=0; WARN=0
ok()   { echo "  ✓ $1"; PASS=$((PASS+1)); }
bad()  { echo "  ✗ $1"; FAIL=$((FAIL+1)); }
warn() { echo "  ! $1"; WARN=$((WARN+1)); }
j()    { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const o=JSON.parse(s);console.log(($1))}catch{console.log('PARSE_ERROR')}})"; }
post() { curl -s -o /dev/stdout -w '\n%{http_code}' -H 'content-type: application/json' -d "$2" "$BASE$1"; }

echo "== 연결 ($BASE)"
if [[ "$BASE" == https://* ]]; then
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://$HOST/")
  [[ "$code" =~ ^30[178]$ ]] && ok "http → https 전환 ($code)" || bad "http 요청이 https로 넘어가지 않음 ($code)"
  exp=$(echo | openssl s_client -servername "$HOST" -connect "$HOST:443" 2>/dev/null | openssl x509 -noout -issuer -enddate 2>/dev/null | tr '\n' ' ')
  [[ -n "$exp" ]] && ok "인증서: $exp" || bad "인증서를 읽지 못함"
else
  warn "https가 아니에요. 휴대폰 위치 기능은 https에서만 동작해요"
fi

echo "== 서버"
h=$(curl -s "$BASE/api/health")
[[ "$h" == *seoul* ]] && ok "health $h" || bad "health 응답 없음: $h"
[[ "$h" == *'"seoul":"ok"'* ]] && ok "서울시 연동 ok" || warn "서울시 연동 상태: $(echo "$h" | j 'o.seoul') (시작 직후면 1분 뒤 다시)"
hdr=$(curl -sI "$BASE/")
grep -qi '^x-content-type-options: nosniff' <<<"$hdr" && ok "보안 헤더" || bad "보안 헤더 없음"
grep -qi '^x-powered-by' <<<"$hdr" && bad "x-powered-by 노출" || ok "x-powered-by 숨김"
n=$(curl -s "$BASE/api/places" | j 'o.places.length')
[[ "$n" == 121 ]] && ok "구역 121곳" || bad "구역 수 $n"
live=$(curl -s "$BASE/api/meta?mode=live" | j 'o.available+" "+(o.comparable??0)')
[[ "$live" == true* ]] && ok "실시간 모드 사용 가능 (대표 장소 ${live#true }곳)" || bad "실시간 모드 꺼짐: $live"

echo "== 계산"
r=$(post /api/compare '{"mode":"syn","codes":["POI101","POI093"],"start":17,"end":19,"shift":false,"tags":[]}')
[[ "${r##*$'\n'}" == 200 ]] && ok "비교 (가상): $(echo "${r%$'\n'*}" | j 'o.explanation?.headline')" || bad "비교 실패 ${r##*$'\n'}"
r=$(post /api/compare '{"mode":"live","codes":["POI101","POI093"],"start":'"$(( $(TZ=Asia/Seoul date +%H) + 1 ))"',"end":'"$(( $(TZ=Asia/Seoul date +%H) + 3 ))"',"shift":false,"tags":[]}')
case "${r##*$'\n'}" in
  200) ok "비교 (실시간): $(echo "${r%$'\n'*}" | j 'o.explanation?.headline ?? o.excluded?.map(e=>e.reason).join(",")')" ;;
  422) warn "실시간 비교 422 (늦은 시각이면 정상: 남은 정각 부족)" ;;
  *)   bad "실시간 비교 실패 ${r##*$'\n'}" ;;
esac
r=$(post /api/nearby-rank '{"mode":"syn","items":[{"code":"POI101","start":17,"end":19,"lat":37.5}]}')
[[ "${r##*$'\n'}" == 400 ]] && ok "좌표가 섞인 요청 거부 (400)" || bad "좌표 요청이 거부되지 않음 (${r##*$'\n'})"

echo "== 공유 링크"
c=$(curl -s "$BASE/c?m=syn&p=POI101,POI093&s=17&e=19")
t=$(grep -o 'og:title" content="[^"]*' <<<"$c" | head -1 | sed 's/.*content="//')
[[ -n "$t" ]] && ok "미리보기 제목: $t" || bad "og:title 없음"
loc=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$BASE/c?m=syn&p=POI999&s=17&e=19")
[[ "$loc" == 302*err=link* ]] && ok "잘못된 링크 → 첫 화면 ($loc)" || bad "잘못된 링크 처리: $loc"

echo "== 숨김·민감 경로"
leaked=""
for p in /.env /.git/HEAD /.ssh/id_rsa /backup.sql /secrets.json /package.json /server/src/index.ts /%2e%2e/etc/passwd /random/page; do
  out=$(curl -s -w '\n%{http_code}' "$BASE$p")
  code="${out##*$'\n'}"; body="${out%$'\n'*}"
  if [[ "$code" != 404 ]] || grep -q -E 'SEOUL_API_KEY|id="root"|ref: refs/|BEGIN .*PRIVATE KEY|root:x:0' <<<"$body"; then leaked+=" $p($code)"; fi
done
[[ -z "$leaked" ]] && ok "스캐너 경로 9곳 모두 404, 내용 노출 없음" || bad "404가 아니거나 내용이 보임:$leaked"

if [[ $MODEL == 1 ]]; then
  echo "== Bedrock (1회 호출)"
  t0=$(node -e 'console.log(Date.now())')
  r=$(post /api/interpret '{"text":"광하문이랑 서울숲 4시부터 7시까지 노을"}')
  ms=$(( $(node -e 'console.log(Date.now())') - t0 ))
  via=$(echo "${r%$'\n'*}" | j 'o.via')
  [[ "$via" == model ]] && ok "모델 해석 (${ms}ms)" || warn "규칙 해석으로 대체됨 (via=$via, ${ms}ms). 서버에서 probe:bedrock 로 원인 확인"
fi

echo
echo "통과 $PASS · 경고 $WARN · 실패 $FAIL"
[[ $FAIL == 0 ]]
