import * as THREE from 'three';
import { RUNES } from '../game/runes';
import { boulder } from './undergrowth';
import { at, loft, merge, tinted, tube } from './kit';
import { RUNE_COLOR, RUNE_PATH } from './runes';
import { litMaterial, type MatOptions } from './shared';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const box = (w: number, h: number, d: number) => tinted(new THREE.BoxGeometry(w, h, d), [1, 1, 1]);
/** Marks every corner of a part with what it is made of, which the material reads from `uv.x`. */
const made = (g: THREE.BufferGeometry, of: number) => {
  const uv = g.attributes.uv ?? new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2);
  for (let i = 0; i < uv.count; i++) uv.setXY(i, of, 0);
  g.setAttribute('uv', uv);
  return g;
};
const WOOD = 0;
const METAL = 1;
const SHINE = 2;

/**
 * Every fragment here gets `L`, the place on the thing itself in metres, so that a stone's moss rolls with it; and
 * `tint` and `lit`, which are how magic has left it. A tint of all ones is untouched.
 */
const stuff = (fragment: string, o: Partial<MatOptions> = {}) => {
  const m = litMaterial({
    side: THREE.DoubleSide, ...o,
    vertex: `vMisc=aLook; vColor=position*vec3(length(M[0].xyz),length(M[1].xyz),length(M[2].xyz)); ${o.vertex ?? ''}`,
    fragment: `vec3 L=vColor, tint=vMisc.rgb; float lit=vMisc.a; ${fragment}`,
  });
  for (const q of [m, m.userData.shadow as THREE.ShaderMaterial | undefined]) if (q) q.vertexShader = q.vertexShader.replace('void main(){', 'in vec4 aLook;\nvoid main(){');
  return m;
};

/** Pass `n` as `side` for what is built upright, since only a round thing faces the way its surface lies. */
const STONE = (moss: number, side = 'normalize(L)') => `
  vec3 w=pow(abs(${side}),vec3(3.)); w/=w.x+w.y+w.z;
  vec4 a=texture(uNoise,L.zy*.31)*w.x+texture(uNoise,L.xy*.31)*w.z+texture(uNoise,L.xz*.31)*w.y;
  vec4 b=texture(uNoise,L.zy*1.3)*w.x+texture(uNoise,L.xy*1.3)*w.z+texture(uNoise,L.xz*1.3)*w.y;
  vec3 stone=mix(vec3(.045,.052,.06),vec3(.21,.225,.235),a.g*.5+b.b*.5);
  stone=mix(stone,vec3(.29,.32,.3),smoothstep(.62,.72,b.r)*.5);
  float touched=1.-step(2.95,dot(tint,vec3(1.)));
  float mossy=smoothstep(.5,.68,a.r*.7+b.g*.2+n.y*.22)*${moss.toFixed(2)}*(1.-touched);
  albedo=mix(stone,mossOf(1.-b.a,b.b*.9,a.b),mossy);
  albedo=mix(albedo,tint*(.35+b.b*.6),touched*.75); glow=tint*lit*(.45+b.r*.9);
  n=normalize(n+(vec3(b.g,b.r,b.b)-.5)*.6); thin=mossy*.35; open=mix(.55,1.,b.g); gloss=uWet*mix(.26,.07,mossy);`;

const WOODEN = `
  bool metal=vUv.x>.5&&vUv.x<1.5, shine=vUv.x>1.5;
  float along=abs(n.y)>.5?L.x:L.y; vec2 g=abs(n.x)>.5?L.zy:abs(n.y)>.5?L.zx:L.xy;
  vec4 a=texture(uNoise,g.yx*vec2(.16,1.7)), b=texture(uNoise,g*1.1);
  float gap=smoothstep(.035,.012,abs(fract(g.y*4.2+.5)-.5)/4.2);
  albedo=mix(vec3(.06,.047,.036),vec3(.24,.185,.135),a.g*.65+a.b*.35)*mix(.75,1.15,b.r)*mix(1.,.2,gap);
  albedo=mix(albedo,mossOf(1.-b.a,b.b,b.g),smoothstep(.62,.8,b.r*.8+n.y*.25)*.8);
  gloss=uWet*.16; n=normalize(n+(vec3(a.g,b.r,a.b)-.5)*.35);
  if(metal){ albedo=mix(vec3(.03,.033,.037),vec3(.13,.075,.045),smoothstep(.5,.75,b.g)); gloss=.35; }
  if(shine){ albedo=vec3(.4,.24,.06); glow=vec3(1.,.6,.16)*(.35+lit*2.); }
  float touched=1.-step(2.95,dot(tint,vec3(1.)));
  albedo=mix(albedo,tint*.6,touched*.7); if(!shine) glow=tint*lit*.6*touched;`;

