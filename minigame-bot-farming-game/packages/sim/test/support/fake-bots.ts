import type { DeviceId, Json, ProgramDiagnostic } from "../../src/api.ts"
import type {
  BotActions,
  BotFrame,
  BotFleet,
  BotRuntime,
  BotStartOptions,
  BotStatus,
  BotStorage,
} from "../../src/bots/types.ts"

export interface FakeProgramContext {
  readonly deviceId: DeviceId
  /** 1-based poll counter for this device's current program run. */
  readonly poll: number
  readonly source: string
  readonly options: BotStartOptions
  readonly storage: BotStorage
  readonly fleet: BotFleet | null
}

export type FakeProgram = (
  observation: { readonly [key: string]: unknown },
  ctx: FakeProgramContext,
) => readonly string[] | Partial<BotActions>

export interface FakeStart {
  readonly deviceId: DeviceId
  readonly source: string
  readonly options: BotStartOptions
}

export interface FakeBots extends BotRuntime {
  readonly starts: readonly FakeStart[]
  readonly frames: readonly BotFrame[]
  readonly resumes: readonly { readonly deviceId: DeviceId; readonly snapshot: Uint8Array }[]
  readonly exchanges: number
  /** Device ids that currently have a live program. */
  live(): readonly DeviceId[]
}

interface FakeBot {
  source: string
  program: FakeProgram
  options: BotStartOptions
  status: BotStatus
  poll: number
  held: number
  storage: BotStorage
  fleet: BotFleet | null
}

const NO_ACTIONS: BotActions = { held: 0, tapped: 0, closeAd: false, clickAd: false, logs: [], lagged: false }

declare const setTimeout: (callback: () => void, ms: number) => unknown

const encode = (text: string): Uint8Array => {
  const bytes = new Uint8Array(text.length)
  for (let index = 0; index < text.length; index++) bytes[index] = text.charCodeAt(index) & 0xff
  return bytes
}
const decode = (bytes: Uint8Array): string => {
  let text = ""
  for (const byte of bytes) text += String.fromCharCode(byte)
  return text
}

const SYNTAX_MARKER = "syntax error"
const START_CRASH = "crash-on-start"
const RESUME_CRASH = "crash-on-resume"

const crashMessage = (source: string, marker: string): string => {
  const message = source.slice(marker.length).replace(/^:\s*/, "").trim()
  return message.length > 0 ? message : "bot crashed"
}

/**
 * A bot host for tests: the program source (e.g. "policy:hop") selects a TypeScript
 * function instead of running psychoscript. Fast, synchronous and deterministic.
 * `check` rejects sources containing "syntax error"; `start`/`resume` fail on sources
 * beginning with "crash-on-start"/"crash-on-resume" so crash paths stay testable.
 */
