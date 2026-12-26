import * as THREE from 'three';
import { fbm, hash2, mix, noise2, smooth } from '../core/math';
import { clothMaterial, leatherMaterial } from './cloth';
import { furred } from './fur';
import { at, merge, tinted, tube, type Rgb } from './kit';
import { claw, FUR, FUR_DEEP, FUR_PALE } from './paw';
import { all, along, blend3, carve, egg, limb, painted, sheet, skin, V } from './sculpt';
import { litMaterial } from './shared';

/* The pieces the bunny is put together from. Each is made where its joint is, facing +z. */

export const ROBE: Rgb = [0.022, 0.034, 0.072];
export const CAPE: Rgb = [0.017, 0.025, 0.05];
const HIDE: Rgb = [0.13, 0.066, 0.032];
const BRASS: Rgb = [1.5, 1, 1];
const RUSSET: Rgb = [0.27, 0.16, 0.088];
const LIDS: Rgb = [0.03, 0.02, 0.015];
const PINK: Rgb = [0.4, 0.265, 0.225];
const DOWN: Rgb = [0.6, 0.55, 0.48];

export const EYE = { x: 0.0665, y: 0.139, z: 0.0815 };
export const EYE_R = 0.0285;
const NOSE = V(0, 0.1, 0.19);

export function headGeometry() {
  const both = (f: (s: number) => ReturnType<typeof egg>) => [f(1), f(-1)];
  const mass = all(0.045,
    egg([0, 0.152, -0.008], [0.094, 0.098, 0.112]),
    limb([[0, -0.05, -0.012, 0.052], [0, 0.05, -0.002, 0.07]]),
    ...both((s) => egg([s * 0.05, 0.088, 0.045], [0.056, 0.055, 0.066], [0, s * 0.5, 0])),
    limb([[0, 0.165, 0.07, 0.052], [0, 0.126, 0.146, 0.034]], 0.02),
  );
  const snout = all(0.014,
    ...both((s) => egg([s * 0.0205, 0.079, 0.16], [0.026, 0.0225, 0.0285], [0, s * 0.35, 0])),
    egg([0, 0.055, 0.139], [0.0235, 0.0155, 0.0255]),
    egg([0, 0.107, 0.165], [0.018, 0.017, 0.024]),
  );
  const brows = both((s) => egg([s * 0.062, 0.171, 0.076], [0.031, 0.0085, 0.022], [0, s * 0.75, s * 0.04]));
  const lower = both((s) => egg([s * 0.07, 0.11, 0.078], [0.028, 0.009, 0.02], [0, s * 0.8, s * 0.12]));
  const form = all(0.016, all(0.03, mass, snout), ...brows, ...lower);
  const mouth = [1, -1].map((s) => limb([[0, 0.083, 0.193, 0.0022], [0, 0.071, 0.1885, 0.0024], [s * 0.014, 0.062, 0.181, 0.0026], [s * 0.031, 0.063, 0.163, 0.0022], [s * 0.041, 0.069, 0.146, 0.001]], 0.002));
  const field = (x: number, y: number, z: number) => {
    const s = x < 0 ? -1 : 1;
    let d = form(x, y, z);
    d = carve(d, Math.hypot(x - s * EYE.x, y - EYE.y, z - EYE.z) - EYE_R * 1.015, 0.004);
    return carve(d, Math.min(mouth[0](x, y, z), mouth[1](x, y, z)), 0.004);
  };
  const g = skin(field, [-0.14, -0.12, -0.14], [0.14, 0.27, 0.21], 0.0052);
  return furred(g, 16, (p, n) => {
    const side = Math.abs(p.x);
    const eye = Math.hypot(side - EYE.x, p.y - EYE.y, p.z - EYE.z);
    const face = smooth(-0.02, 0.1, p.z);
    const pad = smooth(0.034, 0.02, Math.hypot(side * 0.8 - 0.016, p.y - 0.077, (p.z - 0.165) * 0.8));
    const chin = smooth(0.062, 0.045, p.y);
    const m = 0.5 + 0.5 * fbm(p.x * 26 + 9, p.y * 26 + p.z * 21, 3, 6);
    let color = blend3(FUR, FUR_DEEP, m * 0.6);
    color = blend3(color, RUSSET, smooth(0.02, -0.08, p.z) * 0.8);
    color = blend3(color, FUR_DEEP, smooth(0.028, 0.008, side) * smooth(0.1, 0.16, p.y) * 0.65);
    color = blend3(color, FUR_PALE, smooth(0.052, 0.038, eye) * 0.85);
    color = blend3(color, FUR_PALE, smooth(0.09, 0.05, p.y) * face * 0.6);
    color = blend3(color, DOWN, Math.max(pad * 0.55, chin * 0.75));
    const rim = smooth(EYE_R * 1.28, EYE_R * 1.1, eye);
    color = blend3(color, LIDS, rim);
    const lips = smooth(0.0065, 0.0025, Math.min(mouth[0](p.x, p.y, p.z), mouth[1](p.x, p.y, p.z)) + 0.0024);
    color = blend3(color, LIDS, lips * 0.9);
    const comb = p.clone().sub(NOSE).normalize().add(V(0, -0.35 * smooth(0.12, 0.06, p.y), 0)).multiplyScalar(2);
    const wet = smooth(0.02, 0.012, p.distanceTo(NOSE));
    let length = mix(0.0095, 0.024, smooth(0.05, 0.17, p.distanceTo(NOSE)));
    length = mix(length, 0.04, smooth(0.055, -0.02, p.y));
    length = mix(length, 0.038, smooth(0.06, 0.02, Math.abs(p.y - 0.06)) * smooth(0.05, 0.09, side));
    length *= mix(1, 0.32, smooth(0.05, 0.036, eye)) * (1 - rim * 0.93) * (1 - lips * 0.8) * (1 - wet * 0.9);
    if (n.y > 0.7) length *= 0.8;
    return { color, comb, length };
  });
}

