import * as THREE from 'three';
import type { Renderer } from './gpu/gpu';
import { TREE_SIZE, type Forest, type Tree } from '../world/forest';
import { boughs, BOUGH_GLSL } from './boughs';
import { LEAF_GLSL } from './leaves';
import { CASCADES, litMaterial, U } from './shared';
import { MODELS, type Detail, type Model } from './treeModels';

/** How far each detail reaches, and how many trees of one shape it may draw. Past the last one stand pictures. */
const REACH = [25, 62, 140] as const;
const CAPS = [60, 280, 1200] as const;
/** Two details of a tree share this much ground. The new one comes in grain by grain, and only then the old one goes. */
const BLEND = 9;
/** How far the eye goes before the trees around it are sorted again. */
const STRIDE = 2;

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

/** Two normals that meet head on cancel out, and an edge-on sheet has no slope to measure. Neither may become a NaN. */
const settle = (n: string) => `${n}=clamp(${n},-1.,1.)+vec3(0.,.0007,0.); ${n}*=inversesqrt(max(dot(${n},${n}),1e-7));`;

const SNOWY = 'smoothstep(168.,200.,p.y)';

/**
 * Bark, with moss up its wet side, rain running down it and snow on the heights. It wants `q`, where on the scan it is
 * (two metres to a tile), `squeeze`, how much narrower than the scan the trunk is here, `low`, how mossy the
 * place is, and `kind`, the layer of the scan.
 */
const barkBody = /* glsl */ `
  float far=distance(uEye,p), h=max(0.,p.y-landHeight(p.xz));
  // Where the trunk grows thin the scan steps down to half as many repeats, so that it is never squeezed far.
  float steps=clamp(-log2(max(squeeze,.03)),0.,4.), whole=floor(steps), between=smoothstep(.25,.75,steps-whole);
  vec2 dx=dFdx(q), dy=dFdy(q), sa=vec2(exp2(-whole),1.), sb=vec2(exp2(-whole-1.),1.);
  if(between>.5){ vec2 swap=sa; sa=sb; sb=swap; }
  // Its knots would stand in rows round the trunk, so patches of it are read from elsewhere on the tile.
  float patchy=smoothstep(.44,.56,texture(uNoise,q*vec2(.25,.21)+.3).g); vec2 off=vec2(.43,.61);
  Scan b=scanGrad(kind,(q+(patchy>.5?off:vec2(0.)))*sa,dx*sa,dy*sa);
  if(patchy>.02&&patchy<.98) b=scanMix(b,scanGrad(kind,(q+(patchy>.5?vec2(0.):off))*sa,dx*sa,dy*sa),patchy>.5?1.-patchy:patchy);
  if(between>.02&&between<.98) b=scanMix(b,scanGrad(kind,q*sb,dx*sb,dy*sb),between<.5?between:1.-between);
  vec3 round=vN; ${settle('round')}
  float big=texture(uNoise,p.xz*.05+p.y*.03).r, mid=texture(uNoise,p.xz*.31+p.y*vec2(.17,.23)).g;
  float run=texture(uNoise,vec2(dot(p.xz,vec2(.9,1.1)),p.y*.045)).b;
  float grey=dot(b.albedo,vec3(.35,.5,.15));
  albedo=mix(vec3(grey)*vec3(.95,1.,1.04),b.albedo,.5)*mix(.8,1.25,big)*mix(.35,1.15,smoothstep(.12,.62,b.height));
  b.n.xy*=1.7; n=bumped(normalize(b.n),round,p,q); ${settle('n')}
  open=mix(.5,1.,b.open)*mix(.55,1.,smoothstep(.12,.7,b.height))*mix(.5,1.,smoothstep(0.,1.3,h));
  float wet=clamp(uWet+smoothstep(.56,.74,run)*.8,0.,1.);
  rough=b.rough; soak(albedo,rough,wet*.9,.75); rough=max(rough,.45);
  float mossy=clamp(low*.64+(big-.5)*1.3+(mid-.5)*1.1+round.y*.55-round.z*.24-round.x*.1-.03,0.,1.)*(1.-${SNOWY});
  mossy=clamp(mossy*1.35+(b.height-.5)*.55*(1.-mossy),0.,1.);
  Scan m=scan3(S_MOSS,p*1.7,round);
  float sprig=clamp(dot(m.albedo,vec3(1.6,2.4,.6))*.9+(m.height-.5)*.5,0.,1.), lump=clamp(m.height*.7+mid*.4,0.,1.);
  // Whole numbers turn the noise off the grain of the trunk and still let it meet itself behind.
  vec4 hair=texture(uNoise,vec2(3.*q.x+2.3*q.y,2.9*q.y-2.*q.x)), down=texture(uNoise,vec2(11.*q.x+7.*q.y,13.*q.y-9.*q.x)); float nigh=smoothstep(26.,5.,far);
  sprig=clamp(sprig+(hair.b-.5)*.45+(down.g-.5)*.8*nigh,0.,1.); lump=clamp(lump+(hair.g-.5)*.6,0.,1.);
  float moss=smoothstep(.3,.62,mossy+(m.height-.5)*.4+(sprig-.5)*.15);
  albedo=mix(albedo,mossOf(lump*.85,sprig,big*.7)*mix(.3,1.,sprig)*mix(.45,1.,mid)*vec3(.72,.82,.85),moss);
  n=normalize(mix(n,normalize(m.n+(m.n-round)*1.9+(hair.rgb-.5)*.7+(down.gbr-.5)*1.1*nigh),moss)); rough=mix(rough,.92,moss); thin=moss*.35;
  open=mix(open,mix(.4,1.,lump)*m.open*mix(.55,1.,smoothstep(0.,1.,h)),moss);
  albedo=mix(albedo,vec3(.72,.77,.84),smoothstep(.35,.75,n.y+big*.3)*${SNOWY});
`;

