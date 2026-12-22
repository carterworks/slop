/**
 * Fails the build if the JS that must load before first paint grows past
 * budget. Lazy site chunks and the bot worker have their own, looser budget.
 * Raise a budget only deliberately, in the same commit as the reason.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { gzipSync } from "node:zlib"

// The bot worker runs block rules: small, and it loads only once a bot runs.
const BUDGET_KB = { entry: 230, chunk: 80, worker: 40 } as const

const dir = "dist/assets"
const html = readFileSync("dist/index.html", "utf8")
const entryNames = new Set(
  [...html.matchAll(/(?:src|href)="\/assets\/([^"]+\.js)"/g)].map((m) => m[1] ?? ""),
)

let failed = false
const rows: string[] = []
for (const file of readdirSync(dir).filter((f) => f.endsWith(".js"))) {
  const kb = gzipSync(readFileSync(join(dir, file))).length / 1024
  const kind = entryNames.has(file) ? "entry" : file.startsWith("worker") ? "worker" : "chunk"
  const budget = BUDGET_KB[kind]
  const over = kb > budget
  failed ||= over
  if (over || kind !== "chunk")
    rows.push(
      `${over ? "OVER" : "ok  "} ${kind.padEnd(6)} ${kb.toFixed(1).padStart(7)} kB gz / ${budget} kB  ${file}`,
    )
}
console.info(rows.join("\n"))
if (failed) {
  console.error("bundle budget exceeded")
  process.exit(1)
}
