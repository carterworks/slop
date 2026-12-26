import * as THREE from 'three';
import { clamp01, dist3, hash2, mix, smooth, type V3 } from '../core/math';
import type { Game, GameEvent } from '../game/game';
import { LANE_LAMPS, LANE_LAMP_HEIGHT } from '../game/sites';
import { place } from '../world/places';
import type { Rgb } from './kit';
import { MATERIAL_COLOR } from './items';
import { RUNE_COLOR } from './runes';
import { MAX_LIGHTS, U } from './shared';
import type { Tower } from './tower';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);


const MAX = 2600;

/** Sparks, motes, leaves, smoke and rain: one draw call of soft points. */
class Motes {
  readonly points: THREE.Points;
  private readonly pos = new Float32Array(MAX * 3);
  private readonly look = new Float32Array(MAX * 4);
  private readonly size = new Float32Array(MAX * 2);
  private readonly vel = new Float32Array(MAX * 3);
  private readonly life = new Float32Array(MAX * 4);
  private next = 0;
  private readonly geo = new THREE.BufferGeometry();

  constructor() {
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aLook', new THREE.BufferAttribute(this.look, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 2).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(this.geo, new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uTall: { value: 720 } },
      vertexShader: 'in vec4 aLook; in vec2 aSize; out vec4 vC; out float vS; uniform float uTall; void main(){ vC=aLook; vS=aSize.y; vec4 q=viewMatrix*vec4(position,1.); gl_Position=projectionMatrix*q; gl_PointSize=clamp(aSize.x*uTall*projectionMatrix[1][1]*.5/max(.1,-q.z),1.,uTall*.5); if(aLook.a<=0.) gl_Position=vec4(2.,2.,2.,1.); }',
      // `aSize.y` runs from pure light at 0 to solid smoke at 1.
      fragmentShader: 'in vec4 vC; in float vS; out vec4 o; void main(){ float r=length(gl_PointCoord-.5)*2.; float a=vS>.01?smoothstep(1.,.1,r):exp(-r*r*5.)-.0067; a=max(a,0.)*vC.a; o=vec4(vC.rgb*a,a*vS); }',
    }));
    this.points.frustumCulled = false;
  }

  add(p: V3, v: V3, color: Rgb, size: number, life: number, o: { solid?: number; pull?: number; drag?: number; bright?: number } = {}) {
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set([v.x, v.y, v.z], i * 3);
    const b = o.bright ?? 1;
    this.look.set([color[0] * b, color[1] * b, color[2] * b, 0], i * 4);
    this.size.set([size, o.solid ?? 0], i * 2);
    this.life.set([life, life, o.pull ?? 0, o.drag ?? 1], i * 4);
  }

  update(dt: number, tall: number) {
    const { pos, vel, life, look, size } = this;
    for (let i = 0; i < MAX; i++) {
      const l = life[i * 4];
      if (l <= 0) { look[i * 4 + 3] = 0; continue; }
      life[i * 4] = l - dt;
      const k = clamp01((l - dt) / life[i * 4 + 1]);
      const drag = Math.exp(-life[i * 4 + 3] * dt);
      vel[i * 3] *= drag;
      vel[i * 3 + 1] = vel[i * 3 + 1] * drag - life[i * 4 + 2] * dt;
      vel[i * 3 + 2] *= drag;
      for (let q = 0; q < 3; q++) pos[i * 3 + q] += vel[i * 3 + q] * dt;
      const solid = size[i * 2 + 1];
      look[i * 4 + 3] = Math.min(1, (1 - k) * 8) * (k < 0.6 ? k / 0.6 : 1) * (solid > 0.01 ? 0.32 : 1);
      if (solid > 0.01) size[i * 2] += dt * 0.35;
    }
    for (const n of ['position', 'aLook', 'aSize']) this.geo.attributes[n].needsUpdate = true;
    (this.points.material as THREE.ShaderMaterial).uniforms.uTall.value = tall;
  }
}