/** Bark for things that are not trees: a fallen log or a stump. `n.y*.55` says how much moss likes to lie on top. */
export const BARK_FRAGMENT = /* glsl */ `
  vec2 q=vUv*vec2(1.,2.); float squeeze=1., low=clamp(.45+n.y*.55,0.,1.); int kind=S_BARK;
  ${barkBody}
  albedo*=vColor;`;

/** Each tree is a little warmer or colder than the next, and whole stands of them are too. Pictures of trees share this. */
const TINT = /* glsl */ `
vec3 treeTint(vec2 root,vec2 at){ return mix(vec3(.52,.62,.78),vec3(.8,.76,.66),hash12(root))*mix(.78,1.18,texture(uNoise,at*.021).g); }
vec3 snowOn(vec3 c,float y,float up){ return mix(c,vec3(.7,.75,.82),smoothstep(168.,205.,y)*smoothstep(-.1,.6,up)*.85); }
`;

const uSpan = () => ({ uSpan: { value: new THREE.Vector2(0, 1e9) } });
/** Drops the grains that belong to the next detail up or down. The sun sees every tree whole. */
const trade = (grain: string) => `if(!isOrthographic){ float g=${grain}; if(g>vMisc.w||g<vMisc.z) discard; }`;
const TRADE_VERTEX = /* glsl */ `
  float apart=distance(origin.xz,uEye.xz); vMisc.w=clamp((uSpan.y-apart)*${(2 / BLEND).toFixed(3)},0.,1.); vMisc.z=clamp((uSpan.x-apart)*${(2 / BLEND).toFixed(3)}-1.,0.,1.);`;
const TRADE_HEAD = 'uniform vec2 uSpan;';

