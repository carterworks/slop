import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RUNES } from '../game/runes';
import { airMaterial, card } from './air';
import { brazier, cage, crate, drum, hewn, leaf, pan, ribbon, roundel, thicket } from './shapes';
import { RUNE_COLOR, runeField } from './runes';
import { loadModel, scannedMaterial, type Part } from './scans';
import { litMaterial, type MatOptions } from './shared';

/** One model at a few levels of detail. `far[i]` is how far off the i-th gives way to the next. */
export interface Kind {
  lods: THREE.BufferGeometry[];
  far: number[];
  material: THREE.ShaderMaterial;
}

/**
 * Every solid thing here gets `L` and `Ln`, its place and facing on the thing itself in metres, so that a stone's marks
 * roll with it; `turned` to bring a normal from there into the world; and `dial`, which is what magic has done to it:
 * heat, weight and pace, each below nothing for the opposite, and then something of its own.
 */
const HEAD = /* glsl */ `
in vec3 vLn; in vec2 vPart; flat in vec3 vAcross, vUp, vOut;
/** How L runs across the screen, taken once at the top, so that reading a texture inside a branch is sound. */
vec3 Lx, Ly;
vec3 turned(vec3 n){ vec3 w=vAcross*n.x+vUp*n.y+vOut*n.z; return w/max(length(w),.00001); }
vec3 unturned(vec3 v){ return vec3(dot(v,vAcross),dot(v,vUp),dot(v,vOut)); }
/** Noise from three sides, fine tiles to the metre. */
vec4 noise3(vec3 L,float fine,vec3 n){
  vec3 w=pow(abs(n),vec3(4.)), p=L*fine, x=Lx*fine, y=Ly*fine; w/=w.x+w.y+w.z;
  return textureGrad(uNoise,p.zy,x.zy,y.zy)*w.x+textureGrad(uNoise,p.xz+.31,x.xz,y.xz)*w.y+textureGrad(uNoise,p.xy+.67,x.xy,y.xy)*w.z;
}
Scan sides(int s,vec3 L,float fine,vec3 n){ return scan3Grad(s,L*fine,n,Lx*fine,Ly*fine); }
/** What glows by its heat alone, from nothing at 0 past orange at 1. */
vec3 ember(float t){ t=max(t,0.); return vec3(t*t*1.9,t*t*t*.62,t*t*t*t*.1); }
/** Bare forged iron, dark and a little bright on its edges, going to rust. */
void iron(vec3 L,vec3 Ln,inout vec3 albedo,inout vec3 n,inout float rough,inout float metal,inout float open){
  Scan s=sides(S_METAL,L,1.7,Ln); vec4 a=noise3(L,.9,Ln);
  float rust=smoothstep(.12,.5,s.albedo.r-s.albedo.b+(a.g-.5)*.7+(.4-n.y)*.06);
  albedo=mix(vec3(.085,.09,.098)*(.7+a.b*.6),mix(vec3(.06,.026,.014),vec3(.2,.085,.035),s.height*.6+a.b*.4),rust);
  rough=mix(.42+a.b*.2,.86,rust); metal=mix(.9,.05,rust); n=turned(s.n); open=.9;
  soak(albedo,rough,uWet*.8,rust*.7);
}
/** Moss where k says: a thin film that stains the stone first, then cushions standing a little proud of it. */
void moss(float k,vec3 L,vec3 Ln,inout vec3 albedo,inout vec3 n,inout float rough,inout float thin){
  if(k<=.01) return;
  vec4 a=noise3(L,.42,Ln), b=noise3(L,1.9,Ln), c=noise3(L,6.,Ln);
  float lump=clamp((1.-a.a)*.45+(1.-b.a)*.4+c.b*.25-.05,0.,1.), grown=k+(b.a-.5)*.3+(c.b-.5)*.22, film=smoothstep(.12,.62,grown), on=smoothstep(.4,.78,grown+(lump-.5)*.2);
  vec3 green=mossOf(lump,c.g*.7+b.b*.3,a.g)*vec3(1.02,.84,.9);
  albedo=mix(albedo,albedo*.45+green*.4,film*.75); albedo=mix(albedo,green,on); rough=mix(rough,.92,on); thin=mix(thin,.35,on);
  n=normalize(mix(n,normalize(n+turned(vec3(b.g,c.b,b.b)-.5)*1.1+vec3(0.,.25,0.)),on));
}
/** How the dials show in the matter itself. height is the relief of its surface, 0 to 1. */
void spelled(vec4 dial,vec3 L,vec3 Ln,float height,vec3 p,inout vec3 albedo,inout vec3 n,inout float rough,inout float metal,inout float thin,inout vec3 glow){
  if(dot(abs(dial.xyz),vec3(1.))<.01) return;
  vec4 a=noise3(L,.55,Ln), b=noise3(L,1.7,Ln);
  float rim=pow(1.-clamp(abs(dot(n,normalize(uEye-p))),0.,1.),3.);
  float hot=clamp(dial.x,0.,2.), cold=clamp(-dial.x,0.,1.), dense=clamp(dial.y,0.,1.5), airy=clamp(-dial.y,0.,1.), quick=clamp(dial.z,0.,1.5), still=clamp(-dial.z,0.,1.);
  if(hot>0.){
    vec4 big=noise3(L+2.7,.27,Ln); float patchy=smoothstep(.3,.62,big.g+(hot-1.)*.15), seam=min(abs(big.r-.5)*1.1,abs(a.g-.48)*.75+.012)+b.b*.012, crack=smoothstep(.034,.004,seam)*patchy, throb=.8+.2*sin(uTime*1.1+a.b*9.);
    albedo=mix(albedo,albedo*.28+vec3(.012,.008,.006),min(1.,hot)*(.45+a.g*.4)); rough=mix(rough,.85,min(1.,hot));
    float deep=crack*(.5+a.g*.5)+smoothstep(.13,.0,seam)*.34*patchy+(1.-height)*.12*hot;
    glow+=ember(deep*throb*(.58+hot*.3));
  }
  if(cold>0.){
    float fern=smoothstep(.5,.0,abs(fract(b.a*3.+a.r*2.)-.5)), rime=smoothstep(.42,.95,cold*.36+n.y*.34+(height-.5)*.7+(b.b-.5)*.5+(a.g-.5)*.9+fern*.1);
    albedo=mix(albedo,vec3(.36,.45,.53)*(.62+b.b*.5+fern*.14),rime*.82); rough=mix(mix(rough,.18,cold*.5),.62,rime); thin=mix(thin,.4,rime*cold);
    vec4 g=noise3(L,31.,Ln); glow+=uSkyCol*smoothstep(.84,.97,g.b)*rime*.3;
  }
  if(dense>0.){ float d=min(1.,dense); albedo=mix(albedo,albedo*vec3(.42,.36,.32)+vec3(.012,.008,.005),d); metal=mix(metal,.55,d*.8); rough=mix(rough,.36+b.g*.2,d*.8); }
  if(airy>0.){ albedo=mix(albedo,mix(albedo,vec3(dot(albedo,vec3(.4,.45,.15))),.5)*1.25+vec3(.05,.052,.05),airy*.8); glow+=vec3(1.,.95,.82)*rim*(.12+.05*sin(uTime*1.3))*airy; }
  if(quick>0.){ vec4 s=noise3(vec3(L.x,L.y*.1-uTime*.075,L.z),1.5,Ln); float line=smoothstep(.56,.86,s.g)*(.35+smoothstep(.4,.7,a.b)); glow+=vec3(.36,.8,.26)*(line*.2+rim*.12)*(.5+height)*quick; }
  if(still>0.){ float ring=abs(fract((a.r+a.g*.4)*6.-uTime*.035)-.5); albedo=mix(albedo,albedo*vec3(.72,.98,.95),still*.7); rough=mix(rough,.24,still*.5); glow+=vec3(.16,.62,.54)*(smoothstep(.16,.0,ring)*smoothstep(.42,.68,b.g)*(1.3-height)*.14+rim*.16)*still; }
}
`;

