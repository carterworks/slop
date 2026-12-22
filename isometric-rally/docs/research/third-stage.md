# Third stage: new alpine biome vs reversed layouts

Findings for the round-6 "next phase" item. Grounding read: [forest.ts](../../src/world/biomes/forest.ts), [desert.ts](../../src/world/biomes/desert.ts), [print.ts](../../src/world/biomes/print.ts), [jumps.ts](../../src/track/jumps.ts), [rally.ts](../../src/game/rally.ts), [lapSim.ts](../../src/game/lapSim.ts), the three world test files, [round-6.md](../reviews/round-6.md).

**Recommendation: build a third biome — "Alpine Pass", a snowy mountain pass — and make the rally forest → desert → alpine.** Reversed layouts are cheap but add zero new scenery, and round-6's stated ceiling is content: "the same two layouts … nothing new to see."

## 1. Third biome vs reversed layouts

A reversed control-point loop traces the same closed curve backwards (centripetal Catmull–Rom is reversal-symmetric), so terrain, print tables and props all stay valid. Only the *authored, directional* data breaks — and it is nearly a new stage's worth of wiring:

- **Jumps.** `JumpSpec` is index-based ([jumps.ts](../../src/track/jumps.ts)); the built lip (crest 0.8 m, kicker 1.25 m) rises into the point and drops away after, with a deliberately vertical drop face (tracks.test.ts skips `DROP_FACE 1.7`). Driven backwards, a kicker is a 1.25 m wall. Every reverse needs re-authored jump specs: old kickers demoted or moved onto what used to be the straight landing, old crests re-validated, because `expectJump`'s approach window (s−55…s−5) and landing window (s+8…s+50) swap roles.
- **Pars.** Re-run the lapSim bots per reverse (deterministic, but times differ).
- **PB / ghost keys.** `raceKey` is per map id (`isometric-rally:race:pb:<id>`, main.ts:234). A reverse must be a **new id** — otherwise old PBs and ghosts are records set in the wrong direction. A new id means the `Biome['id']` union, the `biomes` record, `SUBTITLES` and the test rows all change anyway: the same wiring a new biome needs, minus the art.
- **Pace notes: free.** `paceNotes()` derives L/R from the reversed curvature automatically.

**Cost:** ~2 tasks per reverse (def + jump specs + test rows; par + rally wiring) ≈ 4 tasks for both maps. **Freshness: none** — identical scenery; a player who golded both maps re-learns corner directions and nothing else, and round-6 explicitly names content as the 9/10 blocker. **Risk:** low (layout stats are direction-symmetric; props unchanged).

A third biome costs ~11 small tasks (below) and answers the actual blocker: a new print table, new prop families, a new layout with a different jump character. The print tuning risk (the twice-rejected dark patches) is real but the ladder rules in [print.ts](../../src/world/biomes/print.ts) plus a recipe-share check keep it contained. Keep "reversed forest/desert" in reserve as a cheap future bonus stage; do not spend the third stage on it.

## 2. The biome: Alpine Pass

**Candidates considered:**

- **Snowy mountain pass (pick).** Blue-violet snow completes the CMY triad — forest ≈ Y/C greens, desert ≈ Y/M warm, alpine ≈ C-led cool. A gold dusk sky band against blue snow is classic Ditko color-blocking.
- **Coastal cliff road.** The sea is one huge flat region, so the ~35% single-recipe cap forces constant swell/foam banding — and at the dimetric angle the sea mostly hides behind the horizon band, so the expensive banding barely reads. The readable ground is chalk/cream (drifts toward Absolute Drift's paper) or cliff grass (collides with forest). Reject.
- **Autumn canyon.** Rust/orange collides with desert's amber rock and ochre dirt families, and autumn reds muddy the hero (forest keeps red the car's alone). Reject.
- **Night city.** Wall-to-wall dark is the twice-rejected drastic-patch look, and night kills the sun-driven shade ladder. Reject.

