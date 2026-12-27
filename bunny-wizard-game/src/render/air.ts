import * as THREE from 'three';
import type { Renderer } from './gpu/gpu';
import { COMMON, MAX_LIGHTS, U, type Uniforms } from './shared';

/** What the air pass knows of the picture behind it, which the pipeline fills in. */
const AIR = {
  uBehind: { value: null as THREE.Texture | null },
  uMist: { value: null as THREE.Texture | null },
  uPane: { value: new THREE.Vector2(1, 1) },
  uRange: { value: new THREE.Vector2(0.07, 3400) },
};

interface AirOptions {
  uniforms?: Uniforms;
  /** Declarations for each stage, varyings among them. */
  vertexHead?: string;
  fragmentHead?: string;
  /** Must set `p`, in the world. Knows `right`, `up` and `eyeward`, which are the way the eye is turned. */
  vertex: string;
  /** Adds to `light`, and to `cover` whatever hides what is behind. `gap` is the metres of clear air there. */
  fragment: string;
  /** Metres over which it gives way to whatever solid it touches. */
  soft?: number;
}

/**
 * For light, smoke, spray and everything else with no surface. It is drawn after the fog, since the fog in front of a
 * far mountain would otherwise hide a spark that is right before his eyes, and it fades where it meets something solid.
 */
export const airMaterial = (o: AirOptions) => {
  const m = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { ...U, ...AIR, ...o.uniforms },
    vertexShader: /* glsl */ `
      ${COMMON}
      out float vDeep;
      vec3 lampsNear(vec3 p){
        vec3 c=vec3(0.);
        for(int i=0;i<${MAX_LIGHTS};i++){ float r=uLightAt[i].w; if(r<=0.) continue; float l=distance(uLightAt[i].xyz,p); if(l<r){ float f=1.-l/r; c+=uLightCol[i]*f*f/(1.+l*l*.12); } }
        return c;
      }
      float sunNear(vec3 p){
        vec3 s=(uShadowMats[1]*vec4(p,1.)).xyz; vec2 e=abs(s.xy-.5);
        return max(e.x,e.y)>.49||s.z>1.?.7:step(s.z-.002,textureLod(uShadow,(uShadowMat*vec4(p,1.)).xy,0.).r);
      }
      ${o.vertexHead ?? ''}
      void main(){
        vec3 right=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]), up=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
        vec3 eyeward=vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]), p=vec3(0.);
        { ${o.vertex} }
        vec4 seenFrom=viewMatrix*vec4(p,1.); vDeep=-seenFrom.z; gl_Position=projectionMatrix*seenFrom;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON}
      uniform highp sampler2D uBehind; uniform sampler2D uMist; uniform vec2 uPane,uRange;
      in float vDeep; out vec4 outColor;
      ${o.fragmentHead ?? ''}
      void main(){
        float z=texelFetch(uBehind,ivec2(gl_FragCoord.xy),0).r, wall=uRange.x*uRange.y/(uRange.y-z*(uRange.y-uRange.x)), gap=wall-vDeep;
        if(gap<=0.) discard;
        vec3 light=vec3(0.); float cover=0.;
        { ${o.fragment} }
        float seen=smoothstep(0.,${(o.soft ?? 0.3).toFixed(3)},gap)*smoothstep(.12,.7,vDeep);
        light*=seen; cover*=seen;
        vec4 mist=texture(uMist,gl_FragCoord.xy/uPane);
        float through=pow(clamp(mist.a,.0001,1.),clamp(vDeep/min(wall,380.),0.,1.));
        outColor=vec4(light*through+cover*mist.rgb*(1.-through)/max(1.-mist.a,.02),cover);
      }`,
  });
  m.userData.air = true;
  return m;
};

/** Draws `air` over a finished picture, whose depth and fog it reads. */
export function drawAir(r: Renderer, air: THREE.Scene, cam: THREE.PerspectiveCamera, to: THREE.WebGLRenderTarget, depth: THREE.Texture | null, fog: THREE.Texture) {
  AIR.uBehind.value = depth;
  AIR.uMist.value = fog;
  AIR.uPane.value.set(to.width, to.height);
  AIR.uRange.value.set(cam.near, cam.far);
  const { mask } = cam.layers;
  cam.layers.enableAll();
  r.setRenderTarget(to);
  r.render(air, cam);
  cam.layers.mask = mask;
}

/** A card to be turned to the eye: `position.xy` runs from -1 to 1. */
export const card = () => new THREE.PlaneGeometry(2, 2);