const PRELUDE = 'vec3 L=vColor, Ln=normalize(vLn+vec3(0.,.00001,0.)); Lx=dFdx(L); Ly=dFdy(L); if(!gl_FrontFacing) Ln=-Ln; vec4 dial=vMisc;';

/** Gives a lit material what each instance carries. */
const dressed = (m: THREE.ShaderMaterial, extra = '') => {
  for (const q of [m, m.userData.shadow as THREE.ShaderMaterial | undefined]) if (q) q.vertexShader = q.vertexShader.replace('void main(){', 'in vec4 aLook; in vec2 aPart; out vec3 vLn; out vec2 vPart; flat out vec3 vAcross, vUp, vOut;\nvoid main(){');
  m.fragmentShader = m.fragmentShader.replace('void main(){', `${HEAD}${extra}\nvoid main(){`);
  return m;
};
const VERTEX = `vec3 S=max(vec3(length(M[0].xyz),length(M[1].xyz),length(M[2].xyz)),vec3(.0001));
  vAcross=M[0].xyz/S.x; vUp=M[1].xyz/S.y; vOut=M[2].xyz/S.z; vLn=normal/S+vec3(0.,.00001,0.); n=normalize(vAcross*vLn.x+vUp*vLn.y+vOut*vLn.z); vColor=position*S; vMisc=aLook; vPart=aPart;`;

const solid = (fragment: string, o: Partial<MatOptions> = {}, extra = '') => dressed(litMaterial({
  ...o, vertex: `${VERTEX} ${o.vertex ?? ''}`, fragment: `${PRELUDE} ${fragment}`,
}), extra);

const SPELLED = 'spelled(dial,L,Ln,height,p,albedo,n,rough,metal,thin,glow);';

/** Cut or broken stone with no map of its own. `mossy` is how much grows on it and `up` which way that grows. */
const STONE = (mossy: number, up = 'n') => `
  Scan s=sides(S_CLIFF,L,.62,Ln), f=sides(S_ROCK,L+3.1,.9,Ln); vec4 broad=noise3(L,.21,Ln);
  float height=s.height*.6+f.height*.4, grey=dot(mix(s.albedo,f.albedo,.55),vec3(.4,.45,.15));
  albedo=mix(vec3(grey),mix(s.albedo,f.albedo,.7),.24)*vec3(.88,.96,1.04)*mix(.62,1.08,broad.g); rough=mix(s.rough,f.rough,.5); open=mix(s.open,f.open,.5);
  n=turned(normalize(mix(s.n,f.n,.5)));
  float touched=clamp(abs(dial.x)*1.4,0.,1.);
  soak(albedo,rough,uWet*(1.-touched),.7);
  moss(clamp((${up}.y*.75+(broad.r-.5)*1.5+(1.-height)*.25)*${mossy.toFixed(2)},0.,1.)*(1.-touched),L,Ln,albedo,n,rough,thin);`;

