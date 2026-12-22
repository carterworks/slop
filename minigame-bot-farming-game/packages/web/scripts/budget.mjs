#!/usr/bin/env node
/**
 * Bundle budget gate (docs/budgets.md). Reads dist/, gzips every emitted asset and
 * fails when the whole page, the lazy bot runtime or the CSS exceeds its budget.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { gzipSync } from "node:zlib"

const BUDGETS = {
  total: 1.2 * 1024 * 1024,
  css: 60 * 1024,
  botRuntime: 220 * 1024,
}

const dist = join(import.meta.dirname, "..", "dist")

if (!existsSync(dist)) {
  console.error("dist/ not found — run `pnpm --filter @farm/web build` first.")
  process.exit(1)
}

/** @returns {string[]} */
function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

const rows = walk(dist)
  .map((file) => {
    const buf = readFileSync(file)
    const raw = buf.byteLength
    const gz = gzipSync(buf, { level: 9 }).byteLength
    const rel = relative(dist, file)
    const name = rel.split(/[\\/]/).at(-1) ?? rel
    let bucket = "other"
    if (name.endsWith(".js")) {
      // The bot sandbox is a module Worker; psychoscript lives inside that chunk, not the page.
      bucket = name.includes("bot-runtime") || name.includes("bot-worker") ? "bot-runtime" : "js"
    } else if (name.endsWith(".css")) bucket = "css"
    return { rel, bucket, raw, gz }
  })
  .toSorted((a, b) => a.rel.localeCompare(b.rel))

const totals = { js: 0, "bot-runtime": 0, css: 0, other: 0 }
for (const row of rows) {
  if (row.bucket in totals) totals[row.bucket] += row.gz
}
const page = totals.js + totals["bot-runtime"] + totals.css

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`
const pad = (value, width) => String(value).padEnd(width)

console.log("\nBundle budget (gzip)\n")
console.log(`${pad("asset", 46)}${pad("raw", 10)}${pad("gzip", 10)}bucket`)
console.log("-".repeat(84))
for (const row of rows) {
  console.log(`${pad(row.rel, 46)}${pad(kb(row.raw), 10)}${pad(kb(row.gz), 10)}${row.bucket}`)
}
console.log("-".repeat(84))

const checks = [
  ["whole page (JS + CSS)", page, BUDGETS.total],
  ["CSS", totals.css, BUDGETS.css],
  ["bot-runtime chunk", totals["bot-runtime"], BUDGETS.botRuntime],
]

let failed = false
for (const [label, value, limit] of checks) {
  const ok = value <= limit
  if (!ok) failed = true
  console.log(`${pad(label, 46)}${pad(kb(value), 10)}≤ ${pad(kb(limit), 10)}${ok ? "ok" : "OVER BUDGET"}`)
}

if (totals["bot-runtime"] === 0) {
  console.error("\nNo bot-worker chunk was emitted: bots must run in a module Worker with psychoscript inside it.")
  failed = true
}

console.log("")
process.exit(failed ? 1 : 0)
