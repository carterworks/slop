#!/bin/sh
PIDFILE=/mnt/us/kindleweb/kindleweb.pid
if [ -f "$PIDFILE" ]; then
	kill "$(cat "$PIDFILE")" 2>/dev/null
	rm -f "$PIDFILE"
	echo "stopped"
else
	pkill -f '/mnt/us/kindleweb/kindleweb' 2>/dev/null
	echo "not running"
fi
