import * as THREE from 'three';
import { drawAir } from './air';
import { COMMON, MAX_CLEARINGS, MAX_LIGHTS, U } from './shared';
import { SKY_GLSL, skyUniforms } from './sky';

const SHADOW_SIZE = 2048;
const BLOOMS = 5;

const VERT = /* glsl */ `out vec2 vUv; void main(){ vUv=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }`;

const RAY = /* glsl */ `
uniform mat4 uInvViewProj; uniform highp sampler2D uDepth;
vec3 worldAt(vec2 uv,float z){ vec4 w=uInvViewProj*vec4(vec3(uv,z)*2.-1.,1.); return w.xyz/w.w; }
`;

const FOG_FRAG = /* glsl */ `
${COMMON}
${RAY}
uniform sampler2D uHistory; uniform mat4 uPrevViewProj; uniform float uFrame,uKeep,uSteps;
uniform vec4 uClearing[${MAX_CLEARINGS}]; uniform vec4 uThick; uniform float uFogAmount;
in vec2 vUv; out vec4 outColor;
float mistAt(vec3 p){
  float ground=landHeight(p.xz), h=p.y-ground;
  vec4 cov=textureLod(uCover,landUv(p.xz),2.);
  float dry=1.-cov.g*.94;
  vec2 w=uWind*uTime;
  float a=textureLod(uNoise,p.xz*.0031+p.y*vec2(.0021,.0013)-w*.0011,0.).r;
  float b=textureLod(uNoise,p.xz*.013+p.y*vec2(.011,-.017)-w*.0042,0.).g;
  float c=textureLod(uNoise,p.zx*.043+p.y*vec2(-.037,.031)+w*.007,0.).b;
  float wisps=smoothstep(.22,.86,a*.55+b*.35+c*.2);
  float valley=exp(-max(0.,p.y-41.)/17.)*.0195;
  float hug=exp(-max(0.,h)/5.5)*.014*smoothstep(170.,90.,p.y);
  float d=(valley+hug)*(.22+wisps*1.75);
  // Cloud that has caught on the shoulders of the mountains.
  float band=smoothstep(62.,8.,abs(p.y-(196.+a*42.)))*smoothstep(430.,760.,length(p.xz));
  d+=band*smoothstep(.45,.8,a*.5+b*.45+c*.12)*.017;
  d=(d+.00042)*uFogAmount*dry+cov.g*.00012;
  float t=length((p-uThick.xyz)*vec3(1.,1.6,1.))/max(uThick.w,.1);
  d+=smoothstep(1.1,.55,t)*.34*(.6+b*.6);
  for(int i=0;i<${MAX_CLEARINGS};i++){ vec4 k=uClearing[i]; if(k.w>0.) d*=mix(.015,1.,smoothstep(k.w*.75,k.w*1.1,distance(p,k.xyz)+(b-.5)*k.w*.3)); }
  return d;
}
float sunAt(vec3 p){
  vec4 q=uShadowMat*vec4(p,1.); vec3 s=q.xyz/q.w; vec2 e=abs(s.xy-.5);
  float canopy=1.-textureLod(uCover,landUv(p.xz),1.).a*.72*smoothstep(34.,12.,p.y-landHeight(p.xz));
  float edge=smoothstep(.5,.4,max(e.x,e.y));
  if(edge<=0.||s.z>1.) return canopy;
  return mix(canopy,step(s.z-.0015,textureLod(uShadow,s.xy,0.).r),edge);
}
void main(){
  float z=textureLod(uDepth,vUv,0.).r;
  vec3 end=worldAt(vUv,z), ray=end-uEye; float len=length(ray); vec3 dir=ray/len;
  float far=z>=1.?2600.:len;
  float jit=fract(ign(gl_FragCoord.xy)+uFrame*.61803);
  float g=dot(dir,uSunDir);
  float phase=.32+.55*pow(max(0.,g*.5+.5),3.)+1.5*pow(max(0.,g),14.);
  vec3 sum=vec3(0.); float trans=1., prev=0.;
  for(float i=0.;i<uSteps;i++){
    float k=(i+jit)/uSteps, next=far*pow((i+1.)/uSteps,2.1), t=far*pow(k,2.1);
    vec3 p=uEye+dir*t; float dt=next-prev; prev=next;
    float d=mistAt(p); if(d<.000001) continue;
    float a=1.-exp(-d*dt);
    float seen=sunAt(p);
    float under=textureLod(uCover,landUv(p.xz),1.).a*smoothstep(24.,4.,p.y-landHeight(p.xz));
    vec3 s=uFogCol*mix(1.,.42,under)+uSunCol*seen*phase*.3;
    for(int l=0;l<${MAX_LIGHTS};l++){ vec4 L=uLightAt[l]; if(L.w<=0.) continue; float q=distance(p,L.xyz); if(q<L.w){ float f=1.-q/L.w; s+=uLightCol[l]*f*f*.32/(1.+q*q*.3); } }
    sum+=trans*a*s; trans*=1.-a;
    if(trans<.012) break;
  }
  vec4 now=vec4(sum,trans);
  // Fog has no single depth, so history is followed at a typical distance along the ray.
  vec4 q=uPrevViewProj*vec4(uEye+dir*min(far,140.),1.); vec2 was=q.xy/q.w*.5+.5;
  if(q.w>0.&&all(greaterThan(was,vec2(0.)))&&all(lessThan(was,vec2(1.)))){
    vec4 old=textureLod(uHistory,was,0.);
    float gap=abs(old.a-now.a);
    now=mix(now,old,uKeep*smoothstep(.45,.1,gap));
  }
  outColor=now;
}`;

