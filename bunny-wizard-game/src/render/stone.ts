import * as THREE from 'three';
import { clamp, mix, noise2, rng, smooth } from '../core/math';
import { litMaterial, type MatOptions } from './shared';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** Metres along a wall, up it, and out from its face, to a point in the world. Right-handed, so that faces look out. */
export type Wall = (along: number, up: number, out: number) => THREE.Vector3;
/** Half the width of an opening at some height, or 0 where it is not. */
export interface Hole { along: number; half: (up: number) => number }

export interface Cut {
  seed: number;
  /** How bright the stone is. */
  tint?: number;
  /** 0 is fresh from the quarry, 1 has stood in the rain for ever. */
  age?: number;
}
export interface BlockCut extends Cut {
  /** Radius of the worn edges. */
  round?: number;
  chips?: number;
  rough?: number;
  /** Metres between points on its faces. */
  step?: number;
  /** How much narrower it is at the top, as a share. */
  taper?: number;
  /** For wood: the axis its grain runs along, and its colour in place of a tint. */
  grain?: 0 | 1 | 2;
  color?: readonly [number, number, number];
}

/** Lines across a stone, close together at its edges where it is worn. */
function lines(size: number, edge: number, step: number, bevel: boolean) {
  const inner = clamp(Math.round((size - edge * 2) / step), 1, 22);
  const e = Math.min(edge / size, 0.3);
  const across = Array.from({ length: inner + 1 }, (_, i) => mix(e, 1 - e, i / inner));
  return bevel ? [0, e * 0.35, ...across, 1 - e * 0.35, 1] : [0, ...across, 1];
}

/**
 * Hand-cut stones and timbers, gathered into one mesh. For stone the vertex colour carries brightness, age and how open
 * the place is, so that joints are dark; for timber it is the tint.
 */
export class Masonry {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uv: number[] = [];
  private readonly color: number[] = [];
  private readonly index: number[] = [];

