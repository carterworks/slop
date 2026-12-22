# Review round 8: alpine rhythm, live medal checks, sandstone and slabs (commits 4e0815c..d35c590)

Reviewer: Claude Opus. Method: headless Chrome (SwiftShader) against the dev server on :5280, driven from
Playwright.

- **Two drivers, both live, with colliders, snowbanks and auto-resets.**
  - **Mine.** The reviewer's own in-page human controller (the round-6/7 port). It sees a 133 ms
    delayed view, dead-reckoned forward. Steering is rate-limited to 4 /s and clamped at 0.85, with 0.18 s
    full-lock flicks.
    - The styles are drifty (plan 17), tidy (plan 14), careful (plan 9, 0.92 top) and flat-out.
    - "Sloppy" is drifty with a 200 ms delay and steering noise 0.006.
  - **The shipped bot.** `__rally.autoLap(style, {human: true, delay})` with delays of 0.133 and 0.2 s.
  - Both drivers are deterministic. Repeating a run gives the same time to 0.01 s, and so does a
    portrait run.
- **Rallies.** Each started from a cold load and was walked through its cards with a canvas
  `pointerdown`.
  - **Landscape, 844×390@3.** Five full rallies: drifty, tidy, careful, sloppy and flat-out.
  - **Portrait, 390×844@3.** Two rallies back to back, tidy and then drifty, from the RALLY menu.
    `renderer.info` was sampled every 0.5 s.
- **A/B builds.** Two older commits were extracted with `git archive` into the scratchpad and served on
  spare ports:
  - `802da2b`, before A3, to compare the forest and desert verges;
  - `29a48f7`, F1c before A2, to re-check the recorded alpine medals.
- **What-if runs.** Some live runs on HEAD had colliders mutated in the page: banks removed in
  windows, or `keep` changed. This was to size the fixes below. No repo code was changed.
- **Poses.** Twelve landscape and nine portrait poses across all three stages. Each has a screenshot, a
  cel-target recipe share and an occlusion count.
- **Touch.** A CDP touch session from a cold load at 390×844.
- **Build time.** `switchMap` timings, twice per biome.
- **Checks.** `pnpm test` (925 passed) and `pnpm typecheck` are green.

This round writes only this file. Scripts and screenshots stayed in the scratchpad.

## Fun: 8 / 10 (round 1: 5 → 6 → 7 → 8 → 8 → 8 → 8)

It is still an 8, but only because of the medal ladder.

The driving on alpine is now 9-grade:

- The esses on the climb and the lane-3 kink turned the finale into a thumb stage. My drifty line banks
  **3,895 drift points on alpine, against 1,925 in round 7**, level with forest (4,362) and desert
  (4,494).
- Switchback 1 now lets a slide unwind.
- The run-off after the last cornice works: the clean line no longer smashes banks there.

I would replay this rally immediately.

I would not yet tell a friend, because the finale's medals tell them the wrong thing:

- **Tidy driving earns alpine gold.**
- **Mashing the gas earns alpine silver.**
- Which one you get depends on where the snowbanks happened to land.

The game promises "drift to win", and the last stage breaks that promise. A1 and A2 also left the alpine
palette louder and pinker than round 7's (see Aesthetics).

**What blocks a 9.**

1. **The alpine ladder is soft, and it depends on the random seed (M1).** See the tables below.
   - With my controller, tidy is **84.60 GOLD**, 0.41 s inside the 85.01 line. Flat-out is
     **88.18 SILVER**, 0.71 s inside the 88.89 line.
   - With `autoLap` on HEAD, flat-out is **87.72 silver** at a 133 ms delay and **87.82 silver** at
     200 ms.
   - The F1c commit recorded 90.08 bronze. I reproduced that exactly at `29a48f7`.
   - **A2 broke it.** `alpineBoulderGeometry` draws different numbers from the shared `ctx.rng`
     than `forestTreeDecorGeometries` did. `placeSnow` runs after `placeRock` on the same stream, so
     **every snowbank and pole moved**, and flat-out gained 2.4 s.
   - Even at F1c, flat-out with a 200 ms delay was **87.38 silver**.
   - **Why flat-out is so close.** The banks act as a crash barrier that keeps the flat-out car on the
     road through the switchbacks.
     - Scrubbing more speed (`keep` 0.6) does not help. Flat-out ran 87.25 / 88.80 / 88.38.
     - **Removing the banks from the switchbacks and the ess** does help. Flat-out drops to
       **88.6–89.8** while the drifty and clean lines move by < 0.3 s.
