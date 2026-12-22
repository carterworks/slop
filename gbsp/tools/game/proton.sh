#!/usr/bin/env bash
# usage: proton.sh PREFIX [PROTON] -- prints the Proton build to run a game with and, on the next
# line, the Steam Linux Runtime that build needs, from Steam's own records. PREFIX is the game's
# real prefix, the folder holding config_info, and the build is the one that last ran the game
# there; PROTON names another, by folder name or path.
set -eu
[ $# = 1 ] || [ $# = 2 ] || { sed -n '2,5p' "$0" >&2; exit 2; }
here=$(dirname "$(realpath "$0")")
fail() { echo "$*" >&2; exit 1; }
real=$1 proton=${2:-}
mapfile -t libraries < <("$here/app.sh" -l)
steam=${STEAM_DIR:-$HOME/.local/share/Steam}
if [ -n "$proton" ]; then
  [ -d "$proton" ] || proton=$(find "${libraries[@]/%//steamapps/common}" "$steam/compatibilitytools.d" \
    -mindepth 1 -maxdepth 1 -name "$proton" -print -quit 2> /dev/null || true)
else
  # The second line of config_info is the fonts folder of the Proton build that last ran the game.
  proton=$(sed -n 2p "$real/config_info" 2> /dev/null | sed 's|/files/share/fonts/$||')
fi
[ -x "$proton/proton" ] || fail "no Proton build at \"$proton\"; name one of: $(
  find "${libraries[@]/%//steamapps/common}" -mindepth 2 -maxdepth 2 -name proton -printf '"%h" ' 2> /dev/null | sed 's|"[^"]*/|"|g')"
proton=$(realpath "$proton")
[ -f "$proton/toolmanifest.vdf" ] || fail "$proton has no toolmanifest.vdf to name the runtime it needs; name another build"
runtime_id=$(sed -n 's/.*"require_tool_appid"[[:space:]]*"\([0-9]*\)".*/\1/p' "$proton/toolmanifest.vdf")
[ -n "$runtime_id" ] || fail "$proton names no runtime, and without the runtime's container the game could write anywhere; name a build that needs one"
runtime=$("$here/app.sh" "$runtime_id" 2> /dev/null) || fail "$proton needs the Steam Linux Runtime, Steam app $runtime_id, which is not installed; install it in Steam or name another build"
echo "$proton"
echo "$runtime"
