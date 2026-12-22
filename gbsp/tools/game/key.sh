#!/usr/bin/env bash
# usage: key.sh APPID KEY [SECONDS] -- holds KEY in the window of Steam app APPID (default 0.15 s).
# Some prompts take effect only when their key is held, for a second or more.
# The window is found by class, which Proton sets to steam_app_APPID however the game was started;
# titles can hold brackets that a title match does not accept.
# Needs GBSP_SCREEN_TOKEN to hold the screen lock for APPID (screen-lock.sh).
[ $# -ge 2 ] || { sed -n '2,6p' "$0" >&2; exit 2; }
"$(dirname "$(realpath "$0")")/screen-lock.sh" check "$1" || exit 1
window="class:^steam_app_$1\$"
hyprctl dispatch "hl.dsp.send_key_state({ mods = \"\", key = \"$2\", state = \"down\", window = \"$window\" })" > /dev/null
timeout "${3:-0.15}" tail -f /dev/null
hyprctl dispatch "hl.dsp.send_key_state({ mods = \"\", key = \"$2\", state = \"up\", window = \"$window\" })" > /dev/null
