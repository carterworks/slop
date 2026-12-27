import * as THREE from 'three';
import type { Game, Item } from '../game/game';
import { MATERIALS, type Material } from '../game/craft';
import { hash2, mix, noise2, smooth } from '../core/math';
import { feather } from './bunny-parts';
import { DENT } from './cloth';
import { at, loft, merge, tinted, tube, type Rgb } from './kit';
import { all, blend3, egg, painted, sheet, skin, V } from './sculpt';
import { litMaterial } from './shared';
import { cutStone, quartz } from './staff';

export const MATERIAL_COLOR: Record<Material, Rgb> = {
  moss: [0.42, 0.85, 0.22], ember: [1, 0.42, 0.1], dew: [0.25, 0.85, 0.85], feather: [0.95, 0.88, 0.7], slate: [0.45, 0.55, 1],
  amber: [1, 0.62, 0.16], frost: [0.7, 0.92, 1], sunstone: [1, 0.86, 0.35],
};

/** What a part is made of, kept in `uv.x`'s whole number so that one material can draw everything in a find. */
const STUFF = { plain: 0, jewel: 1, stone: 2, leaf: 3, gill: 4 } as const;

/** Marks a part, keeping its own `uv` in the fractions. */
const of = (stuff: keyof typeof STUFF, g: THREE.BufferGeometry) => {
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, STUFF[stuff] * 2 + Math.min(0.999, Math.max(0.001, uv.getX(i))), uv.getY(i));
  return g;
};
const pick = (i: number, k: number) => hash2(i, k, 611);

/** A cushion of star moss, each sprig a little whorl of leaves, with a few capsules up on red stalks. */
const moss = (fine: boolean) => {
  const lumps = [[0, 0, 0.12, 0.085], [0.12, 0.05, 0.085, 0.06], [-0.11, 0.06, 0.09, 0.058], [0.02, -0.12, 0.085, 0.055], [-0.09, -0.09, 0.06, 0.04]] as const;
  const field = all(0.05, ...lumps.map(([x, z, r, h]) => egg([x, 0, z], [r, h, r])));
  const mound = painted(skin((x, y, z) => Math.max(field(x, y, z), -0.03 - y), [-0.23, -0.05, -0.24], [0.24, 0.12, 0.18], fine ? 0.0085 : 0.022), (p) => blend3([0.02, 0.036, 0.008], [0.075, 0.115, 0.018], smooth(0, 0.09, p.y)));
  const parts = [of('leaf', mound)];
  const spots = mound.attributes.position;
  const face = mound.attributes.normal;
  const up = V(0, 1, 0);
  const n = V(0, 0, 0);
  const every = Math.max(1, Math.round(spots.count / (fine ? 1000 : 90)));
  for (let i = 0; i < spots.count; i += every) {
    if (spots.getY(i) < 0.004) continue;
    n.fromBufferAttribute(face, i);
    const size = (fine ? 0.017 : 0.032) * (0.7 + pick(i, 1) * 0.7);
    const leaves = fine ? 6 : 4;
    const pos: number[] = [];
    const col: number[] = [];
    for (let l = 0; l < leaves; l++) {
      const a = (l / leaves) * 6.283 + pick(i, 2) * 6;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const tall = size * (0.55 + (l % 2) * 0.45);
      pos.push(-s * size * 0.17, 0, c * size * 0.17, s * size * 0.17, 0, -c * size * 0.17, c * size, tall, s * size);
      const tip = blend3([0.13, 0.21, 0.035], [0.3, 0.34, 0.06], pick(i, 3));
      col.push(0.04, 0.075, 0.014, 0.04, 0.075, 0.014, ...tip);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, k) => up.getComponent(k % 3)), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2).fill(0.5), 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, n)).translate(spots.getX(i), spots.getY(i), spots.getZ(i));
    parts.push(of('leaf', g));
  }
  for (let i = 0; i < (fine ? 11 : 4); i++) {
    const [x, z] = [(pick(i, 5) - 0.5) * 0.22, (pick(i, 6) - 0.5) * 0.2];
    const h = 0.12 + pick(i, 7) * 0.07;
    const lean = V((pick(i, 8) - 0.5) * 0.06, h, (pick(i, 9) - 0.5) * 0.06);
    parts.push(of('plain', tube([V(x, 0.04, z), V(x + lean.x * 0.3, h * 0.7, z + lean.z * 0.3), V(x + lean.x, h, z + lean.z)], 0.0016, 0.0012, fine ? 5 : 3, fine ? 8 : 3, [1, 1], [0.32, 0.075, 0.03])));
    parts.push(of('plain', at(tinted(new THREE.SphereGeometry(0.0062, fine ? 10 : 5, fine ? 8 : 4).scale(1, 1.9, 1), [0.4, 0.2, 0.05]), x + lean.x * 1.05, h + 0.008, z + lean.z * 1.05, 0.5, i, 0)));
  }
  for (let i = 0; i < (fine ? 9 : 3); i++) {
    const [x, z] = [(pick(i, 15) - 0.5) * 0.26, (pick(i, 16) - 0.5) * 0.24];
    let y = 0.11;
    while (y > 0 && field(x, y, z) > 0) y -= 0.004;
    parts.push(of('jewel', at(tinted(new THREE.SphereGeometry(0.007 + pick(i, 17) * 0.005, fine ? 14 : 6, fine ? 10 : 4), [0.62, 0.95, 0.72]), x, y + 0.012, z)));
  }
  return merge(parts);
};

