import * as THREE from 'three';
import { drawAir } from './air';
import { LATE } from './falling';
import { Gpu, type Renderer } from './gpu/gpu';
import { CASCADES, COMMON, MAX_CLEARINGS, MAX_LIGHTS, U } from './shared';
import { SKY_GLSL, skyUniforms } from './sky';
import { veil, veilUniforms } from './veil';
import { WATER, waterUniforms } from './water';

const BLOOMS = 5;

const VERT = /* glsl */ `out vec2 vUv; void main(){ vUv=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }`;

/** The eye opens a little in a dark wood and narrows under a white sky. The broad blur holds how bright each part is. */
const FINAL_VERT = /* glsl */ `
uniform sampler2D uBroad; out vec2 vUv; flat out float vOpen;
void main(){
  vUv=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.);
  float sum=0.; for(int j=0;j<4;j++) for(int i=0;i<4;i++) sum+=textureLod(uBroad,(vec2(i,j)+.5)*.25,0.).a;
  vOpen=clamp(pow(.17/exp2(sum/16.),.32),.86,1.42);
}`;

const RAY = /* glsl */ `
uniform mat4 uInvViewProj; uniform highp sampler2D uDepth;
vec3 worldAt(vec2 uv,float z){ vec4 w=uInvViewProj*vec4(vec3(uv,z)*2.-1.,1.); return w.xyz/w.w; }
`;

const FOG_FRAG = /* glsl */ `
${COMMON}
${RAY}
uniform sampler2D uHistory,uBasin; uniform mat4 uPrevViewProj; uniform float uFrame,uKeep,uSteps;
uniform vec4 uClearing[${MAX_CLEARINGS}]; uniform vec4 uThick; uniform float uFogAmount;
in vec2 vUv; out vec4 outColor;
float mistAt(vec3 p,vec4 cov){
  float h=max(0.,p.y-landHeight(p.xz));
  vec2 basin=textureLod(uBasin,landUv(p.xz),0.).rg;
  float dry=1.-cov.g*.94;
  vec2 w=uWind*uTime;
  float a=textureLod(uNoise,p.xz*.0031+p.y*vec2(.0021,.0013)-w*.0011,0.).r;
  float b=textureLod(uNoise,p.xz*.013+p.y*vec2(.021,-.027)-w*.0042,0.).g;
  float c=textureLod(uNoise,p.zx*.043+p.y*vec2(-.057,.051)+w*.007,0.).b;
  float wisps=smoothstep(.3,.8,a*.5+b*.36+c*.2);
  // It lies in sheets, and the sheets rise and sink from place to place.
  float sheet=smoothstep(.35,.75,textureLod(uNoise,vec2(p.y*.021+a*.35,(p.x+p.z)*.0013+a*.2),0.).g);
  float valley=exp(-max(0.,p.y-41.)/17.)*.0165*(.35+sheet*1.3);
  float hug=exp(-h/mix(5.,2.6,basin.g))*(.009+basin.r*.012+basin.g*.026)*smoothstep(170.,90.,p.y);
  float d=(valley+hug)*(.12+wisps*1.9);
  // Cloud that has caught on the shoulders of the mountains.
  float band=smoothstep(66.,6.,abs(p.y-(188.+a*56.)))*smoothstep(380.,700.,length(p.xz));
  d+=band*smoothstep(.42,.72,a*.45+b*.45+c*.18)*.021;
  d=(d+.00042)*uFogAmount*dry+cov.g*.00012;
  float t=length((p-uThick.xyz)*vec3(1.,1.6,1.))/max(uThick.w,.1);
  d+=smoothstep(1.1,.55,t)*.34*(.6+b*.6);
  for(int i=0;i<${MAX_CLEARINGS};i++){ vec4 k=uClearing[i]; if(k.w>0.) d*=mix(.015,1.,smoothstep(k.w*.75,k.w*1.1,distance(p,k.xyz)+(b-.5)*k.w*.3)); }
  return d;
}
float sunAt(vec3 p,float canopy){
  for(int c=1;c<${CASCADES};c++){
    vec3 s=(uShadowMats[c]*vec4(p,1.)).xyz; vec2 e=abs(s.xy-.5);
    if(max(e.x,e.y)>.49||s.z>1.) continue;
    return step(s.z-.4/uShadowSize[c].y,textureLod(uShadow,vec2((s.x+float(c))/${CASCADES}.,s.y),0.).r)*(c==1?1.:mix(1.,canopy,smoothstep(40.,130.,distance(p,uEye))));
  }
  return canopy;
}
void main(){
  float z=textureLod(uDepth,vUv,0.).r;
  vec3 end=worldAt(vUv,z), ray=end-uEye; float len=length(ray); vec3 dir=ray/len;
  float far=z>=1.?2600.:len;
  float jit=fract(ign(gl_FragCoord.xy)+uFrame*.61803);
  float g=dot(dir,uSunDir);
  float phase=.3+.5*pow(max(0.,g*.5+.5),3.)+1.7*pow(max(0.,g),12.);
  vec3 sum=vec3(0.); float trans=1., prev=0.;
  vec3 skyward=uFogCol*(.92+.16*dir.y);
  for(float i=0.;i<uSteps;i++){
    float k=(i+jit)/uSteps, next=far*pow((i+1.)/uSteps,2.1), t=far*pow(k,2.1);
    vec3 p=uEye+dir*t; float dt=next-prev; prev=next;
    vec4 cov=textureLod(uCover,landUv(p.xz),1.);
    // What is close by must stay crisp, so mist thickens only once it is some way off.
    float d=mistAt(p,cov)*mix(.3,1.,smoothstep(5.,38.,t)); if(d<.000001) continue;
    float a=1.-exp(-d*dt), above=p.y-landHeight(p.xz);
    float seen=sunAt(p,1.-cov.a*.72*smoothstep(34.,12.,above));
    vec3 s=skyward*mix(1.,.4,cov.a*smoothstep(26.,3.,above))+uSunCol*seen*phase*.34;
    sum+=trans*a*s; trans*=1.-a;
    if(trans<.012) break;
  }
  // The glow round a lamp has a sum in closed form, so it is smooth however few the steps.
  for(int l=0;l<${MAX_LIGHTS};l++){
    vec4 L=uLightAt[l]; if(L.w<=0.) break;
    vec3 o=L.xyz-uEye; float along=dot(o,dir), off=sqrt(max(.02,dot(o,o)-along*along)); if(off>L.w) continue;
    float half_=sqrt(L.w*L.w-off*off), from=max(0.,along-half_), to=min(far,along+half_); if(to<=from) continue;
    float arc=(atan((to-along)/off)-atan((from-along)/off))/off, edge=1.-off/L.w;
    sum+=uLightCol[l]*arc*edge*edge*.03*min(1.6,uFogAmount)*mix(1.,trans,clamp(along/far,0.,1.));
  }
  vec4 now=vec4(sum,trans);
  // Fog has no single depth, so history is followed at a typical distance along the ray.
  vec4 q=uPrevViewProj*vec4(uEye+dir*min(far,140.),1.); vec2 was=q.xy/max(q.w,.0001)*.5+.5;
  if(q.w>0.&&all(greaterThan(was,vec2(0.)))&&all(lessThan(was,vec2(1.)))){
    vec4 old=textureLod(uHistory,was,0.);
    float gap=abs(old.a-now.a);
    // What is held in the hand would take on the mist that was behind it a moment ago.
    if(!any(isnan(old))) now=mix(now,old,uKeep*smoothstep(.45,.1,gap)*smoothstep(1.5,9.,far));
  }
  outColor=clamp(now,0.,64.);
}`;

