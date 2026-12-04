#!/bin/sh
# Installs or updates a self-hosted Ren in ~/ren; keeps .env, litellm.yaml and ren-settings.json.
set -eu

main() {
  # The files and the images of one release, so they always match.
  latest=$(curl -fsSLI -o /dev/null -w '%{url_effective}' https://github.com/renai-labs/ren/releases/latest | sed -n 's#.*/releases/tag/##p')
  ref=${REN_REF:-$latest}
  [ -n "$ref" ] || {
    echo "Ren has no release yet. To run it from source: git clone https://github.com/renai-labs/ren && ren/self-host/setup.sh --build" >&2
    exit 1
  }
  export REN_VERSION="${REN_VERSION:-$ref}"
  dir=${REN_DIR:-$HOME/ren}
  source=${REN_SOURCE:-https://raw.githubusercontent.com/renai-labs/ren/$ref}

  sudo=
  [ "$(id -u)" = 0 ] || sudo=sudo
  if ! command -v docker >/dev/null; then
    [ "$(uname -s)" = Linux ] || {
      echo "Install Docker Desktop first: https://docs.docker.com/desktop/" >&2
      exit 1
    }
    echo "Installing Docker"
    curl -fsSL https://get.docker.com | $sudo sh
  fi
  # A user who is not in the docker group yet runs setup.sh through sudo.
  docker=
  docker info >/dev/null 2>&1 || docker=$sudo

  mkdir -p "$dir"
  cd "$dir"
  for file in setup.sh docker-compose.yml egress.yaml .env.example README.md litellm.yaml litellm.openrouter.yaml ren-settings.json; do
    case "$file" in
      litellm.yaml | litellm.openrouter.yaml | ren-settings.json) [ -f "$file" ] && continue ;;
    esac
    curl -fsSL "$source/self-host/$file" -o "$file.download"
    mv "$file.download" "$file"
  done
  curl -fsSL "$source/repos/iron-proxy/script/certificates.ts" -o certificates.ts
  chmod +x setup.sh
  echo "Ren's files are in $dir"

  # Piped into sh, the questions read from the terminal.
  if [ -t 0 ] || ! (: </dev/tty) 2>/dev/null; then
    exec $docker ${docker:+-E} ./setup.sh
  fi
  exec $docker ${docker:+-E} ./setup.sh </dev/tty
}

main "$@"
