#!/usr/bin/env bash
# usage: GBSP_SCREEN_TOKEN=TOKEN launch.sh [SECONDS] -- starts Big Walk under Proton without Steam,
# on the owner's real profile folder and with BepInEx loaded, and ends it after SECONDS (default
# 180). It finds the game, the prefix Steam runs it in and the Proton build that last ran it from
# Steam's records; GameDir names another install folder and PROTON another Proton build. Needs the
# screen lock for app 1478500 (tools/game/screen-lock.sh).
set -eu
[ $# -le 1 ] && [[ ${1:-180} =~ ^[0-9]+$ ]] || { sed -n '2,7p' "$0" >&2; exit 2; }
game_tools=$(dirname "$(realpath "$0")")/../../../tools/game
game=${GameDir:-$("$game_tools/app.sh" 1478500)}
prefix=$("$game_tools/app.sh" -p 1478500)
builds=$("$game_tools/proton.sh" "$prefix" "${PROTON:-}")
proton=${builds%%$'\n'*} runtime=${builds#*$'\n'}
library=${prefix%/steamapps/compatdata/*}
"$game_tools/screen-lock.sh" renew 1478500 || exit 1
# The game would inherit the token, and any agent can read a process's environment.
unset GBSP_SCREEN_TOKEN
cd "$game"
export PRESSURE_VESSEL_FILESYSTEMS_RW="$library:$PWD" STEAM_COMPAT_INSTALL_PATH="$PWD" STEAM_COMPAT_TOOL_PATHS="$proton:$runtime" STEAM_COMPAT_LIBRARY_PATHS="$library/steamapps" STEAM_COMPAT_DATA_PATH="$prefix" STEAM_COMPAT_CLIENT_INSTALL_PATH="${STEAM_DIR:-$HOME/.local/share/Steam}" SteamAppId=1478500 SteamGameId=1478500 WINEDLLOVERRIDES="winhttp=n,b"
timeout "${1:-180}" steam-run "$runtime/_v2-entry-point" --verb=waitforexitandrun -- "$proton/proton" waitforexitandrun "$PWD/Big Walk.exe"
