import * as THREE from 'three';
import { hash2, rng } from '../core/math';
import { CRAG_TOP } from '../world/land';
import { FLOOR, PLANK, ROOM, roofOf } from '../game/sites';
import { at, loft, merge, tinted, tube, type Rgb } from './kit';
import { litMaterial, U } from './shared';
import { ROCK_FRAGMENT, weld } from './undergrowth';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export const box = (w: number, h: number, d: number, c: Rgb) => tinted(new THREE.BoxGeometry(w, h, d), c);
export const cyl = (r0: number, r1: number, h: number, n: number, c: Rgb) => tinted(new THREE.CylinderGeometry(r1, r0, h, n), c);

const WOOD: Rgb = [0.2, 0.125, 0.07];
const DARK: Rgb = [0.1, 0.065, 0.04];
const IRON: Rgb = [0.045, 0.047, 0.052];
const BRASS: Rgb = [0.5, 0.33, 0.1];
const CREAM: Rgb = [0.62, 0.54, 0.4];

/** Anything carved, sewn or forged: vertex colours with a little grain. */
export const propMaterial = () => {
  const m = litMaterial({
    side: THREE.DoubleSide,
    fragment: /* glsl */ `
      vec4 g=texture(uNoise,vUv*vec2(1.3,.6)+p.xz*.21+p.y*.13), f=texture(uNoise,(p.xy+p.zz)*1.1);
      albedo=vColor*mix(.62,1.3,g.g*.6+f.b*.4); n=normalize(n+(vec3(g.b,f.g,g.r)-.5)*.3); gloss=uWet*.2+.04; open=.95;`,
  });
  m.vertexColors = true;
  return m;
};

/** Vertex colours that shine by themselves, times `uGlow`. */
export const glowMaterial = (strength = 1) => {
  const uGlow = { value: strength };
  const uTint = { value: new THREE.Color(1, 1, 1) };
  const m = litMaterial({ side: THREE.DoubleSide, shadow: false, uniforms: { uGlow, uTint }, head: 'uniform float uGlow; uniform vec3 uTint;', fragment: 'vec3 c=vColor*uTint; float face=abs(dot(n,normalize(uEye-p))); albedo=c*.4; glow=c*uGlow*(.3+.85*face*face*face); gloss=.6;' });
  m.vertexColors = true;
  m.userData.glow = uGlow;
  return m;
};

export class Tower {
  readonly group = new THREE.Group();
  readonly lamp = new THREE.Vector3();
  readonly cauldron = V(ROOM.cauldron.x, FLOOR + 0.75, ROOM.cauldron.z);
  readonly smokeFrom = new THREE.Vector3();
  private readonly prop = propMaterial();
  private readonly glow = glowMaterial(2.4);
  private readonly windows = glowMaterial(1);
  private readonly brew = glowMaterial(1);
  private readonly stone = litMaterial({ side: THREE.DoubleSide, fragment: ROCK_FRAGMENT });
  private readonly pennant: THREE.Mesh;
  private shape = new THREE.Group();

  constructor() {
    this.stone.vertexColors = true;
    this.pennant = this.flag();
    this.group.add(this.furnish(), this.shape);
  }

  /** Lays the stones for the tower's height. */
  built = 0;

