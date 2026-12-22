# Review round 5: grid hold, kicker, sight lines, pace notes, re-par, portrait widen (commits 993f867..e539be3)

Reviewer: Claude Opus. Method: headless Chrome (SwiftShader) against the dev server.

- **Driver.** The round-4 human-like controller, unchanged:
  - a 133 ms delay, dead-reckoned forward;
  - a 4 /s steer rate, clamped at 0.85;
  - 0.18 s full-lock flicks for the drift styles.

  "Sloppy" now means a 200 ms delay plus steering noise. A 333 ms delay weaves off the
  forest's opening esses on every seed, which is no longer a useful human model.
- **Laps.** Eleven styles per map, one flying lap each, through `__rally.step(1/120)` with
  live colliders. Laps after the first race the PB ghost.
- **Portrait study.**
  - I put a scratch copy of the repo on its own port, where `PORTRAIT_WIDEN`, a
    portrait-only horizontal edge margin and `LOOKAHEAD_SECONDS` come from URL
    parameters.
  - For each variant I drove a drifty lap of each map at 390×844@3 and measured, every
    0.5 s:
    - the seconds of centreline in frame ahead of the car, at speeds over 15 m/s;
    - the car's on-screen length in CSS px, and its NDC position;
    - `renderer.info`.
- **Screenshots.** 844×390@3 and 390×844@3 with `isMobile`/`hasTouch`.
  - I measured the cel target (recipe shares) at 18 frames.
  - I measured road occlusion (road-flag pixels with scenery shown ÷ hidden) at the same
    frames.
  - I sampled the camera after boost bursts.
- **Touch.** One CDP touch session at 390×844 from a cold load.
- **Checks.** `pnpm test` (769 passed) and `pnpm typecheck` are green.

This round writes only this file. My scripts and screenshots stayed in the scratchpad.

## Fun: 8 / 10 (round 1: 5, round 2: 6, round 3: 7, round 4: 8)

It is a strong 8, and the closest the game has been to a 9. Every round-4 "cheated"
moment is gone. It is not yet "I'd replay immediately and tell a friend", for the four
reasons listed under "What blocks a 9".

**What got better (all verified).**

- **The grid holds.** On a cold load, 5.5 s untouched leaves `countdown`, `time 0`, the
  "3" settled at full size, the DRAG TO STEER / HOLD FOR GAS tabs showing, and no
  audio.
  - The first gas touch unlocks audio and starts the beat.
  - A restart after a finish still counts down at once.
  - The first lap is no longer spent reading hints.
- **The desert kicker lands on the deck.**
  - Desert drifty (r<35, plan 17) runs **72.78 s with 0.0 s off-road**. In round 4 it
    lost 4.4 s off-road there.
  - It is 2.8% faster than tidy grip (74.87), which meets round 4's F2 target (≥ 2.5%,
    ≤ 1 s off).
  - So drifting is now the winning style on both maps.
- **The forest shows its road.** Road occlusion is **4–9%** at forest s 300, 1060, 1100,
  1200 and 1620, in both orientations. It was 51–67% at s 1100/1200, and the bank pines
  no longer print over the deck.
- **The medals read right to a human.**

  | | Forest | Desert |
  | --- | --- | --- |
  | Tidy grip | silver (78.31) | silver (74.87) |
  | Push | gold | gold |
  | Every drifty variant but r<25 | gold | gold |
  | Flat out | **bronze** (81.46, with 13.6 s off and 87 contact frames) | silver by **0.01 s** (77.88 against 77.89); see F6 |
  | Sloppy, 200 ms | silver for both grip and drift | silver grip, gold drift |

  Gold now means "you drifted".
- **Pace captions** ("HAIRPIN LEFT!") letter in the HUD's paper-tab style, clear of the
  car, in both orientations. They are the first thing in the game that says "rally"
  rather than "racer", and they warn of the hairpins that portrait cannot show in time.

**What blocks a 9.**

1. **The signature beat shoves the hero off screen.**
   - The VRRROOM burst calls `cameraRig.punch(BOOST_WORD_PUNCH = 0.5)`. That halves the
     view span for ~0.3 s around the *frame centre*.
   - The car is offset from that centre by the lead, so the zoom doubles its NDC offset.
   - Sampled after real bursts on the forest (landscape), the car sits at NDC
     (0.58, 0.70), (0.24, **0.75**) and (0.62, 0.67), against ≤ ~0.48 at rest. It then
     takes ~0.25 s to settle back.
   - At s≈698 the car's roof is clipped by the top edge, beside the minimap tab, in the
     landscape screenshot.
   - Every lap has 6–9 bursts, so the reward moment is the one moment the player can't
     see their car. It also halves the road ahead just as the car accelerates out of a
     bend. (M1)
