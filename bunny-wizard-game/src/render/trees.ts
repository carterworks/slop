import * as THREE from 'three';
import { rng } from '../core/math';
import { TREE_SIZE, type Forest, type Tree } from '../world/forest';
import { at, loft, merge, tube } from './kit';
import { LEAF, LEAF_GLSL } from './leaves';
import { litMaterial } from './shared';

const NEAR = 52;
const MID = 175;
const CAP_NEAR = 420;
const CAP_MID = 3200;

/**
 * A bent leafy card. The sheet cell travels in the colour's red, the ambient light that reaches
 * it in green and how far it swings in blue.
 */
export function card(cell: number, w: number, len: number, bend: number, segs: number, light: number, swing: number, cross = false): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const index: number[] = [];
  for (const turn of cross ? [0, 1] : [0]) {
    const base = pos.length / 3;
    for (let i = 0; i <= segs; i++) {
      const k = i / segs;
      const y = Math.sin(k * bend) / Math.max(bend, 0.001);
      const drop = (1 - Math.cos(k * bend)) / Math.max(bend, 0.001);
      for (const s of [-0.5, 0.5]) {
        pos.push(turn ? 0 : s * w, y * len, drop * len + (turn ? s * w : 0));
        uv.push(s + 0.5, k);
        col.push(cell / 16, light, swing * k);
      }
      if (i < segs) {
        const a = base + i * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Bends normals away from the trunk, so a crown lights as one soft volume and not as many flat cards. */
function puff(g: THREE.BufferGeometry, cy: number, up: number, amount = 0.8) {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const v = new THREE.Vector3();
  const w = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), (p.getY(i) - cy) * up, p.getZ(i)).normalize();
    w.set(n.getX(i), n.getY(i), n.getZ(i));
    if (w.dot(v) < 0) w.negate();
    w.lerp(v, amount).normalize();
    n.setXYZ(i, w.x, w.y, w.z);
  }
  return g;
}

interface Model {
  bark: THREE.BufferGeometry;
  leaf: THREE.BufferGeometry | null;
}


function giant(detail: 0 | 1): Model {
  const r = rng(11);
  const fine = detail === 0;
  const H = TREE_SIZE[0].height;
  const trunk = loft(
    [
      { y: -1.2, rx: 2.5 }, { y: 0, rx: 2.05 }, { y: 0.9, rx: 1.55 }, { y: 2.4, rx: 1.24 }, { y: 6, rx: 1.06 },
      { y: 14, rx: 0.9, x: 0.16 }, { y: 25, rx: 0.62, x: 0.05, z: 0.2 }, { y: 35, rx: 0.3 }, { y: H, rx: 0.04 },
    ],
    fine ? 20 : 7,
    {
      smooth: fine ? 3 : 1, uv: [4, 0.25],
      shape: (a, _k, y) => 1 + Math.max(0, 1 - y / 3.4) ** 2 * (0.42 * Math.max(0, Math.sin(a * 3 + 0.7)) ** 2 + 0.3 * Math.max(0, Math.sin(a * 5 + 2.1)) ** 2) + Math.sin(a * 4 + y * 0.12) * 0.035,
    },
  );
  const barks = [trunk];
  const leaves: THREE.BufferGeometry[] = [];
  const boughs = fine ? 96 : 46;
  for (let i = 0; i < boughs; i++) {
    const k = i / boughs;
    const y = 11 + (H - 11.4) * k ** 0.86;
    const a = i * 2.39996 + r() * 0.5;
    const len = (6.9 * (1 - k) ** 0.72 + 0.7) * (0.75 + r() * 0.42) * (k < 0.12 ? 0.7 : 1);
    const tilt = 1.42 + (1 - k) * 0.26 - k * 0.75;
    const w = len * (fine ? 0.72 : 0.95);
    leaves.push(at(card(LEAF.fir, w, len, 0.62, fine ? 3 : 2, 0.55 + k * 0.45, 0.3 + len * 0.045, fine && i % 2 === 0), 0, y, 0, tilt, a, 0));
    if (fine && k < 0.62) {
      const mid = new THREE.Vector3(Math.sin(a) * len * 0.45, y + 0.12 * len, Math.cos(a) * len * 0.45);
      barks.push(tube([new THREE.Vector3(0, y - 0.2, 0), mid, new THREE.Vector3(Math.sin(a) * len * 0.8, y - len * 0.02, Math.cos(a) * len * 0.8)], 0.1, 0.02, 4, 4, [1, 0.5]));
      if (r() < 0.4) leaves.push(at(card(LEAF.beard, 1.1 + r(), 1.8 + r() * 2.2, 0.01, 1, 0.75, 0.25), mid.x, mid.y, mid.z, Math.PI, a + 1.2, 0));
    }
  }
  // Dead stubs below the crown, hung with old man's beard.
  for (let i = 0; i < (fine ? 13 : 0); i++) {
    const y = 4.5 + r() * 9;
    const a = r() * 6.28;
    const len = 0.7 + r() * 2.4;
    const end = new THREE.Vector3(Math.sin(a) * (1 + len), y - 0.2 + r() * 0.5, Math.cos(a) * (1 + len));
    barks.push(tube([new THREE.Vector3(Math.sin(a) * 0.7, y, Math.cos(a) * 0.7), end.clone().multiplyScalar(0.7).setY(y + 0.1), end], 0.085, 0.02, 4, 3, [1, 0.5]));
    if (r() < 0.75) leaves.push(at(card(LEAF.beard, 0.7 + r() * 0.8, 0.9 + r() * 1.6, 0.01, 1, 0.8, 0.2), end.x * 0.8, y + 0.05, end.z * 0.8, Math.PI, a + 1.3, 0));
  }
  return { bark: merge(barks), leaf: puff(merge(leaves), 21, 0.55, 0.72) };
}

