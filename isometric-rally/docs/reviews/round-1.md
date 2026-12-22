# Review round 1: player driving, race loop, HUD (commits 5f60aeb..78938f2)

Reviewer: Claude Opus. Method: headless Chrome (SwiftShader) against the dev server.
I drove with a scripted controller that only sees what a player sees (car pose plus the
centreline ahead, 133 ms reaction delay, speed chosen from the curvature ahead). I ran
five driver styles on both maps, captured screenshots at 844×390@3 and 390×844@3 with
`hasTouch`/`isMobile`, and ran one real CDP touch session (hold gas on the right, drag
to steer on the left). `pnpm test` (473 passed) and `pnpm typecheck` are green.
The screenshots were not committed: this round writes only this file.

## Fun: 5 / 10

The drift model works. A full-lock flick breaks traction, the assist holds a tidy
15–25° slide, and the exit is crisp. The jumps also look great: about 0.9 s of air,
with the ink-spot shadow separating from the car. But the lap is mostly "hold gas":

- The car averages 90% of its 24.6 m/s top speed.
- A careful driver is only 7% slower than an aggressive drifter on the desert (13% on
  the forest), so corners rarely ask for anything.
- Every landing is "clean", because the landing assist removes the skill. Every landing
  is also "hard", so the 45 ms hit-stop fires on every jump and stops meaning anything.
- A head-on tree pins the car until the 2.3 s auto-reset. This breaks the research
  promise of "never a full stop".
- Prop hits have no feedback at all, and smashables just vanish.
- There is no sound.

Goals exist (medals, a PB, splits), but:

- A first-try bot takes gold on the forest.
- The drift score reads "PENDING 3 ×2" / "DRIFT 1", which is too small to care about,
  and nothing keeps it.
- There is no ghost to chase.

Readability is fine in landscape. In portrait, when the road runs sideways, you see
only ~0.6 s of road ahead. Restarting is quick (R or a tap, then a 1.5 s countdown),
which is the best part of the loop. It's a good toy, but not yet something I'd replay
right away. The biggest gains, in order: hits that bounce and feel like something,
sound, framing that shows the road ahead, and a target to beat (medal delta, then ghost).

### Measured laps (scripted driver, one flying lap from the line)

| Map / style | Time | Medal | Drifts / s | Score | Jumps (clean/hard) | Trunk hits |
| --- | ---: | --- | --- | ---: | --- | ---: |
| forest careful (a_lat 10) | 96.4 | bronze | 4 / 4.5 s | 7 | 4 (4/4) | 0 |
| forest normal | 90.2 | silver | 3 / 3.8 s | 6 | 4 (4/4) | 0 |
| forest pushy | 85.7 | silver | 6 / 7.8 s | 19 | 4 (4/4) | 0 |
| forest drifty | **84.1** | **gold** (≤ 84.6) | 18 / 17.3 s | 64 | 4 (4/4) | 3 |
| forest sloppy (noise, 200 ms lag) | 91.1 | silver | 8 / 9.5 s | 32 | 4 (4/4) | 0 |
| desert careful | 81.5 | silver | 1 / 1.3 s | 2 | 5 (5/3) | 0 |
| desert normal | 78.4 | silver | 1 / 1.4 s | 2 | 5 (5/3) | 0 |
| desert drifty | 76.0 | silver (gold ≤ 73.8) | 6 / 7.5 s | 18 | 5 (5/3) | 0 |

- Average speed was 19–23 m/s against a 24.6 m/s maximum.
- No style ever triggered a sloppy landing or an auto-reset.
- Head-on trunk hit at 20 m/s with the throttle held: the car bounces back at 8.9 m/s,
  then drives back into the trunk, is pinned below 1 m/s and is auto-reset after 2.3 s.
  With full steer held it escapes in 1.6 s.

### Touch, end to end

Emulated touch works:

- The right-half hold gives throttle 1.
- A 45 px drag on the left turns the car correctly (car-relative).
- The GAS ring and the steer anchor/knob draw.
- The first-run hint clears and persists `hint:seen`.

But full lock is only 0.12 × short side, which is **47 CSS px on a 390 px phone**
(research: 72 px). The dead zone is 2.8 px (research: 8 px). Steer above 0.85 at
speed always triggers the flick, so on a phone almost every firm steer becomes a
drift. I could not judge real thumb feel headlessly; item F6 brings it to the
researched numbers.

