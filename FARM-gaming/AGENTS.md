# FARM-gaming

A browser game set on a simulated 2006 internet. The player uses a fake web
browser ("Wayfarer"), signs up for an Omnivore account (SSO + OmniMail + Omnivore
Bank), gets spammed into BuxBonanza.biz (minigames that pay Bux, which cash out
to the bank), then into b0tfarm.tk, which sells FARMhand: a browser extension
whose bots run player-built rules ("WHEN this DO that" blocks) to play the games. The goal is buying
"The Password To The Internet".

Client-only. pnpm, Vite, React 19, TypeScript 7 (`tsc`), Effect 4, XState 5,
TanStack Query, React Router (low-level `<Router>` per tab), UI SDK
(`@ui-sdk/react`), CSS Modules, Vitest, Playwright,
oxlint, oxfmt, alchemy (Cloudflare deploy).

## Commands

- `pnpm dev` / `pnpm dev:tailnet` (binds 0.0.0.0:5173). For a server that must outlive the agent
  session (e.g. for the owner to play on their phone over Tailscale), run it as a user unit:
  `systemd-run --user --unit=farm-dev --working-directory=$PWD --setenv=PATH="$PATH" pnpm exec vite --host 0.0.0.0 --port 5173 --strictPort`
  and check it with `curl http://scylla.dropbear-tortoise.ts.net:5173/`. Agent background shells die silently.
- `pnpm check:fast`: format check, lint, typecheck, unit tests. The pre-commit hook formats staged
  files and runs it; the pre-push hook adds browser tests, build and bundle budget. Game-model or
  timing changes can pass check:fast and still break browser/e2e tests: run `pnpm check` before
  calling a change done.
- Scratch folders named `*-tmp/` are ignored by git, lint, format and typecheck.
- `pnpm check`: everything, including browser tests, build, bundle budget and e2e.
- `pnpm test:e2e`, `pnpm perf`: Playwright, using system Chrome (`CHROME_PATH` to override).
  Playwright's downloaded browsers don't run on NixOS; don't try to install them.
  The `iphone` project runs `tests/webkit/` in Safari's engine, using the NixOS-patched WebKit
  from `nixpkgs#playwright-driver.browsers` (or `WEBKIT_PATH`). Safari-only breakage (the
  old script sandbox once failed to load there) only shows up in this project.
- Append `?fast` to the app URL to disable simulated network latency.
- Debug panel: on by default under `pnpm dev`; elsewhere visit `/?debug=1` (`?debug=0` hides it). Tap DBG to jump
  to a game state (`src/debug/scenarios.ts`), add Bux/cash, force a CAPTCHA, deliver mail or
  copy/paste the save. `?scenario=<id>` loads one at startup. See `src/debug/AGENTS.md`.
- Screenshots: `node scripts/shoot.ts <outDir> <scenario> <url...>` (same scenario ids).

## Architecture

- `src/world/`: the single source of truth. `commands.ts` is a pure reducer
  `(world, command, now) -> Result<{world, events}, DomainError>`. `store.ts`
  layers on the story director and persistence (localStorage). `save/` loads saves:
  versioned migrations, frozen sample saves per version, registry reconciliation.
  Only the reducer mutates game state. Never add a second store.
- `src/story/`: mail templates and the director that schedules mail from events.
- `src/games/<id>/`: one self-contained folder per minigame (`game.ts` metadata,
  balance and bot API; pure deterministic `model.ts`; `ui.tsx` with its own look).
  The human UI and the bots drive the same model. Add one with `pnpm new:game <id>`
  and follow `src/games/AGENTS.md`; `src/games/contract.test.ts` checks every game.
- `src/ads/<id>/`: one folder per banner ad (`pnpm new:ad <id>`, see `src/ads/AGENTS.md`).
  Sites place ads with `<AdSlot format>`. Review ads at `pageinfo.wayfarer/ads?ad=<id>`.
