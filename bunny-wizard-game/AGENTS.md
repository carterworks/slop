# bunny-wizard-game

- `src/world/` and `src/game/` never import Three.js or touch the page, so tests run the whole game in Node.
- All shaders share the uniforms in `src/render/shared.ts`. Build lit things with `litMaterial()`, which also
  makes the shadow-map version. Fog is a raymarched pass over everything, so materials never fog themselves.
- WebGPU draws the game, and WebGL where there is none (`?gl` forces it). Both use the same GLSL and the same `Pipeline`:
  `src/render/gpu/` stands in for Three's renderer and takes only `ShaderMaterial`s. After any change to a shader run
  `node tools/shaders.mjs` and commit `public/shaders.json`, or the built game has no WGSL for it. The dev server makes
  WGSL as it goes.
- GLSL has to suit both: no `%` on signed vectors (naga cannot convert it), no samplers handed to functions, no
  one-letter samplers, and no `#ifdef` round a declaration.
- After `pnpm build`, `node tools/built.mjs` opens the result with and without WebGPU. `GL=1` makes `views.mjs` and
  `play.mjs` use WebGL.
- Transparent things are drawn after the fog. `src/render/veil.ts` wraps their shaders by itself to fog them and hide
  them behind solid ones, so give them one `out vec4` and one `main()`.
- Frames are averaged over time. Dither with `grain()`, and expect anything thinner than a pixel that moves fast to
  fade: draw it as `src/render/falling.ts` does, after the averaging.
- The world is generated from fixed seeds. Never use `Math.random` in `world/` or `game/`.
- Surfaces and natural models are CC0 scans from Poly Haven or ambientCG, named in `assets.json`. To add one, name it there and
  run `node tools/assets.mjs`, which packs it into `public/scans`. Commit what it makes. A new surface goes at the end
  of the list, because the order is the layer number.
- Small plants are cut from one sheet, and the `carpet` moss surface is laid from the same sprigs. `node tools/plants.mjs`
  makes both, and `src/render/plants.ts` builds the plants. `src/render/undergrowth.ts` says where each one grows.
- In a fragment, `scan`, `scanWide`, `scan3` and `scanOver` read the surfaces (`src/render/surfaces.ts`). `loadModel` and
  `scannedMaterial` in `src/render/scans.ts` are for models. Set `rough` and `metal`, not `gloss`, in new materials.
- Every tree wears boughs from one sheet, `public/scans/boughs*.webp`, which `node tools/boughs.mjs` lays out from scanned
  twigs and leaves. `src/render/treeModels.ts` grows the shapes, three details each; far trees are pictures taken at start.
- `node tools/views.mjs <folder> [view ...]` takes the same pictures each time and times a frame at each.
- `src/render/sculpt.ts` makes bodies from melded eggs and limbs, `fur.ts` gives them a coat, `cloth.ts` weaves and
  `drape.ts` hangs. `wizard('spy([x, y, z], [x, y, z], fov)')` looks from one point at another; `spy()` stops.
- Judge rendering changes by looking at pictures, not by reasoning about shaders.
- Every kind of trial has a test that solves it with a wand. A new kind or rune needs one too.
- `tests/sweep.test.ts` casts every three runes at each material. A new rune joins it by itself.
- `src/game/magic.ts` has one function for each material. Add reactions there, never special spells.
- `src/game/treasures.ts` has the great stones. One is a body whose dials rest somewhere other than nothing.
- Keep words on screen to labels. No narration.

## Playing it yourself

`node tools/play.mjs '<javascript>' [folder]` opens the game in a real browser with the clock stopped, so
nothing happens between your moves. It exits with an error if the page logged one.

```sh
nix develop -c node tools/play.mjs "
  await wizard('start()'); await step(2);
  await wizard('put(5, 13)'); await wizard('face(2.5, 10, -0.2)'); await step(0.3);
  await wizard('wand(\"speed\", \"speed\")'); await wizard('aim(\"other\", 0, 1.2)'); await step(1.5); await shot('vine');
  await wizard('wand(\"push\")'); await step(0.5, 'KeyR');
  log(await wizard('state()')); log(await wizard('bench()'));" shots
```

- `step(seconds, ...keys)` holds keys by their `KeyboardEvent.code` and plays that long.
- `wizard('wand(...runes)')` sets the held wand. `KeyF` casts it at what he looks at and `KeyR` at himself, forward.
- `wizard('aim(who, swing, tilt)')` casts with the arrow turned: tilt 0 is away, a quarter turn up, a half turn back.
- `wizard` is defined at the end of `src/main.ts`: `state`, `look`, `face`, `put`, `wand`, `rich`, `trials`,
  `treasures`, `learned` (every rune), `place`, `game`, `bench`. `trials('perch')` lists that kind, nearest first.
- `bench()` waits for the GPU on every frame. Frame times taken without that only measure submission.
- Captions and dialogs fade on the real clock, so they look stale in pictures taken right after a long `step`.
