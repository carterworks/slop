import * as THREE from 'three';
import { fbm, hash2, smooth } from '../core/math';
import { place } from '../world/places';
import { TREE_SIZE, type Forest } from '../world/forest';
import type { Land } from '../world/land';
import { at, merge } from './kit';
import * as plants from './plants';
import type { Detail } from './plants';
import { loadModel, type Part } from './scans';
import { litMaterial } from './shared';
import { fragmentMaterial, Stones, type Perch } from './stones';

/** One level of detail of a layer: what is drawn between two distances. */
interface Band { meshes: THREE.InstancedMesh[]; from: number; to: number; every: number }

/** Milliseconds a frame for keeping up with the eye. */
const BUDGET = 1.2;
/** How far the eye goes, in metres, before a layer wants filling again, and how far before it must be. */
const STRIDE = 1.4;
const SLACK = 3;

interface Layer {
  bands: Band[];
  cell: number;
  reach: number;
  per: number;
  seed: number;
  /** Size of the plant at a point, or 0 for none. `edge` is how far it is to the nearest trunk, stone or log. */
  grow: (x: number, z: number, r: number, edge: number) => number;
  /** The same for a place on top of a stone or a log. */
  perch?: (p: Perch, r: number) => number;
  lean: number;
  sunk: number;
  tall: boolean;
  cells: Map<string, Float32Array>;
  /** Where the eye was when it was last filled. */
  at: THREE.Vector3;
}

interface Sowing {
  cell: number;
  /** Plants tried in each cell. */
  per: number;
  lean: number;
  sunk?: number;
  /** Too tall to let stand where a trial or a find must be seen. */
  tall?: boolean;
  grow: Layer['grow'];
  perch?: Layer['perch'];
  /** Where each level of detail ends, in metres. The last is where the layer thins out to nothing. */
  ends: number[];
  /** Plants stand exactly where those of another layer with the same seed, cell and rule do. */
  seed?: number;
  /** The last band draws only one plant in so many, for shapes made wide enough to stand for the rest. */
  thinned?: number;
  /** Casts shadows out to the end of this many bands. */
  shadows?: number;
}

type Shapes = (band: number, uniforms: Record<string, THREE.IUniform>) => { shapes: THREE.BufferGeometry[]; material: THREE.ShaderMaterial };

const BLEND = 0.16;

/**
 * Each band dissolves into the next one, dot by dot, over the same stretch of ground, so nothing pops. At the far end
 * plants sink away one at a time, each at its own distance.
 */
const BAND_HEAD = 'uniform vec4 uBand; uniform float uLast;';
const BAND_VERTEX = /* glsl */ `
  float gap=distance(origin.xz,uEye.xz), luck=hash12(origin.xz*7.13);
  float come=smoothstep(uBand.x,uBand.y,gap), go=1.-smoothstep(uBand.z,uBand.w,gap*mix(1.,.72+.5*luck,uLast));
  float held=step(.001,come)*step(.001,go)*mix(1.,go,uLast);
  p=origin+(p-origin)*held; vMisc=vec4(come,mix(go,1.,uLast),0.,0.);`;
const BAND_FRAGMENT = 'float dot_=ign(gl_FragCoord.xy); if(dot_>=vMisc.y||dot_<1.-vMisc.x) discard;';

/** What lives on the forest floor: small plants, moss and fallen things in a ring around the eye, and the stones. */
export class Undergrowth {
  readonly group = new THREE.Group();
  private readonly layers: Layer[] = [];
  private readonly last = new THREE.Vector3(1e9, 0, 0);
  private ahead = 0;
  private readonly solid = new Map<string, { x: number; z: number; r: number }[]>();
  private readonly finds = new Map<string, { x: number; z: number }[]>();
  private readonly perches = new Map<string, Perch[]>();
  /** Share of plants drawn: lower on slow machines. */
  density = 1;

