import * as THREE from 'three';
import type { BiomePropContext, TrackControlPoint } from '../../core/types';
import { resolveJumps, type JumpSpec } from '../../track/jumps';
import { createChunkedInstances, propMatrix, vergeOffset } from '../scatter';
import { createColliderInstances, type ColliderSpec } from '../colliders';
import { colliderSink } from '../propContext';
import { jumpBoardGeometry, spectatorGeometry, type FurniturePalette } from './rallyFurniture';

/**
 * Marker boards 40 m before each jump and a spectator cluster beside the landing, so a
 * jump is announced before the car reaches it and the landing reads as a place.
 */
export function buildJumpFurniture(
  ctx: BiomePropContext,
  specs: JumpSpec[],
  points: TrackControlPoint[],
  palette: FurniturePalette,
  rng: () => number,
  material: THREE.Material,
): THREE.Object3D {
  const group = new THREE.Group();
  group.name = 'jump-furniture';
  const sites = resolveJumps(ctx.track, specs, points);
  if (!sites.length) return group;

  const boards: THREE.Matrix4[] = [];
  const boardSpecs: (ColliderSpec | null)[] = [];
  const crowd: THREE.Matrix4[][] = [[], [], [], []];
  const spectators = [0, 1, 2, 3].map((variant) => spectatorGeometry(palette, rng, variant));

  for (const site of sites) {
    const approach = ctx.track.sample(site.s - 40);
    for (const side of [-1, 1]) {
      const lateral = side * vergeOffset(approach.width, 0.62);
      const x = approach.pos.x + approach.right.x * lateral;
      const z = approach.pos.z + approach.right.z * lateral;
      const yaw = Math.atan2(-approach.tangent.x, -approach.tangent.z);
      const y = ctx.heightAt(x, z) - 0.05;
      boards.push(propMatrix(x, y, z, yaw, 1));
      boardSpecs.push({ x, z, r: 0.6, kind: 'smash', y, height: 1 });
    }

    const landing = ctx.track.sample(site.s + 34);
    const side = landing.right.x + landing.right.z >= 0 ? 1 : -1;
    for (let i = 0; i < 14; i++) {
      const frame = ctx.track.sample(site.s + 24 + rng() * 28);
      const back = side * (frame.width / 2 + 2.6 + rng() * 3.4);
      let x = frame.pos.x + frame.right.x * back + frame.tangent.x * (rng() - 0.5) * 5;
      let z = frame.pos.z + frame.right.z * back + frame.tangent.z * (rng() - 0.5) * 5;
      // The landing can curve: re-check each spot against the road and push it out
      // along the radial from its own nearest centreline point (the sign of `lateral`
      // lives in a different frame than `frame.right`). Re-query after pushing because
      // the nearest point moves on a bend.
      const clearanceAt = (px: number, pz: number): number => {
        const q = ctx.track.nearest(px, pz);
        return q.dist - q.width / 2;
      };
      let clearance = clearanceAt(x, z);
      for (let attempt = 0; attempt < 3 && clearance < 2.2; attempt++) {
        const nearest = ctx.track.nearest(x, z);
        const centre = ctx.track.sample(nearest.s).pos;
        const dx = x - centre.x;
        const dz = z - centre.z;
        const len = Math.hypot(dx, dz);
        const push = 2.2 - clearance;
        if (len > 1e-6) {
          x += (dx / len) * push;
          z += (dz / len) * push;
        } else {
          x += frame.right.x * push;
          z += frame.right.z * push;
        }
        clearance = clearanceAt(x, z);
      }
      const facing = Math.atan2(-side * frame.right.x, -side * frame.right.z);
      crowd[i % 4]!.push(propMatrix(x, ctx.heightAt(x, z) - 0.02, z, facing, 0.95 + rng() * 0.15));
    }
  }

  group.add(
    createColliderInstances(colliderSink(ctx), jumpBoardGeometry(palette), material, boards, boardSpecs, 64, {
      label: 'jump-board',
      castShadow: true,
    }),
  );
  crowd.forEach((matrices, variant) => {
    if (!matrices.length) return;
    group.add(
      createChunkedInstances(spectators[variant]!, material, matrices, 96, {
        label: `jump-crowd-${variant}`,
      }),
    );
  });
  return group;
}
