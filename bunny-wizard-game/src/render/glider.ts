import * as THREE from 'three';
import { mix, noise2 } from '../core/math';
import { DENT, WOVEN } from './cloth';
import { merge, tube, type Rgb } from './kit';
import { sheet, V } from './sculpt';
import { litMaterial } from './shared';

const SPAN = 1.72;
const PANELS = 8;
const FLAX: Rgb = [0.34, 0.26, 0.155];

/** The wing's frame: `u` runs from tip to tip as -1 to 1, `k` from the front edge back. */
const wing = (u: number, k: number) => {
  const a = Math.abs(u);
  const scallop = 0.085 * (1 - Math.abs(Math.sin(a * Math.PI * PANELS * 0.5)) ** 0.6);
  const chord = 0.86 * (1 - a ** 2.4 * 0.72) + scallop;
  return V(u * SPAN, 0.15 + 0.3 * (1 - a * a) + Math.sin(k ** 0.8 * Math.PI) * 0.1 * (1 - a * 0.6) - a * a * 0.1, 0.24 - a ** 1.5 * 0.62 - k * chord);
};

/** Sailcloth pieced together from old linen, quilted, on ash poles. It opens out of his staff. */
export class Glider {
  readonly group = new THREE.Group();
  private readonly spread = { value: 0 };
  private readonly frame: THREE.Mesh;

