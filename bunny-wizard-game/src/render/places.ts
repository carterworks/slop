import * as THREE from 'three';
import { ease, hash2, mix, rng } from '../core/math';
import type { Game } from '../game/game';
import { LANE_LAMPS, LANE_LAMP_HEIGHT, LANTERN_HEIGHT, LANTERN_SPOTS, STUMP } from '../game/sites';
import { PILLAR_R, PLACES, place, type PlaceId } from '../world/places';
import { at, loft, merge, tinted, tube, type Rgb } from './kit';
import { litMaterial, U } from './shared';
import { BARK_FRAGMENT } from './trees';
import { box, cyl, glowMaterial, propMaterial } from './tower';
import { ROCK_FRAGMENT, weld } from './undergrowth';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const GREY: Rgb = [0.95, 0.95, 1];

const slab = (w: number, h: number, d: number, seed: number) => {
  const g = new THREE.BoxGeometry(w, h, d, 3, 6, 3);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const k = 1 - Math.max(0, y / h) * 0.28;
    const j = (s: number) => (hash2(Math.round(x * 40 + s), Math.round(y * 40) + Math.round(z * 40) * 31, seed) - 0.5) * 0.09 * Math.min(w, 1);
    p.setXYZ(i, x * k + j(1), y + j(2) * Math.min(1.5, h * 1.8), z * k + j(3));
  }
  g.computeVertexNormals();
  return tinted(weld(g), GREY);
};

const plinth = () => merge([at(slab(1.05, 0.26, 1.05, 3), 0, 0.1, 0), at(cyl(0.3, 0.36, 0.5, 10, GREY), 0, 0.42, 0), at(slab(0.82, 0.14, 0.82, 5), 0, 0.7, 0)]);

/** The things built, grown and frozen at the eight places, and the moonstones that wait there. */
export class Places {
  readonly group = new THREE.Group();
  readonly stones: { id: PlaceId; mesh: THREE.Group; beam: THREE.Mesh; shown: number }[] = [];
  private readonly stone = litMaterial({ side: THREE.DoubleSide, fragment: ROCK_FRAGMENT });
  private readonly prop = propMaterial();
  private readonly wicks: THREE.Mesh[] = [];
  private readonly thorn = { value: 0 };
  private readonly ice: THREE.Mesh;
  private readonly iceMelt = { value: 0 };
  private readonly fontWater: THREE.Mesh;
  private readonly beamMat: THREE.ShaderMaterial;

