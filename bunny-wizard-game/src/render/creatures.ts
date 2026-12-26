import * as THREE from 'three';
import { clamp01, ease, fbm, hash2, mix, noise2, smooth, wrapAngle } from '../core/math';
import type { Game } from '../game/game';
import { DENT } from './cloth';
import { furMaterial, furred, SKIN } from './fur';
import { at, merge, tinted, tube, type Rgb } from './kit';
import { LEAF } from './leaves';
import { all, blend3, egg, limb, skin, V, type Field } from './sculpt';
import { litMaterial } from './shared';
import { card } from './trees';

const HIDE: Rgb = [0.25, 0.158, 0.094];
const MANE: Rgb = [0.12, 0.075, 0.048];
const BELLY: Rgb = [0.44, 0.35, 0.25];
const HORN: Rgb = [0.3, 0.22, 0.14];
const HOOF: Rgb = [0.035, 0.028, 0.024];

/** Where a deer bends: parent, then the joint in its parent. It faces +z. */
const DEER_RIG = [
  [-1, 0, 1.12, 0], [0, 0, 0.13, 0.44], [1, 0, 0.36, 0.3],
  [0, 0.12, -0.13, 0.42], [3, 0, -0.45, -0.02], [0, -0.12, -0.13, 0.42], [5, 0, -0.45, -0.02],
  [0, 0.12, -0.08, -0.46], [7, 0, -0.47, -0.13], [0, -0.12, -0.08, -0.46], [9, 0, -0.47, -0.13],
] as const;
const NECK = 1, HEAD = 2, LEGS = [3, 5, 7, 9];
const NEAR_DEER = 48;

interface Deer {
  root: THREE.Group;
  bones: THREE.Bone[];
  near: THREE.Object3D[];
  far: THREE.Object3D[];
  home: THREE.Vector3;
  yaw: number;
  speed: number;
  stride: number;
  mood: number;
  goal: THREE.Vector3;
  wary: number;
}

/** Everyone else who lives here. None of them mind the bunny much. */
export class Creatures {
  readonly group = new THREE.Group();
  private readonly deer: Deer[] = [];
  private readonly strider: Strider;

  constructor(private readonly game: Game, leafMat: THREE.ShaderMaterial, footfall: (at: THREE.Vector3) => void) {
    const herd = deerParts();
    for (let i = 0, tries = 0; i < 11 && tries < 900; tries++) {
      const a = hash2(tries, 1, 91) * 6.283;
      const d = 110 + hash2(tries, 2, 91) * 420;
      const [x, z] = [Math.sin(a) * d, Math.cos(a) * d];
      const { land, forest } = game;
      if (forest.density(x, z) > 0.55 || land.slopeAt(x, z) > 0.45 || land.depthAt(x, z) > -0.3) continue;
      if (this.deer.some((q) => q.home.distanceTo(V(x, 0, z)) < (i % 3 ? 6 : 90))) continue;
      const stag = i % 3 === 0;
      const { root, bones, near, far } = herd(stag);
      root.scale.setScalar(stag ? 1.1 : 0.9);
      root.position.set(x, land.heightAt(x, z), z);
      this.group.add(root);
      this.deer.push({ root, bones, near, far, home: V(x, 0, z), yaw: a, speed: 0, stride: 0, mood: hash2(i, 3) * 10, goal: V(x, 0, z), wary: 0 });
      i++;
    }
    this.strider = new Strider(game, leafMat, footfall);
    this.group.add(this.strider.group, flock());
  }

  get striderAt() {
    return this.strider.at;
  }

