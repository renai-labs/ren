#!/bin/sh
# Installs or updates a self-hosted Ren. Safe to run again.
#   curl -fsSL https://raw.githubusercontent.com/renai-labs/ren/main/self-host/install.sh | sh
#     asks where Ren runs, then what that place and Ren need.
#   ./install.sh [--check | --build], in ~/ren or a clone's self-host folder,
#     applies .env on this machine; --check only checks it, --build builds the images from the clone.
# Without questions (--yes, or no terminal), it takes the answers from REN_* variables, then from
# --config FILE (KEY=value lines): REN_TARGET (local or gcp, default local), REN_DOMAIN, REN_MODEL_KEY,
# REN_OWNER_EMAIL, REN_OWNER_PASSWORD, and for gcp REN_GCP_PROJECT, REN_GCP_ZONE and REN_GCP_NAME.
set -eu

# Each target has <name>_title and <name>_install. To add one, write both and add its name here.
targets="local gcp"

installer=${REN_INSTALLER:-https://raw.githubusercontent.com/renai-labs/ren/main/self-host/install.sh}

say() { printf '%s\n' "$*"; }
fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

# ask <variable> <question> [default] [hidden]: the variable if set, even empty, else the typed answer or the default.
# Without questions, a variable with no default joins missing, which need_answers reports all at once.
missing=
ask() {
  answer=$(printenv "$1") && return 0
  if [ -z "$interactive" ]; then
    answer=${3:-}
    [ -n "$answer" ] || missing="$missing $1"
    return 0
  fi
  printf '%s%s: ' "$2" "${3:+ [$3]}"
  if [ "${4:-}" = hidden ]; then
    stty -echo
    IFS= read -r answer || true
    stty echo
    printf '\n'
  else
    IFS= read -r answer || true
  fi
  [ -n "$answer" ] || answer=${3:-}
}

need_answers() {
  [ -z "$missing" ] || fail "Missing answers:$missing. Set them as variables or in the --config file."
}

# read_config <file>: KEY=value lines of REN_* settings, read as data; a variable already set wins.
read_config() {
  [ -r "$1" ] || fail "Cannot read the config file $1."
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      "" | "#"*) continue ;;
      REN_*=*) ;;
      *) fail "$1: each line is a REN_ setting, KEY=value: $line" ;;
    esac
    key=${line%%=*}
    value=${line#*=}
    case "$key" in *[!A-Z0-9_]*) fail "$1: $key is not a setting name." ;; esac
    case "$value" in
      \"*\") value=${value#\"} value=${value%\"} ;;
      \'*\') value=${value#\'} value=${value%\'} ;;
    esac
    printenv "$key" >/dev/null || export "$key=$value"
  done <"$1"
}

quote() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }

# ren_questions <domain question>: what a new Ren needs, exported for the steps that use it.
ren_questions() {
  if [ -n "$interactive" ]; then
    ask REN_DOMAIN "$1"
    REN_DOMAIN=$answer
  else
    REN_DOMAIN=${REN_DOMAIN:-}
  fi
  ask REN_MODEL_KEY "Anthropic, OpenAI or OpenRouter API key" "" hidden
  REN_MODEL_KEY=$answer
  ask REN_OWNER_EMAIL "Your email, for the first account"
  REN_OWNER_EMAIL=$answer
  ask REN_OWNER_PASSWORD "A password for it, 8 characters or more" "" hidden
  REN_OWNER_PASSWORD=$answer
  need_answers
  case "$REN_MODEL_KEY" in
    sk-*) ;;
    *) fail "That is not an Anthropic (sk-ant-), OpenRouter (sk-or-) or OpenAI (sk-) key." ;;
  esac
  [ -n "$REN_OWNER_EMAIL" ] || fail "An email is required."
  [ "${#REN_OWNER_PASSWORD}" -ge 8 ] || fail "The password needs 8 characters or more."
  export REN_DOMAIN REN_MODEL_KEY REN_OWNER_EMAIL REN_OWNER_PASSWORD
}

get() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -n 1 | sed "s/^'\(.*\)'\$/\1/" || true; }

put() {
  if grep -q "^$1=" .env; then
    kept=$(grep -v "^$1=" .env)
    printf '%s\n' "$kept" >.env
  fi
  printf '%s=%s\n' "$1" "$2" >>.env
}

failed=0
line() {
  printf '%-4s  %s\n' "$1" "$2"
  [ "$1" != FAIL ] || failed=1
}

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

