# Review round 9: the alpine ladder, judged like a player (commits ed44224..40bc857)

Reviewer: Claude Opus. Method: headless Chrome (SwiftShader) against the dev server on :5280, driven from
Playwright.

- **Two drivers, both live, with colliders, snowbanks and auto-resets.**
  - **Mine.** The round-8 in-page human controller, unchanged. It reproduces round 8 to 0.01 s (forest
    drifty 75.69, tidy 78.31).
    - The styles are drifty (plan 17), tidy (plan 14), careful (plan 9, 0.92 top) and flat-out.
    - Sloppy is drifty with a 200 ms delay and steering noise 0.006.
  - **The shipped bot.** `__rally.autoLap(style, {human: true, delay})`.
- **A human-spread sweep, which is new this round.** One bot run says little about players, so every
  stage was driven 175 times:
  - delays of 0.10, 0.133, 0.167, 0.2 and 0.25 s;
  - steering noise of 0, 0.004 and 0.008, with two seeds;
  - cornering plans of 16/17/18 for drifty and 13/14/15 for tidy, plus flat-out.

  That is 525 laps on HEAD, 175 more on `e48e36e` (just before M1b) for an A/B, and 525 with an
  **along-track dead-reckon**. The last set tests the fix proposed in `docs/research/forest-flat.md`
  on my controller.
- **`autoLap` over five delays** (0.1–0.25 s) on all three stages, as well as the six-run matrix.
- **Rallies.**
  - **Landscape, 844×390@3.** Five full rallies: drifty, tidy, careful, sloppy and flat-out.
  - **Portrait, 390×844@3.** A tidy rally and then a drifty rally, from the RALLY button, with
    `renderer.info` sampled every 0.5 s.
- **Poses.** Seven landscape and five portrait alpine poses, plus forest and desert, each with a cel-target
  share and an occlusion count.
- **Touch.** A CDP touch session from a cold load at 390×844.
- **Checks.** `pnpm test` (928 passed) and `pnpm typecheck` are green.

This round writes only this file. Scripts and screenshots stayed in the scratchpad.

## Fun: 9 / 10 (round 1: 5 → 6 → 7 → 8 → 8 → 8 → 8 → 8 → 9)

**It is a 9.** Round 8 said "fix M1 and A1 and I expect a 9". Both landed.

The alpine ladder now tells players the truth:

- Drifting wins.
- Tidy driving earns silver.
- Mashing the gas earns bronze, every time.

The ladder no longer depends on where the banks fall. I ran the full rally end to end in both
orientations and would now tell a friend about it.

**Your question: is a 0.03 s par margin acceptable for real players? Yes.** The 0.03 s is the margin
on two particular bot runs. It is not the margin a player sees.

- **Two of the six runs make the band look narrow.**
  - The `autoLap` drifty run at 133 ms smashes four props and swings ±0.5 s between delays: 84.33,
    83.93, 83.52, 83.73 and 90.42 across 0.1–0.25 s.
  - Requiring that one run to be gold is what squeezes the band to 0.06 s.
- **Players fall into well-separated groups.** Across my 175-lap sweep, by style:

  | Alpine, HEAD | Group (delay 0.133–0.2, plan 17 / 14) | Whole sweep | Times |
  | --- | --- | --- | --- |
  | Drifty → gold (83.96) | **14 / 15** | 41 / 75 | 0.1–0.2 s: median 83.4, best 81.86 |
  | Tidy → silver | **15 / 15** | 51 / 75 | plan 14: 84.32–84.93, **0.36–0.97 s outside gold** |
  | Flat → bronze (87.80) | **15 / 15** | **25 / 25** | 88.08–88.99, **0.28–1.19 s outside silver** |

  Before M1b (`e48e36e`, old par), the same groups were tidy **0 / 15** silver (it took gold) and flat
  **0 / 25** bronze (it took silver). M1a–c fixed the ladder.
- **Alpine is now the best-calibrated stage, not the worst.** The same group counts on the other
  stages:

  | Group (delay 0.133–0.2) | Alpine | Forest | Desert |
  | --- | ---: | ---: | ---: |
  | Drifty gold | 14 / 15 | **7 / 15** | 15 / 15 |
  | Tidy silver | 15 / 15 | 15 / 15 | 15 / 15 |
  | Flat bronze | 15 / 15 | **10 / 15** | 14 / 15 |

