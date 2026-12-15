#!/bin/sh
# Runs at a machine's start: it drops root and hands over to start.js, which waits for the
# variables that Ren uploads, unpacks Ren's code and runs the processes.
set -eu
if [ "$(id -u)" = "0" ] && id user >/dev/null 2>&1; then exec su user -s /bin/sh -c "$0"; fi
mkdir -p "${HOME:-/home/user}/.ren"
exec bun /opt/ren/start.js
