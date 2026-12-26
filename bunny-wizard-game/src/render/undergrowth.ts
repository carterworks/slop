import * as THREE from 'three';
import { fbm, hash2, smooth } from '../core/math';
import { place } from '../world/places';
import type { Forest } from '../world/forest';
import type { Land } from '../world/land';
import { at, merge, loft } from './kit';
import { LEAF, LEAF_GLSL } from './leaves';
import { litMaterial } from './shared';
import { BARK_FRAGMENT, card } from './trees';

interface Layer {
  mesh: THREE.InstancedMesh;
  cell: number;
  reach: number;
  per: number;
  seed: number;
  /** Size of the plant at a point, or 0 for none. */
  grow: (x: number, z: number, r: number) => number;
  lean: number;
  cells: Map<string, Float32Array>;
}

const clump = (cell: number, n: number, w: number, len: number, bend: number, segs: number, tilt: number, swing: number) =>
  merge(Array.from({ length: n }, (_, i) => at(card(cell, w * (0.8 + hash2(i, n, 3) * 0.4), len * (0.75 + hash2(i, n, 4) * 0.45), bend, segs, 0.95, swing), 0, 0, 0, tilt * (0.7 + hash2(i, n, 5) * 0.6), i * 2.39996, 0)));

/** Small plants, kept only in a ring around the eye. */
export class Undergrowth {
  readonly group = new THREE.Group();
  private readonly layers: Layer[] = [];
  private readonly rocks: THREE.InstancedMesh;
  private readonly logs: THREE.InstancedMesh;
  private readonly last = new THREE.Vector3(1e9, 0, 0);
  /** Share of plants drawn: lower on slow machines. */
  density = 1;

