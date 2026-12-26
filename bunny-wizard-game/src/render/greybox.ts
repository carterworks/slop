import * as THREE from 'three';
import type { V3 } from '../core/math';
import type { Body } from '../game/bodies';
import { EYE, type Game } from '../game/game';
import { lookOf, middle, type Effect } from '../game/magic';
import type { Plant } from '../game/plants';
import { sum } from '../game/runes';
import type { Prop } from '../game/trials';
import { HOOP_R } from '../game/trials';
import { tinted, type Rgb } from './kit';
import { RUNE_COLOR } from './runes';
import { litMaterial } from './shared';

const CAP = 3000;
const FAR = 300;

/** One plain solid, drawn many times. It is filled afresh every frame from whatever the game holds. */
class Shape {
  readonly mesh: THREE.InstancedMesh;
  private readonly look = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private n = 0;

  constructor(g: THREE.BufferGeometry) {
    const m = litMaterial({
      vertex: 'vMisc=aLook;', side: THREE.DoubleSide,
      fragment: 'vec4 q=texture(uNoise,p.xz*.4+p.y*.3); albedo=vMisc.rgb*mix(.75,1.15,q.g); glow=vMisc.rgb*vMisc.a; gloss=.2;',
    });
    for (const q of [m, m.userData.shadow as THREE.ShaderMaterial]) q.vertexShader = q.vertexShader.replace('void main(){', 'in vec4 aLook;\nvoid main(){');
    g.setAttribute('aLook', this.look);
    this.mesh = new THREE.InstancedMesh(g, m, CAP);
    this.mesh.frustumCulled = false;
  }

  begin() {
    this.n = 0;
  }

  put(m: THREE.Matrix4, c: Rgb, glow: number) {
    if (this.n >= CAP) return;
    this.mesh.setMatrixAt(this.n, m);
    this.look.setXYZW(this.n++, c[0], c[1], c[2], glow);
  }

  end() {
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = this.look.needsUpdate = true;
  }
}

const STONE: Rgb = [0.3, 0.33, 0.36];
const WOOD: Rgb = [0.4, 0.27, 0.15];
const AMBER: Rgb = [1, 0.62, 0.16];
const IRON: Rgb = [0.12, 0.13, 0.16];
const FIRE: Rgb = [1, 0.42, 0.1];
const ICE: Rgb = [0.5, 0.78, 0.95];
const VINE: Rgb = [0.16, 0.3, 0.1];
const LEAF: Rgb = [0.3, 0.55, 0.16];

/** Everything new, as plain shapes, until the game is worth dressing up. */
export class Greybox {
  readonly group = new THREE.Group();
  private readonly shapes = {
    ball: new Shape(tinted(new THREE.IcosahedronGeometry(1, 3), [1, 1, 1])),
    box: new Shape(tinted(new THREE.BoxGeometry(1, 1, 1), [1, 1, 1])),
    post: new Shape(tinted(new THREE.CylinderGeometry(1, 1, 1, 20), [1, 1, 1])),
    cone: new Shape(tinted(new THREE.ConeGeometry(1, 1, 16), [1, 1, 1])),
    hoop: new Shape(tinted(new THREE.TorusGeometry(1, 0.045, 8, 40), [1, 1, 1])),
  };
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly turn = new THREE.Euler();

  constructor(private readonly game: Game) {
    for (const s of Object.values(this.shapes)) this.group.add(s.mesh);
  }

  private put(shape: keyof Greybox['shapes'], x: number, y: number, z: number, sx: number, sy: number, sz: number, c: Rgb, glow = 0, rx = 0, ry = 0, rz = 0) {
    this.q.setFromEuler(this.turn.set(rx, ry, rz, 'YXZ'));
    this.shapes[shape].put(this.m.compose(new THREE.Vector3(x, y, z), this.q, new THREE.Vector3(sx, sy, sz)), c, glow);
  }

  private chest(at: V3, open: boolean) {
    this.put('box', at.x, at.y + 0.26, at.z, 0.8, 0.52, 0.56, WOOD);
    this.put('box', at.x, at.y + 0.44, at.z, 0.84, 0.1, 0.6, AMBER, open ? 0.7 : 0.15);
  }

