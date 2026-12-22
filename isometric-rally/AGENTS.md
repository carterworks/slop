# Isometric Rally

Browser rally game: Three.js, fixed 2:1 dimetric orthographic camera, low-res pixel-art render, played fullscreen on phones in **either orientation** (fullscreen locks to the orientation the player is already holding). Target: ≥100 fps on a mid-range phone.

## Tooling
- `pnpm dev` (Vite, `--host` so a phone on the LAN can connect), `pnpm test` (Vitest), `pnpm typecheck`.
- Don't add dependencies without asking. Three.js is the only runtime dependency.
- Red/green TDD for pure logic (track maths, autopilot, buffers). Rendering code is checked in the browser.
- No comments except to explain *why*.

## Architecture
- `src/core/types.ts` — shared contracts (`Track`, `Biome`, …). Change these only deliberately.
- `src/core/{rng,noise}.ts` — seeded RNG (`mulberry32`) and simplex noise (`createNoise2D`, `fbm`). Never use `Math.random` in world generation.
- `src/render/` — low-res pixel target + comic print post pass (`pixelPipeline.ts`, `printShader.ts`), `IsoCamera`, `toonMaterial()`.
- `src/track/` — track spline, ground height, terrain and road meshes.
- `src/world/` — biomes (`forest`, `desert`, `alpine` — the alpine stage lives in `src/world/biomes/alpine*.ts` with props in `src/world/props/snow.ts`) and their prop builders.
- `src/car/` — car model, autopilot (visual prototype driver), VFX.
- `src/game/` — gameplay: `input`, `player`, `race`, `raceHud`, `rally`, `cameraRig`, `juice`, `audio`, `ghost`, `paceNotes`, `lapSim`.

## Gameplay
- Handling constants live in `HANDLING` (`src/car/physics.ts`); tune with `lapSim` (`pnpm vitest run src/game/lapSim.test.ts --reporter=verbose`), whose `@human` bots set par: tidy = silver, drifting = gold, flat-out = bronze at best.
- Medal ratios are `MEDAL_RATIOS` in `src/game/race.ts`.
- Pars are per-biome `parSeconds`.
- The camera rig must keep the hairpin calmness p95 ≤ 0.2 short-side/s.
- The overlay stays < 0.3 ms.

