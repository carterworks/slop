import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { SAVE_VERSION } from "../types.ts"
import { loadSave } from "./load.ts"
import { migrate, MIGRATIONS, rewriteScriptV2, type Migration } from "./migrations.ts"
import { buildSamples } from "./samples.ts"
import { shapeDiff, shapeOf } from "./shape.ts"

const FIXTURES = join(import.meta.dirname, "fixtures")
const frozen = new Map(
  readdirSync(FIXTURES)
    .map((f) => /^v(\d+)\.json$/.exec(f))
    .filter((m) => m !== null)
    .map((m) => [
      Number(m[1]),
      JSON.parse(readFileSync(join(FIXTURES, m[0]), "utf8")) as Record<string, unknown>,
    ]),
)
const live = buildSamples()

const HOW_TO_MIGRATE = `
The save format changed, so players' existing saves need a migration.
  1. pnpm save:bump            (bumps SAVE_VERSION, adds a migration stub)
  2. write the migration in src/world/save/migrations.ts
  3. pnpm save:freeze          (freezes a sample save for the new version)
  4. pnpm test
Never edit or regenerate an existing fixtures/v*.json. See src/world/save/AGENTS.md.
`

describe("save format", () => {
  it("has a frozen sample save for every version", () => {
    for (let v = 1; v <= SAVE_VERSION; v++) expect(frozen.has(v), `fixtures/v${v}.json`).toBe(true)
  })

  it("has a migration from every older version and none from the future", () => {
    const from = Object.keys(MIGRATIONS).map(Number)
    expect(from.toSorted((a, b) => a - b)).toEqual(
      Array.from({ length: SAVE_VERSION - 1 }, (_, i) => i + 1),
    )
  })

  it("matches the frozen sample for the current version", () => {
    const current = frozen.get(SAVE_VERSION) ?? {}
    const problems = Object.entries(current).flatMap(([stage, save]) => {
      const diff = shapeDiff(shapeOf(save), shapeOf(live[stage]))
      return diff ? [`stage "${stage}":\n${diff}`] : []
    })
    expect(problems.length ? `${problems.join("\n")}\n${HOW_TO_MIGRATE}` : "").toBe("")
  })

  describe.each([...frozen.keys()].map((v) => [v]))("a v%i save", (version) => {
    const samples = frozen.get(version) ?? {}
    it.each(Object.keys(samples).map((s) => [s]))("%s migrates to today's format", (stage) => {
      const raw = samples[stage]
      const loaded = loadSave(raw)
      expect(loaded.kind === "rejected" ? loaded.reason : "").toBe("")
      if (loaded.kind !== "loaded") return
      expect(shapeDiff(shapeOf(live[stage]), shapeOf(loaded.world))).toBe("")
      const before = (raw as { profile: { user?: { username?: string } } | null }).profile
      expect(loaded.world.profile?.user.username).toBe(before?.user?.username)
    })
  })
})

describe("migrate", () => {
  const chain: Record<number, Migration> = {
    1: (s) => ({ ...s, cash: s["money"], money: undefined }),
    2: (s) => ({ ...s, cash: { cents: s["cash"] } }),
  }

  it("runs every step from the save's version to the target, stamping versions", () => {
    expect(migrate({ version: 1, money: 5 }, 3, chain)).toEqual({
      ok: true,
      save: { version: 3, cash: { cents: 5 }, money: undefined },
    })
    expect(migrate({ version: 2, cash: 7 }, 3, chain)).toEqual({
      ok: true,
      save: { version: 3, cash: { cents: 7 } },
    })
  })

  it("rejects saves from the future, gaps in the chain, and migrations that throw", () => {
    expect(migrate({ version: 4 }, 3, chain).ok).toBe(false)
    expect(migrate({ version: 1 }, 3, { 2: chain[2] ?? ((s) => s) }).ok).toBe(false)
    const boom: Migration = () => {
      throw new Error("bad")
    }
    expect(migrate({ version: 1 }, 2, { 1: boom })).toEqual({
      ok: false,
      reason: "migration from v1 failed: bad",
    })
  })
})

