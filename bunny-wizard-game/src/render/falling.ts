import * as THREE from 'three';
import { hash2 } from '../core/math';
import { MAX_LIGHTS, U } from './shared';

/** Drawn by the pipeline over the finished picture, where the antialiasing cannot smear them away. */
export const LATE = 'late';

const FALL = {
  rain: { n: 7000, box: [30, 18, 30], wide: 0.0028, long: 0.62, move: 'vec3(uTime*(1.1+s.z*.7),-uTime*(13.+s.x*5.),uTime*.5)' },
  snow: { n: 2600, box: [30, 16, 30], wide: 0.014, long: 0.02, move: 'vec3(uTime*.7+sin(uTime+s.y*30.)*.5,-uTime*(1.1+s.x*.6),uTime*.3+cos(uTime*.8+s.x*30.)*.5)' },
} as const;

/** Rain or snow in a box that travels with the eye. */
export function falling(kind: keyof typeof FALL) {
  const { n, box, wide, long, move } = FALL[kind];
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const seed = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) seed.set([hash2(i, 1, 7), hash2(i, 2, 7), hash2(i, 3, 7)], i * 3);
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 3));
  g.instanceCount = n;
  const uAmount = { value: 0 };
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: {
      uTime: U.uTime, uEye: U.uEye, uSkyCol: U.uSkyCol, uSunCol: U.uSunCol, uSunDir: U.uSunDir, uLightAt: U.uLightAt, uLightCol: U.uLightCol,
      uAmount, uTall: { value: 720 }, uBehind: { value: null }, uFade: { value: 0 }, uExposure: { value: 1 }, uLens: { value: new THREE.Vector2() },
    },
    vertexShader: /* glsl */ `
      in vec3 aSeed; out vec2 vAt; out vec4 vC; 
      uniform float uTime,uAmount,uTall,uExposure; uniform vec3 uEye,uSkyCol,uSunCol,uSunDir; uniform vec4 uLightAt[${MAX_LIGHTS}]; uniform vec3 uLightCol[${MAX_LIGHTS}];
      void main(){
        vec3 s=aSeed, B=vec3(${box.map((b) => b.toFixed(1)).join(',')}), w=${move};
        vec3 p=mod(s*B+w-uEye,B)-B*.5+uEye, to=p-uEye; float d=length(to);
        float id=fract(s.x*91.7+s.z*37.3), on=step(id,uAmount)*smoothstep(.5,1.1,d)*smoothstep(1.,.75,length(to/B)*2.);
        vec3 along=${kind === 'rain' ? 'normalize(vec3(-.1,1.,-.035))' : 'vec3(0.,1.,0.)'}, side=normalize(cross(along,to));
        // A streak thinner than a pixel is drawn a pixel wide and fainter by as much.
        float px=d*2./(uTall*projectionMatrix[1][1]), wide=max(${wide.toFixed(4)},px*.5);
        p+=side*position.x*wide+along*(position.y-.5)*${long.toFixed(2)}*(.6+s.y*.7);
        vec3 light=uSkyCol*1.5+uSunCol*(.12+.5*pow(max(0.,dot(to/max(d,.01),uSunDir)),8.));
        for(int i=0;i<${MAX_LIGHTS};i++){ float r=uLightAt[i].w; if(r<=0.) break; float q=distance(p,uLightAt[i].xyz); if(q<r){ float f=1.-q/r; light+=uLightCol[i]*f*f*1.6; } }
        light*=uExposure; light=light/(1.+light);
        vC=vec4(pow(light,vec3(1./2.2)),on*${kind === 'rain' ? '.5*smoothstep(15.,4.,d)' : '.85'}*${wide.toFixed(4)}/wide);
        vAt=position.xy; vec4 q=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*q; if(on<=0.) gl_Position=vec4(2.,2.,2.,1.); }`,
    fragmentShader: /* glsl */ `
      in vec2 vAt; in vec4 vC; out vec4 o; uniform sampler2D uBehind; uniform float uFade; uniform vec2 uLens;
      void main(){
        float z=texelFetch(uBehind,ivec2(gl_FragCoord.xy*vec2(textureSize(uBehind,0))/uLens),0).r;
        if(z<gl_FragCoord.z) discard;
        float a=vC.a*(1.-uFade)*${kind === 'rain' ? 'smoothstep(1.,.2,abs(vAt.x))*smoothstep(0.,.35,vAt.y)*smoothstep(1.,.7,vAt.y)' : 'smoothstep(1.,.3,length(vec2(vAt.x,vAt.y*2.-1.)))'};
        o=vec4(vC.rgb*a,a); }`,
  });
  const o = new THREE.Mesh(g, mat);
  o.frustumCulled = false;
  o.userData[LATE] = true;
  return { o, uAmount, mat };
}
