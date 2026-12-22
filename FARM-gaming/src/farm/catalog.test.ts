import { expect, it } from "vitest"
import { STARTING_RULES } from "../games/blocks.ts"
import { botSpec, emptyUpgrades } from "./catalog.ts"

it("Block Packs raise the block tier and Rule Slots add rules", () => {
  const fresh = { ...emptyUpgrades(), farmhand: 1 }
  expect(botSpec(fresh)).toMatchObject({ blockTier: 0, maxRules: STARTING_RULES })
  expect(botSpec({ ...fresh, blocks: 2, rules: 3 })).toMatchObject({
    blockTier: 2,
    maxRules: STARTING_RULES + 3,
  })
})