/** A long cupped ear, down to its thin edge. */
export function earGeometry(side: number) {
  const axis = (y: number) => 0.018 * Math.sin(y * 7) - 0.03 * smooth(0.28, 0.44, y);
  const field = (x: number, y: number, z: number) => {
    const k = y / 0.43;
    const w = Math.max(0.0015, 0.049 * Math.sin(Math.PI * Math.min(1, Math.max(0, 0.13 + k * 0.87)) ** 0.82) ** 0.72);
    const q = z - axis(y) - 0.4 * x * x / w;
    const cup = Math.sqrt((x / w) ** 2 + 1e-6);
    const thick = mix(0.0085, 0.0062, Math.min(1, cup)) * mix(2.1, 0.75, smooth(-0.02, 0.14, y));
    const across = (cup - 1) * w * 0.8;
    const flat = Math.abs(q) - thick;
    const ends = Math.max(y - 0.43, -0.045 - y);
    const rounded = Math.hypot(Math.max(across + 0.005, 0), Math.max(flat + 0.005, 0)) + Math.min(Math.max(across + 0.005, flat + 0.005), 0) - 0.005;
    return Math.max(rounded, ends) * 0.75;
  };
  const g = skin(field, [-0.06, -0.055, -0.07], [0.06, 0.44, 0.075], 0.0045);
  g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.05, side * 0.55, side * -0.16, 'YXZ')));
  const back = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.05, side * 0.55, side * -0.16, 'YXZ')).invert();
  const q = V(0, 0, 0);
  const m = V(0, 0, 0);
  return furred(g, 16, (p, n) => {
    q.copy(p).applyMatrix4(back);
    m.copy(n).transformDirection(back);
    const edge = smooth(0.55, 0.95, Math.abs(q.x) / 0.047);
    const inside = smooth(0.15, 0.6, m.z) * (1 - edge) * smooth(0.0, 0.05, q.y);
    const vein = smooth(0.12, 0, Math.abs(noise2(q.x * 60, q.y * 22, 14))) * 0.45;
    let color = blend3(blend3(FUR, FUR_DEEP, 0.3 + 0.5 * smooth(0.25, 0.42, q.y)), blend3(PINK, [0.24, 0.07, 0.06], vein), inside);
    color = blend3(color, FUR_PALE, edge * smooth(-0.2, 0.3, m.z) * 0.55 * smooth(0.4, 0.2, q.y));
    const comb = V(0, 1.7, 0).add(V(-Math.sign(q.x) * inside, 0, 0));
    return { color, comb, length: mix(mix(0.0125, 0.007, smooth(0.05, 0.3, q.y)), 0.0045, inside) * mix(1, 0.8, edge) };
  });
}

