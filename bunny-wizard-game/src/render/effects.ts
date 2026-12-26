import * as THREE from 'three';
import { clamp01, dist3, hash2, mix, smooth, type V3 } from '../core/math';
import type { Game, GameEvent } from '../game/game';
import { LANE_LAMPS, LANE_LAMP_HEIGHT } from '../game/sites';
import { lookOf } from '../game/magic';
import type { Rune } from '../game/runes';
import { place } from '../world/places';
import { airMaterial, card } from './air';
import type { Rgb } from './kit';
import { MATERIAL_COLOR } from './items';
import { RUNE_COLOR } from './runes';
import { MAX_LIGHTS, U } from './shared';
import type { Tower } from './tower';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

const AMBER: Rgb = [1, 0.62, 0.22];
const MAX = 2600;
/** What a mote is: a spark with a tail, a billow that takes the light, a thread of moving air, or a drop. */
const SPARK = 0;
const BILLOW = 1;
const THREAD = 2;
const DROP = 3;
type Sort = typeof SPARK | typeof BILLOW | typeof THREAD | typeof DROP;

interface MoteOptions {
  sort?: Sort;
  /** Metres per second each second that it falls, or rises below nothing. */
  pull?: number;
  drag?: number;
  bright?: number;
  /** Metres it widens each second. */
  swell?: number;
  /** How much of what is behind a billow it hides at its thickest. */
  thick?: number;
  /** How far the air stirs it about. */
  stir?: number;
}

/** Sparks, smoke, spray and wind: one draw of soft cards. */
class Motes {
  readonly mesh: THREE.Mesh;
  private readonly at = new Float32Array(MAX * 4);
  private readonly go = new Float32Array(MAX * 4);
  private readonly look = new Float32Array(MAX * 4);
  private readonly sort = new Float32Array(MAX * 2);
  private readonly all = Array.from({ length: MAX }, () => ({ p: V(0, 0, 0), v: V(0, 0, 0), c: [1, 1, 1] as Rgb, size: 0, left: 0, life: 1, seed: 0, pull: 0, drag: 1, bright: 1, swell: 0, thick: 0.3, stir: 0, sort: SPARK as Sort }));
  private next = 0;
  private readonly geo = new THREE.InstancedBufferGeometry();

