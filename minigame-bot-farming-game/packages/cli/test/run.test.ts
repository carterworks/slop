import { execFile } from "node:child_process"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { describe, expect, it } from "vitest"

const run = promisify(execFile)
const root = fileURLToPath(new URL("..", import.meta.url))

describe("farm run", () => {
  it("runs the starter strategy for two game-minutes", async () => {
    const { stdout, stderr } = await run(
      process.execPath,
      ["src/cli.ts", "run", "--strategy", "strategies/starter.ts", "--minutes", "2", "--json"],
      { cwd: root, maxBuffer: 16 * 1024 * 1024, timeout: 180_000 },
    )

    const summary = JSON.parse(stdout) as {
      ticks: number
      devices: number
      cash: number
      adsCompleted: number
    }
    expect(summary.ticks).toBe(7200)
    expect(summary.devices).toBeGreaterThanOrEqual(0)
    expect(summary.cash).toBeGreaterThanOrEqual(0)
    expect(stderr).toContain("t+1m")
    expect(stderr).toContain("t+2m")
  }, 180_000)
})
