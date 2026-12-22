# Review round 7: the third stage, Alpine Pass, and the three-stage rally (commits 306f785..9aab16c)

Reviewer: Claude Opus. Method: headless Chrome (SwiftShader) against the dev server on :5280, driven from
Playwright.

- **Driver.** A fresh in-page port of `lapSim`'s `createBot(human)`. It drives the live stage through
  `__rally.setInput` and `__rally.step(1/120)`, so live colliders, snowbanks and auto-resets all apply.
  - It sees a 133 ms delayed view, dead-reckoned forward. The steer rate is 4 /s, clamped at 0.85, with
    0.18 s full-lock flicks.
  - The styles are drifty (plan 17), tidy (plan 14), careful (plan 9, 0.92 top) and flat (full throttle).
  - "Sloppy" is drifty with a 200 ms delay and steering noise 0.006.
  - The port is not bit-identical to round 6's: forest drifty is 76.25 here against 75.69 then.
    Compare within this round.
- **Rallies.** Each starts from a cold load, which now starts the rally itself. A synthetic
  `pointerdown` on the canvas, sent 1 s after each flag, walks the finish card on.
  - **Landscape, 844×390@3.** Five full three-stage rallies: drifty, tidy, careful, sloppy and flat-out.
    The drifty run sampled `renderer.info` every 0.5 s.
  - **Portrait, 390×844@3.** Two rallies back to back in one page: tidy, then drifty. The second one
    shows PB splits and deltas. `renderer.info` was sampled every 0.5 s.
- **Alpine poses.** Seven poses on the drifty line (s 300, 566, 835, 1113, 1462, 1700, 1830), in both
  orientations. Each has a screenshot plus recipe shares from a cel-target readback.
- **Cut tests.** I scanned all three tracks for road pairs that are close in space but far apart in `s`.
  On alpine I then drove three cuts straight across the terrain.
- **Occlusion sweep.** Every 8 m of forest and alpine, I counted OCCLUDER-flag pixels in the cel target.
- **Touch.** One CDP touch session from a cold load at 390×844, plus a resize while the debug Pause was on.
- **Build time.** `switchMap` timings and scene totals per biome.
- **Checks.** `pnpm test` (913 passed) and `pnpm typecheck` are green. `lapSim.test.ts --reporter=verbose`
  is green.

This round writes only this file. Scripts and screenshots stayed in the scratchpad.

## Fun: 8 / 10 (round 1: 5 → 6 → 7 → 8 → 8 → 8)

It is still an 8. I'm saying it plainly because round 6 predicted a 9 here.

The rally loop is now complete and good: three stages, about 3:50, a live STAGE tab, splits against
the best total, per-stage chips, a near-miss line, and a cut that ends the run. The shell is now 9-grade.

The new content is what holds it back. Alpine is the rally's finale, yet it is the flattest stage to
drive, and in the live game it hands out the wrong medals. I would replay the forest and the desert
immediately. Alpine is where my attention drifts.

**What got better (all verified).**

- **The rally is the front door.**
  - A cold load lands on forest stage 1 with `rally.current 0` and the STAGE 1/3 tab under the timer.
  - RALLY shows as the pressed tab in landscape and in the portrait menu.
  - The cards read "TAP FOR STAGE 2", then "TAP FOR STAGE 3", then "TAP FOR NEW RALLY".
- **Splits work.** On the second portrait rally, the desert card reads "RALLY 2:29.11 −4.44" in the
  FASTER colour. The final card reads "3:50.04 GOLD, PB −5.62, NEW BEST!" with three medal-filled chips
  (FOREST 1:16.25, DESERT 1:12.86, ALPINE 1:20.92). The chips fit at 390 px.
- **The card arms.** Every tap I sent at +1 s advanced exactly one step. No card was skipped.
- **Touch cold load.**
  - After 5.5 s untouched, the game sits in `countdown` at time 0 with audio off.
  - The first gas touch unlocks audio. The countdown runs and the car launches.
  - A slow 40 px drag steers, with the gas ring and steer anchor drawn.
- **Alpine is a genuinely new place.** The valley's fir treeline on blue C-dot snow is the best
  snow-scene print in the game, and the orange car pops on it.