  constructor() {
    const one = card();
    this.geo.setIndex(one.index);
    this.geo.setAttribute('position', one.attributes.position);
    for (const [name, a, n] of [['aAt', this.at, 4], ['aGo', this.go, 4], ['aLook', this.look, 4], ['aSort', this.sort, 2]] as const) this.geo.setAttribute(name, new THREE.InstancedBufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.Mesh(this.geo, airMaterial({
      soft: 0.4,
      vertexHead: 'in vec4 aAt, aGo, aLook; in vec2 aSort; out vec2 vUv; flat out vec4 vLook; flat out vec3 vSort; flat out vec3 vLit; flat out vec3 vShade; flat out vec2 vSun;',
      vertex: `
        vec2 q=position.xy; p=aAt.xyz; float size=aAt.w, far=max(.2,-(viewMatrix*vec4(p,1.)).z); vUv=q; vLook=aLook; vSort=vec3(aSort,aGo.w); vLit=vShade=vec3(0.); vSun=vec2(0.);
        if(aSort.x==1.){
          float a=aGo.w*6.283+aSort.y*(aGo.w-.5)*1.8; p+=(right*(q.x*cos(a)-q.y*sin(a))+up*(q.x*sin(a)+q.y*cos(a)))*size;
          vec3 near=lampsNear(aAt.xyz); vSun=vec2(dot(uSunDir,right*cos(a)+up*sin(a)),dot(uSunDir,up*cos(a)-right*sin(a)));
          vShade=uSkyCol*.62+uGroundCol*.3+near*.7; vLit=uSunCol*sunNear(aAt.xyz)*.8+uSkyCol*.55+near*.7;
        } else {
          float pace=length(aGo.xyz), slim=max(size,far*.0011), tail=slim+(aSort.x==2.?.11:aSort.x==3.?.032:.045)*pace; vec3 way=pace>.02?aGo.xyz/pace:up, side=cross(way,normalize(uEye-p)); float turned=length(side);
          // Seen end on it has no length to show, so it is only a dot.
          side=turned>.05?side/turned:right; way=normalize(mix(cross(eyeward,side),way,smoothstep(.0,.2,turned))); p+=way*q.y*tail+side*q.x*slim; vLook.a*=size/slim; vLit=uSkyCol*1.4+uSunCol*.3+lampsNear(aAt.xyz);
        }`,
      fragmentHead: 'in vec2 vUv; flat in vec4 vLook; flat in vec3 vSort; flat in vec3 vLit; flat in vec3 vShade; flat in vec2 vSun;',
      fragment: `
        float r=length(vUv), seed=vSort.z, age=vSort.y;
        vec4 a=texture(uNoise,vUv*.17+seed*7.), b=texture(uNoise,vUv*.41-seed*3.+age*.09);
        if(vSort.x==1.){
          float puff=a.g*.62+b.b*.38, thick=smoothstep(.18+age*.32,.85+age*.12,(1.-r*r)*(.45+puff*.95)); thick*=smoothstep(1.,.7,r);
          vec2 slope=vec2(b.g-a.b,b.r-a.r)*1.2+vUv*.9; float facing=clamp(.5+dot(slope,vSun)*.75+(puff-.5)*.5,0.,1.);
          cover=thick*vLook.a; light=vLook.rgb*mix(vShade,vLit,facing)*cover;
        } else if(vSort.x==2.){
          float k=exp(-vUv.x*vUv.x*7.)*(1.-smoothstep(.75,1.,abs(vUv.x)))*smoothstep(1.,.1,abs(vUv.y))*(.35+a.g); cover=k*vLook.a*.5; light=vLook.rgb*vLit*k*vLook.a*.62;
        } else if(vSort.x==3.){
          float k=smoothstep(1.,.35,r), rim=smoothstep(.2,.9,vUv.y*.6+.4); cover=k*.45*vLook.a; light=vLit*vLook.rgb*(.25+rim*.75)*k*vLook.a;
        } else {
          float x=vUv.x, y=vUv.y, core=exp(-(x*x*60.+y*y*7.)), halo=max(0.,exp(-(x*x*6.+y*y*4.))-.012); light=(vLook.rgb*(halo*.13+core)+vec3(1.)*core*core*.55*dot(vLook.rgb,vec3(.4)))*vLook.a;
        }`,
    }));
    this.mesh.frustumCulled = false;
  }

  add(p: V3, v: V3, color: Rgb, size: number, life: number, o: MoteOptions = {}) {
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    const q = this.all[i];
    q.p.set(p.x, p.y, p.z);
    q.v.set(v.x, v.y, v.z);
    Object.assign(q, { c: color, size, left: life, life, seed: Math.random(), pull: 0, drag: 1, bright: 1, swell: 0, thick: 0.3, stir: 0, sort: SPARK }, o);
  }

  update(dt: number, time: number) {
    let n = 0;
    for (const q of this.all) {
      if (q.left <= 0) continue;
      q.left -= dt;
      const k = clamp01(q.left / q.life);
      q.v.multiplyScalar(Math.exp(-q.drag * dt));
      q.v.y -= q.pull * dt;
      if (q.stir) {
        q.v.x += Math.sin(time * 2.1 + q.seed * 40 + q.p.y * 1.7) * q.stir * dt;
        q.v.z += Math.cos(time * 1.7 + q.seed * 60 + q.p.y * 1.3) * q.stir * dt;
      }
      q.p.addScaledVector(q.v, dt);
      q.size += q.swell * dt;
      const show = q.sort === SPARK ? q.bright * Math.min(1, (1 - k) * 14) * k * (0.72 + 0.28 * Math.sin(time * 19 + q.seed * 90)) : (q.sort === BILLOW ? q.thick : q.bright) * Math.min(1, (1 - k) * 5) * smooth(0, 0.55, k);
      this.at.set([q.p.x, q.p.y, q.p.z, q.size], n * 4);
      this.go.set([q.v.x, q.v.y, q.v.z, q.seed], n * 4);
      this.look.set([q.c[0], q.c[1], q.c[2], show], n * 4);
      this.sort.set([q.sort, 1 - k], n * 2);
      n++;
    }
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    for (const name of ['aAt', 'aGo', 'aLook', 'aSort']) {
      const a = this.geo.attributes[name] as THREE.BufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * a.itemSize);
      a.needsUpdate = true;
    }
  }
}

/** What fills the air about him, kept in a box that travels with the eye. Splashes stand on the ground there instead. */
const WEATHER = {
  fly: {
    n: 500, box: [40, 8, 40], size: '.05', soft: 0.1,
    move: 'vec3(sin(uTime*.5+aSeed.y*40.)*1.2+sin(uTime*1.3+aSeed.x*70.)*.4,sin(uTime*.7+aSeed.z*50.)*.6,cos(uTime*.44+aSeed.x*60.)*1.2)',
    light: 'light=(vec3(.62,.86,.2)*max(0.,exp(-r*r*7.)-.001)*.55+vec3(.95,1.,.6)*exp(-r*r*60.)*2.2)*vShow;',
  },
  dust: {
    n: 600, box: [22, 10, 22], size: '.011', soft: 0.1,
    move: 'vec3(uTime*.1+sin(uTime*.3+aSeed.y*30.)*.5,sin(uTime*.2+aSeed.x*30.)*.4,uTime*.05)',
    light: 'light=(uSunCol*vSunny*.3+uSkyCol*.06)*smoothstep(1.,.2,r)*vShow;',
  },
  rain: {
    n: 1900, box: [24, 15, 24], size: '.0045', soft: 0.1, long: '.27',
    move: 'vec3(uTime*1.4,-uTime*(15.+aSeed.x*4.),uTime*.4)',
    light: 'float k=exp(-vUv.x*vUv.x*4.)*smoothstep(1.,.2,abs(vUv.y))*vShow; light=(uSkyCol*1.25+uSunCol*.16+vLamp)*k*.3; cover=k*.16;',
  },
  snow: {
    n: 1100, box: [30, 16, 30], size: '.02', soft: 0.1,
    move: 'vec3(uTime*.7+sin(uTime+aSeed.y*30.)*.5,-uTime*(1.1+aSeed.x*.6),uTime*.3+cos(uTime*.8+aSeed.x*30.)*.5)',
    light: 'cover=.8*smoothstep(1.,.25,r)*vShow; light=(uSkyCol*1.3+uSunCol*.2)*cover;',
  },
  splash: {
    n: 700, box: [15, 1, 15], size: '.05', soft: 0.02,
    move: 'vec3(0.)',
    light: `float t=vAge, y=vUv.y*.5+.5, wide=.18+t*.75, beads=0.;
      float mist=max(0.,1.-length(vec2(vUv.x/wide,(y-.06)*(2.6+t*2.)))); mist*=mist;
      for(int i=0;i<4;i++){ float h=fract(vSunny*(7.3+float(i)*5.1)), up=3.4*t*(.55+h*.4-t); vec2 q=vec2(vUv.x-(float(i)-1.5+h-.5)*t*.5,y-up); beads+=step(0.,up)*smoothstep(.07,.015,length(q)); }
      float k=(mist*.6+beads*.6)*(1.-t)*(1.-t)*vShow; cover=k*.2; light=(uSkyCol*1.3+uSunCol*.2+vLamp)*k*.4;`,
  },
} as const;

