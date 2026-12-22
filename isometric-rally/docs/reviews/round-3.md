# Review round 3: grip cap, boost, medals, camera, ghost, puffs (commits 2aae6e0..b3fcaa3)

Reviewer: Claude Opus. Method: headless Chrome (SwiftShader) against the dev server.

- **Driver.** An in-page controller that sees only what a player sees: car pose and the
  centreline ahead. It runs on a 133 ms reaction delay with dead reckoning, pure pursuit
  rate-limited to 4 /s (a thumb), steer clamped at 0.85, and a curvature speed plan.
  - Drift styles flick at full lock for 0.18 s when the bend ahead tightens.
  - "Flat" never lifts or brakes.
  - The keyboard style emulates the new 0.85 / 0.2 s key ramp.
- **Laps.** One flying lap per style, from the line, with live colliders, through
  `__rally.step(1/120)`. I then ran chase laps against the PB ghost.
- **Screenshots.** 844×390@3 and 390×844@3 with `isMobile`/`hasTouch`. I also measured
  the cel target (recipe + step resolved through each ladder) at 21 frames.
- **Touch.** One real CDP touch session (390×844): a tap, hold gas on the right, and steer
  with the left thumb.
- **Checks.** `pnpm test` (696 passed) and `pnpm typecheck` are green.

The screenshots were not committed; this round writes only this file.

## Fun: 7 / 10 (round 1: 5, round 2: 6)

**What got better.** The forest has become a driving game:

- **Corners cost speed.** Flat-out on the forest now washes wide: 17 tree hits, 15.6 s
  off-road and bronze (83.95 s). A tidy 133 ms driver who brakes takes 81 s, a pushy one
  78.5 s, and a committed drifter 75.8 s. In round 2, "hold gas" took gold.
- **The camera is calm.**
  - The car spends **0%** of race time within 22% of a screen edge, against 44–67% in
    round 2. That holds on both maps, both orientations, grip and drift.
  - Car screen speed is p95 0.22–0.27 short-side/s in 0.25 s windows; round 2 peaked at
    0.7.
  - The next corner is in frame in every shot I took.
- **Keyboard players can grip.** The keyboard bot drives both maps to silver with 0–0.3 s
  off-road (round 2: 47.7 s off-road, no medal).
- **Racing the ghost is a race now.**
  - The `GHOST −1.25` tab ticks live and turns red when you fall behind.
  - Chasing a PB 0.5 s slower showed the lead growing steadily (−0.07 → −0.54 over the
    lap). That is the "I'm gaining" feeling round 2 asked for.
- **The small fixes all hold.**
  - No drips under the car.
  - Exhaust puffs string out along the road behind the car.
  - WHAM! stays off the HUD.
  - A tree hit ends the pending drift.
  - Audio unlocked on the first emulated tap.

**What keeps it at 7:**

1. **The drift-exit boost is invisible.** `CarState.boost` is consumed by nothing:
   grepping `src` outside `physics.ts` finds no reader in juice, audio, overlay or HUD.
   - A clean exit adds up to 3.2 m/s with no sound, word, line or flash, so the player
     never learns the game's best mechanic.
   - The gain is also small. My drifter beat a pushy grip line by only 1.3% (forest) and
     0.9% (desert).
2. **The desert asks almost nothing.**
   - The first 738 m (43% of the lap) has no bend tighter than a 60 m radius. The whole
     lap has one hairpin and four bends under 36 m.
   - The forest has two hairpins and eleven bends under 36 m.
   - Result: on the desert, flat-out is only 3.4% slower than the drifter, and it gets
     **silver** (69.13 s against silver 69.2). On the forest the gap is 10%.
3. **The ghost disappears exactly when the race is closest.** It is hidden within 6 m of
   the hero (B3), which is ±0.22 s at speed.
   - In my chase laps it was hidden for **32% (forest) and 45% (desert)** of the lap.
   - It was hidden for 100% of the lap when the two runs were level.
   - It also pops in and out with no transition.
4. **The medal ladder is lopsided.**
   - Silver is a 1.2 s window (gold 0.985 × par, silver 1.0 × par), while bronze stretches
     to 1.25 × par.
   - A tidy, braking human line misses silver by under a second (forest 80.96 s, desert
     69.33 s) and gets the same bronze as a 100 s lap.
   - The finish card can say **"−0.00 TO GOLD"** (79.00 s against a 78.997 gold line; M2).
