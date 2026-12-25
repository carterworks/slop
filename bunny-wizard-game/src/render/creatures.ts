import * as THREE from 'three';
import { clamp01, ease, hash2, mix, smooth, wrapAngle } from '../core/math';
import type { Game } from '../game/game';
import { at, loft, merge, tinted, tube, type Rgb } from './kit';
import { LEAF } from './leaves';
import { litMaterial, U } from './shared';
import { card } from './trees';
import { propMaterial } from './tower';
import { ROCK_FRAGMENT, weld } from './undergrowth';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const HIDE: Rgb = [0.21, 0.125, 0.07];
const BELLY: Rgb = [0.42, 0.32, 0.22];
const HORN: Rgb = [0.34, 0.27, 0.19];

interface Deer {
  root: THREE.Group;
  neck: THREE.Group;
  legs: THREE.Group[];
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
  private readonly birds: THREE.Points | THREE.Mesh;

  constructor(private readonly game: Game, leafMat: THREE.ShaderMaterial, footfall: (at: THREE.Vector3) => void) {
    const mat = propMaterial();
    const model = this.deerParts();
    for (let i = 0, tries = 0; i < 11 && tries < 900; tries++) {
      const a = hash2(tries, 1, 91) * 6.283;
      const d = 110 + hash2(tries, 2, 91) * 420;
      const [x, z] = [Math.sin(a) * d, Math.cos(a) * d];
      const { land, forest } = game;
      if (forest.density(x, z) > 0.55 || land.slopeAt(x, z) > 0.45 || land.depthAt(x, z) > -0.3) continue;
      if (this.deer.some((q) => q.home.distanceTo(V(x, 0, z)) < (i % 3 ? 6 : 90))) continue;
      const root = new THREE.Group();
      const neck = new THREE.Group();
      neck.position.set(0, 1.28, 0.5);
      neck.add(new THREE.Mesh(i % 3 === 0 ? model.stag : model.doe, mat));
      root.add(new THREE.Mesh(model.body, mat), neck);
      const legs = [[0.15, 0.44], [-0.15, 0.44], [0.15, -0.46], [-0.15, -0.46]].map(([lx, lz]) => {
        const g = new THREE.Group();
        g.position.set(lx, 0.98, lz);
        g.add(new THREE.Mesh(model.leg, mat));
        root.add(g);
        return g;
      });
      root.scale.setScalar(i % 3 === 0 ? 1.12 : 0.9);
      this.group.add(root);
      this.deer.push({ root, neck, legs, home: V(x, 0, z), yaw: a, speed: 0, stride: 0, mood: hash2(i, 3) * 10, goal: V(x, 0, z), wary: 0 });
      root.position.set(x, land.heightAt(x, z), z);
      i++;
    }
    this.strider = new Strider(game, leafMat, footfall);
    this.group.add(this.strider.group);
    this.birds = this.flock();
    this.group.add(this.birds);
  }

