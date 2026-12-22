import type { GameEvent } from "../api.ts"
import { MAX_EVENTS } from "./constants.ts"
import type { FarmState } from "./types.ts"

export function pushEvent(state: FarmState, event: GameEvent): void {
  if (state.events.length >= MAX_EVENTS) {
    state.events.splice(0, state.events.length - MAX_EVENTS + 1)
  }
  state.events.push(event)
}

export function drainEvents(state: FarmState): GameEvent[] {
  const events = state.events
  state.events = []
  return events
}
