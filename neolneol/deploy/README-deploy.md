# EC2 배포

EC2 한 대에 Node 프로세스 하나와 Caddy(HTTPS)를 띄운다. S3·RDS·Redis·ALB 없음.

```
휴대폰/PC ──HTTPS 443──▶ Caddy ──127.0.0.1:3030──▶ Node(Express + web/dist)
                                                   ├─▶ 서울시 Open API (키: /etc/neolneol.env)
                                                   └─▶ Bedrock Runtime Converse (us-east-1, 인스턴스 역할)
```
‘지금 여기서’의 위치 권한은 **HTTPS에서만** 동작한다. IP 주소 + HTTP로는 위치 기능을 시험할 수 없다.

## 확정된 배포 환경 (2026-12-13)
| 항목 | 값 |
|---|---|
| 리전 | `us-east-1` (교육 계정 정책으로 고정) |
| 인스턴스 | Amazon Linux 2023, x86_64, m5.large (2 vCPU / 8 GiB), 사용자 `ec2-user` |
| 퍼블릭 IPv4 | `32.200.116.162` (탄력적 IP 연결 여부 미확인) |
| 인스턴스 프로파일 / 역할 | `SafeInstanceProfile-gachon-genai-19` / `SafeRole-gachon-genai-19` (기존 역할 재사용) |
| 모델 | Claude Haiku 4.5, 추론 프로필 `us.anthropic.claude-haiku-4-5-20251001-v1:0` |
| API | Bedrock Runtime **Converse** (AWS SDK v3 `@aws-sdk/client-bedrock-runtime`) |
| 런타임 | Node.js 24 LTS, 앱 포트 3030(내부), Caddy, systemd |
| 코드 | `https://github.com/10-19-hh/neolneol` `main` |
| 배포 주소 | **https://32-200-116-162.sslip.io** (Let's Encrypt, 만료 2027-03-13, Caddy 자동 갱신) |
| 운영 제품 커밋 | `b0552c965825b1267671e226ef28a9b65467ec84` (2026-12-13 재배포, GitHub `main`과 일치) |

**서버 리전이 미국이어도 서비스 대상은 서울이다.** 서울시 데이터, 장소, 혼잡도 전망, 하루 호출 상한의 날짜 경계는 모두 서버 시간대와 상관없이 서울 시각(UTC+9 고정 계산)을 쓴다. 테스트를 `TZ=America/New_York`, `UTC`, `Asia/Seoul`에서 각각 돌려 확인했다.

| 파일 | 용도 |
|---|---|
| `neolneol.service` | systemd 유닛(Node 24로 바로 실행, pnpm·corepack 미사용, 보안 옵션) |
| `install-caddy.sh` | Amazon Linux 2023용 Caddy 설치(공식 바이너리, SHA-512 확인, x86_64·ARM) + Caddyfile 도메인 치환 + 시작 |
| `Caddyfile` | HTTPS, 리버스 프록시, 쿼리 문자열·Referer를 지운 접근 로그 |
| `smoke.sh` | 배포 뒤 바깥에서 돌리는 점검 15항목(숨김·민감 경로 404 포함) |
| `iam-policy.reference.json` | **일반 AWS 계정용 참고 정책. 교육 계정에서는 쓰지 않는다** |

## 1. IAM과 Bedrock
- 교육 계정은 IAM 역할 생성이 금지되어 있다. **새 역할·정책을 만들거나 고치지 않고** 기존 `SafeInstanceProfile-gachon-genai-19`를 그대로 쓴다.
- 이 역할로 `aws bedrock-runtime converse --region us-east-1 --model-id us.anthropic.claude-haiku-4-5-20251001-v1:0` 호출이 성공한 것을 확인했다(2026-12-13, CLI 직접 호출). 앱을 통한 호출은 아래 8단계 probe로 확인한다.
- 인증은 SDK 기본 자격 증명 체인(인스턴스 메타데이터)만 쓴다. 액세스 키·시크릿 키를 어디에도 저장하지 않는다.
- `us.` 추론 프로필은 요청을 미국 리전들에서 처리한다. 보내는 것은 150자 이하 검색 문장뿐이다(위치·키·좌표 없음).
- 일반 AWS 계정에 배포할 때만 `iam-policy.reference.json`을 인스턴스 역할에 붙인다.

