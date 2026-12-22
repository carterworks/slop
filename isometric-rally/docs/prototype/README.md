# Visual prototype — verification & benchmarks

Two maps (`forest`, `desert`) driven by the autopilot, rendered through the low-res
pixel pipeline. No player input yet.

The screenshots named here are gitignored because of their size, so a fresh clone has none.

## Comic print pass (Phase 2b — fine dots and authored inks)

### Fine dots: a print resolution above the scene

The user's top complaint was the dot size: the Ben-Day cell was 4 cel pixels, so after the
×4 integer upscale each dot was 16 device px on a 3× phone, a chunky mosaic. The scene
still renders at its ~270 px short-side cel target (same pixel art, same geometry cost),
but the print now runs at an integer `printScale` × the cel:

- `printLayout()` (`src/render/printLayout.ts`) picks the smallest divisor of the cel
  scale whose print pixel is ≤ 1 CSS px, under a 6M-fragment cap and the print cap (see
  the review fixes below).
  844×390@3: cel 633×293 ×4, print 1266×586 (×2, 2 device px per print px). 1440×900@1:
  cel 480×300 ×3, print at device resolution.
- The dot pitch is authored in CSS px (Debug **Dots**: fine 3 / medium 4 / coarse 5;
  default fine) and converted to a cell in print px. `printLayout.test.ts` checks it lands
  at 3–5 CSS px for desktop, retina laptop, and phones at DPR 2, 2.625 and 3, both
  orientations.
- Each cel pixel is a whole block of print pixels, so the pixel art stays crisp; the
  final CSS upscale is `scale / printScale` (×2 on a 3× phone, ×1.5 on a 2× phone, where
  only sub-cel print detail rounds unevenly).
- Screens and hatch are anchored by `iso.screenOffset × printScale`, a whole number of
  print pixels, so nothing crawls. Paper is baked at print resolution. Key lines are still
  tapped at cel texels, so silhouettes, road edges and the car keyline stay bold; hatch
  spacing follows the dot cell.
- **Two passes.** All neighbour taps (registration, depth edges, road edge, car keyline)
  moved into a cel-sized PLATE pass that packs ink levels, key ink, rule bits and grain into
  one RGBA8 texel. The print-resolution PRINT pass reads one plate texel and one paper
  texel and only screens, hatches and spots. That took the desert from 7.0 to 10.3 fps on
  this machine at ×2.

`comic2b-dots.png`: the same 400×300 device-px crop at 844×390@3 with fine / medium /
coarse dots (left to right). Phase 2a's cell was 16 device px (5.3 CSS px) with
square-ish dots; fine is 9 device px (3 CSS px) and round.

### Authored inks (Phase 2b proper)

- `Biome.print` is required; each biome authors its table with `definePrint()`/`climb()`
  (`src/world/biomes/print.ts`). `defaultPrint.ts`, `match` adapter colours, `families`
  and the nearest-colour path are gone; `preparePrintRoot()` only smooths terrain normals.
- **Ladders.** Every family is lit / turned / away / cast-shadow. Step 2 never reaches the
  deepest rung (test), and every step moves each ink at most one level (enforced in
  `definePrint` and tested). The deepest rung appears only under a real cast shadow.
- **Bug fixed:** terrain `aRecipe` was an interpolated varying, so a triangle spanning two
  families printed the recipes *between* them in the table (that was much of the old
  "blotchy dark" ground). Recipe and step-bias varyings are now `flat`.
- **Forest, "Plunging Purple Evergreen".** Grass YB2 chartreuse → B3Y → olive; moss sea
  green → B3Y → violet; ochre dirt verge; pines tiered by hue (teal skirt, YB body,
  chartreuse tip), shadow side teal → blue-violet, never black. Red belongs to the car.
- **Desert, "Violet Dusk".** About half the dune field faces away from the sun, so the
  step-1 recipe *is* the desert: solid-Y sun faces, calm peach-sand (Y2R2) and amber drift
  patches on the turn, mauve then violet only away from the light. Hardpan is terracotta →
  mauve, rock amber → plum. Sky is a lavender/pale-Y banded dusk.
- **Road** keeps the flat rosette deck with inked edges; shoulder, ruts, start chequer and
  kicker timber are per-vertex recipes. **Car**: explicit body/stripe/accent/glass/tyre
  roles, red (forest) and plum-blue RB (desert), with a `carShadow` sill and K spots for
  shadow-side spotting. **Dust**: paper-cored Ben-Day puffs, key rim, fades by stepping
  `dust → dustFade`. **Skids**: tapered solid-key brush strokes that thin in stepped
  thirds (`aAcross`), excluded from registration. **Sky**: the existing three concentric
  arc bands are the Ditko motif; at the default zoom they show only at the top of
  portrait/desert frames and never touch the road.
- The far step is now one level (two levels bleached the top of the frame).

### Phase 2b screenshots

All shadows off (the touch default), same poses as Phase 2a.

| File | Scene |
| --- | --- |
| `comic2b-forest.png` | 1440×900, forest, `reset(300)` + 240 frames |
| `comic2b-forest-phone.png` | 844×390@3 |
| `comic2b-forest-portrait.png` | 390×844@3 |
| `comic2b-desert.png` | 1440×900, desert hairpin + `SKREEE!`, `reset(1000)` + 378 frames |
| `comic2b-desert-phone.png` | 844×390@3 |
| `comic2b-desert-portrait.png` | 390×844@3 |
| `comic2b-jump.png` | 1440×900, forest crest jump at peak (`reset(0)` + 545 frames) with `VRRROOM!` |
| `comic2b-occlusion.png` | 1440×900, car behind verge pines: K-screen disc, rim, echo ring |
| `comic2b-dots.png` | 844×390@3 crop: fine / medium / coarse dot pitch |
| `comic2b-start.png` | 1440×900, forest, approaching the K/paper start chequer (`reset(1818)` + 90 frames) |

### Share of frame per printed recipe (844×390@3, cel target, shadows off)

Measured by reading the cel target and resolving each pixel's recipe + step through its
ladder. Rule: no single shade recipe above ~35%.

| Forest (`reset(300)`+240) | % | Desert (`reset(1000)`+378) | % |
| --- | ---: | --- | ---: |
| foliageShadow (C100 M25 Y50) | 18.9 | sandTurn (M25 Y50 peach) | 28.1 |
| grassLit (C25 Y100) | 13.9 | sandAmber (M25 Y100) | 13.2 |
| foliageMid (C100 Y50) | 12.5 | road | 12.3 |
| road | 10.8 | sandDrift (Y100) | 12.1 |
| mossLit (C50 Y50) | 8.8 | sandMid (Y100) | 7.3 |
| mossMid (C50 Y100) | 7.7 | sandShadow (C25 M50 Y25 mauve) | 7.1 |
| grassMid (C50 Y100) | 6.2 | shoulder | 4.4 |
| shoulder | 5.0 | rut | 3.8 |
| foliageLit (C100 Y100) | 4.6 | dirtLit | 2.8 |
| rut | 3.3 | sandLit (Y50 crest) | 2.3 |
| everything else | < 1.2 each | everything else | < 1.7 each |

No `*Deep` (cast-shadow) recipe exceeds 0.1% with shadows off. Before the ladder fixes the
forest had foliageDeep at 18.9% and the desert sandShadow + sandDeep at 46%.

### Benchmark, Phase 2b

`__rally.runBench(200)`, shadows off, same SwiftShader browser as Phase 2a. SwiftShader
rasterises on the CPU, so fill cost here scales linearly with fragments in a way a phone
GPU does not; and this machine was ~2× slower today (the scene pass alone took as long as
the whole Phase 2a frame), so compare within the table, not against 2a's absolute fps.

