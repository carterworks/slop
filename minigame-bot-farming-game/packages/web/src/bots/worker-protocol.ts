import type { BotActions, BotFrame, BotRuntime, BotStartOptions, BotStatus, Json } from "@farm/sim"

export interface WireStartOptions {
  readonly sdk: readonly string[]
  readonly seed: number
  readonly buttons: readonly string[]
  /** Storage mirrored into the worker; `BotStorage` has no synchronous cross-thread calls. */
  readonly storage?: Readonly<Record<string, Json>>
  readonly fleet: boolean
  /**
   * Sim program id. Farm storage belongs to the program, not the device, so devices on one
   * program must share a single worker-side mirror; without it they would each drift from a
   * stale start snapshot.
   */
  readonly programId?: string
}

export interface WireFrame {
  readonly deviceId: string
  readonly observation: Json
  readonly budgetMs: number
  /** Messages the host fleet returned for this device since the last exchange. */
  readonly inbox?: readonly Json[]
}

export type WorkerRequest =
  | { readonly id: number; readonly kind: "check"; readonly source: string }
  | {
      readonly id: number
      readonly kind: "start"
      readonly deviceId: string
      readonly source: string
      readonly options: WireStartOptions
    }
  | {
      readonly id: number
      readonly kind: "resume"
      readonly deviceId: string
      readonly snapshot: Uint8Array
      readonly options: WireStartOptions
    }
  | { readonly id: number; readonly kind: "exchange"; readonly frames: readonly WireFrame[] }
  | { readonly id: number; readonly kind: "pause"; readonly deviceId: string }
  | { readonly id: number; readonly kind: "stop"; readonly deviceId: string }
  | { readonly id: number; readonly kind: "dispose" }

export interface WireExchangeEntry {
  readonly deviceId: string
  readonly actions: BotActions
  readonly status: BotStatus | null
  readonly writes: readonly (readonly [string, Json])[]
  readonly posts: readonly Json[]
}

export type WorkerReply =
  | {
      readonly id: number
      readonly ok: true
      readonly kind: "check"
      readonly diagnostics: readonly { readonly message: string; readonly line: number; readonly column: number }[]
    }
  | { readonly id: number; readonly ok: true; readonly kind: "start" | "resume"; readonly status: BotStatus }
  | {
      readonly id: number
      readonly ok: true
      readonly kind: "exchange"
      readonly results: readonly WireExchangeEntry[]
    }
  | {
      readonly id: number
      readonly ok: true
      readonly kind: "pause"
      readonly snapshot: Uint8Array | null
      readonly status: BotStatus | null
      readonly writes: readonly (readonly [string, Json])[]
      readonly posts: readonly Json[]
    }
  | {
      readonly id: number
      readonly ok: true
      readonly kind: "stop"
      readonly writes: readonly (readonly [string, Json])[]
      readonly posts: readonly Json[]
    }
  | { readonly id: number; readonly ok: true; readonly kind: "dispose" }
  | { readonly id: number; readonly ok: false; readonly error: string }

const NO_ACTIONS: BotActions = { held: 0, tapped: 0, closeAd: false, clickAd: false, logs: [], lagged: false }

interface DeviceMirror {
  /** Key of the shared storage mirror this device's program owns. */
  readonly program: string
  readonly writes: (readonly [string, Json])[]
  readonly inbox: Json[]
  readonly posts: Json[]
}

export interface WorkerHost {
  handle(request: WorkerRequest): Promise<void>
}