  private deerParts() {
    const lie = (g: THREE.BufferGeometry) => at(g, 0, 0, 0, Math.PI / 2, 0, 0);
    const body = merge([
      at(lie(loft([{ y: -0.72, rx: 0.05, color: BELLY }, { y: -0.62, rx: 0.19, rz: 0.22, color: HIDE }, { y: -0.3, rx: 0.23, rz: 0.27, color: HIDE }, { y: 0.15, rx: 0.21, rz: 0.27, color: HIDE }, { y: 0.48, rx: 0.2, rz: 0.29, color: HIDE }, { y: 0.66, rx: 0.1, rz: 0.17, color: HIDE }], 18, { smooth: 4 })), 0, 1.16, 0),
      at(tinted(new THREE.SphereGeometry(0.07, 8, 6).scale(0.7, 1.4, 0.7), BELLY), 0, 1.2, -0.74),
    ]);
    const head = [
      at(loft([{ y: -0.12, rx: 0.13, rz: 0.17, color: HIDE }, { y: 0.25, rx: 0.095, rz: 0.12, color: HIDE }, { y: 0.55, rx: 0.075, rz: 0.09, color: HIDE }], 14, { smooth: 3 }), 0, 0, 0, 0.55, 0, 0),
      at(loft([{ y: -0.13, rx: 0.06, color: HIDE }, { y: 0, rx: 0.085, rz: 0.095, color: HIDE }, { y: 0.14, rx: 0.06, rz: 0.065, color: HIDE }, { y: 0.27, rx: 0.042, rz: 0.042, color: BELLY }, { y: 0.31, rx: 0.02, color: [0.03, 0.025, 0.02] }], 14, { smooth: 3 }), 0, 0.55, 0.36, 1.75, 0, 0),
      ...[-1, 1].map((s) => at(tinted(new THREE.SphereGeometry(0.05, 8, 6).scale(0.55, 1.9, 0.3), HIDE), s * 0.12, 0.65, 0.29, -0.3, 0, -s * 1.05)),
      ...[-1, 1].map((s) => at(tinted(new THREE.SphereGeometry(0.014, 8, 6), [0.01, 0.01, 0.01]), s * 0.071, 0.575, 0.42)),
    ];
    const antlers = [-1, 1].flatMap((s) => [
      tube([V(s * 0.04, 0.62, 0.3), V(s * 0.17, 0.85, 0.18), V(s * 0.3, 1.08, 0.22), V(s * 0.24, 1.3, 0.34)], 0.021, 0.008, 6, 14, [1, 1], HORN),
      ...[[0.12, 0.76, 0.24], [0.24, 0.95, 0.19], [0.3, 1.1, 0.23]].map(([x, y, z]) => tube([V(s * x, y, z), V(s * (x + 0.02), y + 0.1, z + 0.1), V(s * (x + 0.05), y + 0.2, z + 0.13)], 0.013, 0.004, 5, 6, [1, 1], HORN)),
    ]);
    const leg = loft([{ y: 0.08, rx: 0.09, rz: 0.12, color: HIDE }, { y: -0.25, rx: 0.05, rz: 0.065, color: HIDE }, { y: -0.5, rx: 0.032, rz: 0.036, color: HIDE }, { y: -0.88, rx: 0.024, color: HIDE }, { y: -0.92, rx: 0.036, color: [0.05, 0.04, 0.035] }, { y: -0.99, rx: 0.04, color: [0.05, 0.04, 0.035] }], 10, { smooth: 2 });
    return { body, leg, doe: merge(head.map((g) => g.clone())), stag: merge([...head, ...antlers]) };
  }

