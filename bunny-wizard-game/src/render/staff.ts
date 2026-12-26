import * as THREE from 'three';
import { fbm, hash2, mix, noise2, smooth } from '../core/math';
import { merge, tinted, tube, type Rgb } from './kit';
import { V } from './sculpt';
import { litMaterial } from './shared';

/** Where the stone sits, from the middle of his grip. */
const STONE = V(0.012, 0.435, 0.002);

interface Branch {
  path: THREE.Vector3[];
  /** Thickness from one end to the other. */
  thick: (k: number) => number;
  /** Knots: how far along, which side, how big. */
  knots?: [number, number, number][];
  bark?: (k: number) => number;
  worn?: (k: number) => number;
  sides: number;
  rings: number;
  seed: number;
}

/** A length of living wood. Colour holds bark, wear and hollows for `woodMaterial`. */
function branch({ path, thick, knots = [], bark = () => 0, worn = () => 0, sides, rings, seed }: Branch): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(path, false, 'centripetal');
  const frames = curve.computeFrenetFrames(rings, false);
  const long = curve.getLength();
  const pos: number[] = [];
  const uv: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const centre = V(0, 0, 0);
  const d = V(0, 0, 0);
  for (let i = 0; i <= rings; i++) {
    const k = i / rings;
    curve.getPointAt(k, centre);
    const r0 = thick(k);
    for (let s = 0; s <= sides; s++) {
      const a = ((s % sides) / sides) * Math.PI * 2;
      const [ca, sa] = [Math.cos(a), Math.sin(a)];
      const y = k * long;
      const twist = a + y * 5;
      let r = r0 * (1 + 0.075 * Math.sin(twist * 2 + seed) + 0.05 * Math.sin(twist * 3 - y * 19 + seed * 2) + 0.13 * fbm(ca * 1.3 + y * 13, sa * 1.3 + seed * 3.1, 3, seed));
      const rough = 1 - worn(k) * 0.8;
      let hollow = Math.max(0, noise2(ca * 3.4 + seed, sa * 3.4 + y * 6, seed + 5) - 0.12) * 1.5 * rough;
      for (const [at, side, size] of knots) {
        const along = (k - at) * long;
        const round = Math.atan2(Math.sin(a - side), Math.cos(a - side)) * r0;
        const q = Math.hypot(along, round) / size;
        r += size * (0.62 * Math.exp(-q * q * 1.6) - 0.42 * Math.exp(-q * q * 11) + 0.05 * Math.cos(q * 13) * Math.exp(-q * q * 1.2));
        hollow = Math.max(hollow, 0.95 * Math.exp(-q * q * 12), 0.4 * Math.max(0, Math.cos(q * 13)) * Math.exp(-q * q));
      }
      // Where it dried it split along the grain.
      for (let c = 0; c < 3; c++) {
        const [from, to] = [0.12 + hash2(c, seed, 3) * 0.6, 0];
        const u = smooth(from + to, from + 0.07, k) * smooth(from + 0.3, from + 0.16, k);
        const side = hash2(c, seed, 4) * 6.28 + noise2(y * 14, c, seed) * 0.5 + y * 1.2;
        const gap = Math.abs(Math.atan2(Math.sin(a - side), Math.cos(a - side)));
        const cut = u * smooth(0.2, 0.03, gap) * rough;
        r -= cut * r0 * 0.2;
        hollow = Math.max(hollow, cut);
      }
      const b = smooth(0.42, 0.58, bark(k) + 0.42 * noise2(ca * 1.6 + 3, sa * 1.6 + y * 16, seed + 8));
      r += b * (0.0022 + 0.0012 * noise2(ca * 5, sa * 5 + y * 60, seed + 9));
      if (i === 0 || i === rings) r *= 0.05;
      else if (i === 1 || i === rings - 1) r *= 0.75;
      d.copy(frames.normals[i]).multiplyScalar(ca).addScaledVector(frames.binormals[i], sa);
      pos.push(centre.x + d.x * r, centre.y + d.y * r, centre.z + d.z * r);
      uv.push(s / sides, y);
      color.push(b, worn(k), Math.min(1, hollow));
      if (i < rings && s < sides) {
        const q = i * (sides + 1) + s;
        index.push(q, q + 1, q + sides + 1, q + 1, q + sides + 2, q + sides + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const n = g.attributes.normal;
  for (let i = 0; i <= rings; i++) {
    const [a, b] = [i * (sides + 1), i * (sides + 1) + sides];
    d.set(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
    n.setXYZ(a, d.x, d.y, d.z);
    n.setXYZ(b, d.x, d.y, d.z);
  }
  return g;
}

/** What the stone gives off, shared by the stone and by the wood that holds it. */
interface Spark { uTint: { value: THREE.Color }; uGlow: { value: number } }

const woodMaterial = (spark: Spark) => {
  const m = litMaterial({
    lift: 1,
    uniforms: { ...spark, uStone: { value: STONE } },
    head: 'uniform vec3 uTint,uStone; uniform float uGlow;',
    vertex: 'vMisc.xyz=(M*vec4(uStone,1.)).xyz;',
    fragment: /* glsl */ `
      vec2 q=vec2(vUv.x*.5,vUv.y*2.6); float hollow=vColor.b, held=vColor.g;
      Scan w=scan(S_WOOD,q), b=scan(S_BARK,vec2(vUv.x,vUv.y*4.2)+.13);
      float grain=dot(w.albedo,vec3(.33));
      vec3 dry=mix(vec3(.075,.052,.036),vec3(.5,.4,.29),smoothstep(.03,.4,grain));
      vec3 oiled=mix(vec3(.05,.024,.011),vec3(.31,.165,.075),smoothstep(.02,.4,grain));
      w.albedo=mix(dry,oiled,held); w.albedo*=mix(1.,.16,smoothstep(.15,.95,hollow));
      w.rough=mix(clamp(w.rough,.55,.9),.34,held); w.n=normalize(w.n*vec3(mix(1.5,.7,held),mix(1.5,.7,held),1.));
      b.albedo=mix(vec3(dot(b.albedo,vec3(.4,.4,.2))),b.albedo,.7)*vec3(.72,.66,.6); b.n=normalize(b.n*vec3(1.7,1.7,1.));
      Scan s=scanOver(w,b,vColor.r);
      float damp=smoothstep(.55,.75,texture(uNoise,vUv*vec2(1.,5.)).g)*vColor.r*smoothstep(-.3,.6,n.y+.2);
      s.albedo=mix(s.albedo,mossOf(b.height,texture(uNoise,vUv*vec2(4.,30.)).b,.5),damp*.75);
      n=bumped(s.n,n,p,vec2(vUv.x*.1,vUv.y)); albedo=s.albedo; rough=s.rough; open=s.open*mix(1.,.35,hollow);
      soak(albedo,rough,uWet*.8,mix(.8,.2,held));
      vec3 d=vMisc.xyz-p; float l=length(d); d/=max(l,.001);
      glow=albedo*uTint*uGlow*max(0.,dot(n,d)*.7+.3)*.016/(l*l+.0028)*smoothstep(.34,.0,l);`,
  });
  m.vertexColors = true;
  return m;
};

/** Three strands laid round each other along a path. */
function cord(path: THREE.Vector3[], r: number, turnsPerMetre: number, steps: number, color: Rgb) {
  const curve = new THREE.CatmullRomCurve3(path);
  const long = curve.getLength();
  const frames = curve.computeFrenetFrames(steps, false);
  return [0, 1, 2].map((k) => {
    const line = Array.from({ length: steps + 1 }, (_, i) => {
      const a = (k / 3 + (i / steps) * long * turnsPerMetre) * Math.PI * 2;
      return curve.getPoint(i / steps).addScaledVector(frames.normals[i], Math.cos(a) * r * 0.52).addScaledVector(frames.binormals[i], Math.sin(a) * r * 0.52);
    });
    return tube(line, r * 0.6, r * 0.6, 6, steps, [1, 1], color.map((c) => c * (0.88 + k * 0.1)) as unknown as Rgb);
  });
}

const cordMaterial = () => {
  const m = litMaterial({
    lift: 1,
    fragment: /* glsl */ `
      float a=vUv.x*6.283+vUv.y*1500.; float fibre=sin(a*3.)*.5+.5, hair=texture(uNoise,vec2(vUv.x*2.+vUv.y*90.,vUv.y*14.)).b;
      albedo=vColor*mix(.45,1.15,fibre*.45+hair*.55); rough=.86; open=mix(.5,1.,fibre); n=bumped(normalize(vec3(cos(a*3.)*.35,(hair-.5)*.6,1.)),n,p,vec2(vUv.x*.01,vUv.y));
      thin=.15; soak(albedo,rough,uWet*.7,.9);`,
  });
  m.vertexColors = true;
  return m;
};

interface Cut { n: THREE.Vector3; d: number }

/** The solid left after cutting along every plane, with flat faces. */
export function cutStone(cuts: Cut[]): THREE.BufferGeometry {
  const corners = cuts.map(() => [] as THREE.Vector3[]);
  const m = new THREE.Matrix3();
  for (let a = 0; a < cuts.length; a++) for (let b = a + 1; b < cuts.length; b++) for (let c = b + 1; c < cuts.length; c++) {
    m.set(cuts[a].n.x, cuts[a].n.y, cuts[a].n.z, cuts[b].n.x, cuts[b].n.y, cuts[b].n.z, cuts[c].n.x, cuts[c].n.y, cuts[c].n.z);
    if (Math.abs(m.determinant()) < 1e-4) continue;
    const p = V(cuts[a].d, cuts[b].d, cuts[c].d).applyMatrix3(m.invert());
    if (cuts.some((q) => q.n.dot(p) > q.d + 1e-6)) continue;
    for (const i of [a, b, c]) if (!corners[i].some((o) => o.distanceTo(p) < 1e-6)) corners[i].push(p);
  }
  const pos: number[] = [];
  const nor: number[] = [];
  corners.forEach((ring, i) => {
    if (ring.length < 3) return;
    const n = cuts[i].n;
    const mid = ring.reduce((s, p) => s.add(p), V(0, 0, 0)).divideScalar(ring.length);
    const u = ring[0].clone().sub(mid).normalize();
    const w = n.clone().cross(u);
    ring.sort((p, q) => Math.atan2(p.clone().sub(mid).dot(w), p.clone().sub(mid).dot(u)) - Math.atan2(q.clone().sub(mid).dot(w), q.clone().sub(mid).dot(u)));
    for (let k = 1; k < ring.length - 1; k++) for (const p of [ring[0], ring[k], ring[k + 1]]) { pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  return g;
}

/** Six uneven sides, a point at the top and a rougher one below, as quartz grows. */
export const quartz = (r: number, tall: number, seed: number): Cut[] => {
  const cuts: Cut[] = [];
  for (let i = 0; i < 6; i++) {
    const h = (k: number) => hash2(i, k, seed);
    const a = (i / 6) * Math.PI * 2 + (h(1) - 0.5) * 0.3;
    const side = r * (0.84 + h(2) * 0.3);
    cuts.push({ n: V(Math.cos(a), 0.05 + h(3) * 0.05, Math.sin(a)).normalize(), d: side });
    const up = V(Math.cos(a), 0.72 + h(4) * 0.16, Math.sin(a)).normalize();
    cuts.push({ n: up, d: up.y * tall * (0.94 + h(5) * 0.13) });
    const down = V(Math.cos(a), -0.8 - h(6) * 0.4, Math.sin(a)).normalize();
    cuts.push({ n: down, d: -down.y * tall * (0.86 + h(7) * 0.16) });
  }
  return cuts;
};

export const MAX_CUTS = 18;
/**
 * Follows light into a cut stone and round inside it. `at` and `dir` are in the stone's own space, y up. Works for
 * whatever is bounded by `uCut`, whose planes also give every edge the small bevel that wear leaves.
 */
export const GEM = /* glsl */ `
uniform vec4 uCut[${MAX_CUTS}]; uniform float uSize;
vec3 around(vec3 d){ vec3 c=mix(uHorizon,uZenith,clamp(d.y*1.3,0.,1.)); c=mix(c,uGroundCol*1.3,smoothstep(.08,-.35,d.y)); return c+uSunCol*(pow(max(0.,dot(d,uSunDir)),24.)*2.+pow(max(0.,dot(d,uSunDir)),4.)*.25); }
vec3 bevel(vec3 at,vec3 n,out float edge){
  vec3 s=n; edge=0.;
  for(int i=0;i<${MAX_CUTS};i++){ float d=uCut[i].w-dot(uCut[i].xyz,at); if(dot(uCut[i].xyz,n)>.999) continue; float w=exp(-max(0.,d)/(uSize*.028)); s+=uCut[i].xyz*w; edge=max(edge,w); }
  return normalize(s);
}
/** x is veil, y the cracks that flash. */
vec2 flaws(vec3 q){
  q/=uSize; float a=textureLod(uNoise,q.xy*.21+q.z*.13,2.).g, b=textureLod(uNoise,q.zy*.33+q.x*.17+.4,2.).g;
  float veil=smoothstep(.42,.8,a*.55+b*.45+.13*(-q.y));
  float sheet=abs(q.x*.62+q.y*.5+q.z*.6+(a-.5)*.5); return vec2(veil,smoothstep(.05,.0,sheet)*smoothstep(.5,.7,b));
}
vec3 gem(vec3 at,vec3 dir,vec3 n,vec3 tint,float lit,float cloud){
  vec3 d=refract(dir,n,.65), sum=vec3(0.), pass=vec3(1.), skin=mix(vec3(1.),tint,.6);
  for(int b=0;b<3;b++){
    float far=1e3; vec3 wall=vec3(0.,1.,0.);
    for(int i=0;i<${MAX_CUTS};i++){ float k=dot(uCut[i].xyz,d); if(k<=1e-4) continue; float t=(uCut[i].w-dot(uCut[i].xyz,at))/k; if(t<far){ far=t; wall=uCut[i].xyz; } }
    far=clamp(far,0.,uSize*6.);
    for(int s=0;s<3;s++){
      vec3 q=at+d*far*(float(s)+.5)/3.; vec2 f=flaws(q); float step3=far/(3.*uSize);
      vec3 c=q/uSize; float heart=exp(-dot(c*vec3(1.6,.75,1.6),c*vec3(1.6,.75,1.6))*2.6);
      float here=(f.x*cloud*1.1+.03)*step3;
      sum+=pass*here*(mix(uSkyCol,uSunCol*.35+uSkyCol,.5)*mix(vec3(.85),tint,.72)*.8+tint*lit*(.12+heart*2.2));
      sum+=pass*step3*(mix(tint,vec3(1.),.25)*lit*heart*heart*.9+f.y*(around(reflect(d,wall))*.5+tint*lit*.7));
      pass*=exp(-(vec3(1.05)-tint)*step3*.7-here*.9);
    }
    at+=d*far; vec3 out_=refract(d,-wall,1.54); float back=dot(out_,out_)<.01?1.:.06+.94*pow(1.-clamp(dot(d,wall),0.,1.),4.);
    if(back<1.) sum+=pass*(1.-back)*around(out_)*skin*1.05;
    pass*=back*skin; d=reflect(d,wall); at+=d*uSize*.001;
  }
  return sum;
}`;

export function gemMaterial(cuts: Cut[], size: number, o: { uniforms: Record<string, THREE.IUniform>; tint: string; lit: string; cloud: number }) {
  const planes = Array.from({ length: MAX_CUTS }, (_, i) => { const c = cuts[Math.min(i, cuts.length - 1)]; return new THREE.Vector4(c.n.x, c.n.y, c.n.z, c.d); });
  return litMaterial({
    shadow: false, lift: 1,
    uniforms: { uCut: { value: planes }, uSize: { value: size }, ...o.uniforms },
    head: 'uniform vec3 uTint; uniform float uGlow;',
    fragmentHead: GEM,
    vertex: 'mat4 back=inverse(M); vMisc=vec4(position,vColor.r); vColor=(back*vec4(uEye,1.)).xyz-position; n=normalize(mat3(M)*normal); vUv=vec2(0.);',
    fragment: /* glsl */ `
      vec3 flat_=normalize(cross(dFdx(vMisc.xyz),dFdy(vMisc.xyz))), dir=-normalize(vColor); if(dot(flat_,dir)>0.) flat_=-flat_;
      float edge; vec3 m=bevel(vMisc.xyz,flat_,edge), tint=${o.tint}; float lit=${o.lit};
      float scuff=texture(uNoise,(vMisc.xy+vMisc.zz)*${(0.9 / size).toFixed(2)}).b;
      vec3 stria=vec3(0.,(texture(uNoise,vec2(vMisc.x+vMisc.z,vMisc.y*9.)*${(0.35 / size).toFixed(2)}).b-.5)*.09,0.);
      albedo=vec3(0.); glow=gem(vMisc.xyz,dir,normalize(m+stria),tint,lit,${o.cloud.toFixed(2)});
      vec3 r=reflect(dir,normalize(m+stria*.6)); float f=.04+.96*pow(1.-clamp(-dot(dir,m),0.,1.),5.);
      glow+=around(r)*f; glow=mix(glow,glow*.7+(uSkyCol*.35+uSunCol*.12)*mix(vec3(1.),tint,.4),edge*edge*mix(.25,.75,scuff));
      n=normalize(n+(m-flat_)); rough=mix(.09,.4,edge*scuff); open=.7;`,
  });
}

export const MAX_BEADS = 3;

export interface Staff {
  group: THREE.Group;
  crystal: THREE.Mesh;
  /** Threads a glass bead on the cord for each rune the wand holds. */
  string: (colors: readonly Rgb[]) => void;
}

/** Hedge wood he has carried for years: worn smooth at the grip, still in bark at the top, its three fingers round a stone. */
export function makeStaff(): Staff {
  const group = new THREE.Group();
  const spark: Spark = { uTint: { value: new THREE.Color(1, 1, 1) }, uGlow: { value: 1 } };
  const stem = [V(0.004, -0.6, 0.002), V(-0.007, -0.44, -0.004), V(0.008, -0.27, 0.004), V(-0.001, -0.08, 0), V(0, 0.06, 0), V(0.011, 0.18, 0.003), V(-0.004, 0.275, -0.003), V(0.002, 0.345, 0)];
  const wood = merge([
    branch({
      path: stem, sides: 44, rings: 300, seed: 3,
      thick: (k) => 0.0118 + 0.0026 * smooth(0.5, 0.95, k) + 0.006 * smooth(0.88, 0.98, k) - 0.003 * smooth(0.12, 0, k),
      knots: [[0.79, 0.9, 0.0125], [0.845, 3.9, 0.0095], [0.735, 2.6, 0.007], [0.4, 1.4, 0.009], [0.22, 4.4, 0.011], [0.93, 5.6, 0.011]],
      bark: (k) => smooth(0.76, 0.97, k) * 0.95 + smooth(0.16, 0.02, k) * 0.6,
      worn: (k) => smooth(0.42, 0.55, k) * smooth(0.78, 0.68, k),
    }),
    // The long finger goes up behind the stone and over it.
    branch({ path: [V(0.004, 0.325, 0), V(0.032, 0.362, -0.012), V(0.053, 0.41, -0.014), V(0.055, 0.462, -0.008), V(0.036, 0.51, -0.002), V(0.004, 0.533, 0.001), V(-0.02, 0.522, 0.006), V(-0.026, 0.503, 0.01)], sides: 26, rings: 130, seed: 11, thick: (k) => mix(0.0125, 0.0036, k ** 0.8), knots: [[0.36, 0.4, 0.008], [0.63, 3.5, 0.006]], bark: (k) => 0.85 - k * 0.75 }),
    branch({ path: [V(0, 0.325, 0), V(-0.03, 0.352, 0.004), V(-0.043, 0.392, 0.008), V(-0.034, 0.434, 0.012), V(-0.04, 0.468, 0.013)], sides: 22, rings: 80, seed: 17, thick: (k) => mix(0.0112, 0.0032, k ** 0.9), knots: [[0.5, 2.8, 0.007]], bark: (k) => 0.95 - k * 0.8 }),
    branch({ path: [V(0.002, 0.325, 0.004), V(0.012, 0.352, 0.03), V(0.013, 0.385, 0.036), V(0.02, 0.412, 0.03)], sides: 18, rings: 50, seed: 23, thick: (k) => mix(0.0085, 0.0028, k), bark: (k) => 0.9 - k }),
    // A twig that broke off long ago.
    branch({ path: [V(0.008, 0.2, 0.002), V(0.026, 0.216, 0.008), V(0.033, 0.232, 0.01)], sides: 16, rings: 26, seed: 31, thick: (k) => mix(0.0075, 0.0042, k), bark: () => 0.6 }),
  ]);
  group.add(new THREE.Mesh(wood, woodMaterial(spark)));

  const FLAX: Rgb = [0.36, 0.27, 0.155];
  const wound: THREE.Vector3[] = [];
  for (let i = 0; i <= 168; i++) {
    const k = i / 168;
    const a = k * Math.PI * 2 * 7 + 0.7;
    const y = 0.262 + k * 0.05 + noise2(k * 30, 2, 9) * 0.0012;
    const r = 0.0182 + 0.0042 * smooth(0.3, 1, k) + noise2(k * 14, 5, 9) * 0.0008;
    wound.push(V(Math.cos(a) * r - 0.0025, y, Math.sin(a) * r - 0.0025));
  }
  const cross = (turn: number, seed: number) => Array.from({ length: 26 }, (_, i) => {
    const a = turn + (i / 25) * Math.PI * 2.1;
    return V(Math.cos(a) * 0.0255, 0.328 + Math.sin(a + seed) * 0.017, Math.sin(a) * 0.0225);
  });
  const lashing = merge([
    ...cord(wound, 0.0033, 75, 900, FLAX),
    ...cord(cross(0.3, 0.4), 0.0028, 80, 150, FLAX),
    ...cord(cross(1.9, 2.8), 0.0028, 80, 150, FLAX),
    ...cord([V(-0.018, 0.272, 0.012), V(-0.03, 0.262, 0.019), V(-0.032, 0.236, 0.021), V(-0.029, 0.206, 0.022)], 0.0021, 90, 60, FLAX),
    ...cord([V(-0.013, 0.268, 0.018), V(-0.02, 0.256, 0.028), V(-0.019, 0.238, 0.03), V(-0.021, 0.224, 0.03)], 0.0021, 90, 40, FLAX),
    ...Array.from({ length: 14 }, (_, i) => {
      const end = i < 8 ? V(-0.029, 0.207, 0.022) : V(-0.021, 0.225, 0.03);
      return tube([end, end.clone().add(V((hash2(i, 1) - 0.5) * 0.006, -0.006, (hash2(i, 2) - 0.5) * 0.006)), end.clone().add(V((hash2(i, 3) - 0.5) * 0.013, -0.014 - hash2(i, 4) * 0.005, (hash2(i, 5) - 0.5) * 0.013))], 0.0006, 0.0002, 4, 4, [1, 1], FLAX);
    }),
  ]);
  group.add(new THREE.Mesh(lashing, cordMaterial()));

  const stones = ([[0.0188, 0.057, 5, [0, 0, 0], [0.06, 0.4, -0.13]], [0.0105, 0.029, 8, [-0.0175, -0.034, 0.009], [0.25, 1, 0.5]], [0.0085, 0.022, 12, [0.019, -0.036, 0.011], [0.3, 2, -0.55]]] as const).map(([r, tall, seed, where, turn]) => {
    const cuts = quartz(r, tall, seed);
    const stone = new THREE.Mesh(cutStone(cuts), gemMaterial(cuts, r * 1.6, { uniforms: { ...spark }, tint: 'uTint', lit: 'uGlow', cloud: 1 }));
    stone.position.fromArray(where);
    stone.rotation.set(turn[0], turn[1], turn[2]);
    return stone;
  });
  const [crystal, ...shoots] = stones;
  crystal.position.copy(STONE);
  for (const s of shoots) { s.position.add(STONE); group.add(s); }
  (crystal.material as THREE.ShaderMaterial).userData.glow = spark.uGlow;
  group.add(crystal);

  const beads = Array.from({ length: MAX_BEADS }, (_, i) => {
    const uBead = { value: new THREE.Color() };
    const m = litMaterial({
      shadow: false, uniforms: { uBead }, head: 'uniform vec3 uBead;',
      fragment: `vec3 v=normalize(uEye-p); float f=clamp(dot(n,v),0.,1.); float swirl=texture(uNoise,vUv*vec2(1.,.6)+${i}.3).g;
        albedo=uBead*.12; rough=.07; vec3 far=refract(-v,n,.66); glow=uBead*(mix(uHorizon,uZenith,far.y*.5+.5)*.55*f+uSunCol*pow(max(0.,dot(far,uSunDir)),6.)*.9+.1*swirl)*mix(.55,1.3,swirl);`,
    });
    const bead = new THREE.Mesh(tinted(new THREE.TorusGeometry(0.0042, 0.0034, 14, 22), [1, 1, 1]), m);
    bead.position.set(-0.0318 + i * 0.0008, 0.2405 - i * 0.0088, 0.0207 + i * 0.0003);
    bead.rotation.set(Math.PI / 2 + 0.1, 0.06, 0);
    group.add(bead);
    return { bead, uBead };
  });
  const string = (colors: readonly Rgb[]) => beads.forEach(({ bead, uBead }, i) => {
    bead.visible = i < colors.length;
    if (colors[i]) uBead.value.setRGB(...(colors[i] as [number, number, number]));
  });
  string([]);
  return { group, crystal, string };
}
