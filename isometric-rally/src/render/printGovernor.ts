import type { Cadence } from '../game/perf';

/** One PerfMonitor window (~0.5 s). GPU timer queries are not used: phones lack them. */
export interface FrameWindow {
  presentMs: number;
  cpuMs: number;
  jank: number;
  cadence: Cadence;
}

/** ~3 s of steady windows before the print pass is allowed to quadruple. */
const PROMOTE_WINDOWS = 6;
/** ~2 s of trouble before stepping down; one stall is not a trend. */
const DEMOTE_WINDOWS = 3;
/** Reallocation and shader warm-up stutter right after a change; ignore it. */
const SETTLE_WINDOWS = 3;
/** After this many demotions the governor stops trying. */
const MAX_DEMOTIONS = 2;

/**
 * Chooses the automatic print-scale cap from frame timing. Promotion needs the
 * display's own cadence (vsync-capped, no dropped frames) plus CPU headroom, because
 * the extra cost of a finer print lands on the GPU, which the browser cannot time on
 * a phone. Demotion is quicker than promotion, every demotion doubles the next
 * promotion streak, and after two the level is final, so it can never flap.
 */
export class PrintGovernor {
  level: number;
  private good = 0;
  private bad = 0;
  private settle = 0;
  private demotions = 0;

  constructor(
    initial: number,
    private readonly ceiling: number,
  ) {
    this.level = Math.min(initial, ceiling);
  }

  update(w: FrameWindow): number {
    if (this.settle > 0) {
      this.settle--;
      return this.level;
    }
    const budget = w.presentMs > 0 ? w.presentMs : 1000 / 60;
    const steady = w.cadence === 'capped' && w.jank < 0.03 && w.cpuMs < budget * 0.5;
    const troubled = w.cadence === 'half' || w.jank > 0.1;
    this.good = steady ? this.good + 1 : 0;
    this.bad = troubled ? this.bad + 1 : 0;

    if (this.bad >= DEMOTE_WINDOWS && this.level > 1) {
      this.change(this.level - 1);
      this.demotions++;
    } else if (
      this.level < this.ceiling &&
      this.demotions < MAX_DEMOTIONS &&
      this.good >= PROMOTE_WINDOWS * 2 ** this.demotions
    ) {
      this.change(this.level + 1);
    }
    return this.level;
  }

  private change(level: number): void {
    this.level = level;
    this.good = 0;
    this.bad = 0;
    this.settle = SETTLE_WINDOWS;
  }
}
