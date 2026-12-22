import { describe, expect, it } from "vitest"
import type { Game, GameId } from "../../src/api.ts"
import { createFarm } from "../../src/farm/index.ts"
import { minigames } from "../../src/games/index.ts"
import { createFakeBots } from "../support/fake-bots.ts"
import { makeHarness, type HarnessSave } from "./support/farm.ts"
import { stubRegistry } from "./support/stub-games.ts"

const personal = (game: Game) => game.view().devices[0]!

const addInstance = (save: HarnessSave, id: string, suspicion: number): void => {
  const template = JSON.parse(JSON.stringify(save.devices[0])) as Record<string, unknown>
  template.id = id
  template.model = "burner"
  template.name = `Tab ${id}`
  template.purchaseIndex = Number(id.split("_")[1] ?? 0)
  template.game = "hop"
  template.suspicion = suspicion
  ;(save.devices as unknown[]).push(template as { game: GameId | null })
}

const closeOneAd = async (game: Game, deviceId: string): Promise<void> => {
  for (let index = 0; index < 5000; index++) {
    const screen = game.screen(deviceId)
    if (screen?.phase === "ad" && screen.ad?.closable === true) {
      game.dispatch({ type: "input", deviceId, button: "closeAd", down: true })
      await game.advance(1)
      return
    }
    await game.advance(1)
  }
  throw new Error("never reached a closable ad")
}

describe("story timing", () => {
  it("delivers the spam exactly 8 s after the ZooMail signup", async () => {
    const game = await createFarm({ seed: 3, minigames, bots: createFakeBots({}) })
    game.dispatch({ type: "createEmail", username: "timing.test" })
    await game.advance(479)
    expect(game.view().inbox).toHaveLength(1)
    await game.advance(1)
    expect(game.view().inbox).toHaveLength(2)
    expect(game.view().inbox[0]?.spam).toBe(true)
    expect(game.view().story.beat).toBe(2)
  })

  it("still delivers the spam if the player joins PlayCash before the delay", async () => {
    const game = await createFarm({ seed: 4, minigames, bots: createFakeBots({}) })
    game.dispatch({ type: "createEmail", username: "fast.player" })
    game.dispatch({ type: "joinSite" })
    await game.advance(480)
    const view = game.view()
    expect(view.inbox.some((email) => email.subject.includes("SELECTED"))).toBe(true)
    expect(view.story.beat).toBe(3)
  })

  it("sends the cash-out email the tick PlayCash crosses $2", async () => {
    const h = await makeHarness({
      ready: false,
      patch: (save) => {
        save.account = {
          email: "player.one@zoomail.net",
          site: true,
          bank: null,
          bankLinked: false,
          extension: false,
        }
        save.story.beat = 4
        save.siteBalance = 5
      },
    })
    await h.game.advance(1)
    const view = h.game.view()
    expect(view.story.beat).toBe(5)
    expect(view.bookmarks).toContain("bank")
    expect(view.inbox.some((email) => email.subject.includes("CASH OUT"))).toBe(true)
  })

  it("delivers growthhacks 20 s after the first cash-out lands, not before", async () => {
    const h = await makeHarness({
      ready: false,
      patch: (save) => {
        save.account = {
          email: "player.one@zoomail.net",
          site: true,
          bank: { accountNumber: "1234567890" },
          bankLinked: true,
          extension: false,
        }
        save.story.beat = 8
        save.story.growthhacksAtTick = 100
        save.siteBalance = 5
      },
    })
    await h.game.advance(99)
    expect(h.game.view().story.beat).toBe(8)
    await h.game.advance(1)
    const view = h.game.view()
    expect(view.story.beat).toBe(9)
    expect(view.bookmarks).toContain("autotap-shop")
    expect(view.inbox[0]?.subject).toBe("tired of tapping? 😴 this extension changed my life")
  })

  it("sends AutoTap tips 2 minutes after the extension is installed", async () => {
    const h = await makeHarness({
      ready: true,
      patch: (save) => {
        save.story.sent = []
        save.story.installTick = 0
      },
    })
    await h.game.advance(2 * 60 * 60 - 1)
    expect(h.game.view().inbox.some((email) => email.subject === "Your instances are dumb. Fix that.")).toBe(false)
    await h.game.advance(1)
    expect(h.game.view().inbox.some((email) => email.subject === "Your instances are dumb. Fix that.")).toBe(true)
  })
})