- **The misses are where you would expect them.**
  - Drifters at 0.25 s fall to silver or bronze on every stage.
  - A tidy driver who corners at 15 m/s² (plan 15) takes gold on alpine (18 / 20) and on desert
    (15 / 20). That is near-limit grip driving, and earning gold for it is defensible.
  - The weak spot is **forest**, not alpine (see F2).

**Recommendation: keep par 85.24. Don't apply the forest-flat bot fix and re-par everything. Change the
par rule instead (M1).**

- I put the proposed along-track dead-reckon into my controller and re-ran all 525 laps:

  | Group (delay 0.133–0.2) | Chord (today) | Along-track |
  | --- | --- | --- |
  | Forest flat bronze | 10 / 15 | **15 / 15** ✓ |
  | Alpine flat bronze | 15 / 15 | **10 / 15** ✗ (87.08–87.78 silver) |
  | Desert drifty gold | 15 / 15 | **8 / 15** ✗ |
  | Drifty laps with no medal (whole sweep) | 2 | **50** ✗ |

- The fix moves the knife-edge from forest to alpine and makes the drifting bot much more chaotic.
  The bot would be re-tuned to the tracks instead of to people, so the re-par would chase a new artefact.
- The forest-flat research was right about the mechanism. The forest hairpin exit and the s≈1055
  corner are knife-edges for **any** controller. They are track problems (F2), not bot problems.

**What holds it short of a 10.**

1. **Forest is now the softest ladder (F2).**
   - A 200 ms drifter is silver on forest 15 / 15 times.
   - The cost comes from two places: two off-roads at **s 600–690** (1.35 s) and **s 1064–1086**
     (0.6 s). The second is the same corner where the flat bot misses its reset.
   - That is why the sloppy rally is now **235.27 silver**, 0.29 s outside the new rally gold of
     234.98. It had gold in round 8, when the rally gold line was 236.03.
2. **On alpine, drifting harder doesn't pay.**
   - A drifter planning at 18 is *slower* than one planning at 17 on alpine (83.88 against 83.17
     median). On forest and desert it is faster.
   - The loss is at the last ess (s 495–555): a committed flick slides into deep snow and costs 1.3 s.
     This happened before M1b as well, so the run-off windows did not cause it.
   - The drift advantage on alpine is 1.4 s (drifty 83.17 against tidy 84.56). It is 2.0 s on desert
     and 2.6 s on forest.
3. The rock ladder still prints red in places (A2b), and the frame-rate check on a phone (M3) is still
   not done.

### Measured rallies (landscape, my controller, live colliders)

| Style | Forest | Desert | Alpine | Total | Rally medal |
| --- | ---: | ---: | ---: | ---: | --- |
| Drifty | 75.69 gold | 72.78 gold | 82.28 gold | 230.75 | gold |
| Tidy | 78.31 silver | 74.87 silver | **84.60 silver** ✓ | 237.78 | silver |
| Careful | 86.40 bronze | 81.63 bronze | 93.34 bronze | 261.37 | bronze |
| Sloppy drift | **78.51 silver** | 73.54 gold | 83.22 gold | 235.27 | **silver** (by 0.29) |
| Flat out | 81.45 bronze | 77.90 bronze | **88.63 bronze** ✓ | 247.98 | bronze (2.26 outside silver) |

The medal lines are:

| | Gold | Silver | Bronze |
| --- | ---: | ---: | ---: |
| Alpine (par 85.24) | 83.96 | 87.80 | 96.32 |
| Rally | 234.98 | 245.72 | 269.57 |

The portrait rallies give the same times. The drifty finish card reads "3:50.75 GOLD, PB −7.03, NEW
BEST!", and its three gold chips fit at 390 px.

### `autoLap` over five delays (HEAD, live)

| Stage / style | 0.10 | 0.133 | 0.167 | 0.20 | 0.25 |
| --- | --- | --- | --- | --- | --- |
| Alpine drifty | 84.33 S | 83.93 G | 83.52 G | 83.73 G | 90.42 B |
| Alpine clean | 84.78 S | 85.46 S | 85.27 S | 85.22 S | 86.72 S |
| Alpine flat | 88.72 B | 88.43 B | 88.77 B | 88.33 B | 88.49 B |
| Forest drifty | 75.47 G | 76.18 G | **77.08 S** | **77.63 S** | 83.49 B |
| Forest flat | 80.60 B | 81.28 B | 80.40 B | **78.84 S** | 80.85 B |
| Desert drifty | 73.93 G | 74.17 G | **74.57 S** | 72.79 G | 75.88 S |
| Desert flat | 80.25 B | 80.91 B | 80.84 B | 80.63 B | 80.28 B |

