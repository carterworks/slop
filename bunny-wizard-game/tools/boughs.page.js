/** Runs in the page that tools/boughs.mjs opens: lays scanned twigs and leaves out as boughs and photographs them. */
import * as THREE from 'three';

const W = 512;
const H = 1024;
const FINE = 4;
const V = (x, y, z = 0) => new THREE.Vector3(x, y, z);
const FIR = 0, LEAF = 1, STEM = 2, HAIR = 3;

/** Where each twig lies in its scan, in thousandths from the top left: left, top, right, bottom, and the x of its foot. */
const TWIGS = [
  [190, 42, 426, 314, 306], [654, 38, 942, 372, 810], [304, 398, 642, 778, 486], [634, 452, 958, 832, 790],
];
const SPRIGS = [[540, 94, 592, 230, 560], [390, 286, 460, 382, 436], [498, 256, 628, 402, 540]];
const LEAVES = [[14, 18, 148, 402, 96], [162, 18, 340, 392, 274], [358, 28, 486, 362, 413], [514, 46, 652, 362, 597], [690, 18, 820, 414, 752], [14, 626, 184, 974, 90], [214, 574, 358, 982, 318], [420, 600, 564, 982, 492]];

function maker(seed) {
  let s = seed;
  const r = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const j = (a, b) => a + r() * (b - a);
  const out = { pos: [], uv: [], side: [], along: [], look: [], index: [] };
  const push = (p, uv, side, along, kind, shade, hue) => {
    out.pos.push(p.x, p.y, p.z); out.uv.push(...uv); out.side.push(...side.toArray()); out.along.push(...along.toArray()); out.look.push(kind, shade, hue);
  };
  /** A flat piece of scan standing at `at`, growing along `dir`, turned about its own length by `roll`. */
  const piece = (kind, rect, at, dir, len, roll, shade, hue = 0.5, wide = 1) => {
    const [l, t, ri, b, foot] = rect;
    const along = dir.clone().normalize();
    const flat = V(along.y, -along.x, 0).normalize();
    const up = new THREE.Vector3().crossVectors(flat, along).normalize();
    const side = flat.multiplyScalar(Math.cos(roll)).addScaledVector(up, Math.sin(roll));
    const k = len / (b - t);
    const base = out.pos.length / 3;
    const flip = r() < 0.5 ? -1 : 1;
    for (const [x, y] of [[l, b], [ri, b], [l, t], [ri, t]])
      push(at.clone().addScaledVector(side, (x - foot) * k * flip * wide).addScaledVector(along, (b - y) * k), [x / 1000, 1 - y / 1000], side.clone().multiplyScalar(flip), along, kind, shade * (y === b ? 0.62 : 1), hue);
    out.index.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  };
  const stem = (points, r0, r1, kind, shade, hue = 0.5) => {
    points.forEach((p, i) => {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
      const along = b.clone().sub(a).normalize();
      const side = V(along.y, -along.x, 0).normalize();
      const w = r0 + (r1 - r0) * (i / (points.length - 1));
      const base = out.pos.length / 3;
      for (const q of [-1, 1]) push(p.clone().addScaledVector(side, q * w), [q, i], side, along, kind, shade, hue);
      if (i < points.length - 1) out.index.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    });
  };
  /** A wandering line; `bend` turns it a little at every step. */
  const wander = (at, a, len, steps, bend, wild, sink = 0) => {
    const pts = [at.clone()];
    let p = at.clone();
    for (let i = 0; i < steps; i++) {
      a += bend / steps + j(-wild, wild);
      p = p.clone().add(V(Math.sin(a), Math.cos(a), -sink * (i / steps)).multiplyScalar(len / steps));
      pts.push(p);
    }
    return pts;
  };
  const on = (pts, k) => {
    const f = Math.min(pts.length - 1.001, k * (pts.length - 1));
    const i = Math.floor(f);
    const at = pts[i].clone().lerp(pts[i + 1], f - i);
    const d = pts[i + 1].clone().sub(pts[i]).normalize();
    return { at, d, a: Math.atan2(d.x, d.y) };
  };
  return { r, j, piece, stem, wander, on, out };
}

/** Twigs all along a stem, the way a fir carries them: in pairs, forward, and fewer where it is old. */
function needled(m, pts, size, shade, every, from = 0.08) {
  const { r, j, piece, stem, on } = m;
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += pts[i].distanceTo(pts[i - 1]);
  stem(pts, 0.0042, 0.0016, STEM, shade * 0.6);
  const n = Math.max(1, Math.round(len / every));
  for (let i = 0; i < n; i++) {
    const k = from + (1 - from) * ((i + j(0, 0.6)) / n);
    const { at, a } = on(pts, k);
    for (const s of [-1, 1]) {
      if (r() < 0.12) continue;
      const turn = a + s * j(0.45, 0.95);
      piece(FIR, TWIGS[Math.floor(r() * 4)], at.clone().add(V(0, 0, j(-0.01, 0.012))), V(Math.sin(turn), Math.cos(turn), j(-0.35, 0.1)), size * j(0.65, 1.1) * (1.08 - k * 0.3), s * j(-0.5, 0.5), shade * j(0.72, 1.05), r());
    }
  }
  const { at, d } = on(pts, 0.985);
  piece(FIR, TWIGS[2 + Math.floor(r() * 2)], at, d, size * j(0.9, 1.2), j(-0.3, 0.3), shade * 1.08, r());
}