export function createFakeBots(
  programs: Readonly<Record<string, FakeProgram>>,
  options: { readonly checkDelayMs?: number } = {},
): FakeBots {
  const bots = new Map<DeviceId, FakeBot>()
  const starts: FakeStart[] = []
  const recorded: BotFrame[] = []
  const resumes: { deviceId: DeviceId; snapshot: Uint8Array }[] = []
  let exchanges = 0

  const resolve = (source: string): FakeProgram => programs[source] ?? (() => [])

  const makeBot = (source: string, start: BotStartOptions): FakeBot => {
    const memory = new Map<string, Json>()
    const storage: BotStorage = start.storage ?? {
      get: (key) => memory.get(key),
      set: (key, value) => {
        memory.set(key, value)
      },
    }
    return {
      source,
      program: resolve(source),
      options: start,
      status: { state: "running", error: null },
      poll: 0,
      held: 0,
      storage,
      fleet: start.fleet ?? null,
    }
  }

  const toActions = (bot: FakeBot, result: readonly string[] | Partial<BotActions>): BotActions => {
    if (Array.isArray(result)) {
      const buttons = bot.options.buttons
      let held = 0
      for (const name of result as readonly string[]) {
        const index = buttons.indexOf(name)
        if (index >= 0) held |= 1 << index
      }
      bot.held = held
      return { held, tapped: 0, closeAd: false, clickAd: false, logs: [], lagged: false }
    }
    const partial = result as Partial<BotActions>
    bot.held = partial.held ?? bot.held
    return {
      held: partial.held ?? bot.held,
      tapped: partial.tapped ?? 0,
      closeAd: partial.closeAd ?? false,
      clickAd: partial.clickAd ?? false,
      logs: partial.logs ?? [],
      lagged: partial.lagged ?? false,
    }
  }

  return {
    starts,
    frames: recorded,
    resumes,
    get exchanges() {
      return exchanges
    },
    live: () => [...bots.keys()],
    async check(source: string): Promise<readonly ProgramDiagnostic[]> {
      const delay = options.checkDelayMs
      if (delay !== undefined && delay > 0) {
        await new Promise<void>((done) => {
          setTimeout(done, delay)
        })
      }
      return source.includes(SYNTAX_MARKER) ? [{ message: "Unexpected token", line: 1, column: 1 }] : []
    },
    async start(deviceId: DeviceId, source: string, start: BotStartOptions): Promise<BotStatus> {
      starts.push({ deviceId, source, options: start })
      const bot = makeBot(source, start)
      if (source.startsWith(START_CRASH)) {
        bot.status = { state: "crashed", error: crashMessage(source, START_CRASH) }
        bots.set(deviceId, bot)
        return bot.status
      }
      if (source.includes(SYNTAX_MARKER)) {
        bot.status = { state: "crashed", error: "Unexpected token" }
        bots.set(deviceId, bot)
        return bot.status
      }
      bots.set(deviceId, bot)
      return bot.status
    },
    async resume(deviceId: DeviceId, snapshot: Uint8Array, start: BotStartOptions): Promise<BotStatus> {
      resumes.push({ deviceId, snapshot })
      const source = decode(snapshot)
      const bot = makeBot(source, start)
      if (source.startsWith(RESUME_CRASH)) bot.status = { state: "crashed", error: crashMessage(source, RESUME_CRASH) }
      bots.set(deviceId, bot)
      return bot.status
    },
    async exchange(frames: readonly BotFrame[]): Promise<ReadonlyMap<DeviceId, BotActions>> {
      exchanges++
      for (const frame of frames) recorded.push(frame)
      const actions = new Map<DeviceId, BotActions>()
      for (const frame of frames) {
        const bot = bots.get(frame.deviceId)
        if (bot === undefined || bot.status.state !== "running") {
          actions.set(frame.deviceId, NO_ACTIONS)
          continue
        }
        bot.poll++
        const observation =
          typeof frame.observation === "object" && frame.observation !== null && !Array.isArray(frame.observation)
            ? (frame.observation as { readonly [key: string]: unknown })
            : {}
        let result: readonly string[] | Partial<BotActions>
        try {
          result = bot.program(observation, {
            deviceId: frame.deviceId,
            poll: bot.poll,
            source: bot.source,
            options: bot.options,
            storage: bot.storage,
            fleet: bot.fleet,
          })
        } catch (error) {
          bot.status = { state: "crashed", error: error instanceof Error ? error.message : String(error) }
          actions.set(frame.deviceId, NO_ACTIONS)
          continue
        }
        actions.set(frame.deviceId, toActions(bot, result))
      }
      return actions
    },
    async pause(deviceId: DeviceId): Promise<Uint8Array | null> {
      const bot = bots.get(deviceId)
      if (bot === undefined || bot.status.state !== "running") return null
      bot.status = { state: "paused", error: null }
      return encode(bot.source)
    },
    stop(deviceId: DeviceId): void {
      const bot = bots.get(deviceId)
      if (bot !== undefined) bot.status = { state: "stopped", error: null }
    },
    status(deviceId: DeviceId): BotStatus | null {
      return bots.get(deviceId)?.status ?? null
    },
    async dispose(): Promise<void> {
      for (const bot of bots.values()) bot.status = { state: "stopped", error: null }
      bots.clear()
    },
  }
}