### Measured rallies (landscape, live colliders, no ghost on the first rally)

| Style | Forest | Desert | Alpine | Total | Rally medal |
| --- | ---: | ---: | ---: | ---: | --- |
| Drifty | 76.25 gold | 72.87 gold | **80.93 silver** | 230.04 | gold, "GOLD BY 1.74" |
| Tidy | 78.53 silver | 75.03 silver | 82.10 silver | 235.66 | silver |
| Careful | 86.57 bronze | 81.70 bronze | 87.58 bronze | 255.84 | bronze |
| Sloppy drift | 81.50 bronze | 73.68 gold | 82.20 silver | 237.38 | silver |
| **Flat out** | 81.28 bronze | 80.85 bronze | **84.23 silver** | 246.37 | bronze |

The medal lines are:

- **Alpine** (par 82): gold 80.77, silver 84.46, bronze 92.66.
- **Rally** (par sum 235.32): gold 231.79, silver 242.38, bronze 265.91.

Portrait times are identical, as the sim is deterministic.

### What blocks a 9

1. **Alpine breaks the medal discipline in the real game (M1).**
   - **Flat-out reaches silver on alpine** at 84.23 against a silver line of 84.46. The rule is
     bronze at best, and lapSim's flat@human line is 85.83 bronze.
   - **The drifting human line misses gold by 0.16 s** at 80.93 against 80.77. lapSim's
     drifty@human line is 79.93, which is gold.
   - **The cause is the snowbanks, which `lapSim` does not model.**
     - Banks line both verges every 6–15 m.
     - A smash keeps 90% of the car's speed.
     - Flat-out bounces off them instead of ploughing into deep snow for 2.5 s and auto-resetting.
       In the live game it gets 46 hit frames and 0 resets; lapSim's flat line gets 4 resets.
   - **The good lines lose time to the banks too.** The drifty and tidy lines clip four banks each
     (KRAK! ×4, at s 1822–1887). That is where the third cornice lands straight into the final sweeper,
     and they lose ~1 s there.
   - The stage that should reward drifting most rewards mashing gas instead.
2. **Alpine is mostly straight road (F1).** I sampled curvature every metre of each track:

   | | Straight (\|k\| < 1/150) | Flick bends (\|k\| > 1/55) | Longest straight |
   | --- | ---: | ---: | ---: |
   | Forest | 44% | 19 | 257 m |
   | Desert | 47% | 16 | 164 m |
   | **Alpine** | **67%** | **6** | 258 m |

   - The ladder's three lanes are 220–300 m dead straights joined by four ~90° V's.
   - The descent is one straight with three crests.
   - The drifty bot banks 1,925 drift points here, against 3,825 in the desert.
   - It is the rally's longest stage and its last, and it asks the least of your thumbs. The signature
     switchbacks are four isolated flicks, not a sequence. The rally needs its finale to be the climax.
3. **The pass section reads as noise (A1, A2).** At s 835–1462, up on the pass, much of the frame is
   violet slab fields and olive confetti blobs. The valley and the forest stage read far better.

Fix M1, then F1a–F1c, then A1 and A2, and I expect to say "I'd replay immediately and tell a friend".
Every item is one small task.

## Aesthetics verdict: the alpine valley is on-style and lovely; the pass is too busy. There is no drastic dark patch, but A1 is the closest call yet.

**Alpine, measured.** These are recipe shares from the cel target, shadows off, at seven poses.

| Recipe | Landscape agg. range | Landscape max | Portrait max |
| --- | --- | ---: | ---: |
| snowMid (C50) | 15–31% | 31.1% (s 1113) | 25.2% |
| snowShadow (C50 M25) | 8.8–27.5% | **27.5%** (s 835) | **28.8%** (s 1830) |
| snowLit (C25) | 8.6–25% | 25.0% | 22.4% |
| rockLit + rockMid + rockShadow | — | 16.7% (s 835) | **25.9%** (s 1462) |
| snowGlint (Y50) | 0.9–8.5% | 8.5% | 10.4% |

- No recipe exceeds 35%.
- The step-3 rung (snowDeep) never fires with shadows off.

**The questions you asked me to judge.**