function bough(m, { step, reach, size, every, spread, curl, tip = 1.86 }) {
  const { r, j, stem, wander, on } = m;
  const main = wander(V(0, 0, 0), j(-0.03, 0.03), tip, 14, j(-0.05, 0.05), 0.035);
  for (const layer of [0, 1]) {
    let s = 1;
    for (let y = 0.05; y < 0.97; y += step * j(0.6, 1.4) * 0.5) {
      s = -s;
      if (r() < (layer ? 0.1 : 0.45)) continue;
      const len = reach * Math.min(1, 0.3 + (y / 0.3) * 0.7) * Math.max(0.06, 1 - y) ** 0.62 * j(0.62, 1.08);
      const { at, a } = on(main, y);
      at.z += layer ? 0 : -0.06;
      const pts = wander(at, a + s * (spread - y * 0.35) * j(0.85, 1.12), len, 6, -s * curl, 0.07, layer ? 0.12 : 0.5);
      needled(m, pts, size, layer ? j(0.8, 1) : 0.42, every, 0.16);
      if (len > reach * 0.55) for (const q of [0.35, 0.62]) {
        const o = on(pts, q + j(-0.08, 0.08));
        needled(m, wander(o.at, o.a + (r() < 0.5 ? -1 : 1) * j(0.5, 0.8), len * j(0.25, 0.4), 4, 0, 0.08, 0.3), size * 0.9, layer ? 0.85 : 0.4, every);
      }
    }
  }
  stem(main.map((p) => p.clone().setZ(0.012)), 0.0125, 0.003, STEM, 0.8);
  needled(m, main.slice(-5), size, 1, every);
}

const CELLS = [
  (m) => bough(m, { step: 0.13, reach: 0.64, size: 0.125, every: 0.036, spread: 1.12, curl: 0.5 }),
  (m) => bough(m, { step: 0.16, reach: 0.62, size: 0.135, every: 0.042, spread: 0.92, curl: 0.35 }),
  (m) => bough(m, { step: 0.15, reach: 0.54, size: 0.19, every: 0.07, spread: 1.0, curl: 0.4, tip: 1.8 }),
  (m) => {
    const { r, j, stem, wander, on } = m;
    const twig = (at, a, len, w, depth) => {
      const pts = wander(at, a, len, 8, j(-0.3, 0.3), 0.13);
      stem(pts, w, w * 0.25, STEM, j(0.75, 1), j(0.6, 1));
      if (!depth) return;
      const n = Math.round(5 + len * 7);
      for (let i = 0; i < n; i++) { const o = on(pts, j(0.12, 0.98)); twig(o.at, o.a + (r() < 0.5 ? -1 : 1) * j(0.5, 1.15), Math.min(0.4, len * j(0.14, 0.4)), w * 0.42, depth - 1); }
    };
    twig(V(0, 0), 0, 1.75, 0.014, 3);
  },
  ...[[0.62, 0.46], [0.85, 0.42]].map(([spread, reach]) => (m) => {
    const { r, j, stem, wander, on, piece } = m;
    for (const layer of [0, 1]) {
      const main = wander(V(0, 0, layer * 0.1), j(-0.04, 0.04), 1.7, 12, 0, 0.06);
      const leafy = (pts, shade, w) => {
        stem(pts, w, w * 0.4, STEM, shade * 0.7);
        const n = 5 + Math.round(r() * 3);
        for (let i = 0; i <= n; i++) {
          const o = on(pts, 0.2 + 0.79 * (i / n));
          const s = i % 2 ? 1 : -1;
          const turn = o.a + (i === n ? 0 : s * j(0.5, 1.25));
          piece(LEAF, LEAVES[Math.floor(r() * 8)], o.at.clone().add(V(0, 0, j(-0.03, 0.05))), V(Math.sin(turn), Math.cos(turn), j(-0.9, 0.25)), j(0.055, 0.1), j(-0.8, 0.8), shade * j(0.7, 1.08), r(), 1.25);
        }
      };
      let s = 1;
      for (let y = 0.07; y < 0.98; y += 0.045 + r() * 0.04) {
        s = -s;
        const o = on(main, y);
        const len = reach * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, 0.2 + y * 0.78))) * j(0.6, 1.1);
        const pts = wander(o.at, o.a + s * spread * j(0.8, 1.6), len, 5, -s * 0.3, 0.14);
        const shade = layer ? j(0.82, 1.02) : 0.4;
        leafy(pts, shade, 0.003);
        for (const q of [0.3, 0.55, 0.8]) { const p = on(pts, q); leafy(wander(p.at, p.a + (r() < 0.5 ? -1 : 1) * j(0.5, 1), len * j(0.3, 0.55), 4, 0, 0.12), shade, 0.0022); }
      }
      stem(main, 0.011, 0.003, STEM, layer ? 0.75 : 0.35);
    }
  }),
  (m) => {
    const { r, j, stem, wander, on } = m;
    // Caught all along the twig, which is the bottom edge, and hanging in thin tails of every length.
    for (let i = 0; i < 85; i++) {
      const x = ((i * 0.618) % 1) - 0.5;
      const len = 1.9 * (0.05 + 0.95 * r() ** 2.2) * Math.max(0.06, 1 - Math.abs(x) * 2) ** 0.8;
      const shade = j(0.5, 1);
      const tail = wander(V(x * 0.9, 0, j(-0.05, 0.05)), j(-0.12, 0.12), len, 12, 0, 0.1);
      stem(tail, 0.0034, 0.0012, HAIR, shade, r());
      for (let q = 0; q < len * 24; q++) {
        const o = on(tail, r());
        const side = r() < 0.5 ? -1 : 1;
        stem(wander(o.at, o.a + side * j(0.3, 1), j(0.03, 0.13), 4, -side * 0.7, 0.2), 0.0018, 0.0009, HAIR, shade * j(0.8, 1.1), r());
      }
    }
  },
  (m) => {
    // A bough from the side: its stem runs up the left edge and what hangs from it hangs to the right.
    const { r, j, stem, wander } = m;
    for (const layer of [0, 1]) for (let y = 0.05; y < 1.9; y += j(0.03, 0.06)) {
      const len = 0.86 * Math.min(1, 0.45 + y * 0.7) * Math.max(0.12, 1 - (y / 2) ** 2.2) * (0.35 + 0.65 * r());
      needled(m, wander(V(-0.49, y, layer * 0.05), j(1.15, 1.6), len, 6, j(-0.1, 0.35), 0.09), 0.13, layer ? j(0.75, 1) : 0.42, 0.042, 0.03);
    }
    stem(wander(V(-0.49, 0, 0.06), 0, 1.9, 8, 0, 0.004), 0.012, 0.003, STEM, 0.8);
  },
];

