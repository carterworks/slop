/** Ben-Day dot pitch presets in CSS px. Real 60 lpi comics are ~2.6 CSS px on a phone. */
export const DOT_PITCH = { fine: 3, medium: 4, coarse: 5 } as const;
export type DotPreset = keyof typeof DOT_PITCH;

/**
 * Upper bound on print-pass fragments: a 1440×900@2 laptop at device resolution. Phones
 * never get near it; their fill rate is governed by the print cap (×1 Android, ×2 iOS,
 * promoted or demoted from frame timing), not by this number.
 */
export const MAX_PRINT_FRAGMENTS = 6_000_000;

/** Below three print pixels a dot cannot resolve as a round spot. */
const MIN_CELL = 3;

export interface PrintLayout {
  /** Cel (scene) target size. */
  width: number;
  height: number;
  /** Device pixels per cel pixel. */
  scale: number;
  /** Print pixels per cel pixel; always divides `scale`. */
  printScale: number;
  printWidth: number;
  printHeight: number;
  /** Ben-Day cell in print pixels. */
  cell: number;
  /** Resulting dot pitch in device pixels. */
  pitchDevice: number;
}

/**
 * The scene stays at its ~270 px short side; only the print pass runs finer, at an
 * integer multiple of the cel so every scene pixel is whole print pixels and the pixel
 * art stays crisp. `printScale` must divide `scale`: otherwise the canvas upscale is
 * fractional and print pixels alternate in size, which shows as a cel-pitch grid
 * across the dot screens. It is the smallest divisor whose print pixel is at most one
 * CSS px; if the caps rule that out, the largest divisor they allow.
 */
export function printLayout(
  cssW: number,
  cssH: number,
  dpr: number,
  targetShort: number,
  pitchCss: number,
  maxPrintScale = Infinity,
): PrintLayout {
  const shortSide = Math.min(cssW, cssH) * dpr;
  const scale = Math.max(1, Math.round(shortSide / targetShort));
  const width = Math.ceil((cssW * dpr) / scale);
  const height = Math.ceil((cssH * dpr) / scale);
  const wanted = Math.ceil(scale / Math.max(1, dpr));
  let printScale = 1;
  for (let p = 1; p <= scale; p++) {
    if (scale % p !== 0 || p > maxPrintScale) continue;
    if (width * height * p * p > MAX_PRINT_FRAGMENTS) continue;
    printScale = p;
    if (p >= wanted) break;
  }
  const devicePerPrint = scale / printScale;
  const cell = Math.max(MIN_CELL, (pitchCss * dpr) / devicePerPrint);
  return {
    width,
    height,
    scale,
    printScale,
    printWidth: width * printScale,
    printHeight: height * printScale,
    cell,
    pitchDevice: cell * devicePerPrint,
  };
}
