# Review round 4: boost, ghost gate, desert bends, medals, budgets (commits f3ffec8..43b54ea)

Reviewer: Claude Opus. Method: headless Chrome (SwiftShader) against the dev server.

- **Driver.** An in-page controller that sees only what a player sees: car pose and the
  centreline ahead.
  - It runs on a 133 ms reaction delay and **dead-reckons** the car forward over that
    delay, as a human anticipates.
  - Pure pursuit is rate-limited to 4 /s (a thumb), with steer clamped at 0.85 and a
    curvature speed plan.
  - Drift styles flick to full lock for 0.18 s when the bend 14 m ahead is tighter than
    the flick radius.
  - "Flat" never lifts or brakes. "Sloppy" adds 200 ms of delay and steering noise.
- **Laps.** One flying lap per style from the line, with live colliders, through
  `__rally.step(1/120)`. Later laps in the same page race the PB ghost.
- **Screenshots.** 844×390@3 and 390×844@3 with `isMobile`/`hasTouch`.
  - I measured the cel target (recipe + step resolved through each ladder) at 28 frames.
  - I measured `renderer.info` every 0.5 s of a lap.
  - I measured road visibility: road-flag pixels with scenery shown against scenery
    hidden.
- **Touch.** One CDP touch session at 390×844, from a cold page load.
- **Checks.** `pnpm test` (730 passed) and `pnpm typecheck` are green.

This round writes only this file. My scripts and screenshots stayed in the scratchpad.

## Fun: 8 / 10 (round 1: 5, round 2: 6, round 3: 7)

**What got better.**

- **The boost is now the game's signature beat.**
  - A clean exit letters a small VRRROOM! behind the car, kicks the camera, thickens the
    speed lines, lifts the engine note and whooshes. It is lettering only, with no
    starburst, and never sits over the car.
  - A drifting lap fires 6–8 bursts. Even the grip bot earns 4 on the desert from
    lift-off slides in the new S-bends, so every player meets the mechanic in the first
    lap.
- **On the forest, drifting is the skill.** With the human-like controller:
  - drifty 74.27–75.69 s against tidy grip 78.31 s (3.4–5.2% faster);
  - a pushy grip line runs 76.46 s;
  - a sloppy drifter (200 ms delay, noise) still gets gold (77.68), and a sloppy grip
    line gets silver (81.02).
- **The desert now has corners.** There are four bends of 9–14 m in two S-pairs
  (s 252–320, 494–552), and flat-out is bronze there.
- **The ghost gate is correct.** I traced every hidden stretch:
  - with one exception, each happened while the two runs were within 0.24 s, that is
    nose-to-tail on the same line, where hiding is right;
  - the exception was 0.68 s at a 0.54 s gap, in a bend where the lines cross on screen;
  - side-by-side stretches stay visible.
- **Medal lines print clean centiseconds,** and respawn clears the boost (M1 and M2
  hold).

**What keeps it at 8:**

1. **The first 30 seconds on a phone.** The countdown starts 1.5 s after page load,
   whether or not anyone has touched the screen.
   - In my cold-load session the race clock was already running (0:00.43) before the
     first touch.
   - A first-time player reads "DRAG TO STEER / HOLD FOR GAS" while their first lap,
     and with it their first PB ghost, is already being wasted.
2. **The desert's first kicker now launches into a bend, then into an S-chicane.**
   - F3a moved the control point before the s≈422 lip. The lip now sits on a **42 m**
     radius (62 m at ±10 m).
   - A full-speed flight (~23 m) lands 4.8–7 m off the centreline on a 6.1 m half-width
     road, 50 m before the 11 m S-bend.
   - Every drifty variant loses **4.4–7.2 s off-road** there. Two of them pin against a
     prop at s≈571 for ~0.8 s and drop to silver; the sloppy drifter gets bronze.
   - The tidy grip line brakes before the lip, lands 4.8 m off and survives.
   - On the desert, drifting is therefore high-risk / low-reward. This is the real
     reason `lapSim` shows grip winning there (desert clean 74.52 against drifty 75.38).
