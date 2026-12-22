import type { Game } from "@farm/sim"

declare global {
  interface Window {
    /** The live simulation exposed by the app for Playwright and devtools. */
    farm?: { game: Game; ready: Promise<void> }
    /** Identity of the game before an import, so a helper can wait for the swap. */
    farmBeforeImport?: Game
    /** Lowest bird velocity sampled by the tap-to-flap probe. */
    e2eMinBirdVy?: number
    /** Input commands observed by the multi-touch probe. */
    e2eInputs?: { button: string; down: boolean }[]
  }
}