2. **Alpine now reads pink and red (A1, A2).** See the verdict below.

Fix M1 and A1, and I expect a 9. Everything else is polish.

### Measured rallies (landscape, my controller, live colliders)

| Style | Forest | Desert | Alpine | Total | Rally medal |
| --- | ---: | ---: | ---: | ---: | --- |
| Drifty | 75.69 gold | 72.78 gold | 82.28 gold | 230.75 | gold |
| Tidy | 78.31 silver | 74.87 silver | **84.60 gold** ✗ | 237.78 | silver (1.75 outside gold) |
| Careful | 86.40 bronze | 81.63 bronze | 93.34 bronze | 261.37 | bronze |
| Sloppy drift | 78.51 silver | 73.54 gold | 83.22 gold | 235.27 | gold |
| Flat out | 81.45 bronze | **77.90 bronze** (by 0.01) | **88.18 silver** ✗ | 247.53 | bronze (by 0.72) |

The medal lines are:

| | Gold | Silver | Bronze |
| --- | ---: | ---: | ---: |
| Forest | 76.53 | 80.03 | 87.80 |
| Desert | 74.49 | 77.89 | 85.45 |
| Alpine (par 86.3) | 85.01 | 88.89 | 97.52 |
| Rally | 236.03 | 246.81 | 270.77 |

The portrait rallies give the same times. The second portrait rally's final card reads "3:50.75 GOLD,
PB −7.03, NEW BEST!", with three gold chips that fit at 390 px.

### `autoLap` matrix (HEAD, live)

| Stage | drifty .133 | drifty .2 | clean .133 | clean .2 | flat .133 | flat .2 |
| --- | --- | --- | --- | --- | --- | --- |
| Alpine | 84.31 G (8 smashes) | 83.70 G | 85.53 S | 85.33 S | **87.72 S** ✗ | **87.82 S** ✗ |
| Forest | 76.18 G | 77.63 S ✗ | 78.53 S | 79.18 S | 81.28 B | **78.84 S** ✗ |
| Desert | 74.17 G | 72.79 G | 75.03 S | 75.83 S | 80.91 B | 80.63 B |

- **The drifty bot is chaotic, as the implementers said.** Its alpine drifty lap is 84.57 at F1c, 84.31
  on HEAD and 83.70 at a 200 ms delay. Mine is 82.28.
  - **Where `autoLap` drifty loses time:** 8 smashes, at s 502–526 (the last ess flick, a bank and two
    poles) and **s 1892–1900**.
  - **s 1892–1900 is just past M1b's run-off window**, which ends at control point 59 (s 1886). The
    drifting car is still sliding wide there.
- **Forest flat-out at a 200 ms delay is silver,** 1.2 s inside the line. That is the same weakness at
  a smaller size (M2).

### What-if runs on alpine (banks removed at runtime, both verges; a guide, not an implementation)

| Variant | auto drifty .133 / .2 | auto clean | auto flat .133 / .2 | my tidy | my flat |
| --- | --- | ---: | --- | ---: | ---: |
| HEAD | 84.31 / 83.70 | 85.53 | 87.72 / 87.82 | 84.60 | 88.18 |
| Run-off extended to s 1925 | 83.90 / 83.70 | 85.46 | 87.31 / 87.29 | 84.60 | 87.43 |
| Bank keep 0.6 | 84.73 / 83.83 | 85.53 | 87.25 / 88.80 | 84.60 | 88.38 |
| Switchbacks clear + run-off | 83.98 / 83.70 | 85.53 | 88.92 / 88.99 | 84.60 | 88.84 |
| **Switchbacks + ess + run-off** | 84.17 / 83.70 | 85.53 | **89.66 / 88.63** | 84.60 | **89.58** |
| No banks at all | 83.74 / 83.55 | 85.53 | 89.76 / 88.63 | 84.60 | 89.58 |

