import * as THREE from 'three';
import type { Game, Item } from '../game/game';
import { MATERIALS, type Material } from '../game/craft';
import { hash2 } from '../core/math';
import { at, loft, merge, tinted, tube, type Rgb } from './kit';
import { litMaterial } from './shared';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export const MATERIAL_COLOR: Record<Material, Rgb> = {
  moss: [0.42, 0.85, 0.22], ember: [1, 0.42, 0.1], dew: [0.25, 0.85, 0.85], feather: [0.95, 0.88, 0.7], slate: [0.45, 0.55, 1],
  amber: [1, 0.62, 0.16], frost: [0.7, 0.92, 1], sunstone: [1, 0.86, 0.35],
};

const mushroom = (x: number, z: number, h: number, r: number) => [
  at(loft([{ y: 0, rx: 0.026, color: [0.5, 0.36, 0.22] }, { y: h, rx: 0.017, color: [0.62, 0.42, 0.22] }], 8), x, 0, z, 0.08, x * 40, 0),
  at(loft([{ y: -0.012, rx: r * 0.25, color: [1, 0.55, 0.15] }, { y: -0.016, rx: r, color: [1, 0.42, 0.08] }, { y: r * 0.35, rx: r * 0.86, color: [0.75, 0.16, 0.03] }, { y: r * 0.85, rx: r * 0.3, color: [0.55, 0.08, 0.02] }, { y: r * 0.92, rx: 0.002, color: [0.55, 0.08, 0.02] }], 16, { smooth: 3 }), x, h, z, 0.1, x * 40, 0),
];

