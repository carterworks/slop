# Review round 6: punch about the car, next-medal card, bronze 1.13, RALLY mode, gas pulse, portrait 1.4 + 0.20 (commits c5da725..0507a0e)

Reviewer: Claude Opus. Method: headless Chrome (SwiftShader) against the dev server on :5280.

- **Driver.** The round-5 human-like controller, unchanged:
  - a 133 ms delay, dead-reckoned forward;
  - a 4 /s steer rate, clamped at 0.85;
  - 0.18 s full-lock flicks for the drift styles.

  "Sloppy" is a 200 ms delay plus steering noise 0.006.
- **Rallies.** Each rally starts through `__rally.startRally()` or a real click on the RALLY tab. The bot drives
  the loaded stage without resetting it. A synthetic `pointerdown` on the canvas walks the finish card on,
  exactly as a tap would.
  - **Landscape, 844×390.** Four full rallies, each against the PB ghost after the first: drifty, tidy grip,
    careful and sloppy drift.
  - **Portrait, 390×844@3.** One drifty rally per orientation, reached through the MAP menu. It sampled:
    - seconds of road ahead and car length every 0.5 s;
    - `renderer.info` every 0.5 s;
    - car |NDC| every 1/120 s for 0.45 s after each boost.
- **Screenshots.** Both orientations, `isMobile`/`hasTouch`.
  - I measured recipe shares in the cel target and road occlusion at forest s 1100/1568 and desert s 330/470.
  - I took finish and grid cards for both stages, plus a mid-stage HUD shot.
- **Touch.** One CDP touch session from a cold load at 390×844.
- **Checks.** `pnpm test` (808 passed) and `pnpm typecheck` are green.

This round writes only this file. Scripts and screenshots stayed in the scratchpad.

## Fun: 8 / 10 (round 1: 5 → 6 → 7 → 8 → 8)

It is still an 8. It is a better 8 than round 5's: every round-5 blocker but one is fixed and verified.

The one left is the real one. The rally works, but it is hidden, silent while you drive and
built from the two laps you already know. It doubles the loop without adding tension or anything new to see.
I would not yet replay immediately and tell a friend. I would show a friend, and they would be done in five
minutes.

**What got better (all verified).**

- **The boost punch is fixed (M1).** Car |NDC| over 0.45 s after every burst peaks at 0.43–0.44 in
  landscape, against 0.67–0.75 in round 5. In portrait it peaks at 0.55. The kick now reads as
  emphasis around the car, not as a camera glitch.
- **The first finish is kind (F1a/F1b).** The careful lap (86.40 s forest, 81.63 s desert) earns
  **bronze** on both maps.
  - A silver card reads "−1.92 TO GOLD", which is the gap to the next medal up.
  - The careful rally total, 168.03, is bronze too.
- **Portrait framing (F2).** These are drifty-lap figures, forest / desert.

  | | Ahead p10 | Ahead median | Ahead worst | Car median CSS px (p10) | Car \|NDC\| max |
  | --- | --- | --- | --- | --- | --- |
  | Landscape | 1.75 / 1.71 s | 2.13 / 2.10 s | 1.30 / 1.18 s | 39.0 / 39.9 | 0.50 / 0.48 |
  | Portrait 1.4 + 0.20 | **1.34 / 1.37 s** | 1.84 / 1.74 s | 1.15 / 1.06 s | **27.8 / 28.5** (16.5 / 16.3) | 0.60 / 0.60 |

  - The car is 12–15% bigger than round 5's 24.8 px.
  - The drift angle is readable at the hairpin approaches (forest s 1100/1568 shots).
  - The portrait worst case, 1.15 s at forest s≈1487, is better than round 5's 1.08.
  - The p10 is 0.06 s under the 1.4 s round-4 bar, which is the agreed trade for calmness.
  - The car is still a smallish red block in portrait, but it is unmistakably the hero. **Portrait is
    done:** don't spend another round on framing.
- **The grid says it is waiting (F5).** HOLD FOR GAS breathes while the hold is armed.
  - On a cold load: 5.5 s untouched gives `countdown`, `time 0` and no audio.
  - The first touch unlocks audio. The count runs and the car launches at GO.
  - A slow 44 px drag gives steer −0.55 with no drift.