const TOES = [[-0.0235, 0.142, 0.9], [-0.0075, 0.158, 1.05], [0.0095, 0.155, 1], [0.0245, 0.136, 0.85]] as const;

/** From the hip to the toes, on the ground at `x` 0: a hare's leg, with its long hind foot. */
export function legGeometry(side: number) {
  const f = all(0.018,
    limb([[0, 0.4, 0, 0.05], [0, 0.31, 0.012, 0.052], [0, 0.235, 0.006, 0.042], [0, 0.15, -0.014, 0.029], [0, 0.085, -0.026, 0.0235]], 0.02),
    egg([0, 0.047, -0.026], [0.026, 0.03, 0.03]),
    limb([[0, 0.043, -0.02, 0.027], [side * 0.002, 0.038, 0.045, 0.03], [side * 0.002, 0.029, 0.098, 0.029]], 0.02),
    all(0.006, ...TOES.map(([x, z, s]) => limb([[side * x * 0.8, 0.028, 0.095, 0.0165 * s], [side * x, 0.021, z - 0.012, 0.0145 * s]]))),
  );
  const g = skin((x, y, z) => Math.max(f(x, y, z), 0.0075 - y), [-0.065, -0.01, -0.075], [0.065, 0.46, 0.185], 0.0056);
  return furred(g, 16, (p, n) => {
    const m = 0.5 + 0.5 * fbm(p.x * 30, p.y * 26 + p.z * 26, 3, 8);
    const toe = smooth(0.05, 0.13, p.z);
    let color = blend3(blend3(FUR, FUR_DEEP, m * 0.7), FUR_PALE, toe * 0.5);
    color = blend3(color, DOWN, smooth(-0.3, -0.9, n.y) * 0.5);
    const foot = smooth(0.1, 0.05, p.y);
    const comb = V(0, -1.6 * (1 - foot), 1.8 * foot);
    return { color, comb, length: mix(0.021, 0.0125, foot) * mix(1, 0.75, toe) * (p.y < 0.012 ? 0.35 : 1) };
  });
}

export const toeClaws = (side: number) => merge(TOES.map(([x, z, s]) => claw(V(side * x, 0.017, z + 0.0035), V(0, -0.35, 1), s * 1.1)));

export function tailGeometry() {
  const g = skin(all(0.03, egg([0, 0.016, -0.05], [0.027, 0.03, 0.03], [0.4, 0, 0]), egg([0.003, 0.042, -0.07], [0.02, 0.026, 0.02], [0.5, 0, 0])), [-0.05, -0.04, -0.12], [0.05, 0.1, 0], 0.0055);
  return furred(g, 22, (p, n) => ({ color: blend3([0.72, 0.68, 0.62], FUR, smooth(0.2, 0.9, n.y) * 0.8), comb: V(0, 1.1, -0.5), length: 0.038 * (0.75 + 0.5 * hash2(p.x * 90, p.y * 90, 3)) }));
}

/** The upper lid, open. Turning it forward shuts the eye. */
export function lidGeometry() {
  const g = new THREE.SphereGeometry(EYE_R * 1.06, 26, 12, 0, Math.PI * 2, 0, Math.PI * 0.5);
  return furred(g, 8, (p) => {
    const edge = smooth(0.006, 0.001, p.y);
    return { color: blend3(blend3(FUR_PALE, FUR, 0.5), LIDS, edge), comb: V(0, 1.6, 0), length: 0.0034 * (1 - edge * 0.9) };
  });
}

