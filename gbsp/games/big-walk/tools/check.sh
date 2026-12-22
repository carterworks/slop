#!/usr/bin/env bash
# usage: GBSP_SCREEN_TOKEN=TOKEN check.sh SAVE [OUT.png] -- restarts Big Walk into the save named
# SAVE and checks that the adapter, the hub and the client work together, printing one PASS or FAIL
# line per check and exiting 1 if any fails. Expects a hub already on port 8787, and the screen lock
# for app 1478500. Leaves the game running so you can look at it; enter-world.sh restarts it on the
# next run. Run inside `nix develop .#big-walk`. It finds the game from Steam's records, or GameDir
# names its install folder.
# shellcheck disable=SC2329 # check runs the checks below by name
set -u
[ $# -ge 1 ] || { sed -n '2,7p' "$0" >&2; exit 2; }
tools=$(dirname "$(realpath "$0")")
game=${GameDir:-$("$tools/../../../tools/game/app.sh" 1478500)} || exit 1
minimap="$game/BepInEx/config/minimap"
log="$game/BepInEx/LogOutput.log"
hub=localhost:8787/big-walk
out=${2:-${TMPDIR:-/tmp}/big-walk-client.png}
wait_s() { timeout "$1" tail -f /dev/null; }

"$tools/../../../tools/game/screen-lock.sh" renew 1478500 || exit 1
curl -s -m 2 "$hub/state" > /dev/null || { echo "no hub on port 8787"; exit 1; }
"$tools/enter-world.sh" "$1" || exit 1

failed=0
check() { if "${@:2}"; then echo "PASS $1"; else echo "FAIL $1"; failed=1; fi; }
mtime() { stat -c %Y "$minimap/state.json"; }
position() { curl -s -m 2 "$hub/state" | jq -c '.players[] | select(.local) | [.x, .z]'; }

loaded() { grep -q 'Loading \[Big Walk Minimap' "$log" && ! grep -qE '^\[(Error|Fatal) *:Big Walk Minimap\]' "$log"; }
rewritten() { local before; before=$(mtime); wait_s 3; [ "$(mtime)" -gt "$before" ] && jq -e . "$minimap"/*.json > /dev/null; }
# A wall can block one direction, so try the other before calling it stuck.
moves() {
  local before; before=$(position)
  for key in w s; do "$tools/press.sh" "$key" 2; wait_s 2; [ "$(position)" != "$before" ] && return; done
  return 1
}
announces() { curl -s -N -m 3 "$hub/events" | grep -q '^data: state'; }
tile() {
  local version; version=$(curl -s -m 2 "$hub/state" | jq -r .map.version)
  curl -s -m 5 -o /dev/null -w '%{http_code} %{content_type}' "$hub/tiles/$version/0/0/0" | grep -q '^200 image/'
}
shows() { "$tools/page-shot.sh" "$out" > /dev/null && [ -s "$out" ]; }

check "adapter loaded with no errors in BepInEx/LogOutput.log" loaded
check "state.json is rewritten and every state file parses" rewritten
check "big-walk/state has a local player" test -n "$(position)"
check "the local player's position changes after a key press" moves
check "big-walk/events announces state" announces
check "a tile is served as an image" tile
check "client screenshot saved to $out" shows
exit $failed
