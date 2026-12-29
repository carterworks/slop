// The tile drops in, the bars slot into it and the red orb slams home as Armstrong starts to
// speak. The waveform then follows the recording live, and comes to rest on the finished cover
// as "one giant leap for mankind" ends. Renders PNG frames to `out`.
import { buildScene } from './scene.js';

const { out, frames, size = 1080, samples = 64 } = params;
const scene = buildScene({ samples });
const { at, smooth, toLinear, nodeKit, SEGMENTS, CLIP, WAVE, ORB, SLICE } = scene;
const S = C.scene;

const FPS = 30;
// Where the recording starts, and when the orb lands: just before "That's one small step".
const TAPE_START = 14.25;
const MEET = 1.05;
// He pauses for three seconds between the phrases. A whole number of bars is cut from it, so
// no bar mixes sound from both sides; `render-animation.sh` cuts the same stretch.
const CUT = 19 * SLICE;
const RESUME = CLIP.from - 9 * SLICE;
// Times below are on the edited recording, which lines up with the tape after the cut.
const EDIT_START = TAPE_START + CUT;
const SPOKEN = CLIP.to - EDIT_START;
const SETTLE = 1.1;
const LAST_FRAME = Math.ceil((SPOKEN + SETTLE) * FPS) + 1;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x) => Math.min(1, Math.max(0, x));

// --- Springs ----------------------------------------------------------------

// A damped spring struck at time 0, and one released from 0 towards 1.
const struck = (t, decay, speed) => (t <= 0 ? 0 : Math.exp(-decay * t) * Math.sin(speed * t));
const released = (t, decay, speed) =>
  t <= 0 ? 0 : 1 - Math.exp(-decay * t) * (Math.cos(speed * t) + (decay / speed) * Math.sin(speed * t));
// How far away a piece still is, from 1 to 0. It accelerates all the way, so it lands hard.
const approach = (t, launch, land) => 1 - clamp((t - launch) / (land - launch)) ** 2;

// --- Pieces -----------------------------------------------------------------

const CENTRE = at(700, 665);
const inTile = (point) => point.map((v, axis) => v - CENTRE[axis]);
const tile = D.objects.new('Tile', null);
S.collection.objects.link(tile);
for (const ob of [scene.rimObject, scene.panelObject]) {
  ob.parent = tile;
  ob.location = CENTRE.map((v) => -v);
}
const orb = scene.orbObject;
const orbHome = inTile(Array.from(orb.location));
orb.parent = tile;
scene.barObjects.forEach((ob) => { ob.hide_render = true; });

// The waveform is a strip of tape, one bar per slice of the recording, that starts to run
// when the orb lands. Slice 0 is the first bar of the finished cover.
const STARTING = Math.round((EDIT_START + MEET - CLIP.from) / SLICE);
const BAR_PIVOT = at(700, WAVE.y, -0.27);
const strip = Array.from({ length: WAVE.count - (STARTING - WAVE.count - 1) }, (_, i) => {
  const slice = STARTING - WAVE.count - 1 + i;
  const ob = scene.addBar(`Slice ${slice}`, [700, WAVE.y - 10, WAVE.y + 10, WAVE.width]);
  ob.parent = tile;
  scene.tileOnly.objects.link(ob);
  return { slice, ob, seat: slice - (STARTING - WAVE.count) };
});

// --- Motion -----------------------------------------------------------------

const TILE_LAND = 0.33;
const barLand = (seat) => 0.56 + 0.34 * (seat / (WAVE.count - 1));
const barFlight = 0.3;
const seats = Array.from({ length: WAVE.count }, (_, i) => i);

