import { formatMoney } from "../../format.ts"

export interface PurchaseContext {
  readonly owned: boolean
  /** Name of a prerequisite the player has not bought, if any. */
  readonly missingRequirement: string | null
  /** A structural reason the button cannot work yet, e.g. no AutoTap install or a full plan. */
  readonly blocked: string | null
  readonly price: number
  readonly balance: number
}

export interface PurchaseGate {
  readonly enabled: boolean
  readonly label: string
}

/**
 * One place decides what a buy button says, so a card can never look purchasable while the
 * sim would reject the command. The order is deliberate: structural blocks outrank price,
 * and a prerequisite outranks the wallet (buying more money never unlocks a plan tier).
 */
export function purchaseGate(context: PurchaseContext): PurchaseGate {
  if (context.blocked !== null) return { enabled: false, label: context.blocked }
  if (context.owned) return { enabled: false, label: "OWNED" }
  if (context.missingRequirement !== null) {
    return { enabled: false, label: `requires ${context.missingRequirement}` }
  }
  if (context.price > context.balance) {
    return { enabled: false, label: `need ${formatMoney(context.price - context.balance)} more` }
  }
  return { enabled: true, label: "buy" }
}

/** Mirrors the sim's reset cost so the shop never quotes a price the bank will refuse. */
export function burnerCost(instancePrice: number): number {
  return Math.max(2, instancePrice * 0.1)
}
