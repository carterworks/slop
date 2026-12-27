import * as THREE from 'three';
import { clamp01, ease, hash2, mix, noise2, rng, smooth } from '../core/math';
import type { Game } from '../game/game';
import { LANE_LAMPS, LANE_LAMP_HEIGHT, LANTERN_HEIGHT, LANTERN_SPOTS, STUMP } from '../game/sites';
import { PILLAR_R, PLACES, place, type PlaceId } from '../world/places';
import { at, loft, merge, tinted, tube, type Rgb } from './kit';
import { loadProp, strew } from './props';
import { litMaterial, U } from './shared';
import { cloth, iron, Masonry, oldBark, stand, stoneOutside, timber, type BlockCut } from './stone';
import { flame, glowMaterial, propMaterial } from './tower';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const OAK: Rgb = [0.2, 0.15, 0.11];
const GREYED: Rgb = [0.3, 0.285, 0.26];
const HEMP: Rgb = [0.27, 0.22, 0.14];
const IRON: Rgb = [0.5, 0.5, 0.5];

const lerpAt = (m: THREE.Matrix4, x: number, y: number, z: number, yaw = 0) => m.clone().multiply(stand(x, y, z, yaw));

/** A stone raised by hands long gone: broad, thin, narrower at the top, and struck all over. */
const menhir = (s: Masonry, m: THREE.Matrix4, w: number, h: number, d: number, seed: number, o: Partial<BlockCut> = {}) =>
  s.block(m, w, h, d, { seed, round: 0.09, chips: 24, rough: 0.07, step: 0.17, taper: 0.22 + hash2(seed, 3, 4) * 0.25, ...o });

/** What the moonstone waits on. */
function plinth(s: Masonry, m = new THREE.Matrix4(), age = 0.8) {
  for (const x of [-1, 1]) for (const z of [-1, 1]) s.block(lerpAt(m, x * 0.27, 0.1, z * 0.27, hash2(x, z, 3) * 0.1), 0.52, 0.27, 0.52, { seed: 40 + x * 3 + z, round: 0.04, chips: 8, age });
  s.block(lerpAt(m, 0, 0.42, 0, 0.4), 0.52, 0.52, 0.52, { seed: 47, round: 0.12, chips: 14, taper: 0.12, age });
  s.block(lerpAt(m, 0, 0.7, 0, 0.08), 0.84, 0.15, 0.84, { seed: 48, round: 0.035, chips: 12, age });
}

/** A skin over angle and height, for things too big and gnarled for a loft. */
function hide(sides: number, rows: number, point: (a: number, k: number) => THREE.Vector3, tone: (a: number, k: number) => Rgb, metres: number) {
  const g = new THREE.BufferGeometry();
  const [pos, uv, color, index]: number[][] = [[], [], [], []];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const p = point(a % (Math.PI * 2), j / rows);
    pos.push(p.x, p.y, p.z);
    uv.push((i / sides) * metres * 0.5, p.y * 0.5);
    color.push(...tone(a, j / rows));
    if (i < sides && j < rows) { const q = j * (sides + 1) + i; index.push(q, q + 1, q + sides + 1, q + 1, q + sides + 2, q + sides + 1); }
  }
  for (const [name, data, size] of [['position', pos, 3], ['uv', uv, 2], ['color', color, 3]] as const) g.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
  g.setIndex(index);
  g.computeVertexNormals();
  const n = g.attributes.normal;
  for (let j = 0; j <= rows; j++) {
    const [a, b] = [j * (sides + 1), j * (sides + 1) + sides];
    const v = V(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
    for (const q of [a, b]) n.setXYZ(q, v.x, v.y, v.z);
  }
  return g;
}

type Put = (g: THREE.BufferGeometry, m: THREE.Material, id: PlaceId, dy?: number) => THREE.Mesh;

/** The things built, grown and frozen at the eight places, and the moonstones that wait there. */
export class Places {
  readonly group = new THREE.Group();
  readonly stones: { id: PlaceId; mesh: THREE.Group; beam: THREE.Mesh; shown: number }[] = [];
  /** Resolves when the lane's lanterns have come. */
  readonly ready: Promise<void>;
  private readonly stone = stoneOutside();
  private readonly timber = timber(true);
  private readonly iron = iron();
  private readonly rope = cloth();
  private readonly glow = glowMaterial(5);
  private readonly prop = propMaterial();
  private readonly wicks: THREE.Mesh[] = [];
  private readonly thorn = { value: 0 };
  private readonly ice: THREE.Mesh;
  private readonly iceMelt = { value: 0 };
  private readonly fontWater: THREE.Mesh;
  private readonly beamMat: THREE.ShaderMaterial;