- Clean is silver in all 15 cells.
- Alpine flat-out is bronze at every delay, by 0.53–0.97 s.
- Taking the median over delays 0.1–0.2, alpine drifty is 83.83 (gold by 0.13 s) and flat is 88.58
  (0.78 s outside silver).

## Aesthetics verdict: A1 worked and the pink fields are gone. A2 is half done: the boulders read as tan stones with snow caps, but `rockShadow` still prints red, on rock ribs and on the portrait finale. There are no dark patches.

**Alpine, measured** (cel shares, shadows off):

| Pose | snowSlab | snowShadow | Rock (lit+mid+shadow) | snowLit | snowGlint | Top recipe |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| L 480 (ess) | — | 9.1 | ~4 | 16.2 | — | snowMid 32.2 |
| L 566 (sw 1) | — | 4.8 | — | **34.3** | 6.5 | snowLit 34.3 |
| L 835 (sw 2) | 8.9 | — | ~6 | 22.4 | — | snowMid 30.8 |
| L 1300 (kink) | — | — | ~12 | 26.5 | — | snowLit 26.5 |
| L 1462 (sw 4) | 6.3 | — | — | 22.1 | 9.2 | snowLit 22.1 |
| L 1830 (final) | — | — | — | 19.9 | 9.8 | snowMid 25.1 |
| P 1300 | 4.9 | — | 12.5 | 31.9 | 7.4 | snowLit 31.9 |
| P 1830 | 5.0 | 7.8 | **~16** | 12.5 | — | snowMid 23.2 |

- **Every recipe is under 35%.** snowLit at switchback 1 is still the closest, at 34.3%.
- **snowSlab is ≤ 8.9% everywhere** (round 8: up to 20.7%). A1 did exactly what was asked.

**What the eye sees.**

- **The snow is back.** The pass reads as blue C-dot snow on cream again, with green firs, small
  lavender slab accents and violet wind-scour bands. The valley straight at s 1900, firs either side
  of the road, is the best snow frame in the game.
- **The boulders are much better.**
  - The lit and turned faces are now buff and tan (M25 Y25 / M25 Y50), with paper snow caps and a
    keyline.
  - At pose scale they read as stones in snow.
- **`rockShadow` is still red.**
  - It is C25 **M50** Y50. On the away faces, and on the steep-face terrain that uses the same ladder,
    the magenta 50% screen wins, so it prints salmon-red with navy overlaps.
  - In the portrait finish card (bottom left) and the P 1830 pose, a rock rib still covers about a
    sixth of the frame in red and orange. That is the last loud field on the stage.
- **Yellow glint shards.** They are flat Y50 planes, 7–10% of the finale frames. In portrait they
  stack up with the orange rock as yellow slabs. They are not wrong, but on a snow stage this is the
  next-loudest thing (A3, optional).
- **Neither is dark, and neither is the rejected look.**

**The standing constraints.**

| Constraint | Verdict |
| --- | --- |
| 1960s Ditko/Lee print | Yes. Alpine is calmer than round 8; one red field is left (A2b). |
| Not like art of rally or Absolute Drift | Yes. Dense screens and keylines everywhere, never white minimalism. |
| No drastic dark patches | Yes. The darkest field is the ≤ 9.1% `snowShadow` on away faces. |
| Fine dots | Yes, at the default fine pitch in both orientations. |
| Dark occlusion circle | Works on forest. On alpine it shows only at prop edges (OCCLUDER hidden 2–9%); A4 is still optional. |
| VRRROOM/SKREEE as exhaust puffs | Yes. Small lettering puffs trail behind the car, and WHAM! bursts sit clear of it. |
| ≥ 100 fps on a mid-range phone | Not measurable here (SwiftShader). The visible budget passes except forest portrait (M3). |
| Portrait and landscape | Both play and read. The finish card fits at 390 px. |
| Tap-hold gas, other finger steers | Yes (CDP session below). |

## Code

- **N1 (`autoLap` throwaway race).**
  - It is correct. It swaps a storage-less race into `session.race`, sets `recordsSuppressed` for
    both `raceStorage.set` and `saveGhostPb`, and restores both in `finally`.
  - Dev-only side effect: the player is left wherever the bot finished. That is fine.
- **M1a (`SNOW_SEED`).** Minimal and tested. It is the right guard: no rock or fir edit can re-lay a
  bank again.
- **M1b and M1c (windows, chevron push, par).**
  - Every window is resolved through `track.nearest`, the late skip keeps the random draws, and
    chevrons are set back rather than removed. That is a good call, because the corners keep their
    warning boards.
  - The `alpineProps.test.ts` rows guard each window.
- **Nits:**
  - **`alpineBiome.ts` comment.** It says "the flat lines are bronze by 0.03–0.13 s". They are bronze
    by 0.53–0.63 s; it is the silver + 0.5 rule that they clear by 0.03–0.13 s. Reword it when M1
    touches that comment.
  - **`alpineShade.ts` comments.** They call the slabs "C50 M25". `snowSlab` is C25 M25; C50 M25 is
    `snowShadow`. Fix the comments only.
- **Visible-frame budget** (portrait, 0.5 s samples through two rallies):

  | | Draws p50 / p90 / max | Tris p90 / max |
  | --- | --- | --- |
  | Forest | 95 / 110 / **122** | 129k / **158k** (s≈1580) |
  | Desert | 80 / 93 / 102 | 85k / 94k |
  | Alpine | 70 / 84 / 93 | 87k / 94k |

  These are unchanged from round 8. Landscape alpine poses are 54–70 draws and ≤ 71k triangles.
- **Touch cold load (390×844).** Same as round 8:
  - The game holds in `countdown` with audio off, untouched.
  - The first gas touch unlocks audio and releases the countdown.
  - A slow two-finger drag reaches steer −0.56.
  - Releasing gas coasts.
- **Menu.** Picking ALPINE PASS from MAP during a rally correctly ends the rally (`rally.running` is
  null). "STAGE 1/3" on my alpine poses comes from my dev `switchMap` call, not from the game.

## Must fix

**M1. Make the par rule match players, and keep 85.24.** *(dev tool + docs, small)*

- **Change.**
  - Add `__rally.parMatrix(opts?)` next to `autoLap` in `src/main.ts`. It runs `autoLap` for drifty,
    clean and flat × delays `[0.1, 0.133, 0.167, 0.2]` on the current map.
  - It returns the 12 times, the medals and **the median per style**.
  - Replace the "all six runs" rule in `docs/prototype/README.md` with a median rule:
    - drifty median ≤ gold;
    - clean median inside silver and ≥ 0.3 s outside gold;
    - flat median ≥ 0.5 s outside silver;
    - **no** flat cell silver.
  - Update the `alpineBiome.ts` par comment to match, and fix its "bronze by 0.03–0.13 s" wording.
- **Acceptance.**
  - On HEAD the alpine medians are about 83.8 / 85.2 / 88.6, which passes at 85.24 with no par change.
  - The table is recorded in the README.
  - `pnpm typecheck` is green.
- **Files:** `src/main.ts` (the `autoLap` block only), `docs/prototype/README.md`, and the comment in
  `src/world/biomes/alpineBiome.ts`.

**M2. Close the forest-flat proposal as measured and rejected.** *(docs only, tiny)*

- **Change.** Add a "Decision (round 9)" section to `docs/research/forest-flat.md` with the
  along-track table from this review:
  - forest flat becomes 15 / 15 bronze;
  - alpine flat becomes 10 / 15 bronze;
  - desert drifty becomes 8 / 15 gold;
  - 50 drifty laps end with no medal.

  The fix stays unapplied. Forest flat is handled track-side (F2).
- **Files:** `docs/research/forest-flat.md` only.

**M3 (carried). The phone frame-rate run.** Still waiting on you:

- forest portrait at s≈1580 (122 draws, 158k triangles);
- alpine at s≈835;
- both at print ×1 on a mid-range Android;
- plus the stage-switch freeze.

Record them in `docs/prototype/README.md`.

## Aesthetics items

**A2b. Take the magenta out of `rockShadow`.** *(highest visual gain, tiny)*

- **Change.** In `alpinePrint.ts`, make `rockShadow` **C25 M25 Y50**, with a matching `hex`. The
  ladders still pass:
  - `rockMid` (0, 1, 2) → `rockShadow` (1, 1, 2) adds one level of C;
  - `rockShadow` → `rockCast` (2, 2, 2) adds one level each of C and M;
  - step 2 of `rockLit` is still not the deepest rung.

  The away faces become olive-tan instead of red.
- **Acceptance.**
  - `print.test.ts` is green.
  - Screenshot `docs/prototype/r9a2b-portrait-1830.png`: no red rock rib bottom left.
  - The P 1830 cel share of `rockShadow` is unchanged (recipe-only).
- **Files:** `src/world/biomes/alpinePrint.ts` only. It moves no props, so medals can't move.

