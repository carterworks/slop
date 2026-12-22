# Review round 2: juice, sound, camera lead, ghost, retune (commits 85099bb..9ef1a6c)

Reviewer: Claude Opus. Method: headless Chrome (SwiftShader) against the dev server.

- **Driver.** A scripted controller that sees only what a player sees: the car pose and the
  centreline ahead. It has a 133 ms reaction delay with dead reckoning, pure-pursuit steering
  rate-limited to 4 /s (a thumb) and a curvature speed plan. I also ran a keyboard variant:
  bang-bang keys through the real 0.12 s key ramp.
- **Laps.** Every style drove one flying lap from the line on both maps, with live colliders.
  The real game loop ran through `__rally.step(1/120)`. I then drove second laps against the
  PB ghost.
- **Screenshots.** 844×390@3 and 390×844@3 with `isMobile`/`hasTouch`, plus one CDP touch
  session.
- **Checks.** `pnpm test` (639 passed) and `pnpm typecheck` are green.

Screenshots were not committed; this round writes only this file.

## Fun: 6 / 10 (round 1: 5)

**What got better.** The loop now has a pulse:
- THWACK/KRAK on hits, and hits deflect instead of pinning (0 pins in ~20 laps).
- Engine and skid sound.
- A gold-pace split ("GOLD −0.58") and a finish margin to gold.
- Drift points in the hundreds per corner, with a live `DRIFT ×1 +405` tab.
- A PB ghost. It stays locked to the race clock: a replayed identical lap sits on it for
  the whole lap.
- Touch steering now grips. A steady 48 px drag gives steer 0.58 with no flick; a fast
  80 px drag breaks into a drift, as designed.
- A kicker inside a bend (forest s≈508) is a real moment now. Steer in the air and you land
  sideways.

**What keeps it at 6:**

1. **Corners still ask for nothing.** A bot that **never brakes or lifts** ("hold gas") takes
   **gold on both maps** (forest 76.6 s vs gold 80.1; desert 67.6 s vs gold 69.3). It does
   this with 6 solid prop hits and 12 s off-road on the forest. A grip-only driver also gets
   gold on its first forest lap (78.9 s).
   - F9/F10 met their targets because the reference "clean" bot is detuned
     (`topFactor 0.86`).
   - At 28 m/s, full lock still holds about 2 g, so steering alone carries any corner.
   - Drifting is decoration, not speed: no drift style beat the grip bot.
2. **On a keyboard every steer is a flick.** `KEYBOARD_FULL_SECONDS = 0.12` makes a key
   press rise 1.0 in 0.12 s, which is above the 0.6/0.12 s flick gate. Any key press over
   10 m/s breaks traction. With the same driver brain on keys, the forest lap is 78 s
   sideways, 48 s off-road, and no medal; on a thumb it is 8 s sideways, 1.5 s off-road,
   and gold. Desktop play is a pendulum.
3. **The ghost isn't a chase yet.**
   - It's on screen only while you are within ~1–1.5 s of it. Against a PB 6 s slower it
     was visible for 11 s of a 79 s lap.
   - Off-screen there's no gap readout. Splits come twice a lap.
   - It reads as a black rival car (see Aesthetics).
4. **The camera glues the car to a screen corner and whips.**
   - The car is within 22% of an edge for 44–67% of racing time.
   - Through a hairpin it crosses the screen at up to 0.7 screen-heights/s in portrait.
   - The hero often sits right beside the timer or minimap, and the WHAM! burst lands on
     the minimap.
5. **Visual bugs show every few seconds at speed:** ink "drips" under the car and stacked
   VRRROOM! (B1).

**Between this and a 9:**
- Corners where braking or a committed drift is the only way to stay fast (F1–F2).
- A ghost you can feel yourself gaining on (F4–F5).
- A camera that frames the next corner calmly (F3).
- After that, content: two single-lap maps of 70–80 s won't hold a "tell a friend" session.
  Plan stages or reverse layouts once the handling earns it.

### Measured laps (one flying lap, live colliders)

