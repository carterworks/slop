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
  { h: 0, sun: [0.16, 0.27, 0.46], sky: [0.098, 0.161, 0.266], ground: [0.034, 0.05, 0.07], zenith: [0.008, 0.016, 0.036], horizon: [0.03, 0.058, 0.1], fog: [0.032, 0.06, 0.1] },
  { h: 4.8, sun: [0.16, 0.26, 0.44], sky: [0.101, 0.155, 0.243], ground: [0.027, 0.041, 0.054], zenith: [0.02, 0.042, 0.082], horizon: [0.08, 0.125, 0.18], fog: [0.055, 0.09, 0.135] },
  { h: 6.2, sun: [1.5, 1.2, 1.05], sky: [0.21, 0.3, 0.41], ground: [0.06, 0.08, 0.085], zenith: [0.1, 0.17, 0.27], horizon: [0.42, 0.47, 0.53], fog: [0.17, 0.235, 0.31] },
  { h: 8, sun: [2, 1.86, 1.72], sky: [0.33, 0.45, 0.57], ground: [0.09, 0.115, 0.11], zenith: [0.15, 0.24, 0.35], horizon: [0.47, 0.57, 0.65], fog: [0.23, 0.315, 0.39] },
  { h: 12.5, sun: [2.1, 2.1, 2.05], sky: [0.4, 0.53, 0.65], ground: [0.11, 0.14, 0.13], zenith: [0.19, 0.29, 0.4], horizon: [0.5, 0.61, 0.69], fog: [0.27, 0.365, 0.44] },
  { h: 16.5, sun: [2, 1.84, 1.66], sky: [0.34, 0.45, 0.56], ground: [0.1, 0.12, 0.115], zenith: [0.15, 0.24, 0.35], horizon: [0.46, 0.54, 0.6], fog: [0.24, 0.32, 0.385] },
  { h: 18.6, sun: [1.7, 1.02, 0.66], sky: [0.2, 0.28, 0.4], ground: [0.055, 0.07, 0.08], zenith: [0.08, 0.14, 0.25], horizon: [0.42, 0.38, 0.4], fog: [0.15, 0.2, 0.275] },
  { h: 20, sun: [0.24, 0.27, 0.4], sky: [0.127, 0.184, 0.287], ground: [0.034, 0.048, 0.063], zenith: [0.03, 0.055, 0.115], horizon: [0.13, 0.16, 0.23], fog: [0.075, 0.115, 0.175] },
  { h: 21.5, sun: [0.16, 0.27, 0.46], sky: [0.105, 0.168, 0.28], ground: [0.034, 0.05, 0.07], zenith: [0.01, 0.02, 0.045], horizon: [0.038, 0.068, 0.115], fog: [0.036, 0.066, 0.108] },
  { h: 24, sun: [0.16, 0.27, 0.46], sky: [0.098, 0.161, 0.266], ground: [0.034, 0.05, 0.07], zenith: [0.008, 0.016, 0.036], horizon: [0.03, 0.058, 0.1], fog: [0.032, 0.06, 0.1] },
];

export const SUNRISE = 5.4;
export const SUNSET = 19.6;

export const skyUniforms = {
  uCloud: { value: 0.6 },
  uStars: { value: 0 },
  uTrueSun: { value: new THREE.Vector3() },
};

/** Where the last of the light comes from once the sun is down: high up, and from nothing in particular. */
const NIGHT_LIGHT = new THREE.Vector3(0.3, 0.75, -0.6).normalize();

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
  const dark = h < SUNRISE - 0.25 || h > SUNSET + 0.25;
  const near = Math.min(Math.abs(h - SUNRISE + 0.25), Math.abs(h - SUNSET - 0.25));
  U.uSunDir.value.copy(dark ? NIGHT_LIGHT : sun);
  // The light changes its direction here, so there must be none for a moment.
  U.uSunCol.value.multiplyScalar(smooth(0, 0.7, near) * (1 - dull * 0.55) * (dark ? 0.75 : 1));
  U.uNight.value = smooth(18.9, 20.8, h) + (1 - smooth(4.2, 6, h));
  skyUniforms.uCloud.value = cloud;
  skyUniforms.uStars.value = U.uNight.value;
  U.uFogAmount.value = mist;
  U.uShadowSoft.value = mix(0.03, 0.09, dull * 1.6);
}

