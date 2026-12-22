# Playing Click Farm headlessly

The whole game is `@farm/sim`, a pure deterministic library. Three ways to drive it
without the UI:

- from Node with the library,
- with the `farm` CLI (`run` a strategy, or replay a command log),
- from a browser page through `window.farm`.

There is no game server. The static build is hosted by `tailscale serve`; the client and
the CLI both run the same simulation locally.

## Library

```ts
import { createGame, PERSONAL_DEVICE_ID } from "@farm/sim"

const game = await createGame({ seed: 1 })

game.dispatch({ type: "createEmail", username: "player.one" })
game.dispatch({ type: "joinSite" })
await game.advance(600) // 10 seconds of game time (60 ticks/s)

const view = game.view()
console.log(view.tick, view.siteBalance, view.cash, view.story.beat)
console.log(game.screen(PERSONAL_DEVICE_ID)?.phase)
await game.dispose()
```

`createGame({ seed, save? })` is async because it boots the bot runtime. `advance` is async
for the same reason and must not be called concurrently: `await` every call. Between
`advance` calls you can `dispatch` commands (they apply on the next tick) and read the
world:

| call                   | returns                                                          |
| ---------------------- | ---------------------------------------------------------------- |
| `view()`               | balances, instances, account, inbox, story beat, stats, upgrades |
| `screen(id)`           | live minigame state for renderers, or `null`                     |
| `observation(id)`      | the last sensor observation delivered to that bot                |
| `drainEvents()`        | events since the last drain (toasts/sounds)                      |
| `save()` / `dispose()` | JSON save, or stop bots and release resources                    |
| `checkProgram(source)` | syntax / size diagnostics for the editor                         |

`view().cash` is the **bank** balance (spendable on AutoTap); `view().siteBalance` is the
**PlayCash** balance (ads pay here, games and VIP are bought here).

Commands are the only mutation path. The full union is in `packages/sim/src/api.ts`;
`dispatch` never throws for bad input and returns `{ ok: false, error }`.

### Story commands

| command                    | needs                                  |
| -------------------------- | -------------------------------------- |
| `createEmail { username }` | 3–20 chars of `[a-z0-9._]`             |
| `readEmail { emailId }`    | an email id from `view().inbox`        |
| `joinSite`                 | a ZooMail account                      |
| `openBank`                 | a ZooMail account; rng account number  |
| `linkBank`                 | PlayCash + a bank account              |
| `cashOut { amount }`       | linked bank; min $2; 5% fee; 180 ticks |
| `installExtension`         | the beat-9 (growthhacks) email         |

The rest of the commands are the old ones, with two rules: `buyDevice` / `assignProgram`
require the extension, and `buyGame` / VIP upgrades are paid from `siteBalance` while
instances, functions, plans, scripts, proxies and burner identities are paid from `cash`.

Saves are versioned (**version 2**) and include the account, inbox, bookmarks, pending
cash-outs, transactions and story flags. Decode untrusted JSON with `decodeSave` from
`@farm/sim/schema` before handing it to `createGame`; version 1 saves are rejected with a
clear error:

```ts
import { decodeSave } from "@farm/sim/schema"
const decoded = decodeSave(JSON.parse(text))
if (!decoded.ok) throw new Error(decoded.error)
const game = await createGame({ seed: 1, save: decoded.save })
```

Determinism: with the same seed, the same commands at the same ticks and the same tick
count, the resulting state is identical. Wall-clock only enters through bot CPU lag, so
bot-heavy runs can differ slightly between machines.

## A scripted walkthrough

This is the shape of `packages/sim/test/farm/story-walk.test.ts`: play the human part,
cash out, find the extension, then automate.

```ts
const game = await createGame({ seed: 7 })

// Beats 1-2: ZooMail, then the PlayCash spam eight seconds later.
game.dispatch({ type: "createEmail", username: "walk.player" })
await game.advance(480)
console.log(game.view().story.beat) // 2

// Beat 3: join PlayCash; the personal tab becomes Hoppy Gap.
game.dispatch({ type: "joinSite" })
while (game.view().story.beat < 5) {
  // Play the personal tab by hand: read screen(), dispatch input, close ads.
  const screen = game.screen("personal")!
  if (screen.phase === "ad" && screen.ad?.closable) {
    game.dispatch({ type: "input", deviceId: "personal", button: "closeAd", down: true })
  }
  await game.advance(1)
}

// Beats 6-8: a bank account, link it, cash out.
game.dispatch({ type: "openBank" })
game.dispatch({ type: "linkBank" })
game.dispatch({ type: "cashOut", amount: game.view().siteBalance })
await game.advance(180) // the transfer lands

// Beat 9: twenty seconds after the first landing, braden emails the onion.
await game.advance(1200)
console.log(game.view().story.beat) // 9

// Beat 10: install the extension (free), which seeds the starter program.
game.dispatch({ type: "installExtension" })
await game.advance(1800) // earn, cash out again, then:
game.dispatch({ type: "buyUpgrade", upgrade: "cam.clip" })
const bought = game.dispatch({ type: "buyDevice", model: "burner" })
game.dispatch({ type: "setDeviceGame", deviceId: bought.id!, game: "hop" })
const program = game.view().programs.find((p) => p.name === "Hoppy Gap starter")!
game.dispatch({ type: "assignProgram", deviceId: bought.id!, programId: program.id })
await game.advance(60 * 120)
console.log(game.view().devices.find((d) => d.id === bought.id)?.earnings)
```