/** Red: how open a point is to all round it. Green: how much of the sun gets past small things close by. Blue: how far. */
const SHADE_FRAG = /* glsl */ `
#define PI 3.14159265
uniform highp sampler2D uDepth; uniform vec4 uLens; uniform vec2 uPlanes,uTaps; uniform vec3 uSunView; uniform float uDither;
in vec2 vUv; out vec4 outColor;
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
float lin(float z){ return uPlanes.x*uPlanes.y/(uPlanes.y-z*(uPlanes.y-uPlanes.x)); }
vec3 seenAt(vec2 uv){ float d=lin(textureLod(uDepth,uv,0.).r); return vec3((uv*2.-1.+uLens.zw)*uLens.xy*d,-d); }
void main(){
  float z=textureLod(uDepth,vUv,0.).r;
  if(z>=1.){ outColor=vec4(1.,1.,uPlanes.y,1.); return; }
  vec2 px=1./vec2(textureSize(uDepth,0));
  vec3 p=seenAt(vUv);
  vec3 a=seenAt(vUv+vec2(px.x,0.))-p, b=p-seenAt(vUv-vec2(px.x,0.)), c=seenAt(vUv+vec2(0.,px.y))-p, d=p-seenAt(vUv-vec2(0.,px.y));
  vec3 n=cross(abs(a.z)<abs(b.z)?a:b,abs(c.z)<abs(d.z)?c:d); n/=max(length(n),1e-9);
  float far=-p.z; vec3 v=normalize(-p);
  float noise=ign(gl_FragCoord.xy+uDither), noise2=ign(gl_FragCoord.yx+uDither*1.7+31.);
  // Close by it finds the crease at a root; far off, the dark under a whole tree.
  float reach=max(.95,far*.055), wide=min(reach/(far*uLens.y*2.),.24), open=0.;
  for(float i=0.;i<uTaps.x;i++){
    float turn=(i+noise)*PI/uTaps.x; vec2 w=vec2(cos(turn),sin(turn));
    vec3 dir=vec3(w,0.), ortho=dir-v*dot(dir,v), axis=cross(dir,v); axis/=max(length(axis),1e-5);
    vec3 flat_=n-axis*dot(n,axis); float l=max(length(flat_),1e-4);
    float g=sign(dot(ortho,flat_))*acos(clamp(dot(flat_,v)/l,-1.,1.));
    vec2 low=vec2(cos(g+PI*.5),cos(g-PI*.5)), top=low;
    for(float k=0.;k<uTaps.y;k++){
      float s=(k+noise2)/uTaps.y; s=s*s+.012;
      vec2 o=w*s*wide*vec2(px.x/px.y,1.);
      vec3 e=seenAt(vUv+o)-p, f=seenAt(vUv-o)-p; float el=length(e), fl=length(f);
      top.x=max(top.x,mix(low.x,dot(e,v)/max(el,1e-5),smoothstep(1.,.35,el/reach)));
      top.y=max(top.y,mix(low.y,dot(f,v)/max(fl,1e-5),smoothstep(1.,.35,fl/reach)));
    }
    float h0=-acos(clamp(top.y,-1.,1.)), h1=acos(clamp(top.x,-1.,1.)), sg=sin(g), cg=cos(g);
    open+=l*(cg+2.*h0*sg-cos(2.*h0-g)+cg+2.*h1*sg-cos(2.*h1-g))*.25;
  }
  open=clamp(open/uTaps.x,0.,1.);
  float sun=1.;
  if(far<45.&&dot(n,uSunView)>0.){
    float run=.22+far*.022; vec3 step_=uSunView*run/9.; vec3 q=p+n*(.004+far*.0012)+step_*noise;
    for(int i=0;i<9;i++){
      vec2 uv=(q.xy/(-q.z*uLens.xy)-uLens.zw)*.5+.5;
      if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.)))) break;
      float gap=-q.z-lin(textureLod(uDepth,uv,0.).r);
      if(gap>.004+far*.0015&&gap<.09+far*.012){ sun=smoothstep(5.,9.,float(i))*.6; break; }
      q+=step_;
    }
    sun=mix(sun,1.,smoothstep(30.,45.,far));
  }
  outColor=vec4(open,sun,far,1.);
}`;

