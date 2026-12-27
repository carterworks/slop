import * as THREE from 'three';
import { hash2, smooth } from '../core/math';
import type { Forest, Rock } from '../world/forest';
import type { Land } from '../world/land';
import { loadModel, scannedMaterial, type Part } from './scans';

/** Where a plant may stand on a stone or a log. */
export interface Perch { x: number; y: number; z: number; n: THREE.Vector3; log: boolean }

/** Normals for instances stretched unevenly, as every stone and log here is. */
export const STRETCHED = 'vec3 s2=vec3(dot(M[0].xyz,M[0].xyz),dot(M[1].xyz,M[1].xyz),dot(M[2].xyz,M[2].xyz)); n=normalize(mat3(M)*(normal/s2));';

const COVERED = /* glsl */ `
  float h=p.y-landHeight(p.xz), rain=max(uWet,.45), dist=distance(uEye,p);
  vec4 big=texture(uNoise,p.xz*.19+p.y*vec2(.13,.09)), mid=texture(uNoise,p.xz*.83+p.y*vec2(.5,.7));
  vec4 cov=texture(uCover,landUv(p.xz)); vec3 face=normalize(vN);
  float hollow=1.-dot(albedo,vec3(.33));`;

/** Moss takes the tops and the shaded feet, thick enough to have an edge. Snow and sand keep it off. */
const mossed = (more: string, drinks: string) => /* glsl */ `
  float kept=smoothstep(185.,140.,p.y)*(1.-cov.g)*(1.-cov.r);
  float mossy=smoothstep(.34,.6,face.y*.62+(big.r-.5)*.9+(mid.g-.5)*.4+smoothstep(.5,.0,h)*.22+hollow*.12-.02+${more})*kept;
  Scan m=scan3(S_CARPET,p*.95,normalize(mix(face,vec3(0.,1.,0.),.35)));
  float thick=smoothstep(.18,.62,mossy+(m.height-.6)*.55*(1.-abs(mossy*2.-1.)));
  float rim=smoothstep(.0,.35,mossy)*(1.-thick);
  soak(albedo,rough,rain,${drinks}); albedo*=1.-rim*.55;
  vec3 green=m.albedo*mix(vec3(.62,.8,.74),vec3(1.18,1.,.62),smoothstep(.3,.75,big.g))*mix(.7,1.25,mid.b);
  albedo=mix(albedo,green,thick); n=normalize(mix(n,m.n,thick*.85));
  rough=mix(rough,mix(.9,.62,rain),thick); thin=thick*.35;
  open*=mix(1.,m.open*1.2,thick)*mix(.35,1.,smoothstep(-.05,.45,h+face.y*.25));
  albedo=mix(albedo,vec3(.72,.77,.84),smoothstep(.35,.65,n.y+big.r*.3)*max(cov.r,smoothstep(168.,195.,p.y)*(1.-cov.g)));`;

const stoneMaterial = (maps: Part['maps'], more = '0.') => scannedMaterial(maps, {
  vertex: STRETCHED,
  fragment: /* glsl */ `${COVERED}
    // The scan is a hand's width to the pixel on a great stone, so close to, finer rock is laid over it.
    Scan fine=scan3(S_ROCK,p*.8,face);
    float light=dot(albedo,vec3(.3,.59,.11));
    vec3 lichen=mix(vec3(dot(fine.albedo,vec3(.3,.59,.11))),fine.albedo,.6)*vec3(.68,.74,.78);
    albedo=lichen*clamp(light*4.6,.3,1.5); n=normalize(n+(fine.n-face)*1.1); rough=mix(.75,fine.rough,.6);
    albedo=mix(albedo,light*vec3(1.5,.8,.45),cov.g);
    open=mix(1.,fine.open,.6);
    ${mossed(more, '.5')}`,
});

