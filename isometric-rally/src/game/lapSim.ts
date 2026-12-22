import { Vector3 } from 'three';
import type { Biome, Track, TrackSample } from '../core/types';
import { createTrack } from '../track/track';
import { createGround, type Ground } from '../track/ground';
import { createTerrainHeightAt } from '../track/terrainMesh';
import { createSurfaceQuery, type SurfaceQuery, type SurfaceSample } from '../car/surface';
import {
  createCarState,
  createStepper,
  FIXED_DT,
  HANDLING,
  type CarState,
  type DriveInput,
  type Stepper,
} from '../car/physics';
import { createVerticalEvents, stepVertical } from '../car/vertical';
import { resetDynamics, slipIntensity } from './player';
import { createRace, type RaceFrame } from './race';
import { biomes } from '../world/biomes';

export type LapStyle = 'clean' | 'drifty' | 'flat';

export interface LapOptions {
  style?: LapStyle;
  maxSeconds?: number;
  laps?: number;
  /** Reaction time, seconds: the bot drives on the car state from this long ago. */
  delay?: number;
  /**
   * Drive like a thumb rather than a script: dead-reckon the delayed view forward by
   * `delay`, rate-limit the wheel to 4 /s, clamp steer to 0.85 outside a flick and
   * flick to full lock for 0.18 s.
   */
  human?: boolean;
}

export interface LapResult {
  finished: boolean;
  time: number;
  valid: boolean;
  resets: number;
  airtime: number;
  jumps: number;
  hardLandings: number;
  sloppyLandings: number;
  driftSeconds: number;
  driftScore: number;
  offroadSeconds: number;
  minSpeed: number;
  avgSpeed: number;
  maxSpeed: number;
}

const START_OFFSET = 6;
const DEFAULT_MAX_SECONDS = 240;
const RACE_PAR = 1;

interface Course {
  track: Track;
  ground: Ground;
  heightAt: (x: number, z: number) => number;
  /** Arc lengths of the authored kicker lips, in course order. */
  lips: number[];
}

const courses = new Map<Biome['id'], Course>();

function courseFor(id: Biome['id']): Course {
  const cached = courses.get(id);
  if (cached) return cached;
  const biome = biomes[id];
  const track = createTrack(biome.track);
  const ground = createGround(biome.terrain, track);
  const course: Course = {
    track,
    ground,
    heightAt: createTerrainHeightAt(ground, track),
    lips: biome.track.controlPoints
      .filter((point) => point.jump)
      .map((point) => track.nearest(point.x, point.z).s),
  };
  courses.set(id, course);
  return course;
}