  constructor(private readonly land: Land, private readonly forest: Forest, leafTex: THREE.Texture) {
    const wood = (x: number, z: number) => land.coverAt(x, z, 3);
    const bare = (x: number, z: number) =>
      land.coverAt(x, z, 0) > 0.35 || land.coverAt(x, z, 1) > 0.3 || land.coverAt(x, z, 2) > 0.5 || land.slopeAt(x, z) > 0.95 || Math.hypot(x, z) < 4.6;
    const drift = (x: number, z: number, s: number, seed: number) => fbm(x * s, z * s, 2, seed);
    const dryland = (x: number, z: number) => land.depthAt(x, z) < 0.06;
    const add = (g: THREE.BufferGeometry, cell: number, reach: number, per: number, lean: number, grow: Layer['grow'], extra: string | THREE.ShaderMaterial = '') => {
      const area = Math.PI * (reach + cell) ** 2;
      const cap = Math.ceil((area / (cell * cell)) * per * 1.1);
      const mesh = new THREE.InstancedMesh(g, typeof extra === 'string' ? this.material(leafTex, reach, extra) : extra, cap);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      if (reach < 40) mesh.userData.noShadow = true;
      this.layers.push({ mesh, cell, reach, per, seed: this.layers.length * 13 + 5, grow, lean, cells: new Map() });
      this.group.add(mesh);
    };
    add(clump(LEAF.fern, 10, 0.42, 1.05, 1.15, 5, 0.46, 0.16), 8, 66, 17, 0.7, (x, z, r) => {
      if (bare(x, z) || !dryland(x, z)) return 0;
      const d = smooth(-0.18, 0.12, drift(x, z, 0.05, 301)) * (0.25 + smooth(0.05, 0.35, wood(x, z)));
      return r < d ? 0.55 + hash2(x * 9, z * 9) * 0.85 : 0;
    });
    add(clump(LEAF.grass, 4, 0.85, 0.62, 0.35, 2, 0.24, 0.3), 5, 44, 30, 0.8, (x, z, r) => {
      if (bare(x, z) || !dryland(x, z)) return 0;
      const d = 1.05 - smooth(0.12, 0.5, wood(x, z)) * 0.85;
      return r < d * smooth(-0.4, 0, drift(x, z, 0.09, 303)) ? 0.5 + hash2(x * 7, z * 7) * 0.7 : 0;
    });
    add(clump(LEAF.sorrel, 5, 0.42, 0.3, 0.5, 1, 0.85, 0.05), 4, 24, 22, 1, (x, z, r) => {
      if (bare(x, z) || !dryland(x, z)) return 0;
      return r < smooth(0.1, 0.5, wood(x, z)) * smooth(-0.2, 0.15, drift(x, z, 0.12, 305)) ? 0.7 + hash2(x * 5, z * 5) * 0.8 : 0;
    });
    add(clump(LEAF.bracken, 7, 0.66, 1.25, 0.95, 4, 0.4, 0.2), 9, 60, 7, 0.6, (x, z, r) => {
      if (bare(x, z) || !dryland(x, z)) return 0;
      return r < smooth(0.02, 0.2, drift(x, z, 0.03, 307)) * (1 - smooth(0.25, 0.6, wood(x, z))) ? 0.6 + hash2(x * 5, z * 3) * 0.6 : 0;
    });
    add(clump(LEAF.flower, 3, 0.6, 0.5, 0.3, 1, 0.2, 0.2), 6, 46, 11, 0.9, (x, z, r) => {
      if (bare(x, z) || !dryland(x, z)) return 0;
      return r < smooth(0.1, 0.24, drift(x, z, 0.045, 309)) * (1 - smooth(0.3, 0.7, wood(x, z))) ? 0.7 + hash2(x * 3, z * 5) * 0.6 : 0;
    });
    add(clump(LEAF.heather, 5, 0.62, 0.52, 0.3, 1, 0.42, 0.08), 6, 58, 15, 0.9, (x, z, r) => {
      if (land.coverAt(x, z, 0) > 0.6 || land.coverAt(x, z, 1) > 0.3 || Math.hypot(x, z) < 6 || land.slopeAt(x, z) > 1.2) return 0;
      const high = smooth(66, 84, land.heightAt(x, z));
      return r < high * smooth(-0.05, 0.12, drift(x, z, 0.06, 311)) * (1 - smooth(0.4, 0.7, wood(x, z))) ? 0.7 + hash2(x * 3, z * 7) * 0.6 : 0;
    });
    add(clump(LEAF.reed, 4, 0.7, 1.5, 0.2, 2, 0.1, 0.22), 6, 74, 18, 0.2, (x, z, r) => {
      const w = land.depthAt(x, z);
      return w > -0.45 && w < 0.55 && r < smooth(-0.1, 0.14, drift(x, z, 0.07, 313)) ? 0.6 + hash2(x * 3, z * 9) * 0.6 : 0;
    });
    const dome = (x: number, z: number, r: number, h: number) => at(new THREE.SphereGeometry(1, 11, 5, 0, 6.2832, 0, 1.75).scale(r, h, r), x, 0, z);
    add(merge([dome(0, 0, 0.6, 0.4), dome(0.62, 0.2, 0.42, 0.27), dome(-0.35, 0.55, 0.46, 0.3), dome(-0.3, -0.6, 0.36, 0.2)]), 5, 40, 13, 1, (x, z, r) => {
      if (land.coverAt(x, z, 0) > 0.3 || land.coverAt(x, z, 1) > 0.2 || land.coverAt(x, z, 2) > 0.42 || land.slopeAt(x, z) > 1.3 || Math.hypot(x, z) < 6 || !dryland(x, z)) return 0;
      const d = smooth(-0.12, 0.2, drift(x, z, 0.07, 315)) * (0.35 + smooth(0, 0.3, wood(x, z)) * 0.65);
      return r < d ? 0.35 + hash2(x * 11, z * 7) ** 2 * 1.15 : 0;
    }, this.cushions(40));
    const font = place('font');
    add(clump(LEAF.bloom, 4, 0.7, 0.62, 0.3, 1, 0.3, 0.15), 6, 60, 22, 0.8, (x, z, r) => {
      const d = Math.hypot(x - font.x, z - font.z);
      return d > 2.6 && d < 130 && land.slopeAt(x, z) < 0.6 && r < 1.1 - d / 140 ? 0.6 + hash2(x * 3, z * 9) * 0.8 : 0;
    }, 'p=origin+(p-origin)*smoothstep(0.,1.,uBloomed*1.6-distance(origin.xz,vec2(1190.,10.))/140.);');

    this.rocks = this.boulders();
    this.logs = this.fallen();
    this.group.add(this.rocks, this.logs);
  }

