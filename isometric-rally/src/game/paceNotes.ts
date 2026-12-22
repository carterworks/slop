import type { Track } from '../core/types';

/** Radius at which a bend starts for captioning: the driver is lifting here. */
const ENTRY_RADIUS = 40;
/** A bend tighter than this is worth a note at all. */
const NOTE_RADIUS = 20;
const HAIRPIN_RADIUS = 10;
/** Two opposite bends separated by no more than this read as one S. */
const S_GAP = 30;
const STEP = 1;

export type PaceNoteGrade = 'HAIRPIN' | 'TIGHT' | 'S';

export interface PaceNote {
  /** Arc length where the radius first drops below 40 m, wrapped into [0, length). */
  s: number;
  dir: 'L' | 'R';
  grade: PaceNoteGrade;
}

interface Zone {
  /** Unwrapped arc length from the scan start. */
  entry: number;
  exit: number;
  minRadius: number;
  turn: number;
}

const wrap = (s: number, length: number): number => ((s % length) + length) % length;

/**
 * One note per bend (or S pair) on the centreline. The curvature is the
 * track's own 8 m windowed signal: the dense centreline overshoots on the
 * hairpins and puts their entries several metres early.
 */
export function paceNotes(track: Track): PaceNote[] {
  const count = Math.max(4, Math.round(track.length / STEP));
  const step = track.length / count;
  const radii = new Float64Array(count);
  const curvature = new Float64Array(count);
  let start = -1;

  for (let i = 0; i < count; i++) {
    const k = track.sample(i * step).curvature;
    curvature[i] = k;
    radii[i] = Math.abs(k) > 1e-6 ? 1 / Math.abs(k) : Infinity;
    if (start < 0 && radii[i]! >= ENTRY_RADIUS) start = i;
  }

  const grade = (radius: number): PaceNoteGrade | null =>
    radius <= HAIRPIN_RADIUS ? 'HAIRPIN' : radius <= NOTE_RADIUS ? 'TIGHT' : null;

  if (start < 0) {
    let minRadius = Infinity;
    let turn = 0;
    for (let i = 0; i < count; i++) {
      minRadius = Math.min(minRadius, radii[i]!);
      turn += curvature[i]!;
    }
    const value = grade(minRadius);
    return value ? [{ s: 0, dir: turn >= 0 ? 'L' : 'R', grade: value }] : [];
  }

  const zones: Zone[] = [];
  let current: Zone | null = null;
  for (let n = 0; n < count; n++) {
    const i = (start + n) % count;
    const at = start * step + n * step;
    if (radii[i]! < ENTRY_RADIUS) {
      if (current) {
        current.exit = at;
        current.minRadius = Math.min(current.minRadius, radii[i]!);
        current.turn += curvature[i]! * step;
      } else {
        current = { entry: at, exit: at, minRadius: radii[i]!, turn: curvature[i]! * step };
      }
    } else if (current) {
      zones.push(current);
      current = null;
    }
  }
  if (current) zones.push(current);

  const dirOf = (zone: Zone): 'L' | 'R' => (zone.turn >= 0 ? 'L' : 'R');
  const notes: PaceNote[] = [];
  for (let i = 0; i < zones.length; i++) {
    const zone = zones[i]!;
    const next = zones[i + 1];
    if (
      zone.minRadius <= NOTE_RADIUS &&
      next &&
      next.minRadius <= NOTE_RADIUS &&
      dirOf(zone) !== dirOf(next) &&
      next.entry - zone.exit <= S_GAP
    ) {
      notes.push({ s: wrap(zone.entry, track.length), dir: dirOf(zone), grade: 'S' });
      i++;
      continue;
    }
    const value = grade(zone.minRadius);
    if (value) notes.push({ s: wrap(zone.entry, track.length), dir: dirOf(zone), grade: value });
  }

  return notes.sort((a, b) => a.s - b.s);
}