2. **A careful newcomer's first finish says "NO MEDAL −9.87 TO GOLD".**
   - The careful style (clean, 0 off-road) runs 86.40 s on the forest, and the bronze
     line is 85.47. It earned bronze in round 4, before the re-par.
   - The card then measures the gap to *gold*, ten seconds away, rather than to bronze,
     one second away.
   - A clean but slow first lap should end on "almost!", not "nowhere near". (F1)
3. **Portrait shrinks the car to a red speck.**
   - With `PORTRAIT_WIDEN = 1.6` the car is a median **24.8 CSS px** long (p10 14.5 px,
     when heading toward the camera). In landscape it is 39.8 px. That is ~4 mm on a
     6-inch phone.
   - It still reads as the hero (red or navy plus a keyline against green or yellow), but
     the drift angle, which is the skill, is hard to judge at that size.
   - A better framing gets nearly all of 1.6's road-ahead with a bigger car. See "The
     portrait trade-off" and F2.
4. **Content and a reason to come back.**
   - Once a player has gold on two 75–80 s laps, the only goals left are the PB ghost and
     the drift total.
   - A friend you show it to has five minutes of game.
   - This is the real ceiling. 1–3 are small and make the existing game feel right, but
     a 9 needs a longer loop. The cheapest is a two-stage rally (F4); after that, more
     stages.

### The portrait trade-off (asked)

Each variant is one drifty lap per map at 390×844@3. The road-ahead figures are seconds
of centreline in frame at speeds over 15 m/s, for forest / desert.

| Variant | Ahead p10 | Ahead median | Ahead worst | Car, median CSS px | Forest draws p90 / max (> 120) | Forest tris p90 / max |
| --- | --- | --- | --- | ---: | --- | --- |
| Landscape (reference) | 1.73 / 1.69 | 2.13 / 2.09 | 1.14 / 0.99 | 39.8 | 96 / 106 (0%) | 113k / 123k |
| **P 1.6 (today)** | 1.41 / 1.45 | 1.92 / 1.86 | 1.08 / 0.88 | **24.8** | 117 / **132** (5%) | 133k / 163k |
| P 1.4 | 1.25 / 1.26 | 1.67 / 1.62 | 0.92 / 0.80 | 28.4 | 109 / 123 (1%) | 128k / 158k |
| P 1.25 | 1.12 / 1.13 | 1.52 / 1.46 | 0.85 / 0.71 | 31.8 | 104 / 116 (0%) | 122k / 154k |
| **P 1.4 + side margin 0.18** | 1.36 / 1.39 | 1.89 / 1.79 | 1.08 / 0.88 | **28.4** | 109 / **124** (2%) | 128k / 159k |
| P 1.45 + side margin 0.18 | 1.41 / 1.43 | 1.89 / 1.86 | 1.08 / 0.88 | 27.4 | 111 / 125 (2%) | 131k / 159k |
| P 1.4 + side margin 0.16 | 1.41 / 1.42 | 1.89 / 1.86 | 1.08 / 0.88 | 28.4 | 108 / 124 (1%) | 128k / 159k |
| P 1.4 + side 0.18 + lookahead 2.4 s | 1.36 / 1.39 | 1.91 / 1.81 | 1.08 / 0.88 | 28.4 | 108 / 121 (1%) | 123k / 158k |
| P 1.6 + lookahead 1.8 s | 1.41 / 1.45 | 1.97 / 1.88 | 1.08 / 0.88 | 24.8 | 117 / 133 (5%) | 135k / 163k |

- The side margin is the car's horizontal `EDGE_MARGIN` in portrait only; vertical and
  landscape stay 0.26.
- The desert stays ≤ 108 draws and ≤ 99k triangles in every variant.

**What the numbers say.**

- **The widen buys road-ahead the expensive way.**
  - Going 1.25 → 1.6 scales the whole frame by 1.28×, but adds only 0.3 s at p10.
  - In portrait the binding edge is the *side*: the narrow width runs out, not the
    height.
  - Most of the extra area is pine above and below a sideways road. At forest s 1100 the
    road is 7,998 cel pixels in portrait against 27,977 in landscape.
