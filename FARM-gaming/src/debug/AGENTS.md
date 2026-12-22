# Debug panel

An out-of-fiction tool for jumping the game into a state to check it. Players never see it.

- On by default in dev builds (`pnpm dev`), off in production builds. `?debug=1` / `?debug=0`
  (or `localStorage["farm-gaming:debug"]` = `"1"` / `"0"`) override that and stick. A DBG button
  appears bottom-left. `scripts/shoot.ts` turns it off so it stays out of screenshots. `?scenario=<id>` loads a scenario at startup.
- `scenarios.ts` is the one list of game states. The panel, `scripts/shoot.ts` stages and
  `?scenario=` all use it. When you add a feature that reaches a new state (a new story beat,
  upgrade tier, site unlock), add a scenario for it so it can be checked in one tap.
- Scenarios and actions only use real commands through the real reducer, or `store.load` (the
  save loader). Never set world fields directly: a debug-made state must be one the game can
  reach. Each scenario has a `check`; `scenarios.test.ts` runs it.
- The panel is lazy-loaded from `main.tsx` only when enabled; keep imports of `src/debug/` out of
  everything else so players don't download it.
