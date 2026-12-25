# bunny-wizard-game

- `src/world/` and `src/game/` never import Three.js or touch the page, so tests run the whole game in Node.
- All shaders share the uniforms in `src/render/shared.ts`. Build lit things with `litMaterial()`, which also
  makes the shadow-map version. Fog is a raymarched pass over everything, so materials never fog themselves.
- The world is generated from fixed seeds. Never use `Math.random` in `world/` or `game/`.
- Judge rendering changes by looking at pictures, not by reasoning about shaders.
- Every kind of trial has a test that solves it with a wand. A new kind or rune needs one too.
- `tests/sweep.test.ts` casts every three-slot spell. A new rune or target joins it by itself.
- Keep words on screen to labels. No narration.

## Playing it yourself

`node tools/play.mjs '<javascript>' [folder]` opens the game in a real browser with the clock stopped, so
nothing happens between your moves. It exits with an error if the page logged one.

```sh
nix develop -c node tools/play.mjs "
  await wizard('start()'); await step(2);
  await wizard('wand(\"self\", \"rest\", null, \"change\")'); await wizard('put(0, -20, 130)');
  await step(1); await step(0.02, 'KeyF'); await wizard('look(1, 0.5)'); await step(0.5); await step(0.5, 'KeyF'); await shot('leap');
  log(await wizard('state()')); log(await wizard('bench()'));" shots
```

- `step(seconds, ...keys)` holds keys by their `KeyboardEvent.code` and plays that long.
- `wizard('wand(target, ...runes)')` sets the held wand. A `null` is a gap, and each later `KeyF` plays the next step.
- `wizard` is defined at the end of `src/main.ts`: `state`, `look`, `face`, `put`, `wand`, `rich`, `trials`,
  `place`, `game`, `bench`. `trials('perch')` lists that kind, nearest first.
- `bench()` waits for the GPU on every frame. Frame times taken without that only measure submission.
- Captions and dialogs fade on the real clock, so they look stale in pictures taken right after a long `step`.
