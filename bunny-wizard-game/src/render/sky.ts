import * as THREE from 'three';
import { clamp01, mix, smooth } from '../core/math';
import { U } from './shared';

type Rgb = readonly [number, number, number];

interface Hour {
  h: number;
  sun: Rgb;
  sky: Rgb;
  ground: Rgb;
  zenith: Rgb;
  horizon: Rgb;
  fog: Rgb;
}

/**
 * Linear light through the day. It is a cold, wet, northern place under a low ceiling: the sun is only ever a pale
 * patch, and the warm end of every picture is left to fires, lamps and magic.
 */
const HOURS: readonly Hour[] = [
  { h: 0, sun: [0.16, 0.27, 0.46], sky: [0.07, 0.115, 0.19], ground: [0.024, 0.036, 0.05], zenith: [0.008, 0.016, 0.036], horizon: [0.03, 0.058, 0.1], fog: [0.032, 0.06, 0.1] },
  { h: 4.8, sun: [0.16, 0.26, 0.44], sky: [0.075, 0.115, 0.18], ground: [0.02, 0.03, 0.04], zenith: [0.02, 0.042, 0.082], horizon: [0.08, 0.125, 0.18], fog: [0.055, 0.09, 0.135] },
  { h: 6.2, sun: [1.5, 1.2, 1.05], sky: [0.21, 0.3, 0.41], ground: [0.06, 0.08, 0.085], zenith: [0.1, 0.17, 0.27], horizon: [0.42, 0.47, 0.53], fog: [0.17, 0.235, 0.31] },
  { h: 8, sun: [2, 1.86, 1.72], sky: [0.33, 0.45, 0.57], ground: [0.09, 0.115, 0.11], zenith: [0.15, 0.24, 0.35], horizon: [0.47, 0.57, 0.65], fog: [0.23, 0.315, 0.39] },
  { h: 12.5, sun: [2.1, 2.1, 2.05], sky: [0.4, 0.53, 0.65], ground: [0.11, 0.14, 0.13], zenith: [0.19, 0.29, 0.4], horizon: [0.5, 0.61, 0.69], fog: [0.27, 0.365, 0.44] },
  { h: 16.5, sun: [2, 1.84, 1.66], sky: [0.34, 0.45, 0.56], ground: [0.1, 0.12, 0.115], zenith: [0.15, 0.24, 0.35], horizon: [0.46, 0.54, 0.6], fog: [0.24, 0.32, 0.385] },
  { h: 18.6, sun: [1.7, 1.02, 0.66], sky: [0.2, 0.28, 0.4], ground: [0.055, 0.07, 0.08], zenith: [0.08, 0.14, 0.25], horizon: [0.42, 0.38, 0.4], fog: [0.15, 0.2, 0.275] },
  { h: 20, sun: [0.24, 0.27, 0.4], sky: [0.11, 0.16, 0.25], ground: [0.03, 0.042, 0.055], zenith: [0.03, 0.055, 0.115], horizon: [0.13, 0.16, 0.23], fog: [0.075, 0.115, 0.175] },
  { h: 21.5, sun: [0.16, 0.27, 0.46], sky: [0.075, 0.12, 0.2], ground: [0.024, 0.036, 0.05], zenith: [0.01, 0.02, 0.045], horizon: [0.038, 0.068, 0.115], fog: [0.036, 0.066, 0.108] },
  { h: 24, sun: [0.16, 0.27, 0.46], sky: [0.07, 0.115, 0.19], ground: [0.024, 0.036, 0.05], zenith: [0.008, 0.016, 0.036], horizon: [0.03, 0.058, 0.1], fog: [0.032, 0.06, 0.1] },
];

export const SUNRISE = 5.4;
export const SUNSET = 19.6;

export const skyUniforms = {
  uCloud: { value: 0.6 },
  uMoonDir: { value: new THREE.Vector3(0.3, 0.55, -0.7).normalize() },
  /** Lit share of the moon, 0 to 1: one eighth for each shard. */
  uMoonFull: { value: 0 },
  uStars: { value: 0 },
  /** Half the moon's width in radians. */
  uMoonSize: { value: 0.062 },
  uTrueSun: { value: new THREE.Vector3() },
};

export function setHour(hour: number, cloud: number, mist: number) {
  const h = ((hour % 24) + 24) % 24;
  let i = 1;
  while (HOURS[i].h < h) i++;
  const a = HOURS[i - 1];
  const b = HOURS[i];
  const t = smooth(0, 1, (h - a.h) / (b.h - a.h));
  const put = (to: THREE.Color, key: 'sun' | 'sky' | 'ground' | 'zenith' | 'horizon' | 'fog', grey: number) => {
    const r = mix(a[key][0], b[key][0], t);
    const g = mix(a[key][1], b[key][1], t);
    const bl = mix(a[key][2], b[key][2], t);
    const l = r * 0.3 + g * 0.55 + bl * 0.15;
    to.setRGB(mix(r, l, grey), mix(g, l, grey), mix(bl, l * 1.04, grey));
  };
  const dull = clamp01(cloud - 0.35) * 0.9;
  put(U.uSunCol.value, 'sun', dull * 0.5);
  put(U.uSkyCol.value, 'sky', dull * 0.35);
  put(U.uGroundCol.value, 'ground', 0);
  put(U.uZenith.value, 'zenith', dull * 0.6);
  put(U.uHorizon.value, 'horizon', dull * 0.4);
  put(U.uFogCol.value, 'fog', dull * 0.25);

  const day = (h - SUNRISE) / (SUNSET - SUNRISE);
  const arc = day * Math.PI;
  const sun = skyUniforms.uTrueSun.value;
  sun.set(Math.cos(arc), Math.sin(arc) * 0.92 + 0.02, Math.sin(arc) * 0.42 + 0.22).normalize();
  const moonlit = h < SUNRISE - 0.25 || h > SUNSET + 0.25;
  const near = Math.min(Math.abs(h - SUNRISE + 0.25), Math.abs(h - SUNSET - 0.25));
  U.uSunDir.value.copy(moonlit ? skyUniforms.uMoonDir.value : sun);
  // The light swaps from sun to moon here, so it must be dark for a moment.
  U.uSunCol.value.multiplyScalar(smooth(0, 0.7, near) * (1 - dull * 0.55) * (moonlit ? 0.45 + 0.55 * skyUniforms.uMoonFull.value : 1));
  U.uNight.value = smooth(18.9, 20.8, h) + (1 - smooth(4.2, 6, h));
  skyUniforms.uCloud.value = cloud;
  skyUniforms.uStars.value = U.uNight.value;
  U.uFogAmount.value = mist;
}