- Game and ad registries are generated (`scripts/codegen.ts` writes `*.gen.ts`, run by
  vite, `pnpm typecheck`/`test` and pre-commit). Never hand-list games or ads.
- `src/browser/loading.ts`: simulated 2006 page loads (DNS, connect, wait, transfer)
  per host. `?fast` turns it, ad delays and the BuxBonanza pre-roll off.
- Bots are programmed with blocks: an ordered list of rules "WHEN <condition> DO <action>";
  each moment the first matching rule runs (`src/games/blocks.ts`). Each game declares its own
  blocks in `src/games/<id>/blocks.ts`, with tiers that b0tfarm's Block Packs unlock and a
  starter and solution program. The RulesEditor (`src/farmhand/`) edits them with native pickers.
- `src/bot/`: `engine.ts` plays one game with a program; `worker.ts` hosts it in a Web Worker;
  `farm.ts` runs one Effect fiber per enabled slot and reconciles with the world.
- `src/farm/`: upgrade catalog, prices, `botSpec` (lag, speed, slots, block tier, rule slots),
  each player's programs (`programs.ts`). Payout math lives in
  `src/economy.ts`; per-game balance (par, duration) in each `game.ts`.
- `src/runtime/`: Effect services (`WorldService`, `Net` with per-host latency),
  a recording tracer, web-vitals.
- `src/app/`: composition root (`createApp`) and React context hooks
  (`useWorld`, `useDispatch`, `useApp`, `useBotSlots`).
- `src/browser/`: the browser chrome, tabs, address bar, per-tab router
  (`nav.tsx`: `useTab`, `SimLink`), info bar (`useChrome`).
- `src/sites/<site>/`: one folder per website, each with its own CSS Module and
  visual identity. Registered in `sites/registry.ts`. Sites read data with
  `useSiteQuery` and write with `useSiteMutation` from `sites/kit.ts`, which go
  through the simulated network.

## Rules

- Saves: any change to what `World` looks like as JSON needs a version bump and a migration
  (`pnpm save:bump`, then `pnpm save:freeze`). Read `src/world/save/AGENTS.md` first; the
  save tests fail until it's done. Never edit `src/world/save/fixtures/`.
- Make bad states unrepresentable: discriminated unions, branded `Cents`/`Bux`.
  Money is integer cents; never floats of dollars.
- Errors are `Data.TaggedError` classes in `world/errors.ts`; show them with
  `describeError`.
- CSS Modules get typed declarations from `scripts/css-types.ts` (run by
  `pnpm typecheck` and the Vite plugin), so `styles.typo` is a type error.
- UI SDK: import from component entries (`@ui-sdk/react/dialog`), never the
  root. Docs: `node_modules/@ui-sdk/react/docs/llms.txt` and `components/*.md`.
- Design: read `docs/design.md` before touching a site. Each site keeps its own
  look. Avoid generated-design tells: eyebrow labels, `A · B · C` meta strings,
  `→` on buttons, short punchy fragment copy, cream+terracotta, SaaS card grids.
- Phones are first-class: touch targets >= 40px, sites reflow under 700px.
- Semantic HTML: use the native element, not a role: `<dialog>` (non-modal windows open with
  `show()`, modal with `showModal()`), `<output>`, `<progress>` (styled via `--progress-fill`
  in `styles/global.css`), `<search>`, `<time dateTime>`, `<fieldset>`/`<legend>`,
  `<figure>`/`<figcaption>`, `<pre><code>`, real headings, lists and `<th scope>`. Links
  navigate, buttons act. Hide decorative art with `aria-hidden` and give it `.visually-hidden` text.
  oxlint's jsx-a11y plugin enforces part of this. The browser owns the one `<main>`; sites don't add
  their own. Draggable fake windows use `useWindowDrag` (`src/browser/drag.ts`).
- Comments explain why, not what.
- Tests: unit tests next to code (`*.test.ts`), browser tests
  (`*.browser.test.tsx`), e2e in `tests/e2e`. Write the failing test first.