/** A scanned boulder brought to the cold grey of this valley. */
const BOULDER = `
  float grey=dot(albedo,vec3(.4,.45,.15)), height=clamp(grey*1.7,0.,1.); vec4 broad=noise3(L,.3,Ln); vec3 N=unturned(n);
  albedo=mix(vec3(grey),albedo,.16)*vec3(.82,.92,1.)*mix(.6,1.1,broad.g);
  Scan f=sides(S_ROCK,L,.8,Ln); albedo=mix(albedo,mix(vec3(dot(f.albedo,vec3(.33))),f.albedo,.45)*vec3(.85,.95,.95),.4); n=normalize(n+turned(f.n-Ln)*.5);
  float touched=clamp(abs(dial.x)*1.4,0.,1.);
  soak(albedo,rough,uWet*(1.-touched),.7);
  moss(clamp(N.y*.72+(broad.r-.5)*1.7+(1.-open)*.5-.08,0.,1.)*(1.-touched)*(1.-clamp(-dial.y,0.,1.)*.5),L,Ln,albedo,n,rough,thin);
  ${SPELLED}`;

const ICE = `
  vec3 v=normalize(uEye-p), V=normalize(unturned(v)); float nv=clamp(dot(n,v),0.,1.);
  vec4 a=noise3(L,.5,Ln), b=noise3(L,2.1,Ln); n=normalize(n+turned(vec3(a.b,b.g,a.g)-.5)*.16+(b.rbg-.5)*.07);
  // What hangs inside is found by looking on past the surface, a little deeper each time.
  vec3 into=normalize(refract(-V,Ln,.76)); float haze=0., cracks=0., bubbles=0.;
  for(int i=1;i<=4;i++){
    float k=float(i)*.11; vec3 q=L+into*k; float fade=1.-float(i)*.17;
    vec4 c=texture(uNoise,q.xz*.43+q.y*vec2(.37,.21)), d=texture(uNoise,q.xy*1.7+q.z*vec2(.9,1.3));
    cracks+=smoothstep(.022,.0,abs(c.r-.5))*smoothstep(.35,.7,c.b)*fade; bubbles+=smoothstep(.17,.05,d.a)*smoothstep(.5,.7,c.g)*fade; haze+=smoothstep(.35,.85,c.g*.7+d.b*.4)*fade*.25;
  }
  float deep=clamp(nv*1.15,0.,1.); vec3 body=mix(vec3(.13,.27,.34),vec3(.03,.135,.2),deep);
  float snow=smoothstep(.66,.95,n.y*.8+(a.g-.5)*1.1+(b.b-.5)*.4), white=clamp(cracks*.55+bubbles*.35+haze*.4,0.,1.);
  albedo=mix(mix(body,vec3(.42,.55,.62),white*.7),vec3(.3,.345,.39)*(.7+b.b*.5),snow*.85);
  float through=1.-snow; rough=mix(.13+b.b*.16,.85,snow); thin=.25; open=1.;
  glow=(vec3(.05,.2,.27)*(1.-deep*.5)+white*vec3(.12,.17,.19))*(uSkyCol+uSunCol*.12)*through;
  alpha=clamp(mix(.42,1.,pow(1.-nv,1.6))+white*.4+snow*.7,0.,1.);`;

/** Boards and straps, by what each part was marked with. */
const WOODEN = `
  float seed=vPart.y, height=.5; vec4 broad=noise3(L+seed,.5,Ln); vec2 ux=dFdx(vUv), uy=dFdy(vUv); vec3 grain=scanGrad(S_WOOD,vUv,ux,uy).n, grained=bumped(vec3(grain.xy*1.5,grain.z),n,p,vUv);
  if(vPart.x>.5){ iron(L,Ln,albedo,n,rough,metal,open); }
  else {
    Scan s=scanGrad(S_WOOD,vUv,ux,uy); height=s.height; float tone=fract(seed*.618);
    albedo=mix(s.albedo,vec3(dot(s.albedo,vec3(.33))),.35)*mix(vec3(.52,.44,.36),vec3(.86,.8,.72),tone)*mix(.7,1.05,broad.g); rough=s.rough; open=s.open;
    n=grained;
    float edge=max(max(min(abs(L.x),abs(L.y)),min(abs(L.y),abs(L.z))),min(abs(L.x),abs(L.z)));
    albedo*=mix(1.,.7,smoothstep(.55,.2,s.height));
    soak(albedo,rough,uWet*(1.-clamp(abs(dial.x),0.,1.)),.9);
    moss(clamp(n.y*.6+(broad.r-.5)*1.9+smoothstep(.4,.62,edge)*.12-.34,0.,1.)*.8*(1.-clamp(dial.x*2.,0.,1.)),L,Ln,albedo,n,rough,thin);
  }
  float burnt=clamp(dial.w,0.,1.);
  albedo=mix(albedo,vec3(.012,.011,.011),burnt*.95); rough=mix(rough,.95,burnt);
  glow+=ember(burnt*(1.15-height*.9+broad.g*.3)*(.8+.2*sin(uTime*3.+broad.r*20.)))*.9;
  ${SPELLED}`;

/**
 * The great stones. `dial.w` is which runes: the first, and eight for each step of the second. Runes, the rings about
 * them and the lines that join ring to ring are one field of depth, laid on the six sides of the ball. The eye is
 * followed down into it, so that a cut has walls, and its floor shifts behind its lip as he walks past.
 */
