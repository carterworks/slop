# minecraft-for-robots

A Nix flake for a **Minecraft 26.1** Fabric server (loader 0.20.1, Java 25) that
snapshots its world to ZFS every 30 seconds.

It also ships an LLM fleet harness: a sandboxed coding agent writes Node.js
scripts that connect mineflayer bots to a real server, runs them, reads the
transcript, and iterates. The agent itself has no shell and no direct world
access.

Every run ends with a one-screen summary and `stats.json`. With `--map` it also
renders an isometric frame and a short video with a goal card and a stats card;
the server records the same view every snapshot interval and encodes the history
into a timelapse.

## Fleet harness

```console
$ pnpm install
$ pnpm start -- "Gather 64 oak logs and build a 5x5 shelter"
```

The agent gets a temporary workspace and exactly these tools:

| Tool | Purpose |
| --- | --- |
| `fleet_read_file` / `fleet_write_file` / `fleet_list_files` | edit scripts and read docs inside the workspace |
| `fleet_run_script` / `fleet_stop_script` | start and stop bot scripts in the background |
| `fleet_list_runs` | list script runs |
| `fleet_read_transcript` | read bot chat, lifecycle events, and script stdout/stderr |

It cannot run a shell, browse the web, spawn subagents, or read outside the
workspace. The bot scripts are where mineflayer lives; the harness pins
`mineflayer`, `mineflayer-pathfinder`, `mineflayer-collectblock`,
`mineflayer-tool`, and `mineflayer-pvp` into a read-only runtime on first use.

### Models

The harness uses the OpenCode **v2 SDK** (`@opencode/sdk`) with an embedded
OpenCode host. It does not use the v1 SDK, the v2 client for the agent, or MCP.

When it runs inside an `opencode2`/T3 environment, it discovers the running
server automatically (via `OPENCODE_SERVER_URL`, or by scanning `opencode2 serve`
processes), authenticates with `OPENCODE_PASSWORD`, and imports the existing
providers, model catalog, and active credentials into the in-process host. It
prefers the current session's model (`OPENCODE_SESSION_ID`) and falls back to the
most recent model in `~/.local/state/opencode/model.json`, then the server
default. The v2 client is used only for this discovery bridge; the agent host is
still `@opencode/sdk`.

```console
$ pnpm start -- --list-models
$ pnpm start -- --model opencode-go/deepseek-v4.1-flash "dig a 3x3 pit"
```

`--model` takes `provider/model`, optionally with `#variant`, and always overrides
the discovered default. `OPENCODE_MODEL` is the environment fallback. Set
`OPENCODE_SERVER_URL` to point at a specific opencode2 server and skip process
discovery. If no existing environment is available, the host falls back to its
built-in providers; free models may be rate-limited.

### Run statistics

When a run finishes, `pnpm start` prints and saves:

- wall-clock time for the whole run, and the agent-only time;
- token totals: fresh input, cache read, cache write, output and reasoning;
- the model, its per-million price table, and both the SDK cost and a cost
  computed from that table;
- distinct bot usernames that actually spawned, plus the total spawn count;
- the `RESULT:` outcome from the agent's report.

```console
$ pnpm start -- "Gather 64 oak logs and build a 5x5 shelter"
...
result: SUCCESS
wallclock: 6m 14s
agent: 5m 51s
tokens: 10,166,993 total (input 144,217 fresh + 9,988,864 cache read + 0 cache write; output 33,912, reasoning 31,925)
pricing: $0.15/M in, $0.6/M out, $0.003/M cache read, $0/M cache write
cost: 0.000000 sdk, 0.071946 computed
bots: 3 (bot_builder, bot_miner, bot_runner) over 4 spawn(s)
```

The same numbers land in `runs/<run>/stats.json`, together with the model and
its full price table (`pricing`, one entry per context tier). The host reports
`input` as the fresh (non-cached) prompt portion, with cache read and cache
write alongside it, so the bill is reconstructable as
`(input × inputRate + cacheRead × cacheReadRate + cacheWrite × cacheWriteRate
+ output × outputRate) / 1e6`, with every rate per million tokens. `total` is
`input + cacheRead + cacheWrite + output`; reasoning is a subset of output.
There is no separate cached-output metric. `cost` is the SDK's value and
`computedCost` is the same calculation from the price table, which is useful
when a provider reports zero cost.

The run video closes with a `RESULT:` card showing the outcome, wall-clock time,
input, cache read, cache write, output, bot count, computed cost and model. Bots
are counted from the `bot.spawn` events the helper writes to the transcripts, so
a script that never connects does not inflate the count.

### Map frames

