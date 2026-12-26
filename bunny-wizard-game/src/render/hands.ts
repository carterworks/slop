import * as THREE from 'three';
import { ease, mix } from '../core/math';
import { at, loft, merge, tinted, tube, type Rgb } from './kit';
import { makeStaff } from './bunny';
import { propMaterial } from './tower';
import { litMaterial } from './shared';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** What he sees of himself on foot: a paw, a sleeve and the staff. */
export class Hands {
  readonly group = new THREE.Group();
  readonly crystal: THREE.Mesh;
  private readonly arm = new THREE.Group();
  private swing = 0;
  private bob = 0;
  private cast = 9;
  private breath = 0;
  private shown = 0;
  private readonly lag = new THREE.Vector2();
  private last = { yaw: 0, pitch: 0 };

  constructor() {
    const { group: staff, crystal } = makeStaff();
    this.crystal = crystal;
    const FUR: Rgb = [0.2, 0.135, 0.085];
    const PALE: Rgb = [0.34, 0.25, 0.165];
    const paw: THREE.BufferGeometry[] = [];
    // Four fingers curl round the wood; the thumb meets them.
    for (let i = 0; i < 4; i++) paw.push(tube([V(0.03, 0.036 - i * 0.021, -0.004), V(0.02, 0.037 - i * 0.021, 0.027), V(-0.012, 0.036 - i * 0.021, 0.028), V(-0.026, 0.034 - i * 0.021, 0.006)], 0.0135, 0.011, 8, 10, [1, 1], i % 2 ? FUR : PALE));
    paw.push(tube([V(0.036, 0.02, -0.02), V(0.008, 0.052, -0.022), V(-0.018, 0.045, -0.008)], 0.014, 0.011, 8, 8, [1, 1], PALE));
    paw.push(at(tinted(new THREE.SphereGeometry(0.036, 16, 12).scale(0.8, 1.2, 1), FUR), 0.034, 0.004, -0.008));
    paw.push(tube([V(0.045, -0.01, -0.012), V(0.09, -0.08, -0.05), V(0.14, -0.2, -0.12)], 0.028, 0.034, 10, 8, [1, 1], FUR));
    const fur = litMaterial({ fragment: 'vec4 q=texture(uNoise,vUv*vec2(3.,.9)+vUv.yx*.2), r=texture(uNoise,vUv*vec2(9.,2.)); albedo=vColor*mix(.5,1.5,q.b*.5+r.b*.5); thin=.4; vec3 v=normalize(uEye-p); glow=vColor*uSkyCol*pow(clamp(1.-dot(n,v),0.,1.),2.5)*.5; n=normalize(n+(vec3(r.g,r.b,q.b)-.5)*.6);' });
    fur.vertexColors = true;
    const sleeve = at(loft([
      { y: 0, rx: 0.075, rz: 0.082, color: [0.6, 0.4, 0.12] }, { y: 0.008, rx: 0.078, rz: 0.085, color: [0.6, 0.4, 0.12] },
      { y: 0.0085, rx: 0.077, rz: 0.084, color: [0.06, 0.08, 0.21] }, { y: 0.12, rx: 0.062, rz: 0.066, color: [0.045, 0.06, 0.17] }, { y: 0.34, rx: 0.07, rz: 0.075, color: [0.045, 0.06, 0.17] },
    ], 24, { smooth: 3, shape: (a, k) => 1 + Math.sin(a * 5 + k * 7) * 0.03 }), 0.075, -0.07, -0.04, 0, 0, 0);
    sleeve.applyMatrix4(new THREE.Matrix4().makeTranslation(-0.075, 0.07, 0.04)).applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.55, 0, Math.PI + 0.55))).applyMatrix4(new THREE.Matrix4().makeTranslation(0.078, -0.062, -0.036));
    this.arm.add(new THREE.Mesh(merge(paw), fur), new THREE.Mesh(sleeve, propMaterial()), staff);
    staff.position.y = 0.02;
    this.arm.traverse((o) => { o.userData.noShadow = true; o.frustumCulled = false; });
    this.group.add(this.arm);
  }

  thrust() {
    this.cast = 0;
  }

  /** `visible` lowers the staff out of sight rather than blinking it away. */
  update(dt: number, cam: THREE.Camera, s: { visible: boolean; speed: number; grounded: boolean; yaw: number; pitch: number }) {
    this.shown = mix(this.shown, s.visible ? 1 : 0, ease(6, dt));
    this.group.visible = this.shown > 0.02;
    this.cast += dt;
    this.swing += dt * (s.grounded ? s.speed * 1.55 : 0);
    this.bob = mix(this.bob, s.grounded ? Math.min(1, s.speed / 5) : 0.15, ease(6, dt));
    const wrap = Math.atan2(Math.sin(s.yaw - this.last.yaw), Math.cos(s.yaw - this.last.yaw));
    this.lag.x = mix(this.lag.x, wrap / Math.max(dt, 0.001), ease(9, dt));
    this.lag.y = mix(this.lag.y, (s.pitch - this.last.pitch) / Math.max(dt, 0.001), ease(9, dt));
    this.last = { yaw: s.yaw, pitch: s.pitch };
    this.group.position.copy(cam.position);
    this.group.quaternion.copy(cam.quaternion);
    const k = Math.exp(-this.cast * 4.2) * Math.min(1, this.cast * 16);
    this.breath += dt;
    this.arm.position.set(
      0.37 + Math.sin(this.swing) * 0.012 * this.bob + this.lag.x * 0.006 - k * 0.07,
      -0.3 + Math.abs(Math.cos(this.swing)) * 0.016 * this.bob + Math.sin(this.breath * 1.1) * 0.003 - this.lag.y * 0.006 - (1 - this.shown) * 0.5 + k * 0.07,
      -0.52 - k * 0.13,
    );
    this.arm.rotation.set(-0.16 - k * 0.55 + Math.cos(this.swing * 2) * 0.012 * this.bob, 0.12 - this.lag.x * 0.02, -0.03 + Math.sin(this.swing) * 0.02 * this.bob + k * 0.3);
  }
}