const CARVED = /* glsl */ `
uniform sampler2D uRunes; uniform vec3 uRuneCol[8];
const float WIDE=.61, CUT=.055;
vec2 carving(vec2 q,int which,float blur){
  vec2 k=vec2(q.x,-q.y)*.74+.5; float r=length(q), rune=.22;
  if(max(abs(k.x-.5),abs(k.y-.5))<.49) rune=textureLod(uRunes,vec2((k.x+float(which))/8.,k.y),blur).r*.2252;
  return vec2(rune,min(abs(r-.75),max(min(abs(q.x),abs(q.y)),.75-r)));
}
float cutAt(vec2 q,int which,float blur,float worn){
  vec2 d=carving(q,which,blur); return max(smoothstep(.07,.026,d.x+worn*.016),smoothstep(.044,.014,d.y+worn*.02)*.72);
}`;

const RUNED = `
  ${STONE(0.8, 'Ln')}
  vec3 d=normalize(L), m=abs(d), T, B; vec2 q; int side=0;
  if(m.x>m.y&&m.x>m.z){ float s=sign(d.x); q=vec2(-d.z*s,d.y)/m.x; T=vec3(0.,0.,-s); B=vec3(0.,1.,0.); }
  else if(m.y>m.z){ float s=sign(d.y); q=vec2(d.x,-d.z*s)/m.y; T=vec3(1.,0.,0.); B=vec3(0.,0.,-s); }
  else { float s=sign(d.z); q=vec2(d.x*s,d.y)/m.z; T=vec3(s,0.,0.); B=vec3(0.,1.,0.); side=1; }
  q=atan(q)*4./PI; T=normalize(T-Ln*dot(T,Ln)); B=normalize(B-Ln*dot(B,Ln));
  int one=int(mod(dial.w+.5,8.)), two=int((dial.w+.5)/8.)-1, which=side==1&&two>=0?two:one;
  vec3 V=unturned(normalize(uEye-p)), P=vec3(dot(V,T),dot(V,B),max(dot(V,Ln),.22));
  float pixel=(length(dFdx(p))+length(dFdy(p)))*.5/WIDE, blur=log2(max(1.,pixel*95.)), worn=broad.b*.7+noise3(L,1.3,Ln).g-.7;
  vec2 stride=-P.xy/P.z*(CUT/WIDE)/10.; float down=0., cut=cutAt(q,which,blur,worn);
  for(int i=0;i<10&&down<cut;i++){ down+=.1; q+=stride; cut=cutAt(q,which,blur,worn); }
  float e=max(.007,pixel*.7); vec2 lean=vec2(cutAt(q+vec2(e,0.),which,blur,worn)-cutAt(q-vec2(e,0.),which,blur,worn),cutAt(q+vec2(0.,e),which,blur,worn)-cutAt(q-vec2(0.,e),which,blur,worn))/(2.*e)*(CUT/WIDE);
  n=normalize(n+turned(T*lean.x+B*lean.y+Ln*.0001)*min(1.6,length(lean))*1.1);
  vec2 off=carving(q,which,blur); float near=min(off.x,off.y+.035);
  // Moss and lichen have crept into some of it, and hold the light back there.
  float choked=smoothstep(.56,.74,broad.r*.6+noise3(L+5.,.9,Ln).b*.55)*.85;
  moss(cut*choked*1.3,L,Ln,albedo,n,rough,thin);
  float lichen=smoothstep(.56,.74,noise3(L,2.4,Ln).r*.75+height*.3)*smoothstep(.02,.07,near)*(1.-clamp(abs(dial.x),0.,1.)); albedo=mix(albedo,vec3(.2,.235,.205)*(.5+height*.9),lichen*.55);
  open*=1.-cut*.55; albedo*=1.-cut*.35;
  spelled(vec4(dial.xyz,0.),L,Ln,height,p,albedo,n,rough,metal,thin,glow);
  vec3 c=uRuneCol[which]; float breath=.72+.28*sin(uTime*.9+dot(d,vec3(1.3,.7,.9))), wisp=.55+.9*texture(uNoise,q*.35+uTime*vec2(.013,.021)).g;
  float spill=exp(-near*17.)*(1.-cut);
  vec3 pure=c*c; float bed=smoothstep(.55,1.,cut)*(1.-choked), heart=smoothstep(.034,.0,off.x);
  glow+=mix(pure,c,heart*.8)*bed*(.34+heart*.85)*wisp*breath;
  glow+=pure*(albedo*1.6+.012)*breath*(spill*.75+cut*(1.-bed)*1.5);`;

const runed = () => {
  const colors = RUNES.map((r) => new THREE.Vector3(...RUNE_COLOR[r]));
  return solid(RUNED, { uniforms: { uRunes: { value: runeField() }, uRuneCol: { value: colors } } }, CARVED);
};

/** `dial` here is how far down it is, how many rings it wants, and the seconds. */
const PLATE = `
  float pressed=dial.x, rings=dial.y;
  ${STONE(0.55).replace(/dial\.x/g, '0.')}
  float r=length(L.xz)/dial.z, a=atan(L.x,L.z), top=smoothstep(.6,.9,Ln.y), off=1.;
  vec3 out3=normalize(vec3(L.x,0.001,L.z)), V=unturned(normalize(uEye-p)); r-=dot(V,out3)/max(V.y,.25)*.012*top;
  for(float i=0.;i<rings;i++){ float o=r-(.86-i*.21); if(abs(o)<abs(off)) off=o; }
  vec4 fine=noise3(L,1.3,Ln); float worn=(broad.b*.6+fine.g*.7-.62)*.03, near=abs(off), cut=smoothstep(.03,.012,near+worn)*top, wall=cut*(1.-cut)*4., choked=smoothstep(.5,.66,broad.r*.55+fine.b*.5), joint=smoothstep(.016,.004,abs(abs(fract(a/PI*3.)-.5)-.5)/3.*PI*r)*smoothstep(.88,.9,r);
  albedo*=1.-.6*max(cut,joint); open*=1.-.6*max(cut,joint); n=normalize(n-turned(out3)*sign(off)*wall*.95);
  moss(cut*choked*1.2,L,Ln,albedo,n,rough,thin);
  float breath=.75+.25*sin(uTime*1.2-r*3.), spill=exp(-near*20.)*top*(1.-cut), heart=smoothstep(.011,.0,near+worn*.4)*top*(1.-choked*.92);
  glow=vec3(1.,.55,.18)*breath*(.3+pressed*1.5)*(heart*(.45+fine.r*.6)+cut*.05+spill*albedo*1.3);`;