  private grid(nu: number, nv: number, at: (i: number, j: number) => { p: THREE.Vector3; uv: [number, number]; c: readonly [number, number, number] }) {
    const base = this.pos.length / 3;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const { p, uv, c } = at(i, j);
      this.pos.push(p.x, p.y, p.z);
      this.uv.push(...uv);
      this.color.push(...c);
      this.nor.push(0, 0, 0);
      if (i < nu - 1 && j < nv - 1) {
        const q = base + j * nu + i;
        this.index.push(q, q + 1, q + nu, q + 1, q + nu + 1, q + nu);
      }
    }
    return base;
  }

  /** One stone's face in a wall, standing out of its mortar. */
  face(wall: Wall, a0: number, a1: number, b0: number, b1: number, o: Cut & { relief?: number }) {
    const r = rng(o.seed * 7919 + 13);
    const [w, h] = [a1 - a0, b1 - b0];
    const relief = o.relief ?? 0.07;
    const us = lines(w, 0.032, 0.19, true);
    const vs = lines(h, 0.032, 0.19, true);
    const [du, dv] = [r(), r()];
    const lean = [(r() - 0.5) * 0.08, (r() - 0.5) * 0.07];
    const [bulge, stand] = [0.003 + r() * 0.014, (r() - 0.5) * 0.045];
    const chip = { u: r() < 0.5 ? 0 : 1, v: r() < 0.5 ? 0 : 1, size: r() < 0.55 ? 0.05 + r() * 0.13 : 0 };
    const corner = 0.02 + r() * 0.022;
    const tint = (o.tint ?? 1) * (0.62 + r() ** 1.4 * 0.78);
    this.grid(us.length, vs.length, (i, j) => {
      const [u, v] = [us[i], vs[j]];
      const [x, y] = [u * w, v * h];
      const [ex, ey] = [Math.min(x, w - x), Math.min(y, h - y)];
      const edge = corner - Math.hypot(Math.max(0, corner - ex), Math.max(0, corner - ey));
      const up = smooth(0, corner, edge);
      const broken = Math.max(0, chip.size - Math.hypot(x - chip.u * w, y - chip.v * h));
      const [px, py] = [a0 + x + noise2(y * 9, o.seed, 3) * 0.014 * (u < 0.5 ? 1 - u : u), b0 + y + noise2(x * 7, o.seed, 5) * 0.012];
      const out = mix(-relief, stand, up) + up * (bulge * Math.sqrt(Math.max(0, 16 * u * (1 - u) * v * (1 - v))) + (u - 0.5) * lean[0] + (v - 0.5) * lean[1] + noise2(px * 9, py * 9, o.seed) * 0.013 + noise2(px * 3, py * 4, o.seed + 1) * 0.014 - broken * 0.75);
      return { p: wall(px, py, out), uv: [px * 0.62 + du, py * 0.62 + dv], c: [tint, o.age ?? 1, mix(0.12, 1, smooth(0.1, 0.95, up)) * (1 - broken * 2)] };
    });
  }

  /** The mortar behind the stones, open where the holes are. */
  mortar(wall: Wall, a0: number, a1: number, b0: number, b1: number, holes: Hole[], o: { step?: number; depth?: number; age?: number } = {}) {
    const step = o.step ?? 0.17;
    const nu = Math.ceil((a1 - a0) / step) + 1;
    const nv = Math.ceil((b1 - b0) / step) + 1;
    const start = this.index.length;
    this.grid(nu, nv, (i, j) => {
      const a = mix(a0, a1, i / (nu - 1));
      const b = mix(b0, b1, j / (nv - 1));
      return { p: wall(a, b, -(o.depth ?? 0.05) + noise2(a * 4, b * 4, 9) * 0.014), uv: [a * 0.6, b * 0.6], c: [0.95, o.age ?? 1, 0.1] };
    });
    const kept: number[] = [];
    for (let j = 0, k = start; j < nv - 1; j++) for (let i = 0; i < nu - 1; i++, k += 6) {
      const a = mix(a0, a1, (i + 0.5) / (nu - 1));
      const b = mix(b0, b1, (j + 0.5) / (nv - 1));
      if (!holes.some((q) => Math.abs(a - q.along) < q.half(b) - 0.09)) kept.push(...this.index.slice(k, k + 6));
    }
    this.index.length = start;
    for (const k of kept) this.index.push(k);
  }

  /** Lays courses of rubble between two heights, leaving the holes open. Rows end where `breaks` says. */
  courses(wall: Wall, a0: number, a1: number, breaks: number[], holes: Hole[], o: Cut & { ageAt?: (up: number) => number; relief?: number; size?: number }) {
    const r = rng(o.seed);
    const size = o.size ?? 1;
    let seed = o.seed * 1000;
    for (let k = 0; k < breaks.length - 1; k++) {
      const tall = breaks[k + 1] - breaks[k];
      const rows = Math.max(1, Math.round(tall / (0.3 * size)));
      const share = Array.from({ length: rows }, () => 0.72 + r() * 0.62);
      const sum = share.reduce((a, b) => a + b, 0);
      let b0 = breaks[k];
      for (const s of share) {
        const h = (s / sum) * tall;
        const cuts = holes.map((q) => ({ at: q.along, half: Math.max(q.half(b0 + 0.02), q.half(b0 + h * 0.5)) })).filter((q) => q.half > 0).sort((a, b) => a.at - b.at);
        let from = a0;
        for (const c of [...cuts, { at: a1 + 1, half: 1 }]) {
          this.course(wall, from, Math.min(a1, c.at - c.half), b0, h, r, () => seed++, { ...o, age: o.ageAt?.(b0) ?? o.age });
          from = c.at + c.half;
        }
        b0 += h;
      }
    }
  }

  private course(wall: Wall, a0: number, a1: number, b0: number, h: number, r: () => number, seed: () => number, o: Cut & { relief?: number }) {
    const gap = 0.002;
    let a = a0;
    while (a1 - a > 0.03) {
      let w = h * (0.75 + r() ** 1.5 * 1.9);
      if (a1 - a - w < h * 0.55) w = a1 - a;
      const lay = (x0: number, x1: number, y0: number, y1: number) => this.face(wall, x0 + gap, x1 - gap, y0 + gap, y1 - gap, { ...o, seed: seed() });
      const split = 0.35 + r() * 0.3;
      if (h > 0.27 && r() < 0.2) { lay(a, a + w, b0, b0 + h * split); lay(a, a + w, b0 + h * split, b0 + h); }
      else if (w > h * 1.7 && r() < 0.16) { const x = a + w * 0.72; lay(a, x, b0, b0 + h); lay(x, a + w, b0, b0 + h * 0.5); lay(x, a + w, b0 + h * 0.5, b0 + h); }
      else lay(a, a + w, b0, b0 + h);
      a += w;
    }
  }

  /** A whole stone or beam, standing at m. */
  block(m: THREE.Matrix4, w: number, h: number, d: number, o: BlockCut) {
    const r = rng(o.seed * 6151 + 7);
    const half = [w / 2, h / 2, d / 2];
    const least = Math.min(w, h, d);
    const round = Math.min(o.round ?? 0.03, least * 0.45);
    const chips = Array.from({ length: o.chips ?? 5 }, () => {
      const n = V((r() - 0.5) * 2, (r() - 0.5) * 2, (r() - 0.5) * 2).normalize();
      const reach = Math.abs(n.x) * half[0] + Math.abs(n.y) * half[1] + Math.abs(n.z) * half[2];
      return { n, reach: reach - round * 0.5 - r() * Math.min(least * 0.32, 0.12) };
    });
    const [du, dv] = [r(), r()];
    const tint = (o.tint ?? 1) * (0.78 + r() * 0.4);
    const rough = o.rough ?? 0.012;
    const first = this.pos.length / 3;
    const firstIndex = this.index.length;
    for (let axis = 0; axis < 3; axis++) for (const side of [-1, 1]) {
      const [a, b] = side > 0 ? [(axis + 1) % 3, (axis + 2) % 3] : [(axis + 2) % 3, (axis + 1) % 3];
      const step = o.step ?? (o.grain === undefined ? 0.22 : 0.7);
      const bevel = o.step !== undefined;
      const us = lines(half[a] * 2, Math.max(round, 0.01), step, bevel);
      const vs = lines(half[b] * 2, Math.max(round, 0.01), step, bevel);
      this.grid(us.length, vs.length, (i, j) => {
        const c = [0, 0, 0];
        c[axis] = side * half[axis];
        c[a] = (us[i] - 0.5) * 2 * half[a];
        c[b] = (vs[j] - 0.5) * 2 * half[b];
        const core = V(...(c.map((v, k) => clamp(v, -(half[k] - round), half[k] - round)) as [number, number, number]));
        const p = V(c[0], c[1], c[2]).sub(core);
        const q = p.length();
        p.multiplyScalar(q > 0 ? round / q : 0).add(core);
        let struck = 0;
        for (const k of chips) {
          const over = p.dot(k.n) - k.reach;
          if (over > 0) { p.addScaledVector(k.n, -over); struck = Math.max(struck, over); }
        }
        p.addScaledVector(p.clone().normalize(), noise2(p.x * 5 + p.z * 3.1 + o.seed, p.y * 5 - p.z * 2.3, o.seed) * rough);
        const narrow = 1 - (o.taper ?? 0) * (p.y / h + 0.5);
        p.x *= narrow;
        p.z *= narrow;
        const uv: [number, number] = o.grain === undefined || (o.grain !== a && o.grain !== b)
          ? [c[a] * 0.62 + du, c[b] * 0.62 + dv]
          : o.grain === b ? [c[a] * 0.5 + du + axis * 0.2, c[b] * 0.5 + dv] : [c[b] * 0.5 + du + axis * 0.2, c[a] * 0.5 + dv];
        return { p: p.applyMatrix4(m), uv, c: o.color ?? [tint, o.age ?? 1, 1] };
      });
    }
    this.smooth(first, firstIndex);
    return this;
  }

  /** Any geometry with uv in metres, taken in as it is. */
  add(g: THREE.BufferGeometry, color: readonly [number, number, number], m?: THREE.Matrix4) {
    if (m) g.applyMatrix4(m);
    const base = this.pos.length / 3;
    const n = g.attributes.position.count;
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) { this.pos.push(g.attributes.position.getComponent(i, k)); this.nor.push(g.attributes.normal.getComponent(i, k)); }
      this.uv.push(g.attributes.uv.getX(i), g.attributes.uv.getY(i));
      for (let k = 0; k < 3; k++) this.color.push(color[k] * (g.attributes.color?.getComponent(i, k) ?? 1));
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.index.push(base + g.index.getX(i));
    else for (let i = 0; i < n; i++) this.index.push(base + i);
    return this;
  }

  /** Shares normals between a block's six faces, so that its worn edges shade as one skin. */
  private smooth(first: number, firstIndex: number) {
    const [a, b, c] = [V(), V(), V()];
    const sum = new Map<string, THREE.Vector3>();
    const key = (i: number) => `${this.pos[i * 3].toFixed(4)},${this.pos[i * 3 + 1].toFixed(4)},${this.pos[i * 3 + 2].toFixed(4)}`;
    for (let k = firstIndex; k < this.index.length; k += 3) {
      const t = [this.index[k], this.index[k + 1], this.index[k + 2]];
      [a, b, c].forEach((v, i) => v.fromArray(this.pos, t[i] * 3));
      const n = b.clone().sub(a).cross(c.clone().sub(a));
      for (const i of t) { const s = sum.get(key(i)); if (s) s.add(n); else sum.set(key(i), n.clone()); }
    }
    for (let i = first; i < this.pos.length / 3; i++) (sum.get(key(i)) ?? V(0, 1, 0)).clone().normalize().toArray(this.nor, i * 3);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    g.setIndex(this.index);
    g.computeVertexNormals();
    const n = g.attributes.normal;
    for (let i = 0; i < n.count; i++) if (this.nor[i * 3] || this.nor[i * 3 + 1] || this.nor[i * 3 + 2]) n.setXYZ(i, this.nor[i * 3], this.nor[i * 3 + 1], this.nor[i * 3 + 2]);
    return g;
  }
}

