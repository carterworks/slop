#!/bin/sh
# RSS benchmark for the plugin. Runs a production (no dev-reload) KOReader
# against a synthetic library, then measures the operations the web UI performs.
#
#   nix develop -c ./dev/mem.sh              # 300 books, local harness on :8080
#   BOOKS=100 nix develop -c ./dev/mem.sh
#   BASE=http://192.168.4.56:8080 ./dev/mem.sh   # a running Kindle (no peaks)
#
# The synthetic library and cover cache live in /tmp/kweb-mem and are reused
# between runs; the dev harness library is never touched.
set -eu

SRC=$(cd "$(dirname "$0")/.." && pwd)
KO="${KOREADER_DIR:-/tmp/ko/lib/koreader-2026.03}"
HOME_DIR="${KWEB_HOME:-/tmp/kohome}"
BENCH="${KWEB_BENCH:-/tmp/kweb-mem}"
BOOKS="${BOOKS:-300}"
PORT=8080
BASE="${BASE:-http://127.0.0.1:$PORT}"

if [ "${BASE#http://127.0.0.1}" = "$BASE" ] && [ "${BASE#http://localhost}" = "$BASE" ]; then
    echo "remote: $BASE (rss/lua from /api/status, no peaks)" >&2
    BASE="$BASE" node "$SRC/dev/mem.mjs"
    exit 0
fi

if [ ! -d "$KO" ]; then
    echo "no KOReader at $KO — set KOREADER_DIR" >&2
    exit 1
fi
if [ ! -d "$KO/plugins/kweb.koplugin" ]; then
    ln -sfn "$SRC/kweb.koplugin" "$KO/plugins/kweb.koplugin"
fi

mkdir -p "$BENCH/library"
# Every run extracts the covers again: that is the cold path a fresh install
# takes, and it is the memory-heaviest thing the library ever does.
rm -rf "$BENCH/cache"
mkdir -p "$BENCH/cache"
rm -f "$BENCH/library/mem-bench.txt" "$BENCH/library/mem-bench-2.txt"
node "$SRC/dev/mem.mjs" --prepare --books "$BOOKS" --library "$BENCH/library"

# Dev-reload re-requires every module per request and inflates both CPU and
# heap churn; a memory baseline has to run the shipping path.
DEV_MARKER="$SRC/kweb.koplugin/dev"
DEV_MOVED=""
if [ -e "$DEV_MARKER" ]; then
    mv "$DEV_MARKER" "$BENCH/dev.marker"
    DEV_MOVED=1
fi

cleanup() {
    pkill -f "[r]eader\.lua" 2>/dev/null || true
    rm -f "$BENCH/library/mem-bench.txt" "$BENCH/library/mem-bench-2.txt"
    if [ -n "$DEV_MOVED" ]; then mv "$BENCH/dev.marker" "$DEV_MARKER"; fi
}
trap cleanup EXIT INT TERM

pkill -f "[r]eader\.lua" 2>/dev/null || true
sleep 1

cd "$KO"
setsid env \
    HOME="$HOME_DIR" \
    XDG_CONFIG_HOME="$HOME_DIR/.config" \
    XDG_DATA_HOME="$HOME_DIR/.local/share" \
    KWEB_LIBRARY="$BENCH/library" \
    KWEB_CACHE="$BENCH/cache" \
    xvfb-run -a ./koreader.sh > "$BENCH/koreader.log" 2>&1 &

# Wait on the page, not /api/status: a status request would run the first
# library scan before the benchmark can measure it.
for _ in $(seq 1 60); do
    if curl -sf -m 1 "$BASE/" > /dev/null 2>&1; then break; fi
    sleep 1
done
sleep 2

PID=$(pgrep -f "[r]eader\.lua" | head -1 || true)
if [ -z "$PID" ]; then
    echo "did not come up; see $BENCH/koreader.log" >&2
    tail -20 "$BENCH/koreader.log" >&2
    exit 1
fi

BASE="$BASE" PID="$PID" node "$SRC/dev/mem.mjs"