local_title() { say "This machine: Linux or a Mac, with Docker"; }

# folder: where Ren's files are; empty when piped, which installs the latest release in ~/ren.
local_install() {
  mode=${1:-}
  case "$mode" in
    "" | --check | --build) ;;
    *) fail "Unknown option $mode: use --check or --build." ;;
  esac
  if [ -n "$folder" ]; then
    dir=$folder
  else
    [ "$mode" != --build ] || fail "--build builds a clone: git clone https://github.com/renai-labs/ren && ren/self-host/install.sh --build"
    dir=${REN_DIR:-$HOME/ren}
  fi
  mkdir -p "$dir"
  cd "$dir"
  [ -f .env ] && [ "$(get REN_IMAGES)" = local ] && mode=--build
  [ "$mode" != --build ] || [ -f docker-compose.build.yml ] || fail "--build builds a clone: git clone https://github.com/renai-labs/ren && ren/self-host/install.sh --build"
  if [ ! -f .env ] && [ "$mode" != --check ]; then
    ren_questions "Domain for Ren, pointed at this machine (empty: http://localhost:8080)"
  fi

  if ! command -v docker >/dev/null; then
    [ "$(uname -s)" = Linux ] && [ "$mode" != --check ] || fail "Docker is required: https://docs.docker.com/get-docker/"
    say "Installing Docker"
    if [ "$(id -u)" = 0 ]; then curl -fsSL https://get.docker.com | sh; else curl -fsSL https://get.docker.com | sudo sh; fi
  fi
  # A user who is not in the docker group yet runs Docker through sudo.
  if ! docker info >/dev/null 2>&1 && [ "$(id -u)" != 0 ]; then
    docker() { sudo -E docker "$@"; }
  fi
  if [ "$mode" = --build ]; then
    command -v bun >/dev/null || fail "--build needs Bun: curl -fsSL https://bun.sh/install | bash"
    installed=$(cd .. && bun install --frozen-lockfile 2>&1) || fail "$installed"
  fi

  # Docker's own disk counts: on macOS, images live in its VM.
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

  if [ ! -f .env ]; then
    if [ -n "$REN_DOMAIN" ]; then
      ports 80 443
      [ "$failed" = 0 ] || exit 1
    fi
  fi

  if [ -z "$folder" ]; then
    # The files and the images of one release, so they always match.
    latest=$(curl -fsSLI -o /dev/null -w '%{url_effective}' https://github.com/renai-labs/ren/releases/latest | sed -n 's#.*/releases/tag/##p')
    ref=${REN_REF:-$latest}
    [ -n "$ref" ] || fail "Ren has no release yet. To run it from source: git clone https://github.com/renai-labs/ren && ren/self-host/install.sh --build"
    export REN_VERSION="${REN_VERSION:-$ref}"
    source=${REN_SOURCE:-https://raw.githubusercontent.com/renai-labs/ren/$ref}
    for file in install.sh docker-compose.yml egress.yaml .env.example README.md litellm.yaml litellm.openrouter.yaml ren-settings.json; do
      case "$file" in
        litellm.yaml | litellm.openrouter.yaml | ren-settings.json) [ -f "$file" ] && continue ;;
      esac
      curl -fsSL "$source/self-host/$file" -o "$file.download"
      mv "$file.download" "$file"
    done
    curl -fsSL "$source/repos/iron-proxy/script/certificates.ts" -o certificates.ts
    chmod +x install.sh
    say "Ren's files are in $dir"
  fi

  if [ ! -f .env ]; then
    (umask 077 && cp .env.example .env)
    if [ -n "$REN_DOMAIN" ]; then
      put REN_ADDRESS "$REN_DOMAIN"
      put REN_PUBLIC_URL "https://$REN_DOMAIN"
      put REN_PORT 80
      put REN_HTTPS_PORT 443
    fi
    say "Made .env."
  fi
  if [ "$mode" = --build ] && [ "$(get REN_IMAGES)" != local ]; then put REN_IMAGES local; fi
  if [ -z "$(get ANTHROPIC_API_KEY)$(get OPENAI_API_KEY)$(get OPENROUTER_API_KEY)" ]; then
    ask REN_MODEL_KEY "Anthropic, OpenAI or OpenRouter API key" "" hidden
    need_answers
    case "$answer" in
      sk-ant-*) put ANTHROPIC_API_KEY "$answer" ;;
      sk-or-*)
        put OPENROUTER_API_KEY "$answer"
        put LITELLM_CONFIG ./litellm.openrouter.yaml
        ;;
      sk-*) put OPENAI_API_KEY "$answer" ;;
      *) fail "That is not an Anthropic (sk-ant-), OpenRouter (sk-or-) or OpenAI (sk-) key." ;;
    esac
    say "Saved the key in .env."
  fi
  if [ -n "${REN_VERSION:-}" ] && [ "$(get REN_VERSION)" != "$REN_VERSION" ]; then put REN_VERSION "$REN_VERSION"; fi
  images=$(get REN_IMAGES | grep . || echo ghcr.io/renai-labs)
  version=$(get REN_VERSION | grep . || echo latest)
  if [ -z "$(get BETTER_AUTH_SECRET)" ]; then
    if [ "$mode" = --build ]; then
      secrets=$(bun ../packages/server/script/self-host.ts secrets)
    else
      secrets=$(docker run --rm --entrypoint bun "$images/ren-server:$version" script/self-host.ts secrets)
    fi
    printf '# Generated by install.sh. Keep them secret; losing ENVELOPE_KEYS loses every stored credential.\n%s\n' "$secrets" >>.env
    say "Made new secrets in .env."
  fi

  if [ "$mode" = --build ]; then
    say "Building Ren's images: about 15 minutes"
    bun run --cwd ../packages/brain image:self-host "$images/ren-machine" >/dev/null
    bun run --cwd ../packages/app build >/dev/null
    docker build --quiet --file ../packages/server/Dockerfile --tag "$images/ren-server-base:$version" .. >/dev/null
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
    ask REN_OWNER_EMAIL "Your email, for the first account"
    email=$answer
    ask REN_OWNER_PASSWORD "A password for it, 8 characters or more" "" hidden
    need_answers
    printf '%s\n%s\n' "$email" "$answer" | docker compose exec -T server bun script/self-host.ts owner
  else
    say "Ren runs at $(get REN_PUBLIC_URL)."
  fi
}

