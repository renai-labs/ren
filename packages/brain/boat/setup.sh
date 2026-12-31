#!/bin/bash
# What Ren's image at Boat has on top of Boat's own Ubuntu: the same tools as e2b/e2b.Dockerfile, and a
# service that runs start.sh at each start, because only systemd services come back after a sleep.
# core/script/boat-image.ts puts START_SH and BUN_VERSION before this file. It runs as `user`, with sudo.
set -euo pipefail

sudo apt-get update
sudo DEBIAN_FRONTEND=noninteractive apt-get install --yes --no-install-recommends \
  ripgrep git procps ca-certificates curl fuse3 unzip nftables

cd "$(mktemp -d)"
bun="https://github.com/oven-sh/bun/releases/download/bun-v$BUN_VERSION"
curl -fsSLO "$bun/bun-linux-x64.zip"
curl -fsSLO "$bun/SHASUMS256.txt"
grep ' bun-linux-x64.zip$' SHASUMS256.txt | sha256sum -c -
unzip -q -j bun-linux-x64.zip '*/bun'
sudo install -m 0755 bun /usr/local/bin/bun

curl -fsSL -o rclone.zip https://downloads.rclone.org/v1.75.2/rclone-v1.75.2-linux-amd64.zip
echo '349ac8fba6ff65d6247043f1750cdcb518ec5d500ef91463a10d37c0ccdf3702  rclone.zip' | sha256sum -c -
unzip -q -j rclone.zip '*/rclone'
sudo install -m 0755 rclone /usr/local/bin/rclone

curl -fsSL -o agent-browser \
  https://github.com/vercel-labs/agent-browser/releases/download/v0.38.1/agent-browser-linux-x64
echo '5100149a1903211c889de4e545bf36d90803740cea4f99aa22651649f9205ea1  agent-browser' | sha256sum -c -
sudo install -m 0755 agent-browser /usr/local/bin/agent-browser
/usr/local/bin/agent-browser install --with-deps

sudo tee /etc/systemd/system/ren-tools.slice >/dev/null <<'UNIT'
[Slice]
MemoryMax=75%
UNIT

id -u ren-forward >/dev/null 2>&1 ||
  sudo useradd --system --no-create-home --shell /usr/sbin/nologin ren-forward

sudo mkdir -p /opt/ren
echo "$START_SH" | base64 -d | sudo tee /opt/ren/start.sh >/dev/null
sudo chmod 0755 /opt/ren/start.sh
sudo git config --system url."https://github.com/".insteadOf "git@github.com:"

sudo tee /etc/systemd/system/ren.service >/dev/null <<'UNIT'
[Unit]
Description=Ren
Wants=network-online.target
After=network-online.target

[Service]
User=user
WorkingDirectory=/home/user
Environment=HOME=/home/user EXECUTOR_PORT=4100
Environment=PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
Environment=SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
Environment=REQUESTS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt
Environment=NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt
Environment=CURL_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt
Environment=GIT_SSL_CAINFO=/etc/ssl/certs/ca-certificates.crt
Environment=AWS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt
EnvironmentFile=-/etc/ren/environment
ExecStart=/opt/ren/start.sh
Restart=on-failure
RestartSec=15

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable ren.service
sync
