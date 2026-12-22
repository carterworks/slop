# Silver-age comic art direction (Lee/Ditko era) — research

Research notes for Isometric Rally's art pivot to **1960s silver-age American comic book** — the Lee/Ditko-era look as printed on newsprint. Style only: no publisher logos, trade dress, characters, costumes or recognisable panels; devices like speed lines, impact bursts, energy-dot crackle and hand-lettered SFX are used as generic techniques. Constraints: readable at driving speed on a phone, ≥100 fps mid-range Android / locked 60 iPhone, fixed 2:1 dimetric ortho camera, low-res pixel-art target integer-upscaled, two biomes (evergreen forest, desert dunes), drift/jump car, dust/skids, occlusion dark-circle cut-out, minimap, HUD.

Compiled late November 2026. Non-obvious claims link sources; anything not fully verified is marked **⚠️ unverified**. Carry-overs from the two prior studies that still apply: the halftone/temporal-coherence and ink-density findings of [risograph-style.md](risograph-style.md) §3 (world-anchored screens, paper-anchored artefacts, smooth-threshold dot edges, misregistration discipline) and the whole performance budget of [mobile-performance-and-controls.md](mobile-performance-and-controls.md) §2. Grounding code read for §4: [pixelPipeline.ts](../../src/render/pixelPipeline.ts) and [materials.ts](../../src/render/materials.ts).

**Constraint update (Phase 2a):** portrait is a first-class orientation. The camera sizes the world by the **short axis**, the low-res target's integer scale follows the short side (so a rotation keeps the same metres-per-pixel and pixel count), and fullscreen locks to the orientation the player is already holding rather than forcing landscape. The landscape-only framing in the older performance note is superseded by that deliberate choice.

---

## 1. Why silver-age comics looked like that

### 1.1 Sixty-four colours from three screens and a key plate