## Aesthetics verdict: on-style, with clutter

The comic print holds up in gameplay:

- Ben-Day fields, keylines and the registration slip all hold up in motion.
- The red/white (forest) and navy/yellow (desert) car keeps its heavy keyline and pops
  off the grey rosette road.
- Dust puffs and the solid-key skid strokes look printed.
- Nothing reads like art of rally's pastel flats or Absolute Drift's clean paper.

HUD:

- The yellow caption tabs, black-header finish card with the offset shadow, and medal
  badges look right.
- The chunky outlined countdown numerals look right.
- VRRROOM! is a small lettering-only exhaust puff that trails behind the car, as
  requested. WHAM! keeps its burst and spawns above the car, not over it.
- The occlusion disc behind a trunk is dark, with an inked rim, as requested.

Problems:

- **The countdown numeral sits exactly on the car**: you can't see your car at the start.
- **Dev chrome is in the game frame.** The `12 FPS · 351 HEADROOM · ×1 4.0PX` pill and
  the map/FULL/DEBUG buttons always show. The landscape timer then lands under the
  minimap, mid-screen at ~25% height, right on the road ahead. The map-name caption
  stays at bottom centre for the whole run.
- **Dots on touch:** at the touch default print ×1 a 3× phone prints 4.0 px dots, not
  the "fine 3" the user asked for, until `PrintGovernor` promotes to ×2. This needs
  confirming on a real Android phone. It's a watch item, not a task.
- **Dark patches:** the desert's navy/magenta dune faces (top right of a landscape
  frame, ~10–15% of it) are the closest thing to the rejected dark patches. Measure them
  against the ~35% rule when the desert is next touched. They pass today, narrowly by eye.
- **Verge pines on the camera side of the road** hide stretches of the road ahead. A
  10 m pine covers ~17 m of ground behind it at this camera (item F12).
- **SFX:** the drift-score captions say "PENDING"; this is programmer copy.
- The hint shows touch instructions ("DRAG TO STEER / HOLD FOR GAS") on keyboard-only
  desktops.

## Must fix (bugs and contract issues)

Each item below is one small task.

**B1. Smashed props never come back on restart.** `World.resetSmashed()` has no caller.
`restartRun()` (`src/main.ts`) must call `session.world.resetSmashed()`.
Acceptance: smash a cactus via `__rally`, press R, and `forEachNear` at its position
visits it again; the mesh is visible again in a screenshot.
Files: `src/main.ts`.

**B2. The countdown hides the car.** Move the 3-2-1 numeral off the car: upper third in
landscape, or above the car's projected position with a margin, and ~70% of its
current size.
Acceptance: a `raceHud.test.ts` layout test shows the countdown rect does not
intersect a 120×80 CSS px box at screen centre in 844×390 or 390×844.
Files: `src/game/raceHud.ts`, `src/game/raceHud.test.ts`.

**B3. CarPose roll sign.** Visually it is right: `bodyRoll` plus `rotation.z = -roll`
leans the body out of the turn. But `src/car/pose.ts` documents "+ = rolls to the
right", and buildCar tips the body to the car's *left* for +roll.
- Fix the doc to "+ = body tips toward the car's left (out of a right turn)".
- Add a test that applies `roll = +0.1` to `buildCar()` and asserts the left-side
  wheel contact rises less than the right body edge (or check the body pivot's
  world matrix directly).
- In the same test, pin the autopilot's sign: `rollTarget = kNow·v²·0.008` must
  lean out of its turns too, else flip it.

Files: `src/car/pose.ts`, `src/car/carModel.test.ts` (new) and `src/car/autopilot.ts`
only if the sign is wrong.

**B4. Three "top speeds".** `main.ts` normalises speed lines and puff strength by
`TOP_SPEED = 31` (the old autopilot speed), `cameraRig.ts` uses 24 and the car's real
road top speed is 24. So speed lines start only at 19 m/s, draw ≤ 5 lines, and
VRRROOM strength never passes 0.79.
- Derive both from `HANDLING.topSpeed.road`.
- Re-tune the overlay threshold so lines start at ~75% of top speed.

