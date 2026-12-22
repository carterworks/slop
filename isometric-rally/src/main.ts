import * as THREE from 'three';
import type { Biome, TrackSample } from './core/types';
import { PixelPipeline } from './render/pixelPipeline';
import { IsoCamera, isoProjection } from './render/isoCamera';
import { CAR_FLAG, markPrintFlags, occlusionUniforms, preparePrintRoot, setToonSun } from './render/materials';
import { setActivePrint } from './render/recipes';
import { DOT_PITCH } from './render/printLayout';
import { PrintGovernor } from './render/printGovernor';
import { biomes } from './world/biomes';
import { buildWorld, type World } from './game/world';
import { buildCar, type CarRig } from './car/carModel';
import { createAutopilot, type Autopilot } from './car/autopilot';
import { createCarEffects, type CarEffects } from './car/effects';
import { HANDLING, FIXED_DT, type DriveInput } from './car/physics';
import { PerfMonitor } from './game/perf';
import { createHud } from './game/hud';
import { createMinimap } from './game/minimap';
import { createOverlay, type SfxWord } from './game/overlay';
import type { ProjectedPoint } from './game/puffs';
import {
  PACE_HOLD_SECONDS,
  createPaceCaptionState,
  createRaceHud,
  paceNoteText,
  resetPaceCaption,
  updatePaceCaption,
  type PaceCaptionState,
  type PaceCaptionView,
  type RallyCardView,
  type RallyStageChip,
  type StageTabView,
} from './game/raceHud';
import { paceNotes, type PaceNote } from './game/paceNotes';
import { fullscreenAvailable, toggleFullscreen } from './game/fullscreen';
import { createPlayer, type Player } from './game/player';
import { createJuice, type JuiceFrame } from './game/juice';
import { createAudio, type AudioState } from './game/audio';
import { createPose } from './car/pose';
import { createGhost, type GhostPlayer, type GhostSample } from './game/ghost';
import {
  GHOST_KEYLINE_MARGIN,
  createGhostCar,
  createGhostGate,
  ghostOverlapsHero,
  ghostScreenQuad,
  type GhostCar,
  type ScreenPoint,
} from './car/ghostCar';
import {
  createRace,
  type Race,
  type RaceFrame,
  type RaceMedal,
  type RacePhase,
  type RaceStorage,
} from './game/race';
import {
  createCameraRig,
  TOP_SPEED,
  type CameraRigOutput,
} from './game/cameraRig';
import { bindInput, type BoundInput } from './game/input';
import { createGridHold } from './game/gridHold';
import { finishTapArmed } from './game/finishTap';
import { createRally, type Rally } from './game/rally';
import { BOTS, createBot, type BotView, type LapStyle } from './game/lapSim';

type MapId = Biome['id'];

/** 2D minimap ink only; the 3D hero prints through the biome's car roles. */
const MINIMAP_CAR: Record<MapId, { body: number; stripe: number }> = {
  forest: { body: 0xdf0000, stripe: 0xf7f3e8 },
  desert: { body: 0x000066, stripe: 0xf1db00 },
  alpine: { body: 0xe86500, stripe: 0xf7f3e8 },
};

/** Shadow maps are the biggest mobile GPU risk, so touch devices start without them. */
const isTouch =
  matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints ?? 0) > 0;
document.documentElement.classList.toggle('is-touch', isTouch);
const isIOS =
  /iP(hone|ad|od)/.test(navigator.userAgent) ||
  (navigator.userAgent.includes('Macintosh') && (navigator.maxTouchPoints ?? 0) > 1);

/**
 * Automatic print cap on touch devices: ×1 on Android (fill rate unknown, 120 Hz
 * common), ×2 on iOS (60 Hz-capped, so ×2 is affordable). Frame timing promotes or
 * demotes it; a Debug "Print" choice overrides it. Desktop is uncapped.
 */
const governor = isTouch ? new PrintGovernor(isIOS ? 2 : 1, 2) : null;
/** 0 = automatic. */
let userPrintCap = 0;
const effectivePrintCap = (): number => userPrintCap || (governor?.level ?? Infinity);

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const fxCanvas = document.querySelector<HTMLCanvasElement>('#fx')!;
const hudRoot = document.querySelector<HTMLElement>('#hud')!;

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false,
  // Research: multi-GPU desktops benefit from high-performance, but on a phone there
  // is one GPU and the spec makes high-performance first in line for context loss.
  powerPreference: isTouch ? 'default' : 'high-performance',
  stencil: false,
  // The canvas only ever shows the full-screen print quad, which depth-tests off;
  // the scene's depth buffer lives on the low-res render target.
  depth: false,
});
renderer.info.autoReset = false;
renderer.shadowMap.enabled = !isTouch;
renderer.shadowMap.type = THREE.BasicShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const pipeline = new PixelPipeline(renderer, canvas);
pipeline.settings.maxPrintScale = effectivePrintCap();
const iso = new IsoCamera();
/** Overlay CSS size, so a hit word clears the car by a fixed screen fraction. */
let viewCssW = 1;
let viewCssH = 1;
const overlayWorld = new THREE.Vector3();
/** World metres to overlay CSS px: the overlay re-projects trail puffs through this. */
function projectOverlay(x: number, y: number, z: number, out: ProjectedPoint): void {
  overlayWorld.set(x, y, z).project(iso.camera);
  out.x = (overlayWorld.x * 0.5 + 0.5) * viewCssW;
  out.y = (0.5 - overlayWorld.y * 0.5) * viewCssH;
}
const overlay = createOverlay(fxCanvas, projectOverlay);
const raceHud = createRaceHud(fxCanvas.getContext('2d')!);
const perf = new PerfMonitor(renderer.getContext() as WebGL2RenderingContext);

const MUTE_KEY = 'isometric-rally:audio:muted';
/** Sound is on unless the player turned it off; a blocked store only costs the preference. */
let soundOn = (() => {
  try {
    return localStorage.getItem(MUTE_KEY) !== '1';
  } catch {
    return true;
  }
})();
const audio = createAudio();
audio.setMuted(!soundOn);
/** Reused every frame: the audio update is on the hot path and must not allocate. */
const audioState: AudioState = {
  speed: 0,
  throttle: 0,
  slip: 0,
  airborne: false,
  boost: 0,
  topSpeed: TOP_SPEED,
};

function setSound(on: boolean): void {
  soundOn = on;
  audio.setMuted(!on);
  try {
    localStorage.setItem(MUTE_KEY, on ? '0' : '1');
  } catch {
    // A blocked store only costs the preference.
  }
}