  build(built: number) {
    this.built = built;
    this.shape.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.shape.clear();
    const roof = roofOf(built);
    const r = rng(90);
    // Flat faces with worn edges. Rounded all over, wet stones shine like beads.
    const block = new THREE.BoxGeometry(1, 1, 1, 3, 3, 3);
    const p = block.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const q = [p.getX(i), p.getY(i), p.getZ(i)].map((c) => (Math.abs(c) < 0.3 ? Math.sign(c) * 0.41 : c));
      const edges = q.filter((c) => Math.abs(c) > 0.45).length;
      const worn = edges > 1 ? 0.93 + hash2(i, 5, 7) * 0.05 : 1;
      p.setXYZ(i, q[0] * worn, q[1] * worn, q[2] * worn);
    }
    block.computeVertexNormals();
    weld(block);
    const rows = Math.round((roof + 0.62 - CRAG_TOP + 0.5) / 0.36);
    const list: { m: THREE.Matrix4; c: number }[] = [];
    const windows: { a: number; y: number }[] = [];
    for (let f = 0; f * 2.4 + 2.4 < roof - FLOOR - 0.8; f++) windows.push({ a: 1.15 + f * 1.9, y: FLOOR + 1.35 + f * 2.4 });
    for (let j = 0; j < rows; j++) {
      const y = CRAG_TOP - 0.5 + (j + 0.5) * 0.36;
      const n = 30;
      const flare = Math.max(0, 1 - (y - CRAG_TOP) / 1.2) * 0.22 + (y > roof - 0.75 ? 0.24 : 0);
      for (let i = 0; i < n; i++) {
        const a = ((i + (j % 2) * 0.5 + (hash2(i, j, 1) - 0.5) * 0.12) / n) * Math.PI * 2;
        const off = Math.min(Math.abs(a), Math.abs(Math.PI * 2 - a));
        if (off < 0.27 && y > CRAG_TOP && y < FLOOR + 2.02) continue;
        if (windows.some((w) => Math.abs(Math.atan2(Math.sin(a - w.a), Math.cos(a - w.a))) < 0.11 && Math.abs(y - w.y) < 0.52)) continue;
        // Merlons, and a gap where the plank goes out.
        if (y > roof + 0.12 && Math.floor(i / 2) % 2) continue;
        if (y > roof - 0.05 && Math.sin(a) * PLANK.x + Math.cos(a) * PLANK.z > 0.95) continue;
        if (y > roof + 0.12 && hash2(i, j, 8) < 0.16) continue;
        const R = 3.28 + flare + (hash2(i, j, 2) - 0.5) * 0.07;
        const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((r() - 0.5) * 0.05, a, (r() - 0.5) * 0.05, 'YXZ'));
        m.scale(V(((Math.PI * 2 * R) / n) * 0.985, 0.352, 0.56 + hash2(i, j, 3) * 0.07)).setPosition(Math.sin(a) * R, y, Math.cos(a) * R);
        list.push({ m, c: 0.72 + hash2(i, j, 4) * 0.42 });
      }
    }
    const blocks = new THREE.InstancedMesh(tinted(block, [1, 1, 1]), this.stoneTint(), list.length);
    const shade = new Float32Array(list.length);
    list.forEach((b, i) => { blocks.setMatrixAt(i, b.m); shade[i] = b.c; });
    blocks.geometry.setAttribute('aShade', new THREE.InstancedBufferAttribute(shade, 1));
    blocks.frustumCulled = false;

    // A thin dark core behind the stones, so no daylight shows through the joints.
    const core = (y0: number, y1: number, gap: number) =>
      at(tinted(new THREE.CylinderGeometry(3.27, 3.27, y1 - y0, 60, 1, true, gap, Math.PI * 2 - gap * 2), [0.4, 0.4, 0.42]), 0, (y0 + y1) / 2, 0);
    const inside = new THREE.Mesh(merge([core(CRAG_TOP - 0.4, FLOOR + 2.02, 0.27), core(FLOOR + 2.02, roof - 0.05, 0)]), this.stone);

    const wood: THREE.BufferGeometry[] = [];
    const planks = (y: number, R: number, c: Rgb) => {
      for (let i = -9; i <= 9; i++) {
        const x = i * 0.35;
        const half = Math.sqrt(Math.max(0, R * R - x * x));
        const shade = 0.7 + r() * 0.6;
        if (half > 0.2) wood.push(at(box(0.335, 0.08, half * 2, c.map((v) => v * shade) as unknown as Rgb), x, y, 0));
      }
    };
    planks(roof - 0.05, 3.2, [0.12, 0.115, 0.105]);
    // The ground floor keeps its own low ceiling however tall the tower gets.
    planks(FLOOR + 2.75, 3.1, DARK);
    for (let i = -2; i <= 2; i++) wood.push(at(box(0.17, 0.2, 2 * Math.sqrt(9.4 - i * i * 1.44), WOOD), i * 1.2, FLOOR + 2.62, 0));
    for (let i = 0; i < 2; i++) wood.push(at(box(0.05, 0.05, 2.9, DARK), i * 0.9 - 0.45, roof - 0.08, -4.6));
    for (let i = 0; i < 9; i++) wood.push(at(box(0.98, 0.055, 0.285, [0.15 + r() * 0.04, 0.135 + r() * 0.03, 0.115]), (r() - 0.5) * 0.05, roof - 0.02, -3.35 - i * 0.31, 0, (r() - 0.5) * 0.05, 0));
    for (const s of [-1, 1]) wood.push(tube([V(s * 0.42, roof - 0.15, -5.9), V(s * 0.42, roof - 1, -4.6), V(s * 0.42, roof - 1.5, -3.5)], 0.055, 0.07, 6, 6, [1, 1], DARK));
    // Hatch, lamp post, and a telescope that is always pointed at the same thing.
    wood.push(at(box(0.8, 0.07, 0.8, WOOD), ROOM.hatch.x, roof + 0.03, ROOM.hatch.z), at(box(0.1, 0.05, 0.3, IRON), ROOM.hatch.x + 0.25, roof + 0.08, ROOM.hatch.z));
    wood.push(at(cyl(0.05, 0.04, 2.2, 7, DARK), 2.7, roof + 1.1, 1.2), at(box(0.62, 0.05, 0.05, DARK), 2.45, roof + 2.14, 1.2));
    this.lamp.set(2.2, roof + 1.82, 1.2);
    wood.push(at(cyl(0.13, 0.13, 0.03, 8, IRON), 2.2, roof + 1.66, 1.2), at(new THREE.ConeGeometry(0.17, 0.15, 8).toNonIndexed(), 2.2, roof + 2.06, 1.2));
    tinted(wood[wood.length - 1], IRON);
    for (let i = 0; i < 3; i++) wood.push(at(cyl(0.022, 0.03, 1.05, 5, WOOD), 1.75 + Math.sin(i * 2.1) * 0.2, roof + 0.5, -1.4 + Math.cos(i * 2.1) * 0.2, Math.cos(i * 2.1) * 0.38, 0, -Math.sin(i * 2.1) * 0.38));
    wood.push(at(cyl(0.075, 0.1, 0.95, 12, BRASS), 1.78, roof + 1.18, -1.5, -0.86, 0.42, 0), at(cyl(0.115, 0.115, 0.06, 12, DARK), 1.6, roof + 1.52, -1.86, -0.86, 0.42, 0));
    // Chimney over the cauldron.
    const chim: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 5; k++) chim.push(at(box(0.62 + r() * 0.05, 0.27, 0.62 + r() * 0.05, [0.8, 0.8, 0.82]), -1.95, roof + 0.1 + k * 0.27, -1.95, 0, 0.78 + (r() - 0.5) * 0.1, 0));
    this.smokeFrom.set(-1.95, roof + 1.5, -1.95);
    wood.push(at(cyl(0.03, 0.02, 2.6, 6, DARK), 0, roof + 1.2, 3.1));
    this.pennant.position.set(0, roof + 2.25, 3.1);

    const panes: THREE.BufferGeometry[] = [];
    for (const w of windows) {
      const [x, z] = [Math.sin(w.a), Math.cos(w.a)];
      panes.push(at(tinted(new THREE.PlaneGeometry(0.62, 0.98), [1, 0.6, 0.24]), x * 3.29, w.y, z * 3.29, 0, w.a, 0));
      for (const dx of [-0.33, 0, 0.33]) wood.push(at(box(0.045, 1.04, 0.07, DARK), x * 3.36 + z * dx, w.y, z * 3.36 - x * dx, 0, w.a, 0));
      for (const dy of [-0.5, 0, 0.5]) wood.push(at(box(0.7, 0.045, 0.07, DARK), x * 3.36, w.y + dy, z * 3.36, 0, w.a, 0));
      wood.push(at(box(0.86, 0.1, 0.34, CREAM), x * 3.55, w.y - 0.57, z * 3.55, 0, w.a, 0));
    }
    const lampGlass = at(tinted(new THREE.SphereGeometry(0.1, 10, 8), [1, 0.62, 0.25]), 2.2, roof + 1.82, 1.2);
    this.shape.add(
      blocks, inside, new THREE.Mesh(merge(wood), this.prop), new THREE.Mesh(merge(chim), this.stone),
      new THREE.Mesh(merge(panes), this.windows), new THREE.Mesh(lampGlass, this.glow), this.pennant,
    );
  }

  private stoneTint() {
    const m = litMaterial({
      vertex: 'vMisc.x=aShade;',
      fragment: ROCK_FRAGMENT.replace('float mossy=smoothstep(.36,.62,', 'float mossy=.92*smoothstep(.5,.74,smoothstep(3.,0.,p.y-100.)*.22+') + 'albedo*=vMisc.x; open*=.9;',
    });
    for (const q of [m, m.userData.shadow as THREE.ShaderMaterial]) q.vertexShader = q.vertexShader.replace('void main(){', 'in float aShade;\nvoid main(){');
    return m;
  }

  private flag() {
    const g = new THREE.PlaneGeometry(1.5, 0.5, 14, 3);
    g.translate(0.75, 0, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * (1 - p.getX(i) * 0.6));
    const m = litMaterial({
      side: THREE.DoubleSide,
      vertex: 'float k=uv.x; vec3 o0=(modelMatrix*vec4(0.,0.,0.,1.)).xyz; vec2 w=normalize(uWind); p=o0+vec3(w.x*position.x,position.y,w.y*position.x); p+=vec3(-w.y,.4,w.x)*sin(uTime*6.-k*7.)*.16*k; p.y-=k*k*.3*(1.2-uGust);',
      fragment: 'albedo=mix(vec3(.12,.07,.3),vec3(.75,.6,.25),step(.8,abs(vUv.y*2.-1.))); albedo=mix(albedo,vec3(.9,.86,.7),step(length((vUv-vec2(.2,.5))*vec2(3.,1.)),.28)*step(.2,length((vUv-vec2(.25,.55))*vec2(3.,1.)))); thin=.5;',
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    return mesh;
  }

  /** The one round room: cauldron, bed, desk, shelves, and a ladder up. */
  private furnish() {
    const out = new THREE.Group();
    const r = rng(17);
    const w: THREE.BufferGeometry[] = [];
    const g: THREE.BufferGeometry[] = [];
    const F = FLOOR;
    for (let i = -8; i <= 8; i++) {
      const x = i * 0.36;
      const half = Math.sqrt(Math.max(0, 9.2 - x * x));
      const k = 0.8 + r() * 0.4;
      if (half > 0.2) w.push(at(box(0.35, 0.1, half * 2, [WOOD[0] * k, WOOD[1] * k, WOOD[2] * k]), x, F - 0.05, 0));
    }
    // Door, standing open.
    for (let i = 0; i < 5; i++) w.push(at(box(0.2, 1.85, 0.07, WOOD), -0.98 - Math.sin(0.35) * i * 0.2, F + 0.95, 3.45 + Math.cos(0.35) * i * 0.2, 0, Math.PI / 2 - 0.35, 0));
    for (const y of [0.45, 1.5]) w.push(at(box(1, 0.07, 0.1, IRON), -1.12, F + y, 3.86, 0, Math.PI / 2 - 0.35, 0));
    for (const s of [-1, 1]) w.push(at(box(0.16, 2.1, 0.7, DARK), s * 0.92, F + 1, 3.25));
    w.push(at(box(2.05, 0.2, 0.75, DARK), 0, F + 2.08, 3.25));
    w.push(at(box(1.5, 0.14, 0.7, [0.24, 0.24, 0.25]), 0, F - 0.1, 3.7), at(box(1.7, 0.14, 0.6, [0.22, 0.22, 0.23]), 0, F - 0.24, 4.15));
    // Rug.
    for (let i = 5; i > 0; i--) w.push(at(cyl(i * 0.24, i * 0.24, 0.012, 28, i % 2 ? [0.2, 0.05, 0.07] : [0.55, 0.42, 0.2]), 0.15, F + 0.012 + (5 - i) * 0.005, 0.3));
    // Cauldron on its fire.
    const c = ROOM.cauldron;
    w.push(at(tinted(loft([{ y: 0, rx: 0.12 }, { y: 0.06, rx: 0.3 }, { y: 0.26, rx: 0.41 }, { y: 0.45, rx: 0.36 }, { y: 0.52, rx: 0.4 }, { y: 0.54, rx: 0.37 }, { y: 0.4, rx: 0.31 }], 22, { smooth: 3 }), IRON), c.x, F + 0.2, c.z));
    for (let i = 0; i < 3; i++) w.push(at(cyl(0.03, 0.04, 0.3, 6, IRON), c.x + Math.sin(i * 2.1) * 0.28, F + 0.14, c.z + Math.cos(i * 2.1) * 0.28));
    for (let i = 0; i < 5; i++) w.push(at(cyl(0.045, 0.04, 0.6, 6, DARK), c.x + (r() - 0.5) * 0.2, F + 0.07 + r() * 0.06, c.z + (r() - 0.5) * 0.2, Math.PI / 2, i * 1.3, 0));
    for (let i = 0; i < 9; i++) g.push(at(tinted(new THREE.IcosahedronGeometry(0.035 + r() * 0.04, 0), [1, 0.3 + r() * 0.2, 0.05]), c.x + (r() - 0.5) * 0.4, F + 0.09, c.z + (r() - 0.5) * 0.4));
    const soup = new THREE.Mesh(at(tinted(new THREE.CircleGeometry(0.335, 24), [1, 1, 1]), c.x, F + 0.65, c.z, -Math.PI / 2, 0, 0), this.brew);
    w.push(at(cyl(0.02, 0.02, 0.9, 6, WOOD), c.x + 0.16, F + 0.9, c.z - 0.05, 0.25, 0, -0.3));
    // Hood and flue.
    w.push(at(tinted(loft([{ y: 0, rx: 0.75 }, { y: 0.5, rx: 0.3 }, { y: 0.8, rx: 0.2 }], 12), IRON), c.x - 0.25, F + 1.85, c.z - 0.25));
    // Bed with a patched quilt.
    const b = ROOM.bed;
    w.push(at(box(1.05, 0.22, 1.95, WOOD), b.x, F + 0.2, b.z + 0.35), at(box(1.05, 0.75, 0.08, WOOD), b.x, F + 0.42, b.z - 0.64));
    for (let i = 0; i < 4; i++) for (let j = 0; j < 6; j++) {
      const hue: Rgb[] = [[0.12, 0.13, 0.33], [0.5, 0.36, 0.16], [0.17, 0.27, 0.18], [0.5, 0.16, 0.12]];
      w.push(at(box(0.27, 0.12, 0.25, hue[(i * 3 + j * 5) % 4]), b.x - 0.4 + i * 0.268, F + 0.36 + Math.sin(i * 1.1 + 0.5) * 0.03, b.z + 0.05 + j * 0.245));
    }
    w.push(at(tinted(new THREE.SphereGeometry(0.3, 14, 10).scale(1.3, 0.42, 0.75), [0.72, 0.68, 0.58]), b.x, F + 0.42, b.z - 0.35));
    // Ladder.
    const l = ROOM.ladder;
    for (const s of [-1, 1]) w.push(at(box(0.07, 2.9, 0.07, WOOD), l.x + s * 0.1, F + 1.4, l.z + s * 0.24, 0, 0, 0.1));
    for (let i = 0; i < 8; i++) w.push(at(cyl(0.025, 0.025, 0.54, 6, WOOD), l.x + 0.12 - i * 0.034, F + 0.3 + i * 0.33, l.z, Math.PI / 2, 0.4, 0));
    // Desk with a book, a candle and a small moon on a stand.
    w.push(at(box(1.25, 0.06, 0.6, WOOD), 0.35, F + 0.62, -2.35), at(box(0.07, 0.62, 0.5, DARK), -0.2, F + 0.31, -2.35), at(box(0.07, 0.62, 0.5, DARK), 0.9, F + 0.31, -2.35));
    for (const s of [-1, 1]) w.push(at(box(0.23, 0.03, 0.3, CREAM), 0.3 + s * 0.115, F + 0.68, -2.3, 0, 0, s * 0.1));
    w.push(at(cyl(0.028, 0.026, 0.16, 8, CREAM), 0.78, F + 0.73, -2.45), at(cyl(0.07, 0.07, 0.02, 10, BRASS), 0.78, F + 0.66, -2.45));
    g.push(at(tinted(new THREE.SphereGeometry(0.024, 8, 6).scale(1, 2, 1), [1, 0.62, 0.22]), 0.78, F + 0.86, -2.45));
    w.push(at(tinted(new THREE.TorusGeometry(0.12, 0.009, 6, 24), BRASS), -0.02, F + 0.83, -2.48, 0, 0.4, 0), at(tinted(new THREE.SphereGeometry(0.075, 16, 12), [0.75, 0.74, 0.68]), -0.02, F + 0.83, -2.48));
    // Shelves of bottles and books round the wall.
    for (let s = 0; s < 2; s++) for (let q = 0; q < 5; q++) {
      const a = 1.75 + q * 0.17 + s * 2.9;
      const [x, z] = [Math.sin(a), Math.cos(a)];
      for (const y of [1.35, 1.8]) {
        if (s === 0 && y < 1.5 && q > 3) continue;
        w.push(at(box(0.56, 0.035, 0.24, WOOD), x * 2.86, F + y, z * 2.86, 0, a, 0));
        for (let k = 0; k < 4; k++) {
          const d = -0.2 + k * 0.13;
          const [px, pz] = [x * 2.86 + z * d, z * 2.86 - x * d];
          if (r() < 0.5) {
            const tall = 0.17 + r() * 0.1;
            const tone = r();
            w.push(at(box(0.05 + r() * 0.03, tall, 0.17, [0.12 + tone * 0.3, 0.08 + r() * 0.13, 0.08 + (1 - tone) * 0.17]), px, F + y + 0.02 + tall / 2, pz, 0, a, (r() - 0.5) * 0.16));
          } else {
            const tone: Rgb = r() < 0.5 ? [0.1, 0.34, 0.27] : r() < 0.5 ? [0.36, 0.18, 0.4] : [0.42, 0.25, 0.08];
            w.push(at(tinted(loft([{ y: 0, rx: 0.045 }, { y: 0.07, rx: 0.05 }, { y: 0.12, rx: 0.018 }, { y: 0.17, rx: 0.02 }], 9, { smooth: 2 }), tone), px, F + y + 0.02, pz));
          }
        }
      }
    }
    // Herbs drying from the beams.
    for (let i = 0; i < 9; i++) {
      const [x, z] = [-1.2 + (i % 3) * 1.2, -1.2 + Math.floor(i / 3) * 0.95];
      w.push(at(cyl(0.004, 0.004, 0.3, 4, CREAM), x, F + 2.38, z));
      for (let k = 0; k < 6; k++) w.push(at(new THREE.ConeGeometry(0.035, 0.34, 4).toNonIndexed(), x + (r() - 0.5) * 0.08, F + 2.12, z + (r() - 0.5) * 0.08, Math.PI + (r() - 0.5) * 0.4, 0, (r() - 0.5) * 0.4));
      for (const q of w.slice(-6)) tinted(q, i % 3 ? [0.13, 0.19, 0.07] : [0.26, 0.15, 0.3]);
    }
    out.add(new THREE.Mesh(merge(w), this.prop), new THREE.Mesh(merge(g), this.glow), soup);
    return out;
  }

  update(time: number, brewing: THREE.Color) {
    const night = U.uNight.value;
    this.windows.userData.glow.value = 0.35 + night * 1.5;
    this.glow.userData.glow.value = 2.2 + Math.sin(time * 9) * 0.25 + Math.sin(time * 23) * 0.15;
    this.brew.uniforms.uTint.value.lerp(brewing, 0.05);
    this.brew.userData.glow.value = 0.6 + Math.sin(time * 2.3) * 0.15;
  }
}
