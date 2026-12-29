// The glass plate slams onto the paper, five bars slot into it and the orange dot lands as
// Armstrong starts to speak. The bars then follow the recording live and come to rest on the
// app icon as "one giant leap for mankind" ends. Renders PNG frames to `out`.
import { buildIcon, CLIP, BARS, DOT, SLICE, BASE, VIEW } from './app-icon-scene.js';

const { out, frames, size = 1080, samples = 96 } = params;
const scene = buildIcon({ plate: true, samples });
const S = C.scene;

const FPS = 30;
// Where the recording starts, and when the dot lands: just before "That's one small step".
const TAPE_START = 14.25;
const MEET = 1.05;
// He pauses for three seconds between the phrases, so some of it is cut. The cut is a whole
// number of bars, and `render-animation.sh` cuts the same stretch.
const CUT = 5 * SLICE;
const RESUME = 20.5105;
// Times below are on the edited recording, which lines up with the tape after the cut.
const EDIT_START = TAPE_START + CUT;
const SPOKEN = CLIP.to - EDIT_START;
const SETTLE = 1.1;
const LAST_FRAME = Math.ceil((SPOKEN + SETTLE) * FPS) + 1;

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// --- Springs ----------------------------------------------------------------

// A damped spring struck at time 0, and one released from 0 towards 1.
const struck = (t, decay, speed) => (t <= 0 ? 0 : Math.exp(-decay * t) * Math.sin(speed * t));
const released = (t, decay, speed) =>
  t <= 0 ? 0 : 1 - Math.exp(-decay * t) * (Math.cos(speed * t) + (decay / speed) * Math.sin(speed * t));
// How far away a piece still is, from 1 to 0. It accelerates all the way, so it lands hard.
const approach = (t, launch, land) => 1 - clamp((t - launch) / (land - launch)) ** 2;

// --- Sound ------------------------------------------------------------------

function loudness(from, to) {
  if (from < RESUME && to > RESUME) {
    const share = (RESUME - from) / (to - from);
    return Math.sqrt(share * scene.rms(from - CUT, RESUME - CUT) ** 2 + (1 - share) * scene.rms(RESUME, to) ** 2);
  }
  const skipped = to <= RESUME ? CUT : 0;
  return scene.rms(from - skipped, to - skipped);
}
const levelBetween = (from, to) => loudness(from, to) / scene.peak;

// His voice as a beat: it jumps with each syllable, falls away between them and ignores the static.
const RELEASE = 0.09;
function beatAt(t) {
  let beat = 0;
  for (let ago = 0; ago < 6 * RELEASE; ago += 1 / 60) {
    if (t - ago < MEET || t - ago >= SPOKEN) continue;
    const heard = EDIT_START + t - ago;
    const loud = 1 - Math.exp(-Math.max(0, levelBetween(heard - 0.03, heard + 0.03) - 0.25) / 0.6);
    beat = Math.max(beat, loud * Math.exp(-ago / RELEASE));
  }
  return beat;
}

// Until he speaks there is only radio static, so its small changes are turned up to fill the bars.
const HISS = Array.from({ length: 100 }, (_, i) => scene.rms(TAPE_START - 0.4 + i * 0.013, TAPE_START - 0.36 + i * 0.013));
const [quietest, loudest] = [Math.min(...HISS), Math.max(...HISS)];
const hissAt = (seat, t) => {
  const heard = TAPE_START + Math.min(t, MEET) - (BARS.count - 1 - seat) * 0.08;
  return 0.25 + 0.65 * clamp((scene.rms(heard - 0.02, heard + 0.02) - quietest) / (loudest - quietest));
};

// --- Pieces -----------------------------------------------------------------

const tile = D.objects.new('Tile', null);
S.collection.objects.link(tile);
scene.plateObject.parent = tile;
scene.dotObject.parent = tile;
// Modelled in place, so give the dot an origin of its own to swell about.
scene.dotObject.data.transform(Matrix.Translation([-scene.dotX, 0, -BASE]));
scene.barObjects.forEach((ob) => { ob.hide_render = true; });