function tileAt(t) {
  const fall = 2.8 * approach(t, 0.02, TILE_LAND);
  const hit = t - TILE_LAND;
  const since = t - MEET;
  const hop = Math.max(0, 0.32 * hit * (1 - hit / 0.2)) * (hit > 0 && hit < 0.2 ? 1 : 0);
  const squash = 1 - 0.09 * struck(hit, 11, 27) - 0.02 * struck(hit - 0.2, 14, 30);
  const roll = -0.13 * (hit <= 0 ? 1 : Math.exp(-9 * hit) * Math.cos(19 * hit)) - 0.022 * struck(since, 8, 21);
  const taps = seats.reduce((sum, seat) => sum + struck(t - barLand(seat), 16, 34), 0);
  const stretch = 1 + (1 - squash) * 0.6;
  return {
    location: [
      CENTRE[0] - 0.085 * struck(since, 7, 19),
      0.022 * taps + 0.12 * struck(since, 7, 17),
      // Squashes against the floor, and never swings a corner through it.
      CENTRE[2] + fall + hop - (1 - squash) * 0.98 + 0.9 * Math.abs(Math.sin(roll)),
    ],
    rotation: [-0.012 * taps, roll, 0.11 * struck(since, 7, 18)],
    scale: [stretch, stretch, squash],
  };
}

const position = (t) => {
  if (t < MEET) return STARTING;
  if (t < SPOKEN) return Math.max(STARTING, (EDIT_START + t - CLIP.from) / SLICE);
  return WAVE.count + 0.4 * struck(t - SPOKEN, 9, 20);
};
const slotOf = (slice, t) => WAVE.count - position(t) + slice;

function barMotion({ slice, seat }, t) {
  const slot = slotOf(slice, t);
  const home = inTile(at(WAVE.left + WAVE.width / 2 + slot * (WAVE.width + WAVE.gap), WAVE.y, -0.27));
  if (seat >= WAVE.count) return { location: home, rotation: [0, 0, 0] };
  const fan = seat - (WAVE.count - 1) / 2;
  const land = barLand(Math.max(0, seat));
  const away = approach(t, land - barFlight, land);
  const hit = t - land;
  // The orb strikes the near end of the row, and the blow travels down it.
  const shove = struck(t - MEET - (WAVE.count - 1 - seat) * 0.012, 10, 26) * (0.35 + (0.65 * seat) / (WAVE.count - 1));
  return {
    location: [
      home[0] + fan * 0.09 * away - 0.06 * shove,
      home[1] - 1.7 * away - 0.1 * Math.abs(struck(hit, 13, 24)),
      home[2] + 2.3 * away - 0.085 * struck(hit, 11, 31),
    ],
    rotation: [0.5 * away, fan * 0.04 * away + 0.03 * fan / 9 * struck(hit, 9, 28), 0],
  };
}

function orbMotion(t) {
  const away = approach(t, MEET - 0.28, MEET);
  const since = t - MEET;
  const squash = 1 - 0.22 * struck(since, 11, 30);
  const swell = 1 + SWELL * beatAt(t) - 0.07 * struck(t - SPOKEN, 7, 18);
  return {
    location: [
      orbHome[0] + 2.3 * away + 0.075 * struck(since, 8, 22),
      orbHome[1] - 0.9 * away - 0.05 * Math.abs(struck(since, 9, 18)),
      orbHome[2] + 0.45 * away,
    ],
    rotation: [0, 0, 0],
    scale: [swell * squash, swell * (2 - squash), swell * (2 - squash)],
  };
}

// --- Waveform ---------------------------------------------------------------

function levelBetween(from, to) {
  const skipped = (from + to) / 2 < RESUME ? CUT : 0;
  return scene.rms(from - skipped, to - skipped) / scene.PEAK;
}
const resting = (t) => smooth(0, 0.3, SPOKEN - t);
const voiceAt = (t) => (t < MEET || t >= SPOKEN ? 0 : Math.min(1, levelBetween(EDIT_START + t - 0.03, EDIT_START + t + 0.03)) * resting(t));

// The orb's beat: it jumps with each syllable, falls away between them and ignores the static.
const RELEASE = 0.09;
const SWELL = 0.36;
function beatAt(t) {
  let beat = 0;
  for (let ago = 0; ago < 6 * RELEASE; ago += 1 / 60) {
    if (t - ago < MEET || t - ago >= SPOKEN) continue;
    const heard = EDIT_START + t - ago;
    const loud = 1 - Math.exp(-Math.max(0, levelBetween(heard - 0.03, heard + 0.03) - 0.2) / 0.5);
    beat = Math.max(beat, loud * Math.exp(-ago / RELEASE));
  }
  return beat;
}

