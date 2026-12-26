import * as THREE from 'three';
import clips from '../clips.json';
import { clamp, clamp01, ease, mix, smooth } from '../core/math';
import { at, loft, merge, tinted, tube, type Rgb, type Ring } from './kit';
import { litMaterial } from './shared';
import { box, cyl, glowMaterial, propMaterial } from './tower';

/*
 * The same actor as bunny-stealth-game: its skeleton, proportions and movements are that game's
 * (`actors/bunny*.blood`, sampled into `clips.json`), sculpted again with soft fur and new clothes.
 */

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Parent, then where the joint hangs in its parent. */
const RIG: readonly [number, number, number, number][] = [
  [-1, 0, 0.42, 0], [0, 0, 0.08, -0.005], [1, 0, 0.1, 0], [2, 0, 0.175, 0.015], [3, 0.05, 0.235, -0.035], [3, -0.05, 0.235, -0.035],
  [2, 0.108, 0.112, -0.005], [6, 0, -0.125, 0], [7, 0, -0.12, 0], [2, -0.108, 0.112, -0.005], [9, 0, -0.125, 0], [10, 0, -0.12, 0],
  [0, 0.066, -0.02, 0], [12, 0, -0.17, 0], [13, 0, -0.165, 0], [14, 0, -0.04, 0.1], [0, -0.066, -0.02, 0], [16, 0, -0.17, 0], [17, 0, -0.165, 0], [18, 0, -0.04, 0.1],
  [0, 0, -0.005, -0.09], [4, 0, 0.2, 0], [5, 0, 0.2, 0],
];
const HIPS = 0, SPINE = 1, CHEST = 2, HEAD = 3, EAR_R = 4, EAR_L = 5, ARM_R = 6, ARM_L = 9, LEG_R = 12, LEG_L = 16, TAIL = 20, TIP_R = 21, TIP_L = 22;

const FUR: Rgb = [0.2, 0.135, 0.085];
const FUR_DEEP: Rgb = [0.115, 0.075, 0.046];
const FUR_PALE: Rgb = [0.52, 0.41, 0.3];
const CHEEK: Rgb = [0.34, 0.25, 0.165];
const COTTON: Rgb = [0.86, 0.83, 0.78];
const PINK: Rgb = [0.42, 0.2, 0.17];
const ROBE: Rgb = [0.026, 0.036, 0.088];
const ROBE_LIGHT: Rgb = [0.045, 0.06, 0.135];
const GOLD: Rgb = [0.6, 0.4, 0.12];

const lerp3 = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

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

const furMaterial = (shells: number) => {
  const m = litMaterial({
    shadow: false,
    cutout: shells > 0,
    side: THREE.FrontSide,
    vertex: shells
      ? `float layer=float(gl_InstanceID+1)/${shells}.; vMisc.x=layer; vMisc.yzw=position*1.; float len=color.r+color.g+color.b>2.2?.02:.0125; p+=n*len*layer; p.y-=layer*layer*len*.55; p.xz+=uWind*sin(uTime*3.+position.y*30.)*.0012*layer;`
      : '',
    fragment: /* glsl */ `
      ${shells ? 'vec3 q=vMisc.yzw*42.; float strand=mix(texture(uNoise,q.xy*.13+q.z*.05).b,texture(uNoise,q.zy*.19+q.x*.07).a*.9,.55); alpha=smoothstep(0.,.12,strand*1.25-vMisc.x*.88)*1.02;' : ''}
      vec4 t=texture(uNoise,vec2(p.x+p.z,p.y)*.9);
      albedo=vColor*${shells ? 'mix(.5,1.3,vMisc.x)' : '.5'};
      thin=.45; open=${shells ? 'mix(.55,1.,vMisc.x)' : '.55'};
      vec3 v=normalize(uEye-p); glow=vColor*uSkyCol*pow(clamp(1.-dot(n,v),0.,1.),3.)*.55;`,
  });
  m.vertexColors = true;
  return m;
};

