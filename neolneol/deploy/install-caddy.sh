#!/usr/bin/env bash
# Amazon Linux 2023에는 caddy 패키지가 없어서 공식 릴리스 바이너리를 설치한다.
#   sudo bash deploy/install-caddy.sh neolneol.duckdns.org
# 하는 일: 바이너리 내려받기(SHA-512 확인) → caddy 계정 → systemd 유닛 → Caddyfile(도메인 치환) → 검증 → 시작
set -euo pipefail

DOMAIN="${1:-}"
VERSION="${CADDY_VERSION:-2.10.2}"
HERE="$(cd "$(dirname "$0")" && pwd)"

[[ $EUID -eq 0 ]] || { echo "sudo로 실행하세요"; exit 1; }
[[ -n "$DOMAIN" ]] || { echo "사용법: sudo bash $0 <도메인>   예) neolneol.duckdns.org"; exit 1; }
[[ "$DOMAIN" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || { echo "도메인 형식을 확인하세요: $DOMAIN"; exit 1; }

case "$(uname -m)" in
  aarch64|arm64) ARCH=arm64 ;;
  x86_64|amd64)  ARCH=amd64 ;;
  *) echo "지원하지 않는 CPU: $(uname -m)"; exit 1 ;;
esac

if command -v caddy >/dev/null && caddy version | grep -q "v${VERSION}"; then
  echo "caddy v${VERSION} 이미 설치됨"
else
  TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
  BASE="https://github.com/caddyserver/caddy/releases/download/v${VERSION}"
  TAR="caddy_${VERSION}_linux_${ARCH}.tar.gz"
  curl -fsSL -o "$TMP/$TAR" "$BASE/$TAR"
  curl -fsSL -o "$TMP/sums.txt" "$BASE/caddy_${VERSION}_checksums.txt"
  ( cd "$TMP" && grep " ${TAR}\$" sums.txt | sha512sum -c - )
  tar -xzf "$TMP/$TAR" -C "$TMP" caddy
  install -m 0755 "$TMP/caddy" /usr/bin/caddy
  echo "설치: $(caddy version)"
fi

getent group caddy >/dev/null || groupadd --system caddy
id caddy >/dev/null 2>&1 || useradd --system --gid caddy --create-home --home-dir /var/lib/caddy --shell /usr/sbin/nologin caddy

cat > /etc/systemd/system/caddy.service <<'UNIT'
[Unit]
Description=Caddy
Documentation=https://caddyserver.com/docs/
After=network.target network-online.target
Requires=network-online.target

[Service]
Type=notify
User=caddy
Group=caddy
ExecStart=/usr/bin/caddy run --config /etc/caddy/Caddyfile
ExecReload=/usr/bin/caddy reload --config /etc/caddy/Caddyfile --force
TimeoutStopSec=5s
LimitNOFILE=1048576
PrivateTmp=true
ProtectSystem=full
AmbientCapabilities=CAP_NET_ADMIN CAP_NET_BIND_SERVICE

[Install]
WantedBy=multi-user.target
UNIT

install -d -m 0755 /etc/caddy
sed "s/neolneol\.example\.com/${DOMAIN}/" "$HERE/Caddyfile" > /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile

systemctl daemon-reload
systemctl enable caddy
systemctl restart caddy
sleep 3
systemctl --no-pager --lines=0 status caddy || true
echo
echo "인증서 발급 로그 확인: sudo journalctl -u caddy -n 50 --no-pager | grep -i -E 'certificate|error'"
echo "확인: curl -s https://${DOMAIN}/api/health"