| Viewport | Map | Cel → print | fps | p95 | Draws | Tris | scene / plate / print ms |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| 844×390@3 | forest | 633×293 → 1266×586 | 8.9 | 128 ms | 94 | 97.5k | 60.5 / 15.3 / 39.7 |
| 844×390@3 | desert | 633×293 → 1266×586 | 10.3 | 112 ms | 75 | 73.4k | 39.7 / 16.6 / 38.2 |
| 390×844@3 | forest | 293×633 → 586×1266 | 9.3 | 122 ms | 77 | 73.0k | 51.3 / 17.4 / 37.9 |
| 390×844@3 | desert | 293×633 → 586×1266 | 11.1 | 104 ms | 60 | 53.3k | 32.4 / 17.0 / 39.0 |
| 844×390@3, Print ≤×1 | forest | 633×293 → 633×293 | 12.1 | 99 ms | 94 | 97.5k | — |
| 844×390@3, Print ≤×1 | desert | 633×293 → 633×293 | 14.8 | 81 ms | 75 | 73.5k | — |

Phase 2a (same viewport, earlier day): forest 19.1 fps, desert 23.9 fps, print at
633×293. The fine print pass is 742k fragments against 2a's 185k. Per fragment it is now
two texture taps plus three screen evaluations; every neighbour tap runs at cel
resolution. On a phone GPU that is far below the fill-rate budget, but it is still the
number to watch: confirm on a real mid-range phone with the HUD's GPU readout, and if it
misses 100 fps the **Print ≤×1** cap restores 2a's fragment count (dots then fall back to
4 CSS px on a 3× phone). Draw calls and triangles are unchanged and inside the budget.

### Phase 2b review fixes

- **Solid K prints.** PLATE read only the LUT's RGB, so `carTyre`, `chequerDark` and
  `signStripe` printed as paper (white tyres, invisible start chequer). LUT alpha now
  routes a K recipe to the solid key plate; registration never borrows from one.
- **Dust cores** used recipe 0 (the road grey); they now print the `paper` role, and puffs
  past their last fade step are discarded.
- **Even print pixels.** `printScale` always divides the cel `scale` (1920×1080, 430×932@3,
  412×915@3.5 and DPR 2.25 phones used to get a fractional upscale and a cel-pitch grid).
- **Far step keeps hue.** It lowers 100%/50% inks one level but never deletes a 25% ink.
- **Calm desert.** Lit and turned dune faces are one-ink Y (Y100, Y50; drift patches hold
  Y100 through the turn); peach only facing away, mauve only in cast shadow; `sandAmber` is
  gone.
- **Registration** borrows only from ordinary scenery (never car, key, dust, skid, sky or K),
  with distinct whole-texel slips C(-1,0), M(1,-1), Y(0,1).
- **Print cap.** Android starts at ≤×1, iOS at ≤×2; `PrintGovernor` promotes ×1 → ×2 after
  ~3 s of vsync-capped, jank-free frames with CPU headroom and demotes on sustained jank,
  with hysteresis. Debug **Print** (auto / ≤×1 / ≤×2 / ≤×3) overrides; the HUD shows the
  effective scale and dot pitch.
- **Cheaper PRINT.** No colour-space include (inks, paper and flat tints are pre-encoded
  sRGB; flat 25/50% tints use encoded constants, since mixing encoded values turned the
  road teal), precomputed dot radii, `mediump` outside the `fcWorld` maths, constant screen
  rotations, the contact bit limited to the spot's neighbourhood, road-edge taps only on
  road pixels (the edge inks on the road side), one shared noise chunk and a computed Bayer.
- **Contact spot** stays full ink at a jump: height shrinks it and dithers its rim.

#### Desert share after the review (844×390@3, `reset(1000)`+378)

