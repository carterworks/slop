import list from '../../assets.json';

export const SURFACES = Object.keys(list.surfaces) as (keyof typeof list.surfaces)[];

/** For both stages. A vertex shader can read a height with `textureLod(uScanA,vec3(uv,S_ROCK),2.).a`. */
export const SCAN_NAMES = /* glsl */ `
${SURFACES.map((s, i) => `#define S_${s.toUpperCase()} ${i}`).join('\n')}
uniform mediump sampler2DArray uScanA, uScanB;
`;

/**
 * Reading the scanned surfaces. Each tile is about two metres of the real thing, and is named S_MOSS, S_ROCK and so on.
 * `scan` gives its normal lying flat: x along u, y along v, z out. `scan3` and `scanOn` give it in the world.
 */
export const SCAN_GLSL = /* glsl */ `
struct Scan{ vec3 albedo; float height; vec3 n; float rough; float open; };
Scan scanGrad(int s,vec2 uv,vec2 dx,vec2 dy){
  vec4 a=textureGrad(uScanA,vec3(uv,s),dx,dy), b=textureGrad(uScanB,vec3(uv,s),dx,dy);
  vec2 q=b.xy*2.-1.; return Scan(a.rgb,a.a,vec3(q,sqrt(max(.04,1.-dot(q,q)))),b.z,b.w);
}
Scan scan(int s,vec2 uv){ return scanGrad(s,uv,dFdx(uv),dFdy(uv)); }
Scan scanMix(Scan a,Scan b,float k){
  return Scan(mix(a.albedo,b.albedo,k),mix(a.height,b.height,k),mix(a.n,b.n,k),mix(a.rough,b.rough,k),mix(a.open,b.open,k));
}
/** Lays b over a where k says, coming up first through a's hollows. */
Scan scanOver(Scan a,Scan b,float k){
  float t=smoothstep(-.18,.18,k-.5+(b.height-a.height)*.7*(1.-abs(k*2.-1.)));
  return scanMix(a,b,k<=0.?0.:k>=1.?1.:t);
}
/** For wide ground: the tile is moved about from place to place, so that it is never seen to repeat. */
Scan scanWide(int s,vec2 uv){
  vec2 dx=dFdx(uv), dy=dFdy(uv);
  float l=texture(uNoise,uv*.043).g*8., f=fract(l), i=floor(l);
  vec2 a=sin(vec2(3.,7.)*i), b=sin(vec2(3.,7.)*(i+1.));
  Scan x=scanGrad(s,uv+a,dx,dy), y=scanGrad(s,uv+b,dx,dy);
  return scanMix(x,y,smoothstep(.2,.8,f-.15*(dot(x.albedo-y.albedo,vec3(1.)))));
}
/** Turns a flat scan read at p.xz onto ground whose normal is n. */
Scan scanOn(Scan s,vec3 n){ s.n=normalize(vec3(s.n.x+n.x,n.y*s.n.z,n.z-s.n.y)); return s; }
/** From three sides at once, for cliffs and boulders. p is in tiles. */
Scan scan3Grad(int s,vec3 p,vec3 n,vec3 dx,vec3 dy){
  vec3 w=pow(abs(n),vec3(5.)); w/=w.x+w.y+w.z; w=max(vec3(0.),w-.06); w/=w.x+w.y+w.z;
  vec3 g=sign(n);
  Scan r=Scan(vec3(0.),0.,vec3(0.),0.,0.);
  if(w.x>0.){ Scan q=scanGrad(s,vec2(-p.z*g.x,p.y),vec2(-dx.z*g.x,dx.y),vec2(-dy.z*g.x,dy.y));
    r.albedo+=q.albedo*w.x; r.height+=q.height*w.x; r.rough+=q.rough*w.x; r.open+=q.open*w.x; r.n+=vec3(q.n.z*n.x,q.n.y+n.y,-q.n.x*g.x+n.z)*w.x; }
  if(w.y>0.){ Scan q=scanGrad(s,vec2(p.x,-p.z*g.y)+.37,vec2(dx.x,-dx.z*g.y),vec2(dy.x,-dy.z*g.y));
    r.albedo+=q.albedo*w.y; r.height+=q.height*w.y; r.rough+=q.rough*w.y; r.open+=q.open*w.y; r.n+=vec3(q.n.x+n.x,q.n.z*n.y,-q.n.y*g.y+n.z)*w.y; }
  if(w.z>0.){ Scan q=scanGrad(s,vec2(p.x*g.z,p.y)+.71,vec2(dx.x*g.z,dx.y),vec2(dy.x*g.z,dy.y));
    r.albedo+=q.albedo*w.z; r.height+=q.height*w.z; r.rough+=q.rough*w.z; r.open+=q.open*w.z; r.n+=vec3(q.n.x*g.z+n.x,q.n.y+n.y,q.n.z*n.z)*w.z; }
  r.n=normalize(r.n); return r;
}
Scan scan3(int s,vec3 p,vec3 n){ return scan3Grad(s,p,n,dFdx(p),dFdy(p)); }
/** A tangent-space normal put on a surface that has no tangents, from how its uv runs across the screen. */
vec3 bumped(vec3 t,vec3 n,vec3 p,vec2 uv){
  vec3 dx=dFdx(p), dy=dFdy(p); vec2 ux=dFdx(uv), uy=dFdy(uv);
  vec3 a=cross(dy,n), b=cross(n,dx), T=a*ux.x+b*uy.x, B=a*ux.y+b*uy.y;
  float m=max(dot(T,T),dot(B,B)); if(m<=0.) return n;
  float k=inversesqrt(m)*(dot(cross(dx,dy),n)<0.?-1.:1.); return normalize(T*k*t.x+B*k*t.y+n*max(t.z,.05));
}
/** Rain darkens what drinks it and puts a film over what does not. */
void soak(inout vec3 albedo,inout float rough,float wet,float drinks){
  albedo*=mix(1.,mix(.92,.55,drinks),wet); rough=mix(rough,mix(.16,.5,drinks),wet*.85);
}
`;
