import * as THREE from 'three';
import { rng } from '../core/math';
import { paint } from './kit';
import { litMaterial, type MatOptions } from './shared';
import { SKIN } from './fur';

export const GOLD = 'vec3(.5,.345,.14)';

/**
 * Needlework, every stitch of it drawn: red says how much thread there is, green how high it lies, blue how bright.
 * The lower half is a border that repeats side to side; the upper half holds eight motifs to scatter.
 */
const needlework = (() => {
  let made: THREE.Texture | null = null;
  const sew = () => paint([2048, 512], (c, W, H) => {
    const r = rng(41);
    c.lineCap = 'round';
    const thread = (x0: number, y0: number, x1: number, y1: number, w: number) => {
      const bright = 150 + r() * 105;
      const [dx, dy] = [x1 - x0, y1 - y0];
      const l = Math.hypot(dx, dy) || 1;
      for (let i = 0; i < 4; i++) {
        const k = i / 3;
        c.strokeStyle = `rgba(255,${70 + k * 185},${bright},1)`;
        c.lineWidth = w * (1 - k * 0.78);
        c.beginPath();
        c.moveTo(x0 + (dx / l) * i * 0.5, y0 + (dy / l) * i * 0.5);
        c.lineTo(x1 - (dx / l) * i * 0.5, y1 - (dy / l) * i * 0.5);
        c.stroke();
      }
    };
    /** Satin stitch: threads laid side by side across the line from a to b, as wide as `w` says. */
    const satin = (ax: number, ay: number, bx: number, by: number, w: (k: number) => number, gap = 3.1) => {
      const l = Math.hypot(bx - ax, by - ay);
      const [nx, ny] = [-(by - ay) / l, (bx - ax) / l];
      for (let s = 0; s <= l; s += gap) {
        const k = s / l;
        const h = w(k) * (0.96 + r() * 0.08);
        const [x, y] = [ax + (bx - ax) * k, ay + (by - ay) * k];
        const slant = gap * 0.9;
        if (h > 0.6) thread(x - nx * h + (nx ? slant : 0), y - ny * h, x + nx * h, y + ny * h, 3.4);
      }
    };
    const star = (x: number, y: number, R: number, points: number, turn = 0) => {
      for (let i = 0; i < points; i++) {
        const a = turn + (i / points) * Math.PI * 2 - Math.PI / 2;
        const long = i % 2 && points > 5 ? R * 0.62 : R;
        satin(x, y, x + Math.cos(a) * long, y + Math.sin(a) * long, (k) => R * 0.26 * Math.min(1, 0.3 + k * 3) * (1 - k) + 0.5);
      }
    };
    const moon = (x: number, y: number, R: number, turn: number) => {
      for (let i = 0; i <= 46; i++) {
        const a = turn + (i / 46 - 0.5) * 4.1;
        const thick = R * 0.52 * Math.cos((i / 46 - 0.5) * Math.PI) ** 0.8;
        thread(x + Math.cos(a) * (R - thick), y + Math.sin(a) * (R - thick), x + Math.cos(a) * R, y + Math.sin(a) * R, 3.2);
      }
    };
    const chain = (y: number, w: number) => {
      for (let x = -8; x < W + 8; x += 16) {
        thread(x, y - w, x + 13, y, 4.4);
        thread(x, y + w, x + 13, y, 4.4);
      }
    };
    const T = 256;
    for (const y of [T + 14, H - 14]) for (let x = 0; x < W; x += 3.2) thread(x, y - 11, x + 3, y + 11, 3.5);
    chain(T + 40, 5);
    chain(H - 40, 5);
    const step = W / 8;
    for (let i = 0; i < 8; i++) {
      const x = (i + 0.5) * step;
      const mid = T + 128;
      if (i % 2) moon(x, mid, 42, i % 4 === 1 ? 0 : Math.PI);
      else star(x, mid, 54, 8);
      // A vine that passes over one and under the next.
      const vine = (u: number) => mid + Math.sin(u * Math.PI * 2 / (step * 2) + 0.0) * 56;
      for (let s = 0; s < step; s += 7) {
        const u = i * step + s;
        thread(u, vine(u) - 1, u + 9, vine(u + 9) + 1, 5.4);
      }
      for (const s of [0.22, 0.5, 0.78]) {
        const u = i * step + s * step;
        const side = s === 0.5 ? 1 : -1;
        satin(u, vine(u), u + 24, vine(u) + side * 20 * Math.sign(mid - vine(u) || 1), (k) => 8 * Math.sin(Math.PI * Math.min(1, k + 0.06)), 2.8);
      }
    }
    for (let i = 0; i < 8; i++) {
      const x = (i + 0.5) * step;
      if (i % 4 === 3) moon(x, 128, 60, 0.4 + i);
      else star(x, 128, [96, 70, 84][i % 3], [5, 8, 5][i % 3], i * 0.4);
    }
  });
  return () => {
    if (!made) {
      made = sew();
      made.wrapS = THREE.RepeatWrapping;
    }
    return made;
  };
})();