gcp_title() { say "A new Google Cloud VM: needs the gcloud CLI"; }

# Makes the address, firewall rule and VM, then runs this installer on the VM over SSH. Run it again to update.
gcp_install() {
  [ -z "${1:-}" ] || fail "$1 is for this machine; on Google Cloud, run ./install.sh $1 in /opt/ren on the VM."
  command -v gcloud >/dev/null || fail "This needs the gcloud CLI: https://cloud.google.com/sdk/docs/install"
  [ -n "$(gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>/dev/null)" ] || gcloud auth login

  ask REN_GCP_PROJECT "Google Cloud project" "$(gcloud config get-value project 2>/dev/null || true)"
  project=$answer
  if [ -z "$project" ]; then
    [ -z "$interactive" ] || fail "A project is required: gcloud projects list shows yours."
    missing="$missing REN_GCP_PROJECT"
  fi
  ask REN_GCP_ZONE "Zone" us-central1-a
  zone=$answer
  region=${zone%-*}
  ask REN_GCP_NAME "VM name" ren
  name=$answer
  # Google Cloud's rule for names, with room for the firewall rule's -web.
  printf '%s' "$name" | grep -Eq '^[a-z]([-a-z0-9]{0,57}[a-z0-9])?$' \
    || fail "VM name $name: use lowercase letters, digits and hyphens, starting with a letter, at most 59 characters."
  # Without a project, also ask Ren's questions, so every missing answer shows at once.
  [ -z "$missing" ] || ren_questions ""

  gcp() { gcloud --project "$project" --quiet "$@"; }
  remote="sudo sh -c \"set -a; . /dev/stdin; set +a; curl -fsSL $installer | sh\""

  if gcp compute instances describe "$name" --zone "$zone" >/dev/null 2>&1; then
    say "Updating Ren on $name"
    printf 'REN_TARGET=local\nREN_DIR=/opt/ren\n' | gcp compute ssh "$name" --zone "$zone" --command "$remote"
    return
  fi

  ren_questions "Domain for Ren (empty: reach it through an SSH tunnel)"

  say "Turning on Compute Engine in $project"
  gcp services enable compute.googleapis.com

  set --
  if [ -n "$REN_DOMAIN" ]; then
    gcp compute addresses describe "$name" --region "$region" >/dev/null 2>&1 \
      || gcp compute addresses create "$name" --region "$region"
    address=$(gcp compute addresses describe "$name" --region "$region" --format='value(address)')
    gcp compute firewall-rules describe "$name-web" >/dev/null 2>&1 \
      || gcp compute firewall-rules create "$name-web" --allow tcp:80,tcp:443 --target-tags "$name"
    say "Point an A record for $REN_DOMAIN at $address."
    set -- --address "$address" --tags "$name"
  fi

  say "Making the VM $name"
  gcp compute instances create "$name" --zone "$zone" \
    --machine-type e2-standard-4 \
    --image-family ubuntu-2404-lts-amd64 --image-project ubuntu-os-cloud \
    --boot-disk-size 30GB --boot-disk-type pd-balanced \
    "$@"

  # Caddy asks for the certificate when Ren starts, so the domain must point at the VM first.
  if [ -n "$REN_DOMAIN" ]; then
    tries=0
    until curl -fsS "https://dns.google/resolve?name=$REN_DOMAIN&type=A" 2>/dev/null | grep -q "\"$address\""; do
      [ "$tries" = 0 ] && say "Waiting for $REN_DOMAIN to point at $address"
      tries=$((tries + 1))
      [ "$tries" -lt 360 ] || fail "$REN_DOMAIN does not point at $address after 30 minutes. Fix the A record, then run this again."
      sleep 5
    done
  fi

  say "Waiting for SSH on $name"
  tries=0
  until gcp compute ssh "$name" --zone "$zone" --command true >/dev/null 2>&1; do
    tries=$((tries + 1))
    [ "$tries" -lt 30 ] || fail "SSH to $name fails: gcloud compute ssh $name --zone $zone --project $project shows why."
    sleep 5
  done

  # The answers go over SSH on stdin, so Google Cloud never stores them.
  say "Installing Ren on $name"
  printf 'REN_TARGET=local\nREN_DIR=/opt/ren\nREN_DOMAIN=%s\nREN_MODEL_KEY=%s\nREN_OWNER_EMAIL=%s\nREN_OWNER_PASSWORD=%s\n' \
    "$(quote "$REN_DOMAIN")" "$(quote "$REN_MODEL_KEY")" "$(quote "$REN_OWNER_EMAIL")" "$(quote "$REN_OWNER_PASSWORD")" \
    | gcp compute ssh "$name" --zone "$zone" --command "$remote"

  if [ -z "$REN_DOMAIN" ]; then
    say "Open Ren through a tunnel at http://localhost:8080:"
    say "  gcloud compute ssh $name --zone $zone --project $project -- -L 8080:localhost:8080"
  fi
}

