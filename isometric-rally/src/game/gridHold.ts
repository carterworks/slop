/**
 * The grid hold: the countdown waits on the line until the player presses gas, so the
 * first lap after a page load or a map switch is never spent reading the hints. A
 * restart never re-arms it, so retries stay instant.
 */

/** Anything above this throttle counts as pressing gas (twitch drift and touch noise do not). */
export const GRID_RELEASE_THROTTLE = 0.2;

export interface GridHold {
  /** Hold the next countdown: the clock stays at zero until the player presses gas. */
  arm(): void;
  /** Feed this frame's throttle; true once the countdown may run. */
  update(throttle: number): boolean;
}

export function createGridHold(): GridHold {
  let holding = false;
  return {
    arm() {
      holding = true;
    },
    update(throttle) {
      if (holding && throttle > GRID_RELEASE_THROTTLE) holding = false;
      return !holding;
    },
  };
}
