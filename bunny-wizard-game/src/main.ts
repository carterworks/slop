import * as THREE from 'three';
import { clamp, clamp01, ease, mix, smooth } from './core/math';
import { EYE, Game, NO_INPUT, type Input, type Saved } from './game/game';
import { FLOOR, roofOf } from './game/sites';
import { MATERIALS } from './game/craft';
import { grab as underDot } from './game/magic';
import { RUNES, sum, type Rune, type Who } from './game/runes';
import { PLACES, place, type PlaceId } from './world/places';
import { Sound } from './audio/sound';
import { Bunny } from './render/bunny';
import { Creatures } from './render/creatures';
import { Effects } from './render/effects';
import { Hands } from './render/hands';
import { Items } from './render/items';
import { leafSheet } from './render/leaves';
import { Pipeline, QUALITY } from './render/pipeline';
import { Places } from './render/places';
import { RUNE_COLOR } from './render/runes';
import { landTextures, U } from './render/shared';
import { loadBoughs } from './render/boughs';
import { loadSurfaces } from './render/scans';
import { setHour } from './render/sky';
import { loadStuff } from './render/stuff';
import { Things } from './render/things';
import { Terrain } from './render/terrain';
import { Tower } from './render/tower';
import { Trees } from './render/trees';
import { Gpu } from './render/gpu/gpu';
import { Shaders } from './render/gpu/shaders';
import { Undergrowth } from './render/undergrowth';
import { water } from './render/water';
import { Ui, type Settings } from './ui/ui';

const SAVE = 'bunny-wizard:journey';
const SETTINGS = 'bunny-wizard:settings';
const STEP = 1 / 60;
/** `?agent` hands the clock to whoever is driving: nothing moves until `wizard.step()` is called. */
const query = new URLSearchParams(location.search);
const agent = query.has('agent');

const recall = <T>(key: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
};
const keep = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private windows may refuse storage; the game still plays.
  }
};

const nextFrame = () => new Promise((r) => requestAnimationFrame(r));