Pass `--map` (or set `MC_MAP_DIR`) to render a final isometric frame of the world
when the run ends, on success **and** on failure, timeout, or Ctrl-C:

```console
$ pnpm start -- --map /var/lib/minecraft "Build a lighthouse"
$ pnpm start -- --map /var/lib/minecraft --video-speed 20 "Build a lighthouse"
...
map: /home/me/minecraft-for-robots/runs/2026-10-30T21-58-41Z-build-a-lighthouse/map/final.png
video: /home/me/minecraft-for-robots/runs/2026-10-30T21-58-41Z-build-a-lighthouse/map.mp4
```

`--map` takes a server data directory, a world directory, or a directory of
`mc-*` ZFS snapshots. When the data directory has snapshots, the newest
`mc-*` one is used, so the frame is consistent rather than half-written while
the server runs. The frame uses the same renderer as the server-side recorder
below; its path is also written to `stats.json`.

The run video is `map.mp4` next to `stats.json`: a 3 second goal card in the
Minecraft-style pixel font, the map frames recorded during the run, the final
frame, then a 4 second card with the outcome, wall-clock time, token count and
bot count. Positions are tweened between snapshots — each interval draws over
the actor-free terrain layer recorded with its snapshot (`frame --terrain`
writes `terrain/<name>.png`, falling back to a render of the snapshot world
when there is none) and interpolates every bot along its path — so the world
changes as the bots build and the marker moves instead of teleporting.
Throughout the map section the ball, its bots and name tags float up and down
by up to 2.2% of the frame on a slow, never-repeating drift timed in video
seconds, its shadow shrinking and fading as it rises, while the clouds drift
slowly right to left behind it (coming to rest where the final frame draws
them) and every panel holds still; the server timelapse below does not bob.
`--video-speed` (or `MC_VIDEO_SPEED`) sets how much
faster the map section plays, for example `--video-speed 20`; the frame rate is
raised with the speed so each snapshot still gets at least three interpolated
positions. The goal and stats cards stay 3 and 4 seconds.

Point `--map-frames` (or `MC_MAP_FRAMES`) at the server's frame directory to
include its snapshots; when omitted, the harness also looks for a sibling
`<dataDir>-map/frames`, which matches the Nix default
`/var/lib/minecraft` → `/var/lib/minecraft-map/frames`. Without it, the video
is the final frame between the two cards.

The tweened map section also replays the run's transcripts, using each event's
`ts` interpolated to the frame time. A chat feed in the bottom-left corner
shows the last chat, whisper, death and kick lines before that frame with
timestamps relative to the first event; deaths and kicks are red. An
`ADVANCEMENT MADE!` toasts sit top-right for a few seconds of video after every
achievement: vanilla advancement announcements from the server, `log({ type:
"achievement", title })`, and milestones derived from the scripts' `craft`,
`inv`, `mined` and `furnace-taken` events. Toasts stack newest-first, up to
four, slide in from the right while fading in, push the rest of the stack down
and each fades out before its own window ends. A compact ladder under the HUD
tracks logs, crafting table, wooden, stone and iron pickaxe and the iron ingot,
and each step raises its own toast. Nothing from a later timestamp is ever
drawn. Durations are stretched so the feed and toast stay on screen when
`--video-speed` compresses the run.

The overlay belongs to the per-run video only; the rolling server timelapse
stays a straight 30 second timelapse. Print what a run's overlay will show:

```console
$ node tools/map.mjs timeline --transcripts runs/<run>/transcripts
```

To tween an arbitrary window by hand, compose the frames directly:

```console
$ node tools/map.mjs compose --frames /var/lib/minecraft-map/frames \
    --since 2026-10-30T20:00:00Z --out /tmp/run.mp4 --speed 10 \
    --transcripts runs/<run>/transcripts
```

### What a run looks like

```text
runs/2026-10-30T21-58-41Z-say-hello-to-the-server/
  workspace/        agent-writable scripts, fleet.mjs, docs/
  transcripts/      one JSONL transcript per script run
  result.md         the agent's final report
  stats.json        wallclock, token breakdown, pricing, bots, outcome, paths
  map/final.png     isometric frame of the world at the end of the run
  map.mp4           goal card + overlaid run frames + stats card
  transcript.md     the agent conversation
  messages.json     raw SDK messages
  run.json          goal, model, paths
```