/** A cap with its gills below, a ragged ring on the stalk, and embers showing through the cracks. */
const mushroom = (x: number, z: number, h: number, r: number, seed: number, fine: boolean) => {
  const [round, up] = fine ? [40, 26] : [14, 9];
  const lean = V((pick(seed, 1) - 0.5) * 0.05, h, (pick(seed, 2) - 0.5) * 0.05);
  const wobble = (a: number) => 1 + 0.06 * Math.sin(a * 2 + seed) + 0.035 * Math.sin(a * 5 + seed * 2);
  const crown = sheet({ cols: round, rows: up, closed: true, flip: true }, (u, v) => {
    const a = u * 6.2832;
    const k = Math.sin(v * Math.PI * 0.5);
    return V(Math.sin(a) * r * k * wobble(a), r * 0.72 * Math.cos(v * Math.PI * 0.5) ** 0.85 - k ** 8 * r * 0.1 + noise2(Math.sin(a) * k * 3 + seed, Math.cos(a) * k * 3, 81) * r * 0.05, Math.cos(a) * r * k * wobble(a));
  });
  painted(crown, (p) => blend3([0.3, 0.035, 0.012], [0.66, 0.2, 0.035], smooth(0.5, 1, Math.hypot(p.x, p.z) / r)));
  const under = sheet({ cols: round * 2, rows: fine ? 8 : 3, closed: true, uv: (u, v) => [u, v] }, (u, v) => {
    const a = u * 6.2832;
    const k = mix(1, 0.14, v);
    return V(Math.sin(a) * r * k * wobble(a), -r * 0.1 + Math.sin(v * 2.6) * r * 0.2, Math.cos(a) * r * k * wobble(a));
  });
  const turn = (g: THREE.BufferGeometry) => at(g, x + lean.x, lean.y, z + lean.z, lean.z * 4, 0, -lean.x * 4);
  const parts = [of('plain', turn(crown)), of('gill', turn(tinted(under, [0.7, 0.36, 0.12])))];
  parts.push(of('plain', tube([V(x, -0.01, z), V(x + lean.x * 0.15, h * 0.4, z + lean.z * 0.2), V(x + lean.x, h + r * 0.1, z + lean.z)], r * 0.24, r * 0.15, fine ? 16 : 7, fine ? 16 : 4, [1, 1], [0.5, 0.36, 0.22])));
  if (fine) {
    const skirt = sheet({ cols: 36, rows: 5, closed: true, flip: true }, (u, v) => {
      const a = u * 6.2832;
      const q = r * (0.17 + v * 0.17) * (1 + Math.sin(a * 9 + seed) * 0.08 * v);
      return V(x + lean.x * 0.7 + Math.sin(a) * q, h * 0.74 - v * v * r * 0.24 - (hash2(Math.round(u * 36), seed, 5) * v ** 4) * r * 0.12, z + lean.z * 0.7 + Math.cos(a) * q);
    });
    parts.push(of('plain', tinted(skirt, [0.58, 0.4, 0.24])));
    for (let i = 0; i < 17; i++) {
      const [a, k] = [i * 2.4, Math.sqrt((i + 0.5) / 17) * 0.86];
      const s = r * (0.035 + pick(i, seed) * 0.05);
      parts.push(of('plain', turn(at(tinted(new THREE.IcosahedronGeometry(s, 1).scale(1, 0.55, 1), [0.72, 0.55, 0.36]), Math.sin(a) * r * k * wobble(a), r * 0.73 * Math.cos(Math.asin(k)) ** 0.85, Math.cos(a) * r * k * wobble(a), k * 0.8 * Math.cos(a), 0, -k * 0.8 * Math.sin(a)))));
    }
  }
  return parts;
};
const ember = (fine: boolean) => merge(([[0, 0, 0.17, 0.095], [0.12, 0.05, 0.11, 0.062], [-0.095, 0.085, 0.08, 0.048], [-0.07, -0.1, 0.125, 0.058], [0.085, -0.095, 0.055, 0.034], [0.03, 0.12, 0.045, 0.026]] as const).flatMap(([x, z, h, r], i) => mushroom(x, z, h, r, i + 3, fine)));