/** Runs the worker side of the protocol around a real (or fake) BotRuntime. */
export const createWorkerHost = (
  runtime: BotRuntime,
  send: (reply: WorkerReply, transfer?: Transferable[]) => void,
): WorkerHost => {
  const devices = new Map<string, DeviceMirror>()
  const storages = new Map<string, Map<string, Json>>()

  const programOf = (deviceId: string, options: WireStartOptions): string => options.programId ?? deviceId

  const resetDevice = (deviceId: string, options: WireStartOptions): DeviceMirror => {
    const program = programOf(deviceId, options)
    if (!storages.has(program)) storages.set(program, new Map(Object.entries(options.storage ?? {})))
    const mirror: DeviceMirror = { program, writes: [], inbox: [], posts: [] }
    devices.set(deviceId, mirror)
    return mirror
  }

  const deviceFor = (deviceId: string): DeviceMirror => {
    let mirror = devices.get(deviceId)
    if (mirror === undefined) {
      mirror = { program: deviceId, writes: [], inbox: [], posts: [] }
      devices.set(deviceId, mirror)
    }
    return mirror
  }

  const optionsFor = (options: WireStartOptions, mirror: DeviceMirror): BotStartOptions => {
    const shared = storages.get(mirror.program) ?? new Map<string, Json>()
    return {
      sdk: options.sdk,
      seed: options.seed,
      buttons: options.buttons,
      storage:
        options.storage === undefined
          ? undefined
          : {
              get: (key) => shared.get(key),
              set: (key, value) => {
                shared.set(key, value)
                mirror.writes.push([key, value])
              },
              keys: () => [...shared.keys()],
            },
      fleet: options.fleet
        ? {
            post: (message) => {
              mirror.posts.push(message)
            },
            inbox: () => mirror.inbox.splice(0, mirror.inbox.length),
          }
        : undefined,
    }
  }

  const dropDevice = (deviceId: string): DeviceMirror => {
    const mirror = deviceFor(deviceId)
    devices.delete(deviceId)
    const stillUsed = [...devices.values()].some((other) => other.program === mirror.program)
    if (!stillUsed) storages.delete(mirror.program)
    return mirror
  }

  const handle: WorkerHost["handle"] = async (request) => {
    try {
      switch (request.kind) {
        case "check":
          send({ id: request.id, ok: true, kind: "check", diagnostics: await runtime.check(request.source) })
          return
        case "start": {
          const mirror = resetDevice(request.deviceId, request.options)
          const status = await runtime.start(request.deviceId, request.source, optionsFor(request.options, mirror))
          send({ id: request.id, ok: true, kind: "start", status })
          return
        }
        case "resume": {
          const mirror = resetDevice(request.deviceId, request.options)
          const status = await runtime.resume(request.deviceId, request.snapshot, optionsFor(request.options, mirror))
          send({ id: request.id, ok: true, kind: "resume", status })
          return
        }
        case "exchange": {
          const frames: BotFrame[] = []
          for (const frame of request.frames) {
            if (frame.inbox !== undefined && frame.inbox.length > 0) {
              const mirror = deviceFor(frame.deviceId)
              for (const message of frame.inbox) mirror.inbox.push(message)
            }
            frames.push({ deviceId: frame.deviceId, observation: frame.observation, budgetMs: frame.budgetMs })
          }
          const actions = await runtime.exchange(frames)
          const results: WireExchangeEntry[] = request.frames.map((frame) => {
            const mirror = deviceFor(frame.deviceId)
            return {
              deviceId: frame.deviceId,
              actions: actions.get(frame.deviceId) ?? NO_ACTIONS,
              status: runtime.status(frame.deviceId),
              writes: mirror.writes.splice(0, mirror.writes.length),
              posts: mirror.posts.splice(0, mirror.posts.length),
            }
          })
          send({ id: request.id, ok: true, kind: "exchange", results })
          return
        }
        case "pause": {
          const mirror = deviceFor(request.deviceId)
          const snapshot = await runtime.pause(request.deviceId)
          // A lagging program can write after the last exchange reply; those writes only exist here.
          const writes = mirror.writes.splice(0, mirror.writes.length)
          const posts = mirror.posts.splice(0, mirror.posts.length)
          send(
            {
              id: request.id,
              ok: true,
              kind: "pause",
              snapshot,
              status: runtime.status(request.deviceId),
              writes,
              posts,
            },
            snapshot === null ? undefined : [snapshot.buffer],
          )
          return
        }
        case "stop": {
          const mirror = dropDevice(request.deviceId)
          runtime.stop(request.deviceId)
          const writes = mirror.writes.splice(0, mirror.writes.length)
          const posts = mirror.posts.splice(0, mirror.posts.length)
          send({ id: request.id, ok: true, kind: "stop", writes, posts })
          return
        }
        case "dispose":
          await runtime.dispose()
          devices.clear()
          storages.clear()
          send({ id: request.id, ok: true, kind: "dispose" })
          return
      }
    } catch (error) {
      send({ id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }

  return { handle }
}