  update(dt: number, time: number) {
    const { land, pos, vel, mode } = this.game;
    const noise = Math.hypot(vel.x, vel.z);
    for (const d of this.deer) {
      const p = d.root.position;
      const far = Math.hypot(p.x - pos.x, p.z - pos.z);
      for (const o of d.near) o.visible = far < NEAR_DEER;
      for (const o of d.far) o.visible = far >= NEAR_DEER;
      if (far > 260) continue;
      d.mood += dt;
      const startle = noise > 5 ? 17 : 8;
      d.wary = mix(d.wary, mode === 'walk' && far < startle * 2 ? 1 : 0, ease(3, dt));
      const fleeing = mode === 'walk' && far < startle;
      if (fleeing) {
        const a = Math.atan2(p.x - pos.x, p.z - pos.z) + Math.sin(d.home.x) * 0.5;
        d.goal.set(p.x + Math.sin(a) * 26, 0, p.z + Math.cos(a) * 26);
      } else if (d.mood > 14 + (Math.abs(d.home.x) % 9)) {
        d.mood = 0;
        const a = time * 7.3 + d.home.z;
        d.goal.set(d.home.x + Math.sin(a) * 11, 0, d.home.z + Math.cos(a) * 11);
      }
      const gx = d.goal.x - p.x;
      const gz = d.goal.z - p.z;
      const left = Math.hypot(gx, gz);
      const want = left < 1.5 ? 0 : left > 14 ? 7.5 : 1.1;
      d.speed = mix(d.speed, want, ease(2, dt));
      if (d.speed > 0.1) {
        d.yaw += wrapAngle(Math.atan2(gx, gz) - d.yaw) * ease(2.5, dt);
        const nx = p.x + Math.sin(d.yaw) * d.speed * dt;
        const nz = p.z + Math.cos(d.yaw) * d.speed * dt;
        if (land.depthAt(nx, nz) < 0.2 && land.slopeAt(nx, nz) < 0.9) { p.x = nx; p.z = nz; } else d.goal.copy(p);
      }
      p.y = land.heightAt(p.x, p.z);
      d.stride += (d.speed * dt) / mix(1.1, 2.6, clamp01(d.speed / 7));
      const swing = Math.min(1, d.speed / 1.5) * mix(0.42, 0.8, clamp01(d.speed / 7));
      LEGS.forEach((leg, i) => {
        const beat = d.stride * 6.283 + (i === 0 || i === 3 ? 0 : Math.PI) + (i > 1 ? 0.5 : 0);
        d.bones[leg].rotation.x = Math.sin(beat) * swing;
        // The lower leg folds as it comes forward, fore legs back and hind legs under.
        d.bones[leg + 1].rotation.x = Math.max(0, Math.cos(beat)) * swing * (i > 1 ? 1.25 : 1.7);
      });
      const bound = clamp01((d.speed - 3) / 4);
      d.root.rotation.set(Math.sin(d.stride * 6.283) * 0.08 * bound, d.yaw, 0, 'YXZ');
      p.y += Math.abs(Math.sin(d.stride * 6.283)) * 0.3 * bound;
      const graze = smooth(0.2, 0, d.wary) * smooth(0.6, 0.1, d.speed) * smooth(-0.35, 0.2, Math.sin(time * 0.23 + d.home.x));
      const [neck, head] = [d.bones[NECK], d.bones[HEAD]];
      neck.rotation.x = mix(neck.rotation.x, graze * 1.75 - d.wary * 0.12 + Math.sin(time * 1.9 + d.home.z) * 0.03, ease(1.6, dt));
      head.rotation.x = mix(head.rotation.x, graze * -0.62 + Math.max(0, Math.sin(time * 5.3 + d.home.z)) * graze * 0.09, ease(3, dt));
      neck.rotation.y = mix(neck.rotation.y, d.wary * Math.max(-1, Math.min(1, wrapAngle(Math.atan2(pos.x - p.x, pos.z - p.z) - d.yaw))) * (fleeing ? 0 : 0.9), ease(3, dt));
    }
    this.strider.update(dt, time);
  }
}

/** Something very old and mossy that walks the valley on four legs, taller than the trees. */
class Strider {
  readonly group = new THREE.Group();
  readonly at = V(0, 0, 0);
  private readonly body = new THREE.Group();
  private readonly legs: { upper: THREE.Mesh; lower: THREE.Mesh; foot: THREE.Vector3; from: THREE.Vector3; to: THREE.Vector3; t: number; hip: THREE.Vector3 }[] = [];
  private angle = 2.2;
  private turn = 0;

