#!/usr/bin/env bash
# usage: key.sh KEY [MODS]            -- tap a key in the Big Walk window
#        key.sh KEY MODS down|up      -- hold / release a key
# Needs GBSP_SCREEN_TOKEN to hold the screen lock for app 1478500 (tools/game/screen-lock.sh).
"$(dirname "$(realpath "$0")")/../../../tools/game/screen-lock.sh" check 1478500 || exit 1
if [ -n "$3" ]; then
  hyprctl dispatch "hl.dsp.send_key_state({ mods = \"$2\", key = \"$1\", state = \"$3\", window = \"title:^Big Walk\$\" })"
else
  hyprctl dispatch "hl.dsp.send_shortcut({ mods = \"$2\", key = \"$1\", window = \"title:^Big Walk\$\" })"
fi
