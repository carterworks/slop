/**
 * A phone player crosses the line with both thumbs on the glass, and a steer thumb
 * re-gripping just after the flag would otherwise skip the finish card (and, on the
 * last rally stage, the rally medal). The card ignores input until it has been up
 * this long.
 */
export const FINISH_TAP_ARM = 0.8;

/**
 * `now` and `finishedAt` are `performance.now()` milliseconds; null means the run is
 * not finished (or has not been stamped yet).
 */
export function finishTapArmed(now: number, finishedAt: number | null): boolean {
  if (finishedAt === null || !Number.isFinite(finishedAt)) return false;
  return now - finishedAt >= FINISH_TAP_ARM * 1000;
}