async function main() {
  const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
  const settings: Settings = { music: 0.8, world: 0.8, look: 1, invert: false, quality: 'auto', ...recall<Partial<Settings>>(SETTINGS) };
  let saved = agent ? null : recall<Saved>(SAVE);

  const game = new Game();
  if (saved?.v !== 5) saved = null;
  if (saved) game.load(saved);
  const { land, forest } = game;
  const sound = new Sound();
  sound.volume(settings.music, settings.world);

  // ---- The picture ----------------------------------------------------------------------------
  const shaders = await Shaders.load();
  const gpu = query.has('gl') || (shaders.empty && !import.meta.env.DEV) ? null : await Gpu.open(canvas, shaders);
  const webgl = gpu ? null : new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', depth: false, stencil: false });
  if (webgl) webgl.outputColorSpace = THREE.LinearSRGBColorSpace;
  const pipe = new Pipeline(gpu ?? webgl!);
  landTextures(land);
  await Promise.all([loadSurfaces(), loadBoughs()]);
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(68, 1, 0.07, 3400);
  const sheet = leafSheet();
  const terrain = new Terrain(land);
  const trees = new Trees(forest, sheet, pipe.renderer);
  const under = await Undergrowth.load(land, forest, gpu ? { thick: 1.6, far: 1.35 } : undefined);
  const tower = new Tower();
  tower.build(game.built);
  const places = new Places(game);
  const items = new Items(game);
  const bunny = new Bunny();
  const hands = new Hands();
  const effects = new Effects(game, tower);
  const things = new Things(game, await loadStuff());
  const creatures = new Creatures(game, trees.leafMat, (at) => sound.thump(Math.hypot(at.x - game.pos.x, at.y - game.pos.y, at.z - game.pos.z)));
  scene.add(terrain.mesh, trees.group, under.group, water(), tower.group, places.group, items.group, bunny.root, hands.group, creatures.group, things.group, effects.weather);
  pipe.air.add(things.air, effects.group);

  let grade: 'low' | 'medium' | 'high' = settings.quality === 'auto' ? 'high' : settings.quality;
  const resize = () => {
    const ratio = Math.min(devicePixelRatio, grade === 'high' ? 1.5 : 1);
    // Fog is priced by the pixel, so a very large window is drawn a little soft instead of slowly.
    const fit = Math.min(1, Math.sqrt((grade === 'high' ? 3.7e6 : 2.1e6) / (innerWidth * innerHeight * ratio * ratio)));
    const w = Math.round(innerWidth * ratio * fit);
    const h = Math.round(innerHeight * ratio * fit);
    pipe.resize(w, h, QUALITY[grade]);
    under.density = { low: 0.4, medium: 0.7, high: 1 }[grade];
    cam.aspect = innerWidth / innerHeight;
    cam.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();

  // ---- Coming and going -----------------------------------------------------------------------
  let playing = false;
  let busy = false;
  let fade = 1;
  let fadeTo = 0;
  let then: (() => void) | null = null;
  let light = new THREE.Color(0, 0, 0);
  const through = (color: THREE.Color, act: () => void) => {
    if (then) return;
    light = color;
    fadeTo = 1;
    then = act;
  };
  const NIGHT = new THREE.Color(0.01, 0.014, 0.022);
  const remember = () => { if (!agent) keep(SAVE, game.save()); };
  const morrow = (act: () => void) => through(NIGHT, act);

  const ui = new Ui(document.querySelector('#ui')!, game, {
    start(fresh) {
      if (fresh) {
        localStorage.removeItem(SAVE);
        location.reload();
        return;
      }
      sound.wake();
      playing = true;
      third = 1;
      ui.begin();
      grab();
      ui.show(`<strong>Day ${game.day}</strong>`, 3.4);
      saved = null;
    },
    settings(s) {
      keep(SETTINGS, s);
      sound.volume(s.music, s.world);
      const want = s.quality === 'auto' ? 'high' : s.quality;
      if (want !== grade) { grade = want; resize(); }
    },
    busy(on) {
      busy = on;
      held.clear();
      game.aiming = null;
      if (on) document.exitPointerLock();
      else { grab(); remember(); }
    },
    giveUp: () => morrow(() => game.lose()),
    made: () => drain(),
  }, settings, !!saved);

  // ---- Paws on the keys -----------------------------------------------------------------------
  const held = new Set<string>();
  const tapped = { jump: false, use: false };
  const spell = (who: Who) => { if (!then && !busy) game.press(who); };
  /** The key or button that took hold is the one that lets go. */
  const CAST: Record<string, Who> = { KeyF: 'other', KeyR: 'self' };
  const letGo = (who: Who) => { if (game.aiming?.who === who) game.release(); };
  const grab = () => {
    if (agent || !playing) return;
    // Chrome refuses for a second after Esc. The next click tries again.
    void Promise.resolve(canvas.requestPointerLock()).catch(() => {});
  };
  let airHold = 0;
  const look = (dx: number, dy: number) => {
    const k = 0.0021 * settings.look;
    if (game.steer(-dx * k * 1.6, -dy * k * 1.6)) return;
    game.yaw -= dx * k;
    game.pitch = clamp(game.pitch - dy * k * (settings.invert ? -1 : 1), -1.45, 1.45);
  };
  addEventListener('keydown', (e) => {
    if (!playing || ui.open || e.repeat) return;
    if (['Tab', 'Space'].includes(e.code)) e.preventDefault();
    held.add(e.code);
    if (e.code === 'Space') tapped.jump = true;
    if (e.code === 'KeyE') tapped.use = true;
    if (CAST[e.code]) spell(CAST[e.code]);
    if (e.code === 'KeyQ') game.cycle(1);
    if (e.code === 'KeyP' || (e.code === 'Escape' && !document.pointerLockElement)) ui.showPause();
    const n = /^Digit(\d)$/.exec(e.code);
    if (n && game.held[+n[1] - 1] !== undefined) game.holding = +n[1] - 1;
  });
  addEventListener('keyup', (e) => { held.delete(e.code); if (CAST[e.code]) letGo(CAST[e.code]); });
  addEventListener('blur', () => { held.clear(); game.aiming = null; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('mousedown', (e) => {
    if (!playing || busy) return;
    if (!document.pointerLockElement) return grab();
    if (e.button === 0 || e.button === 2) spell(e.button ? 'self' : 'other');
  });
  addEventListener('mouseup', (e) => { if (e.button === 0 || e.button === 2) letGo(e.button ? 'self' : 'other'); });
  addEventListener('mousemove', (e) => { if (document.pointerLockElement === canvas) look(e.movementX, e.movementY); });
  addEventListener('wheel', (e) => { if (playing && !ui.open) game.cycle(e.deltaY > 0 ? 1 : -1); }, { passive: true });
  document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && playing && !busy && !then && !agent && document.hasFocus()) ui.showPause(); });
  document.addEventListener('visibilitychange', () => sound.hush(document.hidden));

  const padWas: boolean[] = [];
  const pad = (dt: number) => {
    const p = navigator.getGamepads?.().find((q) => q?.mapping === 'standard');
    if (!p) return null;
    const dead = (v: number) => (Math.abs(v) < 0.14 ? 0 : v);
    look(dead(p.axes[2]) * 1150 * dt, dead(p.axes[3]) * 850 * dt);
    const hit = (i: number) => { const on = p.buttons[i].pressed; const was = padWas[i]; padWas[i] = on; return on && !was; };
    if (hit(0)) tapped.jump = true;
    if (hit(2)) tapped.use = true;
    for (const [i, who] of [[7, 'other'], [6, 'self']] as const) { const was = padWas[i]; if (hit(i)) spell(who); else if (was && !p.buttons[i].pressed) letGo(who); }
    if (hit(5)) game.cycle(1);
    if (hit(4)) game.cycle(-1);
    if (hit(9)) ui.showPause();
    return { x: dead(p.axes[0]), y: -dead(p.axes[1]), run: p.buttons[10].pressed, jump: p.buttons[0].pressed };
  };

  const read = (dt: number): Input => {
    const p = pad(dt);
    const on = (...codes: string[]) => (codes.some((c) => held.has(c)) ? 1 : 0);
    const input: Input = {
      x: clamp(on('KeyD', 'ArrowRight') - on('KeyA', 'ArrowLeft') + (p?.x ?? 0), -1, 1),
      y: clamp(on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown') + (p?.y ?? 0), -1, 1),
      run: !!on('ShiftLeft', 'ShiftRight') || !!p?.run,
      ...tapped,
      cast: null,
    };
    tapped.jump = tapped.use = false;
    // Holding jump off a high edge opens the glider too, so nobody has to know the trick.
    airHold = (on('Space') || p?.jump) && !game.grounded && game.mode === 'walk' && game.vel.y < 0 ? airHold + dt : 0;
    if (airHold > 0.22) { input.jump = true; airHold = -9; }
    return input;
  };

  // ---- Seeing ---------------------------------------------------------------------------------
  let third = 1;
  let eyeY = game.pos.y + EYE;
  let time = 0;
  let mist = game.weather.mist;
  let cloud = game.weather.cloud;
  const chase = new THREE.Vector3();
  const eye = new THREE.Vector3();
  const frustum = new THREE.Frustum();
  const viewProj = new THREE.Matrix4();
  const velocity = new THREE.Vector3();
  const crystal = new THREE.Color();
  const broth = new THREE.Color(0.25, 0.85, 0.5);
  const inside = () => Math.hypot(game.pos.x, game.pos.z) < 3.1 && game.pos.y < FLOOR + 2;

  const place3 = (dt: number) => {
    const { pos, vel } = game;
    velocity.set(vel.x, vel.y, vel.z);
    const flying = game.mode !== 'walk';
    third = mix(third, flying ? 1 : 0, ease(flying ? 3.4 : 2.7, dt));
    if (!flying && third < 0.004) third = 0;
    eyeY = game.grounded ? mix(eyeY, pos.y + EYE, ease(16, dt)) : pos.y + EYE;
    if (Math.abs(eyeY - pos.y - EYE) > 1.2) eyeY = pos.y + EYE;
    eye.set(pos.x, eyeY, pos.z);
    const speed = Math.hypot(vel.x, vel.z);
    if (game.grounded && !flying) eye.y += Math.sin(time * (speed > 5 ? 13.5 : 9.2)) * 0.017 * Math.min(1, speed / 4);
    const pitch = flying ? game.pitch * 0.72 - 0.09 : game.pitch;
    const c = Math.cos(pitch);
    const back = 4.3 + smooth(12, 30, game.speed) * 1.6;
    chase.set(pos.x + Math.sin(game.yaw) * back * c, pos.y + 1.15 - Math.sin(pitch) * back, pos.z + Math.cos(game.yaw) * back * c);
    chase.y = Math.max(chase.y, land.heightAt(chase.x, chase.z) + 0.5);
    const k = smooth(0, 1, third);
    cam.position.lerpVectors(eye, chase, k);
    cam.rotation.set(mix(game.pitch, pitch, k), game.yaw, game.bank * -0.2 * k, 'YXZ');
    const fov = 68 + k * (smooth(11, 30, game.speed) * 16 - 3) + (game.grounded && speed > 5.5 ? 2.5 : 0);
    if (Math.abs(cam.fov - fov) > 0.02) { cam.fov = mix(cam.fov, fov, ease(4, dt)); cam.updateProjectionMatrix(); }
    bunny.root.visible = k > 0.13;
  };

  /** Somewhere else to look from, for whoever is judging the pictures. */
  let spy: { from: [number, number, number]; at: [number, number, number]; fov: number } | null = null;

  const titleView = () => {
    const a = 0.62 + Math.sin(time * 0.045) * 0.16;
    cam.position.set(Math.sin(a) * 12.5, FLOOR + 1.75 + Math.sin(time * 0.1) * 0.12, Math.cos(a) * 12.5);
    cam.lookAt(-1.4, FLOOR + 2.5, -1.6);
    if (cam.fov !== 52) { cam.fov = 52; cam.updateProjectionMatrix(); }
    bunny.root.visible = true;
  };

  const draw = (dt: number) => {
    time += dt;
    U.uTime.value = time;
    const w = game.weather;
    mist = mix(mist, w.mist, ease(0.4, dt));
    cloud = mix(cloud, w.cloud, ease(0.35, dt));
    U.uGust.value = 0.42 + 0.3 * Math.sin(time * 0.17) + smooth(90, 200, cam.position.y) * 0.4;
    setHour(playing ? game.hour : 7.1, cloud, mist * mix(1, 0.75, smooth(8, 13, game.hour) - smooth(16, 19.5, game.hour)));

    if (playing) place3(dt);
    else titleView();
    if (spy) {
      cam.position.set(...spy.from);
      cam.lookAt(...spy.at);
      cam.fov = spy.fov;
      cam.updateProjectionMatrix();
      bunny.root.visible = true;
    }
    cam.updateMatrixWorld();
    frustum.setFromProjectionMatrix(viewProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));

    if (playing) {
      bunny.root.position.set(game.pos.x, game.pos.y, game.pos.z);
      const s = { mode: game.mode, grounded: game.grounded, velocity, yaw: game.yaw, path: game.path, bank: game.bank, speed: game.speed };
      bunny.update(dt, s);
      bunny.hang(s);
    } else {
      bunny.root.position.set(4.9, land.heightAt(4.9, 6.1), 6.1);
      bunny.update(dt, { mode: 'walk', grounded: true, velocity: velocity.set(0, 0, 0), yaw: Math.PI + 0.62, path: 0, bank: 0, speed: 0 });
    }
    hands.update(dt, cam, { visible: playing && third < 0.3 && !spy, speed: Math.hypot(game.vel.x, game.vel.z), grounded: game.grounded, yaw: game.yaw, pitch: game.pitch });
    const rune = sum(game.wand?.slots ?? [])[0];
    const charged = (game.wand?.charge ?? 0) >= 1;
    const c = rune ? RUNE_COLOR[rune] : ([0.45, 0.5, 0.6] as const);
    crystal.lerp(new THREE.Color(c[0], c[1], c[2]), ease(6, dt));
    const strung = (game.wand?.slots ?? []).flatMap((r) => (r ? [RUNE_COLOR[r]] : []));
    hands.string(strung);
    bunny.string(strung);
    for (const m of [hands.crystal, bunny.crystal]) {
      const mat = m.material as THREE.ShaderMaterial;
      mat.uniforms.uTint.value.copy(crystal);
      mat.userData.glow.value = (rune && charged ? 1.3 : 0.2) + Math.sin(time * 2.2) * 0.15;
    }

    terrain.update(cam.position, frustum);
    trees.update(cam.position);
    under.update(cam.position);
    tower.update(time, broth);
    places.update(dt, time);
    items.update();
    const trench = game.effects.find((e) => e.kind === 'trench');
    if (trench) U.uTrench.value.set(trench.at.x, trench.at.z, trench.dir.x, trench.dir.z);
    U.uTrenchSize.value.set(trench?.h ?? 0, trench?.r ?? 0);
    things.update(time, cam.position);
    creatures.update(dt, time);
    effects.update(dt, time, cam.position, pipe.size.y * QUALITY[grade].scale);
    fade = fadeTo > fade ? Math.min(1, fade + dt * 1.5) : Math.max(0, fade - dt * 0.75);
    pipe.final.uFade.value = smooth(0, 1, fade);
    pipe.final.uFadeCol.value.copy(light);
    const glare = Math.max(land.coverAt(cam.position.x, cam.position.z, 0) * 0.54, land.coverAt(cam.position.x, cam.position.z, 1) * 0.28);
    const dark = inside() && playing ? 1.12 : 1 - glare;
    pipe.final.uExposure.value = mix(pipe.final.uExposure.value, dark * (1 + U.uNight.value * 0.55), ease(1.5, dt));
    const high = clamp01((cam.position.y - land.heightAt(cam.position.x, cam.position.z) - 12) / 60);
    pipe.render(scene, cam, cam.position, mix(130, 420, high));
  };

  // ---- Living ---------------------------------------------------------------------------------
  let stepsTaken = 0;
  /** Tells the ears, the eyes and the page what just happened. */
  const drain = () => {
    for (const e of game.events) {
      sound.on(e);
      effects.on(e);
      ui.event(e);
      if (e.kind === 'cast') hands.thrust();
      if (e.kind === 'land') bunny.land();
      if (e.kind === 'climb') { third = 0; eyeY = game.pos.y + EYE; }
      if (e.kind === 'wake') { third = 0; eyeY = game.pos.y + EYE; fade = 1; fadeTo = 0; light = NIGHT; if (tower.built !== game.built) tower.build(game.built); }
      if (['wake', 'banked', 'gift', 'craft', 'home'].includes(e.kind)) remember();
    }
    game.events.length = 0;
  };
  const live = (dt: number, input: Input) => {
    if (then || busy) input = { ...NO_INPUT };
    if (input.use && game.prompt?.do === 'craft') ui.showBench();
    else if (input.use && game.prompt?.do === 'sleep') morrow(() => game.sleep());
    game.step(dt, input);
    stepsTaken += Math.hypot(game.vel.x, game.vel.z) * dt;
    drain();
  };

  let slow = 0;
  let since = 0;
  const govern = (ms: number) => {
    since += ms;
    if (settings.quality !== 'auto' || document.hidden || since < 5000 || ms > 200) return;
    slow = ms > 24 ? slow + ms : Math.max(0, slow - ms * 1.5);
    if (slow > 2600 && grade !== 'low') { grade = grade === 'high' ? 'medium' : 'low'; slow = since = 0; resize(); }
  };

  let left = 0;
  const advance = (dt: number) => {
    if (then && fade >= 1) { const act = then; then = null; act(); drain(); fadeTo = 0; third = 0; eyeY = game.pos.y + EYE; }
    if (playing && !busy) {
      left = Math.min(left + dt, 0.1);
      let input = read(dt);
      while (left >= STEP) {
        live(STEP, input);
        input = { ...input, jump: false, use: false };
        left -= STEP;
      }
      // A tap that falls between two steps waits for the next one.
      if (input.jump) tapped.jump = true;
      if (input.use) tapped.use = true;
    }
    const roof = roofOf(game.built);
    const hint = playing && game.mode === 'walk' && !game.grounded && game.vel.y < 0 && game.pos.y - game.floorAt(game.pos.x, game.pos.z, game.pos.y) > 3 ? '<kbd>Space</kbd>&ensp;Glide' : '';
    ui.prompt(playing && !busy ? game.prompt : null, hint);
    ui.frame(dt, { firstPerson: third < 0.2 && !busy, keys: game.day === 1 && stepsTaken < 130 && game.pos.y < roof + 1, aimed: third < 0.2 && ['body', 'plant', 'prop', 'wisp'].includes(underDot(game).what), choosing: !!game.arrow });
    sound.update(game, { indoors: inside(), title: !playing });
  };

  // ---- For whoever tests this -----------------------------------------------------------------
  const wizard = {
    game,
    scene,
    air: pipe.air,
    passes: () => gpu?.measure(() => draw(STEP)),
    drawnBy: gpu ? 'webgpu' : 'webgl',
    shaders: () => [...shaders.used],
    /** Every state of the tower, for whoever wants all the shaders. */
    rebuild: (built: number) => { tower.build(built); draw(STEP); pipe.warm(scene, cam, cam.position); },
    creatures,
    sound,
    start: () => { document.querySelector<HTMLButtonElement>('.title button')!.click(); },
    /** Runs the game for some seconds with keys held, drawing only the last moment. */
    step(seconds: number, keys: string[] = []) {
      for (const k of keys) { held.add(k); if (k === 'Space') tapped.jump = true; if (k === 'KeyE') tapped.use = true; }
      for (const k of keys) if (CAST[k]) { game.press(CAST[k]); game.release(); }
      const n = Math.max(1, Math.round(seconds * 60));
      for (let i = 0; i < n; i++) { advance(STEP); draw(STEP); }
      held.clear();
      return wizard.state();
    },
    look: (yaw: number, pitch: number) => { game.yaw = yaw; game.pitch = pitch; },
    face: (x: number, z: number, pitch = 0) => wizard.look(Math.atan2(-(x - game.pos.x), -(z - game.pos.z)), pitch),
    put(x: number, z: number, y = land.heightAt(x, z)) { game.pos = { x, y, z }; game.vel = { x: 0, y: 0, z: 0 }; game.mode = 'walk'; game.grounded = true; third = 0; },
    /** Looks from one point at another, showing the bunny, until called with nothing. */
    spy: (from?: [number, number, number], at: [number, number, number] = [0, 0, 0], fov = 30) => { spy = from ? { from, at, fov } : null; },
    /** Makes the wand in his paw this spell. */
    wand: (...slots: (Rune | null)[]) => { Object.assign(game.wand!, { slots, charge: 9 }); },
    /** Takes hold, turns the arrow by hand and lets go: 0 is away, a quarter turn is up, a half turn is back at him. */
    aim(who: Who, swing: number, tilt: number) { game.press(who); game.aiming!.age = 1; game.steer(swing, tilt); return game.release(); },
    /** Everything found, and plenty of everything to make things from. */
    rich: () => { for (const p of PLACES) game.found.add(p.id); for (const m of MATERIALS) game.store[m] = 50; },
    trials: (kind: string) => game.trials.filter((t) => t.kind === kind).map((t) => ({ id: t.id, x: t.at.x, z: t.at.z, open: t.open, taken: t.taken })).sort((a, b) => Math.hypot(a.x - game.pos.x, a.z - game.pos.z) - Math.hypot(b.x - game.pos.x, b.z - game.pos.z)),
    treasures: () => game.treasures.map((b) => ({ ...b.treasure!, at: b.at, vel: b.vel, home: Math.hypot(b.at.x, b.at.z) })),
    /** Knows every rune. */
    learned: () => { for (const r of RUNES) game.runes.add(r); },
    place: (id: PlaceId) => place(id),
    runes: RUNES,
    state: () => ({
      pos: game.pos, yaw: game.yaw, pitch: game.pitch, mode: game.mode, grounded: game.grounded, day: game.day, hour: game.hour, haul: game.haul, store: game.store, gear: game.gear,
      wands: game.wands.map((w) => ({ slots: w.slots, charge: w.charge, held: game.held.includes(w.id) })), runes: [...game.runes], found: [...game.found], dials: { tempo: game.tempo, temp: game.temp, weigh: game.weigh }, prompt: game.prompt?.do ?? null, busy, playing, grade,
    }),
    /** Draws frames as fast as the GPU can, waiting for each, and reports the milliseconds. */
    async bench(frames = 120) {
      const gl = webgl?.getContext();
      const px = new Uint8Array(4);
      const times: number[] = [];
      let triangles = 0;
      let asking = 0;
      for (let i = 0; i < frames; i++) { const t = performance.now(); draw(STEP); asking += (performance.now() - t) / frames; if (gl) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); else await gpu!.device.queue.onSubmittedWorkDone(); times.push(performance.now() - t); triangles += pipe.renderer.info.render.triangles / frames; }
      times.sort((a, b) => a - b);
      return { median: times[frames >> 1], p95: times[Math.floor(frames * 0.95)], asking, calls: pipe.renderer.info.render.calls, triangles, size: pipe.size.toArray(), grade };
    },
  };
  Object.assign(window, { wizard });

  await Promise.all([tower.ready, places.ready]);
  // Drawing it all once compiles every shader while the button still says to wait.
  draw(STEP);
  pipe.warm(scene, cam, cam.position);
  await nextFrame();
  ui.ready(!!saved);
  if (agent) return;
  let last = performance.now();
  const loop = (now: number) => {
    const ms = now - last;
    last = now;
    advance(Math.min(ms / 1000, 0.1));
    draw(Math.min(ms / 1000, 0.05));
    if (playing) govern(ms);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

// Two frames let the title's first words paint before the valley is raised.
requestAnimationFrame(() => requestAnimationFrame(() => void main()));
