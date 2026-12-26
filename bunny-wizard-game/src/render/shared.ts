import * as THREE from 'three';
import { ORIGIN_X, ORIGIN_Z, SIZE, SPAN, type Land } from '../world/land';
import { clamp, hash2 } from '../core/math';
import { MOSS_GLSL } from './moss';
import { SCAN_GLSL, SCAN_NAMES } from './surfaces';

export const MAX_LIGHTS = 10;
export const MAX_CLEARINGS = 3;
export const CASCADES = 3;

const u = <T>(value: T) => ({ value });

/** Every material shares these objects, so setting `.value` once a frame reaches all of them. */
export const U = {
  uTime: u(0),
  uEye: u(new THREE.Vector3()),
  uSunDir: u(new THREE.Vector3(0, 1, 0)),
  uSunCol: u(new THREE.Color()),
  uSkyCol: u(new THREE.Color()),
  uGroundCol: u(new THREE.Color()),
  uZenith: u(new THREE.Color()),
  uHorizon: u(new THREE.Color()),
  uFogCol: u(new THREE.Color()),
  uNoise: u<THREE.Texture | null>(null),
  /** The scanned surfaces, a layer each: colour and height, then normal, roughness and openness. */
  uScanA: u<THREE.DataArrayTexture | null>(null),
  uScanB: u<THREE.DataArrayTexture | null>(null),
  uCover: u<THREE.Texture | null>(null),
  uLandNormal: u<THREE.Texture | null>(null),
  uHeight: u<THREE.Texture | null>(null),
  uShadow: u<THREE.Texture | null>(null),
  /** Straight into the atlas, from the middle cascade: enough for motes and mist. */
  uShadowMat: u(new THREE.Matrix4()),
  /** Each cascade's own square, 0 to 1, and how deep. They lie side by side in the atlas, the sharpest first. */
  uShadowMats: u(Array.from({ length: CASCADES }, () => new THREE.Matrix4())),
  /** Metres across, metres deep, texels across. */
  uShadowSize: u(Array.from({ length: CASCADES }, () => new THREE.Vector3(1, 1, 1))),
  /** How fast a shadow's edge widens with the distance from what throws it. */
  uShadowSoft: u(0.05),
  /** Moves the dither every frame, for the antialiasing to average away. */
  uDither: u(0),
  /** Where fog gathers: how far below its surroundings the land lies, and how near water is. */
  uBasin: u<THREE.Texture | null>(null),
  uWind: u(new THREE.Vector2(1, 0.3)),
  uGust: u(0.5),
  uWet: u(0),
  /** Where water is held apart: x, z and the way it runs, then its length and half its width. */
  uTrench: u(new THREE.Vector4()),
  uTrenchSize: u(new THREE.Vector2()),
  uNight: u(0),
  /** xyz and reach; reach 0 is off. */
  uLightAt: u(Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4())),
  uLightCol: u(Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3())),
  /** Holes that Part the Fog leaves in the mist: xyz and radius. */
  uClearing: u(Array.from({ length: MAX_CLEARINGS }, () => new THREE.Vector4(0, 0, 0, 0))),
  /** The Blind Hollow: xyz and radius. */
  uThick: u(new THREE.Vector4()),
  uFogAmount: u(1),
  uBloomed: u(0),
};

export type Uniforms = Record<string, THREE.IUniform>;