/** Cloth with a woven hem. `uSway` pulls the loose end about in world space. */
const clothMaterial = (sway: THREE.IUniform, lining: Rgb) => {
  const m = litMaterial({
    side: THREE.DoubleSide,
    uniforms: { uSway: sway },
    head: 'uniform vec3 uSway;',
    vertex: 'float k=uv.y; p+=uSway*k*k; p+=(n*sin(uTime*7.-k*5.+position.x*16.)+vec3(0.,sin(uTime*5.3+position.x*9.-k*4.),0.)*.6)*k*k*length(uSway)*.13;',
    fragment: /* glsl */ `
      vec2 q=vUv*vec2(9.,7.); vec2 c=floor(q); vec2 f=fract(q)-.5-(vec2(hash12(c),hash12(c+9.))-.5)*.5;
      float ang=atan(f.y,f.x); float star=step(length(f),.085*(1.+.55*cos(ang*5.)))*step(.62,hash12(c+3.))*step(.12,vUv.y);
      float hem=smoothstep(.925,.935,vUv.y)*(1.-smoothstep(.985,.99,vUv.y));
      vec3 dye=vColor*mix(.7,1.25,texture(uNoise,vUv*vec2(2.,.7)).g);
      albedo=mix(dye,vec3(${GOLD.join(',')}),max(star*.85,hem));
      if(!gl_FrontFacing) albedo=vec3(${lining.join(',')})*mix(.7,1.2,texture(uNoise,vUv).g);
      thin=.35; n=normalize(n+(texture(uNoise,p.xy*3.+p.z).rgb-.5)*.18);`,
  });
  m.vertexColors = true;
  return m;
};

const ring = (y: number, rx: number, rz: number, c: Rgb, x = 0, z = 0): Ring => ({ y, rx, rz, color: c, x, z });

export class Bunny {
  readonly root = new THREE.Group();
  readonly pose = new Pose();
  readonly bones: THREE.Group[] = [];
  readonly glider = new THREE.Group();
  readonly staff: THREE.Group;
  readonly crystal: THREE.Mesh;
  private readonly robeSway = { value: V(0, 0, 0) };
  private readonly capeSway = { value: V(0, 0, 0) };
  private readonly scarfSway = { value: V(0, 0, 0) };
  private readonly spread = { value: 0 };
  private readonly lids: THREE.Object3D[] = [];
  private readonly goal = new Pose();
  private readonly blend = new Pose();
  private stride = 0;
  private clock = 0;
  private blink = 0;
  private landed = 9;

  constructor() {
    RIG.forEach(([parent, x, y, z]) => {
      const b = new THREE.Group();
      b.position.set(x, y, z);
      this.bones.push(b);
      (parent < 0 ? this.root : this.bones[parent]).add(b);
    });
    this.fur();
    this.face();
    this.clothes();
    const { group, crystal } = makeStaff();
    this.staff = group;
    this.crystal = crystal;
    this.bones[ARM_R + 2].add(group);
    group.position.set(0.012, -0.055, 0.03);
    this.wings();
  }

