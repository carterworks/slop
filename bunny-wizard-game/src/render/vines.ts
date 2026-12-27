import * as THREE from 'three';
import type { Plant } from '../game/plants';
import { limbMaterial } from './stuff';

const SIDES = 10;
const RING = SIDES + 1;
const MOST = 60000;
const X = new THREE.Vector3(1, 0, 0);

/** How new the wood is `i` rings from the root: 1 at a tip that is still growing. */
export const freshness = (p: Plant, i: number) => Math.max(0, 1 - (p.nodes.length - 1 - i) / 5) * (p.growing ? 1 : 0.45);

/** Everything that has grown, as one skin: a stem through each plant's nodes, and two thinner ones wound about it. */
export class Vines {
  readonly mesh: THREE.Mesh;
  private readonly pos = new Float32Array(MOST * 3);
  private readonly nor = new Float32Array(MOST * 3);
  private readonly uv = new Float32Array(MOST * 2);
  private readonly look = new Float32Array(MOST * 4);
  private readonly index = new Uint32Array(MOST * 6);
  private readonly g = new THREE.BufferGeometry();
  private n = 0;
  private k = 0;
  private was = '';

  constructor() {
    for (const [name, a, size] of [['position', this.pos, 3], ['normal', this.nor, 3], ['uv', this.uv, 2], ['aLook', this.look, 4]] as const)
      this.g.setAttribute(name, new THREE.BufferAttribute(a, size).setUsage(THREE.DynamicDrawUsage));
    this.g.setIndex(new THREE.BufferAttribute(this.index, 1).setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.Mesh(this.g, limbMaterial());
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
  }

  update(plants: readonly Plant[]) {
    const grown = plants.filter((p) => p.nodes.length > 1);
    const now = grown.map((p) => `${p.id},${p.nodes.length},${p.nodes[p.nodes.length - 1].at.x},${p.nodes[1].r},${p.brittle > 0},${!!p.growing},${p.nodes.reduce((s, n) => s + n.burn, 0).toFixed(1)}`).join(';');
    if (now === this.was) return;
    this.was = now;
    this.n = this.k = 0;
    for (const p of grown) this.plant(p);
    this.g.setDrawRange(0, this.k);
    this.mesh.visible = this.k > 0;
    for (const a of [...Object.values(this.g.attributes) as THREE.BufferAttribute[], this.g.index!]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, a === this.g.index ? this.k : this.n * a.itemSize);
      a.needsUpdate = true;
    }
  }

  private plant(p: Plant) {
    const last = p.nodes.length - 1;
    const line = new THREE.CatmullRomCurve3(p.nodes.map((n) => new THREE.Vector3(n.at.x, n.at.y, n.at.z)), false, 'catmullrom', 0.5);
    const steps = last * 3;
    let side = new THREE.Vector3().crossVectors(line.getTangent(0), X);
    if (side.lengthSq() < 0.01) side.set(0, 0, 1);
    const frames = Array.from({ length: steps + 1 }, (_, i) => {
      const u = i / steps;
      const f = u * last;
      const at = Math.min(last - 1, Math.floor(f));
      const t = line.getTangent(u);
      side = side.clone().addScaledVector(t, -side.dot(t)).normalize();
      const [a, b] = [p.nodes[at], p.nodes[at + 1]];
      const k = f - at;
      const fat = (at ? a.r : b.r * 1.25) * (1 - k) + b.r * k;
      return {
        c: line.getPoint(u), x: side, y: new THREE.Vector3().crossVectors(t, side), t,
        r: fat * Math.min(1, 0.12 + (last - f) * 0.5) * (1 + Math.sin(f * 2.1 + p.id) * 0.06),
        burn: Math.min(1, (a.burn * (1 - k) + b.burn * k) * 0.8), fresh: freshness(p, f), f,
      };
    });
    this.skin(frames, p.brittle > 0);
    for (const s of [0, 1]) this.skin(frames.map((q) => {
      const a = q.f * (0.75 + s * 0.22) * (s ? -1 : 1) + p.id + s * 2.6;
      const out = q.x.clone().multiplyScalar(Math.cos(a)).addScaledVector(q.y, Math.sin(a));
      return { ...q, c: q.c.clone().addScaledVector(out, q.r * (0.97 + 0.1 * Math.sin(q.f * 1.7 + s))), r: q.r * (0.24 - s * 0.07) + 0.008 };
    }), p.brittle > 0);
  }

  private skin(rings: { c: THREE.Vector3; x: THREE.Vector3; y: THREE.Vector3; r: number; burn: number; fresh: number; f: number }[], cold: boolean) {
    if (this.n + rings.length * RING > MOST) return;
    rings.forEach((q, i) => {
      for (let s = 0; s <= SIDES; s++) {
        const a = (s / SIDES) * Math.PI * 2;
        const [u, v] = [Math.cos(a), Math.sin(a)];
        const lump = 1 + Math.sin(a * 3 + q.f * 0.8) * 0.07;
        const [nx, ny, nz] = [q.x.x * u + q.y.x * v, q.x.y * u + q.y.y * v, q.x.z * u + q.y.z * v];
        const k = this.n++;
        this.pos.set([q.c.x + nx * q.r * lump, q.c.y + ny * q.r * lump, q.c.z + nz * q.r * lump], k * 3);
        this.nor.set([nx, ny, nz], k * 3);
        this.uv.set([(s / SIDES) * Math.max(1, Math.round(q.r * 3)), q.f * 0.3], k * 2);
        this.look.set([q.burn, cold ? 1 : 0, q.fresh, 0], k * 4);
        if (i < rings.length - 1 && s < SIDES) { this.index.set([k, k + 1, k + RING, k + 1, k + RING + 1, k + RING], this.k); this.k += 6; }
      }
    });
  }
}