  private flock() {
    const n = 34;
    const pos: number[] = [];
    const seed: number[] = [];
    for (let i = 0; i < n; i++) for (const s of [-1, 1]) {
      pos.push(0, 0, 0.34, 0, 0, -0.3, s, 0, -0.12);
      for (let k = 0; k < 3; k++) seed.push(i / n, hash2(i, 5), hash2(i, 6));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 3));
    const m = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: { uTime: U.uTime, uSkyCol: U.uSkyCol, uNight: U.uNight },
      vertexShader: /* glsl */ `in vec3 aSeed; uniform float uTime,uNight; void main(){
        float group=floor(aSeed.y*3.), a=uTime*(.05+group*.012)*(mod(group,2.)<.5?1.:-1.)+group*2.1+aSeed.x*.7+sin(uTime*.23+aSeed.z*6.)*.05;
        vec3 c=vec3(sin(group*2.4)*170.,122.+group*22.,cos(group*2.4)*170.); float R=95.+group*45.+aSeed.z*22.;
        float dir=mod(group,2.)<.5?1.:-1.; vec3 f=vec3(cos(a),0.,-sin(a))*dir, r=vec3(f.z,0.,-f.x);
        vec3 p=c+vec3(sin(a)*R,sin(uTime*.4+aSeed.y*20.)*5.+aSeed.z*9.,cos(a)*R);
        float beat=sin(uTime*(8.+aSeed.z*2.)+aSeed.x*50.)*smoothstep(-.3,.5,sin(uTime*.6+aSeed.y*9.));
        vec3 q=position*1.05; p+=r*q.x+f*q.z+vec3(0.,abs(q.x)*(beat*.62+.16),0.); p.y-=uNight*400.;
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`,
      fragmentShader: 'out vec4 o; uniform vec3 uSkyCol; void main(){ o=vec4(uSkyCol*.07,1.); }',
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.userData.noShadow = true;
    return mesh;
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
      d.legs.forEach((l, i) => { l.rotation.x = Math.sin(d.stride * 6.283 + (i === 0 || i === 3 ? 0 : Math.PI) + (i > 1 ? 0.5 : 0)) * swing; });
      const bound = clamp01((d.speed - 3) / 4);
      d.root.rotation.set(Math.sin(d.stride * 6.283) * 0.08 * bound, d.yaw, 0, 'YXZ');
      p.y += Math.abs(Math.sin(d.stride * 6.283)) * 0.3 * bound;
      const graze = smooth(0.2, 0, d.wary) * smooth(0.6, 0.1, d.speed) * smooth(-0.35, 0.2, Math.sin(time * 0.23 + d.home.x));
      d.neck.rotation.x = mix(d.neck.rotation.x, graze * 1.5 + Math.sin(time * 1.9 + d.home.z) * 0.04, ease(1.6, dt));
      d.neck.rotation.y = mix(d.neck.rotation.y, d.wary * Math.max(-1, Math.min(1, wrapAngle(Math.atan2(pos.x - p.x, pos.z - p.z) - d.yaw))) * (fleeing ? 0 : 0.9), ease(3, dt));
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
    const stone = litMaterial({ fragment: ROCK_FRAGMENT.replace('n.y*.55', 'n.y*.95+.12') });
    stone.vertexColors = true;
    const hull = new THREE.IcosahedronGeometry(1, 5);
    const p = hull.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const v = V(p.getX(i), p.getY(i), p.getZ(i));
      const lump = 1 + Math.sin(v.x * 5 + v.z * 3) * 0.05 + Math.sin(v.y * 6 + v.x * 4) * 0.05 + Math.sin(v.z * 9 - v.y * 5) * 0.03;
      p.setXYZ(i, v.x * 6.2 * lump, v.y * (v.y > 0 ? 3.8 : 3.1) * lump, v.z * 10 * lump);
    }
    hull.computeVertexNormals();
    this.body.add(new THREE.Mesh(tinted(weld(hull), [0.9, 0.95, 0.85]), stone));
    const neck = tube([V(0, 0, 8.5), V(0, 1.5, 12.5), V(0, 0.8, 15.5), V(0, -1.4, 17.6)], 2.1, 1.1, 14, 16, [1, 1], [0.9, 0.95, 0.85]);
    const head = at(tinted(new THREE.SphereGeometry(1.5, 18, 14).scale(0.85, 0.8, 1.5), [0.9, 0.95, 0.85]), 0, -1.8, 18.6, 0.5, 0, 0);
    this.body.add(new THREE.Mesh(merge([neck, head]), stone));
    const eyes = new THREE.Mesh(merge([-1, 1].map((s) => at(tinted(new THREE.SphereGeometry(0.17, 10, 8), [1, 0.85, 0.5]), s * 1.13, -1.35, 19.4))), litMaterial({ shadow: false, fragment: 'albedo=vec3(0.); glow=vec3(1.1,.85,.4)*(.7+.3*sin(uTime*.4));' }));
    this.body.add(eyes);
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
    for (const [x, z] of [[4.2, 7], [-4.2, 7], [4.2, -7], [-4.2, -7]]) {
      const limb = (r0: number, r1: number) => {
        const m = new THREE.Mesh(loft([{ y: 0, rx: r0 }, { y: 0.45, rx: (r0 + r1) / 2.3 }, { y: 1, rx: r1 }], 12, { smooth: 5, shape: (a, k) => 1 + Math.sin(a * 3 + k * 9) * 0.1 }), stone);
        this.group.add(m);
        return m;
      };
      this.legs.push({ upper: limb(1.7, 1), lower: limb(1, 1.25), foot: V(0, 0, 0), from: V(0, 0, 0), to: V(0, 0, 0), t: 1, hip: V(x, -1, z) });
    }
    this.group.traverse((o) => { o.frustumCulled = false; });
    this.group.children[0].children[0].userData.big = true;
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
