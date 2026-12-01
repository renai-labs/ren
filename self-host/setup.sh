#!/bin/sh
# Starts a self-hosted Ren on this machine: checks it, asks for a model key, a domain and the first
# account, makes .env with new secrets, pulls Ren's images, starts every service and makes the first
# account. Safe to run again: it updates Ren to the latest images.
#   ./setup.sh           set up or update Ren
#   ./setup.sh --check   check this machine; changes nothing
#   ./setup.sh --build   build Ren's images from this checkout instead (needs Bun and Node.js 22)
# Without a terminal, it reads REN_MODEL_KEY, REN_DOMAIN, REN_OWNER_EMAIL and REN_OWNER_PASSWORD.
set -eu
cd "$(dirname "$0")"

say() { printf '%s\n' "$*"; }
fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

# The value of a name in .env, without the quotes setup.sh puts around JSON.
get() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -n 1 | sed "s/^'\(.*\)'\$/\1/" || true; }

put() {
  if grep -q "^$1=" .env; then
    kept=$(grep -v "^$1=" .env)
    printf '%s\n' "$kept" >.env
  fi
  printf '%s=%s\n' "$1" "$2" >>.env
}

# ask <variable> <question> [hidden]: the variable's value when it is set, else the answer.
ask() {
  answer=$(printenv "$1" || true)
  [ -n "$answer" ] && return 0
  [ -t 0 ] || fail "$2: no terminal to ask on; set $1"
  printf '%s: ' "$2"
  if [ "${3:-}" = hidden ]; then
    stty -echo
    IFS= read -r answer || true
    stty echo
    printf '\n'
  else
    IFS= read -r answer || true
  fi
}

email=
password=
ask_owner() {
  ask REN_OWNER_EMAIL "Your email, for the first account"
  email=$answer
  ask REN_OWNER_PASSWORD "A password for it, 8 characters or more" hidden
  password=$answer
  [ "${#password}" -ge 8 ] || fail "The password needs 8 characters or more."
}

mode=${1:-}
[ -f .env ] && [ "$(get REN_IMAGES)" = local ] && mode=--build

command -v docker >/dev/null || fail "Docker is required: https://docs.docker.com/engine/install/"
if [ "$mode" = --build ]; then
  command -v bun >/dev/null || fail "--build needs Bun: curl -fsSL https://bun.sh/install | bash"
  installed=$(cd .. && bun install --frozen-lockfile 2>&1) || fail "$installed"
fi

failed=0
line() {
  printf '%-4s  %s\n' "$1" "$2"
  [ "$1" != FAIL ] || failed=1
}

# Ports are free when Docker can publish them, or when Ren holds them already.
ports() {
  running=$(docker compose ps --quiet web 2>/dev/null || true)
  for port in "$@"; do
    if [ -n "$running" ]; then
      line ok "port $port free: Ren holds it"
    elif docker run --rm --publish "$port:80" alpine:3.22 true >/dev/null 2>&1; then
      line ok "port $port free"
    else
      line FAIL "port $port free: another program uses it"
    fi
  done
}

# What Ren needs of this machine. Docker's own disk counts: on macOS Docker keeps images in its VM.
if info=$(docker info --format '{{.MemTotal}} {{.Architecture}}' 2>/dev/null); then
  line ok "Docker runs: ${info#* }"
  memory=$(printf '%s' "${info%% *}" | awk '{ printf "%.1f", $1 / 1073741824 }')
  if awk "BEGIN { exit !($memory >= 3.8) }"; then line ok "Docker memory ≥ 4 GiB: $memory GiB"; else line FAIL "Docker memory ≥ 4 GiB: $memory GiB"; fi
  disk=$(docker run --rm alpine:3.22 df -k / | awk 'NR == 2 { printf "%.1f", $4 / 1048576 }')
  if awk "BEGIN { exit !($disk >= 10) }"; then line ok "Docker disk ≥ 10 GiB free: $disk GiB"; else line FAIL "Docker disk ≥ 10 GiB free: $disk GiB; docker system df shows what to remove"; fi