/** Drops gathered in the pleats of a lady's mantle leaf. */
const dew = (fine: boolean) => {
  const lobes = 9;
  const cup = (a: number, k: number) => {
    const edge = 0.19 * (0.86 + 0.14 * Math.abs(Math.cos(a * lobes * 0.5)) ** 0.6);
    return V(Math.sin(a) * edge * k, 0.05 + k * k * 0.055 + Math.cos(a * lobes) * 0.009 * k + noise2(Math.sin(a) * 2, Math.cos(a) * 2, 91) * 0.02 * k, Math.cos(a) * edge * k);
  };
  const leaf = sheet({ cols: fine ? 108 : 27, rows: fine ? 14 : 4, closed: true, flip: true, uv: (u, v) => [u, v] }, (u, v) => cup(u * 6.2832, 0.03 + v * 0.97));
  painted(leaf, (p) => blend3([0.09, 0.17, 0.05], [0.16, 0.27, 0.1], smooth(0.02, 0.18, Math.hypot(p.x, p.z))));
  const parts = [of('leaf', leaf), of('plain', tube([V(0, 0.052, 0), V(0.01, 0.02, 0.01), V(0.03, -0.05, 0.02)], 0.004, 0.005, 6, 6, [1, 1], [0.12, 0.17, 0.06]))];
  for (let i = 0; i < (fine ? 34 : 10); i++) {
    const big = i < 5;
    const k = big ? [0, 0.42, 0.5, 0.46, 0.55][i] : 0.35 + pick(i, 21) * 0.64;
    const a = big ? i * 1.9 : ((Math.floor(pick(i, 22) * lobes) + 0.5) / lobes) * 6.2832 + (pick(i, 23) - 0.5) * 0.25;
    const r = big ? [0.036, 0.021, 0.016, 0.024, 0.013][i] : 0.0035 + pick(i, 24) * 0.0055;
    const c = cup(a, k);
    parts.push(of('jewel', at(tinted(new THREE.SphereGeometry(r, fine ? (big ? 24 : 12) : 7, fine ? (big ? 18 : 9) : 5).scale(1.08, 0.8, 1.08), [0.55, 0.95, 0.95]), c.x, c.y + r * 0.62, c.z)));
  }
  return merge(parts);
};

const plumes = (fine: boolean) => merge(([[0, 0, 0.75, 0.12, 1], [0.05, 0.9, 1.15, -0.4, 0.72], [-0.05, -1.1, 1.0, 0.5, 0.6]] as const).slice(0, fine ? 3 : 2).map(([x, turn, tip, roll, s], i) => {
  const g = feather(0.5 * s, 0.05 * s, i === 1 ? [0.16, 0.1, 0.05] : [0.25, 0.155, 0.075], i === 1 ? [0.5, 0.32, 0.13] : [0.74, 0.62, 0.42]);
  return at(g, x, -0.03, 0, tip, turn, roll);
}));