  /** `lush`: how many times as thick, and how much further out, where the GPU leaves out what is not in view. */
  static async load(land: Land, forest: Forest, lush = { thick: 1, far: 1 }) {
    const [sheet, stones, low, branches, bark] = await Promise.all([plants.plantSheet(), Stones.load(land, forest), loadModel('low_rocks'), loadModel('branches'), loadModel('bark_bits')]);
    return new Undergrowth(land, forest, lush, sheet, stones, low, branches, bark);
  }

  private constructor(private readonly land: Land, private readonly forest: Forest, private readonly lush: { thick: number; far: number }, sheet: THREE.Texture, private readonly stones: Stones, low: Part[], branches: Part[], bark: Part[]) {
    this.group.add(stones.group);
    this.remember();
    const wood = (x: number, z: number) => land.coverAt(x, z, 3);
    const bare = (x: number, z: number) =>
      land.coverAt(x, z, 0) > 0.35 || land.coverAt(x, z, 1) > 0.3 || land.coverAt(x, z, 2) > 0.5 || land.slopeAt(x, z) > 0.95 || Math.hypot(x, z) < 4.6 || land.depthAt(x, z) > 0.06;
    const drift = (x: number, z: number, s: number, seed: number) => fbm(x * s, z * s, 2, seed);
    const by = (edge: number, reach: number) => Math.exp(-Math.max(0, edge) / reach);
    const size = (x: number, z: number, from: number, more: number) => from + hash2(x * 9.1, z * 9.7) * more;

    const planted = (shape: (d: Detail, v: number) => THREE.BufferGeometry, details: Detail[], variants = 2, extra = ''): Shapes => (band, uniforms) => ({
      shapes: Array.from({ length: details[band] === 'near' ? variants : 1 }, (_, v) => shape(details[band], v)),
      material: this.leaves(sheet, uniforms, extra),
    });
    const scanned = (parts: Part[], tint: string, mossy: string): Shapes => (band, uniforms) => ({
      shapes: parts.map((p) => p.lods[Math.min(band + 1, p.lods.length - 1)]),
      material: fragmentMaterial(parts[0].maps, { head: BAND_HEAD, vertex: BAND_VERTEX, fragment: BAND_FRAGMENT, uniforms }, tint, mossy),
    });

    this.add(planted(plants.fern, ['near', 'mid', 'far']), {
      tall: true, cell: 8, per: 46, lean: 0.5, ends: [13, 32, 68], shadows: 1,
      grow: (x, z, r, edge) => {
        if (edge < 0.05 || bare(x, z)) return 0;
        const shade = 0.25 + smooth(0.05, 0.35, wood(x, z)) * 0.75;
        const d = smooth(-0.12, 0.25, drift(x, z, 0.06, 301)) * 0.5 + by(edge, 1.1) * smooth(-0.4, 0.1, drift(x, z, 0.09, 302)) * 1.1;
        return r < d * shade ? size(x, z, 0.5, 0.75) * (0.8 + by(edge, 2) * 0.3) : 0;
      },
      perch: (p, r) => (r < (p.log ? 0.09 : 0.05) ? size(p.x, p.z, 0.28, 0.3) : 0),
    });
    this.add(planted(plants.hardFern, ['near', 'far']), {
      cell: 5, per: 22, lean: 0.8, ends: [10, 30],
      grow: (x, z, r, edge) => (edge < 0.02 || bare(x, z) ? 0 : r < by(edge, 0.7) * smooth(-0.3, 0.15, drift(x, z, 0.13, 321)) * 0.9 ? size(x, z, 0.45, 0.6) : 0),
      perch: (p, r) => (r > 0.86 ? size(p.x, p.z, 0.3, 0.35) : 0),
    });
    this.add(planted(plants.bracken, ['near', 'mid', 'far']), {
      tall: true, cell: 9, per: 30, lean: 0.4, ends: [13, 30, 62], shadows: 1,
      grow: (x, z, r, edge) => (edge < 0.1 || bare(x, z) ? 0 : r < smooth(0.1, 0.32, drift(x, z, 0.035, 307)) * (1 - smooth(0.25, 0.6, wood(x, z))) * 0.75 ? size(x, z, 0.45, 0.65) : 0),
    });
    this.add(planted(plants.grass, ['near', 'mid', 'far'], 3), {
      cell: 4, per: 92, lean: 0.8, ends: [10, 24, 44], thinned: 2,
      grow: (x, z, r, edge) => {
        if (edge < 0 || bare(x, z)) return 0;
        const open = 1 - smooth(0.1, 0.45, wood(x, z));
        const d = open * 0.95 * smooth(-0.3, 0.06, drift(x, z, 0.11, 303)) + smooth(0.12, 0.34, drift(x, z, 0.16, 304)) * 0.3 + by(edge, 0.35) * 0.35;
        return r < d ? size(x, z, 0.4, 0.75) * (0.75 + open * 0.4) : 0;
      },
    });
    this.add(planted(plants.sorrel, ['near', 'mid']), {
      cell: 4, per: 34, lean: 1, sunk: 0.015, ends: [9, 24],
      grow: (x, z, r, edge) => (edge < 0 || bare(x, z) ? 0 : r < smooth(0.08, 0.4, wood(x, z)) * (smooth(0.02, 0.25, drift(x, z, 0.14, 305)) * 0.8 + by(edge, 0.5) * 0.4) ? size(x, z, 0.7, 0.7) : 0),
      perch: (p, r) => (p.log && r > 0.3 && r < 0.42 ? size(p.x, p.z, 0.4, 0.4) : 0),
    });
    this.add(planted(plants.celandine, ['near', 'mid']), {
      cell: 6, per: 60, lean: 1, sunk: 0.015, ends: [9, 30],
      grow: (x, z, r, edge) => (edge < 0 || bare(x, z) ? 0 : r < smooth(0.16, 0.34, drift(x, z, 0.06, 309)) * (1 - smooth(0.3, 0.7, wood(x, z))) * 0.35 ? size(x, z, 0.7, 0.7) : 0),
    });
    this.add(planted(plants.nettle, ['near', 'mid']), {
      tall: true, cell: 8, per: 30, lean: 0.2, ends: [14, 40],
      grow: (x, z, r, edge) => (edge < 0.05 || bare(x, z) ? 0 : r < smooth(0.27, 0.42, drift(x, z, 0.05, 325)) * 0.7 ? size(x, z, 0.6, 0.5) : 0),
    });
    this.add(planted(plants.heather, ['near', 'mid', 'far']), {
      cell: 6, per: 46, lean: 0.9, sunk: 0.05, ends: [13, 30, 60],
      grow: (x, z, r, edge) => {
        if (edge < 0 || land.coverAt(x, z, 0) > 0.6 || land.coverAt(x, z, 1) > 0.3 || land.coverAt(x, z, 2) > 0.62 || Math.hypot(x, z) < 6 || land.slopeAt(x, z) > 1.2) return 0;
        const high = smooth(66, 84, land.heightAt(x, z));
        return r < high * (smooth(0.02, 0.22, drift(x, z, 0.09, 311)) * 0.9 + by(edge, 0.6) * 0.3) * (1 - smooth(0.4, 0.7, wood(x, z))) ? size(x, z, 0.65, 0.7) : 0;
      },
    });
    this.add(planted(plants.reed, ['near', 'mid', 'far']), {
      cell: 6, per: 30, lean: 0.1, ends: [16, 38, 76],
      grow: (x, z, r) => {
        const w = land.depthAt(x, z);
        return w > -0.45 && w < 0.55 && r < smooth(0, 0.22, drift(x, z, 0.09, 313)) ? size(x, z, 0.55, 0.55) : 0;
      },
    });
    const font = place('font');
    this.add(planted(plants.blossom, ['near', 'mid'], 2, 'p=origin+(p-origin)*smoothstep(0.,1.,uBloomed*1.6-distance(origin.xz,vec2(1190.,10.))/140.);'), {
      cell: 6, per: 30, lean: 0.8, ends: [18, 60],
      grow: (x, z, r) => {
        const d = Math.hypot(x - font.x, z - font.z);
        return d > 2.6 && d < 130 && land.slopeAt(x, z) < 0.6 && r < 1.1 - d / 140 ? size(x, z, 0.8, 0.8) : 0;
      },
    });

    const mossy = (x: number, z: number, r: number, edge: number) => {
      if (land.coverAt(x, z, 0) > 0.3 || land.coverAt(x, z, 1) > 0.2 || land.coverAt(x, z, 2) > 0.42 || land.slopeAt(x, z) > 1.3 || Math.hypot(x, z) < 6 || land.depthAt(x, z) > 0.03) return 0;
      const d = smooth(0.05, 0.35, drift(x, z, 0.09, 315)) * (0.2 + smooth(0, 0.3, wood(x, z)) * 0.5) + by(edge, 0.5) * 0.55;
      return r < d ? 0.45 + hash2(x * 11, z * 7) ** 2 * 1.05 : 0;
    };
    const mound = (fine: number) => merge(plants.MOUNDS.map(([x, z, r, h]) => at(new THREE.SphereGeometry(1, 7 * fine, 3 * fine, 0, 6.2832, 0, 1.7).scale(r, h, r), x, 0, z)));
    const cushion = { seed: 900, tall: true, cell: 5, per: 20, lean: 1, sunk: 0.05, grow: mossy };
    this.add((band, uniforms) => ({ shapes: [mound(band ? 1 : 2)], material: this.cushions(uniforms) }), { ...cushion, ends: [14, 42] });
    this.add(planted(plants.pelt, ['near'], 1), { ...cushion, ends: [7] });
    this.add(planted(plants.sprigs, ['near']), { cell: 4, per: 0, lean: 1, ends: [9], grow: () => 0, perch: (p, r) => (r < 0.8 ? size(p.x, p.z, 0.7, 0.6) : 0) });
    this.add(scanned(low, 'vec3(.5,.55,.6)', '-.05'), {
      cell: 6, per: 26, lean: 0.9, sunk: 0.03, ends: [12, 40],
      grow: (x, z, r, edge) => {
        if (Math.hypot(x, z) < 8 || land.coverAt(x, z, 0) > 0.5) return 0;
        const d = land.depthAt(x, z);
        const bank = land.riverDistance(x, z) < 11 && d < 0.5 ? 0.35 : 0;
        return r < bank + smooth(0.12, 0.3, drift(x, z, 0.12, 331)) * 0.2 + by(edge, 0.8) * 0.12 ? 0.05 + hash2(x * 5, z * 3) ** 3 * 0.24 : 0;
      },
    });
    const littered = (x: number, z: number) => (bare(x, z) ? 0 : smooth(0.05, 0.4, wood(x, z)));
    this.add(scanned(branches, 'vec3(.5,.47,.45)', '-.16'), {
      tall: true, cell: 7, per: 16, lean: 1, sunk: 0, ends: [11, 34],
      grow: (x, z, r, edge) => (edge < 0.1 ? 0 : r < littered(x, z) * (0.12 + by(edge, 1.8) * 0.35) ? size(x, z, 0.8, 1.2) : 0),
    });
    this.add(scanned(bark, 'vec3(.55,.5,.46)', '-.1'), {
      cell: 5, per: 18, lean: 1, sunk: 0.05, ends: [16],
      grow: (x, z, r, edge) => (edge < 0 ? 0 : r < littered(x, z) * (0.06 + by(edge, 0.7) * 0.5) ? size(x, z, 0.35, 0.7) : 0),
    });
  }