  private fur() {
    const under = furMaterial(0);
    const shell = furMaterial(16);
    const put = (bone: number, g: THREE.BufferGeometry) => {
      const base = new THREE.Mesh(g, under);
      // The shells are too thin to matter to the shadow map, so a plain caster stands in for them.
      const coat = new THREE.InstancedMesh(g, shell, 16);
      const one = new THREE.Matrix4();
      for (let i = 0; i < 16; i++) coat.setMatrixAt(i, one);
      coat.frustumCulled = false;
      this.bones[bone].add(base, coat);
    };
    const shade = (g: THREE.BufferGeometry, f: (p: THREE.Vector3) => Rgb) => {
      const p = g.attributes.position;
      const c = g.attributes.color;
      const v = V(0, 0, 0);
      for (let i = 0; i < p.count; i++) c.setXYZ(i, ...f(v.fromBufferAttribute(p, i)));
      return g;
    };
    const head = shade(
      loft([ring(-0.015, 0.05, 0.055, FUR, 0, 0.006), ring(0.03, 0.108, 0.112, FUR, 0, 0.018), ring(0.095, 0.13, 0.142, FUR, 0, 0.012), ring(0.185, 0.108, 0.13, FUR, 0, 0.002), ring(0.25, 0.074, 0.09, FUR, 0, -0.008), ring(0.284, 0.004, 0.004, FUR, 0, -0.02)], 34, { smooth: 6 }),
      (p) => {
        let c = lerp3(FUR, FUR_DEEP, smooth(0.16, 0.27, p.y) * 0.6);
        c = lerp3(c, FUR_PALE, smooth(0.05, -0.01, p.y) * 0.8);
        c = lerp3(c, CHEEK, smooth(0.075, 0.03, Math.hypot(Math.abs(p.x) - 0.07, p.y - 0.085)) * smooth(0, 0.08, p.z));
        return lerp3(c, FUR_DEEP, smooth(0.02, 0, Math.abs(p.x)) * smooth(0.11, 0.2, p.y) * 0.5);
      },
    );
    // Muzzle: a short loft lying forward.
    const muzzle = at(loft([ring(0.1, 0.086, 0.066, CHEEK, 0, 0.004), ring(0.158, 0.07, 0.056, FUR_PALE, 0, -0.002), ring(0.19, 0.042, 0.038, FUR_PALE, 0, 0.002), ring(0.2, 0.004, 0.004, FUR_PALE, 0, 0.004)], 24, { smooth: 5 }), 0, 0.074, 0, Math.PI / 2, 0, 0);
    put(HEAD, merge([head, muzzle]));
    for (const side of [1, -1]) {
      const ear = side > 0 ? EAR_R : EAR_L;
      const tip = side > 0 ? TIP_R : TIP_L;
      const paint = (g: THREE.BufferGeometry, y0: number) =>
        shade(at(g, 0, 0, 0, 0, side * 0.35, side * -0.06), (p) => {
          const inner = smooth(0.004, 0.012, p.z * Math.cos(0.35) + p.x * side * Math.sin(0.35)) * smooth(0.034, 0.02, Math.abs(p.x));
          return lerp3(lerp3(FUR, FUR_DEEP, smooth(0.28, 0.42, p.y + y0)), PINK, inner * 0.85);
        });
      const dish = { smooth: 5, shape: (a: number) => 1 - 0.42 * Math.max(0, Math.cos(a)) ** 3 };
      put(ear, paint(loft([ring(-0.03, 0.022, 0.02, FUR), ring(0.09, 0.046, 0.026, FUR), ring(0.215, 0.053, 0.022, FUR)], 20, dish), 0));
      put(tip, paint(loft([ring(-0.02, 0.051, 0.021, FUR), ring(0.03, 0.05, 0.021, FUR), ring(0.13, 0.037, 0.015, FUR), ring(0.215, 0.003, 0.003, FUR)], 20, dish), 0.2));
      const [arm, leg] = side > 0 ? [ARM_R, LEG_R] : [ARM_L, LEG_L];
      const paw = [loft([ring(0.02, 0.026, 0.028, FUR), ring(-0.035, 0.026, 0.037, FUR), ring(-0.075, 0.021, 0.029, CHEEK), ring(-0.094, 0.004, 0.006, CHEEK)], 16, { smooth: 4 })];
      paw.push(at(loft([ring(0.02, 0.012, 0.012, FUR), ring(-0.03, 0.013, 0.013, CHEEK), ring(-0.042, 0.002, 0.002, CHEEK)], 10, { smooth: 3 }), side * -0.02, -0.02, 0.02, -0.5, 0, side * -0.6));
      put(arm + 2, merge(paw));
      put(leg + 1, loft([ring(-0.02, 0.03, 0.032, FUR), ring(-0.08, 0.04, 0.042, FUR), ring(-0.165, 0.034, 0.036, FUR)], 18, { smooth: 4 }));
      put(leg + 2, at(loft([ring(-0.055, 0.024, 0.02, FUR, 0, -0.024), ring(-0.01, 0.046, 0.042, FUR, 0, -0.03), ring(0.108, 0.056, 0.032, CHEEK, 0, -0.026)], 18, { smooth: 4 }), 0, -0.065, 0, Math.PI / 2, 0, 0));
      put(leg + 3, at(loft([ring(-0.012, 0.055, 0.031, CHEEK, 0, -0.026), ring(0.066, 0.057, 0.028, CHEEK, 0, -0.025), ring(0.104, 0.01, 0.006, FUR_PALE, 0, -0.012)], 18, { smooth: 4 }), 0, -0.025, 0, Math.PI / 2, 0, 0));
    }
    const tail = new THREE.SphereGeometry(0.066, 20, 14);
    put(TAIL, at(tinted(tail, COTTON), 0, 0.02, -0.05));
  }