- **Is the `snowShadow` field a drastic dark patch? No, but it is the wrong recipe.**
  - By value, C50 M25 is a mid blue-violet, not navy. It never goes near black.
  - The real problem is in `alpineShade.ts`: `drift < DRIFT_SLAB` paints **lit, sun-facing ground**
    with `snowShadow`, the ladder's away-face recipe.
  - So the frame carries big violet "shadow" fields where the lighting has no shadow. They are 27–29%
    of a frame at the switchback hollows (s 835, 1462, 1830). The magenta screen in them makes them read
    as a bruise.
  - This is exactly the pattern the user rejected, only softened. Fix it before the user sees it (A1).
- **Do the trees read as trees? Yes. The blobs are rocks.**
  - The valley firs read crisply as firs: solid green cones with teal turns and keylined tips (see the
    stage-3 finish shot).
  - The olive/brown blobs on the pass are the **402 boulders and 121 outcrops**.
  - Their ladder is three inks at 25–50% (C25 M25 Y50, then C50 M25 Y50, then C50 M50 Y50). That prints
    as exactly the "grey confetti" the rules warn about, with only a partial keyline and no visible snow
    cap.
  - They read as shrubs, and they own 17–26% of the pass frames (A2).
- **The gold dusk: leave the sky alone.**
  - Alpine's identity reads without the horizon: blue snow, an orange car, and gold flecks.
  - The Y50 glint prints as flat gold shards on the crests by the verge. It is lively and on-voice, and
    it does not read as sand.
  - Spending a task on making the horizon visible would fight the fixed camera.
- **Occlusion circle: it never fires on alpine.**
  - Sampling every 8 m found **0** occluded poses on alpine. Forest has 6 (at s 864–1568).
  - Nothing tall stands between the camera and the road, so the signature disc never appears on this
    stage.
  - This is not a bug. A4 is an optional taste item.

**A visual bug.** Terrain pokes through the outer shoulder at switchback 4 (s ≈ 1462, the pass), as a
sawtooth of snow teeth along the road edge (A3).

**The standing constraints.**

| Constraint | Verdict |
| --- | --- |
| 1960s Ditko/Lee print | Yes. The alpine valley is the best of it. The pass needs A1 and A2. |
| Not like art of rally or Absolute Drift | Yes. The snow is C dots on cream, never white minimal, and the frame is dense with ink. |
| No drastic dark patches | Yes, but A1 is a shadow recipe used as a texture. Fix it. |
| Fine dots | Yes, at the default fine pitch in both orientations. |
| Dark occlusion circle | Works on forest. It never triggers on alpine (A4). |
| VRRROOM/SKREEE as exhaust puffs | Yes. SKREEE! trails behind the car through the alpine V's, and KRAK! letters off the car at bank smashes. |
| ≥ 100 fps on a mid-range phone | Not measurable here. The visible-frame budget passes: see the table below and M2. |
| Portrait and landscape | Both play and read. The rally card covers the car at the line in portrait too, which is fine. |
| Tap-hold gas, other finger steers | Yes, verified in the CDP touch session. |

## Code

- **Round-6 items, all correct.**
  - `finishTapArmed` is a pure helper with a test. It guards both the canvas tap and R.
  - `syncMapParam` stops a rally from leaving `?map=` behind.
  - `isRally` drives the pressed tab.
  - `rallyChips` reuses its objects, so it does not allocate per frame.
  - `proceedFromFinish` handles a void total.
- **Alpine code.**
  - The props, shade and terrain modules each have tests (alpineProps 450 lines).
  - `definePrint` enforces the ladders.
  - The biome sits in its own `alpineBiome.ts` to keep the import graph a DAG.
- **Visible-frame budget** (`renderer.info` every 0.5 s through whole rallies, shadows off):

  | | Landscape draws p90 / max | Tris max | Portrait draws p90 / max | Tris max |
  | --- | --- | ---: | --- | ---: |
  | Forest | 97 / 105 | 124.5k | **110 / 123** (s≈1576) | **158.1k** |
  | Desert | 78 / 89 | 82.5k | 94 / 102 | 94.7k |
  | Alpine | 75 / 84 | 93.5k | 83 / 90 | 95.2k |

  Alpine is well inside the 120 / 150k guide. Forest portrait's one hairpin is still slightly over, as
  in round 6 (M2).