  constructor(private readonly game: Game) {
    this.stone.vertexColors = true;
    const { land } = game;
    const y = (x: number, z: number) => land.heightAt(x, z);
    const put = (g: THREE.BufferGeometry, m: THREE.Material, id: PlaceId, dy = 0) => {
      const p = place(id);
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(p.x, y(p.x, p.z) + dy, p.z);
      this.group.add(mesh);
      return mesh;
    };
    const ground = (id: PlaceId) => { const p = place(id); const h = y(p.x, p.z); return (x: number, z: number) => y(p.x + x, p.z + z) - h; };

    // The King Stump: broken off jagged, soft with moss on top.
    const bark = litMaterial({ side: THREE.DoubleSide, fragment: BARK_FRAGMENT });
    bark.vertexColors = true;
    const S = STUMP;
    put(merge([
      loft([{ y: -2, rx: 7.4 }, { y: 0, rx: 6.1 }, { y: 1.4, rx: 5.1 }, { y: 4, rx: 4.55 }, { y: 7.5, rx: 4.45 }, { y: S.height + 0.3, rx: 4.5 }], 64, {
        smooth: 4, uv: [15, 0.25],
        shape: (a, _k, h) => 1 + Math.max(0, 1 - h / 4.5) ** 2 * (0.34 * Math.max(0, Math.sin(a * 5 + 1)) ** 2 + 0.2 * Math.max(0, Math.sin(a * 8))) + Math.sin(a * 9 + h * 0.2) * 0.015,
      }),
      // Splinters stand round the rim.
      ...Array.from({ length: 26 }, (_, i) => { const a = (i / 26) * 6.283; const h = 0.5 + hash2(i, 1, 9) ** 2 * 2.6; return at(tinted(new THREE.ConeGeometry(0.42, h, 4, 1).toNonIndexed(), [0.8, 0.75, 0.7]), Math.sin(a) * 4.35, S.height + h / 2 - 0.1, Math.cos(a) * 4.35, 0, a, 0); }),
      at(loft([{ y: 0, rx: 4.45 }, { y: 0.02, rx: 3 }, { y: 0.03, rx: 0.02 }], 40, { uv: [6, 0.3] }), 0, S.height - 0.03, 0),
    ]), bark, 'stump');

    // Stone lanterns.
    const lamp = merge([
      at(slab(1.05, 0.4, 1.05, 11), 0, 0.12, 0), at(cyl(0.2, 0.26, 2.6, 8, GREY), 0, 1.6, 0), at(slab(0.92, 0.2, 0.92, 13), 0, 2.98, 0),
      ...[0, 1, 2, 3].map((i) => at(box(0.13, 0.85, 0.13, GREY), Math.sin(i * 1.571 + 0.785) * 0.43, LANTERN_HEIGHT - 0.1, Math.cos(i * 1.571 + 0.785) * 0.43)),
      at(tinted(new THREE.ConeGeometry(0.95, 0.55, 4).toNonIndexed(), GREY), 0, LANTERN_HEIGHT + 0.58, 0, 0, 0.785, 0), at(tinted(new THREE.SphereGeometry(0.13, 10, 8), GREY), 0, LANTERN_HEIGHT + 0.92, 0),
    ]);
    for (const l of LANTERN_SPOTS) {
      const mesh = new THREE.Mesh(lamp, this.stone);
      mesh.position.set(l.x, y(l.x, l.z), l.z);
      const wick = new THREE.Mesh(tinted(new THREE.SphereGeometry(0.17, 12, 10).scale(1, 1.5, 1), [1, 0.55, 0.18]), glowMaterial(3));
      wick.position.set(l.x, y(l.x, l.z) + LANTERN_HEIGHT, l.z);
      this.wicks.push(wick);
      this.group.add(mesh, wick);
    }
    const crook = merge([
      tube([V(0, -0.4, 0), V(0.04, 0.8, 0), V(-0.02, 1.75, 0.02), V(0.12, 2.05, 0), V(0.34, 1.98, 0)], 0.055, 0.03, 7, 14, [1, 1], [0.1, 0.085, 0.07]),
      ...[1.32, 1.68].map((h) => at(cyl(0.11, 0.11, 0.03, 8, [0.05, 0.05, 0.055]), 0.34, h, 0)),
      at(tinted(new THREE.ConeGeometry(0.15, 0.14, 8).toNonIndexed(), [0.05, 0.05, 0.055]), 0.34, 1.77, 0),
      ...[0, 1, 2, 3].map((i) => at(box(0.014, 0.36, 0.014, [0.05, 0.05, 0.055]), 0.34 + Math.sin(i * 1.571) * 0.09, LANE_LAMP_HEIGHT, Math.cos(i * 1.571) * 0.09)),
    ]);
    const spark = at(tinted(new THREE.SphereGeometry(0.075, 10, 8).scale(1, 1.5, 1), [1, 0.6, 0.24]), 0.34, LANE_LAMP_HEIGHT, 0);
    for (const l of LANE_LAMPS) {
      const post = new THREE.Mesh(crook, this.prop);
      const light = new THREE.Mesh(spark, glowMaterial(9));
      for (const m of [post, light]) { m.position.set(l.x, y(l.x, l.z), l.z); m.rotation.y = Math.atan2(l.x, l.z); this.group.add(m); }
    }
    const ringOf = (id: PlaceId, n: number, R: number, seed: number, tall: number) => {
      const h = ground(id);
      const r = rng(seed);
      return Array.from({ length: n }, (_, i) => {
        const a = (i / n) * 6.283 + (r() - 0.5) * 0.3;
        const [x, z] = [Math.sin(a) * (R + r() * 1.5), Math.cos(a) * (R + r() * 1.5)];
        const H = tall * (0.65 + r() * 0.6);
        return at(slab(0.7 + r() * 0.5, H, 0.45 + r() * 0.2, i + seed), x, h(x, z) + H * 0.4, z, (r() - 0.5) * 0.34, a, (r() - 0.5) * 0.3);
      });
    };
    put(merge([plinth(), ...ringOf('lanterns', 9, 13.5, 21, 1.5)]), this.stone, 'lanterns');
    put(merge([plinth(), ...ringOf('hollow', 11, 9, 31, 3.4), ...ringOf('hollow', 7, 5, 37, 1.6)]), this.stone, 'hollow');

    // The drowned shrine: four columns, one of them down, and half an arch.
    const shaft = (h: number) => loft([{ y: 0, rx: 0.42 }, { y: 0.2, rx: 0.42 }, { y: 0.28, rx: 0.3 }, { y: h - 0.3, rx: 0.26 }, { y: h - 0.2, rx: 0.4 }, { y: h, rx: 0.4 }], 14, { shape: (a, k) => (k > 0.2 && k < 0.8 ? 1 + Math.sin(a * 10) * 0.05 : 1) });
    put(merge([
      plinth(), at(slab(5.4, 0.3, 5.4, 41), 0, -0.1, 0),
      at(shaft(3.6), -2, 0, -2), at(shaft(3.6), 2, 0, -2), at(shaft(2.2), -2, 0, 2), at(shaft(2.4), 1.7, 0.34, 2.1, 0, 0.6, 1.5),
      at(slab(5, 0.42, 0.8, 43), 0, 3.8, -2), at(slab(3.6, 0.3, 0.62, 45), 0, 4.2, -2),
    ]), this.stone, 'bog', 0.05);

    // What is left of the bridge over the gorge.
    put(plinth(), this.stone, 'gorge');
    const gh = ground('gorge');
    const bridge: THREE.BufferGeometry[] = [];
    for (const s of [-1, 1]) for (const k of [-1, 1]) {
      const x = s * 15.4;
      bridge.push(at(cyl(0.13, 0.1, 1.9, 7, [0.16, 0.11, 0.07]), x, gh(x, k * 0.9) + 0.75, k * 0.9, 0, 0, s * 0.12));
      bridge.push(tube([V(x, gh(x, 0) + 1.4, k * 0.9), V(x - s * 1.6, gh(x, 0) - 0.4, k * 0.9), V(x - s * 2.1, gh(x, 0) - 4.4, k * 0.9)], 0.035, 0.02, 5, 9, [1, 1], [0.3, 0.24, 0.15]));
      bridge.push(at(cyl(0.1, 0.08, 1.5, 7, [0.16, 0.11, 0.07]), s * (PILLAR_R - 0.6), 0.6, k * 0.9, 0, 0, -s * 0.15));
      for (let i = 0; i < 5; i++) if (k > 0) bridge.push(at(box(0.24, 0.05, 1.7, [0.2, 0.14, 0.09]), x - s * (0.5 + i * 0.3), gh(x, 0) - 0.1 - i * i * 0.16, 0, 0, (hash2(i, s, 2) - 0.5) * 0.3, s * i * 0.18));
    }
    put(merge(bridge), this.prop, 'gorge');

    // The barrow, and its thorns.
    put(merge([
      loft([{ y: -1, rx: 5.3 }, { y: 0.3, rx: 4.85 }, { y: 1.7, rx: 4.2 }, { y: 2.8, rx: 2.7 }, { y: 3.3, rx: 0.05 }], 40, { smooth: 4, shape: (a, _k, h) => (Math.abs(a - Math.PI / 2) < 0.38 && h < 2.35 ? 0.35 : 1) }),
      at(slab(0.7, 2.7, 0.6, 51), 4.35, 1.1, -1.25, 0, 0.2, 0), at(slab(0.7, 2.7, 0.6, 53), 4.35, 1.1, 1.25, 0, -0.2, 0), at(slab(0.95, 0.55, 3.7, 55), 4.4, 2.6, 0),
    ]), this.stone, 'barrow');
    put(plinth(), this.stone, 'barrow');
    put(this.brambles(), this.thornMaterial(), 'barrow');

    // The frozen bell hangs in a frame of old timber.
    const T: Rgb = [0.2, 0.15, 0.1];
    put(merge([at(cyl(0.16, 0.13, 4.4, 8, T), -1.9, 2, 0, 0, 0, -0.12), at(cyl(0.16, 0.13, 4.4, 8, T), 1.9, 2, 0, 0, 0, 0.12), at(cyl(0.13, 0.13, 4.2, 8, T), 0, 4, 0, 0, 0, Math.PI / 2)]), this.prop, 'ice');
    put(plinth(), this.stone, 'ice', -0.3);
    this.ice = put(at(loft([{ y: 0, rx: 1.35 }, { y: 0.2, rx: 1.2 }, { y: 1, rx: 0.95 }, { y: 2, rx: 0.8 }, { y: 2.7, rx: 0.5 }, { y: 3.1, rx: 0.14 }, { y: 3.9, rx: 0.06 }], 26, { smooth: 4, shape: (a, k) => 1 + Math.sin(a * 5 + k * 6) * 0.05 + Math.sin(a * 9) * 0.03 }), 0, 0, 0), this.iceMaterial(), 'ice');

    // The dry font.
    put(merge([
      loft([{ y: -0.6, rx: 1.2 }, { y: 0.1, rx: 0.95 }, { y: 0.45, rx: 0.7 }, { y: 0.8, rx: 1.35 }, { y: 1.15, rx: 1.75 }, { y: 1.2, rx: 1.62 }, { y: 0.92, rx: 1.15 }, { y: 0.8, rx: 0.02 }], 40, { smooth: 4 }),
      ...ringOf('font', 12, 8.5, 61, 2.6),
    ]), this.stone, 'font');
    const pool = litMaterial({ transparent: true, shadow: false, fragment: 'vec3 v=normalize(uEye-p); vec4 q=texture(uNoise,p.xz*.5+uTime*.02); n=normalize(vec3(q.g-.5,3.,q.b-.5)); vec3 r=reflect(-v,n); glow=mix(vec3(.02,.05,.06),mix(uHorizon,uZenith,abs(r.y))*1.1,.35+.6*pow(clamp(1.-dot(n,v),0.,1.),3.)); albedo=vec3(0.); alpha=.95;' });
    this.fontWater = put(at(new THREE.CircleGeometry(1.52, 32), 0, 1.09, 0, -Math.PI / 2, 0, 0), pool, 'font');

    this.beamMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { uTime: U.uTime, uNight: U.uNight },
      vertexShader: 'out vec2 vUv; void main(){ vUv=uv; vec4 c=modelMatrix*vec4(0.,0.,0.,1.); vec2 d=normalize(cameraPosition.xz-c.xz); vec3 p=c.xyz+vec3(d.y,0.,-d.x)*position.x+vec3(0.,position.y,0.); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }',
      fragmentShader: 'in vec2 vUv; out vec4 o; uniform float uTime,uNight; void main(){ float x=abs(vUv.x*2.-1.); float a=exp(-x*x*7.)*pow(1.-vUv.y,1.6)*(.8+.2*sin(uTime*.7+vUv.y*9.)); o=vec4(vec3(.62,.8,1.)*a*(.16+uNight*.12),0.); }',
    });
    for (const p of PLACES) this.stones.push(this.moonstone(p.id));
  }

  private moonstone(id: PlaceId) {
    const g = new THREE.IcosahedronGeometry(0.2, 1);
    const p = g.attributes.position;
    // A crescent-bellied pebble: cut away one side.
    for (let i = 0; i < p.count; i++) {
      const v = V(p.getX(i), p.getY(i) * 1.35, p.getZ(i) * 0.7);
      const d = v.distanceTo(V(0.17, 0.05, 0));
      if (d < 0.18) v.add(v.clone().sub(V(0.17, 0.05, 0)).multiplyScalar(0.18 / d - 1));
      p.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    const mesh = new THREE.Group();
    const mat = litMaterial({ shadow: false, fragment: 'vec3 v=normalize(uEye-p); float f=pow(clamp(1.-dot(n,v),0.,1.),2.); albedo=vec3(.5); glow=vec3(.55,.75,1.)*(.75+f*1.8+.3*sin(uTime*1.6)); gloss=.6;' });
    mesh.add(new THREE.Mesh(g, mat));
    const s = this.game.spots[id];
    mesh.position.set(s.x, s.y, s.z);
    const plane = new THREE.PlaneGeometry(2.6, 90);
    plane.translate(0, 45, 0);
    const beam = new THREE.Mesh(plane, this.beamMat);
    beam.position.set(s.x, s.y, s.z);
    beam.frustumCulled = false;
    this.group.add(mesh, beam);
    return { id, mesh, beam, shown: 0 };
  }

  private brambles() {
    const r = rng(71);
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 34; i++) {
      const pts = Array.from({ length: 5 }, (_, k) => V(3.6 + r() * 1.7, -0.3 + r() * 2.9, -1.7 + ((i % 7) / 6) * 1.2 + k * 0.6 * (r() < 0.9 ? 1 : -1) - 0.2));
      parts.push(tube(pts, 0.085, 0.04, 6, 16, [1, 1], [0.13, 0.07, 0.075]));
      const curve = new THREE.CatmullRomCurve3(pts);
      for (let k = 0; k < 15; k++) {
        const c = curve.getPoint(k / 15);
        parts.push(at(tinted(new THREE.ConeGeometry(0.022, 0.2, 4).toNonIndexed(), [0.3, 0.16, 0.13]), c.x, c.y, c.z, r() * 6.3, r() * 6.3, 0));
      }
    }
    return merge(parts);
  }

  private thornMaterial() {
    const m = litMaterial({
      side: THREE.DoubleSide, uniforms: { uPart: this.thorn }, head: 'uniform float uPart;',
      vertex: 'vec3 c=(modelMatrix*vec4(4.4,0.,0.,1.)).xyz; float s=sign(p.z-c.z+.001); float low=uPart*uPart; p.z+=s*uPart*(.9+.3*sin(p.y*4.)); p.x+=low*.5; p.y-=low*2.35;',
      fragment: 'albedo=mix(vColor,vColor*1.6+vec3(.03,.05,.01)*(1.+uPart),texture(uNoise,p.zy*.8).g); open=.6;',
    });
    m.vertexColors = true;
    return m;
  }

  private iceMaterial() {
    return litMaterial({
      transparent: true, side: THREE.DoubleSide, shadow: false, uniforms: { uMelt: this.iceMelt }, head: 'uniform float uMelt;',
      vertex: 'p.y-=uMelt*2.2*smoothstep(0.,4.,p.y-(modelMatrix*vec4(0.,0.,0.,1.)).y);',
      fragment: /* glsl */ `
        vec3 v=normalize(uEye-p); vec4 q=texture(uNoise,vec2(vUv.x*2.,p.y*.3)); float f=pow(max(0.,1.-abs(dot(n,v))),2.);
        float vein=smoothstep(.12,.0,abs(q.a-.35));
        albedo=mix(vec3(.18,.42,.62),vec3(.75,.88,.95),q.g*.5+f*.5); glow=vec3(.1,.28,.45)*(.35+.25*sin(uTime*.9))*(1.-f)+vein*vec3(.12,.2,.26);
        gloss=.9; thin=.7; alpha=mix(.62,.97,f)*smoothstep(1.,.6,uMelt+q.r*.3);`,
    });
  }

  update(dt: number, time: number) {
    const g = this.game;
    this.wicks.forEach((w, i) => {
      w.visible = g.marks.lamps[i].state > 0;
      w.scale.setScalar(1 + Math.sin(time * 11 + i) * 0.07);
    });
    this.thorn.value = mix(this.thorn.value, g.marks.thorns.gone ? 1 : 0, ease(1.3, dt));
    this.iceMelt.value = mix(this.iceMelt.value, g.marks.ice.gone ? 1 : 0, ease(0.9, dt));
    this.ice.visible = this.iceMelt.value < 0.97;
    this.fontWater.visible = g.marks.font.state > 0;
    U.uBloomed.value = mix(U.uBloomed.value, (g.marks.font.state === 2) ? 1 : 0, ease(0.22, dt));
    for (const s of this.stones) {
      const ready = g.placeReady(s.id);
      const taken = g.found.has(s.id);
      // Stones under ice show through it; the others hide until their riddle is answered.
      const show = taken ? 0 : ready || s.id === 'ice' ? 1 : 0;
      s.shown = mix(s.shown, show, ease(2.2, dt));
      s.mesh.visible = s.shown > 0.02;
      s.mesh.scale.setScalar(s.shown * 1.25);
      s.mesh.rotation.y = time * 0.5;
      s.mesh.position.y = g.spots[s.id].y + Math.sin(time * 1.2 + s.mesh.position.x) * 0.07;
      s.beam.visible = !taken;
    }
  }
}
