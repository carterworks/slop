import * as THREE from 'three';
import { hash2 } from '../core/math';
import type { Rgb } from './kit';
import { CASCADES, litMaterial, type Uniforms } from './shared';

const N = 64;
const CELLS = 11;
const eye = new THREE.Vector3();
const wearer = new THREE.Vector3();

/** A tiling block of strands: how near the middle of one, which one, and two slow drifts that part the coat. */
const strands = (() => {
  let made: THREE.Data3DTexture | null = null;
  return () => {
    if (made) return made;
    const data = new Uint8Array(N * N * N * 4);
    const spot = (i: number, j: number, k: number, s: number) => hash2(i + j * CELLS, k, 400 + s);
    const dot = new Float32Array(CELLS ** 3 * 3).map((_, q) => { const c = Math.floor(q / 3); return 0.15 + 0.7 * spot(c % CELLS, Math.floor(c / CELLS) % CELLS, Math.floor(c / CELLS ** 2), q % 3); });
    const drift = (x: number, y: number, z: number, s: number) => {
      const n = 5;
      const [fx, fy, fz] = [(x / N) * n, (y / N) * n, (z / N) * n];
      const [i, j, k] = [Math.floor(fx), Math.floor(fy), Math.floor(fz)];
      const e = (t: number) => t * t * (3 - 2 * t);
      const [u, v, w] = [e(fx - i), e(fy - j), e(fz - k)];
      let sum = 0;
      for (let c = 0; c < 8; c++) sum += hash2(((i + (c & 1)) % n) + ((j + ((c >> 1) & 1)) % n) * n, (k + (c >> 2)) % n, s) * (c & 1 ? u : 1 - u) * (c & 2 ? v : 1 - v) * (c & 4 ? w : 1 - w);
      return sum;
    };
    for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const [px, py, pz] = [(x / N) * CELLS, (y / N) * CELLS, (z / N) * CELLS];
      const [ix, iy, iz] = [Math.floor(px), Math.floor(py), Math.floor(pz)];
      let near = 9;
      let who = 0;
      for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const q = ((ix + a + CELLS) % CELLS) + ((iy + b + CELLS) % CELLS) * CELLS + ((iz + c + CELLS) % CELLS) * CELLS * CELLS;
        const d = (ix + a + dot[q * 3] - px) ** 2 + (iy + b + dot[q * 3 + 1] - py) ** 2 + (iz + c + dot[q * 3 + 2] - pz) ** 2;
        if (d < near) { near = d; who = q; }
      }
      const o = (x + N * (y + N * z)) * 4;
      data[o] = Math.min(255, Math.sqrt(near) * 255);
      data[o + 1] = hash2(who, 9, 77) * 255;
      data[o + 2] = drift(x, y, z, 31) * 255;
      data[o + 3] = drift(x, y, z, 32) * 255;
    }
    made = new THREE.Data3DTexture(data, N, N, N);
    made.wrapS = made.wrapT = made.wrapR = THREE.RepeatWrapping;
    made.minFilter = THREE.LinearMipmapLinearFilter;
    made.magFilter = THREE.LinearFilter;
    made.generateMipmaps = true;
    made.needsUpdate = true;
    return made;
  };
})();

export interface FurOptions {
  /** How many layers it has up close. */
  shells: number;
  /** Metres within which it keeps them all. */
  near?: number;
  /** Strands to the metre. */
  fine: number;
  /** How far tips take the pale of the coat, 0 to 1. */
  ticked?: number;
  skinned?: boolean;
  /** How far light runs along the hairs. Short coats want little. */
  sheen?: number;
  /** Skin the sun shines through, as in ears, 0 to 1. */
  thin?: number;
  uniforms?: Uniforms;
  /** As for any lit material. */
  lift?: number;
  head?: string;
  /** May move `p` and turn `n` and `comb`, all in the world, before the coat stands on them. */
  vertex?: string;
}

/** For any lit material whose mesh hangs on bones. Each point follows two at most. */
export const SKIN = {
  vertexHead: /* glsl */ `
    uniform mat4 bindMatrix, bindMatrixInverse; uniform highp sampler2D boneTexture;
    mat4 boneAt(float i){ int w=textureSize(boneTexture,0).x, j=int(i)*4; ivec2 q=ivec2(j-j/w*w,j/w);
      return mat4(texelFetch(boneTexture,q,0),texelFetch(boneTexture,q+ivec2(1,0),0),texelFetch(boneTexture,q+ivec2(2,0),0),texelFetch(boneTexture,q+ivec2(3,0),0)); }`,
  vertex: /* glsl */ `
    mat4 S=bindMatrixInverse*(boneAt(skinIndex.x)*skinWeight.x+boneAt(skinIndex.y)*skinWeight.y)*bindMatrix;
    p=(M*S*vec4(position,1.)).xyz; n=normalize(mat3(M)*mat3(S)*normal);`,
};