With the last-but-one variant and **par 85.5**, the lines are gold 84.22, silver 88.07, bronze 96.6.
Every row then lands right:

- **Gold:** my drifty, my sloppy and both `autoLap` drifty runs. The 133 ms run is marginal at 84.17.
- **Silver:** my tidy and both clean runs.
- **Bronze:** all three flat runs, at least 0.56 s outside silver.

## Aesthetics verdict: the A3 verge is invisible on forest and desert (good). Alpine's rocks now read as rock, but the pass has swung loud: pink slab fields and red three-ink boulders. There are no dark patches.

**Your A3 question: does the wider flat verge change forest or desert? No.**

- I compared screenshots and cel shares at forest s 400 / 1100 / 1568 and desert s 330 / 470 / 900
  against `802da2b`, in landscape.
- Every recipe share is within 1.6 points. The largest is forest s 1100, where grassMid goes from 22.0
  to 20.1 and grassLit from 6.8 to 8.4: the uphill verge now prints one lit facet wider.
- The screenshot pairs differ only in that sliver of verge shading. The car, the road edge, the berms
  and the trees are identical.
- The occlusion counts are identical, to within 1%.
- The driving is identical with my controller: desert flat 77.88 → 77.90 and forest flat 81.46 → 81.45,
  with drifty and tidy unchanged.
- Keep it.

**Alpine, measured** (cel shares, shadows off):

| Pose | snowSlab | snowShadow | Rock (lit+mid+shadow) | snowLit | Top recipe |
| --- | ---: | ---: | ---: | ---: | --- |
| L 480 (ess) | 8.7 | 9.2 | — | 16.1 | snowMid 25.5 |
| L 835 (sw 2) | 16.2 | — | ~11 | 22.3 | snowMid 23.7 |
| L 1300 (kink) | 15.4 | — | ~12 | 22.8 | snowLit 22.8 |
| L 1462 (sw 4) | 16.7 | — | — | 16.2 | snowSlab 16.7 |
| L 1830 (final) | 14.0 | — | — | 11.4 | snowMid 21 |
| P 1300 | **20.7** | — | 12.5 | 20.6 | snowSlab 20.7 |
| P 1830 | 14.7 | 8.3 | **~15+** | 5.3 | snowMid 20.3 |
| L 566 (sw 1) | 7.3 | — | — | **34.6** | snowLit 34.6 |

- Every recipe is under 35%. snowLit at switchback 1 is the closest, at 34.6%.
- snowShadow is now ≤ 9.2% everywhere: A1 did what it was asked.

**What the eye sees.**

- **The boulders work as objects.** A2's paper caps on the up-facing facets give every stone a crisp
  white snow cap with a keyline. They read as rock in snow, not as shrubs.
- **The boulder bodies are still three-ink confetti.** A2 did not ship the two-ink ladder that round 7
  specified.
  - `rockLit` is still C25 M25 Y50, and `rockMid` is now C25 M50 Y50. At 1:1 they print as
    red/magenta/yellow speckle with CMY registration fringes.
  - At pose scale they read as rust-red blocks.
  - The steep-face terrain uses the same ladder. In the portrait finish card, bottom left, a whole rock
    rib prints as a big red field.
- **The slab fields read pink, not lavender.**
  - C25 M25 prints as an alternating magenta/cyan checker with navy overlaps. On screen it reads as
    candy-pink.
  - It covers 14–21% of the pass and valley frames.
  - Together with the red rocks and the gold glint shards, the alpine finale is now the busiest
    palette in the game. Round 7's best snow print, blue C-dots on cream with green firs, is crowded
    out.
  - Neither is dark, and neither is the rejected look. It is simply too loud for snow.

**The standing constraints.**

