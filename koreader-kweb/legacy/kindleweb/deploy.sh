#!/bin/sh
# Deploy the web UI to a Kindle over SSH (dropbear on :2222).
set -e
HOST=${HOST:-192.168.4.56}
PORT=${PORT:-2222}
SRC=$(cd "$(dirname "$0")" && pwd)

echo "-> copying to $HOST:$PORT"
ssh -p "$PORT" root@"$HOST" 'mkdir -p /mnt/us/kindleweb /mnt/us/extensions/kindleweb'
scp -P "$PORT" "$SRC/kindleweb-arm" root@"$HOST":/mnt/us/kindleweb/kindleweb
scp -P "$PORT" "$SRC/start.sh" "$SRC/stop.sh" root@"$HOST":/mnt/us/kindleweb/
scp -P "$PORT" "$SRC/menu.json" root@"$HOST":/mnt/us/extensions/kindleweb/menu.json
ssh -p "$PORT" root@"$HOST" 'chmod +x /mnt/us/kindleweb/kindleweb /mnt/us/kindleweb/*.sh 2>/dev/null || true'
ssh -p "$PORT" root@"$HOST" '/mnt/us/kindleweb/start.sh'