/** What the sky, the sun and the lamps give a point on fur. Told once a corner, because a coat is drawn many times over. */
const CORNER_LIGHT = /* glsl */ `
float seenFrom(vec3 p){
  float canopy=1.-textureLod(uCover,landUv(p.xz),0.).a*.8;
  for(int c=0;c<${CASCADES};c++){
    vec3 s=(uShadowMats[c]*vec4(p,1.)).xyz, z=uShadowSize[c]; vec2 e=abs(s.xy-.5);
    if(max(e.x,e.y)>.47||s.z>1.||s.z<0.) continue;
    float lit=0.; for(int i=0;i<4;i++){
      float a=float(i)*2.4; vec2 o=s.xy+vec2(cos(a),sin(a))*(.5+float(i)*.6)/z.z;
      lit+=step(s.z-(.05+z.x/z.z*1.6)/z.y,textureLod(uShadow,vec2((o.x+float(c))/${CASCADES}.,o.y),0.).r);
    }
    return lit/4.;
  }
  return canopy;
}
vec3 aroundIt(vec3 p,vec3 n){
  vec4 cov=textureLod(uCover,landUv(p.xz),0.); float under=cov.a*smoothstep(26.,0.,p.y-landHeight(p.xz));
  vec3 bounce=mix(uGroundCol,uSkyCol*.8+uSunCol*.1,cov.r*.8), sum=mix(bounce,uSkyCol,n.y*.5+.5)*mix(1.,.62,under);
  for(int i=0;i<10;i++){ float r=uLightAt[i].w; if(r<=0.) continue; vec3 d=uLightAt[i].xyz-p; float l=length(d); if(l>r) continue;
    float f=1.-l/r; sum+=uLightCol[i]*f*f/(1.+l*l*.12)*max(0.,(dot(n,d/max(l,.05))+.5)/1.5); }
  return sum;
}`;

/**
 * A coat of fur drawn as shells, outermost first so that what lies beneath is mostly skipped. The geometry comes from
 * `furred`: its colour is the coat's, and `aFur` is the way it is combed and how long it is.
 */