- **The RALLY loop is solid.** Forest → desert → a rally card, with summed lines (gold 151.02, silver 157.92,
  bronze 173.25) and a PB per stage order. Persistence works: the second rally card's PB reference is the
  first rally's total.

  | Rally (landscape, live ghost after the first) | Forest | Desert | Total | Medal |
  | --- | ---: | ---: | ---: | --- |
  | Drifty (plan 17) | 75.69 gold | 72.78 gold | **148.47** | gold, "GOLD BY 2.55", NEW BEST |
  | Tidy grip (plan 14) | 78.31 silver | 74.87 silver | 153.18 | silver |
  | Careful (plan 9, 0.92 top) | 86.40 bronze | 81.63 bronze | 168.03 | bronze |
  | Sloppy drift (200 ms, noise 0.006) | 78.45 silver | 73.33 gold | 151.78 | silver, "−0.77 TO GOLD" |

  - Flat out is ~159.3 by the round-5 stage times (the handling hasn't changed). That is bronze, clear of
    silver.
  - The sloppy run is the best moment in the game now. A human-ish rally that missed gold by 0.77 s is
    exactly the "one more go" hook. The game just doesn't tell you *where* you lost it (F3).

**What blocks a 9.**

1. **The best mode is hidden.**
   - In portrait on a phone, RALLY sits inside the MAP menu, beside DEBUG and SOUND. In landscape it is
     a fourth equal tab.
   - A cold load drops a new player into single-map forest, where the finish card says TAP TO RETRY.
   - A friend you hand the phone to will never find the rally. (F1)
2. **Nothing during a stage says "rally".**
   - The stage-2 grid shows "3" and the DESERT DUNES title, but no STAGE 2/2.
   - Mid-stage, the HUD is the single-map HUD: a stage clock, the minimap and drift.
   - The map tab, not RALLY, shows as pressed.
   - A rally's tension is "am I up on my best total?", and the game only answers it at the very end.
     (F2, F3)
3. **The rally card throws away the story.**
   - The final card shows only the total. Neither stage time nor stage medal appears on it.
   - Its drift chip is the desert's **map** best ("BEST DRIFT 4,494"), which reads as a rally figure and
     isn't one.
   - The stage-1 card prints the same number twice ("RALLY 1:18.45" over "1:18.45"). (F3, F4)
4. **Content.** It is the same two layouts. The rally makes them a 2½-minute run, but a player who has
   golded both maps has golded the rally within a couple of tries. This is the ceiling. F1–F4 make the rally
   *feel* like a rally. A 9 still needs at least a third stage (see "Next phase").

## Aesthetics verdict: on-style, unchanged and calm. No print regressions. Portrait reads.

- **Forest.**
  - `foliageShadow` takes 19.6–25.8% of a frame. No recipe exceeds 26%.
  - Road occlusion is 1.0–6.2% at s 1100 and 1568 in both orientations.
  - The dots are fine and there are no dark patches.
  - The pace caption ("HAIRPIN LEFT!") letters clear of the car in portrait.
- **Desert.**
  - `sandDrift` peaks at **31.6%** (portrait, s 470). That is under the 35% cap and slightly calmer than
    round 5's 34%.
  - Heavy ink (≥ 150% non-K) is 1.3–3.3%.
  - The coral-pink hardpan is unchanged. A2 still waits on the user.
- **Finish and rally cards.**
  - They are the HUD's paper tab with heavy lettering, and the STAGE 1/2 header tab reads as a comic
    caption box. Good.
  - The near-miss line ("−0.77 TO GOLD") is red lettering, which is on-voice.
  - In landscape the card covers the car at the line. That is fine at a finish.
- **The boost punch** now reads as a panel-smash emphasis about the car, which is what round 5 asked for.

Nothing reads like art of rally or Absolute Drift.

## Must fix (bugs, contracts, perf)

**M2. A stray touch skips the finish card and, on the last stage, throws away the rally result.**
- **Problem.**
  - Input binds pointer events to the same canvas. `canvas.addEventListener('pointerdown', …)` calls
    `proceedFromFinish()` on *any* new touch while `phase === 'finished'`, with no delay
    (`src/main.ts` ~1211).
  - A phone player crosses the line with both thumbs on the glass. A steer thumb re-gripping within a
    few hundred ms of the flag advances at once:
    - single-map, it starts a retry;
    - mid-rally, it skips the stage card;
    - on stage 2, it skips the **rally card** and starts a new rally. The PB is saved, but the player
      never sees the medal.
  - Round 5's single-map retry had the same hole, but it only cost a card then.
- **Fix.**
  - Record the `now` at which the race entered `finished`.
  - Ignore canvas `pointerdown` (and the R one-shot) on a finish card younger than
    `FINISH_TAP_ARM = 0.8` s.
  - Put the check in a pure helper, `finishTapArmed(now, finishedAt)`, in `src/game/raceHud.ts` (it
    already owns `finishAt`) or in a new tiny module.
- **Acceptance.**
  - A unit test: armed is false at +0.2 s and true at +0.8 s. It is false while not finished.
  - In the browser, after a stage finish:
    - a synthetic canvas `pointerdown` at +0.2 s leaves `__rally.rally.current` and `race.phase`
      unchanged;
    - one at +1.0 s advances to the next stage's `countdown`.
- **Files:** `src/main.ts` and the helper plus its test.

**M3 (carried). The phone frame-rate run.**
- It still needs a device.
- The forest portrait peak is now **122 draws and 157k triangles** at s≈1582 (p90: 109 draws, 128k
  triangles). That is slightly over the 120 / 150k guide at that one hairpin approach. Landscape peaks at
  106 / 124k, and the desert at ≤ 102 / 94k.
- Measure ≥ 100 fps at print ×1 on a mid-range Android, in portrait on the forest at s≈1582, with the
  Debug HUD. Record the result in `docs/prototype/README.md`.
- Cut geometry only if it fails: forest-only `pine-far` density beyond 60 m of the road.

## Aesthetics item

**A2 (carried; taste call).** Make the desert hardpan earth-orange (`dirtLit` C0 M50 Y100) instead of
coral pink. Do it only if the user agrees; the spec is as in round 4.

## Fun improvements, ranked by gain per effort

**F1. Make the rally the default way in.** *(highest gain, tiny)*
- **F1a.** On a cold load, call `startRally()` instead of loading the single forest map. Stage 1 is the same
  forest grid with the same hold and hints, so the first 30 seconds don't change. The first finish card
  then reads TAP FOR STAGE 2 and leads the newcomer into the desert, and then to a rally medal.
  - Picking a single map from the tabs still leaves the rally (that is already wired).
  - Keep the `?map=` or debug paths, if any, on single-map play.
  - **Acceptance.**
    - Browser, cold load: `__rally.rally` is non-null with `current 0`, and the first finish card reads
      "TAP FOR STAGE 2".
    - The touch cold-load session (5.5 s hold, gas, launch) behaves as before.
  - **Files:** `src/main.ts` (start-up only).
- **F1b.** The RALLY tab shows as pressed (`aria-pressed`, the black active style) while a rally runs, and
  the map tabs show as unpressed.
  - Add an `isRally()` option to `HudOptions` and a refresher.
  - **Acceptance.**
    - The landscape stage card shows RALLY as the dark tab.
    - The portrait MAP menu shows it the same way.
  - **Files:** `src/game/hud.ts`, `src/main.ts` (one option).

**F2. A STAGE tab while you drive.** *(high gain, tiny)*
- During a rally, draw a small paper tab, "STAGE 1/2" or "STAGE 2/2", directly under the timer tab. Draw it on
  the grid and while racing, in the existing HUD tab style. It is overlay-only and has no effect off the
  rally.
- `RaceHud.draw` already receives `RallyCardView`. Pass a light `{ stage, stages }` view while racing too,
  or reuse the same object with `done: false`.
- **Acceptance.**
  - `raceHud.test.ts`: the stage-tab text is `formatStageLine(2, 2)`, and no tab is drawn when `rally`
    is null.
  - Screenshots: `docs/prototype/r6f2-stage-tab-{portrait,landscape}.png`, on the stage-2 grid and mid-stage.
  - The overlay stays under 0.3 ms.
- **Files:** `src/game/raceHud.ts`, `src/game/raceHud.test.ts`, `src/main.ts` (pass the view while racing).

**F3. Rally splits against the best total.** *(the rally's tension; small, two tasks)*
- **F3a. The rules.**
  - `rally.ts` keeps `splits: number[]` (finished stage times).
  - It saves `{ time, splits }` with the PB, and `loadBest` also reads `splits`. An old `{ time }`
    record loads with `splits: null`.
  - Expose `previousSplits: readonly number[] | null` and
    `splitDelta(stageIndex): number | null`. The delta is the running total after that stage minus the
    PB's running total at the same stage.
  - **Acceptance.** `rally.test.ts`:
    - splits accumulate;
    - the PB saves splits;
    - an old record without splits loads with `previousSplits` null;
    - `splitDelta(0)` after a 78.45 stage against PB splits [75.69, 72.78] is +2.76;
    - a voided rally returns null.
  - **Files:** `src/game/rally.ts`, `src/game/rally.test.ts`.
- **F3b (after F3a). The stage card.**
  - The stage card's banner becomes `RALLY 1:18.45  +2.76`, coloured with `FASTER`/`SLOWER` exactly like
    the PB line. It shows only the total when there is no PB.
  - This also removes the stage-1 duplicate: the bare "RALLY 1:18.45" over the same stage time.
  - `RallyCardView` gains `splitDelta: number | null`.
  - **Acceptance.**
    - `raceHud.test.ts`: `rallyBanner` formats +2.76, −0.40 and null.
    - Screenshot: `docs/prototype/r6f3-split.png`.
  - **Files:** `src/game/raceHud.ts`, `src/game/raceHud.test.ts`, `src/main.ts` (fill the field).

**F4 (after F3a). The rally card tells the story.** *(small)*
- On the final card (`rally.done`), replace the DRIFT / BEST DRIFT chips with two split chips: "FOREST
  1:15.69" and "DESERT 1:12.78". Fill each with its stage medal's `medalFill`.
- The desert map's best drift no longer masquerades as a rally figure.
- `RallyCardView` gains `stages: { name, time, medal }[]`. Pass the medal from `race.medal` at each
  stage's finish, kept by main beside the rally.
- **Acceptance.**
  - `raceHud.test.ts` covers the chip text for two stages.
  - Screenshots: `docs/prototype/r6f4-rally-card-{portrait,landscape}.png`.
  - The card fits 390 px wide without clipping.
- **Files:** `src/game/raceHud.ts`, `src/game/raceHud.test.ts`, `src/main.ts`.

**F5. A cut stage ends the rally run.** *(tiny)*
- Today a cut stage 1 voids the total, but the player still has to drive the whole desert stage for
  "RALLY VOID".
- When `rally.total === null` after a stage, the card's foot reads TAP FOR NEW RALLY, and a tap calls
  `startRally(rallyOrder)`.
- **Acceptance.**
  - `raceHud.test.ts`: `formatFinishAction` returns "TAP FOR NEW RALLY" for a void, not-done view.
  - Browser: drive a cut on stage 1 with `__rally.setInput` (straight across a hairpin), let it finish,
    then tap. The game lands on forest stage 1 `countdown` with `__rally.rally.current === 0`.
- **Files:** `src/game/raceHud.ts`, `src/game/raceHud.test.ts`, `src/main.ts` (`proceedFromFinish`).

**Next phase (not a small task; this is the path to 9): a third stage.**
- With F1–F5 in, the rally *feels* right, but it is two known layouts.
- Commission a GLM research task to scope either:
  - a third biome stage, or
  - reversed forest and desert layouts. Kicker lips are one-directional, so a reverse needs its own jump
    specs, and the pace notes and pars would need re-running.
- Then split the build into small tasks: track spline, biome print, props, par via `lapSim`.
- A three-stage rally of ~3:45 with splits is where I expect "I'd replay immediately".

## Parallel batches

The hotspots:
- `main.ts`: M2, F1a, F1b, F2, F3b, F4, F5;
- `raceHud.ts`: F2, F3b, F4, F5;
- `rally.ts`: F3a.

1. M2 (`main.ts` pointerdown guard plus helper) ‖ F3a (`rally.ts`) ‖ F1b (`hud.ts`; one option line in
   `main.ts`'s `createHud` call, so it is far from M2's handler) ‖ M3 (device run, no code).
2. F1a (`main.ts` start-up) ‖ F2 (`raceHud.ts`; one draw argument in `main.ts`), after M2.
3. F3b (`raceHud` banner plus `main.ts`), after F3a and F2.
4. F4 (`raceHud` final card plus `main.ts`), after F3b.
5. F5 (`raceHud` foot line plus `proceedFromFinish`), after F4.
6. A2, whenever the user decides (the desert `PRINT` only).

## Notes for the next round

- **Rally harness.** Drive the loaded stage without `switchMap`, `placeAt` or `restart`, then dispatch
  `new PointerEvent('pointerdown')` on the canvas to advance. In portrait the RALLY tab is inside the MAP
  menu.
- **The bot's numbers are deterministic.** Every stage time this round matches round 5 to the hundredth.
- **Punch check.** Sample car |NDC| every 1/120 s for 0.45 s after each `boostTarget` jump of ≥ 0.25.
- **Frame rate** is still not measurable here (SwiftShader). M3 needs a phone.