describe("loadSave", () => {
  it("starts fresh with no save", () => {
    expect(loadSave(null).kind).toBe("fresh")
  })

  it("rejects saves it can't read instead of quietly half-loading them", () => {
    for (const raw of [42, { profile: {} }, { version: "1" }, { version: SAVE_VERSION + 1 }]) {
      expect(loadSave(raw).kind).toBe("rejected")
    }
    expect(loadSave({ version: SAVE_VERSION, profile: { user: "nope" } }).kind).toBe("rejected")
  })

  it("drops references to games, upgrades and mail that no longer exist", () => {
    const farmer = structuredClone(live["farmer"]) as unknown as {
      profile: {
        mail: { template: string }[]
        farm: { upgrades: Record<string, number>; programs: Record<string, unknown> }
      }
    }
    farmer.profile.mail.push({ ...farmer.profile.mail[0], template: "deletedTemplate" })
    farmer.profile.farm.upgrades["license_math"] = 1
    farmer.profile.farm.programs["deletedGame"] = []
    const loaded = loadSave(farmer)
    if (loaded.kind !== "loaded") throw new Error(loaded.kind)
    const p = loaded.world.profile
    expect(p?.mail.some((m) => m.template === ("deletedTemplate" as never))).toBe(false)
    expect(p?.farm?.upgrades).not.toHaveProperty("license_math")
    expect(p?.farm?.programs).not.toHaveProperty("deletedGame")
  })
})

describe("damaged saves", () => {
  it.each([
    ["bux", "best"],
    ["farm", "upgrades"],
    ["farm", "programs"],
  ])("rejects a profile missing %s.%s instead of crashing", (section, field) => {
    const save = structuredClone(live["farmer"]) as unknown as {
      profile: Record<string, Record<string, unknown>>
    }
    delete save.profile[section]?.[field]
    expect(loadSave(save).kind).toBe("rejected")
  })
})

describe("v1 -> v2: bot scripts move to the view/act/wait API", () => {
  const v1 = frozen.get(1)!["farmer"] as { profile: { farm: { scripts: Record<string, string> } } }

  it("rewrites saved scripts so they keep working", () => {
    const r = migrate({ ...v1, version: 1 } as never, 2)
    if (!r.ok) throw new Error(r.reason)
    const scripts = (r.save as never as typeof v1).profile.farm.scripts
    expect(scripts["bonk"]).toBe("while (!game.view().over) await game.wait(100)")
  })

  it.each([
    ["while (!game.over()) {}", "while (!game.view().over) {}"],
    [
      "log(game.score(), game.timeLeft(), game.lag())",
      "log(game.view().score, game.view().msLeft, game.view().lag)",
    ],
    ["await game.act({ bonk: target.hole })", 'await game.act("bonk", target.hole)'],
    [
      "await game.act({ pick: pick >= 0 ? pick : 0 })",
      'await game.act("pick", pick >= 0 ? pick : 0)',
    ],
    ["await game.act({trash: true})", 'await game.act("trash")'],
    ['await game.act("stop")', 'await game.act("stop")'],
    ["p.expiresIn > game.lag()", "p.msLeft > game.view().lag"],
    [
      "const { nextInMs } = v; if (v.timeLeft < 900 || d.burning) v.nextFileIn",
      "const { msToNext } = v; if (v.msLeft < 900 || d.msBurning) v.msToNext",
    ],
  ])("rewrites %s", (before, after) => {
    expect(rewriteScriptV2(before)).toBe(after)
  })
})

describe("v2 -> v3: bots move from scripts to block rules", () => {
  it("replaces saved scripts with no saved rules, so every game uses its starter", () => {
    const v2 = frozen.get(2)!["farmer"] as { profile: { farm: Record<string, unknown> } }
    const r = migrate({ ...v2, version: 2 } as never, 3)
    if (!r.ok) throw new Error(r.reason)
    const farm = (r.save as never as typeof v2).profile.farm
    expect(farm["programs"]).toEqual({})
    expect(farm).not.toHaveProperty("scripts")
  })
})