export function noseGeometry() {
  const f = all(0.007, egg([0, 0.003, 0], [0.0152, 0.0078, 0.0095]), egg([0, -0.004, 0.001], [0.0075, 0.0078, 0.0085]));
  const hole = (s: number) => limb([[s * 0.0058, 0.0008, 0.0115, 0.0021], [s * 0.0122, 0.0036, 0.0065, 0.0014]]);
  const [a, b] = [hole(1), hole(-1)];
  const g = skin((x, y, z) => carve(carve(f(x, y, z), Math.min(a(x, y, z), b(x, y, z)), 0.002), limb([[0, 0.0005, 0.0108, 0.0004], [0, -0.013, 0.0098, 0.0007]])(x, y, z), 0.0018), [-0.022, -0.018, -0.015], [0.022, 0.016, 0.016], 0.0011);
  return painted(g, (p) => blend3([0.235, 0.105, 0.09], [0.03, 0.012, 0.01], smooth(0.0016, -0.0002, Math.min(a(p.x, p.y, p.z), b(p.x, p.y, p.z)))));
}

export const whiskers = () => merge([1, -1].flatMap((s) => [
  ...Array.from({ length: 11 }, (_, i) => {
    const [row, h] = [i % 4, hash2(i, s + 3, 5)];
    const from = V(s * (0.026 + (i % 3) * 0.006), 0.088 - row * 0.0065, 0.172 - (i % 3) * 0.009);
    const reach = 0.085 + h * 0.055;
    const rise = 0.02 - row * 0.014 + (h - 0.5) * 0.012;
    return tube([from, from.clone().add(V(s * reach * 0.5, rise, -0.004)), from.clone().add(V(s * reach, rise * 0.5 - 0.018, -0.038 - h * 0.02))], 0.00075, 0.0001, 4, 9, [1, 1], [0.55, 0.5, 0.44]);
  }),
  ...[0, 1, 2].map((i) => {
    const from = V(s * (0.05 + i * 0.007), 0.182, 0.088 - i * 0.006);
    return tube([from, from.clone().add(V(s * 0.012, 0.03, 0.012)), from.clone().add(V(s * (0.03 + i * 0.008), 0.05 - i * 0.008, 0.002))], 0.0006, 0.0001, 4, 7, [1, 1], [0.4, 0.34, 0.28]);
  }),
]));

/** A hare's eye: nearly all iris, sunk behind a clear dome that holds the sky. */
export const eyeMaterial = () => litMaterial({
  shadow: false, lift: 1,
  vertex: 'vMisc.xyz=position; vColor=(inverse(M)*vec4(uEye,1.)).xyz-position;',
  fragment: /* glsl */ `
    vec3 q=normalize(vMisc.xyz), look=-normalize(vColor), dome=normalize(q+vec3(0.,0.,.25));
    vec3 d=refract(look,dome,.74); float t=(.42-q.z)/min(d.z,-.12); vec2 at=(q+d*max(t,0.)).xy; float r=length(at)/.9, a=atan(at.y,at.x);
    vec4 fibre=texture(uNoise,vec2(a*1.273,r*.22)), fine=texture(uNoise,vec2(a*3.82,r*.1+.4));
    vec3 iris=mix(vec3(.1,.04,.014),vec3(.33,.155,.045),smoothstep(.98,.5,r)*(.35+.65*fibre.g)+.28*fine.b-.12);
    iris*=mix(.55,1.25,smoothstep(.45,.6,r)*fine.g+.35); iris*=mix(1.,.1,smoothstep(.72,.98,r));
    float pupil=smoothstep(.5,.45,length(at*vec2(1.1,1.))/.9);
    albedo=mix(mix(iris,vec3(.004),pupil),vec3(.035,.017,.012),smoothstep(.96,1.04,r));
    // Light bent by the dome pools on the side of the iris away from it.
    float pool=smoothstep(-.1,.9,-at.y+.25)*smoothstep(1.,.5,r)*(1.-pupil);
    glow=iris*pool*(uSkyCol*.75+uSunCol*.1); open=mix(.35,1.,smoothstep(.62,-.1,q.y)); rough=.045;
    vec3 v=normalize(uEye-p), side_=normalize(cross(v,vec3(0.,1.,0.))); float catch_=dot(n,normalize(v+normalize(v+vec3(0.,.95,0.)-side_*.5)));
    glow+=(uSkyCol+uZenith)*(smoothstep(.988,.993,catch_)*1.5+smoothstep(.93,1.,catch_)*.12);`,
});