  constructor(private readonly game: Game, leafMat: THREE.ShaderMaterial, private readonly footfall: (at: THREE.Vector3) => void) {
    const stone = striderMaterial();
    const body = new THREE.Mesh(striderBody(), stone);
    const eyes = new THREE.Mesh(merge([-1, 1].map((s) => at(tinted(new THREE.SphereGeometry(0.24, 20, 14), [1, 0.85, 0.5]), s * 0.92, -1.28, 19.35))), litMaterial({
      shadow: false,
      fragment: `vec3 v=normalize(uEye-p); float f=clamp(dot(n,v),0.,1.), iris=smoothstep(.55,.95,f+(texture(uNoise,vUv*vec2(6.,1.)).b-.5)*.2);
        albedo=vec3(.02,.015,.01); rough=.06; glow=mix(vec3(.12,.045,.012),vec3(1.25,.85,.36),iris)*(.75+.25*sin(uTime*.4));` }));
    this.body.add(body, eyes);
    // A small wood grows along his back, and moss hangs from his belly.
    const leaves: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 90; i++) {
      const [u, w] = [hash2(i, 1, 77) * 2 - 1, hash2(i, 2, 77) * 2 - 1];
      if (u * u + w * w > 0.85) continue;
      const y = 3.7 * Math.sqrt(1 - u * u - w * w);
      const size = 1.6 + hash2(i, 3, 77) * 2.4;
      for (let k = 0; k < 2; k++) leaves.push(at(card(i % 3 ? LEAF.maple : LEAF.fern, size, size, 0.4, 1, 0.9, 0.3), u * 6, y - 0.3, w * 9.6, 0.4, i * 2.4 + k * 1.6, 0));
    }
    for (let i = 0; i < 46; i++) {
      const [u, w] = [(hash2(i, 5, 77) * 2 - 1) * 0.85, (hash2(i, 6, 77) * 2 - 1) * 0.9];
      leaves.push(at(card(LEAF.beard, 2 + hash2(i, 7) * 1.5, 3 + hash2(i, 8) * 5, 0.01, 2, 0.8, 0.8), u * 5.6, -2.9 * Math.sqrt(Math.max(0, 1 - u * u - w * w)) + 0.3, w * 9.4, Math.PI, i * 1.3, 0));
    }
    this.body.add(new THREE.Mesh(merge(leaves), leafMat));
    this.group.add(this.body);
    const [thigh, shin] = [striderLimb(1.75, 1.05, 3), striderLimb(1, 1.45, 8, true)];
    for (const [x, z] of [[4.2, 7], [-4.2, 7], [4.2, -7], [-4.2, -7]]) {
      const [upper, lower] = [thigh, shin].map((g) => {
        const m = new THREE.Mesh(g, stone);
        this.group.add(m);
        return m;
      });
      this.legs.push({ upper, lower, foot: V(0, 0, 0), from: V(0, 0, 0), to: V(0, 0, 0), t: 1, hip: V(x, -1, z) });
    }
    this.group.traverse((o) => { o.frustumCulled = false; });
    this.place();
    for (const l of this.legs) { l.foot.copy(this.wish(l.hip, 0)); l.from.copy(l.foot); l.to.copy(l.foot); }
  }

  private place() {
    const R = 285 + Math.sin(this.angle * 3) * 55;
    this.at.set(Math.sin(this.angle) * R, 0, Math.cos(this.angle) * R);
  }

  private wish(hip: THREE.Vector3, lead: number) {
    const s = Math.sin(this.turn);
    const c = Math.cos(this.turn);
    const x = this.at.x + hip.x * 1.25 * c + (hip.z + lead) * s;
    const z = this.at.z - hip.x * 1.25 * s + (hip.z + lead) * c;
    return V(x, this.game.land.heightAt(x, z), z);
  }

  private point(m: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3) {
    m.position.copy(a);
    m.scale.set(1, a.distanceTo(b), 1);
    m.quaternion.setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize());
  }

  update(dt: number, time: number) {
    this.angle += dt * 0.0062;
    const was = this.at.clone();
    this.place();
    const dx = this.at.x - was.x;
    const dz = this.at.z - was.z;
    if (Math.hypot(dx, dz) > 0.0001) this.turn += wrapAngle(Math.atan2(dx, dz) - this.turn) * ease(0.6, dt);
    let ground = 0;
    this.legs.forEach((l, i) => {
      const wish = this.wish(l.hip, 0);
      const others = this.legs.every((o, k) => k === i || o.t >= 1);
      if (l.t >= 1 && others && l.foot.distanceTo(wish) > 5.5) { l.from.copy(l.foot); l.to.copy(this.wish(l.hip, 6.5)); l.t = 0; }
      if (l.t < 1) {
        l.t = Math.min(1, l.t + dt / 3.2);
        const k = smooth(0, 1, l.t);
        l.foot.lerpVectors(l.from, l.to, k);
        l.foot.y += Math.sin(k * Math.PI) * 5.5;
        if (l.t >= 1) this.footfall(l.foot);
      }
      ground += l.foot.y / 4;
    });
    this.body.position.set(this.at.x, mix(this.body.position.y || ground + 27, ground + 27 + Math.sin(time * 0.5) * 0.5, ease(0.8, dt)), this.at.z);
    this.body.rotation.set(Math.sin(time * 0.33) * 0.02, this.turn, Math.sin(time * 0.41) * 0.025, 'YXZ');
    this.body.updateMatrixWorld();
    for (const l of this.legs) {
      const hip = l.hip.clone().applyMatrix4(this.body.matrixWorld);
      const knee = hip.clone().lerp(l.foot, 0.48);
      knee.x += Math.sin(this.turn) * (l.hip.z > 0 ? 3 : -3) + Math.cos(this.turn) * Math.sign(l.hip.x) * 1.6;
      knee.z += Math.cos(this.turn) * (l.hip.z > 0 ? 3 : -3) - Math.sin(this.turn) * Math.sign(l.hip.x) * 1.6;
      this.point(l.upper, hip, knee);
      this.point(l.lower, knee, l.foot);
    }
  }
}