const SOOTHE_FRAG = /* glsl */ `
uniform sampler2D uSrc; in vec2 vUv; out vec4 outColor;
void main(){
  vec2 px=1./vec2(textureSize(uSrc,0)); vec3 m=textureLod(uSrc,vUv,0.).rgb; vec2 sum=m.rg; float all=1.;
  for(int j=-1;j<=2;j++) for(int i=-1;i<=2;i++){
    if(i==0&&j==0) continue;
    vec3 q=textureLod(uSrc,vUv+vec2(i,j)*px,0.).rgb; float w=max(0.,1.-abs(q.b-m.b)/(m.b*.035+.02));
    sum+=q.rg*w; all+=w;
  }
  outColor=vec4(sum/all,m.b,1.);
}`;

const COMPOSE_FRAG = /* glsl */ `
${COMMON}
${RAY}
${SKY_GLSL}
uniform sampler2D uColor,uFog,uShade; uniform vec2 uFogSize; uniform float uNear,uFar;
in vec2 vUv; out vec4 outColor;
float lin(float z){ return uNear*uFar/(uFar-z*(uFar-uNear)); }
vec4 fogFor(float here,out vec2 shade){
  vec2 g=vUv*uFogSize-.5, f=fract(g); g=floor(g);
  vec4 sum=vec4(0.); vec2 dim=vec2(0.); float all=0.;
  for(int j=0;j<2;j++) for(int i=0;i<2;i++){
    vec2 uv=(g+vec2(i,j)+.5)/uFogSize;
    float w=(i==0?1.-f.x:f.x)*(j==0?1.-f.y:f.y)+.02;
    vec3 s=textureLod(uShade,uv,0.).rgb;
    w/=.02+abs(s.b-here)/here;
    sum+=textureLod(uFog,uv,0.)*w; dim+=s.rg*w; all+=w;
  }
  shade=dim/all; return sum/all;
}
/** How much of the light on a thing is sun, so that only that much is lost behind a pebble. */
float sunShare(vec3 p){
  float seen=1.-textureLod(uCover,landUv(p.xz),1.).a*.8;
  for(int c=0;c<${CASCADES};c++){
    vec3 s=(uShadowMats[c]*vec4(p,1.)).xyz; vec2 e=abs(s.xy-.5);
    if(max(e.x,e.y)>.48||s.z>1.) continue;
    seen=step(s.z-.1/uShadowSize[c].y,textureLod(uShadow,vec2((s.x+float(c))/${CASCADES}.,s.y),0.).r); break;
  }
  float sun=dot(uSunCol,vec3(.3,.55,.15))*.6*seen, sky=dot(uSkyCol,vec3(.3,.55,.15));
  return sun/max(sun+sky,.0001);
}
void main(){
  float z=textureLod(uDepth,vUv,0.).r, near=z, far=z;
  vec2 px=1./vec2(textureSize(uDepth,0)), shade;
  for(int i=0;i<4;i++){ vec2 o=vec2(float(i&1)*2.-1.,float(i>>1)*2.-1.)*px; float q=textureLod(uDepth,vUv+o,0.).r; near=min(near,q); far=max(far,q); }
  vec4 over=textureLod(uColor,vUv,0.);
  if(any(isnan(over))||any(isinf(over))) over=vec4(0.,0.,0.,1.);
  over=clamp(over,0.,64.);
  if(z<1.){
    fogFor(lin(z),shade); float share=sunShare(worldAt(vUv,z));
    // Light that has bounced about in a crease comes out warmer than it went in.
    vec3 ao=mix(vec3(shade.r),pow(vec3(max(shade.r,.001)),vec3(.86,.95,1.04)),.8);
    over.rgb*=mix(ao*mix(ao,vec3(1.),.7),vec3(1.),share*.4)*(1.-(1.-shade.g)*share*.85);
  }
  if(far<1.){ vec4 fog=fogFor(lin(z),shade); outColor=vec4(over.rgb*fog.a+fog.rgb,1.); return; }
  // A pixel on the skyline is part leaf, part sky, and the sky part has all the fog in front of it.
  vec3 sky=skyColor(normalize(worldAt(vUv,1.)-uEye));
  vec4 back=fogFor(lin(1.),shade);
  sky=sky*back.a+back.rgb;
  if(near>=1.){ outColor=vec4(sky*(1.-over.a)+over.rgb,1.); return; }
  vec4 fog=fogFor(lin(near),shade);
  outColor=vec4(over.rgb*fog.a+fog.rgb*over.a+sky*(1.-over.a),1.);
}`;