| Constraint | Verdict |
| --- | --- |
| 1960s Ditko/Lee print | Yes on forest and desert. Alpine is on-print but over-inked (A1, A2). |
| Not like art of rally or Absolute Drift | Yes. Dense screens and keylines everywhere, never white minimalism. |
| No drastic dark patches | Yes. The darkest field is the 9% `snowShadow` on away faces. |
| Fine dots | Yes, at the default fine pitch in both orientations. |
| Dark occlusion circle | Works on forest. On alpine it shows only at prop edges (OCCLUDER hidden 2–9%); A4 is still optional. |
| VRRROOM/SKREEE as exhaust puffs | Yes. Small lettering puffs trail behind the car, and WHAM! bursts sit clear of it. |
| ≥ 100 fps on a mid-range phone | Not measurable here (SwiftShader). The visible budget passes except forest portrait (M3). |
| Portrait and landscape | Both play and read. Card chips fit at 390 px. |
| Tap-hold gas, other finger steers | Yes (CDP session, below). |

## Code

- **T1 `autoLap`.**
  - It is correct, deterministic and resets smashed props through `restartRun`.
  - It reuses lapSim's observer ring buffer faithfully.
  - **Nit:** a finished bot lap goes through the normal finish path (`saveGhostPb`). An implementer who
    runs it in their everyday browser overwrites their own PB and ghost with a bot's (N1).
- **T2 anti-cut test.** It is a sound guard on the hinted branch.
- **M1a `keep`.**
  - The plumbing is minimal and correct: `ColliderSpec` → `PropCollider` → `CollideCircle`.
  - It is tested at 0.75 and at the default.
- **M1b run-off.**
  - It resolves through the track, and it skips banks **after** drawing their random numbers, so the
    layout is preserved. That was good practice.
  - **The window is ~15–40 m short.** The drifting line still smashes banks and poles at s 1892–1908.
    The window ends at control point 59 (s 1886). It should end at point 60 (s 1913) plus the car's
    slide-out (M1b below).
- **A1** follows the contract, with the role union called out and the ladders passing `print.test.ts`.
- **A2.**
  - **The process bug.** The new boulder builder changed how many random numbers `placeRock` draws.
    That re-laid every later prop on alpine, banks included, and silently broke F1c's measured medals.
  - **`rockDeep.hex` is `#007171`**, a teal that has nothing to do with C100 M50 Y50 (debug readout
    only).
  - The specified two-ink ladder was not applied (A2 below).
- **A3** is a careful fix: `FLAT = SHOULDER + 3`, `BLEND` shortened so the carve still ends 16 m out,
  and the berm band moved with it. It is tested in `ground.test.ts` and `terrainMesh.test.ts`.
- **F1a–c** move control points only, so the jump indices hold. The curvature rows in
  `tracks.test.ts` are a good guard.
- **N1 (round 7).** `overlay.redraw()` factors the painter out cleanly, with no per-frame allocation.
- **Visible-frame budget** (portrait, 0.5 s samples through two rallies):

  | | Draws p50 / p90 / max | Tris p90 / max |
  | --- | --- | --- |
  | Forest | 95 / 110 / **122** | 129k / **158k** (s≈1580) |
  | Desert | 80 / 94 / 102 | 85k / 94k |
  | Alpine | 70 / 84 / 93 | 86k / 96k |

  These are the same as round 7. Forest portrait's one hairpin is still just over 120 draws / 150k
  triangles. Landscape alpine poses are 55–71 draws and ≤ 69k triangles.
- **Build time** (`switchMap`, desktop, busy machine):

  | | Build time | Meshes | Scene triangles | Colliders |
  | --- | ---: | ---: | ---: | ---: |
  | Alpine | 1.00–1.38 s | 522 | 362k | 1,904 |
  | Desert | 1.13–1.32 s | 686 | 502k | 3,545 |
  | Forest | 1.25–1.31 s | 671 | 532k | 4,952 |

  These are within noise of round 7.
- **Touch cold load (390×844).**
  - The game sits in `countdown` with audio off for 5.5 s untouched.
  - The first gas touch unlocks audio, and the countdown releases at 3.0 s.
  - A slow two-finger steer drag reaches steer −0.56.
  - Releasing gas coasts.
  - All as in round 7.