export const COMMON = /* glsl */ `
#define PI 3.14159265
uniform float uTime, uShadowSoft, uDither, uGust, uWet, uNight, uBloomed;
uniform vec3 uEye, uSunDir, uSunCol, uSkyCol, uGroundCol, uZenith, uHorizon, uFogCol;
uniform sampler2D uNoise, uCover, uLandNormal, uShadow;
uniform highp sampler2D uHeight;
uniform mat4 uShadowMat, uShadowMats[${CASCADES}];
uniform vec3 uShadowSize[${CASCADES}];
uniform vec2 uWind, uTrenchSize;
uniform vec4 uTrench;
uniform vec4 uLightAt[${MAX_LIGHTS}];
uniform vec3 uLightCol[${MAX_LIGHTS}];
float hash12(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
vec2 landUv(vec2 xz){ return (xz-vec2(${ORIGIN_X.toFixed(1)},${ORIGIN_Z.toFixed(1)}))/${(SPAN + SPAN / (SIZE - 1)).toFixed(3)}+${(0.5 / SIZE).toFixed(7)}; }
float landHeight(vec2 xz){
  vec2 g=clamp((xz-vec2(${ORIGIN_X.toFixed(1)},${ORIGIN_Z.toFixed(1)}))/${(SPAN / (SIZE - 1)).toFixed(3)},vec2(0.),vec2(${(SIZE - 1.001).toFixed(3)}));
  ivec2 i=ivec2(g); vec2 f=g-vec2(i);
  float a=texelFetch(uHeight,i,0).r,b=texelFetch(uHeight,i+ivec2(1,0),0).r,c=texelFetch(uHeight,i+ivec2(0,1),0).r,d=texelFetch(uHeight,i+ivec2(1,1),0).r;
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}
vec3 sway(vec3 p,float bend){
  float g=texture(uNoise,p.xz*.006-uWind*uTime*.012).r*2.-.7;
  float s=sin(uTime*1.7+p.x*.35+p.z*.27)*.5+sin(uTime*2.9+p.x*.8-p.z*.6)*.22;
  p.xz+=uWind*bend*(g*uGust*1.5+s*uGust*.6); p.y-=bend*abs(g)*uGust*.35; return p;
}
${MOSS_GLSL}
${SCAN_NAMES}`;