const build = {
  moss: () => merge(Array.from({ length: 7 }, (_, i) => {
    const g = new THREE.SphereGeometry(0.1 + hash2(i, 1) * 0.08, 14, 10);
    return at(tinted(g, [0.16 + hash2(i, 2) * 0.1, 0.27 + hash2(i, 3) * 0.12, 0.04]), (hash2(i, 4) - 0.5) * 0.36, 0.02, (hash2(i, 5) - 0.5) * 0.36);
  })),
  ember: () => merge([[0, 0, 0.17, 0.095], [0.12, 0.05, 0.11, 0.065], [-0.09, 0.09, 0.08, 0.05], [-0.06, -0.1, 0.12, 0.06], [0.08, -0.1, 0.06, 0.04]].flatMap(([x, z, h, r]) => mushroom(x, z, h, r))),
  dew: () => merge(Array.from({ length: 5 }, (_, i) => at(tinted(new THREE.SphereGeometry(0.05 + hash2(i, 7) * 0.05, 16, 12).scale(1.2, 0.62, 0.9), [0.16, 0.5 + hash2(i, 8) * 0.2, 0.5]), (hash2(i, 9) - 0.5) * 0.3, 0.045, (hash2(i, 10) - 0.5) * 0.3, 0, i * 2, 0))),
  feather: () => {
    const g = new THREE.PlaneGeometry(0.14, 0.52, 6, 14);
    const p = g.attributes.position;
    const c: number[] = [];
    for (let i = 0; i < p.count; i++) {
      const k = p.getY(i) / 0.52 + 0.5;
      const w = Math.sin(Math.min(1, 0.1 + k * 0.98) * Math.PI) ** 0.7;
      const x = p.getX(i) * w;
      p.setXYZ(i, x + k * k * 0.06, k * 0.52, Math.abs(x) * 0.5 + k * k * 0.16);
      const bar = Math.sin(k * 38 + Math.abs(x) * 30) > 0.2;
      c.push(...(bar ? [0.3, 0.2, 0.11] : [0.72, 0.62, 0.45]));
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    g.computeVertexNormals();
    return merge([at(g, 0, 0.03, 0, 0.3, 0, 0.12), at(tube([V(0, -0.08, 0), V(0, 0.2, 0.02), V(0.05, 0.5, 0.15)], 0.006, 0.002, 5, 8, [1, 1], [0.8, 0.74, 0.62]), 0, 0.03, 0, 0.3, 0, 0.12)]);
  },
  slate: () => merge(Array.from({ length: 5 }, (_, i) => at(tinted(new THREE.CylinderGeometry(0.03 + hash2(i, 12) * 0.02, 0.07, 0.24 + hash2(i, 11) * 0.22, 5, 1).scale(1.5, 1, 0.5), [0.09, 0.115, 0.2]), (i - 2) * 0.07, 0.12, (hash2(i, 13) - 0.5) * 0.12, (hash2(i, 14) - 0.5) * 0.5, hash2(i, 15) * 1.4, (i - 2) * -0.17))),
} as Record<Material, () => THREE.BufferGeometry>;

const shards = (c: Rgb, tall: number) => () => merge(Array.from({ length: 5 }, (_, i) => at(tinted(new THREE.OctahedronGeometry(0.06 + hash2(i, 21) * 0.04, 0).scale(1, tall, 1), c), (hash2(i, 22) - 0.5) * 0.3, 0.08 * tall, (hash2(i, 23) - 0.5) * 0.3, 0.3 * hash2(i, 24), i, 0.2)));
build.amber = shards([0.8, 0.4, 0.08], 1);
build.frost = shards([0.5, 0.75, 0.9], 2.4);
build.sunstone = shards([0.85, 0.6, 0.15], 1.2);

const CAP = 260;

/** Today's materials, each with a faint light of its own so a searching eye is rewarded. */
export class Items {
  readonly group = new THREE.Group();
  private readonly mesh = {} as Record<Material, THREE.InstancedMesh>;
  private shown: Item[] | null = null;
  private key = '';

  constructor(private readonly game: Game) {
    for (const kind of MATERIALS) {
      const [r, g, b] = MATERIAL_COLOR[kind];
      const mat = litMaterial({
        side: THREE.DoubleSide,
        fragment: /* glsl */ `
          vec4 q=texture(uNoise,p.xz*2.+p.y); albedo=vColor*mix(.6,1.3,q.b); vec3 v=normalize(uEye-p); float f=pow(max(0.,1.-abs(dot(n,v))),2.);
          float d=distance(uEye,p), pulse=.6+.4*sin(uTime*1.7+p.x+p.z);
          glow=vec3(${r},${g},${b})*(${kind === 'ember' ? '.55*vColor.r' : '.1'}+f*.5)*pulse*mix(.7,1.7,uNight)*mix(1.,2.4,smoothstep(6.,26.,d));
          thin=.5; gloss=${kind === 'dew' ? '.95' : '.15'};`,
      });
      mat.vertexColors = true;
      const m = new THREE.InstancedMesh(build[kind](), mat, CAP);
      m.frustumCulled = false;
      this.mesh[kind] = m;
      this.group.add(m);
    }
  }

  update() {
    const key = this.game.items.reduce((n, i) => n + (i.taken ? 1 : 0), 0) + ':' + this.game.items.length;
    if (this.shown === this.game.items && this.key === key) return;
    this.shown = this.game.items;
    this.key = key;
    const n = Object.fromEntries(MATERIALS.map((k) => [k, 0])) as Record<Material, number>;
    const m = new THREE.Matrix4();
    for (const i of this.game.items) {
      if (i.taken || n[i.kind] >= CAP) continue;
      const s = 1 + hash2(i.at.x * 9, i.at.z * 9) * 0.5;
      m.makeRotationY(i.at.x * 7).scale(V(s, s, s)).setPosition(i.at.x, i.at.y - 0.01, i.at.z);
      this.mesh[i.kind].setMatrixAt(n[i.kind]++, m);
    }
    for (const k of MATERIALS) {
      this.mesh[k].count = n[k];
      this.mesh[k].instanceMatrix.needsUpdate = true;
    }
  }
}
