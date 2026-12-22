#!/usr/bin/env bash
# usage: GBSP_SCREEN_TOKEN=TOKEN launch.sh [-c FOLDER]... [-g INSTALL -r PREFIX] [-i COPY] [-e EXE] [-p PROTON] [-y]
#          APPID SCRATCH [-- ARGS...]
# Starts Steam app APPID under Proton in a prefix of its own, SCRATCH/APPID, so that the game
# never opens the owner's real profile folder, and returns once its window is open. It prints the
# throwaway profile folder: point the hub's games.<id>.profile at it. A second run with the same
# SCRATCH reuses that prefix as it is; cleanup.sh WHO deletes it. SCRATCH must be a folder under
# ~/.cache/gbsp-drive, such as ~/.cache/gbsp-drive/<who>, since /tmp is not seen by the game.
#   -c FOLDER  copy FOLDER, relative to the real profile folder, into the new prefix first
#              (repeatable). Without it the game starts as on a new PC, with no saves.
#   -i COPY    run the game from COPY, a copy of its install folder outside the Steam library,
#              for a game that writes its saves under its install folder
#   -g INSTALL -r PREFIX  a game Steam did not install, free of DRM (a GOG copy through Heroic):
#              its install folder, and the real prefix it runs in, the folder holding pfx and
#              config_info. APPID then only names its window and processes: use its Steam app id
#              if it has one, so key.sh, shot.sh and close.sh find it the same way. Add -i to
#              run a copy of it.
#   -e EXE     the executable, relative to the install folder, when it cannot be worked out
#   -p PROTON  a Proton folder name or path, when the one the real prefix records is not installed
#   -y         launch a game that counts activations per PC even so (see in-game-check)
# Needs Steam running (unless -g) and the screen lock for APPID, whose token take printed
# (screen-lock.sh); it renews the lock. A set WINEDLLOVERRIDES loads mods that write into the
# folder the game runs from, such as Big Walk's BepInEx, so it is refused unless the game runs
# from a copy (-i).
set -eu
here=$(dirname "$(realpath "$0")")
fail() { echo "$*" >&2; exit 1; }
usage() { sed -n '2,24p' "$0" >&2; exit 2; }

# Games protected by Denuvo, which counts each new prefix as a new PC and allows only a few a day.
# Crimson Desert: "Steam, activation limit" on PCGamingWiki.
counts_activations=" 3321460 "

copies=() copy="" install="" real="" exe="" proton="" go_ahead=""
while getopts c:i:g:r:e:p:y opt; do
  case $opt in c) copies+=("$OPTARG") ;; i) copy=$OPTARG ;; g) install=$OPTARG ;; r) real=$OPTARG ;;
    e) exe=$OPTARG ;; p) proton=$OPTARG ;; y) go_ahead=1 ;; *) usage ;; esac
