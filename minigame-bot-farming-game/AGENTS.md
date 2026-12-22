# Click Farm — agent guide

A browser game (desktop + mobile) about running an ad-fraud bot farm: play tiny ad-supported
minigames, then automate them with JavaScript bots on simulated devices. Also playable
headlessly (library, CLI, browser automation).

Read before working:

- `docs/design.md` — game rules and numbers (source of truth for content).
- `docs/architecture.md` — modules, seams, rules. `docs/botsdk.md` — the player bot API.
- `docs/budgets.md` — performance budgets; they are tests, not aspirations.

## Commands

Use pnpm only: `pnpm exec <bin>` / `pnpm dlx <pkg>`, never `npm` or `npx`. All tools come from the repo: `pnpm install` once (Node 24, pnpm 12; `nix develop` gives
both plus Playwright browsers). Never install anything globally.

| what                                             | command                                              |
| ------------------------------------------------ | ---------------------------------------------------- |
| everything (the gate; run before you say "done") | `pnpm check`                                         |
| one package's tests                              | `pnpm --filter @farm/sim test` (or `-- <pattern>`)   |
| lint / format                                    | `pnpm lint` / `pnpm fmt`                             |
| typecheck                                        | `pnpm typecheck` (TypeScript 7 native `tsc`)         |
| dev server                                       | `pnpm dev`                                           |
| local Cloudflare emulation / deploy              | `pnpm preview:cloudflare` / `pnpm deploy:cloudflare` |
| e2e                                              | `pnpm e2e` (re-execs itself in `nix develop`)        |

## Layout

- `packages/sim` — `@farm/sim`: the whole game as a pure deterministic library.
  - `src/api.ts` public types · `src/index.ts` exports · `src/schema.ts` Effect Schema boundary types
  - `src/farm/` economy + instances + ads + suspicion + views (`createGame`), `src/farm/story/` beats and email copy
  - `src/games/` minigame rules (`Minigame<S>`), `src/bots/` psychoscript bot host (`BotRuntime`)
