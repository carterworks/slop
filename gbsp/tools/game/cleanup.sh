#!/usr/bin/env bash
# usage: cleanup.sh WHO -- deletes ~/.cache/gbsp-drive/WHO, the scratch folder that holds WHO's
# throwaway prefixes and copies, and nothing else. It follows no link, and refuses while a process
# runs from that folder.
set -eu
fail() { echo "$*" >&2; exit 1; }
[ $# = 1 ] || { sed -n '2,4p' "$0" >&2; exit 2; }
[[ $1 =~ ^[A-Za-z0-9_][A-Za-z0-9._-]*$ ]] ||
  fail "WHO is a plain name, such as your branch: letters, digits, '.', '_' and '-', starting with a letter, digit or '_'"
[[ ${HOME:-} == /?* ]] || fail "HOME is not set to a folder"
drive=$(realpath -m "$HOME/.cache/gbsp-drive")
[ "$drive" = "$(realpath -m "$HOME/.cache")/gbsp-drive" ] || fail "$HOME/.cache/gbsp-drive is a link; stop and tell the owner"
folder=$drive/$1
[ -L "$folder" ] && fail "$folder is a link; stop and tell the owner"
[ -e "$folder" ] || { echo "nothing to clean up at $folder"; exit 0; }
[ -d "$folder" ] || fail "$folder is not a folder"

uses() {
  local cwd env value
  cwd=$(readlink "/proc/$1/cwd" 2> /dev/null) && [[ $cwd/ == "$folder"/* ]] && return 0
  env=$(tr '\0' '\n' 2> /dev/null < "/proc/$1/environ") || return 1
  while IFS= read -r value; do
    [[ $value/ == "$folder"/* ]] && return 0
  done < <(sed -n 's/^\(STEAM_COMPAT_DATA_PATH\|GBSP_INSTALL\|WINEPREFIX\)=//p' <<< "$env")
  return 1
}
busy=()
while read -r pid; do
  [ "$pid" != $$ ] && uses "$pid" && busy+=("$pid")
done < <(find /proc -maxdepth 1 -user "$(id -u)" -name '[0-9]*' -printf '%f\n')
if [ ${#busy[@]} -gt 0 ]; then
  echo "these run from $folder; close the game with close.sh first:" >&2
  ps -o pid=,args= -p "$(IFS=,; echo "${busy[*]}")" >&2
  exit 1
fi
rm -rf --one-file-system -- "$folder"
echo "deleted $folder"
