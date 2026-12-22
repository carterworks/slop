import type { Biome } from '../../core/types';
import { ALPINE_TRACK } from './alpine';
import { ALPINE_PRINT } from './alpinePrint';
import { buildAlpineProps } from './alpineProps';
import { alpineShade } from './alpineShade';
import { alpineBaseHeight } from './alpineTerrain';

/**
 * The alpine assembly lives apart from `alpine.ts` because the prop builder imports the
 * track and print table from those modules; exporting the Biome here keeps the graph a
 * DAG. `parSeconds` is the measured line for the six-run `autoLap` matrix, not just
 * `lapSim`'s `@human` bot.
 *
 * Live matrix (844×390, SwiftShader, `__rally.autoLap(style, {delay})` on `?map=alpine`,
 * chevrons set back in the open run-off windows):
 *
 *   drifty 83.93 / 83.73   clean 85.46 / 85.22   flat 88.43 / 88.33
 *
 * 85.24 is the only band that works and it is only 0.06 s wide: drifty needs gold
 * (83.96, so par >= 85.21) and flat needs silver + 0.5 s (88.30, so par <= 85.27).
 * The par sits mid-window at 0.03 s on both ends, and the flat lines are bronze by
 * 0.03–0.13 s. `lapSim`'s `@human` lines (83.54 / 85.43 / 89.79) land the same way.
 */
export const alpine: Biome = {
  id: 'alpine',
  name: 'Alpine Pass',
  track: ALPINE_TRACK,
  parSeconds: 85.24,
  seed: 0xa1b1e5,
  sky: { top: 0xc9971f, bottom: 0xf0d9a0 },
  fog: { color: 0xc6cfd2, near: 50, far: 165 },
  sun: { direction: [-0.62, 0.62, 0.48], color: 0xffd27a, intensity: 1.6 },
  hemi: { sky: 0xf2d9a8, ground: 0x4a5a72, intensity: 0.65 },
  terrain: { baseHeight: alpineBaseHeight, shade: alpineShade },
  print: ALPINE_PRINT,
  buildProps: buildAlpineProps,
};