3. **The forest hides its own road after the hairpin.** At s≈1100–1300 the camera-side
   ground rises 4–12 m above the road within 20–30 m.
   - `clearSightLines` assumes flat ground, so pines on that bank print across the deck.
   - **51% (landscape) and 59–67% (portrait)** of the on-screen road is behind pines at
     s 1100/1200. Elsewhere it is 3–20%.
   - The car spends ~4 s driving into a green wall with only the occlusion disc to
     follow.
4. **Portrait shows little road ahead.** I measured seconds of centreline in frame ahead
   of the car, at speed > 15 m/s:

   | View | Median | p10 | Worst |
   | --- | ---: | ---: | ---: |
   | Portrait | 1.4–1.5 s | 1.1 s | 0.71 s (desert s≈327) |
   | Landscape | 2.1 s | 1.7 s | — |

   - In portrait the top HUD row also covers part of that view.
   - Nothing on screen warns of a hairpin before it is in frame.
5. **The medals are generous to a human.** Measured with the human-like controller:
   - forest flat-out with 13.6 s off-road and tree contact gets **silver** (81.46 against
     an 81.68 line);
   - a tidy desert grip line gets **gold** (74.75 against 75.16).

   The par anchor is `lapSim`'s `clean@133` bot. It reacts late without anticipating, so
   it is ~2 s slower than a human who brakes on sight.
6. **Content.** There are still two single laps of 75–80 s. This is the ceiling once 1–5
   are fixed.

**Between this and a 9:** fixes 1–3 are small and remove the moments where a new player
feels cheated, and fixes 4–5 make the skill legible. After that, the next phase is
content.

### Measured laps (human-like controller, one flying lap, live colliders)

Medal lines: forest 78.11 / 81.68 / 87.23; desert 75.16 / 78.59 / 83.93.

| Map / style | Time | Medal | Drift s / pts | Off-road s | Contact frames | Boosts |
| --- | ---: | --- | --- | ---: | ---: | ---: |
| forest careful (plan 9, 0.92 top) | 86.78 | bronze | 0.7 / 188 | 0 | 0 | 0 |
| forest normal (plan 12) | 80.55 | silver | 0.9 / 298 | 0.2 | 0 | 1 |
| forest tidy (plan 14) | 78.31 | silver | 0.9 / 316 | 0.3 | 0 | 1 |
| forest push (plan 16) | 76.46 | gold | 2.7 / 601 | 0.3 | 0 | 2 |
| forest **flat** | 81.46 | **silver** | 8.3 / 664 | **13.6** | **87** | 2 |
| forest drifty (r<35, plan 17) | 75.69 | gold | 14.2 / 4,362 | 0.3 | 0 | 8 |
| forest drifty (r<35, plan 19.5) | **74.27** | gold | 12.2 / 4,151 | 0.3 | 0 | 8 |
| forest drifty (r<45, plan 16) | 76.48 | gold | 12.3 / 3,789 | 0.3 | 0 | 7 |
| forest drifty (r<25, plan 14) | 77.92 | gold | 11.6 / 2,333 | 0.2 | 0 | 6 |
| forest sloppy grip | 81.02 | silver | 4.4 / 603 | 0 | 0 | 2 |
| forest sloppy drift | 77.68 | gold | 13.1 / 2,628 | 3.7 | 0 | 7 |
| desert careful | 82.01 | bronze | 0.8 / 215 | 0 | 0 | 1 |
| desert normal | 76.76 | silver | 2.6 / 552 | 0 | 0 | 2 |
| desert tidy | 74.75 | **gold** | 6.1 / 1,703 | 0 | 0 | 4 |
| desert push | 73.13 | gold | 7.5 / 2,205 | 0.3 | 0 | 5 |
| desert flat | 78.61 | bronze | 12.9 / 738 | 13.9 | 29 | 1 |
| desert drifty (r<35, plan 17) | 73.23 | gold | 12.0 / 2,818 | 4.4 | 0 | 7 |
| desert drifty (r<35, plan 19.5) | **72.45** | gold | 11.3 / 3,037 | 4.4 | 1 | 7 |
| desert drifty (r<45, plan 16) | 76.66 | silver | 14.8 / 3,427 | 5.6 | **95** | 6 |
| desert drifty (r<25, plan 14) | 77.61 | silver | 9.8 / 1,899 | 4.4 | 31 | 4 |
| desert sloppy grip | 77.38 | silver | 5.6 / 782 | 0 | 0 | 3 |
| desert sloppy drift | 78.66 | **bronze** | 17.6 / 4,137 | 7.2 | 1 | 8 |