## CLI

The CLI lives in `packages/cli` (`@farm/cli`) and needs Node 24+ and `pnpm install` once.

```sh
pnpm --filter @farm/cli cli run --strategy strategies/starter.ts --minutes 30
pnpm --filter @farm/cli cli sim --seed 1 --minutes 10 --commands run.jsonl
```

The package exposes a `farm` bin, so a published/installed copy runs as `farm run …`;
inside this workspace the `cli` script above is the equivalent. Output is a small table;
`--json` prints the same data as one JSON object (bank cash, PlayCash, lifetime, $/min,
instances, ads, best scores, game time, wall time, ×realtime).

### `farm run`

Runs a strategy module against the real bot runtime (psychoscript), so this is real CPU
time — not a mock.

```sh
farm run --strategy my-bot.ts --seed 1 --minutes 30 [--load save.json] [--save-out out.json] [--json]
```

The module must default-export:

```ts
import type { Game } from "@farm/sim"

export default async function run(game: Game, ctx: { minutes: number; log: (line: string) => void }): Promise<void> {
  // Drive the game yourself: dispatch commands and await game.advance(n).
  // ctx.log writes to stderr so stdout stays machine-readable.
}
```

`--minutes` is game time, not wall time. The strategy decides how to chunk `advance`
calls (the starter uses 6-tick steps so it can react to the personal tab's screen).
`--load` accepts a version 2 save produced by `save()`/`--save-out`; `--save-out` writes
the final state as JSON. Errors in the strategy or an undecodable save exit non-zero with a
message on stderr.

`strategies/starter.ts` is the worked example: it signs up, joins PlayCash, plays Hoppy Gap
by hand, cashes out, opens and links a bank, waits for the extension email, installs
AutoTap, buys Screen Peek and a Background Tab, and assigns the preloaded starter program.

### `farm sim`

Replays a JSONL log of commands without writing bots of your own; the result is
deterministic for a given seed.

```sh
farm sim --seed 7 --minutes 10 --commands run.jsonl --json
```

Each line is `{ "tick": <non-negative integer>, "command": { ... } }`:

```jsonl
{"tick":0,"command":{"type":"createEmail","username":"log.player"}}
{"tick":1,"command":{"type":"joinSite"}}
{"tick":480,"command":{"type":"readEmail","emailId":"email_2"}}
{"tick":600,"command":{"type":"input","deviceId":"personal","button":"tap","down":true}}
{"tick":601,"command":{"type":"input","deviceId":"personal","button":"tap","down":false}}
```

Commands are decoded with `decodeCommand`; a malformed line or a tick past
`minutes * 3600` fails the run. Commands at the same tick run in file order. A rejected
command is reported on stderr and does not stop the replay, matching the UI.

### Writing a strategy

- `game.view()` is cheap: read it every few ticks, not every tick.
- `game.advance(n)` runs `n` fixed 1/60 s steps. Bots only make progress when ticks run,
  and `await`ing `advance` is what lets them execute.
- For manual play, read `game.screen(deviceId)` for live geometry, then dispatch `input`
  commands. `screen().phase` is `"game" | "over" | "ad"`; `ad.closable` tells you when
  `closeAd` pays.
- Keep `ctx.log` for human-readable progress; use `--json` for results.
- Bot programs are limited by `view().codeLimit` characters and killed if they stop
  polling for 3 s of game time (see `docs/botsdk.md`).

## Browser automation

The web app exposes the live game for Playwright and devtools:

```ts
// window.farm = { game, ready }
// ready resolves once the app has restored its save and is ticking.
await page.goto("http://localhost:5173")
await page.evaluate(() => window.farm!.ready)

await page.evaluate(() => {
  const game = window.farm!.game
  game.dispatch({ type: "createEmail", username: "page.player" })
  game.dispatch({ type: "joinSite" })
})

// The page's loop advances the game; wait for game time to pass, don't sleep.
await page.waitForFunction(() => window.farm!.game.view().story.beat >= 5)
```

Read state the same way as the library:

```ts
const cash = await page.evaluate(() => window.farm!.game.view().cash)
const screen = await page.evaluate(() => window.farm!.game.screen("personal"))
```

Three cautions:

- The page owns `advance`. Never call `game.advance()` from automation while the app is
  running: overlapping `advance` calls are unsupported. Dispatch commands and read views;
  for deterministic stepping use the CLI or the library instead.
- `waitForFunction` on `view().tick`, `view().story.beat` or `stats.adsCompleted` is the
  reliable wait; wall-clock sleeps race the page's frame loop.
- `screen()` returns the live state object, so copy out the fields you need inside the same
  `page.evaluate` rather than returning the reference.

## Limits and practical notes

- Simulated time is tick-based (`60` ticks/s); one game minute is `3_600` ticks.
- The story is tick-driven, so headless runs see every email: spam at +8 s, cash-out
  receipts after 3 s, growthhacks at +20 s after the first landing, AutoTap tips after
  2 minutes.
- `farm sim` refuses command ticks beyond the requested run length.
- Saves are JSON and validated on load. Keep them under a few MB; programs, per-program
  bot storage and the inbox (capped at 300 messages) are the only unbounded parts.
- The CLI is Node-only (it uses the filesystem for strategies, logs and saves). The
  browser build never imports it.