### 앱의 Bedrock 호출 방식 (Haiku 4.5 호환)
- `ConverseCommand`에 도구 하나(`record_interpretation`)를 주고 `toolChoice`로 강제 호출 → 도구 입력(JSON)을 받아 기존 zod 스키마로 다시 검사 → 서버 규칙으로 재대조(`fromModel`).
- Haiku 5.5·Anthropic Messages 전용 필드(`output_config`, `effort`, `thinking`)는 보내지 않는다. `inferenceConfig`는 `maxTokens: 512`, `temperature: 0`.
- `stopReason`이 `max_tokens`(잘림)·`guardrail_intervened`·`content_filtered`이거나, 도구 호출이 없거나, 스키마가 맞지 않거나, 시간 제한(기본 3초, `AbortController`)을 넘기거나, AWS 오류가 나면 **규칙 해석으로 대체**한다. SDK 재시도는 끈다(`maxAttempts: 1`).
- 실패 원인(`AccessDeniedException 403 ...`, `max_tokens`, `invalid_output start` 등)은 로그에 남기고, 사용자 입력은 남기지 않는다.

## 2. 설치부터 점검까지
아래 명령은 EC2(`ec2-user`)에서 그대로 붙여 넣는다. 13단계만 맥에서 실행한다.

### 2-1. 기본 패키지
```bash
sudo dnf update -y
sudo dnf install -y git rsync tar
```

### 2-2. Node.js 24 + pnpm
```bash
curl -fsSL https://rpm.nodesource.com/setup_24.x | sudo bash -
sudo dnf install -y nodejs
sudo corepack enable
node -v        # v24.x
```

### 2-3. 서비스 사용자
```bash
id neolneol 2>/dev/null || sudo useradd -r -m -d /opt/neolneol -s /sbin/nologin neolneol
```

### 2-4. 최신 코드
```bash
if [ -d /opt/neolneol-src/.git ]; then sudo git -C /opt/neolneol-src pull --ff-only; else sudo git clone -b main https://github.com/10-19-hh/neolneol.git /opt/neolneol-src; fi
sudo git -C /opt/neolneol-src log -1 --oneline
sudo rsync -a /opt/neolneol-src/neolneol/ /opt/neolneol/
sudo chown -R neolneol:neolneol /opt/neolneol
```

### 2-5. 의존성 설치와 빌드
```bash
# /opt/neolneol 은 서비스 사용자 전용(700)이다. 서비스 사용자 셸 안에서 먼저 cd 한다
# (pnpm -C 는 실패: corepack이 -C 처리 전에 현재 디렉터리(/home/ec2-user)를 읽어 EACCES)
sudo -H -u neolneol bash -c 'cd /opt/neolneol && COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm install --frozen-lockfile'
sudo -H -u neolneol bash -c 'cd /opt/neolneol && pnpm --filter web build'
sudo ls -l /opt/neolneol/web/dist/index.html
```

### 2-6. 환경 변수 `/etc/neolneol.env` (root 소유, 600)
키가 셸 기록에 남지 않도록, 틀을 먼저 만들고 nano로 키만 넣는다.
```bash
sudo install -m 600 -o root -g root /dev/null /etc/neolneol.env
sudo tee /etc/neolneol.env >/dev/null <<'EOF'
SEOUL_API_KEY=여기에_서울시_키
AWS_REGION=us-east-1
BEDROCK_MODEL_ID=us.anthropic.claude-haiku-4-5-20251001-v1:0
BEDROCK_TIMEOUT_MS=3000
BEDROCK_DAILY_LIMIT=1000
PORT=3030
EOF
sudo nano /etc/neolneol.env      # 여기에_서울시_키 → 실제 키, Ctrl+O, Enter, Ctrl+X
sudo stat -c '%a %U %n' /etc/neolneol.env   # 600 root
```

