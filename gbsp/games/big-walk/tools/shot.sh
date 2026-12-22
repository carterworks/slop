#!/usr/bin/env bash
# usage: shot.sh out.png -- capture the Big Walk window at half scale
g=$(hyprctl clients -j | jq -r '.[] | select(.title=="Big Walk") | "\(.at[0]),\(.at[1]) \(.size[0])x\(.size[1])"' | head -1)
[ -z "$g" ] && { echo "no game window"; exit 1; }
grim -g "$g" -s 0.5 "$1" && echo "$1"
