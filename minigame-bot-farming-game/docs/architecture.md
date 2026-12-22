# Architecture

```
            ┌────────────── @farm/web (Vite + Solid 2 + ui-sdk) ──────────────┐
            │ app shell, fake sites, pages, canvas renderers, procedural ads, │
            │ WebAudio synth, editor                                         │
            └───────────────┬────────────────────────────────────────────────┘
                            │ Game (api.ts) — the only import surface
 ┌──────────────────────────▼─────────────────────────────────────────────┐
 │ @farm/sim  (pure, deterministic, no DOM / no Node APIs)               │
 │                                                                       │
 │  farm/      createGame: accounts, two balances, instances, global     │
 │             functions, sensors, ads, suspicion, save — deep module     │
 │             behind `Game`                                             │
 │  farm/story/ beats, email copy as data, condition-driven milestones   │
 │  games/     Minigame<S> rules: hop, stack, lanes, catch                │
 │  bots/      BotRuntime over psychoscript (lazy-loaded)                │
 │  rng.ts     sfc32, the only randomness                                │
 │  schema.ts  Effect Schema: SaveData v2, Command (boundary decoding)   │
 └──────────────────────────▲────────────────────────────────────────────┘
                            │
            ┌───────────────┴──── @farm/cli (Node, Effect) ────────────────┐
            │ `farm run|sim` — headless strategy runs and balance sweeps    │
            └──────────────────────────────────────────────────────────────┘
```

## Rules

- **One seam per module.** `Game` (api.ts), `Minigame<S>` (games/types.ts), `BotRuntime`
  (bots/types.ts). Callers never reach past them. The web may import only `@farm/sim`
  and `@farm/sim/schema`; internals are private (enforced by oxlint `no-restricted-imports`).
- **The sim is a pure function of (seed, save, commands, tick count)** — except bot CPU
  lag, which is wall-clock by nature. No `Math.random`, `Date`, `performance`, DOM or
  Node APIs inside `packages/sim/src` (enforced by oxlint), except `bots/` which may
  read `performance.now()` for CPU budgets.
- **Hot paths do not allocate.** `Minigame.step` mutates in place; entity arrays are pooled.
  Allocation is fine in `observe` (once per poll), views (~10 Hz), commands and the story
  module (only when an email or a transfer happens).
- **Effect at the edges.** Effect runs the CLI and Schema decoding at trust
  boundaries (saves, command logs). The per-tick simulation is plain TypeScript because
  it is a tight synchronous loop where fibers would only add overhead.
- **Rendering is outside the sim.** Renderers read `Game.screen(id).state` (live, read-only)
  and draw to canvas. Visual-only effects (particles, easing) live in the renderer.
- **The story is data + conditions.** `farm/story/emails.ts` owns copy; `farm/story/index.ts`
  owns beats, tick delays and the one-shot `sent` keys. Commands validate and call a hook;
  the tick loop advances delayed beats. Nothing in the story reads wall-clock time.

## Tick pipeline (farm/)

For each tick:

1. Apply queued manual inputs.
2. For every powered instance with a game: step its phase (`Minigame.step` while playing,
   counters during over/ad), record session stats, settle ads (paid into `siteBalance`),
   update suspicion.
3. Decay suspicion, then run `storyTick`: land pending cash-outs (bank credit + receipts),
   deliver delayed emails, evaluate warnings and time-based milestones.
4. Instances whose bot polls this tick: build observation (global function channels),
   `BotRuntime.exchange(frames)`, apply returned held/tapped buttons and ad actions to the
   next tick.

`advance(n)` only awaits on ticks where at least one bot polls.

## Two balances

Ads pay `siteBalance` (PlayCash). Cashing out moves it to `cash` (the bank, after the 5%
fee and a 3 s transfer); AutoTap purchases come from `cash`, PlayCash games and VIP come
from `siteBalance`. Catalog entries carry `currency: "bank" | "site"` so the UI never has
to guess.

## Headless

- Library: `const g = await createGame({ seed: 1 }); g.dispatch(...); await g.advance(600)`.
- CLI: `pnpm --filter @farm/cli cli run --strategy <file> --minutes 30` (and `sim`).
- Browser: `window.farm.game` exposes the live `Game` for Playwright and devtools.

## Client-side only

The game runs entirely in the client: the browser (or a Node script/CLI for headless play)
owns the simulation, bots and saves (localStorage / exported JSON). There is no server.
The build is static files; the tailnet deployment is a static file server (`static-web-server`,
systemd user unit) behind `tailscale serve` (`scripts/deploy.sh`), and the router is hash-based so no SPA fallback is needed.

Production is Cloudflare, declared as code with [Alchemy](https://alchemy.run) in
`infra/alchemy.run.ts`: a `Website.StaticSite` (assets-only Worker = Workers Static Assets,
Cloudflare's successor to Pages for static sites; Alchemy's `Pages.Deployment` resource can't
upload files). It runs the web build itself (memoized on the web, sim and patch sources).
`pnpm preview:cloudflare` emulates it locally with no credentials; `pnpm deploy:cloudflare`
deploys stage `prod`. State is local (`infra/.alchemy`, gitignored) until CI needs
`Cloudflare.state()`.

## Bot sandbox (browser)

Player bots are untrusted code. In the browser they run in a dedicated module Worker
(`packages/web/src/bots/`, `createWorkerBotRuntime()`), behind the same `BotRuntime` seam the
sim uses in Node and tests (`createBotRuntime()`), so the farm can't tell the difference.

- One `postMessage` per tick carries every polling instance's observation; one reply carries
  all actions. psychoscript's interpreter CPU never touches the main (render) thread.
- Every host call has a deadline: exchange 2 s, check/pause 5 s, start/resume 5 s (15 s while
  the interpreter chunk is still booting). A silent worker is terminated, its bots are marked
  crashed and the game keeps running, so a stuck sandbox cannot block `advance()`, autosave or
  import.
- A deadline that spans a hidden or frozen tab is re-armed instead of counted: background
  throttling must not look like a crash.
- `store.get` / `fleet.inbox` must be synchronous inside the bot, so storage is mirrored
  into the worker on start and writes/fleet posts stream back with each reply. Storage belongs
  to the program, so every device running one program shares a single worker mirror; writes a
  lagging bot makes after its last reply are carried by the pause/stop replies.