  constructor(private readonly game: Game) {
    const { land } = game;
    const y = (x: number, z: number) => land.heightAt(x, z);
    const put = (g: THREE.BufferGeometry, m: THREE.Material, id: PlaceId, dy = 0) => {
      const p = place(id);
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(p.x, y(p.x, p.z) + dy, p.z);
      this.group.add(mesh);
      return mesh;
    };
    const ground = (id: PlaceId) => { const p = place(id); const h = y(p.x, p.z); return (x: number, z: number) => y(p.x + x, p.z + z) - h; };

    this.stump(put, ground('stump'));
    this.lanterns(y);
    this.ready = this.lane(y);

    const ringOf = (s: Masonry, id: PlaceId, n: number, R: number, seed: number, tall: number, age = 1.15) => {
      const h = ground(id);
      const r = rng(seed);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 6.283 + (r() - 0.5) * 0.3;
        const [x, z] = [Math.sin(a) * (R + r() * 1.5), Math.cos(a) * (R + r() * 1.5)];
        const H = tall * (0.65 + r() * 0.6);
        menhir(s, stand(x, h(x, z) + H * 0.38, z, a + (r() - 0.5) * 0.4, (r() - 0.5) * 0.3, (r() - 0.5) * 0.22), 0.75 + r() * 0.6, H * 1.1, 0.4 + r() * 0.25, i + seed * 50, { age });
        // Packing stones hold its foot.
        for (let k = 0; k < 4; k++) { const q = a + (k - 1.5) * 0.09; const d = R + 0.4 + r() * 1.3; const [px, pz] = [Math.sin(q) * d, Math.cos(q) * d]; const w = 0.22 + r() * 0.3; s.block(stand(px, h(px, pz) + 0.02, pz, r() * 6, r() * 0.6, r() * 0.6), w, w * 0.6, w * 0.8, { seed: seed * 90 + i * 5 + k, round: 0.05, chips: 12, rough: 0.03, age }); }
      }
    };
    const cold = new Masonry();
    plinth(cold);
    ringOf(cold, 'lanterns', 9, 13.5, 21, 1.5);
    put(cold.build(), this.stone, 'lanterns');
    const blind = new Masonry();
    plinth(blind);
    ringOf(blind, 'hollow', 11, 9, 31, 3.4);
    ringOf(blind, 'hollow', 7, 5, 37, 1.6);
    put(blind.build(), this.stone, 'hollow');

    this.shrine(put);
    this.bridge(put, ground('gorge'));
    this.barrow(put, ground('barrow'));
    this.bell(put, ground('ice'));

    // The dry font, cut like an open flower.
    const font = new Masonry();
    const petals = (a: number, k: number) => 1 + (k > 0.42 && k < 0.74 ? 0.035 * Math.abs(Math.sin(a * 6)) - 0.02 : 0) + noise2(Math.sin(a) * 3, Math.cos(a) * 3 + k * 6, 4) * 0.012;
    font.add(loft([{ y: -0.6, rx: 1.35 }, { y: 0, rx: 1.15 }, { y: 0.12, rx: 1.12 }, { y: 0.16, rx: 0.86 }, { y: 0.45, rx: 0.7 }, { y: 0.56, rx: 0.82 }, { y: 0.8, rx: 1.35 }, { y: 1.08, rx: 1.72 }, { y: 1.17, rx: 1.75 }, { y: 1.2, rx: 1.68 }, { y: 1.16, rx: 1.6 }, { y: 0.92, rx: 1.15 }, { y: 0.8, rx: 0.02 }], 72, { smooth: 3, uv: [4, 0.6], shape: petals }), [1.1, 0.6, 1]);
    for (let i = 0; i < 16; i++) { const a = (i / 16) * 6.283; font.block(stand(Math.sin(a) * 2.35, -0.02 + hash2(i, 1, 6) * 0.05, Math.cos(a) * 2.35, a, (hash2(i, 2, 6) - 0.5) * 0.1), 0.88, 0.2, 0.95, { seed: 800 + i, round: 0.05, chips: 8, age: 0.5 }); }
    ringOf(font, 'font', 12, 8.5, 61, 2.6, 0.6);
    put(font.build(), this.stone, 'font');
    this.ice = put(at(loft([{ y: -0.2, rx: 1.6 }, { y: 0.2, rx: 1.34 }, { y: 1, rx: 1.08 }, { y: 2, rx: 0.98 }, { y: 2.6, rx: 0.93 }, { y: 3.3, rx: 0.66 }, { y: 3.9, rx: 0.3 }, { y: 4.2, rx: 0.2 }], 40, { smooth: 6, shape: (a, k) => 1 + Math.abs(Math.sin(a * 7 + Math.sin(k * 9) * 0.5)) * 0.07 + noise2(Math.sin(a) * 2.6, Math.cos(a) * 2.6 + k * 5, 3) * 0.12 }), 0, 0, 0), this.iceMaterial(), 'ice');

    const pool = litMaterial({ transparent: true, shadow: false, fragment: 'vec3 v=normalize(uEye-p); vec4 q=texture(uNoise,p.xz*.5+uTime*.02); n=normalize(vec3(q.g-.5,3.,q.b-.5)); vec3 r=reflect(-v,n); glow=mix(vec3(.02,.05,.06),mix(uHorizon,uZenith,abs(r.y))*1.1,.35+.6*pow(clamp(1.-dot(n,v),0.,1.),3.)); albedo=vec3(0.); alpha=.95;' });
    this.fontWater = put(at(new THREE.CircleGeometry(1.52, 32), 0, 1.09, 0, -Math.PI / 2, 0, 0), pool, 'font');