  private material(leafTex: THREE.Texture, reach: number, extra: string) {
    const m = litMaterial({
      uniforms: { uLeaf: { value: leafTex } },
      head: LEAF_GLSL,
      side: THREE.DoubleSide,
      cutout: true,
      vertex: /* glsl */ `
        float d=distance(origin.xz,uEye.xz), k=smoothstep(${reach.toFixed(1)},${(reach * 0.74).toFixed(1)},d);
        p=origin+(p-origin)*k; ${extra}
        vMisc=vec4(floor(color.r*16.+.5),uv.y,origin.xz);
        n=normalize(mix(n,vec3(0.,1.,0.),.72));
        p=sway(p,color.b);
        // Plants lean aside for a passing bunny.
        vec3 away=p-uEye; float near=smoothstep(1.1,.2,length(away.xz))*uv.y; p.xz+=normalize(away.xz+.001)*near*.28;`,
      fragment: /* glsl */ `
        vec4 t=leaf(vUv,vMisc.x); alpha=t.a;
        float hue=hash12(vMisc.zw);
        albedo=t.rgb*t.rgb*mix(vec3(.62,.74,.68),vec3(.95,.92,.76),hue)*mix(.85,1.25,texture(uNoise,p.xz*.021).g);
        thin=.75; open=mix(.32,1.,vMisc.y); gloss=uWet*.2; n=vN;`,
    });
    m.vertexColors = true;
    (m.userData.shadow as THREE.ShaderMaterial).vertexColors = true;
    return m;
  }

  /** Real cushions, since painted ones go flat as soon as the eye comes near. */
  private cushions(reach: number) {
    return litMaterial({
      vertex: `float d=distance(origin.xz,uEye.xz); vMisc=vec4(position.y*2.2,0.,origin.xz);
        p+=n*(mossLump(p.xz*2.3+origin.xz)-.5)*.13*length(M[0].xyz); p.y-=smoothstep(${(reach * 0.7).toFixed(1)},${reach.toFixed(1)},d)*.8;`,
      fragment: `
        vec2 on=p.xz+p.y*vec2(.8,-.6);
        float lump=mossLump(on*2.1), lx=mossLump((on+vec2(.05,0.))*2.1), lz=mossLump((on+vec2(0.,.05))*2.1);
        vec4 q=texture(uNoise,on*1.9), s=mix(texture(uNoise,on.yx*4.3),texture(uNoise,on*9.7),.5*smoothstep(9.,2.,distance(uEye,p)));
        albedo=mossOf(lump*.7+vMisc.x*.35,q.b*.55+s.g*.45,texture(uNoise,vMisc.zw*.031).g)*mix(.55,1.25,s.b);
        n=normalize(n-vec3(lx-lump,0.,lz-lump)*2.6+(vec3(s.g,s.r,s.b)-.5)*.7);
        thin=.45; open=mix(.25,1.,clamp(vMisc.x,0.,1.)); gloss=uWet*.05;`,
    });
  }

  private boulders() {
    const smoothed = boulder();
    const mesh = new THREE.InstancedMesh(smoothed, litMaterial({ fragment: ROCK_FRAGMENT }), 600);
    mesh.frustumCulled = false;
    return mesh;
  }

  private fallen() {
    const trunk = loft([{ y: -1, rx: 0.86 }, { y: -0.985, rx: 1 }, { y: -0.3, rx: 1 }, { y: 0.4, rx: 0.92 }, { y: 0.985, rx: 0.8 }, { y: 1, rx: 0.68 }], 14, {
      smooth: 3, uv: [3, 1.6], shape: (a, k) => 1 + Math.sin(a * 3 + k * 9) * 0.05 + Math.sin(a * 7) * 0.03,
    });
    const caps = [-1, 1].map((s) => at(new THREE.CircleGeometry(s < 0 ? 0.87 : 0.69, 14), 0, s, 0, (-s * Math.PI) / 2, 0, 0));
    const g = merge([trunk, ...caps]);
    g.rotateZ(-Math.PI / 2);
    const m = litMaterial({ fragment: BARK_FRAGMENT.replace('n.y*.55', 'n.y*1.05') });
    m.vertexColors = true;
    const mesh = new THREE.InstancedMesh(g, m, 260);
    mesh.frustumCulled = false;
    return mesh;
  }

