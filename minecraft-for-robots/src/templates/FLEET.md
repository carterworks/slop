# Minecraft fleet sandbox

You are in a temporary workspace. The only world access is through the Node.js scripts you write here and run
with `fleet_run_script`. There is no shell and no direct Minecraft connection from the assistant.

## Layout

```text
workspace/            your writable files (scripts, notes, data)
  fleet.mjs           helper for connecting bots and writing the transcript
  docs/               mineflayer and plugin documentation
  node_modules/       read-only runtime dependencies (do not edit)
  scripts/            suggested place for your scripts
transcripts/          written by the harness; read with fleet_read_transcript
```

Paths given to `fleet_read_file` and `fleet_write_file` are relative to `workspace/`.
Absolute paths and `..` escapes are rejected. The runtime `node_modules` is read-only and cannot be written through.

## The helper

`fleet.mjs` is a small wrapper around mineflayer. You may edit it, but the provided version already:

- reads `MC_HOST`, `MC_PORT`, `MC_VERSION` and `MC_AUTH` from the environment;
- loads pathfinder, collectblock, tool and pvp on every bot;
- logs spawn, death, kick, disconnect, chat, whispers and server announcements to the transcript;
- enforces the fleet cap inside one script.

```js
import { createBot, shutdown, sleep, log, goals, Movements, bots, server } from "./fleet.mjs"

const [a, b] = await Promise.all([createBot("miner"), createBot("builder")])
a.chat("hello")
b.chat("ready")

// pathfinder is loaded, so bot.pathfinder is available
await a.pathfinder.goto(new goals.GoalBlock(10, 64, 10))

// mineflayer plugins are loaded too
const block = a.findBlock({ matching: a.registry.blocksByName.oak_log.id, maxDistance: 16 })
if (block) await a.collectBlock.collect(block)

log({ type: "note", text: "first trip complete" })
await shutdown()
```

`createBot(name, options?)` returns a spawned bot. `name` must match `/^[a-z0-9_]{1,11}$/`; the player name is
`FLEET_USERNAME_PREFIX + name` (default `bot_`). `shutdown()` quits every bot in the process.
The example import assumes the script sits at the workspace root; from `scripts/`, import `../fleet.mjs`.

The environment also has `MC_HOST` and `MC_PORT`; prefer the helper over hard-coding them.

## Scripts

- Write scripts as ES modules (`.mjs`, or `.js` because `package.json` sets `"type": "module"`).
- Start one with `fleet_run_script({ path: "scripts/trip.mjs" })`. It runs in the background and returns a run ID.
- Read what happened with `fleet_read_transcript({ runId, since })`. The response has `lines`, `nextIndex`,
  `running`, and `exitCode`.
- Stop a run with `fleet_stop_script({ runId })`; list runs with `fleet_list_runs()`.
- A script that exits disconnects its bots. Use `shutdown()` in a `finally` block.
- Scripts run with Node's permission model: filesystem writes are limited to the workspace and temporary areas,
  child processes and worker threads are disabled, and the runtime is read-only. Network access is available so the
  bots can reach the Minecraft server.

## Transcript

Every run gets a JSONL transcript. The helper writes structured events:

- `chat` / `whisper` — who said what, as heard by a bot
- `system` — what the server announced: advancements, deaths, joins and leaves
- `bot.spawn`, `bot.respawn`, `bot.death`, `bot.kicked`, `bot.end`, `bot.error`
- anything you pass to `log({ type, ... })`

`log({ type: "achievement", title: "Stone Age" })` and `log({ type: "milestone", title: "First shelter" })`
appear as advancement toasts in the run video; mining logs, crafting a pickaxe or smelting an ingot are
recognized from your other events without extra work.

The harness also appends each `stdout` / `stderr` line and a final `exit` event. Read the transcript often; it is
the only ground truth.

## Minecraft notes

- Bots spawn in survival with an empty inventory. Gather wood, craft a crafting table and tools, then go for stone
  or iron.
- Use `Promise.all` to connect bots in parallel. Give each bot a distinct job.
- `bot.pathfinder.goto(new goals.GoalNear(x, y, z, range))` is the usual movement primitive.
- `bot.collectBlock.collect(block)` reaches and mines a block, collecting drops.
- `bot.placeBlock(referenceBlock, faceVector)` places blocks; path into reach first.
- `bot.craft(recipe, count, craftingTable)` crafts; use `bot.recipesFor(...)` to find a recipe.
- `bot.chat(text)` talks in global chat; other bots and players hear it.
- The server is real: dying, falling, lava, hostile mobs and full inventories matter.

## Documentation

- `docs/mineflayer.md` — mineflayer introduction
- `docs/mineflayer-api.md` — full mineflayer API reference
- `docs/mineflayer-tutorial.md` — step-by-step tutorial
- `docs/mineflayer-examples/` — example bots
- `docs/pathfinder.md` — movement goals
- `docs/collectblock.md` — mining and collecting drops
- `docs/tool.md` — automatic tool selection
- `docs/pvp.md` — combat

Read the docs before inventing APIs. If a method is missing, inspect the package source under `node_modules/`
with the file tools (read-only) or try a small script and read the error in the transcript.