function maple(detail: 0 | 1): Model {
  const r = rng(29);
  const fine = detail === 0;
  const barks = [
    loft([{ y: -0.9, rx: 1.75 }, { y: 0, rx: 1.4 }, { y: 0.9, rx: 1.02 }, { y: 3, rx: 0.84, x: 0.12 }, { y: 6, rx: 0.8, x: 0.3 }, { y: 8.6, rx: 0.42, x: 0.36 }], fine ? 16 : 7, {
      smooth: fine ? 3 : 1, uv: [3, 0.25],
      shape: (a, _k, y) => 1 + Math.max(0, 1 - y / 2.6) ** 2 * 0.45 * Math.max(0, Math.sin(a * 3 + 1.3)) + Math.sin(a * 3 + y * 0.7) * 0.06,
    }),
  ];
  const leaves: THREE.BufferGeometry[] = [];
  const tuft = (p: THREE.Vector3, size: number, light: number) => {
    const turn = r() * 6.28;
    for (let q = 0; q < (fine ? 3 : 1); q++)
      leaves.push(at(card(LEAF.maple, size, size, 0.35, fine ? 2 : 1, light, 0.42), p.x + (r() - 0.5) * size * 0.5, p.y - size * 0.3 + (r() - 0.5) * 0.7, p.z + (r() - 0.5) * size * 0.5, 0.5 + r() * 0.9, turn + q * 2.1, 0));
  };
  for (let i = 0; i < 8; i++) {
    const a = i * 2.4 + r() * 0.4;
    const from = new THREE.Vector3(0.25, 4.6 + i * 0.5, 0);
    const reach = 4.6 + r() * 3.4;
    const top = 11 + r() * 8.5 + i * 0.5;
    const mid = new THREE.Vector3(Math.sin(a) * reach * 0.55, from.y + (top - from.y) * 0.42, Math.cos(a) * reach * 0.55);
    const end = new THREE.Vector3(Math.sin(a) * reach, top, Math.cos(a) * reach);
    barks.push(tube([from, mid, end], 0.42, 0.07, fine ? 8 : 4, fine ? 9 : 4, [2, 0.3]));
    const curve = new THREE.CatmullRomCurve3([from, mid, end]);
    for (let q = 0; q < (fine ? 9 : 6); q++) {
      const p = curve.getPoint(0.42 + (q / (fine ? 9 : 6)) * 0.6);
      p.x += (r() - 0.5) * 4.6; p.z += (r() - 0.5) * 4.6; p.y += (r() - 0.2) * 2.6;
      tuft(p, (fine ? 2.7 : 4) + r() * 1.3, 0.55 + (p.y / 25) * 0.45);
    }
    if (fine) for (let q = 0; q < 4; q++) {
      const p = curve.getPoint(0.12 + q * 0.17);
      leaves.push(at(card(LEAF.beard, 1 + r(), 1.1 + r() * 1.9, 0.01, 1, 0.8, 0.22), p.x, p.y, p.z, Math.PI, a + 1.57 + (r() - 0.5), 0));
    }
  }
  return { bark: merge(barks), leaf: puff(merge(leaves), 13, 0.8, 0.75) };
}

