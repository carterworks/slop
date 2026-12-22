import type { DeviceModel, Game, GameId, UpgradeDef } from "../../src/api.ts"
import { PERSONAL_DEVICE_ID } from "../../src/api.ts"
import { minigames } from "../../src/games/index.ts"
import { policies } from "../support/policies.ts"
import { mergeChannels } from "../support/play.ts"

export interface StrategyOptions {
  readonly minutes: number
  readonly log?: (line: string) => void
}

export interface StrategyResult {
  readonly lifetime: number
  readonly cash: number
  readonly siteBalance: number
  readonly minutes: number
  readonly devices: number
  readonly ownedGames: readonly GameId[]
  /** Simulated minutes until the first cash-out was requested, or null. */
  readonly firstCashOutMinute: number | null
  /** Simulated minutes until the AutoTap extension was installed, or null. */
  readonly extensionMinute: number | null
  readonly resets: number
  /** Snapshot every 15 simulated minutes, for the printed pacing table. */
  readonly samples: readonly PacingSample[]
}

export interface PacingSample {
  readonly minute: number
  readonly lifetime: number
  readonly cash: number
  readonly siteBalance: number
  readonly devices: number
  readonly perMinute: number
  readonly games: number
}

const GAME_ORDER: readonly GameId[] = ["stack", "lanes", "catch"]
const PLAN_ORDER: readonly string[] = ["rack.2", "rack.3", "rack.4", "rack.5"]
const DEVICE_ORDER: readonly string[] = ["rackpro", "devboard", "refurb", "burner"]
const MIN_CASH_OUT = 2

/**
 * A scripted, sensible player: signs up, plays Hoppy Gap by hand, cashes out, installs the
 * extension, then buys global functions and instances and lets policy bots earn. The
 * balance test pins the pacing this produces; `packages/cli` can run the same module.
 */