interface Session {
  id: MapId;
  world: World;
  rig: CarRig;
  pilot: Autopilot;
  player: Player;
  race: Race;
  fx: CarEffects;
  ghostCar: GhostCar;
  /** Pace notes for this map, computed once at load. */
  notes: PaceNote[];
  /** Which note has already been captioned this run. */
  pace: PaceCaptionState;
}

let session: Session;
let occlusionOn = true;
let shadowsOn = !isTouch;
let paused = false;

/** The RALLY tab runs these in order; maps switch through the normal `switchMap`. */
const RALLY_STAGES: readonly MapId[] = ['forest', 'desert', 'alpine'];
/**
 * A rally needs every stage's par before any world is built, so an unmeasured biome
 * gets a generic lap instead of its real track length.
 */
const RALLY_PAR_FALLBACK = 80;
/** The live stage-order rally; null in ordinary single-map play. */
let rally: Rally | null = null;
/** Stage order, kept after the last stage so a tap can start the same rally again. */
let rallyOrder: readonly MapId[] = RALLY_STAGES;
/** 1-based stage the finish card reports; `rally.current` has already moved on. */
let rallyStageNumber = 1;
/** Each finished stage's medal, kept beside the rally so the final card can fill its chips. */
let rallyStageMedals: RaceMedal[] = [];
/**
 * A finish-card action asked for by the R key while the frame was mid-step. It runs at
 * the top of the next step, so a map switch never lands in an old session's frame.
 */
let finishAction = false;
/** Wall clock at which the flag fell, so a stray thumb cannot skip the card; null otherwise. */
let finishedAt: number | null = null;

/** One recorder for the session: started on GO, saved only on a valid new PB. */
const ghost = createGhost();
const ghostSample: GhostSample = { x: 0, y: 0, z: 0, heading: 0, bodyYaw: 0 };
let ghostPlayer: GhostPlayer | null = null;
/** Last phase seen, so GO/finish/restart drive the recorder, the playback and the caption. */
let ghostPhase: RacePhase | null = null;

/** `?autopilot` keeps the original visual-prototype driver; PLAY is the default. */
const autopilotMode = new URLSearchParams(location.search).has('autopilot');
/** Fallback par for a biome without a measured target: a 16 m/s average lap. */
const PAR_FALLBACK_SPEED = 16;
/** Flavour line under the map name; the race readouts live on the race HUD. */
const SUBTITLES: Record<MapId, string> = {
  forest: 'Plunging Purple Evergreen',
  desert: 'Violet Dusk Desert',
  alpine: 'Gold Dusk Pass',
};
const HINT_STORAGE_KEY = 'isometric-rally:hint:seen';
const HINT_IDLE_SECONDS = 5;

/** Set while a dev `autoLap` drives: a bot must never write a record or a ghost. */
let recordsSuppressed = false;

const raceStorage: RaceStorage = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    if (recordsSuppressed) return;
    try {
      localStorage.setItem(key, value);
    } catch {
      // A blocked store must never lose the run in progress.
    }
  },
};
const raceKey = (id: MapId): string => `isometric-rally:race:pb:${id}`;

function startSession(id: MapId): Session {
  const biome = biomes[id];
  const print = biome.print;
  setActivePrint(print);
  pipeline.setPrint(print);
  const world = buildWorld(biome);
  const rig = buildCar();
  markPrintFlags(rig.group, CAR_FLAG);
  const surface = world.surfaceHeightAt;
  const pilot = createAutopilot(world.track, surface);
  // Both drivers start on the line so the race clock and the painted chequer agree.
  pilot.reset(0);
  const player = createPlayer(world);
  player.placeAt(0, 0);
  const race = createRace(
    {
      trackLength: world.track.length,
      parSeconds: biome.parSeconds ?? world.track.length / PAR_FALLBACK_SPEED,
    },
    raceStorage,
    raceKey(id),
  );
  const fx = createCarEffects(surface);
  // The print pass draws the contact shadow as an ink spot; there is no grey blob mesh.
  world.scene.add(rig.group, fx.object);
  preparePrintRoot(world.scene);
  const ghostCar = createGhostCar(world.scene, print);
  minimap.setTrack(world.track, MINIMAP_CAR[id]);
  iso.snapToTarget();
  // One bend scan per map; per-frame work is just the next note's distance.
  const notes = paceNotes(world.track);
  return {
    id,
    world,
    rig,
    pilot,
    player,
    race,
    fx,
    ghostCar,
    notes,
    pace: createPaceCaptionState(notes.length),
  };
}

function setShadows(on: boolean): void {
  shadowsOn = on;
  renderer.shadowMap.enabled = on;
  // Toggling shadowMap.enabled changes the program key; three only recompiles
  // materials that are flagged dirty.
  session?.world.scene.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((m) => (m.needsUpdate = true));
    else if (mat) mat.needsUpdate = true;
  });
}

/** Waits for gas on the first run after a load or map switch; a restart never re-arms it. */
const gridHold = createGridHold();
/** Mirrors the hold for the overlay layer, which runs outside `step`. */
let gridWaiting = false;

/**
 * Reused every frame: the caption's copy only changes when a new note is lettered, and
 * `age` drives the pop-in. Allocation on a note change is fine; a frame must not allocate.
 */
const paceView: PaceCaptionView = { text: '', age: 0 };
let paceIndex = -1;
let paceText = '';
/** Last race phase seen, so a restart clears the notes already called this lap. */
let pacePhase: RacePhase | null = null;

/**
 * The URL pins a single-map session's map so a reload lands there; a rally owns no map
 * param, so a reload goes back into the rally from stage 1.
 */
function syncMapParam(id: MapId | null): void {
  const url = new URL(location.href);
  if (id === null) url.searchParams.delete('map');
  else url.searchParams.set('map', id);
  history.replaceState(null, '', url);
}

function switchMap(id: MapId): void {
  if (session?.id === id) return;
  session?.ghostCar.dispose();
  session?.world.dispose();
  session = startSession(id);
  gridHold.arm();
  ghostPhase = null;
  pacePhase = null;
  paceIndex = -1;
  paceText = '';
  paceView.text = '';
  titleFadeLeft = 0;
  setTitleVisible(true);
  const biome = biomes[id];
  sunWorld.set(...biome.sun.direction).normalize();
  setToonSun(iso.toViewDirection(sunWorld, sunView));
  // A rally is the default way in, so its stages must not leave a `?map=` behind that
  // would reload as single-map play; only a single-map session pins its map.
  syncMapParam(rally === null ? id : null);
  juice.reset();
  hintIdle = 0;
  snapCamera();
  hud.setTitle(biome.name, SUBTITLES[id]);
  hud.refresh();
  step(0);
}

/**
 * Loads one rally stage. A different map is an ordinary switch, while a stage on the
 * map already loaded is a restart that arms the grid again, since it is a fresh stage.
 */
