import { execFile } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import * as path from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

const run = promisify(execFile)
const root = fileURLToPath(new URL("..", import.meta.url))
const cli = path.join(root, "src/cli.ts")

const invoke = async (args: readonly string[], cwd = root) => {
  const { stdout, stderr } = await run(process.execPath, [cli, ...args], {
    cwd,
    maxBuffer: 16 * 1024 * 1024,
    timeout: 120_000,
  })
  return { stdout, stderr }
}

/** Wall-clock fields are the only things a deterministic replay may change. */
const stable = (json: string) => {
  const summary = JSON.parse(json) as Record<string, unknown>
  delete summary.wallMs
  delete summary.speed
  return summary
}

let temp = ""
let commands = ""

beforeAll(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "farm-cli-"))
  commands = path.join(temp, "commands.jsonl")
  const lines = [
    { tick: 8, command: { type: "setDeviceGame", deviceId: "personal", game: "hop" } },
    { tick: 20, command: { type: "input", deviceId: "personal", button: "tap", down: true } },
    { tick: 21, command: { type: "input", deviceId: "personal", button: "tap", down: false } },
  ]
  await writeFile(commands, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`)
})

afterAll(async () => {
  if (temp) await rm(temp, { recursive: true, force: true })
})

describe("farm sim", () => {
  it("prints the same summary for the same seed and command log", async () => {
    const args = ["sim", "--seed", "7", "--minutes", "0.5", "--commands", commands, "--json"]
    const first = await invoke(args)
    const second = await invoke(args)

    expect(JSON.parse(first.stdout)).toBeTypeOf("object")
    expect(stable(first.stdout)).toEqual(stable(second.stdout))
  }, 120_000)

  it("reminds the user that --minutes must be positive", async () => {
    await expect(invoke(["sim", "--minutes", "0", "--json"])).rejects.toMatchObject({
      stderr: expect.stringContaining("--minutes must be a positive number"),
    })
  }, 30_000)
})