export interface ClothOptions extends Partial<MatOptions> {
  /** How tall the sewn border is, in metres, starting at `v` 0. */
  border?: number;
  /** Metres between scattered stars. */
  stars?: number;
  lining?: string;
  /** Tiles of the weave to the metre. */
  weave?: number;
  skinned?: boolean;
  thin?: number;
}

/** Raises or sinks a surface by `h` metres, seen from how `h` changes across the screen. */
export const DENT = /* glsl */ `
vec3 dent(float h,vec3 n,vec3 p){
  vec3 x=dFdx(p), y=dFdy(p), a=cross(y,n), b=cross(n,x); float d=dot(x,a);
  return normalize(max(abs(d),1e-12)*n-(d<0.?-1.:1.)*(dFdx(h)*a+dFdy(h)*b));
}`;

/** Reads the weave as a dye would show it. `uv` is in metres. */
export const WOVEN = /* glsl */ `
vec3 weave(vec2 uv,float tiles,vec3 dye,inout vec3 n,vec3 p,inout float rough,inout float open){
  Scan s=scan(S_CLOTH,uv*tiles); float l=dot(s.albedo,vec3(.3,.5,.2));
  n=bumped(normalize(s.n*vec3(1.5,1.5,1.)),n,p,uv); rough=.88; open*=mix(.55,1.,s.open);
  float worn=texture(uNoise,uv*3.1).g*.6+texture(uNoise,uv*9.7).b*.4;
  return dye*mix(.45,1.35,clamp(l*2.1-.35,0.,1.))*mix(.72,1.25,worn);
}
/** The down on wool, which catches light at its edge. */
vec3 fuzz(vec3 n,vec3 p,vec3 dye){ float f=1.-clamp(dot(n,normalize(uEye-p)),0.,1.); return dye*(uSkyCol*.55+uSunCol*.05)*f*f*f; }`;

/** Homespun, embroidered in gold. Colour is the dye; `uv` is metres round the garment and up from its hem. */
export function clothMaterial(o: ClothOptions = {}): THREE.ShaderMaterial {
  const { border = 0, stars = 0, lining = '.10,.055,.03', weave = 6, skinned = false, thin = 0.18 } = o;
  const m = litMaterial({
    lift: 1,
    ...o,
    side: o.side ?? THREE.DoubleSide,
    uniforms: { uNeedle: { value: needlework() }, ...o.uniforms },
    head: `uniform sampler2D uNeedle; ${o.head ?? ''}`,
    vertexHead: `${skinned ? SKIN.vertexHead : ''} ${o.vertexHead ?? ''}`,
    fragmentHead: `${WOVEN} ${o.fragmentHead ?? ''}`,
    vertex: `${skinned ? SKIN.vertex : ''} ${o.vertex ?? ''}`,
    fragment: /* glsl */ `
      vec3 dye=vColor, smoothN=n; if(!gl_FrontFacing) dye=vec3(${lining});
      albedo=weave(vUv,${weave.toFixed(2)},dye,n,p,rough,open); thin=${thin.toFixed(2)};
      {
        vec2 q=vec2(0.,.9); float on=0.;
        ${border ? `if(vUv.y<${border.toFixed(4)}){ q=vec2(vUv.x/${(border * 8).toFixed(4)},1.-vUv.y/${(border * 2).toFixed(4)}); on=1.; }` : ''}
        ${stars ? `if(on<.5&&vUv.y>${(border * 1.1).toFixed(4)}){ vec2 g=vUv/${stars.toFixed(4)}; g.x+=.5*mod(floor(g.y),2.); vec2 c=floor(g), f=fract(g)-.5; float h=hash12(c+7.); f+=(vec2(hash12(c+1.),hash12(c+2.))-.5)*.34; float a=h*6.28; f=mat2(cos(a),-sin(a),sin(a),cos(a))*f/mix(.34,.62,hash12(c+5.)); if(h>.3&&max(abs(f.x),abs(f.y))<.49){ q=vec2((floor(h*37.)+f.x+.5)/8.,(f.y+.5)*.5); on=1.; } }` : ''}
        ${border || stars ? /* glsl */ `if(!gl_FrontFacing) on=0.;
          vec2 dx=dFdx(vUv), dy=dFdy(vUv), gx=dx*vec2(1./${((border || stars) * 8).toFixed(4)},-1./${((border || stars) * 2).toFixed(4)}), gy=dy*vec2(1./${((border || stars) * 8).toFixed(4)},-1./${((border || stars) * 2).toFixed(4)});
          vec4 t=textureGrad(uNeedle,q,gx,gy); vec2 e=vec2(1.5/2048.,1.5/512.);
          float hx=textureGrad(uNeedle,q+vec2(e.x,0.),gx,gy).g*step(.5,t.a)-t.g, hy=textureGrad(uNeedle,q+vec2(0.,e.y),gx,gy).g-t.g;
          float sewn=smoothstep(.35,.65,t.a)*on;
          albedo=mix(albedo*mix(1.,.55,smoothstep(.02,.35,t.a)*(1.-sewn)*on),${GOLD}*mix(.35,1.35,t.b)*mix(.35,1.,t.g)*mix(.55,1.15,texture(uNoise,vUv*5.).g),sewn);
          n=normalize(mix(n,bumped(normalize(vec3(-hx,hy,.55)),smoothN,p,vUv),sewn));
          rough=mix(rough,.36,sewn); metal=sewn*.55; open=mix(open,mix(.5,1.,t.g),sewn);` : ''}
      }
      glow+=fuzz(n,p,albedo)*(1.-metal);
      ${o.fragment ?? ''}`,
  });
  m.vertexColors = true;
  return m;
}