export const torsoGeometry = () => sheet({ cols: 64, rows: 40, closed: true, uv: (u, v) => [u * 0.8, 0.05 + v * 0.42] }, (u, v) => {
  const a = u * Math.PI * 2;
  const r = along([[0, 0.128, 0.112], [0.18, 0.123, 0.107], [0.3, 0.121, 0.103], [0.55, 0.132, 0.11], [0.76, 0.126, 0.096], [0.88, 0.086, 0.072], [1, 0.05, 0.05]], v);
  const crease = (q: number) => 1 - Math.abs(q) * 2;
  const pinch = smooth(0.42, 0.24, v);
  const f = crease(noise2(Math.sin(a) * 2.6 + 3, Math.cos(a) * 2.6 + v * 1.6, 33)) * 0.006 + crease(noise2(Math.sin(a) * 1.2, v * 7 + Math.cos(a), 34)) * 0.004 + Math.sin(a * 17) * 0.0028 * pinch;
  return V(Math.sin(a) * (r[0] + f), 0.4 + v * 0.42, Math.cos(a) * (r[1] + f) - 0.004);
});

/** From the shoulder, hanging: narrow to the elbow, then wide, longest underneath. The border is at the opening. */
export const sleeveGeometry = () => sheet({ cols: 52, rows: 48, closed: true, uv: (u, v) => [u * 0.544, 0.0 + v * 0.29] }, (u, v) => {
  const a = u * Math.PI * 2;
  const k = 1 - v;
  const r = along([[0, 0.03, 0.032], [0.1, 0.05, 0.052], [0.42, 0.045, 0.048], [0.6, 0.049, 0.053], [0.86, 0.064, 0.074], [1, 0.072, 0.088]], k);
  const crease = (q: number) => 1 - Math.abs(q) * 2;
  const elbow = Math.exp(-(((k - 0.5) / 0.16) ** 2));
  const f = crease(noise2(Math.sin(a) * 1.4 + 7, Math.cos(a) * 1.4 + k * 3, 41)) * 0.0055 + crease(noise2(Math.cos(a) * 0.8 + k * 13, Math.sin(a) * 0.8, 42)) * 0.0085 * elbow + Math.sin(a * 5 + 1) * 0.004 * k * k;
  const under = Math.max(0, -Math.cos(a)) * k * k * 0.034;
  return V(Math.sin(a) * (r[0] + f), 0.045 - k * 0.265 - under * 0.6, Math.cos(a) * (r[1] + f) - under);
});

/** Two easy turns of a long scarf. */
export const scarfGeometry = () => {
  const turn = (y: number, r: number, fat: number, tilt: number, seed: number) => sheet({ cols: 72, rows: 16, closed: false, uv: (u, v) => [v * 0.13, u * 0.55] }, (u, v) => {
    const [a, b] = [u * Math.PI * 2, v * Math.PI * 2];
    const slack = noise2(Math.sin(a) * 1.7, Math.cos(a) * 1.7, seed);
    const w = fat * (1 + slack * 0.35 + 0.14 * noise2(a * 2.5, b * 1.2, seed + 1));
    const R = r + slack * 0.008 + Math.cos(b) * w * 0.72;
    return V(Math.sin(a) * R, y + Math.sin(b) * w + Math.cos(a) * tilt + slack * 0.012, Math.cos(a) * R * 0.98 + 0.004);
  });
  return tinted(merge([turn(0.178, 0.077, 0.026, -0.014, 51), turn(0.205, 0.066, 0.022, 0.008, 57)]), [0.33, 0.265, 0.175]);
};

