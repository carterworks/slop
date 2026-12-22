#!/usr/bin/env bash
# Runs a built hub against made-up folders and checks that it carries every client and Big Walk's
# built adapter, so that a hub nobody started is never published.
# Usage: check-hub.sh <command that starts the hub>...
set -euo pipefail

# The hub runs in a temporary folder, so a path given relative to here must be made absolute.
hub=()
for arg in "$@"; do
  if [ -e "$arg" ]; then arg=$(realpath "$arg"); fi
  hub+=("$arg")
done
# Another checkout may be checking its own hub at the same moment.
port=${GBSP_CHECK_HUB_PORT:-18791}
work=$(mktemp -d)
# Windows deletes neither a running program's folder nor the one this shell is in.
trap 'kill "${pid:-}" 2>/dev/null || true; wait; cd /; rm -rf "$work"' EXIT
cd "$work"

# The config takes only absolute folders, spelled as the hub's OS spells them: a Windows hub
# under Git Bash or Wine needs a drive letter, and Wine shows the Linux root as drive Z:.
if command -v cygpath > /dev/null; then
  native=$(cygpath -m "$work")
elif [[ $(basename "${hub[0]}") == wine* ]]; then
  native="Z:$work"
else
  native=$work
fi
mkdir -p "Big Walk/BepInEx/plugins"
echo "{\"games\": {\"big-walk\": {\"install\": \"$native/Big Walk\"}}}" > config.json

"${hub[@]}" -config config.json adapter install big-walk
test -s "Big Walk/BepInEx/plugins/gbsp-big-walk.dll"

"${hub[@]}" -config config.json -demo -port "$port" &
pid=$!
for _ in $(seq 60); do
  curl -fs "http://127.0.0.1:$port/demo/state" > /dev/null && break
  sleep 0.5
done
# A hub that could not take the port has stopped, and another checkout's may be answering on it.
kill -0 "$pid" 2> /dev/null || { echo "the hub stopped before it served: is port $port taken?" >&2; exit 1; }

curl -fsS "http://127.0.0.1:$port/" | grep -q "Harbour Courier"
for id in animal-well big-walk control cyberpunk-2077 deep-rock-galactic demo noita; do
  if curl -fsS "http://127.0.0.1:$port/$id/" | grep -q "Client not built"; then
    echo "$id: the client is not in this hub" >&2
    exit 1
  fi
done
curl -fsS "http://127.0.0.1:$port/big-walk/state" > /dev/null
echo "ok: the hub starts, places Big Walk's adapter and serves every client"
