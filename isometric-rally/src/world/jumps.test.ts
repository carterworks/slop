import { describe, expect, it } from 'vitest';
import { biomes } from './biomes';
import { jumpSpec as forestJumps } from './biomes/forest';
import { jumpSpec as desertJumps } from './biomes/desert';
import { ALPINE_TRACK, jumpSpec as alpineJumps } from './biomes/alpine';
import { createTrack } from '../track/track';
import { createGround } from '../track/ground';
import { createAutopilot } from '../car/autopilot';
import { resolveJumps, type JumpSpec } from '../track/jumps';
import type { Biome, Track, TrackDef } from '../core/types';
import type { Ground } from '../track/ground';

const RATES = [60, 120, 144] as const;

interface Course {
  track: TrackDef;
  /** Omitted when a layout has no registered Biome yet; a road plane stands in. */
  terrain?: Biome['terrain'];
  specs: JumpSpec[];
  expected: number;
}

/** The jump flight line never leaves the deck, so a road plane is enough for the ground. */
const roadPlane = (track: Track): Biome['terrain'] => ({
  baseHeight: (x, z) => track.nearest(x, z).roadY - 0.12,
  shade: () => ({ recipe: 0, bias: 0 }),
});

const COURSES: Record<'forest' | 'desert' | 'alpine', Course> = {
  forest: { track: biomes.forest.track, terrain: biomes.forest.terrain, specs: forestJumps, expected: 4 },
  desert: { track: biomes.desert.track, terrain: biomes.desert.terrain, specs: desertJumps, expected: 5 },
  alpine: { track: ALPINE_TRACK, specs: alpineJumps, expected: 4 },
};

function surfaceHeightAt(track: Track, ground: Ground): (x: number, z: number) => number {
  return (x, z) => {
    const q = track.nearest(x, z);
    return q.dist <= q.width / 2 ? q.roadY + 0.02 : ground.heightAt(x, z);
  };
}

interface Airborne {
  startS: number;
  airtime: number;
  landS: number;
  landingLateral: number;
  maxAirHeight: number;
  landed: boolean;
}

interface JumpRun {
  phases: Airborne[];
  /** Horizontal metres driven after the first touchdown. */
  distanceAfterLanding: number;
}

function signedAngle(a: number, b: number, length: number): number {
  let d = (a - b) % length;
  if (d > length / 2) d -= length;
  if (d < -length / 2) d += length;
  return d;
}

function flyJump(track: Track, heightAt: (x: number, z: number) => number, siteS: number, dt: number): JumpRun {
  // Long enough to reach full speed, short enough that a crest 90 m back in a tight
  // cornice run does not launch the approach and count as a second phase.
  const pilot = createAutopilot(track, heightAt);
  pilot.reset(siteS - 70);
  const phases: Airborne[] = [];
  const prev = pilot.pose.position.clone();
  let flying = false;
  let current: Airborne | null = null;
  let distanceAfterLanding = 0;
  for (let i = 0; i < Math.ceil(30 / dt); i++) {
    const pose = pilot.update(dt);
    const q = track.nearest(pose.position.x, pose.position.z);
    if (pose.airborne) {
      if (!flying) {
        current = {
          startS: q.s,
          airtime: 0,
          landS: 0,
          landingLateral: 0,
          maxAirHeight: 0,
          landed: false,
        };
        phases.push(current);
      }
      flying = true;
      current!.airtime += dt;
      current!.maxAirHeight = Math.max(
        current!.maxAirHeight,
        pose.position.y - heightAt(pose.position.x, pose.position.z),
      );
    } else if (flying) {
      flying = false;
      current!.landS = q.s;
      current!.landingLateral = q.lateral;
      current!.landed = true;
    }
    if (current?.landed) {
      distanceAfterLanding += Math.hypot(
        pose.position.x - prev.x,
        pose.position.z - prev.z,
      );
      if (distanceAfterLanding >= 40) break;
    }
    prev.copy(pose.position);
  }
  return { phases, distanceAfterLanding };
}