- **Build time** (`switchMap`, desktop CPU):

  | | Build time | Meshes | Scene triangles |
  | --- | ---: | ---: | ---: |
  | Forest | 1.10 s | 672 | 532k |
  | Desert | 0.92–1.19 s | 686 | 502k |
  | Alpine | 0.86–1.10 s | 520 | 362k |

  Alpine is the cheapest stage to build. On a phone, expect a 3–4× freeze after the "TAP FOR STAGE n"
  tap; measure it with M2.
- **Shortcuts: there are none.**
  - The scan found close-but-far pairs only on alpine: lane 1 ↔ lane 3, saving up to 458 m, and the
    switchback lanes.
  - I drove three cuts across the terrain at full throttle:
    - lane 1 → lane 2 at x −40;
    - s 572 → 1100;
    - s 856 → 1380.
  - Every one ended in a stall 16–35 m off the road, or in the 2.5 s deep-snow auto-reset back onto the
    road the car left. None gained anything.
  - **Why.** `surface.sampleInto` resolves `s` on the hinted branch (`localS`), so a car crossing to
    another lane stays "deep" relative to its own lane, and `resetToTrack` puts it back there.
  - `race.ts`'s `CUT_SLACK` warp check only runs on sector-boundary frames, so it almost never fires.
    That is harmless: the hinted branch is the real guard. T2 pins that guard with a test.
- **Paused-resize blank (debug only, confirmed).** `overlay.update` runs only inside `step()`, and a
  resize clears the overlay canvas. While Debug Pause is on, a resize therefore drops the timer and the
  STAGE tab until unpause (N1).

## Must fix

**M1. Alpine's medals are wrong in the live game: flat-out gets silver, drifting misses gold.**

Do it in this order: T1, then M1a, then M1b. Each is small.

- **M1a. Snowbanks scrub real speed.**
  - **Change.** Give `ColliderSpec` an optional `keep?: number`, a per-prop override of
    `COLLIDE.smash.speedKeep`. Set the alpine banks to `keep: 0.75`, and leave marker poles and forest
    bushes on the default 0.9.
  - **Cross-module.** This touches `src/car/collide.ts` and the collider plumbing in
    `src/world/colliders.ts`. Say so in the brief.
  - **Acceptance.**
    - `collide.test.ts`: a smash with `keep 0.75` leaves 75% of the speed, and one without it leaves 90%.
    - With the T1 driver, the alpine flat-out lap is ≥ 84.96 s (silver + 0.5), and still bronze.
  - **Files:** `src/car/collide.ts`, `src/car/collide.test.ts`, `src/world/colliders.ts`, and the bank
    spec line in `src/world/biomes/alpineProps.ts` (`placeSnow`).
- **M1b (after M1a). Run-off after the last cornice.**
  - **Change.** In `placeSnow`, place no snowbank on the **outside** verge of the final sweeper:
    - the window runs from the third crest (`jumpSpec` point 56) to control point 59;
    - resolve it with `track.nearest` of those points, not a hard-coded `s`, because F1 moves the
      track;
    - take the outside from the sign of the curvature.
  - **Acceptance.**
    - An `alpineProps.test.ts` row: no bank collider sits on the outside within that window.
    - With the T1 driver, the drifty alpine lap has 0 smashes in the window and earns **gold**. The tidy
      lap stays silver.
  - **Files:** `src/world/biomes/alpineProps.ts`, `src/world/biomes/alpineProps.test.ts`.

**M2 (carried). The phone frame-rate run.**

- It still needs a device. Measure ≥ 100 fps at print ×1 on a mid-range Android, in portrait, at forest
  s≈1576 (123 draws / 158k triangles, the one hotspot over the guide) and at alpine s≈835.
- Also time the stage-switch freeze after "TAP FOR STAGE 2".
- Record both in `docs/prototype/README.md`.
- Cut geometry only if it fails: forest-only `pine-far` density beyond 60 m of the road.

## Tooling (enables M1 and F1c)

**T1. A live-game bot for acceptance checks.**

