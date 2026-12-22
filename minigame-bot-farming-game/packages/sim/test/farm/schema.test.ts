import { describe, expect, it } from "vitest"
import type { Command } from "../../src/api.ts"
import { decodeCommand, decodeSave } from "../../src/schema.ts"
import { makeHarness } from "./support/farm.ts"

const COMMANDS: readonly Command[] = [
  { type: "createEmail", username: "player.one" },
  { type: "readEmail", emailId: "email_1" },
  { type: "joinSite" },
  { type: "openBank" },
  { type: "linkBank" },
  { type: "cashOut", amount: 5 },
  { type: "installExtension" },
  { type: "buyDevice", model: "burner" },
  { type: "sellDevice", deviceId: "dev_1" },
  { type: "renameDevice", deviceId: "dev_1", name: "Rack A" },
  { type: "setDeviceGame", deviceId: "dev_1", game: "hop" },
  { type: "setDeviceGame", deviceId: "dev_1", game: null },
  { type: "buyGame", game: "stack" },
  { type: "buyUpgrade", upgrade: "rack.2" },
  { type: "buyUpgrade", upgrade: "cam.clip" },
  { type: "saveProgram", name: "p", source: "while (true) {}" },
  { type: "saveProgram", programId: "prog_1", name: "p", source: "" },
  { type: "deleteProgram", programId: "prog_1" },
  { type: "assignProgram", deviceId: "dev_1", programId: "prog_1" },
  { type: "assignProgram", deviceId: "dev_1", programId: null },
  { type: "setPower", deviceId: "dev_1", on: false },
  { type: "resetDevice", deviceId: "dev_1" },
  { type: "input", deviceId: "personal", button: "tap", down: true },
]

const hasTag = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some((entry) => hasTag(entry))
  if (typeof value !== "object" || value === null) return false
  if ("_tag" in value) return true
  for (const entry of Object.values(value)) if (hasTag(entry)) return true
  return false
}

describe("decodeCommand", () => {
  it("keeps the public `type` discriminator and never leaks Effect's `_tag`", () => {
    for (const command of COMMANDS) {
      const decoded = decodeCommand(JSON.parse(JSON.stringify(command)))
      expect(decoded.ok).toBe(true)
      if (!decoded.ok) continue
      expect(decoded.command).toEqual(command)
      expect(hasTag(decoded.command)).toBe(false)
    }
  })

  it("decodes then dispatches a story command", async () => {
    const h = await makeHarness({ ready: false })
    const decoded = decodeCommand({ type: "createEmail", username: "player.one" })
    expect(decoded).toEqual({ ok: true, command: { type: "createEmail", username: "player.one" } })
    if (!decoded.ok) return
    expect(h.game.dispatch(decoded.command).ok).toBe(true)
    expect(h.game.view().account.email).toBe("player.one@zoomail.net")
  })

  it("still decodes a purchase", async () => {
    const h = await makeHarness({ cash: 100 })
    const decoded = decodeCommand({ type: "buyDevice", model: "burner" })
    expect(decoded).toEqual({ ok: true, command: { type: "buyDevice", model: "burner" } })
    if (!decoded.ok) return
    expect(h.game.dispatch(decoded.command).ok).toBe(true)
    expect(h.game.view().devices).toHaveLength(2)
  })

  it("rejects garbage, the _tag shape, removed commands and missing fields", () => {
    expect(decodeCommand(null).ok).toBe(false)
    expect(decodeCommand({}).ok).toBe(false)
    expect(decodeCommand({ _tag: "buyDevice", model: "burner" }).ok).toBe(false)
    expect(decodeCommand({ type: "buyDevice" }).ok).toBe(false)
    expect(decodeCommand({ type: "warp", deviceId: "x" }).ok).toBe(false)
    expect(decodeCommand({ type: "installModule", deviceId: "x", module: "ocr" }).ok).toBe(false)
    expect(decodeCommand({ type: "uninstallModule", deviceId: "x", module: "ocr" }).ok).toBe(false)
    expect(decodeCommand({ type: "cashOut" }).ok).toBe(false)
    expect(decodeCommand({ type: "createEmail", username: 42 }).ok).toBe(false)
  })
})

describe("decodeSave", () => {
  it("round trips a version 2 save without Effect tags", async () => {
    const h = await makeHarness({ cash: 100 })
    const save = await h.game.save()
    const json = JSON.parse(JSON.stringify(save)) as unknown
    expect(hasTag(json)).toBe(false)
    const decoded = decodeSave(json)
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return
    expect(decoded.save.version).toBe(2)
    expect(decoded.save.devices[0]?.id).toBe("personal")
    expect(decoded.save.account.site).toBe(true)
    expect(decoded.save.story.beat).toBe(10)
  })

  it("rejects a version 1 save with a clear message", () => {
    const decoded = decodeSave({ version: 1, cash: 0 })
    expect(decoded.ok).toBe(false)
    if (decoded.ok) return
    expect(decoded.error).toContain("version 1")
    expect(decoded.error).toContain("version 2")
  })

  it("rejects garbage", () => {
    expect(decodeSave(null).ok).toBe(false)
    expect(decodeSave("nope").ok).toBe(false)
    expect(decodeSave({ version: 2 }).ok).toBe(false)
  })
})
