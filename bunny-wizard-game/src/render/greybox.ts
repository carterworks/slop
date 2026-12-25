import * as THREE from 'three';
import type { V3 } from '../core/math';
import type { Game } from '../game/game';
import type { Prop } from '../game/trials';
import { HOOP_R } from '../game/trials';
import { tinted, type Rgb } from './kit';
import { RUNE_COLOR } from './runes';
import { litMaterial } from './shared';

const CAP = 1500;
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

/** Everything new, as plain shapes, until the game is worth dressing up. */
export class Greybox {
  readonly group = new THREE.Group();
  private readonly shapes = {
    ball: new Shape(tinted(new THREE.IcosahedronGeometry(1, 3), [1, 1, 1])),
    box: new Shape(tinted(new THREE.BoxGeometry(1, 1, 1), [1, 1, 1])),
    post: new Shape(tinted(new THREE.CylinderGeometry(1, 1, 1, 20), [1, 1, 1])),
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
    } else if (p.kind === 'glyph') {
      this.put('box', at.x, at.y + h / 2, at.z, 0.9, h, 0.55, STONE, 0, 0, at.x);
      this.put('ball', at.x, at.y + h * 0.62, at.z, 0.6, 0.2, 0.6, RUNE_COLOR.one, p.state ? 1.6 : 0.3 + Math.sin(time * 2) * 0.15);
    }
  }

  private line(a: V3, b: V3, c: Rgb, thick: number, glow: number) {
    const d = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
    const l = d.length();
    if (l < 0.01) return;
    this.q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(l));
    this.shapes.post.put(this.m.compose(new THREE.Vector3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), this.q, new THREE.Vector3(thick, l, thick)), c, glow);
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
    for (const b of g.bodies) {
      if (!near(b.at)) continue;
      const lit = b.held > 0 ? RUNE_COLOR.rest : b.bond || g.tie?.to === b ? RUNE_COLOR.one : null;
      if (b.kind === 'chest') this.chest(b.at, true);
      else if (b.whole) this.put('post', b.at.x, b.at.y + b.h / 2, b.at.z, b.r, b.h, b.r, lit ?? (b.kind === 'crate' ? WOOD : STONE), lit ? 0.12 : 0, 0, b.id);
      else if (b.kind === 'crate') this.put('box', b.at.x, b.at.y + b.h / 2, b.at.z, b.r * 1.55, b.h, b.r * 1.55, lit ?? WOOD, lit ? 0.12 : 0, 0, b.id);
      else this.put('ball', b.at.x, b.at.y + b.h * 0.47, b.at.z, b.r, b.h * 0.56, b.r, lit ?? STONE, lit ? 0.12 : 0, b.at.z * 0.6, 0, b.at.x * 0.6);
      if (b.held > 0) {
        // The motion it is holding, and which way that will go.
        const from = { ...b.at, y: b.at.y + b.h / 2 };
        const { x, y, z } = b.saved;
        if (Math.hypot(x, y, z) > 2) this.line(from, { x: from.x + x * 0.16, y: from.y + y * 0.16, z: from.z + z * 0.16 }, RUNE_COLOR.change, 0.045, 2);
      }
      if (b.bond) {
        const lead = g.bodies.find((o) => o.bond === b.bond)!;
        if (lead !== b) this.line({ ...b.at, y: b.at.y + b.h / 2 }, { ...lead.at, y: lead.at.y + lead.h / 2 }, RUNE_COLOR.one, 0.05, 1.5);
      }
    }
    if (g.still) {
      // The same for him, hung where he can see it.
      const f = Math.cos(g.pitch) * 2.4;
      const from = { x: g.pos.x - Math.sin(g.yaw) * f, y: g.pos.y + 0.92 + Math.sin(g.pitch) * 2.4 - 0.35, z: g.pos.z - Math.cos(g.yaw) * f };
      const { x, y, z } = g.still.saved;
      const k = 0.05;
      const to = { x: from.x + x * k, y: from.y + y * k, z: from.z + z * k };
      this.line(from, to, RUNE_COLOR.change, 0.018, 1.5);
      this.put('ball', to.x, to.y, to.z, 0.045, 0.045, 0.045, RUNE_COLOR.change, 1.5);
    }
    if (g.tie) this.line({ x: g.pos.x, y: g.pos.y + 0.45, z: g.pos.z }, { ...g.tie.to.at, y: g.tie.to.at.y + g.tie.to.h / 2 }, RUNE_COLOR.one, 0.035, 1.5);
    for (const p of g.echoes) {
      const c = RUNE_COLOR.many;
      this.put('ball', p.x, p.y + 0.34, p.z, 0.24, 0.34, 0.24, c, 0.7);
      this.put('ball', p.x, p.y + 0.78, p.z, 0.19, 0.19, 0.19, c, 0.7);
      for (const k of [-1, 1]) this.put('ball', p.x + Math.cos(g.yaw) * 0.09 * k, p.y + 1.12, p.z - Math.sin(g.yaw) * 0.09 * k, 0.05, 0.24, 0.05, c, 0.7);
    }

    for (const e of g.effects) {
      const { at } = e;
      if (e.kind === 'bolt') this.put('ball', at.x, at.y, at.z, 0.13, 0.13, 0.13, RUNE_COLOR[e.rune], 4);
      else if (e.kind === 'ice') this.put('post', at.x, at.y - 0.05, at.z, e.r, 0.26, e.r, ICE, 0.12);
      else if (e.kind === 'strand') e.solids.forEach((s, i) => { if (!s.wait && i) { const o = e.solids[i - 1]; this.line({ x: o.x, y: o.y1 - 0.1, z: o.z }, { x: s.x, y: s.y1 - 0.1, z: s.z }, RUNE_COLOR.one, 0.24, 0.35); } });
      else if (e.kind === 'anchor') this.put('ball', at.x, at.y, at.z, 0.22, 0.22, 0.22, RUNE_COLOR.one, 2 + Math.sin(time * 8));
      else if (e.kind === 'wave') {
        const k = e.age / e.life;
        for (const rx of [0, Math.PI / 2]) this.put('hoop', at.x, at.y + 0.3, at.z, e.r * Math.sqrt(k), e.r * Math.sqrt(k), 1, RUNE_COLOR[e.rune], 2 * (1 - k), rx);
      }
    }
    for (const s of Object.values(this.shapes)) s.end();
  }
}
