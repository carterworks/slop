import type { GameEvent } from "@farm/sim"

type Listener = (event: GameEvent) => void

const listeners = new Set<Listener>()

export function onGameEvent(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function emitGameEvent(event: GameEvent): void {
  for (const listener of listeners) listener(event)
}