export const LIGHTING = /* glsl */ `
// Small things set this to look for shade beyond themselves, because their own shadow is only a few texels wide.
float lift=0.;
float grain(){ return ign(gl_FragCoord.xy+uDither); }
float cascadeSeen(int c,vec3 s,float turn){
  vec3 z=uShadowSize[c]; float texel=1./z.z, bias=(.02+z.x*texel*1.6)/z.y, here=s.z-bias;
  // Never so wide that the taps come apart into dots, nor so narrow that the texels show.
  float widest=min(z.x*.018,1.6)/z.x, gap=0., found=0., a=turn;
  vec2 lo=vec2(texel*1.5), hi=1.-lo;
  for(int i=0;i<5;i++){
    vec2 q=clamp(s.xy+vec2(cos(a),sin(a))*widest*sqrt((float(i)+.5)*.2),lo,hi); a+=2.39996;
    float d=textureLod(uShadow,vec2((q.x+float(c))/${CASCADES}.,q.y),0.).r;
    if(d<here){ gap+=here-d; found++; }
  }
  if(found<.5) return 1.;
  float wide=clamp(gap/found*z.y*uShadowSoft/z.x,texel*1.1,widest), lit=0.;
  for(int i=0;i<9;i++){
    vec2 q=clamp(s.xy+vec2(cos(a),sin(a))*wide*sqrt((float(i)+.5)/9.),lo,hi); a+=2.39996;
    lit+=step(here-wide*z.x*.7/z.y,textureLod(uShadow,vec2((q.x+float(c))/${CASCADES}.,q.y),0.).r);
  }
  return lit/9.;
}
float sunSeen(vec3 p){
  float canopy=1.-textureLod(uCover,landUv(p.xz),1.).a*.8*mix(.45,1.,smoothstep(30.,10.,p.y-landHeight(p.xz))), g=grain();
  for(int c=0;c<${CASCADES};c++){
    vec3 s=(uShadowMats[c]*vec4(p,1.)).xyz; vec2 e=abs(s.xy-.5);
    // The seam between two cascades is dithered across a band.
    if(max(e.x,e.y)>.485-g*.05||s.z>1.||s.z<0.) continue;
    float lit=cascadeSeen(c,s,g*6.283);
    // Far off, trees are too thin to throw all of their shade.
    return c==${CASCADES - 1}?lit*mix(1.,canopy,smoothstep(40.,130.,distance(p,uEye))):lit;
  }
  return canopy;
}
float ggx(vec3 n,vec3 v,vec3 l,float a){
  vec3 h=normalize(v+l); float nl=max(0.,dot(n,l)), nv=max(.02,dot(n,v)), nh=max(0.,dot(n,h)), a2=a*a, d=nh*nh*(a2-1.)+1.;
  float k=a*.5; return a2/(PI*d*d)*nl/(4.*(nl*(1.-k)+k)*(nv*(1.-k)+k));
}
vec3 fresnel(vec3 f0,float c){ float q=1.-clamp(c,0.,1.), q2=q*q; return f0+(1.-f0)*q2*q2*q; }
void lamps(vec3 p,vec3 n,vec3 v,float wrap,float a,inout vec3 soft,inout vec3 hard){
  for(int i=0;i<${MAX_LIGHTS};i++){
    float r=uLightAt[i].w; if(r<=0.) continue;
    vec3 d=uLightAt[i].xyz-p; float l=length(d); if(l>r) continue;
    d/=max(l,.05); float f=1.-l/r; vec3 c=uLightCol[i]*f*f/(1.+l*l*.12);
    soft+=c*max(0.,(dot(n,d)+wrap)/(1.+wrap)); hard+=c*ggx(n,v,d,a);
  }
}
vec3 lamps(vec3 p,vec3 n,float wrap){ vec3 a=vec3(0.), b=vec3(0.); lamps(p,n,n,wrap,1.,a,b); return a; }
/** What a surface facing n gets from an overcast sky and the ground, before anything stands in the way. */
vec3 skyLight(vec3 n,vec3 bounce){
  float up=clamp(n.y*.5+.5,0.,1.);
  vec2 s=uSunDir.xz/max(.05,length(uSunDir.xz));
  // Cloud is brightest overhead and toward the sun, and that is all the shape an overcast day has.
  float side=dot(n.xz,s);
  vec3 c=mix(bounce,uSkyCol,up*sqrt(up));
  return c*(1.+side*.26)+uSunCol*max(0.,side)*.035;
}
vec3 skyMirror(vec3 r){
  vec3 c=mix(uHorizon,uZenith,sqrt(clamp(r.y,0.,1.)));
  c+=uSunCol*(.1*pow(max(0.,dot(r,uSunDir)),6.));
  return mix(c,uGroundCol*.8,smoothstep(.06,-.3,r.y));
}
// thin: sun glows through, as in leaves. open: how much ambient light reaches the surface. metal: albedo is its shine.
vec3 lightUp(vec3 albedo,vec3 n,vec3 p,float thin,float open,float rough,float metal){
  vec3 v=normalize(uEye-p);
  float far=distance(uEye,p);
  float ndl=dot(n,uSunDir);
  float seen=max(ndl,thin)>0.?sunSeen(p+n*mix(.03,.12,smoothstep(8.,24.,far))+uSunDir*lift):0.;
  float lit=max(0.,mix(ndl,ndl*.5+.5,thin*.55));
  float back=pow(max(0.,dot(-v,uSunDir)),4.)*thin;
  float high=max(0.,p.y-landHeight(p.xz));
  vec4 cov=texture(uCover,landUv(p.xz));
  // Looking a few metres the way the surface faces finds the clearing or the thicket that it looks into.
  float roof=mix(cov.a,textureLod(uCover,landUv(p.xz+n.xz*7.),1.).a,.65);
  float under=roof*smoothstep(26.,0.,high);
  vec3 bounce=mix(uGroundCol*1.5,uSkyCol*.8+uSunCol*.1,cov.r*.8);
  // A leaf is lit from behind too, and hands some of that on.
  vec3 amb=(skyLight(n,bounce)+skyLight(-n,bounce)*thin*.55)*open*mix(vec3(1.),vec3(.72,.78,.7),under);
  // Bumps too small for the pixel would sparkle, so they count as roughness instead.
  vec3 nx=dFdx(n), ny=dFdy(n); float a=max(.03,rough*rough); a=sqrt(min(1.,a*a+min(.18,.25*(dot(nx,nx)+dot(ny,ny)))));
  vec3 f0=mix(vec3(.04),albedo,metal), body=albedo*(1.-metal);
  vec3 soft=vec3(0.), hard=vec3(0.); lamps(p,n,v,.35+thin,a,soft,hard);
  vec3 col=body*(uSunCol*seen*(lit+back*1.15*(albedo*.6+.7))+amb+soft);
  float nv=clamp(dot(n,v),0.,1.);
  vec3 hv=v+uSunDir; hv/=max(length(hv),.001);
  col+=(uSunCol*seen*ggx(n,v,uSunDir,a)*PI+hard*PI)*fresnel(f0,dot(v,hv));
  vec3 r=reflect(-v,n); r=normalize(mix(r,n,a*a));
  vec4 c=rough*vec4(-1.,-.0275,-.572,.022)+vec4(1.,.0425,1.04,-.04);
  vec2 ab=vec2(-1.04,1.04)*(min(c.x*c.x,exp2(-9.28*nv))*c.x+c.y)+c.zw;
  float hid=clamp(pow(max(nv+open,.0001),exp2(-16.*a-1.))-1.+open,0.,1.);
  float shade=textureLod(uCover,landUv(p.xz+r.xz*9.),2.).a*smoothstep(26.,0.,high)*smoothstep(1.,.3,r.y);
  col+=skyMirror(r)*max(vec3(0.),f0*ab.x+ab.y)*hid*mix(1.,.3,shade);
  return col;
}
`;