/** Felt that has been rained on for years: a crumpled crown that falls back, and a brim gone wavy. */
export function hat() {
  const spine = new THREE.CatmullRomCurve3([V(0, -0.012, 0), V(0, 0.075, -0.006), V(0.006, 0.15, -0.03), V(0.02, 0.212, -0.085), V(0.04, 0.216, -0.152), V(0.056, 0.176, -0.2), V(0.058, 0.142, -0.214)]);
  const X = V(1, 0, 0);
  const crown = sheet({ cols: 56, rows: 70, closed: true, flip: true, uv: (u, v) => [u * 0.6, 0.05 + v * 0.46] }, (u, v) => {
    const a = u * Math.PI * 2;
    const c = spine.getPoint(v);
    const t = spine.getTangent(v);
    const side = X.clone().addScaledVector(t, -X.dot(t)).normalize();
    const front = side.clone().cross(t);
    const r = along([[0, 0.092], [0.2, 0.082], [0.45, 0.057], [0.68, 0.035], [0.88, 0.017], [1, 0.0015]], v)[0];
    const bend = smooth(0.28, 0.5, v) * smooth(0.85, 0.6, v);
    const slump = Math.sin(v * 58 + Math.cos(a) * 1.4) * 0.11 * bend * (0.55 - 0.45 * Math.cos(a)) + (1 - Math.abs(noise2(Math.sin(a) * 1.1 + v * 4, Math.cos(a) * 1.1 + v * 3, 61)) * 2) * 0.1 * smooth(0, 0.2, v);
    const k = r * (1 + slump);
    return c.addScaledVector(side, Math.sin(a) * k).addScaledVector(front, -Math.cos(a) * k);
  });
  const wave = (a: number) => Math.sin(a * 2 + 0.9) * 0.013 + Math.sin(a * 3 + 2.4) * 0.007 - Math.max(0, Math.cos(a)) * 0.004;
  const brim = sheet({ cols: 90, rows: 26, closed: true, flip: true, uv: (u, v) => [u * 1.008, v < 0.5 ? (0.5 - v) * 0.2 : -0.02 - (v - 0.5) * 0.2] }, (u, v) => {
    const a = u * Math.PI * 2;
    const top = v < 0.5;
    const out = top ? v * 2 : 2 - v * 2;
    const r = mix(0.086, 0.186, out) + noise2(Math.sin(a) * 1.4, Math.cos(a) * 1.4, 62) * 0.012 * out;
    const thick = 0.0032 * Math.sqrt(Math.max(0, 1 - out ** 6));
    return V(Math.sin(a) * r, 0.006 - out * out * 0.02 + wave(a) * out ** 1.5 * 1.5 + (top ? thick : -thick), Math.cos(a) * r * 0.97);
  });
  const band = sheet({ cols: 60, rows: 8, closed: true, uv: (u, v) => [u * 0.6, v * 0.03] }, (u, v) => {
    const a = u * Math.PI * 2;
    const r = 0.0975 - v * 0.004 + Math.sin(v * Math.PI) * 0.0022;
    return V(Math.sin(a) * r, 0.006 + v * 0.024 + Math.sin(a * 2) * 0.0015, Math.cos(a) * r);
  });
  const group = new THREE.Group();
  group.add(
    new THREE.Mesh(tinted(crown, ROBE), clothMaterial({ stars: 0.085, weave: 4.5 })),
    new THREE.Mesh(tinted(brim, ROBE), clothMaterial({ border: 0.0315, weave: 4.5, lining: '.024,.038,.088' })),
    new THREE.Mesh(merge([tinted(band, HIDE), at(buckle(0.034, 0.032), 0, 0.018, 0.0995, -0.12, 0, 0)]), leatherMaterial()),
  );
  // A jay's feather somebody dropped.
  const plume = feather(0.15, 0.017, [0.09, 0.075, 0.07], [0.045, 0.14, 0.33]);
  group.add(new THREE.Mesh(at(plume, -0.066, 0.022, 0.072, -0.95, 0.6, 0.5), featherMaterial()));
  group.position.set(0, 0.222, 0.012);
  group.rotation.set(-0.13, 0, 0.045);
  return group;
}

const buckle = (w: number, h: number) => {
  const round = (x: number, y: number) => V(Math.sign(x) * Math.abs(x) ** 0.35 * w * 0.5, Math.sign(y) * Math.abs(y) ** 0.35 * h * 0.5, 0);
  const loop = Array.from({ length: 25 }, (_, i) => round(Math.cos((i / 24) * Math.PI * 2), Math.sin((i / 24) * Math.PI * 2)));
  return merge([tube(loop, 0.0026, 0.0026, 8, 60, [1, 1], BRASS), tube([V(-w * 0.5, 0, 0.001), V(0, 0, 0.004), V(w * 0.52, 0, 0.002)], 0.0017, 0.0013, 7, 8, [1, 1], BRASS)]);
};