/** Makes one of the herd at a time. They share their shapes and coats, and each has its own bones. */
function deerParts() {
  const both = (f: (s: number) => Field): Field[] => [f(1), f(-1)];
  const shape = (stag: boolean) => {
    const n = stag ? 1.22 : 1;
    const trunk = all(0.12,
      egg([0, 1.12, -0.08], [0.2, 0.235, 0.52]), egg([0, 1.15, 0.36], [0.175, 0.25, 0.25]), egg([0, 1.16, -0.47], [0.175, 0.21, 0.24]),
      limb([[0, 1.18, 0.4, 0.16 * n], [0, 1.4, 0.58, 0.108 * n], [0, 1.6, 0.71, 0.083]], 0.06),
    );
    const head = all(0.035,
      egg([0, 1.665, 0.765], [0.068, 0.078, 0.1], [0.35, 0, 0]), limb([[0, 1.655, 0.81, 0.056], [0, 1.6, 0.92, 0.04], [0, 1.565, 0.985, 0.0335]], 0.02),
      ...both((s) => egg([s * 0.038, 1.69, 0.79], [0.022, 0.016, 0.035], [0.4, 0, 0])),
    );
    const ears = both((s) => egg([s * 0.138, 1.752, 0.705], [0.098, 0.04, 0.014], [0, s * 0.5, s * 0.42]));
    const legs = both((s) => all(0.05,
      limb([[s * 0.12, 1.0, 0.42, 0.098], [s * 0.12, 0.8, 0.43, 0.062], [s * 0.12, 0.55, 0.4, 0.04], [s * 0.12, 0.3, 0.41, 0.0245], [s * 0.12, 0.11, 0.41, 0.026], [s * 0.12, 0.05, 0.435, 0.03]], 0.02),
      limb([[s * 0.1, 1.08, -0.46, 0.15], [s * 0.12, 0.84, -0.41, 0.092], [s * 0.12, 0.58, -0.58, 0.04], [s * 0.12, 0.33, -0.55, 0.0265], [s * 0.12, 0.11, -0.53, 0.027], [s * 0.12, 0.05, -0.505, 0.03]], 0.025)));
    const tail = limb([[0, 1.27, -0.68, 0.035], [0, 1.15, -0.745, 0.026]]);
    return all(0.03, trunk, head, ...legs, tail, ...ears);
  };
  const weigh = (p: THREE.Vector3): [number, number, number] => {
    if (p.z > 0.4 && p.y > 1.16) return p.y > 1.52 ? [1, 2, smooth(1.52, 1.62, p.y)] : [0, 1, smooth(0.4, 0.58, p.z + (p.y - 1.3) * 0.5)];
    if (p.y > 1.02) return [0, 0, 0];
    const leg = (p.z > 0 ? 3 : 7) + (p.x > 0 ? 0 : 2);
    if (p.y > 0.68) return [0, leg, smooth(1.02, 0.84, p.y) * smooth(0.03, 0.08, Math.abs(p.x))];
    return [leg, leg + 1, smooth(0.6, 0.5, p.y)];
  };
  const skinned = (g: THREE.BufferGeometry, on: (p: THREE.Vector3) => [number, number, number]) => {
    const at = g.attributes.position;
    const [index, weight] = [new Uint16Array(at.count * 4), new Float32Array(at.count * 4)];
    const p = V(0, 0, 0);
    for (let i = 0; i < at.count; i++) {
      const [a, b, k] = on(p.fromBufferAttribute(at, i));
      index.set([a, b, 0, 0], i * 4);
      weight.set([1 - k, k, 0, 0], i * 4);
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
    return g;
  };
  const coat = (stag: boolean, cell: number, shells: number) => skinned(furred(skin(shape(stag), [-0.24, 0.045, -0.82], [0.24, 1.82, 1.04], cell), shells, (p, n) => {
    const m = 0.5 + 0.5 * fbm(p.x * 7, p.y * 7 + p.z * 5, 3, 15);
    const throat = smooth(0.35, 0.5, p.z) * smooth(1.05, 1.2, p.y) * smooth(1.6, 1.45, p.y);
    const face = smooth(0.74, 0.86, p.z) * smooth(1.45, 1.52, p.y);
    let color = blend3(HIDE, MANE, m * 0.45);
    color = blend3(color, MANE, throat * (stag ? 0.85 : 0.35) + smooth(0.6, 1, n.y) * smooth(1.2, 1.35, p.y) * 0.4 + smooth(0.7, 0.25, p.y) * 0.35);
    color = blend3(color, BELLY, Math.max(smooth(-0.4, -0.9, n.y) * smooth(0.8, 0.95, p.y), smooth(-0.62, -0.69, p.z) * smooth(0.9, 1.1, p.y)) * 0.85);
    color = blend3(color, HOOF, Math.max(smooth(0.955, 0.985, p.z) * smooth(1.5, 1.52, p.y), smooth(0.036, 0.012, Math.hypot(Math.abs(p.x) - 0.057, p.y - 1.672, p.z - 0.822))));
    color = blend3(color, BELLY, smooth(0.02, 0.012, Math.abs(p.y - 1.745)) * smooth(0.09, 0.13, Math.abs(p.x)) * smooth(0, 0.5, n.z) * 0.8);
    const low = smooth(0.75, 0.55, p.y);
    const comb = V(0, -0.8 - low, face > 0.5 ? -1.4 : -1.3 * (1 - low));
    return { color, comb, length: mix(0.03, 0.012, Math.max(low, face)) + throat * (stag ? 0.075 : 0.015) };
  }), weigh);
  const details = (stag: boolean) => {
    const claws = [[0.12, 0.445], [-0.12, 0.445], [0.12, -0.495], [-0.12, -0.495]].flatMap(([x, z]) => [-1, 1].map((s) => at(tinted(new THREE.SphereGeometry(0.03, 10, 8).scale(0.62, 1, 1.35), HOOF), x + s * 0.017, 0.026, z, 0.35, s * 0.08, 0)));
    const eyes = [-1, 1].map((s) => at(tinted(new THREE.SphereGeometry(0.019, 14, 10), [0.012, 0.008, 0.006]), s * 0.0565, 1.672, 0.822));
    const beam = (s: number) => [V(s * 0.035, 1.725, 0.755), V(s * 0.1, 1.86, 0.69), V(s * 0.225, 2.03, 0.66), V(s * 0.31, 2.22, 0.73), V(s * 0.29, 2.4, 0.83)];
    const antlers = !stag ? [] : [-1, 1].flatMap((s) => {
      const curve = new THREE.CatmullRomCurve3(beam(s));
      const tine = (k: number, dx: number, dy: number, dz: number, r: number) => {
        const a = curve.getPoint(k);
        return tube([a, a.clone().add(V(s * dx * 0.55, dy * 0.35, dz * 0.65)), a.clone().add(V(s * dx, dy, dz))], r, r * 0.2, 9, 14, [1, 1], HORN);
      };
      return [tube(beam(s), 0.0225, 0.009, 12, 40, [1, 1], HORN), at(tinted(new THREE.TorusGeometry(0.022, 0.0095, 8, 16), HORN), s * 0.04, 1.735, 0.75, 1.2, 0, 0), tine(0.05, 0.03, 0.13, 0.24, 0.0135), tine(0.22, 0.09, 0.14, 0.19, 0.012), tine(0.52, 0.02, 0.15, 0.17, 0.0125), tine(0.86, 0.12, 0.15, -0.06, 0.01), tine(0.86, -0.1, 0.16, 0.05, 0.0095)];
    });
    const head = skinned(merge([...eyes, ...antlers]), () => [HEAD, HEAD, 0]);
    return { head, hooves: skinned(merge(claws), (p) => { const leg = (p.z > 0 ? 3 : 7) + (p.x > 0 ? 0 : 2); return [leg + 1, leg + 1, 0]; }) };
  };
  const horn = litMaterial({
    vertexHead: SKIN.vertexHead, vertex: SKIN.vertex, fragmentHead: DENT,
    fragment: `float eye=step(vColor.r,.02), g=texture(uNoise,vUv*vec2(3.,2.5)).b, k=texture(uNoise,vUv*vec2(6.,7.)).a; albedo=vColor*mix(mix(.45,1.7,g),1.,eye); rough=mix(.55,.05,eye);
      n=mix(dent((g*.004+k*.002)*(1.-eye),n,p),n,eye);`,
  });
  horn.vertexColors = true;
  const [fine, plain] = [furMaterial({ shells: 14, near: 4, fine: 330, ticked: 0.25, sheen: 0.14, skinned: true, lift: 1.6 }), furMaterial({ shells: 3, fine: 90, ticked: 0, sheen: 0.14, skinned: true, lift: 1.6 })];
  const made = [true, false].map((stag) => ({ near: coat(stag, 0.0165, 14), far: coat(stag, 0.036, 3), ...details(stag) }));
  return (stag: boolean) => {
    const root = new THREE.Group();
    const bones = DEER_RIG.map(([, x, y, z]) => { const b = new THREE.Bone(); b.position.set(x, y, z); return b; });
    DEER_RIG.forEach(([parent], i) => (parent < 0 ? root : bones[parent]).add(bones[i]));
    root.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(bones);
    const hang = (g: THREE.BufferGeometry, m: THREE.Material) => {
      const mesh = new THREE.SkinnedMesh(g, m);
      // Told by hand, as asking the skin for its bounds would walk every point.
      mesh.boundingSphere = new THREE.Sphere(V(0, 1.2, 0.1), 1.9);
      root.add(mesh);
      mesh.bind(skeleton, new THREE.Matrix4());
      return mesh;
    };
    const { near, far, head, hooves } = made[stag ? 0 : 1];
    hang(head, horn);
    return { root, bones, near: [hang(near, fine), hang(hooves, horn)], far: [hang(far, plain)] };
  };
}

/** Crows, or something like them, turning about the high crags. */
function flock() {
  const n = 34;
  // Half a bird: body, tail, then the wing in two lengths with its fingers.
  const half = [[0, 0.42], [0.05, 0.3], [0, -0.16], [0, -0.16], [0.05, 0.3], [0.07, -0.12], [0, -0.16], [0.07, -0.12], [0.13, -0.46], [0, -0.16], [0.13, -0.46], [0, -0.5],
    [0.05, 0.26], [0.46, 0.33], [0.07, -0.12], [0.07, -0.12], [0.46, 0.33], [0.46, -0.1], [0.46, 0.33], [0.74, 0.2], [0.46, -0.1], [0.46, -0.1], [0.74, 0.2], [0.76, -0.02],
    [0.74, 0.2], [1.02, 0.02], [0.76, 0.08], [0.76, 0.1], [1.0, -0.12], [0.76, 0], [0.76, 0.03], [0.93, -0.22], [0.7, -0.06]];
  const pos: number[] = [];
  const seed: number[] = [];
  for (let i = 0; i < n; i++) for (const s of [-1, 1]) for (const [x, z] of half) {
    pos.push(s * x, 0, z);
    seed.push(i / n, hash2(i, 5), hash2(i, 6));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 3));
  const mesh = new THREE.Mesh(g, litMaterial({
    side: THREE.DoubleSide, shadow: false, unlit: true, attributes: { aSeed: 'vec3' },
    vertex: /* glsl */ `
      float band=floor(aSeed.y*3.), dir=mod(band,2.)<.5?1.:-1., a=uTime*(.05+band*.012)*dir+band*2.1+aSeed.x*.7+sin(uTime*.23+aSeed.z*6.)*.05;
      vec3 c=vec3(sin(band*2.4)*170.,122.+band*22.,cos(band*2.4)*170.), f=vec3(cos(a),0.,-sin(a))*dir, r=vec3(f.z,0.,-f.x); float R=95.+band*45.+aSeed.z*22.;
      float effort=smoothstep(-.3,.5,sin(uTime*.6+aSeed.y*9.)), t=uTime*(7.+aSeed.z*2.)+aSeed.x*50., x=abs(position.x), far=max(0.,x-.46);
      float lift=x*(sin(t)*effort*.55+.16)+far*(sin(t-.9)*effort*.7-.1);
      p=c+vec3(sin(a)*R,sin(uTime*.4+aSeed.y*20.)*5.+aSeed.z*9.,cos(a)*R)+r*position.x*(1.-abs(sin(t))*effort*.12)+f*position.z+vec3(0.,lift-uNight*400.,0.);
      vMisc.x=lift;`,
    fragment: 'glow=uSkyCol*(.045+.03*clamp(vMisc.x+.3,0.,1.));',
  }));
  mesh.frustumCulled = false;
  return mesh;
}