// Until he speaks there is only radio static, so its small changes are turned up to fill the bars.
const HISS = Array.from({ length: 100 }, (_, i) => scene.rms(TAPE_START - 0.4 + i * 0.013, TAPE_START - 0.36 + i * 0.013));
const [quietest, loudest] = [Math.min(...HISS), Math.max(...HISS)];
const hissAt = (seat, t) => {
  const heard = TAPE_START + Math.min(t, MEET) - (WAVE.count - 1 - seat) * 0.021;
  return 0.12 + 0.8 * clamp((scene.rms(heard - 0.02, heard + 0.02) - quietest) / (loudest - quietest));
};

// "One small step" is louder than the phrase on the cover, so it is eased down to fit the tile.
const fitted = (slice, level) => (slice >= 0 || level < 0.7 ? level : 1 - 0.3 * Math.exp((0.7 - level) / 0.3));

// Springs may carry a bar past full height, but not into the rim.
const withinRim = (level) => (level <= 1 ? level : 1.12 - 0.12 * Math.exp((1 - level) / 0.12));

function barShape({ slice, seat }, t) {
  const slot = slotOf(slice, t);
  const from = CLIP.from + slice * SLICE;
  const age = EDIT_START + t - from;
  const heard = Math.min(SLICE, Math.max(0.02, age));
  let level = fitted(slice, levelBetween(from, from + heard));
  let width = smooth(-1.1, 0, slot);
  if (seat < WAVE.count) {
    const knocked = t - MEET - (WAVE.count - 1 - seat) * 0.012;
    level = lerp(hissAt(Math.max(0, seat), t), level, released(knocked, 9, 20)) + 0.25 * struck(knocked, 9, 30);
  } else {
    level *= released(age, 12, 26);
    width *= smooth(0, 0.07, age);
  }
  // His voice runs back along the row as it is spoken.
  const echo = 1 + 0.15 * voiceAt(t - (WAVE.count - slot) * 0.013) * resting(t);
  return scene.barAt(slot, withinRim(Math.max(0, level) * echo), Math.max(width, 0.001));
}

