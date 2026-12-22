---
name: add-minigame
description: Add a new ad-supported minigame to Click Farm end to end (rules, catalog entry, renderer, bot policy, starter bot, tests, docs). Use when asked to add or prototype a new game.
---

# Add a minigame

A game touches four places; do all of them in one change.

1. **Rules** — `packages/sim/src/games/<id>.ts` exporting `Minigame<State>` (see `games/types.ts`).
   Pure + deterministic, `step` allocation-free (pool entities), virtual screen 90×160.
   `observe` splits fields into `vision` and `motion` with matching nesting so they deep-merge.
   Add the id to `GameId` in `packages/sim/src/api.ts`, and register it in `games/index.ts`
   (`minigames`, `gameDefs`, state type export; also re-export the state type in `src/index.ts`).
2. **Content** — `def`: price, adMultiplier, goodScore, buttons, controls, a ≤ 600-char
   `starterProgram` that works with only `cam.clip`. Add a row to the Games table in `docs/design.md`.
3. **Bot policy + tests** — add a strong policy to `packages/sim/test/support/policies.ts` and
   `packages/sim/test/games/<id>.test.ts` (determinism, bounded round without input, policy reaches
   goodScore on ≥ 8/10 seeds, JSON-clean observe). Balance tests pick it up automatically.
4. **Renderer** — `packages/web/src/render/games/<id>.ts` (`GameRenderer`), register in
   `render/games/index.ts`. Thumb quality draws no particles/shadows. Check it in the dev gallery
   (`pnpm dev`, open `/gallery.html`).

Then run the `verify` skill.