export const SKY_GLSL = /* glsl */ `
uniform float uCloud, uMoonFull, uStars, uMoonSize;
uniform vec3 uMoonDir, uTrueSun;
vec3 skyBase(vec3 d){
  float y=max(d.y,0.);
  vec3 c=mix(uHorizon,uZenith,pow(smoothstep(0.,.75,y),.6));
  float s=max(0.,dot(d,uTrueSun)), day=1.-uNight;
  c+=(uSunCol*.05*pow(s,6.)+uSunCol*.16*pow(s,60.))*day;
  return c;
}
float cloudAt(vec2 q){
  vec2 w=uWind*uTime*.0011;
  float a=texture(uNoise,q*.05+w).r, b=texture(uNoise,q*.13+w*1.7+a*.05).g, c=texture(uNoise,q*.41+w*2.6+b*.03).b;
  float n=a*.58+b*.29+c*.17;
  return smoothstep(.83-uCloud*.52,1.02-uCloud*.36,n);
}
vec3 skyColor(vec3 d){
  vec3 c=skyBase(d);
  float day=1.-uNight;
  if(uStars>.01&&d.y>0.){
    vec3 q=d*170.; vec3 i=floor(q); vec3 f=fract(q)-.5;
    float h=hash12(i.xy+i.z*71.7);
    float tw=.65+.35*sin(uTime*(1.+h*3.)+h*90.);
    c+=vec3(.75,.85,1.)*smoothstep(.985,1.,h)*smoothstep(.36,.0,length(f))*tw*uStars*1.2;
    float band=smoothstep(.45,.0,abs(dot(d,normalize(vec3(.5,.35,.8)))));
    c+=vec3(.045,.05,.085)*band*texture(uNoise,d.xz*.7+d.y).r*uStars;
  }
  float moonD=acos(clamp(dot(d,uMoonDir),-1.,1.)), R=uMoonSize;
  float moonA=0.;
  if(moonD<R){
    vec3 mx=normalize(cross(vec3(0.,1.,0.),uMoonDir)), my=cross(uMoonDir,mx);
    vec2 m=vec2(dot(d,mx),dot(d,my))/sin(R); float z=sqrt(max(0.,1.-dot(m,m)));
    // The terminator is half an ellipse that sweeps across as the moon fills.
    float edge=mix(1.,-1.,uMoonFull)*sqrt(max(0.,1.-m.y*m.y));
    float lit=smoothstep(-.05,.07,m.x-edge);
    float sea=texture(uNoise,m*.13+.31).r*.7+texture(uNoise,m*.42).g*.35;
    float crater=smoothstep(.12,.3,texture(uNoise,m*.19+.5).a);
    vec3 face=mix(vec3(.62,.66,.74),vec3(1.06,1.02,.93),smoothstep(.3,.7,sea))*mix(.8,1.,crater);
    float rim=smoothstep(0.,.25,z);
    vec3 disc=face*(lit*(.55+.45*z)*mix(.6,1.55,uNight)+.05*uNight);
    moonA=rim*mix(.5,1.,uNight)*mix(max(lit,.0),1.,uNight*.9);
    c=mix(c,disc+c*(1.-uNight)*.55,moonA);
  }
  c+=vec3(.35,.45,.62)*(exp(-moonD*9.)*.2+exp(-moonD*40.)*.25)*uNight*(.15+uMoonFull);
  c+=uSunCol*day*smoothstep(.99982,.9999,dot(d,uTrueSun))*9.;
  if(d.y>.004){
    vec2 q=d.xz/(d.y+.09)*1.9;
    float a=cloudAt(q);
    if(a>.001){
      vec2 sd=U_SUNFLAT*.11;
      float thick=a*.45+cloudAt(q+sd)*.35+cloudAt(q+sd*2.6)*.3;
      vec3 lightDir=mix(uTrueSun,uMoonDir,uNight);
      float s=max(0.,dot(d,lightDir));
      vec3 glowC=uSunCol*mix(.2,.9,pow(s,5.))*exp(-thick*2.6);
      vec3 body=mix(uHorizon,uSkyCol*1.35,.55)*mix(1.,.5,thick);
      vec3 cc=body+glowC*.55+uSunCol*pow(s,24.)*exp(-thick*4.)*.8;
      a*=smoothstep(.004,.12,d.y);
      c=mix(c,cc,a*.94);
    }
  }
  return c;
}
`.replaceAll('U_SUNFLAT', 'normalize(mix(uTrueSun,uMoonDir,uNight).xz+vec2(.001))');
