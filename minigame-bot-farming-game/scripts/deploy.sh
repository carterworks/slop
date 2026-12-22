#!/usr/bin/env bash
# The game is a static client-side app: build it, serve the files with a tiny static server (systemd
# user service), and expose that port on the tailnet. Proxying a port needs no root, unlike serving a path.
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${FARM_PORT:-8787}"
TS_PORT="${FARM_TS_PORT:-8443}"
UNIT="click-farm.service"
STATE="${XDG_STATE_HOME:-$HOME/.local/state}/click-farm"

pnpm install --frozen-lockfile
pnpm build

# Serve a stable copy so a later local build never half-replaces what players are loading.
mkdir -p "$STATE/site"
rsync -a --delete packages/web/dist/ "$STATE/site/"
# The out-link is a GC root, so the server binary the unit points at survives garbage collection.
SERVER="$(nix build .#static-server --out-link "$STATE/static-server" --print-out-paths)/bin/static-web-server"

mkdir -p "$HOME/.config/systemd/user"
cat > "$HOME/.config/systemd/user/$UNIT" <<UNIT
[Unit]
Description=Click Farm static site
After=network-online.target

[Service]
ExecStart=$SERVER --host 127.0.0.1 --port $PORT --root $STATE/site --compression true --cache-control-headers true --health true --log-level warn
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
UNIT

systemctl --user daemon-reload
systemctl --user enable "$UNIT" >/dev/null
systemctl --user restart "$UNIT"
for _ in $(seq 1 40); do curl -fsS -o /dev/null "http://127.0.0.1:$PORT/" 2>/dev/null && break; sleep 0.25; done
curl -fsS "http://127.0.0.1:$PORT/" | grep -qi "<html" || { journalctl --user -u "$UNIT" -n 30 --no-pager; exit 1; }

tailscale serve --bg --https="$TS_PORT" "http://127.0.0.1:$PORT" >/dev/null
HOST="$(tailscale status --self --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).Self.DNSName.replace(/\.$/,"")))')"
curl -fsS "https://$HOST:$TS_PORT/" | grep -qi "<html" || { echo "tailnet check failed"; exit 1; }
echo "Click Farm is live at https://$HOST:$TS_PORT"
