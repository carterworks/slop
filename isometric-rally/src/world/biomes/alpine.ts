import type { TrackControlPoint, TrackDef } from '../../core/types';
import { registerJumps, type JumpSpec } from '../../track/jumps';

/**
 * "Alpine Pass": a switchback staircase up a mountainside, a ridge run back down.
 *
 * The ladder is three lanes ~55 m apart in z (the far-distance floor is 45 m), so
 * the corners that fold between them are 90-100 degree V's rather than true
 * 180-degree U-turns: a U-turn of that radius would bring two legs of the road
 * within 40 m of each other and fail `tracks.test.ts`. Each corner spends its
 * whole bend on one control point, the same trick as the forest hairpins, which
 * is what pulls the radius down to ~13 m; spreading the turn over two or three
 * points smooths it back out past the 22 m hairpin limit.
 *
 * Elevation runs from the valley floor (-15) up through the climb and ladder to
 * the pass (26), then falls 41 m along the straight descent ridge. The descent
 * carries the three cornice crests: each is a control point a touch above the
 * trend, followed by a step that drops 3 m, and each sits in a straight run with
 * ~50 m of clear road either side so its approach and landing stay flat.
 */
const controlPoints: TrackControlPoint[] = [
  // Valley floor: the long start/finish straight, heading west.
  { x: 100, z: 206, y: -15 },
  { x: 68, z: 207, y: -15.3 },
  { x: 36, z: 207, y: -15.6 },
  { x: 4, z: 206, y: -15.5 },
  { x: -28, z: 205, y: -15 },
  { x: -60, z: 204, y: -14.2 },
  { x: -92, z: 202, y: -13 },
  { x: -124, z: 199, y: -11.4 },
  // Sweeper onto the climbing straight.
  { x: -154, z: 193, y: -9.4 },
  { x: -180, z: 182, y: -7 },
  { x: -201, z: 166, y: -4.4 },
  // Climbing ess up the west side: a sweeper into three flicks (r 31-45 m), then
  // a short straight exit onto switchback 1. 17.5 m of climb in 220 m.
  { x: -215, z: 144, y: -1.6 },
  { x: -223.4, z: 114.7, y: 1.2 },
  { x: -218.4, z: 85.3, y: 4 },
  { x: -205.5, z: 56, y: 6.7 },
  { x: -218.4, z: 26.7, y: 9.3 },
  { x: -220.7, z: -2.7, y: 11.8 },
  { x: -204, z: -32, y: 14 },
  { x: -204, z: -60, y: 15.9 },
  // Switchback 1: the climb folds east onto lane 1. The apex sits a touch wide and
  // south, and the exit cuts 4 m inside the lane before rejoining it: that opens the
  // exit radius so a slide carried out of the fold has room to unwind.
  { x: -200, z: -88, y: 17.4, width: 6.6 },
  { x: -166, z: -82, y: 18.4 },
  { x: -136, z: -86, y: 19.3 },
  { x: -104, z: -86, y: 20.1 },
  { x: -72, z: -86, y: 20.8 },
  { x: -40, z: -86, y: 21.4 },
  { x: -8, z: -86, y: 21.9 },
  { x: 24, z: -86, y: 22.2 },
  // Switchback 2: the east end folds back west onto lane 2.
  { x: 56, z: -112, y: 22.4, width: 6.6 },
  { x: 24, z: -140, y: 22.2 },
  { x: -8, z: -140, y: 21.9 },
  { x: -40, z: -140, y: 21.6 },
  { x: -72, z: -140, y: 21.2, jump: true },
  // The middle lane falls away from the kicker lip: 2 m over ~32 m, so the built
  // 1.25 m lip plus this grade clears the 3 m drop a kicker needs.
  { x: -104, z: -140, y: 19.2 },
  { x: -136, z: -140, y: 18.8 },
  { x: -168, z: -140, y: 19.2 },
  // Switchback 3: the west end folds back east onto lane 3.
  { x: -196, z: -168, y: 19.7, width: 6.6 },
  { x: -168, z: -196, y: 20.2 },
  { x: -136, z: -196, y: 20.9 },
  { x: -104, z: -196, y: 21.6 },
  { x: -72, z: -196, y: 22.3 },
  // Top lane kink: the lane bulges 18 m south, away from lane 2, so the 300 m
  // climb out of switchback 3 is a left-right-left instead of a dead straight.
  { x: -40, z: -200, y: 23 },
  { x: -8, z: -214, y: 23.6 },
  { x: 24, z: -214, y: 24.2 },
  { x: 56, z: -198, y: 24.7 },
  { x: 88, z: -196, y: 25.2 },
  { x: 112, z: -196, y: 25.6 },
  // Switchback 4: the top of the ladder, the pass itself, turns south.
  { x: 144, z: -196, y: 26, width: 6.6 },
  { x: 146, z: -166, y: 22.48 },
  // Descent ridge: three cornice crests on one straight fall to the valley.
  { x: 156, z: -136, y: 18.96 },
  { x: 166, z: -106, y: 15.44 },
  { x: 176, z: -76, y: 16.14 },
  { x: 184, z: -46, y: 13.5 },
  { x: 189, z: -16, y: 9.98 },
  { x: 192, z: 14, y: 10.68 },
  { x: 192, z: 44, y: 8.04 },
  { x: 190, z: 74, y: 4.52 },
  { x: 186, z: 104, y: 5.22 },
  { x: 186, z: 134, y: 2.58 },
  { x: 190, z: 164, y: -0.94 },
  // Sweeper back onto the start straight.
  { x: 180, z: 190, y: -4.46 },
  { x: 158, z: 205, y: -7.98 },
  { x: 130, z: 210, y: -11.5 },
];

export const ALPINE_TRACK: TrackDef = { controlPoints, defaultWidth: 7.4 };

/** Jumps in course order: the kicker on lane 2, then the three cornice crests. */
export const jumpSpec: JumpSpec[] = [
  { point: 31, kind: 'kicker' },
  { point: 50, kind: 'crest' },
  { point: 53, kind: 'crest' },
  { point: 56, kind: 'crest' },
];
registerJumps(ALPINE_TRACK, jumpSpec);
