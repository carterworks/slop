import * as THREE from 'three';

const uniforms = {
  uVeilFog: { value: null as THREE.Texture | null },
  uVeilDepth: { value: null as THREE.Texture | null },
  uVeilSize: { value: new THREE.Vector2(1, 1) },
  uVeilPlanes: { value: new THREE.Vector2(0.1, 1) },
};
export const veilUniforms = uniforms;

/**
 * Transparent things are drawn after the fog is laid on, so each brings its own. The fog between the eye and whatever
 * is behind is known, and a nearer thing has its share of that. `veilAt` gives light and what still gets through.
 */
export const VEIL_GLSL = /* glsl */ `
uniform sampler2D uVeilFog; uniform highp sampler2D uVeilDepth; uniform vec2 uVeilSize,uVeilPlanes;
float veilLine(float z){ return uVeilPlanes.x*uVeilPlanes.y/(uVeilPlanes.y-z*(uVeilPlanes.y-uVeilPlanes.x)); }
float veilBehind(){ return texelFetch(uVeilDepth,ivec2(gl_FragCoord.xy),0).r; }
vec4 veilAt(float z,float behind){
  vec4 f=textureLod(uVeilFog,gl_FragCoord.xy/uVeilSize,0.);
  float near=veilLine(z), far=max(veilLine(behind),near);
  float share=clamp((1.-exp(-near/300.))/max(1.-exp(-far/300.),.0001),0.,1.);
  float thru=pow(clamp(f.a,.0001,1.),share);
  return vec4(max(f.rgb,0.)*(1.-thru)/max(1.-f.a,.001),thru);
}
`;

const veiled = new WeakSet<THREE.Material>();

/** Makes any transparent shader hide behind solid things, sit in the fog, and melt where it meets a surface. */
export function veil(m: THREE.Material) {
  if (veiled.has(m) || !(m instanceof THREE.ShaderMaterial)) return;
  veiled.add(m);
  Object.assign(m.uniforms, uniforms);
  m.needsUpdate = true;
  if (m.userData.veiled) return;
  const out = /\bout\s+(?:\w+\s+)?vec4\s+(\w+)\s*;/.exec(m.fragmentShader)?.[1];
  if (!out) return;
  const airy = m.blending === THREE.AdditiveBlending || (m.blending === THREE.CustomBlending && m.blendSrc === THREE.OneFactor);
  m.fragmentShader = `${m.fragmentShader.replace(/void\s+main\s*\(\s*(?:void)?\s*\)/, 'void bare()')}
    ${VEIL_GLSL}
    void main(){
      float behind=veilBehind(); if(gl_FragCoord.z>behind) discard;
      bare();
      vec4 fog=veilAt(gl_FragCoord.z,behind);
      ${m.depthWrite ? '' : `float melt=smoothstep(0.,.35,veilLine(behind)-veilLine(gl_FragCoord.z)); ${airy ? `${out}*=melt;` : `${out}.a*=melt;`}`}
      ${out}.rgb=${out}.rgb*fog.a+fog.rgb${airy ? `*clamp(${out}.a,0.,1.)` : ''};
    }`;
}