const tex = async (src, srgb) => {
  const t = await new THREE.TextureLoader().loadAsync(src);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
};

window.bake = async (maps) => {
  const renderer = new THREE.WebGLRenderer();
  const uniforms = {};
  for (const [k, src] of Object.entries(maps)) uniforms[k] = { value: await tex(src, k.endsWith('Look')) };
  const big = new THREE.WebGLRenderTarget(W * FINE, H * FINE, { count: 2, type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const small = new THREE.WebGLRenderTarget(W, H, { count: 2, type: THREE.FloatType });
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms,
    vertexShader: `in vec3 side,along,look; out vec2 vUv; out vec3 vS,vA,vL; out float vZ;
      void main(){ vUv=uv; vS=side; vA=along; vL=look; vZ=position.z; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`,
    fragmentShader: `in vec2 vUv; in vec3 vS,vA,vL; in float vZ; layout(location=0) out vec4 a; layout(location=1) out vec4 b;
      uniform sampler2D firLook,firCut,firBump,leafLook,leafCut,leafBump;
      void main(){
        int kind=int(vL.x+.5); vec3 c,t=vec3(0.,0.,1.); float thin=1.;
        if(kind==0){ if(texture(firCut,vUv).r<.5) discard; c=texture(firLook,vUv).rgb; t=texture(firBump,vUv).xyz*2.-1.; c*=mix(vec3(.8,.92,1.),vec3(1.12,1.08,.8),vL.z); }
        else if(kind==1){ if(texture(leafCut,vUv).r<.5) discard; c=texture(leafLook,vUv).rgb; t=texture(leafBump,vUv).xyz*2.-1.;
          float l=dot(c,vec3(.3,.6,.1)); c=mix(vec3(l)*vec3(.72,1.12,.5),c,.35)*mix(vec3(.75,.95,.9),vec3(1.2,1.05,.7),vL.z); }
        else { t=vec3(vUv.x*.9,0.,sqrt(1.-.81*vUv.x*vUv.x)); thin=0.; c=mix(vec3(.05,.036,.026),vec3(.13,.125,.105),vL.z); }
        if(kind==3){ c=mix(vec3(.1,.12,.085),vec3(.24,.27,.19),vL.z); thin=.8; }
        vec3 n=normalize(vS*t.x+vA*t.y+normalize(cross(vS,vA))*max(t.z,.1)); if(n.z<0.) n=-n;
        a=vec4(c,1.); b=vec4(n.xy*.5+.5,vL.y,thin);
      }`,
  });
  const down = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: { x: { value: big.textures[0] }, y: { value: big.textures[1] } }, depthTest: false,
    vertexShader: 'void main(){ gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: `uniform sampler2D x,y; layout(location=0) out vec4 a; layout(location=1) out vec4 b;
      void main(){ ivec2 o=ivec2(gl_FragCoord.xy)*${FINE}; vec4 p=vec4(0.),q=vec4(0.);
        for(int j=0;j<${FINE};j++) for(int i=0;i<${FINE};i++){ vec4 s=texelFetch(x,o+ivec2(i,j),0); p+=vec4(s.rgb*s.a,s.a); q+=texelFetch(y,o+ivec2(i,j),0)*s.a; }
        float n=max(p.a,.001); a=vec4(p.rgb/n,p.a/${FINE * FINE}.); b=q/n; }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), down);
  const all = [];
  for (const [i, make] of CELLS.entries()) {
    const m = maker(101 + i * 17);
    make(m);
    const g = new THREE.BufferGeometry().setIndex(m.out.index);
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.out.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(m.out.uv, 2));
    for (const k of ['side', 'along', 'look']) g.setAttribute(k, new THREE.Float32BufferAttribute(m.out[k], 3));
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    const cam = new THREE.OrthographicCamera(-0.505, 0.505, 2.01, -0.01, -5, 5);
    renderer.setRenderTarget(big);
    renderer.setClearColor(0, 0);
    renderer.clear();
    renderer.render(new THREE.Scene().add(mesh), cam);
    renderer.setRenderTarget(small);
    renderer.render(new THREE.Scene().add(quad), cam);
    const read = await Promise.all([0, 1].map((t) => renderer.readRenderTargetPixelsAsync(small, 0, 0, W, H, new Float32Array(W * H * 4), undefined, t)));
    all.push(fill(read));
  }
  return pack(all);
};