- `packages/web` — `@farm/web`: Vite + Solid 2 + [ui-sdk](https://ui-sdk.dev) (`@ui-sdk/solid`) UI, canvas renderers (`src/render/`).
  Build UI from ui-sdk components (load the `ui-sdk` skill; docs in `packages/web/node_modules/@ui-sdk/solid/docs/`), styled with our own CSS tokens via `data-slot` / state attributes.
- `packages/cli` — `@farm/cli`: headless Node `farm` CLI (Effect). The game is client-side only: there is no server; the static build is served by `static-web-server` behind `tailscale serve` (`scripts/deploy.sh`, `deploy` skill).
- `infra` — `@farm/infra`: Alchemy IaC (`alchemy.run.ts`) deploying the static build to Cloudflare (Workers Static Assets).
- `e2e` — Playwright (desktop + mobile projects).

## Rules (most are enforced by `.oxlintrc.json` — read the lint message, it tells you why)

- Depend on seams, not internals: web/cli import only `@farm/sim` and `@farm/sim/schema`.
- Sim code is deterministic: seeded `Rng` only, tick counts not clocks, no DOM/Node APIs.
- Minigame `step` must not allocate; pool entities.
- Prefer deep modules: a small interface hiding a lot. Don't add exports "just in case".
- Red/green TDD: write the failing test first for sim logic and bug fixes.
- No comments that restate code; comment only _why_ (constraints, gotchas).
- Effect (v4: `effect`, `effect/Schema`, `effect/http`, `effect/cli`, `@effect/platform-node`)
  for the CLI and boundary decoding. Read the `.d.ts` in `node_modules/effect/dist` —
  v4 APIs differ from v3 examples online.
- UI must work at 360px wide with touch; every interactive element ≥ 40px touch target.

## Continual improvement

When you hit a mistake that a rule, test or script could have prevented, add the guard
(lint rule, test, script or skill) in the same change and note it below. Repetitive
multi-step procedures belong in `.claude/skills/<name>/SKILL.md`.

### Lessons

- psychoscript yields with `setImmediate`; browsers need the shim in `packages/sim/src/bots/` before it loads.
- psychoscript `limits.timeoutMs` is total active time across the whole run: never set it on long-running bots; per-poll budgets are enforced by the bot host.
- psychoscript re-runs an in-flight `idempotent` host call on resume with the same `call.key`; keep its progress in `run.metadata` (e.g. `wait()` seconds left) or it restarts.
- Read `performance.now()` at call time, never cache it: a Workers-style runtime may swap in a monotonic fuel clock and tests install fakes.
- When the host clock is frozen, a fired real timer is the only proof a budget/watchdog elapsed; treat the deadline it was armed for as reached.
- psychoscript 0.3.0 is patched (`patches/`, via `pnpm patch`): its BigInt bound needed 2^20+1 bits, which WebKit and Firefox refuse, so the interpreter failed to load there. Engine-specific failures only show up in e2e (desktop Chromium, Firefox, iPhone WebKit) — run all projects.
- pnpm 12 enforces minimumReleaseAge: a package published < 1 day ago is rejected. Pin the previous version; don't relax the policy (pnpm may write `minimumReleaseAgeExclude` into pnpm-workspace.yaml on a failed install — delete it).
- ui-sdk 0.1.0-beta.17: `presentation="auto"`/`"sheet"` on Select renders nothing on WebKit touch; use the default popover (use Drawer for mobile panels).
- The play surface captures the pointer for game presses; skip pointerdowns that start on overlay buttons or the ad ×/CTA never gets a click.
- Vite 8 splits the lazy interpreter with `build.rolldownOptions.output.codeSplitting.groups`; keep its group name containing `bot-runtime` because `packages/web/scripts/budget.mjs` buckets chunks by that name.
- Take saves only while `GameLoop` is idle (`stop()`, `await whenIdle()`, `save()`) so a snapshot never overlaps `advance()`.
- `visibilitychange` autosave overwrites localStorage; importing a crafted save in Playwright must go through Settings rather than writing the key and reloading.
- `render/games/index.ts` is optional while that workstream is in flight: load it with `import.meta.glob` and fall back to the built-in renderer.
- `Schema.TaggedStruct` decodes to `{ _tag }`, but the public `Command` (and saves) use `type`:
  build command variants with `Schema.Struct({ type: Schema.Literal("buyDevice"), ... })` and keep a
  decode → dispatch test.
- Farm `advance` only yields when a bot polls or a bot lifecycle op is pending, so an async
  `saveProgram` syntax check cannot settle inside one long `advance(n)`: tests and callers must
  await a microtask (or the real runtime) between the dispatch and the next advance.
- Saves must include each device's opaque minigame `state` and rng, and restore `state.rng` _after_
  devices (creating a device forks a throwaway stream); otherwise a save→load round trip changes
  the view.
- Effect v4 has no `catchAll`: catch CLI failures with `Effect.catchCause` inside the effect; `runMain`'s own error tap logs to stdout and ignores a scoped `LogToStderr`.
- `Option.isSome(config.flag)` does not narrow `config.flag.value`; use `Option.getOrUndefined(config.flag)`.
- A `SaveData` must own its data: clone each device's opaque minigame state on save _and_ restore, or the next tick rewrites the snapshot and two loads of one save share a state object.
- Bot lifecycle is one state machine (`BotLifecycle` in `farm/types.ts`, transitions in `farm/bots.ts`); never add a parallel `wantsRun`/`restarted`/`started` flag — encode the intent in the lifecycle (a null `snapshot` means restart from the top).
- `screen()` is a reused object refreshed only by `stepDevice`; every early return (powered off, flagged, resetting) and `restoreState` must call `syncScreen`, or the screen goes stale/null for a device that does have a game.
- `advance()` and `save()` chain on one queue in `FarmGame`: overlapping calls would interleave ticks and bot exchanges, so keep new async API methods on that queue.
- Program diagnostics are re-checked (and awaited) on load; a save taken while a check is pending stores `diagnostics: []`, so never trust saved diagnostics to decide deployment.
- Poll rate is a fractional tick rate: `pollDue` counts rate crossings, so a 45 Hz device polls 45 times per 60 ticks instead of rounding to every tick.
- Solid 2 is not Solid 1: `createEffect(compute, apply)` takes two arguments, reads update after a microtask (`flush()` for imperative reads), props are values read as `props.x` (never destructure), and web JSX needs `"jsxImportSource": "@solidjs/web"`.
- Key every `<For>` over `view()` results by id (`keyed={(item) => item.id}`): the sim rebuilds device/program objects every 10 Hz view refresh, so identity-keyed rows (and their canvases) would be recreated on every refresh and never settle for clicks.
- A Solid 2 `<Show>` whose `when` reads the live `screen()` memo can stay unmounted when it flips false→true on WebKit; the ad overlay uses `hidden={!ad()}` instead. Check any new conditional that starts hidden.
- ui-sdk components ship unstyled; import parts from `@ui-sdk/solid/<name>` and style `data-slot`/state attributes. Do not import `@ui-sdk/core/web.css` wholesale.
- WebKit rejects an `AudioContext` created outside a gesture: record the unlock, return no context before it, and catch `resume()` rejections so a background game event cannot raise an unhandled rejection.
- Browser `MessagePort`s only start delivering after `start()` or assigning `onmessage`; a port with just `addEventListener("message", …)` stays dormant. Node auto-starts ports, so the unit test must model the browser (a fake port that ignores `addEventListener` until `start()`).
- Bots run in a module Worker (`packages/web/src/bots/`); an exchange that does not answer within 2 s is treated as a sandbox crash and the worker is replaced. Because `store.get`/`fleet.inbox` must stay synchronous, storage is mirrored from `BotStorage.keys()` and writes/posts stream back with each exchange reply.
- Lane Panic spawns at least two open lanes above score 16: a 0-only row followed by a 2-only row needs a two-lane slide that the row gap no longer allows once snap-to-lane-centre was removed.
- Every minigame starter is benchmarked through the real psychoscript runtime against clip-camera observations (`test/games/starters.test.ts`); run it after changing a starter or the bot host, not just the game rules.
- `pnpm deploy` is a pnpm builtin (it copies a package), not a script: name deploy scripts `deploy:<target>` / `up` and call them with `pnpm run`.
- Alchemy v2 `Cloudflare.Pages.Deployment` uploads no files; static sites use `Cloudflare.Website.StaticSite` (Workers Static Assets). Its `memo` only hashes `cwd` by default — include sibling sources (`../sim/src/**`, `../../patches/**`) or builds go stale.
- The main-thread psychoscript copy is dead once `game-source.ts` injects the Worker runtime: `vite.config.ts` stubs `psychoscript` for the client environment only (`this.environment.config.isWorker`), so the real interpreter lives only in the `bot-worker` chunk the budget buckets as `bot-runtime`.
- `createWorkerHost` only builds replies; a module Worker entry must also wire `self.addEventListener("message", …)`. Tests that call `handle()` directly never catch the missing listener — the browser e2e does.
- Solid 2 `lazy(() => import(...), { export })` needs an enclosing `<Loading>` boundary; without it a cold route renders nothing.
- A class rule like `.ad-ui { display: flex }` outranks the UA `[hidden]` rule, so `hidden={!ad()}` still shows the overlay: add `.ad-ui[hidden] { display: none }`.
- Hoppy Gap's gates are billboard stacks: panels must be laid out from the gap edge outward (`top - PANEL_H`), or the top stack paints over the sim's gap and the drone dies to art it never touched.
- `.btn` is `white-space: nowrap`, so store card footers must opt into wrapping (`white-space: normal`, `flex: 0 1 auto`) or a long "Rack full…" label widens the grid item past the card border.
- e2e: `window.farm.game.dispatch` is the sim API and skips the app's autosave scheduler; test persistence by committing through a UI control, not a dispatched command.
- e2e: `page.reload()` resolves before `window.farm` exists again — wait for `window.farm`, then `ready`, before evaluating game state.
- e2e: Playwright tracing (`trace: "retain-on-failure"`) stalls rAF and wrecks the frame budget; measure perf with `test.use({ trace: "off" })`.
- e2e: the device drawer's backdrop swallows nav clicks; close it (`Close panel`) before navigating elsewhere.
- e2e: Hoppy Gap rounds can end under 2 s and pay nothing, so retry rounds when a test needs one paid ad.
- e2e: `pnpm --filter @farm/e2e test -- <spec>` drops the argument; run one spec with `pnpm --filter @farm/e2e exec ./run.sh <spec> --project=<name>`.
- Every worker call needs a deadline (exchange 2 s, start/resume 5 s or 15 s boot, check/pause 5 s); a silent worker must resolve the method's failure value and be replaced, or `advance()`/`saveNow()` wait forever.
- `resume` must transfer `snapshot.slice()`: transferring the farm's own `Uint8Array` detaches it, and the next power cycle crashes every bot.
- Bot storage belongs to the sim program, not the device: the worker needs a program key (`game-source` reads `device.programId` via `programFor`) to share one mirror, or devices on one program lose each other's writes.
- A sandbox deadline must not count a frozen tab: re-arm while `document.hidden` or the visibility epoch changed since the request fired.
- `GameLoop` reschedules in `finally` and dedupes frame/`refreshView` faults, but a rejected `advance` stops the loop once with a persistent error banner.
- Boot backs up an unreadable save to `clickfarm.save.v1.bak` and offers Download backup; import/reset await `saveNow()` so a reload cannot restore the old farm.
- Thumbnails are scheduled per tile (~10 fps each inside a 3 ms frame budget) and expose `data-thumb-draws`; one global draw gate starves a two-dozen-tile wall.
- Manual play input is a `Map<pointerId, button>` plus `Map<event.code, button>`: lifting one finger must not release another's button, and keyups release by code after a game switch.
- e2e CDP `touchEnd` names the finger being lifted; passing the remaining point releases the wrong one.
- `drawScreen` restores `ctx` in `finally`: a throwing renderer otherwise leaks the clip/transform into every later canvas.
- Story delays are game ticks, never wall-clock: delayed beats land in `storyTick` (after devices step, before bots poll), while commands send their immediate email through an `on*` hook.
- Two balances are authoritative: ads credit `siteBalance`, `cash` is the bank, and every catalog entry carries `currency`. Never let a purchase read the wrong balance "because it's just money".
- AutoTap functions are global `ownedUpgrades` (`hasFunction(state, id)`); do not reintroduce per-instance module state. Loading a new function takes effect on the next observation, so it must not restart bots; `sdk.*` upgrades must, because their calls bind at program start.
- New games start with no programs; `installExtension` seeds the Hoppy Gap starter. Any other path that adds a program changes the story's "no programs until the extension" rule.
- Save v2 owns the account, inbox, bookmarks, transactions, pending cash-outs and `story.sent`; all of them must round-trip byte-identically. `decodeSave` must keep rejecting version 1 with a message that says so.
- In the warning cooldown, `lastWarningTick === 0` means "never warned"; a plain `tick - last < cooldown` check silently suppresses the first Trust & Safety email for 30 s.
- Test harness `ready` patches a post-story save (email, linked bank, extension, personal tab on hop). Use `ready: false` (or `createFarm` directly) for gating tests, or the new command gates are quietly bypassed.
- Solid 2 `<For keyed={(row) => row.id}>` and `<Show>` render callbacks receive an **Accessor**, not the value: call `row()` inside. Plain `<For>` without `keyed` still passes the value.
- Solid 2 `createEffect(compute, apply)` takes two arguments; a one-argument effect is a type error.
- A Solid signal setter treats a function argument as an updater: `setPopup(fn)` calls `fn(previous)`. Wrap a computed component in `setPopup(() => fn)`.
- Solid 2 JSX uses lowercase HTML attribute names (`novalidate`, `for` on labels); `noValidate`/`htmlFor` are type errors. `label-has-associated-control` needs a disable comment because the rule does not know `for`.
- ui-sdk popovers, menus, toasts and drawers portal to `<body>`: their surfaces are not inside `.browser`, so shell popup CSS must use global prefixed classes and chrome tokens must live on `:root` (with `[data-theme="dark"]` overrides).
- The browser shell keeps one mounted site instance per tab and hides inactive tabs with `[hidden]`; a `class` rule can outrank the UA rule, so keep `.browser-page[hidden] { display: none }`.
- Tabs are keyed by `tab_<n>` id and reload by bumping a nonce rendered through a keyed `<Show>` (`when={`${nonce}`}`, never the raw number, because `0` is falsy).
- `sites/newtab` cannot import `sites/registry.ts` (registry imports every site, including newtab, so it is a cycle). Cross-site favicons arrive through `SiteProps.faviconFor`; sites otherwise navigate with `navigate`/`openTab` only.
- A site that wants real internal scrolling (ZooMail) sets `.site-<id> { position: absolute; inset: 0 }`; `.browser-page` is the positioned scroll container, so percentage heights inside then resolve.
- `styles.css` still carries legacy dashboard classes (`.tabs`, `.tab`, `.page-loading`) that other sites use: new shell classes must be prefixed (`.browser-tabs`, `.browser-tab`) or they silently inherit those borders and backgrounds.
- Solid 2 drops a `data-*` attribute whose value is `false`, so CSS such as `[data-open="false"]` never matches. Render the string (`data-open={open ? "true" : "false"}`).
- The shell mounts a tab's site only after that tab has been active, so restoring many tabs from `clickfarm.tabs.v1` does not start every site's timers and canvases at once.
- PlayCash's reachability gate is the ZooMail address (`account.email !== null`), not the bookmark: the beat-2 spam email links there before `joinSite` unlocks the bookmark, so a bookmark gate lands the story on the shell's DNS error page.
- Redirecting a site by calling `navigate` from a one-argument effect is a Solid 2 type error; use `createEffect(compute, apply)`. Also wait for the first `view()` before redirecting so a reload of `game/<id>` is not bounced while the account loads.
- A site cannot rely on the shell's global `styles.css`: element rules leak in (the global `input` min-height/padding breaks checkboxes), and styles for embedded canvases (`.screen-canvas`) are missing when the site is mounted in its own dev harness. Scope a form-control reset and size `.screen-canvas` inside the site's own CSS.
- ui-sdk `DialogContent` has no positioning of its own: give the content class `position: fixed; inset: 0; margin: auto` and render a `DialogBackdrop` with its own class, or the dialog paints inline at the top-left with no backdrop.
- e2e/screenshots of the real shell: shell toasts sit over the site header; wait for `.browser-toast` to disappear and move the pointer away before framing a shot.
- Solid 2 `onSettled` has no owner scope: `onCleanup` inside it throws `CLEANUP_IN_FORBIDDEN_SCOPE`, halts reactivity and bricks the app. Return a cleanup function from the `onSettled` callback instead (`return () => clearInterval(timer)`); every site timer needs this.
- Sites with their own palette define tokens on `:root` (namespaced, e.g. `--at-*`) and scope rules as `:is(.site-x, .x-portal) .x-part`, putting `x-portal` on portaled ui-sdk surfaces (drawer/dialog/menu content). Without the second scope, portaled content renders unstyled; without root tokens it renders uncoloured.
- A per-instance detail view belongs in the page as a sticky side panel, not a ui-sdk `Drawer`: `DrawerContent` is `100dvh` and covers the browser chrome, which breaks the fake-browser illusion (mobile: stack the panel above the grid).
- Concurrent agents share one `dist`: a sibling `vite build` swaps hashed chunks, so an in-flight page's lazy site import 404s and sits on the Loading bar forever. For screenshots, copy `packages/web/dist` to a scratch dir and serve that frozen snapshot instead of `vite preview`.