### 2-7. 서울시 API probe
키가 명령줄(`ps`)에 드러나지 않도록 `systemd-run`으로 서비스와 같은 환경에서 돌린다.
```bash
sudo systemd-run --quiet --pipe --wait --collect \
  -p User=neolneol -p WorkingDirectory=/opt/neolneol -p EnvironmentFile=/etc/neolneol.env \
  /usr/bin/node --import tsx scripts/probe-seoul.ts
```
첫 세 곳(POI009·POI101·POI105)이 모두 실패하면 멈추고 원인을 본다. 특히 **미국 리전 서버에서 서울시 API(`openapi.seoul.go.kr:8088`)가 응답하는지**를 여기서 처음 확인한다.

### 2-8. Bedrock probe (앱 경로: Converse + Haiku 4.5)
```bash
sudo systemd-run --quiet --pipe --wait --collect \
  -p User=neolneol -p WorkingDirectory=/opt/neolneol -p EnvironmentFile=/etc/neolneol.env \
  /usr/bin/node --import tsx scripts/probe-bedrock.ts
```
- `"ok": true`, `runs[].meta.stopReason: "tool_use"`, 걸린 시간이 나오면 성공. 실패면 `error` 문구를 본다.
- 두 번째 호출도 3000ms를 넘으면 `BEDROCK_TIMEOUT_MS`를 올린다. 다른 추론 프로필도 시도하려면 끝에 `--all`.
- 해결 전에는 `/etc/neolneol.env`에 `BEDROCK_DISABLED=1`을 넣어도 서비스는 규칙 해석으로 동작한다.

### 2-9. systemd 서비스
```bash
sudo cp /opt/neolneol/deploy/neolneol.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now neolneol
sudo systemctl status neolneol --no-pager --lines=5
```

### 2-10. 내부 health check
```bash
sleep 3
curl -s http://127.0.0.1:3030/api/health; echo         # {"seoul":"ok","bedrock":"untested",...}
sudo journalctl -u neolneol -n 20 --no-pager           # listen 줄: region us-east-1, model us.anthropic...
sudo ss -ltnp | grep 3030                              # 127.0.0.1:3030 에만 열려 있어야 한다
```

### 2-11. 도메인과 HTTPS 준비
1. **탄력적 IP**: 콘솔 EC2 → 탄력적 IP에서 인스턴스에 연결됐는지 확인한다. 연결하지 않으면 인스턴스를 중지·시작할 때 IP가 바뀌고, 도메인과 인증서를 다시 맞춰야 한다.
2. **보안 그룹**: 인바운드 22(내 IP), 80·443(0.0.0.0/0). 3030은 열지 않는다. 80이 닫혀 있으면 인증서가 나오지 않는다.
3. **도메인** 하나를 고른다.
   - 가입 없이 바로: `32-200-116-162.sslip.io` (IP가 이름에 들어 있어 IP가 바뀌면 주소도 바뀐다)
   - Duck DNS: `neolneol.duckdns.org` 같은 이름을 만들고 IP를 `32.200.116.162`로 지정
   ```bash
   DOMAIN=32-200-116-162.sslip.io      # 또는 neolneol.duckdns.org
   getent hosts "$DOMAIN"              # 32.200.116.162 이 나와야 한다
   ```

### 2-12. Caddy 설치와 실행
```bash
sudo bash /opt/neolneol/deploy/install-caddy.sh "$DOMAIN"
sudo journalctl -u caddy -n 50 --no-pager | grep -i -E 'certificate obtained|error'
curl -s "https://$DOMAIN/api/health"; echo
```
sslip.io에서 인증서 발급이 계속 실패하면(공용 도메인이라 발급 한도에 걸릴 수 있다) Duck DNS로 바꿔 같은 명령을 다시 실행한다.

