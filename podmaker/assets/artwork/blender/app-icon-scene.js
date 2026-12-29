// Builds the app icon in an empty scene: black acrylic bars and an orange dot on warm paper,
// seen from straight above. The glass plate under them is only for the video.
import { openRecording } from './recording.js';

const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const rgba = (h) => [...[1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16) / 255)), 1];
function mat(name, build) {
  const m = D.materials.new(name); m.use_nodes = true; const nt = m.node_tree; nt.nodes.clear();
  const node = (type, inputs = {}, props = {}) => { const n = nt.nodes.new(type);
    for (const [k, v] of Object.entries(props)) n[k] = v;
    for (const [k, v] of Object.entries(inputs)) { const s = /^\d+$/.test(k) ? n.inputs[+k] : n.inputs.get(k); if (v?.from) nt.links.new(v.from, s); else s.default_value = v; } return n; };
  const out = (n, s) => ({ from: s === undefined ? n.outputs[0] : n.outputs.get(s) });
  nt.links.new(build(node, out).outputs[0], node('ShaderNodeOutputMaterial').inputs.get('Surface')); return m;
}
// A rounded slab lying flat, its top and bottom edges rolled over.
function slab(name, x, y, w, h, r, z0, z1, bevel, power, material) {
  const N = 48, B = 10, rings = [];
  const ring = (inset, z) => { const W = w / 2 - inset, H = h / 2 - inset, R = Math.max(r - inset, 1e-4), pts = [];
    [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]].forEach(([sx, sy, q]) => { const last = Math.abs((q % 2 ? h : w) / 2 - r) < 1e-6 ? N - 1 : N; for (let i = 0; i <= last; i++) { const a = (q + i / N) * Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
      pts.push([x + sx * (W - R) + R * Math.sign(c) * Math.abs(c) ** (2 / power), y + sy * (H - R) + R * Math.sign(s) * Math.abs(s) ** (2 / power), z]); } }); return pts; };
  for (let i = 0; i <= B; i++) { const a = i / B * Math.PI / 2; rings.push(ring(bevel * (1 - Math.sin(a)), z0 + bevel * (1 - Math.cos(a)))); }
  for (let i = 0; i <= B; i++) { const a = i / B * Math.PI / 2; rings.push(ring(bevel * (1 - Math.cos(a)), z1 - bevel * (1 - Math.sin(a)))); }
  const n = rings[0].length, faces = [];
  for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < n; i++) { const k = (i + 1) % n; faces.push([j * n + i, j * n + k, (j + 1) * n + k, (j + 1) * n + i]); }
  faces.push(Array.from({ length: n }, (_, i) => n - 1 - i), Array.from({ length: n }, (_, i) => (rings.length - 1) * n + i));
  const me = D.meshes.new(name); me.from_pydata(rings.flat(), [], faces); me.update(); me.shade_smooth();
  for (const i of [faces.length - 1, faces.length - 2]) me.polygons[i].use_smooth = false;
  me.materials.append(material); const ob = D.objects.new(name, me); C.scene.collection.objects.link(ob); return ob;
}
function area(name, power, size, loc, color = '#ffffff') { const l = D.lights.new(name, 'AREA'); l.shape = 'RECTANGLE'; [l.size, l.size_y] = size; l.energy = power; l.color = rgba(color).slice(0, 3);
  const o = D.objects.new(name, l); C.scene.collection.objects.link(o); o.location = loc; o.rotation_euler = Vector(loc).mul(-1).to_track_quat('-Z', 'Y').to_euler(); o.visible_camera = false; }

// Neil Armstrong, 20 July 1969: "giant leap for mankind". Times are in seconds.
export const CLIP = { file: 'apollo-11-one-small-step.wav', from: 21.6, to: 23.9 };
export const BARS = { count: 5, pitch: 0.224, width: 0.142, depth: 0.1, tallest: 1.12 };
export const DOT = { size: 0.25, gap: 0.1, depth: 0.115 };
export const SLICE = (CLIP.to - CLIP.from) / BARS.count;
// How high the pieces sit: resting on the plate, or floating just off the paper without it.
export const BASE = 0.095;
export const VIEW = { icon: 2, video: 2.56, distance: 9 };