  private prop(p: Prop, time: number) {
    const { at, r, h } = p;
    if (p.gone) return;
    if (p.kind === 'pillar') this.put('post', at.x, at.y + h / 2 - 1, at.z, r, h + 2, r, STONE);
    else if (p.kind === 'plate') {
      this.put('post', at.x, at.y + 0.06 - p.state * 0.1, at.z, r, 0.24, r, p.state ? AMBER : STONE, p.state * 0.5);
      this.put('hoop', at.x, at.y + 0.1, at.z, r + 0.14, r + 0.14, p.need > 1 ? 4 : 1.4, AMBER, 0.25, Math.PI / 2);
    } else if (p.kind === 'bars') for (let i = 0; i < 10; i++) this.put('post', at.x + Math.sin(i * 0.6283) * r, at.y + h / 2, at.z + Math.cos(i * 0.6283) * r, 0.07, h, 0.07, IRON);
    else if (p.kind === 'thorn') {
      const c: Rgb = [0.13, 0.08, 0.1];
      const down = p.burn * p.burn * 0.5;
      for (let i = 0; i < 22; i++) {
        const a = i * 2.4;
        const d = r * (0.55 + (i % 5) * 0.12);
        this.put('box', at.x + Math.sin(a) * d, at.y - down + h * (0.1 + ((i * 7) % 10) * 0.085), at.z + Math.cos(a) * d, 0.11, 0.11, 2.2, c, 0, i * 1.7 + (p.burn ? Math.sin(time * 9 + i) * 0.35 : 0), a + 1.3 + p.burn * 0.8, 0);
      }
    } else if (p.kind === 'ice') this.put('box', at.x, at.y + h / 2, at.z, r * 1.7, h, r * 1.7, ICE, 0.12, 0, at.x);
    else if (p.kind === 'brazier') {
      this.put('post', at.x, at.y + h * 0.4, at.z, 0.14, h * 0.8, 0.14, IRON);
      this.put('post', at.x, at.y + h * 0.86, at.z, r, 0.28, r, IRON);
      if (p.state) this.put('ball', at.x, at.y + h + 0.16, at.z, 0.26, 0.42 + Math.sin(time * 13 + at.x) * 0.06, 0.26, FIRE, 3);
    }
  }

