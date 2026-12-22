import { afterEach, describe, expect, it } from "vitest"
import { installSetImmediate } from "../../src/bots/shim.ts"

interface ImmediateHost {
  setImmediate?: unknown
  MessageChannel?: unknown
  setTimeout?: (callback: () => void, ms?: number) => unknown
}

const host = globalThis as ImmediateHost
const saved = host.setImmediate

const remove = (): void => {
  delete host.setImmediate
}

afterEach(() => {
  if (saved === undefined) remove()
  else host.setImmediate = saved
})

const schedule = (callback: () => void): void => (host.setImmediate as (callback: () => void) => void)(callback)

/**
 * Models MessagePort delivery in a browser: a port that only has an addEventListener listener stays
 * dormant until start() is called (a `onmessage` property starts it implicitly). Node auto-starts
 * ports, which is why the old shim only failed in a real page.
 */
class BrowserPort {
  onmessage: (() => void) | null = null
  peer: BrowserPort | null = null
  private listener: (() => void) | null = null
  private started = false
  private readonly queue: unknown[] = []

  addEventListener(_type: "message", listener: () => void): void {
    this.listener = listener
  }

  start(): void {
    this.started = true
    this.flush()
  }

  postMessage(value: unknown): void {
    this.peer?.enqueue(value)
  }

  private enqueue(value: unknown): void {
    this.queue.push(value)
    this.flush()
  }

  private get active(): boolean {
    return this.started || this.onmessage !== null
  }

  private flush(): void {
    if (!this.active) return
    while (this.queue.length > 0) {
      this.queue.shift()
      ;(this.onmessage ?? this.listener)?.()
    }
  }
}

class BrowserMessageChannel {
  readonly port1 = new BrowserPort()
  readonly port2 = new BrowserPort()

  constructor() {
    this.port1.peer = this.port2
    this.port2.peer = this.port1
  }
}

describe("setImmediate shim", () => {
  it("installs when the global is missing", async () => {
    remove()
    expect(host.setImmediate).toBeUndefined()

    installSetImmediate()
    expect(typeof host.setImmediate).toBe("function")

    let called = false
    await new Promise<void>((resolve) => {
      schedule(() => {
        called = true
        resolve()
      })
    })
    expect(called).toBe(true)
  })

  it("passes arguments through", async () => {
    remove()
    installSetImmediate()

    const got = await new Promise<unknown>((resolve) => {
      ;(host.setImmediate as (callback: (value: unknown) => void, value: unknown) => void)(resolve, "payload")
    })
    expect(got).toBe("payload")
  })

  it("leaves an existing or earlier shim alone", () => {
    remove()
    installSetImmediate()
    const installed = host.setImmediate
    installSetImmediate()
    expect(host.setImmediate).toBe(installed)
  })

  it("delivers through a browser-style MessageChannel that starts on onmessage/start()", async () => {
    const target: ImmediateHost = {
      MessageChannel: BrowserMessageChannel,
      setTimeout: host.setTimeout?.bind(host),
    }
    installSetImmediate(target as unknown as Parameters<typeof installSetImmediate>[0])

    let called = false
    await new Promise<void>((resolve) => {
      ;(target.setImmediate as (callback: () => void) => void)(() => {
        called = true
        resolve()
      })
    })
    expect(called).toBe(true)
  })
})