/** Old stone under moss, as deep as the ages he has stood about in. */
const striderMaterial = () => {
  const m = litMaterial({
    pass: { vIn: 'vec3' }, // Each leg is stretched between its joints, which would lay its normals flat.
    vertex: 'vIn=position*vec3(1.,length(M[1].xyz),1.); n=normalize(mat3(M)*(normal/vec3(dot(M[0].xyz,M[0].xyz),dot(M[1].xyz,M[1].xyz),dot(M[2].xyz,M[2].xyz))));',
    fragment: /* glsl */ `
      vec3 up=n; Scan s=scan3(S_CLIFF,vIn*.21,n); float deep=vColor.r;
      float broad=texture(uNoise,vIn.xz*.045+vIn.y*.03).g, sprig=texture(uNoise,vIn.xz*.9+vIn.y*.7).b;
      float grown=smoothstep(.36,.8,up.y*.62+.33+(broad-.5)*.5+(sprig-.5)*.35+(1.-s.height)*.25+deep*.12), lump=mossLump(vIn.xz*1.3+vIn.y*.4);
      albedo=s.albedo*vec3(.72,.76,.74)*mix(1.,.45,deep); n=s.n; rough=s.rough; open=s.open*mix(1.,.5,deep);
      albedo=mix(albedo,mossOf(lump,sprig,broad),grown); n=normalize(mix(n,up+(vec3(sprig,lump,broad)-.5)*.55,grown)); rough=mix(rough,.92,grown); open=mix(open,mix(.5,1.,lump),grown);
      // Water finds its way down his sides.
      float run=smoothstep(.62,.78,texture(uNoise,vec2(vIn.x*.21+vIn.z*.19,vIn.y*.02)).b)*(1.-grown); rough=mix(rough,.2,run*.8); albedo*=1.-run*.35;
      thin=grown*.3; soak(albedo,rough,uWet*.6,.4);`,
  });
  m.vertexColors = true;
  return m;
};

