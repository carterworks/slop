import * as THREE from 'three';
import { clamp, ease, hash2, smooth, type V3 } from '../core/math';
import type { Body } from '../game/bodies';
import { EYE, type Game } from '../game/game';
import { lookOf, middle, type Effect } from '../game/magic';
import type { Plant } from '../game/plants';
import { RUNES, sum } from '../game/runes';
import type { Prop } from '../game/trials';
import { HOOP_R } from '../game/trials';
import type { Rgb } from './kit';
import { RUNE_COLOR } from './runes';
import { HINGE, type Kind, type Stuff } from './stuff';
import { freshness, Vines } from './vines';

const CAP = 2000;
const FAR = 300;

/** One model at its levels of detail, drawn many times. It is filled afresh every frame from whatever the game holds. */
class Shape {
  readonly meshes: THREE.InstancedMesh[];
  private readonly looks: THREE.InstancedBufferAttribute[];

  constructor(private readonly kind: Kind) {
    this.looks = kind.lods.map(() => new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4).setUsage(THREE.DynamicDrawUsage));
    this.meshes = kind.lods.map((g, i) => {
      g.setAttribute('aLook', this.looks[i]);
      const mesh = new THREE.InstancedMesh(g, kind.material, CAP);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      return mesh;
    });
  }

  begin() {
    for (const m of this.meshes) m.count = 0;
  }

  put(m: THREE.Matrix4, eye: THREE.Vector3, look: readonly number[]) {
    const e = m.elements;
    const d = Math.hypot(e[12] - eye.x, e[13] - eye.y, e[14] - eye.z);
    const lod = this.kind.far.findIndex((far) => d < far);
    const i = lod < 0 ? this.kind.lods.length - 1 : lod;
    const mesh = this.meshes[i];
    if (mesh.count >= CAP) return;
    mesh.setMatrixAt(mesh.count, m);
    this.looks[i].setXYZW(mesh.count++, look[0], look[1] ?? 0, look[2] ?? 0, look[3] ?? 0);
  }

  end() {
    this.meshes.forEach((mesh, i) => {
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) return;
      for (const [a, size] of [[mesh.instanceMatrix, 16], [this.looks[i], 4]] as const) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, mesh.count * size);
        a.needsUpdate = true;
      }
    });
  }
}

const AMBER: Rgb = [1, 0.62, 0.22];
const NONE = [0, 0, 0, 0] as const;
/** How far time has been turned for something: 1 for each time it was hurried, -1 for each time slowed. */
const paceOf = (tempo: number) => (tempo > 1 ? (tempo - 1) / 0.9 : Math.log(tempo) / Math.log(5));

/** What a loose thing's picture remembers between frames. */
interface Memory {
  /** How far it has rolled over. */
  q: THREE.Quaternion;
  x: number;
  z: number;
  /** Heat, weight and pace as they show, which lag behind what they are. */
  dial: [number, number, number];
}

/** Everything loose, grown, lit or laid out afresh each day. */
export class Things {
  readonly group = new THREE.Group();
  /** The part of it that is only light and air. */
  readonly air = new THREE.Group();
  private readonly shapes: Record<keyof Stuff, Shape>;
  private readonly vines = new Vines();
  private readonly known = new Map<number, Memory>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly turn = new THREE.Euler();
  private readonly at = new THREE.Vector3();
  private readonly size = new THREE.Vector3();
  private eye = new THREE.Vector3();
  private time = 0;

  constructor(private readonly game: Game, stuff: Stuff) {
    this.shapes = Object.fromEntries(Object.entries(stuff).map(([k, kind]) => [k, new Shape(kind)])) as Record<keyof Stuff, Shape>;
    for (const [k, s] of Object.entries(this.shapes)) (stuff[k as keyof Stuff].material.userData.air ? this.air : this.group).add(...s.meshes);
    this.group.add(this.vines.mesh);
  }

  private set(shape: keyof Stuff, x: number, y: number, z: number, sx: number, sy: number, sz: number, look: readonly number[]) {
    this.shapes[shape].put(this.m.compose(this.at.set(x, y, z), this.q, this.size.set(sx, sy, sz)), this.eye, look);
  }

  private put(shape: keyof Stuff, x: number, y: number, z: number, sx: number, sy: number, sz: number, look: readonly number[] = NONE, rx = 0, ry = 0, rz = 0) {
    this.q.setFromEuler(this.turn.set(rx, ry, rz, 'YXZ'));
    this.set(shape, x, y, z, sx, sy, sz, look);
  }