// One bar per slice of the recording. Slice 0 is the first bar of the icon.
const playing = (t) => Math.floor((EDIT_START + t - CLIP.from) / SLICE + 1e-6);
const STARTING = playing(MEET);
const MODELLED = 0.4;
const strip = Array.from({ length: BARS.count - (STARTING - BARS.count + 1) }, (_, i) => {
  const slice = STARTING - BARS.count + 1 + i;
  const ob = scene.bar(`Slice ${slice}`, 0, MODELLED);
  ob.data.transform(Matrix.Translation([0, 0, -BASE]));
  ob.parent = tile;
  const rest = new Float32Array(ob.data.vertices.length * 3);
  ob.data.vertices.foreach_get('co', rest);
  return { slice, ob, seat: i, rest };
});

function shapeBar({ ob, rest }, height, grown) {
  const points = Float32Array.from(rest);
  for (let i = 0; i < points.length; i += 3) {
    points[i] *= grown;
    points[i + 1] = (rest[i + 1] + (Math.sign(rest[i + 1]) * (height - MODELLED)) / 2) * grown;
  }
  ob.data.vertices.foreach_set('co', points);
  ob.data.update();
}

// --- Motion -----------------------------------------------------------------

const PLATE_LAND = 0.33;
const barLand = (seat) => 0.56 + 0.34 * (seat / (BARS.count - 1));
const BAR_FLIGHT = 0.3;
const seats = Array.from({ length: BARS.count }, (_, i) => i);

function tileAt(t) {
  const away = approach(t, 0.02, PLATE_LAND);
  const hit = t - PLATE_LAND;
  const since = t - MEET;
  const ring = hit <= 0 ? 1 : Math.exp(-9 * hit) * Math.cos(19 * hit);
  const taps = seats.reduce((sum, seat) => sum + struck(t - barLand(seat), 14, 30), 0);
  // Leans away from the lamp, which would otherwise glare off the glass on the way in.
  const pitch = 0.14 * away - 0.05 * struck(hit, 9, 22) + 0.01 * taps;
  const yaw = 0.05 * struck(since, 7, 18);
  return {
    location: [
      -0.075 * struck(since, 7, 19),
      3.3 * away - 0.11 * struck(hit, 9, 24) - 0.022 * taps,
      // Bounces off the paper, and lifts enough that a tilted edge never goes through it.
      1.3 * away + 0.1 * Math.abs(struck(hit, 9, 20)) + 0.95 * (Math.abs(Math.sin(pitch)) + Math.abs(Math.sin(yaw))),
    ],
    rotation: [pitch, yaw, -0.13 * ring - 0.03 * struck(since, 8, 21)],
    scale: [1, 1, 1].map((v) => v - 0.02 * struck(since, 9, 24)),
  };
}

// The row steps along with a spring each time a new bar starts.
function slotOf(slice, t) {
  const newest = t < MEET ? STARTING : Math.min(BARS.count - 1, playing(t));
  const age = EDIT_START + t - (CLIP.from + newest * SLICE);
  const stepped = newest === STARTING ? 1 : released(age, 13, 22);
  return BARS.count - stepped + slice - newest;
}

function barMotion({ slice, seat }, t) {
  const home = [scene.barX(slotOf(slice, t)), 0, BASE];
  if (seat >= BARS.count) return { location: home, rotation: [0, 0, 0] };
  const fan = seat - (BARS.count - 1) / 2;
  const land = barLand(seat);
  const away = approach(t, land - BAR_FLIGHT, land);
  const hit = t - land;
  // The dot strikes the near end of the row, and the blow travels down it.
  const shove = struck(t - MEET - (BARS.count - 1 - seat) * 0.03, 10, 26) * (0.4 + (0.6 * seat) / (BARS.count - 1));
  return {
    location: [
      home[0] + fan * 0.3 * away - 0.07 * shove,
      2.5 * away - 0.1 * struck(hit, 11, 31),
      home[2] + 0.9 * away + 0.06 * Math.abs(struck(hit, 13, 24)),
    ],
    rotation: [0, 0, -fan * 0.12 * away - 0.02 * fan * struck(hit, 9, 28)],
  };
}

const SWELL = 0.36;
const DOT_LAUNCH = MEET - 0.28;
function dotMotion(t) {
  const away = approach(t, DOT_LAUNCH, MEET);
  const since = t - MEET;
  const squash = 1 - 0.2 * struck(since, 11, 30);
  const swell = 1 + SWELL * beatAt(t) - 0.07 * struck(t - SPOKEN, 7, 18);
  return {
    location: [scene.dotX + 2 * away + 0.07 * struck(since, 8, 22), 0.35 * away, BASE + 0.5 * away + 0.04 * Math.abs(struck(since, 9, 18))],
    rotation: [0, 0, 0],
    scale: [swell * squash, swell * (2 - squash), 1],
  };
}

