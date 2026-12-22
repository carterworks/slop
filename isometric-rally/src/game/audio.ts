import { TOP_SPEED } from './cameraRig';

// `HANDLING` is `as const`, so TOP_SPEED is the literal 28; widen it for default params.
const DEFAULT_TOP_SPEED: number = TOP_SPEED;

/** Speed fractions (of top speed) where the gearbox shifts up. */
const GEAR_EDGES = [0.22, 0.46, 0.72, 1] as const;
const IDLE_RPM = 0.35;
const RPM_SPAN = 0.65;

export const MASTER_GAIN = 0.55;

const AIRBORNE_DUCK = 0.68;
const ENGINE_CEILING = 0.2;
const IDLE_PITCH = 42;
const PITCH_SPAN = 148;
const THROTTLE_PITCH = 10;

const BOOST_PITCH = 0.18;
const BOOST_GAIN_DB = 3;
/** Below this the boost is too faint to hear, so it never triggers a whoosh. */
const BOOST_EDGE = 0.05;
const WHOOSH_GAIN = 0.16;
const WHOOSH_ATTACK = 0.012;

const SKID_FLOOR = 0.15;
const SKID_CEILING = 0.13;

const THUMP_REFERENCE = 14;
const THUMP_GAIN = 0.32;
const THUMP_NOISE = 0.18;

const PITCH_TAU = 0.04;
const TONE_TAU = 0.08;
const GAIN_TAU = 0.09;

export interface ThumpParams {
  /** Peak of the pitch-dropping sine. */
  gain: number;
  /** Peak of the filtered noise burst. */
  noise: number;
  /** Sine start frequency, Hz. */
  freq: number;
  /** Sine end frequency, Hz. */
  endFreq: number;
  /** Seconds until the thump has decayed. */
  decay: number;
  /** Low-pass cutoff for the noise burst, Hz. */
  filter: number;
}

export interface WhooshParams {
  /** Peak of the filtered-noise burst. */
  gain: number;
  /** Band-pass start frequency, Hz. */
  freq: number;
  /** Band-pass end frequency, Hz. */
  endFreq: number;
  /** Seconds until the whoosh has decayed. */
  decay: number;
  /** Band-pass resonance. */
  q: number;
}

export interface AudioState {
  /** Metres per second along the car's heading. */
  speed: number;
  /** 0–1 pedal position. */
  throttle: number;
  /** 0–1 signed slip intensity (a drift is loud, grip is silent). */
  slip: number;
  airborne: boolean;
  /** 0–1 drift-exit boost; lifts the engine and fires a whoosh on its rising edge. */
  boost: number;
  topSpeed: number;
}

export interface Audio {
  readonly muted: boolean;
  /** True once the context is actually running, so gesture listeners can be dropped. */
  readonly running: boolean;
  /** Call from a user gesture: builds the graph and resumes the context. Safe to repeat. */
  unlock(): void;
  update(dt: number, state: AudioState): void;
  thump(strength: number): void;
  blip(final: boolean): void;
  setMuted(muted: boolean): void;
  suspend(): void;
  resume(): void;
  dispose(): void;
}

function clamp(value: number, lo: number, hi: number): number {
  if (!(value >= lo)) return lo;
  return value > hi ? hi : value;
}

function usableTopSpeed(topSpeed: number): number {
  return topSpeed > 0 ? topSpeed : DEFAULT_TOP_SPEED;
}

/** Sawtooth rev curve: climbs through each gear, then drops at the shift. */
export function engineRpm(speed: number, topSpeed = DEFAULT_TOP_SPEED): number {
  const top = usableTopSpeed(topSpeed);
  const x = clamp(speed / top, 0, 1);
  let start = 0;
  for (const edge of GEAR_EDGES) {
    if (x <= edge) {
      const rpm = IDLE_RPM + (RPM_SPAN * (x - start)) / (edge - start);
      return clamp(rpm, IDLE_RPM, 1);
    }
    start = edge;
  }
  return 1;
}

export function enginePitch(
  speed: number,
  throttle: number,
  topSpeed = DEFAULT_TOP_SPEED,
  boost = 0,
): number {
  const rpm = engineRpm(speed, topSpeed);
  const base = IDLE_PITCH + PITCH_SPAN * rpm + THROTTLE_PITCH * clamp(throttle, 0, 1);
  return base * (1 + BOOST_PITCH * clamp(boost, 0, 1));
}

export function engineGain(
  speed: number,
  throttle: number,
  topSpeed = DEFAULT_TOP_SPEED,
  boost = 0,
): number {
  const x = clamp(speed / usableTopSpeed(topSpeed), 0, 1);
  const base = clamp(0.045 + 0.1 * x + 0.055 * clamp(throttle, 0, 1), 0, ENGINE_CEILING);
  return base * 10 ** ((BOOST_GAIN_DB * clamp(boost, 0, 1)) / 20);
}

