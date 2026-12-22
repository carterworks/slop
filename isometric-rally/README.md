# Isometric Rally

Pixel-art rally game prototype: Three.js, fixed 2:1 dimetric orthographic camera, a
low-res scene printed as a 1960s comic page (Ben-Day dots, CMY newsprint, heavy key
line) and upscaled with `image-rendering: pixelated`. Played fullscreen on a phone in
either orientation. An autopilot drives the car — there is no player input yet.

Two maps: `forest` (Evergreen Forest) and `desert` (Desert Dunes).

## Run it

```bash
pnpm i
pnpm dev
```

Open <http://localhost:5280> on the desktop. For a phone on the same network, open the
`Network:` URL that Vite prints (e.g. `http://192.168.x.x:5280`), hold it in either
orientation, and tap **Full** on Android. Add it to the home screen for the edge-to-edge PWA
path (iOS has no element fullscreen, so the button is hidden there and the manifest's
display mode does the work).

Append `?map=desert` to start on the desert; the in-game map buttons also switch and
keep the URL in sync.

## Controls (debug panel)

| Button | What it does |
| --- | --- |
| **Evergreen Forest / Desert Dunes** | Switch map (rebuilds the world; URL updates) |
| **Full** | Request fullscreen and lock the orientation you are already holding (hidden where unsupported, e.g. iPhone) |
| **Debug** | Show/hide the buttons below |
| **Shadows** | Real-time shadow map on/off; off prints an ink contact spot under the car. Default: on for mouse/trackpad, off for touch devices |
| **Occlusion** | Dither cut-out and inked x-ray disc through props that hide the car |
| **Ink / Screens / Hatch / Registration** | Key plate, Ben-Day screens, pen hatching and the static CMY plate slip |
| **Pause** | Freeze the simulation (rendering continues) |
| **Px 200 / 270 / 360** | Scene (cel) target short side; the integer upscale follows |
| **Dots fine / medium / coarse** | Requested Ben-Day dot pitch: 3 / 4 / 5 CSS px. The button shows the pitch that actually prints, which a low print cap can coarsen |
| **Print auto / ≤×1 / ≤×2 / ≤×3** | Print pixels per scene pixel. *auto*: desktop uncapped; Android starts at ×1, iOS at ×2, and frame timing promotes ×1 → ×2 or demotes on sustained jank. A fixed choice overrides that |
| **Zoom 24 / 30 / 38** | Camera view short side in metres |
| **Bench** | Renders frames uncapped with a GPU sync each frame and shows avg/p95 |

The HUD readout separates the **present cadence** (median rAF interval, labelled
`vsync-capped` when it is pinned to a common refresh) from **CPU frame time and
headroom**, plus a `jank` percentage, the live draw-call/triangle counts and the
effective print scale and dot pitch (also on the compact phone line). GPU timing
is `n/a` on phones (no `EXT_disjoint_timer_query_webgl2`); it appears when a desktop
driver exposes it.

Portrait and landscape are both supported, with no rotate overlay: the scale is keyed to
the short side, so a car is the same size on screen either way, and fullscreen locks
whichever orientation the phone is in when you tap **Full**.

## Automation hook

`window.__rally` exposes `runBench(frames?, startS?)`, `switchMap('forest'|'desert')`,
`pipeline` (incl. `setDotPitch(cssPx)`, `setMaxPrintScale(n)`), `iso`, `renderer`, `perf`,
`step(dt)`, `setPaused(bool)`, `setShadows(bool)`, `setPrintCap(0|1|2|3)` (0 = auto),
`sfx(word, strength?)` and `session`
(for posing the car in screenshots).

## Checks

```bash
pnpm typecheck
pnpm test
pnpm build
```

Screenshots and benchmark numbers: [docs/prototype/README.md](docs/prototype/README.md).
Mobile performance research: [docs/research/mobile-performance-and-controls.md](docs/research/mobile-performance-and-controls.md).
