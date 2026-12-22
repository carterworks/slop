#!/usr/bin/env bash
# usage: GBSP_SCREEN_TOKEN=TOKEN enter-world.sh SAVE -- restarts Big Walk, clicks into the save named
# SAVE in the Host Game list, and confirms that the game opened that save, closing the game when it
# cannot. Needs the screen lock for app 1478500 (tools/game/screen-lock.sh).
# Coordinates are for a 3440x1440 fullscreen window. Run inside `nix develop .#big-walk`. It finds
# the game and its saves from Steam's records, or GameDir and SaveDir name their folders.
set -u
[ $# = 1 ] || { sed -n '2,6p' "$0" >&2; exit 2; }
tools=$(dirname "$(realpath "$0")")
game_tools=$tools/../../../tools/game
game=${GameDir:-$("$game_tools/app.sh" 1478500)} || exit 1
saves=${SaveDir:-$("$game_tools/app.sh" -p 1478500)/pfx/drive_c/users/steamuser/AppData/LocalLow/House House/Big Walk/user_data/save_games} || exit 1
"$game_tools/screen-lock.sh" renew 1478500 || exit 1
wait_s() { timeout "$1" tail -f /dev/null; }
state=localhost:8787/big-walk/state
state_file=$game/BepInEx/config/minimap/state.json
local_player() { curl -s -m 2 "$state" | grep -q '"local":true'; }

# The Host Game list is ordered by last played, which is the order of the .sav files' mtimes.
# Only the first three entries fit on screen, and the clicks below are blind.
slot=$(find "$saves" -maxdepth 1 -name 'save_*.sav' -printf '%T@ %f\n' | sort -rn | grep -nF " save_$1_" | cut -d: -f1)
[ "$(echo "$slot" | wc -w)" = 1 ] || { echo "no single save named \"$1\" in $saves"; exit 1; }
[ "$slot" -le 3 ] || { echo "\"$1\" is slot $slot of the Host Game list; only 1-3 are on screen"; exit 1; }

"$game_tools/close.sh" 1478500 > /dev/null || exit 1
launched=$(date +%s)
setsid -f "$tools/launch.sh" 7200 > /dev/null 2>&1 < /dev/null
until curl -s -m 2 "$state" > /dev/null; do wait_s 2; done
# The hub answers long before the game does; the adapter's first write means the game is up.
# It also replaces the last session's state.json, which still has a local player in it.
until [ "$(stat -c %Y "$state_file" 2>/dev/null || echo 0)" -gt "$launched" ]; do wait_s 2; done
wait_s 15

for step in "1680 1274 15" "1720 752 4" "1700 $(( 330 + (slot - 1) * 267 )) 4" "1670 842 4" "1700 484 2" "1630 964 25"; do
  read -r x y seconds <<< "$step"
  "$tools/click.sh" "$x" "$y"
  wait_s "$seconds"
done

for _ in $(seq 60); do local_player && break; wait_s 2; done
local_player || { echo "did not reach the world"; exit 1; }

# The game rewrites the save it opens as it enters the world, so the one save whose time moved
# since the launch is the one it opened. Nothing that moves the player is sent until it is known.
opened() { find "$saves" -maxdepth 1 -name 'save_*.sav' -newermt "@$launched" -printf '%f\n'; }
for _ in $(seq 15); do [ -n "$(opened)" ] && break; wait_s 2; done
mapfile -t moved < <(opened)
if [ ${#moved[@]} = 1 ] && [[ ${moved[0]} == "save_$1_"* ]]; then echo "in world, on save \"$1\""; exit 0; fi
echo "cannot confirm that the game opened save \"$1\": the saves rewritten since the launch are ${moved[*]:-none}; closing it" >&2
"$game_tools/close.sh" 1478500 >&2
exit 1
