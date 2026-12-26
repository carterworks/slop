import * as THREE from 'three';
import { ORIGIN_X, ORIGIN_Z, SPAN, CELL, type Land } from '../world/land';
import { BOG } from '../world/places';
import { LIE_GLSL, lieOfLand } from './lie';
import { litMaterial } from './shared';

const QUADS = 32;
const LEVELS = 12;
/** Below this the patches are finer than the land's own grid, and only carry stones, ruts and cushions. */
const LEAF = QUADS * CELL;
const FINEST = LEAF / 2 ** 6;
const MAX = 1000;

const rangeOf = (size: number) => size * 2.1;

/** A quadtree of one shared patch. Patches slide into their parent's shape before they swap, so nothing pops. */
export class Terrain {
  readonly mesh: THREE.InstancedMesh;
  private readonly at = new Float32Array(MAX * 3);
  private readonly attr: THREE.InstancedBufferAttribute;
  private readonly box = new THREE.Box3();
  private count = 0;
  private aloft = 0;

  constructor(private readonly land: Land) {
    const geo = new THREE.PlaneGeometry(1, 1, QUADS, QUADS);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0.5, 0, 0.5);
    this.attr = new THREE.InstancedBufferAttribute(this.at, 3);
    this.attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aNode', this.attr);
    const mat = litMaterial({
      shadow: false,
      uniforms: { uLie: { value: lieOfLand(land) } },
      head: GROUND_GLSL,
      fragmentHead: LAYERS_GLSL,
      vertex: /* glsl */ `
        float size=aNode.z, cell=size/${QUADS}.;
        vec2 g=position.xz*${QUADS}.;
        vec2 xz=aNode.xy+g*cell;
        float d=distance(uEye,vec3(xz.x,landHeight(xz),xz.y));
        float k=smoothstep(.72,.96,d/(size*2.1));
        xz=aNode.xy+(g-fract(g*.5)*2.*k)*cell;
        p=vec3(xz.x,landHeight(xz),xz.y);
        ${RELIEF_VERTEX}`,
      fragment: TERRAIN_FRAGMENT,
    });
    mat.vertexShader = mat.vertexShader.replace('void main(){', 'in vec3 aNode;\nvoid main(){');
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.frustumCulled = false;
    // Drawn after all that stands on it, as it costs the most a pixel and most of it is hidden.
    this.mesh.renderOrder = 1;
  }

  update(eye: THREE.Vector3, frustum: THREE.Frustum) {
    this.count = 0;
    const top = FINEST * 2 ** (LEVELS - 1);
    this.aloft = Math.max(0, eye.y - this.land.heightAt(eye.x, eye.z)) * 0.7;
    for (let z = 0; z < SPAN; z += top) for (let x = 0; x < SPAN; x += top) this.visit(ORIGIN_X + x, ORIGIN_Z + z, top, eye, frustum);
    this.mesh.count = this.count;
    this.attr.needsUpdate = true;
  }

  private visit(x: number, z: number, size: number, eye: THREE.Vector3, frustum: THREE.Frustum) {
    this.box.min.set(x, 10, z);
    this.box.max.set(x + size, 420, z + size);
    if (!frustum.intersectsBox(this.box)) return;
    const dx = Math.max(x - eye.x, 0, eye.x - x - size);
    const dz = Math.max(z - eye.z, 0, eye.z - z - size);
    if (size > FINEST && Math.hypot(dx, dz, size > LEAF ? 0 : this.aloft) < rangeOf(size / 2)) {
      const h = size / 2;
      this.visit(x, z, h, eye, frustum);
      this.visit(x + h, z, h, eye, frustum);
      this.visit(x, z + h, h, eye, frustum);
      this.visit(x + h, z + h, h, eye, frustum);
      return;
    }
    if (this.count >= MAX) return;
    this.at[this.count * 3] = x;
    this.at[this.count * 3 + 1] = z;
    this.at[this.count * 3 + 2] = size;
    this.count++;
  }
}


const PILLOW = 0.23;
const MOUND = 0.062;
const STONES = 0.52;