function enterStage(id: MapId): void {
  if (session?.id !== id) {
    switchMap(id);
    return;
  }
  restartRun();
  gridHold.arm();
  titleFadeLeft = 0;
  setTitleVisible(true);
  hud.refresh();
}

function startRally(ids: readonly MapId[] = RALLY_STAGES): void {
  rallyOrder = [...ids];
  rally = createRally(
    rallyOrder.map((id) => ({ id, parSeconds: biomes[id].parSeconds ?? RALLY_PAR_FALLBACK })),
    raceStorage,
  );
  rallyStageNumber = 1;
  rallyStageMedals = [];
  rally.startStage();
  // `enterStage` skips `switchMap` when the stage is already loaded, so clear the pin here.
  syncMapParam(null);
  enterStage(rallyOrder[0]!);
}

/** A tap or R on the finish card: the next stage, or a fresh rally after the last or a cut. */
function proceedFromFinish(): void {
  if (rally === null) {
    restartRun();
    return;
  }
  if (rally.done || rally.total === null) {
    startRally(rallyOrder);
    return;
  }
  if (!rally.startStage()) {
    startRally(rallyOrder);
    return;
  }
  rallyStageNumber = rally.current + 1;
  enterStage(rally.stages[rally.current]!.id);
}

/** Reused every frame: the card only reads it while a stage's finish card is showing. */
const rallyCardState: RallyCardView = {
  stage: 1,
  stages: RALLY_STAGES.length,
  total: null,
  done: false,
  medal: null,
  medalTimes: { gold: Number.NaN, silver: Number.NaN, bronze: Number.NaN },
  previousBest: null,
  splitDelta: null,
  stageChips: [],
};

/** The finished rally's stage chips, rewritten in place every frame the card is up. */
const rallyChipState: RallyStageChip[] = [];

function rallyChips(rally: Rally): RallyStageChip[] {
  const splits = rally.splits;
  rallyChipState.length = splits.length;
  for (let i = 0; i < splits.length; i++) {
    const chip = rallyChipState[i] ?? { name: '', time: 0, medal: null };
    chip.name = rally.stages[i]!.id.toUpperCase();
    chip.time = splits[i]!;
    chip.medal = rallyStageMedals[i] ?? null;
    rallyChipState[i] = chip;
  }
  return rallyChipState;
}

function rallyCard(): RallyCardView | null {
  if (rally === null || session.race.phase !== 'finished') return null;
  rallyCardState.stage = rallyStageNumber;
  rallyCardState.stages = rally.stages.length;
  rallyCardState.total = rally.total;
  rallyCardState.done = rally.done;
  rallyCardState.medal = rally.medal;
  rallyCardState.medalTimes = rally.medalTimes;
  rallyCardState.previousBest = rally.previousBest;
  rallyCardState.splitDelta = rally.splitDelta(rallyStageNumber - 1);
  rallyCardState.stageChips = rallyChips(rally);
  return rallyCardState;
}

/** Reused every frame: the stage tab under the timer, live on the grid and through a stage. */
const stageTabState: StageTabView = { stage: 1, stages: RALLY_STAGES.length };

function rallyStageTab(): StageTabView | null {
  if (rally === null) return null;
  stageTabState.stage = rallyStageNumber;
  stageTabState.stages = rally.stages.length;
  return stageTabState;
}

const forward = new THREE.Vector3();
/** Reused by the rig's road-ahead aim; `sampleInto` writes it in place. */
const aheadSample: TrackSample = {
  s: 0,
  pos: new THREE.Vector3(),
  tangent: new THREE.Vector3(),
  right: new THREE.Vector3(),
  width: 0,
  curvature: 0,
};
/** How far down the road the camera aims, in seconds at the current speed. */
const LOOKAHEAD_SECONDS = 1.2;
const lead = new THREE.Vector3();
const subject = new THREE.Vector3();
const view = new THREE.Vector3();
const fxAhead = new THREE.Vector3();
const fxExhaust = new THREE.Vector3();
const sunWorld = new THREE.Vector3();
const sunView = new THREE.Vector3();
const blobPoint = new THREE.Vector3();
const blobAhead = new THREE.Vector3();
const blobView = new THREE.Vector3();
const hitPoint = new THREE.Vector3();
const shakeRight = new THREE.Vector3();

const cameraRig = createCameraRig(7);
const juice = createJuice(cameraRig, overlay, audio, () => session?.fx ?? null);
/** Above `BOOST_LINE_MIN` the overlay draws boost as extra road speed, not just a word. */
const BOOST_LINE_MIN = 0.2;
const BOOST_LINE_GAIN = 0.25;
const juiceFrame: JuiceFrame = {
  dt: 0,
  pose: createPose(),
  events: null,
  drifting: false,
  boost: 0,
  boostTarget: 0,
  speedFrac: 0,
  carX: 0,
  carY: 0,
  hitX: 0,
  hitY: 0,
  cssW: 1,
  cssH: 1,
};
/** Last frame's rig output: its timeScale drives this frame's simulation dt. */
let rigOut: CameraRigOutput = cameraRig.update(0, 0, 0, 0, 0, 0, 0, 0, 0);
/** The Debug Zoom setting, before the camera rig's speed zoom is applied. */
let baseViewShort = iso.viewShort;
let rigZoom = 1;

const input: BoundInput = bindInput(canvas);
/** Debug override so a reviewer can drive the car from page.evaluate. */
let inputOverride: DriveInput | null = null;

const playingNow = (): boolean => !autopilotMode && !benchRunning;

/** The race HUD reads the live race object, so a map switch or restart needs no re-wire. */
overlay.setLayer((w, h, dpr, now) =>
  playingNow()
    ? raceHud.draw(
        session.race,
        input.state,
        w,
        h,
        dpr,
        now,
        liveGhostGap(),
        paceView,
        gridWaiting,
        rallyCard(),
        rallyStageTab(),
      )
    : false,
);

/**
 * Player minus ghost at the player's arc length, or null when there is nothing to compare.
 * The first moment of the lap is skipped: the tape's first sample sits a step past the line,
 * and an `s` behind it resolves to the far end of the lap instead of "level at GO".
 */
const GHOST_GAP_MIN_TIME = 0.25;

function liveGhostGap(): number | null {
  const race = session.race;
  if (ghostPlayer === null || race.phase !== 'racing') return null;
  if (!(race.time >= GHOST_GAP_MIN_TIME)) return null;
  return ghostPlayer.gapAt(session.player.sample.s, race.time);
}