else
  line FAIL "Docker runs: start Docker, or run as a user in the docker group"
fi
if compose=$(docker compose version --short 2>/dev/null); then line ok "Docker Compose v2: $compose"; else line FAIL "Docker Compose v2: install the Compose plugin"; fi
[ "$failed" = 0 ] && ports "$(get REN_PORT | grep . || echo 8080)" "$(get REN_HTTPS_PORT | grep . || echo 8443)"
[ "$failed" = 0 ] || exit 1
[ "$mode" = --check ] && exit 0

# The questions come first, so the rest runs without anyone watching.
if [ ! -f .env ]; then
  ask REN_DOMAIN "Domain for Ren, pointed at this machine (empty: http://localhost:8080)"
  domain=$answer
  if [ -n "$domain" ]; then
    failed=0
    ports 80 443
    [ "$failed" = 0 ] || exit 1
  fi
  (umask 077 && cp .env.example .env)
  if [ -n "$domain" ]; then
    put REN_ADDRESS "$domain"
    put REN_PUBLIC_URL "https://$domain"
    put REN_PORT 80
    put REN_HTTPS_PORT 443
  fi
  say "Made .env."
  ask_owner
fi
if [ "$mode" = --build ] && [ "$(get REN_IMAGES)" != local ]; then put REN_IMAGES local; fi
if [ -z "$(get ANTHROPIC_API_KEY)$(get OPENAI_API_KEY)$(get OPENROUTER_API_KEY)" ]; then
  ask REN_MODEL_KEY "Paste an Anthropic, OpenAI or OpenRouter API key" hidden
  case "$answer" in
    sk-ant-*) put ANTHROPIC_API_KEY "$answer" ;;
    sk-or-*) put OPENROUTER_API_KEY "$answer" ;;
    sk-*) put OPENAI_API_KEY "$answer" ;;
    *) fail "That is not an Anthropic (sk-ant-), OpenRouter (sk-or-) or OpenAI (sk-) key." ;;
  esac
  say "Saved the key in .env."
fi
images=$(get REN_IMAGES | grep . || echo ghcr.io/renai-labs)
version=$(get REN_VERSION | grep . || echo latest)
if [ -z "$(get BETTER_AUTH_SECRET)" ]; then
  if [ "$mode" = --build ]; then
    secrets=$(bun ../packages/server/script/self-host.ts secrets)
  else
    secrets=$(docker run --rm --entrypoint bun "$images/ren-server:$version" script/self-host.ts secrets)
  fi
  printf '# Generated by setup.sh. Keep them secret; losing ENVELOPE_KEYS loses every stored credential.\n%s\n' "$secrets" >>.env
  say "Made new secrets in .env."
fi

if [ "$mode" = --build ]; then
  say "Building Ren's images: about 15 minutes"
  bun run --cwd ../packages/cell image:docker "$images/ren-machine" >/dev/null
  bun run --cwd ../packages/app build >/dev/null
  docker compose -f docker-compose.yml -f docker-compose.build.yml build
else
  say "Pulling Ren's images: a few minutes"
  docker compose pull --quiet
  docker pull --quiet "$images/ren-machine:$version" >/dev/null
fi

say "Starting Ren"
docker compose up -d --remove-orphans

say "Waiting for Ren"
tries=0
until docker compose exec -T server bun -e 'await fetch("http://127.0.0.1:4100/health").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))' 2>/dev/null; do
  tries=$((tries + 1))
  [ "$tries" -lt 150 ] || fail "Ren did not start in 5 minutes. docker compose logs server shows why."
  sleep 2
done
docker compose exec -T server bun /repo/packages/core/script/ren-settings.ts /etc/ren/settings.json

if [ "$(docker compose exec -T postgres psql -U ren -d ren -tAc 'select count(*) from "user"')" = 0 ]; then
  [ -n "$password" ] || ask_owner
  printf '%s\n%s\n' "$email" "$password" | docker compose exec -T server bun script/self-host.ts owner
else
  say "Ren runs at $(get REN_PUBLIC_URL)."
fi