const BRAZIER = `
  if(vPart.x>1.5){
    float lit=dial.x; vec4 a=noise3(L+vPart.y,3.,Ln); albedo=mix(vec3(.02),vec3(.2,.19,.18),smoothstep(.55,.8,a.g)*lit*.6+smoothstep(.75,.9,a.g)*.2); rough=.95;
    n=normalize(n+turned(a.rgb-.5)*.7); soak(albedo,rough,uWet*(1.-lit),.6); open=.6;
    glow=ember(lit*(1.25-max(0.,n.y)*.5-a.b*.45+.2*sin(uTime*1.7+vPart.y*4.)))*1.6;
  } else { iron(L,Ln,albedo,n,rough,metal,open); float sooty=smoothstep(.9,1.25,L.y)*dial.x; albedo*=1.-sooty*.5; }`;

/** `dial.x` is frost below nothing, or how far it has burnt, and `dial.y` how much of it is gone. */
const BRIAR = `
  float old=vPart.y, height=.5; vec4 a=noise3(L,1.1,Ln); Scan s=scan(S_BARK,vUv); vec3 barked=bumped(s.n,n,p,vUv);
  if(vPart.x>2.5){
    float rib=smoothstep(.1,.0,abs(vUv.x)), vein=smoothstep(.12,.0,abs(fract(vUv.y*6.-abs(vUv.x)*1.4)-.5)*.5);
    albedo=mix(vec3(.035,.05,.022),vec3(.11,.06,.03),smoothstep(.35,.9,old+a.g*.4))*(.8+rib*.6+vein*.25); thin=.7; rough=.5; n=normalize(n+(a.rgb-.5)*.3);
  } else {
    height=s.height; albedo=mix(vec3(.07,.032,.028),s.albedo*vec3(.2,.165,.16),smoothstep(.15,.6,old)); rough=mix(.5,s.rough,old); n=barked; open=s.open;
    moss(clamp(n.y*.5+(a.r-.5)*1.6+old*.3-.25,0.,1.)*(1.-clamp(abs(dial.x)*3.,0.,1.)),L,Ln,albedo,n,rough,thin);
  }
  open*=mix(.42,1.,clamp(length(L.xz)*.5+L.y*.16,0.,1.));
  soak(albedo,rough,uWet*(1.-clamp(abs(dial.x),0.,1.)),.55);
  if(dial.x>0.){ float bite=a.g*.6+a.b*.4-dial.y; if(bite<0.) discard; albedo*=.25; glow+=ember((1.-smoothstep(0.,.2,bite))*.85+dial.x*.25*(1.-height))*1.1; }
  else spelled(vec4(dial.x,0.,0.,0.),L,Ln,height,p,albedo,n,rough,metal,thin,glow);`;

/** `dial` is how charred it is, how cold, and then how new: 1 is just grown. */
const LIMB = `
  Scan s=scan(S_BARK,vUv); float height=s.height, char_=dial.x, fresh=dial.z; vec4 a=noise3(p,.5,n);
  albedo=mix(s.albedo*vec3(.62,.66,.55),vec3(.12,.2,.06)*(.6+s.height*.8),fresh*.8); rough=mix(s.rough,.5,fresh); open=s.open; n=bumped(vec3(s.n.xy*1.4,s.n.z),n,p,vUv);
  soak(albedo,rough,uWet*(1.-char_),.7);
  moss(clamp(n.y*.6+(a.r-.5)*1.5,0.,1.)*(1.-fresh)*(1.-char_)*(1.-dial.y),p,n,albedo,n,rough,thin);
  albedo=mix(albedo,vec3(.012),char_); glow=ember(smoothstep(0.,.25,char_)*(1.2-height)*(1.15-char_*.45)*(.85+.15*sin(uTime*4.+p.y*7.)))*1.5;
  glow+=vec3(.25,.7,.18)*fresh*fresh*.12;
  if(dial.y>0.) spelled(vec4(-dial.y,0.,0.,0.),p,n,height,p,albedo,n,rough,metal,thin,glow);`;

const LEAF = `
  float x=abs(vUv.x), rib=smoothstep(.07,.015,x), side=fract(vUv.y*7.-x*2.1), vein=smoothstep(.13,.03,abs(side-.5))*(1.-x*.6), fine=texture(uNoise,vUv*vec2(1.3,2.1)).b; vec4 a=texture(uNoise,vUv*.21+dial.z);
  albedo=mix(vec3(.05,.105,.026),vec3(.1,.165,.04),a.g)*(.75+fine*.45)*mix(vec3(1.),vec3(1.25,1.05,.6),smoothstep(.75,1.,x+vUv.y*.35)*a.r);
  albedo=mix(albedo,vec3(.17,.24,.08),max(rib*.7,vein*.38)); n=normalize(n+turned(Ln*.001+vec3(sign(vUv.x)*(rib-.3)*.3,cos(side*2.*PI)*.22,0.))); thin=.95-rib*.35; rough=.42+fine*.2; open=.9;
  soak(albedo,rough,uWet*.7,.12); albedo=mix(albedo,vec3(.02,.016,.012),dial.x); glow=vec3(.5,1.,.35)*dial.w*(.12+vein*.4+rib*.5);
  if(dial.y>0.) spelled(vec4(-dial.y,0.,0.,0.),L,Ln,.5,p,albedo,n,rough,metal,thin,glow);`;