let hintSeen = (() => {
  try {
    return localStorage.getItem(HINT_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
})();
let hintGas = false;
let hintSteered = false;
/** Seconds parked without touching a control; the hint returns after a long pause. */
let hintIdle = 0;
let hintShown: boolean | null = null;

function setHint(on: boolean): void {
  if (on === hintShown) return;
  hintShown = on;
  raceHud.showHint(on);
}

function updateHints(dt: number, drive: DriveInput): void {
  if (drive.throttle > 0.2) hintGas = true;
  if (Math.abs(drive.steer) > 0.2) hintSteered = true;
  if (!hintSeen && hintGas && hintSteered) {
    hintSeen = true;
    try {
      localStorage.setItem(HINT_STORAGE_KEY, '1');
    } catch {
      // A blocked store only costs one more first-run showing.
    }
  }
  const pressed = drive.throttle > 0.01 || drive.brake > 0.01 || Math.abs(drive.steer) > 0.01;
  const s = session.player.sample.s;
  const nearLine = Math.min(s, session.world.track.length - s) < 30;
  hintIdle = !pressed && nearLine ? hintIdle + dt : 0;
  setHint(!hintSeen || hintIdle >= HINT_IDLE_SECONDS);
}

/**
 * Countdown beeps and the MAP-tab fold, derived from the race phase: the race HUD polls
 * `race.events` and consumes it, so neither may read that queue.
 */
let countdownBeat = 0;
let countdownSpan = 0;
let hudRacing = false;

function updateRaceAudio(race: Race): void {
  if (race.phase === 'countdown') {
    if (countdownBeat <= 0) countdownSpan = Math.max(race.countdown, 1e-3);
    // Three 3-2-1 beats, however long the configured countdown is.
    const beat = Math.min(3, Math.max(1, Math.ceil(race.countdown / (countdownSpan / 3) - 1e-6)));
    if (beat !== countdownBeat) {
      countdownBeat = beat;
      audio.blip(false);
    }
    return;
  }
  if (countdownBeat === -1) return;
  countdownBeat = -1;
  if (race.phase === 'racing') audio.blip(true);
}

function updateRaceChrome(race: Race): void {
  const racing = race.phase !== 'finished';
  if (racing === hudRacing) return;
  hudRacing = racing;
  hud.setRacing(racing);
}

/** The map caption clears itself once the run is away, and returns with the result card. */
const TITLE_FADE_SECONDS = 2;
let titleFadeLeft = 0;
let titleVisible = true;

function setTitleVisible(visible: boolean): void {
  if (visible === titleVisible) return;
  titleVisible = visible;
  hud.setTitleVisible(visible);
}

function saveGhostPb(race: Race): void {
  if (recordsSuppressed) return;
  if (!race.valid || race.bestTime === null) return;
  // `previousBest` is the PB going into this run; only a strictly faster finish saves.
  if (race.previousBest !== null && race.bestTime >= race.previousBest) return;
  ghost.recorder.save(session.id);
}

/**
 * Phase-change only: `race.events` belongs to the race HUD. A restart (countdown) reloads
 * the tape so a PB just saved is the one to chase; GO starts a fresh recording.
 */
function updateGhostLifecycle(race: Race): void {
  const phase = race.phase;
  if (phase === ghostPhase) return;
  ghostPhase = phase;
  if (phase === 'racing') {
    // The countdown already loaded the tape and nothing saves in between, so GO only
    // starts the recording (a second load would decode ~128 KB on the GO frame).
    ghost.recorder.start();
    titleFadeLeft = TITLE_FADE_SECONDS;
    return;
  }
  setTitleVisible(true);
  titleFadeLeft = 0;
  if (phase === 'countdown') {
    ghostPlayer = ghost.load(session.id);
    // One nearest pass over the whole tape, while the lights are still on: the live gap
    // readout is then a binary search.
    ghostPlayer.prepare(session.world.track);
  } else saveGhostPb(race);
}

/** The two projected footprints, reused every frame. */
function footprint(): ScreenPoint[] {
  return [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
  ];
}
const heroQuad = footprint();
const ghostQuad = footprint();
const ghostGate = createGhostGate();

/**
 * Playback follows the clock, so a slow frame never leaves the phantom behind. Visibility
 * is a screen test: a dead heat keeps both silhouettes on screen as long as their keylines
 * do not meet, whatever their metres apart.
 */
function updateGhostCar(playing: boolean): void {
  const car = session.ghostCar;
  const racing = playing && session.race.phase === 'racing';
  if (!racing || ghostPlayer === null || !ghostPlayer.sampleInto(session.race.time, ghostSample)) {
    ghostGate.reset();
    car.setVisible(false);
    return;
  }
  car.setPose(ghostSample.x, ghostSample.y, ghostSample.z, ghostSample.heading, ghostSample.bodyYaw);
  const cam = iso.camera;
  const hero = session.player.pose;
  ghostScreenQuad(cam, hero.position.x, hero.position.y, hero.position.z, hero.bodyYaw, viewCssW, viewCssH, heroQuad);
  ghostScreenQuad(
    cam,
    ghostSample.x,
    ghostSample.y,
    ghostSample.z,
    ghostSample.bodyYaw,
    viewCssW,
    viewCssH,
    ghostQuad,
  );
  car.setVisible(ghostGate.update(ghostOverlapsHero(heroQuad, ghostQuad, GHOST_KEYLINE_MARGIN)));
}

function activePose() {
  return playingNow() ? session.player.pose : session.pilot.pose;
}

function applyViewShort(): void {
  iso.viewShort = baseViewShort * rigZoom;
  iso.resize(pipeline.width, pipeline.height);
}

/**
 * Hands the rig the base framing its lead is clamped against. Only on resize or a zoom
 * change, since `isoProjection` allocates.
 */
function feedRigView(): void {
  cameraRig.setView(isoProjection(pipeline.width, pipeline.height, baseViewShort));
}

function snapCamera(): void {
  const p = activePose().position;
  cameraRig.snap(p.x, p.y, p.z);
  iso.snapToTarget();
}

function restartRun(): void {
  if (!session) return;
  session.player.placeAt(0, 0);
  session.race.restart();
  session.world.resetSmashed();
  juice.reset();
  hintIdle = 0;
  snapCamera();
}

/** Auto-reset after the race flags deep dirt or a stuck car: back on the line, rolling. */
function resetToTrack(): void {
  const player = session.player;
  player.placeAt(player.sample.s, 8);
  session.race.ackReset();
  juice.reset();
  snapCamera();
}

const raceFrame: RaceFrame = {
  s: 0,
  lateral: 0,
  kind: 'road',
  speed: 0,
  drifting: false,
  slip: 0,
  airborne: false,
  landedSloppy: false,
  spun: false,
  hit: false,
};

function step(dt: number): void {
  if (finishAction) {
    finishAction = false;
    proceedFromFinish();
  }
  const { world, rig, pilot, player, race, fx } = session;
  input.update(dt);
  const playing = playingNow();

  if (playing) {
    if (input.state.restart) {
      // On a finish card R advances a rally instead of re-running the stage.
      if (race.phase !== 'finished') restartRun();
      else if (finishTapArmed(performance.now(), finishedAt)) finishAction = true;
    }
  } else {
    // Drain the one-shot so a restart pressed while the autopilot was driving cannot
    // fire later.
    void input.state.restart;
  }

  // The rig's last output carries this frame's time scale: hit-stop freezes the sim.
  const timeScale = rigOut.timeScale;
  const simDt = dt * timeScale;
  let pose = player.pose;
  let velX = 0;
  let velZ = 0;
  let drive: DriveInput | null = null;

  if (playing) {
    drive = inputOverride ?? input.state;
    pose = player.update(simDt, drive, race.controlsLocked);
    velX = player.state.vx;
    velZ = player.state.vz;

    raceFrame.s = player.sample.s;
    raceFrame.lateral = player.sample.lateral;
    raceFrame.kind = player.sample.kind;
    raceFrame.speed = pose.speed;
    raceFrame.drifting = player.state.drifting;
    raceFrame.slip = pose.slip;
    raceFrame.airborne = player.state.airborne;
    raceFrame.landedSloppy = player.events.landing === 'sloppy';
    raceFrame.spun = Math.abs(player.state.slip) > HANDLING.spinAngle;
    raceFrame.hit = player.events.hit?.kind === 'solid';
    // The grid gate holds the whole race at zero until the player presses gas: the car is
    // already locked on the line, so only the clock, the countdown and its blips wait.
    const waiting = race.phase === 'countdown' && !gridHold.update(drive.throttle);
    gridWaiting = waiting;
    const wasRacing = race.phase === 'racing';
    race.update(waiting ? 0 : simDt, raceFrame);
    // Stamped on the frame the flag falls: the card ignores taps until it arms.
    if (race.phase === 'finished') {
      if (finishedAt === null) finishedAt = performance.now();
    } else {
      finishedAt = null;
    }
    // Sampling on the finishing frame too: the tape ends exactly at the line.
    if (wasRacing) {
      ghost.recorder.sample(
        race.time,
        pose.position.x,
        pose.position.y,
        pose.position.z,
        pose.heading,
        pose.bodyYaw,
      );
    }
    updateGhostLifecycle(race);
    // A rally stage banks its time the moment the flag falls; `running` keeps it one-shot.
    if (rally !== null && rally.running && race.phase === 'finished') {
      rallyStageNumber = rally.current + 1;
      rally.finishStage(race.time, race.valid);
      // Kept beside the rally: `Rally` owns the times, the final card needs the medals.
      rallyStageMedals[rallyStageNumber - 1] = race.medal;
    }
    if (race.phase === 'racing' && titleFadeLeft > 0) {
      titleFadeLeft -= dt;
      if (titleFadeLeft <= 0) setTitleVisible(false);
    }

    if (race.resetRequested) resetToTrack();
    // Silent while the grid gate holds: the countdown has not started, so the first blip
    // waits for the press instead of firing on a page the player has not touched.
    if (!waiting) updateRaceAudio(race);
    updateRaceChrome(race);
    updateHints(dt, drive);
    // Pace notes: distance to the next entry at the current speed, one caption per bend
    // per lap. A restart (countdown) clears the notes already called.
    if (race.phase !== pacePhase) {
      pacePhase = race.phase;
      if (race.phase !== 'racing') resetPaceCaption(session.pace);
    }
    if (race.phase === 'racing') {
      updatePaceCaption(
        session.pace,
        session.notes,
        world.track.length,
        player.sample.s,
        pose.speed,
        simDt,
      );
      if (session.pace.index !== paceIndex) {
        paceIndex = session.pace.index;
        paceText = paceIndex >= 0 ? paceNoteText(session.notes[paceIndex]!) : '';
      }
      paceView.text = paceText;
      paceView.age = paceIndex >= 0 ? PACE_HOLD_SECONDS - session.pace.hold : 0;
    } else if (paceView.text !== '') {
      paceIndex = -1;
      paceText = '';
      paceView.text = '';
    }
  } else {
    pose = pilot.update(simDt);
    velX = Math.sin(pose.heading) * pose.speed;
    velZ = Math.cos(pose.heading) * pose.speed;
  }

  updateGhostCar(playing);

  rig.apply(pose);
  // Overlay travel direction: speed lines, exhaust spawn and the contact spot all read
  // "behind the car" from this, so it must track the heading every frame.
  forward.set(Math.sin(pose.heading), 0, Math.cos(pose.heading));
  fx.update(pose, rig, simDt);
  audioState.speed = pose.speed;
  audioState.throttle = drive ? drive.throttle : 1;
  audioState.slip = pose.slip;
  audioState.airborne = pose.airborne;
  audioState.boost = playing ? player.state.boost : 0;
  audio.update(dt, audioState);

  let aheadX = pose.position.x;
  let aheadZ = pose.position.z;
  if (playing) {
    const aim = session.world.track.sampleInto(
      session.player.sample.s + pose.speed * LOOKAHEAD_SECONDS,
      aheadSample,
    );
    aheadX = aim.pos.x;
    aheadZ = aim.pos.z;
  }

  rigOut = cameraRig.update(
    dt,
    pose.position.x,
    pose.position.y,
    pose.position.z,
    velX,
    velZ,
    pose.speed,
    aheadX,
    aheadZ,
  );
  rigZoom = rigOut.zoomScale;
  applyViewShort();

  // The rig owns the lead and its damping; follow() only snaps it to the pixel grid.
  lead.set(
    rigOut.x - pose.position.x,
    rigOut.y - pose.position.y,
    rigOut.z - pose.position.z,
  );
  iso.snapToTarget();
  iso.follow(pose.position, lead, dt, pipeline.height);

  // Hit-stop shake: cel pixels expressed as a world offset after the pixel-grid snap, so
  // it reads as the camera being hit rather than the Ben-Day screens sliding.
  if (rigOut.shakeX !== 0 || rigOut.shakeY !== 0) {
    const metres = iso.viewHeight / pipeline.height;
    const cam = iso.camera;
    shakeRight.setFromMatrixColumn(cam.matrixWorld, 0);
    cam.position
      .addScaledVector(shakeRight, rigOut.shakeX * metres)
      .addScaledVector(iso.up, rigOut.shakeY * metres);
    cam.updateMatrixWorld();
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
  }

  pipeline.setScroll(iso.screenOffset.x, iso.screenOffset.y);
  world.updateSun(pose.position);
  minimap.update(pose.position.x, pose.position.z);

  const cam = iso.camera;
  subject.copy(pose.position).setY(pose.position.y + 0.8);
  view.copy(subject).applyMatrix4(cam.matrixWorldInverse);
  occlusionUniforms.uOccDepth.value = -view.z;
  subject.project(cam);
  occlusionUniforms.uOccCenter.value.set(
    (subject.x * 0.5 + 0.5) * pipeline.width,
    (subject.y * 0.5 + 0.5) * pipeline.height,
  );
  occlusionUniforms.uOccRadius.value = (2.9 * pipeline.height) / iso.viewHeight;
  const occTarget = occlusionOn ? 1 : 0;
  const occStrength = occlusionUniforms.uOccStrength;
  occStrength.value += (occTarget - occStrength.value) * (1 - Math.exp(-dt * 20));

  // Printed contact shadow: project the ground point under the car so a jump separates
  // the ink spot from the body exactly like a hand-lettered height cue. The spot is
  // oriented to the heading and depth-tested against that ground point.
  const groundY = world.surfaceHeightAt(pose.position.x, pose.position.z);
  blobPoint.set(pose.position.x, groundY + 0.05, pose.position.z);
  blobView.copy(blobPoint).applyMatrix4(cam.matrixWorldInverse);
  const blobDepth = -blobView.z;
  blobPoint.project(cam);
  const blobX = (blobPoint.x * 0.5 + 0.5) * pipeline.width;
  const blobY = (blobPoint.y * 0.5 + 0.5) * pipeline.height;
  blobAhead
    .set(pose.position.x, groundY + 0.05, pose.position.z)
    .addScaledVector(forward, 1)
    .project(cam);
  const blobAngle = Math.atan2(
    (blobAhead.y * 0.5 + 0.5) * pipeline.height - blobY,
    (blobAhead.x * 0.5 + 0.5) * pipeline.width - blobX,
  );
  const air = Math.max(0, pose.position.y - groundY);
  const blobFade = shadowsOn ? 0 : Math.max(0, 1 - air / 7);
  pipeline.setBlob(blobX, blobY, blobFade, blobDepth, blobAngle);

  fxAhead
    .copy(pose.position)
    .setY(pose.position.y + 1.4)
    .addScaledVector(forward, 8)
    .project(cam);
  // The exhaust is the rear bumper, in world metres: the overlay re-projects each puff's
  // anchor every frame, so a trail stays pinned to the road instead of stacking on the car.
  fxExhaust
    .copy(pose.position)
    .setY(pose.position.y + 0.4)
    .addScaledVector(forward, -2);
  const speedFrac = pose.speed / TOP_SPEED;
  const boost = playing ? player.state.boost : 0;
  overlay.update(
    dt,
    subject.x,
    subject.y,
    fxAhead.x,
    fxAhead.y,
    fxExhaust.x,
    fxExhaust.y,
    fxExhaust.z,
    boost > BOOST_LINE_MIN ? speedFrac + BOOST_LINE_GAIN * boost : speedFrac,
  );

  // A prop hit letters at the prop itself: project its body, then `juice` pushes the word
  // off the hero's silhouette. The ground is the car's own (the prop is beside it).
  const hit = playing ? player.events.hit : null;
  let hitX = 0;
  let hitY = 0;
  if (hit) {
    hitPoint.set(hit.x, pose.position.y + 1.2, hit.z).project(cam);
    hitX = hitPoint.x;
    hitY = hitPoint.y;
  }
  juiceFrame.dt = dt;
  juiceFrame.pose = pose;
  juiceFrame.events = playing ? player.events : null;
  juiceFrame.drifting = playing && player.state.drifting;
  juiceFrame.boost = boost;
  juiceFrame.boostTarget = playing ? player.state.boostTarget : 0;
  juiceFrame.speedFrac = speedFrac;
  juiceFrame.carX = subject.x;
  juiceFrame.carY = subject.y;
  juiceFrame.hitX = hitX;
  juiceFrame.hitY = hitY;
  juiceFrame.cssW = viewCssW;
  juiceFrame.cssH = viewCssH;
  juice.update(juiceFrame);
}

function render(): void {
  renderer.info.reset();
  perf.beginGpu();
  pipeline.render(session.world.scene, iso.camera);
  perf.endGpu();
}

let resizePending = true;

/**
 * Coalesces the burst of resize events iOS fires while its URL bar collapses; the
 * frame loop applies at most one real resize per animation frame.
 */
function requestResize(): void {
  resizePending = true;
}

function applyResize(): void {
  resizePending = false;
  const vv = window.visualViewport;
  const w = vv?.width ?? window.innerWidth;
  const h = vv?.height ?? window.innerHeight;
  // Pass the real DPR: the render cost is fixed by the ~270 px target, and clamping it
  // would make the device-pixel upscale non-integer on 3x+ phones.
  pipeline.resize(w, h, window.devicePixelRatio || 1);
  applyViewShort();
  feedRigView();
  const dpr = window.devicePixelRatio || 1;
  const cssW = (pipeline.width * pipeline.scale) / dpr;
  const cssH = (pipeline.height * pipeline.scale) / dpr;
  viewCssW = cssW;
  viewCssH = cssH;
  overlay.resize(cssW, cssH, dpr);
  // A resize clears the overlay canvas and `update` only runs inside `step()`, so a paused
  // game would lose the timer and the STAGE tab until it unpauses.
  if (paused) overlay.redraw();
  minimap.resize();
}

const hud = createHud(hudRoot, {
  maps: (Object.keys(biomes) as MapId[]).map((id) => ({ id, name: biomes[id].name })),
  currentMap: () => session?.id ?? 'forest',
  onMap: (id) => {
    // Choosing a single map leaves the rally; only the RALLY tab runs a stage order.
    rally = null;
    switchMap(id);
    // switchMap returns early when the tab is already the live map.
    hud.refresh();
  },
  onRally: () => startRally(),
  isRally: () => rally !== null,
  onFullscreen: fullscreenAvailable() ? () => void toggleFullscreen() : undefined,
  onBench: () => void runBench(),
  sound: { get: () => soundOn, set: setSound },
  toggles: [
    { label: 'Shadows', get: () => shadowsOn, set: setShadows },
    { label: 'Occlusion', get: () => occlusionOn, set: (v) => (occlusionOn = v) },
    { label: 'Ink', get: () => pipeline.settings.ink, set: (v) => (pipeline.settings.ink = v) },
    { label: 'Screens', get: () => pipeline.settings.dots, set: (v) => (pipeline.settings.dots = v) },
    { label: 'Hatch', get: () => pipeline.settings.hatch, set: (v) => (pipeline.settings.hatch = v) },
    {
      label: 'Registration',
      get: () => pipeline.settings.registration,
      set: (v) => (pipeline.settings.registration = v),
    },
    { label: 'Pause', get: () => paused, set: (v) => (paused = v) },
  ],
  cycles: [
    {
      label: 'Px',
      values: [200, 270, 360],
      get: () => pipeline.settings.targetShort,
      set: (v) => {
        pipeline.settings.targetShort = v;
        requestResize();
      },
    },
    {
      label: 'Dots',
      values: [DOT_PITCH.fine, DOT_PITCH.medium, DOT_PITCH.coarse],
      get: () => pipeline.settings.dotPitch,
      set: (v) => pipeline.setDotPitch(v),
      // The preset is a request; a print cap can floor the cell, so show what prints.
      format: (v) =>
        `${(Object.keys(DOT_PITCH) as (keyof typeof DOT_PITCH)[]).find((k) => DOT_PITCH[k] === v) ?? v} ` +
        `${(pipeline.pitchDevice / (window.devicePixelRatio || 1)).toFixed(1)}px`,
    },
    {
      label: 'Print',
      values: [0, 1, 2, 3],
      get: () => userPrintCap,
      set: (v) => {
        userPrintCap = v;
        pipeline.setMaxPrintScale(effectivePrintCap());
      },
      format: (v) => (v === 0 ? `auto ×${pipeline.printScale}` : `≤×${v} (×${pipeline.printScale})`),
    },
    {
      label: 'Zoom',
      values: [24, 30, 38],
      get: () => baseViewShort,
      set: (v) => {
        baseViewShort = v;
        applyViewShort();
        feedRigView();
      },
    },
  ],
});

const minimap = createMinimap(hudRoot);

function updateStats(): void {
  const info = renderer.info.render;
  const cadence =
    perf.cadence === 'capped'
      ? `vsync-capped @${perf.cadenceHz ?? '?'}Hz`
      : perf.cadence === 'half'
        ? `half-rate (frames dropped) on ${perf.cadenceHz ?? '?'}Hz`
        : 'uncapped';
  const cpuHeadroom = perf.cpuMs > 0 ? Math.round(1000 / perf.cpuMs) : 0;
  hud.setStats(
    `<b>${perf.fps.toFixed(0)}</b> fps  ${cadence} · ${perf.presentMs.toFixed(1)} ms/frame\n` +
      `cpu <b>${perf.cpuMs.toFixed(2)}</b> ms  →  ${cpuHeadroom} fps headroom\n` +
      `gpu ${perf.gpuSupported ? `${perf.gpuMs.toFixed(2)} ms` : 'n/a (no timer query)'}\n` +
      `jank ${(perf.jank * 100).toFixed(0)}%  ${info.calls} draws  ${(info.triangles / 1000).toFixed(0)}k tris\n` +
      `${pipeline.width}×${pipeline.height} ×${pipeline.scale} · print ×${pipeline.printScale}` +
      ` · dot ${(pipeline.pitchDevice / (window.devicePixelRatio || 1)).toFixed(1)} css px`,
  );
}

let last = performance.now();
function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 1 / 20);
  last = now;
  if (resizePending) applyResize();
  // A bench drives step/render itself.
  if (benchRunning) return;
  const t0 = performance.now();
  if (!paused) step(dt);
  render();
  if (perf.tick(now, performance.now() - t0)) {
    updateStats();
    if (governor && userPrintCap === 0 && !document.hidden) {
      const before = governor.level;
      if (governor.update(perf) !== before) {
        pipeline.setMaxPrintScale(governor.level);
        hud.refresh();
      }
    }
  }
}