/** Shards of stone with something crystalline grown on them. */
const cluster = (o: { count: number; r: [number, number]; tall: [number, number]; lean: number; spread: number; color: Rgb; deep: Rgb; rock: Rgb; seed: number }) => (fine: boolean) => {
  const parts: THREE.BufferGeometry[] = [];
  const bed = all(0.03, egg([0, -0.01, 0], [0.13, 0.045, 0.1]), egg([0.08, -0.01, 0.05], [0.07, 0.05, 0.07], [0, 0.6, 0]), egg([-0.07, -0.015, -0.04], [0.09, 0.045, 0.06]));
  const chipped = (x: number, y: number, z: number) => bed(x, y, z) + Math.abs(noise2(x * 24 + y * 9, z * 24 - y * 13, 95)) * 0.014 - 0.004;
  parts.push(of('stone', tinted(skin(chipped, [-0.2, -0.07, -0.16], [0.2, 0.08, 0.16], fine ? 0.0095 : 0.022), o.rock)));
  for (let i = 0; i < (fine ? o.count : Math.ceil(o.count * 0.45)); i++) {
    const k = Math.sqrt(i / o.count);
    const a = i * 2.39996 + pick(i, o.seed);
    const big = (1 - k * 0.72) * (0.8 + pick(i, o.seed + 1) * 0.4);
    const r = mix(o.r[0], o.r[1], big);
    const tall = mix(o.tall[0], o.tall[1], big);
    const g = cutStone(quartz(r, tall, o.seed + i));
    painted(g, (p) => blend3(o.deep, o.color, smooth(-tall * 0.3, tall, p.y)));
    const lean = k * o.lean;
    parts.push(of('jewel', at(g, Math.sin(a) * k * o.spread, 0.012 + tall * 0.55 * Math.cos(lean), Math.cos(a) * k * o.spread, lean * Math.cos(a), 0, -lean * Math.sin(a))));
  }
  return merge(parts);
};

/** Leaves of slate that split along the grain, with a bright vein through them. */
const slate = (fine: boolean) => merge(Array.from({ length: fine ? 9 : 5 }, (_, i) => {
  const [w, h, d] = [0.05 + pick(i, 41) * 0.045, 0.13 + pick(i, 42) * 0.15, 0.019 + pick(i, 43) * 0.016];
  const cols = fine ? 26 : 9;
  const rough = (a: number) => 1 + 0.16 * noise2(Math.cos(a) * 2.2 + i * 5, Math.sin(a) * 2.2, 97) + 0.09 * noise2(Math.cos(a) * 6 + i, Math.sin(a) * 6, 98);
  const plate = sheet({ cols, rows: fine ? 14 : 5, closed: true }, (u, v) => {
    const a = u * 6.2832;
    const side = v * 2 - 1;
    const face = Math.min(1, (1 - Math.abs(side)) * 3.2);
    const shape = Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)) * 0.96) ** -0.34 * rough(a);
    const lift = Math.sign(side) * d * Math.min(1, Math.abs(side) * 1.5 + 0.0) * (1 + noise2(Math.cos(a) * face * 3, i + side, 99) * 0.4);
    const step = Math.round(noise2(Math.sin(a) * 1.3 + i, side * 2, 96) * 3) * 0.004;
    return V(Math.cos(a) * w * shape * (1 - face * 0.999) + step, Math.sin(a) * h * 0.5 * shape * (1 - face * 0.999), lift);
  });
  tinted(plate, [0.05 + pick(i, 44) * 0.03, 0.062 + pick(i, 44) * 0.03, 0.085 + pick(i, 45) * 0.035]);
  const a = i * 2.39996;
  const k = Math.sqrt(i / 9) * 0.13;
  return of('stone', at(plate, Math.sin(a) * k, h * 0.4, Math.cos(a) * k, k * 3.4 * Math.cos(a), a * 0.4 + pick(i, 46), -k * 3.4 * Math.sin(a)));
}));

