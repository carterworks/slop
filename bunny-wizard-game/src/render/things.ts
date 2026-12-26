import * as THREE from 'three';
import type { V3 } from '../core/math';
import { natureOf, tempoOf, type Body } from '../game/bodies';
import { EYE, type Game } from '../game/game';
import { lookOf, middle, type Effect } from '../game/magic';
import type { Plant } from '../game/plants';
import { RUNES, sum } from '../game/runes';
import type { Prop } from '../game/trials';
import { HOOP_R } from '../game/trials';
import type { Rgb } from './kit';
import { RUNE_COLOR } from './runes';
import { STUFF } from './stuff';

const CAP = 3000;
const FAR = 300;

/** One model, drawn many times. It is filled afresh every frame from whatever the game holds. */
class Shape {
  readonly mesh: THREE.InstancedMesh;
  private readonly look = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private n = 0;

  constructor([g, m]: [THREE.BufferGeometry, THREE.ShaderMaterial]) {
    g.setAttribute('aLook', this.look);
    this.mesh = new THREE.InstancedMesh(g, m, CAP);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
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
    this.mesh.visible = this.n > 0;
    for (const [a, size] of [[this.mesh.instanceMatrix, 16], [this.look, 4]] as const) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * size);
      a.needsUpdate = true;
    }
  }
}

/** Untouched by magic: a material shows its own colours. */
const PLAIN: Rgb = [1, 1, 1];
const AMBER: Rgb = [1, 0.62, 0.16];
const FIRE: Rgb = [1, 0.42, 0.1];
const COLD: Rgb = [0.5, 0.78, 0.95];
const LEAF: Rgb = [0.075, 0.15, 0.04];

/** Everything loose, grown, lit or laid out afresh each day. */
export class Things {
  readonly group = new THREE.Group();
  private readonly shapes = Object.fromEntries(Object.entries(STUFF).map(([k, make]) => [k, new Shape(make())]));
  /** How far each stone has rolled over. */
  private readonly rolled = new Map<number, { q: THREE.Quaternion; x: number; z: number }>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly turn = new THREE.Euler();

  constructor(private readonly game: Game) {
    for (const s of Object.values(this.shapes)) this.group.add(s.mesh);
  }

  private put(shape: string, x: number, y: number, z: number, sx: number, sy: number, sz: number, c: Rgb, glow = 0, rx = 0, ry = 0, rz = 0) {
    this.q.setFromEuler(this.turn.set(rx, ry, rz, 'YXZ'));
    this.shapes[shape].put(this.m.compose(new THREE.Vector3(x, y, z), this.q, new THREE.Vector3(sx, sy, sz)), c, glow);
  }

  private chest(at: V3, open: boolean, turn = 0) {
    this.put('chest', at.x, at.y, at.z, 1, 1, 1, PLAIN, open ? 0.7 : 0, 0, turn);
  }

  private prop(p: Prop, time: number) {
    const { at, r, h } = p;
    if (p.gone) return;
    if (p.kind === 'pillar') this.put('pillar', at.x, at.y + h / 2 - 1, at.z, r, h + 2, r, PLAIN);
    else if (p.kind === 'plate') {
      this.put('disc', at.x, at.y + 0.04 - p.state * 0.09, at.z, r, 0.24, r, PLAIN);
      for (const k of p.need > 1 ? [0.92, 0.7, 0.48] : [0.92]) this.put('hoop', at.x, at.y + 0.165 - p.state * 0.09, at.z, r * k, r * k, 1, AMBER, 0.25 + p.state * 1.6, Math.PI / 2);
    } else if (p.kind === 'bars') {
      for (let i = 0; i < 10; i++) this.put('bar', at.x + Math.sin(i * 0.6283) * r, at.y + h / 2 - 0.1, at.z + Math.cos(i * 0.6283) * r, 0.045, h, 0.045, PLAIN);
      for (const y of [0.12, h * 0.5, h - 0.25]) for (let i = 0; i < 10; i++) this.put('bar', at.x + Math.sin((i + 0.5) * 0.6283) * r * 0.95, at.y + y, at.z + Math.cos((i + 0.5) * 0.6283) * r * 0.95, 0.03, r * 0.63, 0.05, PLAIN, 0, 0, (i + 0.5) * 0.6283, Math.PI / 2);
    } else if (p.kind === 'thorn') {
      const down = p.burn * p.burn * 0.5;
      const c: Rgb = p.state ? COLD : p.burn ? FIRE : PLAIN;
      for (let i = 0; i < 34; i++) {
        const a = i * 2.4;
        const d = r * (0.35 + (i % 5) * 0.17);
        const tall = h * (0.3 + ((i * 7) % 10) * 0.085);
        const wide = 0.9 + ((i * 3) % 7) * 0.2;
        this.put('briar', at.x + Math.sin(a) * d, at.y - down, at.z + Math.cos(a) * d, wide, tall, wide, c, p.burn ? 0.7 : p.state ? 0.06 : 0, 0, a * 1.7 + (p.burn ? Math.sin(time * 9 + i) * 0.2 : 0), Math.sin(i * 1.3) * 0.75);
      }
      if (p.burn) for (let i = 0; i < 9; i++) this.flame(at.x + Math.sin(i * 2.1) * r * 0.8, at.y + 0.2 + (i % 3) * 0.5 - down * 0.5, at.z + Math.cos(i * 2.1) * r * 0.8, 0.45);
    } else if (p.kind === 'ice') for (const [i, k] of [1, 0.72, 0.55, 0.62].entries()) {
      const a = at.x + i * 2.1;
      const d = i ? r * 0.5 : 0;
      this.put('berg', at.x + Math.sin(a) * d, at.y + h * k * 0.42, at.z + Math.cos(a) * d, r * (i ? 0.6 : 0.95), h * k * 0.6, r * (i ? 0.6 : 0.95), PLAIN, 0, Math.sin(i * 2) * 0.16, a, Math.cos(i * 3) * 0.16);
    } else if (p.kind === 'brazier') {
      this.put('brazier', at.x, at.y, at.z, r / 0.4, h, r / 0.4, PLAIN);
      if (p.state) { this.flame(at.x, at.y + h * 0.95, at.z, 0.3); this.flame(at.x + 0.1, at.y + h * 0.95, at.z - 0.08, 0.2); }
    }
  }