interface BenchResult {
  fps: number;
  p95: number;
  calls: number;
  triangles: number;
  size: string;
}

let benchPromise: Promise<BenchResult> | null = null;
let benchRunning = false;

async function benchFrames(frames: number, startS: number): Promise<BenchResult> {
  // Restore the caller's pause state: the bench runs the loop itself, but it should
  // not leave a paused game playing (or resume a paused one) when it finishes.
  const wasPaused = paused;
  paused = true;
  benchRunning = true;
  try {
    session.pilot.reset(startS);
    iso.snapToTarget();
    const gl = renderer.getContext();
    const px = new Uint8Array(4);
    const times: number[] = [];
    await new Promise((r) => setTimeout(r, 50));
    for (let i = 0; i < frames; i++) {
      const t0 = performance.now();
      step(1 / 120);
      render();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      times.push(performance.now() - t0);
      if (i % 30 === 29) await new Promise((r) => setTimeout(r, 0));
    }
    const calls = renderer.info.render.calls;
    const triangles = renderer.info.render.triangles;
    const total = times.reduce((a, b) => a + b, 0);
    const sorted = [...times].sort((a, b) => a - b);
    const result = {
      fps: (frames * 1000) / total,
      p95: sorted[Math.floor(frames * 0.95)]!,
      calls,
      triangles,
      size: `${pipeline.width}×${pipeline.height} cel, ${pipeline.width * pipeline.printScale}×${pipeline.height * pipeline.printScale} print`,
    };
    hud.showModal(
      `Benchmark · ${biomes[session.id].name}\n${frames} frames, uncapped, GPU-synced\n\n` +
        `avg ${result.fps.toFixed(0)} fps   p95 frame ${result.p95.toFixed(2)} ms\n` +
        `${result.size} internal · ${calls} draws · ${(triangles / 1000).toFixed(0)}k tris\n\nTap to close`,
    );
    return result;
  } finally {
    paused = wasPaused;
    benchRunning = false;
  }
}