| Recipe | % |
| --- | ---: |
| sandDrift (Y100, held through the turn) | 25.3 |
| sandLit (Y50; also sandMid's turn) | 24.5 |
| road | 12.1 |
| sandTurn (M25 Y50 peach, facing away) | 10.9 |
| sandMid (Y100) | 7.3 |
| shoulder | 4.4 |
| rut | 3.8 |
| dirtLit | 2.8 |
| sandPale (Y25) | 2.3 |
| everything else | < 1.7 each |

Magenta-on-yellow sand is now 10.9% of the frame (was 41%); no shade recipe is above 35%.

#### Benchmark after the review (`runBench(200)`, shadows off, SwiftShader)

| Viewport | Map | Print | fps | p95 | Draws | Tris | scene / plate / print ms |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| 844×390@3 | forest | ×1 | 12.6 | 93 ms | 94 | 97.4k | 55.6 / 17.2 / 11.6 |
| 844×390@3 | forest | ×2 | 9.5 | 123 ms | 94 | 97.4k | 55.9 / 15.5 / 33.8 |
| 844×390@3 | desert | ×1 | 15.3 | 79 ms | 75 | 73.5k | 39.5 / 14.7 / 10.8 |
| 844×390@3 | desert | ×2 | 11.1 | 104 ms | 75 | 73.5k | 42.1 / 15.4 / 36.3 |
| 390×844@3 | forest | ×1 | 12.9 | 91 ms | 77 | 72.9k | 44.6 / 14.6 / 11.2 |
| 390×844@3 | forest | ×2 | 9.8 | 117 ms | 77 | 72.9k | 48.6 / 18.2 / 39.7 |
| 390×844@3 | desert | ×1 | 17.2 | 71 ms | 60 | 53.4k | 33.3 / 13.9 / 11.4 |
| 390×844@3 | desert | ×2 | 12.0 | 98 ms | 60 | 53.4k | 32.1 / 14.9 / 35.2 |

Per-pass times are a CPU rasteriser's and noisy (±10% run to run). The ×2 print pass is
742k fragments; ×1 is the Phase 2a fragment count and the Android default.

## Alpine Pass visual tuning (build task 12)

The alpine stage shipped with its print table, shade fields and props; this pass tuned the
snow cover and measured the visible-frame budget. Method: `?map=alpine&autopilot`, touch
init (`maxTouchPoints` + `(pointer: coarse)`), shadows off, cel 633×293 landscape and
293×633 portrait, six poses (s ≈ 39, 370, 701, 1033, 1364, 1695), 120 sim frames each.
The cel target was read back and each pixel's recipe + step was resolved through its
ladder.

### Snow glint: a crest sparkle, not a field

The glint was 28.2% of the shaded terrain sample, in broad pale-Y25 fields that read as
desert sand. It is now gated three ways: only where the glint field's shorter-lived noise
patch is, only on a face tilted toward the authored sun azimuth, and only near a crest
(the point stands above the mean of four neighbours 6 m out). The recipe itself is now
**Y50 gold** (was Y25) so the sparse chips read as dusk light rather than sand.

| Shade sample (17,278 terrain points) | Before | After |
| --- | ---: | ---: |
| snowGlint | 28.2% | **9.2%** (10.8% of snow cover) |
| snowLit | 33.3% | 22.0% |
| snowMid | 23.5% | 27.8% |
| snowShadow | — (unused as a base) | 26.1% |
| dirtLit | 9.7% | 9.7% |
| rockLit | 5.3% | 5.3% |

The cover is split three ways so no one snow recipe can approach the 35% rule: plain
C25 snow, C50 wind-scour bands, and pale C25 M25 lavender slabs (`snowSlab`, round 7
A1: the slab field used to print as the C50 M25 away-face recipe). `alpineShade.test.ts`
now checks the 8–12% glint band and that a slope turned away from the sun never prints
glint. The 26.1% slab band in the table above is the `snowSlab` recipe at the old
`DRIFT_SLAB` of -0.16; round 7 A1 trimmed that band to -0.24, and round 8 A1 trimmed it
again to **-0.50** (5.1% of the map sample, 4.3% of the printed landscape frame) because
-0.24 still put lavender over 14–21% of the valley and finale frames. `snowShadow` is a
ladder step only.

### Share of the printed frame (shadows off)

Aggregate over the round-8 poses (s 480, 566, 835, 1300, 1462, 1830); `max` is the worst
single pose. Shares are resolved through each recipe's ladder (cel `G` is `step / 3`).

| Landscape 844×390@3 | aggregate % | max % |
| --- | ---: | ---: |
| snowLit (C25) | 23.7 | 33.4 |
| snowMid (C50) | 23.3 | 32.3 |
| dirtLit | 6.6 | 9.9 |
| road | 6.4 | 7.2 |
| rut | 6.3 | 7.2 |
| shoulder | 5.7 | 6.3 |
| snowGlint (Y50 gold) | 5.3 | 10.5 |
| **snowSlab (C25 M25)** | **4.3** | **9.5** |
| rockMid | 3.8 | 5.8 |
| rockShadow | 3.6 | 6.1 |
| paper | 3.2 | 5.0 |
| snowShadow (C50 M25) | 2.6 | 6.7 |
| rockLit | 1.8 | 3.1 |
| foliageShadow | 1.4 | 7.1 |

| Portrait 390×844@3 | aggregate % | max % |
| --- | ---: | ---: |
| snowLit (C25) | 22.6 | 33.0 |
| snowMid (C50) | 21.2 | 29.5 |
| rockMid | 8.2 | 10.0 |
| dirtLit | 7.1 | 10.2 |
| snowGlint (Y50 gold) | 5.9 | 8.2 |
| rockShadow | 5.7 | 7.3 |
| snowShadow (C50 M25) | 4.8 | 7.7 |
| paper | 4.7 | 5.8 |
| rockLit | 3.8 | 5.6 |
| **snowSlab (C25 M25)** | **3.7** | **5.5** |
| road | 3.0 | 3.8 |
| rut | 2.9 | 3.8 |
| shoulder | 2.7 | 3.5 |
| foliageShadow | 1.4 | 7.4 |
| dirtMid | 0.9 | 4.3 |

No recipe is above 35% in either orientation. The lavender slab field is now an accent:
4.3% / 3.7% aggregate and 9.5% / 5.5% at its worst (landscape s≈835), down from 14.8% /
13.4% aggregate and 20.7% / 22.4% before round 8 A1.

Trimming the slabs alone was not enough: the freed area fell straight into plain lit snow,
which pushed `snowLit` to 40% of the s≈566 frame, so `DRIFT_MID` also came down from 0.14
to 0.0. The slack now lives in the C50 wind-scour band (worst frame 32.3% / 29.5%), which
is the blue C-dot cover round 7's snow print was built on. `snowShadow` — the away face —
is still only a ladder step: 2.6% / 4.8% aggregate, worst pose 6.7% / 7.7%. There is no
dark patch.

### Gold dusk

The camera never sees the horizon, so `skyTop`/`skyLow` never reach a frame. The print
pass is **recipe + step only** — `sun`/`hemi` colour and intensity drive the shade step,
not the ink hue — so "warm light on lit faces" cannot tint the printed page by itself.
The dusk gold therefore lives in the ground: the glint recipe is now Y50 gold (not Y25
pale sand), the warm rock/scree recipes are unchanged, and the authored warm sun/hemi
still shape which faces are lit. The sky entries stay authored for any future shot that
does show the horizon.

### Scenery density

The pass looked sparse next to the forest, so the valley gained firs and the slopes more
rock mass: 3,517 → **5,805** prop instances, firs 511 → **1,003** (near, verge and far),
boulders 270 → **402**, outcrops 40 → **121**, tile meshes 382 → 414. Scene triangles
147k → 203k total; the per-frame budget below is what matters.

### Visible-frame budget

`__rally.runBench(60, s)`, shadows off, touch defaults, at the four switchback hotspots:

| Hotspot s | Landscape 844×390@3 draws | tris | Portrait 390×844@3 draws | tris |
| --- | ---: | ---: | ---: | ---: |
| 566 | 56 | 59.0k | 63 | 62.8k |
| 835 | 63 | 71.0k | 89 | 83.9k |
| 1113 | 58 | 63.6k | 76 | 82.4k |
| 1462 | 61 | 47.4k | 62 | 50.0k |

Worst case 89 draws / 83.9k triangles, inside the ≤120 / ≤150k rule with room to spare.

### Screenshots

| File | Scene |
| --- | --- |
| `alpine-tuned-landscape.png` | 844×390@3, switchback at s≈1100, `SKREEE!`, fir and outcrops below the bank |
| `alpine-tuned-portrait.png` | 390×844@3, same pose |
| `r7a1-pass-landscape.png` | round 7 A1: 844×390@3, the pass at s≈835 with the pale `snowSlab` tint |
| `r7a1-pass-portrait.png` | round 7 A1: 390×844@3, same pose |
| `r8a1-slab-portrait.png` | round 8 A1: 390×844@3, the finale at s≈1300 with the slabs down to an accent |

## Comic print pass (Phase 2a — recipe contract)

Phase 2a replaces the Phase 1 hue-family stand-in with an authored **print contract** and
rebuilds the pass around it. The scene no longer writes lit RGB: the low-res target is a
non-colour RGBA8 **cel buffer**, and one LUT-driven print pass turns it into newsprint.

- **Cel buffer.** `R = recipe id (0–63)`, `G = shade step 0–3` (N·L, with the shadow map
  folded in so a cast shadow prints one step darker), `B = role flags` (`road`, `car`,
  `dust`, `skid`, key spot, occluder disc, terrain, sky), `A` unused. The target texture is
  `NoColorSpace`, so bytes reach the print pass unconverted.
- **Recipes.** `src/core/types.ts` now owns `PrintRecipe` (C/M/Y at 0/25/50/100%, optional
  solid K, optional four-recipe `steps` ladder) and `BiomePrint` (paper, ≤ 64 recipes,
  named `roles`, `families`). A recipe without `steps` drops one coverage level per shade
  step (100 → 50 → 25 → 0); a solid-K recipe stays K. The forest and desert tables from the
  research note's §3 ship in `src/render/defaultPrint.ts`; `resolvePrint()` falls back to
  them until Phase 2b moves them onto `Biome`.
- **Adapter.** `toonMaterial({ recipe | role | vertexColors })` writes one uniform recipe,
  a role's slot, or a per-vertex `aRecipe` attribute. `preparePrintRoot()` walks the built
  scene once, before its first draw, maps legacy material/vertex colours to the nearest
  family of the active table, collapses terrain onto its `terrainLit` slot with smoothed
  normals, and switches the road to its single rosette slot. Nothing is guessed per
  fragment.
- **Pass.** A 64×4 `DataTexture` LUT (recipe × step → CMY coverage) is uploaded per map.
  The shader screens 25/50% tints as positive/negative Ben-Day dots, applies static 1–2 px
  CMY registration only at real recipe boundaries, and lays the key plate over paper baked
  into its own target on resize. `hueFamily`, `familyCov` and `toDisplay` are gone.
- **Car.** CAR role flag instead of a depth window/halo: one sample, zero registration,
  flat unscreened livery, heavy role-flag keyline. The contact shadow is a depth-tested
  solid-core/dithered-rim ink spot oriented to the heading.
- **Occlusion.** Occluder materials only dither and set the OCCLUDER flag; the print pass
  draws the disc from role + depth (K 45° screen fill, heavy rim, 1.3R echo) under the
  eased `uOccStrength`.
- **Road / dust / skid.** Road is a role and prints the shared flat rosette grey (no dots on
  the corridor); dust and skid are role-tagged, excluded from road/depth edges and
  registration, and dust no longer writes depth. The legacy road bands and the VFX look are
  Phase 2b work.
- **Review fixes shipped.** No car halo; far step is a terrain-only grid-level drop (1 →
  0.5 → 0.25 → 0, capped at two levels); one-sample car plates; role-flag car keyline;
  dust/skid roles + `depthWrite: false` on dust; depth-tested contact spot; role/depth
  occlusion disc; heading-independent road edge from ±1 px role taps; phone SFX burst
  offset/scale; resize early-outs (pipeline/overlay/minimap); paper bake, deduped depth tap,
  shade-branched hatch/spot, single-octave grain, canvas `depth: false`, overlay dirty flag
  and minimap transform skip; `uScreen = 1` with a 0.35 px dot edge; dead exports removed.
- **Portrait.** Both orientations are first-class: fullscreen locks to the current
  orientation and the `.hud-panel` is now a child of the bar, so it cannot assume a tab
  count.

### Phase 2a screenshots

All 1440×900 and phone shots are **shadows off** (the touch default), paused at the same
poses as the Phase 1 table. The mobile shots are 844×390@3 and 390×844@3.

| File | Map / scene | Pose |
| --- | --- | --- |
| `comic2a-forest.png` | 1440×900, forest: chartreuse recipe ground, green/teal pines, flat grey road, red hero | `reset(300)`, 240 frames |
| `comic2a-desert.png` | 1440×900, desert hairpin: yellow lit dunes, red/magenta slip-face screen, grey road, `SKREEEE!` | `reset(1000)`, 378 frames |
| `comic2a-forest-phone.png` | 844×390@3, shadows off, compact HUD + minimap | `reset(300)`, 240 frames |
| `comic2a-desert-phone.png` | 844×390@3, shadows off | `reset(1000)`, 378 frames |
| `comic2a-forest-portrait.png` | 390×844@3, right-margin caption tabs | `reset(300)`, 240 frames |
| `comic2a-desert-portrait.png` | 390×844@3, desert | `reset(1000)`, 378 frames |
| `comic2a-occlusion.png` | 1440×900, forest, car behind a verge pine: dotted black-spot disc + rim | `reset(1102)`, 1 frame |

### Benchmark, Phase 2a vs Phase 1

`__rally.runBench(200)`, 844×390@3 → internal 633×293, shadows off, same SwiftShader
browser. Absolute fps is CPU-side and relative only; draw calls and triangles are the
reliable numbers.

| Map | Phase 1 fps | Phase 2a fps | Phase 2a p95 | Draws | Triangles |
| --- | ---: | ---: | ---: | ---: | ---: |
| forest | 19.2 | 19.1 | 53.3 ms | 95 | 97.3k |
| desert | 19.9 | 23.9 | 42.7 ms | 76 | 73.3k |

The forest frame submits more triangles than the Phase 1 row (97.3k vs 75.3k) from the
prop pass, so its fps is effectively unchanged; the desert is ~20% faster than Phase 1
with the paper bake, flat-road screen skip and branched hatch. The visible-frame budget
(≤150k triangles, ≤120 draws) holds.

### What Phase 2b still authors

- Move the default tables into `Biome.print`, make `print` required, and delete the
  `match` adapter colours from the shipped tables.
- `terrain.shade()` writes per-vertex recipe ids + a step bias instead of RGB; remove
  `preparePrintRoot()`'s terrain collapse and let the real per-surface families
  (grass/dirt/rock, sand/rock/scrub) show.
- Per-vertex road recipes for shoulder / chequer / timber / rut bands (the road is one
  flat rosette slot today).
- Author the car body/stripe/accent/glass/tyre roles explicitly, and the dust/skid look
  (paper-cored Ben-Day puffs, K 55% brush strokes) rather than role-flat recipes.

## Comic print pass (Phase 1)

> Superseded by Phase 2a. The RGB/alpha scene target, the hue-family table and the
> depth-windowed car mask described below no longer exist; keep this section only for the
> palette/pose history.

The scene now renders as a 1960s silver-age newsprint page: flat 64-grid colour, Ben-Day
dots, misregistered plates, a wiry key plate and hand-lettered SFX. Style only — no
publisher marks, characters or panels.

- **One scene pass, one print pass.** The scene still writes linear RGB; `toonMaterial()`
  additionally writes the toon sun term (`N·L` in view space) into the target alpha. The
  print pass (`src/render/printShader.ts`) separates each plate from a display-referred
  copy of the colour, snaps cyan/magenta/yellow to `0/25/50/100%`, and reconstructs the
  page from paper + process inks. `PixelPipeline` keeps the ~270 px short-side target and
  the integer CSS upscale.
- **Ben-Day screens.** Cell 4 target px; positive dots below 50%, negative holes above
  (the silver-age asymmetry); screens at cyan 105°, magenta 75°, yellow 0°; ~0.12 dot
  gain; solids bypass the screen. Screen phase is `gl_FragCoord + iso.screenOffset`, so
  dots stay glued to the world as the camera pans; paper mottle/fibre/speckle stays glued
  to the sheet (`gl_FragCoord`).
- **Misregistration.** Static per-plate slips of 1–2 target px (`uRegC/M/Y`), applied to
  both the plate's colour area and its screen. Never animated.
- **Key plate.** Depth-edge ink whose threshold scales with the depth gap and wobbles with
  an fbm field; nested diagonal/cross hatching on the two shade steps; a very sparse deep
  spot. Hatching and spotting are key-only and never combined with colour screens.
- **Road.** `roadMesh`'s material carries a reserved shade code (`toonMaterial({ role:
  'road' })`; retrofitted in `src/game/world.ts` via `makeRoad()` until that one-line
  upstream change lands). The print pass forces the shared rosette grey (C50 M25 Y25) and
  inks both edges from the flag, so the road is the most readable shape in frame.
- **Car.** A depth-windowed screen mask keeps the hero out of the screen and hatch, so its
  livery prints as flat solid primaries with a heavy keyline; the contact shadow is a
  solid ink spot drawn in the print pass (`pipeline.setBlob`) and separates from the car
  in air.
- **Sky.** Depth-tested backdrop with three concentric arc bands of adjacent grid tints
  (B3/B2/paper), never over the road corridor.
- **Debug toggles** replace Outline/Quantise: `Ink`, `Dots`, `Hatch`, `Registration`
  (`pipeline.settings`), plus the existing Shadows/Occlusion/Pause/Px/Zoom.
- **Overlay.** `#fx` is a device-resolution 2D canvas above the game canvas: baked,
  hand-lettered SFX bursts (WHAM! / SKREEEE! / VRRROOM!) with outside strokes and a jagged
  burst plate, plus air-speed lines. It never goes through the print pass.