const COMPOSE_FRAG = /* glsl */ `
${COMMON}
${RAY}
${SKY_GLSL}
uniform sampler2D uColor,uFog; uniform vec2 uFogSize; uniform float uNear,uFar;
in vec2 vUv; out vec4 outColor;
float lin(float z){ return uNear*uFar/(uFar-z*(uFar-uNear)); }
vec4 fogFor(float here){
  vec2 g=vUv*uFogSize-.5, f=fract(g); g=floor(g);
  vec4 sum=vec4(0.); float all=0.;
  for(int j=0;j<2;j++) for(int i=0;i<2;i++){
    vec2 uv=(g+vec2(i,j)+.5)/uFogSize;
    float w=(i==0?1.-f.x:f.x)*(j==0?1.-f.y:f.y)+.02;
    float there=lin(textureLod(uDepth,uv,0.).r);
    w/=.03+abs(there-here)/here;
    sum+=textureLod(uFog,uv,0.)*w; all+=w;
  }
  return sum/all;
}
// Where things meet they darken each other: grass at a root, stone on moss, moss in a crack.
float crevice(float z,vec2 px){
  float here=lin(z); if(here>70.) return 1.;
  vec3 p=worldAt(vUv,z);
  vec3 a=worldAt(vUv+vec2(px.x,0.),textureLod(uDepth,vUv+vec2(px.x,0.),0.).r)-p, b=p-worldAt(vUv-vec2(px.x,0.),textureLod(uDepth,vUv-vec2(px.x,0.),0.).r);
  vec3 c=worldAt(vUv+vec2(0.,px.y),textureLod(uDepth,vUv+vec2(0.,px.y),0.).r)-p, d=p-worldAt(vUv-vec2(0.,px.y),textureLod(uDepth,vUv-vec2(0.,px.y),0.).r);
  vec3 n=normalize(cross(dot(a,a)<dot(b,b)?a:b,dot(c,c)<dot(d,d)?c:d));
  float turn=ign(gl_FragCoord.xy)*6.283, reach=clamp(.62/here,.004,.16), sum=0.;
  for(int i=0;i<10;i++){
    float k=(float(i)+.6)/10.; vec2 o=vec2(cos(turn),sin(turn))*reach*k; turn+=2.4; o.y*=px.y/px.x;
    vec2 uv=vUv+o; vec3 q=worldAt(uv,textureLod(uDepth,uv,0.).r)-p; float l=length(q);
    sum+=max(0.,dot(n,q)/max(l,.02)-.12)*smoothstep(1.3,.35,l);
  }
  return mix(clamp(1.-sum*.21,.25,1.),1.,smoothstep(40.,70.,here));
}
void main(){
  float z=textureLod(uDepth,vUv,0.).r, near=z, far=z;
  vec2 px=1./vec2(textureSize(uDepth,0));
  for(int i=0;i<4;i++){ vec2 o=vec2(float(i&1)*2.-1.,float(i>>1)*2.-1.)*px; float q=textureLod(uDepth,vUv+o,0.).r; near=min(near,q); far=max(far,q); }
  vec4 over=textureLod(uColor,vUv,0.);
  if(z<1.) over.rgb*=crevice(z,px);
  if(far<1.){ vec4 fog=fogFor(lin(z)); outColor=vec4(over.rgb*fog.a+fog.rgb,1.); return; }
  // A pixel on the skyline is part leaf, part sky, and the sky part has all the fog in front of it.
  vec3 sky=skyColor(normalize(worldAt(vUv,1.)-uEye));
  vec4 back=fogFor(lin(1.));
  sky=sky*back.a+back.rgb;
  if(near>=1.){ outColor=vec4(sky*(1.-over.a)+over.rgb,1.); return; }
  vec4 fog=fogFor(lin(near));
  outColor=vec4(over.rgb*fog.a+fog.rgb*over.a+sky*(1.-over.a),1.);
}`;