export interface MatOptions {
  uniforms?: Uniforms;
  /** How far towards the sun it looks for shade, in metres, so as not to be blotted by its own coarse shadow. */
  lift?: number;
  /** Declarations for both stages. */
  head?: string;
  /** Declarations for one stage alone. The scans and their helpers can be read only in the fragment. */
  fragmentHead?: string;
  vertexHead?: string;
  /** Extra inputs of a corner, and extra values handed from corners to fragments, by name and type. */
  attributes?: Record<string, string>;
  pass?: Record<string, string>;
  /** For what works out its own light: only `glow` is drawn. */
  unlit?: boolean;
  /** Runs with `p` (world position), `n` (world normal), `uv` and `color`; may move `p`. */
  vertex?: string;
  /** Must set `albedo`; may set `n`, `thin`, `open`, `rough`, `metal`, `glow`, `alpha`.
   * `gloss`, 0 to 1, is the older way to say `rough`, and counts only while `rough` is left alone. */
  fragment: string;
  side?: THREE.Side;
  cutout?: boolean;
  transparent?: boolean;
  shadow?: boolean;
}

/** A lit material and the matching one that draws it into the shadow map. */
export function litMaterial(o: MatOptions): THREE.ShaderMaterial {
  const uniforms = { ...U, ...o.uniforms };
  const declare = (how: string, of: Record<string, string> = {}) => Object.entries(of).map(([k, t]) => `${how} ${t} ${k};`).join(' ');
  const vertexShader = /* glsl */ `
    ${COMMON}
    ${declare('in', o.attributes)} ${declare('out', o.pass)}
    out vec3 vP; out vec3 vN; out vec2 vUv; out vec3 vColor; out vec4 vMisc;
    ${o.head ?? ''}
    ${o.vertexHead ?? ''}
    void main(){
      mat4 M=modelMatrix;
      #ifdef USE_INSTANCING
      M=modelMatrix*instanceMatrix;
      #endif
      vec3 p=(M*vec4(position,1.)).xyz;
      vec3 n=normalize(mat3(M)*normal);
      vec3 origin=M[3].xyz;
      vUv=uv; vMisc=vec4(0.);
      #ifdef USE_COLOR
      vColor=color;
      #else
      vColor=vec3(1.);
      #endif
      ${o.vertex ?? ''}
      vP=p; vN=n;
      gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
    }`;
  const body = /* glsl */ `
      vec3 p=vP; vec3 n=normalize(vN); if(!gl_FrontFacing) n=-n;
      vec3 albedo=vec3(.5); float thin=0.,open=1.,gloss=0.,alpha=1.,rough=-1.,metal=0.; vec3 glow=vec3(0.);
      ${o.fragment}
      if(rough<0.) rough=mix(.95,.22,sqrt(clamp(gloss,0.,1.)));`;
  const make = (main: string, extra: THREE.ShaderMaterialParameters) =>
    new THREE.ShaderMaterial({
      uniforms, vertexShader, vertexColors: false, side: o.side ?? THREE.FrontSide,
      fragmentShader: /* glsl */ `
        ${COMMON}
        ${SCAN_GLSL}
        in vec3 vP; in vec3 vN; in vec2 vUv; in vec3 vColor; in vec4 vMisc;
        ${declare('in', o.pass)}
        ${o.head ?? ''}
        ${o.fragmentHead ?? ''}
        ${main}`,
      glslVersion: THREE.GLSL3,
      ...extra,
    });
  const mat = make(
    /* glsl */ `out vec4 outColor;
    ${LIGHTING}
    void main(){ lift=${(o.lift ?? 0).toFixed(2)}; ${body}
      ${o.cutout ? 'alpha=clamp((alpha-.5)/max(fwidth(alpha),.0001)+.25+grain()*.5,0.,1.); if(alpha<.02) discard;' : ''}
      outColor=vec4(${o.unlit ? '' : 'lightUp(albedo,normalize(n),p,thin,open,clamp(rough,.04,1.),metal)+'}glow,alpha);
    }`,
    { alphaToCoverage: o.cutout ?? false, transparent: o.transparent ?? false },
  );
  if (o.shadow !== false && !o.transparent) {
    mat.userData.shadow = make(
      o.cutout
        ? `void main(){ ${body} if(alpha<.5) discard; }`
        : 'void main(){}',
      { side: THREE.DoubleSide, colorWrite: false },
    );
  }
  return mat;
}

