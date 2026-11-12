# stage.ts puts FROM oven/bun:<the Bun version of package.json> before this file.

RUN apt-get update \
  && apt-get install --yes --no-install-recommends ripgrep git procps ca-certificates curl fuse3 unzip sudo nftables \
  && rm -rf /var/lib/apt/lists/*

# A template's packages reach a running machine in place, as root through sudo.
RUN (id -u user >/dev/null 2>&1 || useradd --create-home --shell /bin/bash user) \
  && echo 'user ALL=(ALL) NOPASSWD:ALL' >/etc/sudoers.d/user \
  && chmod 0440 /etc/sudoers.d/user

RUN version=v1.75.2 arch="$(dpkg --print-architecture)" \
  && case "$arch" in \
       amd64) sum=349ac8fba6ff65d6247043f1750cdcb518ec5d500ef91463a10d37c0ccdf3702 ;; \
       arm64) sum=7e1e8d69654941b7b7df84ee74c5f7fb09cce7d5496947fb7bf16b55ff427d10 ;; \
       *) echo "no rclone for $arch" >&2; exit 1 ;; \
     esac \
  && curl -fsSL -o /tmp/rclone.zip "https://downloads.rclone.org/$version/rclone-$version-linux-$arch.zip" \
  && echo "$sum  /tmp/rclone.zip" | sha256sum -c - \
  && unzip -q -j /tmp/rclone.zip "*/rclone" -d /usr/local/bin \
  && rm /tmp/rclone.zip

# Agents drive a browser from the shell with agent-browser. It keeps Chrome in the home of the user that runs it.
RUN version=v0.38.1 arch="$(dpkg --print-architecture)" \
  && case "$arch" in \
       amd64) file=agent-browser-linux-x64 sum=5100149a1903211c889de4e545bf36d90803740cea4f99aa22651649f9205ea1 ;; \
       arm64) file=agent-browser-linux-arm64 sum=937b315ee0761e8a62f7950ddcfef9b3d3d8e8d5eb9c9d2bf9e23e5725664511 ;; \
       *) echo "no agent-browser for $arch" >&2; exit 1 ;; \
     esac \
  && curl -fsSL -o /usr/local/bin/agent-browser "https://github.com/vercel-labs/agent-browser/releases/download/$version/$file" \
  && echo "$sum  /usr/local/bin/agent-browser" | sha256sum -c - \
  && chmod 0755 /usr/local/bin/agent-browser \
  && HOME=/home/user agent-browser install --with-deps \
  && rm -rf /var/lib/apt/lists/* \
  && chown -R user:user /home/user/.agent-browser

# Ren's code is not in the image: start.js downloads it as bundles.
RUN echo '[Slice]' >/etc/systemd/system/ren-tools.slice \
  && echo 'MemoryMax=75%' >>/etc/systemd/system/ren-tools.slice

# The forwarder of split mode runs as its own user, whose traffic the nf_tables rules let through (egress-split.md §3.1).
RUN useradd --system --no-create-home --shell /usr/sbin/nologin ren-forward

COPY start.sh /opt/ren/
COPY start.js /opt/ren/
COPY iron-proxy /opt/ren/
RUN chmod 0755 /opt/ren/start.sh /opt/ren/iron-proxy \
  && git config --system url."https://github.com/".insteadOf "git@github.com:"

# Every client trusts the system store, which start.js extends with the egress CA.
ENV BRAIN_PORT=4800 EXECUTOR_PORT=4100 \
  SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt \
  REQUESTS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt \
  NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt \
  CURL_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt \
  GIT_SSL_CAINFO=/etc/ssl/certs/ca-certificates.crt \
  AWS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt
