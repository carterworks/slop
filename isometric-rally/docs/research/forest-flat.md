# Forest flat-out at a 200 ms delay (M2)

Diagnosis only. Nothing in `src/` was changed; the probe ran from Playwright against the dev server
(:5280, `?map=forest`) with a temporary harness in the scratchpad.

The review's number reproduces exactly:

| `autoLap('flat', …)` | Time | Medal | Valid | Smashes | Deep time | Auto-resets |
| --- | ---: | --- | --- | ---: | ---: | --- |
| delay 0.133 | 81.28 | bronze | yes | 5 | 9.72 s | **2** — s 1054.0, s 1619.6 |
| delay 0.2 | **78.84** | **silver** | yes | 6 | 8.98 s | **0** |

Both delays were run twice and are deterministic (identical to 0.01 s; the same 5–6 smashes, the same
resets). Track length 1846.4 m.

## Where the 2.44 s goes

Sector splits (cumulative, sector = 615.5 m):

| | S1 | S2 | S3 |
| --- | ---: | ---: | ---: |
| delay 0.133 | 23.91 | 52.88 | 28.40 |
| delay 0.2 | 23.82 | 52.69 | **26.15** |

**Both halves of the delta are in sector 3** (cumulative `time(0.2) − time(0.133)`):

| s | 1000 | 1030 | 1080 | 1230 | 1450 | 1550 | 1590 | 1650 | 1750 | finish |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Δ s | +0.52 | +0.51 | −0.39 | −0.20 | −0.16 | −0.42 | −0.48 | **−2.38** | −2.42 | −2.44 |

Time spent in each window:

| Window | 1030–1080 | 1450–1550 | 1590–1650 | 1650–1750 |
| --- | ---: | ---: | ---: | ---: |
| delay 0.133 | 5.38 s | 4.30 s | **5.80 s** | 4.04 s |
| delay 0.2 | 4.48 s | 4.04 s | **3.90 s** | 4.00 s |
| Δ | **0.90 s** | 0.26 s | **1.90 s** | 0.04 s |

So the s-range is **s ≈ 1590–1650 (1.90 s, the forest hairpin) plus s ≈ 1030–1080 (0.90 s)**. The 0.2 s
run is actually 0.5 s *behind* at s = 1000 and only takes the lead at those two windows.

## s 1590–1650: the hairpin exit (1.90 s)

The hairpin apex is s ≈ 1620, curvature 0.122 (R ≈ 8 m), sampled width 14.4 m; both cars leave the road
surface at lateral ≈ 5.

- **delay 0.133.** Holds the deck to s ≈ 1616 at 26.9 m/s (lat 2.8–3.1), leaves the surface at s 1618.9,
  turns in about 4 m before the apex, spins (slip 1.00), slides out through lateral 5.2 → 12.4 and stops
  dead (v 0.1) against a solid trunk at s 1620.4, lat 12.6. It then sits in deep dirt for 2.5 s, the race
  requests a reset and `placeAt(1619.6, 8 m/s)` puts it back on the line. Net cost 1.90 s.
- **delay 0.2.** Leaves the deck at s 1597 (lat 4.1) and the surface at s 1609.3, drags along the
  shoulder from 27.3 m/s to 18.2 m/s by s 1614, slides out to lat 8.34 at s 1621.5, **clips the bush at
  s 1619.4, lat 9.18** (see its extra smash), and drives out under its own power. No reset.

Both runs run full throttle the whole way (`flat` has `plan: null`; no braking at all). The difference
is only *where the slide stops*: 8.3 m versus 12.4 m of lateral.

## s 1030–1080: the same thing, smaller (0.90 s)

Both runs leave the road at s ≈ 1055 and nearly stop (1.6 m/s / 2.7 m/s). Each has a single contiguous
deep streak: **313 frames (2.61 s)** for 0.133, **301 frames (2.51 s)** for 0.2. The 0.133 s run crosses
`DEEP_RESET_SECONDS` (2.5 s) and is reset at s 1054.0; the 0.2 s run's deep clock stays just under the
threshold — the streak is shorter and a few hit-stop frames carry `dt = 0` — so it drives out instead.
Same corner, same edge, no driving difference.

## Cause: a bush wall

- **Not a cut.** Both runs are `valid`, travel 1846 m and take every sector. `CUT_SLACK` never fires.
- **Not a missed reset.** Every reset the race requested was applied, at the right s. The 200 ms run
  simply never requested one — at s 1055 it missed the same reset by about a tenth of a second.
- **A bush wall.** At the hairpin exit the surface ends at lat ≈ 5. The outside is lined only with
  smashable bushes (lat 5.9–10.7 around s 1611–1620), then the first un-smashable trunk sits at
  lat 12.6. Bushes scrub a grazing hit, trunks wedge the car; so the outcome depends on how far past
  the edge the slide goes. The 0.2 s line tops out at lat 8.34, clips the bush at 9.18 and recovers;
  every other delay goes past 9.2 m.

## Why the delay changes the line at all

The human bot dead-reckons its delayed view along a **straight chord** (`createBot`,
`src/game/lapSim.ts`): `x += sin(heading)·speed·delay`. At the hairpin approach

| delay | reach at 27 m/s | lat at s 1610 | hairpin max lat | time |
| --- | ---: | ---: | ---: | ---: |
| 0.05 | 1.35 m | 1.69 | 9.26 | 81.43 |
| 0.133 | 3.60 m | 2.77 | 14.82 | 81.28 |
| **0.2** | **5.40 m** | **5.30** | **8.34** | **78.84** |
| 0.28 | 7.56 m | 8.26 | 16.41 | 83.68 |
| 0.35 | 9.45 m | 6.94 | 11.77 | 105.68 |

The 0.2 s run is not a better lap, it is a **pocket in a knife-edge response**: a longer reach makes the
bot turn in early and wide, and 5.4 m is the one reach whose wide line scrubs enough speed on the
shoulder to survive the hairpin and stay short of the trunk line. Every other delay slides past 9.2 m
and laps in 81.3–105.7 s; 0.35 falls apart everywhere. The same non-monotonicity shows on drifty
(76.18 at 0.133, 77.63 at 0.2, 106.26 at 0.28).

## Proposed small fix

**Make the dead-reckon follow the road instead of a chord** — `createBot` in `src/game/lapSim.ts`, the
`if (deadReckon > 0)` block only. It already wraps `s` by `reach`; take the dead-reckoned point from
`track.sampleInto(s + reach)` and offset it by the car's current lateral (`track.nearest(x, z).lateral`,
one extra nearest per bot step). At 5.4 m of reach on an 8 m-radius hairpin the chord leaves the tangent
by ~19°; the arc-following point does not.

Why this one: the flat lap is bronze at every delay except 0.2, so removing the delay-dependent line
shift puts 0.2 with the others (≈ 81 s, bronze) without touching the track, the props or `parSeconds`.
It also fixes the mirror-image defect on drifty (0.2 s is 1.45 s *slower* than 0.133 s today, i.e.
silver where the ladder expects gold).

**Acceptance.** With no par change:

- forest `autoLap('flat')` at delays 0.05 / 0.133 / 0.2 / 0.28 → all bronze, ≥ 0.5 s outside 80.03;
- forest drifty at both delays → gold (≤ 76.53); clean at both → silver;
- re-record the full `autoLap` matrix for all three stages — this changes every bot line, so it is the
  one place the "don't re-par forest" instruction could be tested. `lapSim.test.ts` bounds move with it.

**Files:** `src/game/lapSim.ts` (the dead-reckon block), `src/game/lapSim.test.ts` if a bound moves.

## What not to do (measured, all still silver at 0.2 s)

Prop-side fixes were tried live by mutating colliders in the page:

| What-if | flat 0.133 | flat 0.2 |
| --- | ---: | ---: |
| HEAD | 81.28 | 78.84 |
| Hairpin-exit bush (s 1619.4) `keep` 0.35 | 81.28 | 79.20 |
| Hairpin-exit bushes `keep` 0.15 | 81.28 | 79.40 |
| Extra solid trunk at s 1618, lat 8.6 | 81.28 | 78.87 |
| Four-trunk cluster, lat 8.8–9.4, s 1612–1624 | 81.28 | 78.84 |
| Whole hairpin-exit tree line → `keep` 0.15 thicket (35 colliders) | 80.84 | 79.40 |

A thin trunk only deflects a sideways slide; `keep` scales a grazing hit and cannot reach 1.2 s. And the
band cannot simply be closed: the drifty line already reaches lat 5.8 there, so a wall inside ~7 m would
start taking drifty points off a stage whose gold margin is 0.84 s.

## Reproduce

```bash
# dev server on :5280, headless Chrome (system google-chrome under SwiftShader)
node /tmp/opencode/pw/forest-flat.mjs        # both delays, per-100 m bins, resets, incidents, frame dump
node /tmp/opencode/pw/forest-flat-sweep.mjs  # delay sweep 0.05 … 0.35, sector splits, lat at s 1597/1610
```

Both patch `race.update` in the page. `autoLap` now swaps a throwaway race into `session.race`, so the
probe traps the property setter; patching `__rally.race` alone records nothing.

## Outcome (round 9): measured and rejected

The reviewer put the along-track dead-reckon into its own controller and re-ran the full 175-lap
human-spread sweep per stage (delays 0.1–0.25 s, noise 0/0.004/0.008 with two seeds, drifty plans
16–18, tidy plans 13–15, plus flat-out). Style groups in the delay 0.133–0.2 window:

| Group | Chord (today) | Along-track |
| --- | ---: | ---: |
| Forest flat bronze | 10 / 15 | **15 / 15** ✓ |
| Alpine flat bronze | 15 / 15 | **10 / 15** ✗ (87.08–87.78, silver) |
| Desert drifty gold | 15 / 15 | **8 / 15** ✗ |
| Drifty laps with no medal (whole sweep) | 2 | **50** ✗ |

So the fix does close the forest hole — but it moves the knife-edge to alpine flat, breaks desert
drifty, and makes the drifting bot much more chaotic (50 no-medal laps against 2). The bot would then be
tuned to the tracks rather than to people, and any re-par would chase a new artefact.

**The diagnosis in this note stands:** the hairpin exit (s ≈ 1590–1650) and the s ≈ 1055 corner are
knife-edges for *any* controller, so they are track problems (F2 in the round-9 review), not bot
problems. The fix stays unapplied.

**Recommended alternative (M1 in the round-9 review): set par from the median of each style across
delays, not from "all six runs".**

- Run drifty / clean / flat at delays 0.1, 0.133, 0.167 and 0.2 s, and take the per-style median.
- Drifty median ≤ gold; clean median inside silver and ≥ 0.3 s outside gold; flat median ≥ 0.5 s
  outside silver, with no flat cell silver.
- On HEAD the alpine medians are about 83.8 / 85.2 / 88.6, which passes par 85.24 unchanged.
