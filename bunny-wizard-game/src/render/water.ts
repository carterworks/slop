import * as THREE from 'three';
import { BOG, RIVER } from '../world/places';
import { riverWidth } from '../world/land';
import { COMMON, LIGHTING, U } from './shared';
import { VEIL_GLSL, veilUniforms } from './veil';

/** Marks what must be drawn over a copy of the picture behind it, and says whether it is in sight. */
export const WATER = 'water';
export const waterUniforms = {
  uBehind: { value: null as THREE.Texture | null },
  uToScreen: { value: new THREE.Matrix4() },
};

export function water(): THREE.Mesh {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  /** Which way it runs, and how far across from bank to bank. */
  const run: number[] = [];
  const spots: THREE.Sphere[] = [];
  const index: number[] = [];
  const pts: { x: number; z: number; y: number; w: number }[] = [];
  for (let i = 1; i < RIVER.length; i++) {
    const [ax, az, ay] = RIVER[i - 1];
    const [bx, bz, by] = RIVER[i];
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 5);
    for (let k = i === 1 ? 0 : 1; k <= n; k++) {
      const t = k / n;
      pts.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, y: ay + (by - ay) * t, w: riverWidth((i - 1 + t) / (RIVER.length - 1)) + 4.5 });
    }
  }
  let along = 0;
  pts.forEach((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const sx = -(b.z - a.z) / l;
    const sz = (b.x - a.x) / l;
    if (i) along += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
    if (i % 4 === 0) spots.push(new THREE.Sphere(new THREE.Vector3(p.x, p.y, p.z), 24));
    const fall = Math.min(1, Math.max(0, (a.y - b.y) / l) * 1.6);
    for (const s of [-1, -0.33, 0.33, 1]) {
      pos.push(p.x + sx * p.w * s, p.y, p.z + sz * p.w * s);
      nor.push(0, 1, 0);
      uv.push(along, fall);
      run.push((b.x - a.x) / l, (b.z - a.z) / l, s);
    }
    if (i) for (let q = 0; q < 3; q++) { const c = i * 4 + q; index.push(c - 4, c - 3, c, c - 3, c + 1, c); }
  });
  const base = pos.length / 3;
  pos.push(BOG.x, BOG.level, BOG.z);
  nor.push(0, 1, 0);
  uv.push(0, -1);
  run.push(0, 0, 0);
  spots.push(new THREE.Sphere(new THREE.Vector3(BOG.x, BOG.level, BOG.z), BOG.r * 1.25));
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    pos.push(BOG.x + Math.sin(a) * BOG.r * 1.25, BOG.level, BOG.z + Math.cos(a) * BOG.r * 1.25);
    nor.push(0, 1, 0);
    uv.push(0, -1);
    run.push(0, 0, 0);
    if (i) index.push(base, base + i, base + i + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.setAttribute('aRun', new THREE.Float32BufferAttribute(run, 3));
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent: true, blending: THREE.NoBlending, side: THREE.DoubleSide,
    uniforms: { ...U, ...veilUniforms, ...waterUniforms }, vertexShader: VERTEX, fragmentShader: FRAGMENT,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  mesh.userData[WATER] = (view: THREE.Frustum, eye: THREE.Vector3) => spots.some((q) => q.center.distanceTo(eye) < 900 && view.intersectsSphere(q));
  return mesh;
}

const VERTEX = /* glsl */ `
in vec3 aRun; out vec3 vP; out vec3 vRun; out vec2 vUv;
void main(){ vP=position; vRun=aRun; vUv=uv; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`;