### 2-13. 외부 smoke test (맥에서)
```bash
cd ~/Documents/ChatGPT/bootcamp/neolneol
bash deploy/smoke.sh https://32-200-116-162.sslip.io        # 실제 도메인으로
```
http→https 전환, 인증서, 서울시 연동, 보안 헤더, 121개 구역, 실시간·가상 비교, 좌표 요청 거부, 공유 링크 미리보기·잘못된 링크, 숨김·민감 경로 404, Bedrock 해석 1회 등 15항목. 실패가 0이면 통과.

로그에 키가 없는지(EC2):
```bash
K=$(sudo grep ^SEOUL_API_KEY= /etc/neolneol.env | cut -d= -f2 | cut -c1-8); sudo journalctl -u neolneol -u caddy --no-pager | grep -c -F "$K"; unset K   # 0
```

### 2-14. 휴대폰 확인 (iOS Safari, Android Chrome 각각)
| # | 할 일 | 기대 |
|---|---|---|
| 1 | 주소 열기 | 가로 스크롤 없음, 상단 모드가 ‘실시간’ |
| 2 | ‘지금 여기서’ → 위치 허용 | 답 블록 ‘HH:MM 도착, 장소’, 행마다 ‘약 N분 · X km’ |
| 3 | 사이트 위치 권한을 거부로 바꾸고 다시 | 출발 지역 고르기(자치구·역)로 넘어감 |
| 4 | 이동 30분 ↔ 1시간, 머묾 1 ↔ 2시간 | 목록과 정각 구간이 바뀜 |
| 5 | 두 곳 골라 비교 → ‘링크 공유’ | 공유 시트가 뜸. 메신저 미리보기 제목 ‘널널 · A vs B 17~19시’ |
| 6 | 받은 링크를 다른 폰에서 열기 | ‘일행이 고른 비교예요’ 배너, 같은 표 |
| 7 | 붐비는 곳(예: 명동) 검색 | ‘근처 대안’ 블록 → ‘같이 비교’ |
| 8 | 문장 검색(예: ‘광하문이랑 서울숲 4시부터 7시 노을’) | 오타 교정 안내, 광화문 구역 확인 |

- iOS에서 위치 창이 안 뜨면: 설정 → 개인정보 보호 및 보안 → 위치 서비스 켬 → Safari 웹사이트 ‘앱을 사용하는 동안’.
- Android Chrome: 주소창 자물쇠 → 권한 → 위치.
- 시간은 휴대폰·서버 시간대와 상관없이 서울 시각으로 보여야 한다.

### 2-15. README 배포 주소 반영 (맥에서, 2026-12-13 반영 완료)
```bash
cd ~/Documents/ChatGPT/bootcamp/neolneol
sed -i '' 's|^\*\*배포 주소\*\*: (배포 후 기입)|**배포 주소**: https://32-200-116-162.sslip.io|' README.md   # 실제 도메인으로
git add README.md && git commit -m "배포 주소 반영" && git push origin main
```

