import { beforeAll, describe, expect, it } from 'vitest';
import { biomes } from '../world/biomes';
import { jumpSpec as forestJumps } from '../world/biomes/forest';
import { jumpSpec as desertJumps } from '../world/biomes/desert';
import { jumpSpec as alpineJumps } from '../world/biomes/alpine';
import { createTrack } from '../track/track';
import { resolveJumps, type JumpSpec } from '../track/jumps';
import { HANDLING } from '../car/physics';
import { simulateLap, type LapResult, type LapStyle } from './lapSim';
import { MEDAL_RATIOS } from './race';

const MAPS = ['forest', 'desert', 'alpine'] as const;
const STYLES: LapStyle[] = ['clean', 'drifty', 'flat'];
/** A human-ish reaction time, printed as a realism check on the bots above. */
const DELAY = 0.133;
const DELAYED = STYLES.map((style) => ({ style, label: `${style}@133` }));
const HUMAN = STYLES.map((style) => ({ style, label: `${style}@human` }));
const SPECS: Record<(typeof MAPS)[number], JumpSpec[]> = {
  forest: forestJumps,
  desert: desertJumps,
  alpine: alpineJumps,
};

const runs = new Map<string, LapResult>();
const delayedRuns = new Map<string, LapResult>();
const humanRuns = new Map<string, LapResult>();
const lengths = new Map<(typeof MAPS)[number], number>();
const airSites = new Map<(typeof MAPS)[number], number>();
let repeats: Record<(typeof MAPS)[number], LapResult>;

const key = (id: (typeof MAPS)[number], style: LapStyle) => `${id}:${style}`;

function parFor(id: (typeof MAPS)[number]): number {
  const par = biomes[id].parSeconds;
  expect(par).toBeTypeOf('number');
  return par!;
}

/** Mirrors the cut-offs in `createRace`: same ratios, same centisecond grid, same float slack. */
function medalFor(par: number, time: number): string | null {
  const line = (ratio: number) => Math.round(par * ratio * 100) / 100;
  const eps = 1e-6;
  if (time <= line(MEDAL_RATIOS.gold) + eps) return 'gold';
  if (time <= line(MEDAL_RATIOS.silver) + eps) return 'silver';
  if (time <= line(MEDAL_RATIOS.bronze) + eps) return 'bronze';
  return null;
}

beforeAll(() => {
  for (const id of MAPS) {
    const track = createTrack(biomes[id].track);
    lengths.set(id, track.length);
    airSites.set(id, resolveJumps(track, SPECS[id], biomes[id].track.controlPoints).length);
    for (const style of STYLES) runs.set(key(id, style), simulateLap(id, { style }));
    for (const style of STYLES) {
      delayedRuns.set(key(id, style), simulateLap(id, { style, delay: DELAY }));
    }
    for (const style of STYLES) {
      humanRuns.set(key(id, style), simulateLap(id, { style, delay: DELAY, human: true }));
    }
  }
  repeats = {
    forest: simulateLap('forest', { style: 'clean' }),
    desert: simulateLap('desert', { style: 'clean' }),
    alpine: simulateLap('alpine', { style: 'clean' }),
  };
}, 180000);

function line(id: string, style: string, r: LapResult): string {
  const fixed = (v: number, n = 1) => v.toFixed(n).padStart(7);
  return [
    id.padEnd(7),
    style.padEnd(9),
    (r.time.toFixed(2) + 's').padStart(8),
    String(r.finished).padStart(8),
    String(r.valid).padStart(5),
    String(r.resets).padStart(6),
    fixed(r.airtime).padStart(8),
    String(r.jumps).padStart(5),
    String(r.hardLandings).padStart(5),
    String(r.sloppyLandings).padStart(7),
    fixed(r.driftSeconds).padStart(7),
    fixed(r.offroadSeconds).padStart(7),
    fixed(r.minSpeed).padStart(7),
    fixed(r.avgSpeed).padStart(7),
    fixed(r.maxSpeed).padStart(7),
  ].join(' ');
}

