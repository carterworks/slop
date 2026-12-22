import { createErrorReporter } from "./errors.ts"

export const TICK_MS = 1000 / 60

export interface LoopHandlers {
  /** Runs whole ticks; must not be called again until its promise resolves. */
  advance(ticks: number): Promise<void>
  /** Called ~10x/second, never per frame. */
  refreshView(): void
  /** Called once per animation frame for canvas drawing. */
  frame(now: number, dtMs: number): void
  /** A drawing/view fault. The loop keeps running; repeats are deduplicated by the reporter. */
  onError?(error: unknown): void
  /** An `advance` fault: the simulation cannot continue, so the loop stops for good. */
  onFatalError?(error: unknown): void
}

export interface LoopOptions {
  /** Fixed timestep in ms. Defaults to 1/60s. */
  readonly tickMs?: number
  /** Simulated ticks per frame before the rest of the elapsed time is dropped. */
  readonly maxTicksPerFrame?: number
  readonly viewIntervalMs?: number
  readonly raf?: (callback: FrameRequestCallback) => number
  readonly cancel?: (handle: number) => void
  readonly now?: () => number
}

/**
 * Fixed-timestep game loop. Browsers throttle rAF in background tabs, so after a long
 * gap the leftover time is dropped instead of simulating minutes in one frame.
 */
export class GameLoop {
  readonly #handlers: LoopHandlers
  readonly #tickMs: number
  readonly #maxTicks: number
  readonly #viewInterval: number
  readonly #raf: (callback: FrameRequestCallback) => number
  readonly #cancel: (handle: number) => void
  readonly #now: () => number
  readonly #report: (error: unknown) => void

  #running = false
  #busy = false
  #accumulator = 0
  #last = 0
  #lastView = 0
  #handle = 0
  #idleWaiters: (() => void)[] = []

  constructor(handlers: LoopHandlers, options: LoopOptions = {}) {
    this.#handlers = handlers
    this.#tickMs = options.tickMs ?? TICK_MS
    this.#maxTicks = options.maxTicksPerFrame ?? 10
    this.#viewInterval = options.viewIntervalMs ?? 100
    this.#raf = options.raf ?? ((callback) => requestAnimationFrame(callback))
    this.#cancel = options.cancel ?? ((handle) => cancelAnimationFrame(handle))
    this.#now = options.now ?? (() => performance.now())
    this.#report = createErrorReporter((error) => this.#handlers.onError?.(error), { now: this.#now })
  }

  get running(): boolean {
    return this.#running
  }

  get busy(): boolean {
    return this.#busy
  }

  /** Resolves once no `advance` is in flight; used to take a save snapshot safely. */
  whenIdle(): Promise<void> {
    if (!this.#busy) return Promise.resolve()
    return new Promise((resolve) => this.#idleWaiters.push(resolve))
  }

  start(): void {
    if (this.#running) return
    this.#running = true
    this.#last = this.#now()
    this.#lastView = this.#last
    this.#accumulator = 0
    this.#schedule()
  }

  stop(): void {
    this.#running = false
    if (this.#handle) this.#cancel(this.#handle)
    this.#handle = 0
  }

  /** Public for tests and for the rare manual pump (e.g. Playwright hook). */
  frame(now: number): void {
    if (!this.#running) return

    const dt = Math.max(0, now - this.#last)
    this.#last = now
    this.#accumulator += dt

    this.#pump()
    try {
      this.#handlers.frame(now, dt)
    } catch (error) {
      this.#report(error)
    }

    if (now - this.#lastView >= this.#viewInterval) {
      this.#lastView = now
      try {
        this.#handlers.refreshView()
      } catch (error) {
        this.#report(error)
      }
    }
  }

  /**
   * Consumes accumulated time as whole ticks. While an advance is in flight the
   * accumulator keeps growing, so slow bot polls cost frames, not simulated time; the
   * remainder is pumped as soon as the in-flight advance settles.
   */
  #pump(): void {
    if (this.#busy || !this.#running) return
    let ticks = Math.floor((this.#accumulator + 1e-6) / this.#tickMs)
    if (ticks <= 0) return
    if (ticks > this.#maxTicks) {
      ticks = this.#maxTicks
      this.#accumulator = 0
    } else {
      this.#accumulator -= ticks * this.#tickMs
    }
    this.#busy = true
    this.#handlers
      .advance(ticks)
      .catch((error: unknown) => {
        // Retrying a rejected advance at frame rate would flood the UI; the sim is stuck.
        if (this.#handlers.onFatalError !== undefined) this.#handlers.onFatalError(error)
        else this.#report(error)
        this.stop()
      })
      .finally(() => {
        this.#busy = false
        for (const resolve of this.#idleWaiters) resolve()
        this.#idleWaiters = []
        this.#pump()
      })
  }

  #schedule(): void {
    this.#handle = this.#raf((timestamp) => {
      // Reschedule in `finally`: one throwing frame handler must not kill the whole loop.
      try {
        this.frame(timestamp)
      } finally {
        if (this.#running) this.#schedule()
      }
    })
  }
}
