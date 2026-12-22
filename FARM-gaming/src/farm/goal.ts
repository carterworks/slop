import { cashoutValue } from "../economy.ts"
import { bux, type Cents } from "../lib/money.ts"
import { quote, UPGRADE_IDS, type UpgradeId } from "./catalog.ts"

export type Goal =
  | {
      readonly kind: "affordable"
      readonly id: UpgradeId
      readonly level: number
      readonly price: Cents
    }
  | {
      readonly kind: "saving"
      readonly id: UpgradeId
      readonly level: number
      readonly price: Cents
      /** At the bots' current rate, once cashed out; null before they've earned anything. */
      readonly minutes: number | null
    }

/** The cheapest upgrade still for sale, and whether the player can buy it yet. */
export function nextGoal(
  owned: Readonly<Record<UpgradeId, number>>,
  cash: Cents,
  buxPerMinute: number | null,
  options: { invited?: boolean } = {},
): Goal | null {
  // The Password is n0b0dy's reveal; naming it as a goal before the VIP invite would spoil it.
  const forSale = UPGRADE_IDS.filter((id) => id !== "hunter2" || options.invited)
  const offers = forSale
    .flatMap((id) => {
      const q = quote(id, owned)
      return q.kind === "available" ? [{ id, level: q.level, price: q.price }] : []
    })
    .toSorted((a, b) => a.price - b.price)
  const next = offers[0]
  if (!next) return null
  if (next.price <= cash) return { kind: "affordable", ...next }
  const perMinute = buxPerMinute ? cashoutValue(bux(buxPerMinute)) : 0
  const minutes = perMinute > 0 ? Math.ceil((next.price - cash) / perMinute) : null
  return { kind: "saving", ...next, minutes }
}
