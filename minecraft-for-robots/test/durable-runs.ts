// Run artifacts are the API, so the CLI must refuse output that dies with /tmp.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const cli = join(import.meta.dirname, "..", "src", "cli.ts")

const refused = spawnSync(process.execPath, [cli, "--runs", join(tmpdir(), "fleet-runs-test"), "goal"], {
  encoding: "utf8",
})
assert.equal(refused.status, 2)
assert.match(refused.stderr, /would not survive a reboot/)

const cwd = mkdtempSync(join(tmpdir(), "fleet-cli-"))
try {
  const defaulted = spawnSync(process.execPath, [cli, "--host", "127.0.0.1", "--port", "1", "goal"], {
    cwd,
    encoding: "utf8",
  })
  assert.equal(defaulted.status, 1)
  assert.match(defaulted.stderr, /cannot reach Minecraft server/)
} finally {
  rmSync(cwd, { recursive: true, force: true })
}

console.log("durable runs: ok")