const DOWN_FRAG = /* glsl */ `
uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uFirst; in vec2 vUv; out vec4 outColor;
vec3 tap(vec2 o){ vec3 c=texture(uSrc,vUv+o*uTexel).rgb; if(uFirst>.5){ float l=max(c.r,max(c.g,c.b)); c*=smoothstep(.55,2.2,l)/(1.+l*.12); } return c; }
void main(){ outColor=vec4((tap(vec2(0.))*4.+tap(vec2(1.,1.))+tap(vec2(-1.,1.))+tap(vec2(1.,-1.))+tap(vec2(-1.,-1.)))/8.,1.); }`;

const UP_FRAG = /* glsl */ `
uniform sampler2D uSrc; uniform vec2 uTexel; in vec2 vUv; out vec4 outColor;
void main(){ vec3 c=vec3(0.); for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++) c+=texture(uSrc,vUv+vec2(i,j)*uTexel).rgb*float((2-abs(i))*(2-abs(j))); outColor=vec4(c/16.,1.); }`;

const FINAL_FRAG = /* glsl */ `
uniform sampler2D uSrc,uBloom; uniform float uTime,uFade,uExposure; uniform vec3 uFadeCol; in vec2 vUv; out vec4 outColor;
vec3 film(vec3 x){ x*=.82; return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
float luma(vec3 c){ float l=dot(c,vec3(.3,.55,.15)); return l/(l+.4); }
// Fog is laid on after the scene's own antialiasing, which roughens edges again. This is FXAA, to settle them.
vec3 settled(){
  vec2 px=1./vec2(textureSize(uSrc,0));
  vec3 m=texture(uSrc,vUv).rgb;
  float a=luma(texture(uSrc,vUv+vec2(-.5,-.5)*px).rgb), b=luma(texture(uSrc,vUv+vec2(.5,-.5)*px).rgb);
  float c=luma(texture(uSrc,vUv+vec2(-.5,.5)*px).rgb), d=luma(texture(uSrc,vUv+vec2(.5,.5)*px).rgb), e=luma(m);
  float lo=min(e,min(min(a,b),min(c,d))), hi=max(e,max(max(a,b),max(c,d)));
  if(hi-lo<max(.03,hi*.09)) return m;
  vec2 dir=vec2((c+d)-(a+b),(a+c)-(b+d));
  dir=clamp(dir/(min(abs(dir.x),abs(dir.y))+max((a+b+c+d)*.03,.008)),-8.,8.)*px;
  vec3 A=.5*(texture(uSrc,vUv+dir*(1./3.-.5)).rgb+texture(uSrc,vUv+dir*(2./3.-.5)).rgb);
  vec3 B=A*.5+.25*(texture(uSrc,vUv-dir*.5).rgb+texture(uSrc,vUv+dir*.5).rgb);
  float l=luma(B); return l<lo||l>hi?A:B;
}
void main(){
  vec3 c=settled(), b=texture(uBloom,vUv).rgb;
  c=(c+b*.34)*uExposure;
  vec2 q=vUv-.5; c*=1.-dot(q,q)*.42;
  c=film(c);
  float l=dot(c,vec3(.3,.55,.15));
  // Slate-blue shadows and bare, pale lights. Whatever is truly warm keeps all of its warmth, and so stands out.
  float warm=smoothstep(.02,.22,c.r-c.b);
  c=mix(c*mix(vec3(.8,.99,1.12),vec3(.95,1.,1.03),smoothstep(.03,.6,l)),c,warm*.8);
  c=mix(vec3(l),c,mix(.86,1.06,warm));
  c=mix(c,c*c*(3.-2.*c),.22);
  c=pow(max(c,0.),vec3(1./2.2));
  c+=(fract(sin(dot(gl_FragCoord.xy+fract(uTime)*61.,vec2(12.9898,78.233)))*43758.5453)-.5)*.011;
  c=mix(c,uFadeCol,uFade);
  outColor=vec4(c,1.);
}`;

export interface Quality {
  scale: number;
  fogScale: number;
  fogSteps: number;
  samples: number;
}

