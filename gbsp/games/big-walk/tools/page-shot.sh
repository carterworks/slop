#!/usr/bin/env bash
# usage: page-shot.sh OUT.png [QUERY] -- screenshot the Big Walk client at a phone size. To see the
# working copy, run the hub with `-client big-walk=games/big-walk/client`.
set -eu
# Not --virtual-time-budget: the events stream never goes quiet while the game runs, so virtual
# time never runs out and chromium never exits. --timeout only caps the wait; the shot is taken at
# page load, often before every map tile has drawn.
chromium --headless --disable-gpu --hide-scrollbars --force-device-scale-factor=2 --window-size=412,860 \
  --timeout=8000 --screenshot="$1" "http://localhost:8787/big-walk/${2:-}" > /dev/null 2>&1
echo "$1"