export function engineTone(speed: number, throttle: number, topSpeed = DEFAULT_TOP_SPEED): number {
  const x = clamp(speed / usableTopSpeed(topSpeed), 0, 1);
  return 420 + 1100 * x + 1600 * clamp(throttle, 0, 1);
}

export function skidGain(slip: number): number {
  const gate = (clamp(Math.abs(slip), 0, 1) - SKID_FLOOR) / (1 - SKID_FLOOR);
  if (!(gate > 0)) return 0;
  return SKID_CEILING * gate ** 1.5;
}

export function thumpParams(strength: number): ThumpParams {
  const s = clamp(strength / THUMP_REFERENCE, 0, 1);
  const shaped = Math.sqrt(s);
  return {
    gain: THUMP_GAIN * shaped,
    noise: THUMP_NOISE * shaped,
    freq: 150 - 70 * s,
    endFreq: 45 - 8 * s,
    decay: 0.32 - 0.12 * s,
    filter: 1200 - 700 * s,
  };
}

export function whooshParams(boost: number): WhooshParams {
  const s = clamp(boost, 0, 1);
  return {
    gain: WHOOSH_GAIN * Math.sqrt(s),
    freq: 700 + 500 * s,
    endFreq: 2400 + 1800 * s,
    decay: 0.38 - 0.1 * s,
    q: 1.1,
  };
}

type AudioContextCtor = new () => AudioContext;