## Must fix

**M1. The alpine medal ladder: stable, flat-out bronze, tidy silver.** Do these in order: M1a, M1b,
M1c. Each is small.

- **M1a. Banks and poles get their own random stream.**
  - **Change.** In `alpineProps.ts`, make `placeSnow` draw from its own seeded generator,
    `mulberry32(SNOW_SEED)` from `src/core/rng.ts`, instead of
    `ctx.rng`. A rock or fir change can then never move a bank again.
    - `SNOW_SEED` is a module constant, for example `0xa1b1e5 ^ 0x5e0b5`. Don't import `alpine` from `alpineBiome.ts`: that file imports this one. Don't touch `BiomePropContext` or `types.ts`.
  - **Acceptance.** A new `alpineProps.test.ts` row: build props twice, once with `ctx.rng` advanced
    by 1,000 extra draws before the build. The bank and pole collider lists must be identical.
  - **Files:** `src/world/biomes/alpineProps.ts`, `src/world/biomes/alpineProps.test.ts`.
  - **Note:** this re-lays the banks once, so don't judge medals until M1c.
- **M1b. Let flat-out fall off the switchbacks.**
  - **Change.** Generalise `runOffSpan` into a list of windows, and skip **outside** banks in each.
    Skip them late, after their random draws, as M1b did. The windows are:
    - each switchback, control points 19, 27, 35 and 46, ±25 m of arc around `track.nearest` of the
      point;
    - the last ess flick, control points 15–17;
    - the run-off, extended to **control point 60**. Also drop the poles there, as today.

    Resolve every window through `track.nearest`, never a hard-coded `s`.
  - **Acceptance.**
    - `alpineProps.test.ts`: no outside bank collider sits inside any window.
    - `autoLap('clean')` has 0 smashes after s 1880.
  - **Files:** `src/world/biomes/alpineProps.ts` and its test.
- **M1c. Re-par alpine against the full matrix.**
  - **Change.** Run `autoLap` drifty, clean and flat × delays 0.133 and 0.2 on `?map=alpine`. Set
    `parSeconds` so that:
    - both drifty runs are gold;
    - both clean runs are silver;
    - both flat runs are bronze, at least 0.5 s outside silver.

    My what-if suggests about **85.5**. If no par satisfies all six, report the six times and stop;
    don't loosen the rule.
  - **Acceptance.**
    - The six results, plus the par, are recorded in `docs/prototype/README.md`.
    - `lapSim.test.ts` is green. Move its alpine bound only if it has to.
  - **Files:** `src/world/biomes/alpineBiome.ts`, `docs/prototype/README.md`, and
    `src/game/lapSim.test.ts` only if needed.

**M2. Forest flat-out is silver at a 200 ms delay (diagnosis only).**

- **Change.** No code change. Run `autoLap('flat', {delay: 0.133})` and `{delay: 0.2}` on forest and log
  the race's sector splits. Find where the 0.2 s run gains 2.4 s: a cut corner, a bush wall, or a
  missed reset.
- **Acceptance.** A short note in `docs/research/forest-flat.md` with the s-range and its cause, and one
  proposed small fix. Don't re-par forest: its drifty gold margin is only 0.84 s.
- **Files:** `docs/research/forest-flat.md` only.

**M3 (carried). The phone frame-rate run.** Still waiting on you: forest portrait s≈1580 (122 draws,
158k triangles) and alpine s≈835, at print ×1 on a mid-range Android. Also time the stage-switch
freeze. Record both in `docs/prototype/README.md`.

## Aesthetics items

**A1. Slabs become an accent, not a field.** *(highest visual gain, tiny)*

- **Change.** In `alpineShade.ts`, lower `DRIFT_SLAB` from −0.24 until `snowSlab` is ≤ 10% in every pose
  (start at −0.32). Keep the C25 M25 recipe: a few small lavender patches are lovely, and acres of them
  read pink.
