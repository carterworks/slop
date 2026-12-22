import { PERSONAL_DEVICE_ID } from "@farm/sim"
import type { Game, HopState } from "@farm/sim"

export interface StrategyContext {
  readonly minutes: number
  readonly log: (line: string) => void
}

const MIN_CASH_OUT = 2

/**
 * The "first hour" starter: sign up for ZooMail, join PlayCash, play Hoppy Gap by hand,
 * cash out, wait for the growthhacks email, install the extension, then hand the game to
 * the preloaded starter program and keep playing until the run ends.
 */
export default async function run(game: Game, ctx: StrategyContext): Promise<void> {
  const totalTicks = Math.round(ctx.minutes * 3600)
  const step = 6
  if (!game.catalog.games.some((candidate) => candidate.id === "hop")) {
    throw new Error("the starter needs Hoppy Gap")
  }

  let signedUp = false
  let joined = false
  let bank = false
  let linked = false
  let installed = false
  let instance: string | null = null
  let assigned = false
  let elapsed = 0
  let nextReport = 3600

  while (elapsed < totalTicks) {
    const view = game.view()

    if (!signedUp && game.dispatch({ type: "createEmail", username: "starter.player" }).ok) signedUp = true
    if (signedUp && !joined && game.dispatch({ type: "joinSite" }).ok) joined = true

    if (joined && !bank && view.story.beat >= 5) {
      if (game.dispatch({ type: "openBank" }).ok) bank = true
    }
    if (bank && !linked && game.dispatch({ type: "linkBank" }).ok) linked = true

    if (linked) {
      const balance = game.view().siteBalance
      if (balance >= MIN_CASH_OUT) game.dispatch({ type: "cashOut", amount: balance })
    }

    if (!installed && game.view().story.beat >= 9) {
      if (game.dispatch({ type: "installExtension" }).ok) {
        installed = true
        ctx.log("installed the AutoTap extension")
      }
    }

    const current = game.view()
    if (installed && instance === null && current.cash >= 8) {
      if (game.dispatch({ type: "buyUpgrade", upgrade: "cam.clip" }).ok) {
        const bought = game.dispatch({ type: "buyDevice", model: "burner" })
        if (bought.ok && bought.id) {
          instance = bought.id
          game.dispatch({ type: "setDeviceGame", deviceId: instance, game: "hop" })
        }
      }
    }
    if (instance !== null && !assigned) {
      const program = game.view().programs.find((candidate) => candidate.name === "Hoppy Gap starter")
      if (program !== undefined) {
        const result = game.dispatch({ type: "assignProgram", deviceId: instance, programId: program.id })
        if (result.ok) {
          assigned = true
          ctx.log(`deployed ${program.id} to ${instance}`)
        }
      }
    }

    let stepped = 0
    const screen = game.screen(PERSONAL_DEVICE_ID)

    if (screen?.phase === "ad" && screen.ad?.closable) {
      game.dispatch({ type: "input", deviceId: PERSONAL_DEVICE_ID, button: "closeAd", down: true })
      game.dispatch({ type: "input", deviceId: PERSONAL_DEVICE_ID, button: "closeAd", down: false })
    }

    if (screen?.phase === "game") {
      const state = screen.state as HopState
      const gate = state.gates.find((candidate) => candidate.x + 5 > 22)
      if (gate && state.birdY > gate.y + 4) {
        game.dispatch({ type: "input", deviceId: PERSONAL_DEVICE_ID, button: "tap", down: true })
        await game.advance(1)
        game.dispatch({ type: "input", deviceId: PERSONAL_DEVICE_ID, button: "tap", down: false })
        stepped = 1
      }
    }

    await game.advance(step - stepped)
    elapsed += step

    if (elapsed >= nextReport) {
      nextReport += 3600
      const now = game.view()
      ctx.log(
        `t+${Math.round(elapsed / 3600)}m bank $${now.cash.toFixed(2)}, PlayCash $${now.siteBalance.toFixed(2)}, ads ${now.stats.adsCompleted}, beat ${now.story.beat}`,
      )
    }
  }
}
