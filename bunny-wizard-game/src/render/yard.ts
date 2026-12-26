import * as THREE from 'three';
import { noise2, rng } from '../core/math';
import { CRAG_TOP } from '../world/land';
import { tube, type Rgb } from './kit';
import { loadProp, strew } from './props';
import { Masonry, stand } from './stone';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const G = CRAG_TOP;

/** What lies about outside the door. Nothing here is solid, so all of it is low or hard against the wall. */
export function layYard(stone: THREE.Material, wood: THREE.Material, metal: THREE.Material) {
  const group = new THREE.Group();
  const r = rng(55);
  const stones = new Masonry();
  const timbers = new Masonry();
  const bits = new Masonry();
  let seed = 3000;

  // Stepping stones wander from the door towards the lane.
  for (let i = 0; i < 11; i++) {
    const z = 4.75 + i * 0.72;
    const x = Math.sin(i * 0.55) * 0.42 + i * 0.045 + (r() - 0.5) * 0.2;
    stones.block(stand(x, G - 0.035 + r() * 0.012, z, r() * 3, (r() - 0.5) * 0.05, (r() - 0.5) * 0.05), 0.62 + r() * 0.3, 0.14, 0.5 + r() * 0.2, { seed: seed++, round: 0.06, chips: 14, rough: 0.02, tint: 1.05, age: -0.25 });
  }
  // A dry wall round the edge of the crag, down in places, with its fallen stones in the grass.
  for (const [from, to] of [[1.5, 2.62], [3.4, 4.15], [4.42, 5.72]]) {
    for (let course = 0; course < 3; course++) for (let a = from + course * 0.02; a < to;) {
      const w = 0.3 + r() * 0.38;
      const h = [0.24, 0.2, 0.13][course];
      const height = noise2(a * 3.1, 2, 12) + Math.min(0.5, Math.min(a - from, to - a) * 3) - 0.1;
      const R = 11.9 + noise2(a * 2, 5, 6) * 0.5;
      const m = (out: number, y: number, tilt: number) => stand(Math.sin(a) * (R + out), G + y, Math.cos(a) * (R + out), a + (r() - 0.5) * 0.16, tilt, (r() - 0.5) * 0.09);
      if (height > course * 0.3 - 0.25) for (const out of course < 2 ? [-0.13, 0.13] : [0]) stones.block(m(out, [0.08, 0.29, 0.45][course], (r() - 0.5) * 0.12), w, h, course < 2 ? 0.27 : 0.5, { seed: seed++, round: 0.045, chips: 10, rough: 0.025 });
      else if (r() < 0.5) stones.block(m((r() - 0.5) * 1.8, 0.03, r() * 2), w * 0.8, h, 0.24, { seed: seed++, round: 0.05, chips: 12, rough: 0.03 });
      a += w / R + 0.002;
    }
  }

  // Split logs under the eaves, stacked bark down, against the east wall.
  const END: Rgb = [0.36, 0.27, 0.17];
  const SKIN: Rgb = [0.12, 0.1, 0.085];
  for (let row = 0; row < 7; row++) for (let i = 0; i < 9 - (row > 4 ? (row - 4) * 2 : 0); i++) {
    const a = 0.63 + i * 0.047 + (row % 2) * 0.022 + (r() - 0.5) * 0.008;
    const rad = 0.07 + r() * 0.028;
    const m = stand(Math.sin(a) * 3.98, G + 0.09 + row * 0.142 + (r() - 0.5) * 0.012, Math.cos(a) * 3.98, a, (r() - 0.5) * 0.05, r() * 6.3);
    const long = 0.42 + r() * 0.08;
    const half = r() < 0.45;
    const g = new THREE.CylinderGeometry(rad, rad * 0.95, long, 11, 1, true, 0, half ? Math.PI : Math.PI * 2).rotateX(Math.PI / 2);
    timbers.add(g, SKIN.map((c) => c * (0.8 + r() * 0.6)) as unknown as Rgb, m);
    const tone = END.map((c) => c * (0.6 + r() * 0.6)) as unknown as Rgb;
    timbers.add(new THREE.CircleGeometry(rad, 11, half ? Math.PI / 2 : 0, half ? Math.PI : Math.PI * 2).scale(1, 1, 1), tone, m.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, long / 2)));
    if (half) timbers.add(new THREE.PlaneGeometry(long, rad * 2).rotateY(Math.PI / 2).rotateZ(Math.PI).translate(0, 0, 0), tone, m);
  }
  // The chopping block, some kindling round it.
  const block = V(3.35, G, 4.2);
  timbers.add(new THREE.CylinderGeometry(0.24, 0.27, 0.42, 20, 1, true), SKIN, stand(block.x, G + 0.2, block.z));
  timbers.add(new THREE.CircleGeometry(0.24, 20).rotateX(-Math.PI / 2), END, stand(block.x, G + 0.411, block.z));
  for (let i = 0; i < 16; i++) {
    const [a, d] = [r() * 6.3, 0.35 + r() * 0.6];
    timbers.block(stand(block.x + Math.sin(a) * d, G + 0.03, block.z + Math.cos(a) * d, r() * 3, 0, r()), 0.05 + r() * 0.05, 0.035, 0.18 + r() * 0.2, { seed: seed++, round: 0.006, chips: 3, grain: 2, color: END });
  }
  // A walking staff and a rake, left by the door.
  for (const [a, lean, long] of [[0.5, 0.12, 1.5], [0.535, -0.1, 1.72]]) timbers.add(tube([V(Math.sin(a) * 3.85, G + 0.02, Math.cos(a) * 3.85), V(Math.sin(a + lean * 0.2) * 3.7, G + long * 0.55, Math.cos(a + lean * 0.2) * 3.7), V(Math.sin(a + lean * 0.4) * 3.62, G + long, Math.cos(a + lean * 0.4) * 3.62)], 0.022, 0.017, 7, 6, [0.2, 0.5]), [0.24, 0.18, 0.12]);
  bits.add(new THREE.TorusGeometry(0.1, 0.012, 6, 20), [0.5, 0.5, 0.5], stand(Math.sin(-0.62) * 3.62, G + 1.25, Math.cos(-0.62) * 3.62, -0.62));

  group.add(new THREE.Mesh(stones.build(), stone), new THREE.Mesh(timbers.build(), wood), new THREE.Mesh(bits.build(), metal));

  const ready = (async () => {
    const [door, barrel, bucket, axe] = await Promise.all((['door', 'barrel', 'bucket', 'axe'] as const).map(loadProp));
    const leaf = (side: 'left' | 'right', swing: number) => {
      const s = side === 'left' ? -1 : 1;
      const [hx, k] = [side === 'left' ? -0.99 : 0.9, 0.8];
      return {
        at: stand(s * 0.84, G + 0.1, 3.72, s * swing).multiply(new THREE.Matrix4().makeScale(k, k, k)).multiply(new THREE.Matrix4().makeTranslation(-hx, 0, 0)),
        only: (n: string) => n.includes(side),
      };
    };
    group.add(
      ...strew(door, [leaf('left', 3.42), leaf('right', 3.3)].map((c) => ({ ...c, tint: [0.62, 0.6, 0.6] as Rgb })), { outside: true }),
      ...strew(barrel, [{ at: stand(Math.sin(-0.72) * 4.02, G - 0.02, Math.cos(-0.72) * 4.02, 1), tint: [0.7, 0.68, 0.66] }, { at: stand(Math.sin(1.42) * 4.05, G - 0.02, Math.cos(1.42) * 4.05, 2.2, 0, 0, 0.82), tint: [0.6, 0.58, 0.55] }], { outside: true }),
      ...strew(bucket, [{ at: stand(Math.sin(-0.56) * 4.15, G, Math.cos(-0.56) * 4.15, 0.6), tint: [0.7, 0.7, 0.7] }], { outside: true }),
      ...strew(axe, [{ at: stand(block.x - 0.02, G + 0.72, block.z + 0.12, 0.7, 2.6, 0) }], { outside: true }),
    );
  })();
  return { group, ready };
}
