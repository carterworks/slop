#!/usr/bin/env bash
# usage: app.sh APPID    -- prints the folder Steam installed app APPID in (a game, a Proton build
#                           or a runtime), from Steam's library list and manifests
#        app.sh -p APPID -- prints the prefix Steam runs app APPID in, the folder that holds pfx
#                           and config_info once the game has run
#        app.sh -l       -- prints every Steam library folder
# Library folders are printed with links resolved. It reads nothing under Steam's config or
# userdata folders, which hold sign-ins.
set -eu
usage() { sed -n '2,8p' "$0" >&2; exit 2; }
want=install
[ "${1:-}" = -p ] && { want=prefix; shift; }
[ $# = 1 ] || usage
[ "$want" = prefix ] && [ "$1" = -l ] && usage
libraries=${STEAM_DIR:-$HOME/.local/share/Steam}/steamapps/libraryfolders.vdf
while read -r library; do
  library=$(realpath -m "$library")
  [ "$1" = -l ] && { echo "$library"; continue; }
  manifest=$library/steamapps/appmanifest_$1.acf
  [ -f "$manifest" ] || continue
  installdir=$(sed -n 's/^[[:space:]]*"installdir"[[:space:]]*"\(.*\)"$/\1/p' "$manifest")
  [ -d "$library/steamapps/common/$installdir" ] || continue
  if [ "$want" = prefix ]; then echo "$library/steamapps/compatdata/$1"; else echo "$library/steamapps/common/$installdir"; fi
  exit 0
done < <(sed -n 's/^[[:space:]]*"path"[[:space:]]*"\(.*\)"$/\1/p' "$libraries")
[ "$1" = -l ] && exit 0
echo "app $1 is not installed in any Steam library" >&2; exit 1