  private add(make: Shapes, plain: Sowing) {
    const { thick, far } = this.lush;
    const o = { ...plain, per: Math.round(plain.per * thick), ends: plain.ends.map((e, i, all) => (i && i === all.length - 1 ? e * far : e)) };
    const reach = o.ends[o.ends.length - 1];
    const seed = o.seed ?? this.layers.length * 13 + 5;
    const bands = o.ends.map((to, i): Band => {
      const from = i ? o.ends[i - 1] : 0;
      const last = i === o.ends.length - 1;
      const { shapes, material } = make(i, {
        uBand: { value: new THREE.Vector4(i ? from * (1 - BLEND) : -2, i ? from : -1, to * (last ? 0.78 : 1 - BLEND), to) },
        uLast: { value: last ? 1 : 0 },
      });
      const cap = Math.min(40000, Math.ceil(((Math.PI * (to + o.cell) ** 2) / (o.cell * o.cell)) * o.per / shapes.length) + 400);
      const meshes = shapes.map((g) => {
        const mesh = new THREE.InstancedMesh(g, material, cap);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false;
        mesh.count = 0;
        if (i >= (o.shadows ?? 0)) mesh.userData.noShadow = true;
        this.group.add(mesh);
        return mesh;
      });
      return { meshes, from: i ? from * (1 - BLEND) : 0, to, every: last ? (o.thinned ?? 1) : 1 };
    });
    this.layers.push({ bands, cell: o.cell, reach, per: o.per, seed, grow: o.grow, perch: o.perch, lean: o.lean, sunk: o.sunk ?? 0.03, tall: o.tall ?? false, cells: new Map(), at: new THREE.Vector3(1e9, 0, 0) });
  }