export const stand = (x: number, y: number, z: number, yaw = 0, pitch = 0, roll = 0, scale = 1) =>
  new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ')).scale(V(scale, scale, scale)).setPosition(x, y, z);

const tinted = (o: MatOptions) => {
  const m = litMaterial(o);
  m.vertexColors = true;
  return m;
};

const WEATHER = /* glsl */ `
  vec4 big=texture(uNoise,vec2(p.x+p.z*.6,p.y*.8-p.x*.25+p.z*.2)*.1), mid=texture(uNoise,vec2(p.x-p.z*.7,p.y+p.z*.35)*.41);
  float ground=p.y-landHeight(p.xz); vec4 cov=texture(uCover,landUv(p.xz));
`;
/** Moss climbs from the ground, sits on every ledge and fills the joints, mostly on the north and west. */
const MOSS_OVER = /* glsl */ `
  float wetSide=dot(normalize(n.xz+vec2(1e-4)),vec2(-.86,-.5))*(1.-abs(n.y));
  float take=n.y*.62+smoothstep(1.3,0.,ground)*.34+wetSide*.17+(big.g-.5)*.95+(mid.b-.5)*.5+(.45-vColor.b)*.24;
  float mossy=smoothstep(.3,.62,take-(1.-vColor.g)*.42)*smoothstep(3.05,3.4,length(p.xz))*(1.-cov.r)*(1.-cov.g);
  vec2 mp=vec2(p.x+p.y*.6,p.z-p.y*.7); float lump=clamp(1.15-texture(uNoise,mp*.47).a*.6-texture(uNoise,mp*1.3).a*.55,0.,1.), sprig=texture(uNoise,mp*3.7).b; vec3 px=dFdx(p), py=dFdy(p);
  if(mossy>.004){
    vec3 q=abs(n0); vec2 mv=p.xy, mx=px.xy, my=py.xy;
    if(q.y>.6){ mv=p.xz; mx=px.xz; my=py.xz; } else if(q.x>q.z){ mv=p.zy; mx=px.zy; my=py.zy; }
    Scan g=scanGrad(S_MOSS,mv*.5,mx*.5,my*.5);
    vec3 green=mix(g.albedo*vec3(.42,.62,.42),mossOf(lump*.8,sprig*.7+g.height*.3,big.b),.7)*mix(.6,1.15,sprig);
    float t=smoothstep(-.2,.2,mossy-.5+(lump-s.height)*.45);
    albedo=mix(albedo,green,t); rough=mix(rough,.95,t); n=normalize(mix(n,normalize(n0*1.1+vec3(g.n.x,g.n.y*.3,-g.n.y)*.9+(mid.rgb-.5)*.5+(vec3(sprig,lump,1.-sprig)-.5)*.7),t)); open*=mix(1.,.45+lump*.7,t); thin=t*.3; mossy=t;
  }
`;