Acceptance: `grep -n "TOP_SPEED = " src` finds no literal outside `physics.ts`.
Files: `src/main.ts`, `src/game/cameraRig.ts`.

**B5. Per-frame allocations.** `World.surfaceHeightAt` calls `track.nearest()`, which
returns a fresh object by contract. It runs once per frame in `main.ts` (blob ground)
and per skid contact in `effects.ts:262`.
- Switch it to `nearestInto` with a scratch `TrackQuery` held in `buildWorld`.
- Make `input.ts` `local()` write into a scratch object rather than allocating per
  pointermove.

Acceptance: a heap snapshot over 600 steps shows no `TrackQuery`-shaped allocations;
tests stay green.
Files: `src/game/world.ts`, `src/game/input.ts`.

**B6. The hint ignores the input device.** On a non-touch device (no `is-touch` class),
show "← → STEER · ↑ / SPACE GAS · R RESTART" instead of the touch captions.
Acceptance: a desktop screenshot shows the keyboard hint; the touch screenshot is
unchanged.
Files: `src/game/raceHud.ts`, `src/main.ts` (pass the mode into `showHint`).

**B7. Dev readouts in the play frame.** Hide the stats pill unless Debug is open. Keep
the map buttons, but collapse them into one "MAP" tab during `racing`.
Acceptance: phone screenshots in both orientations show only the minimap, timer and
drift captions during a run.
Files: `src/game/hud.ts` (+ CSS in `index.html` if that is where `.hud-stats` lives).

## Fun improvements, ranked by expected gain per effort

Each item is one small implementation task. "‖" marks items with disjoint files that
can run in parallel. `main.ts` is the shared hotspot, so F2 first moves the juice
wiring out of it into `src/game/juice.ts`. Later juice items then touch only that file.

**F1. Head-on hits deflect instead of pinning.** ‖
- When a solid hit's approach is within ~35° of head-on, send the kept speed along
  the tangent on the side the car is already offset to.
- Nudge `heading` toward that tangent by up to 30° over the recoil window. This
  replaces the "never touch yaw" rule for head-ons only; glancing hits stay as they are.

Targets:
- Head-on at 20 m/s, throttle held, no steer: back above 10 m/s within 1.0 s, no
  auto-reset.
- A 15° graze keeps ≥ 90% of its speed (as today).
- No tunnelling through the trunk.

Tests go in `collide.test.ts`, plus one player-level test that steps `createPlayer`
into a single collider.
Files: `src/car/collide.ts`, `src/car/collide.test.ts`, `src/game/player.ts` only if a
yaw timer is needed.

**F2. Prop-hit juice (the known gap), via a new `juice.ts`.**
- Move the existing landing/drift juice out of `step()` into
  `createJuice(cameraRig, overlay)`. It is fed `player.events` and the pose each frame.
- Then wire `events.hit`:
  - solid: shake `min(2, strength/8)` cels for 0.08 s, hit-stop 30 ms when
    strength > 8, and a new small lettering word "THWACK!" spawned at the *prop's*
    projected position (never over the car), no burst;
  - smash: 20 ms hit-stop, a "KRAK!" puff and a burst of 4–6 dust puffs from
    `fx` at the prop.
- Keep the overlay early-out and the < 0.3 ms budget.

Acceptance: a screenshot one frame after a trunk hit and one after a cactus smash.
Files: `src/game/juice.ts` (new), `src/main.ts`, `src/game/overlay.ts` (word list).

**F3. Sound, procedurally with WebAudio (no dependency).** ‖ with F1
- New `src/game/audio.ts`:
  - an engine (two detuned saw/square oscillators through a low-pass) whose pitch
    follows speed and throttle with a gear-shift sawtooth;
  - skid noise gated by `pose.slip`;
  - a thump on landing and hit (filtered noise burst scaled by impact);
  - a countdown blip plus a GO tone.
- Unlock the context on the first pointerdown/keydown, and suspend on
  `visibilitychange`.
- Keep the mapping functions (`enginePitch(speed, throttle)`,
  `skidGain(slip)`, …) pure and tested. Wiring is one call per frame.

Targets: no per-frame allocation, < 0.05 ms per frame, and a mute toggle in the HUD.
Files: `src/game/audio.ts` + `audio.test.ts` (new), then a one-line wire in
`src/game/juice.ts` after F2.