  private leaves(sheet: THREE.Texture, uniforms: Record<string, THREE.IUniform>, extra: string) {
    const m = litMaterial({
      uniforms: { uSheet: { value: sheet }, ...uniforms },
      head: `uniform sampler2D uSheet; ${BAND_HEAD}`,
      side: THREE.DoubleSide,
      cutout: true,
      vertex: /* glsl */ `
        ${BAND_VERTEX} ${extra}
        float tall=p.y-origin.y; vColor=vec3(color.r,color.g,luck);
        p=sway(p,color.b);
        // Plants lean aside for a passing bunny.
        vec3 away=p-uEye; p.xz+=normalize(away.xz+.001)*smoothstep(1.1,.2,length(away.xz))*clamp(tall,0.,1.)*.4;`,
      fragment: /* glsl */ `
        ${BAND_FRAGMENT}
        vec4 t=texture(uSheet,vUv); vec2 px=fwidth(vUv)*2048.;
        // Seen small, thin leaves average away to nothing unless they are fattened.
        alpha=t.a*(1.+.22*clamp(log2(max(max(px.x,px.y),1.)),0.,4.));
        float where=texture(uNoise,p.xz*.021).g, warm=clamp(vColor.z*.45+where*.9-.2,0.,1.);
        albedo=t.rgb*mix(vec3(.6,.78,.78),vec3(1.12,1.,.7),warm)*mix(.95,1.55,vColor.x)*mix(.45,1.,vColor.y);
        thin=.8*vColor.y; open=vColor.y; rough=mix(.8,.62,uWet);
        // Light comes through a leaf, so both its faces are lit as the upper one.
        n=normalize(vN); n=normalize(n*(n.y<0.?-1.:1.)+vec3(0.,.6,0.));
        // Ribs and leaflets catch the light where the scan is bright.
        vec3 wide=dFdx(p), high=dFdy(p); float lum=dot(t.rgb,vec3(.4,.6,.1));
        n=normalize(n-(normalize(wide+1e-5)*dFdx(lum)+normalize(high+1e-5)*dFdy(lum))*smoothstep(7.,2.,distance(uEye,p))*5.);`,
    });
    for (const one of [m, m.userData.shadow as THREE.ShaderMaterial]) one.vertexColors = true;
    return m;
  }