Runs stay on disk: the default is `runs/` in the repo (gitignored, resolved
from the checkout rather than the shell's directory), and `--runs <dir>` moves
the tree somewhere else. A `--runs` path inside the system temp directory is
rejected, because artifacts there are deleted on reboot and a run is only
useful if it can still be inspected later. For an e2e batch, keep the server,
world and map frames in `/tmp` and put `--runs` in the repo.

The workspace starts with `docs/FLEET.md`, the mineflayer API docs and
examples, and a `fleet.mjs` helper. The helper reads the server address from the
environment, loads pathfinder/collectblock/tool/pvp, logs every bot's chat and
lifecycle events, and enforces the per-script bot cap.

Scripts run under Node's permission model: writes are limited to the workspace
and temporary areas, child processes and workers are disabled, and
`symlink`/`link` creation is blocked. The runtime `node_modules` is read-only.
This is a process-level sandbox, not a hardened VM; do not run it on a host
where untrusted code could do real damage.

### Server prerequisites

Bots authenticate offline by default:

```properties
online-mode=false
max-players=20
spawn-protection=0
```

Set `--auth microsoft` to use Microsoft accounts instead (each bot name must be a
valid account, so this is mainly useful for a single bot). `--host`, `--port`,
`--version`, `--prefix`, `--max-bots`, `--timeout`, and `--runs` are also
available; see `pnpm start -- --help`.

The Nix server below is a convenient local target:

```console
$ nix run .
```

### Tests

```console
$ pnpm test              # map/stats render test, then the full agent loop against a local mock model
$ pnpm test:recording    # map frames, video encode, snapshot lookup and stats only
$ pnpm smoke             # real bot spawn and transcript, requires 127.0.0.1:25565
```

`pnpm test` builds a small synthetic anvil world, renders a frame, decodes the
PNG back, encodes a video, checks snapshot selection and stats, then starts a
small OpenAI-compatible mock provider, lets the fleet agent call
`fleet_list_files`, and checks that the final report is collected. It exercises
the v2 host, agent config, tool filtering, sandbox, transcript and result
pipeline without calling an external model.

`pnpm test:recording` also parses a synthetic transcript (chat, a death, an
advancement and a craft), asserts the derived milestones and that events after
a frame's timestamp are hidden, and decodes overlay PNGs to check the chat
panel, the red death line and the achievement toast appear and expire.

`pnpm smoke` prepares a sandbox, spawns one bot through the real run manager,
checks the transcript for `bot.spawn`, and verifies that file paths outside the
workspace are rejected.

---

## Server flake

The server is a **Minecraft 26.1** Fabric server (loader 0.20.1, Java 25) that
snapshots its world to ZFS every 30 seconds.

Every jar the server loads is pinned in the Nix store. The usual
`fabric-server-launch.jar` downloads libraries from Maven on first start; this
launcher passes the pinned classpath straight to Fabric's `KnotServer`, so
building is the only step that touches the network.

## Usage

```nix
{
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    minecraft-for-robots.url = "github:you/minecraft-for-robots";
  };

  outputs =
    { nixpkgs, minecraft-for-robots, ... }:
    {
      nixosConfigurations.robots = nixpkgs.lib.nixosSystem {
        system = "x86_64-linux";
        modules = [
          minecraft-for-robots.nixosModules.default
          {
            services.minecraft-fabric = {
              enable = true;
              eula = true; # https://www.minecraft.net/en-us/eula
              backups.dataset = "zroot/data/minecraft";
              serverProperties = {
                motd = "robots only";
                difficulty = "hard";
              };
            };
          }
        ];
      };
    };
}
```

The world lives on its own dataset, created once:

```console
# zfs create -o mountpoint=/var/lib/minecraft zroot/data/minecraft
```

`nixos-rebuild switch` then starts `minecraft-fabric.service` and snapshots it.
Server console output goes to the journal:

```console
$ journalctl -u minecraft-fabric -f
```

## Backups

`minecraft-snapshot.timer` runs every 30 seconds and creates
`<dataset>@mc-<UTC timestamp>`. ZFS snapshots are copy-on-write, so each one
costs only the blocks that changed since the previous snapshot — the 30 second
interval is cheap.

`minecraft-snapshot-prune.timer` runs every 5 minutes and destroys the oldest
`@mc-*` snapshots until at most `keepSeconds / intervalSeconds` remain (24 hours
of snapshots by default, i.e. 2880). Snapshots not matching `@mc-*` are never
touched.

```console
# zfs list -t snapshot zroot/data/minecraft
# systemctl list-timers 'minecraft-*'
```

### backup-manager

`./backup-manager` wraps the common operations and uses the same `@mc-*` names,
so snapshots it makes are pruned by the timer too:

```console
$ ./backup-manager snapshot create
zroot/data/minecraft@mc-20261030T203905Z
$ ./backup-manager snapshot list
$ ./backup-manager snapshot restore mc-20261030T142500Z
$ ./backup-manager snapshot delete mc-20261030T142500Z mc-20261030T142530Z
```

`restore` stops `minecraft-fabric`, rolls the dataset back (destroying newer
snapshots), and starts it again; `restore` and `delete` ask first unless `-y` is
given. The dataset defaults to `zroot/data/minecraft` (`-d`, or `MC_DATASET`)
and the unit to `minecraft-fabric` (`MC_SERVICE`).

### Recovering single files

Clone the snapshot instead, leaving the live world untouched:

```console
# zfs clone zroot/data/minecraft@mc-20261030T142500Z zroot/restore
# ls /zroot/restore/world
# zfs destroy zroot/restore
```

### Off the box

Snapshots protect against bad updates, griefing and corruption, but they sit on
the same pool. Ship them elsewhere incrementally:

```console
# zfs send -i zroot/data/minecraft@mc-20261030T142500Z zroot/data/minecraft@mc-20261030T142530Z | ssh backup zfs receive tank/minecraft
```

## Map recorder

With `services.minecraft-fabric.map` enabled (the default), every snapshot is
also one frame of an isometric map:

1. `save-all flush` runs over RCON before the snapshot, so player positions,
   health and inventories on disk are current;
2. the ZFS snapshot is taken as usual;
3. `tools/map.mjs` renders the newest snapshot to
   `/var/lib/minecraft-map/frames/<timestamp>.png` plus a `.json` sidecar with
   the day, weather, bounds and every player's position and `hidden` flag;
4. every five minutes the frames are encoded to
   `/var/lib/minecraft-map/latest.mp4` and frames older than `map.keepSeconds`
   are pruned.

Each frame shows a solid ball of the world as soft, toy-block colored isometric
cubes with gentle edge shading and translucent water, glass and ice, floating
over a sky of blocky clouds that shifts from day blue through golden hour to a
starry night,
with a pin and name tag for every online bot (one that logs out drops off the
map), weather, and a small HUD. The ball is
centered on the first bots that join (not the level spawn) and viewed from one
of four fixed isometric angles (NE, SE, SW or NW), picked once from the side
with the least terrain in the way and kept in `.bounds.json`. Its diameter
starts at `map.blocks` (128 by default) and grows only as the farthest online
bot travels away in 3D, so every marker stays inside 70% of the ball's radius,
up to `map.maxBlocks`. Past 192 blocks across, one cube stands in for each
n×n×n group of blocks, ungenerated chunks show as stone below y=63, and a bot
hidden behind blocks gets a hollow ring, with the tweened video reusing each
frame's `hidden` flag until the next. The run video also skips frames with no
online bot, so it opens on the action rather than the empty spawn area.

```console
# systemctl start minecraft-map-video
$ ffplay /var/lib/minecraft-map/latest.mp4
$ systemctl list-timers 'minecraft-map-*'
```

Frames live outside `dataDir` on purpose: inside the dataset every frame would
be captured by the next snapshot and grow the snapshot history. The recorder
needs ZFS snapshots and turns on RCON on `map.rconPort` (25575 by default) with
`map.rconPassword`; the port is not opened in the firewall. Disable the whole
thing with `services.minecraft-fabric.map.enable = false`.

Render a frame by hand, on any world, without a server:

```console
$ node tools/map.mjs frame --world path/to/world --out /tmp/frames --name demo
$ node tools/map.mjs video --frames /tmp/frames --out /tmp/map.mp4
```

The renderer has no npm dependencies: it reads anvil region files and player
data directly and needs only Node and ffmpeg.

## Mods

Declare them and they appear read-only in `mods/`, so a server restart always
runs exactly the declared set:

```nix
services.minecraft-fabric.mods = with pkgs; [ fabric-api ];
```

Leave `mods` empty to manage the directory by hand.

## Options

`services.minecraft-fabric` also takes `dataDir`, `user`/`group`, `jvmArgs`,
`openFirewall`, `whitelist`, `ops`, `mods`, the map tunables `map.width`,
`map.blocks`, `map.maxBlocks`, `map.secondsPerFrame`, `map.videoIntervalSeconds`
and `map.outputDir`, and the backup tunables `intervalSeconds`, `keepSeconds`.
See `nix/minecraft-fabric.nix` for defaults.

## Running without NixOS

```console
$ nix run .
```

The server uses the current directory for its world, config and `eula.txt`.

## Versions

Minecraft version, loader version, vanilla jar hash and the library hashes are
pinned in `nix/fabric-server.nix`. To move to another version, take the
libraries and hashes from

```
https://meta.fabricmc.net/v2/versions/loader/<minecraft>/<loader>/profile/json
```

and the server jar from the version manifest at `https://piston-meta.mojang.com/`.