  update(eye: THREE.Vector3) {
    if (this.last.distanceToSquared(eye) < 6) return;
    this.last.copy(eye);
    for (const l of this.layers) this.fill(l, eye);
    const m = new THREE.Matrix4();
    let n = 0;
    for (const r of this.forest.rocks) {
      if (n >= 600 || Math.hypot(r.x - eye.x, r.z - eye.z) > 230) continue;
      m.makeRotationY(r.yaw).scale(new THREE.Vector3(r.r, r.r * r.squash, r.r * 0.9)).setPosition(r.x, r.y, r.z);
      this.rocks.setMatrixAt(n++, m);
    }
    this.rocks.count = n;
    this.rocks.instanceMatrix.needsUpdate = true;
    n = 0;
    for (const l of this.forest.logs) {
      if (n >= 260 || Math.hypot(l.x - eye.x, l.z - eye.z) > 170) continue;
      m.makeRotationFromEuler(new THREE.Euler(0, l.yaw, l.tilt, 'YZX')).scale(new THREE.Vector3(l.half, l.r, l.r)).setPosition(l.x, l.y, l.z);
      this.logs.setMatrixAt(n++, m);
    }
    this.logs.count = n;
    this.logs.instanceMatrix.needsUpdate = true;
  }

  private fill(l: Layer, eye: THREE.Vector3) {
    const out = l.mesh.instanceMatrix.array as Float32Array;
    // From high up nothing this small can be seen.
    const high = eye.y - this.land.heightAt(eye.x, eye.z);
    let n = 0;
    if (high < l.reach) {
      const ci = Math.floor(eye.x / l.cell);
      const cj = Math.floor(eye.z / l.cell);
      const span = Math.ceil(l.reach / l.cell);
      for (let j = cj - span; j <= cj + span; j++)
        for (let i = ci - span; i <= ci + span; i++) {
          if (Math.hypot((i + 0.5) * l.cell - eye.x, (j + 0.5) * l.cell - eye.z) > l.reach + l.cell * 0.7) continue;
          const key = `${i},${j}`;
          let got = l.cells.get(key);
          if (!got) l.cells.set(key, (got = this.sow(l, i, j)));
          const take = Math.min(Math.ceil((got.length / 16) * this.density) * 16, out.length - n);
          out.set(take < got.length ? got.subarray(0, take) : got, n);
          n += take;
        }
      if (l.cells.size > 1400) l.cells.clear();
    }
    l.mesh.count = n / 16;
    l.mesh.instanceMatrix.clearUpdateRanges();
    l.mesh.instanceMatrix.addUpdateRange(0, n);
    l.mesh.instanceMatrix.needsUpdate = true;
  }

  private sow(l: Layer, i: number, j: number): Float32Array {
    const out: number[] = [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const tilt = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const n = new THREE.Vector3();
    for (let k = 0; k < l.per; k++) {
      const x = (i + hash2(i * 31 + k, j, l.seed)) * l.cell;
      const z = (j + hash2(i, j * 31 + k, l.seed + 1)) * l.cell;
      const size = l.grow(x, z, hash2(i * 17 + k, j * 13, l.seed + 2));
      if (!size) continue;
      const e = 0.6;
      n.set(this.land.heightAt(x - e, z) - this.land.heightAt(x + e, z), 2 * e, this.land.heightAt(x, z - e) - this.land.heightAt(x, z + e)).normalize();
      tilt.setFromUnitVectors(up, n.lerp(up, 1 - l.lean).normalize());
      q.setFromAxisAngle(up, hash2(i + k * 7, j - k, l.seed + 3) * 6.283).premultiply(tilt);
      m.compose(new THREE.Vector3(x, this.land.heightAt(x, z) - 0.03, z), q, new THREE.Vector3(size, size, size));
      out.push(...m.elements);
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