  private cushions(uniforms: Record<string, THREE.IUniform>) {
    return litMaterial({
      uniforms,
      head: BAND_HEAD,
      vertex: `vec3 s2=vec3(dot(M[0].xyz,M[0].xyz),dot(M[1].xyz,M[1].xyz),dot(M[2].xyz,M[2].xyz)); float up=position.y;
        p+=n*(mossLump(p.xz*2.3+origin.xz)-.5)*.13*sqrt(s2.x)*smoothstep(.0,.1,up); ${BAND_VERTEX} vColor=vec3(up*5.,luck,0.);`,
      fragment: `
        ${BAND_FRAGMENT}
        // The foot frays into the ground instead of ending in a line.
        if(dot_>smoothstep(-.015,.045,p.y-landHeight(p.xz)+(mossLump(p.xz*9.)-.5)*.05)) discard;
        vec2 on=p.xz+p.y*vec2(.8,-.6);
        float lump=mossLump(on*3.1), lx=mossLump((on+vec2(.04,0.))*3.1), lz=mossLump((on+vec2(0.,.04))*3.1);
        Scan m=scanOn(scan(S_CARPET,on*1.05),n); vec4 big=texture(uNoise,p.xz*.09);
        albedo=m.albedo*mix(vec3(.42,.82,.5),vec3(.8,1.05,.5),smoothstep(.3,.75,big.g*.7+vColor.y*.3))*mix(.55,1.15,lump);
        n=normalize(m.n-vec3(lx-lump,0.,lz-lump)*2.2);
        thin=.4; rough=mix(.9,.64,uWet); open=m.open*1.15*mix(.35,1.,clamp(vColor.x,0.,1.));`,
    });
  }