const amber = (fine: boolean) => {
  const seg: [number, number] = fine ? [30, 22] : [10, 7];
  const nodule = (r: number, s: number) => {
    const g = new THREE.SphereGeometry(r, ...seg);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const q = V(p.getX(i), p.getY(i), p.getZ(i)).divideScalar(r);
      q.multiplyScalar(r * (1 + 0.22 * noise2(q.x * 1.3 + s, q.y * 1.3 + q.z, 88) + 0.07 * noise2(q.x * 3.4 + s, q.y * 3.4 - q.z * 2, 89)));
      p.setXYZ(i, q.x * 1.1, q.y * 0.92, q.z);
    }
    g.computeVertexNormals();
    return painted(g, (v) => blend3([0.5, 0.13, 0.015], [1, 0.52, 0.09], smooth(-r, r, v.y)));
  };
  const crust = all(0.02, egg([0, -0.012, 0], [0.15, 0.026, 0.09], [0, 0.3, 0.08]), egg([0.06, -0.006, 0.03], [0.09, 0.028, 0.05], [0, -0.4, 0]));
  const bark = tinted(skin((x, y, z) => crust(x, y, z) + Math.abs(noise2(x * 13, z * 42 + y * 9, 87)) * 0.013 - 0.004, [-0.19, -0.06, -0.13], [0.19, 0.05, 0.13], fine ? 0.0085 : 0.02), [0.1, 0.06, 0.036]);
  const drip = loft([{ y: 0.012, rx: 0.002, color: [1, 0.52, 0.09] }, { y: 0.007, rx: 0.014, color: [1, 0.52, 0.09] }, { y: 0, rx: 0.02, color: [1, 0.5, 0.08] }, { y: -0.03, rx: 0.011, color: [0.9, 0.36, 0.05] }, { y: -0.055, rx: 0.015, color: [0.8, 0.3, 0.04] }, { y: -0.072, rx: 0.002, color: [0.7, 0.24, 0.03] }], fine ? 16 : 7, { smooth: fine ? 5 : 1 });
  return merge([of('stone', bark), ...([[0, 0.058, 0, 0.068], [0.085, 0.036, 0.035, 0.036], [-0.078, 0.03, 0.028, 0.03], [-0.03, 0.026, -0.06, 0.024], [0.05, 0.022, -0.055, 0.017]] as const).map(([x, y, z, r], i) => of('jewel', at(nodule(r, i * 7), x, y, z, 0, i, 0))), of('jewel', at(drip, 0.12, 0.028, 0.04, 0.2, 0, 0.5))]);
};

const BUILD: Record<Material, (fine: boolean) => THREE.BufferGeometry> = {
  moss, ember, dew, slate, amber, feather: plumes,
  frost: cluster({ count: 15, r: [0.006, 0.019], tall: [0.03, 0.155], lean: 0.95, spread: 0.105, color: [0.86, 0.96, 1], deep: [0.42, 0.7, 0.92], rock: [0.2, 0.24, 0.28], seed: 5 }),
  sunstone: cluster({ count: 11, r: [0.011, 0.028], tall: [0.026, 0.088], lean: 0.85, spread: 0.115, color: [1, 0.72, 0.24], deep: [0.82, 0.27, 0.06], rock: [0.13, 0.1, 0.075], seed: 9 }),
};