export const SKY_GLSL = /* glsl */ `
uniform float uCloud, uStars;
uniform vec3 uTrueSun;
vec3 skyBase(vec3 d){
  float y=max(d.y,0.);
  vec3 c=mix(uHorizon,uZenith*mix(vec3(.55,.8,1.15),vec3(.8),smoothstep(.52,.78,uCloud)),pow(smoothstep(0.,.7,y),.55));
  float s=max(0.,dot(d,uTrueSun)), day=1.-uNight;
  // At either end of the day the colour lies along the skyline, on the sun's side of it.
  float low=smoothstep(.35,.02,uTrueSun.y)*day;
  c+=uSunCol*(.05*pow(s,6.)+.16*pow(s,60.))*day;
  c+=uSunCol*vec3(1.,.72,.55)*low*exp(-y*7.)*pow(s,3.)*.32;
  return c;
}
/** How thick the cloud is, 0 to 1, with torn edges and heavier hearts. */
float cloudAt(vec2 q,float fine){
  vec2 w=uWind*uTime*.0011;
  float a=textureLod(uNoise,q*.031+w*.7,0.).r, b=textureLod(uNoise,q*.083+w+a*.09,0.).g;
  float n=a*.55+b*.45;
  if(fine>.5){ float c=textureLod(uNoise,q*.27+w*2.1+b*.06,0.).b, e=textureLod(uNoise,q*.71-w*2.7+c*.05,0.).r; n+=(c-.5)*.3+(e-.5)*.13; }
  return smoothstep(.84-uCloud*.62,1.04-uCloud*.48,n);
}
vec3 skyColor(vec3 d){
  vec3 c=skyBase(d);
  float day=1.-uNight, s=max(0.,dot(d,uSunDir));
  if(uStars>.01&&d.y>0.){
    for(float k=0.;k<2.;k++){
      vec3 q=d*(k<.5?95.:210.)+k*13.; vec3 i=floor(q), f=fract(q)-.5;
      float h=hash12(i.xy+i.z*71.7), g=hash12(i.zy+i.x*19.3);
      f+=(vec3(h,g,fract(h*91.))-.5)*.5;
      float tw=.75+.25*sin(uTime*(1.+h*3.)+h*90.);
      c+=mix(vec3(.62,.78,1.),vec3(1.,.9,.78),g*g)*step(k<.5?.955:.9,h)*(.6+g*g*5.)*exp(-dot(f,f)*(k<.5?170.:80.))*tw*uStars*(k<.5?1.6:.55)*smoothstep(.0,.25,d.y);
    }
    float lane=dot(d,normalize(vec3(.5,.35,.8)));
    float dust=textureLod(uNoise,d.xz*.8+d.y*.6,0.).r*.6+textureLod(uNoise,d.zx*2.3+d.y,0.).g*.4;
    c+=vec3(.05,.07,.13)*exp(-lane*lane*26.)*smoothstep(.25,.75,dust)*uStars;
  }
  c+=uSunCol*day*smoothstep(.99955,.99985,dot(d,uTrueSun))*5.;
  if(d.y>.002){
    float flat_=1./(d.y+.24);
    float veil_=textureLod(uNoise,d.xz*flat_*.09*vec2(1.,.45)+uWind*uTime*.0002,0.).g*textureLod(uNoise,d.xz*flat_*.31*vec2(1.,.3),0.).b;
    c=mix(c,mix(uHorizon,uSkyCol*1.4,.5)+uSunCol*.1*pow(s,4.),smoothstep(.2,.55,veil_)*.38*smoothstep(0.,.2,d.y));
    // A few steps up through one broken deck: its belly is dark, and light comes through where it is thin.
    float thru=1.; vec3 sum=vec3(0.); vec2 toSun=normalize(uSunDir.xz+vec2(.001))*.8;
    float jit=ign(gl_FragCoord.xy+uDither);
    vec3 rim=uSunCol*(.09+.55*pow(s,7.)+1.3*pow(s,40.)), top=mix(uHorizon,uSkyCol,.4)*1.2, belly=mix(uZenith,uHorizon,.22)*.66;
    for(float i=0.;i<4.;i++){
      float k=(i+jit)/4.; vec2 q=d.xz*flat_*(3.1+k*.16);
      float a=cloudAt(q,1.); a=clamp((a-k*.28)*1.5,0.,1.);
      if(a<=.005) continue;
      float ahead=cloudAt(q+toSun,0.);
      vec3 lit=mix(belly,top,clamp(1.12-a*.95-k*.1+(a-ahead)*.6,0.,1.))+rim*exp(-(a*2.2+ahead*1.4));
      float o=1.-exp(-a*1.5); sum+=thru*o*lit; thru*=1.-o;
    }
    float seen=smoothstep(.002,.1,d.y);
    c=mix(c,c*thru+sum,seen);
  }
  return c;
}
`;
