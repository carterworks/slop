import { MAX_TRANSACTIONS } from "./constants.ts"
import type { FarmState } from "./types.ts"

/** Records one money movement for the bank/PlayCash transaction lists. */
export function recordTransaction(state: FarmState, label: string, amount: number, account: "site" | "bank"): void {
  state.transactions.push({ tick: state.tick, label, amount, account })
  if (state.transactions.length > MAX_TRANSACTIONS) {
    state.transactions.splice(0, state.transactions.length - MAX_TRANSACTIONS)
  }
  state.dirty = true
}