export function furMaterial(o: FurOptions): THREE.ShaderMaterial {
  const layer = 'float h=1.-float(gl_InstanceID)/(uShells-1.), len=aFur.w;';
  const shells = { value: o.shells };
  const stand = `${o.skinned ? SKIN.vertex : ''} vec3 comb=mat3(M)*${o.skinned ? 'mat3(S)*' : ''}aFur.xyz; ${o.vertex ?? ''}`;
  const m = litMaterial({
    shadow: false, unlit: true,
    uniforms: { uStrands: { value: strands() }, uShells: shells, ...o.uniforms },
    head: o.head,
    attributes: { aFur: 'vec4' },
    pass: { vT: 'vec3', vRoot: 'vec4', vAround: 'vec4' },
    vertexHead: `uniform float uShells; ${o.skinned ? SKIN.vertexHead : ''} ${CORNER_LIGHT}`,
    vertex: /* glsl */ `
      ${stand} ${layer}
      vec2 breeze=uWind*(sin(uTime*2.3+position.y*9.+position.x*7.)*.5+sin(uTime*5.1+position.z*17.)*.25)*uGust*.35;
      vec3 way=n+comb+vec3(breeze.x,-.15-uWet*.2,breeze.y); way=normalize(way);
      vRoot=vec4(position,h); vAround=vec4(aroundIt(p,n),seenFrom(p+n*(len+.03)+uSunDir*${(o.lift ?? 1).toFixed(2)})); vT=normalize(mix(n,way,.4+.6*h));
      p+=mix(n,way,.35+.65*h)*len*h;`,
    fragmentHead: 'uniform mediump sampler3D uStrands;',
    fragment: /* glsl */ `
      float h=vRoot.w, seen=vAround.w; vec3 q=vRoot.xyz*${(o.fine / CELLS).toFixed(3)};
      float w=max(length(fwidth(q))*${(CELLS * 0.55).toFixed(2)},.02);
      vec4 broad=texture(uStrands,q*.21);
      q+=(broad.xyz-.5)*h*h*(.05+.12*uWet);
      vec4 s=texture(uStrands,q);
      float tall=(.42+.58*s.g)*(.75+.5*broad.a), r=.68*sqrt(max(0.,1.-h/tall));
      alpha=clamp((r-s.r)/w*1.6+.5,0.,1.);
      // From afar strands are finer than a pixel, so the coat is solid up to a height that still wanders.
      alpha=mix(alpha,step(h,.5+.22*broad.a),smoothstep(.34,.75,w)); if(h<.01) alpha=1.;
      if(alpha<.12) discard;
      vec3 v=normalize(uEye-p), t=normalize(vT), l=uSunDir; n=normalize(vN);
      // Where single strands are too fine to see, the locks they gather in still show, and only the average of the tips.
      vec4 lock=texture(uStrands,q*vec3(.37,.3,.37)); float k=h/max(tall,.3), afar=smoothstep(.34,.75,w);
      vec3 coat=vColor*mix(mix(.62,1.,smoothstep(0.,.6,k)),.84,afar)*mix(1.,mix(.62,1.4,s.g),smoothstep(1.1,.4,w))*mix(1.,mix(.66,1.3,lock.g)*mix(1.12,.8,lock.r),afar*smoothstep(2.6,1.,w))*mix(.8,1.2,broad.b);
      coat=mix(coat,coat*vec3(1.55,1.45,1.3)+.02,mix(smoothstep(.5,.72,k)*smoothstep(1.,.8,k),.22,afar)*${(o.ticked ?? 0.5).toFixed(2)});
      coat*=mix(1.,.62,uWet*.7);
      float deep=mix(.34,1.,pow(clamp(h*1.2,0.,1.),.7)); deep=mix(deep,.84,afar*step(.2,h));
      float tl=dot(t,l), tv=dot(t,v), sl=sqrt(max(0.,1.-tl*tl)), sv=sqrt(max(0.,1.-tv*tv));
      float soft=clamp(dot(n,l)*.62+.38,0.,1.)*mix(.55,1.,sl);
      float shine=(pow(max(0.,sl*sv-tl*tv),mix(26.,70.,uWet))*.16+pow(max(0.,sl*sv-(tl+.12)*tv),9.)*.1)*${(o.sheen ?? 1).toFixed(2)};
      float edge=1.-clamp(dot(n,v),0.,1.), through=pow(max(0.,dot(-v,l)),3.)*edge*edge;
      glow=coat*(uSunCol*seen*(soft+through*1.6)+vAround.rgb)*deep;
      ${o.thin ? `glow+=vColor*vec3(1.15,.75,.62)*(uSunCol*max(0.,-dot(n,l))*seen*.4+uSkyCol*.08)*${o.thin.toFixed(2)};` : ''}
      glow+=uSunCol*seen*shine*mix(vec3(1.),coat*3.,.5)*deep*step(0.,dot(n,l)+.3);
      glow+=mix(uHorizon,uZenith,.5)*(edge*edge*edge*.4*coat+(.012+.05*uWet)*pow(sv,12.)*${(o.sheen ?? 1).toFixed(2)})*deep;`,
  });
  m.vertexColors = true;
  m.alphaToCoverage = true;
  m.onBeforeRender = (_r, _s, camera, geometry, object) => {
    const away = eye.setFromMatrixPosition(camera.matrixWorld).distanceTo(wearer.setFromMatrixPosition(object.matrixWorld));
    shells.value = Math.round(Math.max(Math.min(5, o.shells), Math.min(1, (o.near ?? 1.4) / away) * o.shells));
    (geometry as THREE.InstancedBufferGeometry).instanceCount = shells.value;
    m.uniformsNeedUpdate = true;
  };
  // One layer, halfway up, casts for them all.
  m.userData.shadow = litMaterial({
    uniforms: o.uniforms, head: o.head, attributes: { aFur: 'vec4' }, vertexHead: o.skinned ? SKIN.vertexHead : '',
    vertex: `${stand} p+=n*aFur.w*.5;`, fragment: '',
  }).userData.shadow;
  (m.userData.shadow as THREE.Material).onBeforeRender = (_r, _s, _c, geometry) => { (geometry as THREE.InstancedBufferGeometry).instanceCount = 1; };
  return m;
}

/** Readies a shape for a coat. `coat` tells each point's colour, the way its fur lies (long is flat), and its length. */
export function furred(g: THREE.BufferGeometry, shells: number, coat: (p: THREE.Vector3, n: THREE.Vector3) => { color: Rgb; comb: THREE.Vector3; length: number }) {
  const out = new THREE.InstancedBufferGeometry();
  out.setIndex(g.index);
  for (const k of ['position', 'normal']) if (g.attributes[k]) out.setAttribute(k, g.attributes[k]);
  const count = g.attributes.position.count;
  const color = new Float32Array(count * 3);
  const fur = new Float32Array(count * 4);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const c = coat(p.fromBufferAttribute(g.attributes.position, i), n.fromBufferAttribute(g.attributes.normal, i));
    color.set(c.color, i * 3);
    const lie = c.comb.addScaledVector(n, -c.comb.dot(n));
    fur.set([lie.x, lie.y, lie.z, c.length], i * 4);
  }
  out.setAttribute('color', new THREE.BufferAttribute(color, 3));
  out.setAttribute('aFur', new THREE.BufferAttribute(fur, 4));
  out.instanceCount = shells;
  return out;
}
