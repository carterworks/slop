/**
 * psychoscript's driver yields with `setImmediate`, which browsers do not have. Install the
 * shim before the interpreter is imported so the chunk works in the web build too.
 */

type ImmediateCallback = (...args: readonly unknown[]) => void

interface MessagePortLike {
  /** Assigning this starts the port; browsers do not start a port that only has an addEventListener listener. */
  onmessage: (() => void) | null
  start?(): void
  postMessage(value: unknown): void
}

interface ChannelLike {
  readonly port1: MessagePortLike
  readonly port2: MessagePortLike
}

type ChannelConstructor = new () => ChannelLike

interface ShimTarget {
  setImmediate?: unknown
  MessageChannel?: ChannelConstructor
  setTimeout?: (callback: () => void, ms?: number) => unknown
}

const install = (target: ShimTarget): void => {
  if (typeof target.setImmediate === "function") return

  const Channel = target.MessageChannel
  if (typeof Channel === "function") {
    const queue: ImmediateCallback[] = []
    const channel = new Channel()
    // oxlint-disable-next-line unicorn/prefer-add-event-listener -- A browser port only starts on an onmessage property; addEventListener alone stays dormant.
    channel.port1.onmessage = () => {
      const callback = queue.shift()
      callback?.()
    }
    target.setImmediate = (callback: ImmediateCallback, ...args: readonly unknown[]) => {
      queue.push(args.length === 0 ? callback : () => callback(...args))
      channel.port2.postMessage(0)
    }
    return
  }

  const later = target.setTimeout
  target.setImmediate = (callback: ImmediateCallback, ...args: readonly unknown[]) => {
    if (typeof later !== "function") {
      throw new Error("setImmediate is unavailable: this environment has neither MessageChannel nor setTimeout")
    }
    later(() => callback(...args), 0)
  }
}

/** Idempotent: leaves an existing `setImmediate` (or an earlier shim) alone. */
export const installSetImmediate = (target: ShimTarget = globalThis as ShimTarget): void => install(target)