const COPY_FRAG = /* glsl */ `uniform sampler2D uSrc; in vec2 vUv; out vec4 outColor; void main(){ outColor=textureLod(uSrc,vUv,0.); }`;

/** Each frame is drawn a fraction of a pixel aside from the last, and this adds them up where they show the same thing. */
const STEADY_FRAG = /* glsl */ `
uniform sampler2D uSrc,uHistory; uniform highp sampler2D uDepth; uniform mat4 uInvStill,uPrevViewProj; uniform vec2 uPlanes; uniform float uFresh;
in vec2 vUv; out vec4 outColor;
vec3 squash(vec3 c){ return c/(1.+max(c.r,max(c.g,c.b))); }
vec3 spread(vec3 c){ return c/max(1.-max(c.r,max(c.g,c.b)),.005); }
vec3 toY(vec3 c){ return vec3(dot(c,vec3(.25,.5,.25)),dot(c,vec3(.5,0.,-.5)),dot(c,vec3(-.25,.5,-.25))); }
vec3 fromY(vec3 c){ float t=c.x-c.z; return vec3(t+c.y,c.x+c.z,t-c.y); }
vec3 crisp(vec2 uv,vec2 size){
  vec2 s=uv*size, c=floor(s-.5)+.5, f=s-c;
  vec2 w0=f*(-.5+f*(1.-.5*f)), w1=1.+f*f*(-2.5+1.5*f), w2=f*(.5+f*(2.-1.5*f)), w3=f*f*(-.5+.5*f), w12=w1+w2;
  vec2 a=(c-1.)/size, b=(c+w2/w12)/size, d=(c+2.)/size;
  vec4 r=vec4(textureLod(uHistory,vec2(b.x,a.y),0.).rgb,1.)*w12.x*w0.y+vec4(textureLod(uHistory,vec2(a.x,b.y),0.).rgb,1.)*w0.x*w12.y
    +vec4(textureLod(uHistory,b,0.).rgb,1.)*w12.x*w12.y+vec4(textureLod(uHistory,vec2(d.x,b.y),0.).rgb,1.)*w3.x*w12.y+vec4(textureLod(uHistory,vec2(b.x,d.y),0.).rgb,1.)*w12.x*w3.y;
  return max(r.rgb/r.a,0.);
}
vec3 held(vec3 h,vec3 mean,vec3 dev){
  vec3 k=abs(h-mean)/max(dev,.0001); float m=max(k.x,max(k.y,k.z)); return m>1.?mean+(h-mean)/m:h;
}
void main(){
  vec2 size=vec2(textureSize(uSrc,0)), px=1./size;
  vec3 m1=vec3(0.), m2=vec3(0.), now=vec3(0.); float z=1.; vec2 at=vec2(0.);
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
    vec3 c=textureLod(uSrc,vUv+vec2(i,j)*px,0.).rgb;
    if(any(isnan(c))||any(isinf(c))) c=vec3(0.);
    c=toY(squash(max(c,0.))); m1+=c; m2+=c*c; if(i==0&&j==0) now=c;
    float q=textureLod(uDepth,vUv+vec2(i,j)*px,0.).r; if(q<z){ z=q; at=vec2(i,j)*px; }
  }
  m1/=9.; vec3 dev=sqrt(max(m2/9.-m1*m1,0.))*1.15+.0015;
  vec4 w=uInvStill*vec4(vec3(vUv+at,z)*2.-1.,1.); vec4 q=uPrevViewProj*vec4(w.xyz/w.w,1.);
  vec2 was=q.xy/max(q.w,.0001)*.5+.5-at;
  float far=uPlanes.x*uPlanes.y/(uPlanes.y-z*(uPlanes.y-uPlanes.x));
  if(uFresh>.5||q.w<=0.||any(lessThan(was,vec2(0.)))||any(greaterThan(was,vec2(1.)))){ outColor=vec4(spread(fromY(now)),1.); return; }
  vec3 old=toY(squash(crisp(was,size)));
  float moved=length((was-vUv)*size);
  // The staff, his paws and the glider travel with the eye, so what is near may have stayed where it was on screen.
  if(far<7.&&moved>.05){ vec3 same=toY(squash(textureLod(uHistory,vUv,0.).rgb)); if(distance(same,m1)<distance(old,m1)*.8){ old=same; moved=0.; } }
  vec3 kept=held(old,m1,dev*mix(1.25,.85,clamp(moved*.1,0.,1.)));
  float k=mix(.075,.16,clamp(moved*.12,0.,1.));
  outColor=vec4(clamp(spread(fromY(mix(kept,now,k))),0.,64.),1.);
}`;

const DOWN_FRAG = /* glsl */ `
uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uFirst; in vec2 vUv; out vec4 outColor;
vec4 tap(vec2 o){
  vec4 c=textureLod(uSrc,vUv+o*uTexel,0.); if(uFirst<.5) return c;
  float l=max(c.r,max(c.g,c.b)); return vec4(c.rgb*smoothstep(.5,2.4,l)/(1.+l*.12),log2(dot(c.rgb,vec3(.3,.55,.15))+.004));
}
void main(){ outColor=(tap(vec2(0.))*4.+(tap(vec2(1.,1.))+tap(vec2(-1.,1.))+tap(vec2(1.,-1.))+tap(vec2(-1.,-1.)))*2.+tap(vec2(2.,0.))+tap(vec2(-2.,0.))+tap(vec2(0.,2.))+tap(vec2(0.,-2.)))/16.; }`;