  private line(a: V3, b: V3, c: Rgb, thick: number, glow: number, shape = 'rod') {
    const d = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
    const l = d.length();
    if (l < 0.01) return;
    this.q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(l));
    this.shapes[shape].put(this.m.compose(new THREE.Vector3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), this.q, new THREE.Vector3(thick, l, thick)), c, glow);
  }

  /** Rolls a stone's picture by as much ground as it has covered. */
  private roll(b: Body): THREE.Quaternion {
    let k = this.rolled.get(b.id);
    if (!k) {
      k = { q: new THREE.Quaternion().setFromEuler(new THREE.Euler(b.treasure ? 0.1 : b.id, b.id * 2.4, 0)), x: b.at.x, z: b.at.z };
      this.rolled.set(b.id, k);
    }
    const dx = b.at.x - k.x;
    const dz = b.at.z - k.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.0005 && d < 4) k.q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(dz / d, 0, -dx / d), d / b.r));
    k.x = b.at.x;
    k.z = b.at.z;
    return k.q;
  }

  private body(b: Body, time: number) {
    const { at, r, h } = b;
    if (b.kind === 'chest') return this.chest(at, true, b.id);
    const t = b.treasure;
    let c = PLAIN;
    let glow = 0;
    const toward = (to: Rgb) => { c = c === PLAIN ? to : [(c[0] + to[0]) / 2, (c[1] + to[1]) / 2, (c[2] + to[2]) / 2]; };
    if (b.kind !== 'ice') {
      const own = natureOf(b);
      // A treasure shows only what has been done to it: its own nature is written on it.
      if (b.tempoLeft > 0 && b.tempo !== tempoOf(own.tempo)) { toward(b.tempo < 1 ? RUNE_COLOR.slow : RUNE_COLOR.speed); glow = 0.12; }
      if (b.weigh !== own.weigh) toward(b.weigh > own.weigh ? [0.1, 0.075, 0.06] : [0.85, 0.83, 0.74]);
      if (b.temp !== own.temp) { toward(b.temp > own.temp ? FIRE : COLD); glow = b.temp > 0 ? 0.5 + b.temp * 0.35 + Math.sin(time * 5) * 0.08 : 0.08; }
    }
    const y = at.y + h / 2;
    if (b.kind === 'ice') this.put('floe', at.x, y, at.z, r, h, r, PLAIN, 0, 0, b.id);
    else if (b.kind === 'crate') this.put('crate', at.x, y, at.z, r * 1.55, h, r * 1.55, c, glow, 0, b.id);
    else if (b.flat) this.put('slab', at.x, y, at.z, r, h * 0.55, r, c, glow, 0, b.id);
    else {
      const what = t ? RUNES.indexOf(t.natures[0]) + (t.natures[1] ? 8 * (RUNES.indexOf(t.natures[1]) + 1) : 0) : glow;
      this.shapes[t ? 'runed' : 'rock'].put(this.m.compose(new THREE.Vector3(at.x, y, at.z), this.roll(b), new THREE.Vector3(r, h * 0.53, r)), c, what);
    }
    if (b.burn) for (let i = 0; i < 5; i++) this.flame(at.x + Math.sin(i * 1.7) * r * 0.6, at.y + h * 0.5, at.z + Math.cos(i * 1.7) * r * 0.6, 0.42);
  }

  /** Stands over it so that it can be found from the roof, and grows with distance as the fog eats it. */
  private beacon(b: Body, eye: THREE.Vector3) {
    const far = Math.hypot(b.at.x - eye.x, b.at.z - eye.z);
    // Up close the stone is its own light, and the beam would show as a post cut out of the fog.
    const near = Math.min(1, Math.max(0, (far - 28) / 40));
    if (!near) return;
    b.treasure!.natures.forEach((n, i) => {
      const wide = Math.min(3, 0.15 + far * 0.01) * near;
      this.put('beacon', b.at.x + i * wide * 2, b.at.y + b.h + 35, b.at.z, wide, 70, wide, RUNE_COLOR[n], 0.9 + far * 0.022);
    });
  }

  private flame(x: number, y: number, z: number, r: number) {
    // Its size rides along in the blue, for the shader to know how far up it a point is.
    this.put('flame', x, y, z, r, r * 1.6, r, [1, 1, r * 1.6], 1);
  }

  private plant(p: Plant, time: number) {
    const [root] = p.nodes;
    const { x, y, z } = root.at;
    this.put('orb', x, y + 0.06, z, 0.11, 0.13, 0.11, [0.45, 0.95, 0.35], 0.5 + Math.sin(time * 2 + p.id) * 0.25);
    for (let k = 0; k < 5; k++) this.put('leaf', x, y + 0.04, z, 0.3, 0.42, 0.42, LEAF, 0.02, 0.75, p.id + k * 1.2566);
    for (let i = 1; i < p.nodes.length; i++) {
      const n = p.nodes[i];
      const char = Math.min(1, n.burn * 0.8);
      const c: Rgb = p.brittle ? [2.6, 3.6, 4.2] : [1 - char * 0.9, 1 - char * 0.92, 1 - char * 0.92];
      this.line(p.nodes[i - 1].at, n.at, c, n.r, 0, 'limb');
      if (!n.burn && !p.brittle) for (const k of [0, 1]) {
        const a = i * 2.4 + k * 2.9;
        const size = 0.32 + n.r * 0.5;
        this.put('leaf', n.at.x + Math.sin(a) * n.r * 0.8, n.at.y, n.at.z + Math.cos(a) * n.r * 0.8, size, size * 1.25, size, LEAF, 0, 1.1 + Math.sin(time * 1.4 + i) * 0.07, a);
      }
      if (n.burn > 0.05 && i % 2) this.flame(n.at.x, n.at.y, n.at.z, 0.16 + n.r * 1.15);
    }
  }

  private effect(e: Effect) {
    const { at } = e;
    const k = e.age / e.life;
    if (e.kind === 'beam') {
      const g = this.game;
      const f = { x: -Math.sin(g.yaw), z: -Math.cos(g.yaw) };
      this.line({ x: g.pos.x + f.x * 0.6 - f.z * 0.25, y: g.pos.y + 0.75, z: g.pos.z + f.z * 0.6 + f.x * 0.25 }, at, RUNE_COLOR[e.rune], 0.035 * (1 - k), 2.5);
    } else if (e.kind === 'fire') for (let i = 0; i < 5; i++) this.flame(at.x + Math.sin(i * 1.26) * e.r * 0.5, at.y, at.z + Math.cos(i * 1.26) * e.r * 0.5, 0.42 * (1 - k * k));
    else if (e.kind === 'trench') {
      // The water stands up along both sides of the gap.
      const turn = Math.atan2(e.dir.x, e.dir.z);
      const deep = 3;
      for (const s of [-1, 1]) this.put('water', at.x + e.dir.x * e.h / 2 + e.dir.z * e.r * s, at.y - deep / 2 - 0.03, at.z + e.dir.z * e.h / 2 - e.dir.x * e.r * s, 0.08, deep, e.h, PLAIN, 0, 0, turn);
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
    this.put('orb', from.x, from.y, from.z, size * 0.07, size * 0.07, size * 0.07, c, 1.6);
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
        this.put('orb', t.chest.x, t.chest.y, t.chest.z, 0.16, 0.16, 0.16, [0.6, 0.9, 1], 3);
        continue;
      }
      if (t.kind !== 'sunken') this.chest(t.chest, t.open, t.id);
      // A small light over whatever is still unopened, which swells with distance so that it survives the fog.
      const far = Math.hypot(t.chest.x - eye.x, t.chest.z - eye.z);
      const s = Math.min(0.34, 0.04 + far * 0.0024);
      const up = t.kind === 'perch' || t.kind === 'sunken' ? 1.6 : 4.2;
      const over = Math.max(t.chest.y, g.land.waterAt(t.chest.x, t.chest.z));
      this.put('orb', t.chest.x, over + up + Math.sin(time * 1.3 + t.id) * 0.12, t.chest.z, s, s * 1.5, s, AMBER, 4);
    }
    for (const b of g.bodies) if (near(b.at)) this.body(b, time);
    for (const b of g.treasures) if (near(b.at, 700)) this.beacon(b, eye);
    for (const p of g.plants) if (near(p.nodes[0].at, 190)) this.plant(p, time);
    for (const e of g.effects) this.effect(e);
    this.arrow(eye);
    for (const s of Object.values(this.shapes)) s.end();
  }
}