- "Contact frames" are 120 Hz steps with a solid hit, so 95 is ~0.8 s pinned on a prop.
- Every desert drifty off-road stretch starts at the s≈422 kicker landing (445–461) and
  continues through the S-bend (485–568).
- No run needed an auto-reset. Treat differences under 0.3 s as noise.
- **`lapSim` disagrees with a human on drifting.** Its `drifty@133` is *slower* than
  `clean@133` on both maps (forest 81.55 against 79.28, desert 78.55 against 76.28):
  - the delayed bot does not dead-reckon, so its late flicks overshoot;
  - F1c's target ("drifty ≥ 3% faster with the 133 ms variant") is not met by that bot,
    but is met on the forest by a human-like one.

  The calibration bot is the problem, not the handling (F3a below).

### Touch, end to end (CDP, 390×844@3, cold load)

| Time after load | State |
| --- | --- |
| 0.5 s | countdown, 1.2 s left |
| 3.5 s, untouched | **racing, clock at 0.43 s** |

- Holding the right half reaches 9 m/s in 1.5 s, and audio unlocks on that touch.
- A slow 44 px left drag gives steer −0.56 with no drift.
- A 100 px flick breaks into a drift.
- The GAS ring and the steer anchor/knob draw.
- The hints sit low and clear of the car in both orientations.

## Aesthetics verdict: on-style; the desert is loud and not drastic, but its hardpan prints bubblegum, not earth

**Desert after A1 (the question asked).** These are the cel-target shares at 16 desert
frames, mid-race, both orientations:

| Measure | Range |
| --- | ---: |
| Largest single shade recipe | 17–33% (`sandDrift`, one-ink Y100) |
| Pink M50 fields (`dirtLit`/`dirtMid`/`rockMid`) | 3–17% of a frame |
| Any pixel ≥ 150% total ink (non-K) | 1.8–3.2% |
| Three-ink pixels | 11–34% (mostly the road grey C50 M25 Y25 and its ruts) |

- **Verdict: loud, not overwhelming, and nowhere near a drastic dark patch.** No recipe
  reaches 35%, and heavy ink is ≤ 3.2%. The yellow/rose/grey frame reads as a printed
  page, and the navy car with its keyline stays the strongest silhouette on screen.
- **The hue is wrong, though, and that is what "very large hot-pink fields" means.**
  - `dirtLit` and `rockMid` are authored M50 Y50 with hex `#E8A679` (a salmon
    terracotta).
  - With newsprint dot gain, the magenta screen covers ~65% and dominates the yellow
    dots. A 300×200 crop of a hardpan field averages **`#E7595A`, hue ≈ 359°**: coral
    pink.
  - `dirtMid` (M50 Y25) is pinker still.
- A1 swapped the muddy maroon confetti for flat candy pink across the hardpan. That is
  loud, but it reads Lichtenstein / candy-land more than a Ditko desert, where ground is
  yellow-to-orange and magenta/violet is the shadow accent.
- **Recommendation (A2, a taste call for the user).** Move the *lit* hardpan to orange
  (M50 Y100). It stays just as saturated and dense, but reads as earth, and the pink
  shrinks to turned faces. If the user likes the pink, skip A2.

**Forest.** Unchanged and on-style:
- `foliageShadow` takes 19–24% of every frame;
- fine dots throughout;
- the dark occlusion disc is visible when a camera-side pine covers the car.

The one problem is road legibility (M2), not ink.

**SFX and HUD.** On-spec:
- SKREEE!/VRRROOM! are small lettering-only words strung behind the car, under the
  newest-on-top fix;
- WHAM! keeps its burst and lands on the prop side;
- the HUD tabs stay in the corners in both orientations.

