---
name: fleet-run-debug
description: Debug the fleet harness by escalating from hermetic tests to a real model and reading runs/<run> artifacts. Use when a fleet run fails, the agent refuses to act, no models or provider.free-limit appear, transcripts are empty, bots never spawn, or a fix seems to have no effect.
---

# Fleet run debug ladder

Climb only as far as the failure requires; every rung is cheaper than the next.

```console
$ pnpm check            # type errors first: they masquerade as runtime failures
$ pnpm test:recording   # map/stats/snapshot lookup, synthetic world, no model
$ pnpm test             # full loop against an in-process mock provider (hermetic)
$ pnpm smoke            # real server + real spawn (see mc-server-smoke)
$ pnpm start -- --model <provider/model> --timeout 5 "say hello"   # real model
```

`pnpm test` exercises the v2 host, agent config, tool filtering, sandbox,
transcripts and result collection without network access. If it fails, stop:
the bug is in the repo, not the environment. Long runs (`pnpm start`,
`pnpm start -- --list-models`) exceed the 120 s foreground timeout — background
them.

## Read the run instead of guessing

`runs/<UTC>-<slug>/`:

- `result.md` — the agent's final report; `stats.json` — outcome, tokens, bots,
  map path; `transcript.md` — the conversation; `messages.json` — raw SDK
  messages.
- `transcripts/*.jsonl` — bot events, chat and script stdout/stderr.
- `workspace/` — the scripts the agent wrote; `run.json` — goal, model, paths.

```console
$ grep -m1 '^RESULT:' runs/<run>/result.md
$ grep -h '"type":"bot.spawn"' runs/<run>/transcripts/*.jsonl
$ grep -in 'error\|denied\|not permitted' runs/<run>/transcript.md
```

## Known causes

| Symptom | Cause and fix |
| --- | --- |
| `provider.free-limit`, HTTP 429 | free models are rate-limited. Pass a real `--model` or let the bridge import the current session's model |
| empty model list, "no models" | the host picked the wrong opencode2 server. Export `OPENCODE_SERVER_URL`, or check discovery via `/proc/*/cmdline`; auth is Basic `opencode:$OPENCODE_PASSWORD`, never a guessed port |
| the agent answers but cannot act | tool missing from `src/tools.ts`, from the plugin registration, from the `fleet_*` allowlist, or deleted by the context hook |
| `EACCES` removing `runs/` or a cache | the runtime cache is read-only: `chmod -R u+w runs ~/.cache/minecraft-for-robots` before deleting |
| a code fix changes nothing | stale runtime cache. Bump `CACHE_VERSION` in `src/runtime.ts`, or delete `~/.cache/minecraft-for-robots/runtime-*` |
| global tools or providers appear in the sandbox | `XDG_CONFIG_HOME` not pointed at the run dir, or `project:false` / run-local `database.path` missing |
| script starts but the transcript stays empty | the script did not go through `fleet_run_script`, or it crashed before importing `../fleet.mjs`; read the raw `.jsonl` and the script's stderr |

## Do not

- Add a free-model-only path to make a test pass.
- Loosen the tool allowlist or sandbox to get a run through.
- Serialise `fleet_run_script`; concurrent runs (up to 4) are part of the design.