const barkMaterial = () =>
  litMaterial({
    uniforms: uSpan(),
    head: `${TRADE_HEAD}`,
    vertex: /* glsl */ `
      vMisc.xy=origin.xz; ${TRADE_VERTEX}
      if(color.b<0.) p.y=mix(p.y,landHeight(p.xz)+(p.y-origin.y),-color.b);
      else p=sway(p,color.b);`,
    fragment: /* glsl */ `${trade('ign(gl_FragCoord.xy)')}
      vec2 q=vUv+floor(hash12(vMisc.xy)*7.)*vec2(0.,.37); float squeeze=vColor.r, low=vColor.g; int kind=S_BARK;
      ${barkBody}`,
  });

const boughMaterial = () =>
  litMaterial({
    uniforms: { ...boughs, ...uSpan() },
    head: `${BOUGH_GLSL}${TINT}${TRADE_HEAD}`,
    side: THREE.DoubleSide,
    cutout: true,
    vertex: /* glsl */ `
      ${TRADE_VERTEX}
      vColor=vec3(floor(color.r*8.+.5),color.g,color.b); vMisc.xy=origin.xz;
      p=sway(p,color.b);
      // Every bough rides the wind at its own pace, and its tip trembles.
      float pace=sin(uTime*(1.1+fract(position.y*.37)*.7)+position.y*2.1+origin.x)*.6+sin(uTime*3.7+dot(position,vec3(1.7,2.3,1.9))+origin.z)*.16;
      p.y+=pace*color.b*color.b*uGust*.9;`,
    fragment: /* glsl */ `
      vec2 q=boughAt(vUv,floor(vColor.x+.5));
      // A finer mipmap than the size asks for keeps the fringe of needles; the multisampling can take it.
      vec2 dx=dFdx(q)*.55, dy=dFdy(q)*.55;
      vec4 look=textureGrad(uBough,q,dx,dy), feel=textureGrad(uBoughFeel,q,dx,dy);
      alpha=cover(look.a,dx,dy);
      // Twigs come and go one by one, which the eye forgives where it would see a screen of dots.
      ${trade('clamp((feel.b-.3)*1.45,.01,.99)')}
      vec3 flatly=cross(dFdx(p),dFdy(p));
      if(!isOrthographic){ alpha*=smoothstep(.03,.2,abs(dot(flatly,normalize(uEye-p)))/max(length(flatly),1e-9)); }
      vec3 t=vec3(feel.xy*2.-1.,0.); t.z=sqrt(max(.12,1.-dot(t.xy,t.xy)));
      n=vN; ${settle('n')} n=bumped(t,n,p,vUv); ${settle('n')}
      albedo=snowOn(look.rgb*treeTint(vMisc.xy,p.xz),p.y,n.y);
      thin=feel.a*.8; open=sqrt(vColor.y)*mix(.4,1.,feel.b); rough=mix(.8,.62,uWet);`,
  });

/** For things that carry leaves of the older sheet and are not trees. */
const leafMaterial = (leafTex: THREE.Texture) =>
  litMaterial({
    uniforms: { uLeaf: { value: leafTex } },
    head: LEAF_GLSL,
    side: THREE.DoubleSide,
    cutout: true,
    vertex: 'vMisc=vec4(floor(color.r*16.+.5),color.g,origin.xz); p=sway(p,color.b);',
    fragment: /* glsl */ `
      vec4 t=leaf(vUv,vMisc.x); alpha=t.a;
      float hue=hash12(vMisc.zw);
      albedo=t.rgb*t.rgb*mix(vec3(.66,.8,.74),vec3(.95,.94,.78),hue)*mix(.9,1.28,texture(uNoise,p.xz*.021).g);
      n=dot(n,vN)<0.?-n:n; thin=.85; open=vMisc.y; gloss=uWet*.15;`,
  });

const tall = (t: Tree) => t.scale * (0.92 + t.tint * 0.18);
const SCALE = new THREE.Vector3();
const compose = (t: Tree, m: THREE.Matrix4) => m.makeRotationY(t.yaw).scale(SCALE.set(t.scale, tall(t), t.scale)).setPosition(t.x, t.y, t.z);