/** Spreads colour and normals out under the clear texels, so that no edge ever mixes with nothing. */
function fill([a, b]) {
  const levels = [{ w: W, h: H, d: new Float32Array(W * H * 8) }];
  for (let i = 0; i < W * H; i++) { const k = a[i * 4 + 3]; for (let c = 0; c < 3; c++) levels[0].d[i * 8 + c] = a[i * 4 + c] * k; for (let c = 0; c < 4; c++) levels[0].d[i * 8 + 3 + c] = b[i * 4 + c] * k; levels[0].d[i * 8 + 7] = k; }
  while (levels.at(-1).w > 1) {
    const u = levels.at(-1), w = u.w / 2, h = u.h / 2, d = new Float32Array(w * h * 8);
    for (let y = 0; y < u.h; y++) for (let x = 0; x < u.w; x++) for (let c = 0; c < 8; c++) d[((y >> 1) * w + (x >> 1)) * 8 + c] += u.d[(y * u.w + x) * 8 + c] / 4;
    levels.push({ w, h, d });
  }
  const at = (x, y, c) => {
    for (const l of levels) { const i = (y * l.h / H | 0) * l.w + (x * l.w / W | 0); const k = l.d[i * 8 + 7]; if (k > 0.02) return l.d[i * 8 + c] / k; }
    return 0;
  };
  return { at, alpha: (x, y) => a[(y * W + x) * 4 + 3] };
}

/** Two sheets of four by two cells: colour, and under it as grey squares the normal, cover, openness and thinness. */
function pack(cells) {
  const cw = W * 4, ch = H * 2;
  const sheet = (h) => { const c = document.createElement('canvas'); c.width = cw; c.height = h; const x = c.getContext('2d'); return [c, x, x.createImageData(cw, h)]; };
  const [ca, xa, ia] = sheet(ch);
  const [cb, xb, ib] = sheet(ch * 5);
  const srgb = (v) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055);
  cells.forEach(({ at, alpha }, n) => {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const px = (n % 4) * W + x, py = (n >> 2) * H + (H - 1 - y);
      const i = (py * cw + px) * 4;
      for (let c = 0; c < 3; c++) ia.data[i + c] = srgb(at(x, y, c));
      ia.data[i + 3] = 255;
      [at(x, y, 3), at(x, y, 4), alpha(x, y), at(x, y, 5), at(x, y, 6)].forEach((v, s) => { const q = i + s * ch * cw * 4; ib.data[q] = ib.data[q + 1] = ib.data[q + 2] = v * 255; ib.data[q + 3] = 255; });
    }
  });
  xa.putImageData(ia, 0, 0); xb.putImageData(ib, 0, 0);
  return [ca.toDataURL(), cb.toDataURL()];
}
