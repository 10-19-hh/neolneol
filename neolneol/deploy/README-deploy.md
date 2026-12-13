# EC2 배포

한 대의 EC2(서울 리전 `ap-northeast-2`)에서 Node 프로세스 하나와 Caddy(HTTPS)를 띄운다. DB·Redis 없음.

## 1. 인스턴스와 역할
- Amazon Linux 2023 / Ubuntu 24.04, t4g.small 이상. 보안 그룹: 80·443 열기, 22는 내 IP만.
- **인스턴스 역할**에 Bedrock 호출 권한을 준다. 액세스 키를 서버에 두지 않는다.
  ```json
  { "Version": "2012-10-17", "Statement": [{ "Effect": "Allow",
    "Action": ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream", "bedrock-mantle:*"],
    "Resource": "*" }] }
  ```
  Mantle 엔드포인트(`bedrock-mantle.ap-northeast-2.api.aws`)의 정확한 액션 이름은 콘솔의 [모델 접근](https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html) 화면과 함께 확인하고, 확인 뒤 `Resource`를 모델 ARN으로 좁힌다.
- Bedrock 콘솔에서 Claude Haiku 5.5 모델 접근을 켠다.

## 2. 설치
```bash
sudo useradd -r -m -d /opt/neolneol neolneol
# Node 20 + corepack
curl -fsSL https://rpm.nodesource.com/setup_20.x | sudo bash - && sudo dnf install -y nodejs   # Ubuntu는 deb.nodesource.com
sudo corepack enable
sudo git clone https://github.com/10-19-hh/neolneol.git /opt/neolneol-src && sudo rsync -a /opt/neolneol-src/neolneol/ /opt/neolneol/ && sudo chown -R neolneol:neolneol /opt/neolneol
cd /opt/neolneol && sudo -u neolneol pnpm install --frozen-lockfile && sudo -u neolneol pnpm --filter web build
```

## 3. 환경 변수 `/etc/neolneol.env` (chmod 600, root 소유)
```
SEOUL_API_KEY=발급받은키
AWS_REGION=ap-northeast-2
BEDROCK_MODEL_ID=anthropic.claude-haiku-5-5
PORT=3030
```

## 4. 0단계 확인 (코드보다 먼저, PRD §10)
```bash
cd /opt/neolneol
sudo -u neolneol env $(sudo cat /etc/neolneol.env | xargs) node --import tsx scripts/probe-seoul.ts
sudo -u neolneol env $(sudo cat /etc/neolneol.env | xargs) node --import tsx scripts/probe-bedrock.ts
```
- 서울시: 첫 세 코드가 모두 실패하면 중단. 대표 20곳 제공 수와 5쌍 20건 집계가 `scripts/probe-result.json`에 남는다.
- Bedrock: `via: "model"`이 나와야 한다. 서울 리전에서 Haiku 5.5를 쓸 수 없으면 README의 ‘Haiku 4.5로 내리기’를 따른다.

## 5. 서비스와 HTTPS
```bash
sudo cp deploy/neolneol.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now neolneol
sudo dnf install -y caddy   # 또는 공식 저장소
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile   # 도메인 수정
sudo systemctl reload caddy
curl -s https://<도메인>/api/health
```

## 6. 확인
- 실제 휴대폰(iOS Safari, Android Chrome)에서 ‘지금 여기서’ → 위치 권한 → 결과.
- `sudo journalctl -u neolneol | grep -c "<키 앞 6자리>"` 가 0인지 확인(키가 로그에 없음).
- `/c?m=live&p=POI101,POI093&s=17&e=19` 를 메신저에 붙여 미리보기 제목 확인.
