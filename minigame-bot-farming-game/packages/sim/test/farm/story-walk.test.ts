import { describe, expect, it } from "vitest"
import type { EmailView, Game } from "../../src/api.ts"
import { createFarm } from "../../src/farm/index.ts"
import { minigames } from "../../src/games/index.ts"
import { createFakeBots, type FakeProgram } from "../support/fake-bots.ts"
import { playUntil } from "../support/play.ts"
import { policies } from "../support/policies.ts"

declare const console: { readonly log: (...values: readonly unknown[]) => void }

const POLICY: FakeProgram = (observation) => {
  if (observation.phase === "ad") {
    const ad = observation.ad as { readonly closable?: boolean } | undefined
    return ad?.closable === true ? { closeAd: true } : []
  }
  if (observation.phase !== "game") return []
  return policies.hop(observation)
}

const PERSONAL = "personal"

const chronological = (game: Game): readonly EmailView[] => [...game.view().inbox].toReversed()

const subjects = (game: Game): readonly string[] => chronological(game).map((email) => email.subject)

const bySubject = (game: Game, fragment: string): EmailView | undefined =>
  chronological(game).find((email) => email.subject.toLowerCase().includes(fragment.toLowerCase()))

describe("story walk", () => {
  it("goes from a new game through every beat to an automated instance earning", async () => {
    const game = await createFarm({
      seed: 7,
      minigames,
      bots: createFakeBots({ policy: POLICY }),
    })
    try {
      // Beat 0: a New Tab with one bookmark and a tab of your own.
      let view = game.view()
      expect(view.story.beat).toBe(0)
      expect(view.bookmarks).toEqual(["zoomail"])
      expect(view.inbox).toEqual([])
      expect(view.cash).toBe(0)
      expect(view.siteBalance).toBe(0)
      expect(view.account.email).toBeNull()
      expect(view.devices[0]?.game).toBeNull()

      // Beat 1: ZooMail welcome; beat 2: the spam arrives 8 s later.
      expect(game.dispatch({ type: "createEmail", username: "walk.player" }).ok).toBe(true)
      expect(game.view().story.beat).toBe(1)
      expect(game.view().account.email).toBe("walk.player@zoomail.net")
      expect(subjects(game)).toEqual(["Welcome to ZooMail"])
      expect(game.view().unread).toBe(1)
      await game.advance(479)
      expect(game.view().story.beat).toBe(1)
      await game.advance(1)
      view = game.view()
      expect(view.story.beat).toBe(2)
      expect(subjects(game)).toEqual(["Welcome to ZooMail", "🎰 U have been SELECTED!!! Earn REAL MONEY playing games"])
      const spam = view.inbox[0]!
      expect(spam.spam).toBe(true)
      expect(spam.fromAddress).toBe("rewards@playcash.win")
      expect(spam.links).toEqual([{ label: "CLAIM MY $500 BONUS", target: "playcash" }])
      expect(spam.preview.length).toBeGreaterThan(8)
      expect(game.dispatch({ type: "readEmail", emailId: spam.id }).ok).toBe(true)
      expect(game.view().unread).toBe(1)
      console.log(`beat 2 at tick ${view.tick}`)

      // Beat 3: join PlayCash; the personal tab becomes "your game tab".
      expect(game.dispatch({ type: "joinSite" }).ok).toBe(true)
      view = game.view()
      expect(view.story.beat).toBe(3)
      expect(view.account.site).toBe(true)
      expect(view.devices[0]?.game).toBe("hop")
      expect(view.bookmarks).toContain("playcash")
      expect(bySubject(game, "Welcome to PlayCash")?.fromAddress).toBe("hello@playcash.win")

      // Beat 4 (first paid ad) and beat 5 (PlayCash >= $2, cash-out email, bank bookmark).
      await playUntil(game, PERSONAL, () => game.view().story.beat >= 4, 60 * 60 * 6)
      console.log(`beat 4 at tick ${game.view().tick}`)
      await playUntil(game, PERSONAL, () => game.view().story.beat >= 5, 60 * 60 * 6)
      view = game.view()
      expect(view.story.beat).toBe(5)
      expect(view.siteBalance).toBeGreaterThanOrEqual(2)
      expect(view.bookmarks).toContain("bank")
      const cashOutEmail = bySubject(game, "CASH OUT")
      expect(cashOutEmail?.links).toEqual([
        { label: "Cash out", target: "playcash", path: "/cashout" },
        { label: "Open Neighborly Bank", target: "bank" },
      ])
      console.log(`beat 5 at tick ${view.tick}`)

      // Beat 6/7: bank account, then link it.
      expect(game.dispatch({ type: "openBank" }).ok).toBe(true)
      view = game.view()
      expect(view.story.beat).toBe(6)
      expect(view.account.bank?.accountNumber).toMatch(/^[1-9][0-9]{9}$/)
      expect(bySubject(game, "Neighborly Bank account is open")?.fromAddress).toBe("no-reply@neighborly.bank")
      expect(game.dispatch({ type: "linkBank" }).ok).toBe(true)
      expect(game.view().story.beat).toBe(7)

      // Beat 8: cash out everything; 5% fee, then a 3 s transfer.
      const firstAmount = game.view().siteBalance
      expect(game.dispatch({ type: "cashOut", amount: firstAmount }).ok).toBe(true)
      view = game.view()
      expect(view.story.beat).toBe(8)
      expect(view.pendingCashOuts).toHaveLength(1)
      expect(view.pendingCashOuts[0]?.amount).toBeCloseTo(firstAmount, 2)
      expect(view.pendingCashOuts[0]?.ticksLeft).toBe(180)
      expect(view.siteBalance).toBeCloseTo(0, 2)

      await game.advance(180)
      view = game.view()
      expect(view.cash).toBeCloseTo(firstAmount * 0.95, 2)
      expect(view.pendingCashOuts).toEqual([])
      expect(bySubject(game, "Cash out complete")?.fromAddress).toBe("payments@playcash.win")
      expect(bySubject(game, "Deposit posted to your account")?.fromAddress).toBe("statements@neighborly.bank")
      console.log(`first cash out landed at tick ${view.tick}, bank $${view.cash.toFixed(2)}`)

      // Beat 9: 20 s after the first landing, growthhacks99 points at the onion.
      await game.advance(1199)
      expect(game.view().story.beat).toBe(8)
      await game.advance(1)
      view = game.view()
      expect(view.story.beat).toBe(9)
      expect(view.bookmarks).toContain("autotap-shop")
      const growth = bySubject(game, "tired of tapping")
      expect(growth?.fromAddress).toBe("growthhacks99@zoomail.net")
      expect(growth?.links).toEqual([{ label: "autotap.onion", target: "autotap-shop" }])
      expect(growth?.body).toBe(growth?.body.toLowerCase())
      console.log(`beat 9 at tick ${view.tick}`)

      // Beat 10: install the free extension; the starter script and one slot appear.
      expect(game.dispatch({ type: "installExtension" }).ok).toBe(true)
      view = game.view()
      expect(view.story.beat).toBe(10)
      expect(view.account.extension).toBe(true)
      expect(view.rackSlots).toBe(1)
      expect(view.programs.map((program) => program.name)).toEqual(["Hoppy Gap starter"])
      expect(view.bookmarks).toContain("autotap")

      // Earn enough to fund the first instance and its camera, then cash out again.
      await playUntil(game, PERSONAL, () => game.view().siteBalance >= 20, 60 * 60 * 20, 60)
      const secondAmount = game.view().siteBalance
      expect(game.dispatch({ type: "cashOut", amount: secondAmount }).ok).toBe(true)
      await game.advance(180)
      expect(game.view().cash).toBeGreaterThanOrEqual(18)
      console.log(`bank after two cash outs: $${game.view().cash.toFixed(2)}`)

      // Global functions first: Screen Peek gives every instance a camera.
      expect(game.dispatch({ type: "buyUpgrade", upgrade: "cam.clip" }).ok).toBe(true)
      const bought = game.dispatch({ type: "buyDevice", model: "burner" })
      expect(bought.ok).toBe(true)
      if (!bought.ok || bought.id === undefined) return
      const instance = bought.id
      expect(game.dispatch({ type: "setDeviceGame", deviceId: instance, game: "hop" }).ok).toBe(true)
      const saved = game.dispatch({ type: "saveProgram", name: "hop policy", source: "policy" })
      expect(saved.ok).toBe(true)
      if (!saved.ok || saved.id === undefined) return
      expect(game.dispatch({ type: "assignProgram", deviceId: instance, programId: saved.id }).ok).toBe(true)

      const before = game.view().devices.find((device) => device.id === instance)?.adsCompleted ?? 0
      await game.advance(60 * 120)
      view = game.view()
      const automated = view.devices.find((device) => device.id === instance)
      expect(automated?.adsCompleted).toBeGreaterThan(before)
      expect(automated?.earnings).toBeGreaterThan(0)
      expect(automated?.bot?.state === "running" || automated?.bot?.state === "lagging").toBe(true)
      expect(view.siteBalance).toBeGreaterThan(0)
      console.log(`instance ${instance} ads ${automated?.adsCompleted}, earnings $${automated?.earnings.toFixed(2)}`)

      // Inbox chronology: the scripted emails arrived in story order.
      const ordered = subjects(game)
      const expected = [
        "Welcome to ZooMail",
        "🎰 U have been SELECTED!!! Earn REAL MONEY playing games",
        "Welcome to PlayCash! (You're basically rich already)",
        "💸 You can CASH OUT now",
        "Your Neighborly Bank account is open",
      ]
      const positions = expected.map((subject) => ordered.indexOf(subject))
      for (const position of positions) expect(position).toBeGreaterThanOrEqual(0)
      expect(positions).toEqual(positions.toSorted((a, b) => a - b))
      expect(ordered.indexOf("tired of tapping? 😴 this extension changed my life")).toBeGreaterThan(
        positions[positions.length - 1]!,
      )
      expect(game.view().transactions.some((entry) => entry.account === "bank" && entry.amount > 0)).toBe(true)
      expect(
        game.view().transactions.some((entry) => entry.account === "site" && entry.label.includes("Cash out")),
      ).toBe(true)
    } finally {
      await game.dispose()
    }
  }, 120_000)
})