const logMaterial = (maps: Part['maps']) => scannedMaterial(maps, {
  vertex: `${STRETCHED} vColor=normalize(M[0].xyz);`,
  fragment: /* glsl */ `${COVERED}
    vec3 A=normalize(vColor), S=normalize(cross(A,vec3(0.,1.,0.))), V=cross(S,A);
    Scan bark=scan3(S_PINE,vec3(dot(p,S),dot(p,A),dot(p,V))*.62,vec3(dot(face,S),dot(face,A),dot(face,V)));
    vec3 grain=S*bark.n.x+A*bark.n.y+V*bark.n.z;
    float shed=smoothstep(.45,.62,big.b+(mid.r-.5)*.3);
    albedo=mix(bark.albedo*.8,albedo*vec3(.55,.56,.58),shed); n=normalize(mix(grain,n,shed*.7)); rough=mix(bark.rough,.75,shed);
    open=mix(bark.open,1.,shed*.6);
    ${mossed('.08', '.95')}`,
});

export const fragmentMaterial = (maps: Part['maps'], band: { vertex: string; head: string; fragment: string; uniforms: Record<string, THREE.IUniform> }, tint: string, mossy: string) => scannedMaterial(maps, {
  uniforms: band.uniforms, head: band.head,
  vertex: `${STRETCHED} ${band.vertex}`,
  fragment: `${band.fragment} ${COVERED} albedo*=${tint}; ${mossed(mossy, '.8')}`,
});

const across = (g: THREE.BufferGeometry) => { g.computeBoundingBox(); return g.boundingBox!; };

/** Every LOD of a stone moved and scaled alike, so that it just fills the box from -1 to 1. */
function unitStone(part: Part) {
  const b = across(part.lods[0]);
  const c = b.getCenter(new THREE.Vector3());
  const s = b.getSize(new THREE.Vector3());
  const fit = new THREE.Matrix4().makeScale(2 / s.x, 2 / s.y, 2 / s.z).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
  for (const g of part.lods) g.applyMatrix4(fit).normalizeNormals();
  return part;
}

/** A fallen trunk along x from -1 to 1, its bends taken out so that it lies where the world says it is solid. */
function unitLog(part: Part) {
  const b = across(part.lods[0]);
  const s = b.getSize(new THREE.Vector3());
  const BINS = 14;
  const lo = Array.from({ length: BINS + 1 }, () => new THREE.Vector2(1e9, 1e9));
  const hi = Array.from({ length: BINS + 1 }, () => new THREE.Vector2(-1e9, -1e9));
  const p = part.lods[0].attributes.position;
  for (let i = 0; i < p.count; i++) {
    const q = Math.round(((p.getX(i) - b.min.x) / s.x) * BINS);
    lo[q].min(new THREE.Vector2(p.getY(i), p.getZ(i)));
    hi[q].max(new THREE.Vector2(p.getY(i), p.getZ(i)));
  }
  const size = hi.map((v, i) => Math.max(v.x - lo[i].x, v.y - lo[i].y) / 2).sort((x, y) => x - y);
  const r = size[BINS >> 1];
  for (const g of part.lods) {
    const a = g.attributes.position;
    const n = g.attributes.normal;
    for (let i = 0; i < a.count; i++) {
      const t = Math.max(0, Math.min(BINS - 0.001, ((a.getX(i) - b.min.x) / s.x) * BINS));
      const q = Math.floor(t);
      const mid = (k: 'x' | 'y') => { const at = (j: number) => (lo[j][k] + hi[j][k]) / 2; return at(q) + (at(q + 1) - at(q)) * (t - q); };
      const [y, z] = [(a.getY(i) - mid('x')) / r, (a.getZ(i) - mid('y')) / r];
      // Forks and stubs are drawn in, since a bunny would walk through whatever stood far off the trunk.
      const out = Math.hypot(y, z);
      const k = out > 1.05 ? (1.05 + (out - 1.05) * 0.4) / out : 1;
      a.setXYZ(i, ((a.getX(i) - b.min.x) / s.x) * 2 - 1, y * k, z * k);
      n.setXYZ(i, n.getX(i) * s.x * 0.5, n.getY(i) * r, n.getZ(i) * r);
    }
    g.normalizeNormals();
  }
  return part;
}