- **Acceptance.**
  - Run the README pose sweep at s 480, 835, 1300, 1462 and 1830, in both orientations: `snowSlab`
    ≤ 10%, and `snowLit` ≤ 35% (watch s 566, which is 34.6% today).
  - `alpineShade.test.ts` is green.
  - Screenshot `docs/prototype/r8a1-slab-portrait.png` at s 1300.
- **Files:** `src/world/biomes/alpineShade.ts`, plus its test if the threshold is pinned.

**A2. Finish the rock ladder: two inks on the faces you see.**

- **Change.** In `alpinePrint.ts`:
  1. `rockLit` M25 Y25;
  2. `rockMid` M25 Y50;
  3. `rockShadow` C25 M50 Y50;
  4. `rockDeep` C50 M50 Y50.

  Keep the existing `climb(...)` ladders, and fix the `hex` strings to match, including the bogus
  `#007171`. Lit and turn are then a calm buff and tan, and only the away and cast-shadow faces carry
  three inks.
- **Acceptance.**
  - `print.test.ts` is green: each step moves every ink by at most one level, and step 2 is not the
    deepest rung.
  - A 1:1 crop `docs/prototype/r8a2-rock.png` at s≈835 shows tan stones with paper caps and no red
    speckle.
  - The portrait finish pose, s 1830, no longer shows a red rock rib.
- **Files:** `src/world/biomes/alpinePrint.ts` only.
- **Note:** this is recipe-only, so it moves no props. That is safe for M1.

**A4 (optional, carried).** Near-verge firs on the camera side of the valley straight, to bring the
occlusion disc to alpine once a lap. Do it only if you want it.

**A5 (carried, your call).** The desert hardpan as earth-orange.

## Fun items, ranked by gain per effort

1. **M1a–c** (above). This is the 9 blocker.
2. **A1, then A2** (above). They give the finale back its snow.
3. **F1. A finale flourish on the rally card** *(small, optional)*.
   - **Change.** When stage 3 finishes inside the rally gold line, the RALLY FINISH card's medal
     pill does one stepped two-frame pop, the same stepped easing as WHAM!.
   - Spend nothing else on it, and no sound.
   - **Acceptance.** It is visible in a portrait finish screenshot sequence. The overlay stays
     < 0.3 ms.
   - **Files:** `src/game/raceHud.ts` (the finish card only).
   - Do it only after M1, so the pop is earned.

**N1 (nit, dev only). `autoLap` must not save a PB or ghost.**

- **Change.** Hold a flag while `autoLap` runs, and make `saveGhostPb` return early when it is set.
- **Acceptance.** Run `autoLap` after a human lap: `race.bestTime` and the stored ghost are unchanged.
- **Files:** `src/main.ts` (the `autoLap` block and `saveGhostPb` only).

## Parallel batches

The hotspots:
- `alpineProps.ts`: M1a, M1b;
- `alpineShade.ts`: A1;
- `alpinePrint.ts`: A2;
- `main.ts`: N1.

1. M1a (`alpineProps.ts`) ‖ A1 (`alpineShade.ts`) ‖ A2 (`alpinePrint.ts`) ‖ M2 (docs only) ‖ N1
   (`main.ts`) ‖ M3 (device, no code).
2. M1b (after M1a, same file).
3. M1c (after M1b; A1 and A2 can't move medals, as they are recipe-only).
4. F1 (after M1c), then A4 and A5 when you decide.

## Notes for the next round

- **Judge alpine medals with the six-run `autoLap` matrix, never one run.** The drifty bot swings
  ~1 s from small changes.
- **Any change that alters random draws in `placeFirs` or `placeRock` used to re-lay the banks.** After
  M1a it can't. Re-run the matrix anyway after any prop edit.
- **The what-if numbers above came from removing colliders at runtime, on both verges.** The real M1b
  (outside only, late skip) will differ a little, which is why M1c measures again.
- **The cel-target G channel is `step / 3`.** Use `round(G / 85)` when you measure shares.
- **Frame rate** is still not measurable here (SwiftShader). M3 needs a phone.
