import type { Game, GameId, SaveData } from "../../../src/api.ts"
import { createFarm } from "../../../src/farm/index.ts"
import type { MinigameRegistry } from "../../../src/games/types.ts"
import { decodeSave } from "../../../src/schema.ts"
import { createFakeBots, type FakeBots, type FakeProgram } from "../../support/fake-bots.ts"
import { stubRegistry } from "./stub-games.ts"

/** Loose structural view of a JSON save, so tests can inject money and story state. */
export interface HarnessSave {
  cash: number
  siteBalance: number
  lifetimeEarnings: number
  ownedUpgrades: string[]
  account: {
    email: string | null
    site: boolean
    bank: { accountNumber: string } | null
    bankLinked: boolean
    extension: boolean
  }
  devices: { game: GameId | null }[]
  story: {
    beat: number
    sent: string[]
    emailCreatedTick: number | null
    growthhacksAtTick: number | null
    installTick: number | null
    cashOutLanded: boolean
    suspendedOnce: boolean
    lastWarningTick: number
  }
  [key: string]: unknown
}

export type PlanTier = "free" | "plus" | "pro" | "team"

const PLAN_UPGRADES: Readonly<Record<PlanTier, readonly string[]>> = {
  free: [],
  plus: ["rack.2"],
  pro: ["rack.2", "rack.3"],
  team: ["rack.2", "rack.3", "rack.4"],
}

export interface HarnessOptions {
  readonly seed?: number
  /** Bank balance injected through a save round trip; there is no cheat command in the game. */
  readonly cash?: number
  /** PlayCash balance (ads normally earn this). */
  readonly siteBalance?: number
  readonly lifetimeEarnings?: number
  /** AutoTap plan tier; default "pro" (8 instances) keeps multi-instance tests short. */
  readonly plan?: PlanTier
  /**
   * Default true: a save taken after the story (email, PlayCash, linked bank, extension,
   * personal tab on Hoppy Gap). Set false to exercise the gating from a fresh story.
   */
  readonly ready?: boolean
  /** Extra save surgery, applied after `ready`. */
  readonly patch?: (save: HarnessSave) => void
  readonly programs?: Readonly<Record<string, FakeProgram>>
  readonly minigames?: MinigameRegistry
  readonly bots?: FakeBots
}

export interface Harness {
  readonly game: Game
  readonly bots: FakeBots
  /** Buys an instance, optionally gives it a game, and returns its id. */
  readonly device: (model: string, game?: GameId | null) => string
  /** Saves a program and returns its id. */
  readonly program: (name: string, source: string) => string
  /** Buys an instance, gives it a game and a program, and returns its id. */
  readonly botDevice: (options?: {
    readonly model?: string
    readonly game?: GameId
    readonly source?: string
    readonly name?: string
  }) => string
  readonly save: () => Promise<SaveData>
}

export async function makeHarness(options: HarnessOptions = {}): Promise<Harness> {
  const seed = options.seed ?? 1
  const bots = options.bots ?? createFakeBots(options.programs ?? {})
  const minigames = options.minigames ?? stubRegistry()
  let save: SaveData | undefined
  if (options.ready !== false || options.cash !== undefined || options.patch !== undefined) {
    const base = await createFarm({ seed, minigames, bots })
    const raw = JSON.parse(JSON.stringify(await base.save())) as HarnessSave
    if (options.ready !== false) {
      raw.account = {
        email: "harness@zoomail.net",
        site: true,
        bank: { accountNumber: "0000000000" },
        bankLinked: true,
        extension: true,
      }
      raw.ownedUpgrades = [...(PLAN_UPGRADES[options.plan ?? "pro"] as readonly string[])]
      raw.story.beat = 10
      raw.story.sent = ["tips"]
      raw.story.installTick = 0
      raw.bookmarks = ["zoomail", "playcash", "bank", "autotap-shop", "autotap"]
      raw.devices[0]!.game = "hop"
    }
    if (options.cash !== undefined) raw.cash = options.cash
    if (options.siteBalance !== undefined) raw.siteBalance = options.siteBalance
    if (options.lifetimeEarnings !== undefined) raw.lifetimeEarnings = options.lifetimeEarnings
    options.patch?.(raw)
    const decoded = decodeSave(raw)
    if (!decoded.ok) throw new Error(decoded.error)
    save = decoded.save
  }
  const game = await createFarm({ seed, minigames, bots, save })

  const device = (model: string, gameId: GameId | null = null): string => {
    const bought = game.dispatch({ type: "buyDevice", model })
    if (!bought.ok || bought.id === undefined)
      throw new Error(`buyDevice failed: ${bought.ok ? "no id" : bought.error}`)
    if (gameId !== null) {
      const assigned = game.dispatch({ type: "setDeviceGame", deviceId: bought.id, game: gameId })
      if (!assigned.ok) throw new Error(`setDeviceGame failed: ${assigned.error}`)
    }
    return bought.id
  }

  const program = (name: string, source: string): string => {
    const saved = game.dispatch({ type: "saveProgram", name, source })
    if (!saved.ok || saved.id === undefined) throw new Error(`saveProgram failed: ${saved.ok ? "no id" : saved.error}`)
    return saved.id
  }

  const botDevice: Harness["botDevice"] = (config = {}): string => {
    const id = device(config.model ?? "burner", config.game ?? "hop")
    const programId = program(config.name ?? "bot", config.source ?? "policy:hop")
    const assigned = game.dispatch({ type: "assignProgram", deviceId: id, programId })
    if (!assigned.ok) throw new Error(`assignProgram failed: ${assigned.error}`)
    return id
  }

  return { game, bots, device, program, botDevice, save: () => game.save() }
}

export const PERSONAL = "personal"

export function errorOf(result: { readonly ok: boolean; readonly error?: string }): string {
  if (result.ok) throw new Error("expected a failed command")
  return result.error ?? ""
}

/** Lets a program's async syntax check settle before the next tick runs. */
export async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

declare const setTimeout: (callback: () => void, ms: number) => unknown

/** Real-time wait for async bot hosts and lazy interpreter loads. */
export function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })
}