/** Fireflies, pollen and falling rain or snow, kept in a box that travels with the eye. */
function drifting(kind: 'fly' | 'dust' | 'rain' | 'snow', n: number, box: [number, number, number]) {
  const g = new THREE.BufferGeometry();
  const seed = new Float32Array(n * 3 * (kind === 'rain' ? 2 : 1));
  const end = new Float32Array(n * (kind === 'rain' ? 2 : 1));
  for (let i = 0; i < n; i++) {
    const s = [hash2(i, 1, 7), hash2(i, 2, 7), hash2(i, 3, 7)];
    if (kind === 'rain') { seed.set([...s, ...s], i * 6); end.set([0, 1], i * 2); } else seed.set(s, i * 3);
  }
  g.setAttribute('position', new THREE.BufferAttribute(seed, 3));
  g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  const uAmount = { value: 0 };
  const move = {
    fly: 'vec3 w=vec3(sin(uTime*.5+position.y*40.)*1.2+sin(uTime*1.3+position.x*70.)*.4,sin(uTime*.7+position.z*50.)*.6,cos(uTime*.44+position.x*60.)*1.2);',
    dust: 'vec3 w=vec3(uTime*.1+sin(uTime*.3+position.y*30.)*.5,sin(uTime*.2+position.x*30.)*.4,uTime*.05);',
    rain: 'vec3 w=vec3(uTime*1.4,-uTime*(15.+position.x*4.),uTime*.4);',
    snow: 'vec3 w=vec3(uTime*.7+sin(uTime+position.y*30.)*.5,-uTime*(1.1+position.x*.6),uTime*.3+cos(uTime*.8+position.x*30.)*.5);',
  }[kind];
  const mat = new THREE.ShaderMaterial({
    // A firefly must leave its depth, or the fog pass hides it behind all the mist in front of the trees.
    glslVersion: THREE.GLSL3, transparent: true, depthWrite: kind === 'fly', blending: THREE.CustomBlending, blendSrc: THREE.OneFactor,
    blendDst: kind === 'rain' || kind === 'snow' ? THREE.OneMinusSrcAlphaFactor : THREE.OneFactor,
    uniforms: { uTime: U.uTime, uEye: U.uEye, uAmount, uTall: { value: 720 }, uSunCol: U.uSunCol, uSkyCol: U.uSkyCol, uShadow: U.uShadow, uShadowMat: U.uShadowMat },
    vertexShader: /* glsl */ `
      in float aEnd; uniform float uTime,uTall,uAmount; uniform vec3 uEye; out vec4 vC; out vec3 vP;
      void main(){ vec3 B=vec3(${box.map((b) => b.toFixed(1)).join(',')}); ${move}
        vec3 p=mod(position*B+w-uEye,B)-B*.5+uEye; float d=length((p-uEye)/B*2.);
        ${kind === 'rain' ? 'p+=aEnd*vec3(-.05,.55,-.015);' : ''}
        float id=fract(position.x*91.7+position.z*37.3), on=step(id,uAmount); vP=p;
        vC=vec4(1.)*on*smoothstep(1.,.7,d);
        ${kind === 'fly' ? 'float b=sin(uTime*(.8+id)+id*80.); vC*=smoothstep(.1,.9,b);' : ''}
        vec4 q=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*q;
        gl_PointSize=clamp(${{ fly: '.095', dust: '.022', rain: '1.', snow: '.035' }[kind]}*uTall*projectionMatrix[1][1]*.5/max(.1,-q.z),1.,60.); if(on<.5) gl_Position=vec4(2.,2.,2.,1.); }`,
    fragmentShader: /* glsl */ `
      in vec4 vC; in vec3 vP; out vec4 o; uniform vec3 uSunCol,uSkyCol; uniform sampler2D uShadow; uniform mat4 uShadowMat;
      void main(){ float r=length(gl_PointCoord-.5)*2.;
        ${{
          fly: 'if(r>1.||vC.a<.02) discard; o=vec4(vec3(.8,1.,.2)*(exp(-r*r*3.)*7.)*vC.a,0.);',
          dust: 'vec4 s=uShadowMat*vec4(vP,1.); float lit=step(s.z-.001,texture(uShadow,s.xy).r); o=vec4((uSunCol*lit*.32+uSkyCol*.02)*smoothstep(1.,.2,r)*vC.a,0.);',
          rain: 'float a=.13*vC.a; o=vec4((uSkyCol*1.5+uSunCol*.12)*a,a);',
          snow: 'float a=.8*smoothstep(1.,.3,r)*vC.a; o=vec4((uSkyCol*1.3+uSunCol*.2)*a,a);',
        }[kind]} }`,
  });
  const o = kind === 'rain' ? new THREE.LineSegments(g, mat) : new THREE.Points(g, mat);
  o.frustumCulled = false;
  return { o, uAmount, mat };
}