| Map / style | Time | Medal | Avg m/s | Drift s / pts | Off-road s | Solid hits | Resets |
| --- | ---: | --- | ---: | --- | ---: | ---: | ---: |
| forest careful (plan 9 m/s², 0.9 top) | 85.5 | silver | 21.5 | 1.4 / 136 | 0.7 | 0 | 0 |
| forest normal (plan 13 m/s²) | **78.9** | **gold** | 23.5 | 8.3 / 2,215 | 1.5 | 0 | 0 |
| forest **hold gas** (never brakes) | **76.6** | **gold** | 24.8 | 10.3 / 1,104 | 12.3 | 6 | 0 |
| forest drifty (flick into corners) | 98.0 | bronze | 20.8 | 58.7 / 25,054 | 34.5 | 8+ | 1 |
| forest sloppy (200 ms, noise) | 90.8 | bronze | 21.4 | 34.2 / 11,401 | 20.8 | 6 | 2 |
| forest normal, **keyboard** | 105.3 | — | 19.6 | 78.5 / 28,824 | 47.7 | 8+ | 2 |
| desert careful | 74.5 | silver | 23.2 | 3.2 / 1,473 | 0 | 0 | 0 |
| desert normal | 70.2 | silver | 24.9 | 7.2 / 2,728 | 2.7 | 1 | 0 |
| desert **hold gas** | **67.6** | **gold** | 25.9 | 2.5 / 0 | 2.7 | 6 | 1 |
| desert drifty | 88.2 | bronze | 21.6 | 42.4 / 14,481 | 25.0 | 8+ | 1 |

Medal lines: forest 80.1 / 89.0 / 102.3, desert 69.3 / 77.0 / 88.5.
- My drifty bot is crude. It flicks on a curvature threshold, so it doesn't prove that
  drifting is slow. But `lapSim`'s own drifty time *defines* forest gold, and the grip bot
  beats it.
- Landings: 4/4 clean for the tidy styles, and sloppy only when flicked off a lip. F7 works.

## Aesthetics verdict: on-style, with three regressions

The print holds:
- Ben-Day fields, keylines and registration slip.
- The grey rosette road.
- The red/white (forest) and navy/yellow (desert) hero.
- The THWACK!/KRAK! lettering puffs and the dust bursts on smashes look printed.
- The new HUD (timer and split top-left, drift tabs bottom-left, the MAP tab) keeps the
  centre clear.
- Fine dots, the dark occlusion disc and the stepped ladders are unchanged.
- Nothing reads like art of rally or Absolute Drift.

Problems:

- **The black drips under the car are the speed lines, drawn straight down.**
  - F4 deleted `forward.set(...)` from `step()` along with the old lead block.
    `forward` (`src/main.ts:235`) is now always (0,0,0), except after a debug `__rally.sfx`
    call.
  - `fxAhead` is then the car point 0.6 m higher, so the overlay's travel direction is
    always screen-up. `drawSpeedLines` draws 2–10 vertical ink strokes *below* the car
    whenever speed ≥ 80% of top speed. That is what `f13-landscape.png`, `f4-portrait.png`
    and my desert/forest shots at 27 m/s show.
  - It is not a skid stroke and not the contact spot.
- **The stacked VRRROOM! has the same cause.** `fxExhaust` is the car centre, not the rear
  bumper, and "behind" is always screen-down. Every puff spawns in the same spot under the
  car, drifts the same way and stacks. This breaks the rules "behind the car" and "never
  over the car": when the car drives up-screen, the puffs print on the road ahead of it.
  The contact spot is also no longer oriented to the heading (`blobAngle` = atan2(0,0) = 0).
- **The ghost: on-style ink, confusing meaning.**
  - A solid-K car with paper windows is a convincing *real* black car: a rival, or a
    police sedan.
  - It's the heaviest object on screen, heavier than the hero, so it pulls the eye.
  - Passing through it with no collision reads as a bug.
  - It sits on the hero at GO (same spawn), and solid K covers the hero whenever it is on
    the camera side. That breaks "the car is the hero".
  - The 1960s convention for a phantom is Ditko's astral form: a full keyline around a
    pale flat tint. That's what F5 proposes. The two looks the round-2 agent already
    rejected (paper body with a partial keyline, and a 50% dither) are excluded.
- **The car hugs the corners.** Because of the edge-margin lead, the hero lives next to the
  HUD timer and the minimap, and the WHAM! burst above the car lands on the minimap (forest
  landscape at 21.7 s).
- **Desert:** the navy/magenta dune band (top of a landscape frame) is still the darkest
  area. By eye it is under the 35% rule. This is a watch item, not a task.
- **Watch, unchanged from round 1:** at the touch default of print ×1, a 3× phone prints 4 px
  dots until `PrintGovernor` promotes. Confirm on a real Android.

## Must fix (bugs, contracts, perf)

**B1. Restore `forward` in `step()`: drips, stacked puffs, blob angle.**
- Fix: set
  `forward.set(Math.sin(pose.heading), 0, Math.cos(pose.heading))` in `step()` right after
  `rig.apply(pose)`, before the blob/fx block.