- **Letting the car ride closer to the trailing side edge buys the same road-ahead
  cheaply.**
  - With 1.4 plus a portrait side margin of 0.18, the car rides at most 18% of the width
    from the side edge, against 26% today. That gets within 0.05 s of 1.6 on every
    statistic.
  - It is 15% larger (28.4 against 24.8 px), and the forest draw p90 drops from 117 to
    109 (peak 132 → 124).
  - Vertical framing is unchanged, so the thumbs and the hint band at the bottom are
    unaffected.
- **A longer lookahead does nothing.** The worst cases (forest s≈1487, desert s≈327) are
  bends that leave the narrow frame whatever the lead.
- **Triangles barely move** (163k → 159k). The overrun is terrain plus `pine-far` at the
  s≈1568 hairpin approach, not view size. The draws and triangles above the guide are
  therefore not a reason to pick a widen. On a phone, the fill-rate cost of the PRINT
  pass dwarfs 10 extra draws; M3 (a device run) is still what decides perf.

**Recommendation (F2).** Use `PORTRAIT_WIDEN = 1.4` with a portrait-only horizontal edge
margin of 0.18.
- If the round-4 bar (p10 ≥ 1.4 s) must hold exactly, use 1.45 instead and give up 1 px
  of car.
- Don't go back to 1.25 alone: it loses 0.3 s of p10, and the pace captions cover only
  ≤ 20 m bends.
- This depends on M1: with the car riding nearer the edge, the punch bug would throw it
  fully off screen.

### Measured laps (human-like controller, one flying lap, live colliders)

Medal lines: forest 76.53 / 80.03 / 85.47; desert 74.49 / 77.89 / 83.18.

| Map / style | Time | Medal | Drift s / pts | Off-road s | Contact frames | Boosts |
| --- | ---: | --- | --- | ---: | ---: | ---: |
| forest careful (plan 9, 0.92 top) | 86.40 | **none** | 0.7 / 193 | 0 | 0 | 0 |
| forest normal (plan 12) | 80.55 | bronze | 0.9 / 298 | 0.2 | 0 | 1 |
| forest tidy (plan 14) | 78.31 | silver | 0.9 / 316 | 0.3 | 0 | 1 |
| forest push (plan 16) | 76.46 | gold | 2.7 / 601 | 0.3 | 0 | 2 |
| forest flat | 81.46 | bronze | 8.3 / 664 | 13.6 | 87 | 2 |
| forest drifty (r<35, plan 17) | 75.69 | gold | 14.2 / 4,362 | 0.3 | 0 | 8 |
| forest drifty (r<35, plan 19.5) | **74.27** | gold | 12.2 / 4,151 | 0.3 | 0 | 8 |
| forest drifty (r<45, plan 16) | 76.48 | gold | 12.3 / 3,789 | 0.3 | 0 | 7 |
| forest drifty (r<25, plan 14) | 77.92 | silver | 11.6 / 2,333 | 0.2 | 0 | 6 |
| forest sloppy grip (200 ms) | 78.59–78.63 | silver | 4.5 / ~720 | 0 | 0 | 3 |
| forest sloppy drift (200 ms) | 78.13–78.51 | silver | 10.6 / ~2,230 | 4.2 | 0–1 | 5 |
| desert careful | 81.63 | bronze | 0 / 0 | 0 | 0 | 0 |
| desert normal | 76.80 | silver | 1.7 / 247 | 0 | 0 | 1 |
| desert tidy | 74.87 | silver | 3.4 / 550 | 0 | 0 | 2 |
| desert push | 73.33 | gold | 4.8 / 853 | 0 | 0 | 3 |
| desert flat | 77.88 | **silver** | 10.1 / 219 | 12.3 | 4 | 0 |
| desert drifty (r<35, plan 17) | **72.78** | gold | 13.3 / 4,494 | **0** | 0 | 9 |
| desert drifty (r<35, plan 19.5) | 74.00 | gold | 10.8 / 2,717 | 3.1 | 0 | 6 |
| desert drifty (r<45, plan 16) | 73.37 | gold | 14.4 / 5,123 | 0 | 0 | 9 |
| desert drifty (r<25, plan 14) | 75.08 | silver | 11.4 / 3,251 | 0 | 0 | 6 |
| desert sloppy grip (200 ms) | 75.66 | silver | 5.4 / ~650 | 0 | 0 | 3 |
| desert sloppy drift (200 ms) | 73.54–73.62 | gold | 11.4 / ~4,450 | 0 | 0 | 9 |

