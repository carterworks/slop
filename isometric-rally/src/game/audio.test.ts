import { afterEach, describe, expect, it, vi } from 'vitest';
import { TOP_SPEED } from './cameraRig';
import {
  MASTER_GAIN,
  createAudio,
  engineGain,
  enginePitch,
  engineRpm,
  engineTone,
  skidGain,
  thumpParams,
  whooshParams,
  type AudioState,
} from './audio';

class FakeParam {
  value = 0;
  targets: number[] = [];
  setTargetAtTime(value: number) {
    this.value = value;
    this.targets.push(value);
  }
  setValueAtTime(value: number) {
    this.value = value;
  }
  exponentialRampToValueAtTime(value: number) {
    this.value = value;
  }
  last(): number | undefined {
    return this.targets[this.targets.length - 1];
  }
}

class FakeNode {
  gains: FakeParam[] = [];
  connected: unknown[] = [];
  connect<T>(dest: T): T {
    this.connected.push(dest);
    return dest;
  }
  disconnect() {
    this.connected = [];
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakeFilter extends FakeNode {
  type = '';
  frequency = new FakeParam();
  Q = new FakeParam();
}

class FakeOscillator extends FakeNode {
  type = 'sine';
  frequency = new FakeParam();
  detune = new FakeParam();
  started = 0;
  stopped = 0;
  onended: (() => void) | null = null;
  start() {
    this.started++;
  }
  stop() {
    this.stopped++;
  }
}

class FakeBufferSource extends FakeNode {
  buffer: unknown = null;
  loop = false;
  started = 0;
  stopped = 0;
  onended: (() => void) | null = null;
  start() {
    this.started++;
  }
  stop() {
    this.stopped++;
  }
}

class FakeAudioContext {
  currentTime = 1;
  state: 'running' | 'suspended' | 'interrupted' | 'closed' = 'running';
  sampleRate = 48000;
  destination = new FakeNode();
  gains: FakeGain[] = [];
  filters: FakeFilter[] = [];
  oscillators: FakeOscillator[] = [];
  sources: FakeBufferSource[] = [];
  buffers = 0;
  resumed = 0;
  suspended = 0;
  closed = 0;

  createGain() {
    const node = new FakeGain();
    this.gains.push(node);
    return node;
  }
  createBiquadFilter() {
    const node = new FakeFilter();
    this.filters.push(node);
    return node;
  }
  createOscillator() {
    const node = new FakeOscillator();
    this.oscillators.push(node);
    return node;
  }
  createBuffer(_channels: number, length: number) {
    this.buffers++;
    const data = new Float32Array(length);
    return { length, getChannelData: () => data };
  }
  createBufferSource() {
    const node = new FakeBufferSource();
    this.sources.push(node);
    return node;
  }
  resume() {
    this.resumed++;
    this.state = 'running';
    return Promise.resolve();
  }
  suspend() {
    this.suspended++;
    this.state = 'suspended';
    return Promise.resolve();
  }
  close() {
    this.closed++;
    this.state = 'closed';
    return Promise.resolve();
  }
}

const made: FakeAudioContext[] = [];

function installAudioContext(
  initial: 'running' | 'suspended' | 'interrupted' = 'running',
  resumeFailures = 0,
): void {
  class Tracked extends FakeAudioContext {
    failures = resumeFailures;
    constructor() {
      super();
      this.state = initial;
      made.push(this);
    }
    override resume(): Promise<void> {
      if (this.failures > 0) {
        this.failures--;
        return Promise.reject(new Error('requires a user gesture'));
      }
      return super.resume();
    }
  }
  vi.stubGlobal('AudioContext', Tracked);
}

function uninstall(): void {
  vi.unstubAllGlobals();
  made.length = 0;
}

function fake(): FakeAudioContext {
  const ctx = made[0];
  if (!ctx) throw new Error('no fake context');
  return ctx;
}

const STATE: AudioState = {
  speed: 18,
  throttle: 1,
  slip: 0.6,
  airborne: false,
  boost: 0,
  topSpeed: TOP_SPEED,
};

afterEach(uninstall);

describe('engineRpm', () => {
  it('idles above zero and tops out at the redline', () => {
    expect(engineRpm(0)).toBeGreaterThan(0.2);
    expect(engineRpm(TOP_SPEED)).toBeCloseTo(1);
  });

  it('drops back down at each gear shift (sawtooth)', () => {
    const shift = 0.22 * TOP_SPEED;
    expect(engineRpm(shift - 0.02)).toBeGreaterThan(engineRpm(shift + 0.02));
  });

  it('survives a zero or missing top speed', () => {
    expect(Number.isFinite(engineRpm(10, 0))).toBe(true);
    expect(engineRpm(10, 0)).toBe(engineRpm(10));
  });
});

describe('enginePitch', () => {
  it('rises with speed inside a gear', () => {
    expect(enginePitch(2, 0)).toBeLessThan(enginePitch(5, 0));
  });

  it('brighter throttle lifts the pitch a little', () => {
    expect(enginePitch(10, 1)).toBeGreaterThan(enginePitch(10, 0));
  });

  it('stays in an audible engine range', () => {
    expect(enginePitch(0, 0)).toBeGreaterThan(60);
    expect(enginePitch(30, 1)).toBeLessThan(260);
  });

  it('rises 18% at full boost and ignores out-of-range boost', () => {
    const flat = enginePitch(18, 1, TOP_SPEED, 0);
    expect(enginePitch(18, 1, TOP_SPEED, 1)).toBeCloseTo(flat * 1.18, 6);
    expect(enginePitch(18, 1, TOP_SPEED, 2)).toBeCloseTo(flat * 1.18, 6);
    expect(enginePitch(18, 1, TOP_SPEED, -1)).toBeCloseTo(flat, 6);
  });
});

describe('engineGain', () => {
  it('is audible at idle and louder under load', () => {
    expect(engineGain(0, 0)).toBeGreaterThan(0);
    expect(engineGain(20, 1)).toBeGreaterThan(engineGain(0, 0));
  });

  it('stays under a quiet ceiling', () => {
    expect(engineGain(TOP_SPEED, 1)).toBeLessThanOrEqual(0.2);
  });

  it('adds 3 dB at full boost, scaled by boost', () => {
    const flat = engineGain(18, 1, TOP_SPEED, 0);
    const boostDb = 20 * Math.log10(engineGain(18, 1, TOP_SPEED, 1) / flat);
    expect(boostDb).toBeCloseTo(3, 6);
    expect(engineGain(18, 1, TOP_SPEED, 0.5)).toBeGreaterThan(flat);
    expect(engineGain(18, 1, TOP_SPEED, 0.5)).toBeLessThan(engineGain(18, 1, TOP_SPEED, 1));
    expect(engineGain(18, 1, TOP_SPEED, 2)).toBeCloseTo(engineGain(18, 1, TOP_SPEED, 1), 6);
  });
});

describe('engineTone', () => {
  it('opens the low-pass with speed and throttle', () => {
    expect(engineTone(20, 1)).toBeGreaterThan(engineTone(0, 0));
    expect(engineTone(10, 1)).toBeGreaterThan(engineTone(10, 0));
  });
});

describe('skidGain', () => {
  it('is silent below the slip threshold', () => {
    expect(skidGain(0)).toBe(0);
    expect(skidGain(0.1)).toBe(0);
  });

  it('rises with slip and ignores the sign', () => {
    expect(skidGain(0.5)).toBeGreaterThan(0);
    expect(skidGain(1)).toBeGreaterThan(skidGain(0.5));
    expect(skidGain(-0.5)).toBe(skidGain(0.5));
  });

  it('stays well under the engine level', () => {
    expect(skidGain(1)).toBeLessThan(0.15);
  });
});

describe('thumpParams', () => {
  it('is silent for a non-impact', () => {
    expect(thumpParams(0).gain).toBe(0);
    expect(thumpParams(-3).gain).toBe(0);
  });

  it('gets louder with impact strength, up to a cap', () => {
    expect(thumpParams(4).gain).toBeGreaterThan(0);
    expect(thumpParams(10).gain).toBeGreaterThan(thumpParams(4).gain);
    expect(thumpParams(100).gain).toBeLessThanOrEqual(0.35);
  });

  it('drops a short sine from a high pitch to a low one', () => {
    const p = thumpParams(10);
    expect(p.endFreq).toBeLessThan(p.freq);
    expect(p.freq).toBeLessThan(200);
    expect(p.decay).toBeGreaterThan(0.1);
    expect(p.decay).toBeLessThan(0.5);
  });

  it('adds a noise burst scaled with strength', () => {
    expect(thumpParams(10).noise).toBeGreaterThan(thumpParams(4).noise);
    expect(thumpParams(10).noise).toBeLessThan(0.25);
  });
});

describe('whooshParams', () => {
  it('is silent for a flat boost', () => {
    expect(whooshParams(0).gain).toBe(0);
    expect(whooshParams(-1).gain).toBe(0);
  });

  it('gets louder with boost, up to a short cap', () => {
    expect(whooshParams(0.4).gain).toBeGreaterThan(0);
    expect(whooshParams(1).gain).toBeGreaterThan(whooshParams(0.4).gain);
    expect(whooshParams(1).gain).toBeLessThan(0.2);
    expect(whooshParams(1).decay).toBeGreaterThan(0.15);
    expect(whooshParams(1).decay).toBeLessThan(0.5);
  });

  it('sweeps a band-passed noise burst upward', () => {
    const p = whooshParams(1);
    expect(p.endFreq).toBeGreaterThan(p.freq);
    expect(p.q).toBeGreaterThan(0);
  });
});

describe('createAudio', () => {
  it('is a safe no-op without AudioContext', () => {
    const audio = createAudio();
    expect(() => {
      audio.unlock();
      audio.update(1 / 60, STATE);
      audio.thump(8);
      audio.blip(true);
      audio.suspend();
      audio.resume();
      audio.dispose();
    }).not.toThrow();
    expect(audio.muted).toBe(false);
    audio.setMuted(true);
    expect(audio.muted).toBe(true);
  });

  it('survives an AudioContext that refuses to construct', () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          throw new Error('blocked');
        }
      },
    );
    const audio = createAudio();
    expect(() => audio.unlock()).not.toThrow();
    expect(() => audio.update(1 / 60, STATE)).not.toThrow();
  });

  it('builds the graph once on the first unlock', () => {
    installAudioContext();
    const audio = createAudio();
    audio.update(1 / 60, STATE);
    expect(made).toHaveLength(0);

    audio.unlock();
    audio.unlock();
    const ctx = fake();
    expect(ctx.oscillators).toHaveLength(2);
    expect(ctx.sources).toHaveLength(1);

    const types = ctx.oscillators.map((o) => o.type);
    expect(types).toContain('sawtooth');
    expect(types).toContain('square');
    const detunes = ctx.oscillators.map((o) => o.detune.value);
    expect(detunes[0]).not.toBe(detunes[1]);
    expect(ctx.filters.some((f) => f.type === 'lowpass')).toBe(true);
    expect(ctx.filters.some((f) => f.type === 'bandpass')).toBe(true);
  });

  it('resumes a context created suspended', () => {
    installAudioContext('suspended');
    const audio = createAudio();
    audio.unlock();
    expect(fake().resumed).toBe(1);
  });

  it('reports running only once the context is actually running', () => {
    installAudioContext('suspended');
    const audio = createAudio();
    expect(audio.running).toBe(false);
    audio.unlock();
    expect(audio.running).toBe(true);
  });

  it('retries a refused resume on the next gesture', () => {
    installAudioContext('suspended', 1);
    const audio = createAudio();
    audio.unlock();
    expect(audio.running).toBe(false);
    audio.unlock();
    expect(fake().resumed).toBe(1);
    expect(audio.running).toBe(true);
  });

  it('resumes a context the platform interrupted', () => {
    installAudioContext('interrupted');
    const audio = createAudio();
    audio.unlock();
    expect(fake().resumed).toBe(1);
    expect(audio.running).toBe(true);
  });

  it('resumes an interrupted context on resume()', () => {
    installAudioContext('suspended');
    const audio = createAudio();
    audio.unlock();
    const ctx = fake();
    ctx.state = 'interrupted';
    audio.resume();
    expect(ctx.resumed).toBe(2);
  });

  it('updates engine and skid without allocating nodes', () => {
    installAudioContext();
    const audio = createAudio();
    audio.unlock();
    const ctx = fake();
    const before = ctx.oscillators.length + ctx.sources.length;
    for (let i = 0; i < 120; i++) audio.update(1 / 60, STATE);

    expect(ctx.oscillators.length + ctx.sources.length).toBe(before);
    const targets = ctx.gains.flatMap((g) => g.gain.targets);
    expect(targets).toContainEqual(expect.closeTo(engineGain(18, 1), 6));
    expect(targets).toContainEqual(expect.closeTo(skidGain(0.6), 6));
  });

  it('keeps the master under the quiet ceiling', () => {
    installAudioContext();
    const audio = createAudio();
    audio.unlock();
    const ctx = fake();
    expect(ctx.gains[0]!.gain.value).toBeGreaterThan(0);
    expect(ctx.gains[0]!.gain.value).toBeLessThanOrEqual(MASTER_GAIN);
    expect(MASTER_GAIN).toBeLessThanOrEqual(0.6);
  });

  it('ducks the engine and cuts the skid while airborne', () => {
    installAudioContext();
    const audio = createAudio();
    audio.unlock();
    audio.update(1 / 60, { ...STATE, airborne: true });
    const ctx = fake();
    const targets = ctx.gains.flatMap((g) => g.gain.targets);
    expect(targets).toContainEqual(expect.closeTo(engineGain(18, 1) * 0.68, 6));
    expect(targets).toContain(0);
  });

  it('raises the engine pitch and gain with boost', () => {
    installAudioContext();
    const audio = createAudio();
    audio.unlock();
    audio.update(1 / 60, { ...STATE, boost: 1 });
    const ctx = fake();
    const [oscA] = ctx.oscillators;
    expect(oscA!.frequency.last()).toBeCloseTo(enginePitch(18, 1, TOP_SPEED, 1), 6);
    const targets = ctx.gains.flatMap((g) => g.gain.targets);
    expect(targets).toContainEqual(expect.closeTo(engineGain(18, 1, TOP_SPEED, 1), 6));
  });

  it('whooshes once per rising boost edge', () => {
    installAudioContext();
    const audio = createAudio();
    audio.unlock();
    const ctx = fake();
    const base = ctx.sources.length;
    const boosted = { ...STATE, boost: 1 };

    for (let i = 0; i < 5; i++) audio.update(1 / 60, boosted);
    expect(ctx.sources.length).toBe(base + 1);
    expect(ctx.sources.at(-1)!.stopped).toBe(1);

    audio.update(1 / 60, { ...STATE, boost: 0 });
    expect(ctx.sources.length).toBe(base + 1);

    audio.update(1 / 60, boosted);
    expect(ctx.sources.length).toBe(base + 2);
  });

  it('does not whoosh while muted or suspended', () => {
    installAudioContext();
    const audio = createAudio();
    audio.unlock();
    const ctx = fake();
    const base = ctx.sources.length;
    audio.setMuted(true);
    audio.update(1 / 60, { ...STATE, boost: 1 });
    expect(ctx.sources.length).toBe(base);
    audio.setMuted(false);
    audio.update(1 / 60, { ...STATE, boost: 1 });
    expect(ctx.sources.length).toBe(base + 1);
  });

  it('mutes through the master without stopping the clock', () => {
    installAudioContext();
    const audio = createAudio();
    audio.unlock();
    const master = fake().gains[0]!.gain;
    audio.setMuted(true);
    expect(audio.muted).toBe(true);
    expect(master.last()).toBe(0);
    audio.setMuted(false);
    expect(audio.muted).toBe(false);
    expect(master.last()).toBe(MASTER_GAIN);
  });

  it('suspends and resumes the context', () => {
    installAudioContext();
    const audio = createAudio();
    audio.unlock();
    audio.suspend();
    expect(fake().suspended).toBe(1);
    audio.resume();
    expect(fake().resumed).toBe(1);
  });

  it('plays one-shot thumps and blips from short-lived nodes', () => {
    installAudioContext();
    const audio = createAudio();
    audio.unlock();
    const ctx = fake();
    const oscs = ctx.oscillators.length;
    const sources = ctx.sources.length;

    audio.thump(10);
    expect(ctx.oscillators.length).toBe(oscs + 1);
    expect(ctx.sources.length).toBe(sources + 1);
    expect(ctx.oscillators.at(-1)!.frequency.value).toBeLessThan(200);
    expect(ctx.oscillators.at(-1)!.stopped).toBe(1);
    expect(ctx.sources.at(-1)!.stopped).toBe(1);

    audio.blip(false);
    audio.blip(true);
    expect(ctx.oscillators.length).toBe(oscs + 3);
    const [low, high] = ctx.oscillators.slice(-2).map((o) => o.frequency.value);
    expect(high!).toBeGreaterThan(low!);

    audio.thump(0);
    expect(ctx.oscillators.length).toBe(oscs + 3);
  });

  it('stays silent while muted', () => {
    installAudioContext();
    const audio = createAudio();
    audio.unlock();
    audio.setMuted(true);
    const ctx = fake();
    const oscs = ctx.oscillators.length;
    audio.blip(false);
    audio.thump(10);
    expect(ctx.oscillators.length).toBe(oscs);
  });

  it('closes the context on dispose and ignores later calls', () => {
    installAudioContext();
    const audio = createAudio();
    audio.unlock();
    audio.dispose();
    const ctx = fake();
    expect(ctx.closed).toBe(1);
    expect(() => {
      audio.update(1 / 60, STATE);
      audio.thump(10);
      audio.unlock();
    }).not.toThrow();
    expect(ctx.gains.length).toBe(4);
  });
});