describe("Trust & Safety", () => {
  it("warns at 60 and 85 per instance, rate-limited to one every 30 s", async () => {
    const h = await makeHarness({
      ready: true,
      patch: (save) => {
        addInstance(save, "dev_1", 85)
        addInstance(save, "dev_2", 85)
      },
    })
    await h.game.advance(60)
    let warnings = h.game.view().inbox.filter((email) => email.subject === "A follow-up about your activity")
    expect(warnings).toHaveLength(1)

    await h.game.advance(60 * 29)
    warnings = h.game.view().inbox.filter((email) => email.subject.includes("activity"))
    expect(warnings).toHaveLength(1)
    await h.game.advance(60)
    warnings = h.game.view().inbox.filter((email) => email.subject.includes("activity"))
    expect(warnings).toHaveLength(2)
    expect(warnings[0]?.fromAddress).toBe("trust@playcash.win")
  })

  it("sends a suspension notice and one-time FreshFace spam on the first suspension", async () => {
    const h = await makeHarness({
      ready: true,
      minigames: stubRegistry({ hop: { roundTicks: 120 } }),
      patch: (save) => {
        addInstance(save, "dev_1", 99)
      },
    })
    expect(h.game.dispatch({ type: "input", deviceId: "dev_1", button: "tap", down: true }).ok).toBe(true)
    await h.game.advance(130)
    const view = h.game.view()
    expect(view.devices.find((device) => device.id === "dev_1")?.suspicion).toBe(100)
    expect(view.inbox.some((email) => email.subject.includes("suspended"))).toBe(true)
    expect(view.inbox.some((email) => email.fromAddress === "deals@freshface.ids" && email.spam)).toBe(true)
  })
})

describe("money milestones", () => {
  it("emails new games as they become affordable, then VIP invites", async () => {
    const h = await makeHarness({
      ready: true,
      cash: 100,
      siteBalance: 700,
      minigames: stubRegistry({ hop: { roundTicks: 120 } }),
    })
    const id = h.device("burner", "hop")
    await closeOneAd(h.game, id)
    const view = h.game.view()
    const subjects = view.inbox.map((email) => email.subject)
    expect(subjects).toContain("NEW GAME: Stackwise 🧱")
    expect(subjects).toContain("NEW GAME: Lane Panic — three lanes, zero mercy")
    expect(subjects).toContain("NEW GAME: Coin Drizzle 💰")
    expect(subjects).toContain("You're invited to VIP Silver")
    expect(subjects).not.toContain("VIP Gold: for players we have stopped trusting entirely")
  })

  it("has the bank ask about deposits at $10k and a buyer appear at $1M", async () => {
    const h = await makeHarness({
      ready: true,
      cash: 100,
      lifetimeEarnings: 1_000_000,
      minigames: stubRegistry({ hop: { roundTicks: 120 } }),
    })
    const id = h.device("burner", "hop")
    await closeOneAd(h.game, id)
    const subjects = h.game.view().inbox.map((email) => email.subject)
    expect(subjects).toContain("Unusual deposit activity on your account")
    expect(subjects).toContain("Regarding your automated audience business")
  })
})

describe("personal tab", () => {
  it("has no game and never gains suspicion before PlayCash", async () => {
    const game = await createFarm({ seed: 9, minigames, bots: createFakeBots({}) })
    expect(personal(game).status).toBe("idle")
    await game.advance(600)
    expect(personal(game).suspicion).toBe(0)
  })
})
