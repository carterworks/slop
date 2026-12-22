import type { GameId } from "../api.ts"
import { DEVICE_MILESTONES, LIFETIME_MILESTONES, MILESTONES } from "./constants.ts"
import { purchaseCount } from "./derive.ts"
import { pushEvent } from "./events.ts"
import type { FarmContext, FarmState } from "./types.ts"

const TITLES = new Map(MILESTONES.map((milestone) => [milestone.id, milestone.title]))

export function award(state: FarmState, id: string): void {
  if (state.milestones.has(id)) return
  state.milestones.add(id)
  state.dirty = true
  pushEvent(state, { type: "milestone", id, title: TITLES.get(id) ?? id })
}

export function checkMilestones(ctx: FarmContext, state: FarmState): void {
  for (const milestone of LIFETIME_MILESTONES) {
    if (state.lifetimeEarnings >= milestone.amount) award(state, milestone.id)
  }
  const devices = purchaseCount(state)
  for (const milestone of DEVICE_MILESTONES) {
    if (devices >= milestone.count) award(state, milestone.id)
  }
  const everyGame = ctx.catalog.games.every((game) => state.ownedGames.has(game.id as GameId))
  if (everyGame) award(state, "all-games")
}