const ICY = `
  vec3 v=normalize(uEye-p); float f=pow(max(0.,1.-abs(dot(n,v))),2.);
  vec4 a=texture(uNoise,L.xz*.33+L.y*.21), b=texture(uNoise,L.xy*1.1+L.z*.7);
  float vein=smoothstep(.1,.0,abs(a.a-.36))+smoothstep(.06,.0,abs(b.a-.3))*.5;
  albedo=mix(vec3(.06,.17,.24),vec3(.5,.66,.74),a.g*.45+f*.6)+vein*.18;
  albedo=mix(albedo,vec3(.55,.63,.7),smoothstep(.55,.9,n.y+a.r*.3)*.55);
  glow=vec3(.03,.1,.14)*(1.-f)*(uSkyCol*1.6+.05); gloss=.8; thin=.6; n=normalize(n+(vec3(b.g,b.r,b.b)-.5)*.35);`;

/** The eight runes side by side, white on nothing and soft at the edges, to be cut into stone. */
function runeSheet() {
  const c = document.createElement('canvas');
  [c.width, c.height] = [1024, 128];
  const x = c.getContext('2d')!;
  x.strokeStyle = '#fff';
  x.lineCap = x.lineJoin = 'round';
  RUNES.forEach((r, i) => {
    x.setTransform(4.4, 0, 0, 4.4, i * 128 + 11, 11);
    for (const [w, a] of [[3.6, 0.16], [2.6, 0.35], [1.5, 1]]) { x.lineWidth = w; x.globalAlpha = a; x.stroke(new Path2D(RUNE_PATH[r])); }
  });
  const t = new THREE.CanvasTexture(c);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 4;
  return t;
}

/** `lit` is which runes: the first, and eight for each step of the second. */
const RUNED = () => {
  const colors = RUNES.map((r) => new THREE.Vector3(...RUNE_COLOR[r]));
  return stuff(`
    ${STONE(0.95).replace('glow=tint*lit*(.45+b.r*.9);', '')}
    vec3 d=normalize(L), m=abs(d); vec2 q; float face;
    if(m.x>m.y&&m.x>m.z){ q=vec2(-d.z*sign(d.x),d.y)/m.x; face=0.; } else if(m.y>m.z){ q=vec2(d.x,-d.z*sign(d.y))/m.y; face=1.; } else { q=vec2(d.x*sign(d.z),d.y)/m.z; face=0.; }
    int one=int(mod(lit+.5,8.)), two=int((lit+.5)/8.)-1, which=face>.5&&two>=0?two:one;
    vec2 k=vec2(q.x,-q.y)*.72+.5; float cut=0.;
    if(all(greaterThan(k,vec2(.02)))&&all(lessThan(k,vec2(.98)))) cut=texture(uRunes,vec2((k.x+float(which))/8.,1.-k.y)).a;
    vec3 c=uRuneCol[which]; float beat=.8+.2*sin(uTime*1.6);
    float rim=max(abs(q.x),abs(q.y)), groove=smoothstep(.05,.015,abs(rim-.86));
    float vein=smoothstep(.055,.0,abs(b.a-.32))*smoothstep(.55,.75,a.g);
    albedo*=1.-.75*max(cut,groove); mossy*=1.-cut;
    glow=c*beat*(cut*cut*3.2+groove*.32+vein*.5)+tint*(1.-step(2.95,dot(tint,vec3(1.))))*.12;`,
  { uniforms: { uRunes: { value: runeSheet() }, uRuneCol: { value: colors } }, head: 'uniform sampler2D uRunes; uniform vec3 uRuneCol[8];' });
};

const crate = () => {
  const parts = [made(box(0.92, 0.92, 0.92), WOOD)];
  for (const a of [-1, 1]) for (const b of [-1, 1]) {
    parts.push(made(at(box(0.12, 1, 0.12), a * 0.45, 0, b * 0.45), WOOD), made(at(box(0.8, 0.12, 0.12), 0, a * 0.45, b * 0.45), WOOD), made(at(box(0.12, 0.12, 0.8), a * 0.45, b * 0.45, 0), WOOD));
    for (const c of [-1, 1]) parts.push(made(at(box(0.16, 0.16, 0.16), a * 0.445, b * 0.445, c * 0.445), METAL));
  }
  return merge(parts);
};

