import { createNoise2D, fbm, type Noise2D } from '../../core/noise';
import type { PrintRoleName, TerrainShade, TerrainShadeInput } from '../../core/types';
import { roleRecipe } from '../../render/recipes';
import { createLatticeField } from '../baseField';
import { ALPINE_PRINT } from './alpinePrint';
import { alpineBaseHeight } from './alpineTerrain';

/** Independent of the height field's seed: the patch cover is authored here. */
const SEED = 0x5a1e9;

const noise: Noise2D = createNoise2D(SEED);

const recipe = (role: PrintRoleName): number => roleRecipe(ALPINE_PRINT, role);

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * The alpine sun's azimuth in world XZ (alpineBiome.sun.direction), normalised. Glint
 * only catches faces tilted toward it: on the turned-away side it is snow, not gold.
 */
const SUN_X = -0.62;
const SUN_Z = 0.48;
const SUN_XZ = Math.hypot(SUN_X, SUN_Z);

/**
 * Crest probe: the gold sits on convex shelves, so the point has to stand a little
 * above the mean of four probes around it. Six metres keeps the test on the relief's
 * own shape rather than the 4 m grid's vertex noise.
 */
const CREST_RADIUS = 6;
/** Metres a point must stand above its four-neighbour mean to count as near a crest. */
const CREST_LIFT = 0.05;
/** Horizontal sun-facing term (normal · sun azimuth) below which no glint can sit. */
const FACING_MIN = 0;
/** The glint field threshold; with the crest and sun-facing gates it covers ~10% of the cover. */
const GLINT_MIN = -0.3;
/**
 * Drift bands: above the mid line is the wind-scoured blue, below the slab line the
 * deepest scour. The mid band is deliberately wide: shrinking the lavender slabs
 * hands their area to plain lit snow, which alone then crosses the 35%-of-frame
 * rule, so the slack has to live in the C50 band (A1, round 8).
 */
const DRIFT_MID = 0;
/**
 * Deepest drift only. At -0.42 the slab field still covered 11.6% of the pass frame;
 * -0.50 keeps it at or under 10% in every measured pose, so lavender stays an accent
 * rather than a field (round 8 A1).
 */
const DRIFT_SLAB = -0.5;

/** How far a point sits above the mean of its four neighbours, in metres. */
function crestLift(x: number, z: number, height: number): number {
  return (
    height -
    (alpineBaseHeight(x + CREST_RADIUS, z) +
      alpineBaseHeight(x - CREST_RADIUS, z) +
      alpineBaseHeight(x, z + CREST_RADIUS) +
      alpineBaseHeight(x, z - CREST_RADIUS)) /
      4
  );
}

/**
 * Patch fields, all band-limited well above the 4-8 m terrain grid so a patch reads
 * as one field of colour rather than vertex confetti. Glint is the shortest-lived
 * (the sparkle), drift the broadest (the wind-carved cover).
 */
const glintField = createLatticeField(2, (x, z) => fbm(noise, x * 0.055 + 19.3, z * 0.055 - 41.7, 2));
const driftField = createLatticeField(8, (x, z) => fbm(noise, x * 0.012 - 27.4, z * 0.012 + 5.6, 2));
const screeField = createLatticeField(6, (x, z) => fbm(noise, x * 0.028 + 44.1, z * 0.028 + 12.8, 2));
const cragField = createLatticeField(4, (x, z) => fbm(noise, x * 0.045 - 9.7, z * 0.045 + 33.2, 2));

/**
 * Terrain writes a family base only; the material's shade ladder does the modelling.
 * Snow is the ground cover everywhere, split so no single recipe can own the frame:
 * plain snow (C25), the broad C50 wind-scour cover, warm glint patches (Y25) on sunny
 * crests and the C50 M25 slabs, which sit only on the deepest scour — an accent of a
 * few small lavender patches, never a field. Scree is a cold gravel shoulder plus
 * broad fields, and rock only appears on genuinely steep faces or crag outcrops —
 * never on a broad slope, because a whole hillside in the rock ladder is the
 * dark-patch look we rejected.
 *
 * Every branch starts on its lit rung (the calmest recipe in the family), and every
 * ladder moves at most one ink level per step, so a slope can never print as a slab.
 */
export function alpineShade(input: TerrainShadeInput, out: TerrainShade): TerrainShade {
  out.bias = 0;

  // A wall holds no snow. Use the crag field to let narrow rock ribs reach a little
  // further down the slope than the pure angle threshold, the way a ridge line does.
  const crag = cragField(input.x, input.z);
  if (input.slope > 0.3 || (input.slope > 0.12 && crag > 0.14)) {
    out.recipe = recipe('rockLit');
    return out;
  }

  // Scree: the gravel shoulder at the road edge, plus wind-scoured fields that break
  // the snow cover away from the carriageway.
  const verge = 1 - clamp01((input.roadEdgeDist - 0.4) / 3.2);
  if (verge > 0.5 || screeField(input.x, input.z) > 0.4) {
    out.recipe = recipe('dirtLit');
    return out;
  }

  if (glintField(input.x, input.z) > GLINT_MIN) {
    const facing = (input.normal.x * SUN_X + input.normal.z * SUN_Z) / SUN_XZ;
    // Gold sits only where the light catches a crest: sparser than a broad pale field,
    // which is what read as desert sand.
    if (facing > FACING_MIN && crestLift(input.x, input.z, input.height) > CREST_LIFT) {
      out.recipe = recipe('snowGlint');
      return out;
    }
  }

  // Blue C-dot snow owns the frame, split three ways: plain cover, the wind-scoured
  // mid band and the pale lavender slabs. The slabs are lit ground, so they get their
  // own one-ink tint rather than the away face, and only where the scour is deepest.
  const drift = driftField(input.x, input.z);
  out.recipe =
    drift > DRIFT_MID
      ? recipe('snowMid')
      : drift < DRIFT_SLAB
        ? recipe('snowSlab')
        : recipe('snowLit');
  return out;
}
