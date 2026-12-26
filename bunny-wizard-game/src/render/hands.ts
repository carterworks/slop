import * as THREE from 'three';
import { clamp, ease, mix, noise2, smooth } from '../core/math';
import { clothMaterial } from './cloth';
import { furMaterial } from './fur';
import { tinted, type Rgb } from './kit';
import { hornMaterial, paw, pawClaws, WRIST } from './paw';
import { V } from './sculpt';
import { makeStaff } from './staff';

export const ROBE: Rgb = [0.024, 0.038, 0.088];
const SHELLS = 18;

/** From the wrist to the elbow, which stays out of sight below. */
const ELBOW = V(0.075, -0.235, 0.3).normalize();

/** A heavy sleeve, its end folded back into a deep cuff. `y` runs from the opening towards the elbow. */
function sleeve(): { cuff: THREE.BufferGeometry; arm: THREE.BufferGeometry } {
  const SIDES = 120;
  const sheet = (rings: { y: number; r: number; v: number; folds: number }[]) => {
    const pos: number[] = [];
    const uv: number[] = [];
    const index: number[] = [];
    rings.forEach(({ y, r, v, folds }, i) => {
      for (let s = 0; s <= SIDES; s++) {
        const a = ((s % SIDES) / SIDES) * Math.PI * 2;
        const [c, d] = [Math.cos(a), Math.sin(a)];
        const lean = a + y * 7;
        const crease = (q: number) => 1 - Math.abs(q) * 2.2;
        const drape = crease(noise2(Math.cos(lean) * 1.5 + 4, Math.sin(lean) * 1.5 + y * 5, 21)) * 0.55 + noise2(c * 3.2, d * 3.2 + y * 17, 22) * 0.5 + crease(noise2(c * 0.9 + y * 24, d * 1.3 + y * 9, 23)) * 0.3 * smooth(0.06, 0.16, y);
        const k = r * (1 + 0.055 * Math.sin(a * 2 + 0.7)) + folds * drape;
        pos.push(c * k * 1.05, y + Math.sin(a * 2 + 1) * 0.005 * smooth(0.09, 0, y), d * k * 0.96);
        uv.push((s / SIDES) * 0.4, v);
        if (i < rings.length - 1 && s < SIDES) {
          const q = i * (SIDES + 1) + s;
          index.push(q, q + SIDES + 1, q + 1, q + 1, q + SIDES + 1, q + SIDES + 2);
        }
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(index);
    g.computeVertexNormals();
    const n = g.attributes.normal;
    for (let i = 0; i < rings.length; i++) {
      const [a, b] = [i * (SIDES + 1), i * (SIDES + 1) + SIDES];
      const q = V(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
      n.setXYZ(a, q.x, q.y, q.z);
      n.setXYZ(b, q.x, q.y, q.z);
    }
    return tinted(g, ROBE);
  };
  const line = (n: number, f: (k: number) => { y: number; r: number; v: number; folds: number }) => Array.from({ length: n + 1 }, (_, i) => f(i / n));
  const DEEP = 0.056;
  const lip = 0.0034;
  const cuff = [
    ...line(14, (k) => ({ y: mix(0.05, lip, k), r: mix(0.036, 0.0435, k), v: -0.02 - (1 - k) * 0.05, folds: 0.004 * k })),
    ...line(8, (k) => ({ y: lip - Math.sin(k * Math.PI) * lip, r: 0.0435 + (1 - Math.cos(k * Math.PI)) * lip, v: k * 0.008 - 0.004, folds: 0.004 })),
    ...line(26, (k) => ({ y: lip + k * DEEP, r: 0.0503 + Math.sin(k * Math.PI) * 0.0022 + k * 0.0052, v: 0.004 + k * DEEP, folds: 0.0052 })),
    ...line(8, (k) => ({ y: lip + DEEP + Math.sin(k * Math.PI) * 0.0024, r: 0.0555 - (1 - Math.cos(k * Math.PI)) * 0.0024, v: 0.0605 + k * 0.006, folds: 0.0055 })),
    ...line(5, (k) => ({ y: lip + DEEP - k * 0.02, r: 0.0507 - k * 0.003, v: 0.067 + k * 0.02, folds: 0.0055 })),
  ];
  const arm = line(84, (k) => ({ y: 0.036 + k * 0.36, r: mix(0.0455, 0.066, smooth(0, 0.8, k)), v: 0.09 + k * 0.36, folds: mix(0.006, 0.015, smooth(0.02, 0.35, k)) }));
  return { cuff: sheet(cuff), arm: sheet(arm) };
}

/** What he sees of himself on foot: a paw, a sleeve and the staff. */
export class Hands {
  readonly group = new THREE.Group();
  readonly crystal: THREE.Mesh;
  /** Shows the runes of the wand in his paw. */
  readonly string: (colors: readonly Rgb[]) => void;
  private readonly arm = new THREE.Group();
  private readonly staff: THREE.Group;
  private swing = 0;
  private bob = 0;
  private cast = 9;
  private breath = 0;
  private shown = 0;
  private readonly lag = { x: 0, y: 0, vx: 0, vy: 0 };
  private last = { yaw: 0, pitch: 0 };

  constructor() {
    const { group: staff, crystal, string } = makeStaff();
    this.staff = staff;
    this.crystal = crystal;
    this.string = string;
    const coat = new THREE.Mesh(paw(ELBOW, SHELLS, 0.0042), furMaterial({ shells: SHELLS, fine: 540, ticked: 0.6, sheen: 0.4 }));
    const { cuff, arm } = sleeve();
    const wear = new THREE.Group();
    const cloth = clothMaterial({ weave: 3.3, lining: '.115,.062,.03' });
    const hem = clothMaterial({ weave: 3.3, border: 0.05, lining: '.115,.062,.03' });
    wear.add(new THREE.Mesh(cuff, hem), new THREE.Mesh(arm, cloth));
    wear.quaternion.setFromUnitVectors(V(0, 1, 0), ELBOW);
    wear.position.copy(WRIST).addScaledVector(ELBOW, 0.03);
    this.arm.add(coat, new THREE.Mesh(pawClaws(), hornMaterial()), wear, staff);
    this.arm.traverse((o) => { o.userData.noShadow = true; o.frustumCulled = false; });
    this.group.add(this.arm);
  }

  thrust() {
    this.cast = 0;
  }

  /** `visible` lowers the staff out of sight rather than blinking it away. */
  update(dt: number, cam: THREE.PerspectiveCamera, s: { visible: boolean; speed: number; grounded: boolean; yaw: number; pitch: number }) {
    this.shown = mix(this.shown, s.visible ? 1 : 0, ease(6, dt));
    this.group.visible = this.shown > 0.02;
    this.cast += dt;
    this.breath += dt;
    this.swing += dt * (s.grounded ? s.speed * 1.55 : 0);
    this.bob = mix(this.bob, s.grounded ? Math.min(1, s.speed / 5) : 0.15, ease(6, dt));
    // The staff has weight: it falls behind a turn, then swings a little past where he stopped.
    const turned = Math.atan2(Math.sin(s.yaw - this.last.yaw), Math.cos(s.yaw - this.last.yaw));
    const tipped = s.pitch - this.last.pitch;
    this.last = { yaw: s.yaw, pitch: s.pitch };
    const l = this.lag;
    if (Math.abs(turned) < 1) {
      l.x = clamp(l.x - turned * 0.55, -0.16, 0.16);
      l.y = clamp(l.y - tipped * 0.55, -0.13, 0.13);
    }
    for (let t = Math.min(dt, 0.1); t > 0; t -= 1 / 120) {
      const h = Math.min(t, 1 / 120);
      l.vx += (-l.x * 95 - l.vx * 13) * h;
      l.vy += (-l.y * 95 - l.vy * 13) * h;
      l.x += l.vx * h;
      l.y += l.vy * h;
    }
    this.group.position.copy(cam.position);
    this.group.quaternion.copy(cam.quaternion);
    const k = Math.exp(-this.cast * 4.2) * Math.min(1, this.cast * 16);
    const [b, w] = [this.breath, this.swing];
    // Narrow windows still find the staff at the same share of the way across.
    const side = 0.475 * Math.min(1, cam.aspect / 1.7);
    this.arm.position.set(
      side + Math.sin(w) * 0.009 * this.bob - l.x * 0.2 - k * 0.09,
      -0.255 - Math.abs(Math.sin(w)) * 0.011 * this.bob + Math.sin(b * 1.1) * 0.0022 + l.y * 0.16 - (1 - this.shown) * 0.55 + k * 0.05,
      -0.6 - k * 0.12,
    );
    this.arm.rotation.set(
      -0.2 - k * 0.5 + Math.cos(w * 2) * 0.008 * this.bob + Math.sin(b * 0.8) * 0.005 + l.y * 0.55,
      0.14 + l.x * 0.5,
      0.035 + Math.sin(w) * 0.014 * this.bob + Math.sin(b * 0.53) * 0.006 + l.x * 0.75 + k * 0.22,
    );
    this.staff.position.y = Math.sin(b * 1.1 - 0.6) * 0.0006;
  }
}