  private face() {
    const eyeMat = litMaterial({
      shadow: false,
      fragment: /* glsl */ `
        vec2 q=(vUv-vec2(.75,.5))*vec2(2.,1.)*3.6; float r=length(q);
        vec3 iris=mix(vec3(.62,.3,.05),vec3(.95,.62,.16),smoothstep(.75,.35,r)+.3*texture(uNoise,vec2(atan(q.y,q.x)*.6,r)).b);
        albedo=mix(iris,vec3(.012),smoothstep(.36,.31,r)); albedo=mix(albedo,vec3(.03,.018,.012),smoothstep(.62,.72,r));
        glow=iris*.06*step(.36,r)*step(r,.7)+vec3(1.)*smoothstep(.1,.05,length(q-vec2(-.17,.2)))*(uSkyCol+uSunCol*.2)*1.5; gloss=.9; open=.85;`,
    });
    const skin = propMaterial();
    const features: THREE.BufferGeometry[] = [];
    for (const s of [1, -1]) {
      const socket = new THREE.Group();
      socket.position.set(s * 0.073, 0.128, 0.112);
      socket.rotation.set(-0.04, s * 0.48, 0, 'YXZ');
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.0315, 24, 18), eyeMat);
      // The sphere's painted pole faces +z.
      eye.rotation.y = 0;
      socket.add(eye);
      // The heavy upper lids he is known for, a little lower at the outside.
      const lid = new THREE.Mesh(tinted(new THREE.SphereGeometry(0.0345, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2), FUR_DEEP), skin);
      const hinge = new THREE.Group();
      hinge.rotation.z = s * 0.2;
      hinge.add(lid);
      socket.add(hinge);
      this.lids.push(lid);
      this.bones[HEAD].add(socket);
      for (let i = 0; i < 4; i++) features.push(tube([V(s * 0.03, 0.062 - i * 0.008, 0.176), V(s * 0.1, 0.07 - i * 0.017, 0.17), V(s * 0.165, 0.068 - i * 0.03, 0.135)], 0.0011, 0.0004, 4, 8, [1, 1], [0.6, 0.55, 0.48]));
      features.push(tube([V(0, 0.058, 0.203), V(s * 0.014, 0.047, 0.2), V(s * 0.036, 0.05, 0.186)], 0.0028, 0.0016, 5, 8, [1, 1], [0.05, 0.03, 0.025]));
    }
    features.push(at(tinted(new THREE.SphereGeometry(0.0165, 16, 12).scale(1.35, 0.85, 0.75), [0.36, 0.15, 0.14]), 0, 0.09, 0.196));
    features.push(tube([V(0, 0.08, 0.205), V(0, 0.068, 0.206), V(0, 0.058, 0.203)], 0.0022, 0.0022, 5, 4, [1, 1], [0.05, 0.03, 0.025]));
    this.bones[HEAD].add(new THREE.Mesh(merge(features), skin));
  }

  private clothes() {
    const robe = clothMaterial(this.robeSway, [0.16, 0.09, 0.05]);
    const body = clothMaterial({ value: V(0, 0, 0) }, [0.16, 0.09, 0.05]);
    const uvY = (g: THREE.BufferGeometry, f: (y: number) => number) => {
      const p = g.attributes.position;
      const u = g.attributes.uv;
      for (let i = 0; i < p.count; i++) u.setY(i, f(p.getY(i)));
      return g;
    };
    this.bones[CHEST].add(new THREE.Mesh(uvY(loft([ring(-0.05, 0.112, 0.092, ROBE), ring(0.045, 0.126, 0.1, ROBE), ring(0.118, 0.12, 0.084, ROBE), ring(0.155, 0.076, 0.062, ROBE), ring(0.19, 0.05, 0.05, ROBE)], 26, { smooth: 4 }), (y) => 0.55 - y), body));
    this.bones[SPINE].add(new THREE.Mesh(uvY(loft([ring(-0.05, 0.116, 0.098, ROBE), ring(0.1, 0.114, 0.094, ROBE)], 26, { smooth: 2 }), (y) => 0.62 - y), body));
    const skirt = loft([ring(0.09, 0.118, 0.1, ROBE), ring(0, 0.152, 0.14, ROBE), ring(-0.12, 0.2, 0.195, ROBE), ring(-0.27, 0.235, 0.235, ROBE)], 40, { smooth: 5, shape: (a, k) => 1 + Math.sin(a * 9) * 0.055 * k });
    this.bones[HIPS].add(new THREE.Mesh(uvY(skirt, (y) => (0.09 - y) / 0.36), robe));
    const kit: THREE.BufferGeometry[] = [];
    kit.push(at(tinted(new THREE.TorusGeometry(0.119, 0.013, 8, 30).scale(1, 0.86, 1), [0.17, 0.09, 0.045]), 0, 0.075, 0, Math.PI / 2, 0, 0));
    kit.push(at(box(0.05, 0.036, 0.014, GOLD), 0, 0.075, 0.108));
    // Satchel, a vial, and a little rolled map.
    kit.push(at(tinted(new THREE.SphereGeometry(0.06, 14, 10).scale(1, 1.05, 0.62), [0.23, 0.13, 0.065]), -0.135, -0.005, 0.045, 0, -1.1, 0), at(box(0.07, 0.03, 0.05, [0.17, 0.09, 0.045]), -0.148, 0.035, 0.05, 0, -1.1, 0));
    kit.push(at(cyl(0.013, 0.013, 0.1, 8, [0.62, 0.52, 0.36]), 0.13, 0.03, 0.04, 0.3, 0, 0.5));
    this.bones[HIPS].add(new THREE.Mesh(merge(kit), propMaterial()));
    const vial = new THREE.Mesh(at(tinted(new THREE.SphereGeometry(0.02, 10, 8).scale(1, 1.3, 1), [0.25, 0.9, 0.7]), 0.1, 0.03, 0.09), glowMaterial(0.7));
    this.bones[HIPS].add(vial);
    for (const side of [1, -1]) {
      const arm = side > 0 ? ARM_R : ARM_L;
      this.bones[arm].add(new THREE.Mesh(uvY(loft([ring(-0.14, 0.04, 0.042, ROBE), ring(-0.05, 0.045, 0.047, ROBE), ring(0.012, 0.05, 0.05, ROBE), ring(0.045, 0.018, 0.02, ROBE)], 18, { smooth: 4 }), (y) => 0.5 - y), body));
      // Wide wizard sleeves, longest underneath.
      this.bones[arm + 1].add(new THREE.Mesh(uvY(at(loft([ring(0.025, 0.041, 0.043, ROBE), ring(-0.06, 0.054, 0.062, ROBE), ring(-0.115, 0.066, 0.088, ROBE_LIGHT, 0, -0.012)], 24, { smooth: 4, shape: (a, k) => 1 + Math.max(0, -Math.cos(a)) * k * 0.25 }), 0, 0, 0), (y) => 0.5 + clamp01((0.025 - y) / 0.14) * 0.49), body));
    }

    // The cape: a sheet that hangs from the shoulders and streams behind.
    const cape = new THREE.PlaneGeometry(1, 1, 18, 16);
    const p = cape.attributes.position;
    const uv = cape.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i) * 2;
      const k = 0.5 - p.getY(i);
      const a = u * (1.45 - k * 0.55);
      const R = 0.1 + k * 0.14 + Math.cos(u * 11) * 0.012 * k;
      p.setXYZ(i, Math.sin(a) * R * (1.22 - k * 0.1), 0.165 - k * 0.5 - Math.abs(u) * 0.03 * (1 - k), -Math.cos(a) * R * 1.02 + 0.012);
      uv.setXY(i, u * 0.5 + 0.5, k);
    }
    cape.computeVertexNormals();
    this.bones[CHEST].add(new THREE.Mesh(tinted(cape, ROBE_LIGHT), clothMaterial(this.capeSway, [0.33, 0.13, 0.05])));

    // A mustard scarf, because the mornings are cold.
    const wool: Rgb = [0.55, 0.3, 0.05];
    const knit = litMaterial({
      side: THREE.DoubleSide, uniforms: { uSway: this.scarfSway }, head: 'uniform vec3 uSway;',
      vertex: 'float k=max(0.,uv.x-1.); p+=uSway*k*k+vec3(0.,1.,0.)*sin(uTime*8.-k*6.)*.05*k*length(uSway); p.x+=sin(uTime*6.3-k*5.)*.04*k*length(uSway);',
      fragment: 'float rib=sin(vUv.y*90.+sin(vUv.x*70.)*.6)*.5+.5; albedo=vColor*mix(.55,1.1,rib)*mix(vec3(1.),vec3(.35,.2,.35),step(.5,fract(vUv.x*3.))*step(1.,vUv.x)); thin=.3;',
    });
    knit.vertexColors = true;
    const wrap = at(tinted(new THREE.TorusGeometry(0.07, 0.031, 12, 30).scale(1.06, 0.98, 1), wool), 0, 0.172, 0.006, Math.PI / 2 - 0.12, 0, 0);
    const tailCloth = new THREE.PlaneGeometry(0.4, 0.062, 16, 3);
    const tp = tailCloth.attributes.position;
    const tu = tailCloth.attributes.uv;
    for (let i = 0; i < tp.count; i++) {
      const k = tp.getX(i) / 0.4 + 0.5;
      tp.setXYZ(i, 0.06 + tp.getY(i), 0.165 - k * 0.3, -0.06 - Math.sin(k * 2) * 0.06);
      tu.setXY(i, 1 + k, tu.getY(i));
    }
    tailCloth.computeVertexNormals();
    this.bones[CHEST].add(new THREE.Mesh(merge([wrap, tinted(tailCloth, wool)]), knit));

    // The hat sits back between the ears, and its tip gave up long ago.
    const felt = clothMaterial({ value: V(0, 0, 0) }, [0.16, 0.09, 0.05]);
    const crown = uvY(loft([ring(0, 0.112, 0.112, ROBE), ring(0.07, 0.098, 0.098, ROBE), ring(0.16, 0.07, 0.07, ROBE, 0.004, -0.012), ring(0.25, 0.045, 0.044, ROBE, 0.016, -0.05), ring(0.3, 0.028, 0.028, ROBE_LIGHT, 0.036, -0.105), ring(0.292, 0.012, 0.012, ROBE_LIGHT, 0.05, -0.155)], 26, { smooth: 5, shape: (a, k) => 1 + Math.sin(k * 26 + a) * 0.022 }), (y) => 0.9 - y * 2.2);
    const brim = loft([ring(0.004, 0.108, 0.108, ROBE), ring(-0.002, 0.15, 0.15, ROBE), ring(-0.012, 0.205, 0.2, ROBE_LIGHT)], 40, { smooth: 4, shape: (a, k) => 1 + Math.sin(a * 2 + 0.6) * 0.05 * k });
    const bp = brim.attributes.position;
    for (let i = 0; i < bp.count; i++) bp.setY(i, bp.getY(i) + Math.sin(Math.atan2(bp.getX(i), bp.getZ(i)) * 2 + 1) * 0.02 * smooth(0.12, 0.2, Math.hypot(bp.getX(i), bp.getZ(i))));
    brim.computeVertexNormals();
    uvY(brim, () => 0.3);
    const hat = new THREE.Group();
    hat.add(new THREE.Mesh(merge([crown, brim]), felt), new THREE.Mesh(merge([at(tinted(new THREE.TorusGeometry(0.108, 0.011, 8, 32).scale(1, 1, 1.5), GOLD), 0, 0.018, 0, Math.PI / 2, 0, 0), at(box(0.04, 0.036, 0.012, GOLD), 0, 0.02, 0.112)]), propMaterial()));
    hat.position.set(0, 0.226, 0.012);
    hat.rotation.set(-0.16, 0, 0.05);
    this.bones[HEAD].add(hat);
  }

  /** The glider: his staff laid crosswise, with patched sailcloth that opens out of it. */
  private wings() {
    const sail = new THREE.PlaneGeometry(2, 1, 48, 12);
    const p = sail.attributes.position;
    const uv = sail.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i);
      const k = 0.5 - p.getY(i);
      const a = Math.abs(u);
      const chord = 0.86 * (1 - a ** 2.4 * 0.72) + 0.1 * (1 - Math.abs(Math.sin(a * Math.PI * 4)) ** 0.6) * 1.2;
      p.setXYZ(i, u * 1.72, 0.3 * (1 - a * a) + Math.sin(k * Math.PI) * 0.12 * (1 - a * 0.6) - a * a * 0.1, 0.24 - a ** 1.5 * 0.62 - k * chord);
      uv.setXY(i, u * 0.5 + 0.5, k);
    }
    sail.computeVertexNormals();
    const cloth = litMaterial({
      side: THREE.DoubleSide, uniforms: { uSpread: this.spread }, head: 'uniform float uSpread;',
      vertex: /* glsl */ `
        vec3 q=position; float s=uSpread; q.x*=mix(.12,1.,s); q.z=mix(q.z*.12,q.z,s); q.y*=mix(.2,1.,s);
        q.y+=sin(uTime*13.+q.x*5.+uv.y*7.)*.011*uv.y; p=(M*vec4(q,1.)).xyz;`,
      fragment: /* glsl */ `
        vec2 q=vUv*vec2(16.,4.); q.y+=.4*sin(vUv.x*20.); vec2 c=floor(q), f=fract(q);
        float h=hash12(c+4.); vec3 dye=h<.34?vec3(.62,.53,.37):h<.55?vec3(.07,.1,.26):h<.74?vec3(.5,.24,.07):h<.88?vec3(.17,.26,.17):vec3(.42,.1,.08);
        float seam=min(min(f.x,1.-f.x),min(f.y,1.-f.y)); albedo=dye*mix(.75,1.2,texture(uNoise,vUv*vec2(3.,1.5)).g);
        albedo=mix(albedo,vec3(.75,.66,.48),step(seam,.075)*step(.5,fract((f.x+f.y)*7.))*.8); albedo*=mix(.6,1.,smoothstep(0.,.06,seam));
        float edge=smoothstep(.93,.95,vUv.y); albedo=mix(albedo,vec3(.05,.065,.17),edge); thin=.9;`,
    });
    const mesh = new THREE.Mesh(sail, cloth);
    mesh.frustumCulled = false;
    const WOOD: Rgb = [0.24, 0.14, 0.07];
    const ribs: THREE.BufferGeometry[] = [];
    for (const s of [-1, 1]) {
      ribs.push(tube([V(0, 0.3, 0.25), V(s * 0.75, 0.24, 0.1), V(s * 1.7, -0.09, -0.36)], 0.018, 0.009, 6, 16, [1, 1], WOOD));
      for (const a of [0.25, 0.5, 0.75]) ribs.push(tube([V(s * a * 1.72, 0.3 * (1 - a * a) - a * a * 0.1, 0.24 - a ** 1.5 * 0.62), V(s * a * 1.72, 0.41 * (1 - a * a) - a * a * 0.05, -0.1 - a ** 1.5 * 0.62), V(s * a * 1.72, 0.3 * (1 - a * a) - a * a * 0.1, -0.55 - a ** 1.5 * 0.4)], 0.009, 0.006, 5, 8, [1, 1], WOOD));
      ribs.push(tube([V(s * 0.17, 0, 0.03), V(s * 0.3, 0.14, 0.08), V(s * 0.46, 0.25, 0.14)], 0.007, 0.007, 5, 6, [1, 1], [0.4, 0.33, 0.2]));
    }
    ribs.push(at(cyl(0.017, 0.017, 0.9, 8, WOOD), 0, 0, 0.03, 0, 0, Math.PI / 2), tube([V(0, 0.3, 0.25), V(0, 0.42, -0.2), V(0, 0.3, -0.72)], 0.014, 0.008, 6, 10, [1, 1], WOOD));
    const frame = new THREE.Mesh(merge(ribs), propMaterial());
    this.glider.add(mesh, frame);
    this.glider.userData.frame = frame;
    this.root.add(this.glider);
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
      this.pose.turn[ARM_R].slerp(Pose.turnOf(-0.62, 0, 0.42), 0.8);
      this.pose.turn[ARM_R + 1].slerp(Pose.turnOf(-0.95, 0.25, 0), 0.8);
      this.pose.turn[ARM_R + 2].slerp(Pose.turnOf(1.55, 0, -0.34), 0.85);
    }
    this.bones[0].position.set(this.pose.root.x, 0.42 + this.pose.root.y, this.pose.root.z);
    for (let i = 0; i < 23; i++) this.bones[i].quaternion.copy(this.pose.turn[i]);

    this.root.rotation.set(0, s.yaw + Math.PI, 0, 'YXZ');
    this.staff.visible = !flying;
    this.spread.value = mix(this.spread.value, flying ? 1 : 0, ease(flying ? 5 : 12, dt));
    this.glider.visible = this.spread.value > 0.03;
    (this.glider.userData.frame as THREE.Mesh).scale.set(mix(0.2, 1, this.spread.value), 1, mix(0.2, 1, this.spread.value));

    // Loose cloth drags behind however he moves.
    const drag = s.velocity.clone().multiplyScalar(-1);
    const speed = drag.length();
    if (speed > 0.01) drag.multiplyScalar(Math.min(1, speed / 11) / speed);
    const gust = V(Math.sin(this.clock * 1.3), 0, Math.cos(this.clock * 0.9)).multiplyScalar(0.03);
    for (const [u, k, rate] of [[this.robeSway, 0.14, 7], [this.capeSway, flying ? 0.34 : 0.3, 5], [this.scarfSway, 0.42, 6]] as const)
      u.value.lerp(drag.clone().multiplyScalar(k).add(gust), ease(rate, dt));

    this.blink = this.blink > 0 ? this.blink - dt : Math.sin(this.clock * 2.7) * Math.sin(this.clock * 0.83) > 0.93 ? 0.16 : 0;
    const shut = this.blink > 0 ? 0.95 : flying ? -0.12 : -0.3;
    for (const l of this.lids) l.rotation.x = shut;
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
    const reach = -Math.PI + 0.22 - (lean - 1) + 0.12;
    for (const [arm, k] of [[ARM_R, 1], [ARM_L, -1]] as const) g.set(arm, reach, 0, k * 0.16).set(arm + 1, -0.12, 0, k * -0.12).set(arm + 2, 0.1);
    for (const [leg, k] of [[LEG_R, 1], [LEG_L, -1]] as const)
      g.set(leg, 0.32 + kick * k + s.bank * 0.12 * k, 0, k * 0.1).set(leg + 1, 0.3 - kick * k * 0.8).set(leg + 2, 0.75).set(leg + 3, 0.1);
    g.set(TAIL, -0.2 + flap);
  }

  /** After the pose is set, hangs the glider from his paws and tips the whole of him into the turn. */
  hang(s: { path: number; bank: number }) {
    if (!this.glider.visible) return;
    this.root.updateMatrixWorld(true);
    const r = V(0, -0.05, 0).applyMatrix4(this.bones[ARM_R + 2].matrixWorld);
    const l = V(0, -0.05, 0).applyMatrix4(this.bones[ARM_L + 2].matrixWorld);
    this.glider.position.copy(this.root.worldToLocal(r.add(l).multiplyScalar(0.5)));
    this.glider.rotation.set(clamp(-s.path, -0.7, 1) * 0.55, 0, 0);
    this.root.rotation.z = s.bank * 0.75;
    this.root.rotation.x = clamp(-s.path, -0.7, 1) * 0.35;
  }

}

