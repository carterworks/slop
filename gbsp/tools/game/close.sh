#!/usr/bin/env bash
# usage: close.sh APPID -- ends Steam app APPID without saving, then waits until nothing it started
# is left: Wine's services, the runtime's container, the launch script. Run it from a menu, where
# the game is paused. It prints every process it stops.
# Only processes that are certainly the app's are touched: their environment names the app
# (SteamGameId=APPID, which both Steam and launch.sh set), and they also run in a Wine prefix or
# in the session launch.sh started. Anything else that inherited SteamGameId, such as a program the
# game opened, is listed and left alone. A game's own process is not always named after it, so it
# is the Wine process whose command line runs an .exe from the game's install folder: the one
# Steam's manifests name, or the GBSP_INSTALL launch.sh gave the process, for a game run from a
# copy of its install folder (launch.sh -i) or one Steam did not install (launch.sh -g). A Steam
# and a GOG copy can share an app id, so either is taken.
set -u
[ $# = 1 ] || { sed -n '2,4p' "$0" >&2; exit 2; }
installed_in=()
game=$("$(dirname "$0")/app.sh" "$1" 2> /dev/null) && installed_in=(-e "common/$(basename "$game")/")
wait_s() { timeout "$1" tail -f /dev/null; }

# launch.sh starts the game with setsid, so the leader of its session carries GBSP_INSTALL too.
in_launch_session() {
  local sid leader
  sid=$(ps -o sid= -p "$1" | tr -d ' ')
  leader=$(tr '\0' '\n' 2> /dev/null < "/proc/$sid/environ") || return 1
  grep -qx "SteamGameId=$2" <<< "$leader" && grep -q '^GBSP_INSTALL=' <<< "$leader"
}

# tree APPID [game|others] -- the pids of everything that is certainly APPID's; with "game" only
# the game's own; with "others" what names APPID but is not certainly its.
tree() {
  local env install patterns certain
  while read -r pid; do
    [ "$pid" = $$ ] && continue
    env=$(tr '\0' '\n' 2> /dev/null < "/proc/$pid/environ") || continue
    grep -qx "SteamGameId=$1" <<< "$env" || continue
    certain=""
    if grep -q '^WINEPREFIX=' <<< "$env" || in_launch_session "$pid" "$1"; then certain=1; fi
    case ${2:-} in
      "") [ -n "$certain" ] && echo "$pid"; continue ;;
      others) [ -z "$certain" ] && echo "$pid"; continue ;;
    esac
    patterns=("${installed_in[@]}")
    # Not STEAM_COMPAT_INSTALL_PATH: Proton resets it to the install folder Steam knows.
    install=$(sed -n 's/^GBSP_INSTALL=//p' <<< "$env")
    [ -n "$install" ] && patterns+=(-e "$install/")
    [ ${#patterns[@]} -gt 0 ] || continue
    grep -q '^WINEPREFIX=' <<< "$env" &&
      tr '\000\134' ' /' 2> /dev/null < "/proc/$pid/cmdline" | grep -iF "${patterns[@]}" | grep -qi '\.exe' &&
      echo "$pid"
  done < <(find /proc -maxdepth 1 -user "$(id -u)" -name '[0-9]*' -printf '%f\n')
}
window_open() { hyprctl clients -j | jq -e --arg c "steam_app_$1" 'any(.[]; .class == $c)' > /dev/null; }
show() { ps -o pid=,args= -p "$(IFS=,; echo "$*")"; }
stop() { echo "$1"; show "${@:2}"; kill "${@:2}" 2> /dev/null; }
report_others() {
  local others; mapfile -t others < <(tree "$1" others)
  [ ${#others[@]} = 0 ] && return
  echo "left alone, since they name app $1 but run neither in a Wine prefix nor in launch.sh's session:"
  show "${others[@]}"
}

mapfile -t own < <(tree "$1" game)
mapfile -t left < <(tree "$1")
if [ ${#left[@]} = 0 ]; then
  window_open "$1" && { echo "app $1 has a window, but no process this script can tell is the game's; stop and tell the owner rather than killing anything by hand" >&2; exit 1; }
  echo "app $1 is not running"; report_others "$1"; exit 0
fi
# A window seen here keeps the lock from going stale between this game and its holder's next.
"$(dirname "$0")/screen-lock.sh" status > /dev/null
[ ${#own[@]} -gt 0 ] && stop "stopping the game:" "${own[@]}"
for _ in $(seq 20); do window_open "$1" || break; wait_s 1; done
window_open "$1" && { echo "the window of app $1 is still open"; exit 1; }
for _ in $(seq 20); do
  mapfile -t left < <(tree "$1")
  [ ${#left[@]} = 0 ] && { echo "closed app $1"; report_others "$1"; exit 0; }
  wait_s 1
done
stop "stopping what it left running:" "${left[@]}"
wait_s 5
mapfile -t left < <(tree "$1")
[ ${#left[@]} = 0 ] && { echo "closed app $1"; report_others "$1"; exit 0; }
echo "app $1 left these running:"; show "${left[@]}"; exit 1