const FRAGMENT = /* glsl */ `
${COMMON}
${LIGHTING}
${VEIL_GLSL}
uniform sampler2D uBehind; uniform mat4 uToScreen;
in vec3 vP; in vec3 vRun; in vec2 vUv; out vec4 outColor;
vec3 toScreen(vec3 p){ vec4 q=uToScreen*vec4(p,1.); return q.xyz/max(q.w,.0001)*.5+.5; }
/** One layer of rings spreading from drops: how high the water stands, by its slope. */
vec2 drops(vec2 q,float t){
  vec2 c=floor(q), sum=vec2(0.);
  float h=hash12(c), k=fract(t+h), id=floor(t+h);
  vec2 d=fract(q)-.5-(vec2(hash12(c+id*7.+3.),hash12(c+id*3.+11.))-.5)*.5; float r=length(d);
  float wave=sin((r-k*.42)*62.)*smoothstep(.07,.0,abs(r-k*.42))*(1.-k)*(1.-k);
  return d/max(r,.001)*wave*step(r,.48);
}
/** Goes along the reflected ray across the picture. Gives where it struck, and how sure that is. */
vec3 mirror(vec3 p,vec3 r,float jit){
  float t=.25, step_=.35; vec3 hit=vec3(0.);
  for(int i=0;i<18;i++){
    float was=t; t+=step_*(.6+jit*.8); step_*=1.38;
    vec3 s=toScreen(p+r*t);
    if(any(lessThan(s,vec3(0.)))||any(greaterThan(s,vec3(1.)))) break;
    float here=veilLine(s.z), there=veilLine(textureLod(uVeilDepth,s.xy,0.).r);
    if(here>there&&here-there<step_*1.6+.4){
      float a=was, b=t;
      for(int j=0;j<5;j++){ float m=(a+b)*.5; vec3 q=toScreen(p+r*m); if(veilLine(q.z)>veilLine(textureLod(uVeilDepth,q.xy,0.).r)) b=m; else a=m; }
      vec3 q=toScreen(p+r*b); vec2 e=smoothstep(vec2(0.),vec2(.07),q.xy)*smoothstep(vec2(1.),vec2(.93),q.xy);
      hit=vec3(q.xy,e.x*e.y); break;
    }
  }
  return hit;
}
void main(){
  vec3 p=vP; float behind=veilBehind();
  if(gl_FragCoord.z>behind) discard;
  float deep=p.y-landHeight(p.xz); if(deep<-.05) discard;
  { vec2 q=p.xz-uTrench.xy; float k=dot(q,uTrench.zw); if(k>0.&&k<uTrenchSize.x&&abs(q.x*uTrench.w-q.y*uTrench.z)<uTrenchSize.y) discard; }
  vec3 v=uEye-p; float far=length(v); v/=max(far,.001);
  float t=uTime, still=step(vUv.y,-.5), fall=max(vUv.y,0.), tumble=smoothstep(.16,.7,fall);
  vec2 run=vRun.xy/max(length(vRun.xy),.001)*(1.-still), across=vec2(-run.y,run.x);
  // Slack at the banks and quick down the middle.
  float pace=(1.-vRun.z*vRun.z*.8)*(1.-still);
  // Two copies of the ripples slide past each other, so the flow never visibly repeats.
  float ph=fract(t*.21), ph2=fract(t*.21+.5), swap=abs(ph*2.-1.); vec2 go=run*pace*7.;
  vec2 lie=mix(vec2(dot(p.xz,run)*.62,dot(p.xz,across)),p.xz,still), slide=vec2(pace*7.*.62,0.);
  vec2 drift=uWind*t*.05*(.4+still);
  vec4 a=mix(texture(uNoise,(lie-slide*ph)*.17+drift*.3),texture(uNoise,(lie-slide*ph2)*.17+.37+drift*.3),swap);
  vec4 b=mix(texture(uNoise,(lie-slide*ph)*.53-drift),texture(uNoise,(lie-slide*ph2)*.53+.61-drift),swap);
  vec4 c=texture(uNoise,p.xz*1.7+drift*3.-go*t*.12);
  float gust=smoothstep(.3,.75,texture(uNoise,p.xz*.011-uWind*t*.02).g);
  float chop=mix(mix(.34,.55,pace),.05+.13*gust,still)*mix(1.,.24,smoothstep(4.,45.,far))+fall*1.2;
  vec2 slope=((a.gb-.5)*.75+(b.gb-.5)*.45+(c.gb-.5)*.16)*chop;
  float raining=smoothstep(.7,1.,uWet)*smoothstep(26.,6.,far);
  if(raining>0.) slope+=(drops(p.xz*2.3,t*1.1)+drops(p.xz*3.7+5.3,t*1.3+.4)*.7+drops(p.xz*1.3+9.1,t*.8+.7))*.3*raining;
  vec3 n=normalize(vec3(-slope.x,1.,-slope.y));
  float nv=clamp(dot(n,v),0.,1.);
  // ---- What lies under it
  vec2 uv=gl_FragCoord.xy/uVeilSize;
  float mine=veilLine(gl_FragCoord.z), flat_=max(0.,veilLine(behind)-mine);
  vec2 bend=toScreen(p+vec3(slope.x,0.,slope.y)*min(flat_,1.2)*.38).xy-toScreen(p).xy;
  float there=textureLod(uVeilDepth,uv+bend,0.).r;
  if(there<gl_FragCoord.z){ bend=vec2(0.); there=behind; }
  float path=max(0.,veilLine(there)-mine)*far/max(mine,.01);
  path=min(path,deep*3.5+.4);
  vec3 bed=textureLod(uBehind,uv+bend,0.).rgb;
  vec3 floor_=p-v*path;
  float seen=sunSeen(p);
  vec4 net=texture(uNoise,floor_.xz*.42+slope*.5+t*.021), net2=texture(uNoise,floor_.zx*.47-t*.018+slope*.4);
  float light=pow(clamp(1.-abs(net.g-net2.b)*4.5,0.,1.),5.);
  bed*=1.+light*smoothstep(0.,.25,path)*smoothstep(1.8,.3,path)*(.35+seen*1.5)*(1.-uNight*.8)*.8;
  // Peat takes the blue first, then the green, so a hand's depth is tea and a metre is black.
  vec3 left=exp(-path*mix(vec3(.85,1.12,1.6),vec3(1.7,2.05,2.6),still));
  float shade=textureLod(uCover,landUv(p.xz),2.).a;
  vec3 day=(uSkyCol*mix(1.,.5,shade)+uSunCol*seen*.35);
  vec4 veil=veilAt(gl_FragCoord.z,behind);
  vec3 peat=vec3(.0125,.0115,.0085)*day*(1.-left.g)*veil.a+veil.rgb*(1.-left.g)*.6;
  // ---- What lies on it
  vec3 r=reflect(-v,normalize(vec3(n.x,n.y*(1.+smoothstep(20.,120.,far)),n.z))); r.y=abs(r.y)+.004; r=normalize(r);
  float roof=textureLod(uCover,landUv(p.xz+r.xz/max(r.y,.14)*7.),3.).a*smoothstep(.95,.2,r.y);
  vec3 above=skyMirror(r)*mix(vec3(1.),vec3(.2,.25,.24),min(1.,roof*1.35));
  above=above*veil.a+veil.rgb;
  float jit=grain();
  vec3 hit=mirror(p,r,jit);
  above=mix(above,textureLod(uBehind,hit.xy,0.).rgb,hit.z);
  float shine=.02+.98*pow(1.-nv,5.);
  vec3 soft=vec3(0.), hard=vec3(0.); lamps(p,n,v,.4,.09,soft,hard);
  vec3 spark=(uSunCol*seen*ggx(n,v,uSunDir,.1)*PI+hard*PI)*(.02+.98*pow(1.-clamp(dot(v,normalize(v+uSunDir)),0.,1.),5.));
  // ---- Foam: where it breaks on a bank or a stone, and where it falls
  float edge=min(deep*1.6,flat_*1.1);
  vec4 e=texture(uNoise,p.xz*4.3-go*t*.31);
  float lace=mix(a.b,b.g,.5)*.45+c.b*.3+e.g*.25;
  float bubbles=smoothstep(.13,.03,abs(texture(uNoise,p.xz*1.1-go*t*.1).a-.36))*.5+.5;
  float foam=smoothstep(.2,.03,edge)*smoothstep(.5,.6,lace+.09*smoothstep(.2,0.,edge))*(.3+pace)*(1.-still);
  foam+=smoothstep(.68,.84,a.g*.4+b.b*.3+e.r*.3+fall*.8)*pace*.35;
  // Falling water draws out into threads that all go at one speed, and tears as it steepens.
  vec2 lane=vec2(dot(p.xz,across),vUv.x);
  float thread=texture(uNoise,lane*vec2(.31,.07)-vec2(0.,t*.31)).b*.3+texture(uNoise,lane*vec2(.83,.21)-vec2(.3,t*.94)).g*.34+texture(uNoise,lane*vec2(2.1,.62)-vec2(.7,t*2.8)).r*.36;
  thread=smoothstep(.56-.24*fall,.76-.14*fall,thread+smoothstep(.35,.0,edge)*.05)*mix(.55+.6*lace,1.,fall*.6);
  foam=mix(foam*bubbles,thread,tumble); foam=clamp(foam,0.,1.);
  foam+=still*smoothstep(.12,.0,edge)*smoothstep(.45,.6,b.g)*.12;
  vec3 white=(day*.62+soft*.4)*mix(.8,1.,c.g);
  // ----
  vec3 col=bed*left+peat+soft*vec3(.02,.016,.01)*veil.a;
  col=mix(col,above,shine*mix(1.,.35,tumble))+spark*veil.a;
  col=mix(col,white*veil.a+veil.rgb,foam*.85);
  vec3 dry=textureLod(uBehind,uv,0.).rgb;
  col=mix(dry*mix(1.,.72,smoothstep(-.05,.02,deep)),col,smoothstep(0.,.07,min(deep+.01,flat_+.01)));
  outColor=vec4(clamp(col,0.,64.),1.);
}`;