**A3 (optional). Fewer, smaller glint shards.**

- **Change.** In `alpineShade.ts`, raise `GLINT_MIN` until `snowGlint` is ≤ 6% at L 1462, L 1830 and
  P 1300.
- **Acceptance.** `alpineShade.test.ts` is green. In the same poses, snowLit stays ≤ 35%: watch L 566,
  which is 34.3% today.
- **Files:** `src/world/biomes/alpineShade.ts`, plus its test if a threshold is pinned. Fix the
  "C50 M25 slabs" comment while you are in the file.

**A4 / A5 (carried, your call).**

- A4: near-verge firs on the valley straight, to bring the occlusion disc to alpine.
- A5: the desert hardpan as earth-orange.

## Fun items, ranked by gain per effort

1. **F1. A finale flourish on the rally card** *(small, now earned)*.
   - **Change.** When stage 3 finishes inside the rally gold line, the RALLY FINISH medal pill does one
     stepped two-frame pop, with the same stepped easing as WHAM!. No sound, nothing else.
   - **Acceptance.** It is visible in a portrait finish screenshot sequence. The overlay stays
     < 0.3 ms.
   - **Files:** `src/game/raceHud.ts` (the finish card only).
2. **F2. Diagnose forest's two late-drift traps** *(docs only; this is what keeps a sloppy drifter
   off rally gold)*.
   - **Change.**
     - Run my sloppy case, `autoLap('drifty', {delay: 0.2})`, against `{delay: 0.133}` on forest.
       Log lateral, speed and surface through s 590–700 and s 1040–1100.
     - The 0.2 s run leaves the road at s 607–633 and 657–682 (+1.35 s), and at s 1064–1086 (+0.6 s).
       s 1064–1086 is the same corner where flat-out misses a reset in `forest-flat.md`.
     - Name the cause at each place: a bush line, a verge, a crest, or a camber.
     - Propose **one** prop or control-point change that makes a late drifter recover there, sized
       like M1b on alpine.
   - **Acceptance.** A note `docs/research/forest-drift.md` with the s-ranges, the cause and the
     proposed change.
     - Done right, the follow-up should take forest drifty at 0.167/0.2 to gold.
     - It should also take flat at 0.2 to bronze, with the matrix from M1.
   - **Files:** the doc only.
3. **F3. The last alpine ess punishes a committed flick** *(after M1, measure first)*.
   - A drifter planning at 18, or one reacting at 100 ms, leaves the road at s 495–555 and loses
     1.3 s.
   - **Change.** Raise the control-point `width` at 16 and 17 by 1 m each in `alpine.ts`. Nothing
     else changes.
   - **Acceptance.**
     - `parMatrix` medians still pass at 85.24.
     - My plan-18 drifty case is no slower than plan 17 (time it with
       `autoLap('drifty', {delay: 0.1})`, which shows the same loss: 84.33 today).
     - `tracks.test.ts` is green.
   - **Files:** `src/world/biomes/alpine.ts` (two widths) and `docs/prototype/README.md`.
   - If the medians move, revert. Don't re-par for this.

## Parallel batches

The hotspots:
- `main.ts`: M1;
- `alpinePrint.ts`: A2b;
- `alpineShade.ts`: A3;
- `raceHud.ts`: F1;
- docs only: M2 and F2.

1. M1 (`main.ts` + README) ‖ M2 (docs) ‖ A2b (`alpinePrint.ts`) ‖ A3 (`alpineShade.ts`, optional) ‖
   F1 (`raceHud.ts`) ‖ F2 (docs) ‖ M3 (device, no code).
2. F3 (after M1, which it measures with).
3. The F2 follow-up fix (after F2 and M1), then A4 and A5 when you decide.

## Notes for the next round

- **Judge medals with style groups, not single runs.**
  - Single bot laps swing ±0.5 s between delays.
  - The sweep I used: delays 0.1–0.25, noise 0/0.004/0.008 with two seeds, and plans 16–18 for
    drifty, 13–15 for tidy. It takes about 4 minutes per stage under SwiftShader.
- **Don't swap the bot's dead-reckon model to fix one stage.** It reshuffles every stage's
  knife-edges (M2).
- **Recipe-only changes (A2b, A3) can't move medals.** Re-run the sweep after any prop, width or
  control-point edit.
- **The cel-target G channel is `step / 3`.** Use `round(G / 85)` when you measure shares.
- **Frame rate** is still not measurable here (SwiftShader). M3 needs a phone.