**Look-alike firewalls.** Snow is C-tinted dots on the shared cream paper (`#F1E7C9` unchanged) — never flat paper-white, so it cannot read as Absolute Drift's minimal paper. Glint and drift patch fields (desert's `sandDrift` trick) plus heavy-keyline rock bands keep the frame from being a pastel low-poly white field (art of rally). No recipe family exceeds ~35% of a frame; step 1 is a single-ink C tint, the calmest broad-slope recipe in the game.

**Print table intent** (levels C/M/Y 0–3; shared furniture identical to both existing biomes):

| Role | c/m/y | Ladder (steps 0→3) | Note |
| --- | --- | --- | --- |
| `snowLit` | 1/0/0 | snowLit → snowMid(2/0/0) → snowShadow(2/1/0) → snowDeep(3/1/0) | one ink per step; broad faces live in C1–C2 |
| `snowGlint` | 0/0/1 | holds glint → falls to snowMid | warm sparkle patches, the anti-flat-field device |
| `ice` | 3/0/0 | → snowDeep | rare solid-C frozen patches |
| rock (4) | 1/1/2 … 3/2/2 | forest's warm-grey→plum ladder reused | props get authored snow caps |
| `dirtLit` (scree verge) | 2/1/2 | calm two-ink, colder than forest's ochre | |
| foliage (fir treeline) | 3/0/3 … | forest's ladder reused, sparse | below the snowline only |
| `skyTop` / `skyLow` | 0/1/3 / 0/0/1 | — | gold dusk band vs C snow |
| `dust` / `dustFade` | 2/0/0 / 1/0/0 | — | snow spray, cool tints in the existing slots |

