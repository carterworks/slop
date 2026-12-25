import * as THREE from 'three';
import { ORIGIN_X, ORIGIN_Z, SPAN, CELL } from '../world/land';
import { litMaterial } from './shared';

const QUADS = 32;
const LEVELS = 6;
const LEAF = QUADS * CELL;
const MAX = 700;

const rangeOf = (size: number) => size * 2.1;

/** A quadtree of one shared patch. Patches slide into their parent's shape before they swap, so nothing pops. */
export class Terrain {
  readonly mesh: THREE.InstancedMesh;
  private readonly at = new Float32Array(MAX * 3);
  private readonly attr: THREE.InstancedBufferAttribute;
  private readonly box = new THREE.Box3();
  private count = 0;

  constructor() {
    const geo = new THREE.PlaneGeometry(1, 1, QUADS, QUADS);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0.5, 0, 0.5);
    this.attr = new THREE.InstancedBufferAttribute(this.at, 3);
    this.attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aNode', this.attr);
    const mat = litMaterial({
      shadow: false,
      head: '',
      vertex: /* glsl */ `
        float size=aNode.z, cell=size/${QUADS}.;
        vec2 g=position.xz*${QUADS}.;
        vec2 xz=aNode.xy+g*cell;
        float d=distance(uEye,vec3(xz.x,landHeight(xz),xz.y));
        float k=smoothstep(.72,.96,d/(size*2.1));
        xz=aNode.xy+(g-fract(g*.5)*2.*k)*cell;
        p=vec3(xz.x,landHeight(xz),xz.y);`,
      fragment: TERRAIN_FRAGMENT,
    });
    mat.vertexShader = mat.vertexShader.replace('void main(){', 'in vec3 aNode;\nvoid main(){');
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.frustumCulled = false;
  }

  update(eye: THREE.Vector3, frustum: THREE.Frustum) {
    this.count = 0;
    const top = LEAF * 2 ** (LEVELS - 1);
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
    if (size > LEAF && Math.hypot(dx, dz) < rangeOf(size / 2)) {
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

const TERRAIN_FRAGMENT = /* glsl */ `
  vec2 luv=landUv(p.xz);
  vec4 cov=texture(uCover,luv);
  n=normalize(texture(uLandNormal,luv).xyz*vec3(2.,1.,2.)-vec3(1.004,0.,1.004));
  vec4 n0=texture(uNoise,p.xz*.0061), n1=texture(uNoise,p.xz*.047), n2=texture(uNoise,p.xz*.31);
  float dist=distance(uEye,p), close=smoothstep(60.,8.,dist);
  float up=n.y;
  float broad=n0.r, mid=n1.g, fine=mix(.5,n2.b,smoothstep(120.,20.,dist));
  vec3 moss=mix(vec3(.035,.062,.014),vec3(.13,.17,.035),mid*.7+fine*.45-.1);
  vec3 grass=mix(vec3(.05,.075,.024),vec3(.17,.175,.062),mid*.55+fine*.5);
  vec3 litter=mix(vec3(.035,.022,.013),vec3(.125,.078,.043),fine*.8+mid*.3);
  vec3 col=mix(grass,moss,clamp(cov.a*1.6+broad-.35,0.,1.));
  col=mix(col,litter,smoothstep(.45,.75,mid*.55+broad*.35+cov.a*.28)*.85);
  vec3 dirt=mix(vec3(.055,.04,.028),vec3(.17,.135,.1),fine*.7+mid*.35);
  float pebble=smoothstep(.35,.1,texture(uNoise,p.xz*.12).a);
  dirt=mix(dirt,vec3(.16,.16,.155)*(.6+fine*.7),pebble*.75);
  col=mix(col,dirt,smoothstep(.25,.75,cov.b+(mid-.5)*.5));
  // Rock faces use the noise on their own plane, so cliffs do not smear.
  vec3 w=pow(abs(n),vec3(4.)); w/=w.x+w.y+w.z;
  vec4 rx=texture(uNoise,p.zy*vec2(.045,.09)), rz=texture(uNoise,p.xy*vec2(.045,.09)), ry=texture(uNoise,p.xz*.05);
  vec4 fx=texture(uNoise,p.zy*vec2(.0067,.0131)+.3), fz=texture(uNoise,p.xy*vec2(.0067,.0131)+.7);
  // From afar the fine rock would show its tiles, so broad strata take over.
  float away=smoothstep(30.,190.,dist);
  vec4 r4=mix(rx*w.x+rz*w.z+ry*w.y,fx*(w.x+w.y*.5)+fz*(w.z+w.y*.5),away*.86);
  float crack=texture(uNoise,p.xz*.017+p.y*.021).g;
  vec3 rock=mix(vec3(.07,.074,.08),vec3(.27,.27,.265),r4.g*.65+r4.b*.4-.05)*mix(.6,1.1,smoothstep(.2,.6,crack));
  rock=mix(rock,vec3(.09,.115,.035),smoothstep(.5,.75,r4.r*.6+up*.45)*(1.-smoothstep(120.,200.,p.y))*.8);
  float cliff=smoothstep(.83,.68,up+(mid-.5)*.16);
  col=mix(col,rock,cliff);
  vec3 redrock=mix(vec3(.26,.12,.065),vec3(.55,.31,.17),r4.g*.65+.32*(.5+.5*sin(p.y*.33+r4.r*9.+n0.g*7.))+.05);
  float ripple=sin(p.x*2.1+p.z*4.2+n1.r*9.+n0.g*30.)*.5+.5;
  vec3 sand=mix(vec3(.36,.24,.13),vec3(.55,.4,.235),broad*.5+fine*.25+ripple*.18*close+.1);
  sand=mix(sand,mix(vec3(.09,.17,.04),vec3(.22,.3,.09),fine),uBloomed*smoothstep(150.,20.,distance(p.xz,vec2(1190.,10.))+mid*70.));
  col=mix(col,mix(sand,redrock,cliff),cov.g);
  float s=smoothstep(.25,.6,cov.r+(mid-.5)*.3);
  col=mix(col,vec3(.55,.59,.65)*(.88+fine*.18),s);
  n=normalize(n+(vec3(n2.b,0.,n2.g)-vec3(.5,0.,.5))*(.5*close)*(1.-s*.7)+(vec3(n1.g,0.,n1.b)-vec3(.5,0.,.5))*.28*(1.-s*.6));
  // Close to, the floor is made of small things: needles, sprigs and grit.
  vec4 d1=texture(uNoise,p.xz*1.35), d2=texture(uNoise,p.zx*3.1+.5);
  float grit=(d1.g*.5+d2.b*.5), sprig=smoothstep(.42,.12,d1.a)*smoothstep(.35,.7,d2.g);
  float near=smoothstep(26.,3.,dist);
  col*=mix(1.,.38+grit*1.25,near*(1.-s*.8)*(1.-cov.g*.7));
  col=mix(col,mix(vec3(.1,.14,.03),vec3(.2,.13,.06),step(.55,d1.r)),sprig*near*.55*(1.-cliff)*(1.-s)*(1.-cov.g));
  n=normalize(n+(vec3(d1.g,0.,d1.b)+vec3(d2.b,0.,d2.g)-vec3(1.,0.,1.))*.55*near*(1.-s*.8));
  float wet=max(uWet,smoothstep(.2,.7,cov.b)*.55)*(1.-cov.g);
  albedo=col*mix(1.,.62,wet*(1.-s)); gloss=wet*.35*(1.-s)+s*.25;
  open=mix(1.,.72+fine*.4,close);
`;
