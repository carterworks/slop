---
name: map-frame-check
description: Render an isometric map frame or timelapse video and visually inspect it. Use after editing tools/map.mjs, src/run-map.ts, or the map wiring in nix/minecraft-fabric.nix; when a frame is blank, black, misplaced, or missing players; or before claiming a map, stats or recording change works.
---

# Map frame check

Assertions cannot see a blank image. Render it, then look at it.

## Fixture without a real world

`pnpm test:recording` rebuilds a synthetic anvil world in `/tmp/opencode/map-test`:

- `/tmp/opencode/map-test/snapshot` — a data dir (`world/` + `usercache.json`)
- `/tmp/opencode/map-test/server/.zfs/snapshot/mc-*` — snapshot dirs for the
  newest-snapshot lookup
- `/tmp/opencode/map-test/frames` — already-rendered frames plus `.bounds.json`

Reuse them for manual renders; they are cheap to regenerate.

## Render

```console
$ node tools/map.mjs frame --snapshot /tmp/opencode/map-test/snapshot --out /tmp/opencode/frames --name demo --width 960
$ node tools/map.mjs video --frames /tmp/opencode/frames --out /tmp/opencode/map.mp4
$ node tools/map.mjs help   # current flags; card/compose were added for video
```

Then open the PNG (image viewer, or the read tool) and check: block colours,
shaded cube faces, translucent water and glass, every player marked and named,
a hollow ring for a player hidden behind blocks, day/night light level, the HUD,
and that the ball holds every player inside 70% of its radius. A PNG that exists
but is black or empty passes every file assertion and still fails the run.

## Data rules

- `level.dat` and `playerdata/*.dat` are gzip; region `.mca` chunk payloads are
  zlib. The renderer only decompresses on the gzip magic, so a fixture written
  without gzip fails with `unsupported NBT tag` or absurd coordinates such as
  `1.27e-313`.
- NBT list entries are payload-only — no tag type or name per element. Named
  entries inside a list produce decoder garbage.
- Pixel coordinates must be integers; float coordinates silently draw nothing
  (`Math.round` in `clampPixel`). A marker or label can also cover the pixel
  you are probing.
- Auto-fit centres the ball on the first online bots, not the level spawn, so a
  known player is not at the image centre. Assert against the exported
  `ballVoxels` instead of guessing pixel positions.
- `.bounds.json` persists the centre, diameter and camera angle across frames;
  the tween takes each bot's `hidden` flag from the interval's starting frame
  JSON. Delete the directory when testing a fresh start.
- Keep the renderer dependency-free (node + ffmpeg) — the NixOS module runs it
  from the store with no build step.

## Before claiming done

```console
$ pnpm check && pnpm test:recording
```

Then render a frame and look at it. If a run produced the map, print the path
exactly once as `map: <path>`, on success and on failure paths alike, and never
fail the run because rendering failed.
