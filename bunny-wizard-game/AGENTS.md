# bunny-wizard-game

- `src/world/` and `src/game/` never import Three.js or touch the page, so tests run the whole game in Node.
- All shaders share the uniforms in `src/render/shared.ts`. Build lit things with `litMaterial()`, which also
  makes the shadow-map version. Fog is a raymarched pass over everything, so materials never fog themselves.
- The world is generated from fixed seeds. Never use `Math.random` in `world/` or `game/`.
- Judge rendering changes by looking at pictures, not by reasoning about shaders.

## Playing it yourself

`node tools/play.mjs '<javascript>' [folder]` opens the game in a real browser with the clock stopped, so
nothing happens between your moves. It exits with an error if the page logged one.

```sh
nix develop -c node tools/play.mjs "
  await wizard('start()'); await step(2);
  await wizard('give(\"roots\")'); await wizard('put(326, 40)'); await wizard('face(344, 40)');
  await step(0.1, 'KeyF'); await step(3); await shot('roots');
  log(await wizard('state()')); log(await wizard('bench()'));" shots
```

- `step(seconds, ...keys)` holds keys by their `KeyboardEvent.code` and plays that long.
- `wizard` is defined at the end of `src/main.ts`: `state`, `look`, `face`, `put`, `give`, `place`, `game`, `bench`.
- `bench()` waits for the GPU on every frame. Frame times taken without that only measure submission.
- Captions and dialogs fade on the real clock, so they look stale in pictures taken right after a long `step`.