export class Effects {
  readonly group = new THREE.Group();
  readonly motes = new Motes();
  private readonly fly = drifting('fly', 700, [40, 8, 40]);
  private readonly dust = drifting('dust', 900, [22, 10, 22]);
  private readonly rain = drifting('rain', 2600, [26, 16, 26]);
  private readonly snow = drifting('snow', 1500, [30, 16, 30]);
  private readonly flash = { at: V(0, 0, 0), color: [1, 1, 1] as Rgb, left: 0 };
  private wet = 0;

  constructor(private readonly game: Game, private readonly tower: Tower) {
    this.group.add(this.motes.points, this.fly.o, this.dust.o, this.rain.o, this.snow.o);
    const h = place('hollow');
    U.uThick.value.set(h.x, game.land.heightAt(h.x, h.z) + 2, h.z, 27);
  }

  /** Sets off whatever an event should look like. */
  on(e: GameEvent) {
    const { pos } = this.game;
    const burst = (p: V3, c: Rgb, n: number, speed: number, size = 0.07, life = 1.4, pull = 0.6) => {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * 6.283;
        const u = Math.random() * 1.6 - 0.5;
        const s = speed * (0.35 + Math.random() * 0.8);
        this.motes.add(p, { x: Math.cos(a) * s, y: u * s, z: Math.sin(a) * s }, c, size * (0.5 + Math.random()), life * (0.5 + Math.random()), { pull, drag: 1.7, bright: 1.6 });
      }
    };
    const puff = (p: V3, n: number, speed: number, c: Rgb, size = 0.3) => {
      for (let i = 0; i < n; i++) { const a = Math.random() * 6.283; this.motes.add(p, { x: Math.cos(a) * speed, y: 0.4 + Math.random() * 0.6, z: Math.sin(a) * speed }, c, size, 0.9 + Math.random() * 0.8, { solid: 1, drag: 2.5 }); }
    };
    const dust: Rgb = [U.uSkyCol.value.r * 0.5, U.uSkyCol.value.g * 0.47, U.uSkyCol.value.b * 0.42];
    if (e.kind === 'cast') {
      const f = V(-Math.sin(this.game.yaw), 0, -Math.cos(this.game.yaw));
      const p = { x: pos.x + f.x * 0.8 + f.z * -0.2, y: pos.y + 0.9, z: pos.z + f.z * 0.8 + f.x * 0.2 };
      burst(p, RUNE_COLOR[e.rune], 20, 1.8, 0.05, 0.8);
      this.light(p, RUNE_COLOR[e.rune], 0.6);
    } else if (e.kind === 'hit') {
      burst(e.at, RUNE_COLOR[e.rune], 40, 3.2, 0.08, 1);
      this.light(e.at, RUNE_COLOR[e.rune], 0.8);
    } else if (e.kind === 'pick') burst({ ...e.item.at, y: e.item.at.y + 0.25 }, MATERIAL_COLOR[e.item.kind], 18, 1.1, 0.05, 1);
    else if (e.kind === 'loot') burst({ ...e.trial.chest, y: e.trial.chest.y + 0.5 }, [1, 0.62, 0.16], 60, 2.4, 0.07, 1.6);
    else if (e.kind === 'open') burst({ ...e.trial.chest, y: e.trial.chest.y + 0.5 }, [1, 0.8, 0.5], 40, 3, 0.07, 1.4);
    else if (e.kind === 'hoop') burst(e.at, [1, 0.62, 0.16], 60, 5, 0.12, 1.2);
    else if (e.kind === 'gift') {
      burst(e.at, [0.6, 0.8, 1], 130, 4.2, 0.1, 2.6, -0.3);
      this.light(e.at, [0.6, 0.8, 1], 2.5);
    } else if (e.kind === 'home') {
      for (const n of e.natures) { burst({ ...e.at, y: e.at.y + 0.7 }, RUNE_COLOR[n], 160, 5, 0.12, 3, -0.4); this.light({ ...e.at, y: e.at.y + 1 }, RUNE_COLOR[n], 3); }
      puff(e.at, 16, 2, dust);
    } else if (e.kind === 'burn') {
      burst(e.at, [1, 0.55, 0.15], 60, 2.8, 0.09, 1.8);
      this.light(e.at, [1, 0.6, 0.2], 1.5);
    } else if (e.kind === 'melt' || e.kind === 'freeze') burst({ ...e.at, y: e.at.y + 0.6 }, [0.6, 0.85, 1], 70, 3, 0.09, 1.6, 3);
    else if (e.kind === 'steam') puff(e.at, 22, 1.6, [0.6, 0.66, 0.7], 0.6);
    else if (e.kind === 'crack') { puff(e.at, 10, 2, dust); burst(e.at, [0.7, 0.8, 0.9], 40, 4, 0.06, 1, 9); }
    else if (e.kind === 'ash') puff(e.at, 2, 0.5, [0.05, 0.05, 0.055], 0.3);
    else if (e.kind === 'grow') burst(e.at, [0.4, 0.9, 0.3], 40, 2.4, 0.07, 1.4);
    else if (e.kind === 'thud' && e.speed > 5) puff(e.at, 8, 1.8, dust);
    else if (e.kind === 'land') puff(pos, e.glided ? 14 : e.speed > 5 ? 6 : 0, 1.6, dust);
    else if (e.kind === 'splash') burst(pos, [0.6, 0.8, 0.9], 50, 3.4, 0.07, 0.9, 7);
    else if (e.kind === 'bonk') puff(pos, 9, 1.4, [0.14, 0.2, 0.06], 0.18);
    else if (e.kind === 'fizzle') puff({ x: pos.x - Math.sin(this.game.yaw) * 0.7, y: pos.y + 0.9, z: pos.z - Math.cos(this.game.yaw) * 0.7 }, 5, 0.2, [0.25, 0.25, 0.3], 0.12);
  }

  private light(p: V3, color: Rgb, left: number) {
    this.flash.at.set(p.x, p.y, p.z);
    this.flash.color = color;
    this.flash.left = left;
  }

  update(dt: number, time: number, eye: THREE.Vector3, tall: number) {
    const g = this.game;
    const { land } = g;
    const rnd = Math.random;
    for (const e of g.effects) {
      const from = (along: number, wide: number) => { const a = rnd() * 6.283; const d = wide * Math.sqrt(rnd()); return { x: e.at.x + e.dir.x * along + Math.sin(a) * d, y: e.at.y + e.dir.y * along + (e.kind === 'gust' ? (rnd() - 0.5) * wide : 0.1), z: e.at.z + e.dir.z * along + Math.cos(a) * d }; };
      const go = (v: number) => ({ x: e.dir.x * v, y: e.dir.y * v, z: e.dir.z * v });
      const pale: Rgb = [0.62, 0.68, 0.72];
      if (e.kind === 'updraft') for (let i = 0; i < 2; i++) this.motes.add(from(rnd() * e.h * 0.6, e.r), go(7), pale, 0.5, 1.6, { solid: 1, drag: 0.4 });
      else if (e.kind === 'gust') for (let i = 0; i < 4; i++) this.motes.add(from(rnd() * e.h * 0.7, e.r), go(17), pale, 0.1, 0.8, { drag: 0.2, bright: 0.8 });
      else if (e.kind === 'current') for (let i = 0; i < 4; i++) this.motes.add(from(rnd() * e.h * 0.8, e.r), go(7), [0.8, 0.9, 1], 0.22, 0.9, { solid: 1, drag: 0.4 });
      else if (e.kind === 'shower') for (let i = 0; i < 5; i++) this.motes.add({ ...from(e.h * (0.8 + rnd() * 0.4), e.r) }, { x: 0, y: -4, z: 0 }, [0.55, 0.75, 0.95], 0.06, 0.7, { pull: 12, drag: 0.1, bright: 1.4 });
      else if (e.kind === 'fire') this.motes.add(from(0.2, e.r * 0.7), go(2.2), [1, 0.5, 0.12], 0.25, 0.9, { bright: 1.5 });
    }
    if (Math.random() < dt * 5 && eye.distanceTo(this.tower.smokeFrom) < 420) {
      const c = U.uSkyCol.value;
      this.motes.add(this.tower.smokeFrom, { x: 0.35, y: 0.95, z: 0.1 }, [c.r * 0.55, c.g * 0.55, c.b * 0.57], 0.35, 7, { solid: 1, drag: 0.08 });
    }
    if (eye.distanceTo(this.tower.cauldron) < 6 && Math.random() < dt * 9) this.motes.add({ x: this.tower.cauldron.x + (Math.random() - 0.5) * 0.4, y: this.tower.cauldron.y - 0.08, z: this.tower.cauldron.z + (Math.random() - 0.5) * 0.4 }, { x: 0, y: 0.25, z: 0 }, [0.3, 0.9, 0.6], 0.035, 1.5);

    const wood = land.coverAt(eye.x, eye.z, 3);
    const up = eye.y - land.heightAt(eye.x, eye.z);
    const cold = smooth(145, 178, eye.y) * (1 - land.coverAt(eye.x, eye.z, 1));
    const indoors = Math.hypot(eye.x, eye.z) < 3.3 && eye.y < this.tower.lamp.y - 2;
    const raining = g.raining;
    this.wet += ((raining ? 1 : 0) - this.wet) * (1 - Math.exp(-dt * 0.5));
    // Nothing here ever quite dries out.
    U.uWet.value = mix(0.5, 1, this.wet) * (1 - cold);
    this.rain.uAmount.value = indoors ? 0 : this.wet * (1 - cold) * 0.6;
    this.snow.uAmount.value = indoors ? 0 : cold * 0.75;
    const low = 1 - smooth(12, 30, up);
    this.fly.uAmount.value = indoors ? 0 : low * smooth(0.25, 0.8, U.uNight.value + wood * 0.3) * (1 - cold) * (1 - land.coverAt(eye.x, eye.z, 1)) * (land.waterAt(eye.x, eye.z) > 0 ? 1 : 0.75);
    this.dust.uAmount.value = indoors ? 0.25 : low * (1 - U.uNight.value) * (1 - this.wet);
    for (const d of [this.fly, this.dust, this.snow]) d.mat.uniforms.uTall.value = tall;
    this.motes.update(dt, tall);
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
    all.push({ p: t.porch, r: 8, c: [1, 0.55, 0.22], k: (0.4 + night * 1.3) * flick });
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