5. **Content.** There are still two single laps of 70–80 s.

**Between this and a 9:**

- A boost you can hear and see, and that is worth chasing (F1).
- A desert with corners that demand a brake or a slide (F3).
- A ghost that stays on screen in a dead heat (F2).
- A medal ladder where a clean lap reads as silver (F4).
- Content, after those. Reverse layouts or a third stage are what turn "replay
  immediately" into "tell a friend". Plan that as the next phase; it is not a small task.

### Measured laps (133 ms delayed bot, one flying lap, live colliders)

Medal lines: forest 79.00 / 80.20 / 100.25; desert 68.16 / 69.20 / 86.50.

| Map / style | Time | Medal | Drift s / pts | Off-road s | Solid hits | Boosts |
| --- | ---: | --- | --- | ---: | ---: | ---: |
| forest careful (plan 9 m/s², 0.92 top) | 86.58 | bronze | 0.8 / 261 | 0 | 0 | 1 |
| forest normal (plan 12) | 80.96 | bronze | 1.0 / 361 | 0.6 | 0 | 1 |
| forest push (plan 14) | 78.48 | **gold** | 4.4 / 900 | 0.6 | 0 | 3 |
| forest push (plan 16) | 76.79 | gold | 4.4 / 958 | 0.6 | 0 | 3 |
| forest **flat** (never lifts) | 83.95 | bronze | 8.2 / 635 | **15.6** | **17** | 4 |
| forest drifty (flick r < 35 m, plan 17) | **75.83** | gold | 11.2 / 2,900 | 0.6 | 0 | 6 |
| forest drifty (flick r < 45 m, plan 16) | 76.43 | gold | 12.6 / 3,061 | 0.6 | 0 | 7 |
| forest sloppy (200 ms, steer noise) | 80.41 | bronze | 4.1 / 766 | 0.6 | 0 | 3 |
| forest keyboard (plan 13) | 79.30 | silver | 9.1 / 1,541 | 0.3 | 0 | 6 |
| desert careful | 73.70 | bronze | 0 / 0 | 0 | 0 | 0 |
| desert normal (plan 12) | 69.33 | bronze | 2.2 / 425 | 0 | 0 | 2 |
| desert push (plan 14) | 68.21 | silver | 2.3 / 446 | 0 | 0 | 2 |
| desert push (plan 16) | 67.37 | gold | 2.2 / 470 | 0 | 0 | 2 |
| desert **flat** | 69.13 | **silver** | 3.8 / 265 | 5.9 | 0 | 2 |
| desert drifty (r < 35 m, plan 17) | **66.82** | gold | 7.8 / 2,218 | 0 | 0 | 5 |
| desert sloppy | 69.27 | bronze | 2.3 / 444 | 0 | 0 | 2 |
| desert keyboard | 68.69 | silver | 4.4 / 855 | 0 | 0 | 4 |

- No style needed an auto-reset.
- With identical inputs, lap times vary by about 0.2 s depending on run order in the same
  page (forest drifty 75.66–75.83). Treat differences under 0.3 s as noise.
- Ghost chase, drifty against a plan-13 PB: the gap ran from 0 to −3.7 s (forest) and
  −1.9 s (desert). The tab and the red/paper flip read correctly in both orientations.

### Touch, end to end (CDP, 390×844@3)

- A tap unlocks audio (`audio.running` true).
- Holding the right half gives gas.
- A slow 48 px left-thumb drag gives steer 0.62 with no drift.
- A fast 102 px flick reaches −0.99 and breaks into a drift.
- The GAS ring and the steer anchor/knob draw.

I could not judge real thumb feel headlessly, but nothing has regressed.

## Aesthetics verdict: on-style; the desert's mauve rock is muddy, not drastic

**What holds:**
- Ben-Day fields, registration slip, keylines and the grey rosette road.
- Fine dots, and the dark occlusion disc. A camera-side pine over a drifting car in
  portrait prints the K screen disc with its rim.
- Nothing reads like art of rally or Absolute Drift.
- The VRRROOM! puffs are small lettering-only words strung along the road behind the car,
  with no starburst, as specified.
- The HUD tabs (timer/PB, SPLIT, GHOST, DRIFT) are crisp, stay in the corners and keep the
  centre clear in both orientations.

