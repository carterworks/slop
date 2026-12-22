#!/usr/bin/env bash
# usage: click.sh X Y -- left-click at absolute screen coordinates
hyprctl dispatch "hl.dsp.cursor.move({ x = $1, y = $2 })" >/dev/null
wlrctl pointer move 1 0
wlrctl pointer click left