## 3. 코드 갱신 (재배포)
```bash
cd ~                                                   # 이후 명령이 ec2-user 홈에서 시작하도록
PREV=$(sudo git -C /opt/neolneol-src rev-parse HEAD); echo "이전 커밋 $PREV"
sudo git -C /opt/neolneol-src pull --ff-only
sudo git -C /opt/neolneol-src log -1 --oneline
sudo rsync -a --delete --exclude node_modules --exclude web/dist --exclude /.cache --exclude /.local --exclude scripts/probe-result.json \
  /opt/neolneol-src/neolneol/ /opt/neolneol/
sudo chown -R neolneol:neolneol /opt/neolneol
sudo -H -u neolneol bash -c 'cd /opt/neolneol && COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm install --frozen-lockfile && pnpm --filter web build' \
  && sudo systemctl restart neolneol && sleep 3 && curl -s http://127.0.0.1:3030/api/health; echo
```
설치나 빌드가 실패하면 `&&` 때문에 재시작하지 않는다(실행 중인 프로세스는 이전 코드로 계속 동작). 이전 커밋으로 되돌리기:
```bash
sudo git -C /opt/neolneol-src checkout "$PREV"
sudo rsync -a --delete --exclude node_modules --exclude web/dist --exclude /.cache --exclude /.local --exclude scripts/probe-result.json \
  /opt/neolneol-src/neolneol/ /opt/neolneol/ && sudo chown -R neolneol:neolneol /opt/neolneol
sudo -H -u neolneol bash -c 'cd /opt/neolneol && pnpm install --frozen-lockfile && pnpm --filter web build' && sudo systemctl restart neolneol
sudo git -C /opt/neolneol-src checkout main          # 다음 갱신 전에 main 으로 복귀
```
`/.cache`·`/.local`(서비스 사용자의 corepack·pnpm 저장소)는 지우지 않는다. 서비스 유닛이 바뀐 커밋이면 `sudo cp /opt/neolneol/deploy/neolneol.service /etc/systemd/system/ && sudo systemctl daemon-reload` 후 재시작한다.

## 4. 최종 운영 검증 (2026-12-13, 커밋 `b0552c9`)
3절 재배포 절차로 `b0552c965825b1267671e226ef28a9b65467ec84`를 올린 뒤 확인한 결과다. 시간·응답 속도는 측정 시점의 값이다.

| 항목 | 결과 |
|---|---|
| 운영 제품 커밋 | `b0552c965825b1267671e226ef28a9b65467ec84` (GitHub `main`과 EC2 배포 코드 일치 확인) |
| 설치·빌드 | 의존성 설치(`--frozen-lockfile`)와 프로덕션 빌드 성공 |
| 서비스 | `neolneol`·`caddy` systemd 서비스 모두 active |
| HTTPS | 메인 페이지 HTTP 200, HTTP → HTTPS 전환 308, Let's Encrypt 인증서 정상(만료 2027-03-13) |
| 서울시 API | 정상, 대표 장소 캐시 20/20, 지원 구역 121곳, 실제 혼잡도 비교 정상 |
| Bedrock | 실제 모델 해석 성공: EC2 1184ms, Mac 외부 1905ms (각 1회 측정값) |
| 테스트 | 단위 116/116, E2E 9/9 |
| Smoke test | EC2: 통과 15·경고 0·실패 0 / Mac 외부: 통과 15·경고 0·실패 0 |
| 보안 | 민감·미등록 경로 9곳 모두 404, smoke test 기준 민감 내용 노출 없음. 좌표가 포함된 요청 400 거부 |
| 공유 링크 | 공유 링크 열기와 미리보기 제목 정상 |

**미확인** (확인 전까지 완료로 표시하지 않는다)
- 실제 휴대폰(iOS Safari·Android Chrome) 위치 권한 허용·거부와 공유 테스트
- 탄력적 IP 연결 여부(연결하지 않았다면 인스턴스를 중지·시작할 때 IP와 주소가 바뀐다)
- 지도 앱 기준 이동 시간 정확도 비교(`neolneol/scripts/travel-check.md`)

## 5. 최초 배포 기록 (2026-12-13, 커밋 `7d8c1d3`, 과거 기록)
아래 결과는 **그 시점의 측정값**이다. 서울시 전망과 응답 시간은 시각마다 달라진다.