  /** Files away everything solid, and every place on it where something could grow, by where it is. */
  private remember() {
    const put = <T,>(map: Map<string, T[]>, x: number, z: number, one: T) => {
      const key = `${Math.floor(x / 8)},${Math.floor(z / 8)}`;
      const got = map.get(key);
      if (got) got.push(one);
      else map.set(key, [one]);
    };
    for (const r of this.forest.rocks) put(this.solid, r.x, r.z, { x: r.x, z: r.z, r: r.r });
    for (const l of this.forest.logs) for (let d = -l.half; d <= l.half; d += l.r) {
      const [x, z] = [l.x + Math.cos(l.yaw) * d, l.z - Math.sin(l.yaw) * d];
      put(this.solid, x, z, { x, z, r: l.r });
    }
    for (const s of this.forest.spots.list) for (const x of [-8, 0, 8]) for (const z of [-8, 0, 8]) {
      const key = `${Math.floor((s.x + x) / 8)},${Math.floor((s.z + z) / 8)}`;
      this.finds.set(key, [...(this.finds.get(key) ?? []), s]);
    }
    for (const p of this.stones.perches) put(this.perches, p.x, p.z, p);
  }

  /** Every trunk, stone and log that something in a cell might grow beside: x, z and radius, one after another. */
  private beside(x: number, z: number, cell: number) {
    const out: number[] = [];
    const reach = cell / 2 + 6;
    this.forest.near(x, z, reach, (t) => { if (Math.abs(t.x - x) < reach + 3 && Math.abs(t.z - z) < reach + 3) out.push(t.x, t.z, TREE_SIZE[t.kind].trunk * t.scale * 1.25); });
    for (let b = Math.floor((z - reach) / 8); b <= Math.floor((z + reach) / 8); b++) for (let a = Math.floor((x - reach) / 8); a <= Math.floor((x + reach) / 8); a++)
      for (const s of this.solid.get(`${a},${b}`) ?? []) out.push(s.x, s.z, s.r);
    return out;
  }

  update(eye: THREE.Vector3) {
    const until = performance.now() + BUDGET;
    const late = this.layers.map((l) => ({ l, by: Math.hypot(l.at.x - eye.x, l.at.y - eye.y, l.at.z - eye.z) })).filter((q) => q.by > STRIDE).sort((a, b) => b.by - a.by);
    for (const { l, by } of late) {
      // Those that would show a gap cannot wait. The rest take their turns.
      if (by < SLACK && performance.now() > until) return;
      this.fill(l, eye);
    }
    if (performance.now() < until && Math.hypot(this.last.x - eye.x, this.last.z - eye.z) > 4) {
      this.last.copy(eye);
      this.stones.update(eye);
    }
    // Whatever time is left goes into the ground that he will come to next.
    for (let tries = 0; tries < 60 && performance.now() < until; tries++) {
      this.ahead = (this.ahead + 1) % (this.layers.length * 64);
      const l = this.layers[this.ahead % this.layers.length];
      const a = (Math.floor(this.ahead / this.layers.length) / 64) * Math.PI * 2;
      const i = Math.floor((eye.x + Math.cos(a) * (l.reach + l.cell * 1.6)) / l.cell);
      const j = Math.floor((eye.z + Math.sin(a) * (l.reach + l.cell * 1.6)) / l.cell);
      if (!l.cells.has(`${i},${j}`)) l.cells.set(`${i},${j}`, this.sow(l, i, j));
    }
  }