// ---- What has no surface -------------------------------------------------------------------------

const PLACE = 'mat4 M=instanceMatrix; vec3 at=M[3].xyz, S=vec3(length(M[0].xyz),length(M[1].xyz),length(M[2].xyz)); vUv=position.xy; vLook=aLook;';
const air = (o: { vertex: string; fragment: string; soft?: number; vertexHead?: string; fragmentHead?: string }) => airMaterial({
  ...o, vertexHead: `in vec4 aLook; out vec2 vUv; flat out vec4 vLook; ${o.vertexHead ?? ''}`, fragmentHead: `in vec2 vUv; flat in vec4 vLook; ${o.fragmentHead ?? ''}`, vertex: `${PLACE} ${o.vertex}`,
});

const FLAME = {
  vertex: 'p=at+right*position.x*S.x*1.25+vec3(0.,1.,0.)*(position.y*.5+.42)*S.y*2.5+eyeward*.06;',
  fragment: /* glsl */ `
    float seed=vLook.x, y=vUv.y*.5+.5, t=uTime*(1.+fract(seed*3.7)*.25)+seed*17.;
    float a=texture(uNoise,vec2(vUv.x*.16+seed,y*.26-t*.42)).g-.5, b=texture(uNoise,vec2(vUv.x*.4-seed*2.,y*.52-t*.8)).b-.5;
    float x=vUv.x+(a*1.5+b*.55)*y*(1.1-y*.3), wide=.66*pow(max(0.,1.-y),.62)*smoothstep(-.03,.34,y);
    float foot=1.-smoothstep(0.,.3,y+b*.25), f=1.-abs(x)/max(wide,.03)-y*.22+(a+b)*1.5-foot*.55, body=smoothstep(.0,.6,f)*smoothstep(1.,.6,y)*smoothstep(0.,.24,y)*smoothstep(1.,.8,abs(vUv.x)), core=smoothstep(.45,1.25,f+.25*(1.-y));
    vec3 c=mix(vec3(.5,.05,.004),vec3(1.,.29,.035),smoothstep(.1,.85,body))+vec3(.55,.42,.16)*core*core;
    light=c*body*(.75+core*.6)*vLook.y; cover=body*.8*vLook.y;`,
  soft: 0.18,
};

/** A soft light with nothing in the middle of it but more light. `aLook` is its colour and strength. */
const GLOW = {
  vertex: 'p=at+(right*position.x*S.x+up*position.y*S.y);',
  fragment: 'float r=length(vUv), core=exp(-r*r*70.), halo=max(0.,exp(-r*r*7.)-.0009); if(r>1.) discard; light=vLook.rgb*vLook.a*(halo*.34+core*1.6)+vec3(1.)*vLook.a*core*.7;',
};

/** Only for what is far: a shaft whose light thins from its middle outward, and hangs in whatever drifts through it. */
const SHAFT = {
  vertex: 'vec3 flatRight=normalize(vec3(right.x,0.,right.z)+.00001); p=at+flatRight*position.x*S.x*2.6+vec3(0.,position.y*S.y*.5,0.); vAt=p;',
  vertexHead: 'out vec3 vAt;',
  fragmentHead: 'in vec3 vAt;',
  fragment: `float h=vUv.y*.5+.5, x=vUv.x*2.2, body=exp(-x*x*1.6)*.55+exp(-x*x*9.)*.45; body=max(0.,body-.0003);
    float drift=texture(uNoise,vec2(vAt.x+vAt.z,vAt.y*.6-uTime*.8)*.011).r*.7+texture(uNoise,vec2(vAt.x-vAt.z,vAt.y*.5-uTime*1.7)*.037).g*.5;
    light=mix(vLook.rgb,vec3(1.),.12)*vLook.a*body*pow(1.-h,1.5)*smoothstep(0.,.05,h)*(.25+drift*1.1);`,
  soft: 9,
};