/** Four channels of tiling noise: broad, medium, fine, and cells. */
export function noiseTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const lattice = (x: number, y: number, n: number, seed: number) => {
    const fx = (x / size) * n;
    const fy = (y / size) * n;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const u = fx - ix;
    const v = fy - iy;
    const su = u * u * (3 - 2 * u);
    const sv = v * v * (3 - 2 * v);
    const at = (i: number, j: number) => hash2((ix + i) % n, (iy + j) % n, seed + n);
    return (at(0, 0) * (1 - su) + at(1, 0) * su) * (1 - sv) + (at(0, 1) * (1 - su) + at(1, 1) * su) * sv;
  };
  const cells = 20;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = (y * size + x) * 4;
      const sum = (from: number, seed: number) =>
        lattice(x, y, from, seed) * 0.5 + lattice(x, y, from * 2, seed) * 0.27 + lattice(x, y, from * 4, seed) * 0.15 + lattice(x, y, from * 8, seed) * 0.08;
      let near = 9;
      const cx = (x / size) * cells;
      const cy = (y / size) * cells;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const gx = Math.floor(cx) + i;
          const gy = Math.floor(cy) + j;
          const wx = (gx + cells) % cells;
          const wy = (gy + cells) % cells;
          near = Math.min(near, Math.hypot(gx + hash2(wx, wy, 5) - cx, gy + hash2(wx, wy, 6) - cy));
        }
      const spread = (v: number) => Math.max(0, Math.min(255, ((v - 0.5) * 1.7 + 0.5) * 255));
      data[k] = spread(sum(4, 1));
      data[k + 1] = spread(sum(8, 2));
      data[k + 2] = spread(sum(16, 3));
      data[k + 3] = Math.min(255, near * 230);
    }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

export function landTextures(land: Land) {
  const height = new THREE.DataTexture(land.height, SIZE, SIZE, THREE.RedFormat, THREE.FloatType);
  height.needsUpdate = true;
  const map = (data: Uint8Array) => {
    const t = new THREE.DataTexture(data as Uint8Array<ArrayBuffer>, SIZE, SIZE);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  };
  U.uHeight.value = height;
  U.uCover.value = map(land.cover);
  U.uLandNormal.value = map(land.normal);
  U.uNoise.value = noiseTexture();
  U.uBasin.value = basinTexture(land);
}

function basinTexture(land: Land) {
  const n = 256;
  const cell = (SPAN + SPAN / (SIZE - 1)) / n;
  const at = (i: number) => (i + 0.5) * cell;
  const height = new Float32Array(n * n);
  const water = new Float32Array(n * n);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = ORIGIN_X + at(i);
      const z = ORIGIN_Z + at(j);
      height[j * n + i] = land.heightAt(x, z);
      water[j * n + i] = land.riverDistance(x, z) < 14 ? 1 : 0;
    }
  const blurred = (from: Float32Array, reach: number) => {
    let a = from;
    for (const step of [1, n]) {
      const b = new Float32Array(n * n);
      for (let k = 0; k < n * n; k++) {
        const along = step === 1 ? k % n : Math.floor(k / n);
        let sum = 0;
        for (let q = -reach; q <= reach; q++) sum += a[k + (clamp(along + q, 0, n - 1) - along) * step];
        b[k] = sum / (reach * 2 + 1);
      }
      a = b;
    }
    return a;
  };
  const around = blurred(height, 6);
  const damp = blurred(water, 2);
  const data = new Uint8Array(n * n * 4);
  for (let k = 0; k < n * n; k++) {
    data[k * 4] = clamp((around[k] - height[k]) / 9, 0, 1) * 255;
    data[k * 4 + 1] = clamp(damp[k] * 2, 0, 1) * 255;
  }
  const t = new THREE.DataTexture(data, n, n);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