- **Change.**
  - Export `createBot` and `BOTS` from `src/game/lapSim.ts`.
  - Add `__rally.autoLap(style, { human: true, delay: 0.133 })`, a dev-only helper. It:
    - pauses;
    - drives the loaded stage with that bot via `setInput` and `step(1/120)` until `finished`;
    - returns `{ time, medal, valid, smashes, deepSeconds }`.
  - Its `BotView` comes from `player.state` and `player.sample`.
  - This makes "in the real game, with colliders" checks reproducible for implementers. Today only the
    reviewer has a harness.
- **Acceptance.**
  - `pnpm test` is green.
  - In the browser on `?map=alpine`, `await __rally.autoLap('drifty')` returns a finished, valid lap
    within ±0.5 s of this review's 80.93. The round-7 port differs slightly from lapSim's observer
    timing.
- **Files:** `src/game/lapSim.ts` (exports only), `src/main.ts` (the `__rally` block only).

**T2. Pin the anti-cut guard.**

- **Change.** Add a test where a car driven straight off alpine lane 1 toward lane 2 (from
  x −40, z −86 to x −30, z −140) never advances `player.sample.s` by more than its speed allows. Its run
  is then auto-reset back onto lane 1, or it stalls; either way the lap is not shortened.
- **Acceptance.** The new test is green.
- **Files:** `src/game/player.collide.test.ts`, or a new `src/game/cut.test.ts`.

## Aesthetics items

**A1. Slabs get their own lit recipe; `snowShadow` goes back to away faces only.** *(highest visual gain, tiny)*

- **Change.**
  - Add `snowSlab` (C25 M25, a pale lavender) to `ALPINE_PRINT` with
    `steps: climb('snowSlab', 'snowShadow', 'snowShadow', 'snowDeep')`.
  - Add a `snowSlab` role. That changes the `PrintRoleName` union in `src/core/types.ts`, which is
    cross-module: call it out.
  - In `alpineShade`, the `drift < DRIFT_SLAB` branch writes `snowSlab` instead of `snowShadow`.
- **Acceptance.**
  - `print.test.ts` ladder rules are green.
  - `alpineShade.test.ts`: the slab branch returns `snowSlab`.
  - In the README's six-pose sweep, `snowShadow` stays ≤ 15% and `snowSlab` < 30% in every pose, both
    orientations.
  - Screenshots `docs/prototype/r7a1-pass-{landscape,portrait}.png` at s≈835.
- **Files:** `src/core/types.ts` (one union member), `src/world/biomes/alpinePrint.ts`,
  `src/world/biomes/alpineShade.ts`, and its test.

**A2 (after A1, same table). Rock that reads as rock.**

- **Change.**
  - Replace alpine's three-ink rock ladder with a warm two-ink one, one ink per step:
    1. `rockLit` M25 Y25;
    2. `rockMid` M50 Y25;
    3. `rockShadow` C25 M50 Y25;
    4. `rockDeep` C50 M50 Y25.
  - Make the boulder's snow-cap stone (the third stone, `alpineProps.ts` ~line 85) print `snowLit` on
    its top face, so every boulder carries a visible white-blue cap.
- **Acceptance.**
  - `print.test.ts` is green.
  - A 1:1 crop of an outcrop at s≈835 shows a snow cap and no grey confetti:
    `docs/prototype/r7a2-rock.png`.
  - The rock share stays ≤ 26% at s 1462 portrait.
- **Files:** `src/world/biomes/alpinePrint.ts`, `src/world/biomes/alpineProps.ts` (cap recipe only).

**A3. Terrain pokes through the shoulder at switchback 4 (s≈1462).**

- **Change.** Find whether the lattice rises above the outer shoulder ribbon there, and carve it, or
  extend the shoulder's ground blend for tight outer edges.
- **Acceptance.**
  - A screenshot at s≈1462 in landscape shows a clean shoulder edge.
  - `terrainMesh.test.ts`: drawn terrain ≤ shoulder height plus ε within the shoulder band at that
    corner.
- **Files:** `src/track/terrainMesh.ts`, or `src/track/roadMesh.ts`, plus its test.

**A4 (optional, taste).** A few near-verge firs on the camera side of the valley straight
(s 1700–1948 and 0–150) would bring the occlusion disc back to alpine once a lap. Do it only if the user
wants the signature on every stage.