export default async function runReference(game: Game, options: StrategyOptions): Promise<StrategyResult> {
  const totalTicks = Math.round(options.minutes * 60 * 60)
  const log = options.log ?? (() => {})
  const catalog = game.catalog
  const models = new Map<string, DeviceModel>(catalog.devices.map((model) => [model.id, model]))
  const upgrades = new Map<string, UpgradeDef>(catalog.upgrades.map((upgrade) => [upgrade.id, upgrade]))

  const held = new Set<string>()
  let firstCashOutMinute: number | null = null
  let extensionMinute: number | null = null
  let resets = 0
  let nextManage = 0
  let signedUp = false
  let joined = false
  const samples: PacingSample[] = []

  const view = () => game.view()

  const highestOwned = (ids: readonly GameId[]): GameId => {
    const owned = view().ownedGames
    let best: GameId = "hop"
    let multiplier = 1
    for (const id of ids) {
      if (!owned.includes(id)) continue
      const def = catalog.games.find((entry) => entry.id === id)
      if (def !== undefined && def.adMultiplier > multiplier) {
        best = id
        multiplier = def.adMultiplier
      }
    }
    return best
  }

  const gameFor = (): GameId => {
    const functions = view().ownedUpgrades
    const camera = functions.includes("cam.clip") || functions.includes("cam.hd")
    if (!camera) return "hop"
    if (!functions.includes("imu")) return highestOwned(["hop", "stack"])
    return highestOwned(["hop", "stack", "lanes", "catch"])
  }

  const programs = new Map<string, string>()
  const programFor = (id: GameId): string | null => {
    const cached = programs.get(id)
    if (cached !== undefined && view().programs.some((program) => program.id === cached)) return cached
    const source = `policy:${id}`
    const existing = view().programs.find((program) => program.source === source)
    if (existing !== undefined) {
      programs.set(id, existing.id)
      return existing.id
    }
    const saved = game.dispatch({ type: "saveProgram", name: `${id} policy`, source })
    if (!saved.ok || saved.id === undefined) return null
    programs.set(id, saved.id)
    return saved.id
  }

  const ensureBots = (): void => {
    const target = gameFor()
    for (const device of view().devices) {
      if (device.id === PERSONAL_DEVICE_ID) continue
      if (device.game !== target) game.dispatch({ type: "setDeviceGame", deviceId: device.id, game: target })
      const programId = programFor(target)
      if (programId !== null && device.programId !== programId) {
        game.dispatch({ type: "assignProgram", deviceId: device.id, programId })
      }
    }
  }

  const buyUpgrade = (id: string): boolean => {
    const def = upgrades.get(id)
    if (def === undefined || view().ownedUpgrades.includes(id)) return false
    if (def.requires.some((required) => !view().ownedUpgrades.includes(required))) return false
    const balance = def.currency === "site" ? view().siteBalance : view().cash
    if (balance < def.price) return false
    return game.dispatch({ type: "buyUpgrade", upgrade: id }).ok
  }

  const buyDevice = (modelId: string): boolean => {
    const def = models.get(modelId)
    if (def === undefined || view().cash < def.price) return false
    const bought = game.dispatch({ type: "buyDevice", model: modelId })
    if (bought.ok) log(`[${(view().tick / 3600).toFixed(1)}m] bought ${def.name}`)
    return bought.ok
  }

  const cashOut = (amount?: number): boolean => {
    const balance = amount ?? view().siteBalance
    if (balance < MIN_CASH_OUT) return false
    const result = game.dispatch({ type: "cashOut", amount: balance })
    if (result.ok) {
      if (firstCashOutMinute === null) firstCashOutMinute = view().tick / 3600
      log(`[${(view().tick / 3600).toFixed(1)}m] cashed out $${balance.toFixed(2)}`)
    }
    return result.ok
  }

  const fillSlots = (): void => {
    for (let guard = 0; guard < 6; guard++) {
      const current = view()
      if (current.devices.length - 1 >= current.rackSlots) return
      let bought = false
      for (const model of DEVICE_ORDER) {
        if (buyDevice(model)) {
          bought = true
          break
        }
      }
      if (!bought) return
    }
  }

  /** When every slot is taken, the next plan is the biggest throughput jump. */
  const raisePlan = (): void => {
    const current = view()
    if (current.devices.length - 1 < current.rackSlots) return
    for (const id of PLAN_ORDER) if (buyUpgrade(id)) return
  }

  const manage = (): void => {
    let current = view()

    if (!signedUp) {
      if (game.dispatch({ type: "createEmail", username: "ref.player" }).ok) signedUp = true
      return
    }
    if (!joined) {
      if (game.dispatch({ type: "joinSite" }).ok) joined = true
      return
    }
    if (current.account.bank === null) {
      game.dispatch({ type: "openBank" })
      return
    }
    if (!current.account.bankLinked) {
      game.dispatch({ type: "linkBank" })
      return
    }

    // The extension is the point of the whole first act; cash out as soon as possible.
    if (!current.account.extension) {
      if (cashOut()) return
      if (current.story.beat >= 9 && game.dispatch({ type: "installExtension" }).ok) {
        extensionMinute = current.tick / 3600
        log(`[${(current.tick / 3600).toFixed(1)}m] installed AutoTap`)
      }
      return
    }

    // Vision and text first, then Motion Tracker (it unlocks the high-paying games).
    // Comfort functions wait until the fleet is at eight instances.
    for (const id of ["cam.clip", "ocr", "imu"]) buyUpgrade(id)
    raisePlan()
    fillSlots()
    if (view().devices.length - 1 >= 8) {
      for (const id of ["humanizer", "overclock", "cam.hd"]) buyUpgrade(id)
    }
    raisePlan()
    fillSlots()

    // Games multiply every impression; buy them from PlayCash before cashing out.
    current = view()
    for (const id of GAME_ORDER) {
      if (current.ownedGames.includes(id)) continue
      const def = catalog.games.find((entry) => entry.id === id)
      if (def !== undefined && current.siteBalance >= def.price) game.dispatch({ type: "buyGame", game: id })
    }
    buyUpgrade("network.plus")
    buyUpgrade("network.prime")

    for (const device of view().devices) {
      if (device.id === PERSONAL_DEVICE_ID || device.status !== "flagged") continue
      if (game.dispatch({ type: "resetDevice", deviceId: device.id }).ok) {
        resets++
        log(`[${(view().tick / 3600).toFixed(1)}m] replaced identity for ${device.id}`)
      }
    }

    // Grow the fleet first; once it is at eight, stop cashing out until the catalog is owned.
    current = view()
    const fleetBuilt = current.devices.length - 1 >= 8
    let nextGame = 0
    for (const id of GAME_ORDER) {
      if (current.ownedGames.includes(id)) continue
      nextGame = catalog.games.find((entry) => entry.id === id)?.price ?? 0
      break
    }
    if (fleetBuilt && nextGame > 0) {
      if (current.siteBalance - nextGame >= MIN_CASH_OUT) cashOut(current.siteBalance - nextGame)
    } else if (current.siteBalance >= 20) {
      cashOut()
    }
    ensureBots()
  }

  const playPersonal = (): void => {
    const screen = game.screen(PERSONAL_DEVICE_ID)
    if (screen === null) return
    if (screen.phase === "ad") {
      if (screen.ad?.closable === true) {
        game.dispatch({ type: "input", deviceId: PERSONAL_DEVICE_ID, button: "closeAd", down: true })
      }
      return
    }
    if (screen.phase !== "game") return
    const gameId = screen.game
    const channels = minigames[gameId].observe(screen.state)
    const want = new Set(policies[gameId](mergeChannels(channels.vision, channels.motion)))
    for (const button of held) {
      if (!want.has(button)) {
        game.dispatch({ type: "input", deviceId: PERSONAL_DEVICE_ID, button, down: false })
        held.delete(button)
      }
    }
    for (const button of want) {
      if (!held.has(button)) {
        game.dispatch({ type: "input", deviceId: PERSONAL_DEVICE_ID, button, down: true })
        held.add(button)
      }
    }
  }

  const step = 4
  let tick = 0
  while (tick < totalTicks) {
    if (game.view().tick >= nextManage) {
      nextManage = game.view().tick + 30
      manage()
    }
    playPersonal()
    await game.advance(step)
    tick += step
    if (tick % (3600 * 15) === 0) {
      const snapshot = view()
      samples.push({
        minute: tick / 3600,
        lifetime: snapshot.lifetimeEarnings,
        cash: snapshot.cash,
        siteBalance: snapshot.siteBalance,
        devices: snapshot.devices.length - 1,
        perMinute: snapshot.earningsPerMinute,
        games: snapshot.ownedGames.length,
      })
      log(
        `[${(snapshot.tick / 3600).toFixed(0)}m] $${snapshot.cash.toFixed(2)} bank, $${snapshot.siteBalance.toFixed(2)} PlayCash, $${snapshot.lifetimeEarnings.toFixed(2)} lifetime, ${snapshot.devices.length - 1} instances, $${snapshot.earningsPerMinute.toFixed(2)}/min`,
      )
    }
  }

  const final = view()
  return {
    lifetime: final.lifetimeEarnings,
    cash: final.cash,
    siteBalance: final.siteBalance,
    minutes: final.tick / 3600,
    devices: final.devices.length - 1,
    ownedGames: final.ownedGames,
    firstCashOutMinute,
    extensionMinute,
    resets,
    samples,
  }
}