/** One shape at one detail. */
interface Stand {
  parts: THREE.InstancedMesh[];
  matrices: THREE.InstancedBufferAttribute;
  cap: number;
  count: number;
}

export class Trees {
  readonly group = new THREE.Group();
  readonly leafMat: THREE.ShaderMaterial;
  /** By kind, then shape, then detail. */
  private readonly stands: Stand[][][];
  private readonly last = new THREE.Vector3(1e9, 0, 0);
  private readonly m = new THREE.Matrix4();

  constructor(private readonly forest: Forest, leafTex: THREE.Texture, renderer: Renderer) {
    this.leafMat = leafMaterial(leafTex);
    this.leafMat.vertexColors = true;
    (this.leafMat.userData.shadow as THREE.ShaderMaterial).vertexColors = true;
    const mats = REACH.map((to, i) => [barkMaterial(), boughMaterial()].map((m) => {
      m.uniforms.uSpan.value.set(i ? REACH[i - 1] : -BLEND, to);
      m.vertexColors = true;
      (m.userData.shadow as THREE.ShaderMaterial).vertexColors = true;
      return m;
    }));
    const finest: Model[][] = [];
    this.stands = MODELS.map((shapes, kind) => shapes.map((build, shape) => REACH.map((_, detail) => {
      const model = build(detail as Detail);
      if (!detail) (finest[kind] ??= [])[shape] = model;
      const cap = CAPS[detail];
      const matrices = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16).setUsage(THREE.DynamicDrawUsage);
      const parts = [model.bark, model.leaf].map((g, i) => {
        const mesh = new THREE.InstancedMesh(g, mats[detail][i], 0);
        mesh.instanceMatrix = matrices as THREE.InstancedMesh['instanceMatrix'];
        mesh.frustumCulled = false;
        return mesh;
      });
      this.group.add(...parts);
      return { parts, matrices, cap, count: 0 };
    })));
    this.group.add(pictures(forest.trees, finest, renderer));
  }

  update(eye: THREE.Vector3) {
    // The last detail throws a shadow only where the widest cascade reaches it.
    const wide = U.uShadowSize.value[CASCADES - 1].x > REACH[1] * 2 + 20;
    for (const kind of this.stands) for (const shape of kind) for (const p of shape[2].parts) p.userData.noShadow = !wide;
    if (this.last.distanceToSquared(eye) < STRIDE * STRIDE) return;
    this.last.copy(eye);
    const all = this.stands.flat(2);
    for (const s of all) s.count = 0;
    this.forest.near(eye.x, eye.z, REACH[2] + STRIDE, (t) => {
      const d = Math.hypot(t.x - eye.x, t.z - eye.z);
      const details = this.stands[t.kind][shapeOf(t)];
      for (let i = 0; i < 3; i++) {
        if (d > REACH[i] + STRIDE || (i && d < REACH[i - 1] - BLEND - STRIDE)) continue;
        const s = details[i];
        if (s.count < s.cap) compose(t, this.m).toArray(s.matrices.array, s.count++ * 16);
      }
    });
    for (const s of all) {
      s.matrices.clearUpdateRanges();
      s.matrices.addUpdateRange(0, s.count * 16);
      s.matrices.needsUpdate = true;
      for (const p of s.parts) { p.count = s.count; p.visible = s.count > 0; }
    }
  }
}

const shapeOf = (t: Tree) => Math.floor(t.tint * 97.3) % MODELS[t.kind].length;

/** Sides a tree is photographed from, and the slopes, in radians above level, for eyes on the ground and in the air. */
const TURNS = 8;
const SLOPES = [0.04, 0.62] as const;
const SHOT = [128, 256] as const;

/**
 * Photographs every shape from all round, its colour and its form apart, so that a far tree takes the same light as a
 * near one. Far trees are these pictures, each turned to face the eye.
 */