    this.beamMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { uTime: U.uTime, uNight: U.uNight },
      vertexShader: 'out vec2 vUv; void main(){ vUv=uv; vec4 c=modelMatrix*vec4(0.,0.,0.,1.); vec2 d=normalize(cameraPosition.xz-c.xz); vec3 p=c.xyz+vec3(d.y,0.,-d.x)*position.x+vec3(0.,position.y,0.); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }',
      fragmentShader: 'in vec2 vUv; out vec4 o; uniform float uTime,uNight; void main(){ float x=abs(vUv.x*2.-1.); float a=exp(-x*x*7.)*pow(1.-vUv.y,1.6)*(.8+.2*sin(uTime*.7+vUv.y*9.)); o=vec4(vec3(.62,.8,1.)*a*(.16+uNight*.12),0.); }',
    });
    for (const p of PLACES) this.stones.push(this.moonstone(p.id));
  }

  private moonstone(id: PlaceId) {
    const g = new THREE.IcosahedronGeometry(0.2, 1);
    const p = g.attributes.position;
    // A crescent-bellied pebble: cut away one side.
    for (let i = 0; i < p.count; i++) {
      const v = V(p.getX(i), p.getY(i) * 1.35, p.getZ(i) * 0.7);
      const d = v.distanceTo(V(0.17, 0.05, 0));
      if (d < 0.18) v.add(v.clone().sub(V(0.17, 0.05, 0)).multiplyScalar(0.18 / d - 1));
      p.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    const mesh = new THREE.Group();
    const mat = litMaterial({ shadow: false, fragment: 'vec3 v=normalize(uEye-p); float f=pow(clamp(1.-dot(n,v),0.,1.),2.); albedo=vec3(.5); glow=vec3(.55,.75,1.)*(.75+f*1.8+.3*sin(uTime*1.6)); gloss=.6;' });
    mesh.add(new THREE.Mesh(g, mat));
    const s = this.game.spots[id];
    mesh.position.set(s.x, s.y, s.z);
    const plane = new THREE.PlaneGeometry(2.6, 90);
    plane.translate(0, 45, 0);
    const beam = new THREE.Mesh(plane, this.beamMat);
    beam.position.set(s.x, s.y, s.z);
    beam.frustumCulled = false;
    this.group.add(mesh, beam);
    return { id, mesh, beam, shown: 0 };
  }

  private stump(put: Put, h: (x: number, z: number) => number) {
    const S = STUMP;
    const jag = (a: number) => { const n = noise2(Math.cos(a) * 3.2, Math.sin(a) * 3.2, 5); return 0.35 + Math.max(0, n) * 2.6 + Math.abs(noise2(Math.cos(a) * 14, Math.sin(a) * 14, 6)) * 0.9; };
    const root = (a: number) => Math.max(0, Math.sin(a * 5 + 1 + Math.sin(a * 2) * 0.5)) ** 2 * 0.62 + Math.max(0, Math.sin(a * 8 + 0.6)) ** 3 * 0.3;
    const radius = (a: number, y: number) => {
      const low = Math.max(0, 1 - y / 5);
      const [x, z] = [Math.cos(a), Math.sin(a)];
      const furrow = Math.abs(noise2(x * 9 + y * 0.12, z * 9 + y * 0.09, 21)) * 0.3 + Math.abs(noise2(x * 22 + y * 0.2, z * 22, 22)) * 0.12;
      return 4.5 + low * low * 1.15 + low ** 1.7 * root(a) * 3.1 + noise2(x * 1.6, z * 1.6 + y * 0.22, 23) * 0.22 + furrow - 0.12;
    };
    const cavity = (a: number, y: number) => clamp01(0.2 + (radius(a, y) - 4.42 - Math.max(0, 1 - y / 5) ** 2 * 1.15) * 2.4);
    const bark = new Masonry();
    bark.add(hide(220, 44, (a, k) => {
      const y = mix(-2, S.height + jag(a), k ** 0.9);
      const R = radius(a, y);
      return V(Math.sin(a) * R, y, Math.cos(a) * R);
    }, (a, k) => [1.25, 1.35, cavity(a, mix(-2, S.height, k ** 0.9))], 30), [1, 1, 1]);
    const crown = at(loft([{ y: 0, rx: 4.4 }, { y: 0.06, rx: 3 }, { y: 0.03, rx: 1.4 }, { y: 0.05, rx: 0.02 }], 40, { smooth: 2 }), 0, S.height - 0.05, 0);
    const [cp, cu] = [crown.attributes.position, crown.attributes.uv];
    for (let i = 0; i < cp.count; i++) cu.setXY(i, cp.getX(i) * 0.5, cp.getZ(i) * 0.5);
    bark.add(crown, [0.8, 1.2, 0.5]);
    // Roots run out over the ground and under it.
    const r = rng(14);
    for (let i = 0; i < 13; i++) {
      const a = (i / 13) * 6.283 + r() * 0.3;
      let turn = 0;
      let [x, z] = [Math.sin(a) * 5.2, Math.cos(a) * 5.2];
      const n = 5 + Math.floor(r() * 4);
      const path = Array.from({ length: n }, (_, k) => {
        turn += (r() - 0.5) * 0.7;
        const p = V(x, h(x, z) + (k ? 0.16 - (k / n) * 0.34 + (r() - 0.5) * 0.22 : 0.7), z);
        x += Math.sin(a + turn) * 1.15; z += Math.cos(a + turn) * 1.15;
        return p;
      });
      const g = tube(path, 0.42 + r() * 0.2, 0.05, 10, n * 6, [1, 0.5]);
      const p = g.attributes.position;
      for (let k = 0; k < p.count; k++) p.setY(k, p.getY(k) + noise2(p.getX(k) * 1.8, p.getZ(k) * 1.8, 3) * 0.09);
      bark.add(g, [0.9, 1, 0.8]);
    }
    put(bark.build(), oldBark(), 'stump');

    const torn = new Masonry();
    for (let i = 0; i < 120; i++) {
      const a = r() * 6.283;
      const tall = jag(a) * (0.6 + r() * 0.75);
      const R = 4.42 - r() ** 2 * 0.5;
      const k = 0.7 + r() * 0.7;
      torn.block(stand(Math.sin(a) * R, S.height + tall * 0.45 - 0.3, Math.cos(a) * R, a, (r() - 0.6) * 0.22, (r() - 0.5) * 0.16), 0.12 + r() * 0.34, tall + 0.5, 0.05 + r() * 0.09, { seed: i + 1200, round: 0.014, chips: 7, rough: 0.02, taper: 0.55 + r() * 0.4, grain: 1, color: [0.27 * k, 0.215 * k, 0.16 * k] });
    }
    put(torn.build(), this.timber, 'stump');

    const shelves: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 34; i++) {
      const patch = i % 4;
      const a = [0.35, 1.9, 3.7, 5.2][patch] + (r() - 0.5) * 0.4;
      const fy = [2.6, 4.2, 3.1, 5.3][patch] + Math.floor(i / 4) * 0.32 + (r() - 0.5) * 0.2;
      const w = 0.16 + r() * 0.27;
      const R = radius(a, fy) + 0.02;
      shelves.push(at(loft([{ y: -0.42, rx: 0.25, color: [0.4, 0.33, 0.24] }, { y: -0.1, rx: 0.9, color: [0.46, 0.38, 0.27] }, { y: 0, rx: 1, color: [0.62, 0.52, 0.37] }, { y: 0.08, rx: 0.97, color: [0.5, 0.3, 0.13] }, { y: 0.16, rx: 0.72, color: [0.2, 0.11, 0.06] }, { y: 0.26, rx: 0.3, color: [0.11, 0.075, 0.05] }, { y: 0.29, rx: 0.01, color: [0.09, 0.07, 0.05] }], 18, { smooth: 3 }).scale(w, w * 0.62, w * 0.85), Math.sin(a) * R, fy, Math.cos(a) * R, 0.12, a));
    }
    put(merge(shelves), this.prop, 'stump');
  }

  private lanterns(y: (x: number, z: number) => number) {
    const stones = new Masonry();
    const bars = new Masonry();
    LANTERN_SPOTS.forEach((l, i) => {
      const m = stand(l.x, y(l.x, l.z), l.z, i * 1.1, 0.02 * (i - 1), 0.025 * (1 - i));
      const cut = (seed: number, o: Partial<BlockCut> = {}): BlockCut => ({ seed: seed + i * 31, round: 0.04, chips: 9, age: 0.85, tint: 1.05, ...o });
      stones.block(lerpAt(m, 0, 0.02, 0), 1.25, 0.34, 1.25, cut(1, { chips: 14 }));
      stones.block(lerpAt(m, 0, 0.28, 0, 0.06), 0.86, 0.26, 0.86, cut(2));
      stones.block(lerpAt(m, 0, 1.6, 0), 0.5, 2.5, 0.5, cut(3, { taper: 0.24, round: 0.07, chips: 16, rough: 0.02 }));
      stones.block(lerpAt(m, 0, 2.78, 0, 0.03), 0.62, 0.16, 0.62, cut(4));
      stones.block(lerpAt(m, 0, 2.97, 0, -0.03), 0.95, 0.19, 0.95, cut(5, { chips: 12 }));
      for (let k = 0; k < 4; k++) stones.block(lerpAt(m, Math.sin(k * 1.571 + 0.785) * 0.47, LANTERN_HEIGHT - 0.1, Math.cos(k * 1.571 + 0.785) * 0.47), 0.15, 0.9, 0.15, cut(6 + k, { round: 0.025, chips: 7 }));
      stones.block(lerpAt(m, 0, LANTERN_HEIGHT + 0.4, 0, 0.02), 1.34, 0.17, 1.34, cut(11, { chips: 13 }));
      stones.block(lerpAt(m, 0, LANTERN_HEIGHT + 0.62, 0, 0.02), 1.12, 0.34, 1.12, cut(12, { taper: 0.62, chips: 10 }));
      stones.block(lerpAt(m, 0, LANTERN_HEIGHT + 0.9, 0, 0.5), 0.3, 0.34, 0.3, cut(13, { round: 0.13, chips: 6 }));
      for (let k = 0; k < 4; k++) for (const s of [-1, 0, 1]) bars.add(new THREE.CylinderGeometry(0.013, 0.013, 0.8, 6), IRON, lerpAt(m, Math.sin(k * 1.571) * 0.36 + Math.cos(k * 1.571) * s * 0.17, LANTERN_HEIGHT - 0.1, Math.cos(k * 1.571) * 0.36 - Math.sin(k * 1.571) * s * 0.17));
      bars.add(loft([{ y: 0, rx: 0.1 }, { y: 0.05, rx: 0.2 }, { y: 0.13, rx: 0.24 }, { y: 0.14, rx: 0.22 }, { y: 0.07, rx: 0.12 }], 16), IRON, lerpAt(m, 0, LANTERN_HEIGHT - 0.5, 0));
      const wick = new THREE.Mesh(flame(0, -0.1, 0, 9), this.glow);
      wick.position.set(l.x, y(l.x, l.z) + LANTERN_HEIGHT - 0.24, l.z);
      this.wicks.push(wick);
      this.group.add(wick);
    });
    this.group.add(new THREE.Mesh(stones.build(), this.stone), new THREE.Mesh(bars.build(), this.iron));
  }

  /** Crooks cut from the wood, a cairn at the foot of each, and a lantern somebody keeps filled. */
  private lane(y: (x: number, z: number) => number): Promise<void> {
    const wood = new Masonry();
    const stones = new Masonry();
    const metal = new Masonry();
    const lit: THREE.BufferGeometry[] = [];
    const hung = LANE_LAMPS.map((l, i) => {
      const r = rng(i + 77);
      const m = stand(l.x, y(l.x, l.z), l.z, Math.atan2(l.x, l.z));
      wood.add(tube([V(-0.03, -0.4, 0), V(0.05, 0.6, 0.03), V(-0.04, 1.3, -0.02), V(0, 1.85, 0.02), V(0.14, 2.16, 0), V(0.33, 2.15, 0), V(0.42, 2.02, 0)], 0.075, 0.03, 9, 30, [0.4, 0.5]), OAK, m.clone());
      wood.add(tube([V(0, 1.55, 0), V(-0.09, 1.75, 0.03), V(-0.12, 1.98, 0.08)], 0.035, 0.012, 7, 8, [0.2, 0.5]), OAK, m.clone());
      for (let k = 0; k < 15; k++) {
        const [a, row] = [k * 2.4, k < 9 ? 0 : k < 13 ? 1 : 2];
        const [d, w] = [0.3 - row * 0.09, 0.24 + r() * 0.14];
        stones.block(lerpAt(m, Math.sin(a) * d, 0.03 + row * 0.13, Math.cos(a) * d, r() * 6).multiply(stand(0, 0, 0, 0, r() * 0.4, r() * 0.4)), w, w * 0.55, w * 0.75, { seed: i * 40 + k, round: 0.05, chips: 10, rough: 0.02, age: 0.85 });
      }
      metal.add(tube([V(0.34, 2.15, 0), V(0.34, LANE_LAMP_HEIGHT + 0.37, 0)], 0.006, 0.006, 5, 3), IRON, m.clone());
      lit.push(flame(0.34, LANE_LAMP_HEIGHT - 0.06, 0, 3).applyMatrix4(m));
      return { at: lerpAt(m, 0.34, LANE_LAMP_HEIGHT - 0.17, 0, r() * 2) };
    });
    this.group.add(new THREE.Mesh(wood.build(), this.timber), new THREE.Mesh(stones.build(), this.stone), new THREE.Mesh(metal.build(), this.iron), new THREE.Mesh(merge(lit), this.glow));
    return loadProp('lantern').then((lantern) => { this.group.add(...strew(lantern, hung, { outside: true })); });
  }

  /** Four columns and half a roof, on a floor the bog has been lifting for a thousand years. */
  private shrine(put: Put) {
    const s = new Masonry();
    const r = rng(41);
    plinth(s);
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) if (r() > 0.1) s.block(stand(i * 1.09, -0.1 + (r() - 0.5) * 0.06, j * 1.09, (r() - 0.5) * 0.06, (r() - 0.5) * 0.06, (r() - 0.5) * 0.06), 1.07, 0.3, 1.07, { seed: 60 + i * 7 + j, round: 0.04, chips: 9, age: 0.8 });
    const flutes = (a: number) => 1 - 0.055 * Math.abs(Math.cos(a * 8)) ** 3;
    const column = (m: THREE.Matrix4, h: number, whole: boolean, seed: number) => {
      s.block(lerpAt(m, 0, 0.08, 0), 0.96, 0.18, 0.96, { seed, round: 0.03, chips: 8, age: 0.8 });
      s.add(loft([{ y: 0.17, rx: 0.42 }, { y: 0.24, rx: 0.45 }, { y: 0.31, rx: 0.41 }, { y: 0.34, rx: 0.35 }], 32, { smooth: 2, uv: [1.6, 0.6] }), [1, 0.8, 0.9], m.clone());
      const drums = Math.max(2, Math.round((h - 0.6) / 0.72));
      const tall = (h - (whole ? 0.62 : 0.34)) / drums;
      for (let k = 0; k < drums; k++) {
        const broken = !whole && k === drums - 1;
        const g = loft([{ y: -0.012, rx: 0.32 }, { y: 0.02, rx: 0.338 }, { y: tall * 0.5, rx: 0.335 }, { y: tall - 0.03, rx: 0.33 }, { y: tall - 0.002, rx: 0.318 }, { y: tall, rx: 0.02 }], 64, { uv: [1.3, 0.6], shape: (a, q, h2) => (q < 0.9 ? flutes(a) : 1) + noise2(Math.sin(a) * 2.5, Math.cos(a) * 2.5 + h2 * 3, seed + k) * 0.045 });
        if (broken) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) > tall * 0.4) p.setY(i, p.getY(i) + p.getX(i) * 0.7 + noise2(p.getX(i) * 7, p.getZ(i) * 7, 2) * 0.16); g.computeVertexNormals(); }
        s.add(g, [0.88 + r() * 0.24, 1.15, 0.9], lerpAt(m, (r() - 0.5) * 0.03, 0.34 + k * tall, (r() - 0.5) * 0.03, r() * 0.3));
      }
      if (!whole) return;
      s.add(loft([{ y: h - 0.29, rx: 0.32 }, { y: h - 0.24, rx: 0.36 }, { y: h - 0.21, rx: 0.33 }, { y: h - 0.13, rx: 0.44 }, { y: h - 0.1, rx: 0.45 }], 32, { smooth: 2, uv: [1.6, 0.6] }), [1, 0.85, 0.9], m.clone());
      s.block(lerpAt(m, 0, h - 0.04, 0), 0.94, 0.15, 0.94, { seed: seed + 9, round: 0.03, chips: 8, age: 1.2 });
    };
    column(stand(-2, 0.05, -2), 3.6, true, 100);
    column(stand(2, 0.05, -2, 0.4), 3.6, true, 120);
    column(stand(-2, 0.05, 2, 0.8, 0.03, 0.03), 2.2, false, 140);
    column(stand(2, 0.05, 2, 0.2), 0.95, false, 160);
    for (let k = 0; k < 3; k++) s.add(loft([{ y: -0.32, rx: 0.02 }, { y: -0.319, rx: 0.31 }, { y: -0.29, rx: 0.335 }, { y: 0.29, rx: 0.335 }, { y: 0.319, rx: 0.31 }, { y: 0.32, rx: 0.02 }], 64, { uv: [1.3, 0.6], shape: (a, q) => (q > 0.1 && q < 0.9 ? flutes(a) : 1) }), [0.95, 1, 1], stand(1.0 - k * 0.98, 0.36 - k * 0.03, 2.2 + k * 0.34, 0.35 + k * 0.22, 0, 1.55 + k * 0.04));
    s.block(stand(-1.05, 3.82, -2, 0.01), 2.9, 0.42, 0.78, { seed: 201, round: 0.04, chips: 16, rough: 0.03 });
    s.block(stand(1.28, 3.8, -2, -0.02, 0, -0.015), 1.75, 0.41, 0.76, { seed: 202, round: 0.04, chips: 16, rough: 0.03 });
    for (let i = 0; i < 4; i++) if (i !== 2) s.block(stand(-1.75 + i * 1.02, 4.13, -2.02, (r() - 0.5) * 0.05), 0.98, 0.2, 0.98, { seed: 210 + i, round: 0.035, chips: 12 });
    s.block(stand(0.7, 0.35, -1.15, 0.7, 0.5, 0.16), 0.98, 0.2, 0.98, { seed: 230, round: 0.04, chips: 13 });
    for (let i = 0; i < 16; i++) { const a = r() * 6.283; const d = 3 + r() * 1.8; const w = 0.25 + r() * 0.5; s.block(stand(Math.sin(a) * d, -0.02, Math.cos(a) * d, r() * 6, r(), r()), w, w * 0.6, w * 0.8, { seed: 240 + i, round: 0.05, chips: 12, rough: 0.03 }); }
    put(s.build(), this.stone, 'bog', 0.05);
  }

  /** What is left of the bridge over the gorge. */
  private bridge(put: Put, gh: (x: number, z: number) => number) {
    const s = new Masonry();
    plinth(s, undefined, 0.6);
    const wood = new Masonry();
    const rope = new Masonry();
    const r = rng(62);
    for (const side of [-1, 1]) for (const k of [-1, 1]) {
      const x = side * 15.4;
      const g = gh(x, k * 0.9);
      wood.add(tube([V(x, g - 0.5, k * 0.9), V(x + side * 0.08, g + 0.7, k * 0.92), V(x + side * 0.22, g + 1.8, k * 0.95)], 0.14, 0.1, 10, 9, [0.5, 0.5]), OAK);
      wood.add(tube([V(side * (PILLAR_R - 0.6), -0.3, k * 0.9), V(side * (PILLAR_R - 0.68), 0.6, k * 0.9), V(side * (PILLAR_R - 0.8), 1.35, k * 0.92)], 0.11, 0.075, 9, 7, [0.5, 0.5]), OAK);
      for (let q = 0; q < 6; q++) {
        rope.add(new THREE.TorusGeometry(0.135, 0.022, 6, 16).rotateX(Math.PI / 2), HEMP, stand(x + side * 0.17, g + 1.32 + q * 0.038, k * 0.94));
        if (q < 4) rope.add(new THREE.TorusGeometry(0.1, 0.02, 6, 16).rotateX(Math.PI / 2), HEMP, stand(side * (PILLAR_R - 0.74), 0.95 + q * 0.036, k * 0.91));
      }
      rope.add(tube([V(x + side * 0.1, g + 1.4, k * 0.9), V(x - side * 1.1, g + 0.35, k * 0.9), V(x - side * 1.7, g - 1.4, k * 0.92), V(x - side * 1.9, g - 3.1, k * 0.86), V(x - side * 1.85, g - 4.8, k * 0.95)], 0.032, 0.024, 7, 26, [0.4, 2]), HEMP);
      rope.add(tube([V(side * (PILLAR_R - 0.75), 1, k * 0.9), V(side * (PILLAR_R + 0.05), 0.35, k * 0.92), V(side * (PILLAR_R + 0.25), -0.9, k * 0.95), V(side * (PILLAR_R + 0.2), -2.2, k)], 0.03, 0.018, 7, 18, [0.4, 2]), HEMP);
      if (k > 0) for (let i = 0; i < 11; i++) {
        if (i === 4 || i === 8) continue;
        const u = i * 0.27;
        const drop = u * 0.12 + Math.max(0, u - 0.9) ** 1.6 * 1.25;
        const tone = 0.7 + r() * 0.6;
        wood.block(stand(x - side * (0.4 + u - Math.max(0, u - 1.5) * 0.55), g - 0.06 - drop, (r() - 0.5) * 0.1, (r() - 0.5) * 0.1, (r() - 0.5) * 0.06, side * Math.min(1.35, 0.1 + Math.max(0, u - 0.6) * 0.62)), 0.23, 0.05, 1.75, { seed: i + side * 30 + 90, round: 0.012, chips: 5, rough: 0.008, grain: 2, color: GREYED.map((c) => c * tone) as unknown as Rgb });
      }
    }
    put(s.build(), this.stone, 'gorge');
    put(wood.build(), this.timber, 'gorge');
    put(rope.build(), this.rope, 'gorge');
  }

  /** A mound under moss with a kerb of stones, and its door. */
  private barrow(put: Put, h: (x: number, z: number) => number) {
    const s = new Masonry();
    s.add(hide(120, 26, (a, k) => {
      const side = Math.abs(a - Math.PI / 2);
      const y0 = mix(-1, 3.3, k);
      const R = 5.25 * Math.sqrt(Math.max(0, 1 - (Math.max(0, y0) / 3.32) ** 2.3));
      const notch = y0 < 2.35 ? mix(0.35, 1, smooth(0.3, 0.42, side)) : 1;
      const lump = 1 + noise2(Math.sin(a) * 2.4 + y0, Math.cos(a) * 2.4, 5) * 0.07;
      return V(Math.sin(a) * R * notch * lump, y0 + noise2(Math.sin(a) * R * 0.7, Math.cos(a) * R * 0.7, 8) * 0.14 * k, Math.cos(a) * R * notch * lump);
    }, () => [0.7, 1.7, 0.75], 28), [1, 1, 1]);
    const r = rng(52);
    for (let i = 0; i < 27; i++) {
      const a = Math.PI / 2 + 0.44 + (i / 26) * (Math.PI * 2 - 0.88);
      const [x, z] = [Math.sin(a) * 5.15, Math.cos(a) * 5.15];
      const tall = 0.75 + r() * 0.55;
      menhir(s, stand(x, h(x, z) + tall * 0.28, z, a, -0.16 + (r() - 0.5) * 0.2, (r() - 0.5) * 0.2), 0.95 + r() * 0.3, tall, 0.4 + r() * 0.2, 300 + i);
    }
    for (const k of [-1, 1]) {
      menhir(s, stand(4.45, 1.05, k * 1.32, Math.PI / 2 + k * 0.14, 0, k * 0.03), 0.8, 3, 0.62, 340 + k, { taper: 0.1 });
      menhir(s, stand(5.35, 0.62, k * 1.85, Math.PI / 2 + k * 0.5, 0, 0.06), 0.85, 2, 0.4, 345 + k);
      menhir(s, stand(6.05, 0.35, k * 2.4, Math.PI / 2 + k * 0.7, 0, -0.08), 0.7, 1.4, 0.36, 348 + k);
    }
    menhir(s, stand(4.5, 2.68, 0.05, Math.PI / 2, 0.03, 0.02), 4.1, 0.62, 1.75, 351, { taper: 0.05, round: 0.16, rough: 0.12 });
    menhir(s, stand(4.55, 3.12, -0.3, Math.PI / 2 + 0.2, -0.04, 0.03), 2.4, 0.42, 1.3, 352, { taper: 0.1, round: 0.13, rough: 0.1 });
    plinth(s);
    put(s.build(), this.stone, 'barrow');
    put(this.brambles(), this.thornMaterial(), 'barrow');
  }

  /** A bronze bell in a frame of old timber, with all of one winter round it. */
  private bell(put: Put, h: (x: number, z: number) => number) {
    const wood = new Masonry();
    const metal = new Masonry();
    const s = new Masonry();
    for (const k of [-1, 1]) {
      for (const z of [-0.75, 0.75]) wood.block(stand(k * 2.0 + k * 0.13, 2, z * 0.55, 0, -z * 0.17, k * -0.06), 0.24, 4.5, 0.24, { seed: 5 + k + z, round: 0.03, chips: 8, rough: 0.014, grain: 1, color: OAK });
      wood.block(stand(k * 2.05, 0.95, 0), 0.17, 0.2, 1.5, { seed: 15 + k, round: 0.025, chips: 5, grain: 2, color: OAK });
      wood.block(stand(k * 1.42, 3.62, 0, 0, 0, k * 0.8), 1.35, 0.15, 0.15, { seed: 18 + k, round: 0.02, chips: 5, grain: 0, color: OAK });
      for (const z of [-1, 1]) s.block(stand(k * 2.18, h(k * 2.18, z * 0.75) + 0.05, z * 0.75, 0.2 * k * z), 0.72, 0.5, 0.62, { seed: 30 + k * 3 + z, round: 0.08, chips: 14, rough: 0.03 });
      metal.add(new THREE.BoxGeometry(0.28, 0.07, 0.72), IRON, stand(k * 1.94, 3.95, 0));
    }
    wood.block(stand(0, 4.12, 0, 0, 0, 0.012), 5.1, 0.32, 0.32, { seed: 25, round: 0.04, chips: 12, rough: 0.02, grain: 0, color: OAK });
    const profile = [[0.0, 0.7], [0.03, 0.74], [0.1, 0.72], [0.16, 0.66], [0.2, 0.665], [0.23, 0.63], [0.5, 0.5], [0.85, 0.42], [0.89, 0.435], [0.93, 0.41], [1.08, 0.36], [1.18, 0.24], [1.22, 0.1], [1.42, 0.07], [1.44, 0.02]];
    metal.add(loft([{ y: 0.3, rx: 0.5 }, { y: 0.02, rx: 0.62 }, ...profile.map(([y, rx]) => ({ y, rx }))], 48, { smooth: 2, uv: [2, 0.5] }), [1.15, 1.25, 0.75], stand(0, 2.42, 0));
    metal.add(loft([{ y: -0.12, rx: 0.02 }, { y: -0.06, rx: 0.1 }, { y: 0.03, rx: 0.11 }, { y: 0.1, rx: 0.03 }, { y: 0.8, rx: 0.02 }], 14, { smooth: 2 }), IRON, stand(0, 2.42, 0));
    for (const z of [-0.2, 0.2]) metal.add(tube([V(0, 3.84, z * 0.4), V(0, 4.1, z), V(0, 4.31, z * 0.8)], 0.03, 0.03, 7, 8), IRON);
    plinth(s, stand(0, -0.3, 0), 0.4);
    put(wood.build(), this.timber, 'ice');
    put(metal.build(), this.iron, 'ice');
    put(s.build(), this.stone, 'ice');
  }

  private brambles() {
    const r = rng(71);
    const parts: THREE.BufferGeometry[] = [];
    const LEAF = [[0.05, 0.08, 0.03], [0.09, 0.1, 0.03], [0.16, 0.05, 0.03]] as const;
    for (let i = 0; i < 58; i++) {
      const pts = Array.from({ length: 6 }, (_, k) => V(3.7 + r() * 1.6, -0.3 + r() * 2.9, -1.75 + ((i % 8) / 7) * 1.1 + k * 0.48 * (r() < 0.9 ? 1 : -0.7) - 0.1));
      const thick = i % 6 ? 0.018 + r() * 0.022 : 0.075;
      parts.push(tube(pts, thick, thick * 0.4, 6, 22, [1, 1], i % 6 ? [0.12, 0.055, 0.055] : [0.075, 0.06, 0.055]));
      const curve = new THREE.CatmullRomCurve3(pts);
      for (let k = 0; k < 20; k++) {
        const c = curve.getPoint(k / 20);
        parts.push(at(tinted(new THREE.ConeGeometry(0.011 + thick * 0.2, 0.09 + thick, 4).toNonIndexed(), [0.25, 0.13, 0.1]), c.x, c.y, c.z, r() * 6.3, r() * 6.3, 0));
        if (r() < 0.55) for (let q = 0; q < 3; q++) {
          const g = tinted(new THREE.SphereGeometry(0.05, 5, 3).scale(0.75, 0.16, 1.3).translate(0, 0, 0.075), LEAF[Math.floor(r() * 3)]);
          parts.push(at(g, c.x, c.y, c.z, 0.4 + r() * 0.5, i + k * 2 + (q - 1) * 1.1, 0));
        }
      }
    }
    return merge(parts);
  }

  private thornMaterial() {
    const m = litMaterial({
      side: THREE.DoubleSide, uniforms: { uPart: this.thorn }, head: 'uniform float uPart;',
      vertex: 'vec3 c=(modelMatrix*vec4(4.4,0.,0.,1.)).xyz; float s=sign(p.z-c.z+.001); float low=uPart*uPart; p.z+=s*uPart*(.9+.3*sin(p.y*4.)); p.x+=low*.5; p.y-=low*2.35;',
      fragment: 'albedo=mix(vColor,vColor*1.6+vec3(.03,.05,.01)*(1.+uPart),texture(uNoise,p.zy*.8).g); open=.6;',
    });
    m.vertexColors = true;
    return m;
  }

  private iceMaterial() {
    return litMaterial({
      transparent: true, side: THREE.DoubleSide, shadow: false, uniforms: { uMelt: this.iceMelt }, head: 'uniform float uMelt;',
      vertex: 'p.y-=uMelt*2.2*smoothstep(0.,4.,p.y-(modelMatrix*vec4(0.,0.,0.,1.)).y);',
      fragment: /* glsl */ `
        vec3 v=normalize(uEye-p); vec4 q=texture(uNoise,vec2(vUv.x*2.,p.y*.3)), m=texture(uNoise,vec2(vUv.x*5.,p.y*.9));
        n=normalize(n+(vec3(q.g,m.g*.6,m.b)-vec3(.5,.3,.5))*.55);
        float f=1.-clamp(abs(dot(n,v)),0.,1.); f*=f; float vein=smoothstep(.07,0.,abs(q.a-.33))*m.r, frost=smoothstep(.5,.85,q.r*.6+m.g*.5);
        albedo=mix(vec3(.06,.17,.24),vec3(.62,.74,.82),clamp(frost*.8+f*.55+vein,0.,1.)); glow=vec3(.02,.075,.11)*(1.-f);
        rough=mix(.07,.5,frost); thin=.6; alpha=clamp(.3+f*.6+frost*.45+vein*.5,0.,.97)*smoothstep(1.,.6,uMelt+q.r*.3);`,
    });
  }

  update(dt: number, time: number) {
    const g = this.game;
    this.wicks.forEach((w, i) => {
      w.visible = g.marks.lamps[i].state > 0;
      w.scale.setScalar(1 + Math.sin(time * 11 + i) * 0.07);
    });
    this.thorn.value = mix(this.thorn.value, g.marks.thorns.gone ? 1 : 0, ease(1.3, dt));
    this.iceMelt.value = mix(this.iceMelt.value, g.marks.ice.gone ? 1 : 0, ease(0.9, dt));
    this.ice.visible = this.iceMelt.value < 0.97;
    this.fontWater.visible = g.marks.font.state > 0;
    U.uBloomed.value = mix(U.uBloomed.value, (g.marks.font.state === 2) ? 1 : 0, ease(0.22, dt));
    for (const s of this.stones) {
      const ready = g.placeReady(s.id);
      const taken = g.found.has(s.id);
      // Stones under ice show through it; the others hide until their riddle is answered.
      const show = taken ? 0 : ready || s.id === 'ice' ? 1 : 0;
      s.shown = mix(s.shown, show, ease(2.2, dt));
      s.mesh.visible = s.shown > 0.02;
      s.mesh.scale.setScalar(s.shown * 1.25);
      s.mesh.rotation.y = time * 0.5;
      s.mesh.position.y = g.spots[s.id].y + Math.sin(time * 1.2 + s.mesh.position.x) * 0.07;
      s.beam.visible = !taken;
    }
  }
}
