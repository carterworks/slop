import { describe, expect, it, vi } from "vitest"
import { GameLoop, TICK_MS } from "./loop.ts"

function makeLoop(overrides: { advance?: (ticks: number) => Promise<void> } = {}) {
  const advanced: number[] = []
  const views: number[] = []
  const errors: unknown[] = []
  const loop = new GameLoop(
    {
      advance: async (ticks) => {
        advanced.push(ticks)
        await overrides.advance?.(ticks)
      },
      refreshView: () => views.push(1),
      frame: () => {},
      onError: (error) => errors.push(error),
      onFatalError: (error) => errors.push(error),
    },
    { raf: () => 0, cancel: () => {}, now: () => 0 },
  )
  return { loop, advanced, views, errors }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe("GameLoop", () => {
  it("turns elapsed time into whole 60 Hz ticks", async () => {
    const { loop, advanced } = makeLoop()
    loop.start()
    for (let i = 1; i <= 6; i++) loop.frame(i * TICK_MS)
    await flush()
    expect(advanced.reduce((sum, ticks) => sum + ticks, 0)).toBe(6)
  })

  it("keeps sub-tick remainder for the next frame", async () => {
    const { loop, advanced } = makeLoop()
    loop.start()
    loop.frame(TICK_MS * 0.6)
    loop.frame(TICK_MS * 1.2)
    await flush()
    expect(advanced).toEqual([1])
    loop.frame(TICK_MS * 2)
    await flush()
    expect(advanced).toEqual([1, 1])
  })

  it("caps a long gap at 10 ticks and drops the rest", async () => {
    const { loop, advanced } = makeLoop()
    loop.start()
    loop.frame(5000)
    await flush()
    expect(advanced).toEqual([10])
    loop.frame(5000 + TICK_MS)
    await flush()
    expect(advanced).toEqual([10, 1])
  })

  it("never overlaps advance calls", async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const { loop, advanced } = makeLoop({ advance: () => gate })
    loop.start()
    loop.frame(TICK_MS * 3)
    loop.frame(TICK_MS * 6)
    expect(loop.busy).toBe(true)
    expect(advanced).toEqual([3])
    release()
    await flush()
    expect(loop.busy).toBe(false)
    expect(advanced).toEqual([3, 3])
    loop.frame(TICK_MS * 7)
    await flush()
    expect(advanced).toEqual([3, 3, 1])
  })

  it("refreshes the view at 10 Hz, not per frame", async () => {
    const { loop, views } = makeLoop()
    loop.start()
    for (let i = 1; i <= 60; i++) loop.frame(i * TICK_MS)
    await flush()
    expect(views.length).toBeGreaterThan(5)
    expect(views.length).toBeLessThanOrEqual(11)
  })

  it("stops on the first advance error so a rejecting sim is not retried 60x/second", async () => {
    const boom = new Error("boom")
    const { loop, advanced, errors } = makeLoop({ advance: () => Promise.reject(boom) })
    loop.start()
    loop.frame(TICK_MS * 2)
    await flush()
    expect(errors).toEqual([boom])
    expect(loop.busy).toBe(false)
    expect(loop.running).toBe(false)
    loop.frame(TICK_MS * 3)
    await flush()
    expect(advanced).toEqual([2])
  })

  it("keeps drawing when a frame handler throws and reports one error per distinct fault", async () => {
    const callbacks: FrameRequestCallback[] = []
    const errors: unknown[] = []
    let now = 0
    let frameError: unknown = new Error("draw boom")
    const loop = new GameLoop(
      {
        advance: async () => {},
        refreshView: () => {},
        frame: () => {
          if (frameError) throw frameError
        },
        onError: (error) => errors.push(error),
      },
      {
        raf: (callback) => callbacks.push(callback),
        cancel: () => {},
        now: () => now,
      },
    )
    loop.start()
    for (let index = 0; index < 10; index++) {
      now += 16
      callbacks.at(-1)!(now)
      await flush()
    }
    expect(loop.running).toBe(true)
    expect(callbacks).toHaveLength(11)
    expect(errors).toHaveLength(1)

    frameError = null
    now += 16
    callbacks.at(-1)!(now)
    expect(loop.running).toBe(true)
  })

  it("survives a throwing refreshView", async () => {
    const callbacks: FrameRequestCallback[] = []
    const errors: unknown[] = []
    const loop = new GameLoop(
      {
        advance: async () => {},
        refreshView: () => {
          throw new Error("view boom")
        },
        frame: () => {},
        onError: (error) => errors.push(error),
      },
      { raf: (callback) => callbacks.push(callback), cancel: () => {}, now: () => 0 },
    )
    loop.start()
    callbacks[0]!(200)
    await flush()
    expect(loop.running).toBe(true)
    expect(callbacks).toHaveLength(2)
    expect(errors).toHaveLength(1)
  })

  it("ignores frames after stop", async () => {
    const { loop, advanced } = makeLoop()
    loop.start()
    loop.stop()
    loop.frame(1000)
    await flush()
    expect(advanced).toEqual([])
  })

  it("whenIdle waits for an in-flight advance", async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const { loop } = makeLoop({ advance: () => gate })
    loop.start()
    loop.frame(TICK_MS * 2)
    let idle = false
    const waiting = loop.whenIdle().then(() => {
      idle = true
    })
    await flush()
    expect(idle).toBe(false)
    release()
    await waiting
    expect(idle).toBe(true)
  })

  it("passes wall-clock dt to the draw callback", () => {
    const frame = vi.fn<() => void>()
    const loop = new GameLoop(
      { advance: async () => {}, refreshView: () => {}, frame },
      { raf: () => 0, cancel: () => {}, now: () => 100 },
    )
    loop.start()
    loop.frame(150)
    expect(frame).toHaveBeenCalledWith(150, 50)
  })
})