- Acceptance:
  - At ≥ 25 m/s, 844×390@3 and 390×844@3 screenshots show speed lines parallel to the
    road behind the car, with nothing hanging below it.
  - VRRROOM! puffs start at the rear bumper and trail behind.
  - Driving up-screen, no puff sits ahead of the car.
- Files: `src/main.ts`.

**B2. Audio must start on phones.**
- Problem: `unlockAudio` listens only to `pointerdown`/`keydown` and removes itself
  unconditionally (`src/main.ts:876-882`). Under the HTML user-activation rules, a *touch*
  `pointerdown` doesn't activate the page; only `pointerup`/`touchend` do. A refused
  `resume()` is never retried, and an iOS `interrupted` context is never resumed.
  Headless emulation started the context anyway, so confirm on a device. The fix is cheap
  either way.
- Fix:
  - Add an `audio.running` getter.
  - Listen on `pointerdown`, `pointerup`, `touchend` and `keydown`.
  - Remove the listeners only once `running` is true.
  - On `visibilitychange`, also resume an `interrupted` context.
- Acceptance: an `audio.test.ts` case with a fake context whose first `resume()` rejects;
  the second gesture starts it.
- Files: `src/game/audio.ts`, `src/game/audio.test.ts`, `src/main.ts`.

**B3. The ghost must never cover or z-fight the hero.**
- Fix: add a pure `ghostClearOfHero(dx, dz): boolean` in `ghostCar.ts` that returns false
  within 6 m (XZ), and hide the ghost while it returns false (`updateGhostCar` in `main.ts`).
- Acceptance: a unit test, plus a screenshot one frame after GO that shows only the hero.
- Files: `src/car/ghostCar.ts`, `src/car/ghostCar.test.ts`, `src/main.ts`.

**B4. `main.ts` hot-path hygiene.**
- Drop the second `ghost.load()` on the racing phase (`updateGhostLifecycle`). The
  countdown load is enough: nothing saves between countdown and GO, and the reload costs a
  ~128 KB JSON+atob decode on the GO frame.
- Replace the per-frame `audio.update(dt, { … })` literal with one module-level
  `AudioState` scratch.
- Acceptance: grep shows one `ghost.load(` call on the restart path; tests green.
- Files: `src/main.ts`.

**B5. Keyboard steering must be able to grip.**
- Problem: see Fun #2.
- Fix:
  - Keyboard steer ramps to **0.85 over 0.2 s** and never reaches the 0.9 lock or the
    rise gate on its own.
  - Holding **Shift** while steering sends full lock instantly. That is the keyboard drift
    (flick).
  - Update the keyboard hint to `← → STEER · ↑/SPACE GAS · SHIFT DRIFT · R RESTART`.
- Acceptance:
  - `input.test.ts`: a held arrow never exceeds 0.85 and never rises > 0.6 within 0.12 s.
  - Shift+arrow reaches 1 within one frame.
  - A `physics.test.ts` case: 1 s of the keyboard ramp at 25 m/s stays below `driftEnter`
    on a straight.
- Files: `src/game/input.ts`, `src/game/input.test.ts`, `src/car/physics.test.ts`,
  `src/game/raceHud.ts` (hint string only).

**B6. The ghost costs 14 draw calls; make it ≤ 3.**
- Problem: the forest visible frame already peaks at **111 draws / 133k tris** (844×390,
  touch, shadows off). The ghost's 14 meshes push it to ~125, over the 120 budget.
- Fix: the ghost needs no wheel spin or body roll. Merge its geometry per material (paper,
  key) into 2 meshes under one group and pose only the group.
- Acceptance: the `ghostCar.test.ts` mesh count is ≤ 3, and `renderer.info.render.calls`
  with the ghost visible at forest s=300 is ≤ 120.
- Files: `src/car/ghostCar.ts`, `src/car/ghostCar.test.ts`. Run after B3.

**B7. Props moved by `clearSightLines` keep their near treatment.**
- Problem: a near pine pushed out ~20–28 m keeps the full model, `castShadow`, the occluder
  material and a collider, against "only props within ~25 m of the road get the full model
  and cast shadows".
- Fix:
  - Re-classify a moved prop as the far variant if it lands past `NEAR_EDGE`.
  - In the same pass, compact the parallel colour arrays alongside the matrices. Today
    they drift out of step after the first dropped prop.