/** A line of light that always turns its flat side to the eye. `position.y` runs along it. */
const ALONG = 'vec3 way=M[1].xyz/S.y, mid=at, side=cross(way,normalize(uEye-mid)); side/=max(length(side),.05); p=mid+way*position.y*.5*S.y+side*position.x*S.x;';
const BEAM = {
  vertex: ALONG,
  fragment: `float k=vUv.y*.5+.5, wander=(texture(uNoise,vec2(k*.7-uTime*.9,vLook.a)).r-.5)*.8*sin(k*PI), x=vUv.x-wander, thread=exp(-x*x*260.), mist=max(0.,exp(-x*x*9.)-.0002);
    float ends=smoothstep(0.,.08,k)*smoothstep(1.,.93,k), beads=.45+.75*texture(uNoise,vec2(k*1.6-uTime*2.4,.3)).g;
    light=(vLook.rgb*mist*.3+mix(vLook.rgb,vec3(1.),.45)*thread*1.8)*beads*ends*vLook.a*(1.-smoothstep(.8,1.,abs(vUv.x)));`,
  soft: 0.1,
};
/** Which way a spell will go: a thread that thickens into a head like a drawn feather, with light running up it. */
const ARROW = {
  vertex: ALONG,
  fragment: `float k=vUv.y*.5+.5, x=abs(vUv.x), head=smoothstep(.6,.62,k), barb=.86*(1.-k)/.4, inner=barb*.55*smoothstep(.98,.6,k);
    float shaft=exp(-pow(x/(.03+k*.035),2.))*(1.-smoothstep(.86,.98,k))*smoothstep(0.,.3,k);
    float wing=head*smoothstep(barb+.03,barb-.05,x)*smoothstep(inner-.16,inner+.05,x)*smoothstep(1.,.965,k);
    float run=.6+.5*smoothstep(.35,0.,abs(fract(k*1.4-uTime*.8)-.5)), halo=exp(-x*x*9.)*.13*smoothstep(0.,.35,k)*smoothstep(1.,.75,k);
    vec3 c=vLook.rgb; light=(mix(c,vec3(1.),.35)*(shaft*1.1+wing*.95)*run+c*halo)*vLook.a; cover=(shaft+wing)*.35;`,
  soft: 0.05,
};