choose_target() {
  if answer=$(printenv REN_TARGET); then return 0; fi
  if [ -n "$folder" ] || [ -z "$interactive" ]; then
    answer=local
    return 0
  fi
  say "Where should Ren run?"
  count=0
  for target in $targets; do
    count=$((count + 1))
    say "  $count) $("${target}_title")"
  done
  printf 'Choose 1-%s [1]: ' "$count"
  IFS= read -r choice || true
  count=0
  for target in $targets; do
    count=$((count + 1))
    if [ "${choice:-1}" = "$count" ] || [ "$choice" = "$target" ]; then
      answer=$target
      return 0
    fi
  done
  fail "No choice $choice: pick a number from the list."
}

main() {
  mode=
  config=
  yes=${REN_YES:-}
  while [ $# -gt 0 ]; do
    case "$1" in
      -y | --yes) yes=1 ;;
      --config)
        [ $# -ge 2 ] || fail "--config needs a file."
        config=$2
        shift
        ;;
      --config=*) config=${1#--config=} ;;
      --check | --build) mode=$1 ;;
      *) fail "Unknown option $1. Options: --yes, --config FILE, --check, --build." ;;
    esac
    shift
  done
  [ -z "$config" ] || read_config "$config"
  interactive=
  [ -t 0 ] && [ -z "$yes" ] && interactive=1

  # Run as a file next to docker-compose.yml, it works on that folder; piped into sh, $0 is the shell.
  folder=
  case "$0" in
    install.sh | */install.sh) [ -f "$(dirname "$0")/docker-compose.yml" ] && folder=$(cd "$(dirname "$0")" && pwd) ;;
  esac
  choose_target
  case " $targets " in
    *" $answer "*) "${answer}_install" "$mode" ;;
    *) fail "REN_TARGET must be one of: $targets" ;;
  esac
}

# Piped into sh, the questions read from the terminal.
if [ -t 0 ] || ! (: </dev/tty) 2>/dev/null; then
  main "$@"
else
  main "$@" </dev/tty
fi