function runBench(frames = 600, startS = 0): Promise<BenchResult> {
  // A second tap while one run is in flight would interleave two loops over the same
  // pilot/camera state; share the first result instead.
  if (!benchPromise) {
    benchPromise = benchFrames(frames, startS).finally(() => {
      benchPromise = null;
    });
  }
  return benchPromise;
}

window.addEventListener('resize', requestResize);
window.visualViewport?.addEventListener('resize', requestResize);
window.addEventListener('orientationchange', requestResize);
document.addEventListener('visibilitychange', () => {
  last = performance.now();
  // Silence the engine while the tab is hidden; a running AudioContext would otherwise
  // keep the last frame's tone sounding.
  if (document.hidden) audio.suspend();
  else audio.resume();
});
document.addEventListener('contextmenu', (e) => e.preventDefault());

// Browsers only start an AudioContext from user activation: a touch `pointerdown` is not
// enough, and a refused `resume()` must be retried. Keep listening until it is running.
function unlockAudio(): void {
  audio.unlock();
  if (!audio.running) return;
  window.removeEventListener('pointerdown', unlockAudio);
  window.removeEventListener('pointerup', unlockAudio);
  window.removeEventListener('touchend', unlockAudio);
  window.removeEventListener('keydown', unlockAudio);
}
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('pointerup', unlockAudio);
window.addEventListener('touchend', unlockAudio);
window.addEventListener('keydown', unlockAudio);