function barShape({ slice, seat }, t) {
  const from = CLIP.from + slice * SLICE;
  const age = EDIT_START + t - from;
  const settled = scene.barHeight(Math.min(1.02, levelBetween(from, from + SLICE)));
  // A bar follows his voice while it is being recorded, then springs to its average.
  const live = lerp(BARS.width, 1.06 * BARS.tallest, beatAt(t));
  let height = age < SLICE ? live : lerp(live, settled, released(age - SLICE, 10, 20));
  // Earlier bars go on moving with him, each a little later than the one before.
  const later = Math.max(0, BARS.count - 1 - slotOf(slice, t));
  if (age >= SLICE) height *= 1 + 0.3 * beatAt(t - 0.05 * later) * smooth(0, 0.2, age - SLICE);
  let grown = smooth(-1, -0.15, slotOf(slice, t));
  if (seat < BARS.count) {
    const knocked = t - MEET - (BARS.count - 1 - seat) * 0.03;
    height = lerp(hissAt(seat, t) * BARS.tallest, height, released(knocked, 9, 20)) + 0.2 * struck(knocked, 9, 30);
  } else {
    grown *= smooth(0, 0.1, age);
  }
  // Springs may carry a bar past full height, but not off the plate.
  const limit = BARS.tallest;
  if (height > limit) height = limit * (1.2 - 0.2 * Math.exp((1 - height / limit) / 0.2));
  return [Math.max(BARS.width, height), grown];
}

const allFrames = Array.from({ length: LAST_FRAME }, (_, i) => i + 1);
// The last frame is the icon itself, with every spring at rest.
const timeOf = (frame) => (frame === LAST_FRAME ? 1e3 : (frame - 1) / FPS);
function animate(ob, motion) {
  const track = allFrames.map((f) => motion(timeOf(f)));
  ob.animation_data_create();
  ob.animation_data.action = D.actions.new(`${ob.name} motion`);
  for (const [path, key] of [['location', 'location'], ['rotation_euler', 'rotation'], ['scale', 'scale']]) {
    if (!track[0][key]) continue;
    for (let index = 0; index < 3; index++) {
      const curve = ob.animation_data.action.fcurve_ensure_for_datablock(ob, path, { index });
      curve.keyframe_points.add(allFrames.length);
      curve.keyframe_points.foreach_set('co', Float32Array.from(track.flatMap((p, i) => [allFrames[i], p[key][index]])));
      curve.keyframe_points.foreach_set('interpolation', new Int32Array(allFrames.length).fill(1));
      curve.update();
    }
  }
}
animate(tile, tileAt);
animate(scene.dotObject, dotMotion);
strip.forEach((bar) => animate(bar.ob, (t) => barMotion(bar, t)));
S.render.motion_blur_shutter = 0.5;

// --- Ripple -----------------------------------------------------------------