const UP_FRAG = /* glsl */ `
uniform sampler2D uSrc; uniform vec2 uTexel; in vec2 vUv; out vec4 outColor;
void main(){ vec3 c=vec3(0.); for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++) c+=textureLod(uSrc,vUv+vec2(i,j)*uTexel,0.).rgb*float((2-abs(i))*(2-abs(j))); outColor=vec4(c/16.,0.); }`;

const FINAL_FRAG = /* glsl */ `
uniform sampler2D uSrc,uBloom,uBroad; uniform float uTime,uFade,uExposure; uniform vec3 uFadeCol; in vec2 vUv; flat in float vOpen; out vec4 outColor;
float luma(vec3 c){ return dot(c,vec3(.3,.55,.15)); }
// Hill's fit of the ACES film stock.
vec3 film(vec3 c){
  c=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777)*c;
  c=(c*(c+.0245786)-.000090537)/(c*(.983729*c+.432951)+.238081);
  return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602)*c,0.,1.);
}
/** Sharpens by as much as the neighbours leave room for, so nothing rings. */
vec3 sharp(){
  vec2 px=1./vec2(textureSize(uSrc,0));
  vec3 m=textureLod(uSrc,vUv,0.).rgb, a=textureLod(uSrc,vUv+vec2(px.x,0.),0.).rgb, b=textureLod(uSrc,vUv-vec2(px.x,0.),0.).rgb, c=textureLod(uSrc,vUv+vec2(0.,px.y),0.).rgb, d=textureLod(uSrc,vUv-vec2(0.,px.y),0.).rgb;
  float e=luma(m)+.001, la=luma(a), lb=luma(b), lc=luma(c), ld=luma(d);
  float lo=min(e,min(min(la,lb),min(lc,ld))), hi=max(e,max(max(la,lb),max(lc,ld)));
  float room=sqrt(clamp(min(lo/hi,(1.-hi/(1.+hi))),0.,1.)), w=-room*.11;
  float l=clamp((e+(la+lb+lc+ld)*w)/(1.+4.*w),lo,hi);
  return m*clamp(l/e,.6,1.6);
}
void main(){
  vec3 c=sharp(); vec4 b=textureLod(uBloom,vUv,0.);
  // Lifts each thing away from the light around it, as the eye does. This is what fog takes from a picture.
  float around=exp2(textureLod(uBroad,vUv,0.).a);
  c*=clamp(pow((luma(c)+.004)/max(around,.004),.13),.84,1.2);
  // Bright light scatters back through the film and comes out red.
  c=(c+b.rgb*vec3(.33,.3,.31)+vec3(1.,.28,.08)*max(0.,luma(b.rgb)-.06)*.05)*uExposure*vOpen;
  vec2 q=vUv-.5; c*=1.-dot(q,q)*.5;
  // The darkest parts keep some of their shape, as film exposed for the shade would.
  c*=1.+.75*exp(-luma(c)*16.);
  c=film(c*1.4); c=mix(c,c*c*(3.-2.*c),.16);
  float l=luma(c);
  // Slate-blue shadows and bare, pale lights. Whatever is truly warm keeps all of its warmth, and so stands out.
  float warm=smoothstep(.02,.22,c.r-c.b);
  c=mix(c*mix(vec3(.8,.98,1.14),vec3(.96,1.,1.03),smoothstep(.02,.5,l)),c,warm*.8);
  c=mix(vec3(l),c,mix(.94,1.08,warm));
  c=pow(max(c,0.),vec3(1./2.2));
  float n=fract(sin(dot(floor(gl_FragCoord.xy)+fract(uTime)*61.,vec2(12.9898,78.233)))*43758.5453)+fract(sin(dot(floor(gl_FragCoord.xy)+fract(uTime)*37.,vec2(39.346,11.135)))*24634.6345)-1.;
  c+=n*mix(.016,.006,l);
  c=mix(c,uFadeCol,uFade);
  outColor=vec4(c,1.);
}`;

export interface Quality {
  scale: number;
  fogScale: number;
  fogSteps: number;
  samples: number;
  /** Texels across one cascade. */
  shadow: number;
  /** Directions, and steps along each, in which to look for what shuts out the light. */
  shade: [number, number];
}

export const QUALITY: Record<'low' | 'medium' | 'high', Quality> = {
  low: { scale: 0.6, fogScale: 0.4, fogSteps: 14, samples: 0, shadow: 1024, shade: [1, 3] },
  medium: { scale: 0.85, fogScale: 0.4, fogSteps: 20, samples: 0, shadow: 1536, shade: [2, 3] },
  high: { scale: 1, fogScale: 0.5, fogSteps: 32, samples: 4, shadow: 2048, shade: [3, 4] },
};

const LAYER = { solid: 0, clear: 1, late: 2, caster: 3 } as const;
/** Which cascade is drawn anew on each frame of eight. The near one shows every blade that moves. */
const TURNS = [0, 1, 0, 2, 0, 1, 0, -1];
const halton = (i: number, base: number) => {
  let f = 1;
  let r = 0;
  for (; i > 0; i = Math.floor(i / base)) r += (f /= base) * (i % base);
  return r;
};
const JITTER = Array.from({ length: 16 }, (_, i) => [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5] as const);

interface Cascade {
  cam: THREE.OrthographicCamera;
  at: THREE.Vector3;
  sun: THREE.Vector3;
  across: number;
}