- Acceptance: a `props.test.ts` case shows no full-model or shadow-casting prop beyond
  `NEAR_EDGE` + 1 m of the road edge; the visible-frame triangles at forest s=1500 don't
  rise.
- Files: `src/world/scatter.ts`, `src/world/biomes/forest.ts`, `src/world/biomes/desert.ts`,
  `src/world/props.test.ts`.

**B8. Keep the WHAM! burst off the HUD.**
- Fix: clamp each burst's rect inside the screen, minus a top band of 16% of the short side
  (timer, minimap, MAP). If the burst would cross the band, place it below-beside the car
  instead (still never over the car).
- Acceptance: a pure placement test at 844×390 and 390×844 with the car at 18% from the
  top shows no intersection with the band and none with a 120×80 px box on the car.
- Files: `src/game/overlay.ts`, plus a small test (`src/game/overlay.test.ts`, new, with
  the placement maths exported).

## Fun improvements, ranked by gain per effort

**F1. Corners must cost speed (the core issue).**

*F1a. Add a `flat` style to `lapSim`.*
- The `flat` style is pure pursuit with full throttle and never brakes.
- Re-tune `clean` to `topFactor 1, latAccel 12`. A tidy driver doesn't cap themselves at
  86% on straights; that detuning is how F10 "passed".
- Log the three styles' times in the test output.
- Files: `src/game/lapSim.ts`, `src/game/lapSim.test.ts`. Assertions on the times come in
  F2.

*F1b (after F1a). Cap grip cornering.*
- When not drifting, limit the applied yaw rate to `maxLatAccel / speed`, with
  `HANDLING.maxLatAccel` = **13 m/s²** (≈1.3 g). Full lock at 28 m/s then washes wide
  instead of holding 2 g.
- Leave the drift yaw (`driftYaw`) uncapped, so a committed slide is how you carry speed
  through a bend.
- Targets from `lapSim`:
  - `flat` is ≥ 8% slower than `drifty` on both maps.
  - `drifty` beats `clean` by ≥ 5% on both maps.
  - No new auto-resets for `clean`/`drifty`.
- Files: `src/car/physics.ts`, `src/car/physics.test.ts`.

**F2 (after F1b and B7). Recalibrate par.**
- Gold = `drifty` × 1.00, silver = `clean` × 1.02, bronze = `flat` × 1.00.
- Acceptance (`lapSim.test.ts`): `flat` gets at most bronze, `clean` gets silver but not
  gold, and `drifty` gets gold, on both maps.
- Files: `src/world/biomes/forest.ts`, `src/world/biomes/desert.ts` (`parSeconds`),
  `src/game/lapSim.test.ts`.

**F3. A calm camera that frames the next corner.**
- Make `cameraRig` lead toward the **road ahead**, not the instantaneous velocity.
  - `main.ts` passes the centreline point ~1.2 s ahead (`track.sampleInto(s + speed·1.2)`).
  - The rig uses the screen direction from car to that point.
- Raise `EDGE_MARGIN` 0.18 → **0.26**.
- Lower `LEAD_RATE` 3 → **1.5**.
- If the portrait test needs it, raise `PORTRAIT_WIDEN` up to 1.25.
- Targets: a new test drives a recorded hairpin pose sequence through the rig and requires:
  - p95 car screen speed ≤ **0.2 short-side/s**;
  - ≤ 15% of frames with the car within 22% of an edge;
  - the existing ≥ 1.4 s (landscape) / ≥ 1.0 s (portrait) road-ahead test still passes.
- Files: `src/game/cameraRig.ts`, `src/game/cameraRig.test.ts`, `src/main.ts`.

**F4. A live gap to the ghost.**

*F4a. Gap maths.*
- On load, precompute the arc length `s` of each tape sample (one `nearestInto` pass,
  during the countdown).
- Add `gapAt(progressMetres, raceTime): number | null`: the player's time minus the ghost's
  time at the same progress, found by binary search on the monotonic lap progress.
- Tests: the same tape gives a gap of 0; a tape 10% slower gives ≈ −10% of elapsed time;
  wrap at the lap line.
- Files: `src/game/ghost.ts`, `src/game/ghost.test.ts`.

*F4b (after F4a). Show it.*
- Show a small tab under the timer, `GHOST −0.42` (paper) / `GHOST +1.10` (red-ink text),
  updated at 10 Hz, only while a tape is loaded.
- Pulse it on a gain of 0.25 s or more.
- Acceptance: a `raceHud.test.ts` layout test shows it stays out of the centre 40% × 40%;
  screenshots in both orientations.
