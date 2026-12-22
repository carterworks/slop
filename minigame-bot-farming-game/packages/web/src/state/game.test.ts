import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { BotRuntime, CreateGameOptions, Game, GameView, SaveData } from "@farm/sim"
import { createGame as createSimGame } from "@farm/sim"
import type * as GameState from "./game.ts"
import { createGame } from "./game-source.ts"
import { BACKUP_KEY, SAVE_KEY } from "./persist.ts"

vi.mock("./game-source.ts", () => ({ createGame: vi.fn<(options: CreateGameOptions) => Promise<Game>>() }))
vi.mock("./toasts.ts", () => ({ notify: vi.fn<(...args: unknown[]) => void>() }))

const store = new Map<string, string>()
const games: Game[] = []

const view = (): GameView => ({
  tick: 0,
  cash: 0,
  siteBalance: 0,
  lifetimeEarnings: 0,
  earningsPerMinute: 0,
  revenueHistory: [],
  rackSlots: 0,
  ipCapacity: 0,
  codeLimit: 1000,
  sdk: [],
  devices: [],
  programs: [],
  ownedGames: [],
  ownedUpgrades: [],
  milestones: [],
  stats: { adsCompleted: 0, adsRejected: 0, sessions: 0, bestScores: {} },
  pendingCashOuts: [],
  account: { email: null, site: false, bank: null, bankLinked: false, extension: false },
  inbox: [],
  unread: 0,
  bookmarks: [],
  transactions: [],
  story: { beat: 0 },
})

const fakeGame = (tag: string, save?: () => Promise<SaveData>): Game => ({
  catalog: {} as Game["catalog"],
  dispatch: () => ({ ok: true }),
  advance: async () => {},
  view,
  screen: () => null,
  observation: () => null,
  drainEvents: () => [],
  checkProgram: async () => [],
  save: save ?? (async () => ({ tag }) as unknown as SaveData),
  dispose: async () => {},
})

const silentBots: BotRuntime = {
  check: async () => [],
  start: async () => ({ state: "running", error: null }),
  exchange: async () => new Map(),
  pause: async () => null,
  resume: async () => ({ state: "running", error: null }),
  stop: () => {},
  status: () => null,
  dispose: async () => {},
}

const validSave = async (): Promise<SaveData> => {
  const sim = await createSimGame({ seed: 7, bots: silentBots })
  const save = await sim.save()
  await sim.dispose()
  return save
}

const stored = (): SaveData | null => {
  const raw = store.get(SAVE_KEY)
  return raw === undefined ? null : (JSON.parse(raw) as SaveData)
}

const storedTag = (): string | undefined => (stored() as unknown as { tag?: string } | null)?.tag

const bootModule = async (): Promise<typeof GameState> => {
  const state = await import("./game.ts")
  await state.boot()
  return state
}

beforeEach(() => {
  store.clear()
  games.length = 0
  vi.resetModules()
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value))
    },
    removeItem: (key: string) => {
      store.delete(key)
    },
  })
  vi.stubGlobal("requestAnimationFrame", () => 1)
  vi.stubGlobal("cancelAnimationFrame", () => {})
  vi.mocked(createGame).mockImplementation(async () => {
    const next = games.shift()
    if (next === undefined) throw new Error("no fake game queued")
    return next
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("game lifecycle persistence", () => {
  it("saves an import immediately and never lets an old farm's pending save win", async () => {
    const pending: ((data: SaveData) => void)[] = []
    games.push(
      fakeGame(
        "old",
        () =>
          new Promise<SaveData>((resolve) => {
            pending.push(resolve)
          }),
      ),
      fakeGame("new"),
    )
    const state = await bootModule()
    expect(state.view()).not.toBeNull()

    // An autosave of the old farm is in flight when the import starts.
    const inflight = state.saveNow()
    await vi.advanceTimersByTimeAsync(0)
    const importing = state.importSave(JSON.stringify(await validSave()))
    await vi.advanceTimersByTimeAsync(0)
    pending.forEach((resolve) => resolve({ tag: "old" } as unknown as SaveData))
    await inflight
    await importing

    expect(storedTag()).toBe("new")
    // A late timer from the old game must not resurrect it either.
    await vi.advanceTimersByTimeAsync(12_000)
    expect(storedTag()).toBe("new")
  })

  it("persists a reset immediately so a reload inside the autosave window stays fresh", async () => {
    games.push(fakeGame("old"), fakeGame("fresh"))
    const state = await bootModule()
    store.set(SAVE_KEY, JSON.stringify({ tag: "old" }))

    await state.resetFarm()

    expect(storedTag()).toBe("fresh")
    await vi.advanceTimersByTimeAsync(12_000)
    expect(storedTag()).toBe("fresh")
  })
})

describe("boot recovery", () => {
  it("backs up a corrupt save, starts fresh and shows the notice instead of a boot error", async () => {
    const raw = "{ definitely not a save"
    store.set(SAVE_KEY, raw)
    games.push(fakeGame("fresh"))
    const state = await bootModule()

    expect(store.get(BACKUP_KEY)).toBe(raw)
    expect(state.saveRecovery()).toContain("could not be read")
    expect(state.bootError()).toBeNull()
    expect(state.view()).not.toBeNull()
    expect(state.startedFresh()).toBe(true)
  })

  it("keeps the raw save when restoring a valid save fails", async () => {
    const save = await validSave()
    const raw = JSON.stringify(save)
    store.set(SAVE_KEY, raw)
    let first = true
    vi.mocked(createGame).mockImplementation(async () => {
      if (first) {
        first = false
        throw new Error("sim refused this save")
      }
      const next = games.shift()
      if (next === undefined) throw new Error("no fake game queued")
      return next
    })
    games.push(fakeGame("fresh"))
    const state = await bootModule()

    expect(store.get(BACKUP_KEY)).toBe(raw)
    expect(state.saveRecovery()).not.toBeNull()
    expect(state.bootError()).toBeNull()
  })

  it("surfaces an error when even the fresh farm cannot start", async () => {
    store.set(SAVE_KEY, "{ broken")
    vi.mocked(createGame).mockRejectedValue(new Error("workers unavailable"))
    const state = await bootModule()

    expect(state.bootError()).toContain("workers unavailable")
    expect(state.ready()).toBe(true)
  })
})