export class Pipeline {
  readonly renderer: Renderer;
  readonly final = { uFade: { value: 1 }, uFadeCol: { value: new THREE.Color(0, 0, 0) }, uExposure: { value: 1 } };
  /** Whatever has no surface, drawn over the fog. */
  readonly air = new THREE.Scene();
  private quality: Quality = QUALITY.high;
  private readonly quad = new THREE.Mesh(new THREE.BufferGeometry(), undefined as unknown as THREE.Material);
  private readonly flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private scene!: THREE.WebGLRenderTarget;
  private lit!: THREE.WebGLRenderTarget;
  private behind!: THREE.WebGLRenderTarget;
  private fog!: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private shade!: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private steady!: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private blooms: THREE.WebGLRenderTarget[] = [];
  private shadow?: THREE.WebGLRenderTarget;
  private readonly cascades: Cascade[] = Array.from({ length: CASCADES }, () => ({
    cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 500), at: new THREE.Vector3(1e9, 0, 0), sun: new THREE.Vector3(), across: 0,
  }));
  private readonly casters: THREE.Mesh[] = [];
  private readonly late: THREE.Mesh[] = [];
  private readonly waters: THREE.Object3D[] = [];
  private readonly invViewProj = { value: new THREE.Matrix4() };
  private readonly invStill = { value: new THREE.Matrix4() };
  private readonly prevViewProj = { value: new THREE.Matrix4() };
  private readonly viewProj = new THREE.Matrix4();
  private readonly still = new THREE.Matrix4();
  private readonly frustum = new THREE.Frustum();
  private readonly fogMat: THREE.ShaderMaterial;
  private readonly shadeMat: THREE.ShaderMaterial;
  private readonly sootheMat: THREE.ShaderMaterial;
  private readonly composeMat: THREE.ShaderMaterial;
  private readonly copyMat: THREE.ShaderMaterial;
  private readonly steadyMat: THREE.ShaderMaterial;
  private readonly downMat: THREE.ShaderMaterial;
  private readonly upMat: THREE.ShaderMaterial;
  private readonly finalMat: THREE.ShaderMaterial;
  private frame = 0;
  private fresh = true;
  private readonly lastEye = new THREE.Vector3(1e9, 0, 0);
  size = new THREE.Vector2(1, 1);

  constructor(renderer: Renderer) {
    this.renderer = renderer;
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false;
    this.quad.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad.frustumCulled = false;
    const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, extra: THREE.ShaderMaterialParameters = {}) =>
      new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, glslVersion: THREE.GLSL3, ...extra });
    const tex = () => ({ value: null as THREE.Texture | null });
    const uPlanes = { value: new THREE.Vector2(0.1, 1) };
    this.fogMat = pass(FOG_FRAG, {
      ...U, uInvViewProj: this.invViewProj, uPrevViewProj: this.prevViewProj, uDepth: tex(), uHistory: tex(),
      uFrame: { value: 0 }, uKeep: { value: 0.88 }, uSteps: { value: 32 },
    });
    this.shadeMat = pass(SHADE_FRAG, { uDepth: tex(), uLens: { value: new THREE.Vector4() }, uPlanes, uTaps: { value: new THREE.Vector2() }, uSunView: { value: new THREE.Vector3() }, uDither: U.uDither });
    this.sootheMat = pass(SOOTHE_FRAG, { uSrc: tex() });
    this.composeMat = pass(COMPOSE_FRAG, {
      ...U, ...skyUniforms, uInvViewProj: this.invViewProj, uDepth: tex(), uColor: tex(), uFog: tex(), uShade: tex(),
      uFogSize: { value: new THREE.Vector2() }, uNear: { value: 0.1 }, uFar: { value: 1 },
    });
    this.copyMat = pass(COPY_FRAG, { uSrc: tex() });
    this.steadyMat = pass(STEADY_FRAG, { uSrc: tex(), uHistory: tex(), uDepth: tex(), uInvStill: this.invStill, uPrevViewProj: this.prevViewProj, uPlanes, uFresh: { value: 1 } });
    this.downMat = pass(DOWN_FRAG, { uSrc: tex(), uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
    this.upMat = pass(UP_FRAG, { uSrc: tex(), uTexel: { value: new THREE.Vector2() } }, { blending: THREE.AdditiveBlending, transparent: true, premultipliedAlpha: true });
    this.finalMat = pass(FINAL_FRAG, { ...this.final, uTime: U.uTime, uSrc: tex(), uBloom: tex(), uBroad: tex() }, { vertexShader: FINAL_VERT });
  }

  resize(width: number, height: number, quality: Quality) {
    this.quality = quality;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.size.set(width, height);
    const w = Math.max(16, Math.round(width * quality.scale));
    const h = Math.max(16, Math.round(height * quality.scale));
    for (const t of [this.scene, this.lit, this.behind, ...(this.fog ?? []), ...(this.shade ?? []), ...(this.steady ?? []), ...this.blooms]) t?.dispose();
    const half = { type: THREE.HalfFloatType, depthBuffer: false } as const;
    const pair = (a: number, b: number) => [new THREE.WebGLRenderTarget(a, b, half), new THREE.WebGLRenderTarget(a, b, half)] as [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
    this.scene = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType, samples: quality.samples, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType),
    });
    // Its own depth is only for transparent things to sort themselves out by.
    this.lit = new THREE.WebGLRenderTarget(w, h, { ...half, depthBuffer: true });
    this.behind = new THREE.WebGLRenderTarget(w, h, half);
    this.steady = pair(w, h);
    const fw = Math.round(w * quality.fogScale);
    const fh = Math.round(h * quality.fogScale);
    this.fog = pair(fw, fh);
    this.shade = pair(fw, fh);
    this.blooms = Array.from({ length: BLOOMS }, (_, i) => new THREE.WebGLRenderTarget(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1)), half));
    this.fresh = true;
    if (this.shadow?.height !== quality.shadow) {
      this.shadow?.dispose();
      const [sw, sh] = [quality.shadow * CASCADES, quality.shadow];
      const depth = new THREE.DepthTexture(sw, sh, THREE.UnsignedIntType);
      this.shadow = new THREE.WebGLRenderTarget(sw, sh, { depthTexture: depth, format: THREE.RedFormat });
      this.shadow.scissorTest = true;
      U.uShadow.value = depth;
      for (const c of this.cascades) c.across = 0;
    }
  }

  private blit(mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.quad, this.flat);
  }

  /** Puts every drawn thing on the layers of the passes that want it. */
  private sort(scene: THREE.Scene) {
    this.casters.length = this.late.length = this.waters.length = 0;
    scene.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh && !(o as THREE.Points).isPoints && !(o as THREE.Line).isLine) return;
      const mat = Array.isArray(m.material) ? m.material[0] : m.material;
      if (o.userData[LATE]) { o.layers.set(LAYER.late); this.late.push(m); return; }
      o.layers.set(mat.transparent ? LAYER.clear : LAYER.solid);
      if (o.userData[WATER]) this.waters.push(o);
      else if (mat.transparent) veil(mat);
      if (m.isMesh && mat.userData.shadow && !o.userData.noShadow) { o.layers.enable(LAYER.caster); this.casters.push(m); }
    });
  }

  /** `across` is the width of ground that each cascade covers. */
  private drawShadows(scene: THREE.Scene, eye: THREE.Vector3, ahead: THREE.Vector3, across: number[]) {
    const sun = U.uSunDir.value;
    const turn = TURNS[this.frame % TURNS.length];
    const size = this.quality.shadow;
    const centre = new THREE.Vector3();
    const due = this.cascades.map((_, i) => i).filter((i) => {
      const c = this.cascades[i];
      return i === turn || c.across !== across[i] && (c.across === 0 || Math.abs(c.across / across[i] - 1) > 0.25) || c.at.distanceTo(eye) > across[i] * 0.12 || c.sun.distanceTo(sun) > 0.05;
    });
    if (!due.length) return;
    const kept = this.casters.map((m) => m.material);
    for (const m of this.casters) m.material = (m.material as THREE.Material).userData.shadow;
    for (const i of due) {
      const c = this.cascades[i];
      const { cam } = c;
      const box = across[i];
      c.at.copy(eye);
      c.sun.copy(sun);
      c.across = box;
      const back = i === CASCADES - 1 ? 620 : 260;
      cam.left = cam.bottom = -box / 2;
      cam.right = cam.top = box / 2;
      cam.near = 1;
      cam.far = back * 2;
      cam.position.set(0, 0, 0);
      cam.up.set(0, 1, 0);
      cam.lookAt(centre.copy(sun).negate());
      cam.updateMatrixWorld();
      // Moving only by whole texels stops shadow edges from crawling as the bunny walks.
      const texel = box / size;
      centre.copy(eye).addScaledVector(ahead, box * (i === CASCADES - 1 ? 0.2 : 0.3)).applyMatrix4(cam.matrixWorldInverse);
      cam.position.set(Math.round(centre.x / texel) * texel, Math.round(centre.y / texel) * texel, centre.z + back).applyQuaternion(cam.quaternion);
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();
      cam.layers.set(LAYER.caster);
      U.uShadowMats.value[i].makeScale(0.5, 0.5, 0.5).setPosition(0.5, 0.5, 0.5).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
      U.uShadowSize.value[i].set(box, cam.far - cam.near, size);
      this.shadow!.viewport.set(i * size, 0, size, size);
      this.shadow!.scissor.set(i * size, 0, size, size);
      this.renderer.setRenderTarget(this.shadow!);
      this.renderer.clear(true, true, false);
      this.renderer.render(scene, cam);
    }
    U.uShadowMat.value.makeScale(1 / CASCADES, 1, 1).setPosition(1 / CASCADES, 0, 0).multiply(U.uShadowMats.value[1]);
    this.casters.forEach((m, i) => { m.material = kept[i]; });
  }

  /** Draws everything once, seen or not, so that nothing met later has to wait for its shader. */
  warm(scene: THREE.Scene, cam: THREE.PerspectiveCamera, focus: THREE.Vector3) {
    const kept: [THREE.Object3D, boolean, boolean][] = [];
    for (const all of [scene, this.air]) all.traverse((o) => { kept.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; });
    for (const o of kept) if (o[0].userData[WATER]) o[0].visible = o[1];
    this.frame = 0;
    // The first frames draw every cascade, and so every shadow's shader too.
    for (const c of this.cascades) c.across = 0;
    this.render(scene, cam, focus, 130);
    for (const [o, visible, culled] of kept) { o.visible = visible; o.frustumCulled = culled; }
    this.fresh = true;
  }

  /** `reach` is the width of ground that gets middling shadows. A smaller piece gets finer ones, and a larger one coarser. */
  render(scene: THREE.Scene, cam: THREE.PerspectiveCamera, focus: THREE.Vector3, reach: number) {
    const r = this.renderer;
    const { quality } = this;
    r.info.reset();
    this.frame++;
    cam.updateMatrixWorld();
    U.uEye.value.setFromMatrixPosition(cam.matrixWorld);
    U.uDither.value = (this.frame % 64) * 5.588238;
    if (this.lastEye.distanceTo(U.uEye.value) > 6) this.fresh = true;
    this.lastEye.copy(U.uEye.value);
    this.prevViewProj.value.copy(this.still);
    this.still.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.invStill.value.copy(this.still).invert();
    this.frustum.setFromProjectionMatrix(this.still);
    const { width: w, height: h } = this.scene;
    const [jx, jy] = JITTER[this.frame % JITTER.length];
    const lens = cam.projectionMatrix.elements;
    const [skewX, skewY] = [lens[8], lens[9]];
    this.sort(scene);
    scene.updateMatrixWorld();
    const autoUpdate = scene.matrixWorldAutoUpdate;
    scene.matrixWorldAutoUpdate = false;
    const ahead = new THREE.Vector3(-cam.matrixWorld.elements[8], 0, -cam.matrixWorld.elements[10]).normalize();
    this.drawShadows(scene, focus, ahead, [reach * 0.2, reach, reach * 3.6]);

    lens[8] += (jx * 2) / w;
    lens[9] += (jy * 2) / h;
    this.viewProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.invViewProj.value.copy(this.viewProj).invert();
    r.setRenderTarget(this.scene);
    r.setClearColor(0x000000, 0);
    r.clear(true, true, false);
    cam.layers.set(LAYER.solid);
    r.render(scene, cam);
    const depth = this.scene.depthTexture;

    const [now, old] = this.frame % 2 ? this.fog : [this.fog[1], this.fog[0]];
    const f = this.fogMat.uniforms;
    f.uDepth.value = depth;
    f.uHistory.value = old.texture;
    f.uKeep.value = this.fresh ? 0 : 0.88;
    f.uFrame.value = this.frame % 64;
    f.uSteps.value = quality.fogSteps;
    this.blit(this.fogMat, now);

    const s = this.shadeMat.uniforms;
    s.uDepth.value = depth;
    s.uLens.value.set(1 / lens[0], 1 / lens[5], lens[8], lens[9]);
    s.uPlanes.value.set(cam.near, cam.far);
    s.uTaps.value.set(...quality.shade);
    s.uSunView.value.copy(U.uSunDir.value).transformDirection(cam.matrixWorldInverse);
    this.blit(this.shadeMat, this.shade[0]);
    this.sootheMat.uniforms.uSrc.value = this.shade[0].texture;
    this.blit(this.sootheMat, this.shade[1]);

    const c = this.composeMat.uniforms;
    c.uDepth.value = depth;
    c.uColor.value = this.scene.texture;
    c.uFog.value = now.texture;
    c.uShade.value = this.shade[1].texture;
    c.uFogSize.value.set(now.width, now.height);
    c.uNear.value = cam.near;
    c.uFar.value = cam.far;
    this.blit(this.composeMat, this.lit);

    veilUniforms.uVeilFog.value = now.texture;
    veilUniforms.uVeilDepth.value = depth;
    veilUniforms.uVeilSize.value.set(w, h);
    veilUniforms.uVeilPlanes.value.set(cam.near, cam.far);
    let wet = false;
    for (const o of this.waters) {
      o.visible = (o.userData[WATER] as (view: THREE.Frustum, eye: THREE.Vector3) => boolean)(this.frustum, U.uEye.value);
      wet ||= o.visible;
    }
    if (wet) {
      this.copyMat.uniforms.uSrc.value = this.lit.texture;
      this.blit(this.copyMat, this.behind);
      waterUniforms.uBehind.value = this.behind.texture;
      waterUniforms.uToScreen.value.copy(this.viewProj);
    }
    cam.layers.set(LAYER.clear);
    r.setRenderTarget(this.lit);
    r.clear(false, true, false);
    r.render(scene, cam);
    for (const o of this.waters) o.visible = true;
    drawAir(r, this.air, cam, this.lit, depth, now.texture);

    const [settled, before] = this.frame % 2 ? this.steady : [this.steady[1], this.steady[0]];
    const t = this.steadyMat.uniforms;
    t.uSrc.value = this.lit.texture;
    t.uHistory.value = before.texture;
    t.uDepth.value = depth;
    t.uFresh.value = this.fresh ? 1 : 0;
    this.blit(this.steadyMat, settled);
    this.fresh = false;

    let src = settled;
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
    this.finalMat.uniforms.uSrc.value = settled.texture;
    this.finalMat.uniforms.uBloom.value = this.blooms[0].texture;
    this.finalMat.uniforms.uBroad.value = this.blooms[BLOOMS - 1].texture;
    this.blit(this.finalMat, null);

    for (const o of this.late) {
      const q = (o.material as THREE.ShaderMaterial).uniforms;
      q.uBehind.value = depth;
      q.uLens.value.copy(this.size);
      q.uFade.value = this.final.uFade.value;
      q.uExposure.value = this.final.uExposure.value;
    }
    cam.layers.set(LAYER.late);
    r.render(scene, cam);
    if (r instanceof Gpu) r.present();
    cam.layers.set(LAYER.solid);
    lens[8] = skewX;
    lens[9] = skewY;
    scene.matrixWorldAutoUpdate = autoUpdate;
  }
}