- Every forest time not involving sloppiness matches round 4 to the hundredth: the
  forest handling and track did not change, and the bot is deterministic.
- The one desert drifty off-road stretch (plan 19.5) is at s 564–633, the second S-pair
  taken too hot. That is the player's fault, not the track's.
- Ghost: hidden stretches still occur only nose-to-tail; a careful lap behind a drifty PB
  hid the ghost for the first 5.8 s only. No change needed.

### The first 30 seconds on a phone (cold load, 390×844 touch)

| When | What happens |
| --- | --- |
| 0–5.5 s, untouched | Grid held on a full-size "3"; hint tabs; minimap; silence. ✓ |
| First touch on the right half | Audio unlocks; the countdown runs 3-2-1; the car launches at GO and reaches 13.8 m/s about 1.4 s after GO. ✓ |
| Slow 44 px left drag | Steer −0.49, no drift. ✓ |
| GAS ring and steer anchor | Both draw, low and clear of the car. ✓ |
| First stretch in portrait | The road is a thin sideways band, and ~85% of the frame is pine. The car is a ~25 px red block on the left. |
| First finish (careful, clean) | **"NO MEDAL / −9.87 TO GOLD"**. |

The grid hold fixed the start. The two weak spots left are how small the car is in
portrait (F2) and how the first finish is worded (F1). One more nicety: nothing says the
"3" is *waiting* for you, beyond the yellow HOLD FOR GAS tab. A gentle pulse on that tab
while the hold is armed would make it obvious (F5).

## Aesthetics verdict: on-style and calmer than ever; the forest is legible now, and the desert hue is still the user's call

- **Forest.**
  - `foliageShadow` takes 19.5–25.8% of a frame, and no recipe exceeds 26%.
  - The road reads through the hairpin section in both orientations.
  - Fine dots throughout. The dark occlusion disc is unchanged and still correct.
  - There are no drastic dark patches. The small magenta-dot ground patches under the
    pines are the only "dirty" note, and they stay at a few percent of the frame.
- **Desert.**
  - `sandDrift` (one-ink Y100) peaks at **34%** of the frame at s≈470, landscape. That is
    under the ~35% cap but at it. It is a pale field, not a dark one, so it is a watch
    item, not a fix.
  - Heavy ink (≥ 150% non-K) is 0.8–3.4%.
  - The coral-pink hardpan is unchanged: A2 still waits on the user, and I stand by
    round 4's recommendation.
- **The LOD grade is invisible** within ~25 m of the road in the before/after shots, and
  the far boulder chunking leaves no seams.
- **The pace caption box** is the HUD's paper tab with heavy lettering. It reads as a
  1960s narrator box ("HAIRPIN LEFT!"), and it is the right voice for this game.
- **The boost punch** is the one off-style moment. A 2× zoom kick for 0.3 s with the car
  crushed into a corner reads as a camera glitch, not a comic "panel smash". A small
  1.25–1.33× kick centred on the car would read as emphasis (M1).

Nothing reads like art of rally or Absolute Drift.

## Must fix (bugs, contracts, perf)

**M1. The boost punch must zoom about the car, not the frame centre.**
- **Problem.**
  - `cameraRig.update` applies `scale = zoom × widen × (1 − punchDip)` to the span, but
    keeps `leadScreenX/Y` in metres.
  - A punch therefore multiplies the car's NDC offset by `1 / (1 − punchDip)`.
    `BOOST_WORD_PUNCH = 0.5` doubles it, putting the car at NDC 0.67–0.75: under the
    top HUD row, or clipped by the edge (forest s≈698, landscape).
  - It happens 6–9 times a lap, on the reward beat.
- **Fix.**
  - In `cameraRig.ts`, scale the applied lead by the same `(1 − punchDip)`, so the car
    keeps its screen position while the view tightens around it.
  - Lower `BOOST_WORD_PUNCH` in `juice.ts` to **0.25** (a 1.33× kick). It stays
    8× the drift-entry punch, but no longer halves the road ahead while the car
    accelerates out of a bend.