Road/rut/shoulder/chequer/timber, crowd, sign, `skid`, car red (forest's solid RY — it pops hardest on snow), and `ghost` recipes are carried over unchanged. Extend `PrintRoleName` with `snowLit/snowMid/snowShadow/snowDeep/snowGlint` — desert set the precedent with its `sand*`/`cactus*` slots.

**Props (reuse-first).** Treeline firs via `pineGeometries`/`pineFarGeometries` with a colder `PinePalette` (builders are palette-driven, no geometry change); boulders via `decor.boulder` + far variant with snow-cap vertex tints; all rally furniture (`chevronGeometry`, tape/posts, spectators, `buildJumpFurniture`) shared. New geometry: only a **snowbank** — a low smashable mound at the shoulder using forest's bush smash-collider pattern — and a red-tip **marker pole** (re-shade `bleachedPostGeometry`). Sparse treeline should land at or under desert's ≤102 draws / 94k triangles, well clear of the 120/150k guide.

**Track character.** Highest elevation of the three (~45 m range vs forest 26, desert 30); narrowest road (default ~7.4, narrowing to ~6.4 in switchbacks); **4 hairpins** as one climbing switchback staircase (forest 2, desert 1) — the signature section; **3 cornice crests + 1 kicker** (forest is 2+2, desert 3+2), crest-dominant so the ridge falls away rather than a built ramp feel. Flow: long climbing straight → switchback ladder → fast descent ridge with the cornices. Gradients still ≤18%; spacing 20–50 m; distant legs ≥45 m apart.

**New mechanic: none in v1.** An `ice` surface kind would touch `HANDLING.grip/topSpeed`, `surface.ts`'s kind union and `RaceFrame` — cross-module physics for little gain. The snowbank smashables *are* the new feel: a soft, forgiving edge versus forest's solid trunks. Flag ice only as a possible follow-up if the user asks.

## 3. Build plan

Twelve tasks; each is one module or file. "P‖Q" = parallelizable.

1. **Contract slots** — extend `PrintRoleName` with the snow roles in [types.ts](../../src/core/types.ts). Cross-module; call it out in the brief. Acceptance: `pnpm typecheck`, existing tests green. (Alone; tiny.)
2. **Track spline** — new `src/world/biomes/alpine.ts` with control points/widths/elevation, no Biome export yet. Acceptance: a `tracks.test.ts` layouts row importing the def directly; length 1500–2000 m, spacing 20–50, far-distance ≥45, gradient ≤18% (drop faces excluded), elevation range ≥40, 4 hairpin-tight sections. (P‖4.)
3. **Jumps** — `jumpSpec` (3 crests + 1 kicker) + `registerJumps`. Acceptance: `expectJump` rows; `jumps.test.ts` alpine rows (drop ≥3 m, straight approach/landing, one 0.5–1.3 s hop, exactly 4 airborne phases per lap at 60/120/144 Hz). (After 2.)
4. **Print table** — alpine `PRINT` via `definePrint`. Acceptance: definePrint's load-time ladder validation plus direct-import `print.test.ts` rows (used roles resolve, step-2 never deepest). (After 1; P‖2.)
5. **Terrain height** — `baseHeight`: ridged relief + valley carve, band-limited to the 4–8 m LOD grid as in forest's `rawBaseHeight`. (After 2.)
6. **Terrain shade** — the `shade()` patch fields (glint/drift/scree/steep-rock); step-1 stays calm. Acceptance: the print.test terrain-shade pattern (valid recipe id, small bias). (After 4, 5.)
7. **Props: reuse families** — treeline, boulders, shared furniture, crowd, jump kit. (After 4, 5.)
8. **Snowbanks + marker poles** — the two new prop geometries, smash colliders, snow-spray via the dust roles. (After 7; small tail, can fold into 7 if it lands small.)
9. **Registration + wiring** — assemble the `Biome` (id `'alpine'`, name, seed, sky/fog/sun/hemi, parSeconds placeholder), extend the `Biome['id']` union, export from [index.ts](../../src/world/biomes/index.ts), add `SUBTITLES` entry, extend the per-biome test arrays. The union change lands **here, once**, so the `satisfies Record<Biome['id'], Biome>` record never has a red window. Acceptance: `pnpm typecheck` + full `pnpm test`; `?map=alpine` loads; screenshot in `docs/prototype/`.
10. **Par** — run the lapSim clean/drifty/human bots; set `parSeconds` (~75 s expected). Acceptance: careful bot ≈ bronze sanity (gold 0.985×, silver 1.03×, bronze 1.13× per `MEDAL_RATIOS` in race.ts — the 90/100/115% comment on `parSeconds` in types.ts is stale); rally fallback (80 s) no longer fires.
11. **Rally order** — `RALLY_STAGES = ['forest','desert','alpine']` in main.ts. Acceptance: `rally.test.ts`/`raceHud.test.ts` rows with 3 stages (stage tab 1/3…3/3, `splitDelta` at index 2); browser: a full three-stage rally ends on the rally card. (P‖10, after 9.)
12. **Visual tuning + budget** — measure recipe shares in the cel target (docs/prototype/README.md method): no recipe >35%, step-1 calm, no drastic dark patches; draws/triangles at the switchback hotspot ≤120/150k. Acceptance: shares + screenshots logged in `docs/prototype/`.

## 4. Rally integration

- **Order and key.** `RALLY_STAGES` (main.ts:178) becomes `['forest','desert','alpine']`; `rallyKey` gives `isometric-rally:rally:pb:forest+desert+alpine` — a new namespace, so old two-stage records persist untouched. No migration.
- **Pars and medals.** `createRally` is stage-count-agnostic: summed par ≈ 77.7 + 75.62 + ~75 ≈ **228 s (~3:48)** — right at round-6's "~3:45 with splits" target — and `medalTimes` are the `MEDAL_RATIOS` multiples of the sum. Nothing in [rally.ts](../../src/game/rally.ts) changes for three stages.
- **HUD is already generic.** `rallyCardState.stages` is set from `rally.stages.length` at draw time (main.ts:391), and the stage tab / finish actions go through `formatStageLine`/`formatFinishAction`. Verify "TAP FOR STAGE 3" and the 3/3 tab in the browser; no code change expected beyond the constant.
- **Splits.** Round-6's F3a (splits + `splitDelta` in rally.ts) is length-N and a prerequisite: a three-stage rally's tension story needs splits at indices 0–2. If F1–F5 have not landed yet, schedule F3a before task 11.
- **Per-map keys.** `raceKey` is per id, so alpine's PB/ghost start fresh automatically; the ghost just needs the `ghost`/`ghostDeep` roles authored in alpine's print table (task 4). `SUBTITLES` (main.ts:211) and the lapSim `courseFor` cache key off the new id with no further work.
