#!/usr/bin/env bash
# usage: shot.sh APPID OUT.png [SCALE] -- captures the window of Steam app APPID, at half size
# unless SCALE says otherwise (1 for full size).
[ $# -ge 2 ] || { sed -n '2,3p' "$0" >&2; exit 2; }
g=$(hyprctl clients -j | jq -r --arg c "steam_app_$1" '.[] | select(.class == $c) | "\(.at[0]),\(.at[1]) \(.size[0])x\(.size[1])"' | head -1)
[ -z "$g" ] && { echo "app $1 has no window"; exit 1; }
grim -g "$g" -s "${3:-0.5}" "$2" && echo "$2"