- **Acceptance.**
  - `cameraRig.test.ts`: with a steady lead, the car's screen-space offset as a fraction
    of the span is within 2% of its pre-punch value at the punch peak, for amounts 0.03,
    0.25 and 0.5.
  - In the browser, sampled every 1/60 s for 0.4 s after each burst over a drifty forest
    lap: the car's |NDC| stays ≤ 0.52 in both orientations.
- **Files:** `src/game/cameraRig.ts`, `src/game/cameraRig.test.ts`, `src/game/juice.ts`
  (the constant only).

**M3 (carried). The phone frame-rate run.**
- It still needs a device.
- Forest portrait peaks at 132 draws and 163k triangles today (s≈1568). After F2 the
  peak is 124 / 159k.
- Measure ≥ 100 fps at print ×1 on a mid-range Android, portrait, forest, at s≈1568,
  with the Debug HUD. Record the result in `docs/prototype/README.md`.
- Cut geometry only if it fails: forest-only `pine-far` density beyond 60 m of the road.

## Aesthetics item

**A2 (carried; taste call).** The desert hardpan should be earth-orange (`dirtLit` C0
M50 Y100), not coral pink. Do it only if the user agrees; the spec is as in round 4.

## Fun improvements, ranked by gain per effort

**F1a. The finish card names the next medal, not gold.** *(highest gain, tiny)*
- `finishMargin` reports the gap to the **next medal up**:
  - no medal → "−0.93 TO BRONZE";
  - bronze → "TO SILVER";
  - silver → "TO GOLD";
  - gold keeps the PB / GOLD BY lines.
- `FinishMarginInput` gains `silverSeconds` and `bronzeSeconds`; `drawFinish` passes
  `race.medalTimes`.
- **Acceptance.** `raceHud.test.ts` covers all four medals:
  - no medal at 86.40 against bronze 85.47 prints "−0.93 TO BRONZE";
  - silver prints "TO GOLD";
  - the ceil rounding is unchanged.
- **Files:** `src/game/raceHud.ts`, `src/game/raceHud.test.ts`.

**F1b. A clean careful lap earns bronze on both maps.** *(tiny)*
- Set `MEDAL_RATIOS.bronze` from 1.10 to **1.13**. Gold and silver are unchanged.
  - Forest bronze becomes 87.80; the careful lap runs 86.40.
  - Desert bronze becomes 85.45; the careful lap runs 81.63.
- **Acceptance.**
  - `lapSim.test.ts`: `flat@human` is still bronze at best on both maps.
  - `race.test.ts` is updated wherever it pins the ratio.
- **Files:** `src/game/race.ts`, `src/game/race.test.ts`, `src/game/lapSim.test.ts` (if
  it pins a line).

**F2 (after M1). Portrait framing: a 1.4 widen plus a tighter side margin.**
- Set `PORTRAIT_WIDEN = 1.4`.
- Add `PORTRAIT_EDGE_MARGIN_X = 0.18`, used for `maxX` only when `view.portrait`. Vertical
  and landscape keep `EDGE_MARGIN = 0.26`.
- Update the `PORTRAIT_WIDEN` comment: the side margin, not the widen, buys the
  road-ahead.
- **Acceptance.**
  - `cameraRig.test.ts`: in portrait, a sideways heading leads to 0.32 × spanX (it is
    0.24 today), and a vertical heading still stops at 0.24 × spanY.
  - Measured in the browser at 390×844 over a drifty lap of each map:
    - seconds-ahead p10 ≥ 1.35 and median ≥ 1.75;
    - median car length ≥ 28 CSS px;
    - forest draws p90 ≤ 110;
    - with M1 in, |NDC| ≤ 0.66 at all times.
- **Files:** `src/game/cameraRig.ts`, `src/game/cameraRig.test.ts`.

**F3. A two-stage rally: the cheapest reason to come back.** *(the path to 9)*

**F3a. The data and the rules.**
- Add a pure `src/game/rally.ts`: `createRally(stages: MapId[])` with
  - `startStage()`,
  - `finishStage(time, valid)`,
  - `current`, `total`, `done`,
  - `medal`, the aggregate time against the summed par lines using `MEDAL_RATIOS`.
- A cut stage voids the rally total.
- **Acceptance.** `rally.test.ts`:
  - two stages sum;
  - a cut voids the total;
  - the medal uses summed lines;
  - `done` only after the last stage.
- **Files:** `src/game/rally.ts`, `src/game/rally.test.ts`.

