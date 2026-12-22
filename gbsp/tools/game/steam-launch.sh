#!/usr/bin/env bash
# usage: GBSP_SCREEN_TOKEN=TOKEN steam-launch.sh APPID [ARGS...] -- starts Steam app APPID through Steam, with ARGS added
# to its command line, and returns once its window is open. The game runs on the owner's real
# profile folder: use it only for a game that will not start through launch.sh, or one too big to
# set up a prefix for, and stay in its menus (see in-game-check).
# Needs Steam running and the screen lock for APPID, whose token take printed (screen-lock.sh);
# it renews the lock.
set -u
[ $# -ge 1 ] || { sed -n '2,7p' "$0" >&2; exit 2; }
here=$(dirname "$(realpath "$0")")
appid=$1; shift
window_open() { hyprctl clients -j | jq -e --arg c "steam_app_$appid" 'any(.[]; .class == $c)' > /dev/null; }

# `steam` would start Steam if it were not running, and agents never start it.
pgrep -x steam > /dev/null || { echo "Steam is not running; stop and tell the owner" >&2; exit 1; }
"$here/screen-lock.sh" renew "$appid" || exit 1
# The game would inherit the token, and any agent can read a process's environment.
unset GBSP_SCREEN_TOKEN
window_open && { echo "app $appid already has a window" >&2; exit 1; }
setsid -f steam -applaunch "$appid" "$@" > /dev/null 2>&1 < /dev/null
for _ in $(seq 60); do
  window_open && { echo "window open"; exit 0; }
  timeout 2 tail -f /dev/null
done
echo "no window after two minutes"; exit 1
