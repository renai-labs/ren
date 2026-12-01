#!/bin/sh
# Starts a self-hosted Ren on this machine: checks it, makes .env with new secrets and asks for a
# model key, builds Ren's images, starts every service and makes the first account. Safe to run again.
#   ./setup.sh           set up or update Ren
#   ./setup.sh --check   check this machine and print the plan; changes nothing
# Needs Docker with Compose, and Bun (https://bun.sh) for the builds.
set -eu
cd "$(dirname "$0")"

command -v docker >/dev/null || { echo "Docker is required: https://docs.docker.com/get-docker/" >&2; exit 1; }
command -v bun >/dev/null || { echo "Bun is required: curl -fsSL https://bun.sh/install | bash" >&2; exit 1; }

(cd .. && bun install --frozen-lockfile >/dev/null)
steps=../packages/server/script/self-host.ts

bun "$steps" check
[ "${1:-}" = "--check" ] && exit 0

bun "$steps" env

echo "Building Ren's machine image"
bun run --cwd ../packages/cell image:docker

echo "Building the app"
bun run --cwd ../packages/app build >/dev/null

echo "Starting Ren"
docker compose up -d --build

echo "Waiting for Ren"
until docker compose exec -T server bun -e 'await fetch("http://127.0.0.1:4100/health").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))' 2>/dev/null; do
  sleep 2
done
docker compose exec -T server bun /repo/packages/core/script/ren-settings.ts /etc/ren/settings.json

bun "$steps" owner