function audioContextCtor(): AudioContextCtor | null {
  const scope = globalThis as typeof globalThis & {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

interface Graph {
  ctx: AudioContext;
  master: GainNode;
  oscA: OscillatorNode;
  oscB: OscillatorNode;
  engineFilter: BiquadFilterNode;
  engineGain: GainNode;
  skidGain: GainNode;
  skidSrc: AudioBufferSourceNode;
  noise: AudioBuffer;
}

const swallow = (): void => {};

function noopAudio(): Audio {
  let muted = false;
  return {
    get muted() {
      return muted;
    },
    get running() {
      return false;
    },
    unlock() {},
    update() {},
    thump() {},
    blip() {},
    setMuted(value) {
      muted = value;
    },
    suspend() {},
    resume() {},
    dispose() {},
  };
}

export function createAudio(): Audio {
  const Ctor = audioContextCtor();
  if (!Ctor) return noopAudio();
  const makeContext: AudioContextCtor = Ctor;

  let graph: Graph | null = null;
  let muted = false;
  let disposed = false;
  let lastBoost = 0;

  function build(): void {
    if (graph || disposed) return;
    let ctx: AudioContext;
    try {
      ctx = new makeContext();
    } catch {
      return;
    }

    const master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER_GAIN;
    master.connect(ctx.destination);

    const mix = ctx.createGain();
    mix.gain.value = 0.5;
    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.detune.value = -7;
    const oscB = ctx.createOscillator();
    oscB.type = 'square';
    oscB.detune.value = 7;
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = engineTone(0, 0);
    engineFilter.Q.value = 0.7;
    const engineGainNode = ctx.createGain();
    engineGainNode.gain.value = 0;

    oscA.connect(mix);
    oscB.connect(mix);
    mix.connect(engineFilter);
    engineFilter.connect(engineGainNode);
    engineGainNode.connect(master);
    oscA.start();
    oscB.start();

    const noise = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate)), ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    const skidSrc = ctx.createBufferSource();
    skidSrc.buffer = noise;
    skidSrc.loop = true;
    const skidFilter = ctx.createBiquadFilter();
    skidFilter.type = 'bandpass';
    skidFilter.frequency.value = 1600;
    skidFilter.Q.value = 1.2;
    const skidGainNode = ctx.createGain();
    skidGainNode.gain.value = 0;

    skidSrc.connect(skidFilter);
    skidFilter.connect(skidGainNode);
    skidGainNode.connect(master);
    skidSrc.start();

    graph = {
      ctx,
      master,
      oscA,
      oscB,
      engineFilter,
      engineGain: engineGainNode,
      skidGain: skidGainNode,
      skidSrc,
      noise,
    };
  }

  function unlock(): void {
    if (disposed) return;
    build();
    const g = graph;
    if (!g) return;
    // Safari reports `interrupted` where other engines say `suspended`; both need a gesture.
    const state: string = g.ctx.state;
    if (state === 'suspended' || state === 'interrupted') void g.ctx.resume().catch(swallow);
  }

  function update(_dt: number, state: AudioState): void {
    const g = graph;
    if (!g || disposed || muted || g.ctx.state !== 'running') {
      // A boost that happened while silent should whoosh once it is audible again.
      lastBoost = 0;
      return;
    }

    const boost = clamp(state.boost, 0, 1);
    const rising = boost >= BOOST_EDGE && lastBoost < BOOST_EDGE;
    lastBoost = boost;

    const now = g.ctx.currentTime;
    const top = usableTopSpeed(state.topSpeed);
    const throttle = clamp(state.throttle, 0, 1);
    const pitch = enginePitch(state.speed, throttle, top, boost);

    g.oscA.frequency.setTargetAtTime(pitch, now, PITCH_TAU);
    g.oscB.frequency.setTargetAtTime(pitch, now, PITCH_TAU);
    g.engineFilter.frequency.setTargetAtTime(engineTone(state.speed, throttle, top), now, TONE_TAU);

    const load =
      engineGain(state.speed, throttle, top, boost) * (state.airborne ? AIRBORNE_DUCK : 1);
    g.engineGain.gain.setTargetAtTime(load, now, GAIN_TAU);
    g.skidGain.gain.setTargetAtTime(state.airborne ? 0 : skidGain(state.slip), now, GAIN_TAU);

    if (rising) {
      const p = whooshParams(boost);
      const src = g.ctx.createBufferSource();
      src.buffer = g.noise;
      const filter = g.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = p.q;
      filter.frequency.setValueAtTime(p.freq, now);
      filter.frequency.exponentialRampToValueAtTime(p.endFreq, now + p.decay);
      const env = g.ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.exponentialRampToValueAtTime(p.gain, now + WHOOSH_ATTACK);
      env.gain.exponentialRampToValueAtTime(0.0001, now + p.decay);
      src.connect(filter);
      filter.connect(env);
      env.connect(g.master);
      src.start(now);
      src.stop(now + p.decay + 0.02);
      src.onended = () => {
        src.disconnect();
        filter.disconnect();
        env.disconnect();
      };
    }
  }

  function thump(strength: number): void {
    const g = graph;
    if (!g || disposed || muted || g.ctx.state !== 'running') return;
    const p = thumpParams(strength);
    if (!(p.gain > 0)) return;

    const now = g.ctx.currentTime;
    const osc = g.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(p.freq, now);
    osc.frequency.exponentialRampToValueAtTime(p.endFreq, now + p.decay);
    const env = g.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(p.gain, now + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, now + p.decay);
    osc.connect(env);
    env.connect(g.master);
    osc.start(now);
    osc.stop(now + p.decay + 0.02);
    osc.onended = () => {
      osc.disconnect();
      env.disconnect();
    };

    const noiseDecay = p.decay * 0.6;
    const src = g.ctx.createBufferSource();
    src.buffer = g.noise;
    const filter = g.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(p.filter, now);
    filter.Q.value = 0.7;
    const noiseEnv = g.ctx.createGain();
    noiseEnv.gain.setValueAtTime(0.0001, now);
    noiseEnv.gain.exponentialRampToValueAtTime(p.noise, now + 0.006);
    noiseEnv.gain.exponentialRampToValueAtTime(0.0001, now + noiseDecay);
    src.connect(filter);
    filter.connect(noiseEnv);
    noiseEnv.connect(g.master);
    src.start(now);
    src.stop(now + noiseDecay + 0.02);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      noiseEnv.disconnect();
    };
  }

  function blip(final: boolean): void {
    const g = graph;
    if (!g || disposed || muted || g.ctx.state !== 'running') return;

    const now = g.ctx.currentTime;
    const freq = final ? 784 : 392;
    const peak = final ? 0.14 : 0.09;
    const decay = final ? 0.24 : 0.1;

    const osc = g.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, now);
    const env = g.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(peak, now + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0001, now + decay);
    osc.connect(env);
    env.connect(g.master);
    osc.start(now);
    osc.stop(now + decay + 0.02);
    osc.onended = () => {
      osc.disconnect();
      env.disconnect();
    };
  }

  function setMuted(value: boolean): void {
    muted = value;
    const g = graph;
    if (!g) return;
    g.master.gain.setTargetAtTime(value ? 0 : MASTER_GAIN, g.ctx.currentTime, 0.02);
  }

  function suspend(): void {
    const g = graph;
    if (!g || disposed) return;
    void g.ctx.suspend().catch(swallow);
  }

  function resume(): void {
    const g = graph;
    if (!g || disposed) return;
    // Also covers iOS `interrupted`; only a closed context is beyond help.
    if ((g.ctx.state as string) === 'closed') return;
    void g.ctx.resume().catch(swallow);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    const g = graph;
    graph = null;
    if (!g) return;
    g.oscA.stop();
    g.oscB.stop();
    g.skidSrc.stop();
    g.master.disconnect();
    void g.ctx.close().catch(swallow);
  }

  return {
    get muted() {
      return muted;
    },
    get running() {
      return !disposed && graph !== null && graph.ctx.state === 'running';
    },
    unlock,
    update,
    thump,
    blip,
    setMuted,
    suspend,
    resume,
    dispose,
  };
}