  constructor() {
    const COLS = 128;
    const sail = sheet({ cols: COLS, rows: 30, flip: true }, (s, k) => {
      const u = s * 2 - 1;
      const p = wing(u, k);
      const between = Math.abs(Math.sin(u * Math.PI * PANELS * 0.5));
      // Air fills each panel; the cloth strains in lines towards the poles.
      p.y += between ** 0.8 * Math.sin(k ** 0.7 * Math.PI) * 0.05 * (1 - Math.abs(u) * 0.4);
      p.y += (1 - Math.abs(noise2(u * 34, k * 3.2, 71)) * 2) * 0.006 * (1 - between * 0.6) + noise2(u * 9, k * 7, 72) * 0.008;
      return p;
    });
    const cloth = litMaterial({
      side: THREE.DoubleSide, uniforms: { uSpread: this.spread }, head: 'uniform float uSpread;',
      fragmentHead: `${WOVEN} ${DENT}`,
      vertex: /* glsl */ `
        vec3 q=position; float s=uSpread; q.x*=mix(.12,1.,s); q.z=mix(q.z*.12,q.z,s); q.y*=mix(.2,1.,s);
        float loose=uv.y*uv.y; q.y+=(sin(uTime*13.+q.x*5.+uv.y*7.)*.012+sin(uTime*23.-q.x*11.+uv.y*4.)*.006)*loose; p=(M*vec4(q,1.)).xyz;`,
      fragment: /* glsl */ `
        vec2 m=vUv*vec2(${(SPAN * 2).toFixed(2)},.86), g=vUv*vec2(${PANELS * 2}.,4.);
        float pair=floor(g.x*.5); g.y+=(hash12(vec2(floor(g.x),3.))-.5)*.9; float wide=step(.5,hash12(vec2(pair,floor(g.y)+20.)));
        vec2 c=vec2(mix(floor(g.x),pair*2.,wide),floor(g.y)), f=vec2(mix(fract(g.x),fract(g.x*.5),wide),fract(g.y)), size=vec2(mix(.215,.43,wide),.215);
        float h=hash12(c+4.), fade=texture(uNoise,m*.9+h).g, stain=texture(uNoise,m*.35+.2).r;
        vec3 dye=h<.36?vec3(.40,.345,.25):h<.6?vec3(.05,.085,.17):h<.74?vec3(.33,.185,.06):h<.87?vec3(.115,.15,.085):vec3(.23,.055,.038);
        dye=mix(dye,vec3(dot(dye,vec3(.4)))*vec3(1.05,1.,.92),.34+.3*fade); dye*=mix(.65,1.18,stain);
        vec2 e=min(f,1.-f)*size; float seam=min(e.x,e.y), run=e.x<e.y?m.y:m.x;
        float thread=smoothstep(.0022,.001,abs(seam-.0085))*smoothstep(.2,.3,abs(fract(run*62.)-.5)), fold=smoothstep(.014,.0,seam);
        vec2 q=vec2(m.x+m.y,m.x-m.y)*11.; vec2 d=abs(fract(q)-.5); float line=.5-max(d.x,d.y), quilt=smoothstep(0.,.16,line), dash=smoothstep(.02,.008,line)*step(.35,fract((d.x<d.y?q.x:q.y)*8.));
        vec3 n0=n; float turn=step(.5,hash12(c+9.)); albedo=weave(turn>.5?m:m.yx,3.6,dye,n,p,rough,open);
        n=normalize(n+dent(quilt*.0035-fold*.002+thread*.0012+texture(uNoise,m*2.3).b*.003,n0,p)-n0);
        vec3 flax=vec3(.5,.43,.3); albedo=mix(albedo*mix(1.,.55,smoothstep(.003,.0,seam)),flax,max(thread,dash*.7)*.85); open*=mix(.72,1.,quilt);
        float hem=smoothstep(.955,.965,vUv.y); albedo=mix(albedo,vec3(.03,.045,.1)*mix(.7,1.2,fade),hem);
        thin=.85; vec3 beyond=mix(uGroundCol,uSkyCol,-n0.y*.5+.5);
        // Two layers show dark where they overlap, against the light.
        glow=albedo*beyond*.95*mix(1.,.35,max(fold,hem))+fuzz(n,p,albedo)*.4; soak(albedo,rough,uWet*.6,.9);`,
    });
    const mesh = new THREE.Mesh(sail, cloth);
    mesh.frustumCulled = false;

    const parts: THREE.BufferGeometry[] = [];
    const pole = (points: THREE.Vector3[], r0: number, r1: number, steps: number) => tube(points, r0, r1, 10, steps, [1, 3], [1, 1, 1]);
    const run = (a: number, b: number, n: number, f: (t: number) => THREE.Vector3) => Array.from({ length: n + 1 }, (_, i) => f(mix(a, b, i / n)));
    const under = (u: number, k: number, by: number) => wing(u, k).add(V(0, -by, 0));
    parts.push(pole(run(-1.01, 1.01, 40, (u) => under(u, 0.004, 0.004)), 0.0165, 0.0165, 110));
    for (let i = -4; i <= 4; i++) {
      const u = i / 4.02;
      parts.push(pole(run(0, 0.985, 12, (k) => under(u, k, 0.011)), i ? 0.0085 : 0.0135, i ? 0.005 : 0.008, 34));
      // Bound to the front pole with a few turns of cord.
      const at = under(u, 0.006, 0.005);
      parts.push(tube(run(0, 1, 46, (t) => at.clone().add(V((t - 0.5) * 0.032, Math.cos(t * 44) * 0.0205, Math.sin(t * 44) * 0.0205))), 0.0026, 0.0026, 6, 130, [1, 1], FLAX));
    }
    parts.push(tube(run(-1, 1, 96, (u) => under(u, 0.992, 0)), 0.0042, 0.0042, 6, 190, [1, 1], FLAX));
    for (const s of [1, -1]) {
      for (const [u, k] of [[0.25, 0.03], [0.5, 0.03], [0.25, 0.62], [0, 0.8]] as const) {
        const end = under(u * s, k, 0.015);
        const hold = V(s * 0.3, 0.004, 0.03);
        parts.push(tube([hold, hold.clone().lerp(end, 0.5).add(V(0, -0.012, 0)), end], 0.0046, 0.0046, 5, 14, [1, 1], FLAX));
      }
      parts.push(tube(run(0, 1, 40, (t) => V(s * (0.285 + t * 0.035), Math.cos(t * 40) * 0.0195, 0.03 + Math.sin(t * 40) * 0.0195)), 0.003, 0.003, 6, 110, [1, 1], FLAX));
    }
    parts.push(pole([V(-0.43, 0.002, 0.03), V(-0.15, -0.003, 0.031), V(0.1, 0.002, 0.029), V(0.43, 0, 0.03)], 0.0135, 0.0145, 40));
    const wood = litMaterial({
      fragment: /* glsl */ `
        Scan s=scan(S_WOOD,vUv*vec2(.5,.7)); float pole=step(.9,vColor.r), g=dot(s.albedo,vec3(.33)), lay=sin((vUv.x*3.+vUv.y*200.)*6.283)*.5+.5;
        albedo=mix(vColor*mix(.4,1.1,lay)*mix(.7,1.2,texture(uNoise,vUv*vec2(3.,40.)).b),mix(vec3(.07,.036,.016),vec3(.42,.27,.135),smoothstep(.02,.4,g)),pole);
        n=mix(n,bumped(s.n,n,p,vec2(vUv.x*.08,vUv.y*.33)),pole); rough=mix(.85,.45,pole); open=mix(mix(.5,1.,lay),s.open,pole); soak(albedo,rough,uWet*.7,.5);`,
    });
    wood.vertexColors = true;
    this.frame = new THREE.Mesh(merge(parts), wood);
    this.frame.frustumCulled = false;
    this.group.add(mesh, this.frame);
  }

  /** Opens it, from nothing to 1. */
  update(spread: number) {
    this.spread.value = spread;
    this.group.visible = spread > 0.03;
    this.frame.scale.set(mix(0.2, 1, spread), 1, mix(0.2, 1, spread));
  }
}