const allFrames = Array.from({ length: LAST_FRAME }, (_, i) => i + 1);
const timeOf = (frame) => (frame - 1) / FPS;
const atRest = (frame) => frame === LAST_FRAME;
const still = 1e3;
function animate(ob, motion) {
  const track = allFrames.map((f) => motion(atRest(f) ? still : timeOf(f)));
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
animate(orb, orbMotion);
strip.forEach((bar) => animate(bar.ob, (t) => barMotion(bar, t)));
S.render.motion_blur_shutter = 0.5;

// --- Ripple -----------------------------------------------------------------

// Distances are fractions of the picture's width, measured from the orb.
const frontAt = (since) => 1.25 * (1 - Math.exp(-Math.max(0, since) / 0.42));
const reaches = (distance) => -0.42 * Math.log(1 - distance / 1.25);

const ripple = (() => {
  const tree = S.compositing_node_group;
  const { node, out: from } = nodeKit(tree);
  const control = {};
  const dial = (name) => {
    const value = node('ShaderNodeValue', {}, { name });
    control[name] = value.outputs[0];
    return from(value);
  };
  const math = (operation, a, b) => from(node('ShaderNodeMath', b === undefined ? { 0: a } : { 0: a, 1: b }, { operation }));
  const vector = (operation, inputs, socket) => from(node('ShaderNodeVectorMath', inputs, { operation }), socket);
  const bell = (x) => math('EXPONENT', math('MULTIPLY', math('MULTIPLY', x, x), -1));
  const blend = (blend_type, factor, a, b) => {
    const n = node('ShaderNodeMix', { Factor: factor }, { data_type: 'RGBA', blend_type });
    for (const [socket, value] of [[n.inputs[6], a], [n.inputs[7], b]]) {
      if (value.from) tree.links.new(value.from, socket);
      else socket.default_value = value;
    }
    return { from: n.outputs[2] };
  };

  const picture = Array.from(tree.nodes).find((n) => n.bl_idname === 'CompositorNodeRLayers');
  const glare = Array.from(tree.nodes).find((n) => n.bl_idname === 'CompositorNodeGlare');
  const output = Array.from(tree.nodes).find((n) => n.bl_idname === 'NodeGroupOutput');
  const image = from(picture, 'Image');

  const front = dial('Front');
  const width = dial('Width');
  const pixel = from(node('CompositorNodeImageCoordinates', { Image: image }), 'Pixel');
  const offset = vector('SUBTRACT', { 0: pixel, 1: [(ORB.x / 1400) * size, (1 - ORB.y / 1400) * size, 0] });
  const distance = math('DIVIDE', vector('LENGTH', { 0: offset }, 'Value'), size);
  const outward = vector('NORMALIZE', { 0: offset });
  const band = (lag) => math('DIVIDE', math('SUBTRACT', distance, math('MULTIPLY', front, lag)), width);

  // Red bends least and blue most, which gives the front its coloured edges.
  const push = dial('Push');
  const channels = [['Red', 0.8, 0.96], ['Green', 1, 1], ['Blue', 1.2, 1.04]].map(([name, amount, lag]) => {
    const shift = math('MULTIPLY', math('MULTIPLY', bell(band(lag)), push), amount * size);
    const bent = node('CompositorNodeDisplace', { Image: image, Displacement: vector('SCALE', { 0: outward, Scale: shift }) });
    for (const axis of ['Extension X', 'Extension Y']) bent.inputs.get(axis).default_value = 'Extend';
    return [name, from(node('CompositorNodeSeparateColor', { Image: from(bent) }), name)];
  });
  const bent = from(node('CompositorNodeCombineColor', Object.fromEntries(channels)));

  const soft = from(node('CompositorNodeBlur', { Image: bent, Size: [size * 0.012, size * 0.012] }));
  const wake = bell(math('ADD', band(1), 0.7));
  const blurred = blend('MIX', math('MULTIPLY', wake, dial('Blur')), bent, soft);
  const ahead = from(node('ShaderNodeMapRange', { Value: band(1), 'From Min': -1, 'From Max': 1 }, { interpolation_type: 'SMOOTHSTEP' }));
  const dimmed = blend('MULTIPLY', math('MULTIPLY', ahead, dial('Dim')), blurred, [0, 0, 0, 1]);
  tree.links.new(dimmed.from, glare.inputs.get('Image'));

  const rainbow = node('ShaderNodeValToRGB', { 0: from(node('ShaderNodeMapRange', { Value: band(1), 'From Min': -2.2, 'From Max': 2.4 })) });
  const stops = [[0, [0, 0, 0]], [1, [0, 0, 0]], [0.3, [0.35, 0.42, 0.6]], [0.48, [0.16, 0.42, 0.6]], [0.62, [0.22, 0.42, 0.22]], [0.76, [0.38, 0.2, 0.12]]];
  rainbow.color_ramp.interpolation = 'EASE';
  stops.forEach(([position, color], i) => {
    const stop = i < 2 ? rainbow.color_ramp.elements[i] : rainbow.color_ramp.elements.new(position);
    stop.position = position;
    stop.color = [...color, 1];
  });
  const sheen = blend('ADD', dial('Sheen'), from(glare, 'Image'), from(rainbow));
  const core = bell(math('DIVIDE', distance, 0.075));
  const glowing = blend('ADD', math('MULTIPLY', core, dial('Core')), sheen, [1, 0.72, 0.66, 1]);
  tree.links.new(glowing.from, output.inputs.get('Image'));

  return (since) => {
    const begun = smooth(0, 0.05, since);
    const fading = begun * smooth(1.2, 0.5, since);
    control.Front.default_value = frontAt(since);
    control.Width.default_value = 0.065 + 0.14 * clamp(since);
    control.Push.default_value = 0.05 * fading * Math.exp(-Math.max(0, since) / 0.5);
    control.Blur.default_value = 0.9 * fading;
    control.Dim.default_value = 0.25 * smooth(-0.1, 0, since) * smooth(0.9, 0.3, since);
    control.Sheen.default_value = 0.07 * fading * Math.exp(-Math.max(0, since) / 0.35);
    control.Core.default_value = since < 0 ? 0.3 * smooth(-0.06, 0, since) : 0.3 * Math.exp(-((since / 0.16) ** 2));
  };
})();

// --- Panel light ------------------------------------------------------------

const panelPoints = scene.panelRings.map(({ y, scale, points }) => ({
  lit: y < 0 || scale > 0.99,
  points: points.map(([px, py], i) => ({ px, py, base: scene.panelBase(px, py, scale, i) })),
}));
const gel = scene.panelObject.data.attributes.get('Gel');
// The still lights both faces of the panel; here the back stays plain, as it is seen in flight.
const gelColors = Float32Array.from(panelPoints.flatMap(({ points }) => points.flatMap(({ base }) => [...base.map(toLinear), 1])));
function lightPanel(bars, orbGlow, orbSwell) {
  let k = 0;
  for (const { lit, points } of panelPoints) {
    for (const { px, py, base } of points) {
      if (lit) {
        const [r, g, b] = scene.addGlow(base, px, py, bars, orbGlow, orbSwell);
        gelColors[k] = toLinear(r);
        gelColors[k + 1] = toLinear(g);
        gelColors[k + 2] = toLinear(b);
      }
      k += 4;
    }
  }
  gel.data.foreach_set('color', gelColors);
  scene.panelObject.data.update();
}

// --- Timeline ---------------------------------------------------------------

const backdrop = D.materials.get('Backdrop').node_tree.nodes;
const houseLights = backdrop.get('House lights').inputs[0];
// These only make sense with the tile in front of them.
const tileGlows = ['Top glow', 'Floor spill'].map((name) => {
  const input = backdrop.get(name).inputs.get('To Min');
  return [input, input.default_value];
});
const auroraTime = backdrop.get('Aurora time').outputs[0];
const orbLight = D.materials.get('Red orb').node_tree.nodes.get('Orb light').inputs.get('Strength');
const streaks = Array.from(S.objects).filter((ob) => ob.name.startsWith('Floor streak')).map((ob) => [ob.data, ob.data.energy]);

function pose(frame) {
  S.frame_set(frame);
  const t = atRest(frame) ? still : timeOf(frame);
  const since = t - MEET;

  ripple(since);
  const lights = smooth(-0.05, 0.5, since);
  houseLights.default_value = lerp(0.65, 1, lights);
  // It never stops drifting, and reaches the cover's own sky on the last frame.
  auroraTime.default_value = (frame - LAST_FRAME) / FPS;
  for (const [input, strength] of tileGlows) input.default_value = strength * lights;
  for (const [light, energy] of streaks) light.energy = energy * lights;
  S.render.use_motion_blur = !atRest(frame);

  const shown = [];
  for (const bar of strip) {
    const slot = slotOf(bar.slice, t);
    const land = barLand(Math.max(0, bar.seat));
    const waiting = bar.seat < WAVE.count ? t < land - barFlight : slot > WAVE.count;
    bar.ob.hide_render = waiting || slot < -1.05;
    if (bar.ob.hide_render) continue;
    const [x, top, bottom, width] = barShape(bar, t);
    if (width < 2) {
      bar.ob.hide_render = true;
      continue;
    }
    scene.shapeBar(bar.ob.data, [700, top, bottom, width]);
    bar.ob.data.transform(Matrix.Translation(BAR_PIVOT.map((v) => -v)));
    const lit = bar.seat < WAVE.count ? smooth(0.25, 0, approach(t, land - barFlight, land)) : 1;
    shown.push([x, top, bottom, width * lit]);
  }
  orb.hide_render = t < MEET - 0.28;
  const beat = beatAt(t);
  orbLight.default_value = 1 + 0.4 * beat;
  lightPanel(shown, smooth(0.25, 0, approach(t, MEET - 0.28, MEET)) * (1 + 0.5 * beat), 1 + SWELL * beat);
}

S.render.resolution_x = S.render.resolution_y = size;
S.render.use_persistent_data = true;
S.render.fps = FPS;

const wanted = frames ?? Array.from({ length: LAST_FRAME }, (_, i) => i + 1);
const times = [];
for (const frame of wanted) {
  pose(frame);
  const { elapsed_ms } = await ba.render.frame({ path: `${out}/frame_${String(frame).padStart(4, '0')}.png`, device: 'GPU', attach: 'none' });
  times.push(Math.round(elapsed_ms));
}
return { lastFrame: LAST_FRAME, rendered: wanted.length, times: times.slice(0, 40) };