function pictures(trees: readonly Tree[], models: Model[][], renderer: Renderer): THREE.Mesh {
  const shapes = models.flatMap((list, kind) => list.map((model, shape) => ({ model, kind, shape })));
  const [w, h] = SHOT;
  const wide = w * TURNS * SLOPES.length;
  const high = h * shapes.length;
  const made = { count: 2, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, depthBuffer: false } as const;
  const album = new THREE.WebGLRenderTarget(wide, high, made);
  for (const t of album.textures) t.anisotropy = 4;
  const FINE = 4;
  const big = new THREE.WebGLRenderTarget(w * FINE, h * FINE, { count: 2, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const film = (cut: boolean) =>
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, side: THREE.DoubleSide, vertexColors: true, uniforms: { ...boughs },
      vertexShader: 'out vec2 vUv; out vec3 vC,vN,vP; void main(){ vUv=uv; vC=color; vN=normal; vP=position; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }',
      fragmentShader: /* glsl */ `${BOUGH_GLSL} in vec2 vUv; in vec3 vC,vN,vP; layout(location=0) out vec4 a; layout(location=1) out vec4 b;
        void main(){ vec3 n=normalize(vN); ${cut
          ? `vec2 q=boughAt(vUv,floor(vC.r*8.+.5)); vec4 look=texture(uBough,q), feel=texture(uBoughFeel,q); if(cover(look.a,dFdx(q),dFdy(q))<.5) discard;
             a=vec4(sqrt(look.rgb),1.); b=vec4(n*.5+.5,sqrt(vC.g)*mix(.4,1.,feel.b));`
          : 'a=vec4(sqrt(mix(vec3(.05,.047,.043),vec3(.035,.05,.02),vC.g*.6)),1.); b=vec4(n*.5+.5,.55);'} }`,
    });
  const [barkFilm, leafFilm] = [film(false), film(true)];
  const develop = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, depthTest: false, uniforms: { uLook: { value: big.textures[0] }, uForm: { value: big.textures[1] } },
    vertexShader: 'void main(){ gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: /* glsl */ `uniform sampler2D uLook,uForm; layout(location=0) out vec4 a; layout(location=1) out vec4 b;
      void main(){ ivec2 o=ivec2(mod(floor(gl_FragCoord.xy),vec2(${w}.,${h}.)))*${FINE}; vec4 p=vec4(0.),q=vec4(0.);
        for(int j=0;j<${FINE};j++) for(int i=0;i<${FINE};i++){ vec4 s=texelFetch(uLook,o+ivec2(i,j),0); p+=vec4(s.rgb*s.rgb*s.a,s.a); q+=texelFetch(uForm,o+ivec2(i,j),0)*s.a; }
        a=vec4(sqrt(p.rgb/max(p.a,.001)),p.a/${FINE * FINE}.); b=q/max(p.a,.001); if(p.a<.5){ a=vec4(.25,.3,.18,0.); b=vec4(.5,.6,.5,.5); } }`,
  });
  const sheet = new THREE.Scene().add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), develop));
  const flash = new THREE.OrthographicCamera();
  /** Half the width of each kind, with room for the boughs that reach furthest. */
  const half = TREE_SIZE.map((s) => s.crown * 1.22);
  for (const [row, { model, kind }] of shapes.entries()) {
    const scene = new THREE.Scene().add(new THREE.Mesh(model.bark, barkFilm), new THREE.Mesh(model.leaf, leafFilm));
    const middle = TREE_SIZE[kind].height / 2;
    for (const [s, slope] of SLOPES.entries()) for (let turn = 0; turn < TURNS; turn++) {
      const a = (turn / TURNS) * Math.PI * 2;
      const up = middle * 1.03 * Math.cos(slope) + half[kind] * Math.sin(slope);
      const cam = new THREE.OrthographicCamera(-half[kind], half[kind], up, -up, 1, 400);
      cam.position.set(Math.sin(a) * Math.cos(slope), Math.sin(slope), Math.cos(a) * Math.cos(slope)).multiplyScalar(150).setY(Math.sin(slope) * 150 + middle);
      cam.lookAt(0, middle, 0);
      renderer.setRenderTarget(big);
      renderer.setClearColor(0, 0);
      renderer.clear();
      renderer.render(scene, cam);
      album.viewport.set((s * TURNS + turn) * w, row * h, w, h);
      renderer.setRenderTarget(album);
      renderer.render(sheet, flash);
    }
  }
  renderer.setRenderTarget(null);
  big.dispose();
  for (const m of [barkFilm, leafFilm, develop]) m.dispose();

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
  geo.setIndex([0, 1, 2, 1, 3, 2]);
  const place = new Float32Array(trees.length * 4);
  const look = new Float32Array(trees.length * 4);
  trees.forEach((t, i) => {
    place.set([t.x, t.y, t.z, t.yaw], i * 4);
    look.set([half[t.kind] * t.scale, (TREE_SIZE[t.kind].height / 2) * tall(t), shapes.findIndex((s) => s.kind === t.kind && s.shape === shapeOf(t)), 0], i * 4);
  });
  geo.setAttribute('aPlace', new THREE.InstancedBufferAttribute(place, 4));
  geo.setAttribute('aLook', new THREE.InstancedBufferAttribute(look, 4));
  geo.instanceCount = trees.length;
  const mat = litMaterial({
    uniforms: { uLooks: { value: album.textures[0] }, uForms: { value: album.textures[1] } },
    head: `uniform sampler2D uLooks,uForms; ${TINT}`,
    side: THREE.DoubleSide, cutout: true, shadow: false,
    vertex: /* glsl */ `
      vec3 mid=aPlace.xyz+vec3(0.,aLook.y,0.), to=uEye-mid; float apart=distance(uEye.xz,aPlace.xz);
      float slope=clamp(atan(to.y,max(apart,.1)),-.2,1.2), s=slope>.3?1.:0., held=s>0.?${SLOPES[1]}:${SLOPES[0]};
      vec3 level=vec3(to.x,0.,to.z)/max(apart,.01), side=vec3(level.z,0.,-level.x), up=normalize(vec3(0.,cos(slope),0.)-level*sin(slope));
      float tallness=aLook.y*1.03*cos(held)+aLook.x*sin(held);
      p=mid+(side*position.x*aLook.x+up*position.y*tallness)*step(${(REACH[2] - BLEND).toFixed(1)},apart);
      float turn=mod(floor((atan(level.x,level.z)-aPlace.w)/(2.*PI)*${TURNS}.+.5),${TURNS}.);
      vUv=vec2((s*${TURNS}.+turn+uv.x)/${TURNS * SLOPES.length}.,(aLook.z+uv.y)/${shapes.length}.);
      vMisc=vec4(aPlace.xz,sin(aPlace.w),cos(aPlace.w)); vColor.x=clamp((apart-${(REACH[2] - BLEND).toFixed(1)})*${(2 / BLEND).toFixed(3)},0.,1.);`,
    fragment: /* glsl */ `
      vec4 look=texture(uLooks,vUv), form=texture(uForms,vUv);
      if(clamp(form.a*1.4-.1,.01,.99)>vColor.x) discard;
      vec2 x=dFdx(vUv)*${wide}., y=dFdy(vUv)*${high}.; alpha=look.a*(1.+.25*max(0.,.5*log2(max(1.,max(dot(x,x),dot(y,y))))));
      vec3 f=form.xyz*2.-1.; n=vec3(f.x*vMisc.w+f.z*vMisc.z,f.y,f.z*vMisc.w-f.x*vMisc.z); ${settle('n')}
      albedo=snowOn(look.rgb*look.rgb*treeTint(vMisc.xy,p.xz),p.y,n.y);
      thin=.7; open=form.a; rough=.75;`,
  });
  mat.vertexShader = mat.vertexShader.replace('void main(){', 'in vec4 aPlace; in vec4 aLook;\nvoid main(){');
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}