  private fill(l: Layer, eye: THREE.Vector3) {
    l.at.copy(eye);
    const counts = l.bands.map((b) => b.meshes.map(() => 0));
    // From high up nothing this small can be seen.
    if (eye.y - this.land.heightAt(eye.x, eye.z) < l.reach) {
      const ci = Math.floor(eye.x / l.cell);
      const cj = Math.floor(eye.z / l.cell);
      const span = Math.ceil(l.reach / l.cell);
      for (let j = cj - span; j <= cj + span; j++) for (let i = ci - span; i <= ci + span; i++) {
        const away = Math.hypot((i + 0.5) * l.cell - eye.x, (j + 0.5) * l.cell - eye.z);
        const half = l.cell * 0.71;
        if (away > l.reach + half) continue;
        const key = `${i},${j}`;
        let got = l.cells.get(key);
        if (!got) l.cells.set(key, (got = this.sow(l, i, j)));
        const take = Math.ceil((got.length / 16) * this.density);
        for (let q = 0; q < l.bands.length; q++) {
          const { from, to, every, meshes } = l.bands[q];
          if (away + half < from - SLACK || away - half > to + SLACK) continue;
          // A cell that lies wholly inside a band needs none of its plants measured.
          const whole = away - half >= from - SLACK && away + half <= to + SLACK;
          for (let k = 0; k < take; k += every) {
            if (!whole) {
              const d = Math.hypot(got[k * 16 + 12] - eye.x, got[k * 16 + 14] - eye.z);
              if (d < from - SLACK || d > to + SLACK) continue;
            }
            const v = k % meshes.length;
            const { instanceMatrix } = meshes[v];
            if (counts[q][v] >= instanceMatrix.count) continue;
            const at = counts[q][v]++ * 16;
            const { array } = instanceMatrix;
            for (let e = 0; e < 16; e++) array[at + e] = got[k * 16 + e];
          }
        }
      }
      if (l.cells.size > 2400) for (const key of l.cells.keys()) {
        const [i, j] = key.split(',').map(Number);
        if (Math.hypot(i - ci, j - cj) > span * 2) l.cells.delete(key);
      }
    }
    l.bands.forEach((b, q) => b.meshes.forEach((mesh, v) => {
      mesh.count = counts[q][v];
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16);
      mesh.instanceMatrix.needsUpdate = true;
    }));
  }

  private sow(l: Layer, i: number, j: number): Float32Array {
    const out: number[] = [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const tilt = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const n = new THREE.Vector3();
    const plant = (x: number, y: number, z: number, size: number, turn: number) => {
      q.setFromAxisAngle(up, turn * 6.283).premultiply(tilt);
      m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(size, size, size));
      out.push(...m.elements);
    };
    const near = this.beside((i + 0.5) * l.cell, (j + 0.5) * l.cell, l.cell);
    const edge = (x: number, z: number) => {
      let best = 6;
      for (let q = 0; q < near.length; q += 3) best = Math.min(best, Math.sqrt((near[q] - x) ** 2 + (near[q + 1] - z) ** 2) - near[q + 2]);
      return best;
    };
    for (let k = 0; k < l.per; k++) {
      const x = (i + hash2(i * 31 + k, j, l.seed)) * l.cell;
      const z = (j + hash2(i, j * 31 + k, l.seed + 1)) * l.cell;
      if (l.tall && (this.finds.get(`${Math.floor(x / 8)},${Math.floor(z / 8)}`) ?? []).some((s) => Math.hypot(s.x - x, s.z - z) < 4 + hash2(k, i, 11))) continue;
      const size = l.grow(x, z, hash2(i * 17 + k, j * 13, l.seed + 2), edge(x, z));
      if (!size) continue;
      const e = 0.6;
      n.set(this.land.heightAt(x - e, z) - this.land.heightAt(x + e, z), 2 * e, this.land.heightAt(x, z - e) - this.land.heightAt(x, z + e)).normalize();
      tilt.setFromUnitVectors(up, n.lerp(up, 1 - l.lean).normalize());
      plant(x, this.land.heightAt(x, z) - l.sunk * size, z, size, hash2(i + k * 7, j - k, l.seed + 3));
    }
    if (l.perch) {
      const from = (c: number) => Math.floor((c * l.cell) / 8);
      for (let b = from(j); b <= from(j + 1); b++) for (let a = from(i); a <= from(i + 1); a++) for (const p of this.perches.get(`${a},${b}`) ?? []) {
        if (Math.floor(p.x / l.cell) !== i || Math.floor(p.z / l.cell) !== j) continue;
        const size = l.perch(p, hash2(Math.round(p.x * 50), Math.round(p.z * 50), l.seed + 4));
        if (!size) continue;
        tilt.setFromUnitVectors(up, n.copy(p.n).lerp(up, 1 - l.lean).normalize());
        plant(p.x, p.y - l.sunk * size, p.z, size, hash2(Math.round(p.x * 50), Math.round(p.z * 50), 9));
      }
    }
    return new Float32Array(out);
  }
}

