# Risograph print art direction — research

Research notes for Isometric Rally's art pivot: away from soft-pastel toon (the "art of rally" look) toward **risograph print** — a few spot-colour inks on warm uncoated paper, halftone shading, slight misregistration, paper grain. Constraints: readable at driving speed on a phone, ≥100 fps mid-range Android, fixed 2:1 dimetric ortho camera, ~633×293 low-res target integer-upscaled, two biomes (evergreen forest, desert dunes), occlusion cut-out must read as a clearly darker circle.

Compiled late November 2026. Non-obvious claims link sources; anything not fully verified is marked **⚠️ unverified**. Grounding code read for §3: [pixelPipeline.ts](../../src/render/pixelPipeline.ts) and [materials.ts](../../src/render/materials.ts).

---

## 1. Riso visual language — what real prints do and why

### 1.1 One ink per drum, transparent, multiplied

A risograph is a stencil duplicator: each ink colour is a separate drum and a separate pass through the machine, one grayscale "separation" per ink (black in the file = 100% ink coverage of that drum's colour) ([MICA printmaking riso guide](https://www.mica.edu/campus-life-and-resources/places-and-spaces/maker-spaces-fabrication-studios/printmaking-studio/risograph-file-prep/), [RISO Kagusu ink technology](https://www.riso.co.jp/english/tech_portal/core/ink.html)). The inks are soy/rice-bran-oil emulsion inks and are **semi-transparent**: overprints mix, and the exact mix depends on ink order and paper colour. Studios consistently tell designers to simulate this with `Multiply` blending, because that is what translucent ink over ink does ([Studio Misprint overprint guide](https://www.studiomisprint.nl/post/riso-colors-and-overprint-so-many-colors-from-a-few-inks?lang=en), [Martian Press ink colours](https://martian.press/ink-colors), [Frakas riso overlays PDF](https://frakas.design/wp-content/uploads/2026/07/08_FRK_Guide-Riso_Overlays.pdf), [Dizzy Ink ink overlays](https://risograph.co.uk/06-ink-overlays)). Canonical overprints: **blue over yellow → green; fluorescent pink over yellow → red-orange; pink over blue → purple** ([Studio Misprint](https://www.studiomisprint.nl/post/riso-colors-and-overprint-so-many-colors-from-a-few-inks?lang=en)). One caveat: some inks are more covering than others (100% red on yellow prints mostly red, not orange) ([MICA](https://www.mica.edu/campus-life-and-resources/places-and-spaces/maker-spaces-fabrication-studios/printmaking-studio/risograph-file-prep/)) — layer order matters.

This is the single most important fact for the renderer: **riso colour is a multiplicative stack over paper, not a colour picker.** Compositing `paper × inkA × inkB × inkC` per pixel gives correct overprints for free and is what the better WebGL riso fakes all converge on ([Devanshu Singhai, "How to fake risograph print in WebGL"](https://devanshu.in/blog/riso-print-webgl), [Emergent Mind halftone press](https://www.emergentmind.com/visualizations/halftone-press), [shader.gallery "Deckle"](https://shader.gallery/deckle/)).

### 1.2 The ink set (real names, best-available sRGB approximations)

RISO Kagaku ships 21 standard + 50 custom drum colours, plus fluorescents and gold ([RISO ink technology](https://www.riso.co.jp/english/tech_portal/core/ink.html)). The de-facto community colour reference is the stencil wiki, cross-posted by working studios ([stencil.wiki: Category Riso inks](https://www.stencil.wiki/wiki/Category:Riso_inks), [Martian Press](https://martian.press/ink-colors), [Dizzy Ink colour guide](https://risograph.co.uk/dizzy-ink-colours), [Matiz Press riso page](https://matizpress.com/pages/riso-matiz)). Best-available sRGB approximations (note: **the fluorescents cannot be shown exactly on an sRGB screen** — they are out of gamut and read much brighter on paper; studios say so explicitly, and Fluorescent Pink in particular has no CMYK or RGB equivalent) ([NOT GUTTER colour chart](https://notgutter.com/risograph-colors-en), [Studio Innate risograph effect generator](https://shop.studioinnate.com/risograph-effect-generator/)):

| Ink | Hex (sRGB approx) | Notes |
|---|---|---|
| Black | `#000000` | key/line ink |
| Yellow | `#FFE800` | standard, very loud |
| Fluorescent Pink | `#FF48B0` | out of screen gamut; screen value under-sells it |
| Bright Red | `#F15060` | |
| Orange | `#FF6C2F` | |
| Fluorescent Orange | `#FF7477` | |
| Green | `#00A95C` | |
| Kelly Green | `#67B346` | custom-line colour |
| Teal | `#00838A` | |
| Blue | `#0078BF` | the "riso blue" |
| Medium Blue | `#3255A4` | |
| Federal Blue | `#3D5588` | navy-ish; "Fluoro Pink + Federal Blue is the canonical pairing" |
| Brown | `#925F52` | |
| Burgundy | `#914E72` | |
| Scarlet | `#F65058` | custom line |
| Sunflower | `#FFB511` | custom line |
| Aqua | `#5EC8E5` | custom line |
| Fluorescent Green | `#44D62C` | custom line, out of gamut |
| Hunter Green | `#407060` | custom line |

(Hex values are screen references only — real inks are spot colours whose printed appearance varies with paper, ink density and machine; all cited studios repeat this caveat, e.g. [Dizzy Ink](https://risograph.co.uk/dizzy-ink-colours).)

### 1.3 Halftone screens, angles, density

Shades of an ink are **coverage**, not hue: a 50% separation prints the same ink as a halftone of half-size dots ([Studio Misprint](https://www.studiomisprint.nl/post/riso-colors-and-overprint-so-many-colors-from-a-few-inks?lang=en), [Oddities Prints file setup](https://www.odditiesprints.com/risograph)). Real prints show 10-step density strips per ink ([Dizzy Ink colour guide](https://risograph.co.uk/dizzy-ink-colours)). Dot area (not radius) tracks tone — which is why good fake-riso shaders grow dot radius with `sqrt(tone)` ([Devanshu Singhai](https://devanshu.in/blog/riso-print-webgl)).

**Screen angles exist to kill moiré between plates.** Overlapping identical-angle screens produce strong interference; the settled arrangement separates the three most visible plates by 30° — 15° / 45° / 75° — with the lightest, least visible ink (yellow) parked at 0° where its residual moiré matters least ([PrintWiki: Screen Angles](https://printwiki.org/Screen_Angles), [Linotype-Hell technical information "Moiré, Rosettes and Color Shifts"](https://www.greenharbor.com/LHTIfolder/lhti9235.pdf), [Wasatch: moiré and pattern interference](https://www.wasatch.com/htmlHelp/en/color_separations/moire.html)). The 15/45/75 trio is provably moiré-free for three-ink printing ([Zhou & Kolpatzik, J. Electronic Imaging 2008, DOI 10.1117/1.2907206](https://doi.org/10.1117/1.2907206)). Angle separation also makes registration error colour-stable rather than catastrophically shift-producing ([Linotype-Hell LHTI](https://www.greenharbor.com/LHTIfolder/lhti9235.pdf)). Real riso prints frequently run *coarse* screens (visible dots) and grain/stochastic screens; the grain is part of the medium's signature, not noise to be removed ([NOT GUTTER](https://notgutter.com/risograph-colors-en), [reprographixxx print guide: tints](https://reprographix.ink/risograph-printing/guide/)).

### 1.4 Misregistration, density variation, roller banding

- **Misregistration is 1–3 mm** on A3, hand-aligned per pass, tighter for two-drum single-pass jobs and looser with each extra pass. Studios' numbers: 0–2 mm ([risographlab](https://risographlab.wordpress.com/submit/)), 1–3 mm ([kilabstudio guide](https://www.kilab.lt/riso-printing-guide), [Possible Worlds](https://possibleworldsshop.com/risograph-set-up)), 1–2 mm with "outline text looks drunk" ([Blotter Press](https://inspomcp.dev/examples/riso-studio/page.html)), 1/32″–1/4″ ([Sense of Press "teach me how to riso" PDF](https://www.senseofpress.info/_files/ugd/fba4cb_46f4f9752f664e3fa3984f07973f8626.pdf)). Design advice is consistent: avoid fine multi-colour registration-dependent detail, trap (expand) colours under linework, let the slip read as charm ([kilabstudio](https://www.kilab.lt/riso-printing-guide), [Dizzy Ink imperfections](https://risograph.co.uk/08-imperfections)).
- **Ink density is uneven**: patchy drum coverage, "uneven waves, ink pooling" on heavy coverage, and roller marks repeated down the sheet from wet passes ([Duplikat riso print guide](https://www.duplikat.co.uk/riso-print-guide), [reprographixxx](https://reprographix.ink/risograph-printing/guide/)). Operators cap solid areas at ~85–90% opacity to keep the paper from jamming — big flat 100% fills are actually *uncharacteristic* ([Duplikat](https://www.duplikat.co.uk/riso-print-guide), [MICA](https://www.mica.edu/campus-life-and-resources/places-and-spaces/maker-spaces-fabrication-studios/printmaking-studio/risograph-file-prep/)). **Dot gain** (dots fattening as ink absorbs into the stock) darkens midtones, worst on light/bond paper ([Issue Press paper guide](https://issue.press/printing/paper)).
- **Paper**: uncoated, absorbent, 80–300 gsm; vellum/rough finishes give the tactile tooth, smooth gives detail ([Issue Press](https://issue.press/printing/paper), [Risolve Studio papers](https://risolvestudio.com/pages/papers)). The canonical riso stocks are warm: Munken Print Cream / Munken Pure (off-white), recycled newsprint-cream, kraft ([Quinta Atelier paper guide](https://quintalatelier.com/en/pages/guide-dimpression), [Corners Printing paper list](https://corners.kr/printing/risograph/a2/), [Way Bad Press riso pt 2](https://waybadpress.com/riso-pt-2)). Paper colour shifts every ink on it (fluo pink on yellow paper reads orange) ([Way Bad Press](https://waybadpress.com/riso-pt-2), [Duplikat](https://www.duplikat.co.uk/riso-print-guide)).

### 1.5 What makes it read as *riso*, not "halftone filter"

Synthesising the studio guides and the working WebGL implementations ([Devanshu](https://devanshu.in/blog/riso-print-webgl), [Kadal misregistration shader](https://store.kadal.cc/p/riso-misregistration-shader), [Zhiyuan Guo's riso experiments](https://zygl.studio/experiments/risograph), [reshaders riso effect](https://reshaders.com/effects/riso-print)):

1. **Spot-ink thinking**: ≤4 named inks, overprints doing the colour work. A gradient-ramped full-colour image with dots on top is the fake.
2. **Multiply over warm paper**, with the paper tint visible in every highlight (highlights are *paper*, not white).
3. **Screen structure per plate**: each ink its own angle and cell size, dots that merge to solid in the darks.
4. **Process artefacts anchored to the paper**: grain, patchy coverage and registration offsets stay fixed while imagery moves — "the grain and the uneven ink coverage stay fixed to the paper while the shapes move through them, so it reads as a print rather than a filter" ([Kadal](https://store.kadal.cc/p/riso-misregistration-shader)).
5. **Imperfection budget**: small, stable, per-print — not a big glitch offset or animated film grain.

---

## 2. Palette proposals

All composites assume the multiplicative stack `paper × inkA × inkB(× inkK)` computed in linear light; overprint hexes below are that product rounded to sRGB. Misregistration, screens etc. are §3. Contrast ratios quoted are vs. the paper field for gameplay-critical elements.

**Shared per biome:** outlines/occlusion/road-keyline = Black `#000000` as the key ink; road surface = Black 35% halftone on paper ≈ `#C9C4B8` warm grey; occlusion disc = Black 45% solid + darker rim (see §4.4).

### 2.1 Evergreen forest

**Set F1 — "Two-Drum Evergreen" (recommended).** The whole green world is built from *one* overprint pair, which is maximally riso: two inks, many greens.

| Role | Ink | Hex | Coverage / use |
|---|---|---|---|
| Paper | Munken Print Cream | `#F2EDDF` | highlights, sky, sunlit grass |
| Ink 1 | Yellow | `#FFE800` | terrain base: 55–80% screen on paper |
| Ink 2 | Blue | `#0078BF` | shadow/canopy plate: 15–70% screen *over* the yellow |
| Key | Black | `#000000` | outlines, road, occlusion disc |
| Car | Fluorescent Pink | `#FF48B0` | **solid**, exclusive to car + danger props |

Overprints (linear multiply): Yellow×Blue@50% ≈ `#006E00` deep green (canopy/shadow); @25% ≈ `#5E8C00` mid; Yellow@60% alone ≈ warm meadow. Fluo Pink×Blue (crash/sparks) ≈ `#002687` deep violet. Contrast: the car is the *only* magenta-family pixel in a green/cream/yellow world, plus black keyline — instantly trackable at speed; pink on cream ≈ 4:1, on deep green far higher. **⚠️ verify on-device**: the fluo reads dimmer on OLED screens than the real drum ink; if it lacks pop, bias the in-game swatch toward `#FF5EC8` (out-of-gamut compensation, not a new ink).

**Set F2 — "Kelly & Teal".** Real green inks instead of overprint greens; moodier, cooler forest.

| Role | Ink | Hex |
|---|---|---|
| Paper | Munken Print Cream | `#F2EDDF` |
| Ink 1 | Kelly Green | `#67B346` |
| Ink 2 | Teal | `#00838A` |
| Ink 3 | Yellow | `#FFE800` |
| Key | Black | `#000000` |
| Car | Scarlet | `#F65058` solid |

Overprints: Kelly×Yellow ≈ `#66A600` lit foliage; Teal×Kelly ≈ `#005A24` evergreen shadow; Teal×Yellow ≈ `#007800` spruce. Scarlet×Black (car shadow side) ≈ near-black red. Car contrast slightly lower than F1's fluo pink but still a lone warm-red object in a green-teal world.

### 2.2 Desert dunes

**Set D1 — "Dune Amber" (recommended).** Warm stack; the car gets the one cool ink in the world.

| Role | Ink | Hex | Coverage / use |
|---|---|---|---|
| Paper | Newsprint cream | `#F6EFDC` | sky, sunlit sand, highlights |
| Ink 1 | Yellow | `#FFE800` | dune body: 60–85% screen |
| Ink 2 | Orange | `#FF6C2F` | dune shadow slopes: 25–60% *over* yellow |
| Ink 3 | Brown | `#925F52` | deep creases, rocks, canyon walls: 40–80% |
| Key | Black | `#000000` | outlines, road, occlusion |
| Car | Teal | `#00838A` | **solid**, exclusive to car |

Overprints: Yellow×Orange@40% ≈ `#FF9C00` amber mid-slope; Orange@60% over Yellow ≈ `#FF6100` rust shadow; Brown×Orange ≈ `#91260F` canyon dark; Brown×Yellow ≈ `#915400` ochre rock. Teal on cream ≈ 3.4:1 and teal is complementary to the all-amber world — the car is the only cool pixel on screen. Black 45% occlusion disc on amber paper reads clearly darker.

**Set D2 — "Fluo Dune".** Louder, poster-like variant.

| Role | Ink | Hex |
|---|---|---|
| Paper | Munken Print Cream | `#F2EDDF` |
| Ink 1 | Sunflower | `#FFB511` |
| Ink 2 | Orange | `#FF6C2F` |
| Accent | Fluorescent Orange | `#FF7477` (flags, checkpoint gates, danger cacti) |
| Key | Black | `#000000` |
| Car | Blue | `#0078BF` solid |

Overprints: Sunflower×Orange ≈ `#E16A00` dune shadow; Blue×Sunflower ≈ `#007089` teal-grey (rare, for water/spectating); Blue solid car on amber ≈ 3.9:1 and complements the orange family. Fluorescent Orange is out of screen gamut (§1.2) — same on-device caveat as F1.

**Cross-biome rule that keeps them readable:** the car's ink never appears in terrain; the road is always the same warm-grey Black screen; the occlusion disc is always the same Black solid. Players transfer learned "dark circle = I'm hidden", "grey field = drive here", "one loud colour = me" between maps for free.

---

## 3. Real-time technique (WebGL2 / three.js at mobile cost)

### 3.1 The decision: explicit ink-density rendering, not RGB-then-separate

Two architectures exist:

**A. Colour-to-ink separation from an RGB render** (render normally, then solve per pixel which inks at what coverage reproduce the colour — least-squares in optical density, like [Emergent Mind's halftone press](https://www.emergentmind.com/visualizations/halftone-press) or Spectrolite's auto-separation, [Studio Misprint review of Spectrolite](https://www.studiomisprint.nl/post/three-ways-to-prepare-your-layers-for-risograph-printing?lang=en)). Pros: no material refactor. Cons: a per-pixel solve (or LUT) in the post pass; overprints happen by accident rather than art direction; continuous-tone gradients separated late produce mushy, uncontrollable screens; and the art team never gets the "design in grayscale per drum" workflow that *is* riso ([MICA](https://www.mica.edu/campus-life-and-resources/places-and-spaces/maker-spaces-fabrication-studios/printmaking-studio/risograph-file-prep/)).

**B. Explicit ink-density rendering (recommended).** Materials output **ink coverage**, not colour: the scene pass writes, into one RGBA8 target, R/G/B = density of palette inks 1/2/3 and A = key (black) density. Lighting modulates density exactly the way the current `MeshToonMaterial` gradient map modulates brightness — the existing 4-step `gradientMap` nearest-lookup ([materials.ts](../../src/render/materials.ts), [three.js MeshToonMaterial docs](https://threejs.org/docs/#api/en/materials/MeshToonMaterial)) becomes a coverage ramp. Vertex colours become per-prop *ink recipes* ("this tree = teal 30% + key 0%"). This is how real riso artwork is authored (grayscale per ink) and how the leanest WebGL riso fakes work — Devanshu's engine draws each ink into its own channel and the shader only "prints" ([Devanshu Singhai](https://devanshu.in/blog/riso-print-webgl)).

**B is cheaper, more art-directable, and fits this codebase**: the biome palettes become data (3 colour inks + key + paper + per-role recipes), the render contract change is contained (`src/core/types.ts` biome palette shape + `toonMaterial()`'s colour output — a cross-module change to call out in the implementation brief), and no second render target or MRT is needed: **one RGBA8 target carries all four plates**.

### 3.2 Screen choice: AM halftone, coarse, per-ink angle

At the ~633×293 target a halftone cell must be ≥3 target px (dots <2 px simply do not render). Comparison:

- **AM (clustered-dot) halftone, one angle per plate** — the real riso look, and the moiré story is solved technology: 15°/45°/75° separation between the three colour plates, key at 45°, the lightest ink tolerating the orphan angle ([PrintWiki](https://printwiki.org/Screen_Angles), [Zhou & Kolpatzik](https://doi.org/10.1117/1.2907206), [Linotype-Hell LHTI](https://www.greenharbor.com/LHTIfolder/lhti9235.pdf)). Working riso shaders use exactly 0°/15°/75° ([Devanshu](https://devanshu.in/blog/riso-print-webgl)). Choose the palette's *least visible* ink for the 0° slot.
- **Stochastic/grain screen** (hashed or blue-noise threshold) — no moiré at all, grainier, "riso grain" flavoured; used by some fakes ([reshaders](https://reshaders.com/effects/riso-print), [Kadal](https://store.kadal.cc/p/riso-misregistration-shader)). Pitfall at 270 px: unstructured thresholds shimmer when anything moves, and you lose the readable dot-growth = lighting metaphor. Good as a *texture over* AM (dot-size jitter), poor as the only screen.
- **Ordered dither (Bayer)** — cheapest, already in the codebase, but it reads as pixel-art dither, not print. Keep Bayer only where it already earns its place: the occluder cut-out `discard` ([materials.ts](../../src/render/materials.ts)).

**Recommendation: AM halftone at cell ≈ 4 target px, round dots grown by area (`r = 0.707·√coverage`), one angle per plate (key 45°, others 15°/75°, lightest ink 0°), plus per-plate dot-size jitter and low-frequency coverage noise for the hand-pulled pass** ([Devanshu](https://devanshu.in/blog/riso-print-webgl) does exactly this trio of jitter/patchiness/speckle; [Deckle](https://shader.gallery/deckle/) adds the same unevenness terms). At cell 4 the dots integer-upscale to 12–16 device px — chunky, legible, unmistakably print.

### 3.3 Temporal stability: screens anchored to the world, artefacts anchored to the paper

The known failure of screen-space halftoning is that dots *crawl across objects* whenever the camera moves — the UE4 halftone literature calls it out directly ("the halftone patterns will move with the camera instead of sticking to objects", [Widdowson's screen-space halftone guide](https://martinwiddowson.artstation.com/blog/2Kpy/a-guide-to-screen-space-halftones-cel-shading-and-toon-shading-for-post-processing-in-unreal-engine-4-20-3)), and the classic fix is to evaluate the screen in *texture/object* space, not screen space ([Freudenberg, Masuch & Strothotte, "Real-Time Halftoning", EGWR 2002](http://www.eecs.umich.edu/courses/eecs498-2/papers/freudenberg-rth-2002.pdf)). Spider-Verse-style game shaders expose the same screen-space/object-space toggle ([Game Lab Spider-Verse effects write-up](https://summit-2021-sem2.game-lab.nl/2021/03/22/spider-verse-effects/)).

For this game the camera pans continuously (the car moves), so:

- **Halftone screens: world-anchored.** With the fixed ortho camera this is one uniform: pass `uScroll` = this frame's camera pan in target pixels and evaluate screens at `gl_FragCoord.xy + uScroll` (and the same for the misregistration offsets). Dots then sit still on terrain and props while the "paper" slides under them — zero crawl at any fps. (Same principle as Freudenberg's texture-space screens; the ortho camera makes it trivial here.)
- **Paper grain, pulp mottle, uneven-coverage noise: paper-anchored** (`gl_FragCoord.xy` alone). These artefacts belong to the sheet and must *not* ride the world — that inversion (grain fixed, imagery moving) is what the best fakes identify as the difference between "a print" and "a filter" ([Kadal](https://store.kadal.cc/p/riso-misregistration-shader), [Deckle](https://shader.gallery/deckle/), which computes fibres at CSS-pixel scale for exactly this reason).
- **Anti-alias the dot edge** with a smooth threshold instead of a hard step ([Freudenberg 2002](http://www.eecs.umich.edu/courses/eecs498-2/papers/freudenberg-rth-2002.pdf) introduced the smooth threshold for precisely the aliasing/popping problem; [Devanshu](https://devanshu.in/blog/riso-print-webgl) ships the modern GLSL form). Edge width ~1 target px. The integer upscale then keeps everything on the pixel grid — no subpixel shimmer, and `image-rendering: pixelated` is preserved.

**Aliasing on phones with integer upscaling:** everything that matters is already quantised to target pixels, and the integer-scale rounding in `PixelPipeline.resize` keeps the dot grid stable across odd dpr values. Do not let the halftone cell size be non-integer in target px, or dots beat against the upscale grid.

### 3.4 Post-pass GLSL sketch

Extends the existing single-pass structure in [pixelPipeline.ts](../../src/render/pixelPipeline.ts) (replaces `uLevels` quantisation; keeps the depth-tap outline, re-inked into the key plate):

```glsl
// In: tInk RGBA8 (rgb = ink 1..3 coverage, a = key coverage), tDepth for the outline.
uniform sampler2D tInk, tDepth;
uniform vec3  uInk[4];      // palette inks 1..3 + key, linear-space
uniform vec3  uPaper;        // warm cream, linear-space
uniform vec2  uScroll;       // camera pan this frame, in target px
uniform vec2  uReg[3];      // per-plate misregistration, target px (±1..2)
uniform float uCell;         // halftone cell in target px (4.0)
uniform float uDotGain;      // midtone fattening, ~0.04

float hash21(vec2 p) { p = fract(p*vec2(234.34,435.345)); p += dot(p,p+34.23); return fract(p.x*p.y); }
float vnoise(vec2 p) { /* 2-tap value noise, as in the repo's fbm */ }

// AM round-dot screen at angle a; smooth threshold for AA (Freudenberg).
float screenCov(vec2 fc, float cov, float a) {
  vec2 p = mat2(cos(a),-sin(a),sin(a),cos(a)) * fc / uCell;
  vec2 f = fract(p) - 0.5;
  float r = 0.707 * sqrt(clamp(cov, 0.0, 1.0));
  float aa = 1.0 / uCell;
  return 1.0 - smoothstep(r - aa, r + aa, length(f));
}

// One plate: jitter, screen, uneven drum coverage. fcWorld anchors dots to the world.
float plate(vec2 fcWorld, vec2 fcPaper, float cov, float a, float seed) {
  if (cov <= 0.003) return 0.0;
  float j = (hash21(fcPaper + seed) - 0.5) * 0.10;            // dot-size jitter
  float c = screenCov(fcWorld, clamp(cov + j + uDotGain, 0.0, 1.0), a);
  c = max(c, step(0.92, cov));                                 // solid above 92% (type/road marks)
  float uneven = 0.86 + 0.14 * vnoise(fcPaper * 0.05 + seed); // roller patchiness
  return c * uneven;
}

void main() {
  vec2 fcPaper = gl_FragCoord.xy;                // artefacts fixed to the sheet
  vec2 fcWorld = fcPaper + uScroll;              // screens fixed to the world
  vec4 sep = texture2D(tInk, vUv);

  // Key plate first: depth-edge outline (existing 5-tap) OR'd into key coverage,
  // then occlusion disc (see §4.4) adds a solid ~0.45 circle + rim.
  float key = max(sep.a, depthEdgeOutline(vUv));

  vec3 col = uPaper
    * (1.0 + (hash21(fcPaper) - 0.5) * 0.05)     // tooth speckle
    * (1.0 + (vnoise(fcPaper * 0.012) - 0.5) * 0.06);  // pulp mottle
  col *= mix(vec3(1.0), uInk[3], plate(fcWorld, fcPaper, key, 0.7854, 7.0));      // key @ 45°
  col *= mix(vec3(1.0), uInk[0], plate(fcWorld + uReg[0], fcPaper, sep.r, 0.2618, 1.0)); // 15°
  col *= mix(vec3(1.0), uInk[1], plate(fcWorld + uReg[1], fcPaper, sep.g, 0.0,     2.0)); // 0° (lightest)
  col *= mix(vec3(1.0), uInk[2], plate(fcWorld + uReg[2], fcPaper, sep.b, 1.3090,  3.0)); // 75°
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
```

Procedural paper only — speckle + value-noise mottle + (optionally) two families of stretched noise "fibres" as in [Deckle](https://shader.gallery/deckle/) — no texture files, honouring the repo's no-textures rule.

### 3.5 Cost against the 8 ms budget

- Scene pass: unchanged shape — same geometry, lights, toon-style ramp (now writing coverage). One RGBA8 target, no MRT, no extra passes. The `discard` occluder economics are unchanged from [the mobile-performance research](mobile-performance-and-controls.md) §2.
- Post pass: ~10 ALU-heavy screens/noise evaluations + 1 colour tap + 5 depth taps per pixel at ≈185 k pixels. That is the same order as the current pass (which already does 6 texture taps) plus a few dozen ALU ops; on any tile-based mobile GPU this is well under 0.5 ms **⚠️ no vendor benchmark for this exact shader — validate with the on-device CPU-timing + real-finger protocol from the perf doc**.
- No new dependencies, no render-target format changes (RGBA8 + existing UnsignedInt depth).

---

## 4. Readability for gameplay

### 4.1 The car

Reserve **one loud ink exclusively for the car** (F1 fluo pink, D1 teal), printed **solid** (≥92% coverage bypasses the screen — same trick as riso type, [Devanshu's solid channel](https://devanshu.in/blog/riso-print-webgl)), with a black keyline outline. A single un-screened saturated shape in a world of screened tints is the highest-contrast thing the style can produce, and it never appears in terrain so there is no camouflage risk. Wheels/shadow side of the car overprint the car ink × black at ~30% instead of a second grey — stays in palette, keeps form readable.

### 4.2 Road and edges

The road is the *only* warm-grey region in each biome (Black 35% screen ≈ `#C9C4B8`), so it reads as "pale asphalt ribbon" against green or amber terrain. Edge treatment: a keyline of the biome's dark overprint ink along the road verge (riso designers trap line work over solid blocks precisely because it survives registration error, [Possible Worlds](https://possibleworldsshop.com/risograph-set-up)); add a repeating key-ink dash/tick at intervals for peripheral-speed cues. Corner signage/checkpoint gates: the biome's accent ink, solid.

### 4.3 Elevation (jumps/hills) under the fixed iso camera

Flat toon steps become **stepped ink coverage**: each slope facet's density is one of 3–4 coverage levels of the shadow ink, quantised like the existing 4-step gradient map. Sunlit facets get the yellow plate at high coverage, shadow facets the cool plate over it — creases go dark *via overprint*, which is elevation shading riso already knows how to do ([Studio Misprint's density steps](https://www.studiomisprint.nl/post/riso-colors-and-overprint-so-many-colors-from-a-few-inks?lang=en)). Two rules from the dimetric view: (1) at least a 2-level density difference between adjacent terraces so a lip is visible at 270 px; (2) a jump face (steeper than runnables) gets the darkest overprint + keyline, so "sudden dark band = launch". Distance/speed perception comes free from the dot grid: AM dots are a fixed-size world-anchored raster, so motion has visible flow *across* the screen texture — actually useful in a rally game.

### 4.4 The occlusion circle

The current implementation dithers occluders away around the car and shades survivors to a dark disc with a rim ([materials.ts](../../src/render/materials.ts)). In ink terms the desired "clearly darker circle" is a **bare-paper + key-ink underprint**: inside the circle, suppress the three colour plates (their coverage → 0) and print key at ~45% solid coverage plus a heavier 2 px rim ring. Result: pure `paper × black^0.45` — a distinctly darker, cooler disc than any legit terrain tone (which always carries colour-plate coverage), so it can't be confused with shading. Same `discard` machinery, same uniforms; only the survivor shading changes from a multiplied grey to the key plate. The dither fade at the disc edge stays — a halftone-eaten hole edge is period-correct. If the circle still fights the road's black screen, drop road coverage inside the occluder hole to ~20%.

### 4.5 Dust, skids, shadows in ink terms

- **Dust**: reduce terrain ink coverage locally (paper showing through = dry dust cloud) plus a sprinkle of solid paper-colour dots *over* the terrain plates — knockout speckle, the "paper shows through ink" artefact riso prints genuinely have ([Nicole Lin's riso write-up](https://nicolelin.ca/riso.html) mimics exactly this). No new ink, additive-blend-free.
- **Skid marks**: key plate at ~55%, streaky coverage noise (reuse the `uneven` noise stretched 6:1 along the skid direction). Slightly heavier than the road so it reads on the grey.
- **Shadow under the car**: a small cool-plate (blue/teal) 35% oval, *not* black — riso shadows are coloured inks at low density; black is reserved for the outline/occlusion meanings.

---

## 5. Pitfalls — keeping it riso, not drifting back

1. **No colour-space gradients.** If materials still emit smooth RGB and the post pass tints it, you get pastel toon + dots = art-of-rally with a filter. The separation must be authored upstream (§3.1B).
2. **Kill the old look's tells**: the `uLevels` colour quantisation and 4-step pastel ramps go away — replaced by coverage quantisation. Keep outlines (they're already print-like) but re-ink them into the key plate.
3. **Misregistration is 1–2 target px, static per level, occasionally bumped** (impacts/handbrake). If it's big, per-frame animated or rainbow-offset per RGB channel, it's a glitch filter, not a print ([Blotter Press: "expect 1–2 mm; design so a slip reads as charm"](https://inspomcp.dev/examples/riso-studio/page.html)).
4. **Don't screen everything.** Solids (car, road markings, occlusion rim, UI) stay solid; only lighting/shading coverage goes through the halftone. Prints mix solid artwork with screened tone ([Devanshu's tone/solid channels](https://devanshu.in/blog/riso-print-webgl), [Oddities: opacities for tints](https://www.odditiesprints.com/risograph)).
5. **Respect the ink count.** If a palette creeps past 3 colour inks + key, or a scene needs a colour no overprint makes, it's drifting back to full-colour rendering with a costume on ([Duplikat: 35 inks but studios still recommend 1–4 per print](https://www.duplikat.co.uk/riso-print-guide)).
6. **Paper is not white and grain is not an overlay.** Highlights are cream paper; grain lives at ±5% in the paper field and eats ink edges slightly, it does not flicker on top of the finished frame (no film-grain pass — [Deckle](https://shader.gallery/deckle/) is the calibration: matte throughout, "no bloom, no glow").
7. **No glow, no bloom, no blur.** Fluorescents pop by *saturation and isolation*, not by emitting light. A bloom pass instantly reads as screen-native.
8. **Angles matter.** Same-angle plates moiré visibly; keep 30° separation and never put two plates at 45° ([Wasatch](https://www.wasatch.com/htmlHelp/en/color_separations/moire.html), [PrintWiki](https://printwiki.org/Screen_Angles)).
9. **Dot gain, not gamma.** Darken midtones by fattening dots (+0.04 coverage), not by lowering material colour — keeps the print metaphor and keeps darks from plugging to solid ([Issue Press on dot gain](https://issue.press/printing/paper)).
10. **Don't animate the print artefacts.** Registration, grain and unevenness are per-print constants; only the artwork moves. Time-varying grain = video filter.

---

## Recommendations for this project

**Architecture (implementation brief scope)**
- [ ] Explicit ink-density rendering: scene RGBA8 target = {rgb: palette inks 1–3 coverage, a: key coverage}; lighting ramps quantise *coverage* via the existing 4-step gradient-map pattern. Cross-module: extend `src/core/types.ts` biome palette (inks, paper, per-role recipes) — call this out in the brief.
- [ ] Single post pass (extend `PixelPipeline`): paper field (procedural speckle + mottle, no textures) → key plate (depth-edge outline + occlusion disc) → three colour plates, each an AM round-dot screen at 45°/15°/75° (+lightest ink 0°), cell = 4 target px, `r = 0.707·√cov`, ~1 px smooth-step edge, dot-size jitter + uneven-coverage noise, +0.04 dot gain.
- [ ] Screens world-anchored via `uScroll` (camera pan in target px); grain/mottle/registration paper-anchored. Registration offset ±1–2 target px, static per level.
- [ ] Replace `uLevels` colour quantisation (delete the Bayer quantise; keep Bayer only in the occluder `discard`).
- [ ] Occlusion: inside the disc suppress colour plates, print key 45% + 2 px rim; drop road coverage there to ~20%.

**Palettes**
- [ ] Forest: F1 "Two-Drum Evergreen" — Yellow `#FFE800`, Blue `#0078BF`, Black key, paper `#F2EDDF`, car Fluorescent Pink `#FF48B0` solid (fallback F2 Kelly/Teal/Yellow + Scarlet car).
- [ ] Desert: D1 "Dune Amber" — Yellow, Orange `#FF6C2F`, Brown `#925F52`, Black key, paper `#F6EFDC`, car Teal `#00838A` solid (fallback D2 Sunflower/Orange/Fluo-Orange + Blue car).
- [ ] Road = Black 35% screen both biomes; car ink never used in terrain; fluorescents checked on a real OLED phone before sign-off.

**Readability**
- [ ] Car: solid coverage ≥0.92 (bypass screen) + keyline; shadow side = car ink × key 30%.
- [ ] Elevation: 3–4 quantised coverage steps per slope facet; jump faces darkest overprint + keyline.
- [ ] Dust = coverage knockout + paper speckle; skids = key 55% streaks; car blob shadow = cool ink 35%, never black.

**Validation**
- [ ] Screenshot parity in `docs/prototype/` per biome (per repo workflow); on-device real-finger session for shimmer at 120 Hz (dots must not crawl) before style sign-off; keep the 20–30 min thermal soak from the perf doc.