/** For both stages, so that the geometry and its paint agree on where every rut, stone and cushion is. */
const GROUND_GLSL = /* glsl */ `
${LIE_GLSL}
/** How p.xz runs from pixel to pixel. A vertex leaves these at nothing, and so reads everything at its sharpest. */
vec2 PX=vec2(0.), PY=vec2(0.);
vec4 noise(vec2 xz,float k){ return textureGrad(uNoise,xz*k,PX*k,PY*k); }
struct Ground{ vec4 broad, mid, fine; float lane, wheel, rut, trodden, moss, stony, pool, mire; };
Ground groundAt(vec3 p,float up,vec4 cov,Lie lie){
  Ground g;
  g.broad=noise(p.xz,.0061); g.mid=noise(p.xz,.047); g.fine=noise(p.xz,.31);
  float ragged=(g.mid.g-.5)*.9+(g.fine.b-.5)*.6;
  g.lane=smoothstep(2.5,1.5,abs(lie.side)+ragged*1.3);
  g.wheel=lie.side+(g.mid.r-.5)*.7;
  float off=abs(g.wheel)-.66;
  g.rut=g.lane*exp(-off*off*22.);
  // The river counts as trodden too, but only its own gravel is bare.
  g.trodden=max(g.lane,smoothstep(.3,.8,cov.b+ragged*.8)*(lie.above<2.9?.3:1.));
  // The bog lies still, so its banks are peat and moss down to the water, where a river's are washed stone.
  g.mire=smoothstep(${(BOG.r * 1.3).toFixed(1)},${(BOG.r * 1.1).toFixed(1)},distance(p.xz,vec2(${BOG.x.toFixed(1)},${BOG.z.toFixed(1)})));
  float shore=smoothstep(.85,.2,lie.above+ragged*.8+g.mire*.75);
  g.stony=max(max(g.trodden*(1.-smoothstep(.55,.8,g.mid.b*.5+g.fine.g*.5)*.35),shore),smoothstep(.62,.78,g.mid.b*.6+g.broad.g*.4)*.55)*(1.-g.mire*.75);
  float damp=clamp(lie.hollow*.25,-.25,.3);
  float moss=cov.a*.55+.62+(g.broad.r-.5)*1.1+ragged*.75+damp+g.mire*.4;
  moss-=g.lane*(.35+g.rut*1.6)+(g.trodden-g.lane)*.5+shore*1.2;
  moss*=smoothstep(200.,110.,p.y+(g.broad.g-.5)*90.)*(1.-cov.g)*(1.-smoothstep(.1,.5,cov.r));
  g.moss=smoothstep(.12,.88,moss);
  g.pool=smoothstep(.36,.54,noise(p.xz+5.,.083).g*.75+g.broad.b*.25)*g.lane*smoothstep(.93,.975,up)*(1.-cov.r)*(1.-cov.g);
  return g;
}
const mat2 TURN=mat2(.8,.6,-.6,.8), BACK=mat2(.8,-.6,.6,.8);
vec2 pillowUv(vec2 xz,Ground g){ return TURN*xz*${PILLOW}+(g.mid.rg-.5)*.12; }
/** Moss grows as cushions upon cushions, so the same scan serves for both. */
float cushion(float mound,float pillow){ return smoothstep(.2,1.,mound*.42+pillow*.6); }
/** Centimetres of ground over the smooth land the feet stand on. */
float reliefOf(Ground g,float cushion_,float stone){
  float bare=1.-g.moss;
  return g.moss*(cushion_-.45)*.15+bare*(stone-.5)*mix(.018,.05,g.stony)-g.rut*.075-g.lane*.015;
}
float poolLevel(Ground g){ return mix(-.3,-.036,g.pool); }
vec2 shuffle(float i){ return sin(vec2(3.,7.)*i); }
float shuffled(vec2 xz,float k){ return noise(xz,k*.043).g*8.; }
float laidHeight(int s,vec2 xz,float tiles,float lod){
  vec2 uv=xz*tiles; float l=shuffled(xz,tiles), i=floor(l), k=smoothstep(.3,.7,l-i);
  return mix(textureLod(uScanA,vec3(uv+shuffle(i),s),lod).a,textureLod(uScanA,vec3(uv+shuffle(i+1.),s),lod).a,k);
}
`;

const RELIEF_REACH = 26;