## Rendering rules
- The scene target is a **non-colour RGBA8 cel buffer**, not RGB and never colour-managed: **R = recipe id**, **G = shade step 0–3** (from N·L, with the shadow-map term folded in so a cast shadow prints one step darker), **B = role flags** (road, car, dust, skid, key spot, occluder disc, terrain; sky is depth = far plane), **A unused**. Every lit mesh uses `toonMaterial()` from `src/render/materials.ts`.
- `toonMaterial({ recipe | role | vertexColors })` writes either one uniform recipe, the recipe named by a `BiomePrint.roles` slot, or per-vertex `aRecipe`/`aStepBias` attributes that the builders (terrain `shade()`, road, prop kit) author on the CPU. Recipe varyings are `flat`: an interpolated id invents whatever recipe sits between two corners in the table. `preparePrintRoot()` only smooths terrain normals and tags the TERRAIN flag; never guess a hue per fragment.
- `Biome.print` (required) is the contract in `src/core/types.ts`: paper tone, at most 64 `PrintRecipe` entries (C/M/Y levels 0/25/50/100%, optional solid K, four-recipe `steps` ladder), and named `roles`. Each biome authors its own table with `definePrint()`/`climb()` (`src/world/biomes/print.ts`), which rejects a ladder that moves any ink more than one level per step.
- Ladder discipline (the user has twice rejected drastic dark patches): step 0 = lit, 1 = turned, 2 = facing away, 3 = cast shadow only. Step 2 never reaches the ladder's deepest rung (`print.test.ts`). The step-1 recipe is what a broad slope looks like, so make it a calm two-ink tint; three inks at 50% print as grey confetti. Keep any one shade recipe under ~35% of a default frame (measure the cel target, as in `docs/prototype/README.md`).
- Two print passes (`src/render/printShader.ts`). PLATE runs at cel resolution: LUT lookup (64×4, `src/render/recipes.ts`, uploaded per map; LUT alpha = solid K, which PLATE routes to the solid key plate), registration, far step, depth/road/car key edges and per-pixel rule bits, packed into one RGBA8 texel. PRINT runs at print resolution: one plate tap + one paper tap, Ben-Day screens (positive below 50%, negative above, dot-gain radii precomputed on the CPU), hatch, occlusion disc, contact spot. Keep every neighbour tap and every per-pixel rule test in PLATE; PRINT is the fill-rate hot spot (`mediump` except the `fcWorld` maths, no colour-space include, no indexed local arrays). Solids never screen; lettering never goes through it.
- PRINT composites in display (sRGB) space: ink transmittances, paper and flat 25/50% tints are pre-encoded constants. Never mix encoded values to make a partial tint (a flat 50% mix of encoded inks turned the road teal); use the encoded flat constants.
- Registration: whole-texel, distinct slips per plate (C(-1,0), M(1,-1), Y(0,1)). A neighbour lends its plate only if it is ordinary scenery: never the car, a key spot, dust, skid, sky or a solid-K recipe.
- Print resolution: the scene stays at the ~270 px short-side cel target; PRINT runs at `printScale` × the cel, where `printScale` must divide the cel `scale` (else print pixels alternate in size and a cel-pitch grid shows across the screens). `printLayout()` (`src/render/printLayout.ts`) takes the smallest divisor with a print pixel ≤ 1 CSS px, under a 6M-fragment cap and the print cap; if none fits, the largest that does, down to ×1.
- Print cap: desktop is uncapped. Touch devices start at ≤×1 (Android) or ≤×2 (iOS, 60 Hz-capped) and `PrintGovernor` (`src/render/printGovernor.ts`) promotes ×1 → ×2 after ~3 s of vsync-capped, jank-free frames with CPU headroom, and demotes on sustained jank/half-rate; each demotion doubles the next promotion streak and two are final. No GPU timer queries. The Debug "Print" cycle (auto / ≤×1 / ≤×2 / ≤×3) overrides it.
- Dot pitch is in CSS px (Debug "Dots" fine 3 / medium 4 / coarse 5; default fine) and lands at 3–5 CSS px at DPR 1–3 under the default caps (`printLayout.test.ts`). A user print cap can break that: the cell never drops below 3 print px, so ≤×1 on a 3× phone makes fine and medium identical, and ≤×1 on a 1× desktop prints 9–15 CSS px dots. The HUD and the Dots button show the effective pitch. Key lines stay cel-pixel-wide and bold; hatch spacing follows the dot cell.
- Paper is baked at print resolution on resize; dots/hatch are world-anchored by `iso.screenOffset × printScale` (whole print pixels, so no crawl) and paper by `gl_FragCoord`. Anything sized in scene terms (occlusion disc, contact spot, grain) works in cel pixels. The far step is a terrain-only one-level drop of 100%/50% inks that never removes a 25% ink (`max(lv - 1, min(lv, 1))`), so it never shifts hue.
- The car is the hero. Its parts carry the CAR role flag, so all three plates come from one sample with zero registration, print flat/unscreened with a heavy role-flag keyline, and draw no depth window/halo. The contact shadow is a depth-tested ink spot oriented to the heading (`pipeline.setBlob`), always full ink: height shrinks it and dithers its rim, never greys it. PLATE flags only pixels within 1.1× its long radius. Don't reintroduce a grey blob mesh.
- The occlusion disc is drawn in the print pass from the OCCLUDER role and car depth: a K 45° screen fill, a heavy inked rim and a 1.3R echo ring, eased by `uOccStrength`. Occluder materials only dither and tag; they never paint grey key ink themselves.
- Road/dust/skid are role flags. The road deck is the shared flat rosette grey (no dots on the gameplay surface) with per-vertex shoulder, rut, chequer and kicker-timber recipes; dust is a Ben-Day puff with a `paper`-role core (never recipe 0, which is the road grey) and a key rim that fades by stepping recipes, is discarded after its last step and writes no depth; skids are tapered solid-key brush strokes that thin in stepped thirds. Both are excluded from registration, road-edge and depth-edge ink.
- HUD, minimap and SFX live on the device-resolution 2D overlay (`#fx`, `src/game/overlay.ts`), never through the low-res print pass. SFX sprites are baked once per word and scaled by `min(cssW, cssH)`. VRRROOM!/SKREEE! are small lettering-only puffs (no starburst): they spawn at the car's exhaust, drift away behind the car like smoke and fade within ~1 s, with a small pooled trail. WHAM! keeps its burst. No SFX word is ever drawn over the car. The overlay must stay under ~0.3 ms and early-outs when there is nothing to draw.
- Low-poly, flat-shaded (non-indexed geometry or `toNonIndexed()` + `computeVertexNormals()`), colour via vertex colours or material colour — no textures.
- Scenery is `InstancedMesh`, chunked into ~48 m spatial tiles so frustum culling works. Budget the **visible frame, not the scene**: at the default 30 m zoom with shadows off, ≤ ~150k triangles and ≤ ~120 draw calls (`renderer.info.render` after a frame). Total scene size only has to stay sane for build time.
- Background scenery needs a cheap far variant (≤ 24 tris, no shadow, no occluder `discard`); only props within ~25 m of the road get the full model and cast shadows.
- Prop bodies — not just their origins — must clear the road plus its 1.5 m shoulder; give `scatterPoints` a `footprint` or use `vergeOffset()` (see `props.test.ts` "scenery leaves the road clear").
- Units are metres, +Y up. Car is ~4 m long.

