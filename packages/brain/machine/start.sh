#!/bin/sh
# Runs at a machine's start: it waits for the variables that Ren uploads, drops root, downloads the
# starter and hands over to its start.js, which gets the rest of Ren's code and runs the processes.
# start.js ends without an error only when an update brought a newer starter, which then runs.
set -euf
if [ "$(id -u)" = "0" ] && id user >/dev/null 2>&1; then exec su user -s /bin/sh -c "$0"; fi
home="${HOME:-/home/user}"
state="$home/.ren"
starters="$state/code/starter"
mkdir -p "$starters"
if [ "${1:-}" != locked ]; then
  if command -v flock >/dev/null; then
    flock -n -E 75 -o "$state/boot.lock" sh "$0" locked && exit 0
  else
    lockf -k -t 0 "$state/boot.lock" sh "$0" locked && exit 0
  fi
  status=$?
  if [ "$status" = 75 ]; then echo 'Machine startup is already running' >&2; fi
  exit "$status"
fi
rm -f "$state/boot.error"
fail() { echo "$1" >&2; echo "${2:-startup}" >"$state/boot.error.next" && mv "$state/boot.error.next" "$state/boot.error"; exit 1; }
find "$starters" -mindepth 1 -maxdepth 1 -name '.boot.*' -exec rm -rf {} +
tries=600
while [ ! -s "$state/brain.env" ]; do
  tries=$((tries-1))
  [ "$tries" -gt 0 ] || fail 'Ren did not provide brain.env within two minutes' variables
  sleep 0.2
done
set -a
. "$state/brain.env"
set +a

# Never a half starter: the folder has its name only after the checksum matched and everything unpacked.
download() {
  if [ -e "$starters/$1/.ready" ]; then return 0; fi
  rm -rf "$starters/$1" || return 1
  part=$(mktemp -d "$starters/.boot.XXXXXXXX") || return 1
  authorities=/etc/ssl/certs/ca-certificates.crt
  if [ -s "$state/egress-ca.pem" ]; then
    cat "$authorities" "$state/egress-ca.pem" >"$state/ca-bundle.pem" || return 1
    authorities="$state/ca-bundle.pem"
  fi
  CURL_CA_BUNDLE="$authorities" curl -fsS --connect-timeout 10 --max-time 30 \
    -o "$part.tar.gz" "$3" 2>/dev/null || return 1
  echo "$2  $part.tar.gz" | sha256sum -c - >/dev/null || return 1
  tar -xzf "$part.tar.gz" -C "$part" && rm "$part.tar.gz" && test -s "$part/start.js" && test -x "$part/iron-proxy" &&
    test -z "$(find "$part" -type l -print -quit)" && touch "$part/.ready" && mv "$part" "$starters/$1"
}

# A hand goes back one time to the parts from before the starter that failed, and keeps its files.
# A brain does not: Ren replaces its machine, and the chats load from Ren.
restore() {
  [ -n "${REN_HAND:-}" ] || return 1
  STATE="$state" FAILED="$1" bun -e '
    const { mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } = require("node:fs")
    const state = process.env.STATE
    const current = name => { try { return readFileSync(`${state}/current/${name}`, "utf8").trim() } catch { return "" } }
    const previous = JSON.parse(current("previous") || "{}")
    const starter = current("starter.version")
    if (starter !== process.env.FAILED || !previous.executor || previous.starter === starter) process.exit(1)
    const folder = mkdtempSync(`${state}/generations/release-`)
    for (const [kind, version] of Object.entries(previous)) writeFileSync(`${folder}/${kind}.version`, version)
    writeFileSync(`${folder}/previous`, "{}")
    writeFileSync(`${state}/executor.failed`, `${current("executor.version")}-${starter}`)
    rmSync(`${state}/current.next`, { force: true })
    symlinkSync(`generations/${folder.split("/").pop()}`, `${state}/current.next`)
    renameSync(`${state}/current.next`, `${state}/current`)
  ' 2>/dev/null
}