function makeSample(): TrackSample {
  return {
    s: 0,
    pos: new Vector3(),
    tangent: new Vector3(),
    right: new Vector3(),
    width: 0,
    curvature: 0,
  };
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const wrapS = (s: number, length: number) => {
  const x = s % length;
  return x < 0 ? x + length : x;
};

export interface BotConfig {
  /**
   * Corner-entry speed plan; `null` holds full throttle and never brakes, whatever
   * the corner.
   */
  plan: {
    /** Lateral acceleration the speed plan trusts, m/s². */
    latAccel: number;
    /** Fraction of the road top speed the bot aims for on straights. */
    topFactor: number;
    /** Deceleration assumed when planning a corner entry, m/s². */
    brakeDecel: number;
  } | null;
  lookBase: number;
  lookPerSpeed: number;
  flick: boolean;
  /** Flick and lift into every kicker lip, so the flight lands sideways. */
  slideJumps: boolean;
  /** Hard steering lock; without it a saturated pure-pursuit line flicks into a drift. */
  steerClamp?: number;
  /** Fastest the wheel may move, units/s: must stay under flickDelta / flickDeltaSeconds. */
  steerRate?: number;
}

export const BOTS: Record<LapStyle, BotConfig> = {
  clean: {
    // A tidy driver brakes for the corner and uses the whole top speed on the straights.
    // Its 14 m/s² plan sits just above HANDLING.maxLatAccel (13), so even this line is
    // grip-limited at speed rather than steering out of every bend it planned for.
    plan: { latAccel: 14, topFactor: 1, brakeDecel: 12 },
    lookBase: 6,
    lookPerSpeed: 0.5,
    flick: false,
    slideJumps: false,
  },
  drifty: {
    // A drift carries more lateral load than a grip-limited tidy line, so it corners later.
    plan: { latAccel: 19.5, topFactor: 1, brakeDecel: 10 },
    lookBase: 4.5,
    lookPerSpeed: 0.38,
    flick: true,
    slideJumps: true,
  },
  flat: {
    plan: null,
    lookBase: 6,
    lookPerSpeed: 0.5,
    flick: false,
    slideJumps: false,
    // Pure grip at full throttle: stay under HANDLING.flickLock (0.9) and move the
    // wheel slower than flickDelta / flickDeltaSeconds (5/s), so it never flicks.
    steerClamp: 0.8,
    steerRate: 3.5,
  },
};

const FLICK_TIME = 0.16;
const FLICK_STEER = 0.55;
const FLICK_TRIGGER = 1 / 55;
const FLICK_REARM = 1 / 150;

/** Human-like controller: a thumb on a stick, not a servo. */
const HUMAN_FLICK_TIME = 0.18;
/** Full lock during a flick; the steady bend is clamp-limited to 0.85. */
const HUMAN_FLICK_STEER = 1;
const HUMAN_STEER_CLAMP = 0.85;
/** Wheel travel a thumb can manage, units/s. */
const HUMAN_STEER_RATE = 4;
/**
 * Metres ahead in the dead-reckoned view to judge the bend for a flick. At 25 m/s a
 * 133 ms delay already carries the view 3.3 m forward, so this is the scripted bot's
 * 14 m measured from the car the thumb can actually see.
 */
const HUMAN_FLICK_AHEAD = 10;

/** Metres before a kicker lip to start the slide, and to cut the throttle. */
const SLIDE_DISTANCE = 11;
const SLIDE_LIFT_DISTANCE = 5;
/** Seconds a slide stays armed; also gates the air steering through the flight. */
const SLIDE_LOCKOUT = 2.5;

/** What a bot is allowed to see: the car and track state at its reaction instant. */
export interface BotView {
  x: number;
  z: number;
  heading: number;
  speed: number;
  airborne: boolean;
  s: number;
  kind: SurfaceSample['kind'];
}

export interface Bot {
  drive(view: BotView): DriveInput;
}

/**
 * Ring buffer that hands the bot the state from `delay` seconds ago. Slots are
 * preallocated, so a step never touches the allocator.
 */
function createObserver(
  delaySeconds: number,
): (car: CarState, s: number, kind: SurfaceSample['kind']) => BotView {
  const steps = Math.max(0, Math.round(Math.max(0, delaySeconds) / FIXED_DT));
  const slots: BotView[] = [];
  for (let i = 0; i <= steps; i++) {
    slots.push({ x: 0, z: 0, heading: 0, speed: 0, airborne: false, s: 0, kind: 'road' });
  }
  let head = 0;
  return (car, s, kind) => {
    const slot = slots[head];
    slot.x = car.x;
    slot.z = car.z;
    slot.heading = car.heading;
    slot.speed = Math.hypot(car.vx, car.vz);
    slot.airborne = car.airborne;
    slot.s = s;
    slot.kind = kind;
    head = (head + 1) % slots.length;
    return slots[head];
  };
}

export function createBot(
  track: Track,
  cfg: BotConfig,
  lips: readonly number[],
  /** Dead-reckon seconds for the human-like controller, or `null` for the scripted bot. */
  humanDelay: number | null = null,
): Bot {
  const human = humanDelay !== null;
  const deadReckon = humanDelay ?? 0;
  const input: DriveInput = { throttle: 0, steer: 0, brake: 0 };
  const target = makeSample();
  const scan = makeSample();
  let armed = true;
  let flickTimer = 0;
  let flickSign = 0;
  let slideDistance = 0;
  let slideLock = 0;
  let slideSign = 1;
  let slideAir = false;
  let command = 0;

  function lipAhead(s: number): number {
    let best = Infinity;
    for (const lip of lips) {
      const d = wrapS(lip - s, track.length);
      if (d < best) best = d;
    }
    return best;
  }

  function drive(view: BotView): DriveInput {
    const { heading, speed, airborne, kind } = view;
    let { x, z, s } = view;
    if (deadReckon > 0) {
      // A human aims where the car will be after their reaction, not where it was.
      const reach = speed * deadReckon;
      x += Math.sin(heading) * reach;
      z += Math.cos(heading) * reach;
      s = wrapS(s + reach, track.length);
    }
    const look = cfg.lookBase + cfg.lookPerSpeed * speed;
    if (slideLock > 0) {
      slideLock = Math.max(0, slideLock - FIXED_DT);
      if (slideLock === 0) slideAir = false;
    }

    let steer = 0;
    if (!airborne) {
      const aim = track.sampleInto(s + look, target);
      const dx = aim.pos.x - x;
      const dz = aim.pos.z - z;
      const fx = Math.sin(heading);
      const fz = Math.cos(heading);
      const rx = -Math.cos(heading);
      const rz = Math.sin(heading);
      const along = dx * fx + dz * fz;
      const across = dx * rx + dz * rz;
      const d2 = Math.max(4, along * along + across * across);
      const authority =
        HANDLING.yawRate *
        clamp(speed / HANDLING.lowSpeedYaw, 0, 1) *
        (1 / (1 + Math.max(speed, 0) / HANDLING.yawSpeed));
      const feedForward = (2 * speed * across) / d2;
      steer = authority > 0.05 ? feedForward / authority : Math.sign(across);
      steer = clamp(steer, -1, 1);

      const aheadK = track.sampleInto(s + (human ? HUMAN_FLICK_AHEAD : 14), scan).curvature;
      if (Math.abs(aheadK) < FLICK_REARM) armed = true;
      if (cfg.flick && armed && Math.abs(aheadK) > FLICK_TRIGGER && speed > 12) {
        armed = false;
        flickTimer = human ? HUMAN_FLICK_TIME : FLICK_TIME;
        flickSign = -Math.sign(aheadK);
      }

      // The scripted bot flicks and lifts into every lip so the flight lands sideways.
      // That is a tactic, not a thumb reaction: the human bot flicks for bends only.
      if (cfg.slideJumps && !human && slideLock <= 0 && speed > 12) {
        const lip = lipAhead(s);
        if (lip < SLIDE_DISTANCE) {
          slideDistance = lip;
          slideLock = SLIDE_LOCKOUT;
          slideSign = -Math.sign(aheadK) || 1;
          slideAir = true;
        }
      }
    }

    let throttle = 0;
    let brake = 0;
    /** A deliberate full-lock input: the thumb limits do not apply. */
    let fullLock = false;
    if (airborne) {
      // A held throttle keeps prevThrottle high, so touchdown never reads as a lift.
      throttle = 1;
      // Keep the nose turning through the flight: 0.3× authority is the only yaw left.
      if (slideAir) steer = slideSign;
      fullLock = slideAir;
    } else {
      if (cfg.plan) {
        let plan = HANDLING.topSpeed[kind] * cfg.plan.topFactor;
        plan = Math.min(plan, HANDLING.topSpeed.road * cfg.plan.topFactor);
        for (let d = 4; d <= 90; d += 4) {
          const curvature = Math.abs(track.sampleInto(s + d, scan).curvature);
          if (curvature < 1e-4) continue;
          const corner = Math.sqrt(cfg.plan.latAccel / curvature);
          const approach = Math.sqrt(corner * corner + 2 * cfg.plan.brakeDecel * (d - 4));
          if (approach < plan) plan = approach;
        }
        const err = plan - speed;
        if (err > 0.4) {
          throttle = 1;
        } else if (err < -0.4) {
          brake = clamp(-err * 0.4, 0.2, 1);
        } else {
          throttle = clamp(0.5 + err * 0.5, 0, 1);
        }
      } else {
        throttle = 1;
      }
      if (flickTimer > 0) {
        flickTimer = Math.max(0, flickTimer - FIXED_DT);
        fullLock = true;
        steer = human
          ? flickSign * HUMAN_FLICK_STEER
          : clamp(steer + flickSign * FLICK_STEER, -1, 1);
      }
      if (slideDistance > 0) {
        slideDistance -= speed * FIXED_DT;
        fullLock = true;
        steer = slideSign;
        // Lifting just before the lip halves the grip, so the nose stays out through touchdown.
        if (slideDistance < SLIDE_LIFT_DISTANCE) {
          throttle = 0;
          brake = 0;
        }
      }
    }

    if (human) {
      // A thumb: it cannot cross the wheel faster than 4 /s and seldom holds past 0.85.
      if (!fullLock) {
        steer = clamp(steer, -HUMAN_STEER_CLAMP, HUMAN_STEER_CLAMP);
        const maxStep = HUMAN_STEER_RATE * FIXED_DT;
        steer = clamp(steer, command - maxStep, command + maxStep);
      }
    } else {
      if (cfg.steerClamp !== undefined) steer = clamp(steer, -cfg.steerClamp, cfg.steerClamp);
      if (cfg.steerRate !== undefined) {
        const maxStep = cfg.steerRate * FIXED_DT;
        steer = clamp(steer, command - maxStep, command + maxStep);
      }
    }
    command = steer;

    input.throttle = throttle;
    input.steer = steer;
    input.brake = brake;
    return input;
  }

  return { drive };
}

function respawn(car: CarState, track: Track, surface: SurfaceQuery, surf: SurfaceSample): void {
  const smp = track.sampleInto(surf.s, makeSample());
  car.x = smp.pos.x;
  car.z = smp.pos.z;
  car.heading = Math.atan2(smp.tangent.x, smp.tangent.z);
  car.vx = 0;
  car.vz = 0;
  car.yawRate = 0;
  car.drifting = false;
  car.driftBlend = 0;
  car.slip = 0;
  resetDynamics(car);
  car.airborne = false;
  car.landTimer = 0;
  car.landGripTimer = 0;
  car.flickBlend = 0;
  car.flickTimer = 0;
  car.liftTimer = 0;
  car.prevThrottle = 0;
  surface.sampleInto(car.x, car.z, surf, smp.s);
  car.y = surf.height;
  car.vy = 0;
}

export function simulateLap(biomeId: Biome['id'], opts: LapOptions = {}): LapResult {
  const course = courseFor(biomeId);
  const { track } = course;
  const style = opts.style ?? 'clean';
  const maxSeconds = opts.maxSeconds ?? DEFAULT_MAX_SECONDS;
  const laps = Math.max(1, Math.floor(opts.laps ?? 1));
  const delay = opts.delay ?? 0;
  const human = opts.human === true;

  const surface = createSurfaceQuery(track, course.ground, course.heightAt);
  const surf = newSample();
  const bot = createBot(track, BOTS[style], course.lips, human ? delay : null);
  const observe = createObserver(delay);
  const events = createVerticalEvents();
  const race = createRace({
    trackLength: track.length,
    laps,
    parSeconds: RACE_PAR,
    countdownSeconds: 1.5,
  });

  const startS = wrapS(track.length - START_OFFSET, track.length);
  const start = track.sample(startS);
  surface.sampleInto(start.pos.x, start.pos.z, surf);
  let car = createCarState(start.pos.x, start.pos.z, Math.atan2(start.tangent.x, start.tangent.z));
  car.y = surf.height;
  let stepper: Stepper = createStepper();

  const frame: RaceFrame = {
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

  let resets = 0;
  let airtime = 0;
  let jumps = 0;
  let hardLandings = 0;
  let sloppyLandings = 0;
  let driftSeconds = 0;
  let offroadSeconds = 0;
  let minSpeed = Infinity;
  let maxSpeed = 0;
  let distance = 0;
  let elapsed = 0;

  while (race.phase !== 'finished' && elapsed < maxSeconds) {
    const input = bot.drive(observe(car, surf.s, surf.kind));
    const locked = race.controlsLocked;
    if (locked) {
      input.throttle = 0;
      input.steer = 0;
      input.brake = 0;
    }

    stepper.advance(car, input, surf.kind, FIXED_DT);
    surface.sampleInto(car.x, car.z, surf, surf.s);
    stepVertical(car, surf, FIXED_DT, events);

    const speed = Math.hypot(car.vx, car.vz);
    frame.s = surf.s;
    frame.lateral = surf.lateral;
    frame.kind = surf.kind;
    frame.speed = speed;
    frame.drifting = car.drifting;
    // RaceFrame.slip is the 0..1 sideways fraction the player's pose reports, not radians.
    frame.slip = slipIntensity(car.slip);
    frame.airborne = car.airborne;
    frame.landedSloppy = events.landing === 'sloppy';
    frame.spun = !car.airborne && Math.abs(car.slip) > HANDLING.spinAngle;
    frame.hit = false;
    race.update(FIXED_DT, frame);

    // The update may have ended the race inside this step.
    const racing = race.phase === 'racing';
    if (!locked && racing) {
      elapsed += FIXED_DT;
      distance += speed * FIXED_DT;
      if (speed < minSpeed) minSpeed = speed;
      if (speed > maxSpeed) maxSpeed = speed;
      if (car.airborne) airtime += FIXED_DT;
      if (car.drifting) driftSeconds += FIXED_DT;
      if (surf.kind !== 'road') offroadSeconds += FIXED_DT;
      if (events.launched) jumps++;
      if (events.landed) {
        if (events.hard) hardLandings++;
        if (events.landing === 'sloppy') sloppyLandings++;
      }
    }

    if (race.resetRequested) {
      resets++;
      race.ackReset();
      respawn(car, track, surface, surf);
      stepper = createStepper();
    }
  }
  const finished = race.phase === 'finished';
  return {
    finished,
    time: race.time,
    valid: race.valid,
    resets,
    airtime,
    jumps,
    hardLandings,
    sloppyLandings,
    driftSeconds,
    driftScore: race.driftScore + race.driftPending,
    offroadSeconds,
    minSpeed: Number.isFinite(minSpeed) ? minSpeed : 0,
    avgSpeed: race.time > 0 ? distance / race.time : 0,
    maxSpeed,
  };
}

function newSample(): SurfaceSample {
  return {
    kind: 'road',
    height: 0,
    normalX: 0,
    normalY: 1,
    normalZ: 0,
    s: 0,
    lateral: 0,
    tangentX: 0,
    tangentZ: 1,
    roadSlope: 0,
    roadCurvatureY: 0,
  };
}
