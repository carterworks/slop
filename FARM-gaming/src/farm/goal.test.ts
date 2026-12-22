import { expect, it } from "vitest"
import { dollars } from "../lib/money.ts"
import { emptyUpgrades, UPGRADE_IDS, UPGRADES, type UpgradeId } from "./catalog.ts"
import { nextGoal } from "./goal.ts"

const owned = { ...emptyUpgrades(), farmhand: 1 }
const maxed = Object.fromEntries(
  UPGRADE_IDS.map((id) => [id, UPGRADES[id].prices.length]),
) as Record<UpgradeId, number>

it("points at the cheapest upgrade left, and how long the bots need to earn it", () => {
  // Cheapest after FARMhand is a Rule Slot at $14.99. 1,000 Bux/min cashes out to $9.00/min.
  expect(nextGoal(owned, dollars(2), 1000)).toEqual({
    kind: "saving",
    id: "rules",
    level: 1,
    price: dollars(14.99),
    minutes: 2,
  })
})

it("says so when the player can already afford it", () => {
  expect(nextGoal(owned, dollars(40), 0)).toMatchObject({ kind: "affordable", id: "rules" })
})

it("has no estimate before the bots have earned anything", () => {
  expect(nextGoal(owned, dollars(2), null)).toMatchObject({ kind: "saving", minutes: null })
})

it("keeps the Password secret until n0b0dy's VIP invite reveals it", () => {
  const rest = { ...maxed, hunter2: 0 }
  expect(nextGoal(rest, dollars(2), 1000)).toBeNull()
  expect(nextGoal(rest, dollars(2), 1000, { invited: true })).toMatchObject({ id: "hunter2" })
})

it("has nothing left to buy once everything is owned", () => {
  expect(nextGoal(maxed, dollars(2), 1000)).toBeNull()
})