export function buildIcon({ plate = false, view = plate ? VIEW.video : VIEW.icon, samples = 160 } = {}) {
  const S = C.scene;
  const paper = mat('Paper', (node, out) => {
    const g = node('ShaderNodeNewGeometry');
    const along = node('ShaderNodeVectorMath', { 0: out(g, 'Position'), 1: [0.2, 0.8, 0] }, { operation: 'DOT_PRODUCT' });
    const ramp = node('ShaderNodeValToRGB', { Fac: out(node('ShaderNodeMapRange', { Value: out(along, 'Value'), 'From Min': -1, 'From Max': 1 })) });
    ramp.color_ramp.elements[0].color = rgba('#d6bfa3'); ramp.color_ramp.elements[1].color = rgba('#f3e8d8');
    const grain = node('ShaderNodeTexNoise', { Vector: out(g, 'Position'), Scale: 260, Detail: 2 });
    const speck = node('ShaderNodeMapRange', { Value: out(grain), 'From Min': 0.3, 'From Max': 0.7, 'To Min': 0.9, 'To Max': 1.1 });
    const tone = node('ShaderNodeVectorMath', { 0: out(ramp), Scale: out(speck) }, { operation: 'SCALE' });
    return node('ShaderNodeBsdfPrincipled', { 'Base Color': out(tone), Roughness: 0.95, 'Specular IOR Level': 0.1 });
  });
  const glass = mat('Thin glass', (node, out) => {
    const clear = node('ShaderNodeBsdfGlass', { Color: [0.995, 0.995, 0.99, 1], Roughness: 0.01, IOR: 1.5 });
    const shade = node('ShaderNodeBsdfTransparent', { Color: [0.74, 0.72, 0.69, 1] });
    // A faint milky veil lifts the plate off the paper, and its rolled edge catches the light.
    const milk = node('ShaderNodeEmission', { Color: rgba('#fffaf2'), Strength: 0.95 });
    const facing = node('ShaderNodeLayerWeight', { Blend: 0.5 });
    const veil = node('ShaderNodeMapRange', { Value: out(facing, 'Facing'), 'From Min': 0.1, 'From Max': 0.85, 'To Min': 0.24, 'To Max': 0.8 });
    const plate = node('ShaderNodeMixShader', { 0: out(veil), 1: out(clear), 2: out(milk) });
    return node('ShaderNodeMixShader', { 0: out(node('ShaderNodeLightPath'), 'Is Shadow Ray'), 1: out(plate), 2: out(shade) });
  });
  const frosted = (name, core, edge, shadow) => mat(name, (node, out) => {
    const g = node('ShaderNodeNewGeometry');
    const grain = node('ShaderNodeTexNoise', { Vector: out(g, 'Position'), Scale: 320, Detail: 1 });
    const bump = node('ShaderNodeBump', { Strength: 0.1, Distance: 0.004, Height: out(grain) });
    const facing = node('ShaderNodeLayerWeight', { Blend: 0.5 });
    const depth = node('ShaderNodeMapRange', { Value: out(facing, 'Facing'), 'From Min': 0.12, 'From Max': 0.8, 'To Min': 0, 'To Max': 1 }, { interpolation_type: 'SMOOTHSTEP' });
    const fall = node('ShaderNodeSeparateXYZ', { Vector: out(g, 'Position') });
    const low = node('ShaderNodeMapRange', { Value: out(fall, 'Y'), 'From Min': 0.45, 'From Max': -0.5, 'To Min': 0, 'To Max': 0.3 });
    const thin = node('ShaderNodeMath', { 0: out(depth), 1: out(low) }, { operation: 'ADD', use_clamp: true });
    const smoke = node('ShaderNodeMix', { Factor: out(thin) }, { data_type: 'RGBA' });
    smoke.inputs.get('A').default_value = rgba(core); smoke.inputs.get('B').default_value = rgba(edge);
    const body = node('ShaderNodeBsdfPrincipled', { 'Base Color': { from: smoke.outputs.get('Result') }, Roughness: 0.3, IOR: 1.49, 'Transmission Weight': 0.85, 'Emission Color': rgba(core), 'Emission Strength': 0, Normal: out(bump) }, { name: 'Body' });
    const shade = node('ShaderNodeBsdfTransparent', { Color: shadow });
    return node('ShaderNodeMixShader', { 0: out(node('ShaderNodeLightPath'), 'Is Shadow Ray'), 1: out(body), 2: out(shade) });
  });
  const acrylic = frosted('Frosted black acrylic', '#0a0908', '#9a9088', [0.2, 0.19, 0.18, 1]);
  const ember = frosted('Frosted orange acrylic', '#e2551f', '#ff9a62', [0.95, 0.5, 0.32, 1]);

  const rms = openRecording(CLIP.file);
  const slices = Array.from({ length: BARS.count }, (_, i) => rms(CLIP.from + i * SLICE, CLIP.from + (i + 1) * SLICE));
  const peak = Math.max(...slices);
  // Half-second averages are all much alike, so the power draws the differences out.
  const barHeight = (level) => Math.max(BARS.width, BARS.tallest * level ** 2.2);
  const heights = slices.map((level) => barHeight(level / peak));

  const total = (BARS.count - 1) * BARS.pitch + BARS.width + DOT.gap + DOT.size;
  const seat = (i) => BARS.width / 2 + i * BARS.pitch;
  const masses = [...heights.map((h, i) => [seat(i), h * BARS.width]), [total - DOT.size / 2, Math.PI * (DOT.size / 2) ** 2]];
  const balance = masses.reduce((sum, [x, m]) => sum + x * m, 0) / masses.reduce((sum, [, m]) => sum + m, 0);
  // Between the middle of its outline and its centre of weight, where the group looks centred.
  const middle = total / 2 + 0.16 * (balance - total / 2);
  const barX = (i) => seat(i) - middle;
  const dotX = total - DOT.size / 2 - middle;

  slab('Canvas', 0, 0, 14, 14, 0.01, -0.2, 0, 0.001, 2, paper);
  const plateObject = plate ? slab('Glass plate', 0, 0, 1.9, 1.9, 0.52, 0.045, 0.085, 0.019, 2.5, glass) : null;
  const bar = (name, x, height) => slab(name, x, 0, BARS.width, height, BARS.width / 2, BASE, BASE + BARS.depth, 0.04, 2, acrylic);
  const barObjects = heights.map((h, i) => bar(`Bar ${i + 1}`, barX(i), h));
  const dotObject = slab('Dot', dotX, 0, DOT.size, DOT.size, DOT.size / 2, BASE, BASE + DOT.depth, 0.05, 2, ember);

  area('Key', 88, [2.6, 1.8], [0, 2.6, 3.8], '#fffdfa');
  // Glints on the glass and acrylic only, so there is a single direction of shadow.
  for (const [name, power, size, at] of [['Glint low', 30, [2.4, 0.16], [0.6, -2.8, 1.5]], ['Glint side', 22, [0.14, 2.4], [3, 0.8, 1.3]]]) {
    area(name, power, size, at); const ob = D.objects.get(name); ob.visible_diffuse = false; ob.visible_transmission = false;
  }

  S.world = D.worlds.new('Room');
  S.world.use_nodes = true;
  const nt = S.world.node_tree;
  nt.nodes.clear();
  const room = nt.nodes.new('ShaderNodeBackground');
  room.inputs.get('Color').default_value = rgba('#fffdf9');
  room.inputs.get('Strength').default_value = 0.66;
  nt.links.new(room.outputs[0], nt.nodes.new('ShaderNodeOutputWorld').inputs.get('Surface'));

  const lens = D.cameras.new('Camera');
  lens.sensor_width = 36;
  lens.lens = (36 * VIEW.distance) / view;
  const camera = D.objects.new('Camera', lens);
  C.scene.collection.objects.link(camera);
  camera.location = [0, 0, BASE + BARS.depth / 2 + VIEW.distance];
  S.camera = camera;

  S.render.engine = 'CYCLES';
  S.cycles.samples = samples;
  S.cycles.use_denoising = true;
  S.cycles.max_bounces = S.cycles.transmission_bounces = 16;
  S.render.resolution_x = S.render.resolution_y = 1024;
  S.view_settings.view_transform = 'Standard';

  return { rms, peak, heights, barHeight, barX, dotX, bar, barObjects, dotObject, plateObject, ember };
}