const RELIEF_VERTEX = /* glsl */ `
  // From the place alone, never from the patch, or patches would not meet.
  d=distance(uEye,p);
  float fade=smoothstep(${RELIEF_REACH.toFixed(1)},${(RELIEF_REACH * 0.45).toFixed(1)},d);
  if(fade>0.){
    vec2 luv=landUv(xz); vec4 cov=textureLod(uCover,luv,0.);
    n=normalize(textureLod(uLandNormal,luv,0.).xyz*vec3(2.,1.,2.)-vec3(1.004,0.,1.004));
    Ground g=groundAt(p,n.y,cov,lieAt(xz,PX,PY));
    float lod=log2(max(1.,d*${((1.5 / QUADS) * 1024 * 0.5).toFixed(1)}));
    float pillow=cushion(textureLod(uScanA,vec3(xz*${MOUND},S_MOSS),max(0.,lod-3.)).a,textureLod(uScanA,vec3(pillowUv(xz,g),S_MOSS),max(0.,lod-1.1)).a);
    float stone=laidHeight(S_TRAIL,xz,${STONES},lod);
    p.y+=max(reliefOf(g,pillow,stone),poolLevel(g))*fade*smoothstep(.6,.8,n.y)*(1.-cov.g)*(1.-cov.r);
  }`;

const LAYERS_GLSL = /* glsl */ `
vec3 QX, QY;
/** A scan laid flat over the land at so many tiles a metre, shuffled so that it is never seen to repeat. */
Scan laid(int s,vec2 xz,float k){
  vec2 uv=xz*k, dx=PX*k, dy=PY*k;
  float l=shuffled(xz,k), i=floor(l), t=smoothstep(.3,.7,l-i);
  if(t<=0.) return scanGrad(s,uv+shuffle(i),dx,dy);
  if(t>=1.) return scanGrad(s,uv+shuffle(i+1.),dx,dy);
  return scanMix(scanGrad(s,uv+shuffle(i),dx,dy),scanGrad(s,uv+shuffle(i+1.),dx,dy),t);
}
/** A scan stood up against a face, from its two sides. The beds dip a little, as the hills' own rock does. */
Scan faced(int s,vec3 p,vec3 n,float k){
  vec2 w=n.xz*n.xz+.0001; w/=w.x+w.y; w=smoothstep(.2,.8,w); w/=w.x+w.y;
  vec2 sx=vec2(-p.z,p.y+p.z*.17)*k+.37, sz=vec2(p.x,p.y+p.x*.12)*k+.71;
  Scan r=Scan(vec3(0.),0.,vec3(0.),0.,0.);
  if(w.x>0.){ Scan q=scanGrad(s,sx,vec2(-QX.z,QX.y+QX.z*.17)*k,vec2(-QY.z,QY.y+QY.z*.17)*k);
    r.albedo+=q.albedo*w.x; r.height+=q.height*w.x; r.rough+=q.rough*w.x; r.open+=q.open*w.x; r.n+=vec3(0.,q.n.y,-q.n.x)*w.x; }
  if(w.y>0.){ Scan q=scanGrad(s,sz,vec2(QX.x,QX.y+QX.x*.12)*k,vec2(QY.x,QY.y+QY.x*.12)*k);
    r.albedo+=q.albedo*w.y; r.height+=q.height*w.y; r.rough+=q.rough*w.y; r.open+=q.open*w.y; r.n+=vec3(q.n.x,q.n.y,0.)*w.y; }
  return r;
}
/** Repaints a scan so that it averages a colour of the valley's palette, and keeps this much of its own hues. */
void tone(inout Scan q,int s,vec3 to,float own){
  vec3 k=q.albedo/max(textureLod(uScanA,vec3(.5,.5,s),10.).rgb,vec3(.002));
  q.albedo=to*mix(vec3(dot(k,vec3(.3,.55,.15))),k,own);
}
`;

