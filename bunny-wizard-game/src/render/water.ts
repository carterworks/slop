import * as THREE from 'three';
import { BOG, RIVER } from '../world/places';
import { riverWidth } from '../world/land';
import { litMaterial } from './shared';

export function water(): THREE.Mesh {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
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
    const fall = Math.min(1, Math.max(0, (a.y - b.y) / l) * 1.6);
    for (const s of [-1, -0.33, 0.33, 1]) {
      pos.push(p.x + sx * p.w * s, p.y, p.z + sz * p.w * s);
      nor.push(0, 1, 0);
      uv.push(along, fall);
    }
    if (i) for (let q = 0; q < 3; q++) { const c = i * 4 + q; index.push(c - 4, c - 3, c, c - 3, c + 1, c); }
  });
  const base = pos.length / 3;
  pos.push(BOG.x, BOG.level, BOG.z);
  nor.push(0, 1, 0);
  uv.push(0, -1);
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    pos.push(BOG.x + Math.sin(a) * BOG.r * 1.25, BOG.level, BOG.z + Math.cos(a) * BOG.r * 1.25);
    nor.push(0, 1, 0);
    uv.push(0, -1);
    if (i) index.push(base, base + i, base + i + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  const m = litMaterial({ transparent: true, side: THREE.DoubleSide, fragment: WATER });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  return mesh;
}

const WATER = /* glsl */ `
  float deep=p.y-landHeight(p.xz); if(deep<-.02) discard;
  { vec2 q=p.xz-uTrench.xy; float k=dot(q,uTrench.zw); if(k>0.&&k<uTrenchSize.x&&abs(q.x*uTrench.w-q.y*uTrench.z)<uTrenchSize.y) discard; }
  deep+=(texture(uNoise,p.xz*.35).b-.5)*.16*smoothstep(.5,.0,deep); float still=step(vUv.y,-.5), fall=max(vUv.y,0.), t=uTime;
  vec2 flow=still>.5?vec2(t*.012,t*.008):vec2(0.);
  // Two copies of the ripples slide past each other, so the flow never visibly repeats.
  float ph=fract(t*.16), ph2=fract(t*.16+.5); vec2 dir=still>.5?vec2(0.):vec2(-.35,.94)*1.5;
  vec4 a=texture(uNoise,(p.xz-dir*ph*4.)*.21+flow), b=texture(uNoise,(p.xz-dir*ph2*4.)*.21+.37-flow);
  vec4 rip=mix(a,b,abs(ph*2.-1.));
  vec4 fine=texture(uNoise,p.xz*.83+vec2(t*.03,-t*.021)-dir*t*.05);
  float rough=mix(.09,.2,1.-still)*mix(1.,.35,smoothstep(8.,60.,distance(uEye,p)))+fall;
  n=normalize(vec3((rip.g-.5)*rough+(fine.b-.5)*rough*.55,1.,(rip.b-.5)*rough+(fine.g-.5)*rough*.55));
  float rings=0.;
  if(uWet>.7){ vec2 q=p.xz*1.6; vec2 c=floor(q); float h=hash12(c), k=fract(t*.9+h); float r=length(fract(q)-.5-(vec2(hash12(c+7.),hash12(c+3.))-.5)*.5); rings=smoothstep(.05,.0,abs(r-k*.4))*(1.-k); n.xz+=rings*.5; n=normalize(n); }
  vec3 v=normalize(uEye-p), r=reflect(-v,n); r.y=abs(r.y);
  float fres=.03+.97*pow(clamp(1.-dot(n,v),0.,1.),5.);
  float hid=textureLod(uCover,landUv(p.xz+r.xz/max(r.y,.12)*7.),3.).a*smoothstep(.95,.25,r.y);
  vec3 sky=mix(uHorizon,uZenith,pow(r.y,.6))*.9+uSunCol*(pow(max(0.,dot(r,uSunDir)),260.)*5.+pow(max(0.,dot(r,uSunDir)),12.)*.12);
  sky=mix(sky,uSkyCol*vec3(.07,.09,.075),min(1.,hid*1.4)); sky*=.72;
  vec3 body=mix(vec3(.05,.06,.045),vec3(.006,.013,.014),smoothstep(.0,1.2,deep))*(uSkyCol+uSunCol*.18)*mix(1.4,.8,still);
  float foam=smoothstep(.55,.85,rip.r*.55+fine.b*.35+fall*.9+smoothstep(.22,.0,deep)*(1.-still)*.2);
  // Where it falls it breaks into threads, thinner toward the banks.
  float thread=texture(uNoise,vec2(p.x*.16+p.z*.05,p.y*.035+t*.33)).b*.6+texture(uNoise,vec2(p.x*.41,p.y*.09+t*.61)).g*.5;
  float tumble=smoothstep(.12,.5,fall);
  foam=mix(foam,smoothstep(.42,.85,thread)*smoothstep(.0,.9,deep),tumble);
  foam*=max(smoothstep(.05,.5,fall),(1.-still)*smoothstep(.3,.08,deep)*smoothstep(.0,.08,deep)*smoothstep(.5,.72,texture(uNoise,p.xz*vec2(.37,.6)-dir*t*.13).b)*.55);
  glow=mix(body,sky,fres)+lamps(p,n,.6)*vec3(.12,.16,.13)+foam*(uSkyCol*.8+uSunCol*.3)*.8+rings*uSkyCol*.12;
  albedo=vec3(0.); alpha=clamp(smoothstep(0.,mix(.3,1.2,tumble),deep)*mix(.72,.97,smoothstep(.1,1.1,deep))*mix(1.,.5,tumble)+foam*mix(1.,.75,tumble)+fres*.4*(1.-tumble)*smoothstep(.0,.25,deep),0.,1.);
`;
