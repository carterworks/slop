import * as THREE from 'three';
import clips from '../clips.json';
import { clamp, clamp01, ease, mix, smooth } from '../core/math';
import { CAPE, EYE, EYE_R, eyeMaterial, earGeometry, hat, headGeometry, legGeometry, lidGeometry, luggage, noseGeometry, ROBE, scarfGeometry, sleeveGeometry, tailGeometry, toeClaws, torsoGeometry, whiskers } from './bunny-parts';
import { clothMaterial, DENT, knitMaterial } from './cloth';
import { Drape, type Capsule } from './drape';
import { furMaterial } from './fur';
import { Glider } from './glider';
import { tinted, type Rgb } from './kit';
import { hornMaterial, paw, pawClaws, WRIST } from './paw';
import { along, V } from './sculpt';
import { litMaterial, U } from './shared';
import { makeStaff } from './staff';

/*
 * The same actor as bunny-stealth-game: its skeleton, proportions and movements are that game's
 * (`actors/bunny*.blood`, sampled into `clips.json`). `bunny-parts.ts` sculpts him.
 */

/** Parent, then where the joint hangs in its parent. */
const RIG: readonly [number, number, number, number][] = [
  [-1, 0, 0.42, 0], [0, 0, 0.08, -0.005], [1, 0, 0.1, 0], [2, 0, 0.175, 0.015], [3, 0.082, 0.2, -0.035], [3, -0.082, 0.2, -0.035],
  [2, 0.108, 0.112, -0.005], [6, 0, -0.125, 0], [7, 0, -0.12, 0], [2, -0.108, 0.112, -0.005], [9, 0, -0.125, 0], [10, 0, -0.12, 0],
  [0, 0.066, -0.02, 0], [12, 0, -0.17, 0], [13, 0, -0.165, 0], [14, 0, -0.04, 0.1], [0, -0.066, -0.02, 0], [16, 0, -0.17, 0], [17, 0, -0.165, 0], [18, 0, -0.04, 0.1],
  [0, 0, -0.005, -0.09], [4, 0, 0.2, 0], [5, 0, 0.2, 0],
];
const HIPS = 0, SPINE = 1, CHEST = 2, HEAD = 3, EAR_R = 4, EAR_L = 5, ARM_R = 6, ARM_L = 9, LEG_R = 12, LEG_L = 16, TAIL = 20, TIP_R = 21, TIP_L = 22;

const WOOL: Rgb = [0.33, 0.265, 0.175];
/** His paws against the size they are drawn in first person. */
const GRIP = 0.86;
const SHELLS = 16;

type Clip = keyof typeof clips;

/** A root offset and 23 joint turns, as yaw-pitch-roll in the stealth game's order. */
export class Pose {
  root = V(0, 0, 0);
  turn = Array.from({ length: 23 }, () => new THREE.Quaternion());

  static turnOf(x: number, y: number, z: number, out = new THREE.Quaternion()) {
    return out.setFromEuler(new THREE.Euler(x, y, z, 'YXZ'));
  }

  sample(name: Clip, t: number): this {
    const c = clips[name];
    const n = c.frames.length;
    const f = c.loop ? ((((t / c.dur) % 1) + 1) % 1) * n : clamp01(t / c.dur) * (n - 1);
    const a = c.frames[Math.floor(f) % n];
    const b = c.frames[c.loop ? (Math.floor(f) + 1) % n : Math.min(n - 1, Math.floor(f) + 1)];
    const k = f - Math.floor(f);
    this.root.set(mix(a[0], b[0], k) / 1000, mix(a[1], b[1], k) / 1000, mix(a[2], b[2], k) / 1000);
    const q = new THREE.Quaternion();
    for (let i = 0; i < 23; i++) {
      const o = 3 + i * 3;
      Pose.turnOf(a[o] / 1000, a[o + 1] / 1000, a[o + 2] / 1000, this.turn[i]).slerp(Pose.turnOf(b[o] / 1000, b[o + 1] / 1000, b[o + 2] / 1000, q), k);
    }
    return this;
  }