**The astral ghost works.**
- The pale cyan (C50) body inside the hero keyline reads as a phantom, not a rival, and is
  much lighter than the hero.
- The tyres print the same cyan, so at gameplay size it reads as a keyline "soap bar" of a
  car. That suits Ditko's astral form; leave it.
- Its only problem is behavioural (F2).

**The desert "dark magenta/maroon dune faces": measured.** These are the cel-target shares
at 8 desert frames (5 landscape, 3 portrait, mid-race, shadows off as on touch):

| Measure | Range | Worst frame |
| --- | ---: | --- |
| Largest single shade recipe | 22–27% (`sandDrift` / `sandLit`, one-ink Y) | — |
| `sandTurn` (M25 Y50 peach, facing away) | 6.6–21.8% | portrait s≈780 |
| Three-ink ≥ 125% ink (dirt/rock: C25–50 M50 Y25–50) | 11–29% | hardpan s≈1136, landscape |
| Any pixel ≥ 150% total ink (non-K) | 1.9–4.9% | s≈1136 |
| Largest three-ink recipe | `dirtMid` 10.7% | s≈1136 |

- Verdict: **not drastic.** No recipe is near 35%, and genuinely heavy ink is under 5% of
  any frame.
- What the user saw is `rockMid` / `dirtMid` / `rockShadow` (three inks at 25–50%),
  which print as maroon confetti with navy speckle on the flat rock slabs.
  - `dirtMid` is the **step-1** recipe of `dirtLit`, and `rockMid` is step 1 of `rockLit`.
  - That breaks the ladder rule "the step-1 recipe … a calm two-ink tint".
- The dune faces themselves (`sandTurn`, peach) are calm.
- A1 fixes the rock and dirt ladders. It is cheap and stays inside the print table.

**Forest unchanged.** `foliageShadow` (C100 M25 Y50) is 18–21% of every forest frame. That
is the accepted dark-green canopy, under the rule, and not a regression.

**Watch item, unchanged:** at the touch default of print ×1, a 3× phone prints 4 px dots
until `PrintGovernor` promotes. Confirm on a real Android.

## Must fix (bugs, contracts, perf)

**M1. A respawn must clear the drift charge and the boost.**
- **Problem.** `player.placeAt()` (`src/game/player.ts:329`) and `lapSim`'s `respawn()`
  reset `drifting`, but not `driftCharge`, `driftPeaked`, `boost` or `boostTarget`.
  - Pressing R just after a clean exit carries the burst onto the start line, where the
    rise still adds speed.
  - A reset after a spin leaves `driftPeaked = true`, so the next drift's clean exit pays
    nothing.
- **Fix.** Zero all four in both places.
- **Acceptance.**
  - A `player.test.ts` case: after a clean drift exit with `boost > 0.3`, `placeAt(0, 0)`
    leaves `boost`, `boostTarget` and `driftCharge` at 0 and `driftPeaked` false.
  - After a spun drift followed by `placeAt`, the next clean exit sets `boostTarget > 0`.
- **Files:** `src/game/player.ts`, `src/game/player.test.ts`, `src/game/lapSim.ts`.

**M2. Medal lines and "TO GOLD" must agree with the clock.**
- **Problem.** The medal lines are `par × 0.985`, which gives values like 78.997.
  - The clock shows 1:19.00, the card says SILVER and "−0.00 TO GOLD".
  - `finishMargin` rounds the gap with `toFixed`.
- **Fix.**
  - Round each medal time to the hundredth in `createRace`.
  - In `finishMargin`, ceil the gap to the next hundredth, with a minimum of 0.01.
- **Acceptance.**
  - `race.test.ts`: medal times are whole centiseconds.
  - `race.test.ts`: forest par 80.2 gives a gold line of 79.00, and a 79.00 s finish is
    gold.
  - `raceHud.test.ts`: `finishMargin` with time 79.004 and gold 79.00 renders
    `−0.01 TO GOLD`, never `−0.00`.
- **Files:** `src/game/race.ts`, `src/game/race.test.ts`, `src/game/raceHud.ts`,
  `src/game/raceHud.test.ts`.

**M3. Forest portrait is over the visible-frame budget.**
- Measured: forest 390×844 peaks at **133 draws / 152k tris** (s≈1592–1641). Forest
  844×390 peaks at 119 draws / 139k tris. The desert peaks at 106 draws.