done
shift $((OPTIND - 1))
[ $# -ge 2 ] || usage
appid=$1 scratch=$(realpath -m "$2"); shift 2
if [ $# -gt 0 ]; then
  [ "$1" = -- ] || fail "\"$1\" comes after SCRATCH, where only the game's own arguments go, after --; put this script's options before APPID"
  shift
fi

for folder in "${copies[@]}"; do
  case "/$folder/" in *//* | */./* | */../*)
    fail "-c \"$folder\": name a folder under the real profile folder, such as AppData/LocalLow/<Studio>/<Game>, with no leading or trailing /, . or .." ;;
  esac
done
[ -n "$install" ] || [ -z "$real" ] || fail "-r goes with -g"
[ -z "${WINEDLLOVERRIDES:-}" ] || [ -n "$copy" ] ||
  fail "WINEDLLOVERRIDES is set, which loads mods that write into the install folder; run the game from a copy with -i, or unset it"
[ -n "$install" ] && { [ -n "$real" ] && [ -d "$install" ] && [ -f "$real/config_info" ] || fail "-g needs an install folder and -r a prefix folder holding config_info"; }
[ -n "$install" ] || pgrep -x steam > /dev/null || fail "Steam is not running; stop and tell the owner, since agents never start or stop it"
"$here/screen-lock.sh" renew "$appid" || exit 1
# The game would inherit the token, and any agent can read a process's environment.
unset GBSP_SCREEN_TOKEN
[[ $counts_activations == *" $appid "* && -z $go_ahead ]] &&
  fail "app $appid counts activations per PC, and a new prefix is a new PC; see in-game-check, or pass -y"
hyprctl clients -j | jq -e --arg c "steam_app_$appid" 'any(.[]; .class == $c)' > /dev/null &&
  fail "app $appid already has a window; close it with $here/close.sh $appid"

mapfile -t libraries < <("$here/app.sh" -l)
if [ -n "$install" ]; then
  installed=$(realpath "$install") real=$(realpath "$real")
else
  found=$("$here/app.sh" "$appid")
  installed=$(realpath "$found") real=$(realpath -m "$("$here/app.sh" -p "$appid")")
fi
game=$installed
if [ -n "$copy" ]; then
  [ -d "$copy" ] || fail "-i needs a copy of the install folder"
  game=$(realpath "$copy")
fi

# Every folder the game writes to must be under ~/.cache/gbsp-drive and apart from every folder
# of the owner's, compared with links resolved, since SCRATCH/APPID or its pfx may be a link.
inside() { case "$1/" in "$2"/*) return 0 ;; *) return 1 ;; esac; }
drive=$(realpath -m "$HOME/.cache/gbsp-drive")
inside "$scratch" "$drive" && [ "$scratch" != "$drive" ] || fail "SCRATCH must be a folder under $drive, such as $drive/<who>"
prefix=$(realpath -m "$scratch/$appid")
ours=("$scratch" "$prefix" "$(realpath -m "$prefix/pfx")" "$(realpath -m "$prefix/pfx/drive_c/users/steamuser")")
[ -n "$copy" ] && ours+=("$game")
for path in "${ours[@]}"; do
  inside "$path" "$drive" || fail "$path, which the game would write to, is not under $drive"
  for theirs in "$real" "$installed" "${libraries[@]}"; do
    if inside "$path" "$theirs" || inside "$theirs" "$path"; then fail "$path, which the game would write to, overlaps $theirs"; fi
  done
done

steam=${STEAM_DIR:-$HOME/.local/share/Steam}
builds=$("$here/proton.sh" "$real" "$proton") || fail "-p names another Proton build"
proton=${builds%%$'\n'*} runtime=${builds#*$'\n'}

# The game's executable: the one named like its install folder, else the only one at the
# shallowest depth that is not an installer, a crash reporter or a tool.
if [ -z "$exe" ]; then
  norm() { tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9\n'; }
  want=$(basename "$installed" | norm)
  candidates=$(cd "$game" && find . -maxdepth 4 -iname '*.exe' -printf '%d %P\n' |
    grep -viE 'crash|unins|setup|redist|dotnet|directx|easyanticheat|battleye' | sort -n)
  exe=$(while read -r _ path; do [ "$(basename "$path" .exe | norm)" = "$want" ] && echo "$path"; done <<< "$candidates" | head -1)
  if [ -z "$exe" ]; then
    top=$(awk 'NR == 1 { d = $1 } $1 == d { sub(/^[0-9]+ /, ""); print }' <<< "$candidates")
    [ "$(grep -c . <<< "$top")" = 1 ] || fail "cannot tell the executable; pass -e with one of: $(cut -d' ' -f2- <<< "$candidates" | tr '\n' ',')"
    exe=$top
  fi
fi
[ -f "$game/$exe" ] || fail "no executable $game/$exe"

profile=$prefix/pfx/drive_c/users/steamuser
if [ -e "$prefix" ]; then
  echo "reusing $prefix as it is"
else
  # Built under another name and moved into place once its copies are done, so that a run that
  # fails leaves nothing the next one would reuse.
  mkdir -p "$scratch"
  building=$(mktemp -d "$scratch/.$appid.XXXXXX")
  trap 'rm -rf -- "$building"' EXIT
  mkdir -p "$building/pfx/drive_c/users/steamuser"
  for folder in "${copies[@]}"; do
    [ -e "$real/pfx/drive_c/users/steamuser/$folder" ] || fail "nothing at $folder in the real profile folder"
    to=$building/pfx/drive_c/users/steamuser/$folder
    mkdir -p "$(dirname "$to")"
    cp -a "$real/pfx/drive_c/users/steamuser/$folder" "$to"
    [ -z "$(find "$to" -type l -print -quit)" ] ||
      fail "$folder holds a symbolic link, which could lead the game out of its copy into the owner's folders"
    echo "copied $folder"
  done
  mv -T "$building" "$prefix"
  trap - EXIT
fi

# The runtime's container shows the game every Steam library, the real prefix and the real install
# folder read-only, and only SCRATCH and the copy read-write. Pressure-vessel makes writable the
# folder it starts in, STEAM_COMPAT_INSTALL_PATH and STEAM_COMPAT_LIBRARY_PATHS, so it starts in the
# prefix and enters the game's folder inside the container, and the install path is set only for a
# copy. Proton reads the library paths only for a game drive, which games do not need.
read_only=$(IFS=:; echo "${libraries[*]/%//steamapps}:$real:$installed") writable=$scratch${copy:+:$game}
export GBSP_INSTALL=$game SteamAppId=$appid SteamGameId=$appid STEAM_COMPAT_DATA_PATH=$prefix \
  STEAM_COMPAT_CLIENT_INSTALL_PATH=$steam STEAM_COMPAT_TOOL_PATHS=$proton:$runtime \
  STEAM_COMPAT_SHADER_PATH=$prefix/shadercache \
  PRESSURE_VESSEL_FILESYSTEMS_RO=$read_only PRESSURE_VESSEL_FILESYSTEMS_RW=$writable \
  DXVK_STATE_CACHE_PATH=$prefix/shadercache VKD3D_SHADER_CACHE_PATH=$prefix/shadercache
[ -n "$copy" ] && export STEAM_COMPAT_INSTALL_PATH=$game
mkdir -p "$prefix/shadercache"
cd "$prefix"
# steam-run because on NixOS even Proton's own script wants a python3 the system does not have.
run=(steam-run "$runtime/_v2-entry-point" --verb=waitforexitandrun --
  env -C "$(dirname "$game/$exe")" "$proton/proton" waitforexitandrun "$game/$exe" "$@")
# setsid, so that the game outlives this script and the shell that ran it. The cap ends a game
# left running, so that its screen lock goes stale.
setsid timeout 7200 "${run[@]}" > "$prefix/launch.log" 2>&1 < /dev/null &
launched=$!
echo "started $exe with $(basename "$proton"); log in $prefix/launch.log"

# A new prefix is set up on the first launch, which can take a few minutes.
for _ in $(seq 150); do
  hyprctl clients -j | jq -e --arg c "steam_app_$appid" 'any(.[]; .class == $c)' > /dev/null && {
    echo "window open; the throwaway profile folder is"; echo "$profile"; exit 0; }
  kill -0 "$launched" 2> /dev/null || fail "the game exited before opening a window; see $prefix/launch.log"
  timeout 2 tail -f /dev/null || true
done
fail "no window after five minutes; see $prefix/launch.log, and close.sh $appid before trying again"
