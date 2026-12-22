const REFRESH_RATES = [60, 90, 120, 144, 165, 240];

export type Cadence = 'capped' | 'half' | 'free';

export interface CadenceGuess {
  /**
   * `capped` = median rAF delta is one refresh interval (the display is the ceiling);
   * `half` = two intervals, i.e. frames are being dropped to half the display rate;
   * `free` = neither.
   */
  cadence: Cadence;
  /** Refresh rate the cadence matches, or null when running free. */
  hz: number | null;
}

/**
 * Classifies the median rAF interval against common refresh rates. Only a single
 * interval counts as vsync-capped: two intervals means every second frame is late,
 * which is a dropped-frame problem, not a display ceiling.
 */
export function detectCadence(ms: number, jank = 0): CadenceGuess {
  if (jank > 0.12) return { cadence: 'free', hz: null };
  for (const hz of REFRESH_RATES) {
    if (Math.abs(ms / (1000 / hz) - 1) < 0.06) return { cadence: 'capped', hz };
  }
  for (const hz of REFRESH_RATES) {
    if (Math.abs(ms / (2000 / hz) - 1) < 0.08) return { cadence: 'half', hz };
  }
  return { cadence: 'free', hz: null };
}

/**
 * Rolling frame statistics. Present cadence (rAF deltas) and CPU frame cost are
 * reported separately so a vsync-capped frame rate is never mistaken for headroom.
 * GPU timer queries exist only on some desktop drivers, so gpu stays optional.
 */
export class PerfMonitor {
  fps = 0;
  /** Median rAF interval, ms — the display's present cadence. */
  presentMs = 0;
  cpuMs = 0;
  gpuMs = 0;
  /** Fraction of frames slower than 1.5x the median. */
  jank = 0;
  cadence: Cadence = 'free';
  /** Display refresh rate the cadence matches, or null when running free. */
  cadenceHz: number | null = null;

  private frames = 0;
  private windowStart = performance.now();
  private cpuAcc = 0;
  private gpuAcc = 0;
  private gpuSamples = 0;
  private deltas: number[] = [];
  private lastNow = 0;
  private ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private pending: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;

  constructor(private gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  }

  get gpuSupported(): boolean {
    return this.ext !== null;
  }

  beginGpu(): void {
    if (!this.ext || this.active || this.pending.length > 4) return;
    const q = this.gl.createQuery();
    if (!q) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.active = q;
  }

  endGpu(): void {
    if (!this.ext || !this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
  }

  /** Call once per rAF with the frame timestamp and the measured JS+submit cost. */
  tick(now: number, cpuMs: number): boolean {
    this.pollGpu();
    if (this.lastNow > 0) this.deltas.push(now - this.lastNow);
    this.lastNow = now;
    this.frames++;
    this.cpuAcc += cpuMs;
    const span = now - this.windowStart;
    if (span < 500) return false;

    this.cpuMs = this.cpuAcc / this.frames;
    if (this.gpuSamples > 0) this.gpuMs = this.gpuAcc / this.gpuSamples;

    const sorted = this.deltas.slice().sort((a, b) => a - b);
    if (sorted.length) {
      this.presentMs = sorted[Math.floor(sorted.length / 2)]!;
      // Report the median cadence, not the window mean: one long stall (a screenshot,
      // a tab switch) would otherwise make fps disagree with the cadence beside it.
      this.fps = 1000 / this.presentMs;
      const slow = sorted.filter((d) => d > this.presentMs * 1.5).length;
      this.jank = slow / sorted.length;
      const guess = detectCadence(this.presentMs, this.jank);
      this.cadence = guess.cadence;
      this.cadenceHz = guess.hz;
    }

    this.frames = 0;
    this.cpuAcc = 0;
    this.gpuAcc = 0;
    this.gpuSamples = 0;
    this.deltas = [];
    this.windowStart = now;
    return true;
  }

  private pollGpu(): void {
    if (!this.ext) return;
    const gl = this.gl;
    const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT);
    while (this.pending.length) {
      const q = this.pending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      if (!disjoint) {
        this.gpuAcc += gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
        this.gpuSamples++;
      }
      gl.deleteQuery(q);
      this.pending.shift();
    }
  }
}