- **Phase 2** must move the shader's hue-family stand-in into `src/core/types.ts` biome
  recipes (road grey shared, forest YB/YRB2, desert Y/YR2/YR3 + K spots, car RY/RB),
  and add Ben-Day dust/skid brush strokes in `src/car`.

## Screenshots

All captured from the running dev server via `agent-browser` (Chrome, headless), with
the simulation paused at a fixed track position so the shots are reproducible with:

```js
// in the page console
__rally.setPaused(true);
__rally.session.pilot.reset(S);
__rally.iso.snapToTarget();
for (let i = 0; i < FRAMES; i++) __rally.step(1 / 60);
```

Viewports: desktop is `1440×900` at dpr 1; phone is `844×390` at dpr 3 with a touch
init script (`navigator.maxTouchPoints`, `(pointer: coarse)`), which is what turns
shadows off and the `.is-touch` layout on. Portrait phones are `390×844` at dpr 3.

| File | Map / scene | Pose |
| --- | --- | --- |
| `desktop-forest-drift.png` | forest, mid-drift through the hairpin, dust + skid marks | `reset(980)`, 312 frames |
| `desktop-forest-jump.png` | forest, airborne off a crest, contact shadow separated | `reset(0)`, 626 frames |
| `desktop-forest-dither.png` | forest, verge pine canopy crossing the car; the cut-out shows the car through the dither | `reset(1058)`, 1 frame |
| `desktop-desert-drift.png` | desert, drift on the wide hairpin under a dune crest, sandstone stacks at the verge | `reset(1000)`, 378 frames |
| `desktop-desert-jump.png` | desert, airborne over the road with the spectator crowd | `reset(0)`, 3575 frames |
| `desktop-desert-dither.png` | desert, car behind a sandstone stack at the road arch; the cut-out punches through the rock | `reset(274)`, 1 frame |
| `desktop-forest-zoomed.png` | 1440×900, the default zoom with the track minimap | `reset(980)`, 312 frames |
| `occlusion-dark-circle.png` | 1440×900, forest, car behind a verge pine — the cut-out as a dark disc with a 2 px rim | `reset(1102)`, 1 frame |
| `phone-forest-jump.png` | phone 844×390@3, shadows **off** (touch default), compact one-line HUD | `reset(0)`, 626 frames |
| `phone-desert-drift.png` | phone 844×390@3, shadows off, compact HUD + framing at phone size | `reset(1000)`, 378 frames |
| `density-forest.png` | forest at the default 30 m zoom: 4× scenery, rolling hills, road on a ridge | `reset(0)`, 626 frames |
| `density-desert.png` | desert at 30 m: tall dune field, banded crest shading, stacks clear of the shoulder | `reset(1000)`, 378 frames |
| `density-forest-phone.png` | phone 844×390@3, shadows off, 30 m zoom | `reset(0)`, 626 frames |
| `density-desert-portrait.png` | phone portrait 390×844@3, shadows off, 30 m short side | `reset(1000)`, 378 frames |
| `phone-landscape-forest-minimap.png` | phone 844×390@3, HUD row: stats · minimap · buttons | `reset(980)`, 312 frames |
| `phone-portrait-forest.png` | phone 390×844@3, portrait framing (car below centre, road ahead above) | `reset(980)`, 312 frames |
| `phone-portrait-desert.png` | phone 390×844@3, desert | `reset(1000)`, 378 frames |