export const QUALITY: Record<'low' | 'medium' | 'high', Quality> = {
  low: { scale: 0.6, fogScale: 0.4, fogSteps: 18, samples: 0 },
  medium: { scale: 0.85, fogScale: 0.4, fogSteps: 26, samples: 2 },
  high: { scale: 1, fogScale: 0.5, fogSteps: 36, samples: 4 },
};

export class Pipeline {
  readonly renderer: THREE.WebGLRenderer;
  readonly final = { uFade: { value: 1 }, uFadeCol: { value: new THREE.Color(0, 0, 0) }, uExposure: { value: 1 } };
  /** Whatever has no surface, drawn over the fog. */
  readonly air = new THREE.Scene();
  private quality: Quality = QUALITY.high;
  private readonly quad = new THREE.Mesh(new THREE.BufferGeometry(), undefined as unknown as THREE.Material);
  private readonly flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private scene!: THREE.WebGLRenderTarget;
  private lit!: THREE.WebGLRenderTarget;
  private fog!: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private blooms: THREE.WebGLRenderTarget[] = [];
  private readonly shadow: THREE.WebGLRenderTarget;
  private readonly sunCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 500);
  private readonly invViewProj = { value: new THREE.Matrix4() };
  private readonly prevViewProj = { value: new THREE.Matrix4() };
  private readonly viewProj = new THREE.Matrix4();
  private readonly fogMat: THREE.ShaderMaterial;
  private readonly composeMat: THREE.ShaderMaterial;
  private readonly downMat: THREE.ShaderMaterial;
  private readonly upMat: THREE.ShaderMaterial;
  private readonly finalMat: THREE.ShaderMaterial;
  private frame = 0;
  private shadowAge = 99;
  private readonly shadowAt = new THREE.Vector3(1e9, 0, 0);
  private readonly shadowSun = new THREE.Vector3();
  size = new THREE.Vector2(1, 1);

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', depth: false, stencil: false });
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.quad.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad.frustumCulled = false;
    const depth = new THREE.DepthTexture(SHADOW_SIZE, SHADOW_SIZE, THREE.UnsignedIntType);
    this.shadow = new THREE.WebGLRenderTarget(SHADOW_SIZE, SHADOW_SIZE, { depthTexture: depth, format: THREE.RedFormat });
    U.uShadow.value = depth;
    U.uShadowTexel.value = 1 / SHADOW_SIZE;
    const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, extra: THREE.ShaderMaterialParameters = {}) =>
      new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, glslVersion: THREE.GLSL3, ...extra });
    const tex = () => ({ value: null as THREE.Texture | null });
    this.fogMat = pass(FOG_FRAG, {
      ...U, uInvViewProj: this.invViewProj, uPrevViewProj: this.prevViewProj, uDepth: tex(), uHistory: tex(),
      uFrame: { value: 0 }, uKeep: { value: 0.88 }, uSteps: { value: 32 },
    });
    this.composeMat = pass(COMPOSE_FRAG, {
      ...U, ...skyUniforms, uInvViewProj: this.invViewProj, uDepth: tex(), uColor: tex(), uFog: tex(),
      uFogSize: { value: new THREE.Vector2() }, uNear: { value: 0.1 }, uFar: { value: 1 },
    });
    this.downMat = pass(DOWN_FRAG, { uSrc: tex(), uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
    this.upMat = pass(UP_FRAG, { uSrc: tex(), uTexel: { value: new THREE.Vector2() } }, { blending: THREE.AdditiveBlending, transparent: true });
    this.finalMat = pass(FINAL_FRAG, { ...this.final, uTime: U.uTime, uSrc: tex(), uBloom: tex() });
  }

  resize(width: number, height: number, quality: Quality) {
    this.quality = quality;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.size.set(width, height);
    const w = Math.max(16, Math.round(width * quality.scale));
    const h = Math.max(16, Math.round(height * quality.scale));
    for (const t of [this.scene, this.lit, ...(this.fog ?? []), ...this.blooms]) t?.dispose();
    const half = { type: THREE.HalfFloatType, depthBuffer: false } as const;
    this.scene = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType, samples: quality.samples, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType),
    });
    this.lit = new THREE.WebGLRenderTarget(w, h, half);
    const fw = Math.round(w * quality.fogScale);
    const fh = Math.round(h * quality.fogScale);
    this.fog = [new THREE.WebGLRenderTarget(fw, fh, half), new THREE.WebGLRenderTarget(fw, fh, half)];
    this.blooms = Array.from({ length: BLOOMS }, (_, i) => new THREE.WebGLRenderTarget(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1)), half));
  }

  private blit(mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.quad, this.flat);
  }

  /** `box` is the width of ground that gets sharp shadows. */
  private drawShadow(scene: THREE.Scene, focus: THREE.Vector3, box: number) {
    const sun = U.uSunDir.value;
    if (this.shadowAge++ < 3 && this.shadowAt.distanceTo(focus) < box * 0.03 && this.shadowSun.distanceTo(sun) < 0.004) return;
    this.shadowAge = 0;
    this.shadowAt.copy(focus);
    this.shadowSun.copy(sun);
    const cam = this.sunCam;
    cam.left = cam.bottom = -box / 2;
    cam.right = cam.top = box / 2;
    cam.position.copy(focus).addScaledVector(sun, 230);
    cam.lookAt(focus);
    cam.updateMatrixWorld();
    // Snapping to whole texels stops shadow edges from crawling as the bunny walks.
    const texel = box / SHADOW_SIZE;
    const p = focus.clone().applyMatrix4(cam.matrixWorldInverse);
    cam.translateX((p.x % texel) - 0);
    cam.translateY((p.y % texel) - 0);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    U.uShadowMat.value.makeScale(0.5, 0.5, 0.5).setPosition(0.5, 0.5, 0.5).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    U.uShadowBox.value = box;
    const kept: [THREE.Mesh, THREE.Material | THREE.Material[], boolean][] = [];
    scene.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh && !(o as THREE.Points).isPoints && !(o as THREE.Line).isLine) return;
      const depth = m.isMesh && !Array.isArray(m.material) ? (m.material.userData.shadow as THREE.Material | undefined) : undefined;
      kept.push([m, m.material, m.visible]);
      if (depth && !m.userData.noShadow) m.material = depth;
      else m.visible = false;
    });
    this.renderer.setRenderTarget(this.shadow);
    this.renderer.clear(true, true, false);
    this.renderer.render(scene, cam);
    for (const [m, mat, visible] of kept) {
      m.material = mat;
      m.visible = visible;
    }
  }

  render(scene: THREE.Scene, cam: THREE.PerspectiveCamera, focus: THREE.Vector3, shadowBox: number) {
    const r = this.renderer;
    r.info.reset();
    this.frame++;
    cam.updateMatrixWorld();
    U.uEye.value.setFromMatrixPosition(cam.matrixWorld);
    this.prevViewProj.value.copy(this.viewProj);
    this.viewProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.invViewProj.value.copy(this.viewProj).invert();
    this.drawShadow(scene, focus, shadowBox);

    r.setRenderTarget(this.scene);
    r.setClearColor(0x000000, 0);
    r.clear(true, true, false);
    r.render(scene, cam);

    const [now, old] = this.frame % 2 ? this.fog : [this.fog[1], this.fog[0]];
    const f = this.fogMat.uniforms;
    f.uDepth.value = this.scene.depthTexture;
    f.uHistory.value = old.texture;
    f.uFrame.value = this.frame % 64;
    f.uSteps.value = this.quality.fogSteps;
    this.blit(this.fogMat, now);

    const c = this.composeMat.uniforms;
    c.uDepth.value = this.scene.depthTexture;
    c.uColor.value = this.scene.texture;
    c.uFog.value = now.texture;
    c.uFogSize.value.set(now.width, now.height);
    c.uNear.value = cam.near;
    c.uFar.value = cam.far;
    this.blit(this.composeMat, this.lit);
    drawAir(r, this.air, cam, this.lit, this.scene.depthTexture, now.texture);

    let src: THREE.WebGLRenderTarget = this.lit;
    for (const [i, b] of this.blooms.entries()) {
      this.downMat.uniforms.uSrc.value = src.texture;
      this.downMat.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
      this.downMat.uniforms.uFirst.value = i === 0 ? 1 : 0;
      this.blit(this.downMat, b);
      src = b;
    }
    for (let i = BLOOMS - 1; i > 0; i--) {
      const b = this.blooms[i];
      this.upMat.uniforms.uSrc.value = b.texture;
      this.upMat.uniforms.uTexel.value.set(1 / b.width, 1 / b.height);
      this.blit(this.upMat, this.blooms[i - 1]);
    }
    this.finalMat.uniforms.uSrc.value = this.lit.texture;
    this.finalMat.uniforms.uBloom.value = this.blooms[0].texture;
    this.blit(this.finalMat, null);
  }
}