Nothing reads like art of rally or Absolute Drift.

## Must fix (bugs, contracts, perf)

**M1. Straighten the desert's first kicker run-in (F3a regression).**
- **Problem.**
  - F3a moved `{x:120, z:-220}` (formerly `119.9, -228.8`), the control point before the
    `155.5, -215.2` jump lip, against its brief ("keep the kickers and their run-ups
    untouched").
  - The lip at s≈422 now sits on a 42 m radius.
  - A full-speed flight lands off the deck and feeds the car into the 11 m S-bend
    off-line.
- **Fix.**
  - Edit only desert `controlPoints` around the first lip.
  - Restore a straight run-in, so the flight lands on the deck.
  - Keep the two S-pairs (r 9–14 m at s≈252–320 and s≈494–552) and their radii.
- **Acceptance.**
  - New `jumps.test.ts` case, for every lip on both maps: from the lip at the lip tangent,
    points at 5, 10, … 26 m along that straight line are all within `width / 2` of the
    centreline (`track.nearest(...).dist`). This guards future track edits.
  - The forest lips must pass too; fix any that fail the same way.
  - `tracks.test.ts`, `jumps.test.ts` and `props.test.ts` ("scenery leaves the road
    clear") stay green.
  - Lap length changes by < 3%.
  - The desert still has ≥ 3 bends with r ≤ 20 m.
- **Files:** `src/world/biomes/desert.ts` (`controlPoints` only), `src/world/jumps.test.ts`.

**M2. Pines on a bank still hide the road.**
- **Problem.**
  - `coversRoad()` (`src/world/scatter.ts`) projects a prop's silhouette as
    `height × VIEW_GROUND_PER_HEIGHT` over flat ground.
  - On the forest's camera-side banks (ground 4–12 m above the road at s≈1100–1300), the
    projected reach is `(height + bank) × 2`. Pines that "cleared" the road print across
    it: 51–67% of the on-screen road is hidden at s 1100/1200.
- **Fix.**
  - Give `coversRoad` / `clearOfRoadView` an optional `heightAt(x, z)`.
  - Use `height + max(0, baseY − roadY)` as the effective height, where `roadY` comes
    from the nearest track query.
  - `clearSightLines` already receives `heightAt`; pass it through.
- **Acceptance.**
  - `scatter.test.ts`: a 3 m prop 12 m from the road edge on ground 6 m above the road
    covers the road with `heightAt`, and does not without it.
  - Forest road occlusion (road-flag pixels with scenery shown ÷ scenery hidden, terrain
    kept) is ≤ 20% at s 1100 and 1200 in 844×390 and 390×844. Today it is 51–67%.
  - Visible-frame draws are still ≤ 120.
- **Files:** `src/world/scatter.ts`, `src/world/scatter.test.ts`,
  `src/world/biomes/forest.ts` (call sites only, if a signature changes).

**M3. Forest portrait triangles: measure on a phone, then cut only if needed.**
- **Measured.** At 390×844, every 0.5 s of a lap:
  - median 121k, p90 149k, **peak 182k** at s≈1578 (camera leading into the 1608
    hairpin);
  - 8% of samples are over 150k, and draws peak at 118 (≤ 120 ✓);
  - at the peak, terrain tiles take 55k across 11 draws and `pine-far` 33k across 11;
  - landscape forest peaks at 147k / 110 draws, and the desert at ≤ 111k / 95 draws.
- **Task (human or device run).** Open the Debug HUD on a mid-range Android, portrait,
  forest, and drive to s≈1578.
  - If it holds ≥ 100 fps at print ×1, record that in `docs/prototype/README.md` and
    leave the geometry.
  - If not, the cut is forest-only terrain coarse cells for tiles whose nearest ground is
    > 40 m from the road edge (`terrainMesh.ts` already has two LODs; add a third range).
    Target: peak ≤ 150k with no visible change within 25 m of the road.
- **Files (only if cutting):** `src/track/terrainMesh.ts`, `src/track/terrainMesh.test.ts`.

## Aesthetics item

**A2 (taste call; do it only if the user agrees). Make the desert hardpan earth-orange,
not pink.**
- Change `dirtLit` to C0 M50 Y100. Keep `dirtMid` as its step-1 rung at M50 Y50, so the
  pink moves to turned faces only.
- Leave the `rock*` ladders.
- The ladder must still pass `climb()` (≤ 1 level per ink per step) and `print.test.ts`.
- **Acceptance.**
  - A hardpan crop at desert s≈150 (844×390@3) averages a hue of 10–35°. Today it is
    ≈ 359°.
  - Pink M50 fields (`c=0, m=2, y≤2`) take ≤ 8% of every measured desert frame.
  - No recipe exceeds 35%, and heavy ink stays ≤ 5%.
  - Commit before/after screenshots `docs/prototype/r4a2-desert.png` (landscape and
    portrait).
- **Files:** `src/world/biomes/desert.ts` (the `PRINT` table only).

## Fun improvements, ranked by gain per effort

**F1. Hold gas to start.** *(highest gain, small)*
- On the first run after a page load or a map switch, the countdown waits.
  - It does not tick until the player presses gas (throttle > 0.2, touch or key).
  - Until then the HUD shows the first countdown digit and the existing hints.
- A restart after a finish (canvas tap or R) does not wait, so retries stay instant.
- Implement it as a tiny pure gate in `src/game/gridHold.ts`:
  `createGridHold()` with `update(throttle): boolean released` and `arm()`.
  - `main.ts` passes `dt = 0` to `race.update` while the race is in countdown and
    the gate is not yet released.
  - `switchMap` calls `arm()`.
- **Acceptance.**
  - `gridHold.test.ts`: armed and no input gives not released; throttle 0.3 gives
    released and it stays released; `arm()` re-holds.
  - Browser, cold load: 5 s untouched gives `race.phase === 'countdown'` and
    `race.time === 0`; holding gas reaches GO within 1.6 s; a restart after a finish
    counts down without waiting.
- **Files:** `src/game/gridHold.ts`, `src/game/gridHold.test.ts`, `src/main.ts`.

**F2 = M1 (desert kicker).** It restores drift as the desert's winning style.
- Re-run the human-like drifty desert lap after M1.
- Target: off-road ≤ 1 s, and drifty ≥ 2.5% faster than tidy grip.

**F3a. A human-like calibration bot in `lapSim`.**
- Add an option `human: true` to `LapOptions`:
  - dead-reckon the delayed view forward by `delay` (position += forward × speed ×
    delay; s += speed × delay);
  - clamp steer to 0.85 except during a flick;
  - rate-limit the wheel to 4 /s outside flicks;
  - flick at full lock for 0.18 s.
- Keep the existing styles and tests, and add `clean@human` and `drifty@human` rows to
  the summary.
- **Acceptance.** On the forest, `drifty@human` is ≥ 3% faster than `clean@human`. My
  in-page port gives 74.3–75.7 against 78.3.
- **Files:** `src/game/lapSim.ts`, `src/game/lapSim.test.ts`.

**F3b (after M1 and F3a). Re-par on the human bot.**
- Set each `parSeconds` so that:
  - `clean@human` is silver and not gold;
  - `drifty@human` is gold;
  - `flat@human` is bronze at best.
- Keep `MEDAL_RATIOS` unless one ratio cannot satisfy both maps. If one must change,
  tighten silver to 1.025 rather than moving gold.
- **Acceptance.** `lapSim.test.ts` asserts all three on both maps, on the `@human` rows.
- **Files:** `src/world/biomes/forest.ts` and `src/world/biomes/desert.ts`
  (`parSeconds` only), `src/game/lapSim.test.ts`, `src/game/race.test.ts` if it pins a
  par.

**F4a. Pace notes as comic captions: the data.**
- Write a pure `paceNotes(track)` in `src/game/paceNotes.ts`. It returns
  `{ s, dir: 'L' | 'R', grade: 'HAIRPIN' | 'TIGHT' | 'S' }` for every bend whose minimum
  radius is ≤ 20 m.
  - `HAIRPIN` is ≤ 10 m; `S` is two opposite bends ≤ 20 m within 30 m.
  - `s` is the entry, where the radius first drops below 40 m.
- **Acceptance.** `paceNotes.test.ts`:
  - on the real tracks, the forest yields hairpins at s≈1042 and s≈1608;
  - the desert yields two S notes (s≈252, s≈494) and a hairpin at s≈1100;
  - none is closer than 25 m to another.
- **Files:** `src/game/paceNotes.ts`, `src/game/paceNotes.test.ts`.

**F4b (after F1, F4a). Draw the caption.**
- 1.6 s before each note's `s` at the current speed, the overlay letters a narrator
  caption box (`HAIRPIN LEFT!`, `S-BEND RIGHT!`), in the HUD's paper-tab style.
  - It sits top-centre under the minimap in landscape and below the timer row in
    portrait, and holds ~1.2 s.
  - It is never over the car, and the overlay's early-out still holds when no caption
    is live.
  - Bake the sprite once per string, like the SFX words.
- **Acceptance.**
  - Screenshots in both orientations at forest s≈1000 (`docs/prototype/r4f4-caption-*.png`).
  - The overlay stays < 0.3 ms with a caption live (`perf` HUD).
- **Files:** `src/game/raceHud.ts` (or `overlay.ts`, wherever the tabs draw), `src/main.ts`.

**F5. More road ahead in portrait.**
- Bias the camera rig's lead along velocity harder when the view is portrait (the rig
  already receives the projection via `setView`).
- **Acceptance.** Over a forest and a desert lap at 390×844:
  - the p10 seconds-of-centreline-ahead at speed > 15 m/s is ≥ 1.4 s (today 1.1 s), and
    the median is ≥ 1.7 s (today 1.4–1.5 s);
  - the car never comes within 18% of a screen edge;
  - `cameraRig.test.ts` covers the portrait lead factor.
- **Files:** `src/game/cameraRig.ts`, `src/game/cameraRig.test.ts`.

**Not ranked: the ghost.** The F2 gate is correct, and its hidden time (23–50% in my
near-identical bot laps) is genuine nose-to-tail overlap. Leave it. If players later ask
where the ghost went in a dead heat, the cheap answer is to flash the existing `GHOST`
tab while the car is hidden. Don't draw a marker over the hero.

**Next phase (not a small task): content.** Once F1–F5 land, two 75–80 s laps are the
ceiling. Scope reverse layouts or a third stage as a GLM research task first; kicker lips
are one-directional.

## Parallel batches

The hotspots:
- `main.ts`: F1 → F4b;
- `desert.ts`: M1 → A2 → F3b;
- `lapSim.test.ts`: F3a → F3b.

1. M1 (desert `controlPoints`, `jumps.test`) ‖ M2 (`scatter`) ‖ F1 (`gridHold`,
   `main.ts`) ‖ F3a (`lapSim`) ‖ F4a (`paceNotes`) ‖ M3 (device measurement, no code)
2. A2 (desert `PRINT`; after M1, and only if the user agrees) ‖ F4b (overlay/HUD,
   `main.ts`; after F1 and F4a) ‖ F5 (`cameraRig`)
3. F3b (`parSeconds`, `lapSim.test`; after M1 and F3a, and after A2 if it touches
   `desert.ts` in the same window)

## Notes for the next round

- **Use a human-like bot.** Dead-reckoning plus a 4 /s steer rate is the controller that
  matches a thumb. `lapSim`'s non-predictive `@133` bot under-rates drifting by ~6%.
- **Reading road visibility.** The cel target's B channel bit 0 is the ROAD flag.
  - Count it with scenery shown, then with every non-terrain/road/car mesh hidden.
  - Hiding the terrain is not a valid baseline: the empty frame reads as road everywhere.
- **Seconds ahead.** Project `track.sample(s + d)` through `iso.camera` until NDC
  leaves ±0.97, then divide by speed.
- **The A2 hue check.** Average a 300×200 device-px crop of a hardpan field. The
  `hex` fields in the print table describe intent, not the printed result: 50% screens
  print ~65% with dot gain.
- **Frame rate:** not measurable here (SwiftShader). M3 needs a phone.