/** High up snow lies on every ledge, and in the desert everything is the colour of the sand. */
const CLIMATE = /* glsl */ `
  albedo=mix(albedo,vec3(dot(albedo,vec3(.45)))*vec3(1.55,1.12,.72)*1.25,cov.g*.85);
  float snowy=smoothstep(.42,.62,n0.y+(mid.g-.5)*.45)*smoothstep(.3,.7,cov.r); albedo=mix(albedo,vec3(.72,.77,.84),snowy); rough=mix(rough,.75,snowy); n=normalize(mix(n,n0,snowy*.8));
`;

/** Cut stone out in the weather. */
export const stoneOutside = () => tinted({
  fragment: /* glsl */ `
    vec3 n0=n; ${WEATHER}
    Scan s=scan(S_HEWN,vUv);
    float face=smoothstep(.12,.55,vColor.b);
    float grey=dot(s.albedo,vec3(.3,.5,.2));
    vec3 stone=mix(vec3(grey),s.albedo,.35)*mix(vec3(.5,.54,.59),vec3(.66,.62,.55),clamp(mid.r*.5+fract(vColor.r*7.3)*.6,0.,1.))*vColor.r;
    stone*=mix(1.12,mix(.62,1.05,big.r),vColor.g);
    vec3 lime=vec3(.24,.23,.205)*(.55+grey*.8);
    albedo=mix(lime,stone,face); rough=s.rough; n=bumped(vec3(s.n.xy*1.25,s.n.z),n,p,vUv);
    float crust=smoothstep(.56,.68,mid.g+(big.b-.5)*.5)*vColor.g*face;
    vec2 lx=dFdx(vUv)*.8, ly=dFdy(vUv)*.8;
    if(crust>.01){ Scan l=scanGrad(S_ROCK,vUv*.8+.31,lx,ly); albedo=mix(albedo,l.albedo*vec3(.72,.76,.72),crust*.75); }
    // Rain runs down the same ways for years and leaves them dark.
    vec4 fall=texture(uNoise,vec2(atan(p.x,p.z)*3.,p.y*.04)); float run=fall.g*.55+fall.b*.55;
    albedo*=mix(1.,.5,smoothstep(.5,.78,run)*(1.-abs(n0.y))*vColor.g);
    open=s.open*mix(.5,1.,vColor.b)*smoothstep(-.35,.5,ground+.1);
    ${MOSS_OVER} ${CLIMATE}
    soak(albedo,rough,uWet*(1.-mossy*.6)*(1.-cov.g),.55);`,
});