/** Stocking stitch in a thick, heathered yarn. `uv` is metres. */
export function knitMaterial(): THREE.ShaderMaterial {
  const m = litMaterial({
    lift: 1,
    side: THREE.DoubleSide,
    fragmentHead: `${WOVEN} ${DENT}`,
    fragment: /* glsl */ `
      vec2 q=vUv*vec2(150.,125.), f=vec2(fract(q.x)-.5,0.); f.y=fract(q.y+abs(f.x)*1.1);
      float yarn=max(0.,1.-abs(abs(f.x)-.24)*4.2), bulge=sqrt(max(0.,yarn))*(.6+.4*sin(f.y*3.1416)), fluff=texture(uNoise,vUv*vec2(9.,7.)).b;
      float fleck=texture(uNoise,floor(q)*vec2(.137,.071)).b;
      albedo=mix(mix(vColor,vec3(.13,.15,.1),smoothstep(.55,.75,fleck)*.7),vec3(.5,.44,.34),smoothstep(.4,.25,fleck)*.5)*mix(.3,1.25,bulge)*mix(.7,1.25,fluff);
      n=dent(bulge*.0011+fluff*.0004,n,p); rough=.93; open=mix(.45,1.,bulge); thin=.2; glow=fuzz(n,p,albedo)*1.6; soak(albedo,rough,uWet*.5,.9);`,
  });
  m.vertexColors = true;
  return m;
}

/** Old hide: pebbled, creased, darker where it is handled. Metal parts are told by a red colour above one. */
export function leatherMaterial(): THREE.ShaderMaterial {
  const m = litMaterial({
    lift: 1,
    side: THREE.DoubleSide,
    fragmentHead: DENT,
    fragment: /* glsl */ `
      float brass=step(1.,vColor.r); vec2 q=p.xy+p.zz*vec2(.7,.4);
      float pebble=texture(uNoise,vUv*7.).a, crease=texture(uNoise,vUv*2.3).g, wear=texture(uNoise,vUv*1.1+.3).b;
      albedo=vColor*mix(.55,1.3,wear)*mix(.75,1.1,pebble); rough=mix(.42,.72,crease); n=dent((pebble*.0004+crease*.0012)*(1.-brass),n,p);
      albedo=mix(albedo,vec3(.42,.27,.1)*mix(.35,1.1,wear),brass); metal=brass; rough=mix(rough,mix(.28,.6,crease),brass);
      soak(albedo,rough,uWet*.6,.35*(1.-brass));`,
  });
  m.vertexColors = true;
  return m;
}
