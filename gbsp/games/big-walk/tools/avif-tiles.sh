#!/usr/bin/env bash
# usage: avif-tiles.sh -- converts the adapter's rendered PNG map tiles to AVIF, which the hub
# prefers. Run it after each render of the map, inside `nix develop .#big-walk`. It finds the game
# from Steam's records, or GameDir names its install folder.
set -eu
game=${GameDir:-$("$(dirname "$(realpath "$0")")/../../../tools/game/app.sh" 1478500)}
tiles=$game/BepInEx/config/minimap/tiles
# shellcheck disable=SC2016 # the inner sh expands them
find "$tiles" -name '*.png' -print0 |
  xargs -0 -P "$(nproc)" -n 1 sh -c 'avifenc -j 1 -q 60 -s 6 "$1" "${1%.png}.avif" > /dev/null' sh
echo "$(find "$tiles" -name '*.avif' | wc -l) AVIF tiles, $(du -sh --apparent-size --exclude='*.png' "$tiles" | cut -f1)"