/** The bark of something very old. The vertex colour means what it does for stone. */
export const oldBark = () => tinted({
  side: THREE.DoubleSide,
  fragment: /* glsl */ `
    vec3 n0=n; ${WEATHER}
    Scan s=scan(S_BARK,vUv); float grey=dot(s.albedo,vec3(.3,.5,.2));
    albedo=mix(vec3(grey),s.albedo,.55)*vec3(.7,.64,.58)*mix(.55,1.05,big.g)*vColor.r; rough=s.rough; n=bumped(vec3(s.n.xy*1.5,s.n.z),n,p,vUv);
    open=s.open*mix(.25,1.,vColor.b)*smoothstep(-.3,.7,ground+.1);
    ${MOSS_OVER}
    soak(albedo,rough,uWet*(1.-mossy*.6),.5); rough=max(rough,.7);`,
});

/** The same stone indoors: limewashed once, long ago, and smoked ever since. `uSoot` is where the fire is. */
export const stoneInside = (soot: THREE.Vector3) => tinted({
  uniforms: { uSoot: { value: soot } }, head: 'uniform vec3 uSoot;',
  fragment: /* glsl */ `
    ${WEATHER}
    Scan s=scan(S_HEWN,vUv);
    float grey=dot(s.albedo,vec3(.3,.5,.2)), wash=smoothstep(.24,.5,big.r*.6+mid.g*.5+s.height*.2-.06)*vColor.g;
    vec3 stone=grey*vec3(.5,.47,.43)*vColor.r;
    albedo=mix(stone,vec3(.6,.53,.42)*(.6+grey*.45)*mix(.82,1.08,mid.b),wash*.86); albedo*=mix(mix(.6,.86,wash),1.,vColor.b);
    vec3 d=p-uSoot; d.y*=d.y>0.?.42:1.; float smoke=smoothstep(1.9,.5,length(d)+(mid.r-.5)*.9);
    albedo*=mix(1.,.13,smoke*.93); rough=mix(s.rough,.9,wash); n=bumped(vec3(s.n.xy*mix(1.2,.7,wash),s.n.z),n,p,vUv); open=s.open*mix(.5,.8,vColor.b);`,
});

