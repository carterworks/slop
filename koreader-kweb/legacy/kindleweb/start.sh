#!/bin/sh
# Launches the Kindle web UI. Run from KUAL or KOReader's terminal.
DIR=/mnt/us/kindleweb
PIDFILE=$DIR/kindleweb.pid
LOG=/var/tmp/kindleweb.log

if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
	echo "already running: $(cat "$PIDFILE")"
	exit 0
fi

nohup "$DIR/kindleweb" -root /mnt/us/documents -addr :8080 >>"$LOG" 2>&1 &
echo $! >"$PIDFILE"
sleep 1
if kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
	IP=$(lipc-get-prop com.lab126.wifid cmState >/dev/null 2>&1; ip -4 addr show wlan0 2>/dev/null | grep -o 'inet [0-9.]*' | cut -d' ' -f2)
	echo "running on http://${IP:-<kindle-ip>}:8080"
else
	echo "failed to start, see $LOG"
	tail -5 "$LOG"
fi