### Comic print pass (Phase 1)

| File | Map / scene | Pose |
| --- | --- | --- |
| `comic-forest.png` | 1440×900, forest: grey road, chartreuse ground, green/teal pines, red hero car, inked silhouettes | `reset(300)`, 240 frames |
| `comic-desert.png` | 1440×900, desert hairpin: yellow dunes, violet shadows, grey road, `SKREEEE!` drift burst | `reset(1000)`, 378 frames |
| `comic-jump.png` | mid-jump with a `VRRROOM!` burst; the ink contact spot separates from the car | `reset(0)`, 1104 frames |
| `comic-occlusion.png` | forest, car behind a verge pine: the spotted key disc, heavy rim and 1.3R echo ring | `reset(1102)`, 1 frame |
| `comic-forest-phone.png` | phone 844×390@3, shadows off, minimap inset + one-row caption tabs | `reset(300)`, 240 frames |
| `comic-desert-phone.png` | phone 844×390@3, shadows off, desert road + dune field | `reset(1000)`, 378 frames |
| `comic-forest-portrait.png` | phone portrait 390×844@3, right-margin caption tabs, no wrap | `reset(300)`, 240 frames |
| `comic-desert-portrait.png` | phone portrait 390×844@3, desert | `reset(1000)`, 378 frames |

The `comic-*.png` shots hide the debug stats caption (it reads 1 fps in a paused headless
tab) but keep the title/minimap/tabs. All shots are shadows-off, the touch default.

The older tables above predate the restyle; they are kept for pose reference.

Desktop shots are 1440×900; phone shots are 2532×1170 (844×390 CSS at dpr 3) and
1170×2532 (390×844 CSS at dpr 3) in portrait.
Because the sim is paused for the pose, the CPU/fps readout inside those frames is not
a performance sample — use `__rally.runBench()` for that.

## Framing and orientation

Portrait is a first-class orientation: there is no rotate prompt and no portrait-specific
render skip. Both orientations show the same world area at the same pixel scale.

- **Zoom.** `IsoCamera.viewShort` is the only zoom knob: world metres across the screen's
  *short* axis, **30 m** by default (it was 46 m across the height). The car reads ~1.4×
  bigger — about 40 internal px long instead of 27. The Debug `Zoom` cycle is now
  24 / 30 / 38 m.
- **Aspect-agnostic size.** The long axis follows the viewport, so landscape shows
  64.8 × 30 m and portrait 30 × 64.8 m: the same visible area in both, and the same
  metres-per-CSS-pixel, which is what keeps the car the same size on screen when the
  phone turns.
- **Pixel grid.** `PixelPipeline.resize()` derives the integer scale from the device's
  *short* side (`settings.targetShort`, 270 px) instead of the height. Rotating a phone
  therefore keeps the same integer scale and the same internal pixel count — 633×293 in
  landscape becomes 293×633 in portrait at scale 4 — and the world is never resampled at
  a fractional scale.
- **Lead-ahead.** The framing offset ahead of the car, and the lift that puts the car
  below centre, are fractions of the view (`LEAD_REFERENCE` in `src/main.ts`), so they
  hold their screen position at every zoom. In portrait the focus is lifted a further 8%
  of the view height, so the taller frame is road ahead rather than road already driven.
- **Manifest.** `orientation: "any"` so an installed PWA can open either way.

Frame sizes: phone landscape 633×293 ×4, phone portrait 293×633 ×4, desktop 1440×900
480×300 ×3.

## HUD, minimap and SFX overlay

The HUD is comic furniture, not a dashboard. Stats and the map title are caption boxes:
yellow or paper stock, a 2 px black keyline, a 2 px offset black plate (misregistration,
not a blur), uppercase condensed system type and a slight rotation. Buttons are small
caption tabs; the Debug toggle opens a 2-column caption panel instead of wrapping tabs
across the top band.

- **Landscape:** the bar is one row of tabs at top right (`Forest` / `Desert` / `Full` /
  `Debug`); the minimap sits in the reserved centre band (`--mm`), and the stats caption
  is top left. In portrait the bar stacks down the right margin, so it can never wrap to
  three rows, and the compact `fps · headroom` caption is a tap away.
- **Minimap inset:** yellow panel, heavy black border and offset plate, Ben-Day screed,
  ring-cornered mount, dark road + start burst. It is redrawn at `devicePixelRatio` on map
  load/resize; per frame it is still one projection and one `transform` write on a CSS
  dot (~0.001 ms). `projectXZ`/`fitProjection` are pure and covered by
  `src/game/minimap.test.ts`.
- **SFX overlay:** `#fx` is a device-resolution 2D canvas above the game canvas. Each word
  is baked once into an offscreen sprite (jagged yellow burst, outside black stroke,
  per-glyph jitter and rotation) and blitted. `main.ts` fires `VRRROOM!` on launch,
  `WHAM!` on `justLanded` scaled by airtime, and `SKREEEE!` after sustained `slip`, each
  with a ~1.8 s cooldown. Speed lines are drawn behind the car above ~62% top speed.
  Nothing here goes through the print pass.