**A5 (carried, taste call).** The desert hardpan as earth-orange. Do it only if the user agrees.

## Fun items, ranked by gain per effort

**F1. Give alpine a rhythm.** *(the 9 blocker; three small tasks, sequential)*

Move existing control points only and add none, so `jumpSpec` indices stay valid.

- **F1a. Esses on the climbing straight.**
  - **Change.** Bend control points 11–18 (x≈−215, z 144 → −60) into a three-bend ess:
    - radius 30–45 m;
    - swinging up to ~20 m west, where nothing lies within 45 m;
    - grades ≤ 18%.
  - **Acceptance.**
    - `tracks.test.ts` and `jumps.test.ts` are green.
    - A new `tracks.test.ts` row says alpine has ≥ 9 flick bends (`|k| > 1/55`, counted with
      re-arm at `|k| < 1/120`) and ≤ 60% straight (`|k| < 1/150`).
  - **Files:** `src/world/biomes/alpine.ts`, `src/world/tracks.test.ts`.
- **F1b (after F1a). A kink in lane 3.**
  - **Change.** Pull lane 3's middle (points 39–42) south into a bulge of ~18 m, away from lane 2, so
    the 300 m top lane becomes a left-right-left.
  - **Acceptance.** As F1a, with ≥ 11 flick bends, ≤ 55% straight and the 45 m far-distance floor.
  - **Files:** `src/world/biomes/alpine.ts`, `src/world/tracks.test.ts`.
- **F1c (after F1b, M1 and T1). Re-par alpine.**
  - **Change.** Re-run `lapSim` and set `parSeconds` so clean@human is silver and drifty@human is gold.
    Then check in the live game with `__rally.autoLap`:
    - drifty is gold;
    - tidy is silver;
    - flat is bronze, at least 0.5 s outside silver.
  - **Acceptance.** `lapSim.test.ts` is green, and the three live results are recorded in
    `docs/prototype/README.md`.
  - **Files:** `src/world/biomes/alpineBiome.ts`, `src/game/lapSim.test.ts` (only if a bound moves),
    `docs/prototype/README.md`.

**N1 (nit, debug only). Redraw the overlay on a paused resize.**

- **Change.** Give the overlay a `redraw()` that repaints its last frame with dt 0. `applyResize` calls
  it while `paused`.
- **Acceptance.** With Debug Pause on, rotate 390×844 to 844×390. The timer and the STAGE tab are still
  drawn.
- **Files:** `src/game/overlay.ts`, `src/main.ts` (`applyResize`).

## Parallel batches

The hotspots:
- `alpine.ts`: F1a, F1b;
- `alpinePrint.ts`: A1, A2;
- `alpineProps.ts`: M1a (bank spec line), M1b (`placeSnow` window), A2 (cap recipe);
- `main.ts`: T1 (`__rally`), N1 (`applyResize`).

1. T1 (`lapSim.ts` exports, `__rally`) ‖ A1 (types union, alpine print and shade) ‖ A3 (terrain/road
   mesh) ‖ T2 (test only) ‖ M2 (device run, no code).
2. M1a (`collide.ts`, `colliders.ts`, bank spec) ‖ F1a (`alpine.ts`) ‖ A2 (after A1; print table and
   the cap line, far from `placeSnow`) ‖ N1 (`overlay.ts`, `applyResize`, far from T1's block).
3. M1b (after M1a; `placeSnow`) ‖ F1b (after F1a).
4. F1c (after M1b, F1b and T1).
5. A4 and A5, whenever the user decides.

## Notes for the next round

- **Live numbers differ from lapSim on alpine** because lapSim has no props. After T1, judge medals
  with `__rally.autoLap`, not lapSim alone.
- **The cel-target G channel is `step / 3`.** Resolve the step with `round(G / 85)` when you measure
  recipe shares; `G` itself is not 0–3.
- **The occlusion sweep** reads the cel target with `renderer.readRenderTargetPixels(pipeline.target, …)`
  and counts pixels with `B & 32`.
- **The cut scan** samples every 4 m and lists pairs closer than 70 m with an `s` gap over 120 m,
  excluding the start/finish wrap.
- **Frame rate** is still not measurable here (SwiftShader). M2 needs a phone.