function drifting(kind: keyof typeof WEATHER) {
  const w = WEATHER[kind];
  const g = new THREE.InstancedBufferGeometry();
  const one = card();
  g.setIndex(one.index);
  g.setAttribute('position', one.attributes.position);
  const seed = new Float32Array(w.n * 3);
  for (let i = 0; i < w.n; i++) seed.set([hash2(i, 1, 7), hash2(i, 2, 7), hash2(i, 3, 7)], i * 3);
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 3));
  const uAmount = { value: 0 };
  const splash = kind === 'splash';
  const mesh = new THREE.Mesh(g, airMaterial({
    soft: w.soft, uniforms: { uAmount },
    vertexHead: 'in vec3 aSeed; uniform float uAmount; out vec2 vUv; flat out float vShow, vSunny, vAge; flat out vec3 vLamp;',
    fragmentHead: 'in vec2 vUv; flat in float vShow, vSunny, vAge; flat in vec3 vLamp;',
    vertex: /* glsl */ `
      vec3 B=vec3(${w.box.map((b) => b.toFixed(1)).join(',')}); vUv=position.xy; vSunny=1.; vAge=0.; vLamp=vec3(0.);
      float id=fract(aSeed.x*91.7+aSeed.z*37.3), size=${w.size}, on=step(id,uAmount);
      ${splash ? `
      float beat=uTime*(2.3+aSeed.y)+aSeed.z*9., turn=floor(beat); vAge=fract(beat); vSunny=aSeed.y;
      vec3 s=fract(aSeed+vec3(turn*.371,0.,turn*.713)); vec2 xz=mod(s.xz*B.xz-uEye.xz,B.xz)-B.xz*.5+uEye.xz;
      p=vec3(xz.x,landHeight(xz)+.01,xz.y); float d=length((xz-uEye.xz)/B.xz*2.); size*=.6+aSeed.y*.8;` : `
      vec3 w=${w.move}; p=mod(aSeed*B+w-uEye,B)-B*.5+uEye; float d=length((p-uEye)/B*2.);`}
      float deep=max(.1,-(viewMatrix*vec4(p,1.)).z), slim=max(size,deep*.0011); vShow=on*smoothstep(1.,.65,d)*size/slim;
      ${kind === 'fly' ? 'vShow*=smoothstep(.1,.9,sin(uTime*(.8+id)+id*80.)); slim*=1.9;' : ''}${kind === 'dust' ? 'vSunny=sunNear(p);' : ''}${kind === 'rain' || splash ? 'vLamp=lampsNear(p);' : ''}
      ${'long' in w ? `vec3 fall=normalize(vec3(-.09,1.,-.026)), side=cross(fall,normalize(uEye-p)); p+=fall*position.y*${w.long}+normalize(side+.0001)*position.x*slim;`
      : splash ? 'p+=right*position.x*slim+vec3(0.,1.,0.)*(position.y*.5+.5)*slim*1.7;' : 'p+=(right*position.x+up*position.y)*slim;'}
      if(vShow<=.001) p=uEye-eyeward*-9.;`,
    fragment: `float r=length(vUv); ${w.light}`,
  }));
  mesh.frustumCulled = false;
  return { mesh, set: (v: number) => { uAmount.value = v; mesh.visible = v > 0.002; } };
}

export class Effects {
  readonly group = new THREE.Group();
  readonly motes = new Motes();
  private readonly fly = drifting('fly');
  private readonly dust = drifting('dust');
  private readonly rain = drifting('rain');
  private readonly snow = drifting('snow');
  private readonly splash = drifting('splash');
  private readonly flash = { at: V(0, 0, 0), color: [1, 1, 1] as Rgb, left: 0 };
  private wet = 0;