**F4. Framing that shows the road ahead in every heading and orientation.** ‖ with F1, F3
- Make `cameraRig` own the lead. Its computed `x/y/z` look-ahead is ignored today,
  because `main.ts` builds its own lead plus a fixed portrait `iso.up` bias.
- Make it heading-aware in screen space: push the car toward the trailing edge along
  the travel direction, clamped per axis so the car stays ≥ 18% from any edge.
- Remove the duplicate lead code from `main.ts`.

Target: a pure test using `IsoCamera` maths checks 8 headings at top speed, in
844×390 and 390×844. The visible ground distance from the car to the screen edge
along the heading must be **≥ 1.4 s of travel in landscape and ≥ 1.0 s in portrait**
(portrait today: ~0.6 s when driving sideways). If portrait can't reach it, widen
the portrait `viewShort` by up to 20%.
Files: `src/game/cameraRig.ts`, `src/game/cameraRig.test.ts`, `src/main.ts` (delete
the lead block). Run it in a different slot from F2 if both touch `main.ts`.

**F5. Show the next target.** ‖ with F1, F3, F4
- In the race: with no PB, the split caption compares against the gold pace
  (`gold × sector fraction`) rather than showing nothing.
- On the finish card: show "−1.23 TO GOLD" (or "GOLD BY 0.40") under the medal, and
  the banked drift total.
- Add `race.medalTimes` (`{gold, silver, bronze}`) getters.

Acceptance: `race.test.ts` covers the getters and the no-PB split reference, plus a
finish card screenshot.
Files: `src/game/race.ts`, `src/game/race.test.ts`, `src/game/raceHud.ts`.

**F6. Touch steering to the researched numbers.** ‖
- Full lock is `clamp(72 CSS px, 48, 0.2 × short side)`; the dead zone is 8 CSS px.
- Add a `sensitivity` option (0.6–1.6, default 1) on `createInputCore` for a later
  settings UI.
- The flick (drift) should need a *fast* steer (|Δsteer| > 0.6 within 120 ms) or full
  lock held for 150 ms, so a firm but steady touch steer can grip through a bend.

Tests in `input.test.ts` cover the range/dead zone at 390 and 844 widths; a
`physics.test.ts` case covers the flick gate.
Files: `src/game/input.ts`, `src/game/input.test.ts`, `src/car/physics.ts` (flick gate).
F6 and F9 both touch `physics.ts`, so run them one after the other.

**F7. Landings that mean something.** ‖ with F1, F5, F6
- Raise `LANDING.hardImpact` so the standard kickers are not "hard". Today every
  forest landing is: log the impacts from `lapSim` and set the threshold above the
  90th percentile of normal kickers.
- Make "clean" visible: the speed bonus 1.03 becomes 1.08, plus a small "CLEAN!"
  caption (race HUD, not an SFX word over the car).
- Reduce `ALIGN_BLEND` 0.5 → 0.3, so a drift held off the lip can land sloppy.

Target: the "drifty" lapSim style gets ≥ 1 sloppy landing on the forest, the
"clean" style gets none.
Files: `src/car/vertical.ts`, `src/car/vertical.test.ts`, `src/game/raceHud.ts` (caption
on a new `landed` race event or by reading `player.events`). Don't run it at the same
time as F5, since both touch `raceHud.ts`.

**F8. PB ghost: data half.** ‖
- New `src/game/ghost.ts`:
  - record `x, z, y, bodyYaw, heading` at 20 Hz into a `Float32Array`, with a cap
    of 240 s;
  - play it back with a lerp by race time;
  - serialise to base64 in `localStorage` per map, saved only on a new PB.
- Pure and tested: round trip, interpolation, and a corrupt-store fallback.

Files: `src/game/ghost.ts`, `src/game/ghost.test.ts`.
**F8b (after F8): ghost render.** A second `buildCar()` whose materials print as
key-only outline plus a 50% dither discard: a role flag or a solid-K-free recipe,
non-colliding and without a contact spot. Wire it in `main.ts`/`juice.ts`.
Acceptance: a screenshot of the ghost a few car-lengths ahead, reading as a printed
"phantom" (not grey, not translucent alpha).
Files: `src/car/carModel.ts`, `src/render/materials.ts` (only if a new role flag is
needed; call that out as a render contract change), `src/main.ts`.