function spruce(detail: 0 | 1): Model {
  const r = rng(43);
  const fine = detail === 0;
  const H = TREE_SIZE[2].height;
  const bark = loft([{ y: -0.6, rx: 0.5 }, { y: 0.5, rx: 0.33 }, { y: 6, rx: 0.24 }, { y: H, rx: 0.02 }], fine ? 8 : 5, { uv: [2, 0.4] });
  const leaves: THREE.BufferGeometry[] = [];
  const n = fine ? 74 : 34;
  for (let i = 0; i < n; i++) {
    const k = i / n;
    const len = (3.1 * (1 - k) ** 0.85 + 0.35) * (0.8 + r() * 0.35);
    leaves.push(at(card(LEAF.spruce, len * (fine ? 0.8 : 1.1), len, 0.5, 2, 0.5 + k * 0.5, 0.2, false), 0, 1.5 + (H - 1.8) * k, 0, 1.86 - k * 1.1, i * 2.39996, 0));
  }
  return { bark, leaf: puff(merge(leaves), 6, 0.5, 0.7) };
}

function snag(detail: 0 | 1): Model {
  const r = rng(57);
  const fine = detail === 0;
  const barks = [
    loft([{ y: -0.8, rx: 1.5 }, { y: 0, rx: 1.2 }, { y: 1, rx: 0.86 }, { y: 5, rx: 0.68, x: 0.1 }, { y: 11, rx: 0.5, x: 0.3 }, { y: 13.5, rx: 0.42, x: 0.36 }, { y: 15, rx: 0.12, x: 0.66 }], fine ? 14 : 6, {
      smooth: fine ? 2 : 1, uv: [3, 0.25],
      shape: (a, _k, y) => 1 + Math.max(0, 1 - y / 2.4) ** 2 * 0.5 * Math.max(0, Math.sin(a * 4)) + (y > 13 ? Math.sin(a * 3) * 0.35 : 0),
    }),
  ];
  const leaves: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 9; i++) {
    const y = 4 + r() * 8.5;
    const a = r() * 6.28;
    const len = 1 + r() * 2.8;
    const end = new THREE.Vector3(Math.sin(a) * len + 0.2, y + 0.3 + r() * 1.2, Math.cos(a) * len);
    barks.push(tube([new THREE.Vector3(0.15, y, 0), end.clone().multiplyScalar(0.6).setY(y + 0.1), end], 0.17, 0.03, fine ? 5 : 3, 4, [1, 0.4]));
    leaves.push(at(card(LEAF.beard, 1.1 + r(), 1.4 + r() * 1.8, 0.01, 1, 0.9, 0.25), end.x * 0.7, y + 0.15, end.z * 0.7, Math.PI, a + 1.4, 0));
  }
  return { bark: merge(barks), leaf: merge(leaves) };
}

const BUILD = [giant, maple, spruce, snag] as const;

export const BARK_FRAGMENT = /* glsl */ `
  vec4 a=texture(uNoise,vUv*vec2(.25,.12)), b=texture(uNoise,vUv*vec2(.5,.11)+a.r*.06);
  float ridge=smoothstep(.2,.75,b.g*.6+b.b*.4), big=texture(uNoise,p.xz*.05+p.y*.03).r;
  float h=max(0.,p.y-landHeight(p.xz));
  vec3 wood=mix(vec3(.013,.013,.014),vec3(.125,.115,.105),ridge)*mix(.75,1.15,big)*vColor;
  float mossy=smoothstep(.36,.66,big*.55+a.g*.35+n.y*.55-n.z*.16+smoothstep(9.,0.,h)*.4-.04);
  vec3 moss=mossOf(1.-texture(uNoise,vUv*vec2(.5,.45)).a,texture(uNoise,p.xz*.4+p.y*.4).b,big);
  albedo=mix(wood,moss,mossy*(1.-uSnowy)*.92);
  albedo=mix(albedo,vec3(.72,.77,.84),smoothstep(.35,.75,n.y+big*.3)*uSnowy);
  // Paws' length away, moss and bark break up into fibres.
  vec4 tiny=texture(uNoise,p.xy*1.7+p.z*vec2(1.3,.6)), hair=texture(uNoise,p.zy*4.1+p.x*vec2(.9,2.3));
  float nigh=smoothstep(14.,2.,distance(uEye,p));
  albedo*=mix(1.,.35+tiny.b*.75+hair.g*.6,nigh);
  n=normalize(n+(vec3(b.g,b.b,a.g)-.5)*(.75-mossy*.3)+(vec3(tiny.g,hair.b,tiny.b)-.5)*nigh*.9);
  open=mix(.4,1.,ridge)*mix(.6,1.,smoothstep(0.,1.2,h)); thin=mossy*.3; gloss=uWet*mix(.25,.06,mossy);
`.replaceAll('uSnowy', 'smoothstep(168.,200.,p.y)');

