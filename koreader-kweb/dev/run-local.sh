#!/bin/sh
# Runs KOReader locally (x86_64, same version as the Kindle) with this plugin
# linked in and hot reload enabled, so changes can be exercised without a
# device round trip.
#
#   dev/run-local.sh            start (headless, on :8080)
#   dev/run-local.sh stop       stop it
#
# Expects a KOReader build at $KOREADER_DIR (see dev/README.md).
set -eu

SRC=$(cd "$(dirname "$0")/.." && pwd)
KO="${KOREADER_DIR:-/tmp/ko/lib/koreader}"
HOME_DIR="${KWEB_HOME:-/tmp/kohome}"
PORT="${KWEB_PORT:-8080}"
export KWEB_DEV=1
export KWEB_LIBRARY="${KWEB_LIBRARY:-$HOME_DIR/documents}"
export KWEB_CACHE="$HOME_DIR/.cache/kweb-covers"
export KWEB_PORT="$PORT"

if [ "${1:-start}" = "stop" ]; then
    pkill -f "[r]eader\.lua" 2>/dev/null || true
    echo "stopped"
    exit 0
fi

if [ ! -d "$KO" ]; then
    echo "no KOReader at $KO — set KOREADER_DIR" >&2
    exit 1
fi

ln -sfn "$SRC/kweb.koplugin" "$KO/plugins/kweb.koplugin"
mkdir -p "$HOME_DIR/.config/koreader/plugins" "$HOME_DIR/documents"

pkill -f "[r]eader\.lua" 2>/dev/null || true
sleep 0.5

cd "$KO"
setsid env \
    HOME="$HOME_DIR" \
    XDG_CONFIG_HOME="$HOME_DIR/.config" \
    XDG_DATA_HOME="$HOME_DIR/.local/share" \
    KWEB_DEV="$KWEB_DEV" KWEB_LIBRARY="$KWEB_LIBRARY" KWEB_CACHE="$KWEB_CACHE" \
    xvfb-run -a ./koreader.sh ${KWEB_OPEN:-} > "$HOME_DIR/koreader.log" 2>&1 &

for _ in $(seq 1 40); do
    if curl -sf -m 1 "http://127.0.0.1:$PORT/api/status" > /dev/null 2>&1; then
        echo "up: http://127.0.0.1:$PORT  (library: $KWEB_LIBRARY)"
        exit 0
    fi
    sleep 1
done

echo "did not come up; see $HOME_DIR/koreader.log" >&2
tail -20 "$HOME_DIR/koreader.log" >&2
exit 1