**F9. Corners that ask for something.** Tune `HANDLING` only:
- road top speed 24 → 28;
- `accel` 12 → 14;
- leave `yawRate`/`yawSpeed` so the forest hairpins at 28 m/s need a lift or a drift.

Target, from `lapSim` and the scripted styles:
- average speed / top speed ≤ 0.85 for the "clean" style;
- "drifty" beats "clean" by ≥ 10% on **both** maps (today desert is 7%);
- no new auto-resets.

Files: `src/car/physics.ts`, `src/car/physics.test.ts`, `src/game/lapSim.test.ts`
(update bounds).

**F10 (after F9). Recalibrate par.**
- Set `parSeconds` so gold = the lapSim "drifty" time × 1.00, silver = × 1.10
  (par) and bronze = × 1.25.
- Today the forest gold (84.6 s) fell to a first-try bot (84.1 s), while the desert
  gold (73.8 s) beat every bot by 2+ s.

Acceptance: a `lapSim.test.ts` assertion that "clean" earns silver and not gold on
both maps.
Files: `src/world/biomes/forest.ts`, `src/world/biomes/desert.ts`, `src/game/lapSim.test.ts`.

**F11. Drift score worth caring about.** ‖ with F9
- Score in "metres drifted × speed band × combo" (≈ 10–30 points per metre
  sideways), so a good corner banks hundreds.
- Show `DRIFT ×2  +340` live instead of "PENDING 3 ×2", and make the banked pop say
  "+340".
- Persist the best drift total per map and show it on the finish card (after F5).

Files: `src/game/race.ts`, `src/game/race.test.ts`, `src/game/raceHud.ts`.

**F12. Keep the camera side of the road readable.** ‖
- With this camera, a prop of height h on the camera side of the road covers ~1.73 h
  metres of ground behind it on screen.
- In the scatter step, any prop whose projected silhouette would cover the road deck
  must be a short variant (≤ 2 m: bush, stump, low rock), or be moved out to
  `1.73·h + 1.5 m`.
- Write this as a pure helper `coversRoad(x, z, h, track, viewDir)`, used by both
  biomes.

Target: a `props.test.ts` case shows no tall prop's projected top lands on the road
deck. A forest landscape screenshot shows uninterrupted road for ≥ 40 m ahead in the
default frame.
Files: `src/world/scatter.ts`, `src/world/props.test.ts`, and the two biome prop
builders for the short variants.

**F13. Landscape HUD layout.** ‖ with F4, F6, F8, F9, F12
- Put the timer top-left, in the slot freed by B7, and the split/delta under it.
  Keep the centre column clear above the car.
- Fade the map-name caption out 2 s after GO.

Acceptance: 844×390 and 390×844 screenshots; no HUD rect intersects the central
40% × 40% of the screen during `racing`.
Files: `src/game/raceHud.ts`, `src/game/raceHud.test.ts`. Run it after B2, B6, F5 and
F11, which also touch `raceHud.ts`.

### Parallel batches (disjoint files)

1. B1 (`main.ts`) ‖ B3 (`pose`/`carModel`) ‖ B5 (`world`, `input`) ‖ B7 (`hud`) ‖
   F1 (`collide`) ‖ F3 (`audio.ts`) ‖ F8 (`ghost.ts`) ‖ F12 (`scatter`/props)
2. B2 → B6 → F5 → F11 → F13 (the `raceHud.ts` chain, sequential)
3. F2 (`juice.ts` + `main.ts`), then B4, F4 and F8b in turn (each touches `main.ts`)
4. F6 → F9 → F10 (the `physics.ts` chain), with F7 (`vertical.ts`) in parallel

## Notes for the next round

- `lapSim` ignores colliders, so par says nothing about verge discipline. That's fine
  for par, but don't use it to judge collision forgiveness.
- `cameraRig.ts`'s `LOOKAHEAD_*` constants are dead until F4 lands. Don't tune them.
- Car-relative steering is the research's call, and it's sound. Driving *down* the
  screen still deserves a real-thumb playtest after F6, because that is where players
  invert. If it fails, try a "steer toward drag direction" option before anything else.
- I couldn't measure frame rate: SwiftShader ran at 9–20 fps, which isn't
  representative. The visible-frame budget wasn't re-measured this round.