  private glow(p: V3, r: number, c: Rgb, bright: number, tall = 1) {
    this.put('glow', p.x, p.y, p.z, r, r * tall, r, [...c, bright]);
  }

  private flame(x: number, y: number, z: number, r: number, bright = 1) {
    this.put('flame', x, y, z, r, r * 1.5, r, [(x * 0.71 + z * 0.37) % 1, bright]);
  }

  private chest(at: V3, open: boolean, turn = 0) {
    if (Math.hypot(at.x - this.eye.x, at.z - this.eye.z) > 140) return;
    this.put('chest', at.x, at.y, at.z, 1, 1, 1, NONE, 0, turn);
    const lift = open ? -0.42 - Math.sin(this.time * 0.9 + turn) * 0.015 : 0;
    this.put('lid', at.x + Math.sin(turn) * HINGE.z, at.y + HINGE.y, at.z + Math.cos(turn) * HINGE.z, 1, 1, 1, NONE, lift, turn);
    if (open) this.glow({ x: at.x + Math.sin(turn) * 0.24, y: at.y + 0.47, z: at.z + Math.cos(turn) * 0.24 }, 0.62, AMBER, 0.42 + Math.sin(this.time * 1.7 + turn) * 0.05, 0.55);
  }

  private prop(p: Prop) {
    const { at, r, h } = p;
    if (p.gone) return;
    const { time } = this;
    if (p.kind === 'pillar') {
      const n = Math.round((h + 1.4) / 1.25);
      const tall = (h + 1.4) / n;
      for (let i = 0; i < n; i++) {
        const v = hash2(i, p.at.x, 7) - 0.5;
        const last = i === n - 1;
        this.put('drum', at.x + (last ? 0 : v * 0.12), at.y + h - tall * (n - 0.5 - i), at.z + (last ? 0 : (hash2(i, p.at.z, 8) - 0.5) * 0.12), r * (1.02 + v * 0.05), tall, r * (1.02 + v * 0.05), [0, 0, 0, i + ((p.at.x * 0.13) % 5)], last ? 0 : v * 0.03, i * 2.1 + p.at.x);
      }
    } else if (p.kind === 'plate') this.put('plate', at.x, at.y + 0.02 - p.state * 0.09, at.z, r, 0.3, r, [p.state, p.need > 1 ? 3 : 1, r]);
    else if (p.kind === 'bars') this.put('cage', at.x, at.y, at.z, r / 1.25, h / 3.2, r / 1.25);
    else if (p.kind === 'thorn') {
      const gone = smooth(0.2, 2.6, p.burn) * 1.15;
      this.put('briar', at.x, at.y, at.z, r * 1.38, h * 1.02, r * 1.38, [p.state ? -1 : Math.min(1, p.burn * 1.5), gone], 0, at.x);
      const hot = Math.min(1, p.burn * 1.4) * (1 - smooth(1.7, 2.6, p.burn));
      if (hot) for (let i = 0; i < 15; i++) { const d = r * (0.25 + (i % 4) * 0.3); this.flame(at.x + Math.sin(i * 2.4) * d, at.y + 0.1 + (i % 3) * 0.55, at.z + Math.cos(i * 2.4) * d, 0.34 + (i % 4) * 0.09, hot * 0.8); }
    } else if (p.kind === 'ice') for (const [i, k] of [1, 0.6, 0.42, 0.52].entries()) {
      const a = at.x + i * 2.1;
      const d = i ? r * 0.72 : 0;
      this.put('berg', at.x + Math.sin(a) * d, at.y + h * k * 0.4, at.z + Math.cos(a) * d, r * (i ? 0.5 : 0.98), h * k * 0.64, r * (i ? 0.5 : 0.98), NONE, Math.sin(i * 2) * 0.16, a, Math.cos(i * 3) * 0.16);
    } else if (p.kind === 'brazier') {
      this.put('brazier', at.x, at.y, at.z, r / 0.4, h / 1.3, r / 0.4, [p.state ? 1 : 0], 0, at.x);
      if (!p.state) return;
      const y = at.y + h * 0.9;
      for (const [i, s] of [0.34, 0.27, 0.22, 0.19].entries()) this.flame(at.x + Math.sin(i * 2.2 + 1) * 0.13 * Math.min(1, i), y, at.z + Math.cos(i * 2.2 + 1) * 0.13 * Math.min(1, i), s, 0.95);
      this.glow({ x: at.x, y: y + 0.35, z: at.z }, 1.6 + Math.sin(time * 11 + at.x) * 0.05, [1, 0.42, 0.12], 0.32);
    }
  }

