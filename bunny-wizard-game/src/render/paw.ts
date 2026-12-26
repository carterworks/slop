import * as THREE from 'three';
import { mix, noise2, smooth } from '../core/math';
import { furred } from './fur';
import { merge, tinted, type Rgb } from './kit';
import { all, blend3, carve, egg, limb, meld, skin, V } from './sculpt';
import { litMaterial } from './shared';

export const FUR: Rgb = [0.23, 0.148, 0.09];
export const FUR_DEEP: Rgb = [0.115, 0.074, 0.046];
export const FUR_PALE: Rgb = [0.44, 0.345, 0.245];

const FINGERS = [0.036, 0.0125, -0.0115, -0.0345];
export const WRIST = V(0.044, -0.022, 0.02);

/**
 * A right paw closed round a staff on the y axis, seen from behind him: fingers round the far side, thumb across the
 * near one. `elbow` is the way the arm goes from the wrist, `reach` how much of it to make.
 */
export function paw(elbow: THREE.Vector3, shells: number, cell: number, { reach = 0.17, empty = false } = {}) {
  const along = (k: number) => WRIST.clone().addScaledVector(elbow, k);
  const [w0, w1, w2] = [along(0), along(reach * 0.41), along(reach)];
  const fingers = all(0.011, ...FINGERS.map((y, i) => {
    const s = [0.96, 1.04, 1, 0.88][i];
    return limb([[0.037, y * 0.9, 0, 0.0135 * s], [0.0255, y, -0.0235, 0.0128 * s], [0.001, y + 0.001, -0.0285, 0.0118 * s], [-0.0225, y, -0.0165, 0.0112 * s], [-0.0268, y - 0.001, 0.001, 0.0102 * s]], 0.006);
  }));
  const hand = all(0.02, egg([0.041, 0, 0.002], [0.0185, 0.043, 0.024], [0, 0.1, 0]), limb([[w0.x, w0.y, w0.z, 0.027], [w1.x, w1.y, w1.z, 0.026], [w2.x, w2.y, w2.z, 0.031]], 0.01));
  const thumb = limb([[0.042, -0.012, 0.02, 0.0165], [0.022, 0.004, 0.0305, 0.0142], [-0.003, 0.0125, 0.0305, 0.0126], [-0.0205, 0.0145, 0.0205, 0.0112]], 0.008);
  const whole = all(0.009, fingers, hand, thumb);
  const palm = egg([0.004, 0.001, -0.004], [0.023, 0.041, 0.022]);
  const lo = V(-0.05, -0.06, -0.055).min(w2.clone().addScalar(-0.04));
  const hi = V(0.075, 0.065, 0.05).max(w2.clone().addScalar(0.04));
  const g = skin((x, y, z) => (empty ? meld(whole(x, y, z), palm(x, y, z), 0.01) : carve(whole(x, y, z), Math.hypot(x, z) - 0.0128, 0.004)), lo.toArray(), hi.toArray(), cell);
  return furred(g, shells, (p, n) => {
    const t = Math.atan2(p.z, p.x);
    const wrist = smooth(0.02, 0.09, p.clone().sub(WRIST).dot(elbow));
    const near = smooth(-0.004, 0.008, p.z) * smooth(0.055, 0.03, p.x) * (p.x > -0.02 ? 1 : smooth(-0.003, 0.003, p.y));
    const round = V(Math.sin(t), 0, -Math.cos(t)).multiplyScalar(near > 0.5 ? -1 : 1);
    const comb = round.lerp(elbow.clone().negate(), wrist).multiplyScalar(mix(1.7, 2.3, wrist));
    const tip = smooth(-0.008, -0.026, p.x);
    const grip = smooth(0.0155, 0.022, Math.hypot(p.x, p.z));
    const mottled = 0.5 + 0.5 * noise2(p.x * 60 + p.z * 40, p.y * 55, 4);
    let color = blend3(blend3(FUR, FUR_DEEP, mottled * 0.55), FUR_PALE, tip * 0.22);
    color = blend3(color, FUR_PALE, smooth(0.3, 1, -n.y) * 0.35 * wrist);
    return { color, comb, length: mix(0.0125, 0.026, wrist) * mix(1, 0.7, tip) * mix(empty ? 0.8 : 0.12, 1, grip) };
  });
}

/** One claw standing at a point. */
export function claw(at: THREE.Vector3, to: THREE.Vector3, size: number) {
  const g = new THREE.SphereGeometry(1, 14, 10);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const k = p.getY(i) * 0.5 + 0.5;
    const w = Math.sqrt(Math.max(0, 1 - (k * 2 - 1) ** 2)) * mix(1.25, 0.45, k);
    const a = Math.atan2(p.getZ(i), p.getX(i));
    p.setXYZ(i, Math.cos(a) * w * 0.0031, k * 0.0135 - 0.004, Math.sin(a) * w * 0.0026 - k * k * 0.0035);
  }
  g.computeVertexNormals();
  g.scale(size, size, size).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), to.clone().normalize())).translate(at.x, at.y, at.z);
  return tinted(g, [0.035, 0.026, 0.021]);
}

export const pawClaws = () => merge([
  ...FINGERS.map((y, i) => claw(V(-0.0278, y - 0.003, 0.0085), V(0.35, -0.25, 1), [0.95, 1, 1, 0.85][i])),
  claw(V(-0.0298, 0.0125, 0.0135), V(-1, -0.35, -0.75), 1.05),
]);

export const hornMaterial = () => {
  const m = litMaterial({ fragment: 'albedo=vColor*mix(.6,1.5,texture(uNoise,p.xy*40.+p.z*30.).b); rough=.32; thin=.2;' });
  m.vertexColors = true;
  return m;
};
