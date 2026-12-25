import { clamp01, smooth } from '../core/math';
import type { Game, GameEvent } from '../game/game';
import type { SpellId } from '../game/spells';

/** Semitones above the root. The moods share most notes, so one can melt into the next. */
const MOODS = {
  day: [0, 2, 4, 7, 9, 11, 14, 16],
  night: [0, 3, 5, 7, 10, 12, 14, 15],
  snow: [0, 2, 6, 7, 9, 11, 14, 18],
  desert: [0, 1, 5, 7, 8, 12, 13, 17],
  flight: [0, 4, 7, 9, 11, 14, 16, 19],
} as const;
type Mood = keyof typeof MOODS;

const ROOT = 146.83;
const hz = (semi: number) => ROOT * 2 ** (semi / 12);

/** Lengths that never line up again within a session, as in Music for Airports. */
const LOOPS: readonly { every: number; first: number; degree: number; octave: number; voice: 'pad' | 'bell' | 'low'; gain: number }[] = [
  { every: 31.4, first: 0.5, degree: 0, octave: -12, voice: 'low', gain: 0.2 },
  { every: 43.7, first: 16, degree: 4, octave: -12, voice: 'low', gain: 0.15 },
  { every: 17.9, first: 2, degree: 2, octave: 0, voice: 'pad', gain: 0.085 },
  { every: 21.3, first: 6, degree: 3, octave: 0, voice: 'pad', gain: 0.075 },
  { every: 25.7, first: 11, degree: 5, octave: 0, voice: 'pad', gain: 0.07 },
  { every: 29.1, first: 19, degree: 6, octave: 0, voice: 'pad', gain: 0.055 },
  { every: 13.3, first: 5, degree: 4, octave: 12, voice: 'bell', gain: 0.05 },
  { every: 19.7, first: 9.5, degree: 7, octave: 12, voice: 'bell', gain: 0.04 },
  { every: 23.9, first: 14, degree: 1, octave: 12, voice: 'bell', gain: 0.042 },
  { every: 37.1, first: 25, degree: 6, octave: 24, voice: 'bell', gain: 0.018 },
];

const PHRASE: Record<SpellId, readonly number[]> = {
  lantern: [12, 16, 19, 23], roots: [0, 4, 7, 12, 16], cap: [7, 12, 19, 24], part: [16, 14, 12, 19, 23], fog: [24, 19, 16, 12, 7],
  kindle: [12, 19, 24], hearth: [0, 7, 12, 16], rain: [23, 19, 16, 14, 11, 7], stones: [-12, -5, 0, 7], lightfoot: [12, 14, 16, 19, 21, 24, 28],
};

export class Sound {
  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private music!: GainNode;
  private world!: GainNode;
  private echo!: ConvolverNode;
  private noise!: AudioBuffer;
  private readonly beds = {} as Record<'wind' | 'air' | 'stream' | 'rain' | 'fire' | 'crickets', { gain: GainNode; filter: BiquadFilterNode }>;
  private readonly next = LOOPS.map((l) => l.first);
  private start = 0;
  private bird = 4;
  private owl = 20;
  private volumes = { music: 0.8, world: 0.8 };