/** A single feather standing on its quill. `uv` runs across the vane, then along it. */
export function feather(long: number, wide: number, dark: Rgb, pale: Rgb): THREE.BufferGeometry {
  const curve = (k: number) => V(k * k * long * 0.12, k * long, k * k * long * 0.24);
  const vane = sheet({ cols: 14, rows: 40 }, (u, v) => {
    const s = u * 2 - 1;
    const k = 0.16 + v * 0.84;
    const shape = Math.sin(Math.PI * Math.min(1, 0.06 + v * 0.95) ** 0.8) ** 0.55 * (s > 0 ? 0.72 : 1);
    return curve(k).add(V(s * wide * shape, Math.abs(s) * wide * 0.55 - 0.004, Math.abs(s) ** 1.5 * wide * 0.32));
  });
  painted(vane, (p) => (Math.sin((p.y / long) * 44) > 0.1 ? pale : dark));
  const quill = tube(Array.from({ length: 8 }, (_, i) => curve(i / 7).add(V(0, 0, 0.0005))), long * 0.0085, long * 0.0012, 6, 24, [0, 1], [0.6, 0.53, 0.42]);
  quill.attributes.uv.array.fill(-1);
  return merge([vane, quill]);
}

export const featherMaterial = () => {
  const m = litMaterial({
    side: THREE.DoubleSide, cutout: true, lift: 0.5,
    fragment: /* glsl */ `
      vec2 q=vUv; float s=abs(q.x*2.-1.), vane=step(-.5,q.x), barb=q.y*95.-s*7.; float rib=sin(barb*6.283)*.5+.5, split=texture(uNoise,vec2(step(.5,q.x)*.37+.1,(q.y*1.1-s*.075))).b;
      albedo=vColor*mix(1.,mix(.62,1.12,rib)*mix(1.,.72,s),vane); alpha=mix(1.,smoothstep(0.,.12,1.-s-smoothstep(.56,.86,split)*.75),vane);
      float down=vane*smoothstep(.16,.04,q.y); albedo=mix(albedo,vec3(.55,.52,.48),down*.7);
      rough=.5; thin=.55; n=normalize(n+vec3(0.,(rib-.5)*.3*vane,0.));`,
  });
  m.vertexColors = true;
  return m;
};