/** A ring to glide through: a few threads of light that wander round one another. `aLook.x` is how bright. */
const RING = {
  vertexHead: 'out float vRound;',
  fragmentHead: 'in float vRound;',
  vertex: `float a=position.x*2.*PI, far=distance(uEye,at), wide=.3+far*.0035, swell=sin(a*3.+uTime*.5)*.02+sin(a*5.-uTime*.7)*.014;
    vRound=position.x; p=(M*vec4(vec2(cos(a),sin(a))*(1.+swell+position.y*wide/S.x),sin(a*2.+uTime*.6)*.03,1.)).xyz;`,
  fragment: `float a=vRound*2.*PI, y=vUv.y, sum=0.;
    for(int i=0;i<3;i++){ float k=float(i), w=(sin(a*(2.+k)+uTime*(.4+k*.17)+k*2.1)*.3+sin(a*(5.-k)-uTime*.6)*.12), d=y-w; float along=texture(uNoise,vec2(vRound*2.+k*.3-uTime*(.02+k*.011),k*.37)).g; sum+=exp(-d*d*(420.-k*90.))*smoothstep(.42,.8,along)*(1.-k*.2)*(.35+.65*smoothstep(-.6,.8,sin(a*(1.+k)+uTime*.31+k*2.4))); }
    light=mix(vec3(1.,.74,.42),vec3(1.,.95,.86),clamp(sum*.6,0.,1.))*(sum*1.1+max(0.,exp(-y*y*5.)-.007)*.07)*vLook.x;`,
};
const RING_MOTES = {
  vertexHead: 'in vec3 aSeed;',
  vertex: `float a=aSeed.x*2.*PI+uTime*(.05+aSeed.y*.09), off=(aSeed.z-.5); float far=distance(uEye,at);
    vec3 c=(M*vec4(vec2(cos(a),sin(a))*(1.+off*.3+sin(uTime*.4+aSeed.y*40.)*.03),sin(uTime*.33+aSeed.z*30.)*.2,1.)).xyz;
    float s=(.02+aSeed.y*aSeed.y*.07+far*.0009)*(.6+.4*sin(uTime*(1.+aSeed.z)+aSeed.x*60.)); p=c+(right*position.x+up*position.y)*s;`,
  fragment: 'float r=length(vUv); light=vec3(1.,.82,.55)*(max(0.,exp(-r*r*6.)-.0025)*.55+exp(-r*r*50.))*vLook.x;',
};
const ringMotes = (n: number) => {
  const one = card();
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(n * 12);
  const seed = new Float32Array(n * 12);
  const index: number[] = [];
  for (let i = 0; i < n; i++) {
    pos.set(one.attributes.position.array as Float32Array, i * 12);
    for (let k = 0; k < 4; k++) seed.set([(i + 0.5) / n, (i * 0.618) % 1, (i * 0.754) % 1], (i * 4 + k) * 3);
    index.push(...[0, 2, 1, 2, 3, 1].map((k) => k + i * 4));
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
  return g.setIndex(index);
};

/** Water stood on its edge, falling and never landing. `position` is a flat card, stood along the gap. */
const WALL = {
  vertexHead: 'out vec3 vAt;',
  fragmentHead: 'in vec3 vAt;',
  vertex: 'p=(M*vec4(0.,position.y*.5,position.x*.5,1.)).xyz; p+=M[0].xyz/S.x*(sin(p.x*1.3+p.z*1.1+uTime*1.4)*.06+(position.y-1.)*.07); vAt=p;',
  fragment: `float h=vUv.y*.5+.5, along=vAt.x+vAt.z; vec4 a=texture(uNoise,vec2(along*.09,vAt.y*.05+uTime*.16)), b=texture(uNoise,vec2(along*.37,vAt.y*.13+uTime*.42));
    float streak=smoothstep(.5,.85,a.g*.45+b.b*.6), foam=smoothstep(.84,1.,h+(texture(uNoise,vec2(along*.19,uTime*.11)).r-.5)*.12), ends=smoothstep(1.,.93,abs(vUv.x));
    vec3 deep=mix(vec3(.006,.018,.022),vec3(.03,.065,.07),h)*(uSkyCol*2.5+.05);
    cover=(.72+streak*.2+foam*.2)*ends; light=(deep*(.7+a.r*.6)+uSkyCol*(streak*.1+foam*.4)+uSunCol*foam*.08)*ends;`,
  soft: 0.35,
};

// ---- The list ------------------------------------------------------------------------------------

/** Fits a scan to a box two across, so that a body's own size can be laid straight onto it. */
const fitted = (p: Part) => {
  const box = new THREE.Box3().setFromBufferAttribute(p.lods[0].attributes.position as THREE.BufferAttribute);
  const c = box.getCenter(new THREE.Vector3());
  const s = box.getSize(new THREE.Vector3());
  return p.lods.map((g) => g.translate(-c.x, -c.y, -c.z).scale(2 / s.x, 2 / s.y, 2 / s.z));
};
const one = (g: THREE.BufferGeometry, material: THREE.ShaderMaterial): Kind => ({ lods: [g], far: [], material });
const boulder = (p: Part): Kind => ({ lods: fitted(p), far: [26, 80], material: dressed(scannedMaterial(p.maps, { vertex: VERTEX, fragment: PRELUDE + BOULDER })) });

/** Where each part of the chest belongs, since the file keeps only their shapes. The lid turns about its own hinge. */
const CHEST = { bottom: [0, 0.016, 0], handle_left: [-0.468, 0.294, 0], handle_right: [0.468, 0.294, 0], lock: [0, 0.422, 0.258] } as const;
export const HINGE = { y: 0.4205, z: -0.257 };

/** Loads and builds everything loose, grown or cast. */
export async function loadStuff() {
  const [[a], [b], [flat], chest] = await Promise.all([loadModel('boulder_a'), loadModel('boulder_b'), loadModel('slab'), loadModel('coffer')]);
  const chestMat = () => dressed(scannedMaterial(chest[0].maps, {
    vertex: VERTEX,
    fragment: `${PRELUDE} float grey=dot(albedo,vec3(.33)); vec4 broad=noise3(L,.8,Ln); albedo=mix(vec3(grey),albedo,.6)*vec3(.72,.74,.76)*mix(.65,1.05,broad.g); metal=smoothstep(.1,.03,grey)*.6;
      soak(albedo,rough,uWet,.75); moss(clamp(n.y*.5+(broad.r-.5)*1.9+(1.-open)*.5-.42,0.,1.)*.8,L,Ln,albedo,n,rough,thin);`,
  }));
  const piece = (end: string) => chest.find((p) => p.name.endsWith(end))!;
  const base = [0, 1].map((lod) => {
    const parts = Object.entries(CHEST).map(([k, at]) => piece(k).lods[lod].translate(at[0], at[1], at[2]));
    return mergeGeometries(parts)!;
  });
  return {
    rockA: boulder(a),
    rockB: boulder(b),
    slab: { ...boulder(flat), far: [30] },
    runed: { lods: [hewn({ cuts: 26, detail: 42, soft: 0.035, rough: 0.1, seed: 12, deep: 0.1 }), hewn({ cuts: 26, detail: 14, soft: 0.035, rough: 0.1, seed: 12, deep: 0.1 })], far: [22], material: runed() },
    pebble: one(hewn({ cuts: 12, detail: 4, soft: 0.05, rough: 0.3, seed: 5, deep: 0.3 }), solid(`${STONE(0.2)} ${SPELLED}`)),
    plate: one(roundel(), solid(PLATE)),
    drum: { lods: [drum(56, 12, 3), drum(20, 5, 3)], far: [40], material: solid(`L+=vec3(dial.w*3.1,dial.w*1.7,dial.w); ${STONE(1.15)}`) },
    pan: one(pan(), solid(ICE, { transparent: true })),
    berg: one(hewn({ cuts: 15, detail: 22, soft: 0.012, rough: 0.05, seed: 31, deep: 0.42 }), solid(ICE, { transparent: true })),
    crate: { lods: [crate(), crate(true)], far: [22], material: solid(WOODEN) },
    chest: { lods: base, far: [18], material: chestMat() },
    lid: { lods: piece('lid').lods, far: [18], material: chestMat() },
    brazier: { lods: [brazier(), brazier(true)], far: [20], material: solid(BRAZIER, { side: THREE.DoubleSide }) },
    cage: { lods: [cage(), cage(true)], far: [28], material: solid('iron(L,Ln,albedo,n,rough,metal,open);', { side: THREE.DoubleSide }) },
    briar: {
      lods: [thicket({ canes: 92, sides: 5, steps: 20, thorns: 24, leaves: 4 }), thicket({ canes: 92, sides: 3, steps: 9, thorns: 5, leaves: 2 })], far: [30],
      material: solid(BRIAR, { side: THREE.DoubleSide, vertex: 'if(aLook.x>0.) p.xz+=vec2(sin(uTime*9.+position.y*7.),cos(uTime*8.+position.x*9.))*.03*position.y*step(aLook.x,.9);' }),
    },
    leaf: { lods: [leaf(), leaf(3, 1)], far: [14], material: solid(LEAF, { side: THREE.DoubleSide, vertex: 'p=sway(p,position.y*S.y*.05);' }) },
    flame: one(card(), air(FLAME)),
    glow: one(card(), air(GLOW)),
    shaft: one(card(), air(SHAFT)),
    beam: one(card(), air(BEAM)),
    arrow: one(card(), air(ARROW)),
    ring: one(ribbon(96), air(RING)),
    ringMotes: one(ringMotes(90), air(RING_MOTES)),
    wall: one(card(), air(WALL)),
  } satisfies Record<string, Kind>;
}
export type Stuff = Awaited<ReturnType<typeof loadStuff>>;

/** The bark of whatever has grown, whose mesh `Vines` makes afresh. */
export const limbMaterial = () => solid(LIMB);