/** One lumpy stone, a metre or so in radius. */
export function boulder(rough = 1, detail = 4) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const lump = fbm(v.x * 1.1 + 9, v.y * 1.1 + v.z * 1.3, 3, 401) * 0.55 + Math.abs(fbm(v.z * 2.3, v.x * 2.1 + v.y, 2, 403)) * 0.3;
    v.multiplyScalar(1 + (lump - 0.08) * rough);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return weld(g);
}

/** Gives touching corners one shared normal, so a lump reads as one stone. */
export function weld(g: THREE.BufferGeometry) {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const sum = new Map<string, THREE.Vector3>();
  const key = (i: number) => `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
  for (let i = 0; i < p.count; i++) {
    const v = sum.get(key(i)) ?? new THREE.Vector3();
    sum.set(key(i), v.add(new THREE.Vector3(n.getX(i), n.getY(i), n.getZ(i))));
  }
  for (let i = 0; i < p.count; i++) {
    const v = sum.get(key(i))!.clone().normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}

/** Weathered stone with moss on top; `vColor` tints it. */
export const ROCK_FRAGMENT = /* glsl */ `
  vec3 w=pow(abs(n),vec3(4.)); w/=w.x+w.y+w.z;
  vec4 r4=texture(uNoise,p.zy*.23)*w.x+texture(uNoise,p.xy*.23)*w.z+texture(uNoise,p.xz*.23)*w.y;
  vec4 r5=texture(uNoise,p.zy*.9)*w.x+texture(uNoise,p.xy*.9)*w.z+texture(uNoise,p.xz*.9)*w.y;
  vec3 stone=mix(vec3(.04,.046,.054),vec3(.2,.21,.22),r4.g*.55+r5.b*.45)*vColor;
  stone=mix(stone,vec3(.27,.3,.28)*vColor,smoothstep(.62,.7,r5.r)*.45);
  float mossy=smoothstep(.36,.62,n.y*.55+r4.r*.45+r5.g*.12)*smoothstep(190.,130.,p.y)*(1.-texture(uCover,landUv(p.xz)).g);
  albedo=mix(stone,mossOf(1.-r4.a,r5.b*.9,r4.b),mossy);
  albedo=mix(albedo,vec3(.72,.77,.84),smoothstep(.35,.65,n.y+r4.r*.3)*smoothstep(168.,195.,p.y));
  n=normalize(n+(vec3(r5.g,r5.r,r5.b)-.5)*.5);
  open=mix(.65,1.,r5.g)*smoothstep(-.5,.7,p.y-landHeight(p.xz)+.5); thin=mossy*.35; gloss=uWet*mix(.26,.07,mossy);
`;