/** What hangs from his belt: satchel, a rolled map, and two little bottles. */
export function luggage(): THREE.Object3D[] {
  const bag = all(0.012, egg([0, -0.036, 0], [0.056, 0.05, 0.027]), egg([0, -0.055, 0.003], [0.052, 0.034, 0.03]));
  const hide = (g: THREE.BufferGeometry) => {
    const [p, n, uv] = [g.attributes.position, g.attributes.normal, g.attributes.uv];
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) * 4 + p.getZ(i) * 3 * Math.sign(n.getX(i)), p.getY(i) * 4);
    return tinted(g, HIDE);
  };
  const flap = sheet({ cols: 26, rows: 20, uv: (u, v) => [u * 0.5, v * 0.4] }, (u, v) => {
    const s = u * 2 - 1;
    const w = 0.0585 * Math.sqrt(Math.max(0, 1 - Math.max(0, v - 0.45) ** 2 * 2.6));
    const drop = along([[0, 0.0045, -0.021], [0.25, 0.018, 0.004], [0.42, 0.006, 0.028], [1, -0.052, 0.0345]], v);
    return V(s * w, drop[0] - Math.abs(s) ** 3 * 0.007, drop[1] - Math.abs(s) ** 3 * 0.012);
  });
  const stitched = tube(Array.from({ length: 18 }, (_, i) => { const s = i / 8.5 - 1; const w = 0.95 * s; return V(w * 0.056, -0.046 * Math.sqrt(Math.max(0, 1 - w * w * 0.72)) - 0.002, 0.0355 - Math.abs(w) ** 3 * 0.011); }), 0.0012, 0.0012, 5, 60, [1, 1], [0.42, 0.33, 0.2]);
  const satchel = merge([hide(skin(bag, [-0.08, -0.11, -0.05], [0.08, 0.03, 0.05], 0.005)), tinted(flap, [0.155, 0.078, 0.037]), stitched, at(buckle(0.022, 0.024), 0, -0.034, 0.038, 0.06, 0, 0)]);
  at(satchel, -0.142, 0.03, 0.026, 0, -1.25, 0);
  const strap = sheet({ cols: 60, rows: 3, uv: (u, v) => [u * 1.2, v * 0.05] }, (u, v) => {
    const a = mix(-1.75, 1.35, u);
    const y = mix(0.045, 0.3, u);
    const r = along([[0, 0.139, 0.121], [0.4, 0.14, 0.121], [0.7, 0.143, 0.121], [1, 0.128, 0.1]], u);
    return V(Math.sin(a) * r[0], y + (v - 0.5) * 0.02, Math.cos(a) * r[1]);
  });
  const belt = sheet({ cols: 64, rows: 10, closed: true, uv: (u, v) => [u * 0.9, v * 0.04] }, (u, v) => {
    const a = u * Math.PI * 2;
    const swell = Math.sin(v * Math.PI) ** 0.4 * 0.005;
    return V(Math.sin(a) * (0.1295 + swell), 0.066 + v * 0.028 + Math.sin(a) * 0.004, Math.cos(a) * (0.1125 + swell) - 0.004);
  });
  const paper = sheet({ cols: 40, rows: 2, uv: (u, v) => [u, v] }, (u, v) => {
    const a = u * Math.PI * 6;
    const r = 0.0065 + u * 0.0065;
    return V(Math.sin(a) * r, (v - 0.5) * 0.115, Math.cos(a) * r);
  });
  const map = at(merge([tinted(paper, [0.46, 0.36, 0.22]), tube(Array.from({ length: 13 }, (_, i) => V(Math.sin(i * 0.5236) * 0.0145, 0, Math.cos(i * 0.5236) * 0.0145)), 0.0016, 0.0016, 5, 26, [1, 1], [0.3, 0.05, 0.04])]), 0.139, 0.032, 0.045, 0.35, 0.3, 0.32);
  const goods = new THREE.Mesh(merge([satchel, tinted(strap, HIDE), tinted(belt, HIDE), at(buckle(0.04, 0.036), 0, 0.08, 0.1145), map]), leatherMaterial());
  const bottle = (x: number, z: number, r: number, color: string) => {
    const profile = [[0, 0.001], [0.03, 0.8], [0.12, 1], [0.55, 1], [0.7, 0.55], [0.78, 0.4], [0.97, 0.4], [1, 0.52], [1.03, 0.5]];
    const g = sheet({ cols: 24, rows: 40, closed: true }, (u, v) => { const [k] = along(profile, v * 1.03); return V(Math.sin(u * 6.2832) * r * k, v * r * 3.4, Math.cos(u * 6.2832) * r * k); });
    const glass = new THREE.Mesh(g, litMaterial({ fragment: /* glsl */ `
      vec3 v=normalize(uEye-p); float f=clamp(dot(n,v),0.,1.), full=smoothstep(.62,.6,vUv.y), cork=step(.86,vUv.y), swirl=texture(uNoise,vUv*vec2(1.,.7)+uTime*.02).g;
      vec3 in_=refract(-v,n,.68), brew=${color}; albedo=mix(brew*.15,vec3(.32,.2,.11)*mix(.5,1.2,swirl),cork); rough=mix(.06,.9,cork);
      glow=(1.-cork)*mix(mix(uHorizon,uZenith,.5)*.22*f,brew*(.1+.55*swirl)*(.35+f)*(uSkyCol+uSunCol*.3+.07),full);` }));
    glass.position.set(x, -0.002, z);
    glass.rotation.set(0.1, 0, -x * 1.4);
    return glass;
  };
  return [goods, bottle(0.108, 0.088, 0.0155, 'vec3(.16,.72,.5)'), bottle(0.075, 0.112, 0.0125, 'vec3(.85,.42,.1)')];
}