  toward(to: Pose, k: number): this {
    this.root.lerp(to.root, k);
    for (let i = 0; i < 23; i++) this.turn[i].slerp(to.turn[i], k);
    return this;
  }

  set(bone: number, x: number, y = 0, z = 0) {
    Pose.turnOf(x, y, z, this.turn[bone]);
    return this;
  }
}

type Weight = (p: THREE.Vector3) => [from: number, to: number, share: number];

export class Bunny {
  readonly root = new THREE.Group();
  readonly pose = new Pose();
  readonly bones: THREE.Bone[] = [];
  readonly staff: THREE.Group;
  readonly crystal: THREE.Mesh;
  /** Shows the runes of the wand he holds. */
  readonly string: ReturnType<typeof makeStaff>['string'];
  private readonly glider = new Glider();
  private readonly skeleton: THREE.Skeleton;
  /** Each paw, the one with the staff first: how it is held on foot, and how it holds the bar in the air. */
  private readonly grips: { group: THREE.Group; walk: THREE.Quaternion; fly: THREE.Quaternion; wrist: THREE.Vector3 }[] = [];
  private readonly skirt: Drape;
  private readonly cape: Drape;
  private readonly mantle: Drape;
  private readonly scarf: Drape;
  private readonly lids: THREE.Object3D[] = [];
  private readonly nose = new THREE.Group();
  private readonly goal = new Pose();
  private readonly blend = new Pose();
  private readonly wind = V(0, 0, 0);
  private spread = 0;
  private stride = 0;
  private clock = 0;
  private blink = 0;
  private landed = 9;