## Occlusion cut-out

The car is cut out of any prop that covers it (Bayer dither, `uOccMax` 0.6, so ~40% of the
occluder survives over the car). Survivors only carry the **OCCLUDER role flag**; the print
pass does the inking, from that flag plus the car depth: a K 45° screen fill (88% cover)
inside the disc, a heavy inked rim at 1R and a thin echo ring at 1.3R. Fragments not in
front of the car are untouched; the disc only appears on the prop doing the covering. The
radius is 2.9 m in world space, so it stays the same size relative to the car at every
zoom (~28 internal px at the default view). The same eased `uOccStrength` fades the dither,
fill, rim and ring.

The car's contact shadow is drawn by the print pass (`pipeline.setBlob`) as a solid-core,
dithered-rim ink spot at the car's ground point, oriented to its heading and depth-tested
against that ground point, not by a grey mesh: it stays put and fades as the car rises,
which is the height cue for jumps.


## Benchmark results

`__rally.runBench(200)` — 200 frames rendered back-to-back with no vsync, `readPixels`
after each frame to force a GPU sync, simulation advanced 1/120 s per frame, starting
from `s = 0` so every run covers the same track section.

Browser: headless Chrome 158.0.8127.36 on Linux.

```
WebGL renderer: ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)
WebGL version:  WebGL 2.0 (OpenGL ES 3.0 Chromium)
```

