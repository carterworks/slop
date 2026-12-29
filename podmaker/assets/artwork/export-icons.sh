#!/usr/bin/env bash
# Usage: ./export-icons.sh
# Run it in `nix develop .#artwork`, after rendering the app icon or editing favicon.svg.
set -euo pipefail
cd "$(dirname "$0")"

web=../../internal/server/web
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

resize() {
  magick "blender/$1.png" -resize "$2x$2" -alpha off -strip -define png:compression-level=9 "$web/$3.png"
}
resize app-icon 180 apple-touch-icon
resize app-icon 192 icon-192
resize app-icon 512 icon-512
resize app-icon-maskable 512 icon-maskable-512

magick blender/app-icon.png -alpha off -strip -quality 92 "$web/artwork/default-cover.jpg"

for size in 16 32 48; do
  rsvg-convert --width "$size" --height "$size" "$web/favicon.svg" --output "$work/$size.png"
done
magick "$work"/{16,32,48}.png "$web/favicon.ico"
