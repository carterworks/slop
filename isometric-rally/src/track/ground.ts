import * as THREE from 'three';
import type { Biome, Track, TrackQuery, TrackSample } from '../core/types';

export interface GroundSample extends TrackQuery {
  height: number;
}

export interface Ground {
  heightAt(x: number, z: number): number;
  /** Natural terrain with no road carve. Exact wherever the ground is far from the road. */
  baseHeightAt(x: number, z: number): number;
  roadEdgeDist(x: number, z: number): number;
  /**
   * Height and road edge distance from a single nearest-point query. The terrain
   * mesher needs both per vertex; calling `heightAt` and `roadEdgeDist` separately did
   * the nearest lookup twice.
   */
  sampleInto(x: number, z: number, out: GroundSample): GroundSample;
}

const SHOULDER = 1.5;
/**
 * The terrain mesh samples a world-aligned 2 m lattice (`terrainMesh.ts` FINE_DIV), and
 * one triangle corner can sit 2√2 m from another. Hold the carve flat across that whole
 * reach past the shoulder ribbon (1.6 m in `roadMesh.ts`): every lattice vertex of a
 * triangle that touches the ribbon is then at road level, so a triangle can never bridge
 * a berm or a cut bank above the ribbon and print there as a sawtooth.
 */
const PAD = 3;
const FLAT = SHOULDER + PAD;
/** The carve still ends 16 m past the edge. */
const BLEND = 11.5;
const ROAD_DROP = 0.12;
const BERM = 0.7;
const BERM_BAND = FLAT + 3.5;

function smoothstep01(t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
}

export function createGround(terrain: Biome['terrain'], track: Track): Ground {
  /** Reused for the berm's curvature read; sampleInto writes it in place. */
  const curvatureSample: TrackSample = {
    s: 0,
    pos: new THREE.Vector3(),
    tangent: new THREE.Vector3(),
    right: new THREE.Vector3(),
    width: 0,
    curvature: 0,
  };
  const heightFromQuery = (q: TrackQuery, x: number, z: number): number => {
    const edge = q.dist - q.width / 2;
    if (edge <= FLAT) return q.roadY - ROAD_DROP;

    const base = terrain.baseHeight(x, z);
    const blend = smoothstep01((edge - FLAT) / BLEND);
    if (blend >= 1) return base;

    const road = q.roadY - ROAD_DROP;
    let height = road + (base - road) * blend;

    if (edge < BERM_BAND) {
      const k = track.sampleInto(q.s, curvatureSample).curvature;
      // Outside of a corner is the side opposite the turn; positive curvature turns left.
      if (Math.abs(k) > 1 / 40 && q.lateral * k > 0) {
        const strength = Math.min(1, (Math.abs(k) - 1 / 40) / (1 / 40));
        const band =
          smoothstep01((edge - FLAT) / 1.5) * (1 - smoothstep01((edge - FLAT - 2.5) / 1));
        height += BERM * strength * band * (1 - blend);
      }
    }
    return height;
  };

  const scratch: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };

  return {
    heightAt(x: number, z: number): number {
      return heightFromQuery(track.nearestInto(x, z, scratch), x, z);
    },
    baseHeightAt(x: number, z: number): number {
      return terrain.baseHeight(x, z);
    },
    roadEdgeDist(x: number, z: number): number {
      const q = track.nearestInto(x, z, scratch);
      return q.dist - q.width / 2;
    },
    sampleInto(x: number, z: number, out: GroundSample): GroundSample {
      const q = track.nearestInto(x, z, scratch);
      out.s = q.s;
      out.dist = q.dist;
      out.lateral = q.lateral;
      out.roadY = q.roadY;
      out.width = q.width;
      out.height = heightFromQuery(q, x, z);
      return out;
    },
  };
}
