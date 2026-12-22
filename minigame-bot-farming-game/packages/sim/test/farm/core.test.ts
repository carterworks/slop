import { describe, expect, it } from "vitest"
import { PERSONAL_DEVICE_ID } from "../../src/api.ts"
import { createFarm } from "../../src/farm/index.ts"
import { createFakeBots } from "../support/fake-bots.ts"
import { flush, makeHarness } from "./support/farm.ts"
import { stubRegistry } from "./support/stub-games.ts"

const taps = () => ({ tapped: 1 })

const newGame = (seed = 1) => createFarm({ seed, minigames: stubRegistry(), bots: createFakeBots({}) })

describe("new game", () => {
  it("starts broke at the story's first beat with no programs", async () => {
    const game = await newGame()
    const view = game.view()
    expect(view.cash).toBe(0)
    expect(view.siteBalance).toBe(0)
    expect(view.lifetimeEarnings).toBe(0)
    expect(view.rackSlots).toBe(0)
    expect(view.codeLimit).toBe(600)
    expect(view.ipCapacity).toBe(3)
    expect(view.sdk).toEqual(["sdk.core"])
    expect(view.ownedGames).toEqual(["hop"])
    expect(view.devices).toHaveLength(1)
    expect(view.programs).toHaveLength(0)
    expect(view.story.beat).toBe(0)
    expect(view.bookmarks).toEqual(["zoomail"])
    expect(view.inbox).toEqual([])
    expect(view.unread).toBe(0)
    expect(view.pendingCashOuts).toEqual([])
    expect(view.transactions).toEqual([])
    expect(view.account).toEqual({
      email: null,
      site: false,
      bank: null,
      bankLinked: false,
      extension: false,
    })
    const personal = view.devices[0]!
    expect(personal.id).toBe(PERSONAL_DEVICE_ID)
    expect(personal.name).toBe("Your tab")
    expect(personal.game).toBeNull()
    expect(personal.status).toBe("idle")
  })

  it("has no screen until PlayCash gives the personal tab a game", async () => {
    const game = await newGame()
    expect(game.screen(PERSONAL_DEVICE_ID)).toBeNull()
    expect(game.screen("nope")).toBeNull()
    expect(game.dispatch({ type: "createEmail", username: "player.one" }).ok).toBe(true)
    expect(game.dispatch({ type: "joinSite" }).ok).toBe(true)
    const screen = game.screen(PERSONAL_DEVICE_ID)
    expect(screen?.game).toBe("hop")
    expect(screen?.state).not.toBeNull()
  })

  it("runs one ad cycle then a new round", async () => {
    const game = await newGame()
    game.dispatch({ type: "createEmail", username: "player.one" })
    game.dispatch({ type: "joinSite" })
    const phases: string[] = []
    for (let i = 0; i < 4 * 60 * 60; i++) {
      await game.advance(1)
      const phase = game.screen(PERSONAL_DEVICE_ID)?.phase
      if (phase !== undefined && phases[phases.length - 1] !== phase) phases.push(phase)
    }
    expect(phases.slice(0, 4)).toEqual(["game", "over", "ad", "game"])
  })
})

describe("advance", () => {
  it("serializes overlapping calls like sequential ones", async () => {
    const minigames = stubRegistry({ hop: { roundTicks: 600 } })
    const build = async () => {
      const h = await makeHarness({ cash: 500, minigames, bots: createFakeBots({ taps }) })
      h.botDevice({ game: "hop", source: "taps" })
      await flush()
      return h
    }

    const sequential = await build()
    await sequential.game.advance(30)
    await sequential.game.advance(30)

    const overlapping = await build()
    await Promise.all([overlapping.game.advance(30), overlapping.game.advance(30)])

    expect(JSON.stringify(overlapping.game.view())).toBe(JSON.stringify(sequential.game.view()))
    expect(JSON.stringify(overlapping.game.screen("dev_1"))).toBe(JSON.stringify(sequential.game.screen("dev_1")))
  })
})