const material = (kind: Material) => {
  const [r, g, b] = MATERIAL_COLOR[kind];
  const m = litMaterial({
    side: THREE.DoubleSide, lift: 0.35,
    pass: { vIn: 'vec3', vWay: 'vec3' },
    vertex: `vIn=position; vMisc.xyz=origin; mat3 R=mat3(M); vWay=vec3(dot(R[0],p-uEye),dot(R[1],p-uEye),dot(R[2],p-uEye))/dot(R[0],R[0]); ${kind === 'feather' ? 'p=sway(p,position.y*position.y*.12);' : ''}`,
    fragmentHead: `${DENT}
      vec3 skyOf(vec3 d){ return mix(mix(uGroundCol,uHorizon,smoothstep(-.4,.05,d.y)),uZenith,clamp(d.y,0.,1.)); }`,
    fragment: /* glsl */ `
      float stuff=floor(vUv.x*.5+.001), u=vUv.x-stuff*2.; vec3 v=normalize(uEye-p), way=normalize(vWay); float f=1.-clamp(dot(n,v),0.,1.);
      float isJewel=step(.5,stuff)*step(stuff,1.5), isStone=step(1.5,stuff)*step(stuff,2.5), isLeaf=step(2.5,stuff)*step(stuff,3.5), isGill=step(3.5,stuff);
      vec4 grain=texture(uNoise,vIn.xy*7.+vIn.z*4.), fine=texture(uNoise,vIn.xz*23.+vIn.y*11.); vec3 tint=vec3(${r},${g},${b}), n0=n;
      float d=distance(uEye,p), pulse=.7+.3*sin(uTime*1.3+vMisc.x+vMisc.y), call=pulse*mix(.75,1.5,uNight)*mix(1.,2.2,smoothstep(6.,26.,d));
      albedo=vColor*mix(.62,1.28,grain.b); rough=.72; thin=.25;
      ${kind === 'feather' ? /* glsl */ `
        float vane=step(-.5,vUv.x), side_=abs(u*2.-1.), barb=vUv.y*95.-side_*7., rib=sin(barb*6.283)*.5+.5, split=texture(uNoise,vec2(step(.5,u)*.37+.1+vMisc.x,(vUv.y*1.1-side_*.075))).b;
        albedo=vColor*mix(1.,mix(.66,1.12,rib)*mix(1.,.75,side_),vane); alpha=mix(1.,smoothstep(0.,.12,1.-side_-smoothstep(.56,.86,split)*.75),vane);
        albedo=mix(albedo,vec3(.6,.56,.5),vane*smoothstep(.2,.05,vUv.y)*.8); rough=.45; thin=.6; n=normalize(n+vec3(0.,(rib-.5)*.3*vane,0.));
        glow=tint*(.05+f*f*.35)*call;` : /* glsl */ `
      // Stone: layered, chipped, wet, with the colour of what grew in it showing in the seams.
      float layer=texture(uNoise,vec2(vIn.y*${kind === 'slate' ? '2.6' : '9.'}+grain.g*.12,(vIn.x+vIn.z)*${kind === 'slate' ? '7.' : '1.7'})).b, vein=smoothstep(.022,.0,abs(texture(uNoise,vIn.xy*1.3+vIn.z*1.7).g-.5))*smoothstep(.45,.6,grain.r);
      vec3 rock=dent((layer*.0035+fine.b*.0016)*isStone+(fine.a*.0006)*(1.-isStone),n,p);
      n=mix(rock,n,isJewel); albedo*=mix(1.,mix(.6,1.25,layer),isStone); rough=mix(rough,mix(.34,.62,layer),isStone); albedo=mix(albedo,tint*.4,vein*isStone*.6); glow+=tint*vein*isStone*.5*call;
      // Leaf: veins, a bloom of fine hair, light from behind.
      float rib=abs(fract(u*${kind === 'dew' ? '9.' : '1.'}+.5)-.5); albedo*=mix(1.,${kind === 'dew' ? 'mix(.62,1.12,smoothstep(.0,.09,rib))' : '1.'},isLeaf); thin=mix(thin,.75,isLeaf); rough=mix(rough,${kind === 'moss' ? '.85' : '.5'},isLeaf);
      glow+=vColor*uSkyCol*f*f*${kind === 'moss' ? '.05' : '.2'}*isLeaf;
      float gills=sin(u*6.283*46.)*.5+.5; albedo*=mix(1.,mix(.25,1.1,gills),isGill); thin=mix(thin,.8,isGill);
      ${kind === 'ember' ? /* glsl */ `
        // The caps have cooled and cracked, and are still alight inside.
        float crack=smoothstep(.055,.0,abs(texture(uNoise,vIn.xz*1.9+vIn.y*1.1).g-.5)+fine.b*.02)*(1.-isGill)*smoothstep(.02,.07,vIn.y), warm=.75+.25*sin(uTime*2.1+grain.r*9.);
        n=normalize(mix(n,n0,crack)); albedo*=1.-crack*.8; rough=mix(.36,.8,crack); glow+=(vec3(1.7,.5,.07)*crack*warm+vec3(1.2,.36,.06)*isGill*gills*.42+vColor*f*f*.4)*call;` : ''}
      // Jewel: light bends in, meets veils and flecks at several depths, and leaves on the far side.
      vec3 bent=refract(way,normalize(n0),.7); float body=0., fleck=0.;
      vec3 deep=vIn; for(int i=0;i<4;i++){ deep+=bent*.013; vec4 q=textureLod(uNoise,deep.xy*2.2+deep.z*3.1,3.), s=textureLod(uNoise,deep.zy*17.+deep.x*13.,.5); body+=smoothstep(.45,.8,q.g)*.25; fleck+=smoothstep(.1,.04,s.a)*smoothstep(.55,.75,q.r); }
      // Old breaks inside throw the light about, and shift as you walk past.
      vec2 broken=fract(vec2(dot(vIn,vec3(19.,11.,-14.))+dot(bent,vec3(1.1,.4,.8)),dot(vIn,vec3(-12.,17.,15.))+dot(bent,vec3(-.5,.9,1.2)))); float flash=(1.-smoothstep(.0,.5,broken.x))*.6+smoothstep(.72,1.,broken.y)*.7;
      vec3 out_=refract(-v,n0,.7), through=skyOf(out_)+min(uSunCol,vec3(3.))*pow(max(0.,dot(out_,uSunDir)),5.)*.7;
      vec3 stain=${kind === 'dew' || kind === 'frost' || kind === 'moss' ? 'mix(vColor,vec3(1.),.45)' : 'pow(max(vColor,vec3(.004)),vec3(1.+1.7*(1.-f)))'};
      vec3 gem=through*stain*mix(1.,${kind === 'frost' ? '1.15,f)*1.5' : '.45,f)'}*mix(1.,.6,body)+stain*(uSkyCol*${kind === 'frost' ? '1.2' : '.55'}+uSunCol*.15)*body;
      gem*=${kind === 'frost' || kind === 'sunstone' ? '.6+flash' : '1.'};
      ${kind === 'amber' || kind === 'sunstone' ? 'gem+=pow(max(vColor,vec3(.004)),vec3(1.35))*(uSunCol*pow(clamp(.5-dot(n0,uSunDir)*.5,0.,1.),1.6)*.55+uSkyCol*(.35+f*.6))*mix(1.,.45,smoothstep(.55,.75,grain.r)*(1.-f));' : ''}
      gem+=tint*(${kind === 'dew' || kind === 'moss' ? '.05' : '.08'}+body*.18+f*f*.3)*call*.75+vColor*fleck*(uSkyCol+uSunCol*.8)*${kind === 'sunstone' ? '.9' : kind === 'frost' ? '.12' : '.05'};
      albedo=mix(albedo,vColor*.06,isJewel); rough=mix(rough,${kind === 'frost' ? 'mix(.08,.4,grain.b)' : kind === 'sunstone' ? '.42' : '.07'},isJewel); glow=mix(glow+tint*f*f*.12*call,gem,isJewel);`}`,
  });
  m.vertexColors = true;
  return m;
};

const CAP = 260;
const NEAR = 24;
/** Past this they are smaller than a pixel. */
const FAR = 130;

/** Today's materials, each with a faint light of its own so a searching eye is rewarded. */
export class Items {
  readonly group = new THREE.Group();
  /** Close by, every stitch of it; further off, the same shape made simply. */
  private readonly mesh = {} as Record<Material, { near: THREE.InstancedMesh; far: THREE.InstancedMesh }>;
  private shown: Item[] | null = null;
  private taken = -1;
  private readonly from = V(1e9, 0, 0);

  constructor(private readonly game: Game) {
    for (const kind of MATERIALS) {
      const mat = material(kind);
      const [near, far] = [true, false].map((fine) => {
        const m = new THREE.InstancedMesh(BUILD[kind](fine), mat, CAP);
        m.frustumCulled = false;
        m.count = 0;
        m.userData.noShadow = !fine;
        this.group.add(m);
        return m;
      });
      this.mesh[kind] = { near, far };
    }
  }

  update() {
    const { items, pos } = this.game;
    const taken = items.reduce((n, i) => n + (i.taken ? 1 : 0), 0);
    if (this.shown === items && this.taken === taken && Math.hypot(pos.x - this.from.x, pos.z - this.from.z) < 3) return;
    this.shown = items;
    this.taken = taken;
    this.from.set(pos.x, pos.y, pos.z);
    const matrix = new THREE.Matrix4();
    for (const k of MATERIALS) this.mesh[k].near.count = this.mesh[k].far.count = 0;
    for (const i of items) {
      if (i.taken) continue;
      const { near, far } = this.mesh[i.kind];
      const d = Math.hypot(i.at.x - pos.x, i.at.y - pos.y, i.at.z - pos.z);
      const m = d < NEAR ? near : far;
      if (d > FAR || m.count >= CAP) continue;
      const s = 1 + hash2(i.at.x * 9, i.at.z * 9) * 0.5;
      matrix.makeRotationY(i.at.x * 7).scale(V(s, s, s)).setPosition(i.at.x, i.at.y - 0.01, i.at.z);
      m.setMatrixAt(m.count++, matrix);
    }
    for (const k of MATERIALS) for (const m of [this.mesh[k].near, this.mesh[k].far]) { m.instanceMatrix.needsUpdate = true; m.visible = m.count > 0; }
  }
}