/** Timber: `vColor` tints the scan of an old beam. */
export const timber = (outside: boolean) => tinted({
  side: THREE.DoubleSide,
  fragment: /* glsl */ `
    vec3 n0=n; Scan s=scan(S_WOOD,vUv); float grey=dot(s.albedo,vec3(.3,.5,.2));
    albedo=mix(vec3(grey),s.albedo,.4)*vColor*1.9; rough=mix(s.rough,.62,.4); n=bumped(vec3(s.n.xy*1.3,s.n.z),n,p,vUv); open=s.open;
    ${outside ? `${WEATHER} float mossy=(1.-cov.r)*(1.-cov.g)*smoothstep(.62,.8,n0.y*.3+big.g*.4+mid.b*.36+smoothstep(2.3,3.3,length(p.xz))*.07)*step(.2,n0.y);
    albedo=mix(albedo,mossOf(mid.a*.4+s.height*.7,mid.b,big.b),mossy*.85); rough=mix(rough,.95,mossy); ${CLIMATE}
    soak(albedo,rough,uWet*(1.-mossy*.5)*(1.-cov.g),.5);` : 'open*=.85;'}`,
});

export const iron = () => tinted({
  shadow: false,
  side: THREE.DoubleSide,
  fragment: /* glsl */ `
    Scan s=scan(S_METAL,vUv+p.xy*.3); float rust=smoothstep(.1,.42,s.albedo.r-s.albedo.b);
    albedo=mix(vec3(.09,.092,.1),vec3(.16,.07,.03),rust*.7)*vColor*2.; metal=mix(.85,.1,rust); rough=mix(.42,.85,rust); n=normalize(n+(texture(uNoise,p.xz*2.+p.y*1.7).rgb-.5)*.18);`,
});

export const cloth = () => tinted({
  shadow: false,
  side: THREE.DoubleSide,
  fragment: /* glsl */ `
    Scan s=scan(S_CLOTH,vUv*2.6); vec4 w=texture(uNoise,p.xz*.7+p.y*.6);
    albedo=mix(vec3(dot(vColor,vec3(.33))),vColor,.72)*(.2+dot(s.albedo,vec3(.35)))*mix(.68,1.1,w.g); rough=.94; thin=.12; n=bumped(s.n,n,p,vUv*2.6); open=s.open;`,
});
