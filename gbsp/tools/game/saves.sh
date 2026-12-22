#!/usr/bin/env bash
# usage: saves.sh record DIR LISTING  -- writes the path, size and modification time of everything
#                                       under DIR to LISTING, which must be outside DIR
#        saves.sh compare DIR LISTING -- prints what changed under DIR since LISTING was written,
#                                       exiting 1 if anything did
# Run record before a game starts and compare after it is closed, to show the owner's saves were
# not touched. It only reads DIR.
set -eu
[ $# = 3 ] && [ -d "$2" ] || { sed -n '2,6p' "$0" >&2; exit 2; }
dir=$(realpath "$2")
case "$(realpath -m "$3")/" in "$dir"/*) echo "LISTING must be outside DIR" >&2; exit 2 ;; esac
list() { find "$dir" -mindepth 1 -printf '%y %P\t%s bytes\t%TY-%Tm-%Td %TT\n' | LC_ALL=C sort; }

case $1 in
  record) list > "$3"; echo "recorded $(wc -l < "$3") entries under $dir" ;;
  compare)
    if diff --old-line-format='was: %L' --new-line-format='now: %L' --unchanged-line-format= "$3" <(list); then
      echo "unchanged: all $(wc -l < "$3") entries under $dir"
    else
      echo "CHANGED: the lines above differ from the record of $dir"; exit 1
    fi ;;
  *) sed -n '2,6p' "$0" >&2; exit 2 ;;
esac