  constructor() {
    RIG.forEach(([parent, x, y, z]) => {
      const b = new THREE.Bone();
      b.position.set(x, y, z);
      this.bones.push(b);
      (parent < 0 ? this.root : this.bones[parent]).add(b);
    });
    this.root.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(this.bones);

    const coat = furMaterial({ shells: SHELLS, fine: 620, ticked: 0.6 });
    const limbs = furMaterial({ shells: SHELLS, fine: 620, ticked: 0.5, skinned: true });
    const ears = furMaterial({ shells: SHELLS, fine: 700, ticked: 0.35, skinned: true, thin: 1 });
    const horn = hornMaterial();
    this.bones[HEAD].add(new THREE.Mesh(headGeometry(), coat));
    this.bones[TAIL].add(new THREE.Mesh(tailGeometry(), furMaterial({ shells: 22, fine: 420, ticked: 0.2 })));
    for (const side of [1, -1]) {
      const [ear, tip, leg] = side > 0 ? [EAR_R, TIP_R, LEG_R] : [EAR_L, TIP_L, LEG_L];
      const [e, l] = [this.home(ear), this.home(leg)];
      this.hung(earGeometry(side).translate(e.x, e.y, e.z), ears, (p) => [ear, tip, smooth(e.y + 0.12, e.y + 0.27, p.y)]);
      this.hung(legGeometry(side).translate(l.x, 0, 0), limbs, (p) => {
        if (p.y > 0.12) return [leg, leg + 1, smooth(0.265, 0.195, p.y)];
        if (p.z < 0.06) return [leg + 1, leg + 2, smooth(0.1, 0.05, p.y)];
        return [leg + 2, leg + 3, smooth(0.075, 0.115, p.z)];
      });
      this.hung(toeClaws(side).translate(l.x, 0, 0), horn, () => [leg + 3, leg + 3, 0], true);
    }
    this.face();

    const { group, crystal, string } = makeStaff();
    this.staff = group;
    this.crystal = crystal;
    this.string = string;
    // The staff is in his right paw, as it is when he looks out through his own eyes.
    const turn = (x: THREE.Vector3, y: THREE.Vector3, z: THREE.Vector3) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    const [X, Y, Z] = [V(1, 0, 0), V(0, 1, 0), V(0, 0, 1)];
    const back = (v: THREE.Vector3) => v.clone().negate();
    const elbow = V(0, -0.12, 1).normalize();
    const fists = [paw(elbow, SHELLS, 0.0036, { reach: 0.085 }), paw(elbow, SHELLS, 0.0036, { reach: 0.085, empty: true })];
    const nails = pawClaws();
    for (const [bone, mirror, walk, fly] of [
      [ARM_L + 2, 1, turn(back(X), Y, back(Z)), turn(Z, X, Y)],
      [ARM_R + 2, -1, turn(back(X), Z, Y), turn(back(Z), back(X), Y)],
    ] as const) {
      const group = new THREE.Group();
      const inner = new THREE.Group();
      inner.add(new THREE.Mesh(fists[mirror > 0 ? 0 : 1], coat), new THREE.Mesh(nails, horn));
      inner.scale.set(mirror * GRIP, GRIP, GRIP);
      group.add(inner);
      this.bones[bone].add(group);
      this.grips.push({ group, walk, fly, wrist: WRIST.clone().multiply(inner.scale).multiplyScalar(0.8) });
    }
    group.scale.setScalar(GRIP);
    group.position.y = -0.09;
    this.grips[0].group.add(group);

    const plain = clothMaterial({ skinned: true, stars: 0.085, weave: 4.5 });
    const cuffed = clothMaterial({ skinned: true, border: 0.034, weave: 4.5 });
    this.hung(tinted(torsoGeometry(), ROBE), plain, (p) => (p.y < 0.52 ? [HIPS, SPINE, smooth(0.44, 0.52, p.y)] : [SPINE, CHEST, smooth(0.54, 0.64, p.y)]));
    for (const arm of [ARM_R, ARM_L]) {
      const s = this.home(arm);
      this.hung(tinted(sleeveGeometry().translate(s.x, s.y, s.z), ROBE), cuffed, (p) => [arm, arm + 1, smooth(s.y - 0.085, s.y - 0.165, p.y)]);
    }
    const flowing = (border: number, stars: number, lining: string) => clothMaterial({ border, stars, lining, weave: 4.5, thin: 0.35 });
    this.skirt = new Drape({ cols: 36, rows: 10, closed: true, dye: ROBE, body: 0.012, sail: 0.7, size: [1.44, 0.4], rest: (u, v) => {
      const a = u * Math.PI * 2;
      const r = along([[0, 0.124, 0.108], [0.12, 0.142, 0.13], [0.5, 0.18, 0.176], [1, 0.222, 0.22]], v);
      const pleat = 1 + Math.sin(a * 11) * 0.075 * smooth(0, 0.5, v);
      return V(Math.sin(a) * r[0] * pleat, 0.5 - v * 0.385, Math.cos(a) * r[1] * pleat - 0.012 * v);
    } }, flowing(0.045, 0.12, '.09,.05,.03'));
    this.cape = new Drape({ cols: 20, rows: 13, dye: CAPE, body: 0.004, size: [0.9, 0.56], rest: (u, v) => {
      const s = u * 2 - 1;
      const a = Math.PI + s * mix(1.35, 1.05, v);
      const r = along([[0, 0.088, 0.078], [0.2, 0.155, 0.125], [1, 0.27, 0.25]], v);
      const pleat = 1 + Math.cos(s * 17) * 0.06 * v;
      return V(Math.sin(a) * r[0] * pleat, 0.775 - v * 0.56, Math.cos(a) * r[1] * pleat);
    } }, flowing(0.055, 0.15, '.16,.035,.03'));
    this.mantle = new Drape({ cols: 30, rows: 6, closed: true, dye: ROBE, body: 0.05, sail: 0.4, size: [0.96, 0.17], rest: (u, v) => {
      const a = u * Math.PI * 2;
      const r = along([[0, 0.088, 0.078], [0.35, 0.135, 0.108], [1, 0.205, 0.15]], v);
      const pleat = 1 + Math.sin(a * 8 + 0.6) * 0.04 * v;
      return V(Math.sin(a) * r[0] * pleat, 0.768 - v * 0.115, Math.cos(a) * r[1] * pleat);
    } }, flowing(0.04, 0, '.09,.05,.03'));
    const knit = knitMaterial();
    this.scarf = new Drape({ cols: 4, rows: 14, dye: WOOL, body: 0, sail: 1.3, size: [0.055, 0.42], rest: (u, v) => V(0.05 + (u - 0.5) * 0.055, 0.775 - v * 0.4, -0.085 - v * 0.05) }, knit);
    this.root.add(this.skirt.mesh, this.cape.mesh, this.mantle.mesh, this.scarf.mesh);
    this.bones[CHEST].add(new THREE.Mesh(scarfGeometry(), knit));
    this.bones[HEAD].add(hat());
    this.bones[HIPS].add(...luggage());

    this.root.add(this.glider.group);
  }

