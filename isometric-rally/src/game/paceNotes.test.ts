import { describe, expect, it } from 'vitest';
import type { Biome, Track } from '../core/types';
import { biomes } from '../world/biomes';
import { createTrack } from '../track/track';
import { paceNotes, type PaceNote } from './paceNotes';

/** The desert's kicker run-in is being reshaped, so its s values drift a little. */
const TOLERANCE = 15;

const trackFor = (id: Biome['id']): Track => createTrack(biomes[id].track);

function gap(a: number, b: number, length: number): number {
  const d = Math.abs(a - b);
  return Math.min(d, length - d);
}

function closest(notes: PaceNote[], s: number, length: number): PaceNote | undefined {
  let best: PaceNote | undefined;
  let bestGap = Infinity;
  for (const note of notes) {
    const d = gap(note.s, s, length);
    if (d < bestGap) {
      bestGap = d;
      best = note;
    }
  }
  return best;
}

describe('paceNotes', () => {
  it('reads entry s from track.sample().curvature (windowed ~8 m), the metric that reproduces the review positions', () => {
    const track = trackFor('forest');
    const notes = paceNotes(track);
    const hairpins = notes.filter((n) => n.grade === 'HAIRPIN');
    expect(hairpins).toHaveLength(2);
    expect(gap(closest(hairpins, 1042, track.length)!.s, 1042, track.length)).toBeLessThan(TOLERANCE);
    expect(gap(closest(hairpins, 1608, track.length)!.s, 1608, track.length)).toBeLessThan(TOLERANCE);
  });

  it('grades the forest bends by their tightest radius', () => {
    const track = trackFor('forest');
    const notes = paceNotes(track);
    const left = closest(notes, 1042, track.length)!;
    expect(left.dir).toBe('L');
    expect(left.grade).toBe('HAIRPIN');
    expect(closest(notes, 1204, track.length)!.grade).toBe('TIGHT');
    expect(closest(notes, 1608, track.length)!.grade).toBe('HAIRPIN');
  });

  it('pairs the desert S-bends and leaves the lone hairpin', () => {
    const track = trackFor('desert');
    const notes = paceNotes(track);
    const esses = notes.filter((n) => n.grade === 'S');
    expect(esses).toHaveLength(2);
    expect(gap(closest(esses, 252, track.length)!.s, 252, track.length)).toBeLessThan(TOLERANCE);
    expect(gap(closest(esses, 494, track.length)!.s, 494, track.length)).toBeLessThan(TOLERANCE);
    const hairpins = notes.filter((n) => n.grade === 'HAIRPIN');
    expect(hairpins).toHaveLength(1);
    expect(gap(hairpins[0]!.s, 1100, track.length)).toBeLessThan(TOLERANCE);
    expect(hairpins[0]!.dir).toBe('L');
  });

  it('keeps notes at least 25 m apart on every map', () => {
    for (const id of ['forest', 'desert', 'alpine'] as const) {
      const track = trackFor(id);
      const notes = paceNotes(track);
      const sorted = [...notes].sort((a, b) => a.s - b.s);
      for (let i = 1; i < sorted.length; i++) {
        expect(gap(sorted[i]!.s, sorted[i - 1]!.s, track.length)).toBeGreaterThanOrEqual(25);
      }
    }
  });

  it('is deterministic and returns notes in s order', () => {
    const track = trackFor('desert');
    const a = paceNotes(track);
    expect(a).toEqual(paceNotes(track));
    expect(a.map((n) => n.s)).toEqual([...a.map((n) => n.s)].sort((x, y) => x - y));
    for (const note of a) {
      expect(note.s).toBeGreaterThanOrEqual(0);
      expect(note.s).toBeLessThan(track.length);
      expect(['L', 'R']).toContain(note.dir);
      expect(['HAIRPIN', 'TIGHT', 'S']).toContain(note.grade);
    }
  });
});
