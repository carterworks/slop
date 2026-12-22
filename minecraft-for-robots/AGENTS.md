# Working in minecraft-for-robots

`README.md` is the source of truth for behavior, CLI flags and Nix options.
This file is the working agreement: how to prove a change, what not to break,
and which environment traps have already cost time.

Two halves:

- `nix/` + `flake.nix` — pinned Minecraft 26.1 Fabric server (loader 0.20.1,
  Java 25), 30 s ZFS snapshots, map recorder, NixOS module.
- `src/`, `test/`, `tools/` — LLM fleet harness: a sandboxed OpenCode v2 agent
  writes mineflayer scripts, runs them in the background, reads transcripts.

## Prove it

| Change | Run |
| --- | --- |
| any `src/` / `test/` / `tools/` code | `pnpm check`, then `pnpm test` |
| map, stats, snapshot lookup | `pnpm test:recording` |
| sandbox, run manager, plugin, real spawn | `pnpm smoke` (needs a live server, see `mc-server-smoke`) |
| `flake.nix`, `nix/*.nix` | `nix build .#checks.x86_64-linux.module-eval`, see `nix-module-check` |
| server package | `nix build .#default` |

Report the command and its result, not an intention. A PNG or transcript that
exists is not proof it is correct; open it.

`pnpm test` is hermetic: a synthetic anvil world plus the full agent loop
against an in-process mock provider. No network, no Minecraft server. If it
fails, the change broke something — do not blame the environment. In a dirty
tree, check `git status` and file mtimes first: a failure may be another
agent's half-finished edit.

A fresh checkout needs `pnpm install` once; there is no devShell to do it for
you.

## Background processes: never poll

Long-lived work — delegated subagents, the Minecraft server, `pnpm start`, frame
recorders, any agent or model subprocess — MUST be started once in the
background, with output redirected to a log and a PID file, and then left alone.

**Polling is forbidden.** Never sleep-and-check, loop over `ps`/`ss`/`tail`/
`grep`/`stat`, re-read a log, or ask a subagent for status to see whether a
background process finished. Do not build "wait until done" loops in the agent
turn or in a subagent. If you catch yourself checking progress, stop and end
your turn.

The only wake-up is the background tool's completion notification. Inside a
background script you may use blocking waits (`wait`, or a readiness loop that
ends the script) — the script is the thing waiting, not the agent. Run
`nix build`, the server, `pnpm smoke`, `pnpm start` and the frame recorder as
background processes; a foreground long run blocks the tool timeout and looks
hung.

If a subagent starts polling, cancel it and run the work as one background
script instead.

## Invariants

- **OpenCode v2 SDK only** (`@opencode/sdk`, `@opencode/plugin` 2.2.4; types
  from `@opencode/client`). Never the v1 `@opencode-ai/sdk`, never MCP, never a
  shell for the fleet agent. The v2 *client* is used only to discover the
  running opencode2 server and import its models.
- **Isolate every host**: `XDG_CONFIG_HOME` inside the run dir, `project:false`,
  a run-local `database.path`, and `chdir` into the workspace. Without this the
  user's global config leaks extra tools and providers into the sandbox.
- **Tool surface**: deny `*` + allow `fleet_*` + the context hook that deletes
  every other tool before each model call. Adding a tool means touching
  `src/tools.ts`, `src/plugin.ts`, and the allowlist together.
- **Sandbox**: Node's permission model plus the `sandbox.cjs` preload, which
  blocks `symlink`/`link`/`chmod`/`chown`/`utimes`/`truncate` on both `fs` and
  `fs.promises`. File tools must resolve `realpath` and reject absolute paths,
  `..`, and `node_modules`. This is a process sandbox, not a VM.
- **`CACHE_VERSION`** (`src/runtime.ts`): bump it whenever
  `src/templates/*` or the pinned mineflayer deps change. The cache is written
  read-only, so `chmod -R u+w` before deleting it; a stale cache looks exactly
  like a code bug.
- **`tools/map.mjs` stays dependency-free** (node + ffmpeg) because the NixOS
  module runs it from the store with no build step. Map frames are written
  outside `dataDir`; inside, the 30 s snapshots would capture them.
- **Run artifacts are the API**: `runs/<UTC>-<slug>/` with `workspace/`,
  `transcripts/*.jsonl`, `result.md`, `stats.json`, `map/final.png`,
  `transcript.md`, `messages.json`, `run.json`. Outcome is the agent's
  `RESULT:` line; bot counts are `bot.spawn` events. Extend `src/stats.ts`
  rather than inventing a parallel format.

## Environment

- NixOS. Node 24 runs TypeScript directly, pnpm 10, ffmpeg and nix on PATH.
  There is **no devShell** — JS deps come from pnpm, the JVM side from Nix.
- Missing: `python3`, `sqlite3`, `file`, passwordless sudo. Do JSON/NBT/SQLite
  work in node; to test ZFS or systemd behavior, put stub `zfs`/`systemctl` on
  `PATH` instead of touching the real pool.
- Run every `nix` command in the background — evals and builds exceed the
  120 s foreground timeout. Never `nix search` (it walks every attr and hangs);
  use `nix eval --raw nixpkgs#<attr>`.
- Minecraft 26.x class files (v69) need Java 25; the flake pins
  `jdk25_headless`. nixpkgs attrs spell it `fabric-26_1`, not `fabric-26-1`.
- Ports: game 25565, RCON 25575 (never exposed). Check `ss -ltn` before
  starting a server; a server you did not start belongs to the user.
- Scratch — worlds, server data, frames, caches — lives in `/tmp/opencode`. Run
  output does not: it belongs in `runs/` (gitignored), which is the default and
  resolves from the repo root so artifacts outlive the shell. The CLI refuses a
  `--runs` path inside the system temp dir; for an e2e batch keep the server and
  frames in `/tmp/opencode` and point `--runs` at `runs/<batch>`.

## Conventions

- ESM and NodeNext: imports carry the `.ts` extension, no build step and no
  emitted JS. Tests are plain node scripts with `node:assert`, not a framework.
- This checkout may hold uncommitted work, and another agent may be editing it
  concurrently. Re-read a file immediately before editing, and never
  revert/stash/checkout files you did not change.

## Working with the user

- Answer a direct question in prose first, then continue working.
- "Status report" means `Done / Verified / Blocked / Next`, naming the exact
  commands and outcomes.
- A superseded design gets deleted, not kept behind a flag alongside the new
  one.

## Skills

- `mc-server-smoke` — build and run the pinned server, run `pnpm smoke`, tear
  the server down again.
- `fleet-run-debug` — escalate from hermetic tests to a real model, and read
  run artifacts instead of guessing.
- `nix-module-check` — format, evaluate and inspect the NixOS module without
  deploying it.
- `map-frame-check` — render a frame or video and actually look at it.