  /** Where a joint is before he moves. */
  private home(bone: number) {
    return this.bones[bone].getWorldPosition(V(0, 0, 0));
  }

  /** Hangs a shape on the joints, each point on two at most. */
  private hung(g: THREE.BufferGeometry, material: THREE.Material, weigh: Weight, rigid = false) {
    if (rigid) {
      const [bone] = weigh(V(0, 0, 0));
      const h = this.home(bone);
      this.bones[bone].add(new THREE.Mesh(g.translate(-h.x, -h.y, -h.z), material));
      return;
    }
    const at = g.attributes.position;
    const index = new Uint16Array(at.count * 4);
    const weight = new Float32Array(at.count * 4);
    const p = V(0, 0, 0);
    for (let i = 0; i < at.count; i++) {
      const [a, b, k] = weigh(p.fromBufferAttribute(at, i));
      index.set([a, b, 0, 0], i * 4);
      weight.set([1 - k, k, 0, 0], i * 4);
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
    const mesh = new THREE.SkinnedMesh(g, material);
    mesh.frustumCulled = false;
    this.root.add(mesh);
    mesh.bind(this.skeleton, new THREE.Matrix4());
  }

  private face() {
    const eyes = eyeMaterial();
    const lids = furMaterial({ shells: 8, fine: 760, ticked: 0.2 });
    const head = this.bones[HEAD];
    for (const s of [1, -1]) {
      const socket = new THREE.Group();
      socket.position.set(s * EYE.x, EYE.y, EYE.z);
      socket.rotation.set(-0.03, s * 0.74, 0, 'YXZ');
      const eye = new THREE.Mesh(new THREE.SphereGeometry(EYE_R, 32, 24), eyes);
      const hinge = new THREE.Group();
      hinge.rotation.z = s * 0.04;
      const lid = new THREE.Mesh(lidGeometry(), lids);
      hinge.add(lid);
      socket.add(eye, hinge);
      this.lids.push(lid);
      head.add(socket);
    }
    const skinOf = (roughness: number) => {
      const m = litMaterial({ fragmentHead: DENT, fragment: `float g=texture(uNoise,vUv*3.+p.xy*9.).a; albedo=vColor*mix(.7,1.2,g); n=dent(g*.0005,n,p); rough=${roughness}; thin=.4;` });
      m.vertexColors = true;
      return m;
    };
    this.nose.position.set(0, 0.098, 0.186);
    this.nose.add(new THREE.Mesh(noseGeometry(), skinOf(0.3)));
    const hair = litMaterial({ fragment: 'albedo=vColor*mix(.5,1.,vUv.y*6.); rough=.4; thin=.6;' });
    hair.vertexColors = true;
    head.add(this.nose, new THREE.Mesh(whiskers(), hair));
  }

  land() {
    this.landed = 0;
  }

  /** Poses him for this moment. `velocity` is in the world; `bank` and `path` are the glider's. */
  update(dt: number, s: { mode: 'walk' | 'glide' | 'ascend'; grounded: boolean; velocity: THREE.Vector3; yaw: number; path: number; bank: number; speed: number }) {
    this.clock += dt;
    this.landed += dt;
    const flat = Math.hypot(s.velocity.x, s.velocity.z);
    const flying = s.mode !== 'walk';
    const g = this.goal;
    if (flying) this.glidePose(g, s);
    else if (!s.grounded) g.sample('leap', s.velocity.y > 0 ? 0.35 : 0.6);
    else if (this.landed < 0.6) g.sample('land', this.landed);
    else if (flat < 0.25) g.sample('idle', this.clock);
    else {
      this.stride += (flat * dt) / mix(0.75, 2.5, smooth(3, 6.5, flat));
      g.sample('walk', this.stride);
      if (flat > 3) g.toward(this.blend.sample('run', this.stride), smooth(3, 6, flat));
    }
    this.pose.toward(g, ease(flying ? 7 : 16, dt));
    if (!flying) {
      // He walks with his staff upright in the right paw.
      this.pose.turn[ARM_L].slerp(Pose.turnOf(-0.5, 0, -0.42), 0.8);
      this.pose.turn[ARM_L + 1].slerp(Pose.turnOf(-1.0, -0.25, 0), 0.8);
      this.pose.turn[ARM_L + 2].slerp(Pose.turnOf(1.5, 0, 0.34), 0.85);
    }
    this.bones[0].position.set(this.pose.root.x, 0.42 + this.pose.root.y, this.pose.root.z);
    for (let i = 0; i < 23; i++) this.bones[i].quaternion.copy(this.pose.turn[i]);

    // One ear or the other turns to something only he heard.
    const heard = Math.sin(this.clock * 0.61) * Math.sin(this.clock * 0.37 + 1);
    const flick = Math.max(0, Math.sin(this.clock * 23)) * smooth(0.72, 0.8, Math.abs(heard)) * smooth(0.95, 0.85, Math.abs(heard));
    if (!flying) this.bones[heard > 0 ? EAR_R : EAR_L].rotateY((heard > 0 ? 0.5 : -0.5) * flick).rotateX(-0.12 * flick);

    this.root.rotation.set(0, s.yaw + Math.PI, 0, 'YXZ');
    this.staff.visible = !flying;
    this.spread = mix(this.spread, flying ? 1 : 0, ease(flying ? 5 : 12, dt));
    this.grips.forEach(({ group, walk, fly, wrist }) => {
      group.quaternion.slerpQuaternions(walk, fly, this.spread);
      group.position.copy(wrist).applyQuaternion(group.quaternion).negate();
    });
    this.glider.update(this.spread);
    this.dress(dt, s.velocity);

    this.blink = this.blink > 0 ? this.blink - dt : Math.sin(this.clock * 2.7) * Math.sin(this.clock * 0.83) > 0.93 ? 0.16 : 0;
    const shut = this.blink > 0 ? 0.62 : flying ? -0.4 : -0.42;
    for (const l of this.lids) l.rotation.x = mix(l.rotation.x, shut, ease(45, dt));
    const sniff = Math.max(0, Math.sin(this.clock * 0.9)) * Math.sin(this.clock * 21);
    this.nose.scale.set(1 + sniff * 0.05, 1 - sniff * 0.07, 1);
    this.nose.position.y = 0.098 + sniff * 0.0011;
  }

  /** Lets his clothes hang, blow and be pushed about by what is under them. */
  private dress(dt: number, velocity: THREE.Vector3) {
    if (!this.root.visible) return;
    this.root.updateMatrixWorld(true);
    const inward = this.root.matrixWorld.clone().invert();
    const spin = this.root.quaternion.clone().invert();
    const rush = Math.hypot(velocity.x, velocity.y, velocity.z);
    const still = 0.9 + U.uGust.value * 1.4;
    const air = V(U.uWind.value.x * still, Math.sin(this.clock * 1.7) * 0.35, U.uWind.value.y * still).addScaledVector(velocity, -Math.min(1, 8.5 / Math.max(rush, 0.01))).applyQuaternion(spin);
    this.wind.lerp(air, ease(6, dt));
    const pull = V(0, -9.8, 0).applyQuaternion(spin);
    const at = (bone: number, x = 0, y = 0, z = 0) => V(x, y, z).applyMatrix4(this.bones[bone].matrixWorld).applyMatrix4(inward);
    const sewn = (bone: number) => inward.clone().multiply(this.bones[bone].matrixWorld).multiply(this.skeleton.boneInverses[bone]);
    const legs: Capsule[] = [LEG_R, LEG_L].flatMap((l) => [
      { a: at(l), b: at(l + 1), ra: 0.084, rb: 0.072, within: true }, { a: at(l + 1), b: at(l + 2), ra: 0.072, rb: 0.056, within: true }, { a: at(l + 2), b: at(l + 3), ra: 0.054, rb: 0.054, within: true },
    ]);
    const arms: Capsule[] = [ARM_R, ARM_L].flatMap((a) => [{ a: at(a), b: at(a + 1), ra: 0.062, rb: 0.056 }, { a: at(a + 1), b: at(a + 2), ra: 0.056, rb: 0.062 }]);
    const trunk: Capsule = { a: at(HIPS, 0, 0.02), b: at(CHEST, 0, 0.09), ra: 0.146, rb: 0.13 };
    const over: Capsule = { ...trunk, ra: 0.156, rb: 0.14 };
    const rump: Capsule = { a: at(TAIL), b: at(TAIL, 0, 0.02, -0.07), ra: 0.08, rb: 0.078 };
    const seat: Capsule = { a: at(HIPS, 0, 0.03, -0.01), b: at(HIPS, 0, -0.12, -0.03), ra: 0.135, rb: 0.17 };
    this.skirt.update(dt, sewn(HIPS), pull, this.wind, legs);
    this.mantle.update(dt, sewn(CHEST), pull, this.wind, [over, arms[0], arms[2]]);
    this.cape.update(dt, sewn(CHEST), pull, this.wind, [trunk, seat, rump, arms[0], arms[2]]);
    this.scarf.update(dt, sewn(CHEST), pull, this.wind, [{ ...trunk, ra: 0.19, rb: 0.155 }]);
  }

  private glidePose(g: Pose, s: { path: number; bank: number; speed: number }) {
    const t = this.clock;
    const kick = Math.sin(t * 2.1) * 0.09;
    const fast = smooth(10, 26, s.speed);
    const lean = 1.02 + fast * 0.28 - s.path * 0.35;
    g.root.set(s.bank * 0.05, 0.34, -0.12);
    g.set(HIPS, lean, 0, 0).set(SPINE, -0.1 + Math.sin(t * 1.3) * 0.02).set(CHEST, -0.18, 0, 0);
    g.set(HEAD, -0.78 - fast * 0.12, s.bank * -0.35, s.bank * 0.25);
    // Ears blow back flat and tremble at speed.
    const flap = Math.sin(t * 17) * 0.05 * (0.3 + fast);
    g.set(EAR_R, -1.25 - fast * 0.35 + flap, 0, -0.16).set(EAR_L, -1.25 - fast * 0.35 - flap, 0, 0.16);
    g.set(TIP_R, -0.25 + flap * 2, 0, 0).set(TIP_L, -0.25 - flap * 2, 0, 0);
    // Both paws overhead on the bar.
    const reach = -Math.PI + 0.75 - (lean - 1) * 0.6;
    for (const [arm, k] of [[ARM_R, 1], [ARM_L, -1]] as const) g.set(arm, reach, 0, k * 0.16).set(arm + 1, -0.12, 0, k * -0.12).set(arm + 2, 0.1);
    for (const [leg, k] of [[LEG_R, 1], [LEG_L, -1]] as const)
      g.set(leg, 0.32 + kick * k + s.bank * 0.12 * k, 0, k * 0.1).set(leg + 1, 0.3 - kick * k * 0.8).set(leg + 2, 0.75).set(leg + 3, 0.1);
    g.set(TAIL, -0.2 + flap);
  }

  /** After the pose is set, hangs the glider from his paws and tips the whole of him into the turn. */
  hang(s: { path: number; bank: number }) {
    if (!this.glider.group.visible) return;
    this.root.updateMatrixWorld(true);
    const [r, l] = this.grips.map(({ group }) => group.getWorldPosition(V(0, 0, 0)));
    this.glider.group.position.copy(this.root.worldToLocal(r.add(l).multiplyScalar(0.5)));
    this.glider.group.rotation.set(clamp(-s.path, -0.7, 1) * 0.55, 0, 0);
    this.root.rotation.z = s.bank * 0.75;
    this.root.rotation.x = clamp(-s.path, -0.7, 1) * 0.35;
  }

}