const weathered = (f: Field, size: number, deep: number): Field => (x, y, z) => {
  const d = f(x, y, z);
  if (d > deep * 4) return d;
  const crack = Math.abs(noise2(x * size + y * size * 0.7, z * size - y * size * 0.5, 131));
  return d + (0.35 - Math.min(0.35, crack * 2.2)) * deep * 1.6 - noise2(x * size * 2.3 + z * size, y * size * 2.3 - z * size, 132) * deep * 0.7;
};
const deepness = (g: THREE.BufferGeometry, smoothForm: Field, deep: number) => {
  const p = g.attributes.position;
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) c[i * 3] = clamp01(-smoothForm(p.getX(i), p.getY(i), p.getZ(i)) / deep);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
};

/** Boulders settled into the shape of a beast: a long back, heavy shoulders, and a low patient head. */
function striderBody() {
  const pairs = (f: (s: number) => Field) => [f(1), f(-1)];
  const form = all(1.5,
    egg([0, 0, 0], [5.6, 3.3, 9.2]), egg([0, 1.3, 3.4], [4.6, 3, 4.8]), egg([0, 0.9, -5], [4.5, 3, 4.6]),
    ...pairs((s) => egg([s * 3.9, -0.1, 6.6], [2.5, 3, 2.7], [0, 0, s * 0.3])), ...pairs((s) => egg([s * 3.8, -0.3, -6.8], [2.5, 2.8, 2.7])),
    limb([[0, 0.6, 7.6, 2.7], [0, 1.6, 11.8, 1.95], [0, 0.9, 14.8, 1.5], [0, -0.9, 17.1, 1.2]], 0.8),
  );
  const head = all(0.45,
    egg([0, -1.35, 18.2], [1.28, 1.15, 1.7], [0.45, 0, 0]), egg([0, -2.05, 19.7], [0.92, 0.72, 1.2], [0.55, 0, 0]),
    ...pairs((s) => egg([s * 0.82, -0.86, 19.1], [0.52, 0.3, 0.7], [0.5, s * 0.3, s * -0.25])),
    ...pairs((s) => limb([[s * 0.9, -0.5, 17.8, 0.34], [s * 1.8, 0.5, 17.1, 0.36], [s * 2.1, 1.9, 17.3, 0.3]], 0.1)),
  );
  const whole = all(0.7, form, head);
  const eyes = (x: number, y: number, z: number) => Math.hypot(Math.abs(x) - 0.98, y + 1.28, z - 19.42) - 0.3;
  const f = weathered(whole, 0.42, 0.5);
  return deepness(skin((x, y, z) => Math.max(f(x, y, z), -eyes(x, y, z)), [-7.5, -4.8, -11], [7.5, 5.6, 21.6], 0.27), whole, 0.45);
}