- The new portrait widen (1.25, F3) shows 56% more area. B7's far meshes add a draw per
  48 m tile per far type.
- The hero car is **14 meshes** (14 draws).

*M3a. Far scenery on coarser tiles.*
- Give `createChunkedInstances` a `tile` option (default 48 m).
- Build every far-variant mesh (`*-far*`, desert `*-bg`) with `tile: 96`. These props are
  ≤ 24 tris, so coarser culling costs little.
- Acceptance:
  - The forest 390×844 peak is ≤ 120 draws.
  - Visible-frame triangles at the same points rise by < 5%.
  - The `props.test.ts` near/far tests stay green.
- Files: `src/world/scatter.ts`, `src/world/scatter.test.ts`, `src/world/biomes/forest.ts`,
  `src/world/biomes/desert.ts` (far-mesh call sites only).

*M3b. The hero car body in one draw.*
- Bake every non-wheel part of the hero into one mesh per plate, carrying per-vertex
  `aRecipe` (`toonMaterial({ vertexColors })`). Keep the CAR flag and the `carShadow` sill.
- The four wheels stay separate, so spin and front steer still work.
- Acceptance:
  - `carModel.test.ts`: hero mesh count ≤ 6.
  - A forest screenshot matches the current livery: body, stripe, glass, accent and sill
    recipes unchanged.
  - The `renderer.info` draws at forest s≈1600 portrait drop by ≥ 8.
- Files: `src/car/carModel.ts`, `src/car/carModel.test.ts`.

## Aesthetics item

**A1. Calm the rock and dirt step-1 tints (desert print table only).**
- Make the step-1 recipes two-ink:
  - `dirtMid` → C0 M50 Y25.
  - `rockMid` → C0 M50 Y50.
- Leave `dirtShadow` / `rockShadow` as the step-2 rungs; they still must not be each
  ladder's deepest rung.
- Acceptance:
  - `print.test.ts` green.
  - At desert s≈1136 (844×390@3, the frame above), three-ink ≥ 125% coverage drops from
    29% to ≤ 15%, and no recipe exceeds 35%.
  - A screenshot shows terracotta/rose rock with no navy speckle.
- Files: `src/world/biomes/desert.ts` (the `PRINT` table only).

## Fun improvements, ranked by gain per effort

**F1a. Make the boost visible: one word, one punch, more lines.** *(highest gain, small)*
- Add `boost: number` to `JuiceFrame`; `main.ts` fills it from `player.state.boost`.
- On a rising edge of a clean-exit burst (`boostTarget` jumps by ≥ 0.25), fire
  `VRRROOM!` with strength = burst. That is the existing exhaust trail: lettering only, no
  starburst, never over the car. Also call `cameraRig.punch(0.5)`.
- While `boost > 0.2`, feed the overlay `speedFrac + 0.25 × boost` so the speed lines
  thicken.
- Acceptance:
  - `juice.test.ts`: one fire per burst, none for a burst below 0.25, and none on a
    respawn.
  - A landscape screenshot 0.2 s after a drift exit shows the puff trail behind the car.
- Files: `src/game/juice.ts`, `src/game/juice.test.ts`, `src/main.ts`.

**F1b (after F1a). Make the boost audible.**
- Add `boost` to `AudioState`.
- The engine pitch rises by up to +18% and the gain by +3 dB, scaled by `boost`.
- Add one short filtered-noise "whoosh" on the rising edge.
- Nothing allocates per frame (reuse the `audioState` scratch).
- Acceptance: `audio.test.ts` shows the pitch target with boost 1 is 1.18× the target
  with boost 0, and that the whoosh fires once per rising edge.
- Files: `src/game/audio.ts`, `src/game/audio.test.ts`, `src/main.ts`.

**F1c (after F1a, M1). Make the boost worth chasing.**
- Raise `boostPerCharge` 4.5 → 6, `boostMax` 3.2 → 4.5 and `boostOverspeed` 0.10 → 0.14.
- Targets from `lapSim`:
  - `drifty` beats `clean` by ≥ 3% on both maps, both with no delay and with the 133 ms
    variant.
  - No new resets.
  - `flat` stays ≥ 7% slower than `drifty` on the forest.
- Files: `src/car/physics.ts`, `src/car/physics.test.ts`, `src/game/lapSim.test.ts`.