/** A crooked staff whose fork holds a stone that takes the colour of the readied spell. */
export function makeStaff() {
  const wood: Rgb = [0.22, 0.13, 0.065];
  const group = new THREE.Group();
  const g = merge([
    tube([V(0, -0.52, 0), V(0.008, -0.2, 0.004), V(-0.006, 0.1, 0), V(0.006, 0.36, 0.004), V(0, 0.5, 0)], 0.013, 0.017, 9, 30, [2, 2], wood),
    tube([V(0, 0.47, 0), V(0.055, 0.55, 0), V(0.066, 0.64, 0), V(0.02, 0.71, 0), V(-0.036, 0.7, 0)], 0.015, 0.006, 8, 18, [1, 1], wood),
    tube([V(0, 0.47, 0), V(-0.042, 0.53, 0.008), V(-0.055, 0.6, 0.004)], 0.012, 0.005, 7, 12, [1, 1], wood),
    tube([V(0, 0.44, 0), V(0.017, 0.46, 0.012), V(-0.013, 0.48, 0.015), V(0.012, 0.5, 0.013)], 0.006, 0.005, 6, 14, [1, 1], [0.5, 0.36, 0.12]),
  ]);
  const crystal = new THREE.Mesh(at(tinted(new THREE.OctahedronGeometry(0.032, 0).scale(0.8, 1.35, 0.8), [1, 1, 1]), 0.006, 0.6, 0), glowMaterial(1.4));
  group.add(new THREE.Mesh(g, propMaterial()), crystal);
  return { group, crystal };
}
