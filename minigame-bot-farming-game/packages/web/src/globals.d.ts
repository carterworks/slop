import type { Game } from "@farm/sim"

declare global {
  interface Window {
    farm?: {
      game: Game
      ready: Promise<void>
    }
  }
}