const TERRAIN_FRAGMENT = /* glsl */ `
  vec2 luv=landUv(p.xz);
  vec4 cov=texture(uCover,luv);
  vec3 land=normalize(texture(uLandNormal,luv).xyz*vec3(2.,1.,2.)-vec3(1.004,0.,1.004));
  QX=dFdx(p); QY=dFdy(p); PX=QX.xz; PY=QY.xz;
  Lie lie=lieAt(p.xz,PX,PY);
  Ground g=groundAt(p,land.y,cov,lie);
  float dist=distance(uEye,p), near=smoothstep(34.,9.,dist), far=smoothstep(45.,190.,dist);
  float bedLod=log2(max(1.,max(length(QX),length(QY))*5.4));
  float under=cov.a, patchy=g.mid.g*.6+g.fine.b*.4;

  // From the bottom up: earth, what fell on it, what grows on it, stones, and moss over all of them.
  Scan s=Scan(vec3(0.),.5,vec3(0.,0.,1.),1.,1.); float stony=g.stony*(1.-g.rut*.35);
  if(g.moss<1.){
    s=laid(S_SOIL,p.xz,.43); tone(s,S_SOIL,vec3(.04,.033,.027),.55);
    float litter=smoothstep(.3,.6,under*.7+g.mid.r*.5+(g.fine.g-.5)*.4-g.trodden*.6);
    if(litter>0.){ Scan q=laid(S_LITTER,p.xz,.47); tone(q,S_LITTER,mix(vec3(.052,.036,.024),vec3(.078,.05,.03),g.mid.b),.8); s=scanOver(s,q,litter*.8); }
    float turf=smoothstep(.35,.65,(1.-under)*.75+(g.broad.g-.5)*.8+(patchy-.5)*.6-g.trodden*.7);
    if(turf>0.){ Scan q=laid(S_TURF,p.xz,.5); tone(q,S_TURF,mix(vec3(.036,.05,.018),vec3(.062,.06,.028),g.mid.r),.7); s=scanOver(s,q,turf); }
    if(stony>0.){
      Scan q=laid(S_TRAIL,p.xz,${STONES}); tone(q,S_TRAIL,mix(vec3(.066,.06,.053),vec3(.1,.106,.11),smoothstep(.3,.6,q.height*.6+g.mid.b*.4)),.55);
      s=scanOver(s,q,stony*.85);
      float washed=smoothstep(.75,.2,lie.above+(g.mid.g-.5)*.6+g.mire*3.);
      if(washed>0.){ Scan w=laid(S_PEBBLES,p.xz,.5); tone(w,S_PEBBLES,vec3(.19,.185,.17),1.); s=scanOver(s,w,washed); }
    }
  }
  float stone=s.height;
  Scan pillow=scanGrad(S_MOSS,pillowUv(p.xz,g),TURN*PX*${PILLOW},TURN*PY*${PILLOW}), mound=scanGrad(S_MOSS,p.xz*${MOUND},PX*${MOUND},PY*${MOUND});
  float soft=cushion(mound.height,pillow.height);
  float mossy=0.;
  if(g.moss>0.){
    Scan q=laid(S_MOSS,p.xz,.83);
    vec3 lush=mix(vec3(.03,.06,.021),vec3(.06,.096,.026),smoothstep(.35,.75,g.mid.r*.45+g.broad.b*.3+g.fine.g*.25));
    tone(q,S_MOSS,lush,.7);
    q.albedo*=mix(1.,.5+soft*soft*1.4,mix(.55,1.,near));
    q.open*=mix(1.,.4+soft*.75,mix(.4,1.,near));
    q.n=normalize(vec3(q.n.xy*.45+BACK*pillow.n.xy*1.5+mound.n.xy*.6,q.n.z));
    q.height=mix(q.height,soft,.6);
    mossy=smoothstep(-.16,.16,g.moss-.5+(q.height-stone)*.75*(1.-abs(g.moss*2.-1.)));
    s=scanMix(s,q,mossy);
    // What the wind and the trees have let fall since: single leaves, not a layer of them.
    float strewn=mossy*near*smoothstep(.5,.75,under*.45+g.mid.b*.55)*.3;
    if(strewn>0.){ Scan f=laid(S_LITTER,p.xz+7.,.55); tone(f,S_LITTER,vec3(.075,.05,.03),1.);
      float leaf=smoothstep(0.,.08,f.height-1.+strewn); s=scanMix(s,f,leaf); mossy*=1.-leaf; }
  }

  // Hillsides too far off to show a leaf still show their boulders, hollows and bald places.
  if(far>0.){
    Scan q=laid(S_HEATH,p.xz,.017); tone(q,S_HEATH,mix(vec3(.05,.062,.034),vec3(.075,.08,.055),g.broad.b),.45);
    float bald=smoothstep(110.,185.,p.y+(g.broad.g-.5)*70.); q.albedo=mix(q.albedo,vec3(.085,.09,.092)*(.4+q.height*1.2),bald*.7);
    s=scanMix(s,q,far*.8);
  }
  n=scanOn(s,land).n;

  // Bare rock where it is too steep for anything to stay.
  float cliff=smoothstep(.84,.68,land.y+(g.mid.g-.5)*.16+(s.height-.5)*.1);
  if(cliff>0.){
    Scan face=faced(S_SCARP,p,land,mix(.062,.0145,smoothstep(.35,.65,far)));
    tone(face,S_SCARP,mix(vec3(.052,.058,.066),vec3(.1,.11,.12),g.mid.r)*(.62+.5*smoothstep(.2,.75,textureLod(uNoise,vec2(p.y*.021+g.broad.g*.5,(p.x+p.z)*.0016),bedLod).g)),.3);
    vec3 bump=face.n*mix(1.1,1.7,far);
    if(near>0.){
      Scan close=faced(S_CLIFF,p,land,.36); tone(close,S_CLIFF,vec3(1.),.35);
      face.albedo*=mix(vec3(1.),close.albedo,near*.75); face.open*=mix(1.,close.open,near); bump+=close.n*near;
    }
    face.n=normalize(land+bump);
    float held=smoothstep(.42,.62,face.n.y*.75+(g.mid.r-.5)*.8+(1.-face.height)*.25)*smoothstep(210.,120.,p.y)*(1.-cov.g);
    face.albedo=mix(face.albedo,s.albedo,held); face.rough=mix(face.rough,s.rough,held); mossy*=mix(1.,held,cliff);
    float edge=smoothstep(.0,.35,cliff-.35+(face.height-.5)*.4);
    s.albedo=mix(s.albedo,face.albedo,edge); s.rough=mix(s.rough,face.rough,edge); s.open=mix(s.open,face.open,edge);
    s.height=mix(s.height,face.height,edge); n=normalize(mix(n,face.n,edge)); cliff=edge;
  }

  float relief=reliefOf(g,soft,stone), wet=max(uWet,.35);
  // Rut walls, from how the lane's own distance runs.
  if(g.rut>.01&&near>0.){
    vec2 out_=vec2(lieAt(p.xz+vec2(.6,0.),PX,PY).side,lieAt(p.xz+vec2(0.,.6),PX,PY).side)-lie.side;
    float run=g.rut*44.*(abs(g.wheel)-.66)*sign(g.wheel)*.075;
    n=normalize(n-vec3(out_.x,0.,out_.y)/.6*run*near);
  }
  albedo=s.albedo; rough=s.rough; open=s.open;
  float shore=smoothstep(.7,.05,lie.above+(g.fine.g-.5)*.35);
  float hard=max(cliff,stony*(1.-mossy));
  soak(albedo,rough,max(wet,shore)*(1.-cov.g),mix(.45,.3,mossy)); albedo*=1.-shore*.2; rough=max(rough,mix(.74,.47,hard));
  float mud=g.trodden*(1.-mossy)*smoothstep(.55,.3,stone); albedo=mix(albedo,vec3(.03,.023,.017),mud*.6); rough=mix(rough,.32,mud*.7);

  // Sand, combed by the wind, and red rock standing out of it.
  if(cov.g>0.){
    float bend=g.mid.r*9.+g.broad.g*30., comb=p.x*2.1+p.z*4.2+bend;
    Scan q=laid(S_GRIT,p.xz,.4); tone(q,S_GRIT,mix(vec3(.36,.24,.13),vec3(.53,.385,.225),g.broad.r*.6+g.mid.g*.3),.25);
    q.albedo*=.93+sin(comb)*.07*near;
    vec3 sn=normalize(land+vec3(.45,0.,.9)*cos(comb)*.16*smoothstep(60.,8.,dist)+vec3(q.n.x,0.,-q.n.y)*.35);
    vec4 beds=textureLod(uNoise,vec2(p.y*.037+(p.x+p.z)*.004+g.broad.g*.3,(p.x-p.z)*.0011),bedLod+.8);
    vec3 red=mix(vec3(.2,.088,.05),vec3(.5,.28,.155),smoothstep(.25,.75,beds.g*.7+beds.b*.3))*(.4+s.height*.9);
    float bloom=uBloomed*smoothstep(150.,20.,distance(p.xz,vec2(1190.,10.))+g.mid.g*70.);
    if(bloom>0.){ Scan t=laid(S_TURF,p.xz,.5); tone(t,S_TURF,vec3(.13,.21,.06),.3); q=scanOver(q,t,bloom); }
    albedo=mix(albedo,mix(q.albedo,red,cliff),cov.g); n=normalize(mix(n,mix(sn,n,cliff),cov.g)); rough=mix(rough,.9,cov.g); open=mix(open,mix(1.,open,cliff),cov.g);
  }

  // Snow stays where the rock is flat enough to hold it, and lies longest in the gullies.
  float cold=smoothstep(150.,192.,p.y+(g.broad.r-.5)*34.)*(1.-cov.g);
  float snow=0.;
  if(max(cold,cov.r)>0.){
    float lies=mix(land.y,n.y,.6)+clamp(lie.hollow*.05,-.1,.14)+(g.mid.g-.5)*.2-(s.height-.5)*.4;
    // The higher, the steeper the ledge that keeps its snow.
    float steep=mix(.68,.5,smoothstep(180.,360.,p.y));
    snow=max(smoothstep(steep,steep+.2,lies)*cold,smoothstep(.35,.65,cov.r+(patchy-.5)*.3-(s.height-.5)*smoothstep(.95,.8,land.y)*.9));
    snow*=1.-g.lane*.55*smoothstep(.4,.6,s.height);
    Scan q=laid(S_GRIT,p.xz,.23);
    vec3 crust=vec3(.42,.485,.57)*(.86+q.height*.2);
    albedo=mix(albedo,crust,snow); rough=mix(rough,.62,snow); open=mix(open,1.,snow);
    n=normalize(mix(n,land+vec3(q.n.x,0.,-q.n.y)*.3+vec3(g.mid.g-.5,0.,g.mid.b-.5)*.4+vec3(g.fine.g-.5,0.,g.fine.b-.5)*.2,snow));
  }
  mossy*=(1.-snow)*(1.-cov.g);

  // A lit fuzz: seen along its tips, moss is all sprigs that hold the light.
  float graze=1.-clamp(dot(land,normalize(uEye-p)),0.,1.);
  albedo*=1.+mossy*graze*graze*1.1; thin=max(mossy*.45,snow*.25); rough=mix(rough,.85,mossy*.7);
  open*=1.-clamp(lie.basin*.02,0.,.3);

  float pool=smoothstep(.0,.014,poolLevel(g)-relief)*smoothstep(60.,30.,dist);
  if(pool>0.){
    float deep=smoothstep(.0,.05,poolLevel(g)-relief);
    vec4 a=noise(p.xz+uTime*vec2(.033,-.022),.9), b=noise(p.xz-uTime*vec2(.016,.026),1.3);
    vec3 film_=vec3((a.g-b.b)*.05,1.,(a.b-b.g)*.05);
    if(uWet>.7){ vec2 q=p.xz*4., c=floor(q); float h=hash12(c), k=fract(uTime*1.1+h);
      vec2 o=fract(q)-.5-(vec2(hash12(c+7.),hash12(c+3.))-.5)*.5; float r=length(o);
      film_.xz+=o/max(r,.02)*smoothstep(.06,0.,abs(r-k*.4))*(1.-k)*.35; }
    albedo=mix(albedo,mix(albedo*.5,vec3(.012,.012,.01),deep),pool);
    rough=mix(rough,.05,pool); n=normalize(mix(n,film_,pool)); 
    // Low over the lane, a puddle mirrors the banks and the trees rather than the open sky.
    open=mix(open,mix(.8,.52,smoothstep(.3,.04,normalize(uEye-p).y)),pool); thin*=1.-pool;
  }
`;
