import type { Biome, BiomePropContext } from '../core/types';
import { mulberry32 } from '../core/rng';
import { createTrack } from '../track/track';
import { createGround, type Ground } from '../track/ground';
import { createTerrainHeightAt } from '../track/terrainMesh';
import { createColliderSink, type ColliderSink } from './colliders';

const sinks = new WeakMap<BiomePropContext, ColliderSink>();

/**
 * The single prop context the game and the prop tests both build from. It matches
 * `buildWorld` exactly: the world seed offset, the wide scatter bounds and the height
 * of the drawn terrain rather than the analytic field behind it.
 */
export function propContext(
  biome: Biome,
  track = createTrack(biome.track),
  ground: Ground = createGround(biome.terrain, track),
): BiomePropContext {
  const ctx: BiomePropContext = {
    track,
    heightAt: createTerrainHeightAt(ground, track),
    rng: mulberry32(biome.seed ^ 0x9e3779b9),
    bounds: track.bounds(110),
  };
  sinks.set(ctx, createColliderSink());
  return ctx;
}

/** The colliders this context has collected while placing props. */
export function colliderSink(ctx: BiomePropContext): ColliderSink | null {
  return sinks.get(ctx) ?? null;
}