US comic book interiors of the 1950s–80s were printed **four-colour rotary perfecting letterpress on newsprint**; the black line art (the K of CMYK, including all lettering) was photoengraved separately and printed last, on top of the three process inks ([Legion of Andy, Ben Day Dots Part 9a](https://legionofandy.com/2021/04/06/ben-day-dots-part-9-1950s-to-1980s/)). Colour was **pre-separated mechanically**: the colourist painted a colour guide on a reduced copy of the line art, marking each area with a code; a separator painted up to nine acetate sheets per page (three tints per ink), which were photographed with screens onto plates ([Part 9b](https://legionofandy.com/2021/04/07/ben-day-dots-part-9b-1950s-and-60s-the-silver-age-of-comics-part-2/)).

The code system: **Y = yellow, R = magenta ("red"), B = cyan ("blue"); bare letter = 100% solid, 2 = 25% screen, 3 = 50% screen** — "B represented solid or 100% blue ink, B3 was 50% blue ink, B2 was 25%" (Todd Klein, quoted in [B2Q comics colour tutorial](http://laemeur.blogspot.com/2011/02/b2q-comics-colour-tutorial-pt-1.html); the same notation in [Rob Davis's colourist account](https://www.hoboes.com/pub/Comics/Comics%20as%20a%20Career/Rob%20Davis/Colorists%20Part%201/)). There was no R1: DC's production manager Jack Adler explained the numbering came from grey paints where the lightest photo-surviving value was already "number 2" ([Part 9a, quoting Adler in Amazing World of DC Comics #10](https://legionofandy.com/2021/04/06/ben-day-dots-part-9-1950s-to-1980s/)).

So the gamut was **4³ = 64 combinations of C, M, Y each at 0/25/50/100%** (63 + paper white; DC's colourists confirm "no K tones (black) only 0%, 25%, 50% and 100% increments of Cyan, Yellow and Magenta, which makes for 64 colors total. Missing that 75% increment meant you'd get big, chunky cuts between colors sometimes" — [Matt Hollingsworth on DC's system](https://web.archive.org/web/20141213172231/http:/matthollingsworth.net/content/view/22/1/); the printer's chart the artists worked from survives in ["How to Color Comics the Marvel Way"](https://vintageinkwell.com/wp-content/uploads/2023/11/How-to-Color-Comics-the-Marvel-Way.pdf) and the Chemical Color Plate chart of ~1960–70 [is posted around the web](https://recoverings.com/blog/tarzan-the-sunday-comics-1931-1933-part-2-tarzan-and-the-ben-day-men-or-the-mechanics-of-color-in-the-sunday-comics/)). Marvel at times allowed a 75% increment (125 colours) and K tones on some books ([Hollingsworth](https://web.archive.org/web/20141213172231/http:/matthollingsworth.net/content/view/22/1/)); interior pages normally had **no black halftones** — black was solid line work only ([Tom Brevoort](https://tombrevoort.com/2021/04/03/more-fun-with-color-separations/)). Total ink was capped ~250% before the paper buckled ([Brevoort](https://tombrevoort.com/2021/04/03/more-fun-with-color-separations/)), which is why YRB (all three solids, 300%) was rare.

For us the load-bearing facts: **colour is a 64-entry lookup, authored upstream as recipes; every "gradient" in the system is really a jump between adjacent grid slots; and the palette's chunkiness (no 75% step) is a feature, not a bug.**

### 1.2 Ben-Day dots: size, angle, positive and negative

The famous dots were not true Ben Day (that hand-pressed gelatin-screen process died in the 1930s; Lichtenstein popularised the name) but **photographic contact screens shot at ~60–65 lines per inch** on the newsprint interiors ([Part 9a](https://legionofandy.com/2021/04/06/ben-day-dots-part-9-1950s-to-1980s/); measured: 60 lpi on Fantastic Four #39 (1965), 67 lpi on Superboy #184 (1972), 65 lpi common in 1946 sources [Part 2](https://legionofandy.com/2015/05/12/ben-day-dots-part-two/)). Key specifics that matter for a shader:

- **25% tints = "positive dots"** — spots of ink surrounded by paper; **50% tints = "negative dots"** — a near-checkerboard of holes in an ink grid ([Part 9b](https://legionofandy.com/2021/04/07/ben-day-dots-part-9b-1950s-and-60s-the-silver-age-of-comics-part-2/)). This asymmetry is a strong authenticity signal: uniform-coverage dot grids look like laser print, not comics.
- **Screen angles were kept ~30° apart between the colour plates** to avoid moiré and produce stable rosettes where tints overprint ([Part 9a](https://legionofandy.com/2021/04/06/ben-day-dots-part-9-1950s-to-1980s/)); a standard set used for silver-age emulation is **cyan 105°, magenta 75°, yellow 90°(=0°), black 45°** ([Inky Stories silver-age emulation](https://www.inkystories.com/blog/silver-age-printing-technique.html)). Angle sets varied between shops and eras ([Part 8](https://legionofandy.com/2016/08/26/ben-day-dots-part-8-1930s-to-1950s-the-golden-age-of-comics/)); any 30°-separated set is period-plausible. The 30°-separation moiré story is the same settled technology the riso study already cited ([Zhou & Kolpatzik](https://doi.org/10.1117/1.2907206)).
- Printed tints ran **darker than nominal** — a "50%" tint could print as 60–70% on the page ([Part 9a](https://legionofandy.com/2021/04/06/ben-day-dots-part-9-1950s-to-1980s/)) — classic dot gain as ink soaks into absorbent stock (mechanism as in the riso study's [Issue Press reference](https://issue.press/printing/paper)).
- The intended reading was **flat colour via optical blending** — dots were supposed to disappear; only yellow reliably did on 60 lpi newsprint ([Part 9a](https://legionofandy.com/2021/04/06/ben-day-dots-part-9-1950s-to-1980s/)). The *look people remember* (and Lichtenstein enlarged) has visible dots. A game should aim for the remembered look: dots legible at gaming distance but never so coarse they break the flat read of terrain at speed.

### 1.3 Flat fills, no gradients; black spotting and chiaroscuro

Silver-age interiors have **zero continuous-tone shading**. Form comes from (a) stepping to an adjacent grid colour for a shadow, (b) inked hatching/feathering inside the black plate, or (c) big solid black areas — "spotting" — which Ditko pushed further than his peers (see §2). Print enforced this: colourists "were limited to a selection of only 64 different colors and very little 'modeling' or gradual shading of color" ([Rob Davis](https://www.hoboes.com/pub/Comics/Comics%20as%20a%20Career/Rob%20Davis/Colorists%20Part%201/)). The misregistration-driven advice was to **trap**: keep key-line-adjacent colour simple so a slipped plate still read ([Fleishman, "That Explains the Tints"](https://buttondown.com/howcomics/archive/that-explains-the-tints/) on the seven-generation reproduction chain that made precision impossible).

### 1.4 Line weight: brush silhouettes, pen interiors

The era's inking vocabulary, corroborated across the production accounts above and the Ditko sources in §2: **heavy-weight borders around figures and panel edges (often brush), thinner interior detail lines (pen)**, with weight swelling at silhouettes and vanishing in shadow interiors. Ditko's own account: he liked drawing with the brush — "not just covering pencil lines with ink" — and his line "sketchy in many areas, rarely putting in darks unless for a certain mood" ([Ditko interview, Rapport #2, 1966](https://ditkocultist.wordpress.com/2012/02/01/steve-ditko-interview-rapport-2-1966/)). Heavy outlines existed partly because cheap printing muddied fine draftsmanship: "comics artists employed heavy outlines, because detailed draftsmanship was often muddied by slapdash color registration" ([Village Voice](https://www.villagevoice.com/steve-ditko-beyond-spider-man/)).

### 1.5 Misregistration, newsprint tone, dot gain, ink bleed

- Colour plates ran loose against the key line because the pipeline had "about seven generations of reproduction, all removed from the artist's hand" ([Fleishman](https://buttondown.com/howcomics/archive/that-explains-the-tints/)); Charlton's pages were "by turns flooded with ink or barely legible from worn-out printing blankets" ([Village Voice](https://www.villagevoice.com/steve-ditko-beyond-spider-man/)). Typical visible slip is ~1–2 mm on a 25 cm page, i.e. small, static, and charming — the riso study's discipline (offsets of 1–2 px, fixed per level, never animated) carries over directly ([risograph-style.md §3.3](risograph-style.md)).
- Newsprint is mechanically pulped wood paper that keeps its **lignin**, which photodegrades and yellows ([Science News](https://www.sciencenews.org/article/news-thats-fit-print-and-preserve), [LoC: paper deterioration](https://www.loc.gov/preservation/care/deterioratebrochure)); even a fine silver-age copy reads cream-warm, not white. Highlights are paper, never white — the riso study's finding verbatim.
- Ink soak (dot gain) fattens dots and softens key-line edges into the paper — a ~1 px bleed halo, not a glow.

Spider-Verse is the modern reference for using all of this deliberately rather than as damage: halftone dots and hatching for tone, **CMYK misregistration used as depth-of-field** ("in a comic book, there's no lens… we decided all the sense of focus is done with a CMYK offsetting like you'd get off a four-pass printing press" — [fxguide](https://www.fxguide.com/fxfeatured/why-spider-verse-has-the-most-inventive-visuals-youll-see-this-year/); their comp toolset had dedicated halftone ("Thresher") and hatch ("Hatcher") operators plus offset/streak tools — [Foundry](https://www.foundry.com/insights/film-tv/graphic-look-in-comp-spiderman), [Sony Imageworks](https://www.imageworks.com/our-craft/feature-animation/movies/spider-man-spider-verse), [SIGGRAPH 2019 production session](https://history.siggraph.org/learning/swing-into-another-dimension-the-making-of-spider-man-into-the-spider-verse-by-dimian-beveridge-clair-grochola-and-hendricks/)).

### 1.6 Comic devices as generic techniques

- **Speed lines / motion lines**: plain parallel streaks trailing a fast body, used since the first Silver Age Flash story ([Part 9a: "Origin of the Silver Age Flash. Both speed lines and Craftint lines can be seen"](https://legionofandy.com/2021/04/06/ben-day-dots-part-9-1950s-to-1980s/)). Spider-Verse used drawn speed lines to replace motion blur and kill strobing ([fxguide](https://www.fxguide.com/fxfeatured/why-spider-verse-has-the-most-inventive-visuals-youll-see-this-year/)) — the same job they'll do here at 120 Hz.
- **Impact bursts**: jagged star polygons with heavy black outlines, white or yellow fill — the letterer draws the shape first and "adds emphasis and energy… more ink outside the borders to thicken them with a rough edge" ([Todd Klein on pen lettering](https://kleinletters.com/Blog/pen-lettering-for-comics/)).
- **Energy-dot "crackle" (generic)**: clusters of round black dots along an energy mass's edge, large dots near the source shrinking outward, with the *negative space between* reading as the energy ([Kirby Museum, "Evolution of Kirby Krackle"](https://kirbymuseum.org/blogs/simonandkirby/archives/3997); construction tutorials agree on size-gradient and contrast rules, e.g. [Hydra Comics](https://www.hydracomics.com/post/master-kirby-crackle-in-six-simple-steps)). Long standard across the industry ([TV Tropes on Kirby Dots](https://tvtropes.org/pmwiki/pmwiki.php/Main/KirbyDots)); Spider-Verse filled a battle volume with them via Houdini ([fxphd](https://www.fxphd.com/fxblog/spider-verse-at-siggraph/)). Ditko's own variant is lighter and more linear — star-like "sparkle" trails rather than solid blobs ([madegooddesigns on Ditko](https://madegooddesigns.com/steve-ditko/)) — which suits small phone sprites better.
- **Hand-lettered SFX**: uppercase, slightly uneven, drawn as shapes (outline the white counter-shape, add ink weight *outside*), never typeset-smooth ([Klein: pen lettering](https://kleinletters.com/Blog/pen-lettering-for-comics/), [Klein: outlined letters](https://kleinletters.com/Blog/more-about-pen-lettering/); history of SFX in [Klein's lettering history part 3](https://kleinletters.com/Blog/the-art-and-history-of-lettering-comics/)). SFX were the letterer's craft — "the sounds are in the mind of the reader" ([Klein interview](https://www.lospaziobianco.it/en/the-art-of-creating-and-filling-balloons-interview-with-todd-klein/)).

---

## 2. The Ditko look, and translating it to real-time 3D

Style only: no characters, costumes or panels; the *grammar* below is generic craft of the era that Ditko pushed to extremes.

### 2.1 The wiry, nervous, variable-weight line

Ditko's line is "thin, wiry and economical… figures slim and slightly awkward, with long limbs and angular joints, shadows placed in clean shapes rather than heavy rendering" ([madegooddesigns](https://madegooddesigns.com/steve-ditko/)); his Charlton-era inking added "a fine line… a layer of texture and fluidity" and "wispy" strokes ([Nick Caputo](https://nick-caputo.blogspot.com/2015/01/more-ghostly-tales-1969-1973.html)); contemporaries praised "intricate pen and ink cross-hatching" and alternation between a solid structural line and "a wispy line on streets and buildings" ([Caputo on Ditko at Charlton](https://nick-caputo.blogspot.com/2017/04/steve-ditko-at-charlton-1969-1971.html)). In practice: **silhouette weights swell and pinch; interior detail is a 1-px scratchy stroke; nothing is uniform**.

**3D translation.** Variable weight in a post-process edge pass comes free: scale line width with the depth discontinuity (thick where a prop backs sky, thin between adjacent facets) and perturb the threshold with low-frequency noise for a hand wobble — the same trick Roll It uses for "a line that… skips here and there the way a pen does" ([Zubin Khavarian, fragment-shader ink without an outline pass](https://zubin.dev/blog/outlines-without-an-outline-pass/); toon-RP ships noise amplitude on outline thickness for the same reason, [toon-rp wiki](https://github.com/Delt06/toon-rp/wiki/Inverted-Hull-Outline)). Spider-Verse found purely procedural rule-based line placement reads "procedural" and solved it with artist-drawn, ML-adjusted lines ([fxguide: ink lines](https://www.fxguide.com/fxfeatured/ink-lines-and-machine-learning/)) — our equivalent is to hand-author the few lines that matter (car panels, near-track prop facets) and let the depth pass draw the rest. **Off-kilter staging**: Ditko tilts horizons and staggers forms for unease ([TCJ on Ditko's abstraction](https://www.tcj.com/steve-ditkos-cartooning-abstraction-word-vs-picture-motion/)); in a fixed iso camera we get it from the terrain itself — off-axis dune ridges and leaning trees — plus a tiny deliberate camera roll on big jumps.

### 2.2 Heavy black spotting and feathered shadow boundaries

Ditko's 1960s Marvel work is full of large solid blacks; Warren's b/w magazines show the full range — "intricate pen and ink cross-hatching, to ink wash… velvety blacks" ([P. Craig Russell in the Village Voice roundup](https://www.villagevoice.com/steve-ditko-beyond-spider-man/)); Tom Wolfe's phrase for the era's mood, "the plunging purple Steve Ditko shadows of Dr. Strange" ([quoted in the same piece](https://www.villagevoice.com/steve-ditko-beyond-spider-man/)), tells us the colour shadows were often *violet*, not black. His earliest professional work even used Zipatone — sometimes "bold, even oversized, dots" for shading ([Paul Gravett](https://paulgravett.com/articles/article/steve_ditko)) — a licence for us to make dot texture slightly oversized where it's expressive.

**3D translation.** Two shadow idioms, both grid-legal: (1) **spotted shadow** — the deepest shade step of any surface can just *be* solid black (K plate) on the biggest shadow facets (dune slip faces, jump ramps, tree holes); (2) **stepped tint** — otherwise drop to the next-darker grid recipe, and *feather the boundary* with hatching keyed to the shade step (§4.6). Rule of thumb for readability: spot black on faces the car will fly past, hatch the ones it will drive over.

### 2.3 The otherdimensional vocabulary, used tastefully

Ditko's signature backgrounds go abstract: "floating platforms, concentric rings, doorways in empty space, and shapes that ignore gravity and the panel border… closer to surrealist painting than to superhero action" ([madegooddesigns](https://madegooddesigns.com/steve-ditko/)); "a dizzying array of liquid, angular, geometrical, and bizarre shapes, all drawn with a sense of humor" ([TCJ](https://www.tcj.com/steve-ditkos-cartooning-abstraction-word-vs-picture-motion/)); "swirling compositions… perfect for astral journeys into psychedelic realms" ([Village Voice](https://www.villagevoice.com/steve-ditko-beyond-spider-man/)). These motifs are generic visual grammar (concentric rings, vortices, floating slabs, banded skies), safe to use as long as no specific depicted realm or landmark is reproduced.

**3D translation — where each motif earns its place without wrecking readability:**

- **Sky bands** (forest + desert): 2–3 concentric arc bands of *adjacent grid tints* (B3→B2→paper, or peach R2Y2→paper at sunset) instead of a flat fill; bands are large, quiet, and never darker than B3 so the horizon stays readable. This is the one place a hard-edged "unnatural" sky is safe, because the car never overlaps it except at jump apex.
- **Fog bands** (distance cue, replacing real fog): the far 15% of the map steps to successively paler grid slots (dune YR2→Y2→paper) in concentric sweeps — reads as comic "faraway haze" and doubles as depth cueing.
- **Jump airtime**: a vortex of 2–3 thin concentric ink rings under the car at apex (screen-space overlay sprite, key-line weight, one rotation frame-set like stepped animation); on landing they collapse into the impact burst. Ditko used rings for passage between worlds; a rally jump is exactly a small passage between two worlds (ground → air → ground).
- **Occlusion circle**: the "x-ray" disc gets a heavy inked rim plus **one thin concentric echo ring** at ~1.3×R — the whole device becomes a Ditko portal rather than a generic vignette (detail in §5.5).
- **Minimap frame**: ring-cornered panel border (see §5.6).
- **Speed/impact FX**: airtime speed lines are straight; drift/impact bursts get 2–3 tiny "sparkle" stars at their tips (Ditko's lighter, linear variant of crackle — [madegooddesigns](https://madegooddesigns.com/steve-ditko/)); reserve solid energy-dot crackle for one moment only — the **checkpoint gate flash** — so it stays special.
- **Guardrails (tastefulness rules)**: never pattern the road surface or the 10 m corridor around it; rings only in sky/air/FX; max two ring systems on screen at once; ring lines are key-plate weight but never thicker than the car's own outline. Flat gameplay surfaces keep flat fills — that's what makes the surreal touches read as *background*, the same division Ditko himself used (his abstract panels never lost the figure).

### 2.4 Ditko-era colour as printed

His 1960s pages ran the standard 64 grid but leant on **saturated primaries plus the darker overprints: purples, magentas, sickly greens and burnt oranges** (the "plunging purple" quote above; the abstract-realm pages lived in B/R overprints). The palettes in §3 use the same grid slots: green worlds built from YB overprints with violet-blue shadow accents; amber deserts with plum-blue for the one cool object (the car).

---

## 3. Palettes from the 64-colour grid

**Model, flagged:** hexes below are computed as a Neugebauer-style area average in linear light — aged-newsprint paper `#F1E7C9` × process-ink transmittances (screen approximations cyan `#00AEEF`, magenta `#EC008C`, yellow `#FFF200`, black `#161310`) — with newsprint dot gain applied (nominal 25% → ~32% effective, 50% → ~60%, informed by the "printed darker than nominal" evidence in §1.2). **⚠️ these are calibration starting points, not measured ink values: no published measurement of 1960s comic inks on newsprint exists to my knowledge; tune on-device against a scanned silver-age page.** The CMY% column is the *nominal recipe* — the authentic, authorable part. Codes use the YRB notation of §1.1 (R = magenta, B = cyan).

**Shared (both biomes):** key plate/occlusion = K solid `#14100A`; road = **Y2R2B3** (C50 M25 Y25) `#9C9E90` — the classic triple-tint rosette grey (the same recipe as Thor's hammer, ["Mjölnir grey" Y2R2B3](https://legionofandy.com/2021/04/06/ben-day-dots-part-9-1950s-to-1980s/)); road shoulder = Y2R2B2 (C25 M25 Y25) `#C6AF93`; SFX burst fill = Y solid `#F1DB00` with K lettering; danger/impact accent = R solid `#DF006D`.

### 3.1 Evergreen forest — "Plunging Purple Evergreen"

| Role | Code | CMY% (C/M/Y) | Hex on newsprint |
|---|---|---|---|
| Sky top | B3 | 50/0/0 | `#A0BFC1` |
| Sky low / horizon | B2 | 25/0/0 | `#CBD3C5` |
| Terrain light (sunlit ground) | Y2B2 | 25/0/25 | `#CBD0A6` |
| Terrain mid (grass) | YB2 | 25/0/100 | `#CBC800` |
| Terrain shadow | B3Y | 50/0/100 | `#A0B500` |
| Foliage (trees, solid) | YB | 100/0/100 | `#009500` |
| Deep forest / sickly dark green | YRB2 | 100/25/100 | `#007D00` |
| Trunks / rocks | R3Y3 | 25/50/50 | `#C28763` |
| Road | Y2R2B3 | 50/25/25 | `#9C9E90` |
| Shoulder | Y2R2B2 | 25/25/25 | `#C6AF93` |
| Dust puffs | B2 tint + paper core | 25/0/0 | `#CBD3C5` on paper |
| Car livery | YR (solid red) | 0/100/100 | `#DF0000` |
| Car shadow side | RY + K spotting/hatch | 0/100/100 + K | `#DF0000` over `#14100A` |
| Occlusion circle | K solid + rim | K | `#14100A` |

Red on green/grey: the car is the only warm-red object in a green/teal/brown world — the highest-contrast pair the 64 grid can make (solid 200% ink vs a 25–50% tinted field), with a black keyline. Shadow steps never reuse the car's red, so it can't camouflage.

### 3.2 Desert dunes — "Violet Dusk Desert"

| Role | Code | CMY% (C/M/Y) | Hex on newsprint |
|---|---|---|---|
| Sky (day) | B2 | 25/0/0 | `#CBD3C5` |
| Sky sunset bands | R2Y2 → Y2 | 0/25/25 → 0/0/25 | `#EBBF96` → `#F1E3A9` |
| Dune light | Y | 0/0/100 | `#F1DB00` |
| Dune mid | YR2 | 0/25/100 | `#EBB900` |
| Dune shadow / slip faces | YR3 (+K spots) | 0/50/100 | `#E69100` |
| Rocks / canyon walls | YR3B2 | 25/50/100 | `#C28400` |
| Scrub / cacti (solid) | YB | 100/0/100 | `#009500` |
| Road / shoulder | as forest | 50/25/25 / 25/25/25 | `#9C9E90` / `#C6AF93` |
| Dust puffs | Y2R2 tint + paper core | 0/25/25 | `#EBBF96` on paper |
| Car livery | RB (solid purple-blue) | 100/100/0 | `#000066` |
| Car shadow side | RB + K spotting | 100/100/0 + K | `#000066` over `#14100A` |
| Occlusion circle | K solid + rim | K | `#14100A` |

Plum-blue on amber: RB solid is the classic comic "plunging purple" overprint (§2.4) and the only cool-dark object in a fully warm world. `#000066` may read too inky on OLED — bias the post-pass ink uniform toward C100/M50 (plum `#0084A7`-family) if on-device check says so; that's ink tuning, not a palette change.

**Cross-biome rules (carry the learned reads between maps):** the road is always the same rosette grey; the occlusion disc is always the same black spot; the car is always the single solid 200% object; tints always carry dots, solids never do. Skid marks: K at ~55% coverage strokes in both biomes (below road solid threshold, reads as ink, not shadow).

This palette is deliberately loud and saturated — flat 100% primaries and 200% overprints, no pastel slots — and nowhere near soft low-poly or riso-fluoro territory (see §6).

---

## 4. Real-time technique (WebGL2 / three.js at mobile cost)

### 4.1 Architecture: palette-index cel pass + one print post pass

Same fork the riso study faced (RGB-then-separate vs authored-ink-density, [risograph-style.md §3.1](risograph-style.md)), same answer: **author the recipes upstream, never separate an RGB image downstream.** For comics the cleanest form is a **palette-index cel pass**:

- Scene materials write, into the existing single RGBA8 target: **R = recipe index 0–63** (2 bits each: C, M, Y level ∈ {0,25,50,100}), **G = shade step 0–3** (from the existing 4-step toon `gradientMap` ramp in [materials.ts](../../src/render/materials.ts)), **B = key-spot flag** (1 = solid black: authored ink lines/spotting drawn as black geometry), A unused.
- The post pass turns (index, step) into effective per-ink coverage, drops the recipe one grid level per shade step (step 0 = full recipe; each darker step reduces each ink's coverage one level, exactly what a colourist did to model form — "very little modeling", [Rob Davis](https://www.hoboes.com/pub/Comics/Comics%20as%20a%20Career/Rob%20Davis/Colorists%20Part%201/)), then screens, misregisters, and multiplies onto procedural newsprint.

One scene pass, one post pass, no MRT, no texture files, and the scene pass gets *cheaper* than today's (it writes indices; lighting is already just the gradient-map ramp). The 64-entry recipe LUT is data in `src/core/types.ts` — this is the cross-module contract change to flag in the implementation brief (§4.10).

### 4.2 Flat colour, grid-quantised shadows, black spotting

Shadows are never a darker RGB — they are the **next grid slot** of the same hue family (halve the dominant ink's coverage), or, at the deepest step, the **key plate**: solid black spotting (§2.2) or a 50% K "negative-dot" pass is *not* period-legal for interiors (§1.1) — use the stepped tint or solid black instead; dot texture inside shadow faces comes from the CMY overprint rosettes, which is what real shadows looked like. The existing `toonGradient()` 4-step ramp maps to: {base, one-step-down, two-steps-down, K-spot-or-hatch} — the shadow end of the ramp gets a per-material switch (`spotShadow: true`) for faces the car flies past.

### 4.3 Ink outlines with varying weight — three options compared

| | Post edge-detect (current pipeline) | Inverted hull | Authored fragment ink |
|---|---|---|---|
| Draw calls | +0 (one full-screen quad, 5 depth taps/px) | ~×2 for every outlined prop (instancing keeps it finite) | +0 (attributes baked per geometry) |
| Width control | screen px; scale by depth gap | world units; uniform per pass | world units; per-edge |
| Catches | silhouettes + depth creases | silhouettes only; cracks on concave/boxes | exactly the edges you chose, incl. flush seams |
| Mobile fit | fixed cost at 130–190 k px — trivial ([perf doc §2, tier-1](mobile-performance-and-controls.md)) | doubles draw calls on InstancedMesh-heavy scenes ([toon-rp wiki](https://github.com/Delt06/toon-rp/wiki/Inverted-Hull-Outline): "cheap, suitable even for mobile", but per-pass layer masks and stencil add up) | a few ALU per fragment + 2 `vec3` attributes ([Khavarian](https://zubin.dev/blog/outlines-without-an-outline-pass/)) |
| Style ceiling | uniform-ish; needs help for wobble | reads "toon-shader default" ([fxguide: procedural rules look procedural](https://www.fxguide.com/fxfeatured/ink-lines-and-machine-learning/)) | hand-drawn wobble, skips, weight ramp — the Ditko feel |

**Recommendation: hybrid, no inverted hull.** Keep and extend the depth-tap edge in the post pass (2 px where the depth gap says silhouette, 1 px for creases, noise-warped threshold for wobble); bake barycentric+altitude edge attributes into hero geometry (the car, checkpoint gates, near-road props) exactly as [Roll It does](https://zubin.dev/blog/outlines-without-an-outline-pass/) — its low-poly-faceted requirement is already this repo's style rule, and world-unit width is right for a fixed ortho camera. Inverted hull adds a second draw per instanced prop type per tile and gives uniform-width lines — the "cheap comic filter" tell.

### 4.4 Ben-Day screens: world-anchored, positive/negative, classic angles

Carries over from [risograph-style.md §3.2–3.3](risograph-style.md) wholesale, with comic-accurate parameters:

- **Cell size 4 target px** (≥3 px is the floor for visible dots; 4 integer-upscales cleanly). At 633×293 this is "Lichtenstein enlargement" rather than literal 60 lpi — the remembered look, §1.2.
- **Angles**: cyan 105°, magenta 75°, yellow 0°, key 45° ([Inky Stories set](https://www.inkystories.com/blog/silver-age-printing-technique.html)); the 30° separations keep overprint rosettes stable ([Part 9a](https://legionofandy.com/2021/04/06/ben-day-dots-part-9-1950s-to-1980s/), [Zhou & Kolpatzik](https://doi.org/10.1117/1.2907206)).
- **Positive dots below 50% coverage, negative dots above**: `r = cell/√2 · √cov` ink dots for cov < 0.5; ink everywhere except white holes of `√(1−cov)` for cov > 0.5 ([Part 9b's positive/negative finding](https://legionofandy.com/2021/04/07/ben-day-dots-part-9b-1950s-and-60s-the-silver-age-of-comics-part-2/)). This is the cheap authenticity win nobody's "halftone shader" has.
- **World-anchored** via `uScroll` (camera pan in target px) — dots sit still on terrain while paper slides; **grain/mottle paper-anchored** ([risograph-style.md §3.3](risograph-style.md), originally [Freudenberg et al., Real-Time Halftoning, EGWR 2002](http://www.eecs.umich.edu/courses/eecs498-2/papers/freudenberg-rth-2002.pdf)).
- Smooth-step the dot edge ~1 px (Freudenberg's anti-crawl fix), +0.08 dot gain, and leave **solids unscreened** — 100% coverage bypasses the screen (real plates did; also the riso study's "don't screen everything" rule).
- Dots appear **only on tint slots (25/50)**; the read at driving speed stays flat because the palette slots themselves carry the value structure.

### 4.5 Misregistration

Per-plate static offsets of 1–2 target px, fixed per level, key plate and paper unshifted — identical discipline to [risograph-style.md §3.3](risograph-style.md), scale-justified in §1.5. Implementation: sample the cel buffer per plate at `vUv + uReg[plate]` (3 taps instead of 1 — negligible). Spider-Verse's bonus use — offset magnitude *scaled with distance from the car* as a defocus/depth cue ([fxguide](https://www.fxguide.com/fxfeatured/why-spider-verse-has-the-most-inventive-visuals-youll-see-this-year/)) — is a tasteful optional layer: +0.5 px per 15 m beyond the car, capped at 2.5 px, never on the road corridor.

### 4.6 Hatching and feathering cheaply

The canonical solution is Praun et al.'s **tonal art maps**: pre-drawn stroke images per tone level with a nesting property (strokes only *add* as tone darkens; coherence across levels and resolutions), blended 6-way at runtime ([Praun, Hoppe, Webb, Finkelstein, Real-Time Hatching, SIGGRAPH 2001](https://gfx.cs.princeton.edu/proj/hatching/hatching.pdf)); Fung & Veryovka extended TAMs to arbitrary pen-and-ink textures with importance-driven stroke distribution ([GI 2003](https://graphicsinterface.org/wp-content/uploads/gi2003-16.pdf)). At this frame budget, full TAMs (texture per material, lapped parametrisation) are overkill. **Procedural TAM-lite** in the post pass:

- Three nested stroke sets at the key plate: `H1` (single direction, sparse), `H2` (cross-hatch), `K` (solid) — each set's strokes are a superset of the lighter set's (the nesting property, by construction).
- Keyed to the shade step: step 1 → no hatch, step 2 → H1, step 3 → H2, spotted faces → K.
- **Feathering** (the Ditko tell, §2.1): strokes taper by modulating stroke alpha with a signed distance to the shade-step boundary — cheap approximation: `alpha *= smoothstep(0, w, s)` where `s` is the G-channel step field; strokes get shorter toward the light side. Brush wobble: perturb the hatch coordinates with the repo's `fbm` ([src/core/noise.ts](../../src/core/noise.ts)) — no `Math.random` anywhere, per repo rule.
- Hatching is **key-plate only and screen-space-constant-width**: it coexists with Ben-Day because they never mix — dots carry colour tints, hatching carries ink darks, exactly the division real comics used (colour via screens, darks via line work; [Part 9a](https://legionofandy.com/2021/04/06/ben-day-dots-part-9-1950s-to-1980s/)). Line-integral-convolution and stroke-based renderers stay rejected: per-frame cost and swim risk at 120 Hz.

### 4.7 Procedural newsprint, no texture files

Paper field `#F1E7C9` × (value-noise pulp mottle ~±6%, speckle ~±5% at 1 px, one family of stretched fbm "fibres" at 6:1), paper-anchored at `gl_FragCoord.xy` — the same construction as the riso study's paper ([risograph-style.md §3.4](risograph-style.md)), retinted to aged newsprint (§1.5's lignin-yellowed tone). Ink bleed is folded into the smooth-step edge width of dots and key lines (no blur pass — no glow, ever).

### 4.8 Resolution: keep the low-res target

The perf study's tier-1 lever is the ~270 px target ([perf doc §2](mobile-performance-and-controls.md)); the comic look does not need more: dots at 4 px cells read clearly, silhouette lines are 2 px, hatch strokes 1 px, all integer-upscale cleanly (`image-rendering: pixelated` stays). Raising `targetShort` to ~360 would roughly double pixels (~1.8× fill) for marginal line finesse — **not worth it; the chunkiness is period-authentic**. What must *not* be at low res: SFX lettering, HUD, minimap — those live on a 2D overlay canvas at device resolution (§5.3, §5.6), which is also how they dodge the pixel grid's lettering aliasing entirely.

### 4.9 Post-pass GLSL sketch

Extends `POST_FRAG` in [pixelPipeline.ts](../../src/render/pixelPipeline.ts) (replaces `uLevels` quantisation; the Bayer dither there goes away — keep Bayer only in the occluder `discard`):

```glsl
// tCel RGBA8: r = recipe index (c=bits0-1, m=bits2-3, y=bits4-5), g = shade step, b = key spot flag.
uniform sampler2D tCel, tDepth;
uniform vec2  uTexel, uScroll;        // uScroll = camera pan this frame, target px
uniform vec2  uReg[3];                // C,M,Y misregistration, target px, static per level
uniform float uCell;                 // 4.0
uniform float uDotGain;              // ~0.08
uniform float uInkW[3];             // ink purity scalers per plate (OLED tuning), default 1
uniform vec2  uFarReg;               // defocus-registered extra offset per distance unit

const float ANG[4] = float[4](1.8326, 1.3090, 0.0, 0.7854); // C105 M75 Y0 K45 deg->rad
const vec3  PAPER = vec3(0.846, 0.815, 0.680);             // #F1E7C9, linear
const vec3  INK[3] = vec3[3](vec3(0.0,0.42,0.90),          // cyan, linear transmittance
                             vec3(0.92,0.0,0.32),          // magenta
                             vec3(1.0,0.94,0.05));         // yellow

float vnoise(vec2 p) { /* 2-tap value noise, as in src/core/noise.ts fbm */ }
float fbm(vec2 p)    { /* repo's fbm */ }

// Ben-Day screen: positive dots < 50% coverage, negative holes above (Part 9b).
float benDay(vec2 fc, float cov) {
  if (cov <= 0.003) return 0.0;
  if (cov >= 0.997) return 1.0;
  vec2 p = (fc / uCell);
  vec2 f = fract(p) - 0.5;
  float r = (cov < 0.5) ? (0.7071 * sqrt(cov) * uCell)
                        : (0.7071 * sqrt(1.0 - cov) * uCell);
  float aa = 1.0 + uDotGain * uCell;
  float d = length(f) * uCell;
  float spot = 1.0 - smoothstep(r - aa, r + aa, d);
  return (cov < 0.5) ? spot : (1.0 - spot);
}

float plateCov(int lvl, float step) {          // drop one 25% level per shade step
  float c = float(lvl) * 0.25 - step * 0.25;
  return clamp(c, 0.0, 1.0);
}

void main() {
  vec2 fcPaper = gl_FragCoord.xy;
  vec2 fcWorld = fcPaper + uScroll;
  vec4 cel = texture2D(tCel, vUv);

  int lc = int(mod(cel.r * 255.0, 4.0));        // recipe bits
  int lm = int(mod(floor(cel.r * 63.75), 4.0));
  int ly = int(mod(floor(cel.r * 15.9375), 4.0));
  float step = cel.g;                            // 0..3 shade step

  // key plate: authored spot flag (unshifted) OR depth edge, weighted by gap + wobble
  float z  = viewZ(vUv);
  float zn = max(max(viewZ(vUv + vec2(uTexel.x,0.)), viewZ(vUv - vec2(uTexel.x,0.))),
                 max(viewZ(vUv + vec2(0.,uTexel.y)), viewZ(vUv - vec2(0.,uTexel.y))));
  float wob = 0.85 + 0.3 * fbm(fcWorld * 0.05);  // hand wobble, world-anchored
  float key = max(cel.b, step(0.55 * wob + z * 0.012, zn - z));

  // paper: pulp mottle + speckle, fixed to the sheet
  vec3 col = PAPER
    * (1.0 + (vnoise(fcPaper * 0.012) - 0.5) * 0.06)
    * (1.0 + (fbm(fcWorld * 0.003) - 0.5) * 0.02);
  col = mix(col, vec3(0.012, 0.010, 0.007), key);   // K solid

  // hatching on deep shade steps (procedural TAM-lite, key plate)
  float hatchDir = step(1.5, step) * (1.0 - benDay(fcWorld + 3.7, 0.999 - 0.0)); // placeholder see note
  // (implementation: nested 1-dir / cross-hatch stroke fields keyed to `step`,
  //  alpha tapered by the step-boundary distance; solid K at step 3 spotShadow)

  // three colour plates, each misregistered, each at its screen angle
  float far = smoothstep(15.0, 60.0, viewZ(vUv));
  for (int i = 0; i < 3; i++) {
    vec2 reg = uReg[i] + uFarReg * far;
    vec4 c = texture2D(tCel, vUv + reg * uTexel);
    int lvl = (i == 0) ? int(mod(c.r * 255.0, 4.0))
             : (i == 1) ? int(mod(floor(c.r * 63.75), 4.0))
                        : int(mod(floor(c.r * 15.9375), 4.0));
    float cov = plateCov(lvl, step + c.g * 0.0); // step re-read from shifted texel
    float a = benDay(fcWorld + reg, cov);
    col *= mix(vec3(1.0), mix(vec3(1.0), INK[i], uInkW[i]), a);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
```

(The hatch line above is deliberately marked placeholder: the nested stroke fields are ~15 lines of fbm-warped stripes; write them properly against `step` and the boundary field rather than compounding `benDay`. Shader-side the whole pass is ~40 ALU + 8 taps/pixel at ≈190 k px — same order as today's pass; **⚠️ validate with the on-device CPU-timing + real-finger protocol from the perf doc §1.3**, as no vendor benchmarks this exact shader.)

### 4.10 Material contract and the `src/core/types.ts` change

**Cross-module — flag in the brief.** The `Biome` interface's colour fields stop being sRGB numbers and become grid recipes + paper tone:

- `Biome.print = { paper: string-hex; roles: { [role]: { c: 0|25|50|100; m: …; y: … } } }` with roles `skyTop, skyLow, terrainLight, terrainMid, terrainShadow, foliage, foliageDeep, rocks, road, shoulder, dustTint, car, carShadow, occlusion`.
- `Biome.terrain.shade()` (already a callback) writes a **recipe id + step** instead of a `THREE.Color`; `Biome.sky/fog/sun/hemi` collapse (paper + tint bands replace sky/fog; lighting reduces to the ramp that sets the step).
- `toonMaterial({ palette: recipeId, spotShadow?: boolean })` replaces `color`; vertex colours become per-vertex recipe ids + step bias.
- `occlusionUniforms` (materials.ts) keep their shape; the survivor shading in the second `onBeforeCompile` patch changes from a grey multiply to **key-plate output** (§5.5).
- `PixelSettings` in pixelPipeline.ts: replace `levels` with `{ cell, dotGain, regC/regM/regY, inkPurity }`.

The occluder `discard` economics are unchanged — the perf doc's guidance stands ([perf doc §2, tier-2](mobile-performance-and-controls.md)).

### 4.11 Cost

Scene pass: cheaper than today (index writes, same geometry, same two passes total). Post pass: +3 texture taps and ~40 ALU/pixel over the current 6-tap outline — trivial at 130–190 k px. No new render targets, no new dependencies, no shadow maps (blob/key spot under the car). Everything else in [mobile-performance-and-controls.md](mobile-performance-and-controls.md) §2 (instancing, culling, GC, thermal) applies verbatim.

---

## 5. Gameplay readability and juice in comic terms

### 5.1 The car is the hero

Solid 200% livery (red in forest, plum-blue in desert) — **never screened**, heavy authored keyline with Ditko wobble (§4.3), black spotted under-shadow, one thin white "sparkle" tick at the highlight step if the silhouette needs more pop at dusk. It is the only solid-warm/solid-cool object in its biome, so it's tracked peripherally at speed with no UI help (cross-biome rules, [§3](#3-palettes-from-the-64-colour-grid)).

### 5.2 Elevation and jumps

Slope facets step grid slots (light/mid/shadow recipes of §3); **jump faces get K spotting** plus hatch feathering at their lip — "sudden black band = launch" (§2.2's rule). Airtime: 6–10 straight speed lines behind the car (screen-space overlay, key weight, staggered lengths), 2–3 thin concentric rings under the car at apex (§2.3). Speed lines double as the anti-strobe motion-blur replacement — the reason Spider-Verse drew them ([fxguide](https://www.fxguide.com/fxfeatured/why-spider-verse-has-the-most-inventive-visuals-youll-see-this-year/)).

### 5.3 Landing bursts and SFX lettering — when and how

- **When** (each fires at most once per event, ~300 ms life): drift-start → "SKREEE" + 3 curved speed ticks; landing (airtime > ~0.5 s) → "WHAM"/"THOOM" + jagged burst polygon + collapsing rings; big boost/top-speed reached → "VRRROOM" + straight speed ticks; checkpoint gate → "KA-CHUNK" + the one energy-dot crackle flash of the whole game (§2.3). Cooldown per word ~2 s so the screen never letter-collides.
- **How: canvas-baked sprites, not SDF.** Bake each word once into a 2D-canvas atlas (white fill, thick outside stroke, slight per-word rotation and uneven baseline — the construction Klein describes: outline the white counter-shape, "always add to the outside", [Klein](https://kleinletters.com/Blog/more-about-pen-lettering/)). Use an OFL-licensed hand-lettered display font as the base and jitter it per-word at bake time (never copy a specific title's logo letterforms). Draw to a **2D overlay canvas at device resolution**, positioned by projecting the event's world position — crisp at any dpr, zero GPU, zero deps. SDF via `troika-three-text` is the rejected alternative: a new dependency (repo rule: ask first), worker/CSP overhead ([troika docs](https://protectwise.github.io/troika/troika-three-text/)), and SDF's smooth vector edges read digital, not inked.

### 5.4 Dust and skids

- **Dust = Ben-Day puffs**: expanding circles filled with the biome's dust tint at 25% (positive dots visible inside), paper-coloured core, key-line rim that dissolves into dots at the edge — a Lichtenstein cloud, not a particle smoke. 6–10 pooled quads (perf doc's pooling rule).
- **Skids = brush strokes**: dark K strokes at ~55% coverage, tapered both ends, length jittered per stroke from the repo RNG, laid along the racing line. In ink terms: the car is "drawing" on the page — a rally car that leaves ink instead of rubber is the style's best joke.

### 5.5 The occlusion circle as a Ditko "x-ray vignette"

Restyle the existing dark-disc machinery ([materials.ts](../../src/render/materials.ts)): survivors inside the disc output **key ink at ~85% coverage** (near-solid black spot, the dithered edge is period-correct), a **solid 2 px rim**, plus **one thin echo ring at ~1.3×R** (§2.3). No colour plate contributes inside (colour suppressed → paper × K), so the disc is darker than any legal terrain tone and cannot be misread as shading; the car punches through in full solid livery — a spotlighted figure against a black void, which is precisely how Ditko staged his figures against voids ([TCJ on negative-space staging](https://www.tcj.com/steve-ditkos-cartooning-abstraction-word-vs-picture-motion/)).

### 5.6 Minimap as comic inset panel

2D overlay, not a 3D pass: rounded-corner panel filled Y solid `#F1DB00`, heavy black border (3–4 device px, slightly uneven), ring-corner ornaments (Ditko §2.3), faint Ben-Day dot texture in the ground tint, road as Y2R2B3 dark line from the `Track.sample` polyline (already in the contract, [types.ts](../../src/core/types.ts)), car as a red dot, checkpoints as small burst stars. Static except the car dot + a 20-frame rotation of the road highlight to fake "hand-redrawn every few frames" — stepped on twos, the Spider-Verse cadence ([Imageworks](https://www.imageworks.com/our-craft/feature-animation/movies/spider-man-spider-verse)).

### 5.7 HUD as caption boxes

Narration-caption styling: off-white/paper-yellow boxes, 2–3 px black border, uppercase hand lettering (same baked atlas font), slight rotation (−1.5°), drop-shadowed by a 1 px offset black plate (misregistration-style, not blur). Speed readout as a **burst balloon** that inflates at top speed. All padded with `env(safe-area-inset-*)` per [perf doc §3.4](mobile-performance-and-controls.md).

---

## 6. Pitfalls — what makes it wrong

**A "comic filter app", not comic print.** The tells, and the counters:

1. **RGB shading with dots on top.** If materials still emit smooth colour and the post pass adds halftone, you get a filtered photo. Colour must be authored as grid recipes (§4.1) — the separation happens before the shader, never after.
2. **Uniform line weight everywhere.** The single biggest "toon-shader default" tell ([fxguide](https://www.fxguide.com/fxfeatured/ink-lines-and-machine-learning/)). Weight must ramp with depth gap and wobble with noise (§4.3).
3. **White paper.** Newsprint is cream-yellow (§1.5); highlights are paper, never `#FFFFFF`.
4. **Animated, rainbow, or large misregistration.** CMY-split-lookalike RGB glitches are a VHS filter. Offsets are 1–2 px, static per level, CMY-only ([riso discipline](risograph-style.md)).
5. **Screen-space crawling dots.** The moment dots swim under a panning camera the print illusion dies; world-anchor them (§4.4).
6. **Screening the solids / hatching the tints.** Solids stay solid; only 25/50% slots carry dots; only deep shade steps carry hatch (§4.4–4.6). Also: never halftone lettering — SFX and HUD bypass the print pass.
7. **Symmetric dot grids at every coverage.** Positive dots below 50%, negative holes above — the cheap authenticity detail (§1.2).
8. **No black.** Fear of big solid K areas produces washed-out "comic-lite". Ditko needs his blacks (§2.2): every frame should carry at least the car keyline, the occlusion disc, jump faces, and panel borders of the HUD.

**Drifting back to art of rally (soft pastel low-poly).** The tells: multi-step pastel ramps, desaturated greens/ambers, thin uniform outlines, smooth ambient occlusion-ish corners, no ink texture. Counters: only 3 coverage levels per ink exist (§1.1) — no pastel slot survives that; keep ≥1 solid 200% object per frame; keep the key plate on every object silhouette; if a frame could pass as untextured toon, the post pass has failed.

**Drifting back to Absolute Drift-style zen minimalism** — the failure that killed the riso direction. The tells: clean monochrome paper, sparse fields with nothing on them, functional Swiss-style UI, "calm" whitespace, texture as an afterthought. The user's clarification is explicit: **loud, saturated, densely inked and textured — not clean, not minimal.** Counters, as hard rules: (a) every mid-tone slot on screen carries dots — if a visible area of terrain would render as a clean flat fill of a *tint*, it must show its screen; (b) deep-shade areas carry hatch or spotting, never smooth flat dark; (c) per-frame ink density floor: at default zoom, ≥60% of the visible frame shows some print artefact (dots, hatch, keyline, mottle) — measure once in a debug build; (d) the palette must never descend to greyscale-plus-one-accent: both biomes carry full saturated primaries and 200% overprints; (e) the HUD is diegetic comic furniture (caption boxes, bursts), never clean typography; (f) sound effects are gameplay, not garnish — driving a rally in a comic world *sounds like* "VRRROOM". If a screenshot looks like a tasteful minimalist poster, it's the wrong game.

**Overdoing Ditko.** Rings, vortices and banded skies are background seasoning with hard guardrails (§2.3): never on the road corridor, max two ring systems on screen, tints never darker than B3. If the track becomes hard to read against patterned sky, the sky bands step down to two quiet tints or plain B2. Psychedelia serves the racing line or it's cut.

---

## 7. Recommendations for this project

**Architecture (implementation brief scope; cross-module items flagged)**
- [ ] Palette-index rendering: scene RGBA8 = {r: recipe index 0–63 (CMY 2-bit levels), g: shade step 0–3, b: key-spot flag}; scene pass writes indices, no RGB. **Cross-module: `src/core/types.ts`** — `Biome` colour fields become grid recipes + paper tone (`print.roles`), `terrain.shade()` writes recipe ids (§4.10).
- [ ] Single post pass in `PixelPipeline`: paper field (procedural mottle/speckle/fibre, no textures) → key plate (depth-edge outline weighted by gap + fbm wobble, authored spot flag, hatch on deep steps) → three Ben-Day plates at C105°/M75°/Y0°, cell = 4 target px, positive dots < 50%, negative holes ≥ 50%, +0.08 dot gain, solids bypass.
- [ ] World-anchored screens via `uScroll`; paper artefacts paper-anchored; misregistration 1–2 px static per level, CMY only; optional distance-scaled defocus registration.
- [ ] Replace `uLevels` quantisation (delete Bayer from the post pass; keep Bayer only in the occluder `discard`).
- [ ] No inverted hull. Author hero ink lines via baked barycentric+altitude edge attributes on the car and gates ([Khavarian's approach](https://zubin.dev/blog/outlines-without-an-outline-pass/)); depth pass handles everything else.
- [ ] Occlusion: survivors → key ink 85% + solid 2 px rim + one thin echo ring at 1.3×R; suppress colour plates inside.

**Palettes (tune on-device against a scanned silver-age page before sign-off)**
- [ ] Forest "Plunging Purple Evergreen": paper `#F1E7C9`; sky B3/B2; ground Y2B2/YB2/B3Y; foliage YB, deep YRB2; trunks R3Y3; road Y2R2B3; car RY solid `#DF0000` + K spotting.
- [ ] Desert "Violet Dusk": sky B2 (+R2Y2 sunset bands); dunes Y/YR2/YR3 (+K spots on slip faces); rocks YR3B2; scrub YB; car RB solid `#000066` (OLED-tunable toward C100/M50); road/occlusion shared with forest.
- [ ] SFX bursts Y solid + K lettering; danger accent R solid; skids K 55% strokes; dust = tint Ben-Day puffs with paper cores.

**Readability & juice**
- [ ] Car: unscreened 200% livery, wobbled keyline, spotted under-shadow; never screened, never reused in terrain.
- [ ] Jumps: K-spotted launch faces + hatch lip; airtime speed lines + apex rings; landing burst + "WHAM"/"THOOM" with collapsing rings; drift "SKREEE"; boost "VRRROOM"; checkpoint crackle flash (the game's only one), 2 s word cooldowns.
- [ ] SFX/HUD/minimap on a 2D overlay canvas at device resolution: canvas-baked hand-lettered atlas (OFL font, outside-stroke construction), caption-box HUD with 1 px misregistration offset, burst-balloon speed readout, ring-cornered yellow inset minimap.
- [ ] Ditko guardrails: no ring/pattern motifs on the road corridor; max two ring systems per frame; sky bands never darker than B3.

**Validation**
- [ ] Screenshot parity in `docs/prototype/` per biome; ink-density debug readout ≥60% artefact coverage (§6 minimalism counter-test); squint test — the frame must read as flat colour panels, not gradients.
- [ ] On-device real-finger session at 120 Hz for dot crawl and lettering legibility (scripted touches don't bump refresh, [perf doc §1.3](mobile-performance-and-controls.md)); 20–30 min thermal soak before any fps claim.
