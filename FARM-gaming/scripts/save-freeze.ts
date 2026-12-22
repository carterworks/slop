/**
 * pnpm save:freeze   writes src/world/save/fixtures/v<SAVE_VERSION>.json: the
 * sample saves (src/world/save/samples.ts) as this version stores them. A
 * frozen fixture is a player's save from the past, so it is never rewritten.
 */
import { existsSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { buildSamples } from "../src/world/save/samples.ts"
import { SAVE_VERSION } from "../src/world/types.ts"

// Both scripts change committed files, so a stray "--help" must not run them.
if (process.argv.length > 2) {
  console.error("usage: pnpm save:freeze   (takes no arguments; see src/world/save/AGENTS.md)")
  process.exit(2)
}

const file = join("src/world/save/fixtures", `v${SAVE_VERSION}.json`)
if (existsSync(file)) {
  console.error(
    `${file} is already frozen. If the save format changed, run pnpm save:bump first ` +
      `(see src/world/save/AGENTS.md).`,
  )
  process.exit(1)
}
writeFileSync(file, `${JSON.stringify(buildSamples(), null, 1)}\n`)
console.info(`froze ${file}. Commit it; it must never change again.`)