  /** Browsers only allow sound after a click or a key, so this waits for one. */
  wake() {
    if (this.ctx) return void this.ctx.resume();
    const ctx = (this.ctx = new AudioContext());
    this.out = ctx.createGain();
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -14;
    limit.ratio.value = 5;
    this.out.connect(limit).connect(ctx.destination);
    this.music = ctx.createGain();
    this.world = ctx.createGain();
    this.echo = ctx.createConvolver();
    this.echo.buffer = this.hall(6.5);
    const wet = ctx.createGain();
    wet.gain.value = 0.9;
    this.echo.connect(wet).connect(this.out);
    this.music.connect(this.out);
    this.world.connect(this.out);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 5, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < d.length; i++) {
      const w = Math.random() * 2 - 1;
      brown = brown * 0.97 + w * 0.12;
      d[i] = brown * 0.6 + w * 0.35;
    }
    const bed = (name: keyof Sound['beds'], type: BiquadFilterType, f: number, q: number) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      src.playbackRate.value = 0.9 + Math.random() * 0.2;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = f;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(this.world);
      src.start(0, Math.random() * 4);
      this.beds[name] = { gain, filter };
    };
    bed('wind', 'bandpass', 320, 0.7);
    bed('air', 'bandpass', 700, 0.5);
    bed('stream', 'bandpass', 1100, 0.4);
    bed('rain', 'highpass', 2200, 0.2);
    bed('fire', 'lowpass', 420, 0.5);
    bed('crickets', 'bandpass', 4300, 24);
    this.start = ctx.currentTime;
    this.volume(this.volumes.music, this.volumes.world);
  }

  volume(music: number, world: number) {
    this.volumes = { music, world };
    if (!this.ctx) return;
    this.music.gain.setTargetAtTime(music, this.ctx.currentTime, 0.1);
    this.world.gain.setTargetAtTime(world, this.ctx.currentTime, 0.1);
  }

  hush(on: boolean) {
    if (this.ctx) this.out.gain.setTargetAtTime(on ? 0 : 1, this.ctx.currentTime, 0.2);
  }

  private hall(seconds: number) {
    const ctx = this.ctx!;
    const n = Math.floor(ctx.sampleRate * seconds);
    const b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let low = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        // The tail darkens as it fades, as it does among trees and wet stone.
        low += (Math.random() * 2 - 1 - low) * (0.5 * (1 - t) ** 2 + 0.03);
        d[i] = low * (1 - t) ** 3.2 * Math.min(1, i / 900);
      }
    }
    return b;
  }

  private tone(o: { f: number; at: number; attack: number; hold: number; release: number; gain: number; type?: OscillatorType; pan?: number; cut?: number; dry?: number; wet?: number; fm?: [number, number]; to?: AudioNode; slide?: number }) {
    const ctx = this.ctx!;
    const end = o.at + o.attack + o.hold + o.release;
    const osc = ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f, o.at);
    if (o.slide) osc.frequency.exponentialRampToValueAtTime(o.slide, end);
    if (o.fm) {
      const mod = ctx.createOscillator();
      const depth = ctx.createGain();
      mod.frequency.value = o.f * o.fm[0];
      depth.gain.setValueAtTime(o.f * o.fm[1], o.at);
      depth.gain.exponentialRampToValueAtTime(0.01, end);
      mod.connect(depth).connect(osc.frequency);
      mod.start(o.at);
      mod.stop(end);
    }
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, o.at);
    env.gain.linearRampToValueAtTime(o.gain, o.at + o.attack);
    env.gain.setValueAtTime(o.gain, o.at + o.attack + o.hold);
    env.gain.exponentialRampToValueAtTime(0.0001, end);
    const pan = ctx.createStereoPanner();
    pan.pan.value = o.pan ?? 0;
    let head: AudioNode = osc;
    if (o.cut) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = o.cut;
      head = osc.connect(lp);
    }
    head.connect(env).connect(pan);
    const dry = ctx.createGain();
    dry.gain.value = o.dry ?? 0.5;
    pan.connect(dry).connect(o.to ?? this.world);
    const send = ctx.createGain();
    send.gain.value = (o.wet ?? 0.6) * (o.to === this.music ? this.volumes.music : this.volumes.world);
    pan.connect(send).connect(this.echo);
    osc.start(o.at);
    osc.stop(end + 0.05);
    osc.onended = () => { pan.disconnect(); dry.disconnect(); send.disconnect(); };
  }

  /** A breath of filtered noise: footsteps, cloth, water. */
  private hiss(o: { f: number; q?: number; type?: BiquadFilterType; at?: number; attack?: number; length: number; gain: number; to?: number; wet?: number; pan?: number }) {
    const ctx = this.ctx!;
    const at = o.at ?? ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = o.type ?? 'bandpass';
    f.frequency.setValueAtTime(o.f, at);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, at + o.length);
    f.Q.value = o.q ?? 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(o.gain, at + (o.attack ?? 0.008));
    g.gain.exponentialRampToValueAtTime(0.0001, at + o.length);
    const pan = ctx.createStereoPanner();
    pan.pan.value = o.pan ?? 0;
    src.connect(f).connect(g).connect(pan).connect(this.world);
    if (o.wet) {
      const send = ctx.createGain();
      send.gain.value = o.wet * this.volumes.world;
      pan.connect(send).connect(this.echo);
    }
    src.start(at, Math.random() * 4);
    src.stop(at + o.length + 0.05);
  }

  private mood(g: Game): Mood {
    if (g.mode !== 'walk') return 'flight';
    if (g.land.coverAt(g.pos.x, g.pos.z, 1) > 0.5) return 'desert';
    if (g.pos.y > 158) return 'snow';
    return g.hour > 19.6 || g.hour < 5.5 ? 'night' : 'day';
  }

  /** Keeps the loops turning and the air moving. Called every frame. */
  update(g: Game, o: { indoors: boolean; title: boolean }) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const t = now - this.start;
    const scale = MOODS[this.mood(g)];
    LOOPS.forEach((l, i) => {
      if (t < this.next[i]) return;
      this.next[i] = t + l.every * (0.97 + Math.random() * 0.06);
      const semi = scale[l.degree] + l.octave;
      const pan = Math.sin(i * 2.4 + t * 0.05) * 0.55;
      const at = now + 0.02;
      if (l.voice === 'bell') this.tone({ f: hz(semi), at, attack: 0.02, hold: 0, release: 5.5, gain: l.gain, fm: [2.001, 1.1], pan, dry: 0.4, wet: 1, to: this.music });
      else for (const detune of [-0.06, 0.07]) this.tone({ f: hz(semi + detune), at, attack: 4.5, hold: 2.5, release: 9, gain: l.gain, type: 'triangle', cut: l.voice === 'low' ? 380 : 1000, pan: pan + detune * 3, dry: 0.55, wet: 0.8, to: this.music });
    });

    const { land, pos } = g;
    const up = pos.y - land.heightAt(pos.x, pos.z);
    const flying = g.mode !== 'walk';
    const night = smooth(19, 21, g.hour) + (1 - smooth(4.5, 6, g.hour));
    const wood = land.coverAt(pos.x, pos.z, 3);
    const inside = o.indoors ? 0.22 : 1;
    const river = land.riverDistance(pos.x, pos.z);
    const wild = pos.y < 140 && land.coverAt(pos.x, pos.z, 1) < 0.4;
    const fire = g.effects.find((e) => e.kind === 'hearth');
    const flame = o.indoors ? 0.7 : fire ? smooth(12, 1, Math.hypot(fire.at.x - pos.x, fire.at.z - pos.z)) : 0;
    const set = (b: keyof Sound['beds'], gain: number, f?: number) => {
      this.beds[b].gain.gain.setTargetAtTime(gain, now, 0.35);
      if (f) this.beds[b].filter.frequency.setTargetAtTime(f, now, 0.3);
    };
    const gust = 0.6 + 0.4 * Math.sin(t * 0.21) * Math.sin(t * 0.083 + 1);
    const high = smooth(60, 200, pos.y);
    set('wind', (0.1 + high * 0.17) * gust * inside * (1 - wood * 0.35), 240 + gust * 210 + high * 170);
    set('air', flying ? 0.05 + smooth(9, 30, g.speed) * 0.34 : 0, 420 + g.speed * 42);
    set('stream', (river < 90 ? smooth(70, 3, river) ** 2 * 0.24 : 0) * inside * clamp01(1 - up / 40), 950 + Math.sin(t * 2.1) * 90);
    set('rain', g.raining ? (g.rain > 0 ? 0.13 : 0.055) * inside : 0);
    set('fire', flame * (0.2 + Math.random() * 0.12));
    set('crickets', wild && !flying ? night * 0.2 * inside * (0.6 + 0.4 * Math.sin(t * 38)) : 0);
    if (flame > 0.2 && Math.random() < 0.05) this.hiss({ f: 1800 + Math.random() * 2500, q: 3, length: 0.03 + Math.random() * 0.03, gain: 0.12 * flame });

    if (t > this.bird) {
      this.bird = t + 2.5 + Math.random() * 9;
      if (wild && night < 0.5 && !o.indoors && !g.raining) this.song();
    }
    if (t > this.owl) {
      this.owl = t + 24 + Math.random() * 30;
      if (wild && night > 0.6 && !o.indoors) [0, 0.42, 0.6].forEach((d, i) => this.tone({ f: i === 1 ? 392 : 370, slide: 340, at: now + d, attack: 0.05, hold: 0.06, release: 0.3, gain: 0.05, pan: 0.5, dry: 0.12, wet: 1 }));
    }
  }

  private song() {
    const at = this.ctx!.currentTime + 0.02;
    const pan = Math.random() * 1.6 - 0.8;
    const far = 0.25 + Math.random() * 0.75;
    const who = Math.random();
    if (who < 0.4) {
      // A varied thrush: one long whistled note, then a different one after a think.
      this.tone({ f: 2100 + Math.random() * 1500, at, attack: 0.12, hold: 0.7, release: 0.5, gain: 0.018 * far, fm: [0.021, 0.02], pan, dry: 0.2, wet: 1 });
    } else if (who < 0.75) {
      const f = 3300 + Math.random() * 900;
      for (let i = 0; i < 3 + Math.random() * 6; i++) this.tone({ f: f * (1 + ((i * 7) % 5) * 0.05), slide: f * (0.86 + ((i * 3) % 4) * 0.09), at: at + i * 0.13, attack: 0.01, hold: 0.03, release: 0.07, gain: 0.02 * far, pan, dry: 0.25, wet: 0.8 });
    } else for (let i = 0; i < 2; i++) this.tone({ f: 880 - i * 160, at: at + i * 0.34, attack: 0.03, hold: 0.1, release: 0.22, gain: 0.028 * far, pan, dry: 0.15, wet: 1 });
  }

  private chime(notes: readonly number[], gap = 0.085, gain = 0.075, release = 2.2) {
    const now = this.ctx!.currentTime + 0.01;
    notes.forEach((n, i) => this.tone({ f: hz(n + 12), at: now + i * gap, attack: 0.006, hold: 0, release, gain, fm: [3.01, 0.9], pan: (i / notes.length - 0.5) * 0.8, dry: 0.5, wet: 0.9 }));
  }

  thump(distance: number) {
    if (!this.ctx) return;
    const near = smooth(330, 20, distance);
    if (near < 0.02) return;
    this.tone({ f: 58, slide: 30, at: this.ctx.currentTime, attack: 0.02, hold: 0.05, release: 0.9, gain: 0.5 * near, dry: 0.7, wet: 0.7 });
    this.hiss({ f: 220, type: 'lowpass', length: 0.8, gain: 0.28 * near, wet: 0.6 });
  }

  on(e: GameEvent) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    switch (e.kind) {
      case 'step': {
        const g = (e.run ? 1.25 : 0.85) * (0.8 + Math.random() * 0.4);
        const kinds = { moss: [260, 0.09, 0.12, 0], stone: [900, 0.05, 0.1, 0.15], snow: [1500, 0.13, 0.09, 0], sand: [1100, 0.12, 0.06, 0], water: [800, 0.2, 0.17, 0.2], wood: [340, 0.07, 0.16, 0.1] } as const;
        const [f, length, gain, wet] = kinds[e.on];
        this.hiss({ f: f * (0.85 + Math.random() * 0.3), length, gain: gain * g, wet, q: e.on === 'wood' ? 3 : 0.8, to: e.on === 'water' ? 1700 : undefined });
        break;
      }
      case 'jump': this.hiss({ f: 500, to: 900, length: 0.16, gain: 0.07 }); break;
      case 'launch': case 'unfurl':
        this.hiss({ f: 300, to: 1500, length: 0.45, attack: 0.05, gain: 0.32, wet: 0.3 });
        this.hiss({ f: 200, at: now + 0.2, length: 0.18, gain: 0.4, type: 'lowpass' });
        if (e.kind === 'launch') this.chime([0, 7, 14, 16], 0.16, 0.04, 4);
        break;
      case 'land': if (e.glided || e.speed > 4) this.hiss({ f: 260, type: 'lowpass', length: 0.28, gain: 0.3 }); break;
      case 'bonk': this.hiss({ f: 700, to: 250, length: 0.5, gain: 0.24 }); this.tone({ f: 170, slide: 80, at: now, attack: 0.005, hold: 0, release: 0.2, gain: 0.2 }); break;
      case 'splash': this.hiss({ f: 500, to: 2300, length: 0.7, gain: 0.35, wet: 0.4 }); break;
      case 'bounce': this.tone({ f: 130, slide: 420, at: now, attack: 0.01, hold: 0.02, release: 0.32, gain: 0.2, type: 'triangle' }); this.chime([12, 19], 0.06, 0.03, 1); break;
      case 'pick': this.chime([{ moss: 0, ember: 4, dew: 7, feather: 12, slate: 9 }[e.item.kind] + 7, { moss: 0, ember: 4, dew: 7, feather: 12, slate: 9 }[e.item.kind] + 12], 0.07, 0.05, 1.3); break;
      case 'cast': this.hiss({ f: 500, to: 2600, length: 0.6, attack: 0.1, gain: 0.09, wet: 0.6 }); this.chime(PHRASE[e.spell]); break;
      case 'brew': this.chime(e.fresh ? [...PHRASE[e.spell], 24, 28] : PHRASE[e.spell], 0.11, 0.07, 3); for (let i = 0; i < 7; i++) this.tone({ f: 180 + Math.random() * 200, slide: 520, at: now + i * 0.09, attack: 0.01, hold: 0, release: 0.09, gain: 0.07, dry: 0.6, wet: 0.1 }); break;
      case 'light': this.hiss({ f: 400, to: 1200, length: 0.6, gain: 0.2 }); this.chime([12, 16, 19].slice(0, 3 - e.left), 0.14, 0.07, 4); break;
      case 'thorns': this.hiss({ f: 1600, to: 500, length: 1.5, attack: 0.2, gain: 0.16 }); this.chime([4, 7, 11, 16], 0.2, 0.05, 4); break;
      case 'melt': this.chime([28, 24, 23, 19, 16, 12], 0.12, 0.05, 4); break;
      case 'font': this.chime([0, 1, 5, 7, 12, 17], 0.24, 0.06, 6); break;
      case 'shard': this.chime([0, 7, 12, 16, 19, 23, 28, 31], 0.15, 0.075, 6.5); for (const n of [-12, 0, 7, 11]) this.tone({ f: hz(n), at: now, attack: 1.2, hold: 1.5, release: 6, gain: 0.07, type: 'triangle', cut: 900, wet: 0.9 }); break;
      case 'found': this.chime([7, 14, 11], 0.3, 0.035, 5); break;
      case 'fizzle': this.hiss({ f: 1500, to: 300, length: 0.3, gain: 0.08 }); break;
      case 'climb': for (let i = 0; i < 4; i++) this.hiss({ f: 340, q: 3, at: now + i * 0.13, length: 0.07, gain: 0.16 }); break;
      case 'wake': this.chime([0, 4, 7, 11, 14], 0.3, 0.04, 5); break;
      case 'moon': this.chime([24, 19, 16, 23, 28], 0.5, 0.05, 8); break;
      case 'end': this.chime([0, 7, 12, 16, 19, 24, 28, 31, 36], 0.4, 0.06, 9); break;
      case 'rainstart': this.tone({ f: 60, slide: 34, at: now + 0.6, attack: 0.4, hold: 0.5, release: 3.5, gain: 0.2, wet: 1 }); break;
    }
  }

  page() {
    if (this.ctx) this.hiss({ f: 1900, to: 900, length: 0.22, attack: 0.03, gain: 0.09 });
  }
}
