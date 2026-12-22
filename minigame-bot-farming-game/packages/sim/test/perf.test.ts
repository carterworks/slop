import { describe, expect, it } from "vitest"
import { createFarm } from "../src/farm/index.ts"
import { minigames } from "../src/games/index.ts"
import { createFakeBots } from "./support/fake-bots.ts"
import { policies } from "./support/policies.ts"
import { decodeSave } from "../src/schema.ts"

declare const performance: { readonly now: () => number }
declare const console: { readonly log: (...values: readonly unknown[]) => void }

interface SavedLike {
  devices: SavedLikeDevice[]
  programs: unknown[]
  ownedUpgrades: string[]
  account: { extension: boolean; site: boolean; email: string | null; bank: unknown; bankLinked: boolean }
  story: { beat: number }
}

interface SavedLikeDevice {
  id: string
  model: string
  name: string
  purchaseIndex: number
  game: string | null
  programId: string | null
  bot: unknown
}

const rng = [1, 2, 3, 4]

const savedBot = (index: number) => ({
  state: "running",
  lastError: null,
  logs: [],
  lagTicks: [],
  seed: 7,
  pollOffset: index % 6,
  heldTarget: 0,
  heldActive: 0,
  tapBits: 0,
  pending: [],
  snapshot: null,
  programRevision: 1,
})

async function farm(options: { readonly count: number; readonly model: string; readonly bots: boolean }) {
  const bots = createFakeBots({ hop: policies.hop })
  const base = await createFarm({ seed: 3, minigames, bots })
  const raw = JSON.parse(JSON.stringify(await base.save())) as SavedLike
  const template = raw.devices[0] as unknown as Record<string, unknown>
  const device = (index: number, model: string, program: string | null) => ({
    ...JSON.parse(JSON.stringify(template)),
    id: `dev_${index}`,
    model,
    name: `Perf ${index}`,
    purchaseIndex: index,
    game: "hop",
    programId: program,
    modules: undefined,
    rng,
    bot: program === null ? null : savedBot(index),
  })
  raw.account = {
    email: "perf@zoomail.net",
    site: true,
    bank: { accountNumber: "0000000000" },
    bankLinked: true,
    extension: true,
  }
  raw.story.beat = 10
  raw.ownedUpgrades = ["cam.clip", "ocr", "rack.2", "rack.3", "rack.4", "rack.5"]
  raw.devices = [
    { ...(raw.devices[0] as SavedLikeDevice), game: "hop" },
    ...Array.from({ length: options.count }, (_, index) =>
      device(index, options.model, options.bots ? "prog_perf" : null),
    ),
  ] as SavedLikeDevice[]
  if (options.bots) {
    raw.programs = [
      ...(raw.programs as unknown[]),
      { id: "prog_perf", name: "perf", source: "hop", storage: {}, diagnostics: [], revision: 1 },
    ]
  }
  const decoded = decodeSave(raw)
  if (!decoded.ok) throw new Error(decoded.error)
  return createFarm({ seed: 3, minigames, bots, save: decoded.save })
}

async function medianTickMs(options: { count: number; model: string; bots: boolean }): Promise<number> {
  const game = await farm(options)
  await game.advance(600)
  const samples: number[] = []
  for (let run = 0; run < 5; run++) {
    const started = performance.now()
    await game.advance(600)
    samples.push((performance.now() - started) / 600)
  }
  samples.sort((a, b) => a - b)
  return samples[2] as number
}

describe("performance", () => {
  it("simulates 64 games-only instances within 0.25 ms/tick", async () => {
    const ms = await medianTickMs({ count: 64, model: "burner", bots: false })
    console.log(`games-only 64 instances: ${ms.toFixed(3)} ms/tick`)
    expect(ms).toBeLessThanOrEqual(0.25)
  })

  it("simulates 64 bot instances within 1.5 ms/tick", async () => {
    const ms = await medianTickMs({ count: 64, model: "rackpro", bots: true })
    console.log(`64 bot instances: ${ms.toFixed(3)} ms/tick`)
    expect(ms).toBeLessThanOrEqual(1.5)
  })
})