fallback="$state/starter.fallback"
# On first boot only the image's verified copy is present. Pin it before any download.
if [ ! -f "$fallback" ] && [ ! -L "$state/current" ]; then
  seed=$(find "$starters" -mindepth 2 -maxdepth 2 -type f -name .ready -exec dirname {} \;)
  if [ -n "$seed" ]; then
    version=${seed##*/}
    [ "$seed" = "$starters/$version" ] && echo "$version" | grep -Eq '^[0-9a-f]{16}$' || fail 'No unique fallback starter in the image' starter
    [ -s "$seed/start.js" ] && [ -x "$seed/iron-proxy" ] && [ ! -L "$seed/start.js" ] && [ ! -L "$seed/iron-proxy" ] || fail 'Invalid fallback starter' starter
    (cd "$seed" && echo "$version" && sha256sum start.js iron-proxy) >"$fallback.next" && mv "$fallback.next" "$fallback" || fail 'Cannot save the fallback starter' starter
  fi
fi
if [ -L "$state/current" ]; then export REN_BUNDLES='[]'; fi
while :; do
  named="$(bun -e '
    const all = JSON.parse(process.env.REN_BUNDLES || "[]")
    const parts = new Map(all.map(part => [part.kind, part]))
    const expected = process.env.REN_HAND ? ["dependencies", "executor"] : ["dependencies", "executor", "brain"]
    if (parts.has("starter")) {
      expected.push("starter")
      if (!process.env.REN_HAND) expected.push("claude")
    }
    if (all.length && (all.length !== expected.length || expected.some(name => !parts.has(name)))) process.exit(1)
    for (const part of all) {
      const url = new URL(part.url)
      const source = ["brain", "executor"].includes(part.kind)
      const tree = source ? `${part.version}-${parts.get("dependencies").version}` : part.version
      if (!/^[0-9a-f]{16}$/.test(part.version) || part.tree !== tree || !/^[0-9a-f]{64}$/.test(part.sha256) ||
          !["http:","https:"].includes(url.protocol) || url.username || url.password || url.hash || /\s/.test(part.url)) process.exit(1)
    }
    const part = parts.get("starter")
    if (part) console.log(part.version,part.sha256,part.url)
  ' 2>/dev/null)" || fail 'Ren supplied invalid starter downloads' downloads
  if [ -n "$named" ]; then
    # shellcheck disable=SC2086
    set -- $named
    tries=3
    until download "$@"; do
      if [ -n "${part:-}" ]; then rm -rf "$part" "$part.tar.gz"; fi
      tries=$((tries-1))
      [ "$tries" -gt 0 ] || fail "The starter $1 is not ready after three attempts; check storage and checksum" starter
    done
    version="$1"
  elif [ -s "$state/starter.version" ]; then
    version=$(cat "$state/starter.version")
  else
    [ -s "$fallback" ] || fail 'No verified fallback starter' starter
    version=$(head -n 1 "$fallback")
  fi
  echo "$version" | grep -Eq '^[0-9a-f]{16}$' || fail 'No starter version is installed'
  [ -f "$starters/$version/.ready" ] && [ -s "$starters/$version/start.js" ] &&
    [ -x "$starters/$version/iron-proxy" ] && [ ! -L "$starters/$version" ] &&
    [ ! -L "$starters/$version/start.js" ] && [ ! -L "$starters/$version/iron-proxy" ] || fail 'The installed starter is incomplete'
  if [ -f "$fallback" ] && [ "$version" = "$(head -n 1 "$fallback")" ]; then
    actual=$(cd "$starters/$version" && sha256sum start.js iron-proxy) || fail 'Cannot verify the fallback starter' starter
    [ "$actual" = "$(tail -n +2 "$fallback")" ] || fail 'The fallback starter or forwarder changed' starter
  fi
  bun "$starters/$version/start.js" || restore "$version" || fail 'Machine startup failed; see the starter error above'
  export REN_BUNDLES='[]'
done