**F2. Keep the ghost on screen in a dead heat.**
- Replace the 6 m world radius with a screen-space test. Add a pure
  `ghostOverlapsHero(heroRect, ghostRect, marginPx)` in `ghostCar.ts`.
  - `main.ts` projects each car's footprint corners (±1 m × ±2.1 m, at body height)
    through the camera into CSS-px boxes.
  - Hide the ghost only while the boxes, grown by 6 px, intersect. The CAR keylines must
    never touch.
- Add a 3-frame hysteresis so the ghost doesn't flicker.
- Acceptance:
  - A unit test covers side-by-side (2.5 m lateral, visible), nose-to-tail at 3 m
    (hidden) and 8 m (visible).
  - Chasing a PB 0.5 s slower, the ghost is hidden for ≤ 10% of the lap (today 32–45%).
  - A screenshot shows the ghost alongside the hero without merging.
- Files: `src/car/ghostCar.ts`, `src/car/ghostCar.test.ts`, `src/main.ts`.

**F3a. Give the desert corners that cost speed.**
- Edit only the desert `controlPoints` in s ≈ 150–700, which today has no bend under a
  60 m radius:
  - add one bend of ~20 m radius;
  - add one of ~14 m radius, or a chicane;
  - keep the kickers and their run-ups untouched.
- Targets:
  - The desert has ≥ 3 bends with r ≤ 20 m. Today it has 1; the forest has 4.
  - `lapSim` `flat` is ≥ 7% slower than `drifty`.
  - `tracks.test.ts`, `jumps.test.ts` and `props.test.ts` ("scenery leaves the road
    clear") stay green.
  - Lap length changes by < 10%.
- Files: `src/world/biomes/desert.ts` (`controlPoints` only), plus test fixtures if a
  track test pins s positions.

**F4 (after F1c, F3a). Spread the medal ladder.**
- Set `MEDAL_RATIOS` to gold 0.985, silver **1.03**, bronze **1.10**.
- Re-derive each par as the 133 ms `lapSim` `clean` × 1.0, so a tidy braking lap earns
  silver.
- Acceptance (`lapSim.test.ts`, both maps):
  - `drifty` gets gold;
  - `clean` gets silver and not gold;
  - `flat` gets bronze at best.
  - `formatTime` of each medal line has no third decimal (M2).
- Files: `src/game/race.ts`, `src/game/race.test.ts`, `src/world/biomes/forest.ts` and
  `src/world/biomes/desert.ts` (`parSeconds` only), `src/game/lapSim.test.ts`.

## Parallel batches

The hotspots are `main.ts` and the two biome files.
- `main.ts` tasks run one at a time: **F1a → F1b → F2**.
- `desert.ts` tasks run one at a time: **M3a → A1 → F3a → F4**.

1. M1 (`player`, `lapSim`) ‖ M2 (`race`, `raceHud`) ‖ M3a (`scatter`, biome far call
   sites) ‖ M3b (`carModel`) ‖ F1a (`juice`, `main.ts`)
2. A1 (desert print table) ‖ F1b (`audio`, `main.ts`) ‖ F1c (`physics`; after M1)
3. F3a (desert `controlPoints`) ‖ F2 (`ghostCar`, `main.ts`)
4. F4 (`race`, both `parSeconds`, `lapSim.test`; after F1c and F3a)

## Notes for the next round

- **Playwright gotcha for future reviewers.** `page.evaluate(src)` *calls* the result if a
  string evaluates to a function. `window.__bot = async function …` therefore ran a hidden
  lap and stored a PB. Append `;0` to injected scripts.
- **Cel-target reads.** The G channel is the step × 85 (0/85/170/255), not 0–3. Divide
  before you resolve ladders.
- **Visible frame.** Forest 844×390 runs a median of 109 draws (peak 119 / 139k tris);
  390×844 a median of 110 (peak 133 / 152k). Desert 844×390 runs a median of 81 (peak 92);
  390×844 a median of 85 (peak 106).
- **Frame rate:** not measurable here (SwiftShader). The overlay still redraws the full
  canvas every frame during a run; measure it on a phone against 0.3 ms.
- **Next phase:** content. Once F1–F4 land, two 70–80 s laps are the ceiling on fun.
  Scope reverse layouts (the kicker lips are one-directional, so this needs research) or a
  third stage as a research task first.