  private line(a: V3, b: V3, c: Rgb, thick: number, glow: number) {
    const d = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
    const l = d.length();
    if (l < 0.01) return;
    this.q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(l));
    this.shapes.post.put(this.m.compose(new THREE.Vector3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), this.q, new THREE.Vector3(thick, l, thick)), c, glow);
  }

  private body(b: Body, time: number) {
    const { at, r, h } = b;
    if (b.kind === 'chest') return this.chest(at, true);
    if (b.kind === 'treasure') return this.treasure(b, time);
    let c = b.kind === 'crate' ? WOOD : b.kind === 'ice' ? ICE : STONE;
    let glow = b.kind === 'ice' ? 0.12 : 0;
    const toward = (to: Rgb, k: number) => { c = [c[0] + (to[0] - c[0]) * k, c[1] + (to[1] - c[1]) * k, c[2] + (to[2] - c[2]) * k]; };
    if (b.kind !== 'ice') {
      if (b.tempo !== 1) { toward(b.tempo < 1 ? RUNE_COLOR.slow : RUNE_COLOR.speed, 0.6); glow = 0.12; }
      if (b.weigh) toward(b.weigh > 0 ? [0.1, 0.075, 0.06] : [0.85, 0.83, 0.74], 0.75);
      if (b.temp) { toward(b.temp > 0 ? FIRE : ICE, 0.8); glow = b.temp > 0 ? 0.35 + b.temp * 0.25 + Math.sin(time * 5) * 0.08 : 0.1; }
    }
    const y = at.y + h / 2;
    if (b.flat || b.kind === 'ice') this.put('post', at.x, y, at.z, r, h, r, c, glow, 0, b.id);
    else if (b.kind === 'crate') this.put('box', at.x, y, at.z, r * 1.55, h, r * 1.55, c, glow, 0, b.id);
    else this.put('ball', at.x, at.y + h * 0.47, at.z, r, h * 0.56, r, c, glow, at.z * 0.6, 0, at.x * 0.6);
    if (b.burn) for (let i = 0; i < 4; i++) this.flame(at.x + Math.sin(i * 1.7) * r * 0.6, at.y + h * 0.9, at.z + Math.cos(i * 1.7) * r * 0.6, 0.3, time + i);
  }

  private treasure(b: Body, time: number) {
    const { at, r, h } = b;
    const y = at.y + h / 2;
    this.put('ball', at.x, y, at.z, r, h / 2, r, STONE, 0, at.z / r, 0, -at.x / r);
    b.treasure!.natures.forEach((n, i) => {
      const c = RUNE_COLOR[n];
      for (const k of [0, 1.571]) this.put('hoop', at.x, y, at.z, r * 1.01, r * 1.01, r * 1.6, c, 1.3 + Math.sin(time * 1.7 + i) * 0.3, at.z / r, k + i * 0.6, -at.x / r);
    });
  }

  /** Stands over it so that it can be found from the roof, and grows with distance as the fog eats it. */
  private beacon(b: Body, eye: THREE.Vector3) {
    const far = Math.hypot(b.at.x - eye.x, b.at.z - eye.z);
    const { natures } = b.treasure!;
    natures.forEach((n, i) => {
      const tall = 70;
      const wide = Math.min(1.1, 0.02 + far * 0.0032);
      this.put('post', b.at.x + i * wide * 2.4, b.at.y + b.h + 0.6 + tall / 2, b.at.z, wide, tall, wide, RUNE_COLOR[n], 1.5 + far * 0.02);
    });
  }

  private flame(x: number, y: number, z: number, r: number, time: number) {
    this.put('ball', x, y, z, r, r * (1.5 + Math.sin(time * 13 + x * 5) * 0.4), r, FIRE, 2.4);
  }

  private plant(p: Plant, time: number) {
    const [root] = p.nodes;
    const { x, y, z } = root.at;
    this.put('ball', x, y, z, 0.2, 0.17, 0.2, [0.5, 0.95, 0.35], 0.5 + Math.sin(time * 2 + p.id) * 0.2);
    for (const k of [-1, 1]) this.put('ball', x + 0.14 * k, y + 0.26, z, 0.16, 0.035, 0.09, LEAF, 0.2, 0, p.id, 0.6 * k);
    for (let i = 1; i < p.nodes.length; i++) {
      const n = p.nodes[i];
      const char = Math.min(1, n.burn * 0.8);
      const c: Rgb = p.brittle ? [0.62, 0.8, 0.85] : [VINE[0] * (1 - char), VINE[1] * (1 - char), VINE[2] * (1 - char)];
      this.line(p.nodes[i - 1].at, n.at, c, n.r, 0.03);
      const a = i * 2.4;
      if (!n.burn && !p.brittle) this.put('ball', n.at.x + Math.sin(a) * n.r * 1.3, n.at.y + n.r * 0.3, n.at.z + Math.cos(a) * n.r * 1.3, 0.2 + n.r * 0.25, 0.03, 0.12 + n.r * 0.2, LEAF, 0.05, 0.4, a);
      if (n.burn > 0.05 && i % 2) this.flame(n.at.x, n.at.y + 0.2, n.at.z, 0.12 + n.r * 1.15, time + i);
    }
  }

  private effect(e: Effect) {
    const { at } = e;
    const k = e.age / e.life;
    if (e.kind === 'beam') {
      const g = this.game;
      const f = { x: -Math.sin(g.yaw), z: -Math.cos(g.yaw) };
      this.line({ x: g.pos.x + f.x * 0.6 - f.z * 0.25, y: g.pos.y + 0.75, z: g.pos.z + f.z * 0.6 + f.x * 0.25 }, at, RUNE_COLOR[e.rune], 0.035 * (1 - k), 2.5);
    } else if (e.kind === 'fire') for (let i = 0; i < 5; i++) this.flame(at.x + Math.sin(i * 1.26) * e.r * 0.6, at.y + 0.2, at.z + Math.cos(i * 1.26) * e.r * 0.6, 0.3 * (1 - k * k), e.age + i);
    else if (e.kind === 'trench') {
      // The water stands up along both sides of the gap.
      const turn = Math.atan2(e.dir.x, e.dir.z);
      const deep = 3;
      for (const s of [-1, 1]) this.put('box', at.x + e.dir.x * e.h / 2 + e.dir.z * e.r * s, at.y - deep / 2 - 0.03, at.z + e.dir.z * e.h / 2 - e.dir.x * e.r * s, 0.08, deep, e.h, [0.05, 0.13, 0.16], 0.12, 0, turn);
    }
  }

  /** Which way the spell will go, while he is still choosing. A pull points in, since things come from there. */
  private arrow(eye: THREE.Vector3) {
    const g = this.game;
    const { aiming, arrow: d } = g;
    if (!aiming || !d) return;
    const [lead] = sum(g.wand!.slots);
    const c = RUNE_COLOR[lead];
    const b = aiming.hit?.body;
    const look = lookOf(g);
    const him = g.mode === 'glide' ? { x: g.pos.x, y: g.pos.y + 0.6, z: g.pos.z } : { x: g.pos.x + look.x * 2.6, y: g.pos.y + EYE + look.y * 2.6 - 0.25, z: g.pos.z + look.z * 2.6 };
    const from = b ? middle(b) : aiming.hit ? aiming.hit.at : him;
    const size = Math.min(3.5, Math.max(0.45, eye.distanceTo(new THREE.Vector3(from.x, from.y, from.z)) * 0.2));
    const start = b ? b.r * 0.9 : size * 0.12;
    const at = (k: number) => ({ x: from.x + d.x * k, y: from.y + d.y * k, z: from.z + d.z * k });
    this.line(at(start), at(start + size), c, size * 0.045, 1.6);
    const inward = lead === 'pull';
    const tip = at(inward ? start : start + size);
    this.q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(d.x, d.y, d.z).multiplyScalar(inward ? -1 : 1));
    this.shapes.cone.put(this.m.compose(new THREE.Vector3(tip.x, tip.y, tip.z), this.q, new THREE.Vector3(size * 0.15, size * 0.36, size * 0.15)), c, 1.6);
    this.put('ball', from.x, from.y, from.z, size * 0.07, size * 0.07, size * 0.07, c, 1.6);
  }

  update(time: number, eye: THREE.Vector3) {
    const g = this.game;
    const near = (p: V3, d = FAR) => Math.abs(p.x - eye.x) < d && Math.abs(p.z - eye.z) < d;
    for (const s of Object.values(this.shapes)) s.begin();

    for (const t of g.trials) {
      if (t.kind === 'rings') {
        if (!t.taken) t.hoops.forEach((h, i) => {
          if (!near(h) || i < t.next) return;
          const to = t.hoops[i + 1] ?? h;
          const from = t.hoops[i - 1] ?? { x: 0, z: 0 };
          this.put('hoop', h.x, h.y, h.z, HOOP_R, HOOP_R, HOOP_R, AMBER, i === t.next ? 1.4 : 0.5, 0, Math.atan2(to.x - from.x, to.z - from.z));
        });
        continue;
      }
      if (!near(t.at)) continue;
      for (const p of t.props) this.prop(p, time);
      if (t.taken) continue;
      if (t.kind === 'wisp') {
        this.put('ball', t.chest.x, t.chest.y, t.chest.z, 0.24, 0.24, 0.24, [0.6, 0.9, 1], 3);
        continue;
      }
      if (t.kind !== 'sunken') this.chest(t.chest, t.open);
      // A small light over whatever is still unopened, which swells with distance so that it survives the fog.
      const far = Math.hypot(t.chest.x - eye.x, t.chest.z - eye.z);
      const s = Math.min(0.5, 0.07 + far * 0.0035);
      const up = t.kind === 'perch' || t.kind === 'sunken' ? 1.6 : 4.2;
      const over = Math.max(t.chest.y, g.land.waterAt(t.chest.x, t.chest.z));
      this.put('ball', t.chest.x, over + up + Math.sin(time * 1.3 + t.id) * 0.12, t.chest.z, s, s * 1.5, s, AMBER, 4);
    }
    for (const b of g.bodies) if (near(b.at)) this.body(b, time);
    for (const b of g.treasures) if (near(b.at, 700)) this.beacon(b, eye);
    for (const p of g.plants) if (near(p.nodes[0].at, 190)) this.plant(p, time);
    for (const e of g.effects) this.effect(e);
    this.arrow(eye);
    for (const s of Object.values(this.shapes)) s.end();
  }
}