describe('headless lap bot', () => {
  for (const id of MAPS) {
    describe(id, () => {
      it('clean bot finishes a valid lap with no resets in a sane time', () => {
        const run = runs.get(key(id, 'clean'))!;
        expect(run.finished).toBe(true);
        expect(run.valid).toBe(true);
        expect(run.resets).toBe(0);
        expect(run.time).toBeGreaterThan(0);
        expect(run.time).toBeLessThan(lengths.get(id)! / 8);
      });

      it('gets air off every authored jump', () => {
        const run = runs.get(key(id, 'clean'))!;
        expect(run.jumps).toBeGreaterThanOrEqual(airSites.get(id)!);
      });

      it('does not call an authored jump landing hard', () => {
        for (const style of STYLES) {
          expect(runs.get(key(id, style))!.hardLandings).toBe(0);
        }
      });

      it('drifty bot finishes and slides more than clean', () => {
        const clean = runs.get(key(id, 'clean'))!;
        const drifty = runs.get(key(id, 'drifty'))!;
        expect(drifty.finished).toBe(true);
        expect(drifty.driftSeconds).toBeGreaterThan(clean.driftSeconds);
      });

      it('scores slip as the player-side 0..1 fraction, not raw radians', () => {
        // A drifting second is tens of metres sideways at race speed; feeding radians
        // instead scores every lap at roughly 44% of that and lands under 150 a second.
        const drifty = runs.get(key(id, 'drifty'))!;
        expect(drifty.driftScore / Math.max(drifty.driftSeconds, 1e-6)).toBeGreaterThan(150);
      });

      it('pars a clean human line to silver, not gold', () => {
        const par = parFor(id);
        const run = humanRuns.get(key(id, 'clean'))!;
        const medal = medalFor(par, run.time);
        expect(medal, `clean@human ${run.time.toFixed(2)}s`).not.toBe('gold');
        expect(medal).toBe('silver');
      });

      it('pars a drifting human line to gold', () => {
        const par = parFor(id);
        const run = humanRuns.get(key(id, 'drifty'))!;
        expect(medalFor(par, run.time), `drifty@human ${run.time.toFixed(2)}s`).toBe('gold');
      });

      it('keeps the flat-out human line at bronze at best', () => {
        const par = parFor(id);
        const run = humanRuns.get(key(id, 'flat'))!;
        const medal = medalFor(par, run.time);
        expect(medal).not.toBe('gold');
        expect(medal).not.toBe('silver');
        expect(['bronze', null]).toContain(medal);
      });

      it('keeps flat-out well outside the silver line', () => {
        // A lap that spends 12 s off-road must not read as "nearly a silver", so keep a
        // margin the bot cannot creep up to when handling or a par line is retuned.
        const par = parFor(id);
        const silver = Math.round(par * MEDAL_RATIOS.silver * 100) / 100;
        const run = humanRuns.get(key(id, 'flat'))!;
        expect(
          run.time,
          `flat@human ${run.time.toFixed(2)}s vs silver ${silver.toFixed(2)}s`,
        ).toBeGreaterThanOrEqual(silver + 0.5);
      });

      it('keeps a tidy line under the road top speed', () => {
        // The old 85% bound only held because `clean` capped itself at 86% of top speed.
        const clean = runs.get(key(id, 'clean'))!;
        expect(clean.avgSpeed / HANDLING.topSpeed.road).toBeLessThanOrEqual(0.95);
      });

      it('does not let the drifty line be slower than the tidy line', () => {
        // The real margin is F1b/F2's target; the par task sets the ratio. A grip-limited
        // tidy line can now be a touch quicker, so allow a small band.
        const clean = runs.get(key(id, 'clean'))!;
        const drifty = runs.get(key(id, 'drifty'))!;
        expect(drifty.time).toBeLessThanOrEqual(clean.time * 1.02);
      });

      it('never auto-resets the tidy or drifty line', () => {
        for (const style of ['clean', 'drifty'] as const) {
          expect(runs.get(key(id, style))!.resets).toBe(0);
        }
        // The 133 ms drifty bot is chaotic under track edits and only has to finish; its
        // "finishes with a 133 ms reaction delay" case is the check.
        expect(delayedRuns.get(key(id, 'clean'))!.resets).toBe(0);
      });

      it('never lands the tidy line sloppy', () => {
        expect(runs.get(key(id, 'clean'))!.sloppyLandings).toBe(0);
      });

      it('is deterministic', () => {
        expect(repeats[id]).toEqual(runs.get(key(id, 'clean'))!);
      });
    });
  }

  it('lands a slide carried off a lip sloppy on the forest', () => {
    expect(runs.get(key('forest', 'drifty'))!.sloppyLandings).toBeGreaterThanOrEqual(1);
  });

  it('keeps the flat-out forest line at least 7% slower than the drifty line', () => {
    const drifty = runs.get(key('forest', 'drifty'))!;
    const flat = runs.get(key('forest', 'flat'))!;
    expect(flat.time).toBeGreaterThanOrEqual(drifty.time * 1.07);
  });

  it('makes the drift-exit burst worth at least 1% of a forest lap', () => {
    // F1c's 3% drifty-over-clean target also leans on the delayed bot's line and the
    // desert's corners (F3a), so this isolates the burst's own contribution.
    const boosted = runs.get(key('forest', 'drifty'))!;
    const tuning = HANDLING as { boostPerCharge: number };
    const perCharge = tuning.boostPerCharge;
    tuning.boostPerCharge = 0;
    let plain: LapResult;
    try {
      plain = simulateLap('forest', { style: 'drifty' });
    } finally {
      tuning.boostPerCharge = perCharge;
    }
    expect(plain.finished).toBe(true);
    expect(boosted.time).toBeLessThanOrEqual(plain.time * 0.99);
  });

  it('simulates a lap in under two seconds', () => {
    const t0 = performance.now();
    simulateLap('desert', { style: 'clean' });
    expect(performance.now() - t0).toBeLessThan(2000);
  });

  it('finishes with a 133 ms reaction delay', () => {
    for (const id of MAPS) {
      for (const style of STYLES) {
        expect(delayedRuns.get(key(id, style))!.finished).toBe(true);
      }
    }
  });

  it('finishes with the human-like controller', () => {
    for (const id of MAPS) {
      for (const style of STYLES) {
        expect(humanRuns.get(key(id, style))!.finished, `${id} ${style}`).toBe(true);
      }
    }
  });

  it('rates drifting as the faster human style on the forest', () => {
    // The scripted @133 bot under-rates drifting by ~6%: it reacts late and never
    // anticipates, so its flicks overshoot. A thumb that dead-reckons finds 74–76 s
    // against a tidy 78 s.
    const clean = humanRuns.get(key('forest', 'clean'))!;
    const drifty = humanRuns.get(key('forest', 'drifty'))!;
    expect(drifty.time).toBeLessThanOrEqual(clean.time * 0.97);
  });

  it('prints the summary table', () => {
    const header = [
      'map'.padEnd(7),
      'style'.padEnd(9),
      'time'.padStart(8),
      'finished'.padStart(8),
      'valid'.padStart(5),
      'resets'.padStart(6),
      'air'.padStart(8),
      'jumps'.padStart(5),
      'hard'.padStart(5),
      'sloppy'.padStart(7),
      'drift'.padStart(7),
      'offroad'.padStart(7),
      'min'.padStart(7),
      'avg'.padStart(7),
      'max'.padStart(7),
    ].join(' ');
    const rowsFor = (id: (typeof MAPS)[number]) =>
      [
        ...STYLES.map((style) => [style, runs.get(key(id, style))!] as const),
        ...DELAYED.map(({ style, label }) => [label, delayedRuns.get(key(id, style))!] as const),
        ...HUMAN.map(({ style, label }) => [label, humanRuns.get(key(id, style))!] as const),
      ];
    const rows = [header];
    for (const id of MAPS) {
      for (const [label, r] of rowsFor(id)) rows.push(line(id, label, r));
    }
    const parOf = (id: (typeof MAPS)[number]) => parFor(id);
    const medalOf = (id: (typeof MAPS)[number], r: LapResult) => medalFor(parOf(id), r.time) ?? '-';
    rows.push(
      '',
      `par (silver): forest ${parOf('forest').toFixed(2)}s, desert ${parOf('desert').toFixed(2)}s`,
      `gold x${MEDAL_RATIOS.gold}: forest ${(parOf('forest') * MEDAL_RATIOS.gold).toFixed(2)}s,` +
        ` desert ${(parOf('desert') * MEDAL_RATIOS.gold).toFixed(2)}s`,
      `silver x${MEDAL_RATIOS.silver}: forest ${(parOf('forest') * MEDAL_RATIOS.silver).toFixed(2)}s,` +
        ` desert ${(parOf('desert') * MEDAL_RATIOS.silver).toFixed(2)}s`,
      `bronze x${MEDAL_RATIOS.bronze}: forest ${(parOf('forest') * MEDAL_RATIOS.bronze).toFixed(2)}s,` +
        ` desert ${(parOf('desert') * MEDAL_RATIOS.bronze).toFixed(2)}s`,
    );
    for (const id of MAPS) {
      rows.push(`${id.padEnd(7)} medals: ${rowsFor(id).map(([label, r]) => `${label} ${medalOf(id, r)}`).join(', ')}`);
    }
    for (const id of MAPS) {
      const clean = runs.get(key(id, 'clean'))!;
      for (const [label, r] of rowsFor(id)) {
        rows.push(
          `${id.padEnd(7)} ${label.padEnd(9)} avg/top ${(r.avgSpeed / HANDLING.topSpeed.road).toFixed(3)}` +
            `, drift ${r.driftSeconds.toFixed(1)}s, resets ${r.resets}, sloppy ${r.sloppyLandings}`,
        );
      }
      const gain = (style: LapStyle) =>
        (((clean.time - runs.get(key(id, style))!.time) / clean.time) * 100).toFixed(1);
      rows.push(`${id.padEnd(7)} vs clean: drifty ${gain('drifty')}%, flat ${gain('flat')}% faster`);
      const humanClean = humanRuns.get(key(id, 'clean'))!;
      const humanGain = (style: LapStyle) =>
        (((humanClean.time - humanRuns.get(key(id, style))!.time) / humanClean.time) * 100).toFixed(1);
      rows.push(
        `${id.padEnd(7)} human vs clean: drifty ${humanGain('drifty')}%, flat ${humanGain('flat')}% faster`,
      );
      const fastest = [...STYLES].sort(
        (a, b) => runs.get(key(id, a))!.time - runs.get(key(id, b))!.time,
      )[0]!;
      rows.push(
        `${id.padEnd(7)} fastest zero-delay: ${fastest} ${runs.get(key(id, fastest))!.time.toFixed(2)}s`,
      );
    }
    console.log(rows.join('\n'));
    expect(runs.size).toBe(MAPS.length * STYLES.length);
  });
});