**F3b (after F3a). Wire it in.**
- Add a RALLY tab to the map menu. Forest then desert, each with its own grid hold.
- The finish card shows the stage time and the running total. After the last stage it
  shows the rally medal, with the PB total kept in `localStorage` per stage order.
- **Acceptance.**
  - Browser: a scripted rally runs forest → desert → a rally card.
  - Commit screenshots `docs/prototype/r5f3-rally-*.png` in both orientations.
- **Files:** `src/main.ts`, `src/game/raceHud.ts` (the card line only).

**F4. Catch the lead up after a hairpin.** *(small; measure first)*
- **Problem.** After a direction reversal, `LEAD_RATE = 1.5` leaves the car on the
  *leading* side of the frame for ~0.5 s. At forest s≈1100 in portrait, the car is right
  of centre while heading right, with ~80 CSS px of road ahead.
- **Fix.** When the lead goal's direction differs from the current lead by more than
  90°, use a rate of 3.
- **Acceptance.**
  - `cameraRig.test.ts`: the lead swings from +max to −max in ≤ 0.6 s, where today it
    takes ~1.2 s, with no overshoot.
  - Browser: the forest portrait worst seconds-ahead (s≈1487) does not get worse, and
    the p10 does not drop.
- **Files:** `src/game/cameraRig.ts`, `src/game/cameraRig.test.ts`.

**F5. Show that the grid is waiting for you.** *(tiny)*
- While the grid hold is armed, pulse the HOLD FOR GAS tab's scale (1.0 → 1.06 at
  ~1.5 Hz), drawn on the overlay.
- `RaceHud.draw` gets a `held` flag (main already knows `waiting`).
- **Acceptance.**
  - The overlay stays < 0.3 ms.
  - Commit a screenshot `docs/prototype/r5f5-held.png`.
  - `raceHud.test.ts`: the pulse scale is 1 when not held.
- **Files:** `src/game/raceHud.ts`, `src/game/raceHud.test.ts`, `src/main.ts` (one
  argument).

**F6. Keep flat-out well outside silver on the desert.** *(tiny; tests only, unless it
fails)*
- The in-page human bot's desert flat run is 77.88 s against a 77.89 silver line.
- Add a margin to the `lapSim` assertion: `flat@human` ≥ silver line + 0.5 s on both
  maps.
- If the desert fails, move only the desert `parSeconds` down by the smallest step that
  passes all three `@human` assertions.
- **Files:** `src/game/lapSim.test.ts`, and `src/world/biomes/desert.ts` (`parSeconds`
  only, if needed).

**Next phase (not a small task): more stages.**
- After F3, the ceiling is two layouts.
- Scope a third stage, or reversed layouts, as a GLM research task. Kicker lips are
  one-directional, so a reverse needs its own jump specs.

## Parallel batches

The hotspots:
- `cameraRig.ts`: M1 → F2 → F4;
- `raceHud.ts`: F1a → F5 → F3b;
- `main.ts`: F5 → F3b.

1. M1 (`cameraRig`, `juice` constant) ‖ F1a (`raceHud` `finishMargin`) ‖ F1b (`race.ts`
   ratios) ‖ F3a (`rally.ts`) ‖ F6 (`lapSim.test`) ‖ M3 (device run, no code)
2. F2 (`cameraRig`, after M1) ‖ F5 (`raceHud` + `main.ts`, after F1a)
3. F4 (`cameraRig`, after F2) ‖ F3b (`main.ts` + `raceHud`, after F3a and F5)
4. A2, whenever the user decides (desert `PRINT` only; it conflicts with F6 only if F6
   moves `parSeconds`).

## Notes for the next round

- **Sloppy driver.** Use a 200 ms delay with noise 0.006. At 333 ms the dead-reckoning
  controller weaves off the forest's opening esses on every seed.
- **Portrait variants.** A scratch copy of the repo on another port is the cheap way to
  compare framings. Read the constants from `location.search` there, never in the repo.
- **Car NDC.** Project `player.pose.position`.
  - At rest the lead keeps it at |NDC| ≤ ~0.5.
  - Sample at 1/60 s for 0.4 s after each burst to catch the punch.
  - My 0.5 s samples caught the 0.96 excursion only once.
- **Desert `sandDrift`** sits at 31–34% in several frames. Re-measure it if any desert
  print change lands.
- **Frame rate:** still not measurable here (SwiftShader). M3 needs a phone.