function lapPhases(track: Track, heightAt: (x: number, z: number) => number, dt: number): number {
  const pilot = createAutopilot(track, heightAt);
  pilot.reset(0);
  let flying = false;
  let phases = 0;
  let previousS = 0;
  const steps = Math.ceil((track.length / 9 + 20) / dt);
  for (let i = 0; i < steps; i++) {
    const pose = pilot.update(dt);
    if (pose.airborne && !flying) phases++;
    flying = pose.airborne;
    const q = track.nearest(pose.position.x, pose.position.z);
    if (q.s < previousS - track.length / 2) break;
    previousS = q.s;
  }
  return phases;
}

describe('course jumps (real tracks, autopilot)', () => {
  for (const id of ['forest', 'desert', 'alpine'] as const) {
    describe(id, () => {
      const course = COURSES[id];
      const track = createTrack(course.track);
      const ground = createGround(course.terrain ?? roadPlane(track), track);
      const heightAt = surfaceHeightAt(track, ground);
      const sites = resolveJumps(track, course.specs, course.track.controlPoints);

      it(`authors ${course.expected} jumps with a real drop at each crest`, () => {
        expect(sites).toHaveLength(course.expected);
        for (const site of sites) {
          expect(site.drop, `jump at s=${site.s.toFixed(0)}`).toBeGreaterThanOrEqual(3);
        }
        const kinds = new Set(sites.map((s) => s.kind));
        expect(kinds.has('crest')).toBe(true);
        expect(kinds.has('kicker')).toBe(true);
      });

      for (const site of sites) {
        it(`jump at s=${site.s.toFixed(0)} (${site.kind}): a straight run-out from the lip`, () => {
          // A full-speed flight is a straight line for ~23 m off the lip. Keep the whole
          // path on the deck, with the same 0.4 m of shoulder the landing check uses.
          const lip = track.sample(site.s);
          const len = Math.hypot(lip.tangent.x, lip.tangent.z) || 1;
          const fx = lip.tangent.x / len;
          const fz = lip.tangent.z / len;
          for (let d = 5; d <= 26; d += 0.5) {
            const x = lip.pos.x + fx * d;
            const z = lip.pos.z + fz * d;
            const q = track.nearest(x, z);
            expect(q.dist, `${d} m out, s=${q.s.toFixed(0)}`).toBeLessThan(q.width / 2 - 0.4);
          }
        });

        it(`jump at s=${site.s.toFixed(0)} (${site.kind}): one 0.5-1.3 s hop, straight landing`, () => {
          const airtimes: number[] = [];
          for (const rate of RATES) {
            const dt = 1 / rate;
            const run = flyJump(track, heightAt, site.s, dt);
            const label = `${rate} Hz`;
            expect(run.phases.length, `${label} airborne phases`).toBe(1);
            const hop = run.phases[0]!;
            expect(hop.landed, `${label} never landed`).toBe(true);
            expect(
              Math.abs(signedAngle(hop.startS, site.s, track.length)),
              `${label} launch at s=${hop.startS.toFixed(1)}`,
            ).toBeLessThanOrEqual(5);
            expect(hop.maxAirHeight, `${label} barely left the ground`).toBeGreaterThan(0.4);
            expect(hop.airtime, `${label} airtime`).toBeGreaterThanOrEqual(0.5);
            expect(hop.airtime, `${label} airtime`).toBeLessThanOrEqual(1.3);
            expect(
              Math.abs(hop.landingLateral),
              `${label} landed off the road`,
            ).toBeLessThan(track.sample(hop.landS).width / 2 - 0.4);
            expect(
              Math.abs(track.sample(hop.landS).curvature),
              `${label} landed in a corner`,
            ).toBeLessThan(1 / 60);
            expect(run.distanceAfterLanding, `${label} re-hopped after landing`).toBeGreaterThanOrEqual(40);
            airtimes.push(hop.airtime);
          }
          const spread = Math.max(...airtimes) - Math.min(...airtimes);
          expect(spread, `airtime spread ${airtimes.map((a) => a.toFixed(2)).join('/')}`).toBeLessThan(0.2);
        });
      }

      for (const rate of RATES) {
        it(`laps at ${rate} Hz with exactly ${course.expected} airborne phases`, () => {
          expect(lapPhases(track, heightAt, 1 / rate)).toBe(course.expected);
        });
      }
    });
  }
});