## Print contract (Phase 2b)

```ts
type PrintLevel = 0 | 1 | 2 | 3; // 0, 25, 50, 100% ink
interface PrintRecipe {
  c: PrintLevel; m: PrintLevel; y: PrintLevel;
  k?: boolean;                                  // solid key plate
  steps?: readonly [number, number, number, number]; // recipe ids, lit -> cast shadow
  hex?: string; name?: string;                  // documentation / debug readouts only
}
interface BiomePrint {
  paper: string;
  recipes: readonly PrintRecipe[];              // <= 64, indexed by the LUT
  roles: Partial<Record<PrintRoleName, number>>;
}
interface TerrainShade { recipe: number; bias: number } // Biome.terrain.shade() output
```

The default ladder (no `steps`) drops one coverage level per shade step — 100 → 50 → 25 → 0; a solid-K recipe stays K. Car parts print at step 0, so the shadow side is authored geometry (`carShadow` sill, K spots), not a ladder.

## Agent workflow
- **Implementation** is done by DeepSeek V4.1 Flash sub-agents (OpenCode), one *small* scoped task per thread, working from narrow, file-scoped briefs: one module or one concern per task, an explicit list of files it may touch, the contracts in `src/core/types.ts` it must honour, and concrete acceptance checks (`pnpm typecheck`, `pnpm test`, and for rendering a screenshot in `docs/prototype/`). Never hand one implementation thread a large multi-part phase; split it into sequential or parallel small tasks, because long threads lose the plot.
- **Research** is done by GLM 5.3; findings live in `docs/research/` and are applied by the implementation agent.
- **Review** is Claude Opus, after each implementation round. The reviewer covers:
  - **code**: correctness, contracts, perf budget.
  - **visual aesthetics**: it looks at the screenshots and the running game and judges the comic-print look, readability, and whether anything looks off-style or like the rejected look-alikes (art of rally, Absolute Drift).
  - once gameplay exists, **fun**: it plays the game and rates it.
- Cross-module changes (anything touching `src/core/types.ts`, or a shared render contract) are called out in the brief rather than discovered mid-task.