/** The top of a stone or trunk that fills the box from -1 to 1: how high it is at a place there, and which way it faces. */
function profile(g: THREE.BufferGeometry, nx: number, nz: number) {
  const top = new Float32Array(nx * nz).fill(-2);
  const p = g.attributes.position;
  const index = g.index!;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const col = (v: number) => ((v + 1) / 2) * nx - 0.5;
  const row = (v: number) => ((v + 1) / 2) * nz - 0.5;
  for (let i = 0; i < index.count; i += 3) {
    [a, b, c].forEach((v, k) => v.fromBufferAttribute(p, index.getX(i + k)));
    const [ax, az, bx, bz, cx, cz] = [col(a.x), row(a.z), col(b.x), row(b.z), col(c.x), row(c.z)];
    const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(area) < 1e-9) continue;
    for (let z = Math.max(0, Math.ceil(Math.min(az, bz, cz))); z <= Math.min(nz - 1, Math.max(az, bz, cz)); z++)
      for (let x = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); x <= Math.min(nx - 1, Math.max(ax, bx, cx)); x++) {
        const v = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / area;
        const w = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / area;
        if (v < 0 || w < 0 || v + w > 1) continue;
        top[z * nx + x] = Math.max(top[z * nx + x], a.y + (b.y - a.y) * v + (c.y - a.y) * w);
      }
  }
  /** Moves v onto the surface, writes its normal to n, and says whether there is something there to stand on. */
  return (v: THREE.Vector3, n: THREE.Vector3) => {
    const x = Math.round(Math.min(nx - 2, Math.max(1, col(v.x))));
    const z = Math.round(Math.min(nz - 2, Math.max(1, row(v.z))));
    const at = (i: number, j: number) => top[(z + j) * nx + x + i];
    v.set(((x + 0.5) / nx) * 2 - 1, at(0, 0), ((z + 0.5) / nz) * 2 - 1);
    n.set(((at(-1, 0) - at(1, 0)) * nx) / 4, 1, ((at(0, -1) - at(0, 1)) * nz) / 4);
    return Math.min(at(0, 0), at(-1, 0), at(1, 0), at(0, -1), at(0, 1)) > -1.5;
  };
}

const ROLLS = 4;
const LODS = [0, 17, 48];
const SEEN = [230, 190];

interface Kind { meshes: THREE.InstancedMesh[]; seen: number }
interface Placed { x: number; z: number; kind: Kind; m: THREE.Matrix4 }

/** The world's boulders and fallen trunks, scanned, each in the place and at the size that a bunny bumps into. */
export class Stones {
  readonly group = new THREE.Group();
  readonly perches: Perch[] = [];
  private readonly kinds: Kind[] = [];
  private readonly placed: Placed[] = [];

  static async load(land: Land, forest: Forest) {
    const [great, low, straight, forked, stump] = await Promise.all((['mossy_rocks', 'low_rocks', 'log_straight', 'log_forked', 'stump'] as const).map(loadModel));
    return new Stones(land, forest, great.map(unitStone), low.map(unitStone), [straight[0], forked[0]].map(unitLog), stump[0]);
  }

