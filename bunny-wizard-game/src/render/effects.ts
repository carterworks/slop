import * as THREE from 'three';
import { clamp01, dist3, hash2, smooth, type V3 } from '../core/math';
import type { Effect, Game, GameEvent } from '../game/game';
import type { SpellId } from '../game/spells';
import { LANTERN_HEIGHT, LANTERN_SPOTS } from '../game/sites';
import { place } from '../world/places';
import { at, loft, merge, tinted, tube, type Rgb } from './kit';
import { LEAF } from './leaves';
import { MATERIAL_COLOR } from './items';
import { litMaterial, MAX_LIGHTS, U } from './shared';
import { BARK_FRAGMENT, card } from './trees';
import { cyl, glowMaterial, propMaterial, type Tower } from './tower';
import { ROCK_FRAGMENT, weld } from './undergrowth';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export const SPELL_COLOR: Record<SpellId, Rgb> = {
  lantern: [0.75, 0.95, 0.35], roots: [0.35, 0.85, 0.35], cap: [1, 0.45, 0.5], part: [0.95, 0.6, 0.85], fog: [0.75, 0.85, 1],
  kindle: [1, 0.5, 0.12], hearth: [1, 0.6, 0.25], rain: [0.35, 0.6, 1], stones: [0.4, 0.75, 0.75], lightfoot: [0.85, 0.75, 1],
};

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
  private readonly shown = new Map<number, THREE.Object3D>();
  private readonly stone = litMaterial({ side: THREE.DoubleSide, fragment: ROCK_FRAGMENT });
  private readonly prop = propMaterial();
  private readonly ember = glowMaterial(2.6);
  private readonly wisp = glowMaterial(3);
  private readonly fly = drifting('fly', 700, [40, 8, 40]);
  private readonly dust = drifting('dust', 900, [22, 10, 22]);
  private readonly rain = drifting('rain', 2600, [26, 16, 26]);
  private readonly snow = drifting('snow', 1500, [30, 16, 30]);
  private readonly flash = { at: V(0, 0, 0), color: [1, 1, 1] as Rgb, left: 0 };
  private wet = 0;
  private readonly fog = { at: V(0, 0, 0), r: 0 };

  constructor(private readonly game: Game, private readonly leafMat: THREE.ShaderMaterial, private readonly tower: Tower) {
    this.stone.vertexColors = true;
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
      const p = { x: pos.x + f.x * 0.8 + f.z * -0.2, y: pos.y + 1.2, z: pos.z + f.z * 0.8 + f.x * 0.2 };
      burst(p, SPELL_COLOR[e.spell], 46, 2.4);
      this.light(p, SPELL_COLOR[e.spell], 0.9);
      if (e.spell === 'part') for (let i = 0; i < 70; i++) this.motes.add({ x: pos.x + f.x * (2 + Math.random() * 6) + (Math.random() - 0.5) * 6, y: pos.y + 0.2, z: pos.z + f.z * (2 + Math.random() * 6) + (Math.random() - 0.5) * 6 }, { x: 0, y: 0.8 + Math.random(), z: 0 }, i % 2 ? [1, 0.6, 0.8] : [0.7, 1, 0.5], 0.08, 2.5, { pull: 0.2, drag: 0.6 });
      if (e.spell === 'fog') for (let i = 0; i < 90; i++) { const a = (i / 90) * 6.283; this.motes.add({ x: pos.x, y: pos.y + 0.7, z: pos.z }, { x: Math.cos(a) * 16, y: Math.random() * 2, z: Math.sin(a) * 16 }, [0.7, 0.8, 1], 0.12, 1.8, { drag: 0.8 }); }
    } else if (e.kind === 'pick') {
      burst({ ...e.item.at, y: e.item.at.y + 0.25 }, MATERIAL_COLOR[e.item.kind], 18, 1.1, 0.05, 1);
    } else if (e.kind === 'shard') {
      const p = this.game.spots[e.place];
      burst(p, [0.6, 0.8, 1], 130, 4.2, 0.1, 2.6, -0.3);
      this.light(p, [0.7, 0.85, 1], 2.5);
    } else if (e.kind === 'light') {
      burst(e.at, [1, 0.55, 0.15], 60, 2.8, 0.09, 1.8);
      this.light(e.at, [1, 0.6, 0.2], 1.5);
    } else if (e.kind === 'land') puff(pos, e.glided ? 14 : e.speed > 5 ? 6 : 0, 1.6, dust);
    else if (e.kind === 'splash') burst(pos, [0.6, 0.8, 0.9], 50, 3.4, 0.07, 0.9, 7);
    else if (e.kind === 'bounce') burst(pos, [1, 0.6, 0.65], 34, 3, 0.07, 1.1);
    else if (e.kind === 'bonk') puff(pos, 9, 1.4, [0.14, 0.2, 0.06], 0.18);
    else if (e.kind === 'melt') burst(this.game.spots.ice, [0.6, 0.85, 1], 120, 3.6, 0.1, 2, 3);
    else if (e.kind === 'fizzle') puff({ x: pos.x - Math.sin(this.game.yaw) * 0.7, y: pos.y + 0.9, z: pos.z - Math.cos(this.game.yaw) * 0.7 }, 5, 0.2, [0.25, 0.25, 0.3], 0.12);
    else if (e.kind === 'brew') burst({ x: this.tower.cauldron.x, y: this.tower.cauldron.y, z: this.tower.cauldron.z }, SPELL_COLOR[e.spell], 90, 1.7, 0.06, 1.8, -0.4);
  }

  private light(p: V3, color: Rgb, left: number) {
    this.flash.at.set(p.x, p.y, p.z);
    this.flash.color = color;
    this.flash.left = left;
  }

  private make(e: Effect): THREE.Object3D {
    const o = new THREE.Group();
    if (e.kind === 'roots') {
      const pts = e.solids.map((s) => V(s.x, s.y1, s.z));
      const first = pts[0];
      const dir = pts[pts.length - 1].clone().sub(first).normalize();
      const side = V(dir.z, 0, -dir.x).normalize();
      const parts: THREE.BufferGeometry[] = [];
      for (let k = 0; k < 9; k++) {
        const off = ((k % 5) / 4 - 0.5) * 1.35;
        const phase = k * 1.7;
        const line = pts.filter((_, i) => i % 2 === 0 || i === pts.length - 1).map((p, i) =>
          p.clone().addScaledVector(side, off + Math.sin(i * 0.9 + phase) * 0.24).add(V(0, -0.15 - (k > 4 ? 0.14 : 0) + Math.cos(i * 1.1 + phase) * 0.07, 0)));
        line.unshift(first.clone().addScaledVector(dir, -1).addScaledVector(side, off * 1.6).add(V(0, -0.7, 0)));
        line.push(pts[pts.length - 1].clone().addScaledVector(dir, 0.7).addScaledVector(side, off * 1.5).add(V(0, -0.6, 0)));
        parts.push(tube(line, 0.19, 0.15, 8, line.length * 4, [1.4, 0.7], [1, 0.95, 0.85]));
      }
      const m = new THREE.Mesh(merge(parts));
      const leaves = new THREE.Mesh(merge(pts.flatMap((p, i) => (i % 2 ? [] : [-1, 1].map((s) => {
        const q = p.clone().addScaledVector(side, s * 0.68);
        return at(card(LEAF.fern, 0.26, 0.55, 1.2, 3, 0.9, 0.1), q.x, q.y - 0.12, q.z, 0.7, Math.atan2(side.x * s, side.z * s) + (hash2(i, s) - 0.5), 0);
      })))), this.leafMat);
      const reveal = litMaterial({
        fragment: BARK_FRAGMENT, uniforms: { uGrow: { value: 0 }, uFrom: { value: first }, uDir: { value: dir } }, head: 'uniform float uGrow; uniform vec3 uFrom,uDir;',
        vertex: 'float a=dot(p-uFrom,uDir); float k=smoothstep(uGrow+.6,uGrow-1.6,a); vec3 c=uFrom+uDir*min(a,uGrow); p=mix(c-vec3(0.,.4,0.),p,k);',
      });
      reveal.vertexColors = true;
      m.material = reveal;
      leaves.visible = false;
      const len = pts[pts.length - 1].distanceTo(first);
      o.userData.tick = () => {
        reveal.uniforms.uGrow.value = -1.5 + (e.age / (e.solids.length * 0.055)) * (len + 3) - Math.max(0, e.age - e.life + 3) * (len / 2);
        leaves.visible = e.age > e.solids.length * 0.055 + 0.5 && e.age < e.life - 3;
      };
      o.add(m, leaves);
    } else if (e.kind === 'cap') {
      const g = merge([
        loft([{ y: -0.2, rx: 0.34, color: [0.75, 0.66, 0.52] }, { y: 0.1, rx: 0.24, color: [0.8, 0.7, 0.56] }, { y: 0.3, rx: 0.3, color: [0.62, 0.45, 0.36] }], 18, { smooth: 3 }),
        loft([{ y: 0.24, rx: 0.3, color: [0.85, 0.62, 0.5] }, { y: 0.2, rx: 1.02, color: [0.85, 0.5, 0.42] }, { y: 0.3, rx: 1.08, color: [0.62, 0.1, 0.11] }, { y: 0.45, rx: 0.75, color: [0.6, 0.08, 0.1] }, { y: 0.52, rx: 0.01, color: [0.6, 0.09, 0.1] }], 36, { smooth: 4 }),
        ...Array.from({ length: 13 }, (_, i) => { const a = i * 2.4; const d = 0.2 + (i / 13) * 0.68; return at(tinted(new THREE.SphereGeometry(0.05 + hash2(i, 3) * 0.05, 10, 8).scale(1, 0.35, 1), [0.88, 0.82, 0.7]), Math.sin(a) * d, 0.525 - d * d * 0.23, Math.cos(a) * d); }),
      ]);
      const m = new THREE.Mesh(g, this.prop);
      o.add(m);
      o.position.set(e.at.x, e.at.y, e.at.z);
      o.userData.tick = (t: number) => {
        const k = smooth(0, 0.5, e.age) * smooth(0, 1, e.life - e.age);
        const near = Math.abs(this.game.pos.y - e.at.y - 0.42) < 0.5 && Math.hypot(this.game.pos.x - e.at.x, this.game.pos.z - e.at.z) < 1.2;
        o.userData.squash = near ? 1 : (o.userData.squash ?? 0) * 0.93;
        const s = o.userData.squash * Math.sin(t * 24) * 0.16;
        m.scale.set(k * (1 + s * 0.4), k * (1 - s), k * (1 + s * 0.4));
      };
    } else if (e.kind === 'stones') {
      const g = weld(new THREE.CylinderGeometry(0.92, 1.05, 1, 11, 6));
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const k = 1 + (hash2(Math.round(p.getX(i) * 9), Math.round(p.getZ(i) * 9), Math.round(p.getY(i) * 6)) - 0.5) * 0.13;
        if (Math.abs(p.getY(i)) < 0.49) p.setXYZ(i, p.getX(i) * k, p.getY(i), p.getZ(i) * k);
      }
      g.computeVertexNormals();
      tinted(weld(g), [0.95, 1, 1]);
      e.solids.forEach((s, i) => {
        const m = new THREE.Mesh(g, this.stone);
        const tall = Math.min(6.5, s.y1 - s.y0);
        m.scale.set(s.r, tall, s.r);
        m.rotation.y = i * 1.9;
        m.position.set(s.x, s.y1 - tall / 2, s.z);
        m.userData.rise = 0.15 + i * 0.16;
        o.add(m);
      });
      o.userData.tick = () => o.children.forEach((c, i) => {
        const s = e.solids[i];
        const tall = c.scale.y;
        const k = e.solids.length === 1 ? 1 : smooth(c.userData.rise - 0.25, c.userData.rise + 0.3, e.age);
        c.position.y = s.y1 - tall / 2 - (1 - k) * 2 - smooth(e.life - 2, e.life, e.age) * 5;
      });
    } else if (e.kind === 'hearth') {
      const g = merge([
        ...Array.from({ length: 9 }, (_, i) => at(tinted(new THREE.DodecahedronGeometry(0.11 + hash2(i, 5) * 0.04, 1), [0.3, 0.3, 0.32]), Math.sin(i * 0.7) * 0.42, 0.04, Math.cos(i * 0.7) * 0.42, i, i, 0)),
        ...Array.from({ length: 5 }, (_, i) => at(cyl(0.05, 0.035, 0.62, 7, [0.16, 0.1, 0.06]), Math.sin(i * 1.257) * 0.1, 0.17, Math.cos(i * 1.257) * 0.1, 0.75, i * 1.257, 0)),
      ]);
      o.add(new THREE.Mesh(g, this.prop), new THREE.Mesh(merge(Array.from({ length: 7 }, (_, i) => at(tinted(new THREE.IcosahedronGeometry(0.05, 0), [1, 0.32, 0.05]), Math.sin(i * 0.9) * 0.14, 0.05, Math.cos(i * 0.9) * 0.14))), this.ember));
      o.position.set(e.at.x, e.at.y, e.at.z);
    } else if (e.kind === 'lantern' || e.kind === 'spark' || e.kind === 'glow') {
      const warm = e.kind !== 'lantern';
      o.add(new THREE.Mesh(tinted(new THREE.SphereGeometry(warm ? 0.05 : 0.065, 14, 10), warm ? [1, 0.5, 0.14] : [0.85, 1, 0.45]), warm ? this.ember : this.wisp));
      o.userData.tick = () => o.position.set(e.at.x, e.at.y, e.at.z);
    }
    return o;
  }

  update(dt: number, time: number, eye: THREE.Vector3, tall: number) {
    const g = this.game;
    const { land } = g;
    for (const e of g.effects) {
      let o = this.shown.get(e.id);
      if (!o) { o = this.make(e); this.shown.set(e.id, o); this.group.add(o); }
      o.userData.tick?.(time);
      const rnd = Math.random;
      if (e.kind === 'spark') for (let i = 0; i < 3; i++) this.motes.add(e.at, { x: (rnd() - 0.5) * 1.2, y: rnd(), z: (rnd() - 0.5) * 1.2 }, [1, 0.5, 0.12], 0.09, 0.8, { pull: 1.5, bright: 1.5 });
      if (e.kind === 'lantern' && rnd() < dt * 22) this.motes.add(e.at, { x: (rnd() - 0.5) * 0.3, y: 0.15, z: (rnd() - 0.5) * 0.3 }, [0.8, 1, 0.4], 0.045, 1.5, { bright: 1.2 });
      if (e.kind === 'hearth' && Math.hypot(e.at.x - eye.x, e.at.z - eye.z) < 90) {
        for (let i = 0; i < 2; i++) if (rnd() < dt * 40) this.motes.add({ x: e.at.x + (rnd() - 0.5) * 0.26, y: e.at.y + 0.14, z: e.at.z + (rnd() - 0.5) * 0.26 }, { x: 0, y: 0.75 + rnd() * 0.7, z: 0 }, [1, 0.36 + rnd() * 0.2, 0.08], 0.3, 0.6, { drag: 0.4, bright: 0.8 });
        if (rnd() < dt * 5) this.motes.add({ ...e.at, y: e.at.y + 0.5 }, { x: (rnd() - 0.5) * 0.7, y: 1.6, z: (rnd() - 0.5) * 0.7 }, [1, 0.5, 0.15], 0.03, 2.2, { drag: 0.3, bright: 2 });
      }
    }
    const live = new Set(g.effects.map((e) => e.id));
    for (const [id, o] of this.shown) if (!live.has(id)) {
      this.group.remove(o);
      o.traverse((c) => (c as THREE.Mesh).geometry?.dispose());
      this.shown.delete(id);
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
    U.uWet.value = this.wet * (1 - cold);
    this.rain.uAmount.value = indoors ? 0 : this.wet * (1 - cold) * (g.rain > 0 ? 1 : 0.45);
    this.snow.uAmount.value = indoors ? 0 : cold * 0.75;
    const low = 1 - smooth(12, 30, up);
    this.fly.uAmount.value = indoors ? 0 : low * smooth(0.25, 0.8, U.uNight.value + wood * 0.3) * (1 - cold) * (1 - land.coverAt(eye.x, eye.z, 1)) * (land.waterAt(eye.x, eye.z) > 0 ? 1 : 0.75);
    this.dust.uAmount.value = indoors ? 0.25 : low * (1 - U.uNight.value) * (1 - this.wet);
    for (const d of [this.fly, this.dust, this.snow]) d.mat.uniforms.uTall.value = tall;
    this.motes.update(dt, tall);
    this.lights(dt, time, eye);
    this.clearings(dt);
  }

  private clearings(dt: number) {
    const e = this.game.effects.find((q) => q.kind === 'fog');
    if (e) this.fog.at.set(e.at.x, e.at.y, e.at.z);
    const want = e ? 62 * smooth(0, 4, e.life - e.age) : 0;
    this.fog.r += (want - this.fog.r) * (1 - Math.exp(-dt * 1.1));
    U.uClearing.value[0].set(this.fog.at.x, this.fog.at.y, this.fog.at.z, this.fog.r > 1 ? this.fog.r : 0);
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
    for (const e of this.game.effects) {
      if (e.kind === 'lantern') all.push({ p: e.at, r: 17, c: [0.72, 0.95, 0.38], k: 0.65 + night * 0.9 });
      else if (e.kind === 'hearth') all.push({ p: { ...e.at, y: e.at.y + 0.7 }, r: 15, c: [1, 0.45, 0.14], k: 1.9 * flick });
      else if (e.kind === 'spark') all.push({ p: e.at, r: 12, c: [1, 0.5, 0.15], k: 2.2 });
      else if (e.kind === 'glow') all.push({ p: e.at, r: 8, c: [1, 0.5, 0.15], k: 1.2 * smooth(0, 8, e.life - e.age) });
    }
    LANTERN_SPOTS.forEach((l, i) => { if (this.game.lit[i]) all.push({ p: { ...l, y: this.game.land.heightAt(l.x, l.z) + LANTERN_HEIGHT }, r: 15, c: [1, 0.52, 0.18], k: 1.9 * flick }); });
    for (const [id, p] of Object.entries(this.game.spots)) if (this.game.shardReady(id as never)) all.push({ p, r: 9, c: [0.45, 0.65, 1], k: 0.9 + night });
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
