/**
 * Minimal save shape, kept in sync with packages/sim/src/schema.ts. The e2e package does not
 * depend on @farm/sim, so crafting and asserting saves happens here with plain JSON.
 */
export interface SavedDevice {
  readonly id: string
  readonly model: string
  readonly game: string | null
  readonly programId: string | null
  readonly modules: string[]
  [key: string]: unknown
}

export interface SaveData {
  version: number
  tick: number
  cash: number
  devices: SavedDevice[]
  programs: readonly unknown[]
  ownedGames: readonly string[]
  ownedUpgrades: readonly string[]
  [key: string]: unknown
}