export function leafMaterial(leafTex: THREE.Texture) {
  return litMaterial({
    uniforms: { uLeaf: { value: leafTex } },
    head: LEAF_GLSL,
    side: THREE.DoubleSide,
    cutout: true,
    vertex: 'vMisc=vec4(floor(color.r*16.+.5),color.g,origin.xz); p=sway(p,color.b);',
    fragment: /* glsl */ `
      vec4 t=leaf(vUv,vMisc.x); alpha=t.a;
      float hue=hash12(vMisc.zw);
      albedo=t.rgb*t.rgb*mix(vec3(.66,.8,.74),vec3(.95,.94,.78),hue)*mix(.9,1.28,texture(uNoise,p.xz*.021).g);
      albedo=mix(albedo,vec3(.7,.75,.82),smoothstep(168.,205.,p.y)*smoothstep(.0,.6,n.y+hue*.3)*.85);
      n=dot(n,vN)<0.?-n:n; thin=.85; open=vMisc.y*vMisc.y; gloss=uWet*.15;`,
  });
}

const compose = (t: Tree, m: THREE.Matrix4) =>
  m.makeRotationY(t.yaw).scale(new THREE.Vector3(t.scale, t.scale * (0.92 + t.tint * 0.18), t.scale)).setPosition(t.x, t.y, t.z);

export class Trees {
  readonly group = new THREE.Group();
  readonly leafMat: THREE.ShaderMaterial;
  readonly barkMat: THREE.ShaderMaterial;
  private readonly near: { parts: THREE.InstancedMesh[]; count: number }[] = [];
  private readonly mid: { parts: THREE.InstancedMesh[]; count: number }[] = [];
  private readonly last = new THREE.Vector3(1e9, 0, 0);
  private readonly m = new THREE.Matrix4();

  constructor(private readonly forest: Forest, leafTex: THREE.Texture, renderer: THREE.WebGLRenderer) {
    this.leafMat = leafMaterial(leafTex);
    this.barkMat = litMaterial({ fragment: BARK_FRAGMENT });
    for (const build of BUILD) {
      for (const [list, detail, cap] of [[this.near, 0, CAP_NEAR], [this.mid, 1, CAP_MID]] as const) {
        const model = build(detail);
        const parts = [this.instanced(model.bark, this.barkMat, cap)];
        if (model.leaf) parts.push(this.instanced(model.leaf, this.leafMat, cap));
        // One matrix list drives both the bark and the leaves.
        for (const p of parts) p.instanceMatrix = parts[0].instanceMatrix;
        list.push({ parts, count: 0 });
        this.group.add(...parts);
      }
    }
    this.group.add(this.far(leafTex, renderer));
  }

  private instanced(g: THREE.BufferGeometry, m: THREE.Material, cap: number) {
    const mesh = new THREE.InstancedMesh(g, m, cap);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    (m as THREE.ShaderMaterial).vertexColors = true;
    const sh = m.userData.shadow as THREE.ShaderMaterial | undefined;
    if (sh) sh.vertexColors = true;
    return mesh;
  }