/** One length of a leg, a metre tall so that it can be stretched between two joints. Roots grip the foot. */
function striderLimb(r0: number, r1: number, seed: number, foot = false) {
  const LONG = 13;
  const form = all(0.8,
    limb([[0, 0, 0, r0], [0.25, LONG * 0.45, 0.1, (r0 + r1) * 0.42], [0, LONG, 0, r1]], 0.8),
    egg([0, 0.4, 0], [r0 * 1.15, 1.5, r0 * 1.15]), egg([0.1, LONG * 0.62, 0.2], [r1 * 1.05, 1.6, r1]),
    ...(foot ? Array.from({ length: 6 }, (_, i) => { const a = i * 1.047; return limb([[Math.sin(a) * 0.5, LONG - 2.6, Math.cos(a) * 0.5, 0.5], [Math.sin(a) * 1.5, LONG - 0.7, Math.cos(a) * 1.5, 0.42], [Math.sin(a) * 2.35, LONG + 0.1, Math.cos(a) * 2.35, 0.25]], 0.3); }) : []),
  );
  const f = weathered((x, y, z) => form(x, y, z), 0.6 + seed * 0.01, 0.34);
  const wide = foot ? 3 : 2.6;
  return deepness(skin(f, [-wide, -2, -wide], [wide, LONG + 1.7, wide], 0.23), form, 0.3).scale(1, 1 / LONG, 1);
}
