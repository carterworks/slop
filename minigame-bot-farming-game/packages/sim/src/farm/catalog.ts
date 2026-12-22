import type { Catalog, GameDef, GameId, UpgradeDef } from "../api.ts"
import type { MinigameRegistry } from "../games/types.ts"
import { ALL_GAME_IDS, DEVICE_MODELS, UPGRADES } from "./constants.ts"

export interface CatalogIndex {
  readonly models: ReadonlyMap<string, Catalog["devices"][number]>
  readonly upgrades: ReadonlyMap<string, UpgradeDef>
  readonly games: ReadonlyMap<GameId, GameDef>
}

export function buildCatalog(minigames: MinigameRegistry): Catalog {
  const games: GameDef[] = ALL_GAME_IDS.map((id) => minigames[id].def)
  return {
    devices: DEVICE_MODELS,
    games,
    upgrades: UPGRADES,
  }
}

export function indexCatalog(catalog: Catalog): CatalogIndex {
  return {
    models: new Map(catalog.devices.map((model) => [model.id, model])),
    upgrades: new Map(catalog.upgrades.map((upgrade) => [upgrade.id, upgrade])),
    games: new Map(catalog.games.map((game) => [game.id, game])),
  }
}
