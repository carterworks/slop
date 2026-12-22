---
name: mc-server-smoke
description: Build and run the pinned Minecraft Fabric server locally, then verify a real bot connection with pnpm smoke. Use when a change touches the sandbox, run manager, mineflayer runtime or plugin and needs a live server; when pnpm smoke must pass; when a bot will not spawn or the harness reports ECONNREFUSED on 25565.
---

# Local Minecraft server smoke

`pnpm test` already runs the whole agent loop against a mock model, so only do
this when the proof needs a real socket and a real mineflayer connection.

## 1. Build (background)

```console
$ nix build .#default --no-link --print-out-paths
```

Run it as a background command; a cold build takes minutes. The store path
contains `bin/minecraft-fabric-server`.

## 2. Start it in a throwaway directory

Never start the server in the repo: it writes `world/`, `logs/`, `eula.txt`
and `server.properties` next to the source.

```console
$ SERVER=$(nix build .#default --no-link --print-out-paths)
$ mkdir -p /tmp/opencode/mcserver && cd /tmp/opencode/mcserver
$ printf 'eula=true\nonline-mode=false\nserver-port=25565\nmax-players=20\nspawn-protection=0\n' > server.properties
$ "$SERVER/bin/minecraft-fabric-server" -Xmx2G > server.log 2>&1 &
$ echo $! > server.pid
```

Keep `-Xmx` within what the host can spare (the box has ~15 GiB and no JVM by
default). Bots authenticate offline, so `online-mode=false` is required.

## 3. Wait for readiness, do not sleep-and-hope

```console
$ for i in $(seq 1 60); do grep -q 'Done (' server.log && break; sleep 2; done
$ tail -20 server.log
```

First start extracts ~62 MB of libraries; later starts take seconds.
`Done (…)! For help, type "help"` means the port is accepting connections.

## 4. Verify

```console
$ cd /home/carter/Projects/code/slop/minecraft-for-robots
$ pnpm smoke
```

It prepares a sandbox, spawns one bot through the run manager, asserts a
`bot.spawn` event in the transcript, and checks that paths outside the
workspace are rejected. For an end-to-end goal, background
`pnpm start -- --timeout 5 "say hello in chat"`.

## 5. Tear down

```console
$ kill "$(cat server.pid)" && rm server.pid
$ ss -ltn 'sport = :25565'
```

Only kill the server you started. If port 25565 was already bound, the user's
server is running: reuse it, or pass `--port` / `MC_PORT` and leave theirs alone.

## Failure modes

| Symptom | Cause and fix |
| --- | --- |
| `ECONNREFUSED 25565` | the server exited; read `server.log` before retrying |
| `UnsupportedClassVersionError … class file version 69.0` | wrong JRE; do not override `jrePackage`, the flake pins `jdk25_headless` |
| world is void, player at `y=-60` | `level-type=minecraft\:flat`; leave `level-type` at the default `normal` |
| `pnpm start` exits immediately with "cannot reach Minecraft server" | the TCP precheck ran before the server was up; wait for `Done (` |
| bots connect then time out | `max-players` / `spawn-protection` not applied; confirm `server.properties` in the server's cwd |