const chest = () => {
  const lid = new THREE.CylinderGeometry(0.29, 0.29, 0.8, 14, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2).scale(1, 0.72, 1);
  const band = (x: number) => [made(at(box(0.07, 0.36, 0.6), x, 0.17, 0), METAL), made(at(new THREE.CylinderGeometry(0.303, 0.303, 0.07, 14, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2).scale(1, 0.74, 1), x, 0.35, 0), METAL)];
  return merge([made(at(box(0.8, 0.35, 0.56), 0, 0.17, 0), WOOD), made(at(lid, 0, 0.35, 0), WOOD), ...band(-0.29), ...band(0.29), made(at(box(0.82, 0.05, 0.58), 0, 0.35, 0), SHINE), made(at(box(0.13, 0.16, 0.05), 0, 0.3, 0.3), METAL), made(at(box(0.05, 0.07, 0.06), 0, 0.29, 0.31), SHINE)]);
};

/** A cane that arches over, set with thorns. It stands on its root and reaches a metre up and out. */
const briar = () => {
  const curve = [V(0, -0.1, 0), V(0.05, 0.5, 0.08), V(0.3, 0.95, 0.02), V(0.75, 0.9, -0.1), V(1, 0.45, -0.05)];
  const parts = [tube(curve, 0.05, 0.014, 7, 18)];
  const line = new THREE.CatmullRomCurve3(curve);
  for (let i = 0; i < 22; i++) {
    const p = line.getPoint(0.05 + (i / 22) * 0.93);
    parts.push(at(new THREE.ConeGeometry(0.018, 0.13, 4).translate(0, 0.07, 0), p.x, p.y, p.z, i * 2.4, i * 1.3, i * 1.9));
  }
  return merge(parts.map((p) => made(p, 0)));
};

const brazier = () => merge([
  ...[0, 1, 2].map((i) => tube([V(Math.sin(i * 2.094) * 0.34, 0, Math.cos(i * 2.094) * 0.34), V(Math.sin(i * 2.094) * 0.1, 0.45, Math.cos(i * 2.094) * 0.1), V(Math.sin(i * 2.094) * 0.27, 0.92, Math.cos(i * 2.094) * 0.27)], 0.032, 0.028, 6, 8)),
  loft([{ y: 0.72, rx: 0.05 }, { y: 0.76, rx: 0.22 }, { y: 0.9, rx: 0.37 }, { y: 1, rx: 0.42 }, { y: 1.02, rx: 0.4 }, { y: 0.93, rx: 0.3 }, { y: 0.9, rx: 0.01 }], 18, { smooth: 2 }),
  new THREE.TorusGeometry(0.41, 0.025, 6, 22).rotateX(Math.PI / 2).translate(0, 1.01, 0),
].map((g) => made(tinted(g, [1, 1, 1]), METAL)));

const blade = () => {
  const g = new THREE.PlaneGeometry(1, 1, 4, 5).translate(0, 0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const k = p.getY(i);
    const x = p.getX(i) * Math.sin(Math.PI * Math.min(1, 0.08 + k * 0.92)) ** 0.8 * 0.62;
    p.setXYZ(i, x, k * (1 - k * 0.12), Math.abs(x) * 0.35 - k * k * 0.3);
  }
  g.computeVertexNormals();
  return tinted(g, [1, 1, 1]);
};

const ball = (detail = 3) => tinted(new THREE.IcosahedronGeometry(1, detail), [1, 1, 1]);
const post = (sides = 20) => tinted(new THREE.CylinderGeometry(1, 1, 1, sides, 6), [1, 1, 1]);
/** Worn drums, one on another. */
const pillar = () => loft([{ y: -0.5, rx: 1.12 }, { y: -0.44, rx: 1.04 }, { y: -0.4, rx: 0.93 }, { y: 0.4, rx: 0.86 }, { y: 0.44, rx: 0.98 }, { y: 0.5, rx: 1 }, { y: 0.501, rx: 0.01 }], 22, {
  smooth: 5, shape: (a, k) => 1 + Math.sin(a * 11) * 0.028 + Math.sin(a * 3 + k * 21) * 0.02 - Math.max(0, Math.sin(k * 44)) ** 12 * 0.05,
});

const GLOW = 'albedo=tint*.3; glow=tint*lit;';