  /** Photographs each model from the side once; distant trees are these pictures, turned to face the eye. */
  private far(leafTex: THREE.Texture, renderer: THREE.WebGLRenderer): THREE.Mesh {
    const W = 256;
    const H = 512;
    const target = new THREE.WebGLRenderTarget(W * 4, H, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, samples: 4 });
    const flat = (cut: boolean) =>
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, side: THREE.DoubleSide, vertexColors: true, uniforms: { uLeaf: { value: leafTex } },
        vertexShader: 'out vec2 vUv; out vec3 vC; out vec3 vN; void main(){ vUv=uv; vC=color; vN=normal; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); }',
        fragmentShader: `${LEAF_GLSL} in vec2 vUv; in vec3 vC; in vec3 vN; out vec4 o; void main(){ ${
          cut ? 'vec4 t=leaf(vUv,floor(vC.r*16.+.5)); if(t.a<.45) discard; o=vec4(t.rgb*mix(.45,1.1,vC.g)*(.72+.38*vN.y),1.);' : 'o=vec4(vec3(.2,.21,.17)*(.7+.3*vN.x),1.);'
        } }`,
      });
    const barkFlat = flat(false);
    const leafFlat = flat(true);
    const size = TREE_SIZE.map((s) => ({ w: s.crown * 2.3, h: s.height * 1.04 }));
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x1a2012, 0);
    renderer.clear();
    BUILD.forEach((build, i) => {
      const scene = new THREE.Scene();
      const model = build(0);
      scene.add(new THREE.Mesh(model.bark, barkFlat));
      if (model.leaf) scene.add(new THREE.Mesh(model.leaf, leafFlat));
      const cam = new THREE.OrthographicCamera(-size[i].w / 2, size[i].w / 2, size[i].h, 0, -60, 60);
      target.viewport.set(i * W, 0, W, H);
      target.scissor.set(i * W, 0, W, H);
      target.scissorTest = true;
      renderer.setRenderTarget(target);
      renderer.render(scene, cam);
    });
    target.scissorTest = false;
    renderer.setRenderTarget(null);

    const trees = this.forest.trees;
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0], 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
    geo.setIndex([0, 1, 2, 1, 3, 2]);
    const place = new Float32Array(trees.length * 4);
    const look = new Float32Array(trees.length * 3);
    trees.forEach((t, i) => {
      place.set([t.x, t.y, t.z, t.kind + t.tint * 0.98], i * 4);
      look.set([size[t.kind].w * t.scale * (t.yaw > Math.PI ? -1 : 1), size[t.kind].h * t.scale * (0.92 + t.tint * 0.18), t.tint], i * 3);
    });
    geo.setAttribute('aPlace', new THREE.InstancedBufferAttribute(place, 4));
    geo.setAttribute('aLook', new THREE.InstancedBufferAttribute(look, 3));
    geo.instanceCount = trees.length;
    const mat = litMaterial({
      uniforms: { uShots: { value: target.texture } },
      head: 'uniform sampler2D uShots;',
      side: THREE.DoubleSide, cutout: true, shadow: false,
      vertex: /* glsl */ `
        vec3 root=aPlace.xyz; vec2 to=uEye.xz-root.xz; float d=length(to); to/=max(d,.01);
        float keep=step(${MID.toFixed(1)}-4.,d);
        vec3 side=vec3(to.y,0.,-to.x);
        p=root+(side*position.x*aLook.x+vec3(0.,position.y*aLook.y,0.))*keep;
        n=normalize(vec3(to.x,.35,to.y)+side*position.x*sign(aLook.x)*1.5);
        vMisc=vec4(floor(aPlace.w),fract(aPlace.w),position.y,0.); vUv=vec2((vMisc.x+uv.x)*.25,uv.y);`,
      fragment: /* glsl */ `
        vec4 t=texture(uShots,vUv); alpha=t.a*1.25;
        albedo=t.rgb*t.rgb/max(t.a,.2)*mix(vec3(.66,.8,.74),vec3(.95,.94,.78),vMisc.y)*mix(.9,1.28,texture(uNoise,p.xz*.021).g);
        albedo=mix(albedo,vec3(.7,.75,.82),smoothstep(168.,205.,p.y)*.6);
        thin=.7; open=mix(.4,1.,vMisc.z);`,
    });
    mat.vertexShader = mat.vertexShader.replace('void main(){', 'in vec4 aPlace; in vec3 aLook;\nvoid main(){');
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    return mesh;
  }

  update(eye: THREE.Vector3) {
    if (this.last.distanceToSquared(eye) < 4) return;
    this.last.copy(eye);
    for (const l of [...this.near, ...this.mid]) l.count = 0;
    this.forest.near(eye.x, eye.z, MID, (t) => {
      const d = Math.hypot(t.x - eye.x, t.z - eye.z);
      if (d > MID) return;
      const list = d < NEAR ? this.near[t.kind] : this.mid[t.kind];
      const cap = d < NEAR ? CAP_NEAR : CAP_MID;
      if (list.count >= cap) return;
      compose(t, this.m).toArray(list.parts[0].instanceMatrix.array, list.count++ * 16);
    });
    for (const l of [...this.near, ...this.mid]) {
      l.parts[0].instanceMatrix.needsUpdate = true;
      for (const p of l.parts) p.count = l.count;
    }
  }
}