| 항목 | 결과 |
|---|---|
| 주소 | https://32-200-116-162.sslip.io (Let's Encrypt 발급 성공, 만료 2027-03-13) |
| 서버 | us-east-1, Amazon Linux 2023, m5.large, Node 24, Caddy 2.10.2. `neolneol`·`caddy` 둘 다 active·enabled, Express는 127.0.0.1:3030 에만 바인딩 |
| IAM | 기존 `SafeRole-gachon-genai-19` 재사용(새 역할·정책 없음) |
| 서울시 API | 미국 버지니아 북부 EC2에서 호출 성공. 대표 20/20곳 전망 확보, 광화문·덕수궁·서울숲공원·여의도한강공원 정각 전망 12개. PRD 5쌍 20건: 단독 우세 17, 동점 1, 양쪽 붐빔 2, 비교 불가 0 |
| Bedrock | 앱 경로(Converse, Haiku 4.5 `us.` 프로필) probe 2/2 성공: 1169ms·1136ms, `stopReason: tool_use`, `via: model`, 호출당 입력 1564·출력 194 토큰. 오타 교정·장소 확인·시간 범위·활동·비교 의도 추출 확인 |
| 외부 smoke test | 당시 스크립트 14항목: 통과 14, 경고 0, 실패 0. 바깥에서 모델 해석 1904ms |
| 미확인 | 탄력적 IP 연결 여부, 실제 휴대폰(iOS·Android) 위치 권한·공유 확인 |

### 최초 배포 중 발견한 문제와 해결 (커밋 `b0552c9`에서 수정)
| 문제 | 원인 | 해결 |
|---|---|---|
| `pnpm -C /opt/neolneol install` 이 `EACCES: permission denied, open '/home/ec2-user/.corepack.env'` 로 실패 | 서비스 사용자로 바꿔도 corepack이 `-C` 처리 전에 현재 디렉터리(ec2-user 홈)를 읽음 | 서비스 사용자 셸 안에서 `cd /opt/neolneol` 후 실행(2-5, 3절). 고정한 pnpm 버전(9.15.0)은 그대로 |
| 서울시 probe가 ‘연결하지 못했어요’로만 실패 | 잘못된 인증키에 서울시가 HTTP 200 + `application/xml` 로 `INFO-100` 을 돌려주는데, 코드는 JSON으로 읽다가 `SyntaxError` 를 연결 실패로 처리 | 키 교체로 정상화. 코드도 고침: HTTP 상태와 API 결과 코드를 따로 보고, XML·JSON의 `INFO-100`(인증키)·`INFO-200`(데이터 없음)·`ERROR-337`(한도)·`ERROR-5xx`(서버) 를 구분, JSON이 아닌 본문은 ‘형식을 읽지 못했어요’. 로그에는 결과 코드·HTTP 상태만 남기고 키·URL·메시지 원문은 남기지 않음 |
| 인증서 발급 직후 스캐너가 `/.env`, `/.git/HEAD`, `/backup.sql`, `/.ssh/id_rsa`, `/secrets.json` 등을 요청 | 없는 경로도 SPA로 돌려 같은 `index.html` 을 200으로 응답(같은 크기·ETag). 정적 파일은 `web/dist` 안만 나가므로 실제 유출은 없었음 | `/`·`/index.html`·`/c`·`/api/*`·`web/dist` 빌드 파일만 응답하고 나머지는 404. 숨김 경로(`/.`로 시작하는 구간, 인코딩 포함)는 맨 앞에서 404, 정적 파일도 `dotfiles: 'deny'`. 회귀 테스트(20개 경로, dist 안팎 미끼 파일)와 smoke 항목 추가 |

## 비용·운영 메모
- 공인 IPv4(탄력적 IP 포함)와 m5.large는 시간당 요금이 붙는다. 발표가 끝나면 인스턴스 중지와 IP 해제를 잊지 않는다.
- Bedrock 비용은 IP당 분당 10회 해석 제한과 하루 상한 `BEDROCK_DAILY_LIMIT`(기본 1000회, 서울 날짜 기준)로 **줄인다**. 이 상한은 **비용 완화 장치이지 AWS 비용을 절대적으로 막는 장치가 아니다.** 프로세스 메모리에만 세므로 서비스를 재시작하면 0부터 다시 세고, 여러 프로세스를 띄우면 각자 센다. 상한에 닿으면 그날은 규칙 해석만 쓰고 `/api/health`의 `bedrock`이 `capped`가 된다.
- 확실한 상한이 필요하면 AWS Budgets 알림(교육 계정에서 허용되는 경우)이나 `BEDROCK_DISABLED=1`을 쓴다.