// A lost context freezes the frame loop instead of throwing every frame; the restore
// path reloads, which is the only reliably clean rebuild for a world of this size.
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  paused = true;
});
canvas.addEventListener('webglcontextrestored', () => location.reload());

// After a finished run, any tap on the track restarts — or walks on to the next rally stage.
canvas.addEventListener('pointerdown', () => {
  if (
    !autopilotMode &&
    session?.race.phase === 'finished' &&
    finishTapArmed(performance.now(), finishedAt)
  ) {
    proceedFromFinish();
  }
});

applyResize();
const initial = new URLSearchParams(location.search).get('map');
// A cold load goes straight into the rally; `?map=` (and the autopilot prototype) stay
// single-map debug paths.
if (initial !== null && Object.hasOwn(biomes, initial)) switchMap(initial as MapId);
else if (autopilotMode) switchMap('forest');
else startRally();
requestAnimationFrame(frame);

Object.assign(window, {
  __rally: {
    runBench,
    switchMap,
    renderer,
    pipeline,
    iso,
    perf,
    overlay,
    audio,
    sfx: (word: SfxWord, strength = 1) => {
      const p = activePose();
      const cam = iso.camera;
      fxAhead.copy(p.position).setY(p.position.y + 1.2).project(cam);
      const carX = fxAhead.x;
      const carY = fxAhead.y;
      forward.set(Math.sin(p.heading), 0, Math.cos(p.heading));
      fxAhead.copy(p.position).setY(p.position.y + 1.4).addScaledVector(forward, 8).project(cam);
      fxExhaust.copy(p.position).setY(p.position.y + 0.4).addScaledVector(forward, -2);
      overlay.force(word, strength, carX, carY + 0.2);
      overlay.update(
        0,
        carX,
        carY,
        fxAhead.x,
        fxAhead.y,
        fxExhaust.x,
        fxExhaust.y,
        fxExhaust.z,
        p.speed / TOP_SPEED,
      );
      render();
    },
    /** Deterministic advance for screenshots: pause, reset to s, then step(1/60). */
    step,
    setPaused: (v: boolean) => (paused = v),
    /** Deterministic screenshots: frame the car immediately after `placeAt`. */
    snapCamera,
    setShadows,
    /** Debug "Print" cap: 0 = automatic, otherwise the most print pixels per cel pixel. */
    setPrintCap: (v: number) => {
      userPrintCap = v;
      pipeline.setMaxPrintScale(effectivePrintCap());
      hud.refresh();
    },
    get session() {
      return session;
    },
    get player() {
      return session.player;
    },
    get race() {
      return session.race;
    },
    /** The live stage-order rally; null in single-map play. */
    get rally() {
      return rally;
    },
    /** Starts (or restarts) a rally on this stage order. */
    startRally,
    /** The live pace-note caption; `text` is '' when nothing is lettered. */
    get paceCaption() {
      return paceView;
    },
    /** The PB recorder/player; `ghostPlayback` is the tape loaded for the live run. */
    get ghost() {
      return ghost;
    },
    get ghostPlayback() {
      return ghostPlayer;
    },
    /** Debug override for the drive input; `null` returns to the real controls. */
    setInput: (v: DriveInput | null) => {
      inputOverride = v
        ? {
            throttle: Math.min(Math.max(v.throttle, 0), 1),
            steer: Math.min(Math.max(v.steer, -1), 1),
            brake: Math.min(Math.max(v.brake, 0), 1),
          }
        : null;
    },
    /**
     * Dev-only acceptance lap: restart on the line, then drive the loaded stage with a
     * lapSim bot through the live player, colliders and auto-resets at a fixed 1/120.
     */
    async autoLap(
      style: LapStyle = 'drifty',
      opts: { human?: boolean; delay?: number; maxSeconds?: number } = {},
    ): Promise<{
      finished: boolean;
      time: number;
      medal: RaceMedal;
      valid: boolean;
      smashes: number;
      deepSeconds: number;
    }> {
      const human = opts.human ?? true;
      const delay = opts.delay ?? (human ? 0.133 : 0);
      const maxSeconds = opts.maxSeconds ?? 300;
      const wasPaused = paused;
      const wasInput = inputOverride;
      const realRace = session.race;
      paused = true;
      try {
        // The dev lap races on a throwaway race with no storage: `race.finish()` then
        // improves only the throwaway, so the player's PB and splits survive untouched.
        const biome = biomes[session.id];
        session.race = createRace(
          {
            trackLength: session.world.track.length,
            parSeconds: biome.parSeconds ?? session.world.track.length / PAR_FALLBACK_SPEED,
          },
          undefined,
        );
        recordsSuppressed = true;
        restartRun();
        // A cold load arms the grid hold; the bot's throttle releases it on its first step.
        gridHold.update(1);
        const { world, player, race } = session;
        const lips = biome.track.controlPoints
          .filter((point) => point.jump)
          .map((point) => world.track.nearest(point.x, point.z).s);
        const bot = createBot(world.track, BOTS[style], lips, human ? delay : null);
        // The same delayed-view ring buffer as lapSim's observer, fed by the live car.
        const views: BotView[] = [];
        const slots = Math.max(0, Math.round(delay / FIXED_DT)) + 1;
        for (let i = 0; i < slots; i++) {
          views.push({ x: 0, z: 0, heading: 0, speed: 0, airborne: false, s: 0, kind: 'road' });
        }
        let head = 0;
        let deepSeconds = 0;
        const maxSteps = Math.ceil(maxSeconds / FIXED_DT);
        for (let i = 0; race.phase !== 'finished' && i < maxSteps; i++) {
          const state = player.state;
          const sample = player.sample;
          const view = views[head]!;
          view.x = state.x;
          view.z = state.z;
          view.heading = state.heading;
          view.speed = Math.hypot(state.vx, state.vz);
          view.airborne = state.airborne;
          view.s = sample.s;
          view.kind = sample.kind;
          head = (head + 1) % slots;
          inputOverride = bot.drive(views[head]!);
          step(FIXED_DT);
          if (race.phase === 'racing' && player.sample.kind === 'deep') deepSeconds += FIXED_DT;
          // Yield now and then so a long lap does not lock the page.
          if (i % 600 === 599) await new Promise((resolve) => setTimeout(resolve, 0));
        }
        let smashes = 0;
        for (const collider of world.colliders.colliders) {
          if (collider.kind === 'smash' && !collider.active) smashes++;
        }
        return {
          finished: race.phase === 'finished',
          time: race.time,
          medal: race.medal,
          valid: race.valid,
          smashes,
          deepSeconds,
        };
      } finally {
        session.race = realRace;
        recordsSuppressed = false;
        inputOverride = wasInput;
        paused = wasPaused;
      }
    },
  },
});