  /** Rolls a stone's picture by as much ground as it has covered, and lets what was done to it come up slowly. */
  private recall(b: Body, dt: number): Memory {
    let k = this.known.get(b.id);
    if (!k) {
      k = { q: new THREE.Quaternion().setFromEuler(new THREE.Euler(b.treasure ? 0.08 : 0, b.id * 2.4, b.treasure ? -0.06 : 0)), x: b.at.x, z: b.at.z, dial: [b.temp, b.weigh, paceOf(b.tempo)] };
      this.known.set(b.id, k);
    }
    const dx = b.at.x - k.x;
    const dz = b.at.z - k.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.0005 && d < 4 && !b.flat && b.kind !== 'ice' && b.kind !== 'crate') k.q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(dz / d, 0, -dx / d), d / b.r));
    k.x = b.at.x;
    k.z = b.at.z;
    const to = [b.temp, b.weigh, paceOf(b.tempo)];
    for (let i = 0; i < 3; i++) k.dial[i] += (to[i] - k.dial[i]) * ease(2.2, dt);
    return k;
  }

  private body(b: Body, dt: number) {
    const { at, r, h } = b;
    if (b.kind === 'chest') return this.chest(at, true, b.id);
    const { time } = this;
    const y = at.y + h / 2;
    const k = this.recall(b, dt);
    const t = b.treasure;
    if (b.kind === 'ice') { this.put('pan', at.x, y, at.z, r, h, r, NONE, 0, b.id); return; }
    if (b.kind === 'crate') this.put('crate', at.x, y, at.z, r * 1.55, h, r * 1.55, [...k.dial, Math.min(1, b.burn / 2.4)], 0, b.id);
    else if (b.flat) this.put('slab', at.x, y, at.z, r * 1.05, h * 0.55, r * 1.05, k.dial, 0, b.id);
    else {
      const which = t ? RUNES.indexOf(t.natures[0]) + (t.natures[1] ? 8 * (RUNES.indexOf(t.natures[1]) + 1) : 0) : 0;
      this.q.copy(k.q);
      this.set(t ? 'runed' : b.id % 2 ? 'rockA' : 'rockB', at.x, y, at.z, r * 1.02, h * 0.53, r * 1.02, [...k.dial, which]);
    }
    // Whatever is light lifts a few small stones along with it.
    const airy = clamp(-k.dial[1], 0, 1);
    if (airy > 0.05 && Math.abs(at.x - this.eye.x) + Math.abs(at.z - this.eye.z) < 70) for (let i = 0; i < 9; i++) {
      const u = hash2(i, b.id, 3);
      const a = i * 2.4 + time * (0.1 + u * 0.12);
      const d = r * (1.2 + u * 0.55);
      const s = 0.025 + hash2(i, b.id, 4) ** 2 * 0.07;
      this.put('pebble', at.x + Math.sin(a) * d, y + (hash2(i, b.id, 5) - 0.6) * h * airy + Math.sin(time * 0.7 + i) * 0.05, at.z + Math.cos(a) * d, s, s * 0.75, s, NONE, time * 0.2 + i, a, i);
    }
    if (b.burn) for (let i = 0; i < 9; i++) this.flame(at.x + Math.sin(i * 2.4) * r * 0.62, at.y + h * (0.15 + (i % 3) * 0.36), at.z + Math.cos(i * 2.4) * r * 0.62, 0.42 + (i % 4) * 0.07, Math.min(1, b.burn * 2));
  }

  /** Stands over it so that it can be found from the roof, and grows with distance as the fog eats it. */
  private beacon(b: Body) {
    const far = Math.hypot(b.at.x - this.eye.x, b.at.z - this.eye.z);
    // Up close the stone is its own light, and the beam would stand in his way.
    const near = clamp((far - 28) / 40, 0, 1);
    if (!near) return;
    const wide = Math.min(6, 0.6 + far * 0.016) * near;
    const { natures } = b.treasure!;
    natures.forEach((n, i) => {
      const off = (i - (natures.length - 1) / 2) * wide * 2.2;
      this.put('shaft', b.at.x + off, b.at.y + b.h + 42, b.at.z, wide, 86, wide, [...RUNE_COLOR[n], (1.6 + far * 0.04) * near]);
    });
  }

  private plant(p: Plant) {
    const { time } = this;
    const { x, y, z } = p.nodes[0].at;
    const cold = p.brittle > 0 ? 1 : 0;
    if (p.nodes.length === 1) this.glow({ x, y: y + 0.16, z }, 0.3, [0.55, 0.95, 0.4], 0.4 + Math.sin(time * 1.6 + p.id) * 0.12);
    for (let k = 0; k < 7; k++) { const s = 0.22 + hash2(k, p.id, 2) * 0.16; this.put('leaf', x, y - 0.02, z, s, s * 1.3, s, [0, cold, hash2(k, p.id), k > 4 ? 0.7 : 0.1], k > 4 ? 0.25 : 0.7 + hash2(k, p.id, 1) * 0.35, p.id + k * 2.4); }
    const close = Math.abs(x - this.eye.x) + Math.abs(z - this.eye.z) < 90;
    for (let i = 1; i < p.nodes.length; i++) {
      const n = p.nodes[i];
      const char = Math.min(1, n.burn * 0.9);
      const fresh = freshness(p, i);
      const curl = 1 - char * 0.6;
      if (n.burn < 1.6) for (let k = 0; k < (close ? 5 : 2); k++) {
        const u = hash2(i * 7 + k, p.id, 6);
        const a = i * 2.4 + k * 1.9 + u;
        const s = (0.2 + u * 0.16 + n.r * 0.18) * (1 - fresh * 0.55) * curl;
        const off = (hash2(i * 7 + k, p.id, 9) - 0.5) * 0.5;
        const m = p.nodes[i - 1].at;
        this.put('leaf', n.at.x + (n.at.x - m.x) * off + Math.sin(a) * n.r * 0.92, n.at.y + (n.at.y - m.y) * off, n.at.z + (n.at.z - m.z) * off + Math.cos(a) * n.r * 0.92, s, s * 1.2, s, [char, cold, u, fresh * 0.8], 0.95 + u * 0.7 + Math.sin(time * 1.4 + i + k) * 0.05, a);
      }
      if (n.burn > 0.05) { this.flame(n.at.x, n.at.y - 0.1, n.at.z, 0.2 + n.r * 0.95, Math.min(1, n.burn * 3) * (1 - smooth(1.5, 2.2, n.burn)) * 0.8); }
    }
  }

  private effect(e: Effect) {
    const { at } = e;
    const k = e.age / e.life;
    if (e.kind === 'beam') {
      const g = this.game;
      const f = { x: -Math.sin(g.yaw), z: -Math.cos(g.yaw) };
      this.line('beam', { x: g.pos.x + f.x * 0.6 - f.z * 0.25, y: g.pos.y + 0.75, z: g.pos.z + f.z * 0.6 + f.x * 0.25 }, at, 0.32, RUNE_COLOR[e.rune], 1.5 * (1 - k) ** 1.5);
    } else if (e.kind === 'fire') {
      const live = Math.min(1, e.age * 3) * (1 - smooth(0.8, 1, k));
      for (let i = 0; i < 8; i++) { const d = e.r * (i ? 0.35 + (i % 3) * 0.22 : 0); this.flame(at.x + Math.sin(i * 2.4) * d, at.y - 0.05, at.z + Math.cos(i * 2.4) * d, (0.5 - (i % 4) * 0.06) * (0.6 + 0.4 * live), live); }
      this.glow({ x: at.x, y: at.y + 0.5, z: at.z }, 2.6, [1, 0.4, 0.11], 0.3 * live);
    } else if (e.kind === 'trench') {
      // The water stands up along both sides of the gap.
      const deep = 3;
      for (const s of [-1, 1]) this.put('wall', at.x + e.dir.x * e.h / 2 + e.dir.z * e.r * s, at.y - deep / 2 + 0.06, at.z + e.dir.z * e.h / 2 - e.dir.x * e.r * s, 1, deep, e.h, NONE, 0, Math.atan2(e.dir.x, e.dir.z));
    }
  }

  private line(shape: 'beam' | 'arrow', a: V3, b: V3, wide: number, c: Rgb, bright: number) {
    const d = this.size.set(b.x - a.x, b.y - a.y, b.z - a.z);
    const l = d.length();
    if (l < 0.01) return;
    this.q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(l));
    this.set(shape, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, wide, l, wide, [...c, bright]);
  }

  /** Which way the spell will go, while he is still choosing. A pull points in, since things come from there. */
  private arrow() {
    const g = this.game;
    const { aiming, arrow: d } = g;
    if (!aiming || !d) return;
    const [lead] = sum(g.wand!.slots);
    const c = RUNE_COLOR[lead];
    const b = aiming.hit?.body;
    const look = lookOf(g);
    const him = g.mode === 'glide' ? { x: g.pos.x, y: g.pos.y + 0.6, z: g.pos.z } : { x: g.pos.x + look.x * 2.6, y: g.pos.y + EYE + look.y * 2.6 - 0.25, z: g.pos.z + look.z * 2.6 };
    const from = b ? middle(b) : aiming.hit ? aiming.hit.at : him;
    const size = Math.min(3.5, Math.max(0.45, this.eye.distanceTo(new THREE.Vector3(from.x, from.y, from.z)) * 0.2));
    const start = b ? b.r * 0.9 : size * 0.12;
    const at = (k: number) => ({ x: from.x + d.x * k, y: from.y + d.y * k, z: from.z + d.z * k });
    const [foot, tip] = [at(start), at(start + size * 1.35)];
    if (lead === 'pull') this.line('arrow', tip, foot, size * 0.2, c, 1.3);
    else this.line('arrow', foot, tip, size * 0.2, c, 1.3);
    this.glow(from, size * 0.4, c, 0.55);
  }

  update(time: number, eye: THREE.Vector3) {
    const g = this.game;
    const dt = clamp(time - this.time, 0, 0.1);
    this.time = time;
    this.eye = eye;
    const near = (p: V3, d = FAR) => Math.abs(p.x - eye.x) < d && Math.abs(p.z - eye.z) < d;
    for (const s of Object.values(this.shapes)) s.begin();

    for (const t of g.trials) {
      if (t.kind === 'rings') {
        if (!t.taken) t.hoops.forEach((h, i) => {
          if (!near(h) || i < t.next) return;
          const to = t.hoops[i + 1] ?? h;
          const from = t.hoops[i - 1] ?? { x: 0, z: 0 };
          const turn = Math.atan2(to.x - from.x, to.z - from.z);
          const look = [i === t.next ? 1.5 : 0.8];
          this.put('ring', h.x, h.y, h.z, HOOP_R, HOOP_R, HOOP_R, look, 0, turn);
          this.put('ringMotes', h.x, h.y, h.z, HOOP_R, HOOP_R, HOOP_R, look, 0, turn);
        });
        continue;
      }
      if (!near(t.at)) continue;
      for (const p of t.props) this.prop(p);
      if (t.taken) continue;
      if (t.kind === 'wisp') {
        this.glow(t.chest, 1.1, [0.5, 0.82, 1], 1.3 + Math.sin(time * 2.3 + t.id) * 0.15);
        this.glow({ x: t.chest.x + Math.sin(time * 1.9) * 0.2, y: t.chest.y + Math.sin(time * 2.7) * 0.13, z: t.chest.z + Math.cos(time * 1.9) * 0.2 }, 0.3, [0.7, 0.9, 1], 0.8);
        continue;
      }
      if (t.kind !== 'sunken') this.chest(t.chest, t.open, t.id);
      // A small light over whatever is still unopened, which swells with distance so that it survives the fog.
      const far = Math.hypot(t.chest.x - eye.x, t.chest.z - eye.z);
      const s = Math.min(3.2, 0.4 + far * 0.022);
      const up = t.kind === 'perch' || t.kind === 'sunken' ? 1.6 : 4.2;
      const over = Math.max(t.chest.y, g.land.waterAt(t.chest.x, t.chest.z));
      this.glow({ x: t.chest.x, y: over + up + Math.sin(time * 1.3 + t.id) * 0.12, z: t.chest.z }, s, AMBER, 0.85 + far * 0.004);
    }
    for (const b of g.bodies) if (near(b.at)) this.body(b, dt);
    for (const b of g.treasures) if (near(b.at, 700)) this.beacon(b);
    const plants = g.plants.filter((p) => near(p.nodes[0].at, 190));
    for (const p of plants) this.plant(p);
    this.vines.update(plants);
    for (const e of g.effects) this.effect(e);
    this.arrow();
    for (const s of Object.values(this.shapes)) s.end();
  }
}
