import type { BiomePrint, PrintRoleName } from '../core/types';

/** Coverage of one grid level: 0, 25, 50, 100%. */
const LEVEL_COVERAGE = [0, 0.25, 0.5, 1] as const;

export const LUT_WIDTH = 64;
export const LUT_HEIGHT = 4;

export interface InkCoverage {
  c: number;
  m: number;
  y: number;
  k: boolean;
}

function levelCoverage(level: number): number {
  return LEVEL_COVERAGE[Math.max(0, Math.min(3, Math.round(level)))]!;
}

/**
 * Recipe id + shade step -> the four ink coverages the print pass screens.
 *
 * A recipe with an explicit `steps` ladder resolves to that recipe's own grid
 * slot. A recipe without one drops one coverage level per step — the 100 → 50 →
 * 25 → 0 ladder the research note describes. A solid K recipe stays solid at
 * every step.
 */
export function recipeCoverage(print: BiomePrint, id: number, step: number): InkCoverage {
  const recipe = print.recipes[id];
  if (!recipe) return { c: 0, m: 0, y: 0, k: false };
  if (recipe.k) return { c: 0, m: 0, y: 0, k: true };
  const s = Math.max(0, Math.min(3, Math.round(step)));
  const ladder = recipe.steps;
  const target = ladder ? print.recipes[ladder[s]!] : recipe;
  if (!target) return { c: 0, m: 0, y: 0, k: false };
  if (target.k) return { c: 0, m: 0, y: 0, k: true };
  const drop = ladder ? 0 : s;
  return {
    c: levelCoverage(target.c - drop),
    m: levelCoverage(target.m - drop),
    y: levelCoverage(target.y - drop),
    k: false,
  };
}

export interface PrintLut {
  data: Uint8Array;
  width: number;
  height: number;
}

/**
 * Packs every (recipe, step) pair into a 64×4 RGBA8 LUT. RGB hold the CMY
 * coverage fractions (0, 0.25, 0.5, 1); A is the solid-K flag. The print pass
 * samples this by recipe id and step, so no hue family is guessed per fragment.
 */
export function packPrintLut(print: BiomePrint): PrintLut {
  const data = new Uint8Array(LUT_WIDTH * LUT_HEIGHT * 4);
  for (let id = 0; id < LUT_WIDTH; id++) {
    for (let step = 0; step < LUT_HEIGHT; step++) {
      const coverage = recipeCoverage(print, id, step);
      const at = (step * LUT_WIDTH + id) * 4;
      data[at] = Math.round(coverage.c * 255);
      data[at + 1] = Math.round(coverage.m * 255);
      data[at + 2] = Math.round(coverage.y * 255);
      data[at + 3] = coverage.k ? 255 : 0;
    }
  }
  return { data, width: LUT_WIDTH, height: LUT_HEIGHT };
}

export function roleRecipe(print: BiomePrint, role: PrintRoleName): number {
  const id = print.roles[role];
  if (id === undefined) throw new Error(`print role "${role}" is not defined for this biome`);
  return id;
}

/** Placeholder until `setActivePrint` runs; role lookups before that are a bug. */
const EMPTY_PRINT: BiomePrint = { paper: '#F1E7C9', recipes: [], roles: {} };

let activePrint: BiomePrint = EMPTY_PRINT;

export function getActivePrint(): BiomePrint {
  return activePrint;
}

export function setActivePrint(print: BiomePrint): void {
  activePrint = print;
}

/** B channel of the cel target: the role flags the print pass reads. */
export const PRINT_FLAG = {
  ROAD: 1,
  CAR: 2,
  DUST: 4,
  SKID: 8,
  KEY: 16,
  OCCLUDER: 32,
  TERRAIN: 128,
} as const;

export function roleFlags(role: PrintRoleName): number {
  if (role === 'road') return PRINT_FLAG.ROAD;
  if (role === 'dust') return PRINT_FLAG.DUST;
  if (role === 'skid') return PRINT_FLAG.SKID;
  return 0;
}
