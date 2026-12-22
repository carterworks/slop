import { describe, expect, it } from "vitest"
import type { Json } from "../../src/api.ts"
import { createFakeBots } from "../support/fake-bots.ts"
import { flush, makeHarness } from "./support/farm.ts"
import { stubRegistry } from "./support/stub-games.ts"

type Obs = { readonly [key: string]: unknown }

const capture = () => {
  const seen: Obs[] = []
  const bots = createFakeBots({
    capture: (observation) => {
      seen.push(observation as Obs)
      return []
    },
  })
  return { seen, bots }
}

const num = (value: unknown): number => (typeof value === "number" ? value : Number.NaN)
const obj = (value: unknown): Obs =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Obs) : {}

async function startBot(h: Awaited<ReturnType<typeof makeHarness>>, id: string, source = "capture"): Promise<void> {
  const programId = h.program("capture", source)
  h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
  await flush()
  await h.game.advance(12)
}

describe("sensor filtering", () => {
  it("applies a global function to every instance's observation", async () => {
    const seen: { deviceId: string; observation: Obs }[] = []
    const bots = createFakeBots({
      capture: (observation, ctx) => {
        seen.push({ deviceId: ctx.deviceId, observation: observation as Obs })
        return []
      },
    })
    const h = await makeHarness({ cash: 100, bots })
    const first = h.device("burner", "hop")
    const second = h.device("refurb", "hop")
    h.game.dispatch({ type: "buyUpgrade", upgrade: "cam.clip" })
    const programId = h.program("capture", "capture")
    h.game.dispatch({ type: "assignProgram", deviceId: first, programId })
    h.game.dispatch({ type: "assignProgram", deviceId: second, programId })
    await flush()
    await h.game.advance(12)
    for (const id of [first, second]) {
      const game = seen.find((entry) => entry.deviceId === id && entry.observation.phase === "game")
      expect(game).toBeDefined()
      expect(game?.observation.value).toBe(3.3)
    }
  })

  it("shows only phase and t without sensors", async () => {
    const { seen, bots } = capture()
    const h = await makeHarness({ cash: 200, bots })
    const id = h.device("burner", "hop")
    await startBot(h, id)
    const game = seen.find((observation) => observation.phase === "game")
    expect(game).toBeDefined()
    expect(Object.keys(game ?? {}).toSorted()).toEqual(["phase", "t"])
    expect(Number.isInteger(num(game?.t) * 10)).toBe(true)
  })

  it("quantizes and noises a clip camera", async () => {
    const { seen, bots } = capture()
    const h = await makeHarness({ cash: 200, bots })
    const id = h.device("burner", "hop")
    h.game.dispatch({ type: "buyUpgrade", upgrade: "cam.clip" })
    await startBot(h, id)
    const game = seen.find((observation) => observation.phase === "game")
    expect(game?.value).toBe(3.3)
    expect(num(obj(game?.nested).x)).toBeGreaterThanOrEqual(-1.5)
    expect(num(obj(game?.nested).x)).toBeLessThanOrEqual(1.5)
    expect(Array.isArray(game?.list)).toBe(true)
  })

  it("keeps discrete vision fields exact: only spatial x/y/w/h get camera error", async () => {
    const { seen, bots } = capture()
    const h = await makeHarness({
      cash: 200,
      bots,
      minigames: stubRegistry({
        vision: {
          lane: 2,
          level: 7,
          misses: 1,
          kind: "coin",
          rows: [{ y: 33.3, lanes: [true, false, true] }],
          block: { x: 10.2, w: 21.7 },
        },
      }),
    })
    const id = h.device("burner", "hop")
    h.game.dispatch({ type: "buyUpgrade", upgrade: "cam.clip" })
    await startBot(h, id)
    const game = seen.find((observation) => observation.phase === "game")
    expect(game?.lane).toBe(2)
    expect(game?.level).toBe(7)
    expect(game?.misses).toBe(1)
    expect(game?.kind).toBe("coin")
    const row = obj((game?.rows as unknown[] | undefined)?.[0])
    expect(row.lanes).toEqual([true, false, true])
    expect(Math.abs(num(row.y) - 33.3)).toBeLessThanOrEqual(4)
    expect(num(row.y)).not.toBe(33.3)
    expect(num(obj(game?.block).w)).not.toBe(21.7)
  })

  it("prefers the HD camera when both are installed", async () => {
    const { seen, bots } = capture()
    const h = await makeHarness({ cash: 200, bots })
    const id = h.device("refurb", "hop")
    h.game.dispatch({ type: "buyUpgrade", upgrade: "cam.clip" })
    h.game.dispatch({ type: "buyUpgrade", upgrade: "cam.hd" })
    await startBot(h, id)
    const game = seen.find((observation) => observation.phase === "game")
    const value = num(game?.value)
    expect(value).toBeGreaterThanOrEqual(3.3)
    expect(value).toBeLessThanOrEqual(3.7)
  })

  it("adds exact motion with an IMU and deep-merges it", async () => {
    const { seen, bots } = capture()
    const minigames = stubRegistry({
      hop: { vision: { list: [{ x: 1.5 }, { x: 2.5 }] }, motion: { list: [{ vy: 9 }] } },
    })
    const h = await makeHarness({ cash: 300, bots, minigames })
    const id = h.device("refurb", "hop")
    h.game.dispatch({ type: "buyUpgrade", upgrade: "cam.hd" })
    h.game.dispatch({ type: "buyUpgrade", upgrade: "imu" })
    await startBot(h, id)
    const game = seen.find((observation) => observation.phase === "game")
    const list = game?.list as readonly Obs[]
    expect(list).toHaveLength(2)
    expect(obj(list[0]).vy).toBe(9)
    expect(num(obj(list[1]).x)).toBeGreaterThanOrEqual(2.3)
  })

  it("adds score and ad countdown text with OCR", async () => {
    const { seen, bots } = capture()
    const h = await makeHarness({ cash: 200, bots })
    const id = h.device("burner", "hop")
    h.game.dispatch({ type: "buyUpgrade", upgrade: "ocr" })
    await startBot(h, id)
    expect(num(seen.find((observation) => observation.phase === "game")?.score)).toBe(0)

    const ad = await (async () => {
      for (let index = 0; index < 20_000; index++) {
        const found = [...seen].toReversed().find((observation) => observation.phase === "ad")
        if (found !== undefined) return found
        await h.game.advance(1)
      }
      throw new Error("no ad observation")
    })()

    const adText = obj(ad.ad)
    expect(typeof adText.closable).toBe("boolean")
    expect(num(adText.left)).toBeGreaterThan(0)

    const over = seen.find((observation) => observation.phase === "over")
    expect(over).toBeDefined()
    expect(Object.keys(over ?? {})).not.toContain("value")
    expect(over?.score).toBeDefined()
  })
})

describe("observation()", () => {
  it("returns the last observation built for a poll", async () => {
    const { seen, bots } = capture()
    const h = await makeHarness({ cash: 200, bots })
    const id = h.device("burner", "hop")
    h.game.dispatch({ type: "buyUpgrade", upgrade: "cam.clip" })
    await startBot(h, id)
    const last = seen[seen.length - 1]
    expect(h.game.observation(id)).toEqual(last)
    expect(h.game.observation("personal")).toBeNull()
    expect(h.game.observation("nope")).toBeNull()
  })

  it("exposes a live screen with the minigame state", async () => {
    const h = await makeHarness()
    const screen = h.game.screen("personal")
    expect(screen?.phase).toBe("game")
    const first = screen
    await h.game.advance(1)
    expect(h.game.screen("personal")).toBe(first)
    expect((h.game.screen("personal")?.state as Json | null) !== null).toBe(true)
  })
})