/** What each kind of thing is built of and looks like. */
export const STUFF: Record<string, () => [THREE.BufferGeometry, THREE.ShaderMaterial]> = {
  rock: () => [boulder(0.8), stuff(STONE(1))],
  runed: () => [boulder(0.3, 5), RUNED()],
  slab: () => [boulder(0.25, 3), stuff(STONE(0.6))],
  disc: () => [post(28), stuff(STONE(0.7, 'n'))],
  pillar: () => [pillar(), stuff(STONE(1, 'n'))],
  floe: () => [loft([{ y: -0.5, rx: 0.8 }, { y: 0.1, rx: 1 }, { y: 0.44, rx: 0.97 }, { y: 0.5, rx: 0.9 }, { y: 0.505, rx: 0.01 }], 15, { shape: (a) => 1 + Math.sin(a * 3 + 1) * 0.05 + Math.sin(a * 7) * 0.035 }), stuff(ICY)],
  berg: () => [new THREE.IcosahedronGeometry(1, 1), stuff(ICY)],
  crate: () => [crate(), stuff(WOODEN)],
  chest: () => [chest(), stuff(WOODEN)],
  brazier: () => [brazier(), stuff(WOODEN)],
  bar: () => [made(tinted(new THREE.CylinderGeometry(1, 1, 1, 7, 1), [1, 1, 1]), METAL), stuff(WOODEN)],
  briar: () => [briar(), stuff('vec4 a=texture(uNoise,L.xy*2.+L.z); albedo=mix(vec3(.03,.018,.022),vec3(.13,.07,.06),a.g)*mix(vec3(1.),tint,.8)+tint*lit*.05; glow=tint*lit; n=normalize(n+(a.rgb-.5)*.5); gloss=uWet*.25;')],
  limb: () => [post(9), stuff('vec4 a=texture(uNoise,vec2(atan(L.x,L.z)*.5,L.y*.23+p.y*.02)), b=texture(uNoise,p.xz*.7+p.y*.6); albedo=mix(vec3(.03,.028,.022),vec3(.13,.12,.075),a.g)*tint; float mossy=smoothstep(.4,.62,b.r*.6+n.y*.4); albedo=mix(albedo,mossOf(1.-b.a,b.b,b.g)*tint,mossy); n=normalize(n+(a.rgb-.5)*.6); gloss=uWet*.15; glow=tint*lit;')],
  leaf: () => [blade(), stuff('float rib=smoothstep(.03,.0,abs(L.x)); albedo=tint*mix(.7,1.2,texture(uNoise,p.xz*2.).g)*mix(1.,1.5,rib); thin=.85; gloss=uWet*.25; glow=tint*lit;')],
  flame: () => [
    loft([{ y: 0, rx: 0.4 }, { y: 0.14, rx: 0.85 }, { y: 0.34, rx: 1 }, { y: 0.7, rx: 0.62 }, { y: 1.05, rx: 0.3 }, { y: 1.4, rx: 0.02 }], 12, { smooth: 3 }),
    stuff('float h=L.y/max(.01,vMisc.b), k=texture(uNoise,vec2(p.x+p.z,p.y*.6-uTime*1.5)*.9).g; vec3 v=normalize(uEye-p); float core=abs(dot(n,v)); if(core*1.15-h*.42+k*.7<.42) discard; albedo=vec3(0.); glow=mix(vec3(1.,.2,.03),vec3(1.,.72,.26),clamp(core*1.25-h*.45,0.,1.))*(1.2+core*2.6)*vMisc.r;',
      { shadow: false, vertex: 'float up=position.y; p.xz+=vec2(sin(uTime*7.+up*4.+origin.x*9.),cos(uTime*6.+up*5.+origin.z*9.))*.13*up*length(M[0].xyz);' })],
  hoop: () => [tinted(new THREE.TorusGeometry(1, 0.026, 8, 48), [1, 1, 1]), stuff(GLOW, { shadow: false })],
  orb: () => [ball(), stuff(GLOW, { shadow: false })],
  rod: () => [post(12), stuff(GLOW, { shadow: false })],
  cone: () => [tinted(new THREE.ConeGeometry(1, 1, 16), [1, 1, 1]), stuff(GLOW, { shadow: false })],
  // Brightest down its middle and fading as it climbs, so that it is a light in the fog and not a pole.
  beacon: () => [post(14), stuff('vec3 v=normalize(uEye-p); vec2 a=normalize(v.xz+.0001), m=normalize(n.xz+.0001); float core=pow(abs(dot(a,m)),2.5), down=clamp(.5-L.y/70.,0.,1.); albedo=vec3(0.); glow=tint*lit*(.85+.15*sin(uTime*1.3+p.y*.2)); alpha=core*pow(down,.8);', { shadow: false, transparent: true, vertex: 'p.xz=mix(origin.xz,p.xz,1.-uv.y*.65);' })],
  water: () => [box(1, 1, 1), stuff('albedo=vec3(.01,.025,.03); vec4 a=texture(uNoise,vec2(L.z,L.y+uTime*.4)*.3); glow=mix(vec3(.01,.03,.04),uSkyCol*.5,a.g*a.b); gloss=.8;', { shadow: false })],
};