  private constructor(private readonly land: Land, forest: Forest, great: Part[], low: Part[], logs: Part[], stump: Part) {
    const add = (part: Part, m: THREE.Material, cap: number, seen: number): Kind => {
      const kind = { seen, meshes: part.lods.map((g) => {
        const mesh = new THREE.InstancedMesh(g, m, cap);
        mesh.frustumCulled = false;
        mesh.count = 0;
        this.group.add(mesh);
        return mesh;
      }) };
      this.kinds.push(kind);
      return kind;
    };
    const rocks = [great, low].map((parts) => {
      const m = stoneMaterial(parts[0].maps);
      return parts.map((part) => ({ kind: add(part, m, 120, SEEN[0]), top: profile(part.lods[0], 28, 28) }));
    });
    forest.rocks.forEach((r, i) => {
      const of = rocks[r.r > 0.95 ? 0 : 1];
      const { kind, top } = of[Math.floor(hash2(i, 3, 61) * of.length)];
      const m = this.bed(r);
      this.placed.push({ x: r.x, z: r.z, kind, m });
      if (r.r < 0.6) return;
      const n = Math.round(5 + r.r * 14);
      for (let k = 0; k < n; k++) {
        const a = k * 2.39996 + i;
        const out = Math.sqrt((k + 0.5) / n) * 0.85;
        this.stand(top, new THREE.Vector3(Math.sin(a) * out, 0, Math.cos(a) * out), m, false);
      }
    });
    const trunks = logs.map((part) => ({
      kind: add(part, logMaterial(part.maps), 200, SEEN[1]),
      tops: Array.from({ length: ROLLS }, (_, q) => profile(part.lods[0].clone().rotateX((q / ROLLS) * Math.PI * 2), 90, 11)),
    }));
    const stumps = add(stump, stoneMaterial(stump.maps, '.06'), 60, 90);
    forest.logs.forEach((l, i) => {
      const trunk = trunks[l.half / l.r < 11 ? 1 : 0];
      const roll = Math.floor(hash2(i, 1, 65) * ROLLS);
      const lie = (turn: number) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, l.yaw, l.tilt, 'YZX')).multiply(new THREE.Matrix4().makeScale(l.half, l.r, l.r).multiply(new THREE.Matrix4().makeRotationX(turn))).setPosition(l.x, l.y, l.z);
      this.placed.push({ x: l.x, z: l.z, kind: trunk.kind, m: lie((roll / ROLLS) * Math.PI * 2) });
      const dir = new THREE.Vector2(Math.cos(l.yaw), -Math.sin(l.yaw));
      const flat = lie(0);
      const n = Math.round(l.half / 0.13);
      for (let k = 0; k < n; k++) this.stand(trunk.tops[roll], new THREE.Vector3(((k + 0.5) / n) * 1.92 - 0.96, 0, (hash2(i, k, 67) - 0.5) * 1.1), flat, true);
      if (hash2(i, 5, 63) > 0.6) return;
      const [x, z, s] = [l.x - dir.x * (l.half + l.r * 0.9), l.z - dir.y * (l.half + l.r * 0.9), l.r * 2.1];
      if (!forest.spots.room(x, z)) return;
      this.placed.push({ x, z, kind: stumps, m: new THREE.Matrix4().makeRotationY(i).scale(new THREE.Vector3(s, s * 1.25, s)).setPosition(x, land.heightAt(x, z) - 0.02 * s - land.slopeAt(x, z) * 0.3 * s, z) });
    });
  }

  private bed(r: Rock) {
    const top = r.r * r.squash * 0.9;
    const foot = -r.r * (0.4 + smooth(0, 1, this.land.slopeAt(r.x, r.z)) * 0.7);
    return new THREE.Matrix4().makeRotationY(r.yaw).scale(new THREE.Vector3(r.r * 1.04, (top - foot) / 2, r.r * 1.04)).setPosition(r.x, r.y + (top + foot) / 2, r.z);
  }

  private stand(top: ReturnType<typeof profile>, v: THREE.Vector3, m: THREE.Matrix4, log: boolean) {
    const n = new THREE.Vector3();
    if (!top(v, n)) return;
    n.applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(m));
    v.applyMatrix4(m);
    if (Math.max(this.land.coverAt(v.x, v.z, 0), this.land.coverAt(v.x, v.z, 1)) > 0.25 || v.y > 165) return;
    if (n.y > 0.45 && v.y > this.land.heightAt(v.x, v.z)) this.perches.push({ x: v.x, y: v.y, z: v.z, n, log });
  }

  update(eye: THREE.Vector3) {
    for (const k of this.kinds) for (const m of k.meshes) m.count = 0;
    for (const p of this.placed) {
      const d = Math.hypot(p.x - eye.x, p.z - eye.z);
      if (d > p.kind.seen) continue;
      const lod = d < LODS[1] ? 0 : d < LODS[2] ? 1 : 2;
      const mesh = p.kind.meshes[Math.min(lod, p.kind.meshes.length - 1)];
      if (mesh.count < mesh.instanceMatrix.count) mesh.setMatrixAt(mesh.count++, p.m);
    }
    for (const k of this.kinds) for (const m of k.meshes) {
      m.instanceMatrix.clearUpdateRanges();
      m.instanceMatrix.addUpdateRange(0, m.count * 16);
      m.instanceMatrix.needsUpdate = true;
    }
  }
}