  constructor(private readonly game: Game, private readonly tower: Tower) {
    this.group.add(this.snow.mesh, this.rain.mesh, this.splash.mesh, this.dust.mesh, this.motes.mesh, this.fly.mesh);
    const h = place('hollow');
    U.uThick.value.set(h.x, game.land.heightAt(h.x, h.z) + 2, h.z, 27);
  }

  private burst(p: V3, c: Rgb, n: number, speed: number, o: MoteOptions & { size?: number; life?: number } = {}) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283;
      const u = Math.random() * 1.6 - 0.5;
      const s = speed * (0.2 + Math.random() ** 2 * 1.1);
      this.motes.add({ x: p.x + Math.cos(a) * 0.05, y: p.y, z: p.z + Math.sin(a) * 0.05 }, { x: Math.cos(a) * s, y: u * s, z: Math.sin(a) * s }, c, (o.size ?? 0.03) * (0.4 + Math.random() ** 2 * 1.3), (o.life ?? 1.4) * (0.4 + Math.random()), { pull: 0.5, drag: 2, bright: 1.6, stir: 1.6, ...o });
    }
  }

  private puff(p: V3, n: number, speed: number, c: Rgb, o: MoteOptions & { size?: number; life?: number; rise?: number; wide?: number } = {}) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + Math.random();
      const s = speed * (0.5 + Math.random() * 0.7);
      const w = (o.wide ?? 0.15) * Math.random();
      this.motes.add({ x: p.x + Math.cos(a) * w, y: p.y + 0.08, z: p.z + Math.sin(a) * w }, { x: Math.cos(a) * s, y: (o.rise ?? 0.35) * (0.5 + Math.random()), z: Math.sin(a) * s }, c, (o.size ?? 0.22) * (0.7 + Math.random() * 0.6), (o.life ?? 1.3) * (0.7 + Math.random() * 0.7), { sort: BILLOW, drag: 2.4, swell: 0.35, thick: 0.3, ...o });
    }
  }

  private shards(p: V3, c: Rgb, n: number, speed: number, size = 0.02) {
    this.burst(p, c, n, speed, { sort: DROP, size, life: 0.9, pull: 9, drag: 0.4, bright: 1, stir: 0 });
  }

  /** What each rune throws off when it leaves the wand, and again where it lands. */
  private cast(rune: Rune, p: V3, strong: number) {
    const c = RUNE_COLOR[rune];
    const f = this.game.arrow ?? lookOf(this.game);
    this.burst(p, c, Math.round(16 * strong), 1.5 * strong, { size: 0.022, life: 0.9 });
    const dirt: Rgb = [0.3, 0.27, 0.23];
    if (rune === 'push' || rune === 'pull' || rune === 'speed') {
      const way = rune === 'pull' ? -1 : 1;
      for (let i = 0; i < 9 * strong; i++) {
        const q = { x: p.x + (Math.random() - 0.5) * 0.9, y: p.y + (Math.random() - 0.5) * 0.9, z: p.z + (Math.random() - 0.5) * 0.9 };
        const s = way * (3 + Math.random() * 7);
        this.motes.add(q, { x: f.x * s, y: f.y * s, z: f.z * s }, rune === 'speed' ? [0.75, 1, 0.65] : [0.95, 0.95, 1], 0.05, 0.55 + Math.random() * 0.3, { sort: THREAD, drag: 3, bright: 0.5 });
      }
      if (rune === 'push') this.puff(p, Math.round(5 * strong), 1.5, dirt, { thick: 0.14 });
    } else if (rune === 'heat') {
      this.burst(p, [1, 0.45, 0.1], Math.round(18 * strong), 1.6, { size: 0.016, life: 1.6, pull: -1.2 });
      this.puff(p, Math.round(4 * strong), 0.5, [0.16, 0.15, 0.15], { rise: 1.1, thick: 0.2, life: 1.8 });
    } else if (rune === 'cool') {
      this.puff(p, Math.round(7 * strong), 1.1, [0.74, 0.88, 1], { rise: -0.2, thick: 0.1, wide: 0.5, life: 1.9, size: 0.26 });
      this.burst(p, [0.75, 0.9, 1], Math.round(12 * strong), 1.1, { size: 0.012, life: 2, pull: 0.7, bright: 1.1 });
    } else if (rune === 'heavy') {
      this.puff({ ...p, y: Math.max(this.game.land.heightAt(p.x, p.z), p.y - 1.4) }, Math.round(12 * strong), 2.2, dirt, { rise: 0.12, thick: 0.26, size: 0.24, wide: 0.5 });
    } else if (rune === 'light') {
      this.burst(p, c, Math.round(22 * strong), 0.7, { size: 0.018, life: 2.6, pull: -0.8, drag: 1.2 });
    } else for (let i = 0; i < 16 * strong; i++) {
      // Slowed: it hangs about the place in a ring and hardly moves.
      const a = (i / (16 * strong)) * 6.283;
      const d = 0.75 + (i % 3) * 0.14;
      this.motes.add({ x: p.x + Math.sin(a) * d, y: p.y + Math.sin(a * 2) * 0.12, z: p.z + Math.cos(a) * d }, { x: Math.cos(a) * 0.35, y: 0, z: -Math.sin(a) * 0.35 }, c, 0.026, 2.6, { drag: 0.7, bright: 1.1 });
    }
  }

  /** Sets off whatever an event should look like. */
  on(e: GameEvent) {
    const { pos } = this.game;
    const dust: Rgb = [0.34, 0.31, 0.27];
    const over = (p: V3, y: number) => ({ x: p.x, y: p.y + y, z: p.z });
    if (e.kind === 'cast') {
      const f = V(-Math.sin(this.game.yaw), 0, -Math.cos(this.game.yaw));
      const p = { x: pos.x + f.x * 0.8 + f.z * -0.2, y: pos.y + 0.9, z: pos.z + f.z * 0.8 + f.x * 0.2 };
      this.burst(p, RUNE_COLOR[e.rune], 16, 1.3, { size: 0.016, life: 0.7 });
      this.light(p, RUNE_COLOR[e.rune], 0.6);
    } else if (e.kind === 'hit') {
      this.cast(e.rune, e.at, 1.5);
      this.light(e.at, RUNE_COLOR[e.rune], 0.8);
    } else if (e.kind === 'pick') this.burst(over(e.item.at, 0.25), MATERIAL_COLOR[e.item.kind], 14, 0.9, { size: 0.018, life: 1.1, pull: -0.3 });
    else if (e.kind === 'loot') this.burst(over(e.trial.chest, 0.5), AMBER, 48, 2, { size: 0.026, life: 1.8, pull: -0.3 });
    else if (e.kind === 'open') { this.burst(over(e.trial.chest, 0.5), AMBER, 34, 2.4, { size: 0.024, life: 1.6 }); this.puff(e.trial.chest, 12, 1.6, dust, { wide: 1 }); }
    else if (e.kind === 'hoop') this.burst(e.at, [1, 0.82, 0.5], 70, 4.5, { size: 0.05, life: 1.6 });
    else if (e.kind === 'gift') {
      this.burst(e.at, [0.6, 0.8, 1], 110, 3.4, { size: 0.035, life: 2.8, pull: -0.3 });
      this.light(e.at, [0.6, 0.8, 1], 2.5);
    } else if (e.kind === 'home') {
      for (const n of e.natures) { this.burst(over(e.at, 0.7), RUNE_COLOR[n], 130, 4, { size: 0.04, life: 3, pull: -0.4 }); this.light(over(e.at, 1), RUNE_COLOR[n], 3); }
      this.puff(e.at, 16, 2, dust);
    } else if (e.kind === 'burn') {
      this.burst(e.at, [1, 0.45, 0.1], 46, 2, { size: 0.018, life: 2, pull: -1 });
      this.puff(e.at, 5, 0.5, [0.14, 0.135, 0.13], { rise: 1.3, life: 2.2, thick: 0.24 });
      this.light(e.at, [1, 0.6, 0.2], 1.5);
    } else if (e.kind === 'freeze') { this.cast('cool', over(e.at, 0.3), 1.4); }
    else if (e.kind === 'melt') { this.shards(over(e.at, 0.6), [0.7, 0.88, 1], 60, 2.6, 0.016); this.puff(e.at, 8, 0.7, [0.85, 0.92, 0.95], { rise: 0.7, thick: 0.2, wide: 0.7 }); }
    else if (e.kind === 'steam') this.puff(e.at, 16, 1.3, [0.92, 0.95, 1], { size: 0.45, rise: 2.4, life: 2.4, swell: 0.6, thick: 0.2, wide: 1.1 });
    else if (e.kind === 'crack') { this.puff(e.at, 10, 1.8, dust, { wide: 0.6 }); this.shards(e.at, [0.75, 0.78, 0.8], 40, 4, 0.02); }
    else if (e.kind === 'ash') { this.puff(e.at, 2, 0.35, [0.05, 0.05, 0.055], { rise: 0.8, life: 2.6, thick: 0.3 }); this.burst(e.at, [1, 0.32, 0.06], 4, 0.8, { size: 0.012, life: 2.2, pull: -0.9, bright: 1.2 }); }
    else if (e.kind === 'grow') this.burst(e.at, [0.5, 0.95, 0.35], 34, 1.7, { size: 0.02, life: 1.8, pull: -0.3 });
    else if (e.kind === 'thud' && e.speed > 5) this.puff(e.at, 10, 1.9, dust, { rise: 0.2, wide: 0.6 });
    else if (e.kind === 'land') this.puff(pos, e.glided ? 14 : e.speed > 5 ? 6 : 0, 1.5, dust, { rise: 0.2 });
    else if (e.kind === 'splash') { this.shards(pos, [0.8, 0.92, 1], 60, 3.2, 0.016); this.puff(pos, 6, 1, [0.9, 0.95, 1], { thick: 0.16, size: 0.3 }); }
    else if (e.kind === 'bonk') this.puff(pos, 9, 1.2, [0.16, 0.22, 0.08], { size: 0.12 });
    else if (e.kind === 'fizzle') this.puff({ x: pos.x - Math.sin(this.game.yaw) * 0.7, y: pos.y + 0.9, z: pos.z - Math.cos(this.game.yaw) * 0.7 }, 5, 0.2, [0.5, 0.5, 0.56], { size: 0.08, thick: 0.25 });
  }

  private light(p: V3, color: Rgb, left: number) {
    this.flash.at.set(p.x, p.y, p.z);
    this.flash.color = color;
    this.flash.left = left;
  }

  /** What hangs about for as long as something is going on. */
  private linger(dt: number, eye: THREE.Vector3) {
    const g = this.game;
    const rnd = Math.random;
    const often = (perSecond: number) => { const n = perSecond * dt; return Math.floor(n) + (rnd() < n % 1 ? 1 : 0); };
    for (const e of g.effects) {
      const from = (along: number, wide: number) => { const a = rnd() * 6.283; const d = wide * Math.sqrt(rnd()); return { x: e.at.x + e.dir.x * along + Math.sin(a) * d, y: e.at.y + e.dir.y * along + (e.kind === 'gust' ? (rnd() - 0.5) * wide : 0.1), z: e.at.z + e.dir.z * along + Math.cos(a) * d }; };
      const go = (v: number) => ({ x: e.dir.x * v, y: e.dir.y * v, z: e.dir.z * v });
      if (e.kind === 'updraft') {
        for (let i = often(26); i > 0; i--) this.motes.add(from(rnd() ** 2 * e.h * 0.7, e.r * 0.85), go(3.4 + rnd() * 1.6), [0.94, 0.97, 1], 0.55 + rnd() * 0.4, 2.6, { sort: BILLOW, drag: 0.15, swell: 0.42, thick: 0.15, stir: 1.6 });
        for (let i = often(14); i > 0; i--) this.motes.add(from(rnd() * e.h * 0.6, e.r), go(6), [1, 1, 1], 0.05, 1, { sort: THREAD, drag: 0.2, bright: 0.24 });
      } else if (e.kind === 'gust') {
        for (let i = often(70); i > 0; i--) this.motes.add(from(rnd() * e.h * 0.75, e.r), go(13 + rnd() * 7), [1, 1, 1], 0.022 + rnd() * 0.035, 0.75, { sort: THREAD, drag: 0.2, bright: 0.34, stir: 6 });
        for (let i = often(12); i > 0; i--) this.motes.add(from(rnd() * e.h * 0.4, e.r * 0.8), go(9), [0.9, 0.94, 1], 0.6, 1.4, { sort: BILLOW, drag: 0.5, swell: 0.7, thick: 0.07 });
      } else if (e.kind === 'current') {
        const top = (p: V3) => ({ ...p, y: g.waterAt(p.x, p.z) + 0.05 });
        for (let i = often(70); i > 0; i--) this.motes.add(top(from(rnd() * e.h * 0.8, e.r)), go(6.5), [1, 1, 1], 0.05 + rnd() * 0.05, 0.8, { sort: THREAD, drag: 0.3, bright: 0.85 });
        for (let i = often(26); i > 0; i--) this.motes.add(top(from(rnd() * e.h * 0.8, e.r)), { ...go(5), y: 1.2 + rnd() }, [0.85, 0.95, 1], 0.014, 0.6, { sort: DROP, pull: 8, drag: 0.3 });
      } else if (e.kind === 'shower') {
        for (let i = often(150); i > 0; i--) this.motes.add(from(e.h * (0.75 + rnd() * 0.3), e.r), { x: 0, y: -6, z: 0 }, [0.8, 0.92, 1], 0.009, 0.7, { sort: DROP, pull: 12, drag: 0.1, bright: 1.4 });
        for (let i = often(10); i > 0; i--) this.motes.add(from(e.h + rnd() * 0.4, e.r), { x: 0, y: -0.2, z: 0 }, [0.6, 0.66, 0.74], 0.6, 1.8, { sort: BILLOW, drag: 0.6, swell: 0.2, thick: 0.3 });
        for (let i = often(60); i > 0; i--) { const p = from(0, e.r); this.motes.add({ ...p, y: g.land.heightAt(p.x, p.z) + 0.04 }, { x: rnd() - 0.5, y: 1.1 + rnd(), z: rnd() - 0.5 }, [0.9, 0.96, 1], 0.009, 0.35, { sort: DROP, pull: 9, drag: 0.1 }); }
      } else if (e.kind === 'fire') this.burning(often, e.at, e.r, 1);
    }
    const close = (p: V3, d: number) => Math.abs(p.x - eye.x) < d && Math.abs(p.z - eye.z) < d;
    for (const q of g.plants) for (const n of q.nodes) if (n.burn > 0.1 && close(n.at, 60)) this.burning(often, n.at, n.r, 0.16);
    for (const b of g.near) {
      if (!close(b.at, 55)) continue;
      const top = { x: b.at.x, y: b.at.y + b.h * 0.8, z: b.at.z };
      if (b.burn) this.burning(often, top, b.r, 1);
      else if (b.temp > 0) {
        // Rain never quite reaches it.
        for (let i = often(3 + 2 * b.temp); i > 0; i--) { const a = rnd() * 6.283; this.motes.add({ x: top.x + Math.sin(a) * b.r * 0.6, y: top.y, z: top.z + Math.cos(a) * b.r * 0.6 }, { x: 0.1, y: 0.7, z: 0 }, [0.9, 0.92, 0.95], 0.16, 2.2, { sort: BILLOW, drag: 0.3, swell: 0.3, thick: 0.07, stir: 0.7 }); }
        for (let i = often(4 * b.temp); i > 0; i--) this.motes.add({ x: top.x + (rnd() - 0.5) * b.r, y: top.y, z: top.z + (rnd() - 0.5) * b.r }, { x: 0, y: 0.6, z: 0 }, [1, 0.4, 0.08], 0.011, 1.8, { pull: -0.5, drag: 0.6, bright: 1.6, stir: 2.4 });
      } else if (b.temp < 0 && b.kind !== 'ice') for (let i = often(4); i > 0; i--) { const a = rnd() * 6.283; this.motes.add({ x: b.at.x + Math.sin(a) * b.r, y: b.at.y + b.h * (0.2 + rnd() * 0.5), z: b.at.z + Math.cos(a) * b.r }, { x: Math.sin(a) * 0.22, y: -0.22, z: Math.cos(a) * 0.22 }, [0.82, 0.93, 1], 0.2, 2.6, { sort: BILLOW, drag: 0.5, swell: 0.16, thick: 0.13 }); }
      if (b.tempo > 1.2) for (let i = often(7); i > 0; i--) { const a = rnd() * 6.283; this.motes.add({ x: b.at.x + Math.sin(a) * b.r * 1.15, y: b.at.y + rnd() * b.h, z: b.at.z + Math.cos(a) * b.r * 1.15 }, { x: Math.cos(a) * 3, y: 0.2, z: -Math.sin(a) * 3 }, RUNE_COLOR.speed, 0.01, 0.5, { drag: 1.4, bright: 0.9 }); }
    }
    for (const t of g.trials) for (const p of t.props) if (!p.gone && close(p.at, 60)) {
      if (p.kind === 'thorn' && p.burn > 0) this.burning(often, { ...p.at, y: p.at.y + 0.9 }, p.r, 1.6);
      if (p.kind === 'brazier' && p.state) this.burning(often, { ...p.at, y: p.at.y + p.h }, 0.2, 0.4);
    }
  }

  private burning(often: (perSecond: number) => number, at: V3, r: number, much: number) {
    const rnd = Math.random;
    const near = () => ({ x: at.x + (rnd() - 0.5) * r * 1.4, y: at.y + rnd() * 0.3, z: at.z + (rnd() - 0.5) * r * 1.4 });
    for (let i = often(16 * much); i > 0; i--) this.motes.add(near(), { x: (rnd() - 0.5) * 0.6, y: 1.4 + rnd() * 1.4, z: (rnd() - 0.5) * 0.6 }, [1, 0.42, 0.08], 0.011 + rnd() * 0.008, 1.4 + rnd(), { pull: -0.6, drag: 0.5, bright: 2, stir: 4 });
    for (let i = often(8 * much); i > 0; i--) this.motes.add({ ...near(), y: at.y + 0.7 }, { x: 0.25, y: 1.5, z: 0.1 }, [0.2, 0.195, 0.19], 0.26, 2.8, { sort: BILLOW, drag: 0.25, swell: 0.45, thick: 0.2, stir: 1 });
  }

  update(dt: number, time: number, eye: THREE.Vector3) {
    const g = this.game;
    const { land } = g;
    this.linger(dt, eye);
    if (Math.random() < dt * 5 && eye.distanceTo(this.tower.smokeFrom) < 420) this.motes.add(this.tower.smokeFrom, { x: 0.35, y: 0.95, z: 0.1 }, [0.62, 0.62, 0.64], 0.3, 7, { sort: BILLOW, drag: 0.08, swell: 0.3, thick: 0.34, stir: 0.4 });
    if (eye.distanceTo(this.tower.cauldron) < 6 && Math.random() < dt * 9) this.motes.add({ x: this.tower.cauldron.x + (Math.random() - 0.5) * 0.4, y: this.tower.cauldron.y - 0.08, z: this.tower.cauldron.z + (Math.random() - 0.5) * 0.4 }, { x: 0, y: 0.25, z: 0 }, [0.3, 0.9, 0.6], 0.014, 1.5);

    const wood = land.coverAt(eye.x, eye.z, 3);
    const up = eye.y - land.heightAt(eye.x, eye.z);
    const cold = smooth(145, 178, eye.y) * (1 - land.coverAt(eye.x, eye.z, 1));
    const indoors = Math.hypot(eye.x, eye.z) < 3.3 && eye.y < this.tower.lamp.y - 2;
    const raining = g.raining;
    this.wet += ((raining ? 1 : 0) - this.wet) * (1 - Math.exp(-dt * 0.5));
    // Nothing here ever quite dries out.
    U.uWet.value = mix(0.5, 1, this.wet) * (1 - cold);
    this.rain.set(indoors ? 0 : this.wet * (1 - cold) * 0.6);
    this.snow.set(indoors ? 0 : cold * 0.75);
    const low = 1 - smooth(12, 30, up);
    this.fly.set(indoors ? 0 : low * smooth(0.25, 0.8, U.uNight.value + wood * 0.3) * (1 - cold) * (1 - land.coverAt(eye.x, eye.z, 1)) * (land.waterAt(eye.x, eye.z) > 0 ? 1 : 0.75));
    this.dust.set(indoors ? 0.25 : low * (1 - U.uNight.value) * (1 - this.wet));
    this.splash.set(indoors ? 0 : this.wet * (1 - cold) * (1 - smooth(6, 14, up)));
    this.motes.update(dt, time);
    this.lights(dt, time, eye);
  }

  /** The nearest lights win the few slots the shaders have. */
  private lights(dt: number, time: number, eye: THREE.Vector3) {
    const all: { p: V3; r: number; c: Rgb; k: number }[] = [];
    const flick = 0.88 + Math.sin(time * 11) * 0.06 + Math.sin(time * 27) * 0.05;
    const t = this.tower;
    const night = U.uNight.value;
    const inside = Math.hypot(eye.x, eye.z) < 9 && eye.y < t.lamp.y - 1;
    if (inside) all.push({ p: { x: t.cauldron.x + 0.1, y: t.cauldron.y - 0.1, z: t.cauldron.z + 0.3 }, r: 6, c: [1, 0.42, 0.14], k: 1.6 * flick }, { p: { x: 0.78, y: t.cauldron.y + 0.35, z: -2.2 }, r: 5, c: [1, 0.6, 0.28], k: 1.1 * flick }, { p: { x: 0.6, y: t.cauldron.y + 1.2, z: 0.9 }, r: 5.5, c: [1, 0.66, 0.4], k: 0.6 });
    all.push({ p: t.lamp, r: 13, c: [1, 0.55, 0.22], k: (0.5 + night * 1.6) * flick });
    for (const l of LANE_LAMPS) all.push({ p: { x: l.x, y: this.game.land.heightAt(l.x, l.z) + LANE_LAMP_HEIGHT, z: l.z }, r: 11, c: [1, 0.55, 0.22], k: (0.75 + night * 1.2) * flick });
    for (const b of this.game.near) if (b.treasure) all.push({ p: { ...b.at, y: b.at.y + b.h * 0.6 }, r: 7, c: RUNE_COLOR[b.treasure.natures[0]], k: 0.7 });
    for (const e of this.game.effects) {
      if (e.kind === 'fire') all.push({ p: { ...e.at, y: e.at.y + 0.6 }, r: 11, c: [1, 0.5, 0.16], k: 1.6 * flick });
    }
    for (const b of this.game.near) if (b.burn || b.temp > 0) all.push({ p: { ...b.at, y: b.at.y + b.h }, r: 9, c: [1, 0.42, 0.12], k: 1.3 * flick });
    for (const q of this.game.plants) { const n = q.nodes.find((o) => o.burn > 0); if (n) all.push({ p: n.at, r: 12, c: [1, 0.5, 0.16], k: 1.6 * flick }); }
    for (const p of this.game.props({ x: eye.x, y: eye.y, z: eye.z }, 60)) if (p.kind === 'brazier' && p.state) all.push({ p: { ...p.at, y: p.at.y + p.h + 0.3 }, r: 14, c: [1, 0.52, 0.18], k: 1.8 * flick });
    for (const [id, p] of Object.entries(this.game.spots)) if (this.game.placeReady(id as never)) all.push({ p, r: 9, c: [0.45, 0.65, 1], k: 0.9 + night });
    for (const i of this.game.items) if (i.kind === 'ember' && !i.taken && Math.abs(i.at.x - eye.x) < 22 && Math.abs(i.at.z - eye.z) < 22) all.push({ p: { ...i.at, y: i.at.y + 0.3 }, r: 3.6, c: [1, 0.36, 0.08], k: 0.6 + night * 0.7 });
    if (this.flash.left > 0) {
      this.flash.left -= dt;
      all.push({ p: this.flash.at, r: 16, c: this.flash.color, k: 2.6 * clamp01(this.flash.left) });
    }
    const e3 = { x: eye.x, y: eye.y, z: eye.z };
    all.sort((a, b) => dist3(a.p, e3) - a.r * 2 - (dist3(b.p, e3) - b.r * 2));
    for (let i = 0; i < MAX_LIGHTS; i++) {
      const l = all[i];
      if (l) {
        U.uLightAt.value[i].set(l.p.x, l.p.y, l.p.z, l.r);
        U.uLightCol.value[i].set(l.c[0] * l.k, l.c[1] * l.k, l.c[2] * l.k);
      } else U.uLightAt.value[i].w = 0;
    }
  }
}