// A pulse that runs out from the dot, bending the picture. Distances are fractions of its width.
const ripple = (() => {
  const tree = D.node_groups.new('Ripple', 'CompositorNodeTree');
  tree.interface.new_socket({ name: 'Image', in_out: 'OUTPUT', socket_type: 'NodeSocketColor' });
  const node = (type, inputs = {}, props = {}) => {
    const n = tree.nodes.new(type);
    for (const [k, v] of Object.entries(props)) n[k] = v;
    for (const [k, v] of Object.entries(inputs)) {
      const socket = /^\d+$/.test(k) ? n.inputs[Number(k)] : n.inputs.get(k);
      if (v?.from) tree.links.new(v.from, socket);
      else socket.default_value = v;
    }
    return n;
  };
  const from = (n, socket) => ({ from: socket === undefined ? n.outputs[0] : n.outputs.get(socket) });
  const control = {};
  const dial = (name) => {
    const value = node('ShaderNodeValue', {}, { name });
    control[name] = value.outputs[0];
    return from(value);
  };
  const math = (operation, a, b) => from(node('ShaderNodeMath', b === undefined ? { 0: a } : { 0: a, 1: b }, { operation }));
  const vector = (operation, inputs, socket) => from(node('ShaderNodeVectorMath', inputs, { operation }), socket);
  const bell = (x) => math('EXPONENT', math('MULTIPLY', math('MULTIPLY', x, x), -1));

  const image = from(node('CompositorNodeRLayers'), 'Image');
  const [front, width, push, blur] = ['Front', 'Width', 'Push', 'Blur'].map(dial);
  const pixel = from(node('CompositorNodeImageCoordinates', { Image: image }), 'Pixel');
  const offset = vector('SUBTRACT', { 0: pixel, 1: [(0.5 + scene.dotX / VIEW.video) * size, 0.5 * size, 0] });
  const distance = math('DIVIDE', vector('LENGTH', { 0: offset }, 'Value'), size);
  const outward = vector('NORMALIZE', { 0: offset });
  const band = (lag) => math('DIVIDE', math('SUBTRACT', distance, math('MULTIPLY', front, lag)), width);
  // Red bends least and blue most, which gives the front its faint coloured edges.
  const channels = [['Red', 0.88, 0.985], ['Green', 1, 1], ['Blue', 1.12, 1.015]].map(([name, amount, lag]) => {
    const shift = math('MULTIPLY', math('MULTIPLY', bell(band(lag)), push), amount * size);
    const bent = node('CompositorNodeDisplace', { Image: image, Displacement: vector('SCALE', { 0: outward, Scale: shift }) });
    for (const axis of ['Extension X', 'Extension Y']) bent.inputs.get(axis).default_value = 'Extend';
    return [name, from(node('CompositorNodeSeparateColor', { Image: from(bent) }), name)];
  });
  const bent = from(node('CompositorNodeCombineColor', Object.fromEntries(channels)));
  const soft = from(node('CompositorNodeBlur', { Image: bent, Size: [size * 0.008, size * 0.008] }));
  const mix = node('ShaderNodeMix', { Factor: math('MULTIPLY', bell(math('ADD', band(1), 0.7)), blur) }, { data_type: 'RGBA' });
  tree.links.new(bent.from, mix.inputs[6]);
  tree.links.new(soft.from, mix.inputs[7]);
  tree.links.new(mix.outputs[2], node('NodeGroupOutput').inputs.get('Image'));
  S.compositing_node_group = tree;

  return (since) => {
    const fading = smooth(0, 0.05, since) * smooth(1.2, 0.5, since);
    control.Front.default_value = 1.25 * (1 - Math.exp(-Math.max(0, since) / 0.42));
    control.Width.default_value = 0.065 + 0.14 * clamp(since);
    control.Push.default_value = 0.045 * fading * Math.exp(-Math.max(0, since) / 0.5);
    control.Blur.default_value = 0.8 * fading;
  };
})();

// --- Timeline ---------------------------------------------------------------

const dotGlow = scene.ember.node_tree.nodes.get('Body').inputs.get('Emission Strength');

function pose(frame) {
  S.frame_set(frame);
  const t = timeOf(frame);
  ripple(t - MEET);
  S.render.use_motion_blur = frame !== LAST_FRAME;
  for (const bar of strip) {
    const slot = slotOf(bar.slice, t);
    const waiting = bar.seat < BARS.count ? t < barLand(bar.seat) - BAR_FLIGHT : slot > BARS.count - 0.02;
    const [height, grown] = waiting || slot < -1 ? [0, 0] : barShape(bar, t);
    bar.ob.hide_render = grown < 0.03;
    if (!bar.ob.hide_render) shapeBar(bar, height, grown);
  }
  scene.dotObject.hide_render = t < DOT_LAUNCH;
  dotGlow.default_value = 0.22 * beatAt(t);
}

S.render.resolution_x = S.render.resolution_y = size;
S.render.use_persistent_data = true;
S.render.fps = FPS;

const wanted = frames ?? allFrames;
const times = [];
for (const frame of wanted) {
  pose(frame);
  const { elapsed_ms } = await ba.render.frame({ path: `${out}/frame_${String(frame).padStart(4, '0')}.png`, device: 'GPU', attach: 'none' });
  times.push(Math.round(elapsed_ms));
}
return { lastFrame: LAST_FRAME, rendered: wanted.length, times: times.slice(0, 40) };