**This is a software rasteriser (SwiftShader).** Absolute frame rates are CPU-side and
say nothing about a phone GPU; they are only useful as relative costs (shadows,
resolution) and as a check that the frame loop and shaders are healthy. Real-device
validation is still required (see the research note's 20–30 minute soak recommendation).

### Comic print pass — before/after

`__rally.runBench(200)`, shadows off, same browser. The other implementation agent's
terrain/hill/jump pass landed between the two runs, so the after rows submit **fewer
triangles** than the before rows: the print pass's cost is at least the whole fps drop,
not just the part the triangle count doesn't explain.

| Viewport | Map | Before fps | Before tris | After fps | After tris | After draws |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1440×900, 480×300 | forest | 29.7 | 89.0k | 23.0 | 68.5k | 101 |
| 1440×900, 480×300 | desert | 31.9 | 77.0k | 24.7 | 67.2k | 71 |
| 844×390@3, 633×293 | forest | 27.3 | 109.2k | 19.2 | 75.3k | 114 |
| 844×390@3, 633×293 | desert | 27.3 | 81.4k | 19.9 | 72.0k | 77 |
| 390×844@3, 293×633 | forest | 29.6 | 71.9k | 20.0 | 52.2k | 92 |
| 390×844@3, 293×633 | desert | 31.9 | 57.8k | 21.2 | 52.3k | 61 |

The print pass adds ~9 texture taps and one fbm/hatch evaluation per target pixel. On
SwiftShader's CPU rasteriser that is expensive; on a tile-based phone GPU the per-pixel
cost is much smaller than the scene's vertex/submit cost, but it still needs the
real-device check. Toggles for isolating it: `Ink`, `Dots`, `Hatch`, `Registration`.

### 1440×900 (dpr 1) — internal frame 480×300

| Map | Shadows | Avg fps | p95 frame | Draw calls | Triangles |
| --- | --- | ---: | ---: | ---: | ---: |
| forest | on | 28.8 | 39.6 ms | 142 | 75.4k |
| forest | off | 40.6 | 28.9 ms | 82 | 58.9k |
| desert | on | 33.7 | 33.3 ms | 91 | 67.8k |
| desert | off | 42.2 | 28.6 ms | 56 | 61.7k |

### 844×390 @3 — internal frame 633×293 (integer scale 4)

| Map | Shadows | Avg fps | p95 frame | Draw calls | Triangles |
| --- | --- | ---: | ---: | ---: | ---: |
| forest | on | 24.9 | 45.7 ms | 145 | 76.4k |
| forest | off | 32.1 | 39.3 ms | 85 | 59.9k |
| desert | on | 29.5 | 40.4 ms | 100 | 72.1k |
| desert | off | 36.3 | 32.3 ms | 65 | 66.1k |

These numbers were sampled while another agent was building/testing in the same checkout,
so absolute fps is lower than an idle machine would give (the previous run of this table
measured 36.5 fps for forest/shadows-on at 1440×900). Treat them as relative costs;
draw calls and triangles are unaffected by machine load.

The table predates both the zoom/minimap/occlusion revision and the current prop pass, so
the draw-call and triangle counts have moved on (a forest frame with shadows is ~120k
triangles now); the internal frame sizes and therefore the fill cost are unchanged. Re-run
`__rally.runBench(200)` to refresh.

`draw calls` include the shadow-map pass when shadows are on; the main scene pass alone
is the shadows-off number. The main pass stays at or under ~120 calls; the shadow pass
adds most of the rest. The minimap adds no draw
calls: it is a 2D canvas overlay, drawn once per map load.

## Terrain LOD, scenery density and the visible-frame budget (prop/density pass)

The scene is now much larger than any one frame: 4× the natural scenery plus bigger hills
took the forest to ~374k prop triangles (desert ~236k) before terrain is counted, so
*total scene triangles* stopped being a useful budget. What matters is what a single frame
submits, so `AGENTS.md` now sets a visible-frame budget measured with
`renderer.info.render` after a frame.

- **Terrain LOD** (`src/track/terrainMesh.ts`): 96 m culling tiles; 2 m cells in tiles
  whose ground reaches within 70 m of the centreline (the 30 m view never leaves that band,
  portrait included), 4 m cells beyond. Every tile border carries a 1 m skirt so the 2 m
  and 4 m grids cannot crack into each other. Exact per-triangle normals are passed in
  `TerrainShadeInput.normal`.
- **Prop LOD**: full pines (28 tris), saguaros (~110 tris) and boulders only within 26 m of
  the road edge; beyond that an 18-tri pine, a 22-tri saguaro, a 20-tri rock/pebble, with
  no shadow casting and no occluder `discard` (so tile early-Z survives). Near props stay
  on 48 m tiles; background props are chunked at 96 m.
- **Density**: scatter cells roughly halved and belt densities raised (~4× instances:
  forest 15.2k, desert 12.3k); hills at ~3–4× the old frequency and ~2.5× the amplitude;
  the forest gets ridged spurs and gullies, the desert a taller primary dune plus a
  cross-wound secondary field.
- **Desert shading**: 3–4 quantised steps of a fixed 10 m-stencil dune normal against the
  sun, plus smooth phase-driven crest and slip bands. Lee faces are 15–25 % darker warm
  rust instead of near-black, and no band edge follows the mesh triangles.
- **Scenery on the road**: `scatterPoints` takes a `footprint` (the prop body radius) and
  adds it to `clearance`; hand-placed props use `vergeOffset(width, footprint)`. Sandstone
  stacks are placed by their own geometry's body radius, arch formations are yawed to span
  along the road, and the spectator tape now lies along the verge instead of across it.
  `scenery leaves the road clear` in `props.test.ts` checks every instance of every family,
  plus the arch meshes vertex by vertex, against a point cloud of the road ribbon's own
  edges, and requires 1.5 m of shoulder to stay clear.

### Budget, `__rally.runBench(200)`, after this pass

Same caveats as above: SwiftShader, with another agent editing in the same checkout. `Zoom`
is the short side of the view in metres (`iso.viewShort`); 30 m is the new default framing.

**1440×900, internal 480×300**

| Map | Zoom | Shadows | Avg fps | p95 frame | Draw calls | Triangles |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| forest | 30 | off | 28.6 | 37.5 ms | 80 | 90.9k |
| forest | 30 | on | 20.7 | 50.6 ms | 146 | 131.0k |
| forest | 46 | off | 23.9 | 46.2 ms | 104 | 122.7k |
| forest | 46 | on | 17.9 | 59.9 ms | 170 | 162.8k |
| desert | 30 | off | 31.5 | 35.3 ms | 68 | 77.3k |
| desert | 30 | on | 28.3 | 39.2 ms | 105 | 83.8k |
| desert | 46 | off | 25.7 | 44.6 ms | 79 | 86.9k |
| desert | 46 | on | 19.1 | 62.8 ms | 116 | 93.4k |

**844×390 @3, internal 633×293** — the budget case

| Map | Zoom | Shadows | Avg fps | p95 frame | Draw calls | Triangles |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| forest | 30 | off | 18.8 | 63.3 ms | 97 | 115.6k |
| forest | 30 | on | 14.1 | 81.7 ms | 163 | 155.7k |
| forest | 46 | off | 15.3 | 71.8 ms | 115 | 137.3k |
| forest | 46 | on | 11.9 | 93.8 ms | 181 | 177.5k |
| desert | 30 | off | 21.1 | 51.7 ms | 75 | 82.2k |
| desert | 30 | on | 18.6 | 59.4 ms | 112 | 88.8k |
| desert | 46 | off | 17.6 | 63.0 ms | 92 | 111.7k |
| desert | 46 | on | 15.3 | 74.8 ms | 129 | 118.1k |

At the 30 m default with shadows off — the phone/touch configuration — the worst case is
forest at 115.6k triangles and 97 draw calls on the phone viewport, inside the
≤ 150k / ≤ 120 budget. The previous revision's equivalent phone rows (46 m, older build)
were forest 59.9k / 85 and desert 66.1k / 65, so a frame costs roughly twice the triangles
for four times the scenery; the LOD and far variants absorb the rest.

fps is *lower* than the older table at the same 46 m (forest shadows-off 23.9 vs 40.6):
SwiftShader is CPU-bound on vertex work, the prop count is 4×, and the host was running two
agents. Triangles and draw calls are the numbers to trust; real-device validation is still
required.

## Hills and jumps (course pass)

The road now rolls: both stages use a long rolling profile plus a 320-330 m secondary
wave, capped at **17.6 %** gradient (the layout test now allows 18 %). Forest swings
-20.9 .. +14.5 m, desert -17.6 .. +15.2 m over the lap; the gradient changes sign 8-12
times per lap, so there is always a climb or a fall on screen. The 18 % cap is what limits
the *range*: a 40 m swing with crests every 150 m would need gradients well over 20 %.

**Jumps.** A jump is a control-point crest (`jump: true`) plus a built lip in
`src/track/track.ts`: a 10 m constant-grade ramp that ends at the lip and drops 1.6 m over
1.6 m. The ramp ends *at* the lip on purpose - a smoothstep would flatten the slope to
zero exactly where the car needs to leave, and the launch would carry no upward speed.
Crest jumps get a 0.8 m lip, kickers 1.25 m.

| Map | s | Type | Airborne |
| --- | ---: | --- | ---: |
| forest | 221 | crest (natural yump) | 0.84 s |
| forest | 506 | kicker | 0.98 s |
| forest | 1155 | crest | 0.73 s |
| forest | 1551 | kicker | 1.08 s |
| desert | 155 | crest | 0.67 s |
| desert | 396 | kicker | 0.80 s |
| desert | 627 | crest | 0.58 s |
| desert | 1190 | kicker | 1.10 s |
| desert | 1594 | crest | 0.53 s |

Measured by `src/world/jumps.test.ts` on the real tracks: each jump is driven from 130 m
out and must be airborne 0.5-1.3 s, land inside the road and land in a straight
(curvature < 1/60). Every jump sits in a straight window with 55 m of straight approach
and 45 m of straight landing.

**Reading height from the fixed camera.**
- The autopilot now launches on the vertical speed the car actually carries up the ramp
  (`groundVy`) instead of the slope under it; with the old model a lip could never throw
  the car because the pitch had already followed the road down.
- The blob contact shadow (touch default, shadows off) stays on the ground directly under
  the car and tightens as the car rises, visible up to 14 m of air.
- `roadMesh.ts` tints uphill faces brighter and downhill faces darker than the base colour
  and draws a light lip line across each crest, plus a timber band across the deck at each
  kicker lip.
- Every jump gets a pair of yellow/black marker boards 40 m before it and a 14-person
  crowd beside the landing (`src/world/props/jumpKit.ts`), and landing dust scales with
  `pose.impact` (the suspension squat already did).

Screenshots: `jump-forest-air.png` (car 1.5 m up, shadow separated), `jump-desert-air.png`,
`hills-forest-portrait.png`.

Note: the earlier desert contact shadow vanished because `roadMesh`'s polygon offset put the
blob below the deck in the depth test. The print pass now draws its own solid ink contact
spot (`pipeline.setBlob`), so the cue reads on both maps with shadows off regardless of
that mesh; the mesh itself is being fixed upstream.

## Notes on the shadow default

Real-time shadows remain the largest single cost in these runs: turning them off takes the
forest from 28.8 to 40.6 fps at 1440×900 (+41%) and cuts 60 draw calls (the shadow pass).
Forest is much more expensive than desert because every pine casts.

The forest sun elevation was raised from ~37° to ~55° in `src/world/biomes/forest.ts` so
pine shadows pool under the canopy instead of streaking 1.3× the tree height across the
ground.

Default is therefore **shadows on for desktop, off for touch devices**
(`matchMedia('(pointer: coarse)') || navigator.maxTouchPoints > 0`), with a `Shadows`
toggle in the Debug panel. With shadows off the car gets a solid ink contact spot from the
print pass that shrinks/fades as it leaves the ground, so it still reads as grounded.

The toggle recompiles materials once (three keys programs on `shadowMap.enabled`) —
expect a single hitch when switching, not a per-frame cost.

## Previous visual pass (density/zoom) — superseded by the comic print pass

- **Framing**: default zoom is 30 m across the short axis (was 46), the lead-ahead
  framing scales with it, and portrait gets its own vertical bias, taller low-res frame
  and full HUD. See "Framing and orientation".
- **Minimap**: screen-aligned stage map at the top centre, drawn once per map load; now a
  yellow printed inset at device resolution. See "HUD, minimap and SFX overlay".
- **Occlusion cut-out**: now a spotted key disc with a rim and echo ring. See "Occlusion
  cut-out".
- **Desert** is a crescent-dune field: 52 m barchan cells with a long windward rise, a
  sharp crest and a fast lee drop, 11–15 m tall and fully developed ~24 m off the road,
  with a cross-wound secondary ridge field on top. `terrain.shade` quantises the dune
  normal against the sun into four gentle warm bands, adds phase-following crest/slip
  bands, wind-ripple banding and gravel/hardpan patches. Props: three rock arches span the
  road, camera-side verge stacks (placed clear of the shoulder by their own body radius),
  extra scrub, pebbles and bleached timber posts.
- **Forest**: sun elevation raised to ~55°; rolling fbm hills with ridged spurs and gullies,
  ~2.5× the old amplitude; camera-side verge pines stand just outside the shoulder and
  lean their canopies over it so the dither cut-out fires regularly.
- **HUD**: below 500 CSS px height, or in portrait, the stats collapse to
  `fps · headroom` and expand on tap; debug buttons are 30–32 px tall.

## Alpine lap lines and medals (round 7 F1c)

Switchback 1's exit used to tighten after the apex — the centreline over-rotated then
counter-curved back to the lane (~80 m radius of opposite sign 20 m past the apex), so the
drifting human line could not unwind its slide. It arrived 15.7 m wide at control point 20,
sat in deep snow for 6.7 s and auto-reset. Control point 19 now sits 2 m further out and
2 m south (r 11.5 m: still hairpin-tight), and point 20 cuts 4 m inside lane 1 before
rejoining it, which removes the counter-curl. Switchback 2 got the same 2 m/4 m treatment
in a trial and the drifting lap moved by 0.01 s, so only switchback 1 was kept — 2, 3 and 4
run wide on the drifting line but never stay deep long enough to reset.

`lapSim` (`@human`: 133 ms reaction delay, the wrapper centreline, no props):

| style | time | resets | off-road | medal at par 86.3 |
| --- | ---: | ---: | ---: | --- |
| drifty | 83.54 s | 0 | 6.0 s | gold |
| clean | 85.43 s | 0 | 2.4 s | silver |
| flat | 89.79 s | 4 | 19.4 s | bronze |

Before the fix the drifting line was 86.08 s with a reset, which is 1.1% *slower* than the
tidy line; it now beats it by 2.2%. Par is 86.3 s (gold 85.01, silver 88.89, bronze 97.52):
the band is only 0.42 s wide on either side in `lapSim`, because the live drifting line
runs ~1 s slower than the headless one, so the par is held near the top of the band.

Live game, `__rally.autoLap(style, { human: true, delay: 0.133 })` on `?map=alpine`,
headless Chrome (SwiftShader) at 844×390, 20c48a7 + this change:

| style | time | medal | smashes | deep |
| --- | ---: | --- | ---: | ---: |
| drifty | 84.57 s | gold | 7 | 3.29 s |
| clean | 85.63 s | silver | 2 | 0.83 s |
| flat | 90.08 s | bronze | 13 | 13.49 s |

The snowbanks are what separate the live and headless tables: `lapSim` has no props, so its
flat line ploughs into deep snow and resets four times instead of bouncing off 13 banks.
Live flat is 1.19 s outside silver + 0.5 s, and live drifty is 0.44 s inside gold.

## Alpine lap lines and medals (round 8 M1c)

M1a gave the banks and poles their own random stream and M1b opened the outside bank line
through the four switchbacks, the last ess and the run-off past control point 60. M1c set
the outside-verge chevrons in those same open windows back 6 m (`CHEVRON_OPEN_PUSH`), so a
car running wide meets deep snow instead of a board at the verge. The chevrons are not
removed and keep their colliders; they still mark the corner from further out.

Par is **85.24 s**: gold 83.96, silver 87.80, bronze 96.32.

Live game, `__rally.autoLap(style, { human: true, delay })` on `?map=alpine`, landscape
844×390@3, headless Chrome (SwiftShader), whole matrix run cold per lap:

| style | delay | time | medal | smashes | deep |
| --- | ---: | ---: | --- | ---: | ---: |
| drifty | 0.133 | 83.93 s | gold | 4 | 3.49 s |
| drifty | 0.2 | 83.73 s | gold | 1 | 2.67 s |
| clean | 0.133 | 85.46 s | silver | 0 | 0.93 s |
| clean | 0.2 | 85.22 s | silver | 0 | 0.00 s |
| flat | 0.133 | 88.43 s | bronze | 8 | 12.62 s |
| flat | 0.2 | 88.33 s | bronze | 8 | 14.24 s |

Every line lands where the ladder says it should, but the par is a narrow fit and this is
its whole window:

- Drifty gold needs par ≥ 85.21 s (83.93 / 0.985); the 0.133 s run is the binding one.
- Flat bronze at silver + 0.5 s needs par ≤ 85.27 s ((88.33 − 0.5) / 1.03); the 0.2 s
  run binds. Flat is 0.03–0.13 s outside the line.
- Clean silver always fits between them, so the feasible band is 0.06 s wide. 85.24 sits
  mid-band at ~0.03 s on both ends. A prop edit that moves the drifty line by more than a
  few hundredths, or the flat line the same, breaks it; re-run this matrix, don't nudge
  the par.

Before M1c the same matrix read flat 87.33 / 87.68 at par 86.3, both silver: the flat line
caught three chevron boards at r 0.9 (s 849, 1119, 1137), which deflected it back onto the
road. Push 5 m left one catch and read 87.98 / 87.95; at 6 m no chevron is hit at all and
the car runs into the deep snow instead, which is slower than a smashed board. 6 m is the
end of the brief's 4–6 m range, so this is as far back as the boards go: they still stand
through every window (the prop test pins ≥ 4 m past the verge), but they no longer hold the
car up.

The banks do still catch the flat line at the window edges (hits at s 443–452, r 0.6–0.7,
and poles at r 0.09), so the openings are not clean run-off everywhere.

`lapSim` (`@human`) still passes unchanged: drifty 83.54 gold, clean 85.43 silver, flat
89.79 bronze (silver + 0.5 = 88.30).

## Known issues / next steps

- **Phase 2b — author the biomes.** The tables still live in `src/render/defaultPrint.ts`,
  `Biome.print` is optional, and `preparePrintRoot()` collapses terrain onto one
  `terrainLit` slot with nearest-family matching for props/road. Phase 2b moves the tables
  into `forest`/`desert`, makes `print` required, deletes the `match` adapter colours,
  writes per-vertex recipes from `terrain.shade()`, and authors the road bands, car roles
  and Ben-Day dust/skid strokes. The `defaultPrint.ts` tables are the starting point, not
  the final palette.
- **Road is one flat slot.** The road material is switched to the shared rosette recipe
  before its first draw, so the shoulder/start chequer/timber/rut bands all print the same
  grey. Per-band recipes are Phase 2b work; the road-edge ink is already heading-independent
  and reads the role channel.
- **Dust and skid are role-flat.** Both are tagged and excluded from registration/road/
  depth edges (dust has `depthWrite: false`), but their final look — paper-cored Ben-Day
  puffs, tapered K 55% brush strokes — is Phase 2b `src/car` work.
- **The occlusion disc is only as big as the car.** At a 2.9 m radius the car fills most
  of the circle, so on a narrow occluder (a pine's apex) the dark shape reads as a lens
  rather than a full disc; a broad canopy or a desert rock shows the intended circle.
- **The print pass is the main new cost** on SwiftShader; a real-device run is still
  needed before claiming ≥100 fps. The research's thermal soak has not been done.
- **A few small allocations remain per frame**: `Track.sample()`/`nearest()` return
  fresh objects by contract; the autopilot uses `sampleInto()` and a precomputed curvature
  table. `ground.heightAt()` still allocates one query per call.
- **Compact HUD parses its own markup.** `setStats()` derives the one-line phone summary
  from the stats HTML; a structured stats object in the HUD API would be sturdier.
- **No scene fog.** It was removed because the orthographic view's depth range is tiny; the
  print pass's far grid step is the aerial perspective now.
- **iOS cannot exceed 60 Hz** (WebKit caps page rendering at 60 Hz by default); the
  ≥100 fps target applies to Android Chrome. Fullscreen is hidden on iPhone, where the
  API reports `document.fullscreenEnabled === false`; home-screen install is the
  edge-to-edge path there. Fullscreen now locks to the orientation the player is already
  holding, so portrait fullscreen no longer forces landscape.
- Only the SwiftShader numbers above were measured — no physical phone was available in
  this environment.
- **No thermal step-down.** Sustained play on a phone will throttle; the research's
  suggestion (drop the internal target height one notch after N minutes of continuous
  load) is not implemented. The runs above are 200-frame bursts, not a 20–30 minute soak.