- Files: `src/game/raceHud.ts`, `src/game/raceHud.test.ts`, `src/main.ts`.

**F5. An "astral" ghost instead of a black rival.** This is the user's call. Without a
veto, do this:
- Print the ghost as a full heavy keyline around a **flat 25% cyan** body with paper
  windows (Ditko's astral form).
- Tag it with the CAR flag, so PLATE gives it the hero keyline and zero registration.
  B3 already keeps it off the hero, so the shared flag never merges the two silhouettes.
- Add a `ghost` role (a C1-only recipe) to both print tables.
- **Contract change:** adds `ghost` to `PrintRoleName` in `src/core/types.ts`.
- Acceptance: forest and desert screenshots with the ghost 2 car-lengths ahead. It must
  read as a pale-blue outlined phantom: not grey, not translucent, not white-unpainted.
- Files: `src/core/types.ts`, `src/car/ghostCar.ts`, `src/car/ghostCar.test.ts`,
  `src/world/biomes/forest.ts`, `src/world/biomes/desert.ts` (print tables only). Run
  after B6.

**F6. Verge hits cost the drift.**
- A solid prop hit ends the pending drift (`driftLost`), like a spin.
- Add `hit: boolean` to `RaceFrame`. `main.ts` sets it from `player.events.hit?.kind === 'solid'`,
  and `lapSim` sets it to false.
- Today a pendulum that brushes trees still banks five figures (keyboard forest: 28,824).
- Acceptance: a `race.test.ts` case.
- Files: `src/game/race.ts`, `src/game/race.test.ts`, `src/main.ts`, `src/game/lapSim.ts`.

**F7 (after B1, B8). Anchor exhaust puffs in the world.**
- Store each trail puff's world spawn point (the rear bumper) and re-project it every frame
  through a `project(x, y, z, out)` callback given to `createOverlay`. Keep the small
  upward drift in screen space.
- At speed, consecutive puffs then separate by ~11 m of road instead of stacking. Nothing
  is allocated per frame.
- Acceptance: a puffs test with a fake projector: at ≥ 15 m/s, two live puffs overlap by
  < 20% of their rects. The overlay stays < 0.3 ms.
- Files: `src/game/puffs.ts`, `src/game/overlay.ts`, `src/game/overlay.test.ts`,
  `src/main.ts`.

## Parallel batches

`main.ts` is the hotspot. Its tasks run **one at a time, in this order:
B1 → B2 → B3 → B4 → F3 → F4b → F6 → F7.** Run everything else alongside, respecting the
"after" notes.

1. B1 (`main.ts`) ‖ B5 (`input`, `physics.test`, hint) ‖ B7 (`scatter`, biomes) ‖
   B8 (`overlay`) ‖ F1a (`lapSim`) ‖ F4a (`ghost.ts`)
2. B2 (`audio`, `main.ts`) ‖ F1b (`physics.ts`)
3. B3 (`ghostCar`, `main.ts`) ‖ F2 (biome `parSeconds`, `lapSim.test`; after F1b and B7)
4. B4 (`main.ts`) ‖ B6 (`ghostCar`; after B3)
5. F3 (`cameraRig`, `main.ts`) ‖ F5 (`types`, `ghostCar`, print tables; after B6 and F2,
   because both edit the biome files)
6. F4b (`raceHud`, `main.ts`)
7. F6 (`race`, `main.ts`, `lapSim`)
8. F7 (`puffs`, `overlay`, `main.ts`)

## Notes for the next round

- **Judge handling with a human-like bot, not `lapSim` alone.** `lapSim` has zero reaction
  delay and drives the nose perfectly. With a 133 ms delay and no yaw prediction, my first
  bot pendulumed off the road. With dead-reckoned position and yaw it drove cleanly. Keep a
  delayed bot in the loop when tuning F1b; a tighter grip cap makes that pendulum easier to
  fall into.
- **Overlay redraw:** during a run the timer changes every frame, so the overlay clears and
  redraws the whole 3× DPR canvas every frame. Measure it on a real phone against the
  0.3 ms budget. A dirty-rect clear of the HUD boxes is the fallback.
- **Ghost tape:** the round trip and the clock lock work. `recorder.save` returns true even
  when the store swallowed a quota error, which shows a PB while you chase the older tape.
  It's rare (~128 KB per map); fold a fix into F4a if convenient.
- **Frame rate:** not measurable here (SwiftShader).
- **Visible frame:** forest 92–111 draws / 91–133k tris; desert 75–82 draws / 73–90k tris
  (5 points per map, 844×390, touch defaults).
